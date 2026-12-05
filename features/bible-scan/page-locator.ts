import { isBibleVersionId, type BibleVersionId } from "@/features/bible-versions";
import { verseCountForChapter } from "@/features/bible-canon";
import { alignLinesToVerses, type Alignment } from "./align";
import { findBookTitle, findHeaderCandidates, findUnknownHeader } from "./book-aliases";
import { findVerseForText, findVerseInChapter, type LineVerseMatch } from "./line-verse";
import {
  clamp,
  distinctiveTokens,
  fold,
  orderPageLines,
  unionBox,
} from "./text";
import { findVerseAnchors, segmentByVerseNumbers, type NumberedSegments } from "./verse-numbers";
import type {
  ScanBibleSource,
  ScanCandidate,
  ScanHeader,
  ScanLine,
  ScanOptions,
  ScanPage,
  ScanResult,
  ScanSegment,
  ScanStatus,
} from "./types";

type ChapterGroup = {
  book: string;
  chapter: number;
  hits: number;
  score: number;
  maxOverlap: number;
  matchedTokens: Set<string>;
  translations: Map<string, number>;
};

const TRANSLATION_FALLBACK = ["reformationsbibeln2026", "sfb15", "kjv", "nkjv", "bibiliyayera", "louis-segond"] as const;
const READY_SCORE = 0.38;
const LOW_SCORE = 0.22;

function versionIdFor(translation: string): BibleVersionId {
  return isBibleVersionId(translation) ? translation : "kjv";
}

function isFurniture(line: ScanLine) {
  const text = line.text.trim();
  if (!text) return true;
  if (/^[0-9]{1,4}$/.test(text)) return true;
  if (/^[ivxlcdm]{1,6}$/i.test(text)) return true;
  return false;
}

function chooseTranslation(group: ChapterGroup) {
  let best = TRANSLATION_FALLBACK[0] as string;
  let bestCount = -1;
  for (const [translation, count] of group.translations) {
    if (count > bestCount) {
      best = translation;
      bestCount = count;
    }
  }
  return best;
}

async function chapterVerses(
  source: ScanBibleSource,
  translation: string,
  book: string,
  chapter: number,
) {
  const preferred = await source.getChapter(translation, book, chapter);
  if (preferred.length > 0) return preferred;
  for (const fallback of TRANSLATION_FALLBACK) {
    if (fallback === translation) continue;
    const verses = await source.getChapter(fallback, book, chapter);
    if (verses.length > 0) return verses;
  }
  return [];
}

function groupHits(tokens: readonly string[], hits: Awaited<ReturnType<ScanBibleSource["searchVerses"]>>) {
  const groups = new Map<string, ChapterGroup>();
  for (const hit of hits) {
    const key = `${hit.book}|${hit.chapter}`;
    const group = groups.get(key) ?? {
      book: hit.book,
      chapter: hit.chapter,
      hits: 0,
      score: 0,
      maxOverlap: 0,
      matchedTokens: new Set<string>(),
      translations: new Map<string, number>(),
    };
    group.hits += 1;
    group.translations.set(hit.translation, (group.translations.get(hit.translation) ?? 0) + 1);
    const folded = fold(hit.text);
    let overlap = 0;
    for (const token of tokens) {
      if (!folded.includes(token)) continue;
      overlap += 1;
      group.matchedTokens.add(token);
    }
    group.maxOverlap = Math.max(group.maxOverlap, overlap);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    // Distinct query words matter more than the number of matching verses:
    // a long chapter full of common words must not beat the page's own chapter.
    group.score = group.matchedTokens.size * 2 + group.maxOverlap + Math.log2(1 + group.hits) * 0.2;
  }
  return [...groups.values()].sort((left, right) => right.score - left.score || right.hits - left.hits);
}

function headerFor(headers: readonly ScanHeader[], book: string, chapter: number) {
  return headers.find((header) => header.book === book && header.chapter === chapter);
}

function headerScoreFor(headers: readonly ScanHeader[], book: string, chapter: number) {
  if (headerFor(headers, book, chapter)) return 1;
  if (headers.some((header) => header.book === book)) return 0.45;
  return 0;
}

function bodySegments(alignment: Alignment, numbered: NumberedSegments) {
  return numbered.confidence >= 0.5 && numbered.segments.length > 0 ? numbered.segments : alignment.segments;
}

function applyChapter(
  segments: readonly ScanSegment[],
  book: string,
  chapter: number,
  headers: readonly ScanHeader[],
  lines: readonly ScanLine[],
): ScanSegment[] {
  const regions = headers
    .filter((header): header is ScanHeader & { chapter: number } => header.chapter !== undefined)
    .map((header) => ({ ...header, y: lines[header.lineIndex]?.box.y ?? 0 }))
    .sort((left, right) => left.y - right.y);
  return segments.map((segment) => {
    let region = regions[0];
    for (const header of regions) if (header.y <= segment.box.y + 0.02) region = header;
    return {
      ...segment,
      book: region?.book ?? book,
      chapter: region?.chapter ?? chapter,
      confidence: segment.explicit ? Math.max(segment.confidence, 0.75) : segment.confidence,
    };
  });
}

