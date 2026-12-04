import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const bundled = await build({ entryPoints: ["features/bible-search/retrieval.ts"], bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent" });
const { semanticQueryText } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

test("Swedish phrases keep their meaning when the corpus is English", () => {
  assert.equal(semanticQueryText("Guds frid"), "peace of god");
  assert.equal(semanticQueryText("Guds frid som övergår allt förstånd"), "peace of god which surpasses all understanding");
  assert.equal(semanticQueryText("guds kärlek"), "love of god");
  assert.equal(semanticQueryText("nåd och frid"), "grace and peace");
});

test("short concepts and unknown phrases keep their original wording", () => {
  assert.equal(semanticQueryText("nåd"), "nåd");
  assert.equal(semanticQueryText("hopplöshet"), "hopplöshet");
  assert.equal(semanticQueryText("osjälvisk generositet"), "osjälvisk generositet");
  assert.equal(semanticQueryText("grace"), "grace");
});
