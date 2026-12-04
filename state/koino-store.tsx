import { hydrateNotification } from "@/state/encryption/notifications";
import AsyncStorage from "@/state/encryption/local-storage";
import * as FirebaseAuth from "@firebase/auth";
import { httpsCallable } from "firebase/functions";
import type { User as FirebaseUser } from "@firebase/auth";
import * as FirebaseDatabase from "firebase/database";
import {
  equalTo,
  get,
  onValue,
  orderByChild,
  query,
  ref,
  remove,
  runTransaction,
  set,
  update,
} from "@/state/encryption/database";
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CheckInSubmissionError, checkInExistsForDay } from "@/state/check-ins";
import {
  fetchOlderFirebasePage,
  FIREBASE_PAGE_SIZE,
  firebaseRecords,
  mergeFirebaseRecords,
  recentFirebaseQuery,
} from "@/state/firebase-pagination";
import { markStartupMilestone } from "@/features/startup-performance";
import { biblePlanProgressUpdates, preserveBiblePlanProgress } from "@/state/bible-plan-progress";
import { addPlanDays, isPlanDate, rescheduleBiblePlan } from "@/state/bible-plan-schedule";
import { buildBiblePlanDays, completedDayNumbers, planCompletionStatus, todayDateKey } from "@/features/bible-plans";
import { eventDraftProblem, isGroupEventKind, normalizeEventReminderMinutes, sortGroupEvents } from "@/state/events";
import { normalizeFast, openFast } from "@/state/fasting";
import { buildFastPlan, fastPlanPhase } from "@/state/fasting-plan";
import { fastNeedsSafety } from "@/state/fasting-modes";
import { canJoinGroupFast, groupFastParticipant, groupFastProjection, participantCount, sortGroupFasts } from "@/state/group-fasting";
import { canonicalSavedVerseRecord, normalizeSavedVerseRecords, savedVerseIdentity, savedVerseNeedsCanonicalKey, savedVerseStorageId } from "@/state/saved-verses";
import { createBookmarkCollectionId, ribbonStorageId, sortBookmarkCollections, sortRibbons } from "@/state/bookmarks";
import { clearBookmarkCache, writeBookmarkCache } from "@/state/bookmark-cache";
import { bookmarkOutboxCount, clearBookmarkOutbox, flushBookmarkOutbox, writeBookmarkWrites } from "@/state/bookmark-outbox";
import { createSnapshotStore, useSelectedSnapshot, type SnapshotStore } from "@/state/selective-store";
import { createBibleHighlightMutations, type BibleHighlightChanges } from "@/state/store/bible-highlights";
import { roomImagePublicUrl, uploadRoomImage, uploadUserAvatar, userAvatarPublicUrl } from "@/state/supabase-storage";
import {
  ActivityNotification,
  AudioClip,
  BibleHighlight,
  BibleHighlightPaletteColor,
  CheckIn,
  CheckInDailyClaim,
  DiscussionFollow,
  BiblePlan,
  EventRsvp,
  Fast,
  FastMode,
  FastSchedule,
  GroupFast,
  GroupFastParticipant,
  GroupBiblePlanAnnouncement,
  GroupBiblePlanParticipation,
  GroupEvent,
  Group,
  GroupImage,
  Id,
  JournalEntry,
  KoinoState,
  BookmarkCollection,
  BibleRibbon,
  BiblePlanPosition,
  Membership,
  NotificationPreferences,
  Post,
  PostReaction,
  PrayerNotification,
  PrayerReaction,
  PrayerSession,
  Reply,
  SavedVerse,
  SupportIntent,
  User,
} from "@/state/types";
import { type CommunityPageAvailability, type CommunitySubmissionOutcome, type CommunitySubmissionRequest, type KoinoContextValue, type Profile, type Action } from "@/state/store/types";
import { auth, database, developmentMode, functions } from "@/state/store/firebase";
import { ensureProfile, createGroupForUser, joinGroupByInvite } from "@/state/store/profile-operations";
import { announceJoinRequestChange } from "@/state/community-join-requests";
import { readOnboardingProgress, registerForOnboarding, signInToKoino, writeOnboardingProgress } from "@/state/onboarding-progress";
import { sendVerificationEmail } from "@/state/send-verification-email";
import { social } from "@/state/social";
import {
  authMessage,
  asArray,
  now,
  defaultBibleHighlightColors,
  localDayKey,
  actionVerses,
  id,
  validPostContent,
  postSupportsTitle,
  prayerReactionId,
  postReactionId,
  isMatchingPrayerReaction,
  prayerSessionFromReaction,
  isBibleHighlightColor,
  normalizeHighlightColor,
  bibleReferenceStorageId,
  highlightColorLabel,
} from "@/state/store/helpers";
import {
  syncUserMembershipImage,
  localUriToArrayBuffer,
  deleteRoomStoragePath,
  profileAndMembershipImageUpdates,
  deleteUserAvatarStoragePath,
} from "@/state/store/image-operations";
import { appointGroupLeader, forgetResolvedInvite, leaveEncryptedGroup, removeGroupLeader, resolveCommunityInvite, rotateGroup, deleteEncryptedGroup, lockSession, sessionGeneration, setGroupJoinPolicy } from "@/state/encryption/session";
import { listenLegacyCommunities } from "@/state/encryption/migration";
import { displayableImage } from "@/state/image-values";
import { displayableText } from "@/state/display-values";
import { isPlaintextCheckIn, isPlaintextJournalEntry, isPlaintextPost, isPlaintextReply } from "@/state/content-values";
import { normalizePrayerNotification, normalizePrayerNotifications } from "@/state/prayer-notifications";
import { clearEncryptedImages } from "@/state/supabase-storage";
import { clearAudioCache, copyAudioForPrivate, copyAudioForShare, deleteAudioClip } from "@/state/audio-storage";
import { deleteFeedItemWithChildren } from "@/state/store/feed-operations";
import { normalizePostKind } from "@/state/product";
import {
  GUEST_USER_ID,
  applyGuestAction,
  emptyGuestData,
  readGuestData,
  writeGuestData,
  type GuestData,
} from "@/state/guest-data";

// Legacy records can still carry a retired encrypted object where an image URL
// used to be. Native Image views crash on that shape, so only a real URL is
// kept in state.
const withDisplayableImage = <T extends { image?: GroupImage }>(record: T): T => ({
  ...record,
  image: displayableImage(record.image),
});

// Names were encrypted in the same retired model. A ciphertext object used as a
// Text child, or passed to .trim()/.localeCompare(), crashes the app, so a name
// is only kept when it is a real string.
const withDisplayableMembership = (record: Membership): Membership => ({
  ...record,
  userName: displayableText(record.userName) ?? "",
  image: displayableImage(record.image),
});

const withDisplayableGroup = (record: Group): Group => ({
  ...record,
  name: displayableText(record.name) ?? "",
  image: displayableImage(record.image),
});

const normalizeProfile = (record: Profile): Profile => ({
  ...record,
  name: displayableText(record.name) ?? "",
  image: displayableImage(record.image),
});

// This boundary is injectable so its outcome/CAS behavior can be tested without
// initializing Firebase. It is used only by explicitly opted-in Community forms.
export async function runCommunityPostSubmission(
  action: Extract<Action, { type: "createPost" | "editPost" }> & { communitySubmission: CommunitySubmissionRequest },
  dependencies: {
    userId?: string;
    groupId?: string | null;
    isCurrent: () => boolean;
    transact: (path: string, change: (current: Post | null) => Post | undefined) => Promise<{ committed: boolean }>;
  },
): Promise<CommunitySubmissionOutcome> {
  const request = action.communitySubmission;
  const failed = (reason: NonNullable<CommunitySubmissionOutcome["reason"]>): CommunitySubmissionOutcome => ({
    status: request.previouslyUnknown ? "unknown" : "failure",
    reason,
  });
  // Stable logical comparison ignores object-property ordering, but preserves
  // passage order. Additional status/moderation fields are never overwritten.
  const canonical = (value: unknown): string => {
    const order = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(order);
      if (node && typeof node === "object") return Object.fromEntries(Object.entries(node)
        .filter(([, child]) => child !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, order(child)]));
      return node;
    };
    return JSON.stringify(order(value));
  };
  const editable = (post: Post) => ({
    kind: post.kind,
    title: post.title ?? null,
    body: post.body,
    verse: post.verse ?? null,
    verses: actionVerses(post),
    audio: post.audio ?? null,
  });
  const validId = (value: string) => /^[A-Za-z0-9_-]{1,160}$/.test(value);
  const verses = actionVerses(action).map((verse) => ({ ...verse }));
  if (!validId(request.attemptId) || !validId(request.groupId) || !request.userId
    || request.userId !== dependencies.userId || request.groupId !== dependencies.groupId
    || !Number.isFinite(Date.parse(request.createdAt)) || !validPostContent(
      action.kind,
      action.body,
      verses,
      action.type === "createPost" ? action.audio ?? undefined : action.audio === null ? undefined : action.audio ?? request.baseline?.audio,
    )) {
    return failed("precondition");
  }
  if (!dependencies.isCurrent()) return failed("session");
  const baseline = request.baseline ? { ...request.baseline, verses: actionVerses(request.baseline).map((verse) => ({ ...verse })) } : undefined;
  if (action.type === "editPost" && (!validId(action.id) || !baseline || baseline.id !== action.id
    || baseline.userId !== request.userId || baseline.groupId !== request.groupId)) {
    return failed("precondition");
  }
  const postId = action.type === "createPost" ? request.attemptId : action.id;
  const desired: Post = {
    id: postId,
    userId: request.userId,
    groupId: request.groupId,
    kind: action.kind,
    body: action.body.trim(),
    ...(postSupportsTitle(action.kind) && action.title?.trim() ? { title: action.title.trim() } : {}),
    ...(action.type === "createPost" && action.audio ? { audio: action.audio } : {}),
    ...(verses[0] ? { verse: verses[0], verses } : {}),
    createdAt: action.type === "editPost" ? baseline!.createdAt : request.createdAt,
  };
  let conflict = false;
  let proposed = false;
  let sessionChanged = false;
  try {
    const result = await dependencies.transact(`posts/${request.groupId}/${postId}`, (current) => {
      if (!dependencies.isCurrent()) {
        sessionChanged = true;
        return undefined;
      }
      if (!current) {
        if (action.type === "createPost") {
          proposed = true;
          return desired;
        }
        conflict = true;
        return undefined;
      }
      if (current.id !== postId || current.userId !== request.userId || current.groupId !== request.groupId
        || current.createdAt !== desired.createdAt) {
        conflict = true;
        return undefined;
      }
      const next = action.type === "createPost" ? desired : { ...current, kind: desired.kind, body: desired.body };
      if (action.type === "editPost") {
        if (action.audio !== undefined) {
          if (action.audio) next.audio = action.audio;
          else delete next.audio;
        }
        if (postSupportsTitle(action.kind) && action.title !== undefined) {
          if (desired.title) next.title = desired.title;
          else delete next.title;
        }
        if (verses[0]) {
          next.verse = verses[0];
          next.verses = verses;
        } else {
          delete next.verse;
          delete next.verses;
        }
      }
      if (canonical(editable(current)) === canonical(editable(next))) {
        // Returning the record (rather than aborting or trusting a cache read)
        // requires an acknowledged transaction even after an uncertain retry.
        proposed = true;
        return current;
      }
      if (action.type === "editPost" && canonical(editable(current)) === canonical(editable(baseline!))) {
        proposed = true;
        return next;
      }
      conflict = true;
      return undefined;
    });
    if (sessionChanged || !dependencies.isCurrent()) return { status: "unknown", reason: "session" };
    if (result.committed && proposed && !conflict) {
      if (action.type === "editPost" && action.audio === null && baseline?.audio) {
        void deleteAudioClip(baseline.audio);
      }
      return { status: "success" };
    }
    return failed("conflict");
  } catch (error) {
    if (sessionChanged || !dependencies.isCurrent()) return { status: "unknown", reason: "session" };
    const errorCode = (error as { code?: unknown } | null)?.code;
    const code = String(errorCode ?? "").toLowerCase().replace(/_/g, "-").split("/").at(-1);
    // RTDB 1.1.2 transactions can reject with an uncoded Error("permission_denied").
    // Match only that verified shape; arbitrary transport messages stay uncertain.
    const sdkPermissionDenied = errorCode === undefined && error instanceof Error && error.message === "permission_denied";
    if (sdkPermissionDenied || code === "permission-denied" || code === "invalid-argument" || code === "invalid-data") return failed("rejected");
    // A transport/adapter error may arrive after a committed write. Retain the
    // same immutable attempt for reconciliation; never claim it did not save.
    return { status: "unknown", reason: "transport" };
  }
}

function reportCommunitySubmission(request: CommunitySubmissionRequest, outcome: CommunitySubmissionOutcome) {
  try { request.report(outcome); } catch { /* A form callback must not change dispatch error behavior. */ }
}

export function journalEntryFromPost(post: Post, timestamp: string): JournalEntry {
  const kind = normalizePostKind(post.kind);
  return {
    id: id("journal"),
    userId: post.userId,
    journalType: kind === "prayer_request" ? "prayer" : "reflection",
    ...(post.title?.trim() ? { title: post.title.trim() } : {}),
    body: post.body,
    ...(post.audio ? { audio: post.audio } : {}),
    source: "manual",
    entryKind: kind,
    isPrivate: true,
    ...(post.verse ? { verse: post.verse } : {}),
    ...(post.verses?.length ? { verses: post.verses } : {}),
    createdAt: post.createdAt,
    updatedAt: timestamp,
  };
}

function resolveMentionIds(body: string, members: Membership[]) {
  const tokens = new Set(Array.from(body.matchAll(/@([\p{L}\p{N}_-]+)/gu), (match) => match[1].toLocaleLowerCase()));
  const ids = new Set<string>();
  for (const token of tokens) {
    const matches = members.filter((member) => { const name = member.userName.trim().toLocaleLowerCase(); return [name.replace(/\s+/g, "_"), name.split(/\s+/)[0]].includes(token); });
    if (matches.length === 1) ids.add(matches[0].userId);
  }
  return [...ids];
}
const pendingCheckInKeys = new Set<string>();

const CHECK_IN_CLAIM_RECOVERY_MS = 2 * 60 * 1000;

function checkInClaimPath(userId: string, groupId: string, dayKey: string) {
  return `checkInDailyClaims/${userId}/${groupId}/${dayKey}`;
}

async function releaseCheckInClaim(userId: string, groupId: string, dayKey: string, checkInId: string) {
  await runTransaction(
    ref(database, checkInClaimPath(userId, groupId, dayKey)),
    (current: CheckInDailyClaim | null) => current?.checkInId === checkInId && current.status === "pending" ? null : undefined,
  );
}

function releaseDeletedCheckInClaim(userId: string, groupId: string, dayKey: string, checkInId: string) {
  return runTransaction(
    ref(database, checkInClaimPath(userId, groupId, dayKey)),
    (current: CheckInDailyClaim | null) => current?.checkInId === checkInId && !current.moderated ? null : undefined,
  );
}

async function commitCheckInClaim(userId: string, groupId: string, dayKey: string, checkInId: string) {
  const claimRef = ref(database, checkInClaimPath(userId, groupId, dayKey));
  const claim = (await get(claimRef)).val() as CheckInDailyClaim | null;
  if (claim?.checkInId !== checkInId || claim.status === "committed") return;
  if (claim.status !== "pending") return;

  try {
    await set(claimRef, { ...claim, status: "committed" });
  } catch (error) {
    const latest = (await get(claimRef)).val() as CheckInDailyClaim | null;
    if (latest?.checkInId !== checkInId || latest.status !== "committed") throw error;
  }
}

async function claimCheckInDay(
  userId: string,
  groupId: string,
  dayKey: string,
  claim: CheckInDailyClaim,
) {
  const claimRef = ref(database, checkInClaimPath(userId, groupId, dayKey));
  const create = await runTransaction(
    claimRef,
    (current: CheckInDailyClaim | null) => current ? undefined : claim,
  );
  if (create.committed) return;

  const existing = create.snapshot.val() as CheckInDailyClaim | null;
  if (!existing) throw new CheckInSubmissionError("in_progress");
  if (existing.moderated) throw new CheckInSubmissionError("already_submitted");

  const existingPath = existing.visibility === "group"
    ? `checkIns/${groupId}/${existing.checkInId}`
    : `privateCheckIns/${userId}/${existing.checkInId}`;
  const existingRecord = await get(ref(database, existingPath));
  if (existingRecord.exists()) {
    if (existing.status === "pending") {
      await commitCheckInClaim(userId, groupId, dayKey, existing.checkInId).catch(() => undefined);
    }
    throw new CheckInSubmissionError("already_submitted");
  }
  if (existing.status === "committed") {
    const cleanup = await releaseDeletedCheckInClaim(userId, groupId, dayKey, existing.checkInId);
    if (!cleanup.committed) throw new CheckInSubmissionError("in_progress");
    const retry = await runTransaction(claimRef, (current: CheckInDailyClaim | null) => current ? undefined : claim);
    if (!retry.committed) throw new CheckInSubmissionError("in_progress");
    return;
  }
  if (existing.status !== "pending") throw new CheckInSubmissionError("in_progress");

  const claimAge = Date.now() - existing.createdAt;
  if (Number.isFinite(claimAge) && claimAge < CHECK_IN_CLAIM_RECOVERY_MS) {
    throw new CheckInSubmissionError("in_progress");
  }

  const cleanup = await runTransaction(
    claimRef,
    (current: CheckInDailyClaim | null) =>
      current?.checkInId === existing.checkInId && current.status === "pending" && current.createdAt === existing.createdAt ? null : undefined,
  );
  if (!cleanup.committed) throw new CheckInSubmissionError("in_progress");

  const retry = await runTransaction(
    claimRef,
    (current: CheckInDailyClaim | null) => current ? undefined : claim,
  );
  if (!retry.committed) throw new CheckInSubmissionError("in_progress");
}

const pendingPrayerCompletionKeys = new Set<string>();

const pendingSavedVerseMigrationKeys = new Set<string>();

const passwordResetUrl = "https://koino-codex.firebaseapp.com/reset-password";


const noCommunityPages: CommunityPageAvailability = {
  checkIns: false,
  posts: false,
  replies: false,
  prayerReactions: false,
  postReactions: false,
};

const defaultNotificationPreferences: NotificationPreferences = {
  pushEnabled: true,
  ownContent: true,
  mentions: true,
  followedDiscussions: true,
  prayerActivity: true,
  eventReminders: true,
  dm: true,
  friendRequests: true,
  messagePreview: true,
};

const KoinoContext = createContext<KoinoContextValue | null>(null);

const KoinoSnapshotContext = createContext<SnapshotStore<KoinoState> | null>(null);

const KoinoActionsContext = createContext<Pick<KoinoContextValue, "dispatch" | "getAuthToken"> | null>(null);

export function useKoinoSelector<Value>(selector: (state: KoinoState) => Value): Value {
  const store = useContext(KoinoSnapshotContext);
  if (!store) throw new Error("useKoinoSelector must be used inside KoinoProvider");
  return useSelectedSnapshot(store, selector);
}

export function useKoinoActions() {
  const actions = useContext(KoinoActionsContext);
  if (!actions) throw new Error("useKoinoActions must be used inside KoinoProvider");
  return actions;
}

export function useKoinoFields<const Keys extends readonly (keyof KoinoState)[]>(keys: Keys): Pick<KoinoState, Keys[number]> {
  const key = keys.join("|");
  const previous = useRef<Pick<KoinoState, Keys[number]> | null>(null);
  const selector = useCallback((state: KoinoState) => {
    if (previous.current && keys.every((field) => Object.is((previous.current as KoinoState)[field], state[field]))) {
      return previous.current;
    }
    const next = Object.fromEntries(keys.map((field) => [field, state[field]])) as Pick<KoinoState, Keys[number]>;
    previous.current = next;
    return next;
  }, [key]);
  return useKoinoSelector(selector);
}

