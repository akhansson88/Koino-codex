import AsyncStorage from "@/state/encryption/local-storage";
import { buildBiblePlanDays, planCompletionStatus, todayDateKey } from "@/features/bible-plans";
import { addPlanDays, isPlanDate, rescheduleBiblePlan } from "@/state/bible-plan-schedule";
import { biblePlanProgressUpdates, preserveBiblePlanProgress } from "@/state/bible-plan-progress";
import { createBookmarkCollectionId, ribbonStorageId, sortBookmarkCollections, sortRibbons } from "@/state/bookmarks";
import { openFast } from "@/state/fasting";
import { buildFastPlan, fastPlanPhase } from "@/state/fasting-plan";
import { fastNeedsSafety } from "@/state/fasting-modes";
import { savedVerseIdentity, savedVerseStorageId } from "@/state/saved-verses";
import { normalizePostKind } from "@/state/product";
import {
  actionVerses,
  bibleReferenceStorageId,
  defaultBibleHighlightColors,
  highlightColorLabel,
  id,
  isBibleHighlightColor,
  normalizeHighlightColor,
  now,
} from "@/state/store/helpers";
import type { Action } from "@/state/store/types";
import type {
  BibleHighlight,
  BibleHighlightPaletteColor,
  BiblePlan,
  BibleRibbon,
  BookmarkCollection,
  Fast,
  JournalEntry,
  SavedVerse,
} from "@/state/types";

/** The local-only account a signed-out reader writes to. */
export const GUEST_USER_ID = "guest";

const guestDataKey = "koino.guestData.v1";

export type GuestData = {
  version: 1;
  journalEntries: JournalEntry[];
  savedVerses: SavedVerse[];
  bookmarkCollections: BookmarkCollection[];
  bibleRibbons: BibleRibbon[];
  bibleHighlights: BibleHighlight[];
  bibleHighlightColors: BibleHighlightPaletteColor[];
  biblePlans: BiblePlan[];
  fasts: Fast[];
};

export function emptyGuestData(): GuestData {
  const timestamp = now();
  return {
    version: 1,
    journalEntries: [],
    savedVerses: [],
    bookmarkCollections: [],
    bibleRibbons: [],
    bibleHighlights: [],
    bibleHighlightColors: defaultBibleHighlightColors.map((color) => ({
      ...color,
      createdAt: timestamp,
      updatedAt: timestamp,
    })),
    biblePlans: [],
    fasts: [],
  };
}

function list(value: unknown) {
  return Array.isArray(value) ? value : [];
}

export async function readGuestData(): Promise<GuestData> {
  const empty = emptyGuestData();
  try {
    const raw = await AsyncStorage.getItem(guestDataKey);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<GuestData> | null;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return empty;
    return {
      version: 1,
      journalEntries: list(parsed.journalEntries) as JournalEntry[],
      savedVerses: list(parsed.savedVerses) as SavedVerse[],
      bookmarkCollections: list(parsed.bookmarkCollections) as BookmarkCollection[],
      bibleRibbons: list(parsed.bibleRibbons) as BibleRibbon[],
      bibleHighlights: list(parsed.bibleHighlights) as BibleHighlight[],
      bibleHighlightColors: list(parsed.bibleHighlightColors).length
        ? list(parsed.bibleHighlightColors) as BibleHighlightPaletteColor[]
        : empty.bibleHighlightColors,
      biblePlans: list(parsed.biblePlans) as BiblePlan[],
      fasts: list(parsed.fasts) as Fast[],
    };
  } catch {
    return empty;
  }
}

export async function writeGuestData(data: GuestData) {
  try {
    await AsyncStorage.setItem(guestDataKey, JSON.stringify(data));
  } catch {
    // A failed local write must never block reading or writing on screen.
  }
}

function journalTypeForKind(action: Extract<Action, { type: "createJournalEntry" }>) {
  return action.journalType
    ?? (action.entryKind === "prayer_request" || action.entryKind === "prayer_moment"
      ? "prayer"
      : action.entryKind === "praise"
        ? "answered_prayer"
        : action.entryKind === "scripture"
          ? "scripture_note"
          : "reflection");
}

