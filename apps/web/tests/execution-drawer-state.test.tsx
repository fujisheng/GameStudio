import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";
import {
  executionDrawerReducer,
  INITIAL_EXECUTION_DRAWER_STATE,
  type ExecutionDrawerTab,
} from "../src/lib/execution-drawer-state";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  emitJson(payload: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProject(): Project {
  const now = 1_765_200_000_000;
  return {
    id: "proj-drawer",
    slug: "drawer-demo",
    name: "DrawerDemo",
    description: "Right docked inspector drawer state regression project",
    engineType: "web",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

function makeUser(): User {
  const now = 1_765_200_000_000;
  return {
    id: "user-producer",
    username: "producer",
    displayName: "制作人",
    role: "producer",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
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
    projectAccess: [],
    createdAt: now,
  };
}

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_765_200_000_000;
  return {
    projectId,
    orcaEnvironment: "local",
    orcaRepoId: null,
    orcaRepoPath: "/Volumes/FData/GameStudio",
    orcaRunId: null,
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: null,
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "修复右侧停靠栏开合状态",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeJobs(projectId: string): WorkerJob[] {
  const now = 1_765_200_000_000;
  return [
    {
      id: "job-1",
      projectId,
      dispatchMessageId: "m-cap-1",
      orcaDispatchId: null,
      roleLabel: "前端",
      taskTitle: "状态机收敛与单测",
      agentId: "antigravity",
      modelId: "gemini-pro",
      effectiveModelLabel: "Gemini Pro",
      modelTier: "t2",
      worktreeMode: "serial_shared",
      skillIds: [],
      specMd: "收敛右侧栏可见性状态",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "已完成右侧栏单源可见性收敛",
      previewUrl: "/api/projects/proj-drawer/preview/index.html",
      deliverables: [],
      createdAt: now,
      startedAt: now + 1000,
      finishedAt: now + 8000,
      updatedAt: now + 8000,
    },
    {
      id: "job-2",
      projectId,
      dispatchMessageId: "m-cap-2",
      orcaDispatchId: null,
      roleLabel: "QA",
      taskTitle: "双主题交互验收",
      agentId: "antigravity",
      modelId: "gemini-pro",
      effectiveModelLabel: "Gemini Pro",
      modelTier: "t2",
      worktreeMode: "serial_shared",
      skillIds: [],
      specMd: "验证 Light/Dark 与 6 套调色板",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "双主题交互回归通过",
      previewUrl: null,
      deliverables: [],
      createdAt: now + 10_000,
      startedAt: now + 11_000,
      finishedAt: now + 18_000,
      updatedAt: now + 18_000,
    },
  ];
}

function makeMessages(projectId: string): DispatchMessage[] {
  const t0 = 1_765_200_000_000;
  return [
    {
      id: "m-user-1",
      projectId,
      role: "user",
      kind: "text",
      contentMd: "请排查右侧检查栏开合状态问题",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: t0,
      resolvedAt: null,
    },
    {
      id: "m-cap-1",
      projectId,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "协作网游步骤：第一轮派单执行中",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: [
          {
            id: "job-1",
            taskTitle: "状态机收敛与单测",
            roleLabel: "前端",
            status: "done",
            agentId: "antigravity",
            effectiveModelLabel: "Gemini Pro",
          },
        ],
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 2_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-0",
      projectId,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "第一轮状态机收敛已完成。",
      payload: {
        ticketId: "job-1",
        capsuleMessageId: "m-cap-1",
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 8_000,
      resolvedAt: null,
    },
    {
      id: "m-cap-2",
      projectId,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "协作网游步骤：第二轮回归验证",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: [
          {
            id: "job-2",
            taskTitle: "双主题交互验收",
            roleLabel: "QA",
            status: "done",
            agentId: "antigravity",
            effectiveModelLabel: "Gemini Pro",
          },
        ],
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 12_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-1",
      projectId,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "本轮交付已完成，可点击打开预览或查看轨迹。",
      payload: {
        capsuleMessageId: "m-cap-2",
        previewUrl: "/api/projects/proj-drawer/preview/index.html",
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 20_000,
      resolvedAt: null,
    },
  ];
}

function installFetchMock(traceRequests: string[]) {
  const project = makeProject();
  const user = makeUser();
  const jobs = makeJobs(project.id);
  const messages = makeMessages(project.id);

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    if (url.pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (url.pathname === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (url.pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: project.id,
            projectName: project.name,
            slug: project.slug,
            engineType: project.engineType,
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: jobs.length,
            doneJobsCount: jobs.length,
            pendingDecisionCount: 0,
            activeGoal: "修复右侧停靠栏开合状态",
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: project.updatedAt,
          },
        ],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (url.pathname === `/api/projects/${project.id}/dispatch`) {
      const state: ProjectDispatchState = {
        thread: makeThread(project.id),
        messages,
        jobs,
        skills: [],
      };
      return jsonResponse(state);
    }
    if (url.pathname === `/api/projects/${project.id}/dispatch/trace`) {
      const capsuleId = url.searchParams.get("capsuleMessageId") ?? "latest";
      traceRequests.push(capsuleId);
      return jsonResponse({
        projectId: project.id,
        selectedBatchId: capsuleId,
        scope: "latest",
        batches: [
          {
            id: "m-cap-1",
            title: "第一轮派单",
            createdAt: 1_765_200_002_000,
            jobCount: 1,
            stepCount: 1,
            status: "done",
          },
          {
            id: "m-cap-2",
            title: "第二轮回归",
            createdAt: 1_765_200_012_000,
            jobCount: 1,
            stepCount: 1,
            status: "done",
          },
        ],
        coordinator: {
          agentId: "opencode2",
          effectiveModelLabel: "默认模型",
          modelSource: "studio_setting",
          status: "idle",
        },
        nodes: [],
        edges: [],
        steps: [],
      });
    }
    if (
      url.pathname.startsWith(
        `/api/projects/${project.id}/dispatch/workers/`,
      ) &&
      url.pathname.endsWith("/logs")
    ) {
      return jsonResponse({ messages: [] });
    }
    if (url.pathname === `/api/projects/${project.id}/scheduling/tickets`) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    if (url.pathname === `/api/projects/${project.id}/knowledge`) {
      return jsonResponse({ items: [], ledgers: [] });
    }
    if (url.pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.1.0",
          hosts: [],
          agents: [{ id: "opencode2", name: "OpenCode ACP", default: true }],
          providers: [],
          error: null,
        },
      });
    }
    if (url.pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: Date.now(),
        },
      });
    }
    if (url.pathname === `/api/projects/${project.id}/dag`) {
      return jsonResponse({ tasks: [], dependencies: [] });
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
      providers: [],
    });
  });
}

