import {
  clamp,
  contentTokens,
  distinctiveWords,
  trigramDice,
  unionBox,
  wordDice,
} from "./text";
import type { ScanBibleSource, ScanLine, ScanSegment, ScanVerse } from "./types";

export type LineVerseMatch = {
  book: string;
  chapter: number;
  verse: number;
  translation: string;
  text: string;
  score: number;
};

const CHAPTER_FALLBACK = ["reformationsbibeln2026", "sfb15", "kjv", "nkjv", "bibiliyayera", "louis-segond"] as const;

function verseSimilarity(text: string, verseText: string) {
  const words = wordDice(contentTokens(text), contentTokens(verseText));
  const characters = trigramDice(text, verseText);
  return clamp(0.58 * words + 0.42 * characters);
}

function withinOneEdit(left: string, right: string): boolean {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (left.length > right.length) leftIndex += 1;
    else if (right.length > left.length) rightIndex += 1;
    else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
  if (leftIndex < left.length || rightIndex < right.length) edits += 1;
  return edits <= 1;
}

/**
 * Share of the quotation's words that occur in the verse. Unlike a symmetric
 * Dice score this does not punish a short quotation for being inside a long
 * verse, and it tolerates one OCR mistake in a word ("mozgonen" for
 * "morgonen").
 */
function fuzzyCoverage(text: string, verseText: string) {
  const query = contentTokens(text);
  if (query.length === 0) return 0;
  const verse = contentTokens(verseText);
  let hits = 0;
  for (const token of query) {
    const matched =
      token.length >= 4 &&
      verse.some(
        (candidate) =>
          candidate.length >= 4 &&
          (withinOneEdit(token, candidate) || candidate.startsWith(token) || token.startsWith(candidate)),
      );
    if (matched || verse.includes(token)) hits += 1;
  }
  return hits / query.length;
}

/**
 * Finds the exact verse a single OCR line came from. The page-level locator
 * picks one chapter for the whole photo; a study Bible can hold several
 * psalms or chapters, so the line under the reader's finger is the reliable
 * unit once the photo is on screen.
 */
export async function findVerseForText(
  text: string,
  source: ScanBibleSource,
  options: { book?: string; printedVerse?: number } = {},
): Promise<LineVerseMatch | undefined> {
  const tokens = distinctiveWords(text, 12);
  if (tokens.length < 2) return undefined;

  const hits = await source.searchVerses(tokens, 80);
  let best: LineVerseMatch | undefined;
  for (const hit of hits) {
    let score = verseSimilarity(text, hit.text);
    if (options.book && hit.book === options.book) score += 0.06;
    if (options.printedVerse && hit.verse === options.printedVerse) score += 0.05;
    if (!best || score > best.score) {
      best = { book: hit.book, chapter: hit.chapter, verse: hit.verse, translation: hit.translation, text: hit.text, score };
    }
  }

  return best && best.score >= 0.38 ? best : undefined;
}

/**
 * Finds the verse inside a known chapter. A quotation often prints only the
 * book and chapter, e.g. "(Psaltaren 46)", while the wording is a free
 * paraphrase that no global search can place. Comparing against every verse
 * in that chapter keeps the printed chapter authoritative and still picks the
 * verse the quotation is paraphrasing.
 */
export async function findVerseInChapter(
  text: string,
  source: ScanBibleSource,
  book: string,
  chapter: number,
  options: { translation?: string; printedVerse?: number } = {},
): Promise<LineVerseMatch | undefined> {
  if (contentTokens(text).length < 2) return undefined;
  const translations = options.translation
    ? [options.translation, ...CHAPTER_FALLBACK.filter((item) => item !== options.translation)]
    : [...CHAPTER_FALLBACK];
  let best: LineVerseMatch | undefined;
  let runnerUp = 0;

  for (const translation of translations) {
    let verses: ScanVerse[] = [];
    try {
      verses = await source.getChapter(translation, book, chapter);
    } catch {
      continue;
    }
    for (const verse of verses) {
      let score = clamp(0.72 * fuzzyCoverage(text, verse.text) + 0.28 * trigramDice(text, verse.text));
      if (options.printedVerse && verse.verse === options.printedVerse) score += 0.05;
      if (!best || score > best.score) {
        if (best && best.verse !== verse.verse) runnerUp = Math.max(runnerUp, best.score);
        best = { book, chapter, verse: verse.verse, translation, text: verse.text, score };
      } else if (verse.verse !== best.verse) {
        runnerUp = Math.max(runnerUp, score);
      }
    }
  }

  if (!best || best.score < 0.2 || best.score - runnerUp < 0.03) return undefined;
  return best;
}

/**
 * Builds the whole verse around the tapped line. A verse may wrap over
 * several OCR lines, but it must never swallow the neighbouring verse.
 */
export async function buildVerseSegment(
  lines: readonly ScanLine[],
  tappedIndex: number,
  match: LineVerseMatch,
  source: ScanBibleSource,
): Promise<ScanSegment> {
  let chapter: ScanVerse[] = [];
  try {
    chapter = await source.getChapter(match.translation, match.book, match.chapter);
  } catch {
    // Fall back to the single tapped line when the chapter cannot be loaded.
  }
  const verseText = (number: number) => chapter.find((verse) => verse.verse === number)?.text ?? "";
  const current = verseText(match.verse) || match.text;
  const previous = verseText(match.verse - 1);
  const next = verseText(match.verse + 1);
  const tapped = lines[tappedIndex];
  const included = new Set<number>([tappedIndex]);

  const belongsToCurrent = (index: number, neighbourText: string) => {
    const line = lines[index];
    if (!line || line.text.trim().length < 6) return false;
    if (tapped && Math.abs(line.box.y - tapped.box.y) > 0.12) return false;
    const toCurrent = trigramDice(line.text, current);
    if (toCurrent < 0.06) return false;
    if (neighbourText) {
      const toNeighbour = trigramDice(line.text, neighbourText);
      if (toNeighbour > toCurrent + 0.005) return false;
    }
    return true;
  };

  for (let index = tappedIndex - 1; index >= 0 && index >= tappedIndex - 4; index -= 1) {
    if (!belongsToCurrent(index, previous)) break;
    included.add(index);
  }
  for (let index = tappedIndex + 1; index < lines.length && index <= tappedIndex + 4; index += 1) {
    if (!belongsToCurrent(index, next)) break;
    included.add(index);
  }

  const ordered = [...included].sort((left, right) => left - right);
  const hitBoxes = ordered.map((index) => lines[index]?.box).filter((box): box is NonNullable<typeof box> => Boolean(box));
  return {
    book: match.book,
    chapter: match.chapter,
    verse: match.verse,
    box: unionBox(hitBoxes),
    hitBoxes,
    text: ordered.map((index) => lines[index]?.text ?? "").join(" ").replace(/\s+/g, " ").trim(),
    explicit: false,
    confidence: match.score,
  };
}
