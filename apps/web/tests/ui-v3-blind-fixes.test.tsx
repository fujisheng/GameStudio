import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Project, WorkItem } from "@gamestudio/protocol";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { computeOverview } from "../src/lib/v3/use-project-overview-data";
import { TitleBar } from "../src/components/v3/shell/TitleBar";
import { WorkspaceOutlet } from "../src/components/v3/shell/WorkspaceOutlet";
import { ModeSwitcher } from "../src/components/v3/shell/ModeSwitcher";
import { ProjectSidebar } from "../src/components/v3/shell/ProjectSidebar";
import { ProjectRail } from "../src/components/v3/shell/ProjectRail";
import { GlobalOverviewView } from "../src/components/v3/global/GlobalOverviewView";
import { GlobalSidebar } from "../src/components/v3/global/GlobalSidebar";
import { BoardHeader } from "../src/components/v3/board/BoardHeader";
import { CreateGroupModal } from "../src/components/v3/comm/CreateGroupModal";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { LanPairingApprovalToast } from "../src/components/LanPairingApprovalToast";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  QA_SUPPRESS_UPDATE_TOAST_KEY,
  isQaUpdateToastSuppressed,
} from "../src/lib/web-build";
import * as overviewApi from "../src/lib/api-v3/overview";
import { api } from "../src/lib/api";

const WEB_ROOT = path.resolve(__dirname, "..");

const SAMPLE_PROJECT: Project = {
  id: "proj-star",
  slug: "uiv3-star-survivor",
  name: "星际幸存者",
  engineType: "unity",
  description: "demo",
  status: "active",
  priority: 80,
  defaultWorkspaceMode: "shared_locked",
  settings: {},
  createdAt: 1,
  updatedAt: 2,
} as unknown as Project;

