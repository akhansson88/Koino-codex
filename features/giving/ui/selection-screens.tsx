import { Redirect, router } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { donationColors } from "@/features/donation/colors";
import { DonationEntryIllustration } from "@/features/donation/illustrations";
import { PrimaryButton, SecondaryButton, TextInputField } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { radius, typography } from "@/ui/theme";
import { givingConfigured } from "../client";
import { GivingCard, GivingCopy, GivingHeading, GivingNotice, GivingScreen, GivingStatusFeedback, givingAmount, openGivingPayment, useGivingStatusOnFocus } from "./components";
import { draftAmount, suggestedAmounts, useGivingFlow } from "./flow-context";

export function GivingIntroScreen() {
  const { t } = useAppTranslation();
  const { localAttempt, status } = useGivingFlow();
  const pending = status?.pendingAttempt ?? localAttempt;
  useGivingStatusOnFocus();

  return (
    <GivingScreen intro title={t("giving.intro.title")}>
      <GivingCard style={styles.hero}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.illustration}>
          <DonationEntryIllustration />
        </View>
        <GivingHeading>{t("giving.intro.heading")}</GivingHeading>
        <GivingCopy>{t("giving.intro.purpose")}</GivingCopy>
        <GivingCopy muted>{t("giving.intro.voluntary")}</GivingCopy>
      </GivingCard>
      {pending && givingConfigured() ? (
        <PrimaryButton icon="arrow-right" onPress={() => openGivingPayment(pending.attemptId)}>{t("giving.resumePayment")}</PrimaryButton>
      ) : (
        <PrimaryButton icon="heart" onPress={() => router.push("/giving/amount")}>{t("giving.intro.choose")}</PrimaryButton>
      )}
      <SecondaryButton icon="clock" onPress={() => router.push("/giving/history")}>{t("giving.history.title")}</SecondaryButton>
    </GivingScreen>
  );
}

function GivingChoice({ disabled = false, label, onPress, selected }: { disabled?: boolean; label: string; onPress: () => void; selected: boolean }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, selected && styles.choiceSelected, (pressed || disabled) && styles.choiceDimmed]}
    >
      <Text style={styles.choiceLabel}>{label}</Text>
    </Pressable>
  );
}

export function GivingAmountScreen() {
  const { language, t } = useAppTranslation();
  const { draft, setDraft, status } = useGivingFlow();
  const amount = draftAmount(draft);
  const monthlyBlocked = Boolean(status && !status.canStartMonthly);
  const showInvalid = draft.selection === "custom" && draft.customAmount.trim() !== "" && amount === null;
  useGivingStatusOnFocus();

  return (
    <GivingScreen title={t("giving.amount.title")}>
      <GivingCard>
        <GivingHeading>{t("giving.frequency")}</GivingHeading>
        <View accessibilityRole="radiogroup" style={styles.options}>
          <GivingChoice label={t("giving.oneTime")} selected={draft.frequency === "one_time"} onPress={() => setDraft({ ...draft, frequency: "one_time" })} />
          <GivingChoice
            disabled={monthlyBlocked}
            label={t("giving.monthly")}
            selected={draft.frequency === "monthly"}
            onPress={() => setDraft({ ...draft, frequency: "monthly" })}
          />
        </View>
        {draft.frequency === "monthly" ? <GivingCopy muted>{t("giving.monthlyTerms")}</GivingCopy> : null}
        {monthlyBlocked ? (
          <GivingNotice>{t(status?.pendingAttempt ? "giving.attemptInProgress" : "giving.monthlyExists")}</GivingNotice>
        ) : null}
      </GivingCard>
      <GivingCard>
        <GivingHeading>{t("giving.amount.label")}</GivingHeading>
        <View accessibilityRole="radiogroup" style={styles.options}>
          {suggestedAmounts.map((value) => (
            <GivingChoice
              key={value}
              label={givingAmount(language, value)}
              selected={draft.selection === value}
              onPress={() => setDraft({ ...draft, selection: value })}
            />
          ))}
          <GivingChoice label={t("giving.amount.custom")} selected={draft.selection === "custom"} onPress={() => setDraft({ ...draft, selection: "custom" })} />
        </View>
        {draft.selection === "custom" ? (
          <TextInputField
            accessibilityLabel={t("giving.amount.customLabel")}
            keyboardType="number-pad"
            maxLength={10}
            onChangeText={(customAmount) => setDraft((current) => ({ ...current, customAmount }))}
            placeholder={t("giving.amount.customLabel")}
            style={styles.input}
            value={draft.customAmount}
          />
        ) : null}
        {showInvalid ? <GivingNotice danger>{t("giving.amount.invalid")}</GivingNotice> : null}
      </GivingCard>
      <PrimaryButton
        disabled={amount === null || (draft.frequency === "monthly" && monthlyBlocked)}
        icon="arrow-right"
        onPress={() => router.push("/giving/confirm")}
      >
        {t("giving.amount.review")}
      </PrimaryButton>
    </GivingScreen>
  );
}

