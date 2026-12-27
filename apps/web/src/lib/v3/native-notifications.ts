import { useSyncExternalStore } from "react";
import { isCapacitorRuntime } from "../runtime";
import type { NotificationCategory, NotificationEntry } from "./notifications";

export const NOTIFICATIONS_PREF_KEY = "gamestudio_notifications_enabled";
export const NATIVE_NOTIFICATIONS_PREF_KEY = "gamestudio_v3_native_notifications";
export const MAX_NATIVE_NOTIFICATION_BATCH = 12;

export type NativeNotificationPermissionState =
  | "unsupported"
  | "prompt"
  | "granted"
  | "denied";

export interface NativeNotificationTapPayload {
  notificationId?: string;
  category?: NotificationCategory;
  projectId?: string;
  projectName?: string;
  source?: "store" | "external";
  rawExtra?: Record<string, unknown>;
}

export interface NativeNotificationSyncResult {
  supported: boolean;
  enabled: boolean;
  permission: NativeNotificationPermissionState;
  scheduled: number;
  cancelled: number;
}

interface CapacitorPluginHandle {
  remove?: () => Promise<void> | void;
}

interface LocalNotificationActionEventLike {
  actionId?: string;
  notification?: {
    id?: number;
    title?: string;
    body?: string;
    extra?: Record<string, unknown>;
  };
}

