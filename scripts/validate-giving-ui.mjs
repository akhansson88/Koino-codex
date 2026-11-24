import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const dir = await mkdtemp(path.join(tmpdir(), "koino-giving-ui-"));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const initialStatus = {
  recipientName: "Verified recipient fixture", canStartMonthly: true, subscription: null,
  history: [], pendingAttempt: null, hasBillingPortal: false,
};
const fixture = globalThis.__givingUiFixture = {
  language: "en", dev: true, user: null, params: {}, state: "active", listeners: new Set(),
  stateFields: {}, navigation: [], browser: [], requests: [], status: initialStatus,
  stored: new Map(), attempt: null, verification: null,
};

const mocks = {
  "react-native": `
    const fixture = globalThis.__givingUiFixture;
    export const View = "View", Text = "Text", Pressable = "Pressable", ActivityIndicator = "ActivityIndicator";
    export const Platform = { OS: "ios", select: choices => choices.ios ?? choices.default };
    export const StyleSheet = { create: value => value };
    export const AppState = {
      get currentState() { return fixture.state; },
      addEventListener(_, listener) { fixture.listeners.add(listener); return { remove: () => fixture.listeners.delete(listener) }; },
    };
    export const Linking = { async openURL(url) { fixture.browser.push(url); } };
  `,
  "expo-router": `
    import React, { useEffect } from "react";
    const fixture = globalThis.__givingUiFixture;
    export const Stack = "Stack", Redirect = "Redirect";
    export const useFocusEffect = (callback) => useEffect(callback, [callback]);
    export const useLocalSearchParams = () => fixture.params;
    export const router = {
      canGoBack: () => true, back: () => fixture.navigation.push("back"),
      push: (href) => fixture.navigation.push(href), replace: (href) => fixture.navigation.push(href),
    };
  `,
  "@expo/vector-icons": 'export const Feather = "Feather";',
  "@/features/donation/illustrations": 'export const DonationEntryIllustration = "GivingIllustration", DonationThankYouHero = "ThankYouIllustration";',
  "@/ui/app-components": `
    export const AppScreen = "AppScreen", Card = "Card", IconButton = "IconButton";
    export const PrimaryButton = "PrimaryButton", SecondaryButton = "SecondaryButton", TextInputField = "TextInputField";
  `,
  "@/ui/shadcn": 'export const Separator = "Separator";',
  "@/ui/app-language": `
    import { translateMessage } from "@/ui/localization";
    export const useAppTranslation = () => {
      const language = globalThis.__givingUiFixture.language;
      return { language, t: (key, values) => translateMessage(language, key, values) };
    };
  `,
  "@/state/store/firebase": `
    export let developmentMode = true;
    export const refreshDevMode = () => { developmentMode = globalThis.__givingUiFixture.dev; };
    export const auth = { get currentUser() { return globalThis.__givingUiFixture.user; } };
  `,
  "@/state/koino-store": 'export const useKoinoFields = () => globalThis.__givingUiFixture.stateFields;',
  "@/state/encryption/local-storage": `
    const map = globalThis.__givingUiFixture.stored;
    export default { async getItem(key) { return map.get(key) ?? null; },async setItem(key,value) { map.set(key,value); },async removeItem(key) { map.delete(key); } };
  `,
  "react-native-libsodium": `
    import { randomBytes } from "node:crypto";
    export default { randombytes_buf: randomBytes, to_hex: bytes => Buffer.from(bytes).toString("hex") };
  `,
};

const originalFetch = globalThis.fetch;
const originalEnabled = process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED;
const testCheckoutUrl = "https://checkout.stripe.com/c/pay/cs_test_UIFixture";
const testPortalUrl = "https://billing.stripe.com/p/session/test_UIFixture";

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status });
}

function useUser(uid) {
  fixture.user = { uid, async getIdToken() { return `fixture-${uid}`; } };
  fixture.stateFields = { authReady: true, currentUserId: uid };
}

async function setAppState(state) {
  await act(async () => {
    fixture.state = state;
    fixture.listeners.forEach(listener => listener(state));
  });
}

function textContent(node) {
  if (typeof node === "string") return node;
  return node?.children?.map(textContent).join("") ?? "";
}

