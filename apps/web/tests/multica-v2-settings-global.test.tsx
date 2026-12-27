import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SubscriptionUsageSummary, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import { api } from "../src/lib/api";
import { formatSidebarFooterQuotaLabel } from "../src/lib/subscription-usage-ui";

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
          orgSettings: {
            orgMode: "solo",
            autoCreateItemForL1Tickets: false,
          },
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
      return jsonResponse({
        members: [],
        orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      });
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
    resetAllProjectsSubViewForTests();
    resetInboxCategoryFilterForTests();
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

    fireEvent.click(await screen.findByTestId("project-switcher-trigger"));
    fireEvent.click(await screen.findByTestId("project-switcher-all-projects"));
    fireEvent.click(await screen.findByTestId("project-view-tab-board"));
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

    // Buried 工作室工具 dropdown removed from GlobalOverviewView header; 5 governance tools live in Col 2 团队与治理 (All Projects) with zero collab duplicates
    expect(within(overview).queryByTestId("global-studio-tools-trigger")).toBeNull();
    fireEvent.click(screen.getByTestId("project-view-tab-team"));
    const studioCol2 = await screen.findByTestId("col2-global-team-panel");
    expect(within(studioCol2).queryByTestId("col2-studio-group-collab")).toBeNull();
    expect(within(studioCol2).getByTestId("col2-studio-group-platform")).toBeInTheDocument();
    expect(within(studioCol2).queryByTestId("col2-studio-tool-overview")).toBeNull();
    expect(within(studioCol2).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
    expect(within(studioCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
    expect(within(studioCol2).queryByTestId("col2-studio-tool-discussions")).toBeNull();
    expect(within(studioCol2).getByTestId("col2-studio-tool-workflows")).toBeInTheDocument();
    expect(within(studioCol2).getByTestId("col2-studio-tool-capabilities")).toHaveTextContent("通用能力库");
    expect(within(studioCol2).getByTestId("col2-studio-tool-member_templates")).toBeInTheDocument();
    expect(within(studioCol2).getByTestId("col2-studio-tool-nodes")).toBeInTheDocument();
    expect(within(studioCol2).getByTestId("col2-studio-tool-users")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("project-view-tab-board"));
    await screen.findByTestId("global-overview-view");

    // Zero cold-start RightDock popup
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Clicking 「进入沟通」 on card B stays in All Projects scope and opens project supervisor chat inline
    const overviewAfterReturn = await screen.findByTestId("global-overview-view");
    const cardB = await within(overviewAfterReturn).findByTestId(
      `project-pulse-card-${PROJECT_B.id}`,
    );
    fireEvent.click(within(cardB).getByRole("button", { name: "进入沟通" }));
    await waitFor(() => {
      const trigger = screen.getByTestId("project-switcher-trigger");
      expect(trigger).toHaveAttribute("data-scope", "all");
      expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("全部项目"));
      expect(trigger).toHaveAttribute("title", expect.stringContaining("全部项目"));
      expect(screen.getByTestId("supervisor-report-view")).toBeInTheDocument();
    });

    // R5: Expanding Col 1 (52px -> 180px) via double-click on drag handle reveals full scope label text inside trigger
    expect(screen.queryByTestId("rail-expand-toggle")).toBeNull();
    fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));
    await waitFor(() => {
      expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "expanded");
      expect(screen.getByTestId("project-switcher-trigger")).toHaveTextContent("全部项目");
    });
    fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));

    // Return to global overview, click pulse card body -> stays in All Projects scope and opens cross-project board inline
    fireEvent.click(screen.getByTestId("project-view-tab-board"));
    fireEvent.click(await screen.findByTestId("col2-studio-tool-overview"));
    const cardA = await screen.findByTestId(`project-pulse-card-${PROJECT_A.id}`);
    fireEvent.click(cardA);
    await waitFor(() => {
      const trigger = screen.getByTestId("project-switcher-trigger");
      expect(trigger).toHaveAttribute("data-scope", "all");
      expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("全部项目"));
      expect(trigger).toHaveAttribute("title", expect.stringContaining("全部项目"));
      expect(screen.getByTestId("board-page-header")).toBeInTheDocument();
      expect(screen.getByTestId("v3-project-board-home")).toHaveAttribute("data-board-scope", "all");
    });
  });

  it("hides redundant topbar-back-button when activeTab is settings and returns via V1SettingsSidebar", async () => {
    installTrackCMockFetch();
    renderApp();

    // Navigate from board into settings via ⌘, shortcut (records drill navigation target)
    await screen.findByTestId("project-switcher-trigger");
    fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });

    const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
    expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
    expect(within(settingsSidebar).getByTestId("settings-back-to-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    fireEvent.click(within(settingsSidebar).getByTestId("settings-back-to-workspace"));
    await waitFor(() => {
      expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
    });
  });

  it("keeps 项目设置 in-project via ProjectSwitcherPopover and links global dispatch settings back with DeleteProjectConfirmDialog", async () => {
    const user = userEvent.setup();
    const deleteSpy = vi.spyOn(api, "deleteProject").mockResolvedValue({ ok: true } as never);
    installTrackCMockFetch();
    renderApp();

    // Switch to Project B via top switcher
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId(`project-switcher-item-${PROJECT_B.id}`));
    await waitFor(() => {
      const trigger = screen.getByTestId("project-switcher-trigger");
      expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("深渊棋局"));
      expect(trigger).toHaveAttribute("title", expect.stringContaining("深渊棋局"));
    });

    // ProjectSwitcherPopover 项目设置 stays inside the active project's 团队 → 项目配置 (no kick-out to global settings)
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-project-settings"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
      expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
      expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
    });

    // Open global settings -> dispatch via Codex avatar menu -> verify scope clarification + 1-click jump back to in-project config
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
    expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
    await user.click(within(settingsSidebar).getByTestId("settings-nav-dispatch"));
    expect(within(settingsSidebar).getByTestId("settings-nav-dispatch")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();
    expect(await screen.findByTestId("settings-jump-project-config")).toBeInTheDocument();

    // Jump link returns straight to active project's 团队 → 项目配置
    await user.click(screen.getByTestId("settings-jump-project-config"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
      expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
    });

    // Return to global dispatch settings and confirm DeleteProjectConfirmDialog requires exact project name
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    await user.click(await screen.findByTestId("settings-nav-dispatch"));
    const settingsDeleteBtn = await screen.findByTestId("settings-project-delete-btn");
    await user.click(settingsDeleteBtn);
    const settingsDialog = await screen.findByTestId("delete-project-confirm-dialog");
    expect(settingsDialog).toHaveAttribute("role", "dialog");
    const confirmBtn = screen.getByTestId(
      "delete-project-confirm-dialog-confirm",
    ) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    await user.type(within(settingsDialog).getByRole("textbox"), "深渊棋局");
    expect(confirmBtn.disabled).toBe(false);
    await user.click(confirmBtn);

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
      "src/components/v3/shell/col2/StudioCenterCol2Panel.tsx",
      "src/components/v3/shell/col2/SettingsCol2Panel.tsx",
      "src/lib/v3/studio-col2-store.ts",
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
