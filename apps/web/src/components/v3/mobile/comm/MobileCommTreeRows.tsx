import type { ReactNode } from "react";
import type { DynamicGroupMeta, ProjectOrgMember } from "@gamestudio/protocol";
import type { OrgThreadV3 } from "../../../../lib/api-v3/threads";
import { formatRelativeCommTime } from "../../../../lib/v3/chat-bot-tree";
import type {
  CommBotTreeItemVM,
  CommPersonalAgentsItemVM,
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

/** Single-row 36px borderless underline filter strip (`全部 · 未读 · 运行中 · 群聊`). */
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
          {group.lastMessagePreview?.trim() ||
            group.description?.trim() ||
            "暂无消息"}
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

/** Human peer row 「我的 AI 助手」 with always-visible 44×44 `+` spawn & expand triggers. */
export function MobileMyAgentsRow({
  item,
  activeWorkerId,
  onSelectWorker,
}: {
  item: CommPersonalAgentsItemVM;
  activeWorkerId?: string | null;
  onSelectWorker: (workerId: string) => void;
}) {
  const {
    node,
    isExpanded,
    canExpand,
    timeText,
    workerSlice,
    onToggleExpand,
    onExpandMoreWorkers,
    onOpenSpawnModal,
  } = item;

  return (
    <div className="space-y-0.5">
      <div
        data-testid="mobile-comm-my-agents-row"
        data-member-id={node.memberId}
        data-has-running-worker={node.runningWorkerCount > 0 ? "true" : "false"}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (canExpand) onToggleExpand();
          else onOpenSpawnModal();
        }}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            if (canExpand) onToggleExpand();
            else onOpenSpawnModal();
          }
        }}
        className="gs-comm-member-row-mobile flex min-h-[60px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2 py-2 text-left outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
      >
        <ChatMemberAvatar
          kind="human"
          avatar={node.avatar}
          avatarId={node.avatarId ?? undefined}
          displayName={node.displayName}
          isBot={false}
          size="lg"
          hasRunningActivity={node.hasRunningActivity}
          runningRingTestId="mobile-my-agents-running-ring"
        />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              data-testid="mobile-comm-my-agents-name"
              className="truncate text-[14px] font-medium leading-[20px] text-[var(--foreground)]"
            >
              {node.displayName}
            </span>
            {node.roleTitle ? (
              <span
                data-testid="mobile-comm-my-agents-role"
                className="shrink-0 truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]"
              >
                {node.roleTitle}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-[16px] text-[var(--muted-foreground)]">
            {node.runningWorkerCount > 0 ? (
              <span
                data-testid="mobile-comm-my-agents-running-count"
                className="shrink-0 font-medium tabular-nums text-[var(--brand,var(--gs-accent-text))]"
              >
                {node.runningWorkerCount} 运行中
              </span>
            ) : null}
            <span className="truncate">{node.latestSummary}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {timeText ? (
            <span className="hidden font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)] sm:inline">
              {timeText}
            </span>
          ) : null}
          <button
            type="button"
            data-testid="mobile-comm-my-agents-spawn-btn"
            aria-label="启动我的 AI 助手"
            onClick={(ev) => {
              ev.stopPropagation();
              onOpenSpawnModal();
            }}
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="plus" size="sm" strokeWidth={1.8} />
          </button>
          {canExpand ? (
            <button
              type="button"
              data-testid="mobile-comm-my-agents-expand"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? "收起我的 AI 助手" : "展开我的 AI 助手"}
              onClick={(ev) => {
                ev.stopPropagation();
                onToggleExpand();
              }}
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon
                name={isExpanded ? "chevron-down" : "chevron-right"}
                size="sm"
                aria-hidden
              />
            </button>
          ) : null}
        </div>
      </div>

      {isExpanded && workerSlice.visible.length > 0 ? (
        <div
          data-testid="mobile-comm-my-agents-children"
          className="ml-[20px] space-y-0.5 pl-1 pt-0.5 pb-1.5"
        >
          <div
            data-testid="mobile-comm-my-agents-label"
            data-child-group="agents"
            className="gs-comm-sublist-label"
          >
            <span>AI 助手</span>
            <span className="font-mono tabular-nums">
              {node.runningWorkerCount > 0
                ? `${node.runningWorkerCount} 运行中 · ${node.workers.length}`
                : `${node.workers.length}`}
            </span>
          </div>
          {workerSlice.visible.map((entry) => {
            const worker = entry.worker;
            const isWorkerActive = activeWorkerId === worker.id;
            const workerTime = formatRelativeCommTime(worker.activityTimestamp);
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
                className={`flex h-[44px] min-h-[44px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
                  isWorkerActive
                    ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                }`}
              >
                <StudioIcon name="cpu" size="sm" className="shrink-0 opacity-75" />
                <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                  {worker.title}
                </span>
                {worker.isRunning ? (
                  <span
                    data-testid={`mobile-comm-worker-spinner-${worker.id}`}
                    aria-label="运行中"
                    className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                  </span>
                ) : workerTime ? (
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
              data-testid="mobile-comm-my-agents-more"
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
  moreButtonProps,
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
        className={`gs-comm-member-row-mobile flex min-h-[60px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
          isBotRowHighlighted
            ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
            : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        }`}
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
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`truncate text-[14px] leading-[20px] text-[var(--foreground)] ${
                isMainChatActive ? "font-semibold" : "font-medium"
              }`}
            >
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
          <div className="mt-0.5 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
            {node.latestSummary}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {timeText || showUnreadDot ? (
            <div className="flex flex-col items-end justify-center gap-1 pr-0.5">
              {timeText ? (
                <span className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
                  {timeText}
                </span>
              ) : null}
              {showUnreadDot ? (
                <StatusDot
                  tone="accent"
                  size={6}
                  testId={`comm-member-unread-dot-${node.botKey}`}
                />
              ) : null}
            </div>
          ) : null}
          {moreButtonProps && node.member ? (
            <button
              type="button"
              data-testid={`comm-member-more-${node.member.memberId}`}
              aria-label={`${node.displayName} 更多操作`}
              {...moreButtonProps}
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="more-horizontal" size="sm" />
            </button>
          ) : null}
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
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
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
          className="ml-[20px] space-y-0.5 pl-1 pt-0.5 pb-1.5"
        >
          {/* Layer 1: 主聊天 (unboxed 44px row — satisfies button:no-long-boxed-l4) */}
          <button
            type="button"
            data-testid={`mobile-comm-bot-main-${node.botKey}`}
            data-active={isMainChatActive && !selectedThreadId ? "true" : "false"}
            onClick={onSelectMain}
            className={`flex h-[44px] min-h-[44px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
              isMainChatActive && !selectedThreadId
                ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            }`}
          >
            <StudioIcon name="home" size="sm" className="shrink-0 opacity-75" />
            <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">主聊天</span>
            {node.isSupervisor && node.homeThread?.updatedAt ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {formatRelativeCommTime(node.homeThread.updatedAt)}
              </span>
            ) : null}
          </button>

          {/* Layer 2: 子会话 */}
          {threadSlice.visible.length > 0 ? (
            <div className="gs-comm-sublist-section">
              <div
                data-testid={`mobile-comm-threads-label-${node.botKey}`}
                data-child-group="threads"
                className="gs-comm-sublist-label"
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
                  session.activeTurnStatus === "running" || session.activeTurnStatus === "queued";
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`comm-session-row-${session.id}`}
                    data-active={isSessionActive ? "true" : "false"}
                    onClick={() => item.onSelectSession(session.id)}
                    className={`flex h-[44px] min-h-[44px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
                      isSessionActive
                        ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <StudioIcon name="message" size="sm" className="shrink-0 opacity-75" />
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
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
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
                  className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  <span>查看更多 ({threadSlice.hiddenCount})</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Layer 3: AI 助手 */}
          {workerSlice.visible.length > 0 ? (
            <div className="gs-comm-sublist-section">
              <div
                data-testid={`mobile-comm-agents-label-${node.botKey}`}
                data-child-group="agents"
                className="gs-comm-sublist-label"
              >
                <span>AI 助手</span>
                <span className="font-mono tabular-nums">
                  {node.runningWorkerCount > 0
                    ? `${node.runningWorkerCount} 运行中 · ${node.workers.length}`
                    : `${node.workers.length}`}
                </span>
              </div>
              {workerSlice.visible.map((entry) => {
                const worker = entry.worker;
                const isWorkerActive = focusedWorkerJobId === worker.id;
                const workerTime = formatRelativeCommTime(worker.activityTimestamp);
                return (
                  <button
                    key={worker.id}
                    type="button"
                    data-testid={`mobile-comm-worker-${worker.id}`}
                    data-parent-bot-id={node.botKey}
                    data-worker-running={worker.isRunning ? "true" : "false"}
                    data-active={isWorkerActive ? "true" : "false"}
                    onClick={() => onOpenWorker(worker.id)}
                    className={`flex h-[44px] min-h-[44px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
                      isWorkerActive
                        ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <StudioIcon name="cpu" size="sm" className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px]">
                      {worker.title}
                    </span>
                    {worker.isRunning ? (
                      <span
                        data-testid={`mobile-comm-worker-spinner-${worker.id}`}
                        aria-label="运行中"
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : workerTime ? (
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
                  className="flex h-[44px] min-h-[44px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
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