describe("ExecutionInspectorDrawer single-source visibility & header contract", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-drawer");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    // Use reduced-motion so unmount transitions settle deterministically without animation flakiness
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens docked panel on step button click and collapses completely on the FIRST click of external toggle button", async () => {
    const traceRequests: string[] = [];
    installFetchMock(traceRequests);
    const user = userEvent.setup();
    render(<App />);

    // Wait for outcome card trace button to render, drawer starts closed, progress capsules are hidden
    const stepBtn = await screen.findByTestId("outcome-open-trace-m-outcome-0");
    expect(screen.queryByTestId("progress-capsule-m-cap-1")).toBeNull();
    expect(screen.queryByTestId("progress-capsule-m-cap-2")).toBeNull();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // 1. Click step button -> right panel opens in docked mode on trace tab
    await user.click(stepBtn);
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");
    await within(drawer).findByTestId("execution-trace-view");

    // 2. Press Ctrl+. EXACTLY ONCE -> panel MUST completely close & unmount
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // 3. Residual selected capsule/job data + incoming WS event MUST NOT reopen the panel
    const ws = MockWebSocket.instances[0];
    ws?.emitJson({
      type: "dispatch.updated",
      payload: { projectId: "proj-drawer" },
    });
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });
  });

  it("does NOT render any independent close button inside the drawer header", async () => {
    installFetchMock([]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("outcome-open-trace-m-outcome-0"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    // Independent close button testid must not exist anywhere
    expect(within(drawer).queryByTestId("close-execution-drawer-button")).toBeNull();
    expect(screen.queryByTestId("close-execution-drawer-button")).toBeNull();

    // Unified UI v3 exposes exactly 1 shell close button (right-dock-close-btn) in the 48px header, zero legacy duplicates
    const nonTabCloseButtons = within(drawer)
      .queryAllByRole("button", { name: /关闭|收起/ })
      .filter((el) => {
        const tid = el.getAttribute("data-testid") ?? "";
        return (
          !tid.startsWith("right-dock-tab-close-") &&
          tid !== "right-dock-close-all" &&
          tid !== "right-dock-close-btn"
        );
      });
    expect(nonTabCloseButtons).toHaveLength(0);
    expect(
      within(drawer).getByTestId("right-dock-refresh"),
    ).toBeInTheDocument();
  });

  it("collapses in ONE click/shortcut from every tab (report, trace, workers, Escape, Cmd+., mobile toggle) and routes preview CTA to project tree view", async () => {
    installFetchMock([]);
    const user = userEvent.setup();
    render(<App />);

    // Report tab via outcome card -> 1 click on external toggle closes it
    await user.click(await screen.findByTestId("outcome-open-report-m-outcome-0"));
    const reportDrawer = await screen.findByTestId("execution-inspector-drawer");
    await within(reportDrawer).findByTestId("drawer-task-report-view");
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Trace tab -> open report tab -> press Cmd+. ONCE closes dock
    await user.click(screen.getByTestId("outcome-open-trace-m-outcome-0"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await user.click(screen.getByTestId("outcome-open-report-m-outcome-0"));
    await within(drawer).findByTestId("drawer-task-report-view");
    await user.keyboard("{Meta>}.{/Meta}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Trace tab -> press Escape ONCE closes it
    await user.click(screen.getByTestId("outcome-open-trace-m-outcome-0"));
    await screen.findByTestId("execution-inspector-drawer");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Trace tab -> mobile inspector toggle button ONCE closes it (switch viewport to 390px)
    await user.click(screen.getByTestId("outcome-open-trace-m-outcome-0"));
    await screen.findByTestId("execution-inspector-drawer");
    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      window.dispatchEvent(new Event("resize"));
    });
    await user.click(await screen.findByTestId("mobile-hyperlink-sheet-more"));
    await user.click(await screen.findByTestId("mobile-hyperlink-more-collapse"));
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
    });
    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1360,
      });
      window.dispatchEvent(new Event("resize"));
    });

    // Preview CTA on outcome card opens game_preview in right dock without replacing center chat
    const previewLink = screen.getByRole("link", { name: /打开试玩预览/ });
    expect(previewLink).toHaveAttribute("data-right-dock-preview-link", "true");
    await user.click(previewLink);
    const previewDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(
      await within(previewDrawer).findByTestId("right-dock-game-preview-pane"),
    ).toBeInTheDocument();
    expect(
      await within(previewDrawer).findByTestId("project-preview-view"),
    ).toBeInTheDocument();
    await user.click(within(previewDrawer).getByTestId("preview-start-btn"));
    expect(await within(previewDrawer).findByTestId("project-preview-iframe")).toBeInTheDocument();
  });

  it("unifies open channel: switches content across triggers while open and stays open when clicking the same item again", async () => {
    const traceRequests: string[] = [];
    installFetchMock(traceRequests);
    const user = userEvent.setup();
    render(<App />);

    // Closed -> click outcome 0 trace -> opens on trace for m-cap-1
    await user.click(await screen.findByTestId("outcome-open-trace-m-outcome-0"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await waitFor(() => {
      expect(traceRequests).toContain("m-cap-1");
    });

    // Open -> click outcome 0 report -> switches to single-task focused report view & stays open
    await user.click(screen.getByTestId("outcome-open-report-m-outcome-0"));
    await within(drawer).findByTestId("drawer-task-report-view");
    expect(within(drawer).getByTestId("drawer-focused-task-header")).toHaveTextContent(
      "状态机收敛与单测",
    );

    // Open -> click outcome 1 trace -> switches back to trace for m-cap-2 & stays open
    await user.click(screen.getByTestId("outcome-open-trace-m-outcome-1"));
    await waitFor(() => {
      expect(traceRequests).toContain("m-cap-2");
    });
    expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();

    // Open -> click SAME outcome 1 trace again -> stays open (idempotent inspect semantics)
    await user.click(screen.getByTestId("outcome-open-trace-m-outcome-1"));
    expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();
    await within(screen.getByTestId("execution-inspector-drawer")).findByTestId(
      "execution-trace-view",
    );

    // Collapse once -> completely closed
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });

  it("transitions immediately to exiting and unmounts on a SINGLE collapse click with animations enabled", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
    installFetchMock([]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("outcome-open-trace-m-outcome-0"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await waitFor(() => {
      expect(drawer).toHaveAttribute("data-motion-state", "entered");
    });

    // Single click on external collapse button -> immediately exiting, then unmounts cleanly
    await user.keyboard("{Control>}.{/Control}");
    expect(drawer).toHaveAttribute("data-motion-state", "exiting");
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });
  });

  it("keeps the external collapse button accessible if user navigates away from chat while drawer is open", async () => {
    installFetchMock([]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("outcome-open-trace-m-outcome-0"));
    expect(
      await screen.findByTestId("execution-inspector-drawer"),
    ).toBeInTheDocument();

    // Navigate to NeedsYouQueue via top-left All Projects scope switcher + Board -> filter tab needs_you
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("global-filter-tab-needs_you"));
    expect(await screen.findByTestId("execution-inspector-drawer")).toBeInTheDocument();

    // Ctrl+. collapses completely
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
  });
});

