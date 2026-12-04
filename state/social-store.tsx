import { onValue, ref as rawRef } from "firebase/database";
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { useKoinoFields } from "@/state/koino-store";
import { database } from "@/state/store/firebase";
import { readDmOutbox, removeQueuedDm } from "@/state/dm-outbox";
import { setBlockedUids } from "@/state/social-blocklist";
import { social } from "@/state/social";
import type { DmThreadRow, FriendRow } from "@/state/social-types";

type SocialContextValue = {
  ready: boolean;
  friends: FriendRow[];
  threads: DmThreadRow[];
  blocks: string[];
  unreadTotal: number;
  pendingIncoming: number;
  pendingOutgoing: number;
  isBlocked: (uid: string) => boolean;
  flushOutbox: () => Promise<void>;
};

const SocialContext = createContext<SocialContextValue | undefined>(undefined);

function rows<T>(value: unknown): T[] {
  if (!value || typeof value !== "object") return [];
  return Object.values(value as Record<string, T>).filter((row) => Boolean(row && typeof row === "object"));
}

export function SocialProvider({ children }: PropsWithChildren) {
  const { currentUserId, emailVerified, isSignedIn } = useKoinoFields(["currentUserId", "emailVerified", "isSignedIn"]);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [threads, setThreads] = useState<DmThreadRow[]>([]);
  const [blocks, setBlocks] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const flushing = useRef(false);

  useEffect(() => {
    if (!isSignedIn || !currentUserId || !emailVerified) {
      setFriends([]);
      setThreads([]);
      setBlocks([]);
      setBlockedUids([]);
      setReady(false);
      return;
    }
    let active = true;
    let loaded = 0;
    const settle = () => {
      loaded += 1;
      if (active && loaded >= 3) setReady(true);
    };
    const unsubs = [
      onValue(rawRef(database, `userFriends/${currentUserId}`), (snapshot) => {
        setFriends(Object.entries((snapshot.val() ?? {}) as Record<string, Omit<FriendRow, "uid">>).map(([uid, row]) => ({ ...row, uid })));
        settle();
      }, settle),
      onValue(rawRef(database, `userDmThreads/${currentUserId}`), (snapshot) => {
        setThreads(rows<DmThreadRow>(snapshot.val()));
        settle();
      }, settle),
      onValue(rawRef(database, `blocks/${currentUserId}`), (snapshot) => {
        const uids = Object.keys((snapshot.val() ?? {}) as Record<string, unknown>);
        setBlocks(uids);
        setBlockedUids(uids);
        settle();
      }, settle),
    ];
    return () => {
      active = false;
      unsubs.forEach((unsubscribe) => unsubscribe());
    };
  }, [currentUserId, emailVerified, isSignedIn]);

  const flushOutbox = useCallback(async () => {
    if (!isSignedIn || !currentUserId || flushing.current) return;
    flushing.current = true;
    try {
      const pending = await readDmOutbox();
      for (const item of pending) {
        try {
          await social.sendDm({
            threadId: item.threadId,
            text: item.text,
            kind: item.kind,
            meta: item.meta,
            clientId: item.clientId,
          });
          await removeQueuedDm(item.clientId);
        } catch {
          // Keep it queued for the next connection.
          break;
        }
      }
    } finally {
      flushing.current = false;
    }
  }, [currentUserId, isSignedIn]);

  useEffect(() => {
    if (!isSignedIn || !currentUserId) return;
    void flushOutbox();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void flushOutbox();
    });
    return () => subscription.remove();
  }, [currentUserId, flushOutbox, isSignedIn]);

  const value = useMemo<SocialContextValue>(() => {
    const sortedFriends = [...friends].sort((a, b) => a.name.localeCompare(b.name));
    const sortedThreads = [...threads].sort((a, b) =>
      (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    return {
      ready,
      friends: sortedFriends,
      threads: sortedThreads.filter((row) => !row.archived && !blocks.includes(row.otherUid)),
      blocks,
      unreadTotal: threads.reduce((total, row) => total + (typeof row.unreadCount === "number" ? row.unreadCount : 0), 0),
      pendingIncoming: friends.filter((row) => row.status === "pending_in").length,
      pendingOutgoing: friends.filter((row) => row.status === "pending_out").length,
      isBlocked: (uid) => blocks.includes(uid),
      flushOutbox,
    };
  }, [blocks, flushOutbox, friends, ready, threads]);

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}

export function useSocial(): SocialContextValue {
  const context = useContext(SocialContext);
  if (!context) throw new Error("useSocial must be used inside SocialProvider.");
  return context;
}
