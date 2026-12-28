import fs from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMobileHeaderContext, MOBILE_HOME_MIGRATION_KEY, MOBILE_PROJECT_SUBVIEWS, resolveInitialStudioTab, resolveMobileBackAction } from "../src/lib/mobile-navigation";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { App } from "../src/App";
import type { Project, WorkItem } from "@gamestudio/protocol";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";
import * as runtime from "../src/lib/runtime";
import * as updateManager from "../src/lib/update-manager";
import { api } from "../src/lib/api";
import { useState } from "react";
import { type ProjectViewMode, StudioContext, type StudioContextValue, type StudioTab } from "../src/lib/store";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";

describe("[mobile-app-redesign]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  function makeProject(overrides: Partial<Project> = {}): Project {
    const now = 1_765_000_000_000;
    return {
      id: overrides.id ?? "proj-1",
      name: overrides.name ?? "FrostTD",
      slug: overrides.slug ?? "frost-td",
      description: overrides.description ?? "塔防策略游戏",
      engineType: overrides.engineType ?? "unity",
      priority: overrides.priority ?? 50,
      status: overrides.status ?? "active",
      defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
      baseBranch: overrides.baseBranch ?? "main",
      gitRemote: overrides.gitRemote ?? "origin",
      artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
      settings: overrides.settings ?? {},
      createdAt: now,
      updatedAt: now,
    };
  }

  describe("Mobile Navigation State Machine (Global Home + Left Drawer Architecture)", () => {
    it("resolves initial StudioTab under v3 startup rules (global_board fallback when no saved project)", () => {
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: true,
          mobileHomeMigrated: false,
        }),
      ).toBe("global_board");

      expect(
        resolveInitialStudioTab({
          savedTab: "chat",
          isMobile: true,
          mobileHomeMigrated: false,
        }),
      ).toBe("chat");

      expect(
        resolveInitialStudioTab({
          savedTab: "chat",
          isMobile: true,
          mobileHomeMigrated: true,
        }),
      ).toBe("chat");
      expect(
        resolveInitialStudioTab({
          savedTab: "global_board",
          isMobile: true,
          mobileHomeMigrated: true,
        }),
      ).toBe("global_board");
      expect(
        resolveInitialStudioTab({
          savedTab: "global_chat",
          isMobile: true,
          mobileHomeMigrated: true,
        }),
      ).toBe("global_chat");

      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: false,
          mobileHomeMigrated: false,
        }),
      ).toBe("global_board");
      expect(
        resolveInitialStudioTab({
          savedTab: "global_home",
          isMobile: false,
          mobileHomeMigrated: true,
        }),
      ).toBe("global_board");
    });

    it("exposes v3 project subviews in drawer including team with reports divider", () => {
      expect(MOBILE_PROJECT_SUBVIEWS.map((s) => s.id)).toEqual([
        "overview",
        "comm",
        "chat",
        "board",
        "reports",
        "knowledge",
        "skills",
        "preview",
        "team",
      ]);
      expect(MOBILE_PROJECT_SUBVIEWS.find((s) => s.id === "reports")?.dividerAfter).toBe(true);
    });

    it("computes minimalist plain-text mobile header breadcrumb and right action visibility", () => {
      const homeCtx = getMobileHeaderContext({
        activeTab: "global_home",
        projectViewMode: "chat",
        settingsSection: "general",
        projectName: "FrostTD",
        connectionChannel: "lan_direct",
        wsStatus: "connected",
      });
      expect(homeCtx.primary).toBe("GameStudio");
      expect(homeCtx.secondary).toBe("全局中心");
      expect(homeCtx.isGlobalHome).toBe(true);
      expect(homeCtx.showTopAccountTrigger).toBe(true);
      expect(homeCtx.showInspectorTrigger).toBe(false);
      expect(homeCtx.connectionLabel).toBe("内网 · 在线");

      const boardCtx = getMobileHeaderContext({
        activeTab: "chat",
        projectViewMode: "board",
        settingsSection: "general",
        projectName: "FrostTD",
        connectionChannel: "relay",
        wsStatus: "connected",
      });
      expect(boardCtx.primary).toBe("FrostTD");
      expect(boardCtx.secondary).toBe("任务看板");
      expect(boardCtx.isGlobalHome).toBe(false);
      expect(boardCtx.showInspectorTrigger).toBe(true);
      expect(boardCtx.showTopAccountTrigger).toBe(false);
      expect(boardCtx.connectionLabel).toBe("中转 · 在线");

      const settingsCtx = getMobileHeaderContext({
        activeTab: "settings",
        projectViewMode: "chat",
        settingsSection: "quotas",
        projectName: "FrostTD",
        connectionChannel: "local",
        wsStatus: "connecting",
      });
      expect(settingsCtx.primary).toBe("设置中心");
      expect(settingsCtx.secondary).toBe("额度与预算");
      expect(settingsCtx.showTopAccountTrigger).toBe(true);
      expect(settingsCtx.showInspectorTrigger).toBe(false);
      expect(settingsCtx.connectionLabel).toBe("重连中");

      expect(
        getMobileHeaderContext({
          activeTab: "settings",
          projectViewMode: "chat",
          settingsSection: "plugins",
          projectName: null,
          connectionChannel: "local",
          wsStatus: "connected",
        }).secondary,
      ).toBe("插件与扩展");
      expect(
        getMobileHeaderContext({
          activeTab: "settings",
          projectViewMode: "chat",
          settingsSection: "updates",
          projectName: null,
          connectionChannel: "local",
          wsStatus: "connected",
        }).secondary,
      ).toBe("更新与维护");
    });

    it("unwinds Android hardware back button strictly by overlay/drawer/view priority back to global_home", () => {
      const base = {
        mobileQuotaPopoverOpen: false,
        mobileTopAccountMenuOpen: false,
        mobileDrawerAccountMenuOpen: false,
        mobileDrawerOpen: false,
        quotaPopoverOpen: false,
        accountMenuOpen: false,
        executionDrawerOpen: false,
        activeInspectorTaskId: null as string | null,
        createProjectModalOpen: false,
        accountModalOpen: false,
        activeTab: "global_home" as const,
        projectViewMode: "chat" as const,
      };

      expect(resolveMobileBackAction({ ...base, mobileQuotaPopoverOpen: true })).toBe(
        "close_mobile_quota_popover",
      );
      expect(resolveMobileBackAction({ ...base, mobileTopAccountMenuOpen: true })).toBe(
        "close_mobile_top_account_menu",
      );
      expect(resolveMobileBackAction({ ...base, mobileDrawerAccountMenuOpen: true })).toBe(
        "close_mobile_drawer_account_menu",
      );
      expect(resolveMobileBackAction({ ...base, mobileDrawerOpen: true })).toBe(
        "close_mobile_drawer",
      );
      expect(resolveMobileBackAction({ ...base, executionDrawerOpen: true })).toBe(
        "close_execution_drawer",
      );
      expect(
        resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "board" }),
      ).toBe("return_chat_view");
      expect(
        resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "chat" }),
      ).toBe("return_global_home");
      expect(resolveMobileBackAction({ ...base, activeTab: "settings" })).toBe(
        "return_global_home",
      );
      expect(resolveMobileBackAction(base)).toBe("none");
    });
  });

  describe("MobileNavDrawer & Mobile Components", () => {
    it("renders MobileNavDrawer with global home leaf, collapsible project tree (all 6 subviews), and Codex minimalist footer", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onOpenGlobalHome = vi.fn();
      const onSelectProjectChat = vi.fn();
      const onOpenProjectView = vi.fn();
      const projects = [
        makeProject({ id: "p1", name: "GameStudio", slug: "gamestudio" }),
        makeProject({ id: "p2", name: "FrostTD", slug: "frost-td" }),
      ];

      render(
        <MobileNavDrawer
          open={true}
          onClose={onClose}
          activeTab="chat"
          projectViewMode="chat"
          effectiveProjectId="p1"
          projects={projects}
          overviewByProjectId={new Map()}
          dagByProject={{}}
          knowledgeCountByProject={{ p1: 12, p2: 8 }}
          triageCount={2}
          connectionLabel="内网 · 在线"
          canManageProjects={true}
          refreshingRuntime={false}
          isProjectOutcomeUnread={() => false}
          isProjectSubviewUnread={(pid, mode) => pid === "p1" && mode === "reports"}
          markProjectOutcomeSeen={vi.fn()}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={onOpenGlobalHome}
          onSelectProjectChat={onSelectProjectChat}
          onOpenProjectView={onOpenProjectView}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="制作人"
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          quotaPopoverOpen={false}
          onQuotaPopoverOpenChange={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );

      const drawer = await screen.findByTestId("mobile-nav-drawer");
      expect(drawer).toHaveAttribute("role", "dialog");
      expect(within(drawer).getByTestId("drawer-global-home")).toBeInTheDocument();

      // Active project shows simplified v3 mode shortcuts (项目看板 / 沟通) instead of legacy 9-item tree (P1-08)
      expect(within(drawer).getByTestId("drawer-project-gamestudio-board")).toBeInTheDocument();
      expect(within(drawer).getByTestId("drawer-project-gamestudio-comm")).toBeInTheDocument();
      expect(within(drawer).queryByTestId("drawer-project-gamestudio-kb")).toBeNull();
      expect(within(drawer).queryByTestId("drawer-project-gamestudio-preview")).toBeNull();

      // Clicking the second project switches directly to it and closes the drawer
      await user.click(within(drawer).getByTestId("drawer-project-frost-td"));
      expect(onClose).toHaveBeenCalled();

      // Codex minimalist footer: only account trigger (quota unified in bottom-status-bar)
      const footer = within(drawer).getByTestId("mobile-drawer-footer");
      expect(within(footer).getByTestId("mobile-drawer-account-trigger")).toBeInTheDocument();
      expect(
        within(footer).queryByTestId("mobile-drawer-subscription-quota-trigger"),
      ).toBeNull();
      expect(within(footer).queryByTestId("mobile-drawer-nav-settings")).toBeNull();
      expect(within(footer).queryByTestId("mobile-drawer-logout")).toBeNull();

      // Clicking global home returns to global home and closes drawer
      onClose.mockClear();
      await user.click(within(drawer).getByTestId("drawer-global-home"));
      expect(onOpenGlobalHome).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalled();
    });

    it("applies entered motion state on MobileNavDrawer and MobileAppHeader account popovers so .gs-popover becomes visible", async () => {
      render(
        <>
          <MobileAppHeader
            activeTab="global_home"
            projectViewMode="chat"
            settingsSection="general"
            projectName={null}
            connectionChannel="lan_direct"
            wsStatus="connected"
            triageCount={1}
            activeWorkersCount={0}
            mobileDrawerOpen={false}
            onOpenDrawer={vi.fn()}
            executionDrawerOpen={false}
            onToggleExecutionDrawer={vi.fn()}
            subscriptionUsage={null}
            subscriptionUsageLoading={false}
            subscriptionUsageError={null}
            mobileQuotaPopoverOpen={false}
            onMobileQuotaOpenChange={vi.fn()}
            onRefreshSubscriptionUsage={vi.fn()}
            onOpenSettings={vi.fn()}
            displayName="制作人"
            displayInitial="制"
            username="admin"
            roleLabel="管理员"
            mustChangePassword={false}
            loadingData={false}
            topAccountMenuOpen={true}
            onTopAccountMenuOpenChange={vi.fn()}
            onOpenAccountModal={vi.fn()}
            onRefreshAll={vi.fn()}
            onLogout={vi.fn()}
          />
          <MobileNavDrawer
            open={true}
            onClose={vi.fn()}
            activeTab="global_home"
            projectViewMode="chat"
            effectiveProjectId={null}
            projects={[]}
            overviewByProjectId={new Map()}
            dagByProject={{}}
            knowledgeCountByProject={{}}
            triageCount={0}
            connectionLabel="在线"
            canManageProjects={true}
            refreshingRuntime={false}
            isProjectSubviewUnread={() => false}
            markProjectSubviewSeen={vi.fn()}
            onOpenGlobalHome={vi.fn()}
            onSelectProjectChat={vi.fn()}
            onOpenProjectView={vi.fn()}
            onRefreshRuntime={vi.fn()}
            onCreateProject={vi.fn()}
            displayName="制作人"
            displayInitial="制"
            username="admin"
            roleLabel="管理员"
            mustChangePassword={false}
            loadingData={false}
            accountMenuOpen={true}
            onAccountMenuOpenChange={vi.fn()}
            quotaPopoverOpen={false}
            onQuotaPopoverOpenChange={vi.fn()}
            subscriptionUsage={null}
            subscriptionUsageLoading={false}
            subscriptionUsageError={null}
            onRefreshSubscriptionUsage={vi.fn()}
            onOpenSettings={vi.fn()}
            onOpenAccountModal={vi.fn()}
            onRefreshAll={vi.fn()}
            onLogout={vi.fn()}
          />
        </>,
      );

      const topPopover = await screen.findByTestId("mobile-top-account-popover");
      const drawerPopover = await screen.findByTestId("mobile-drawer-account-popover");
      await waitFor(() => {
        expect(topPopover).toHaveAttribute("data-motion-state", "entered");
        expect(drawerPopover).toHaveAttribute("data-motion-state", "entered");
      });
    });

    it("renders mobile lane filter strip in ProjectTaskKanbanBoard and collapses empty lanes cleanly", async () => {
      const user = userEvent.setup();
      render(
        <ProjectTaskKanbanBoard
          projectName="FrostTD"
          jobs={[
            {
              id: "job-1",
              projectId: "proj-1",
              dispatchMessageId: null,
              orcaDispatchId: null,
              agentId: "antigravity",
              modelId: null,
              roleLabel: "程序",
              taskTitle: "优化战斗循环",
              worktreeMode: "branch",
              skillIds: [],
              specMd: "",
              attemptNo: 1,
              maxAutoHealRounds: 2,
              status: "running",
              lastError: null,
              resultSummary: "处理中",
              previewUrl: null,
              dependsOnJobIds: [],
              deliverables: [],
              createdAt: 1_765_000_000_000,
              updatedAt: 1_765_000_000_000,
              finishedAt: null,
            },
            {
              id: "job-2",
              projectId: "proj-1",
              dispatchMessageId: null,
              orcaDispatchId: null,
              agentId: "antigravity",
              modelId: null,
              roleLabel: "美术",
              taskTitle: "重绘图标",
              worktreeMode: "branch",
              skillIds: [],
              specMd: "",
              attemptNo: 1,
              maxAutoHealRounds: 2,
              status: "done",
              lastError: null,
              resultSummary: "已完成",
              previewUrl: null,
              dependsOnJobIds: [],
              deliverables: [],
              createdAt: 1_765_000_000_000,
              updatedAt: 1_765_000_000_000,
              finishedAt: 1_765_000_010_000,
            },
          ]}
          dagTasks={[]}
          threadStatus="working"
          loading={false}
          autoRefresh={false}
          onToggleAutoRefresh={vi.fn()}
          refreshIntervalSec={10}
          lastUpdatedAt={1_765_000_000_000}
          onRefreshNow={vi.fn()}
          onSelectJob={vi.fn()}
          onBackToChat={vi.fn()}
        />,
      );

      const mobileFilter = screen.getByTestId("kanban-mobile-lane-filter");
      expect(mobileFilter.className).toContain("md:hidden");
      await user.click(within(mobileFilter).getByTestId("kanban-mobile-lane-executing"));
      expect(screen.getByTestId("kanban-column-executing").className).not.toContain("hidden md:flex");
      expect(screen.getByTestId("kanban-column-completed").className).toContain("hidden md:flex");
    });
  });

  describe("Mobile Redesign Integration in App (Global Home Landing, Zero Bottom Nav & Left Drawer)", () => {
    const originalFetch = globalThis.fetch;
    const originalInnerWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
      vi.restoreAllMocks();
    });

    function installMinimalAppFetchMock() {
      const now = 1_765_000_000_000;
      const project = makeProject();
      const json = (data: unknown) =>
        Promise.resolve(
          new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );

      globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/auth/me")) {
          return json({
            user: {
              id: "u1",
              username: "producer",
              displayName: "制作人",
              role: "admin",
              mustChangePassword: false,
              projectAccess: [],
            },
          });
        }
        if (url.includes("/api/dispatch/global/board")) {
          return json({
            generatedAt: now,
            capacity: { used: 1, max: 3, queued: 0 },
            projects: [],
            tasks: [],
            recentReports: [],
            totals: {
              projectCount: 1,
              activeProjectCount: 0,
              runningCount: 0,
              queuedCount: 0,
              attentionCount: 0,
              doneTodayCount: 0,
              reportCount: 0,
            },
          });
        }
        if (url.includes("/api/projects/proj-1/dispatch")) {
          return json({
            thread: {
              id: "th-1",
              projectId: "proj-1",
              status: "idle",
              summary: "",
              activeAgent: "opencode2",
              effectiveDispatcherAgent: "opencode2",
              updatedAt: now,
            },
            messages: [],
            hasMoreBefore: false,
            jobs: [],
            archivedJobsCount: 0,
            pendingDecisions: [],
            pendingEvolutions: [],
          });
        }
        if (url.includes("/api/projects/proj-1/knowledge")) {
          return json({
            workspaceRoot: "/tmp/frost-td",
            counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
            items: [],
          });
        }
        if (url.includes("/api/projects/proj-1/dag")) {
          return json({ projectId: "proj-1", tasks: [], edges: [] });
        }
        if (url.includes("/api/projects")) {
          return json({ projects: [project] });
        }
        if (url.includes("/api/dispatch/overview")) {
          return json({
            projects: [
              {
                projectId: "proj-1",
                projectName: "FrostTD",
                slug: "frost-td",
                engineType: "unity",
                status: "idle",
                totalJobsCount: 0,
                doneJobsCount: 0,
                activeWorkersCount: 0,
                pendingDecisionCount: 0,
                activeGoal: "",
                latestDigest: "",
                repoPath: null,
                dispatcherAgent: "opencode2",
                dispatcherModel: "",
                updatedAt: now,
              },
            ],
            pendingDecisions: [],
            pendingEvolutions: [],
          });
        }
        if (url.includes("/api/dispatch/runtime") || url.includes("/api/runtime/status")) {
          return json({
            ok: true,
            reachable: true,
            providers: [{ id: "opencode2", name: "OpenCode ACP", available: true }],
          });
        }
        if (url.includes("/api/dispatch/settings") || url.includes("/api/studio/settings")) {
          return json({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              workerAgent: "antigravity",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              updatedAt: now,
            },
          });
        }
        if (url.includes("/api/subscription/usage")) {
          return json({
            generatedAt: now,
            dailyBudgetUsd: 5,
            overall: {
              level: "plenty",
              label: "充裕",
              ratio: 0.2,
              percent: 20,
              enabledCount: 1,
              measurableCount: 1,
              unavailableCount: 0,
              bottleneckId: null,
              bottleneckName: null,
              totalTodayRuns: 2,
              totalActiveRuns: 0,
              totalTodayTokens: 1200,
              totalTodayCostUsd: 0.1,
            },
            items: [],
          });
        }
        if (url.includes("/healthz")) {
          return json({ ok: true, webBuildId: "dev", buildMismatch: false });
        }
        if (url.includes("/api/inbox")) {
          return json({ blockers: [], gates: [] });
        }
        return json({
          runners: [],
          chats: [],
          discussions: [],
          locks: [],
          waitQueue: [],
          tokens: [],
          skills: [],
          roles: [],
          members: [],
          templates: [],
          runs: [],
        });
      }) as typeof fetch;
    }

    it("lands on global_board (GlobalOverviewView) by default on mobile when no last project exists, renders Multica v2 44px header + Bottom-Sheet + 4-Tab/More bar, and sets v4 migration key", async () => {
      window.localStorage.setItem("gamestudio_active_tab", "chat");
      installMinimalAppFetchMock();
      const user = userEvent.setup();
      render(<App />);

      // 1. Lands on global_board -> GlobalOverviewView on mobile viewport with v4 migration key
      const home = await screen.findByTestId("global-overview-view");
      expect(home).toBeInTheDocument();
      expect(window.localStorage.getItem(MOBILE_HOME_MIGRATION_KEY)).toBe("1");

      // 2. Multica v2 bottom 4-Tab + More bar replaces legacy mobile-bottom-nav & quota strip
      expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
      expect(screen.queryByTestId("mobile-project-switcher-trigger")).toBeNull();
      const mobileTabBar = screen.getByTestId("mobile-tab-bar");
      expect(mobileTabBar).toHaveAttribute("data-multica-v2", "true");
      expect(within(mobileTabBar).queryByTestId("mobile-tab-bar-quota-strip")).toBeNull();

      // 3. 44px Multica v2 topbar shows clickable project pill with zero mode switcher
      const mobileHeader = screen.getByTestId("mobile-project-header");
      expect(mobileHeader).toHaveAttribute("data-multica-v2", "true");
      expect(within(mobileHeader).queryByTestId("workspace-mode-switcher")).toBeNull();
      const pill = within(mobileHeader).getByTestId("mobile-project-pill");
      expect(pill).toHaveTextContent("全部项目");

      // 4. Open Bottom-Sheet project switcher -> click FrostTD -> closes sheet & loads overview
      await user.click(pill);
      const sheet = await screen.findByTestId("mobile-project-sheet");
      expect(within(sheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();
      await user.click(within(sheet).getByTestId("mobile-project-sheet-item-proj-1"));
      expect(await screen.findByTestId(/mobile-tasks-list-view|work-item-detail-canvas|v3-tasks-empty-shell|project-task-kanban-board/)).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });

      // Switching via bottom tasks tab keeps Multica v2 header intact
      await user.click(within(mobileTabBar).getByTestId("mobile-tab-tasks"));
      const projectHeader = await screen.findByTestId("mobile-project-header");
      expect(within(projectHeader).getByTestId("mobile-header-context")).toHaveTextContent("FrostTD");
      expect(screen.queryByTestId("workspace-mode-switcher")).toBeNull();

      // 5. Return to Global Overview via Bottom-Sheet (preserves activeDomain; navigate to Board via More) and open Settings via More popover (verify desktop ProMode stays hidden on mobile)
      await user.click(within(projectHeader).getByTestId("mobile-project-pill"));
      const reopenedSheet = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(reopenedSheet).getByTestId("mobile-project-sheet-all-projects"));
      await user.click(within(mobileTabBar).getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-item-board"));
      await screen.findByTestId("global-overview-view");

      await user.click(within(mobileTabBar).getByTestId("mobile-tab-more"));
      const morePopover = await screen.findByTestId("mobile-more-popover");
      await user.click(within(morePopover).getByTestId("mobile-more-item-settings"));
      expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
      await user.click(screen.getByTestId("mobile-me-settings-general"));
      const settingsView = await screen.findByTestId("studio-settings-view", {}, { timeout: 5000 });
      expect(within(settingsView).queryByTestId("pro-mode-toggle")).toBeNull();
      const railDefaultRow = within(settingsView).getByTestId("settings-row-rail-default-mode");
      expect(railDefaultRow.className).toContain("hidden");
      expect(railDefaultRow.className).toContain("lg:flex");
    });

    it("keeps mobile stylesheet strictly token-based (--gs-*) with zero hardcoded forbidden Tailwind colors or hex codes", () => {
      const cssPath = path.join(WEB_ROOT, "src/styles/mobile-app.css");
      expect(fs.existsSync(cssPath)).toBe(true);
      const css = fs.readFileSync(cssPath, "utf8");
      expect(css).toContain("--gs-");
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css).not.toMatch(/indigo|cyan|slate-900/);
    });
  });
});

