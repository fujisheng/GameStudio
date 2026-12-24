import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useOptionalStudio } from "../../../lib/store";
import {
  markAllNotificationsRead,
  markNotificationRead,
  useNotificationsStore,
  type NotificationEntry,
  type NotificationTone,
} from "../../../lib/v3/notifications";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { Button, IconButton } from "../../ui/Button";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { useIsCompactViewport } from "../../ui/Sheet";

const TONE_DOT: Record<NotificationTone, StatusDotTone> = {
  neutral: "neutral",
  info: "accent",
  success: "success",
  warning: "warning",
  danger: "danger",
};

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m 前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h 前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay}d 前`;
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
 * UI v3 通知中心浮层（由底部状态栏铃铛打开）。
 * 聚合运行时通知、待我拍板条目、@ 提及与 LAN 配对请求，支持全部/未读过滤与一键已读。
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
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const panelRef = useRef<HTMLDivElement | null>(null);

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

  const mergedItems = useMemo<NotificationEntry[]>(() => {
    const readExternalSet = new Set(store.readExternalIds);
    const byId = new Map<string, NotificationEntry>();

    for (const item of store.items) {
      byId.set(item.id, item);
    }

    if (extraItems) {
      for (const item of extraItems) {
        if (!byId.has(item.id)) {
          byId.set(item.id, {
            ...item,
            read: item.read || readExternalSet.has(item.id),
          });
        }
      }
    }

    if (v3?.needsYouItems) {
      for (const ny of v3.needsYouItems) {
        const id = `needs-you-${ny.id}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          category: "needs_you",
          title: ny.title,
          description: ny.summary,
          tone: "warning",
          createdAt: ny.createdAt || Date.now(),
          read: readExternalSet.has(id),
          projectId: ny.projectId ?? undefined,
          projectName: ny.projectName ?? undefined,
          actionLabel: "去处理",
          source: "external",
        });
      }
    }

    if (v3?.orgInbox?.deliveries) {
      for (const item of v3.orgInbox.deliveries) {
        const id = `org-inbox-${item.delivery.id}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          category: "mention",
          title: item.message.subject || item.threadTitle || "团队消息提及",
          description: item.message.bodyMd ?? undefined,
          tone: "info",
          createdAt: item.message.createdAt || Date.now(),
          read: readExternalSet.has(id),
          projectId: item.delivery.projectId ?? undefined,
          projectName: item.projectName ?? undefined,
          source: "external",
        });
      }
    }

    if (v3?.orgInbox?.pendingMemberProposals) {
      for (const prop of v3.orgInbox.pendingMemberProposals) {
        const id = `org-proposal-${prop.id}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          category: "needs_you",
          title: `新成员提案：${prop.displayName}`,
          description: prop.purposeMd ?? undefined,
          tone: "warning",
          createdAt: prop.createdAt || Date.now(),
          read: readExternalSet.has(id),
          projectId: prop.projectId ?? undefined,
          projectName: prop.projectName ?? undefined,
          actionLabel: "去审批",
          source: "external",
        });
      }
    }

    if (studio?.pendingLanPairings) {
      for (const pairing of studio.pendingLanPairings) {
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
  }, [extraItems, store.items, store.readExternalIds, studio?.pendingLanPairings, v3?.needsYouItems, v3?.orgInbox?.deliveries, v3?.orgInbox?.pendingMemberProposals]);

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

  const handleItemClick = (item: NotificationEntry) => {
    markNotificationRead(item.id, item.source === "external");
    if (onNavigateItem) {
      onNavigateItem(item);
      onClose();
      return;
    }
    if (item.category === "needs_you" && onOpenNeedsYouDock) {
      onOpenNeedsYouDock();
      onClose();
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
      onClick={(e) => e.stopPropagation()}
      className="gs-v3-notif-popover"
    >
      {isCompact ? (
        <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mt-2.5 mb-1 shrink-0" />
      ) : null}

      {/* Optional foreground in-app push banner (G-14, no APNs/FCM) */}
      {pushBanner ? (
        <div
          data-testid="mobile-push-banner"
          role="status"
          className="mx-3 mt-2 flex items-start justify-between gap-2 rounded-xl border border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] px-3 py-2 text-xs"
        >
          <button
            type="button"
            onClick={() => pushBanner.onOpen?.()}
            className="min-w-0 flex-1 text-left"
          >
            <div className="truncate font-semibold text-[var(--gs-text-strong)]">
              {pushBanner.title}
            </div>
            {pushBanner.body ? (
              <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--gs-text-secondary)]">
                {pushBanner.body}
              </div>
            ) : null}
          </button>
          {pushBanner.onDismiss ? (
            <button
              type="button"
              aria-label="关闭推送横幅"
              onClick={pushBanner.onDismiss}
              className="gs-icon-btn shrink-0 rounded p-0.5 text-[var(--gs-text-muted)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <StudioIcon name="bell" size="sm" tone="muted" />
          <span className="text-[13px] font-semibold text-[var(--gs-text-strong)]">
            通知中心
          </span>
          {unreadItems.length > 0 ? (
            <span
              data-testid="notification-center-unread-count"
              className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] tabular-nums"
            >
              {unreadItems.length}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="notification-center-mark-all-read"
            disabled={unreadItems.length === 0}
            onClick={handleMarkAllRead}
            className="gs-btn-ghost rounded-md px-2 py-1 text-[11px] font-medium text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)] disabled:opacity-40"
          >
            全部已读
          </button>
          <IconButton icon="close" label="关闭通知中心" size="sm" onClick={onClose} />
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3.5 py-1.5 bg-[var(--gs-surface-subtle)]">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            data-testid="notification-center-filter-all"
            onClick={() => setFilter("all")}
            className={`rounded-md px-2 py-0.5 text-[11px] transition ${
              filter === "all"
                ? "bg-[var(--gs-surface)] text-[var(--gs-text-strong)] font-medium"
                : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            }`}
          >
            全部 ({mergedItems.length})
          </button>
          <button
            type="button"
            data-testid="notification-center-filter-unread"
            onClick={() => setFilter("unread")}
            className={`rounded-md px-2 py-0.5 text-[11px] transition ${
              filter === "unread"
                ? "bg-[var(--gs-surface)] text-[var(--gs-text-strong)] font-medium"
                : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            }`}
          >
            未读 ({unreadItems.length})
          </button>
        </div>

        {onOpenNeedsYouDock ? (
          <Button
            variant="ghost"
            size="sm"
            testId="notification-center-open-needs-you"
            onClick={() => {
              onOpenNeedsYouDock();
              onClose();
            }}
          >
            打开待拍板
          </Button>
        ) : null}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane divide-y divide-[var(--gs-border)]">
        {visibleItems.length === 0 ? (
          <div
            data-testid="notification-center-empty"
            className="flex flex-col items-center justify-center gap-1.5 px-4 py-10 text-center"
          >
            <StudioIcon name="check-circle" size="md" tone="muted" />
            <div className="text-[12px] font-medium text-[var(--gs-text)]">
              {filter === "unread" ? "暂无未读通知" : "暂无通知记录"}
            </div>
            <p className="text-[11px] text-[var(--gs-text-muted)]">
              新的待拍板事项、提及与系统提醒会汇集在此处。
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
              className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--gs-surface-hover)] ${
                item.read ? "opacity-75" : "bg-[var(--gs-surface)]"
              }`}
            >
              <span className="mt-[6px] inline-flex w-2 shrink-0 justify-center">
                {!item.read ? <StatusDot tone={TONE_DOT[item.tone]} size={6} /> : null}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-medium text-[var(--gs-text-strong)]">
                    {item.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--gs-text-subtle)] tabular-nums">
                    {formatRelativeTime(item.createdAt)}
                  </span>
                </div>
                {item.description ? (
                  <p className="line-clamp-2 text-[11px] leading-snug text-[var(--gs-text-muted)]">
                    {item.description}
                  </p>
                ) : null}
                {(item.projectName || item.actionLabel) ? (
                  <div className="flex items-center gap-2 pt-0.5 text-[10px] text-[var(--gs-text-subtle)]">
                    {item.projectName ? (
                      <span className="truncate max-w-[160px]">{item.projectName}</span>
                    ) : null}
                    {item.actionLabel ? (
                      <span className="font-medium text-[var(--gs-accent-text,var(--gs-accent))]">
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
