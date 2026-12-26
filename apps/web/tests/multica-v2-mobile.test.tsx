import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SubscriptionUsageSummary, User, WorkItem, WorkItemDetail } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileProjectHeader } from "../src/components/v3/mobile/MobileProjectHeader";
import { MobileProjectSwitcherSheet } from "../src/components/v3/mobile/MobileProjectSwitcherSheet";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { MobileWorkItemPage } from "../src/components/v3/mobile/MobileWorkItemPage";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-m2",
  username: "producer",
  displayName: "制作人",
  role: "admin",
  permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_STAR: Project = {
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

const PROJECT_MIST: Project = {
  id: "p-mist",
  name: "雾岛侦探社",
  slug: "mist-detective",
  description: "悬疑解谜冒险",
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

const SAMPLE_USAGE: SubscriptionUsageSummary = {
  generatedAt: NOW,
  dailyBudgetUsd: 10,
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
    totalActiveRuns: 2,
    totalTodayTokens: 8000,
    totalTodayCostUsd: 2.0,
  },
  items: [],
};

const SAMPLE_WORK_ITEM = {
  id: "wi-m1",
  projectId: PROJECT_STAR.id,
  number: 101,
  itemType: "task",
  title: "优化移动端摇杆阻尼",
  descriptionMd: "调整死区参数",
  doneMeans: "",
  status: "in_progress",
  priority: "p0",
  phaseName: "M1",
  tags: [],
  progressPct: 40,
  estimateHours: 6,
  actualHours: null,
  startAt: NOW - 86_400_000,
  dueAt: NOW + 86_400_000,
  completedAt: null,
  parentItemId: null,
  sortOrder: 1,
  ownerMemberId: null,
  assigneeMemberId: null,
  createdByMemberId: null,
  dependsOnItemIds: [],
  healthFlags: [],
  needsYouQuestion: null,
  needsYouOptions: [],
  needsYouAnswer: null,
  needsYouAnsweredAt: null,
  statusReason: null,
  archivedAt: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as WorkItem;

const SAMPLE_DETAIL: WorkItemDetail = {
  item: SAMPLE_WORK_ITEM,
  checklists: [],
  dependencies: [],
  dependents: [],
  events: [],
  linkedTickets: [],
  watcherMemberIds: [],
  links: [],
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

function installMulticaMobileFetchMock() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3962").pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJECT_STAR, PROJECT_MIST] });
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
          needsYou: 2,
          todaySpendUsd: 2.0,
          budgetRemainingPct: 80,
        },
        projects: [
          {
            pulse: {
              id: PROJECT_STAR.id,
              projectId: PROJECT_STAR.id,
              name: PROJECT_STAR.name,
              projectName: PROJECT_STAR.name,
              slug: PROJECT_STAR.slug,
              description: PROJECT_STAR.description,
              engineType: PROJECT_STAR.engineType,
              projectStatus: "active",
              status: "working",
              activeGoal: "",
              latestDigest: "",
              repoPath: null,
              icon: null,
              color: null,
              active: true,
              runningCount: 2,
              queuedCount: 0,
              attentionCount: 0,
              doneTodayCount: 0,
              doneCount: 1,
              totalCount: 4,
              reportCount: 0,
              updatedAt: NOW,
            },
            milestone: null,
            keyItem: null,
            directorSnippet: null,
            runningMembers: [],
            needsYouCount: 0,
            todaySpendUsd: 1.5,
            health: "ok",
          },
          {
            pulse: {
              id: PROJECT_MIST.id,
              projectId: PROJECT_MIST.id,
              name: PROJECT_MIST.name,
              projectName: PROJECT_MIST.name,
              slug: PROJECT_MIST.slug,
              description: PROJECT_MIST.description,
              engineType: PROJECT_MIST.engineType,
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
              doneCount: 0,
              totalCount: 2,
              reportCount: 0,
              updatedAt: NOW,
            },
            milestone: null,
            keyItem: null,
            directorSnippet: null,
            runningMembers: [],
            needsYouCount: 2,
            todaySpendUsd: 0.5,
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
            projectId: PROJECT_STAR.id,
            projectName: PROJECT_STAR.name,
            slug: PROJECT_STAR.slug,
            engineType: PROJECT_STAR.engineType,
            status: "working",
            activeWorkersCount: 2,
            runningCount: 2,
            totalJobsCount: 4,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: NOW,
          },
          {
            projectId: PROJECT_MIST.id,
            projectName: PROJECT_MIST.name,
            slug: PROJECT_MIST.slug,
            engineType: PROJECT_MIST.engineType,
            status: "needs_you",
            activeWorkersCount: 0,
            runningCount: 0,
            totalJobsCount: 2,
            doneJobsCount: 0,
            pendingDecisionCount: 2,
            activeGoal: "",
            latestDigest: "",
            repoPath: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: NOW,
          },
        ],
        pendingDecisions: [
          {
            projectId: PROJECT_MIST.id,
            projectName: PROJECT_MIST.name,
            scope: "project",
            messageId: "dec-mist-1",
            title: "确认雾岛序章线索密度",
            question: "选择方案 A 或 B",
            options: [
              { id: "a", label: "方案 A" },
              { id: "b", label: "方案 B" },
            ],
            createdAt: NOW,
          },
        ],
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-owner",
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }
    if (pathname.endsWith("/org/members")) {
      return jsonResponse({
        members: [],
        orgSettings: { orgMode: "solo" },
        effectivePermissions: { manage_org: true },
      });
    }
    if (pathname.endsWith("/org/graph")) {
      return jsonResponse({
        nodes: [],
        edges: [],
        limits: { currentDepth: 1, maxOrgDepth: 3 },
      });
    }
    if (pathname.endsWith("/org/threads")) return jsonResponse({ threads: [] });
    if (pathname.endsWith(`/work-items/${SAMPLE_WORK_ITEM.id}`)) {
      return jsonResponse(SAMPLE_DETAIL);
    }
    if (pathname.endsWith("/work-items")) return jsonResponse({ items: [SAMPLE_WORK_ITEM] });
    if (pathname.endsWith("/task-reports")) {
      return jsonResponse({
        summary: {
          totalTasks: 0,
          completedTasks: 0,
          runningTasks: 0,
          attentionTasks: 0,
          structuredReportsCount: 0,
          synthesizedReportsCount: 0,
          coveragePercent: 0,
          totalDecisionsCount: 0,
          totalTechChoicesCount: 0,
          totalProcessArtifactsCount: 0,
          recentDecisions: [],
          recentTechChoices: [],
          architectureHighlights: [],
          reportTypeCounts: {},
        },
        reports: [],
        unlinkedProcessArtifacts: [],
      });
    }
    if (pathname.endsWith("/knowledge")) {
      return jsonResponse({
        workspaceRoot: "/tmp/demo",
        counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
        items: [],
      });
    }
    if (pathname.endsWith("/director-digest")) return jsonResponse({ digest: null });
    if (pathname.endsWith("/bot-turns")) return jsonResponse({ turns: [] });
    if (pathname.endsWith("/org/costs")) return jsonResponse({ totalCostUsd: 2.0 });
    if (pathname.endsWith("/org/proposals")) return jsonResponse({ proposals: [] });
    if (pathname.endsWith("/org/automations")) return jsonResponse({ automations: [] });
    if (pathname.endsWith("/org/channels")) return jsonResponse({ channels: [] });
    if (pathname.endsWith("/preview")) return jsonResponse({ modes: [], activeMode: null });
    if (pathname.endsWith("/subscription-usage") || pathname.endsWith("/runtime/usage")) {
      return jsonResponse(SAMPLE_USAGE);
    }
    if (pathname.endsWith("/dispatch")) {
      const pid = pathname.split("/")[3] ?? PROJECT_STAR.id;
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
    });
  });
}

