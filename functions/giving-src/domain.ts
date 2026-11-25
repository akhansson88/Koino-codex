export const stagingProject = "koino-staging";
export const stagingDatabase = "https://koino-staging-default-rtdb.europe-west1.firebasedatabase.app";
export const stagingOrigin = "https://europe-west1-koino-staging.cloudfunctions.net/giving";
export const runtimeIdentity = "koino-giving-runtime";
export const givingMetadata = "koino-staging-giving";
export const minimumSek = 10;
export const maximumSek = 100_000;

export type Frequency = "one_time" | "monthly";
export type AttemptState = "pending" | "paid" | "failed" | "canceled" | "refunded";
export type AttemptInput = { attemptId: string; amountSek: number; frequency: Frequency };
export type AttemptResult = AttemptInput & { state: AttemptState };
export type Attempt = AttemptResult & { reservedAt: number; creationStarted?: true; sessionId?: string; monthlyProduct?: string };
export type MonthlyAmountInput = { requestId: string; amountSek: number; expectedVersion: string };
export type Subscription = {
  status: "active" | "failed" | "canceled" | "pending";
  amountSek: number;
  nextPaymentAt: string | null;
  cancelAt: string | null;
  amountChangeVersion?: string | null;
};
export type HistoryRow = {
  id: string;
  amountSek: number;
  frequency: Frequency;
  status: "paid" | "failed" | "refunded";
  date: string;
  refundedAmountSek?: number;
};

export class GivingError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

export function invalidRequest(): never {
  throw new GivingError("invalid_request", 400);
}

export function unavailable(): never {
  throw new GivingError("service_unavailable", 503);
}

export function isAttemptId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function bodyRecord(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    invalidRequest();
  }
  return value as Record<string, unknown>;
}

export function checkoutInput(value: unknown): AttemptInput {
  const { attemptId, amountSek, frequency, platform } = bodyRecord(value, ["attemptId", "amountSek", "frequency", "platform"]);
  if (!isAttemptId(attemptId) || !isAmountSek(amountSek) ||
      (frequency !== "one_time" && frequency !== "monthly") || platform !== "native") invalidRequest();
  return { attemptId, amountSek, frequency };
}

export function isAmountSek(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimumSek && value <= maximumSek;
}

export function monthlyAmountInput(value: unknown): MonthlyAmountInput {
  const { requestId, amountSek, expectedVersion, confirmed } = bodyRecord(value, ["requestId", "amountSek", "expectedVersion", "confirmed"]);
  if (!isAttemptId(requestId) || !isAmountSek(amountSek) || confirmed !== true ||
      typeof expectedVersion !== "string" || expectedVersion.length !== 64 || !/^[0-9a-f]{64}$/.test(expectedVersion)) invalidRequest();
  return { requestId, amountSek, expectedVersion };
}

export function verificationInput(value: unknown) {
  const { attemptId, cancel } = bodyRecord(value, ["attemptId", "cancel"]);
  if (!isAttemptId(attemptId) || (cancel !== undefined && typeof cancel !== "boolean")) invalidRequest();
  return { attemptId, cancel: cancel === true };
}

export function attemptResult({ attemptId, amountSek, frequency, state }: Attempt): AttemptResult {
  return { attemptId, amountSek, frequency, state };
}

export function canUpdateAttempt(current: AttemptState, next: AttemptState) {
  return current === "pending" || current === next ||
    (current === "paid" && next === "refunded") ||
    (current === "failed" && (next === "paid" || next === "refunded"));
}

export function stableIdTime(now: number, reservedAt: number) {
  // Stripe may prune idempotency keys after 24 hours. A reservation without a saved
  // provider ID needs operator reconciliation once its original key may expire.
  if (now >= reservedAt + 23 * 60 * 60_000) unavailable();
}

export function stripeUrl(url: string | null, host: string): string {
  if (!url) unavailable();
  const result = new URL(url);
  if (result.origin !== `https://${host}` || result.username || result.password) unavailable();
  return result.href;
}

export function returnLink(result: unknown, attemptId: unknown): string | null {
  if (result === "portal") return attemptId === undefined ? "koino-dev://giving/history" : null;
  if ((result !== "success" && result !== "cancel") || !isAttemptId(attemptId)) return null;
  return `koino-dev://giving/payment?attemptId=${attemptId}&return=${result}`;
}
