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

The sandbox's default Billing Portal configuration enables invoice history, payment-method updates, and period-end cancellation. Subscription updates are disabled. The dedicated **KOINO Giving Staging** key has Accounts, Charges and Refunds, Payment Intents, and Invoices Read. It has Customers, Checkout Sessions, Customer Portal, and Subscriptions Write.

The 24 November continuation verified an authenticated Firebase CLI session for `koino-staging` and enabled version 1 of both Giving secrets. The dedicated keyless runtime identity has the two approved staging project roles and access to each Giving secret through its own IAM policy. The live staging Realtime Database rules were compared and republished with a guard against non-Giving grants for that runtime UID.

The dedicated Functions deployment is active at [the staging Giving endpoint](https://europe-west1-koino-staging.cloudfunctions.net/giving). Live probes returned HTTP 401 for unauthenticated status, 400 for unsigned webhook traffic, and the expected KOINO Dev return link. The initial deployment rejected an invalid signing-secret value and the earlier restricted test key received 403 during the account identity check.

The replacement secrets resolved those activation errors. The dedicated key passed the Stripe account check, and two staging donors could load status independently. Stripe Sandbox Checkout confirmed a 25 SEK gift and a 50 SEK monthly gift, and the webhook destination reported HTTP 204 for the completed Checkout event. Replaying the event preserved its original database receipt. The Sandbox also rejected a second monthly Checkout for the active donor and declined and canceled a separate test payment without adding it to paid history.

On 25 November 2026, a fresh 50 SEK monthly gift succeeded with the active Sandbox product. The unconfirmed amount change returned HTTP 400. Confirming 75 SEK returned HTTP 200, and retrying the same request kept the existing subscription and renewal date. A test clock renewed it at 75 SEK, which appeared next to the initial 50 SEK payment in verified history. Billing Portal displayed both invoices, scheduled cancellation, and returned to the KOINO Dev bridge. After the clock passed that date, the API reported `canceled` with the same two paid invoices. A full 25 SEK refund on the original one-time test gift changed the stored attempt to `refunded`. Stripe reported HTTP 204 for the signed renewal, cancellation, and refund deliveries.

Sign in locally with a staging-authorized Google account and list Functions for this project before provisioning or deploying. Always pass the explicit project ID because the repository's default Firebase project is production. [Firebase CLI reference](https://firebase.google.com/docs/cli)

```sh
npm exec --yes --package=firebase-tools@15.37.0 -- firebase login --project koino-staging
npm exec --yes --package=firebase-tools@15.37.0 -- firebase functions:list --project koino-staging
```

Copy the restricted key and endpoint signing secret directly into the corresponding Secret Manager secrets in the staging project. Verify names and enabled versions in the console or with `firebase functions:secrets:get NAME --project koino-staging`. Perform all value entry in the secure prompt or console field. [Firebase secret parameters](https://firebase.google.com/docs/functions/config-env#secret-parameters)

### Deployment procedure

1. In `koino-staging`, use the keyless `koino-giving-runtime@koino-staging.iam.gserviceaccount.com` with `roles/firebaseauth.viewer` and `roles/firebasedatabase.admin` on the staging project. Bind `roles/secretmanager.secretAccessor` directly to each of the two Giving secrets. The runtime uses an RTDB auth override for the server-owned `/givingSandbox` path. Verify a normal staging account cannot directly access it.
2. In the approved Stripe Sandbox, scope the restricted key to the account check, Customers, Checkout Sessions, Billing Portal sessions, Subscriptions, Invoices and Invoice Payments, Charges, and PaymentIntents. The monthly amount route requires **Subscriptions Write**. Store the key as `GIVING_STRIPE_RESTRICTED_KEY` in staging Secret Manager. Bind the sandbox snapshot destination signing secret as `GIVING_STRIPE_WEBHOOK_SECRET`. Match the destination API version to the one pinned by the Stripe SDK. Keep both values out of shell variables, command arguments, logs, and Expo configuration.
3. Set these nonsecret values in the approved deploy shell. The predeploy step copies them into the generated staging Functions configuration.

   | Setting | Expected value |
   | --- | --- |
   | `GIVING_STAGING_ORIGIN` | `https://europe-west1-koino-staging.cloudfunctions.net/giving` |
   | `GIVING_STRIPE_SANDBOX_ACCOUNT` | Account ID confirmed against the approved KOINO sandbox |
   | `GIVING_STRIPE_MONTHLY_PRODUCT` | Active **KOINO Monthly Giving / Månadsgåva** product in that sandbox (`prod_Vgofays7mjy0jb`) |
   | `GIVING_RECIPIENT_NAME` | `KOINO` for provisional staging display |

4. Read the currently deployed staging Realtime Database rules before applying the overlay. Compare them semantically with the generated rules and reconcile any differences outside `/givingSandbox` before publishing. Then apply the staging rules and deploy just the Giving codebase. The database predeploy hook builds the rules from source. The Giving predeploy hook rejects other Firebase projects, conflicting endpoints, and Stripe credentials supplied through the shell. [Realtime Database rules REST API](https://firebase.google.com/docs/database/rest/app-management)

   ```sh
   firebase deploy --project koino-staging --config firebase.staging.deploy.json --only database
   firebase deploy --project koino-staging --config firebase.giving-staging.deploy.json --only functions:koino-giving-staging
   ```

5. Enable sandbox Billing Portal invoice history, payment-method updates, and cancellation. Compare the deployed function URL to the pinned base and verify signed webhook delivery in the sandbox. The app uses `/api/donations/checkout`, `/verify`, `/status`, and `/portal` under the same donations path. The HTTPS return bridge relays to the existing `koino-dev` scheme.
6. Start approved Dev Metro with `EXPO_PUBLIC_KOINO_GIVING_ENABLED=true npm run ios:dev -- --metro-only`. Verify the staging account, hosted Checkout, return and resumed payment verification, sandbox renewal and cancellation, refunded or failed payments, and Portal return. Use the installed Dev app and Fast Refresh for JavaScript changes. If a native change requires a build, use the verified Dev-only launcher in the README.

The Portal handles payment details, invoice history, and cancellation. For custom amounts, `/api/donations/monthly-amount` requires an authenticated donor, a current subscription version from `/status`, and explicit confirmation. It updates the existing eligible SEK subscription item using an inline price for the configured active monthly product, keeps the billing date, and disables prorations so the new amount applies at the next renewal. Sandbox testing found that Stripe rejects an inline price update against the inactive product it previously generated for Checkout. A monthly change can move that existing subscription item onto the configured product in place. The runtime key needs no separate Products or Prices write permission. Reuse the original request ID if the result is uncertain. Reopen the confirmation if Stripe state changed. [Stripe Customer Portal configuration](https://docs.stripe.com/customer-management/configure-portal) · [Stripe subscription update API](https://docs.stripe.com/api/subscriptions/update)

Subscribe the sandbox event destination to `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, and `charge.refunded`.

Production launch requires a separately reviewed promotion plan, a verified legal recipient, and decisions on Apple and Google fundraising eligibility.

## Staging access boundary

- `roles/firebaseauth.viewer` is the narrow predefined Firebase Auth role that supplies the user lookup for revoked-token checks. It also permits reading staging Auth configuration and user records.
- `roles/firebasedatabase.admin` is the predefined Realtime Database role that supports the runtime's writes. The IAM grant remains project-wide and includes access to list, create, and update staging database instances. Database Viewer omits update access. [Firebase product-level roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product)
- The function pins the staging database URL and uses `databaseAuthVariableOverride` with a reserved UID and claim. Its database reference starts at `/givingSandbox/donors`. The staging rules exclude this UID from every other read and write grant. These controls constrain the configured SDK. The underlying database administrator credential retains its broader IAM authority outside that configuration. [Limited-privilege Admin SDK](https://firebase.google.com/docs/database/admin/start#authenticate-with-limited-privileges)
- The runtime has no user-managed service account keys. Its Secret Accessor role is bound separately on the two Giving secrets.

The live staging probe used the same SDK override with an already-authorized operator credential. A fresh Giving donor read succeeded. Fresh E2EE, group and profile reads were denied. A conditional write to a fresh profile path was denied, and an unrelated UID could not read Giving. This verifies the rules applied to the scoped SDK.

## iPhone acceptance

Connect and unlock the paired iPhone, confirm the existing Dev bundle is `com.akhansson.koino.dev`, and start the verified staging-only Metro command above after the endpoint passes authenticated and unsigned-webhook probes. Open the Metro URL from the Dev Client.

1. Open Giving from Identity & Support and check all six screens against Branding Guide v2. Verify Montserrat headings, Inter body text, warm canvas, deep navy type, white cards, and the guide's accent colors.
2. Complete one test SEK gift and one monthly gift in hosted Checkout with sandbox test payment details. Verify the return to KOINO Dev, confirmed thanks, and account-specific history. Test a declined payment and interrupted return using distinct attempts.
3. On the active monthly gift, review a new custom amount and the verified renewal date. Confirm the change and verify the existing subscription reflects the new amount without an immediate invoice or a second subscription. Check cancellation and return through Billing Portal.
4. Use authenticated staging fixtures to verify same-attempt retry, second-account denial, and duplicate-monthly prevention. Check webhook delivery and replay, then use a sandbox test clock for renewal and a sandbox refund for history reconciliation. Record API, simulator, and physical iPhone results independently.

## Indeterminate Checkout requests

The app keeps its original attempt ID when a response is lost. The service reuses that Stripe idempotency key and can recover an existing session from its customer and attempt metadata. It retains the reservation if the provider outcome remains unknown and the key may expire.

An authorized staging operator can review the approved sandbox's Stripe API request logs and Checkout sessions for the reserved attempt and mapped customer. Match the customer, environment, attempt, and subscription metadata before reconciling the staging record. If Stripe proves no session or subscription was created, clear only the matching reservation in a transaction. If the outcome is still unclear, retain the reservation.
