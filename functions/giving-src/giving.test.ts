import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { requireStagingRuntime, validateGivingConfig } from "./config";
import { checkoutInput, GivingError, returnLink, stagingDatabase, stagingOrigin, stagingProject } from "./domain";
import { accountMetadata, hashId, invoiceSummary, subscriptionSummary } from "./provider";
import { GivingService } from "./service";
import { type Donor, type DonorStore, recordAttempt } from "./store";
import { sandboxWebhook } from "./webhook";

const uid = "test-firebase-owner";
const firstId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db561";
const secondId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db562";
const thirdId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db563";
const customerId = "cus_TestCustomer";
const attemptedAt = Date.UTC(2026, 11, 17);
const paymentId = "pi_TestPayment";

const errorCode = (code: string) => (error: unknown) => error instanceof GivingError && error.code === code;

function fixture() {
  let now = attemptedAt;
  const donors = new Map<string, Donor>();
  const store: DonorStore = {
    async read(donorId) { return structuredClone(donors.get(donorId) ?? {}); },
    async change(donorId, update) {
      const current = structuredClone(donors.get(donorId) ?? {});
      const next = update(current) ?? current;
      donors.set(donorId, next);
      return structuredClone(next);
    },
  };
  const sessions = new Map<string, Stripe.Checkout.Session>();
  const stripeCustomers = new Map<string, Stripe.Customer>();
  const inflightKeys = new Map<string, string>();
  const subscriptions: Stripe.Subscription[] = [];
  const invoices: Stripe.Invoice[] = [];
  const charges: Stripe.Charge[] = [];
  let refundAmount = 0;
  let expireFailsAfterPay = false;
  let failCustomer = false;
  let loseResponse = false;
  let mode: { livemode: boolean } = { livemode: false };
  let stripeRetrieves = 0;
  const requests: { params: Stripe.Checkout.SessionCreateParams; key: string }[] = [];
  const stripe = {
    customers: {
      async create(params: { metadata: Stripe.Metadata }) {
        if (failCustomer) throw new Error("Customer temporarily unavailable");
        const existing = Array.from(stripeCustomers.values()).find(row => row.metadata.koino_donor === params.metadata.koino_donor);
        if (existing) return existing;
        const id = stripeCustomers.size ? `cus_TestCustomer${stripeCustomers.size + 1}` : customerId;
        const customer = { id, metadata: params.metadata, livemode: false } as Stripe.Customer;
        stripeCustomers.set(id, customer);
        return customer;
      },
      async retrieve(id: string) { return stripeCustomers.get(id); },
    },
    checkout: { sessions: {
      async create(params: Stripe.Checkout.SessionCreateParams, options: { idempotencyKey: string }) {
        const key = options.idempotencyKey;
        requests.push({ params, key });
        const existing = inflightKeys.get(key);
        if (existing) return sessions.get(existing);
        const id = `cs_test_A${sessions.size}`;
        const session = {
          id, url: `https://checkout.stripe.com/c/pay/${id}`, ...mode,
          customer: params.customer, client_reference_id: params.client_reference_id, metadata: params.metadata,
          mode: params.mode, status: "open", payment_status: "unpaid", currency: "sek", amount_total: params.line_items?.[0]?.price_data?.unit_amount,
        } as Stripe.Checkout.Session;
        sessions.set(id, session);
        inflightKeys.set(key, id);
        if (loseResponse) throw new Error("Checkout response lost");
        return structuredClone(session);
      },
      async retrieve(id: string) { stripeRetrieves++; return structuredClone(sessions.get(id)); },
      list: async function* ({ customer }: { customer: string }) {
        yield* Array.from(sessions.values()).filter(session => session.customer === customer);
      },
      async expire(id: string) {
        const session = sessions.get(id)!;
        if (expireFailsAfterPay) {
          session.status = "complete";
          session.payment_status = "paid";
          throw new Error("Already completed");
        }
        session.status = "expired";
        return structuredClone(session);
      },
    } },
    paymentIntents: { async retrieve() {
      return { livemode: false, status: "succeeded", latest_charge: { livemode: false, status: "succeeded", amount_refunded: refundAmount } };
    } },
    subscriptions: {
      list: async function* () { yield* subscriptions; },
      async retrieve(id: string) { return subscriptions.find(subscription => subscription.id === id); },
    },
    charges: {
      async list() { return { data: charges }; },
      async retrieve(id: string) { return charges.find(charge => charge.id === id); },
    },
    invoices: {
      async list() { return { data: invoices }; },
      async retrieve(id: string) { return invoices.find(invoice => invoice.id === id); },
    },
    invoicePayments: { list: async function* () { /* No invoice charge unless a test adds one. */ } },
    billingPortal: { sessions: { async create({ customer }: { customer: string }) {
      return { customer, livemode: false, url: "https://billing.stripe.com/p/session/test_fixture" };
    } } },
  } as unknown as Stripe;
  const service = new GivingService({ stripe, store, origin: stagingOrigin, recipientName: "Test recipient", now: () => now });
  const begin = (attemptId = firstId, frequency: "one_time" | "monthly" = "one_time", amountSek = 50) =>
    service.checkout(uid, { attemptId, amountSek, frequency });
  const session = () => Array.from(sessions.values())[0]!;
  const send = (id: string, type: Stripe.Event.Type, object: object, livemode = false) =>
    service.observe({ id, type, livemode, data: { object: structuredClone(object) } } as Stripe.Event);
  return { service, store, begin, session, send, requests, charges, invoices, subscriptions, sessions,
    failCustomer(offline: boolean) { failCustomer = offline; },
    loseResponse() { loseResponse = true; },
    changeMode(livemode: boolean) { mode = { livemode }; },
    advance(ms: number) { now += ms; },
    refund(minor: number) { refundAmount = minor; },
    payDuringCancel() { expireFailsAfterPay = true; },
    stripeRetrieves() { return stripeRetrieves; },
  };
}

