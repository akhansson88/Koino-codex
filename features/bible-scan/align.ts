import {
  clamp,
  contentTokens,
  dice,
  tokenSet,
  trigrams,
  unionBox,
} from "./text";
import type { ScanLine, ScanSegment, ScanVerse } from "./types";

export type Alignment = {
  segments: ScanSegment[];
  /** Average line similarity mapped to 0..1. */
  score: number;
  /** Share of lines that found a plausible verse. */
  coverage: number;
  verseByLine: number[];
};

type PreparedText = {
  content: Set<string>;
  trigrams: Set<string>;
};

function prepare(text: string): PreparedText {
  return {
    content: tokenSet(contentTokens(text)),
    trigrams: trigrams(text),
  };
}

function preparedScore(line: PreparedText, verse: PreparedText) {
  const words = dice(line.content, verse.content);
  const characters = dice(line.trigrams, verse.trigrams);
  return clamp(0.58 * words + 0.42 * characters);
}

const MAX_SKIP_PENALTY = 0.08;

/**
 * Monotonic assignment of OCR lines to verses. Verses may span several lines
 * and lines may skip a verse, but the order never goes backwards.
 */
export function alignLinesToVerses(lines: readonly ScanLine[], verses: readonly ScanVerse[]): Alignment {
  if (lines.length === 0 || verses.length === 0) {
    return { segments: [], score: 0, coverage: 0, verseByLine: [] };
  }

  const lineCount = lines.length;
  const verseCount = verses.length;
  const preparedLines = lines.map((line) => prepare(line.text));
  const preparedVerses = verses.map((verse) => prepare(verse.text));
  const scores: Float32Array[] = [];
  for (const line of preparedLines) {
    const row = new Float32Array(verseCount);
    for (let verseIndex = 0; verseIndex < verseCount; verseIndex += 1) {
      row[verseIndex] = preparedScore(line, preparedVerses[verseIndex] as PreparedText);
    }
    scores.push(row);
  }
  const dp: Float32Array[] = [];
  const back: Int16Array[] = [];
  for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
    dp.push(new Float32Array(verseCount).fill(Number.NEGATIVE_INFINITY));
    back.push(new Int16Array(verseCount).fill(-1));
  }

  for (let verseIndex = 0; verseIndex < verseCount; verseIndex += 1) {
    (dp[0] as Float32Array)[verseIndex] = (scores[0] as Float32Array)[verseIndex] ?? 0;
  }

  for (let lineIndex = 1; lineIndex < lineCount; lineIndex += 1) {
    const previous = dp[lineIndex - 1] as Float32Array;
    const current = dp[lineIndex] as Float32Array;
    const pointers = back[lineIndex] as Int16Array;
    const row = scores[lineIndex] as Float32Array;
    // max(previous[k] + penaltySlope*k) for every k at least two verses back
    let farBest = Number.NEGATIVE_INFINITY;
    let farBestIndex = -1;
    for (let verseIndex = 0; verseIndex < verseCount; verseIndex += 1) {
      const candidateIndex = verseIndex - 2;
      if (candidateIndex >= 0) {
        const value = (previous[candidateIndex] ?? Number.NEGATIVE_INFINITY) + MAX_SKIP_PENALTY * candidateIndex;
        if (value > farBest) {
          farBest = value;
          farBestIndex = candidateIndex;
        }
      }

      let best = previous[verseIndex] ?? Number.NEGATIVE_INFINITY;
      let bestPrevious = verseIndex;
      const previousOne = verseIndex > 0 ? (previous[verseIndex - 1] ?? Number.NEGATIVE_INFINITY) : Number.NEGATIVE_INFINITY;
      if (previousOne > best) {
        best = previousOne;
        bestPrevious = verseIndex - 1;
      }
      if (farBestIndex >= 0) {
        const farValue = farBest - MAX_SKIP_PENALTY * (verseIndex - 2);
        if (farValue > best) {
          best = farValue;
          bestPrevious = farBestIndex;
        }
      }
      current[verseIndex] = best + (row[verseIndex] ?? 0);
      pointers[verseIndex] = bestPrevious;
    }
  }
  const last = dp[lineCount - 1] as Float32Array;
  let bestLast = 0;
  for (let verseIndex = 1; verseIndex < verseCount; verseIndex += 1) {
    if ((last[verseIndex] ?? Number.NEGATIVE_INFINITY) > (last[bestLast] ?? Number.NEGATIVE_INFINITY)) bestLast = verseIndex;
  }
  const verseByLine = new Array<number>(lineCount).fill(1);
  let cursor = bestLast;
  for (let lineIndex = lineCount - 1; lineIndex >= 0; lineIndex -= 1) {
    verseByLine[lineIndex] = cursor + 1;
    if (lineIndex > 0) {
      const previous = (back[lineIndex] as Int16Array)[cursor] ?? -1;
      cursor = previous >= 0 ? previous : Math.max(0, cursor - 1);
    }
  }

  const assignedScores = verseByLine.map((verse, lineIndex) => {
    const verseIndex = Math.max(0, Math.min(verseCount - 1, verse - 1));
    return (scores[lineIndex] as Float32Array)[verseIndex] ?? 0;
  });
  const average = assignedScores.reduce((sum, value) => sum + value, 0) / Math.max(1, assignedScores.length);
  const score = clamp((average - 0.06) / 0.44);
  const coverage = clamp(assignedScores.filter((value) => value >= 0.08).length / Math.max(1, assignedScores.length));

  const segments: ScanSegment[] = [];
  for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
    const line = lines[lineIndex] as ScanLine;
    const verse = verseByLine[lineIndex] ?? 1;
    const previous = segments[segments.length - 1];
    if (previous && previous.verse === verse) {
      previous.box = unionBox([previous.box, line.box]);
      previous.hitBoxes.push({ ...line.box });
      previous.text = `${previous.text} ${line.text}`.replace(/\s+/g, " ").trim();
      previous.confidence = Math.max(previous.confidence, clamp(assignedScores[lineIndex] ?? 0));
    } else {
      segments.push({
        book: "",
        chapter: 0,
        verse,
        box: { ...line.box },
        hitBoxes: [{ ...line.box }],
        text: line.text,
        explicit: false,
        confidence: clamp(assignedScores[lineIndex] ?? 0),
      });
    }
  }

  return { segments, score, coverage, verseByLine };
}
