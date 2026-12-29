import {
  Suspense,
  lazy,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { type ProjectOrgMember } from "@gamestudio/protocol";
import {
  formatHonestWorkerBucketLabel,
  formatRelativeCommTime,
} from "../../../../lib/v3/chat-bot-tree";
import {
  useCommTreeViewModel,
  type CommBotTreeItemVM,
  type CommPersonalAgentsItemVM,
} from "../../../../lib/v3/use-comm-tree-view-model";
import { useOptionalStudio } from "../../../../lib/store";
import { StudioIcon } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import { ChatMemberAvatar } from "../../comm/ChatMemberAvatar";
import { useMemberContextMenu } from "../../comm/MemberContextMenu";
import { ContextualMasterListShell } from "../ContextualMasterListShell";
import type { ChatCol2PanelProps } from "./types";
import "../../../../styles/v3/comm.css";

const LazyCreateGroupModal = lazy(() =>
  import("../../comm/CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);
const LazyMemberSessionList = lazy(() =>
  import("../../comm/MemberSessionList").then((mod) => ({
    default: mod.MemberSessionList,
  })),
);
const LazyConfirmDialog = lazy(() =>
  import("../../../ui/ConfirmDialog").then((mod) => ({
    default: mod.ConfirmDialog,
  })),
);
const LazyAddMemberModal = lazy(() =>
  import("../../../team/AddMemberModal").then((mod) => ({
    default: mod.AddMemberModal,
  })),
);
const LazySpawnMemberAgentModal = lazy(() =>
  import("../../comm/SpawnMemberAgentModal").then((mod) => ({
    default: mod.SpawnMemberAgentModal,
  })),
);

interface BotRowShellProps {
  item: CommBotTreeItemVM;
  focusedWorkerJobId: string | null;
  contextTriggerProps?: Record<string, unknown>;
  moreButtonProps?: Record<string, unknown>;
  menuNode?: ReactNode;
}

function BotRowShell({
  item,
  focusedWorkerJobId,
  contextTriggerProps,
  moreButtonProps,
  menuNode,
}: BotRowShellProps) {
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
    onSelectSession,
    onSelectWorker,
    onToggleExpand,
    onExpandMoreChildren,
    onExpandMoreThreads,
  } = item;
  const hasMoreButton = Boolean(moreButtonProps && node.member);
  const hasHoverActions = hasMoreButton || canExpand;

  return (
    <div className="space-y-0.5">
      <div
        data-testid={node.isSupervisor ? "v1-nav-supervisor" : `comm-member-row-${node.botKey}`}
        data-bot-key={node.botKey}
        data-active={isMainChatActive ? "true" : "false"}
        data-highlighted={isBotRowHighlighted ? "true" : "false"}
        data-pinned={node.pinned ? "true" : undefined}
        data-muted={node.muted ? "true" : undefined}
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
        className={`gs-comm-member-row group relative flex h-[56px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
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
          botBadgeTestId={`bot-identity-badge-${node.botKey}`}
          runningRingTestId={`bot-running-ring-${node.botKey}`}
        />

        <div className="min-w-0 flex-1">
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1">
              <span
                className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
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
                <span
                  className="shrink-0 text-[11px] text-[var(--muted-foreground)]"
                  title="已静音"
                >
                  静音
                </span>
              ) : null}
              {showPendingDot ? (
                <StatusDot
                  tone="warning"
                  size={6}
                  testId="col2-chat-supervisor-pending-dot"
                />
              ) : null}
            </div>

            <div className="relative flex h-[22px] shrink-0 items-center justify-end">
              {timeText ? (
                <span
                  data-testid={`comm-member-time-${node.botKey}`}
                  className={`gs-comm-row-time font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)] transition-opacity ${
                    hasHoverActions
                      ? "group-hover:opacity-0 group-focus-within:opacity-0"
                      : ""
                  }`}
                >
                  {timeText}
                </span>
              ) : null}
              {hasHoverActions ? (
                <div className="gs-comm-row-actions pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-0.5 pl-1.5 group-hover:pointer-events-auto group-focus-within:pointer-events-auto">
                  {hasMoreButton && node.member ? (
                    <button
                      type="button"
                      data-testid={`comm-member-more-${node.member.memberId}`}
                      aria-label={`${node.displayName} 更多操作`}
                      {...moreButtonProps}
                      className="gs-comm-member-more gs-comm-row-action-btn inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent hover:text-[var(--foreground)]"
                    >
                      <StudioIcon name="more-horizontal" size="xs" />
                    </button>
                  ) : null}
                  {canExpand ? (
                    <button
                      type="button"
                      data-testid={
                        node.isSupervisor
                          ? "col2-chat-supervisor-expand"
                          : `comm-member-expand-${node.botKey}`
                      }
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? `收起 ${node.displayName}` : `展开 ${node.displayName}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onToggleExpand();
                      }}
                      className="gs-comm-row-expand gs-comm-row-action-btn pointer-events-none inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent opacity-0 transition-opacity hover:text-[var(--foreground)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                    >
                      <StudioIcon
                        name={isExpanded ? "chevron-down" : "chevron-right"}
                        size="xs"
                        aria-hidden
                      />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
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
      </div>

      {isExpanded ? (
        <div
          data-testid={
            node.isSupervisor
              ? "col2-chat-supervisor-children"
              : `comm-member-sessions-${node.botKey}`
          }
          className="ml-[18px] space-y-0.5 pl-1 pt-0.5 pb-1"
        >
          <button
            type="button"
            data-testid={`col2-chat-bot-main-${node.botKey}`}
            data-active={isMainChatActive && !selectedThreadId ? "true" : "false"}
            onClick={onSelectMain}
            className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 px-2 text-left transition-colors ${
              isMainChatActive && !selectedThreadId
                ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            }`}
          >
            <StudioIcon name="home" size="xs" className="shrink-0 opacity-75" />
            <span className="min-w-0 flex-1 truncate text-[12px] leading-[17px]">主聊天</span>
            {node.isSupervisor && node.homeThread?.updatedAt ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {formatRelativeCommTime(node.homeThread.updatedAt)}
              </span>
            ) : null}
          </button>

          {threadSlice.visible.length > 0 ? (
            <div className="gs-comm-sublist-section">
              <div
                data-testid={`comm-member-threads-label-${node.botKey}`}
                data-child-group="threads"
                className="gs-comm-sublist-label"
              >
                <span>会话</span>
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
                    onClick={() => onSelectSession(session.id)}
                    className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 px-2 text-left transition-colors ${
                      isSessionActive
                        ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <StudioIcon name="message" size="xs" className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate text-[12px] leading-[17px]">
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
                  data-testid={`comm-threads-more-${node.botKey}`}
                  data-hidden-count={threadSlice.hiddenCount}
                  onClick={onExpandMoreThreads}
                  className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  <span>查看更多 ({threadSlice.hiddenCount})</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {workerSlice.visible.length > 0 ? (
            <div className="gs-comm-sublist-section">
              <div
                data-testid={`comm-member-agents-label-${node.botKey}`}
                data-child-group="agents"
                className="gs-comm-sublist-label"
              >
                <span>AI Agents</span>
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
                return (
                  <button
                    key={worker.id}
                    type="button"
                    data-testid={`col2-chat-worker-${worker.id}`}
                    data-parent-bot-id={node.botKey}
                    data-worker-running={worker.isRunning ? "true" : "false"}
                    data-active={isWorkerActive ? "true" : "false"}
                    onClick={() => onSelectWorker(worker.id)}
                    className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 px-2 text-left transition-colors ${
                      isWorkerActive
                        ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <StudioIcon name="cpu" size="xs" className="shrink-0 opacity-75" />
                    <span
                      className="min-w-0 flex-1 truncate text-[12px] leading-[17px]"
                      title={worker.liveSummary ? `${worker.title} · ${worker.liveSummary}` : worker.title}
                    >
                      {worker.title}
                    </span>
                    {worker.isRunning ? (
                      <span
                        data-testid={`col2-chat-worker-spinner-${worker.id}`}
                        aria-label={worker.isPreparing ? "准备中" : "运行中"}
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                      <span
                        data-testid={`col2-chat-worker-attention-${worker.id}`}
                        aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                        className="inline-flex shrink-0 items-center"
                      >
                        <StatusDot tone="warning" size={6} />
                      </span>
                    ) : worker.isQueued || worker.isRetrying ? (
                      <span
                        data-testid={`col2-chat-worker-queued-${worker.id}`}
                        aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                        className="inline-flex shrink-0 items-center text-[var(--faint-foreground)]"
                      >
                        <StudioIcon name="clock" size="xs" strokeWidth={1.6} />
                      </span>
                    ) : workerTime ? (
                      <span
                        data-testid={`col2-chat-worker-time-${worker.id}`}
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
                  data-testid={`comm-children-more-${node.botKey}`}
                  data-hidden-count={workerSlice.hiddenCount}
                  onClick={onExpandMoreChildren}
                  className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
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

function BotTreeNodeWithMenu({
  item,
  member,
  focusedWorkerJobId,
}: {
  item: CommBotTreeItemVM;
  member: ProjectOrgMember;
  focusedWorkerJobId: string | null;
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
    <BotRowShell
      item={item}
      focusedWorkerJobId={focusedWorkerJobId}
      contextTriggerProps={menuTrigger.contextTriggerProps as unknown as Record<string, unknown>}
      moreButtonProps={menuTrigger.moreButtonProps as unknown as Record<string, unknown>}
      menuNode={menuTrigger.menu}
    />
  );
}

function MyAgentsRow({
  item,
  focusedWorkerJobId,
}: {
  item: CommPersonalAgentsItemVM;
  focusedWorkerJobId: string | null;
}) {
  const {
    node,
    isExpanded,
    canExpand,
    timeText,
    workerSlice,
    onToggleExpand,
    onSelectWorker,
    onExpandMoreWorkers,
    onOpenSpawnModal,
  } = item;

  return (
    <div className="space-y-0.5">
      <div
        data-testid="comm-my-agents-row"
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
        className="gs-comm-member-row group relative flex h-[56px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
      >
        <ChatMemberAvatar
          kind="human"
          avatar={node.avatar}
          avatarId={node.avatarId ?? undefined}
          displayName={node.displayName}
          isBot={false}
          size="lg"
          hasRunningActivity={node.hasRunningActivity}
          runningRingTestId="my-agents-running-ring"
        />

        <div className="min-w-0 flex-1">
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                data-testid="comm-my-agents-name"
                className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground)]"
              >
                {node.displayName}
              </span>
              {node.roleTitle ? (
                <span
                  data-testid="comm-my-agents-role"
                  className="shrink-0 truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]"
                >
                  {node.roleTitle}
                </span>
              ) : null}
            </div>

            <div className="relative flex h-[22px] shrink-0 items-center justify-end gap-0.5">
              {timeText ? (
                <span className="gs-comm-row-time font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                  {timeText}
                </span>
              ) : null}
              <div className="flex items-center gap-0.5">
                {canExpand ? (
                  <button
                    type="button"
                    data-testid="comm-my-agents-expand"
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? "收起我的 AI Agents" : "展开我的 AI Agents"}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onToggleExpand();
                    }}
                    className="gs-comm-row-expand gs-comm-row-action-btn pointer-events-none inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent opacity-0 transition-opacity hover:text-[var(--foreground)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                  >
                    <StudioIcon
                      name={isExpanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                      aria-hidden
                    />
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="comm-my-agents-spawn-btn"
                  aria-label="启动个人 AI Agent"
                  title="启动个人 AI Agent"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onOpenSpawnModal();
                  }}
                  className="gs-comm-my-agents-spawn-btn"
                >
                  <StudioIcon name="plus" size="xs" />
                </button>
              </div>
            </div>
          </div>

          <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
              {node.latestSummary}
            </span>
          </div>
        </div>
      </div>

      {isExpanded && workerSlice.visible.length > 0 ? (
        <div
          data-testid="comm-my-agents-children"
          className="ml-[18px] space-y-0.5 pl-1 pt-0.5 pb-1"
        >
          <div
            data-testid="comm-my-agents-label"
            data-child-group="agents"
            className="gs-comm-sublist-label"
          >
            <span>AI Agents</span>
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
            return (
              <button
                key={worker.id}
                type="button"
                data-testid={`col2-chat-worker-${worker.id}`}
                data-parent-member-id={node.memberId}
                data-personal-agent="true"
                data-worker-running={worker.isRunning ? "true" : "false"}
                data-active={isWorkerActive ? "true" : "false"}
                onClick={() => onSelectWorker(worker.id)}
                className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] border-0 px-2 text-left transition-colors ${
                  isWorkerActive
                    ? "bg-[var(--surface-selected)] font-semibold text-[var(--foreground)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                }`}
              >
                <StudioIcon name="cpu" size="xs" className="shrink-0 opacity-75" />
                <span
                  className="min-w-0 flex-1 truncate text-[12px] leading-[17px]"
                  title={worker.liveSummary ? `${worker.title} · ${worker.liveSummary}` : worker.title}
                >
                  {worker.title}
                </span>
                {worker.isRunning ? (
                  <span
                    data-testid={`col2-chat-worker-spinner-${worker.id}`}
                    aria-label={worker.isPreparing ? "准备中" : "运行中"}
                    className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                  </span>
                ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                  <span
                    data-testid={`col2-chat-worker-attention-${worker.id}`}
                    aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                    className="inline-flex shrink-0 items-center"
                  >
                    <StatusDot tone="warning" size={6} />
                  </span>
                ) : worker.isQueued || worker.isRetrying ? (
                  <span
                    data-testid={`col2-chat-worker-queued-${worker.id}`}
                    aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                    className="inline-flex shrink-0 items-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="clock" size="xs" strokeWidth={1.6} />
                  </span>
                ) : workerTime ? (
                  <span
                    data-testid={`col2-chat-worker-time-${worker.id}`}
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
              data-testid="comm-my-agents-more"
              data-hidden-count={workerSlice.hiddenCount}
              onClick={onExpandMoreWorkers}
              className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>查看更多 ({workerSlice.hiddenCount})</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Orca-style Chat Col 2 panel powered by unified `useCommTreeViewModel`.
 */
export function ChatCol2Panel({
  projectId,
  onCollapse,
  onOpenCreateGroup,
}: ChatCol2PanelProps) {
  const studio = useOptionalStudio();
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  const scope = useMemo(
    () => ({ kind: "project" as const, projectId: projectId ?? "" }),
    [projectId],
  );
  const vm = useCommTreeViewModel(scope, {
    mode: "desktop",
    onOpenCreateGroup,
  });

  const filterMenuItems: MenuItem[] = [
    {
      id: "all",
      label: "全部会话",
      checked: vm.filter === "all",
      testId: "col2-chat-filter-all",
      onSelect: () => {
        vm.setFilter("all");
        setFilterMenuOpen(false);
      },
    },
    ...(vm.sidebarModel.totalGroupCount > 0
      ? [
          {
            id: "groups",
            label: "群聊",
            checked: vm.filter === "groups",
            testId: "col2-chat-filter-groups",
            onSelect: () => {
              vm.setFilter("groups");
              setFilterMenuOpen(false);
            },
          },
        ]
      : []),
    {
      id: "bots",
      label: "机器人与成员",
      checked: vm.filter === "bots",
      testId: "col2-chat-filter-members",
      onSelect: () => {
        vm.setFilter("bots");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "workers",
      label: "含子 Worker",
      checked: vm.filter === "workers",
      testId: "col2-chat-filter-workers",
      onSelect: () => {
        vm.setFilter("workers");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "active-only",
      label: "仅看未读 / 运行中",
      checked: vm.activeOnly,
      dividerBefore: true,
      testId: "col2-chat-filter-active-only",
      onSelect: () => {
        vm.setActiveOnly((prev) => !prev);
        setFilterMenuOpen(false);
      },
    },
  ];

  const addMenuItems: MenuItem[] = [
    {
      id: "add-member",
      label: "添加成员",
      icon: "user-plus",
      testId: "col2-chat-add-member",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.setAddMemberOpen(true);
      },
    },
    {
      id: "create-group",
      label: "新建群聊",
      icon: "message-square-plus",
      testId: "v1-sessions-create-group",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.handleCreateGroupClick();
      },
    },
  ];

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ContextualMasterListShell
        testId="col2-chat-panel"
        title="会话"
        onCollapse={onCollapse}
        searchPlaceholder="搜索机器人、群聊或 Worker…"
        searchValue={vm.query}
        onSearchChange={vm.setQuery}
        listClassName="gap-0.5 py-1.5"
        headerActionsExtra={
          <>
            <IconActionButton
              ref={addMenuTriggerRef}
              icon="plus"
              label="新建"
              testId="col2-chat-add-menu-trigger"
              active={addMenuOpen}
              tooltipPlacement="bottom"
              onClick={() => setAddMenuOpen((v) => !v)}
            />
            <Menu
              open={addMenuOpen}
              items={addMenuItems}
              anchorRef={addMenuTriggerRef}
              ignoreOutsideRefs={[addMenuTriggerRef]}
              align="end"
              ariaLabel="新建会话或成员"
              testId="col2-chat-add-menu"
              onClose={() => setAddMenuOpen(false)}
            />
          </>
        }
        filterSlot={
          <>
            <FilterTrigger
              ref={filterTriggerRef}
              label={vm.filterLabel}
              active={vm.filter !== "all" || vm.activeOnly}
              open={filterMenuOpen}
              testId="col2-chat-filter-toggle"
              onClick={() => setFilterMenuOpen((v) => !v)}
            />
            <Menu
              open={filterMenuOpen}
              items={filterMenuItems}
              anchorRef={filterTriggerRef}
              ignoreOutsideRefs={[filterTriggerRef]}
              align="start"
              ariaLabel="筛选会话列表"
              testId="col2-chat-filter-menu"
              onClose={() => setFilterMenuOpen(false)}
            />
          </>
        }
        sortSlot={
          <button
            type="button"
            data-testid="col2-chat-sort-toggle"
            onClick={vm.toggleSortMode}
            className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <span>{vm.sortMode === "recent" ? "最近活跃" : "名称排序"}</span>
            <StudioIcon name="arrow-down" size="xs" />
          </button>
        }
      >
        {vm.sidebarModel.showGroupsSection ? (
          <section
            data-testid="col2-chat-group-channels"
            className={`flex flex-col gap-0.5 ${
              vm.sidebarModel.showBotsSection || vm.sidebarModel.showHumansSection
                ? "mb-1 pb-1.5 gs-hairline-b"
                : ""
            }`}
          >
            {vm.groupItems.map(({ group, isActive, timeText, hasUnread, onSelect }) => (
              <button
                key={group.id}
                type="button"
                data-testid={`v1-nav-group-${group.id}`}
                data-active={isActive ? "true" : "false"}
                aria-current={isActive ? "page" : undefined}
                onClick={onSelect}
                className={`flex h-[56px] w-full items-center gap-2.5 rounded-[8px] border-0 px-2 text-left transition-colors ${
                  isActive
                    ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                    : "bg-transparent hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                }`}
              >
                <span
                  aria-hidden="true"
                  data-testid={`col2-chat-group-avatar-${group.id}`}
                  data-avatar-shape="circle"
                  className="inline-flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-elevated))] font-mono text-[15px] font-semibold text-[var(--muted-foreground)]"
                >
                  #
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center justify-between gap-1.5">
                    <span
                      className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                        isActive ? "font-semibold" : "font-medium"
                      }`}
                    >
                      {group.title || "未命名群聊"}
                    </span>
                    {timeText ? (
                      <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
                        {timeText}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
                      {group.lastMessagePreview?.trim() || "暂无消息"}
                    </span>
                    {hasUnread ? (
                      <StatusDot
                        tone="accent"
                        size={6}
                        testId={`col2-chat-group-unread-dot-${group.id}`}
                      />
                    ) : null}
                  </div>
                </div>
              </button>
            ))}
          </section>
        ) : null}

        {vm.sidebarModel.showBotsSection ? (
          <section data-testid="col2-chat-group-bots" className="flex flex-col gap-0.5">
            {vm.botItems.map((item) =>
              item.member ? (
                <BotTreeNodeWithMenu
                  key={`${projectId ?? "none"}:${item.node.botKey}`}
                  item={item}
                  member={item.member}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                />
              ) : (
                <BotRowShell
                  key={`${projectId ?? "none"}:${item.node.botKey}`}
                  item={item}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                />
              ),
            )}
          </section>
        ) : null}

        {vm.sidebarModel.showHumansSection ? (
          <section data-testid="col2-chat-group-humans" className="flex flex-col gap-0.5">
            <Suspense fallback={null}>
              <LazyMemberSessionList
                members={vm.sidebarModel.humanMembers}
                threadsByMemberId={vm.sidebarModel.threadsByMemberId}
                selectedMemberId={
                  vm.inComm && vm.projectSelection.kind === "member"
                    ? vm.projectSelection.memberId
                    : null
                }
                selectedThreadId={
                  vm.inComm && vm.projectSelection.kind === "member"
                    ? (vm.projectSelection.threadId ??
                      vm.sidebarModel.threadsByMemberId[vm.projectSelection.memberId]?.[0]?.id)
                    : undefined
                }
                memberPrefs={vm.effectiveHumanPrefs}
                unreadDisplay="dot"
                layoutVariant="desktop"
                onSelectMember={(memberId, threadId) => vm.openMember(memberId, threadId)}
                onNewSession={(member) => void vm.handleCreateMemberSession(member)}
                onToggleExpand={(memberId, nextExpanded) =>
                  vm.updateCommMemberPref(memberId, { expanded: nextExpanded })
                }
                onOpenProfile={(member, tab) => vm.handleOpenMemberProfile(member, tab)}
                onTogglePin={(memberId, nextPinned) =>
                  vm.updateCommMemberPref(memberId, { pinned: nextPinned })
                }
                onToggleMute={(memberId, nextMuted) =>
                  vm.updateCommMemberPref(memberId, { muted: nextMuted })
                }
                onRemoveMember={(member) => vm.setRemoveTarget(member)}
              />
            </Suspense>
          </section>
        ) : null}

        {vm.myAgentsItem ? (
          <section
            data-testid="col2-chat-group-my-agents"
            className="mt-1 flex flex-col gap-0.5 gs-hairline-t pt-1.5"
          >
            <MyAgentsRow
              item={vm.myAgentsItem}
              focusedWorkerJobId={vm.focusedWorkerJobId}
            />
          </section>
        ) : null}

        {vm.noSearchMatches ? (
          <div
            data-testid="col2-chat-search-empty"
            className="px-2.5 py-3 text-[12px] text-[var(--muted-foreground)]"
          >
            未找到匹配的会话
          </div>
        ) : null}
      </ContextualMasterListShell>

      {vm.addMemberOpen && projectId ? (
        <Suspense fallback={null}>
          <LazyAddMemberModal
            open={vm.addMemberOpen}
            projectId={projectId}
            projectName={studio?.projects?.find((p) => p.id === projectId)?.name}
            existingMembers={vm.enabledMembers}
            onClose={() => vm.setAddMemberOpen(false)}
            onAdded={vm.handleMemberAdded}
          />
        </Suspense>
      ) : null}

      {vm.localCreateGroupOpen && projectId ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={vm.localCreateGroupOpen}
            projectId={projectId}
            members={vm.enabledMembers}
            onClose={() => vm.setLocalCreateGroupOpen(false)}
            onCreated={vm.handleGroupCreated}
          />
        </Suspense>
      ) : null}

      {vm.spawnAgentTarget ? (
        <Suspense fallback={null}>
          <LazySpawnMemberAgentModal
            open={Boolean(vm.spawnAgentTarget)}
            projectId={vm.spawnAgentTarget.projectId}
            projectName={vm.spawnAgentTarget.projectName}
            memberId={vm.spawnAgentTarget.memberId}
            memberDisplayName={vm.spawnAgentTarget.memberDisplayName}
            memberRoleTitle={vm.spawnAgentTarget.memberRoleTitle}
            onClose={vm.closeSpawnAgentModal}
            onSpawned={vm.handleMemberAgentsSpawned}
          />
        </Suspense>
      ) : null}

      {vm.removeTarget ? (
        <Suspense fallback={null}>
          <LazyConfirmDialog
            open={Boolean(vm.removeTarget)}
            title={`确认移除「${vm.removeTarget?.displayName ?? ""}」？`}
            description="移除后将停止其在本项目中的协作，历史记录会保留。"
            confirmLabel="确认移除"
            tone="danger"
            testId="comm-remove-member-confirm"
            onCancel={() => vm.setRemoveTarget(null)}
            onConfirm={vm.confirmRemoveMember}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
