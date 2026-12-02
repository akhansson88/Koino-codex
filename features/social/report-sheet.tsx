import { useState } from "react";
import { Text, View } from "react-native";

import { social, socialErrorKey } from "@/state/social";
import { BottomSheet, PrimaryButton, SecondaryButton, TextInputField } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import type { TranslationKey } from "@/ui/localization";
import { colors, typography } from "@/ui/theme";

export type ReportTarget = {
  targetUserId: string;
  threadId?: string;
  messageId?: string;
  targetType: "dm_message" | "profile";
};

/**
 * Reporting is opt-in and copies only the reported message. The rest of the
 * conversation stays private, and the copy says so before sending.
 */
export function ReportSheet({
  target,
  visible,
  onClose,
}: {
  target?: ReportTarget;
  visible: boolean;
  onClose: (sent?: boolean) => void;
}) {
  const { t } = useAppTranslation();
  const [reason, setReason] = useState<"harassment" | "spam" | "abuse" | "other">("harassment");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey>();

  async function submit() {
    if (!target || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await social.report({
        targetType: target.targetType,
        targetUserId: target.targetUserId,
        ...(target.threadId ? { threadId: target.threadId } : {}),
        ...(target.messageId ? { messageId: target.messageId } : {}),
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setNote("");
      onClose(true);
    } catch (problem) {
      setError(socialErrorKey(problem, "dm.report.sent"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet title={t("dm.report.title")} visible={visible} onClose={() => onClose()}>
      <Text style={[typography.body, { color: colors.muted }]}>{t("dm.report.body")}</Text>
      <Text style={[typography.sectionLabel, { color: colors.muted }]}>{t("dm.report.reason")}</Text>
      <View style={{ gap: 8 }}>
        {(["harassment", "spam", "abuse", "other"] as const).map((value) => (
          <SecondaryButton key={value} onPress={() => setReason(value)} style={reason === value ? { borderColor: colors.ink, borderWidth: 2 } : undefined}>
            {t(`dm.report.${value}` as TranslationKey)}
          </SecondaryButton>
        ))}
      </View>
      <TextInputField
        multiline
        onChangeText={setNote}
        placeholder={t("dm.report.note")}
        style={{ minHeight: 90, textAlignVertical: "top" }}
        value={note}
      />
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t(error)}</Text> : null}
      <PrimaryButton disabled={busy} icon="flag" onPress={() => void submit()}>{t("dm.report.submit")}</PrimaryButton>
    </BottomSheet>
  );
}