export function GivingConfirmScreen() {
  const { language, t } = useAppTranslation();
  const { draft, isCurrentUser, localAttempt, prepareAttempt, refreshStoredAttempt, status, statusError, storageError, storageReady } = useGivingFlow();
  const action = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState(false);
  const amount = draftAmount(draft);
  const pending = status?.pendingAttempt ?? localAttempt;
  const canProceed = givingConfigured() && status && !statusError && storageReady && !storageError;
  useGivingStatusOnFocus();

  async function advance(amountSek: number) {
    if (action.current || !canProceed) return;
    action.current = true;
    setPreparing(true);
    setPrepareError(false);
    try {
      const attempt = await prepareAttempt(amountSek, draft.frequency);
      if (isCurrentUser()) openGivingPayment(attempt.attemptId);
    } catch {
      if (isCurrentUser()) setPrepareError(true);
    } finally {
      action.current = false;
      if (isCurrentUser()) setPreparing(false);
    }
  }

  if (amount === null) return <Redirect href="/giving/amount" />;
  return (
    <GivingScreen title={t("giving.confirm.title")}>
      <GivingCard>
        <GivingHeading>{givingAmount(language, amount)}</GivingHeading>
        <GivingCopy>{t(draft.frequency === "monthly" ? "giving.monthly" : "giving.oneTime")}</GivingCopy>
        {status?.recipientName ? <GivingCopy>{t("giving.confirm.recipient", { name: status.recipientName })}</GivingCopy> : null}
        <GivingCopy muted>{t("giving.confirm.purpose")}</GivingCopy>
        <GivingCopy>{t(draft.frequency === "monthly" ? "giving.monthlyTerms" : "giving.oneTimeTerms")}</GivingCopy>
      </GivingCard>
      <GivingStatusFeedback />
      {storageError ? (
        <>
          <GivingNotice danger>{t("giving.storageError")}</GivingNotice>
          <SecondaryButton onPress={() => void refreshStoredAttempt()}>{t("giving.retry")}</SecondaryButton>
        </>
      ) : null}
      {prepareError ? <GivingNotice danger>{t("giving.storageError")}</GivingNotice> : null}
      {pending && givingConfigured() ? (
        <PrimaryButton icon="arrow-right" onPress={() => openGivingPayment(pending.attemptId)}>{t("giving.resumePayment")}</PrimaryButton>
      ) : (
        <PrimaryButton
          disabled={!canProceed || (draft.frequency === "monthly" && !status?.canStartMonthly)}
          icon="arrow-right"
          loading={preparing}
          onPress={() => void advance(amount)}
        >
          {t("giving.confirm.continue")}
        </PrimaryButton>
      )}
      <SecondaryButton icon="edit-2" onPress={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/giving/amount");
      }}>{t("giving.confirm.edit")}</SecondaryButton>
    </GivingScreen>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 20 },
  illustration: { alignSelf: "center" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { alignItems: "center", backgroundColor: donationColors.surfaceWhite, borderColor: donationColors.softBorder, borderRadius: radius.lg, borderWidth: 1, justifyContent: "center", minHeight: 48, paddingHorizontal: 16, paddingVertical: 10 },
  choiceSelected: { backgroundColor: donationColors.warmTintStrong, borderColor: donationColors.deepNavy },
  choiceDimmed: { opacity: 0.6 },
  choiceLabel: { ...typography.button, color: donationColors.deepNavy, flexShrink: 1, textAlign: "center" },
  input: { color: donationColors.deepNavy },
});
