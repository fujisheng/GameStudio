import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Discussion, Project, Task, User, WorkItemDetail } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { WorkItemRightDockPane } from "../src/components/right-dock/WorkItemRightDockPane";
import { DagTaskRightDockPane } from "../src/components/right-dock/DagTaskRightDockPane";
import { WorkerSessionRightDockPane } from "../src/components/right-dock/WorkerSessionRightDockPane";
import { api } from "../src/lib/api";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import {
  buildEntityChainNodes,
  resetStudioCol2Store,
} from "../src/lib/v3/studio-col2-store";

const NOW = 1_766_800_000_000;
const WEB_ROOT = path.resolve(__dirname, "..");

const ADMIN_USER: User = {
  id: "u-t5-admin",
  username: "admin",
  displayName: "林川",
  role: "admin",
  permissions: [
    "view",
    "discuss",
    "task_manage",
    "review_approve",
    "capability_manage",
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

const LIMITED_USER: User = {
  ...ADMIN_USER,
  id: "u-t5-viewer",
  username: "viewer",
  displayName: "游客",
  role: "member",
  permissions: ["view", "discuss"],
};

const PROJECT_A: Project = {
  id: "p-3b",
  name: "3DBubbleShoter",
  slug: "3d-bubble-shoter",
  description: "3D 泡泡射击",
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

const DISCUSSIONS: Discussion[] = [
  {
    id: "disc-1",
    projectId: PROJECT_A.id,
    title: "冰霜泡泡连消数值重构",
    topicMd: "评估冰霜叠加衰减",
    summaryMd: "",
    status: "open",
    mode: "readonly_plan",
    capabilityIds: [],
    preferredAgentId: null,
    runnerId: null,
    externalSessionId: null,
    activeRunId: null,
    attachmentIds: [],
    promotedTaskId: null,
    promotedWorkflowRunId: null,
    createdByUserId: ADMIN_USER.id,
    createdAt: NOW - 10_000,
    updatedAt: NOW - 1_000,
  },
  {
    id: "disc-2",
    projectId: null,
    title: "跨项目着色器预热方案",
    topicMd: "统一预热管线",
    summaryMd: "",
    status: "open",
    mode: "editable",
    capabilityIds: [],
    preferredAgentId: null,
    runnerId: null,
    externalSessionId: null,
    activeRunId: null,
    attachmentIds: [],
    promotedTaskId: "task-99",
    promotedWorkflowRunId: null,
    createdByUserId: ADMIN_USER.id,
    createdAt: NOW - 20_000,
    updatedAt: NOW - 5_000,
  },
];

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

function installT5Fetch(user: User = ADMIN_USER) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3977").pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz" || pathname === "/api/healthz") {
      return jsonResponse({ status: "ok", ok: true, serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJECT_A] });
    }
    if (pathname === "/api/discussions") {
      return jsonResponse({ discussions: DISCUSSIONS });
    }
    if (pathname === "/api/discussions/disc-1" || pathname === "/api/discussions/disc-2") {
      const id = pathname.endsWith("disc-2") ? "disc-2" : "disc-1";
      const disc = DISCUSSIONS.find((d) => d.id === id)!;
      return jsonResponse({
        discussion: disc,
        messages: [],
        attachments: [],
      });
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
          modelPool: {
            entries: [
              {
                providerId: "antigravity",
                modelId: "gemini-2.5-pro",
                cells: { text: "high", coding: "high" },
              },
            ],
            preferredFamilies: [],
            customTags: [],
            dispatchBias: "balanced",
            pinnedCoordinator: null,
            newModelPolicy: "catalog_only",
          },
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
          totalProjects: 1,
          activeProjects: 1,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: 0,
          budgetRemainingPct: 100,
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
              runningCount: 0,
              doneCount: 1,
              totalCount: 2,
              latestDigest: "正常运行",
              updatedAt: NOW,
            },
            milestone: null,
            keyItem: null,
            directorSnippet: null,
            runningMembers: [],
            needsYouCount: 0,
            todaySpendUsd: 0,
            health: "normal",
          },
        ],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp",
          appVersion: "1.0",
          hosts: [],
          agents: [],
          providers: [
            {
              id: "antigravity",
              displayName: "Antigravity",
              available: true,
              resolvedPath: null,
              version: "1.0.0",
              supportsHttpMcp: true,
              supportsStdioMcp: true,
              models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
            },
          ],
        },
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: PROJECT_A.id,
            projectName: PROJECT_A.name,
            runningCount: 0,
            pendingDecisionCount: 0,
          },
        ],
        pendingDecisions: [],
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
    if (pathname.endsWith("/org/costs")) {
      return jsonResponse({
        projectId: PROJECT_A.id,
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
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: PROJECT_A.id,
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
      archetypes: [],
      runs: [],
      discussions: [],
      users: [],
      plugins: [],
      items: [],
      automations: [],
      turns: [],
      pool: null,
      threads: [],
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

describe("Wave 2 T5: Studio Center, Discussions Drill-Down, Pinned Settings & Entity Chain", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetStudioCol2Store();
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
    cleanup();
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders 团队与治理 with [FolderPlus][◧], 1 clean governance group exposing all 5 tools incl. 通用能力库 & 工作流编排, and zero duplicate collab items", async () => {
    const user = userEvent.setup();
    installT5Fetch(ADMIN_USER);
    renderApp();

    // Navigate to Studio Tools via top-left All Projects scope switcher + Team rail domain
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    const panel = await screen.findByTestId("col2-global-team-panel");
    expect(within(panel).getByRole("heading", { name: "团队与治理" })).toBeInTheDocument();
    expect(within(panel).getByTestId("col2-studio-create-project")).toBeInTheDocument();
    expect(within(panel).queryByTestId("col2-studio-list-filter")).toBeNull();
    expect(within(panel).getByTestId("sidebar-collapse-button")).toBeInTheDocument();
    expect(within(panel).getByTestId("col2-search-input")).toBeInTheDocument();

    // Strictly 1 governance group (5 tools: member_templates, capabilities, workflows, nodes, users), zero collab duplicates
    expect(within(panel).queryByTestId("col2-studio-group-collab")).toBeNull();
    expect(within(panel).queryByTestId("col2-studio-tool-overview")).toBeNull();
    expect(within(panel).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
    expect(within(panel).queryByTestId("col2-studio-tool-studio")).toBeNull();
    expect(within(panel).queryByTestId("col2-studio-tool-discussions")).toBeNull();
    const platformGroup = within(panel).getByTestId("col2-studio-group-platform");
    expect(within(panel).queryByTestId("col2-studio-group-projects")).toBeNull();
    expect(platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(5);

    // Rescued 通用能力库 drills into Col 2 categories/skills with ZERO nested gs-split-grid in Col 3
    const capsRow = within(platformGroup).getByTestId("col2-studio-tool-capabilities");
    expect(capsRow).toHaveTextContent("通用能力库");
    await user.click(capsRow);
    const capsBack = await screen.findByTestId("col2-studio-capabilities-back");
    expect(capsBack).toBeInTheDocument();
    expect(screen.queryByTestId("col2-studio-cap-group-categories")).toBeNull();
    const capsView = await screen.findByTestId("project-capabilities-view");
    expect(capsView.querySelector(".gs-split-grid")).toBeNull();
    expect(capsView.querySelector(".gs-wiki-sidebar")).toBeNull();

    // Returning from Col 2 drill-down preserves active tool highlight and restores Team governance menu
    await user.click(capsBack);
    const returnedPanel = await screen.findByTestId("col2-global-team-panel");
    expect(within(returnedPanel).getByTestId("col2-studio-tool-capabilities")).toHaveAttribute(
      "data-active",
      "true",
    );

    // GlobalOverviewView header has ZERO buried 工作室工具 dropdown
    await user.click(screen.getByTestId("project-view-tab-board"));
    const overview = await screen.findByTestId("global-overview-view");
    expect(within(overview).queryByTestId("global-studio-tools-trigger")).toBeNull();
    expect(within(overview).queryByTestId("global-studio-tools-menu")).toBeNull();
  });

  it("gates 用户与权限 behind user_manage permission", async () => {
    const user = userEvent.setup();
    installT5Fetch(LIMITED_USER);
    renderApp();

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    const panel = await screen.findByTestId("col2-global-team-panel");
    const platformGroup = within(panel).getByTestId("col2-studio-group-platform");
    expect(platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(4);
    expect(within(panel).queryByTestId("col2-studio-tool-users")).toBeNull();
  });

  it("expands Discussions list inline in Global Comm Col 2 with zero gs-discussions-grid, opens create modal from Col 2 [+], and switches back cleanly", async () => {
    const user = userEvent.setup();
    installT5Fetch(ADMIN_USER);
    renderApp();

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("col2-studio-tool-discussions"));

    const discussionsView = await screen.findByTestId("discussions-view");
    expect(discussionsView.querySelector(".gs-discussions-grid")).toBeNull();
    expect(within(discussionsView).getByTestId("discussions-workspace-layout")).toBeInTheDocument();

    const col2 = await screen.findByTestId("col2-global-comm-panel");
    expect(await within(col2).findByTestId("col2-discussion-item-disc-1")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-discussion-item-disc-2")).toBeInTheDocument();

    // Selecting disc-2 updates Col 3 header title
    await user.click(within(col2).getByTestId("col2-discussion-item-disc-2"));
    await waitFor(() => {
      expect(within(discussionsView).getByTestId("discussions-page-header")).toHaveTextContent(
        "跨项目着色器预热方案",
      );
    });

    // Col 2 [+] opens Create Discussion dialog
    await user.click(within(col2).getByTestId("col2-discussions-create"));
    expect(await screen.findByRole("dialog", { name: "新建方案讨论室" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));

    // Switching back to 全局调度 closes inline discussions list
    await user.click(within(col2).getByTestId("col2-studio-tool-global_chat"));
    await waitFor(() => {
      expect(within(col2).queryByTestId("col2-studio-discussions-list")).toBeNull();
    });
  });

  it("pins Col 1 in Settings, runs live search in Col 2, renders CLI cross-links, and jumps from dispatch to project config", async () => {
    const user = userEvent.setup();
    installT5Fetch(ADMIN_USER);
    renderApp();

    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();

    const settingsPanel = await screen.findByTestId("col2-settings-panel");
    for (const group of SETTINGS_GROUPS) {
      expect(within(settingsPanel).getByTestId(`settings-nav-group-${group.id}`)).toBeInTheDocument();
    }
    for (const sec of SETTINGS_SECTIONS) {
      expect(within(settingsPanel).getByTestId(`settings-nav-${sec.id}`)).toBeInTheDocument();
    }

    // Live search in Col 2
    const searchInput = within(settingsPanel).getByTestId("settings-search-input");
    await user.type(searchInput, "能力矩阵");
    const results = await within(settingsPanel).findByTestId("col2-settings-search-results");
    const hit = within(results).getByTestId("col2-settings-search-hit-capability-matrix");
    await user.click(hit);

    await waitFor(() => {
      expect(screen.getByTestId("settings-nav-models")).toHaveAttribute("data-active", "true");
    });

    // CLI 与模型 cross-links to 通用能力库 & 角色模板库
    const stackLinks = await screen.findByTestId("settings-models-stack-links");
    expect(within(stackLinks).getByTestId("settings-models-link-capabilities")).toHaveTextContent(
      "通用能力库",
    );
    expect(within(stackLinks).getByTestId("settings-models-link-templates")).toHaveTextContent(
      "角色模板库",
    );
    await user.click(within(stackLinks).getByTestId("settings-models-link-capabilities"));
    expect(await screen.findByTestId("col2-studio-capabilities-back")).toBeInTheDocument();
    const capsViewFromSettings = await screen.findByTestId("project-capabilities-view");
    expect(capsViewFromSettings.querySelector(".gs-split-grid")).toBeNull();

    // Return to Settings -> Dispatch -> 1-click jump to active project's 团队 → 项目配置
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    await user.click(await screen.findByTestId("settings-nav-dispatch"));
    expect(screen.getByTestId("settings-org-automations-scope-note")).toHaveTextContent(
      "团队 → 项目配置",
    );
    await user.click(await screen.findByTestId("settings-jump-project-config"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
      expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
    });
  });

  it("renders RightDock entity chain breadcrumbs across work_item <-> dag_task <-> worker_session via fromRightDock chaining", async () => {
    const user = userEvent.setup();
    const chain = buildEntityChainNodes({
      currentKind: "dag_task",
      workItem: { id: "wi-1", label: "#101 物理回放" },
      dagTask: { id: "task-1", label: "反弹阻尼校准" },
      workerSession: { id: "job-1", label: "Worker #1" },
    });
    expect(chain.map((n) => [n.kind, n.active])).toEqual([
      ["work_item", false],
      ["dag_task", true],
      ["worker_session", false],
    ]);

    const workItemDetail: WorkItemDetail = {
      item: {
        id: "wi-1",
        projectId: PROJECT_A.id,
        number: 101,
        parentItemId: null,
        milestoneId: null,
        originMessageId: null,
        legacyTaskId: "task-1",
        title: "物理回放",
        descriptionMd: "",
        doneMeans: "",
        itemType: "task",
        status: "in_progress",
        priority: "p1",
        labels: [],
        phaseName: "",
        ownerMemberId: "m-owner",
        assigneeMemberId: null,
        claimedAt: null,
        requesterMemberId: null,
        reviewerMemberId: null,
        needsYouMemberId: null,
        needsYouPayload: null,
        startAt: null,
        dueAt: null,
        actualStartAt: null,
        completedAt: null,
        estimateHours: null,
        actualHours: null,
        isMilestone: false,
        progressPct: 50,
        progressMode: "manual",
        waitingNote: null,
        waitingWakeRef: null,
        checkbackAt: null,
        blockedReason: null,
        version: 1,
        archivedAt: null,
        archivedReason: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [
        {
          id: "job-1",
          title: "执行反弹校准",
          status: "running",
          agentId: "codex",
          roleLabel: "主程",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };

    const dagTask: Task = {
      id: "task-1",
      projectId: PROJECT_A.id,
      parentTaskId: null,
      title: "反弹阻尼校准",
      description: "",
      acceptanceCriteria: "",
      taskType: "code",
      priority: "p1",
      assigneeMemberId: null,
      creatorMemberId: "m-owner",
      reviewerMemberId: null,
      status: "in_progress",
      workspaceMode: "inherit",
      epicBranch: null,
      requiredLocks: [],
      requireFinalGate: false,
      progressPct: 60,
      statusSummary: "",
      activeRunId: "job-1",
      createdAt: NOW,
      updatedAt: NOW,
    };

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(workItemDetail);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      effectivePermissions: {},
    } as never);
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [workItemDetail.item] } as never);
    vi.spyOn(api, "getTaskDetail").mockResolvedValue({
      task: dagTask,
      subtasks: [],
      runs: [
        {
          id: "job-1",
          projectId: PROJECT_A.id,
          taskId: "task-1",
          memberId: "m-owner",
          attemptNo: 1,
          runKind: "execution",
          runnerId: "local",
          adapterType: "native-cli",
          agentId: "codex",
          externalSessionId: null,
          pid: null,
          branchName: "feat/bounce",
          baseCommitSha: null,
          status: "running",
          startedAt: NOW,
          endedAt: null,
        },
      ],
      blockers: [],
      gates: [],
      artifacts: [],
    } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
      thread: { projectId: PROJECT_A.id, status: "idle" },
      messages: [],
      jobs: [
        {
          id: "job-1",
          projectId: PROJECT_A.id,
          dispatchMessageId: null,
          orcaDispatchId: null,
          taskTitle: "执行反弹校准",
          roleLabel: "主程",
          agentId: "codex",
          modelId: null,
          worktreeMode: "isolated_worktree",
          skillIds: [],
          specMd: "",
          dependsOnJobIds: [],
          itemId: "wi-1",
          attemptNo: 1,
          maxAutoHealRounds: 2,
          status: "running",
          lastError: null,
          resultSummary: null,
          previewUrl: null,
          createdAt: NOW,
          updatedAt: NOW,
          finishedAt: null,
        },
      ],
      skills: [],
    } as never);
    vi.spyOn(api, "getSchedulingTickets").mockResolvedValue({
      tickets: [],
      mergeQueue: [],
    } as never);
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      messages: [],
      entries: [],
      workers: [],
      canSendMessage: false,
    } as never);

    const openPane = vi.fn();
    const studioMock = {
      projects: [PROJECT_A],
      selectedProjectId: PROJECT_A.id,
      dagByProject: { [PROJECT_A.id]: { tasks: [dagTask], dependencies: [], runs: [] } },
      members: [],
      skills: [],
      taskVersionById: {},
      workItemsVersionByProject: {},
      dispatchVersionByProject: {},
      producerMemberId: "m-owner",
      currentMemberId: "m-owner",
      sendShortcut: "enter",
      refreshInbox: vi.fn(),
      refreshChats: vi.fn(),
      openProjectView: vi.fn(),
      openWorkerLiveSession: vi.fn(),
      subscribeWorkerStream: vi.fn(() => () => {}),
      bumpProjectDispatchVersion: vi.fn(),
      bumpWorkItemsVersion: vi.fn(),
    } as unknown as StudioContextValue;

    const { rerender } = render(
      <StudioContext.Provider value={studioMock}>
        <WorkItemRightDockPane
          tab={{ id: "tab-wi", kind: "work_item", singletonKey: "wi:1", payload: { projectId: PROJECT_A.id, itemId: "wi-1" }, openedAt: NOW }}
          payload={{ projectId: PROJECT_A.id, itemId: "wi-1" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={openPane}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const wiChain = await screen.findByTestId("right-dock-entity-chain");
    expect(wiChain).toHaveAttribute("data-chain-current", "work_item");
    await user.click(within(wiChain).getByTestId("entity-chain-link-dag_task"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "dag_task",
      payload: { projectId: PROJECT_A.id, taskId: "task-1" },
      fromRightDock: true,
    });
    await user.click(within(wiChain).getByTestId("entity-chain-link-worker_session"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "worker_session",
      payload: { projectId: PROJECT_A.id, jobId: "job-1" },
      fromRightDock: true,
    });

    openPane.mockClear();
    rerender(
      <StudioContext.Provider value={studioMock}>
        <DagTaskRightDockPane
          tab={{ id: "tab-dag", kind: "dag_task", singletonKey: "dag:1", payload: { projectId: PROJECT_A.id, taskId: "task-1" }, openedAt: NOW }}
          payload={{ projectId: PROJECT_A.id, taskId: "task-1" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={openPane}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const dagChain = await screen.findByTestId("right-dock-entity-chain");
    expect(dagChain).toHaveAttribute("data-chain-current", "dag_task");
    await user.click(await within(dagChain).findByTestId("entity-chain-link-work_item"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "work_item",
      payload: { projectId: PROJECT_A.id, itemId: "wi-1" },
      fromRightDock: true,
    });
    await user.click(await within(dagChain).findByTestId("entity-chain-link-worker_session"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "worker_session",
      payload: { projectId: PROJECT_A.id, jobId: "job-1" },
      fromRightDock: true,
    });

    openPane.mockClear();
    rerender(
      <StudioContext.Provider value={studioMock}>
        <WorkerSessionRightDockPane
          tab={{ id: "tab-ws", kind: "worker_session", singletonKey: "ws:1", payload: { projectId: PROJECT_A.id, jobId: "job-1" }, openedAt: NOW }}
          payload={{ projectId: PROJECT_A.id, jobId: "job-1" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={openPane}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const wsChain = await screen.findByTestId("right-dock-entity-chain");
    expect(wsChain).toHaveAttribute("data-chain-current", "worker_session");
    await user.click(await within(wsChain).findByTestId("entity-chain-link-work_item"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "work_item",
      payload: { projectId: PROJECT_A.id, itemId: "wi-1" },
      fromRightDock: true,
    });
    await user.click(await within(wsChain).findByTestId("entity-chain-link-dag_task"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "dag_task",
      payload: { projectId: PROJECT_A.id, taskId: "task-1" },
      fromRightDock: true,
    });
  });

  it("keeps zero hardcoded hex, zero backdrop-filter, and zero left accent bars across all T5 files", () => {
    const ownedFiles = [
      "src/lib/v3/studio-col2-store.ts",
      "src/components/v3/shell/col2/StudioCenterCol2Panel.tsx",
      "src/components/v3/shell/col2/SettingsCol2Panel.tsx",
      "src/components/v3/global/GlobalOverviewView.tsx",
      "src/components/DiscussionsView.tsx",
      "src/components/StudioSettingsView.tsx",
      "src/components/v3/settings/SettingsProjectAutomationsSection.tsx",
      "src/components/right-dock/WorkItemRightDockPane.tsx",
      "src/components/right-dock/DagTaskRightDockPane.tsx",
      "src/components/right-dock/WorkerSessionRightDockPane.tsx",
    ];
    for (const rel of ownedFiles) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(content, `${rel} must have zero hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(content, `${rel} must have zero backdrop-filter`).not.toMatch(/backdrop-filter/i);
      expect(content, `${rel} must have zero border-l-2+ accent bar`).not.toMatch(
        /\bborder-l-(?:[2-9]|\[[2-9](?:\.\d+)?px\]|\[1\.[5-9]\d*px\])\b/,
      );
    }
  });
});
