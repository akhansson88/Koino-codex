import { Feather } from "@expo/vector-icons";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  Text,
  type TextStyle,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { BibleText, type ReadingMarker } from "@/features/bible-reader/chapter-text";
import type { BibleChapter, BibleFootnote, BiblePosition, BibleVersionId } from "@/features/bible-kjv";
import { bibleVersionShortLabel } from "@/features/bible-reader/verse-helpers";
import { anchorAtOffset, layoutCoversAnchor, offsetForAnchor, type PaneLayout, type VerseAnchor } from "@/features/bible-reader/split-anchor";
import type { ReaderPalette } from "@/features/bible-reader/types";
import type { BibleHighlightColor } from "@/state/types";
import { useAppTranslation } from "@/ui/app-language";

export type SplitPaneHandle = {
  getAnchor: (line: number) => VerseAnchor | undefined;
  getLayout: () => PaneLayout | undefined;
  scrollToAnchor: (anchor: VerseAnchor, line: number) => boolean;
  scrollToTop: () => void;
};

type MeasuredVerse = { height?: number; offset: number };

type Props = {
  active: boolean;
  approximate: boolean;
  bottomInset: number;
  boundaryHint?: string;
  chapter?: BibleChapter;
  chapterError: boolean;
  flowingParagraphText: boolean;
  headerReference: string;
  highlightByVerse: Record<number, BibleHighlightColor>;
  onAnchor: (anchor: VerseAnchor) => void;
  onBoundaryPress?: () => void;
  onClose?: () => void;
  onDragStart: () => void;
  onFollowAgain?: () => void;
  onFootnotePress: (marker: string, footnote: BibleFootnote, verse: number) => void;
  onReadingMarkerPress?: () => void;
  onRetry: () => void;
  onShowVersionPicker: () => void;
  onToggleSync: () => void;
  onVerseCopy: (verse: number) => void;
  onVerseLongPress: (verse: number) => void;
  onVersePress: (verse: number) => void;
  onVersePressIn: () => void;
  palette: ReaderPalette;
  pan?: ReturnType<typeof Gesture.Pan>;
  position: BiblePosition;
  readerLineHeight: number;
  readerTextStyle: TextStyle;
  readingMarkersByVerse?: Record<number, ReadingMarker[]>;
  selectedVerseNumbers: number[];
  selectedVersePosition?: BiblePosition;
  showHeader?: boolean;
  showVerseNumbers: boolean;
  showFollowAgain: boolean;
  spokenVerse?: number;
  syncEnabled: boolean;
  versionId: BibleVersionId;
};

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));

export type SplitPaneHeaderProps = {
  approximate: boolean;
  boundaryHint?: string;
  headerReference: string;
  onBoundaryPress?: () => void;
  onClose?: () => void;
  onFollowAgain?: () => void;
  onShowVersionPicker: () => void;
  onToggleSync: () => void;
  palette: ReaderPalette;
  showFollowAgain: boolean;
  syncEnabled: boolean;
  versionId: BibleVersionId;
};

/** Fixed pane chrome: version, live reference, link and close. It sits above
 * the chapter pager so a horizontal page turn never drags the menu sideways. */
