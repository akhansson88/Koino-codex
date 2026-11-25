import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { requireStagingRuntime, validateGivingConfig } from "./config";
import { checkoutInput, GivingError, monthlyAmountInput, returnLink, stagingDatabase, stagingOrigin, stagingProject } from "./domain";
import { accountMetadata, hashId, invoiceSummary, subscriptionSummary } from "./provider";
import { GivingService } from "./service";
import { type Donor, type DonorStore, recordAttempt } from "./store";
import { sandboxWebhook } from "./webhook";

const uid = "test-firebase-owner";
const firstId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db561";
const secondId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db562";
const thirdId = "dfb2d173-eaf2-4e65-bb4c-ef54e02db563";
const customerId = "cus_TestCustomer";
const configuredMonthlyProduct = "prod_ActiveKoino";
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
  let loseMonthlyResponse = false;
  let beforeMonthlyRetrieve: (() => void) | undefined;
  let mode: { livemode: boolean } = { livemode: false };
  let stripeRetrieves = 0;
  const requests: { params: Stripe.Checkout.SessionCreateParams; key: string }[] = [];
  const monthlyUpdates: { id: string; params: Stripe.SubscriptionUpdateParams; key: string }[] = [];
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
      list: async function* ({ customer }: { customer: string }) {
        yield* structuredClone(subscriptions.filter(subscription => subscription.customer === customer));
      },
      async retrieve(id: string) {
        beforeMonthlyRetrieve?.();
        return structuredClone(subscriptions.find(subscription => subscription.id === id));
      },
      async update(id: string, params: Stripe.SubscriptionUpdateParams, options: { idempotencyKey: string }) {
        monthlyUpdates.push({ id, params, key: options.idempotencyKey });
        const subscription = subscriptions.find(row => row.id === id)!;
        const item = subscription.items.data.find(row => row.id === params.items?.[0]?.id)!;
        assert.ok(item);
        const amount = params.items?.[0]?.price_data?.unit_amount;
        const product = params.items?.[0]?.price_data?.product;
        assert.equal(typeof amount, "number");
        assert.equal(product, configuredMonthlyProduct, "Stripe rejects new prices on the inactive legacy product");
        item.price.id = `price_updated_${monthlyUpdates.length}`;
        item.price.unit_amount = amount!;
        item.price.product = product!;
        const marker = params.metadata && typeof params.metadata === "object" && params.metadata.koino_monthly_change;
        assert.equal(typeof marker, "string");
        subscription.metadata.koino_monthly_change = marker as string;
        if (loseMonthlyResponse) throw new Error("Monthly response lost");
        return structuredClone(subscription);
      },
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
  const service = new GivingService({ stripe, store, origin: stagingOrigin, recipientName: "Test recipient", monthlyProduct: configuredMonthlyProduct, now: () => now });
  const begin = (attemptId = firstId, frequency: "one_time" | "monthly" = "one_time", amountSek = 50) =>
    service.checkout(uid, { attemptId, amountSek, frequency });
  const session = () => Array.from(sessions.values())[0]!;
  const send = (id: string, type: Stripe.Event.Type, object: object, livemode = false) =>
    service.observe({ id, type, livemode, data: { object: structuredClone(object) } } as Stripe.Event);
  return { service, store, begin, session, send, requests, charges, invoices, subscriptions, sessions, monthlyUpdates,
    failCustomer(offline: boolean) { failCustomer = offline; },
    loseResponse() { loseResponse = true; },
    loseMonthlyResponse() { loseMonthlyResponse = true; },
    beforeMonthlyRetrieve(callback: () => void) { beforeMonthlyRetrieve = callback; },
    changeMode(livemode: boolean) { mode = { livemode }; },
    advance(ms: number) { now += ms; },
    refund(minor: number) { refundAmount = minor; },
    payDuringCancel() { expireFailsAfterPay = true; },
    stripeRetrieves() { return stripeRetrieves; },
  };
}