test("staging runtime rejects production, emulator overrides, mismatched origin, and non-restricted credentials", () => {
  const approved = { GCLOUD_PROJECT: stagingProject, FIREBASE_CONFIG: JSON.stringify({ projectId: stagingProject, databaseURL: stagingDatabase }) };
  assert.doesNotThrow(() => requireStagingRuntime(approved));
  for (const env of [
    {}, { ...approved, GCLOUD_PROJECT: "koino-codex" }, { ...approved, GOOGLE_CLOUD_PROJECT: "koino-codex" },
    { ...approved, FIREBASE_AUTH_EMULATOR_HOST: "localhost" }, { ...approved, FIREBASE_CONFIG: "[]" },
  ]) assert.throws(() => requireStagingRuntime(env), errorCode("service_unavailable"));
  const restrictedFixture = ["rk", "test", "fixture"].join("_");
  const signingFixture = ["whsec", "fixture"].join("_");
  assert.equal(validateGivingConfig(stagingOrigin, "  Test recipient ", "acct_fixture", restrictedFixture, signingFixture).recipientName, "Test recipient");
  assert.throws(() => validateGivingConfig("https://koino-community.netlify.app", "Test recipient", "acct_fixture", restrictedFixture, signingFixture));
  assert.throws(() => validateGivingConfig(stagingOrigin, "Test recipient", "acct_fixture", restrictedFixture.replace("test", "live"), signingFixture));
  assert.throws(() => validateGivingConfig(stagingOrigin, "Test recipient", "acct_fixture", restrictedFixture.replace("rk", "sk"), signingFixture));
});

test("the API rejects unexpected fields and invalid SEK amounts and returns only to the Dev app", () => {
  const body = { attemptId: firstId, amountSek: 25, platform: "native", frequency: "one_time" };
  assert.deepEqual(checkoutInput(body), { attemptId: firstId, amountSek: 25, frequency: "one_time" });
  for (const amountSek of [0, 9, 100001, 50.5, Infinity, "50"]) assert.throws(() => checkoutInput({ ...body, amountSek }), errorCode("invalid_request"));
  assert.throws(() => checkoutInput({ ...body, currency: "USD" }), errorCode("invalid_request"));
  assert.equal(returnLink("success", firstId), `koino-dev://giving/payment?attemptId=${firstId}&return=success`);
  assert.equal(returnLink("portal", undefined), "koino-dev://giving/history");
  assert.equal(returnLink("success", `evil&redirect=${firstId}`), null);
  assert.equal(returnLink("cancel", [firstId, secondId]), null);
  assert.equal(returnLink("cancel", `${firstId}\n`), null);
});

