import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";

import { PrimaryButton, SecondaryButton } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import {
  createGivingCheckout, GivingApiError, givingConfigured, isGivingAttemptId, openGivingBrowser, type GivingVerification, verifyGivingAttempt,
} from "../client";
import { GivingCard, GivingCopy, GivingHeading, GivingNotice, GivingScreen, givingAmount, givingErrorKey, openGivingPayment } from "./components";
import { useGivingFlow } from "./flow-context";

type ReturnResult = "success" | "cancel" | undefined;
const pollDelayMs = 2500;
const maxVerificationChecks = 4;

export function GivingPaymentScreen() {
  const { t } = useAppTranslation();
  const params = useLocalSearchParams<{ attemptId?: string; return?: string }>();
  const attemptId = params.attemptId;
  const result = params.return;

  if (!isGivingAttemptId(attemptId) || (result !== undefined && result !== "cancel" && result !== "success")) {
    return (
      <GivingScreen title={t("giving.payment.title")}>
        <GivingNotice danger>{t("giving.payment.invalidLink")}</GivingNotice>
        <PrimaryButton onPress={() => router.replace("/giving")}>{t("giving.intro.title")}</PrimaryButton>
      </GivingScreen>
    );
  }

  return <PaymentExperience key={attemptId} attemptId={attemptId} result={result} />;
}

