import { Redirect, router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { donationColors } from "@/features/donation/colors";
import { DonationThankYouHero } from "@/features/donation/illustrations";
import { PrimaryButton, SecondaryButton, TextInputField } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { Separator } from "@/ui/shadcn";
import { newGivingAttempt } from "../attempt-store";
import {
  changeGivingMonthlyAmount, getGivingPortal, GivingApiError, givingConfigured, openGivingBrowser,
  type GivingMonthlyAmountChange, type GivingStatus, type GivingSubscription,
} from "../client";
import { GivingCard, GivingCopy, GivingHeading, GivingNotice, GivingScreen, GivingStatusFeedback, givingAmount, givingDate, givingErrorKey, openGivingPayment, useGivingStatusOnFocus } from "./components";
import { draftAmount, useGivingFlow } from "./flow-context";

export function GivingThanksScreen() {
  const { language, t } = useAppTranslation();
  const { receipt } = useGivingFlow();

  if (receipt?.state !== "paid") return <Redirect href="/giving/history" />;

  return (
    <GivingScreen title={t("giving.thanks.title")}>
      <GivingCard>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <DonationThankYouHero />
        </View>
        <GivingHeading>{t("giving.thanks.heading")}</GivingHeading>
        <GivingCopy>{t("giving.thanks.confirmed", { amount: givingAmount(language, receipt.amountSek) })}</GivingCopy>
      </GivingCard>
      <PrimaryButton icon="clock" onPress={() => router.replace("/giving/history")}>{t("giving.history.title")}</PrimaryButton>
      <SecondaryButton onPress={() => router.replace("/me")}>{t("giving.done")}</SecondaryButton>
    </GivingScreen>
  );
}

type AmountChangeForm =
  | { step: "entry"; input: string }
  | { step: "review"; request: GivingMonthlyAmountChange; previousAmount: number; renewalDate: string; submitted: boolean };

function MonthlyAmountEditor({ subscription }: { subscription: GivingSubscription }) {
  const { language, t } = useAppTranslation();
  const { statusError, statusLoading, isCurrentUser, refreshStatus, token } = useGivingFlow();
  const [form, setForm] = useState<AmountChangeForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<"retry" | "stale" | "unavailable" | "inProgress" | "unauthorized" | null>(null);
  const [savedAmount, setSavedAmount] = useState<number | null>(null);
  const submitting = useRef(false);
  const { amountChangeVersion, amountSek, nextPaymentAt } = subscription;
  const eligible = givingConfigured() && subscription.status === "active" &&
    subscription.cancelAt === null && Boolean(amountChangeVersion && nextPaymentAt);
  const entryAmount = form?.step === "entry" ? draftAmount({
    frequency: "monthly", selection: "custom", customAmount: form.input,
  }) : null;
  const readyToReview = eligible && !statusError && !statusLoading && entryAmount !== null && entryAmount !== amountSek;
  const staleReview = form?.step === "review" && !form.submitted &&
    (!eligible || form.request.expectedVersion !== amountChangeVersion);

  function startReview() {
    if (!readyToReview || entryAmount === null || !amountChangeVersion || !nextPaymentAt) return;
    setFeedback(null);
    setForm({
      step: "review",
      request: {
        requestId: newGivingAttempt(entryAmount, "monthly").attemptId,
        amountSek: entryAmount,
        expectedVersion: amountChangeVersion,
        confirmed: true,
      },
      previousAmount: amountSek,
      renewalDate: nextPaymentAt,
      submitted: false,
    });
  }

  async function submitChange() {
    if (submitting.current || form?.step !== "review" || staleReview || !isCurrentUser() ||
        (!form.submitted && (statusError || statusLoading))) return;
    submitting.current = true;
    setSaving(true);
    setFeedback(null);
    setForm({ ...form, submitted: true });
    try {
      const updated = await changeGivingMonthlyAmount(await token(), form.request);
      if (isCurrentUser()) {
        setSavedAmount(updated.amountSek);
        setForm(null);
        await refreshStatus(true);
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      const code = error instanceof GivingApiError ? error.code : undefined;
      const rejected = code === "amount_change_stale" ? "stale" :
        code === "amount_change_unavailable" ? "unavailable" :
        code === "amount_change_in_progress" ? "inProgress" : null;
      if (rejected) {
        setFeedback(rejected);
        setForm({ step: "entry", input: String(form.request.amountSek) });
        await refreshStatus(true);
      } else {
        setFeedback(code === "unauthorized" ? "unauthorized" : "retry");
      }
    } finally {
      submitting.current = false;
      if (isCurrentUser()) setSaving(false);
    }
  }

  function returnToEntry(input: string) {
    setFeedback(null);
    setSavedAmount(null);
    setForm({ step: "entry", input });
  }

  function closeEditor() {
    setFeedback(null);
    setForm(null);
  }

  if (!eligible && !form && savedAmount === null) return null;

  const notice = staleReview ? "stale" : feedback;
  return (
    <>
      {savedAmount !== null ? (
        <GivingNotice>{t("giving.history.changeAmount.saved", { amount: givingAmount(language, savedAmount) })}</GivingNotice>
      ) : null}
      {notice ? (
        <GivingNotice danger>
          {notice === "unauthorized" ? t("giving.authError") : t(`giving.history.changeAmount.${notice}`)}
        </GivingNotice>
      ) : null}
      {!form && eligible ? (
        <SecondaryButton disabled={saving || statusError || statusLoading} icon="edit-3" onPress={() => returnToEntry("")}>
          {t("giving.history.changeAmount.open")}
        </SecondaryButton>
      ) : null}
      {form?.step === "entry" ? (
        <>
          <GivingCopy>{t("giving.history.changeAmount.label")}</GivingCopy>
          <TextInputField
            accessibilityLabel={t("giving.history.changeAmount.label")}
            editable={!saving}
            keyboardType="number-pad"
            maxLength={10}
            style={styles.amountInput}
            value={form.input}
            onChangeText={input => setForm({ step: "entry", input })}
          />
          {form.input.trim() && entryAmount === null ? <GivingCopy muted>{t("giving.amount.invalid")}</GivingCopy> : null}
          {entryAmount === amountSek ? <GivingCopy muted>{t("giving.history.changeAmount.same")}</GivingCopy> : null}
          <PrimaryButton disabled={!readyToReview || saving} onPress={startReview}>
            {t("giving.history.changeAmount.review")}
          </PrimaryButton>
          <SecondaryButton disabled={saving} onPress={closeEditor}>{t("common.cancel")}</SecondaryButton>
        </>
      ) : null}
      {form?.step === "review" ? (
        <>
          <GivingCopy>{t("giving.history.changeAmount.summary", {
            oldAmount: givingAmount(language, form.previousAmount),
            newAmount: givingAmount(language, form.request.amountSek),
          })}</GivingCopy>
          <GivingCopy>{t("giving.history.changeAmount.billing", {
            date: givingDate(language, form.renewalDate) ?? form.renewalDate,
            amount: givingAmount(language, form.request.amountSek),
          })}</GivingCopy>
          <PrimaryButton
            disabled={staleReview || (!form.submitted && (statusError || statusLoading))}
            loading={saving}
            onPress={() => void submitChange()}
          >
            {saving ? t("giving.history.changeAmount.updating") : form.submitted ? t("giving.retry") : t("giving.history.changeAmount.confirm", {
              amount: givingAmount(language, form.request.amountSek),
            })}
          </PrimaryButton>
          {!form.submitted ? (
            <>
              <SecondaryButton onPress={() => returnToEntry(String(form.request.amountSek))}>
                {t("giving.history.changeAmount.edit")}
              </SecondaryButton>
              <SecondaryButton onPress={closeEditor}>{t("common.cancel")}</SecondaryButton>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function MonthlyStatus({ subscription }: { subscription: GivingSubscription }) {
  const { language, t } = useAppTranslation();
  const nextPayment = givingDate(language, subscription.nextPaymentAt);
  const cancellation = givingDate(language, subscription.cancelAt);
  const scheduledCancellation = subscription.status === "active" && cancellation;

  return (
    <GivingCard>
      <GivingHeading>{t("giving.history.monthlyTitle")}</GivingHeading>
      <GivingCopy>{t("giving.history.perMonth", { amount: givingAmount(language, subscription.amountSek) })}</GivingCopy>
      <GivingNotice danger={subscription.status === "failed"}>{t(`giving.history.subscription.${subscription.status}`)}</GivingNotice>
      {scheduledCancellation ? <GivingCopy>{t("giving.history.cancelAt", { date: cancellation })}</GivingCopy> : null}
      {subscription.status === "active" && !scheduledCancellation && nextPayment ? (
        <GivingCopy>{t("giving.history.nextPayment", { date: nextPayment })}</GivingCopy>
      ) : null}
      <MonthlyAmountEditor subscription={subscription} />
    </GivingCard>
  );
}

function GiftsList({ history }: { history: GivingStatus["history"] }) {
  const { language, t } = useAppTranslation();
  return (
    <GivingCard>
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
    </GivingCard>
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
        <GivingCard>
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
        </GivingCard>
      ) : null}
    </GivingScreen>
  );
}

const styles = StyleSheet.create({
  amountInput: { backgroundColor: donationColors.surfaceWhite, borderColor: donationColors.softBorder, color: donationColors.deepNavy },
  historyRow: { gap: 6 },
});
