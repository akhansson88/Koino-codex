import { Linking } from "react-native";
import { developmentMode } from "@/state/store/firebase";

export type GivingFrequency = "one_time" | "monthly";
export type GivingAttempt = { amountSek: number; frequency: GivingFrequency; attemptId: string };
export type GivingVerification = GivingAttempt & {
  state: "pending" | "paid" | "failed" | "canceled" | "refunded";
};
export type GivingSubscription = {
  status: "active" | "failed" | "canceled" | "pending";
  amountSek: number;
  nextPaymentAt: string | null;
  cancelAt: string | null;
  amountChangeVersion?: string | null;
};
export type GivingMonthlyAmountChange = {
  requestId: string;
  amountSek: number;
  expectedVersion: string;
  confirmed: true;
};

export type GivingStatus = {
  recipientName: string;
  canStartMonthly: boolean;
  subscription: GivingSubscription | null;
  history: Array<{
    id: string;
    amountSek: number;
    frequency: GivingFrequency;
    status: "paid" | "failed" | "refunded";
    date: string;
    refundedAmountSek?: number;
  }>;
  pendingAttempt: GivingAttempt | null;
  hasBillingPortal: boolean;
};

type GivingErrorCode = "unconfigured" | "unauthorized" | "invalid_request" | "not_found" |
  "attempt_in_progress" | "monthly_exists" | "network" | "service_unavailable" | "invalid_response" |
  "amount_change_unavailable" | "amount_change_stale" | "amount_change_in_progress";

export class GivingApiError extends Error {
  constructor(readonly code: GivingErrorCode) {
    super(code);
    this.name = "GivingApiError";
  }
}

const apiBase = "https://europe-west1-koino-staging.cloudfunctions.net/giving/api/donations";
const requestTimeoutMs = 25_000;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const amountChangeVersionPattern = /^[a-f0-9]{64}$/;
const checkoutUrlPattern = /^https:\/\/checkout\.stripe\.com\/(?:c\/)?pay\/cs_test_[A-Za-z0-9]+(?:[?#][^\s\\]*)?$/;
const portalUrlPattern = /^https:\/\/billing\.stripe\.com\/p\/session(?:\/test_[A-Za-z0-9_%=-]+|\?secret=test_[A-Za-z0-9_%=-]+)$/;

export function givingConfigured(): boolean {
  return developmentMode && process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED === "true";
}

export function isGivingAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 10 && value <= 100_000;
}

export function isGivingAttemptId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuidPattern.test(value);
}

