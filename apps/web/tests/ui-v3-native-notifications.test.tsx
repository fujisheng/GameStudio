import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import {
  clearStudioNotifications,
  markNotificationRead,
  pushStudioNotification,
  resetNotificationsStoreForTests,
  type NotificationEntry,
} from "../src/lib/v3/notifications";
import {
  MAX_NATIVE_NOTIFICATION_BATCH,
  NATIVE_NOTIFICATIONS_PREF_KEY,
  notificationEntryToNativeId,
  readNativeNotificationsEnabled,
  registerNativeNotificationTapHandler,
  resetNativeNotificationsForTests,
  syncNativeNotifications,
  writeNativeNotificationsEnabled,
  type NativeNotificationTapPayload,
} from "../src/lib/v3/native-notifications";

interface MockLocalNotifications {
  checkPermissions: ReturnType<typeof vi.fn>;
  requestPermissions: ReturnType<typeof vi.fn>;
  schedule: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  removeDeliveredNotifications: ReturnType<typeof vi.fn>;
  addListener: ReturnType<typeof vi.fn>;
  emitAction: (event: unknown) => void;
  removedCount: () => number;
}

function createMockLocalNotifications(
  initialDisplay: "prompt" | "granted" | "denied" = "prompt",
): MockLocalNotifications {
  let permissionState = initialDisplay;
  let listener: ((event: unknown) => void) | null = null;
  let removed = 0;

  return {
    checkPermissions: vi.fn(async () => ({ display: permissionState })),
    requestPermissions: vi.fn(async () => {
      permissionState = "granted";
      return { display: permissionState };
    }),
    schedule: vi.fn(async () => ({ notifications: [] })),
    cancel: vi.fn(async () => undefined),
    removeDeliveredNotifications: vi.fn(async () => undefined),
    addListener: vi.fn(async (eventName: string, fn: (event: unknown) => void) => {
      if (eventName === "localNotificationActionPerformed") {
        listener = fn;
      }
      return {
        remove: async () => {
          removed += 1;
          listener = null;
        },
      };
    }),
    emitAction: (event: unknown) => {
      listener?.(event);
    },
    removedCount: () => removed,
  };
}

function installNativeCapacitor(plugin: MockLocalNotifications) {
  (window as unknown as Record<string, unknown>).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "ios",
    Plugins: {
      LocalNotifications: plugin,
    },
  };
}

function makeEntry(overrides: Partial<NotificationEntry> = {}): NotificationEntry {
  return {
    id: overrides.id ?? "n-1",
    category: overrides.category ?? "needs_you",
    title: overrides.title ?? "待拍板：确认武器平衡",
    description: overrides.description ?? "主策划等待确认方案 A/B",
    tone: overrides.tone ?? "warning",
    createdAt: overrides.createdAt ?? 1_766_500_000_000,
    read: overrides.read ?? false,
    projectId: overrides.projectId ?? "p-star",
    projectName: overrides.projectName ?? "星际幸存者",
    source: overrides.source ?? "store",
  };
}

