import fs from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchOverview,
  ProjectDispatchState,
  ProjectDispatchThread,
  WorkerJob,
} from "../src/lib/api";
import {
  buildProjectSubviewSignals,
  extractDispatchStateSubviewSignals,
  getSidebarSeenStorageKey,
  isProjectSubviewUnread,
  markProjectSubviewSeen,
  readSidebarSeenState,
  reconcileSidebarSeenState,
  writeSidebarSeenState,
  type SidebarSeenState,
} from "../src/lib/sidebar-unread";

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

  emitServerEvent(payload: Record<string, unknown>): void {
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

function makeUser(): User {
  return {
    id: "user-producer-unread",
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
    createdAt: 1_765_300_000_000,
  };
}

function makeProjects(): Project[] {
  const now = 1_765_300_000_000;
  return [
    {
      id: "proj-alpha",
      slug: "star-runner",
      name: "StarRunner",
      description: "Web action roguelite",
      engineType: "web",
      priority: 90,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function makeProjectSkill(id: string, name: string, updatedAt: number): Skill {
  return {
    id,
    slug: id,
    scope: "project",
    projectId: "proj-alpha",
    name,
    description: `${name} 描述`,
    version: 1,
    contentMd: `# ${name}`,
    bundlePath: null,
    contentHash: `hash-${id}-${updatedAt}`,
    requiredTools: [],
    requiredLocks: [],
    category: "engineering",
    preferredAgentId: null,
    checklist: [],
    expectedOutputs: [],
    sourceKind: "manual",
    sourcePath: null,
    tags: [],
    engines: ["web"],
    taskTypes: ["coding"],
    genres: [],
    license: null,
    upstream: null,
    status: "active",
    toolScripts: [],
    externalTools: [],
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  const now = 1_765_300_100_000;
  return {
    id: "job-1",
    projectId: "proj-alpha",
    dispatchMessageId: "msg-1",
    orcaDispatchId: null,
    taskTitle: "核心战斗循环搭建",
    roleLabel: "程序",
    agentId: "codex",
    modelId: "gpt-5.4",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "完成战斗原型",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "已完成战斗原型",
    previewUrl: null,
    createdAt: now,
    updatedAt: now,
    finishedAt: now + 5000,
    deliverables: [],
    referencedDocs: [],
    ...overrides,
  };
}

interface MutableMockBackend {
  overview: DispatchOverview;
  dispatchState: ProjectDispatchState;
  skills: Skill[];
}

function installMutableMockBackend(): MutableMockBackend {
  const now = 1_765_300_000_000;
  const projects = makeProjects();
  const thread: ProjectDispatchThread = {
    projectId: "proj-alpha",
    orcaRepoPath: "/repo/star-runner",
    dispatcherAgent: "claude",
    dispatcherModel: "claude-opus-4-6",
    status: "idle",
    activeGoal: "完成第一关试玩",
    latestDigest: "首轮原型已完成",
    lastError: null,
    createdAt: now,
    updatedAt: now + 10_000,
  };

  const initialSkills: Skill[] = [
    makeProjectSkill("skill-combat", "战斗手感规范", now + 1000),
    {
      ...makeProjectSkill("skill-studio-global", "全局规范", now + 500),
      scope: "studio",
      projectId: null,
    },
  ];

  const backend: MutableMockBackend = {
    skills: initialSkills,
    overview: {
      projects: [
        {
          projectId: "proj-alpha",
          projectName: "StarRunner",
          slug: "star-runner",
          engineType: "web",
          status: "idle",
          activeWorkersCount: 1,
          totalJobsCount: 5,
          doneJobsCount: 3,
          pendingDecisionCount: 0,
          activeGoal: thread.activeGoal,
          latestDigest: thread.latestDigest,
          repoPath: thread.orcaRepoPath,
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: thread.updatedAt,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    },
    dispatchState: {
      thread,
      messages: [
        {
          id: "msg-init-1",
          projectId: "proj-alpha",
          role: "dispatcher",
          kind: "text",
          contentMd: "欢迎回到 StarRunner 工作台。",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: now + 10_000,
          resolvedAt: null,
        },
      ],
      jobs: [makeJob()],
      skills: initialSkills,
      knowledgeCount: 7,
      screenshots: [
        {
          name: "01-title.png",
          url: "/sandbox/projects/proj-alpha/preview/docs/screenshots/01-title.png",
        },
      ],
      messagePagination: {
        totalCount: 1,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: "msg-init-1",
        newestCursor: "msg-init-1",
      },
      userMessageOutline: [],
      pendingDecisionIds: [],
    },
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const urlStr = typeof input === "string" ? input : input.toString();
    const u = new URL(urlStr, "http://127.0.0.1:3900");
    const p = u.pathname;

    if (p === "/healthz") {
      return jsonResponse({
        ok: true,
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      });
    }
    if (p === "/api/auth/me") {
      return jsonResponse({ user: makeUser(), producerMemberId: "mem-1" });
    }
    if (p === "/api/projects") {
      return jsonResponse({ projects });
    }
    if (p === "/api/dispatch/overview") {
      return jsonResponse(backend.overview);
    }
    if (p === "/api/projects/proj-alpha/dispatch") {
      return jsonResponse(backend.dispatchState);
    }
    if (p === "/api/projects/proj-alpha/dag") {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (p === "/api/projects/proj-alpha/knowledge") {
      return jsonResponse({
        workspaceRoot: "/repo/star-runner",
        counts: {
          all: backend.dispatchState.knowledgeCount ?? 0,
          design: 2,
          tech: 2,
          art: 1,
          qa: 1,
          general: 1,
        },
        items: [
          {
            path: "docs/design/gdd.md",
            name: "gdd.md",
            title: "核心 GDD",
            category: "design",
            kind: "markdown",
            sizeBytes: 1200,
            updatedAt: now + 20_000,
            excerpt: "核心循环",
            docStatus: "canonical",
            sourceGroup: "docs",
          },
        ],
      });
    }
    if (p === "/api/projects/proj-alpha/structure/audit") {
      return jsonResponse({ audit: null });
    }
    if (p === "/api/projects/proj-alpha/task-reports") {
      return jsonResponse({
        summary: {
          totalTasks: backend.dispatchState.jobs.length,
          completedTasks: backend.dispatchState.jobs.filter((j) => j.status === "done").length,
          runningTasks: backend.dispatchState.jobs.filter((j) => j.status === "running").length,
          attentionTasks: 0,
          structuredReportsCount: 1,
          synthesizedReportsCount: 0,
          coveragePercent: 100,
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
    if (p === "/api/skills") {
      return jsonResponse({ skills: backend.skills });
    }
    if (p === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (p === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (p === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (p === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (p === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (p === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (p === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (p === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (p === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (p === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (p === "/api/users") {
      return jsonResponse({ users: [makeUser()] });
    }
    if (p === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp-local",
          appVersion: "1.0.0",
          hosts: [],
          agents: [{ id: "claude", name: "Claude", default: true }],
        },
      });
    }
    if (p === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          workerAgent: "codex",
          workerModel: "gpt-5.4",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: now,
        },
      });
    }
    if (p === "/api/studio/subscription-usage") {
      return jsonResponse({
        usage: {
          overallLevel: "plenty",
          overallLabel: "额度充裕",
          checkedAt: now,
          enabledCount: 0,
          items: [],
        },
      });
    }
    if (p === "/api/lan/discovery/status") {
      return jsonResponse({
        enabled: false,
        pendingRequests: [],
        pairedDevices: [],
      });
    }
    if (p.startsWith("/sandbox/projects/")) {
      return new Response("<html><body>preview</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }
    return jsonResponse({});
  });

  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", MockWebSocket);
  return backend;
}

describe("sidebar-unread pure state machine", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("silently baselines first-observed channels across async hydration with zero false unread indicators", () => {
    const projects = [{ id: "p1" }];
    const overviewMap = new Map([
      [
        "p1",
        {
          projectId: "p1",
          projectName: "Demo",
          slug: "demo",
          engineType: "web" as const,
          status: "idle" as const,
          activeWorkersCount: 1,
          totalJobsCount: 8,
          doneJobsCount: 5,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "d1",
          repoPath: null,
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: 1000,
        },
      ],
    ]);

    // Step 1: overview arrives first; knowledgeCount & skills not loaded yet
    const signalsStep1 = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: overviewMap,
      dagByProject: {},
      skills: [],
      skillsLoaded: false,
      knowledgeCountByProject: {},
      reportedSignalsByProject: {},
    });
    const r1 = reconcileSidebarSeenState({}, signalsStep1, {
      projectId: "p1",
      viewMode: "chat",
    });
    for (const mode of ["chat", "board", "reports", "knowledge", "skills", "preview"] as const) {
      expect(
        isProjectSubviewUnread(r1.nextSeen, signalsStep1, "p1", mode, {
          projectId: "p1",
          viewMode: "chat",
        }),
      ).toBe(false);
    }

    // Step 2: skills & knowledgeCount & dispatchState hydrate asynchronously
    const signalsStep2 = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: overviewMap,
      dagByProject: { p1: { tasks: [] } },
      skills: [makeProjectSkill("sk-1", "技能1", 1000)],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 12 },
      reportedSignalsByProject: {
        p1: {
          preview: { media: "01.png" },
        },
      },
    });
    const r2 = reconcileSidebarSeenState(r1.nextSeen, signalsStep2, {
      projectId: "p1",
      viewMode: "chat",
    });
    for (const mode of ["chat", "board", "reports", "knowledge", "skills", "preview"] as const) {
      expect(
        isProjectSubviewUnread(r2.nextSeen, signalsStep2, "p1", mode, {
          projectId: "p1",
          viewMode: "chat",
        }),
      ).toBe(false);
    }
  });

  it("marks only changed inactive subviews as unread and clears immediately upon viewing", () => {
    const projects = [{ id: "p1" }];
    const baseOverview = new Map([
      [
        "p1",
        {
          projectId: "p1",
          projectName: "Demo",
          slug: "demo",
          engineType: "web" as const,
          status: "idle" as const,
          activeWorkersCount: 0,
          totalJobsCount: 4,
          doneJobsCount: 4,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "d1",
          repoPath: null,
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: 1000,
        },
      ],
    ]);

    const initialSignals = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: baseOverview,
      dagByProject: {},
      skills: [makeProjectSkill("sk-1", "技能1", 1000)],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 5 },
      reportedSignalsByProject: { p1: { preview: { media: "shot1.png" } } },
    });
    const seeded = reconcileSidebarSeenState({}, initialSignals, {
      projectId: "p1",
      viewMode: "chat",
    }).nextSeen;

    // A new task starts (totalJobs 4 -> 5, active 0 -> 1) and Wiki count increases (5 -> 6).
    // Done jobs still 4 so reports should remain clean!
    const updatedOverview = new Map([
      [
        "p1",
        {
          ...baseOverview.get("p1")!,
          activeWorkersCount: 1,
          totalJobsCount: 5,
          doneJobsCount: 4,
          updatedAt: 2000,
        },
      ],
    ]);
    const nextSignals = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: updatedOverview,
      dagByProject: {},
      skills: [makeProjectSkill("sk-1", "技能1", 1000)],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 6 },
      reportedSignalsByProject: { p1: { preview: { media: "shot1.png" } } },
    });
    const reconciled = reconcileSidebarSeenState(seeded, nextSignals, {
      projectId: "p1",
      viewMode: "chat",
    }).nextSeen;

    // Active view ("chat") never shows unread on itself
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "chat", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(false);
    // Board and Wiki changed -> unread!
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "board", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(true);
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "knowledge", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(true);
    // Reports, Skills, Preview unchanged -> clean!
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "reports", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(false);
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "skills", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(false);
    expect(
      isProjectSubviewUnread(reconciled, nextSignals, "p1", "preview", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(false);

    // User clicks board -> board clears, Wiki remains unread
    const afterViewingBoard = markProjectSubviewSeen(
      reconciled,
      nextSignals,
      "p1",
      "board",
    );
    expect(
      isProjectSubviewUnread(afterViewingBoard, nextSignals, "p1", "board", {
        projectId: "p1",
        viewMode: "chat",
      }),
    ).toBe(false);
    expect(
      isProjectSubviewUnread(afterViewingBoard, nextSignals, "p1", "knowledge", {
        projectId: "p1",
        viewMode: "board",
      }),
    ).toBe(true);
  });

  it("does not falsely change chat signal when older paginated messages are loaded", () => {
    const baseState: ProjectDispatchState = {
      thread: {
        projectId: "p1",
        orcaRepoPath: null,
        dispatcherAgent: "claude",
        dispatcherModel: "claude-opus-4-6",
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        lastError: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
      messages: [
        {
          id: "msg-latest",
          projectId: "p1",
          role: "dispatcher",
          kind: "text",
          contentMd: "latest",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: 2000,
          resolvedAt: null,
        },
      ],
      jobs: [],
      skills: [],
      messagePagination: {
        totalCount: 50,
        hasMoreOlder: true,
        hasMoreNewer: false,
        oldestCursor: "msg-21",
        newestCursor: "msg-latest",
      },
    };
    const sigBefore = extractDispatchStateSubviewSignals(baseState);
    const sigAfterOlderLoaded = extractDispatchStateSubviewSignals({
      ...baseState,
      messages: [
        {
          id: "msg-older",
          projectId: "p1",
          role: "user",
          kind: "text",
          contentMd: "older",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: 1000,
          resolvedAt: null,
        },
        ...baseState.messages,
      ],
    });

    expect(sigAfterOlderLoaded.chat?.messages).toBe(sigBefore.chat?.messages);
  });

  it("persists and restores seen state safely per user", () => {
    const key = getSidebarSeenStorageKey("user-42");
    const state: SidebarSeenState = {
      p1: {
        board: { overview: "total=5|done=3|active=1" },
      },
    };
    writeSidebarSeenState(key, state);
    expect(readSidebarSeenState(key)).toEqual(state);
  });

  it("handles malformed dag entries defensively and prevents lagged overview catch-up from resurrecting cleared unread dots on the active project", () => {
    const projects = [{ id: "p1" }];
    const baseOverview = new Map([
      [
        "p1",
        {
          projectId: "p1",
          projectName: "Demo",
          slug: "demo",
          engineType: "web" as const,
          status: "idle" as const,
          activeWorkersCount: 1,
          totalJobsCount: 5,
          doneJobsCount: 3,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "d1",
          repoPath: null,
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: 1000,
        },
      ],
    ]);

    // Malformed dag object without tasks array must not throw
    const initialSignals = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: baseOverview,
      dagByProject: { p1: {} as unknown as { tasks: [] } },
      skills: [],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 3 },
      reportedSignalsByProject: {
        p1: {
          board: { jobs: "job-1:done:1000" },
          reports: { jobs: "job-1:done:1000:ok" },
        },
      },
    });
    const chatTarget = { projectId: "p1", viewMode: "chat" as const };
    let seen = reconcileSidebarSeenState({}, initialSignals, chatTarget).nextSeen;

    // 1. Live /dispatch returns job-2 BEFORE lagged /dispatch/overview catches up
    const afterDispatchSignals = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: baseOverview,
      dagByProject: {},
      skills: [],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 3 },
      reportedSignalsByProject: {
        p1: {
          board: { jobs: "job-1:done:1000|job-2:done:2000" },
          reports: { jobs: "job-1:done:1000:ok|job-2:done:2000:ok2" },
        },
      },
    });
    seen = reconcileSidebarSeenState(seen, afterDispatchSignals, chatTarget).nextSeen;
    expect(isProjectSubviewUnread(seen, afterDispatchSignals, "p1", "board", chatTarget)).toBe(true);
    expect(isProjectSubviewUnread(seen, afterDispatchSignals, "p1", "reports", chatTarget)).toBe(true);

    // 2. User views board and reports, then returns to chat
    seen = markProjectSubviewSeen(seen, afterDispatchSignals, "p1", "board");
    seen = markProjectSubviewSeen(seen, afterDispatchSignals, "p1", "reports");
    expect(isProjectSubviewUnread(seen, afterDispatchSignals, "p1", "board", chatTarget)).toBe(false);
    expect(isProjectSubviewUnread(seen, afterDispatchSignals, "p1", "reports", chatTarget)).toBe(false);

    // 3. Lagged /dispatch/overview finally arrives with updated total/done counts
    const laggedOverview = new Map([
      [
        "p1",
        {
          ...baseOverview.get("p1")!,
          totalJobsCount: 6,
          doneJobsCount: 4,
          activeWorkersCount: 2,
          updatedAt: 2000,
        },
      ],
    ]);
    const afterLaggedOverview = buildProjectSubviewSignals({
      projects,
      overviewByProjectId: laggedOverview,
      dagByProject: {},
      skills: [],
      skillsLoaded: true,
      knowledgeCountByProject: { p1: 3 },
      reportedSignalsByProject: {
        p1: {
          board: { jobs: "job-1:done:1000|job-2:done:2000" },
          reports: { jobs: "job-1:done:1000:ok|job-2:done:2000:ok2" },
        },
      },
    });
    // Even before reconcile runs, neither board nor reports resurrects unread
    expect(isProjectSubviewUnread(seen, afterLaggedOverview, "p1", "board", chatTarget)).toBe(false);
    expect(isProjectSubviewUnread(seen, afterLaggedOverview, "p1", "reports", chatTarget)).toBe(false);
    seen = reconcileSidebarSeenState(seen, afterLaggedOverview, chatTarget).nextSeen;
    expect(isProjectSubviewUnread(seen, afterLaggedOverview, "p1", "board", chatTarget)).toBe(false);
    expect(isProjectSubviewUnread(seen, afterLaggedOverview, "p1", "reports", chatTarget)).toBe(false);
  });
});

describe("Left sidebar project sub-navigation unread indicators (UI integration)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-alpha");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    MockWebSocket.instances = [];
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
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

  it("removes all permanent number/static badges from project sub-items and shows no false unread dots on initial load", async () => {
    installMutableMockBackend();
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    await user.click(screen.getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-board")).toBeInTheDocument();
    });

    // Wait for initial dispatch state (knowledgeCount=7, jobs=1, screenshots=1) to settle
    await waitFor(() => {
      expect(screen.getByTestId("project-view-tab-reports")).toBeInTheDocument();
    });

    const tabExpectations: Array<{ testId: string; exactLabel: string; mode: string }> = [
      { testId: "project-view-tab-board", exactLabel: "任务看板", mode: "overview" },
      { testId: "project-view-tab-reports", exactLabel: "任务报告", mode: "reports" },
      { testId: "project-view-tab-kb", exactLabel: "Wiki 文档", mode: "knowledge" },
      { testId: "project-view-tab-skills", exactLabel: "项目能力与插件", mode: "skills" },
    ];
    await user.click(within(sidebar).getByTestId("v1-section-bots-toggle"));
    expect(within(sidebar).queryByTestId("project-view-tab-preview")).toBeNull();

    for (const item of tabExpectations) {
      const btn = within(sidebar).getByTestId(item.testId);
      // Pure label only — NO permanent counts ("3/5", "1 进行", "7", "1") and NO trailing "Web" tag
      expect(btn.textContent?.trim()).toBe(item.exactLabel);
      expect(btn).toHaveAttribute("data-unread", "false");
      expect(within(btn).queryByTestId(`project-view-unread-${item.mode}`)).toBeNull();
    }
  });

  it("shows a subtle unread indicator when new activity arrives on inactive subviews and clears it immediately after viewing", async () => {
    const backend = installMutableMockBackend();
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    await waitFor(() => {
      expect(screen.getByText("欢迎回到 StarRunner 工作台。")).toBeInTheDocument();
    });
    await user.click(screen.getByTestId("project-view-tab-board"));
    // Switch to unchanged subview so board/reports/knowledge are all inactive while remaining visible in sidebar
    await user.click(within(sidebar).getByTestId("v1-section-bots-toggle"));
    await user.click(within(sidebar).getByTestId("project-view-tab-skills"));

    // Confirm initially clean (no unread dots)
    expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "false");
    expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "false");
    expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "false");
    expect(within(sidebar).queryByTestId("project-view-tab-preview")).toBeNull();

    // Simulate backend producing new content across board, reports, Wiki, and preview
    const now = 1_765_300_500_000;
    backend.overview = {
      ...backend.overview,
      projects: [
        {
          ...backend.overview.projects[0]!,
          totalJobsCount: 6,
          doneJobsCount: 4,
          activeWorkersCount: 2,
          updatedAt: now,
        },
      ],
    };
    backend.dispatchState = {
      ...backend.dispatchState,
      knowledgeCount: 8,
      jobs: [
        ...backend.dispatchState.jobs,
        makeJob({
          id: "job-2",
          taskTitle: "关卡 Boss AI 行为树",
          status: "done",
          updatedAt: now,
          finishedAt: now,
        }),
      ],
      screenshots: [
        ...(backend.dispatchState.screenshots ?? []),
        {
          name: "02-boss-fight.png",
          url: "/sandbox/projects/proj-alpha/preview/docs/screenshots/02-boss-fight.png",
        },
      ],
    };

    // Emit server WS event to trigger real frontend store refresh
    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(ws).toBeDefined();
    act(() => {
      ws!.emitServerEvent({
        type: "dispatch.updated",
        projectId: "proj-alpha",
        ts: now,
      });
    });

    // Inactive subviews with new changes light up subtle unread dots — still NO numbers!
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "true");
      expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "true");
      expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "true");
    });

    expect(within(sidebar).getByTestId("project-view-unread-overview")).toBeInTheDocument();
    expect(within(sidebar).getByTestId("project-view-unread-reports")).toBeInTheDocument();
    expect(within(sidebar).getByTestId("project-view-unread-knowledge")).toBeInTheDocument();

    // Still zero permanent numbers on every sub-item
    expect(within(sidebar).getByTestId("project-view-tab-board").textContent?.trim()).toBe("任务看板");
    expect(within(sidebar).getByTestId("project-view-tab-reports").textContent?.trim()).toBe("任务报告新");
    expect(within(sidebar).getByTestId("project-view-tab-kb").textContent?.trim()).toBe("Wiki 文档");

    // Unchanged "项目能力" stays clean
    expect(within(sidebar).getByTestId("project-view-tab-skills")).toHaveAttribute("data-unread", "false");

    // Click「概览与看板」-> board unread clears immediately, others remain unread
    await user.click(within(sidebar).getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "false");
    });
    expect(within(sidebar).queryByTestId("project-view-unread-overview")).toBeNull();
    expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "true");
    expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "true");

    // Click「任务报告」-> reports unread clears immediately
    await user.click(within(sidebar).getByTestId("project-view-tab-reports"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "false");
    });
    expect(within(sidebar).queryByTestId("project-view-unread-reports")).toBeNull();

    // Click「Wiki」-> Wiki unread clears immediately
    await user.click(within(sidebar).getByTestId("project-view-tab-kb"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "false");
    });
    expect(within(sidebar).queryByTestId("project-view-unread-knowledge")).toBeNull();

    // Switching to「沟通」mode does NOT resurrect any cleared dots
    await user.click(screen.getByTestId("v1-nav-supervisor"));
    await user.click(screen.getByTestId("project-view-tab-board"));
    expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "false");
    expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "false");
    expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "false");
  });

  it("shows unread indicator for newly added project skill and clears after visiting 项目能力", async () => {
    const backend = installMutableMockBackend();
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    await waitFor(() => {
      expect(screen.getByText("欢迎回到 StarRunner 工作台。")).toBeInTheDocument();
    });
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(within(sidebar).getByTestId("v1-section-bots-toggle"));
    expect(within(sidebar).getByTestId("project-view-tab-skills")).toHaveAttribute("data-unread", "false");

    // Add a new project-scoped skill and trigger global refresh via account menu
    backend.skills = [
      ...backend.skills,
      makeProjectSkill("skill-boss-balance", "Boss 数值平衡校验", 1_765_300_900_000),
    ];

    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("menu-refresh-all-button"));

    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-skills")).toHaveAttribute("data-unread", "true");
    });
    expect(within(sidebar).getByTestId("project-view-unread-skills")).toBeInTheDocument();
    expect(within(sidebar).getByTestId("project-view-tab-skills").textContent?.trim()).toBe("项目能力与插件");

    await user.click(within(sidebar).getByTestId("project-view-tab-skills"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-skills")).toHaveAttribute("data-unread", "false");
    });
    expect(within(sidebar).queryByTestId("project-view-unread-skills")).toBeNull();
  });

  it("detects offline updates on reload when persisted seen state predates current backend data", async () => {
    installMutableMockBackend();
    window.localStorage.setItem("gamestudio_project_view", "skills");
    const key = getSidebarSeenStorageKey("user-producer-unread");
    writeSidebarSeenState(key, {
      "proj-alpha": {
        board: { overview: "total=4|done=2|active=0" },
        reports: { overview: "done=2" },
        knowledge: { count: "count=5" },
      },
    });

    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    await user.click(screen.getByTestId("v1-nav-supervisor"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "true");
      expect(within(sidebar).getByTestId("project-view-tab-reports")).toHaveAttribute("data-unread", "true");
      expect(within(sidebar).getByTestId("project-view-tab-kb")).toHaveAttribute("data-unread", "true");
    });

    await user.click(within(sidebar).getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(within(sidebar).getByTestId("project-view-tab-board")).toHaveAttribute("data-unread", "false");
    });
  });

  it("uses --gs-* palette tokens and respects reduced motion in index.css", () => {
    const cssPath = path.resolve(__dirname, "../src/index.css");
    const css = fs.readFileSync(cssPath, "utf8");
    expect(css).toContain("--gs-nav-unread-dot:");
    expect(css).toContain("--gs-nav-unread-halo:");
    expect(css).toContain(".gs-sidebar-unread-dot");
    expect(css).toContain('.gs-sidebar-leaf[data-unread="true"]');
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});
