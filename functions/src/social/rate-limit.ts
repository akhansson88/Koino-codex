import { HttpsError } from "firebase-functions/v2/https";

import { DAY_MS, HOUR_MS, db, limitFactor } from "./guards";

export type RateLimit = {
  /** Stable bucket name, for example "search" or "dmText". */
  bucket: string;
  limit: number;
  windowMs: number;
};

export const RATE = {
  searchMinute: { bucket: "searchMinute", limit: 30, windowMs: HOUR_MS / 60 },
  searchDay: { bucket: "searchDay", limit: 300, windowMs: DAY_MS },
  emailHour: { bucket: "emailHour", limit: 10, windowMs: HOUR_MS },
  personMinute: { bucket: "personMinute", limit: 60, windowMs: HOUR_MS / 60 },
  friendRequestDay: { bucket: "friendRequestDay", limit: 30, windowMs: DAY_MS },
  dmNewDay: { bucket: "dmNewDay", limit: 20, windowMs: DAY_MS },
  dmMinute: { bucket: "dmMinute", limit: 60, windowMs: HOUR_MS / 60 },
  dmDay: { bucket: "dmDay", limit: 1000, windowMs: DAY_MS },
  reportDay: { bucket: "reportDay", limit: 10, windowMs: DAY_MS },
} as const;

/**
 * Counts one hit in every bucket and throws once a bucket is over its limit.
 * The factor halves the effective limit for brand-new accounts.
 */
export async function enforceRateLimits(uid: string, limits: readonly RateLimit[]): Promise<void> {
  const factor = await limitFactor(uid);
  const now = Date.now();
  for (const limit of limits) {
    const effective = Math.max(1, Math.floor(limit.limit * factor));
    const target = db().ref(`rateLimits/${uid}/${limit.bucket}`);
    const result = await target.transaction((current) => {
      const start = typeof current?.windowStart === "number" ? current.windowStart : 0;
      const count = typeof current?.count === "number" ? current.count : 0;
      if (now - start >= limit.windowMs) {
        return { windowStart: now, count: 1, expiresAt: now + limit.windowMs + DAY_MS };
      }
      return { windowStart: start, count: count + 1, expiresAt: start + limit.windowMs + DAY_MS };
    });
    const value = result.snapshot.val() as { count?: unknown } | null;
    const count = typeof value?.count === "number" ? value.count : 0;
    if (count > effective) {
      throw new HttpsError("resource-exhausted", "RATE_LIMITED");
    }
  }
}

/** Counts a hit without enforcing it, for limits checked separately. */
export async function currentCount(uid: string, bucket: string): Promise<number> {
  const value = (await db().ref(`rateLimits/${uid}/${bucket}/count`).get()).val();
  return typeof value === "number" ? value : 0;
}