test("checkout locks concurrent different attempts and reuses the same Stripe session for retries", async () => {
  const { begin, requests, sessions } = fixture();
  const results = await Promise.allSettled([begin(firstId), begin(secondId)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected" && errorCode("attempt_in_progress")(result.reason)).length, 1);
  const started = results.find(result => result.status === "fulfilled");
  assert.ok(started);
  const retry = await begin(started.value.attemptId);
  assert.deepEqual(retry, started.value);
  assert.equal(sessions.size, 1);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]?.params.adaptive_pricing, { enabled: false });
  assert.equal(requests[0]?.params.line_items?.[0]?.price_data?.currency, "sek");
  assert.match(requests[0]?.key ?? "", new RegExp(`giving-session-${hashId(uid)}-`));
  await assert.rejects(begin(started.value.attemptId, "monthly"), errorCode("invalid_request"));
});

test("an interrupted browser stays pending; cancellation only releases a Stripe-expired session", async () => {
  const { service, begin } = fixture();
  await begin();
  assert.equal((await service.verify(uid, firstId, false)).state, "pending");
  assert.deepEqual((await service.status(uid)).pendingAttempt, { attemptId: firstId, amountSek: 50, frequency: "one_time" });
  assert.equal((await service.verify(uid, firstId, true)).state, "canceled");
  assert.equal((await begin(firstId)).checkoutUrl, null);
  assert.ok((await begin(secondId)).checkoutUrl);
});

test("explicit cancellation releases a reservation before Checkout creation starts", async () => {
  const { service, begin, failCustomer, requests } = fixture();
  failCustomer(true);
  await assert.rejects(begin(), /Customer temporarily unavailable/);
  assert.equal(requests.length, 0);
  assert.equal((await service.verify(uid, firstId, false)).state, "pending");
  assert.equal((await service.verify(uid, firstId, true)).state, "canceled");
  failCustomer(false);
  assert.ok((await begin(secondId)).checkoutUrl);
});

test("a created Stripe session can be recovered after a lost response even after idempotency retention", async () => {
  const { service, begin, loseResponse, advance, requests, store } = fixture();
  loseResponse();
  await assert.rejects(begin(), /Checkout response lost/);
  assert.equal((await store.read(hashId(uid))).attempts?.[firstId]?.sessionId, undefined);
  advance(24 * 60 * 60_000);
  assert.ok((await begin()).checkoutUrl);
  assert.equal(requests.length, 1);
  assert.equal((await service.verify(uid, firstId, true)).state, "canceled");
});

