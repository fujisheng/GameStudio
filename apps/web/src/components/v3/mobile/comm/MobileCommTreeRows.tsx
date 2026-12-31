import type { ReactNode } from "react";
import type { DynamicGroupMeta, ProjectOrgMember } from "@gamestudio/protocol";
import type { OrgThreadV3 } from "../../../../lib/api-v3/threads";
import {
  formatHonestWorkerBucketLabel,
  formatRelativeCommTime,
  sanitizeSupervisorPreview,
} from "../../../../lib/v3/chat-bot-tree";
import type {
  CommBotTreeItemVM,
  CommPersonalAgentsItemVM,
  GlobalMySessionsVM,
} from "../../../../lib/v3/use-comm-tree-view-model";
import { StudioIcon } from "../../../icons";
import { StatusDot } from "../../../ui/StatusDot";
import { ChatMemberAvatar } from "../../comm/ChatMemberAvatar";
import { useMemberContextMenu } from "../../comm/MemberContextMenu";

export type MobileCommFilterId = "all" | "unread" | "running" | "groups";

const MOBILE_COMM_FILTERS: ReadonlyArray<{ id: MobileCommFilterId; label: string }> = [
  { id: "all", label: "全部" },
  { id: "unread", label: "未读" },
  { id: "running", label: "运行中" },
  { id: "groups", label: "群聊" },
];

