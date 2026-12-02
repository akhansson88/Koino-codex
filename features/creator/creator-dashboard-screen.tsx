import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import {
  creatorErrorCode,
  deleteCreatorUser,
  downloadWaitlistCsv,
  loadCreatorDashboard,
  loadCreatorReports,
  resolveCreatorReport,
  setCreatorUserRole,
  type CreatorDashboard,
  type CreatorReport,
  type CreatorUser,
  type CreatorRole,
} from "@/state/creator";
import { useKoinoFields } from "@/state/koino-store";
import { useAppTranslation } from "@/ui/app-language";
import {
  AppHeader,
  AppScreen,
  BodyText,
  BottomSheet,
  Card,
  SecondaryButton,
  TextInputField,
} from "@/ui/app-components";
import { confirmAction } from "@/ui/confirm";
import { localeFor } from "@/ui/localization";
import { SheetMenuGroup, SheetMenuItem } from "@/ui/sheet-menu";
import { Separator } from "@/ui/shadcn";
import { colors, radius, shadcn, typography } from "@/ui/theme";

type ScreenState = "loading" | "ready" | "restricted" | "error";
type DownloadDevice = "ios" | "android";

function initials(user: CreatorUser): string {
  const source = user.displayName.trim() || user.email;
  return source
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card style={{ flexBasis: 142, flexGrow: 1, gap: 4, padding: 14 }}>
      <Text style={[typography.screenTitle, { color: colors.ink, fontSize: 26, lineHeight: 30 }]}>{value}</Text>
      <Text style={[typography.caption, { color: colors.muted }]}>{label}</Text>
    </Card>
  );
}

function RolePill({ role }: { role: CreatorRole }) {
  const { t } = useAppTranslation();
  const creator = role === "creator";
  return (
    <View
      style={{
        alignItems: "center",
        backgroundColor: creator ? shadcn.brandSoft : shadcn.secondary,
        borderColor: creator ? "transparent" : shadcn.border,
        borderRadius: 999,
        borderWidth: 1,
        flexDirection: "row",
        gap: 4,
        minHeight: 26,
        paddingHorizontal: 9,
      }}
    >
      {creator ? <Feather name="shield" size={11} color={shadcn.brand} /> : null}
      <Text style={[typography.caption, { color: creator ? shadcn.brand : colors.muted, fontSize: 11, fontWeight: "700" }]}>
        {t(creator ? "creator.users.role.creator" : "creator.users.role.member")}
      </Text>
    </View>
  );
}

