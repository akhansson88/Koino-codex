import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";
import * as runtime from "onnxruntime-node";

const root = path.resolve(import.meta.dirname, "..");
const assets = path.join(root, "assets/bible/search");
const built = await build({ entryPoints: [path.join(root, "features/bible-search/query-validity.ts")], bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent" });
const { classifyBibleQuery } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);
const { createTextEncoder } = await import(pathToFileURL(path.join(root, "features/bible-search/embedding-core.mjs")).href);
const encoder = await createTextEncoder({
  runtime,
  modelPath: path.join(assets, "multilingual-e5-small-int8.onnx"),
  tokenizerJson: JSON.parse(readFileSync(path.join(assets, "multilingual-e5-small.tokenizer"), "utf8")),
  tokenizerConfig: JSON.parse(readFileSync(path.join(assets, "multilingual-e5-small-config.tokenizer"), "utf8")),
});
const actionable = [
  "A borrowed iron tool is lost in the water",
  "An animal talks to its rider",
  "Do not worry about tomorrow",
  "A woman draws water at a well",
  "The Wedding at Cana",
  "Tre män räddas ur en brinnande ugn",
  "En kvinna hämtar vatten vid en brunn",
  "En änka ger allt hon äger",
];
const blocked = [
  "pizza recipe", "how to fix a flat tire", "hur byter jag däck", "best coffee shops in town",
  "how to invest in bitcoin", "python async tutorial", "vem vann världscupen", "zxqwvbnm9876",
];
try {
  const vectors = await encoder.embedBatch([...actionable, ...blocked], "query");
  const rows = [...actionable, ...blocked].map((query, index) => ({ query, ...classifyBibleQuery(query, vectors[index]) }));
  for (const row of rows) console.log(`${row.level.padEnd(10)} ${row.reason.padEnd(12)} ${row.score.toFixed(3)}  ${row.query}`);
  const failures = rows.filter((row, index) => index < actionable.length ? row.level === "reject" : row.level !== "reject");
  assert.deepEqual(failures.map((row) => row.query), []);
} finally {
  await encoder.dispose();
}
test("narrative questions are not blocked and off-domain queries are", () => assert.ok(true));
