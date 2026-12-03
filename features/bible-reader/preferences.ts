import { initialBibleHistory, readBibleHistory } from "@/features/bible-history";
import { isBibleVersionId, normalizeBiblePosition } from "@/features/bible-kjv";
import { defaultBibleVersionId } from "@/features/bible-preferences";
import type { TranslationFunction } from "@/ui/localization";
import {
  type BibleReaderFontId,
  type BibleReaderThemeId,
  type BibleReaderPreferences,
} from "@/features/bible-reader/types";

/**
 * Reading faces bundled with the app. Every family is a real text face chosen
 * for long-form scripture reading, not a system fallback, so the same page
 * looks the same on Android and iOS.
 */
export const readerFonts = [
  { id: "literata", label: "Literata", family: "Literata_400Regular" },
  { id: "merriweather", label: "Merriweather", family: "Merriweather_400Regular" },
  { id: "lora", label: "Lora", family: "Lora_400Regular" },
  { id: "sourceserif", label: "Source Serif", family: "SourceSerif4_400Regular" },
  { id: "crimsonpro", label: "Crimson Pro", family: "CrimsonPro_400Regular" },
  { id: "ebgaramond", label: "EB Garamond", family: "EBGaramond_400Regular" },
  { id: "spectral", label: "Spectral", family: "Spectral_400Regular" },
  { id: "librebaskerville", label: "Libre Baskerville", family: "LibreBaskerville_400Regular" },
  { id: "cardo", label: "Cardo", family: "Cardo_400Regular" },
  { id: "gelasio", label: "Gelasio", family: "Gelasio_400Regular" },
] as const;

export const defaultPosition = normalizeBiblePosition({ book: "Philippians", chapter: 4, verse: 4 });

export const defaultFontId: BibleReaderFontId = "literata";

export const defaultFontSize = 18;

const defaultReaderTheme: BibleReaderThemeId = "light";

export const defaultShowVerseNumbers = true;

export const defaultFlowingParagraphText = false;

export const minFontSize = 16;

export const maxFontSize = 28;

export const fontSizeStep = 2;

function isReaderFontId(value: unknown): value is BibleReaderFontId {
  return typeof value === "string" && readerFonts.some((font) => font.id === value);
}

export function normalizeFontSize(value: unknown) {
  const numericValue = typeof value === "number" && Number.isFinite(value) ? value : defaultFontSize;
  const clamped = Math.min(maxFontSize, Math.max(minFontSize, numericValue));
  return minFontSize + Math.round((clamped - minFontSize) / fontSizeStep) * fontSizeStep;
}

export function parsePreferences(value: string | null): BibleReaderPreferences {
  if (!value) {
    return {
      bibleVersionId: defaultBibleVersionId,
      compareEnabled: false,
      compareRatio: 0.5,
      compareSync: true,
      fontId: defaultFontId,
      fontSize: defaultFontSize,
      position: defaultPosition,
      history: initialBibleHistory(defaultPosition),
      readerTheme: defaultReaderTheme,
      showVerseNumbers: defaultShowVerseNumbers,
      flowingParagraphText: defaultFlowingParagraphText,
    };
  }

  try {
    const parsed = JSON.parse(value) as Partial<BibleReaderPreferences> | null;
    const bibleVersionId = isBibleVersionId(parsed?.bibleVersionId) ? parsed.bibleVersionId : defaultBibleVersionId;
    const position = normalizeBiblePosition(parsed?.position, bibleVersionId);
    const history = readBibleHistory(parsed?.history, position, bibleVersionId);
    const compareRatio = typeof parsed?.compareRatio === "number" && Number.isFinite(parsed.compareRatio)
      ? Math.min(0.65, Math.max(0.35, parsed.compareRatio))
      : 0.5;
    const compareSecondaryVersionId = isBibleVersionId(parsed?.compareSecondaryVersionId) && parsed.compareSecondaryVersionId !== bibleVersionId
      ? parsed.compareSecondaryVersionId
      : undefined;
    return {
      appTheme: "light",
      bibleVersionId,
      compareEnabled: parsed?.compareEnabled === true && Boolean(compareSecondaryVersionId),
      compareRatio,
      ...(compareSecondaryVersionId ? { compareSecondaryVersionId } : {}),
      compareSync: typeof parsed?.compareSync === "boolean" ? parsed.compareSync : true,
      fontId: isReaderFontId(parsed?.fontId) ? parsed.fontId : defaultFontId,
      fontSize: normalizeFontSize(parsed?.fontSize),
      position: history.entries[history.index],
      history,
      readerTheme: defaultReaderTheme,
      showVerseNumbers: true,
      flowingParagraphText: typeof parsed?.flowingParagraphText === "boolean" ? parsed.flowingParagraphText : defaultFlowingParagraphText,
    };
  } catch {
    return {
      bibleVersionId: defaultBibleVersionId,
      compareEnabled: false,
      compareRatio: 0.5,
      compareSync: true,
      fontId: defaultFontId,
      fontSize: defaultFontSize,
      position: defaultPosition,
      history: initialBibleHistory(defaultPosition),
      readerTheme: defaultReaderTheme,
      showVerseNumbers: defaultShowVerseNumbers,
      flowingParagraphText: defaultFlowingParagraphText,
    };
  }
}

export function fontFamilyFor(fontId: BibleReaderFontId) {
  return readerFonts.find((font) => font.id === fontId)?.family ?? readerFonts[0].family;
}

export function readerFontLabel(fontId: BibleReaderFontId, _t?: TranslationFunction) {
  return readerFonts.find((font) => font.id === fontId)?.label ?? readerFonts[0].label;
}
