import { HttpsError, onCall } from "firebase-functions/v2/https";

import { auth, db, id, isBlocked, pairId, requireVerifiedCaller, safeImage } from "./guards";
import { canMessage, canRequestFriend } from "./eligibility";
import { enforceRateLimits, RATE } from "./rate-limit";
import {
  communityName,
  foldName,
  nicknameSuggestions,
  nicknameKey,
  normalizeNickname,
  queryTokens,
  rebuildSearchIndex,
  refreshProfileSnapshots,
  releaseNickname,
  reserveNickname,
  sharedCommunityIds,
} from "./search";
import type { PersonSummary, ProfileRecord, SearchIndexRecord } from "./types";

type FriendRow = { status?: string; pairId?: string };

export async function profileFor(uid: string): Promise<ProfileRecord | null> {
  return (await db().ref(`encryptedData/profiles/${uid}`).get()).val() as ProfileRecord | null;
}

async function friendRow(uid: string, otherUid: string): Promise<FriendRow | null> {
  return (await db().ref(`userFriends/${uid}/${otherUid}`).get()).val() as FriendRow | null;
}

async function friendshipBetween(first: string, second: string): Promise<{ status?: string; requesterId?: string } | null> {
  return (await db().ref(`friendships/${pairId(first, second)}`).get()).val() as { status?: string; requesterId?: string } | null;
}

export async function friendStatusFor(uid: string, otherUid: string): Promise<PersonSummary["friendStatus"]> {
  if (await isBlocked(uid, otherUid)) return "blocked";
  const row = await friendRow(uid, otherUid);
  if (row?.status === "friend") return "friend";
  if (row?.status === "pending_in") return "pending_in";
  if (row?.status === "pending_out") return "pending_out";
  const pair = await friendshipBetween(uid, otherUid);
  if (pair?.status === "accepted") return "friend";
  if (pair?.status === "pending") return pair.requesterId === uid ? "pending_out" : "pending_in";
  return "none";
}

async function mutualFriendsCount(uid: string, otherUid: string): Promise<number> {
  const [mine, theirs] = await Promise.all([
    db().ref(`userFriends/${uid}`).get(),
    db().ref(`userFriends/${otherUid}`).get(),
  ]);
  const mineFriends = new Set(Object.entries((mine.val() ?? {}) as Record<string, FriendRow>)
    .filter(([, row]) => row?.status === "friend").map(([key]) => key));
  return Object.entries((theirs.val() ?? {}) as Record<string, FriendRow>)
    .filter(([key, row]) => row?.status === "friend" && mineFriends.has(key)).length;
}

export async function personSummary(
  uid: string,
  targetUid: string,
  originGroupId?: string,
): Promise<PersonSummary> {
  const [profile, index, sharedIds, status, mutual] = await Promise.all([
    profileFor(targetUid),
    db().ref(`userSearchIndex/${targetUid}`).get(),
    sharedCommunityIds(uid, targetUid),
    friendStatusFor(uid, targetUid),
    mutualFriendsCount(uid, targetUid),
  ]);
  if (!profile) throw new HttpsError("not-found", "PERSON_NOT_FOUND");
  const indexed = index.val() as SearchIndexRecord | null;
  const messagePolicy = profile.messagePolicy === "friends" ? "friends" : "community";
  const friend = status === "friend";
  const canMessageNow = canMessage({
    blocked: status === "blocked",
    friend,
    sharedCommunities: sharedIds.length,
    messagePolicy,
  });
  const sharedCommunities: { id: string; name: string }[] = [];
  for (const groupId of sharedIds.slice(0, 6)) {
    sharedCommunities.push({ id: groupId, name: await communityName(groupId) });
  }
  let role: PersonSummary["role"];
  if (originGroupId && sharedIds.includes(originGroupId)) {
    const membership = (await db().ref(`e2eeGroups/${originGroupId}/members/${targetUid}`).get()).val() as { role?: unknown } | null;
    if (membership) {
      role = {
        groupId: originGroupId,
        groupName: await communityName(originGroupId),
        role: typeof membership.role === "string" ? membership.role : "member",
      };
    }
  }
  return {
    uid: targetUid,
    name: typeof profile.name === "string" ? profile.name : "KOINO member",
    nickname: typeof profile.nickname === "string" ? profile.nickname : "",
    image: safeImage(profile.image),
    sharedCommunities,
    mutualFriendsCount: mutual,
    friendStatus: status,
    canMessage: canMessageNow,
    canRequest: canRequestFriend({
      blocked: status === "blocked",
      sharedCommunities: sharedIds.length,
      discoverableByName: indexed?.discoverable?.name !== false,
      discoverableByNickname: indexed?.discoverable?.nickname !== false,
    }) && !friend && status === "none",
    messagePolicy,
    ...(role ? { role } : {}),
  };
}

