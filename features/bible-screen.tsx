import { AudioFollowScroll } from "@/features/bible-audio/follow";
import { useIsFocused } from "@react-navigation/native";
import { BibleAudioPlayer } from "@/features/bible-audio/player";
import { useBibleAudio } from "@/features/bible-audio/provider";
import { BibleBookVersionContext, useBibleBookLanguage } from "@/features/use-bible-book-language";
import { tabBarHeight } from "@/ui/navigation-layout";
import AsyncStorage from "@/state/encryption/local-storage";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  BackHandler,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated from "react-native-reanimated";
import {
  initialBibleHistory,
  moveBibleHistory,
  sameBiblePosition,
  updateBibleHistoryPosition,
  visitBiblePosition,
  type BibleHistory,
} from "@/features/bible-history";
import { displayBibleBookName } from "@/features/bible-book-names";
import {
  bibleCrossReferences,
  bibleVersionFor,
  bibleVersions,
  buildBibleVerse,
  isBibleVersionId,
  nextBibleChapter,
  normalizeBiblePosition,
  previousBibleChapter,
  type BibleCrossReference,
  type BibleFootnote,
  type BiblePosition,
  type BibleVersionId,
} from "@/features/bible-kjv";
import { currentPlanDay, firstPositionForPlanDay, planMarkersForChapter, todayDateKey } from "@/features/bible-plans";
import {
  defaultBibleVersionId,
  notifyBibleVersionPreferenceChanged,
  readerStorageKey,
} from "@/features/bible-preferences";
import { displayBibleReference } from "@/features/bible-search";
import { nextUnreadPlanDay, todayPlanDay } from "@/state/bible-plan-schedule";
import { useKoinoActions, useKoinoFields } from "@/state/koino-store";
import { normalizePostKind, visibility, type EntryVisibility } from "@/state/product";
import { savedVerseIdentity } from "@/state/saved-verses";
import type { Action } from "@/state/store/types";
import type { BibleHighlightColor, BibleHighlightPaletteColor, BibleRibbon, BibleVerse, EntryKind, SavedVerse } from "@/state/types";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import type { BibleComposerIntent } from "@/ui/shared-composer";
import {
  type MeasurableView,
  type BibleReaderFontId,
  type SelectedBibleFootnote,
  type ReaderToast,
  type PendingVerseComposerAction,
  type BibleReaderPreferences,
  type VerseQuickAction,
} from "@/features/bible-reader/types";
import {
  defaultPosition,
  defaultFontId,
  defaultFontSize,
  defaultFlowingParagraphText,
  fontFamilyFor,
  parsePreferences,
  normalizeFontSize,
} from "@/features/bible-reader/preferences";
import {
  fetchCloudBibleReaderPreferences,
  listenForCloudBibleReaderPreferences,
  listenForDatabaseConnection,
  readStoredBibleReaderPreferences,
  readerPreferencesSignature,
  saveCloudBibleReaderPreferences,
  serializeStoredBibleReaderPreferences,
  type StoredBibleReaderPreferences,
} from "@/features/bible-reader/preferences-sync";
import { readerPaletteFor } from "@/features/bible-reader/palette";
import { useTheme } from "@/ui/theme-provider";
import { colors } from "@/ui/theme";
import {
  selectedVerseRangesFor,
  selectedVerseReferenceLabel,
  highlightTime,
  verseRangesOverlap,
  chapterLabel,
  compactChapterLabel,
  bibleVersionShortLabel,
} from "@/features/bible-reader/verse-helpers";
import { BibleReaderHeader } from "@/features/bible-reader/header";
import { FontSizeBadge, useFontPinch } from "@/features/bible-reader/font-pinch";
import { ReadingNowSheet } from "@/features/community/reading-now-sheet";
import { ReadingBubble } from "@/features/community/reading-bubble";
import { ReadingMirrorBar, ReadingMirrorOutline, type MirrorBarStatus } from "@/features/community/reading-mirror";
import type { CommunityMember } from "@/features/community/types";
import type { ReadingEntry, ReadingScope } from "@/state/reading-model";
import {
  mirrorHighlightsFor,
  mirrorSelectedVerses,
  useReadingFollowers,
  useReadingMirror,
  useReadingMirrorPublisher,
  type MirrorAnchor,
  type MirrorRecord,
} from "@/state/reading-mirror";
import { useGroupReading, useReadingPublisher, useReadingShareSetting } from "@/state/reading-share";
import type { ReadingMarker } from "@/features/bible-reader/chapter-text";
import { BibleReaderToolsSheet } from "@/features/bible-reader/tools-sheet";
import { bibleScanAvailable } from "@/features/bible-scan/native";
import { BibleRibbonSheet, BibleRibbonTab } from "@/features/bible-reader/ribbon-tab";
import { BiblePlanReaderPanel } from "@/features/bible-reader/plan-panel";
import { BibleText } from "@/features/bible-reader/chapter-text";
import { useVisibleVerseSelection } from "@/features/bible-reader/use-visible-verse";
import { ChapterPager, useChapterCursor, type ChapterPagerHandle } from "@/features/bible-reader/chapter-pager";
import { ChapterPageScrollView } from "@/features/bible-reader/chapter-page";
import { useReaderHeader } from "@/features/bible-reader/use-reader-header";
import { useChapterWindow } from "@/features/bible-reader/chapter-window";
import { chapterIndex, readerChapterKey, ReaderScrollIntent, type ReaderNavigationIntent } from "@/features/bible-reader/chapter-navigation";
import { chapterSelectionHaptic } from "@/features/bible-reader/chapter-haptics";
import { useReducedMotion } from "@/ui/use-reduced-motion";
import { setTabSwipeLocked } from "@/ui/tab-swipe-lock";
import { BibleBottomReadingControls } from "@/features/bible-reader/reading-controls";
import { SelectedVerseSuggestionBar, VerseActionSheet } from "@/features/bible-reader/verse-actions";
import { copyBibleVerses } from "@/features/bible-reader/copy";
import { ReaderToastMessage } from "@/features/bible-reader/toast";
import { HighlightColorManagerSheet } from "@/features/bible-reader/highlight-colors";
import { ReadingSettingsSheet } from "@/features/bible-reader/reading-settings";
import { BibleVersionSheet } from "@/features/bible-reader/version-sheet";
import { SplitReader, type SplitReaderHandle } from "@/features/bible-reader/split-reader";
import type { VerseAnchor } from "@/features/bible-reader/split-anchor";
import { CrossReferenceSheet, FootnoteSheet } from "@/features/bible-reader/reference-sheets";
import { useScriptureSearchSession } from "@/features/bible-search/use-search";
import { ReaderCircleButton } from "@/features/bible-reader/header";

// The picker, search sheet and composer are large module graphs that are not
// needed to paint the saved chapter. Loading them on first use keeps the tab
// opening instant instead of several seconds of JavaScript before the first frame.
const LazyBibleDrawer = lazy(() => import("@/features/bible-reader/drawer").then(module => ({ default: module.BibleDrawer })));
const LazyScriptureSearchContent = lazy(() => import("@/features/bible-search/search-content").then(module => ({ default: module.ScriptureSearchContent })));
const LazySharedComposer = lazy(() => import("@/ui/shared-composer").then(module => ({ default: module.SharedComposer })));

const ignorePreviewEvent = () => {};
const emptyVerseNumbers: number[] = [];
/** Distance from the top of the reader text to the line we treat as "here". */
const READER_ANCHOR_LINE = 24;

type ReaderNavigationOptions = { scroll?: boolean; highlight?: boolean; fromAudio?: boolean; fromMirror?: boolean; intent?: ReaderNavigationIntent; haptic?: boolean };

type BibleReaderPreferenceSyncStatus = {
  userId?: string;
  connectionKnown: boolean;
  connected: boolean;
  cloudResolved: boolean;
  updatedAt: number;
  lastSignature: string;
  localSnapshot?: StoredBibleReaderPreferences;
};

type PendingBibleReaderCloudSave = {
  userId: string;
  snapshot: StoredBibleReaderPreferences;
  sync: BibleReaderPreferenceSyncStatus;
};

