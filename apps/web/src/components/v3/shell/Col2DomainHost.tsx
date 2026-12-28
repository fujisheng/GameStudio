import {
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Project, Skill } from "@gamestudio/protocol";
import {
  GLOBAL_TEAM_TOOLS,
  PROJECT_ENGINE_LABELS,
  deriveActiveDomainFromRoute,
  getVisibleGlobalTeamTools,
  isFullWidthNoCol2Route,
  isGlobalTeamTab,
  resolveActiveGlobalTeamTool,
  resolveRailDomainFromRoute,
  type ActiveDomainV5,
  type RailDomainId,
} from "../../../lib/domains/domain-registry";
import {
  DEFAULT_COL2_WIDTH,
  MIN_COL2_WIDTH,
  type StudioTab,
} from "../../../lib/store";
import {
  useOptionalStudioAuth,
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
  useOptionalStudioThemeLayout,
} from "../../../lib/stores/contexts";
import { CAPABILITY_CATEGORY_LABELS } from "../../../lib/format";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import {
  registerStudioCol2Host,
  setStudioCapabilitiesSelectedSkillId,
  useStudioCol2Store,
} from "../../../lib/v3/studio-col2-store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  resetAllProjectsInlineStateForTests,
  setAllProjectsBoardSubView,
  setAllProjectsCommSubView,
  setAllProjectsTeamSubView,
  setGlobalBoardProjectFilter,
  useAllProjectsSubView,
  type AllProjectsSubViewSnapshot,
  type GlobalBoardSubView,
  type GlobalCommSubView,
  type GlobalTeamSubView,
  type WorkspaceScope,
} from "../../../lib/v3/workspace-scope";
import { isMacDesktopPlatform } from "../../../lib/runtime";
import { StudioIcon } from "../../icons";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "./ContextualMasterListShell";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
  resetCreatorStudioOpenForTests,
  useCreatorStudioOpen,
} from "./ProjectSwitcherPopover";

export type {
  AllProjectsSubViewSnapshot,
  GlobalBoardSubView,
  GlobalCommSubView,
  GlobalTeamSubView,
};
export {
  setAllProjectsBoardSubView,
  setAllProjectsCommSubView,
  setAllProjectsTeamSubView,
  useAllProjectsSubView,
};

export type InboxCategoryFilter =
  | "all"
  | "decisions"
  | "deliveries"
  | "alerts"
  | "read_history";

