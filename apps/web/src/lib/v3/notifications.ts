import { useSyncExternalStore } from "react";

export type NotificationCategory =
  | "system"
  | "needs_you"
  | "mention"
  | "update"
  | "pairing"
  | "toast";

export type NotificationTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface NotificationEntry {
  id: string;
  category: NotificationCategory;
  title: string;
  description?: string;
  tone: NotificationTone;
  createdAt: number;
  read: boolean;
  projectId?: string;
  projectName?: string;
  actionLabel?: string;
  source?: "store" | "external";
}

export interface PushNotificationInput {
  id?: string;
  category?: NotificationCategory;
  title: string;
  description?: string;
  tone?: NotificationTone;
  createdAt?: number;
  read?: boolean;
  projectId?: string;
  projectName?: string;
  actionLabel?: string;
}

export interface NotificationsSnapshot {
  items: NotificationEntry[];
  readExternalIds: string[];
}

const STORAGE_KEY = "gamestudio_v3_notifications_v1";
const READ_EXTERNAL_KEY = "gamestudio_v3_read_external_notifs_v1";
const MAX_ITEMS = 100;
const MAX_EXTERNAL_READ = 200;

let seq = 0;
let initialized = false;
let state: NotificationsSnapshot = { items: [], readExternalIds: [] };
const listeners = new Set<() => void>();

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota or privacy mode errors
  }
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  const savedItems = safeReadStorage<NotificationEntry[]>(STORAGE_KEY, []);
  const savedExternal = safeReadStorage<string[]>(READ_EXTERNAL_KEY, []);
  state = {
    items: Array.isArray(savedItems) ? savedItems.slice(0, MAX_ITEMS) : [],
    readExternalIds: Array.isArray(savedExternal)
      ? savedExternal.slice(-MAX_EXTERNAL_READ)
      : [],
  };
}

function emit(next: NotificationsSnapshot): void {
  state = next;
  safeWriteStorage(STORAGE_KEY, next.items);
  safeWriteStorage(READ_EXTERNAL_KEY, next.readExternalIds);
  for (const listener of listeners) {
    listener();
  }
}

export function getNotificationsSnapshot(): NotificationsSnapshot {
  ensureInitialized();
  return state;
}

export function subscribeNotifications(listener: () => void): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNotificationsStore(): NotificationsSnapshot {
  return useSyncExternalStore(
    subscribeNotifications,
    getNotificationsSnapshot,
    getNotificationsSnapshot,
  );
}

export function pushStudioNotification(input: PushNotificationInput): string {
  ensureInitialized();
  seq += 1;
  const id = input.id?.trim() || `notif-${Date.now().toString(36)}-${seq}`;
  const entry: NotificationEntry = {
    id,
    category: input.category ?? "system",
    title: input.title,
    description: input.description,
    tone: input.tone ?? "neutral",
    createdAt: input.createdAt ?? Date.now(),
    read: input.read ?? false,
    projectId: input.projectId,
    projectName: input.projectName,
    actionLabel: input.actionLabel,
    source: "store",
  };
  const deduped = state.items.filter((item) => item.id !== id);
  const nextItems = [entry, ...deduped].slice(0, MAX_ITEMS);
  emit({ ...state, items: nextItems });
  return id;
}

export function markNotificationRead(id: string, external = false): void {
  ensureInitialized();
  if (external) {
    if (state.readExternalIds.includes(id)) return;
    const nextExternal = [...state.readExternalIds, id].slice(-MAX_EXTERNAL_READ);
    emit({ ...state, readExternalIds: nextExternal });
    return;
  }
  let changed = false;
  const nextItems = state.items.map((item) => {
    if (item.id !== id || item.read) return item;
    changed = true;
    return { ...item, read: true };
  });
  if (changed) {
    emit({ ...state, items: nextItems });
  }
}

export function markAllNotificationsRead(externalIds: ReadonlyArray<string> = []): void {
  ensureInitialized();
  const nextItems = state.items.map((item) => (item.read ? item : { ...item, read: true }));
  const mergedExternal = Array.from(
    new Set([...state.readExternalIds, ...externalIds]),
  ).slice(-MAX_EXTERNAL_READ);
  emit({ items: nextItems, readExternalIds: mergedExternal });
}

export function dismissStudioNotification(id: string): void {
  ensureInitialized();
  const nextItems = state.items.filter((item) => item.id !== id);
  if (nextItems.length !== state.items.length) {
    emit({ ...state, items: nextItems });
  }
}

export function clearStudioNotifications(): void {
  ensureInitialized();
  emit({ items: [], readExternalIds: [] });
}

export function resetNotificationsStoreForTests(): void {
  initialized = true;
  seq = 0;
  state = { items: [], readExternalIds: [] };
  for (const listener of listeners) {
    listener();
  }
}
