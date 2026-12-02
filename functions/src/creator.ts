import { logger } from "firebase-functions";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { getStorage } from "firebase-admin/storage";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { adminApp } from "./firebase-admin";
import { accountRole, runAccountDeletion } from "./account-deletion/service";
import { listReports, resolveReport } from "./social/reports";

type Obj = Record<string, any>;
type Role = "creator" | "member";
type CreatorUser = {
  uid: string;
  email: string;
  displayName: string;
  role: Role;
  createdAt: string | null;
  lastSignInAt: string | null;
  emailVerified: boolean;
  disabled: boolean;
};
type WaitlistStats = {
  total: number;
  ios: number;
  android: number;
  last7: number;
  last30: number;
  newestAt: string | null;
};

const db = () => getDatabase(adminApp);
const waitlistKey = defineSecret("KOINO_WAITLIST_KEY");
const WAITLIST_URL = "https://koinolabs.com/api/waitlist-admin.php";
const AUDIO_BUCKETS: Record<string, string> = {
  "koino-codex": "koino-codex-audio-181081151239",
  "koino-dev": "koino-dev-audio-97611993234",
};
const GROUP_COLLECTIONS = [
  "groups",
  "groupMembers",
  "checkIns",
  "posts",
  "replies",
  "prayerReactions",
  "postReactions",
  "groupBiblePlanAnnouncements",
  "groupBiblePlanParticipation",
  "discussionFollowers",
  "legacyGroupArchives",
  "groupEvents",
  "eventRsvps",
  "groupFasts",
  "groupReading",
  "groupReadingLive",
  "groupReadingFollowers",
  "presence",
];

const isObject = (value: unknown): value is Obj => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const timestamp = () => new Date().toISOString();
const invalid = (message: string): never => { throw new HttpsError("invalid-argument", message); };
const denied = (): never => { throw new HttpsError("permission-denied", "CREATORS_ONLY"); };

async function requireCreator(uid: string): Promise<void> {
  if ((await accountRole(uid)) !== "creator") denied();
}

async function roles(): Promise<Obj> {
  const value = (await db().ref("roles").get()).val();
  return isObject(value) ? value : {};
}

function roleFrom(value: unknown): Role {
  return isObject(value) && value.role === "creator" ? "creator" : "member";
}

function memberIds(group: Obj | undefined, details: Obj | undefined): string[] {
  const ids = new Set<string>();
  if (isObject(group?.members)) for (const id of Object.keys(group.members)) ids.add(id);
  if (isObject(details)) for (const id of Object.keys(details)) ids.add(id);
  return [...ids];
}

async function deleteOwnedCommunities(uid: string): Promise<number> {
  const roots = ["encryptedData/groups", "groups", "e2eeGroups"];
  const groups = new Map<string, { info: Obj; members: Obj | undefined }>();
  for (const root of roots) {
    const value = (await db().ref(root).get()).val();
    if (!isObject(value)) continue;
    for (const [groupId, info] of Object.entries(value)) {
      if (!isObject(info)) continue;
      const current = groups.get(groupId) ?? { info: {}, members: undefined };
      current.info = { ...current.info, ...info };
      if (root === "e2eeGroups") current.members = isObject(info.members) ? info.members : undefined;
      groups.set(groupId, current);
    }
  }

  const owned = [...groups.entries()].filter(([, value]) => value.info.ownerId === uid);
  if (!owned.length) return 0;

  const memberDetails: Record<string, Obj> = {};
  for (const groupId of owned.map(([id]) => id)) {
    const value = (await db().ref(`encryptedData/groupMembers/${groupId}`).get()).val();
    if (isObject(value)) memberDetails[groupId] = value;
  }

  const paths = new Set<string>();
  const add = (path: string) => paths.add(path);
  for (const [groupId, value] of owned) {
    add(`e2eeImageObjects/room-images/${groupId}`);
    add(`e2eeGroupLocks/${groupId}`);
    add(`e2eeGroups/${groupId}`);
    add(`e2eeJoinRequests/${groupId}`);
    add(`e2eeDepartures/${groupId}`);
    add(`eventReminderDeliveries/${groupId}`);
    for (const collection of GROUP_COLLECTIONS) {
      add(`encryptedData/${collection}/${groupId}`);
      add(`${collection}/${groupId}`);
    }
    const inviteCode = value.info.inviteCode;
    if (typeof inviteCode === "string" && inviteCode) add(`encryptedData/inviteCodes/${inviteCode}`);
    for (const member of memberIds(value.members, memberDetails[groupId])) {
      add(`encryptedData/userGroups/${member}/${groupId}`);
      add(`userGroups/${member}/${groupId}`);
    }
    const bucketName = AUDIO_BUCKETS[process.env.GCLOUD_PROJECT ?? ""];
    if (bucketName) {
      try {
        await getStorage(adminApp).bucket(bucketName).deleteFiles({ prefix: `audio/groups/${groupId}/` });
      } catch (error) {
        logger.warn("KOINO creator deletion left group audio in place", {
          groupId,
          message: (error as Error).message,
        });
      }
    }
  }

  const ordered = [...paths];
  for (let start = 0; start < ordered.length; start += 400) {
    const updates: Record<string, null> = {};
    for (const path of ordered.slice(start, start + 400)) updates[path] = null;
    await db().ref().update(updates);
  }
  logger.info("KOINO creator deleted owned communities", { uid, communities: owned.length });
  return owned.length;
}

