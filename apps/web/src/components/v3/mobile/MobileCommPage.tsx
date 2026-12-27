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
import { api, type WorkerJob } from "../../../lib/api";
import {
  createMemberSession,
  notifyCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import {
  buildChatSidebarModel,
  formatRelativeCommTime,
  resolveBotNodeExpanded,
  type ChatBotTreeNode,
} from "../../../lib/v3/chat-bot-tree";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { CommMemberPrefs, CommSelection } from "../../../lib/v3/workspace-state";
import { AddMemberModal } from "../../team/AddMemberModal";
import { MemberAvatar } from "../../MemberAvatar";
import { StudioIcon } from "../../icons";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StatusDot } from "../../ui/StatusDot";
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
const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((m) => ({ default: m.AvatarPickerModal })),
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
  node: ChatBotTreeNode;
  isExpanded: boolean;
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

function MobileBotRowShell({
  node,
  isExpanded,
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
}: MobileBotRowShellProps) {
  const timeText = formatRelativeCommTime(node.latestActivityAt);
  const showPendingDot = node.isSupervisor && projectNeedsYouCount > 0;
  const showUnreadDot = !node.muted && node.unreadCount > 0;

  return (
    <div className="space-y-0.5">
      <div
        data-testid={
          node.isSupervisor ? "mobile-comm-supervisor-row" : `comm-member-row-${node.botKey}`
        }
        data-bot-key={node.botKey}
        data-active={isMainChatActive ? "true" : "false"}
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
        className={`flex min-h-[54px] w-full cursor-pointer items-center gap-2 rounded-[10px] px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
          isBotRowHighlighted
            ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
            : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        }`}
      >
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
          className="inline-flex h-8 w-6 shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
        >
          <StudioIcon
            name={isExpanded ? "chevron-down" : "chevron-right"}
            size="xs"
            aria-hidden
          />
        </button>

        <span className="relative inline-flex shrink-0">
          {node.member ? (
            <MemberAvatar
              kind={node.member.kind}
              avatar={node.member.avatar}
              displayName={node.member.displayName}
              size="md"
            />
          ) : (
            <MemberAvatar
              kind="bot"
              avatarId="b01"
              displayName={node.displayName}
              size="md"
            />
          )}
          {node.hasRunningActivity ? (
            <span
              data-testid={`mobile-bot-running-ring-${node.botKey}`}
              aria-label="运行中"
              className="absolute -right-[3px] -bottom-[3px] inline-flex h-[14px] w-[14px] items-center justify-center rounded-full bg-[var(--page-canvas,var(--gs-bg))] text-[var(--brand,var(--gs-accent))]"
            >
              <StudioIcon name="loader" size="xs" spin strokeWidth={2} />
            </span>
          ) : null}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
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
          <div className="flex flex-col items-end gap-1">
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
          {moreButtonProps && node.member ? (
            <button
              type="button"
              data-testid={`comm-member-more-${node.member.memberId}`}
              aria-label={`${node.displayName} 更多操作`}
              {...moreButtonProps}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="more-horizontal" size="sm" />
            </button>
          ) : null}
        </div>
      </div>

      {isExpanded ? (
        <div
          data-testid={
            node.isSupervisor
              ? "mobile-comm-supervisor-children"
              : `comm-member-sessions-${node.botKey}`
          }
          className="ml-[28px] space-y-0.5 pl-1.5 pt-0.5 pb-1.5"
        >
          <button
            type="button"
            data-testid={`mobile-comm-bot-main-${node.botKey}`}
            data-active={isMainChatActive && !selectedThreadId ? "true" : "false"}
            onClick={onSelectBotMain}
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
          })}

          {node.workers.map((worker) => {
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
        </div>
      ) : null}

      {menuNode}
    </div>
  );
}

interface MobileBotTreeNodeWithMenuProps
  extends Omit<MobileBotRowShellProps, "contextTriggerProps" | "moreButtonProps" | "menuNode"> {
  member: ProjectOrgMember;
  prefs: CommMemberPrefs;
  onOpenProfile: (member: ProjectOrgMember, tab: "profile" | "memory" | "config") => void;
  onOpenAvatarPicker: (member: ProjectOrgMember) => void;
  onNewSession: (member: ProjectOrgMember) => void;
  onTogglePin: (memberId: string, nextPinned: boolean) => void;
  onToggleMute: (memberId: string, nextMuted: boolean) => void;
  onRemoveMember?: (member: ProjectOrgMember) => void;
}