function resultStatus(candidates: readonly ScanCandidate[]): ScanStatus {
  const best = candidates[0];
  if (!best) return "no-reference";
  if (best.score < LOW_SCORE) return "no-reference";
  const margin = best.score - (candidates[1]?.score ?? 0);
  if (best.score < READY_SCORE || margin < 0.04) return "low-confidence";
  return "ready";
}

export async function locatePage(
  page: ScanPage,
  source: ScanBibleSource,
  options: ScanOptions = {},
): Promise<ScanResult> {
  const allLines = orderPageLines(page.lines.filter((line) => line.text.trim().length > 0));
  if (allLines.length === 0) {
    return { status: "no-text", page: { ...page, lines: [] }, candidates: [], segments: [] };
  }

  const headers = findHeaderCandidates(allLines, options.customAliases);
  const bookTitle = findBookTitle(allLines);
  const bookHint = bookTitle?.book;
  const headerLines = new Set(headers.map((header) => header.lineIndex));
  const bodyLines = allLines.filter((line, index) => !headerLines.has(index) && !isFurniture(line));
  const searchLines = bodyLines.length >= 3 ? bodyLines : allLines;

  // Quotation images put the reference under the quotation, often with only a
  // handful of lines. They need a different reading than a photographed page:
  // the whole block is one quotation, not a column of verse-numbered text.
  const bodyText = bodyLines.map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
  const bodyWords = bodyText.split(/\s+/).filter(Boolean).length;
  const headerReference = headers.find(
    (header): header is ScanHeader & { chapter: number } => header.chapter !== undefined,
  );
  const referenceLine = headerReference ? allLines[headerReference.lineIndex] : undefined;
  const bodyBottom = bodyLines.reduce((bottom, line) => Math.max(bottom, line.box.y + line.box.height), 0);
  const referenceBelowBody = Boolean(referenceLine && referenceLine.box.y >= bodyBottom - 0.01);
  const printedVerseAnchors = bodyLines.reduce((total, line) => total + findVerseAnchors(line, 150).length, 0);
  const quoteLike = bodyLines.length > 0 && bodyLines.length <= 10 && bodyWords >= 2;
  const quoteMatch = quoteLike
    ? await findVerseForText(bodyText, source, { book: headerReference?.book ?? bookHint })
    : undefined;
  const chapterMatch =
    quoteLike && headerReference && headerReference.verse === undefined
      ? await findVerseInChapter(bodyText, source, headerReference.book, headerReference.chapter)
      : undefined;
  const quote = Boolean(
    quoteLike && (referenceBelowBody || (!headerReference && quoteMatch && printedVerseAnchors <= 1)),
  );

  const tokens = distinctiveTokens(searchLines, 16);
  const hits = tokens.length >= 2 ? await source.searchVerses(tokens, 140) : [];
  const groups = groupHits(tokens, hits);

  const headerKeys = new Set(
    headers
      .filter((header) => header.chapter !== undefined)
      .map((header) => `${header.book}|${header.chapter}`),
  );
  for (const key of headerKeys) {
    if (groups.some((group) => `${group.book}|${group.chapter}` === key)) continue;
    const [book, chapterText] = key.split("|");
    groups.push({
      book: book ?? "",
      chapter: Number(chapterText),
      hits: 0,
      score: 1,
      maxOverlap: 0,
      matchedTokens: new Set<string>(),
      translations: new Map(),
    });
  }

  // A printed running head is a hard signal: evaluate those chapters first so
  // a strong generic text match such as Matthew can never push them out.
  const orderedGroups = [
    ...groups.filter((group) => headerKeys.has(`${group.book}|${group.chapter}`)),
    ...groups.filter((group) => !headerKeys.has(`${group.book}|${group.chapter}`)),
  ];

  const candidates: ScanCandidate[] = [];

  for (const group of orderedGroups.slice(0, 6)) {
    const translation = chooseTranslation(group);
    const verses = await chapterVerses(source, translation, group.book, group.chapter);
    if (verses.length === 0) continue;
    const verseCount = Math.max(verses.length, verseCountForChapter(group.book, group.chapter, versionIdFor(translation)));
    const numbered = segmentByVerseNumbers(searchLines, verseCount);
    const alignment = alignLinesToVerses(searchLines, verses);
    const bodyScore = clamp(alignment.score * 0.68 + alignment.coverage * 0.32);
    const verseScore = clamp(numbered.confidence * 0.72 + (numbered.anchorCount >= 3 ? 0.28 : 0));
    const headerScore = headerScoreFor(headers, group.book, group.chapter);
    // The header must dominate: a page that says "Psaltaren 2" is Psalm 2 even
    // when a different chapter happens to share more common words with the photo.
    const bookBonus = bookHint && group.book === bookHint ? 0.15 : 0;
    const score = clamp(0.3 * bodyScore + 0.55 * headerScore + 0.15 * verseScore + bookBonus);
    candidates.push({ book: group.book, chapter: group.chapter, translation, score, bodyScore, headerScore, verseScore });
  }

  candidates.sort((left, right) => right.score - left.score);
  let best = candidates[0];
  let suggestedVerse: number | undefined;

  if (quote) {
    if (headerReference) {
      // A printed reference is hard evidence: it wins even when the quotation
      // uses words from a translation that is not in the bundled database.
      const existing = candidates.find(
        (candidate) => candidate.book === headerReference.book && candidate.chapter === headerReference.chapter,
      );
      const selected = existing ?? {
        book: headerReference.book,
        chapter: headerReference.chapter,
        translation: best?.translation ?? TRANSLATION_FALLBACK[0],
        score: 0.95,
        bodyScore: quoteMatch?.score ?? 0,
        headerScore: 1,
        verseScore: 0,
      };
      selected.score = Math.max(selected.score, 0.9);
      selected.headerScore = 1;
      if (!existing) candidates.unshift(selected);
      best = selected;
      suggestedVerse = headerReference.verse ?? chapterMatch?.verse;
    } else if (quoteMatch) {
      best = {
        book: quoteMatch.book,
        chapter: quoteMatch.chapter,
        translation: quoteMatch.translation,
        score: quoteMatch.score,
        bodyScore: quoteMatch.score,
        headerScore: 0,
        verseScore: 0,
      };
      candidates.unshift(best);
      suggestedVerse = quoteMatch.verse;
    }
  }

  if (quoteLike && !headerReference && !quoteMatch && printedVerseAnchors <= 1) {
    return {
      status: "not-in-bible",
      page: { ...page, lines: allLines },
      candidates: candidates.slice(0, 5),
      bookHint,
      segments: [],
    };
  }

  if (!best) {
    return {
      status: "no-reference",
      page: { ...page, lines: allLines },
      candidates,
      bookHint,
      segments: [],
      unknownHeader: findUnknownHeader(allLines),
    };
  }

  const verses = await chapterVerses(source, best.translation, best.book, best.chapter);
  const verseCount = Math.max(verses.length, verseCountForChapter(best.book, best.chapter, versionIdFor(best.translation)));
  const numbered = segmentByVerseNumbers(searchLines, verseCount);
  const alignment = alignLinesToVerses(searchLines, verses);
  let segments = applyChapter(
    bodySegments(alignment, numbered),
    best.book,
    best.chapter,
    headers,
    allLines,
  ).filter((segment) => segment.text.trim().length > 0);

  if (quote && suggestedVerse !== undefined && bodyLines.length > 0) {
    // The whole quotation belongs to the one verse it quotes. This is what
    // makes a quote card highlight as a quote and open the right verse even
    // when its wording comes from an unbundled translation.
    const hitBoxes = bodyLines.map((line) => line.box);
    segments = [{
      book: best.book,
      chapter: best.chapter,
      verse: suggestedVerse,
      box: unionBox(hitBoxes),
      hitBoxes,
      text: bodyText,
      explicit: headerReference?.verse !== undefined,
      confidence: clamp(Math.max(best.score, quoteMatch?.score ?? 0)),
    }];
  }

  const status = resultStatus(candidates);
  return {
    status,
    page: { ...page, lines: allLines },
    header: headerFor(headers, best.book, best.chapter),
    candidate: best,
    candidates: candidates.slice(0, 5),
    bookHint,
    suggestedVerse,
    quote,
    segments,
    unknownHeader: status === "no-reference" ? findUnknownHeader(allLines) : undefined,
  };
}

/** Rebuilds tappable segments for a reference the reader picked manually. */
export async function segmentsForReference(
  page: ScanPage,
  source: ScanBibleSource,
  book: string,
  chapter: number,
  translation: string,
): Promise<{ candidate: ScanCandidate; segments: ScanSegment[] }> {
  const lines = orderPageLines(page.lines.filter((line) => line.text.trim().length > 0));
  const bodyLines = lines.filter((line) => !isFurniture(line));
  const verses = await chapterVerses(source, translation, book, chapter);
  const verseCount = Math.max(verses.length, verseCountForChapter(book, chapter, versionIdFor(translation)));
  const numbered = segmentByVerseNumbers(bodyLines.length >= 3 ? bodyLines : lines, verseCount);
  const alignment = alignLinesToVerses(bodyLines.length >= 3 ? bodyLines : lines, verses);
  const segments = bodySegments(alignment, numbered).map((segment) => ({
    ...segment,
    book,
    chapter,
  }));
  return {
    candidate: {
      book,
      chapter,
      translation,
      score: 1,
      bodyScore: 1,
      headerScore: 1,
      verseScore: numbered.confidence,
    },
    segments,
  };
}
