import { kjvBooks, verseCountForChapter } from "@/features/bible-canon";
import { frenchBibleBookNames, kinyarwandaBibleBookNames, swedishBibleBookNames } from "@/features/bible-book-names";
import { rawTokens, tokenKey } from "./text";
import type { ScanHeader, ScanLine } from "./types";

type BookAlias = {
  book: string;
  tokens: string[];
  weight: number;
};

const ENGLISH_BASE_ABBREVIATIONS: Readonly<Record<string, string[]>> = {
  Genesis: ["Gen", "Ge"],
  Exodus: ["Ex", "Exod"],
  Leviticus: ["Lev"],
  Numbers: ["Num"],
  Deuteronomy: ["Deut", "Deu"],
  Joshua: ["Josh"],
  Judges: ["Judg", "Jdg"],
  Ruth: ["Ruth", "Rut"],
  Samuel: ["Sam", "Samu"],
  Kings: ["Kgs", "King"],
  Chronicles: ["Chr", "Chron"],
  Ezra: ["Ezra", "Esra"],
  Nehemiah: ["Neh", "Nehemja"],
  Esther: ["Est", "Ester"],
  Job: ["Job"],
  Psalms: ["Ps", "Psalm", "Psalt"],
  Proverbs: ["Prov", "Ords"],
  Ecclesiastes: ["Eccl", "Pred"],
  "Solomon's Song": ["Song", "Cant", "HVS"],
  Isaiah: ["Isa", "Jes"],
  Jeremiah: ["Jer"],
  Lamentations: ["Lam", "Klag"],
  Ezekiel: ["Ezek", "Hes"],
  Daniel: ["Dan"],
  Hosea: ["Hos"],
  Joel: ["Joel"],
  Amos: ["Amos"],
  Obadiah: ["Obad", "Obadja"],
  Jonah: ["Jonah", "Jona"],
  Micah: ["Mic", "Mika"],
  Nahum: ["Nah"],
  Habakkuk: ["Hab"],
  Zephaniah: ["Zeph", "Sef"],
  Haggai: ["Hag", "Hagg"],
  Zechariah: ["Zech", "Sak"],
  Malachi: ["Mal"],
  Matthew: ["Matt", "Matteus"],
  Mark: ["Mark", "Markus"],
  Luke: ["Luke", "Lukas"],
  John: ["John", "Joh"],
  Acts: ["Acts", "Apg"],
  Romans: ["Rom"],
  Corinthians: ["Cor", "Kor"],
  Galatians: ["Gal"],
  Ephesians: ["Eph", "Ef"],
  Philippians: ["Phil", "Fil", "Php"],
  Colossians: ["Col", "Kol"],
  Thessalonians: ["Thess", "Tess"],
  Timothy: ["Tim"],
  Titus: ["Titus", "Tit"],
  Philemon: ["Philem", "Filem"],
  Hebrews: ["Heb", "Hebr"],
  James: ["Jas", "Jak"],
  Peter: ["Pet", "Petr"],
  Jude: ["Jude", "Jud"],
  Revelation: ["Rev", "Upp"],
};

