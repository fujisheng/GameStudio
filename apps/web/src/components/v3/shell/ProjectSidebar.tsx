import type { CSSProperties } from "react";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  useOptionalStudio,
  type ProjectViewMode,
} from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon, type StudioIconName } from "../../icons";
import { Button, IconButton } from "../../ui/Button";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";
import { StatusDot } from "../../ui/StatusDot";
import { GlobalSidebar } from "../global/GlobalSidebar";
import { ModeSwitcher } from "./ModeSwitcher";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具/其他",
};

interface BoardNavItem {
  id: string;
  mode: ProjectViewMode;
  label: string;
  icon: StudioIconName;
  testId: string;
}

const BOARD_NAV_ITEMS: ReadonlyArray<BoardNavItem> = [
  { id: "overview", mode: "overview", label: "概览与看板", icon: "kanban", testId: "project-view-tab-board" },
  { id: "reports", mode: "reports", label: "任务报告", icon: "file-text", testId: "project-view-tab-reports" },
  { id: "knowledge", mode: "knowledge", label: "Wiki", icon: "book-open", testId: "project-view-tab-kb" },
  { id: "skills", mode: "skills", label: "项目能力", icon: "sliders", testId: "project-view-tab-skills" },
  { id: "team", mode: "team", label: "成员与权限", icon: "users", testId: "project-view-tab-team" },
];

export interface ProjectSidebarProps {
  onResizeStart: () => void;
  onResizeEnd: () => void;
  isResizing?: boolean;
}

/**
 * UI v3 桌面左侧 268px 侧边栏（desktop-sidebar）：
 * - 全局态挂载 GlobalSidebar
 * - 项目态顶部渲染项目名 + P-B 50/50「看板 | 沟通」ModeSwitcher
 * - 看板模式提供项目子页入口（P2 升级为完整看板视图列表）
 * - 沟通模式提供会话入口占位（P3 升级为完整成员/群组树）
 */
