import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db, id, optionalText, requireVerifiedCaller } from "./guards";
import { enforceRateLimits, RATE } from "./rate-limit";

export const koinoReport = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  await enforceRateLimits(uid, [RATE.reportDay]);
  const data = (request.data ?? {}) as {
    targetType?: unknown; targetUserId?: unknown; threadId?: unknown;
    messageId?: unknown; reason?: unknown; note?: unknown;
  };
  const targetType = data.targetType === "profile" || data.targetType === "dm_message" ? data.targetType : null;
  if (!targetType) throw new HttpsError("invalid-argument", "INVALID_REPORT");
  const targetUserId = id(data.targetUserId);
  if (targetUserId === uid) throw new HttpsError("invalid-argument", "SELF");
  const reason = data.reason === "harassment" || data.reason === "spam" || data.reason === "abuse" || data.reason === "other"
    ? data.reason : "other";
  const note = optionalText(data.note, 500);

  let messageSnapshot: Record<string, unknown> | undefined;
  let threadId: string | undefined;
  if (targetType === "dm_message") {
    if (typeof data.threadId !== "string" || typeof data.messageId !== "string") {
      throw new HttpsError("invalid-argument", "INVALID_REPORT");
    }
    threadId = id(data.threadId);
    const messageId = id(data.messageId);
    const thread = (await db().ref(`dmThreads/${threadId}`).get()).val() as { members?: Record<string, true> } | null;
    if (thread?.members?.[uid] !== true) throw new HttpsError("permission-denied", "THREAD_NOT_FOUND");
    const message = (await db().ref(`dmMessages/${threadId}/${messageId}`).get()).val() as Record<string, unknown> | null;
    if (!message) throw new HttpsError("not-found", "MESSAGE_NOT_FOUND");
    messageSnapshot = {
      id: messageId,
      senderId: message.senderId,
      kind: message.kind,
      text: typeof message.text === "string" ? message.text.slice(0, 4000) : null,
      meta: message.meta ?? null,
      createdAt: message.createdAt ?? null,
    };
  }

  const reportRef = db().ref("reports").push();
  const reportId = reportRef.key;
  if (!reportId) throw new HttpsError("internal", "REPORT_NOT_STORED");
  await reportRef.set({
    id: reportId,
    reporterId: uid,
    targetType,
    targetUserId,
    reason,
    ...(threadId ? { threadId } : {}),
    ...(typeof data.messageId === "string" ? { messageId: id(data.messageId) } : {}),
    ...(messageSnapshot ? { messageSnapshot } : {}),
    ...(note ? { note } : {}),
    createdAt: new Date().toISOString(),
    status: "open",
  });
  return { reportId, status: "open" as const };
});

export async function listReports(status: unknown): Promise<unknown[]> {
  const snapshot = await db().ref("reports").orderByChild("createdAt").limitToLast(200).get();
  const records = Object.values((snapshot.val() ?? {}) as Record<string, Record<string, unknown>>);
  const filtered = status === "resolved" || status === "open"
    ? records.filter((record) => record.status === status)
    : records;
  return filtered.sort((left, right) => String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? "")));
}

export async function resolveReport(reportId: string, uid: string, action: string, note?: string) {
  const report = (await db().ref(`reports/${reportId}`).get()).val() as Record<string, unknown> | null;
  if (!report) throw new HttpsError("not-found", "REPORT_NOT_FOUND");
  const updates: Record<string, unknown> = {
    [`reports/${reportId}/status`]: "resolved",
    [`reports/${reportId}/resolvedAt`]: new Date().toISOString(),
    [`reports/${reportId}/resolvedBy`]: uid,
    [`reports/${reportId}/resolution`]: action === "delete_content" ? "content_removed" : "resolved",
    ...(note ? { [`reports/${reportId}/resolutionNote`]: note } : {}),
  };
  if (action === "delete_content" && typeof report.threadId === "string" && typeof report.messageId === "string") {
    updates[`dmMessages/${report.threadId}/${report.messageId}/text`] = null;
    updates[`dmMessages/${report.threadId}/${report.messageId}/meta`] = null;
    updates[`dmMessages/${report.threadId}/${report.messageId}/deletedAt`] = new Date().toISOString();
    updates[`dmMessages/${report.threadId}/${report.messageId}/deletedBy`] = uid;
  }
  await db().ref().update(updates);
  return { ok: true };
}
