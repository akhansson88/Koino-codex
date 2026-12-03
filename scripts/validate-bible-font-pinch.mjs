import assert from "node:assert/strict";
import { createRequire } from "node:module";
import React from "react";
import { act, create } from "react-test-renderer";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const test = globalThis.__fontPinchTest = { callbacks: {} };
const mocks = {
  "react-native": `export const Text = "Text", View = "View";`,
  "react-native-gesture-handler": `
    const test = globalThis.__fontPinchTest;
    export const Gesture = { Pinch: () => {
      const gesture = {
        enabled() { return gesture; },
        onStart(callback) { test.callbacks.start = callback; return gesture; },
        onUpdate(callback) { test.callbacks.update = callback; return gesture; },
        onFinalize(callback) { test.callbacks.finalize = callback; return gesture; },
      };
      return gesture;
    } };
  `,
  "react-native-reanimated": `
    import { useRef } from "react";
    export function useSharedValue(initial) {
      const ref = useRef();
      if (!ref.current) ref.current = { value: initial };
      return ref.current;
    }
    export const FadeIn = { duration: () => ({}) };
    export const FadeOut = { duration: () => ({}) };
    export default { View: "AnimatedView" };
  `,
  "react-native-worklets": `export const scheduleOnRN = (callback, ...args) => callback(...args);`,
  "@/ui/app-language": `export const useAppTranslation = () => ({ t: key => key });`,
};

const result = await build({
  entryPoints: ["features/bible-reader/font-pinch.tsx"],
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  write: false,
  plugins: [{
    name: "font-pinch-boundaries",
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path }) => {
        if (path in mocks) return { path, namespace: "mock" };
        if (path === "react" || path.startsWith("react/")) return { path: require.resolve(path), external: true };
      });
      builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: mocks[path], loader: "jsx", resolveDir: process.cwd() }));
    },
  }],
});
const module = { exports: {} };
new Function("require", "module", "exports", result.outputFiles[0].text)(require, module, module.exports);
const { useFontPinch, FontSizeBadge } = module.exports;

const palette = {
  accent: "#A64B21", background: "#FAF6F0", buttonText: "#FFFDF9", danger: "#B3261E", dim: "rgba(0,0,0,0.3)",
  input: "#FFFFFF", line: "#E7DCCE", muted: "#6A5A4C", peach: "#F3E3D5", shadow: "#1D1611", sheet: "#FFFDF9",
  surface: "#FFFFFF", text: "#1D1611",
};
const sizes = [];
function Harness() {
  const pinch = useFontPinch({ enabled: true, fontSize: 22, onFontSizeChange: size => sizes.push(size) });
  return React.createElement(FontSizeBadge, { palette, size: pinch.previewSize, visible: pinch.indicatorVisible });
}

let renderer;
try {
  await act(async () => { renderer = create(React.createElement(Harness)); });
  assert.equal(renderer.toJSON(), null, "the size readout is hidden before a pinch");

  await act(async () => { test.callbacks.start(); });
  assert.equal(test.callbacks.update instanceof Function, true, "the pinch is wired to the update step");
  assert.ok(renderer.root.findAllByType("Text").some(node => node.children.join("") === "22"), "the readout starts at the current size");

  await act(async () => { test.callbacks.update({ scale: 1.25 }); });
  assert.deepEqual(sizes, [28], "spreading two fingers grows the text to the next step");
  assert.ok(renderer.root.findAllByType("Text").some(node => node.children.join("") === "28"), "the readout follows the new size");

  await act(async () => { test.callbacks.update({ scale: 1.3 }); });
  assert.deepEqual(sizes, [28], "moving inside the same step does not re-apply the size");

  await act(async () => { test.callbacks.update({ scale: 0.5 }); });
  assert.deepEqual(sizes, [28, 16], "pinching in shrinks the text to the smallest size");

  await act(async () => { test.callbacks.finalize(); });
  assert.ok(renderer.root.findAllByType("Text").length > 0, "the readout lingers after the fingers lift");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1000)); });
  assert.equal(renderer.toJSON(), null, "the readout disappears after the linger");
} finally {
  if (renderer) await act(async () => { renderer.unmount(); });
  delete globalThis.__fontPinchTest;
}
console.log("Bible font pinch validation passed: step changes, clamping, indicator updates and auto-hide.");
