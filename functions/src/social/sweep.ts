import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";

import { adminApp } from "../firebase-admin";
import { deleteUnverifiedSignup, sweepExpired } from "../signup-guard/store";
import { pairId } from "./guards";
import { completePendingSignup } from "./signup";

const db = () => getDatabase(adminApp);
const auth = () => getAuth(adminApp);

function safeCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) return String((error as { code: unknown }).code);
  return "UNKNOWN";
}

/** Friend requests expire after 30 days; a pending pair disappears silently. */
async function expireFriendRequests(now: number): Promise<number> {
  const snapshot = await db().ref("friendships").orderByChild("expiresAt").endAt(now).limitToFirst(100).get();
  if (!snapshot.exists()) return 0;
  const updates: Record<string, null> = {};
  let removed = 0;
  snapshot.forEach((child) => {
    const value = child.val() as { status?: string; requesterId?: string; addresseeId?: string } | null;
    if (value?.status !== "pending" || !value.requesterId || !value.addresseeId) return;
    const pair = child.key as string;
    if (pair !== pairId(value.requesterId, value.addresseeId)) return;
    updates[`friendships/${pair}`] = null;
    updates[`userFriends/${value.requesterId}/${value.addresseeId}`] = null;
    updates[`userFriends/${value.addresseeId}/${value.requesterId}`] = null;
    removed += 1;
  });
  if (removed) await db().ref().update(updates);
  return removed;
}

async function completeVerifiedSignups(now: number): Promise<{ completed: number; removed: number }> {
  const snapshot = await db().ref("signupGuard/verificationQueue").limitToFirst(100).get();
  let completed = 0;
  let removed = 0;
  for (const [uid, raw] of Object.entries((snapshot.val() ?? {}) as Record<string, { status?: string; expiresAt?: number }>)) {
    if (raw?.status === "completed") continue;
    try {
      const user = await auth().getUser(uid);
      if (user.emailVerified) {
        await completePendingSignup(uid);
        completed += 1;
      } else if (typeof raw?.expiresAt === "number" && raw.expiresAt <= now) {
        await deleteUnverifiedSignup(uid);
        removed += 1;
      }
    } catch (error) {
      const code = safeCode(error);
      if (code === "auth/user-not-found") {
        await db().ref(`signupGuard/verificationQueue/${uid}`).remove();
      } else {
        logger.error("social sweep signup failed", { uid, code });
      }
    }
  }
  return { completed, removed };
}

export const koinoSocialSweep = onSchedule(
  { schedule: "every 15 minutes", region: "europe-west1", timeZone: "UTC", timeoutSeconds: 300 },
  async () => {
    const now = Date.now();
    try {
      const [signups, requests, rateLimits] = await Promise.all([
        completeVerifiedSignups(now),
        expireFriendRequests(now),
        sweepExpired("rateLimits", now),
      ]);
      if (signups.completed || signups.removed || requests || rateLimits) {
        logger.info("koino social sweep", { ...signups, requests, rateLimits });
      }
    } catch (error) {
      logger.error("koino social sweep failed", { code: safeCode(error) });
      throw error;
    }
  },
);
