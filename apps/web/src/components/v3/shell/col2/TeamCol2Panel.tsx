import { useEffect, useMemo, useRef, useState } from "react";
import {
  isBotMemberKind,
  type CapabilityCategory,
  type ProjectOrgMember,
  type Skill,
} from "@gamestudio/protocol";
import { api } from "../../../../lib/api";
import { CAPABILITY_CATEGORY_LABELS } from "../../../../lib/format";
import { useOptionalStudio } from "../../../../lib/store";
import {
  registerTeamCol2Host,
  requestTeamCol2AddMember,
  setTeamCol2CapabilitiesCategory,
  setTeamCol2CapabilitiesScope,
  setTeamCol2CapabilitiesSearch,
  setTeamCol2DrillMode,
  setTeamCol2PendingProposals,
  setTeamCol2SelectedSkillId,
  useTeamCol2State,
} from "../../../../lib/v3/team-col2-store";
import {
  useOptionalWorkspaceV3,
  type TeamSubViewV5,
} from "../../../../lib/v3/workspace-context";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { Menu } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { TeamCol2PanelProps } from "./types";

const CATEGORY_ORDER: ReadonlyArray<CapabilityCategory> = [
  "design",
  "art",
  "config",
  "engineering",
  "qa",
  "workflow",
  "general",
];

