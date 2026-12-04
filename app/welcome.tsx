import { router } from "expo-router";
import { useEffect } from "react";

import { OnboardingScreen } from "@/features/onboarding-screen";
import { useKoinoFields } from "@/state/koino-store";

/**
 * Sign-in and account creation are optional: the app opens the Bible without an
 * account, and this page is opened from the member-only areas and the Me tab.
 */
export default function WelcomeRoute() {
  const { isSignedIn } = useKoinoFields(["isSignedIn"]);

  useEffect(() => {
    if (isSignedIn) router.replace("/" as never);
  }, [isSignedIn]);

  return <OnboardingScreen onContinue={() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/bible" as never);
  }} />;
}