test("payment wins a cancellation race, and another Firebase account cannot verify or open Portal", async () => {
  const { service, begin, payDuringCancel } = fixture();
  await begin();
  await assert.rejects(service.verify("different-owner", firstId, true), errorCode("not_found"));
  await assert.rejects(service.portal("different-owner"), errorCode("not_found"));
  payDuringCancel();
  const result = await service.verify(uid, firstId, true);
  assert.deepEqual(result, { attemptId: firstId, amountSek: 50, frequency: "one_time", state: "paid" });
  assert.match((await service.portal(uid)).portalUrl, /^https:\/\/billing\.stripe\.com\//);
});

test("months are guarded by the current Stripe subscription, including incomplete and failed renewals", async () => {
  const { service, begin, session, subscriptions } = fixture();
  await begin(firstId, "monthly");
  session().status = "complete";
  session().payment_status = "paid";
  const subscription = {
    id: "sub_Test", livemode: false, customer: customerId, metadata: accountMetadata(hashId(uid), firstId),
    status: "past_due", items: { data: [{ quantity: 1, current_period_end: 1_800_000_000,
      price: { currency: "sek", unit_amount: 5000, recurring: { interval: "month", interval_count: 1 } } }] },
  } as unknown as Stripe.Subscription;
  subscriptions.push(subscription);
  assert.equal((await service.status(uid)).subscription?.status, "failed");
  assert.equal((await service.status(uid)).canStartMonthly, false);
  await assert.rejects(begin(secondId, "monthly"), errorCode("monthly_exists"));
  subscription.status = "canceled";
  assert.equal((await service.status(uid)).subscription?.status, "canceled");
  assert.ok((await begin(thirdId, "monthly")).checkoutUrl);
});

test("duplicated and out-of-order webhook deliveries use current Stripe state and preserve a refund", async () => {
  const { service, begin, session, send, refund, store, stripeRetrieves } = fixture();
  await begin();
  const stale = structuredClone(session());
  session().status = "complete";
  session().payment_status = "paid";
  session().payment_intent = paymentId;
  await send("evt_lateexpired", "checkout.session.expired", stale);
  assert.equal((await store.read(hashId(uid))).attempts?.[firstId]?.state, "paid");
  const before = stripeRetrieves();
  await send("evt_lateexpired", "checkout.session.expired", stale);
  assert.equal(stripeRetrieves(), before);
  refund(5000);
  await send("evt_completed", "checkout.session.completed", stale);
  await recordAttempt(store, hashId(uid), firstId, "paid", session().id);
  assert.equal((await service.verify(uid, firstId, false)).state, "refunded");
  assert.equal(Object.keys((await store.read(hashId(uid))).events ?? {}).length, 2);
});

test("a mixed-mode provider object and an old reservation with an unsaved session fail closed", async () => {
  const { changeMode, advance, begin, requests, service, send, sessions } = fixture();
  changeMode(true);
  await assert.rejects(begin(), errorCode("service_unavailable"));
  assert.equal(requests.length, 1);
  await assert.rejects(service.verify(uid, firstId, false), errorCode("service_unavailable"));
  sessions.clear();
  advance(24 * 60 * 60_000);
  changeMode(false);
  await assert.rejects(begin(), errorCode("service_unavailable"));
  assert.equal(requests.length, 1);
  await assert.rejects(send("evt_live", "checkout.session.completed", {}, true), errorCode("service_unavailable"));
  assert.equal((await service.verify(uid, firstId, false)).state, "pending");
});

test("a delayed invoice may be attempted without a failed payment", async () => {
  let paymentStatus = "processing";
  const stripe = {
    invoicePayments: { list: async function* () { yield { livemode: false, payment: { payment_intent: paymentId } }; } },
    paymentIntents: { retrieve: async () => ({ livemode: false, status: paymentStatus }) },
  } as unknown as Stripe;
  const invoice = { id: "in_Test", livemode: false, status: "open", attempted: true, amount_remaining: 5000 } as Stripe.Invoice;
  assert.deepEqual(await invoiceSummary(stripe, invoice), { refunded: 0, failed: false, processing: true });
  paymentStatus = "requires_payment_method";
  assert.deepEqual(await invoiceSummary(stripe, invoice), { refunded: 0, failed: true, processing: false });
  const paused = { status: "active", pause_collection: { behavior: "void" }, items: { data: [{ quantity: 1,
    current_period_end: 1_800_000_000, price: { currency: "sek", unit_amount: 2500, recurring: { interval: "month", interval_count: 1 } } }] } } as unknown as Stripe.Subscription;
  assert.equal(subscriptionSummary(paused).nextPaymentAt, null);
});

test("webhook verifies raw bytes and rejects a bad signature, stale timestamp, wrong account and live mode", () => {
  const secret = "local synthetic signature fixture";
  const account = "acct_Fixture";
  const fixture = { object: "event", id: "evt_Fixture", account, livemode: false, data: { object: {} }, type: "checkout.session.completed" };
  const payload = JSON.stringify(fixture);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(sandboxWebhook(Buffer.from(payload), signature, secret, account).id, fixture.id);
  assert.throws(() => sandboxWebhook(Buffer.from(`${payload} `), signature, secret, account), errorCode("invalid_signature"));
  assert.throws(() => sandboxWebhook(Buffer.from(payload), signature, "different signature fixture", account), errorCode("invalid_signature"));
  assert.throws(() => sandboxWebhook(Buffer.from(payload), signature, secret, "acct_OtherFixture"), errorCode("invalid_request"));
  const timestamp = Math.floor(Date.now() / 1000) - 600;
  assert.throws(() => sandboxWebhook(Buffer.from(payload), Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp }), secret, account), errorCode("invalid_signature"));
  const live = JSON.stringify({ ...fixture, livemode: true });
  assert.throws(() => sandboxWebhook(Buffer.from(live), Stripe.webhooks.generateTestHeaderString({ payload: live, secret }), secret, account), errorCode("invalid_request"));
});
