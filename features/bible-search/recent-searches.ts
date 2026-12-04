import AsyncStorage from "@/state/encryption/local-storage";

const MAX_RECENT = 8;

function storageKey(userId?: string) {
  return `koino.search.recent.${userId ?? "guest"}`;
}

/** Local-only query history, scoped to the signed-in account or guest. */
export async function loadRecentSearches(userId?: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.trim().length >= 2).slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

export async function rememberSearch(query: string, userId?: string): Promise<void> {
  const value = query.trim();
  if (value.length < 2) return;
  try {
    const current = await loadRecentSearches(userId);
    const next = [value, ...current.filter((item) => item.toLocaleLowerCase("sv") !== value.toLocaleLowerCase("sv"))].slice(0, MAX_RECENT);
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Search still works when storage is unavailable.
  }
}