export const SplitPaneHeader = memo(function SplitPaneHeader({
  approximate,
  boundaryHint,
  headerReference,
  onBoundaryPress,
  onClose,
  onFollowAgain,
  onShowVersionPicker,
  onToggleSync,
  palette,
  showFollowAgain,
  syncEnabled,
  versionId,
}: SplitPaneHeaderProps) {
  const { t } = useAppTranslation();
  const versionLabel = bibleVersionShortLabel(versionId);
  return (
    <View collapsable={false} style={{ backgroundColor: palette.background }}>
      <View style={{
        alignItems: "center",
        borderBottomColor: palette.line,
        borderBottomWidth: 1,
        flexDirection: "row",
        gap: 6,
        minHeight: 34,
        paddingHorizontal: 10,
      }}>
        <Pressable
          accessibilityHint={t("bible.compare.changeVersionHint")}
          accessibilityLabel={t("bible.compare.paneVersion", { version: versionLabel })}
          accessibilityRole="button"
          onPress={onShowVersionPicker}
          style={{ alignItems: "center", backgroundColor: palette.input, borderColor: palette.line, borderRadius: 999, borderWidth: 1, flexDirection: "row", gap: 4, minHeight: 26, paddingHorizontal: 8 }}
        >
          <Text style={{ color: palette.accent, fontSize: 11, fontWeight: "900", letterSpacing: 0.3 }}>{versionLabel}</Text>
          <Feather name="chevron-down" size={11} color={palette.accent} />
        </Pressable>
        <Text numberOfLines={1} style={{ color: palette.text, flex: 1, fontSize: 12, fontWeight: "700" }}>
          {headerReference}
          {approximate ? <Text style={{ color: palette.muted }}>{"  ≈"}</Text> : null}
        </Text>
        {showFollowAgain ? (
          <Pressable
            accessibilityRole="button"
            onPress={onFollowAgain}
            style={{ alignItems: "center", backgroundColor: palette.text, borderRadius: 999, flexDirection: "row", gap: 3, minHeight: 24, paddingHorizontal: 8 }}
          >
            <Feather name="corner-down-right" size={11} color={palette.background} />
            <Text style={{ color: palette.background, fontSize: 10, fontWeight: "800" }}>{t("bible.compare.followAgain")}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityLabel={syncEnabled ? t("bible.compare.syncOn") : t("bible.compare.syncOff")}
          accessibilityRole="switch"
          accessibilityState={{ checked: syncEnabled }}
          hitSlop={8}
          onPress={onToggleSync}
          style={{ alignItems: "center", height: 26, justifyContent: "center", width: 26 }}
        >
          <Feather name={syncEnabled ? "link" : "link-2"} size={14} color={syncEnabled ? palette.accent : palette.muted} />
        </Pressable>
        {onClose ? (
          <Pressable accessibilityLabel={t("bible.compare.close")} accessibilityRole="button" hitSlop={8} onPress={onClose} style={{ alignItems: "center", height: 26, justifyContent: "center", width: 24 }}>
            <Feather name="x" size={15} color={palette.muted} />
          </Pressable>
        ) : null}
      </View>

      {boundaryHint ? (
        <Pressable
          accessibilityRole="button"
          onPress={onBoundaryPress}
          style={{ alignItems: "center", backgroundColor: palette.peach, borderBottomColor: palette.line, borderBottomWidth: 1, flexDirection: "row", gap: 4, minHeight: 24, paddingHorizontal: 10 }}
        >
          <Feather name="corner-down-right" size={11} color={palette.accent} />
          <Text numberOfLines={1} style={{ color: palette.accent, flex: 1, fontSize: 10, fontWeight: "800" }}>{boundaryHint}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

/**
 * One pane of the compare reader. Owns its scroll position, its measured verse
 * layout and its header. The parent only supplies an anchor and receives the
 * anchor this pane is on; it never re-renders on every scroll frame.
 */
export const SplitPane = memo(forwardRef<SplitPaneHandle, Props>(function SplitPane({
  active,
  approximate,
  bottomInset,
  boundaryHint,
  chapter,
  chapterError,
  flowingParagraphText,
  headerReference,
  highlightByVerse,
  onAnchor,
  onBoundaryPress,
  onClose,
  onDragStart,
  onFollowAgain,
  onFootnotePress,
  onReadingMarkerPress,
  onRetry,
  onShowVersionPicker,
  onToggleSync,
  onVerseCopy,
  onVerseLongPress,
  onVersePress,
  onVersePressIn,
  palette,
  pan,
  position,
  readerLineHeight,
  readerTextStyle,
  readingMarkersByVerse,
  selectedVerseNumbers,
  selectedVersePosition,
  showHeader = true,
  showVerseNumbers,
  showFollowAgain,
  spokenVerse,
  syncEnabled,
  versionId,
}: Props, ref) {
  const { t } = useAppTranslation();
  const scrollRef = useRef<ScrollView>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentOrigin, setContentOrigin] = useState(0);
  const scrollOffsetRef = useRef(0);
  const relativeRef = useRef<Record<number, MeasuredVerse>>({});
  const layoutRef = useRef<PaneLayout | undefined>(undefined);
  const pendingAnchorRef = useRef<{ anchor: VerseAnchor; line: number } | undefined>(undefined);
  const programmaticRef = useRef(false);
  const programmaticYRef = useRef(0);
  const userDraggingRef = useRef(false);
  const dragEndTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const programmaticTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const callbacksRef = useRef({
    onFootnotePress,
    onReadingMarkerPress,
    onVerseCopy,
    onVerseLongPress,
    onVersePress,
    onVersePressIn,
  });
  callbacksRef.current = {
    onFootnotePress,
    onReadingMarkerPress,
    onVerseCopy,
    onVerseLongPress,
    onVersePress,
    onVersePressIn,
  };
  const handleFootnote = useCallback((marker: string, footnote: BibleFootnote, verse: number) => {
    callbacksRef.current.onFootnotePress(marker, footnote, verse);
  }, []);
  const handleCopy = useCallback((verse: number) => callbacksRef.current.onVerseCopy(verse), []);
  const handleLongPress = useCallback((verse: number) => callbacksRef.current.onVerseLongPress(verse), []);
  const handlePress = useCallback((verse: number) => callbacksRef.current.onVersePress(verse), []);
  const handlePressIn = useCallback(() => callbacksRef.current.onVersePressIn(), []);
  const handleMarkerPress = useCallback(() => callbacksRef.current.onReadingMarkerPress?.(), []);
  const noopVerseRef = useCallback(() => {}, []);
  const textPosition = useMemo(
    () => ({ book: position.book, chapter: position.chapter, verse: 1 }),
    [position.book, position.chapter],
  );
  const onAnchorRef = useRef(onAnchor);
  onAnchorRef.current = onAnchor;
  const contentKey = `${versionId}:${position.book}:${position.chapter}`;
  const contentKeyRef = useRef(contentKey);
  if (contentKeyRef.current !== contentKey) {
    contentKeyRef.current = contentKey;
    relativeRef.current = {};
    layoutRef.current = undefined;
    pendingAnchorRef.current = undefined;
    scrollOffsetRef.current = 0;
  }

  const lastChapterVerse = chapter?.verses.length ? chapter.verses[chapter.verses.length - 1]?.verse : undefined;
  /** A pane may only follow an anchor once its own layout reaches that verse.
   * Before then `offsetForAnchor` would clamp to verse 1 and jump to the top. */
  const anchorLayoutReady = useCallback((layout: PaneLayout, anchor: VerseAnchor) => (
    layoutCoversAnchor(layout, lastChapterVerse === undefined ? anchor.verse : Math.min(anchor.verse, lastChapterVerse))
  ), [lastChapterVerse]);

  const rebuildLayout = useCallback(() => {
    const entries = Object.entries(relativeRef.current)
      .map(([verse, measured]) => ({ verse: Number(verse), ...measured, top: contentOrigin + measured.offset }))
      .filter((entry) => Number.isFinite(entry.top) && entry.top >= 0)
      .sort((left, right) => left.verse - right.verse);
    if (entries.length === 0) {
      layoutRef.current = undefined;
      return;
    }
    layoutRef.current = {
      heights: entries.map((entry) => entry.height ?? 0),
      tops: entries.map((entry) => entry.top),
      verses: entries.map((entry) => entry.verse),
    };
  }, [contentOrigin]);

  useEffect(() => {
    rebuildLayout();
  }, [rebuildLayout]);

  const handleVerseLayout = useCallback((verse: number, offset: number, height?: number) => {
    relativeRef.current[verse] = { height, offset };
    rebuildLayout();
    const pending = pendingAnchorRef.current;
    if (pending && typeof scrollRef.current?.scrollTo === "function") {
      const layout = layoutRef.current;
      if (layout && anchorLayoutReady(layout, pending.anchor)) {
        const y = offsetForAnchor(layout, pending.anchor, pending.line);
        if (y !== undefined) {
          pendingAnchorRef.current = undefined;
          programmaticYRef.current = y;
          markProgrammatic();
          scrollRef.current?.scrollTo({ animated: false, y });
        }
      }
    }
  }, [anchorLayoutReady, rebuildLayout]);

  const emitAnchor = useCallback((scrollY: number) => {
    const layout = layoutRef.current;
    if (!layout) return;
    const anchor = anchorAtOffset(layout, scrollY, 8);
    if (!anchor) return;
    onAnchorRef.current(anchor);
  }, []);

  const clearDragEndTimer = useCallback(() => {
    if (dragEndTimerRef.current !== undefined) {
      clearTimeout(dragEndTimerRef.current);
      dragEndTimerRef.current = undefined;
    }
  }, []);

  const markProgrammatic = useCallback(() => {
    programmaticRef.current = true;
    if (programmaticTimerRef.current !== undefined) clearTimeout(programmaticTimerRef.current);
    // A native scroll event can arrive well after scrollTo returns. Keep the
    // passive pane suppressed long enough to swallow the whole movement, not
    // just the next frame.
    programmaticTimerRef.current = setTimeout(() => {
      programmaticTimerRef.current = undefined;
      programmaticRef.current = false;
    }, 180);
  }, []);

  const clearProgrammatic = useCallback(() => {
    if (programmaticTimerRef.current !== undefined) {
      clearTimeout(programmaticTimerRef.current);
      programmaticTimerRef.current = undefined;
    }
    programmaticRef.current = false;
  }, []);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    scrollOffsetRef.current = y;
    // Only the pane the finger is actually moving may drive the other one.
    // A programmatic scroll on the follower must never publish an anchor, or
    // the two panes push each other back and forth every frame.
    if (programmaticRef.current) return;
    if (!userDraggingRef.current) return;
    emitAnchor(y);
  }, [emitAnchor]);

  const handleBeginDrag = useCallback(() => {
    clearProgrammatic();
    userDraggingRef.current = true;
    clearDragEndTimer();
    onDragStart();
  }, [clearDragEndTimer, clearProgrammatic, onDragStart]);

  const handleMomentumBegin = useCallback(() => {
    userDraggingRef.current = true;
    clearDragEndTimer();
  }, [clearDragEndTimer]);

  const handleEndDrag = useCallback(() => {
    clearDragEndTimer();
    dragEndTimerRef.current = setTimeout(() => {
      dragEndTimerRef.current = undefined;
      userDraggingRef.current = false;
    }, 250);
  }, [clearDragEndTimer]);

  const handleMomentumEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    scrollOffsetRef.current = y;
    if (userDraggingRef.current) emitAnchor(y);
    clearDragEndTimer();
    userDraggingRef.current = false;
  }, [clearDragEndTimer, emitAnchor]);

  const scrollToAnchor = useCallback((anchor: VerseAnchor, line: number) => {
    const layout = layoutRef.current;
    if (!layout || !anchorLayoutReady(layout, anchor)) {
      pendingAnchorRef.current = { anchor, line };
      return false;
    }
    const y = offsetForAnchor(layout, anchor, line);
    if (y === undefined) return false;
    const maximum = Math.max(0, (layout.tops[layout.tops.length - 1] ?? 0) + (layout.heights[layout.heights.length - 1] ?? 0) - viewportHeight);
    programmaticYRef.current = Math.min(y, maximum);
    scrollOffsetRef.current = programmaticYRef.current;
    userDraggingRef.current = false;
    markProgrammatic();
    scrollRef.current?.scrollTo({ animated: false, y: programmaticYRef.current });
    return true;
  }, [anchorLayoutReady, viewportHeight]);

  useImperativeHandle(ref, () => ({
    getAnchor: (line) => {
      const layout = layoutRef.current;
      return layout ? anchorAtOffset(layout, scrollOffsetRef.current, line) : undefined;
    },
    getLayout: () => layoutRef.current,
    scrollToAnchor,
    scrollToTop: () => {
      programmaticYRef.current = 0;
      scrollOffsetRef.current = 0;
      userDraggingRef.current = false;
      markProgrammatic();
      scrollRef.current?.scrollTo({ animated: false, y: 0 });
    },
  }), [markProgrammatic, scrollToAnchor]);

  const nativeScroll = useMemo(
    () => pan ? Gesture.Native().requireExternalGestureToFail(pan) : undefined,
    [pan],
  );

  const scrollView = (
      <ScrollView
        contentContainerStyle={{ paddingBottom: bottomInset, paddingHorizontal: 16, paddingTop: 8 }}
        keyboardShouldPersistTaps="handled"
        onLayout={({ nativeEvent }) => setViewportHeight(nativeEvent.layout.height)}
        onMomentumScrollBegin={handleMomentumBegin}
        onMomentumScrollEnd={handleMomentumEnd}
        onScroll={onScroll}
        onScrollBeginDrag={handleBeginDrag}
        onScrollEndDrag={handleEndDrag}
        ref={scrollRef}
        removeClippedSubviews={false}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        style={{ flex: 1, minHeight: 0 }}
      >
        <View
          onLayout={({ nativeEvent }) => {
            const next = nativeEvent.layout.y;
            setContentOrigin((current) => Math.abs(current - next) < 0.5 ? current : next);
          }}
        >
          {chapter ? (
            <BibleText
              key={contentKey}
              chapterHeading={chapter.heading}
              chapterHighlightByVerse={highlightByVerse}
              copyLabel={t("bible.actions.copy")}
              flowingParagraphText={flowingParagraphText}
              onFootnotePress={handleFootnote}
              onReadingMarkerPress={handleMarkerPress}
              onVerseCopy={handleCopy}
              onVerseLayout={handleVerseLayout}
              onVerseLongPress={handleLongPress}
              onVersePress={handlePress}
              onVersePressIn={handlePressIn}
              onVerseRef={noopVerseRef}
              palette={palette}
              planMarkers={EMPTY_MARKERS}
              position={textPosition}
              readingMarkersByVerse={readingMarkersByVerse}
              readerLineHeight={readerLineHeight}
              readerTextStyle={readerTextStyle}
              selectedVerseNumbers={selectedVerseNumbers}
              selectedVersePosition={selectedVersePosition}
              showVerseNumbers={showVerseNumbers}
              spokenVerse={spokenVerse}
              subtitles={chapter.subtitles}
              verses={chapter.verses}
            />
          ) : chapterError ? (
            <Pressable accessibilityRole="button" onPress={onRetry} style={{ alignItems: "center", justifyContent: "center", minHeight: 160 }}>
              <Text style={{ color: palette.text, textAlign: "center" }}>{t("bible.compare.chapterError")}</Text>
            </Pressable>
          ) : (
            <ActivityIndicator color={palette.text} style={{ minHeight: 160 }} />
          )}
        </View>
      </ScrollView>
  );

  const header = showHeader ? (
    <SplitPaneHeader
      approximate={approximate}
      boundaryHint={boundaryHint}
      headerReference={headerReference}
      onBoundaryPress={onBoundaryPress}
      onClose={onClose}
      onFollowAgain={onFollowAgain}
      onShowVersionPicker={onShowVersionPicker}
      onToggleSync={onToggleSync}
      palette={palette}
      showFollowAgain={showFollowAgain}
      syncEnabled={syncEnabled}
      versionId={versionId}
    />
  ) : null;

  return (
    <View style={{ backgroundColor: palette.background, flex: 1, minHeight: 0 }}>
      {header}
      {nativeScroll
        ? <GestureDetector gesture={nativeScroll}>{scrollView}</GestureDetector>
        : scrollView}

    </View>
  );
}));

const EMPTY_MARKERS: never[] = [];
