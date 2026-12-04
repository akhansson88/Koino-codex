console.info("[preload] mod features/bible-reader/font-pinch.tsx");
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { fontSizeForPinch } from "@/features/bible-reader/pinch-size";
import { type ReaderPalette } from "@/features/bible-reader/types";
import { useAppTranslation } from "@/ui/app-language";

type FontPinchOptions = {
  enabled: boolean;
  fontSize: number;
  onFontSizeChange: (fontSize: number) => void;
};

/**
 * Two-finger pinch over the reading surface changes the reader text size.
 * The gesture is composed with the page's native scroll, so a pinch zooms the
 * text instead of scrolling or turning the chapter.
 */
export function useFontPinch({ enabled, fontSize, onFontSizeChange }: FontPinchOptions) {
  const [indicatorVisible, setIndicatorVisible] = useState(false);
  const [previewSize, setPreviewSize] = useState(fontSize);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const currentSize = useSharedValue(fontSize);
  currentSize.value = fontSize;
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

  const gesture = useMemo(() => Gesture.Pinch()
    .enabled(enabled)
    .onStart(() => {
      startSize.value = currentSize.value;
      lastSize.value = currentSize.value;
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

  return { gesture, indicatorVisible, previewSize };
}

/** The floating size readout shown while and just after a pinch. */
export function FontSizeBadge({ palette, size, visible }: {
  palette: ReaderPalette;
  size: number;
  visible: boolean;
}) {
  const { t } = useAppTranslation();
  if (!visible) return null;
  return (
    <Animated.View
      accessibilityLabel={`${t("bible.settings.textSize")} ${size}`}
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
        {size}
      </Text>
    </Animated.View>
  );
}