export function CreatorDashboardScreen() {
  const { t, language } = useAppTranslation();
  const { currentUserId } = useKoinoFields(["currentUserId"] as const);
  const [screen, setScreen] = useState<ScreenState>("loading");
  const [dashboard, setDashboard] = useState<CreatorDashboard>();
  const [reports, setReports] = useState<CreatorReport[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CreatorUser>();
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [failure, setFailure] = useState<string>();

  const load = useCallback(() => {
    setScreen("loading");
    setFailure(undefined);
    setNotice(undefined);
    void loadCreatorDashboard()
      .then((result) => {
        setDashboard(result);
        setScreen("ready");
        void loadCreatorReports("open").then(setReports).catch(() => setReports([]));
      })
      .catch((error) => {
        setScreen(creatorErrorCode(error) === "CREATORS_ONLY" ? "restricted" : "error");
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!dashboard) return [];
    if (!value) return dashboard.users;
    return dashboard.users.filter((user) =>
      user.email.toLowerCase().includes(value) ||
      user.displayName.toLowerCase().includes(value));
  }, [dashboard, query]);

  const dateLabel = useCallback((value: string | null) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(localeFor(language), { day: "numeric", month: "short", year: "numeric" }).format(date);
  }, [language]);

  function updateUser(uid: string, role: CreatorRole) {
    setDashboard((current) => current
      ? { ...current, users: current.users.map((user) => user.uid === uid ? { ...user, role } : user) }
      : current);
  }

  function changeRole(user: CreatorUser, role: CreatorRole) {
    const promote = role === "creator";
    confirmAction({
      title: t(promote ? "creator.users.promoteTitle" : "creator.users.demoteTitle", { email: user.email }),
      message: t(promote ? "creator.users.promoteBody" : "creator.users.demoteBody"),
      confirmText: t(promote ? "creator.users.promote" : "creator.users.demote"),
      cancelText: t("common.cancel"),
      onConfirm: () => {
        setBusy(`role:${user.uid}`);
        setFailure(undefined);
        setNotice(undefined);
        void setCreatorUserRole(user.uid, role)
          .then(() => {
            updateUser(user.uid, role);
            setSelected(undefined);
            setNotice(t("creator.users.updated"));
          })
          .catch((error) => setFailure(t(creatorErrorCode(error) === "CREATOR_PROTECTED"
            ? "creator.users.protected"
            : "creator.users.failed")))
          .finally(() => setBusy(undefined));
      },
    });
  }

  function removeUser(user: CreatorUser) {
    confirmAction({
      title: t("creator.users.deleteTitle", { email: user.email }),
      message: t("creator.users.deleteBody"),
      confirmText: t("creator.users.deleteConfirm"),
      cancelText: t("common.cancel"),
      destructive: true,
      onConfirm: () => {
        setBusy(`delete:${user.uid}`);
        setFailure(undefined);
        setNotice(undefined);
        void deleteCreatorUser(user.uid, user.email)
          .then(() => {
            setDashboard((current) => current
              ? { ...current, users: current.users.filter((item) => item.uid !== user.uid) }
              : current);
            setSelected(undefined);
            setNotice(t("creator.users.deleted"));
          })
          .catch(() => setFailure(t("creator.users.failed")))
          .finally(() => setBusy(undefined));
      },
    });
  }

  function download(device: DownloadDevice) {
    setBusy(device);
    setFailure(undefined);
    setNotice(undefined);
    void downloadWaitlistCsv(device)
      .then((filename) => setNotice(t("creator.waitlist.saved", { file: filename })))
      .catch((error) => {
        if ((error as Error)?.message !== "CANCELLED") setFailure(t("creator.waitlist.saveFailed"));
      })
      .finally(() => setBusy(undefined));
  }

  function resolveReport(report: CreatorReport, action: "resolve" | "delete_content") {
    setBusy(`report:${report.id}`);
    setFailure(undefined);
    setNotice(undefined);
    void resolveCreatorReport(report.id, action)
      .then(() => {
        setReports((current) => current.filter((item) => item.id !== report.id));
        setNotice(t("creator.reports.resolve"));
      })
      .catch(() => setFailure(t("creator.reports.failed")))
      .finally(() => setBusy(undefined));
  }

  const waitlist = dashboard?.waitlist;

  return (
    <AppScreen>
      <AppHeader showBack onBack={() => router.back()} />
      <View style={{ gap: 6 }}>
        <View style={{ alignItems: "center", flexDirection: "row", gap: 10 }}>
          <View
            style={{
              alignItems: "center",
              backgroundColor: shadcn.brandSoft,
              borderRadius: radius.md,
              height: 34,
              justifyContent: "center",
              width: 34,
            }}
          >
            <Feather name="shield" size={17} color={shadcn.brand} />
          </View>
          <Text accessibilityRole="header" style={[typography.screenTitle, { color: colors.ink, flex: 1 }]}>
            {t("creator.title")}
          </Text>
        </View>
        <BodyText muted>{t("creator.subtitle")}</BodyText>
      </View>

      {screen === "loading" ? (
        <Card style={{ alignItems: "center", gap: 10, paddingVertical: 32 }}>
          <ActivityIndicator color={colors.ink} />
          <BodyText muted>{t("creator.loading")}</BodyText>
        </Card>
      ) : null}

      {screen === "restricted" ? (
        <Card>
          <View
            style={{
              alignItems: "center",
              backgroundColor: shadcn.secondary,
              borderRadius: 999,
              height: 52,
              justifyContent: "center",
              width: 52,
            }}
          >
            <Feather name="lock" size={22} color={colors.muted} />
          </View>
          <Text style={[typography.title, { color: colors.ink }]}>{t("creator.restrictedTitle")}</Text>
          <BodyText muted>{t("creator.restrictedBody")}</BodyText>
          <SecondaryButton icon="arrow-left" onPress={() => router.back()}>
            {t("common.back")}
          </SecondaryButton>
        </Card>
      ) : null}

      {screen === "error" ? (
        <Card>
          <Text style={[typography.cardTitle, { color: colors.danger }]}>{t("creator.error")}</Text>
          <SecondaryButton icon="refresh-cw" onPress={load}>
            {t("creator.retry")}
          </SecondaryButton>
        </Card>
      ) : null}

      {screen === "ready" && dashboard ? (
        <>
          {notice ? (
            <Card style={{ backgroundColor: shadcn.successSoft, borderColor: shadcn.success, padding: 12 }}>
              <BodyText>{notice}</BodyText>
            </Card>
          ) : null}
          {failure ? (
            <Card style={{ backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder, padding: 12 }}>
              <BodyText style={{ color: colors.danger }}>{failure}</BodyText>
            </Card>
          ) : null}

          <View style={{ gap: 10 }}>
            <View style={{ alignItems: "center", flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={[typography.heading, { color: colors.ink }]}>{t("creator.waitlist.title")}</Text>
              <Pressable
                accessibilityLabel={t("creator.retry")}
                accessibilityRole="button"
                disabled={screen !== "ready"}
                onPress={load}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, padding: 6 })}
              >
                <Feather name="refresh-cw" size={16} color={colors.muted} />
              </Pressable>
            </View>
            <BodyText muted>{t("creator.waitlist.subtitle")}</BodyText>

            {waitlist ? (
              <>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                  <Metric label={t("creator.waitlist.total")} value={String(waitlist.total)} />
                  <Metric label={t("creator.waitlist.ios")} value={String(waitlist.ios)} />
                  <Metric label={t("creator.waitlist.android")} value={String(waitlist.android)} />
                  <Metric label={t("creator.waitlist.last7")} value={String(waitlist.last7)} />
                </View>
                <Text style={[typography.caption, { color: colors.muted }]}>
                  {t("creator.waitlist.lastSignup", { date: waitlist.newestAt ? dateLabel(waitlist.newestAt) : "—" })}
                </Text>
                <Text style={[typography.caption, { color: colors.muted }]}>
                  {t("creator.waitlist.last30", { count: waitlist.last30 })}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <SecondaryButton
                    disabled={Boolean(busy)}
                    icon="download"
                    onPress={() => download("ios")}
                    style={{ flex: 1 }}
                  >
                    {busy === "ios" ? t("creator.waitlist.downloading") : t("creator.waitlist.downloadIos")}
                  </SecondaryButton>
                  <SecondaryButton
                    disabled={Boolean(busy)}
                    icon="download"
                    onPress={() => download("android")}
                    style={{ flex: 1 }}
                  >
                    {busy === "android" ? t("creator.waitlist.downloading") : t("creator.waitlist.downloadAndroid")}
                  </SecondaryButton>
                </View>
              </>
            ) : (
              <Text style={[typography.body, { color: colors.muted }]}>{t("creator.waitlist.unavailable")}</Text>
            )}
          </View>

          <Separator />

          <View style={{ gap: 10 }}>
            <View style={{ alignItems: "baseline", flexDirection: "row", gap: 8, justifyContent: "space-between" }}>
              <Text style={[typography.heading, { color: colors.ink }]}>{t("creator.reports.title")}</Text>
              <Text style={[typography.caption, { color: colors.muted }]}>{reports.length}</Text>
            </View>
            {reports.length === 0 ? <BodyText muted>{t("creator.reports.empty")}</BodyText> : null}
            {reports.map((report) => (
              <Card key={report.id} style={{ gap: 8 }}>
                <View style={{ alignItems: "center", flexDirection: "row", gap: 8 }}>
                  <Feather name="flag" size={15} color={colors.danger} />
                  <Text style={[typography.cardTitle, { color: colors.ink, flex: 1 }]}>{report.reason}</Text>
                  <Text style={[typography.caption, { color: colors.muted }]}>{dateLabel(report.createdAt)}</Text>
                </View>
                <Text style={[typography.caption, { color: colors.muted }]}>
                  {t("creator.reports.reportedBy")}: {report.reporterId}
                </Text>
                <Text style={[typography.caption, { color: colors.muted }]}>
                  {t("creator.reports.reportedUser")}: {report.targetUserId}
                </Text>
                {report.messageSnapshot?.text ? (
                  <Text style={[typography.body, { color: colors.ink }]}>{report.messageSnapshot.text}</Text>
                ) : null}
                {report.note ? <BodyText muted>{report.note}</BodyText> : null}
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <SecondaryButton disabled={busy === `report:${report.id}`} icon="check" onPress={() => resolveReport(report, "resolve")} style={{ flex: 1 }}>
                    {t("creator.reports.resolve")}
                  </SecondaryButton>
                  {report.messageId ? (
                    <SecondaryButton disabled={busy === `report:${report.id}`} icon="trash-2" tone="danger" onPress={() => resolveReport(report, "delete_content")} style={{ flex: 1 }}>
                      {t("creator.reports.deleteContent")}
                    </SecondaryButton>
                  ) : null}
                </View>
              </Card>
            ))}
          </View>

          <Separator />

          <View style={{ gap: 10 }}>
            <View style={{ alignItems: "baseline", flexDirection: "row", gap: 8, justifyContent: "space-between" }}>
              <Text style={[typography.heading, { color: colors.ink }]}>{t("creator.users.title")}</Text>
              <Text style={[typography.caption, { color: colors.muted }]}>
                {t("creator.users.subtitle", { count: dashboard.users.length })}
              </Text>
            </View>
            <TextInputField
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setQuery}
              placeholder={t("creator.users.search")}
              returnKeyType="search"
              value={query}
            />
            {filtered.length ? (
              <Card style={{ gap: 0, overflow: "hidden", padding: 0 }}>
                {filtered.map((user, index) => (
                  <View key={user.uid}>
                    {index > 0 ? <Separator style={{ marginLeft: 66 }} /> : null}
                    <Pressable
                      accessibilityHint={t("creator.users.rowHint")}
                      accessibilityLabel={`${user.displayName || user.email}. ${user.email}. ${t(user.role === "creator" ? "creator.users.role.creator" : "creator.users.role.member")}`}
                      accessibilityRole="button"
                      onPress={() => setSelected(user)}
                      style={({ pressed }) => ({ opacity: pressed ? 0.72 : 1 })}
                    >
                      <View style={{ alignItems: "center", flexDirection: "row", gap: 12, minHeight: 66, paddingHorizontal: 14, paddingVertical: 9 }}>
                        <View
                          style={{
                            alignItems: "center",
                            backgroundColor: user.role === "creator" ? shadcn.brandSoft : shadcn.secondary,
                            borderRadius: 999,
                            height: 38,
                            justifyContent: "center",
                            width: 38,
                          }}
                        >
                          <Text style={[typography.label, { color: user.role === "creator" ? shadcn.brand : colors.muted }]}>
                            {initials(user)}
                          </Text>
                        </View>
                        <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                          <Text numberOfLines={1} style={[typography.cardTitle, { color: colors.ink }]}>
                            {user.displayName || user.email}
                            {user.uid === currentUserId ? ` · ${t("creator.users.you")}` : ""}
                          </Text>
                          <Text numberOfLines={1} style={[typography.caption, { color: colors.muted }]}>
                            {user.email}
                          </Text>
                          <Text numberOfLines={1} style={[typography.caption, { color: colors.muted, fontSize: 11 }]}>
                            {user.lastSignInAt
                              ? t("creator.users.lastSeen", { date: dateLabel(user.lastSignInAt) })
                              : t("creator.users.neverSignedIn")}
                          </Text>
                        </View>
                        <RolePill role={user.role} />
                        <Feather name="more-horizontal" size={17} color={colors.muted} />
                      </View>
                    </Pressable>
                  </View>
                ))}
              </Card>
            ) : (
              <Card>
                <BodyText muted>{t("creator.users.empty")}</BodyText>
              </Card>
            )}
          </View>
        </>
      ) : null}

      <BottomSheet
        title={selected?.email}
        visible={Boolean(selected)}
        onClose={() => setSelected(undefined)}
      >
        {selected ? (
          <>
            <SheetMenuGroup label={t("creator.users.actions")}>
              {selected.role === "creator" ? (
                <SheetMenuItem
                  icon="shield"
                  title={t("creator.users.role.creator")}
                  subtitle={t("creator.users.locked")}
                  onPress={() => undefined}
                />
              ) : (
                <SheetMenuItem
                  disabled={busy === `role:${selected.uid}`}
                  icon="arrow-up-circle"
                  title={t("creator.users.promote")}
                  subtitle={t("creator.users.promoteHint")}
                  onPress={() => changeRole(selected, "creator")}
                />
              )}
              {selected.role === "creator" ? null : (
                <SheetMenuItem
                  disabled={busy === `delete:${selected.uid}`}
                  icon="trash-2"
                  showDivider
                  title={t("creator.users.delete")}
                  subtitle={t("creator.users.deleteHint")}
                  tone="danger"
                  onPress={() => removeUser(selected)}
                />
              )}
            </SheetMenuGroup>
            <SecondaryButton onPress={() => setSelected(undefined)}>{t("common.cancel")}</SecondaryButton>
          </>
        ) : null}
      </BottomSheet>
    </AppScreen>
  );
}
