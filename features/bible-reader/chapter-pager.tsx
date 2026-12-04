import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { BiblePosition } from "@/features/bible-canon";
import { chapterDragProgress, chapterGestureIntent, chapterIndex, chapterSwipeStep, type ChapterStep } from "./chapter-navigation";
import { chapterSelectionHaptic } from "./chapter-haptics";
import type { ChapterPage } from "./chapter-window";

// Clamp the first crossing instead of holding input through a nearly critical
// spring's invisible tail after the page already looks stationary.
const settleSpring = { stiffness: 300, damping: 28, mass: 1, overshootClamping: true, energyThreshold: 0.000001 };
// A spring can keep an invisible sub-pixel tail for seconds after the page looks
// settled. Commit when the visible turn is done so the chapter reference cannot
// lag behind the page by the length of that tail.
const settleCommitMs = 300;

export function useChapterCursor(position: BiblePosition) {
  return useSharedValue(chapterIndex(position));
}

export type ChapterPagerHandle = {
  step: (direction: ChapterStep) => void;
  blockCurrentTouch: () => void;
};

type PagerProps = {
  pages: ChapterPage[];
  currentKey: string;
  cursor: SharedValue<number>;
  width: number;
  layoutKey: string;
  navigationRevision: number;
  reducedMotion: boolean;
  enabled: boolean;
  backgroundColor: string;
  viewportRef?: RefObject<View | null>;
  onLayout: (event: LayoutChangeEvent) => void;
  onCommit: (page: ChapterPage) => void;
  onInteractionChange: (active: boolean) => void;
  onLoadError: () => void;
  onRetry: (key: string) => void;
  renderPage: (page: ChapterPage, active: boolean, pan: ReturnType<typeof Gesture.Pan>) => ReactElement;
  /** Two-finger text-size pinch, composed with the page's native scroll. */
  pinch?: ReturnType<typeof Gesture.Pinch>;
  /**
   * The single reader lets the pager own a native-scroll gesture around each
   * whole page. Split mode has two ScrollViews per page, so each pane wraps
   * its own ScrollView with the same pan instead.
   */
  wrapNativeGesture?: boolean;
};

type PageRequest = { epoch: number; source: string; target: string; direction: ChapterStep; phase: "waiting" | "animating" | "handoff" };

const PagerCell = memo(function PagerCell({ page, active, cursor, dragging, width, reducedMotion, backgroundColor, pan, pinch, wrapNativeGesture, layoutKey, onReady, children }: {
  page: ChapterPage; active: boolean; cursor: SharedValue<number>; dragging: SharedValue<boolean>; width: number; reducedMotion: boolean; backgroundColor: string;
  pan: ReturnType<typeof Gesture.Pan>; pinch?: ReturnType<typeof Gesture.Pinch>; wrapNativeGesture: boolean; layoutKey: string; onReady: (key: string) => void; children: ReactElement;
}) {
  const measured = useRef(false);
  const index = page.index;
  const nativeScroll = useMemo(() => {
    if (!wrapNativeGesture) return undefined;
    const native = Gesture.Native().requireExternalGestureToFail(pan);
    return active && pinch ? Gesture.Simultaneous(native, pinch) : native;
  }, [active, pan, pinch, wrapNativeGesture]);
  const style = useAnimatedStyle(() => {
    const distance = index - cursor.value;
    if (reducedMotion) {
      // Direct manipulation still tracks the finger, but a programmatic page
      // turn is a hard cut. Crossfading two full pages in place made the
      // chapter heading and text ghost over each other (a visible flicker).
      return dragging.value
        ? { opacity: 1, transform: [{ translateX: distance * width }] }
        : { opacity: Math.abs(distance) <= 0.5 ? 1 : 0, transform: [{ translateX: 0 }] };
    }
    return { opacity: 1, transform: [{ translateX: distance * width }] };
  }, [cursor, dragging, index, width, reducedMotion]);

  useEffect(() => {
    if (!page.chapter) return;
    const frame = requestAnimationFrame(() => { if (measured.current) onReady(page.key); });
    return () => cancelAnimationFrame(frame);
  }, [page.chapter, page.key, layoutKey, onReady]);

  return <Animated.View
    accessibilityElementsHidden={!active}
    importantForAccessibility={active ? "auto" : "no-hide-descendants"}
    pointerEvents={active ? "auto" : "none"}
    onLayout={({ nativeEvent }) => {
      measured.current = nativeEvent.layout.width > 0 && nativeEvent.layout.height > 0;
      if (measured.current && page.chapter) onReady(page.key);
    }}
    style={[{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor }, style]}
  >
    {nativeScroll
      ? <GestureDetector gesture={nativeScroll}>{children}</GestureDetector>
      : children}
  </Animated.View>;
});

