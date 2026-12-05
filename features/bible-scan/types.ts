export type ScanBox = {
  /** Normalized to the page, origin top-left. */
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ScanLine = {
  text: string;
  box: ScanBox;
  confidence: number;
};

export type ScanPage = {
  width: number;
  height: number;
  lines: ScanLine[];
};

export type ScanVerse = {
  verse: number;
  text: string;
};

export type ScanSearchHit = {
  book: string;
  chapter: number;
  verse: number;
  text: string;
  translation: string;
  /** FTS5 bm25: lower is better. */
  rank: number;
};

export type ScanBibleSource = {
  searchVerses(tokens: readonly string[], limitPerTranslation: number): Promise<ScanSearchHit[]>;
  getChapter(translation: string, book: string, chapter: number): Promise<ScanVerse[]>;
};

export type ScanHeader = {
  book: string;
  /** Missing when only the book name was readable. */
  chapter?: number;
  /** Printed chapter:verse on the same line, when present. */
  verse?: number;
  rawText: string;
  lineIndex: number;
  score: number;
};

export type ScanSegment = {
  book: string;
  chapter: number;
  verse: number;
  /** Union of the fragment boxes, used for drawing and accessibility. */
  box: ScanBox;
  /** Per-line fragments, used for disjoint hit testing. */
  hitBoxes: ScanBox[];
  text: string;
  /** True when the verse number was printed and read from the page. */
  explicit: boolean;
  confidence: number;
};

export type ScanCandidate = {
  book: string;
  chapter: number;
  translation: string;
  score: number;
  bodyScore: number;
  headerScore: number;
  verseScore: number;
};

export type ScanStatus = "ready" | "low-confidence" | "no-reference" | "not-in-bible" | "no-text";

export type ScanResult = {
  status: ScanStatus;
  page: ScanPage;
  header?: ScanHeader;
  candidate?: ScanCandidate;
  candidates: ScanCandidate[];
  /** Book taken from a page title without a chapter, e.g. "Psaltaren". */
  bookHint?: string;
  /** Verse to select first when the photo is a quotation or a printed reference gives it. */
  suggestedVerse?: number;
  /** True when the photo is one quotation rather than a page of Scripture. */
  quote?: boolean;
  segments: ScanSegment[];
  /** A short top/bottom line that looks like a book name but is not known yet. */
  unknownHeader?: { text: string; chapter?: number };
};

export type ScanOptions = {
  /** Extra header aliases learned from the reader, keyed by folded header text. */
  customAliases?: Readonly<Record<string, string>>;
};
