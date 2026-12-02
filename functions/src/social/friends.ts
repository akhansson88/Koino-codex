import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db, id, isBlocked, optionalText, pairId, requireVerifiedCaller } from "./guards";
import { enforceRateLimits, RATE } from "./rate-limit";
import { sharedCommunityIds } from "./search";
import { profileFor } from "./people";
import type { ProfileRecord } from "./types";

type Friendship = {
  id: string;
  members: Record<string, true>;
  requesterId: string;
  addresseeId: string;
  status: "pending" | "accepted" | "declined" | "cancelled" | "removed";
  requestMessage?: string;
  source?: "search" | "community" | "qr";
  originGroupId?: string;
  createdAt: string;
  updatedAt: string;
  acceptedAt?: string;
  declinedAt?: string;
  expiresAt?: number;
};

function snapshot(profile: ProfileRecord | null) {
  return {
    name: typeof profile?.name === "string" ? profile.name : "KOINO member",
    nickname: typeof profile?.nickname === "string" ? profile.nickname : "",
    image: profile?.image ?? null,
  };
}

async function friendship(pair: string): Promise<Friendship | null> {
  return (await db().ref(`friendships/${pair}`).get()).val() as Friendship | null;
}

async function removeFriendship(first: string, second: string): Promise<void> {
  const pair = pairId(first, second);
  await db().ref().update({
    [`friendships/${pair}`]: null,
    [`userFriends/${first}/${second}`]: null,
    [`userFriends/${second}/${first}`]: null,
  });
}

async function pendingOutCount(uid: string): Promise<number> {
  const rows = (await db().ref(`userFriends/${uid}`).get()).val() as Record<string, { status?: string }> | null;
  return Object.values(rows ?? {}).filter((row) => row?.status === "pending_out").length;
}

export const koinoFriendRequest = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { toUid?: unknown; message?: unknown; originGroupId?: unknown };
  const toUid = id(data.toUid);
  if (toUid === uid) throw new HttpsError("invalid-argument", "SELF");
  if (await isBlocked(uid, toUid)) throw new HttpsError("permission-denied", "BLOCKED");
  const [target, me] = await Promise.all([profileFor(toUid), profileFor(uid)]);
  if (!target || !me) throw new HttpsError("not-found", "PERSON_NOT_FOUND");

  await enforceRateLimits(uid, [RATE.friendRequestDay]);
  if (await pendingOutCount(uid) >= 20) throw new HttpsError("resource-exhausted", "REQUEST_LIMIT");

  const pair = pairId(uid, toUid);
  const existing = await friendship(pair);
  if (existing?.status === "accepted") throw new HttpsError("already-exists", "ALREADY_FRIENDS");
  if (existing?.status === "pending") {
    throw new HttpsError("already-exists", existing.requesterId === uid ? "REQUEST_PENDING" : "REQUEST_INCOMING");
  }
  const removedAt = (await db().ref(`friendRemovals/${pair}`).get()).val();
  if (typeof removedAt === "number" && Date.now() - removedAt < 7 * 24 * 60 * 60 * 1000) {
    throw new HttpsError("failed-precondition", "REQUEST_COOLDOWN");
  }

  const shared = await sharedCommunityIds(uid, toUid);
  const index = (await db().ref(`userSearchIndex/${toUid}`).get()).val() as { discoverable?: { name?: boolean; nickname?: boolean } } | null;
  const discoverable = index?.discoverable?.name !== false || index?.discoverable?.nickname !== false;
  if (!shared.length && !discoverable) throw new HttpsError("permission-denied", "NO_SHARED_CONTEXT");

  const now = new Date().toISOString();
  const record: Friendship = {
    id: pair,
    members: { [uid]: true, [toUid]: true },
    requesterId: uid,
    addresseeId: toUid,
    status: "pending",
    ...(optionalText(data.message, 200) ? { requestMessage: optionalText(data.message, 200) } : {}),
    source: shared.length ? "community" : "search",
    ...(typeof data.originGroupId === "string" ? { originGroupId: id(data.originGroupId) } : {}),
    createdAt: now,
    updatedAt: now,
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const mine = snapshot(me);
  const theirs = snapshot(target);
  await db().ref().update({
    [`friendships/${pair}`]: record,
    [`userFriends/${uid}/${toUid}`]: {
      pairId: pair,
      status: "pending_out",
      ...theirs,
      ...(record.requestMessage ? { requestMessage: record.requestMessage } : {}),
      createdAt: now,
      updatedAt: now,
    },
    [`userFriends/${toUid}/${uid}`]: {
      pairId: pair,
      status: "pending_in",
      ...mine,
      ...(record.requestMessage ? { requestMessage: record.requestMessage } : {}),
      createdAt: now,
      updatedAt: now,
    },
  });
  return { status: "pending_out" as const };
});

