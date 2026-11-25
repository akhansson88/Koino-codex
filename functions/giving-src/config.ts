import { stagingDatabase, stagingOrigin, stagingProject, unavailable } from "./domain";

export function requireStagingRuntime(env: NodeJS.ProcessEnv) {
  let config: { projectId?: unknown; databaseURL?: unknown } | null;
  try {
    config = JSON.parse(env.FIREBASE_CONFIG ?? "null");
  } catch {
    unavailable();
  }
  if (env.GCLOUD_PROJECT !== stagingProject || config?.projectId !== stagingProject ||
      (config.databaseURL !== stagingDatabase && config.databaseURL !== `${stagingDatabase}/`) ||
      [env.GOOGLE_CLOUD_PROJECT, env.GCP_PROJECT].some(project => project !== undefined && project !== stagingProject)) unavailable();
  for (const name of ["GOOGLE_APPLICATION_CREDENTIALS", "FIREBASE_TOKEN", "FUNCTIONS_EMULATOR", "KOINO_EMULATOR_TEST_MODE",
    "FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_DATABASE_EMULATOR_HOST", "FIRESTORE_EMULATOR_HOST", "FIREBASE_REALTIME_URL", "STRIPE_SECRET_KEY"]) {
    if (env[name]) unavailable();
  }
}

export function validateGivingConfig(origin: string, recipientName: string, sandboxAccount: string, monthlyProduct: string, restrictedKey: string, webhookSecret: string) {
  const recipient = recipientName.trim();
  if (origin !== stagingOrigin || !recipient || recipient.length > 160 || !/^acct_[A-Za-z0-9]+$/.test(sandboxAccount) ||
      !/^prod_[A-Za-z0-9]+$/.test(monthlyProduct) ||
      !/^rk_test_[A-Za-z0-9]+$/.test(restrictedKey) || !/^whsec_[A-Za-z0-9]+$/.test(webhookSecret)) unavailable();
  return { origin, recipientName: recipient, monthlyProduct };
}
