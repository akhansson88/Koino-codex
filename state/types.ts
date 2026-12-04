
export type Id = string;

export type User = {
  id: Id;
  name: string;
  image?: ProfileImage;
  createdAt: string;
};

export type GroupImage = {
  url: string;
  path: string;
  width: 512;
  height: 512;
  contentType: "image/webp";
  updatedAt: string;
  encryptedUri?: string;
  encryption?: import("@/state/supabase-storage").ImageEncryption;
};

export type ProfileImage = GroupImage;

/**
 * A recorded prayer or journal clip. The audio bytes live in a private Storage
 * bucket; only this small descriptor is written to Realtime Database.
 */
export type AudioClip = {
  id: string;
  path: string;
  durationMs: number;
  bytes: number;
  mime: "audio/mp4";
  /** 48 peak values as 96 lowercase hex characters. */
  peaks: string;
  createdAt: string;
};

export type Group = {
  id: Id;
  name: string;
  inviteCode: string;
  ownerId: Id;
  image?: GroupImage;
  createdAt: string;
  updatedAt: string;
  joinPolicy?: GroupJoinPolicy;
  joinApprovers?: GroupJoinApprovers;
  migrationPending?: boolean;
  migrationOwnerName?: string;
  migrationAwaitingApproval?: boolean;
};

export type GroupRole = "owner" | "leader" | "member";

/** Who may join by scanning the community QR. Absent means "approval". */
export type GroupJoinPolicy = "approval" | "open";

/** Who approves join requests for a private community. Absent means "owner". */
export type GroupJoinApprovers = "owner" | "owner_and_leaders";

/** The narrow preview the server returns for a scanned invite code. */
export type CommunityInvitePreview = {
  groupId: Id;
  name: string;
  joinPolicy: GroupJoinPolicy;
  joinApprovers: GroupJoinApprovers;
  memberCount: number;
  alreadyMember: boolean;
  requestStatus?: "pending" | "approved" | "rejected" | "closed";
};

export type Membership = {
  id: Id;
  userId: Id;
  groupId: Id;
  role: GroupRole;
  userName: string;
  image?: ProfileImage;
  createdAt: string;
};

export type GroupStatisticsDays = 7 | 30 | 90;

export type GroupStatisticsMoodBucket = {
  mood: number;
  count: number;
};

export type GroupStatisticsTrendPoint = {
  start: string;
  checkIns: number;
  posts: number;
  replies: number;
  prayers: number;
};

export type GroupStatisticsMember = {
  userId: Id;
  name: string;
  role: GroupRole;
  lastActiveAt: string | null;
  checkIns: number;
  posts: number;
  replies: number;
  prayers: number;
};

export type GroupStatisticsPlan = {
  id: Id;
  title: string;
  participants: number;
  completionRate: number;
};

export type GroupStatistics = {
  version: number;
  generatedAt: string;
  range: {
    days: GroupStatisticsDays;
    from: string;
    to: string;
    timeZone: string;
  };
  members: {
    total: number;
    leaders: number;
    active: number;
    joinedInRange: number;
  };
  checkIns: {
    total: number;
    uniqueMembers: number;
    rate: number;
    readTodayRate: number;
    mood: {
      average: number | null;
      distribution: GroupStatisticsMoodBucket[];
    };
  };
  posts: {
    total: number;
    uniqueAuthors: number;
    byKind: Record<string, number>;
  };
  replies: {
    total: number;
    uniqueAuthors: number;
  };
  prayers: {
    requests: number;
    answered: number;
    answeredRate: number;
    offered: number;
    uniqueMembers: number;
  };
  biblePlans: {
    active: number;
    participants: number;
    completionRate: number;
    plans: GroupStatisticsPlan[];
  };
  trend: {
    bucket: "day" | "week";
    points: GroupStatisticsTrendPoint[];
  };
  memberActivity: GroupStatisticsMember[];
  truncated: boolean;
};

export type ScriptureReference = {
  id?: Id;
  book?: string;
  chapter?: number;
  startVerse?: number;
  endVerse?: number;
  referenceText?: string;
  reference: string;
  text: string;
  translation?: string;
  contextBefore?: string;
  contextAfter?: string;
};

export type BibleVerse = ScriptureReference;

export type SavedVerse = ScriptureReference & {
  id: Id;
  savedAt: string;
  schema?: number;
  updatedAt?: string;
  note?: string;
  noteUpdatedAt?: string;
  collectionId?: Id | null;
  lastOpenedAt?: string;
};