async function monthlyFixture() {
  const context = fixture();
  await context.begin(firstId, "monthly");
  context.session().status = "complete";
  context.session().payment_status = "paid";
  const subscription = {
    id: "sub_Monthly", livemode: false, customer: customerId,
    status: "active", collection_method: "charge_automatically", billing_cycle_anchor: attemptedAt / 1000,
    metadata: accountMetadata(hashId(uid), firstId),
    items: { has_more: false, data: [{ id: "si_Monthly", quantity: 1, current_period_start: attemptedAt / 1000,
      current_period_end: attemptedAt / 1000 + 30 * 24 * 60 * 60,
      price: { id: "price_before", product: "prod_LegacyInactive", livemode: false, billing_scheme: "per_unit", currency: "sek", unit_amount: 5000,
        recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } } }] },
  } as unknown as Stripe.Subscription;
  context.subscriptions.push(subscription);
  const initial = (await context.service.status(uid)).subscription;
  const expectedVersion = initial?.amountChangeVersion;
  assert.ok(expectedVersion);
  const input = { requestId: secondId, amountSek: 84, expectedVersion };
  return { ...context, subscription, initial, input };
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
  assert.equal(validateGivingConfig(stagingOrigin, "  Test recipient ", "acct_fixture", configuredMonthlyProduct, restrictedFixture, signingFixture).recipientName, "Test recipient");
  assert.throws(() => validateGivingConfig("https://koino-community.netlify.app", "Test recipient", "acct_fixture", configuredMonthlyProduct, restrictedFixture, signingFixture));
  assert.throws(() => validateGivingConfig(stagingOrigin, "Test recipient", "acct_fixture", configuredMonthlyProduct, restrictedFixture.replace("test", "live"), signingFixture));
  assert.throws(() => validateGivingConfig(stagingOrigin, "Test recipient", "acct_fixture", configuredMonthlyProduct, restrictedFixture.replace("rk", "sk"), signingFixture));
  for (const product of ["", "price_Wrong", "prod_Test\nEXTRA=value"]) {
    assert.throws(() => validateGivingConfig(stagingOrigin, "Test recipient", "acct_fixture", product, restrictedFixture, signingFixture), errorCode("service_unavailable"));
  }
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

test("custom monthly updates require explicit confirmation, a current version and no client-supplied billing identifiers", () => {
  const change = { requestId: firstId, amountSek: 89, expectedVersion: "a".repeat(64) };
  assert.deepEqual(monthlyAmountInput({ ...change, confirmed: true }), change);
  for (const body of [
    change, { ...change, confirmed: false }, { ...change, confirmed: "true" },
    { ...change, confirmed: true, expectedVersion: "invalid" }, { ...change, confirmed: true, amountSek: 10.5 },
    { ...change, confirmed: true, amountSek: 100001 }, { ...change, confirmed: true, subscriptionId: "sub_other" },
    { ...change, confirmed: true, nextPaymentAt: "tomorrow" },
  ]) assert.throws(() => monthlyAmountInput(body), errorCode("invalid_request"));
});

test("a confirmed amount change migrates an inactive legacy product on the same item without disturbing renewal", async () => {
  const { service, input, initial, monthlyUpdates, subscriptions, store, requests } = await monthlyFixture();
  assert.equal(requests[0]?.params.line_items?.[0]?.price_data?.product, configuredMonthlyProduct);
  assert.equal(requests[0]?.params.line_items?.[0]?.price_data?.product_data, undefined);
  await store.change(hashId(uid), donor => ({
    ...donor, monthlyAmountChange: { ...input, reservedAt: attemptedAt, started: true },
  }));
  const summary = await service.changeMonthlyAmount(uid, input);
  assert.equal(summary.amountSek, 84);
  assert.equal(summary.nextPaymentAt, initial?.nextPaymentAt);
  assert.ok(summary.amountChangeVersion && summary.amountChangeVersion !== input.expectedVersion);
  assert.equal(subscriptions.length, 1);
  assert.equal(monthlyUpdates.length, 1);
  assert.equal(monthlyUpdates[0]?.id, "sub_Monthly");
  assert.deepEqual(monthlyUpdates[0]?.params.items, [{ id: "si_Monthly", quantity: 1, price_data: {
    currency: "sek", product: configuredMonthlyProduct, unit_amount: 8400, recurring: { interval: "month", interval_count: 1 },
    tax_behavior: undefined,
  } }]);
  assert.equal(monthlyUpdates[0]?.params.proration_behavior, "none");
  assert.equal(monthlyUpdates[0]?.params.billing_cycle_anchor, "unchanged");
  assert.match(monthlyUpdates[0]?.key ?? "", /^giving-monthly-amount-[a-f0-9]{64}$/);
  const legacyKey = `giving-monthly-amount-${hashId(JSON.stringify([hashId(uid), input.requestId, input.expectedVersion, input.amountSek]))}`;
  assert.notEqual(monthlyUpdates[0]?.key, legacyKey);
});

