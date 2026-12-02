import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";

import { adminApp } from "../firebase-admin";

export const db = () => getDatabase(adminApp);
export const auth = () => getAuth(adminApp);

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export function pairId(first: string, second: string): string {
  return [first, second].sort().join("__");
}

export function requireCaller(request: CallableRequest): string {
  if (!request.auth) throw new HttpsError("unauthenticated", "SIGN_IN_REQUIRED");
  return request.auth.uid;
}

export function requireVerifiedCaller(request: CallableRequest): string {
  const uid = requireCaller(request);
  if (request.auth?.token.email_verified !== true) {
    throw new HttpsError("failed-precondition", "EMAIL_NOT_VERIFIED");
  }
  return uid;
}

export function id(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) {
    throw new HttpsError("invalid-argument", "INVALID_ID");
  }
  return value;
}

export function text(value: unknown, max: number): string {
  if (typeof value !== "string") throw new HttpsError("invalid-argument", "INVALID_TEXT");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new HttpsError("invalid-argument", "INVALID_TEXT");
  return trimmed;
}

export function optionalText(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new HttpsError("invalid-argument", "INVALID_TEXT");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new HttpsError("invalid-argument", "INVALID_TEXT");
  return trimmed;
}

export async function isBlocked(first: string, second: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    db().ref(`blocks/${first}/${second}`).get(),
    db().ref(`blocks/${second}/${first}`).get(),
  ]);
  return a.exists() || b.exists();
}

export function safeImage(value: unknown): unknown {
  if (!value || typeof value !== "object") return null;
  const image = value as { url?: unknown; path?: unknown };
  if (typeof image.url !== "string" || !/^https?:\/\//.test(image.url)) return null;
  return value;
}

/** New accounts get half of every social limit for their first 24 hours. */
export async function limitFactor(uid: string): Promise<number> {
  try {
    const user = await auth().getUser(uid);
    const createdAt = Date.parse(user.metadata.creationTime ?? "");
    if (Number.isFinite(createdAt) && Date.now() - createdAt < DAY_MS) return 0.5;
  } catch {
    // The account was deleted between the call and this lookup.
  }
  return 1;
}