interface LocalNotificationsPluginLike {
  checkPermissions?: () => Promise<{ display?: string }>;
  requestPermissions?: () => Promise<{ display?: string }>;
  schedule?: (opts: {
    notifications: Array<{
      id: number;
      title: string;
      body: string;
      extra?: Record<string, unknown>;
    }>;
  }) => Promise<unknown>;
  cancel?: (opts: { notifications: Array<{ id: number }> }) => Promise<unknown>;
  getPending?: () => Promise<{ notifications: Array<{ id: number }> }>;
  removeDeliveredNotifications?: (opts: {
    notifications: Array<{ id: number; tag?: string; group?: string }>;
  }) => Promise<unknown>;
  addListener?: (
    eventName: "localNotificationActionPerformed" | "localNotificationReceived",
    listenerFunc: (event: LocalNotificationActionEventLike) => void,
  ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
}

const VALID_CATEGORIES = new Set<NotificationCategory>([
  "system",
  "needs_you",
  "mention",
  "update",
  "pairing",
  "toast",
]);

const prefListeners = new Set<() => void>();
const syncedMap = new Map<number, string>(); // nativeId -> fingerprint

let syncQueue: Promise<unknown> = Promise.resolve();
let activeTapCallback: ((payload: NativeNotificationTapPayload) => void) | null = null;
let activeTapHandle: CapacitorPluginHandle | null = null;
let tapListenerRegistered = false;
let tapRegistrationGeneration = 0;

function normalizePermissionState(raw: string | undefined): NativeNotificationPermissionState {
  if (raw === "granted") return "granted";
  if (raw === "denied") return "denied";
  if (raw === "prompt" || raw === "prompt-with-rationale") return "prompt";
  return "prompt";
}

/**
 * Returns true only on native Capacitor platforms (Android / iOS).
 * Local notifications stay a safe no-op on Web and Desktop browsers.
 */
export function isNativeLocalNotificationsSupported(): boolean {
  return isCapacitorRuntime();
}

/**
 * 统一读取通知提醒开关（Web / 桌面默认开启；Capacitor 原生端默认关闭避免冷启动误弹系统授权）。
 * 优先读取统一键 {@link NOTIFICATIONS_PREF_KEY}，原生端无统一键时兼容回退至旧键 {@link NATIVE_NOTIFICATIONS_PREF_KEY}。
 */
export function readNotificationsEnabled(): boolean {
  const native = isCapacitorRuntime();
  if (typeof window === "undefined") {
    return !native;
  }
  try {
    const unified = window.localStorage.getItem(NOTIFICATIONS_PREF_KEY);
    if (unified === "1") return true;
    if (unified === "0") return false;
    if (native) {
      return window.localStorage.getItem(NATIVE_NOTIFICATIONS_PREF_KEY) === "1";
    }
    return true;
  } catch {
    return !native;
  }
}

export function writeNotificationsEnabled(enabled: boolean): void {
  if (typeof window !== "undefined") {
    try {
      const value = enabled ? "1" : "0";
      window.localStorage.setItem(NOTIFICATIONS_PREF_KEY, value);
      if (isCapacitorRuntime()) {
        window.localStorage.setItem(NATIVE_NOTIFICATIONS_PREF_KEY, value);
      }
    } catch {
      // ignore storage quota/privacy errors
    }
  }
  for (const listener of prefListeners) {
    listener();
  }
}

export function subscribeNotificationsPreference(
  listener: () => void,
): () => void {
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

export function useNotificationsEnabled(): boolean {
  return useSyncExternalStore(
    subscribeNotificationsPreference,
    readNotificationsEnabled,
    () => false,
  );
}

export function readNativeNotificationsEnabled(): boolean {
  return readNotificationsEnabled();
}

export function writeNativeNotificationsEnabled(enabled: boolean): void {
  if (typeof window !== "undefined") {
    try {
      const value = enabled ? "1" : "0";
      window.localStorage.setItem(NATIVE_NOTIFICATIONS_PREF_KEY, value);
      window.localStorage.setItem(NOTIFICATIONS_PREF_KEY, value);
    } catch {
      // ignore storage quota/privacy errors
    }
  }
  for (const listener of prefListeners) {
    listener();
  }
}

export function subscribeNativeNotificationsPreference(
  listener: () => void,
): () => void {
  return subscribeNotificationsPreference(listener);
}

export function useNativeNotificationsEnabled(): boolean {
  return useNotificationsEnabled();
}

/**
 * Deterministic positive 32-bit integer notification ID (FNV-1a hash) mapped into
 * `[100_000, 1_999_999_999]` so it never collides with `runtime.ts` sequential IDs.
 */
export function notificationEntryToNativeId(entryId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < entryId.length; i += 1) {
    hash ^= entryId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const unsigned = hash >>> 0;
  return 100_000 + (unsigned % 1_900_000_000);
}

function buildEntryFingerprint(entry: NotificationEntry): string {
  return [
    entry.id,
    entry.title,
    entry.description ?? "",
    entry.category,
    entry.projectId ?? "",
    entry.projectName ?? "",
  ].join("\u001f");
}

function getInjectedLocalNotificationsPlugin(): LocalNotificationsPluginLike | null {
  if (typeof window === "undefined") {
    return null;
  }
  const cap = (
    window as unknown as {
      Capacitor?: {
        Plugins?: { LocalNotifications?: LocalNotificationsPluginLike };
      };
    }
  ).Capacitor;
  const plugin = cap?.Plugins?.LocalNotifications;
  if (
    plugin &&
    (typeof plugin.schedule === "function" ||
      typeof plugin.checkPermissions === "function" ||
      typeof plugin.addListener === "function")
  ) {
    return plugin;
  }
  return null;
}

function hasRealNativeCapacitorBridge(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const win = window as unknown as {
    androidBridge?: unknown;
    webkit?: { messageHandlers?: { bridge?: unknown } };
    Capacitor?: {
      nativePromise?: unknown;
      PluginHeaders?: unknown;
    };
  };
  return Boolean(
    win.androidBridge ||
      win.webkit?.messageHandlers?.bridge ||
      typeof win.Capacitor?.nativePromise === "function" ||
      Array.isArray(win.Capacitor?.PluginHeaders),
  );
}

async function resolveLocalNotificationsPlugin(): Promise<{
  plugin: LocalNotificationsPluginLike;
} | null> {
  if (!isNativeLocalNotificationsSupported()) {
    return null;
  }
  const injected = getInjectedLocalNotificationsPlugin();
  if (injected) {
    return { plugin: injected };
  }
  const capObj = (
    window as unknown as { Capacitor?: Record<string, unknown> }
  ).Capacitor;
  const savedIsNative = capObj?.isNativePlatform;
  const savedGetPlatform = capObj?.getPlatform;
  const hadPlugins = Boolean(capObj?.Plugins);
  const hadLocalNotif = Boolean(
    (capObj?.Plugins as Record<string, unknown> | undefined)?.LocalNotifications,
  );
  const realBridge = hasRealNativeCapacitorBridge();
  try {
    // Dynamic import specifier keeps Web builds free of a hard compile-time dependency
    // when `@capacitor/local-notifications` is only installed in `@gamestudio/mobile`.
    // Wrap the returned Capacitor proxy inside `{ plugin }` so Promise resolution never
    // accesses `.then` on the proxy (which throws UNIMPLEMENTED on web).
    const specifier = "@capacitor/local-notifications";
    const mod = (await import(/* @vite-ignore */ specifier)) as {
      LocalNotifications?: LocalNotificationsPluginLike;
    };
    // Real `@capacitor/core` calls `initCapacitorGlobal(window)` on module load,
    // which overwrites mocked `window.Capacitor.isNativePlatform` / `getPlatform`
    // in non-bridge (e.g. jsdom) environments and injects an unimplemented web proxy.
    if (!realBridge && capObj && capObj.isNativePlatform !== savedIsNative) {
      capObj.isNativePlatform = savedIsNative;
      capObj.getPlatform = savedGetPlatform;
      if (
        !hadLocalNotif &&
        capObj.Plugins &&
        typeof capObj.Plugins === "object"
      ) {
        delete (capObj.Plugins as Record<string, unknown>).LocalNotifications;
      }
      if (!hadPlugins) {
        delete capObj.Plugins;
      }
      return null;
    }
    return mod?.LocalNotifications ? { plugin: mod.LocalNotifications } : null;
  } catch {
    return null;
  }
}

/**
 * Read-only permission check. Never triggers an OS permission dialog.
 */
export async function getNativeNotificationPermission(): Promise<NativeNotificationPermissionState> {
  const resolved = await resolveLocalNotificationsPlugin();
  const plugin = resolved?.plugin;
  if (!plugin) {
    return "unsupported";
  }
  if (typeof plugin.checkPermissions !== "function") {
    return "unsupported";
  }
  try {
    const res = await plugin.checkPermissions();
    return normalizePermissionState(res?.display);
  } catch {
    return "denied";
  }
}

/**
 * Requests OS local-notification permission. MUST be called only from an explicit user gesture.
 */
export async function requestNativeNotificationPermission(): Promise<NativeNotificationPermissionState> {
  const resolved = await resolveLocalNotificationsPlugin();
  const plugin = resolved?.plugin;
  if (!plugin) {
    return "unsupported";
  }
  try {
    if (typeof plugin.checkPermissions === "function") {
      const current = await plugin.checkPermissions();
      if (current?.display === "granted") {
        return "granted";
      }
    }
    if (typeof plugin.requestPermissions !== "function") {
      return "denied";
    }
    const requested = await plugin.requestPermissions();
    return normalizePermissionState(requested?.display);
  } catch {
    return "denied";
  }
}

async function cancelNativeNotificationIds(
  plugin: LocalNotificationsPluginLike,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) return;
  const payload = { notifications: ids.map((id) => ({ id })) };
  try {
    await plugin.cancel?.(payload);
  } catch {
    // ignore OS cancellation errors
  }
  try {
    await plugin.removeDeliveredNotifications?.(payload);
  } catch {
    // ignore OS delivery cleanup errors
  }
}

/**
 * Synchronizes unread studio notifications to the native Capacitor LocalNotifications queue.
 * - Safe no-op on non-native environments.
 * - Never auto-requests OS permission.
 * - Deduplicates via fingerprint and cancels notifications once read/dismissed/evicted.
 */
export function syncNativeNotifications(
  entries: ReadonlyArray<NotificationEntry>,
  options?: { enabled?: boolean; maxBatch?: number },
): Promise<NativeNotificationSyncResult> {
  const run = async (): Promise<NativeNotificationSyncResult> =>
    syncNativeNotificationsInner(entries, options);
  const next = syncQueue.then(run, run);
  syncQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function syncNativeNotificationsInner(
  entries: ReadonlyArray<NotificationEntry>,
  options?: { enabled?: boolean; maxBatch?: number },
): Promise<NativeNotificationSyncResult> {
  const enabled = options?.enabled ?? readNativeNotificationsEnabled();
  if (!isNativeLocalNotificationsSupported()) {
    return {
      supported: false,
      enabled,
      permission: "unsupported",
      scheduled: 0,
      cancelled: 0,
    };
  }

  if (!enabled && syncedMap.size === 0) {
    return {
      supported: true,
      enabled: false,
      permission: "prompt",
      scheduled: 0,
      cancelled: 0,
    };
  }

  const resolved = await resolveLocalNotificationsPlugin();
  const plugin = resolved?.plugin;
  if (!plugin) {
    return {
      supported: false,
      enabled,
      permission: "unsupported",
      scheduled: 0,
      cancelled: 0,
    };
  }

  if (!enabled) {
    const staleIds = Array.from(syncedMap.keys());
    if (staleIds.length > 0) {
      await cancelNativeNotificationIds(plugin, staleIds);
      syncedMap.clear();
    }
    const permission =
      typeof plugin.checkPermissions === "function"
        ? await plugin
            .checkPermissions()
            .then((res) => normalizePermissionState(res?.display))
            .catch(() => "denied" as const)
        : "prompt";
    return {
      supported: true,
      enabled: false,
      permission,
      scheduled: 0,
      cancelled: staleIds.length,
    };
  }

  const permission =
    typeof plugin.checkPermissions === "function"
      ? await plugin
          .checkPermissions()
          .then((res) => normalizePermissionState(res?.display))
          .catch(() => "denied" as const)
      : "denied";

  if (permission !== "granted") {
    return {
      supported: true,
      enabled: true,
      permission,
      scheduled: 0,
      cancelled: 0,
    };
  }

  const maxBatch = Math.max(
    1,
    Math.min(options?.maxBatch ?? MAX_NATIVE_NOTIFICATION_BATCH, 50),
  );
  const unreadUnique = new Map<string, NotificationEntry>();
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  for (const entry of sorted) {
    if (entry.read || unreadUnique.has(entry.id)) continue;
    unreadUnique.set(entry.id, entry);
    if (unreadUnique.size >= maxBatch) break;
  }

  const targetById = new Map<
    number,
    { entry: NotificationEntry; fingerprint: string }
  >();
  for (const entry of unreadUnique.values()) {
    const nativeId = notificationEntryToNativeId(entry.id);
    targetById.set(nativeId, {
      entry,
      fingerprint: buildEntryFingerprint(entry),
    });
  }

  const toCancel: number[] = [];
  for (const existingId of syncedMap.keys()) {
    if (!targetById.has(existingId)) {
      toCancel.push(existingId);
    }
  }
  if (toCancel.length > 0) {
    await cancelNativeNotificationIds(plugin, toCancel);
    for (const id of toCancel) {
      syncedMap.delete(id);
    }
  }

  const toSchedule: Array<{
    id: number;
    title: string;
    body: string;
    extra: Record<string, unknown>;
  }> = [];
  const nextFingerprints = new Map<number, string>();

  for (const [nativeId, target] of targetById.entries()) {
    if (syncedMap.get(nativeId) === target.fingerprint) {
      continue;
    }
    const { entry } = target;
    toSchedule.push({
      id: nativeId,
      title: entry.title,
      body: entry.description?.trim() || entry.projectName || "点击查看详情",
      extra: {
        notificationId: entry.id,
        category: entry.category,
        ...(entry.projectId ? { projectId: entry.projectId } : {}),
        ...(entry.projectName ? { projectName: entry.projectName } : {}),
        source: entry.source ?? "store",
      },
    });
    nextFingerprints.set(nativeId, target.fingerprint);
  }

  let scheduledCount = 0;
  if (toSchedule.length > 0 && typeof plugin.schedule === "function") {
    try {
      await plugin.schedule({ notifications: toSchedule });
      for (const [id, fp] of nextFingerprints.entries()) {
        syncedMap.set(id, fp);
      }
      scheduledCount = toSchedule.length;
    } catch {
      // OS scheduling failure degrades silently to in-app notifications.
    }
  }

  return {
    supported: true,
    enabled: true,
    permission: "granted",
    scheduled: scheduledCount,
    cancelled: toCancel.length,
  };
}

function parseTapPayload(
  event: LocalNotificationActionEventLike,
): NativeNotificationTapPayload {
  const extra = event?.notification?.extra;
  if (!extra || typeof extra !== "object") {
    return {};
  }
  const categoryRaw = extra.category;
  const category =
    typeof categoryRaw === "string" &&
    VALID_CATEGORIES.has(categoryRaw as NotificationCategory)
      ? (categoryRaw as NotificationCategory)
      : undefined;
  const sourceRaw = extra.source;
  const source =
    sourceRaw === "store" || sourceRaw === "external" ? sourceRaw : undefined;
  return {
    ...(typeof extra.notificationId === "string"
      ? { notificationId: extra.notificationId }
      : {}),
    ...(category ? { category } : {}),
    ...(typeof extra.projectId === "string" ? { projectId: extra.projectId } : {}),
    ...(typeof extra.projectName === "string"
      ? { projectName: extra.projectName }
      : {}),
    ...(source ? { source } : {}),
    rawExtra: extra,
  };
}

/**
 * Registers a singleton `localNotificationActionPerformed` listener and routes taps
 * to `onOpen`. Safe no-op on Web / Desktop.
 */
export function registerNativeNotificationTapHandler(
  onOpen: (payload: NativeNotificationTapPayload) => void,
): () => void {
  if (!isNativeLocalNotificationsSupported()) {
    return () => undefined;
  }

  activeTapCallback = onOpen;
  const listenerGeneration = tapListenerRegistered
    ? tapRegistrationGeneration
    : ++tapRegistrationGeneration;

  if (!tapListenerRegistered) {
    tapListenerRegistered = true;
    void resolveLocalNotificationsPlugin().then(async (resolved) => {
      const plugin = resolved?.plugin;
      if (!plugin?.addListener || listenerGeneration !== tapRegistrationGeneration) {
        if (listenerGeneration === tapRegistrationGeneration) {
          tapListenerRegistered = false;
        }
        return;
      }
      try {
        const handleOrPromise = plugin.addListener(
          "localNotificationActionPerformed",
          (event) => {
            try {
              activeTapCallback?.(parseTapPayload(event));
            } catch {
              // protect native bridge from unhandled callback errors
            }
          },
        );
        const handle = await handleOrPromise;
        if (listenerGeneration !== tapRegistrationGeneration) {
          try {
            await handle?.remove?.();
          } catch {
            // ignore cleanup error
          }
          return;
        }
        activeTapHandle = handle ?? null;
      } catch {
        if (listenerGeneration === tapRegistrationGeneration) {
          tapListenerRegistered = false;
        }
      }
    });
  }

  return () => {
    if (activeTapCallback !== onOpen) {
      return;
    }
    activeTapCallback = null;
    if (listenerGeneration === tapRegistrationGeneration) {
      tapRegistrationGeneration += 1;
      tapListenerRegistered = false;
      const handle = activeTapHandle;
      activeTapHandle = null;
      if (handle?.remove) {
        try {
          void handle.remove();
        } catch {
          // ignore cleanup error
        }
      }
    }
  };
}

export function resetNativeNotificationsForTests(): void {
  syncedMap.clear();
  syncQueue = Promise.resolve();
  prefListeners.clear();
  activeTapCallback = null;
  tapRegistrationGeneration += 1;
  tapListenerRegistered = false;
  const handle = activeTapHandle;
  activeTapHandle = null;
  if (handle?.remove) {
    try {
      void handle.remove();
    } catch {
      // ignore cleanup error
    }
  }
}
