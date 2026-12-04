import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState, SocialHeader } from "@/features/social/messages-shell";
import { useSocial } from "@/state/social-store";
import { Avatar } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { formatRelativeTime } from "@/ui/relative-time";
import { colors, radius, shadcn, typography } from "@/ui/theme";
import { MemberGate } from "@/ui/member-gate";

export default function MessagesRoute() {
  return <MemberGate titleKey="tabs.messages"><ChatsScreen /></MemberGate>;
}

function ChatsScreen() {
  const { t, language } = useAppTranslation();
  const { threads, unreadTotal, pendingIncoming, ready } = useSocial();
  const insets = useSafeAreaInsets();

  return (
    <View style={{ backgroundColor: colors.background, flex: 1 }}>
      <SocialHeader badge={pendingIncoming} segment="chats" />
      <ScrollView
        contentContainerStyle={{ gap: 4, paddingBottom: 120, paddingHorizontal: 20, paddingTop: 10 }}
        showsVerticalScrollIndicator={false}
      >
        {ready && threads.length === 0 ? (
          <EmptyState body={t("messages.chats.emptyBody")} title={t("messages.chats.empty")} />
        ) : null}
        {threads.map((thread) => {
          const unread = typeof thread.unreadCount === "number" ? thread.unreadCount : 0;
          return (
            <Pressable
              accessibilityLabel={thread.otherName}
              accessibilityRole="button"
              key={thread.threadId}
              onPress={() => router.push(`/dm/${thread.threadId}` as never)}
              style={({ pressed }) => ({
                alignItems: "center",
                backgroundColor: pressed ? shadcn.secondary : "transparent",
                borderRadius: radius.md,
                flexDirection: "row",
                gap: 12,
                minHeight: 66,
                paddingHorizontal: 8,
                paddingVertical: 8,
              })}
            >
              <Avatar image={thread.otherImage ?? undefined} name={thread.otherName} size={48} />
              <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                <View style={{ alignItems: "center", flexDirection: "row", gap: 6 }}>
                  <Text numberOfLines={1} style={[typography.cardTitle, { color: colors.ink, flexShrink: 1, fontSize: 15 }]}>
                    {thread.otherName}
                  </Text>
                  {thread.muted ? <Feather name="bell-off" size={13} color={colors.muted} /> : null}
                  <Text style={[typography.caption, { color: colors.muted, marginLeft: "auto" }]}>
                    {thread.lastMessageAt ? formatRelativeTime(thread.lastMessageAt, language) : ""}
                  </Text>
                </View>
                <View style={{ alignItems: "center", flexDirection: "row", gap: 8 }}>
                  <Text numberOfLines={1} style={[typography.body, { color: unread ? colors.ink : colors.muted, flex: 1, fontSize: 13 }]}>
                    {thread.preview ?? ""}
                  </Text>
                  {unread ? (
                    <View style={{ alignItems: "center", backgroundColor: colors.danger, borderRadius: 99, justifyContent: "center", minWidth: 20, paddingHorizontal: 6 }}>
                      <Text style={[typography.caption, { color: colors.white, fontSize: 11 }]}>{unread > 99 ? "99+" : unread}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        })}
        {threads.length ? (
          <Text style={[typography.caption, { color: colors.muted, paddingTop: 12, textAlign: "center" }]}>
            {unreadTotal ? t("messages.unread", { count: unreadTotal }) : ""}
          </Text>
        ) : null}
        <View style={{ height: insets.bottom }} />
      </ScrollView>
    </View>
  );
}
