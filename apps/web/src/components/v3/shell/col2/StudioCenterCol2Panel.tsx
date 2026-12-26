import { useEffect, useMemo, useRef, useState } from "react";
import {
  DISCUSSION_STATUS_LABELS,
  formatTimeShort,
} from "../../../../lib/format";
import { useOptionalStudio } from "../../../../lib/store";
import {
  requestOpenCreateDiscussion,
  setStudioDiscussionFilter,
  setStudioDiscussionSearch,
  setStudioDiscussionsDrilledIn,
  useStudioCol2Store,
  type StudioDiscussionFilter,
} from "../../../../lib/v3/studio-col2-store";
import {
  useOptionalWorkspaceV3,
  type StudioToolV5,
} from "../../../../lib/v3/workspace-context";
import type { GlobalOverviewFilter } from "../../../../lib/v3/workspace-state";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import { getProjectBadgeToneClass } from "../ProjectSwitcherPopover";
import { getProjectMonogram } from "../PrimaryIconRail";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { StudioCenterCol2PanelProps } from "./types";

interface StudioToolItemSpec {
  id: StudioToolV5;
  label: string;
  desc: string;
  icon: StudioIconName;
  requiresUserManage?: boolean;
}

const COLLAB_TOOLS: ReadonlyArray<StudioToolItemSpec> = [
  { id: "overview", label: "全部项目总览", desc: "跨项目脉冲与待拍板", icon: "grid-overview" },
  { id: "global_chat", label: "全局调度", desc: "跨项目总管对话", icon: "sparkles" },
  { id: "studio", label: "创作工作室", desc: "立项与创意方案", icon: "wand" },
  { id: "discussions", label: "方案讨论室", desc: "跨成员方案讨论", icon: "lightbulb" },
];

const PLATFORM_TOOLS: ReadonlyArray<StudioToolItemSpec> = [
  { id: "workflows", label: "工作流编排", desc: "自动化研发流程", icon: "git-branch" },
  { id: "capabilities", label: "通用能力库", desc: "全局 Skills 与工具包", icon: "blocks" },
  { id: "member_templates", label: "角色模板库", desc: "机器人岗位模板", icon: "users" },
  { id: "nodes", label: "节点与治理", desc: "Runner 与算力节点", icon: "server" },
  {
    id: "users",
    label: "用户与权限",
    desc: "RBAC 访问控制",
    icon: "shield",
    requiresUserManage: true,
  },
];

const GLOBAL_FILTER_OPTIONS: ReadonlyArray<{
  value: GlobalOverviewFilter;
  label: string;
}> = [
  { value: "all", label: "全部视图" },
  { value: "attention", label: "需关注" },
  { value: "running", label: "运行中" },
  { value: "needs_you", label: "待我拍板" },
];

const DISCUSSION_FILTER_OPTIONS: ReadonlyArray<{
  value: StudioDiscussionFilter;
  label: string;
}> = [
  { value: "all", label: "全部讨论" },
  { value: "active", label: "进行中" },
  { value: "running", label: "AI 回复中" },
  { value: "promoted", label: "已转化" },
];

/**
 * Wave 2 T5: Studio Center Col 2 panel.
 * - Default mode: 2 clean groups exposing all 9 cross-project tools (incl. rescued 通用能力库).
 * - In-place drill-down mode: Discussions list replacing the old nested gs-discussions-grid sidebar.
 */
