import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getDatabase } from "firebase-admin/database";
import { defineSecret, defineString } from "firebase-functions/params";
import { onRequest } from "firebase-functions/v2/https";
import Stripe from "stripe";
import { requireStagingRuntime, validateGivingConfig } from "./config";
import { bodyRecord, checkoutInput, GivingError, invalidRequest, monthlyAmountInput, returnLink, runtimeIdentity, stagingDatabase, stagingProject, unavailable, verificationInput } from "./domain";
import { GivingService } from "./service";
import { databaseStore } from "./store";
import { sandboxWebhook } from "./webhook";

const stripeKey = defineSecret("GIVING_STRIPE_RESTRICTED_KEY");
const signingSecret = defineSecret("GIVING_STRIPE_WEBHOOK_SECRET");
const sandboxAccount = defineString("GIVING_STRIPE_SANDBOX_ACCOUNT");
const monthlyProduct = defineString("GIVING_STRIPE_MONTHLY_PRODUCT");
const origin = defineString("GIVING_STAGING_ORIGIN");
const recipient = defineString("GIVING_RECIPIENT_NAME");

function authApp() {
  return getApps().find(app => app.name === "giving-auth") ?? initializeApp({ projectId: stagingProject }, "giving-auth");
}

function paymentDatabase() {
  const app = getApps().find(candidate => candidate.name === "giving-database") ?? initializeApp({
    projectId: stagingProject,
    databaseURL: stagingDatabase,
    databaseAuthVariableOverride: { uid: runtimeIdentity, token: { koinoGivingRuntime: true } },
  }, "giving-database");
  return getDatabase(app).ref("givingSandbox/donors");
}

let runtimePromise: Promise<{ service: GivingService; stripe: Stripe }> | undefined;

function paymentRuntime() {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const accountId = sandboxAccount.value();
      const key = stripeKey.value();
      const config = validateGivingConfig(origin.value(), recipient.value(), accountId, monthlyProduct.value(), key, signingSecret.value());
      const stripe = new Stripe(key, { maxNetworkRetries: 2, timeout: 15_000 });
      // A test key alone does not identify which test environment owns the data.
      const owner = await stripe.accounts.retrieve(null);
      if (owner.id !== accountId) unavailable();
      return { stripe, service: new GivingService({ ...config, stripe, store: databaseStore(paymentDatabase()) }) };
    })().catch((error: unknown) => {
      runtimePromise = undefined;
      throw error;
    });
  }
  return runtimePromise;
}

async function authenticate(authorization: string | undefined) {
  const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? "")?.[1];
  if (!token || token.length > 8192) throw new GivingError("unauthorized", 401);
  try {
    const decoded = await getAuth(authApp()).verifyIdToken(token, true);
    if (decoded.aud !== stagingProject || decoded.iss !== `https://securetoken.google.com/${stagingProject}` ||
      !decoded.uid || decoded.firebase.sign_in_provider === "anonymous") throw new Error("Unexpected donor token");
    return decoded.uid;
  } catch {
    throw new GivingError("unauthorized", 401);
  }
}

function bridgeDocument(link: string) {
  const target = link.replaceAll("&", "&amp;");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="0; url=${target}"><title>KOINO Dev</title><a href="${target}">Öppna KOINO Dev · Open KOINO Dev</a></html>`;
}

export const giving = onRequest({
  region: "europe-west1",
  serviceAccount: `${runtimeIdentity}@${stagingProject}.iam.gserviceaccount.com`,
  secrets: [stripeKey, signingSecret],
  invoker: "public",
  minInstances: 0,
  maxInstances: 3,
  timeoutSeconds: 60,
}, async (request, response) => {
  response.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  const path = request.path.replace(/^\/giving(?=\/)/, "");
  try {
    requireStagingRuntime(process.env);
    if (path === "/api/donations/return") {
      if (request.method !== "GET") throw new GivingError("method_not_allowed", 405);
      const link = returnLink(request.query.result, request.query.attemptId);
      if (!link) invalidRequest();
      response.set({ "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer" });
      response.type("html").send(bridgeDocument(link));
      return;
    }
    if (!["/api/donations/checkout", "/api/donations/verify", "/api/donations/status", "/api/donations/portal", "/api/donations/monthly-amount", "/api/donations/webhook"].includes(path)) {
      throw new GivingError("not_found", 404);
    }
    if (request.method !== "POST") throw new GivingError("method_not_allowed", 405);
    if (!request.is("application/json")) invalidRequest();

    if (path === "/api/donations/webhook") {
      const event = sandboxWebhook(request.rawBody, request.get("Stripe-Signature"), signingSecret.value(), sandboxAccount.value());
      await (await paymentRuntime()).service.observe(event);
      response.status(204).end();
      return;
    }

    const uid = await authenticate(request.get("Authorization"));
    if (!Buffer.isBuffer(request.rawBody) || request.rawBody.byteLength > 1024) invalidRequest();
    const { service } = await paymentRuntime();
    if (path === "/api/donations/checkout") {
      response.json(await service.checkout(uid, checkoutInput(request.body)));
    } else if (path === "/api/donations/verify") {
      const input = verificationInput(request.body);
      response.json(await service.verify(uid, input.attemptId, input.cancel));
    } else if (path === "/api/donations/status") {
      bodyRecord(request.body, []);
      response.json(await service.status(uid));
    } else if (path === "/api/donations/monthly-amount") {
      response.json(await service.changeMonthlyAmount(uid, monthlyAmountInput(request.body)));
    } else {
      if (bodyRecord(request.body, ["platform"]).platform !== "native") invalidRequest();
      response.json(await service.portal(uid));
    }
  } catch (error) {
    if (error instanceof GivingError) {
      response.status(error.status).json({ code: error.code });
    } else {
      // Provider errors can contain donor data or credentials. Log only a constant message.
      console.error("KOINO Giving request failed");
      response.status(503).json({ code: "service_unavailable" });
    }
  }
});