const CATEGORY_RANK: Readonly<Record<CapabilityCategory, number>> =
  Object.fromEntries(
    CATEGORY_ORDER.map((cat, idx) => [cat, idx]),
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

interface RootNavItem {
  id: TeamSubViewV5;
  label: string;
  icon: StudioIconName;
  testId: string;
  meta?: string;
  keywords: string;
}

const TEAM_COLLAB_ITEMS: ReadonlyArray<RootNavItem> = [
  {
    id: "members",
    label: "成员名录",
    icon: "users",
    testId: "col2-team-view-members",
    keywords: "成员 角色 Bot 人类 团队 邀请",
  },
  {
    id: "org_graph",
    label: "组织架构图",
    icon: "network",
    testId: "col2-team-view-org_graph",
    keywords: "架构 汇报 关系 层级 org",
  },
  {
    id: "proposals",
    label: "待审提议",
    icon: "clipboard-check",
    testId: "col2-team-view-proposals",
    keywords: "提议 审批 待审 proposal",
  },
];

const PROJECT_CONFIG_ITEMS: ReadonlyArray<RootNavItem> = [
  {
    id: "automations",
    label: "项目自动化",
    icon: "zap",
    testId: "col2-team-view-automations",
    keywords: "自动化 规则 触发器 定时",
  },
  {
    id: "costs",
    label: "成本与预算护栏",
    icon: "activity",
    testId: "col2-team-view-costs",
    keywords: "成本 预算 护栏 token 配额",
  },
  {
    id: "channels",
    label: "外部渠道",
    icon: "link",
    testId: "col2-team-view-channels",
    keywords: "渠道 webhook 桥接 bridge token",
  },
  {
    id: "project_settings",
    label: "项目设置与目录体检",
    icon: "settings",
    testId: "col2-team-project-settings",
    meta: "目录规范、模式与危险操作",
    keywords: "设置 目录 体检 规范 单人 团队 删除项目",
  },
];

/**
 * Wave 2 T4: 3+1 Team & Capabilities Col 2 panel.
 * - Root mode: 3 clean groups (团队协作 / 能力与扩展 / 项目配置).
 * - In-place drill-down: clicking 项目能力库 switches Col 2 to categories + skills with `← 团队与能力`,
 *   eliminating the fake nested `gs-split-grid` sidebar inside Col 3 on desktop.
 */
export function TeamCol2Panel({
  projectId,
  onCollapse,
  onOpenAddMember,
  pendingProposalsCount = 0,
}: TeamCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const teamCol2 = useTeamCol2State();
  const [rootQuery, setRootQuery] = useState("");
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [capFilterMenuOpen, setCapFilterMenuOpen] = useState(false);
  const capFilterBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    return registerTeamCol2Host();
  }, []);

  const membersVersion = projectId
    ? (studio?.orgMembersVersionByProject?.[projectId] ?? 0)
    : 0;

  useEffect(() => {
    if (!projectId) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    if (typeof api.listProjectOrgMembers === "function") {
      void api
        .listProjectOrgMembers(projectId)
        .then((res) => {
          if (!cancelled) {
            setMembers((res.members ?? []).filter((m) => m.enabled));
          }
        })
        .catch(() => {
          if (!cancelled) setMembers([]);
        });
    } else {
      setMembers([]);
    }
    if (typeof api.listOrgMemberProposals === "function") {
      void api
        .listOrgMemberProposals(projectId, "pending")
        .then((res) => {
          if (!cancelled) {
            setTeamCol2PendingProposals(projectId, (res.proposals ?? []).length);
          }
        })
        .catch(() => {
          // ignore optional endpoint failure
        });
    }
    return () => {
      cancelled = true;
    };
  }, [membersVersion, projectId]);

  const storePendingCount = projectId
    ? (teamCol2.pendingProposalsByProject[projectId] ?? 0)
    : 0;
  const effectivePendingProposalsCount = Math.max(
    pendingProposalsCount,
    storePendingCount,
  );

  const inSkills =
    studio?.activeTab === "chat" && studio?.projectViewMode === "skills";
  const prevInSkillsRef = useRef(inSkills);

  useEffect(() => {
    if (inSkills && !prevInSkillsRef.current) {
      setTeamCol2DrillMode("capabilities");
    } else if (!inSkills && prevInSkillsRef.current) {
      setTeamCol2DrillMode("root");
    }
    prevInSkillsRef.current = inSkills;
  }, [inSkills]);

  useEffect(() => {
    if (!inSkills) {
      setTeamCol2DrillMode("root");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeSubView: TeamSubViewV5 = inSkills
    ? "skills"
    : (v3?.teamSubView ?? "members");

  const selectSubView = (subView: TeamSubViewV5) => {
    if (!projectId) return;
    if (subView === "skills") {
      setTeamCol2DrillMode("capabilities");
      if (v3?.setTeamSubView) {
        v3.setTeamSubView("skills");
      } else {
        studio?.openProjectView?.(projectId, "skills", {
          navigationMode: "peer",
        });
      }
      return;
    }
    setTeamCol2DrillMode("root");
    if (subView === "project_settings") {
      if (v3?.setTeamSubView) {
        v3.setTeamSubView("project_settings");
      } else {
        studio?.openProjectView?.(projectId, "team", {
          navigationMode: "peer",
        });
      }
      return;
    }
    v3?.setProjectTeamSection?.(projectId, subView);
    if (v3?.setTeamSubView) {
      v3.setTeamSubView(subView);
    } else {
      studio?.openProjectView?.(projectId, "team", { navigationMode: "peer" });
    }
  };

  const allSkills = studio?.skills ?? [];
  const projectScopedSkills = useMemo(
    () =>
      allSkills.filter((sk) =>
        projectId && sk.scope === "project" ? sk.projectId === projectId : true,
      ),
    [allSkills, projectId],
  );
  const projectOnlyCount = useMemo(
    () => projectScopedSkills.filter((sk) => sk.scope === "project").length,
    [projectScopedSkills],
  );

  const scopeFilteredSkills = useMemo(
    () =>
      teamCol2.capabilitiesScope === "project"
        ? projectScopedSkills.filter((sk) => sk.scope === "project")
        : projectScopedSkills,
    [projectScopedSkills, teamCol2.capabilitiesScope],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<CapabilityCategory, number> = {
      design: 0,
      art: 0,
      config: 0,
      engineering: 0,
      qa: 0,
      workflow: 0,
      general: 0,
    };
    for (const sk of scopeFilteredSkills) {
      const cat = sk.category ?? "general";
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [scopeFilteredSkills]);

  const visibleCategories = useMemo(
    () =>
      CATEGORY_ORDER.filter(
        (cat) =>
          (categoryCounts[cat] ?? 0) > 0 ||
          teamCol2.capabilitiesCategory === cat,
      ),
    [categoryCounts, teamCol2.capabilitiesCategory],
  );

  const capQuery = teamCol2.capabilitiesSearch.trim().toLowerCase();
  const filteredSkills = useMemo(() => {
    const matched = scopeFilteredSkills.filter((sk) => {
      const cat = sk.category ?? "general";
      if (
        teamCol2.capabilitiesCategory !== "all" &&
        cat !== teamCol2.capabilitiesCategory
      ) {
        return false;
      }
      if (!capQuery) return true;
      const catLabel = (CAPABILITY_CATEGORY_LABELS[cat] ?? "").toLowerCase();
      return `${resolveDisplaySkillTitle(sk)} ${sk.name} ${sk.slug} ${sk.description ?? ""} ${cat} ${catLabel}`
        .toLowerCase()
        .includes(capQuery);
    });
    return [...matched].sort((a, b) => {
      const aActive = (a.status ?? "active") === "active" ? 0 : 1;
      const bActive = (b.status ?? "active") === "active" ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const catDiff =
        (CATEGORY_RANK[a.category ?? "general"] ?? 99) -
        (CATEGORY_RANK[b.category ?? "general"] ?? 99);
      if (catDiff !== 0) return catDiff;
      return a.slug.localeCompare(b.slug);
    });
  }, [capQuery, scopeFilteredSkills, teamCol2.capabilitiesCategory]);

  const activeSkillId =
    teamCol2.capabilitiesSelectedSkillId ??
    studio?.selectedCapabilityId ??
    filteredSkills[0]?.id ??
    null;

  const isDrillMode = teamCol2.drillMode === "capabilities";

  const handleOpenAddMember = () => {
    if (!projectId) return;
    if (onOpenAddMember) {
      onOpenAddMember(projectId);
      return;
    }
    requestTeamCol2AddMember(projectId);
    if (inSkills) {
      selectSubView("members");
    }
  };

  const headerActions = [
    ...(projectId
      ? [
          {
            id: "add-member",
            icon: "user-plus" as const,
            label: "添加成员",
            testId: "col2-team-add-member",
            onClick: handleOpenAddMember,
          },
        ]
      : []),
    {
      id: "jump-skills",
      icon: "sliders-horizontal" as const,
      label: "项目能力库",
      testId: "col2-team-skills-shortcut",
      active: inSkills,
      onClick: () => selectSubView("skills"),
    },
  ];

  if (isDrillMode) {
    const isCapFilterActive =
      teamCol2.capabilitiesScope !== "project" ||
      teamCol2.capabilitiesCategory !== "all";
    const capFilterLabel =
      teamCol2.capabilitiesCategory === "all"
        ? teamCol2.capabilitiesScope === "all"
          ? "含通用能力"
          : "仅项目专属"
        : teamCol2.capabilitiesScope === "all"
          ? `含通用 · ${CAPABILITY_CATEGORY_LABELS[teamCol2.capabilitiesCategory]}`
          : CAPABILITY_CATEGORY_LABELS[teamCol2.capabilitiesCategory];

    return (
      <ContextualMasterListShell
        testId="col2-team-panel"
        title="项目能力库"
        count={filteredSkills.length}
        onCollapse={onCollapse}
        searchPlaceholder="搜索能力包、分类或 slug..."
        searchValue={teamCol2.capabilitiesSearch}
        onSearchChange={setTeamCol2CapabilitiesSearch}
        headerActions={headerActions}
        subStripSlot={
          <button
            type="button"
            data-testid="col2-team-drill-back"
            onClick={() => setTeamCol2DrillMode("root")}
            className="inline-flex h-[24px] w-full items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="arrow-left" size="xs" />
            <span className="truncate">团队与能力</span>
          </button>
        }
        filterSlot={
          <>
            <FilterTrigger
              ref={capFilterBtnRef}
              label={capFilterLabel}
              active={isCapFilterActive}
              open={capFilterMenuOpen}
              testId="col2-cap-scope-toggle"
              onClear={
                isCapFilterActive
                  ? () => {
                      setTeamCol2CapabilitiesScope("project");
                      setTeamCol2CapabilitiesCategory("all");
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
              ariaLabel="筛选项目能力范围与分类"
              testId="col2-cap-filter-menu"
              onClose={() => setCapFilterMenuOpen(false)}
              items={[
                {
                  id: "scope-project",
                  label: `仅项目专属 (${projectOnlyCount})`,
                  checked: teamCol2.capabilitiesScope === "project",
                  testId: "col2-cap-scope-project",
                  onSelect: () => {
                    setTeamCol2CapabilitiesScope("project");
                    setCapFilterMenuOpen(false);
                  },
                },
                {
                  id: "scope-all",
                  label: `含通用能力 (${projectScopedSkills.length})`,
                  checked: teamCol2.capabilitiesScope === "all",
                  testId: "col2-cap-scope-all",
                  onSelect: () => {
                    setTeamCol2CapabilitiesScope("all");
                    setCapFilterMenuOpen(false);
                  },
                },
                {
                  id: "cat-all",
                  label: `全部分类 (${scopeFilteredSkills.length})`,
                  checked: teamCol2.capabilitiesCategory === "all",
                  dividerBefore: true,
                  testId: "col2-cap-category-all",
                  onSelect: () => {
                    setTeamCol2CapabilitiesCategory("all");
                    setCapFilterMenuOpen(false);
                  },
                },
                ...visibleCategories.map((cat) => ({
                  id: `cat-${cat}`,
                  label: `${CAPABILITY_CATEGORY_LABELS[cat]} (${categoryCounts[cat] ?? 0})`,
                  checked: teamCol2.capabilitiesCategory === cat,
                  testId: `col2-cap-category-${cat}`,
                  onSelect: () => {
                    setTeamCol2CapabilitiesCategory(cat);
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
          count={filteredSkills.length}
          testId="col2-cap-group-list"
        >
          {filteredSkills.length === 0 ? (
            <div className="space-y-1.5 px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
              <div>
                {teamCol2.capabilitiesScope === "project" &&
                projectOnlyCount === 0
                  ? "当前项目暂无专属能力包"
                  : "暂无匹配能力包"}
              </div>
              {teamCol2.capabilitiesScope === "project" ? (
                <button
                  type="button"
                  data-testid="col2-cap-show-all-btn"
                  onClick={() => setTeamCol2CapabilitiesScope("all")}
                  className="inline-flex h-[24px] items-center rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  查看全部生效能力
                </button>
              ) : null}
            </div>
          ) : (
            filteredSkills.map((sk) => {
              const cat = sk.category ?? "general";
              const isSelected = activeSkillId === sk.id;
              return (
                <MasterListRow
                  key={sk.id}
                  testId={`col2-cap-item-${sk.slug}`}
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
                    setTeamCol2SelectedSkillId(sk.id);
                    studio?.setSelectedCapabilityId?.(sk.id);
                    if (!inSkills && projectId) {
                      if (v3?.setTeamSubView) {
                        v3.setTeamSubView("skills");
                      } else {
                        studio?.openProjectView?.(projectId, "skills", {
                          navigationMode: "peer",
                        });
                      }
                    }
                  }}
                />
              );
            })
          )}
        </MasterListGroup>
      </ContextualMasterListShell>
    );
  }

  const q = rootQuery.trim().toLowerCase();
  const matchesQuery = (item: RootNavItem) =>
    !q ||
    `${item.label} ${item.meta ?? ""} ${item.keywords}`
      .toLowerCase()
      .includes(q);

  const visibleCollab = TEAM_COLLAB_ITEMS.filter(matchesQuery);
  const showCapRow =
    !q ||
    `项目能力库 技能 skills 插件 能力 扩展 ${projectOnlyCount}`
      .toLowerCase()
      .includes(q);
  const visibleConfig = PROJECT_CONFIG_ITEMS.filter(matchesQuery);
  const hasAnyRootMatch =
    visibleCollab.length > 0 || showCapRow || visibleConfig.length > 0;

  const botCount = members.filter((m) => isBotMemberKind(m.kind)).length;
  const membersMeta =
    members.length > 0
      ? botCount > 0
        ? `${members.length} 位 · ${botCount} Bot`
        : `${members.length} 位`
      : undefined;

  return (
    <ContextualMasterListShell
      testId="col2-team-panel"
      title="团队与能力"
      onCollapse={onCollapse}
      searchPlaceholder="搜索成员、能力或配置"
      searchValue={rootQuery}
      onSearchChange={setRootQuery}
      headerActions={headerActions}
    >
      {visibleCollab.length > 0 ? (
        <MasterListGroup label="团队协作" testId="col2-team-group-collab">
          {visibleCollab.map((item) => {
            const active = !inSkills && activeSubView === item.id;
            return (
              <MasterListRow
                key={item.id}
                testId={item.testId}
                active={active}
                leading={
                  <StudioIcon
                    name={item.icon}
                    size="sm"
                    className="text-[var(--muted-foreground)]"
                  />
                }
                title={item.label}
                meta={item.id === "members" ? membersMeta : item.meta}
                trailing={
                  item.id === "proposals" && effectivePendingProposalsCount > 0 ? (
                    <StatusDot
                      tone="warning"
                      size={6}
                      testId="col2-team-proposals-dot"
                    />
                  ) : item.id === "members" && members.length > 0 ? (
                    <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                      {members.length}
                    </span>
                  ) : null
                }
                onClick={() => selectSubView(item.id)}
              />
            );
          })}
        </MasterListGroup>
      ) : null}

      {showCapRow ? (
        <MasterListGroup
          label="能力与扩展"
          testId="col2-team-group-capabilities"
        >
          {(() => {
            const skillsUnread = Boolean(
              projectId && studio?.isProjectSubviewUnread?.(projectId, "skills"),
            );
            return (
          <MasterListRow
            testId="project-view-tab-skills"
            active={inSkills}
            unread={skillsUnread}
            leading={
              <StudioIcon
                name="blocks"
                size="sm"
                className="text-[var(--muted-foreground)]"
              />
            }
            title="项目能力库"
            meta={
              projectOnlyCount > 0
                ? `项目专属 ${projectOnlyCount} · 按分类浏览`
                : "按分类浏览"
            }
            trailing={
              <span className="inline-flex items-center gap-1.5">
                {skillsUnread ? (
                  <span
                    data-testid="project-view-unread-skills"
                    aria-hidden="true"
                    className="gs-sidebar-unread-dot h-1.5 w-1.5 rounded-full bg-[var(--brand)]"
                  />
                ) : null}
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  className="text-[var(--faint-foreground)]"
                />
              </span>
            }
            onClick={() => selectSubView("skills")}
          />
            );
          })()}
        </MasterListGroup>
      ) : null}

      {visibleConfig.length > 0 ? (
        <MasterListGroup label="项目配置" testId="col2-team-group-config">
          {visibleConfig.map((item) => {
            const active = !inSkills && activeSubView === item.id;
            return (
              <MasterListRow
                key={item.id}
                testId={item.testId}
                active={active}
                leading={
                  <StudioIcon
                    name={item.icon}
                    size="sm"
                    className="text-[var(--muted-foreground)]"
                  />
                }
                title={item.label}
                meta={item.meta}
                onClick={() => selectSubView(item.id)}
              />
            );
          })}
        </MasterListGroup>
      ) : null}

      {!hasAnyRootMatch ? (
        <div className="px-2.5 py-2 text-[12px] text-[var(--faint-foreground)]">
          暂无匹配导航项
        </div>
      ) : null}
    </ContextualMasterListShell>
  );
}
