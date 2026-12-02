import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import type { ComponentProps, PropsWithChildren, ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { FriendRow, Person } from "@/state/social-types";
import { Avatar } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { colors, radius, shadcn, typography } from "@/ui/theme";

export type MessagesSegment = "chats" | "friends";

export function SocialHeader({
  badge,
  segment,
}: {
  badge?: number;
  segment: MessagesSegment;
}) {
  const { t } = useAppTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: colors.background, gap: 14, paddingHorizontal: 20, paddingTop: insets.top + 14 }}>
      <View style={{ alignItems: "center", flexDirection: "row", justifyContent: "space-between" }}>
        <Text accessibilityRole="header" style={[typography.screenTitle, { color: colors.ink }]}>{t("messages.title")}</Text>
        <Pressable
          accessibilityLabel={t("friends.privacy.title")}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push("/friends-settings" as never)}
          style={{ alignItems: "center", height: 40, justifyContent: "center", width: 40 }}
        >
          <Feather name="settings" size={20} color={colors.ink} />
        </Pressable>
      </View>
      <View style={{ backgroundColor: shadcn.secondary, borderRadius: radius.lg, flexDirection: "row", padding: 4 }}>
        {(["chats", "friends"] as const).map((value) => {
          const selected = segment === value;
          return (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              key={value}
              onPress={() => router.replace((value === "chats" ? "/messages" : "/messages/friends") as never)}
              style={{
                alignItems: "center",
                backgroundColor: selected ? shadcn.card : "transparent",
                borderRadius: radius.md,
                flex: 1,
                flexDirection: "row",
                gap: 6,
                justifyContent: "center",
                minHeight: 40,
              }}
            >
              <Text style={[typography.label, { color: selected ? colors.ink : colors.muted }]}>
                {t(value === "chats" ? "messages.segment.chats" : "messages.segment.friends")}
              </Text>
              {value === "friends" && badge ? (
                <View style={{ alignItems: "center", backgroundColor: colors.danger, borderRadius: 99, justifyContent: "center", minWidth: 18, paddingHorizontal: 5 }}>
                  <Text style={[typography.caption, { color: colors.white, fontSize: 11 }]}>{badge > 99 ? "99+" : badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function EmptyState({ body, title }: { title: string; body: string }) {
  return (
    <View style={{ alignItems: "center", gap: 8, paddingHorizontal: 24, paddingVertical: 48 }}>
      <Feather name="message-circle" size={28} color={colors.muted} />
      <Text style={[typography.cardTitle, { color: colors.ink, textAlign: "center" }]}>{title}</Text>
      <Text style={[typography.body, { color: colors.muted, textAlign: "center" }]}>{body}</Text>
    </View>
  );
}

export function PersonRow({
  action,
  detail,
  name,
  nickname,
  onPress,
  image,
}: {
  action?: ReactNode;
  detail?: string;
  name: string;
  nickname?: string;
  onPress?: () => void;
  image?: Person["image"];
}) {
  const content = (
    <View style={{ alignItems: "center", flexDirection: "row", gap: 12, paddingVertical: 10 }}>
      <Avatar image={image ?? undefined} name={name} size={44} />
      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
        <Text numberOfLines={1} style={[typography.cardTitle, { color: colors.ink, fontSize: 15 }]}>{name}</Text>
        {nickname ? <Text numberOfLines={1} style={[typography.caption, { color: colors.muted }]}>@{nickname}</Text> : null}
        {detail ? <Text numberOfLines={1} style={[typography.caption, { color: colors.muted }]}>{detail}</Text> : null}
      </View>
      {action}
    </View>
  );
  if (!onPress) return content;
  return <Pressable accessibilityRole="button" onPress={onPress}>{content}</Pressable>;
}

export function FriendRequestRow({
  friend,
  onAccept,
  onDecline,
  onOpen,
}: {
  friend: FriendRow;
  onAccept?: () => void;
  onDecline?: () => void;
  onOpen?: () => void;
}) {
  const { t } = useAppTranslation();
  return (
    <View style={{ backgroundColor: shadcn.card, borderColor: shadcn.border, borderRadius: radius.lg, borderWidth: 1, gap: 8, padding: 12 }}>
      <PersonRow image={friend.image ?? undefined} name={friend.name} nickname={friend.nickname} onPress={onOpen} />
      {friend.requestMessage ? (
        <Text style={[typography.body, { color: colors.muted }]}>{friend.requestMessage}</Text>
      ) : null}
      {onAccept || onDecline ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {onAccept ? <SmallButton icon="check" label={t("friends.request.accept")} onPress={onAccept} primary /> : null}
          {onDecline ? <SmallButton icon="x" label={t("friends.request.decline")} onPress={onDecline} /> : null}
        </View>
      ) : null}
    </View>
  );
}

export function SmallButton({
  icon,
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  icon: ComponentProps<typeof Feather>["name"];
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignItems: "center",
        backgroundColor: primary ? shadcn.primary : shadcn.card,
        borderColor: primary ? shadcn.primary : shadcn.border,
        borderRadius: radius.md,
        borderWidth: 1,
        flexDirection: "row",
        gap: 6,
        minHeight: 38,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        paddingHorizontal: 12,
      })}
    >
      <Feather name={icon} size={15} color={primary ? shadcn.primaryForeground : colors.ink} />
      <Text style={[typography.label, { color: primary ? shadcn.primaryForeground : colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

export function ScreenBody({ children }: PropsWithChildren) {
  return <View style={{ flex: 1, backgroundColor: colors.background }}>{children}</View>;
}
