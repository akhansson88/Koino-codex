// Pure text-size maths, shared by the reading settings stepper and the
// two-finger pinch on the Bible page.

export const minFontSize = 16;

export const maxFontSize = 28;

export const fontSizeStep = 2;

export function normalizeFontSize(value: unknown) {
  "worklet";
  const numericValue = typeof value === "number" && Number.isFinite(value) ? value : 18;
  const clamped = Math.min(maxFontSize, Math.max(minFontSize, numericValue));
  return minFontSize + Math.round((clamped - minFontSize) / fontSizeStep) * fontSizeStep;
}

/** The size a pinch lands on, given the size the gesture started from. */
export function fontSizeForPinch(baseFontSize: number, scale: number) {
  "worklet";
  if (!Number.isFinite(scale) || scale <= 0) return normalizeFontSize(baseFontSize);
  return normalizeFontSize(baseFontSize * scale);
}
