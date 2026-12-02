import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db, id, isBlocked, optionalText, pairId, requireVerifiedCaller, safeImage } from "./guards";
import { canMessage } from "./eligibility";
import { enforceRateLimits, RATE } from "./rate-limit";
import { communityName, sharedCommunityIds } from "./search";
import { friendStatusFor, profileFor } from "./people";
import type { DmKind, DmMeta, ProfileRecord } from "./types";

type Thread = {
  id: string;
  members: Record<string, true>;
  createdAt: string;
  lastMessageAt?: string;
  lastMessageId?: string;
  lastMessage?: { kind: DmKind; text: string; senderId: string; at: string };
  originGroupId?: string;
  originGroupName?: string;
};

type Message = {
  id: string;
  senderId: string;
  kind: DmKind;
  text?: string;
  createdAt: string;
  meta?: DmMeta;
  deletedAt?: string;
  deletedBy?: string;
  clientId?: string;
};

const MAX_TEXT = 4000;

function otherMember(thread: Thread, uid: string): string {
  const other = Object.keys(thread.members ?? {}).find((member) => member !== uid);
  if (!other) throw new HttpsError("failed-precondition", "THREAD_NOT_FOUND");
  return other;
}

async function readThread(threadId: string): Promise<Thread> {
  const thread = (await db().ref(`dmThreads/${threadId}`).get()).val() as Thread | null;
  if (!thread) throw new HttpsError("not-found", "THREAD_NOT_FOUND");
  return thread;
}

function threadIdFor(first: string, second: string): string {
  return pairId(first, second);
}

function personRow(profile: ProfileRecord | null, otherUid: string) {
  return {
    otherUid,
    otherName: typeof profile?.name === "string" ? profile.name : "KOINO member",
    otherNickname: typeof profile?.nickname === "string" ? profile.nickname : "",
    otherImage: safeImage(profile?.image),
  };
}

async function eligibility(uid: string, otherUid: string, target: ProfileRecord | null) {
  if (await isBlocked(uid, otherUid)) throw new HttpsError("permission-denied", "BLOCKED");
  const [status, shared] = await Promise.all([friendStatusFor(uid, otherUid), sharedCommunityIds(uid, otherUid)]);
  const friend = status === "friend";
  const policy = target?.messagePolicy === "friends" ? "friends" : "community";
  if (!canMessage({ blocked: false, friend, sharedCommunities: shared.length, messagePolicy: policy })) {
    if (!friend && shared.length === 0) throw new HttpsError("permission-denied", "NO_SHARED_CONTEXT");
    throw new HttpsError("permission-denied", "FRIENDS_ONLY");
  }
  return { friend, shared };
}

export const koinoOpenDm = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { toUid?: unknown; originGroupId?: unknown };
  const toUid = id(data.toUid);
  if (toUid === uid) throw new HttpsError("invalid-argument", "SELF");
  const target = await profileFor(toUid);
  if (!target) throw new HttpsError("not-found", "PERSON_NOT_FOUND");
  const { friend, shared } = await eligibility(uid, toUid, target);

  const threadId = threadIdFor(uid, toUid);
  const existing = (await db().ref(`dmThreads/${threadId}`).get()).val() as Thread | null;
  if (!existing) {
    if (!friend) await enforceRateLimits(uid, [RATE.dmNewDay]);
    const now = new Date().toISOString();
    const originGroupId = typeof data.originGroupId === "string" && shared.includes(data.originGroupId)
      ? data.originGroupId : undefined;
    const thread: Thread = {
      id: threadId,
      members: { [uid]: true, [toUid]: true },
      createdAt: now,
      ...(originGroupId ? { originGroupId, originGroupName: await communityName(originGroupId) } : {}),
    };
    await db().ref(`dmThreads/${threadId}`).set(thread);
  }
  const thread = existing ?? (await db().ref(`dmThreads/${threadId}`).get()).val() as Thread;
  return {
    threadId,
    canSend: true,
    friend,
    other: personRow(target, toUid),
    ...(thread.originGroupName ? { originGroupName: thread.originGroupName } : {}),
    sharedCommunities: await Promise.all(shared.slice(0, 6).map(async (groupId) => ({ id: groupId, name: await communityName(groupId) }))),
  };
});

