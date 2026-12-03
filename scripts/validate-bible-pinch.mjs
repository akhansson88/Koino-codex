import assert from "node:assert/strict";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["features/bible-reader/pinch-size.ts"],
  bundle: true,
  format: "cjs",
  platform: "node",
  write: false,
});
const module = { exports: {} };
new Function("module", "exports", result.outputFiles[0].text)(module, module.exports);
const { fontSizeForPinch, normalizeFontSize } = module.exports;

assert.equal(normalizeFontSize(18), 18, "whole steps stay put");
assert.equal(normalizeFontSize(19.9), 20, "fractional sizes snap to the next step");
assert.equal(normalizeFontSize(10), 16, "the smallest size is 16");
assert.equal(normalizeFontSize(30), 28, "the largest size is 28");
assert.equal(normalizeFontSize("nonsense"), 18, "an invalid size falls back to 18");

assert.equal(fontSizeForPinch(18, 1), 18, "no scale keeps the current size");
assert.equal(fontSizeForPinch(22, 1.1), 22, "a small pinch does not skip a size");
assert.equal(fontSizeForPinch(22, 1.25), 24, "a 25% spread moves exactly one step");
assert.equal(fontSizeForPinch(22, 1.5), 26, "a 50% spread moves two steps");
assert.equal(fontSizeForPinch(18, 2), 24, "a wide spread still moves in gentle steps");
assert.equal(fontSizeForPinch(22, 0.8), 20, "pinching in moves down one step at a time");
assert.equal(fontSizeForPinch(18, 0.5), 16, "pinching in stops at the smallest size");
assert.equal(fontSizeForPinch(20, 0), 20, "a zero scale is ignored");
assert.equal(fontSizeForPinch(20, Number.NaN), 20, "an invalid scale is ignored");

console.log("Bible pinch text size validation passed: steps, limits, and invalid input.");
