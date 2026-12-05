import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

import { build } from "esbuild";

const projectRoot = path.resolve(import.meta.dirname, "..");
const generatedBibleData = path.join(projectRoot, "assets", "bible", "koino-bible-v7.db");

try {
  await access(generatedBibleData);
} catch {
  await import("./generate-bible-data.mjs");
}

const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "koino-bible-search-"));
const bundlePath = path.join(temporaryDirectory, "bible-search.mjs");
const nativeDatabase = new DatabaseSync(generatedBibleData, { readOnly: true });

try {
  assert.equal(nativeDatabase.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(nativeDatabase.prepare("PRAGMA user_version").get().user_version, 7);
  assert.deepEqual(
    nativeDatabase
      .prepare("SELECT translations.code, COUNT(*) AS count FROM verses JOIN translations ON translations.id = verses.translation_id GROUP BY translations.code ORDER BY translations.id")
      .all()
      .map(({ code, count }) => ({ code, count })),
    [
      { code: "kjv", count: 31102 },
      { code: "reformationsbibeln2026", count: 31170 },
      { code: "sfb15", count: 31153 },
      { code: "nkjv", count: 31102 },
      { code: "bibiliyayera", count: 31145 },
      { code: "louis-segond", count: 31102 },
    ],
  );
  assert.equal(nativeDatabase.prepare("SELECT COUNT(*) AS count FROM chapters").get().count, 7134);
  assert.equal(nativeDatabase.prepare("SELECT COUNT(*) AS count FROM chapters WHERE heading IS NOT NULL").get().count, 1162);
  assert.equal(nativeDatabase.prepare("SELECT COUNT(*) AS count FROM chapter_subtitles").get().count, 3804);
  assert.equal(nativeDatabase.prepare("SELECT COUNT(*) AS count FROM verse_footnotes").get().count, 3006);
  assert.equal(
    nativeDatabase
      .prepare("SELECT COUNT(*) AS count FROM verses JOIN translations ON translations.id = verses.translation_id JOIN books ON books.id = verses.book_id WHERE translations.code = ? AND books.name = ?")
      .get("reformationsbibeln2026", "Solomon's Song").count,
    117,
  );
  assert.equal(nativeDatabase.prepare("SELECT COUNT(*) AS count FROM cross_references").get().count, 344799);

  await build({
    bundle: true,
    format: "esm",
    logLevel: "silent",
    outfile: bundlePath,
    platform: "node",
    plugins: [{ name: "native-search-boundary", setup(builder) {
      builder.onResolve({ filter: /bible-search\/native-backend$/ }, () => ({ path: "koino-native-search-not-installed-in-node", external: true }));
    } }],
    stdin: {
      contents: `
        export * from "./features/bible-search.ts";
        export { bibleChapter, bibleCrossReferences } from "./features/bible-kjv.ts";
        export { bibleChapterHasCrossReference } from "./features/bible-database.ts";
        export { bibleTextSegments } from "./features/bible-footnotes.ts";
        export { setBibleDatabaseForTesting } from "./features/bible-database.ts";
        export { bibleVersionFor, bibleVersions } from "./features/bible-versions.ts";
        export { displayBibleBookName, displayBibleReference } from "./features/bible-book-names.ts";
      `,
      resolveDir: projectRoot,
      sourcefile: "bible-search-validation.ts",
    },
    tsconfig: path.join(projectRoot, "tsconfig.json"),
  });

  const {
    bibleChapter,
    bibleCrossReferences,
    biblePositionFromSearchQuery,
    bibleTextSegments,
    bibleVersionFor,
    displayBibleBookName,
    displayBibleReference,
    bibleChapterHasCrossReference,
    resolveBibleReference,
    searchScripture: runScriptureSearch,
    setBibleDatabaseForTesting,
  } = await import(`${pathToFileURL(bundlePath).href}?${Date.now()}`);
  const searchScripture = async (options) => (await runScriptureSearch(options)).results;

  setBibleDatabaseForTesting({
    getAllAsync: async (source, ...params) => nativeDatabase.prepare(source).all(...params),
    getAllSync: (source, ...params) => nativeDatabase.prepare(source).all(...params),
    getFirstSync: (source, ...params) => nativeDatabase.prepare(source).get(...params),
  });

  const genesisOne = bibleChapter("Genesis", 1, "reformationsbibeln2026");
  assert.equal(genesisOne.heading, "Skapelsen.");
  assert.deepEqual(genesisOne.subtitles, [{ beforeVerse: 1, text: "Gud skapar världen" }]);
  assert.deepEqual(genesisOne.verses[0].footnotes, [{ marker: "*", text: "Ordagrant: himlarna." }]);

  const kjvGenesisOne = bibleChapter("Genesis", 1, "kjv");
  assert.equal(kjvGenesisOne.heading, undefined);
  assert.deepEqual(kjvGenesisOne.subtitles, []);
  assert.ok(kjvGenesisOne.verses.every((verse) => verse.footnotes.length === 0));

  const simpleSegments = bibleTextSegments(genesisOne.verses[0].text, genesisOne.verses[0].footnotes);
  assert.equal(simpleSegments.find((segment) => segment.kind === "footnote")?.marker, "*");

  const repeatedFootnote = { marker: "*", text: "Repeated note" };
  const repeatedSegments = bibleTextSegments("word* and word*", [repeatedFootnote]).filter((segment) => segment.kind === "footnote");
  assert.equal(repeatedSegments.length, 2);
  assert.ok(repeatedSegments.every((segment) => segment.footnote === repeatedFootnote));

  const markerNotes = [
    { marker: "*", text: "First" },
    { marker: "**", text: "Second" },
    { marker: "***", text: "Third" },
  ];
  assert.deepEqual(
    bibleTextSegments("one* two** three***", markerNotes)
      .filter((segment) => segment.kind === "footnote")
      .map((segment) => [segment.marker, segment.footnote.text]),
    [["*", "First"], ["**", "Second"], ["***", "Third"]],
  );

  const mismatchedSegments = bibleTextSegments("word**", [{ marker: "*", text: "Only note" }]);
  assert.equal(mismatchedSegments.find((segment) => segment.kind === "footnote")?.footnote.text, "Only note");
  const appendedSegments = bibleTextSegments("No inline marker", [{ marker: "*", text: "Appended note" }]);
  assert.deepEqual(appendedSegments.at(-1), {
    appended: true,
    footnote: { marker: "*", text: "Appended note" },
    kind: "footnote",
    marker: "*",
  });

  function assertReference(query, language, expectedReference, versionId = "kjv") {
    const verse = resolveBibleReference(query, language, versionId);
    assert.ok(verse, `Expected ${query} to resolve in ${versionId}`);
    assert.equal(verse.reference, expectedReference);
    return verse;
  }

  [
    ["John 3:16", "John 3:16"],
    ["john 3:16", "John 3:16"],
    ["JOHN 3 : 16", "John 3:16"],
    ["Jn 3:16", "John 3:16"],
    ["Jn3:16", "John 3:16"],
    ["Joh3:16", "John 3:16"],
    ["1Joh3:16", "1 John 3:16"],
    ["Romans 8:28", "Romans 8:28"],
    ["Rom 8:28", "Romans 8:28"],
    ["1 Corinthians 13:4", "1 Corinthians 13:4"],
    ["1 Cor 13:4", "1 Corinthians 13:4"],
    ["Psalm 23:1", "Psalms 23:1"],
    ["Ps 23:1", "Psalms 23:1"],
  ].forEach(([query, expectedReference]) => assertReference(query, "en", expectedReference));

  [
    ["Johannes 3:16", "John 3:16"],
    ["Joh 3:16", "John 3:16"],
    ["Romarbrevet 8:28", "Romans 8:28"],
    ["Psaltaren 23:1", "Psalms 23:1"],
    ["Första Korinthierbrevet 13:4", "1 Corinthians 13:4"],
    ["1 Kor 13:4", "1 Corinthians 13:4"],
  ].forEach(([query, expectedReference]) => assertReference(query, "sv", expectedReference));

  assertReference("John 3:16-17", "en", "John 3:16-17");
  assertReference("Jn 3 : 16 - 17", "en", "John 3:16-17");

  ["John 999:1", "John 3:999", "John 3:17-16", "Fakebook 3:16", "Jn bananas", "3:16"].forEach((query) => {
    assert.equal(resolveBibleReference(query, "en", "kjv"), undefined, `${query} must not resolve as a reference`);
  });

  assert.deepEqual(biblePositionFromSearchQuery("Psalm 23", "en", "kjv"), { book: "Psalms", chapter: 23, verse: 1 });
  assert.deepEqual(biblePositionFromSearchQuery("Psaltaren 23", "sv", "kjv"), { book: "Psalms", chapter: 23, verse: 1 });
  assert.equal(biblePositionFromSearchQuery("Fakebook 3", "en", "kjv"), undefined);
  assert.equal((await searchScripture({ language: "en", query: "Joh3", versionId: "kjv" }))[0]?.verse.reference, "John 3:1-36");
  assert.equal(biblePositionFromSearchQuery("John 999", "en", "kjv"), undefined);
  assert.equal(displayBibleBookName("John", "en", "reformationsbibeln2026"), "Johannesevangeliet");
  assert.equal(displayBibleBookName("John", "en", "kjv"), "John");
  assert.equal(displayBibleReference("1 John 2:1", "en", "Reformationsbibeln 2026"), "Första Johannesbrevet 2:1");
  assert.equal(displayBibleReference("Genesis 50:26-Exodus 1:5", "en", "reformationsbibeln2026"), "Första Moseboken 50:26-Andra Moseboken 1:5");
  assert.equal(displayBibleReference("Johannesevangeliet 3:16", "en", "reformationsbibeln2026"), "Johannesevangeliet 3:16");
  assert.equal(biblePositionFromSearchQuery("Johannesevangeliet 3:16", "en", "reformationsbibeln2026")?.book, "John");
  assert.equal(biblePositionFromSearchQuery("Första Moseboken 2", "en", "reformationsbibeln2026")?.chapter, 2);
  assert.equal(displayBibleBookName("John", "sv"), "Johannesevangeliet");
  assert.equal(displayBibleReference("John 3:16", "sv"), "Johannesevangeliet 3:16");

  const swedishAliasWithKjv = assertReference("Johannes 3:16", "sv", "John 3:16", "kjv");
  assert.equal(swedishAliasWithKjv.translation, "KJV");

  const directResults = await searchScripture({ language: "en", query: "Rom 8:28", versionId: "kjv" });
  assert.equal(directResults.length, 1);
  assert.equal(directResults[0].matchType, "reference");
  assert.equal(directResults[0].verse.reference, "Romans 8:28");

  const phraseResults = await searchScripture({ language: "en", query: "for God so loved the world", versionId: "kjv" });
  assert.equal(phraseResults[0]?.matchType, "text");
  assert.equal(phraseResults[0]?.verse.reference, "John 3:16");

  const loveIsPatientResults = await searchScripture({ language: "en", query: "love is patient", versionId: "kjv", limit: 8 });
  assert.ok(loveIsPatientResults.every((result) => result.matchType === "text"), "English phrase queries must stay in text search");

  const partialResults = await searchScripture({ language: "sv", query: "bekymra morgondagen", versionId: "reformationsbibeln2026" });
  assert.equal(partialResults[0]?.matchType, "text");
  assert.equal(partialResults[0]?.verse.reference, "Matthew 6:34");

  const crossReferencePosition = { book: "John", chapter: 3, verse: 16 };
  assert.equal(bibleChapterHasCrossReference(crossReferencePosition.book, crossReferencePosition.chapter, crossReferencePosition.verse), true, "The compact source index must preserve cross-reference indicators");
  const crossReferences = bibleCrossReferences(crossReferencePosition, "kjv");
  assert.ok(crossReferences.length > 0, "Full cross-references must load on demand");
  assert.ok(crossReferences.every((reference) => reference.text && reference.reference), "Lazy cross-reference records must resolve normally");

  const swedishPhraseResults = await searchScripture({ language: "sv", query: "så älskade Gud världen", versionId: "reformationsbibeln2026" });
  assert.equal(swedishPhraseResults[0]?.matchType, "text");
  assert.equal(swedishPhraseResults[0]?.verse.reference, "John 3:16");

  const wordingMismatchResults = await searchScripture({ language: "en", query: "do not worry tomorrow", versionId: "kjv", limit: 5 });
  assert.ok(wordingMismatchResults.every((result) => result.matchType === "text"), "Non-reference prose must use local text search");

  assert.deepEqual(await searchScripture({ language: "en", query: "", versionId: "kjv" }), []);
  assert.deepEqual(await searchScripture({ language: "en", query: "Fakebook 3:16", versionId: "kjv" }), []);
  assert.deepEqual(await searchScripture({ language: "en", query: "random text with no result", versionId: "kjv" }), []);

  const limitedResults = await searchScripture({ language: "en", limit: 8, query: "God", versionId: "kjv" });
  assert.equal(limitedResults.length, 8);
  assert.ok(limitedResults.every((result) => result.matchType === "text"));

  assert.deepEqual(await searchScripture({ language: "en", limit: 0, query: "John 3:16", versionId: "kjv" }), []);
  assert.deepEqual(await searchScripture({ language: "en", limit: 0.5, query: "John 3:16", versionId: "kjv" }), []);

  const sfb15GenesisOne = bibleChapter("Genesis", 1, "sfb15");
  assert.ok(sfb15GenesisOne.verses[0].text.startsWith("I begynnelsen skapade Gud"), "SFB15 must read from its own translation rows");
  const nkjvJohn = bibleChapter("John", 3, "nkjv");
  assert.equal(
    nkjvJohn.verses.find((verse) => verse.verse === 16)?.text,
    "For God so loved the world that He gave His only begotten Son, that whoever believes in Him should not perish but have everlasting life.",
  );
  const sfb15Search = await runScriptureSearch({ language: "sv", query: "I begynnelsen skapade Gud", versionId: "sfb15" });
  assert.equal(bibleVersionFor("sfb15").hasSearchIndex, true, "SFB15 searches the aligned SRB26 index");
  assert.equal(bibleVersionFor("sfb15").searchIndexId, 2);
  assert.equal(bibleVersionFor("nkjv").searchIndexId, 1);
  assert.equal(bibleVersionFor("bibiliyayera").hasSearchIndex, false, "Bibiliya Yera keeps the word-only fallback");
  assert.equal(sfb15Search.semanticState, "unavailable", "Without the native search assets SFB15 falls back to words");
  assert.equal(sfb15Search.results[0]?.verse.reference, "Genesis 1:1");
  assert.equal(sfb15Search.results[0]?.verse.translation, "SFB15");
  const nkjvSearch = await searchScripture({ language: "en", query: "For God so loved the world", versionId: "nkjv" });
  assert.equal(nkjvSearch[0]?.verse.reference, "John 3:16");
  assert.equal(nkjvSearch[0]?.verse.translation, "NKJV");
  const bibiliyaYeraGenesis = bibleChapter("Genesis", 1, "bibiliyayera");
  assert.equal(bibiliyaYeraGenesis.verses[0].text, "Mbere na mbere Imana yaremye ijuru n'isi.");
  assert.equal(bibleVersionFor("bibiliyayera").label, "Bibiliya Yera");
  assert.equal(bibleVersionFor("bibiliyayera").databaseId, 5);
  assert.equal(displayBibleBookName("Genesis", "en", "bibiliyayera"), "Itangiriro");
  assert.equal(displayBibleReference("Genesis 1:1", "en", "bibiliyayera"), "Itangiriro 1:1");
  assert.equal(displayBibleBookName("Matthew", "sv", "bibiliyayera"), "Matayo");
  assert.equal(resolveBibleReference("Matayo 1:1", "en", "bibiliyayera")?.book, "Matthew");
  const bibiliyaYeraSearch = await runScriptureSearch({ language: "en", query: "Mbere na mbere Imana yaremye", versionId: "bibiliyayera" });
  assert.equal(bibiliyaYeraSearch.semanticState, "unavailable", "Bibiliya Yera has no hybrid index");
  assert.equal(bibiliyaYeraSearch.results[0]?.verse.reference, "Genesis 1:1");
  assert.equal(bibiliyaYeraSearch.results[0]?.verse.translation, "Bibiliya Yera");

  const louisSegondGenesis = bibleChapter("Genesis", 1, "louis-segond");
  assert.equal(louisSegondGenesis.verses[0].text, "Au commencement, Dieu créa les cieux et la terre.");
  assert.equal(bibleVersionFor("louis-segond").label, "Louis Segond");
  assert.equal(bibleVersionFor("louis-segond").databaseId, 6);
  assert.equal(displayBibleBookName("Genesis", "en", "louis-segond"), "Genèse");
  assert.equal(displayBibleReference("Genesis 1:1", "en", "louis-segond"), "Genèse 1:1");
  assert.equal(displayBibleBookName("Matthew", "sv", "louis-segond"), "Matthieu");
  assert.equal(resolveBibleReference("Jean 3:16", "en", "louis-segond")?.book, "John");
  assert.equal(resolveBibleReference("Genèse 1:1", "en", "louis-segond")?.book, "Genesis");
  const louisSegondSearch = await runScriptureSearch({ language: "fr", query: "Au commencement, Dieu créa les cieux", versionId: "louis-segond" });
  assert.equal(louisSegondSearch.results[0]?.verse.reference, "Genesis 1:1");
  assert.equal(louisSegondSearch.results[0]?.verse.translation, "Louis Segond");

  console.log("Bible search validation passed.");
} finally {
  nativeDatabase.close();
  await rm(temporaryDirectory, { force: true, recursive: true });
}
