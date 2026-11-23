const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = ".giving-staging-build/database.rules.json";
const identity = "auth != null && auth.uid === 'koino-giving-runtime' && auth.token.koinoGivingRuntime === true";

function stagingRules(base) {
  if (base.rules?.[".read"] !== false || base.rules?.[".write"] !== false || Object.hasOwn(base.rules, "givingSandbox")) {
    throw new Error("Giving requires default-deny base rules without a payment namespace.");
  }
  return {
    ...base,
    rules: {
      ...base.rules,
      givingSandbox: { ".read": identity, ".write": identity },
    },
  };
}

function prepareGivingRules(config) {
  if (process.env.GCLOUD_PROJECT !== "koino-staging" || config.instance !== "koino-staging-default-rtdb" || config.rules !== output) {
    throw new Error("Giving rules require the koino-staging default Realtime Database.");
  }
  const compiled = stagingRules(JSON.parse(fs.readFileSync(path.join(root, "firebase.rules.json"), "utf8")));
  const destination = path.join(root, output);
  const directory = path.dirname(destination);
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Giving rules output must be in a local directory.");
  const temporary = fs.mkdtempSync(path.join(directory, "rules-build-"));
  try {
    const rulesFile = path.join(temporary, path.basename(destination));
    fs.writeFileSync(rulesFile, JSON.stringify(compiled) + "\n");
    fs.renameSync(rulesFile, destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

module.exports = { prepareGivingRules, stagingRules };
