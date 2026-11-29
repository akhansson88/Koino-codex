import { Feather } from "@expo/vector-icons";
import { memo, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { FeedItem } from "@/state/types";
import { Card } from "@/ui/app-components";
import { useAppTranslation } from "@/ui/app-language";
import { colors, radius, shadcn, typography } from "@/ui/theme";
import { useThemeScheme } from "@/ui/theme-provider";
import { type RoomDetailTab } from "@/features/community/types";
import { communityFeedEndpointBody } from "@/features/community/feed-helpers";

export const MemoCommunityFeedCard = memo(function MemoCommunityFeedCard({
  item, renderRef, version: _version,
}: {
  item: FeedItem;
  renderRef: { current: (item: FeedItem) => ReactNode };
  version: object;
}) {
  // The card is built from the mutable palette, so it has to redraw when the
  // scheme changes even though its props stay the same.
  const scheme = useThemeScheme();
  void scheme;
  return <>{renderRef.current(item)}</>;
});

export function CommunityFilterChips<T extends string>({
  onChange,
  options,
  value,
}: {
  onChange: (value: T) => void;
  options: { label: string; value: T }[];
  value: T;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={{
              alignItems: "center",
              alignSelf: "stretch",
              backgroundColor: selected ? shadcn.primary : shadcn.card,
              borderColor: selected ? shadcn.primary : shadcn.border,
              borderCurve: "continuous",
              borderRadius: radius.md,
              borderWidth: 1,
              flexDirection: "row",
              flexShrink: 0,
              gap: 6,
              justifyContent: "center",
              maxWidth: "100%",
              minHeight: 40,
              paddingHorizontal: 13,
              paddingVertical: 8,
            }}
          >
            {selected ? (
              <View accessibilityElementsHidden accessible={false} importantForAccessibility="no-hide-descendants">
                <Feather name="check" size={13} color={shadcn.primaryForeground} />
              </View>
            ) : null}
            <Text style={[typography.label, { color: selected ? shadcn.primaryForeground : colors.muted, flexShrink: 1, textAlign: "center" }]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CommunityFeedEndpoint({
  communityName,
  detailTab,
  onViewEarlier,
  variant,
}: {
  communityName: string;
  detailTab: RoomDetailTab;
  onViewEarlier?: () => void;
  variant: "caught-up" | "no-recent";
}) {
  const { t } = useAppTranslation();
  return (
    <View style={{ alignItems: "center", gap: 6, paddingBottom: 6, paddingHorizontal: 16, paddingTop: 16 }}>
      <View
        style={{
          alignItems: "center",
          backgroundColor: shadcn.secondary,
          borderCurve: "continuous",
          borderRadius: radius.md,
          height: 36,
          justifyContent: "center",
          width: 36,
        }}
      >
        <Feather name={variant === "caught-up" ? "check" : "clock"} size={17} color={colors.muted} />
      </View>
      <Text style={[typography.cardTitle, { color: colors.ink, textAlign: "center" }]}>
        {t(variant === "caught-up" ? "community.feed.caughtUpTitle" : "community.feed.noRecentTitle")}
      </Text>
      <Text style={[typography.caption, { color: colors.muted, maxWidth: 260, textAlign: "center" }]}>
        {communityFeedEndpointBody(detailTab, communityName, variant, t)}
      </Text>
      {onViewEarlier ? (
        <Pressable
          accessibilityLabel={t("community.feed.viewEarlierIn", { name: communityName })}
          accessibilityRole="button"
          hitSlop={8}
          onPress={onViewEarlier}
          style={{ alignItems: "center", flexDirection: "row", gap: 6, justifyContent: "center", minHeight: 44, paddingHorizontal: 12 }}
        >
          <Text style={[typography.label, { color: colors.ink }]}>{t("community.feed.viewEarlier")}</Text>
          <Feather name="chevron-down" size={16} color={colors.ink} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function CommunityFeedLoadingState() {
  const { t } = useAppTranslation();
  return (
    <View
      accessibilityLabel={t("community.feed.loading")}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      style={{ alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 24 }}
    >
      <ActivityIndicator color={colors.ink} size="small" />
      <Text style={[typography.caption, { color: colors.muted, textAlign: "center" }]}>{t("community.feed.loading")}</Text>
    </View>
  );
}

export function CommunityFeedOfflineState() {
  const { t } = useAppTranslation();
  return (
    <View accessibilityLabel={t("community.feed.unavailable")} accessibilityLiveRegion="polite">
      <Card style={{ alignItems: "center", gap: 6, padding: 18 }}>
        <Feather name="wifi-off" size={20} color={colors.muted} />
        <Text style={[typography.cardTitle, { color: colors.ink, fontSize: 15, textAlign: "center" }]}>{t("community.feed.unavailable")}</Text>
      </Card>
    </View>
  );
}

export function CommunityFeedErrorState() {
  const { t } = useAppTranslation();
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert">
      <Card style={{ alignItems: "center", gap: 6, padding: 18 }}>
        <Feather name="cloud-off" size={20} color={colors.muted} />
        <Text style={[typography.cardTitle, { color: colors.ink, fontSize: 15, textAlign: "center" }]}>{t("community.feed.unavailable")}</Text>
        <Text style={[typography.caption, { color: colors.muted, maxWidth: 260, textAlign: "center" }]}>
          {t("community.feed.loadError")}
        </Text>
      </Card>
    </View>
  );
}

export function CommunityActivityDivider({ label }: { label: string }) {
  return (
    <View style={{ alignItems: "center", flexDirection: "row", gap: 10, paddingVertical: 4 }}>
      <View style={{ backgroundColor: colors.line, flex: 1, height: 1 }} />
      <Text style={[typography.caption, { color: colors.muted }]}>{label}</Text>
      <View style={{ backgroundColor: colors.line, flex: 1, height: 1 }} />
    </View>
  );
}

export function CommunityEarlierActivityAction({ loading = false, onPress }: { loading?: boolean; onPress: () => void | Promise<void> }) {
  const { t } = useAppTranslation();
  return (
    <Pressable
      accessibilityLabel={t("community.feed.viewMoreEarlier")}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      style={{ alignItems: "center", alignSelf: "center", flexDirection: "row", gap: 6, justifyContent: "center", minHeight: 44, paddingHorizontal: 12 }}
    >
      <Text style={[typography.label, { color: colors.olive }]}>{t(loading ? "community.feed.loadingEarlier" : "common.viewMore")}</Text>
      {loading ? <ActivityIndicator color={colors.olive} size="small" /> : <Feather name="chevron-down" size={16} color={colors.olive} />}
    </Pressable>
  );
}
