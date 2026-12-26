import { useMemo, useState } from "react";
import { useOptionalStudio } from "../../../../lib/store";
import {
  useOptionalWorkspaceV3,
  type StudioToolV5,
} from "../../../../lib/v3/workspace-context";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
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

/**
 * Wave 2 T5 slot: Studio Center Col 2 panel (all projects + all 9 studio tools incl. rescued capabilities).
 */
export function StudioCenterCol2Panel({
  onCollapse,
  onCreateProject,
}: StudioCenterCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [query, setQuery] = useState("");
  const [projFilter, setProjFilter] = useState<"all" | "active">("all");

  const projects = studio?.projects ?? [];
  const attentionById = v3?.projectAttentionById ?? {};
  const canManageUsers = studio?.can?.("user_manage") ?? false;
  const activeTool: StudioToolV5 = v3?.studioTool ?? "overview";
  const q = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter((p) => {
        if (projFilter === "active" && p.status === "archived") return false;
        if (!q) return true;
        return `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q);
      }),
    [projFilter, projects, q],
  );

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

  const selectTool = (tool: StudioToolV5) => {
    if (v3?.setStudioTool) {
      v3.setStudioTool(tool);
    } else {
      studio?.setActiveTab(tool === "overview" ? "global_board" : tool, {
        navigationMode: "peer",
      });
    }
  };

  return (
    <ContextualMasterListShell
      testId="col2-studio-panel"
      title="工作室"
      count={projects.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索项目或工作室工具..."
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
        <FilterTrigger
          label={projFilter === "all" ? "全部项目" : "仅活跃项目"}
          testId="col2-studio-filter-toggle"
          onClick={() =>
            setProjFilter((prev) => (prev === "all" ? "active" : "all"))
          }
        />
      }
      sortSlot={
        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--faint-foreground)]">
          最近活跃
          <StudioIcon name="arrow-down" size="xs" />
        </span>
      }
    >
      <MasterListGroup
        label="全部项目"
        count={filteredProjects.length}
        testId="col2-studio-group-projects"
      >
        {filteredProjects.map((proj) => {
          const attn = attentionById[proj.id];
          const needsCount = attn?.needsYouCount ?? 0;
          return (
            <MasterListRow
              key={proj.id}
              testId={`col2-studio-project-${proj.id}`}
              active={studio?.selectedProjectId === proj.id && activeTool === "overview"}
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

      <MasterListGroup label="跨项目协作" testId="col2-studio-group-collab">
        {visibleCollabTools.map((tool) => (
          <MasterListRow
            key={tool.id}
            testId={`col2-studio-tool-${tool.id}`}
            active={activeTool === tool.id}
            leading={
              <StudioIcon name={tool.icon} size="sm" className="text-[var(--muted-foreground)]" />
            }
            title={tool.label}
            meta={tool.desc}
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
              <StudioIcon name={tool.icon} size="sm" className="text-[var(--muted-foreground)]" />
            }
            title={tool.label}
            meta={tool.desc}
            onClick={() => selectTool(tool.id)}
          />
        ))}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}
