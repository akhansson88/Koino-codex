import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, TextInput, View } from "react-native";

import {
  EmptyState,
  FriendRequestRow,
  PersonRow,
  SmallButton,
  SocialHeader,
} from "@/features/social/messages-shell";
import { useSocial } from "@/state/social-store";
import { social, socialErrorKey } from "@/state/social";
import type { Person } from "@/state/social-types";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, radius, shadcn, typography } from "@/ui/theme";

export default function FriendsScreen() {
  const { t } = useAppTranslation();
  const { friends, pendingIncoming, pendingOutgoing } = useSocial();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>();
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const [busy, setBusy] = useState<string>();
  const revision = useRef(0);

  const incoming = useMemo(() => friends.filter((row) => row.status === "pending_in"), [friends]);
  const outgoing = useMemo(() => friends.filter((row) => row.status === "pending_out"), [friends]);
  const accepted = useMemo(() => friends.filter((row) => row.status === "friend"), [friends]);

  useEffect(() => {
    let active = true;
    void social.findPeople({ suggestions: true })
      .then((response) => { if (active) setSuggestions(response.results); })
      .catch(() => { if (active) setSuggestions([]); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setResults(undefined);
      setSearching(false);
      setError(undefined);
      return;
    }
    const current = ++revision.current;
    setSearching(true);
    setError(undefined);
    const timer = setTimeout(() => {
      void social.findPeople({ query: trimmed })
        .then((response) => {
          if (current === revision.current) setResults(response.results);
        })
        .catch((problem) => {
          if (current === revision.current) {
            setResults([]);
            setError(socialErrorKey(problem, "messages.search.error"));
          }
        })
        .finally(() => {
          if (current === revision.current) setSearching(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  function patchStatus(uid: string, status: string) {
    const mapped: Person["friendStatus"] | undefined = status === "pending_out" || status === "pending_in" || status === "friend"
      ? status
      : status === "declined" || status === "cancelled" || status === "removed"
        ? "none"
        : undefined;
    if (!mapped) return;
    const patch = (list: Person[] | undefined) =>
      list?.map((person) => (person.uid === uid ? { ...person, friendStatus: mapped } : person));
    setResults((current) => patch(current));
    setSuggestions((current) => patch(current) ?? current);
  }

  async function act(uid: string, action: () => Promise<{ status?: unknown } | unknown>, fallback: TranslationKey = "friends.action.failed") {
    if (busy) return;
    setBusy(uid);
    setError(undefined);
    try {
      const result = await action();
      const status = (result as { status?: unknown } | null)?.status;
      if (typeof status === "string") patchStatus(uid, status);
    } catch (problem) {
      setError(socialErrorKey(problem, fallback));
    } finally {
      setBusy(undefined);
    }
  }

  async function openChat(uid: string) {
    await act(uid, async () => {
      const thread = await social.openDm(uid);
      router.push(`/dm/${thread.threadId}` as never);
    }, "person.messageFailed");
  }

  function actionFor(person: Person) {
    if (busy === person.uid) return <ActivityIndicator color={colors.ink} />;
    if (person.friendStatus === "friend") {
      return <SmallButton icon="message-circle" label={t("friends.action.message")} onPress={() => void openChat(person.uid)} primary />;
    }
    if (person.friendStatus === "pending_out") {
      return <SmallButton disabled label={t("friends.action.pending")} icon="clock" onPress={() => undefined} />;
    }
    if (person.friendStatus === "pending_in") {
      return <SmallButton icon="check" label={t("friends.request.accept")} primary onPress={() => void act(person.uid, () => social.friendRespond(person.uid, true))} />;
    }
    return (
      <SmallButton
        icon="user-plus"
        label={t("friends.action.add")}
        primary
        onPress={() => void act(person.uid, () => social.friendRequest(person.uid))}
      />
    );
  }

  const detailFor = (person: Person) => {
    const shared = person.sharedCommunities.length;
    const parts: string[] = [];
    if (shared) parts.push(t(shared === 1 ? "person.sharedOne" : "person.shared", { count: shared }));
    if (person.mutualFriendsCount) parts.push(t("person.mutual", { count: person.mutualFriendsCount }));
    return parts.join(" · ");
  };

  return (
    <View style={{ backgroundColor: colors.background, flex: 1 }}>
      <SocialHeader badge={pendingIncoming} segment="friends" />
      <ScrollView
        contentContainerStyle={{ gap: 14, paddingBottom: 120, paddingHorizontal: 20, paddingTop: 10 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ alignItems: "center", backgroundColor: shadcn.card, borderColor: shadcn.border, borderRadius: radius.md, borderWidth: 1, flexDirection: "row", gap: 8, minHeight: 46, paddingHorizontal: 12 }}>
          <TextInput
            accessibilityLabel={t("friends.search.placeholder")}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setQuery}
            placeholder={t("friends.search.placeholder")}
            placeholderTextColor={colors.muted}
            style={[typography.body, { color: colors.ink, flex: 1, paddingVertical: 10 }]}
            value={query}
          />
          {searching ? <ActivityIndicator color={colors.muted} size="small" /> : null}
        </View>

        {error ? <Text accessibilityRole="alert" style={[typography.body, { color: colors.danger }]}>{t(error)}</Text> : null}

        {query.trim().length >= 3 ? (
          <View style={{ gap: 4 }}>
            {results && results.length === 0 && !searching ? (
              <EmptyState body={t("messages.search.empty")} title={t("messages.search.empty")} />
            ) : null}
            {(results ?? []).map((person) => (
              <PersonRow
                action={actionFor(person)}
                detail={detailFor(person)}
                image={person.image}
                key={person.uid}
                name={person.name}
                nickname={person.nickname}
                onPress={() => router.push(`/person/${person.uid}` as never)}
              />
            ))}
          </View>
        ) : (
          <>
            {incoming.length ? (
              <View style={{ gap: 8 }}>
                <Text style={[typography.sectionLabel, { color: colors.muted }]}>{t("friends.requests.incoming")}</Text>
                {incoming.map((friend) => (
                  <FriendRequestRow
                    friend={friend}
                    key={friend.uid}
                    onAccept={() => void act(friend.uid, () => social.friendRespond(friend.uid, true))}
                    onDecline={() => void act(friend.uid, () => social.friendRespond(friend.uid, false))}
                    onOpen={() => router.push(`/person/${friend.uid}` as never)}
                  />
                ))}
              </View>
            ) : null}

            {outgoing.length ? (
              <View style={{ gap: 8 }}>
                <Text style={[typography.sectionLabel, { color: colors.muted }]}>{t("friends.requests.sent")}</Text>
                {outgoing.map((friend) => (
                  <PersonRow
                    action={<SmallButton disabled icon="clock" label={t("friends.action.pending")} onPress={() => undefined} />}
                    image={friend.image ?? undefined}
                    key={friend.uid}
                    name={friend.name}
                    nickname={friend.nickname}
                  />
                ))}
              </View>
            ) : null}

            <View style={{ gap: 4 }}>
              <Text style={[typography.sectionLabel, { color: colors.muted }]}>{t("friends.list.title")}</Text>
              {accepted.length === 0 ? (
                <Text style={[typography.body, { color: colors.muted }]}>{t("friends.list.empty")}</Text>
              ) : null}
              {accepted.map((friend) => (
                <PersonRow
                  action={
                    <SmallButton
                      icon="message-circle"
                      label={t("friends.action.message")}
                      onPress={() => void openChat(friend.uid)}
                    />
                  }
                  image={friend.image ?? undefined}
                  key={friend.uid}
                  name={friend.name}
                  nickname={friend.nickname}
                  onPress={() => router.push(`/person/${friend.uid}` as never)}
                />
              ))}
            </View>

            {suggestions.length ? (
              <View style={{ gap: 4 }}>
                <Text style={[typography.sectionLabel, { color: colors.muted }]}>{t("friends.search.suggestions")}</Text>
                {suggestions.map((person) => (
                  <PersonRow
                    action={actionFor(person)}
                    detail={detailFor(person)}
                    image={person.image}
                    key={person.uid}
                    name={person.name}
                    nickname={person.nickname}
                    onPress={() => router.push(`/person/${person.uid}` as never)}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
        <Text style={[typography.caption, { color: colors.muted, textAlign: "center" }]}>
          {pendingOutgoing ? t("friends.requests.sent") : ""}
        </Text>
      </ScrollView>
    </View>
  );
}
