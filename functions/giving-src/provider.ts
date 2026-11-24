import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { type Attempt, type AttemptState, type HistoryRow, type Subscription, givingMetadata, isAmountSek, unavailable } from "./domain";

export function hashId(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

export function assertTestObject(object: { livemode: boolean }) {
  if (object.livemode !== false) unavailable();
}

export function accountMetadata(donorId: string, attemptId?: string) {
  return { koino_environment: givingMetadata, koino_donor: donorId, ...(attemptId ? { koino_attempt: attemptId } : {}) };
}

export function owns(metadata: Stripe.Metadata | null | undefined, donorId: string) {
  return metadata?.koino_environment === givingMetadata && metadata.koino_donor === donorId;
}

export function assertCustomer(customer: Stripe.Customer | Stripe.DeletedCustomer, donorId: string) {
  if (customer.deleted || !owns(customer.metadata, donorId)) unavailable();
  assertTestObject(customer);
  return customer;
}

export function assertSession(session: Stripe.Checkout.Session, donorId: string, customerId: string, attempt: Attempt) {
  assertTestObject(session);
  if (!session.id.startsWith("cs_test_") || objectId(session.customer) !== customerId ||
      session.client_reference_id !== attempt.attemptId || !owns(session.metadata, donorId) ||
      session.metadata?.koino_attempt !== attempt.attemptId || session.currency !== "sek" ||
      session.amount_total !== attempt.amountSek * 100 || session.mode !== (attempt.frequency === "monthly" ? "subscription" : "payment")) unavailable();
}

export function checkoutState(session: Stripe.Checkout.Session, refund: number, failed: boolean): AttemptState {
  if (session.status === "expired") return "canceled";
  if (session.status === "complete" && session.payment_status === "paid") return refund > 0 ? "refunded" : "paid";
  return failed && session.status === "complete" ? "failed" : "pending";
}

type PaymentSummary = { refunded: number; failed: boolean; processing: boolean };

export async function paymentSummary(stripe: Stripe, paymentId: string): Promise<PaymentSummary> {
  const payment = await stripe.paymentIntents.retrieve(paymentId, { expand: ["latest_charge"] });
  assertTestObject(payment);
  const latest = payment.latest_charge;
  const charge = typeof latest === "string" ? await stripe.charges.retrieve(latest) : latest;
  if (charge) assertTestObject(charge);
  const processing = payment.status === "processing" || charge?.status === "pending";
  return { refunded: charge?.amount_refunded ?? 0, processing,
    failed: !processing && (payment.status === "canceled" || payment.status === "requires_payment_method") };
}

export async function invoiceSummary(stripe: Stripe, invoice: Stripe.Invoice): Promise<PaymentSummary> {
  assertTestObject(invoice);
  if (invoice.status === "uncollectible") return { refunded: 0, failed: true, processing: false };
  const paid = invoice.status === "paid";
  if (!paid && !(invoice.status === "open" && invoice.attempted && invoice.amount_remaining > 0)) return { refunded: 0, failed: false, processing: false };
  let refunded = 0;
  let failed = false;
  let processing = false;
  for await (const item of stripe.invoicePayments.list({ invoice: invoice.id, ...(paid ? { status: "paid" } : {}), limit: 25 })) {
    assertTestObject(item);
    const paymentId = objectId(item.payment.payment_intent);
    const chargeId = objectId(item.payment.charge);
    if (paymentId) {
      const payment = await paymentSummary(stripe, paymentId);
      refunded += payment.refunded;
      failed ||= payment.failed;
      processing ||= payment.processing;
    } else if (chargeId) {
      const charge = await stripe.charges.retrieve(chargeId);
      assertTestObject(charge);
      refunded += charge.amount_refunded;
      failed ||= charge.status === "failed";
      processing ||= charge.status === "pending";
    }
  }
  return { refunded, failed: !paid && failed && !processing, processing };
}

export function blocksMonthly(subscription: Stripe.Subscription) {
  return subscription.status !== "canceled" && subscription.status !== "incomplete_expired";
}

export async function customerSubscriptions(stripe: Stripe, customerId: string) {
  const subscriptions: Stripe.Subscription[] = [];
  for await (const subscription of stripe.subscriptions.list({ customer: customerId, status: "all", limit: 25 })) {
    assertTestObject(subscription);
    if (objectId(subscription.customer) !== customerId) unavailable();
    subscriptions.push(subscription);
  }
  return subscriptions;
}

export function isoDate(seconds: number | null | undefined) {
  return typeof seconds === "number" && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

export function monthlyAmountCandidate(subscription: Stripe.Subscription, now: number) {
  const item = subscription.items.data[0];
  const price = item?.price;
  const productId = objectId(price?.product);
  // Leave room for the request and retries before the confirmed renewal. Other
  // billing paths or discounts can invalidate the confirmation shown to donors.
  if (subscription.livemode !== false || subscription.status !== "active" ||
      subscription.collection_method !== "charge_automatically" || subscription.cancel_at ||
      subscription.cancel_at_period_end || subscription.pause_collection || subscription.schedule ||
      subscription.pending_update || subscription.billing_thresholds ||
      subscription.automatic_tax?.enabled || subscription.default_tax_rates?.length || subscription.discounts?.length ||
      subscription.items.has_more || subscription.items.data.length !== 1 || !item?.id ||
      !Number.isSafeInteger(item.current_period_end) || item.current_period_end * 1000 <= now + 5 * 60_000 ||
      item.quantity !== 1 || item.billing_thresholds || item.discounts?.length || item.tax_rates?.length ||
      !price?.id || price.livemode !== false || price.currency !== "sek" || !productId ||
      price.billing_scheme !== "per_unit" || price.recurring?.usage_type !== "licensed" ||
      price.recurring.interval !== "month" || price.recurring.interval_count !== 1 ||
      typeof price.unit_amount !== "number" || !isAmountSek(price.unit_amount / 100)) return null;
  const version = hashId(JSON.stringify([subscription.id, item.id, price.id, price.unit_amount,
    subscription.billing_cycle_anchor, item.current_period_start, item.current_period_end, subscription.metadata.koino_monthly_change ?? null]));
  return { item, productId, version };
}

export function subscriptionSummary(subscription: Stripe.Subscription): Subscription {
  const item = subscription.items.data[0];
  if (subscription.items.data.length !== 1 || !item || item.price.currency !== "sek" ||
      item.price.recurring?.interval !== "month" || item.price.recurring.interval_count !== 1 ||
      typeof item.price.unit_amount !== "number" || item.quantity !== 1) unavailable();
  const providerStatus = subscription.status;
  const status = providerStatus === "active" || providerStatus === "trialing" ? "active" :
    providerStatus === "canceled" || providerStatus === "incomplete_expired" ? "canceled" :
      providerStatus === "incomplete" || providerStatus === "paused" ? "pending" : "failed";
  const cancelAt = isoDate(subscription.cancel_at) ?? (subscription.cancel_at_period_end ? isoDate(item.current_period_end) : null);
  return {
    status,
    amountSek: item.price.unit_amount / 100,
    nextPaymentAt: status === "active" && !cancelAt && !subscription.pause_collection ? isoDate(item.current_period_end) : null,
    cancelAt,
  };
}

export async function donationHistory(stripe: Stripe, donorId: string, customerId: string, attempts: Record<string, Attempt>) {
  const history: HistoryRow[] = [];
  const oneTimeCharges = new Map<string, Stripe.Charge>();
  for (const charge of (await stripe.charges.list({ customer: customerId, limit: 25 })).data) {
    assertTestObject(charge);
    if (objectId(charge.customer) !== customerId) unavailable();
    const attemptId = charge.metadata.koino_attempt;
    if (!owns(charge.metadata, donorId) || !attemptId || attempts[attemptId]?.frequency !== "one_time" || charge.currency !== "sek") continue;
    const previous = oneTimeCharges.get(attemptId);
    if (!previous || (previous.status !== "succeeded" && charge.status === "succeeded")) oneTimeCharges.set(attemptId, charge);
  }
  for (const [attemptId, charge] of oneTimeCharges) {
    if (charge.status === "pending" || (charge.status === "failed" && attempts[attemptId]?.state !== "failed")) continue;
    const status = charge.amount_refunded > 0 ? "refunded" : charge.status === "succeeded" && charge.paid && charge.captured ? "paid" : "failed";
    history.push({ id: attemptId, amountSek: charge.amount / 100, frequency: "one_time", status, date: new Date(charge.created * 1000).toISOString(),
      ...(charge.amount_refunded > 0 ? { refundedAmountSek: charge.amount_refunded / 100 } : {}) });
  }
  const invoices = await stripe.invoices.list({ customer: customerId, limit: 15 });
  const monthlyRows = await Promise.all(invoices.data.map(async invoice => {
    assertTestObject(invoice);
    if (objectId(invoice.customer) !== customerId) unavailable();
    if (invoice.currency !== "sek" || !owns(invoice.parent?.subscription_details?.metadata, donorId)) return null;
    const { refunded, failed } = await invoiceSummary(stripe, invoice);
    if (invoice.status !== "paid" && !failed) return null;
    const row: HistoryRow = { id: hashId(invoice.id), amountSek: (invoice.status === "paid" ? invoice.amount_paid : invoice.amount_due) / 100,
      frequency: "monthly", status: refunded > 0 ? "refunded" : invoice.status === "paid" ? "paid" : "failed",
      date: new Date((invoice.status_transitions.paid_at ?? invoice.created) * 1000).toISOString(),
      ...(refunded > 0 ? { refundedAmountSek: refunded / 100 } : {}) };
    return row;
  }));
  return history.concat(monthlyRows.filter(row => row !== null)).sort((a, b) => b.date.localeCompare(a.date));
}
