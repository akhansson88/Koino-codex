export type Obj = Record<string, any>;

export type ProfileRecord = {
  id?: string;
  name?: string;
  nickname?: string;
  email?: string | null;
  image?: unknown;
  discoverable?: {
    name?: boolean;
    nickname?: boolean;
    email?: boolean;
  };
  messagePolicy?: "community" | "friends";
  createdAt?: string;
  updatedAt?: string;
};

export type SearchIndexRecord = {
  uid: string;
  name: string;
  nameFold: string;
  nickname: string;
  image: unknown;
  communityIds: Record<string, true>;
  discoverable: {
    name: boolean;
    nickname: boolean;
    email: boolean;
  };
  tokens?: string[];
  updatedAt: string;
};

export type PersonSummary = {
  uid: string;
  name: string;
  nickname: string;
  image: unknown;
  sharedCommunities: { id: string; name: string }[];
  mutualFriendsCount: number;
  friendStatus: "none" | "pending_in" | "pending_out" | "friend" | "blocked";
  canMessage: boolean;
  canRequest: boolean;
  messagePolicy: "community" | "friends";
  role?: { groupId: string; groupName: string; role: string };
};

export type FriendStatus = "pending_in" | "pending_out" | "friend";

export type FriendshipStatus = "pending" | "accepted" | "declined" | "cancelled" | "removed";

export type DmKind = "text" | "verse" | "prayer" | "system";

export type DmMeta = {
  reference?: string;
  text?: string;
  versionId?: string;
  requestTitle?: string;
  requestText?: string;
  groupId?: string;
};