function makeStudioStub(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u1",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      mustChangePassword: false,
    },
    projects: [SAMPLE_PROJECT],
    selectedProjectId: SAMPLE_PROJECT.id,
    activeTab: "chat",
    projectViewMode: "overview",
    leftSidebarCollapsed: false,
    effectiveLeftSidebarWidth: 268,
    leftSidebarMaxAllowed: 420,
    setLeftSidebarCollapsed: vi.fn(),
    setLeftSidebarWidth: vi.fn(),
    resetLeftSidebarWidth: vi.fn(),
    openProjectView: vi.fn(),
    openSettings: vi.fn(),
    openCreateProjectModal: vi.fn(),
    openRightDockPane: vi.fn(() => ""),
    setActiveTab: vi.fn(),
    setProjectViewMode: vi.fn(),
    isProjectSubviewUnread: () => false,
    can: () => true,
    refreshAll: vi.fn(async () => undefined),
    loadingData: false,
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    pendingLanPairings: [],
    approveLanPairing: vi.fn(async () => undefined),
    rejectLanPairing: vi.fn(async () => undefined),
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    ...overrides,
  } as unknown as StudioContextValue;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("UI v3 blind-review remediation regressions", () => {
  it("HF-01 & P1-10b: gates QA galleries behind import.meta.env.DEV and keeps a single ToastProvider", () => {
    const appSrc = fs.readFileSync(path.join(WEB_ROOT, "src/App.tsx"), "utf8");
    const mainSrc = fs.readFileSync(path.join(WEB_ROOT, "src/main.tsx"), "utf8");
    expect(appSrc).toContain("import.meta.env.DEV");
    expect(appSrc).toContain("<ToastProvider>");
    expect(mainSrc).not.toContain("<ToastProvider>");
    expect(mainSrc).not.toContain("ToastProvider");
  });

  it("P1-01: main v3 surface styles use var(--gs-surface) for 3-tier hierarchy", () => {
    const shellCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/shell.css"), "utf8");
    const boardCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/board.css"), "utf8");
    const pagesCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/pages.css"), "utf8");
    expect(shellCss).toMatch(/\.gs-v3-outlet\s*\{[^}]*var\(--gs-surface\)/);
    expect(boardCss).toMatch(/\.gs-v3-board-page\s*\{[^}]*var\(--gs-surface\)/);
    expect(pagesCss).toMatch(/\.gs-v3-page-shell\s*\{[^}]*var\(--gs-surface\)/);
    expect(shellCss).toContain("container-type: inline-size");
    expect(shellCss).toContain(".gs-v3-global-kpi-grid");
  });

  it("HF-03 & P1-02: TitleBar brand and project breadcrumbs are clickable and nodrag", () => {
    const onClickBrand = vi.fn();
    const onClickProject = vi.fn();
    render(
      <TitleBar
        onOpenCommandPalette={vi.fn()}
        projectName="星际幸存者"
        subviewLabel="项目 Wiki"
        onClickBrand={onClickBrand}
        onClickProject={onClickProject}
      />,
    );
    const brandBtn = screen.getByTestId("titlebar-brand-home");
    const projBtn = screen.getByTestId("topbar-breadcrumb-project");
    expect(brandBtn.className).toContain("gs-v3-titlebar-nodrag");
    expect(projBtn.className).toContain("gs-v3-titlebar-nodrag");
    fireEvent.click(brandBtn);
    fireEvent.click(projBtn);
    expect(onClickBrand).toHaveBeenCalledTimes(1);
    expect(onClickProject).toHaveBeenCalledTimes(1);
  });

  it("HF-04: WorkspaceOutlet omits generic header when hideHeader=true", () => {
    const { rerender } = render(
      <WorkspaceOutlet title="项目" hideHeader>
        <div data-testid="child">body</div>
      </WorkspaceOutlet>,
    );
    expect(screen.queryByTestId("workspace-outlet-header")).toBeNull();
    expect(screen.getByTestId("child")).toBeInTheDocument();

    rerender(
      <WorkspaceOutlet title="全局总览">
        <div data-testid="child">body</div>
      </WorkspaceOutlet>,
    );
    expect(screen.getByTestId("workspace-outlet-header")).toBeInTheDocument();
  });

  it("P1-03: ProjectRail hides status dot on idle and positions active dot at top-right", () => {
    const studio = makeStudioStub({
      projects: [
        SAMPLE_PROJECT,
        { ...SAMPLE_PROJECT, id: "proj-run", slug: "run-game", name: "运行中项目" },
      ],
      dispatchOverview: {
        projects: [
          {
            projectId: "proj-run",
            runningCount: 2,
            activeWorkersCount: 2,
            pendingDecisionCount: 0,
          },
        ],
        pendingDecisions: [],
        pendingEvolutions: [],
      } as never,
    });
    render(
      <StudioContext.Provider value={studio}>
        <WorkspaceV3Provider>
          <ProjectRail
            accountMenuOpen={false}
            setAccountMenuOpen={vi.fn()}
            accountMenuRef={{ current: null }}
            setQuotaPopoverOpen={vi.fn()}
            roleLabel="管理员"
            dismissedDefaultPwdNotice={false}
            setDismissedDefaultPwdNotice={vi.fn()}
            hasRuntimeDrift={false}
            needsRepoRebuild={false}
            needsServerRestart={false}
            canSelfRebuild={false}
            rebuildingBackendServer={false}
            restartingBackendServer={false}
            reloadingLatestWeb={false}
            isNativeApp={false}
            isLocalDesktopServer={false}
            clientBundleStale={false}
            serverWebBuildMismatch={false}
            pendingMigrationsCount={0}
            onSelfRebuildFromMenu={vi.fn()}
            onRestartServerFromMenu={vi.fn()}
            onReloadLatestWeb={vi.fn()}
          />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const idleBtn = screen.getByTestId("project-rail-item-proj-star");
    expect(idleBtn.getAttribute("data-status-signal")).toBe("idle");
    expect(idleBtn.querySelector(".gs-status-dot")).toBeNull();

    const runBtn = screen.getByTestId("project-rail-item-proj-run");
    const runDotWrap = runBtn.querySelector('[data-status-signal="in_progress"]');
    expect(runDotWrap).not.toBeNull();
    expect(runDotWrap?.className).toContain("-top-0.5");
    expect(runDotWrap?.className).toContain("-right-0.5");
  });

  it("P1-04: GlobalOverviewView removes duplicate needs-you button and uses container-query grid", async () => {
    const openRightDockPane = vi.fn(() => "");
    vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
      generatedAt: Date.now(),
      filter: "all",
      totals: {
        totalProjects: 1,
        activeProjects: 1,
        attentionProjects: 0,
        runningProjects: 0,
        runningAgents: 0,
        needsYou: 1,
        todaySpendUsd: null,
        budgetRemainingPct: null,
      },
      projects: [],
    } as never);
    const studio = makeStudioStub({
      activeTab: "global_board",
      openRightDockPane,
    });
    render(
      <StudioContext.Provider value={studio}>
        <WorkspaceV3Provider>
          <GlobalOverviewView />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("global-overview-view").className).toContain("gs-v3-global-overview");
    expect(screen.queryByTestId("global-overview-open-needs-you")).toBeNull();
    // V-08: clicking needs_you KPI filters in-place without stealing focus to RightDock
    const needsYouTab = await screen.findByTestId("global-filter-tab-needs_you");
    fireEvent.click(needsYouTab);
    expect(openRightDockPane).not.toHaveBeenCalled();
  });

  it("P1-05: ModeSwitcher copy uses 项目看板 | 沟通 and milestone progress respects manual mode", () => {
    render(<ModeSwitcher value="board" onChange={vi.fn()} />);
    expect(screen.getByTestId("workspace-mode-tab-board")).toHaveTextContent("项目看板");
    expect(screen.getByTestId("workspace-mode-tab-comm")).toHaveTextContent("沟通");

    const baseItems: WorkItem[] = [
      {
        id: "m1",
        projectId: "proj-star",
        number: 1,
        title: "M2 核心战斗闭环",
        itemType: "milestone",
        status: "in_progress",
        priority: "p0",
        isMilestone: true,
        phaseName: "M2",
        progressMode: "manual",
        progressPct: 64,
        labels: [],
        createdAt: 1,
        updatedAt: 1,
      } as unknown as WorkItem,
      ...Array.from({ length: 8 }, (_, idx) => ({
        id: `w${idx}`,
        projectId: "proj-star",
        number: idx + 2,
        title: `任务 ${idx}`,
        itemType: "task",
        status: idx === 0 ? "done" : "in_progress",
        priority: "p1",
        isMilestone: false,
        phaseName: "M2",
        progressMode: "auto",
        progressPct: idx === 0 ? 100 : 0,
        labels: [],
        createdAt: 1,
        updatedAt: 1,
      } as unknown as WorkItem)),
    ];
    const manualRes = computeOverview(
      {
        workItems: baseItems,
        members: [],
        reports: [],
        digest: null,
        turns: [],
        dispatchState: null,
        fetchedAt: Date.now(),
      } as never,
      false,
      async () => undefined,
    );
    expect(manualRes.milestone.progressPct).toBe(64);
    expect(manualRes.phases[0]?.progressPct).toBe(64);

    const autoItems = baseItems.map((it) =>
      it.id === "m1" ? { ...it, progressMode: "auto" as const, progressPct: 0 } : it,
    );
    const autoRes = computeOverview(
      {
        workItems: autoItems,
        members: [],
        reports: [],
        digest: null,
        turns: [],
        dispatchState: null,
        fetchedAt: Date.now(),
      } as never,
      false,
      async () => undefined,
    );
    expect(autoRes.milestone.progressPct).toBe(13);
    expect(autoRes.phases[0]?.progressPct).toBe(13);
  });

  it("P1-03 unified: ProjectRail and GlobalSidebar light amber dot from work-item needs_you even when dispatch pendingDecisionCount is 0", async () => {
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-me",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
      pendingMemberProposals: [],
    });
    vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
      generatedAt: Date.now(),
      filter: "all",
      totals: {
        totalProjects: 3,
        activeProjects: 3,
        attentionProjects: 1,
        runningProjects: 1,
        runningAgents: 1,
        needsYou: 2,
        todaySpendUsd: null,
        budgetRemainingPct: null,
      },
      projects: [
        {
          pulse: {
            id: "proj-star",
            projectId: "proj-star",
            name: "星际幸存者",
            projectName: "星际幸存者",
            slug: "uiv3-star-survivor",
            description: "",
            engineType: "unity",
            projectStatus: "active",
            status: "needs_you",
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            icon: null,
            color: null,
            active: true,
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 2,
            doneTodayCount: 0,
            doneCount: 1,
            totalCount: 8,
            reportCount: 0,
            updatedAt: 1,
          },
          milestone: { id: "m2", title: "M2 核心战斗闭环", progressPct: 64, dueAt: null },
          keyItem: null,
          directorSnippet: null,
          runningMembers: [],
          needsYouCount: 2,
          todaySpendUsd: null,
          health: "attention",
        },
        {
          pulse: {
            id: "proj-run",
            projectId: "proj-run",
            name: "运行中项目",
            projectName: "运行中项目",
            slug: "run-game",
            description: "",
            engineType: "web",
            projectStatus: "active",
            status: "working",
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            icon: null,
            color: null,
            active: true,
            runningCount: 1,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: 0,
            totalCount: 1,
            reportCount: 0,
            updatedAt: 1,
          },
          milestone: null,
          keyItem: null,
          directorSnippet: null,
          runningMembers: [],
          needsYouCount: 0,
          todaySpendUsd: null,
          health: "normal",
        },
        {
          pulse: {
            id: "proj-tide",
            projectId: "proj-tide",
            name: "潮汐工坊",
            projectName: "潮汐工坊",
            slug: "uiv3-tide-workshop",
            description: "",
            engineType: "custom",
            projectStatus: "active",
            status: "idle",
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            icon: null,
            color: null,
            active: true,
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: 0,
            totalCount: 2,
            reportCount: 0,
            updatedAt: 1,
          },
          milestone: null,
          keyItem: null,
          directorSnippet: null,
          runningMembers: [],
          needsYouCount: 0,
          todaySpendUsd: null,
          health: "idle",
        },
      ],
      needsYouWorkItems: [
        {
          id: "wi-204",
          projectId: "proj-star",
          projectName: "星际幸存者",
          projectSlug: "uiv3-star-survivor",
          number: 204,
          key: "WI-204",
          title: "武器合成公式二选一",
          priority: "p0",
          status: "needs_you",
          source: "work_item",
          question: "选哪个？",
          summary: "",
          options: [],
          needsYouMemberId: null,
          assignee: null,
          dueAt: null,
          createdAt: 10,
          updatedAt: 10,
        },
        {
          id: "wi-216",
          projectId: "proj-star",
          projectName: "星际幸存者",
          projectSlug: "uiv3-star-survivor",
          number: 216,
          key: "WI-216",
          title: "中文字库裁剪",
          priority: "p1",
          status: "needs_you",
          source: "work_item",
          question: "确认裁剪？",
          summary: "",
          options: [],
          needsYouMemberId: null,
          assignee: null,
          dueAt: null,
          createdAt: 9,
          updatedAt: 9,
        },
      ],
    });

    const studio = makeStudioStub({
      projects: [
        SAMPLE_PROJECT,
        { ...SAMPLE_PROJECT, id: "proj-run", slug: "run-game", name: "运行中项目" },
        { ...SAMPLE_PROJECT, id: "proj-tide", slug: "uiv3-tide-workshop", name: "潮汐工坊" },
      ],
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    });

    render(
      <StudioContext.Provider value={studio}>
        <WorkspaceV3Provider>
          <ProjectRail
            accountMenuOpen={false}
            setAccountMenuOpen={vi.fn()}
            accountMenuRef={{ current: null }}
            setQuotaPopoverOpen={vi.fn()}
            roleLabel="管理员"
            dismissedDefaultPwdNotice={false}
            setDismissedDefaultPwdNotice={vi.fn()}
            hasRuntimeDrift={false}
            needsRepoRebuild={false}
            needsServerRestart={false}
            canSelfRebuild={false}
            rebuildingBackendServer={false}
            restartingBackendServer={false}
            reloadingLatestWeb={false}
            isNativeApp={false}
            isLocalDesktopServer={false}
            clientBundleStale={false}
            serverWebBuildMismatch={false}
            pendingMigrationsCount={0}
            onSelfRebuildFromMenu={vi.fn()}
            onRestartServerFromMenu={vi.fn()}
            onReloadLatestWeb={vi.fn()}
          />
          <GlobalSidebar />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const starBtn = await screen.findByTestId("project-rail-item-proj-star");
    await waitFor(() => {
      expect(starBtn.getAttribute("data-status-signal")).toBe("waiting_for_user");
    });
    expect(starBtn.getAttribute("data-needs-you-count")).toBe("2");
    const starDotWrap = starBtn.querySelector('[data-status-signal="attention"]');
    expect(starDotWrap).not.toBeNull();
    expect(starDotWrap?.className).toContain("-top-0.5");
    expect(starDotWrap?.className).toContain("-right-0.5");
    expect(screen.getByTestId("project-rail-needs-you-badge")).toHaveTextContent("2");

    const runBtn = screen.getByTestId("project-rail-item-proj-run");
    expect(runBtn.getAttribute("data-status-signal")).toBe("running");
    expect(runBtn.querySelector('[data-status-signal="in_progress"]')).not.toBeNull();

    const tideBtn = screen.getByTestId("project-rail-item-proj-tide");
    expect(tideBtn.getAttribute("data-status-signal")).toBe("idle");
    expect(tideBtn.getAttribute("data-needs-you-count")).toBe("0");
    expect(tideBtn.querySelector(".gs-status-dot")).toBeNull();

    // GlobalSidebar shows matching amber dot on 星际幸存者
    const globalSidebar = screen.getByTestId("global-sidebar");
    const starRow = within(globalSidebar).getByText("星际幸存者").closest("button");
    expect(starRow?.querySelector(".gs-dot-warning")).not.toBeNull();
  });

  it("P2: QA suppress flag hides live update toast without blocking gallery previewOutcome", () => {
    expect(isQaUpdateToastSuppressed()).toBe(false);
    window.localStorage.setItem(QA_SUPPRESS_UPDATE_TOAST_KEY, "1");
    expect(isQaUpdateToastSuppressed()).toBe(true);

    const { rerender } = render(
      <ToastProvider>
        <NativeUpdateToast serverVersion="0.8.0" />
      </ToastProvider>,
    );
    expect(screen.queryByTestId("native-update-toast")).toBeNull();

    rerender(
      <ToastProvider>
        <NativeUpdateToast
          serverVersion="0.8.0"
          previewOutcome={{
            status: "update_available",
            platform: "desktop",
            desktopUpdate: {
              available: true,
              version: "0.9.0",
              sourceEndpoint: "https://example.com",
            },
          } as never}
        />
      </ToastProvider>,
    );
    expect(screen.getByTestId("native-update-toast")).toBeInTheDocument();
  });

  it("P1-06: ProjectSidebar locks project frame on cold-start comm route instead of showing GlobalSidebar", () => {
    const studio = makeStudioStub({
      projects: [],
      selectedProjectId: "proj-star",
      activeTab: "chat",
      projectViewMode: "comm",
      loadingData: true,
    });
    render(
      <ToastProvider>
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <ProjectSidebar onResizeStart={vi.fn()} onResizeEnd={vi.fn()} />
          </WorkspaceV3Provider>
        </StudioContext.Provider>
      </ToastProvider>,
    );
    expect(screen.getByTestId("project-sidebar-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("global-sidebar")).toBeNull();
  });

  it("P1-07: CreateGroupModal disables submit when title is empty or 0 members selected", () => {
    render(
      <CreateGroupModal
        open
        projectId="proj-star"
        members={[
          {
            memberId: "m1",
            projectId: "proj-star",
            kind: "bot",
            displayName: "周程序",
            orgRole: "member",
            enabled: true,
            title: "主程",
          } as never,
        ]}
        onClose={vi.fn()}
      />,
    );
    const submit = screen.getByTestId("create-group-submit-btn");
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByTestId("create-group-title-input"), {
      target: { value: "战斗讨论组" },
    });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByTestId("create-group-member-m1"));
    expect(submit).not.toBeDisabled();
  });

  it("P1-08: MobileNavDrawer renders v3 switcher without legacy labels or 9-item tree", () => {
    render(
      <MobileNavDrawer
        open
        onClose={vi.fn()}
        activeTab="chat"
        projectViewMode="overview"
        effectiveProjectId={SAMPLE_PROJECT.id}
        projects={[SAMPLE_PROJECT]}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={2}
        connectionLabel="局域网"
        canManageProjects={true}
        refreshingRuntime={false}
        isProjectSubviewUnread={() => false}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onOpenMemberTemplates={vi.fn()}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={vi.fn()}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        accountMenuOpen={false}
        onAccountMenuOpenChange={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    const drawer = screen.getByTestId("mobile-nav-drawer");
    expect(within(drawer).getByText("全局总览")).toBeInTheDocument();
    expect(within(drawer).getByTestId(`drawer-project-${SAMPLE_PROJECT.slug}-board`)).toBeInTheDocument();
    expect(within(drawer).getByTestId(`drawer-project-${SAMPLE_PROJECT.slug}-comm`)).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-global-member-templates")).toBeInTheDocument();
    expect(within(drawer).getByTestId("drawer-global-settings")).toBeInTheDocument();
    for (const banned of ["全局中心", "项目总览", "通用调度", "通用能力库", "机器人模板"]) {
      expect(drawer.textContent).not.toContain(banned);
    }
  });

  it("P1-09 & P1-11: BoardHeader supports hideOnMobile and QA flag suppresses LanPairingApprovalToast", () => {
    render(<BoardHeader title="星际幸存者 · 概览" hideOnMobile />);
    expect(screen.getByTestId("board-header").className).toContain("hidden");
    expect(screen.getByTestId("board-header").className).toContain("lg:flex");

    const studioWithPairing = makeStudioStub({
      pendingLanPairings: [
        {
          id: "pair-1",
          deviceName: "iPhone",
          deviceModel: "iPhone 16",
          platform: "ios",
          remoteIp: "192.168.1.5",
          verificationCode: "123456",
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
        },
      ] as never,
    });
    window.localStorage.setItem("gamestudio_qa_suppress_lan_pairing", "1");
    const { rerender } = render(
      <ToastProvider>
        <StudioContext.Provider value={studioWithPairing}>
          <LanPairingApprovalToast />
        </StudioContext.Provider>
      </ToastProvider>,
    );
    expect(screen.queryByTestId("lan-pairing-approval-toast")).toBeNull();

    window.localStorage.removeItem("gamestudio_qa_suppress_lan_pairing");
    rerender(
      <ToastProvider>
        <StudioContext.Provider value={studioWithPairing}>
          <LanPairingApprovalToast />
        </StudioContext.Provider>
      </ToastProvider>,
    );
    expect(screen.getByTestId("lan-pairing-approval-toast")).toBeInTheDocument();
  });
});