/**
 * Applies one private action to the guest's own records. Returns undefined for
 * actions that need an account (community, messages, prayers for members).
 */
export function applyGuestAction(action: Action, source: GuestData): GuestData | undefined {
  switch (action.type) {
    case "createJournalEntry": {
      const verses = actionVerses(action);
      const kind = normalizePostKind(action.entryKind ?? "post");
      const verseOnlyPost = kind === "post" && verses.length > 0;
      if (!action.body.trim() && !action.audio && !verseOnlyPost) return source;
      const timestamp = now();
      const entry: JournalEntry = {
        id: id("journal"),
        userId: GUEST_USER_ID,
        journalType: journalTypeForKind(action),
        ...(kind === "prayer_request" && action.title?.trim() ? { title: action.title.trim() } : {}),
        body: action.body.trim(),
        ...(action.audio ? { audio: action.audio } : {}),
        source: "manual",
        entryKind: kind,
        ...(action.heartMood ? { heartMood: action.heartMood } : {}),
        isPrivate: true,
        ...(verses[0] ? { verse: verses[0], verses } : {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return { ...source, journalEntries: [entry, ...source.journalEntries] };
    }
    case "updateJournalEntry": {
      const timestamp = now();
      const verses = actionVerses(action);
      return {
        ...source,
        journalEntries: source.journalEntries.map((entry) => entry.id === action.id && entry.userId === GUEST_USER_ID
          ? {
              ...entry,
              body: action.body.trim(),
              title: action.title?.trim() || undefined,
              entryKind: action.entryKind ? normalizePostKind(action.entryKind) : undefined,
              journalType: action.journalType ?? entry.journalType,
              heartMood: action.heartMood,
              verse: verses[0],
              verses: verses.length ? verses : undefined,
              ...(action.audio === null ? { audio: undefined } : action.audio ? { audio: action.audio } : {}),
              images: undefined,
              updatedAt: timestamp,
            }
          : entry),
      };
    }
    case "deleteJournalEntry":
      return { ...source, journalEntries: source.journalEntries.filter((entry) => entry.id !== action.id) };
    case "setJournalVisibility":
      return source;
    case "startFast": {
      const plan = buildFastPlan({
        mode: action.mode,
        schedule: action.schedule,
        startDate: action.startDate,
        startTime: action.startTime,
        durationDays: action.durationDays,
        durationHours: action.durationHours,
      });
      if (openFast(source.fasts)) throw new Error("Finish or end your current fast before starting another.");
      const timestamp = now();
      const fast: Fast = {
        id: id("fast"),
        userId: GUEST_USER_ID,
        startDate: plan.startDate,
        durationDays: plan.durationDays,
        ...(plan.durationHours ? { durationHours: plan.durationHours } : {}),
        timeZone: action.timeZone.trim() || "UTC",
        startAt: plan.startAt,
        endAt: plan.endAt,
        status: "active",
        alertEnabled: action.alertEnabled,
        createdAt: timestamp,
        updatedAt: timestamp,
        mode: action.mode,
        schedule: plan.schedule,
        visibility: "private",
        ...(fastNeedsSafety(action.mode, plan.durationDays, plan.durationHours) ? { safetyAcceptedAt: timestamp } : {}),
      };
      return { ...source, fasts: [...source.fasts, fast] };
    }
    case "updateFast": {
      const current = source.fasts.find((fast) => fast.id === action.id && fast.userId === GUEST_USER_ID);
      if (!current) throw new Error("This fast is no longer available.");
      if (current.status === "ended" || fastPlanPhase(current) === "complete") {
        throw new Error("This fast has already ended.");
      }
      const plan = buildFastPlan({
        mode: action.mode,
        schedule: action.schedule,
        startDate: action.startDate,
        startTime: action.startTime,
        durationDays: action.durationDays,
        durationHours: action.durationHours,
      });
      const updatedAt = now();
      const updated: Fast = {
        ...current,
        startDate: plan.startDate,
        durationDays: plan.durationDays,
        durationHours: plan.durationHours,
        timeZone: action.timeZone.trim() || current.timeZone,
        startAt: plan.startAt,
        endAt: plan.endAt,
        mode: action.mode,
        schedule: plan.schedule,
        alertEnabled: action.alertEnabled,
        ...(fastNeedsSafety(action.mode, plan.durationDays, plan.durationHours) && !current.safetyAcceptedAt
          ? { safetyAcceptedAt: updatedAt }
          : {}),
        updatedAt,
      };
      return { ...source, fasts: source.fasts.map((fast) => fast.id === current.id ? updated : fast) };
    }
    case "setFastVisibility":
      return source;
    case "endFast": {
      const current = source.fasts.find((fast) => fast.id === action.id && fast.userId === GUEST_USER_ID);
      if (!current || current.status === "ended") return source;
      const endedAt = now();
      return {
        ...source,
        fasts: source.fasts.map((fast) => fast.id === current.id
          ? { ...fast, status: "ended" as const, endedAt, updatedAt: endedAt }
          : fast),
      };
    }
    case "acknowledgeFast": {
      const current = source.fasts.find((fast) => fast.id === action.id && fast.userId === GUEST_USER_ID);
      if (!current || current.acknowledgedAt || fastPlanPhase(current) !== "complete") return source;
      const acknowledgedAt = now();
      return {
        ...source,
        fasts: source.fasts.map((fast) => fast.id === current.id
          ? { ...fast, acknowledgedAt, updatedAt: acknowledgedAt }
          : fast),
      };
    }
    case "saveVerse": {
      const identity = savedVerseIdentity(action.verse);
      const key = savedVerseStorageId(action.verse);
      if (!identity || !key) return source;
      if (source.savedVerses.some((verse) => savedVerseIdentity(verse) === identity)) return source;
      const timestamp = now();
      const savedVerse: SavedVerse = {
        ...action.verse,
        id: key,
        schema: 2,
        referenceText: action.verse.referenceText ?? action.verse.reference,
        savedAt: timestamp,
        updatedAt: timestamp,
      };
      return { ...source, savedVerses: [savedVerse, ...source.savedVerses] };
    }
    case "removeSavedVerse":
      return {
        ...source,
        savedVerses: source.savedVerses.filter((verse) => verse.id !== action.id),
      };
    case "updateSavedVerse": {
      const timestamp = now();
      const note = "note" in action.patch ? action.patch.note?.trim().slice(0, 500) : undefined;
      return {
        ...source,
        savedVerses: source.savedVerses.map((verse) => verse.id === action.id
          ? {
              ...verse,
              updatedAt: timestamp,
              ...("collectionId" in action.patch ? { collectionId: action.patch.collectionId ?? null } : {}),
              ...("note" in action.patch ? { note: note || undefined, noteUpdatedAt: timestamp } : {}),
            }
          : verse),
      };
    }
    case "touchSavedVerse": {
      const current = source.savedVerses.find((verse) => verse.id === action.id);
      if (current?.lastOpenedAt && Date.now() - Date.parse(current.lastOpenedAt) < 5 * 60_000) return source;
      const timestamp = now();
      return {
        ...source,
        savedVerses: source.savedVerses.map((verse) => verse.id === action.id
          ? { ...verse, lastOpenedAt: timestamp }
          : verse),
      };
    }
    case "moveSavedVerses": {
      const ids = [...new Set(action.ids)];
      if (!ids.length) return source;
      const timestamp = now();
      return {
        ...source,
        savedVerses: source.savedVerses.map((verse) => ids.includes(verse.id)
          ? { ...verse, collectionId: action.collectionId ?? null, updatedAt: timestamp }
          : verse),
      };
    }
    case "removeSavedVerses": {
      const ids = [...new Set(action.ids)];
      if (!ids.length) return source;
      return { ...source, savedVerses: source.savedVerses.filter((verse) => !ids.includes(verse.id)) };
    }
    case "createBookmarkCollection": {
      const name = action.name.trim().slice(0, 40);
      if (!name) throw new Error("A collection needs a name.");
      const timestamp = now();
      const collection: BookmarkCollection = {
        id: createBookmarkCollectionId(name, source.bookmarkCollections),
        name,
        color: action.color,
        sortOrder: source.bookmarkCollections.length,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return { ...source, bookmarkCollections: sortBookmarkCollections([...source.bookmarkCollections, collection]) };
    }
    case "updateBookmarkCollection": {
      const current = source.bookmarkCollections.find((collection) => collection.id === action.id);
      if (!current) return source;
      const timestamp = now();
      const patch = {
        name: action.name?.trim().slice(0, 40) || current.name,
        color: action.color ?? current.color,
        sortOrder: action.sortOrder ?? current.sortOrder,
        updatedAt: timestamp,
      };
      return {
        ...source,
        bookmarkCollections: sortBookmarkCollections(source.bookmarkCollections.map((collection) =>
          collection.id === action.id ? { ...collection, ...patch } : collection)),
      };
    }
    case "deleteBookmarkCollection": {
      const timestamp = now();
      return {
        ...source,
        bookmarkCollections: source.bookmarkCollections.filter((collection) => collection.id !== action.id),
        savedVerses: source.savedVerses.map((verse) => verse.collectionId === action.id
          ? { ...verse, collectionId: null, updatedAt: timestamp }
          : verse),
      };
    }
    case "setBibleRibbon": {
      const { book, chapter, verse } = action.position;
      if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) return source;
      const ribbonId = ribbonStorageId(book, chapter, verse);
      if (source.bibleRibbons.some((ribbon) => ribbon.id === ribbonId)) return source;
      if (source.bibleRibbons.length >= 5) throw new Error("RIBBON_LIMIT");
      const timestamp = now();
      const ribbon: BibleRibbon = {
        id: ribbonId,
        book,
        chapter,
        verse,
        ...(action.label?.trim() ? { label: action.label.trim().slice(0, 40) } : {}),
        createdAt: timestamp,
        updatedAt: timestamp,
        lastOpenedAt: timestamp,
      };
      return {
        ...source,
        bibleRibbons: sortRibbons([...source.bibleRibbons.filter((item) => item.id !== ribbon.id), ribbon]),
      };
    }
    case "moveBibleRibbon": {
      const current = source.bibleRibbons.find((ribbon) => ribbon.id === action.id);
      if (!current) return source;
      const { book, chapter, verse } = action.position;
      if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) return source;
      const ribbonId = ribbonStorageId(book, chapter, verse);
      if (ribbonId === current.id) return source;
      if (source.bibleRibbons.some((ribbon) => ribbon.id === ribbonId)) throw new Error("RIBBON_EXISTS");
      const timestamp = now();
      const next: BibleRibbon = {
        ...current,
        id: ribbonId,
        book,
        chapter,
        verse,
        updatedAt: timestamp,
        lastOpenedAt: timestamp,
      };
      return {
        ...source,
        bibleRibbons: sortRibbons([
          ...source.bibleRibbons.filter((ribbon) => ribbon.id !== current.id && ribbon.id !== next.id),
          next,
        ]),
      };
    }
    case "renameBibleRibbon": {
      const current = source.bibleRibbons.find((ribbon) => ribbon.id === action.id);
      if (!current) return source;
      const timestamp = now();
      const label = action.label.trim().slice(0, 40);
      return {
        ...source,
        bibleRibbons: source.bibleRibbons.map((ribbon) => ribbon.id === action.id
          ? { ...ribbon, ...(label ? { label } : { label: undefined }), updatedAt: timestamp }
          : ribbon),
      };
    }
    case "removeBibleRibbon":
      return { ...source, bibleRibbons: source.bibleRibbons.filter((ribbon) => ribbon.id !== action.id) };
    case "touchBibleRibbon": {
      const current = source.bibleRibbons.find((ribbon) => ribbon.id === action.id);
      if (!current) return source;
      const timestamp = now();
      return {
        ...source,
        bibleRibbons: sortRibbons(source.bibleRibbons.map((ribbon) => ribbon.id === action.id
          ? { ...ribbon, lastOpenedAt: timestamp, updatedAt: timestamp }
          : ribbon)),
      };
    }
    case "highlightVerses": {
      if (!isBibleHighlightColor(action.color)) throw new Error("Could not highlight these verses.");
      const timestamp = now();
      const color = normalizeHighlightColor(action.color);
      const existingHighlights = new Map(source.bibleHighlights.map((highlight) => [highlight.id, highlight]));
      const highlights = action.verses
        .map((verse): BibleHighlight | undefined => {
          const key = bibleReferenceStorageId(verse);
          if (!key || !verse.book || typeof verse.chapter !== "number" || typeof verse.startVerse !== "number") return undefined;
          const existing = existingHighlights.get(key);
          return {
            id: key,
            book: verse.book,
            chapter: verse.chapter,
            startVerse: verse.startVerse,
            endVerse: verse.endVerse ?? verse.startVerse,
            reference: verse.reference,
            ...(verse.translation ? { translation: verse.translation } : {}),
            ...(action.colorId ? { colorId: action.colorId } : {}),
            color,
            createdAt: existing?.createdAt ?? timestamp,
            updatedAt: timestamp,
          };
        })
        .filter((item): item is BibleHighlight => Boolean(item));
      if (!highlights.length) throw new Error("Could not highlight these verses.");
      const next = new Map(source.bibleHighlights.map((highlight) => [highlight.id, highlight]));
      for (const highlight of highlights) next.set(highlight.id, highlight);
      return { ...source, bibleHighlights: [...next.values()] };
    }
    case "removeBibleHighlight":
    case "removeBibleHighlights": {
      const ids = action.type === "removeBibleHighlight" ? [action.id] : [...new Set(action.ids)];
      return { ...source, bibleHighlights: source.bibleHighlights.filter((highlight) => !ids.includes(highlight.id)) };
    }
    case "saveBibleHighlightColor": {
      if (!isBibleHighlightColor(action.hex)) return source;
      const timestamp = now();
      const key = action.id?.trim() || id("highlightcolor");
      const hex = normalizeHighlightColor(action.hex);
      const existing = source.bibleHighlightColors.find((color) => color.id === key);
      const legacyHex = existing?.hex ? normalizeHighlightColor(existing.hex) : undefined;
      const paletteColor: BibleHighlightPaletteColor = {
        id: key,
        hex,
        label: action.label?.trim() || existing?.label || highlightColorLabel(hex),
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      return {
        ...source,
        bibleHighlightColors: [...source.bibleHighlightColors.filter((color) => color.id !== key), paletteColor],
        bibleHighlights: source.bibleHighlights.map((highlight) => {
          const matchesColorId = highlight.colorId === key;
          const matchesLegacyColor = Boolean(legacyHex && !highlight.colorId && normalizeHighlightColor(highlight.color) === legacyHex);
          return matchesColorId || matchesLegacyColor
            ? { ...highlight, colorId: key, color: hex, updatedAt: timestamp }
            : highlight;
        }),
      };
    }
    case "deleteBibleHighlightColor": {
      const color = source.bibleHighlightColors.find((item) => item.id === action.id);
      const hex = color?.hex ? normalizeHighlightColor(color.hex) : undefined;
      return {
        ...source,
        bibleHighlightColors: source.bibleHighlightColors.filter((item) => item.id !== action.id),
        bibleHighlights: source.bibleHighlights.filter((highlight) => {
          const matchesColorId = highlight.colorId === action.id;
          const matchesLegacyColor = Boolean(hex && !highlight.colorId && normalizeHighlightColor(highlight.color) === hex);
          return !matchesColorId && !matchesLegacyColor;
        }),
      };
    }
    case "createBiblePlan": {
      if (!action.title.trim() || (action.ranges.length === 0 && !action.days?.length)) return source;
      if (!isPlanDate(action.startDate) || !Number.isInteger(action.dayCount) || action.dayCount < 1 || action.dayCount > 3660) {
        throw new Error("Choose a valid date and between 1 and 3660 days.");
      }
      const timestamp = now();
      const dayCount = Math.max(1, Math.floor(action.dayCount));
      const days = action.days?.length
        ? action.days.map((day, index) => ({
            dayNumber: index + 1,
            ranges: day.ranges.map((range, rangeIndex) => ({
              ...range,
              id: range.id || `day_${index + 1}_range_${rangeIndex + 1}`,
            })),
          }))
        : buildBiblePlanDays(action.ranges, dayCount);
      const plan: BiblePlan = {
        id: id("bibleplan"),
        userId: GUEST_USER_ID,
        title: action.title.trim().slice(0, 80),
        source: "personal",
        status: "active",
        startDate: action.startDate,
        dayCount: Math.max(dayCount, days.length),
        ranges: action.ranges,
        days,
        ...(action.coverKey ? { coverKey: action.coverKey } : {}),
        ...(action.templateId ? { templateId: action.templateId } : {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      return { ...source, biblePlans: [plan, ...source.biblePlans] };
    }
    case "updateBiblePlan": {
      if (!action.title.trim() || action.ranges.length === 0) return source;
      const existing = source.biblePlans.find((plan) => plan.id === action.id && plan.userId === GUEST_USER_ID);
      if (!existing) return source;
      const timestamp = now();
      const dayCount = Math.max(1, Math.floor(action.dayCount));
      const rebuiltDays = preserveBiblePlanProgress(buildBiblePlanDays(action.ranges, dayCount), existing.days);
      const completedAt = rebuiltDays.every((day) => Boolean(day.completedAt)) ? (existing.completedAt ?? timestamp) : undefined;
      return {
        ...source,
        biblePlans: source.biblePlans.map((plan) => plan.id === action.id
          ? {
              ...plan,
              title: action.title.trim().slice(0, 80),
              status: completedAt ? "completed" : planCompletionStatus(rebuiltDays),
              startDate: action.startDate,
              dayCount,
              ranges: action.ranges,
              days: rebuiltDays,
              completedAt,
              updatedAt: timestamp,
            }
          : plan),
      };
    }
    case "deleteBiblePlan":
      return { ...source, biblePlans: source.biblePlans.filter((plan) => plan.id !== action.id) };
    case "pauseBiblePlan":
    case "rescheduleBiblePlan": {
      const plan = source.biblePlans.find((item) => item.id === action.planId && item.userId === GUEST_USER_ID);
      if (!plan || plan.status === "completed") return source;
      const timestamp = now();
      if (action.type === "rescheduleBiblePlan" && !isPlanDate(action.startDate)) {
        throw new Error("Use a valid date in YYYY-MM-DD format.");
      }
      return {
        ...source,
        biblePlans: source.biblePlans.map((item) => {
          if (item.id !== plan.id) return item;
          if (action.type === "pauseBiblePlan") {
            return { ...item, pausedAt: item.pausedAt ?? timestamp, updatedAt: timestamp };
          }
          const { pausedAt: _pausedAt, ...resumed } = item;
          return { ...resumed, days: rescheduleBiblePlan(item, action.startDate), updatedAt: timestamp };
        }),
      };
    }
    case "restartBiblePlan": {
      const plan = source.biblePlans.find((item) => item.id === action.planId && item.userId === GUEST_USER_ID);
      if (!plan) return source;
      const startDate = action.startDate ?? todayDateKey();
      if (!isPlanDate(startDate)) throw new Error("Use a valid date in YYYY-MM-DD format.");
      const timestamp = now();
      return {
        ...source,
        biblePlans: source.biblePlans.map((item) => {
          if (item.id !== plan.id) return item;
          return {
            ...item,
            days: item.days.map((day, index) => {
              const { completedAt: _completedAt, ...unreadDay } = day;
              return { ...unreadDay, scheduledDate: addPlanDays(startDate, index) };
            }),
            startDate,
            status: "active",
            pausedAt: undefined,
            completedAt: undefined,
            updatedAt: timestamp,
          };
        }),
      };
    }
    case "markBiblePlanDay": {
      const plan = source.biblePlans.find((item) => item.id === action.planId && item.userId === GUEST_USER_ID);
      if (!plan || !plan.days.some((day) => day.dayNumber === action.dayNumber)) return source;
      const timestamp = now();
      const result = biblePlanProgressUpdates(plan, action.dayNumber, action.read, timestamp);
      if (!result) return source;
      return {
        ...source,
        biblePlans: source.biblePlans.map((item) => item.id === plan.id
          ? {
              ...item,
              days: result.progress.days,
              status: result.progress.status as BiblePlan["status"],
              completedAt: result.progress.completedAt ?? undefined,
              updatedAt: timestamp,
            }
          : item),
      };
    }
    case "loadOlderJournalEntries":
      return source;
    default:
      return undefined;
  }
}
