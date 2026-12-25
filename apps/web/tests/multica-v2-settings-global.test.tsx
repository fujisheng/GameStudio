import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SubscriptionUsageSummary, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { ToastProvider } from "../src/components/ui/Toast";
import { api } from "../src/lib/api";
import { formatSidebarFooterQuotaLabel } from "../src/lib/subscription-usage-ui";
import { AUTOMATION_PROJECT_KEY } from "../src/lib/v3/workspace-state";

const NOW = 1_766_500_000_000;
const WEB_ROOT = path.resolve(__dirname, "..");

const ADMIN_USER: User = {
  id: "u-tc",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: [
    "view",
    "discuss",
    "task_manage",
    "project_manage",
    "governance_manage",
    "user_manage",
  ],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_A: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "太空肉鸽动作",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_B: Project = {
  id: "p-abyss",
  name: "深渊棋局",
  slug: "abyss-chess",
  description: "暗黑战棋策略",
  engineType: "godot",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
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

function makeUsageSummary(
  overrides?: Partial<SubscriptionUsageSummary["overall"]>,
): SubscriptionUsageSummary {
  return {
    generatedAt: NOW,
    dailyBudgetUsd: 0,
    overall: {
      level: "unknown",
      label: "未知",
      ratio: null,
      percent: null,
      enabledCount: 0,
      measurableCount: 0,
      unavailableCount: 0,
      bottleneckId: null,
      bottleneckName: null,
      totalTodayRuns: 0,
      totalActiveRuns: 0,
      totalTodayTokens: 0,
      totalTodayCostUsd: 0,
      ...overrides,
    },
    items: [],
  };
}

function installTrackCMockFetch(usage: SubscriptionUsageSummary = makeUsageSummary()) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3961").pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: ADMIN_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJECT_A, PROJECT_B] });
    }
    if (pathname === "/api/runtime/usage") {
      return jsonResponse(usage);
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          outputLanguage: "zh-CN",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          fastPathEnabled: true,
          tierT1Model: "",
          tierT2Model: "",
          tierT3Model: "",
          dailyBudgetUsd: 0,
          workerStallTimeoutSec: 900,
          evolutionMode: "approval_required",
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          taskRouting: {},
          updatedAt: NOW,
        },
      });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 2,
          activeProjects: 2,
          attentionProjects: 1,
          runningProjects: 1,
          runningAgents: 2,
          needsYou: 1,
          todaySpendUsd: 3.4,
          budgetRemainingPct: 80,
        },
        projects: [
          {
            pulse: {
              id: PROJECT_A.id,
              projectId: PROJECT_A.id,
              name: PROJECT_A.name,
              projectName: PROJECT_A.name,
              slug: PROJECT_A.slug,
              engineType: PROJECT_A.engineType,
              status: "active",
              runningCount: 2,
              doneCount: 4,
              totalCount: 6,
              latestDigest: "正在推进核心波次",
              updatedAt: NOW,
            },
            milestone: { id: "m1", title: "M1 垂直切片", progressPct: 67, dueAt: NOW + 86_400_000 },
            keyItem: null,
            directorSnippet: { text: "核心战斗已可试玩。", at: NOW },
            runningMembers: [],
            needsYouCount: 0,
            todaySpendUsd: 2.1,
            health: "normal",
          },
          {
            pulse: {
              id: PROJECT_B.id,
              projectId: PROJECT_B.id,
              name: PROJECT_B.name,
              projectName: PROJECT_B.name,
              slug: PROJECT_B.slug,
              engineType: PROJECT_B.engineType,
              status: "active",
              runningCount: 0,
              doneCount: 1,
              totalCount: 4,
              latestDigest: "等待拍板",
              updatedAt: NOW,
            },
            milestone: { id: "m2", title: "M2 棋盘原型", progressPct: 25, dueAt: NOW + 86_400_000 },
            keyItem: null,
            directorSnippet: { text: "等待规则拍板。", at: NOW },
            runningMembers: [],
            needsYouCount: 1,
            todaySpendUsd: 1.3,
            health: "attention",
          },
        ],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: PROJECT_A.id,
            projectName: PROJECT_A.name,
            runningCount: 2,
            pendingDecisionCount: 0,
          },
          {
            projectId: PROJECT_B.id,
            projectName: PROJECT_B.name,
            runningCount: 0,
            pendingDecisionCount: 1,
          },
        ],
        pendingDecisions: [],
      });
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-owner",
        needsYouItems: [
          {
            id: "ny-b-1",
            source: "work_item",
            projectId: PROJECT_B.id,
            projectName: PROJECT_B.name,
            title: "确认棋盘尺寸",
            summary: "等待 Owner 拍板",
            status: "waiting_for_user",
            createdAt: NOW,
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
    if (pathname.endsWith("/org/members")) {
      return jsonResponse({ members: [] });
    }
    if (pathname.endsWith("/org/threads")) {
      return jsonResponse({ threads: [] });
    }
    if (pathname.endsWith("/automations")) {
      return jsonResponse({ automations: [] });
    }
    if (pathname.endsWith("/org/costs")) {
      return jsonResponse({
        projectId: PROJECT_B.id,
        windowDays: 7,
        coordinationCostUsd: 0,
        coordinationTurns: 0,
        coordinationTokens: 0,
        executionCostUsd: 0,
        executionTokens: 0,
        totalCostUsd: 0,
        overheadRatioPct: 0,
        heldTurns: 0,
        heldByReason: {},
        dailyBudgetUsd: 0,
        byMember: [],
        byItem: [],
      });
    }
    if (pathname.endsWith("/org/bot-turns")) {
      return jsonResponse({ turns: [], pool: null });
    }
    if (pathname.endsWith("/org/guardrails")) {
      return jsonResponse({
        config: {
          maxHopCount: 4,
          maxConsecutiveBotMessagesInThread: 6,
          maxTurnsPerBotPerHour: 30,
          maxTurnsPerBotPerDay: 300,
          defaultBotDailyTokens: 200000,
          defaultBotDailyUsd: 5,
          projectDailyBudgetUsd: 10,
          maxConsecutiveEmptyTurns: 3,
          ticketFailureCircuitBreakerThreshold: 3,
          suppressBotAckOnlyMessages: true,
          botPoolProjectConcurrency: 2,
          botPoolStudioConcurrency: 4,
          defaultAllowR2CodeSummary: false,
        },
        events: [],
      });
    }
    if (pathname.endsWith("/dispatch")) {
      const pid = pathname.includes(PROJECT_B.id) ? PROJECT_B.id : PROJECT_A.id;
      return jsonResponse({
        thread: {
          projectId: pid,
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
      items: [],
    });
  });
}

function renderApp() {
  return render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
}

describe("Multica UI v2 Track C: Global Overview, Settings handoff, Project Settings & Zero Quota", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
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

  it("renders 48px Global Overview header, 4 neutral KPI cards, studio tools, zero cold-start RightDock, and sync-switches project on pulse card click", async () => {
    installTrackCMockFetch();
    renderApp();

    fireEvent.click(await screen.findByTestId("v1-nav-all-projects"));
    const overview = await screen.findByTestId("global-overview-view");

    // 48px desktop PageHeader
    expect(within(overview).getByTestId("global-page-header")).toBeInTheDocument();

    // Filter pills
    expect(within(overview).getByTestId("global-filter-tab-all")).toBeInTheDocument();
    expect(within(overview).getByTestId("global-filter-tab-attention")).toBeInTheDocument();
    expect(within(overview).getByTestId("global-filter-tab-running")).toBeInTheDocument();
    expect(within(overview).getByTestId("global-filter-tab-needs_you")).toBeInTheDocument();

    // Exactly 4 neutral KPI cards
    const kpis = await within(overview).findByTestId("global-overview-kpis");
    expect(kpis).toHaveAttribute("data-kpi-count", "4");
    expect(kpis.querySelectorAll(".gs-v3-global-kpi-card")).toHaveLength(4);

    // Studio tools menu trigger replaces bottom 7-pill bar
    const toolsTrigger = within(overview).getByTestId("global-studio-tools-trigger");
    fireEvent.click(toolsTrigger);
    const toolsMenu = await screen.findByTestId("global-studio-tools-menu");
    expect(within(toolsMenu).getByText("全局调度")).toBeInTheDocument();
    expect(within(toolsMenu).getByText("方案讨论室")).toBeInTheDocument();
    expect(within(toolsMenu).getByText("工作流编排")).toBeInTheDocument();
    expect(within(toolsMenu).getByText("创作工作室")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Zero cold-start RightDock popup
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Clicking 「进入沟通」 on card B enters comm without bubbling to board
    const cardB = await within(overview).findByTestId(`project-pulse-card-${PROJECT_B.id}`);
    fireEvent.click(within(cardB).getByRole("button", { name: "进入沟通" }));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveTextContent("深渊棋局");
    });

    // Return to global overview, click pulse card body -> sync-switches top switcher and enters board
    fireEvent.click(screen.getByTestId("v1-nav-all-projects"));
    const cardA = await screen.findByTestId(`project-pulse-card-${PROJECT_A.id}`);
    fireEvent.click(cardA);
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveTextContent("星际幸存者");
      expect(screen.getByTestId("board-page-header")).toHaveTextContent("星际幸存者");
    });
  });

  it("hides redundant topbar-back-button when activeTab is settings and returns via V1SettingsSidebar", async () => {
    installTrackCMockFetch();
    renderApp();

    // Navigate from board into settings (records drill navigation target)
    await screen.findByTestId("project-switcher-trigger");
    fireEvent.click(screen.getByTestId("v1-footer-settings-btn"));

    const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
    expect(within(settingsSidebar).getByTestId("settings-back-to-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    fireEvent.click(within(settingsSidebar).getByTestId("settings-back-to-workspace"));
    await waitFor(() => {
      expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
    });
  });

  it("routes 项目设置 from V1Sidebar & ProjectSwitcherPopover to project-scoped dispatch settings and wires DeleteProjectConfirmDialog", async () => {
    const user = userEvent.setup();
    const deleteSpy = vi.spyOn(api, "deleteProject").mockResolvedValue({ ok: true } as never);
    installTrackCMockFetch();
    renderApp();

    // Switch to Project B via top switcher
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId(`project-switcher-item-${PROJECT_B.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveTextContent("深渊棋局");
    });

    // Open project settings from V1Sidebar menu
    await user.click(screen.getByTestId("project-sidebar-menu-trigger"));
    await user.click(await screen.findByTestId("sidebar-project-settings"));

    const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
    expect(window.localStorage.getItem(AUTOMATION_PROJECT_KEY)).toBe(PROJECT_B.id);
    expect(within(settingsSidebar).getByTestId("settings-nav-dispatch")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(settingsSidebar).getByTestId("settings-nav-general")).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    // Settings project danger zone opens DeleteProjectConfirmDialog requiring exact name
    const settingsDeleteBtn = await screen.findByTestId("settings-project-delete-btn");
    await user.click(settingsDeleteBtn);
    const settingsDialog = await screen.findByTestId("delete-project-confirm-dialog");
    expect(settingsDialog).toHaveAttribute("role", "dialog");
    const confirmBtn1 = screen.getByTestId(
      "delete-project-confirm-dialog-confirm",
    ) as HTMLButtonElement;
    expect(confirmBtn1.disabled).toBe(true);
    await user.click(within(settingsDialog).getByRole("button", { name: "取消" }));

    // Return to workspace and open 项目设置 from ProjectSwitcherPopover
    await user.click(within(settingsSidebar).getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-project-settings"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-nav-dispatch")).toHaveAttribute("data-active", "true");
    });
    await user.click(screen.getByTestId("settings-back-to-workspace"));

    // Open DeleteProjectConfirmDialog from V1Sidebar project menu and confirm delete
    await user.click(await screen.findByTestId("project-sidebar-menu-trigger"));
    await user.click(await screen.findByTestId("project-sidebar-delete-action"));
    const menuDialog = await screen.findByTestId("delete-project-confirm-dialog");
    expect(menuDialog).toHaveAttribute("role", "dialog");
    const confirmBtn2 = screen.getByTestId(
      "delete-project-confirm-dialog-confirm",
    ) as HTMLButtonElement;
    expect(confirmBtn2.disabled).toBe(true);
    await user.type(within(menuDialog).getByRole("textbox"), "深渊棋局");
    expect(confirmBtn2.disabled).toBe(false);
    await user.click(confirmBtn2);

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(PROJECT_B.id);
    });
  });

  it("displays calm neutral labels instead of misleading 0% for zero/unconfigured quota and opens 额度与订阅", async () => {
    expect(formatSidebarFooterQuotaLabel(null, false).label).toBe("额度与订阅");
    expect(formatSidebarFooterQuotaLabel(makeUsageSummary(), false).label).toBe("未配置额度");
    expect(
      formatSidebarFooterQuotaLabel(
        makeUsageSummary({
          level: "critical",
          label: "已达上限",
          ratio: 1,
          percent: 100,
          measurableCount: 1,
          totalTodayCostUsd: 0,
        }),
        false,
      ).label,
    ).not.toContain("0%");
    expect(
      formatSidebarFooterQuotaLabel(
        makeUsageSummary({
          level: "plenty",
          label: "充裕",
          ratio: 0.32,
          percent: 32,
          measurableCount: 1,
        }),
        false,
      ).label,
    ).toBe("剩 68%");

    const onOpenQuotaSettings = vi.fn();
    const { rerender } = render(
      <SubscriptionQuotaEntry
        variant="sidebar-footer"
        usage={makeUsageSummary()}
        loading={false}
        error={null}
        open={false}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={onOpenQuotaSettings}
      />,
    );
    const trigger = screen.getByTestId("subscription-quota-trigger");
    expect(trigger.textContent?.trim()).toBe("未配置额度");
    expect(trigger.textContent).not.toContain("0%");
    expect(trigger).toHaveAttribute("data-quota-state", "unconfigured");

    rerender(
      <SubscriptionQuotaEntry
        variant="sidebar-footer"
        usage={makeUsageSummary()}
        loading={false}
        error={null}
        open
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={onOpenQuotaSettings}
      />,
    );
    const popover = await screen.findByTestId("subscription-quota-popover");
    fireEvent.click(within(popover).getByTestId("quota-popover-settings-button"));
    expect(onOpenQuotaSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps zero hardcoded hex and zero backdrop-filter across Track C files and preserves 1fe9316 switch invariant", () => {
    const files = [
      "src/components/v3/projects/DeleteProjectConfirmDialog.tsx",
      "src/components/v3/global/GlobalOverviewView.tsx",
      "src/components/v3/global/ProjectPulseCard.tsx",
      "src/components/v3/shell/V1SettingsSidebar.tsx",
      "src/components/v3/shell/ProjectSwitcherPopover.tsx",
      "src/components/v3/settings/SettingsProjectAutomationsSection.tsx",
      "src/components/SubscriptionQuotaEntry.tsx",
      "src/components/settings/SettingsControls.tsx",
      "src/styles/v3/shell.css",
      "src/styles/v3/settings.css",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(content, `${rel} must have zero hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(content, `${rel} must have zero backdrop-filter`).not.toMatch(/backdrop-filter/i);
    }

    const controlsSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/settings/SettingsControls.tsx"),
      "utf8",
    );
    expect(controlsSrc).toMatch(/gs-switch-control relative/);
    expect(controlsSrc).toMatch(/sr-only top-0 left-0/);
  });

  it("routes v1-nav-preview strictly to center view without opening right dock (V-01)", async () => {
    const user = userEvent.setup();
    installTrackCMockFetch();
    renderApp();

    const previewBtn = await screen.findByTestId("v1-nav-preview");
    expect(previewBtn).toHaveAttribute("data-active", "false");
    expect(previewBtn).not.toHaveAttribute("data-dock-open", "true");

    await user.click(previewBtn);
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-preview")).toHaveAttribute("data-active", "true");
    });
    expect(screen.getByTestId("v1-nav-preview")).not.toHaveAttribute("data-dock-open", "true");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });
});