export function ProjectSidebar({
  onResizeStart,
  onResizeEnd,
  isResizing = false,
}: ProjectSidebarProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  if (!studio) return null;

  const {
    activeTab,
    projects,
    selectedProjectId,
    projectViewMode,
    leftSidebarCollapsed,
    setLeftSidebarCollapsed,
    effectiveLeftSidebarWidth,
    leftSidebarMaxAllowed,
    setLeftSidebarWidth,
    resetLeftSidebarWidth,
    openProjectView,
    openSettings,
    setActiveTab,
    isProjectSubviewUnread,
    openRightDockPane,
  } = studio;

  const activeProject =
    activeTab === "chat" && selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? null
      : null;

  const workspaceMode = v3?.workspaceMode ?? (projectViewMode === "comm" || projectViewMode === "chat" ? "comm" : "board");
  const isPinned = activeProject ? (v3?.pinnedProjectIds.includes(activeProject.id) ?? false) : false;

  const handleModeChange = (nextMode: "board" | "comm") => {
    if (v3) {
      v3.setWorkspaceMode(nextMode);
    } else if (activeProject) {
      openProjectView(activeProject.id, nextMode === "comm" ? "comm" : "overview", {
        navigationMode: "peer",
      });
    }
  };

  return (
    <aside
      data-testid="desktop-sidebar"
      aria-label="桌面端侧边栏"
      data-collapsed={leftSidebarCollapsed ? "true" : "false"}
      data-resizing={isResizing ? "true" : "false"}
      style={
        {
          "--gs-left-sidebar-w": `${effectiveLeftSidebarWidth}px`,
        } as CSSProperties
      }
      className={`gs-v3-sidebar relative hidden lg:flex shrink-0 flex-col min-h-0 ${
        leftSidebarCollapsed ? "w-0 overflow-hidden border-r-0" : "lg:w-[var(--gs-left-sidebar-w)]"
      } ${isResizing ? "select-none" : ""}`}
    >
      {!activeProject ? (
        <GlobalSidebar />
      ) : (
        <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
          {/* Project header */}
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-semibold leading-5 text-[var(--gs-text-strong)]">
                {activeProject.name}
              </div>
              <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
                {ENGINE_LABELS[activeProject.engineType] ?? activeProject.engineType} ·{" "}
                {activeProject.status === "paused" ? "已暂停" : "进行中"}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {v3 ? (
                <IconButton
                  icon="pin"
                  label={isPinned ? "取消置顶" : "置顶项目"}
                  size="sm"
                  onClick={() => v3.togglePinnedProject(activeProject.id)}
                  className={isPinned ? "text-[var(--gs-accent-text,var(--gs-accent))]" : "text-[var(--gs-text-muted)]"}
                />
              ) : null}
              <IconButton
                icon="panel-left-close"
                label="收起侧边栏"
                size="sm"
                onClick={() => setLeftSidebarCollapsed(true)}
                testId="sidebar-collapse-button"
              />
            </div>
          </div>

          {/* P-B 50/50 Mode Switcher */}
          <ModeSwitcher
            value={workspaceMode}
            onChange={handleModeChange}
            commUnread={isProjectSubviewUnread(activeProject.id, "chat")}
          />

          {/* Mode body */}
          {workspaceMode === "board" ? (
            <nav aria-label="项目看板导航" className="flex flex-col gap-0.5 pt-1">
              <div className="px-2 pb-1 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
                项目视图
              </div>
              {BOARD_NAV_ITEMS.map((item) => {
                const isActive =
                  item.mode === "overview"
                    ? projectViewMode === "overview" || projectViewMode === "board"
                    : projectViewMode === item.mode;
                const unread = isProjectSubviewUnread(activeProject.id, item.mode);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={item.testId}
                    data-active={isActive ? "true" : undefined}
                    data-unread={unread ? "true" : "false"}
                    onClick={() => {
                      if (item.mode === "preview") {
                        openRightDockPane?.({
                          kind: "game_preview",
                          singletonKey: "game_preview",
                          title: `预览 · ${activeProject.name}`,
                          payload: { projectId: activeProject.id, mode: null },
                        });
                        return;
                      }
                      openProjectView(activeProject.id, item.mode, {
                        navigationMode: "peer",
                      });
                    }}
                    className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors ${
                      isActive
                        ? "bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
                        : "bg-transparent text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
                    }`}
                  >
                    <StudioIcon
                      name={item.icon}
                      size="sm"
                      className={
                        isActive
                          ? "shrink-0 text-[var(--gs-accent-text,var(--gs-accent))]"
                          : "shrink-0 text-[var(--gs-text-muted)]"
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {unread ? (
                      <span
                        data-testid={`project-view-unread-${item.mode}`}
                        className="inline-flex shrink-0 items-center"
                      >
                        <StatusDot tone="warning" size={6} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          ) : (
            <nav aria-label="项目沟通导航" className="flex flex-col gap-1 pt-1">
              <div className="px-2 pb-1 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
                沟通会话
              </div>
              <button
                type="button"
                data-testid="comm-sidebar-supervisor"
                data-active={
                  (v3?.commSelection.kind ?? "supervisor") === "supervisor"
                    ? "true"
                    : undefined
                }
                onClick={() => {
                  v3?.setCommSelection({ kind: "supervisor" });
                  if (projectViewMode !== "comm") {
                    openProjectView(activeProject.id, "comm", { navigationMode: "peer" });
                  }
                }}
                className="flex h-8 w-full items-center gap-2 rounded-md bg-[var(--gs-accent-soft)] px-2 text-left text-[12.5px] font-medium text-[var(--gs-text-strong)]"
              >
                <StudioIcon
                  name="message"
                  size="sm"
                  className="shrink-0 text-[var(--gs-accent-text,var(--gs-accent))]"
                />
                <span className="min-w-0 flex-1 truncate">主管对话</span>
              </button>
              <div className="mt-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] leading-5 text-[var(--gs-text-muted)]">
                群组讨论与成员 1v1 树状列表将在 P3 阶段完整接入。
              </div>
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="kanban"
                onClick={() => handleModeChange("board")}
                className="mt-1 justify-start"
              >
                回到看板视图
              </Button>
            </nav>
          )}

          {/* Footer links */}
          <div className="mt-auto flex flex-col gap-0.5 border-t border-[var(--gs-border)] pt-2">
            <button
              type="button"
              data-testid="sidebar-back-to-global"
              onClick={() => setActiveTab("global_board")}
              className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[11.5px] text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
            >
              <StudioIcon name="arrow-left" size="xs" />
              <span>返回全局总览</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-project-settings"
              onClick={() => openSettings("general")}
              className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[11.5px] text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
            >
              <StudioIcon name="settings" size="xs" />
              <span>项目设置</span>
            </button>
          </div>
        </div>
      )}

      {!leftSidebarCollapsed ? (
        <PanelResizeHandle
          side="left"
          testId="left-sidebar-resize-handle"
          ariaLabel="调整左侧栏宽度"
          width={effectiveLeftSidebarWidth}
          minWidth={MIN_LEFT_SIDEBAR_WIDTH}
          maxWidth={leftSidebarMaxAllowed}
          defaultWidth={DEFAULT_LEFT_SIDEBAR_WIDTH}
          onWidthChange={setLeftSidebarWidth}
          onReset={resetLeftSidebarWidth}
          onResizeStart={onResizeStart}
          onResizeEnd={onResizeEnd}
        />
      ) : null}
    </aside>
  );
}
