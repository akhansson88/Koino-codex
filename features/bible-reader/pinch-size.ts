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

/** How much more the fingers must spread for each text-size step. */
export const pinchFontStepRatio = 1.2;

/** The size a pinch lands on, given the size the gesture started from. */
export function fontSizeForPinch(baseFontSize: number, scale: number) {
  "worklet";
  if (!Number.isFinite(scale) || scale <= 0) return normalizeFontSize(baseFontSize);
  // A gentle per-step ratio keeps a small pinch from skipping sizes, and makes
  // the size change feel deliberate rather than jumping with every finger twitch.
  const steps = Math.trunc(Math.log(scale) / Math.log(pinchFontStepRatio));
  return normalizeFontSize(normalizeFontSize(baseFontSize) + steps * fontSizeStep);
}
