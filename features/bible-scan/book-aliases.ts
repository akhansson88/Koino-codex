import { kjvBooks } from "@/features/bible-canon";
import { kinyarwandaBibleBookNames, swedishBibleBookNames } from "@/features/bible-book-names";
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

const SWEDISH_ORDINALS = ["", "Första", "Andra", "Tredje"];
const ROMAN = ["", "I", "II", "III"];

const aliasesByFirstToken = new Map<string, BookAlias[]>();

function addAlias(book: string, alias: string, weight: number) {
  const tokens = rawTokens(alias).map(tokenKey);
  if (tokens.length === 0) return;
  const first = tokens[0];
  if (!first) return;
  const list = aliasesByFirstToken.get(first) ?? [];
  if (list.some((entry) => entry.book === book && entry.tokens.join(" ") === tokens.join(" "))) return;
  list.push({ book, tokens, weight });
  aliasesByFirstToken.set(first, list);
}

function withoutOrdinal(name: string) {
  return name.replace(/^(Första|Andra|Tredje)\s+/i, "");
}

for (const book of kjvBooks) {
  const swedish = swedishBibleBookNames[book.name];
  const kinyarwanda = kinyarwandaBibleBookNames[book.name];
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

  const numbered = /^([123])\s+(.+)$/.exec(book.name);
  const base = numbered?.[2] ?? book.name;
  const number = numbered ? Number(numbered[1]) : undefined;
  const englishAbbreviations = ENGLISH_BASE_ABBREVIATIONS[base] ?? [];
  const swedishAbbreviations = SWEDISH_BASE_ABBREVIATIONS[base] ?? [];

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
  if (number !== undefined && swedish) {
    const bare = withoutOrdinal(swedish);
    addAlias(book.name, `${number} ${bare}`, 0.95);
    addAlias(book.name, `${number}${bare}`, 0.86);
    addAlias(book.name, `${number}:a ${bare}`, 0.9);
    addAlias(book.name, `${ROMAN[number]} ${bare}`, 0.9);
  }
}

export type BookMatch = { book: string; tokenLength: number; weight: number };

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
      const next: BookMatch = { book: candidate.book, tokenLength: candidate.tokens.length, weight: candidate.weight };
      if (!previous || next.tokenLength > previous.tokenLength || (next.tokenLength === previous.tokenLength && next.weight > previous.weight)) {
        found.set(candidate.book, next);
      }
    }
  }
  return [...found.values()].sort((left, right) => right.tokenLength - left.tokenLength || right.weight - left.weight);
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
  const marginalNumbers: Array<{ lineIndex: number; chapter: number; verse?: number; score: number }> = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line) continue;
    const tokens = rawTokens(line.text);
    if (tokens.length === 0) continue;
    const compactNumber = tokens.length === 1 ? numberFromToken(tokens[0] ?? "") : undefined;
    if (compactNumber && isMarginal(line)) {
      marginalNumbers.push({ lineIndex, chapter: compactNumber.chapter, verse: compactNumber.verse, score: 0.35 });
    }
    if (tokens.length > 7 && !isMarginal(line)) continue;

    const customBook = matchCustomHeader(line, customAliases);
    const matches = customBook
      ? [{ book: customBook.book, tokenLength: customBook.tokenLength, weight: 1 }]
      : matchBookAliases(tokens);
    if (matches.length === 0) continue;

    for (const match of matches) {
      let chapter: number | undefined;
      let verse: number | undefined;

      // The chapter number can sit before or after the book name ("4 FILIPPERBREVET").
      for (let index = match.tokenLength; index < tokens.length; index += 1) {
        const parsed = numberFromToken(tokens[index] ?? "");
        if (parsed && chapterExists(match.book, parsed.chapter)) {
          chapter = parsed.chapter;
          verse = parsed.verse;
          break;
        }
      }
      if (chapter === undefined) {
        for (let index = 0; index < Math.min(2, tokens.length); index += 1) {
          const parsed = numberFromToken(tokens[index] ?? "");
          if (parsed && chapterExists(match.book, parsed.chapter)) {
            chapter = parsed.chapter;
            verse = parsed.verse;
            break;
          }
        }
      }

      // A book name on one line and a large chapter number on the next/previous line.
      if (chapter === undefined) {
        for (const offset of [1, -1, 2, -2]) {
          const neighbour = lines[lineIndex + offset];
          if (!neighbour) continue;
          const neighbourTokens = rawTokens(neighbour.text);
          if (neighbourTokens.length > 3) continue;
          for (const token of neighbourTokens) {
            const parsed = numberFromToken(token);
            if (parsed && chapterExists(match.book, parsed.chapter)) {
              chapter = parsed.chapter;
              verse = parsed.verse;
              break;
            }
          }
          if (chapter !== undefined) break;
        }
      }

      const marginal = isMarginal(line);
      let score = 0.45;
      if (match.weight >= 0.95 || match.tokenLength >= 2) score += 0.2;
      if (chapter !== undefined) score += 0.15;
      if (marginal) score += 0.12;
      if (verse !== undefined) score += 0.05;
      if (tokens.length > 7) score -= 0.25;
      score = Math.max(0.1, Math.min(1, score));

      output.push({
        book: match.book,
        chapter,
        verse,
        rawText: line.text,
        lineIndex,
        score: chapter === undefined ? score * 0.35 : score,
      });
    }
  }

  // Pair a lone marginal chapter number with a lone marginal book name.
  if (marginalNumbers.length > 0) {
    const bookOnly = output.filter((candidate) => candidate.score < 0.5);
    if (bookOnly.length === 1) {
      for (const number of marginalNumbers) {
        const book = bookOnly[0];
        if (!book || !chapterExists(book.book, number.chapter)) continue;
        output.push({
          book: book.book,
          chapter: number.chapter,
          verse: number.verse,
          rawText: `${book.rawText} ${number.chapter}`,
          lineIndex: Math.min(book.lineIndex, number.lineIndex),
          score: 0.52,
        });
      }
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
