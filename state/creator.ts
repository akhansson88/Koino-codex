import { useEffect, useState } from "react";
import { Platform, Share } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { httpsCallable } from "firebase/functions";
import { onValue, ref } from "firebase/database";
import { database, functions } from "@/state/store/firebase";

export type CreatorRole = "creator" | "member";
export type CreatorUser = {
  uid: string;
  email: string;
  displayName: string;
  role: CreatorRole;
  createdAt: string | null;
  lastSignInAt: string | null;
  emailVerified: boolean;
  disabled: boolean;
};
export type WaitlistStats = {
  total: number;
  ios: number;
  android: number;
  last7: number;
  last30: number;
  newestAt: string | null;
};
export type CreatorDashboard = {
  users: CreatorUser[];
  waitlist: WaitlistStats | null;
  generatedAt: string;
};

export type CreatorReport = {
  id: string;
  reporterId: string;
  targetType: "dm_message" | "profile";
  targetUserId: string;
  reason: string;
  threadId?: string;
  messageId?: string;
  messageSnapshot?: { id?: string; senderId?: string; kind?: string; text?: string | null; createdAt?: string };
  note?: string;
  createdAt: string;
  status: "open" | "resolved";
  resolution?: string;
};

type CallableResult<T> = { data: T };
type DashboardRequest = { operation: "dashboard" };
type RoleRequest = { operation: "setRole"; uid: string; role: CreatorRole };
type DeleteRequest = { operation: "deleteUser"; uid: string; confirmEmail: string };
type CsvRequest = { operation: "waitlistCsv"; device: "ios" | "android" };
type ReportsRequest = { operation: "reportsList"; status?: "open" | "resolved" };
type ResolveReportRequest = { operation: "reportResolve"; reportId: string; action: "resolve" | "delete_content"; note?: string };
type CsvResult = { filename: string; csv: string };

async function call<T>(payload: DashboardRequest | RoleRequest | DeleteRequest | CsvRequest | ReportsRequest | ResolveReportRequest): Promise<T> {
  const result = await httpsCallable<typeof payload, T>(functions, "koinoCreator")(payload) as CallableResult<T>;
  return result.data;
}

export function creatorErrorCode(error: unknown): string | undefined {
  const value = error as { code?: string; details?: { code?: string } };
  return value?.details?.code ?? value?.code?.split("/").pop();
}

/** Live creator role for the signed-in account. */
export function useCreatorRole(uid: string | undefined): CreatorRole | undefined {
  const [role, setRole] = useState<CreatorRole | undefined>(undefined);
  useEffect(() => {
    if (!uid) {
      setRole(undefined);
      return;
    }
    const unsubscribe = onValue(
      ref(database, `roles/${uid}/role`),
      (snapshot) => setRole(snapshot.val() === "creator" ? "creator" : "member"),
      () => setRole("member"),
    );
    return unsubscribe;
  }, [uid]);
  return role;
}

export async function loadCreatorDashboard(): Promise<CreatorDashboard> {
  return call<CreatorDashboard>({ operation: "dashboard" });
}

export async function setCreatorUserRole(uid: string, role: CreatorRole): Promise<void> {
  await call({ operation: "setRole", uid, role });
}

export async function deleteCreatorUser(uid: string, confirmEmail: string): Promise<void> {
  await call({ operation: "deleteUser", uid, confirmEmail });
}

export async function loadCreatorReports(status?: "open" | "resolved"): Promise<CreatorReport[]> {
  const result = await call<{ reports: CreatorReport[] }>({ operation: "reportsList", ...(status ? { status } : {}) });
  return result.reports;
}

export async function resolveCreatorReport(reportId: string, action: "resolve" | "delete_content"): Promise<void> {
  await call({ operation: "reportResolve", reportId, action });
}

/**
 * Downloads a creator CSV. Android writes it into the folder the person picks
 * with the system file picker; iOS opens the share sheet with the file.
 */
export async function downloadWaitlistCsv(device: "ios" | "android"): Promise<string> {
  const { filename, csv } = await call<CsvResult>({ operation: "waitlistCsv", device });
  if (Platform.OS === "android") {
    const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) throw new Error("CANCELLED");
    const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
      permission.directoryUri,
      filename,
      "text/csv",
    );
    await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
    return filename;
  }
  const fileUri = `${FileSystem.cacheDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
  await Share.share({ title: filename, url: fileUri });
  return filename;
}
