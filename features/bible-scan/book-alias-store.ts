import AsyncStorage from "@/state/encryption/local-storage";
import { fold } from "./text";

const STORAGE_KEY = "koino.bibleScan.bookAliases";

export type CustomBookAliases = Record<string, string>;

export async function loadCustomBookAliases(): Promise<CustomBookAliases> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const output: CustomBookAliases = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof key === "string" && typeof value === "string" && key && value) output[key] = value;
    }
    return output;
  } catch {
    return {};
  }
}

/**
 * Remembers one printed running head for a book so a Bible whose language the
 * app does not ship can still be used after the reader points it out once.
 */
export async function saveCustomBookAlias(headerText: string, book: string): Promise<CustomBookAliases> {
  const aliases = await loadCustomBookAliases();
  const key = fold(headerText);
  if (!key) return aliases;
  aliases[key] = book;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(aliases));
  return aliases;
}
