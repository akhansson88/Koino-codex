import { Redirect } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { VerifyEmailScreen } from "@/features/verify-email-screen";
import { OnboardingJourney } from "@/features/onboarding-journey";
import { OnboardingGuide } from "@/features/onboarding-guide";
import { useKoinoActions, useKoinoFields } from "@/state/koino-store";
import { AppScreen, BodyText, PrimaryButton } from "@/ui/app-components";
import { AmbientBackground } from "@/ui/ambient-background";
import { useAppTranslation } from "@/ui/app-language";
import { useOnboardingProgress } from "@/ui/onboarding-progress";
import { colors } from "@/ui/theme";

export default function Index() {
  const state = useKoinoFields(["authReady", "currentUserId", "isSignedIn", "signOutIncomplete", "emailVerified"]);
  const onboarding = useOnboardingProgress();
  const { t } = useAppTranslation();

  if (state.authReady && state.signOutIncomplete) return <SignOutRecovery />;

  if (!state.authReady || (onboarding.pending && onboarding.userId !== state.currentUserId)) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.cream }}>
        <AmbientBackground />
        <ActivityIndicator accessibilityLabel={t("onboarding.loading")} color={colors.ink} />
      </View>
    );
  }

  if (state.isSignedIn) {
    if (!state.emailVerified) return <VerifyEmailScreen />;
    if (onboarding.pending) {
      return onboarding.journey
        ? <OnboardingGuide key={state.currentUserId} userId={state.currentUserId as string} journey={onboarding.journey} />
        : <OnboardingJourney key={state.currentUserId} userId={state.currentUserId as string} />;
    }
  }

  // The Bible is the app's front door for readers with and without an account.
  return <Redirect href="/(tabs)/bible" />;
}

function SignOutRecovery() {
  const { dispatch } = useKoinoActions();
  const { t } = useAppTranslation();
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    setRetrying(true);
    try {
      await dispatch({ type: "signOut" });
    } catch {
      // Keep recovery available until Firebase confirms the session was removed.
    } finally {
      setRetrying(false);
    }
  }

  return (
    <AppScreen>
      <BodyText accessibilityRole="alert">{t("identity.account.logoutIncomplete")}</BodyText>
      <PrimaryButton disabled={retrying} onPress={retry}>
        {t(retrying ? "identity.account.loggingOut" : "identity.account.retryLogout")}
      </PrimaryButton>
    </AppScreen>
  );
}
