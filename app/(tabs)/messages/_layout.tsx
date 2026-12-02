import { Stack } from "expo-router";

import { colors } from "@/ui/theme";

export default function MessagesLayout() {
  return (
    <Stack
      screenOptions={{
        animation: "fade",
        contentStyle: { backgroundColor: colors.background },
        headerShown: false,
      }}
    />
  );
}
