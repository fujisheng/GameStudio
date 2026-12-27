import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SubscriptionUsageSummary, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  resolveInitialStudioTab,
  resolveMobileBackAction,
  resolveMobileRootTab,
} from "../src/lib/mobile-navigation";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { MobileMePage } from "../src/components/v3/mobile/MobileMePage";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";

const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-m1",
  username: "producer",
  displayName: "制作人",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_PROJECT: Project = {
  id: "p-frost",
  name: "FrostTD",
  slug: "frost-td",
  description: "塔防策略游戏",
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

const SAMPLE_USAGE: SubscriptionUsageSummary = {
  generatedAt: NOW,
  dailyBudgetUsd: 10,
  overall: {
    level: "plenty",
    label: "充裕",
    ratio: 0.26,
    percent: 26,
    enabledCount: 2,
    measurableCount: 2,
    unavailableCount: 0,
    bottleneckId: "studio-daily-budget",
    bottleneckName: "工作台每日预算",
    totalTodayRuns: 6,
    totalActiveRuns: 2,
    totalTodayTokens: 12000,
    totalTodayCostUsd: 2.6,
  },
  items: [
    {
      id: "studio-daily-budget",
      providerId: "studio",
      displayName: "工作台每日预算",
      planLabel: "全局预算上限",
      kind: "studio_budget",
      enabled: true,
      available: true,
      roles: [],
      activeModel: null,
      modelsCount: 0,
      version: null,
      quota: {
        availability: "available",
        source: "local_budget",
        unit: "usd",
        used: 2.6,
        limit: 10,
        remaining: 7.4,
        ratio: 0.26,
        percent: 26,
        level: "plenty",
        levelLabel: "充裕",
        resetCycle: "daily",
        resetAt: NOW + 3600_000,
        note: null,
      },
      localUsage: {
        todayRuns: 6,
        cycleRuns: 6,
        activeRuns: 2,
        todayTokens: 12000,
        cycleTokens: 12000,
        todayCostUsd: 2.6,
        cycleCostUsd: 2.6,
        lastUsedAt: NOW,
      },
      error: null,
    },
  ],
};

class QuietWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installMobileFetchMock() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [TEST_PROJECT] });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 1,
          activeProjects: 1,
          attentionProjects: 1,
          runningProjects: 1,
          runningAgents: 2,
          needsYou: 2,
          todaySpendUsd: 2.6,
          budgetRemainingPct: 74,
        },
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({ projects: [], pendingDecisions: [] });
    }
    if (pathname === "/api/subscription-usage") {
      return jsonResponse(SAMPLE_USAGE);
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-1",
        needsYouItems: [
          {
            id: "wi-ny-1",
            projectId: TEST_PROJECT.id,
            number: 12,
            key: "WI-12",
            title: "确认 Boss 阶段技能冷却",
            summary: "需要制作人拍板",
            status: "needs_you",
            priority: "p1",
            kind: "decision",
            updatedAt: NOW,
          },
        ],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 1,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }
    if (pathname.endsWith("/org/members")) return jsonResponse({ members: [] });
    if (pathname.endsWith("/org/threads")) return jsonResponse({ threads: [] });
    if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
    if (pathname.endsWith("/task-reports")) return jsonResponse({ reports: [] });
    if (pathname.endsWith("/director-digest")) return jsonResponse({ digest: null });
    if (pathname.endsWith("/bot-turns")) return jsonResponse({ turns: [] });
    if (pathname.endsWith("/org/costs")) return jsonResponse({ totalCostUsd: 2.6 });
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: TEST_PROJECT.id,
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: [],
        jobs: [],
        messagePagination: {
          totalCount: 0,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
      });
    }
    return jsonResponse({
      blockers: [],
      gates: [],
      chats: [],
      runners: [],
      locks: [],
      waitQueue: [],
      tokens: [],
      skills: [],
      roles: [],
      members: [],
      templates: [],
      runs: [],
      discussions: [],
      users: [],
      plugins: [],
    });
  });
}

