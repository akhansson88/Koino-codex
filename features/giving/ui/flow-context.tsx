import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { auth } from "@/state/store/firebase";
import { clearGivingAttempt, loadGivingAttempt, newGivingAttempt, saveGivingAttempt } from "../attempt-store";
import { getGivingStatus, GivingApiError, givingConfigured, isGivingAmount, type GivingAttempt, type GivingStatus, type GivingVerification } from "../client";

export const suggestedAmounts = [25, 50, 100, 200] as const;

export type GiftDraft = {
  frequency: GivingAttempt["frequency"];
  selection: typeof suggestedAmounts[number] | "custom" | null;
  customAmount: string;
};

const initialDraft: GiftDraft = { frequency: "one_time", selection: null, customAmount: "" };

export function draftAmount(draft: GiftDraft): number | null {
  if (draft.selection === null) return null;
  if (draft.selection !== "custom") return draft.selection;
  const input = draft.customAmount.trim();
  if (!/^\d+$/.test(input)) return null;
  const amount = Number(input);
  return isGivingAmount(amount) ? amount : null;
}

function draftFromAttempt(attempt: GivingAttempt): GiftDraft {
  const preset = suggestedAmounts.find((amount) => amount === attempt.amountSek);
  return { frequency: attempt.frequency, selection: preset ?? "custom", customAmount: preset ? "" : String(attempt.amountSek) };
}

function useGivingFlowState(userId: string) {
  const [draft, setDraft] = useState<GiftDraft>(initialDraft);
  const [localAttempt, setLocalAttempt] = useState<GivingAttempt | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [status, setStatus] = useState<GivingStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [receipt, setReceipt] = useState<GivingVerification | null>(null);
  const mounted = useRef(true);
  const refreshingStatus = useRef<Promise<void> | null>(null);

  const isCurrentUser = useCallback(() => mounted.current && auth.currentUser?.uid === userId, [userId]);
  const token = useCallback(async () => {
    const user = auth.currentUser;
    if (!user || !isCurrentUser() || user.uid !== userId) throw new GivingApiError("unauthorized");
    const idToken = await user.getIdToken();
    if (!isCurrentUser() || auth.currentUser !== user) throw new GivingApiError("unauthorized");
    return idToken;
  }, [isCurrentUser, userId]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refreshStoredAttempt = useCallback(async () => {
    setStorageError(false);
    try {
      const stored = await loadGivingAttempt(userId);
      if (!isCurrentUser()) return;
      setLocalAttempt(stored);
      if (stored) setDraft((current) => current.selection === null ? draftFromAttempt(stored) : current);
    } catch {
      if (isCurrentUser()) setStorageError(true);
    } finally {
      if (isCurrentUser()) setStorageReady(true);
    }
  }, [isCurrentUser, userId]);

  useEffect(() => { void refreshStoredAttempt(); }, [refreshStoredAttempt]);

  const refreshStatus = useCallback((force = false) => {
    if (!givingConfigured() || !isCurrentUser()) return Promise.resolve();
    if (refreshingStatus.current && !force) return refreshingStatus.current;
    setStatusLoading(true);
    setStatusError(false);
    const work = token()
      .then(getGivingStatus)
      .then((next) => { if (isCurrentUser() && refreshingStatus.current === work) setStatus(next); })
      .catch(() => { if (isCurrentUser() && refreshingStatus.current === work) setStatusError(true); })
      .finally(() => {
        if (refreshingStatus.current !== work) return;
        refreshingStatus.current = null;
        if (isCurrentUser()) setStatusLoading(false);
      });
    refreshingStatus.current = work;
    return work;
  }, [isCurrentUser, token]);

  const prepareAttempt = useCallback(async (amountSek: number, frequency: GiftDraft["frequency"]) => {
    // Read storage again before creating an ID so a previous ambiguous request is resumed.
    const stored = await loadGivingAttempt(userId);
    let attempt = status?.pendingAttempt ?? stored;
    if (!attempt) {
      attempt = newGivingAttempt(amountSek, frequency);
      await saveGivingAttempt(userId, attempt);
    }
    if (isCurrentUser()) {
      setLocalAttempt(attempt);
      setReceipt(null);
    }
    return attempt;
  }, [isCurrentUser, status?.pendingAttempt, userId]);

  const forgetAttempt = useCallback(async (attemptId: string) => {
    await clearGivingAttempt(userId, attemptId);
    if (isCurrentUser()) setLocalAttempt((current) => current?.attemptId === attemptId ? null : current);
  }, [isCurrentUser, userId]);

  const recordVerification = useCallback(async (verification: GivingVerification) => {
    if (!isCurrentUser()) return;
    setDraft((current) => current.selection === null ? draftFromAttempt(verification) : current);
    if (verification.state === "pending") return;
    if (verification.state === "paid") setReceipt(verification);
    setStatus((current) => current?.pendingAttempt?.attemptId === verification.attemptId ? { ...current, pendingAttempt: null } : current);
    await forgetAttempt(verification.attemptId).catch(() => { if (isCurrentUser()) setStorageError(true); });
    void refreshStatus(true);
  }, [forgetAttempt, isCurrentUser, refreshStatus]);

  return useMemo(() => ({
    draft, setDraft, localAttempt, status, statusError, statusLoading, storageError, storageReady, receipt,
    isCurrentUser, token, prepareAttempt, forgetAttempt, recordVerification, refreshStatus, refreshStoredAttempt,
  }), [draft, forgetAttempt, isCurrentUser, localAttempt, prepareAttempt, receipt, recordVerification, refreshStatus, refreshStoredAttempt,
    status, statusError, statusLoading, storageError, storageReady, token]);
}

const GivingFlowContext = createContext<ReturnType<typeof useGivingFlowState> | null>(null);

export function GivingFlowProvider({ children, userId }: PropsWithChildren<{ userId: string }>) {
  return <GivingFlowContext.Provider value={useGivingFlowState(userId)}>{children}</GivingFlowContext.Provider>;
}

export function useGivingFlow() {
  const value = useContext(GivingFlowContext);
  if (!value) throw new Error("Giving screens require a signed-in Giving flow");
  return value;
}