function rankResult(query: string, index: SearchIndexRecord, shared: number, mutual: number): number {
  const folded = foldName(query);
  const handle = query.trim().toLowerCase().replace(/^@/, "");
  if (index.nickname && index.nickname.toLowerCase() === handle) return 1000 + shared * 10 + mutual;
  if (index.nameFold && index.nameFold === folded) return 900 + shared * 10 + mutual;
  const words = index.nameFold.split(" ");
  if (words.includes(folded)) return 800 + shared * 10 + mutual;
  if (index.nameFold.startsWith(folded)) return 700 + shared * 10 + mutual;
  return 500 + shared * 10 + mutual;
}

async function candidateIndexes(uids: string[]): Promise<SearchIndexRecord[]> {
  const unique = [...new Set(uids)].slice(0, 60);
  const records = await Promise.all(unique.map(async (uid) =>
    (await db().ref(`userSearchIndex/${uid}`).get()).val() as SearchIndexRecord | null));
  return records.filter((record): record is SearchIndexRecord => Boolean(record && typeof record.uid === "string"));
}

export const koinoFindPeople = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { query?: unknown; suggestions?: unknown };
  const suggestions = data.suggestions === true;
  const query = typeof data.query === "string" ? data.query.trim() : "";
  if (!suggestions && query.length < 3) return { results: [] };

  if (suggestions) {
    await enforceRateLimits(uid, [RATE.searchMinute, RATE.searchDay]);
    const [mine, friendRows, blockRows] = await Promise.all([
      db().ref(`encryptedData/userGroups/${uid}`).get(),
      db().ref(`userFriends/${uid}`).get(),
      db().ref(`blocks/${uid}`).get(),
    ]);
    const excluded = new Set<string>([uid, ...Object.keys((friendRows.val() ?? {}) as Record<string, unknown>), ...Object.keys((blockRows.val() ?? {}) as Record<string, unknown>)]);
    const communityIds = Object.keys((mine.val() ?? {}) as Record<string, unknown>).slice(0, 5);
    const candidates = new Map<string, number>();
    for (const groupId of communityIds) {
      const members = (await db().ref(`e2eeGroups/${groupId}/members`).get()).val() as Record<string, unknown> | null;
      for (const memberUid of Object.keys(members ?? {})) {
        if (excluded.has(memberUid)) continue;
        candidates.set(memberUid, (candidates.get(memberUid) ?? 0) + 1);
      }
    }
    const indexes = (await candidateIndexes([...candidates.keys()]))
      .filter((index) => index.discoverable?.name !== false || index.discoverable?.nickname !== false)
      .sort((a, b) => (candidates.get(b.uid) ?? 0) - (candidates.get(a.uid) ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 10);
    const results = await Promise.all(indexes.map((index) => personSummary(uid, index.uid)));
    return { results };
  }

  const emailShape = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(query);
  await enforceRateLimits(uid, emailShape
    ? [RATE.searchMinute, RATE.searchDay, RATE.emailHour]
    : [RATE.searchMinute, RATE.searchDay]);

  const candidates = new Map<string, number>(); // uid -> base rank hint

  // 1. Exact email through Firebase Auth; never stored or returned.
  if (emailShape) {
    try {
      const user = await auth().getUserByEmail(query.toLowerCase());
      if (user.uid !== uid && !user.disabled) {
        const [profile, blocked] = await Promise.all([profileFor(user.uid), isBlocked(uid, user.uid)]);
        if (profile && !blocked && profile.discoverable?.email !== false) candidates.set(user.uid, 2000);
      }
    } catch {
      // Identical answer for "no account", "opted out" and "blocked".
    }
  }

  // 2. Exact nickname handle.
  if (!emailShape) {
    const handle = query.trim().toLowerCase().replace(/^@/, "");
    if (/^[a-z][a-z0-9._]*[a-z0-9]$/.test(handle)) {
      const target = (await db().ref(`nicknames/${nicknameKey(handle)}`).get()).val();
      if (typeof target === "string" && target !== uid) {
        const [profile, blocked] = await Promise.all([profileFor(target), isBlocked(uid, target)]);
        if (profile && !blocked && profile.discoverable?.nickname !== false) {
          candidates.set(target, Math.max(candidates.get(target) ?? 0, 1500));
        }
      }
    }

    // 3. Name-token intersection.
    const tokens = queryTokens(query);
    const buckets = await Promise.all(tokens.map(async (token) =>
      Object.keys((await db().ref(`searchTokens/${token}`).get()).val() ?? {}) as string[]));
    if (buckets.length) {
      const [first, ...rest] = buckets;
      for (const candidate of first) {
        if (rest.every((bucket) => bucket.includes(candidate))) candidates.set(candidate, Math.max(candidates.get(candidate) ?? 0, 100));
      }
    }
  }

  const [friendRows, blockRows] = await Promise.all([
    db().ref(`userFriends/${uid}`).get(),
    db().ref(`blocks/${uid}`).get(),
  ]);
  const friendStatuses = (friendRows.val() ?? {}) as Record<string, FriendRow>;
  const blocked = new Set(Object.keys((blockRows.val() ?? {}) as Record<string, unknown>));
  const indexes = await candidateIndexes([...candidates.keys()]);
  const queryTokenList = emailShape ? [] : queryTokens(query);
  const eligible = indexes.filter((index) =>
    index.uid !== uid
    && !blocked.has(index.uid)
    && (emailShape ? true : queryTokenList.every((token) => index.tokens?.includes(token)))
    && (emailShape
      ? index.discoverable?.email !== false
      : index.discoverable?.name !== false || index.discoverable?.nickname !== false));

  const scored = await Promise.all(eligible.slice(0, 20).map(async (index) => {
    const shared = await sharedCommunityIds(uid, index.uid);
    const mutual = await mutualFriendsCount(uid, index.uid);
    const base = candidates.get(index.uid) ?? 0;
    const score = Math.max(base, rankResult(query, index, shared.length, mutual));
    return { index, score: score + (friendStatuses[index.uid]?.status === "friend" ? 25 : 0) };
  }));
  scored.sort((a, b) => b.score - a.score || a.index.name.localeCompare(b.index.name));

  const results = await Promise.all(scored.slice(0, 20).map(({ index }) => personSummary(uid, index.uid)));
  return { results };
});

