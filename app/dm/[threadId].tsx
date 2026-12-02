import { Feather } from "@expo/vector-icons";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { limitToLast, onValue, query, ref as rawRef } from "firebase/database";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ReportSheet, type ReportTarget } from "@/features/social/report-sheet";
import { useKoinoFields } from "@/state/koino-store";
import { database } from "@/state/store/firebase";
import { clientId as newClientId, social, socialErrorKey, SocialError } from "@/state/social";
import { queueDm, removeQueuedDm } from "@/state/dm-outbox";
import type { DmMessage, DmThread, DmThreadRow, Person } from "@/state/social-types";
import { useSocial } from "@/state/social-store";
import { Avatar, BottomSheet, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { confirmAction } from "@/ui/confirm";
import type { TranslationKey } from "@/ui/localization";
import { SheetMenuGroup, SheetMenuItem } from "@/ui/sheet-menu";
import { localeFor } from "@/ui/translations/languages";
import { colors, radius, shadcn, typography } from "@/ui/theme";
import { formatRelativeTime } from "@/ui/relative-time";

type LocalMessage = DmMessage & { pending?: boolean; failed?: boolean };

export default function ConversationScreen() {
  const params = useLocalSearchParams<{ threadId?: string }>();
  const threadId = typeof params.threadId === "string" ? params.threadId : "";
  const { t, language } = useAppTranslation();
  const { currentUserId } = useKoinoFields(["currentUserId"]);
  const { flushOutbox } = useSocial();
  const insets = useSafeAreaInsets();
  const [thread, setThread] = useState<DmThread>();
  const [row, setRow] = useState<DmThreadRow>();
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [person, setPerson] = useState<Person>();
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [canSend, setCanSend] = useState(true);
  const [readOnlyReason, setReadOnlyReason] = useState<TranslationKey>();
  const [error, setError] = useState<TranslationKey>();
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const scrollRef = useRef<ScrollView>(null);
  const optimistic = useRef<LocalMessage[]>([]);
  const marked = useRef<string | undefined>(undefined);

  const otherUid = useMemo(() => {
    if (!thread || !currentUserId) return "";
    return Object.keys(thread.members ?? {}).find((uid) => uid !== currentUserId) ?? "";
  }, [thread, currentUserId]);
  const otherName = row?.otherName ?? person?.name ?? t("common.someone");

  useEffect(() => {
    if (!threadId) return;
    let active = true;
    const unsubscribe = onValue(rawRef(database, `dmThreads/${threadId}`), (snapshot) => {
      if (!active) return;
      setThread((snapshot.val() ?? undefined) as DmThread | undefined);
      setLoading(false);
    }, () => { if (active) setLoading(false); });
    return () => { active = false; unsubscribe(); };
  }, [threadId]);

  useEffect(() => {
    if (!threadId || !currentUserId) return;
    let active = true;
    const unsubscribe = onValue(rawRef(database, `userDmThreads/${currentUserId}/${threadId}`), (snapshot) => {
      if (active) setRow((snapshot.val() ?? undefined) as DmThreadRow | undefined);
    });
    return () => { active = false; unsubscribe(); };
  }, [threadId, currentUserId]);

  useEffect(() => {
    if (!threadId) return;
    let active = true;
    const messagesQuery = query(rawRef(database, `dmMessages/${threadId}`), limitToLast(50));
    const unsubscribe = onValue(messagesQuery, (snapshot) => {
      if (!active) return;
      const server: DmMessage[] = [];
      snapshot.forEach((child) => {
        const value = child.val() as DmMessage | null;
        if (value) server.push({ ...value, id: child.key as string });
      });
      const serverClientIds = new Set(server.map((message) => message.clientId).filter(Boolean));
      optimistic.current = optimistic.current.filter((message) => !message.clientId || !serverClientIds.has(message.clientId));
      setMessages([...server, ...optimistic.current]);
      const last = server[server.length - 1];
      if (last && currentUserId && last.senderId !== currentUserId && marked.current !== last.id) {
        marked.current = last.id;
        void social.markDmRead(threadId, last.id).catch(() => undefined);
      }
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
    });
    return () => { active = false; unsubscribe(); };
  }, [threadId, currentUserId]);

  useEffect(() => {
    if (!thread || !otherUid) return;
    let active = true;
    void social.openDm(otherUid, thread.originGroupId)
      .then((result) => {
        if (!active) return;
        setCanSend(result.canSend);
        setReadOnlyReason(undefined);
      })
      .catch((problem) => {
        if (!active) return;
        setCanSend(false);
        const code = problem instanceof SocialError ? problem.code : "UNKNOWN";
        setReadOnlyReason(code === "FRIENDS_ONLY" ? "dm.friendsOnly" : code === "BLOCKED" ? "dm.unavailable" : "dm.noSharedContext");
      });
    void social.getPerson(otherUid, thread.originGroupId)
      .then((result) => { if (active) setPerson(result.person); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [thread?.id, otherUid]);

  useEffect(() => {
    if (!threadId || !currentUserId) return;
    void social.markDmRead(threadId).catch(() => undefined);
    void flushOutbox();
  }, [threadId, currentUserId, flushOutbox]);

  async function send() {
    const body = text.trim();
    if (!body || sending || !threadId) return;
    if (body.length > 4000) { setError("dm.tooLong"); return; }
    const cid = newClientId();
    const optimisticMessage: LocalMessage = {
      id: `local-${cid}`,
      senderId: currentUserId ?? "",
      kind: "text",
      text: body,
      createdAt: new Date().toISOString(),
      clientId: cid,
      pending: true,
    };
    optimistic.current = [...optimistic.current, optimisticMessage];
    setMessages((current) => [...current, optimisticMessage]);
    setText("");
    setError(undefined);
    setSending(true);
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    try {
      const result = await social.sendDm({ threadId, text: body, kind: "text", clientId: cid });
      optimistic.current = optimistic.current.filter((message) => message.clientId !== cid);
      setMessages((current) => [...current.filter((message) => message.clientId !== cid), result.message]);
      await removeQueuedDm(cid).catch(() => undefined);
    } catch (problem) {
      const code = problem instanceof SocialError ? problem.code : "UNKNOWN";
      if (code === "UNKNOWN") {
        await queueDm({ threadId, clientId: cid, text: body, kind: "text", queuedAt: new Date().toISOString() }).catch(() => undefined);
      }
      optimistic.current = optimistic.current.map((message) => message.clientId === cid ? { ...message, pending: false, failed: true } : message);
      setMessages((current) => current.map((message) => message.clientId === cid ? { ...message, pending: false, failed: true } : message));
      setError(socialErrorKey(problem, "dm.failed"));
    } finally {
      setSending(false);
    }
  }

  async function retry(message: LocalMessage) {
    if (!message.clientId || !message.text || sending) return;
    setSending(true);
    setError(undefined);
    try {
      const result = await social.sendDm({ threadId, text: message.text, kind: "text", clientId: message.clientId });
      optimistic.current = optimistic.current.filter((item) => item.clientId !== message.clientId);
      setMessages((current) => [...current.filter((item) => item.clientId !== message.clientId), result.message]);
      await removeQueuedDm(message.clientId).catch(() => undefined);
    } catch (problem) {
      setError(socialErrorKey(problem, "dm.failed"));
    } finally {
      setSending(false);
    }
  }

  function deleteMessage(message: LocalMessage) {
    if (message.senderId !== currentUserId || message.deletedAt) return;
    confirmAction({
      title: t("dm.menu.messageDelete"),
      message: t("dm.menu.messageDeleteBody"),
      confirmText: t("common.delete"),
      cancelText: t("common.cancel"),
      destructive: true,
      onConfirm: () => {
        void social.deleteDmMessage(threadId, message.id)
          .then(() => setMessages((current) => current.map((item) => item.id === message.id ? { ...item, text: undefined, meta: undefined, deletedAt: new Date().toISOString() } : item)))
          .catch((problem) => setError(socialErrorKey(problem, "dm.failed")));
      },
    });
  }

  function deleteConversation() {
    confirmAction({
      title: t("dm.menu.deleteTitle"),
      message: t("dm.menu.deleteBody", { name: otherName }),
      confirmText: t("dm.menu.deleteForMe"),
      cancelText: t("common.cancel"),
      destructive: true,
      onConfirm: () => {
        void social.deleteDmThread(threadId).then(() => router.back()).catch((problem) => setError(socialErrorKey(problem, "dm.failed")));
      },
    });
  }

  function block() {
    confirmAction({
      title: t("friends.action.blockTitle", { name: otherName }),
      message: t("friends.action.blockBody"),
      confirmText: t("person.block"),
      cancelText: t("common.cancel"),
      destructive: true,
      onConfirm: () => {
        void social.blockUser(otherUid, true).then(() => router.back()).catch((problem) => setError(socialErrorKey(problem, "friends.action.failed")));
      },
    });
  }

  const banner = useMemo(() => {
    if (person?.role) return t("dm.banner.leader", { name: otherName, community: person.role.groupName });
    if (person?.friendStatus === "friend") return t("dm.banner.friend", { name: otherName });
    if (thread?.originGroupName) return t("dm.banner.community", { community: thread.originGroupName });
    return t("dm.banner.private");
  }, [person, otherName, thread?.originGroupName, t]);

  let lastDay = "";

  return (
    <View style={{ backgroundColor: colors.background, flex: 1 }}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: otherName,
          headerRight: () => (
            <Pressable accessibilityLabel={t("messages.title")} accessibilityRole="button" hitSlop={8} onPress={() => setMenuVisible(true)}>
              <Feather name="more-horizontal" size={22} color={colors.ink} />
            </Pressable>
          ),
        }}
      />
      {loading ? <ActivityIndicator color={colors.ink} style={{ marginTop: 24 }} /> : null}
      <ScrollView
        contentContainerStyle={{ gap: 6, padding: 16, paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ backgroundColor: shadcn.secondary, borderColor: shadcn.border, borderRadius: radius.lg, borderWidth: 1, padding: 12 }}>
          <Text style={[typography.caption, { color: colors.muted, textAlign: "center" }]}>{banner}</Text>
        </View>
        {messages.length === 0 && !loading ? (
          <View style={{ alignItems: "center", gap: 6, paddingVertical: 30 }}>
            <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("dm.empty")}</Text>
            <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>{t("dm.emptyBody", { name: otherName })}</Text>
          </View>
        ) : null}
        {messages.map((message) => {
          const mine = message.senderId === currentUserId;
          const day = new Date(message.createdAt).toDateString();
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <View key={message.id} style={{ gap: 6 }}>
              {showDay ? (
                <Text style={[typography.caption, { color: colors.muted, paddingTop: 10, textAlign: "center" }]}>
                  {new Date(message.createdAt).toLocaleDateString(localeFor(language), { weekday: "long", day: "numeric", month: "short" })}
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="text"
                disabled={!mine || Boolean(message.deletedAt) || message.pending}
                onLongPress={() => deleteMessage(message)}
                style={{
                  alignSelf: mine ? "flex-end" : "flex-start",
                  backgroundColor: mine ? shadcn.primary : shadcn.card,
                  borderColor: shadcn.border,
                  borderRadius: radius.lg,
                  borderWidth: mine ? 0 : 1,
                  maxWidth: "84%",
                  opacity: message.pending ? 0.65 : 1,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                }}
              >
                {message.deletedAt ? (
                  <Text style={[typography.body, { color: mine ? shadcn.primaryForeground : colors.muted, fontStyle: "italic" }]}>{t("dm.deleted")}</Text>
                ) : (
                  <View style={{ gap: 4 }}>
                    {message.kind === "verse" && message.meta?.reference ? (
                      <Text style={[typography.label, { color: mine ? shadcn.primaryForeground : colors.ink }]}>📖 {message.meta.reference}</Text>
                    ) : null}
                    {message.kind === "prayer" && message.meta?.requestTitle ? (
                      <Text style={[typography.label, { color: mine ? shadcn.primaryForeground : colors.ink }]}>🙏 {message.meta.requestTitle}</Text>
                    ) : null}
                    {message.text ? (
                      <Text style={[typography.body, { color: mine ? shadcn.primaryForeground : colors.ink }]}>{message.text}</Text>
                    ) : null}
                    {message.meta?.text && message.kind === "verse" ? (
                      <Text style={[typography.caption, { color: mine ? shadcn.primaryForeground : colors.muted }]}>{message.meta.text}</Text>
                    ) : null}
                  </View>
                )}
                <View style={{ alignItems: "center", flexDirection: "row", gap: 4, justifyContent: "flex-end", paddingTop: 2 }}>
                  {message.failed ? (
                    <Text onPress={() => void retry(message)} style={[typography.caption, { color: colors.danger }]}>{t("dm.failed")}</Text>
                  ) : message.pending ? (
                    <Feather name="clock" size={11} color={mine ? shadcn.primaryForeground : colors.muted} />
                  ) : null}
                  <Text style={[typography.caption, { color: mine ? shadcn.primaryForeground : colors.muted, fontSize: 10, opacity: 0.75 }]}>
                    {formatRelativeTime(message.createdAt, language)}
                  </Text>
                </View>
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger, paddingHorizontal: 16, paddingBottom: 4 }}>{t(error)}</Text> : null}
      {canSend ? (
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
          <View style={{ alignItems: "flex-end", backgroundColor: colors.background, borderTopColor: colors.line, borderTopWidth: 1, flexDirection: "row", gap: 8, paddingBottom: Math.max(insets.bottom, 10), paddingHorizontal: 12, paddingTop: 10 }}>
            <TextInput
              accessibilityLabel={t("dm.composer.placeholder")}
              multiline
              onChangeText={setText}
              placeholder={t("dm.composer.placeholder")}
              placeholderTextColor={colors.muted}
              style={{ backgroundColor: shadcn.secondary, borderRadius: radius.lg, color: colors.ink, flex: 1, maxHeight: 120, minHeight: 42, paddingHorizontal: 12, paddingVertical: 10 }}
              value={text}
            />
            <Pressable
              accessibilityLabel={t("dm.send")}
              accessibilityRole="button"
              disabled={!text.trim() || sending}
              onPress={() => void send()}
              style={{ alignItems: "center", backgroundColor: text.trim() ? shadcn.primary : shadcn.muted, borderRadius: 999, height: 42, justifyContent: "center", width: 42 }}
            >
              <Feather name="arrow-up" size={20} color={text.trim() ? shadcn.primaryForeground : colors.muted} />
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      ) : (
        <View style={{ borderTopColor: colors.line, borderTopWidth: 1, padding: 16, paddingBottom: Math.max(insets.bottom, 16) }}>
          <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>
            {readOnlyReason ? t(readOnlyReason, { name: otherName }) : t("dm.readOnly")}
          </Text>
          {person?.friendStatus !== "friend" && otherUid ? (
            <SecondaryButton icon="user-plus" onPress={() => router.push(`/person/${otherUid}` as never)}>{t("person.addFriend")}</SecondaryButton>
          ) : null}
        </View>
      )}

      <BottomSheet title={otherName} visible={menuVisible} onClose={() => setMenuVisible(false)}>
        <SheetMenuGroup>
          <SheetMenuItem
            icon={row?.muted ? "bell" : "bell-off"}
            title={t(row?.muted ? "dm.menu.unmute" : "dm.menu.mute")}
            onPress={() => {
              setMenuVisible(false);
              void social.setDmFlags(threadId, { muted: !row?.muted }).catch((problem) => setError(socialErrorKey(problem, "dm.failed")));
            }}
          />
          <SheetMenuItem
            icon="archive"
            showDivider
            title={t("dm.menu.archive")}
            onPress={() => {
              setMenuVisible(false);
              void social.setDmFlags(threadId, { archived: true })
                .then(() => router.back())
                .catch((problem) => setError(socialErrorKey(problem, "dm.failed")));
            }}
          />
          <SheetMenuItem icon="trash-2" showDivider title={t("dm.menu.delete")} tone="danger" onPress={() => { setMenuVisible(false); deleteConversation(); }} />
          <SheetMenuItem icon="slash" showDivider title={t("person.block")} tone="danger" onPress={() => { setMenuVisible(false); block(); }} />
          <SheetMenuItem icon="flag" showDivider title={t("person.report")} onPress={() => {
            setMenuVisible(false);
            const last = [...messages].reverse().find((message) => message.senderId !== currentUserId && !message.deletedAt);
            if (last && last.id) setReportTarget({ targetType: "dm_message", targetUserId: otherUid, threadId, messageId: last.id });
            else setReportTarget({ targetType: "profile", targetUserId: otherUid });
          }} />
        </SheetMenuGroup>
      </BottomSheet>

      <ReportSheet
        target={reportTarget}
        visible={Boolean(reportTarget)}
        onClose={(sent) => {
          setReportTarget(undefined);
          if (sent) setError("dm.report.sent");
        }}
      />
    </View>
  );
}
