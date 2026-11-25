import type { Reference } from "firebase-admin/database";
import { randomUUID } from "node:crypto";
import { type Attempt, type AttemptInput, type AttemptState, type MonthlyAmountInput, canUpdateAttempt, GivingError, unavailable } from "./domain";

export type CustomerRecord = { reservationId: string; reservedAt: number; stripeId?: string };
export type Observation = { eventId: string; type: string; objectId: string; receivedAt: number };
export type MonthlyAmountChange = MonthlyAmountInput & { reservedAt: number; started?: true; applied?: true; monthlyProduct?: string };
export type Donor = {
  customer?: CustomerRecord;
  activeAttempt?: string;
  attempts?: Record<string, Attempt>;
  events?: Record<string, Observation>;
  monthlyAmountChange?: MonthlyAmountChange;
};

export type DonorStore = {
  read(donorId: string): Promise<Donor>;
  change(donorId: string, update: (donor: Donor) => Donor | undefined): Promise<Donor>;
};

export function databaseStore(root: Reference): DonorStore {
  const ref = (donorId: string) => root.child(donorId);
  return {
    async read(donorId) {
      return (await ref(donorId).get()).val() ?? {};
    },
    async change(donorId, update) {
      // RTDB may first invoke the updater with an uncached null value. Returning
      // the existing value for a no-op allows the server to supply its snapshot.
      const { snapshot } = await ref(donorId).transaction(current => update(current ?? {}) ?? current ?? null, undefined, false);
      return snapshot.val() ?? {};
    },
  };
}

export async function reserveAttempt(store: DonorStore, donorId: string, input: AttemptInput, now: number) {
  const donor = await store.change(donorId, current => {
    if (current.attempts?.[input.attemptId] || current.activeAttempt) return undefined;
    return {
      ...current,
      activeAttempt: input.attemptId,
      attempts: { ...current.attempts, [input.attemptId]: { ...input, state: "pending", reservedAt: now } },
    };
  });
  const attempt = donor.attempts?.[input.attemptId];
  if (!attempt) throw new GivingError("attempt_in_progress", 409);
  if (attempt.amountSek !== input.amountSek || attempt.frequency !== input.frequency) throw new GivingError("invalid_request", 400);
  return attempt;
}

export async function reserveCustomer(store: DonorStore, donorId: string, now: number) {
  const customer: CustomerRecord = { reservationId: randomUUID(), reservedAt: now };
  const donor = await store.change(donorId, current => current.customer ? undefined : { ...current, customer });
  if (!donor.customer) unavailable();
  return donor.customer;
}

export async function markCheckoutStarted(store: DonorStore, donorId: string, attemptId: string, monthlyProduct?: string) {
  const donor = await store.change(donorId, current => {
    const attempt = current.attempts?.[attemptId];
    if (!attempt || attempt.state !== "pending" || attempt.creationStarted || current.activeAttempt !== attemptId) return undefined;
    return { ...current, attempts: { ...current.attempts, [attemptId]: { ...attempt, creationStarted: true, ...(monthlyProduct ? { monthlyProduct } : {}) } } };
  });
  const attempt = donor.attempts?.[attemptId];
  if (!attempt) unavailable();
  return attempt;
}

export async function cancelUnstartedCheckout(store: DonorStore, donorId: string, attemptId: string) {
  const donor = await store.change(donorId, current => {
    const attempt = current.attempts?.[attemptId];
    if (!attempt || attempt.state !== "pending" || attempt.creationStarted || attempt.sessionId || current.activeAttempt !== attemptId) return undefined;
    const { activeAttempt: _active, ...rest } = current;
    return { ...rest, attempts: { ...current.attempts, [attemptId]: { ...attempt, state: "canceled" } } };
  });
  const attempt = donor.attempts?.[attemptId];
  if (!attempt) unavailable();
  return attempt;
}