function previewFor(kind: DmKind, text: string, meta?: DmMeta): string {
  if (kind === "verse") return `📖 ${meta?.reference ?? "Verse"}`;
  if (kind === "prayer") return `🙏 ${meta?.requestTitle ?? "Prayer request"}`;
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

export const koinoSendDm = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as {
    threadId?: unknown; text?: unknown; kind?: unknown; meta?: unknown; clientId?: unknown;
  };
  const threadId = id(data.threadId);
  const thread = await readThread(threadId);
  if (thread.members?.[uid] !== true) throw new HttpsError("permission-denied", "THREAD_NOT_FOUND");
  const otherUid = otherMember(thread, uid);
  const target = await profileFor(otherUid);
  if (!target) throw new HttpsError("not-found", "PERSON_NOT_FOUND");
  const { friend } = await eligibility(uid, otherUid, target);

  const kind: DmKind = data.kind === "verse" || data.kind === "prayer" ? data.kind : "text";
  if (data.kind === "system") throw new HttpsError("invalid-argument", "INVALID_KIND");
  let text = typeof data.text === "string" ? data.text.trim() : "";
  const meta = data.meta && typeof data.meta === "object" ? data.meta as DmMeta : undefined;
  if (kind === "text" && (!text || text.length > MAX_TEXT)) throw new HttpsError("invalid-argument", "MESSAGE_TOO_LONG");
  if (kind !== "text") {
    if (text.length > MAX_TEXT) throw new HttpsError("invalid-argument", "MESSAGE_TOO_LONG");
    if (kind === "verse" && typeof meta?.reference !== "string") throw new HttpsError("invalid-argument", "INVALID_META");
    if (kind === "prayer" && typeof meta?.requestTitle !== "string") throw new HttpsError("invalid-argument", "INVALID_META");
  }

  await enforceRateLimits(uid, [RATE.dmMinute, RATE.dmDay]);

  const clientId = typeof data.clientId === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(data.clientId)
    ? data.clientId : undefined;
  if (clientId) {
    const previous = (await db().ref(`dmClientReceipts/${threadId}/${uid}/${clientId}`).get()).val() as { messageId?: unknown } | null;
    if (typeof previous?.messageId === "string") {
      const message = (await db().ref(`dmMessages/${threadId}/${previous.messageId}`).get()).val() as Message | null;
      if (message) return { message: { ...message, clientId } };
    }
  }

  const [me, tokensSnapshot] = await Promise.all([profileFor(uid), db().ref(`userDmThreads/${otherUid}/${threadId}`).get()]);
  const now = new Date().toISOString();
  const messageRef = db().ref(`dmMessages/${threadId}`).push();
  const messageId = messageRef.key;
  if (!messageId) throw new HttpsError("internal", "MESSAGE_NOT_STORED");
  const message: Message = {
    id: messageId,
    senderId: uid,
    kind,
    createdAt: now,
    ...(text ? { text } : {}),
    ...(meta ? { meta } : {}),
    ...(clientId ? { clientId } : {}),
  };
  const preview = previewFor(kind, text, meta);

  // The recipient's unread counter is updated atomically so two senders cannot
  // overwrite each other's increment.
  const unreadResult = await db().ref(`userDmThreads/${otherUid}/${threadId}/unreadCount`).transaction((current) =>
    (typeof current === "number" ? current : 0) + 1);
  const unread = typeof unreadResult.snapshot.val() === "number" ? unreadResult.snapshot.val() as number : 1;
  const previousRow = (tokensSnapshot.val() ?? {}) as Record<string, unknown>;
  const myRow = (await db().ref(`userDmThreads/${uid}/${threadId}`).get()).val() as Record<string, unknown> | null;
  const recipientRow = personRow(me, uid);
  const senderRow = personRow(target, otherUid);
  const updates: Record<string, unknown> = {
    [`dmMessages/${threadId}/${messageId}`]: message,
    [`dmThreads/${threadId}/lastMessageAt`]: now,
    [`dmThreads/${threadId}/lastMessageId`]: messageId,
    [`dmThreads/${threadId}/lastMessage`]: { kind, text: preview, senderId: uid, at: now },
    [`userDmThreads/${uid}/${threadId}`]: {
      threadId,
      ...senderRow,
      lastMessageAt: now,
      preview,
      lastMessageSenderId: uid,
      unreadCount: 0,
      muted: myRow?.muted === true,
      archived: false,
      updatedAt: now,
      ...(myRow?.createdAt ? { createdAt: myRow.createdAt } : { createdAt: now }),
    },
    [`userDmThreads/${otherUid}/${threadId}`]: {
      threadId,
      ...recipientRow,
      lastMessageAt: now,
      preview,
      lastMessageSenderId: uid,
      unreadCount: unread,
      muted: previousRow.muted === true,
      archived: false,
      updatedAt: now,
      ...(previousRow.createdAt ? { createdAt: previousRow.createdAt } : { createdAt: now }),
    },
  };
  if (clientId) updates[`dmClientReceipts/${threadId}/${uid}/${clientId}`] = { messageId, createdAt: now };
  await db().ref().update(updates);
  void friend;
  return { message: { ...message, clientId } };
});