test("a legacy unresolved monthly Checkout preserves its original idempotency parameters", async () => {
  const { begin, requests, service, store } = fixture();
  await begin();
  await service.verify(uid, firstId, true);
  await store.change(hashId(uid), donor => ({
    ...donor, activeAttempt: secondId, attempts: {
      ...donor.attempts, [secondId]: { attemptId: secondId, amountSek: 50, frequency: "monthly", state: "pending", reservedAt: attemptedAt, creationStarted: true },
    },
  }));
  await begin(secondId, "monthly");
  const prices = requests[1]?.params.line_items?.[0]?.price_data;
  assert.equal(prices?.product, undefined);
  assert.deepEqual(prices?.product_data, { name: "KOINO Monthly Giving / Månadsgåva" });
  assert.equal(requests[1]?.key, `giving-session-${hashId(uid)}-${secondId}`);
});

test("monthly updates reject another account, stale review and unsupported subscription states", async () => {
  const { service, input, monthlyUpdates, subscription } = await monthlyFixture();
  await assert.rejects(service.changeMonthlyAmount("other-donor", input), errorCode("amount_change_unavailable"));
  await assert.rejects(service.changeMonthlyAmount(uid, { ...input, expectedVersion: "a".repeat(64) }), errorCode("amount_change_stale"));
  subscription.cancel_at_period_end = true;
  assert.equal((await service.status(uid)).subscription?.amountChangeVersion, null);
  await assert.rejects(service.changeMonthlyAmount(uid, input), errorCode("amount_change_unavailable"));
  subscription.cancel_at_period_end = false;
  subscription.status = "trialing";
  await assert.rejects(service.changeMonthlyAmount(uid, input), errorCode("amount_change_unavailable"));
  subscription.status = "active";
  subscription.items.data[0]!.current_period_end = attemptedAt / 1000 + 30;
  await assert.rejects(service.changeMonthlyAmount(uid, input), errorCode("amount_change_unavailable"));
  assert.equal(monthlyUpdates.length, 0);
});

test("monthly amount updates re-check Stripe state after reserving the donor operation and release an unstarted stale request", async () => {
  const { service, input, monthlyUpdates, subscription, beforeMonthlyRetrieve, store } = await monthlyFixture();
  beforeMonthlyRetrieve(() => {
    subscription.items.data[0]!.current_period_end += 60 * 60;
    beforeMonthlyRetrieve(() => undefined);
  });
  await assert.rejects(service.changeMonthlyAmount(uid, input), errorCode("amount_change_stale"));
  assert.equal(monthlyUpdates.length, 0);
  assert.equal((await store.read(hashId(uid))).monthlyAmountChange, undefined);
  const refreshed = (await service.status(uid)).subscription?.amountChangeVersion;
  assert.ok(refreshed && refreshed !== input.expectedVersion);
  assert.equal((await service.changeMonthlyAmount(uid, { ...input, requestId: thirdId, expectedVersion: refreshed })).amountSek, 84);
});

test("monthly amount retry recovers a lost response without repeating the Stripe mutation", async () => {
  const { service, input, monthlyUpdates, loseMonthlyResponse, advance } = await monthlyFixture();
  loseMonthlyResponse();
  await assert.rejects(service.changeMonthlyAmount(uid, input), /Monthly response lost/);
  advance(24 * 60 * 60_000);
  assert.equal((await service.changeMonthlyAmount(uid, input)).amountSek, 84);
  await assert.rejects(service.changeMonthlyAmount(uid, { ...input, amountSek: 23 }), errorCode("invalid_request"));
  assert.equal(monthlyUpdates.length, 1);
});

test("two distinct new monthly amounts cannot update one subscription concurrently", async () => {
  const { service, input, monthlyUpdates } = await monthlyFixture();
  const outcomes = await Promise.allSettled([
    service.changeMonthlyAmount(uid, input),
    service.changeMonthlyAmount(uid, { ...input, requestId: thirdId, amountSek: 95 }),
  ]);
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(outcome => outcome.status === "rejected" && errorCode("amount_change_in_progress")(outcome.reason)).length, 1);
  assert.equal(monthlyUpdates.length, 1);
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