try {
  const entry = `
    export { default as GivingLayout } from "./app/giving/_layout";
    export { GivingFlowProvider } from "./features/giving/ui/flow-context";
    export { GivingIntroScreen, GivingAmountScreen, GivingConfirmScreen } from "./features/giving/ui/selection-screens";
    export { GivingPaymentScreen } from "./features/giving/ui/payment-screen";
    export { GivingHistoryScreen, GivingThanksScreen } from "./features/giving/ui/history-screens";
    export { refreshDevMode } from "@/state/store/firebase";
  `;
  const outfile = path.join(dir, "giving-ui.cjs");
  await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, outfile, jsx: "automatic", bundle: true, format: "cjs", platform: "node",
    plugins: [{ name: "native-test-boundaries", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => {
        if (mocks[args.path]) return { path: args.path, namespace: "mock" };
        if (args.path === "react" || args.path.startsWith("react/")) return { path: require.resolve(args.path), external: true };
      });
      builder.onLoad({ filter: /.*/, namespace: "mock" }, args => ({ contents: mocks[args.path], loader: "tsx", resolveDir: process.cwd() }));
    } }],
  });
  const { GivingLayout, GivingFlowProvider, GivingIntroScreen, GivingAmountScreen, GivingConfirmScreen, GivingPaymentScreen, GivingHistoryScreen, GivingThanksScreen, refreshDevMode } = require(outfile);
  const element = React.createElement;
  const wrapped = Screen => element(GivingFlowProvider, { key: fixture.user.uid, userId: fixture.user.uid }, element(Screen));
  const brandedScreens = new Set();
  let tree;
  const draw = async Screen => {
    await act(async () => {
      if (tree) tree.update(wrapped(Screen));
      else tree = create(wrapped(Screen));
    });
    const [frame] = tree.root.findAllByType("AppScreen");
    if (!frame) return;
    assert.equal(frame.props.solidBackgroundColor, "#FAF8F4");
    const text = frame.findAllByType("Text");
    const [title] = text.filter(node => node.props.accessibilityRole === "header");
    assert.equal(title.props.style.color, "#0B1220");
    assert.equal(title.props.style.fontFamily, "Montserrat_600SemiBold");
    assert.ok(text.some(node => [node.props.style].flat(Infinity).some(style => style?.fontFamily === "Inter_400Regular")));
    for (const card of frame.findAllByType("Card")) {
      const [surface] = card.props.style;
      assert.equal(surface.backgroundColor, "#FFFFFF");
      assert.equal(surface.borderColor, "#E9E4DC");
    }
    brandedScreens.add(Screen);
  };
  const findButton = (elementType, label) => tree.root.findAllByType(elementType).find(node => textContent(node) === label);
  const hasCopy = value => tree.root.findAllByType("Text").some(node => textContent(node) === value);

  globalThis.fetch = async (url, init) => {
    assert.match(url, /^https:\/\/europe-west1-koino-staging\.cloudfunctions\.net\/giving\/api\/donations\//);
    assert.equal(init.headers.Authorization, `Bearer fixture-${fixture.user.uid}`);
    const name = url.split("/").at(-1);
    const body = JSON.parse(init.body);
    fixture.requests.push({ name, body });
    if (name === "status") return json(fixture.status);
    if (name === "checkout") {
      assert.ok([...fixture.stored.values()].some(saved => JSON.parse(saved).attemptId === body.attemptId));
      const { amountSek, frequency, attemptId } = body;
      fixture.attempt = { amountSek, frequency, attemptId };
      return json({ attemptId, checkoutUrl: testCheckoutUrl });
    }
    if (name === "verify") {
      if (fixture.attempt?.attemptId !== body.attemptId) return json({ code: "not_found" }, 404);
      if (body.cancel) fixture.verification = "canceled";
      return json({ ...fixture.attempt, state: fixture.verification });
    }
    if (name === "portal") return json({ portalUrl: testPortalUrl });
    if (name === "monthly-amount") {
      if (fixture.failMonthlyResponse) {
        fixture.failMonthlyResponse = false;
        fixture.status = {
          ...fixture.status,
          subscription: { ...fixture.status.subscription, amountSek: body.amountSek, amountChangeVersion: "c".repeat(64) },
        };
        throw new TypeError("Confirmation response lost");
      }
      return json(fixture.status.subscription);
    }
    throw new Error("Unexpected endpoint");
  };

  useUser("alpha");
  fixture.dev = false;
  refreshDevMode();
  await act(async () => { tree = create(element(GivingLayout)); });
  assert.equal(tree.root.findByType("Redirect").props.href, "/me");
  await act(async () => { tree.unmount(); tree = undefined; });
  fixture.dev = true;
  refreshDevMode();

  delete process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED;
  await draw(GivingIntroScreen);
  assert.ok(hasCopy("Help KOINO grow"));
  assert.ok(findButton("PrimaryButton", "Choose a gift"));
  assert.ok(tree.root.findByType("GivingIllustration"));
  await draw(GivingAmountScreen);
  assert.equal(findButton("PrimaryButton", "Review gift").props.disabled, true);
  const choice = label => tree.root.findAllByType("Pressable").find(node => textContent(node) === label);
  assert.equal(choice("One-time gift").props.accessibilityState.checked, true);
  assert.equal(choice("Monthly gift").props.accessibilityState.checked, false);
  assert.deepEqual(tree.root.findAllByType("Pressable").slice(2).map(textContent), ["SEK 25", "SEK 50", "SEK 100", "SEK 200", "Custom amount"]);
  await act(async () => choice("Custom amount").props.onPress());
  await act(async () => tree.root.findByType("TextInputField").props.onChangeText("12.50"));
  assert.equal(findButton("PrimaryButton", "Review gift").props.disabled, true);
  await act(async () => tree.root.findByType("TextInputField").props.onChangeText("147"));
  assert.equal(findButton("PrimaryButton", "Review gift").props.disabled, false);
  await act(async () => choice("Monthly gift").props.onPress());
  assert.equal(choice("Monthly gift").props.accessibilityState.checked, true);

  fixture.language = "sv";
  await draw(GivingConfirmScreen);
  assert.equal(findButton("PrimaryButton", "Fortsätt till betalning").props.disabled, true);
  assert.ok(hasCopy("Månadsgåva"));
  assert.ok(hasCopy("147 kr"));
  assert.deepEqual(fixture.requests, []);

  process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED = "true";
  await draw(GivingAmountScreen);
  await draw(GivingConfirmScreen);
  assert.ok(hasCopy("Mottagare: Verified recipient fixture"));
  await act(async () => findButton("PrimaryButton", "Fortsätt till betalning").props.onPress());
  const paymentRoute = fixture.navigation.at(-1);
  assert.equal(paymentRoute.pathname, "/giving/payment");
  assert.deepEqual(Object.keys(paymentRoute.params), ["attemptId"]);
  assert.equal(fixture.stored.size, 1);
  fixture.params = paymentRoute.params;
  await draw(GivingPaymentScreen);
  await act(async () => findButton("PrimaryButton", "Öppna Stripe Checkout").props.onPress());
  assert.deepEqual(fixture.browser, [testCheckoutUrl]);
  assert.deepEqual(fixture.attempt, { amountSek: 147, frequency: "monthly", attemptId: fixture.params.attemptId });
  fixture.verification = "pending";
  fixture.params = { ...paymentRoute.params, return: "cancel" };
  await draw(GivingPaymentScreen);
  assert.deepEqual(fixture.requests.at(-1), { name: "verify", body: paymentRoute.params });
  assert.ok(findButton("SecondaryButton", "Avbryt det här försöket"));
  fixture.params = { ...paymentRoute.params, return: "success" };
  await draw(GivingPaymentScreen);
  assert.ok(hasCopy("Vi väntar på att Stripe ska bekräfta betalningen. Du kan kontrollera igen här eller återkomma senare."));
  assert.ok(!fixture.navigation.includes("/giving/thanks"));

  fixture.verification = "paid";
  await setAppState("background");
  await setAppState("active");
  assert.equal(fixture.navigation.at(-1), "/giving/thanks");
  assert.equal(fixture.stored.size, 0);
  await draw(GivingThanksScreen);
  assert.ok(hasCopy("Stripe har bekräftat din testbetalning på 147 kr."));

  fixture.language = "en";
  fixture.status = { ...initialStatus, canStartMonthly: false, hasBillingPortal: true,
    subscription: { status: "failed", amountSek: 147, nextPaymentAt: null, cancelAt: null },
    history: [{ id: "latest", status: "refunded", frequency: "monthly", amountSek: 147, refundedAmountSek: 25.50, date: "2026-11-23T10:00:00.000Z" }],
  };
  await draw(GivingHistoryScreen);
  assert.ok(hasCopy("The monthly payment needs attention"));
  assert.ok(hasCopy("Partially refunded: SEK 25.50 · 23 Nov 2026"));
  await act(async () => findButton("SecondaryButton", "Open Stripe Billing Portal").props.onPress());
  assert.deepEqual(fixture.browser, [testCheckoutUrl, testPortalUrl]);
  assert.equal(findButton("SecondaryButton", "Change monthly amount"), undefined);

  const renewal = "2026-12-23T10:00:00.000Z";
  const amountRequests = () => fixture.requests.filter(item => item.name === "monthly-amount");
  fixture.status = { ...fixture.status,
    subscription: { status: "active", amountSek: 147, nextPaymentAt: renewal, cancelAt: null, amountChangeVersion: "a".repeat(64) },
  };
  await setAppState("background");
  await setAppState("active");
  await act(async () => findButton("SecondaryButton", "Change monthly amount").props.onPress());
  await act(async () => tree.root.findByType("TextInputField").props.onChangeText("149.9"));
  assert.equal(findButton("PrimaryButton", "Review change").props.disabled, true);
  await act(async () => tree.root.findByType("TextInputField").props.onChangeText("155"));
  await act(async () => findButton("PrimaryButton", "Review change").props.onPress());
  assert.ok(hasCopy("Change from SEK 147 to SEK 155 per month."));
  assert.ok(hasCopy("No payment will be taken now. Your next monthly payment on 23 Dec 2026 will be SEK 155."));
  assert.equal(amountRequests().length, 0);

  fixture.status = { ...fixture.status, subscription: { ...fixture.status.subscription, amountChangeVersion: "b".repeat(64) } };
  await setAppState("background");
  await setAppState("active");
  assert.equal(findButton("PrimaryButton", "Confirm SEK 155 per month").props.disabled, true);
  assert.equal(amountRequests().length, 0);
  await act(async () => findButton("SecondaryButton", "Edit amount").props.onPress());
  await act(async () => findButton("PrimaryButton", "Review change").props.onPress());
  fixture.failMonthlyResponse = true;
  await act(async () => findButton("PrimaryButton", "Confirm SEK 155 per month").props.onPress());
  assert.deepEqual(amountRequests()[0].body, {
    requestId: amountRequests()[0].body.requestId,
    amountSek: 155, expectedVersion: "b".repeat(64), confirmed: true,
  });
  assert.match(amountRequests()[0].body.requestId, /^[a-f0-9-]{36}$/);
  assert.ok(hasCopy("We couldn’t verify the change. Retry to check the same request."));
  await setAppState("background");
  await setAppState("active");
  await act(async () => findButton("PrimaryButton", "Try again").props.onPress());
  assert.deepEqual(amountRequests()[1].body, amountRequests()[0].body);
  assert.ok(hasCopy("Monthly gift updated to SEK 155."));

  fixture.status = { ...fixture.status, subscription: { ...fixture.status.subscription, status: "canceled" } };
  await setAppState("background");
  await setAppState("active");
  assert.ok(hasCopy("Monthly gift canceled"));

  useUser("bravo");
  await draw(GivingThanksScreen);
  assert.equal(tree.root.findByType("Redirect").props.href, "/giving/history");
  fixture.status = initialStatus;
  await draw(GivingAmountScreen);
  await act(async () => choice("SEK 25").props.onPress());
  await draw(GivingConfirmScreen);
  await act(async () => findButton("PrimaryButton", "Continue to payment").props.onPress());
  fixture.params = fixture.navigation.at(-1).params;
  await draw(GivingPaymentScreen);
  await act(async () => findButton("SecondaryButton", "Cancel this attempt").props.onPress());
  assert.equal(fixture.navigation.at(-1), "/giving/amount");
  assert.equal(fixture.stored.size, 0);
  await draw(GivingAmountScreen);
  assert.equal(choice("SEK 25").props.accessibilityState.checked, true);

  await draw(GivingConfirmScreen);
  await act(async () => findButton("PrimaryButton", "Continue to payment").props.onPress());
  fixture.params = fixture.navigation.at(-1).params;
  await draw(GivingPaymentScreen);
  await act(async () => findButton("PrimaryButton", "Open Stripe Checkout").props.onPress());
  fixture.verification = "pending";
  fixture.params = { ...fixture.params, return: "cancel" };
  await draw(GivingPaymentScreen);
  await act(async () => findButton("SecondaryButton", "Cancel this attempt").props.onPress());
  assert.equal(fixture.requests.filter(item => item.name === "verify").at(-1).body.cancel, true);
  assert.ok(hasCopy("The payment was canceled. Your gift selection is still available."));
  assert.equal(fixture.stored.size, 0);
  assert.deepEqual(brandedScreens, new Set([
    GivingIntroScreen, GivingAmountScreen, GivingConfirmScreen, GivingPaymentScreen, GivingThanksScreen, GivingHistoryScreen,
  ]));
  await act(async () => { tree.unmount(); });
  console.log("Giving UI passed: Dev routing, bilingual screens, accessible choices, validation, draft preservation, staging payment recovery, verified confirmation, explicit cancellation, reviewed monthly changes and retries, billing and account isolation.");
} finally {
  globalThis.fetch = originalFetch;
  if (originalEnabled === undefined) delete process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED;
  else process.env.EXPO_PUBLIC_KOINO_GIVING_ENABLED = originalEnabled;
  await rm(dir, { recursive: true, force: true });
}