const SWEDISH_BASE_ABBREVIATIONS: Readonly<Record<string, string[]>> = {
  Genesis: ["1 Mos"],
  Exodus: ["2 Mos"],
  Leviticus: ["3 Mos"],
  Numbers: ["4 Mos"],
  Deuteronomy: ["5 Mos"],
  Joshua: ["Jos"],
  Judges: ["Dom"],
  Ruth: ["Rut"],
  Samuel: ["Sam"],
  Kings: ["Kung"],
  Chronicles: ["Krön"],
  Ezra: ["Esra"],
  Nehemiah: ["Neh"],
  Esther: ["Est"],
  Job: ["Job"],
  Psalms: ["Ps", "Psalt"],
  Proverbs: ["Ords"],
  Ecclesiastes: ["Pred"],
  "Solomon's Song": ["Höga Visan"],
  Isaiah: ["Jes"],
  Jeremiah: ["Jer"],
  Lamentations: ["Klag"],
  Ezekiel: ["Hes"],
  Daniel: ["Dan"],
  Hosea: ["Hos"],
  Joel: ["Joel"],
  Amos: ["Amos"],
  Obadiah: ["Obad"],
  Jonah: ["Jona"],
  Micah: ["Mika"],
  Nahum: ["Nah"],
  Habakkuk: ["Hab"],
  Zephaniah: ["Sef"],
  Haggai: ["Hagg"],
  Zechariah: ["Sak"],
  Malachi: ["Mal"],
  Matthew: ["Matt"],
  Mark: ["Mark"],
  Luke: ["Luk"],
  John: ["Joh"],
  Acts: ["Apg"],
  Romans: ["Rom"],
  Corinthians: ["Kor"],
  Galatians: ["Gal"],
  Ephesians: ["Ef"],
  Philippians: ["Fil"],
  Colossians: ["Kol"],
  Thessalonians: ["Tess"],
  Timothy: ["Tim"],
  Titus: ["Tit"],
  Philemon: ["Filem"],
  Hebrews: ["Hebr"],
  James: ["Jak"],
  Peter: ["Petr"],
  Jude: ["Jud"],
  Revelation: ["Upp"],
};

const FRENCH_BASE_ABBREVIATIONS: Readonly<Record<string, string[]>> = {
  Genesis: ["Gen", "Gn"],
  Exodus: ["Ex", "Exo"],
  Leviticus: ["Lév", "Lev"],
  Numbers: ["Nb", "Nom"],
  Deuteronomy: ["Dt", "Deut"],
  Joshua: ["Jos"],
  Judges: ["Jug"],
  Ruth: ["Ruth", "Rt"],
  Samuel: ["Sam"],
  Kings: ["Rois", "Roi"],
  Chronicles: ["Chr"],
  Ezra: ["Esd"],
  Nehemiah: ["Né", "Neh"],
  Esther: ["Est"],
  Job: ["Job"],
  Psalms: ["Ps", "Psaume", "Psaumes"],
  Proverbs: ["Pr", "Prov"],
  Ecclesiastes: ["Eccl", "Qo"],
  "Solomon's Song": ["Cant", "Ct"],
  Isaiah: ["És", "Isa"],
  Jeremiah: ["Jér", "Jer"],
  Lamentations: ["Lam"],
  Ezekiel: ["Éz", "Ezek"],
  Daniel: ["Dan"],
  Hosea: ["Os"],
  Joel: ["Joël"],
  Amos: ["Am"],
  Obadiah: ["Abd"],
  Jonah: ["Jon"],
  Micah: ["Mi"],
  Nahum: ["Nah"],
  Habakkuk: ["Hab"],
  Zephaniah: ["Sop"],
  Haggai: ["Agg"],
  Zechariah: ["Zach"],
  Malachi: ["Mal"],
  Matthew: ["Matt", "Mt"],
  Mark: ["Marc", "Mc"],
  Luke: ["Luc", "Lc"],
  John: ["Jean", "Jn"],
  Acts: ["Actes", "Ac"],
  Romans: ["Rom", "Rm"],
  Corinthians: ["Cor"],
  Galatians: ["Gal"],
  Ephesians: ["Éph", "Eph"],
  Philippians: ["Phil"],
  Colossians: ["Col"],
  Thessalonians: ["Thess"],
  Timothy: ["Tim"],
  Titus: ["Tite", "Tit"],
  Philemon: ["Phm"],
  Hebrews: ["Héb", "Heb"],
  James: ["Jac", "Jc"],
  Peter: ["Pierre", "Pi"],
  Jude: ["Jude"],
  Revelation: ["Ap", "Apoc"],
};

const SWEDISH_ORDINALS = ["", "Första", "Andra", "Tredje"];
const ROMAN = ["", "I", "II", "III"];

const aliasesByFirstToken = new Map<string, BookAlias[]>();
const allAliases: BookAlias[] = [];

