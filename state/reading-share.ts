import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as FirebaseDatabase from "firebase/database";
import AsyncStorage from "@/state/encryption/local-storage";
import { database } from "@/state/store/firebase";
import { useCommunityPresence } from "@/state/presence";
import type { BiblePosition, BibleVersionId } from "@/features/bible-kjv";
import {
  deriveGroupReading,
  parseReadingSharePreference,
  READING_HEARTBEAT_MS,
  READING_SETTLE_MS,
  type ReadingEntry,
  type ReadingScope,
  type ReadingSharePreference,
  type ReadingShareScope,
} from "@/state/reading-model";

export type { ReadingShareScope } from "@/state/reading-model";

const shareStoragePrefix = "koino.readingShare";

function shareStorageKey(userId: string) {
  return `${shareStoragePrefix}.${userId}`;
}

export function groupReadingPath(groupId: string, userId: string) {
  return `groupReading/${groupId}/${userId}`;
}

export function readingSharePreferencePath(userId: string) {
  return `readingPreferences/${userId}`;
}

function parseStoredReadingSharePreference(value: string | null): ReadingSharePreference | undefined {
  if (!value) return undefined;
  try {
    return parseReadingSharePreference(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function serializeReadingSharePreference(preference: ReadingSharePreference) {
  return JSON.stringify(preference);
}

async function fetchReadingSharePreference(userId: string) {
  const snapshot = await FirebaseDatabase.get(
    FirebaseDatabase.ref(database, readingSharePreferencePath(userId)),
  );
  return parseReadingSharePreference(snapshot.val());
}

/**
 * Saves the newest choice. The transaction keeps a record written on another
 * device when it is newer, so two devices can never move the setting backwards.
 */
async function saveReadingSharePreference(userId: string, candidate: ReadingSharePreference) {
  const result = await FirebaseDatabase.runTransaction(
    FirebaseDatabase.ref(database, readingSharePreferencePath(userId)),
    (currentValue) => {
      const current = parseReadingSharePreference(currentValue);
      if (current && current.updatedAt >= candidate.updatedAt) return;
      return candidate;
    },
    { applyLocally: false },
  );
  return parseReadingSharePreference(result.snapshot.val());
}

function listenForReadingSharePreference(
  userId: string,
  onChange: (preference: ReadingSharePreference | undefined) => void,
  onError: (error: Error) => void,
) {
  return FirebaseDatabase.onValue(
    FirebaseDatabase.ref(database, readingSharePreferencePath(userId)),
    (snapshot) => onChange(parseReadingSharePreference(snapshot.val())),
    onError,
  );
}

function readingPlatform() {
  if (Platform.OS === "ios" || Platform.OS === "android") return Platform.OS;
  return "web";
}

/**
 * The member's sharing choice, saved in the database per account. The last
 * option they picked (off, chapter or verse) comes back on every device and
 * after every restart; the on-device copy is only a cache for the first paint
 * and for offline use.
 */
export function useReadingShareSetting(groupId?: string, userId?: string, groupIds?: readonly string[]) {
  const [scope, setScopeState] = useState<ReadingShareScope>("off");
  const localRef = useRef<ReadingSharePreference | undefined>(undefined);
  const groupsRef = useRef<readonly string[] | undefined>(groupIds);
  groupsRef.current = groupIds;

  useEffect(() => {
    let active = true;
    let stopCloud: (() => void) | undefined;
    let stopConnection: (() => void) | undefined;
    setScopeState("off");
    localRef.current = undefined;
    if (!userId) return () => { active = false; };

    const key = shareStorageKey(userId);
    const apply = (preference: ReadingSharePreference) => {
      localRef.current = preference;
      setScopeState(preference.scope);
      void AsyncStorage.setItem(key, serializeReadingSharePreference(preference)).catch(() => undefined);
    };

    const reconcile = (cloud: ReadingSharePreference | undefined) => {
      if (!active) return;
      const local = localRef.current;
      if (cloud && (!local || cloud.updatedAt >= local.updatedAt)) {
        apply(cloud);
        return;
      }
      if (local && (!cloud || local.updatedAt > cloud.updatedAt)) {
        void saveReadingSharePreference(userId, local).then((saved) => {
          if (saved && active) apply(saved);
        }).catch(() => undefined);
      }
    };

    void AsyncStorage.getItem(key).then(async (value) => {
      if (!active) return;
      const stored = parseStoredReadingSharePreference(value);
      if (stored) apply(stored);

      // The database copy wins when it is at least as new as the cache; a newer
      // cache (an offline choice) is pushed instead of being overwritten.
      try {
        reconcile(await fetchReadingSharePreference(userId));
      } catch {
        // Offline: the cached setting stands until the listener or a reconnect.
      }
      if (!active) return;

      stopCloud = listenForReadingSharePreference(userId, reconcile, () => undefined);
      stopConnection = FirebaseDatabase.onValue(
        FirebaseDatabase.ref(database, ".info/connected"),
        (snapshot) => {
          if (!active || snapshot.val() !== true) return;
          const local = localRef.current;
          if (local) reconcile(undefined);
        },
        () => undefined,
      );
    });

    return () => {
      active = false;
      stopCloud?.();
      stopConnection?.();
    };
  }, [userId]);

  const setScope = useCallback((next: ReadingShareScope) => {
    const previous = localRef.current;
    const preference: ReadingSharePreference = {
      scope: next,
      updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1),
    };
    localRef.current = preference;
    setScopeState(next);
    if (userId) {
      void AsyncStorage.setItem(shareStorageKey(userId), serializeReadingSharePreference(preference)).catch(() => undefined);
      void saveReadingSharePreference(userId, preference).catch(() => undefined);
    }
    if (next === "off" && userId) {
      // Turning sharing off must remove every published record, not merely
      // hide them. The current community is always included.
      const ids = new Set<string>(groupsRef.current ?? []);
      if (groupId) ids.add(groupId);
      for (const id of ids) {
        void FirebaseDatabase.remove(
          FirebaseDatabase.ref(database, groupReadingPath(id, userId)),
        ).catch(() => undefined);
      }
    }
  }, [groupId, userId]);

  return { scope, setScope };
}

/**
 * Publishes the reader's live position while they are in the Bible and chose to
 * share. One record per member per community, overwritten in place. Nothing is
 * written in the background, and the record is left to expire rather than
 * pretending the member is still reading.
 */
export function useReadingPublisher({
  enabled = true,
  groupId,
  userId,
  position,
  versionId,
  scope,
}: {
  enabled?: boolean;
  groupId?: string;
  userId?: string;
  position: BiblePosition;
  versionId: BibleVersionId;
  scope: ReadingShareScope;
}) {
  const latest = useRef({ groupId, userId, position, versionId, scope });
  latest.current = { groupId, userId, position, versionId, scope };
  const published = useRef({ at: 0, key: "" });
  const trailing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    // A preloaded or background tab must not announce the reader's last place.
    if (!enabled || !groupId || !userId || scope === "off") return undefined;
    let disposed = false;

    const write = () => {
      if (disposed) return;
      const current = latest.current;
      if (!current.groupId || !current.userId || current.scope === "off") return;
      if (AppState.currentState !== "active") return;

      const chapterOnly = current.scope === "chapter";
      const key = [
        current.versionId,
        current.position.book,
        current.position.chapter,
        chapterOnly ? 0 : current.position.verse,
        current.scope,
      ].join(":");
      const now = Date.now();
      if (key === published.current.key && now - published.current.at < READING_HEARTBEAT_MS - 2000) return;

      // A fast page turn must not become a write per verse: hold a changed
      // position until the minimum gap passes, then publish the latest one.
      const wait = 6000 - (now - published.current.at);
      if (key !== published.current.key && wait > 0) {
        clearTimeout(trailing.current);
        trailing.current = setTimeout(write, wait);
        return;
      }

      published.current = { at: now, key };
      void FirebaseDatabase.set(
        FirebaseDatabase.ref(database, groupReadingPath(current.groupId, current.userId)),
        {
          at: FirebaseDatabase.serverTimestamp(),
          book: current.position.book,
          chapter: current.position.chapter,
          // A chapter-level choice never sends a verse at all.
          verse: chapterOnly ? null : current.position.verse,
          scope: current.scope,
          versionId: current.versionId,
          platform: readingPlatform(),
        },
      ).catch(() => undefined);
    };

    // The visible verse settles after a short pause; the heartbeat keeps a long
    // uninterrupted read (and a reconnect) fresh without extra writes.
    const settle = setTimeout(write, READING_SETTLE_MS);
    const heartbeat = setInterval(write, READING_HEARTBEAT_MS);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") write();
    });

    return () => {
      disposed = true;
      clearTimeout(settle);
      clearTimeout(trailing.current);
      trailing.current = undefined;
      clearInterval(heartbeat);
      subscription.remove();
    };
  }, [
    enabled,
    groupId,
    userId,
    scope,
    versionId,
    position.book,
    position.chapter,
    position.verse,
  ]);
}

/**
 * Reads the live reading positions for one community. The presence hook owns
 * the clock, so a member disappears on the same tick the community sees them
 * go inactive.
 */
export function useGroupReading(groupId?: string) {
  const [snapshot, setSnapshot] = useState<unknown>(null);
  const { now, presence } = useCommunityPresence(groupId);

  useEffect(() => {
    setSnapshot(null);
    if (!groupId) return undefined;
    return FirebaseDatabase.onValue(
      FirebaseDatabase.ref(database, `groupReading/${groupId}`),
      (value) => setSnapshot(value.val()),
      () => setSnapshot(null),
    );
  }, [groupId]);

  const entries: ReadingEntry[] = useMemo(
    () => deriveGroupReading(snapshot, presence, now),
    [snapshot, presence, now],
  );

  return { entries, now, presence };
}
