console.info("[preload] mod features/bible-reader/reading-settings.tsx");
import { AppSheet, SheetScrollView, type AppSheetHandle } from "@/ui/app-sheet";
import { Feather } from "@expo/vector-icons";
import { useCallback, useRef } from "react";
import { Pressable, ScrollView, Text, TextStyle, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTranslation } from "@/ui/app-language";
import { useTheme } from "@/ui/theme-provider";
import { type BibleReaderFontId, type ReaderPalette } from "@/features/bible-reader/types";
import {
  BibleSheetTop,
  bibleSheetHorizontalPadding,
  bibleSheetHeaderMinHeight,
} from "@/features/bible-reader/sheet-primitives";
import { ReaderCircleButton } from "@/features/bible-reader/header";
import {
  readerFonts,
  fontFamilyFor,
  readerFontLabel,
  minFontSize,
  fontSizeStep,
  maxFontSize,
} from "@/features/bible-reader/preferences";

export function ReadingSettingsSheet({
  fontId,
  fontSize,
  flowingParagraphText,
  onChangeFlowingParagraphText,
  onChangeFont,
  onClose: notifyClose,
  onFontSizeChange,
  palette,
  visible,
}: {
  fontId: BibleReaderFontId;
  fontSize: number;
  flowingParagraphText: boolean;
  onChangeFlowingParagraphText: (value: boolean) => void;
  onChangeFont: (fontId: BibleReaderFontId) => void;
  onClose: () => void;
  onFontSizeChange: (delta: number) => void;
  palette: ReaderPalette;
  visible: boolean;
}) {
  const sheetRef = useRef<AppSheetHandle>(null);
  const onClose = useCallback(() => sheetRef.current?.dismiss(), []);
  const insets = useSafeAreaInsets();
  const { t } = useAppTranslation();
  const { preference, setPreference } = useTheme();
  const { height } = useWindowDimensions();
  // Keep the reader visible above the sheet: less than half the screen.
  const sheetHeight = Math.min(380, Math.max(320, height * 0.46));
  const themeOptions = [
    { mode: "system", icon: "circle", label: t("settings.appearance.option.system") },
    { mode: "light", icon: "sun", label: t("settings.appearance.option.light") },
    { mode: "dark", icon: "moon", label: t("settings.appearance.option.dark") },
  ] as const;

  return (
    <AppSheet
      backdropOpacity={0.1}
      backgroundColor={palette.sheet}
      foregroundColor={palette.text}
      height={sheetHeight}
      onClose={notifyClose}
      ref={sheetRef}
      visible={visible}
    >
      <View style={{ flex: 1 }}>
        <BibleSheetTop bordered palette={palette}>
          <View style={{ alignItems: "center", flexDirection: "row", gap: 12, minHeight: bibleSheetHeaderMinHeight }}>
            <Text style={{ color: palette.text, flex: 1, fontSize: 18, fontWeight: "900" }}>{t("bible.settings.title")}</Text>
            <ReaderCircleButton accessibilityLabel={t("bible.settings.close")} icon="x" onPress={onClose} palette={palette} />
          </View>
        </BibleSheetTop>

        <SheetScrollView
          contentContainerStyle={{ gap: 14, paddingBottom: Math.max(insets.bottom, 20), paddingHorizontal: bibleSheetHorizontalPadding, paddingTop: 14 }}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
        >
          <View
            style={{
              backgroundColor: palette.input,
              borderColor: palette.line,
              borderRadius: 999,
              borderWidth: 1,
              flexDirection: "row",
              padding: 3,
            }}
          >
            {themeOptions.map((option) => {
              const selected = preference === option.mode;
              return (
                <Pressable
                  accessibilityLabel={option.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={option.mode}
                  onPress={() => setPreference(option.mode)}
                  style={{
                    alignItems: "center",
                    backgroundColor: selected ? palette.peach : "transparent",
                    borderRadius: 999,
                    flex: 1,
                    flexDirection: "row",
                    gap: 6,
                    height: 34,
                    justifyContent: "center",
                    paddingHorizontal: 6,
                  }}
                >
                  <Feather color={selected ? palette.accent : palette.muted} name={option.icon} size={13} />
                  <Text numberOfLines={1} style={{ color: selected ? palette.accent : palette.muted, fontSize: 12.5, fontWeight: "800" }}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ alignItems: "center", flexDirection: "row", gap: 12, justifyContent: "space-between", minHeight: 42 }}>
            <Text style={{ color: palette.text, flex: 1, fontSize: 14, fontWeight: "800" }}>{t("bible.settings.textSize")}</Text>
            <View
              style={{
                alignItems: "center",
                backgroundColor: palette.input,
                borderColor: palette.line,
                borderRadius: 999,
                borderWidth: 1,
                flexDirection: "row",
                gap: 10,
                padding: 4,
              }}
            >
              <SettingsStepperButton disabled={fontSize <= minFontSize} icon="minus" label={t("bible.settings.decreaseTextSize")} onPress={() => onFontSizeChange(-fontSizeStep)} palette={palette} />
              <Text style={{ color: palette.text, fontSize: 15, fontVariant: ["tabular-nums"], fontWeight: "900", minWidth: 28, textAlign: "center" }}>
                {fontSize}
              </Text>
              <SettingsStepperButton disabled={fontSize >= maxFontSize} icon="plus" label={t("bible.settings.increaseTextSize")} onPress={() => onFontSizeChange(fontSizeStep)} palette={palette} />
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Text style={{ color: palette.text, fontSize: 14, fontWeight: "800" }}>{t("bible.settings.fontFamily")}</Text>
            <ScrollView
              bounces={false}
              contentContainerStyle={{ gap: 8, paddingHorizontal: bibleSheetHorizontalPadding }}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginHorizontal: -bibleSheetHorizontalPadding }}
            >
              {readerFonts.map((font) => (
                <FontChip
                  fontFamily={fontFamilyFor(font.id)}
                  key={font.id}
                  label={readerFontLabel(font.id, t)}
                  onPress={() => onChangeFont(font.id)}
                  palette={palette}
                  selected={font.id === fontId}
                />
              ))}
            </ScrollView>
          </View>

          <SettingsToggle label={t("bible.settings.flowingParagraphText")} onChange={onChangeFlowingParagraphText} palette={palette} value={flowingParagraphText} />
        </SheetScrollView>
      </View>
    </AppSheet>
  );
}

function FontChip({
  fontFamily,
  label,
  onPress,
  palette,
  selected,
}: {
  fontFamily?: TextStyle["fontFamily"];
  label: string;
  onPress: () => void;
  palette: ReaderPalette;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        alignItems: "center",
        backgroundColor: selected ? palette.peach : palette.input,
        borderColor: selected ? palette.accent : palette.line,
        borderRadius: 999,
        borderWidth: 1,
        height: 38,
        justifyContent: "center",
        paddingHorizontal: 14,
      }}
    >
      <Text style={{ color: selected ? palette.accent : palette.text, fontFamily, fontSize: 14, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

function SettingsToggle({
  label,
  onChange,
  palette,
  value,
}: {
  label: string;
  onChange: (value: boolean) => void;
  palette: ReaderPalette;
  value: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={{
        alignItems: "center",
        backgroundColor: palette.input,
        borderColor: palette.line,
        borderRadius: 14,
        borderWidth: 1,
        flexDirection: "row",
        minHeight: 48,
        paddingHorizontal: 14,
      }}
    >
      <Text style={{ color: palette.text, flex: 1, fontSize: 14, fontWeight: "700" }}>{label}</Text>
      <View
        style={{
          alignItems: value ? "flex-end" : "flex-start",
          backgroundColor: value ? palette.accent : palette.line,
          borderRadius: 999,
          height: 28,
          justifyContent: "center",
          paddingHorizontal: 3,
          width: 48,
        }}
      >
        <View style={{ backgroundColor: palette.sheet, borderRadius: 999, height: 22, width: 22 }} />
      </View>
    </Pressable>
  );
}

function SettingsStepperButton({
  disabled,
  icon,
  label,
  onPress,
  palette,
}: {
  disabled?: boolean;
  icon: "minus" | "plus";
  label: string;
  onPress: () => void;
  palette: ReaderPalette;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={{
        alignItems: "center",
        backgroundColor: disabled ? palette.line : palette.sheet,
        borderColor: palette.line,
        borderRadius: 999,
        borderWidth: 1,
        height: 32,
        justifyContent: "center",
        opacity: disabled ? 0.62 : 1,
        width: 32,
      }}
    >
      <Feather color={disabled ? palette.muted : palette.accent} name={icon} size={15} />
    </Pressable>
  );
}