function addAlias(book: string, alias: string, weight: number) {
  const tokens = rawTokens(alias).map(tokenKey);
  if (tokens.length === 0) return;
  const first = tokens[0];
  if (!first) return;
  const list = aliasesByFirstToken.get(first) ?? [];
  if (list.some((entry) => entry.book === book && entry.tokens.join(" ") === tokens.join(" "))) return;
  const entry = { book, tokens, weight };
  list.push(entry);
  allAliases.push(entry);
  aliasesByFirstToken.set(first, list);
}

function withoutOrdinal(name: string) {
  return name.replace(/^(Första|Andra|Tredje)\s+/i, "");
}

for (const book of kjvBooks) {
  const swedish = swedishBibleBookNames[book.name];
  const kinyarwanda = kinyarwandaBibleBookNames[book.name];
  const french = frenchBibleBookNames[book.name];
  addAlias(book.name, book.name, 1);
  addAlias(book.name, book.name.replace(/\s+/g, ""), 0.9);
  if (swedish) {
    addAlias(book.name, swedish, 1);
    addAlias(book.name, swedish.replace(/\s+/g, ""), 0.9);
  }
  if (kinyarwanda) {
    addAlias(book.name, kinyarwanda, 0.95);
    addAlias(book.name, kinyarwanda.replace(/\s+/g, ""), 0.85);
  }
  if (french) {
    addAlias(book.name, french, 0.95);
    addAlias(book.name, french.replace(/\s+/g, ""), 0.85);
  }

  const numbered = /^([123])\s+(.+)$/.exec(book.name);
  const base = numbered?.[2] ?? book.name;
  const number = numbered ? Number(numbered[1]) : undefined;
  const englishAbbreviations = ENGLISH_BASE_ABBREVIATIONS[base] ?? [];
  const swedishAbbreviations = SWEDISH_BASE_ABBREVIATIONS[base] ?? [];
  const frenchAbbreviations = FRENCH_BASE_ABBREVIATIONS[base] ?? [];

  for (const abbreviation of englishAbbreviations) {
    addAlias(book.name, abbreviation, 0.8);
    if (number !== undefined) {
      addAlias(book.name, `${number} ${abbreviation}`, 0.9);
      addAlias(book.name, `${number}${abbreviation}`, 0.82);
      addAlias(book.name, `${ROMAN[number]} ${abbreviation}`, 0.86);
    }
  }
  for (const abbreviation of swedishAbbreviations) {
    addAlias(book.name, abbreviation, 0.8);
    if (number !== undefined) {
      addAlias(book.name, `${number} ${abbreviation}`, 0.9);
      addAlias(book.name, `${number}${abbreviation}`, 0.82);
      addAlias(book.name, `${number}:a ${abbreviation}`, 0.85);
      addAlias(book.name, `${ROMAN[number]} ${abbreviation}`, 0.86);
      addAlias(book.name, `${SWEDISH_ORDINALS[number] ?? ""} ${abbreviation}`, 0.88);
    }
  }
  for (const abbreviation of frenchAbbreviations) {
    addAlias(book.name, abbreviation, 0.8);
    if (number !== undefined) {
      addAlias(book.name, `${number} ${abbreviation}`, 0.9);
      addAlias(book.name, `${number}${abbreviation}`, 0.82);
    }
  }
  if (number !== undefined && swedish) {
    const bare = withoutOrdinal(swedish);
    addAlias(book.name, `${number} ${bare}`, 0.95);
    addAlias(book.name, `${number}${bare}`, 0.86);
    addAlias(book.name, `${number}:a ${bare}`, 0.9);
    addAlias(book.name, `${ROMAN[number]} ${bare}`, 0.9);
  }
}

function editRatio(left: string, right: string): number {
  if (!left || !right) return 0;
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = row[0] ?? 0;
    row[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = row[rightIndex] ?? 0;
      const cost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      row[rightIndex] = Math.min((row[rightIndex] ?? 0) + 1, (row[rightIndex - 1] ?? 0) + 1, diagonal + cost);
      diagonal = above;
    }
  }
  const distance = row[right.length] ?? Math.max(left.length, right.length);
  return 1 - distance / Math.max(1, left.length, right.length);
}