describe("Multica UI v2 mobile (390×844) shell", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetBackOverlayRegistryForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    resetBackOverlayRegistryForTests();
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders 44px top header with project pill, zero mode switcher, and amber dot only when other project has pending items", async () => {
    const user = userEvent.setup();
    const onOpenDrawer = vi.fn();

    const { rerender } = render(
      <MobileProjectHeader
        projectId={PROJECT_STAR.id}
        projectName={PROJECT_STAR.name}
        mode="board"
        onModeChange={vi.fn()}
        onOpenDrawer={onOpenDrawer}
        hasOtherProjectPending={true}
      />,
    );

    const header = screen.getByTestId("mobile-project-header");
    expect(header).toHaveAttribute("data-multica-v2", "true");
    expect(within(header).queryByTestId("workspace-mode-switcher")).toBeNull();
    const pill = within(header).getByTestId("mobile-project-pill");
    expect(pill).toHaveTextContent("星际幸存者");
    expect(within(pill).getByTestId("mobile-project-other-pending-dot")).toBeInTheDocument();

    await user.click(pill);
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);

    rerender(
      <MobileProjectHeader
        projectId={PROJECT_STAR.id}
        projectName={PROJECT_STAR.name}
        mode="board"
        onModeChange={vi.fn()}
        onOpenDrawer={onOpenDrawer}
        hasOtherProjectPending={false}
      />,
    );
    expect(screen.queryByTestId("mobile-project-other-pending-dot")).toBeNull();
  });

  it("supports Bottom-Sheet project switcher search, pending pill, checkmark, switching, all-projects, create, Escape & scrim dismiss", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSelectProject = vi.fn();
    const onOpenAllProjects = vi.fn();
    const onCreateProject = vi.fn();

    const overviewMap = new Map([
      [
        PROJECT_STAR.id,
        {
          projectId: PROJECT_STAR.id,
          projectName: PROJECT_STAR.name,
          slug: PROJECT_STAR.slug,
          engineType: PROJECT_STAR.engineType,
          status: "working" as const,
          activeWorkersCount: 2,
          runningCount: 2,
          totalJobsCount: 4,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: null,
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: NOW,
        },
      ],
      [
        PROJECT_MIST.id,
        {
          projectId: PROJECT_MIST.id,
          projectName: PROJECT_MIST.name,
          slug: PROJECT_MIST.slug,
          engineType: PROJECT_MIST.engineType,
          status: "needs_you" as const,
          activeWorkersCount: 0,
          runningCount: 0,
          totalJobsCount: 2,
          doneJobsCount: 0,
          pendingDecisionCount: 3,
          activeGoal: "",
          latestDigest: "",
          repoPath: null,
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: NOW,
        },
      ],
    ]);

    render(
      <MobileProjectSwitcherSheet
        open={true}
        onClose={onClose}
        projects={[PROJECT_STAR, PROJECT_MIST]}
        activeProjectId={PROJECT_STAR.id}
        overviewByProjectId={overviewMap}
        canManageProjects={true}
        onSelectProject={onSelectProject}
        onOpenAllProjects={onOpenAllProjects}
        onCreateProject={onCreateProject}
      />,
    );

    const sheet = await screen.findByTestId("mobile-project-sheet");
    expect(sheet).toHaveAttribute("role", "dialog");
    expect(sheet).toHaveAttribute("data-presentation", "sheet");
    expect(sheet).toHaveAttribute("data-sheet-variant", "bottom");

    expect(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_STAR.id}`)).toHaveTextContent("2 运行中");
    expect(within(sheet).getByTestId(`mobile-project-sheet-check-${PROJECT_STAR.id}`)).toBeInTheDocument();
    expect(within(sheet).getByTestId(`mobile-project-sheet-needs-${PROJECT_MIST.id}`)).toHaveTextContent("3");
    expect(within(sheet).queryByTestId(`mobile-project-sheet-check-${PROJECT_MIST.id}`)).toBeNull();

    // Real-time search filters list & shows empty state on miss
    const search = within(sheet).getByTestId("mobile-project-sheet-search");
    await user.type(search, "雾岛");
    expect(within(sheet).queryByTestId(`mobile-project-sheet-item-${PROJECT_STAR.id}`)).toBeNull();
    expect(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`)).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "不存在的项目XYZ");
    expect(within(sheet).getByText("未找到匹配项目")).toBeInTheDocument();

    await user.clear(search);
    await user.click(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`));
    expect(onSelectProject).toHaveBeenCalledWith(PROJECT_MIST.id);
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(within(sheet).getByTestId("mobile-project-sheet-all-projects"));
    expect(onOpenAllProjects).toHaveBeenCalledTimes(1);

    await user.click(within(sheet).getByTestId("mobile-project-sheet-create-project"));
    expect(onCreateProject).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    await user.click(screen.getByTestId("mobile-project-sheet-scrim"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders Multica 4-Tab + More popover with single badge on Inbox (99+ cap) and zero quota strip", async () => {
    const user = userEvent.setup();
    const onSelectTab = vi.fn();
    const onSelectMulticaTab = vi.fn();
    const onSelectMoreItem = vi.fn();

    render(
      <MobileTabBar
        activeTab="triage"
        needsYouCount={128}
        runningAgentsCount={2}
        serverVersion="0.8.1"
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

    const buttons = within(bar).getAllByRole("button");
    expect(buttons.map((b) => b.textContent?.replace(/99\+|\d+/g, "").trim())).toEqual([
      "收件箱",
      "工作",
      "会话",
      "预览",
      "更多",
    ]);

    expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("99+");
    expect(within(bar).getByTestId("mobile-tab-inbox")).toHaveAttribute("aria-current", "page");
    expect(within(bar).queryByTestId("mobile-tab-board-badge")).toBeNull();
    expect(within(bar).queryByTestId("mobile-tab-comm-badge")).toBeNull();
    expect(within(bar).queryByTestId("mobile-tab-preview-badge")).toBeNull();
    expect(within(bar).queryByTestId("mobile-tab-more-badge")).toBeNull();

    // Open More popover without navigating and verify ONLY More tab highlights active (P1-6)
    await user.click(within(bar).getByTestId("mobile-tab-more"));
    const pop = await screen.findByTestId("mobile-more-popover");
    expect(pop).toHaveAttribute("role", "menu");
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(within(bar).getByTestId("mobile-tab-more")).toHaveAttribute("data-active", "true");
    expect(within(bar).getByTestId("mobile-tab-inbox")).toHaveAttribute("data-active", "false");

    const items = within(pop).getAllByRole("menuitem");
    expect(items.map((el) => el.textContent?.trim())).toEqual([
      "文档（报告 · Wiki）",
      "团队与能力",
      "内置浏览器",
      "执行轨迹与队列",
      "连接器",
      "通知中心",
      "全部项目与工作室",
      "设置与模型矩阵",
    ]);

    await user.click(within(pop).getByTestId("mobile-more-item-docs"));
    expect(onSelectMoreItem).toHaveBeenCalledWith("docs");
    expect(screen.queryByTestId("mobile-more-popover")).toBeNull();

    // Dismiss via Escape & scrim
    await user.click(within(bar).getByTestId("mobile-tab-more"));
    expect(await screen.findByTestId("mobile-more-popover")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("mobile-more-popover")).toBeNull();

    await user.click(within(bar).getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-scrim"));
    expect(screen.queryByTestId("mobile-more-popover")).toBeNull();
  });

  it("wires full 390px App flow: Bottom-Sheet project switch, 4-Tab switching, and all 5 More popover routes with zero empty views", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_STAR.id);
    installMulticaMobileFetchMock();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const header = await screen.findByTestId("mobile-project-header");
    const pill = within(header).getByTestId("mobile-project-pill");
    await waitFor(() => {
      expect(pill).toHaveTextContent("星际幸存者");
      expect(within(pill).getByTestId("mobile-project-other-pending-dot")).toBeInTheDocument();
    });

    // Switch project via Bottom-Sheet
    await user.click(pill);
    const sheet = await screen.findByTestId("mobile-project-sheet");
    await user.click(within(sheet).getByTestId(`mobile-project-sheet-item-${PROJECT_MIST.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("mobile-project-pill")).toHaveTextContent("雾岛侦探社");
      expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
    });

    // Bottom 4-Tab switching
    const tabBar = screen.getByTestId("mobile-tab-bar");
    await user.click(within(tabBar).getByTestId("mobile-tab-inbox"));
    expect(await screen.findByTestId("mobile-needs-you-page")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-board"));
    expect(await screen.findByTestId("project-overview-home")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-comm"));
    expect(await screen.findByTestId("v3-communication-home")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-preview"));
    expect(await screen.findByTestId("project-preview-view")).toBeInTheDocument();

    // More popover 8-row unified routes (real views, zero empty jumps)
    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    let pop = await screen.findByTestId("mobile-more-popover");
    expect(screen.getByTestId("project-preview-view")).toBeInTheDocument();
    await user.click(within(pop).getByTestId("mobile-more-item-docs"));
    expect(await screen.findByTestId("project-task-reports-view")).toBeInTheDocument();

    // HF-R2-2: 1-tap segmented switch between 任务报告 and 项目 Wiki on mobile
    expect(screen.getByTestId("mobile-docs-domain-switcher")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-docs-switch-reports")).toHaveAttribute("data-active", "true");
    await user.click(screen.getByTestId("mobile-docs-switch-wiki"));
    expect(await screen.findByTestId("project-knowledge-base-view")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-docs-switch-wiki")).toHaveAttribute("data-active", "true");
    await user.click(screen.getByTestId("mobile-docs-switch-reports"));
    expect(await screen.findByTestId("project-task-reports-view")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    pop = await screen.findByTestId("mobile-more-popover");
    await user.click(within(pop).getByTestId("mobile-more-item-team"));
    expect(await screen.findByTestId("project-team-panel")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    pop = await screen.findByTestId("mobile-more-popover");
    await user.click(within(pop).getByTestId("mobile-more-item-studio_pages"));
    expect(await screen.findByTestId("mobile-studio-pages-list")).toBeInTheDocument();
    await user.click(await screen.findByTestId("mobile-studio-page-global_board"));
    expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();

    await user.click(within(tabBar).getByTestId("mobile-tab-more"));
    pop = await screen.findByTestId("mobile-more-popover");
    await user.click(within(pop).getByTestId("mobile-more-item-settings"));
    expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-me-settings-general"));
    expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
  });

  it("renders MobileWorkItemPage as fullscreen sheet and unwinds cleanly via back-overlay-registry", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/work-items/${SAMPLE_WORK_ITEM.id}`)) return jsonResponse(SAMPLE_DETAIL);
      if (url.includes("/org/members")) return jsonResponse({ members: [] });
      return jsonResponse({});
    });
    const onClose = vi.fn();

    render(
      <ToastProvider>
        <MobileWorkItemPage
          projectId={PROJECT_STAR.id}
          itemId={SAMPLE_WORK_ITEM.id}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    const page = screen.getByTestId("mobile-work-item-page");
    expect(page).toHaveAttribute("data-presentation", "sheet");
    expect(page).toHaveAttribute("data-sheet-variant", "fullscreen");
    expect(hasActiveBackOverlay()).toBe(true);
    expect(consumeTopBackOverlay()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps mobile-v2.css token-only (no hardcoded hex, no backdrop-filter) and adds zero Capacitor plugins", () => {
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/styles/mobile-v2.css"), "utf8");
    expect(css).toContain("var(--page-canvas");
    expect(css).toContain("var(--surface-raised");
    expect(css).toContain("var(--foreground");
    expect(css).toContain("var(--warning");
    expect(css).toContain("var(--brand");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/backdrop-filter/i);

    const mobilePkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(Object.keys(mobilePkg.dependencies).sort()).toEqual([
      "@capacitor/android",
      "@capacitor/app",
      "@capacitor/core",
      "@capacitor/haptics",
      "@capacitor/ios",
      "@capacitor/keyboard",
      "@capacitor/local-notifications",
      "@capacitor/status-bar",
      "@capgo/capacitor-updater",
    ]);
  });
});
