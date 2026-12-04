import { AudioPlaybackProvider } from "@/features/audio/playback-provider";
import { BibleAudioProvider } from "@/features/bible-audio/provider";
import { EventReminderRuntime } from "@/features/events/reminder-runtime";
import { FastingReminderRuntime } from "@/features/fasting/reminder-runtime";
import { useReducedMotion } from "@/ui/use-reduced-motion";
import "@/features/startup-performance";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { Cardo_400Regular } from "@expo-google-fonts/cardo/400Regular";
import { CrimsonPro_400Regular } from "@expo-google-fonts/crimson-pro/400Regular";
import { EBGaramond_400Regular } from "@expo-google-fonts/eb-garamond/400Regular";
import { Gelasio_400Regular } from "@expo-google-fonts/gelasio/400Regular";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { LibreBaskerville_400Regular } from "@expo-google-fonts/libre-baskerville/400Regular";
import { Literata_400Regular } from "@expo-google-fonts/literata/400Regular";
import { Lora_400Regular } from "@expo-google-fonts/lora/400Regular";
import { Merriweather_400Regular } from "@expo-google-fonts/merriweather/400Regular";
import { Montserrat_300Light } from "@expo-google-fonts/montserrat/300Light";
import { Montserrat_400Regular } from "@expo-google-fonts/montserrat/400Regular";
import { Montserrat_500Medium } from "@expo-google-fonts/montserrat/500Medium";
import { Montserrat_600SemiBold } from "@expo-google-fonts/montserrat/600SemiBold";
import { SourceSerif4_400Regular } from "@expo-google-fonts/source-serif-4/400Regular";
import { Spectral_400Regular } from "@expo-google-fonts/spectral/400Regular";
import { useFonts } from "expo-font";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Platform } from "react-native";
import { useEffect, useState } from "react";

import { KoinoProvider, useKoinoFields } from "@/state/koino-store";
import { SocialProvider } from "@/state/social-store";
import { auth } from "@/state/store/firebase";
import { takePendingJoinCode } from "@/state/pending-join";
import { BibleDatabaseProvider } from "@/features/bible-database-provider";
import { AppLanguageProvider } from "@/ui/app-language";
import { NotificationRuntime } from "@/ui/notification-runtime";
import { PresenceRuntime } from "@/ui/presence-runtime";
import { colors } from "@/ui/theme";
import { ThemeProvider, useTheme } from "@/ui/theme-provider";
import { EncryptionBoundary } from "@/ui/encryption";
import { useOnboardingProgress } from "@/ui/onboarding-progress";

const enableNativeBackGesture = Platform.OS === "ios";

export default function RootLayout() {  useFonts({
    Cardo_400Regular,
    CrimsonPro_400Regular,
    EBGaramond_400Regular,
    Gelasio_400Regular,
    Inter_400Regular,
    Inter_500Medium,
    LibreBaskerville_400Regular,
    Literata_400Regular,
    Lora_400Regular,
    Merriweather_400Regular,
    Montserrat_300Light,
    Montserrat_400Regular,
    Montserrat_500Medium,
    Montserrat_600SemiBold,
    SourceSerif4_400Regular,
    Spectral_400Regular,
  });

  return (
    <GestureHandlerRootView style={{ flex: 1 }}><ThemeProvider><AppLanguageProvider>
      <EncryptionBoundary><KoinoProvider>
        <SocialProvider>
        <BibleDatabaseProvider>
          <BibleAudioProvider>
            <AudioPlaybackProvider><RootNavigator /></AudioPlaybackProvider>
          </BibleAudioProvider>
        </BibleDatabaseProvider>
        </SocialProvider>
      </KoinoProvider></EncryptionBoundary>
    </AppLanguageProvider></ThemeProvider></GestureHandlerRootView>
  );
}

