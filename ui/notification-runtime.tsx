import Constants from "expo-constants";
import { developmentMode } from "@/state/store/firebase";
import type { NotificationResponse } from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";

import { useKoinoActions, useKoinoSelector } from "@/state/koino-store";
import { useAppTranslation } from "@/ui/app-language";
import { setNotificationRegistrationState, useNotificationRegistrationRetryVersion } from "@/ui/notification-registration";
import { navigateThenMarkRead } from "@/ui/notification-navigation";

// Importing expo-notifications can retry a persisted Expo push registration.
// Local notifications (fasting completion, event reminders) still work in Dev.
let Notifications: typeof import("expo-notifications") | undefined;
try {
  Notifications = require("expo-notifications");
} catch {
  Notifications = undefined;
}

Notifications?.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type NotificationData = {
  eventId?: unknown;
  groupId?: unknown;
  targetType?: unknown;
  targetId?: unknown;
  notificationId?: unknown;
  bundled?: unknown;
  prayerNotificationId?: unknown;
  koinoFast?: unknown;
  fastId?: unknown;
  type?: unknown;
  threadId?: unknown;
  uid?: unknown;
};

function validTargetType(value: unknown): value is "post" | "check_in" {
  return value === "post" || value === "check_in";
}

export function NotificationRuntime() {
  const { language, t } = useAppTranslation();
  const currentUserId = useKoinoSelector((state) => state.currentUserId);
  const activityNotifications = useKoinoSelector((state) => state.activityNotifications);
  const prayerNotifications = useKoinoSelector((state) => state.prayerNotifications);
  const { dispatch } = useKoinoActions();
  const handledResponseId = useRef<string | undefined>(undefined);
  const dispatchRef = useRef(dispatch);
  const retryVersion = useNotificationRegistrationRetryVersion();

  useEffect(() => {
    dispatchRef.current = dispatch;
  }, [dispatch]);

  useEffect(() => {
    if (!Notifications || Platform.OS === "web") return;
    const unreadCount = activityNotifications.filter((item) => !item.readAt).length
      + prayerNotifications.filter((item) => !item.readAt).length;
    void Notifications.setBadgeCountAsync(unreadCount).catch(() => undefined);
  }, [activityNotifications, prayerNotifications]);

  useEffect(() => {
    if (!Notifications || Platform.OS === "web") return;
    if (!currentUserId) {
      setNotificationRegistrationState({ status: "idle" });
      return;
    }

    let active = true;
    let registering = false;
    let lastAttemptAt = 0;
    const refreshCooldownMs = 60_000;
    if (developmentMode) {
      setNotificationRegistrationState({ status: "idle" });
      return;
    }
    const register = async () => {
      if (registering) return;
      registering = true;
      lastAttemptAt = Date.now();
      try {
        setNotificationRegistrationState({ status: "checking" });
        if (Platform.OS === "android") {
          await Notifications.setNotificationChannelAsync("comments", {
            name: t("notifications.channel.comments"),
            importance: Notifications.AndroidImportance.HIGH,
          });
          await Notifications.setNotificationChannelAsync("mentions", {
            name: t("notifications.channel.mentions"),
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 150, 250],
          });
          await Notifications.setNotificationChannelAsync("prayer-activity", {
            name: t("notifications.channel.prayerActivity"),
            importance: Notifications.AndroidImportance.HIGH,
            vibrationPattern: [0, 250, 150, 250],
          });
          await Notifications.setNotificationChannelAsync("event-reminders", {
            name: t("notifications.channel.eventReminders"),
            importance: Notifications.AndroidImportance.HIGH,
          });
          await Notifications.setNotificationChannelAsync("messages", {
            name: t("notifications.channel.messages"),
            importance: Notifications.AndroidImportance.HIGH,
            vibrationPattern: [0, 200, 120, 200],
          });
          await Notifications.setNotificationChannelAsync("fasting-complete", {
            name: t("notifications.channel.fasting"),
            importance: Notifications.AndroidImportance.MAX,
            sound: "default",
            vibrationPattern: [0, 500, 250, 500],
            lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
          });
        }

        const existing = await Notifications.getPermissionsAsync();
        const permission = existing.status === "granted" ? existing : await Notifications.requestPermissionsAsync();
        if (!active) return;
        if (permission.status !== "granted") {
          setNotificationRegistrationState({ status: "denied" });
          return;
        }

        const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
        if (!projectId) throw new Error("The Expo project ID is missing from this build.");
        const token = await Notifications.getExpoPushTokenAsync({ projectId });
        if (active) {
          await dispatchRef.current({ type: "registerPushToken", token: token.data, platform: Platform.OS as "android" | "ios" });
          setNotificationRegistrationState({ status: "ready", tokenUpdatedAt: new Date().toISOString() });
        }
      } finally {
        registering = false;
      }
    };

    void register().catch((error: unknown) => {
      if (!active) return;
      const message = error instanceof Error ? error.message : "Push registration failed.";
      console.error("[notifications] Push registration failed", error);
      setNotificationRegistrationState({ status: "error", message });
    });

    const tokenSubscription = Notifications.addPushTokenListener(() => {
      if (registering || Date.now() - lastAttemptAt < refreshCooldownMs) return;
      void register().catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : "Push token refresh failed.";
        console.error("[notifications] Push token refresh failed", error);
        setNotificationRegistrationState({ status: "error", message });
      });
    });

    return () => {
      active = false;
      tokenSubscription.remove();
    };
  }, [language, retryVersion, currentUserId]);

  useEffect(() => {
    if (!Notifications || !currentUserId || Platform.OS === "web") return;

    const openResponse = (response: NotificationResponse | null) => {
      if (!response || handledResponseId.current === response.notification.request.identifier) return;
      handledResponseId.current = response.notification.request.identifier;
      const data = response.notification.request.content.data as NotificationData;
      if (data.koinoFast === true) {
        router.push("/fasting" as never);
        return;
      }
      const markRead =
        data.bundled === true &&
        typeof data.groupId === "string" &&
        validTargetType(data.targetType) &&
        typeof data.targetId === "string"
          ? () => dispatch({
          type: "markActivityDiscussionRead",
          groupId: data.groupId as string,
          targetType: data.targetType as "post" | "check_in",
          targetId: data.targetId as string,
        })
          : typeof data.notificationId === "string"
            ? () => dispatch({ type: "markActivityNotificationRead", id: data.notificationId as string })
            : typeof data.prayerNotificationId === "string"
              ? () => dispatch({ type: "markPrayerNotificationRead", id: data.prayerNotificationId as string })
              : undefined;
      const navigate = () => {
        if (data.type === "dm" && typeof data.threadId === "string") {
          router.push(`/dm/${data.threadId}` as never);
        } else if ((data.type === "friend_request" || data.type === "friend_accepted") && typeof data.uid === "string") {
          router.push(`/person/${data.uid}` as never);
        } else if (typeof data.eventId === "string" && data.eventId) {
          router.push({ pathname: "/event-details", params: { eventId: data.eventId } } as never);
        } else if (validTargetType(data.targetType) && typeof data.targetId === "string") {
          router.push({
          pathname: "/feed/[targetType]/[id]",
          params: {
            targetType: data.targetType,
            id: data.targetId,
            ...(typeof data.groupId === "string" ? { groupId: data.groupId } : {}),
          },
          } as never);
        } else if (typeof data.prayerNotificationId === "string") {
          router.navigate("/(tabs)/me" as never);
        }
      };
      if (markRead) navigateThenMarkRead(navigate, markRead,
        (error) => console.error("[notifications] Could not mark response read", error));
      else navigate();
    };

    void Notifications.getLastNotificationResponseAsync().then(openResponse)
      .catch((error) => console.error("[notifications] Could not read last response", error));
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void openResponse(response);
    });
    return () => subscription.remove();
  }, [dispatch, currentUserId]);

  return null;
}
