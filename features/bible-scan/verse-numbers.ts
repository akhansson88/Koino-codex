import { clamp, unionBox } from "./text";
import type { ScanBox, ScanLine, ScanSegment } from "./types";

type Anchor = {
  charIndex: number;
  verse: number;
};

export type NumberedSegments = {
  segments: ScanSegment[];
  anchorCount: number;
  monotonicRatio: number;
  confidence: number;
};

/**
 * Finds printed verse numbers at the start of a line or right after the
 * previous verse's closing punctuation. Works without knowing the language.
 */
export function findVerseAnchors(line: ScanLine, verseCount: number): Anchor[] {
  const text = line.text;
  const tokens = [...text.matchAll(/\S+/g)];
  const anchors: Anchor[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const match = tokens[index];
    if (!match || match.index === undefined) continue;
    const token = match[0];
    if (token.includes(":") && /^\d+:\d+/.test(token)) continue;

    let verse: number | undefined;
    let charIndex = match.index;
    const standalone = /^(\d{1,3})[.,;:]?$/.exec(token);
    if (standalone) verse = Number(standalone[1]);
    const merged = /^(\d{1,3})(?=\p{Lu})/u.exec(token);
    if (!verse && merged) verse = Number(merged[1]);
    if (!verse && index > 0) {
      const inline = /(?:^|[.!?;])(\d{1,3})(?=\p{Lu})/u.exec(token);
      if (inline) {
        verse = Number(inline[1]);
        charIndex = match.index + (inline.index ?? 0) + inline[0].length - inline[1].length;
      }
    }
    if (!verse || !Number.isInteger(verse) || verse < 1 || verse > verseCount) continue;

    if (verse >= 1900 && verse <= 2100) continue;
    const previous = tokens[index - 1]?.[0] ?? "";
    const atLineStart = index === 0;
    const afterPunctuation = /[.,;:!?'")\]]$/.test(previous);
    if (!atLineStart && !afterPunctuation) continue;

    anchors.push({ charIndex, verse });
  }

  anchors.sort((left, right) => left.charIndex - right.charIndex);
  return anchors.filter((anchor, index) => index === 0 || anchor.verse !== anchors[index - 1]?.verse);
}

type OrderedAnchor = Anchor & { lineIndex: number };

/**
 * Keeps the longest increasing verse sequence. Years, cross references and
 * other numbers in the running text fall outside it and are ignored.
 */
function longestIncreasingSequence(anchors: readonly OrderedAnchor[]): OrderedAnchor[] {
  if (anchors.length === 0) return [];
  const tails: number[] = [];
  const tailIndexes: number[] = [];
  const previous = new Array<number>(anchors.length).fill(-1);

  for (let index = 0; index < anchors.length; index += 1) {
    const verse = anchors[index]?.verse ?? 0;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((tails[middle] ?? 0) < verse) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = tailIndexes[low - 1] ?? -1;
    tails[low] = verse;
    tailIndexes[low] = index;
  }

  const output: OrderedAnchor[] = [];
  let cursor = tailIndexes[tailIndexes.length - 1] ?? -1;
  let guard = anchors.length + 1;
  while (cursor >= 0 && guard > 0) {
    const anchor = anchors[cursor];
    if (anchor) output.push(anchor);
    cursor = previous[cursor] ?? -1;
    guard -= 1;
  }
  return output.reverse();
}

function fragmentBox(line: ScanLine, start: number, end: number): ScanBox {
  const length = Math.max(1, line.text.length);
  const left = clamp(start / length) * line.box.width;
  const right = clamp(end / length) * line.box.width;
  return {
    x: line.box.x + left,
    y: line.box.y,
    width: Math.max(0, right - left),
    height: line.box.height,
  };
}

type RawFragment = {
  verse?: number;
  box: ScanBox;
  text: string;
};

/**
 * Splits the page into verse-sized tappable fragments using the printed
 * numbers. This is the language-independent path.
 */
export function segmentByVerseNumbers(lines: readonly ScanLine[], verseCount: number): NumberedSegments {
  const fragments: RawFragment[] = [];
  let currentVerse: number | undefined;
  const ordered: OrderedAnchor[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line) continue;
    for (const anchor of findVerseAnchors(line, verseCount)) ordered.push({ ...anchor, lineIndex });
  }
  const kept = longestIncreasingSequence(ordered);
  const anchorsByLine = new Map<number, Anchor[]>();
  for (const anchor of kept) {
    const list = anchorsByLine.get(anchor.lineIndex) ?? [];
    list.push({ charIndex: anchor.charIndex, verse: anchor.verse });
    anchorsByLine.set(anchor.lineIndex, list);
  }
  const anchorTotal = kept.length;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line) continue;
    const anchors = anchorsByLine.get(lineIndex) ?? [];
    if (anchors.length === 0) {
      fragments.push({ verse: currentVerse, box: line.box, text: line.text });
      continue;
    }

    const first = anchors[0];
    if (first && first.charIndex > 0) {
      fragments.push({
        verse: currentVerse,
        box: fragmentBox(line, 0, first.charIndex),
        text: line.text.slice(0, first.charIndex),
      });
    }

    for (let index = 0; index < anchors.length; index += 1) {
      const anchor = anchors[index];
      if (!anchor) continue;
      const next = anchors[index + 1];
      fragments.push({
        verse: anchor.verse,
        box: fragmentBox(line, anchor.charIndex, next?.charIndex ?? line.text.length),
        text: line.text.slice(anchor.charIndex, next?.charIndex ?? line.text.length),
      });
      currentVerse = anchor.verse;
    }
  }

  const anchors = fragments.map((fragment) => fragment.verse).filter((verse): verse is number => Boolean(verse));
  const firstVerse = fragments.find((fragment) => fragment.verse !== undefined)?.verse;
  const lastVerse = [...fragments].reverse().find((fragment) => fragment.verse !== undefined)?.verse;
  for (const fragment of fragments) {
    if (fragment.verse === undefined && firstVerse !== undefined) fragment.verse = Math.max(1, firstVerse - 1);
    if (fragment.verse === undefined && lastVerse !== undefined) fragment.verse = lastVerse;
  }

  let increases = 0;
  let decreases = 0;
  for (let index = 1; index < anchors.length; index += 1) {
    if ((anchors[index] ?? 0) > (anchors[index - 1] ?? 0)) increases += 1;
    if ((anchors[index] ?? 0) < (anchors[index - 1] ?? 0)) decreases += 1;
  }
  const monotonicRatio = anchors.length <= 1 ? 1 : increases / Math.max(1, increases + decreases);

  const merged: ScanSegment[] = [];
  for (const fragment of fragments) {
    if (fragment.verse === undefined || !fragment.text.trim()) continue;
    const previous = merged[merged.length - 1];
    if (previous && previous.verse === fragment.verse) {
      previous.box = unionBox([previous.box, fragment.box]);
      previous.hitBoxes.push(fragment.box);
      previous.text = `${previous.text} ${fragment.text}`.replace(/\s+/g, " ").trim();
    } else {
      merged.push({
        book: "",
        chapter: 0,
        verse: fragment.verse,
        box: fragment.box,
        hitBoxes: [fragment.box],
        text: fragment.text.replace(/\s+/g, " ").trim(),
        explicit: true,
        confidence: 0,
      });
    }
  }

  const confidence = clamp(
    (anchorTotal >= 6 ? 0.95 : anchorTotal >= 4 ? 0.82 : anchorTotal >= 2 ? 0.58 : anchorTotal === 1 ? 0.35 : 0) *
      (0.55 + 0.45 * monotonicRatio),
  );
  return { segments: merged, anchorCount: anchorTotal, monotonicRatio, confidence };
}
