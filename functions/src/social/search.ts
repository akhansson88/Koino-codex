import { HttpsError } from "firebase-functions/v2/https";

import { db, safeImage } from "./guards";
import { foldName, nicknameKey, searchTokensFor } from "./normalize";
import type { ProfileRecord, SearchIndexRecord } from "./types";

export { normalizeNickname, validateFullName, searchTokensFor, foldName, queryTokens, nicknameKey } from "./normalize";

export async function nicknameSuggestions(base: string): Promise<string[]> {
  const cleaned = base.replace(/[^a-z0-9._]/g, "").slice(0, 16) || "koino";
  const candidates: string[] = [];
  for (let index = 2; candidates.length < 3 && index < 40; index += 1) candidates.push(`${cleaned}${index}`);
  const available: string[] = [];
  for (const candidate of candidates) {
    if (candidate.length > 20) continue;
    if (!(await db().ref(`nicknames/${nicknameKey(candidate)}`).get()).exists()) available.push(candidate);
    if (available.length === 3) break;
  }
  return available;
}

export async function reserveNickname(nickname: string, uid: string): Promise<void> {
  const result = await db().ref(`nicknames/${nicknameKey(nickname)}`).transaction((current) => {
    if (current === null || current === uid) return uid;
    return undefined;
  });
  if (!result.committed) {
    throw new HttpsError("already-exists", "NICKNAME_TAKEN", {
      suggestions: await nicknameSuggestions(nickname),
    });
  }
}

export async function releaseNickname(nickname: unknown, uid: string): Promise<void> {
  if (typeof nickname !== "string" || !nickname) return;
  await db().ref(`nicknames/${nicknameKey(nickname)}`).transaction((current) => current === uid ? null : undefined);
}

export async function communityIdsFor(uid: string): Promise<string[]> {
  const [mirror, memberships] = await Promise.all([
    db().ref(`encryptedData/userGroups/${uid}`).get(),
    db().ref(`userGroups/${uid}`).get(),
  ]);
  const ids = new Set<string>([
    ...Object.keys((mirror.val() ?? {}) as Record<string, unknown>),
    ...Object.keys((memberships.val() ?? {}) as Record<string, unknown>),
  ]);
  return [...ids];
}

export async function sharedCommunityIds(first: string, second: string): Promise<string[]> {
  const [a, b] = await Promise.all([communityIdsFor(first), communityIdsFor(second)]);
  const set = new Set(a);
  return b.filter((groupId) => set.has(groupId));
}

export async function communityName(groupId: string): Promise<string> {
  const info = (await db().ref(`encryptedData/groups/${groupId}`).get()).val() as { name?: unknown } | null;
  return typeof info?.name === "string" && info.name.trim() ? info.name.trim() : "KOINO";
}

export function publicIndex(uid: string, profile: ProfileRecord, communityIds: string[]): SearchIndexRecord {
  const discoverable = {
    name: profile.discoverable?.name !== false,
    nickname: profile.discoverable?.nickname !== false,
    email: profile.discoverable?.email !== false,
  };
  return {
    uid,
    name: typeof profile.name === "string" ? profile.name : "KOINO member",
    nameFold: foldName(typeof profile.name === "string" ? profile.name : ""),
    nickname: typeof profile.nickname === "string" ? profile.nickname : "",
    image: safeImage(profile.image),
    communityIds: Object.fromEntries(communityIds.map((groupId) => [groupId, true as const])),
    discoverable,
    tokens: searchTokensFor(
      typeof profile.name === "string" ? profile.name : "",
      typeof profile.nickname === "string" ? profile.nickname : "",
    ),
    updatedAt: new Date().toISOString(),
  };
}

export async function rebuildSearchIndex(uid: string): Promise<void> {
  const profile = (await db().ref(`encryptedData/profiles/${uid}`).get()).val() as ProfileRecord | null;
  if (!profile || typeof profile.name !== "string") {
    await removeSearchIndex(uid);
    return;
  }
  const previous = (await db().ref(`userSearchIndex/${uid}`).get()).val() as SearchIndexRecord | null;
  const index = publicIndex(uid, profile, await communityIdsFor(uid));
  const updates: Record<string, unknown> = { [`userSearchIndex/${uid}`]: index };
  const next = new Set(index.tokens ?? []);
  for (const token of previous?.tokens ?? []) {
    if (!next.has(token)) updates[`searchTokens/${token}/${uid}`] = null;
  }
  for (const token of next) updates[`searchTokens/${token}/${uid}`] = true;
  await db().ref().update(updates);
}

export async function removeSearchIndex(uid: string): Promise<void> {
  const previous = (await db().ref(`userSearchIndex/${uid}`).get()).val() as SearchIndexRecord | null;
  const updates: Record<string, unknown> = { [`userSearchIndex/${uid}`]: null };
  for (const token of previous?.tokens ?? []) updates[`searchTokens/${token}/${uid}`] = null;
  await db().ref().update(updates);
}

/**
 * Keeps denormalised names/handles/avatars fresh in friends' lists and open
 * conversations after a profile or handle change.
 */
export async function refreshProfileSnapshots(uid: string): Promise<void> {
  const profile = (await db().ref(`encryptedData/profiles/${uid}`).get()).val() as ProfileRecord | null;
  if (!profile) return;
  const snapshot = {
    name: typeof profile.name === "string" ? profile.name : "KOINO member",
    nickname: typeof profile.nickname === "string" ? profile.nickname : "",
    image: safeImage(profile.image),
  };

  const friends = (await db().ref(`userFriends/${uid}`).get()).val() as Record<string, { status?: string }> | null;
  const updates: Record<string, unknown> = {};
  for (const friendUid of Object.keys(friends ?? {})) {
    updates[`userFriends/${friendUid}/${uid}/name`] = snapshot.name;
    updates[`userFriends/${friendUid}/${uid}/nickname`] = snapshot.nickname;
    updates[`userFriends/${friendUid}/${uid}/image`] = snapshot.image;
  }

  const threads = (await db().ref(`userDmThreads/${uid}`).get()).val() as Record<string, { otherUid?: unknown }> | null;
  for (const [threadId, row] of Object.entries(threads ?? {})) {
    const otherUid = typeof row?.otherUid === "string" ? row.otherUid : "";
    if (!otherUid) continue;
    updates[`userDmThreads/${otherUid}/${threadId}/otherName`] = snapshot.name;
    updates[`userDmThreads/${otherUid}/${threadId}/otherNickname`] = snapshot.nickname;
    updates[`userDmThreads/${otherUid}/${threadId}/otherImage`] = snapshot.image;
  }
  if (Object.keys(updates).length) await db().ref().update(updates);
}
