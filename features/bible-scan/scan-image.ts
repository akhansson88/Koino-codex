import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import { bibleScanSource } from "./bible-source";
import { loadCustomBookAliases } from "./book-alias-store";
import { bibleScanNativeModule } from "./native";
import { locatePage, segmentsForReference } from "./page-locator";
import { clamp } from "./text";
import type { ScanResult } from "./types";

const MAX_EDGE = 2200;
/** Small quote cards need more pixels before OCR can read decorative type. */
const MIN_EDGE = 1600;

export type ScannedPage = {
  photoUri: string;
  originalUri: string;
  deleteOriginal: boolean;
  width: number;
  height: number;
  result: ScanResult;
};

function cleanBox(box: { x?: number; y?: number; width?: number; height?: number } | undefined) {
  const x = clamp(Number(box?.x) || 0);
  const y = clamp(Number(box?.y) || 0);
  const width = clamp(Number(box?.width) || 0, 0, 1 - x);
  const height = clamp(Number(box?.height) || 0, 0, 1 - y);
  return { x, y, width, height };
}

/**
 * Downsizes the photo, reads it on-device and locates the printed reference.
 * The photo never leaves the phone.
 */
export async function scanBiblePage(
  uri: string,
  width: number,
  height: number,
  options: { deleteOriginal?: boolean } = {},
): Promise<ScannedPage> {
  const native = bibleScanNativeModule();
  if (!native) throw new Error("bible-scan-unavailable");

  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const longest = Math.max(safeWidth, safeHeight);
  const scale = longest > MAX_EDGE ? MAX_EDGE / longest : longest < MIN_EDGE ? Math.min(3, MIN_EDGE / longest) : 1;
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [{
      resize: {
        width: Math.max(1, Math.round(safeWidth * scale)),
        height: Math.max(1, Math.round(safeHeight * scale)),
      },
    }],
    { compress: 0.88, format: ImageManipulator.SaveFormat.JPEG },
  );

  const ocr = await native.scanPage(resized.uri, resized.width, resized.height, ["sv-SE", "en-US"]);
  const lines = (ocr.lines ?? [])
    .map((line) => ({ text: typeof line.text === "string" ? line.text : "", box: cleanBox(line.box), confidence: clamp(Number(line.confidence) || 0) }))
    .filter((line) => line.text.trim().length > 0 && line.box.width > 0 && line.box.height > 0);

  const customAliases = await loadCustomBookAliases();
  const result = await locatePage(
    { width: resized.width, height: resized.height, lines },
    bibleScanSource,
    { customAliases },
  );

  return {
    photoUri: resized.uri,
    originalUri: uri,
    deleteOriginal: options.deleteOriginal ?? false,
    width: resized.width,
    height: resized.height,
    result,
  };
}

export async function resegmentScannedPage(
  page: ScannedPage,
  book: string,
  chapter: number,
  translation: string,
): Promise<ScanResult> {
  const { candidate, segments } = await segmentsForReference(
    page.result.page,
    bibleScanSource,
    book,
    chapter,
    translation,
  );
  return {
    ...page.result,
    status: "ready",
    header: undefined,
    candidate,
    segments,
    unknownHeader: undefined,
  };
}

export async function disposeScannedPage(page: ScannedPage | undefined) {
  if (!page) return;
  if (page.photoUri && page.photoUri !== page.originalUri) {
    await FileSystem.deleteAsync(page.photoUri, { idempotent: true }).catch(() => undefined);
  }
  if (page.deleteOriginal && page.originalUri) {
    await FileSystem.deleteAsync(page.originalUri, { idempotent: true }).catch(() => undefined);
  }
}
