const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

async function verify(directory) {
  const packageRequire = createRequire(path.join(directory, "package.json"));
  const sdkLibrary = path.dirname(path.dirname(packageRequire.resolve("firebase-functions/v2")));
  const { loadStack } = require(path.join(sdkLibrary, "runtime", "loader.js"));

  const blockNetwork = () => { throw new Error("Unexpected network call during Giving package verification."); };
  global.fetch = blockNetwork;
  for (const transport of [require("node:http"), require("node:https"), require("node:net")]) {
    for (const method of ["request", "get", "connect", "createConnection"]) {
      if (transport[method]) transport[method] = blockNetwork;
    }
  }

  assert.equal(packageRequire("./package.json").engines.node, "22");
  assert.ok(fs.readdirSync(directory).every(name => !name.startsWith(".env")));
  const manifest = await loadStack(directory);
  assert.deepEqual(Object.keys(manifest.endpoints), ["giving"]);
  const giving = manifest.endpoints.giving;
  assert.equal(giving.platform, "gcfv2");
  assert.deepEqual(giving.region, ["europe-west1"]);
  assert.deepEqual(giving.httpsTrigger.invoker, ["public"]);
  assert.equal(giving.serviceAccountEmail, "koino-giving-runtime@koino-staging.iam.gserviceaccount.com");
  assert.deepEqual(
    (giving.secretEnvironmentVariables ?? []).map(secret => secret.key).sort(),
    ["GIVING_STRIPE_RESTRICTED_KEY", "GIVING_STRIPE_WEBHOOK_SECRET"],
  );
  console.log("Verified the isolated Giving function manifest without network access.");
}

verify(process.argv[2]).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
