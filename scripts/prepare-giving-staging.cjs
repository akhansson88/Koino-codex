const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const config = require("../firebase.giving-staging.deploy.json");

const project = "koino-staging";
const allowedOrigin = "https://europe-west1-koino-staging.cloudfunctions.net/giving";
const root = path.resolve(__dirname, "..");
const source = path.join(root, "functions");
const destination = path.join(root, ".giving-staging-build", "functions");
const dependencies = path.join(source, "node_modules");
const compiler = path.join(dependencies, "typescript", "bin", "tsc");
const localEnv = ".env.koino-staging";

function requireDeploySettings() {
  if (process.env.GCLOUD_PROJECT !== project) {
    throw new Error("Giving requires --project koino-staging.");
  }
  for (const name of ["GOOGLE_CLOUD_PROJECT", "GCP_PROJECT"]) {
    if (process.env[name] !== undefined && process.env[name] !== project) {
      throw new Error(`Giving refuses a conflicting ${name}.`);
    }
  }
  for (const name of [
    "FIREBASE_CONFIG", "FIREBASE_TOKEN", "GOOGLE_APPLICATION_CREDENTIALS",
    "FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_DATABASE_EMULATOR_HOST", "FIRESTORE_EMULATOR_HOST",
    "FUNCTIONS_EMULATOR", "KOINO_EMULATOR_TEST_MODE",
    "FIREBASE_REALTIME_URL", "FIREBASE_RTDB_MANAGEMENT_URL", "FIREBASE_RTDB_METADATA_URL",
    "FIREBASE_API_URL", "FIREBASE_FUNCTIONS_URL", "FIREBASE_FUNCTIONS_V2_URL",
    "FIREBASE_RUNTIMECONFIG_URL", "CLOUD_RUN_URL", "CLOUD_RUN_API_URL",
    "STRIPE_SECRET_KEY", "STRIPE_RESTRICTED_KEY", "STRIPE_WEBHOOK_SECRET",
    "GIVING_STRIPE_RESTRICTED_KEY", "GIVING_STRIPE_WEBHOOK_SECRET",
  ]) {
    if (process.env[name]) throw new Error(`Giving predeploy refuses ${name} in the shell.`);
  }

  const sandbox = process.env.GIVING_STRIPE_SANDBOX_ACCOUNT ?? "";
  const monthlyProduct = process.env.GIVING_STRIPE_MONTHLY_PRODUCT ?? "";
  const recipient = process.env.GIVING_RECIPIENT_NAME?.trim() ?? "";
  if (process.env.GIVING_STAGING_ORIGIN !== allowedOrigin) {
    throw new Error("Giving requires its approved staging HTTPS base URL.");
  }
  if (!/^acct_[A-Za-z0-9]+$/.test(sandbox)) {
    throw new Error("GIVING_STRIPE_SANDBOX_ACCOUNT must identify the approved Stripe Sandbox.");
  }
  if (!/^prod_[A-Za-z0-9]+$/.test(monthlyProduct)) {
    throw new Error("GIVING_STRIPE_MONTHLY_PRODUCT must identify the active monthly product in the approved Stripe Sandbox.");
  }
  if (!recipient || recipient.length > 160 || /[\u0000-\u001f\u007f]/u.test(recipient)) {
    throw new Error("GIVING_RECIPIENT_NAME must be a single nonempty line.");
  }

  return [
    `GIVING_STAGING_ORIGIN=${allowedOrigin}`,
    `GIVING_STRIPE_SANDBOX_ACCOUNT=${sandbox}`,
    `GIVING_STRIPE_MONTHLY_PRODUCT=${monthlyProduct}`,
    `GIVING_RECIPIENT_NAME=${JSON.stringify(recipient)}`,
    "",
  ].join("\n");
}

function buildPackage(directory) {
  execFileSync(process.execPath, [
    compiler, "--project", path.join(source, "tsconfig.giving.json"), "--outDir", directory,
  ], { stdio: "inherit" });

  if (!fs.statSync(path.join(directory, "index.js"), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Giving build did not emit an index.js entry.");
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
  manifest.main = "index.js";
  delete manifest.scripts;
  fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  fs.copyFileSync(path.join(source, "package-lock.json"), path.join(directory, "package-lock.json"));
  fs.symlinkSync(dependencies, path.join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");
}

function assertGeneratedDirectory(directory) {
  const info = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory()) throw new Error("Giving build path must be a local directory.");

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (file === path.join(destination, "node_modules") && entry.isSymbolicLink() &&
        fs.realpathSync(file) === fs.realpathSync(dependencies)) continue;
    if (entry.isDirectory()) {
      assertGeneratedDirectory(file);
      continue;
    }
    const isMetadata = directory === destination && ["package.json", "package-lock.json", localEnv].includes(entry.name);
    if (!entry.isFile() || (!isMetadata && !entry.name.endsWith(".js"))) {
      throw new Error("Giving build output contains an unexpected file or link.");
    }
  }
}

function writeDeploymentPackage(environment) {
  if (path.resolve(root, config.functions[0].source) !== destination) {
    throw new Error("Unexpected Giving staging deployment source.");
  }
  const buildRoot = path.dirname(destination);
  fs.mkdirSync(buildRoot, { recursive: true });
  if (!fs.lstatSync(buildRoot).isDirectory()) {
    throw new Error("Giving build root must be a local directory.");
  }
  const temporary = fs.mkdtempSync(path.join(buildRoot, "function-build-"));
  try {
    buildPackage(temporary);
    fs.writeFileSync(path.join(temporary, localEnv), environment, { mode: 0o600 });
    assertGeneratedDirectory(destination);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.renameSync(temporary, destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  console.log("Prepared the isolated Giving staging package.");
}

function verifyLocalPackage() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "koino-giving-package-"));
  const packageDirectory = path.join(temporary, "package");
  const testsDirectory = path.join(temporary, "tests");
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
  try {
    buildPackage(packageDirectory);
    execFileSync(process.execPath, [path.join(__dirname, "verify-giving-package.cjs"), packageDirectory], { env, stdio: "inherit" });
    execFileSync(process.execPath, [
      compiler, "--project", path.join(source, "tsconfig.giving.test.json"), "--outDir", testsDirectory,
    ], { env, stdio: "inherit" });
    execFileSync(process.execPath, ["--test", path.join(testsDirectory, "giving.test.js")], {
      env: { ...env, NODE_PATH: dependencies }, stdio: "inherit",
    });
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--verify-local") {
  verifyLocalPackage();
} else if (args.length === 1 && args[0] === "--check-target") {
  requireDeploySettings();
} else if (args.length === 0) {
  writeDeploymentPackage(requireDeploySettings());
} else {
  throw new Error("Unexpected Giving staging preparation argument.");
}
