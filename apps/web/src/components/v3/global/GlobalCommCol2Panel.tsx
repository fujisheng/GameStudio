import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type Project,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../lib/api";
import {
  listThreads,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { DISCUSSION_STATUS_LABELS, formatTimeShort } from "../../../lib/format";
import { useOptionalStudio } from "../../../lib/store";
import {
  buildChatSidebarModel,
  formatRelativeCommTime,
} from "../../../lib/v3/chat-bot-tree";
import {
  registerStudioCol2Host,
  requestOpenCreateDiscussion,
} from "../../../lib/v3/studio-col2-store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  setAllProjectsCommSubView,
  setGlobalCommTarget,
  useAllProjectsInlineState,
  useAllProjectsSubView,
} from "../../../lib/v3/workspace-scope";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import { ChatMemberAvatar } from "../comm/ChatMemberAvatar";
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
}

export interface GlobalCommCol2PanelProps {
  projects: ReadonlyArray<Project>;
  onCollapse?: () => void;
  onSelectInlineItem?: () => void;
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
  const subView = useAllProjectsSubView();
  const inlineState = useAllProjectsInlineState();
  const [query, setQuery] = useState("");
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const [slicesByProject, setSlicesByProject] = useState<Record<string, ProjectCommSlice>>({});

  const discussions = studio?.discussions ?? [];
  const canDiscuss = studio?.can?.("discuss") ?? false;
  const commTarget = inlineState.commTarget;
  const isDiscussions =
    commTarget.kind === "discussions" ||
    (commTarget.kind === "global_chat" && subView.comm === "discussions");

  useEffect(() => {
    if (!isDiscussions) return;
    return registerStudioCol2Host();
  }, [isDiscussions]);

