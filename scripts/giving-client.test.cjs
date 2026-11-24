const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { transformSync } = require("esbuild");

const givingSource = name => transformSync(
  fs.readFileSync(path.join(__dirname, "../features/giving", name + ".ts"), "utf8"),
  { loader: "ts", format: "cjs" },
).code;
const clientCode = givingSource("client");
const storeCode = givingSource("attempt-store");
const staging = "https://europe-west1-koino-staging.cloudfunctions.net/giving/api/donations";
const checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test_Fixture#browser-fragment";
const portalUrl = "https://billing.stripe.com/p/session?secret=test_Fixture";
const attempt = { amountSek: 25, frequency: "monthly", attemptId: "10aa2022-3033-4044-8055-606666666666" };
const verification = { ...attempt, state: "paid" };

function load(code, globals) {
  const module = { exports: {} };
  vm.runInNewContext(code, { module, ...globals });
  return module.exports;
}

function fixture({ development = true, enabled = "true", responses = [] } = {}) {
  const requests = [];
  const opened = [];
  const saved = new Map();
  let entropy = 0;
  const client = load(clientCode, {
    AbortController, setTimeout, clearTimeout,
    process: { env: {
      EXPO_PUBLIC_KOINO_GIVING_ENABLED: enabled,
      EXPO_PUBLIC_DONATION_API_ORIGIN: "https://should-never-be-called.invalid",
    } },
    require(name) {
      if (name === "@/state/store/firebase") return { developmentMode: development };
      if (name === "react-native") return { Linking: { openURL: async url => { opened.push(url); } } };
      throw new Error(`Unexpected import: ${name}`);
    },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const response = responses.shift();
      if (response instanceof Error) throw response;
      assert.ok(response, "test must provide an HTTP response");
      const { status = 200, body, ...extra } = response;
      return { ok: status >= 200 && status < 300, status,
        json: async () => body, url, ...extra };
    },
  });
  const store = load(storeCode, {
    require(name) {
      if (name === "./client") return client;
      if (name === "react-native-libsodium") return {
        randombytes_buf: size => Buffer.alloc(size, ++entropy),
        to_hex: bytes => Buffer.from(bytes).toString("hex"),
      };
      if (name === "@/state/encryption/local-storage") return {
        getItem: async key => saved.get(key) ?? null,
        setItem: async (key, value) => { saved.set(key, value); },
        removeItem: async key => { saved.delete(key); },
      };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  return { client, store, requests, opened, saved };
}

test("only an explicitly enabled KOINO Dev build can contact Giving or open a sandbox link", async () => {
  for (const [development, enabled] of [[false, "true"], [true, ""], [false, ""], [true, "TRUE"]]) {
    const { client, requests, opened } = fixture({ development, enabled });
    assert.equal(client.givingConfigured(), false);
    await assert.rejects(client.createGivingCheckout("token", attempt), { code: "unconfigured" });
    await assert.rejects(client.openGivingBrowser(checkoutUrl), { code: "unconfigured" });
    assert.deepEqual([requests, opened], [[], []]);
  }
});

test("the enabled client pins the staging URL and retries an identical attempt after transport failure", async () => {
  const { client, requests, opened } = fixture({
    responses: [new TypeError("offline"), { body: { attemptId: attempt.attemptId, checkoutUrl } }],
  });
  await assert.rejects(client.createGivingCheckout("stage-token", attempt), { code: "network" });
  const result = await client.createGivingCheckout("stage-token", attempt);
  assert.equal(result.checkoutUrl, checkoutUrl);
  for (const { url, options } of requests) {
    assert.equal(url, staging + "/checkout");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers.Authorization, "Bearer stage-token");
    assert.deepEqual(JSON.parse(options.body), { ...attempt, platform: "native" });
  }
  await client.openGivingBrowser(result.checkoutUrl);
  assert.deepEqual(opened, [checkoutUrl]);
});

test("browser destinations must be official Stripe sandbox Checkout or Portal links", async () => {
  const { client, opened } = fixture({
    responses: [{ body: { portalUrl } }, { body: { portalUrl: portalUrl.replace("test_", "live_") } }],
  });
  assert.equal(await client.getGivingPortal("stage-token"), portalUrl);
  await assert.rejects(client.getGivingPortal("stage-token"), { code: "invalid_response" });
  await client.openGivingBrowser("https://billing.stripe.com/p/session/test_Fixture");
  for (const url of [
    checkoutUrl.replace("cs_test_", "cs_live_"),
    checkoutUrl.replace("checkout.stripe.com", "checkout.stripe.com.example.org"),
    "https://checkout.stripe.com@another.example/c/pay/cs_test_Fixture",
    "https://billing.stripe.com/p/session?secret=test_Fixture\n",
    "https://billing.stripe.com/p/session?secret=live_Fixture",
    "https://checkout.stripe.com/c/pay/cs_test_Fixture\\@another.example",
  ]) {
    await assert.rejects(client.openGivingBrowser(url), { code: "invalid_response" });
  }
  assert.deepEqual(opened, ["https://billing.stripe.com/p/session/test_Fixture"]);
});

test("checkout rejects a wrong attempt or live URL and allows already-completed attempts to verify", async () => {
  const { client } = fixture({
    responses: [
      { body: { attemptId: "unrelated", checkoutUrl } },
      { body: { attemptId: attempt.attemptId, checkoutUrl: checkoutUrl.replace("cs_test_", "cs_live_") } },
      { body: { attemptId: attempt.attemptId, checkoutUrl: null } },
    ],
  });
  await assert.rejects(client.createGivingCheckout("stage-token", attempt), { code: "invalid_response" });
  await assert.rejects(client.createGivingCheckout("stage-token", attempt), { code: "invalid_response" });
  assert.equal((await client.createGivingCheckout("stage-token", attempt)).checkoutUrl, null);
});

test("verification binds the response to the expected attempt and only cancels on explicit request", async () => {
  const { client, requests } = fixture({
    responses: [
      { body: { ...verification, attemptId: "wrong" } },
      { body: { ...verification, state: "unverified" } },
      { body: verification },
      { body: { ...verification, state: "canceled" } },
    ],
  });
  await assert.rejects(client.verifyGivingAttempt("stage-token", attempt.attemptId), { code: "invalid_response" });
  await assert.rejects(client.verifyGivingAttempt("stage-token", attempt.attemptId), { code: "invalid_response" });
  assert.equal((await client.verifyGivingAttempt("stage-token", attempt.attemptId)).state, "paid");
  assert.equal((await client.verifyGivingAttempt("stage-token", attempt.attemptId, true)).state, "canceled");
  assert.deepEqual(JSON.parse(requests[2].options.body), { attemptId: attempt.attemptId });
  assert.deepEqual(JSON.parse(requests[3].options.body), { attemptId: attempt.attemptId, cancel: true });
});

test("missing auth and malformed input send nothing while stable staging API errors support recovery", async () => {
  const { client, requests } = fixture({
    responses: [
      { status: 404, body: { code: "not_found" } },
      { status: 409, body: { code: "attempt_in_progress" } },
      { status: 409, body: { code: "monthly_exists" } },
      { status: 401, body: { code: "unexpected" } },
    ],
  });
  await assert.rejects(client.verifyGivingAttempt(null, attempt.attemptId), { code: "unauthorized" });
  for (const amountSek of [0, 9, 10.5, 100001, "25"]) {
    await assert.rejects(client.createGivingCheckout("stage-token", { ...attempt, amountSek }), { code: "invalid_request" });
  }
  assert.equal(requests.length, 0);
  await assert.rejects(client.verifyGivingAttempt("stage-token", attempt.attemptId), { code: "not_found" });
  await assert.rejects(client.createGivingCheckout("stage-token", attempt), { code: "attempt_in_progress" });
  await assert.rejects(client.createGivingCheckout("stage-token", attempt), { code: "monthly_exists" });
  await assert.rejects(client.getGivingStatus("stage-token"), { code: "unauthorized" });
});

test("invalid status snapshots and redirected responses cannot become donor state", async () => {
  const donorStatus = {
    recipientName: "Sandbox recipient", canStartMonthly: true, subscription: null, history: [],
    pendingAttempt: null, hasBillingPortal: false,
  };
  const { client } = fixture({
    responses: [
      { body: { ...donorStatus, canStartMonthly: "true" } },
      { body: donorStatus, redirected: true },
      { body: donorStatus, url: "https://invalid.example/status" },
      { body: donorStatus },
    ],
  });
  for (let request = 0; request < 3; request += 1) {
    await assert.rejects(client.getGivingStatus("stage-token"), { code: "invalid_response" });
  }
  assert.equal((await client.getGivingStatus("stage-token")).recipientName, "Sandbox recipient");
});

test("recent history preserves Stripe-confirmed refund amounts in minor SEK units", async () => {
  const refund = {
    id: "fixture", amountSek: 25, frequency: "one_time", status: "refunded",
    date: "2026-11-23T09:00:00.000Z", refundedAmountSek: 16.01,
  };
  const donorStatus = {
    recipientName: "Sandbox recipient", canStartMonthly: true, subscription: null,
    pendingAttempt: null, hasBillingPortal: true,
  };
  const { client } = fixture({
    responses: [
      { body: { ...donorStatus, history: [refund] } },
      { body: { ...donorStatus, history: [{ ...refund, refundedAmountSek: 25.01 }] } },
    ],
  });
  assert.equal((await client.getGivingStatus("stage-token")).history[0].refundedAmountSek, 16.01);
  await assert.rejects(client.getGivingStatus("stage-token"), { code: "invalid_response" });
});

test("monthly amount changes require confirmation and use the same staging request on transport retry", async () => {
  const change = {
    requestId: attempt.attemptId, amountSek: 61, expectedVersion: "a".repeat(64), confirmed: true,
  };
  const subscription = {
    status: "active", amountSek: 61, nextPaymentAt: "2026-12-23T10:00:00.000Z",
    cancelAt: null, amountChangeVersion: "b".repeat(64),
  };
  const { client, requests } = fixture({ responses: [new TypeError("disconnected"), { body: subscription }] });
  await assert.rejects(client.changeGivingMonthlyAmount("stage-token", { ...change, confirmed: false }), { code: "invalid_request" });
  await assert.rejects(client.changeGivingMonthlyAmount("stage-token", { ...change, expectedVersion: "forged" }), { code: "invalid_request" });
  await assert.rejects(client.changeGivingMonthlyAmount(null, change), { code: "unauthorized" });
  assert.equal(requests.length, 0);
  await assert.rejects(client.changeGivingMonthlyAmount("stage-token", change), { code: "network" });
  assert.equal((await client.changeGivingMonthlyAmount("stage-token", change)).amountSek, 61);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url, staging + "/monthly-amount");
    assert.equal(request.options.headers.Authorization, "Bearer stage-token");
    assert.deepEqual(JSON.parse(request.options.body), change);
  }
});