describe("G-14 · Native local notifications wrapper & NotificationCenter integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).Capacitor;
    resetNotificationsStoreForTests();
    resetNativeNotificationsForTests();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).Capacitor;
    resetNativeNotificationsForTests();
    vi.restoreAllMocks();
  });

  it("stays a safe no-op on non-native Web environments and renders honest unsupported note", async () => {
    const syncRes = await syncNativeNotifications([makeEntry()], { enabled: true });
    expect(syncRes).toEqual({
      supported: false,
      enabled: true,
      permission: "unsupported",
      scheduled: 0,
      cancelled: 0,
    });

    const unregister = registerNativeNotificationTapHandler(vi.fn());
    expect(() => unregister()).not.toThrow();

    render(<NotificationCenter open={true} onClose={vi.fn()} />);
    const note = screen.getByTestId("notification-center-native-unsupported");
    expect(note.textContent).toContain("当前使用应用内提醒");
    expect(note.textContent).not.toContain("APNs/FCM");
    expect(screen.getByTestId("notification-center-native-info").getAttribute("title")).toContain("APNs/FCM");
    expect(screen.queryByTestId("notification-center-native-toggle")).toBeNull();
  });

  it("requests permission only on user toggle gesture, persists preference, schedules unread items with dedup, and cancels on read", async () => {
    const plugin = createMockLocalNotifications("prompt");
    installNativeCapacitor(plugin);

    pushStudioNotification({
      id: "notif-a",
      category: "needs_you",
      title: "Boss 冷却待确认",
      description: "请拍板数值区间",
      projectId: "p-star",
      projectName: "星际幸存者",
    });

    render(<NotificationCenter open={true} onClose={vi.fn()} />);

    // Default off: never auto-prompts OS permission on mount
    expect(readNativeNotificationsEnabled()).toBe(false);
    expect(plugin.requestPermissions).not.toHaveBeenCalled();

    const toggle = screen.getByTestId("notification-center-native-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    // User gesture turns switch on -> requests permission -> persists -> schedules
    fireEvent.click(toggle);
    await waitFor(() => expect(plugin.requestPermissions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(1));
    expect(window.localStorage.getItem(NATIVE_NOTIFICATIONS_PREF_KEY)).toBe("1");

    const expectedId = notificationEntryToNativeId("notif-a");
    expect(plugin.schedule).toHaveBeenCalledWith({
      notifications: [
        {
          id: expectedId,
          title: "Boss 冷却待确认",
          body: "请拍板数值区间",
          extra: {
            notificationId: "notif-a",
            category: "needs_you",
            projectId: "p-star",
            projectName: "星际幸存者",
            source: "store",
          },
        },
      ],
    });

    // Re-syncing identical unread entries must NOT re-schedule (deduplicated)
    const dedupRes = await syncNativeNotifications([
      makeEntry({
        id: "notif-a",
        title: "Boss 冷却待确认",
        description: "请拍板数值区间",
      }),
    ]);
    expect(dedupRes.scheduled).toBe(0);
    expect(plugin.schedule).toHaveBeenCalledTimes(1);

    // Marking read cancels the previously scheduled native ID
    markNotificationRead("notif-a");
    await waitFor(() => expect(plugin.cancel).toHaveBeenCalled());
    expect(plugin.cancel).toHaveBeenCalledWith({
      notifications: [{ id: expectedId }],
    });
    expect(plugin.removeDeliveredNotifications).toHaveBeenCalledWith({
      notifications: [{ id: expectedId }],
    });

    clearStudioNotifications();
  });

  it("caps batch scheduling size to MAX_NATIVE_NOTIFICATION_BATCH and gracefully degrades when permission is denied or throws", async () => {
    const grantedPlugin = createMockLocalNotifications("granted");
    installNativeCapacitor(grantedPlugin);
    writeNativeNotificationsEnabled(true);

    const many = Array.from({ length: MAX_NATIVE_NOTIFICATION_BATCH + 8 }, (_, idx) =>
      makeEntry({
        id: `batch-${idx}`,
        title: `消息 ${idx}`,
        createdAt: 1_766_500_000_000 + idx,
      }),
    );
    const res = await syncNativeNotifications(many);
    expect(res.scheduled).toBe(MAX_NATIVE_NOTIFICATION_BATCH);
    const scheduledBatch = grantedPlugin.schedule.mock.calls[0]?.[0]?.notifications;
    expect(scheduledBatch).toHaveLength(MAX_NATIVE_NOTIFICATION_BATCH);

    // Now simulate denied permission in UI
    resetNativeNotificationsForTests();
    window.localStorage.clear();
    const deniedPlugin = createMockLocalNotifications("denied");
    deniedPlugin.requestPermissions.mockResolvedValue({ display: "denied" });
    installNativeCapacitor(deniedPlugin);

    render(<NotificationCenter open={true} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("notification-center-native-toggle"));
    expect(await screen.findByTestId("notification-center-native-status")).toHaveTextContent(
      "未授予系统通知权限",
    );
    expect(readNativeNotificationsEnabled()).toBe(false);
    expect(deniedPlugin.schedule).not.toHaveBeenCalled();

    // Exception during schedule does not crash
    resetNativeNotificationsForTests();
    const brokenPlugin = createMockLocalNotifications("granted");
    brokenPlugin.schedule.mockRejectedValue(new Error("OS bridge error"));
    installNativeCapacitor(brokenPlugin);
    const errRes = await syncNativeNotifications([makeEntry({ id: "err-1" })], { enabled: true });
    expect(errRes.scheduled).toBe(0);
  });

  it("cancels scheduled notifications when user disables the preference toggle", async () => {
    const plugin = createMockLocalNotifications("granted");
    installNativeCapacitor(plugin);
    writeNativeNotificationsEnabled(true);

    const entry = makeEntry({ id: "toggle-off-1" });
    await syncNativeNotifications([entry], { enabled: true });
    expect(plugin.schedule).toHaveBeenCalledTimes(1);

    const offRes = await syncNativeNotifications([entry], { enabled: false });
    expect(offRes.cancelled).toBe(1);
    expect(plugin.cancel).toHaveBeenCalledWith({
      notifications: [{ id: notificationEntryToNativeId("toggle-off-1") }],
    });
  });

  it("registers localNotificationActionPerformed once, routes tap payloads, and cleans up handle", async () => {
    const plugin = createMockLocalNotifications("granted");
    installNativeCapacitor(plugin);

    const onOpenA = vi.fn<(payload: NativeNotificationTapPayload) => void>();
    const onOpenB = vi.fn<(payload: NativeNotificationTapPayload) => void>();

    const disposeA = registerNativeNotificationTapHandler(onOpenA);
    const disposeB = registerNativeNotificationTapHandler(onOpenB);
    await waitFor(() => expect(plugin.addListener).toHaveBeenCalledTimes(1));

    plugin.emitAction({
      actionId: "tap",
      notification: {
        id: 123456,
        title: "提及",
        body: "@制作人 查看稿件",
        extra: {
          notificationId: "org-inbox-99",
          category: "mention",
          projectId: "p-star",
          projectName: "星际幸存者",
          source: "external",
        },
      },
    });

    expect(onOpenA).not.toHaveBeenCalled();
    expect(onOpenB).toHaveBeenCalledWith({
      notificationId: "org-inbox-99",
      category: "mention",
      projectId: "p-star",
      projectName: "星际幸存者",
      source: "external",
      rawExtra: {
        notificationId: "org-inbox-99",
        category: "mention",
        projectId: "p-star",
        projectName: "星际幸存者",
        source: "external",
      },
    });

    disposeA();
    disposeB();
    await waitFor(() => expect(plugin.removedCount()).toBe(1));
  });

  it("does not clobber mocked window.Capacitor globals when LocalNotifications plugin is absent", async () => {
    const hapticsSelectionChanged = vi.fn(async () => undefined);
    (window as unknown as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        Haptics: { selectionChanged: hapticsSelectionChanged },
      },
    };

    const syncRes = await syncNativeNotifications([makeEntry({ id: "no-plugin-1" })], {
      enabled: true,
    });
    expect(syncRes.supported).toBe(false);

    const dispose = registerNativeNotificationTapHandler(vi.fn());
    await Promise.resolve();
    dispose();

    const cap = (window as unknown as {
      Capacitor: {
        isNativePlatform: () => boolean;
        getPlatform: () => string;
        Plugins: { Haptics: { selectionChanged: unknown }; LocalNotifications?: unknown };
      };
    }).Capacitor;
    expect(cap.isNativePlatform()).toBe(true);
    expect(cap.getPlatform()).toBe("android");
    expect(cap.Plugins.Haptics.selectionChanged).toBe(hapticsSelectionChanged);
    expect(cap.Plugins.LocalNotifications).toBeUndefined();
  });
});
