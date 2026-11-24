# KOINO Giving staging

KOINO Dev has a separate Giving integration for an approved Stripe Sandbox and HTTPS function in `koino-staging`. Payment requests are disabled by default. The regular KOINO app uses its deployed donation API on Netlify.

## Hosting decision

Netlify's published production CLI deploy contains Checkout, verify, status, Portal, and browser-return handlers. The deploy has no linked Git commit or source archive in its metadata. Historical source survives in `f4c2600` and matches the Netlify files in `1f42df6`. The published artifact is authoritative for deployed behavior. Method-rejection responses establish reachability. A successful Stripe transaction requires a separate end-to-end check. [Netlify deploy](https://app.netlify.com/projects/koino-community/deploys/6a8aef872f9c4a74fbb3d8cf) · [Historical Netlify source](https://github.com/akhansson88/Koino-codex/tree/1f42df6/netlify)

An independent Netlify site could reuse the HTTP contract and historical Checkout logic. It would still need a new staging-only Stripe binding, Firebase Auth integration, transactional storage, and signed webhooks. The selected Firebase codebase reuses KOINO Dev's existing staging Auth and Realtime Database. It keeps all five payment operations in one service. The existing staging recovery function keeps its own codebase, runtime identity, and secret.

## Local verification

```sh
npm run test:giving
npm run ios:dev:verify
```

Local verification exercises the staging client, screens, payment service, Stripe signature validation, and deployment guards. It compiles the package and tests separately in temporary directories. The Firebase Functions SDK discovers the HTTPS entry and secret bindings with networking disabled. Node 22 and the Functions workspace's locked dependencies are used for local verification and staging deployment.

## Approved staging configuration

Obtain explicit approval for the KOINO Stripe Sandbox and the staging deployment before applying any changes below.

### Activation checkpoint