function PaymentExperience({ attemptId, result }: { attemptId: string; result: ReturnResult }) {
  const { language, t } = useAppTranslation();
  const { forgetAttempt, isCurrentUser, localAttempt, recordVerification, refreshStatus, status, token } = useGivingFlow();
  const [verification, setVerification] = useState<GivingVerification | null>(null);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<ReturnType<typeof givingErrorKey> | null>(null);
  const [cancellationPending, setCancellationPending] = useState(false);
  const checkActive = useRef(false);
  const checkoutActive = useRef(false);
  const focused = useRef(false);
  const knownAttempt = status?.pendingAttempt?.attemptId === attemptId ? status.pendingAttempt :
    localAttempt?.attemptId === attemptId ? localAttempt : null;
  const otherAttempt = status?.pendingAttempt && status.pendingAttempt.attemptId !== attemptId ? status.pendingAttempt : null;
  const gift = verification ?? knownAttempt;
  const terminal = Boolean(verification && verification.state !== "pending");

  const checkPayment = useCallback(async (cancel = false, abandonLocal = false) => {
    if (checkActive.current || !givingConfigured() || !isCurrentUser()) return false;
    checkActive.current = true;
    setChecking(true);
    setError(null);
    try {
      const verified = await verifyGivingAttempt(await token(), attemptId, cancel);
      if (!isCurrentUser() || !focused.current) return false;
      if (cancel || verified.state !== "pending") setCancellationPending(cancel && verified.state === "pending");
      setVerification(verified);
      await recordVerification(verified);
      if (verified.state === "paid" && isCurrentUser() && focused.current) router.replace("/giving/thanks");
      return verified.state === "pending";
    } catch (cause) {
      if (!isCurrentUser() || !focused.current) return false;
      if (cause instanceof GivingApiError && cause.code === "not_found") {
        if (cancel && abandonLocal) {
          try {
            await forgetAttempt(attemptId);
            if (isCurrentUser() && focused.current) router.replace("/giving/amount");
          } catch {
            if (isCurrentUser() && focused.current) setError("giving.paymentError");
          }
        } else if (result || cancel) {
          setError("giving.paymentError");
        }
      } else {
        setError(givingErrorKey(cause));
      }
      return false;
    } finally {
      checkActive.current = false;
      if (isCurrentUser()) setChecking(false);
    }
  }, [attemptId, forgetAttempt, isCurrentUser, recordVerification, result, token]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;

    async function poll(index: number, currentGeneration: number) {
      const pending = await checkPayment();
      if (focused.current && generation === currentGeneration && pending && index < maxVerificationChecks) {
        timer = setTimeout(() => { void poll(index + 1, currentGeneration); }, pollDelayMs);
      }
    }

    function verifyOnResume() {
      clearTimeout(timer);
      void poll(1, ++generation);
    }

    if (AppState.currentState !== "background") verifyOnResume();
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") verifyOnResume();
      else if (next === "background") {
        generation += 1;
        clearTimeout(timer);
      }
    });

    return () => {
      focused.current = false;
      generation += 1;
      clearTimeout(timer);
      appState.remove();
    };
  }, [checkPayment]));

  async function openCheckout() {
    if (!knownAttempt || checkoutActive.current || checkActive.current || terminal || !givingConfigured()) return;
    checkoutActive.current = true;
    setOpening(true);
    setError(null);
    try {
      const checkout = await createGivingCheckout(await token(), knownAttempt);
      if (!isCurrentUser() || !focused.current) return;
      if (checkout.checkoutUrl) await openGivingBrowser(checkout.checkoutUrl);
      else await checkPayment();
    } catch (cause) {
      if (!isCurrentUser() || !focused.current) return;
      if (cause instanceof GivingApiError && (cause.code === "monthly_exists" || cause.code === "attempt_in_progress")) {
        await forgetAttempt(attemptId).catch(() => undefined);
        void refreshStatus(true);
      }
      if (isCurrentUser() && focused.current) setError(givingErrorKey(cause));
    } finally {
      checkoutActive.current = false;
      if (isCurrentUser()) setOpening(false);
    }
  }

  return (
    <GivingScreen title={t("giving.payment.title")}>
      <GivingCard>
        {gift ? (
          <>
            <GivingHeading>{givingAmount(language, gift.amountSek)}</GivingHeading>
            <GivingCopy>{t(gift.frequency === "monthly" ? "giving.monthly" : "giving.oneTime")}</GivingCopy>
          </>
        ) : null}
        <GivingCopy muted>{t("giving.payment.checkoutCopy")}</GivingCopy>
      </GivingCard>
      {!givingConfigured() ? <GivingNotice>{t("giving.unavailable")}</GivingNotice> : null}
      {result === "cancel" && !terminal && !cancellationPending ? <GivingNotice>{t("giving.payment.returned")}</GivingNotice> : null}
      {cancellationPending ? <GivingNotice>{t("giving.payment.cancellationPending")}</GivingNotice> : null}
      {verification?.state === "pending" || (result === "success" && !verification && !error) ? (
        <GivingNotice>{t("giving.payment.pending")}</GivingNotice>
      ) : null}
      {verification?.state === "canceled" ? <GivingNotice>{t("giving.payment.canceled")}</GivingNotice> : null}
      {verification?.state === "failed" ? <GivingNotice danger>{t("giving.payment.failed")}</GivingNotice> : null}
      {verification?.state === "refunded" ? <GivingNotice>{t("giving.payment.refunded")}</GivingNotice> : null}
      {error ? <GivingNotice danger>{t(error)}</GivingNotice> : null}
      {otherAttempt ? (
        <PrimaryButton onPress={() => openGivingPayment(otherAttempt.attemptId)}>{t("giving.resumePayment")}</PrimaryButton>
      ) : null}
      {!terminal && knownAttempt && !otherAttempt ? (
        <PrimaryButton disabled={!givingConfigured() || checking} icon="external-link" loading={opening} onPress={() => void openCheckout()}>
          {t("giving.payment.openStripe")}
        </PrimaryButton>
      ) : null}
      {!terminal ? (
        <SecondaryButton disabled={!givingConfigured() || checking || opening} icon="refresh-cw" onPress={() => void checkPayment()}>
          {t(checking ? "giving.payment.checking" : "giving.payment.check")}
        </SecondaryButton>
      ) : null}
      {!terminal && !otherAttempt && gift ? (
        <SecondaryButton
          disabled={!givingConfigured() || checking || opening}
          onPress={() => void checkPayment(true, localAttempt?.attemptId === attemptId)}
        >
          {t("giving.payment.cancelAttempt")}
        </SecondaryButton>
      ) : null}
      {terminal && verification?.state !== "paid" ? (
        <PrimaryButton onPress={() => router.replace("/giving/amount")}>{t("giving.payment.backToGift")}</PrimaryButton>
      ) : null}
      {error === "giving.monthlyExists" ? (
        <SecondaryButton onPress={() => router.replace("/giving/history")}>{t("giving.history.title")}</SecondaryButton>
      ) : null}
    </GivingScreen>
  );
}
