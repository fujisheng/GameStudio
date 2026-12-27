import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Project, Skill } from "@gamestudio/protocol";
import {
  DEFAULT_COL2_WIDTH,
  MIN_COL2_WIDTH,
  useOptionalStudio,
  type StudioTab,
} from "../../../lib/store";
import {
  CAPABILITY_CATEGORY_LABELS,
  DISCUSSION_STATUS_LABELS,
  formatTimeShort,
} from "../../../lib/format";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  registerStudioCol2Host,
  requestOpenCreateDiscussion,
  setStudioCapabilitiesSelectedSkillId,
  useStudioCol2Store,
} from "../../../lib/v3/studio-col2-store";
import {
  deriveActiveDomain,
  useOptionalWorkspaceV3,
  type ActiveDomainV5,
} from "../../../lib/v3/workspace-context";
import { formatCol2ToggleShortcut } from "../../../lib/platform-shortcuts";
import { isMacDesktopPlatform } from "../../../lib/runtime";
import { StudioIcon, type StudioIconName } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";
import { StatusDot } from "../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "./ContextualMasterListShell";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "./ProjectSwitcherPopover";

export type GlobalCommSubView = "global_chat" | "discussions";
export type GlobalBoardSubView = "overview" | "workflows" | "studio";
export type GlobalTeamSubView =
  | "member_templates"
  | "capabilities"
  | "nodes"
  | "users"
  | "workflows"
  | "studio"
  | "overview"
  | "global_chat"
  | "discussions";
export type InboxCategoryFilter =
  | "all"
  | "decisions"
  | "deliveries"
  | "alerts"
  | "read_history";

export interface AllProjectsSubViewSnapshot {
  comm: GlobalCommSubView;
  board: GlobalBoardSubView;
  team: GlobalTeamSubView;
}

const DEFAULT_ALL_PROJECTS_SUB_VIEW: AllProjectsSubViewSnapshot = {
  comm: "global_chat",
  board: "overview",
  team: "member_templates",
};

let allProjectsSubViewState: AllProjectsSubViewSnapshot = {
  ...DEFAULT_ALL_PROJECTS_SUB_VIEW,
};
const allProjectsSubViewListeners = new Set<() => void>();

function emitAllProjectsSubView(next: Partial<AllProjectsSubViewSnapshot>): void {
  allProjectsSubViewState = { ...allProjectsSubViewState, ...next };
  for (const listener of allProjectsSubViewListeners) {
    listener();
  }
}

function subscribeAllProjectsSubView(listener: () => void): () => void {
  allProjectsSubViewListeners.add(listener);
  return () => {
    allProjectsSubViewListeners.delete(listener);
  };
}

function getAllProjectsSubViewSnapshot(): AllProjectsSubViewSnapshot {
  return allProjectsSubViewState;
}

export function useAllProjectsSubView(): AllProjectsSubViewSnapshot {
  return useSyncExternalStore(
    subscribeAllProjectsSubView,
    getAllProjectsSubViewSnapshot,
    getAllProjectsSubViewSnapshot,
  );
}

export function setAllProjectsCommSubView(comm: GlobalCommSubView): void {
  if (allProjectsSubViewState.comm === comm) return;
  emitAllProjectsSubView({ comm });
}

export function setAllProjectsBoardSubView(board: GlobalBoardSubView): void {
  if (allProjectsSubViewState.board === board) return;
  emitAllProjectsSubView({ board });
}

export function setAllProjectsTeamSubView(team: GlobalTeamSubView): void {
  if (allProjectsSubViewState.team === team) return;
  emitAllProjectsSubView({ team });
}

export function resetAllProjectsSubViewForTests(): void {
  allProjectsSubViewState = { ...DEFAULT_ALL_PROJECTS_SUB_VIEW };
  for (const listener of allProjectsSubViewListeners) {
    listener();
  }
}

let inboxCategoryFilterState: InboxCategoryFilter = "all";
const inboxCategoryFilterListeners = new Set<() => void>();

function subscribeInboxCategoryFilter(listener: () => void): () => void {
  inboxCategoryFilterListeners.add(listener);
  return () => {
    inboxCategoryFilterListeners.delete(listener);
  };
}

