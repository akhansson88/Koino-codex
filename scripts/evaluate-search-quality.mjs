#!/usr/bin/env node
/**
 * Full-pipeline search quality report for KOINO.
 *
 * Runs the real app search (lexical + semantic + topic + reranker) on:
 *   - the fixed 40-pair development set, and
 *   - the locked 30-story narrative benchmark,
 * in both languages and both indexed translations, and reports recall, MRR and
 * empty-result rates. The narrative gold is projected through the audited verse
 * correspondence when the Swedish text is evaluated.
 *
 * Usage:
 *   node scripts/evaluate-search-quality.mjs [--output report.json] [--gate]
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import * as ort from "onnxruntime-node";
import { createTextEncoder } from "../features/bible-search/embedding-core.mjs";
import { normalizeSwedishForSearch } from "./hybrid-search/lexical.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = path.join(root, "assets/bible/search");
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
  if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1] && !all[index + 1].startsWith("--") ? all[index + 1] : true]);
  return pairs;
}, []));
const output = path.resolve(args.output ?? path.join(root, "scripts/hybrid-search/.cache/search-quality-report.json"));
const databasePath = path.resolve(args.database ?? path.join(assets, "koino-search-v1.db"));
const gate = args.gate === true;
const temporary = await mkdtemp(path.join(os.tmpdir(), "koino-quality-"));
let encoder, search, reader;

const negativeQueries = [
  "best pizza recipe", "how to fix a flat tire", "who won the world cup", "how to invest in bitcoin",
  "python async tutorial", "weather in stockholm tomorrow", "recept på glutenfri chokladkaka",
  "vem vann världscupen", "hur byter jag däck", "väder i stockholm imorgon",
];

function overlaps(result, ranges) {
  const verse = result.verse;
  return ranges.some(([book, chapter, first, last]) =>
    verse.book === book && verse.chapter === chapter &&
    verse.startVerse <= last && (verse.endVerse ?? verse.startVerse) >= first);
}

function summarise(rows) {
  const n = rows.length;
  const at = (k) => rows.filter((row) => row.firstHit && row.firstHit <= k).length / n;
  return {
    queries: n,
    recall1: +at(1).toFixed(4),
    recall5: +at(5).toFixed(4),
    recall10: +at(10).toFixed(4),
    recall20: +at(20).toFixed(4),
    mrr: +(rows.reduce((sum, row) => sum + (row.firstHit ? 1 / row.firstHit : 0), 0) / n).toFixed(4),
    empty: rows.filter((row) => row.count === 0).length,
    avgMs: Math.round(rows.reduce((sum, row) => sum + row.ms, 0) / n),
  };
}

try {
  const extension = process.env.SQLITE_VEC_PATH ?? path.join(root, "scripts/hybrid-search/.deps/sqlite_vec", process.platform === "win32" ? "vec0.dll" : process.platform === "darwin" ? "vec0.dylib" : "vec0.so");
  search = new DatabaseSync(databasePath, { readOnly: true, allowExtension: true });
  search.loadExtension(extension);
  reader = new DatabaseSync(path.join(root, "assets/bible/koino-bible-v7.db"), { readOnly: true });
  const books = new Map(reader.prepare("SELECT id,name FROM books").all().map(({ id, name }) => [id, name]));
  const sourceVerse = search.prepare("SELECT id FROM documents WHERE translation_id=1 AND kind='verse' AND book=? AND chapter=? AND start_verse>=? AND start_verse<=?");
  const correspondence = search.prepare("SELECT target_verse_id FROM verse_correspondence WHERE source_verse_id=?");
  const targetVerse = search.prepare("SELECT book,chapter,start_verse,end_verse FROM documents WHERE id=? AND kind='verse' AND translation_id=2");

  const outfile = path.join(temporary, "search.mjs");
  await build({
    bundle: true, format: "esm", platform: "node", outfile, logLevel: "silent",
    stdin: { contents: 'export * from "./features/bible-search.ts"; export * from "./features/bible-search/retrieval.ts"; export * from "./features/bible-search/query-validity.ts"; export {setBibleDatabaseForTesting} from "./features/bible-database.ts";', resolveDir: root },
    plugins: [{ name: "native-boundary", setup(builder) {
      builder.onResolve({ filter: /bible-search\/native-backend$/ }, () => ({ path: "koino-native-search-not-installed-in-node", external: true }));
    } }],
  });
  const api = await import(pathToFileURL(outfile).href);
  const adapt = (db) => ({ getAllAsync: async (sql, ...params) => db.prepare(sql).all(...params), getAllSync: (sql, ...params) => db.prepare(sql).all(...params), getFirstSync: (sql, ...params) => db.prepare(sql).get(...params) });
  api.setBibleDatabaseForTesting(adapt(reader));
  encoder = await createTextEncoder({
    runtime: ort,
    modelPath: path.join(assets, "multilingual-e5-small-int8.onnx"),
    tokenizerJson: JSON.parse(await readFile(path.join(assets, "multilingual-e5-small.tokenizer"), "utf8")),
    tokenizerConfig: JSON.parse(await readFile(path.join(assets, "multilingual-e5-small-config.tokenizer"), "utf8")),
  });
  const queryCache = new Map();
  const metadata = new Map(search.prepare("SELECT key,value FROM meta").all().map(({ key, value }) => [key, value]));
  const backend = api.createScriptureSearchBackend({
    connection: adapt(search),
    vectorType: metadata.get("vector_type"),
    semanticMinSimilarity: Number(metadata.get("semantic_min_similarity") ?? 0.72),
    semanticOnlyMinSimilarity: Number(metadata.get("semantic_only_min_similarity") ?? 0.80),
    semanticRelativeFloor: Number(metadata.get("semantic_relative_floor") ?? 0.78),
    semanticRelativeMargin: Number(metadata.get("semantic_relative_margin") ?? 0.05),
    stemSwedish: normalizeSwedishForSearch,
    classifyQuery: (query, vector, support) => api.classifyBibleQuery(query, vector, support),
    embedQuery: async (text) => {
      if (!queryCache.has(text)) queryCache.set(text, encoder.embed(text, "query"));
      return queryCache.get(text);
    },
  });
  api.setScriptureSearchBackendForTesting(backend);

  function projectGold(references) {
    const ranges = [];
    for (const [bookId, chapter, first, last] of references) {
      for (const { id } of sourceVerse.all(books.get(bookId), chapter, first, last)) {
        for (const { target_verse_id } of correspondence.all(id)) {
          const target = targetVerse.get(target_verse_id);
          if (target) ranges.push([target.book, target.chapter, target.start_verse, target.end_verse]);
        }
      }
    }
    const grouped = new Map();
    for (const [book, chapter, first, last] of ranges) {
      const key = `${book}|${chapter}`;
      const list = grouped.get(key) ?? [];
      list.push([first, last]);
      grouped.set(key, list);
    }
    const merged = [];
    for (const [key, list] of grouped) {
      const [book, chapter] = key.split("|");
      list.sort((a, b) => a[0] - b[0]);
      let [first, last] = list[0];
      for (const [f, l] of list.slice(1)) {
        if (f <= last + 1) last = Math.max(last, l);
        else { merged.push([book, Number(chapter), first, last]); [first, last] = [f, l]; }
      }
      merged.push([book, Number(chapter), first, last]);
    }
    return merged;
  }

  const devQueries = JSON.parse(await readFile(path.join(root, "scripts/hybrid-search/recall-queries.json"), "utf8"));
  const devGold = JSON.parse(await readFile(path.join(root, "scripts/hybrid-search/recall-gold.json"), "utf8"));
  const narrative = JSON.parse(await readFile(path.join(root, "scripts/finetune/narrative-paraphrase-benchmark.json"), "utf8"));

  const rows = { dev: [], narrative: [] };
  for (const versionId of ["kjv", "reformationsbibeln2026"]) {
    for (const language of ["en", "sv"]) {
      for (let index = 0; index < devQueries.length; index++) {
        const query = devQueries[index][language === "en" ? 0 : 1];
        const began = performance.now();
        const response = await api.searchScripture({ query, versionId, language, limit: 20 });
        const gold = devGold[index].map(([bookId, chapter, first, last]) => [books.get(bookId), chapter, first, last]);
        const first = response.results.findIndex((result) => overlaps(result, gold));
        rows.dev.push({ query, versionId, language, count: response.results.length, ms: performance.now() - began, firstHit: first >= 0 ? first + 1 : null });
      }
      for (const item of narrative.queries) {
        const gold = versionId === "kjv" ? item.references.map(([bookId, chapter, first, last]) => [books.get(bookId), chapter, first, last]) : projectGold(item.references);
        const began = performance.now();
        const response = await api.searchScripture({ query: item[language], versionId, language, limit: 20 });
        const first = response.results.findIndex((result) => overlaps(result, gold));
        rows.narrative.push({ story: item.story, query: item[language], versionId, language, count: response.results.length, ms: performance.now() - began, firstHit: first >= 0 ? first + 1 : null });
      }
    }
  }

  const negatives = [];
  for (const query of negativeQueries) {
    const response = await api.searchScripture({ query, versionId: "kjv", language: "en", limit: 20 });
    negatives.push({ query, results: response.results.length });
  }

  const summary = {};
  for (const [set, setRows] of Object.entries(rows)) {
    summary[set] = {};
    for (const versionId of ["kjv", "reformationsbibeln2026"]) {
      for (const language of ["en", "sv"]) {
        summary[set][`${versionId}:${language}`] = summarise(setRows.filter((row) => row.versionId === versionId && row.language === language));
      }
    }
  }
  const report = { generatedAt: new Date().toISOString(), database: path.relative(root, databasePath), summary, negatives, rows };
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ summary, negatives }, null, 2));

  if (gate) {
    const failures = [];
    for (const key of ["kjv:en", "kjv:sv", "reformationsbibeln2026:en", "reformationsbibeln2026:sv"]) {
      const dev = summary.dev[key];
      const narrativeResult = summary.narrative[key];
      if (dev.recall10 < 0.72) failures.push(`dev ${key} recall10 ${dev.recall10} < 0.72`);
      if (narrativeResult.recall10 < 0.60) failures.push(`narrative ${key} recall10 ${narrativeResult.recall10} < 0.60`);
      if (narrativeResult.empty / narrativeResult.queries > 0.15) failures.push(`narrative ${key} empty rate > 15%`);
    }
    if (negatives.some((row) => row.results > 0)) failures.push("off-domain query returned results");
    if (failures.length) {
      console.error(`Search quality gate failed:\n${failures.join("\n")}`);
      process.exitCode = 1;
    } else {
      console.error("Search quality gate passed.");
    }
  }
} finally {
  await encoder?.dispose();
  search?.close();
  reader?.close();
  await rm(temporary, { recursive: true, force: true });
}
