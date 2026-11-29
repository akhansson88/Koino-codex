import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { useCreatorRole } from "@/state/creator";
import { useAppTranslation } from "@/ui/app-language";
import { Card } from "@/ui/app-components";
import { colors, radius, shadcn, typography } from "@/ui/theme";

export function CreatorCard({ userId }: { userId: string | undefined }) {
  const { t } = useAppTranslation();
  const role = useCreatorRole(userId);
  if (role !== "creator") return null;

  return (
    <Pressable
      accessibilityHint={t("creator.menu.subtitle")}
      accessibilityLabel={t("creator.menu.title")}
      accessibilityRole="button"
      onPress={() => router.push("/creator" as never)}
      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
    >
      <Card style={{ alignItems: "center", flexDirection: "row", gap: 12, padding: 16 }}>
        <View
          style={{
            alignItems: "center",
            backgroundColor: shadcn.brandSoft,
            borderRadius: radius.lg,
            height: 44,
            justifyContent: "center",
            width: 44,
          }}
        >
          <Feather name="shield" size={20} color={shadcn.brand} />
        </View>
        <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
          <Text style={[typography.cardTitle, { color: colors.ink }]}>{t("creator.menu.title")}</Text>
          <Text style={[typography.caption, { color: colors.muted }]}>{t("creator.menu.subtitle")}</Text>
        </View>
        <Feather name="chevron-right" size={18} color={colors.muted} />
      </Card>
    </Pressable>
  );
}
