import { createHash } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verificationEmailSecret, sendVerificationEmailToUser } from "../account-verification-email";
import { serviceLanguage } from "../service-language";
import { db, requireCaller, requireVerifiedCaller } from "./guards";
import { rebuildSearchIndex, refreshProfileSnapshots, releaseNickname, reserveNickname, nicknameKey, validateFullName, normalizeNickname } from "./search";
import type { ProfileRecord } from "./types";

type QueueEntry = {
  fullName?: string;
  nickname?: string;
  language?: string;
  emailHash?: string;
  createdAt?: number;
  expiresAt?: number;
  status?: "pending" | "completed";
  completedAt?: number;
};

const VERIFICATION_WINDOW_MS = 48 * 60 * 60 * 1000;

async function queueEntry(uid: string): Promise<QueueEntry | null> {
  return (await db().ref(`signupGuard/verificationQueue/${uid}`).get()).val() as QueueEntry | null;
}

export const koinoBeginSignup = onCall(
  { region: "europe-west1", timeoutSeconds: 60, secrets: [verificationEmailSecret] },
  async (request) => {
    const uid = requireCaller(request);
    const data = (request.data ?? {}) as { fullName?: unknown; nickname?: unknown; language?: unknown };
    const fullName = validateFullName(data.fullName);
    const nickname = normalizeNickname(data.nickname);
    const language = serviceLanguage(data.language);
    const user = await getAuth().getUser(uid);
    if (user.emailVerified) return { verified: true as const, nickname };

    const existing = await queueEntry(uid);
    if (existing?.status === "completed") return { completed: true as const, nickname: existing.nickname ?? nickname };

    const previousNickname = existing?.nickname;
    if (previousNickname !== nickname) {
      await reserveNickname(nickname, uid);
      if (previousNickname) await releaseNickname(previousNickname, uid);
    }

    const now = Date.now();
    const entry: QueueEntry = {
      fullName,
      nickname,
      language,
      ...(existing?.emailHash ? { emailHash: existing.emailHash } : user.email
        ? { emailHash: createHash("sha256").update(user.email.toLowerCase()).digest("hex") }
        : {}),
      createdAt: existing?.createdAt ?? now,
      expiresAt: existing?.expiresAt ?? now + VERIFICATION_WINDOW_MS,
      status: "pending",
    };
    await db().ref(`signupGuard/verificationQueue/${uid}`).set(entry);
    await sendVerificationEmailToUser(user, language, verificationEmailSecret.value());
    return { sent: true as const, expiresAt: entry.expiresAt, nickname };
  },
);

/**
 * Creates the KOINO profile after verification. Idempotent, and also used by
 * the sweep when the member verified on another device and never reopened the
 * app.
 */
export async function completePendingSignup(uid: string): Promise<ProfileRecord | null> {
  const entry = await queueEntry(uid);
  const existing = (await db().ref(`encryptedData/profiles/${uid}`).get()).val() as ProfileRecord | null;
  if (existing && entry?.status !== "pending") return existing;
  if (!entry || entry.status === "completed") return existing;

  const user = await getAuth().getUser(uid);
  if (!user.emailVerified) throw new HttpsError("failed-precondition", "EMAIL_NOT_VERIFIED");
  let nickname = typeof entry.nickname === "string" && entry.nickname ? entry.nickname : "";
  if (!nickname) throw new HttpsError("failed-precondition", "NICKNAME_INVALID");
  const reservation = await db().ref(`nicknames/${nicknameKey(nickname)}`).transaction((current) => {
    if (current === null || current === uid) return uid;
    return undefined;
  });
  if (!reservation.committed) {
    nickname = "";
  }
  if (!nickname) {
    // The reservation was lost while the shell waited; take a free variant.
    const base = (entry.fullName ?? "koino").toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 16) || "koino";
    for (const candidate of [base, `${base}2`, `${base}3`, `${base}4`]) {
      if (candidate.length < 3) continue;
      const result = await db().ref(`nicknames/${nicknameKey(candidate)}`).transaction((current) => current === null || current === uid ? uid : undefined);
      if (result.committed) { nickname = candidate; break; }
    }
  }
  if (!nickname) throw new HttpsError("already-exists", "NICKNAME_TAKEN");

  const now = new Date().toISOString();
  const profile: ProfileRecord = {
    id: uid,
    name: typeof entry.fullName === "string" ? entry.fullName : (user.displayName ?? "KOINO member"),
    nickname,
    email: user.email ?? null,
    createdAt: now,
    updatedAt: now,
    discoverable: { name: true, nickname: true, email: true },
    messagePolicy: "community",
  };
  await db().ref().update({
    [`encryptedData/profiles/${uid}`]: profile,
    [`profiles/${uid}`]: profile,
    [`signupGuard/verificationQueue/${uid}/status`]: "completed",
    [`signupGuard/verificationQueue/${uid}/completedAt`]: Date.now(),
  });
  await rebuildSearchIndex(uid);
  await refreshProfileSnapshots(uid);
  return profile;
}

export const koinoCompleteSignup = onCall({ region: "europe-west1", timeoutSeconds: 60 }, async (request) => {
  const uid = requireVerifiedCaller(request);
  const profile = await completePendingSignup(uid);
  return { profile };
});

export const koinoSignupStatus = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireCaller(request);
  const [entry, profile] = await Promise.all([queueEntry(uid), db().ref(`encryptedData/profiles/${uid}`).get()]);
  return {
    pending: Boolean(entry && entry.status !== "completed" && typeof entry.nickname === "string" && entry.nickname),
    completed: Boolean(profile.exists()),
    expiresAt: entry?.expiresAt ?? null,
    nickname: entry?.nickname ?? null,
  };
});

export const koinoReleaseNickname = onCall({ region: "europe-west1", timeoutSeconds: 30 }, async (request) => {
  const uid = requireCaller(request);
  const data = (request.data ?? {}) as { nickname?: unknown };
  if (typeof data.nickname !== "string") throw new HttpsError("invalid-argument", "NICKNAME_INVALID");
  await releaseNickname(data.nickname, uid);
  return { ok: true };
});
