import {
  clamp,
  contentTokens,
  distinctiveWords,
  trigramDice,
  wordDice,
} from "./text";
import type { ScanBibleSource } from "./types";

export type LineVerseMatch = {
  book: string;
  chapter: number;
  verse: number;
  translation: string;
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
      best = { book: hit.book, chapter: hit.chapter, verse: hit.verse, translation: hit.translation, score };
    }
  }

  return best && best.score >= 0.38 ? best : undefined;
}
