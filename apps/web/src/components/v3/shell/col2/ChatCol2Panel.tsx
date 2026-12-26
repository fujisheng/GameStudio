import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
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
  formatCommTime,
  listThreads,
  notifyCommThreadsChanged,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import type { CommMemberPrefs } from "../../../../lib/v3/workspace-state";
import { MemberAvatar } from "../../../MemberAvatar";
import { StudioIcon } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { ChatCol2PanelProps } from "./types";
import "../../../../styles/v3/comm.css";

function sanitizeSupervisorPreview(raw?: string | null): string {
  if (!raw) return "总控调度会话";
  const cleaned = raw
    .replace(/【[^】]*】(?:\s*\(\d+\))?/g, " ")
    .replace(/(?:^|\s)-\s*item:\d+\b/gi, " ")
    .replace(/\bitem:\d+\b/gi, " ")
    .replace(/[#*`>_~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "总控调度会话";
  return cleaned;
}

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

type ChatFilter = "all" | "groups" | "members" | "workers";
type ChatSort = "recent" | "name";

const ACTIVE_WORKER_STATUSES = new Set([
  "queued",
  "starting",
  "running",
  "needs_input",
  "ready_to_merge",
  "merging",
  "merge_blocked",
]);

const LIVE_PHASE_SHORT_LABELS: Record<string, string> = {
  planning: "规划中",
  thinking: "思考中",
  running_tool: "调用工具",
  tool_running: "调用工具",
  editing: "编辑中",
  testing: "验证中",
  verifying: "校验中",
  starting: "启动中",
};

interface RunningWorkerItem {
  id: string;
  title: string;
  roleLabel: string;
  status: string;
  liveSummary: string;
}

/**
 * Wave 2 T1: Chat Col 2 panel (4 clean groups):
 * 1. 总控 (pinned 项目主管)
 * 2. 项目群聊 (#...)
 * 3. 成员 1v1 (revived MemberSessionList multi-session tree with pin/mute/context menu, dot-only unread)
 * 4. 运行中 Worker 实时会话 (direct 1-click entry)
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
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [sortMode, setSortMode] = useState<ChatSort>("recent");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuAnchor, setFilterMenuAnchor] = useState<"header" | "slot">("header");
  const [workersGroupManualOpen, setWorkersGroupManualOpen] = useState<boolean | null>(null);
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [threads, setThreads] = useState<OrgThreadV3[]>([]);
  const [dispatchJobs, setDispatchJobs] = useState<WorkerJob[]>([]);
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [localCreateGroupOpen, setLocalCreateGroupOpen] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<ProjectOrgMember | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);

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

  const directorMember = useMemo(
    () =>
      enabledMembers.find((m) => m.orgRole === "director" && isBotMemberKind(m.kind)) ??
      enabledMembers.find((m) => isBotMemberKind(m.kind)) ??
      null,
    [enabledMembers],
  );
  const directorName = directorMember?.displayName?.trim() || "";
  const supervisorLabel =
    directorName && directorName !== "主管" ? `主管 · ${directorName}` : "项目主管";

  const supervisorThread = useMemo(
    () => threads.find((t) => t.kind === "home") ?? null,
    [threads],
  );

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const q = query.trim().toLowerCase();

  const basePeerMembers = useMemo(() => {
    const isSelf = (m: ProjectOrgMember) =>
      (currentMemberId && m.memberId === currentMemberId) ||
      (currentUserId && m.userId === currentUserId);
    return enabledMembers.filter(
      (m) => !isSelf(m) && (!directorMember || m.memberId !== directorMember.memberId),
    );
  }, [currentMemberId, currentUserId, directorMember, enabledMembers]);

  const threadsByMemberId = useMemo(() => {
    const map: Record<string, OrgThreadV3[]> = {};
    for (const member of basePeerMembers) {
      map[member.memberId] = threads
        .filter(
          (t) =>
            (t.kind === "dm" || t.kind === "item") &&
            t.archivedAt == null &&
            ((t.participants ?? []).includes(member.memberId) ||
              t.ownerMemberId === member.memberId),
        )
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    }
    return map;
  }, [basePeerMembers, threads]);

  const sortedPeerMembers = useMemo(() => {
    const filtered = basePeerMembers.filter((member) => {
      const memSessions = threadsByMemberId[member.memberId] ?? [];
      if (activeOnly) {
        const hasUnread = memSessions.some((s) => (s.unreadCount ?? 0) > 0);
        const hasRunning = memSessions.some(
          (s) => s.activeTurnStatus === "running" || s.activeTurnStatus === "queued",
        );
        if (!hasUnread && !hasRunning) return false;
      }
      if (!q) return true;
      if (`${member.displayName} ${member.title ?? ""}`.toLowerCase().includes(q)) {
        return true;
      }
      return memSessions.some((s) =>
        `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
      );
    });

    return [...filtered].sort((a, b) => {
      const pa = commMemberPrefs[a.memberId]?.pinned ? 0 : 1;
      const pb = commMemberPrefs[b.memberId]?.pinned ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (sortMode === "recent") {
        const ta = threadsByMemberId[a.memberId]?.[0]?.updatedAt ?? 0;
        const tb = threadsByMemberId[b.memberId]?.[0]?.updatedAt ?? 0;
        if (tb !== ta) return tb - ta;
      }
      return a.displayName.localeCompare(b.displayName, "zh-CN");
    });
  }, [activeOnly, basePeerMembers, commMemberPrefs, q, sortMode, threadsByMemberId]);

  const effectiveMemberPrefs = useMemo(() => {
    if (!q) return commMemberPrefs;
    const expanded: Record<string, CommMemberPrefs> = { ...commMemberPrefs };
    for (const member of sortedPeerMembers) {
      const hasSessionMatch = (threadsByMemberId[member.memberId] ?? []).some((s) =>
        `${s.title ?? ""} ${s.lastMessagePreview ?? ""}`.toLowerCase().includes(q),
      );
      if (hasSessionMatch) {
        expanded[member.memberId] = { ...(expanded[member.memberId] ?? {}), expanded: true };
      }
    }
    return expanded;
  }, [commMemberPrefs, q, sortedPeerMembers, threadsByMemberId]);

  const groupThreads = useMemo(() => {
    const filtered = threads.filter((t) => {
      if (t.kind !== "channel" || t.archivedAt != null) return false;
      if (activeOnly && (t.unreadCount ?? 0) <= 0) return false;
      if (!q) return true;
      return `${t.title || ""} ${t.lastMessagePreview || ""}`.toLowerCase().includes(q);
    });
    return [...filtered].sort((a, b) => {
      if (sortMode === "name") {
        return (a.title || "").localeCompare(b.title || "", "zh-CN");
      }
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
  }, [activeOnly, q, sortMode, threads]);

  const liveActivityMap = studio?.liveWorkerActivityByTicketId ?? {};

  const runningWorkers = useMemo<RunningWorkerItem[]>(() => {
    if (!projectId) return [];
    const items: RunningWorkerItem[] = [];
    const seen = new Set<string>();

    for (const job of dispatchJobs) {
      if (!ACTIVE_WORKER_STATUSES.has(job.status)) continue;
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      const live = liveActivityMap[job.id]?.activity ?? job.liveActivity ?? null;
      const liveSummary =
        live?.currentToolTitle?.trim() ||
        liveActivityMap[job.id]?.latestSnippet?.trim() ||
        (live?.phase ? LIVE_PHASE_SHORT_LABELS[live.phase] ?? live.phase : "") ||
        (job.status === "queued" ? "排队中" : "实时会话");
      const title = job.taskTitle || job.id;
      if (q && !`${title} ${job.roleLabel ?? ""} ${liveSummary}`.toLowerCase().includes(q)) {
        continue;
      }
      items.push({
        id: job.id,
        title,
        roleLabel: job.roleLabel ?? "",
        status: job.status,
        liveSummary,
      });
    }

    const tasks = studio?.dagByProject?.[projectId]?.tasks ?? [];
    for (const task of tasks) {
      if (task.status !== "in_progress" || seen.has(task.id)) continue;
      if (q && !task.title.toLowerCase().includes(q)) continue;
      seen.add(task.id);
      items.push({
        id: task.id,
        title: task.title,
        roleLabel: "",
        status: "running",
        liveSummary: "实时会话",
      });
    }

    return items;
  }, [dispatchJobs, liveActivityMap, projectId, q, studio?.dagByProject]);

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

  const filterLabel =
    filter === "all"
      ? "全部会话"
      : filter === "groups"
        ? "项目群聊"
        : filter === "members"
          ? "成员 1v1"
          : "运行中 Worker";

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
    {
      id: "groups",
      label: "项目群聊",
      checked: filter === "groups",
      testId: "col2-chat-filter-groups",
      onSelect: () => {
        setFilter("groups");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "members",
      label: "成员 1v1",
      checked: filter === "members",
      testId: "col2-chat-filter-members",
      onSelect: () => {
        setFilter("members");
        setFilterMenuOpen(false);
      },
    },
    {
      id: "workers",
      label: "运行中 Worker",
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

  const handleCreateGroupClick = () => {
    if (onOpenCreateGroup) {
      onOpenCreateGroup();
    } else {
      setLocalCreateGroupOpen(true);
    }
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ContextualMasterListShell
        testId="col2-chat-panel"
        title="会话"
        onCollapse={onCollapse}
        searchPlaceholder="搜索会话或成员…"
        searchValue={query}
        onSearchChange={setQuery}
        headerActions={[
          {
            id: "create-group",
            icon: "message-square-plus",
            label: "新建群聊",
            testId: "v1-sessions-create-group",
            onClick: handleCreateGroupClick,
          },
        ]}
        headerActionsExtra={
          <>
            <IconActionButton
              ref={filterBtnRef}
              icon="list-filter"
              size="md"
              label="筛选会话"
              tooltip="筛选会话"
              active={filter !== "all" || activeOnly}
              dotTone={filter !== "all" || activeOnly ? "brand" : null}
              testId="col2-chat-filter-btn"
              tooltipPlacement="bottom"
              onClick={() => {
                setFilterMenuAnchor("header");
                setFilterMenuOpen((v) => (filterMenuAnchor === "header" ? !v : true));
              }}
            />
            <Menu
              open={filterMenuOpen}
              items={filterMenuItems}
              anchorRef={filterMenuAnchor === "slot" ? filterTriggerRef : filterBtnRef}
              ignoreOutsideRefs={[filterBtnRef, filterTriggerRef]}
              align={filterMenuAnchor === "slot" ? "start" : "end"}
              ariaLabel="筛选会话列表"
              testId="col2-chat-filter-menu"
              onClose={() => setFilterMenuOpen(false)}
            />
          </>
        }
        filterSlot={
          <FilterTrigger
            ref={filterTriggerRef}
            label={filterLabel}
            active={filter !== "all" || activeOnly}
            open={filterMenuOpen && filterMenuAnchor === "slot"}
            testId="col2-chat-filter-toggle"
            onClick={() => {
              setFilterMenuAnchor("slot");
              setFilterMenuOpen((v) => (filterMenuAnchor === "slot" ? !v : true));
            }}
          />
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
        {filter === "all" && !activeOnly ? (
          <MasterListGroup label="总控" testId="col2-chat-group-supervisor">
            <MasterListRow
              testId="v1-nav-supervisor"
              active={inComm && commSelection.kind === "supervisor"}
              leading={
                directorMember ? (
                  <MemberAvatar
                    kind={directorMember.kind}
                    avatar={directorMember.avatar}
                    displayName={directorMember.displayName}
                    size="xs"
                  />
                ) : (
                  <MemberAvatar
                    kind="bot"
                    avatarId="b01"
                    displayName="主管"
                    size="xs"
                  />
                )
              }
              title={supervisorLabel}
              meta={sanitizeSupervisorPreview(
                supervisorThread?.lastMessagePreview,
              )}
              trailing={
                projectNeedsYouCount > 0 ? (
                  <StatusDot
                    tone="warning"
                    size={6}
                    testId="col2-chat-supervisor-pending-dot"
                  />
                ) : supervisorThread?.updatedAt ? (
                  <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                    {formatCommTime(supervisorThread.updatedAt)}
                  </span>
                ) : null
              }
              onClick={openSupervisor}
            />
          </MasterListGroup>
        ) : null}

        {filter === "all" || filter === "groups" ? (
          <MasterListGroup
            label="项目群聊"
            count={groupThreads.length}
            testId="col2-chat-group-channels"
          >
            {groupThreads.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                暂无群聊频道
              </div>
            ) : (
              groupThreads.map((group) => (
                <MasterListRow
                  key={group.id}
                  testId={`v1-nav-group-${group.id}`}
                  active={
                    inComm &&
                    commSelection.kind === "group" &&
                    commSelection.threadId === group.id
                  }
                  leading={
                    <span className="inline-flex h-[16px] w-[16px] items-center justify-center font-mono text-[13px] text-[var(--muted-foreground)]">
                      #
                    </span>
                  }
                  title={group.title || "未命名群聊"}
                  meta={group.lastMessagePreview?.trim() || undefined}
                  trailing={
                    (group.unreadCount ?? 0) > 0 ? (
                      <StatusDot
                        tone="accent"
                        size={6}
                        testId={`col2-chat-group-unread-dot-${group.id}`}
                      />
                    ) : group.updatedAt ? (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                        {formatCommTime(group.updatedAt)}
                      </span>
                    ) : null
                  }
                  onClick={() => openGroup(group.id)}
                />
              ))
            )}
          </MasterListGroup>
        ) : null}

        {filter === "all" || filter === "members" ? (
          <MasterListGroup
            label="成员 1v1"
            count={sortedPeerMembers.length}
            testId="col2-chat-group-members"
          >
            <Suspense fallback={null}>
              <LazyMemberSessionList
                members={sortedPeerMembers}
                threadsByMemberId={threadsByMemberId}
                selectedMemberId={
                  inComm && commSelection.kind === "member" ? commSelection.memberId : null
                }
                selectedThreadId={
                  inComm && commSelection.kind === "member"
                    ? (commSelection.threadId ?? threadsByMemberId[commSelection.memberId]?.[0]?.id)
                    : undefined
                }
                memberPrefs={effectiveMemberPrefs}
                unreadDisplay="dot"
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
          </MasterListGroup>
        ) : null}

        {filter === "all" || filter === "workers" ? (
          <MasterListGroup
            label="运行中 Worker 实时会话"
            count={runningWorkers.length}
            dotTone="neutral"
            open={workersGroupManualOpen ?? (runningWorkers.length > 0 || filter === "workers")}
            onToggle={(next) => setWorkersGroupManualOpen(next)}
            testId="col2-chat-group-workers"
          >
            {runningWorkers.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                暂无运行中 Worker
              </div>
            ) : (
              runningWorkers.map((worker) => (
                <MasterListRow
                  key={worker.id}
                  testId={`col2-chat-worker-${worker.id}`}
                  active={focusedWorkerJobId === worker.id}
                  leading={
                    <StatusDot
                      tone={worker.status === "running" ? "success" : "neutral"}
                      size={6}
                      pulse={worker.status === "running"}
                    />
                  }
                  title={worker.title}
                  meta={
                    worker.roleLabel
                      ? `${worker.roleLabel} · ${worker.liveSummary}`
                      : worker.liveSummary
                  }
                  onClick={() => handleOpenWorker(worker.id)}
                />
              ))
            )}
          </MasterListGroup>
        ) : null}
      </ContextualMasterListShell>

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