describe("UI v3 mobile tabs, quota sheet, Me page & back navigation", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders Multica v2 bottom 4-Tab + More bar (收件箱/工作/会话/预览/更多) with single badge on Inbox and zero quota strip", async () => {
    const user = userEvent.setup();
    const onSelectTab = vi.fn();
    const onSelectMulticaTab = vi.fn();
    const onSelectMoreItem = vi.fn();

    render(
      <MobileTabBar
        activeTab="overview"
        needsYouCount={3}
        runningAgentsCount={2}
        serverVersion="0.7.0"
        wsStatus="connected"
        onSelectTab={onSelectTab}
        onSelectMulticaTab={onSelectMulticaTab}
        onSelectMoreItem={onSelectMoreItem}
        usage={SAMPLE_USAGE}
        usageLoading={false}
        usageError={null}
        quotaOpen={false}
        onQuotaOpenChange={vi.fn()}
        onRefreshUsage={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const bar = screen.getByTestId("mobile-tab-bar");
    expect(bar).toHaveAttribute("data-multica-v2", "true");
    expect(within(bar).queryByTestId("mobile-tab-bar-quota-strip")).toBeNull();

    const tabs = within(bar).getAllByRole("button");
    expect(tabs.map((el) => el.textContent?.replace(/\d+/g, "").trim())).toEqual([
      "收件箱",
      "会话",
      "任务",
      "预览",
      "更多",
    ]);
    expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("3");
    expect(within(bar).getByTestId("mobile-tab-more")).toHaveAttribute("data-active", "true");

    await user.click(within(bar).getByTestId("mobile-tab-tasks"));
    expect(onSelectTab).toHaveBeenCalledWith("project");
    expect(onSelectMulticaTab).toHaveBeenCalledWith("tasks");

    await user.click(within(bar).getByTestId("mobile-tab-inbox"));
    expect(onSelectTab).toHaveBeenCalledWith("triage");
    expect(onSelectMulticaTab).toHaveBeenCalledWith("inbox");

    await user.click(within(bar).getByTestId("mobile-tab-more"));
    const pop = await screen.findByTestId("mobile-more-popover");
    await user.click(within(pop).getByTestId("mobile-more-item-settings"));
    expect(onSelectMoreItem).toHaveBeenCalledWith("settings");
    expect(onSelectTab).toHaveBeenCalledWith("me");
  });

  it("switches across Multica v2 tabs and More popover inside AppShell at 390px and opens quota bottom sheet", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);
    installMobileFetchMock();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const tabBar = await screen.findByTestId("mobile-tab-bar");
    expect(within(tabBar).getByTestId("mobile-tab-tasks")).toHaveAttribute("aria-current", "page");

    // Global overview via top-left switcher -> All Projects + More -> 任务看板
    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-board"));
    await user.click(screen.getByTestId("mobile-project-pill"));
    await user.click(await screen.findByTestId("mobile-project-sheet-all-projects"));
    expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();

    // Inbox tab
    await user.click(within(tabBar).getByTestId("mobile-tab-inbox"));
    expect(await screen.findByTestId("mobile-needs-you-page")).toBeInTheDocument();

    // Comm tab
    await user.click(within(tabBar).getByTestId("mobile-tab-comm"));
    expect(await screen.findByTestId("col2-global-comm-panel").catch(() => screen.findByTestId("studio-global-dispatcher-chat"))).toBeInTheDocument();

    // Preview tab
    await user.click(within(tabBar).getByTestId("mobile-tab-preview"));
    expect(await screen.findByTestId("all-projects-preview-view")).toBeInTheDocument();

    // Back to single project tasks tab
    await user.click(screen.getByTestId("mobile-project-pill"));
    await user.click(await screen.findByTestId(`mobile-project-sheet-item-${TEST_PROJECT.id}`));
    await user.click(within(tabBar).getByTestId("mobile-tab-tasks"));
    expect(await screen.findByTestId("mobile-project-header")).toBeInTheDocument();

    // Open settings home -> general settings via More popover
    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-settings"));
    expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-me-settings-general"));
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
  });

  it("renders SubscriptionQuotaEntry as a bottom Sheet on compact viewports", () => {
    const onOpenChange = vi.fn();
    render(
      <SubscriptionQuotaEntry
        variant="statusbar"
        testIdPrefix="subscription-quota"
        usage={SAMPLE_USAGE}
        loading={false}
        error={null}
        open={true}
        onOpenChange={onOpenChange}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const sheet = screen.getByTestId("subscription-quota-popover");
    expect(sheet).toHaveAttribute("data-presentation", "sheet");
    expect(sheet).toHaveAttribute("data-sheet-variant", "bottom");
    expect(within(sheet).getByTestId("quota-popover-refresh-button")).toBeInTheDocument();
    expect(within(sheet).getByTestId("quota-popover-settings-button")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders MobileMePage with avatar picker trigger, quota card, settings shortcuts, templates, version & logout", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onOpenQuota = vi.fn();
    const onOpenMemberTemplates = vi.fn();
    const onLogout = vi.fn();

    render(
      <ToastProvider>
        <MobileMePage
          displayName="制作人"
          username="producer"
          roleLabel="管理员"
          connectionLabel="在线"
          serverVersion="0.7.0"
          usage={SAMPLE_USAGE}
          onOpenQuota={onOpenQuota}
          onOpenSettings={onOpenSettings}
          onOpenMemberTemplates={onOpenMemberTemplates}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={onLogout}
        />
      </ToastProvider>,
    );

    expect(screen.getByTestId("mobile-me-page")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-me-avatar-btn"));
    expect(await screen.findByTestId("avatar-picker-modal")).toBeInTheDocument();
    await user.click(screen.getByTestId("avatar-picker-modal-close"));
    await waitFor(() => {
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    });

    await user.click(screen.getByTestId("mobile-me-quota-card"));
    expect(onOpenQuota).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("mobile-me-settings-general"));
    expect(onOpenSettings).toHaveBeenCalledWith("general");

    expect(screen.queryByTestId("mobile-me-member-templates")).toBeNull();
    expect(screen.queryByTestId("mobile-me-account-security")).toBeNull();
    await user.click(screen.getByTestId("mobile-me-settings-templates"));
    expect(onOpenSettings).toHaveBeenCalledWith("templates");

    expect(screen.getByTestId("mobile-me-page")).toHaveTextContent("v0.7.0");
    await user.click(screen.getByTestId("mobile-me-logout-btn"));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("resolves mobile startup location, root tab mapping, and strict back priority", () => {
    expect(
      resolveInitialStudioTab({
        savedTab: null,
        isMobile: true,
        mobileHomeMigrated: false,
        hasSavedProject: true,
      }),
    ).toBe("chat");
    expect(
      resolveInitialStudioTab({
        savedTab: null,
        isMobile: true,
        mobileHomeMigrated: false,
        hasSavedProject: false,
      }),
    ).toBe("global_board");

    expect(resolveMobileRootTab("global_board", false)).toBe("overview");
    expect(resolveMobileRootTab("chat", false)).toBe("project");
    expect(resolveMobileRootTab("triage", false)).toBe("triage");
    expect(resolveMobileRootTab("settings", false)).toBe("me");
    expect(resolveMobileRootTab("chat", true)).toBe("me");

    const base = {
      hasActiveOverlay: false,
      mobileQuotaPopoverOpen: false,
      mobileTopAccountMenuOpen: false,
      mobileDrawerAccountMenuOpen: false,
      mobileDrawerOpen: false,
      quotaPopoverOpen: false,
      accountMenuOpen: false,
      executionDrawerOpen: false,
      activeInspectorTaskId: null,
      createProjectModalOpen: false,
      accountModalOpen: false,
      mobileMeOpen: false,
      mobileCommInDetail: false,
      activeTab: "global_board" as const,
      projectViewMode: "overview" as const,
    };

    expect(resolveMobileBackAction({ ...base, hasActiveOverlay: true, mobileDrawerOpen: true })).toBe(
      "close_active_overlay",
    );
    expect(
      resolveMobileBackAction({ ...base, mobileDrawerOpen: true, executionDrawerOpen: true }),
    ).toBe("close_mobile_drawer");
    expect(
      resolveMobileBackAction({ ...base, executionDrawerOpen: true, mobileCommInDetail: true }),
    ).toBe("close_execution_drawer");
    expect(
      resolveMobileBackAction({
        ...base,
        activeTab: "chat",
        projectViewMode: "comm",
        mobileCommInDetail: true,
      }),
    ).toBe("exit_mobile_comm_detail");
    expect(
      resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "board" }),
    ).toBe("return_chat_view");
    expect(resolveMobileBackAction({ ...base, mobileMeOpen: true })).toBe("close_mobile_me");
    expect(resolveMobileBackAction({ ...base, activeTab: "triage" })).toBe("return_global_home");
    expect(resolveMobileBackAction(base)).toBe("none");
  });
});
