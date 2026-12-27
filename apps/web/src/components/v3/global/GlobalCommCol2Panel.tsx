import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isBotMemberKind,
  type Project,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../lib/api";
import {
  createMemberSession,
  listThreads,
  notifyCommThreadsChanged,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import {
  CHILD_SESSION_PAGE_STEP,
  buildBotChildSessions,
  buildChatSidebarModel,
  formatRelativeCommTime,
  sliceVisibleChildSessions,
  type BotChildWorkerItem,
} from "../../../lib/v3/chat-bot-tree";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  readCommPrefs,
  writeCommPrefs,
  type CommMemberPrefs,
} from "../../../lib/v3/workspace-state";
import {
  setAllProjectsCommSubView,
  setGlobalCommTarget,
  useAllProjectsInlineState,
} from "../../../lib/v3/workspace-scope";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import { ChatMemberAvatar } from "../comm/ChatMemberAvatar";
import { useMemberContextMenu } from "../comm/MemberContextMenu";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../shell/ContextualMasterListShell";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../shell/ProjectSwitcherPopover";

const GLOBAL_ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

interface ProjectCommSlice {
  members: ProjectOrgMember[];
  threads: OrgThreadV3[];
  jobs: WorkerJob[];
  loading: boolean;
  loaded: boolean;
  versionKey: string;
}

export interface GlobalCommCol2PanelProps {
  projects: ReadonlyArray<Project>;
  onCollapse?: () => void;
  onSelectInlineItem?: () => void;
}

interface GlobalMemberRowProps {
  projectId: string;
  member: ProjectOrgMember;
  isBot: boolean;
  isSupervisor: boolean;
  isActive: boolean;
  prefs: CommMemberPrefs;
  sessions: OrgThreadV3[];
  workers: BotChildWorkerItem[];
  hasRunningActivity: boolean;
  latestSummary: string;
  latestActivityAt: number;
  activeThreadId?: string;
  activeWorkerId?: string;
  extraHistoryCount: number;
  onExpandMoreChildren: () => void;
  onSelectMain: () => void;
  onSelectSession: (threadId: string) => void;
  onSelectWorker: (workerId: string) => void;
  onOpenSettings: () => void;
  onNewSession: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
}

