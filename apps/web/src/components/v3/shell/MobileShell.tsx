import { useEffect, useState } from "react";
import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import { resolveMobileViewLabelFromRoute } from "../../../lib/domains/domain-registry";
import type { MobileRootTab } from "../../../lib/mobile-navigation";
import {
  registerMobileShellHeaderMounted,
  useMobileRootHeaderSlot,
} from "../../../lib/mobile-root-header-bridge";
import {
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
  useOptionalStudioRightDock,
} from "../../../lib/stores/contexts";
import { requestBoardCreateWorkItem } from "../../../lib/v3/use-project-overview-data";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { MobileAppHeaderProps } from "../../MobileAppHeader";
import type { MobileNavDrawerProps } from "../../MobileNavDrawer";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import type { MenuItem } from "../../ui/Menu";
import { MobileHyperlinkSheet } from "../mobile/MobileHyperlinkSheet";
import {
  MobileProjectHeader,
  type MobileProjectHeaderProps,
} from "../mobile/MobileProjectHeader";
import { MobileProjectSwitcherSheet } from "../mobile/MobileProjectSwitcherSheet";
import "../../../styles/mobile-v2.css";

export { MobileTabBar, type MobileTabBarProps } from "../mobile/MobileTabBar";

export interface MobileShellHeaderProps {
  activeMobileRootTab?: MobileRootTab;
  projectsPlusMenuItems?: ReadonlyArray<MenuItem>;
  headerProps: MobileAppHeaderProps;
  projectHeaderProps?: MobileProjectHeaderProps | null;
}

function resolveMobileViewLabel(headerProps: MobileAppHeaderProps): string | null {
  return resolveMobileViewLabelFromRoute({
    activeTab: headerProps.activeTab,
    projectViewMode: headerProps.projectViewMode,
    mobileMeOpen: headerProps.mobileMeOpen,
  });
}

/**
 * Multica UI v2 统一移动端 44px 顶栏外壳：
 * 保持 AppShellProps 零改动，全站移动视图统一呈现 `[◈ <项目名> ▾]` 项目切换胶囊。
 */
