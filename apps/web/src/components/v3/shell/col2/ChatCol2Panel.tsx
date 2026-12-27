import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  isBotMemberKind,
  type AvatarToneId,
  type ProjectOrgMember,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../../lib/api";
import {
  createMemberSession,
  listThreads,
  notifyCommThreadsChanged,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import {
  buildChatSidebarModel,
  formatRelativeCommTime,
  resolveBotNodeExpanded,
  type ChatBotTreeNode,
  type ChatFilterMode,
  type ChatSortMode,
} from "../../../../lib/v3/chat-bot-tree";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import type { CommMemberPrefs } from "../../../../lib/v3/workspace-state";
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

const LazyAvatarPickerModal = lazy(() =>
  import("../../avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);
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

interface BotRowShellProps {
  node: ChatBotTreeNode;
  isExpanded: boolean;
  canExpand: boolean;
  isMainChatActive: boolean;
  isBotRowHighlighted: boolean;
  selectedThreadId?: string;
  focusedWorkerJobId: string | null;
  projectNeedsYouCount: number;
  contextTriggerProps?: Record<string, unknown>;
  moreButtonProps?: Record<string, unknown>;
  menuNode?: ReactNode;
  onSelectBotMain: () => void;
  onSelectSession: (threadId: string) => void;
  onSelectWorker: (workerId: string) => void;
  onToggleExpand: () => void;
}

function BotRowShell({
  node,
  isExpanded,
  canExpand,
  isMainChatActive,
  isBotRowHighlighted,
  selectedThreadId,
  focusedWorkerJobId,
  projectNeedsYouCount,
  contextTriggerProps,
  moreButtonProps,
  menuNode,
  onSelectBotMain,
  onSelectSession,
  onSelectWorker,
  onToggleExpand,
}: BotRowShellProps) {
  const timeText = formatRelativeCommTime(node.latestActivityAt);
  const showPendingDot = node.isSupervisor && projectNeedsYouCount > 0;
  const showUnreadDot = !node.muted && node.unreadCount > 0;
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
        onClick={onSelectBotMain}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelectBotMain();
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
            onClick={onSelectBotMain}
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

          {node.sessions.map((session) => {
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

          {node.workers.map((worker) => {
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
                    aria-label="运行中"
                    className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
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
        </div>
      ) : null}

      {menuNode}
    </div>
  );
}

interface BotTreeNodeWithMenuProps extends Omit<BotRowShellProps, "contextTriggerProps" | "moreButtonProps" | "menuNode"> {
  member: ProjectOrgMember;
  prefs: CommMemberPrefs;
  onOpenProfile: (member: ProjectOrgMember, tab: "profile" | "memory" | "config") => void;
  onOpenAvatarPicker: (member: ProjectOrgMember) => void;
  onNewSession: (member: ProjectOrgMember) => void;
  onTogglePin: (memberId: string, nextPinned: boolean) => void;
  onToggleMute: (memberId: string, nextMuted: boolean) => void;
  onRemoveMember?: (member: ProjectOrgMember) => void;
}

function BotTreeNodeWithMenu({
  member,
  prefs,
  onOpenProfile,
  onOpenAvatarPicker,
  onNewSession,
  onTogglePin,
  onToggleMute,
  onRemoveMember,
  ...rest
}: BotTreeNodeWithMenuProps) {
  const menuTrigger = useMemberContextMenu({
    member,
    prefs,
    onOpenProfile: (tab) => onOpenProfile(member, tab),
    onOpenAvatarPicker: () => onOpenAvatarPicker(member),
    onNewSession: () => onNewSession(member),
    onSendMessage: rest.onSelectBotMain,
    onTogglePin: () => onTogglePin(member.memberId, !prefs.pinned),
    onToggleMute: () => onToggleMute(member.memberId, !prefs.muted),
    onRemove:
      member.orgRole !== "director" && onRemoveMember
        ? () => onRemoveMember(member)
        : undefined,
  });

  return (
    <BotRowShell
      {...rest}
      contextTriggerProps={menuTrigger.contextTriggerProps as unknown as Record<string, unknown>}
      moreButtonProps={menuTrigger.moreButtonProps as unknown as Record<string, unknown>}
      menuNode={menuTrigger.menu}
    />
  );
}

/**
 * Orca-style Chat Col 2 panel:
 * - No empty Groups heading (renders `群聊` only when groups.length > 0).
 * - Unified `机器人` tree nesting `主聊天`, extra DM/item sessions, and child Worker sessions under their parent bot.
 * - Orphaned / unattributed Workers always fall back under the Supervisor Bot (zero lost workers).
 * - Human collaborators section renders only when present.
 */
export function ChatCol2Panel({
  projectId,
  onCollapse,
  onOpenCreateGroup,
}: ChatCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ChatFilterMode>("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [sortMode, setSortMode] = useState<ChatSortMode>("recent");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [threads, setThreads] = useState<OrgThreadV3[]>([]);
  const [dispatchJobs, setDispatchJobs] = useState<WorkerJob[]>([]);
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [localCreateGroupOpen, setLocalCreateGroupOpen] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<ProjectOrgMember | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  const membersVersion = projectId
    ? studio?.orgMembersVersionByProject?.[projectId] ?? 0
    : 0;
  const messagesVersion = projectId
    ? studio?.orgMessagesVersionByProject?.[projectId] ?? 0
    : 0;
  const dispatchVersion = projectId
    ? studio?.dispatchVersionByProject?.[projectId] ?? 0
    : 0;

  const loadData = useCallback(async () => {
    if (!projectId) {
      setMembers([]);
      setThreads([]);
      return;
    }
    const [memRes, threadList] = await Promise.all([
      typeof api.listProjectOrgMembers === "function"
        ? api.listProjectOrgMembers(projectId).catch(() => ({ members: [] as ProjectOrgMember[] }))
        : Promise.resolve({ members: [] as ProjectOrgMember[] }),
      listThreads(projectId).catch(() => [] as OrgThreadV3[]),
    ]);
    setMembers(memRes.members ?? []);
    setThreads(threadList);
  }, [projectId]);

  const loadJobs = useCallback(async () => {
    if (!projectId || typeof api.getProjectDispatch !== "function") {
      setDispatchJobs([]);
      return;
    }
    try {
      const res = await api.getProjectDispatch(projectId, { messageLimit: 1 });
      setDispatchJobs(Array.isArray(res?.jobs) ? res.jobs : []);
    } catch {
      setDispatchJobs([]);
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData, membersVersion, messagesVersion]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs, dispatchVersion]);

  useEffect(() => {
    if (!projectId) return;
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) void loadData();
    });
  }, [loadData, projectId]);

  const commMemberPrefs = v3?.commMemberPrefs ?? localPrefs;
  const updateCommMemberPref = useCallback(
    (memberId: string, patch: Partial<CommMemberPrefs>) => {
      if (v3) {
        v3.updateCommMemberPref(memberId, patch);
      } else {
        setLocalPrefs((prev) => ({
          ...prev,
          [memberId]: { ...(prev[memberId] ?? {}), ...patch },
        }));
      }
    },
    [v3],
  );

  const enabledMembers = useMemo(
    () => members.filter((m) => m.enabled),
    [members],
  );

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};
  const dagTasks = projectId ? studio?.dagByProject?.[projectId]?.tasks ?? [] : [];

  const sidebarModel = useMemo(
    () =>
      buildChatSidebarModel({
        members,
        threads,
        jobs: dispatchJobs,
        dagTasks,
        liveActivityByJobId: liveActivityMap,
        query,
        filter,
        activeOnly,
        sortMode,
        memberPrefs: commMemberPrefs,
        currentMemberId,
        currentUserId,
      }),
    [
      activeOnly,
      commMemberPrefs,
      currentMemberId,
      currentUserId,
      dagTasks,
      dispatchJobs,
      filter,
      liveActivityMap,
      members,
      query,
      sortMode,
      threads,
    ],
  );

  useEffect(() => {
    if (filter === "groups" && sidebarModel.totalGroupCount === 0) {
      setFilter("all");
    }
  }, [filter, sidebarModel.totalGroupCount]);

  const projectNeedsYouCount = useMemo(() => {
    if (!projectId) return 0;
    return (v3?.needsYouItems ?? []).filter((item) => item.projectId === projectId).length;
  }, [projectId, v3?.needsYouItems]);

  const focusedWorkerJobId = studio?.focusedWorkerSessionJobId ?? null;
  const commSelection = v3?.commSelection ?? { kind: "supervisor" as const };
  const inComm =
    studio?.activeTab === "chat" &&
    (studio?.projectViewMode === "comm" || studio?.projectViewMode === "chat") &&
    !focusedWorkerJobId;

  const openSupervisor = () => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "supervisor" },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const openGroup = (threadId: string) => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "group", threadId },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const openMember = (memberId: string, threadId?: string) => {
    if (!projectId) return;
    if (v3) {
      v3.enterProjectComm(projectId, {
        navigationMode: "peer",
        selection: { kind: "member", memberId, threadId },
      });
    } else {
      studio?.openProjectView(projectId, "comm", { navigationMode: "peer" });
    }
  };

  const handleCreateMemberSession = async (member: ProjectOrgMember) => {
    if (!projectId) return;
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        currentMemberId,
      );
      setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      updateCommMemberPref(member.memberId, { expanded: true });
      openMember(member.memberId, created.id);
      notifyCommThreadsChanged(projectId);
    } catch {
      openMember(member.memberId);
    }
  };

  const handleOpenMemberProfile = (
    member: ProjectOrgMember,
    initialTab: "profile" | "memory" | "config",
  ) => {
    if (!projectId) return;
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${member.displayName} · 档案与设置`,
      payload: { projectId, memberId: member.memberId, initialTab },
    });
  };

  const handleApplyAvatar = async (next: {
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  }) => {
    if (!projectId || !avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    const isBot = isBotMemberKind(avatarTarget.kind);
    try {
      await api.updateProjectOrgMember(projectId, avatarTarget.memberId, {
        avatar: {
          ...(avatarTarget.avatar ?? {}),
          presetId: next.presetId,
          avatarId: next.presetId,
          tone: next.tone,
          icon: isBot ? "bot" : "user",
        },
      });
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "更新头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    if (!projectId || !avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.uploadMemberAvatar(projectId, avatarTarget.memberId, file);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "上传头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    if (!projectId || !avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.resetMemberAvatar(projectId, avatarTarget.memberId);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleOpenWorker = (workerId: string) => {
    if (!projectId) return;
    studio?.openWorkerLiveSession?.(workerId, {
      projectId,
      returnView: "comm",
      replace: Boolean(focusedWorkerJobId),
      target: "center",
    });
  };

  const handleCreateGroupClick = () => {
    if (onOpenCreateGroup) {
      onOpenCreateGroup();
    } else {
      setLocalCreateGroupOpen(true);
    }
  };

  const filterLabel =
    filter === "all"
      ? "全部会话"
      : filter === "groups"
        ? "群聊"
        : filter === "bots"
          ? "机器人与成员"
          : "含子 Worker";

  const filterMenuItems: MenuItem[] = [
    {
      id: "all",
      label: "全部会话",
      checked: filter === "all",
      testId: "col2-chat-filter-all",
      onSelect: () => {
        setFilter("all");
        setFilterMenuOpen(false);
      },
    },
    ...(sidebarModel.totalGroupCount > 0
      ? [
          {
            id: "groups",
            label: "群聊",
            checked: filter === "groups",
            testId: "col2-chat-filter-groups",
            onSelect: () => {
              setFilter("groups");
              setFilterMenuOpen(false);
            },
          },
        ]
      : []),
    {
      id: "bots",
      label: "机器人与成员",
      checked: filter === "bots",
      testId: "col2-chat-filter-members",
      onSelect: () => {
        setFilter("bots");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "workers",
      label: "含子 Worker",
      checked: filter === "workers",
      testId: "col2-chat-filter-workers",
      onSelect: () => {
        setFilter("workers");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "active-only",
      label: "仅看未读 / 运行中",
      checked: activeOnly,
      dividerBefore: true,
      testId: "col2-chat-filter-active-only",
      onSelect: () => {
        setActiveOnly((prev) => !prev);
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
        setAddMemberOpen(true);
      },
    },
    {
      id: "create-group",
      label: "新建群聊",
      icon: "message-square-plus",
      testId: "v1-sessions-create-group",
      onSelect: () => {
        setAddMenuOpen(false);
        handleCreateGroupClick();
      },
    },
  ];

  const effectiveHumanPrefs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commMemberPrefs;
    const expanded: Record<string, CommMemberPrefs> = { ...commMemberPrefs };
    for (const member of sidebarModel.humanMembers) {
      const hasSessionMatch = (sidebarModel.threadsByMemberId[member.memberId] ?? []).some((s) =>
        `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
      );
      if (hasSessionMatch) {
        expanded[member.memberId] = { ...(expanded[member.memberId] ?? {}), expanded: true };
      }
    }
    return expanded;
  }, [commMemberPrefs, query, sidebarModel.humanMembers, sidebarModel.threadsByMemberId]);

  const noSearchMatches =
    Boolean(query.trim() || activeOnly) &&
    !sidebarModel.showGroupsSection &&
    !sidebarModel.showBotsSection &&
    !sidebarModel.showHumansSection;

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ContextualMasterListShell
        testId="col2-chat-panel"
        title="会话"
        onCollapse={onCollapse}
        searchPlaceholder="搜索机器人、群聊或 Worker…"
        searchValue={query}
        onSearchChange={setQuery}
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
              label={filterLabel}
              active={filter !== "all" || activeOnly}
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
            onClick={() => setSortMode((prev) => (prev === "recent" ? "name" : "recent"))}
            className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <span>{sortMode === "recent" ? "最近活跃" : "名称排序"}</span>
            <StudioIcon name="arrow-down" size="xs" />
          </button>
        }
      >
        {sidebarModel.showGroupsSection ? (
          <section
            data-testid="col2-chat-group-channels"
            className={`flex flex-col gap-0.5 ${
              sidebarModel.showBotsSection || sidebarModel.showHumansSection
                ? "mb-1 pb-1.5 gs-hairline-b"
                : ""
            }`}
          >
            {sidebarModel.groups.map((group) => {
              const isGroupActive =
                inComm &&
                commSelection.kind === "group" &&
                commSelection.threadId === group.id;
              const groupTime = formatRelativeCommTime(group.updatedAt);
              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`v1-nav-group-${group.id}`}
                  data-active={isGroupActive ? "true" : "false"}
                  aria-current={isGroupActive ? "page" : undefined}
                  onClick={() => openGroup(group.id)}
                  className={`flex h-[56px] w-full items-center gap-2.5 rounded-[8px] border-0 px-2 text-left transition-colors ${
                    isGroupActive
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
                          isGroupActive ? "font-semibold" : "font-medium"
                        }`}
                      >
                        {group.title || "未命名群聊"}
                      </span>
                      {groupTime ? (
                        <span className="shrink-0 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground)]">
                          {groupTime}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-[12px] leading-[16px] text-[var(--muted-foreground)]">
                        {group.lastMessagePreview?.trim() || "暂无消息"}
                      </span>
                      {(group.unreadCount ?? 0) > 0 ? (
                        <StatusDot
                          tone="accent"
                          size={6}
                          testId={`col2-chat-group-unread-dot-${group.id}`}
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </section>
        ) : null}

        {sidebarModel.showBotsSection ? (
          <section data-testid="col2-chat-group-bots" className="flex flex-col gap-0.5">
            {sidebarModel.botNodes.map((node) => {
              const isMainChatActive = node.isSupervisor
                ? inComm && commSelection.kind === "supervisor"
                : inComm &&
                  commSelection.kind === "member" &&
                  commSelection.memberId === node.botKey;
              const matchedSelectedThreadId =
                !node.isSupervisor &&
                isMainChatActive &&
                commSelection.kind === "member" &&
                commSelection.threadId &&
                node.sessions.some((s) => s.id === commSelection.threadId)
                  ? commSelection.threadId
                  : undefined;
              const hasActiveChildWorker =
                Boolean(focusedWorkerJobId) &&
                node.workers.some((w) => w.id === focusedWorkerJobId);
              const prefs = commMemberPrefs[node.botKey] ?? {};
              const isExpanded = resolveBotNodeExpanded({
                explicitExpanded: prefs.expanded,
                isActiveBot: isMainChatActive || hasActiveChildWorker,
                hasRunningWorker: node.runningWorkerCount > 0,
                forceExpandForSearch: node.forceExpandForSearch,
                filterWorkersOnly: filter === "workers",
                hasExpandableChildren: node.hasExpandableChildren,
              });
              const canExpand = node.hasExpandableChildren || isExpanded;
              const isBotRowHighlighted = isMainChatActive && !isExpanded;
              const handleSelectMain = () => {
                if (node.isSupervisor) {
                  openSupervisor();
                } else {
                  openMember(node.botKey);
                }
              };
              const handleSelectSession = (threadId: string) => {
                openMember(node.botKey, threadId);
              };
              const handleToggle = () => {
                updateCommMemberPref(node.botKey, { expanded: !isExpanded });
              };

              if (node.member) {
                return (
                  <BotTreeNodeWithMenu
                    key={node.botKey}
                    node={node}
                    member={node.member}
                    prefs={prefs}
                    isExpanded={isExpanded}
                    canExpand={canExpand}
                    isMainChatActive={isMainChatActive}
                    isBotRowHighlighted={isBotRowHighlighted}
                    selectedThreadId={matchedSelectedThreadId}
                    focusedWorkerJobId={focusedWorkerJobId}
                    projectNeedsYouCount={projectNeedsYouCount}
                    onSelectBotMain={handleSelectMain}
                    onSelectSession={handleSelectSession}
                    onSelectWorker={handleOpenWorker}
                    onToggleExpand={handleToggle}
                    onOpenProfile={handleOpenMemberProfile}
                    onOpenAvatarPicker={(member) => {
                      setAvatarError(null);
                      setAvatarTarget(member);
                    }}
                    onNewSession={(member) => void handleCreateMemberSession(member)}
                    onTogglePin={(memberId, nextPinned) =>
                      updateCommMemberPref(memberId, { pinned: nextPinned })
                    }
                    onToggleMute={(memberId, nextMuted) =>
                      updateCommMemberPref(memberId, { muted: nextMuted })
                    }
                    onRemoveMember={(member) => setRemoveTarget(member)}
                  />
                );
              }

              return (
                <BotRowShell
                  key={node.botKey}
                  node={node}
                  isExpanded={isExpanded}
                  canExpand={canExpand}
                  isMainChatActive={isMainChatActive}
                  isBotRowHighlighted={isBotRowHighlighted}
                  selectedThreadId={matchedSelectedThreadId}
                  focusedWorkerJobId={focusedWorkerJobId}
                  projectNeedsYouCount={projectNeedsYouCount}
                  onSelectBotMain={handleSelectMain}
                  onSelectSession={handleSelectSession}
                  onSelectWorker={handleOpenWorker}
                  onToggleExpand={handleToggle}
                />
              );
            })}
          </section>
        ) : null}

        {sidebarModel.showHumansSection ? (
          <section data-testid="col2-chat-group-humans" className="flex flex-col gap-0.5">
            <Suspense fallback={null}>
              <LazyMemberSessionList
                members={sidebarModel.humanMembers}
                threadsByMemberId={sidebarModel.threadsByMemberId}
                selectedMemberId={
                  inComm && commSelection.kind === "member" ? commSelection.memberId : null
                }
                selectedThreadId={
                  inComm && commSelection.kind === "member"
                    ? (commSelection.threadId ??
                      sidebarModel.threadsByMemberId[commSelection.memberId]?.[0]?.id)
                    : undefined
                }
                memberPrefs={effectiveHumanPrefs}
                unreadDisplay="dot"
                layoutVariant="desktop"
                onSelectMember={openMember}
                onNewSession={(member) => void handleCreateMemberSession(member)}
                onToggleExpand={(memberId, nextExpanded) =>
                  updateCommMemberPref(memberId, { expanded: nextExpanded })
                }
                onOpenProfile={handleOpenMemberProfile}
                onOpenAvatarPicker={(member) => {
                  setAvatarError(null);
                  setAvatarTarget(member);
                }}
                onTogglePin={(memberId, nextPinned) =>
                  updateCommMemberPref(memberId, { pinned: nextPinned })
                }
                onToggleMute={(memberId, nextMuted) =>
                  updateCommMemberPref(memberId, { muted: nextMuted })
                }
                onRemoveMember={(member) => setRemoveTarget(member)}
              />
            </Suspense>
          </section>
        ) : null}

        {noSearchMatches ? (
          <div
            data-testid="col2-chat-search-empty"
            className="px-2.5 py-3 text-[12px] text-[var(--muted-foreground)]"
          >
            未找到匹配的会话
          </div>
        ) : null}
      </ContextualMasterListShell>

      {addMemberOpen && projectId ? (
        <Suspense fallback={null}>
          <LazyAddMemberModal
            open={addMemberOpen}
            projectId={projectId}
            projectName={studio?.projects?.find((p) => p.id === projectId)?.name}
            existingMembers={enabledMembers}
            onClose={() => setAddMemberOpen(false)}
            onAdded={() => {
              studio?.bumpOrgMembersVersion?.(projectId);
              void loadData();
            }}
          />
        </Suspense>
      ) : null}

      {localCreateGroupOpen && projectId ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={localCreateGroupOpen}
            projectId={projectId}
            members={enabledMembers}
            onClose={() => setLocalCreateGroupOpen(false)}
            onCreated={(created) => {
              setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
              openGroup(created.id);
            }}
          />
        </Suspense>
      ) : null}

      {avatarTarget && projectId ? (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={Boolean(avatarTarget)}
            subjectKind={isBotMemberKind(avatarTarget.kind) ? "bot" : "human"}
            subjectName={avatarTarget.displayName}
            value={{
              presetId:
                typeof avatarTarget.avatar?.presetId === "string"
                  ? avatarTarget.avatar.presetId
                  : typeof avatarTarget.avatar?.avatarId === "string"
                    ? avatarTarget.avatar.avatarId
                    : null,
              tone:
                typeof avatarTarget.avatar?.tone === "string"
                  ? (avatarTarget.avatar.tone as AvatarToneId)
                  : null,
              imageUrl:
                typeof avatarTarget.avatar?.customUrl === "string"
                  ? avatarTarget.avatar.customUrl
                  : null,
            }}
            busy={avatarBusy}
            error={avatarError}
            onChange={(next) => void handleApplyAvatar(next)}
            onUpload={(file) => void handleUploadAvatar(file)}
            onReset={() => void handleResetAvatar()}
            onClose={() => setAvatarTarget(null)}
          />
        </Suspense>
      ) : null}

      {removeTarget ? (
        <Suspense fallback={null}>
          <LazyConfirmDialog
            open={Boolean(removeTarget)}
            title={`确认移除「${removeTarget?.displayName ?? ""}」？`}
            description="移除后将停止其在本项目中的协作，历史记录会保留。"
            confirmLabel="确认移除"
            tone="danger"
            testId="comm-remove-member-confirm"
            onCancel={() => setRemoveTarget(null)}
            onConfirm={async () => {
              if (!projectId || !removeTarget) return;
              await api.removeProjectOrgMember(projectId, removeTarget.memberId);
              studio?.bumpOrgMembersVersion?.(projectId);
              if (
                commSelection.kind === "member" &&
                commSelection.memberId === removeTarget.memberId
              ) {
                openSupervisor();
              }
              setRemoveTarget(null);
              await loadData();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