export const koinoFriendRespond = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { fromUid?: unknown; accept?: unknown };
  const fromUid = id(data.fromUid);
  const accept = data.accept === true;
  const pair = pairId(uid, fromUid);
  const record = await friendship(pair);
  if (!record || record.status !== "pending" || record.addresseeId !== uid) {
    throw new HttpsError("not-found", "REQUEST_NOT_FOUND");
  }
  if (!accept) {
    await db().ref().update({
      [`friendships/${pair}`]: null,
      [`userFriends/${uid}/${fromUid}`]: null,
      [`userFriends/${fromUid}/${uid}`]: null,
    });
    return { status: "declined" as const };
  }
  const now = new Date().toISOString();
  await db().ref().update({
    [`friendships/${pair}/status`]: "accepted",
    [`friendships/${pair}/acceptedAt`]: now,
    [`friendships/${pair}/updatedAt`]: now,
    [`userFriends/${uid}/${fromUid}/status`]: "friend",
    [`userFriends/${uid}/${fromUid}/updatedAt`]: now,
    [`userFriends/${fromUid}/${uid}/status`]: "friend",
    [`userFriends/${fromUid}/${uid}/updatedAt`]: now,
  });
  return { status: "friend" as const };
});

export const koinoFriendCancel = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { toUid?: unknown };
  const toUid = id(data.toUid);
  const pair = pairId(uid, toUid);
  const record = await friendship(pair);
  if (!record || record.status !== "pending" || record.requesterId !== uid) {
    throw new HttpsError("not-found", "REQUEST_NOT_FOUND");
  }
  await removeFriendship(uid, toUid);
  return { status: "cancelled" as const };
});

export const koinoFriendRemove = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { friendUid?: unknown };
  const friendUid = id(data.friendUid);
  const pair = pairId(uid, friendUid);
  const record = await friendship(pair);
  if (!record || record.status !== "accepted") throw new HttpsError("not-found", "FRIEND_NOT_FOUND");
  await removeFriendship(uid, friendUid);
  await db().ref(`friendRemovals/${pair}`).set(Date.now());
  return { status: "removed" as const };
});

export const koinoBlockUser = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { uid?: unknown; block?: unknown; reason?: unknown };
  const targetUid = id(data.uid);
  if (targetUid === uid) throw new HttpsError("invalid-argument", "SELF");
  if (!(await profileFor(targetUid))) throw new HttpsError("not-found", "PERSON_NOT_FOUND");
  const block = data.block !== false;
  if (block) {
    const reason = data.reason === "harassment" || data.reason === "spam" || data.reason === "other" ? data.reason : "other";
    await removeFriendship(uid, targetUid).catch(() => undefined);
    await db().ref(`blocks/${uid}/${targetUid}`).set({ createdAt: new Date().toISOString(), reason });
    return { blocked: true as const };
  }
  await db().ref(`blocks/${uid}/${targetUid}`).remove();
  return { blocked: false as const };
});
