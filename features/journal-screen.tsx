import { JournalEntryPreview } from "@/features/journal-entry-preview";
import { FastingCard } from "@/features/fasting/fasting-card";
import { FeedbackCard } from "@/features/feedback";
import { MeBiblePlans } from "@/features/me-bible-plans";
import { MePrayers } from "@/features/me-prayers";
import { CreatorCard } from "@/features/creator/creator-card";
import { FriendsSettingsRow } from "@/features/social/friends-settings-row";
import { ownedJournalEntries, recentJourneyEntries, reflectionForJournalDay } from "@/features/me-journal";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { AppState, Pressable, Text, View } from "react-native";

import { type EntryVisibility, normalizePostKind, visibility } from "@/state/product";
import { useKoinoActions, useKoinoFields } from "@/state/koino-store";
import { localDayKey } from "@/state/store/helpers";
import type { BibleVerse, JournalEntry, JournalEntryType, KoinoState, PostKind } from "@/state/types";
import { AppScreen, BodyText, Card } from "@/ui/app-components";
import { primaryBibleVerse } from "@/features/bible-verse-utils";
import { useAppTranslation } from "@/ui/app-language";
import { translatedSystemError } from "@/ui/system-error";
import { SharedComposer } from "@/ui/shared-composer";
import { Button } from "@/ui/shadcn/button";
import { Separator } from "@/ui/shadcn/separator";
import { colors, radius, shadows, shadcn, typography } from "@/ui/theme";
import { useTheme } from "@/ui/theme-provider";

function journalTypeForKind(kind: PostKind): JournalEntryType {
  return kind === "prayer_request" ? "prayer" : "reflection";
}

function useLocalJournalDay() {
  const [day, setDay] = useState(() => localDayKey(new Date()));

  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout>;

    function refresh() {
      clearTimeout(timer);
      const now = new Date();
      setDay(localDayKey(now));
      const nextDay = new Date(now);
      nextDay.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, nextDay.getTime() - now.getTime());
    }

    refresh();
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") refresh();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []));

  return day;
}

const journalFields = ["authError", "biblePlans", "currentUserId", "groups", "isSignedIn", "journalEntries", "journalShareGroupId", "prayerNotifications", "users"] as const;

type DraftAudience = { groupId: string };
type DraftFeedback = "me.journey.composer.communityChanged" | "me.journey.composer.saveFailed" | "me.journey.composer.shareUnconfirmed";

export function JournalScreen() {
  const state = useKoinoFields(journalFields);
  return <JournalContent key={state.currentUserId} state={state} />;
}

