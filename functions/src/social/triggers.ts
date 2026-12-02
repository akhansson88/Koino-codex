import { getDatabase } from "firebase-admin/database";
import { logger } from "firebase-functions";
import { onValueCreated, onValueWritten } from "firebase-functions/v2/database";

import { adminApp } from "../firebase-admin";
import { emulatorTestConfiguration } from "../emulator-safety";
import { pushCopy } from "../push-copy.generated";
import { pushAllowed, recipientLanguage, sendExpoPush } from "../push-delivery";
import { db, isBlocked } from "./guards";
import { rebuildSearchIndex, refreshProfileSnapshots, removeSearchIndex } from "./search";
import type { ProfileRecord } from "./types";

const triggerRegion = emulatorTestConfiguration() ? "us-central1" : "europe-west1";

export const onProfileChanged = onValueWritten(
  { ref: "/encryptedData/profiles/{uid}", region: triggerRegion, retry: true },
  async (event) => {
    const uid = event.params.uid;
    if (!uid) return;
    const before = (event.data.before.val() ?? {}) as ProfileRecord;
    const after = (event.data.after.val() ?? {}) as ProfileRecord;
    if (!event.data.after.exists()) {
      await removeSearchIndex(uid);
      return;
    }
    const identityChanged = before.name !== after.name
      || before.nickname !== after.nickname
      || JSON.stringify(before.image ?? null) !== JSON.stringify(after.image ?? null)
      || before.discoverable?.name !== after.discoverable?.name
      || before.discoverable?.nickname !== after.discoverable?.nickname
      || before.discoverable?.email !== after.discoverable?.email;
    if (!identityChanged) {
      const indexed = await db().ref(`userSearchIndex/${uid}`).get();
      if (indexed.exists()) return;
    }
    await rebuildSearchIndex(uid);
    await refreshProfileSnapshots(uid);
  },
);

export const onMembershipChanged = onValueWritten(
  { ref: "/e2eeGroups/{groupId}/members/{uid}", region: triggerRegion, retry: true },
  async (event) => {
    const { groupId, uid } = event.params;
    if (!groupId || !uid) return;
    const exists = event.data.after.exists();
    await db().ref().update({
      [`userSearchIndex/${uid}/communityIds/${groupId}`]: exists ? true : null,
      [`userSearchIndex/${uid}/updatedAt`]: new Date().toISOString(),
    });
  },
);

export const sendDmPush = onValueCreated(
  { ref: "/dmMessages/{threadId}/{messageId}", region: triggerRegion, retry: true },
  async (event) => {
    const { threadId, messageId } = event.params;
    if (!threadId || !messageId) return;
    const message = event.data.val() as { senderId?: string; kind?: string; text?: string; meta?: { reference?: string; requestTitle?: string } } | null;
    if (!message?.senderId || message.kind === "system") return;
    const database = getDatabase(adminApp);
    const thread = (await database.ref(`dmThreads/${threadId}`).get()).val() as { members?: Record<string, true> } | null;
    const recipientId = Object.keys(thread?.members ?? {}).find((uid) => uid !== message.senderId);
    if (!recipientId) return;
    if (await isBlocked(message.senderId, recipientId)) return;
    if (!(await pushAllowed(database, recipientId, "dm"))) return;
    const row = (await database.ref(`userDmThreads/${recipientId}/${threadId}`).get()).val() as { muted?: boolean } | null;
    if (row?.muted) return;
    const [senderProfile, preferences] = await Promise.all([
      database.ref(`encryptedData/profiles/${message.senderId}/name`).get(),
      database.ref(`encryptedData/notificationPreferences/${recipientId}`).get(),
    ]);
    const senderName = typeof senderProfile.val() === "string" && senderProfile.val().trim()
      ? senderProfile.val().trim() : "KOINO";
    const previewAllowed = (preferences.val() as { messagePreview?: boolean } | null)?.messagePreview !== false;
    const language = await recipientLanguage(database, recipientId);
    const copy = pushCopy[language];
    const preview = message.kind === "verse"
      ? `📖 ${message.meta?.reference ?? "Verse"}`
      : message.kind === "prayer"
        ? `🙏 ${message.meta?.requestTitle ?? "Prayer request"}`
        : (message.text ?? "").slice(0, 140);
    const body = previewAllowed
      ? copy.dmPreview.replace("{name}", senderName).replace("{text}", preview)
      : copy.newMessageFrom.replace("{name}", senderName);
    const unread = (await database.ref(`userDmThreads/${recipientId}/${threadId}/unreadCount`).get()).val();
    const badge = typeof unread === "number" ? unread : 1;
    await sendExpoPush(database, recipientId, `dm:${messageId}`, {
      title: "KOINO",
      body,
      sound: "default",
      badge,
      priority: "high",
      channelId: "messages",
      data: { type: "dm", threadId },
    });
  },
);

export const sendFriendPush = onValueWritten(
  { ref: "/friendships/{pairId}", region: triggerRegion, retry: true },
  async (event) => {
    const before = (event.data.before.val() ?? null) as { status?: string } | null;
    const after = (event.data.after.val() ?? null) as {
      status?: string; requesterId?: string; addresseeId?: string;
    } | null;
    if (!after || !after.requesterId || !after.addresseeId) return;
    const database = getDatabase(adminApp);
    let recipientId: string | undefined;
    let template: string | undefined;
    if (after.status === "pending" && before?.status !== "pending") {
      recipientId = after.addresseeId;
      template = "friendRequest";
    } else if (after.status === "accepted" && before?.status === "pending") {
      recipientId = after.requesterId;
      template = "friendAccepted";
    }
    if (!recipientId || !template) return;
    if (!(await pushAllowed(database, recipientId, "friendRequests"))) return;
    const actorId = template === "friendRequest" ? after.requesterId : after.addresseeId;
    const actor = (await database.ref(`encryptedData/profiles/${actorId}/name`).get()).val();
    const actorName = typeof actor === "string" && actor.trim() ? actor.trim() : "KOINO";
    const language = await recipientLanguage(database, recipientId);
    const copy = pushCopy[language];
    const body = (template === "friendRequest" ? copy.friendRequest : copy.friendAccepted).replace("{name}", actorName);
    try {
      await sendExpoPush(database, recipientId, `friend:${event.params.pairId}`, {
        title: "KOINO",
        body,
        sound: "default",
        priority: "high",
        channelId: "messages",
        data: {
          type: template === "friendRequest" ? "friend_request" : "friend_accepted",
          uid: actorId,
        },
      });
    } catch (error) {
      logger.error("friend push failed", { message: error instanceof Error ? error.message : "unknown" });
    }
  },
);
