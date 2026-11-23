import { Redirect, router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { DonationThankYouHero } from "@/features/donation/illustrations";
import { Card, PrimaryButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { Separator } from "@/ui/shadcn";
import { getGivingPortal, givingConfigured, type GivingStatus, openGivingBrowser } from "../client";
import { GivingCopy, GivingHeading, GivingNotice, GivingScreen, GivingStatusFeedback, givingAmount, givingDate, givingErrorKey, openGivingPayment, useGivingStatusOnFocus } from "./components";
import { useGivingFlow } from "./flow-context";

export function GivingThanksScreen() {
  const { language, t } = useAppTranslation();
  const { receipt } = useGivingFlow();

  if (receipt?.state !== "paid") return <Redirect href="/giving/history" />;

  return (
    <GivingScreen title={t("giving.thanks.title")}>
      <Card>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <DonationThankYouHero />
        </View>
        <GivingHeading>{t("giving.thanks.heading")}</GivingHeading>
        <GivingCopy>{t("giving.thanks.confirmed", { amount: givingAmount(language, receipt.amountSek) })}</GivingCopy>
      </Card>
      <PrimaryButton icon="clock" onPress={() => router.replace("/giving/history")}>{t("giving.history.title")}</PrimaryButton>
      <SecondaryButton onPress={() => router.replace("/me")}>{t("giving.done")}</SecondaryButton>
    </GivingScreen>
  );
}

function MonthlyStatus({ subscription }: { subscription: NonNullable<GivingStatus["subscription"]> }) {
  const { language, t } = useAppTranslation();
  const nextPayment = givingDate(language, subscription.nextPaymentAt);
  const cancellation = givingDate(language, subscription.cancelAt);
  const scheduledCancellation = subscription.status === "active" && cancellation;

  return (
    <Card>
      <GivingHeading>{t("giving.history.monthlyTitle")}</GivingHeading>
      <GivingCopy>{t("giving.history.perMonth", { amount: givingAmount(language, subscription.amountSek) })}</GivingCopy>
      <GivingNotice danger={subscription.status === "failed"}>{t(`giving.history.subscription.${subscription.status}`)}</GivingNotice>
      {scheduledCancellation ? <GivingCopy>{t("giving.history.cancelAt", { date: cancellation })}</GivingCopy> : null}
      {subscription.status === "active" && !scheduledCancellation && nextPayment ? (
        <GivingCopy>{t("giving.history.nextPayment", { date: nextPayment })}</GivingCopy>
      ) : null}
    </Card>
  );
}

function GiftsList({ history }: { history: GivingStatus["history"] }) {
  const { language, t } = useAppTranslation();
  return (
    <Card>
      <GivingHeading>{t("giving.history.payments")}</GivingHeading>
      {history.length === 0 ? <GivingCopy muted>{t("giving.history.empty")}</GivingCopy> : null}
      {history.map((item, index) => {
        const date = givingDate(language, item.date);
        return (
          <View key={item.id} style={styles.historyRow}>
            {index > 0 ? <Separator /> : null}
            <GivingCopy>{givingAmount(language, item.amountSek)}</GivingCopy>
            <GivingCopy muted>{t(item.frequency === "monthly" ? "giving.monthly" : "giving.oneTime")}</GivingCopy>
            <GivingCopy muted>
              {item.refundedAmountSek && item.refundedAmountSek < item.amountSek
                ? t("giving.history.payment.partialRefund", { amount: givingAmount(language, item.refundedAmountSek) })
                : t(`giving.history.payment.${item.status}`)}{date ? ` · ${date}` : ""}
            </GivingCopy>
          </View>
        );
      })}
    </Card>
  );
}

export function GivingHistoryScreen() {
  const { t } = useAppTranslation();
  const { isCurrentUser, localAttempt, status, statusError, token } = useGivingFlow();
  const [portalError, setPortalError] = useState<ReturnType<typeof givingErrorKey> | null>(null);
  const [opening, setOpening] = useState(false);
  const portalActive = useRef(false);
  const pending = status?.pendingAttempt ?? localAttempt;
  useGivingStatusOnFocus();

  async function openPortal() {
    if (portalActive.current || !givingConfigured() || !status?.hasBillingPortal || statusError) return;
    portalActive.current = true;
    setOpening(true);
    setPortalError(null);
    try {
      const portal = await getGivingPortal(await token());
      if (isCurrentUser()) await openGivingBrowser(portal);
    } catch (cause) {
      if (isCurrentUser()) setPortalError(givingErrorKey(cause));
    } finally {
      portalActive.current = false;
      if (isCurrentUser()) setOpening(false);
    }
  }

  return (
    <GivingScreen title={t("giving.history.title")}>
      <GivingStatusFeedback />
      {status?.subscription ? <MonthlyStatus subscription={status.subscription} /> : null}
      {status ? <GiftsList history={status.history} /> : null}
      {pending && givingConfigured() ? (
        <PrimaryButton icon="arrow-right" onPress={() => openGivingPayment(pending.attemptId)}>{t("giving.resumePayment")}</PrimaryButton>
      ) : (
        <PrimaryButton icon="heart" onPress={() => router.push("/giving/amount")}>{t("giving.intro.choose")}</PrimaryButton>
      )}
      {status?.hasBillingPortal ? (
        <Card>
          <GivingHeading>{t("giving.history.billing")}</GivingHeading>
          <GivingCopy muted>{t("giving.history.billingCopy")}</GivingCopy>
          <SecondaryButton
            disabled={statusError || opening || !givingConfigured()}
            icon="external-link"
            onPress={() => void openPortal()}
          >
            {t(opening ? "giving.history.openingPortal" : "giving.history.openPortal")}
          </SecondaryButton>
          {portalError ? <GivingNotice danger>{t(portalError)}</GivingNotice> : null}
        </Card>
      ) : null}
    </GivingScreen>
  );
}

const styles = StyleSheet.create({ historyRow: { gap: 6 } });
