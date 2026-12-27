import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { StudioProvider } from "../src/lib/store";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => this.onopen?.(new Event("open")));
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

function makeProject(id: string, slug: string, name: string): Project {
  const now = 1_765_400_000_000;
  return {
    id,
    slug,
    name,
    description: `${name} description`,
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

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_765_400_000_000;
  return {
    projectId,
    orcaEnvironment: "local",
    orcaRepoId: null,
    orcaRepoPath: `/Volumes/FData/${projectId}`,
    orcaRunId: null,
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModel: null,
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeUser(): User {
  const now = 1_765_400_000_000;
  return {
    id: "user-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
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

function makeMessages(projectId: string, turns: number): DispatchMessage[] {
  const base = 1_765_400_000_000;
  const list: DispatchMessage[] = [];
  for (let i = 1; i <= turns; i += 1) {
    list.push({
      id: `${projectId}-u-${i}`,
      projectId,
      role: "user",
      kind: "text",
      contentMd: `第 ${i} 条创作者指令`,
      payload: {},
      status: "resolved",
      decisionChoice: null,
      resolvedAt: null,
      createdAt: base + i * 2000,
    });
    list.push({
      id: `${projectId}-a-${i}`,
      projectId,
      role: "dispatcher",
      kind: "text",
      contentMd: `第 ${i} 条总控回复`,
      payload: {},
      status: "resolved",
      decisionChoice: null,
      resolvedAt: null,
      createdAt: base + i * 2000 + 1000,
    });
  }
  return list;
}

function makeWorkerJob(projectId: string, id: string, title: string): WorkerJob {
  const now = 1_765_400_000_000;
  return {
    id,
    projectId,
    dispatchMessageId: null,
    orcaRunId: null,
    orcaDispatchId: null,
    roleLabel: "Frontend Engineer",
    taskTitle: title,
    agentId: "opencode2",
    modelId: "gemini-4-neon",
    effectiveModelLabel: "gemini-4-neon",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    dependsOnJobIds: [],
    specMd: "实现体验优化",
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "已完成并验证通过。",
    previewUrl: null,
    startedAt: now - 55_000,
    createdAt: now - 60_000,
    updatedAt: now - 10_000,
    finishedAt: now - 10_000,
  };
}

function installFetchMock(opts: {
  projects: Project[];
  messagesByProject: Record<string, DispatchMessage[]>;
  jobsByProject?: Record<string, WorkerJob[]>;
  pendingDecisions?: Array<{
    id: string;
    projectId: string;
    projectName: string;
    title: string;
    contentMd: string;
    createdAt: number;
  }>;
}) {
  if (opts.projects[0]?.id) {
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", opts.projects[0].id);
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  }
  const user = makeUser();
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "GET" && url.pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-1" });
    }
    if (method === "GET" && url.pathname === "/api/projects") {
      return jsonResponse({ projects: opts.projects });
    }
    if (method === "GET" && url.pathname === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (method === "GET" && url.pathname === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (method === "GET" && url.pathname === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (method === "GET" && url.pathname === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (method === "GET" && url.pathname === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (method === "GET" && url.pathname === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (method === "GET" && url.pathname === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (method === "GET" && url.pathname === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (method === "GET" && url.pathname === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (method === "GET" && url.pathname === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (method === "GET" && url.pathname === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (method === "GET" && url.pathname === "/api/runtime/status") {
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
    if (method === "GET" && url.pathname === "/api/runtime/providers") {
      return jsonResponse({ driverName: "acp", providers: [] });
    }
    if (method === "GET" && url.pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: Date.now(),
        },
      });
    }
    if (method === "GET" && url.pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: opts.projects.map((p) => {
          const jobs = opts.jobsByProject?.[p.id] ?? [];
          return {
            projectId: p.id,
            projectName: p.name,
            slug: p.slug,
            engineType: p.engineType,
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: jobs.length,
            doneJobsCount: jobs.filter((j) => j.status === "done").length,
            pendingDecisionCount: (opts.pendingDecisions ?? []).filter(
              (d) => d.projectId === p.id,
            ).length,
            activeGoal: "",
            latestDigest: "",
            repoPath: `/Volumes/FData/${p.id}`,
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: p.updatedAt,
          };
        }),
        pendingDecisions: (opts.pendingDecisions ?? []).map((d) => ({
          messageId: d.id,
          projectId: d.projectId,
          projectName: d.projectName,
          title: d.title,
          contentMd: d.contentMd,
          options: ["确认暖岩灰"],
          createdAt: d.createdAt,
        })),
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/dag$/.test(url.pathname)) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (/^\/api\/projects\/[^/]+\/knowledge$/.test(url.pathname)) {
      return jsonResponse({
        projectId: url.pathname.split("/")[3],
        workspaceRoot: "/Volumes/FData/ws",
        items: [],
        counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
      });
    }
    if (/^\/api\/projects\/[^/]+\/structure\/audit$/.test(url.pathname)) {
      return jsonResponse({
        audit: {
          projectId: url.pathname.split("/")[3],
          engineType: "web",
          complianceScore: 92,
          findings: [],
          summary: { totalChecks: 5, passedChecks: 5, warnings: 0, errors: 0 },
          scannedAt: Date.now(),
        },
      });
    }
    if (/^\/api\/projects\/[^/]+\/scheduling\/tickets$/.test(url.pathname)) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    if (/^\/api\/projects\/[^/]+\/dispatch$/.test(url.pathname)) {
      const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      const messages = opts.messagesByProject[pid] ?? [];
      const jobs = opts.jobsByProject?.[pid] ?? [];
      const state: ProjectDispatchState = {
        thread: makeThread(pid),
        messages,
        jobs,
        skills: [],
        userMessageOutline: messages
          .filter((m) => m.role === "user")
          .map((m, i) => ({
            id: m.id,
            turnIndex: i + 1,
            preview: m.contentMd,
            createdAt: m.createdAt,
          })),
      };
      return jsonResponse(state);
    }
    return jsonResponse({});
  });
}

describe("Product UX Review v2 — Wave 1 (P0-1, P0-2, P0-4, P1-1)", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("P0-1: hides idle tech metadata inside composer, moves outline button out of composer, and keeps slash commands single-line", async () => {
    const proj = makeProject("p-1", "alpha", "AlphaGame");
    installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 4) },
    });

    render(<App />);
    await screen.findByText("第 4 条总控回复");

    const composer = screen.getByTestId("dispatch-composer-shell");
    expect(within(composer).queryByText(/opencode2/)).toBeNull();
    expect(within(composer).queryByText(/默认模型/)).toBeNull();
    expect(within(composer).queryByText(/总控就绪/)).toBeNull();

    expect(screen.queryByTestId("chat-outline-toggle")).toBeNull();
    expect(screen.getByTestId("chat-turn-minimap-outline")).toBeInTheDocument();
    expect(composer.querySelectorAll('[data-unified-plus-trigger="true"]')).toHaveLength(1);

    const textarea = within(composer).getByTestId("dispatch-chat-input");
    expect(textarea.getAttribute("placeholder")).not.toContain("Shift+Enter");
    expect(textarea.getAttribute("placeholder")).toContain("AlphaGame");

    const mockSkills: Skill[] = [
      {
        id: "sk-3d",
        slug: "gs-asset-3d",
        scope: "studio",
        projectId: null,
        name: "3D 资产管线",
        description: "Blender 减面与 LOD 导出",
        version: 1,
        contentMd: "# 3D",
        bundlePath: null,
        contentHash: "h1",
        requiredTools: [],
        requiredLocks: [],
        category: "art",
        preferredAgentId: null,
        cuiSpec: {
          slashCommand: "/asset-3d",
          aliases: [],
          approvalCards: [],
        },
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const { unmount } = render(
      <CapabilityCuiPalette
        skills={mockSkills}
        query="/"
        projectId="p-1"
        projectEngine="web"
        onClose={vi.fn()}
        onInsertPrompt={vi.fn()}
        onRunResult={vi.fn()}
      />,
    );
    const cmdSpan = screen.getByText("/asset-3d");
    expect(cmdSpan.className).toContain("whitespace-nowrap");
    expect(cmdSpan.className).toContain("shrink-0");
    unmount();
  });

  it("P0-2: renders ChatTurnMinimapOutline as zero-layout-shift overlay, lists turns chronologically, and coexists cleanly with ExecutionInspectorDrawer", async () => {
    const proj = makeProject("p-outline", "outline-proj", "OutlineProj");
    installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 6) },
      jobsByProject: { [proj.id]: [makeWorkerJob(proj.id, "job-1", "体验优化任务")] },
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 6 条总控回复");

    expect(screen.queryByTestId("chat-outline-panel")).toBeNull();
    expect(screen.queryByTestId("chat-outline-toggle")).toBeNull();

    const minimap = screen.getByTestId("chat-turn-minimap-outline");
    expect(minimap.className).toContain("gs-chat-minimap-rail");
    fireEvent.focus(within(minimap).getAllByRole("button")[0]!);
    const outlinePanel = await screen.findByTestId("chat-outline-panel");
    const outlineButtons = within(outlinePanel)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("data-testid")?.startsWith("chat-outline-item-"));
    expect(outlineButtons[0]).toHaveAttribute("data-testid", `chat-outline-item-${proj.id}-u-1`);
    expect(outlineButtons[outlineButtons.length - 1]).toHaveAttribute("data-testid", `chat-outline-item-${proj.id}-u-6`);

    await user.keyboard("{Control>}.{/Control}");
    await screen.findByTestId("execution-inspector-drawer");
    expect(screen.getByTestId("chat-turn-minimap-outline")).toBeInTheDocument();
  });

  it("P0-4: resets projectViewMode on openProjectChat and isolates composer draftText per project", async () => {
    const projA = makeProject("p-a", "game-a", "GameA");
    const projB = makeProject("p-b", "game-b", "GameB");
    installFetchMock({
      projects: [projA, projB],
      messagesByProject: {
        [projA.id]: makeMessages(projA.id, 2),
        [projB.id]: makeMessages(projB.id, 2),
      },
      pendingDecisions: [
        {
          id: "dec-1",
          projectId: projB.id,
          projectName: projB.name,
          title: "确认 UI 配色方案",
          contentMd: "请确认是否采用暖岩灰。",
          createdAt: Date.now(),
        },
      ],
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 2 条总控回复");

    const inputA = screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement;
    await user.type(inputA, "项目 A 的草稿");
    expect(inputA.value).toBe("项目 A 的草稿");

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-p-b"));
    if (!screen.queryByTestId("v1-nav-supervisor")) {
      await user.click(screen.getByTestId("rail-nav-comm"));
    }
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await waitFor(() => {
      expect((screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement).value).toBe("");
    });
    await user.type(screen.getByTestId("dispatch-chat-input"), "项目 B 的草稿");

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-p-a"));
    if (!screen.queryByTestId("v1-nav-supervisor")) {
      await user.click(screen.getByTestId("rail-nav-comm"));
    }
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await waitFor(() => {
      expect((screen.getByTestId("dispatch-chat-input") as HTMLTextAreaElement).value).toBe(
        "项目 A 的草稿",
      );
    });

    await user.click(screen.getByTestId("rail-nav-docs"));
    await screen.findByTestId("project-knowledge-base-view");

    await user.click(screen.getByTestId("v1-sidebar-search-trigger"));
    await user.click(await screen.findByTestId("palette-item-triage"));
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    expect((await screen.findAllByText("确认 UI 配色方案")).length).toBeGreaterThan(0);
    await user.click(screen.getByTestId("inbox-open-context-dispatch:dec-1"));
    await user.click(await screen.findByTestId("inbox-detail-ref-context"));

    await waitFor(() => {
      expect(screen.getByTestId("execution-inspector-drawer")).toBeInTheDocument();
    });
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-p-b"));
    if (!screen.queryByTestId("v1-nav-supervisor")) {
      await user.click(screen.getByTestId("rail-nav-comm"));
    }
    await user.click(await screen.findByTestId("v1-nav-supervisor"));

    await waitFor(() => {
      expect(screen.getByTestId("dispatch-chat-input")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("project-knowledge-base-view")).toBeNull();
  });

  it("P1-1: provides topbar back navigation from Settings/Wiki, drawer exit-focus button across tabs, and in-place Lightbox for visual screenshots", async () => {
    const proj = makeProject("p-nav", "nav-game", "NavGame");
    installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 2) },
      jobsByProject: { [proj.id]: [makeWorkerJob(proj.id, "job-focus-1", "聚焦任务")] },
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 2 条总控回复");

    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(screen.getByTestId("nav-settings"));
    await screen.findByTestId("studio-settings-view");

    expect(screen.queryByTestId("topbar-back-button")).toBeNull();
    const backBtn = screen.getByTestId("settings-back-to-workspace");
    expect(backBtn).toBeInTheDocument();
    await user.click(backBtn);
    await waitFor(() => {
      expect(screen.getByTestId("dispatch-chat-input")).toBeInTheDocument();
    });

    const onOpenKnowledgeDoc = vi.fn();
    const jobWithShot: WorkerJob = {
      ...makeWorkerJob("p-nav", "job-shot-1", "视觉截图任务"),
      deliverables: [
        {
          path: "docs/art/ui-reference/demo.png",
          name: "demo.png",
          title: "Demo Screenshot",
          category: "art",
          kind: "image",
          rawUrl: "/api/projects/p-nav/knowledge/raw?path=docs/art/ui-reference/demo.png",
        },
      ],
    };
    const { unmount } = render(
      <InspectorTaskReportBody
        projectId="p-nav"
        taskId="job-shot-1"
        job={jobWithShot}
        structuredReport={null}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={onOpenKnowledgeDoc}
      />,
    );

    const shotBtn = screen.getByTestId("inspector-visual-shot-docs/art/ui-reference/demo.png");
    await user.click(shotBtn);
    expect(onOpenKnowledgeDoc).not.toHaveBeenCalled();
    expect(screen.getByTestId("inspector-image-lightbox")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("inspector-image-lightbox")).toBeNull();
    });
    unmount();
  });
});

describe("Product UX Review v2 — Wave 2 (P0-3 UI, P1-2, P1-3, P1-4, P1-5)", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("P1-3 & P1-4: stratifies drawer overview (progress card on top, completed history folded to 4), hides idle progress pill in Wiki, and governs sidebar scale (accordion + search + duplicate disambiguation)", async () => {
    const projects = [
      makeProject("p-1", "tower-defense-v1", "tower-defense"),
      makeProject("p-2", "tower-defense-v2", "tower-defense"),
      makeProject("p-3", "game-3", "GameThree"),
      makeProject("p-4", "game-4", "GameFour"),
      makeProject("p-5", "game-5", "GameFive"),
      makeProject("p-6", "game-6", "GameSix"),
    ];
    const doneJobs = Array.from({ length: 8 }, (_, idx) => ({
      ...makeWorkerJob("p-1", `job-done-${idx + 1}`, `历史任务 #${idx + 1}`),
      finishedAt: 1_765_400_000_000 - (8 - idx) * 10_000,
    }));
    const runningJob: WorkerJob = {
      ...makeWorkerJob("p-1", "job-run-1", "当前运行任务"),
      status: "running",
      finishedAt: null,
    };

    installFetchMock({
      projects,
      messagesByProject: {
        "p-1": makeMessages("p-1", 2),
        "p-3": makeMessages("p-3", 2),
      },
      jobsByProject: {
        "p-1": [runningJob, ...doneJobs],
        "p-3": [makeWorkerJob("p-3", "job-p3-1", "已完成任务")],
      },
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 2 条总控回复");

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    const popover = await screen.findByTestId("project-switcher-popover");
    expect(within(popover).getByTestId("project-switcher-item-p-1")).toHaveTextContent("tower-defense");
    expect(within(popover).getByTestId("project-switcher-item-p-2")).toHaveTextContent("tower-defense");
    fireEvent.keyDown(window, { key: "Escape" });

    await user.click(screen.getByTestId("v1-sidebar-search-trigger"));
    const paletteInput = await screen.findByTestId("command-palette-input");
    await user.type(paletteInput, "GameFive");
    expect(screen.getByTestId("palette-item-proj-board-p-5")).toBeInTheDocument();
    expect(screen.queryByTestId("palette-item-proj-board-p-6")).toBeNull();
    fireEvent.keyDown(paletteInput, { key: "Escape" });

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await within(drawer).findByTestId("drawer-worker-card-job-run-1");

    const progressStrip = within(drawer).getByTestId("dock-overview-milestone-summary");
    const firstWorkerCard = within(drawer).getByTestId("drawer-worker-card-job-run-1");
    expect(
      Boolean(
        progressStrip.compareDocumentPosition(firstWorkerCard) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    expect(within(drawer).queryByTestId("drawer-toggle-all-history")).toBeNull();
    const visibleWorkerCards = drawer.querySelectorAll("[data-testid^='drawer-worker-card-']");
    expect(visibleWorkerCards.length).toBe(1);
    expect(visibleWorkerCards[0]).toHaveAttribute("data-testid", "drawer-worker-card-job-run-1");

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-p-3"));
    const sidebar = screen.getByTestId("desktop-sidebar");
    await user.click(within(sidebar).getByTestId("rail-nav-docs"));
    await screen.findByTestId("project-knowledge-base-view");
    expect(screen.queryByTestId("topbar-progress-pill")).toBeNull();
  });

  it("P1-2A: slims Wiki sidebar header by folding governance actions into a compact menu", async () => {
    const proj = makeProject("p-wiki", "wiki-game", "WikiGame");
    const fetchSpy = installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 1) },
    });
    const origImpl = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === `/api/projects/${proj.id}/knowledge`) {
        return jsonResponse({
          projectId: proj.id,
          workspaceRoot: "/Volumes/FData/ws",
          items: [
            {
              path: "docs/design/gdd.md",
              name: "gdd.md",
              title: "核心策划案",
              category: "design",
              kind: "markdown",
              docStatus: "canonical",
              admissionStatus: "admitted",
              updatedAt: Date.now(),
              sizeBytes: 512,
            },
          ],
          counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
          governance: {
            admittedCount: 1,
            excludedCount: 5,
            excludedItems: [
              {
                path: "docs/reports/run-1.md",
                name: "run-1.md",
                title: "过程报告",
                category: "tech",
                kind: "markdown",
                exclusionReason: "task_report_pattern",
              },
            ],
          },
        });
      }
      return origImpl(input, init);
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 1 条总控回复");
    await user.click(screen.getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");

    expect(within(kbView).queryByTestId("wiki-governance-bar")).toBeNull();
    const menuTrigger = within(kbView).getByTestId("wiki-governance-menu-trigger");
    await user.click(menuTrigger);
    const popover = await screen.findByTestId("wiki-governance-menu-popover");
    expect(within(popover).queryByTestId("wiki-structure-health-trigger")).toBeNull();
    expect(within(popover).getByTestId("kb-refresh-ledgers-button")).toBeInTheDocument();
    // W3 puts the primary governance audit trigger in DocsCol2Panel Slot 1 when Col 2 is mounted
    expect(within(screen.getByTestId("col2-domain-host")).getByTestId("wiki-governance-toggle")).toBeInTheDocument();
  });

  it("P1-2B: slims ProjectCapabilitiesView header (hides 0-count categories, folds secondary filters & host doctor, removes redundant studio scope tab, prefers Chinese title)", async () => {
    const proj = makeProject("p-cap", "cap-game", "CapGame");
    const mockSkills: Skill[] = [
      {
        id: "sk-proj-1",
        slug: "gamestudio-ui-design",
        scope: "project",
        projectId: proj.id,
        name: "gamestudio-ui-design",
        description: "GameStudio UI 视觉规范",
        version: 1,
        contentMd: "# GameStudio UI 设计与视觉规范\n\n极简三栏。",
        bundlePath: null,
        contentHash: "h-ui",
        requiredTools: [],
        requiredLocks: [],
        category: "art",
        preferredAgentId: null,
        engines: ["web"],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "sk-studio-1",
        slug: "gs-web-proto",
        scope: "studio",
        projectId: null,
        name: "Web 极速原型",
        description: "快速原型骨架",
        version: 1,
        contentMd: "# Web 原型",
        bundlePath: null,
        contentHash: "h-web",
        requiredTools: [],
        requiredLocks: [],
        category: "engineering",
        preferredAgentId: null,
        engines: ["web"],
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const fetchSpy = installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 1) },
    });
    const origImpl = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/skills") {
        return jsonResponse({ skills: mockSkills });
      }
      if (url.pathname === "/api/capabilities/doctor") {
        return jsonResponse({
          generatedAt: Date.now(),
          hostTools: [
            { id: "node", name: "Node.js", available: true, version: "22.0.0", installHint: "" },
            { id: "blender", name: "Blender", available: false, version: null, installHint: "brew install blender" },
          ],
        });
      }
      return origImpl(input, init);
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 1 条总控回复");
    await user.click(screen.getByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("project-view-tab-skills"));
    const capView = await screen.findByTestId("project-capabilities-view");

    // P1-04: Col 2 expanded hides competing Col 3 filter trigger; collapsing Col 2 exposes it
    expect(within(capView).queryByTestId("cap-scope-filter-studio")).toBeNull();
    expect(within(capView).queryByTestId("capabilities-filter-trigger")).toBeNull();
    await user.click(screen.getByTestId("col2-cap-scope-toggle"));
    expect(await screen.findByTestId("col2-cap-filter-menu")).toBeInTheDocument();
    expect(screen.getByTestId("col2-cap-category-art")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-cap-category-config")).toBeNull();
    await user.click(screen.getByTestId("sidebar-collapse-button"));
    await user.click(await within(capView).findByTestId("capabilities-filter-trigger"));
    expect(within(capView).getByTestId("cap-category-filter-art")).toBeInTheDocument();
    expect(within(capView).queryByTestId("cap-category-filter-config")).toBeNull();
    expect(within(capView).queryByTestId("capability-doctor-strip")).toBeNull();
    expect(within(capView).getByTestId("capabilities-filter-trigger")).toBeInTheDocument();
    expect(within(capView).queryByTestId("capabilities-doctor-pill")).toBeNull();
    expect(within(capView).getByTestId("capabilities-header-more")).toBeInTheDocument();
    await user.click(screen.getByTestId("col3-restore-col2-btn"));

    const card = await screen.findByTestId("col2-cap-item-gamestudio-ui-design");
    expect(within(card).getByText("GameStudio UI 设计与视觉规范")).toBeInTheDocument();
  });

  it("P0-3 UI: translates raw English Zod error to Chinese with retry button and removes duplicate Wiki buttons in ProjectTaskReportsView", async () => {
    const proj = makeProject("p-rep", "rep-game", "RepGame");
    const fetchSpy = installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 1) },
    });
    const origImpl = fetchSpy.getMockImplementation()!;
    let shouldFailReports = false;
    fetchSpy.mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === `/api/projects/${proj.id}/task-reports`) {
        if (shouldFailReports) {
          return jsonResponse(
            { error: "String must contain at most 400 character(s)" },
            400,
          );
        }
        return jsonResponse({
          summary: {
            totalTasks: 0,
            completedTasks: 0,
            structuredReportsCount: 0,
            synthesizedReportsCount: 0,
            coveragePercent: 0,
            totalDecisionsCount: 0,
            totalTechChoicesCount: 0,
            totalProcessArtifactsCount: 0,
            recentDecisions: [],
            recentTechChoices: [],
            architectureHighlights: [],
          },
          reports: [],
          unlinkedProcessArtifacts: [],
        });
      }
      return origImpl(input, init);
    });

    const user = userEvent.setup();
    shouldFailReports = true;
    render(
      <StudioProvider>
        <ProjectTaskReportsView projectId={proj.id} projectName={proj.name} />
      </StudioProvider>,
    );
    const repView = await screen.findByTestId("project-task-reports-view");

    await waitFor(() => {
      expect(within(repView).getByTestId("task-reports-retry-button")).toBeInTheDocument();
    });
    expect(within(repView).queryByText(/String must contain at most 400/i)).toBeNull();

    expect(within(repView).queryByRole("button", { name: /^Wiki$/ })).toBeNull();
    expect(within(repView).queryByRole("button", { name: /查看核心 Wiki/ })).toBeNull();

    shouldFailReports = false;
    await user.click(within(repView).getByTestId("task-reports-retry-button"));
    await waitFor(() => {
      expect(within(repView).queryByTestId("task-reports-retry-button")).toBeNull();
    });
  });

  it("P1-5: aligns Quota Settings entry to Efficiency section and hides empty 今日消耗 0 tile in popover", async () => {
    const proj = makeProject("p-q", "quota-game", "QuotaGame");
    const fetchSpy = installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 1) },
    });
    const origImpl = fetchSpy.getMockImplementation()!;
    fetchSpy.mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/runtime/usage") {
        return jsonResponse({
          usage: {
            generatedAt: Date.now(),
            dailyBudgetUsd: 0,
            overall: {
              level: "elevated",
              label: "偏高",
              ratio: 0.81,
              percent: 81,
              enabledCount: 1,
              measurableCount: 1,
              unavailableCount: 0,
              bottleneckId: "opencode2",
              bottleneckName: "OpenCode ACP",
              totalTodayRuns: 3,
              totalActiveRuns: 0,
              totalTodayTokens: 0,
              totalTodayCostUsd: 0,
            },
            items: [
              {
                id: "opencode2",
                providerId: "opencode2",
                displayName: "OpenCode ACP",
                planLabel: "Pro",
                kind: "provider",
                enabled: true,
                available: true,
                roles: ["coordinator"],
                activeModel: null,
                modelsCount: 2,
                version: "2.1.0",
                quota: {
                  availability: "available",
                  source: "cli_probe",
                  unit: "percent",
                  used: 81,
                  limit: 100,
                  remaining: 19,
                  ratio: 0.81,
                  percent: 81,
                  level: "elevated",
                  levelLabel: "偏高",
                  resetCycle: "daily",
                  resetAt: null,
                  note: null,
                },
                localUsage: {
                  todayRuns: 3,
                  cycleRuns: 3,
                  activeRuns: 0,
                  todayTokens: 0,
                  cycleTokens: 0,
                  todayCostUsd: 0,
                  cycleCostUsd: 0,
                  lastUsedAt: null,
                },
                error: null,
              },
            ],
          },
        });
      }
      return origImpl(input, init);
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("第 1 条总控回复");

    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("subscription-quota-trigger"));
    const popover = await screen.findByTestId("subscription-quota-popover");
    expect(within(popover).queryByText("今日消耗")).toBeNull();

    await user.click(within(popover).getByTestId("quota-popover-settings-button"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(screen.getByTestId("settings-nav-quotas")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(
      within(settingsView).getByTestId("settings-subscription-quotas-card"),
    ).toBeInTheDocument();
  });
});