/** Single-row borderless quiet pill filter strip (`全部 · 未读 · 运行中 · 群聊`). */
export function MobileCommFilterTabs({
  active,
  onChange,
}: {
  active: MobileCommFilterId;
  onChange: (next: MobileCommFilterId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="筛选会话"
      data-testid="mobile-comm-filter-tabs"
      className="gs-mob-comm-filter-strip shrink-0 overflow-x-auto"
    >
      {MOBILE_COMM_FILTERS.map((item) => {
        const selected = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`mobile-comm-filter-${item.id}`}
            onClick={() => onChange(item.id)}
            className="gs-mob-comm-filter-tab shrink-0"
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function formatDynamicGroupPill(
  group: OrgThreadV3 & Partial<DynamicGroupMeta>,
): { text: string; active: boolean } | null {
  if (!group.isDynamicGroup) return null;
  const status = group.groupStatus ?? (group.archivedAt ? "archived" : "active");
  if (status === "concluded" || status === "archived" || Boolean(group.archivedAt)) {
    return { text: "已结项", active: false };
  }
  const max =
    typeof group.groupMaxMessages === "number" && group.groupMaxMessages > 0
      ? group.groupMaxMessages
      : null;
  const count = readDynamicMessageCount(group);
  if (max !== null && count !== null) {
    return { text: `动态 ${count}/${max}`, active: true };
  }
  if (max !== null) {
    return { text: `动态 ${max}`, active: true };
  }
  return { text: "动态群", active: true };
}

function readDynamicMessageCount(group: OrgThreadV3): number | null {
  const rec = group as unknown as Record<string, unknown>;
  if (typeof rec.messageCount === "number" && Number.isFinite(rec.messageCount)) {
    return Math.max(0, Math.round(rec.messageCount));
  }
  return null;
}

export function MobileGroupRow({
  group,
  timeText,
  hasUnread,
  onSelect,
}: {
  group: OrgThreadV3 & Partial<DynamicGroupMeta>;
  timeText: string;
  hasUnread: boolean;
  onSelect: () => void;
}) {
  const dynamicPill = formatDynamicGroupPill(group);
  return (
    <button
      key={group.id}
      type="button"
      data-testid={`comm-group-row-${group.id}`}
      onClick={onSelect}
      className="flex min-h-[60px] w-full items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
    >
      <span
        aria-hidden="true"
        data-testid={`mobile-comm-group-avatar-${group.id}`}
        data-avatar-shape="circle"
        className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-elevated))] font-mono text-[15px] font-semibold text-[var(--muted-foreground)]"
      >
        #
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground)]">
            {group.title || "未命名群聊"}
          </span>
          {dynamicPill ? (
            <span
              data-testid={`mobile-comm-group-dynamic-pill-${group.id}`}
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-[14px] tabular-nums ${
                dynamicPill.active
                  ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text))]"
                  : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground)]"
              }`}
            >
              {dynamicPill.text}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
          {group.lastMessagePreview?.trim()
            ? sanitizeSupervisorPreview(
                group.lastMessagePreview,
                group.description?.trim() || "暂无消息",
              )
            : group.description?.trim() || "暂无消息"}
        </div>
      </div>
      {timeText || hasUnread ? (
        <div className="flex shrink-0 flex-col items-end justify-center gap-1 pr-0.5">
          {timeText ? (
            <span className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
              {timeText}
            </span>
          ) : null}
          {hasUnread ? (
            <StatusDot
              tone="accent"
              size={6}
              testId={`mobile-comm-group-unread-dot-${group.id}`}
            />
          ) : null}
        </div>
      ) : null}
    </button>
  );
}

/** Minimal top-level 「我的会话」 group header + 44×44 `+` trigger & direct session list. */
export function MobileMyAgentsRow({
  item,
  activeWorkerId,
  onSelectWorker,
}: {
  item: CommPersonalAgentsItemVM;
  activeWorkerId?: string | null;
  onSelectWorker: (workerId: string) => void;
}) {
  const { node, workerSlice, onExpandMoreWorkers, onOpenSpawnModal } = item;
  const bucketLabel = formatHonestWorkerBucketLabel(node.workerBuckets);
  const totalCount = node.workers.length;

  return (
    <div className="space-y-0.5">
      <div
        data-testid="mobile-comm-my-sessions-header"
        data-has-running-worker={node.runningWorkerCount > 0 ? "true" : "false"}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 pl-3 pr-1"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 text-[12px] font-medium leading-[16px] text-[var(--muted-foreground)]">
            我的会话
          </span>
          {totalCount > 0 ? (
            <span
              data-testid="mobile-comm-my-sessions-count"
              className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]"
            >
              {totalCount}
            </span>
          ) : null}
          {totalCount > 0 && bucketLabel ? (
            <span
              data-testid="mobile-comm-my-sessions-status"
              className="truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]"
            >
              · {bucketLabel.text}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          data-testid="mobile-comm-my-sessions-spawn-btn"
          aria-label="在当前工作区发起新会话"
          title="在当前工作区发起新会话"
          onClick={onOpenSpawnModal}
          className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[10px] border-0 bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
        >
          <StudioIcon name="plus" size="sm" strokeWidth={1.8} />
        </button>
      </div>

      {workerSlice.visible.length > 0 ? (
        <div
          data-testid="mobile-comm-my-sessions-list"
          className="space-y-0.5 px-1.5"
        >
          {workerSlice.visible.map((entry) => {
            const worker = entry.worker;
            const isWorkerActive = activeWorkerId === worker.id;
            const workerTime = formatRelativeCommTime(worker.activityTimestamp);
            const isFailed =
              worker.status === "failed" ||
              worker.status === "error" ||
              worker.status === "blocked" ||
              worker.status === "cancelled";
            return (
              <button
                key={worker.id}
                type="button"
                data-testid={`mobile-comm-worker-${worker.id}`}
                data-parent-member-id={node.memberId}
                data-personal-agent="true"
                data-worker-running={worker.isRunning ? "true" : "false"}
                data-active={isWorkerActive ? "true" : "false"}
                onClick={() => onSelectWorker(worker.id)}
                className="gs-mob-comm-child"
              >
                {worker.isRunning ? (
                  <span
                    data-testid={`mobile-comm-worker-spinner-${worker.id}`}
                    aria-label={worker.isPreparing ? "准备中" : "运行中"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--success,var(--gs-success))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.9} />
                  </span>
                ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                  <span
                    aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                  >
                    <StatusDot tone="warning" size={7} />
                  </span>
                ) : worker.isQueued || worker.isRetrying ? (
                  <span
                    aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="clock" size="xs" strokeWidth={1.7} />
                  </span>
                ) : isFailed ? (
                  <span
                    aria-label="异常"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                  >
                    <StatusDot tone="danger" size={7} />
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="check-circle" size="xs" strokeWidth={1.7} />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                  {worker.title}
                </span>
                {workerTime ? (
                  <span
                    data-testid={`mobile-comm-worker-time-${worker.id}`}
                    className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]"
                  >
                    {workerTime}
                  </span>
                ) : null}
              </button>
            );
          })}
          {workerSlice.hasMore ? (
            <button
              type="button"
              data-testid="mobile-comm-my-sessions-more"
              data-hidden-count={workerSlice.hiddenCount}
              onClick={onExpandMoreWorkers}
              className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>查看更多 ({workerSlice.hiddenCount})</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const MobileMySessionsGroup = MobileMyAgentsRow;

/** Cross-project mobile 「我的会话」 group ready for 1-line wiring into `MobileCommGlobalView`. */
export function MobileGlobalMySessionsGroup({
  item,
  activeWorkerId,
  onSelectWorker,
}: {
  item: GlobalMySessionsVM;
  activeWorkerId?: string | null;
  onSelectWorker: (projectId: string, workerId: string) => void;
}) {
  const { totalCount, runningCount, workerBuckets, sessionSlice, onExpandMore, onOpenSpawnModal } =
    item;
  const bucketLabel = formatHonestWorkerBucketLabel(workerBuckets);

  return (
    <section data-testid="mobile-comm-global-my-sessions" className="space-y-0.5 pb-1.5 gs-hairline-b">
      <div
        data-testid="mobile-comm-global-my-sessions-header"
        data-has-running-worker={runningCount > 0 ? "true" : "false"}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 pl-3 pr-1"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 text-[12px] font-medium leading-[16px] text-[var(--muted-foreground)]">
            我的会话
          </span>
          {totalCount > 0 ? (
            <span
              data-testid="mobile-comm-global-my-sessions-count"
              className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]"
            >
              {totalCount}
            </span>
          ) : null}
          {totalCount > 0 && bucketLabel ? (
            <span className="truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
              · {bucketLabel.text}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          data-testid="mobile-comm-global-my-sessions-spawn-btn"
          aria-label="在当前工作区发起新会话"
          title="在当前工作区发起新会话"
          onClick={onOpenSpawnModal}
          className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[10px] border-0 bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
        >
          <StudioIcon name="plus" size="sm" strokeWidth={1.8} />
        </button>
      </div>

      {sessionSlice.visible.length > 0 ? (
        <div data-testid="mobile-comm-global-my-sessions-list" className="space-y-0.5 px-1.5">
          {sessionSlice.visible.map((entry) => {
            const worker = entry.worker;
            const isWorkerActive = activeWorkerId === worker.id;
            const workerTime = formatRelativeCommTime(worker.activityTimestamp);
            return (
              <button
                key={`${entry.projectId}:${worker.id}`}
                type="button"
                data-testid={`mobile-comm-global-worker-${entry.projectId}-${worker.id}`}
                data-personal-agent="true"
                data-active={isWorkerActive ? "true" : "false"}
                onClick={() => onSelectWorker(entry.projectId, worker.id)}
                className="gs-mob-comm-child"
              >
                {worker.isRunning ? (
                  <span
                    aria-label={worker.isPreparing ? "准备中" : "运行中"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--success,var(--gs-success))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.9} />
                  </span>
                ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                  <span
                    aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                  >
                    <StatusDot tone="warning" size={7} />
                  </span>
                ) : worker.isQueued || worker.isRetrying ? (
                  <span
                    aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="clock" size="xs" strokeWidth={1.7} />
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="check-circle" size="xs" strokeWidth={1.7} />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                  {worker.title}
                </span>
                <span className="max-w-[76px] shrink-0 truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                  {entry.projectName}
                </span>
                {workerTime ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {workerTime}
                  </span>
                ) : null}
              </button>
            );
          })}
          {sessionSlice.hasMore ? (
            <button
              type="button"
              data-testid="mobile-comm-global-my-sessions-more"
              data-hidden-count={sessionSlice.hiddenCount}
              onClick={onExpandMore}
              className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>查看更多 ({sessionSlice.hiddenCount})</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export interface MobileBotRowShellProps {
  item: CommBotTreeItemVM;
  focusedWorkerJobId: string | null;
  onOpenWorker: (workerId: string) => void;
  contextTriggerProps?: Record<string, unknown>;
  moreButtonProps?: Record<string, unknown>;
  menuNode?: ReactNode;
}

export function MobileBotRowShell({
  item,
  focusedWorkerJobId,
  onOpenWorker,
  contextTriggerProps,
  menuNode,
}: MobileBotRowShellProps) {
  const {
    node,
    isExpanded,
    canExpand,
    isMainChatActive,
    isBotRowHighlighted,
    selectedThreadId,
    timeText,
    showPendingDot,
    showUnreadDot,
    threadSlice,
    workerSlice,
    onSelectMain,
    onToggleExpand,
    onExpandMoreChildren,
    onExpandMoreThreads,
  } = item;

  return (
    <div className="space-y-0.5">
      <div
        data-testid={
          node.isSupervisor ? "mobile-comm-supervisor-row" : `comm-member-row-${node.botKey}`
        }
        data-bot-key={node.botKey}
        data-active={isMainChatActive ? "true" : "false"}
        data-highlighted={isBotRowHighlighted ? "true" : "false"}
        data-has-running-worker={node.runningWorkerCount > 0 ? "true" : "false"}
        role="button"
        tabIndex={0}
        {...(contextTriggerProps ?? {})}
        onClick={onSelectMain}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelectMain();
          }
        }}
        className="gs-comm-member-row-mobile gs-mob-comm-row cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
      >
        <ChatMemberAvatar
          kind={node.member?.kind ?? "bot"}
          avatar={node.member?.avatar}
          avatarId={node.member ? undefined : "b01"}
          displayName={node.displayName}
          isBot={true}
          size="lg"
          hasRunningActivity={node.hasRunningActivity}
          botBadgeTestId={`mobile-bot-identity-badge-${node.botKey}`}
          runningRingTestId={`mobile-bot-running-ring-${node.botKey}`}
        />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground)]">
                {node.displayName}
              </span>
              {node.pinned ? (
                <StudioIcon
                  name="pin"
                  size="xs"
                  className="shrink-0 text-[var(--brand,var(--gs-accent))]"
                />
              ) : null}
              {node.muted ? (
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground)]">
                  静音
                </span>
              ) : null}
              {showPendingDot ? (
                <StatusDot
                  tone="warning"
                  size={6}
                  testId="mobile-comm-supervisor-pending-dot"
                />
              ) : null}
            </div>
            {timeText ? (
              <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
                {timeText}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
              {node.latestSummary}
            </span>
            {showUnreadDot ? (
              <StatusDot
                tone="accent"
                size={6}
                testId={`comm-member-unread-dot-${node.botKey}`}
              />
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center">
          {canExpand ? (
            <button
              type="button"
              data-testid={
                node.isSupervisor
                  ? "mobile-comm-supervisor-expand"
                  : `comm-member-expand-${node.botKey}`
              }
              aria-expanded={isExpanded}
              aria-label={isExpanded ? `收起 ${node.displayName}` : `展开 ${node.displayName}`}
              onClick={(ev) => {
                ev.stopPropagation();
                onToggleExpand();
              }}
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[10px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon
                name={isExpanded ? "chevron-down" : "chevron-right"}
                size="sm"
                aria-hidden
              />
            </button>
          ) : (
            <span aria-hidden="true" className="inline-block h-[44px] w-[44px] shrink-0" />
          )}
        </div>
      </div>

      {isExpanded ? (
        <div
          data-testid={
            node.isSupervisor
              ? "mobile-comm-supervisor-children"
              : `comm-member-sessions-${node.botKey}`
          }
          className="gs-mob-comm-sublist"
        >
          {/* Layer 1: 主聊天 (flush borderless transparent row — ZERO protruding gray box!) */}
          <button
            type="button"
            data-testid={`mobile-comm-bot-main-${node.botKey}`}
            data-active={isMainChatActive && !selectedThreadId ? "true" : "false"}
            onClick={onSelectMain}
            className="gs-mob-comm-child gs-mob-comm-child-strong"
          >
            <StudioIcon name="home" size="xs" className="shrink-0 opacity-75" />
            <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">主聊天</span>
            {node.isSupervisor && node.homeThread?.updatedAt ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {formatRelativeCommTime(node.homeThread.updatedAt)}
              </span>
            ) : null}
          </button>

          {/* Layer 2: 子会话 */}
          {threadSlice.visible.length > 0 ? (
            <div>
              <div
                data-testid={`mobile-comm-threads-label-${node.botKey}`}
                data-child-group="threads"
                className="gs-mob-comm-sub-label"
              >
                <span>子会话</span>
                <span className="font-mono tabular-nums">{node.sessions.length}</span>
              </div>
              {threadSlice.visible.map((entry) => {
                const session = entry.thread;
                const isSessionActive =
                  isMainChatActive && Boolean(selectedThreadId) && selectedThreadId === session.id;
                const sessionTime = formatRelativeCommTime(session.updatedAt);
                const hasSessionUnread = !node.muted && (session.unreadCount ?? 0) > 0;
                const isSessionRunning =
                  session.activeTurnStatus === "running";
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`comm-session-row-${session.id}`}
                    data-active={isSessionActive ? "true" : "false"}
                    onClick={() => item.onSelectSession(session.id)}
                    className="gs-mob-comm-child"
                  >
                    <StudioIcon name="message" size="xs" className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                      {session.title || (session.kind === "item" ? "工作项会话" : "1v1 会话")}
                    </span>
                    {hasSessionUnread ? (
                      <StatusDot
                        tone="accent"
                        size={6}
                        testId={`comm-session-unread-dot-${session.id}`}
                      />
                    ) : isSessionRunning ? (
                      <span
                        aria-label="运行中"
                        className="inline-flex shrink-0 items-center text-[var(--success,var(--gs-success))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : sessionTime ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                        {sessionTime}
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {threadSlice.hasMore ? (
                <button
                  type="button"
                  data-testid={`mobile-comm-threads-more-${node.botKey}`}
                  data-hidden-count={threadSlice.hiddenCount}
                  onClick={onExpandMoreThreads}
                  className="gs-mob-comm-child text-[12px] font-medium"
                >
                  <span>查看更多 ({threadSlice.hiddenCount})</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Layer 3: AI 助手 */}
          {workerSlice.visible.length > 0 ? (
            <div>
              <div
                data-testid={`mobile-comm-agents-label-${node.botKey}`}
                data-child-group="agents"
                className="gs-mob-comm-sub-label"
              >
                <span>AI 助手</span>
                <span className="font-mono tabular-nums">
                  {(() => {
                    const bucketLabel = formatHonestWorkerBucketLabel(node.workerBuckets);
                    return bucketLabel
                      ? `${bucketLabel.text} · ${node.workers.length}`
                      : `${node.workers.length}`;
                  })()}
                </span>
              </div>
              {workerSlice.visible.map((entry) => {
                const worker = entry.worker;
                const isWorkerActive = focusedWorkerJobId === worker.id;
                const workerTime = formatRelativeCommTime(worker.activityTimestamp);
                const isFailed =
                  worker.status === "failed" ||
                  worker.status === "error" ||
                  worker.status === "blocked" ||
                  worker.status === "cancelled";
                return (
                  <button
                    key={worker.id}
                    type="button"
                    data-testid={`mobile-comm-worker-${worker.id}`}
                    data-parent-bot-id={node.botKey}
                    data-worker-running={worker.isRunning ? "true" : "false"}
                    data-active={isWorkerActive ? "true" : "false"}
                    onClick={() => onOpenWorker(worker.id)}
                    className="gs-mob-comm-child"
                  >
                    {worker.isRunning ? (
                      <span
                        data-testid={`mobile-comm-worker-spinner-${worker.id}`}
                        aria-label={worker.isPreparing ? "准备中" : "运行中"}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--success,var(--gs-success))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.9} />
                      </span>
                    ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                      <span
                        aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                      >
                        <StatusDot tone="warning" size={7} />
                      </span>
                    ) : worker.isQueued || worker.isRetrying ? (
                      <span
                        aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                      >
                        <StudioIcon name="clock" size="xs" strokeWidth={1.7} />
                      </span>
                    ) : isFailed ? (
                      <span
                        aria-label="异常"
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                      >
                        <StatusDot tone="danger" size={7} />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--faint-foreground)]"
                      >
                        <StudioIcon name="check-circle" size="xs" strokeWidth={1.7} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                      {worker.title}
                    </span>
                    {workerTime ? (
                      <span
                        data-testid={`mobile-comm-worker-time-${worker.id}`}
                        className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]"
                      >
                        {workerTime}
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {workerSlice.hasMore ? (
                <button
                  type="button"
                  data-testid={`mobile-comm-children-more-${node.botKey}`}
                  data-hidden-count={workerSlice.hiddenCount}
                  onClick={onExpandMoreChildren}
                  className="gs-mob-comm-child text-[12px] font-medium"
                >
                  <span>查看更多 ({workerSlice.hiddenCount})</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {menuNode}
    </div>
  );
}

export function MobileBotTreeNodeWithMenu({
  item,
  member,
  focusedWorkerJobId,
  onOpenWorker,
}: {
  item: CommBotTreeItemVM;
  member: ProjectOrgMember;
  focusedWorkerJobId: string | null;
  onOpenWorker: (workerId: string) => void;
}) {
  const menuTrigger = useMemberContextMenu({
    member,
    prefs: item.prefs,
    onOpenProfile: item.onOpenProfile,
    onNewSession: item.onNewSession,
    onSendMessage: item.onSelectMain,
    onTogglePin: item.onTogglePin,
    onToggleMute: item.onToggleMute,
    onRemove: item.onRequestRemove,
  });

  return (
    <MobileBotRowShell
      item={item}
      focusedWorkerJobId={focusedWorkerJobId}
      onOpenWorker={onOpenWorker}
      contextTriggerProps={menuTrigger.contextTriggerProps as unknown as Record<string, unknown>}
      moreButtonProps={menuTrigger.moreButtonProps as unknown as Record<string, unknown>}
      menuNode={menuTrigger.menu}
    />
  );
}
