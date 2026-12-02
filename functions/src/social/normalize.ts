import { HttpsError } from "firebase-functions/v2/https";

const COMBINING = /[\u0300-\u036f]/g;
const SPECIAL_LETTERS: Record<string, string> = {
  ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ß: "ss", æ: "ae", œ: "oe", ı: "i",
};

export const RESERVED_NICKNAMES = new Set([
  "admin", "administrator", "koino", "support", "help", "moderator", "mod", "system",
  "official", "team", "security", "staff", "owner", "creator", "root", "null", "undefined",
  "jesus", "bible", "church", "god", "prayer", "leader", "pastor",
]);

/** NFKD, diacritics stripped, lowercase, single spaces. `Åsa` becomes `asa`. */
export function foldName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(COMBINING, "")
    .toLowerCase()
    .replace(/[øłđðþßæœı]/g, (letter) => SPECIAL_LETTERS[letter] ?? letter)
    .replace(/[^a-z0-9' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** RTDB keys cannot contain . # $ [ ] / — the nickname dot is stored as ~. */
export function tokenKey(token: string): string {
  return token.replace(/\./g, "~");
}

/** The nickname reservation key uses the same encoding as its tokens. */
export function nicknameKey(nickname: string): string {
  return tokenKey(nickname);
}

function prefixes(word: string): string[] {
  const values: string[] = [];
  for (let length = 3; length <= Math.min(word.length, 12); length += 1) values.push(word.slice(0, length));
  return values;
}

/**
 * The searchable tokens for one person: word prefixes of three or more
 * characters, the full folded name, and the handle with its prefixes.
 */
export function searchTokensFor(name: string, nickname: string): string[] {
  const folded = foldName(name);
  const tokens = new Set<string>();
  if (folded) {
    tokens.add(folded);
    for (const word of folded.split(" ")) {
      if (word.length < 3) continue;
      for (const token of prefixes(word)) tokens.add(token);
    }
  }
  const handle = nickname.trim().toLowerCase();
  if (handle) {
    tokens.add(handle);
    const handleWords = handle.split(/[._]/).filter(Boolean);
    for (const word of [handle, ...handleWords]) {
      if (word.length < 3) continue;
      for (const token of prefixes(word)) tokens.add(token);
    }
  }
  return [...tokens].map(tokenKey);
}

export function queryTokens(query: string): string[] {
  const folded = foldName(query);
  const tokens = new Set<string>();
  if (!folded) return [];
  tokens.add(tokenKey(folded));
  for (const word of folded.split(" ")) {
    if (word.length >= 3) tokens.add(tokenKey(word));
  }
  return [...tokens].slice(0, 3);
}

export function normalizeNickname(value: unknown): string {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw.length < 3 || raw.length > 20) throw new HttpsError("invalid-argument", "NICKNAME_INVALID");
  if (!/^[a-z][a-z0-9._]*[a-z0-9]$/.test(raw)) throw new HttpsError("invalid-argument", "NICKNAME_INVALID");
  if (raw.includes("..")) throw new HttpsError("invalid-argument", "NICKNAME_INVALID");
  if (RESERVED_NICKNAMES.has(raw)) throw new HttpsError("invalid-argument", "NICKNAME_INVALID");
  return raw;
}

export function validateFullName(value: unknown): string {
  const raw = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (raw.length < 2 || raw.length > 80) throw new HttpsError("invalid-argument", "NAME_INVALID");
  if (!/^[\p{L}\p{M}][\p{L}\p{M}' -]*$/u.test(raw)) throw new HttpsError("invalid-argument", "NAME_INVALID");
  if (raw.split(" ").filter(Boolean).length < 2) throw new HttpsError("invalid-argument", "NAME_INVALID");
  return raw;
}
