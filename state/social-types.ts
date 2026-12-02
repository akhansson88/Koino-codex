import type { GroupImage } from "@/state/types";

export type FriendStatus = "pending_in" | "pending_out" | "friend";

export type FriendRow = {
  uid: string;
  pairId: string;
  status: FriendStatus;
  name: string;
  nickname: string;
  image?: GroupImage | null;
  requestMessage?: string;
  createdAt: string;
  updatedAt: string;
};

export type Person = {
  uid: string;
  name: string;
  nickname: string;
  image?: GroupImage | null;
  sharedCommunities: { id: string; name: string }[];
  mutualFriendsCount: number;
  friendStatus: "none" | "pending_in" | "pending_out" | "friend" | "blocked";
  canMessage: boolean;
  canRequest: boolean;
  messagePolicy: "community" | "friends";
  role?: { groupId: string; groupName: string; role: string };
};

export type DmKind = "text" | "verse" | "prayer" | "system";

export type DmMessage = {
  id: string;
  senderId: string;
  kind: DmKind;
  text?: string;
  createdAt: string;
  meta?: {
    reference?: string;
    text?: string;
    versionId?: string;
    requestTitle?: string;
    requestText?: string;
    groupId?: string;
  };
  deletedAt?: string;
  deletedBy?: string;
  clientId?: string;
  pending?: boolean;
  failed?: boolean;
};

export type DmThread = {
  id: string;
  members: Record<string, true>;
  createdAt: string;
  lastMessageAt?: string;
  lastMessageId?: string;
  lastMessage?: { kind: DmKind; text: string; senderId: string; at: string };
  originGroupId?: string;
  originGroupName?: string;
};

export type DmThreadRow = {
  threadId: string;
  otherUid: string;
  otherName: string;
  otherNickname: string;
  otherImage?: GroupImage | null;
  lastMessageAt?: string;
  preview?: string;
  lastMessageSenderId?: string;
  unreadCount?: number;
  muted?: boolean;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type DmOutboxItem = {
  threadId: string;
  clientId: string;
  text: string;
  kind: DmKind;
  meta?: DmMessage["meta"];
  queuedAt: string;
};

export type OpenDmResult = {
  threadId: string;
  canSend: boolean;
  friend: boolean;
  other: { otherUid: string; otherName: string; otherNickname: string; otherImage?: GroupImage | null };
  originGroupName?: string;
  sharedCommunities: { id: string; name: string }[];
};
