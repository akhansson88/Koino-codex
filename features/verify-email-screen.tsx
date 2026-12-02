import { useEffect, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";

import { useKoinoActions, useKoinoFields } from "@/state/koino-store";
import { social, SocialError, socialErrorKey } from "@/state/social";
import { getSignupDraft, getSignupPending } from "@/state/signup-draft";
import { PrimaryButton, SecondaryButton, TextInputField } from "@/ui/app-components";
import { FieldLabel } from "@/ui/shadcn";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, typography } from "@/ui/theme";
import { OnboardingPage } from "@/features/onboarding-screen";

type Mode = "checking" | "pending" | "setup";

/**
 * The pending signup shell has no KOINO profile, community or search entry.
 * This screen is the only place an unverified account can reach.
 */
export function VerifyEmailScreen() {
  const { t } = useAppTranslation();
  const { dispatch } = useKoinoActions();
  const { authEmail } = useKoinoFields(["authEmail"]);
  const draft = getSignupDraft();
  const [mode, setMode] = useState<Mode>("checking");
  const [fullName, setFullName] = useState(draft?.fullName ?? "");
  const [nickname, setNickname] = useState(draft?.nickname ?? "");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState<"resend" | "check" | "setup">();
  const [error, setError] = useState<TranslationKey>();
  const checking = useRef(false);
  const modeRef = useRef<Mode>("checking");
  useEffect(() => { modeRef.current = mode; }, [mode]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function check(showError = true) {
    if (checking.current) return;
    checking.current = true;
    setBusy("check");
    setError(undefined);
    try {
      let verified = false;
      await dispatch({ type: "refreshEmailVerification", report: (value) => { verified = value; } });
      if (verified) {
        await social.completeSignup().catch(() => undefined);
      } else if (showError) {
        setError("signup.verify.notYet");
      }
    } catch {
      if (showError) setError("signup.verify.error");
    } finally {
      checking.current = false;
      setBusy(undefined);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      await getSignupPending()?.catch(() => undefined);
      const status = await social.signupStatus().catch(() => undefined);
      if (!active) return;
      if (status?.pending) {
        setMode("pending");
        return;
      }
      if (status?.completed) {
        setMode("pending");
        void check(false);
        return;
      }
      setMode("setup");
    })();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && modeRef.current === "pending") void check(false);
    });
    return () => {
      active = false;
      subscription.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function resend() {
    setBusy("resend");
    setError(undefined);
    try {
      await dispatch({ type: "sendEmailVerification" });
      setCooldown(60);
    } catch (problem) {
      setError(socialErrorKey(problem, "signup.verify.error"));
    } finally {
      setBusy(undefined);
    }
  }

  async function finishSetup() {
    setBusy("setup");
    setError(undefined);
    setSuggestions([]);
    try {
      await social.beginSignup({ fullName, nickname, ...(draft?.language ? { language: draft.language } : {}) });
      setMode("pending");
      setCooldown(60);
    } catch (problem) {
      if (problem instanceof SocialError && problem.code === "NICKNAME_TAKEN") {
        setError("signup.nicknameTaken");
        setSuggestions(problem.suggestions);
      } else if (problem instanceof SocialError && problem.code === "NICKNAME_INVALID") {
        setError("friends.privacy.handleInvalid");
      } else {
        setError(socialErrorKey(problem, "signup.verify.error"));
      }
    } finally {
      setBusy(undefined);
    }
  }

  if (mode === "checking") {
    return (
      <OnboardingPage center>
        <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>{t("onboarding.loading")}</Text>
      </OnboardingPage>
    );
  }

  if (mode === "setup") {
    return (
      <OnboardingPage center>
        <View style={{ alignItems: "center", gap: 10 }}>
          <Text accessibilityRole="header" style={[typography.display, { color: colors.ink, textAlign: "center" }]}>
            {t("onboarding.account.signUpTitle")}
          </Text>
          <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>{t("signup.nicknameHint")}</Text>
        </View>
        <View style={{ gap: 6 }}>
          <FieldLabel>{t("signup.fullName")}</FieldLabel>
          <TextInputField autoCapitalize="words" autoComplete="name" onChangeText={setFullName} value={fullName} />
        </View>
        <View style={{ gap: 6 }}>
          <FieldLabel>{t("signup.nickname")}</FieldLabel>
          <TextInputField
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(value) => setNickname(value.toLowerCase().replace(/[^a-z0-9._]/g, ""))}
            placeholder={t("signup.nicknamePlaceholder")}
            value={nickname}
          />
        </View>
        {suggestions.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {suggestions.map((suggestion) => (
              <SecondaryButton key={suggestion} onPress={() => { setNickname(suggestion); setSuggestions([]); setError(undefined); }}>
                @{suggestion}
              </SecondaryButton>
            ))}
          </View>
        ) : null}
        {error ? <Text accessibilityRole="alert" style={[typography.body, { color: colors.danger, textAlign: "center" }]}>{t(error)}</Text> : null}
        <PrimaryButton
          disabled={busy === "setup" || fullName.trim().split(/\s+/).length < 2 || nickname.trim().length < 3}
          onPress={() => void finishSetup()}
        >
          {t("onboarding.account.signUp")}
        </PrimaryButton>
      </OnboardingPage>
    );
  }

  return (
    <OnboardingPage center>
      <View style={{ alignItems: "center", gap: 10 }}>
        <Text accessibilityRole="header" style={[typography.display, { color: colors.ink, textAlign: "center" }]}>
          {t("signup.verify.title")}
        </Text>
        <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>
          {t("signup.verify.body", { email: authEmail ?? "" })}
        </Text>
      </View>
      <Text style={[typography.caption, { color: colors.muted, textAlign: "center" }]}>{t("signup.verify.expires")}</Text>
      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.body, { color: colors.danger, textAlign: "center" }]}>
          {t(error)}
        </Text>
      ) : null}
      <PrimaryButton disabled={Boolean(busy)} loading={busy === "check"} onPress={() => void check()}>
        {t(busy === "check" ? "signup.verify.checking" : "signup.verify.iveVerified")}
      </PrimaryButton>
      <SecondaryButton disabled={Boolean(busy) || cooldown > 0} onPress={() => void resend()}>
        {cooldown > 0 ? t("signup.verify.resendIn", { seconds: cooldown }) : t("signup.verify.resend")}
      </SecondaryButton>
      <SecondaryButton disabled={Boolean(busy)} icon="log-out" onPress={() => void dispatch({ type: "signOut" }).catch(() => undefined)}>
        {t("signup.verify.differentEmail")}
      </SecondaryButton>
    </OnboardingPage>
  );
}
