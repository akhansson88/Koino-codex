import AsyncStorage from "@/state/encryption/local-storage";
import { auth } from "@/state/store/firebase";
import type { DmOutboxItem } from "@/state/social-types";

function outboxKey(): string | null {
  const uid = auth.currentUser?.uid;
  const projectId = auth.app.options.projectId;
  if (!uid || !projectId) return null;
  return `koino.dm.outbox.v1.${projectId}.${uid}`;
}

export async function readDmOutbox(): Promise<DmOutboxItem[]> {
  const key = outboxKey();
  if (!key) return [];
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is DmOutboxItem =>
      Boolean(item && typeof item.threadId === "string" && typeof item.clientId === "string" && typeof item.text === "string"));
  } catch {
    return [];
  }
}

export async function writeDmOutbox(items: DmOutboxItem[]): Promise<void> {
  const key = outboxKey();
  if (!key) return;
  await AsyncStorage.setItem(key, JSON.stringify(items.slice(-100)));
}

export async function queueDm(item: DmOutboxItem): Promise<void> {
  const items = await readDmOutbox();
  if (items.some((existing) => existing.clientId === item.clientId)) return;
  await writeDmOutbox([...items, item]);
}

export async function removeQueuedDm(clientId: string): Promise<void> {
  const items = await readDmOutbox();
  await writeDmOutbox(items.filter((item) => item.clientId !== clientId));
}

export async function clearDmOutbox(): Promise<void> {
  const key = outboxKey();
  if (key) await AsyncStorage.removeItem(key);
}
