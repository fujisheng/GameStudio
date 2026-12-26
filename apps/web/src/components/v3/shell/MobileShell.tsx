import { useEffect, useState } from "react";
import { useOptionalStudio } from "../../../lib/store";
import { requestBoardCreateWorkItem } from "../../../lib/v3/use-project-overview-data";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { MobileAppHeaderProps } from "../../MobileAppHeader";
import type { MobileNavDrawerProps } from "../../MobileNavDrawer";
import { MobileHyperlinkSheet } from "../mobile/MobileHyperlinkSheet";
import {
  MobileProjectHeader,
  type MobileProjectHeaderProps,
} from "../mobile/MobileProjectHeader";
import { MobileProjectSwitcherSheet } from "../mobile/MobileProjectSwitcherSheet";
import "../../../styles/mobile-v2.css";

export { MobileTabBar, type MobileTabBarProps } from "../mobile/MobileTabBar";

export interface MobileShellHeaderProps {
  headerProps: MobileAppHeaderProps;
  projectHeaderProps?: MobileProjectHeaderProps | null;
}

function resolveMobileViewLabel(headerProps: MobileAppHeaderProps): string | null {
  if (headerProps.mobileMeOpen || headerProps.activeTab === "settings") {
    return "设置";
  }
  if (headerProps.activeTab === "triage" || headerProps.activeTab === "inbox") {
    return "收件箱";
  }
  if (
    headerProps.activeTab === "global_board" ||
    headerProps.activeTab === "global_home"
  ) {
    return "全部项目";
  }
  if (headerProps.activeTab === "chat") {
    switch (headerProps.projectViewMode) {
      case "comm":
      case "chat":
        return "会话";
      case "reports":
        return "任务报告";
      case "knowledge":
        return "Wiki";
      case "team":
        return "团队";
      case "skills":
        return "能力";
      case "preview":
        return "预览";
      default:
        return null;
    }
  }
  const tabLabels: Partial<Record<MobileAppHeaderProps["activeTab"], string>> = {
    global_chat: "全局调度",
    discussions: "讨论室",
    workflows: "工作流",
    studio: "创作",
    nodes: "节点",
    member_templates: "模板",
    capabilities: "能力库",
    users: "成员",
    dashboard: "大厅",
    board: "看板",
    chats: "会话",
  };
  return tabLabels[headerProps.activeTab] ?? null;
}

/**
 * Multica UI v2 统一移动端 44px 顶栏外壳：
 * 保持 AppShellProps 零改动，全站移动视图统一呈现 `[◈ <项目名> ▾]` 项目切换胶囊。
 */
export function MobileShellHeader({
  headerProps,
  projectHeaderProps = null,
}: MobileShellHeaderProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  const activeProject = studio
    ? (studio.selectedProjectId !== "all"
        ? studio.projects.find((p) => p.id === studio.selectedProjectId) ?? null
        : null) ??
      studio.projects[0] ??
      null
    : null;

  const projectId = activeProject?.id ?? null;
  const projectName =
    projectHeaderProps?.projectName ??
    activeProject?.name ??
    headerProps.projectName ??
    "全部项目";

  const mode =
    projectHeaderProps?.mode ??
    (headerProps.projectViewMode === "comm" ||
    headerProps.projectViewMode === "chat"
      ? "comm"
      : "board");

  const isTopLevelTab =
    headerProps.activeTab === "triage" ||
    headerProps.activeTab === "inbox" ||
    headerProps.activeTab === "global_board" ||
    headerProps.activeTab === "global_home" ||
    (headerProps.activeTab === "chat" &&
      (headerProps.projectViewMode === "overview" ||
        headerProps.projectViewMode === "board" ||
        headerProps.projectViewMode === "comm" ||
        headerProps.projectViewMode === "chat" ||
        headerProps.projectViewMode === "preview"));

  const showBack = Boolean(
    headerProps.onNavigateBack &&
      (headerProps.inWorkerLiveSession ||
        headerProps.mobileSubPane === "reader" ||
        headerProps.activeTab === "settings" ||
        headerProps.mobileMeOpen ||
        (!isTopLevelTab && headerProps.canGoBack)),
  );

  const viewLabel = resolveMobileViewLabel(headerProps);

  const isBoardView =
    headerProps.activeTab === "chat" &&
    (headerProps.projectViewMode === "overview" ||
      headerProps.projectViewMode === "board");
  const isCommOrTeamView =
    headerProps.activeTab === "chat" &&
    (headerProps.projectViewMode === "comm" ||
      headerProps.projectViewMode === "chat" ||
      headerProps.projectViewMode === "team");
  const isGlobalOverviewView =
    headerProps.activeTab === "global_board" ||
    headerProps.activeTab === "global_home";

  let onCreateWorkItem: (() => void) | undefined =
    projectHeaderProps?.onCreateWorkItem;
  let createActionLabel = projectHeaderProps?.createActionLabel ?? "新建任务";

  if (!onCreateWorkItem) {
    if (isBoardView && activeProject) {
      onCreateWorkItem = () => requestBoardCreateWorkItem(activeProject.id);
      createActionLabel = "新建任务";
    } else if (isCommOrTeamView && headerProps.onOpenAddMember) {
      onCreateWorkItem = headerProps.onOpenAddMember;
      createActionLabel = "添加成员";
    } else if (isGlobalOverviewView && studio?.openCreateProjectModal) {
      onCreateWorkItem = () => studio.openCreateProjectModal("idea");
      createActionLabel = "新建项目";
    }
  }

  const dockStackDepth =
    projectHeaderProps?.dockStackDepth ?? studio?.rightDockTabs?.length ?? 0;

  const onToggleInspector =
    projectHeaderProps?.onToggleInspector ??
    (dockStackDepth > 0 && studio && !studio.rightDockOpen
      ? () => studio.openRightDock()
      : headerProps.activeTab === "global_board" ||
          headerProps.activeTab === "global_home" ||
          (headerProps.activeTab === "chat" && activeProject)
        ? headerProps.onToggleExecutionDrawer
        : undefined);

  return (
    <MobileProjectHeader
      projectId={projectId}
      projectName={projectName}
      viewLabel={viewLabel}
      mode={mode}
      onModeChange={
        projectHeaderProps?.onModeChange ??
        ((nextMode) => {
          if (!activeProject) return;
          if (nextMode === "comm") {
            v3?.enterProjectComm(activeProject.id, { navigationMode: "peer" });
          } else {
            v3?.enterProjectBoard(activeProject.id, { navigationMode: "peer" });
          }
        })
      }
      onOpenDrawer={projectHeaderProps?.onOpenDrawer ?? headerProps.onOpenDrawer}
      onCreateWorkItem={onCreateWorkItem}
      createActionLabel={createActionLabel}
      dockStackDepth={dockStackDepth}
      onToggleInspector={onToggleInspector}
      onOpenSearch={v3 ? () => v3.setCommandPaletteOpen(true) : undefined}
      canGoBack={showBack}
      backLabel={headerProps.backLabel}
      onNavigateBack={headerProps.onNavigateBack}
      mobileDrawerOpen={
        projectHeaderProps?.mobileDrawerOpen ?? headerProps.mobileDrawerOpen
      }
      executionDrawerOpen={
        projectHeaderProps?.executionDrawerOpen ??
        headerProps.executionDrawerOpen
      }
      triageCount={projectHeaderProps?.triageCount ?? headerProps.triageCount}
      activeWorkersCount={
        projectHeaderProps?.activeWorkersCount ?? headerProps.activeWorkersCount
      }
      wsStatus={projectHeaderProps?.wsStatus ?? headerProps.wsStatus}
    />
  );
}

