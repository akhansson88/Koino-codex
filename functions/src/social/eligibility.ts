export type MessagePolicy = "community" | "friends";

export type MessageEligibility = {
  blocked: boolean;
  friend: boolean;
  sharedCommunities: number;
  messagePolicy: MessagePolicy;
};

/** One place for the send/open rule, mirrored by the server callables. */
export function canMessage({ blocked, friend, sharedCommunities, messagePolicy }: MessageEligibility): boolean {
  if (blocked) return false;
  if (friend) return true;
  if (sharedCommunities === 0) return false;
  return messagePolicy !== "friends";
}

export type RequestEligibility = {
  blocked: boolean;
  sharedCommunities: number;
  discoverableByName: boolean;
  discoverableByNickname: boolean;
};

export function canRequestFriend({ blocked, sharedCommunities, discoverableByName, discoverableByNickname }: RequestEligibility): boolean {
  if (blocked) return false;
  return sharedCommunities > 0 || discoverableByName || discoverableByNickname;
}