  const loadProjectSlice = useCallback(async (projectId: string) => {
    if (!projectId) return;
    setSlicesByProject((prev) => ({
      ...prev,
      [projectId]: {
        members: prev[projectId]?.members ?? [],
        threads: prev[projectId]?.threads ?? [],
        jobs: prev[projectId]?.jobs ?? [],
        loading: true,
        loaded: prev[projectId]?.loaded ?? false,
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
    setSlicesByProject((prev) => ({
      ...prev,
      [projectId]: {
        members: Array.isArray(memRes?.members) ? memRes.members : [],
        threads: Array.isArray(threadList) ? threadList : [],
        jobs: Array.isArray(dispatchRes?.jobs) ? dispatchRes.jobs : [],
        loading: false,
        loaded: true,
      },
    }));
  }, []);

  // Auto-expand the project that owns an active inline member/group chat
  useEffect(() => {
    if (
      commTarget.kind === "project_member" ||
      commTarget.kind === "project_group"
    ) {
      const pid = commTarget.projectId;
      setExpandedProjectIds((prev) => (prev[pid] ? prev : { ...prev, [pid]: true }));
      if (!slicesByProject[pid]?.loaded && !slicesByProject[pid]?.loading) {
        void loadProjectSlice(pid);
      }
    }
  }, [commTarget, loadProjectSlice, slicesByProject]);

  // Refresh already-loaded slices when studio version counters bump
  const orgMembersVersions = studio?.orgMembersVersionByProject;
  const orgMessagesVersions = studio?.orgMessagesVersionByProject;
  const dispatchVersions = studio?.dispatchVersionByProject;
  const versionsKey = useMemo(
    () =>
      Object.keys(expandedProjectIds)
        .filter((pid) => expandedProjectIds[pid])
        .map(
          (pid) =>
            `${pid}:${orgMembersVersions?.[pid] ?? 0}:${orgMessagesVersions?.[pid] ?? 0}:${dispatchVersions?.[pid] ?? 0}`,
        )
        .join("|"),
    [dispatchVersions, expandedProjectIds, orgMembersVersions, orgMessagesVersions],
  );

  useEffect(() => {
    const activeIds = Object.keys(expandedProjectIds).filter((pid) => expandedProjectIds[pid]);
    for (const pid of activeIds) {
      void loadProjectSlice(pid);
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

  const filteredDiscussions = useMemo(() => {
    const sorted = [...discussions].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    if (!q) return sorted;
    return sorted.filter((disc) => disc.title.toLowerCase().includes(q));
  }, [discussions, q]);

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

  const handleOpenDiscussions = () => {
    setGlobalCommTarget({ kind: "discussions" });
    setAllProjectsCommSubView("discussions");
    studio?.setActiveTab("discussions", { navigationMode: "peer" });
    onSelectInlineItem?.();
  };

  const handleOpenProjectSupervisor = (projectId: string) => {
    setGlobalCommTarget({ kind: "project_supervisor", projectId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const handleOpenProjectMember = (projectId: string, memberId: string) => {
    setGlobalCommTarget({ kind: "project_member", projectId, memberId });
    ensureGlobalChatTab();
    onSelectInlineItem?.();
  };

  const handleOpenProjectGroup = (projectId: string, threadId: string) => {
    setGlobalCommTarget({ kind: "project_group", projectId, threadId });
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
            hasRunningActivity: false,
            latestSummary: "",
            latestActivityAt: 0,
          });
        }
        const projectMatchesQuery =
          !q || `${proj.name} ${proj.slug} ${proj.engineType}`.toLowerCase().includes(q);
        const matchedMembers = q
          ? memberRows.filter((r) =>
              `${r.member.displayName} ${r.member.title ?? ""} ${r.latestSummary}`
                .toLowerCase()
                .includes(q),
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
      headerActions={
        isDiscussions && canDiscuss
          ? [
              {
                id: "create-discussion",
                icon: "plus",
                label: "新建讨论",
                testId: "col2-discussions-create",
                onClick: () => requestOpenCreateDiscussion(),
              },
            ]
          : []
      }
    >
      <MasterListGroup label="全局会话" testId="col2-global-comm-group">
        <MasterListRow
          testId="col2-studio-tool-global_chat"
          active={commTarget.kind === "global_chat" && !isDiscussions}
          leading={<StudioIcon name="sparkles" size="sm" className="text-[var(--muted-foreground)]" />}
          title="全局调度"
          meta="跨项目总管对话"
          onClick={handleOpenGlobalChat}
        />
        <MasterListRow
          testId="col2-studio-tool-discussions"
          active={isDiscussions}
          leading={<StudioIcon name="lightbulb" size="sm" className="text-[var(--muted-foreground)]" />}
          title="方案讨论室"
          meta="跨成员方案讨论"
          trailing={
            discussions.length > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {discussions.length}
              </span>
            ) : undefined
          }
          onClick={handleOpenDiscussions}
        />
      </MasterListGroup>

      {isDiscussions ? (
        <MasterListGroup
          label="讨论列表"
          count={filteredDiscussions.length}
          testId="col2-studio-discussions-list"
        >
          {filteredDiscussions.length === 0 ? (
            <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
              暂无匹配的方案讨论
            </div>
          ) : (
            filteredDiscussions.map((disc) => {
              const projName = disc.projectId
                ? projects.find((p) => p.id === disc.projectId)?.name ?? "项目"
                : "跨项目脑暴";
              const statusLabel = disc.activeRunId
                ? "思考中"
                : DISCUSSION_STATUS_LABELS[disc.status];
              return (
                <MasterListRow
                  key={disc.id}
                  testId={`col2-discussion-item-${disc.id}`}
                  active={studio?.selectedDiscussionId === disc.id}
                  title={disc.title}
                  meta={`${statusLabel} · ${projName} · ${formatTimeShort(disc.updatedAt)}`}
                  onClick={() => {
                    studio?.setSelectedDiscussionId(disc.id);
                    onSelectInlineItem?.();
                  }}
                />
              );
            })
          )}
        </MasterListGroup>
      ) : null}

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
          projectEntries.map(({ proj, slice, members, groups, hasChildMatch }) => {
            const isExpanded = Boolean(expandedProjectIds[proj.id]) || hasChildMatch;
            const isProjectSupervisorActive =
              commTarget.kind === "project_supervisor" && commTarget.projectId === proj.id;
            const attn = v3?.projectAttentionById?.[proj.id];
            const isRunning = Boolean(attn?.isRunning);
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
                    className={`gs-v2-proj-badge !h-[24px] !w-[24px] shrink-0 !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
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

                    {members.map(({ member, isBot, hasRunningActivity, latestSummary, latestActivityAt }) => {
                      const isActive =
                        commTarget.kind === "project_member" &&
                        commTarget.projectId === proj.id &&
                        commTarget.memberId === member.memberId;
                      const relTime = formatRelativeCommTime(latestActivityAt);
                      return (
                        <button
                          key={member.memberId}
                          type="button"
                          data-testid={`col2-global-comm-member-${proj.id}-${member.memberId}`}
                          data-active={isActive ? "true" : "false"}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => handleOpenProjectMember(proj.id, member.memberId)}
                          className={`flex h-[52px] w-full items-center gap-2.5 rounded-[8px] border-0 px-2 text-left transition-colors ${
                            isActive
                              ? "bg-[var(--surface-selected,var(--gs-sidebar-active))]"
                              : "bg-transparent hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          }`}
                        >
                          <ChatMemberAvatar
                            kind={member.kind}
                            avatar={member.avatar}
                            displayName={member.displayName}
                            isBot={isBot}
                            size="lg"
                            hasRunningActivity={hasRunningActivity}
                            botBadgeTestId={`global-bot-badge-${proj.id}-${member.memberId}`}
                            runningRingTestId={`global-bot-running-${proj.id}-${member.memberId}`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center justify-between gap-1.5">
                              <span
                                className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                                  isActive ? "font-semibold" : "font-medium"
                                }`}
                              >
                                {member.displayName}
                              </span>
                              {relTime ? (
                                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                                  {relTime}
                                </span>
                              ) : null}
                            </div>
                            <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                              {latestSummary || member.title || (isBot ? "AI 伙伴" : "协作成员")}
                            </div>
                          </div>
                        </button>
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
                                className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground)]"
                              >
                                <StudioIcon name="users" size="xs" />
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