export const koinoGetPerson = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  await enforceRateLimits(uid, [RATE.personMinute]);
  const data = (request.data ?? {}) as { uid?: unknown; groupId?: unknown };
  const targetUid = id(data.uid);
  if (targetUid === uid) throw new HttpsError("invalid-argument", "SELF");
  if (await isBlocked(uid, targetUid)) throw new HttpsError("permission-denied", "BLOCKED");
  const originGroupId = typeof data.groupId === "string" ? id(data.groupId) : undefined;
  return { person: await personSummary(uid, targetUid, originGroupId) };
});

function handleFromName(name: string): string {
  const folded = foldName(name).replace(/[^a-z0-9 ]/g, "").trim();
  const words = folded.split(" ").filter(Boolean);
  const base = (words.length > 1 ? `${words[0]}.${words[words.length - 1]}` : words[0] ?? "koino").slice(0, 20);
  return base.length >= 3 ? base : `${base}koino`.slice(0, 20);
}

export async function ensureNicknameFor(uid: string): Promise<string> {
  const profile = await profileFor(uid);
  if (!profile) throw new HttpsError("failed-precondition", "PROFILE_MISSING");
  if (typeof profile.nickname === "string" && profile.nickname) return profile.nickname;
  const base = handleFromName(typeof profile.name === "string" ? profile.name : "KOINO member");
  let candidate = base;
  let reserved = false;
  for (let attempt = 0; attempt < 30 && !reserved; attempt += 1) {
    try {
      await reserveNickname(candidate, uid);
      reserved = true;
    } catch {
      candidate = `${base.slice(0, 17)}${attempt + 2}`;
    }
  }
  if (!reserved) {
    const suggestions = await nicknameSuggestions(base);
    candidate = suggestions[0] ?? `koino${Date.now().toString(36).slice(-4)}`;
    await reserveNickname(candidate, uid);
  }
  await db().ref(`encryptedData/profiles/${uid}/nickname`).set(candidate);
  await db().ref(`profiles/${uid}/nickname`).set(candidate);
  await rebuildSearchIndex(uid);
  await refreshProfileSnapshots(uid);
  return candidate;
}