export function MobileShellHeader({
  activeMobileRootTab,
  projectsPlusMenuItems,
  headerProps,
  projectHeaderProps = null,
}: MobileShellHeaderProps) {
  const nav = useOptionalStudioNavigation();
  const data = useOptionalStudioDataCaches();
  const dock = useOptionalStudioRightDock();
  const v3 = useOptionalWorkspaceV3();
  const rootSlot = useMobileRootHeaderSlot();

  useEffect(() => registerMobileShellHeaderMounted(), []);

  const projects = data?.projects ?? [];
  const activeProject =
    nav && data
      ? (nav.selectedProjectId !== "all"
          ? projects.find((p) => p.id === nav.selectedProjectId) ?? null
          : null) ??
        projects[0] ??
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

  const isProjectsRoot = activeMobileRootTab === "projects";
  const isMeRoot =
    activeMobileRootTab === "me" && headerProps.activeTab !== "settings";

  const showBack = Boolean(
    !isMeRoot &&
      !isProjectsRoot &&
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
      headerProps.projectViewMode === "board" ||
      headerProps.projectViewMode === "reports");
  const isTeamView =
    headerProps.activeTab === "chat" && headerProps.projectViewMode === "team";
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
    } else if (isTeamView && headerProps.onOpenAddMember) {
      onCreateWorkItem = headerProps.onOpenAddMember;
      createActionLabel = "添加成员";
    } else if (isGlobalOverviewView && nav?.openCreateProjectModal) {
      onCreateWorkItem = () => nav.openCreateProjectModal("idea");
      createActionLabel = "新建项目";
    }
  }

  const dockStackDepth =
    projectHeaderProps?.dockStackDepth ?? dock?.rightDockTabs?.length ?? 0;

  const onToggleInspector =
    projectHeaderProps?.onToggleInspector ??
    (dockStackDepth > 0 && dock && !dock.rightDockOpen
      ? () => dock.openRightDock()
      : headerProps.activeTab === "global_board" ||
          headerProps.activeTab === "global_home" ||
          headerProps.activeTab === "global_chat" ||
          (headerProps.activeTab === "chat" && activeProject)
        ? headerProps.onToggleExecutionDrawer
        : undefined);

  const isCommRoot = activeMobileRootTab === "comm" && !showBack;
  const isInboxRoot = activeMobileRootTab === "inbox" && !showBack;
  const showTitleMode = isProjectsRoot || isMeRoot;
  const commSlot = isCommRoot && rootSlot?.tab === "comm" ? rootSlot : null;
  const inboxSlot = isInboxRoot && rootSlot?.tab === "inbox" ? rootSlot : null;
  const meSlot = isMeRoot && rootSlot?.tab === "me" ? rootSlot : null;

  const resolvedViewLabel =
    showTitleMode || isCommRoot
      ? null
      : isInboxRoot
        ? "收件箱"
        : viewLabel;

  const resolvedPlusMenuItems = isProjectsRoot
    ? projectsPlusMenuItems
    : isCommRoot
      ? [
          ...(commSlot?.plusMenuItems ?? []),
          ...(onToggleInspector
            ? [
                {
                  id: "open-execution-queue",
                  label: "后台执行队列",
                  icon: "activity" as const,
                  dividerBefore: Boolean(commSlot?.plusMenuItems?.length),
                  testId: "mobile-open-inspector-menu-item",
                  onSelect: onToggleInspector,
                },
              ]
            : []),
        ]
      : undefined;

  const resolvedOnOpenSearch = isMeRoot || isInboxRoot
    ? undefined
    : isCommRoot && commSlot?.onToggleSearch
      ? commSlot.onToggleSearch
      : v3
        ? () => v3.setCommandPaletteOpen(true)
        : undefined;

  const resolvedOnToggleInspector =
    dockStackDepth > 0 || headerProps.executionDrawerOpen
      ? onToggleInspector
      : showTitleMode || isCommRoot || isInboxRoot
        ? undefined
        : onToggleInspector;

  return (
    <MobileProjectHeader
      projectId={projectId}
      projectName={projectName}
      viewLabel={resolvedViewLabel}
      viewLabelWithoutSlash={isInboxRoot}
      headerMode={showTitleMode ? "title" : "scope"}
      headerTitle={isMeRoot ? "我" : isProjectsRoot ? "项目" : null}
      plusMenuItems={resolvedPlusMenuItems}
      inboxFilterItems={inboxSlot?.inboxFilterItems}
      inboxFilterActive={inboxSlot?.inboxFilterActive}
      inboxFilterLabel={inboxSlot?.inboxFilterLabel}
      onInboxMarkAllRead={
        inboxSlot?.inboxCanMarkAllRead ? inboxSlot.onInboxMarkAllRead : undefined
      }
      onRefresh={meSlot?.onMeRefresh}
      refreshing={meSlot?.meRefreshing}
      searchActive={Boolean(commSlot?.searchOpen)}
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
      onCreateWorkItem={
        isMeRoot || isProjectsRoot || isCommRoot || isInboxRoot
          ? undefined
          : onCreateWorkItem
      }
      createActionLabel={
        isProjectsRoot
          ? "新建与工具"
          : isCommRoot
            ? (commSlot?.plusActionLabel ?? "新建会话与成员")
            : createActionLabel
      }
      dockStackDepth={dockStackDepth}
      onToggleInspector={resolvedOnToggleInspector}
      onOpenSearch={resolvedOnOpenSearch}
      canGoBack={showTitleMode ? false : showBack}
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
  onOpenCreatorStudio?: () => void;
  quotaProps?: {
    usage: SubscriptionUsageSummary | null;
    loading: boolean;
    error: string | null;
    open: boolean;
    suppressHover?: boolean;
    onOpenChange: (open: boolean) => void;
    onRefresh: (forceRefresh?: boolean) => Promise<void> | void;
    onClearCooldown?: (poolKey: string) => Promise<void> | void;
    onOpenQuotaSettings: () => void;
  };
}

/**
 * Mobile v9.0 shell overlays: HyperlinkSheet LIFO stack, quota bottom sheet host,
 * exit toast, and Bottom-Sheet project switcher.
 */
export function MobileShellOverlays({
  drawerProps,
  exitHintVisible,
  onOpenCreatorStudio,
  quotaProps,
}: MobileShellOverlaysProps) {
  const nav = useOptionalStudioNavigation();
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
      (drawerProps.projectViewMode === "knowledge" ||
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
      if (nav) {
        nav.openProjectView(projectId, "preview", {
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

      {isMobileViewport && quotaProps?.open ? (
        <div className="gs-mob-sr-quota" aria-hidden="true">
          <SubscriptionQuotaEntry
            variant="statusbar"
            testIdPrefix="subscription-quota"
            usage={quotaProps.usage}
            loading={quotaProps.loading}
            error={quotaProps.error}
            open={quotaProps.open}
            suppressHover={quotaProps.suppressHover}
            onOpenChange={quotaProps.onOpenChange}
            onRefresh={quotaProps.onRefresh}
            onClearCooldown={quotaProps.onClearCooldown}
            onOpenQuotaSettings={quotaProps.onOpenQuotaSettings}
          />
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
        onOpenCreatorStudio={onOpenCreatorStudio}
        onCreateProject={drawerProps.onCreateProject}
      />
    </>
  );
}