export type BookMatch = { book: string; tokenLength: number; startIndex: number; weight: number };

/** Best book-name matches starting at any token in the line. */
export function matchBookAliases(tokens: readonly string[]): BookMatch[] {
  const normalized = tokens.map(tokenKey);
  const found = new Map<string, BookMatch>();
  for (let index = 0; index < normalized.length; index += 1) {
    const candidates = aliasesByFirstToken.get(normalized[index] ?? "");
    if (!candidates) continue;
    for (const candidate of candidates) {
      if (candidate.tokens.length > normalized.length - index) continue;
      let matches = true;
      for (let offset = 0; offset < candidate.tokens.length; offset += 1) {
        if (normalized[index + offset] !== candidate.tokens[offset]) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;
      const previous = found.get(candidate.book);
      const next: BookMatch = { book: candidate.book, tokenLength: candidate.tokens.length, startIndex: index, weight: candidate.weight };
      if (!previous || next.tokenLength > previous.tokenLength || (next.tokenLength === previous.tokenLength && next.weight > previous.weight)) {
        found.set(candidate.book, next);
      }
    }
  }
  return [...found.values()].sort((left, right) => right.tokenLength - left.tokenLength || right.weight - left.weight);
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
 * Allows one OCR mistake in a long book name, e.g. "PSALTARE" for "PSALTAREN".
 * Short aliases are never fuzzy-matched, which keeps PS/Ps from matching prose.
 */
export function matchBookAliasesFuzzy(tokens: readonly string[]): BookMatch[] {
  const normalized = tokens.map(tokenKey);
  const found = new Map<string, BookMatch>();
  for (const candidate of allAliases) {
    if (candidate.tokens.join("").length < 5) continue;
    for (let startIndex = 0; startIndex <= Math.min(1, normalized.length - candidate.tokens.length); startIndex += 1) {
      if (candidate.tokens.length > normalized.length - startIndex) continue;
      let edits = 0;
      let matches = true;
      for (let offset = 0; offset < candidate.tokens.length; offset += 1) {
        const actual = normalized[startIndex + offset] ?? "";
        const expected = candidate.tokens[offset] ?? "";
        if (actual === expected) continue;
        if (actual.length < 4 || expected.length < 4 || !withinOneEdit(actual, expected)) {
          matches = false;
          break;
        }
        edits += 1;
        if (edits > 1) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;
      const previous = found.get(candidate.book);
      const next: BookMatch = {
        book: candidate.book,
        tokenLength: candidate.tokens.length,
        startIndex,
        weight: candidate.weight * 0.75,
      };
      if (!previous || next.tokenLength > previous.tokenLength || (next.tokenLength === previous.tokenLength && next.weight > previous.weight)) {
        found.set(candidate.book, next);
      }
    }
  }
  return [...found.values()].sort((left, right) => right.tokenLength - left.tokenLength || right.weight - left.weight);
}

/**
 * Last-resort book match for badly read decorative type, e.g. "lclesinatas"
 * for Ecclesiastes. It only accepts a clear winner, so ordinary prose words
 * do not turn into book names.
 */
export function matchBookAliasesApproximate(tokens: readonly string[]): BookMatch[] {
  const normalized = tokens.map(tokenKey);
  const found = new Map<string, BookMatch>();
  for (let startIndex = 0; startIndex <= Math.min(1, normalized.length - 1); startIndex += 1) {
    const actual = normalized[startIndex] ?? "";
    if (actual.length < 6) continue;
    const ranked = new Map<string, number>();
    for (const candidate of allAliases) {
      const expected = candidate.tokens.join("");
      if (expected.length < 6) continue;
      const ratio = editRatio(actual, expected);
      if (ratio > (ranked.get(candidate.book) ?? 0)) ranked.set(candidate.book, ratio);
    }
    const sorted = [...ranked.entries()].sort((left, right) => right[1] - left[1]);
    const [book, ratio] = sorted[0] ?? [];
    const runnerUp = sorted[1]?.[1] ?? 0;
    if (book && ratio !== undefined && ratio >= 0.56 && ratio - runnerUp >= 0.05) {
      found.set(book, { book, tokenLength: 1, startIndex, weight: 0.55 });
    }
  }
  return [...found.values()];
}

function chapterExists(book: string, chapter: number) {
  const canonical = kjvBooks.find((item) => item.name === book);
  return Boolean(canonical?.chapters.includes(chapter));
}

function numberFromToken(token: string): { chapter: number; verse?: number } | undefined {
  const match = /^(\d{1,3})(?:[:.](\d{1,3}))?[.:]?$/.exec(token);
  if (!match) return undefined;
  const chapter = Number(match[1]);
  const verse = match[2] ? Number(match[2]) : undefined;
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > 150) return undefined;
  return { chapter, verse };
}

/**
 * OCR often drops the colon in "2:9" and leaves "29". When the whole number
 * is not a valid chapter for this book, try it as chapter + verse.
 */
function numberFromTokenForBook(token: string, book: string): { chapter: number; verse?: number } | undefined {
  const parsed = numberFromToken(token);
  if (parsed && chapterExists(book, parsed.chapter)) return parsed;

  // Try every split of a compact "311" as chapter + verse. The valid split for
  // the book wins, so Ecclesiastes gets 3:11 and John gets 3:16.
  if (/^\d{2,4}$/.test(token)) {
    const candidates: Array<{ chapter: number; verse: number }> = [];
    for (let split = 1; split < token.length; split += 1) {
      const chapter = Number(token.slice(0, split));
      const verse = Number(token.slice(split));
      const verseCount = verseCountForChapter(book, chapter, "kjv");
      if (chapterExists(book, chapter) && verse >= 1 && (verseCount === 0 || verse <= verseCount)) {
        candidates.push({ chapter, verse });
      }
    }
    const best = candidates.sort((left, right) => right.chapter - left.chapter)[0];
    if (best) return best;
  }
  return parsed;
}

function isMarginal(line: ScanLine) {
  return line.box.y < 0.26 || line.box.y + line.box.height > 0.84;
}

function matchCustomHeader(line: ScanLine, customAliases: Readonly<Record<string, string>> | undefined) {
  if (!customAliases) return undefined;
  const folded = rawTokens(line.text).map(tokenKey).join(" ");
  if (!folded) return undefined;
  for (const [key, book] of Object.entries(customAliases)) {
    if (key && book && folded.includes(key)) return { book, tokenLength: key.split(" ").filter(Boolean).length };
  }
  return undefined;
}

/**
 * Finds running heads such as "FILIPPERBREVET 4", "Fil 4:13" or a large
 * chapter number paired with a book name in the opposite margin.
 */
export function findHeaderCandidates(
  lines: readonly ScanLine[],
  customAliases?: Readonly<Record<string, string>>,
): ScanHeader[] {
  const output: ScanHeader[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line) continue;
    // OCR often glues the chapter to the book name ("PSALTAREN2") or the
    // book number to the name ("1Cointhians 29").
    const tokens = rawTokens(line.text).flatMap((token) => {
      const numbered = /^([123])(\p{L}{3,}?)(\d{1,3}(?::\d{1,3})?)?$/u.exec(token);
      if (numbered) {
        return [numbered[1] ?? "", numbered[2] ?? "", ...(numbered[3] ? [numbered[3]] : [])].filter(Boolean);
      }
      const attached = /^(\p{L}{3,}?)(\d{1,3}(?::\d{1,3})?)$/u.exec(token);
      return attached ? [attached[1] ?? token, attached[2] ?? ""].filter(Boolean) : [token];
    });
    // A running head is a short label, never a line of running prose. This is
    // what keeps a close-up of Psalm 2 from reading "2 Kungarna ..." as 2 Kings.
    if (tokens.length === 0 || tokens.length > 5) continue;
    const last = tokens[tokens.length - 1] ?? "";
    if (/[.!?,;:]$/.test(last) && !/\d$/.test(last)) continue;

    const customBook = matchCustomHeader(line, customAliases);
    let matches = customBook
      ? [{ book: customBook.book, tokenLength: customBook.tokenLength, startIndex: 0, weight: 1 }]
      : matchBookAliases(tokens);
    if (!customBook && matches.length === 0) matches = matchBookAliasesFuzzy(tokens);
    if (!customBook && matches.length === 0) matches = matchBookAliasesApproximate(tokens);
    if (matches.length === 0) continue;

    for (const match of matches) {
      // The book name must be at the start, or directly after a leading number.
      if (match.startIndex > 1) continue;

      let chapter: number | undefined;
      let verse: number | undefined;
      let chapterIndex = -1;

      for (let index = match.startIndex + match.tokenLength; index < tokens.length; index += 1) {
        const parsed = numberFromTokenForBook(tokens[index] ?? "", match.book);
        if (parsed && chapterExists(match.book, parsed.chapter)) {
          chapter = parsed.chapter;
          verse = parsed.verse;
          chapterIndex = index;
          break;
        }
      }
      if (chapter === undefined) {
        for (let index = 0; index < match.startIndex; index += 1) {
          const parsed = numberFromTokenForBook(tokens[index] ?? "", match.book);
          if (parsed && chapterExists(match.book, parsed.chapter)) {
            chapter = parsed.chapter;
            verse = parsed.verse;
            chapterIndex = index;
            break;
          }
        }
      }
      // A header must carry its chapter; a book name alone is too weak to trust.
      if (chapter === undefined) continue;

      // Everything after the book name must be a page number or empty. A body
      // line that continues with words is not a running head.
      const tailStart = Math.max(match.startIndex + match.tokenLength, chapterIndex + 1);
      const tail = tokens.slice(tailStart);
      if (tail.some((token) => !numberFromToken(token))) continue;

      const marginal = isMarginal(line);
      let score = 0.55;
      if (match.weight >= 0.95 || match.tokenLength >= 2) score += 0.15;
      if (marginal) score += 0.15;
      if (verse !== undefined) score += 0.05;
      if (match.startIndex === 0) score += 0.1;

      output.push({
        book: match.book,
        chapter,
        verse,
        rawText: line.text,
        lineIndex,
        score: Math.max(0.3, Math.min(1, score)),
      });
    }
  }

  const best = new Map<string, ScanHeader>();
  for (const candidate of output) {
    const key = `${candidate.book}|${candidate.chapter ?? "?"}`;
    const previous = best.get(key);
    if (!previous || candidate.score > previous.score) best.set(key, candidate);
  }
  return [...best.values()].sort((left, right) => left.lineIndex - right.lineIndex);
}

/**
 * A page title such as "Psaltaren" without a chapter. It still tells us which
 * book the whole photo belongs to, which is enough to keep a study Bible page
 * from drifting into an unrelated book.
 */
export function findBookTitle(lines: readonly ScanLine[]): { book: string; lineIndex: number } | undefined {
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line || line.box.y > 0.18) continue;
    const tokens = rawTokens(line.text);
    if (tokens.length === 0 || tokens.length > 3) continue;
    const match = matchBookAliases(tokens).find(
      (candidate) => candidate.startIndex === 0 && candidate.tokenLength === tokens.length,
    );
    if (match) return { book: match.book, lineIndex };
  }
  return undefined;
}

/** Best guess at a running head the alias table does not know yet. */
export function findUnknownHeader(lines: readonly ScanLine[]): { text: string; chapter?: number } | undefined {
  for (const line of lines) {
    if (!isMarginal(line)) continue;
    const tokens = rawTokens(line.text);
    if (tokens.length === 0 || tokens.length > 4) continue;
    const letters = tokens.filter((token) => /^\p{L}{2,}$/u.test(token));
    if (letters.length === 0) continue;
    if (matchBookAliases(tokens).length > 0) continue;
    if (tokens.every((token) => numberFromToken(token))) continue;
    const number = tokens.map(numberFromToken).find(Boolean);
    return { text: line.text.trim(), chapter: number?.chapter };
  }
  return undefined;
}