export const koinoEnsureHandle = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  return { nickname: await ensureNicknameFor(uid) };
});

export const koinoSetNickname = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { nickname?: unknown };
  const nickname = normalizeNickname(data.nickname);
  const profile = await profileFor(uid);
  if (!profile) throw new HttpsError("failed-precondition", "PROFILE_MISSING");
  const previous = typeof profile.nickname === "string" ? profile.nickname : "";
  if (previous === nickname) return { nickname };
  await reserveNickname(nickname, uid);
  await db().ref().update({
    [`encryptedData/profiles/${uid}/nickname`]: nickname,
    [`encryptedData/profiles/${uid}/updatedAt`]: new Date().toISOString(),
    [`profiles/${uid}/nickname`]: nickname,
  });
  if (previous) await releaseNickname(previous, uid);
  await rebuildSearchIndex(uid);
  await refreshProfileSnapshots(uid);
  return { nickname };
});

export const koinoSetPrivacy = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { discoverable?: unknown; messagePolicy?: unknown };
  const profile = await profileFor(uid);
  if (!profile) throw new HttpsError("failed-precondition", "PROFILE_MISSING");
  const current = profile.discoverable ?? {};
  const discoverable = {
    name: typeof (data.discoverable as Record<string, unknown> | undefined)?.name === "boolean"
      ? Boolean((data.discoverable as Record<string, boolean>).name) : current.name !== false,
    nickname: typeof (data.discoverable as Record<string, unknown> | undefined)?.nickname === "boolean"
      ? Boolean((data.discoverable as Record<string, boolean>).nickname) : current.nickname !== false,
    email: typeof (data.discoverable as Record<string, unknown> | undefined)?.email === "boolean"
      ? Boolean((data.discoverable as Record<string, boolean>).email) : current.email !== false,
  };
  const messagePolicy = data.messagePolicy === "friends" || data.messagePolicy === "community"
    ? data.messagePolicy
    : profile.messagePolicy === "friends" ? "friends" : "community";
  await db().ref().update({
    [`encryptedData/profiles/${uid}/discoverable`]: discoverable,
    [`encryptedData/profiles/${uid}/messagePolicy`]: messagePolicy,
    [`encryptedData/profiles/${uid}/updatedAt`]: new Date().toISOString(),
  });
  await rebuildSearchIndex(uid);
  return { discoverable, messagePolicy };
});