function isGivingFrequency(value: unknown): value is GivingFrequency {
  return value === "one_time" || value === "monthly";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isGivingAttempt(value: unknown): value is GivingAttempt {
  return isRecord(value) && isGivingAttemptId(value.attemptId) &&
    isGivingAmount(value.amountSek) && isGivingFrequency(value.frequency);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isHistoryAmount(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 100_000 &&
    Math.round(value * 100) / 100 === value;
}

function isSandboxUrl(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && !/[\s\\]/.test(value) && pattern.test(value);
}

function isAmountChangeVersion(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && amountChangeVersionPattern.test(value);
}

function isGivingSubscription(value: unknown): value is GivingSubscription {
  return isRecord(value) &&
    ["active", "failed", "canceled", "pending"].some(status => value.status === status) &&
    isGivingAmount(value.amountSek) &&
    (value.nextPaymentAt === null || isDate(value.nextPaymentAt)) &&
    (value.cancelAt === null || isDate(value.cancelAt)) &&
    (value.amountChangeVersion == null || isAmountChangeVersion(value.amountChangeVersion));
}

function isGivingStatus(value: unknown): value is GivingStatus {
  if (!isRecord(value) || typeof value.recipientName !== "string" || !value.recipientName.trim() ||
      typeof value.canStartMonthly !== "boolean" || typeof value.hasBillingPortal !== "boolean" ||
      !(value.pendingAttempt === null || isGivingAttempt(value.pendingAttempt))) return false;
  const { subscription, history } = value;
  return (subscription === null || isGivingSubscription(subscription)) &&
    Array.isArray(history) && history.every(item => isRecord(item) &&
      typeof item.id === "string" && item.id.length > 0 && isHistoryAmount(item.amountSek) &&
      isGivingFrequency(item.frequency) && isDate(item.date) &&
      ["paid", "failed", "refunded"].some(status => item.status === status) &&
      (item.refundedAmountSek === undefined || (item.status === "refunded" &&
        isHistoryAmount(item.refundedAmountSek) && item.refundedAmountSek > 0 && item.refundedAmountSek <= item.amountSek)));
}

function responseError(status: number, payload: unknown): GivingApiError {
  const code = isRecord(payload) ? payload.code : null;
  if (status === 401 || status === 403) return new GivingApiError("unauthorized");
  if (status === 404) return new GivingApiError(code === "not_found" ? "not_found" : "service_unavailable");
  if (status === 409 && (code === "monthly_exists" || code === "attempt_in_progress" ||
      code === "amount_change_unavailable" || code === "amount_change_stale" || code === "amount_change_in_progress")) {
    return new GivingApiError(code);
  }
  return new GivingApiError(status === 400 ? "invalid_request" : "service_unavailable");
}

async function request(
  path: "checkout" | "verify" | "status" | "portal" | "monthly-amount",
  token: string | null,
  body: object,
): Promise<unknown> {
  if (!givingConfigured()) throw new GivingApiError("unconfigured");
  if (!token) throw new GivingApiError("unauthorized");

  const url = `${apiBase}/${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (response.redirected || (response.url && response.url !== url)) {
      throw new GivingApiError("invalid_response");
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) throw responseError(response.status, payload);
    return payload;
  } catch (error) {
    if (error instanceof GivingApiError) throw error;
    throw new GivingApiError("network");
  } finally {
    clearTimeout(timeout);
  }
}

export async function createGivingCheckout(token: string | null, attempt: GivingAttempt) {
  if (!isGivingAttempt(attempt)) throw new GivingApiError("invalid_request");
  const { amountSek, frequency, attemptId } = attempt;
  const result = await request("checkout", token, { amountSek, frequency, attemptId, platform: "native" });
  if (!isRecord(result) || result.attemptId !== attemptId ||
      !(result.checkoutUrl === null || isSandboxUrl(result.checkoutUrl, checkoutUrlPattern))) {
    throw new GivingApiError("invalid_response");
  }
  return { attemptId, checkoutUrl: result.checkoutUrl };
}

export async function verifyGivingAttempt(token: string | null, attemptId: string, cancel = false): Promise<GivingVerification> {
  if (!isGivingAttemptId(attemptId)) throw new GivingApiError("invalid_request");
  const result = await request("verify", token, cancel ? { attemptId, cancel } : { attemptId });
  if (!isRecord(result)) throw new GivingApiError("invalid_response");
  const { state } = result;
  if (!isGivingAttempt(result) || result.attemptId !== attemptId ||
      (state !== "pending" && state !== "paid" && state !== "failed" && state !== "canceled" && state !== "refunded")) {
    throw new GivingApiError("invalid_response");
  }
  return { attemptId, amountSek: result.amountSek, frequency: result.frequency, state };
}

export async function getGivingStatus(token: string | null): Promise<GivingStatus> {
  const result = await request("status", token, {});
  if (!isGivingStatus(result)) throw new GivingApiError("invalid_response");
  return result;
}

export async function changeGivingMonthlyAmount(
  token: string | null,
  change: GivingMonthlyAmountChange,
): Promise<GivingSubscription> {
  const { requestId, amountSek, expectedVersion, confirmed } = change;
  if (!isGivingAttemptId(requestId) || !isGivingAmount(amountSek) || !isAmountChangeVersion(expectedVersion) || confirmed !== true) {
    throw new GivingApiError("invalid_request");
  }
  const result = await request("monthly-amount", token, { requestId, amountSek, expectedVersion, confirmed });
  if (!isGivingSubscription(result) || result.amountSek !== amountSek) {
    throw new GivingApiError("invalid_response");
  }
  return result;
}

export async function getGivingPortal(token: string | null): Promise<string> {
  const result = await request("portal", token, { platform: "native" });
  if (!isRecord(result) || !isSandboxUrl(result.portalUrl, portalUrlPattern)) {
    throw new GivingApiError("invalid_response");
  }
  return result.portalUrl;
}

export async function openGivingBrowser(url: string) {
  if (!givingConfigured()) throw new GivingApiError("unconfigured");
  if (!isSandboxUrl(url, checkoutUrlPattern) && !isSandboxUrl(url, portalUrlPattern)) {
    throw new GivingApiError("invalid_response");
  }
  try {
    await Linking.openURL(url);
  } catch {
    throw new GivingApiError("service_unavailable");
  }
}
