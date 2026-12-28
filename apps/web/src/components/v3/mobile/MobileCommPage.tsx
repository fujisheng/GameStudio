import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { type ProjectOrgMember } from "@gamestudio/protocol";
import { type OrgThreadV3 } from "../../../lib/api-v3/threads";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { useOptionalStudio } from "../../../lib/store";
import { formatRelativeCommTime } from "../../../lib/v3/chat-bot-tree";
import {
  useCommTreeViewModel,
  type CommBotTreeItemVM,
} from "../../../lib/v3/use-comm-tree-view-model";
import { AddMemberModal } from "../../team/AddMemberModal";
import { StudioIcon } from "../../icons";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StatusDot } from "../../ui/StatusDot";
import { ChatMemberAvatar } from "../comm/ChatMemberAvatar";
import { useMemberContextMenu } from "../comm/MemberContextMenu";
import { MemberSessionList } from "../comm/MemberSessionList";

const LazySupervisorReportView = lazy(() =>
  import("../comm/SupervisorReportView").then((m) => ({ default: m.SupervisorReportView })),
);
const LazyGroupChatView = lazy(() =>
  import("../comm/GroupChatView").then((m) => ({ default: m.GroupChatView })),
);
const LazyMemberChatView = lazy(() =>
  import("../comm/MemberChatView").then((m) => ({ default: m.MemberChatView })),
);

export type MobileCommSubTab = "supervisor" | "groups" | "members";