function JournalContent({ state }: { state: Pick<KoinoState, typeof journalFields[number]> }) {
  const { dispatch } = useKoinoActions();
  const { t } = useAppTranslation();
  useTheme();
  useEffect(() => {
    if (!state.prayerNotifications.some((item) => !item.readAt)) return;
    void dispatch({ type: "markAllPrayerNotificationsRead" }).catch(() => undefined);
  }, [dispatch, state.prayerNotifications]);
  const params = useLocalSearchParams<{
    newEntry?: string;
    composeKind?: string;
    composeTitle?: string;
    verseBook?: string;
    verseChapter?: string;
    verseStart?: string;
    verseEnd?: string;
    verseReference?: string;
    verseText?: string;
    verseTranslation?: string;
  }>();
  const [draft, setDraft] = useState<symbol>();
  const [entryKind, setEntryKind] = useState<PostKind>("post");
  const [audience, setAudience] = useState<DraftAudience>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [verses, setVerses] = useState<BibleVerse[]>([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<DraftFeedback>();
  const [saved, setSaved] = useState<{ community?: string }>();
  const draftRef = useRef<symbol | undefined>(undefined);
  const pending = useRef(false);
  const audienceRef = useRef<DraftAudience | undefined>(undefined);
  const liveShareTarget = useRef<DraftAudience | undefined>(undefined);
  const lastNewEntryParamRef = useRef<string | undefined>(undefined);

  const group = state.groups.find((item) => item.id === state.journalShareGroupId && !item.migrationPending && item.name);
  const groupId = group?.id;
  const shareTarget = useMemo(() => groupId ? { groupId } : undefined, [groupId]);
  const entries = useMemo(
    () => ownedJournalEntries(state.journalEntries, state.currentUserId),
    [state.currentUserId, state.journalEntries],
  );
  const recentEntries = recentJourneyEntries(entries);
  const today = useLocalJournalDay();
  const todaysReflection = reflectionForJournalDay(entries, today);

  useLayoutEffect(() => () => { draftRef.current = undefined; }, []);
  useLayoutEffect(() => {
    liveShareTarget.current = shareTarget;
    if (audienceRef.current && audienceRef.current !== shareTarget) {
      audienceRef.current = undefined;
      setAudience(undefined);
      setFeedback("me.journey.composer.communityChanged");
    }
  }, [shareTarget]);

  function openEntry(entry: JournalEntry) {
    router.push({ pathname: "/me/[id]", params: { id: entry.id } });
  }

  function clearDraft() {
    draftRef.current = undefined;
    setDraft(undefined);
    audienceRef.current = undefined;
    setAudience(undefined);
    setTitle("");
    setBody("");
    setVerses([]);
    setFeedback(undefined);
  }

  function beginEntry() {
    if (!state.currentUserId || pending.current) return;
    clearDraft();
    setSaved(undefined);
    setEntryKind("post");
    const nextDraft = Symbol();
    draftRef.current = nextDraft;
    setDraft(nextDraft);
  }

  function changeAudience(next: EntryVisibility) {
    if (!draft || draftRef.current !== draft || pending.current) return;
    const nextTarget = next === visibility.room ? shareTarget : undefined;
    if (next === visibility.room && (!nextTarget || liveShareTarget.current !== nextTarget)) return;
    audienceRef.current = nextTarget;
    setAudience(nextTarget);
    setFeedback(undefined);
  }

  async function submitEntry(audio: import("@/state/types").AudioClip | null) {
    const userId = state.currentUserId;
    if (!userId || !draft || draftRef.current !== draft || pending.current || (!body.trim() && !audio)) return;
    // A captured Share action cannot become a private save or select a new room.
    if (audienceRef.current !== audience || (audience && liveShareTarget.current !== audience)) return;
    const destination = audience ? group : undefined;
    if (audience && destination?.id !== audience.groupId) return;

    pending.current = true;
    setSaving(true);
    setFeedback(undefined);
    try {
      await dispatch({
        type: "createJournalEntry",
        body,
        entryKind,
        journalType: journalTypeForKind(entryKind),
        title,
        verse: primaryBibleVerse(verses),
        verses,
        ...(audio ? { audio } : {}),
        shareWithGroup: Boolean(destination),
        journalScope: destination ? { userId, groupId: destination.id } : { userId },
      });
      if (draftRef.current !== draft) return;
      setSaved(destination ? { community: destination.name } : {});
      clearDraft();
    } catch {
      if (draftRef.current === draft) {
        setFeedback(destination ? "me.journey.composer.shareUnconfirmed" : "me.journey.composer.saveFailed");
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!params.newEntry || params.newEntry === lastNewEntryParamRef.current) return;
    lastNewEntryParamRef.current = params.newEntry;
    beginEntry();
    const kind = params.composeKind;
    if (kind) setEntryKind(normalizePostKind(kind as never));
    if (params.composeTitle) setTitle(params.composeTitle);
    const chapter = Number(params.verseChapter);
    const startVerse = Number(params.verseStart);
    const endVerse = Number(params.verseEnd ?? params.verseStart);
    if (params.verseBook && Number.isInteger(chapter) && Number.isInteger(startVerse)) {
      setVerses([{
        book: params.verseBook,
        chapter,
        startVerse,
        endVerse: Number.isInteger(endVerse) ? endVerse : startVerse,
        reference: params.verseReference ?? params.verseBook,
        text: params.verseText ?? "",
        translation: params.verseTranslation,
      }]);
    }
  }, [params.composeKind, params.composeTitle, params.newEntry, params.verseBook, params.verseChapter, params.verseEnd, params.verseReference, params.verseStart, params.verseText, params.verseTranslation]);

  return (
    <AppScreen topInset={false}>
      <View style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[typography.screenTitle, { color: colors.ink }]}>{t("tabs.me")}</Text>
        <BodyText muted>{t("me.description")}</BodyText>
      </View>

      {state.isSignedIn ? <CreatorCard userId={state.currentUserId} /> : <GuestAccountCard />}
      {state.isSignedIn ? <FriendsSettingsRow /> : null}

      <ReflectTodayCard
        completed={Boolean(todaysReflection)}
        onPress={() => todaysReflection ? openEntry(todaysReflection) : beginEntry()}
      />
      <FastingCard />
      {saved ? (
        <BodyText accessibilityRole="alert" accessibilityLiveRegion="polite">
          {saved.community ? t("me.journey.composer.shared", { community: saved.community }) : t("me.journey.composer.savedPrivate")}
        </BodyText>
      ) : null}

      <View style={{ gap: 10 }}>
        <View style={{ alignItems: "center", flexDirection: "row", gap: 12, justifyContent: "space-between" }}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={[typography.heading, { color: colors.ink, flex: 1 }]}
          >
            {t("me.journey.title")}
          </Text>
          <Button
            accessibilityHint={t("me.journey.seeAllHint")}
            accessibilityLabel={t("me.journey.seeAll")}
            iconColor={colors.muted}
            iconRight="arrow-right"
            onPress={() => router.navigate("/me/history")}
            size="sm"
            style={{ marginRight: -8, minHeight: 36, paddingHorizontal: 8 }}
            textStyle={{ color: colors.muted, fontSize: 13 }}
            variant="ghost"
          >
            {t("me.journey.seeAll")}
          </Button>
        </View>
        {recentEntries.length ? (
          <Card style={{ gap: 0, overflow: "hidden", padding: 0 }}>
            {recentEntries.map((entry, index) => (
              <View key={entry.id}>
                <JournalEntryPreview entry={entry} onOpen={() => openEntry(entry)} variant="journey" />
                {index < recentEntries.length - 1 ? <Separator style={{ marginHorizontal: 14 }} /> : null}
              </View>
            ))}
          </Card>
        ) : (
          <Card style={{ gap: 12 }}>
            <View
              style={{
                alignItems: "center",
                backgroundColor: shadcn.secondary,
                borderCurve: "continuous",
                borderRadius: radius.lg,
                height: 40,
                justifyContent: "center",
                width: 40,
              }}
            >
              <Feather name="book-open" size={18} color={colors.muted} />
            </View>
            <View style={{ gap: 4 }}>
              <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("me.journey.emptyState.title")}</Text>
              <BodyText muted>{t("me.journey.emptyState.body")}</BodyText>
            </View>
            <Button icon="edit-3" onPress={beginEntry} size="sm" style={{ alignSelf: "flex-start" }} variant="outline">
              {t("me.journey.emptyState.action")}
            </Button>
          </Card>
        )}
      </View>

      <MeBiblePlans plans={state.biblePlans} userId={state.currentUserId} />

      {state.isSignedIn ? <MePrayers notifications={state.prayerNotifications} users={state.users} /> : null}

      <FeedbackCard />

      {state.authError ? (
        <Card>
          <BodyText muted>{translatedSystemError(state.authError, t)}</BodyText>
        </Card>
      ) : null}

      <SharedComposer
        visible={Boolean(draft)}
        context="journal"
        kind={entryKind}
        entryVisibility={audience && audience === shareTarget ? visibility.room : visibility.private}
        communityAudienceAvailable={Boolean(shareTarget)}
        title={title}
        body={body}
        verses={verses}
        submission={saving ? { status: "pending", inFlight: true } : feedback ? { status: "failure", inFlight: false } : undefined}
        submissionFeedback={saving ? "me.journey.composer.saving" : feedback}
        onKind={(value) => setEntryKind(normalizePostKind(value))}
        onVisibility={changeAudience}
        onTitle={setTitle}
        onBody={setBody}
        onVerses={setVerses}
        onClose={() => { if (draft && draftRef.current === draft && !pending.current) clearDraft(); }}
        onSubmit={submitEntry}
        audioScope="user"
        roomName={group?.name}
        roomImage={group?.image}
      />

    </AppScreen>
  );
}