test("monthly amount changes distinguish a stale review and reject an unrelated successful response", async () => {
  const change = {
    requestId: attempt.attemptId, amountSek: 61, expectedVersion: "a".repeat(64), confirmed: true,
  };
  const { client } = fixture({ responses: [
    { status: 409, body: { code: "amount_change_stale" } },
    { body: { status: "active", amountSek: 25, nextPaymentAt: "2026-12-23T10:00:00.000Z", cancelAt: null } },
  ] });
  await assert.rejects(client.changeGivingMonthlyAmount("stage-token", change), { code: "amount_change_stale" });
  await assert.rejects(client.changeGivingMonthlyAmount("stage-token", change), { code: "invalid_response" });
});

test("pending attempt storage is account scoped and a stale completion cannot clear a newer attempt", async () => {
  const { client, store, saved } = fixture();
  const first = store.newGivingAttempt(50, "monthly");
  const next = store.newGivingAttempt(25, "one_time");
  assert.equal(client.isGivingAttemptId(first.attemptId), true);
  assert.notEqual(first.attemptId, next.attemptId);
  await store.saveGivingAttempt("donor-one", first);
  assert.equal(await store.loadGivingAttempt("donor-two"), null);
  const write = store.saveGivingAttempt("donor-one", { ...next, checkoutUrl });
  const staleClear = store.clearGivingAttempt("donor-one", first.attemptId);
  await Promise.all([write, staleClear]);
  assert.equal((await store.loadGivingAttempt("donor-one")).attemptId, next.attemptId);
  assert.ok([...saved.values()].every(value => !value.includes("stripe.com")));
  await store.clearGivingAttempt("donor-one", next.attemptId);
  assert.equal(await store.loadGivingAttempt("donor-one"), null);
});