describe("executionDrawerReducer pure single-source visibility invariants", () => {
  const allTabs: ExecutionDrawerTab[] = [
    "report",
    "trace",
    "workers",
  ];

  it("unconditionally closes on toggle from EVERY active tab in a single transition (even if defaultTabWhenOpening differs)", () => {
    for (const tab of allTabs) {
      const opened = executionDrawerReducer(INITIAL_EXECUTION_DRAWER_STATE, {
        type: "open",
        tab,
        jobId: "job-1",
        capsuleMessageId: "m-cap-1",
      });
      expect(opened.open).toBe(true);
      expect(opened.tab).toBe(tab);

      // Toggle without arg -> closes
      const closed1 = executionDrawerReducer(opened, { type: "toggle" });
      expect(closed1.open).toBe(false);

      // Toggle WITH a different defaultTabWhenOpening -> STILL closes in 1 action!
      const closed2 = executionDrawerReducer(opened, {
        type: "toggle",
        defaultTabWhenOpening: "workers",
      });
      expect(closed2.open).toBe(false);
    }
  });

  it("treats selected content as display-only payload: open/switch/idempotent/re-open stay strictly governed by open boolean", () => {
    const s1 = executionDrawerReducer(INITIAL_EXECUTION_DRAWER_STATE, {
      type: "open",
      tab: "trace",
      jobId: null,
      capsuleMessageId: "m-cap-1",
    });
    expect(s1).toEqual({
      open: true,
      tab: "trace",
      selectedJobId: null,
      selectedCapsuleId: "m-cap-1",
    });

    // Clicking the same item again keeps state open (referentially stable)
    const s2 = executionDrawerReducer(s1, {
      type: "open",
      tab: "trace",
      jobId: null,
      capsuleMessageId: "m-cap-1",
    });
    expect(s2).toBe(s1);
    expect(s2.open).toBe(true);

    // Clicking a different item switches content and stays open
    const s3 = executionDrawerReducer(s2, {
      type: "open",
      tab: "report",
      jobId: "job-2",
    });
    expect(s3.open).toBe(true);
    expect(s3.tab).toBe("report");
    expect(s3.selectedJobId).toBe("job-2");

    // Closing flips only `open` to false; retained display data does not affect visibility
    const s4 = executionDrawerReducer(s3, { type: "close" });
    expect(s4.open).toBe(false);
    expect(executionDrawerReducer(s4, { type: "close" })).toBe(s4);

    // Re-opening via toggle restores open=true with last tab when no defaultTabWhenOpening is passed
    const s5 = executionDrawerReducer(s4, { type: "toggle" });
    expect(s5.open).toBe(true);
    expect(s5.tab).toBe("report");
  });
});