export interface MobileCommPageProps {
  projectId: string;
  members: ReadonlyArray<ProjectOrgMember>;
  directorMember: ProjectOrgMember | null;
  threads: ReadonlyArray<OrgThreadV3>;
  onThreadsChange: (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => void;
  onReload?: () => void;
  onOpenCreateGroup: () => void;
  supervisorChatSlot?: ReactNode;
  onDetailChange?: (inDetail: boolean) => void;
}

interface MobileBotRowShellProps {
  item: CommBotTreeItemVM;
  focusedWorkerJobId: string | null;
  contextTriggerProps?: Record<string, unknown>;
  moreButtonProps?: Record<string, unknown>;
  menuNode?: ReactNode;
}

function MobileBotRowShell({
  item,
  focusedWorkerJobId,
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
    childSlice,
    onSelectMain,
    onSelectSession,
    onSelectWorker,
    onToggleExpand,
    onExpandMoreChildren,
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

        <div className="flex shrink-0 items-center gap-1">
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
              className="inline-flex h-[32px] w-[28px] shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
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
              className="inline-flex h-[36px] w-[32px] shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon
                name={isExpanded ? "chevron-down" : "chevron-right"}
                size="sm"
                aria-hidden
              />
            </button>
          ) : (
            <span aria-hidden="true" className="inline-block h-[36px] w-[32px] shrink-0" />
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
          <button
            type="button"
            data-testid={`mobile-comm-bot-main-${node.botKey}`}
            data-active={isMainChatActive && !selectedThreadId ? "true" : "false"}
            onClick={onSelectMain}
            className={`flex h-[36px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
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

          {childSlice.visible.map((entry) => {
            if (entry.kind === "thread") {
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
                  className={`flex h-[36px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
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
            }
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
                onClick={() => onSelectWorker(worker.id)}
                className={`flex h-[36px] w-full items-center gap-2 rounded-[8px] border-0 px-2.5 text-left transition-colors ${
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

          {childSlice.hasMore ? (
            <button
              type="button"
              data-testid={`mobile-comm-children-more-${node.botKey}`}
              data-hidden-count={childSlice.hiddenCount}
              onClick={onExpandMoreChildren}
              className="flex h-[32px] w-full items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-2.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>查看更多 ({childSlice.hiddenCount})</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {menuNode}
    </div>
  );
}

function MobileBotTreeNodeWithMenu({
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
    <MobileBotRowShell
      item={item}
      focusedWorkerJobId={focusedWorkerJobId}
      contextTriggerProps={menuTrigger.contextTriggerProps as unknown as Record<string, unknown>}
      moreButtonProps={menuTrigger.moreButtonProps as unknown as Record<string, unknown>}
      menuNode={menuTrigger.menu}
    />
  );
}

/**
 * Orca-style mobile communication list powered by unified `useCommTreeViewModel`.
 */
export function MobileCommPage({
  projectId,
  members,
  directorMember,
  threads,
  onThreadsChange,
  onReload,
  onOpenCreateGroup,
  supervisorChatSlot,
  onDetailChange,
}: MobileCommPageProps) {
  const studio = useOptionalStudio();
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [inDetail, setInDetail] = useState(false);
  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  const scope = useMemo(() => ({ kind: "project" as const, projectId }), [projectId]);
  const vm = useCommTreeViewModel(scope, {
    mode: "mobile",
    externalMembers: members,
    externalThreads: threads,
    externalDirectorMember: directorMember,
    includeMembersThreadsFetch: false,
    includeJobsFetch: true,
    onOpenCreateGroup,
    onThreadsMutated: onThreadsChange,
    onReload,
    onSelectionNavigate: () => setInDetail(true),
  });

  const { projectSelection } = vm;
  const commSelectionKey =
    projectSelection.kind === "group"
      ? `group:${projectSelection.threadId ?? ""}`
      : projectSelection.kind === "member"
        ? `member:${projectSelection.memberId ?? ""}:${projectSelection.threadId ?? ""}`
        : "supervisor";
  const lastExternalSelectionKeyRef = useRef<string>(commSelectionKey);

  useEffect(() => {
    const selectionChanged = lastExternalSelectionKeyRef.current !== commSelectionKey;
    lastExternalSelectionKeyRef.current = commSelectionKey;
    if (!selectionChanged) return;

    if (
      projectSelection.kind === "group" &&
      projectSelection.threadId &&
      projectSelection.threadId !== "__empty__"
    ) {
      const exists = threads.some(
        (t) =>
          t.id === projectSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (exists) {
        setInDetail(true);
      }
    } else if (projectSelection.kind === "member" && projectSelection.memberId) {
      const exists = members.some(
        (m) => m.memberId === projectSelection.memberId && m.enabled,
      );
      if (exists) {
        setInDetail(true);
      }
    }
  }, [commSelectionKey, members, projectSelection, threads]);

  useBackOverlay(inDetail, () => setInDetail(false), "mobile-comm-detail");

  const activeGroup =
    projectSelection.kind === "group"
      ? threads.find(
          (t) =>
            t.id === projectSelection.threadId &&
            t.kind === "channel" &&
            t.archivedAt == null,
        ) ?? null
      : null;

  const activeMember =
    projectSelection.kind === "member"
      ? vm.enabledMembers.find((m) => m.memberId === projectSelection.memberId) ?? null
      : null;

  const isShowingDetail = Boolean(
    inDetail && (activeGroup || activeMember || projectSelection.kind === "supervisor"),
  );

  useEffect(() => {
    onDetailChange?.(isShowingDetail);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("gs:mobile-comm-detail-change", {
          detail: { inDetail: isShowingDetail },
        }),
      );
    }
  }, [isShowingDetail, onDetailChange]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("gs:mobile-comm-detail-change", {
            detail: { inDetail: false },
          }),
        );
      }
    };
  }, []);

  if (inDetail && activeGroup) {
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyGroupChatView
              projectId={projectId}
              thread={activeGroup}
              members={vm.enabledMembers}
              onBack={() => setInDetail(false)}
              backLabel="返回群聊"
              onThreadUpdated={(updated) =>
                onThreadsChange((prev) =>
                  prev.map((t) => (t.id === updated.id ? updated : t)),
                )
              }
              onThreadArchived={(archivedId) => {
                onThreadsChange((prev) => prev.filter((t) => t.id !== archivedId));
                vm.openSupervisor(projectId);
                setInDetail(false);
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (inDetail && activeMember) {
    const memberSessions = vm.sidebarModel.threadsByMemberId[activeMember.memberId] ?? [];
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyMemberChatView
              scope={scope}
              projectId={projectId}
              member={activeMember}
              sessions={memberSessions}
              activeThreadId={
                projectSelection.kind === "member" ? projectSelection.threadId : undefined
              }
              onBack={() => setInDetail(false)}
              backLabel="返回成员"
              onSelectSession={(threadId) =>
                vm.openMember(activeMember.memberId, threadId, projectId)
              }
              onSessionCreated={(created) =>
                onThreadsChange((prev) => [
                  created,
                  ...prev.filter((t) => t.id !== created.id),
                ])
              }
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (inDetail && projectSelection.kind === "supervisor") {
    return (
      <div
        data-testid="mobile-comm-page"
        data-comm-scope={scope.kind}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazySupervisorReportView
              scope={scope}
              projectId={projectId}
              directorMember={vm.effectiveDirector}
              chatSlot={supervisorChatSlot}
              onBack={() => setInDetail(false)}
              backLabel="返回会话"
            />
          </Suspense>
        </div>
      </div>
    );
  }

  const addMenuItems: MenuItem[] = [
    {
      id: "add-member",
      label: "添加成员",
      icon: "user-plus",
      testId: "mobile-comm-add-member-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.setAddMemberOpen(true);
      },
    },
    {
      id: "create-group",
      label: "新建群聊",
      icon: "message-square-plus",
      testId: "mobile-comm-create-group-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        vm.handleCreateGroupClick();
      },
    },
  ];

  return (
    <div
      data-testid="mobile-comm-page"
      data-comm-scope={scope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {/* Compact 40px control band: recessed search + single [+] create menu */}
      <div
        data-testid="mobile-comm-control-bar"
        className="gs-mob-control-bar shrink-0 gap-2"
      >
        <div className="gs-v5-master-search relative flex h-[30px] min-w-0 flex-1 items-center rounded-[8px] px-2.5">
          <StudioIcon
            name="search"
            size="xs"
            className="mr-1.5 shrink-0 text-[var(--muted-foreground)]"
          />
          <input
            type="text"
            data-testid="mobile-comm-search-input"
            aria-label="搜索机器人、群聊或 Worker"
            placeholder="搜索机器人、群聊或 Worker…"
            value={vm.query}
            onChange={(ev) => vm.setQuery(ev.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent text-[13px] leading-[18px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
          {vm.query ? (
            <button
              type="button"
              data-testid="mobile-comm-search-clear"
              aria-label="清空搜索"
              onClick={() => vm.setQuery("")}
              className="ml-1 inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[4px] border-0 bg-transparent text-[var(--faint-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
        <button
          ref={addMenuTriggerRef}
          type="button"
          data-testid="mobile-comm-add-menu-trigger"
          aria-label="新建"
          aria-expanded={addMenuOpen}
          title="新建"
          onClick={() => setAddMenuOpen((v) => !v)}
          className="gs-mob-icon-btn shrink-0"
        >
          <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
        </button>
        <Menu
          open={addMenuOpen}
          items={addMenuItems}
          anchorRef={addMenuTriggerRef}
          ignoreOutsideRefs={[addMenuTriggerRef]}
          align="end"
          ariaLabel="新建会话或成员"
          testId="mobile-comm-add-menu"
          onClose={() => setAddMenuOpen(false)}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 py-2">
        {vm.sidebarModel.showGroupsSection ? (
          <section
            data-testid="mobile-comm-group-channels"
            className={`space-y-0.5 ${
              vm.sidebarModel.showBotsSection || vm.sidebarModel.showHumansSection
                ? "mb-0.5 pb-1.5 gs-hairline-b"
                : ""
            }`}
          >
            {vm.groupItems.map(({ group, timeText, hasUnread, onSelect }) => (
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
                  <div className="truncate text-[14px] font-semibold leading-[20px] text-[var(--foreground)]">
                    {group.title || "未命名群聊"}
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
            ))}
          </section>
        ) : null}

        {vm.sidebarModel.showBotsSection ? (
          <section data-testid="mobile-comm-group-bots" className="space-y-0.5">
            {vm.botItems.map((item) =>
              item.member ? (
                <MobileBotTreeNodeWithMenu
                  key={`${projectId}:${item.node.botKey}`}
                  item={item}
                  member={item.member}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                />
              ) : (
                <MobileBotRowShell
                  key={`${projectId}:${item.node.botKey}`}
                  item={item}
                  focusedWorkerJobId={vm.focusedWorkerJobId}
                />
              ),
            )}
          </section>
        ) : null}

        {vm.sidebarModel.showHumansSection ? (
          <section data-testid="mobile-comm-group-humans" className="space-y-0.5">
            <MemberSessionList
              members={vm.sidebarModel.humanMembers}
              threadsByMemberId={vm.sidebarModel.threadsByMemberId}
              selectedMemberId={
                projectSelection.kind === "member" ? projectSelection.memberId : null
              }
              selectedThreadId={
                projectSelection.kind === "member" ? projectSelection.threadId : undefined
              }
              memberPrefs={vm.effectiveHumanPrefs}
              unreadDisplay="dot"
              layoutVariant="mobile"
              onSelectMember={(memberId, threadId) =>
                vm.openMember(memberId, threadId, projectId)
              }
              onNewSession={(member) => void vm.handleCreateMemberSession(member, projectId)}
              onToggleExpand={(memberId, nextExpanded) =>
                vm.updateCommMemberPref(memberId, { expanded: nextExpanded }, projectId)
              }
              onOpenProfile={(member, tab) => vm.handleOpenMemberProfile(member, tab, projectId)}
              onTogglePin={(memberId, nextPinned) =>
                vm.updateCommMemberPref(memberId, { pinned: nextPinned }, projectId)
              }
              onToggleMute={(memberId, nextMuted) =>
                vm.updateCommMemberPref(memberId, { muted: nextMuted }, projectId)
              }
              onRemoveMember={(member) => vm.setRemoveTarget(member)}
            />
          </section>
        ) : null}

        {vm.noSearchMatches ? (
          <div
            data-testid="mobile-comm-search-empty"
            className="px-3 py-4 text-[12px] text-[var(--muted-foreground)]"
          >
            未找到匹配的会话
          </div>
        ) : null}
      </div>

      {vm.addMemberOpen ? (
        <AddMemberModal
          open={vm.addMemberOpen}
          projectId={projectId}
          projectName={studio?.projects.find((p) => p.id === projectId)?.name}
          existingMembers={vm.enabledMembers}
          onClose={() => vm.setAddMemberOpen(false)}
          onAdded={vm.handleMemberAdded}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(vm.removeTarget)}
        title={`确认移除「${vm.removeTarget?.displayName ?? ""}」？`}
        description="移除后将停止其在本项目中的协作，历史记录会保留。"
        confirmLabel="确认移除"
        tone="danger"
        testId="comm-remove-member-confirm"
        onCancel={() => vm.setRemoveTarget(null)}
        onConfirm={async () => {
          const wasActive =
            vm.projectSelection.kind === "member" &&
            vm.projectSelection.memberId === vm.removeTarget?.memberId;
          await vm.confirmRemoveMember();
          if (wasActive) {
            setInDetail(false);
          }
        }}
      />
    </div>
  );
}
