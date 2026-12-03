import { useReducedMotion } from "@/ui/use-reduced-motion";
import { InAppBrowserProvider } from "@/ui/in-app-browser";
import { KoinoTabHeader } from "@/ui/tab-header";
import { colors } from "@/ui/theme";
import { useTheme } from "@/ui/theme-provider";
import { Stack } from "expo-router";
import { Platform } from "react-native";

export const unstable_settings = { initialRouteName: "index" };
export default function CommunityLayout() {
  const reducedMotion = useReducedMotion();
  // The palette is mutable; subscribe so Stack's scene background follows the
  // active scheme instead of keeping the cream colour it first rendered with.
  useTheme();
  return (
    <InAppBrowserProvider>
      <Stack
        screenOptions={{
          animation: reducedMotion ? "none" : "default",
          header: () => <KoinoTabHeader />,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          contentStyle: { backgroundColor: colors.cream },
          gestureEnabled: Platform.OS === "ios",
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="rooms" />
        <Stack.Screen name="members" />
        <Stack.Screen name="prayer" options={{ headerShown: false }} />
        <Stack.Screen name="checkins" options={{ headerShown: false }} />
        <Stack.Screen name="prayerMomentDetail" />
      </Stack>
    </InAppBrowserProvider>
  );
}
