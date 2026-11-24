import { Feather } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import type { PropsWithChildren } from "react";
import { useCallback } from "react";
import { ActivityIndicator, AppState, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { donationColors } from "@/features/donation/colors";
import { AppScreen, Card, IconButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import type { AppLanguage } from "@/ui/localization";
import { radius, shadcn, typography } from "@/ui/theme";
import { GivingApiError, givingConfigured } from "../client";
import { useGivingFlow } from "./flow-context";

const mutedNavy = "#273247";

export function GivingScreen({ children, intro = false, title }: PropsWithChildren<{ intro?: boolean; title: string }>) {
  const { t } = useAppTranslation();
  return (
    <AppScreen solidBackgroundColor={donationColors.warmCanvas}>
      <View style={styles.content}>
        <View style={styles.header}>
          <IconButton
            accessibilityLabel={t("shared.app.goBack")}
            icon="arrow-left"
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace(intro ? "/me" : "/giving");
            }}
          />
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        </View>
        <GivingNotice>{t("giving.sandbox")}</GivingNotice>
        {children}
      </View>
    </AppScreen>
  );
}

export function GivingCard({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return <Card style={[styles.card, style]}>{children}</Card>;
}

export function GivingCopy({ children, muted = false }: PropsWithChildren<{ muted?: boolean }>) {
  return <Text style={[styles.copy, muted && styles.muted]}>{children}</Text>;
}

export function GivingHeading({ children }: PropsWithChildren) {
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
}

export function GivingNotice({ children, danger = false }: PropsWithChildren<{ danger?: boolean }>) {
  return (
    <View style={[styles.notice, danger && styles.noticeDanger]}>
      <Feather accessible={false} color={danger ? shadcn.destructive : mutedNavy} name={danger ? "alert-circle" : "info"} size={18} />
      <Text accessibilityLiveRegion="polite" style={[styles.noticeText, danger && styles.dangerText]}>{children}</Text>
    </View>
  );
}

export function GivingStatusFeedback() {
  const { t } = useAppTranslation();
  const { refreshStatus, status, statusError, statusLoading } = useGivingFlow();
  if (!givingConfigured()) return <GivingNotice>{t("giving.unavailable")}</GivingNotice>;
  if (statusError) return (
    <View style={styles.feedback}>
      <GivingNotice danger>{t("giving.statusError")}</GivingNotice>
      <SecondaryButton onPress={() => void refreshStatus()}>{t("giving.retry")}</SecondaryButton>
    </View>
  );
  if (!status && statusLoading) return (
    <View style={styles.loading}>
      <ActivityIndicator color={mutedNavy} />
      <GivingCopy>{t("giving.loading")}</GivingCopy>
    </View>
  );
  return null;
}

export function useGivingStatusOnFocus() {
  const { refreshStatus } = useGivingFlow();
  useFocusEffect(useCallback(() => {
    void refreshStatus();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshStatus();
    });
    return () => appState.remove();
  }, [refreshStatus]));
}

export function givingAmount(language: AppLanguage, amount: number) {
  return new Intl.NumberFormat(language === "sv" ? "sv-SE" : "en-GB", {
    style: "currency", currency: "SEK",
    maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

export function givingDate(language: AppLanguage, value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat(language === "sv" ? "sv-SE" : "en-GB", { dateStyle: "medium" }).format(date);
}

export function givingErrorKey(error: unknown) {
  const code = error instanceof GivingApiError ? error.code : undefined;
  if (code === "monthly_exists") return "giving.monthlyExists" as const;
  if (code === "attempt_in_progress") return "giving.attemptInProgress" as const;
  if (code === "unconfigured") return "giving.unavailable" as const;
  if (code === "unauthorized") return "giving.authError" as const;
  return "giving.paymentError" as const;
}

export function openGivingPayment(attemptId: string) {
  router.push({ pathname: "/giving/payment", params: { attemptId } });
}

const styles = StyleSheet.create({
  content: { alignSelf: "center", gap: 16, maxWidth: 540, width: "100%" },
  header: { alignItems: "center", flexDirection: "row", gap: 12 },
  title: { ...typography.screenTitle, color: donationColors.deepNavy, flex: 1 },
  heading: { ...typography.heading, color: donationColors.deepNavy },
  copy: { ...typography.body, color: donationColors.deepNavy, flexShrink: 1 },
  muted: { color: donationColors.stone },
  card: { backgroundColor: donationColors.surfaceWhite, borderColor: donationColors.softBorder },
  notice: { alignItems: "flex-start", backgroundColor: donationColors.lavenderTint, borderRadius: radius.md, flexDirection: "row", gap: 8, padding: 12 },
  noticeDanger: { backgroundColor: donationColors.surfaceWhite, borderColor: shadcn.destructive, borderWidth: 1 },
  noticeText: { ...typography.body, color: donationColors.deepNavy, flex: 1 },
  dangerText: { color: shadcn.destructive },
  loading: { alignItems: "center", flexDirection: "row", gap: 10 },
  feedback: { gap: 10 },
});