function getInboxCategoryFilterSnapshot(): InboxCategoryFilter {
  return inboxCategoryFilterState;
}

export function useInboxCategoryFilter(): InboxCategoryFilter {
  return useSyncExternalStore(
    subscribeInboxCategoryFilter,
    getInboxCategoryFilterSnapshot,
    getInboxCategoryFilterSnapshot,
  );
}

export function setInboxCategoryFilter(next: InboxCategoryFilter): void {
  if (inboxCategoryFilterState === next) return;
  inboxCategoryFilterState = next;
  for (const listener of inboxCategoryFilterListeners) {
    listener();
  }
}

export function resetInboxCategoryFilterForTests(): void {
  inboxCategoryFilterState = "all";
  for (const listener of inboxCategoryFilterListeners) {
    listener();
  }
}

export function resolveRailDomain(
  activeDomain: ActiveDomainV5,
  activeTab: StudioTab,
): Exclude<ActiveDomainV5, "work" | "studio"> {
  if (activeDomain === "work") return "tasks";
  if (activeDomain === "studio") {
    if (activeTab === "global_chat" || activeTab === "discussions") {
      return "comm";
    }
    if (
      activeTab === "capabilities" ||
      activeTab === "member_templates" ||
      activeTab === "nodes" ||
      activeTab === "users"
    ) {
      return "team";
    }
    return "board";
  }
  return activeDomain;
}

const GLOBAL_ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

interface GlobalTeamToolSpec {
  id: GlobalTeamSubView;
  label: string;
  desc: string;
  icon: StudioIconName;
  requiresUserManage?: boolean;
}

const GLOBAL_PLATFORM_TOOLS: ReadonlyArray<GlobalTeamToolSpec> = [
  { id: "member_templates", label: "角色模板库", desc: "机器人岗位模板", icon: "users" },
  { id: "capabilities", label: "通用能力库", desc: "全局 Skills 与工具包", icon: "blocks" },
  { id: "nodes", label: "节点与治理", desc: "Runner 与算力节点", icon: "server" },
  {
    id: "users",
    label: "用户与权限",
    desc: "RBAC 访问控制",
    icon: "shield",
    requiresUserManage: true,
  },
  { id: "workflows", label: "工作流编排", desc: "自动化研发流程", icon: "git-branch" },
];

const GLOBAL_COLLAB_TOOLS: ReadonlyArray<GlobalTeamToolSpec> = [
  { id: "overview", label: "全部项目总览", desc: "跨项目脉冲与待拍板", icon: "grid-overview" },
  { id: "global_chat", label: "全局调度", desc: "跨项目总管对话", icon: "sparkles" },
  { id: "studio", label: "创作工作室", desc: "立项与创意方案", icon: "wand" },
  { id: "discussions", label: "方案讨论室", desc: "跨成员方案讨论", icon: "lightbulb" },
];

function resolveGlobalSkillTitle(
  sk: Pick<Skill, "name" | "slug" | "contentMd">,
): string {
  const rawName = (sk.name ?? "").trim();
  const isSlugLike =
    !rawName ||
    rawName === sk.slug ||
    /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(rawName);
  if (!isSlugLike) return rawName;
  const md = sk.contentMd ?? "";
  for (const line of md.split(/\r?\n/)) {
    const m = line.trim().match(/^#\s+(.+)$/);
    if (!m?.[1]) continue;
    const heading = m[1]
      .replace(/^Skill\s*[:：]\s*/i, "")
      .replace(/\s*\([^)]*\)\s*$/, "")
      .trim();
    if (heading && heading.toLowerCase() !== sk.slug.toLowerCase()) {
      return heading;
    }
  }
  return rawName || sk.slug;
}

function GlobalCommCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const subView = useAllProjectsSubView();
  const [query, setQuery] = useState("");
  const discussions = studio?.discussions ?? [];
  const canDiscuss = studio?.can?.("discuss") ?? false;
  const isDiscussions = subView.comm === "discussions";

  useEffect(() => {
    if (!isDiscussions) return;
    return registerStudioCol2Host();
  }, [isDiscussions]);

  const q = query.trim().toLowerCase();
  const filteredDiscussions = useMemo(() => {
    const sorted = [...discussions].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    if (!q) return sorted;
    return sorted.filter((disc) => disc.title.toLowerCase().includes(q));
  }, [discussions, q]);

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-comm-panel"
      title="跨项目会话"
      onCollapse={onCollapse}
      searchPlaceholder="搜索会话、讨论或项目..."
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
          active={subView.comm === "global_chat"}
          leading={<StudioIcon name="sparkles" size="sm" className="text-[var(--muted-foreground)]" />}
          title="全局调度"
          meta="跨项目总管对话"
          onClick={() => {
            setAllProjectsCommSubView("global_chat");
            studio?.setActiveTab("global_chat", { navigationMode: "peer" });
          }}
        />
        <MasterListRow
          testId="col2-studio-tool-discussions"
          active={subView.comm === "discussions"}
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
          onClick={() => {
            setAllProjectsCommSubView("discussions");
            studio?.setActiveTab("discussions", { navigationMode: "peer" });
          }}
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
                  onClick={() => studio?.setSelectedDiscussionId(disc.id)}
                />
              );
            })
          )}
        </MasterListGroup>
      ) : null}

      <MasterListGroup
        label="进入单项目会话"
        count={filteredProjects.length}
        testId="col2-global-comm-projects"
      >
        {filteredProjects.map((proj) => (
          <MasterListRow
            key={proj.id}
            testId={`col2-global-comm-project-${proj.id}`}
            leading={
              <span
                aria-hidden="true"
                className={`gs-v2-proj-badge !h-[22px] !w-[22px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
              >
                {getProjectInitial(proj)}
              </span>
            }
            title={proj.name}
            meta={GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
            onClick={() => {
              v3?.selectSingleProjectScope(proj.id);
              v3?.enterProjectComm(proj.id, { navigationMode: "peer" });
            }}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalTasksCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const attentionById = v3?.projectAttentionById ?? {};

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-tasks-panel"
      title="跨项目任务"
      count={projects.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索项目..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      <MasterListGroup label="全局视角" testId="col2-global-tasks-overview-group">
        <MasterListRow
          testId="col2-global-tasks-overview"
          active={true}
          leading={<StudioIcon name="clipboard-check" size="sm" className="text-[var(--foreground)]" />}
          title="跨项目任务总览"
          meta="汇总各项目推进与待拍板"
          onClick={() => undefined}
        />
      </MasterListGroup>
      <MasterListGroup
        label="按项目进入任务"
        count={filteredProjects.length}
        testId="col2-global-tasks-projects"
      >
        {filteredProjects.map((proj) => {
          const attn = attentionById[proj.id];
          const needsCount = attn?.needsYouCount ?? 0;
          return (
            <MasterListRow
              key={proj.id}
              testId={`col2-global-tasks-project-${proj.id}`}
              leading={
                <span
                  aria-hidden="true"
                  className={`gs-v2-proj-badge !h-[22px] !w-[22px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                >
                  {getProjectInitial(proj)}
                </span>
              }
              title={proj.name}
              meta={GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
              trailing={
                <span className="inline-flex items-center gap-1.5">
                  {attn?.isRunning ? <StatusDot tone="success" size={6} /> : null}
                  {needsCount > 0 ? (
                    <span className="font-mono text-[11px] tabular-nums text-[var(--warning)]">
                      {needsCount}
                    </span>
                  ) : null}
                </span>
              }
              onClick={() => {
                v3?.selectSingleProjectScope(proj.id);
                v3?.enterProjectTasks(proj.id, { navigationMode: "peer" });
              }}
            />
          );
        })}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalBoardCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const subView = useAllProjectsSubView();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-board-panel"
      title="跨项目看板"
      onCollapse={onCollapse}
      searchPlaceholder="搜索视图或项目..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={
        studio?.openCreateProjectModal
          ? [
              {
                id: "create-project",
                icon: "folder-plus",
                label: "新建项目",
                testId: "col2-studio-create-project",
                onClick: () => studio.openCreateProjectModal("idea"),
              },
            ]
          : []
      }
    >
      <MasterListGroup label="全局看板与流程" testId="col2-global-board-group">
        <MasterListRow
          testId="col2-studio-tool-overview"
          active={subView.board === "overview"}
          leading={<StudioIcon name="grid-overview" size="sm" className="text-[var(--muted-foreground)]" />}
          title="全部项目总览"
          meta="跨项目脉冲与待拍板"
          trailing={
            <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
              {projects.length}
            </span>
          }
          onClick={() => {
            setAllProjectsBoardSubView("overview");
            studio?.setActiveTab("global_board", { navigationMode: "peer" });
          }}
        />
        <MasterListRow
          testId="col2-studio-tool-workflows"
          active={subView.board === "workflows"}
          leading={<StudioIcon name="git-branch" size="sm" className="text-[var(--muted-foreground)]" />}
          title="工作流编排"
          meta="自动化研发流程"
          onClick={() => {
            setAllProjectsBoardSubView("workflows");
            studio?.setActiveTab("workflows", { navigationMode: "peer" });
          }}
        />
        <MasterListRow
          testId="col2-studio-tool-studio"
          active={subView.board === "studio"}
          leading={<StudioIcon name="wand" size="sm" className="text-[var(--muted-foreground)]" />}
          title="创作工作室"
          meta="立项与创意方案"
          onClick={() => {
            setAllProjectsBoardSubView("studio");
            studio?.setActiveTab("studio", { navigationMode: "peer" });
          }}
        />
      </MasterListGroup>

      <MasterListGroup
        label="进入单项目看板"
        count={filteredProjects.length}
        testId="col2-global-board-projects"
      >
        {filteredProjects.map((proj) => (
          <MasterListRow
            key={proj.id}
            testId={`col2-global-board-project-${proj.id}`}
            leading={
              <span
                aria-hidden="true"
                className={`gs-v2-proj-badge !h-[22px] !w-[22px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
              >
                {getProjectInitial(proj)}
              </span>
            }
            title={proj.name}
            meta={GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
            onClick={() => {
              v3?.selectSingleProjectScope(proj.id);
              v3?.enterProjectBoard(proj.id, { navigationMode: "peer" });
            }}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalDocsCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-docs-panel"
      title="跨项目文档"
      count={projects.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索项目文档..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      <MasterListGroup
        label="选择项目查看文档"
        count={filteredProjects.length}
        testId="col2-global-docs-projects"
      >
        {filteredProjects.map((proj) => {
          const docCount = studio?.knowledgeCountByProject?.[proj.id];
          return (
            <MasterListRow
              key={proj.id}
              testId={`col2-global-docs-project-${proj.id}`}
              leading={
                <span
                  aria-hidden="true"
                  className={`gs-v2-proj-badge !h-[22px] !w-[22px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                >
                  {getProjectInitial(proj)}
                </span>
              }
              title={proj.name}
              meta={GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
              trailing={
                typeof docCount === "number" ? (
                  <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                    {docCount}
                  </span>
                ) : undefined
              }
              onClick={() => {
                v3?.selectSingleProjectScope(proj.id);
                studio?.openProjectView(proj.id, "knowledge", { navigationMode: "peer" });
              }}
            />
          );
        })}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalTeamCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const studio = useOptionalStudio();
  const subView = useAllProjectsSubView();
  const col2State = useStudioCol2Store();
  const [query, setQuery] = useState("");
  const [capDrilledIn, setCapDrilledIn] = useState(
    () => subView.team === "capabilities",
  );
  const [discDrilledIn, setDiscDrilledIn] = useState(
    () => subView.team === "discussions",
  );
  const canManageUsers = studio?.can?.("user_manage") ?? false;
  const canDiscuss = studio?.can?.("discuss") ?? false;
  const allSkills = studio?.skills ?? [];
  const discussions = studio?.discussions ?? [];

  const needsHost =
    (subView.team === "capabilities" && capDrilledIn) ||
    (subView.team === "discussions" && discDrilledIn);

  useEffect(() => {
    setCapDrilledIn(subView.team === "capabilities");
    setDiscDrilledIn(subView.team === "discussions");
  }, [subView.team]);

  useEffect(() => {
    if (!needsHost) return;
    return registerStudioCol2Host();
  }, [needsHost]);

  const q = query.trim().toLowerCase();

  const filteredSkills = useMemo(() => {
    return allSkills
      .filter((sk) => {
        if (!q) return true;
        const catLabel = CAPABILITY_CATEGORY_LABELS[sk.category ?? "general"] ?? "";
        return `${resolveGlobalSkillTitle(sk)} ${sk.name} ${sk.slug} ${catLabel}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.slug.localeCompare(b.slug));
  }, [allSkills, q]);

  const filteredDiscussions = useMemo(() => {
    const sorted = [...discussions].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    if (!q) return sorted;
    return sorted.filter((disc) => disc.title.toLowerCase().includes(q));
  }, [discussions, q]);

  if (subView.team === "capabilities" && capDrilledIn) {
    const activeSkillId =
      col2State.capabilitiesSelectedSkillId ??
      studio?.selectedCapabilityId ??
      filteredSkills[0]?.id ??
      null;
    return (
      <ContextualMasterListShell
        testId="col2-global-team-panel"
        title="通用能力库"
        count={filteredSkills.length}
        onCollapse={onCollapse}
        searchPlaceholder="搜索能力包..."
        searchValue={query}
        onSearchChange={setQuery}
        subStripSlot={
          <button
            type="button"
            data-testid="col2-studio-capabilities-back"
            onClick={() => setCapDrilledIn(false)}
            className="inline-flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="arrow-left" size="xs" />
            <span>返回团队与治理</span>
          </button>
        }
      >
        <MasterListGroup
          label="能力清单"
          count={filteredSkills.length}
          testId="col2-studio-cap-group-list"
        >
          {filteredSkills.length === 0 ? (
            <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
              暂无匹配能力包
            </div>
          ) : (
            filteredSkills.map((sk) => (
              <MasterListRow
                key={sk.id}
                testId={`col2-studio-cap-item-${sk.slug}`}
                active={activeSkillId === sk.id}
                leading={
                  <StudioIcon
                    name={sk.scope === "studio" ? "sparkles" : "file-code"}
                    size="sm"
                    className="text-[var(--muted-foreground)]"
                  />
                }
                title={resolveGlobalSkillTitle(sk)}
                meta={`${CAPABILITY_CATEGORY_LABELS[sk.category ?? "general"]} · ${sk.scope === "studio" ? "通用" : "专属"}`}
                onClick={() => {
                  setStudioCapabilitiesSelectedSkillId(sk.id);
                  studio?.setSelectedCapabilityId?.(sk.id);
                }}
              />
            ))
          )}
        </MasterListGroup>
      </ContextualMasterListShell>
    );
  }

  if (subView.team === "discussions" && discDrilledIn) {
    return (
      <ContextualMasterListShell
        testId="col2-global-team-panel"
        title="方案讨论室"
        count={filteredDiscussions.length}
        onCollapse={onCollapse}
        searchPlaceholder="搜索讨论主题..."
        searchValue={query}
        onSearchChange={setQuery}
        headerActions={
          canDiscuss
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
        subStripSlot={
          <button
            type="button"
            data-testid="col2-studio-discussions-back"
            onClick={() => setDiscDrilledIn(false)}
            className="inline-flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="arrow-left" size="xs" />
            <span>返回团队与治理</span>
          </button>
        }
      >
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
                  onClick={() => studio?.setSelectedDiscussionId(disc.id)}
                />
              );
            })
          )}
        </MasterListGroup>
      </ContextualMasterListShell>
    );
  }

  const visiblePlatform = GLOBAL_PLATFORM_TOOLS.filter((tool) => {
    if (tool.requiresUserManage && !canManageUsers) return false;
    return !q || `${tool.label} ${tool.desc}`.toLowerCase().includes(q);
  });
  const visibleCollab = GLOBAL_COLLAB_TOOLS.filter(
    (tool) => !q || `${tool.label} ${tool.desc}`.toLowerCase().includes(q),
  );

  const handleSelectTool = (toolId: GlobalTeamSubView) => {
    setQuery("");
    setAllProjectsTeamSubView(toolId);
    setCapDrilledIn(toolId === "capabilities");
    setDiscDrilledIn(toolId === "discussions");
    if (
      toolId === "member_templates" ||
      toolId === "capabilities" ||
      toolId === "nodes" ||
      toolId === "users"
    ) {
      studio?.setActiveTab(toolId, { navigationMode: "peer" });
    }
  };

  return (
    <ContextualMasterListShell
      testId="col2-global-team-panel"
      title="团队与治理"
      onCollapse={onCollapse}
      searchPlaceholder="搜索工作室工具..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={
        studio?.openCreateProjectModal
          ? [
              {
                id: "create-project",
                icon: "folder-plus",
                label: "新建项目",
                testId: "col2-studio-create-project",
                onClick: () => studio.openCreateProjectModal("idea"),
              },
            ]
          : []
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
          {visiblePlatform.length + visibleCollab.length} 项工具
        </span>
      }
    >
      <MasterListGroup label="团队与治理" testId="col2-studio-group-platform">
        {visiblePlatform.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={subView.team === tool.id}
            leading={
              <StudioIcon
                name={tool.icon}
                size="sm"
                className={
                  subView.team === tool.id
                    ? "text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }
              />
            }
            title={tool.label}
            meta={tool.desc}
            trailing={
              tool.id === "capabilities" ? (
                <StudioIcon name="chevron-right" size="xs" className="text-[var(--faint-foreground)]" />
              ) : undefined
            }
            onClick={() => handleSelectTool(tool.id)}
          />
        ))}
      </MasterListGroup>
      <MasterListGroup label="跨项目协作" testId="col2-studio-group-collab">
        {visibleCollab.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={subView.team === tool.id}
            leading={
              <StudioIcon
                name={tool.icon}
                size="sm"
                className={
                  subView.team === tool.id
                    ? "text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }
              />
            }
            title={tool.label}
            meta={tool.desc}
            trailing={
              tool.id === "overview" ? (
                <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                  {projects.length}
                </span>
              ) : tool.id === "discussions" ? (
                <StudioIcon name="chevron-right" size="xs" className="text-[var(--faint-foreground)]" />
              ) : undefined
            }
            onClick={() => handleSelectTool(tool.id)}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalPreviewCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse: () => void;
}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-preview-panel"
      title="跨项目预览"
      count={projects.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索要预览的项目..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      <MasterListGroup
        label="选择项目启动预览"
        count={filteredProjects.length}
        testId="col2-global-preview-projects"
      >
        {filteredProjects.map((proj) => (
          <MasterListRow
            key={proj.id}
            testId={`col2-global-preview-project-${proj.id}`}
            leading={
              <span
                aria-hidden="true"
                className={`gs-v2-proj-badge !h-[22px] !w-[22px] !rounded-[6px] !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
              >
                {getProjectInitial(proj)}
              </span>
            }
            title={proj.name}
            meta={GLOBAL_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
            onClick={() => {
              v3?.selectSingleProjectScope(proj.id);
              studio?.openProjectView(proj.id, "preview", { navigationMode: "peer" });
            }}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

const LazyInboxCol2Panel = lazyWithRetry(() =>
  import("./col2/InboxCol2Panel").then((m) => ({ default: m.InboxCol2Panel })),
);
const LazyChatCol2Panel = lazyWithRetry(() =>
  import("./col2/ChatCol2Panel").then((m) => ({ default: m.ChatCol2Panel })),
);
const LazyWorkCol2Panel = lazyWithRetry(() =>
  import("./col2/WorkCol2Panel").then((m) => ({ default: m.WorkCol2Panel })),
);
const LazyDocsCol2Panel = lazyWithRetry(() =>
  import("./col2/DocsCol2Panel").then((m) => ({ default: m.DocsCol2Panel })),
);
const LazyTeamCol2Panel = lazyWithRetry(() =>
  import("./col2/TeamCol2Panel").then((m) => ({ default: m.TeamCol2Panel })),
);
const LazyPreviewCol2Panel = lazyWithRetry(() =>
  import("./col2/PreviewCol2Panel").then((m) => ({
    default: m.PreviewCol2Panel,
  })),
);
const LazyStudioCenterCol2Panel = lazyWithRetry(() =>
  import("./col2/StudioCenterCol2Panel").then((m) => ({
    default: m.StudioCenterCol2Panel,
  })),
);
const LazySettingsCol2Panel = lazyWithRetry(() =>
  import("./col2/SettingsCol2Panel").then((m) => ({
    default: m.SettingsCol2Panel,
  })),
);

interface Col2RestoreClaimContextValue {
  hasInlineRestore: boolean;
  registerInline: () => () => void;
}

const Col2RestoreClaimContext = createContext<Col2RestoreClaimContextValue | null>(
  null,
);

export function Col2RestoreSlotProvider({ children }: { children: ReactNode }) {
  const [inlineCount, setInlineCount] = useState(0);
  const registerInline = useCallback(() => {
    setInlineCount((c) => c + 1);
    return () => {
      setInlineCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const value = useMemo<Col2RestoreClaimContextValue>(
    () => ({ hasInlineRestore: inlineCount > 0, registerInline }),
    [inlineCount, registerInline],
  );

  return (
    <Col2RestoreClaimContext.Provider value={value}>
      {children}
    </Col2RestoreClaimContext.Provider>
  );
}

export function Col2RestoreFallbackMarker({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const claimCtx = useContext(Col2RestoreClaimContext);
  const studio = useOptionalStudio();
  const col2Open = studio?.col2Open ?? true;
  const fallbackActive = !col2Open && !claimCtx?.hasInlineRestore;
  return (
    <div
      data-col2-restore-fallback={fallbackActive ? "true" : "false"}
      className={className}
    >
      {children}
    </div>
  );
}

export interface Col2RestoreTriggerProps {
  slotMode?: "inline" | "shell-fallback";
  className?: string;
}

/**
 * Displays the [◧] restore trigger at the far left of Col 3 header whenever Col 2 is collapsed.
 * Coordinates inline PageHeader/WorkspaceOutlet instances with AppShell's shell-fallback slot.
 */
export function Col2RestoreTrigger({
  slotMode = "inline",
  className = "",
}: Col2RestoreTriggerProps) {
  const claimCtx = useContext(Col2RestoreClaimContext);
  const studio = useOptionalStudio();
  const col2Open = studio?.col2Open ?? true;

  useLayoutEffect(() => {
    if (slotMode !== "inline" || !claimCtx || col2Open) return;
    return claimCtx.registerInline();
  }, [claimCtx, col2Open, slotMode]);

  if (col2Open) return null;
  if (slotMode === "shell-fallback" && claimCtx?.hasInlineRestore) return null;

  const cleanClassName = className
    .split(/\s+/)
    .filter((tok) => tok && tok !== "hidden" && tok !== "lg:inline-flex")
    .join(" ");

  return (
    <span
      className={`hidden lg:inline-flex shrink-0 items-center gap-1.5 ${cleanClassName}`.trim()}
    >
      <IconActionButton
        icon="panel-left-open"
        label="展开列表栏"
        tooltip="展开列表栏"
        shortcut={formatCol2ToggleShortcut()}
        testId="col3-restore-col2-btn"
        tooltipPlacement="bottom"
        onClick={() => studio?.setCol2Open(true)}
      />
      <span aria-hidden="true" className="gs-header-utility-divider" />
    </span>
  );
}

export interface Col2DomainHostProps {
  settingsSearchQuery: string;
  onSettingsSearchQueryChange: (next: string) => void;
  onOpenCreateGroup?: () => void;
  onOpenAddMember?: (projectId: string) => void;
  pendingProposalsCount?: number;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  isResizing?: boolean;
}

/**
 * 3+1 Col 2 Unified Contextual Master List Host (260px default, 220..320px resize, collapsible to 0px).
 * Switches cleanly across the 8 disjoint Wave 2 slot components under ./col2/.
 */
export function Col2DomainHost({
  settingsSearchQuery,
  onSettingsSearchQueryChange,
  onOpenCreateGroup,
  onOpenAddMember,
  pendingProposalsCount = 0,
  onResizeStart,
  onResizeEnd,
  isResizing = false,
}: Col2DomainHostProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const isMacDesktop = isMacDesktopPlatform();

  if (!studio || !studio.col2Open) {
    return null;
  }

  const projects = studio.projects ?? [];
  const selectedProjectId = studio.selectedProjectId ?? "all";
  const project =
    selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null
      : projects[0] ?? null;
  const projectId = project?.id ?? null;

  const activeDomain: ActiveDomainV5 =
    v3?.activeDomain ??
    deriveActiveDomain(studio.activeTab, studio.projectViewMode);
  const isAllScope = Boolean(v3?.isAllProjectsScope);
  const effectiveDomain = isAllScope
    ? resolveRailDomain(activeDomain, studio.activeTab)
    : activeDomain;

  const handleCollapse = () => studio.setCol2Open(false);
  const commonProps = { projectId, project, onCollapse: handleCollapse };

  const renderPanel = () => {
    if (isAllScope && effectiveDomain !== "settings" && effectiveDomain !== "inbox") {
      switch (effectiveDomain) {
        case "comm":
          return <GlobalCommCol2Panel projects={projects} onCollapse={handleCollapse} />;
        case "tasks":
          return <GlobalTasksCol2Panel projects={projects} onCollapse={handleCollapse} />;
        case "board":
          return <GlobalBoardCol2Panel projects={projects} onCollapse={handleCollapse} />;
        case "docs":
          return <GlobalDocsCol2Panel projects={projects} onCollapse={handleCollapse} />;
        case "team":
          return <GlobalTeamCol2Panel projects={projects} onCollapse={handleCollapse} />;
        case "preview":
          return <GlobalPreviewCol2Panel projects={projects} onCollapse={handleCollapse} />;
      }
    }
    switch (activeDomain) {
      case "inbox":
        return <LazyInboxCol2Panel {...commonProps} />;
      case "comm":
        return (
          <LazyChatCol2Panel
            {...commonProps}
            onOpenCreateGroup={onOpenCreateGroup}
          />
        );
      case "work":
      case "tasks":
      case "board":
        return <LazyWorkCol2Panel {...commonProps} />;
      case "docs":
        return <LazyDocsCol2Panel {...commonProps} />;
      case "team":
        return (
          <LazyTeamCol2Panel
            {...commonProps}
            onOpenAddMember={onOpenAddMember}
            pendingProposalsCount={pendingProposalsCount}
          />
        );
      case "preview":
        return <LazyPreviewCol2Panel {...commonProps} />;
      case "studio":
        return (
          <LazyStudioCenterCol2Panel
            {...commonProps}
            onCreateProject={() => studio.openCreateProjectModal("idea")}
          />
        );
      case "settings":
        return (
          <LazySettingsCol2Panel
            {...commonProps}
            searchQuery={settingsSearchQuery}
            onSearchQueryChange={onSettingsSearchQueryChange}
          />
        );
    }
  };

  return (
    <section
      data-testid="col2-domain-host"
      data-v5-col2="true"
      data-3plus1-col="2"
      data-domain={effectiveDomain}
      data-resizing={isResizing ? "true" : "false"}
      data-mac-inset={isMacDesktop ? "true" : "false"}
      aria-label="上下文列表栏"
      style={{ "--gs-v5-col2-w": `${studio.effectiveCol2Width}px` } as CSSProperties}
      className="gs-v5-col2 relative flex h-full shrink-0 flex-col min-h-0 overflow-hidden"
    >
      {isMacDesktop ? (
        <div
          data-testid="col2-mac-traffic-light-inset"
          data-tauri-drag-region
          className="h-[var(--gs-mac-traffic-light-inset,36px)] w-full shrink-0"
        />
      ) : null}
      <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
        {renderPanel()}
      </Suspense>
      <PanelResizeHandle
        side="left"
        testId="left-sidebar-resize-handle"
        ariaLabel="调整列表栏宽度"
        width={studio.effectiveCol2Width}
        minWidth={MIN_COL2_WIDTH}
        maxWidth={studio.col2MaxAllowed}
        defaultWidth={DEFAULT_COL2_WIDTH}
        onWidthChange={studio.setCol2Width}
        onReset={studio.resetCol2Width}
        onResizeStart={onResizeStart}
        onResizeEnd={onResizeEnd}
      />
    </section>
  );
}
