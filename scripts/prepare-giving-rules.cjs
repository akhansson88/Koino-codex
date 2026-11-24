const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = ".giving-staging-build/database.rules.json";
const runtimeUid = "koino-giving-runtime";
const identity = `auth != null && auth.uid === '${runtimeUid}' && auth.token.koinoGivingRuntime === true`;
const outsideGiving = `(auth == null || auth.uid !== '${runtimeUid}')`;

function restrictNonGivingRules(rules) {
  return Object.fromEntries(Object.entries(rules).map(([key, value]) => {
    // A child grant can still allow access when the parent rule is false.
    if ((key === ".read" || key === ".write") && (typeof value === "string" || value === true)) {
      return [key, `${outsideGiving} && (${value})`];
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return [key, restrictNonGivingRules(value)];
    }
    return [key, value];
  }));
}

function stagingRules(base) {
  if (base.rules?.[".read"] !== false || base.rules?.[".write"] !== false || Object.hasOwn(base.rules, "givingSandbox")) {
    throw new Error("Giving requires default-deny base rules without a payment namespace.");
  }
  return {
    ...base,
    rules: {
      ...restrictNonGivingRules(base.rules),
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
