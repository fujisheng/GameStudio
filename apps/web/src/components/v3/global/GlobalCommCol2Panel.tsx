import { Suspense, lazy } from "react";
import { type Project } from "@gamestudio/protocol";
import { STUDIO_GLOBAL_SCOPE_ID } from "../../../lib/api";
import {
  formatHonestWorkerBucketLabel,
  formatRelativeCommTime,
} from "../../../lib/v3/chat-bot-tree";
import { GLOBAL_COMM_SCOPE } from "../../../lib/v3/use-scoped-comm-data";
import {
  useCommTreeViewModel,
  type CommBotTreeItemVM,
  type CommPersonalAgentsItemVM,
} from "../../../lib/v3/use-comm-tree-view-model";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../../../lib/v3/project-presentation";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import { ChatMemberAvatar } from "../comm/ChatMemberAvatar";
import { useMemberContextMenu } from "../comm/MemberContextMenu";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../shell/ContextualMasterListShell";
import "../../../styles/v3/comm.css";

const LazySpawnMemberAgentModal = lazy(() =>
  import("../comm/SpawnMemberAgentModal").then((mod) => ({
    default: mod.SpawnMemberAgentModal,
  })),
);
const LazyCreateGroupModal = lazy(() =>
  import("../comm/CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);
const LazyAddGlobalBotModal = lazy(() =>
  import("./AddGlobalBotModal").then((mod) => ({
    default: mod.AddGlobalBotModal,
  })),
);

export interface GlobalCommCol2PanelProps {
  projects: ReadonlyArray<Project>;
  onCollapse?: () => void;
  onSelectInlineItem?: () => void;
}

function GlobalMemberRowWithMenu({ item }: { item: CommBotTreeItemVM }) {
  const {
    projectId,
    node,
    member,
    isBot,
    isSupervisor,
    prefs,
    isMainChatActive,
    isBotRowHighlighted,
    isExpanded,
    selectedThreadId,
    activeWorkerId,
    timeText,
    threadSlice,
    workerSlice,
    onSelectMain,
    onSelectSession,
    onSelectWorker,
    onOpenProfile,
    onNewSession,
    onTogglePin,
    onToggleMute,
    onExpandMoreChildren,
    onExpandMoreThreads,
  } = item;

  if (!member) return null;

  const menuTrigger = useMemberContextMenu({
    member,
    prefs,
    onOpenProfile: () => onOpenProfile("profile"),
    onOpenSettings: () => onOpenProfile("profile"),
    onNewSession,
    onSendMessage: onSelectMain,
    onTogglePin,
    onToggleMute,
  });

  return (
    <div className="space-y-0.5">
      <div
        role="button"
        tabIndex={0}
        data-testid={`col2-global-comm-member-${projectId}-${member.memberId}`}
        data-is-supervisor={isSupervisor ? "true" : "false"}
        data-active={isMainChatActive ? "true" : "false"}
        aria-current={isMainChatActive ? "page" : undefined}
        {...menuTrigger.contextTriggerProps}
        onClick={onSelectMain}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelectMain();
          }
        }}
        className={`gs-comm-member-row group relative flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
          isBotRowHighlighted
            ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
            : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        }`}
      >
        <ChatMemberAvatar
          kind={member.kind}
          avatar={member.avatar}
          displayName={member.displayName}
          isBot={isBot}
          size="lg"
          hasRunningActivity={node.hasRunningActivity}
          botBadgeTestId={`global-bot-badge-${projectId}-${member.memberId}`}
          runningRingTestId={`global-bot-running-${projectId}-${member.memberId}`}
        />
        <div className="min-w-0 flex-1">
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <span
              className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                isMainChatActive ? "font-semibold" : "font-medium"
              }`}
            >
              {member.displayName}
            </span>
            <div className="relative flex h-[22px] shrink-0 items-center justify-end">
              {timeText ? (
                <span className="gs-comm-row-time shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                  {timeText}
                </span>
              ) : null}
              <div className="gs-comm-row-actions pointer-events-none absolute right-0 top-1/2 flex -translate-y-1/2 items-center gap-0.5 pl-1.5 group-hover:pointer-events-auto group-focus-within:pointer-events-auto">
                <button
                  type="button"
                  data-testid={`comm-member-more-${member.memberId}`}
                  aria-label={`${member.displayName} 更多操作`}
                  {...menuTrigger.moreButtonProps}
                  className="gs-comm-member-more gs-comm-row-action-btn inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border-0 bg-transparent hover:text-[var(--foreground)]"
                >
                  <StudioIcon name="more-horizontal" size="xs" />
                </button>
              </div>
            </div>
          </div>
          <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
            {node.latestSummary || member.title || (isBot ? "AI 伙伴" : "协作成员")}
          </div>
        </div>
      </div>

      {isExpanded && (threadSlice.visible.length > 0 || workerSlice.visible.length > 0) ? (
        <div
          data-testid={`col2-global-comm-children-${projectId}-${member.memberId}`}
          className="ml-6 space-y-0.5"
        >
          {threadSlice.visible.length > 0 ? (
            <div className="gs-comm-sublist-section">
              <div
                data-testid={`col2-global-comm-threads-label-${projectId}-${member.memberId}`}
                data-child-group="threads"
                className="gs-comm-sublist-label"
              >
                <span>会话</span>
                <span className="font-mono tabular-nums">{node.sessions.length}</span>
              </div>
              {threadSlice.visible.map((entry) => {
                const session = entry.thread;
                const isSessionActive = selectedThreadId === session.id;
                const sessionTime = formatRelativeCommTime(session.updatedAt);
                const isSessionRunning = session.activeTurnStatus === "running";
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`col2-global-comm-session-${projectId}-${session.id}`}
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
                    {isSessionRunning ? (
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
                  data-testid={`col2-global-comm-threads-more-${projectId}-${member.memberId}`}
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
                data-testid={`col2-global-comm-agents-label-${projectId}-${member.memberId}`}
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
                const isWorkerActive = activeWorkerId === worker.id;
                const workerTime = formatRelativeCommTime(worker.activityTimestamp);
                return (
                  <button
                    key={worker.id}
                    type="button"
                    data-testid={`col2-global-comm-worker-${projectId}-${worker.id}`}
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
                        aria-label={worker.isPreparing ? "准备中" : "运行中"}
                        className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                      >
                        <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                      </span>
                    ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                      <span
                        aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                        className="inline-flex shrink-0 items-center"
                      >
                        <StatusDot tone="warning" size={6} />
                      </span>
                    ) : worker.isQueued || worker.isRetrying ? (
                      <span
                        aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                        className="inline-flex shrink-0 items-center text-[var(--faint-foreground)]"
                      >
                        <StudioIcon name="clock" size="xs" strokeWidth={1.6} />
                      </span>
                    ) : workerTime ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                        {workerTime}
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {workerSlice.hasMore ? (
                <button
                  type="button"
                  data-testid={`col2-global-comm-children-more-${projectId}-${member.memberId}`}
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

      {menuTrigger.menu}
    </div>
  );
}

function GlobalMyAgentsRow({ item }: { item: CommPersonalAgentsItemVM }) {
  const {
    projectId,
    node,
    isExpanded,
    canExpand,
    activeWorkerId,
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
        role="button"
        tabIndex={0}
        data-testid={`col2-global-comm-my-agents-${projectId}`}
        data-member-id={node.memberId}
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
        className="gs-comm-member-row group relative flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
      >
        <ChatMemberAvatar
          kind="human"
          avatar={node.avatar}
          avatarId={node.avatarId ?? undefined}
          displayName={node.displayName}
          isBot={false}
          size="lg"
          hasRunningActivity={node.hasRunningActivity}
          runningRingTestId={`global-my-agents-running-${projectId}`}
        />
        <div className="min-w-0 flex-1">
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[13px] font-medium leading-[18px] text-[var(--foreground)]">
                {node.displayName}
              </span>
              {node.roleTitle ? (
                <span className="shrink-0 truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                  {node.roleTitle}
                </span>
              ) : null}
            </div>
            <div className="relative flex h-[22px] shrink-0 items-center justify-end gap-0.5">
              {timeText ? (
                <span className="gs-comm-row-time shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                  {timeText}
                </span>
              ) : null}
              {canExpand ? (
                <button
                  type="button"
                  data-testid={`col2-global-comm-my-agents-expand-${projectId}`}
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
                data-testid={`col2-global-comm-my-agents-spawn-${projectId}`}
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
          <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
            {node.latestSummary}
          </div>
        </div>
      </div>

      {isExpanded && workerSlice.visible.length > 0 ? (
        <div
          data-testid={`col2-global-comm-my-agents-children-${projectId}`}
          className="ml-6 space-y-0.5"
        >
          <div
            data-testid={`col2-global-comm-my-agents-label-${projectId}`}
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
            const isWorkerActive = activeWorkerId === worker.id;
            const workerTime = formatRelativeCommTime(worker.activityTimestamp);
            return (
              <button
                key={worker.id}
                type="button"
                data-testid={`col2-global-comm-worker-${projectId}-${worker.id}`}
                data-personal-agent="true"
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
                    aria-label={worker.isPreparing ? "准备中" : "运行中"}
                    className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                  </span>
                ) : worker.isWaitingAuth || worker.isWaitingApproval ? (
                  <span
                    aria-label={worker.isWaitingAuth ? "待恢复认证" : "待确认"}
                    className="inline-flex shrink-0 items-center"
                  >
                    <StatusDot tone="warning" size={6} />
                  </span>
                ) : worker.isQueued || worker.isRetrying ? (
                  <span
                    aria-label={worker.isRetrying ? "等待重试" : "排队中"}
                    className="inline-flex shrink-0 items-center text-[var(--faint-foreground)]"
                  >
                    <StudioIcon name="clock" size="xs" strokeWidth={1.6} />
                  </span>
                ) : workerTime ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {workerTime}
                  </span>
                ) : null}
              </button>
            );
          })}
          {workerSlice.hasMore ? (
            <button
              type="button"
              data-testid={`col2-global-comm-my-agents-more-${projectId}`}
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
 * Global ("全部项目") Comm Col 2 panel powered by unified `useCommTreeViewModel`.
 */
export function GlobalCommCol2Panel({
  projects,
  onCollapse,
  onSelectInlineItem,
}: GlobalCommCol2PanelProps) {
  const vm = useCommTreeViewModel(GLOBAL_COMM_SCOPE, {
    mode: "global",
    projects,
    onSelectInlineItem,
  });

  return (
    <ContextualMasterListShell
      testId="col2-global-comm-panel"
      title="跨项目会话"
      headerActions={[
        {
          id: "add-global-bot",
          icon: "user-plus",
          label: "添加全局机器人",
          testId: "col2-global-add-bot-btn",
          onClick: () => vm.setAddGlobalBotOpen(true),
        },
        {
          id: "create-global-group",
          icon: "message-square-plus",
          label: "新建全局群聊",
          testId: "col2-global-create-group-btn",
          onClick: () => vm.setCreateGlobalGroupOpen(true),
        },
      ]}
      onCollapse={onCollapse}
      searchPlaceholder="搜索会话、项目、成员或群聊..."
      searchValue={vm.query}
      onSearchChange={vm.setQuery}
    >
      <MasterListGroup label="全局会话" testId="col2-global-comm-group">
        <MasterListRow
          testId="col2-studio-tool-global_chat"
          active={
            vm.selection.scope.kind === "global" &&
            vm.selection.kind === "supervisor"
          }
          leading={<StudioIcon name="sparkles" size="sm" className="text-[var(--muted-foreground)]" />}
          title="全局调度"
          meta="跨项目总管对话"
          onClick={vm.openGlobalChat}
        />

        {vm.globalBotItems.map((item) => (
          <button
            key={item.member.memberId}
            type="button"
            data-testid={`col2-global-comm-global-member-${item.member.memberId}`}
            data-active={item.isActive ? "true" : "false"}
            aria-current={item.isActive ? "page" : undefined}
            onClick={item.onSelect}
            className={`flex h-[52px] w-full items-center gap-2.5 rounded-[8px] border-0 px-2 text-left transition-colors ${
              item.isActive
                ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                : "bg-transparent hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            <ChatMemberAvatar
              kind={item.member.kind}
              avatar={item.member.avatar}
              displayName={item.member.displayName}
              isBot={true}
              size="lg"
              botBadgeTestId={`global-scope-bot-badge-${item.member.memberId}`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center justify-between gap-1.5">
                <span
                  className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                    item.isActive ? "font-semibold" : "font-medium"
                  }`}
                >
                  {item.member.displayName}
                </span>
                {item.timeText ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {item.timeText}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                {item.summary}
              </div>
            </div>
            {item.hasUnread ? <StatusDot tone="accent" size={6} /> : null}
          </button>
        ))}

        {vm.globalGroupItems.map((item) => (
          <button
            key={item.group.id}
            type="button"
            data-testid={`col2-global-comm-global-group-${item.group.id}`}
            data-active={item.isActive ? "true" : "false"}
            aria-current={item.isActive ? "page" : undefined}
            onClick={item.onSelect}
            className={`flex h-[36px] w-full items-center gap-2 rounded-[8px] border-0 px-2 text-left transition-colors ${
              item.isActive
                ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                : "bg-transparent hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            <span
              aria-hidden="true"
              data-avatar-shape="circle"
              className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[12px] font-semibold text-[var(--muted-foreground)]"
            >
              #
            </span>
            <span
              className={`min-w-0 flex-1 truncate text-[12px] leading-[17px] text-[var(--foreground)] ${
                item.isActive ? "font-semibold" : "font-medium"
              }`}
            >
              {item.group.title || "全局群聊"}
            </span>
            {item.timeText ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {item.timeText}
              </span>
            ) : null}
            {item.hasUnread ? <StatusDot tone="accent" size={6} /> : null}
          </button>
        ))}
      </MasterListGroup>

      <MasterListGroup
        label="项目会话"
        count={vm.projectGroups.length}
        testId="col2-global-comm-projects"
      >
        {vm.projectGroups.length === 0 ? (
          <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
            {vm.query.trim() ? "暂无匹配的项目或成员" : "暂无项目"}
          </div>
        ) : (
          vm.projectGroups.map((entry) => {
            const {
              project: proj,
              slice,
              isExpanded,
              isProjectSupervisorActive,
              isRunning,
              engineLabel,
              memberItems,
              myAgentsItem,
              groups,
              onSelectProjectSupervisor,
              onToggleProjectExpand,
              onOpenGroup,
            } = entry;

            return (
              <div key={proj.id} className="space-y-0.5">
                <div
                  role="button"
                  tabIndex={0}
                  data-testid={`col2-global-comm-project-${proj.id}`}
                  data-active={isProjectSupervisorActive ? "true" : "false"}
                  aria-current={isProjectSupervisorActive ? "page" : undefined}
                  onClick={onSelectProjectSupervisor}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      onSelectProjectSupervisor();
                    }
                  }}
                  className={`group relative flex h-[44px] w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
                    isProjectSupervisorActive
                      ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                      : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    data-avatar-shape="circle"
                    className={`gs-v2-proj-badge !h-[24px] !w-[24px] shrink-0 !rounded-full !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                  >
                    {getProjectInitial(proj)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                          isProjectSupervisorActive ? "font-semibold" : "font-medium"
                        }`}
                      >
                        {proj.name}
                      </span>
                      {isRunning ? <StatusDot tone="success" size={6} pulse /> : null}
                    </div>
                    <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                      {engineLabel} · 主管直聊
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`col2-global-comm-project-expand-${proj.id}`}
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? `收起 ${proj.name} 成员` : `展开 ${proj.name} 成员`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onToggleProjectExpand();
                    }}
                    className={`inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--muted-foreground)] transition-opacity hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] ${
                      isExpanded
                        ? "opacity-100"
                        : "opacity-60 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 lg:focus-visible:opacity-100"
                    }`}
                  >
                    <StudioIcon
                      name={isExpanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                      aria-hidden
                    />
                  </button>
                </div>

                {isExpanded ? (
                  <div
                    data-testid={`col2-global-comm-project-children-${proj.id}`}
                    className="ml-3 space-y-0.5 pt-0.5 pb-1"
                  >
                    {slice?.loadingMembersThreads && !slice.loadedMembersThreads ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[var(--faint-foreground)]">
                        正在加载成员…
                      </div>
                    ) : memberItems.length === 0 && !myAgentsItem && groups.length === 0 ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[var(--faint-foreground)]">
                        暂无可直聊成员
                      </div>
                    ) : null}

                    {memberItems.map((item) => (
                      <GlobalMemberRowWithMenu
                        key={item.member?.memberId ?? item.node.botKey}
                        item={item}
                      />
                    ))}

                    {myAgentsItem ? <GlobalMyAgentsRow item={myAgentsItem} /> : null}

                    {groups.length > 0
                      ? groups.map((group) => {
                          const isActive =
                            vm.selection.kind === "group" &&
                            vm.selection.scope.kind === "project" &&
                            vm.selection.scope.projectId === proj.id &&
                            vm.selection.threadId === group.id;
                          return (
                            <button
                              key={group.id}
                              type="button"
                              data-testid={`col2-global-comm-group-${proj.id}-${group.id}`}
                              data-active={isActive ? "true" : "false"}
                              aria-current={isActive ? "page" : undefined}
                              onClick={() => onOpenGroup(group.id)}
                              className={`flex h-[36px] w-full items-center gap-2 rounded-[8px] border-0 px-2 text-left transition-colors ${
                                isActive
                                  ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                                  : "bg-transparent hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                data-avatar-shape="circle"
                                className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[12px] font-semibold text-[var(--muted-foreground)]"
                              >
                                #
                              </span>
                              <span
                                className={`min-w-0 flex-1 truncate text-[12px] leading-[17px] text-[var(--foreground)] ${
                                  isActive ? "font-semibold" : "font-medium"
                                }`}
                              >
                                {group.title || "项目群聊"}
                              </span>
                            </button>
                          );
                        })
                      : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </MasterListGroup>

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

      {vm.createGlobalGroupOpen ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={vm.createGlobalGroupOpen}
            projectId={STUDIO_GLOBAL_SCOPE_ID}
            members={vm.globalMembers}
            onClose={() => vm.setCreateGlobalGroupOpen(false)}
            onCreated={vm.handleGlobalGroupCreated}
          />
        </Suspense>
      ) : null}

      {vm.addGlobalBotOpen ? (
        <Suspense fallback={null}>
          <LazyAddGlobalBotModal
            open={vm.addGlobalBotOpen}
            onClose={() => vm.setAddGlobalBotOpen(false)}
            onCreated={vm.handleGlobalBotCreated}
          />
        </Suspense>
      ) : null}
    </ContextualMasterListShell>
  );
}