export async function rememberCustomer(store: DonorStore, donorId: string, reservation: CustomerRecord, stripeId: string) {
  const donor = await store.change(donorId, current => {
    if (current.customer?.reservationId !== reservation.reservationId || current.customer?.stripeId) return undefined;
    return { ...current, customer: { ...reservation, stripeId } };
  });
  if (donor.customer?.stripeId !== stripeId) unavailable();
}

export async function recordAttempt(
  store: DonorStore,
  donorId: string,
  attemptId: string,
  state: AttemptState,
  sessionId?: string,
  observation?: Observation,
) {
  const donor = await store.change(donorId, current => {
    const attempt = current.attempts?.[attemptId];
    if (!attempt || (attempt.sessionId && sessionId && attempt.sessionId !== sessionId) ||
        (observation && current.events?.[observation.eventId])) return undefined;

    const latestState = canUpdateAttempt(attempt.state, state) ? state : attempt.state;
    const updated = { ...attempt, state: latestState, ...(sessionId ? { sessionId } : {}) };
    const { activeAttempt, ...rest } = current;
    return {
      ...rest,
      ...(activeAttempt && (activeAttempt !== attemptId || latestState === "pending") ? { activeAttempt } : {}),
      attempts: { ...current.attempts, [attemptId]: updated },
      ...(observation ? { events: { ...current.events, [observation.eventId]: observation } } : {}),
    };
  });
  const attempt = donor.attempts?.[attemptId];
  if (!attempt || (sessionId && attempt.sessionId !== sessionId)) unavailable();
  return attempt;
}

export async function recordObservation(store: DonorStore, donorId: string, observation: Observation) {
  await store.change(donorId, current => current.events?.[observation.eventId] || !current.customer?.stripeId ? undefined : {
    ...current,
    events: { ...current.events, [observation.eventId]: observation },
  });
}

export function sameMonthlyAmount(left: MonthlyAmountInput, right: MonthlyAmountInput) {
  return left.amountSek === right.amountSek && left.expectedVersion === right.expectedVersion;
}

export async function reserveMonthlyAmount(store: DonorStore, donorId: string, input: MonthlyAmountInput, now: number) {
  const donor = await store.change(donorId, current => {
    const existing = current.monthlyAmountChange;
    if (existing && (!existing.applied || existing.requestId === input.requestId)) return undefined;
    return { ...current, monthlyAmountChange: { ...input, reservedAt: now } };
  });
  const change = donor.monthlyAmountChange;
  if (!change) unavailable();
  if (!sameMonthlyAmount(change, input)) {
    if (change.requestId === input.requestId) throw new GivingError("invalid_request", 400);
    throw new GivingError("amount_change_in_progress", 409);
  }
  return change;
}

export async function finishMonthlyAmount(store: DonorStore, donorId: string, change: MonthlyAmountChange) {
  await store.change(donorId, current => {
    if (current.monthlyAmountChange?.requestId !== change.requestId || current.monthlyAmountChange.applied) return undefined;
    return { ...current, monthlyAmountChange: { ...current.monthlyAmountChange, applied: true } };
  });
}

export async function releaseUnstartedMonthlyAmount(store: DonorStore, donorId: string, change: MonthlyAmountChange) {
  await store.change(donorId, current => {
    const existing = current.monthlyAmountChange;
    if (existing?.requestId !== change.requestId || existing.started || existing.applied) return undefined;
    const { monthlyAmountChange: _unstarted, ...rest } = current;
    return rest;
  });
}

export async function markMonthlyAmountStarted(store: DonorStore, donorId: string, change: MonthlyAmountChange, monthlyProduct: string) {
  const donor = await store.change(donorId, current => {
    const existing = current.monthlyAmountChange;
    if (existing?.requestId !== change.requestId || existing.monthlyProduct || existing.applied) return undefined;
    return { ...current, monthlyAmountChange: { ...existing, started: true, monthlyProduct } };
  });
  const existing = donor.monthlyAmountChange;
  if (existing?.requestId !== change.requestId || existing.applied || !existing.started) {
    throw new GivingError("amount_change_stale", 409);
  }
  if (existing.monthlyProduct !== monthlyProduct) unavailable();
}
