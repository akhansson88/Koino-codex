import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import { Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { fontSizeForPinch } from "@/features/bible-reader/pinch-size";
import { type ReaderPalette } from "@/features/bible-reader/types";
import { useAppTranslation } from "@/ui/app-language";

/**
 * Two-finger pinch over the reading surface changes the reader text size.
 * The HUD states the size while the gesture runs and lingers briefly after.
 */
export function FontPinchArea({
  children,
  enabled,
  fontSize,
  onFontSizeChange,
  palette,
}: PropsWithChildren<{
  enabled: boolean;
  fontSize: number;
  onFontSizeChange: (fontSize: number) => void;
  palette: ReaderPalette;
}>) {
  const { t } = useAppTranslation();
  const [indicatorVisible, setIndicatorVisible] = useState(false);
  const [previewSize, setPreviewSize] = useState(fontSize);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startSize = useSharedValue(fontSize);
  const lastSize = useSharedValue(fontSize);

  const showIndicator = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = undefined;
    }
    setPreviewSize(fontSizeRef.current);
    setIndicatorVisible(true);
  }, []);

  const applySize = useCallback((next: number) => {
    setPreviewSize(next);
    onFontSizeChange(next);
  }, [onFontSizeChange]);

  const hideIndicator = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      hideTimer.current = undefined;
      setIndicatorVisible(false);
    }, 900);
  }, []);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const pinch = useMemo(() => Gesture.Pinch()
    .enabled(enabled)
    .onStart(() => {
      startSize.value = fontSizeRef.current;
      lastSize.value = fontSizeRef.current;
      scheduleOnRN(showIndicator);
    })
    .onUpdate((event) => {
      const next = fontSizeForPinch(startSize.value, event.scale);
      if (next === lastSize.value) return;
      lastSize.value = next;
      scheduleOnRN(applySize, next);
    })
    .onFinalize(() => {
      scheduleOnRN(hideIndicator);
    }), [applySize, enabled, hideIndicator, lastSize, showIndicator, startSize]);

  return (
    <GestureDetector gesture={pinch}>
      <View style={{ flex: 1 }}>
        {children}
        {indicatorVisible ? (
          <Animated.View
            accessibilityLabel={`${t("bible.settings.textSize")} ${previewSize}`}
            accessibilityLiveRegion="polite"
            accessible
            entering={FadeIn.duration(120)}
            exiting={FadeOut.duration(200)}
            pointerEvents="none"
            style={{
              alignItems: "center",
              alignSelf: "center",
              backgroundColor: palette.surface,
              borderColor: palette.line,
              borderRadius: 18,
              borderWidth: 1,
              flexDirection: "row",
              gap: 10,
              paddingHorizontal: 18,
              paddingVertical: 12,
              position: "absolute",
              top: "38%",
              shadowColor: palette.shadow,
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.16,
              shadowRadius: 18,
            }}
          >
            <Text style={{ color: palette.muted, fontFamily: "Inter_500Medium", fontSize: 20 }}>Aa</Text>
            <Text style={{ color: palette.text, fontSize: 26, fontVariant: ["tabular-nums"], fontWeight: "800", minWidth: 34, textAlign: "center" }}>
              {previewSize}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </GestureDetector>
  );
}