export function KoinoProvider({ children }: PropsWithChildren) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [signOutIncomplete, setSignOutIncomplete] = useState(false);
  const signOutPending = useRef(false);
  const [profileReady, setProfileReady] = useState(false);
  const [userGroupsReady, setUserGroupsReady] = useState(false);
  const [profileSnapshotReady, setProfileSnapshotReady] = useState(false);
  const [userGroupsSnapshotReady, setUserGroupsSnapshotReady] = useState(false);
  const [personalHistoryUid, setPersonalHistoryUid] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const communitySubmissionScopeRef = useRef({ userId: firebaseUser?.uid, groupId: profile?.currentGroupId });
  communitySubmissionScopeRef.current = { userId: firebaseUser?.uid, groupId: profile?.currentGroupId };
  const [encryptedGroups, setGroups] = useState<Group[]>([]);
  const [encryptedUserMemberships, setUserMemberships] = useState<Membership[]>([]);
  const [legacyGroups, setLegacyGroups] = useState<Group[]>([]);
  const [legacyMemberships, setLegacyMemberships] = useState<Membership[]>([]);
  const [legacyCommunitiesReady, setLegacyCommunitiesReady] = useState(false);
  const [groupMemberCounts, setGroupMemberCounts] = useState<Record<Id, number>>({});
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [privateCheckIns, setPrivateCheckIns] = useState<CheckIn[]>([]);
  const [privateCheckInsReady, setPrivateCheckInsReady] = useState(false);
  const [checkInDailyClaims, setCheckInDailyClaims] = useState<CheckInDailyClaim[]>([]);
  const [checkInDailyClaimsReady, setCheckInDailyClaimsReady] = useState(false);
  const [posts, setPosts] = useState<KoinoState["posts"]>([]);
  const [prayerSessions, setPrayerSessions] = useState<PrayerSession[]>([]);
  const [prayerNotifications, setPrayerNotifications] = useState<PrayerNotification[]>([]);
  const [activityNotifications, setActivityNotifications] = useState<ActivityNotification[]>([]);
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(defaultNotificationPreferences);
  const [prayerReactions, setPrayerReactions] = useState<PrayerReaction[]>([]);
  const [postReactions, setPostReactions] = useState<PostReaction[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [discussionFollows, setDiscussionFollows] = useState<DiscussionFollow[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [savedVerses, setSavedVerses] = useState<SavedVerse[]>([]);
  const [bookmarkCollections, setBookmarkCollections] = useState<BookmarkCollection[]>([]);
  const [bibleRibbons, setBibleRibbons] = useState<BibleRibbon[]>([]);
  const [bookmarksLoaded, setBookmarksLoaded] = useState(false);
  const [bookmarkTombstones, setBookmarkTombstones] = useState<Record<string, string>>({});
  const bookmarkTombstonesRef = useRef<Record<string, string>>({});
  const [bookmarkOutboxCountState, setBookmarkOutboxCountState] = useState(0);
  const databaseConnectedRef = useRef(true);
  const [fasts, setFasts] = useState<Fast[]>([]);
  const [fastsReady, setFastsReady] = useState(false);
  const [bibleHighlights, setBibleHighlights] = useState<BibleHighlight[]>([]);
  const [groupEvents, setGroupEvents] = useState<GroupEvent[]>([]);
  const [eventRsvps, setEventRsvps] = useState<EventRsvp[]>([]);
  const [groupEventsReady, setGroupEventsReady] = useState(false);
  const [groupFasts, setGroupFasts] = useState<GroupFast[]>([]);
  const [groupFastsReady, setGroupFastsReady] = useState(false);
  const bibleHighlightMutationsRef = useRef<ReturnType<typeof createBibleHighlightMutations> | null>(null);
  const bibleHighlightUserRef = useRef<string | undefined>(undefined);
  if (!bibleHighlightMutationsRef.current) bibleHighlightMutationsRef.current = createBibleHighlightMutations(setBibleHighlights);
  const [bibleHighlightColors, setBibleHighlightColors] = useState<BibleHighlightPaletteColor[]>([]);
  const [biblePlans, setBiblePlans] = useState<BiblePlan[]>([]);
  const [groupBiblePlanAnnouncements, setGroupBiblePlanAnnouncements] = useState<GroupBiblePlanAnnouncement[]>([]);
  const [groupBiblePlanParticipations, setGroupBiblePlanParticipations] = useState<GroupBiblePlanParticipation[]>([]);
  const [groupBiblePlanParticipantIds, setGroupBiblePlanParticipantIds] = useState<Record<Id, Id>>({});
  const [supportIntents, setSupportIntents] = useState<SupportIntent[]>([]);
  const [authError, setAuthError] = useState<string>();
  const authActionPending = useRef(false);
  const onboardingCreatePending = useRef(false);
  const [communityFeedError, setCommunityFeedError] = useState<string>();
  const [communityFeedGroupId, setCommunityFeedGroupId] = useState<Id>();
  const [communityFeedOffline, setCommunityFeedOffline] = useState<boolean>();
  const [communityFeedReady, setCommunityFeedReady] = useState(false);
  const [communityPageAvailability, setCommunityPageAvailability] = useState<CommunityPageAvailability>(noCommunityPages);
  const [communityContentLoadingMore, setCommunityContentLoadingMore] = useState(false);
  const [journalEntriesHasMore, setJournalEntriesHasMore] = useState(false);
  const [journalEntriesLoadingMore, setJournalEntriesLoadingMore] = useState(false);
  const [privateCheckInsHasMore, setPrivateCheckInsHasMore] = useState(false);
  const [prayerNotificationsHasMore, setPrayerNotificationsHasMore] = useState(false);
  const [prayerNotificationsLoadingMore, setPrayerNotificationsLoadingMore] = useState(false);
  const olderJournalEntriesRef = useRef<JournalEntry[]>([]);
  const olderPrivateCheckInsRef = useRef<CheckIn[]>([]);
  const olderPrayerNotificationsRef = useRef<PrayerNotification[]>([]);
  const [moderationState, setModerationState] = useState<{ groupId: string; targets: Record<string, Record<string, unknown>> }>();
  const olderCheckInsRef = useRef<CheckIn[]>([]);
  const olderPostsRef = useRef<Post[]>([]);
  const olderRepliesRef = useRef<Reply[]>([]);
  const olderPrayerReactionsRef = useRef<PrayerReaction[]>([]);
  const olderPostReactionsRef = useRef<PostReaction[]>([]);
  const userMemberships = useMemo(() => [...legacyMemberships.filter((legacy) => !encryptedUserMemberships.some((member) => member.groupId === legacy.groupId)), ...encryptedUserMemberships], [legacyMemberships, encryptedUserMemberships]);
  const groups = useMemo(() => [...legacyGroups.filter((legacy) => !encryptedUserMemberships.some((member) => member.groupId === legacy.id)), ...encryptedGroups], [legacyGroups, encryptedGroups, encryptedUserMemberships]);
  const membershipGroupIds = useMemo(() => [...new Set(encryptedUserMemberships.map((item) => item.groupId))].sort(), [encryptedUserMemberships]);
  const membershipGroupKey = JSON.stringify(membershipGroupIds);
  const currentGroupEncrypted = Boolean(profile?.currentGroupId && userGroupsSnapshotReady && encryptedUserMemberships.some((member) => member.groupId === profile.currentGroupId));
  const currentGroupMigrationPending = Boolean(profile?.currentGroupId && !currentGroupEncrypted && legacyMemberships.some((member) => member.groupId === profile.currentGroupId));
  const journalShareGroupId = firebaseUser && profileSnapshotReady && userGroupsSnapshotReady && profile?.id === firebaseUser.uid
    && encryptedUserMemberships.some((member) => member.userId === firebaseUser.uid && member.groupId === profile.currentGroupId)
    ? profile.currentGroupId ?? undefined
    : undefined;
  const journalShareGroupRef = useRef(journalShareGroupId);
  journalShareGroupRef.current = journalShareGroupId;

  const clearUserSession = useCallback(() => {
    const clearingUid = auth.currentUser?.uid;
    if (clearingUid) {
      void clearBookmarkCache(clearingUid);
      void clearBookmarkOutbox(clearingUid);
    }
    setFirebaseUser(null);
    setProfile(null);
    setProfileReady(true);
    setUserGroupsReady(true);
    setProfileSnapshotReady(false);
    setUserGroupsSnapshotReady(false);
    setGroups([]);
    setUserMemberships([]);
    setLegacyGroups([]);
    setLegacyMemberships([]);
    setLegacyCommunitiesReady(false);
    setPersonalHistoryUid(null);
    setGroupMemberCounts({});
    setMemberships([]);
    setCheckIns([]);
    setPrivateCheckIns([]);
    setPrivateCheckInsReady(true);
    setCheckInDailyClaims([]);
    setCheckInDailyClaimsReady(true);
    setPosts([]);
    setPrayerSessions([]);
    setPrayerNotifications([]);
    setActivityNotifications([]);
    setNotificationPreferences(defaultNotificationPreferences);
    setPrayerReactions([]);
    setPostReactions([]);
    setReplies([]);
    setDiscussionFollows([]);
    setJournalEntries([]);
    setSavedVerses([]);
    setBookmarkCollections([]);
    setBibleRibbons([]);
    setBookmarksLoaded(false);
    setBookmarkTombstones({});
    bookmarkTombstonesRef.current = {};
    setBookmarkOutboxCountState(0);
    databaseConnectedRef.current = true;
    setFasts([]);
    setFastsReady(true);
    setBibleHighlights([]);
    setGroupEvents([]);
    setEventRsvps([]);
    setGroupEventsReady(false);
    setGroupFasts([]);
    setGroupFastsReady(false);
    bibleHighlightMutationsRef.current?.dispose();
    bibleHighlightMutationsRef.current = createBibleHighlightMutations(setBibleHighlights);
    setBibleHighlightColors([]);
    setBiblePlans([]);
    setGroupBiblePlanAnnouncements([]);
    setGroupBiblePlanParticipations([]);
    setGroupBiblePlanParticipantIds({});
    setSupportIntents([]);
    setCommunityFeedError(undefined);
    setCommunityFeedGroupId(undefined);
    setCommunityFeedOffline(undefined);
    setCommunityFeedReady(true);
    setCommunityPageAvailability(noCommunityPages);
    setCommunityContentLoadingMore(false);
    setJournalEntriesHasMore(false);
    setJournalEntriesLoadingMore(false);
    setPrivateCheckInsHasMore(false);
    setPrayerNotificationsHasMore(false);
    setPrayerNotificationsLoadingMore(false);
    olderJournalEntriesRef.current = [];
    olderPrivateCheckInsRef.current = [];
    olderPrayerNotificationsRef.current = [];
    olderCheckInsRef.current = [];
    olderPostsRef.current = [];
    olderRepliesRef.current = [];
    olderPrayerReactionsRef.current = [];
    olderPostReactionsRef.current = [];
  }, []);

  // A verification link is opened outside the app, so the signed-in User object
  // and its token still say unverified until Auth is read again.
  const refreshVerifiedEmail = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    if (current.emailVerified) await current.getIdToken(true);
    if (auth.currentUser === current) setEmailVerified(current.emailVerified);
    return current.emailVerified;
  }, []);

  const guestDataRef = useRef<GuestData | null>(null);
  const guestLoadGeneration = useRef(0);

  const applyGuestData = useCallback((data: GuestData) => {
    setJournalEntries(data.journalEntries);
    setSavedVerses(data.savedVerses);
    setBookmarkCollections(data.bookmarkCollections);
    setBibleRibbons(data.bibleRibbons);
    setBibleHighlights(data.bibleHighlights);
    setBibleHighlightColors(data.bibleHighlightColors);
    setBiblePlans(data.biblePlans);
    setFasts(data.fasts);
    setBookmarksLoaded(true);
    setFastsReady(true);
  }, []);

  // A signed-out reader keeps every private record on this device. The guest
  // records are loaded only when no account owns the session, so signing in
  // still shows the account's own journal, bookmarks and plans.
  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser) {
      if (guestDataRef.current) {
        // Never show a previous guest's private records inside an account.
        guestDataRef.current = null;
        setJournalEntries([]);
        setSavedVerses([]);
        setBookmarkCollections([]);
        setBibleRibbons([]);
        setBibleHighlights([]);
        setBibleHighlightColors([]);
        setBiblePlans([]);
        setFasts([]);
        setBookmarksLoaded(false);
        setFastsReady(false);
      }
      guestLoadGeneration.current += 1;
      return;
    }
    let active = true;
    const generation = ++guestLoadGeneration.current;
    void readGuestData().then((data) => {
      if (!active || generation !== guestLoadGeneration.current || auth.currentUser) return;
      guestDataRef.current = data;
      applyGuestData(data);
    });
    return () => {
      active = false;
    };
  }, [applyGuestData, authReady, firebaseUser?.uid]);

  useEffect(() => {
    let previousUserId: string | undefined;
    return FirebaseAuth.onAuthStateChanged(auth, (user) => {
      if (user && user.uid !== previousUserId) {
        // An auth replacement can skip the signed-out callback, even in the same group.
        if (previousUserId) clearUserSession();
        setProfileReady(false);
        setUserGroupsReady(false);
      }
      previousUserId = user?.uid;
      setFirebaseUser(user);
      setEmailVerified(user?.emailVerified ?? false);
      // The persisted user keeps its old verification flag across restarts.
      if (user && !user.emailVerified) void refreshVerifiedEmail().catch(() => undefined);
      setAuthReady(true);
      setSignOutIncomplete(false);
      markStartupMilestone("authReady", user ? "signed-in" : "signed-out");
      setAuthError(undefined);

      if (!user) {
        markStartupMilestone("profileReady", "signed-out");
        markStartupMilestone("userGroupsReady", "signed-out");
        clearUserSession();
      }

    });
  }, [clearUserSession, refreshVerifiedEmail]);

  useEffect(() => {
    if (bibleHighlightUserRef.current === firebaseUser?.uid) return;
    bibleHighlightUserRef.current = firebaseUser?.uid;
    bibleHighlightMutationsRef.current?.dispose();
    bibleHighlightMutationsRef.current = createBibleHighlightMutations(setBibleHighlights);
    setBibleHighlights([]);
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseUser || !emailVerified) return;

    setProfileReady(false);
    setProfileSnapshotReady(false);
    setProfile(null);
    let active = true;
    const profileRef = ref(database, `profiles/${firebaseUser.uid}`);
    const unsubscribe = onValue(
      profileRef,
      async (snapshot) => {
        if (!active) return;
        if (!snapshot.exists()) {
          try {
            // A verified pending signup is completed by the server; legacy
            // accounts without a queue still get their local profile repaired.
            const queue = await FirebaseDatabase.get(
              FirebaseDatabase.ref(database, `signupGuard/verificationQueue/${firebaseUser.uid}`),
            );
            if (queue.exists()) await social.completeSignup();
            else await ensureProfile(firebaseUser);
          } catch (error) {
            if (!active) return;
            setAuthError(authMessage(error));
            setProfileSnapshotReady(false);
            setProfileReady(true);
            markStartupMilestone("profileReady", "error");
          }
          return;
        }

        const nextProfile = snapshot.val() as Profile;
        setProfile(normalizeProfile(nextProfile));
        setProfileSnapshotReady(true);
        setProfileReady(true);
        if (!nextProfile.nickname) void social.ensureHandle().catch(() => undefined);
        markStartupMilestone("profileReady");
      },
      (error) => {
        if (!active) return;
        setAuthError(authMessage(error));
        setProfileSnapshotReady(false);
        setProfileReady(true);
        markStartupMilestone("profileReady", "error");
      },
    );

    return () => { active = false; unsubscribe(); };
  }, [firebaseUser, emailVerified]);

  useEffect(() => {
    if (!firebaseUser) return;
    setLegacyCommunitiesReady(false);
    setLegacyGroups([]);
    setLegacyMemberships([]);
    return listenLegacyCommunities(firebaseUser.uid, (snapshot) => {
      setLegacyMemberships(snapshot.memberships.map(withDisplayableMembership));
      setLegacyGroups(snapshot.groups.map(withDisplayableGroup));
      setLegacyCommunitiesReady(snapshot.ready);
    }, () => {
      // Missing legacy access must never be interpreted as leaving a community.
      setLegacyCommunitiesReady(false);
    });
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseUser) return;

    setUserGroupsReady(false);
    setUserGroupsSnapshotReady(false);
    setUserMemberships([]);
    let active = true;
    const userGroupsRef = ref(database, `userGroups/${firebaseUser.uid}`);
    const unsubscribe = onValue(
      userGroupsRef,
      (snapshot) => {
        if (!active) return;
        setUserMemberships(asArray<Membership>(snapshot.val()).map(withDisplayableMembership));
        setUserGroupsReady(true);
        setUserGroupsSnapshotReady(true);
        markStartupMilestone("userGroupsReady");
      },
      (error) => {
        if (!active) return;
        setAuthError(authMessage(error));
        setUserGroupsSnapshotReady(false);
        setUserGroupsReady(true);
        markStartupMilestone("userGroupsReady", "error");
      },
    );

    return () => { active = false; unsubscribe(); };
  }, [firebaseUser]);

  useEffect(() => {
    if (!firebaseUser) return;

    if (membershipGroupIds.length === 0) {
      setGroups([]);
      return;
    }

    const groupById = new Map<Id, Group>();
    let active = true;
    const syncGroups = () => {
      setGroups(
        Array.from(groupById.values()).sort((a, b) => {
          const createdOrder = Date.parse(a.createdAt) - Date.parse(b.createdAt);
          return createdOrder || (a.name ?? "").localeCompare(b.name ?? "");
        }),
      );
    };

    const unsubs = membershipGroupIds.map((groupId) =>
      onValue(ref(database, `groups/${groupId}`), (snapshot) => {
        if (!active) return;
        if (snapshot.exists()) {
          groupById.set(groupId, withDisplayableGroup(snapshot.val() as Group));
        } else {
          groupById.delete(groupId);
        }
        syncGroups();
      }),
    );

    return () => { active = false; unsubs.forEach((unsubscribe) => unsubscribe()); };
  }, [firebaseUser?.uid, membershipGroupKey]);

  useEffect(() => {
    if (!firebaseUser) return;

    if (membershipGroupIds.length === 0) {
      setGroupMemberCounts({});
      return;
    }

    const counts = Object.fromEntries(membershipGroupIds.filter((groupId) => groupId !== profile?.currentGroupId).map((groupId) => [groupId, 0])) as Record<Id, number>;
    let active = true;

    const syncCounts = () => {
      setGroupMemberCounts((current) => {
        const next = Object.fromEntries(membershipGroupIds.map((groupId) =>
          [groupId, groupId === profile?.currentGroupId ? current[groupId] ?? 0 : counts[groupId]],
        ));
        return Object.keys(current).length === membershipGroupIds.length &&
          membershipGroupIds.every((groupId) => current[groupId] === next[groupId]) ? current : next;
      });
    };
    syncCounts();

    const unsubs = membershipGroupIds.filter((groupId) => groupId !== profile?.currentGroupId).map((groupId) =>
      onValue(ref(database, `groupMembers/${groupId}`), (snapshot) => {
        if (!active) return;
        counts[groupId] = Object.keys(snapshot.val() ?? {}).length;
        syncCounts();
      }),
    );

    return () => { active = false; unsubs.forEach((unsubscribe) => unsubscribe()); };
  }, [firebaseUser?.uid, membershipGroupKey, profile?.currentGroupId]);

  useEffect(() => {
    // A failed/deferred decryption is not evidence that the user left a group.
    // Only successful server snapshots may repair the selected group.
    if (!firebaseUser || !profileSnapshotReady || !userGroupsSnapshotReady || !legacyCommunitiesReady) return;

    const joinedGroupIds = userMemberships.map((membership) => membership.groupId);
    if (profile?.currentGroupId && !joinedGroupIds.includes(profile.currentGroupId)) {
      let active = true;
      const selectedGroupId = profile.currentGroupId;
      void (async () => {
        try {
          // Admission removes the pending marker and creates the encrypted
          // membership atomically, but its decoded listener can arrive later.
          // Confirm server absence before changing the selected community.
          const membership = await FirebaseDatabase.get(FirebaseDatabase.ref(database, `encryptedData/userGroups/${firebaseUser.uid}/${selectedGroupId}`));
          if (!active || auth.currentUser?.uid !== firebaseUser.uid || membership.exists()) return;
          await update(ref(database, `profiles/${firebaseUser.uid}`), { currentGroupId: joinedGroupIds[0] ?? null });
        } catch {
          // A failed presence check does not establish that membership ended.
        }
      })();
      return () => { active = false; };
    }

    if (!profile?.currentGroupId && joinedGroupIds.length > 0) {
      void update(ref(database, `profiles/${firebaseUser.uid}`), { currentGroupId: joinedGroupIds[0] });
    }
  }, [firebaseUser, profile?.currentGroupId, profileSnapshotReady, userGroupsSnapshotReady, legacyCommunitiesReady, userMemberships]);

  useEffect(() => {
    if (!firebaseUser || !profileSnapshotReady || !userGroupsSnapshotReady) return;

    void syncUserMembershipImage(firebaseUser.uid, profile?.image ?? null).catch(() => {
      // Avatar fanout is best-effort; profile uploads should not be blocked by it.
    });
  }, [firebaseUser, profile?.image, profileSnapshotReady, userGroupsSnapshotReady]);

  useEffect(() => {
    setPersonalHistoryUid(null);
    if (!firebaseUser || !profileSnapshotReady || !userGroupsSnapshotReady) return;
    const uid = firebaseUser.uid;
    let active = true;
    // Give the profile/membership commit a frame before large histories begin
    // authenticating thousands of fields on the JavaScript thread.
    const timer = setTimeout(() => {
      if (active && auth.currentUser?.uid === uid) setPersonalHistoryUid(uid);
    }, 50);
    return () => { active = false; clearTimeout(timer); };
  }, [firebaseUser?.uid, profileSnapshotReady, userGroupsSnapshotReady]);

  useEffect(() => {
    if (!firebaseUser) return;

    let active = true;
    olderPrivateCheckInsRef.current = [];
    setPrivateCheckInsReady(false);
    setPrivateCheckInsHasMore(false);
    const privateCheckInsRef = ref(database, `privateCheckIns/${firebaseUser.uid}`);
    const unsubscribe = onValue(recentFirebaseQuery(privateCheckInsRef), (snapshot) => {
      if (!active) return;
      const recent = firebaseRecords<CheckIn>(snapshot.val()).filter(isPlaintextCheckIn);
      setPrivateCheckIns(mergeFirebaseRecords(olderPrivateCheckInsRef.current, recent));
      setPrivateCheckInsHasMore(recent.length === FIREBASE_PAGE_SIZE);
      setPrivateCheckInsReady(true);
    }, (error) => {
      if (active) setAuthError(authMessage(error));
    });
    return () => { active = false; unsubscribe(); };
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseUser || personalHistoryUid !== firebaseUser.uid) return;

    let active = true;
    let notificationRevision = 0;
    const journalRef = ref(database, `journalEntries/${firebaseUser.uid}`);
    const sessionsRef = ref(database, `prayerSessions/${firebaseUser.uid}`);
    const prayerNotificationsRef = ref(database, `prayerNotifications/${firebaseUser.uid}`);
    const activityNotificationsRef = ref(database, `activityNotifications/${firebaseUser.uid}`);
    const notificationPreferencesRef = ref(database, `notificationPreferences/${firebaseUser.uid}`);
    const savedVersesRef = ref(database, `savedVerses/${firebaseUser.uid}`);
    const bookmarkCollectionsRef = ref(database, `bookmarkCollections/${firebaseUser.uid}`);
    const bibleRibbonsRef = ref(database, `bibleRibbons/${firebaseUser.uid}`);
    const bookmarkTombstonesQueryRef = ref(database, `bookmarkTombstones/${firebaseUser.uid}`);
    const connectedRef = ref(database, ".info/connected");
    let sawSavedVerseSnapshot = false;
    void bookmarkOutboxCount(firebaseUser.uid).then((count) => {
      if (active) setBookmarkOutboxCountState(count);
    }).catch(() => undefined);
    const fastsRef = ref(database, `fasts/${firebaseUser.uid}`);
    const bibleHighlightsRef = ref(database, `bibleHighlights/${firebaseUser.uid}`);
    bibleHighlightMutationsRef.current?.dispose();
    const highlightMutations = createBibleHighlightMutations(setBibleHighlights);
    bibleHighlightMutationsRef.current = highlightMutations;
    const bibleHighlightColorsRef = ref(database, `bibleHighlightColors/${firebaseUser.uid}`);
    const bibleHighlightColorSettingsRef = ref(database, `bibleHighlightColorSettings/${firebaseUser.uid}`);
    const biblePlansRef = ref(database, `biblePlans/${firebaseUser.uid}`);
    const participantIdsRef = ref(database, `groupBiblePlanParticipantIds/${firebaseUser.uid}`);
    const supportRef = ref(database, `supportIntents/${firebaseUser.uid}`);

    olderJournalEntriesRef.current = [];
    olderPrayerNotificationsRef.current = [];
    setJournalEntriesHasMore(false);
    setPrayerNotificationsHasMore(false);
    setBookmarksLoaded(false);
    setBookmarkTombstones({});
    bookmarkTombstonesRef.current = {};

    const unsubs = [
      onValue(recentFirebaseQuery(journalRef), (snapshot) => {
        const recent = firebaseRecords<JournalEntry>(snapshot.val()).filter(isPlaintextJournalEntry);
        setJournalEntries(mergeFirebaseRecords(olderJournalEntriesRef.current, recent));
        setJournalEntriesHasMore(recent.length === FIREBASE_PAGE_SIZE);
      }),
      onValue(sessionsRef, (snapshot) => setPrayerSessions(asArray<PrayerSession>(snapshot.val()))),
      onValue(recentFirebaseQuery(prayerNotificationsRef), (snapshot) => {
        const recent = normalizePrayerNotifications(firebaseRecords<PrayerNotification>(snapshot.val()));
        setPrayerNotifications(mergeFirebaseRecords(olderPrayerNotificationsRef.current, recent));
        setPrayerNotificationsHasMore(recent.length === FIREBASE_PAGE_SIZE);
      }),
      onValue(recentFirebaseQuery(activityNotificationsRef), (snapshot) => {
        const revision = ++notificationRevision;
        const records = firebaseRecords<ActivityNotification>(snapshot.val());
        void Promise.all(records.map(hydrateNotification)).then((items) => {
          if (active && revision === notificationRevision) setActivityNotifications(items);
        });
      }),
      onValue(notificationPreferencesRef, (snapshot) => {
        setNotificationPreferences({
          ...defaultNotificationPreferences,
          ...((snapshot.val() as Partial<NotificationPreferences> | null) ?? {}),
        });
      }),
      onValue(connectedRef, (snapshot) => {
        databaseConnectedRef.current = snapshot.val() === true;
        if (databaseConnectedRef.current && sawSavedVerseSnapshot) setBookmarksLoaded(true);
        if (databaseConnectedRef.current) {
          void flushBookmarkOutbox(firebaseUser.uid)
            .then((count) => {
              if (active && count > 0) setBookmarkOutboxCountState(0);
            })
            .catch(() => undefined);
        }
      }),
      onValue(savedVersesRef, (snapshot) => {
        const normalized = normalizeSavedVerseRecords(snapshot.val());
        const tombstones = bookmarkTombstonesRef.current;
        setSavedVerses(normalized.verses.filter((verse) => !tombstones[verse.id]));
        sawSavedVerseSnapshot = true;
        if (snapshot.exists() || databaseConnectedRef.current) setBookmarksLoaded(true);

        const uid = firebaseUser.uid;
        const writes = new Map<string, SavedVerse>();
        const removals = new Set(normalized.duplicateStorageKeys);
        for (const verse of normalized.verses) {
          if (!savedVerseNeedsCanonicalKey(verse)) continue;
          const canonical = canonicalSavedVerseRecord(verse);
          if (!canonical) continue;
          writes.set(canonical.id, canonical);
          removals.add(verse.id);
        }

        const pendingWrites = [...writes.entries()].filter(([key]) => {
          const pendingKey = `${uid}:write:${key}`;
          if (pendingSavedVerseMigrationKeys.has(pendingKey)) return false;
          pendingSavedVerseMigrationKeys.add(pendingKey);
          return true;
        });
        const pendingRemovals = [...removals].filter((key) => {
          if (writes.has(key)) return false;
          const pendingKey = `${uid}:remove:${key}`;
          if (pendingSavedVerseMigrationKeys.has(pendingKey)) return false;
          pendingSavedVerseMigrationKeys.add(pendingKey);
          return true;
        });
        if (!pendingWrites.length && !pendingRemovals.length) return;

        const updates: Record<string, unknown> = {};
        for (const [key, verse] of pendingWrites) updates[`savedVerses/${uid}/${key}`] = verse;
        for (const key of pendingRemovals) updates[`savedVerses/${uid}/${key}`] = null;

        void update(ref(database), updates)
          .catch(() => {
            // The normalized in-memory list remains safe; a later snapshot retries migration.
          })
          .finally(() => {
            pendingWrites.forEach(([key]) => pendingSavedVerseMigrationKeys.delete(`${uid}:write:${key}`));
            pendingRemovals.forEach((key) => pendingSavedVerseMigrationKeys.delete(`${uid}:remove:${key}`));
          });
      }),
      onValue(bookmarkCollectionsRef, (snapshot) => {
        setBookmarkCollections(sortBookmarkCollections(asArray<BookmarkCollection>(snapshot.val())));
      }, () => {
        // Rules for this new path may not be deployed on an older backend yet.
      }),
      onValue(bibleRibbonsRef, (snapshot) => {
        setBibleRibbons(sortRibbons(asArray<BibleRibbon>(snapshot.val())));
      }, () => {
        // Rules for this new path may not be deployed on an older backend yet.
      }),
      onValue(bookmarkTombstonesQueryRef, (snapshot) => {
        const raw = (snapshot.val() as Record<string, { deletedAt?: unknown }> | null) ?? {};
        const next: Record<string, string> = {};
        const stale: string[] = [];
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        for (const [id, value] of Object.entries(raw)) {
          if (typeof value?.deletedAt !== "string") continue;
          const deletedAt = Date.parse(value.deletedAt);
          if (Number.isFinite(deletedAt) && deletedAt < cutoff) stale.push(id);
          else next[id] = value.deletedAt;
        }
        bookmarkTombstonesRef.current = next;
        setBookmarkTombstones(next);
        if (stale.length) {
          void update(
            ref(database),
            Object.fromEntries(stale.map((id) => [`bookmarkTombstones/${firebaseUser.uid}/${id}`, null])),
          ).catch(() => undefined);
        }
      }, () => {
        // Rules for this new path may not be deployed on an older backend yet.
      }),
      onValue(bibleHighlightsRef, (snapshot) => {
        if (active && auth.currentUser?.uid === firebaseUser.uid) highlightMutations.receive(asArray<BibleHighlight>(snapshot.val()));
      }, (error) => { if (active && auth.currentUser?.uid === firebaseUser.uid) setAuthError(authMessage(error)); }),
      onValue(fastsRef, (snapshot) => {
        if (!active) return;
        setFasts(
          asArray<Fast>(snapshot.val()).map(normalizeFast).sort((left, right) =>
            Date.parse(right.startAt) - Date.parse(left.startAt) || Date.parse(right.createdAt) - Date.parse(left.createdAt),
          ),
        );
        setFastsReady(true);
      }, (error) => {
        if (!active) return;
        setFastsReady(true);
        setAuthError(authMessage(error));
      }),
      onValue(bibleHighlightColorsRef, async (snapshot) => {
        if (snapshot.exists()) {
          setBibleHighlightColors(asArray<BibleHighlightPaletteColor>(snapshot.val()).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.label.localeCompare(b.label)));
          return;
        }

        const settingsSnapshot = await get(bibleHighlightColorSettingsRef);
        if (!active) return;
        if (settingsSnapshot.exists()) {
          setBibleHighlightColors([]);
          return;
        }

        const timestamp = now();
        const seededColors = defaultBibleHighlightColors.map((color) => ({ ...color, createdAt: timestamp, updatedAt: timestamp }));
        setBibleHighlightColors(seededColors);
        await update(ref(database), {
          ...Object.fromEntries(seededColors.map((color) => [`bibleHighlightColors/${firebaseUser.uid}/${color.id}`, color])),
          [`bibleHighlightColorSettings/${firebaseUser.uid}/seededAt`]: timestamp,
        });
      }),
      onValue(biblePlansRef, (snapshot) =>
        setBiblePlans(
          asArray<BiblePlan>(snapshot.val()).map((plan) => ({ ...plan, days: (plan.days ?? []).map((day) => ({ ...day, ranges: day.ranges ?? [] })) })).sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt)),
        ),
      ),
      onValue(participantIdsRef, (snapshot) => setGroupBiblePlanParticipantIds((snapshot.val() as Record<Id, Id> | null) ?? {})),
      onValue(supportRef, (snapshot) => setSupportIntents(asArray<SupportIntent>(snapshot.val()))),
    ];

    return () => {
      active = false;
      unsubs.forEach((unsubscribe) => unsubscribe());
      highlightMutations.dispose();
      if (bibleHighlightMutationsRef.current === highlightMutations) bibleHighlightMutationsRef.current = null;
    };
  }, [firebaseUser?.uid, personalHistoryUid]);

  useEffect(() => {
    if (!firebaseUser?.uid) return;
    const hasLocalBookmarkState = savedVerses.length > 0 || bookmarkCollections.length > 0 || bibleRibbons.length > 0;
    if (!bookmarksLoaded && !(bookmarkOutboxCountState > 0 && hasLocalBookmarkState)) return;
    void writeBookmarkCache(firebaseUser.uid, {
      bookmarks: savedVerses,
      collections: bookmarkCollections,
      ribbons: bibleRibbons,
    });
  }, [bibleRibbons, bookmarkCollections, bookmarkOutboxCountState, bookmarksLoaded, firebaseUser?.uid, savedVerses]);

  useEffect(() => {
    if (!Object.keys(bookmarkTombstones).length) return;
    setSavedVerses((verses) => verses.filter((verse) => !bookmarkTombstones[verse.id]));
  }, [bookmarkTombstones]);

  useEffect(() => {
    if (!firebaseUser || !profile?.currentGroupId || !currentGroupEncrypted) {
      setCommunityFeedError(undefined);
      setCommunityFeedGroupId(undefined);
      setCommunityFeedOffline(undefined);
      setCommunityFeedReady(true);
      setMemberships([]);
      setCheckIns([]);
      setCheckInDailyClaims([]);
      setCheckInDailyClaimsReady(true);
      setPosts([]);
      setReplies([]);
      setDiscussionFollows([]);
      setPrayerReactions([]);
      setPostReactions([]);
      setCommunityPageAvailability(noCommunityPages);
      setCommunityContentLoadingMore(false);
      olderCheckInsRef.current = [];
      olderPostsRef.current = [];
      olderRepliesRef.current = [];
      olderPrayerReactionsRef.current = [];
      olderPostReactionsRef.current = [];
      setGroupBiblePlanAnnouncements([]);
      setGroupBiblePlanParticipations([]);
      setGroupFasts([]);
      setGroupFastsReady(true);
      return;
    }

    const groupId = profile.currentGroupId;
    let active = true;
    let tombstonesReady = false;
    let membersReady = false;
    let checkInsReady = false;
    let postsReady = false;
    let repliesReady = false;
    let prayerReactionsReady = false;
    let postReactionsReady = false;

    setCommunityFeedError(undefined);
    setCommunityFeedGroupId(groupId);
    setCommunityFeedOffline(undefined);
    setCommunityFeedReady(false);
    setMemberships([]);
    setCheckIns([]);
    setCheckInDailyClaims([]);
    setCheckInDailyClaimsReady(false);
    setPosts([]);
    setReplies([]);
    setDiscussionFollows([]);
    setPrayerReactions([]);
    setPostReactions([]);
    setCommunityPageAvailability(noCommunityPages);
    setCommunityContentLoadingMore(false);
    olderCheckInsRef.current = [];
    olderPostsRef.current = [];
    olderRepliesRef.current = [];
    olderPrayerReactionsRef.current = [];
    olderPostReactionsRef.current = [];
    setGroupBiblePlanAnnouncements([]);
    setGroupBiblePlanParticipations([]);
    setGroupEvents([]);
    setEventRsvps([]);
    setGroupEventsReady(false);
    setGroupFasts([]);
    setGroupFastsReady(false);

    const markCommunityFeedReady = () => {
      if (
        !active ||
        !tombstonesReady ||
        !membersReady ||
        !checkInsReady ||
        !postsReady ||
        !repliesReady ||
        !prayerReactionsReady ||
        !postReactionsReady
      ) return;
      setCommunityFeedGroupId(groupId);
      setCommunityFeedReady(true);
    };
    let eventsReady = false;
    let rsvpsReady = false;
    const markGroupEventsReady = () => {
      if (active && eventsReady && rsvpsReady) setGroupEventsReady(true);
    };
    const handleCommunityFeedError = () => {
      if (!active) return;
      setCommunityFeedError("Community activity could not be fully loaded.");
      setCommunityFeedGroupId(groupId);
      setCommunityFeedReady(true);
    };

    const connectedRef = ref(database, ".info/connected");
    const membersRef = ref(database, `groupMembers/${groupId}`);
    const checkInsRef = ref(database, `checkIns/${groupId}`);
    const checkInDailyClaimsRef = ref(database, `checkInDailyClaims/${firebaseUser.uid}/${groupId}`);
    const postsRef = ref(database, `posts/${groupId}`);
    const repliesRef = ref(database, `replies/${groupId}`);
    const discussionFollowsRef = ref(database, `userDiscussionFollows/${firebaseUser.uid}/${groupId}`);
    const reactionsRef = ref(database, `prayerReactions/${groupId}`);
    const postReactionsRef = ref(database, `postReactions/${groupId}`);
    const planAnnouncementsRef = ref(database, `groupBiblePlanAnnouncements/${groupId}`);
    const planParticipationsRef = ref(database, `groupBiblePlanParticipation/${groupId}`);
    const eventsRef = ref(database, `groupEvents/${groupId}`);
    const eventRsvpsRef = ref(database, `eventRsvps/${groupId}`);
    const groupFastsRef = ref(database, `groupFasts/${groupId}`);

    const unsubs = [
      FirebaseDatabase.onValue(FirebaseDatabase.ref(database, `moderationTombstones/${groupId}`), snapshot => {
        if (!active) return;
        setModerationState({ groupId, targets: snapshot.val() ?? {} });
        tombstonesReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(connectedRef, (snapshot) => {
        if (!active) return;
        setCommunityFeedOffline(snapshot.val() === false);
      }),
      onValue(membersRef, (snapshot) => {
        if (!active) return;
        const nextMembers = asArray<Membership>(snapshot.val()).map(withDisplayableMembership);
        setMemberships(nextMembers);
        setGroupMemberCounts((current) => current[groupId] === nextMembers.length
          ? current : { ...current, [groupId]: nextMembers.length });
        membersReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(recentFirebaseQuery(checkInsRef), (snapshot) => {
        if (!active) return;
        const recent = firebaseRecords<CheckIn>(snapshot.val()).filter(isPlaintextCheckIn);
        setCheckIns(mergeFirebaseRecords(olderCheckInsRef.current, recent));
        setCommunityPageAvailability((current) => ({ ...current, checkIns: recent.length === FIREBASE_PAGE_SIZE }));
        checkInsReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(checkInDailyClaimsRef, (snapshot) => {
        if (!active) return;
        const claims = snapshot.val() as Record<string, Omit<CheckInDailyClaim, "dayKey">> | null;
        setCheckInDailyClaims(Object.entries(claims ?? {}).map(([dayKey, claim]) => ({ ...claim, dayKey })));
        setCheckInDailyClaimsReady(true);
      }, (error) => {
        if (!active) return;
        setAuthError(authMessage(error));
      }),
      onValue(recentFirebaseQuery(postsRef), (snapshot) => {
        if (!active) return;
        const recent = firebaseRecords<Post>(snapshot.val()).filter(isPlaintextPost);
        setPosts(mergeFirebaseRecords(olderPostsRef.current, recent));
        setCommunityPageAvailability((current) => ({ ...current, posts: recent.length === FIREBASE_PAGE_SIZE }));
        postsReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(recentFirebaseQuery(repliesRef), (snapshot) => {
        if (!active) return;
        const recent = firebaseRecords<Reply>(snapshot.val()).filter(isPlaintextReply);
        setReplies(mergeFirebaseRecords(olderRepliesRef.current, recent));
        setCommunityPageAvailability((current) => ({ ...current, replies: recent.length === FIREBASE_PAGE_SIZE }));
        repliesReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(discussionFollowsRef, (snapshot) => {
        if (!active) return;
        setDiscussionFollows(asArray<DiscussionFollow>(snapshot.val()));
      }),
      onValue(recentFirebaseQuery(reactionsRef), (snapshot) => {
        if (!active) return;
        const recent = firebaseRecords<PrayerReaction>(snapshot.val());
        setPrayerReactions(mergeFirebaseRecords(olderPrayerReactionsRef.current, recent));
        setCommunityPageAvailability((current) => ({ ...current, prayerReactions: recent.length === FIREBASE_PAGE_SIZE }));
        prayerReactionsReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(recentFirebaseQuery(postReactionsRef), (snapshot) => {
        if (!active) return;
        const recent = firebaseRecords<PostReaction>(snapshot.val());
        setPostReactions(mergeFirebaseRecords(olderPostReactionsRef.current, recent));
        setCommunityPageAvailability((current) => ({ ...current, postReactions: recent.length === FIREBASE_PAGE_SIZE }));
        postReactionsReady = true;
        markCommunityFeedReady();
      }, handleCommunityFeedError),
      onValue(planAnnouncementsRef, (snapshot) =>
        setGroupBiblePlanAnnouncements(
          asArray<GroupBiblePlanAnnouncement>(snapshot.val()).sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt)),
        ),
      ),
      onValue(planParticipationsRef, (snapshot) => {
        const value = snapshot.val();
        if (!value || typeof value !== "object") {
          setGroupBiblePlanParticipations([]);
          return;
        }
        const participations = Object.values(value as Record<string, Record<string, GroupBiblePlanParticipation>>)
          .flatMap((items) => asArray<GroupBiblePlanParticipation>(items))
          .sort((a, b) => Date.parse(b.updatedAt || b.joinedAt) - Date.parse(a.updatedAt || a.joinedAt));
        setGroupBiblePlanParticipations(participations);
      }),
      onValue(eventsRef, (snapshot) => {
        if (!active) return;
        setGroupEvents(sortGroupEvents(asArray<GroupEvent>(snapshot.val())));
        eventsReady = true;
        markGroupEventsReady();
      }, handleCommunityFeedError),
      onValue(eventRsvpsRef, (snapshot) => {
        if (!active) return;
        const value = snapshot.val() as Record<string, Record<string, EventRsvp>> | null;
        const rsvps = Object.entries(value ?? {}).flatMap(([eventId, users]) =>
          Object.values(users && typeof users === "object" ? users : {}).map((rsvp) => ({ ...rsvp, eventId })),
        );
        setEventRsvps(rsvps.filter((rsvp) => rsvp && typeof rsvp.userId === "string"));
        rsvpsReady = true;
        markGroupEventsReady();
      }, handleCommunityFeedError),
      onValue(groupFastsRef, (snapshot) => {
        if (!active) return;
        setGroupFasts(
          asArray<GroupFast>(snapshot.val()).sort((left, right) => Date.parse(left.startAt) - Date.parse(right.startAt)),
        );
        setGroupFastsReady(true);
      }, () => {
        if (!active) return;
        setGroupFasts([]);
        setGroupFastsReady(true);
      }),
    ];

    return () => {
      active = false;
      unsubs.forEach((unsubscribe) => unsubscribe());
    };
  }, [firebaseUser, profile?.currentGroupId, currentGroupEncrypted]);

  // Filter every published snapshot, including paginated records retained in
  // older-page refs. A delayed snapshot cannot resurrect a moderated ID.
  const visibleShared = useMemo(() => {
    const targets = moderationState?.groupId === profile?.currentGroupId ? moderationState?.targets : undefined;
    const hidden = (type: string, id: string) => Boolean(targets?.[type] && Object.hasOwn(targets[type], id));
    const targetHidden = (record: { targetType: string; targetId: string }) => hidden(record.targetType, record.targetId);
    const retain = <T,>(items: T[], predicate: (item: T) => boolean) => {
      const result = items.filter(predicate);
      return result.length === items.length ? items : result;
    };
    return {
      checkIns: retain(checkIns, item => !hidden("check_in", item.id)),
      posts: retain(posts, item => !hidden("post", item.id)),
      replies: retain(replies, item => !hidden("reply", item.id) && !targetHidden(item)),
      prayerReactions: retain(prayerReactions, item => !targetHidden(item)),
      postReactions: retain(postReactions, item => !targetHidden(item)),
      activityNotifications: retain(activityNotifications, item => item.groupId !== profile?.currentGroupId || (!targetHidden(item) && !hidden("reply", item.replyId))),
      discussionFollows: retain(discussionFollows, item => !targetHidden(item)),
    };
  }, [moderationState, profile?.currentGroupId, checkIns, posts, replies, prayerReactions, postReactions, activityNotifications, discussionFollows]);

  const state = useMemo<KoinoState>(() => {
    const visibleMemberships = currentGroupMigrationPending ? legacyMemberships.filter((member) => member.groupId === profile?.currentGroupId) : memberships;
    const memberUsers = visibleMemberships.map<User>((membership) => ({
      id: membership.userId,
      name: displayableText(membership.userName) || (membership.userId === profile?.id ? displayableText(profile.name) : undefined) || "Someone",
      image: displayableImage(membership.image ?? (membership.userId === profile?.id ? profile.image : undefined)),
      createdAt: membership.createdAt,
    }));
    const users = memberUsers.length > 0 ? memberUsers : profile ? [profile] : [];

    return {
      authReady,
      isSignedIn: Boolean(firebaseUser),
      signOutIncomplete,
      profileReady,
      userGroupsReady,
      currentUserId: firebaseUser?.uid ?? (authReady ? GUEST_USER_ID : undefined),
      currentGroupId: profile?.currentGroupId ?? undefined,
      journalShareGroupId,
      authEmail: firebaseUser?.email ?? profile?.email ?? undefined,
      emailVerified,
      authError,
      communityFeedError,
      communityFeedGroupId,
      communityFeedOffline,
      communityFeedReady,
      communityContentHasMore: Object.values(communityPageAvailability).some(Boolean),
      communityContentLoadingMore,
      journalEntriesHasMore: journalEntriesHasMore || privateCheckInsHasMore,
      journalEntriesLoadingMore,
      privateCheckInsReady,
      checkInDailyClaims,
      checkInDailyClaimsReady,
      prayerNotificationsHasMore,
      prayerNotificationsLoadingMore,
      users,
      groups,
      groupMemberCounts,
      memberships: visibleMemberships,
      checkIns: visibleShared.checkIns,
      privateCheckIns,
      posts: visibleShared.posts,
      prayerSessions,
      prayerNotifications,
      activityNotifications: visibleShared.activityNotifications,
      notificationPreferences,
      groupEvents,
      eventRsvps,
      groupEventsReady,
      prayerReactions: visibleShared.prayerReactions,
      postReactions: visibleShared.postReactions,
      replies: visibleShared.replies,
      discussionFollows: visibleShared.discussionFollows,
      journalEntries,
      savedVerses,
      bookmarkCollections,
      bibleRibbons,
      bookmarksLoaded,
      bookmarkOutboxCount: bookmarkOutboxCountState,
      fasts,
      fastsReady,
      groupFasts,
      groupFastsReady,
      bibleHighlights,
      bibleHighlightColors,
      biblePlans,
      groupBiblePlanAnnouncements,
      groupBiblePlanParticipations,
      groupBiblePlanParticipantIds,
      supportIntents,
    };
  }, [
    visibleShared,
    authError,
    activityNotifications,
    notificationPreferences,
    communityFeedError,
    communityFeedGroupId,
    communityFeedOffline,
    communityFeedReady,
    communityPageAvailability,
    communityContentLoadingMore,
    authReady,
    signOutIncomplete,
    checkIns,
    emailVerified,
    firebaseUser,
    groupMemberCounts,
    groups,
    groupEvents,
    eventRsvps,
    groupEventsReady,
    journalShareGroupId,
    journalEntries,
    journalEntriesHasMore,
    journalEntriesLoadingMore,
    memberships,
    legacyMemberships,
    currentGroupMigrationPending,
    posts,
    postReactions,
    prayerNotifications,
    prayerNotificationsHasMore,
    prayerNotificationsLoadingMore,
    privateCheckInsHasMore,
    privateCheckInsReady,
    checkInDailyClaims,
    checkInDailyClaimsReady,
    privateCheckIns,
    prayerReactions,
    prayerSessions,
    profile,
    profileReady,
    replies,
    discussionFollows,
    savedVerses,
    bookmarkCollections,
    bibleRibbons,
    bookmarksLoaded,
    bookmarkOutboxCountState,
    fasts,
    fastsReady,
    groupFasts,
    groupFastsReady,
    bibleHighlights,
    bibleHighlightColors,
    biblePlans,
    groupBiblePlanAnnouncements,
    groupBiblePlanParticipations,
    groupBiblePlanParticipantIds,
    supportIntents,
    userGroupsReady,
  ]);

  const persistBookmarkWrites = useCallback(async (writes: Record<string, unknown>) => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    const result = await writeBookmarkWrites(uid, writes, databaseConnectedRef.current);
    if (result === "queued") setBookmarkOutboxCountState((count) => count + Object.keys(writes).length);
  }, [firebaseUser?.uid]);

  const persistBibleHighlights = useCallback((changes: BibleHighlightChanges) => {
    const uid = firebaseUser?.uid;
    const mutations = bibleHighlightMutationsRef.current;
    const generation = sessionGeneration();
    if (!uid || !mutations) return Promise.reject(new Error("Sign in before highlighting verses."));
    return mutations.mutate(changes, () => update(ref(database), Object.fromEntries(
      Object.entries(changes).map(([id, record]) => [`bibleHighlights/${uid}/${id}`, record]),
    )), () => bibleHighlightMutationsRef.current === mutations && auth.currentUser?.uid === uid && sessionGeneration() === generation);
  }, [firebaseUser?.uid]);

  const dispatch = useCallback(
    async (action: Action) => {
      const authenticating = action.type === "signIn" || action.type === "signUp";
      if (authenticating && (signOutPending.current || signOutIncomplete)) return;
      if (authenticating && (authActionPending.current || auth.currentUser)) {
        throw new Error("Another account operation is in progress.");
      }
      if (action.type === "signOut" && action.expectedUserId && auth.currentUser?.uid !== action.expectedUserId) return;
      const expectedUserId = action.type === "createGroup" || action.type === "joinGroup" ? action.expectedUserId : undefined;
      if (expectedUserId && (auth.currentUser?.uid !== expectedUserId || firebaseUser?.uid !== expectedUserId || signOutPending.current)) {
        throw new Error("The account changed during onboarding.");
      }
      const expectedScope = "expectedScope" in action ? action.expectedScope : undefined;
      if (expectedScope && (
        auth.currentUser?.uid !== expectedScope.userId ||
        communitySubmissionScopeRef.current.userId !== expectedScope.userId ||
        communitySubmissionScopeRef.current.groupId !== expectedScope.groupId
      )) {
        if (action.type === "submitCheckIn") throw new CheckInSubmissionError("unavailable");
        throw new Error("This prayer session is no longer available.");
      }
      setAuthError(undefined);
      if (!firebaseUser) {
        const next = applyGuestAction(action, guestDataRef.current ?? emptyGuestData());
        if (next) {
          guestDataRef.current = next;
          applyGuestData(next);
          void writeGuestData(next);
          return;
        }
      }
      const generation = sessionGeneration();
      const journalScope = action.type === "createJournalEntry" || action.type === "updateJournalEntry" ? action.journalScope : undefined;
      const sharedJournalMutation = action.type === "createJournalEntry" && action.shareWithGroup;
      const scopedPost = action.type === "createPost" ? action.expectedScope : undefined;
      const journalAccountIsCurrent = () => Boolean(firebaseUser && auth.currentUser?.uid === firebaseUser.uid
        && communitySubmissionScopeRef.current.userId === firebaseUser.uid && !signOutPending.current
        && (!journalScope || journalScope.userId === firebaseUser.uid) && sessionGeneration() === generation);
      const canShareJournal = (groupId?: Id) => Boolean(groupId && journalAccountIsCurrent() && journalShareGroupRef.current === groupId);
      const highlightAction = action.type === "highlightVerses" || action.type === "removeBibleHighlight" || action.type === "removeBibleHighlights";
      const communitySubmission = (action.type === "createPost" || action.type === "editPost") ? action.communitySubmission : undefined;

      // A prayer for another member or for their prayer request leaves a
      // notification in the recipient's own list, which the Me page shows.
      // Failing to leave it must never fail the prayer itself.
      const leavePrayerNotification = async (input: {
        targetType: NonNullable<PrayerNotification["targetType"]>;
        targetId: Id;
        recipientUserId?: Id;
        startedAt: string;
        completedAt: string;
        durationSeconds: number;
        requestTitle?: string;
      }) => {
        if (!firebaseUser || !input.recipientUserId || input.recipientUserId === firebaseUser.uid) return;
        const notification: PrayerNotification = {
          id: id("prayernotification"),
          userId: firebaseUser.uid,
          recipientUserId: input.recipientUserId,
          targetType: input.targetType,
          targetId: input.targetId,
          ...(input.requestTitle ? { requestTitle: input.requestTitle } : {}),
          startedAt: input.startedAt,
          completedAt: input.completedAt,
          durationSeconds: input.durationSeconds,
          createdAt: input.completedAt,
          ...(profile?.currentGroupId ? { groupId: profile.currentGroupId } : {}),
        };
        try {
          await set(ref(database, `prayerNotifications/${input.recipientUserId}/${notification.id}`), notification);
        } catch (error) {
          console.warn("[prayer] Could not leave the prayer notification", error);
        }
      };
      const prayerRequestTitle = (postId: Id) => {
        const post = posts.find((item) => item.id === postId && item.groupId === profile?.currentGroupId);
        return displayableText(post?.title) ?? displayableText(post?.body)?.slice(0, 80);
      };

      const upsertJournalEntry = (entry: JournalEntry) => {
        setJournalEntries((current) => current.some((item) => item.id === entry.id)
          ? current.map((item) => item.id === entry.id ? entry : item)
          : [...current, entry]);
        olderJournalEntriesRef.current = olderJournalEntriesRef.current.some((item) => item.id === entry.id)
          ? olderJournalEntriesRef.current.map((item) => item.id === entry.id ? entry : item)
          : [...olderJournalEntriesRef.current, entry];
      };

      const moveCheckInVisibility = async (checkInId: Id, visibility: "private" | "group") => {
        if (!firebaseUser || !profile?.currentGroupId) return;
        const uid = firebaseUser.uid;
        const groupId = profile.currentGroupId;
        const shared = checkIns.find((item) => item.id === checkInId && item.groupId === groupId && item.userId === uid);
        const hidden = privateCheckIns.find((item) => item.id === checkInId && item.userId === uid);
        const timestamp = now();

        if (visibility === "private" && shared) {
          const linkedEntry = journalEntries.find((entry) =>
            entry.userId === uid &&
            (entry.sharedCheckInId === shared.id || (entry.source === "private_check_in" && entry.createdAt === shared.createdAt)),
          );
          const entryBase = linkedEntry ? { ...linkedEntry } : undefined;
          if (entryBase) delete entryBase.sharedCheckInId;
          const entry: JournalEntry = entryBase
            ? { ...entryBase, isPrivate: true, linkedCheckInId: shared.id, updatedAt: timestamp }
            : {
                id: id("journal"),
                userId: uid,
                journalType: "heart_checkin",
                body: shared.reflectionText.trim() || "Private check-in",
                source: "private_check_in",
                entryKind: "post",
                mood: shared.mood,
                isPrivate: true,
                linkedCheckInId: shared.id,
                ...(shared.verse ? { verse: shared.verse } : {}),
                ...(shared.verses?.length ? { verses: shared.verses } : {}),
                createdAt: shared.createdAt,
                updatedAt: timestamp,
              };
          const dayKey = shared.dayKey ?? localDayKey(shared.createdAt);
          const extraWrites: Record<string, unknown> = {
            [`journalEntries/${uid}/${entry.id}`]: entry,
            [`privateCheckIns/${uid}/${shared.id}`]: { ...shared, visibility: "private" },
            ...(dayKey ? { [`${checkInClaimPath(uid, groupId, dayKey)}/visibility`]: "private" } : {}),
          };
          await deleteFeedItemWithChildren(groupId, "check_in", shared.id, uid, extraWrites);
          setCheckIns((current) => current.filter((item) => item.id !== shared.id));
          olderCheckInsRef.current = olderCheckInsRef.current.filter((item) => item.id !== shared.id);
          setPrivateCheckIns((current) => current.some((item) => item.id === shared.id)
            ? current.map((item) => item.id === shared.id ? { ...shared, visibility: "private" } : item)
            : [...current, { ...shared, visibility: "private" }]);
          olderPrivateCheckInsRef.current = olderPrivateCheckInsRef.current.some((item) => item.id === shared.id)
            ? olderPrivateCheckInsRef.current.map((item) => item.id === shared.id ? { ...shared, visibility: "private" } : item)
            : [...olderPrivateCheckInsRef.current, { ...shared, visibility: "private" }];
          upsertJournalEntry(entry);
          return;
        }

        if (visibility === "group" && hidden) {
          const sharedCheckIn: CheckIn = { ...hidden, visibility: "group" };
          const linkedEntry = journalEntries.find((entry) =>
            entry.userId === uid &&
            (entry.linkedCheckInId === hidden.id || entry.sharedCheckInId === hidden.id ||
              (entry.source === "private_check_in" && entry.createdAt === hidden.createdAt)),
          );
          const dayKey = hidden.dayKey ?? localDayKey(hidden.createdAt);
          const writes: Record<string, unknown> = {
            [`checkIns/${groupId}/${hidden.id}`]: sharedCheckIn,
            [`privateCheckIns/${uid}/${hidden.id}`]: null,
            ...(dayKey ? { [`${checkInClaimPath(uid, groupId, dayKey)}/visibility`]: "group" } : {}),
          };
          if (linkedEntry) {
            writes[`journalEntries/${uid}/${linkedEntry.id}`] = {
              ...linkedEntry,
              isPrivate: false,
              sharedCheckInId: hidden.id,
              linkedCheckInId: hidden.id,
              updatedAt: timestamp,
            };
          }
          await update(ref(database), writes);
          setPrivateCheckIns((current) => current.filter((item) => item.id !== hidden.id));
          olderPrivateCheckInsRef.current = olderPrivateCheckInsRef.current.filter((item) => item.id !== hidden.id);
          setCheckIns((current) => current.some((item) => item.id === hidden.id)
            ? current.map((item) => item.id === hidden.id ? sharedCheckIn : item)
            : [...current, sharedCheckIn]);
          olderCheckInsRef.current = olderCheckInsRef.current.some((item) => item.id === hidden.id)
            ? olderCheckInsRef.current.map((item) => item.id === hidden.id ? sharedCheckIn : item)
            : [...olderCheckInsRef.current, sharedCheckIn];
          if (linkedEntry) {
            upsertJournalEntry({
              ...linkedEntry,
              isPrivate: false,
              sharedCheckInId: hidden.id,
              linkedCheckInId: hidden.id,
              updatedAt: timestamp,
            });
          }
          return;
        }
      };

      const movePostToJournal = async (post: Post, journalEntryId?: Id) => {
        if (!firebaseUser || !profile?.currentGroupId) return;
        const uid = firebaseUser.uid;
        const groupId = profile.currentGroupId;
        const timestamp = now();
        const linkedEntry = journalEntries.find((entry) => entry.userId === uid && entry.sharedPostId === post.id);
        const needsPrivateAudio = Boolean(post.audio && post.audio.path.includes("/groups/"));
        const privateAudio = needsPrivateAudio && post.audio ? await copyAudioForPrivate(post.audio) : post.audio;
        if (!journalAccountIsCurrent()) throw new Error("The journal account changed.");
        const entry: JournalEntry = linkedEntry
          ? {
              ...linkedEntry,
              isPrivate: true,
              sharedPostId: post.id,
              ...(privateAudio ? { audio: privateAudio } : {}),
              updatedAt: timestamp,
            }
          : {
              ...journalEntryFromPost(post, timestamp),
              ...(journalEntryId ? { id: journalEntryId } : {}),
              sharedPostId: post.id,
              ...(privateAudio ? { audio: privateAudio } : {}),
            };
        await deleteFeedItemWithChildren(groupId, "post", post.id, uid, {
          [`journalEntries/${uid}/${entry.id}`]: entry,
        });
        setPosts((current) => current.filter((item) => item.id !== post.id));
        olderPostsRef.current = olderPostsRef.current.filter((item) => item.id !== post.id);
        upsertJournalEntry(entry);
        if (needsPrivateAudio && post.audio && privateAudio && privateAudio.path !== post.audio.path) {
          void deleteAudioClip(post.audio);
        }
      };

      const publishJournalEntry = async (entry: JournalEntry) => {
        if (!firebaseUser || !profile?.currentGroupId || !journalAccountIsCurrent()) return;
        const uid = firebaseUser.uid;
        const groupId = profile.currentGroupId;
        const checkInId = entry.sharedCheckInId ?? entry.linkedCheckInId;
        if (checkInId) {
          await moveCheckInVisibility(checkInId, "group");
          return;
        }
        if (entry.source === "private_check_in") {
          const hidden = privateCheckIns.find((item) => item.userId === uid && item.createdAt === entry.createdAt);
          if (hidden) await moveCheckInVisibility(hidden.id, "group");
          return;
        }
        if (!canShareJournal(groupId)) throw new Error("The selected community is no longer available.");
        const timestamp = now();
        const external = posts.find((item) => item.id === entry.sharedPostId && item.groupId === groupId);
        const needsSharedAudio = Boolean(entry.audio && entry.audio.path.includes("/users/"));
        const sharedAudio = needsSharedAudio && entry.audio ? await copyAudioForShare(entry.audio, groupId) : external?.audio;
        if (!journalAccountIsCurrent()) throw new Error("The journal account changed.");
        const kind = normalizePostKind(entry.entryKind);
        const post: Post = external
          ? {
              ...external,
              kind,
              ...(kind === "prayer_request" && entry.title?.trim() ? { title: entry.title.trim() } : {}),
              body: entry.body,
              ...(sharedAudio ? { audio: sharedAudio } : {}),
              ...(entry.verse ? { verse: entry.verse } : {}),
              ...(entry.verses?.length ? { verses: entry.verses } : {}),
            }
          : {
              id: entry.sharedPostId ?? id("post"),
              userId: uid,
              groupId,
              kind,
              ...(kind === "prayer_request" && entry.title?.trim() ? { title: entry.title.trim() } : {}),
              body: entry.body,
              ...(sharedAudio ? { audio: sharedAudio } : {}),
              ...(entry.verse ? { verse: entry.verse } : {}),
              ...(entry.verses?.length ? { verses: entry.verses } : {}),
              createdAt: entry.createdAt,
            };
        const updatedEntry: JournalEntry = {
          ...entry,
          isPrivate: false,
          sharedPostId: post.id,
          updatedAt: timestamp,
        };
        await update(ref(database), {
          [`posts/${groupId}/${post.id}`]: post,
          [`journalEntries/${uid}/${entry.id}`]: updatedEntry,
        }, () => journalAccountIsCurrent());
        setPosts((current) => current.some((item) => item.id === post.id)
          ? current.map((item) => item.id === post.id ? post : item)
          : [...current, post]);
        olderPostsRef.current = olderPostsRef.current.some((item) => item.id === post.id)
          ? olderPostsRef.current.map((item) => item.id === post.id ? post : item)
          : [...olderPostsRef.current, post];
        upsertJournalEntry(updatedEntry);
        if (needsSharedAudio && entry.audio && sharedAudio && sharedAudio.path !== entry.audio.path) {
          void deleteAudioClip(entry.audio);
        }
      };


      try {
        const groupMutationTypes: Action["type"][] = [
          "leaveGroup", "removeGroupMember", "transferGroupOwnership", "updateGroup", "uploadGroupImage", "deleteGroupImage", "deleteGroup",
          "submitCheckIn", "updateCheckIn", "deleteCheckIn", "createPost", "editPost", "deletePost", "markPrayerAnswered", "updatePrayerAnswer", "unmarkPrayerAnswered",
          "unpray", "togglePostReaction", "createReply", "deleteReply", "announceBiblePlan", "unannounceBiblePlan", "joinGroupBiblePlan", "setDiscussionFollow",
          "setPostVisibility", "setCheckInVisibility", "setJournalVisibility",
          "createEvent", "updateEvent", "deleteEvent", "setEventRsvp",
          "setFastVisibility", "joinGroupFast", "leaveGroupFast", "removeGroupFast",
        ];
        const explicitGroupId = action.type === "removeGroupMember" || action.type === "transferGroupOwnership" ? action.groupId
          : ["leaveGroup", "updateGroup", "uploadGroupImage", "deleteGroupImage", "deleteGroup"].includes(action.type) && "id" in action ? action.id : undefined;
        const linkedPlan = action.type === "deleteBiblePlan" ? biblePlans.find((plan) => plan.id === action.id)
          : action.type === "markBiblePlanDay" ? biblePlans.find((plan) => plan.id === action.planId) : undefined;
        const targetGroupId = explicitGroupId ?? (linkedPlan?.announcementId ? linkedPlan.groupId : undefined) ?? profile?.currentGroupId;
        const pendingTarget = targetGroupId && legacyMemberships.some((member) => member.groupId === targetGroupId) && !encryptedUserMemberships.some((member) => member.groupId === targetGroupId);
        const linkedPlanMutation = Boolean(linkedPlan?.announcementId);
        const groupPrayerMutation = action.type === "finishPrayer" && ["post", "check_in", "reply", "user"].includes(action.targetType);
        if (pendingTarget && action.type === "loadOlderCommunityContent") return;
        if (pendingTarget && (groupMutationTypes.includes(action.type) || sharedJournalMutation || linkedPlanMutation || groupPrayerMutation)) {
          throw new Error("This community is waiting for its host to finish encryption and restore member access.");
        }
        if ((action.type === "createPost" || action.type === "editPost") && action.communitySubmission) {
          const request = action.communitySubmission;
          const outcome = await runCommunityPostSubmission({ ...action, communitySubmission: request }, {
            userId: firebaseUser?.uid,
            groupId: profile?.currentGroupId,
            isCurrent: () => auth.currentUser?.uid === request.userId
              && communitySubmissionScopeRef.current.userId === request.userId
              && communitySubmissionScopeRef.current.groupId === request.groupId
              && sessionGeneration() === generation,
            transact: (path, change) => runTransaction(ref(database, path), change, { applyLocally: false }),
          });
          reportCommunitySubmission(request, outcome);
          return;
        }
        switch (action.type) {
            case "signIn":
            case "signUp": {
              authActionPending.current = true;
              try {
                if (action.type === "signUp") await registerForOnboarding(action.email, action.password, action.name, action.nickname, action.language);
                else await signInToKoino(action.email, action.password);
              } finally {
                authActionPending.current = false;
              }
              return;
            }
            case "signOut": {
              const userId = firebaseUser?.uid;
              const startingUser = auth.currentUser;
              if (signOutPending.current || (!userId && !signOutIncomplete) || startingUser?.uid !== userId) return;
              signOutPending.current = true;
              try {
                if (userId) {
                  await import("@/features/bible-audio/engine").then((engine) => engine.stop());
                  if (auth.currentUser !== startingUser) return;
                  clearEncryptedImages();
                  await clearAudioCache();
                  await AsyncStorage.clearContent();
                  if (auth.currentUser !== startingUser) return;
                }
                try {
                  await FirebaseAuth.signOut(auth);
                } catch (error) {
                  // Firebase clears its in-memory user before removing persisted credentials.
                  // If removal fails, the SDK can reject without notifying auth observers.
                  if (!auth.currentUser) {
                    lockSession();
                    clearEncryptedImages();
                    clearUserSession();
                    setSignOutIncomplete(true);
                  }
                  throw error;
                }
              } finally {
                signOutPending.current = false;
              }
              return;
            }
            case "accountDeleted": {
              // The server has already removed the Auth user. Clear every
              // local trace without expecting a working Firebase session.
              try {
                await import("@/features/bible-audio/engine").then((engine) => engine.stop());
              } catch {
                // Audio is best-effort during account deletion.
              }
              try {
                await clearAudioCache();
                await AsyncStorage.clearAll();
              } catch {
                // Local cleanup is best-effort; the server account is already gone.
              } finally {
                lockSession();
                clearEncryptedImages();
                clearUserSession();
              }
              try {
                await FirebaseAuth.signOut(auth);
              } catch {
                // The Auth user may already be gone.
              }
              return;
            }
            case "requestPasswordReset": {
              const resetEmail = action.email.trim();
              if (!resetEmail.includes("@")) throw new Error("Enter the email address for your account.");

              await httpsCallable(functions, "koinoSendPasswordReset")({ email: resetEmail, language: action.language ?? "en" });
              return;
            }
            case "sendEmailVerification": {
              const current = auth.currentUser;
              if (!current) throw new Error("Sign in again before requesting a verification email.");
              await sendVerificationEmail(action.language);
              return;
            }
            case "refreshEmailVerification": {
              const verified = await refreshVerifiedEmail();
              action.report?.(verified);
              return;
            }
            case "confirmPasswordReset":
              if (!action.oobCode.trim()) throw new Error("Open the reset link from your email again.");
              if (action.newPassword.length < 10) throw new Error("Use a password with at least 10 characters.");
              await FirebaseAuth.confirmPasswordReset(auth, action.oobCode, action.newPassword);
              return;
            case "changePassword": {
              if (!firebaseUser?.email) throw new Error("Sign in again before changing your password.");
              if (action.newPassword.length < 10) throw new Error("Use a password with at least 10 characters.");

              const credential = FirebaseAuth.EmailAuthProvider.credential(firebaseUser.email, action.currentPassword);
              await FirebaseAuth.reauthenticateWithCredential(firebaseUser, credential);
              await FirebaseAuth.updatePassword(firebaseUser, action.newPassword);
              return;
            }
            case "createGroup": {
              if (!firebaseUser) return;
              if (!auth.currentUser?.emailVerified) await refreshVerifiedEmail().catch(() => undefined);
              if (!expectedUserId) {
                await createGroupForUser(firebaseUser, action.name, profile?.name);
                return;
              }
              if (onboardingCreatePending.current) throw new Error("Community creation is already in progress.");
              onboardingCreatePending.current = true;
              try {
                const isCurrent = () => auth.currentUser?.uid === expectedUserId && sessionGeneration() === generation && !signOutPending.current;
                const progress = await readOnboardingProgress(expectedUserId);
                if (!isCurrent() || progress?.phase !== "journey") throw new Error("The account changed during onboarding.");
                const groupId = progress.creationGroupId ?? id("group");
                if (!progress.creationGroupId) await writeOnboardingProgress(expectedUserId, { ...progress, creationGroupId: groupId });
                if (!isCurrent()) throw new Error("The account changed during onboarding.");
                await createGroupForUser(firebaseUser, action.name, profile?.name, groupId);
              } finally {
                onboardingCreatePending.current = false;
              }
              return;
            }
            case "joinGroup": {
              if (!firebaseUser || auth.currentUser?.uid !== firebaseUser.uid || signOutPending.current) {
                throw new Error("Sign in to request community access.");
              }
              if (!auth.currentUser.emailVerified) await refreshVerifiedEmail().catch(() => undefined);
              if (auth.currentUser?.uid !== firebaseUser.uid || signOutPending.current) {
                throw new Error("Sign in to request community access.");
              }
              const receipt = await joinGroupByInvite(firebaseUser, action.inviteCode, profile?.name);
              if (auth.currentUser?.uid !== firebaseUser.uid || sessionGeneration() !== generation || signOutPending.current) {
                throw new Error("The account changed while joining a community.");
              }
              forgetResolvedInvite(action.inviteCode);
              action.report?.(receipt);
              announceJoinRequestChange(firebaseUser.uid);
              return;
            }
            case "resolveInvite": {
              if (!firebaseUser) throw new Error("Sign in to join a community.");
              const invite = await resolveCommunityInvite(action.code);
              action.report?.(invite);
              return;
            }
            case "setJoinPolicy": {
              if (!firebaseUser) throw new Error("Sign in to change who can join.");
              const groupToUpdate = groups.find((item) => item.id === action.id);
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) return;
              await setGroupJoinPolicy(action.id, action.joinPolicy, action.joinApprovers);
              return;
            }
            case "switchGroup":
              if (!firebaseUser || !userMemberships.some((membership) => membership.groupId === action.id)) return;
              await update(ref(database, `profiles/${firebaseUser.uid}`), { currentGroupId: action.id });
              return;
            case "leaveGroup": {
              if (!firebaseUser) return;
              const groupToLeave = groups.find((item) => item.id === action.id);
              if (!groupToLeave || groupToLeave.ownerId === firebaseUser.uid) return;

              // Clear this device's live presence while membership still allows it.
              await FirebaseDatabase.remove(FirebaseDatabase.ref(database, `presence/${action.id}/${firebaseUser.uid}`)).catch(() => undefined);
              await leaveEncryptedGroup(action.id);
              return;
            }
            case "removeGroupMember": {
              if (!firebaseUser || action.userId === firebaseUser.uid) return;
              const groupToUpdate = groups.find((item) => item.id === action.groupId);
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid || groupToUpdate.ownerId === action.userId) return;

              const membership = memberships.find((item) => item.groupId === action.groupId && item.userId === action.userId);
              if (!membership || membership.role === "owner") return;

              await rotateGroup(action.groupId, action.userId);
              return;
            }
            case "appointGroupLeader": {
              if (!firebaseUser || action.userId === firebaseUser.uid) return;
              const groupToUpdate = groups.find((item) => item.id === action.groupId);
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) {
                throw new Error("Only the community host can appoint group leaders.");
              }

              const membership = memberships.find((item) => item.groupId === action.groupId && item.userId === action.userId);
              if (!membership || membership.role !== "member") {
                throw new Error("Choose a current member of this community.");
              }

              await appointGroupLeader(action.groupId, action.userId);
              return;
            }
            case "removeGroupLeader": {
              if (!firebaseUser) return;
              const groupToUpdate = groups.find((item) => item.id === action.groupId);
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) {
                throw new Error("Only the community host can remove group leaders.");
              }

              const membership = memberships.find((item) => item.groupId === action.groupId && item.userId === action.userId);
              if (!membership || membership.role !== "leader") {
                throw new Error("That member is not a group leader.");
              }

              await removeGroupLeader(action.groupId, action.userId);
              return;
            }
            case "transferGroupOwnership": {
              if (!firebaseUser || action.userId === firebaseUser.uid) return;

              const groupSnapshot = await get(ref(database, `groups/${action.groupId}`));
              const groupToUpdate = groupSnapshot.val() as Group | null;
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) {
                throw new Error("Only the community host can transfer ownership.");
              }

              const [currentOwnerSnapshot, nextOwnerSnapshot] = await Promise.all([
                get(ref(database, `groupMembers/${action.groupId}/${firebaseUser.uid}`)),
                get(ref(database, `groupMembers/${action.groupId}/${action.userId}`)),
              ]);
              const currentOwnerMembership = currentOwnerSnapshot.val() as Membership | null;
              const nextOwnerMembership = nextOwnerSnapshot.val() as Membership | null;
              if (!currentOwnerMembership || !nextOwnerMembership || nextOwnerMembership.userId !== action.userId || nextOwnerMembership.role === "owner") {
                throw new Error("Choose another current member of this community.");
              }

              await rotateGroup(action.groupId, undefined, action.userId);
              return;
            }
            case "updateGroup":
              await update(ref(database, `groups/${action.id}`), { name: action.name.trim(), updatedAt: now() });
              return;
            case "uploadGroupImage": {
              if (developmentMode) throw new Error("Image storage is disabled in KOINO Dev.");
              if (!firebaseUser) return;
              const groupSnapshot = await get(ref(database, `groups/${action.id}`));
              const groupToUpdate = groupSnapshot.val() as Group | null;
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) {
                throw new Error("Only the community host can change the community image.");
              }

              const timestamp = now();
              const path = `${action.id}/${Date.now().toString(36)}.webp`;
              const imageBody = await localUriToArrayBuffer(action.localUri);

              const encryptedImage = await uploadRoomImage(path, imageBody);

              try {
                const url = encryptedImage.url;
                await update(ref(database, `groups/${action.id}`), {
                  image: {
                    ...encryptedImage,
                    url,
                    path,
                    width: 512,
                    height: 512,
                    contentType: "image/webp",
                    updatedAt: timestamp,
                  },
                  updatedAt: timestamp,
                });
              } catch (error) {
                await deleteRoomStoragePath(path);
                throw error;
              }

              await deleteRoomStoragePath(groupToUpdate.image?.path);
              return;
            }
            case "deleteGroupImage": {
              if (developmentMode) throw new Error("Image storage is disabled in KOINO Dev.");
              if (!firebaseUser) return;
              const groupSnapshot = await get(ref(database, `groups/${action.id}`));
              const groupToUpdate = groupSnapshot.val() as Group | null;
              if (!groupToUpdate || groupToUpdate.ownerId !== firebaseUser.uid) {
                throw new Error("Only the community host can delete the community image.");
              }

              await update(ref(database, `groups/${action.id}`), { image: null, updatedAt: now() });
              await deleteRoomStoragePath(groupToUpdate.image?.path);
              return;
            }
            case "uploadUserAvatar": {
              if (developmentMode) throw new Error("Image storage is disabled in KOINO Dev.");
              if (!firebaseUser) return;
              const profileSnapshot = await get(ref(database, `profiles/${firebaseUser.uid}`));
              const profileToUpdate = profileSnapshot.val() as Profile | null;
              const timestamp = now();
              const path = `${firebaseUser.uid}/${Date.now().toString(36)}.webp`;
              const imageBody = await localUriToArrayBuffer(action.localUri);

              const encryptedImage = await uploadUserAvatar(path, imageBody);

              try {
                const url = encryptedImage.url;
                const image: Profile["image"] = {
                  ...encryptedImage,
                  url,
                  path,
                  width: 512,
                  height: 512,
                  contentType: "image/webp",
                  updatedAt: timestamp,
                };
                await update(ref(database), await profileAndMembershipImageUpdates(firebaseUser.uid, image));
              } catch (error) {
                await deleteUserAvatarStoragePath(path);
                throw error;
              }

              void deleteUserAvatarStoragePath(profileToUpdate?.image?.path);
              return;
            }
            case "deleteUserAvatar": {
              if (developmentMode) throw new Error("Image storage is disabled in KOINO Dev.");
              if (!firebaseUser) return;
              const profileSnapshot = await get(ref(database, `profiles/${firebaseUser.uid}`));
              const profileToUpdate = profileSnapshot.val() as Profile | null;

              await update(ref(database), await profileAndMembershipImageUpdates(firebaseUser.uid, null));
              void deleteUserAvatarStoragePath(profileToUpdate?.image?.path);
              return;
            }
            case "deleteGroup": {
              const groupSnapshot = await get(ref(database, `groups/${action.id}`));
              const groupToDelete = groupSnapshot.val() as Group | null;
              if (!firebaseUser || !groupToDelete || groupToDelete.ownerId !== firebaseUser.uid) return;

              await deleteEncryptedGroup(action.id);
              await deleteRoomStoragePath(groupToDelete.image?.path);
              return;
            }
            case "submitCheckIn": {
              if (!firebaseUser || !profile?.currentGroupId) throw new CheckInSubmissionError("unavailable");
              const timestamp = now();
              const todayKey = localDayKey(timestamp);
              const pendingKey = `${firebaseUser.uid}:${profile.currentGroupId}:${todayKey}`;
              if (pendingCheckInKeys.has(pendingKey)) throw new CheckInSubmissionError("in_progress");

              if (checkInExistsForDay([...checkIns, ...privateCheckIns], firebaseUser.uid, profile.currentGroupId, todayKey)) {
                throw new CheckInSubmissionError("already_submitted");
              }
              pendingCheckInKeys.add(pendingKey);

              try {
                const verses = actionVerses(action);
                const checkIn: CheckIn = {
                  id: id("checkin"),
                  userId: firebaseUser.uid,
                  groupId: profile.currentGroupId,
                  dayKey: todayKey,
                  mood: action.mood,
                  readToday: action.readToday,
                  reflectionText: action.reflectionText.trim(),
                  visibility: action.visibility,
                  ...(verses[0] ? { verse: verses[0], verses } : {}),
                  createdAt: timestamp,
                };

                await claimCheckInDay(firebaseUser.uid, profile.currentGroupId, todayKey, {
                  dayKey: todayKey,
                  checkInId: checkIn.id,
                  visibility: action.visibility,
                  status: "pending",
                  createdAt: Date.now(),
                });

                try {
                  if (action.visibility === "group") {
                    await set(ref(database, `checkIns/${profile.currentGroupId}/${checkIn.id}`), checkIn);
                    setCheckIns((current) => current.some((item) => item.id === checkIn.id) ? current : [...current, checkIn]);
                    olderCheckInsRef.current = mergeFirebaseRecords(olderCheckInsRef.current, [checkIn]);
                  } else {
                    const entry: JournalEntry = {
                      id: id("journal"),
                      userId: firebaseUser.uid,
                      journalType: "heart_checkin",
                      body: action.reflectionText.trim() || "Private check-in",
                      source: "private_check_in",
                      entryKind: "reflection",
                      mood: action.mood,
                      ...(action.heartMood ? { heartMood: action.heartMood } : {}),
                      isPrivate: true,
                      ...(verses[0] ? { verse: verses[0], verses } : {}),
                      createdAt: timestamp,
                      updatedAt: timestamp,
                    };
                    await update(ref(database), {
                      [`privateCheckIns/${firebaseUser.uid}/${checkIn.id}`]: checkIn,
                      [`journalEntries/${firebaseUser.uid}/${entry.id}`]: entry,
                    });
                    setPrivateCheckIns((current) => current.some((item) => item.id === checkIn.id) ? current : [...current, checkIn]);
                    olderPrivateCheckInsRef.current = mergeFirebaseRecords(olderPrivateCheckInsRef.current, [checkIn]);
                    setJournalEntries((current) => current.some((item) => item.id === entry.id) ? current : [...current, entry]);
                    olderJournalEntriesRef.current = mergeFirebaseRecords(olderJournalEntriesRef.current, [entry]);
                  }
                } catch (error) {
                  await releaseCheckInClaim(firebaseUser.uid, profile.currentGroupId, todayKey, checkIn.id).catch(() => undefined);
                  throw error;
                }
                await commitCheckInClaim(firebaseUser.uid, profile.currentGroupId, todayKey, checkIn.id).catch(() => undefined);
               } finally {
                 pendingCheckInKeys.delete(pendingKey);
               }
               return;
             }
             case "updateCheckIn": {
               if (!firebaseUser || !profile?.currentGroupId) return;
               if (!action.reflectionText.trim()) return;
               const existingCheckIn = checkIns.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
               if (!existingCheckIn || existingCheckIn.userId !== firebaseUser.uid) return;
               await update(ref(database, `checkIns/${profile.currentGroupId}/${action.id}`), {
                 mood: action.mood,
                 readToday: action.readToday,
                 reflectionText: action.reflectionText.trim(),
                 visibility: action.visibility,
                 verse: actionVerses(action)[0] ?? null,
                 verses: actionVerses(action).length ? actionVerses(action) : null,
               });
               setCheckIns((current) => current.map((item) => item.id === action.id ? {
                 ...item,
                 mood: action.mood,
                 readToday: action.readToday,
                 reflectionText: action.reflectionText.trim(),
                 visibility: action.visibility,
                 verse: actionVerses(action)[0],
                 verses: actionVerses(action).length ? actionVerses(action) : undefined,
               } : item));
               olderCheckInsRef.current = olderCheckInsRef.current.map((item) => item.id === action.id ? {
                 ...item,
                 mood: action.mood,
                 readToday: action.readToday,
                 reflectionText: action.reflectionText.trim(),
                 visibility: action.visibility,
                 verse: actionVerses(action)[0],
                 verses: actionVerses(action).length ? actionVerses(action) : undefined,
               } : item);
               return;
             }
             case "createPost": {
               const verses = actionVerses(action);
               const groupId = scopedPost ? scopedPost.groupId : profile?.currentGroupId;
               const canPublish = scopedPost ? () => canShareJournal(scopedPost.groupId) : undefined;
               if (!firebaseUser || !groupId || !validPostContent(action.kind, action.body, verses, action.audio) || (canPublish && !canPublish())) {
                 if (scopedPost) throw new Error("The selected community is no longer available.");
                 return;
               }
               const post: Post = {
                 id: id("post"),
                 userId: firebaseUser.uid,
                 groupId,
                 kind: normalizePostKind(action.kind),
                 ...(postSupportsTitle(action.kind) && action.title?.trim() ? { title: action.title.trim() } : {}),
                 body: action.body.trim(),
                 ...(action.audio ? { audio: action.audio } : {}),
                 ...(verses[0] ? { verse: verses[0], verses } : {}),
                 createdAt: now(),
               };
               await set(ref(database, `posts/${groupId}/${post.id}`), post, canPublish);
               return;
             }
             case "editPost": {
               if (!firebaseUser || !profile?.currentGroupId) return;
               const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
               if (!post || post.userId !== firebaseUser.uid) return;
               const verses = actionVerses(action);
               if (!validPostContent(action.kind, action.body, verses, action.audio === null ? undefined : action.audio ?? post.audio)) return;
               await update(ref(database, `posts/${profile.currentGroupId}/${action.id}`), {
                 body: action.body.trim(),
                 kind: normalizePostKind(action.kind),
                 ...(action.audio !== undefined ? { audio: action.audio } : {}),
                 ...(postSupportsTitle(action.kind) && action.title !== undefined ? { title: action.title.trim() || null } : {}),
                 verse: verses[0] ?? null,
                 verses: verses.length ? verses : null,
                 // Note: We don't update createdAt to preserve the original timestamp
                 // We also don't update answeredAt or answeredMarkedAt for prayer requests
               });
               setPosts((current) => current.map((item) => item.id === action.id ? {
                 ...item,
                 body: action.body.trim(),
                 kind: normalizePostKind(action.kind),
                 ...(postSupportsTitle(action.kind) ? { title: action.title?.trim() || undefined } : {}),
                 verse: verses[0],
                 verses: verses.length ? verses : undefined,
               } : item));
               olderPostsRef.current = olderPostsRef.current.map((item) => item.id === action.id ? {
                 ...item,
                 body: action.body.trim(),
                 kind: normalizePostKind(action.kind),
                 ...(postSupportsTitle(action.kind) ? { title: action.title?.trim() || undefined } : {}),
                 verse: verses[0],
                 verses: verses.length ? verses : undefined,
               } : item);
               if (action.audio === null && post.audio) void deleteAudioClip(post.audio);
               return;
             }
             case "markPrayerAnswered": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!post || post.userId !== firebaseUser.uid || post.kind !== "prayer_request") return;
              const timestamp = now();
              await update(ref(database, `posts/${profile.currentGroupId}/${action.id}`), {
                answeredAt: timestamp,
                answeredMarkedAt: timestamp,
                answeredUpdate: action.answeredUpdate?.trim() || null,
              });
              setPosts((current) => current.map((item) => item.id === action.id ? {
                ...item,
                answeredAt: timestamp,
                answeredMarkedAt: timestamp,
                answeredUpdate: action.answeredUpdate?.trim() || undefined,
              } : item));
              olderPostsRef.current = olderPostsRef.current.map((item) => item.id === action.id ? {
                ...item,
                answeredAt: timestamp,
                answeredMarkedAt: timestamp,
                answeredUpdate: action.answeredUpdate?.trim() || undefined,
              } : item);
              return;
            }
            case "updatePrayerAnswer": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!post || post.userId !== firebaseUser.uid || post.kind !== "prayer_request" || !post.answeredAt) return;
              await update(ref(database, `posts/${profile.currentGroupId}/${action.id}`), {
                answeredUpdate: action.answeredUpdate?.trim() || null,
              });
              setPosts((current) => current.map((item) => item.id === action.id ? {
                ...item,
                answeredUpdate: action.answeredUpdate?.trim() || undefined,
              } : item));
              olderPostsRef.current = olderPostsRef.current.map((item) => item.id === action.id ? {
                ...item,
                answeredUpdate: action.answeredUpdate?.trim() || undefined,
              } : item);
              return;
            }
            case "unmarkPrayerAnswered": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!post || post.userId !== firebaseUser.uid || post.kind !== "prayer_request") return;
              await update(ref(database, `posts/${profile.currentGroupId}/${action.id}`), {
                answeredAt: null,
                answeredMarkedAt: null,
                answeredUpdate: null,
              });
              setPosts((current) => current.map((item) => item.id === action.id ? {
                ...item,
                answeredAt: undefined,
                answeredMarkedAt: undefined,
                answeredUpdate: undefined,
              } : item));
              olderPostsRef.current = olderPostsRef.current.map((item) => item.id === action.id ? {
                ...item,
                answeredAt: undefined,
                answeredMarkedAt: undefined,
                answeredUpdate: undefined,
              } : item);
              return;
            }
            case "deleteCheckIn": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const checkIn = checkIns.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!checkIn || checkIn.userId !== firebaseUser.uid) return;
              await deleteFeedItemWithChildren(profile.currentGroupId, "check_in", action.id, firebaseUser.uid);
              setCheckIns((current) => current.filter((item) => item.id !== action.id));
              olderCheckInsRef.current = olderCheckInsRef.current.filter((item) => item.id !== action.id);
              const dayKey = checkIn.dayKey ?? localDayKey(checkIn.createdAt);
              if (dayKey) await releaseDeletedCheckInClaim(firebaseUser.uid, checkIn.groupId, dayKey, checkIn.id);
              return;
            }
            case "deletePost": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!post || post.userId !== firebaseUser.uid) return;
              const replyAudio = replies
                .filter((item) => item.targetType === "post" && item.targetId === action.id)
                .map((item) => item.audio);
              await deleteFeedItemWithChildren(profile.currentGroupId, "post", action.id, firebaseUser.uid);
              await Promise.all([deleteAudioClip(post.audio), ...replyAudio.map((audio) => deleteAudioClip(audio))]);
              setPosts((current) => current.filter((item) => item.id !== action.id));
              olderPostsRef.current = olderPostsRef.current.filter((item) => item.id !== action.id);
              return;
            }
            case "setPostVisibility": {
              if (!firebaseUser || !profile?.currentGroupId || action.visibility !== "private") return;
              const post = posts.find((item) => item.id === action.id && item.groupId === profile.currentGroupId);
              if (!post || post.userId !== firebaseUser.uid) return;
              await movePostToJournal(post, action.journalEntryId);
              return;
            }
            case "setCheckInVisibility": {
              await moveCheckInVisibility(action.id, action.visibility);
              return;
            }
            case "setJournalVisibility": {
              if (!firebaseUser) return;
              const entry = journalEntries.find((item) => item.id === action.id && item.userId === firebaseUser.uid);
              if (!entry) return;
              if (action.visibility === "group") {
                await publishJournalEntry(entry);
                return;
              }
              const checkInId = entry.sharedCheckInId ?? entry.linkedCheckInId;
              if (checkInId) {
                await moveCheckInVisibility(checkInId, "private");
                return;
              }
              if (entry.source === "private_check_in") {
                const hidden = privateCheckIns.find((item) => item.userId === firebaseUser.uid && item.createdAt === entry.createdAt);
                if (hidden) await moveCheckInVisibility(hidden.id, "private");
                return;
              }
              if (!entry.sharedPostId) return;
              const post = posts.find((item) => item.id === entry.sharedPostId && item.groupId === profile?.currentGroupId);
              if (post && post.userId === firebaseUser.uid) {
                await movePostToJournal(post);
                return;
              }
              const updated: JournalEntry = { ...entry, isPrivate: true, updatedAt: now() };
              await update(ref(database, `journalEntries/${firebaseUser.uid}/${entry.id}`), {
                isPrivate: true,
                updatedAt: updated.updatedAt,
              });
              upsertJournalEntry(updated);
              return;
            }
            case "createEvent": {
              const groupId = profile?.currentGroupId;
              if (!firebaseUser || !groupId || action.groupId !== groupId) return;
              if (!isGroupEventKind(action.draft.kind) || eventDraftProblem(action.draft)) {
                throw new Error("This event is not complete yet.");
              }
              const timestamp = now();
              const event: GroupEvent = {
                id: id("event"),
                groupId,
                userId: firebaseUser.uid,
                kind: action.draft.kind,
                title: action.draft.title.trim(),
                ...(action.draft.description?.trim() ? { description: action.draft.description.trim() } : {}),
                startAt: new Date(action.draft.startAt).toISOString(),
                endAt: new Date(action.draft.endAt).toISOString(),
                ...(action.draft.timeZone ? { timeZone: action.draft.timeZone } : {}),
                ...(action.draft.location?.trim() ? { location: action.draft.location.trim() } : {}),
                ...(action.draft.meetingUrl?.trim() ? { meetingUrl: action.draft.meetingUrl.trim() } : {}),
                reminderMinutes: normalizeEventReminderMinutes(action.draft.reminderMinutes),
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              const rsvp: EventRsvp = {
                id: firebaseUser.uid,
                userId: firebaseUser.uid,
                groupId,
                eventId: event.id,
                status: "going",
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              await set(ref(database, `groupEvents/${groupId}/${event.id}`), event);
              await set(ref(database, `eventRsvps/${groupId}/${event.id}/${firebaseUser.uid}`), rsvp);
              setGroupEvents((current) => sortGroupEvents([...current.filter((item) => item.id !== event.id), event]));
              setEventRsvps((current) => [
                ...current.filter((item) => !(item.eventId === event.id && item.userId === firebaseUser.uid)),
                rsvp,
              ]);
              return;
            }
            case "updateEvent": {
              const groupId = profile?.currentGroupId;
              if (!firebaseUser || !groupId || action.groupId !== groupId) return;
              const existing = groupEvents.find((item) => item.id === action.id && item.groupId === groupId);
              if (!existing || existing.userId !== firebaseUser.uid) return;
              if (!isGroupEventKind(action.draft.kind) || eventDraftProblem(action.draft)) {
                throw new Error("This event is not complete yet.");
              }
              const updated: GroupEvent = {
                ...existing,
                kind: action.draft.kind,
                title: action.draft.title.trim(),
                startAt: new Date(action.draft.startAt).toISOString(),
                endAt: new Date(action.draft.endAt).toISOString(),
                reminderMinutes: normalizeEventReminderMinutes(action.draft.reminderMinutes),
                updatedAt: now(),
              };
              await update(ref(database, `groupEvents/${groupId}/${action.id}`), {
                kind: updated.kind,
                title: updated.title,
                description: action.draft.description?.trim() || null,
                startAt: updated.startAt,
                endAt: updated.endAt,
                timeZone: action.draft.timeZone || null,
                location: action.draft.location?.trim() || null,
                meetingUrl: action.draft.meetingUrl?.trim() || null,
                reminderMinutes: updated.reminderMinutes,
                updatedAt: updated.updatedAt,
              });
              setGroupEvents((current) => sortGroupEvents(current.map((item) => item.id === action.id ? updated : item)));
              return;
            }
            case "deleteEvent": {
              const groupId = profile?.currentGroupId;
              if (!firebaseUser || !groupId || action.groupId !== groupId) return;
              const existing = groupEvents.find((item) => item.id === action.id && item.groupId === groupId);
              const ownerId = groups.find((item) => item.id === groupId)?.ownerId;
              if (!existing || (existing.userId !== firebaseUser.uid && ownerId !== firebaseUser.uid)) return;
              await update(ref(database), {
                [`groupEvents/${groupId}/${action.id}`]: null,
                [`eventRsvps/${groupId}/${action.id}/${firebaseUser.uid}`]: null,
              });
              setGroupEvents((current) => current.filter((item) => item.id !== action.id));
              setEventRsvps((current) => current.filter((item) => item.eventId !== action.id));
              return;
            }
            case "setEventRsvp": {
              const groupId = profile?.currentGroupId;
              if (!firebaseUser || !groupId || action.groupId !== groupId) return;
              if (!groupEvents.some((item) => item.id === action.eventId && item.groupId === groupId)) return;
              if (!["going", "maybe", "declined"].includes(action.status)) return;
              const existing = eventRsvps.find((item) => item.eventId === action.eventId && item.userId === firebaseUser.uid);
              if (existing?.status === action.status) return;
              const timestamp = now();
              const rsvp: EventRsvp = {
                id: firebaseUser.uid,
                userId: firebaseUser.uid,
                groupId,
                eventId: action.eventId,
                status: action.status,
                createdAt: existing?.createdAt ?? timestamp,
                updatedAt: timestamp,
              };
              await set(ref(database, `eventRsvps/${groupId}/${action.eventId}/${firebaseUser.uid}`), rsvp);
              setEventRsvps((current) => [
                ...current.filter((item) => !(item.eventId === action.eventId && item.userId === firebaseUser.uid)),
                rsvp,
              ]);
              return;
            }
            case "finishPrayer": {
              if (!firebaseUser) return;
              if (action.targetType === "post") {
                if (!profile?.currentGroupId || !posts.some((item) => item.id === action.targetId && item.groupId === profile.currentGroupId)) return;
              } else if (action.targetType === "check_in") {
                if (!profile?.currentGroupId || !checkIns.some((item) => item.id === action.targetId && item.groupId === profile.currentGroupId)) return;
              } else if (action.targetType === "reply") {
                if (!profile?.currentGroupId || !replies.some((item) => item.id === action.targetId)) return;
              } else if (action.targetType === "user") {
                if (!action.recipientUserId) return;
              } else {
                if (!journalEntries.some((item) => item.id === action.targetId && item.userId === firebaseUser.uid)) return;
              }

              const completedAt = now();
              const durationSeconds = Math.max(0, Math.floor((Date.parse(completedAt) - Date.parse(action.startedAt)) / 1000));
              const reactionTargetType =
                action.status === "completed" &&
                (action.targetType === "post" || action.targetType === "check_in" || action.targetType === "reply")
                  ? action.targetType
                  : undefined;

              // Praying again for a request the member already prayed for keeps
              // the original reaction but is still a prayer the owner should see.
              const notifyRequestPrayerAgain = async () => {
                if (action.status !== "completed" || reactionTargetType !== "post") return;
                await leavePrayerNotification({
                  targetType: "post",
                  targetId: action.targetId,
                  recipientUserId: action.recipientUserId,
                  startedAt: action.startedAt,
                  completedAt,
                  durationSeconds,
                  requestTitle: prayerRequestTitle(action.targetId),
                });
              };

              if (reactionTargetType && profile?.currentGroupId) {
                const groupId = profile.currentGroupId;
                const reactionId = prayerReactionId(firebaseUser.uid, reactionTargetType, action.targetId);
                const completionKey = `${groupId}:${reactionId}`;
                if (pendingPrayerCompletionKeys.has(completionKey)) return;

                const existingLocalReaction = prayerReactions.find((reaction) =>
                  isMatchingPrayerReaction(reaction, firebaseUser.uid, reactionTargetType, action.targetId),
                );
                if (existingLocalReaction) {
                  if (existingLocalReaction.id === reactionId) {
                    await set(
                      ref(database, `prayerSessions/${firebaseUser.uid}/${reactionId}`),
                      prayerSessionFromReaction(existingLocalReaction, action.recipientUserId),
                    );
                  }
                  await notifyRequestPrayerAgain();
                  return;
                }

                const reaction: PrayerReaction = {
                  id: reactionId,
                  userId: firebaseUser.uid,
                  targetType: reactionTargetType,
                  targetId: action.targetId,
                  startedAt: action.startedAt,
                  completedAt,
                  durationSeconds,
                  createdAt: completedAt,
                };
                const session = prayerSessionFromReaction(reaction, action.recipientUserId);

                pendingPrayerCompletionKeys.add(completionKey);
                setPrayerReactions((current) =>
                  current.some((item) => isMatchingPrayerReaction(item, firebaseUser.uid, reactionTargetType, action.targetId))
                    ? current
                    : [...current, reaction],
                );

                let reactionCommitted = false;
                try {
                  const persistedSnapshot = await get(query(
                    ref(database, `prayerReactions/${groupId}`),
                    orderByChild("targetId"),
                    equalTo(action.targetId),
                  ));
                  const persistedReaction = asArray<PrayerReaction>(persistedSnapshot.val()).find((item) =>
                    isMatchingPrayerReaction(item, firebaseUser.uid, reactionTargetType, action.targetId),
                  );

                  if (persistedReaction) {
                    setPrayerReactions((current) => {
                      const withoutOptimisticReaction = current.filter((item) => item.id !== reactionId);
                      return withoutOptimisticReaction.some((item) =>
                        isMatchingPrayerReaction(item, firebaseUser.uid, reactionTargetType, action.targetId),
                      )
                        ? withoutOptimisticReaction
                        : [...withoutOptimisticReaction, persistedReaction];
                    });
                    if (persistedReaction.id === reactionId) {
                      await set(
                        ref(database, `prayerSessions/${firebaseUser.uid}/${reactionId}`),
                        prayerSessionFromReaction(persistedReaction, action.recipientUserId),
                      );
                    }
                    await notifyRequestPrayerAgain();
                    return;
                  }

                  const transaction = await runTransaction(
                    ref(database, `prayerReactions/${groupId}/${reactionId}`),
                    (current) => (current ? undefined : reaction),
                  );
                  if (!transaction.committed) {
                    const existingTransactionReaction = transaction.snapshot.val() as PrayerReaction | null;
                    if (
                      existingTransactionReaction &&
                      isMatchingPrayerReaction(existingTransactionReaction, firebaseUser.uid, reactionTargetType, action.targetId)
                    ) {
                      await set(
                        ref(database, `prayerSessions/${firebaseUser.uid}/${reactionId}`),
                        prayerSessionFromReaction(existingTransactionReaction, action.recipientUserId),
                      );
                      await notifyRequestPrayerAgain();
                      return;
                    }
                    setPrayerReactions((current) =>
                      current.filter(
                        (item) =>
                          !(
                            item.id === reaction.id &&
                            item.startedAt === reaction.startedAt &&
                            item.completedAt === reaction.completedAt &&
                            item.createdAt === reaction.createdAt
                          ),
                      ),
                    );
                    throw new Error("Prayer completion could not be saved.");
                  }

                  reactionCommitted = true;
                  await set(ref(database, `prayerSessions/${firebaseUser.uid}/${session.id}`), session);
                  if (action.status === "completed" && reactionTargetType === "post") {
                    await leavePrayerNotification({
                      targetType: "post",
                      targetId: action.targetId,
                      recipientUserId: action.recipientUserId,
                      startedAt: action.startedAt,
                      completedAt,
                      durationSeconds,
                      requestTitle: prayerRequestTitle(action.targetId),
                    });
                  }
                } catch (error) {
                  if (!reactionCommitted) {
                    setPrayerReactions((current) =>
                      current.filter(
                        (item) =>
                          !(
                            item.id === reaction.id &&
                            item.startedAt === reaction.startedAt &&
                            item.completedAt === reaction.completedAt &&
                            item.createdAt === reaction.createdAt
                          ),
                      ),
                    );
                  }
                  throw error;
                } finally {
                  pendingPrayerCompletionKeys.delete(completionKey);
                }
                return;
              }

              const session: PrayerSession = {
                id: id("prayersession"),
                userId: firebaseUser.uid,
                targetType: action.targetType,
                targetId: action.targetId,
                ...(action.recipientUserId ? { recipientUserId: action.recipientUserId } : {}),
                startedAt: action.startedAt,
                completedAt,
                status: action.status,
              };

              await set(ref(database, `prayerSessions/${firebaseUser.uid}/${session.id}`), session);

              if (action.status === "completed" && (action.targetType === "user" || action.targetType === "post")) {
                await leavePrayerNotification({
                  targetType: action.targetType,
                  targetId: action.targetId,
                  recipientUserId: action.recipientUserId,
                  startedAt: action.startedAt,
                  completedAt,
                  durationSeconds,
                  requestTitle: action.targetType === "post" ? prayerRequestTitle(action.targetId) : undefined,
                });
              }

              return;
            }
            case "unpray": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const reactionId = prayerReactionId(firebaseUser.uid, action.targetType, action.targetId);
              await remove(ref(database, `prayerReactions/${profile.currentGroupId}/${reactionId}`));
              setPrayerReactions((current) => current.filter((reaction) => reaction.id !== reactionId));
              olderPrayerReactionsRef.current = olderPrayerReactionsRef.current.filter((reaction) => reaction.id !== reactionId);
              return;
            }
            case "togglePostReaction": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              if (action.targetType === "post") {
                const post = posts.find((item) => item.id === action.targetId && item.groupId === profile.currentGroupId);
                if (!post) return;
              } else if (!checkIns.some((item) => item.id === action.targetId && item.groupId === profile.currentGroupId)) {
                return;
              }

              const reactionId = postReactionId(firebaseUser.uid, action.targetType, action.targetId);
              const groupId = profile.currentGroupId;
              const existingReactions = postReactions.filter((reaction) =>
                reaction.userId === firebaseUser.uid &&
                reaction.targetType === action.targetType &&
                reaction.targetId === action.targetId,
              );
              if (existingReactions.length) {
                if (action.mode === "ensure") return;
                await update(ref(database), Object.fromEntries(
                  existingReactions.map((reaction) => [`postReactions/${groupId}/${reaction.id}`, null]),
                ));
                const removedIds = new Set(existingReactions.map((reaction) => reaction.id));
                setPostReactions((current) => current.filter((reaction) => !removedIds.has(reaction.id)));
                olderPostReactionsRef.current = olderPostReactionsRef.current.filter((reaction) => !removedIds.has(reaction.id));
                return;
              }

              const reaction: PostReaction = {
                id: reactionId,
                userId: firebaseUser.uid,
                targetType: action.targetType,
                targetId: action.targetId,
                kind: "like",
                createdAt: now(),
              };
              await set(ref(database, `postReactions/${groupId}/${reactionId}`), reaction);
              setPostReactions((current) => mergeFirebaseRecords(current, [reaction]));
              return;
            }

            case "createReply": {
              if (!firebaseUser || !profile?.currentGroupId || (!action.body.trim() && !action.audio)) return;
              const reply: Reply = {
                id: action.replyId ?? id("reply"),
                userId: firebaseUser.uid,
                targetType: action.targetType,
                targetId: action.targetId,
                body: action.body.trim().slice(0, 500),
                ...(action.audio ? { audio: action.audio } : {}),
                mentionUserIds: resolveMentionIds(action.body, memberships),
                createdAt: now(),
              };
              await set(ref(database, `replies/${profile.currentGroupId}/${reply.id}`), reply);
              return;
            }
            case "deleteReply": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const reply = replies.find((item) => item.id === action.id);
              if (!reply || reply.userId !== firebaseUser.uid) return;
              const reactionDeletes = prayerReactions
                .filter((reaction) => reaction.targetType === "reply" && reaction.targetId === action.id)
                .reduce<Record<string, null>>((deletes, reaction) => {
                  deletes[`prayerReactions/${profile.currentGroupId}/${reaction.id}`] = null;
                  return deletes;
                }, {});
              await update(ref(database), {
                ...reactionDeletes,
                [`replies/${profile.currentGroupId}/${action.id}`]: null,
              });
              await deleteAudioClip(reply.audio);
              setReplies((current) => current.filter((item) => item.id !== action.id));
              setPrayerReactions((current) => current.filter((reaction) => reaction.targetType !== "reply" || reaction.targetId !== action.id));
              olderRepliesRef.current = olderRepliesRef.current.filter((item) => item.id !== action.id);
              olderPrayerReactionsRef.current = olderPrayerReactionsRef.current.filter((reaction) => reaction.targetType !== "reply" || reaction.targetId !== action.id);
              return;
            }
            case "createJournalEntry": {
              const journalVerses = actionVerses(action);
              const verseOnlyPost = normalizePostKind(action.entryKind ?? "post") === "post" && journalVerses.length > 0;
              if (!firebaseUser || (!action.body.trim() && !action.audio && !verseOnlyPost)) {
                if (journalScope || sharedJournalMutation) throw new Error("The journal entry could not be saved.");
                return;
              }
              if (!journalAccountIsCurrent()) throw new Error("The journal account changed.");
              const groupId = action.shareWithGroup ? journalScope?.groupId : undefined;
              const canShare = () => canShareJournal(groupId);
              if (action.shareWithGroup && !canShare()) throw new Error("The selected community is no longer available.");
              const sharedAudio = action.audio && groupId ? await copyAudioForShare(action.audio, groupId) : undefined;
              if (!journalAccountIsCurrent()) throw new Error("The journal account changed.");
              const timestamp = now();
              const postId = groupId ? id("post") : undefined;
              const verses = actionVerses(action);
              const entry: JournalEntry = {
                id: id("journal"),
                userId: firebaseUser.uid,
                journalType: action.journalType ?? (action.entryKind === "prayer_request" || action.entryKind === "prayer_moment" ? "prayer" : action.entryKind === "praise" ? "answered_prayer" : action.entryKind === "scripture" ? "scripture_note" : "reflection"),
                ...(normalizePostKind(action.entryKind ?? "post") === "prayer_request" && action.title?.trim() ? { title: action.title.trim() } : {}),
                body: action.body.trim(),
                ...(action.audio ? { audio: action.audio } : {}),
                source: "manual",
                entryKind: normalizePostKind(action.entryKind ?? "post"),
                ...(action.heartMood ? { heartMood: action.heartMood } : {}),
                isPrivate: !postId,
                ...(verses[0] ? { verse: verses[0], verses } : {}),
                ...(postId ? { sharedPostId: postId } : {}),
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              if (postId && groupId) {
                const postKind = normalizePostKind(action.entryKind ?? "post");
                const post: Post = {
                  id: postId,
                  userId: firebaseUser.uid,
                  groupId,
                  kind: postKind,
                  ...(postSupportsTitle(postKind) && action.title?.trim() ? { title: action.title.trim() } : {}),
                  body: action.body.trim(),
                  ...(sharedAudio ? { audio: sharedAudio } : {}),
                  ...(verses[0] ? { verse: verses[0], verses } : {}),
                  createdAt: timestamp,
                };
                await update(ref(database), {
                  [`journalEntries/${firebaseUser.uid}/${entry.id}`]: entry,
                  [`posts/${groupId}/${post.id}`]: post,
                }, canShare);
                return;
              }
              await set(ref(database, `journalEntries/${firebaseUser.uid}/${entry.id}`), entry, journalScope ? journalAccountIsCurrent : undefined);
              return;
            }
            case "updateJournalEntry": {
              if (!firebaseUser || !journalAccountIsCurrent()) {
                if (journalScope) throw new Error("The journal account changed.");
                return;
              }
              const updatedAt = now();
              const previousEntry = journalEntries.find((item) => item.id === action.id && item.userId === firebaseUser.uid);
              await update(ref(database, `journalEntries/${firebaseUser.uid}/${action.id}`), {
                body: action.body.trim(),
                title: normalizePostKind(action.entryKind ?? "post") === "prayer_request" ? action.title?.trim() || null : null,
                entryKind: action.entryKind ? normalizePostKind(action.entryKind) : null,
                journalType: action.journalType ?? null,
                heartMood: action.heartMood ?? null,
                verse: actionVerses(action)[0] ?? null,
                verses: actionVerses(action).length ? actionVerses(action) : null,
                ...(action.audio !== undefined ? { audio: action.audio } : {}),
                ...(journalScope ? {} : { sharedPostId: action.sharedPostId ?? null, sharedCheckInId: action.sharedCheckInId ?? null }),
                images: null,
                updatedAt,
              }, journalAccountIsCurrent);
              if (!journalAccountIsCurrent()) return;
              if (action.audio === null && previousEntry?.audio) void deleteAudioClip(previousEntry.audio);
              setJournalEntries((current) => current.map((entry) => entry.id === action.id ? {
                ...entry,
                body: action.body.trim(),
                title: action.title?.trim() || undefined,
                entryKind: action.entryKind,
                journalType: action.journalType,
                heartMood: action.heartMood,
                verse: actionVerses(action)[0],
                verses: actionVerses(action).length ? actionVerses(action) : undefined,
                ...(journalScope ? {} : { sharedPostId: action.sharedPostId }),
                images: undefined,
                updatedAt,
              } : entry));
              olderJournalEntriesRef.current = olderJournalEntriesRef.current.map((entry) => entry.id === action.id ? {
                ...entry,
                body: action.body.trim(),
                title: action.title?.trim() || undefined,
                entryKind: action.entryKind,
                journalType: action.journalType,
                heartMood: action.heartMood,
                verse: actionVerses(action)[0],
                verses: actionVerses(action).length ? actionVerses(action) : undefined,
                ...(journalScope ? {} : { sharedPostId: action.sharedPostId }),
                images: undefined,
                updatedAt,
              } : entry);
              return;
            }
            case "deleteJournalEntry": {
              if (!firebaseUser) return;
              const entry = journalEntries.find((item) => item.id === action.id && item.userId === firebaseUser.uid);
              let deletedCheckIn: CheckIn | undefined;
              const updates: Record<string, null> = {
                [`journalEntries/${firebaseUser.uid}/${action.id}`]: null,
              };

              if (entry?.source === "private_check_in") {
                const checkInId = privateCheckIns.find(
                  (checkIn) => checkIn.userId === firebaseUser.uid && checkIn.createdAt === entry.createdAt,
                )?.id;

                if (checkInId) {
                  deletedCheckIn = privateCheckIns.find((item) => item.id === checkInId);
                  updates[`privateCheckIns/${firebaseUser.uid}/${checkInId}`] = null;
                }
              }

              await update(ref(database), updates);
              await deleteAudioClip(entry?.audio);
              setJournalEntries((current) => current.filter((item) => item.id !== action.id));
              olderJournalEntriesRef.current = olderJournalEntriesRef.current.filter((item) => item.id !== action.id);
              if (entry?.source === "private_check_in") {
                setPrivateCheckIns((current) => current.filter((checkIn) => checkIn.createdAt !== entry.createdAt));
                olderPrivateCheckInsRef.current = olderPrivateCheckInsRef.current.filter((checkIn) => checkIn.createdAt !== entry.createdAt);
              }
              if (deletedCheckIn) {
                const dayKey = deletedCheckIn.dayKey ?? localDayKey(deletedCheckIn.createdAt);
                if (dayKey) {
                  await releaseDeletedCheckInClaim(firebaseUser.uid, deletedCheckIn.groupId, dayKey, deletedCheckIn.id);
                }
              }
              return;
            }
            case "startFast": {
              if (!firebaseUser) return;
              const groupId = profile?.currentGroupId;
              const plan = buildFastPlan({
                mode: action.mode,
                schedule: action.schedule,
                startDate: action.startDate,
                startTime: action.startTime,
                durationDays: action.durationDays,
                durationHours: action.durationHours,
              });
              if (openFast(fasts)) throw new Error("Finish or end your current fast before starting another.");
              const timestamp = now();
              const shared = Boolean(action.shareWithGroup && groupId);
              const fast: Fast = {
                id: id("fast"),
                userId: firebaseUser.uid,
                startDate: plan.startDate,
                durationDays: plan.durationDays,
                ...(plan.durationHours ? { durationHours: plan.durationHours } : {}),
                timeZone: action.timeZone.trim() || "UTC",
                startAt: plan.startAt,
                endAt: plan.endAt,
                status: "active",
                alertEnabled: action.alertEnabled,
                createdAt: timestamp,
                updatedAt: timestamp,
                mode: action.mode,
                schedule: plan.schedule,
                visibility: shared ? "group" : "private",
                ...(shared && groupId ? { groupId, sharedAt: timestamp } : {}),
                ...(fastNeedsSafety(action.mode, plan.durationDays, plan.durationHours) ? { safetyAcceptedAt: timestamp } : {}),
              };
              const writes: Record<string, unknown> = {
                [`fasts/${firebaseUser.uid}/${fast.id}`]: fast,
              };
              await update(
                ref(database),
                writes,
                () => auth.currentUser?.uid === firebaseUser.uid && sessionGeneration() === generation,
              );
              if (shared && groupId) {
                // Rules check that the private fast exists, and a sibling path in
                // one multi-path update is not visible to that check. Publish the
                // projection right after the private record.
                try {
                  await set(
                    ref(database, `groupFasts/${groupId}/${fast.id}`),
                    groupFastProjection(fast, groupId, timestamp),
                  );
                } catch {
                  await update(ref(database, `fasts/${firebaseUser.uid}/${fast.id}`), {
                    visibility: "private",
                    groupId: null,
                    sharedAt: null,
                    updatedAt: now(),
                  }).catch(() => undefined);
                  throw new Error("The fast was saved privately because it could not be shared.");
                }
              }
              setFasts((current) => [...current, fast]);
              if (shared && groupId) {
                setGroupFasts((current) => sortGroupFasts([
                  ...current.filter((item) => item.id !== fast.id),
                  groupFastProjection(fast, groupId, timestamp),
                ]));
              }
              return;
            }
            case "updateFast": {
              if (!firebaseUser) return;
              const current = fasts.find((fast) => fast.id === action.id && fast.userId === firebaseUser.uid);
              if (!current) throw new Error("This fast is no longer available.");
              if (current.status === "ended" || fastPlanPhase(current) === "complete") {
                throw new Error("This fast has already ended.");
              }
              if (current.sourceGroupFastId) {
                throw new Error("This fast is shared with your community. End it here, or plan your own fast.");
              }
              const plan = buildFastPlan({
                mode: action.mode,
                schedule: action.schedule,
                startDate: action.startDate,
                startTime: action.startTime,
                durationDays: action.durationDays,
                durationHours: action.durationHours,
              });
              const shared = current.visibility === "group" && current.groupId
                ? groupFasts.find((item) => item.id === current.id && item.groupId === current.groupId)
                : undefined;
              const joined = participantCount(shared) > 0;
              const scheduleChanged = current.startAt !== plan.startAt
                || current.endAt !== plan.endAt
                || current.startDate !== plan.startDate
                || current.durationDays !== plan.durationDays
                || current.durationHours !== plan.durationHours;
              if (joined && scheduleChanged) {
                throw new Error("This fast is locked because someone joined. You can still end it or make it private.");
              }
              const updatedAt = now();
              const updated: Fast = {
                ...current,
                startDate: plan.startDate,
                durationDays: plan.durationDays,
                durationHours: plan.durationHours,
                timeZone: action.timeZone.trim() || current.timeZone,
                startAt: plan.startAt,
                endAt: plan.endAt,
                mode: action.mode,
                schedule: plan.schedule,
                alertEnabled: action.alertEnabled,
                ...(fastNeedsSafety(action.mode, plan.durationDays, plan.durationHours) && !current.safetyAcceptedAt
                  ? { safetyAcceptedAt: updatedAt }
                  : {}),
                updatedAt,
              };
              const writes: Record<string, unknown> = {
                [`fasts/${firebaseUser.uid}/${current.id}/startDate`]: updated.startDate,
                [`fasts/${firebaseUser.uid}/${current.id}/durationDays`]: updated.durationDays,
                [`fasts/${firebaseUser.uid}/${current.id}/durationHours`]: updated.durationHours ?? null,
                [`fasts/${firebaseUser.uid}/${current.id}/timeZone`]: updated.timeZone,
                [`fasts/${firebaseUser.uid}/${current.id}/startAt`]: updated.startAt,
                [`fasts/${firebaseUser.uid}/${current.id}/endAt`]: updated.endAt,
                [`fasts/${firebaseUser.uid}/${current.id}/mode`]: updated.mode,
                [`fasts/${firebaseUser.uid}/${current.id}/schedule`]: updated.schedule,
                [`fasts/${firebaseUser.uid}/${current.id}/alertEnabled`]: updated.alertEnabled,
                [`fasts/${firebaseUser.uid}/${current.id}/safetyAcceptedAt`]: updated.safetyAcceptedAt ?? null,
                [`fasts/${firebaseUser.uid}/${current.id}/updatedAt`]: updatedAt,
              };
              if (shared && current.groupId && !joined) {
                writes[`groupFasts/${current.groupId}/${current.id}`] = groupFastProjection(updated, current.groupId, updatedAt);
              }
              await update(
                ref(database),
                writes,
                () => auth.currentUser?.uid === firebaseUser.uid && sessionGeneration() === generation,
              );
              setFasts((currentFasts) => currentFasts.map((item) => item.id === current.id ? updated : item));
              if (shared && current.groupId && !joined) {
                setGroupFasts((currentGroupFasts) => currentGroupFasts.map((item) => item.id === current.id
                  ? { ...groupFastProjection(updated, current.groupId!, updatedAt), participants: item.participants }
                  : item));
              }
              return;
            }
            case "setFastVisibility": {
              if (!firebaseUser) return;
              const current = fasts.find((fast) => fast.id === action.id && fast.userId === firebaseUser.uid);
              if (!current) throw new Error("This fast is no longer available.");
              if (current.status === "ended" || fastPlanPhase(current) === "complete") {
                throw new Error("This fast has already ended.");
              }
              const groupId = profile?.currentGroupId;
              if (action.shared && !groupId) throw new Error("Choose a community before sharing a fast.");
              const updatedAt = now();
              const writes: Record<string, unknown> = {};
              if (action.shared && groupId) {
                const updated: Fast = {
                  ...current,
                  visibility: "group",
                  groupId,
                  sharedAt: updatedAt,
                  updatedAt,
                };
                writes[`fasts/${firebaseUser.uid}/${current.id}/visibility`] = "group";
                writes[`fasts/${firebaseUser.uid}/${current.id}/groupId`] = groupId;
                writes[`fasts/${firebaseUser.uid}/${current.id}/sharedAt`] = updatedAt;
                writes[`fasts/${firebaseUser.uid}/${current.id}/updatedAt`] = updatedAt;
                writes[`groupFasts/${groupId}/${current.id}`] = groupFastProjection(updated, groupId, updatedAt);
                await update(ref(database), writes);
                setFasts((currentFasts) => currentFasts.map((item) => item.id === current.id ? updated : item));
                setGroupFasts((currentGroupFasts) => sortGroupFasts([
                  ...currentGroupFasts.filter((item) => item.id !== current.id),
                  groupFastProjection(updated, groupId, updatedAt),
                ]));
              } else {
                writes[`fasts/${firebaseUser.uid}/${current.id}/visibility`] = "private";
                writes[`fasts/${firebaseUser.uid}/${current.id}/groupId`] = null;
                writes[`fasts/${firebaseUser.uid}/${current.id}/sharedAt`] = null;
                writes[`fasts/${firebaseUser.uid}/${current.id}/updatedAt`] = updatedAt;
                if (current.groupId) writes[`groupFasts/${current.groupId}/${current.id}`] = null;
                await update(ref(database), writes);
                setFasts((currentFasts) => currentFasts.map((item) => item.id === current.id
                  ? { ...item, visibility: "private", groupId: undefined, sharedAt: undefined, updatedAt }
                  : item));
                if (current.groupId) {
                  setGroupFasts((currentGroupFasts) => currentGroupFasts.filter((item) => item.id !== current.id));
                }
              }
              return;
            }
            case "joinGroupFast": {
              if (!firebaseUser) return;
              const groupId = profile?.currentGroupId;
              if (!groupId || action.groupId !== groupId) return;
              const shared = groupFasts.find((item) => item.id === action.fastId && item.groupId === groupId);
              if (!shared) throw new Error("This fast is no longer available.");
              if (!canJoinGroupFast(shared)) throw new Error("This fast has already started.");
              if (shared.participants?.[firebaseUser.uid]) return;
              const ownOpen = openFast(fasts);
              if (ownOpen && !action.replaceOpenFast) throw new Error("Finish or end your current fast before joining another.");
              const timestamp = now();
              const personalFast: Fast = {
                id: id("fast"),
                userId: firebaseUser.uid,
                startDate: shared.startDate,
                durationDays: shared.durationDays,
                ...(shared.durationHours ? { durationHours: shared.durationHours } : {}),
                timeZone: shared.timeZone || "UTC",
                startAt: shared.startAt,
                endAt: shared.endAt,
                status: "active",
                alertEnabled: true,
                createdAt: timestamp,
                updatedAt: timestamp,
                mode: shared.mode,
                schedule: shared.schedule,
                visibility: "private",
                groupId,
                sourceGroupFastId: shared.id,
                sourceUserId: shared.userId,
              };
              const participant = groupFastParticipant(firebaseUser.uid, timestamp, personalFast.id);
              const writes: Record<string, unknown> = {
                [`fasts/${firebaseUser.uid}/${personalFast.id}`]: personalFast,
                [`groupFasts/${groupId}/${shared.id}/participants/${firebaseUser.uid}`]: participant,
              };
              if (ownOpen) {
                writes[`fasts/${firebaseUser.uid}/${ownOpen.id}/status`] = "ended";
                writes[`fasts/${firebaseUser.uid}/${ownOpen.id}/endedAt`] = timestamp;
                writes[`fasts/${firebaseUser.uid}/${ownOpen.id}/updatedAt`] = timestamp;
                if (ownOpen.visibility === "group" && ownOpen.groupId) {
                  writes[`groupFasts/${ownOpen.groupId}/${ownOpen.id}`] = null;
                }
                if (ownOpen.sourceGroupFastId && ownOpen.groupId) {
                  writes[`groupFasts/${ownOpen.groupId}/${ownOpen.sourceGroupFastId}/participants/${firebaseUser.uid}`] = null;
                }
              }
              await update(
                ref(database),
                writes,
                () => auth.currentUser?.uid === firebaseUser.uid && sessionGeneration() === generation,
              );
              setFasts((current) => [
                ...current.map((item) => ownOpen && item.id === ownOpen.id
                  ? { ...item, status: "ended" as const, endedAt: timestamp, updatedAt: timestamp }
                  : item),
                personalFast,
              ]);
              if (ownOpen?.visibility === "group" && ownOpen.groupId) {
                setGroupFasts((current) => current.filter((item) => item.id !== ownOpen.id));
              }
              if (ownOpen?.sourceGroupFastId && ownOpen.groupId) {
                setGroupFasts((current) => current.map((item) => {
                  if (item.id !== ownOpen.sourceGroupFastId) return item;
                  const participants = { ...(item.participants ?? {}) };
                  delete participants[firebaseUser.uid];
                  return { ...item, participants };
                }));
              }
              setGroupFasts((current) => current.map((item) => item.id === shared.id
                ? { ...item, participants: { ...(item.participants ?? {}), [firebaseUser.uid]: participant } }
                : item));
              return;
            }
            case "leaveGroupFast": {
              if (!firebaseUser) return;
              const groupId = profile?.currentGroupId;
              if (!groupId || action.groupId !== groupId) return;
              const shared = groupFasts.find((item) => item.id === action.fastId && item.groupId === groupId);
              const personal = fasts.find((fast) => fast.sourceGroupFastId === action.fastId && fast.groupId === groupId);
              if (!shared || !personal) return;
              if (Date.now() >= shared.joinCutoffMs) {
                throw new Error("This fast has already started. End your own fast instead.");
              }
              await update(ref(database), {
                [`fasts/${firebaseUser.uid}/${personal.id}`]: null,
                [`groupFasts/${groupId}/${shared.id}/participants/${firebaseUser.uid}`]: null,
              });
              setFasts((current) => current.filter((fast) => fast.id !== personal.id));
              setGroupFasts((current) => current.map((item) => {
                if (item.id !== shared.id) return item;
                const participants = { ...(item.participants ?? {}) };
                delete participants[firebaseUser.uid];
                return { ...item, participants };
              }));
              return;
            }
            case "removeGroupFast": {
              if (!firebaseUser) return;
              const groupId = profile?.currentGroupId;
              if (!groupId || action.groupId !== groupId) return;
              const group = groups.find((item) => item.id === groupId);
              const shared = groupFasts.find((item) => item.id === action.fastId && item.groupId === groupId);
              if (!group || group.ownerId !== firebaseUser.uid || !shared) return;
              await update(ref(database), {
                [`groupFasts/${groupId}/${shared.id}`]: null,
              });
              setGroupFasts((current) => current.filter((item) => item.id !== shared.id));
              return;
            }
            case "endFast": {
              if (!firebaseUser) return;
              const current = fasts.find((fast) => fast.id === action.id && fast.userId === firebaseUser.uid);
              if (!current || current.status === "ended") return;
              const endedAt = now();
              const writes: Record<string, unknown> = {
                [`fasts/${firebaseUser.uid}/${action.id}/status`]: "ended",
                [`fasts/${firebaseUser.uid}/${action.id}/endedAt`]: endedAt,
                [`fasts/${firebaseUser.uid}/${action.id}/updatedAt`]: endedAt,
              };
              if (current.visibility === "group" && current.groupId) {
                writes[`groupFasts/${current.groupId}/${current.id}`] = null;
              }
              if (current.sourceGroupFastId && current.groupId) {
                writes[`groupFasts/${current.groupId}/${current.sourceGroupFastId}/participants/${firebaseUser.uid}`] = null;
              }
              await update(
                ref(database),
                writes,
                () => auth.currentUser?.uid === firebaseUser.uid && sessionGeneration() === generation,
              );
              setFasts((currentFasts) => currentFasts.map((item) => item.id === current.id
                ? { ...item, status: "ended", endedAt, updatedAt: endedAt }
                : item));
              if (current.visibility === "group" && current.groupId) {
                setGroupFasts((currentGroupFasts) => currentGroupFasts.filter((item) => item.id !== current.id));
              }
              if (current.sourceGroupFastId && current.groupId) {
                setGroupFasts((currentGroupFasts) => currentGroupFasts.map((item) => {
                  if (item.id !== current.sourceGroupFastId) return item;
                  const participants = { ...(item.participants ?? {}) };
                  delete participants[firebaseUser.uid];
                  return { ...item, participants };
                }));
              }
              return;
            }
            case "acknowledgeFast": {
              if (!firebaseUser) return;
              const current = fasts.find((fast) => fast.id === action.id && fast.userId === firebaseUser.uid);
              if (!current || current.acknowledgedAt || fastPlanPhase(current) !== "complete") return;
              const acknowledgedAt = now();
              await update(
                ref(database, `fasts/${firebaseUser.uid}/${action.id}`),
                { acknowledgedAt, updatedAt: acknowledgedAt },
                () => auth.currentUser?.uid === firebaseUser.uid && sessionGeneration() === generation,
              );
              return;
            }
            case "saveVerse": {
              if (!firebaseUser) return;
              const identity = savedVerseIdentity(action.verse);
              const key = savedVerseStorageId(action.verse);
              if (!identity || !key) return;
              if (savedVerses.some((verse) => savedVerseIdentity(verse) === identity)) return;
              const timestamp = now();
              const savedVerse: SavedVerse = {
                ...action.verse,
                id: key,
                schema: 2,
                referenceText: action.verse.referenceText ?? action.verse.reference,
                savedAt: timestamp,
                updatedAt: timestamp,
              };
              await persistBookmarkWrites({
                [`savedVerses/${firebaseUser.uid}/${key}`]: savedVerse,
                [`bookmarkTombstones/${firebaseUser.uid}/${key}`]: null,
              });
              if (bookmarkTombstonesRef.current[key]) {
                const next = { ...bookmarkTombstonesRef.current };
                delete next[key];
                bookmarkTombstonesRef.current = next;
                setBookmarkTombstones(next);
              }
              setSavedVerses((verses) => verses.some((verse) => verse.id === key) ? verses : [savedVerse, ...verses]);
              return;
            }
            case "removeSavedVerse": {
              if (!firebaseUser) return;
              const timestamp = now();
              await persistBookmarkWrites({
                [`savedVerses/${firebaseUser.uid}/${action.id}`]: null,
                [`bookmarkTombstones/${firebaseUser.uid}/${action.id}`]: {
                  bookmarkId: action.id,
                  deletedAt: timestamp,
                },
              });
              const nextTombstones = { ...bookmarkTombstonesRef.current, [action.id]: timestamp };
              bookmarkTombstonesRef.current = nextTombstones;
              setBookmarkTombstones(nextTombstones);
              setSavedVerses((current) => current.filter((verse) => verse.id !== action.id));
              return;
            }
            case "updateSavedVerse": {
              if (!firebaseUser) return;
              const timestamp = now();
              const writes: Record<string, unknown> = {
                [`savedVerses/${firebaseUser.uid}/${action.id}/updatedAt`]: timestamp,
              };
              let note: string | undefined;
              if ("collectionId" in action.patch) {
                writes[`savedVerses/${firebaseUser.uid}/${action.id}/collectionId`] = action.patch.collectionId ?? null;
              }
              if ("note" in action.patch) {
                note = action.patch.note?.trim().slice(0, 500);
                writes[`savedVerses/${firebaseUser.uid}/${action.id}/note`] = note ? note : null;
                writes[`savedVerses/${firebaseUser.uid}/${action.id}/noteUpdatedAt`] = timestamp;
              }
              await persistBookmarkWrites(writes);
              setSavedVerses((verses) => verses.map((verse) => verse.id === action.id
                ? {
                    ...verse,
                    updatedAt: timestamp,
                    ...("collectionId" in action.patch ? { collectionId: action.patch.collectionId ?? null } : {}),
                    ...("note" in action.patch ? { note: note || undefined, noteUpdatedAt: timestamp } : {}),
                  }
                : verse));
              return;
            }
            case "touchSavedVerse": {
              if (!firebaseUser) return;
              const current = savedVerses.find((verse) => verse.id === action.id);
              if (current?.lastOpenedAt && Date.now() - Date.parse(current.lastOpenedAt) < 5 * 60_000) return;
              const timestamp = now();
              await persistBookmarkWrites({
                [`savedVerses/${firebaseUser.uid}/${action.id}/lastOpenedAt`]: timestamp,
              });
              setSavedVerses((verses) => verses.map((verse) => verse.id === action.id
                ? { ...verse, lastOpenedAt: timestamp }
                : verse));
              return;
            }
            case "moveSavedVerses": {
              if (!firebaseUser) return;
              const ids = [...new Set(action.ids)];
              if (!ids.length) return;
              const timestamp = now();
              const updates: Record<string, unknown> = {};
              for (const id of ids) {
                updates[`savedVerses/${firebaseUser.uid}/${id}/collectionId`] = action.collectionId ?? null;
                updates[`savedVerses/${firebaseUser.uid}/${id}/updatedAt`] = timestamp;
              }
              await persistBookmarkWrites(updates);
              setSavedVerses((verses) => verses.map((verse) => ids.includes(verse.id)
                ? { ...verse, collectionId: action.collectionId ?? null, updatedAt: timestamp }
                : verse));
              return;
            }
            case "removeSavedVerses": {
              if (!firebaseUser) return;
              const writable = [...new Set(action.ids)];
              if (!writable.length) return;
              const timestamp = now();
              await persistBookmarkWrites({
                ...Object.fromEntries(writable.map((id) => [`savedVerses/${firebaseUser.uid}/${id}`, null])),
                ...Object.fromEntries(writable.map((id) => [`bookmarkTombstones/${firebaseUser.uid}/${id}`, {
                  bookmarkId: id,
                  deletedAt: timestamp,
                }])),
              });
              const nextTombstones = { ...bookmarkTombstonesRef.current };
              for (const id of writable) nextTombstones[id] = timestamp;
              bookmarkTombstonesRef.current = nextTombstones;
              setBookmarkTombstones(nextTombstones);
              setSavedVerses((verses) => verses.filter((verse) => !writable.includes(verse.id)));
              return;
            }
            case "createBookmarkCollection": {
              if (!firebaseUser) return;
              const name = action.name.trim().slice(0, 40);
              if (!name) throw new Error("A collection needs a name.");
              const timestamp = now();
              const collection: BookmarkCollection = {
                id: createBookmarkCollectionId(name, bookmarkCollections),
                name,
                color: action.color,
                sortOrder: bookmarkCollections.length,
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              await persistBookmarkWrites({ [`bookmarkCollections/${firebaseUser.uid}/${collection.id}`]: collection });
              setBookmarkCollections((collections) => sortBookmarkCollections([
                ...collections.filter((item) => item.id !== collection.id),
                collection,
              ]));
              return;
            }
            case "updateBookmarkCollection": {
              if (!firebaseUser) return;
              const current = bookmarkCollections.find((collection) => collection.id === action.id);
              if (!current) return;
              const name = action.name?.trim().slice(0, 40) || current.name;
              const timestamp = now();
              const patch = {
                name,
                color: action.color ?? current.color,
                sortOrder: action.sortOrder ?? current.sortOrder,
                updatedAt: timestamp,
              };
              await persistBookmarkWrites(Object.fromEntries(
                Object.entries(patch).map(([field, value]) => [`bookmarkCollections/${firebaseUser.uid}/${action.id}/${field}`, value]),
              ));
              setBookmarkCollections((collections) => sortBookmarkCollections(collections.map((collection) =>
                collection.id === action.id ? { ...collection, ...patch } : collection)));
              return;
            }
            case "deleteBookmarkCollection": {
              if (!firebaseUser) return;
              const timestamp = now();
              const updates: Record<string, unknown> = {
                [`bookmarkCollections/${firebaseUser.uid}/${action.id}`]: null,
              };
              for (const verse of savedVerses.filter((item) => item.collectionId === action.id)) {
                updates[`savedVerses/${firebaseUser.uid}/${verse.id}/collectionId`] = null;
                updates[`savedVerses/${firebaseUser.uid}/${verse.id}/updatedAt`] = timestamp;
              }
              await persistBookmarkWrites(updates);
              setBookmarkCollections((collections) => collections.filter((collection) => collection.id !== action.id));
              setSavedVerses((verses) => verses.map((verse) => verse.collectionId === action.id
                ? { ...verse, collectionId: null, updatedAt: timestamp }
                : verse));
              return;
            }
            case "setBibleRibbon": {
              if (!firebaseUser) return;
              const { book, chapter, verse } = action.position;
              if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) return;
              const id = ribbonStorageId(book, chapter, verse);
              if (bibleRibbons.some((ribbon) => ribbon.id === id)) return;
              if (bibleRibbons.length >= 5) throw new Error("RIBBON_LIMIT");
              const timestamp = now();
              const ribbon: BibleRibbon = {
                id,
                book,
                chapter,
                verse,
                ...(action.label?.trim() ? { label: action.label.trim().slice(0, 40) } : {}),
                createdAt: timestamp,
                updatedAt: timestamp,
                lastOpenedAt: timestamp,
              };
              await persistBookmarkWrites({ [`bibleRibbons/${firebaseUser.uid}/${id}`]: ribbon });
              setBibleRibbons((ribbons) => sortRibbons([
                ...ribbons.filter((item) => item.id !== ribbon.id),
                ribbon,
              ]));
              return;
            }
            case "moveBibleRibbon": {
              if (!firebaseUser) return;
              const current = bibleRibbons.find((ribbon) => ribbon.id === action.id);
              if (!current) return;
              const { book, chapter, verse } = action.position;
              if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) return;
              const id = ribbonStorageId(book, chapter, verse);
              if (id === current.id) return;
              if (bibleRibbons.some((ribbon) => ribbon.id === id)) throw new Error("RIBBON_EXISTS");
              const timestamp = now();
              const next: BibleRibbon = {
                ...current,
                id,
                book,
                chapter,
                verse,
                updatedAt: timestamp,
                lastOpenedAt: timestamp,
              };
              await persistBookmarkWrites({
                [`bibleRibbons/${firebaseUser.uid}/${current.id}`]: null,
                [`bibleRibbons/${firebaseUser.uid}/${id}`]: next,
              });
              setBibleRibbons((ribbons) => sortRibbons([
                ...ribbons.filter((ribbon) => ribbon.id !== current.id && ribbon.id !== next.id),
                next,
              ]));
              return;
            }
            case "renameBibleRibbon": {
              if (!firebaseUser) return;
              const current = bibleRibbons.find((ribbon) => ribbon.id === action.id);
              if (!current) return;
              const timestamp = now();
              const label = action.label.trim().slice(0, 40);
              const patch = { ...(label ? { label } : { label: null }), updatedAt: timestamp };
              await persistBookmarkWrites(Object.fromEntries(
                Object.entries(patch).map(([field, value]) => [`bibleRibbons/${firebaseUser.uid}/${action.id}/${field}`, value]),
              ));
              setBibleRibbons((ribbons) => ribbons.map((ribbon) => ribbon.id === action.id
                ? { ...ribbon, ...(label ? { label } : { label: undefined }), updatedAt: timestamp }
                : ribbon));
              return;
            }
            case "removeBibleRibbon": {
              if (!firebaseUser) return;
              await persistBookmarkWrites({ [`bibleRibbons/${firebaseUser.uid}/${action.id}`]: null });
              setBibleRibbons((ribbons) => ribbons.filter((ribbon) => ribbon.id !== action.id));
              return;
            }
            case "touchBibleRibbon": {
              if (!firebaseUser) return;
              const current = bibleRibbons.find((ribbon) => ribbon.id === action.id);
              if (!current) return;
              const timestamp = now();
              await persistBookmarkWrites({
                [`bibleRibbons/${firebaseUser.uid}/${action.id}/lastOpenedAt`]: timestamp,
                [`bibleRibbons/${firebaseUser.uid}/${action.id}/updatedAt`]: timestamp,
              });
              setBibleRibbons((ribbons) => sortRibbons(ribbons.map((ribbon) => ribbon.id === action.id
                ? { ...ribbon, lastOpenedAt: timestamp, updatedAt: timestamp }
                : ribbon)));
              return;
            }
            case "highlightVerses": {
              if (!firebaseUser || !isBibleHighlightColor(action.color)) throw new Error("Could not highlight these verses.");
              const timestamp = now();
              const color = normalizeHighlightColor(action.color);
              const existingHighlights = new Map(bibleHighlightMutationsRef.current?.snapshot().map((highlight) => [highlight.id, highlight]));
              const highlights = action.verses
                .map((verse): BibleHighlight | undefined => {
                  const key = bibleReferenceStorageId(verse);
                  if (!key || !verse.book || typeof verse.chapter !== "number" || typeof verse.startVerse !== "number") return undefined;
                  const existing = existingHighlights.get(key);
                  return {
                    id: key,
                    book: verse.book,
                    chapter: verse.chapter,
                    startVerse: verse.startVerse,
                    endVerse: verse.endVerse ?? verse.startVerse,
                    reference: verse.reference,
                    ...(verse.translation ? { translation: verse.translation } : {}),
                    ...(action.colorId ? { colorId: action.colorId } : {}),
                    color,
                    createdAt: existing?.createdAt ?? timestamp,
                    updatedAt: timestamp,
                  };
                })
                .filter((item): item is BibleHighlight => Boolean(item));

              if (highlights.length === 0) throw new Error("Could not highlight these verses.");
              await persistBibleHighlights(Object.fromEntries(highlights.map((highlight) => [highlight.id, highlight])));
              return;
            }
            case "removeBibleHighlight":
            case "removeBibleHighlights": {
              const ids = action.type === "removeBibleHighlight" ? [action.id] : [...new Set(action.ids)];
              if (ids.length) await persistBibleHighlights(Object.fromEntries(ids.map((id) => [id, null])));
              return;
            }
            case "saveBibleHighlightColor": {
              if (!firebaseUser || !isBibleHighlightColor(action.hex)) return;
              const timestamp = now();
              const key = action.id?.trim() || id("highlightcolor");
              const hex = normalizeHighlightColor(action.hex);
              const existing = bibleHighlightColors.find((color) => color.id === key);
              const legacyHex = existing?.hex ? normalizeHighlightColor(existing.hex) : undefined;
              const paletteColor: BibleHighlightPaletteColor = {
                id: key,
                hex,
                label: action.label?.trim() || existing?.label || highlightColorLabel(hex),
                createdAt: existing?.createdAt ?? timestamp,
                updatedAt: timestamp,
              };
              const highlightUpdates = bibleHighlights.reduce<Record<string, Partial<BibleHighlight>>>((updates, highlight) => {
                const matchesColorId = highlight.colorId === key;
                const matchesLegacyColor = legacyHex && !highlight.colorId && normalizeHighlightColor(highlight.color) === legacyHex;
                if (matchesColorId || matchesLegacyColor) {
                  updates[`bibleHighlights/${firebaseUser.uid}/${highlight.id}`] = {
                    ...highlight,
                    colorId: key,
                    color: hex,
                    updatedAt: timestamp,
                  };
                }
                return updates;
              }, {});

              await update(ref(database), {
                [`bibleHighlightColors/${firebaseUser.uid}/${key}`]: paletteColor,
                [`bibleHighlightColorSettings/${firebaseUser.uid}/seededAt`]: timestamp,
                ...highlightUpdates,
              });
              return;
            }
            case "deleteBibleHighlightColor": {
              if (!firebaseUser) return;
              const color = bibleHighlightColors.find((item) => item.id === action.id);
              const hex = color?.hex ? normalizeHighlightColor(color.hex) : undefined;
              const highlightDeletes = bibleHighlights.reduce<Record<string, null>>((deletes, highlight) => {
                const matchesColorId = highlight.colorId === action.id;
                const matchesLegacyColor = hex && !highlight.colorId && normalizeHighlightColor(highlight.color) === hex;
                if (matchesColorId || matchesLegacyColor) {
                  deletes[`bibleHighlights/${firebaseUser.uid}/${highlight.id}`] = null;
                }
                return deletes;
              }, {});

              await update(ref(database), {
                [`bibleHighlightColors/${firebaseUser.uid}/${action.id}`]: null,
                [`bibleHighlightColorSettings/${firebaseUser.uid}/seededAt`]: now(),
                ...highlightDeletes,
              });
              return;
            }
            case "createBiblePlan": {
              if (!firebaseUser || !action.title.trim() || (action.ranges.length === 0 && !action.days?.length)) return;
              if (!isPlanDate(action.startDate) || !Number.isInteger(action.dayCount) || action.dayCount < 1 || action.dayCount > 3660) throw new Error("Choose a valid date and between 1 and 3660 days.");
              const timestamp = now();
              const planId = id("bibleplan");
              const dayCount = Math.max(1, Math.floor(action.dayCount));
              const days = action.days?.length
                ? action.days.map((day, index) => ({
                    dayNumber: index + 1,
                    ranges: day.ranges.map((range, rangeIndex) => ({
                      ...range,
                      id: range.id || `day_${index + 1}_range_${rangeIndex + 1}`,
                    })),
                  }))
                : buildBiblePlanDays(action.ranges, dayCount);
              const plan: BiblePlan = {
                id: planId,
                userId: firebaseUser.uid,
                title: action.title.trim().slice(0, 80),
                source: "personal",
                status: "active",
                startDate: action.startDate,
                dayCount: Math.max(dayCount, days.length),
                ranges: action.ranges,
                days,
                ...(action.coverKey ? { coverKey: action.coverKey } : {}),
                ...(action.templateId ? { templateId: action.templateId } : {}),
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              await set(ref(database, `biblePlans/${firebaseUser.uid}/${planId}`), plan);
              return;
            }
            case "updateBiblePlan": {
              if (!firebaseUser || !action.title.trim() || action.ranges.length === 0) return;
              const existing = biblePlans.find((plan) => plan.id === action.id && plan.userId === firebaseUser.uid);
              if (!existing) return;
              const timestamp = now();
              const dayCount = Math.max(1, Math.floor(action.dayCount));
              const rebuiltDays = preserveBiblePlanProgress(buildBiblePlanDays(action.ranges, dayCount), existing.days);
              const completedAt = rebuiltDays.every((day) => Boolean(day.completedAt)) ? (existing.completedAt ?? timestamp) : undefined;
              await update(ref(database, `biblePlans/${firebaseUser.uid}/${action.id}`), {
                title: action.title.trim().slice(0, 80),
                status: completedAt ? "completed" : planCompletionStatus(rebuiltDays),
                startDate: action.startDate,
                dayCount,
                ranges: action.ranges,
                days: rebuiltDays,
                completedAt: completedAt ?? null,
                updatedAt: timestamp,
              });
              return;
            }
            case "deleteBiblePlan": {
              if (!firebaseUser) return;
              const plan = biblePlans.find((item) => item.id === action.id && item.userId === firebaseUser.uid);
              if (!plan) return;
              const updates: Record<string, null> = {
                [`biblePlans/${firebaseUser.uid}/${action.id}`]: null,
              };
              if (plan.announcementId) {
                const announcement = groupBiblePlanAnnouncements.find(
                  (item) => item.id === plan.announcementId && item.groupId === plan.groupId,
                );
                if (announcement && announcement.ownerId === firebaseUser.uid && plan.groupId) {
                  updates[`groupBiblePlanAnnouncements/${plan.groupId}/${plan.announcementId}`] = null;
                  updates[`groupBiblePlanParticipation/${plan.groupId}/${plan.announcementId}`] = null;
                }
                const participantId = groupBiblePlanParticipantIds[plan.announcementId];
                if (plan.groupId && participantId) {
                  updates[`groupBiblePlanParticipation/${plan.groupId}/${plan.announcementId}/${participantId}`] = null;
                }
                updates[`groupBiblePlanParticipantIds/${firebaseUser.uid}/${plan.announcementId}`] = null;
              }
              await update(ref(database), updates);
              return;
            }
            case "pauseBiblePlan":
            case "rescheduleBiblePlan": {
              if (!firebaseUser) return;
              const plan = biblePlans.find((item) => item.id === action.planId && item.userId === firebaseUser.uid);
              if (!plan || plan.status === "completed") return;
              const timestamp = now();
              if (action.type === "rescheduleBiblePlan" && !isPlanDate(action.startDate)) throw new Error("Use a valid date in YYYY-MM-DD format.");
              await runTransaction(ref(database, `biblePlans/${firebaseUser.uid}/${plan.id}`), (current: BiblePlan | null) => {
                if (!current || current.status === "completed") return;
                if (action.type === "pauseBiblePlan") return { ...current, pausedAt: current.pausedAt ?? timestamp, updatedAt: timestamp };
                const { pausedAt, ...resumed } = current;
                return { ...resumed, days: rescheduleBiblePlan(current, action.startDate), updatedAt: timestamp };
              });
              return;
            }
            case "restartBiblePlan": {
              if (!firebaseUser) return;
              const plan = biblePlans.find((item) => item.id === action.planId && item.userId === firebaseUser.uid);
              if (!plan) return;
              const startDate = action.startDate ?? todayDateKey();
              if (!isPlanDate(startDate)) throw new Error("Use a valid date in YYYY-MM-DD format.");
              const timestamp = now();
              await runTransaction(ref(database, `biblePlans/${firebaseUser.uid}/${plan.id}`), (current: BiblePlan | null) => {
                if (!current) return;
                const days = current.days.map((day, index) => {
                  const { completedAt: _completedAt, ...unreadDay } = day;
                  return { ...unreadDay, scheduledDate: addPlanDays(startDate, index) };
                });
                return {
                  ...current,
                  days,
                  startDate,
                  status: "active",
                  pausedAt: null,
                  completedAt: null,
                  updatedAt: timestamp,
                };
              });
              const participantId = plan.announcementId ? groupBiblePlanParticipantIds[plan.announcementId] : undefined;
              if (plan.groupId && plan.announcementId && participantId) {
                await update(
                  ref(database, `groupBiblePlanParticipation/${plan.groupId}/${plan.announcementId}/${participantId}`),
                  { completedDayNumbers: {}, updatedAt: timestamp },
                );
              }
              return;
            }
            case "markBiblePlanDay": {
              if (!firebaseUser) return;
              const plan = biblePlans.find((item) => item.id === action.planId && item.userId === firebaseUser.uid);
              if (!plan || !plan.days.some((day) => day.dayNumber === action.dayNumber)) return;
              const timestamp = now();
              const result = biblePlanProgressUpdates(plan, action.dayNumber, action.read, timestamp);
              if (!result) return;
              const { days } = result.progress;
              const updates: Record<string, unknown> = { ...result.updates };
              if (plan.groupId && plan.announcementId) {
                const participantId = groupBiblePlanParticipantIds[plan.announcementId];
                if (participantId) {
                  updates[`groupBiblePlanParticipation/${plan.groupId}/${plan.announcementId}/${participantId}`] = {
                    id: participantId,
                    userId: firebaseUser.uid,
                    announcementId: plan.announcementId,
                    completedDayNumbers: completedDayNumbers(days),
                    totalDays: plan.days.length,
                    joinedAt:
                      groupBiblePlanParticipations.find((item) => item.id === participantId && item.announcementId === plan.announcementId)?.joinedAt ??
                      plan.createdAt,
                    updatedAt: timestamp,
                  } satisfies GroupBiblePlanParticipation;
                }
              }
              await update(ref(database), updates);
              return;
            }
            case "announceBiblePlan": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const group = groups.find((item) => item.id === profile.currentGroupId);
              if (!group || group.ownerId !== firebaseUser.uid) return;
              const plan = biblePlans.find((item) => item.id === action.planId && item.userId === firebaseUser.uid);
              if (!plan) return;
              const timestamp = now();
              const announcementId = id("planannouncement");
              const participantId = id("planparticipant");
              const announcement: GroupBiblePlanAnnouncement = {
                id: announcementId,
                groupId: group.id,
                ownerId: firebaseUser.uid,
                title: plan.title,
                startDate: plan.startDate,
                dayCount: plan.dayCount,
                ranges: plan.ranges,
                days: plan.days.map((day) => ({ dayNumber: day.dayNumber, ranges: day.ranges })),
                ...(plan.templateId ? { templateId: plan.templateId } : {}),
                ...(plan.coverKey ? { coverKey: plan.coverKey } : {}),
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              const participation: GroupBiblePlanParticipation = {
                id: participantId,
                userId: firebaseUser.uid,
                announcementId,
                completedDayNumbers: completedDayNumbers(plan.days),
                totalDays: plan.dayCount,
                joinedAt: timestamp,
                updatedAt: timestamp,
              };
              await update(ref(database), {
                [`groupBiblePlanAnnouncements/${group.id}/${announcementId}`]: announcement,
                [`groupBiblePlanParticipation/${group.id}/${announcementId}/${participantId}`]: participation,
                [`groupBiblePlanParticipantIds/${firebaseUser.uid}/${announcementId}`]: participantId,
                [`biblePlans/${firebaseUser.uid}/${plan.id}/groupId`]: group.id,
                [`biblePlans/${firebaseUser.uid}/${plan.id}/announcementId`]: announcementId,
                [`biblePlans/${firebaseUser.uid}/${plan.id}/updatedAt`]: timestamp,
              });
              return;
            }
            case "unannounceBiblePlan": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const group = groups.find((item) => item.id === profile.currentGroupId);
              const announcement = groupBiblePlanAnnouncements.find((item) => item.id === action.announcementId && item.groupId === profile.currentGroupId);
              if (!group || group.ownerId !== firebaseUser.uid || !announcement) return;
              const updates: Record<string, null> = {
                [`groupBiblePlanAnnouncements/${group.id}/${action.announcementId}`]: null,
                [`groupBiblePlanParticipation/${group.id}/${action.announcementId}`]: null,
                [`groupBiblePlanParticipantIds/${firebaseUser.uid}/${action.announcementId}`]: null,
              };
              biblePlans
                .filter((plan) => plan.userId === firebaseUser.uid && plan.announcementId === action.announcementId)
                .forEach((plan) => {
                  updates[`biblePlans/${firebaseUser.uid}/${plan.id}/groupId`] = null;
                  updates[`biblePlans/${firebaseUser.uid}/${plan.id}/announcementId`] = null;
                });
              await update(ref(database), updates);
              return;
            }
            case "joinGroupBiblePlan": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const announcement = groupBiblePlanAnnouncements.find((item) => item.id === action.announcementId && item.groupId === profile.currentGroupId);
              if (!announcement) return;
              const existingPlan = biblePlans.find((plan) => plan.announcementId === action.announcementId && plan.userId === firebaseUser.uid);
              if (existingPlan) return;
              const timestamp = now();
              const planId = id("bibleplan");
              const participantId = groupBiblePlanParticipantIds[action.announcementId] ?? id("planparticipant");
              const plan: BiblePlan = {
                id: planId,
                userId: firebaseUser.uid,
                title: announcement.title,
                source: "group",
                status: "active",
                startDate: announcement.startDate,
                dayCount: announcement.dayCount,
                ranges: announcement.ranges,
                days: announcement.days.map((day) => ({ dayNumber: day.dayNumber, ranges: day.ranges })),
                ...(announcement.templateId ? { templateId: announcement.templateId } : {}),
                ...(announcement.coverKey ? { coverKey: announcement.coverKey } : {}),
                groupId: announcement.groupId,
                announcementId: announcement.id,
                createdAt: timestamp,
                updatedAt: timestamp,
              };
              const participation: GroupBiblePlanParticipation = {
                id: participantId,
                userId: firebaseUser.uid,
                announcementId: announcement.id,
                completedDayNumbers: {},
                totalDays: announcement.dayCount,
                joinedAt: timestamp,
                updatedAt: timestamp,
              };
              await update(ref(database), {
                [`biblePlans/${firebaseUser.uid}/${planId}`]: plan,
                [`groupBiblePlanParticipantIds/${firebaseUser.uid}/${announcement.id}`]: participantId,
                [`groupBiblePlanParticipation/${announcement.groupId}/${announcement.id}/${participantId}`]: participation,
              });
              return;
            }
            case "createSupportIntent": {
              if (!firebaseUser) return;
              const intent: SupportIntent = {
                id: id("support"),
                userId: firebaseUser.uid,
                amount: action.amount,
                currency: "SEK",
                provider: "external_demo",
                providerReference: `demo_${Date.now()}`,
                status: "confirmed",
                createdAt: now(),
              };
              await set(ref(database, `supportIntents/${firebaseUser.uid}/${intent.id}`), intent);
              return;
            }
            case "loadOlderCommunityContent": {
              if (!firebaseUser || !profile?.currentGroupId || communityContentLoadingMore) return;
              if (!Object.values(communityPageAvailability).some(Boolean)) return;
              setCommunityContentLoadingMore(true);
              try {
                const groupId = profile.currentGroupId;
                const [checkInPage, postPage, replyPage, prayerReactionPage, postReactionPage] = await Promise.all([
                  communityPageAvailability.checkIns
                    ? fetchOlderFirebasePage<CheckIn>(ref(database, `checkIns/${groupId}`), checkIns)
                    : Promise.resolve({ hasMore: false, records: [] as CheckIn[] }),
                  communityPageAvailability.posts
                    ? fetchOlderFirebasePage<Post>(ref(database, `posts/${groupId}`), posts)
                    : Promise.resolve({ hasMore: false, records: [] as Post[] }),
                  communityPageAvailability.replies
                    ? fetchOlderFirebasePage<Reply>(ref(database, `replies/${groupId}`), replies)
                    : Promise.resolve({ hasMore: false, records: [] as Reply[] }),
                  communityPageAvailability.prayerReactions
                    ? fetchOlderFirebasePage<PrayerReaction>(ref(database, `prayerReactions/${groupId}`), prayerReactions)
                    : Promise.resolve({ hasMore: false, records: [] as PrayerReaction[] }),
                  communityPageAvailability.postReactions
                    ? fetchOlderFirebasePage<PostReaction>(ref(database, `postReactions/${groupId}`), postReactions)
                    : Promise.resolve({ hasMore: false, records: [] as PostReaction[] }),
                ]);

                olderCheckInsRef.current = mergeFirebaseRecords(olderCheckInsRef.current, checkInPage.records.filter(isPlaintextCheckIn));
                olderPostsRef.current = mergeFirebaseRecords(olderPostsRef.current, postPage.records.filter(isPlaintextPost));
                olderRepliesRef.current = mergeFirebaseRecords(olderRepliesRef.current, replyPage.records.filter(isPlaintextReply));
                olderPrayerReactionsRef.current = mergeFirebaseRecords(olderPrayerReactionsRef.current, prayerReactionPage.records);
                olderPostReactionsRef.current = mergeFirebaseRecords(olderPostReactionsRef.current, postReactionPage.records);
                setCheckIns((current) => mergeFirebaseRecords(current, checkInPage.records.filter(isPlaintextCheckIn)));
                setPosts((current) => mergeFirebaseRecords(current, postPage.records.filter(isPlaintextPost)));
                setReplies((current) => mergeFirebaseRecords(current, replyPage.records.filter(isPlaintextReply)));
                setPrayerReactions((current) => mergeFirebaseRecords(current, prayerReactionPage.records));
                setPostReactions((current) => mergeFirebaseRecords(current, postReactionPage.records));
                setCommunityPageAvailability({
                  checkIns: checkInPage.hasMore,
                  posts: postPage.hasMore,
                  replies: replyPage.hasMore,
                  prayerReactions: prayerReactionPage.hasMore,
                  postReactions: postReactionPage.hasMore,
                });
              } finally {
                setCommunityContentLoadingMore(false);
              }
              return;
            }
            case "loadOlderJournalEntries": {
              if (!firebaseUser || journalEntriesLoadingMore || (!journalEntriesHasMore && !privateCheckInsHasMore)) return;
              setJournalEntriesLoadingMore(true);
              try {
                const [journalPage, checkInPage] = await Promise.all([
                  journalEntriesHasMore
                    ? fetchOlderFirebasePage<JournalEntry>(ref(database, `journalEntries/${firebaseUser.uid}`), journalEntries)
                    : Promise.resolve({ hasMore: false, records: [] as JournalEntry[] }),
                  privateCheckInsHasMore
                    ? fetchOlderFirebasePage<CheckIn>(ref(database, `privateCheckIns/${firebaseUser.uid}`), privateCheckIns)
                    : Promise.resolve({ hasMore: false, records: [] as CheckIn[] }),
                ]);
                olderJournalEntriesRef.current = mergeFirebaseRecords(olderJournalEntriesRef.current, journalPage.records.filter(isPlaintextJournalEntry));
                olderPrivateCheckInsRef.current = mergeFirebaseRecords(olderPrivateCheckInsRef.current, checkInPage.records.filter(isPlaintextCheckIn));
                setJournalEntries((current) => mergeFirebaseRecords(current, journalPage.records.filter(isPlaintextJournalEntry)));
                setPrivateCheckIns((current) => mergeFirebaseRecords(current, checkInPage.records.filter(isPlaintextCheckIn)));
                setJournalEntriesHasMore(journalPage.hasMore);
                setPrivateCheckInsHasMore(checkInPage.hasMore);
              } finally {
                setJournalEntriesLoadingMore(false);
              }
              return;
            }
            case "loadOlderPrayerNotifications": {
              if (!firebaseUser || prayerNotificationsLoadingMore || !prayerNotificationsHasMore) return;
              setPrayerNotificationsLoadingMore(true);
              try {
                const page = await fetchOlderFirebasePage<PrayerNotification>(
                  ref(database, `prayerNotifications/${firebaseUser.uid}`),
                  prayerNotifications,
                );
                const records = normalizePrayerNotifications(page.records);
                olderPrayerNotificationsRef.current = mergeFirebaseRecords(olderPrayerNotificationsRef.current, records);
                setPrayerNotifications((current) => mergeFirebaseRecords(current, records));
                setPrayerNotificationsHasMore(page.hasMore);
              } finally {
                setPrayerNotificationsLoadingMore(false);
              }
              return;
            }
            case "markActivityNotificationRead": {
              if (!firebaseUser) return;
              const notification = activityNotifications.find((item) => item.id === action.id);
              if (!notification || notification.readAt) return;
              await update(ref(database, `activityNotifications/${firebaseUser.uid}/${action.id}`), { readAt: now() });
              return;
            }
            case "markPrayerNotificationRead": {
              if (!firebaseUser) return;
              const notification = prayerNotifications.find((item) => item.id === action.id);
              if (!notification || notification.readAt) return;
              const readAt = now();
              await update(ref(database, `prayerNotifications/${firebaseUser.uid}/${action.id}`), { readAt });
              setPrayerNotifications((current) => current.map((item) => item.id === action.id ? { ...item, readAt } : item));
              return;
            }
            case "markAllPrayerNotificationsRead": {
              if (!firebaseUser) return;
              const unread = prayerNotifications.filter((item) => !item.readAt);
              if (unread.length === 0) return;
              const readAt = now();
              await update(
                ref(database),
                Object.fromEntries(unread.map((item) => [`prayerNotifications/${firebaseUser.uid}/${item.id}/readAt`, readAt])),
              );
              setPrayerNotifications((current) => current.map((item) => item.readAt ? item : { ...item, readAt }));
              return;
            }
            case "markActivityDiscussionRead": {
              if (!firebaseUser) return;
              const readAt = now();
              const matching = activityNotifications.filter(
                (item) =>
                  !item.readAt &&
                  item.groupId === action.groupId &&
                  item.targetType === action.targetType &&
                  item.targetId === action.targetId &&
                  item.priority === "normal",
              );
              if (matching.length === 0) return;
              await update(
                ref(database),
                Object.fromEntries(matching.map((item) => [`activityNotifications/${firebaseUser.uid}/${item.id}/readAt`, readAt])),
              );
              return;
            }
            case "markAllActivityNotificationsRead": {
              if (!firebaseUser) return;
              const unread = activityNotifications.filter((item) => !item.readAt);
              if (unread.length === 0) return;
              const readAt = now();
              await update(
                ref(database),
                Object.fromEntries(unread.map((item) => [`activityNotifications/${firebaseUser.uid}/${item.id}/readAt`, readAt])),
              );
              return;
            }
            case "registerPushToken": {
              if (developmentMode || !firebaseUser || !action.token.trim()) return;
              const tokenKey = action.token.replace(/[.#$\[\]\/]/g, "_");
              await set(ref(database, `pushTokens/${firebaseUser.uid}/${tokenKey}`), {
                token: action.token,
                platform: action.platform,
                updatedAt: now(),
              });
              return;
            }
            case "setDiscussionFollow": {
              if (!firebaseUser || !profile?.currentGroupId) return;
              const followId = `${action.targetType}_${action.targetId}`;
              const existing = discussionFollows.find((item) => item.id === followId);
              if (action.following === Boolean(existing)) return;
              const follow: DiscussionFollow | null = action.following
                ? {
                    id: followId,
                    userId: firebaseUser.uid,
                    targetType: action.targetType,
                    targetId: action.targetId,
                    createdAt: now(),
                  }
                : null;
              await update(ref(database), {
                [`discussionFollowers/${profile.currentGroupId}/${action.targetType}/${action.targetId}/${firebaseUser.uid}`]: follow,
                [`userDiscussionFollows/${firebaseUser.uid}/${profile.currentGroupId}/${followId}`]: follow,
              });
              return;
            }
            case "setNotificationPreference": {
              if (!firebaseUser) return;
              await update(ref(database, `notificationPreferences/${firebaseUser.uid}`), { [action.key]: action.value });
              return;
            }

          }
      } catch (error) {
        if (communitySubmission) {
          // Only pre-transaction guards can reach here for opted-in forms;
          // transaction uncertainty is classified inside the helper itself.
          reportCommunitySubmission(communitySubmission, {
            status: communitySubmission.previouslyUnknown ? "unknown" : "failure",
            reason: "precondition",
          });
          return;
        }
        if (action.type === "signOut") {
          if (auth.currentUser?.uid === firebaseUser?.uid) setAuthError(authMessage(error));
          throw error;
        }
        if (journalScope || sharedJournalMutation || scopedPost) throw error;
        if (expectedUserId && (auth.currentUser?.uid !== expectedUserId || sessionGeneration() !== generation)) throw error;
        if (!highlightAction || (auth.currentUser?.uid === firebaseUser?.uid && sessionGeneration() === generation)) setAuthError(authMessage(error));
        if (
          highlightAction ||
          action.type === "startFast" ||
          action.type === "updateFast" ||
          action.type === "setFastVisibility" ||
          action.type === "joinGroupFast" ||
          action.type === "leaveGroupFast" ||
          action.type === "removeGroupFast" ||
          action.type === "endFast" ||
          action.type === "acknowledgeFast" ||
          action.type === "signIn" ||
          action.type === "signUp" ||
          action.type === "createBiblePlan" ||
          action.type === "pauseBiblePlan" ||
          action.type === "rescheduleBiblePlan" ||
          action.type === "restartBiblePlan" ||
          action.type === "requestPasswordReset" ||
          action.type === "confirmPasswordReset" ||
          action.type === "changePassword" ||
          action.type === "createGroup" ||
          action.type === "joinGroup" ||
          action.type === "resolveInvite" ||
          action.type === "setJoinPolicy" ||
          action.type === "removeGroupMember" ||
          action.type === "appointGroupLeader" ||
          action.type === "removeGroupLeader" ||
          action.type === "transferGroupOwnership" ||
          action.type === "uploadGroupImage" ||
          action.type === "deleteGroupImage" ||
          action.type === "uploadUserAvatar" ||
          action.type === "deleteUserAvatar" ||
          action.type === "submitCheckIn" ||
          (action.type === "togglePostReaction" && action.mode === "ensure") ||
          (action.type === "createReply" && Boolean(action.replyId)) ||
          action.type === "markPrayerAnswered" ||
          action.type === "updatePrayerAnswer" ||
          action.type === "unmarkPrayerAnswered" ||
          action.type === "createEvent" ||
          action.type === "updateEvent" ||
          action.type === "deleteEvent" ||
          action.type === "setEventRsvp" ||
          (action.type === "finishPrayer" && action.throwOnError)
        ) {
          throw error;
        }
      }
    },
    [
      bibleHighlightColors,
      bibleHighlights,
      persistBibleHighlights,
      biblePlans,
      checkIns,
      clearUserSession,
      signOutIncomplete,
      communityContentLoadingMore,
      communityPageAvailability,
      discussionFollows,
      firebaseUser,
      legacyMemberships,
      encryptedUserMemberships,
      groupBiblePlanAnnouncements,
      groupBiblePlanParticipantIds,
      groupBiblePlanParticipations,
      groupEvents,
      eventRsvps,
      groups,
      journalEntries,
      journalEntriesHasMore,
      journalEntriesLoadingMore,
      fasts,
      memberships,
      posts,
      postReactions,
      prayerReactions,
      prayerNotifications,
      prayerNotificationsHasMore,
      prayerNotificationsLoadingMore,
      refreshVerifiedEmail,
      applyGuestData,
      activityNotifications,
      privateCheckIns,
      privateCheckInsHasMore,
      profile?.currentGroupId,
      profile?.name,
      replies,
      userMemberships,
    ],
  );

  const getAuthToken = useCallback(() => firebaseUser?.getIdToken() ?? Promise.resolve(null), [firebaseUser]);
  const snapshotStore = useMemo(() => createSnapshotStore(state), []);
  useLayoutEffect(() => snapshotStore.publish(state), [snapshotStore, state]);
  const dispatchRef = useRef(dispatch);
  const authTokenRef = useRef(getAuthToken);
  dispatchRef.current = dispatch;
  authTokenRef.current = getAuthToken;
  const actions = useMemo(() => ({
    dispatch: (action: Action) => dispatchRef.current(action),
    getAuthToken: () => authTokenRef.current(),
  }), []);
  const contextValue = useMemo(() => ({ state, ...actions }), [state, actions]);

  return <KoinoSnapshotContext.Provider value={snapshotStore}>
    <KoinoActionsContext.Provider value={actions}>
      <KoinoContext.Provider value={contextValue}>{children}</KoinoContext.Provider>
    </KoinoActionsContext.Provider>
  </KoinoSnapshotContext.Provider>;
}

export function useKoino() {
  const context = useContext(KoinoContext);
  if (!context) {
    throw new Error("useKoino must be used inside KoinoProvider");
  }
  return context;
}