describe("[mobile-parity-and-update]", () => {
  function makeProject(overrides: Partial<Project> = {}): Project {
    const now = 1_765_000_000_000;
    return {
      id: overrides.id ?? "proj-1",
      name: overrides.name ?? "FrostTD",
      slug: overrides.slug ?? "frost-td",
      description: overrides.description ?? "塔防策略游戏",
      engineType: overrides.engineType ?? "unity",
      priority: overrides.priority ?? 50,
      status: overrides.status ?? "active",
      defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
      baseBranch: overrides.baseBranch ?? "main",
      gitRemote: overrides.gitRemote ?? "origin",
      artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
      settings: overrides.settings ?? {},
      createdAt: now,
      updatedAt: now,
    };
  }

  describe("Mobile Parity & Update UX", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
      window.localStorage.clear();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("UpdateDistributionSettingsCard displays installed native APK version and clear native_apk_required guidance", async () => {
      vi.spyOn(runtime, "getAppPlatformLabel").mockReturnValue("mobile");
      vi.spyOn(runtime, "isCapacitorRuntime").mockReturnValue(true);
      vi.spyOn(runtime, "isDesktopRuntime").mockReturnValue(false);
      vi.spyOn(runtime, "isMacDesktopPlatform").mockReturnValue(false);
      vi.spyOn(runtime, "isElectronRuntime").mockReturnValue(false);
      vi.spyOn(updateManager, "getInstalledMobileAppInfo").mockResolvedValue({
        platform: "android",
        versionName: "0.4.17",
        versionCode: 23,
        canRequestPackageInstalls: true,
        isDirectFlavor: true,
      });
      vi.spyOn(api, "getUpdateStatus").mockResolvedValue({
        channel: "stable",
        current: null,
        history: [],
      } as never);
      vi.spyOn(api, "getHealthz").mockResolvedValue({
        status: "ok",
        version: "0.6.4",
        webBuildId: "latest-b35",
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      } as never);
      vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
        status: "update_available",
        platform: "mobile",
        checkedAt: Date.now(),
        sourceLabel: "GitHub Releases",
        message: "检测到新版 Android 安装包 v0.6.4，需升级原生壳后恢复界面热更新",
        mobilePlan: {
          action: "native_apk_required",
          reason: "installed_below_min_native",
          androidApk: {
            version: "0.6.4",
            versionCode: 35,
            minNativeVersion: "0.5.0",
            url: "https://example.com/app.apk",
            sha256: "abc",
            sizeBytes: 8_000_000,
            flavor: "direct",
            abi: "arm64-v8a",
          },
          webBundle: {
            version: "0.6.4",
            buildId: "latest-b35",
            minNativeVersion: "0.5.0",
            minServerApiVersion: "0.5.0",
            url: "https://example.com/web.zip",
            sha256: "def",
            sizeBytes: 3_500_000,
          },
        },
        requiresMeteredConfirm: false,
      } as never);

      render(<UpdateDistributionSettingsCard canManage={true} />);

      await waitFor(() => {
        expect(screen.getByTestId("update-version-summary").textContent).toContain("v0.4.17 (b23)");
      });

      await userEvent.click(screen.getByTestId("update-check-button"));

      await waitFor(() => {
        const banner = screen.getByTestId("update-native-apk-required-banner");
        expect(banner.textContent).toContain("0.5.0");
        expect(banner.textContent).toContain("APK");
      });
    });

    it("NativeUpdateToast uses responsive mobile-safe horizontal insets", async () => {
      vi.spyOn(runtime, "isNativeAppRuntime").mockReturnValue(true);
      vi.spyOn(updateManager, "loadUpdatePreferences").mockReturnValue({
        channel: "stable",
        autoCheck: true,
        promptOnMeteredLargePackage: true,
        mirrorBaseUrl: "",
        githubRepo: "owner/repo",
      } as never);
      vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
        status: "update_available",
        platform: "mobile",
        checkedAt: Date.now(),
        message: "发现新版界面",
        mobilePlan: {
          action: "web_ota",
          reason: "newer_web_bundle",
          webBundle: {
            version: "0.6.4",
            buildId: "b35-web",
            minNativeVersion: "0.5.0",
            minServerApiVersion: "0.5.0",
            url: "https://example.com/web.zip",
            sha256: "abc",
            sizeBytes: 1024,
          },
        },
        requiresMeteredConfirm: false,
      } as never);

      vi.useFakeTimers();
      render(<NativeUpdateToast serverVersion="0.6.4" />);
      await vi.advanceTimersByTimeAsync(2600);
      vi.useRealTimers();

      const toast = await screen.findByTestId("native-update-toast");
      expect(toast.className).toContain("left-3");
      expect(toast.className).toContain("right-3");
      expect(toast.className).toContain("sm:left-auto");
      expect(toast.className).toContain("sm:right-4");
    });

    it("MobileNavDrawer provides studio-global parity shortcuts, conditional project team leaf, and preserves minimalist footer", async () => {
      const onSelectGlobalTab = vi.fn();
      const onOpenProjectView = vi.fn();
      const proj = makeProject({ id: "p1", slug: "frost-td" });

      render(
        <MobileNavDrawer
          open={true}
          onClose={vi.fn()}
          activeTab="chat"
          projectViewMode="chat"
          effectiveProjectId="p1"
          projects={[proj]}
          overviewByProjectId={new Map()}
          dagByProject={{}}
          knowledgeCountByProject={{}}
          triageCount={3}
          connectionLabel="局域网"
          canManageProjects={true}
          refreshingRuntime={false}
          isProjectSubviewUnread={() => false}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={vi.fn()}
          onSelectGlobalTab={onSelectGlobalTab}
          showMemberTemplates={true}
          teamVisibleByProject={{ p1: true }}
          onSelectProjectChat={vi.fn()}
          onOpenProjectView={onOpenProjectView}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="Owner"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          quotaPopoverOpen={false}
          onQuotaPopoverOpenChange={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );

      // P1-08 simplified drawer keeps global overview, member templates, global settings, and omits legacy global nav tree
      expect(screen.getByTestId("drawer-global-home")).toHaveTextContent("全局总览");
      expect(screen.queryByTestId("mobile-drawer-nav-global_board")).toBeNull();
      expect(screen.queryByTestId("mobile-drawer-nav-global_chat")).toBeNull();
      expect(screen.queryByTestId("mobile-drawer-nav-triage")).toBeNull();
      expect(screen.queryByTestId("mobile-drawer-nav-capabilities")).toBeNull();
      expect(screen.getByTestId("drawer-global-member-templates")).toBeTruthy();
      expect(screen.getByTestId("drawer-global-settings")).toBeTruthy();

      await userEvent.click(screen.getByTestId("drawer-global-member-templates"));
      expect(onSelectGlobalTab).toHaveBeenCalledWith("member_templates");

      const commLeaf = screen.getByTestId("drawer-project-frost-td-comm");
      await userEvent.click(commLeaf);
      expect(onOpenProjectView).toHaveBeenCalledWith("p1", "comm");

      const footer = screen.getByTestId("mobile-drawer-footer");
      expect(within(footer).queryByTestId("mobile-drawer-nav-settings")).toBeNull();
      expect(within(footer).queryByTestId("mobile-drawer-logout")).toBeNull();
    });
  });
});