export interface MobileShellOverlaysProps {
  drawerProps: MobileNavDrawerProps;
  exitHintVisible: boolean;
}

/**
 * Multica UI v2 移动端外壳覆盖层（退出提示 + Bottom-Sheet 项目切换面板）。
 */
export function MobileShellOverlays({
  drawerProps,
  exitHintVisible,
}: MobileShellOverlaysProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setIsMobileViewport(window.innerWidth < 1024);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  const handleSelectProject = (projectId: string) => {
    drawerProps.markProjectOutcomeSeen?.(projectId);
    if (drawerProps.activeTab === "chat" && v3?.switchProjectPreservingView) {
      v3.switchProjectPreservingView(projectId);
      return;
    }
    if (
      drawerProps.activeTab === "chat" &&
      (drawerProps.projectViewMode === "comm" ||
        drawerProps.projectViewMode === "chat")
    ) {
      v3?.setCommSelection({ kind: "supervisor" });
      drawerProps.onOpenProjectView(projectId, "comm");
      return;
    }
    if (
      drawerProps.activeTab === "chat" &&
      (drawerProps.projectViewMode === "reports" ||
        drawerProps.projectViewMode === "knowledge" ||
        drawerProps.projectViewMode === "team" ||
        drawerProps.projectViewMode === "skills")
    ) {
      drawerProps.onOpenProjectView(projectId, drawerProps.projectViewMode);
      return;
    }
    if (
      drawerProps.activeTab === "chat" &&
      drawerProps.projectViewMode === "preview"
    ) {
      if (studio) {
        studio.openProjectView(projectId, "preview", {
          navigationMode: "peer",
        });
      } else {
        drawerProps.onSelectProjectChat(projectId);
      }
      return;
    }
    drawerProps.onSelectProjectChat(projectId);
  };

  return (
    <>
      {isMobileViewport ? (
        <MobileHyperlinkSheet hostSource="mobile-shell" />
      ) : null}

      {exitHintVisible ? (
        <div
          data-testid="mobile-exit-toast"
          role="status"
          aria-live="polite"
          className="gs-mob-exit-toast pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[12px] font-medium lg:hidden"
        >
          再按一次返回退出 GameStudio
        </div>
      ) : null}

      <MobileProjectSwitcherSheet
        open={drawerProps.open}
        onClose={drawerProps.onClose}
        projects={drawerProps.projects}
        activeProjectId={drawerProps.effectiveProjectId}
        overviewByProjectId={drawerProps.overviewByProjectId}
        dagByProject={drawerProps.dagByProject}
        canManageProjects={drawerProps.canManageProjects}
        onSelectProject={handleSelectProject}
        onOpenAllProjects={() => {
          if (drawerProps.onSelectGlobalTab) {
            drawerProps.onSelectGlobalTab("global_board");
          } else {
            drawerProps.onOpenGlobalHome();
          }
        }}
        onCreateProject={drawerProps.onCreateProject}
      />
    </>
  );
}
