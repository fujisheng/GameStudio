import { Suspense, lazy, useEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../../../lib/api";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  useOptionalStudio,
  type ProjectViewMode,
} from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon, type StudioIconName } from "../../icons";
import { IconButton } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";
import { StatusDot } from "../../ui/StatusDot";
import { useToast } from "../../ui/Toast";
import { GlobalSidebar } from "../global/GlobalSidebar";
import { ModeSwitcher } from "./ModeSwitcher";

const LazyCommSidebar = lazy(() =>
  import("../comm/CommSidebar").then((mod) => ({
    default: mod.CommSidebar,
  })),
);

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
  const toast = useToast();
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!projectMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(ev.target as Node)) {
        setProjectMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setProjectMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [projectMenuOpen]);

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
    can,
    refreshAll,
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
              <div ref={menuWrapRef} className="relative">
                <IconButton
                  icon="more-horizontal"
                  label="项目操作菜单"
                  size="sm"
                  testId="project-sidebar-menu-trigger"
                  onClick={() => setProjectMenuOpen((prev) => !prev)}
                />
                {projectMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="项目操作"
                    className="gs-select-popover absolute right-0 top-8 z-[60] min-w-[164px] rounded-lg border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-1 text-xs"
                    style={{ boxShadow: "var(--gs-shadow-floating)" }}
                  >
                    {v3 ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProjectMenuOpen(false);
                          v3.togglePinnedProject(activeProject.id);
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
                      >
                        <StudioIcon name="pin" size="xs" tone="muted" />
                        <span>{isPinned ? "取消置顶" : "置顶项目"}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        openSettings("general");
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
                    >
                      <StudioIcon name="settings" size="xs" tone="muted" />
                      <span>项目设置</span>
                    </button>
                    {(can("project_manage") || can("governance_manage")) ? (
                      <>
                        <div className="my-1 border-t border-[var(--gs-border)]" />
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="project-sidebar-delete-action"
                          onClick={() => {
                            setProjectMenuOpen(false);
                            setDeleteDialogOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-[var(--gs-danger)] hover:bg-[var(--gs-danger-soft)]"
                        >
                          <StudioIcon name="trash" size="xs" />
                          <span>删除项目…</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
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
            <Suspense fallback={null}>
              <LazyCommSidebar projectId={activeProject.id} />
            </Suspense>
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
      {activeProject ? (
        <ConfirmDialog
          open={deleteDialogOpen}
          testId="confirm-delete-project-dialog"
          tone="danger"
          title={`删除项目「${activeProject.name}」`}
          description="删除后将永久移除该项目记录、任务看板与关联会话，此操作不可撤销。"
          requireTypedText={activeProject.name}
          confirmLabel="永久删除"
          cancelLabel="取消"
          onCancel={() => setDeleteDialogOpen(false)}
          onConfirm={async () => {
            await api.deleteProject(activeProject.id);
            setDeleteDialogOpen(false);
            await refreshAll();
            setActiveTab("global_board");
            toast.success(`已删除项目「${activeProject.name}」`);
          }}
        >
          <div className="mb-2.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-danger-soft)] p-2.5 text-[11.5px] text-[var(--gs-text)] space-y-1">
            <div className="font-medium text-[var(--gs-danger)]">影响范围提示</div>
            <div className="text-[var(--gs-text-muted)]">
              项目标识：<span className="font-mono text-[var(--gs-text)]">{activeProject.slug}</span> · 引擎：
              {ENGINE_LABELS[activeProject.engineType] ?? activeProject.engineType}
            </div>
            <div className="text-[var(--gs-text-muted)]">
              若存在进行中的后台 Worker 或未合并工作树，建议先确认已备份本地代码。
            </div>
          </div>
        </ConfirmDialog>
      ) : null}
    </aside>
  );
}