function GlobalMemberRowWithMenu({
  projectId,
  member,
  isBot,
  isSupervisor,
  isActive,
  prefs,
  sessions,
  workers,
  hasRunningActivity,
  latestSummary,
  latestActivityAt,
  activeThreadId,
  activeWorkerId,
  extraHistoryCount,
  onExpandMoreChildren,
  onSelectMain,
  onSelectSession,
  onSelectWorker,
  onOpenSettings,
  onNewSession,
  onTogglePin,
  onToggleMute,
}: GlobalMemberRowProps) {
  const relTime = formatRelativeCommTime(latestActivityAt);
  const menuTrigger = useMemberContextMenu({
    member,
    prefs,
    onOpenProfile: () => onOpenSettings(),
    onOpenSettings,
    onNewSession,
    onSendMessage: onSelectMain,
    onTogglePin,
    onToggleMute,
  });

  const combinedChildren = useMemo(
    () => buildBotChildSessions(sessions, workers),
    [sessions, workers],
  );
  const activeChildId = activeWorkerId ?? activeThreadId ?? null;
  const childSlice = useMemo(
    () => sliceVisibleChildSessions(combinedChildren, extraHistoryCount, activeChildId),
    [activeChildId, combinedChildren, extraHistoryCount],
  );

  return (
    <div className="space-y-0.5">
      <div
        role="button"
        tabIndex={0}
        data-testid={`col2-global-comm-member-${projectId}-${member.memberId}`}
        data-is-supervisor={isSupervisor ? "true" : "false"}
        data-active={isActive ? "true" : "false"}
        aria-current={isActive ? "page" : undefined}
        {...menuTrigger.contextTriggerProps}
        onClick={onSelectMain}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelectMain();
          }
        }}
        className={`gs-comm-member-row group relative flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
          isActive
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
          hasRunningActivity={hasRunningActivity}
          botBadgeTestId={`global-bot-badge-${projectId}-${member.memberId}`}
          runningRingTestId={`global-bot-running-${projectId}-${member.memberId}`}
        />
        <div className="min-w-0 flex-1">
          <div className="relative flex min-w-0 items-center justify-between gap-1.5">
            <span
              className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                isActive ? "font-semibold" : "font-medium"
              }`}
            >
              {member.displayName}
            </span>
            <div className="relative flex h-[22px] shrink-0 items-center justify-end">
              {relTime ? (
                <span className="gs-comm-row-time shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                  {relTime}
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
            {latestSummary || member.title || (isBot ? "AI 伙伴" : "协作成员")}
          </div>
        </div>
      </div>

      {childSlice.visible.length > 0 ? (
        <div
          data-testid={`col2-global-comm-children-${projectId}-${member.memberId}`}
          className="ml-6 space-y-0.5"
        >
          {childSlice.visible.map((entry) => {
            if (entry.kind === "thread") {
              const session = entry.thread;
              const isSessionActive = activeThreadId === session.id;
              const sessionTime = formatRelativeCommTime(session.updatedAt);
              const isSessionRunning =
                session.activeTurnStatus === "running" || session.activeTurnStatus === "queued";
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
            }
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
                    aria-label="运行中"
                    className="inline-flex shrink-0 items-center text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="loader" size="xs" spin strokeWidth={1.8} />
                  </span>
                ) : workerTime ? (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {workerTime}
                  </span>
                ) : null}
              </button>
            );
          })}

          {childSlice.hasMore ? (
            <button
              type="button"
              data-testid={`col2-global-comm-children-more-${projectId}-${member.memberId}`}
              data-hidden-count={childSlice.hiddenCount}
              onClick={onExpandMoreChildren}
              className="flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-left text-[11px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span>查看更多 ({childSlice.hiddenCount})</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {menuTrigger.menu}
    </div>
  );
}

/**
 * Global ("全部项目") Comm Col 2 panel:
 * - Top section keeps cross-project Global Dispatcher & Discussions.
 * - Bottom section renders each project as an expandable top-level node:
 *   - Clicking the project row directly opens that project's Supervisor chat inline (stays in global scope).
 *   - Expanding the project reveals indented members (reusing ChatMemberAvatar) and groups (hidden when 0);
 *     clicking any member or group opens the full chat inline in Col 3 without exiting `isAllProjectsScope`.
 */
export function GlobalCommCol2Panel({
  projects,
  onCollapse,
  onSelectInlineItem,
}: GlobalCommCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const inlineState = useAllProjectsInlineState();
  const [query, setQuery] = useState("");
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const [extraHistoryByKey, setExtraHistoryByKey] = useState<Record<string, number>>({});
  const [prefsByProject, setPrefsByProject] = useState<Record<string, Record<string, CommMemberPrefs>>>({});
  const [slicesByProject, setSlicesByProject] = useState<Record<string, ProjectCommSlice>>({});
  const reqSeqByProjectRef = useRef<Record<string, number>>({});

  const orgMembersVersions = studio?.orgMembersVersionByProject;
  const orgMessagesVersions = studio?.orgMessagesVersionByProject;
  const orgTurnsVersions = studio?.orgTurnsVersionByProject;
  const dispatchVersions = studio?.dispatchVersionByProject;

  const getProjectVersionKey = useCallback(
    (projectId: string) =>
      `${orgMembersVersions?.[projectId] ?? 0}:${orgMessagesVersions?.[projectId] ?? 0}:${orgTurnsVersions?.[projectId] ?? 0}:${dispatchVersions?.[projectId] ?? 0}`,
    [dispatchVersions, orgMembersVersions, orgMessagesVersions, orgTurnsVersions],
  );

  const commTarget = inlineState.commTarget;

  const loadProjectSlice = useCallback(async (projectId: string, versionKeyOverride?: string) => {
    if (!projectId) return;
    const seq = (reqSeqByProjectRef.current[projectId] ?? 0) + 1;
    reqSeqByProjectRef.current[projectId] = seq;
    const targetVersionKey = versionKeyOverride ?? getProjectVersionKey(projectId);
    setSlicesByProject((prev) => ({
      ...prev,
      [projectId]: {
        members: prev[projectId]?.members ?? [],
        threads: prev[projectId]?.threads ?? [],
        jobs: prev[projectId]?.jobs ?? [],
        loading: true,
        loaded: prev[projectId]?.loaded ?? false,
        versionKey: prev[projectId]?.versionKey ?? "",
      },
    }));
    const [memRes, threadList, dispatchRes] = await Promise.all([
      typeof api.listProjectOrgMembers === "function"
        ? api
            .listProjectOrgMembers(projectId)
            .catch(() => ({ members: [] as ProjectOrgMember[] }))
        : Promise.resolve({ members: [] as ProjectOrgMember[] }),
      listThreads(projectId).catch(() => [] as OrgThreadV3[]),
      typeof api.getProjectDispatch === "function"
        ? api
            .getProjectDispatch(projectId, { messageLimit: 1 })
            .catch(() => ({ jobs: [] as WorkerJob[] }))
        : Promise.resolve({ jobs: [] as WorkerJob[] }),
    ]);
    if (reqSeqByProjectRef.current[projectId] !== seq) return;
    setSlicesByProject((prev) => ({
      ...prev,
      [projectId]: {
        members: Array.isArray(memRes?.members) ? memRes.members : [],
        threads: Array.isArray(threadList) ? threadList : [],
        jobs: Array.isArray(dispatchRes?.jobs) ? dispatchRes.jobs : [],
        loading: false,
        loaded: true,
        versionKey: targetVersionKey,
      },
    }));
  }, [getProjectVersionKey]);

  // Auto-expand the project that owns an active inline member/group/worker chat
  useEffect(() => {
    if (
      commTarget.kind === "project_member" ||
      commTarget.kind === "project_group" ||
      commTarget.kind === "project_worker"
    ) {
      const pid = commTarget.projectId;
      setExpandedProjectIds((prev) => (prev[pid] ? prev : { ...prev, [pid]: true }));
      const vKey = getProjectVersionKey(pid);
      if (!slicesByProject[pid]?.loaded && !slicesByProject[pid]?.loading) {
        void loadProjectSlice(pid, vKey);
      }
    }
  }, [commTarget, getProjectVersionKey, loadProjectSlice, slicesByProject]);

  // Refresh expanded or already-loaded slices when studio version counters bump
  const versionsKey = useMemo(
    () =>
      Object.keys(expandedProjectIds)
        .filter((pid) => expandedProjectIds[pid])
        .map((pid) => `${pid}:${getProjectVersionKey(pid)}`)
        .join("|"),
    [expandedProjectIds, getProjectVersionKey],
  );

  useEffect(() => {
    const activeIds = Object.keys(expandedProjectIds).filter((pid) => expandedProjectIds[pid]);
    for (const pid of activeIds) {
      const vKey = getProjectVersionKey(pid);
      const slice = slicesByProject[pid];
      if (!slice?.loaded || slice.versionKey !== vKey) {
        if (!slice?.loading || slice.versionKey !== vKey) {
          void loadProjectSlice(pid, vKey);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionsKey]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedId) => {
      if (expandedProjectIds[changedId] || slicesByProject[changedId]?.loaded) {
        void loadProjectSlice(changedId);
      }
    });
  }, [expandedProjectIds, loadProjectSlice, slicesByProject]);

  // When searching, hydrate projects that have not loaded yet so member/group search works
  const q = query.trim().toLowerCase();
  useEffect(() => {
    if (!q) return;
    for (const proj of projects) {
      if (!slicesByProject[proj.id]?.loaded && !slicesByProject[proj.id]?.loading) {
        void loadProjectSlice(proj.id);
      }
    }
  }, [loadProjectSlice, projects, q, slicesByProject]);

  const toggleExpandProject = (projectId: string) => {
    const nextExpanded = !expandedProjectIds[projectId];
    setExpandedProjectIds((prev) => ({ ...prev, [projectId]: nextExpanded }));
    if (nextExpanded && !slicesByProject[projectId]?.loaded && !slicesByProject[projectId]?.loading) {
      void loadProjectSlice(projectId);
    }
  };

  const ensureGlobalChatTab = () => {
    setAllProjectsCommSubView("global_chat");
    if (studio && studio.activeTab !== "global_chat") {
      studio.setActiveTab("global_chat", { navigationMode: "peer" });
    }
  };

  const handleOpenGlobalChat = () => {
    setGlobalCommTarget({ kind: "global_chat" });
    setAllProjectsCommSubView("global_chat");
    studio?.setActiveTab("global_chat", { navigationMode: "peer" });
    onSelectInlineItem?.();
  };

  const handleOpenProjectSupervisor = (projectId: string) => {
    setGlobalCommTarget({ kind: "project_supervisor", projectId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const handleOpenProjectMember = (projectId: string, memberId: string, threadId?: string) => {
    setGlobalCommTarget({ kind: "project_member", projectId, memberId, threadId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const getMemberPrefs = (projectId: string, memberId: string): CommMemberPrefs => {
    const map = prefsByProject[projectId] ?? readCommPrefs(projectId);
    return map[memberId] ?? {};
  };

  const patchMemberPref = (
    projectId: string,
    memberId: string,
    patch: Partial<CommMemberPrefs>,
  ) => {
    setPrefsByProject((prev) => {
      const existing = prev[projectId] ?? readCommPrefs(projectId);
      const nextProjectMap: Record<string, CommMemberPrefs> = {
        ...existing,
        [memberId]: { ...(existing[memberId] ?? {}), ...patch },
      };
      writeCommPrefs(projectId, nextProjectMap);
      return { ...prev, [projectId]: nextProjectMap };
    });
  };

  const handleOpenMemberSettings = (projectId: string, member: ProjectOrgMember) => {
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${member.displayName} · 档案与设置`,
      payload: { projectId, memberId: member.memberId, initialTab: "profile" },
    });
  };

  const handleCreateMemberSession = async (projectId: string, member: ProjectOrgMember) => {
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        studio?.currentMemberId ?? null,
      );
      notifyCommThreadsChanged(projectId);
      handleOpenProjectMember(projectId, member.memberId, created.id);
    } catch {
      handleOpenProjectMember(projectId, member.memberId);
    }
  };

  const handleOpenProjectGroup = (projectId: string, threadId: string) => {
    setGlobalCommTarget({ kind: "project_group", projectId, threadId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const handleOpenProjectWorker = (projectId: string, jobId: string) => {
    setGlobalCommTarget({ kind: "project_worker", projectId, jobId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};
  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const projectEntries = useMemo(() => {
    return projects
      .map((proj) => {
        const slice = slicesByProject[proj.id];
        const members = (slice?.members ?? []).filter((m) => m.enabled);
        const threads = slice?.threads ?? [];
        const jobs = slice?.jobs ?? [];
        const dagTasks = studio?.dagByProject?.[proj.id]?.tasks ?? [];
        const model = buildChatSidebarModel({
          members,
          threads,
          jobs,
          dagTasks,
          liveActivityByJobId: liveActivityMap,
          query: "",
          filter: "all",
          activeOnly: false,
          sortMode: "recent",
          memberPrefs: {},
          currentMemberId,
          currentUserId,
        });
        const activeGroups = model.groups;
        const memberRows = model.botNodes
          .filter((n) => Boolean(n.member))
          .map((node) => ({
            member: node.member!,
            isBot: true,
            isSupervisor: node.isSupervisor,
            sessions: node.sessions,
            workers: node.workers,
            runningWorkerCount: node.runningWorkerCount,
            hasRunningActivity: node.hasRunningActivity,
            latestSummary: node.latestSummary,
            latestActivityAt: node.latestActivityAt,
          }));
        const existingIds = new Set(memberRows.map((r) => r.member.memberId));
        for (const h of model.humanMembers) {
          if (existingIds.has(h.memberId)) continue;
          memberRows.push({
            member: h,
            isBot: isBotMemberKind(h.kind),
            isSupervisor: false,
            sessions: model.threadsByMemberId[h.memberId] ?? [],
            workers: [],
            runningWorkerCount: 0,
            hasRunningActivity: false,
            latestSummary: "",
            latestActivityAt: 0,
          });
        }
        const projectMatchesQuery =
          !q || `${proj.name} ${proj.slug} ${proj.engineType}`.toLowerCase().includes(q);
        const matchedMembers = q
          ? memberRows.filter(
              (r) =>
                `${r.member.displayName} ${r.member.title ?? ""} ${r.latestSummary}`
                  .toLowerCase()
                  .includes(q) ||
                r.workers.some((w) =>
                  `${w.title} ${w.liveSummary}`.toLowerCase().includes(q),
                ),
            )
          : memberRows;
        const matchedGroups = q
          ? activeGroups.filter((g) => (g.title || "群聊").toLowerCase().includes(q))
          : activeGroups;
        const hasChildMatch = Boolean(q) && (matchedMembers.length > 0 || matchedGroups.length > 0);
        if (q && !projectMatchesQuery && !hasChildMatch) return null;
        return {
          proj,
          slice,
          members: projectMatchesQuery ? memberRows : matchedMembers,
          groups: projectMatchesQuery ? activeGroups : matchedGroups,
          hasChildMatch,
          totalRunningWorkers: model.totalRunningWorkers,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [currentMemberId, currentUserId, liveActivityMap, projects, q, slicesByProject, studio?.dagByProject]);

  return (
    <ContextualMasterListShell
      testId="col2-global-comm-panel"
      title="跨项目会话"
      onCollapse={onCollapse}
      searchPlaceholder="搜索会话、项目、成员或群聊..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      <MasterListGroup label="全局会话" testId="col2-global-comm-group">
        <MasterListRow
          testId="col2-studio-tool-global_chat"
          active={commTarget.kind === "global_chat"}
          leading={<StudioIcon name="sparkles" size="sm" className="text-[var(--muted-foreground)]" />}
          title="全局调度"
          meta="跨项目总管对话"
          onClick={handleOpenGlobalChat}
        />
      </MasterListGroup>

      <MasterListGroup
        label="项目会话"
        count={projectEntries.length}
        testId="col2-global-comm-projects"
      >
        {projectEntries.length === 0 ? (
          <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
            {q ? "暂无匹配的项目或成员" : "暂无项目"}
          </div>
        ) : (
          projectEntries.map(({ proj, slice, members, groups, hasChildMatch, totalRunningWorkers }) => {
            const isExpanded = Boolean(expandedProjectIds[proj.id]) || hasChildMatch;
            const isProjectSupervisorActive =
              commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id;
            const attn = v3?.projectAttentionById?.[proj.id];
            const isRunning =
              Boolean(attn?.isRunning) ||
              totalRunningWorkers > 0 ||
              members.some((r) => r.hasRunningActivity);
            const engineLabel = GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType;

            return (
              <div key={proj.id} className="space-y-0.5">
                <div
                  role="button"
                  tabIndex={0}
                  data-testid={`col2-global-comm-project-${proj.id}`}
                  data-active={isProjectSupervisorActive ? "true" : "false"}
                  aria-current={isProjectSupervisorActive ? "page" : undefined}
                  onClick={() => handleOpenProjectSupervisor(proj.id)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      handleOpenProjectSupervisor(proj.id);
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
                      toggleExpandProject(proj.id);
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
                    {slice?.loading && !slice.loaded ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[var(--faint-foreground)]">
                        正在加载成员…
                      </div>
                    ) : members.length === 0 && groups.length === 0 ? (
                      <div className="px-2.5 py-1.5 text-[11px] text-[var(--faint-foreground)]">
                        暂无可直聊成员
                      </div>
                    ) : null}

                    {members.map(({ member, isBot, isSupervisor, sessions, workers, hasRunningActivity, latestSummary, latestActivityAt }) => {
                      const isActive = isSupervisor
                        ? commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id
                        : commTarget.kind === "project_member" &&
                          commTarget.projectId === proj.id &&
                          commTarget.memberId === member.memberId;
                      const activeThreadId =
                        commTarget.kind === "project_member" &&
                        commTarget.projectId === proj.id &&
                        commTarget.memberId === member.memberId
                          ? commTarget.threadId
                          : undefined;
                      const activeWorkerId =
                        commTarget.kind === "project_worker" &&
                        commTarget.projectId === proj.id
                          ? commTarget.jobId
                          : undefined;
                      const childKey = `${proj.id}:${member.memberId}`;
                      const memberPrefs = getMemberPrefs(proj.id, member.memberId);
                      return (
                        <GlobalMemberRowWithMenu
                          key={member.memberId}
                          projectId={proj.id}
                          member={member}
                          isBot={isBot}
                          isSupervisor={isSupervisor}
                          isActive={isActive}
                          prefs={memberPrefs}
                          sessions={sessions}
                          workers={workers}
                          hasRunningActivity={hasRunningActivity}
                          latestSummary={latestSummary}
                          latestActivityAt={latestActivityAt}
                          activeThreadId={activeThreadId}
                          activeWorkerId={activeWorkerId}
                          extraHistoryCount={extraHistoryByKey[childKey] ?? 0}
                          onExpandMoreChildren={() =>
                            setExtraHistoryByKey((prev) => ({
                              ...prev,
                              [childKey]: (prev[childKey] ?? 0) + CHILD_SESSION_PAGE_STEP,
                            }))
                          }
                          onSelectMain={() =>
                            isSupervisor
                              ? handleOpenProjectSupervisor(proj.id)
                              : handleOpenProjectMember(proj.id, member.memberId)
                          }
                          onSelectSession={(threadId) =>
                            handleOpenProjectMember(proj.id, member.memberId, threadId)
                          }
                          onSelectWorker={(jobId) => handleOpenProjectWorker(proj.id, jobId)}
                          onOpenSettings={() => handleOpenMemberSettings(proj.id, member)}
                          onNewSession={() => void handleCreateMemberSession(proj.id, member)}
                          onTogglePin={() =>
                            patchMemberPref(proj.id, member.memberId, {
                              pinned: !memberPrefs.pinned,
                            })
                          }
                          onToggleMute={() =>
                            patchMemberPref(proj.id, member.memberId, {
                              muted: !memberPrefs.muted,
                            })
                          }
                        />
                      );
                    })}

                    {groups.length > 0
                      ? groups.map((group) => {
                          const isActive =
                            commTarget.kind === "project_group" &&
                            commTarget.projectId === proj.id &&
                            commTarget.threadId === group.id;
                          return (
                            <button
                              key={group.id}
                              type="button"
                              data-testid={`col2-global-comm-group-${proj.id}-${group.id}`}
                              data-active={isActive ? "true" : "false"}
                              aria-current={isActive ? "page" : undefined}
                              onClick={() => handleOpenProjectGroup(proj.id, group.id)}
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
    </ContextualMasterListShell>
  );
}