describe("[mobile-tasks-master-detail]", () => {
  const NOW = 1_700_000_000_000;

  const PROJECT: Project = {
    id: "proj-mob-tasks",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "移动端任务主从测试项目",
    engineType: "unity",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const WORK_ITEMS: WorkItem[] = [
    {
      id: "wi-mob-1",
      projectId: PROJECT.id,
      number: 1,
      title: "Boss 二阶段弹幕前摇",
      descriptionMd: "补充可读性提示",
      status: "in_progress",
      priority: "p0",
      ownerMemberId: "mem-owner",
      assigneeMemberId: null,
      parentItemId: null,
      milestoneId: null,
      phaseName: "",
      isMilestone: false,
      progressPct: 50,
      dueAt: null,
      labels: [],
      version: 1,
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW + 1000,
    },
    {
      id: "wi-mob-2",
      projectId: PROJECT.id,
      number: 2,
      title: "移动端 HUD 字库裁剪",
      descriptionMd: "控制中文字库体积",
      status: "planned",
      priority: "p1",
      ownerMemberId: "mem-owner",
      assigneeMemberId: null,
      parentItemId: null,
      milestoneId: null,
      phaseName: "",
      isMilestone: false,
      progressPct: 0,
      dueAt: null,
      labels: [],
      version: 1,
      archivedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ] as unknown as WorkItem[];

  function TasksHarness({ includeMobileTabBar = true }: { includeMobileTabBar?: boolean }) {
    const [activeTab, setActiveTab] = useState<StudioTab>("chat");
    const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>("board");
    const [selectedProjectId, setSelectedProjectId] = useState<string>(PROJECT.id);
    const [col2Open, setCol2Open] = useState<boolean>(true);

    const mockStudio = {
      authStatus: "authenticated",
      projects: [PROJECT],
      selectedProjectId,
      setSelectedProjectId,
      activeTab,
      setActiveTab,
      projectViewMode,
      setProjectViewMode,
      openProjectView: (pid: string, mode: ProjectViewMode) => {
        setSelectedProjectId(pid);
        setProjectViewMode(mode);
        setActiveTab("chat");
      },
      col2Open,
      setCol2Open,
      dagByProject: {},
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      workItemsVersionByProject: {},
      dispatchVersionByProject: {},
      orgMembersVersionByProject: {},
      members: [],
      currentMemberId: null,
      user: { id: "u-1", username: "owner", displayName: "Owner", role: "owner" },
      orgFeatureFlags: { org_work_items_board_v1: true },
      refreshAll: vi.fn(),
    } as unknown as StudioContextValue;

    return (
      <StudioContext.Provider value={mockStudio}>
        <WorkspaceV3Provider>
          <div className="flex h-screen flex-col">
            <div className="min-h-0 flex-1 overflow-hidden">
              <ProjectBoardHome />
            </div>
            {includeMobileTabBar ? (
              <MobileTabBar
                activeTab="project"
                needsYouCount={0}
                runningAgentsCount={0}
                onSelectTab={() => undefined}
                usage={null}
                usageLoading={false}
                usageError={null}
                quotaOpen={false}
                onQuotaOpenChange={() => undefined}
                onRefreshUsage={() => undefined}
                onOpenQuotaSettings={() => undefined}
              />
            ) : null}
          </div>
        </WorkspaceV3Provider>
      </StudioContext.Provider>
    );
  }

  describe("P1-R2-03 Mobile tasks master-detail flow", () => {
    beforeEach(() => {
      resetWorkCol2Store();
      clearProjectOverviewCache(PROJECT.id);
      vi.restoreAllMocks();
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: WORK_ITEMS } as never);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], tasks: [] } as never);
      vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
      vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
        activePlan: null,
        plans: [],
        expandedTicketsByPlanId: {},
      } as never);
      vi.spyOn(api, "getWorkItemDetail").mockImplementation(async (_pid, id) => {
        const item = WORK_ITEMS.find((w) => w.id === id) ?? WORK_ITEMS[0]!;
        return {
          item,
          events: [],
          links: [],
          checklists: [],
          dependencies: [],
          dependents: [],
          children: [],
          linkedJobs: [],
          linkedTickets: [],
        } as never;
      });
    });

    it("Mobile (390px): opens task list -> detail with ← 返回任务 -> back to list -> detail -> re-tap 任务 tab returns to list", async () => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      const user = userEvent.setup();
      render(<TasksHarness />);

      // 1. Lands on mobile task list (NOT dead-end auto-selected detail)
      const listView = await screen.findByTestId("mobile-tasks-list-view");
      expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();
      const taskRow = await within(listView).findByTestId("col2-work-item-wi-mob-1");

      // 2. Tap task row -> enters detail with ← 返回任务 button
      await user.click(taskRow);
      await screen.findByTestId("work-item-detail-canvas");
      const backBtn = await screen.findByTestId("mobile-task-detail-back");
      expect(backBtn).toHaveTextContent("返回任务");

      // 3. Tap ← 返回任务 -> back to mobile task list
      await user.click(backBtn);
      await screen.findByTestId("mobile-tasks-list-view");
      expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();

      // 4. Re-enter detail, then re-tap bottom 任务 tab -> returns to mobile task list
      await user.click(await screen.findByTestId("col2-work-item-wi-mob-2"));
      await screen.findByTestId("work-item-detail-canvas");
      await user.click(screen.getByTestId("mobile-tab-tasks"));
      await waitFor(() => {
        expect(screen.getByTestId("mobile-tasks-list-view")).toBeInTheDocument();
        expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();
      });
    });

    it("Desktop (1440px): preserves IssueStudio auto-select with zero back button", async () => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      render(<TasksHarness includeMobileTabBar={false} />);

      await screen.findByTestId("work-item-detail-canvas");
      expect(screen.queryByTestId("mobile-tasks-list-view")).toBeNull();
      expect(screen.queryByTestId("work-detail-back-to-board")).toBeNull();
      expect(screen.queryByTestId("mobile-task-detail-back")).toBeNull();
    });
  });
});
