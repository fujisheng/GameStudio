import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useOptionalStudio } from "../../../lib/store";
import {
  markAllNotificationsRead,
  markNotificationRead,
  mergeNotificationEntries,
  useNotificationsStore,
  type NotificationEntry,
} from "../../../lib/v3/notifications";
import {
  getNativeNotificationPermission,
  isNativeLocalNotificationsSupported,
  requestNativeNotificationPermission,
  syncNativeNotifications,
  useNativeNotificationsEnabled,
  writeNativeNotificationsEnabled,
  type NativeNotificationPermissionState,
} from "../../../lib/v3/native-notifications";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { StudioTooltip } from "../../ui/StudioTooltip";
import { useIsCompactViewport } from "../../ui/Sheet";

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} 天前`;
}

export interface NotificationPushBanner {
  title: string;
  body?: string;
  onOpen?: () => void;
  onDismiss?: () => void;
}

export interface NotificationCenterProps {
  open: boolean;
  onClose: () => void;
  anchorRef?: RefObject<HTMLElement | null>;
  items?: NotificationEntry[];
  pushBanner?: NotificationPushBanner | null;
  onOpenNeedsYouDock?: () => void;
  onNavigateItem?: (item: NotificationEntry) => void;
}

/**
 * UI v3 通知中心浮层（由底脚/主轨铃铛打开）。
 * 仅承载瞬时系统事件（运行时通知、@ 提及、LAN 配对请求），不重复堆积长决策表单；
 * 未读仅亮 6px 圆点，提供图标化 [CheckCheck] 全部已读与 [inbox] 跳转收件箱。
 */
export function NotificationCenter({
  open,
  onClose,
  anchorRef,
  items: extraItems,
  pushBanner = null,
  onOpenNeedsYouDock,
  onNavigateItem,
}: NotificationCenterProps) {
  const isCompact = useIsCompactViewport();
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const store = useNotificationsStore();
  const nativeSupported = isNativeLocalNotificationsSupported();
  const nativeEnabled = useNativeNotificationsEnabled();
  const [nativePermission, setNativePermission] =
    useState<NativeNotificationPermissionState>(() =>
      nativeSupported ? "prompt" : "unsupported",
    );
  const [nativeToggleBusy, setNativeToggleBusy] = useState(false);
  const [nativeStatusNote, setNativeStatusNote] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | undefined>(undefined);

  useLayoutEffect(() => {
    if (!open || isCompact) {
      setPopoverStyle(undefined);
      return;
    }
    const syncPos = () => {
      const el = anchorRef?.current;
      if (!el || typeof window === "undefined") {
        setPopoverStyle(undefined);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPopoverStyle(undefined);
        return;
      }
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const popW = Math.min(384, vw - 24);
      if (rect.left < vw / 2) {
        setPopoverStyle({
          left: Math.max(12, Math.min(rect.right + 10, vw - popW - 12)),
          right: "auto",
          bottom: Math.max(12, vh - rect.bottom),
        });
      } else {
        setPopoverStyle({
          right: Math.max(12, vw - rect.right),
          left: "auto",
          bottom: Math.max(12, vh - rect.top + 8),
        });
      }
    };
    syncPos();
    window.addEventListener("resize", syncPos);
    return () => window.removeEventListener("resize", syncPos);
  }, [anchorRef, isCompact, open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [anchorRef, onClose, open]);

  const mergedItems = useMemo<NotificationEntry[]>(
    () =>
      mergeNotificationEntries({
        storeItems: store.items,
        readExternalIds: store.readExternalIds,
        extraItems,
        orgInbox: v3?.orgInbox?.deliveries
          ? { deliveries: v3.orgInbox.deliveries }
          : null,
        pendingLanPairings: studio?.pendingLanPairings,
      }),
    [
      extraItems,
      store.items,
      store.readExternalIds,
      studio?.pendingLanPairings,
      v3?.orgInbox?.deliveries,
    ],
  );

  useEffect(() => {
    if (!open || !nativeSupported) {
      return;
    }
    let cancelled = false;
    void getNativeNotificationPermission().then((perm) => {
      if (!cancelled) {
        setNativePermission(perm);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [nativeSupported, open]);

  useEffect(() => {
    if (!open || !nativeSupported || !nativeEnabled) {
      return;
    }
    void syncNativeNotifications(mergedItems, { enabled: true });
  }, [mergedItems, nativeEnabled, nativeSupported, open]);

  const handleToggleNativeNotifications = async () => {
    if (nativeToggleBusy || !nativeSupported) return;
    setNativeToggleBusy(true);
    setNativeStatusNote(null);
    try {
      if (nativeEnabled) {
        writeNativeNotificationsEnabled(false);
        await syncNativeNotifications(mergedItems, { enabled: false });
        setNativeStatusNote("已关闭系统本地通知，继续保留应用内提醒。");
        return;
      }
      const perm = await requestNativeNotificationPermission();
      setNativePermission(perm);
      if (perm !== "granted") {
        writeNativeNotificationsEnabled(false);
        setNativeStatusNote("未授予系统通知权限，已降级为应用内通知。");
        return;
      }
      writeNativeNotificationsEnabled(true);
      await syncNativeNotifications(mergedItems, { enabled: true });
      setNativeStatusNote("已开启本地通知（仅应用运行时提醒，不含远程推送）。");
    } catch {
      writeNativeNotificationsEnabled(false);
      setNativeStatusNote("开启系统通知失败，已降级为应用内通知。");
    } finally {
      setNativeToggleBusy(false);
    }
  };

  const unreadItems = useMemo(
    () => mergedItems.filter((item) => !item.read),
    [mergedItems],
  );
  const visibleItems = filter === "unread" ? unreadItems : mergedItems;

  if (!open || typeof document === "undefined") {
    return null;
  }

  const handleMarkAllRead = () => {
    const externalIds = mergedItems
      .filter((item) => item.source === "external")
      .map((item) => item.id);
    markAllNotificationsRead(externalIds);
  };

  const handleJumpToInbox = () => {
    if (v3?.setActiveDomain) {
      v3.setActiveDomain("inbox");
    } else if (studio?.setActiveTab) {
      studio.setActiveTab("triage", { navigationMode: "peer" });
    } else {
      onOpenNeedsYouDock?.();
    }
    onClose();
  };

  const handleItemClick = (item: NotificationEntry) => {
    markNotificationRead(item.id, item.source === "external");
    if (onNavigateItem) {
      onNavigateItem(item);
      onClose();
      return;
    }
    if (item.category === "needs_you") {
      handleJumpToInbox();
      return;
    }
    if (item.category === "pairing" && studio?.openSettings) {
      studio.openSettings("network");
      onClose();
      return;
    }
    if (item.projectId && studio?.openProjectView) {
      studio.openProjectView(item.projectId, item.category === "mention" ? "comm" : "overview", {
        navigationMode: "drill",
      });
      onClose();
    }
  };

  const popoverBody = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="通知中心"
      data-testid="notification-center-popover"
      data-presentation={isCompact ? "sheet" : "popover"}
      data-gs-overlay="true"
      style={isCompact ? undefined : popoverStyle}
      onClick={(e) => e.stopPropagation()}
      className="gs-v3-notif-popover !border-0 gs-ring-hairline-menu !bg-[var(--surface-raised,var(--gs-surface-elevated))]"
    >
      {isCompact ? (
        <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mt-2.5 mb-1 shrink-0" />
      ) : null}

      {/* Optional foreground in-app push banner (G-14, no APNs/FCM) */}
      {pushBanner ? (
        <div
          data-testid="mobile-push-banner"
          role="status"
          className="gs-hairline-b flex items-start justify-between gap-2 bg-[var(--surface-hover,var(--gs-surface-subtle))] px-3.5 py-2.5 text-xs"
        >
          <span className="mt-1.5 shrink-0">
            <StatusDot tone="accent" size={6} />
          </span>
          <button
            type="button"
            onClick={() => pushBanner.onOpen?.()}
            className="min-w-0 flex-1 text-left"
          >
            <div className="truncate font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {pushBanner.title}
            </div>
            {pushBanner.body ? (
              <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                {pushBanner.body}
              </div>
            ) : null}
          </button>
          {pushBanner.onDismiss ? (
            <button
              type="button"
              aria-label="关闭推送横幅"
              onClick={pushBanner.onDismiss}
              className="gs-icon-btn shrink-0 rounded p-0.5 text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 gs-hairline-b px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <StudioIcon name="bell" size="sm" tone="muted" />
          <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            通知中心
          </span>
          {unreadItems.length > 0 ? (
            <StatusDot
              tone="accent"
              size={6}
              testId="notification-center-unread-dot"
            />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onOpenNeedsYouDock || v3?.setActiveDomain || studio?.setActiveTab ? (
            <IconActionButton
              icon="inbox"
              size="md"
              label="前往收件箱"
              tooltip={
                (v3?.needsYouCount ?? 0) > 0
                  ? `前往收件箱（${v3?.needsYouCount} 项待拍板）`
                  : "前往收件箱"
              }
              dotTone={
                visibleItems.length > 0 && (v3?.needsYouCount ?? 0) > 0
                  ? "warning"
                  : null
              }
              testId="notification-center-open-needs-you"
              onClick={handleJumpToInbox}
            />
          ) : null}
          <IconActionButton
            icon="check-check"
            size="md"
            label="全部标为已读"
            tooltip="全部标为已读"
            disabled={unreadItems.length === 0}
            testId="notification-center-mark-all-read"
            onClick={handleMarkAllRead}
          />
          <IconActionButton
            icon="close"
            size="md"
            label="关闭通知中心"
            tooltip="关闭通知中心"
            onClick={onClose}
          />
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 gs-hairline-b bg-transparent px-3.5 py-1.5">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            data-testid="notification-center-filter-all"
            onClick={() => setFilter("all")}
            className={`h-[24px] rounded-[6px] border-0 px-2 text-[11px] transition-colors ${
              filter === "all"
                ? "bg-[var(--surface-selected,var(--gs-surface))] text-[var(--foreground,var(--gs-text-strong))] font-semibold"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            }`}
          >
            全部
          </button>
          <button
            type="button"
            data-testid="notification-center-filter-unread"
            onClick={() => setFilter("unread")}
            className={`h-[24px] rounded-[6px] border-0 px-2 text-[11px] tabular-nums transition-colors ${
              filter === "unread"
                ? "bg-[var(--surface-selected,var(--gs-surface))] text-[var(--foreground,var(--gs-text-strong))] font-semibold"
                : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            }`}
          >
            未读{unreadItems.length > 0 ? ` ${unreadItems.length}` : ""}
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane divide-y divide-[var(--border,var(--gs-border))] pb-1.5">
        {visibleItems.length === 0 ? (
          <div
            data-testid="notification-center-empty"
            className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center"
          >
            <StudioIcon name="check-circle" size="md" tone="muted" />
            <div className="text-[12px] font-medium text-[var(--foreground,var(--gs-text))]">
              {filter === "unread" ? "暂无未读通知" : "暂无通知记录"}
            </div>
            <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              系统提醒、@ 提及与配对请求会汇集在此处。
            </p>
          </div>
        ) : (
          visibleItems.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`notification-item-${item.id}`}
              data-read={item.read ? "true" : "false"}
              onClick={() => handleItemClick(item)}
              className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
                item.read ? "bg-transparent" : "bg-[var(--surface-hover,var(--gs-surface-hover))]/40"
              }`}
            >
              <span className="mt-[6px] inline-flex w-2 shrink-0 justify-center">
                {!item.read ? <StatusDot tone="accent" size={6} /> : null}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`truncate text-[12px] leading-[17px] ${
                      item.read
                        ? "font-normal text-[var(--muted-foreground,var(--gs-text-muted))]"
                        : "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                    }`}
                  >
                    {item.title}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                    {formatRelativeTime(item.createdAt)}
                  </span>
                </div>
                {item.description ? (
                  <p className="line-clamp-1 text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {item.description}
                  </p>
                ) : null}
                {(item.projectName || item.actionLabel) ? (
                  <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {item.projectName ? (
                      <span className="truncate max-w-[160px]">{item.projectName}</span>
                    ) : null}
                    {item.projectName && item.actionLabel ? (
                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                    ) : null}
                    {item.actionLabel ? (
                      <span className="gs-comm-link">
                        {item.actionLabel}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </button>
          ))
        )}
      </div>

      {/* Native local notification bar moved to compact footer (G-14, no APNs/FCM remote push) */}
      <div
        data-testid="notification-center-native-bar"
        className="shrink-0 gs-hairline-t bg-transparent px-3.5 py-2.5"
      >
        {nativeSupported ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  <span>系统本地通知</span>
                  <StudioTooltip
                    placement="top"
                    content="仅在应用运行时触发系统本地提醒，暂不含 APNs/FCM 远程推送。"
                  >
                    <button
                      type="button"
                      data-testid="notification-center-native-info"
                      aria-label="系统本地通知说明"
                      title="仅在应用运行时触发系统本地提醒，暂不含 APNs/FCM 远程推送。"
                      className="gs-icon-btn inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                    >
                      <StudioIcon name="info" size="xs" />
                    </button>
                  </StudioTooltip>
                </div>
                <div className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  {nativeEnabled && nativePermission === "granted"
                    ? "已开启 · 仅应用运行时本地提醒"
                    : "点击开关授权并同步未读通知"}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={nativeEnabled && nativePermission === "granted"}
                aria-label="开启系统本地通知"
                data-testid="notification-center-native-toggle"
                disabled={nativeToggleBusy}
                onClick={() => void handleToggleNativeNotifications()}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-0 transition-colors disabled:opacity-50 ${
                  nativeEnabled && nativePermission === "granted"
                    ? "bg-[var(--brand,var(--gs-accent))]"
                    : "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                    nativeEnabled && nativePermission === "granted"
                      ? "translate-x-[18px] bg-[var(--primary-foreground,var(--gs-accent-fg))]"
                      : "translate-x-[3px] bg-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                />
              </button>
            </div>
            {nativeStatusNote ? (
              <div
                data-testid="notification-center-native-status"
                role="status"
                className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
              >
                {nativeStatusNote}
              </div>
            ) : null}
          </div>
        ) : (
          <div
            data-testid="notification-center-native-unsupported"
            className="flex items-center justify-between gap-2 text-[11px] leading-[16px] text-[var(--foreground,var(--gs-text))]/80"
          >
            <div className="inline-flex min-w-0 items-center gap-1">
              <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">系统本地通知</span>
              <StudioTooltip
                placement="top"
                content="移动端 App 支持原生本地通知（暂不含 APNs/FCM 远程推送）。"
              >
                <button
                  type="button"
                  data-testid="notification-center-native-info"
                  aria-label="系统本地通知说明"
                  title="移动端 App 支持原生本地通知（暂不含 APNs/FCM 远程推送）。"
                  className="gs-icon-btn inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name="info" size="xs" />
                </button>
              </StudioTooltip>
            </div>
            <span className="shrink-0">当前使用应用内提醒</span>
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(
    isCompact ? (
      <div
        data-testid="notification-center-sheet-backdrop"
        className="gs-modal-scrim fixed inset-0 z-[55] flex items-end justify-center"
        onClick={onClose}
      >
        {popoverBody}
      </div>
    ) : (
      popoverBody
    ),
    document.body,
  );
}