export const koinoMarkDmRead = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { threadId?: unknown; lastMessageId?: unknown };
  const threadId = id(data.threadId);
  const thread = await readThread(threadId);
  if (thread.members?.[uid] !== true) throw new HttpsError("permission-denied", "THREAD_NOT_FOUND");
  const lastMessageId = optionalText(data.lastMessageId, 160) ?? "";
  await db().ref().update({
    [`userDmThreads/${uid}/${threadId}/unreadCount`]: 0,
    [`userDmThreads/${uid}/${threadId}/updatedAt`]: new Date().toISOString(),
    [`dmReads/${threadId}/${uid}`]: { lastMessageId, at: new Date().toISOString() },
  });
  return { ok: true };
});

export const koinoDeleteDmMessage = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { threadId?: unknown; messageId?: unknown };
  const threadId = id(data.threadId);
  const messageId = id(data.messageId);
  const thread = await readThread(threadId);
  if (thread.members?.[uid] !== true) throw new HttpsError("permission-denied", "THREAD_NOT_FOUND");
  const message = (await db().ref(`dmMessages/${threadId}/${messageId}`).get()).val() as Message | null;
  if (!message || message.senderId !== uid) throw new HttpsError("permission-denied", "MESSAGE_NOT_FOUND");
  if (Date.now() - Date.parse(message.createdAt) > 24 * 60 * 60 * 1000) {
    throw new HttpsError("failed-precondition", "DELETE_WINDOW_CLOSED");
  }
  const now = new Date().toISOString();
  const updates: Record<string, unknown> = {
    [`dmMessages/${threadId}/${messageId}/text`]: null,
    [`dmMessages/${threadId}/${messageId}/meta`]: null,
    [`dmMessages/${threadId}/${messageId}/deletedAt`]: now,
    [`dmMessages/${threadId}/${messageId}/deletedBy`]: uid,
  };
  if (thread.lastMessageId === messageId) {
    updates[`dmThreads/${threadId}/lastMessage/text`] = "Message deleted";
    updates[`userDmThreads/${uid}/${threadId}/preview`] = "Message deleted";
  }
  await db().ref().update(updates);
  return { ok: true };
});

export const koinoDeleteDmThread = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { threadId?: unknown };
  const threadId = id(data.threadId);
  await db().ref(`userDmThreads/${uid}/${threadId}`).remove();
  return { ok: true };
});

export const koinoSetDmFlags = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const data = (request.data ?? {}) as { threadId?: unknown; muted?: unknown; archived?: unknown };
  const threadId = id(data.threadId);
  const updates: Record<string, unknown> = { [`userDmThreads/${uid}/${threadId}/updatedAt`]: new Date().toISOString() };
  if (typeof data.muted === "boolean") updates[`userDmThreads/${uid}/${threadId}/muted`] = data.muted;
  if (typeof data.archived === "boolean") updates[`userDmThreads/${uid}/${threadId}/archived`] = data.archived;
  await db().ref().update(updates);
  return { ok: true };
});
