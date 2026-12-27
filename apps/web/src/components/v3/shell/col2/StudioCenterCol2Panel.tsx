import { useEffect, useMemo, useRef, useState } from "react";
import type { CapabilityCategory, Skill } from "@gamestudio/protocol";
import {
  CAPABILITY_CATEGORY_LABELS,
  DISCUSSION_STATUS_LABELS,
  formatTimeShort,
} from "../../../../lib/format";
import { useOptionalStudio } from "../../../../lib/store";
import {
  registerStudioCol2Host,
  requestOpenCreateDiscussion,
  setStudioCapabilitiesCategory,
  setStudioCapabilitiesDrilledIn,
  setStudioCapabilitiesScope,
  setStudioCapabilitiesSearch,
  setStudioCapabilitiesSelectedSkillId,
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
  { id: "studio", label: "创意工作室", desc: "立项与创意方案", icon: "wand" },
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

const CAPABILITY_CATEGORY_ORDER: ReadonlyArray<CapabilityCategory> = [
  "design",
  "art",
  "config",
  "engineering",
  "qa",
  "workflow",
  "general",
];

const CAPABILITY_CATEGORY_RANK: Readonly<Record<CapabilityCategory, number>> =
  Object.fromEntries(
    CAPABILITY_CATEGORY_ORDER.map((cat, idx) => [cat, idx]),
  ) as Record<CapabilityCategory, number>;

function resolveDisplaySkillTitle(
  sk: Pick<Skill, "name" | "slug" | "contentMd">,
): string {
  const rawName = (sk.name ?? "").trim();
  const isSlugLike =
    !rawName ||
    rawName === sk.slug ||
    /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(rawName);
  if (!isSlugLike) {
    return rawName;
  }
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

/**
 * Wave 2 T5 + Wave 3 polish: Studio Center Col 2 panel.
 * - Default mode: 2 clean groups exposing all 9 cross-project tools (incl. rescued 通用能力库).
 * - In-place drill-down modes: Discussions list (replaces gs-discussions-grid) and
 *   Studio Capabilities categories/skills (replaces nested gs-split-grid inside Col 3).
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
  const [capFilterMenuOpen, setCapFilterMenuOpen] = useState(false);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const discFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const capFilterBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return registerStudioCol2Host();
  }, []);

  const projects = studio?.projects ?? [];
  const discussions = studio?.discussions ?? [];
  const allSkills = studio?.skills ?? [];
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
      setStudioDiscussionsDrilledIn(activeTool === "discussions");
      setStudioCapabilitiesDrilledIn(activeTool === "capabilities");
      return;
    }
    const prev = prevToolRef.current;
    prevToolRef.current = activeTool;
    if (activeTool === "discussions" && prev !== "discussions") {
      setStudioDiscussionsDrilledIn(true);
    } else if (activeTool !== "discussions" && prev === "discussions") {
      setStudioDiscussionsDrilledIn(false);
    }
    if (activeTool === "capabilities" && prev !== "capabilities") {
      setStudioCapabilitiesDrilledIn(true);
    } else if (activeTool !== "capabilities" && prev === "capabilities") {
      setStudioCapabilitiesDrilledIn(false);
    }
  }, [activeTool]);

  const showDiscussionsDrillDown =
    activeTool === "discussions" && col2State.discussionsDrilledIn;
  const showCapabilitiesDrillDown =
    activeTool === "capabilities" && col2State.capabilitiesDrilledIn;

  const studioOnlySkillsCount = useMemo(
    () => allSkills.filter((sk) => sk.scope === "studio").length,
    [allSkills],
  );

  const scopeFilteredStudioSkills = useMemo(
    () =>
      col2State.capabilitiesScope === "studio"
        ? allSkills.filter((sk) => sk.scope === "studio")
        : allSkills,
    [allSkills, col2State.capabilitiesScope],
  );

  const studioCategoryCounts = useMemo(() => {
    const counts: Record<CapabilityCategory, number> = {
      design: 0,
      art: 0,
      config: 0,
      engineering: 0,
      qa: 0,
      workflow: 0,
      general: 0,
    };
    for (const sk of scopeFilteredStudioSkills) {
      const cat = sk.category ?? "general";
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [scopeFilteredStudioSkills]);

  const visibleStudioCategories = useMemo(
    () =>
      CAPABILITY_CATEGORY_ORDER.filter(
        (cat) =>
          (studioCategoryCounts[cat] ?? 0) > 0 ||
          col2State.capabilitiesCategory === cat,
      ),
    [col2State.capabilitiesCategory, studioCategoryCounts],
  );

  const filteredStudioSkills = useMemo(() => {
    const cq = col2State.capabilitiesSearch.trim().toLowerCase();
    const matched = scopeFilteredStudioSkills.filter((sk) => {
      const cat = sk.category ?? "general";
      if (
        col2State.capabilitiesCategory !== "all" &&
        cat !== col2State.capabilitiesCategory
      ) {
        return false;
      }
      if (!cq) return true;
      const catLabel = (CAPABILITY_CATEGORY_LABELS[cat] ?? "").toLowerCase();
      return `${resolveDisplaySkillTitle(sk)} ${sk.name} ${sk.slug} ${sk.description ?? ""} ${cat} ${catLabel}`
        .toLowerCase()
        .includes(cq);
    });
    return [...matched].sort((a, b) => {
      const aActive = (a.status ?? "active") === "active" ? 0 : 1;
      const bActive = (b.status ?? "active") === "active" ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const catDiff =
        (CAPABILITY_CATEGORY_RANK[a.category ?? "general"] ?? 99) -
        (CAPABILITY_CATEGORY_RANK[b.category ?? "general"] ?? 99);
      if (catDiff !== 0) return catDiff;
      return a.slug.localeCompare(b.slug);
    });
  }, [
    col2State.capabilitiesCategory,
    col2State.capabilitiesSearch,
    scopeFilteredStudioSkills,
  ]);

  const activeStudioSkillId =
    col2State.capabilitiesSelectedSkillId ??
    studio?.selectedCapabilityId ??
    filteredStudioSkills[0]?.id ??
    null;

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
    setStudioDiscussionsDrilledIn(tool === "discussions");
    setStudioCapabilitiesDrilledIn(tool === "capabilities");
    if (v3?.setStudioTool) {
      v3.setStudioTool(tool);
    } else {
      studio?.setActiveTab(tool === "overview" ? "global_board" : tool, {
        navigationMode: "peer",
      });
    }
  };

  if (showCapabilitiesDrillDown) {
    const isCapFilterActive =
      col2State.capabilitiesScope !== "studio" ||
      col2State.capabilitiesCategory !== "all";
    const capFilterLabel =
      col2State.capabilitiesCategory === "all"
        ? col2State.capabilitiesScope === "all"
          ? "全部能力"
          : "仅通用能力"
        : col2State.capabilitiesScope === "all"
          ? `全部 · ${CAPABILITY_CATEGORY_LABELS[col2State.capabilitiesCategory]}`
          : CAPABILITY_CATEGORY_LABELS[col2State.capabilitiesCategory];

    return (
      <div
        data-col2-mode="capabilities"
        className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
      >
        <ContextualMasterListShell
          testId="col2-studio-panel"
          title="通用能力库"
          count={filteredStudioSkills.length}
          onCollapse={onCollapse}
          searchPlaceholder="搜索能力包、分类或 slug..."
          searchValue={col2State.capabilitiesSearch}
          onSearchChange={setStudioCapabilitiesSearch}
          subStripSlot={
            <button
              type="button"
              data-testid="col2-studio-capabilities-back"
              onClick={() => setStudioCapabilitiesDrilledIn(false)}
              className="inline-flex h-[26px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="arrow-left" size="xs" />
              <span>返回工作室中心</span>
            </button>
          }
          filterSlot={
            <>
              <FilterTrigger
                ref={capFilterBtnRef}
                label={capFilterLabel}
                active={isCapFilterActive}
                open={capFilterMenuOpen}
                testId="col2-studio-cap-scope-toggle"
                onClear={
                  isCapFilterActive
                    ? () => {
                        setStudioCapabilitiesScope("studio");
                        setStudioCapabilitiesCategory("all");
                      }
                    : undefined
                }
                onClick={() => setCapFilterMenuOpen((v) => !v)}
              />
              <Menu
                open={capFilterMenuOpen}
                anchorRef={capFilterBtnRef}
                ignoreOutsideRefs={[capFilterBtnRef]}
                align="start"
                ariaLabel="筛选能力范围与分类"
                testId="col2-studio-cap-filter-menu"
                onClose={() => setCapFilterMenuOpen(false)}
                items={[
                  {
                    id: "scope-studio",
                    label: `仅通用能力 (${studioOnlySkillsCount})`,
                    checked: col2State.capabilitiesScope === "studio",
                    testId: "col2-studio-cap-scope-studio",
                    onSelect: () => {
                      setStudioCapabilitiesScope("studio");
                      setCapFilterMenuOpen(false);
                    },
                  },
                  {
                    id: "scope-all",
                    label: `全部能力 (${allSkills.length})`,
                    checked: col2State.capabilitiesScope === "all",
                    testId: "col2-studio-cap-scope-all",
                    onSelect: () => {
                      setStudioCapabilitiesScope("all");
                      setCapFilterMenuOpen(false);
                    },
                  },
                  {
                    id: "cat-all",
                    label: `全部分类 (${scopeFilteredStudioSkills.length})`,
                    checked: col2State.capabilitiesCategory === "all",
                    dividerBefore: true,
                    testId: "col2-studio-cap-category-all",
                    onSelect: () => {
                      setStudioCapabilitiesCategory("all");
                      setCapFilterMenuOpen(false);
                    },
                  },
                  ...visibleStudioCategories.map((cat) => ({
                    id: `cat-${cat}`,
                    label: `${CAPABILITY_CATEGORY_LABELS[cat]} (${studioCategoryCounts[cat] ?? 0})`,
                    checked: col2State.capabilitiesCategory === cat,
                    testId: `col2-studio-cap-category-${cat}`,
                    onSelect: () => {
                      setStudioCapabilitiesCategory(cat);
                      setCapFilterMenuOpen(false);
                    },
                  })),
                ]}
              />
            </>
          }
          sortSlot={
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
              按分类
            </span>
          }
        >
          <MasterListGroup
            label="能力清单"
            count={filteredStudioSkills.length}
            testId="col2-studio-cap-group-list"
          >
            {filteredStudioSkills.length === 0 ? (
              <div className="space-y-1.5 px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
                <div>
                  {col2State.capabilitiesScope === "studio" &&
                  studioOnlySkillsCount === 0
                    ? "暂无通用能力包"
                    : "暂无匹配能力包"}
                </div>
                {col2State.capabilitiesScope === "studio" &&
                allSkills.length > studioOnlySkillsCount ? (
                  <button
                    type="button"
                    data-testid="col2-studio-cap-show-all-btn"
                    onClick={() => setStudioCapabilitiesScope("all")}
                    className="inline-flex h-[24px] items-center rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    查看全部能力
                  </button>
                ) : null}
              </div>
            ) : (
              filteredStudioSkills.map((sk) => {
                const cat = sk.category ?? "general";
                const isSelected = activeStudioSkillId === sk.id;
                return (
                  <MasterListRow
                    key={sk.id}
                    testId={`col2-studio-cap-item-${sk.slug}`}
                    active={isSelected}
                    leading={
                      <StudioIcon
                        name={sk.scope === "studio" ? "sparkles" : "file-code"}
                        size="sm"
                        className="text-[var(--muted-foreground)]"
                      />
                    }
                    title={resolveDisplaySkillTitle(sk)}
                    meta={`${CAPABILITY_CATEGORY_LABELS[cat]} · ${sk.scope === "studio" ? "通用" : "专属"}`}
                    trailing={
                      sk.status === "deprecated" ? (
                        <StatusDot tone="warning" size={6} />
                      ) : null
                    }
                    onClick={() => {
                      setStudioCapabilitiesSelectedSkillId(sk.id);
                      studio?.setSelectedCapabilityId?.(sk.id);
                    }}
                  />
                );
              })
            )}
          </MasterListGroup>
        </ContextualMasterListShell>
      </div>
    );
  }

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
            <>
              <FilterTrigger
                ref={discFilterBtnRef}
                label={activeDiscFilterLabel}
                active={col2State.discussionFilter !== "all"}
                open={discFilterMenuOpen}
                testId="col2-discussions-filter-toggle"
                onClear={
                  col2State.discussionFilter !== "all"
                    ? () => setStudioDiscussionFilter("all")
                    : undefined
                }
                onClick={() => setDiscFilterMenuOpen((v) => !v)}
              />
              <Menu
                open={discFilterMenuOpen}
                anchorRef={discFilterBtnRef}
                align="start"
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
                        {disc.activeRunId ? (
                          <StatusDot tone="success" size={5} pulse />
                        ) : null}
                        <span className="shrink-0">{statusLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="min-w-0 truncate">{projName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 tabular-nums">
                          {formatTimeShort(disc.updatedAt)}
                        </span>
                      </>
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
      filterSlot={
        <>
          <FilterTrigger
            ref={filterBtnRef}
            label={activeGlobalFilterLabel}
            active={globalFilter !== "all"}
            open={filterMenuOpen}
            testId="col2-studio-filter-toggle"
            onClear={
              globalFilter !== "all" ? () => v3?.setGlobalFilter("all") : undefined
            }
            onClick={() => setFilterMenuOpen((v) => !v)}
          />
          <Menu
            open={filterMenuOpen}
            anchorRef={filterBtnRef}
            align="start"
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
            trailing={
              tool.id === "capabilities" ? (
                <span className="inline-flex items-center gap-0.5 text-[var(--faint-foreground)]">
                  {studioOnlySkillsCount > 0 ? (
                    <span className="font-mono text-[11px] tabular-nums">
                      {studioOnlySkillsCount}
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
                    data-avatar-shape="circle"
                    className={`gs-v2-proj-badge !h-[22px] !w-[22px] !text-[11px] !rounded-full ${getProjectBadgeToneClass(proj.id)}`}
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
