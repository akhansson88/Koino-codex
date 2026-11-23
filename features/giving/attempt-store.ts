import sodium from "react-native-libsodium";
import storage from "@/state/encryption/local-storage";
import { GivingApiError, isGivingAmount, isGivingAttempt, type GivingAttempt, type GivingFrequency } from "./client";

const writes = new Map<string, Promise<void>>();

function storageKey(userId: string) {
  return `koino.giving.staging-attempt.${encodeURIComponent(userId)}`;
}

async function readAttempt(key: string): Promise<GivingAttempt | null> {
  const saved = await storage.getItem(key);
  if (!saved) return null;
  try {
    const attempt: unknown = JSON.parse(saved);
    return isGivingAttempt(attempt) ? attempt : null;
  } catch {
    return null;
  }
}

function writeAttempt(key: string, operation: () => Promise<void>) {
  const previous = writes.get(key);
  const next = (previous?.catch(() => undefined) ?? Promise.resolve()).then(operation);
  writes.set(key, next);
  const release = () => {
    if (writes.get(key) === next) writes.delete(key);
  };
  void next.then(release, release);
  return next;
}

export function newGivingAttempt(amountSek: number, frequency: GivingFrequency): GivingAttempt {
  if (!isGivingAmount(amountSek)) throw new GivingApiError("invalid_request");
  const bytes = sodium.randombytes_buf(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = sodium.to_hex(bytes);
  const attemptId = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  return { amountSek, frequency, attemptId };
}

export async function loadGivingAttempt(userId: string) {
  const key = storageKey(userId);
  await writes.get(key);
  return readAttempt(key);
}

export function saveGivingAttempt(userId: string, attempt: GivingAttempt): Promise<void> {
  if (!isGivingAttempt(attempt)) return Promise.reject(new GivingApiError("invalid_request"));
  const key = storageKey(userId);
  const { attemptId, amountSek, frequency } = attempt;
  return writeAttempt(key, () => storage.setItem(key, JSON.stringify({ attemptId, amountSek, frequency })));
}

export function clearGivingAttempt(userId: string, attemptId: string): Promise<void> {
  const key = storageKey(userId);
  return writeAttempt(key, async () => {
    const current = await readAttempt(key);
    if (current?.attemptId === attemptId) await storage.removeItem(key);
  });
}
