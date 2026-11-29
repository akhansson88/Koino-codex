import { memo } from "react";
import { StyleSheet, View } from "react-native";

import { colors } from "@/ui/theme";
import { useThemeScheme } from "@/ui/theme-provider";

/**
 * 2.0 uses a flat paper canvas instead of moving gradient orbs. The component
 * stays as the single app-wide backdrop so future surface treatments (grain,
 * a faint top rule) have one place to live.
 *
 * The palette is mutated in place, so the memo must also subscribe to the
 * scheme; otherwise the canvas keeps the colours it first rendered with and
 * stays light after a switch to dark (and the other way around).
 */
export const AmbientBackground = memo(function AmbientBackground({ active = true }: { active?: boolean }) {
  void active;
  const scheme = useThemeScheme();
  return <View key={scheme} pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]} />;
});
