let blocked = new Set<string>();
const listeners = new Set<() => void>();

export function setBlockedUids(uids: string[]): void {
  const next = new Set(uids);
  if (next.size === blocked.size && uids.every((uid) => blocked.has(uid))) return;
  blocked = next;
  listeners.forEach((listener) => listener());
}

export function isUidBlocked(uid: string | undefined | null): boolean {
  return Boolean(uid && blocked.has(uid));
}

export function subscribeBlocked(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