async function readWaitlistStats(): Promise<WaitlistStats | null> {
  try {
    const response = await fetch(`${WAITLIST_URL}?action=stats`, {
      headers: { "x-koino-waitlist-key": waitlistKey.value() },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json() as { ok?: unknown; stats?: Obj };
    if (!body?.ok || !isObject(body.stats)) throw new Error("Unexpected waitlist response");
    const number = (value: unknown) => typeof value === "number" ? value : Number(value) || 0;
    return {
      total: number(body.stats.total),
      ios: number(body.stats.ios),
      android: number(body.stats.android),
      last7: number(body.stats.last7),
      last30: number(body.stats.last30),
      newestAt: typeof body.stats.newestAt === "string" ? body.stats.newestAt : null,
    };
  } catch (error) {
    logger.warn("KOINO waitlist statistics unavailable", { message: (error as Error).message });
    return null;
  }
}

export const koinoCreator = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 540,
    memory: "512MiB" as const,
    cors: true,
    secrets: [waitlistKey],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
    const callerUid = request.auth.uid;
    await requireCreator(callerUid);
    const payload = (request.data ?? {}) as Obj;
    const operation = typeof payload.operation === "string" ? payload.operation : invalid("Unsupported operation.");

    switch (operation) {
      case "dashboard": {
        const [roleValues, waitlist] = await Promise.all([roles(), readWaitlistStats()]);
        const users: CreatorUser[] = [];
        let pageToken: string | undefined;
        do {
          const page = await getAuth(adminApp).listUsers(1000, pageToken);
          for (const user of page.users) {
            users.push({
              uid: user.uid,
              email: user.email ?? "",
              displayName: user.displayName ?? "",
              role: roleFrom(roleValues[user.uid]),
              createdAt: user.metadata.creationTime ? new Date(user.metadata.creationTime).toISOString() : null,
              lastSignInAt: user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).toISOString() : null,
              emailVerified: user.emailVerified,
              disabled: user.disabled,
            });
          }
          pageToken = page.pageToken;
        } while (pageToken && users.length < 10000);
        users.sort((left, right) => {
          if (left.role !== right.role) return left.role === "creator" ? -1 : 1;
          return left.email.localeCompare(right.email);
        });
        return { users, waitlist, generatedAt: timestamp() };
      }

      case "setRole": {
        const uid = typeof payload.uid === "string" ? payload.uid : invalid("Choose an account.");
        const role = payload.role === "creator" || payload.role === "member" ? payload.role : invalid("Choose a role.");
        if (uid === callerUid) {
          throw new HttpsError("failed-precondition", "CREATOR_PROTECTED", "You cannot change your own creator role.");
        }
        const target = await getAuth(adminApp).getUser(uid).catch(() => { throw new HttpsError("not-found", "ACCOUNT_NOT_FOUND"); });
        if ((await accountRole(uid)) === "creator" && role !== "creator") {
          throw new HttpsError("failed-precondition", "CREATOR_PROTECTED", "The creator role cannot be removed.");
        }
        await db().ref(`roles/${uid}`).set({
          role,
          email: target.email ?? null,
          updatedAt: timestamp(),
          updatedBy: callerUid,
        });
        return { ok: true, role };
      }

      case "deleteUser": {
        const uid = typeof payload.uid === "string" ? payload.uid : invalid("Choose an account.");
        if (uid === callerUid) throw new HttpsError("failed-precondition", "CREATOR_PROTECTED", "You cannot delete your own account.");
        const target = await getAuth(adminApp).getUser(uid).catch(() => { throw new HttpsError("not-found", "ACCOUNT_NOT_FOUND"); });
        if ((await accountRole(uid)) === "creator") {
          throw new HttpsError("failed-precondition", "CREATOR_PROTECTED", "Creator accounts cannot be deleted.");
        }
        const confirmation = typeof payload.confirmEmail === "string" ? payload.confirmEmail.trim().toLowerCase() : "";
        if (!target.email || confirmation !== target.email.toLowerCase()) {
          throw new HttpsError("invalid-argument", "CONFIRMATION_MISMATCH");
        }
        await deleteOwnedCommunities(uid);
        try {
          await runAccountDeletion(uid);
        } catch (error) {
          logger.error("KOINO creator account deletion failed", { uid, code: (error as { code?: string }).code ?? "UNKNOWN" });
          throw new HttpsError("internal", "ACCOUNT_DELETE_FAILED");
        }
        return { ok: true };
      }

      case "waitlistCsv": {
        const device = payload.device === "ios" || payload.device === "android" ? payload.device : invalid("Choose iOS or Android.");
        const response = await fetch(`${WAITLIST_URL}?action=csv&device=${device}`, {
          headers: { "x-koino-waitlist-key": waitlistKey.value() },
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) throw new HttpsError("unavailable", "WAITLIST_UNAVAILABLE");
        const csv = await response.text();
        const date = new Date().toISOString().slice(0, 10);
        return { filename: `koino-waitlist-${device}-${date}.csv`, csv };
      }

      case "reportsList": {
        const status = payload.status === "open" || payload.status === "resolved" ? payload.status : undefined;
        return { reports: await listReports(status) };
      }

      case "reportResolve": {
        const reportId = typeof payload.reportId === "string" ? payload.reportId : invalid("Choose a report.");
        const action = payload.action === "delete_content" ? "delete_content" : "resolve";
        const note = typeof payload.note === "string" ? payload.note.slice(0, 500) : undefined;
        return await resolveReport(reportId, callerUid, action, note);
      }

      default:
        return invalid("Unsupported operation.");
    }
  },
);
