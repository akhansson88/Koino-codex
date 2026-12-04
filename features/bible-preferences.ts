import AsyncStorage from "@/state/encryption/local-storage";
import { useEffect, useState } from "react";

import { parseBibleHistory } from "@/features/bible-history";
import { isBibleVersionId, type BibleVersionId } from "@/features/bible-versions";
import type { AppLanguage } from "@/ui/localization";

export const defaultBibleVersionId: BibleVersionId = "reformationsbibeln2026";

/**
 * The reader follows the interface language on a fresh install. A Swedish
 * reader starts in Reformationsbibeln 2026 and an English reader in KJV; an
 * existing explicit choice is always kept.
 */
export function defaultBibleVersionForLanguage(language?: AppLanguage): BibleVersionId {
  return language === "sv" ? "reformationsbibeln2026" : language ? "kjv" : defaultBibleVersionId;
}

export function readerStorageKey(userId?: string) {
  return userId ? `koino.bibleReader.${userId}` : undefined;
}

export function bibleVersionFromStoredPreferences(value: string | null, language?: AppLanguage): BibleVersionId {
  if (!value) return defaultBibleVersionForLanguage(language);

  try {
    const parsed = JSON.parse(value) as { bibleVersionId?: unknown } | null;
    return isBibleVersionId(parsed?.bibleVersionId) ? parsed.bibleVersionId : defaultBibleVersionForLanguage(language);
  } catch {
    return defaultBibleVersionForLanguage(language);
  }
}

export function hasRecordedBibleReadingPosition(value: string | null) {
  if (!value) return false;
  try {
    const parsed = JSON.parse(value) as { bibleVersionId?: unknown; history?: unknown } | null;
    if (!isBibleVersionId(parsed?.bibleVersionId)) return false;
    const history = parseBibleHistory(parsed.history, parsed.bibleVersionId);
    // A single position can come from reader initialization, even on a fresh account.
    return Boolean(history && history.entries.length > 1);
  } catch {
    return false;
  }
}

const listeners = new Set<(versionId: BibleVersionId) => void>();

export function notifyBibleVersionPreferenceChanged(versionId: BibleVersionId) {
  listeners.forEach((listener) => listener(versionId));
}

export function usePreferredBibleVersion(userId?: string, language?: AppLanguage): BibleVersionId {
  const [versionId, setVersionId] = useState<BibleVersionId>(defaultBibleVersionId);
  const storageKey = readerStorageKey(userId);

  useEffect(() => {
    let active = true;

    if (!storageKey) {
      setVersionId(defaultBibleVersionForLanguage(language));
      return () => {
        active = false;
      };
    }

    void AsyncStorage.getItem(storageKey).then((value) => {
      if (active) setVersionId(bibleVersionFromStoredPreferences(value, language));
    });

    return () => {
      active = false;
    };
  }, [storageKey, language]);

  useEffect(() => {
    const listener = (nextVersionId: BibleVersionId) => setVersionId(nextVersionId);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return versionId;
}
