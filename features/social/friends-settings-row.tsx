import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { onValue, ref as rawRef } from "firebase/database";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { useKoinoFields } from "@/state/koino-store";
import { database } from "@/state/store/firebase";
import { useAppTranslation } from "@/ui/app-language";
import { colors, radius, shadcn, typography } from "@/ui/theme";

export function FriendsSettingsRow() {
  const { t } = useAppTranslation();
  const { currentUserId } = useKoinoFields(["currentUserId"]);
  const [nickname, setNickname] = useState("");

  useEffect(() => {
    if (!currentUserId) return;
    const unsubscribe = onValue(rawRef(database, `encryptedData/profiles/${currentUserId}/nickname`), (snapshot) => {
      setNickname(typeof snapshot.val() === "string" ? snapshot.val() : "");
    });
    return unsubscribe;
  }, [currentUserId]);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/friends-settings" as never)}
      style={({ pressed }) => ({
        alignItems: "center",
        backgroundColor: shadcn.card,
        borderColor: shadcn.border,
        borderRadius: radius.xl,
        borderWidth: 1,
        flexDirection: "row",
        gap: 12,
        minHeight: 64,
        opacity: pressed ? 0.8 : 1,
        paddingHorizontal: 16,
        paddingVertical: 12,
      })}
    >
      <View style={{ alignItems: "center", backgroundColor: shadcn.secondary, borderRadius: 999, height: 38, justifyContent: "center", width: 38 }}>
        <Feather name="users" size={17} color={colors.ink} />
      </View>
      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
        <Text style={[typography.cardTitle, { color: colors.ink, fontSize: 14 }]}>{t("friends.privacy.title")}</Text>
        <Text numberOfLines={1} style={[typography.caption, { color: colors.muted }]}>
          {nickname ? `@${nickname}` : t("signup.nicknameHint")}
        </Text>
      </View>
      <Feather name="chevron-right" size={17} color={colors.muted} />
    </Pressable>
  );
}