export function BibleScreen() {
  const planParams = useLocalSearchParams<{ planId?: string; planDay?: string; planJump?: string; book?: string; chapter?: string; verse?: string; scan?: string }>();
  const handledPlanJump = useRef<string | undefined>(undefined);
  const handledBookmarkJump = useRef<string | undefined>(undefined);
  const [selectedPlanDayNumber, setSelectedPlanDayNumber] = useState<number | undefined>();
  const state = useKoinoFields(["bibleHighlightColors", "bibleHighlights", "biblePlans", "bibleRibbons", "currentGroupId", "currentUserId", "groups", "isSignedIn", "journalEntries", "journalShareGroupId", "memberships", "savedVerses"]);
  const { dispatch } = useKoinoActions();
  const { language, t } = useAppTranslation();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { scheme } = useTheme();
  const { height, width } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const readerViewportRef = useRef<View>(null);
  const audioFollowScroll = useRef(new AudioFollowScroll());
  const audioFollowFrameRef = useRef<number | undefined>(undefined);
  const isAudioPageFocused = useIsFocused();
  const verseOffsetsRef = useRef<Record<number, number>>({});
  const relativeVerseOffsetsRef = useRef<Record<number, number>>({});
  const verseHeightsRef = useRef<Record<number, number>>({});
  const readerContentOriginRef = useRef<number | undefined>(undefined);
  const layoutChapterKeyRef = useRef("");
  const actionReturnFocusRef = useRef<View | null>(null);
  const verseRowsRef = useRef<Record<number, MeasurableView | null>>({});
  const readerScrollOffsetRef = useRef(0);
  const readerScrollIntent = useRef(new ReaderScrollIntent());
  const chapterFeedbackRevisionRef = useRef<number | undefined>(undefined);
  const programmaticTopRef = useRef(false);
  const programmaticScrollVerseRef = useRef<number | undefined>(undefined);
  const positionRef = useRef<BiblePosition>(defaultPosition);
  const historyRef = useRef<BibleHistory>(initialBibleHistory(defaultPosition));
  const lastScrollCommitRef = useRef(0);
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pagerRef = useRef<ChapterPagerHandle>(null);
  const splitPagerRef = useRef<SplitReaderHandle>(null);
  const pagerInteractingRef = useRef(false);
  const verseLongPressActiveRef = useRef(false);

  const [position, setPosition] = useState<BiblePosition>(defaultPosition);
  const [navigationRevision, setNavigationRevision] = useState(0);
  const chapterCursor = useChapterCursor(position);
  const reducedMotion = useReducedMotion();
  const [history, setHistory] = useState<BibleHistory>(() => initialBibleHistory(defaultPosition));
  const [highlightedPosition, setHighlightedPosition] = useState<BiblePosition | undefined>();
  const [bibleVersionId, setBibleVersionId] = useState<BibleVersionId>(defaultBibleVersionId);
  const [splitMode, setSplitMode] = useState(false);
  const [splitSecondaryVersionId, setSplitSecondaryVersionId] = useState<BibleVersionId>(
    bibleVersions.find((version) => version.id !== defaultBibleVersionId)?.id ?? defaultBibleVersionId,
  );
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [splitSyncEnabled, setSplitSyncEnabled] = useState(true);
  const [versionPickerTarget, setVersionPickerTarget] = useState<"primary" | "secondary">("primary");
  const [actionVersionId, setActionVersionId] = useState<BibleVersionId>(defaultBibleVersionId);
  const [mirrorCompareCollapsed, setMirrorCompareCollapsed] = useState(false);
  const splitAnchorRef = useRef<VerseAnchor | undefined>(undefined);
  const splitEntryAnchorRef = useRef<VerseAnchor | undefined>(undefined);
  const lastReaderActivityRef = useRef(0);

  const bookLanguage = useBibleBookLanguage(bibleVersionId);
  const [fontId, setFontId] = useState<BibleReaderFontId>(defaultFontId);
  const [fontSize, setFontSize] = useState(defaultFontSize);
  // Verse numbers are part of the reading text and always shown.
  const showVerseNumbers = true;
  const [flowingParagraphText, setFlowingParagraphText] = useState(defaultFlowingParagraphText);
  const [preferencesReady, setPreferencesReady] = useState(false);
  // Warm the embedding model after the reader has settled. The model is the
  // slow part of the first search; the 282 MB search database is opened only
  // when search is actually used, so this stays cheap compared with preloading
  // the whole index on the Bible tab.
  useEffect(() => {
    if (!preferencesReady) return;
    const timer = setTimeout(() => {
      void import("@/features/bible-search/semantic-runtime")
        .then((runtime) => runtime.prepareSemanticRuntime())
        .catch(() => undefined);
    }, 8000);
    return () => clearTimeout(timer);
  }, [preferencesReady]);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerMounted, setPickerMounted] = useState(false);
  const [pickerInitialStage, setPickerInitialStage] = useState<"home" | "myPlaces" | "search">("home");
  const [versionPickerVisible, setVersionPickerVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [moreVisible, setMoreVisible] = useState(false);
  const [ribbonSheetVisible, setRibbonSheetVisible] = useState(false);
  const [readingVisible, setReadingVisible] = useState(false);
  const [readingBubbleVisible, setReadingBubbleVisible] = useState(true);
  const [mirrorSession, setMirrorSession] = useState<{ name: string; scope: ReadingScope; userId: string }>();
  const [mirrorPaused, setMirrorPaused] = useState(false);
  const showSplit = splitMode && !(mirrorSession && mirrorCompareCollapsed);
  const mirrorReturnRef = useRef<{
    position: BiblePosition;
    splitMode: boolean;
    splitRatio: number;
    splitSecondaryVersionId: BibleVersionId;
    splitSync: boolean;
    versionId: BibleVersionId;
  } | undefined>(undefined);
  const mirrorScrollTokenRef = useRef(0);

  // Live group reading: the reader publishes their own position only when they
  // chose to share it, and reads the rest of the community back in one node.
  const communityMembers = useMemo<CommunityMember[]>(
    () => state.memberships.map((membership) => ({
      id: membership.userId,
      image: membership.image,
      name: membership.userName,
      role: membership.role,
    })),
    [state.memberships],
  );
  const memberById = useMemo(() => new Map(communityMembers.map((member) => [member.id, member])), [communityMembers]);
  const readingGroupIds = useMemo(() => state.groups.map((group) => group.id), [state.groups]);
  const readingUserId = state.isSignedIn ? state.currentUserId : undefined;
  const readingShare = useReadingShareSetting(state.currentGroupId, readingUserId, readingGroupIds);
  useReadingPublisher({
    enabled: isAudioPageFocused,
    groupId: state.currentGroupId,
    userId: readingUserId,
    position,
    versionId: bibleVersionId,
    scope: readingShare.scope,
  });
  const { entries: readingEntries } = useGroupReading(state.currentGroupId);
  const mirrorFollowerCount = useReadingFollowers(state.currentGroupId, readingUserId);
  const otherReadingEntries = useMemo(
    () => readingEntries.filter((entry) => entry.userId !== state.currentUserId),
    [readingEntries, state.currentUserId],
  );
  const liveOtherReaders = useMemo(
    () => otherReadingEntries.filter((entry) => entry.status === "live"),
    [otherReadingEntries],
  );
  const mirror = useReadingMirror({
    enabled: Boolean(mirrorSession && mirrorSession.scope === "verse"),
    followerUserId: readingUserId,
    groupId: state.currentGroupId,
    targetUserId: mirrorSession?.userId,
  });
  const mirrorEntry = useMemo(
    () => mirrorSession ? otherReadingEntries.find((entry) => entry.userId === mirrorSession.userId) : undefined,
    [mirrorSession, otherReadingEntries],
  );
  const mirrorStatus = useMemo<MirrorBarStatus>(() => {
    if (!mirrorSession) return "ended";
    if (mirrorPaused) return "paused";
    const scope = mirrorEntry?.scope ?? mirrorSession.scope;
    if (scope === "chapter") {
      if (mirrorEntry) return "live";
      return mirror.status === "connecting" ? "connecting" : "ended";
    }
    return mirror.status;
  }, [mirrorEntry, mirror.status, mirrorPaused, mirrorSession]);
  const mirrorChapterLabel = useMemo(() => {
    const record = mirror.record;
    if (record) return `${displayBibleBookName(record.book, bookLanguage)} ${record.chapter}:${record.anchorVerse}`;
    if (mirrorEntry) return `${displayBibleBookName(mirrorEntry.book, bookLanguage)} ${mirrorEntry.chapter}`;
    return "";
  }, [bookLanguage, mirror.record, mirrorEntry]);
  const mirrorCompareLabel = useMemo(() => {
    const record = mirror.record;
    if (record?.mode !== "split" || !record.secondaryVersionId || !isBibleVersionId(record.secondaryVersionId)) return undefined;
    const primaryVersion = record.versionId && isBibleVersionId(record.versionId) ? record.versionId : bibleVersionId;
    return `${bibleVersionShortLabel(primaryVersion)} / ${bibleVersionShortLabel(record.secondaryVersionId)}`;
  }, [bibleVersionId, mirror.record]);
  const readingMarkersByVerse = useMemo(() => {
    const markers: Record<number, ReadingMarker[]> = {};
    const palette = [colors.clay, colors.moss, colors.rose, colors.gold, colors.olive];
    liveOtherReaders.forEach((entry, index) => {
      if (entry.scope !== "verse" || entry.verse === undefined) return;
      if (entry.book !== position.book || entry.chapter !== position.chapter) return;
      const member = memberById.get(entry.userId);
      (markers[entry.verse] ??= []).push({
        color: palette[index % palette.length],
        name: member?.name ?? t("common.someone"),
        userId: entry.userId,
      });
    });
    return markers;
  }, [liveOtherReaders, memberById, position.book, position.chapter, t]);
  const [selectedVersePosition, setSelectedVersePosition] = useState<BiblePosition | undefined>();
  const [selectedVerseNumbers, setSelectedVerseNumbers] = useState<number[]>([]);
  const selectedVerseChapterRef = useRef("");
  const [reflectionText, setReflectionText] = useState("");
  const [crossReferencePosition, setCrossReferencePosition] = useState<BiblePosition | undefined>();
  const [selectedFootnote, setSelectedFootnote] = useState<SelectedBibleFootnote | undefined>();
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchReturn, setSearchReturn] = useState<{ userId?: string }>();
  const canReturnToSearch = !!searchReturn && searchReturn.userId === state.currentUserId;
  const searchSession = useScriptureSearchSession({ language, versionId: bibleVersionId, visible: searchVisible, currentBook: position.book, scopeKey: state.currentUserId });
  const browseAfterSearchDismiss = useRef(false);
  useEffect(() => {
    setSearchVisible(false);
    setSearchReturn(undefined);
  }, [state.currentUserId]);
  const [scriptureComposerVisible, setScriptureComposerVisible] = useState(false);
  const [scriptureComposerMounted, setScriptureComposerMounted] = useState(false);
  const [scriptureComposerIntent, setScriptureComposerIntent] = useState<BibleComposerIntent>("reflect");
  const [scriptureComposerContext, setScriptureComposerContext] = useState<"journal" | "room">("journal");
  const [scriptureComposerKind, setScriptureComposerKind] = useState<EntryKind>("scripture");
  const [scriptureComposerVisibility, setScriptureComposerVisibility] = useState<EntryVisibility>(visibility.private);
  const [scriptureComposerTitle, setScriptureComposerTitle] = useState("");
  const [scriptureComposerBody, setScriptureComposerBody] = useState("");
  const [scriptureComposerVerses, setScriptureComposerVerses] = useState<BibleVerse[]>([]);
  const [scriptureJournalSaving, setScriptureJournalSaving] = useState(false);
  const [scriptureJournalFeedback, setScriptureJournalFeedback] = useState<TranslationKey>();
  useEffect(() => {
    if (pickerVisible) setPickerMounted(true);
  }, [pickerVisible]);
  useEffect(() => {
    if (scriptureComposerVisible) setScriptureComposerMounted(true);
  }, [scriptureComposerVisible]);
  const scriptureJournalRef = useRef<{ userId: string; audience?: { groupId: string }; inFlight?: boolean } | undefined>(undefined);
  const scriptureJournalDraft = scriptureJournalRef.current;
  const scriptureJournalAudience = scriptureJournalDraft?.audience;
  const journalShareGroupId = state.journalShareGroupId === state.currentGroupId
    && state.groups.some((group) => group.id === state.journalShareGroupId && !group.migrationPending && group.name)
    ? state.journalShareGroupId : undefined;
  const liveScriptureJournal = useRef({ userId: state.currentUserId, groupId: journalShareGroupId });
  liveScriptureJournal.current = { userId: state.currentUserId, groupId: journalShareGroupId };
  useLayoutEffect(() => () => { scriptureJournalRef.current = undefined; }, []);
  useLayoutEffect(() => {
    const draft = scriptureJournalRef.current;
    if (!draft) return;
    if (draft.userId !== state.currentUserId) {
      scriptureJournalRef.current = undefined;
      setScriptureComposerVisible(false);
      setScriptureComposerTitle("");
      setScriptureComposerBody("");
      setScriptureComposerVerses([]);
      setScriptureJournalSaving(false);
      setScriptureJournalFeedback(undefined);
    } else if (draft.audience && draft.audience.groupId !== journalShareGroupId) {
      draft.audience = undefined;
      setScriptureComposerVisibility(visibility.private);
      setScriptureJournalFeedback("me.journey.composer.communityChanged");
    }
  }, [state.currentUserId, journalShareGroupId]);
  const [readerToast, setReaderToast] = useState<ReaderToast | undefined>();
  const [selectionSaving, setSelectionSaving] = useState(false);
  const highlightFeedbackRef = useRef({ revision: 0, reported: 0, active: true, userId: state.currentUserId });
  if (highlightFeedbackRef.current.userId !== state.currentUserId) {
    highlightFeedbackRef.current = { revision: highlightFeedbackRef.current.revision + 1, reported: 0, active: true, userId: state.currentUserId };
  }
  useEffect(() => {
    highlightFeedbackRef.current.active = true;
    return () => { highlightFeedbackRef.current.active = false; };
  }, []);
  const [pendingVerseComposerAction, setPendingVerseComposerAction] = useState<PendingVerseComposerAction | undefined>();
  const [highlightColorManagerVisible, setHighlightColorManagerVisible] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | undefined>();
  const [chapterControlsHeight, setChapterControlsHeight] = useState(48);
  const [selectionControlsHeight, setSelectionControlsHeight] = useState(164);
  const readerPreferencesSyncRef = useRef<BibleReaderPreferenceSyncStatus>({
    connectionKnown: false,
    connected: false,
    cloudResolved: false,
    updatedAt: 0,
    lastSignature: "",
  });
  const pendingReaderCloudSaveRef = useRef<PendingBibleReaderCloudSave | undefined>(undefined);

  const storageKey = useMemo(() => readerStorageKey(state.currentUserId), [state.currentUserId]);
  const bibleVersion = bibleVersionFor(bibleVersionId);
  const readerPalette = useMemo(() => readerPaletteFor(scheme), [scheme]);
  const audio = useBibleAudio();
  const [audioVisible, setAudioVisible] = useState(false);
  const [followAudio, setFollowAudio] = useState(true);
  const [followedAudioPassageKey, setFollowedAudioPassageKey] = useState<string | undefined>();
  const audioPassage = audio.pendingRequest?.passage ?? audio.session?.passage;
  const audioPassageEntry = audio.pendingRequest?.passage ? audio.pendingRequest.entry : audio.session?.entry;
  const audioTopic = audio.pendingTopic?.definition ?? audio.session?.topic?.definition;
  const boundedAudioPending = !!audio.pendingRequest?.passage || !!audio.pendingTopic;
  const audioPassageKey = audioTopic ? `topic:${audioTopic.id}` : audioPassage && audioPassageEntry
    ? JSON.stringify([audioPassageEntry.manifestUrl, audioPassage.savedVerseId, audioPassage.startVerse, audioPassage.endVerse])
    : undefined;
  const activelyFollowingAudio = followAudio && !boundedAudioPending && (!audioPassageKey || followedAudioPassageKey === audioPassageKey);
  const [audioMiniHeight, setAudioMiniHeight] = useState(82);
  const [audioMiniTop, setAudioMiniTop] = useState<number | undefined>();
  const audioChapter = audio.chapterSelection ?? audio.session?.chapter;
  const hasAudioSelection = !!(audio.chapterSelection || audio.session);
  const spokenVerse = audio.chapterSelection?.verse ?? audio.session?.chapter.verses[audio.session.index].verse;
  const audioMatchesChapter = bibleVersionId === "reformationsbibeln2026" && audioChapter?.book === position.book && audioChapter.chapter === position.chapter;
  const chapterKey = `${bibleVersionId}:${position.book}:${position.chapter}`;
  const readerInteractionsEnabled = preferencesReady && isAudioPageFocused && !pickerVisible && !searchVisible && !settingsVisible &&
    !moreVisible && !versionPickerVisible && !selectedVersePosition && !selectedFootnote && !crossReferencePosition &&
    !scriptureComposerVisible && !highlightColorManagerVisible && !audioVisible;
  const { height: readerHeaderHeight, hidden: readerHeaderHidden, motion: headerMotion, style: readerHeaderStyle,
    onLayout: handleHeaderLayout, reveal: revealReaderHeader, stopTracking: stopHeaderTracking,
    suspend: suspendHeaderTracking, topOcclusion: readerTopOcclusion,
  } = useReaderHeader({ enabled: readerInteractionsEnabled && selectedVerseNumbers.length === 0,
    focused: isAudioPageFocused, reducedMotion, pageKey: chapterKey });
  const fontPinch = useFontPinch({
    enabled: readerInteractionsEnabled && !mirrorSession,
    fontSize,
    onFontSizeChange: setFontSize,
  });
  const readerLayoutKey = `${chapterKey}:${flowingParagraphText}:${fontId}:${fontSize}:${showVerseNumbers}:${width}:${readerHeaderHeight}`;
  if (layoutChapterKeyRef.current !== readerLayoutKey) {
    if (layoutChapterKeyRef.current.startsWith(`${chapterKey}:`) && readerScrollIntent.current.pending?.target.kind !== "top" && !activelyFollowingAudio) {
      readerScrollIntent.current.request(chapterKey, readerScrollOffsetRef.current <= 1 && positionRef.current.verse === 1
        ? { kind: "top" } : { kind: "verse", verse: positionRef.current.verse });
    }
    layoutChapterKeyRef.current = readerLayoutKey;
    verseOffsetsRef.current = {};
    relativeVerseOffsetsRef.current = {};
    verseHeightsRef.current = {};
    verseRowsRef.current = {};
  }
  const { pages: chapterPages, loadedChapter, retry: retryChapter } = useChapterWindow(position, bibleVersionId, preferencesReady);
  const chapter = loadedChapter?.key === chapterKey ? loadedChapter.value : { heading: undefined, subtitles: [], verses: [] };
  const chapterVerses = chapter.verses;
  const { select: selectVisibleAudioVerse, retry: retryAudioSelection, layoutChanged: audioSelectionLayoutChanged, cancel: cancelAudioSelection } = useVisibleVerseSelection({
    chapterKey,
    layoutKey: readerLayoutKey,
    ready: loadedChapter?.key === chapterKey,
    enabled: bibleVersion.hasAudio && isAudioPageFocused,
    verses: chapterVerses,
    viewport: readerViewportRef,
    rows: verseRowsRef,
    offset: readerScrollOffsetRef,
    topInset: readerTopOcclusion,
    controlsTop: audioMiniTop,
    onSelect: (verse) => {
      setAudioVisible(false);
      setFollowedAudioPassageKey(undefined);
      setFollowAudio(true);
      void audio.selectChapter({ ...positionRef.current, verse });
    },
  });
  const activeBiblePlans = useMemo(
    () => state.biblePlans.filter((plan) => plan.userId === state.currentUserId),
    [state.biblePlans, state.currentUserId],
  );
  const readerBiblePlans = useMemo(
    () => activeBiblePlans.filter((plan) => plan.status !== "completed"),
    [activeBiblePlans],
  );
  const selectedPlan = useMemo(
    () => readerBiblePlans.find((plan) => plan.id === selectedPlanId) ?? readerBiblePlans[0],
    [readerBiblePlans, selectedPlanId],
  );
  const selectedPlanCurrentDay = useMemo(() => {
    if (!selectedPlan) return undefined;
    const defaultDay = todayPlanDay(selectedPlan, todayDateKey()) ?? nextUnreadPlanDay(selectedPlan);
    const index = selectedPlan.days.findIndex((day) => day.dayNumber === (selectedPlanDayNumber ?? defaultDay?.dayNumber));
    return index >= 0
      ? { day: selectedPlan.days[index], index, isBeforeStart: false, isAfterEnd: false }
      : currentPlanDay(selectedPlan);
  }, [selectedPlan, selectedPlanDayNumber]);
  const pagePlanMarkers = useMemo(() => Object.fromEntries(chapterPages.map(page => [page.key,
    selectedPlan ? planMarkersForChapter(selectedPlan, page.position, selectedPlanCurrentDay?.day) : [],
  ])), [chapterPages, selectedPlan, selectedPlanCurrentDay]);
  const selectedVerseRanges = useMemo(() => selectedVerseRangesFor(selectedVerseNumbers), [selectedVerseNumbers]);
  const selectionPosition = selectedVersePosition ?? position;
  const selectedVerseReference = useMemo(() => selectedVerseReferenceLabel(selectionPosition, selectedVerseRanges), [selectionPosition, selectedVerseRanges]);
  const actionVersion = useMemo(() => bibleVersionFor(actionVersionId), [actionVersionId]);
  const selectedPassages = useMemo(
    () => selectedVerseRanges
      .map((range) => buildBibleVerse(selectionPosition.book, selectionPosition.chapter, range.start, range.end, actionVersionId))
      .filter((verse): verse is BibleVerse => Boolean(verse)),
    [actionVersionId, selectionPosition.book, selectionPosition.chapter, selectedVerseRanges],
  );
  const selectedPassagesAreSaved = useMemo(
    () => selectedPassages.length > 0 && selectedPassages.length === selectedVerseRanges.length && selectedPassages.every((selectedVerse) =>
      state.savedVerses.some((savedVerse) => savedVerseIdentity(savedVerse) === savedVerseIdentity(selectedVerse)),
    ),
    [selectedPassages, selectedVerseRanges.length, state.savedVerses],
  );
  const pageHighlights = useMemo(() => Object.fromEntries(chapterPages.map(page => {
    const highlights = state.bibleHighlights
      .filter(
        (highlight) =>
          highlight.book === page.position.book &&
          highlight.chapter === page.position.chapter &&
          highlight.translation === bibleVersion.translation,
      )
      .sort((a, b) => highlightTime(b) - highlightTime(a));
    const byVerse: Record<number, BibleHighlightColor> = {};

    highlights.forEach((highlight) => {
      for (let verse = highlight.startVerse; verse <= highlight.endVerse; verse += 1) {
        if (!byVerse[verse]) {
          byVerse[verse] = highlight.color;
        }
      }
    });

    return [page.key, byVerse];
  })), [bibleVersion.translation, chapterPages, state.bibleHighlights]);
  const getMirrorAnchor = useCallback((): MirrorAnchor => {
    if (splitMode && splitAnchorRef.current) {
      return { offset: splitAnchorRef.current.fraction, verse: splitAnchorRef.current.verse };
    }
    const top = readerScrollOffsetRef.current + readerTopOcclusion() + READER_ANCHOR_LINE;
    let verse = chapterVerses[0]?.verse ?? positionRef.current.verse;
    let verseTop: number | undefined;
    for (const item of chapterVerses) {
      const offset = verseOffsetsRef.current[item.verse];
      if (typeof offset !== "number") continue;
      if (offset <= top) {
        verse = item.verse;
        verseTop = offset;
        continue;
      }
      break;
    }
    const height = verseHeightsRef.current[verse];
    const offset = verseTop !== undefined && height && height > 0
      ? Math.min(1, Math.max(0, (top - verseTop) / height))
      : 0;
    return { offset, verse };
  }, [chapterVerses, readerTopOcclusion, splitMode]);
  const mirrorHighlights = useMemo(
    () => mirrorHighlightsFor(mirror.record, position.book, position.chapter),
    [mirror.record, position.book, position.chapter],
  );
  const mirrorSelection = useMemo(
    () => mirrorSelectedVerses(mirror.record, position.book, position.chapter),
    [mirror.record, position.book, position.chapter],
  );
  useReadingMirrorPublisher({
    getActivity: () => lastReaderActivityRef.current,
    getAnchor: getMirrorAnchor,
    groupId: state.currentGroupId,
    highlights: pageHighlights[chapterKey],
    mode: splitMode ? "split" : "single",
    position,
    scope: readingShare.scope,
    secondaryVersionId: splitMode ? splitSecondaryVersionId : undefined,
    selection: selectedVerseNumbers,
    splitRatio,
    splitSync: splitSyncEnabled,
    userId: state.currentUserId,
    versionId: bibleVersionId,
  });
  const selectedHighlightIds = useMemo(() => {
    if (selectedVerseRanges.length === 0) return [];

    return state.bibleHighlights
      .filter(
        (highlight) =>
          highlight.book === selectionPosition.book &&
          highlight.chapter === selectionPosition.chapter &&
          highlight.translation === actionVersion.translation &&
          selectedVerseRanges.some((range) => verseRangesOverlap(range, { start: highlight.startVerse, end: highlight.endVerse })),
      )
      .map((highlight) => highlight.id);
  }, [actionVersion.translation, selectionPosition.book, selectionPosition.chapter, selectedVerseRanges, state.bibleHighlights]);
  const crossReferenceKey = crossReferencePosition
    ? `${bibleVersionId}:${crossReferencePosition.book}:${crossReferencePosition.chapter}:${crossReferencePosition.verse}` : "";
  const [loadedCrossReferences, setLoadedCrossReferences] = useState<{ key: string; references: BibleCrossReference[] }>();
  const selectedCrossReferences = loadedCrossReferences?.key === crossReferenceKey ? loadedCrossReferences.references : [];
  useEffect(() => {
    if (!crossReferencePosition) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      const results = bibleCrossReferences(crossReferencePosition, bibleVersionId);
      if (active) setLoadedCrossReferences({ key: crossReferenceKey, references: results });
    });
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [crossReferenceKey]);
  const previousChapter = useMemo(() => previousBibleChapter(position.book, position.chapter), [position.book, position.chapter]);
  const nextChapter = useMemo(() => nextBibleChapter(position.book, position.chapter), [position.book, position.chapter]);
  const readerFontFamily = fontFamilyFor(fontId);
  const readerLineHeight = Math.round(fontSize * 1.62);
  const contentWidth = width >= 780 ? 720 : undefined;
  const selectedVerseBarVisible = selectedVerseRanges.length > 0 && !mirrorSession;
  const chapterControlsVisible = !mirrorSession && !selectedVerseBarVisible && !(hasAudioSelection && activelyFollowingAudio);
  const audioMiniBottom = tabBarHeight(insets.bottom);
  const floatingControlsBottom = audioMiniBottom + (hasAudioSelection ? audioMiniHeight : 0) + 16;
  const activeFloatingControlsHeight = selectedVerseBarVisible
    ? selectionControlsHeight
    : chapterControlsVisible ? chapterControlsHeight : 0;
  const readerBottomPadding = Math.max(insets.bottom + 120, floatingControlsBottom + activeFloatingControlsHeight + 28);
  const readerToastBottom = floatingControlsBottom + activeFloatingControlsHeight + 14;
  const readerCanGoBack = canReturnToSearch || navigation.canGoBack();
  const group = state.groups.find((item) => item.id === state.currentGroupId);

  useEffect(() => {
    if (readerBiblePlans.length === 0) {
      setSelectedPlanId(undefined);
      return;
    }
    if (!selectedPlanId || !readerBiblePlans.some((plan) => plan.id === selectedPlanId)) {
      setSelectedPlanId(readerBiblePlans[0].id);
    }
  }, [readerBiblePlans, selectedPlanId]);

  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  const showTemporaryHighlight = useCallback((nextPosition: BiblePosition) => {
    if (highlightTimeoutRef.current) {
      clearTimeout(highlightTimeoutRef.current);
    }

    setHighlightedPosition(nextPosition);
    highlightTimeoutRef.current = setTimeout(() => {
      setHighlightedPosition(undefined);
      highlightTimeoutRef.current = undefined;
    }, 1400);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const signedIn = state.isSignedIn;

    if (!storageKey) {
      setPreferencesReady(true);
      return () => {
        active = false;
      };
    }

    const sync: BibleReaderPreferenceSyncStatus = {
      userId: signedIn ? state.currentUserId : undefined,
      connectionKnown: false,
      connected: false,
      cloudResolved: false,
      updatedAt: 0,
      lastSignature: "",
    };
    readerPreferencesSyncRef.current = sync;
    setPreferencesReady(false);
    let localLoaded = false;
    let didHydrate = false;
    let confirmedCloudRead = false;
    let reconciliationQueue = Promise.resolve();
    const fallbackTimeout = setTimeout(() => {
      if (active && localLoaded && !didHydrate) applyLocalFallback();
    }, 3000);

    const applySnapshot = (snapshot: StoredBibleReaderPreferences, source: "local" | "cloud") => {
      if (!active) return;
      if (source === "cloud" && sync.localSnapshot && sync.localSnapshot.updatedAt > snapshot.updatedAt) return;
      const nextPreferences: BibleReaderPreferences = source === "cloud"
        ? { ...snapshot.preferences, appTheme: "light" }
        : snapshot.preferences;
      const signature = readerPreferencesSignature(nextPreferences);
      const unchanged = didHydrate && sync.lastSignature === signature;
      const appliedSnapshot = { preferences: nextPreferences, updatedAt: snapshot.updatedAt };
      const pendingSave = pendingReaderCloudSaveRef.current;
      if (pendingSave?.sync === sync && pendingSave.snapshot.updatedAt <= snapshot.updatedAt) {
        pendingReaderCloudSaveRef.current = undefined;
      }
      sync.localSnapshot = appliedSnapshot;
      sync.updatedAt = snapshot.updatedAt;
      sync.lastSignature = signature;
      didHydrate = true;
      clearTimeout(fallbackTimeout);
      void AsyncStorage.setItem(storageKey, serializeStoredBibleReaderPreferences(appliedSnapshot));

      // Acknowledging our own save must not become another verse navigation.
      // Its delayed echo can arrive during the very next chapter gesture.
      if (unchanged) return;

      verseOffsetsRef.current = {};
      readerScrollIntent.current.request(readerChapterKey(nextPreferences.bibleVersionId, nextPreferences.position), { kind: "verse", verse: nextPreferences.position.verse });
      programmaticTopRef.current = false;
      setNavigationRevision(value => value + 1);
      positionRef.current = nextPreferences.position;
      historyRef.current = nextPreferences.history;
      setHistory(nextPreferences.history);
      setPosition(nextPreferences.position);
      setBibleVersionId(nextPreferences.bibleVersionId);
      setActionVersionId(nextPreferences.bibleVersionId);
      if (nextPreferences.compareEnabled && nextPreferences.compareSecondaryVersionId &&
        nextPreferences.compareSecondaryVersionId !== nextPreferences.bibleVersionId) {
        setSplitSecondaryVersionId(nextPreferences.compareSecondaryVersionId);
        setSplitMode(true);
      } else {
        setSplitMode(false);
      }
      setSplitRatio(nextPreferences.compareRatio ?? 0.5);
      setSplitSyncEnabled(nextPreferences.compareSync ?? true);
      notifyBibleVersionPreferenceChanged(nextPreferences.bibleVersionId);
      setFontId(nextPreferences.fontId);
      setFontSize(nextPreferences.fontSize);
      setFlowingParagraphText(nextPreferences.flowingParagraphText);
      setPreferencesReady(true);
    };

    function applyLocalFallback() {
      if (!active || !localLoaded || didHydrate) return;
      applySnapshot(sync.localSnapshot ?? { preferences: parsePreferences(null, language), updatedAt: 0 }, "local");
    }

    async function reconcileCloudSnapshot(cloudSnapshot: StoredBibleReaderPreferences | null) {
      if (!active || !signedIn || !sync.connected) return;

      const localSnapshot = sync.localSnapshot;
      if (cloudSnapshot && localSnapshot && localSnapshot.updatedAt > cloudSnapshot.updatedAt) {
        try {
          const savedSnapshot = await saveCloudBibleReaderPreferences(state.currentUserId as string, localSnapshot);
          if (!active) return;
          sync.cloudResolved = true;
          applySnapshot(savedSnapshot ?? localSnapshot, savedSnapshot ? "cloud" : "local");
        } catch {
          sync.cloudResolved = false;
          applyLocalFallback();
        }
        return;
      }

      if (cloudSnapshot) {
        sync.cloudResolved = true;
        applySnapshot(cloudSnapshot, "cloud");
        return;
      }

      if (localSnapshot) {
        const migrationSnapshot = {
          preferences: localSnapshot.preferences,
          updatedAt: Math.max(localSnapshot.updatedAt, Date.now()),
        };
        try {
          const savedSnapshot = await saveCloudBibleReaderPreferences(state.currentUserId as string, migrationSnapshot);
          if (!active) return;
          sync.cloudResolved = true;
          applySnapshot(savedSnapshot ?? migrationSnapshot, savedSnapshot ? "cloud" : "local");
        } catch {
          sync.cloudResolved = false;
          applyLocalFallback();
        }
        return;
      }

      sync.cloudResolved = true;
      applySnapshot({ preferences: parsePreferences(null, language), updatedAt: 0 }, "local");
    }

    function enqueueReconciliation(snapshot: StoredBibleReaderPreferences | null) {
      reconciliationQueue = reconciliationQueue
        .then(() => reconcileCloudSnapshot(snapshot))
        .catch(() => applyLocalFallback());
    }

    async function refreshFromCloud() {
      if (!active || !signedIn || !localLoaded || !sync.connected) return;
      try {
        const cloudSnapshot = await fetchCloudBibleReaderPreferences(state.currentUserId as string);
        if (!active || !sync.connected) return;
        confirmedCloudRead = true;
        enqueueReconciliation(cloudSnapshot);
      } catch {
        if (!didHydrate) applyLocalFallback();
      }
    }

    let stopCloudListener = () => {};
    let stopConnectionListener = () => {};
    if (signedIn) {
      stopCloudListener = listenForCloudBibleReaderPreferences(
        state.currentUserId as string,
        (snapshot) => {
          if (active && sync.connected && confirmedCloudRead) enqueueReconciliation(snapshot);
        },
        () => {
          if (!didHydrate) applyLocalFallback();
        },
      );
      stopConnectionListener = listenForDatabaseConnection(
        (connected) => {
          sync.connectionKnown = true;
          sync.connected = connected;
          if (!connected) {
            sync.cloudResolved = false;
            confirmedCloudRead = false;
            applyLocalFallback();
            return;
          }
          void refreshFromCloud();
        },
        () => {
          sync.connectionKnown = true;
          sync.connected = false;
          sync.cloudResolved = false;
          applyLocalFallback();
        },
      );
    }

    void AsyncStorage.getItem(storageKey).then((value) => {
      if (!active) return;
      sync.localSnapshot = readStoredBibleReaderPreferences(value) ?? undefined;
      sync.updatedAt = sync.localSnapshot?.updatedAt ?? 0;
      localLoaded = true;
      // A signed-out reader keeps every preference on the device only.
      if (!signedIn) {
        if (sync.localSnapshot) applyLocalFallback();
        else applySnapshot({ preferences: parsePreferences(null, language), updatedAt: 0 }, "local");
        return;
      }
      // Paint from the on-device snapshot immediately; the cloud copy still
      // reconciles below and only moves the reader when it is genuinely newer.
      if (sync.localSnapshot) applyLocalFallback();
      if (sync.connected) void refreshFromCloud();
      else if (sync.connectionKnown) applyLocalFallback();
    }).catch(() => {
      if (!active) return;
      localLoaded = true;
      if (!signedIn) {
        applySnapshot({ preferences: parsePreferences(null, language), updatedAt: 0 }, "local");
        return;
      }
      if (sync.connected) void refreshFromCloud();
      else if (sync.connectionKnown) applyLocalFallback();
    });

    return () => {
      active = false;
      clearTimeout(fallbackTimeout);
      stopCloudListener();
      stopConnectionListener();
    };
  }, [state.currentUserId, state.isSignedIn, storageKey]);

  useEffect(() => {
    if (!storageKey || !preferencesReady || mirrorSession) return;

    const sync = readerPreferencesSyncRef.current;
    if (sync.userId !== (state.isSignedIn ? state.currentUserId : undefined)) return;
    const payload: BibleReaderPreferences = {
      appTheme: "light",
      bibleVersionId,
      compareEnabled: splitMode && splitSecondaryVersionId !== bibleVersionId,
      compareRatio: splitRatio,
      compareSecondaryVersionId: splitSecondaryVersionId,
      compareSync: splitSyncEnabled,
      fontId,
      fontSize,
      position,
      history,
      readerTheme: "light",
      showVerseNumbers,
      flowingParagraphText,
    };
    const signature = readerPreferencesSignature(payload);

    const scheduleCloudSave = (pending: PendingBibleReaderCloudSave) => setTimeout(() => {
      if (pendingReaderCloudSaveRef.current !== pending) return;
      pendingReaderCloudSaveRef.current = undefined;
      const currentSync = readerPreferencesSyncRef.current;
      if (currentSync !== pending.sync || !currentSync.connected || !currentSync.cloudResolved) return;
      void saveCloudBibleReaderPreferences(pending.userId, pending.snapshot).catch(() => {
        currentSync.cloudResolved = false;
      });
    }, 700);

    if (sync.lastSignature === signature) {
      if (sync.localSnapshot && sync.localSnapshot.preferences.appTheme !== "light") {
        const localSnapshot: StoredBibleReaderPreferences = {
          preferences: { ...sync.localSnapshot.preferences, appTheme: "light" },
          updatedAt: sync.localSnapshot.updatedAt,
        };
        sync.localSnapshot = localSnapshot;
        void AsyncStorage.setItem(storageKey, serializeStoredBibleReaderPreferences(localSnapshot));
      }
      const pendingSave = pendingReaderCloudSaveRef.current;
      if (pendingSave?.sync === sync && sync.connected && sync.cloudResolved) {
        const timeout = scheduleCloudSave(pendingSave);
        return () => clearTimeout(timeout);
      }
      return;
    }

    const candidate: StoredBibleReaderPreferences = {
      preferences: payload,
      updatedAt: Math.max(Date.now(), sync.updatedAt + 1),
    };
    sync.localSnapshot = candidate;
    sync.updatedAt = candidate.updatedAt;
    sync.lastSignature = signature;
    void AsyncStorage.setItem(storageKey, serializeStoredBibleReaderPreferences(candidate));
    if (!state.isSignedIn || !sync.connected || !sync.cloudResolved || !state.currentUserId) return;

    const pendingSave = { userId: state.currentUserId, snapshot: candidate, sync };
    pendingReaderCloudSaveRef.current = pendingSave;
    const timeout = scheduleCloudSave(pendingSave);

    return () => clearTimeout(timeout);
  }, [bibleVersionId, fontId, fontSize, flowingParagraphText, history, mirrorSession, position, preferencesReady, showVerseNumbers, splitMode, splitRatio, splitSecondaryVersionId, splitSyncEnabled, state.currentUserId, state.isSignedIn, storageKey]);

  useEffect(() => {
    return () => {
      const pendingSave = pendingReaderCloudSaveRef.current;
      pendingReaderCloudSaveRef.current = undefined;
      if (!pendingSave || !pendingSave.sync.connected || !pendingSave.sync.cloudResolved) return;
      void saveCloudBibleReaderPreferences(pendingSave.userId, pendingSave.snapshot).catch(() => {
        pendingSave.sync.cloudResolved = false;
      });
    };
  }, []);

  useEffect(() => {
    setSelectedVerseNumbers([]);
    setSelectedFootnote(undefined);
  }, [position.book, position.chapter]);

  useEffect(() => {
    setSelectedFootnote(undefined);
    if (!splitMode) setActionVersionId(bibleVersionId);
  }, [bibleVersionId, splitMode]);

  useEffect(() => {
    setTabSwipeLocked(splitMode);
    return () => setTabSwipeLocked(false);
  }, [splitMode]);

  const tryScrollToVerse = useCallback((verse: number, animated: boolean, request = readerScrollIntent.current.pending) => {
    if (!request || request.target.kind !== "verse" || request.target.verse !== verse ||
      !readerScrollIntent.current.isCurrent(request, chapterKey) || layoutChapterKeyRef.current !== readerLayoutKey) return false;
    const offset = verseOffsetsRef.current[verse];
    if (typeof offset !== "number") return false;
    readerScrollIntent.current.complete(request);
    programmaticTopRef.current = false;
    programmaticScrollVerseRef.current = verse;
    stopHeaderTracking();
    scrollRef.current?.scrollTo({ animated, y: Math.max(0, offset - readerTopOcclusion() - 18) });
    return true;
  }, [chapterKey, readerLayoutKey, stopHeaderTracking, readerTopOcclusion]);

  /** Restore a precise place (verse plus how far into it) after compare closes. */
  const tryScrollToAnchor = useCallback((request = readerScrollIntent.current.pending) => {
    if (!request || request.target.kind !== "anchor" || !readerScrollIntent.current.isCurrent(request, chapterKey) ||
      layoutChapterKeyRef.current !== readerLayoutKey) return false;
    const { fraction, verse } = request.target;
    const offset = verseOffsetsRef.current[verse];
    if (typeof offset !== "number") return false;
    const height = verseHeightsRef.current[verse] ?? 0;
    readerScrollIntent.current.complete(request);
    programmaticTopRef.current = false;
    programmaticScrollVerseRef.current = verse;
    stopHeaderTracking();
    const y = Math.max(0, offset + (height > 0 ? Math.min(1, Math.max(0, fraction)) * height : 0) - readerTopOcclusion() - READER_ANCHOR_LINE);
    readerScrollOffsetRef.current = y;
    scrollRef.current?.scrollTo({ animated: false, y });
    return true;
  }, [chapterKey, readerLayoutKey, readerTopOcclusion, stopHeaderTracking]);

  const tryScrollToChapterTop = useCallback((request = readerScrollIntent.current.pending) => {
    if (!request || request.target.kind !== "top" || !readerScrollIntent.current.isCurrent(request, chapterKey) ||
      loadedChapter?.key !== chapterKey || !scrollRef.current) return;
    programmaticScrollVerseRef.current = undefined;
    programmaticTopRef.current = true;
    readerScrollOffsetRef.current = 0;
    stopHeaderTracking();
    scrollRef.current.scrollTo({ y: 0, animated: false });
    readerScrollIntent.current.complete(request);
    if (chapterFeedbackRevisionRef.current === request.revision) {
      chapterFeedbackRevisionRef.current = undefined;
      chapterSelectionHaptic();
    }
  }, [chapterKey, loadedChapter?.key, stopHeaderTracking]);

  const fulfillReaderScroll = useCallback(() => {
    const request = readerScrollIntent.current.pending;
    if (!request) return false;
    if (request.target.kind === "top") {
      tryScrollToChapterTop(request);
      return true;
    }
    if (request.target.kind === "anchor") return tryScrollToAnchor(request);
    return tryScrollToVerse(request.target.verse, false, request);
  }, [tryScrollToAnchor, tryScrollToChapterTop, tryScrollToVerse]);

  useLayoutEffect(() => { fulfillReaderScroll(); }, [fulfillReaderScroll, navigationRevision, readerLayoutKey]);

  const scrollToAudioVerse = useCallback(() => {
    if (pagerInteractingRef.current || !isAudioPageFocused || !activelyFollowingAudio || !audioMatchesChapter || loadedChapter?.key !== chapterKey) return;
    if (AppState.currentState !== "active") return;
    audioFollowScroll.current.tryScroll(chapterKey, (verse, done) => {
      if (!readerViewportRef.current) return;
      const row = verseRowsRef.current[verse];
      if (!flowingParagraphText && !row) return;
      // Window bounds and the scroll offset are read at different moments.
      // If the reader moved while a native measurement was in flight, mixing
      // the older bounds with the newer offset would scroll to another verse.
      const offset = readerScrollOffsetRef.current;
      const finish = (value: Omit<Parameters<typeof done>[0], "offset">) => {
        if (layoutChapterKeyRef.current !== readerLayoutKey) return;
        if (AppState.currentState !== "active") return;
        if (readerScrollOffsetRef.current !== offset) { requestAnimationFrame(scrollToAudioVerse); return; }
        done({ ...value, offset });
      };
      readerViewportRef.current.measureInWindow((_x, y, _w, viewportHeight) => {
        if (layoutChapterKeyRef.current !== readerLayoutKey) return;
        if (AppState.currentState !== "active") return;
        const topInset = readerTopOcclusion();
        const viewport = { y: y + topInset, height: viewportHeight - topInset };
        if (flowingParagraphText) {
          // Paragraph verses share a potentially very tall native Text node.
          // Convert their measured content bounds into window coordinates;
          // measuring that entire node can fail once its origin is offscreen.
          const verseOffset = verseOffsetsRef.current[verse];
          const verseHeight = verseHeightsRef.current[verse];
          if (!Number.isFinite(verseOffset) || !Number.isFinite(verseHeight)) return;
          const contentOffset = readerScrollOffsetRef.current;
          finish({
            verse: { y: y + verseOffset - contentOffset, height: verseHeight },
            viewport,
            controlsTop: audioMiniTop ?? y + viewportHeight,
          });
          return;
        }
        row!.measureInWindow((_vx, verseY, _vw, verseHeight) => finish({
          verse: { y: verseY, height: verseHeight }, viewport,
          controlsTop: audioMiniTop ?? y + viewportHeight,
        }));
      });
    }, (offset, verse) => {
      programmaticTopRef.current = false;
      programmaticScrollVerseRef.current = verse;
      stopHeaderTracking();
      scrollRef.current?.scrollTo({ animated: true, y: offset });
    });
  }, [isAudioPageFocused, activelyFollowingAudio, audioMatchesChapter, loadedChapter?.key, chapterKey, audioMiniTop, flowingParagraphText, readerLayoutKey, readerTopOcclusion, stopHeaderTracking]);

  const refreshAudioFollow = useCallback(() => {
    if (!spokenVerse || !isAudioPageFocused || !activelyFollowingAudio || !audioMatchesChapter) return;
    audioFollowScroll.current.request(chapterKey, spokenVerse);
    if (audioFollowFrameRef.current !== undefined) return;
    audioFollowFrameRef.current = requestAnimationFrame(() => {
      audioFollowFrameRef.current = undefined;
      scrollToAudioVerse();
    });
  }, [spokenVerse, isAudioPageFocused, activelyFollowingAudio, audioMatchesChapter, chapterKey, scrollToAudioVerse]);
  const refreshAudioFollowRef = useRef(refreshAudioFollow);
  refreshAudioFollowRef.current = refreshAudioFollow;
  useEffect(() => () => {
    if (audioFollowFrameRef.current !== undefined) cancelAnimationFrame(audioFollowFrameRef.current);
  }, []);

  // A completed visibility check can be invalidated by an animation finishing
  // later or by Android restoring the scroll position after background audio.
  // Recheck on every playback tick as well as when the reader becomes visible
  // again, for row and paragraph layouts alike.
  const lastFollowPositionRef = useRef(audio.position);
  useEffect(() => {
    if (!audio.playWhenReady || lastFollowPositionRef.current === audio.position) return;
    lastFollowPositionRef.current = audio.position;
    refreshAudioFollow();
  }, [audio.position, audio.playWhenReady, refreshAudioFollow]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") refreshAudioFollow();
    });
    return () => subscription.remove();
  }, [refreshAudioFollow]);

  const ensureVerseVisibleAboveSelection = useCallback((verse: number) => {
    const verseRow = verseRowsRef.current[verse];
    if (!verseRow) return;

    verseRow.measureInWindow((_x, y, _width, verseHeight) => {
      const selectionTop = height - floatingControlsBottom - selectionControlsHeight;
      const overlap = y + verseHeight - selectionTop + 36;
      if (overlap <= 0) return;

      stopHeaderTracking();
      scrollRef.current?.scrollTo({
        animated: true,
        y: Math.max(0, readerScrollOffsetRef.current + overlap),
      });
    });
  }, [floatingControlsBottom, height, selectionControlsHeight, stopHeaderTracking]);

  useEffect(() => {
    if (selectedVerseNumbers.length === 0) return;
    // A selection made in an independently paged secondary pane must not scroll
    // the primary reader, which is on another chapter.
    if (selectedVersePosition && (selectedVersePosition.book !== position.book || selectedVersePosition.chapter !== position.chapter)) return;
    const selectedVerse = selectedVerseNumbers[selectedVerseNumbers.length - 1];
    requestAnimationFrame(() => ensureVerseVisibleAboveSelection(selectedVerse));
  }, [ensureVerseVisibleAboveSelection, position.book, position.chapter, selectedVerseNumbers, selectedVersePosition]);

  const jumpToPosition = useCallback(
    (nextPosition: Partial<BiblePosition>, { scroll: shouldScroll = true, highlight: shouldHighlight = false, fromAudio = false, fromMirror = false, intent = "verse", haptic = intent === "chapter" }: ReaderNavigationOptions = {}) => {
      cancelAudioSelection();
      // A deliberate move away from the mirrored page pauses the mirror rather
      // than having it drag the reader back on the next update.
      if (mirrorSession && !fromMirror && !mirrorPaused) setMirrorPaused(true);
      if (!fromAudio) { revealReaderHeader(); setFollowAudio(false); audioFollowScroll.current.cancel(); }
      const normalized = normalizeBiblePosition(nextPosition, fromAudio ? "reformationsbibeln2026" : bibleVersionId);
      const current = positionRef.current;
      programmaticScrollVerseRef.current = undefined;
      programmaticTopRef.current = false;
      chapterFeedbackRevisionRef.current = undefined;
      readerScrollIntent.current.cancel();
      const nextHistory = visitBiblePosition(historyRef.current, normalized);
      if (nextHistory !== historyRef.current) {
        historyRef.current = nextHistory;
        setHistory(nextHistory);
      }
      const sameChapter = current.book === normalized.book && current.chapter === normalized.chapter;

      if (!sameChapter) {
        verseOffsetsRef.current = {};
        verseRowsRef.current = {};
        setSelectedVerseNumbers([]);
        selectedVerseChapterRef.current = "";
      }

      if (shouldScroll) {
        const request = readerScrollIntent.current.request(readerChapterKey(fromAudio ? "reformationsbibeln2026" : bibleVersionId, normalized),
          intent === "chapter" ? { kind: "top" } : { kind: "verse", verse: normalized.verse });
        if (haptic && intent === "chapter") {
          // Split mode has no single-reader pager to tick when the chapter
          // lands, so the shared chapter controls tick here instead.
          if (splitMode) chapterSelectionHaptic();
          else chapterFeedbackRevisionRef.current = request.revision;
        }
        if (sameChapter && intent === "verse") {
          requestAnimationFrame(() => tryScrollToVerse(normalized.verse, !reducedMotion, request));
        }
      }

      positionRef.current = normalized;
      setPosition(normalized);
      setNavigationRevision(value => value + 1);
      if (shouldHighlight) {
        showTemporaryHighlight(normalized);
      }
    },
    [bibleVersionId, showTemporaryHighlight, tryScrollToVerse, cancelAudioSelection, reducedMotion, revealReaderHeader, mirrorPaused, mirrorSession, splitMode],
  );

  // A bookmark or ribbon opens the reader with book/chapter/verse. The key
  // guard prevents a tab focus from re-jumping after the reader moved.
  useEffect(() => {
    const book = planParams.book;
    const chapter = Number(planParams.chapter);
    const verse = Number(planParams.verse);
    if (!preferencesReady || !book || !Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) return;
    const key = `${book}:${chapter}:${verse}:${planParams.scan ?? ""}`;
    if (handledBookmarkJump.current === key) return;
    handledBookmarkJump.current = key;
    jumpToPosition({ book, chapter, verse }, { highlight: true });
  }, [jumpToPosition, planParams.book, planParams.chapter, planParams.scan, planParams.verse, preferencesReady]);

  const followReader = useCallback((entry: ReadingEntry) => {
    const name = memberById.get(entry.userId)?.name ?? t("common.someone");
    setReadingVisible(false);
    setReadingBubbleVisible(false);
    setMirrorPaused(false);
    setMirrorCompareCollapsed(false);
    setFollowAudio(false);
    audioFollowScroll.current.cancel();
    readerScrollIntent.current.cancel();
    if (!mirrorSession) mirrorReturnRef.current = {
      position: positionRef.current,
      splitMode,
      splitRatio,
      splitSecondaryVersionId,
      splitSync: splitSyncEnabled,
      versionId: bibleVersionId,
    };
    setMirrorSession({ name, scope: entry.scope, userId: entry.userId });
    jumpToPosition(
      { book: entry.book, chapter: entry.chapter, verse: entry.scope === "verse" ? entry.verse ?? 1 : 1 },
      { fromMirror: true, scroll: false },
    );
    if (entry.scope === "chapter") {
      setReaderToast({
        detail: t("reading.mirror.toast.chapterOnly", { name }),
        message: t("reading.follow.toast", { name }),
        tone: "success",
      });
    }
  }, [bibleVersionId, jumpToPosition, memberById, mirrorSession, splitMode, splitRatio, splitSecondaryVersionId, splitSyncEnabled, t]);

  const mirrorRestoreRef = useRef<{
    position: BiblePosition;
    splitMode: boolean;
    splitRatio: number;
    splitSecondaryVersionId: BibleVersionId;
    splitSync: boolean;
    versionId: BibleVersionId;
  } | undefined>(undefined);
  const stopMirror = useCallback(() => {
    mirrorRestoreRef.current = mirrorReturnRef.current ?? {
      position: positionRef.current,
      splitMode,
      splitRatio,
      splitSecondaryVersionId,
      splitSync: splitSyncEnabled,
      versionId: bibleVersionId,
    };
    mirrorReturnRef.current = undefined;
    mirrorScrollTokenRef.current += 1;
    setMirrorSession(undefined);
    setMirrorPaused(false);
    setMirrorCompareCollapsed(false);
    setReadingBubbleVisible(true);
  }, [bibleVersionId, splitMode, splitRatio, splitSecondaryVersionId, splitSyncEnabled]);

  // Restore the reader's own place only after the mirror's version change, if
  // any, has been applied; the jump must use the reader's version.
  useEffect(() => {
    if (mirrorSession || !mirrorRestoreRef.current) return;
    const saved = mirrorRestoreRef.current;
    if (saved.versionId !== bibleVersionId) {
      setBibleVersionId(saved.versionId);
      return;
    }
    mirrorRestoreRef.current = undefined;
    setSplitMode(saved.splitMode);
    setSplitSecondaryVersionId(saved.splitSecondaryVersionId);
    setSplitRatio(saved.splitRatio);
    setSplitSyncEnabled(saved.splitSync);
    jumpToPosition(saved.position, { scroll: false });
  }, [bibleVersionId, jumpToPosition, mirrorSession]);

  // A followed reader in compare mode brings both panes with them. The follower
  // can collapse to one pane locally without changing the sharer's view.
  useEffect(() => {
    if (!mirrorSession) return;
    const record = mirror.record;
    if (!record) return;
    if (record.mode !== "split") {
      if (splitMode) setSplitMode(false);
      return;
    }
    if (!record.secondaryVersionId || !isBibleVersionId(record.secondaryVersionId)) return;
    if (record.versionId && isBibleVersionId(record.versionId) && record.versionId !== bibleVersionId) {
      setBibleVersionId(record.versionId);
    }
    if (!splitMode) setSplitMode(true);
    if (splitSecondaryVersionId !== record.secondaryVersionId) setSplitSecondaryVersionId(record.secondaryVersionId);
    const nextRatio = record.splitRatio ?? 0.5;
    if (splitRatio !== nextRatio) setSplitRatio(nextRatio);
    const nextSync = record.splitSync ?? true;
    if (splitSyncEnabled !== nextSync) setSplitSyncEnabled(nextSync);
  }, [bibleVersionId, mirror.record, mirrorSession, splitMode, splitRatio, splitSecondaryVersionId, splitSyncEnabled]);

  const scrollMirrorTo = useCallback((record: MirrorRecord) => {
    if (!mirrorSession || mirrorPaused) return false;
    if (positionRef.current.book !== record.book || positionRef.current.chapter !== record.chapter) return false;
    if (layoutChapterKeyRef.current !== readerLayoutKey) return false;
    const verseTop = verseOffsetsRef.current[record.anchorVerse];
    if (typeof verseTop !== "number") return false;
    const height = verseHeightsRef.current[record.anchorVerse] ?? 0;
    const extra = height > 0 ? record.anchorOffset * height : 0;
    programmaticTopRef.current = false;
    programmaticScrollVerseRef.current = record.anchorVerse;
    stopHeaderTracking();
    scrollRef.current?.scrollTo({
      animated: !reducedMotion,
      y: Math.max(0, verseTop - readerTopOcclusion() - 18 + extra),
    });
    return true;
  }, [mirrorPaused, mirrorSession, readerLayoutKey, readerTopOcclusion, reducedMotion, stopHeaderTracking]);

  // Apply the mirrored position. Offsets are anchors, not pixels, so the two
  // readers can use different fonts and devices and still see the same spot.
  useEffect(() => {
    if (!mirrorSession || mirrorPaused || showSplit) return undefined;
    if ((mirrorEntry?.scope ?? mirrorSession.scope) === "chapter") {
      if (!mirrorEntry) return undefined;
      if (positionRef.current.book === mirrorEntry.book && positionRef.current.chapter === mirrorEntry.chapter) return undefined;
      jumpToPosition({ book: mirrorEntry.book, chapter: mirrorEntry.chapter, verse: 1 }, { fromMirror: true, scroll: false });
      return undefined;
    }

    const record = mirror.record;
    if (!record) return undefined;
    if (record.versionId && record.versionId !== bibleVersionId && isBibleVersionId(record.versionId)) {
      setBibleVersionId(record.versionId);
      return undefined;
    }
    if (positionRef.current.book !== record.book || positionRef.current.chapter !== record.chapter) {
      jumpToPosition({ book: record.book, chapter: record.chapter, verse: record.anchorVerse }, { fromMirror: true, scroll: false });
      return undefined;
    }

    const token = ++mirrorScrollTokenRef.current;
    let attempts = 0;
    const tick = () => {
      if (token !== mirrorScrollTokenRef.current) return;
      if (scrollMirrorTo(record)) return;
      if (attempts++ > 120) return;
      requestAnimationFrame(tick);
    };
    const frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      if (mirrorScrollTokenRef.current === token) mirrorScrollTokenRef.current += 1;
    };
  }, [bibleVersionId, jumpToPosition, mirror.record, mirrorEntry, mirrorPaused, mirrorSession, navigationRevision, scrollMirrorTo, showSplit]);

  const hadAudioSession = useRef(false);
  useEffect(() => {
    if (boundedAudioPending) {
      setFollowedAudioPassageKey(undefined);
      setFollowAudio(false);
      audioFollowScroll.current.cancel();
    }
  }, [audio.pendingRequest, audio.pendingTopic, boundedAudioPending]);

  useEffect(() => {
    if (audio.session && !audio.session.passage && !audio.session.topic && !boundedAudioPending && !hadAudioSession.current) setFollowAudio(true);
    if (!hasAudioSelection) {
      audioFollowScroll.current.cancel();
      setFollowedAudioPassageKey(undefined);
      if (hadAudioSession.current && !boundedAudioPending) setFollowAudio(true);
    }
    hadAudioSession.current = hasAudioSelection;
  }, [audio.session, hasAudioSelection, boundedAudioPending]);

  useEffect(() => {
    if (!audioChapter || !activelyFollowingAudio || !isAudioPageFocused || !spokenVerse) { audioFollowScroll.current.cancel(); return; }
    readerScrollIntent.current.cancel();
    const targetKey = `reformationsbibeln2026:${audioChapter.book}:${audioChapter.chapter}`;
    audioFollowScroll.current.request(targetKey, spokenVerse);
    if (bibleVersionId !== "reformationsbibeln2026") setBibleVersionId("reformationsbibeln2026");
    if (positionRef.current.book !== audioChapter.book || positionRef.current.chapter !== audioChapter.chapter) {
      jumpToPosition({ book: audioChapter.book, chapter: audioChapter.chapter, verse: spokenVerse }, { scroll: false, fromAudio: true });
    }
    const frame = requestAnimationFrame(scrollToAudioVerse);
    return () => { cancelAnimationFrame(frame); audioFollowScroll.current.cancel(); };
  }, [audioChapter?.book, audioChapter?.chapter, audio.session?.entry.manifestUrl, audioPassageKey, spokenVerse, audio.navigationRevision, audio.playWhenReady, activelyFollowingAudio, isAudioPageFocused, bibleVersionId, scrollToAudioVerse, jumpToPosition]);

  useEffect(() => {
    if (isAudioPageFocused || !mirrorSession) return;
    mirrorScrollTokenRef.current += 1;
    setMirrorSession(undefined);
    setMirrorPaused(false);
    setReadingBubbleVisible(true);
  }, [isAudioPageFocused, mirrorSession]);

  useEffect(() => {
    mirrorScrollTokenRef.current += 1;
    setMirrorSession(undefined);
    setMirrorPaused(false);
  }, [state.currentGroupId, state.currentUserId]);

  const travelHistory = useCallback((direction: -1 | 1) => {
    cancelAudioSelection();
    setFollowAudio(false); audioFollowScroll.current.cancel();
    const movedHistory = moveBibleHistory(historyRef.current, direction);
    if (movedHistory === historyRef.current) return;
    revealReaderHeader();
    const nextHistory = updateBibleHistoryPosition(movedHistory, normalizeBiblePosition(movedHistory.entries[movedHistory.index], bibleVersionId));
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    const destination = nextHistory.entries[nextHistory.index];
    const current = positionRef.current;
    programmaticScrollVerseRef.current = undefined;
    programmaticTopRef.current = false;
    const sameChapter = current.book === destination.book && current.chapter === destination.chapter;
    if (!sameChapter) {
      verseOffsetsRef.current = {};
      verseRowsRef.current = {};
      setSelectedVerseNumbers([]);
    }
    const request = readerScrollIntent.current.request(readerChapterKey(bibleVersionId, destination), { kind: "verse", verse: destination.verse });
    if (sameChapter) requestAnimationFrame(() => tryScrollToVerse(destination.verse, !reducedMotion, request));
    positionRef.current = destination;
    setPosition(destination);
    setNavigationRevision(value => value + 1);
  }, [bibleVersionId, tryScrollToVerse, cancelAudioSelection, reducedMotion, revealReaderHeader]);

  useEffect(() => {
    if (!preferencesReady || !planParams.planId || !planParams.planJump || handledPlanJump.current === planParams.planJump) return;
    const plan = activeBiblePlans.find((item) => item.id === planParams.planId);
    const day = plan?.days.find((item) => item.dayNumber === Number(planParams.planDay));
    const start = firstPositionForPlanDay(day);
    if (!plan || !day || !start) return;
    handledPlanJump.current = planParams.planJump;
    setSelectedPlanId(plan.id);
    setSelectedPlanDayNumber(day.dayNumber);
    jumpToPosition(start, { highlight: true });
  }, [activeBiblePlans, jumpToPosition, planParams.planId, planParams.planDay, planParams.planJump, preferencesReady]);

  const jumpToSelectedPlanDay = useCallback(() => {
    const start = firstPositionForPlanDay(selectedPlanCurrentDay?.day);
    if (start) {
      jumpToPosition(start, { highlight: true });
    }
  }, [jumpToPosition, selectedPlanCurrentDay?.day]);

  const toggleSelectedPlanDay = useCallback(async () => {
    if (!selectedPlan || !selectedPlanCurrentDay?.day) return;
    await dispatch({
      type: "markBiblePlanDay",
      planId: selectedPlan.id,
      dayNumber: selectedPlanCurrentDay.day.dayNumber,
      read: !selectedPlanCurrentDay.day.completedAt,
    });
  }, [dispatch, selectedPlan, selectedPlanCurrentDay]);

  const chooseBibleVersion = useCallback((nextVersionId: BibleVersionId) => {
    cancelAudioSelection();
    revealReaderHeader();
    setFollowAudio(false); audioFollowScroll.current.cancel();
    const nextPosition = normalizeBiblePosition(positionRef.current, nextVersionId);
    readerScrollIntent.current.request(readerChapterKey(nextVersionId, nextPosition), { kind: "verse", verse: nextPosition.verse });
    programmaticTopRef.current = false;
    chapterFeedbackRevisionRef.current = undefined;
    setNavigationRevision(value => value + 1);
    positionRef.current = nextPosition;
    setPosition(nextPosition);
    const entries: BiblePosition[] = [];
    let index = 0;
    historyRef.current.entries.forEach((entry, entryIndex) => {
      const normalized = normalizeBiblePosition(entry, nextVersionId);
      if (!entries.length || !sameBiblePosition(entries[entries.length - 1], normalized)) entries.push(normalized);
      if (entryIndex === historyRef.current.index) index = entries.length - 1;
    });
    const nextHistory = { entries, index };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setSelectedVerseNumbers([]);
    setBibleVersionId(nextVersionId);
    notifyBibleVersionPreferenceChanged(nextVersionId);
  }, [cancelAudioSelection, revealReaderHeader]);

  const otherBibleVersionId = useCallback((exclude: BibleVersionId) => (
    bibleVersions.find((version) => version.id !== exclude)?.id ?? exclude
  ), []);

  const openSplit = useCallback(() => {
    // Capture the exact reading line before the single reader unmounts, so
    // compare opens on the same words instead of the top of the chapter.
    const entry = getMirrorAnchor();
    const entryAnchor = { fraction: entry.offset, verse: entry.verse };
    splitEntryAnchorRef.current = entryAnchor;
    splitAnchorRef.current = entryAnchor;
    setVersionPickerTarget("primary");
    setMirrorCompareCollapsed(false);
    if (splitSecondaryVersionId === bibleVersionId) {
      setSplitSecondaryVersionId(otherBibleVersionId(bibleVersionId));
    }
    setSplitMode(true);
    revealReaderHeader();
  }, [bibleVersionId, getMirrorAnchor, otherBibleVersionId, revealReaderHeader, splitSecondaryVersionId]);

  const closeSplit = useCallback(() => {
    const anchor = splitAnchorRef.current;
    if (anchor) {
      // Put the single reader back on the words compare was showing.
      readerScrollIntent.current.request(chapterKey, { fraction: anchor.fraction, kind: "anchor", verse: anchor.verse });
      programmaticScrollVerseRef.current = anchor.verse;
    }
    splitEntryAnchorRef.current = undefined;
    setSplitMode(false);
    setVersionPickerTarget("primary");
  }, [chapterKey]);

  const chooseBibleVersionForPane = useCallback((nextVersionId: BibleVersionId) => {
    if (splitMode && versionPickerTarget === "secondary") {
      setSplitSecondaryVersionId(nextVersionId === bibleVersionId ? otherBibleVersionId(bibleVersionId) : nextVersionId);
      return;
    }
    if (splitMode && nextVersionId === splitSecondaryVersionId) {
      setSplitSecondaryVersionId(bibleVersionId);
    }
    chooseBibleVersion(nextVersionId);
  }, [bibleVersionId, chooseBibleVersion, otherBibleVersionId, splitMode, splitSecondaryVersionId, versionPickerTarget]);

  const setSplitReaderPosition = useCallback((nextPosition: BiblePosition) => {
    const normalized = normalizeBiblePosition(nextPosition, bibleVersionId);
    positionRef.current = normalized;
    setPosition(normalized);
    const nextHistory = updateBibleHistoryPosition(historyRef.current, normalized);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
  }, [bibleVersionId]);

  const splitHighlightByVerse = useCallback((versionId: BibleVersionId, book: string, chapter: number) => {
    const translation = bibleVersionFor(versionId).translation;
    const byVerse: Record<number, BibleHighlightColor> = {};
    state.bibleHighlights
      .filter((highlight) => highlight.book === book && highlight.chapter === chapter && highlight.translation === translation)
      .sort((left, right) => highlightTime(right) - highlightTime(left))
      .forEach((highlight) => {
        for (let verse = highlight.startVerse; verse <= highlight.endVerse; verse += 1) {
          if (!byVerse[verse]) byVerse[verse] = highlight.color;
        }
      });
    return byVerse;
  }, [state.bibleHighlights]);

  const handleVerseLayout = useCallback(
    (verse: number, offset: number, verseHeight?: number) => {
      if (layoutChapterKeyRef.current !== readerLayoutKey) return;
      relativeVerseOffsetsRef.current[verse] = offset;
      if (verseHeight !== undefined) verseHeightsRef.current[verse] = verseHeight;
      audioSelectionLayoutChanged();
      const origin = readerContentOriginRef.current;
      if (origin === undefined) return;
      verseOffsetsRef.current[verse] = origin + offset;
      // A layout callback can arrive long after the follow request completed.
      // Re-request so a moved verse is realigned instead of left behind.
      refreshAudioFollowRef.current();
      const request = readerScrollIntent.current.pending;
      if (request?.target.kind === "anchor" && request.target.verse === verse) {
        requestAnimationFrame(() => tryScrollToAnchor(request));
      } else if (request?.target.kind === "verse" && request.target.verse === verse) {
        requestAnimationFrame(() => tryScrollToVerse(verse, !reducedMotion, request));
      }
    },
    [readerLayoutKey, tryScrollToVerse, tryScrollToAnchor, audioSelectionLayoutChanged, reducedMotion],
  );

  const handleVerseRef = useCallback((verse: number, node: MeasurableView | null) => {
    if (layoutChapterKeyRef.current !== readerLayoutKey || verseRowsRef.current[verse] === node) return;
    verseRowsRef.current[verse] = node;
    audioSelectionLayoutChanged();
  }, [readerLayoutKey, audioSelectionLayoutChanged]);

  const handleReaderOrigin = useCallback((y: number) => {
    if (layoutChapterKeyRef.current !== readerLayoutKey) return;
    readerContentOriginRef.current = y;
    audioSelectionLayoutChanged();
    for (const [verse, offset] of Object.entries(relativeVerseOffsetsRef.current)) handleVerseLayout(Number(verse), offset);
  }, [readerLayoutKey, audioSelectionLayoutChanged, handleVerseLayout]);

  const handlePagerInteraction = useCallback((active: boolean) => {
    const wasActive = pagerInteractingRef.current;
    pagerInteractingRef.current = active;
    suspendHeaderTracking(active);
    if (!active && wasActive) refreshAudioFollowRef.current();
  }, [suspendHeaderTracking]);

  const handleReaderScrollBeginDrag = useCallback(() => {
    lastReaderActivityRef.current = Date.now();
    setFollowAudio(false);
    audioFollowScroll.current.cancel();
    readerScrollIntent.current.cancel();
    chapterFeedbackRevisionRef.current = undefined;
    programmaticScrollVerseRef.current = undefined;
    programmaticTopRef.current = false;
    if (mirrorSession) {
      mirrorScrollTokenRef.current += 1;
      setMirrorPaused(true);
    }
  }, [mirrorSession]);

  const openCrossReferences = useCallback(
    (verse: number) => {
      const nextPosition = normalizeBiblePosition({ book: positionRef.current.book, chapter: positionRef.current.chapter, verse }, bibleVersionId);
      setCrossReferencePosition(nextPosition);
    },
    [bibleVersionId],
  );

  const readCrossReferenceChapter = useCallback(
    (nextPosition: BiblePosition) => {
      setCrossReferencePosition(undefined);
      jumpToPosition(nextPosition);
    },
    [jumpToPosition],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (layoutChapterKeyRef.current !== readerLayoutKey || pagerInteractingRef.current || readerScrollIntent.current.pending) return;
      if (programmaticTopRef.current) {
        if (event.nativeEvent.contentOffset.y > 1) return;
        programmaticTopRef.current = false;
      }
      readerScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      lastReaderActivityRef.current = Date.now();
      retryAudioSelection();
      const now = Date.now();
      if (now - lastScrollCommitRef.current < 140) return;

      const topOffset = event.nativeEvent.contentOffset.y + readerTopOcclusion() + 24;
      let visibleVerse = chapterVerses[0]?.verse;

      for (const item of chapterVerses) {
        const offset = verseOffsetsRef.current[item.verse];
        if (typeof offset !== "number") continue;
        if (flowingParagraphText) {
          if (offset + (verseHeightsRef.current[item.verse] ?? 0) > topOffset) {
            visibleVerse = item.verse;
            break;
          }
          visibleVerse = item.verse;
          continue;
        }
        if (offset <= topOffset) {
          visibleVerse = item.verse;
          continue;
        }
        break;
      }

      if (programmaticScrollVerseRef.current !== undefined) {
        if (flowingParagraphText && visibleVerse !== undefined &&
          verseOffsetsRef.current[visibleVerse] === verseOffsetsRef.current[programmaticScrollVerseRef.current]) {
          visibleVerse = programmaticScrollVerseRef.current;
        }
        if (visibleVerse !== programmaticScrollVerseRef.current) return;
        programmaticScrollVerseRef.current = undefined;
      }

      const current = positionRef.current;
      if (!visibleVerse || visibleVerse === current.verse) return;

      lastScrollCommitRef.current = now;
      const nextPosition = { ...current, verse: visibleVerse };
      positionRef.current = nextPosition;
      setPosition(nextPosition);
      const nextHistory = updateBibleHistoryPosition(historyRef.current, nextPosition);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    },
    [chapterVerses, flowingParagraphText, retryAudioSelection, readerLayoutKey, readerTopOcclusion],
  );

  const openSearch = useCallback(() => {
    cancelAudioSelection();
    setFollowAudio(false);
    audioFollowScroll.current.cancel();
    setSearchReturn(undefined);
    setSearchVisible(true);
  }, [cancelAudioSelection]);

  const handleReaderBack = useCallback(() => {
    if (canReturnToSearch) {
      openSearch();
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
    }
  }, [canReturnToSearch, navigation, openSearch]);

  useEffect(() => {
    if (!isAudioPageFocused || !canReturnToSearch || searchVisible) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      handleReaderBack();
      return true;
    });
    return () => listener.remove();
  }, [canReturnToSearch, handleReaderBack, isAudioPageFocused, searchVisible]);

  const handleVersePressIn = useCallback(() => {
    verseLongPressActiveRef.current = false;
  }, []);

  const handleVersePress = useCallback((verse: number, versionId: BibleVersionId = bibleVersionId, panePosition?: BiblePosition) => {
    setActionVersionId(versionId);
    if (mirrorSession) {
      setReaderToast({
        detail: t("reading.mirror.toast.viewOnly", { name: mirrorSession.name }),
        message: t("reading.mirror.readOnly"),
        tone: "success",
      });
      return;
    }
    if (verseLongPressActiveRef.current) {
      verseLongPressActiveRef.current = false;
      return;
    }

    const base = panePosition ?? positionRef.current;
    const paneIsPrimary = base.book === positionRef.current.book && base.chapter === positionRef.current.chapter;
    const nextPosition = normalizeBiblePosition({ book: base.book, chapter: base.chapter, verse }, versionId);
    const selectionChapter = `${base.book}:${base.chapter}`;
    const sameSelectionChapter = selectedVerseChapterRef.current === selectionChapter;
    selectedVerseChapterRef.current = selectionChapter;
    if (paneIsPrimary) {
      positionRef.current = nextPosition;
      setPosition(nextPosition);
      const nextHistory = updateBibleHistoryPosition(historyRef.current, nextPosition);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      setSelectedVersePosition(undefined);
    } else {
      // The independent secondary pane selects its own chapter without moving
      // the main reader (and its history) away from the primary pane.
      setSelectedVersePosition(nextPosition);
    }
    setSelectedVerseNumbers((current) => {
      const selection = sameSelectionChapter ? current : [];
      if (selection.includes(verse)) {
        return selection.filter((item) => item !== verse);
      }

      return [...selection, verse].sort((a, b) => a - b);
    });
  }, [bibleVersionId, mirrorSession, t]);

  const handleVerseLongPress = useCallback((verse: number, versionId: BibleVersionId = bibleVersionId, panePosition?: BiblePosition) => {
    setActionVersionId(versionId);
    if (mirrorSession) {
      setReaderToast({
        detail: t("reading.mirror.toast.viewOnly", { name: mirrorSession.name }),
        message: t("reading.mirror.readOnly"),
        tone: "success",
      });
      return;
    }
    pagerRef.current?.blockCurrentTouch();
    const base = panePosition ?? positionRef.current;
    const paneIsPrimary = base.book === positionRef.current.book && base.chapter === positionRef.current.chapter;
    const verseNode = paneIsPrimary ? verseRowsRef.current[verse] : undefined;
    actionReturnFocusRef.current = verseNode && "focusTarget" in verseNode ? verseNode.focusTarget : verseNode ?? null;
    verseLongPressActiveRef.current = true;
    const nextPosition = normalizeBiblePosition({ book: base.book, chapter: base.chapter, verse }, versionId);
    if (paneIsPrimary) {
      positionRef.current = nextPosition;
      setPosition(nextPosition);
      const nextHistory = updateBibleHistoryPosition(historyRef.current, nextPosition);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
    }
    setSelectedVerseNumbers([]);
    if (highlightTimeoutRef.current) {
      clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = undefined;
    }
    setHighlightedPosition(undefined);
    setSelectedVersePosition(nextPosition);
  }, [bibleVersionId, mirrorSession, t]);

  const verseForPosition = useCallback(
    (target?: BiblePosition) => {
      if (!target) return undefined;
      return buildBibleVerse(target.book, target.chapter, target.verse, target.verse, actionVersionId);
    },
    [actionVersionId],
  );


  const showSavedVerseError = useCallback(() => {
    setReaderToast({
      detail: t("bible.saved.errorDetail"),
      message: t("bible.saved.errorTitle"),
      tone: "error",
    });
  }, [t]);

  const handleSaveSelectedVerses = useCallback(async () => {
    if (selectionSaving || selectedVerseRanges.length === 0) return;

    if (selectedPassages.length === 0) {
      setReaderToast({ detail: t("bible.selection.errorDetail"), message: t("bible.selection.errorTitle"), tone: "error" });
      return;
    }

    const matchingSavedVerses = selectedPassages
      .map((selectedVerse) => state.savedVerses.find((savedVerse) => savedVerseIdentity(savedVerse) === savedVerseIdentity(selectedVerse)))
      .filter((verse): verse is SavedVerse => Boolean(verse));
    const shouldRemove = matchingSavedVerses.length === selectedPassages.length;
    const passagesToSave = selectedPassages.filter((selectedVerse) =>
      !state.savedVerses.some((savedVerse) => savedVerseIdentity(savedVerse) === savedVerseIdentity(selectedVerse)),
    );
    const isSingleVerse = selectedVerseNumbers.length === 1;

    setSelectionSaving(true);
    try {
      if (shouldRemove) {
        await Promise.all(matchingSavedVerses.map((verse) => dispatch({ type: "removeSavedVerse", id: verse.id })));
      } else {
        await Promise.all(passagesToSave.map((verse) => dispatch({ type: "saveVerse", verse })));
      }
      setSelectedVerseNumbers([]);
      setReaderToast({
        detail: t(shouldRemove ? "bible.selection.removedDetail" : "bible.selection.savedDetail"),
        message: t(shouldRemove
          ? isSingleVerse ? "bible.selection.removedVerse" : "bible.selection.removedPassage"
          : isSingleVerse ? "bible.selection.savedVerse" : "bible.selection.savedPassage"),
        tone: "success",
      });
    } catch {
      showSavedVerseError();
    } finally {
      setSelectionSaving(false);
    }
  }, [dispatch, selectedPassages, selectedVerseNumbers.length, selectedVerseRanges.length, selectionSaving, showSavedVerseError, state.savedVerses, t]);

  const performHighlightMutation = useCallback(async (
    action: Extract<Parameters<typeof dispatch>[0], { type: "highlightVerses" | "removeBibleHighlights" }>,
    success: Omit<ReaderToast, "tone">,
  ) => {
    const feedback = highlightFeedbackRef.current;
    const revision = ++feedback.revision;
    try {
      await dispatch(action);
      if (highlightFeedbackRef.current === feedback && feedback.active && feedback.revision === revision) {
        feedback.reported = revision;
        setReaderToast({ ...success, tone: "success" });
      }
    } catch {
      if (highlightFeedbackRef.current === feedback && feedback.active && revision >= feedback.reported) {
        feedback.reported = revision;
        setReaderToast({
          message: t("bible.toast.highlightSaveFailed"),
          detail: t("bible.toast.highlightSaveReverted"),
          tone: "error",
        });
      }
    }
  }, [dispatch, language, t]);

  const handleHighlightSelectedVerses = useCallback(async (color: BibleHighlightColor, colorId?: string) => {
    if (selectionSaving || selectedVerseRanges.length === 0) return;

    const selectedVerses = selectedPassages;

    if (selectedVerses.length === 0) {
      setReaderToast({ detail: t("bible.highlight.selectionRetry"), message: t("bible.highlight.selectionFailed"), tone: "error" });
      return;
    }

    setSelectedVerseNumbers([]);
    setReaderToast(undefined);
    await performHighlightMutation({ type: "highlightVerses", color, colorId, verses: selectedVerses }, {
      detail: t(selectedVerses.length === 1 ? "bible.highlight.savedDetail.one" : "bible.highlight.savedDetail.many"),
      message: t(selectedVerses.length === 1 ? "bible.highlight.savedTitle.one" : "bible.highlight.savedTitle.many"),
    });
  }, [performHighlightMutation, selectedPassages, selectedVerseRanges.length, selectionSaving, t]);

  const handleHighlightWithPaletteColor = useCallback(
    (paletteColor: BibleHighlightPaletteColor) => {
      void handleHighlightSelectedVerses(paletteColor.hex, paletteColor.id);
    },
    [handleHighlightSelectedVerses],
  );

  const handleDeleteSelectedHighlights = useCallback(async () => {
    if (selectionSaving || selectedHighlightIds.length === 0) return;

    setSelectedVerseNumbers([]);
    setReaderToast(undefined);
    await performHighlightMutation({ type: "removeBibleHighlights", ids: selectedHighlightIds }, {
      detail: t(selectedHighlightIds.length === 1 ? "bible.highlight.removedDetail.one" : "bible.highlight.removedDetail.many"),
      message: t(selectedHighlightIds.length === 1 ? "bible.highlight.deletedTitle.one" : "bible.highlight.deletedTitle.many"),
    });
  }, [performHighlightMutation, selectedHighlightIds, selectionSaving, t]);

  const openScriptureComposer = useCallback((intent: BibleComposerIntent, context: "journal" | "room", kind: EntryKind, verse: BibleVerse) => {
    const userId = liveScriptureJournal.current.userId;
    if (scriptureJournalRef.current?.inFlight || (context === "journal" && !userId)) return;
    scriptureJournalRef.current = context === "journal" && userId ? { userId } : undefined;
    setScriptureJournalFeedback(undefined);
    setScriptureComposerIntent(intent);
    setScriptureComposerContext(context);
    setScriptureComposerKind(kind);
    setScriptureComposerVisibility(context === "room" ? visibility.room : visibility.private);
    setScriptureComposerTitle(context === "room" ? "" : displayBibleReference(verse.reference, bookLanguage, verse.translation));
    setScriptureComposerBody("");
    setScriptureComposerVerses([verse]);
    setScriptureComposerVisible(true);
  }, [bookLanguage]);

  const openVerseInReader = useCallback(
    (verse: BibleVerse) => {
      const match = /^(.+?)\s+(\d+):(\d+)/.exec(verse.reference);
      if (!match) {
        router.push("/(tabs)/bible" as never);
        return;
      }
      jumpToPosition({ book: match[1], chapter: Number(match[2]), verse: Number(match[3]) });
    },
    [jumpToPosition],
  );

  const showCopyFeedback = useCallback((reference: string, copied: boolean) => {
    const formattedReference = reference.replace(/(\d)-(\d)/g, "$1–$2");
    const message = copied ? t("bible.copy.success", { reference: formattedReference }) : t("bible.copy.failed");
    setReaderToast({ message, tone: copied ? "success" : "error" });
    AccessibilityInfo.announceForAccessibility(message);
  }, [t]);

  const handleCopyVerse = useCallback((verse: BibleVerse) => {
    const reference = displayBibleReference(verse.reference, bookLanguage);
    void copyBibleVerses({
      verses: [verse],
      reference: verse.reference,
      translation: verse.translation ?? bibleVersion.translation,
      language: bookLanguage,
    }).then((copied) => showCopyFeedback(reference, copied));
  }, [bibleVersion.translation, bookLanguage, showCopyFeedback]);

  const handleCopyVerseNumber = useCallback((verseNumber: number, versionId: BibleVersionId = actionVersionId, panePosition?: BiblePosition) => {
    setActionVersionId(versionId);
    const base = panePosition ?? positionRef.current;
    const verse = buildBibleVerse(base.book, base.chapter, verseNumber, verseNumber, versionId);
    if (verse) handleCopyVerse(verse);
  }, [handleCopyVerse]);

  const handleVerseAction = useCallback((action: VerseQuickAction) => {
    const selectedVerse = verseForPosition(selectedVersePosition);
    if (!selectedVerse) {
      setSelectedVersePosition(undefined);
      return;
    }
    setSelectedVersePosition(undefined);
    if (action === "copy") {
      handleCopyVerse(selectedVerse);
      return;
    }
    if (action === "save") {
      const savedVerse = state.savedVerses.find((verse) => savedVerseIdentity(verse) === savedVerseIdentity(selectedVerse));
      if (savedVerse) {
        void dispatch({ type: "removeSavedVerse", id: savedVerse.id }).then(() => {
          setReaderToast({ message: t("bible.actions.unsavedToast"), tone: "success" });
        }).catch(showSavedVerseError);
        return;
      }
      void dispatch({ type: "saveVerse", verse: selectedVerse }).then(() => {
        setReaderToast({ message: t("bible.actions.savedToast"), tone: "success" });
      }).catch(showSavedVerseError);
      return;
    }
    if (action === "highlight") {
      const color = state.bibleHighlightColors[0];
      void performHighlightMutation({ type: "highlightVerses", color: color?.hex ?? "#FFC166", colorId: color?.id, verses: [selectedVerse] }, { message: "Verse highlighted" });
      return;
    }

    setPendingVerseComposerAction({ action, verse: selectedVerse });
  }, [dispatch, handleCopyVerse, performHighlightMutation, selectedVersePosition, showSavedVerseError, state.bibleHighlightColors, state.savedVerses, t, verseForPosition]);

  const handleCopySelectedVerses = useCallback(() => {
    const verses = selectedPassages.map((verse) => ({
      endVerse: verse.endVerse ?? verse.startVerse,
      startVerse: verse.startVerse,
      text: verse.text,
    }));
    const reference = displayBibleReference(selectedVerseReference, bookLanguage);
    void copyBibleVerses({
      verses,
      reference: selectedVerseReference,
      translation: actionVersion.translation,
      language: bookLanguage,
    }).then((copied) => {
      showCopyFeedback(reference, copied);
      if (copied) setSelectedVerseNumbers([]);
    });
  }, [actionVersion.translation, bookLanguage, selectedPassages, selectedVerseReference, showCopyFeedback]);

  const handleCopySavedVerse = useCallback((verse: SavedVerse) => {
    const reference = displayBibleReference(verse.reference, bookLanguage);
    void copyBibleVerses({
      verses: [verse],
      reference: verse.reference,
      translation: verse.translation ?? bibleVersion.translation,
      language: bookLanguage,
    }).then((copied) => showCopyFeedback(reference, copied));
  }, [bibleVersion.translation, bookLanguage, showCopyFeedback]);

  const handleVerseActionSheetClosed = useCallback(() => {
    if (!pendingVerseComposerAction) return;
    const { action, verse } = pendingVerseComposerAction;
    setPendingVerseComposerAction(undefined);

    if (action === "journal") {
      openScriptureComposer("reflect", "journal", "reflection", verse);
    }
    if (action === "share") {
      openScriptureComposer("share", "room", "scripture", verse);
    }
    if (action === "pray") {
      openScriptureComposer("pray", "journal", "prayer_request", verse);
    }
  }, [openScriptureComposer, pendingVerseComposerAction]);

  function scriptureJournalIsCurrent() {
    return Boolean(scriptureJournalDraft && scriptureJournalRef.current === scriptureJournalDraft
      && liveScriptureJournal.current.userId === scriptureJournalDraft.userId);
  }

  function changeScriptureDraft(change: () => void) {
    if (scriptureComposerContext === "room" || (scriptureJournalIsCurrent() && !scriptureJournalDraft?.inFlight)) change();
  }

  function changeScriptureVisibility(value: EntryVisibility) {
    changeScriptureDraft(() => {
      if (scriptureComposerContext === "journal") {
        if (!scriptureJournalDraft || scriptureJournalDraft.audience !== scriptureJournalAudience
          || (value === visibility.room && (!journalShareGroupId || liveScriptureJournal.current.groupId !== journalShareGroupId))) return;
        if (value !== scriptureComposerVisibility) {
          scriptureJournalDraft.audience = value === visibility.room && journalShareGroupId ? { groupId: journalShareGroupId } : undefined;
        }
        setScriptureJournalFeedback(undefined);
      }
      setScriptureComposerVisibility(value);
    });
  }

  function closeScriptureComposer() {
    changeScriptureDraft(() => {
      if (scriptureComposerContext === "journal") scriptureJournalRef.current = undefined;
      setScriptureComposerVisible(false);
    });
  }

  async function submitScriptureComposer(audio: import("@/state/types").AudioClip | null) {
    const canSubmit = Boolean(scriptureComposerBody.trim()) || Boolean(audio)
      || (normalizePostKind(scriptureComposerKind) === "post" && scriptureComposerVerses.length > 0);
    if (!canSubmit) return;
    const verse = scriptureComposerVerses[0];
    // A journal recording is owned by the user; a post shared to a community
    // needs its own copy so members can play it without access to the journal.
    const postAudio = audio && audio.path.startsWith("audio/users/") && scriptureComposerVisibility === visibility.room && group?.id
      ? await import("@/state/audio-storage").then((module) => module.copyAudioForShare(audio, group.id))
      : audio;
    const action: Action = scriptureComposerVisibility === visibility.room
      ? {
        type: "createPost",
        body: scriptureComposerBody,
        kind: normalizePostKind(scriptureComposerKind),
        ...(scriptureComposerKind === "prayer_request" ? { title: scriptureComposerTitle } : {}),
        verse,
        verses: scriptureComposerVerses,
        ...(postAudio ? { audio: postAudio } : {}),
      } : {
        type: "createJournalEntry",
        body: scriptureComposerBody,
        entryKind: scriptureComposerKind,
        journalType: scriptureComposerKind === "prayer_request" ? "prayer" : scriptureComposerKind === "scripture" ? "scripture_note" : "reflection",
        title: scriptureComposerTitle,
        verse,
        verses: scriptureComposerVerses,
        ...(audio ? { audio } : {}),
        shareWithGroup: false,
      };
    if (scriptureComposerContext === "room") {
      await dispatch(action);
    } else {
      if (!scriptureJournalIsCurrent() || !scriptureJournalDraft || scriptureJournalDraft.inFlight
        || scriptureJournalDraft.audience !== scriptureJournalAudience
        || (scriptureJournalAudience && scriptureJournalAudience.groupId !== liveScriptureJournal.current.groupId)) return;
      const userId = scriptureJournalDraft.userId;
      const groupId = scriptureJournalAudience?.groupId;
      const expectedScope = groupId ? { userId, groupId } : undefined;
      if (action.type === "createPost" && !expectedScope) return;
      const scopedAction = action.type === "createPost"
        ? { ...action, expectedScope }
        : { ...action, journalScope: { userId } };
      scriptureJournalDraft.inFlight = true;
      setScriptureJournalSaving(true);
      setScriptureJournalFeedback(undefined);
      try {
        await dispatch(scopedAction);
      } catch {
        if (scriptureJournalIsCurrent() && scriptureJournalDraft.audience === scriptureJournalAudience) {
          setScriptureJournalFeedback(action.type === "createPost" ? "me.journey.composer.shareUnconfirmed" : "me.journey.composer.saveFailed");
        }
        return;
      } finally {
        scriptureJournalDraft.inFlight = false;
        if (scriptureJournalIsCurrent()) setScriptureJournalSaving(false);
      }
      if (!scriptureJournalIsCurrent()) return;
      scriptureJournalRef.current = undefined;
    }
    setScriptureComposerVisible(false);
    setScriptureComposerBody("");
    setScriptureComposerTitle("");
    setScriptureComposerVerses([]);
  }

  const handleReflectionAction = useCallback((_action: "journal" | "pray" | "save") => {
    // TODO: Persist end-of-chapter reflection actions when the product flow is defined.
  }, []);

  useEffect(() => {
    if (!readerToast) return;
    const timeout = setTimeout(() => setReaderToast(undefined), 2200);
    return () => clearTimeout(timeout);
  }, [readerToast]);

  function closeSearch() {
    searchSession.suspend();
    setSearchVisible(false);
  }

  function changeFontSize(delta: number) {
    setFontSize((current) => normalizeFontSize(current + delta));
  }

  const selectedVerseIsSaved = useMemo(() => {
    const selectedVerse = verseForPosition(selectedVersePosition);
    return Boolean(selectedVerse && state.savedVerses.some((verse) => savedVerseIdentity(verse) === savedVerseIdentity(selectedVerse)));
  }, [selectedVersePosition, state.savedVerses, verseForPosition]);

  const handleFootnotePress = useCallback((marker: string, footnote: BibleFootnote, verse: number, panePosition?: BiblePosition) => {
    const base = panePosition ?? position;
    setSelectedFootnote({ footnote, marker, position: { book: base.book, chapter: base.chapter, verse } });
  }, [position.book, position.chapter]);

  const readerTextStyle: TextStyle = useMemo(() => ({
    color: readerPalette.text,
    fontFamily: readerFontFamily,
    fontSize,
    fontWeight: "400",
    lineHeight: readerLineHeight,
  }), [readerPalette.text, readerFontFamily, fontSize, readerLineHeight]);

  const headerActions = useMemo(() => ({
    onHistoryBack: () => travelHistory(-1),
    onHistoryForward: () => travelHistory(1),
    onOpenPicker: () => { setPickerInitialStage("home"); setPickerVisible(true); },
    onOpenSearch: openSearch,
    onOpenMyPlaces: () => { setFollowAudio(false); audioFollowScroll.current.cancel(); setPickerInitialStage("myPlaces"); setPickerVisible(true); },
    onOpenSettings: () => setSettingsVisible(true),
    onOpenMore: () => setMoreVisible(true),
    onOpenVersionPicker: () => {
      setVersionPickerTarget("primary");
      setVersionPickerVisible(true);
    },
  }), [travelHistory, openSearch]);

  const ribbonAtPosition = state.bibleRibbons.find((ribbon) =>
    ribbon.book === position.book && ribbon.chapter === position.chapter && ribbon.verse === position.verse);
  const ribbonReference = displayBibleReference(`${position.book} ${position.chapter}:${position.verse}`, bookLanguage);

  const setRibbonHere = useCallback(async () => {
    try {
      await dispatch({ type: "setBibleRibbon", position });
      chapterSelectionHaptic();
      setReaderToast({ message: t("ribbons.setToast", { reference: ribbonReference }), tone: "success" });
    } catch (error) {
      if (error instanceof Error && error.message === "RIBBON_LIMIT") setRibbonSheetVisible(true);
      else setReaderToast({ message: t("ribbons.error"), tone: "error" });
    }
  }, [dispatch, position, ribbonReference, t]);

  const continueRibbon = useCallback((ribbon: BibleRibbon) => {
    setRibbonSheetVisible(false);
    void dispatch({ type: "touchBibleRibbon", id: ribbon.id });
    jumpToPosition({ book: ribbon.book, chapter: ribbon.chapter, verse: ribbon.verse }, { highlight: true });
  }, [dispatch, jumpToPosition]);

  const moveRibbonHere = useCallback((id: string) => {
    void dispatch({ type: "moveBibleRibbon", id, position })
      .then(() => setReaderToast({ message: t("ribbons.setToast", { reference: ribbonReference }), tone: "success" }))
      .catch(() => setReaderToast({ message: t("ribbons.error"), tone: "error" }));
    setRibbonSheetVisible(false);
  }, [dispatch, position, ribbonReference, t]);

  const removeRibbon = useCallback((id: string) => {
    void dispatch({ type: "removeBibleRibbon", id })
      .then(() => setReaderToast({ message: t("ribbons.removed"), tone: "success" }))
      .catch(() => setReaderToast({ message: t("ribbons.error"), tone: "error" }));
  }, [dispatch, t]);

  const planCard = selectedPlan ? (
    <BiblePlanReaderPanel
      currentDay={selectedPlanCurrentDay}
      markers={pagePlanMarkers[chapterKey] ?? []}
      onJump={jumpToSelectedPlanDay}
      onMarkRead={toggleSelectedPlanDay}
      onSaveDay={() => {
        const ranges = selectedPlanCurrentDay?.day?.ranges ?? [];
        const verses = ranges
          .map((range) => buildBibleVerse(
            range.start.book,
            range.start.chapter,
            range.start.verse,
            range.end.chapter === range.start.chapter ? range.end.verse : range.start.verse,
            bibleVersionId,
          ))
          .filter((verse): verse is BibleVerse => Boolean(verse));
        if (!verses.length) return;
        void Promise.all(verses.map((verse) => dispatch({ type: "saveVerse", verse })))
          .then(() => setReaderToast({ message: t("bible.plans.reader.savedDay"), tone: "success" }))
          .catch(() => setReaderToast({ message: t("bible.plans.reader.saveDayError"), tone: "error" }));
      }}
      onSelectPlan={(id) => { setSelectedPlanId(id); setSelectedPlanDayNumber(undefined); }}
      onSelectDay={(dayNumber) => {
        const day = selectedPlan?.days.find((item) => item.dayNumber === dayNumber);
        const start = firstPositionForPlanDay(day);
        if (start) { setSelectedPlanDayNumber(dayNumber); jumpToPosition(start, { highlight: true }); }
      }}
      palette={readerPalette}
      plan={selectedPlan}
      plans={readerBiblePlans}
    />
  ) : null;

  return (
    <BibleBookVersionContext.Provider value={bibleVersionId}>
    <View pointerEvents={preferencesReady ? "auto" : "none"} style={{ backgroundColor: readerPalette.background, flex: 1 }}>
      <Animated.View
        testID="bible-reader-header"
        accessibilityElementsHidden={readerHeaderHidden}
        importantForAccessibility={readerHeaderHidden ? "no-hide-descendants" : "auto"}
        pointerEvents={readerHeaderHidden ? "none" : "auto"}
        onLayout={handleHeaderLayout}
        style={[{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 20 }, readerHeaderStyle]}
      >
      <BibleReaderHeader
        canGoBack={readerCanGoBack}
        canGoHistoryBack={history.index > 0}
        canGoHistoryForward={history.index < history.entries.length - 1}
        onBack={handleReaderBack}
        {...headerActions}
        audioAvailable={bibleVersion.hasAudio}
        onOpenAudio={selectVisibleAudioVerse}
        palette={readerPalette}
        title={chapterLabel(position, bookLanguage)}
        compactTitle={compactChapterLabel(position, bookLanguage)}
        chapterIndex={chapterIndex(position)}
        chapterCursor={chapterCursor}
        previousChapterTitle={previousChapter ? compactChapterLabel(previousChapter, bookLanguage) : undefined}
        nextChapterTitle={nextChapter ? compactChapterLabel(nextChapter, bookLanguage) : undefined}
        translationLabel={splitMode
          ? `${bibleVersionShortLabel(bibleVersionId)}\u00b7${bibleVersionShortLabel(splitSecondaryVersionId)}`
          : bibleVersionShortLabel(bibleVersionId)}
        translationMaxWidth={showSplit ? 118 : undefined}
        topInset={insets.top}
      />
      </Animated.View>

      {!showSplit && preferencesReady ? (
        <BibleRibbonTab
          active={Boolean(ribbonAtPosition)}
          onLongPress={() => setRibbonSheetVisible(true)}
          onPress={() => {
            if (ribbonAtPosition) setRibbonSheetVisible(true);
            else void setRibbonHere();
          }}
          top={readerHeaderHidden ? insets.top + 14 : readerHeaderHeight + 10}
        />
      ) : null}

      {showSplit ? (
        <SplitReader
          audioAnchor={activelyFollowingAudio && audioChapter ? { book: audioChapter.book, chapter: audioChapter.chapter, verse: spokenVerse ?? 1 } : undefined}
          bottomInset={insets.bottom + 96}
          cursor={chapterCursor}
          enabled={readerInteractionsEnabled && !mirrorSession}
          flowingParagraphText={flowingParagraphText}
          ref={splitPagerRef}
          highlightByVerse={splitHighlightByVerse}
          initialAnchor={splitEntryAnchorRef.current}
          layoutKey={`${fontId}:${fontSize}:${showVerseNumbers}:${flowingParagraphText}`}
          mirrorAnchor={mirrorSession && !mirrorPaused && mirror.record?.mode === "split"
            ? { book: mirror.record.book, chapter: mirror.record.chapter, fraction: mirror.record.anchorOffset, verse: mirror.record.anchorVerse }
            : undefined}
          mirroring={Boolean(mirrorSession)}
          navigationRevision={navigationRevision}
          onChangeRatio={setSplitRatio}
          onChapterCommit={(next) => jumpToPosition(next, { intent: "chapter", haptic: false })}
          onClose={closeSplit}
          onFootnotePress={(marker, footnote, verse, versionId, panePosition) => {
            setActionVersionId(versionId);
            handleFootnotePress(marker, footnote, verse, panePosition);
          }}
          onPositionChange={(next) => setSplitReaderPosition(next)}
          onReadingMarkerPress={() => setReadingVisible(true)}
          onShowVersionPicker={(slot) => {
            setVersionPickerTarget(slot);
            setVersionPickerVisible(true);
          }}
          onToggleSync={() => setSplitSyncEnabled((current) => !current)}
          onUserScroll={() => {
            if (mirrorSession && !mirrorPaused) {
              mirrorScrollTokenRef.current += 1;
              setMirrorPaused(true);
            }
          }}
          onVerseCopy={handleCopyVerseNumber}
          onVerseLongPress={handleVerseLongPress}
          onVersePress={handleVersePress}
          onVersePressIn={handleVersePressIn}
          palette={readerPalette}
          position={position}
          primaryVersionId={bibleVersionId}
          ratio={splitRatio}
          readerLineHeight={readerLineHeight}
          readerTextStyle={readerTextStyle}
          readingMarkersByVerse={readingMarkersByVerse}
          reducedMotion={reducedMotion}
          secondaryVersionId={splitSecondaryVersionId}
          selectedVerseNumbers={selectedVerseNumbers}
          selectedVersePosition={selectedVersePosition}
          showVerseNumbers={showVerseNumbers}
          spokenVerse={spokenVerse}
          sync={splitSyncEnabled}
          topInset={readerHeaderHeight + 10}
          width={width}
          onAnchorChange={(anchor) => {
            splitAnchorRef.current = anchor;
            lastReaderActivityRef.current = Date.now();
          }}
        />
      ) : (
      <ChapterPager
        ref={pagerRef}
        pages={chapterPages}
        currentKey={chapterKey}
        cursor={chapterCursor}
        width={width}
        pinch={showSplit ? undefined : fontPinch.gesture}
        layoutKey={`${flowingParagraphText}:${fontId}:${fontSize}:${showVerseNumbers}:${readerHeaderHeight}`}
        navigationRevision={navigationRevision}
        reducedMotion={reducedMotion}
        enabled={readerInteractionsEnabled && !mirrorSession}
        backgroundColor={readerPalette.background}
        viewportRef={readerViewportRef}
        onLayout={() => {
          audioSelectionLayoutChanged();
          refreshAudioFollowRef.current();
        }}
        onCommit={(page) => jumpToPosition(page.position, { intent: "chapter", haptic: false })}
        onInteractionChange={handlePagerInteraction}
        onRetry={retryChapter}
        onLoadError={() => setReaderToast({ tone: "error", message: t("bible.error.chapterLoad") })}
        renderPage={(page, active) => <ChapterPageScrollView
          active={active}
          pageKey={page.key}
          headerMotion={headerMotion}
          activeScrollRef={scrollRef}
          onOrigin={active ? handleReaderOrigin : ignorePreviewEvent}
          contentInsetAdjustmentBehavior="never"
          directionalLockEnabled
          keyboardShouldPersistTaps="handled"
          onScroll={active ? handleScroll : undefined}
          onMomentumScrollEnd={active ? () => refreshAudioFollowRef.current() : undefined}
          onContentSizeChange={active ? () => fulfillReaderScroll() : undefined}
          removeClippedSubviews={false}
          onScrollBeginDrag={active ? handleReaderScrollBeginDrag : undefined}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
          contentContainerStyle={{ alignSelf: "stretch", paddingBottom: readerBottomPadding, paddingHorizontal: 22, paddingTop: readerHeaderHeight + 18 }}
          contentStyle={{ alignSelf: "center", gap: 28, maxWidth: contentWidth, width: "100%" }}
        >
          {planCard}
          {page.chapter ? <BibleText
            key={`${page.key}:${flowingParagraphText}:${fontId}:${fontSize}:${showVerseNumbers}:${width}`}
            flowingParagraphText={flowingParagraphText}
            spokenVerse={active && audioMatchesChapter ? spokenVerse : undefined}
            chapterHeading={page.chapter.heading}
            copyLabel={t("bible.actions.copy")}
            chapterHighlightByVerse={active && mirrorSession && mirror.record?.book === page.position.book && mirror.record?.chapter === page.position.chapter ? mirrorHighlights : pageHighlights[page.key]}
            highlightedPosition={active
              ? (mirrorSession && mirror.record
                ? { book: mirror.record.book, chapter: mirror.record.chapter, verse: mirror.record.verse }
                : highlightedPosition)
              : undefined}
            onFootnotePress={active ? handleFootnotePress : ignorePreviewEvent}
            onVerseCopy={active ? handleCopyVerseNumber : ignorePreviewEvent}
            onVersePress={active ? handleVersePress : ignorePreviewEvent}
            onVersePressIn={active ? handleVersePressIn : ignorePreviewEvent}
            onVerseLayout={active ? handleVerseLayout : ignorePreviewEvent}
            onVerseLongPress={active ? handleVerseLongPress : ignorePreviewEvent}
            onVerseRef={active ? handleVerseRef : ignorePreviewEvent}
            palette={readerPalette}
            position={active ? position : page.position}
            readerLineHeight={readerLineHeight}
            readerTextStyle={readerTextStyle}
            planMarkers={pagePlanMarkers[page.key] ?? []}
            readingMarkersByVerse={active ? readingMarkersByVerse : undefined}
            onReadingMarkerPress={() => setReadingVisible(true)}
            selectedVerseNumbers={active ? (mirrorSession ? mirrorSelection : selectedVerseNumbers) : emptyVerseNumbers}
            selectedVersePosition={active && !mirrorSession ? selectedVersePosition : undefined}
            showVerseNumbers={showVerseNumbers}
            subtitles={page.chapter.subtitles}
            verses={page.chapter.verses}
          /> : page.error ? <Pressable accessibilityRole="button" onPress={() => retryChapter(page.key)} style={{ alignItems: "center", justifyContent: "center", minHeight: 180 }}>
            <Text style={{ color: readerPalette.text }}>{t("bible.error.chapterLoadTap")}</Text>
          </Pressable> : <ActivityIndicator color={readerPalette.text} style={{ minHeight: 180 }} />}
        </ChapterPageScrollView>}
      />
      )}
      <FontSizeBadge palette={readerPalette} size={fontPinch.previewSize} visible={fontPinch.indicatorVisible} />
      {mirrorSession ? (
        <ReadingMirrorOutline reducedMotion={reducedMotion} status={mirrorStatus} />
      ) : null}

      {readingBubbleVisible && !mirrorSession && liveOtherReaders.length > 0 ? (
        <ReadingBubble
          currentPosition={position}
          currentUserId={state.currentUserId}
          entries={liveOtherReaders}
          groupId={state.currentGroupId}
          members={communityMembers}
          onFollow={followReader}
          onHide={() => {
            setReadingBubbleVisible(false);
            setReaderToast({ message: t("reading.bubble.dismissed"), tone: "success" });
          }}
          onOpenSheet={() => setReadingVisible(true)}
          userId={state.currentUserId}
        />
      ) : null}

      {mirrorSession ? (
        <ReadingMirrorBar
          bottom={audioMiniBottom + (hasAudioSelection ? audioMiniHeight : 0) + 14}
          chapterLabel={mirrorChapterLabel}
          compareExpanded={showSplit}
          compareLabel={mirrorCompareLabel}
          image={memberById.get(mirrorSession.userId)?.image}
          name={mirrorSession.name}
          onFollowAgain={() => {
            setMirrorPaused(false);
            setMirrorCompareCollapsed(false);
            mirrorScrollTokenRef.current += 1;
          }}
          onStop={stopMirror}
          onToggleCompareView={mirrorCompareLabel ? () => setMirrorCompareCollapsed((current) => !current) : undefined}
          status={mirrorStatus}
        />
      ) : null}

      <BibleAudioPlayer visible={audioVisible} onClose={() => setAudioVisible(false)} onOpen={() => setAudioVisible(true)}
        onMiniHeightChange={setAudioMiniHeight}
        onMiniTopChange={setAudioMiniTop}
        onChooseTranslation={() => setBibleVersionId("reformationsbibeln2026")}
        palette={readerPalette} book={position.book} chapter={position.chapter} version={bibleVersionId}
        bottom={audioMiniBottom} follow={activelyFollowingAudio}
        onFollow={() => {
          if (audioChapter && !boundedAudioPending) {
            if (audio.session?.topic) closeSearch();
            setFollowedAudioPassageKey(audio.session?.passage || audio.session?.topic ? audioPassageKey : undefined);
            setBibleVersionId("reformationsbibeln2026");
            setFollowAudio(true);
            jumpToPosition({ book: audioChapter.book, chapter: audioChapter.chapter, verse: spokenVerse ?? 1 }, { scroll: false, fromAudio: true });
            audioFollowScroll.current.request(`reformationsbibeln2026:${audioChapter.book}:${audioChapter.chapter}`, spokenVerse ?? 1);
            requestAnimationFrame(scrollToAudioVerse);
          }
        }} />

      {chapterControlsVisible ? (
        <BibleBottomReadingControls
          bottom={floatingControlsBottom}
          maxWidth={contentWidth}
          nextChapter={nextChapter}
          onHeightChange={setChapterControlsHeight}
          onNext={() => {
            if (showSplit) splitPagerRef.current?.step(1);
            else pagerRef.current?.step(1);
          }}
          onPrevious={() => {
            if (showSplit) splitPagerRef.current?.step(-1);
            else pagerRef.current?.step(-1);
          }}
          palette={readerPalette}
          previousChapter={previousChapter}
          reducedMotion={reducedMotion}
        />
      ) : null}

      {selectedVerseBarVisible ? (
        <SelectedVerseSuggestionBar
          bottom={floatingControlsBottom}
          canDeleteHighlight={selectedHighlightIds.length > 0}
          highlightColors={state.bibleHighlightColors}
          maxWidth={contentWidth}
          onClear={() => setSelectedVerseNumbers([])}
          onCopy={handleCopySelectedVerses}
          onDeleteHighlight={handleDeleteSelectedHighlights}
          onHeightChange={setSelectionControlsHeight}
          onHighlight={handleHighlightWithPaletteColor}
          onManageColors={() => setHighlightColorManagerVisible(true)}
          onSave={handleSaveSelectedVerses}
          palette={readerPalette}
          reference={displayBibleReference(selectedVerseReference, bookLanguage)}
          saved={selectedPassagesAreSaved}
          saving={selectionSaving}
          verseCount={selectedVerseNumbers.length}
        />
      ) : null}

      <ReaderToastMessage bottom={readerToastBottom} palette={readerPalette} toast={readerToast} />

      <HighlightColorManagerSheet
        colors={state.bibleHighlightColors}
        onClose={() => setHighlightColorManagerVisible(false)}
        onDelete={(color) => dispatch({ type: "deleteBibleHighlightColor", id: color.id })}
        onSave={(color) => dispatch({ type: "saveBibleHighlightColor", ...color })}
        palette={readerPalette}
        visible={highlightColorManagerVisible}
      />

      <VerseActionSheet
        returnFocusRef={actionReturnFocusRef}
        onAction={handleVerseAction}
        bibleVersionId={actionVersionId}
        onClose={() => setSelectedVersePosition(undefined)}
        onClosed={handleVerseActionSheetClosed}
        onReadChapter={readCrossReferenceChapter}
        palette={readerPalette}
        position={selectedVersePosition}
        readerTextStyle={readerTextStyle}
        saved={selectedVerseIsSaved}
        visible={Boolean(selectedVersePosition)}
      />
      <ReadingSettingsSheet
        flowingParagraphText={flowingParagraphText}
        onChangeFlowingParagraphText={setFlowingParagraphText}
        fontId={fontId}
        fontSize={fontSize}
        onChangeFont={setFontId}
        onClose={() => setSettingsVisible(false)}
        onFontSizeChange={changeFontSize}
        palette={readerPalette}
        visible={settingsVisible}
      />
      <BibleReaderToolsSheet
        bookmarkCount={state.savedVerses.length}
        canGoHistoryBack={history.index > 0}
        canGoHistoryForward={history.index < history.entries.length - 1}
        onClose={() => setMoreVisible(false)}
        onHistoryBack={headerActions.onHistoryBack}
        onHistoryForward={headerActions.onHistoryForward}
        onOpenBookmarks={() => { setMoreVisible(false); router.push("/bookmarks" as never); }}
        onOpenCompare={openSplit}
        onOpenMyPlaces={headerActions.onOpenMyPlaces}
        onOpenReading={() => setReadingVisible(true)}
        onOpenRibbons={() => { setMoreVisible(false); setRibbonSheetVisible(true); }}
        onOpenScan={bibleScanAvailable() ? () => { setMoreVisible(false); router.push("/scan-bible-page" as never); } : undefined}
        onOpenSearch={headerActions.onOpenSearch}
        onOpenSettings={headerActions.onOpenSettings}
        palette={readerPalette}
        readingCount={liveOtherReaders.length}
        ribbonCount={state.bibleRibbons.length}
        scanAvailable={bibleScanAvailable()}
        visible={moreVisible}
      />
      <ReadingNowSheet
        bubbleHidden={!readingBubbleVisible}
        currentPosition={position}
        currentUserId={state.currentUserId}
        entries={otherReadingEntries}
        followers={mirrorFollowerCount}
        members={communityMembers}
        onClose={() => setReadingVisible(false)}
        onFollow={followReader}
        onScopeChange={readingShare.setScope}
        onShowBubble={() => setReadingBubbleVisible(true)}
        scope={readingShare.scope}
        visible={readingVisible}
      />
      <BibleVersionSheet
        bibleVersionId={splitMode && versionPickerTarget === "secondary" ? splitSecondaryVersionId : bibleVersionId}
        excludeVersionId={splitMode
          ? versionPickerTarget === "secondary" ? bibleVersionId : splitSecondaryVersionId
          : undefined}
        onChangeBibleVersion={chooseBibleVersionForPane}
        onClose={() => setVersionPickerVisible(false)}
        onCompare={splitMode ? undefined : openSplit}
        palette={readerPalette}
        visible={versionPickerVisible}
      />
      <CrossReferenceSheet
        onClose={() => setCrossReferencePosition(undefined)}
        onReadChapter={readCrossReferenceChapter}
        position={crossReferencePosition}
        palette={readerPalette}
        readerTextStyle={readerTextStyle}
        references={selectedCrossReferences}
        visible={Boolean(crossReferencePosition)}
      />
      <FootnoteSheet
        onClose={() => setSelectedFootnote(undefined)}
        palette={readerPalette}
        readerTextStyle={readerTextStyle}
        selection={selectedFootnote}
        visible={Boolean(selectedFootnote)}
      />
      {pickerMounted ? (
        <Suspense fallback={null}>
          <LazyBibleDrawer
            biblePlanCount={state.biblePlans.filter((plan) => plan.userId === state.currentUserId).length}
            bibleVersionId={bibleVersionId}
            highlights={state.bibleHighlights}
            initialStage={pickerInitialStage}
            initialPosition={position}
            journalEntries={state.journalEntries.filter((entry) => entry.userId === state.currentUserId)}
            onClose={() => setPickerVisible(false)}
            onOpenBookmarks={() => { setPickerVisible(false); router.push("/bookmarks" as never); }}
            onOpenRibbons={() => { setPickerVisible(false); setRibbonSheetVisible(true); }}
            onOpenPlans={() => {
              setPickerVisible(false);
              router.push("/bible-plans" as never);
            }}
            onOpenReflection={(entryId) => {
              setPickerVisible(false);
              router.push(`/me/${entryId}` as never);
            }}
            onCopySavedVerse={handleCopySavedVerse}
            onRemoveSavedVerse={async (id) => {
              try {
                await dispatch({ type: "removeSavedVerse", id });
                setReaderToast({ message: t("bible.actions.unsavedToast"), tone: "success" });
              } catch (error) {
                showSavedVerseError();
                throw error;
              }
            }}
            onSelect={(nextPosition, intent = "verse") => {
              setPickerVisible(false);
              jumpToPosition(nextPosition, { intent });
            }}
            palette={readerPalette}
            ribbonCount={state.bibleRibbons.length}
            savedVerses={state.savedVerses}
            versionLabel={bibleVersion.label}
            visible={pickerVisible}
          />
        </Suspense>
      ) : null}
      <BibleRibbonSheet
        currentId={ribbonAtPosition?.id}
        onClose={() => setRibbonSheetVisible(false)}
        onContinue={continueRibbon}
        onContinuePosition={(nextPosition) => {
          setRibbonSheetVisible(false);
          jumpToPosition(nextPosition, { highlight: true });
        }}
        onMove={moveRibbonHere}
        onRemove={removeRibbon}
        onRename={(id, label) => { void dispatch({ type: "renameBibleRibbon", id, label }); }}
        onSet={() => { setRibbonSheetVisible(false); void setRibbonHere(); }}
        recentPlaces={history.entries
          .filter((place) => place.book !== position.book || place.chapter !== position.chapter || place.verse !== position.verse)
          .slice(-3)
          .reverse()}
        ribbons={state.bibleRibbons}
        visible={ribbonSheetVisible}
      />
      <Modal animationType="slide" visible={searchVisible} onRequestClose={closeSearch} onDismiss={() => {
        if (!browseAfterSearchDismiss.current) return;
        browseAfterSearchDismiss.current = false;
        setPickerInitialStage("home");
        setPickerVisible(true);
      }}>
        {searchVisible ? <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: readerPalette.background }}>
          <View style={{ alignItems: "center", flexDirection: "row", gap: 12, paddingHorizontal: 20, paddingVertical: 12 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: readerPalette.text, fontSize: 22, fontWeight: "800" }}>{t("bible.search.title")}</Text>
              <Text style={{ color: readerPalette.muted, fontSize: 12 }}>{bibleVersion.label}</Text>
            </View>
            <ReaderCircleButton accessibilityLabel={t("shared.scripturePicker.close")} icon="x" onPress={closeSearch} palette={readerPalette} />
          </View>
          <Suspense fallback={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={readerPalette.text} /></View>}>
            <LazyScriptureSearchContent bibleVersionId={bibleVersionId} visible={searchVisible} palette={readerPalette} session={searchSession}
              onBrowse={() => {
                // iOS must finish dismissing one native modal before presenting the drawer.
                if (Platform.OS === "ios") browseAfterSearchDismiss.current = true;
                closeSearch();
                if (Platform.OS !== "ios") { setPickerInitialStage("home"); setPickerVisible(true); }
              }}
              onSelect={(verse) => {
                if (!verse.book || !verse.chapter || !verse.startVerse) return;
                closeSearch();
                setSearchReturn({ userId: state.currentUserId });
                jumpToPosition({ book: verse.book, chapter: verse.chapter, verse: verse.startVerse }, { highlight: true });
              }} />
          </Suspense>
        </View> : null}
      </Modal>
      {scriptureComposerMounted ? (
        <Suspense fallback={null}>
          <LazySharedComposer
            bibleIntent={scriptureComposerIntent}
            visible={scriptureComposerVisible && (scriptureComposerContext === "room" || scriptureJournalIsCurrent())}
            context={scriptureComposerContext}
            kind={normalizePostKind(scriptureComposerKind)}
            entryVisibility={scriptureComposerVisibility}
            title={scriptureComposerTitle}
            body={scriptureComposerBody}
            verses={scriptureComposerVerses}
            submission={scriptureComposerContext === "journal" && scriptureJournalSaving ? { status: "pending", inFlight: true } : undefined}
            submissionFeedback={scriptureComposerContext === "journal" ? scriptureJournalSaving ? "me.journey.composer.saving" : scriptureJournalFeedback : undefined}
            communityAudienceAvailable={scriptureComposerContext === "room" || Boolean(journalShareGroupId)}
            onKind={(kind) => changeScriptureDraft(() => setScriptureComposerKind(kind))}
            onOpenVerseInBible={(verse) => changeScriptureDraft(() => {
              closeScriptureComposer();
              requestAnimationFrame(() => openVerseInReader(verse));
            })}
            onVisibility={changeScriptureVisibility}
            onTitle={(title) => changeScriptureDraft(() => setScriptureComposerTitle(title))}
            onBody={(body) => changeScriptureDraft(() => setScriptureComposerBody(body))}
            onVerses={(verses) => changeScriptureDraft(() => setScriptureComposerVerses(verses))}
            onClose={closeScriptureComposer}
            onSubmit={submitScriptureComposer}
            audioGroupId={group?.id}
            roomName={group?.name}
            roomImage={group?.image}
          />
        </Suspense>
      ) : null}
    </View>
    </BibleBookVersionContext.Provider>
  );
}