export function resetAllProjectsSubViewForTests(): void {
  resetCreatorStudioOpenForTests();
  resetAllProjectsInlineStateForTests();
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

export const resolveRailDomain: (
  activeDomain: ActiveDomainV5,
  activeTab: StudioTab,
) => Exclude<ActiveDomainV5, "work" | "studio"> = resolveRailDomainFromRoute;

export const isFullWidthNoCol2View = isFullWidthNoCol2Route;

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

function GlobalBoardCol2Panel({
  projects,
  onCollapse,
}: {
  projects: ReadonlyArray<Project>;
  onCollapse?: () => void;
}) {
  const nav = useOptionalStudioNavigation();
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
        nav?.openCreateProjectModal
          ? [
              {
                id: "create-project",
                icon: "folder-plus",
                label: "新建项目",
                testId: "col2-studio-create-project",
                onClick: () => nav.openCreateProjectModal("idea"),
              },
            ]
          : []
      }
    >
      <MasterListGroup label="全局看板" testId="col2-global-board-group">
        <MasterListRow
          testId="col2-studio-tool-overview"
          active={subView.board !== "cross_board"}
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
            nav?.setActiveTab("global_board", { navigationMode: "peer" });
          }}
        />
        <MasterListRow
          testId="col2-studio-tool-cross_board"
          active={subView.board === "cross_board"}
          leading={<StudioIcon name="kanban" size="sm" className="text-[var(--muted-foreground)]" />}
          title="跨项目看板"
          meta="看板 / 列表 / 甘特 / 依赖"
          onClick={() => {
            setGlobalBoardProjectFilter("all");
            setAllProjectsBoardSubView("cross_board");
            nav?.setActiveTab("global_board", { navigationMode: "peer" });
          }}
        />
      </MasterListGroup>

      <MasterListGroup
        label="按项目筛选看板"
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
                data-avatar-shape="circle"
                style={{ borderRadius: "9999px" }}
                className={`gs-v2-proj-badge !h-[22px] !w-[22px] rounded-full !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
              >
                {getProjectInitial(proj)}
              </span>
            }
            title={proj.name}
            meta={PROJECT_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
            onClick={() => {
              setGlobalBoardProjectFilter(proj.id);
              setAllProjectsBoardSubView("cross_board");
              nav?.setActiveTab("global_board", { navigationMode: "peer" });
            }}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

function GlobalTeamCol2Panel({
  onCollapse,
}: {
  onCollapse?: () => void;
}) {
  const auth = useOptionalStudioAuth();
  const nav = useOptionalStudioNavigation();
  const data = useOptionalStudioDataCaches();
  const subView = useAllProjectsSubView();
  const col2State = useStudioCol2Store();
  const [query, setQuery] = useState("");
  const [capDrilledIn, setCapDrilledIn] = useState(
    () => subView.team === "capabilities",
  );
  const canManageUsers = auth?.can?.("user_manage") ?? false;
  const allSkills = data?.skills ?? [];

  const needsHost = subView.team === "capabilities" && capDrilledIn;

  useEffect(() => {
    setCapDrilledIn(subView.team === "capabilities");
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

  if (subView.team === "capabilities" && capDrilledIn) {
    const activeSkillId =
      col2State.capabilitiesSelectedSkillId ??
      nav?.selectedCapabilityId ??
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
                  nav?.setSelectedCapabilityId?.(sk.id);
                }}
              />
            ))
          )}
        </MasterListGroup>
      </ContextualMasterListShell>
    );
  }

  const visiblePlatform = getVisibleGlobalTeamTools(canManageUsers).filter(
    (tool) => !q || `${tool.label} ${tool.desc}`.toLowerCase().includes(q),
  );

  const activeTeamTool: GlobalTeamSubView = resolveActiveGlobalTeamTool(
    subView.team,
    canManageUsers,
  );

  const handleSelectTool = (toolId: GlobalTeamSubView) => {
    setQuery("");
    setAllProjectsTeamSubView(toolId);
    setCapDrilledIn(toolId === "capabilities");
    if (isGlobalTeamTab(toolId)) {
      nav?.setActiveTab(toolId, { navigationMode: "peer" });
    }
  };

  void GLOBAL_TEAM_TOOLS;

  return (
    <ContextualMasterListShell
      testId="col2-global-team-panel"
      title="团队与治理"
      onCollapse={onCollapse}
      searchPlaceholder="搜索治理工具..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={
        nav?.openCreateProjectModal
          ? [
              {
                id: "create-project",
                icon: "folder-plus",
                label: "新建项目",
                testId: "col2-studio-create-project",
                onClick: () => nav.openCreateProjectModal("idea"),
              },
            ]
          : []
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
          {visiblePlatform.length} 项工具
        </span>
      }
    >
      <MasterListGroup label="团队与治理" testId="col2-studio-group-platform">
        {visiblePlatform.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={activeTeamTool === tool.id}
            leading={
              <StudioIcon
                name={tool.icon}
                size="sm"
                className={
                  activeTeamTool === tool.id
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
    </ContextualMasterListShell>
  );
}

const LazyGlobalCommCol2Panel = lazyWithRetry(() =>
  import("../global/GlobalCommCol2Panel").then((m) => ({
    default: m.GlobalCommCol2Panel,
  })),
);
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
 * 3+1 Col 2 Unified Contextual Master List Host (260px default, 220..320px resize, R5 non-collapsible).
 * Declaratively maps the 7 locked RailDomainIds plus studio/settings to ./col2/ slots.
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
  const nav = useOptionalStudioNavigation();
  const data = useOptionalStudioDataCaches();
  const themeLayout = useOptionalStudioThemeLayout();
  const v3 = useOptionalWorkspaceV3();
  const creatorStudioOpen = useCreatorStudioOpen();
  const isMacDesktop = isMacDesktopPlatform();

  const activeDomain: ActiveDomainV5 =
    v3?.activeDomain ??
    deriveActiveDomainFromRoute(
      nav?.activeTab ?? "global_board",
      nav?.projectViewMode ?? "board",
    );
  const isAllScope = Boolean(v3?.isAllProjectsScope);

  if (
    !nav ||
    !themeLayout ||
    isFullWidthNoCol2Route({
      creatorStudioOpen,
      activeTab: nav.activeTab,
      isAllScope,
      activeDomain,
    })
  ) {
    return null;
  }

  const projects = data?.projects ?? [];
  const selectedProjectId = nav.selectedProjectId ?? "all";
  const project =
    selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null
      : projects[0] ?? null;
  const projectId = project?.id ?? null;

  const effectiveDomain = isAllScope
    ? resolveRailDomain(activeDomain, nav.activeTab)
    : activeDomain;

  const commonProps = { projectId, project };

  const renderPanel = () => {
    const scope: WorkspaceScope = isAllScope
      ? { kind: "all" }
      : { kind: "project", projectId: projectId ?? "" };

    const allProjectsRenderers: Partial<Record<RailDomainId, () => ReactNode>> = {
      comm: () => <LazyGlobalCommCol2Panel projects={projects} />,
      tasks: () => <LazyWorkCol2Panel {...commonProps} scope={scope} />,
      board: () => <GlobalBoardCol2Panel projects={projects} />,
      docs: () => <LazyDocsCol2Panel {...commonProps} scope={scope} />,
      team: () => <GlobalTeamCol2Panel />,
      preview: () => <LazyPreviewCol2Panel {...commonProps} scope={scope} />,
    };

    if (
      isAllScope &&
      effectiveDomain !== "settings" &&
      effectiveDomain !== "inbox" &&
      effectiveDomain !== "work" &&
      effectiveDomain !== "studio"
    ) {
      const renderAll = allProjectsRenderers[effectiveDomain];
      if (renderAll) return renderAll();
    }

    const domainRenderers: Record<ActiveDomainV5, () => ReactNode> = {
      inbox: () => <LazyInboxCol2Panel {...commonProps} />,
      comm: () => (
        <LazyChatCol2Panel
          {...commonProps}
          onOpenCreateGroup={onOpenCreateGroup}
        />
      ),
      work: () => <LazyWorkCol2Panel {...commonProps} scope={scope} />,
      tasks: () => <LazyWorkCol2Panel {...commonProps} scope={scope} />,
      board: () => <LazyWorkCol2Panel {...commonProps} scope={scope} />,
      docs: () => <LazyDocsCol2Panel {...commonProps} scope={scope} />,
      team: () => (
        <LazyTeamCol2Panel
          {...commonProps}
          onOpenAddMember={onOpenAddMember}
          pendingProposalsCount={pendingProposalsCount}
        />
      ),
      preview: () => <LazyPreviewCol2Panel {...commonProps} scope={scope} />,
      studio: () => (
        <LazyStudioCenterCol2Panel
          {...commonProps}
          onCreateProject={() => nav.openCreateProjectModal("idea")}
        />
      ),
      settings: () => (
        <LazySettingsCol2Panel
          {...commonProps}
          searchQuery={settingsSearchQuery}
          onSearchQueryChange={onSettingsSearchQueryChange}
        />
      ),
    };

    return domainRenderers[activeDomain]();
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
      style={{ "--gs-v5-col2-w": `${themeLayout.effectiveCol2Width}px` } as CSSProperties}
      className="gs-v5-col2 relative flex h-full shrink-0 flex-col min-h-0 overflow-visible"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
      </div>
      <PanelResizeHandle
        side="left"
        testId="left-sidebar-resize-handle"
        ariaLabel="调整列表栏宽度"
        width={themeLayout.effectiveCol2Width}
        minWidth={MIN_COL2_WIDTH}
        maxWidth={themeLayout.col2MaxAllowed}
        defaultWidth={DEFAULT_COL2_WIDTH}
        onWidthChange={themeLayout.setCol2Width}
        onReset={themeLayout.resetCol2Width}
        onResizeStart={onResizeStart}
        onResizeEnd={onResizeEnd}
      />
    </section>
  );
}
