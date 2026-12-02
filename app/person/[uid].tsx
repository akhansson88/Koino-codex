import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";

import { ReportSheet } from "@/features/social/report-sheet";
import { social, socialErrorKey } from "@/state/social";
import type { Person } from "@/state/social-types";
import { useSocial } from "@/state/social-store";
import { AppScreen, Avatar, BodyText, Card, PrimaryButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, typography } from "@/ui/theme";

export default function PersonScreen() {
  const params = useLocalSearchParams<{ uid?: string; groupId?: string }>();
  const uid = typeof params.uid === "string" ? params.uid : "";
  const groupId = typeof params.groupId === "string" ? params.groupId : undefined;
  const { t } = useAppTranslation();
  const { isBlocked } = useSocial();
  const [person, setPerson] = useState<Person>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const [toast, setToast] = useState<TranslationKey>();
  const [reportVisible, setReportVisible] = useState(false);

  async function load() {
    if (!uid) return;
    setLoading(true);
    setError(undefined);
    try {
      const response = await social.getPerson(uid, groupId);
      setPerson(response.person);
    } catch (problem) {
      setError(socialErrorKey(problem, "person.loadError"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [uid, groupId]);

  async function run(action: () => Promise<unknown>, fallback: TranslationKey = "friends.action.failed") {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      await load();
    } catch (problem) {
      setError(socialErrorKey(problem, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function message() {
    await run(async () => {
      const thread = await social.openDm(uid, groupId);
      router.push(`/dm/${thread.threadId}` as never);
    }, "person.messageFailed");
  }

  const blocked = isBlocked(uid);

  return (
    <View style={{ backgroundColor: colors.background, flex: 1 }}>
      <Stack.Screen options={{ title: person?.name ?? t("messages.title") }} />
      <AppScreen>
        {loading ? <ActivityIndicator color={colors.ink} /> : null}
        {error ? <BodyText muted>{t(error)}</BodyText> : null}
        {person ? (
          <>
            <Card style={{ alignItems: "center", gap: 10 }}>
              <Avatar image={person.image ?? undefined} name={person.name} size={84} />
              <Text accessibilityRole="header" style={[typography.screenTitle, { color: colors.ink, textAlign: "center" }]}>{person.name}</Text>
              {person.nickname ? <Text style={[typography.body, { color: colors.muted }]}>@{person.nickname}</Text> : null}
              {person.role ? (
                <Text style={[typography.label, { color: colors.muted, textAlign: "center" }]}>
                  {t(person.role.role === "owner" ? "person.role.owner" : "person.role.leader", { community: person.role.groupName })}
                </Text>
              ) : null}
              <View style={{ alignItems: "center", gap: 2 }}>
                {person.sharedCommunities.length ? (
                  <Text style={[typography.caption, { color: colors.muted, textAlign: "center" }]}>
                    {person.sharedCommunities.map((community) => community.name).join(" · ")}
                  </Text>
                ) : null}
                {person.mutualFriendsCount ? (
                  <Text style={[typography.caption, { color: colors.muted }]}>
                    {t("person.mutual", { count: person.mutualFriendsCount })}
                  </Text>
                ) : null}
              </View>
            </Card>

            {person.friendStatus === "friend" ? (
              <PrimaryButton icon="message-circle" onPress={() => void message()}>{t("person.message")}</PrimaryButton>
            ) : null}
            {person.friendStatus === "none" && person.canRequest ? (
              <PrimaryButton disabled={busy} icon="user-plus" onPress={() => void run(() => social.friendRequest(uid, undefined, groupId))}>
                {t("person.addFriend")}
              </PrimaryButton>
            ) : null}
            {person.friendStatus === "none" && !person.canRequest && person.canMessage ? (
              <PrimaryButton disabled={busy} icon="message-circle" onPress={() => void message()}>{t("person.message")}</PrimaryButton>
            ) : null}
            {person.friendStatus === "pending_out" ? <SecondaryButton disabled icon="clock" onPress={() => undefined}>{t("person.pendingOut")}</SecondaryButton> : null}
            {person.friendStatus === "pending_in" ? (
              <PrimaryButton disabled={busy} icon="check" onPress={() => void run(() => social.friendRespond(uid, true))}>{t("person.pendingIn")}</PrimaryButton>
            ) : null}
            {person.friendStatus === "friend" ? (
              <SecondaryButton disabled={busy} icon="user-minus" onPress={() => void run(() => social.friendRemove(uid))}>{t("person.removeFriend")}</SecondaryButton>
            ) : null}
            {person.canMessage && person.friendStatus !== "friend" && !person.canRequest ? (
              <PrimaryButton disabled={busy} icon="message-circle" onPress={() => void message()}>{t("person.message")}</PrimaryButton>
            ) : null}

            {!person.canMessage && person.friendStatus !== "friend" ? (
              <Text style={[typography.body, { color: colors.muted }]}>
                {t(person.messagePolicy === "friends" ? "person.friendsOnly" : "person.noSharedContext", { name: person.name })}
              </Text>
            ) : null}

            <SecondaryButton disabled={busy} icon={blocked ? "unlock" : "slash"} tone={blocked ? "default" : "danger"} onPress={() => void run(() => social.blockUser(uid, !blocked))}>
              {t(blocked ? "person.unblock" : "person.block")}
            </SecondaryButton>
            <SecondaryButton icon="flag" onPress={() => setReportVisible(true)}>{t("person.report")}</SecondaryButton>
            {toast ? <Text style={[typography.body, { color: colors.moss }]}>{t(toast)}</Text> : null}
          </>
        ) : null}
      </AppScreen>
      <ReportSheet
        target={{ targetType: "profile", targetUserId: uid }}
        visible={reportVisible}
        onClose={(sent) => { setReportVisible(false); if (sent) setToast("person.reportSent"); }}
      />
    </View>
  );
}