function MobileBotTreeNodeWithMenu({
  member,
  prefs,
  onOpenProfile,
  onOpenAvatarPicker,
  onNewSession,
  onTogglePin,
  onToggleMute,
  onRemoveMember,
  ...rest
}: MobileBotTreeNodeWithMenuProps) {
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
    <MobileBotRowShell
      {...rest}
      contextTriggerProps={menuTrigger.contextTriggerProps as unknown as Record<string, unknown>}
      moreButtonProps={menuTrigger.moreButtonProps as unknown as Record<string, unknown>}
      menuNode={menuTrigger.menu}
    />
  );
}

/**
 * Orca-style mobile communication list synchronized with ChatCol2Panel:
 * - No empty Groups tab or placeholder (renders `群聊` only when groups.length > 0).
 * - Unified `机器人` tree nesting `主聊天`, DM/item sessions, and child Worker sessions under their parent bot.
 * - Preserves single-back UnifiedChatHeader detail wiring for Group, Member, and Supervisor conversations.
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
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();

  const [localSelection, setLocalSelection] = useState<CommSelection>({ kind: "supervisor" });
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [query, setQuery] = useState("");
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [dispatchJobs, setDispatchJobs] = useState<WorkerJob[]>([]);
  const [inDetail, setInDetail] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<ProjectOrgMember | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const addMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  const commSelection = v3?.commSelection ?? localSelection;
  const setCommSelection = (next: CommSelection) => {
    if (v3) v3.setCommSelection(next);
    else setLocalSelection(next);
  };

  const commMemberPrefs = v3?.commMemberPrefs ?? localPrefs;
  const updateCommMemberPref = (memberId: string, patch: Partial<CommMemberPrefs>) => {
    if (v3) {
      v3.updateCommMemberPref(memberId, patch);
    } else {
      setLocalPrefs((prev) => ({
        ...prev,
        [memberId]: { ...(prev[memberId] ?? {}), ...patch },
      }));
    }
  };

  const dispatchVersion = projectId
    ? studio?.dispatchVersionByProject?.[projectId] ?? 0
    : 0;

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
    void loadJobs();
  }, [loadJobs, dispatchVersion]);

  const commSelectionKey =
    commSelection.kind === "group"
      ? `group:${commSelection.threadId ?? ""}`
      : commSelection.kind === "member"
        ? `member:${commSelection.memberId ?? ""}:${commSelection.threadId ?? ""}`
        : "supervisor";
  const lastExternalSelectionKeyRef = useRef<string>(commSelectionKey);

  useEffect(() => {
    const selectionChanged = lastExternalSelectionKeyRef.current !== commSelectionKey;
    lastExternalSelectionKeyRef.current = commSelectionKey;
    if (!selectionChanged) return;

    if (
      commSelection.kind === "group" &&
      commSelection.threadId &&
      commSelection.threadId !== "__empty__"
    ) {
      const exists = threads.some(
        (t) =>
          t.id === commSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (exists) {
        setInDetail(true);
      }
    } else if (commSelection.kind === "member" && commSelection.memberId) {
      const exists = members.some(
        (m) => m.memberId === commSelection.memberId && m.enabled,
      );
      if (exists) {
        setInDetail(true);
      }
    }
  }, [commSelection, commSelectionKey, members, threads]);

  useBackOverlay(inDetail, () => setInDetail(false), "mobile-comm-detail");

  const enabledMembers = useMemo(() => members.filter((m) => m.enabled), [members]);
  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};
  const dagTasks = projectId ? studio?.dagByProject?.[projectId]?.tasks ?? [] : [];
  const focusedWorkerJobId = studio?.focusedWorkerSessionJobId ?? null;

  const sidebarModel = useMemo(
    () =>
      buildChatSidebarModel({
        members,
        threads,
        jobs: dispatchJobs,
        dagTasks,
        liveActivityByJobId: liveActivityMap,
        query,
        filter: "all",
        activeOnly: false,
        sortMode: "recent",
        memberPrefs: commMemberPrefs,
        currentMemberId,
        currentUserId,
      }),
    [
      commMemberPrefs,
      currentMemberId,
      currentUserId,
      dagTasks,
      dispatchJobs,
      liveActivityMap,
      members,
      query,
      threads,
    ],
  );

  const effectiveDirector = directorMember ?? sidebarModel.directorMember;

  const projectNeedsYouCount = useMemo(() => {
    if (!projectId) return 0;
    return (v3?.needsYouItems ?? []).filter((item) => item.projectId === projectId).length;
  }, [projectId, v3?.needsYouItems]);

  const handleOpenMemberProfile = (
    member: ProjectOrgMember,
    initialTab: "profile" | "memory" | "config",
  ) => {
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${member.displayName} · 档案与设置`,
      payload: { projectId, memberId: member.memberId, initialTab },
    });
  };

  const handleCreateMemberSession = async (member: ProjectOrgMember) => {
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        currentMemberId,
      );
      onThreadsChange((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      updateCommMemberPref(member.memberId, { expanded: true });
      setCommSelection({ kind: "member", memberId: member.memberId, threadId: created.id });
      setInDetail(true);
      notifyCommThreadsChanged(projectId);
    } catch {
      setCommSelection({ kind: "member", memberId: member.memberId });
      setInDetail(true);
    }
  };

  const handleOpenWorker = (workerId: string) => {
    studio?.openWorkerLiveSession?.(workerId, {
      projectId,
      returnView: "comm",
      replace: Boolean(focusedWorkerJobId),
      target: "center",
    });
  };

  const handleApplyAvatar = async (next: {
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  }) => {
    if (!avatarTarget) return;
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
      onReload?.();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "更新头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    if (!avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.uploadMemberAvatar(projectId, avatarTarget.memberId, file);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      onReload?.();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "上传头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    if (!avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.resetMemberAvatar(projectId, avatarTarget.memberId);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      onReload?.();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const activeGroup =
    commSelection.kind === "group"
      ? threads.find(
          (t) =>
            t.id === commSelection.threadId &&
            t.kind === "channel" &&
            t.archivedAt == null,
        ) ?? null
      : null;

  const activeMember =
    commSelection.kind === "member"
      ? enabledMembers.find((m) => m.memberId === commSelection.memberId) ?? null
      : null;

  const isShowingDetail = Boolean(
    inDetail && (activeGroup || activeMember || commSelection.kind === "supervisor"),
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

  // Detail screen for active Group, 1v1 Member, or Supervisor conversation (single UnifiedChatHeader back bar)
  if (inDetail && activeGroup) {
    return (
      <div
        data-testid="mobile-comm-page"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyGroupChatView
              projectId={projectId}
              thread={activeGroup}
              members={enabledMembers}
              onBack={() => setInDetail(false)}
              backLabel="返回群聊"
              onThreadUpdated={(updated) =>
                onThreadsChange((prev) =>
                  prev.map((t) => (t.id === updated.id ? updated : t)),
                )
              }
              onThreadArchived={(archivedId) => {
                onThreadsChange((prev) => prev.filter((t) => t.id !== archivedId));
                setCommSelection({ kind: "supervisor" });
                setInDetail(false);
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (inDetail && activeMember) {
    const memberSessions = sidebarModel.threadsByMemberId[activeMember.memberId] ?? [];
    return (
      <div
        data-testid="mobile-comm-page"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyMemberChatView
              projectId={projectId}
              member={activeMember}
              sessions={memberSessions}
              activeThreadId={
                commSelection.kind === "member" ? commSelection.threadId : undefined
              }
              onBack={() => setInDetail(false)}
              backLabel="返回成员"
              onSelectSession={(threadId) =>
                setCommSelection({
                  kind: "member",
                  memberId: activeMember.memberId,
                  threadId,
                })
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

  if (inDetail && commSelection.kind === "supervisor") {
    return (
      <div
        data-testid="mobile-comm-page"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazySupervisorReportView
              projectId={projectId}
              directorMember={effectiveDirector}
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
        setAddMemberOpen(true);
      },
    },
    {
      id: "create-group",
      label: "新建群聊",
      icon: "message-square-plus",
      testId: "mobile-comm-create-group-btn",
      onSelect: () => {
        setAddMenuOpen(false);
        onOpenCreateGroup();
      },
    },
  ];

  const effectiveHumanPrefs = (() => {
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
  })();

  const noSearchMatches =
    Boolean(query.trim()) &&
    !sidebarModel.showGroupsSection &&
    !sidebarModel.showBotsSection &&
    !sidebarModel.showHumansSection;

  return (
    <div
      data-testid="mobile-comm-page"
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
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            className="min-w-0 flex-1 border-0 bg-transparent text-[13px] leading-[18px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
          {query ? (
            <button
              type="button"
              data-testid="mobile-comm-search-clear"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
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

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2.5 py-2.5">
        {sidebarModel.showGroupsSection ? (
          <section data-testid="mobile-comm-group-channels" className="space-y-1">
            <div className="flex items-center gap-1.5 px-2 text-[12px] font-medium text-[var(--muted-foreground)]">
              <span>群聊</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {sidebarModel.groups.length}
              </span>
            </div>
            <div className="space-y-0.5">
              {sidebarModel.groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`comm-group-row-${group.id}`}
                  onClick={() => {
                    setCommSelection({ kind: "group", threadId: group.id });
                    setInDetail(true);
                  }}
                  className="flex min-h-[48px] w-full items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-elevated))] font-mono text-[13px] font-semibold text-[var(--muted-foreground)]"
                  >
                    #
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold text-[var(--foreground)]">
                        {group.title || "未命名群聊"}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                        {formatRelativeCommTime(group.updatedAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[12px] text-[var(--muted-foreground)]">
                        {group.lastMessagePreview?.trim() ||
                          group.description?.trim() ||
                          "暂无消息"}
                      </span>
                      {(group.unreadCount ?? 0) > 0 ? (
                        <StatusDot
                          tone="accent"
                          size={6}
                          testId={`mobile-comm-group-unread-dot-${group.id}`}
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {sidebarModel.showBotsSection ? (
          <section data-testid="mobile-comm-group-bots" className="space-y-1">
            <div className="flex items-center gap-1.5 px-2 text-[12px] font-medium text-[var(--muted-foreground)]">
              <span>机器人</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {sidebarModel.botNodes.length}
              </span>
            </div>
            <div className="space-y-0.5">
              {sidebarModel.botNodes.map((node) => {
                const isMainChatActive = node.isSupervisor
                  ? commSelection.kind === "supervisor"
                  : commSelection.kind === "member" &&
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
                  filterWorkersOnly: false,
                });
                const isBotRowHighlighted = isMainChatActive && !isExpanded;
                const handleSelectMain = () => {
                  if (node.isSupervisor) {
                    setCommSelection({ kind: "supervisor" });
                    setInDetail(true);
                  } else {
                    setCommSelection({ kind: "member", memberId: node.botKey });
                    setInDetail(true);
                  }
                };
                const handleSelectSession = (threadId: string) => {
                  setCommSelection({
                    kind: "member",
                    memberId: node.botKey,
                    threadId,
                  });
                  setInDetail(true);
                };
                const handleToggle = () => {
                  updateCommMemberPref(node.botKey, { expanded: !isExpanded });
                };

                if (node.member) {
                  return (
                    <MobileBotTreeNodeWithMenu
                      key={node.botKey}
                      node={node}
                      member={node.member}
                      prefs={prefs}
                      isExpanded={isExpanded}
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
                  <MobileBotRowShell
                    key={node.botKey}
                    node={node}
                    isExpanded={isExpanded}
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
            </div>
          </section>
        ) : null}

        {sidebarModel.showHumansSection ? (
          <section data-testid="mobile-comm-group-humans" className="space-y-1">
            <div className="flex items-center gap-1.5 px-2 text-[12px] font-medium text-[var(--muted-foreground)]">
              <span>协作成员</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {sidebarModel.humanMembers.length}
              </span>
            </div>
            <MemberSessionList
              members={sidebarModel.humanMembers}
              threadsByMemberId={sidebarModel.threadsByMemberId}
              selectedMemberId={
                commSelection.kind === "member" ? commSelection.memberId : null
              }
              selectedThreadId={
                commSelection.kind === "member" ? commSelection.threadId : undefined
              }
              memberPrefs={effectiveHumanPrefs}
              unreadDisplay="dot"
              onSelectMember={(memberId, threadId) => {
                setCommSelection({ kind: "member", memberId, threadId });
                setInDetail(true);
              }}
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
          </section>
        ) : null}

        {noSearchMatches ? (
          <div
            data-testid="mobile-comm-search-empty"
            className="px-3 py-4 text-[12px] text-[var(--muted-foreground)]"
          >
            未找到匹配的会话
          </div>
        ) : null}
      </div>

      {addMemberOpen ? (
        <AddMemberModal
          open={addMemberOpen}
          projectId={projectId}
          projectName={studio?.projects.find((p) => p.id === projectId)?.name}
          existingMembers={enabledMembers}
          onClose={() => setAddMemberOpen(false)}
          onAdded={() => onReload?.()}
        />
      ) : null}

      {avatarTarget ? (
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

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={`确认移除「${removeTarget?.displayName ?? ""}」？`}
        description="移除后将停止其在本项目中的协作，历史记录会保留。"
        confirmLabel="确认移除"
        tone="danger"
        testId="comm-remove-member-confirm"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return;
          await api.removeProjectOrgMember(projectId, removeTarget.memberId);
          studio?.bumpOrgMembersVersion?.(projectId);
          if (
            commSelection.kind === "member" &&
            commSelection.memberId === removeTarget.memberId
          ) {
            setCommSelection({ kind: "supervisor" });
            setInDetail(false);
          }
          setRemoveTarget(null);
          onReload?.();
        }}
      />
    </div>
  );
}
