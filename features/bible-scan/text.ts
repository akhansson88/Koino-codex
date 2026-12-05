import type { ScanBox, ScanLine } from "./types";

const DIACRITICS = /[\u0300-\u036f]/g;
const SPECIAL_LETTERS: ReadonlyArray<[RegExp, string]> = [
  [/[øØ]/g, "o"],
  [/[æÆ]/g, "ae"],
  [/[œŒ]/g, "oe"],
  [/[ß]/g, "ss"],
  [/[łŁ]/g, "l"],
  [/[đĐ]/g, "d"],
  [/[ı]/g, "i"],
];

/** Case- and accent-insensitive form used for every comparison. */
export function fold(value: string): string {
  let next = value.normalize("NFKD").replace(DIACRITICS, "");
  for (const [pattern, replacement] of SPECIAL_LETTERS) next = next.replace(pattern, replacement);
  return next
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/[^\p{L}\p{N}'\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Token used for matching; punctuation, apostrophes and hyphens disappear. */
export function tokenKey(value: string): string {
  return fold(value).replace(/[^a-z0-9]/g, "");
}

/** Whitespace tokens with edge punctuation removed, for header and number parsing. */
export function rawTokens(value: string): string[] {
  return value
    .replace(/\u00a0/g, " ")
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
}

/** Reading-order tokens with hyphenated line breaks rejoined. */
export function pageTokens(lines: readonly ScanLine[], options: { joinHyphenation?: boolean } = {}): string[] {
  const output: string[] = [];
  const joinHyphenation = options.joinHyphenation ?? true;
  for (const line of lines) {
    const tokens = rawTokens(line.text);
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index] ?? "";
      if (
        joinHyphenation &&
        output.length > 0 &&
        /[a-zà-ÿ]-$/i.test(output[output.length - 1] ?? "") &&
        /^[a-zà-ÿ]/i.test(token)
      ) {
        output[output.length - 1] = `${(output[output.length - 1] ?? "").replace(/-$/, "")}${token}`;
      } else if (token) {
        output.push(token);
      }
    }
  }
  return output.map(tokenKey).filter(Boolean);
}

const STOPWORDS = new Set([
  "och", "att", "det", "som", "en", "ett", "jag", "inte", "ar", "for", "med", "till", "av", "pa",
  "den", "de", "har", "om", "men", "var", "vi", "du", "han", "hon", "sig", "fran", "nar", "sa",
  "kan", "ska", "skall", "vill", "blev", "blir", "vara", "varit", "alla", "sin", "sitt", "sina",
  "the", "and", "of", "to", "in", "is", "was", "for", "with", "he", "she", "they", "it", "that",
  "this", "his", "her", "their", "you", "we", "are", "be", "been", "but", "not", "on", "as", "at",
  "by", "from", "or", "an", "will", "would", "there", "which", "who", "whom", "were", "has", "had",
]);

export function isStopword(token: string) {
  return STOPWORDS.has(tokenKey(token));
}

/** Distinctive words used for the candidate search, longest first. */
export function distinctiveWords(value: string, limit = 16): string[] {
  const seen = new Set<string>();
  const ranked: Array<{ token: string; score: number }> = [];
  for (const token of textTokens(value)) {
    if (token.length < 4 || seen.has(token) || isStopword(token) || /^\d+$/.test(token)) continue;
    seen.add(token);
    ranked.push({ token, score: token.length + Math.min(6, token.length - 3) * 0.4 });
  }
  return ranked
    .sort((left, right) => right.score - left.score || left.token.localeCompare(right.token))
    .slice(0, limit)
    .map((entry) => entry.token);
}

export function distinctiveTokens(lines: readonly ScanLine[], limit = 16): string[] {
  return distinctiveWords(lines.map((line) => line.text).join(" "), limit);
}

export function textTokens(value: string): string[] {
  return rawTokens(value).map(tokenKey).filter(Boolean);
}

export function contentTokens(value: string): string[] {
  const tokens = textTokens(value);
  const content = tokens.filter((token) => !isStopword(token) && token.length > 1);
  return content.length >= 2 ? content : tokens;
}

export function tokenSet(values: readonly string[]): Set<string> {
  return new Set(values.map(tokenKey).filter(Boolean));
}

export function dice(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  for (const value of small) if (large.has(value)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

export function trigrams(value: string): Set<string> {
  const compact = tokenKey(value);
  if (!compact) return new Set();
  const padded = `##${compact}##`;
  const output = new Set<string>();
  for (let index = 0; index + 2 < padded.length; index += 1) output.add(padded.slice(index, index + 3));
  return output;
}

export function wordDice(left: readonly string[], right: readonly string[]): number {
  return dice(tokenSet(left), tokenSet(right));
}

export function trigramDice(left: string, right: string): number {
  return dice(trigrams(left), trigrams(right));
}

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2 : (sorted[middle] ?? 0);
}

export function unionBox(boxes: readonly ScanBox[]): ScanBox {
  if (boxes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let left = 1;
  let top = 1;
  let right = 0;
  let bottom = 0;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function byTopThenLeft(left: ScanLine, right: ScanLine) {
  const row = left.box.y - right.box.y;
  if (Math.abs(row) > Math.min(left.box.height, right.box.height) * 0.55) return row;
  return left.box.x - right.box.x;
}

/**
 * Orders lines the way a reader sees them. Two-column pages are read column by
 * column inside each full-width band (header, section title, footer).
 */
export function orderPageLines(lines: readonly ScanLine[]): ScanLine[] {
  if (lines.length < 4) return [...lines].sort(byTopThenLeft);
  const narrow = lines.filter((line) => line.box.width < 0.56);
  const wide = lines.filter((line) => line.box.width >= 0.56).sort(byTopThenLeft);
  const left = narrow.filter((line) => line.box.x + line.box.width / 2 < 0.5);
  const right = narrow.filter((line) => line.box.x + line.box.width / 2 >= 0.5);
  if (left.length < 5 || right.length < 5) return [...lines].sort(byTopThenLeft);

  const leftMiddle = median(left.map((line) => line.box.y + line.box.height / 2));
  const rightMiddle = median(right.map((line) => line.box.y + line.box.height / 2));
  if (Math.abs(leftMiddle - rightMiddle) > 0.24) return [...lines].sort(byTopThenLeft);

  const output: ScanLine[] = [];
  const boundaries = wide.map((line) => line.box.y).sort((a, b) => a - b);
  const bands: Array<{ top: number; bottom: number }> = [];
  let top = 0;
  for (const boundary of boundaries) {
    if (boundary > top) bands.push({ top, bottom: boundary });
    top = boundary;
  }
  bands.push({ top, bottom: 1.01 });
  for (const band of bands) {
    for (const line of wide.filter((item) => item.box.y >= band.top - 0.001 && item.box.y < band.bottom - 0.001)) {
      output.push(line);
    }
    const inBand = (line: ScanLine) => line.box.y >= band.top && line.box.y < band.bottom && line.box.width < 0.56;
    output.push(...left.filter(inBand).sort(byTopThenLeft));
    output.push(...right.filter(inBand).sort(byTopThenLeft));
  }
  for (const line of lines) if (!output.includes(line)) output.push(line);
  return output;
}
