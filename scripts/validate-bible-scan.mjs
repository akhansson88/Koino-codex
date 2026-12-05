import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundlePath = path.join(root, ".tmp", "bible-scan-locator.mjs");
fs.mkdirSync(path.dirname(bundlePath), { recursive: true });

await build({
  entryPoints: [path.join(root, "features", "bible-scan", "page-locator.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  alias: { "@": root },
  outfile: bundlePath,
  logLevel: "silent",
});

const lineBundlePath = path.join(root, ".tmp", "bible-scan-line.mjs");
await build({
  entryPoints: [path.join(root, "features", "bible-scan", "line-verse.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  alias: { "@": root },
  outfile: lineBundlePath,
  logLevel: "silent",
});

const { locatePage, segmentsForReference } = await import(`${pathToFileURL(bundlePath).href}?v=${Date.now()}`);
const { buildVerseSegment, findVerseForText } = await import(`${pathToFileURL(lineBundlePath).href}?v=${Date.now()}`);

const databasePath = path.join(root, "assets", "bible", "koino-bible-v7.db");
const db = new DatabaseSync(databasePath, { readOnly: true });
const translations = ["kjv", "reformationsbibeln2026", "sfb15", "nkjv", "bibiliyayera", "louis-segond"];

const searchStatement = db.prepare(`
  SELECT books.name AS book, verses.chapter, verses.verse, verses.text,
         translations.code AS translation, bm25(verse_search) AS rank
    FROM verse_search
    JOIN verses ON verses.id = verse_search.rowid
    JOIN translations ON translations.id = verses.translation_id
    JOIN books ON books.id = verses.book_id
   WHERE verse_search MATCH ? AND translations.code = ?
   ORDER BY rank
   LIMIT ?
`);
const chapterStatement = db.prepare(`
  SELECT verses.verse, verses.text
    FROM verses
    JOIN translations ON translations.id = verses.translation_id
    JOIN books ON books.id = verses.book_id
   WHERE translations.code = ? AND books.name = ? AND verses.chapter = ?
   ORDER BY verses.verse
`);

const source = {
  async searchVerses(tokens, limitPerTranslation) {
    const query = tokens.map((token) => `"${token}"`).join(" OR ");
    const rows = [];
    for (const translation of translations) {
      rows.push(...searchStatement.all(query, translation, limitPerTranslation));
    }
    return rows;
  },
  async getChapter(translation, book, chapter) {
    return chapterStatement.all(translation, book, chapter);
  },
};

function mulberry32(seed) {
  let value = seed >>> 0;
  return function random() {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

const alphabet = "abcdefghijklmnopqrstuvwxyzåäö";
function randomLetter(random) {
  return alphabet[Math.floor(random() * alphabet.length)] ?? "e";
}

function corrupt(text, rate, random) {
  let output = "";
  for (const character of text) {
    const roll = random();
    if (roll < rate * 0.3) continue;
    if (roll < rate * 0.55) {
      output += randomLetter(random);
    } else if (roll < rate * 0.68) {
      output += character + randomLetter(random);
    } else {
      output += character;
    }
  }
  return output;
}

function verseAtCharacter(tokens, characterIndex) {
  let position = 0;
  for (const token of tokens) {
    const end = position + token.text.length;
    if (characterIndex <= end) return token.verse;
    position = end + 1;
  }
  return tokens[tokens.length - 1]?.verse ?? 1;
}

function paraphrase(text) {
  return text
    .split(" ")
    .map((word, index) => (index % 3 === 0 && word.length > 3 ? word.split("").reverse().join("") : word))
    .join(" ");
}

function wrapVerses(verses, maxCharacters) {
  const tokens = [];
  for (const verse of verses) {
    const words = String(verse.text).replace(/\s+/g, " ").trim().split(" ");
    tokens.push({ text: String(verse.verse), verse: verse.verse });
    for (const word of words) tokens.push({ text: word, verse: verse.verse });
  }
  const lines = [];
  let current = [];
  let length = 0;
  let startVerse = tokens[0]?.verse ?? 1;
  for (const token of tokens) {
    const extra = token.text.length + (current.length ? 1 : 0);
    if (current.length > 0 && length + extra > maxCharacters) {
      const text = current.map((item) => item.text).join(" ");
      lines.push({ text, startVerse, centerVerse: verseAtCharacter(current, Math.floor(text.length / 2)) });
      current = [];
      length = 0;
      startVerse = token.verse;
    }
    if (current.length === 0) startVerse = token.verse;
    current.push(token);
    length += extra;
  }
  if (current.length > 0) {
    const text = current.map((item) => item.text).join(" ");
    lines.push({ text, startVerse, centerVerse: verseAtCharacter(current, Math.floor(text.length / 2)) });
  }
  return lines;
}

function makePage({ verses, header, columns = 1, noise = 0, seed = 1, pageNumber = "128" }) {
  const random = mulberry32(seed);
  const pageWidth = 1000;
  const pageHeight = 1500;
  const lines = [];
  const lineHeight = 26;
  const top = 96;

  if (header) {
    lines.push({
      text: corrupt(header, noise * 0.4, random),
      box: { x: 0.18, y: 18 / pageHeight, width: 0.64, height: 24 / pageHeight },
      confidence: 0.95,
      centerVerse: 0,
    });
  }

  if (columns === 1) {
    for (const [index, line] of wrapVerses(verses, 62).entries()) {
      lines.push({
        text: corrupt(line.text, noise, random),
        box: { x: 0.06, y: (top + index * lineHeight) / pageHeight, width: 0.88, height: 23 / pageHeight },
        confidence: 0.9,
        centerVerse: line.centerVerse,
      });
    }
  } else {
    const middle = Math.max(1, Math.floor(verses.length / 2));
    const columnSets = [
      { verses: verses.slice(0, middle), x: 0.05 },
      { verses: verses.slice(middle), x: 0.52 },
    ];
    for (const column of columnSets) {
      for (const [index, line] of wrapVerses(column.verses, 34).entries()) {
        lines.push({
          text: corrupt(line.text, noise, random),
          box: { x: column.x, y: (top + index * lineHeight) / pageHeight, width: 0.43, height: 23 / pageHeight },
          confidence: 0.9,
          centerVerse: line.centerVerse,
        });
      }
    }
  }

  lines.push({
    text: pageNumber,
    box: { x: 0.48, y: 0.955, width: 0.04, height: 0.018 },
    confidence: 0.9,
    centerVerse: 0,
  });

  return {
    page: {
      width: pageWidth,
      height: pageHeight,
      lines: lines.map(({ centerVerse, ...line }) => line),
    },
    lineVerses: lines.map((line) => line.centerVerse),
    lines,
  };
}

function bestVerseForText(text, verses) {
  const words = new Set(
    text
      .toLocaleLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
  let best = { verse: 0, score: 0 };
  for (const verse of verses) {
    const verseWords = new Set(
      verse.text
        .toLocaleLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter((word) => word.length > 2),
    );
    let shared = 0;
    for (const word of words) if (verseWords.has(word)) shared += 1;
    const score = words.size === 0 ? 0 : shared / words.size;
    if (score > best.score) best = { verse: verse.verse, score };
  }
  return best;
}

const cases = [
  { translation: "sfb15", book: "Philippians", chapter: 4, header: "Filipperbrevet 4", seed: 11 },
  { translation: "reformationsbibeln2026", book: "Psalms", chapter: 23, header: "Psaltaren 23", seed: 12 },
  { translation: "sfb15", book: "Psalms", chapter: 2, header: "Psaltaren 2", seed: 21 },
  { translation: "sfb15", book: "Psalms", chapter: 2, header: "PSALTAREN2", seed: 22 },
  { translation: "sfb15", book: "Psalms", chapter: 2, header: "PSALTARE 2", seed: 23 },
  { translation: "kjv", book: "John", chapter: 3, header: "JOHN 3", seed: 13 },
  { translation: "nkjv", book: "Romans", chapter: 8, header: "ROMANS 8", seed: 14 },
  { translation: "bibiliyayera", book: "Matthew", chapter: 5, header: "Matayo 5", seed: 15 },
  { translation: "sfb15", book: "Genesis", chapter: 1, header: "Första Moseboken 1", seed: 16 },
  { translation: "reformationsbibeln2026", book: "Isaiah", chapter: 53, header: "Jesaja 53", seed: 17 },
  { translation: "kjv", book: "Proverbs", chapter: 3, header: "PROVERBS 3", seed: 18 },
  { translation: "nkjv", book: "Revelation", chapter: 21, header: "REVELATION 21", seed: 19 },
  { translation: "bibiliyayera", book: "1 Corinthians", chapter: 13, header: "1 Abakorinto 13", seed: 20 },
  { translation: "louis-segond", book: "John", chapter: 3, header: "JEAN 3", seed: 24 },
  { translation: "louis-segond", book: "Psalms", chapter: 23, header: "Psaume 23", seed: 25 },
];

const results = [];
for (const testCase of cases) {
  const verses = await source.getChapter(testCase.translation, testCase.book, testCase.chapter);
  if (verses.length === 0) throw new Error(`Missing chapter ${testCase.translation} ${testCase.book} ${testCase.chapter}`);
  for (const variant of ["clean", "noisy", "headerless", "closeup", "foreign", "foreign-headerless"]) {
    const built = makePage({
      verses,
      header: variant === "headerless" || variant === "closeup" || variant === "foreign-headerless" ? undefined : testCase.header,
      noise: variant === "clean" ? 0 : variant === "closeup" ? 0.02 : 0.035,
      seed: testCase.seed + variant.length,
    });
    if (variant === "closeup") {
      built.page.lines = built.page.lines.slice(0, 14);
      built.lines = built.lines.slice(0, 14);
      built.lineVerses = built.lineVerses.slice(0, 14);
    }
    if (variant === "foreign" || variant === "foreign-headerless") {
      const firstBodyIndex = built.page.lines.length > 0 && variant === "foreign" ? 1 : 0;
      built.page.lines = built.page.lines.map((line, index) => (index < firstBodyIndex ? line : { ...line, text: paraphrase(line.text) }));
      built.lines = [];
      built.lineVerses = [];
    }
    const result = await locatePage(built.page, source);
    const correctChapter = result.candidate?.book === testCase.book && result.candidate?.chapter === testCase.chapter;
    let verseChecks = 0;
    let verseCorrect = 0;
    let tapChecks = 0;
    let tapCorrect = 0;
    for (const segment of result.segments) {
      if (segment.text.replace(/[^a-zåäöA-ZÅÄÖ]/g, "").length < 12) continue;
      const expected = bestVerseForText(segment.text, verses);
      if (expected.score < 0.55) continue;
      verseChecks += 1;
      if (expected.verse === segment.verse) verseCorrect += 1;
    }
    for (let index = 0; index < built.lines.length; index += 1) {
      const line = built.lines[index];
      const expectedVerse = built.lineVerses[index];
      if (!expectedVerse) continue;
      const centerX = line.box.x + line.box.width / 2;
      const centerY = line.box.y + line.box.height / 2;
      const hits = result.segments.flatMap((segment) =>
        (segment.hitBoxes ?? [segment.box])
          .filter(
            (box) =>
              centerX >= box.x &&
              centerX <= box.x + box.width &&
              centerY >= box.y &&
              centerY <= box.y + box.height,
          )
          .map((box) => ({ segment, area: box.width * box.height })),
      );
      hits.sort((left, right) => left.area - right.area);
      const segment = hits[0]?.segment;
      if (!segment) continue;
      tapChecks += 1;
      if (segment.verse === expectedVerse) tapCorrect += 1;
    }
    results.push({
      label: `${testCase.translation} ${testCase.book} ${testCase.chapter} ${variant}`,
      status: result.status,
      correctChapter,
      segments: result.segments.length,
      verseChecks,
      verseCorrect,
      tapChecks,
      tapCorrect,
      detected: `${result.candidate?.book ?? "?"} ${result.candidate?.chapter ?? "?"}`,
    });
  }
}

// A deliberately two-column page.
const twoColumnCase = cases[0];
const twoColumnVerses = await source.getChapter(twoColumnCase.translation, twoColumnCase.book, twoColumnCase.chapter);
const twoColumnPage = makePage({ verses: twoColumnVerses, header: twoColumnCase.header, columns: 2, noise: 0.02, seed: 41 });
const twoColumnResult = await locatePage(twoColumnPage.page, source);
results.push({
  label: `${twoColumnCase.translation} ${twoColumnCase.book} ${twoColumnCase.chapter} two-column`,
  status: twoColumnResult.status,
  correctChapter: twoColumnResult.candidate?.book === twoColumnCase.book && twoColumnResult.candidate?.chapter === twoColumnCase.chapter,
  segments: twoColumnResult.segments.length,
  verseChecks: 0,
  verseCorrect: 0,
  tapChecks: 0,
  tapCorrect: 0,
  detected: `${twoColumnResult.candidate?.book ?? "?"} ${twoColumnResult.candidate?.chapter ?? "?"}`,
});

// Manual reference should always rebuild tappable segments.
const manual = await segmentsForReference(twoColumnPage.page, source, twoColumnCase.book, twoColumnCase.chapter, twoColumnCase.translation);
results.push({
  label: "manual reference rebuild",
  status: manual.segments.length > 0 ? "ready" : "no-text",
  correctChapter: manual.candidate.book === twoColumnCase.book && manual.candidate.chapter === twoColumnCase.chapter,
  segments: manual.segments.length,
  verseChecks: 0,
  verseCorrect: 0,
  tapChecks: 0,
  tapCorrect: 0,
  detected: `${manual.candidate.book} ${manual.candidate.chapter}`,
});

console.log("");
console.log("Bible scan locator validation");
console.log("=============================");
for (const result of results) {
  console.log(
    [
      result.label.padEnd(48),
      result.status.padEnd(15),
      result.correctChapter ? "chapter OK" : `chapter WRONG (${result.detected})`,
      `${result.segments} segments`,
      result.verseChecks ? `verses ${result.verseCorrect}/${result.verseChecks}` : "verses -",
      result.tapChecks ? `tap ${result.tapCorrect}/${result.tapChecks}` : "tap -",
    ].join("  "),
  );
}

const pageResults = results.filter((result) => result.label !== "manual reference rebuild");
const chapterHits = pageResults.filter((result) => result.correctChapter).length;
const verseChecks = pageResults.reduce((sum, result) => sum + result.verseChecks, 0);
const verseCorrect = pageResults.reduce((sum, result) => sum + result.verseCorrect, 0);
const tapChecks = pageResults.reduce((sum, result) => sum + result.tapChecks, 0);
const tapCorrect = pageResults.reduce((sum, result) => sum + result.tapCorrect, 0);

const lineChecks = [
  {
    text: "Varför är hednafolken i uppror? Varför tänker folken tomma tankar?",
    expected: "Psalms 2:1",
  },
  {
    text: "2HERRE, hur många är inte mina fiender! Många",
    expected: "Psalms 3:2",
  },
  {
    text: "Guds Son och hans motståndare",
    expected: undefined,
  },
];
let lineFailures = 0;
for (const check of lineChecks) {
  const match = await findVerseForText(check.text, source, { book: "Psalms" });
  const label = match ? `${match.book} ${match.chapter}:${match.verse}` : undefined;
  const ok = label === check.expected;
  if (!ok) lineFailures += 1;
  console.log(`line: ${ok ? "OK" : `WRONG (${label ?? "-"})`}  ${check.text.slice(0, 48)}`);
}

const psalmChapter = await source.getChapter("sfb15", "Psalms", 2);
const verse10 = psalmChapter.find((verse) => verse.verse === 10)?.text ?? "";
const verse11 = psalmChapter.find((verse) => verse.verse === 11)?.text ?? "";
const makeLine = (text, y) => ({ text, box: { x: 0.1, y, width: 0.8, height: 0.02 }, confidence: 1 });

const oneLineMatch = await findVerseForText(psalmChapter.find((verse) => verse.verse === 10)?.text ?? "", source);
const oneLineSegment = oneLineMatch
  ? await buildVerseSegment([makeLine(verse10, 0.1), makeLine(verse11, 0.14)], 0, oneLineMatch, source)
  : undefined;
const oneLineOk = oneLineSegment?.hitBoxes.length === 1;
if (!oneLineOk) lineFailures += 1;
console.log(`verse block: ${oneLineOk ? "OK" : `WRONG (${oneLineSegment?.hitBoxes.length ?? 0} lines)`}  verse 10 does not swallow verse 11`);

const middle = Math.floor(verse10.length * 0.55);
const splitMatch = await findVerseForText(verse10, source);
const splitSegment = splitMatch
  ? await buildVerseSegment(
      [makeLine(verse10.slice(0, middle), 0.1), makeLine(verse10.slice(middle), 0.14), makeLine(verse11, 0.18)],
      0,
      splitMatch,
      source,
    )
  : undefined;
const splitOk = splitSegment?.hitBoxes.length === 2;
if (!splitOk) lineFailures += 1;
console.log(`verse block: ${splitOk ? "OK" : `WRONG (${splitSegment?.hitBoxes.length ?? 0} lines)`}  wrapped verse keeps both lines`);

function makeQuotePage(text, reference) {
  const words = text.split(/\s+/).filter(Boolean);
  const rows = [];
  let current = [];
  for (const word of words) {
    if (current.length > 0 && current.join(" ").length + word.length > 36) {
      rows.push(current.join(" "));
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) rows.push(current.join(" "));
  const lines = rows.map((row, index) => ({
    text: row,
    box: { x: 0.08, y: 0.16 + index * 0.075, width: 0.84, height: 0.055 },
    confidence: 1,
  }));
  if (reference) {
    lines.push({
      text: reference,
      box: { x: 0.55, y: 0.2 + rows.length * 0.075, width: 0.35, height: 0.035 },
      confidence: 1,
    });
  }
  return { width: 700, height: 1000, lines };
}

const quoteChecks = [
  {
    text: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.",
    reference: "John 3:16",
    expected: "John 3:16",
  },
  {
    text: "The grass withereth, the flower fadeth: but the word of our God shall stand for ever.",
    reference: "Isaiah 40:8",
    expected: "Isaiah 40:8",
  },
  {
    text: "And this commandment have we from him, That he who loveth God love his brother also.",
    reference: "1 John 4:21",
    expected: "1 John 4:21",
  },
  {
    text: "He hath made every thing beautiful in his time.",
    reference: "Ecclesiastes 3:11",
    expected: "Ecclesiastes 3:11",
  },
  {
    text: "But as it is written, Eye hath not seen, nor ear heard, neither have entered into the heart of man, the things which God hath prepared for them that love him.",
    reference: "1 Corinthians 2:9",
    expected: "1 Corinthians 2:9",
  },
  {
    text: "God is in the midst of her; she shall not be moved: God shall help her, and that right early.",
    reference: "(Psalms 46)",
    expected: "Psalms 46:5",
  },
  {
    text: "NO EVE AAS SEiN NO EAR HAS AEARD. AND NO MIND AS MACINED WAT HAS PREPARED FOR THOSE WHO LOVE HM",
    reference: "1Cointhians 29",
    expected: "1 Corinthians 2:9",
  },
  {
    text: "Jesus wept.",
    reference: "John 11:35",
    expected: "John 11:35",
  },
  {
    text: "The quick brown fox jumps over the lazy dog and then goes home to sleep.",
    reference: undefined,
    expected: "not-in-bible",
  },
];
let quoteFailures = 0;
for (const check of quoteChecks) {
  const result = await locatePage(makeQuotePage(check.text, check.reference), source);
  const detected =
    result.status === "not-in-bible"
      ? "not-in-bible"
      : result.candidate
        ? `${result.candidate.book} ${result.candidate.chapter}:${result.suggestedVerse ?? "?"}`
        : "-";
  const ok =
    check.expected === "not-in-bible"
      ? result.status === "not-in-bible" && result.segments.length === 0
      : result.status === "ready" &&
        result.quote === true &&
        detected === check.expected &&
        result.segments.length === 1 &&
        result.segments[0]?.verse === result.suggestedVerse;
  if (!ok) quoteFailures += 1;
  console.log(`quote: ${ok ? "OK" : `WRONG (${result.status} ${detected})`}  ${check.reference ?? "no reference"}`);
}

console.log("");
console.log(`Pages: ${pageResults.length}, chapter top-1: ${chapterHits}/${pageResults.length}`);
console.log(`Verse text checks: ${verseCorrect}/${verseChecks}`);
console.log(`Tap checks: ${tapCorrect}/${tapChecks}`);

const chapterRate = chapterHits / Math.max(1, pageResults.length);
const verseRate = verseCorrect / Math.max(1, verseChecks);
const tapRate = tapCorrect / Math.max(1, tapChecks);
if (chapterRate < 0.9 || verseRate < 0.85 || tapRate < 0.85 || lineFailures > 0 || quoteFailures > 0) {
  console.error("FAIL: accuracy below the gate");
  process.exitCode = 1;
} else {
  console.log("PASS");
}
