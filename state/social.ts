import { httpsCallable } from "firebase/functions";

import { functions } from "@/state/store/firebase";
import type {
  DmKind,
  DmMessage,
  FriendStatus,
  OpenDmResult,
  Person,
} from "@/state/social-types";
import type { TranslationKey } from "@/ui/localization";

const ERROR_KEYS: Record<string, TranslationKey> = {
  NICKNAME_TAKEN: "signup.nicknameTaken",
  NICKNAME_INVALID: "friends.privacy.handleInvalid",
  EMAIL_NOT_VERIFIED: "signup.verify.notYet",
  NO_SHARED_CONTEXT: "person.noSharedContext",
  BLOCKED: "person.blocked",
  FRIENDS_ONLY: "dm.friendsOnly",
  RATE_LIMITED: "friends.action.failed",
  REQUEST_LIMIT: "friends.request.cooldown",
  REQUEST_COOLDOWN: "friends.request.cooldown",
  MESSAGE_TOO_LONG: "dm.tooLong",
  THREAD_NOT_FOUND: "dm.unavailable",
  PERSON_NOT_FOUND: "person.notFound",
  ALREADY_FRIENDS: "friends.action.friends",
  REQUEST_PENDING: "friends.action.pending",
  REQUEST_INCOMING: "person.pendingIn",
  REQUEST_NOT_FOUND: "friends.action.failed",
  FRIEND_NOT_FOUND: "friends.action.failed",
  DELETE_WINDOW_CLOSED: "dm.failed",
};

export class SocialError extends Error {
  constructor(readonly code: string, message: string, readonly suggestions: string[] = []) {
    super(message);
    this.name = "SocialError";
  }

  static from(error: unknown): SocialError {
    const value = error as { message?: unknown; details?: unknown };
    const message = typeof value?.message === "string" ? value.message : "";
    const code = Object.keys(ERROR_KEYS).find((candidate) => message.includes(candidate))
      ?? (message.includes("permission-denied") ? "BLOCKED" : "UNKNOWN");
    const details = value?.details as { suggestions?: unknown } | undefined;
    const suggestions = Array.isArray(details?.suggestions)
      ? details.suggestions.filter((item): item is string => typeof item === "string")
      : [];
    return new SocialError(code, message || "UNKNOWN", suggestions);
  }
}

export function socialErrorKey(error: unknown, fallback: TranslationKey = "friends.action.failed"): TranslationKey {
  if (error instanceof SocialError) return ERROR_KEYS[error.code] ?? fallback;
  return fallback;
}

export function socialErrorName(error: unknown): string | undefined {
  if (!(error instanceof SocialError)) return undefined;
  return error.suggestions.length ? error.suggestions.join(", ") : undefined;
}

async function call<T>(name: string, data: Record<string, unknown> = {}): Promise<T> {
  try {
    const result = await httpsCallable(functions, name)(data);
    return result.data as T;
  } catch (error) {
    throw SocialError.from(error);
  }
}

export type SignupInput = { fullName: string; nickname: string; language?: string };

export const social = {
  beginSignup: (input: SignupInput) => call<{ sent?: true; verified?: true; completed?: true; nickname?: string; expiresAt?: number }>("koinoBeginSignup", input),
  completeSignup: () => call<{ profile: { id: string; name: string; nickname: string } | null }>("koinoCompleteSignup"),
  signupStatus: () => call<{ pending: boolean; completed: boolean; expiresAt: number | null; nickname: string | null }>("koinoSignupStatus"),
  setNickname: (nickname: string) => call<{ nickname: string }>("koinoSetNickname", { nickname }),
  ensureHandle: () => call<{ nickname: string }>("koinoEnsureHandle"),
  setPrivacy: (input: { discoverable?: { name?: boolean; nickname?: boolean; email?: boolean }; messagePolicy?: "community" | "friends" }) =>
    call<{ discoverable: { name: boolean; nickname: boolean; email: boolean }; messagePolicy: "community" | "friends" }>("koinoSetPrivacy", input),
  findPeople: (input: { query?: string; suggestions?: boolean }) =>
    call<{ results: Person[] }>("koinoFindPeople", input),
  getPerson: (uid: string, groupId?: string) =>
    call<{ person: Person }>("koinoGetPerson", { uid, ...(groupId ? { groupId } : {}) }),
  friendRequest: (toUid: string, message?: string, originGroupId?: string) =>
    call<{ status: FriendStatus }>("koinoFriendRequest", {
      toUid,
      ...(message ? { message } : {}),
      ...(originGroupId ? { originGroupId } : {}),
    }),
  friendRespond: (fromUid: string, accept: boolean) =>
    call<{ status: FriendStatus | "declined" }>("koinoFriendRespond", { fromUid, accept }),
  friendCancel: (toUid: string) => call<{ status: "cancelled" }>("koinoFriendCancel", { toUid }),
  friendRemove: (friendUid: string) => call<{ status: "removed" }>("koinoFriendRemove", { friendUid }),
  blockUser: (uid: string, block: boolean, reason?: "harassment" | "spam" | "other") =>
    call<{ blocked: boolean }>("koinoBlockUser", { uid, block, ...(reason ? { reason } : {}) }),
  openDm: (toUid: string, originGroupId?: string) =>
    call<OpenDmResult>("koinoOpenDm", { toUid, ...(originGroupId ? { originGroupId } : {}) }),
  sendDm: (input: { threadId: string; text?: string; kind?: DmKind; meta?: DmMessage["meta"]; clientId?: string }) =>
    call<{ message: DmMessage }>("koinoSendDm", input),
  markDmRead: (threadId: string, lastMessageId?: string) =>
    call<{ ok: true }>("koinoMarkDmRead", { threadId, ...(lastMessageId ? { lastMessageId } : {}) }),
  deleteDmMessage: (threadId: string, messageId: string) =>
    call<{ ok: true }>("koinoDeleteDmMessage", { threadId, messageId }),
  deleteDmThread: (threadId: string) => call<{ ok: true }>("koinoDeleteDmThread", { threadId }),
  setDmFlags: (threadId: string, flags: { muted?: boolean; archived?: boolean }) =>
    call<{ ok: true }>("koinoSetDmFlags", { threadId, ...flags }),
  report: (input: {
    targetType: "dm_message" | "profile";
    targetUserId: string;
    threadId?: string;
    messageId?: string;
    reason: "harassment" | "spam" | "abuse" | "other";
    note?: string;
  }) => call<{ reportId: string; status: "open" }>("koinoReport", input),
};

export function clientId(): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}${random}`;
}
