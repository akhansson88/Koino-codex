import { requireOptionalNativeModule } from "expo-modules-core";

export type NativeOcrLine = {
  text: string;
  box: { x: number; y: number; width: number; height: number };
  confidence?: number;
};

export type NativeOcrModule = {
  scanPage(
    uri: string,
    width: number,
    height: number,
    languages: string[],
  ): Promise<{ lines: NativeOcrLine[] }>;
};

let cached: NativeOcrModule | null | undefined;

/**
 * The feature ships in a new binary. A JavaScript update can still reach an
 * older install, so the native module is probed before anything is imported.
 */
export function bibleScanNativeModule(): NativeOcrModule | null {
  if (cached !== undefined) return cached;
  try {
    cached = requireOptionalNativeModule<NativeOcrModule>("BiblePageOcr") ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

export function bibleScanAvailable() {
  return Boolean(bibleScanNativeModule());
}
