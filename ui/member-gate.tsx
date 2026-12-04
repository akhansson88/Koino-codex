import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import type { PropsWithChildren } from "react";
import { Text, View } from "react-native";

import { useKoinoFields } from "@/state/koino-store";
import { AppScreen, BodyText, Card, PrimaryButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, radius, shadcn, typography } from "@/ui/theme";

/**
 * Community, prayers and messages belong to members. Everything private
 * (Bible, notes, bookmarks, fasting, plans) stays outside this gate.
 */
export function MemberGate({ titleKey, children }: PropsWithChildren<{ titleKey: TranslationKey }>) {
  const { isSignedIn } = useKoinoFields(["isSignedIn"]);
  const { t } = useAppTranslation();

  if (isSignedIn) return <>{children}</>;

  return (
    <AppScreen>
      <Text accessibilityRole="header" style={typography.screenTitle}>{t(titleKey)}</Text>
      <Card style={{ alignItems: "flex-start", gap: 14 }}>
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
          <Feather name="users" size={20} color={shadcn.brand} />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={[typography.heading, { color: colors.ink }]}>{t("guest.title")}</Text>
          <BodyText muted>{t("guest.body")}</BodyText>
        </View>
        <PrimaryButton onPress={() => router.push("/welcome" as never)}>{t("guest.action")}</PrimaryButton>
        <SecondaryButton onPress={() => router.replace("/(tabs)/bible" as never)}>{t("guest.readBible")}</SecondaryButton>
      </Card>
    </AppScreen>
  );
}
