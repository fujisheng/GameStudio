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

export interface MergeNotificationsInput {
  storeItems: ReadonlyArray<NotificationEntry>;
  readExternalIds: ReadonlyArray<string>;
  extraItems?: ReadonlyArray<NotificationEntry>;
  needsYouItems?: ReadonlyArray<{
    id: string;
    title: string;
    summary?: string;
    createdAt?: number;
    projectId?: string | null;
    projectName?: string | null;
  }>;
  orgInbox?: {
    deliveries?: ReadonlyArray<{
      delivery: { id: string; messageId?: string | null; projectId?: string | null };
      message: { id?: string | null; subject?: string | null; bodyMd?: string | null; createdAt?: number };
      threadTitle?: string | null;
      projectName?: string | null;
    }>;
    pendingMemberProposals?: ReadonlyArray<{
      id: string;
      displayName: string;
      purposeMd?: string | null;
      createdAt?: number;
      projectId?: string | null;
      projectName?: string | null;
    }>;
  } | null;
  pendingLanPairings?: ReadonlyArray<{
    id: string;
    deviceName: string;
    verificationCode: string;
    clientIp?: string | null;
    createdAt?: number;
  }>;
}

const NEEDS_YOU_ID_PREFIX = "needs-you-";
const SEMANTIC_NEEDS_YOU_KINDS =
  /^(?:work_item|dispatch|evolution|org_proposal|org_message|gate|blocker):(.+)$/;

export function normalizeNeedsYouNotifId(rawId: string): string {
  let core = rawId.trim();
  while (core.startsWith(NEEDS_YOU_ID_PREFIX)) {
    core = core.slice(NEEDS_YOU_ID_PREFIX.length);
  }
  return `${NEEDS_YOU_ID_PREFIX}${core}`;
}

function extractSemanticKey(id: string): string | null {
  const trimmed = id.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("org-inbox-")) {
    const core = trimmed.slice("org-inbox-".length).trim();
    return core ? `org_message:${core}` : null;
  }
  if (trimmed.startsWith("org-proposal-")) {
    const core = trimmed.slice("org-proposal-".length).trim();
    return core ? `org_proposal:${core}` : null;
  }
  let stripped = trimmed;
  while (stripped.startsWith(NEEDS_YOU_ID_PREFIX)) {
    stripped = stripped.slice(NEEDS_YOU_ID_PREFIX.length);
  }
  const match = SEMANTIC_NEEDS_YOU_KINDS.exec(stripped);
  if (match && match[1]) {
    return stripped;
  }
  return null;
}

function isLegacyAliasRead(
  readExternalSet: ReadonlySet<string>,
  semKey: string | null,
): boolean {
  if (!semKey) return false;
  if (semKey.startsWith("org_message:")) {
    return readExternalSet.has(`org-inbox-${semKey.slice("org_message:".length)}`);
  }
  if (semKey.startsWith("org_proposal:")) {
    return readExternalSet.has(`org-proposal-${semKey.slice("org_proposal:".length)}`);
  }
  return false;
}

/**
 * Merges persisted store notifications with derived Needs-You, Org Inbox, and LAN pairing entries.
 * Deduplicates by normalized ID and cross-source semantic key, and sorts newest-first.
 */
export function mergeNotificationEntries(
  input: MergeNotificationsInput,
): NotificationEntry[] {
  const readExternalSet = new Set(input.readExternalIds);
  const byId = new Map<string, NotificationEntry>();
  const seenSemanticKeys = new Set<string>();

  const registerSemanticKey = (key: string | null) => {
    if (key) seenSemanticKeys.add(key);
  };

  for (const item of input.storeItems) {
    byId.set(item.id, item);
    registerSemanticKey(extractSemanticKey(item.id));
  }

  if (input.extraItems) {
    for (const item of input.extraItems) {
      if (!byId.has(item.id)) {
        const semKey = extractSemanticKey(item.id);
        byId.set(item.id, {
          ...item,
          read:
            item.read ||
            readExternalSet.has(item.id) ||
            isLegacyAliasRead(readExternalSet, semKey),
        });
        registerSemanticKey(semKey);
      }
    }
  }

  if (input.needsYouItems) {
    for (const ny of input.needsYouItems) {
      const id = normalizeNeedsYouNotifId(ny.id);
      const semKey = extractSemanticKey(id);
      if (byId.has(id) || (semKey && seenSemanticKeys.has(semKey))) continue;
      byId.set(id, {
        id,
        category: "needs_you",
        title: ny.title,
        description: ny.summary,
        tone: "warning",
        createdAt: ny.createdAt || Date.now(),
        read:
          readExternalSet.has(id) ||
          readExternalSet.has(ny.id) ||
          isLegacyAliasRead(readExternalSet, semKey),
        projectId: ny.projectId ?? undefined,
        projectName: ny.projectName ?? undefined,
        actionLabel: "去处理",
        source: "external",
      });
      registerSemanticKey(semKey);
    }
  }

  if (input.orgInbox?.deliveries) {
    for (const item of input.orgInbox.deliveries) {
      const id = `org-inbox-${item.delivery.id}`;
      const msgId = item.delivery.messageId || item.message.id || item.delivery.id;
      const msgKey = msgId ? `org_message:${msgId}` : null;
      const delKey = item.delivery.id ? `org_message:${item.delivery.id}` : null;
      if (
        byId.has(id) ||
        (msgKey && seenSemanticKeys.has(msgKey)) ||
        (delKey && seenSemanticKeys.has(delKey))
      ) {
        continue;
      }
      byId.set(id, {
        id,
        category: "mention",
        title: item.message.subject || item.threadTitle || "团队消息提及",
        description: item.message.bodyMd ?? undefined,
        tone: "info",
        createdAt: item.message.createdAt || Date.now(),
        read:
          readExternalSet.has(id) ||
          (msgId ? readExternalSet.has(`needs-you-org_message:${msgId}`) : false),
        projectId: item.delivery.projectId ?? undefined,
        projectName: item.projectName ?? undefined,
        source: "external",
      });
      registerSemanticKey(msgKey);
      registerSemanticKey(delKey);
    }
  }

  if (input.orgInbox?.pendingMemberProposals) {
    for (const prop of input.orgInbox.pendingMemberProposals) {
      const id = `org-proposal-${prop.id}`;
      const propKey = prop.id ? `org_proposal:${prop.id}` : null;
      if (byId.has(id) || (propKey && seenSemanticKeys.has(propKey))) continue;
      byId.set(id, {
        id,
        category: "needs_you",
        title: `新成员提案：${prop.displayName}`,
        description: prop.purposeMd ?? undefined,
        tone: "warning",
        createdAt: prop.createdAt || Date.now(),
        read:
          readExternalSet.has(id) ||
          readExternalSet.has(`needs-you-org_proposal:${prop.id}`),
        projectId: prop.projectId ?? undefined,
        projectName: prop.projectName ?? undefined,
        actionLabel: "去审批",
        source: "external",
      });
      registerSemanticKey(propKey);
    }
  }

  if (input.pendingLanPairings) {
    for (const pairing of input.pendingLanPairings) {
      const id = `lan-pairing-${pairing.id}`;
      if (byId.has(id)) continue;
      byId.set(id, {
        id,
        category: "pairing",
        title: `配对请求：${pairing.deviceName}`,
        description: `核对码 ${pairing.verificationCode}${pairing.clientIp ? ` · ${pairing.clientIp}` : ""}`,
        tone: "info",
        createdAt: pairing.createdAt || Date.now(),
        read: readExternalSet.has(id),
        actionLabel: "去授权",
        source: "external",
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
}