export function StudioCenterCol2Panel({
  onCollapse,
  onCreateProject,
}: StudioCenterCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const col2State = useStudioCol2Store();
  const [query, setQuery] = useState("");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [discFilterMenuOpen, setDiscFilterMenuOpen] = useState(false);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const discFilterBtnRef = useRef<HTMLButtonElement | null>(null);

  const projects = studio?.projects ?? [];
  const discussions = studio?.discussions ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const selectedDiscussionId = studio?.selectedDiscussionId ?? null;
  const attentionById = v3?.projectAttentionById ?? {};
  const canManageUsers = studio?.can?.("user_manage") ?? false;
  const canDiscuss = studio?.can?.("discuss") ?? false;
  const activeTool: StudioToolV5 = v3?.studioTool ?? "overview";
  const globalFilter: GlobalOverviewFilter = v3?.globalFilter ?? "all";

  const didInitRef = useRef(false);
  const prevToolRef = useRef<StudioToolV5>(activeTool);
  useEffect(() => {
    if (!didInitRef.current) {
      didInitRef.current = true;
      prevToolRef.current = activeTool;
      if (activeTool === "discussions") {
        setStudioDiscussionsDrilledIn(true);
      } else {
        setStudioDiscussionsDrilledIn(false);
      }
      return;
    }
    const prev = prevToolRef.current;
    prevToolRef.current = activeTool;
    if (activeTool === "discussions" && prev !== "discussions") {
      setStudioDiscussionsDrilledIn(true);
    } else if (activeTool !== "discussions" && prev === "discussions") {
      setStudioDiscussionsDrilledIn(false);
    }
  }, [activeTool]);

  const showDiscussionsDrillDown =
    activeTool === "discussions" && col2State.discussionsDrilledIn;

  const projectScopedDiscussions = useMemo(() => {
    const base =
      selectedProjectId === "all"
        ? discussions
        : discussions.filter(
            (d) => d.projectId === selectedProjectId || d.projectId === null,
          );
    return [...base].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }, [discussions, selectedProjectId]);

  const filteredDiscussions = useMemo(() => {
    const dq = col2State.discussionSearch.trim().toLowerCase();
    return projectScopedDiscussions.filter((disc) => {
      if (col2State.discussionFilter === "running" && !disc.activeRunId) {
        return false;
      }
      if (
        col2State.discussionFilter === "promoted" &&
        !disc.promotedTaskId &&
        !disc.promotedWorkflowRunId
      ) {
        return false;
      }
      if (
        col2State.discussionFilter === "active" &&
        (disc.promotedTaskId || disc.promotedWorkflowRunId)
      ) {
        return false;
      }
      if (!dq) return true;
      const projName = disc.projectId
        ? projects.find((p) => p.id === disc.projectId)?.name ?? ""
        : "跨项目脑暴";
      return `${disc.title} ${projName}`.toLowerCase().includes(dq);
    });
  }, [
    col2State.discussionFilter,
    col2State.discussionSearch,
    projectScopedDiscussions,
    projects,
  ]);

  const activeDiscussionId =
    selectedDiscussionId &&
    projectScopedDiscussions.some((d) => d.id === selectedDiscussionId)
      ? selectedDiscussionId
      : (projectScopedDiscussions[0]?.id ?? null);

  const q = query.trim().toLowerCase();

  const visibleCollabTools = useMemo(
    () =>
      COLLAB_TOOLS.filter(
        (t) => !q || `${t.label} ${t.desc}`.toLowerCase().includes(q),
      ),
    [q],
  );

  const visiblePlatformTools = useMemo(
    () =>
      PLATFORM_TOOLS.filter((t) => {
        if (t.requiresUserManage && !canManageUsers) return false;
        if (!q) return true;
        return `${t.label} ${t.desc}`.toLowerCase().includes(q);
      }),
    [canManageUsers, q],
  );

  const matchedProjects = useMemo(() => {
    if (!q) return [];
    return projects.filter((p) =>
      `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
    );
  }, [projects, q]);

  const visibleToolsCount =
    visibleCollabTools.length + visiblePlatformTools.length;

  const selectTool = (tool: StudioToolV5) => {
    if (tool === "discussions") {
      setStudioDiscussionsDrilledIn(true);
    } else {
      setStudioDiscussionsDrilledIn(false);
    }
    if (v3?.setStudioTool) {
      v3.setStudioTool(tool);
    } else {
      studio?.setActiveTab(tool === "overview" ? "global_board" : tool, {
        navigationMode: "peer",
      });
    }
  };

  if (showDiscussionsDrillDown) {
    const activeDiscFilterLabel =
      DISCUSSION_FILTER_OPTIONS.find(
        (opt) => opt.value === col2State.discussionFilter,
      )?.label ?? "全部讨论";

    return (
      <div
        data-col2-mode="discussions"
        className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      >
        <ContextualMasterListShell
          testId="col2-studio-panel"
          title="方案讨论室"
          count={filteredDiscussions.length}
          onCollapse={onCollapse}
          searchPlaceholder="搜索讨论主题或项目..."
          searchValue={col2State.discussionSearch}
          onSearchChange={setStudioDiscussionSearch}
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
          headerActionsExtra={
            <>
              <IconActionButton
                ref={discFilterBtnRef}
                icon="list-filter"
                label="筛选讨论"
                testId="col2-discussions-filter-btn"
                active={col2State.discussionFilter !== "all"}
                tooltipPlacement="bottom"
                aria-haspopup="menu"
                aria-expanded={discFilterMenuOpen}
                onClick={() => setDiscFilterMenuOpen((v) => !v)}
              />
              <Menu
                open={discFilterMenuOpen}
                anchorRef={discFilterBtnRef}
                align="end"
                ariaLabel="筛选讨论列表"
                testId="col2-discussions-filter-menu"
                onClose={() => setDiscFilterMenuOpen(false)}
                ignoreOutsideRefs={[discFilterBtnRef]}
                items={DISCUSSION_FILTER_OPTIONS.map((opt) => ({
                  id: opt.value,
                  label: opt.label,
                  checked: col2State.discussionFilter === opt.value,
                  testId: `col2-discussions-filter-option-${opt.value}`,
                  onSelect: () => {
                    setStudioDiscussionFilter(opt.value);
                    setDiscFilterMenuOpen(false);
                  },
                }))}
              />
            </>
          }
          subStripSlot={
            <button
              type="button"
              data-testid="col2-studio-discussions-back"
              onClick={() => setStudioDiscussionsDrilledIn(false)}
              className="inline-flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="arrow-left" size="xs" />
              <span>返回工作室中心</span>
            </button>
          }
          filterSlot={
            <FilterTrigger
              label={activeDiscFilterLabel}
              active={col2State.discussionFilter !== "all"}
              testId="col2-discussions-filter-toggle"
              onClick={() => setDiscFilterMenuOpen((v) => !v)}
            />
          }
          sortSlot={
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
              最近更新
              <StudioIcon name="arrow-down" size="xs" />
            </span>
          }
        >
          <MasterListGroup
            label="讨论列表"
            count={filteredDiscussions.length}
            testId="col2-studio-discussions-list"
          >
            {filteredDiscussions.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-[12px] text-[var(--faint-foreground)]">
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
                    active={activeDiscussionId === disc.id}
                    title={disc.title}
                    meta={
                      <>
                        <span className="min-w-0 truncate">{projName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 tabular-nums">
                          {formatTimeShort(disc.updatedAt)}
                        </span>
                      </>
                    }
                    trailing={
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
                        {disc.activeRunId ? (
                          <StatusDot tone="success" size={5} pulse />
                        ) : null}
                        <span className="truncate">{statusLabel}</span>
                      </span>
                    }
                    onClick={() => studio?.setSelectedDiscussionId(disc.id)}
                  />
                );
              })
            )}
          </MasterListGroup>
        </ContextualMasterListShell>
      </div>
    );
  }

  const activeGlobalFilterLabel =
    GLOBAL_FILTER_OPTIONS.find((opt) => opt.value === globalFilter)?.label ??
    "全部视图";

  return (
    <ContextualMasterListShell
      testId="col2-studio-panel"
      title="工作室中心"
      onCollapse={onCollapse}
      searchPlaceholder="搜索工作室工具或项目..."
      searchValue={query}
      onSearchChange={setQuery}
      headerActions={
        onCreateProject
          ? [
              {
                id: "create-project",
                icon: "folder-plus",
                label: "新建项目",
                testId: "col2-studio-create-project",
                onClick: onCreateProject,
              },
            ]
          : []
      }
      headerActionsExtra={
        <>
          <IconActionButton
            ref={filterBtnRef}
            icon="list-filter"
            label="筛选全局视图"
            testId="col2-studio-list-filter"
            active={globalFilter !== "all"}
            tooltipPlacement="bottom"
            aria-haspopup="menu"
            aria-expanded={filterMenuOpen}
            onClick={() => setFilterMenuOpen((v) => !v)}
          />
          <Menu
            open={filterMenuOpen}
            anchorRef={filterBtnRef}
            align="end"
            ariaLabel="筛选全部项目视图"
            testId="col2-studio-filter-menu"
            onClose={() => setFilterMenuOpen(false)}
            ignoreOutsideRefs={[filterBtnRef]}
            items={GLOBAL_FILTER_OPTIONS.map((opt) => ({
              id: opt.value,
              label: opt.label,
              checked: globalFilter === opt.value,
              testId: `col2-studio-filter-option-${opt.value}`,
              onSelect: () => {
                v3?.setGlobalFilter(opt.value);
                setFilterMenuOpen(false);
              },
            }))}
          />
        </>
      }
      filterSlot={
        <FilterTrigger
          label={activeGlobalFilterLabel}
          active={globalFilter !== "all"}
          testId="col2-studio-filter-toggle"
          onClick={() => setFilterMenuOpen((v) => !v)}
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
          {visibleToolsCount} 项工具
        </span>
      }
    >
      <MasterListGroup label="跨项目协作" testId="col2-studio-group-collab">
        {visibleCollabTools.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={activeTool === tool.id}
            leading={
              <StudioIcon
                name={tool.icon}
                size="sm"
                className={
                  activeTool === tool.id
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
                <span className="inline-flex items-center gap-0.5 text-[var(--faint-foreground)]">
                  {projectScopedDiscussions.length > 0 ? (
                    <span className="font-mono text-[11px] tabular-nums">
                      {projectScopedDiscussions.length}
                    </span>
                  ) : null}
                  <StudioIcon name="chevron-right" size="xs" />
                </span>
              ) : undefined
            }
            onClick={() => selectTool(tool.id)}
          />
        ))}
      </MasterListGroup>

      <MasterListGroup label="平台与治理" testId="col2-studio-group-platform">
        {visiblePlatformTools.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={activeTool === tool.id}
            leading={
              <StudioIcon
                name={tool.icon}
                size="sm"
                className={
                  activeTool === tool.id
                    ? "text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)]"
                }
              />
            }
            title={tool.label}
            meta={tool.desc}
            onClick={() => selectTool(tool.id)}
          />
        ))}
      </MasterListGroup>

      {q && matchedProjects.length > 0 ? (
        <MasterListGroup
          label="匹配项目"
          count={matchedProjects.length}
          testId="col2-studio-group-projects"
        >
          {matchedProjects.map((proj) => {
            const attn = attentionById[proj.id];
            const needsCount = attn?.needsYouCount ?? 0;
            return (
              <MasterListRow
                key={proj.id}
                testId={`col2-studio-project-${proj.id}`}
                active={
                  studio?.selectedProjectId === proj.id &&
                  activeTool === "overview"
                }
                leading={
                  <span
                    aria-hidden="true"
                    data-initial={getProjectMonogram(proj)}
                    className={`gs-v2-proj-badge !h-[22px] !w-[22px] !text-[11px] !rounded-[6px] ${getProjectBadgeToneClass(proj.id)}`}
                  />
                }
                title={proj.name}
                trailing={
                  <span className="inline-flex items-center gap-1.5">
                    {attn?.isRunning ? <StatusDot tone="success" size={6} /> : null}
                    {needsCount > 0 ? (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                        {needsCount}
                      </span>
                    ) : null}
                  </span>
                }
                onClick={() => {
                  if (v3?.enterProjectBoard) {
                    v3.enterProjectBoard(proj.id, { navigationMode: "drill" });
                  } else {
                    studio?.openProjectView(proj.id, "overview", {
                      navigationMode: "drill",
                    });
                  }
                }}
              />
            );
          })}
        </MasterListGroup>
      ) : null}
    </ContextualMasterListShell>
  );
}