describe("Product UX Review v2 — Wave 3 (P2-1, P2-2, P2-3, P2-4)", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("P2-1: renders simplified v3 MobileNavDrawer with Global Home, project switcher, board/comm shortcuts, and Settings", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const proj = makeProject("p-mob", "mob-game", "MobGame");
    installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: makeMessages(proj.id, 1) },
    });

    const user = userEvent.setup();
    window.localStorage.clear();
    render(<App />);
    await screen.findByTestId("global-overview-view");

    const pillBtn = screen.getByTestId("mobile-project-pill");
    await user.click(pillBtn);
    const sheet = await screen.findByTestId("mobile-project-sheet");

    expect(within(sheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();
    expect(within(sheet).getByTestId("mobile-project-sheet-item-p-mob")).toBeInTheDocument();
    expect(within(sheet).getByTestId("mobile-project-sheet-create-project")).toBeInTheDocument();

    await user.click(within(sheet).getByTestId("mobile-project-sheet-item-p-mob"));
    expect(await screen.findByTestId(/mobile-tasks-list-view|work-item-detail-canvas|v3-tasks-empty-shell|project-task-kanban-board/)).toBeInTheDocument();

    await user.click(screen.getByTestId("mobile-tab-more"));
    const morePopover = await screen.findByTestId("mobile-more-popover");
    expect(within(morePopover).getByTestId("mobile-more-item-board")).toBeInTheDocument();
    expect(within(morePopover).getByTestId("mobile-more-item-docs")).toBeInTheDocument();
    expect(within(morePopover).getByTestId("mobile-more-item-team")).toBeInTheDocument();
    expect(within(morePopover).queryByTestId("mobile-more-item-studio_pages")).toBeNull();
    expect(within(morePopover).getByTestId("mobile-more-item-settings")).toBeInTheDocument();
  });

  it("P2-2: removes noisy auto-refresh polling switch & clock on Kanban and compacts empty columns when all tasks are done", () => {
    const doneJobs = [
      makeWorkerJob("p-kb", "job-1", "已完成任务 1"),
      makeWorkerJob("p-kb", "job-2", "已完成任务 2"),
    ];

    render(
      <ProjectTaskKanbanBoard
        projectName="KanbanGame"
        jobs={doneJobs}
        dagTasks={[]}
        threadStatus="idle"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={Date.now()}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBackToChat={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("kanban-auto-refresh-toggle")).toBeNull();
    expect(screen.queryByTestId("kanban-last-updated")).toBeNull();
    expect(screen.getByTestId("kanban-refresh-button")).toBeInTheDocument();

    expect(screen.getByTestId("kanban-column-backlog")).toHaveAttribute(
      "data-empty-compact",
      "true",
    );
    expect(screen.getByTestId("kanban-column-executing")).toHaveAttribute(
      "data-empty-compact",
      "true",
    );
    expect(screen.getByTestId("kanban-column-reviewing")).toHaveAttribute(
      "data-empty-compact",
      "true",
    );
    expect(screen.getByTestId("kanban-column-completed")).toHaveAttribute(
      "data-expanded-lane",
      "true",
    );
  });

  it("P2-3: renders soft theme-adapted empty state in ProjectPreviewView and disables viewport/new-tab controls when no build exists", async () => {
    const proj = makeProject("p-prev", "prev-game", "PrevGame");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "PREVIEW_NOT_AVAILABLE" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(
      <ProjectPreviewView
        project={proj}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("preview-soft-empty-state")).toBeInTheDocument();
    expect(screen.queryByTestId("preview-device-dropdown-trigger")).toBeNull();
    expect(screen.queryByTestId("preview-open-new-tab")).toBeNull();
  });

  it("P2-4: distinguishes in-place drawer actions vs explicit page-jump actions on outcome cards", async () => {
    const proj = makeProject("p-out", "out-game", "OutGame");
    const outcomeMsg: DispatchMessage = {
      id: "msg-outcome-1",
      projectId: proj.id,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "原型可试玩。",
      payload: {
        previewUrl: "/sandbox/projects/p-out/preview",
        jobIds: ["job-out-1"],
      },
      status: "resolved",
      decisionChoice: null,
      resolvedAt: null,
      createdAt: 1_765_400_010_000,
    };
    installFetchMock({
      projects: [proj],
      messagesByProject: { [proj.id]: [outcomeMsg] },
      jobsByProject: { [proj.id]: [makeWorkerJob(proj.id, "job-out-1", "原型任务")] },
    });

    render(<App />);
    const reportBtn = await screen.findByTestId("outcome-open-report-msg-outcome-1");
    const previewBtn = await screen.findByTestId("outcome-open-preview-msg-outcome-1");

    expect(reportBtn).toHaveAttribute("data-navigation-kind", "drawer");
    expect(previewBtn).toHaveAttribute("data-navigation-kind", "drawer");
    expect(previewBtn).toHaveAttribute("data-right-dock-preview-link", "true");
  });
});
