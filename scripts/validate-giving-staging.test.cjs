const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { stagingRules } = require("./prepare-giving-rules.cjs");

const root = path.resolve(__dirname, "..");
const prepare = path.join(__dirname, "prepare-giving-staging.cjs");
const stage = {
  GCLOUD_PROJECT: "koino-staging",
  GIVING_STAGING_ORIGIN: "https://europe-west1-koino-staging.cloudfunctions.net/giving",
  GIVING_STRIPE_SANDBOX_ACCOUNT: "acct_fixture",
  GIVING_STRIPE_MONTHLY_PRODUCT: "prod_Fixture",
  GIVING_RECIPIENT_NAME: "KOINO Sandbox",
};

test("Giving deployment guard requires the exact staging project, origin and sandbox settings", () => {
  const overrides = [
    [{ GCLOUD_PROJECT: undefined }, /--project koino-staging/],
    [{ GCLOUD_PROJECT: "koino-codex" }, /--project koino-staging/],
    [{ GOOGLE_CLOUD_PROJECT: "koino-codex" }, /conflicting GOOGLE_CLOUD_PROJECT/],
    [{ GOOGLE_APPLICATION_CREDENTIALS: "credential.json" }, /refuses GOOGLE_APPLICATION_CREDENTIALS/],
    [{ FIREBASE_AUTH_EMULATOR_HOST: "localhost:9099" }, /refuses FIREBASE_AUTH_EMULATOR_HOST/],
    [{ GIVING_STRIPE_RESTRICTED_KEY: "synthetic-value" }, /refuses GIVING_STRIPE_RESTRICTED_KEY/],
    [{ GIVING_STRIPE_WEBHOOK_SECRET: "synthetic-value" }, /refuses GIVING_STRIPE_WEBHOOK_SECRET/],
    [{ GIVING_STAGING_ORIGIN: "https://koino-community.netlify.app" }, /staging HTTPS base URL/],
    [{ GIVING_STAGING_ORIGIN: "https://europe-west1-koino-staging.cloudfunctions.net" }, /staging HTTPS base URL/],
    [{ GIVING_STRIPE_SANDBOX_ACCOUNT: "" }, /GIVING_STRIPE_SANDBOX_ACCOUNT/],
    [{ GIVING_STRIPE_MONTHLY_PRODUCT: "" }, /GIVING_STRIPE_MONTHLY_PRODUCT/],
    [{ GIVING_STRIPE_MONTHLY_PRODUCT: "price_Wrong" }, /GIVING_STRIPE_MONTHLY_PRODUCT/],
    [{ GIVING_STRIPE_MONTHLY_PRODUCT: "prod_Fixture\nEXTRA=value" }, /GIVING_STRIPE_MONTHLY_PRODUCT/],
    [{ GIVING_RECIPIENT_NAME: "KOINO\nSECOND_KEY=fixture" }, /GIVING_RECIPIENT_NAME/],
  ];
  for (const [env, error] of overrides) {
    const result = spawnSync(process.execPath, [prepare, "--check-target"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...stage, ...env },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, error);
  }
  const result = spawnSync(process.execPath, [prepare, "--check-target"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...stage },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test("the staging RTDB overlay confines the Giving identity and preserves other rule behavior", () => {
  const original = JSON.parse(fs.readFileSync(path.join(root, "firebase.rules.json"), "utf8"));
  const before = structuredClone(original);
  const next = stagingRules(original);
  const { givingSandbox, ...baseRules } = next.rules;
  const prefix = "(auth == null || auth.uid !== 'koino-giving-runtime') && (";
  function unwrap(node) {
    for (const [key, value] of Object.entries(node)) {
      if ((key === ".read" || key === ".write") && typeof value === "string") {
        assert.ok(value.startsWith(prefix) && value.endsWith(")"), `Missing Giving exclusion on ${key}`);
        node[key] = value.slice(prefix.length, -1);
      } else if (value !== null && typeof value === "object" && !Array.isArray(value)) unwrap(value);
    }
  }
  const unwrapped = structuredClone(baseRules);
  unwrap(unwrapped);
  assert.deepEqual(unwrapped, original.rules);
  assert.deepEqual(original, before);
  assert.equal(Object.hasOwn(original.rules, "givingSandbox"), false);
  assert.equal(baseRules.e2eePolicy[".read"], prefix + "auth != null)");
  assert.equal(baseRules.profiles.$uid[".read"], prefix + "auth != null && auth.uid == $uid)");
  assert.deepEqual(givingSandbox, {
    ".read": "auth != null && auth.uid === 'koino-giving-runtime' && auth.token.koinoGivingRuntime === true",
    ".write": "auth != null && auth.uid === 'koino-giving-runtime' && auth.token.koinoGivingRuntime === true",
  });
  assert.throws(() => stagingRules(next), /default-deny base rules/);
  assert.throws(() => stagingRules({ rules: { ".read": true, ".write": false } }), /default-deny base rules/);
});

test("the staging RTDB overlay restricts a public child grant without removing other access", () => {
  const base = { rules: { ".read": false, ".write": false, public: { ".read": true, ".write": false, ".indexOn": ["name"] } } };
  const { public: projected } = stagingRules(base).rules;
  assert.equal(projected[".read"], "(auth == null || auth.uid !== 'koino-giving-runtime') && (true)");
  assert.equal(projected[".write"], false);
  assert.deepEqual(projected[".indexOn"], ["name"]);
});