function RootNavigator() {
  const reducedMotion = useReducedMotion();
  const onboarding = useOnboardingProgress();
  const { scheme } = useTheme();
  const { authReady, currentUserId, isSignedIn } = useKoinoFields(["authReady", "currentUserId", "isSignedIn"]);
  // The encryption boundary has resolved Firebase before mounting this stack.
  const userId = isSignedIn ? (authReady ? currentUserId : auth.currentUser?.uid) : undefined;
  const [routeUserId, setRouteUserId] = useState(userId);
  const pruningPreviousSession = Boolean(routeUserId && routeUserId !== userId);
  const onboardingActive = isSignedIn && onboarding.pending;
  useEffect(() => { setRouteUserId(userId); }, [userId]);

  return (
    <>
      {!onboardingActive && isSignedIn ? <NotificationRuntime /> : null}
      {!onboardingActive && isSignedIn ? <PresenceRuntime /> : null}
      {!onboardingActive ? <EventReminderRuntime /> : null}
      {!onboardingActive ? <FastingReminderRuntime /> : null}
      <PendingJoinRuntime />
      <StatusBar style={scheme === "dark" ? "light" : "dark"} backgroundColor={colors.background} />
      <Stack
        // Leave only index for one commit so every previous route is removed,
        // including on a direct account replacement. Index redirects after pruning.
        screenLayout={pruningPreviousSession ? () => <></> : undefined}
        screenOptions={{
          animation: pruningPreviousSession || reducedMotion ? "none" : "default",
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.ink,
          headerShadowVisible: false,
          headerTitleStyle: { color: colors.ink, fontWeight: "700" },
          contentStyle: { backgroundColor: colors.background },
          gestureEnabled: enableNativeBackGesture,
        }}
      >
        <Stack.Screen name="index" options={{ gestureEnabled: false, headerShown: false }} />
        <Stack.Screen name="join" options={{ headerShown: false }} />
        <Stack.Screen name="welcome" options={{ gestureEnabled: false, headerShown: false, presentation: "modal" }} />
        <Stack.Protected guard={!pruningPreviousSession}>
          <Stack.Screen name="reset-password" options={{ gestureEnabled: false, headerShown: false }} />
          <Stack.Screen name="native-search-check" />
          <Stack.Screen name="native-encryption-check" />
          <Stack.Screen name="_sitemap" />
          <Stack.Screen name="+not-found" />
          {/* Private reading lives on the device and works without an account. */}
          <Stack.Screen name="bible-plans" options={{ headerShown: false }} />
          <Stack.Screen name="scan-bible-page" options={{ gestureEnabled: false, headerShown: false, presentation: "fullScreenModal" }} />
          <Stack.Screen name="bookmarks" options={{ headerShown: false }} />
          <Stack.Screen name="fasting" options={{ headerShown: false }} />
          <Stack.Screen name="me/history" options={{ headerShown: false }} />
          <Stack.Screen name="me/[id]" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={!onboardingActive && !pruningPreviousSession}>
          <Stack.Screen name="(tabs)" options={{ gestureEnabled: false, headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={Boolean(userId) && !pruningPreviousSession && !onboarding.pending}>
          <Stack.Screen
            name="identity"
            options={{
              animation: "none",
              contentStyle: { backgroundColor: "transparent" },
              gestureEnabled: false,
              headerShown: false,
              presentation: "transparentModal",
            }}
          />
          <Stack.Screen name="room-details" options={{ headerShown: false }} />
          <Stack.Screen name="group-invite" options={{ headerShown: false }} />
          <Stack.Screen name="join-scan" options={{ headerShown: false }} />
          <Stack.Screen name="delete-account" options={{ headerShown: false, gestureEnabled: false }} />
          <Stack.Screen name="events" options={{ headerShown: false }} />
          <Stack.Screen name="event-details" options={{ headerShown: false }} />
          <Stack.Screen name="community-statistics" options={{ headerShown: false }} />
          <Stack.Screen name="creator" options={{ headerShown: false }} />
          <Stack.Screen name="group-fasting" options={{ headerShown: false }} />
          <Stack.Screen name="donation-amount" options={{ headerShown: false }} />
          <Stack.Screen name="donation-confirm" options={{ headerShown: false }} />
          <Stack.Screen name="donation-thank-you" options={{ headerShown: false }} />
          <Stack.Screen name="home/[groupId]/prayer" options={{ headerBackButtonMenuEnabled: false, headerShown: false }} />
          <Stack.Screen name="community/[groupId]/prayers/[prayerRequestId]" options={{ headerBackButtonMenuEnabled: false, headerShown: false }} />
          <Stack.Screen name="feed/[targetType]/[id]" options={{ headerBackButtonMenuEnabled: false, headerShown: false }} />
          <Stack.Screen name="notifications" options={{ headerShown: false }} />
          <Stack.Screen name="notification-settings" options={{ headerShown: false }} />
          <Stack.Screen name="members" options={{ headerShown: false }} />
          <Stack.Screen name="friends-settings" options={{ headerShown: true }} />
          <Stack.Screen name="dm/[threadId]" options={{ headerShown: true }} />
          <Stack.Screen name="person/[uid]" options={{ headerShown: true }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/**
 * A join deep link that arrived while signed out or mid-onboarding is resumed
 * here once the account can actually resolve the code.
 */
function PendingJoinRuntime() {
  const router = useRouter();
  const onboarding = useOnboardingProgress();
  const { currentUserId, isSignedIn } = useKoinoFields(["currentUserId", "isSignedIn"]);

  useEffect(() => {
    if (!isSignedIn || !currentUserId || onboarding.pending) return;
    const code = takePendingJoinCode();
    if (!code) return;
    router.push(`/join?code=${encodeURIComponent(code)}` as never);
  }, [currentUserId, isSignedIn, onboarding.pending, router]);

  return null;
}