function GuestAccountCard() {
  const { t } = useAppTranslation();
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ alignItems: "center", flexDirection: "row", gap: 12 }}>
        <View
          style={{
            alignItems: "center",
            backgroundColor: shadcn.secondary,
            borderCurve: "continuous",
            borderRadius: radius.lg,
            height: 40,
            justifyContent: "center",
            width: 40,
          }}
        >
          <Feather name="user" size={18} color={colors.muted} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("me.guest.title")}</Text>
          <BodyText muted>{t("me.guest.body")}</BodyText>
        </View>
      </View>
      <Button
        icon="log-in"
        onPress={() => router.push("/welcome" as never)}
        size="sm"
        style={{ alignSelf: "flex-start" }}
        variant="outline"
      >
        {t("me.guest.action")}
      </Button>
    </Card>
  );
}

function ReflectTodayCard({ completed, onPress }: { completed: boolean; onPress: () => void }) {
  const { t } = useAppTranslation();
  const title = t(completed ? "me.reflect.completedTitle" : "me.reflect.title");
  const subtitle = t(completed ? "me.reflect.openEntry" : "me.reflect.subtitle");

  return (
    <Pressable accessibilityLabel={`${title}. ${subtitle}`} accessibilityRole="button" onPress={onPress} style={shadows.raised}>
      {({ pressed }) => (
        <Card style={{ gap: 0, overflow: "hidden", padding: 0 }}>
          <View
            style={{
              alignItems: "center",
              backgroundColor: pressed ? shadcn.background : shadcn.card,
              flexDirection: "row",
              gap: 14,
              padding: 16,
            }}
          >
            <View
              style={{
                alignItems: "center",
                backgroundColor: completed ? shadcn.successSoft : shadcn.brandSoft,
                borderCurve: "continuous",
                borderRadius: radius.lg,
                height: 44,
                justifyContent: "center",
                width: 44,
              }}
            >
              <Feather name={completed ? "check" : "edit-3"} size={20} color={completed ? shadcn.success : shadcn.brand} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[typography.cardTitle, { color: colors.ink }]}>{title}</Text>
              <Text style={[typography.subtitle, { color: colors.muted }]}>{subtitle}</Text>
            </View>
            <View
              style={{
                alignItems: "center",
                borderColor: shadcn.border,
                borderCurve: "continuous",
                borderRadius: radius.md,
                borderWidth: 1,
                height: 34,
                justifyContent: "center",
                width: 34,
              }}
            >
              <Feather name="arrow-up-right" size={16} color={colors.muted} />
            </View>
          </View>
        </Card>
      )}
    </Pressable>
  );
}
