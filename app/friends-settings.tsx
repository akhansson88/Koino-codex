import { Stack } from "expo-router";
import { onValue, ref as rawRef } from "firebase/database";
import { useEffect, useState } from "react";
import { Switch, Text, View } from "react-native";

import { useKoinoFields } from "@/state/koino-store";
import { database } from "@/state/store/firebase";
import type { Profile } from "@/state/store/types";
import { social, SocialError, socialErrorKey } from "@/state/social";
import { AppScreen, BodyText, Card, SecondaryButton, TextInputField } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, typography } from "@/ui/theme";

export default function FriendsSettingsScreen() {
  const { t } = useAppTranslation();
  const { currentUserId } = useKoinoFields(["currentUserId"]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [handle, setHandle] = useState(profile?.nickname ?? "");
  const [discoverable, setDiscoverable] = useState({
    name: profile?.discoverable?.name !== false,
    nickname: profile?.discoverable?.nickname !== false,
    email: profile?.discoverable?.email !== false,
  });
  const [messagePolicy, setMessagePolicy] = useState<"community" | "friends">(profile?.messagePolicy === "friends" ? "friends" : "community");
  const [busy, setBusy] = useState<"handle" | "privacy">();
  const [message, setMessage] = useState<TranslationKey>();
  const [error, setError] = useState<TranslationKey>();

  useEffect(() => {
    if (!currentUserId) return;
    const unsubscribe = onValue(rawRef(database, `encryptedData/profiles/${currentUserId}`), (snapshot) => {
      setProfile((snapshot.val() ?? null) as Profile | null);
    });
    return unsubscribe;
  }, [currentUserId]);

  useEffect(() => {
    if (profile?.nickname !== undefined) setHandle(profile.nickname);
  }, [profile?.nickname]);

  useEffect(() => {
    if (!profile) return;
    setDiscoverable({
      name: profile.discoverable?.name !== false,
      nickname: profile.discoverable?.nickname !== false,
      email: profile.discoverable?.email !== false,
    });
    setMessagePolicy(profile.messagePolicy === "friends" ? "friends" : "community");
  }, [profile?.discoverable?.name, profile?.discoverable?.nickname, profile?.discoverable?.email, profile?.messagePolicy]);

  async function saveHandle() {
    if (!currentUserId) return;
    setBusy("handle");
    setError(undefined);
    setMessage(undefined);
    try {
      await social.setNickname(handle);
      setMessage("friends.privacy.handleSaved");
    } catch (problem) {
      if (problem instanceof SocialError && problem.code === "NICKNAME_TAKEN") setError("friends.privacy.handleTaken");
      else if (problem instanceof SocialError && problem.code === "NICKNAME_INVALID") setError("friends.privacy.handleInvalid");
      else setError(socialErrorKey(problem, "friends.privacy.error"));
    } finally {
      setBusy(undefined);
    }
  }

  async function savePrivacy(nextDiscoverable = discoverable, nextPolicy = messagePolicy) {
    setBusy("privacy");
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await social.setPrivacy({ discoverable: nextDiscoverable, messagePolicy: nextPolicy });
      setDiscoverable(result.discoverable);
      setMessagePolicy(result.messagePolicy);
      setMessage("friends.privacy.saved");
    } catch (problem) {
      setError(socialErrorKey(problem, "friends.privacy.error"));
    } finally {
      setBusy(undefined);
    }
  }

  function toggle(key: "name" | "nickname" | "email", value: boolean) {
    const next = { ...discoverable, [key]: value };
    setDiscoverable(next);
    void savePrivacy(next, messagePolicy);
  }

  function choosePolicy(policy: "community" | "friends") {
    setMessagePolicy(policy);
    void savePrivacy(discoverable, policy);
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: t("friends.privacy.title") }} />
      <AppScreen>
        <Card>
          <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("friends.privacy.handle")}</Text>
          <BodyText muted>{t("friends.privacy.handleBody")}</BodyText>
          <View style={{ alignItems: "center", flexDirection: "row", gap: 4 }}>
            <Text style={[typography.body, { color: colors.muted }]}>@</Text>
            <View style={{ flex: 1 }}>
              <TextInputField
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(value) => setHandle(value.toLowerCase().replace(/[^a-z0-9._]/g, ""))}
                placeholder={t("friends.privacy.handlePlaceholder")}
                value={handle}
              />
            </View>
          </View>
          <SecondaryButton disabled={Boolean(busy) || !handle || handle === profile?.nickname} icon="at-sign" onPress={() => void saveHandle()}>
            {t("friends.privacy.changeHandle")}
          </SecondaryButton>
        </Card>

        <Card>
          <SwitchRow
            body={t("friends.privacy.nameBody")}
            label={t("friends.privacy.name")}
            onChange={(value) => toggle("name", value)}
            value={discoverable.name}
          />
          <SwitchRow
            body={t("friends.privacy.nicknameBody")}
            label={t("friends.privacy.nickname")}
            onChange={(value) => toggle("nickname", value)}
            value={discoverable.nickname}
          />
          <SwitchRow
            body={t("friends.privacy.emailBody")}
            label={t("friends.privacy.email")}
            onChange={(value) => toggle("email", value)}
            value={discoverable.email}
          />
        </Card>

        <Card>
          <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("friends.privacy.messages")}</Text>
          <SecondaryButton
            onPress={() => choosePolicy("community")}
            style={messagePolicy === "community" ? { borderColor: colors.ink, borderWidth: 2 } : undefined}
          >
            {t("friends.privacy.messages.community")}
          </SecondaryButton>
          <SecondaryButton
            onPress={() => choosePolicy("friends")}
            style={messagePolicy === "friends" ? { borderColor: colors.ink, borderWidth: 2 } : undefined}
          >
            {t("friends.privacy.messages.friends")}
          </SecondaryButton>
        </Card>

        <Card>
          <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("friends.privacy.safety")}</Text>
          <BodyText muted>{t("friends.privacy.safetyBody")}</BodyText>
        </Card>

        {message ? <Text style={[typography.body, { color: colors.moss }]}>{t(message)}</Text> : null}
        {error ? <Text accessibilityRole="alert" style={[typography.body, { color: colors.danger }]}>{t(error)}</Text> : null}
      </AppScreen>
    </View>
  );
}

function SwitchRow({
  body,
  label,
  onChange,
  value,
}: {
  body: string;
  label: string;
  onChange: (value: boolean) => void;
  value: boolean;
}) {
  return (
    <View style={{ alignItems: "center", flexDirection: "row", gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[typography.cardTitle, { color: colors.ink, fontSize: 14 }]}>{label}</Text>
        <Text style={[typography.caption, { color: colors.muted }]}>{body}</Text>
      </View>
      <Switch accessibilityLabel={label} onValueChange={onChange} value={value} />
    </View>
  );
}
