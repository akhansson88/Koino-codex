import { Feather } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { loadCameraModule } from "@/features/community/join-scanner";
import { usePreferredBibleVersion } from "@/features/bible-preferences";
import { verseCountForChapter } from "@/features/bible-canon";
import { bibleVersionFor } from "@/features/bible-versions";
import { displayBibleReference, type BibleBookLanguage } from "@/features/bible-book-names";
import { useBibleBookLanguage } from "@/features/use-bible-book-language";
import { useKoinoFields } from "@/state/koino-store";
import { PrimaryButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { colors, radius, typography } from "@/ui/theme";

import { saveCustomBookAlias } from "./book-alias-store";
import { bibleScanSource } from "./bible-source";
import { buildVerseSegment, findVerseForText } from "./line-verse";
import { disposeScannedPage, resegmentScannedPage, scanBiblePage, type ScannedPage } from "./scan-image";
import { BibleScanReferencePicker } from "./reference-picker";
import { clamp } from "./text";
import type { ScanLine, ScanResult, ScanSegment } from "./types";

type Stage = "camera" | "processing" | "result" | "error";
type DisplayRect = { x: number; y: number; width: number; height: number };

const CAMERA_BACKGROUND = "#080706";
const HIGHLIGHT = "rgba(243, 199, 154, 0.46)";
const HIGHLIGHT_LINE = "rgba(255, 253, 249, 0.9)";

export function BibleScanScreen() {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  const { currentUserId } = useKoinoFields(["currentUserId"]);
  const versionId = usePreferredBibleVersion(currentUserId);
  const bibleVersion = bibleVersionFor(versionId);
  const bookLanguage = useBibleBookLanguage(versionId);

  const [stage, setStage] = useState<Stage>("camera");
  const [previewUri, setPreviewUri] = useState<string>();
  const [scanned, setScanned] = useState<ScannedPage>();
  const [result, setResult] = useState<ScanResult>();
  const [selected, setSelected] = useState<ScanSegment>();
  const [error, setError] = useState<string>();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [listVisible, setListVisible] = useState(false);
  const [torch, setTorch] = useState(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [cardHeight, setCardHeight] = useState(0);
  const scannedRef = useRef<ScannedPage | undefined>(undefined);
  const busyRef = useRef(false);

  useEffect(() => {
    scannedRef.current = scanned;
  }, [scanned]);

  useEffect(() => () => { void disposeScannedPage(scannedRef.current); }, []);

  const close = useCallback(() => {
    void disposeScannedPage(scannedRef.current);
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/bible" as never);
  }, []);

  const resetToCamera = useCallback(() => {
    void disposeScannedPage(scannedRef.current);
    scannedRef.current = undefined;
    setScanned(undefined);
    setResult(undefined);
    setSelected(undefined);
    setPreviewUri(undefined);
    setError(undefined);
    setStage("camera");
  }, []);

  const runScan = useCallback(
    async (uri: string, width: number, height: number, deleteOriginal: boolean) => {
      if (busyRef.current) return;
      busyRef.current = true;
      await disposeScannedPage(scannedRef.current);
      scannedRef.current = undefined;
      setScanned(undefined);
      setResult(undefined);
      setSelected(undefined);
      setPreviewUri(uri);
      setStage("processing");
      try {
        const page = await scanBiblePage(uri, width, height, { deleteOriginal });
        scannedRef.current = page;
        setScanned(page);
        setResult(page.result);
        const initial = await preferredInitialSegment(page.result);
        setSelected(initial ?? page.result.segments[0]);
        if (initial) {
          const confidence = initial.confidence >= (page.result.quote ? 0.4 : 0.45) ? "ready" : "low-confidence";
          setResult((current) => (current ? { ...current, status: confidence } : current));
        }
        setStage("result");
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "";
        setError(message === "bible-scan-unavailable" ? "unavailable" : "failed");
        setStage("error");
      } finally {
        busyRef.current = false;
      }
    },
    [],
  );

  const pickFromGallery = useCallback(async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setError("gallery-permission");
        setStage("error");
        return;
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 1,
        allowsMultipleSelection: false,
      });
      const asset = picked.canceled ? undefined : picked.assets[0];
      if (!asset) return;
      await runScan(asset.uri, asset.width, asset.height, false);
    } catch {
      setError("failed");
      setStage("error");
    }
  }, [runScan]);

  const display = useMemo(() => fitImage(viewport, scanned?.width ?? 1, scanned?.height ?? 1), [scanned?.height, scanned?.width, viewport]);
  const tapRevision = useRef(0);

  const resolveTappedLine = useCallback(
    async (line: ScanLine, fallback?: ScanSegment) => {
      if (!result) return;
      // Every line in a quotation image belongs to the quoted verse. Short
      // lines such as "Gräset" cannot be searched on their own, so keep the
      // quotation selection instead of falling back to a guess.
      if (result.quote && result.segments.length > 0) {
        setSelected(result.segments[0]);
        return;
      }
      const revision = ++tapRevision.current;
      const lineIndex = result.page.lines.indexOf(line);
      const printed = /^\s*(\d{1,3})\b/.exec(line.text);
      try {
        const match = await findVerseForText(line.text, bibleScanSource, {
          book: result.bookHint ?? result.candidate?.book,
          printedVerse: printed ? Number(printed[1]) : undefined,
        });
        if (revision !== tapRevision.current) return;
        if (!match) {
          if (fallback) setSelected(fallback);
          return;
        }
        setSelected(await buildVerseSegment(result.page.lines, lineIndex, match, bibleScanSource));
      } catch {
        if (fallback) setSelected(fallback);
      }
    },
    [result],
  );

  const chooseSegmentAt = useCallback(
    (x: number, y: number) => {
      if (!result || display.width <= 0 || display.height <= 0) return;
      const normalizedX = (x - display.x) / display.width;
      const normalizedY = (y - display.y) / display.height;
      if (normalizedX < 0 || normalizedX > 1 || normalizedY < 0 || normalizedY > 1) return;

      let best: { segment: ScanSegment; area: number } | undefined;
      for (const segment of result.segments) {
        for (const box of segment.hitBoxes) {
          if (
            normalizedX >= box.x &&
            normalizedX <= box.x + box.width &&
            normalizedY >= box.y &&
            normalizedY <= box.y + box.height
          ) {
            const area = box.width * box.height;
            if (!best || area < best.area) best = { segment, area };
          }
        }
      }
      let nearest: { segment: ScanSegment; distance: number } | undefined;
      for (const segment of result.segments) {
        for (const box of segment.hitBoxes) {
          const center = box.y + box.height / 2;
          const distance = Math.abs(center - normalizedY);
          if (distance < 0.045 && (!nearest || distance < nearest.distance)) nearest = { segment, distance };
        }
      }
      const fallback = best?.segment ?? nearest?.segment;

      // The line under the finger is the precise unit. Resolve it first so the
      // highlight becomes exactly that verse, never a whole page-level block.
      const hit = lineAtPoint(result.page.lines, normalizedX, normalizedY);
      if (hit) void resolveTappedLine(hit.line, fallback);
      else if (fallback) setSelected(fallback);
    },
    [display.height, display.width, display.x, display.y, resolveTappedLine, result],
  );

  const openSelected = useCallback(() => {
    if (!selected) return;
    const target = { book: selected.book, chapter: selected.chapter, verse: selected.verse };
    void disposeScannedPage(scannedRef.current);
    router.replace({
      pathname: "/(tabs)/bible",
      params: { ...target, scan: String(Date.now()) },
    } as never);
  }, [selected]);

  const applyReference = useCallback(
    async (book: string, chapter: number) => {
      setPickerVisible(false);
      if (!scanned) return;
      if (result?.unknownHeader) void saveCustomBookAlias(result.unknownHeader.text, book);
      try {
        const next = await resegmentScannedPage(scanned, book, chapter, versionId);
        setResult(next);
        setSelected(next.segments[0]);
      } catch {
        setError("failed");
        setStage("error");
      }
    },
    [result?.unknownHeader, scanned, versionId],
  );

  const changeVerse = useCallback(
    (delta: number) => {
      if (!selected) return;
      const count = verseCountForChapter(selected.book, selected.chapter, versionId);
      const verse = clamp(selected.verse + delta, 1, Math.max(1, count));
      const match = result?.segments.find(
        (segment) => segment.book === selected.book && segment.chapter === selected.chapter && segment.verse === verse,
      );
      setSelected(match ?? { ...selected, verse });
    },
    [result?.segments, selected, versionId],
  );

  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport({ width, height });
  }, []);

  const notInBible = result?.status === "not-in-bible";
  const reference = selected
    ? displayBibleReference(`${selected.book} ${selected.chapter}:${selected.verse}`, bookLanguage, versionId)
    : notInBible
      ? t("bible.scan.notInBible")
      : "";

  if (stage === "camera") {
    return (
      <View style={{ backgroundColor: CAMERA_BACKGROUND, flex: 1 }}>
        <StatusBar style="light" backgroundColor={CAMERA_BACKGROUND} />
        <BibleScanCamera
          onCaptured={(uri, width, height) => {
            void runScan(uri, width, height, true);
          }}
          onClose={close}
          onError={() => {
            setError("camera");
            setStage("error");
          }}
          onPick={pickFromGallery}
          onTorch={setTorch}
          torch={torch}
        />
      </View>
    );
  }

  if (stage === "processing") {
    return (
      <View style={{ backgroundColor: CAMERA_BACKGROUND, flex: 1 }}>
        <StatusBar style="light" backgroundColor={CAMERA_BACKGROUND} />
        {previewUri ? <Image resizeMode="contain" source={{ uri: previewUri }} style={StyleSheet.absoluteFill} /> : null}
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", backgroundColor: "rgba(0,0,0,0.58)", gap: 18, justifyContent: "center" }]}>
          <ActivityIndicator color="#FFFFFF" size="large" />
          <Text style={[typography.body, { color: "#FFFFFF" }]}>{t("bible.scan.processing")}</Text>
        </View>
        <SafeAreaView edges={["top"]} style={{ left: 12, position: "absolute", top: 0 }}>
          <Pressable
            accessibilityLabel={t("common.close")}
            accessibilityRole="button"
            onPress={close}
            style={remoteButtonStyle}
          >
            <Feather color="#FFFFFF" name="x" size={21} />
          </Pressable>
        </SafeAreaView>
      </View>
    );
  }

  if (stage === "error") {
    const unavailable = error === "unavailable";
    return (
      <View style={{ backgroundColor: CAMERA_BACKGROUND, flex: 1, paddingTop: insets.top }}>
        <StatusBar style="light" backgroundColor={CAMERA_BACKGROUND} />
        <View style={{ alignItems: "center", flex: 1, gap: 14, justifyContent: "center", paddingHorizontal: 28 }}>
          <View style={{ alignItems: "center", backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 999, height: 64, justifyContent: "center", width: 64 }}>
            <Feather color="#FFFFFF" name={unavailable ? "slash" : "camera-off"} size={26} />
          </View>
          <Text style={[typography.heading, { color: "#FFFFFF", textAlign: "center" }]}>
            {unavailable ? t("bible.scan.unavailableTitle") : t("bible.scan.errorTitle")}
          </Text>
          <Text style={[typography.body, { color: "rgba(255,255,255,0.72)", textAlign: "center" }]}>
            {unavailable
              ? t("bible.scan.unavailableBody")
              : error === "gallery-permission"
                ? t("bible.scan.galleryPermission")
                : t("bible.scan.errorBody")}
          </Text>
          {!unavailable ? (
            <View style={{ gap: 10, marginTop: 8, width: "100%" }}>
              <PrimaryButton icon="camera" onPress={resetToCamera}>{t("bible.scan.retake")}</PrimaryButton>
              <SecondaryButton icon="image" onPress={() => void pickFromGallery()}>{t("bible.scan.gallery")}</SecondaryButton>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
            <Text style={[typography.label, { color: "rgba(255,255,255,0.7)" }]}>{t("common.close")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!result || !scanned) return null;

  return (
    <View style={{ backgroundColor: CAMERA_BACKGROUND, flex: 1 }}>
      <StatusBar style="light" backgroundColor={CAMERA_BACKGROUND} />
      <View
        onLayout={onViewportLayout}
        style={{ bottom: cardHeight, left: 0, position: "absolute", right: 0, top: insets.top + 54 }}
      >
        <Image
          resizeMode="contain"
          source={{ uri: scanned.photoUri }}
          style={StyleSheet.absoluteFill}
        />

        {selected
          ? selected.hitBoxes.map((box, index) => (
              <View
                key={`${selected.book}-${selected.chapter}-${selected.verse}-${index}`}
                pointerEvents="none"
                style={{
                  backgroundColor: HIGHLIGHT,
                  borderColor: HIGHLIGHT_LINE,
                  borderRadius: 4,
                  borderWidth: 1,
                  height: Math.max(2, box.height * display.height),
                  left: display.x + box.x * display.width,
                  position: "absolute",
                  top: display.y + box.y * display.height,
                  width: Math.max(2, box.width * display.width),
                }}
              />
            ))
          : null}

        <Pressable
          accessibilityLabel={t("bible.scan.chooseVerse")}
          accessibilityRole="button"
          onPress={(event) => chooseSegmentAt(event.nativeEvent.locationX, event.nativeEvent.locationY)}
          style={StyleSheet.absoluteFill}
        />
      </View>

      <SafeAreaView edges={["top"]} style={{ left: 0, position: "absolute", right: 0, top: 0 }}>
        <View style={{ alignItems: "center", flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingTop: 4 }}>
          <Pressable accessibilityLabel={t("common.close")} accessibilityRole="button" onPress={close} style={remoteButtonStyle}>
            <Feather color="#FFFFFF" name="x" size={21} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[typography.label, { color: "#FFFFFF", textAlign: "center" }]}>
              {t("bible.scan.chooseVerse")}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={t("bible.scan.list")}
            accessibilityRole="button"
            onPress={() => setListVisible(true)}
            style={remoteButtonStyle}
          >
            <Feather color="#FFFFFF" name="list" size={21} />
          </Pressable>
        </View>
      </SafeAreaView>

      <View
        onLayout={(event) => setCardHeight(event.nativeEvent.layout.height)}
        style={{
          backgroundColor: colors.paper,
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          bottom: 0,
          gap: 12,
          left: 0,
          paddingBottom: Math.max(insets.bottom, 12) + 10,
          paddingHorizontal: 18,
          paddingTop: 16,
          position: "absolute",
          right: 0,
        }}
      >
        <View style={{ alignItems: "center", flexDirection: "row", gap: 12 }}>
          <Pressable
            accessibilityLabel={t("bible.scan.previousVerse")}
            accessibilityRole="button"
            disabled={!selected || selected.verse <= 1}
            onPress={() => changeVerse(-1)}
            style={stepperStyle()}
          >
            <Feather color={colors.ink} name="minus" size={18} />
          </Pressable>
          <View accessibilityLiveRegion="polite" style={{ alignItems: "center", flex: 1, minWidth: 0 }}>
            <Text style={[typography.caption, { color: colors.muted }]}>
              {selected ? t("bible.scan.chooseVerse") : null}
            </Text>
            <Text
              numberOfLines={notInBible && !selected ? 3 : 1}
              style={[
                typography.heading,
                {
                  color: colors.ink,
                  fontSize: notInBible && !selected ? 17 : 22,
                  lineHeight: notInBible && !selected ? 23 : 28,
                  textAlign: "center",
                },
              ]}
            >
              {reference}
            </Text>
            {selected ? (
              <Text numberOfLines={1} style={[typography.caption, { color: colors.muted }]}>
                {t("bible.scan.opensIn", { version: bibleVersion.label })}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityLabel={t("bible.scan.nextVerse")}
            accessibilityRole="button"
            disabled={!selected}
            onPress={() => changeVerse(1)}
            style={stepperStyle()}
          >
            <Feather color={colors.ink} name="plus" size={18} />
          </Pressable>
        </View>

        {result.status === "no-reference" || (!selected && !notInBible) ? (
          <View style={{ alignItems: "center", backgroundColor: colors.cream, borderRadius: radius.md, flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 9 }}>
            <Feather color={colors.olive} name="alert-circle" size={16} />
            <Text style={[typography.caption, { color: colors.ink, flex: 1 }]}>{t("bible.scan.noReference")}</Text>
          </View>
        ) : result.status === "low-confidence" ? (
          <View style={{ alignItems: "center", backgroundColor: colors.cream, borderRadius: radius.md, flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 9 }}>
            <Feather color={colors.olive} name="alert-circle" size={16} />
            <Text style={[typography.caption, { color: colors.ink, flex: 1 }]}>{t("bible.scan.lowConfidence")}</Text>
          </View>
        ) : null}

        {result.status === "low-confidence" && result.candidates.length > 1 ? (
          <View style={{ gap: 6 }}>
            <Text style={[typography.caption, { color: colors.muted }]}>{t("bible.scan.didYouMean")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {result.candidates
                .filter((candidate) => candidate.book !== selected?.book || candidate.chapter !== selected?.chapter)
                .slice(0, 2)
                .map((candidate) => (
                  <Pressable
                    accessibilityRole="button"
                    key={`${candidate.book}-${candidate.chapter}`}
                    onPress={() => void applyReference(candidate.book, candidate.chapter)}
                    style={({ pressed }) => ({
                      backgroundColor: colors.cream,
                      borderColor: colors.line,
                      borderRadius: 999,
                      borderWidth: 1,
                      opacity: pressed ? 0.6 : 1,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                    })}
                  >
                    <Text style={[typography.label, { color: colors.ink }]}>
                      {displayBibleReference(`${candidate.book} ${candidate.chapter}`, bookLanguage, versionId)}
                    </Text>
                  </Pressable>
                ))}
            </View>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", gap: 10 }}>
          <SecondaryButton icon="edit-3" onPress={() => setPickerVisible(true)} style={{ flex: 1 }}>
            {t("bible.scan.change")}
          </SecondaryButton>
          <PrimaryButton disabled={!selected} icon="arrow-right" onPress={openSelected} style={{ flex: 1 }}>
            {t("bible.scan.open")}
          </PrimaryButton>
        </View>
      </View>

      {pickerVisible ? (
        <View style={StyleSheet.absoluteFill}>
          <BibleScanReferencePicker
            bookLanguage={bookLanguage}
            initialBook={selected?.book ?? result.candidate?.book ?? "Genesis"}
            initialChapter={selected?.chapter ?? result.candidate?.chapter ?? 1}
            onClose={() => setPickerVisible(false)}
            onSelect={(book, chapter) => void applyReference(book, chapter)}
          />
        </View>
      ) : null}

      {listVisible ? (
        <BibleScanVerseList
          bookLanguage={bookLanguage}
          onClose={() => setListVisible(false)}
          onSelect={(segment) => {
            setSelected(segment);
            setListVisible(false);
          }}
          segments={result.segments}
        />
      ) : null}
    </View>
  );
}

function BibleScanCamera({
  onCaptured,
  onClose,
  onError,
  onPick,
  onTorch,
  torch,
}: {
  onCaptured: (uri: string, width: number, height: number) => void;
  onClose: () => void;
  onError: () => void;
  onPick: () => void;
  onTorch: (value: boolean) => void;
  torch: boolean;
}) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  const module = loadCameraModule();
  if (!module?.CameraView || !module.useCameraPermissions) {
    return <CameraUnavailable onClose={onClose} onPick={onPick} />;
  }
  return (
    <CameraStage
      module={module}
      onCaptured={onCaptured}
      onClose={onClose}
      onError={onError}
      onPick={onPick}
      onTorch={onTorch}
      torch={torch}
    />
  );
}

function CameraStage({
  module,
  onCaptured,
  onClose,
  onError,
  onPick,
  onTorch,
  torch,
}: {
  module: NonNullable<ReturnType<typeof loadCameraModule>>;
  onCaptured: (uri: string, width: number, height: number) => void;
  onClose: () => void;
  onError: () => void;
  onPick: () => void;
  onTorch: (value: boolean) => void;
  torch: boolean;
}) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = module.useCameraPermissions();
  const cameraRef = useRef<{ takePictureAsync: (options?: { quality?: number; skipProcessing?: boolean }) => Promise<{ uri: string; width: number; height: number }> } | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [taking, setTaking] = useState(false);
  const askedRef = useRef(false);

  useEffect(() => {
    if (askedRef.current || !permission || permission.granted || !permission.canAskAgain) return;
    askedRef.current = true;
    setRequesting(true);
    void requestPermission().finally(() => setRequesting(false));
  }, [permission, requestPermission]);

  if (!permission) {
    return (
      <View style={{ alignItems: "center", flex: 1, gap: 14, justifyContent: "center" }}>
        <ActivityIndicator color="#FFFFFF" />
        <Text style={[typography.body, { color: "#FFFFFF" }]}>{t("bible.scan.cameraStarting")}</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <View style={{ alignItems: "center", flex: 1, gap: 14, justifyContent: "center", paddingHorizontal: 28 }}>
          <View style={{ alignItems: "center", backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 999, height: 64, justifyContent: "center", width: 64 }}>
            <Feather color="#FFFFFF" name="camera-off" size={26} />
          </View>
          <Text style={[typography.heading, { color: "#FFFFFF", textAlign: "center" }]}>
            {t("bible.scan.cameraPermissionTitle")}
          </Text>
          <Text style={[typography.body, { color: "rgba(255,255,255,0.72)", textAlign: "center" }]}>
            {t("bible.scan.cameraPermissionBody")}
          </Text>
          {permission.canAskAgain ? (
            <PrimaryButton
              disabled={requesting}
              icon="camera"
              loading={requesting}
              onPress={() => {
                setRequesting(true);
                void requestPermission().finally(() => setRequesting(false));
              }}
              style={{ width: "100%" }}
            >
              {t("bible.scan.cameraPermissionAllow")}
            </PrimaryButton>
          ) : (
            <PrimaryButton icon="settings" onPress={() => void Linking.openSettings()} style={{ width: "100%" }}>
              {t("bible.scan.cameraPermissionSettings")}
            </PrimaryButton>
          )}
          <SecondaryButton icon="image" onPress={onPick} style={{ width: "100%" }}>
            {t("bible.scan.gallery")}
          </SecondaryButton>
          <Pressable accessibilityRole="button" onPress={onClose} style={{ padding: 12 }}>
            <Text style={[typography.label, { color: "rgba(255,255,255,0.7)" }]}>{t("common.close")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  async function capture() {
    if (taking || !cameraRef.current) return;
    setTaking(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.9, skipProcessing: false });
      if (photo) onCaptured(photo.uri, photo.width, photo.height);
      else setTaking(false);
    } catch {
      setTaking(false);
      onError();
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <module.CameraView
        enableTorch={torch}
        facing="back"
        ref={cameraRef as never}
        style={StyleSheet.absoluteFill}
      />

      <View pointerEvents="none" style={{ alignItems: "center", flex: 1, justifyContent: "center" }}>
        <View
          style={{
            aspectRatio: 0.7,
            borderColor: "rgba(255,255,255,0.42)",
            borderRadius: 14,
            borderWidth: 1,
            maxHeight: "78%",
            width: "82%",
          }}
        >
          <Corner style={{ left: -1, top: -1 }} />
          <Corner style={{ right: -1, top: -1, transform: [{ scaleX: -1 }] }} />
          <Corner style={{ bottom: -1, left: -1, transform: [{ scaleY: -1 }] }} />
          <Corner style={{ bottom: -1, right: -1, transform: [{ scaleX: -1 }, { scaleY: -1 }] }} />
        </View>
      </View>

      <SafeAreaView edges={["top"]} style={{ left: 0, position: "absolute", right: 0, top: 0 }}>
        <View style={{ alignItems: "center", flexDirection: "row", paddingHorizontal: 12, paddingTop: 4 }}>
          <Pressable accessibilityLabel={t("common.close")} accessibilityRole="button" onPress={onClose} style={remoteButtonStyle}>
            <Feather color="#FFFFFF" name="x" size={21} />
          </Pressable>
          <Text style={[typography.label, { color: "#FFFFFF", flex: 1, textAlign: "center" }]}>{t("bible.scan.cameraTitle")}</Text>
          <Pressable
            accessibilityLabel={t("bible.scan.torch")}
            accessibilityRole="switch"
            accessibilityState={{ checked: torch }}
            onPress={() => onTorch(!torch)}
            style={remoteButtonStyle}
          >
            <Feather color={torch ? "#F3C79A" : "#FFFFFF"} name="zap" size={20} />
          </Pressable>
        </View>
      </SafeAreaView>

      <View
        style={{
          alignItems: "center",
          bottom: 0,
          gap: 10,
          left: 0,
          paddingBottom: Math.max(insets.bottom, 12) + 18,
          position: "absolute",
          right: 0,
        }}
      >
        <Text style={[typography.caption, { color: "rgba(255,255,255,0.78)", textAlign: "center", paddingHorizontal: 30 }]}>
          {t("bible.scan.cameraHint")}
        </Text>
        <View style={{ alignItems: "center", flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 34, width: "100%" }}>
          <Pressable accessibilityLabel={t("bible.scan.gallery")} accessibilityRole="button" onPress={onPick} style={galleryButtonStyle}>
            <Feather color="#FFFFFF" name="image" size={22} />
          </Pressable>
          <Pressable
            accessibilityLabel={t("bible.scan.shutter")}
            accessibilityRole="button"
            disabled={taking}
            onPress={() => void capture()}
            style={{ alignItems: "center", height: 78, justifyContent: "center", opacity: taking ? 0.55 : 1, width: 78 }}
          >
            <View style={{ alignItems: "center", borderColor: "rgba(255,255,255,0.9)", borderRadius: 999, borderWidth: 3, height: 76, justifyContent: "center", width: 76 }}>
              <View style={{ backgroundColor: "#FFFFFF", borderRadius: 999, height: 60, width: 60 }} />
            </View>
          </Pressable>
          <View style={{ width: 48 }} />
        </View>
      </View>
    </View>
  );
}

function Corner({ style }: { style: object }) {
  return (
    <View
      style={[
        {
          borderColor: "#FFFFFF",
          borderLeftWidth: 3,
          borderTopWidth: 3,
          height: 26,
          position: "absolute",
          width: 26,
        },
        style,
      ]}
    />
  );
}

function CameraUnavailable({ onClose, onPick }: { onClose: () => void; onPick: () => void }) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <View style={{ alignItems: "center", flex: 1, gap: 14, justifyContent: "center", paddingHorizontal: 28 }}>
        <Feather color="#FFFFFF" name="image" size={30} />
        <Text style={[typography.heading, { color: "#FFFFFF", textAlign: "center" }]}>{t("bible.scan.cameraUnavailableTitle")}</Text>
        <Text style={[typography.body, { color: "rgba(255,255,255,0.72)", textAlign: "center" }]}>
          {t("bible.scan.cameraUnavailableBody")}
        </Text>
        <PrimaryButton icon="image" onPress={onPick} style={{ width: "100%" }}>{t("bible.scan.gallery")}</PrimaryButton>
        <Pressable accessibilityRole="button" onPress={onClose} style={{ padding: 12 }}>
          <Text style={[typography.label, { color: "rgba(255,255,255,0.7)" }]}>{t("common.close")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function BibleScanVerseList({
  bookLanguage,
  onClose,
  onSelect,
  segments,
}: {
  bookLanguage: BibleBookLanguage;
  onClose: () => void;
  onSelect: (segment: ScanSegment) => void;
  segments: ScanSegment[];
}) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }]}>
      <Pressable accessibilityLabel={t("common.close")} accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View
        style={{
          backgroundColor: colors.paper,
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          maxHeight: "72%",
          paddingBottom: Math.max(insets.bottom, 12) + 8,
          paddingTop: 14,
        }}
      >
        <View style={{ alignItems: "center", flexDirection: "row", paddingHorizontal: 18, paddingBottom: 10 }}>
          <Text style={[typography.heading, { color: colors.ink, flex: 1, fontSize: 19 }]}>{t("bible.scan.list")}</Text>
          <Pressable accessibilityLabel={t("common.close")} accessibilityRole="button" onPress={onClose} style={{ padding: 8 }}>
            <Feather color={colors.ink} name="x" size={20} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 8, paddingHorizontal: 18 }}>
          {segments.map((segment) => (
            <Pressable
              accessibilityLabel={displayBibleReference(`${segment.book} ${segment.chapter}:${segment.verse}`, bookLanguage)}
              accessibilityRole="button"
              key={`${segment.book}-${segment.chapter}-${segment.verse}`}
              onPress={() => onSelect(segment)}
              style={({ pressed }) => ({
                borderBottomColor: colors.line,
                borderBottomWidth: 1,
                gap: 3,
                opacity: pressed ? 0.6 : 1,
                paddingVertical: 11,
              })}
            >
              <Text style={[typography.label, { color: colors.olive }]}>
                {displayBibleReference(`${segment.book} ${segment.chapter}:${segment.verse}`, bookLanguage)}
              </Text>
              <Text numberOfLines={2} style={[typography.caption, { color: colors.muted }]}>{segment.text}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

function lineAtPoint(lines: readonly ScanLine[], x: number, y: number): { line: ScanLine; index: number } | undefined {
  let contained: { line: ScanLine; index: number; area: number } | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    if (x >= line.box.x && x <= line.box.x + line.box.width && y >= line.box.y && y <= line.box.y + line.box.height) {
      const area = line.box.width * line.box.height;
      if (!contained || area < contained.area) contained = { line, index, area };
    }
  }
  if (contained) return { line: contained.line, index: contained.index };

  let nearest: { line: ScanLine; index: number; distance: number } | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    const distance = Math.abs(line.box.y + line.box.height / 2 - y);
    if (distance < 0.035 && (!nearest || distance < nearest.distance)) nearest = { line, index, distance };
  }
  return nearest ? { line: nearest.line, index: nearest.index } : undefined;
}

async function preferredInitialSegment(result: ScanResult): Promise<ScanSegment | undefined> {
  if (result.quote && result.segments.length > 0) return result.segments[0];
  const lines = result.page.lines.filter(
    (line) => line.text.trim().length >= 18 && line.box.width > 0.15 && line.box.x < 0.72,
  );
  const center = [...lines].sort(
    (left, right) =>
      Math.abs(left.box.y + left.box.height / 2 - 0.55) - Math.abs(right.box.y + right.box.height / 2 - 0.55),
  )[0];
  if (!center) return undefined;
  const centerIndex = result.page.lines.indexOf(center);
  const printed = /^\s*(\d{1,3})\b/.exec(center.text);
  const match = await findVerseForText(center.text, bibleScanSource, {
    book: result.bookHint ?? result.candidate?.book,
    printedVerse: printed ? Number(printed[1]) : undefined,
  });
  return match ? await buildVerseSegment(result.page.lines, centerIndex, match, bibleScanSource) : undefined;
}

function fitImage(viewport: { width: number; height: number }, imageWidth: number, imageHeight: number): DisplayRect {
  if (viewport.width <= 0 || viewport.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const imageAspect = imageWidth / Math.max(1, imageHeight);
  const viewAspect = viewport.width / Math.max(1, viewport.height);
  if (imageAspect > viewAspect) {
    const width = viewport.width;
    const height = width / imageAspect;
    return { x: 0, y: (viewport.height - height) / 2, width, height };
  }
  const height = viewport.height;
  const width = height * imageAspect;
  return { x: (viewport.width - width) / 2, y: 0, width, height };
}

const remoteButtonStyle = {
  alignItems: "center" as const,
  backgroundColor: "rgba(0,0,0,0.42)",
  borderRadius: 999,
  height: 42,
  justifyContent: "center" as const,
  width: 42,
};

const galleryButtonStyle = {
  alignItems: "center" as const,
  backgroundColor: "rgba(0,0,0,0.42)",
  borderColor: "rgba(255,255,255,0.35)",
  borderRadius: 14,
  borderWidth: 1,
  height: 48,
  justifyContent: "center" as const,
  width: 48,
};

function stepperStyle() {
  return {
    alignItems: "center" as const,
    backgroundColor: colors.cream,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 42,
    justifyContent: "center" as const,
    width: 42,
  };
}