export type BookmarkCollectionColor = "ember" | "clay" | "moss" | "rose" | "gold" | "violet";

export type BookmarkCollection = {
  id: Id;
  name: string;
  color: BookmarkCollectionColor;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type BibleRibbon = {
  id: Id;
  book: string;
  chapter: number;
  verse: number;
  label?: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
};

export type BookmarkTombstone = {
  bookmarkId: Id;
  deletedAt: string;
};

export type BiblePassageReference = {
  id?: Id;
  book?: string;
  chapter?: number;
  startVerse?: number;
  endVerse?: number;
  reference: string;
  translation?: string;
};

export type BibleHighlightColor = string;

export type BibleHighlightPaletteColor = {
  id: Id;
  hex: BibleHighlightColor;
  label: string;
  createdAt: string;
  updatedAt: string;
};

export type BibleHighlight = {
  id: Id;
  colorId?: Id;
  book: string;
  chapter: number;
  startVerse: number;
  endVerse: number;
  reference: string;
  translation?: string;
  color: BibleHighlightColor;
  createdAt: string;
  updatedAt: string;
};

export type BiblePlanPosition = {
  book: string;
  chapter: number;
  verse: number;
};

export type BiblePlanRange = {
  id: Id;
  displayReference: string;
  start: BiblePlanPosition;
  end: BiblePlanPosition;
};

export type BiblePlanDay = {
  dayNumber: number;
  ranges: BiblePlanRange[];
  scheduledDate?: string;
  completedAt?: string;
};

export type BiblePlanStatus = "saved" | "active" | "completed";
export type BiblePlanSource = "personal" | "group";

export type BiblePlan = {
  pausedAt?: string;
  id: Id;
  userId: Id;
  title: string;
  source: BiblePlanSource;
  status: BiblePlanStatus;
  startDate: string;
  dayCount: number;
  ranges: BiblePlanRange[];
  days: BiblePlanDay[];
  groupId?: Id;
  announcementId?: Id;
  templateId?: string;
  coverKey?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
};

export type GroupBiblePlanAnnouncement = {
  id: Id;
  groupId: Id;
  ownerId: Id;
  title: string;
  startDate: string;
  dayCount: number;
  ranges: BiblePlanRange[];
  days: BiblePlanDay[];
  templateId?: string;
  coverKey?: string;
  createdAt: string;
  updatedAt: string;
};

export type GroupBiblePlanParticipation = {
  userId?: Id;
  id: Id;
  announcementId: Id;
  completedDayNumbers: Record<string, true>;
  totalDays: number;
  joinedAt: string;
  updatedAt: string;
};

export type PostKind = "post" | "prayer_request";
export type LegacyPostKind = "reflection" | "prayer_moment" | "praise" | "update" | "scripture";
export type StoredPostKind = PostKind | LegacyPostKind;
export type EntryKind = StoredPostKind;
export type JournalEntryType = "reflection" | "prayer" | "answered_prayer" | "heart_checkin" | "scripture_note";
export type HeartMood = "peaceful" | "grateful" | "heavy" | "anxious" | "hopeful" | "tired";

export type GroupEventKind = "prayer_meeting" | "bible_study" | "community_event" | "other";
export type EventRsvpStatus = "going" | "maybe" | "declined";

export type GroupEvent = {
  id: Id;
  groupId: Id;
  userId: Id;
  kind: GroupEventKind;
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  timeZone?: string;
  location?: string;
  meetingUrl?: string;
  reminderMinutes: number[];
  createdAt: string;
  updatedAt: string;
};

export type EventRsvp = {
  id: Id;
  userId: Id;
  groupId: Id;
  eventId: Id;
  status: EventRsvpStatus;
  createdAt: string;
  updatedAt: string;
};

export type CheckIn = {
  id: Id;
  userId: Id;
  groupId: Id;
  dayKey?: string;
  mood: number;
  readToday: boolean;
  reflectionText: string;
  visibility: "private" | "group";
  verse?: BibleVerse;
  verses?: BibleVerse[];
  createdAt: string;
};

export type Post = {
  id: Id;
  userId: Id;
  groupId: Id;
  kind: StoredPostKind | "post";
  title?: string;
  body: string;
  verse?: BibleVerse;
  verses?: BibleVerse[];
  images?: string[];
  audio?: AudioClip;
  answeredAt?: string;
  answeredMarkedAt?: string;
  answeredUpdate?: string;
  createdAt: string;
};

export type PrayerSessionTargetType = "post" | "check_in" | "journal_entry" | "reply" | "user";
export type PrayerReactionTargetType = "post" | "check_in" | "reply";
export type PostReactionTargetType = "post" | "check_in";
export type PostReactionKind = "like";
export type ReplyTargetType = "post" | "check_in";
export type PrayerSession = {
  id: Id;
  userId: Id;
  targetType: PrayerSessionTargetType;
  targetId: Id;
  recipientUserId?: Id;
  startedAt: string;
  completedAt?: string;
  status: "completed" | "skipped";
};

export type PrayerNotification = {
  groupId?: Id;
  id: Id;
  userId: Id;
  recipientUserId: Id;
  targetType?: PrayerSessionTargetType;
  targetId?: Id;
  requestTitle?: string;
  startedAt: string;
  completedAt: string;
  durationSeconds: number;
  createdAt: string;
  readAt?: string;
};

export type ActivityNotification = {
  id: Id;
  type: "comment" | "mention" | "discussion_activity";
  reason: "owner" | "participant" | "mention";
  priority: "normal" | "high";
  bundleKey: string;
  actorUserId: Id;
  actorName: string;
  actorImage?: GroupImage;
  targetOwnerName: string;
  recipientUserId: Id;
  groupId: Id;
  targetType: ReplyTargetType;
  targetId: Id;
  replyId: Id;
  contentLabel: "post" | "prayer request" | "check-in";
  preview: string;
  createdAt: string;
  readAt?: string;
};

export type NotificationPreferences = {
  pushEnabled: boolean;
  ownContent: boolean;
  mentions: boolean;
  followedDiscussions: boolean;
  prayerActivity: boolean;
  eventReminders: boolean;
  dm: boolean;
  friendRequests: boolean;
  messagePreview: boolean;
};

export type PrayerReaction = {
  id: Id;
  userId: Id;
  targetType: PrayerReactionTargetType;
  targetId: Id;
  startedAt?: string;
  completedAt?: string;
  durationSeconds?: number;
  createdAt: string;
};

export type PostReaction = {
  id: Id;
  userId: Id;
  targetType: PostReactionTargetType;
  targetId: Id;
  kind: PostReactionKind;
  createdAt: string;
};

export type Reply = {
  mentionUserIds?: string[];
  id: Id;
  userId: Id;
  targetType: ReplyTargetType;
  targetId: Id;
  body: string;
  audio?: AudioClip;
  createdAt: string;
};

export type DiscussionFollow = {
  id: Id;
  userId: Id;
  targetType: ReplyTargetType;
  targetId: Id;
  createdAt: string;
};

export type JournalEntry = {
  id: Id;
  userId: Id;
  journalType?: JournalEntryType;
  title?: string;
  body: string;
  images?: string[];
  audio?: AudioClip;
  source: "manual" | "private_check_in";
  entryKind?: EntryKind;
  mood?: number;
  heartMood?: HeartMood;
  verse?: BibleVerse;
  verses?: BibleVerse[];
  passage?: BiblePassageReference;
  sharedPostId?: Id;
  sharedCheckInId?: Id;
  linkedCheckInId?: Id;
  linkedPrayerRequestId?: Id;
  isPrivate?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CheckInDailyClaim = {
  moderated?: boolean;
  dayKey: string;
  checkInId: Id;
  visibility: CheckIn["visibility"];
  status: "pending" | "committed";
  createdAt: number;
};

export type SupportIntent = {
  id: Id;
  userId: Id;
  amount: number;
  currency: "SEK";
  provider: "external_demo";
  providerReference: string;
  status: "created" | "confirmed";
  createdAt: string;
};

export type FastPhase = "scheduled" | "active" | "complete" | "ended";

export type FastMode =
  | "water"
  | "dry"
  | "until_1800"
  | "if_16_8"
  | "if_18_6"
  | "if_20_4"
  | "if_5_2"
  | "if_24_weekly"
  | "monk"
  | "daniel"
  | "custom";

export type FastVisibility = "private" | "group";

export type FastSchedule =
  | { kind: "continuous" }
  | { kind: "daily"; fastStart: string; fastEnd: string }
  | { kind: "weekly"; weekdays: number[]; startTime: string; durationHours: number }
  | { kind: "partial"; ruleSet: "daniel" };

/** One account-owned fast plan. Only the owner can read or write the record. */
export type Fast = {
  id: Id;
  userId: Id;
  startDate: string;
  durationDays: number;
  durationHours?: number;
  timeZone: string;
  startAt: string;
  endAt: string;
  status: "active" | "ended";
  alertEnabled: boolean;
  endedAt?: string;
  acknowledgedAt?: string;
  createdAt: string;
  updatedAt: string;
  mode: FastMode;
  schedule: FastSchedule;
  visibility: FastVisibility;
  groupId?: Id;
  sharedAt?: string;
  sourceGroupFastId?: Id;
  sourceUserId?: Id;
  safetyAcceptedAt?: string;
};

export type GroupFastParticipant = {
  userId: Id;
  joinedAt: string;
  personalFastId: Id;
};

/** A shared projection of one member's fast, readable by the active community. */
export type GroupFast = {
  id: Id;
  groupId: Id;
  userId: Id;
  mode: FastMode;
  schedule: FastSchedule;
  startDate: string;
  startAt: string;
  endAt: string;
  durationDays: number;
  durationHours?: number;
  timeZone: string;
  joinCutoffMs: number;
  participants?: Record<Id, GroupFastParticipant>;
  createdAt: string;
  updatedAt: string;
};

export type KoinoState = {
  authReady: boolean;
  /** True only for an account; a signed-out reader uses the device-local guest id. */
  isSignedIn: boolean;
  signOutIncomplete: boolean;
  profileReady: boolean;
  userGroupsReady: boolean;
  currentUserId?: Id;
  currentGroupId?: Id;
  journalShareGroupId?: Id;
  authEmail?: string;
  emailVerified: boolean;
  authError?: string;
  communityFeedError?: string;
  communityFeedGroupId?: Id;
  communityFeedOffline?: boolean;
  communityFeedReady: boolean;
  communityContentHasMore: boolean;
  communityContentLoadingMore: boolean;
  journalEntriesHasMore: boolean;
  journalEntriesLoadingMore: boolean;
  privateCheckInsReady: boolean;
  checkInDailyClaims: CheckInDailyClaim[];
  checkInDailyClaimsReady: boolean;
  prayerNotificationsHasMore: boolean;
  prayerNotificationsLoadingMore: boolean;
  users: User[];
  groups: Group[];
  groupMemberCounts: Record<Id, number>;
  memberships: Membership[];
  checkIns: CheckIn[];
  privateCheckIns: CheckIn[];
  posts: Post[];
  prayerSessions: PrayerSession[];
  prayerNotifications: PrayerNotification[];
  activityNotifications: ActivityNotification[];
  notificationPreferences: NotificationPreferences;
  groupEvents: GroupEvent[];
  eventRsvps: EventRsvp[];
  groupEventsReady: boolean;
  prayerReactions: PrayerReaction[];
  postReactions: PostReaction[];
  replies: Reply[];
  discussionFollows: DiscussionFollow[];
  journalEntries: JournalEntry[];
  savedVerses: SavedVerse[];
  bookmarkCollections: BookmarkCollection[];
  bibleRibbons: BibleRibbon[];
  bookmarksLoaded: boolean;
  bookmarkOutboxCount: number;
  fasts: Fast[];
  fastsReady: boolean;
  groupFasts: GroupFast[];
  groupFastsReady: boolean;
  bibleHighlights: BibleHighlight[];
  bibleHighlightColors: BibleHighlightPaletteColor[];
  biblePlans: BiblePlan[];
  groupBiblePlanAnnouncements: GroupBiblePlanAnnouncement[];
  groupBiblePlanParticipations: GroupBiblePlanParticipation[];
  groupBiblePlanParticipantIds: Record<Id, Id>;
  supportIntents: SupportIntent[];
};

export type FeedItem =
  | {
      type: "post";
      id: Id;
      userId: Id;
      groupId: Id;
      kind: EntryKind | "post";
      title?: string;
      body: string;
      verse?: BibleVerse;
      verses?: BibleVerse[];
      images?: string[];
      audio?: AudioClip;
      answeredAt?: string;
      answeredMarkedAt?: string;
      answeredUpdate?: string;
      createdAt: string;
    }
  | {
      type: "check_in";
      id: Id;
      userId: Id;
      groupId: Id;
      body: string;
      mood: number;
      readToday: boolean;
      verse?: BibleVerse;
      verses?: BibleVerse[];
      createdAt: string;
    };