The approved Stripe Sandbox is **New business-sandlåda** (`acct_1U7CyjLgihzA4Jyk`). On 24 November 2026, the Secret Manager API was enabled in `koino-staging` and the sandbox snapshot destination **KOINO Giving staging** was created with API version `2026-07-29.dahlia`. The staging Functions inventory still listed only `encryptedAccount`, and the planned Giving endpoint returned HTTP 404. [Stripe Sandbox dashboard](https://dashboard.stripe.com/acct_1U7CyjLgihzA4Jyk/test/dashboard) · [Staging Secret Manager](https://console.cloud.google.com/security/secret-manager?project=koino-staging)

The sandbox's default Billing Portal configuration already enables invoice history, payment-method updates, and cancellation. Subscription updates are disabled. The existing **KOINO donations test** key has broader billing write permissions and lacks required payment reads. Use the narrowly scoped Giving key prepared for this service.

Sign in locally with a staging-authorized Google account and list Functions for this project before provisioning or deploying. Always pass the explicit project ID because the repository's default Firebase project is production. [Firebase CLI reference](https://firebase.google.com/docs/cli)

```sh
npm exec --yes --package=firebase-tools@15.37.0 -- firebase login --project koino-staging
npm exec --yes --package=firebase-tools@15.37.0 -- firebase functions:list --project koino-staging
```

Copy the restricted key and endpoint signing secret directly into the corresponding Secret Manager secrets in the staging project. Verify names and enabled versions in the console or with `firebase functions:secrets:get NAME --project koino-staging`. Perform all value entry in the secure prompt or console field. [Firebase secret parameters](https://firebase.google.com/docs/functions/config-env#secret-parameters)

### Deployment procedure

1. In `koino-staging`, use `koino-giving-runtime@koino-staging.iam.gserviceaccount.com` with staging-only permissions for Firebase Auth user lookups, access to the default staging Realtime Database, and Secret Accessor limited to the two Giving secrets. The runtime uses an RTDB auth override for the server-owned `/givingSandbox` path. The staging rules build adds just this path to the shared rules, matching the reserved service UID and claim. Verify a normal staging account cannot directly access it.
2. In the approved Stripe Sandbox, scope the restricted key to the account check, Customers, Checkout Sessions, Billing Portal sessions, Subscriptions, Invoices and Invoice Payments, Charges, and PaymentIntents. Store it as `GIVING_STRIPE_RESTRICTED_KEY` in staging Secret Manager. Register a sandbox snapshot event destination at `/api/donations/webhook` under the expected HTTPS base and bind its signing secret separately as `GIVING_STRIPE_WEBHOOK_SECRET`. Match the event destination API version to the one pinned by the Stripe SDK. Keep both values out of shell variables, command arguments, logs, and Expo configuration.
3. Set these three nonsecret values in the approved deploy shell. The predeploy step copies them into the generated staging Functions configuration.

   | Setting | Expected value |
   | --- | --- |
   | `GIVING_STAGING_ORIGIN` | `https://europe-west1-koino-staging.cloudfunctions.net/giving` |
   | `GIVING_STRIPE_SANDBOX_ACCOUNT` | Account ID confirmed against the approved KOINO sandbox |
   | `GIVING_RECIPIENT_NAME` | Owner-approved recipient name to display in the staging confirmation |

4. Read the currently deployed staging Realtime Database rules before applying the overlay. Compare them semantically with the generated rules and reconcile any differences outside `/givingSandbox` before publishing. Then apply the staging rules and deploy just the Giving codebase. The database predeploy hook builds the rules from source. The Giving predeploy hook rejects other Firebase projects, conflicting endpoints, and Stripe credentials supplied through the shell. [Realtime Database rules REST API](https://firebase.google.com/docs/database/rest/app-management)

   ```sh
   firebase deploy --project koino-staging --config firebase.staging.deploy.json --only database
   firebase deploy --project koino-staging --config firebase.giving-staging.deploy.json --only functions:koino-giving-staging
   ```

5. Enable sandbox Billing Portal invoice history, payment-method updates, and cancellation. Compare the deployed function URL to the pinned base and verify signed webhook delivery in the sandbox. The app uses `/api/donations/checkout`, `/verify`, `/status`, and `/portal` under the same donations path. The HTTPS return bridge relays to the existing `koino-dev` scheme.
6. Start approved Dev Metro with `EXPO_PUBLIC_KOINO_GIVING_ENABLED=true npm run ios:dev -- --metro-only`. Verify the staging account, hosted Checkout, return and resumed payment verification, sandbox renewal and cancellation, refunded or failed payments, and Portal return. Use the installed Dev app and Fast Refresh for JavaScript changes. If a native change requires a build, use the verified Dev-only launcher in the README.

Portal supports billing actions enabled in its sandbox configuration. Verify whether the recurring price setup allows preset price switches before adding an amount-change action. If the Portal cannot accept an arbitrary amount, the smallest extension is one authenticated endpoint that validates the amount in SEK and updates the donor's existing sandbox subscription item after checking ownership. Use a stable idempotency key and confirm whether the change should apply at the next renewal without proration. [Stripe Customer Portal configuration](https://docs.stripe.com/customer-management/configure-portal)

Subscribe the sandbox event destination to `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, and `charge.refunded`.

Production launch requires a separately reviewed promotion plan, a verified legal recipient, and decisions on Apple and Google fundraising eligibility.

## Indeterminate Checkout requests

The app keeps its original attempt ID when a response is lost. The service reuses that Stripe idempotency key and can recover an existing session from its customer and attempt metadata. It retains the reservation if the provider outcome remains unknown and the key may expire.

An authorized staging operator can review the approved sandbox's Stripe API request logs and Checkout sessions for the reserved attempt and mapped customer. Match the customer, environment, attempt, and subscription metadata before reconciling the staging record. If Stripe proves no session or subscription was created, clear only the matching reservation in a transaction. If the outcome is still unclear, retain the reservation.
