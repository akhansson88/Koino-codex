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
    const words = wordDice(contentTokens(text), contentTokens(hit.text));
    const characters = trigramDice(text, hit.text);
    let score = clamp(0.58 * words + 0.42 * characters);
    if (options.book && hit.book === options.book) score += 0.06;
    if (options.printedVerse && hit.verse === options.printedVerse) score += 0.05;
    if (!best || score > best.score) {
      best = { book: hit.book, chapter: hit.chapter, verse: hit.verse, translation: hit.translation, text: hit.text, score };
    }
  }

  return best && best.score >= 0.38 ? best : undefined;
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