/** Canonical page coordinates keep the incoming native ScrollView in place during handoff. */
export const ChapterPager = forwardRef<ChapterPagerHandle, PagerProps>(function ChapterPager(props, ref) {
  const { pages, currentKey, cursor, width, layoutKey, navigationRevision, reducedMotion, enabled } = props;
  const current = pages.find(page => page.key === currentKey)!;
  const index = current.index;
  const hasPrevious = pages.some(page => page.index === index - 1);
  const hasNext = pages.some(page => page.index === index + 1);
  const latest = useRef(props);
  latest.current = props;
  const epoch = useRef(0);
  const mounted = useRef(true);
  const request = useRef<PageRequest | undefined>(undefined);
  const ready = useRef(new Set<string>());
  const [readyRevision, setReadyRevision] = useState(0);
  const [requestRevision, setRequestRevision] = useState(0);
  const locked = useSharedValue(false);
  const dragging = useSharedValue(false);
  const released = useSharedValue(false);
  const held = useSharedValue(false);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  const gestureEpoch = useSharedValue(0);
  const touchEpoch = useSharedValue(0);
  const gestureIndex = useSharedValue(index);
  const previousAvailable = useSharedValue(hasPrevious);
  const nextAvailable = useSharedValue(hasNext);

  const interactionEnded = useCallback((token: number) => {
    if (mounted.current && token === epoch.current) latest.current.onInteractionChange(false);
  }, []);

  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearStepTimer = useCallback(() => {
    if (stepTimerRef.current !== undefined) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = undefined;
    }
  }, []);

  const finishStep = useCallback((token: number) => {
    clearStepTimer();
    const pending = request.current;
    const latestProps = latest.current;
    if (!mounted.current || !pending || pending.epoch !== token || token !== epoch.current ||
      pending.source !== latestProps.currentKey || pending.phase !== "animating") return;
    const target = latestProps.pages.find(page => page.key === pending.target);
    if (!target?.chapter) return;
    pending.phase = "handoff";
    latestProps.onCommit(target);
    chapterSelectionHaptic();
  }, [clearStepTimer]);

  const requestStep = useCallback((direction: ChapterStep, token?: number, fromGesture = false) => {
    const p = latest.current;
    if (!mounted.current || !p.enabled || request.current || (token !== undefined && token !== epoch.current) || (!fromGesture && locked.value)) return;
    const source = p.pages.find(page => page.key === p.currentKey)!;
    const target = p.pages.find(page => page.index === source.index + direction);
    if (!target) { locked.value = false; return; }
    clearStepTimer();
    locked.value = true;
    request.current = { epoch: epoch.current, source: p.currentKey, target: target.key, direction, phase: "waiting" };
    p.onInteractionChange(true);
    if (target.error) p.onRetry(target.key);
    setRequestRevision(value => value + 1);
    // A page can mount during the drag without ever delivering its layout
    // callback. Never leave the pager locked in a half-swiped state: once the
    // target chapter is loaded let the spring start, and if it never loads
    // spring back and release input.
    stepTimerRef.current = setTimeout(() => {
      stepTimerRef.current = undefined;
      const pending = request.current;
      if (!mounted.current || !pending || pending.phase !== "waiting" || pending.epoch !== epoch.current) return;
      const readyTarget = latest.current.pages.find(page => page.key === pending.target);
      if (readyTarget?.chapter) {
        ready.current.add(readyTarget.key);
        setReadyRevision(value => value + 1);
        return;
      }
      request.current = undefined;
      locked.value = false;
      const source = latest.current.pages.find(page => page.key === latest.current.currentKey);
      cancelAnimation(cursor);
      if (source) {
        cursor.value = latest.current.reducedMotion
          ? withTiming(source.index, { duration: 100 }, finished => { if (finished) scheduleOnRN(interactionEnded, pending.epoch); })
          : withSpring(source.index, settleSpring, finished => { if (finished) scheduleOnRN(interactionEnded, pending.epoch); });
      } else {
        scheduleOnRN(interactionEnded, pending.epoch);
      }
    }, 500);
  }, [clearStepTimer, cursor, interactionEnded, locked, ready]);

  const gestureStarted = useCallback((token: number) => {
    if (mounted.current && token === epoch.current) latest.current.onInteractionChange(true);
  }, []);

  useImperativeHandle(ref, () => ({
    step: direction => requestStep(direction),
    blockCurrentTouch: () => { held.value = true; },
  }), [requestStep, held]);

  useLayoutEffect(() => {
    clearStepTimer();
    epoch.current++;
    gestureEpoch.value = epoch.current;
    cancelAnimation(cursor);
    cursor.value = index;
    gestureIndex.value = index;
    previousAvailable.value = hasPrevious;
    nextAvailable.value = hasNext;
    locked.value = false;
    dragging.value = false;
    request.current = undefined;
    latest.current.onInteractionChange(false);
  }, [clearStepTimer, currentKey, cursor, layoutKey, navigationRevision, width, reducedMotion, enabled]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      epoch.current++;
      request.current = undefined;
      clearStepTimer();
      cancelAnimation(cursor);
    };
  }, [clearStepTimer, cursor]);

  const markReady = useCallback((key: string) => {
    if (!mounted.current || ready.current.has(key)) return;
    ready.current.add(key);
    setReadyRevision(value => value + 1);
  }, []);

  useEffect(() => {
    ready.current = new Set([...ready.current].filter(key => pages.some(page => page.key === key)));
    const pending = request.current;
    if (!pending || pending.phase !== "waiting") return;
    const target = pages.find(page => page.key === pending.target);
    if (!target || target.error) {
      clearStepTimer();
      request.current = undefined;
      cancelAnimation(cursor);
      cursor.value = index;
      locked.value = false;
      props.onInteractionChange(false);
      if (target?.error) props.onLoadError();
      return;
    }
    if (!target.chapter || !ready.current.has(target.key)) return;
    clearStepTimer();
    pending.phase = "animating";
    const token = pending.epoch;
    const destination = target.index;
    if (reducedMotion) {
      // A hard cut is the accessible page turn: no spring, and no crossfade
      // of two opaque pages over each other. Commit on the next tick so the
      // new page is already in place when the old one disappears.
      cursor.value = destination;
      scheduleOnRN(finishStep, token);
    } else {
      cursor.value = withSpring(destination, settleSpring, finished => {
        if (finished) scheduleOnRN(finishStep, token);
      });
      stepTimerRef.current = setTimeout(() => {
        stepTimerRef.current = undefined;
        const pendingNow = request.current;
        if (!mounted.current || !pendingNow || pendingNow.epoch !== token || pendingNow.phase !== "animating") return;
        scheduleOnRN(finishStep, token);
      }, settleCommitMs);
    }
  }, [clearStepTimer, pages, readyRevision, requestRevision]);

  const pan = useMemo(() => Gesture.Pan().enabled(enabled).maxPointers(1).manualActivation(true)
    .onTouchesDown((event, manager) => {
      if (locked.value || event.numberOfTouches !== 1) { manager.fail(); return; }
      const touch = event.allTouches[0];
      if (!touch) return;
      touchX.value = touch.absoluteX;
      touchY.value = touch.absoluteY;
      held.value = false;
      released.value = false;
      touchEpoch.value = gestureEpoch.value;
    })
    .onTouchesMove((event, manager) => {
      if (dragging.value) return;
      if (locked.value || held.value || event.numberOfTouches !== 1) { manager.fail(); return; }
      const touch = event.allTouches[0];
      if (!touch) return;
      const intent = chapterGestureIntent(touch.absoluteX - touchX.value, touch.absoluteY - touchY.value);
      if (intent === "vertical") manager.fail();
      else if (intent === "horizontal") manager.activate();
    })
    .onTouchesUp((_event, manager) => { if (!dragging.value) manager.fail(); })
    .onStart(() => {
      dragging.value = true;
      scheduleOnRN(gestureStarted, touchEpoch.value);
    })
    .onUpdate(event => {
      if (touchEpoch.value !== gestureEpoch.value) return;
      cursor.value = gestureIndex.value + chapterDragProgress(event.translationX, width, previousAvailable.value, nextAvailable.value);
    })
    .onEnd((event, success) => {
      released.value = true;
      dragging.value = false;
      if (touchEpoch.value !== gestureEpoch.value) return;
      const step = success ? chapterSwipeStep(event.translationX, event.translationY, event.velocityX, width) : 0;
      const available = step === 1 ? nextAvailable.value : step === -1 ? previousAvailable.value : false;
      locked.value = true;
      const token = touchEpoch.value;
      if (step && available) {
        scheduleOnRN(requestStep, step, token, true);
      } else {
        cursor.value = reducedMotion ? withTiming(gestureIndex.value, { duration: 100 }, finished => {
          if (finished) { locked.value = false; scheduleOnRN(interactionEnded, token); }
        }) : withSpring(gestureIndex.value, settleSpring, finished => {
          if (finished) { locked.value = false; scheduleOnRN(interactionEnded, token); }
        });
      }
    })
    .onFinalize(() => {
      if (dragging.value && !released.value) {
        const token = touchEpoch.value;
        if (token !== gestureEpoch.value) { dragging.value = false; return; }
        cursor.value = reducedMotion ? withTiming(gestureIndex.value, { duration: 100 }) : withSpring(gestureIndex.value, settleSpring);
        locked.value = false;
        scheduleOnRN(interactionEnded, token);
      }
      dragging.value = false;
    }), [enabled, width, reducedMotion, cursor, gestureIndex, previousAvailable, nextAvailable, requestStep, gestureStarted, interactionEnded]);

  return <GestureDetector gesture={pan}>
    <View ref={props.viewportRef} collapsable={false} onLayout={props.onLayout} style={{ flex: 1, overflow: "hidden", backgroundColor: props.backgroundColor }}>
      {pages.map(page => <PagerCell key={page.key} page={page} active={page.key === currentKey} cursor={cursor} dragging={dragging} width={width}
        reducedMotion={reducedMotion} backgroundColor={props.backgroundColor} pan={pan} pinch={props.pinch} wrapNativeGesture={props.wrapNativeGesture ?? true} layoutKey={layoutKey} onReady={markReady}>
        {props.renderPage(page, page.key === currentKey, pan)}
      </PagerCell>)}
    </View>
  </GestureDetector>;
});
