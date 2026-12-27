import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchMessage,
  ExecutionTraceNode,
  ExecutionTraceStep,
  ProjectDispatchState,
  ProjectDispatchThread,
  ProjectExecutionTrace,
  WorkerJob,
} from "../src/lib/api";
import {
  executionDrawerReducer,
  INITIAL_EXECUTION_DRAWER_STATE,
  type ExecutionDrawerTab,
} from "../src/lib/execution-drawer-state";
import {
  resolvePreferredJobId,
  sortJobsNewestFirst,
  sortTraceBatchesNewestFirst,
  sortTraceStepsNewestFirst,
  sortTraceWorkerNodesNewestFirst,
} from "../src/lib/inspector-ordering";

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
    {
      id: "proj-beta",
      slug: "godot-quest",
      name: "GodotQuest",
      description: "Native Godot RPG",
      engineType: "godot",
      priority: 70,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now - 5000,
      updatedAt: now - 5000,
    },
  ];
}

function makeUser(): User {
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
    createdAt: 1_765_300_000_000,
  };
}

function makeSkills(): Skill[] {
  const now = 1_765_300_000_000;
  return [
    {
      id: "skill-studio-1",
      slug: "studio-ui-polish",
      name: "工作室 UI 精修规范",
      description: "统一三栏布局与双主题对比度审查标准",
      category: "art",
      scope: "studio",
      projectId: null,
      sourceKind: "builtin",
      sourcePath: null,
      bundlePath: null,
      contentHash: "hash-studio-1",
      preferredAgentId: "antigravity",
      requiredLocks: [],
      requiredTools: ["playwright"],
      checklist: ["检查 Light/Dark 双主题对比度", "验证 1360x860 无溢出"],
      expectedOutputs: ["UI 验收截图"],
      contentMd: "# 工作室 UI 精修规范\n\n严格复用 `--gs-*` 变量。",
      version: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "skill-proj-alpha",
      slug: "star-runner-combat",
      name: "StarRunner 战斗数值平衡",
      description: "仅用于 StarRunner 的弹幕与波次数值校验",
      category: "design",
      scope: "project",
      projectId: "proj-alpha",
      sourceKind: "local_sync",
      sourcePath: ".agents/skills/star-runner-combat/SKILL.md",
      bundlePath: null,
      contentHash: "hash-alpha-1",
      preferredAgentId: "claude",
      requiredLocks: ["balance-sheet"],
      requiredTools: ["node"],
      checklist: ["校验首分钟击杀节奏"],
      expectedOutputs: ["docs/design/combat-curve.md"],
      contentMd: "# StarRunner 战斗数值平衡\n\n- 保持 60 FPS 弹幕密度。",
      version: 1,
      createdAt: now + 1000,
      updatedAt: now + 1000,
    },
    {
      id: "skill-proj-beta",
      slug: "godot-gdscript-lint",
      name: "Godot GDScript 检查",
      description: "仅用于 GodotQuest 的场景树与脚本规范",
      category: "engineering",
      scope: "project",
      projectId: "proj-beta",
      sourceKind: "manual",
      sourcePath: null,
      bundlePath: null,
      contentHash: "hash-beta-1",
      preferredAgentId: "codex",
      requiredLocks: ["godot-editor"],
      requiredTools: ["godot"],
      checklist: ["检查 Signal 绑定"],
      expectedOutputs: ["lint-report.md"],
      contentMd: "# Godot GDScript 检查\n\n保持静态类型注解。",
      version: 1,
      createdAt: now + 2000,
      updatedAt: now + 2000,
    },
  ];
}

function makeJobsAscending(projectId: string): WorkerJob[] {
  const t0 = 1_765_300_000_000;
  return [
    {
      id: "job-oldest",
      projectId,
      dispatchMessageId: "cap-1",
      orcaDispatchId: null,
      roleLabel: "策划",
      taskTitle: "第一轮玩法大纲（最旧）",
      agentId: "claude",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "Claude Sonnet 4",
      modelTier: "t2",
      worktreeMode: "serial_shared",
      skillIds: [],
      specMd: "# Spec 1\n最旧任务书",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "最旧执行结论：完成玩法大纲初稿。",
      previewUrl: null,
      deliverables: [],
      createdAt: t0,
      startedAt: t0 + 1_000,
      finishedAt: t0 + 5_000,
      updatedAt: t0 + 5_000,
    },
    {
      id: "job-middle",
      projectId,
      dispatchMessageId: "cap-1",
      orcaDispatchId: null,
      roleLabel: "程序",
      taskTitle: "第二轮核心引擎实现（居中）",
      agentId: "codex",
      modelId: "gpt-5",
      effectiveModelLabel: "GPT-5",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "# Spec 2\n核心引擎任务书",
      dependsOnJobIds: ["job-oldest"],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "居中执行结论：完成移动与射击核心循环。",
      previewUrl: null,
      deliverables: [],
      createdAt: t0 + 10_000,
      startedAt: t0 + 11_000,
      finishedAt: t0 + 20_000,
      updatedAt: t0 + 20_000,
    },
    {
      id: "job-newest",
      projectId,
      dispatchMessageId: "cap-2",
      orcaDispatchId: null,
      roleLabel: "QA",
      taskTitle: "最新一轮成品视觉验收（最新）",
      agentId: "antigravity",
      modelId: "gemini-pro",
      effectiveModelLabel: "Gemini Pro",
      modelTier: "t3",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "# Spec 3\n最新验收任务书",
      dependsOnJobIds: ["job-middle"],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "最新执行结论：60fps 实机渲染稳定，0 报错通过验收。",
      previewUrl: `/api/projects/${projectId}/preview/index.html`,
      deliverables: [
        {
          path: "docs/qa/latest-report.md",
          name: "latest-report.md",
          title: "最新验收报告",
          category: "qa",
          kind: "markdown",
        },
      ],
      gateReport: {
        status: "passed",
        ranAt: t0 + 45_000,
        checks: [
          {
            name: "typecheck",
            ok: true,
            severity: "hard",
            detail: "0 errors",
          },
        ],
      },
      createdAt: t0 + 30_000,
      startedAt: t0 + 31_000,
      finishedAt: t0 + 45_000,
      updatedAt: t0 + 45_000,
    },
  ];
}

function makeTraceAscending(projectId: string): ProjectExecutionTrace {
  const t0 = 1_765_300_000_000;
  const batches: ProjectExecutionTrace["batches"] = [
    {
      id: "cap-1",
      title: "第一轮批次（较早）",
      createdAt: t0,
      totalJobs: 2,
      doneJobs: 2,
      activeJobs: 0,
      failedJobs: 0,
      dispatcherAgent: "opencode2",
      dispatcherModelLabel: "gpt-4.1",
    },
    {
      id: "cap-2",
      title: "第二轮验收批次（最新）",
      createdAt: t0 + 30_000,
      totalJobs: 1,
      doneJobs: 1,
      activeJobs: 0,
      failedJobs: 0,
      dispatcherAgent: "opencode2",
      dispatcherModelLabel: "gpt-4.1",
    },
  ];

  const nodes: ExecutionTraceNode[] = [
    {
      id: "user",
      kind: "user",
      label: "制作人",
      roleLabel: "制作人",
      taskTitle: null,
      jobId: null,
      agentId: "human",
      modelId: null,
      effectiveModelLabel: "人工指令",
      modelSource: "explicit",
      modelTier: null,
      worktreeMode: null,
      status: "active",
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      attemptNo: null,
      deliverablesCount: 0,
      costUsd: 0,
      dependsOnJobIds: [],
    },
    {
      id: "coordinator",
      kind: "coordinator",
      label: "主代理 · 总控",
      roleLabel: "总控",
      taskTitle: null,
      jobId: null,
      agentId: "opencode2",
      modelId: "gpt-4.1",
      effectiveModelLabel: "gpt-4.1",
      modelSource: "studio_setting",
      modelTier: null,
      worktreeMode: null,
      status: "idle",
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      attemptNo: null,
      deliverablesCount: 0,
      costUsd: 0,
      dependsOnJobIds: [],
    },
    {
      id: "worker:job-oldest",
      kind: "worker",
      jobId: "job-oldest",
      label: "策划 · 第一轮玩法大纲",
      roleLabel: "策划",
      taskTitle: "第一轮玩法大纲（最旧）",
      agentId: "claude",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "Claude Sonnet 4",
      modelSource: "tier_config",
      modelTier: "t2",
      worktreeMode: "serial_shared",
      status: "done",
      startedAt: t0 + 1_000,
      finishedAt: t0 + 5_000,
      durationMs: 4_000,
      attemptNo: 1,
      deliverablesCount: 0,
      costUsd: 0,
      dependsOnJobIds: [],
    },
    {
      id: "worker:job-newest",
      kind: "worker",
      jobId: "job-newest",
      label: "QA · 最新一轮成品视觉验收",
      roleLabel: "QA",
      taskTitle: "最新一轮成品视觉验收（最新）",
      agentId: "antigravity",
      modelId: "gemini-pro",
      effectiveModelLabel: "Gemini Pro",
      modelSource: "tier_config",
      modelTier: "t3",
      worktreeMode: "isolated_worktree",
      status: "done",
      startedAt: t0 + 31_000,
      finishedAt: t0 + 45_000,
      durationMs: 14_000,
      attemptNo: 1,
      deliverablesCount: 1,
      costUsd: 0.02,
      dependsOnJobIds: ["job-oldest"],
    },
  ];

  const steps: ExecutionTraceStep[] = [
    {
      id: "step-1",
      seq: 1,
      timestamp: t0 + 500,
      kind: "user_request",
      jobId: null,
      capsuleMessageId: "cap-2",
      fromNodeId: "user",
      toNodeId: "coordinator",
      actorRole: "制作人",
      agentId: null,
      modelId: null,
      effectiveModelLabel: null,
      modelTier: null,
      title: "步骤一：发起需求（最早）",
      detailMd: "需求详情",
      status: "done",
      source: "persisted",
    },
    {
      id: "step-2",
      seq: 2,
      timestamp: t0 + 15_000,
      kind: "worker_started",
      jobId: "job-oldest",
      capsuleMessageId: "cap-2",
      fromNodeId: "coordinator",
      toNodeId: "worker:job-oldest",
      actorRole: "策划",
      agentId: "claude",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "Claude Sonnet 4",
      modelTier: "t2",
      title: "步骤二：启动策划子代理（中间）",
      detailMd: "开始设计玩法",
      status: "done",
      source: "persisted",
    },
    {
      id: "step-3",
      seq: 3,
      timestamp: t0 + 45_000,
      kind: "outcome_synthesized",
      jobId: "job-newest",
      capsuleMessageId: "cap-2",
      fromNodeId: "worker:job-newest",
      toNodeId: "coordinator",
      actorRole: "QA",
      agentId: "antigravity",
      modelId: "gemini-pro",
      effectiveModelLabel: "Gemini Pro",
      modelTier: "t3",
      title: "步骤三：汇总最终验收成果（最新）",
      detailMd: "验收通过",
      status: "done",
      source: "persisted",
    },
  ];

  return {
    projectId,
    selectedBatchId: "cap-2",
    batches,
    coordinator: {
      agentId: "opencode2",
      modelId: "gpt-4.1",
      effectiveModelLabel: "gpt-4.1",
      modelSource: "studio_setting",
      status: "idle",
    },
    nodes,
    edges: [
      {
        id: "edge-1",
        fromNodeId: "coordinator",
        toNodeId: "worker:job-newest",
        kind: "dispatch",
        label: "派发验收",
        count: 1,
        status: "done",
        latestSummary: "已派发最新验收任务",
        latestTimestamp: t0 + 31_000,
      },
    ],
    steps,
  };
}

function makeMessages(projectId: string): DispatchMessage[] {
  const t0 = 1_765_300_000_000;
  return [
    {
      id: "m-user-1",
      projectId,
      role: "user",
      kind: "text",
      contentMd: "请完成最新一轮视觉打磨并验收",
      payload: {},
      status: "sent",
      decisionChoice: null,
      createdAt: t0,
      resolvedAt: null,
    },
    {
      id: "cap-2",
      projectId,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "第二轮验收批次执行完成",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: [
          {
            id: "job-newest",
            taskTitle: "最新一轮成品视觉验收（最新）",
            roleLabel: "QA",
            status: "done",
            agentId: "antigravity",
            effectiveModelLabel: "Gemini Pro",
          },
        ],
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 30_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-latest",
      projectId,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "本轮验收已全部完成，可直达报告、协作轨迹或试玩预览。",
      payload: {
        capsuleMessageId: "cap-2",
        previewUrl: `/api/projects/${projectId}/preview/index.html`,
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 46_000,
      resolvedAt: null,
    },
  ];
}

function installMockBackend() {
  const projects = makeProjects();
  const user = makeUser();
  const skills = makeSkills();
  const jobsByProject: Record<string, WorkerJob[]> = {
    "proj-alpha": makeJobsAscending("proj-alpha"),
    "proj-beta": [],
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    if (url.pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (url.pathname === "/api/projects") {
      return jsonResponse({ projects });
    }
    if (url.pathname === "/api/skills") {
      return jsonResponse({ skills });
    }
    if (url.pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: projects.map((p) => ({
          projectId: p.id,
          projectName: p.name,
          slug: p.slug,
          engineType: p.engineType,
          status: "idle",
          activeWorkersCount: 0,
          totalJobsCount: jobsByProject[p.id]?.length ?? 0,
          doneJobsCount: jobsByProject[p.id]?.length ?? 0,
          pendingDecisionCount: 0,
          activeGoal: "视觉重设计与信息架构升级",
          latestDigest: "",
          repoPath: `/Volumes/FData/${p.slug}`,
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: p.updatedAt,
        })),
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    const dispatchMatch = /^\/api\/projects\/([^/]+)\/dispatch$/.exec(url.pathname);
    if (dispatchMatch) {
      const pid = dispatchMatch[1]!;
      const jobs = jobsByProject[pid] ?? [];
      const projSkills = skills.filter(
        (s) => s.scope === "studio" || s.projectId === pid,
      );
      const thread: ProjectDispatchThread = {
        projectId: pid,
        orcaEnvironment: "local",
        orcaRepoId: null,
        orcaRepoPath: `/Volumes/FData/${pid}`,
        orcaRunId: null,
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode2",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "idle",
        activeGoal: "视觉重设计",
        latestDigest: "",
        lastError: null,
        createdAt: 1_765_300_000_000,
        updatedAt: 1_765_300_046_000,
      };
      const state: ProjectDispatchState = {
        thread,
        messages: pid === "proj-alpha" ? makeMessages(pid) : [],
        jobs,
        skills: projSkills,
        screenshots:
          pid === "proj-alpha"
            ? [
                {
                  name: "01-title-screen.png",
                  url: `/api/projects/${pid}/preview/screenshots/01-title-screen.png`,
                },
                {
                  name: "02-combat-hud.png",
                  url: `/api/projects/${pid}/preview/screenshots/02-combat-hud.png`,
                },
              ]
            : [],
      };
      return jsonResponse(state);
    }
    const traceMatch = /^\/api\/projects\/([^/]+)\/dispatch\/trace$/.exec(url.pathname);
    if (traceMatch) {
      return jsonResponse(makeTraceAscending(traceMatch[1]!));
    }
    if (url.pathname.includes("/knowledge/file")) {
      return jsonResponse({
        item: {
          path: "docs/qa/latest-report.md",
          name: "latest-report.md",
          kind: "markdown",
        },
        content: "# 最新验收报告\n\n全部指标达标。",
      });
    }
    if (url.pathname.endsWith("/logs")) {
      return jsonResponse({ messages: [] });
    }
    if (url.pathname.endsWith("/scheduling/tickets")) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    if (url.pathname.endsWith("/knowledge")) {
      return jsonResponse({ items: [], ledgers: [] });
    }
    if (url.pathname.endsWith("/dag")) {
      return jsonResponse({ tasks: [], dependencies: [] });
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
    return jsonResponse({
      blockers: [],
      gates: [],
      chats: [],
      runners: [],
      locks: [],
      waitQueue: [],
      tokens: [],
      skills,
      roles: [],
      members: [],
      templates: [],
      archetypes: [],
      runs: [],
      discussions: [],
      providers: [],
    });
  });
}

describe("1. Pure newest-first ordering utilities (inspector-ordering)", () => {
  it("sorts jobs strictly newest to oldest without mutating input", () => {
    const asc = makeJobsAscending("proj-alpha");
    const copyBefore = asc.map((j) => j.id);
    const sorted = sortJobsNewestFirst(asc);

    expect(sorted.map((j) => j.id)).toEqual([
      "job-newest",
      "job-middle",
      "job-oldest",
    ]);
    // Input array untouched
    expect(asc.map((j) => j.id)).toEqual(copyBefore);
  });

  it("resolves preferred job id by explicit id > newest job in capsule > newest job overall", () => {
    const asc = makeJobsAscending("proj-alpha");

    expect(resolvePreferredJobId(asc, "job-middle", "cap-2")).toBe("job-middle");
    expect(resolvePreferredJobId(asc, null, "cap-1")).toBe("job-middle");
    expect(resolvePreferredJobId(asc, null, "cap-2")).toBe("job-newest");
    expect(resolvePreferredJobId(asc, null, null)).toBe("job-newest");
    expect(resolvePreferredJobId(asc, "non-existent", null)).toBe("job-newest");
    expect(resolvePreferredJobId([], null, null)).toBeNull();
  });

  it("sorts trace steps, worker nodes, and batches strictly newest to oldest", () => {
    const trace = makeTraceAscending("proj-alpha");
    const sortedSteps = sortTraceStepsNewestFirst(trace.steps);
    expect(sortedSteps.map((s) => s.seq)).toEqual([3, 2, 1]);

    const workerNodes = trace.nodes.filter((n) => n.kind === "worker");
    const sortedWorkers = sortTraceWorkerNodesNewestFirst(workerNodes);
    expect(sortedWorkers.map((n) => n.jobId)).toEqual([
      "job-newest",
      "job-oldest",
    ]);

    const sortedBatches = sortTraceBatchesNewestFirst(trace.batches);
    expect(sortedBatches.map((b) => b.id)).toEqual(["cap-2", "cap-1"]);
  });
});

describe("2. Right Inspector IA & Chronological Order (DOM integration)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-alpha");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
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

  it("migrates Capabilities and Preview out of right inspector into left project tree as peer nodes alongside Board and Wiki", async () => {
    installMockBackend();
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("project-view-tab-board"));
    await screen.findByTestId("project-task-kanban-board");
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = within(sidebar).getByTestId("primary-icon-rail");
    const peerButtons = [
      within(rail).getByTestId("rail-nav-comm"),
      within(rail).getByTestId("project-view-tab-board"),
      within(rail).getByTestId("rail-nav-docs"),
      within(rail).getByTestId("project-view-tab-team"),
    ];
    for (const btn of peerButtons) {
      expect(btn).toBeInTheDocument();
    }
    expect(within(rail).getByTestId("v1-nav-preview")).toBeInTheDocument();

    // Open right inspector: adaptive browser-like tab bar replaces fixed 3-tab chrome, NO skills/preview tabs
    await user.click(await screen.findByTestId("header-tool-dock-toggle"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(within(drawer).getByTestId("right-dock-tab-bar")).toBeInTheDocument();
    expect(within(drawer).queryByTestId("drawer-tab-skills")).toBeNull();
    expect(within(drawer).queryByTestId("drawer-tab-preview")).toBeNull();

    // Clicking Team -> 项目能力与插件 opens full-canvas project capabilities view (isolating project-private skills from global studio skills)
    await user.click(within(rail).getByTestId("project-view-tab-team"));
    const projectSkillsBtn = await within(sidebar).findByTestId("project-view-tab-skills");
    // Project skills sub-item uses clean label without permanent numeric count badge (unread indicator only on new changes)
    expect(projectSkillsBtn).toHaveTextContent("项目能力库");
    expect(projectSkillsBtn.textContent).not.toMatch(/\(\d+\)/);
    await user.click(projectSkillsBtn);
    await screen.findByTestId("project-capabilities-view");
    expect(
      await within(sidebar).findByTestId("col2-cap-item-star-runner-combat"),
    ).toBeInTheDocument();
    // Studio-global skill is separated out of project default view and lives in Global「通用能力库」
    expect(within(sidebar).queryByTestId("col2-cap-item-studio-ui-polish")).toBeNull();
    // Other project's private skill must not bleed in
    expect(within(sidebar).queryByTestId("col2-cap-item-godot-gdscript-lint")).toBeNull();

    // Clicking top-left All Projects scope switcher + Team opens Col 2 团队与治理 containing「角色模板库」
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(screen.getByTestId("project-view-tab-team"));
    const globalCapBtn = await screen.findByTestId("col2-studio-tool-member_templates");
    expect(globalCapBtn).toBeInTheDocument();
    await user.click(globalCapBtn);
    const globalCapView =
      (await screen.findByTestId("member-templates-view").catch(() => null)) ??
      (await screen.findByTestId("project-capabilities-view"));
    expect(globalCapView).toBeInTheDocument();

    // Clicking preview while in All Projects shows project picker; entering a project opens its center preview (Strict 3-col)
    await user.click(screen.getByTestId("v1-nav-preview"));
    expect(await screen.findByTestId("all-projects-preview-view")).toBeInTheDocument();
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-alpha"));
    await user.click(screen.getByTestId("v1-nav-preview"));
    const previewView = await screen.findByTestId("project-preview-view");
    expect(within(previewView).queryByTestId("project-preview-iframe")).toBeNull();
    await user.click(within(previewView).getByTestId("preview-start-btn"));
    const iframe = await within(previewView).findByTestId("project-preview-iframe");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    const shots = within(previewView).getByTestId("preview-qa-screenshots");
    expect(within(shots).getByText("02-combat-hud.png")).toBeInTheDocument();

    // Switching to another project clears stale RightDock preview and updates center preview cleanly
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-beta"));
    await user.click(screen.getByTestId("v1-nav-preview"));
    await waitFor(() => {
      expect(screen.getByTestId("project-preview-view")).toHaveTextContent(/GODOT/i);
    });
  });

  it("focuses single task when opened from outcome card, preserves newest-to-oldest order in project overview mode, and routes preview CTA to project preview view", async () => {
    installMockBackend();
    const user = userEvent.setup();
    render(<App />);

    const outcomeCard = await screen.findByTestId("outcome-card-m-outcome-latest");

    // 1. Clicking「查看执行结果」on outcome card opens Right Inspector in Single-Task Focused Mode on job-newest
    await user.click(
      within(outcomeCard).getByTestId("outcome-open-report-m-outcome-latest"),
    );
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(within(drawer).getByTestId("drawer-focused-task-header")).toHaveTextContent(
      "最新一轮成品视觉验收（最新）",
    );
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    expect(reportView).toHaveTextContent("最新执行结论：60fps 实机渲染稳定");
    // Single-task focused mode must NOT show unrelated job pills or global progress strip
    expect(within(drawer).queryAllByTestId(/^report-job-pill-/)).toHaveLength(0);
    expect(within(drawer).queryByTestId("task-header-open-worker-job-newest")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-worker-job-newest"));
    const focusedWorker = await within(drawer).findByTestId("drawer-focused-worker-view");
    expect(within(focusedWorker).queryByTestId("project-progress-strip")).toBeNull();
    expect(within(focusedWorker).queryByTestId("drawer-worker-card-job-oldest")).toBeNull();

    // 2. R5: Header removes 简报详情 button; return to Project Overview Mode via worker overflow menu -> displays ONLY current task (cap-2) and excludes historical cap-1 tasks
    expect(screen.queryByTestId("supervisor-open-overview-dock")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("drawer-back-to-worker-list"));
    const overviewDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(overviewDrawer).toHaveAttribute("data-inspector-scope", "project");
    const workerCards = within(overviewDrawer).getAllByTestId(/^drawer-worker-card-/);
    expect(workerCards.map((el) => el.getAttribute("data-testid"))).toEqual([
      "drawer-worker-card-job-newest",
    ]);
    expect(within(overviewDrawer).queryByTestId("drawer-worker-card-job-middle")).toBeNull();
    expect(within(overviewDrawer).queryByTestId("drawer-worker-card-job-oldest")).toBeNull();

    await user.click(
      within(
        within(overviewDrawer).getByTestId("drawer-worker-card-job-newest"),
      ).getByTestId("drawer-worker-more-job-newest"),
    );
    await user.click(await screen.findByRole("menuitem", { name: "查看任务报告" }));
    const activeReportPane = await within(overviewDrawer).findByTestId(
      "right-dock-task-report-pane",
    );
    expect(within(activeReportPane).queryByTestId("report-job-pill-job-middle")).toBeNull();
    expect(within(activeReportPane).queryByTestId("report-job-pill-job-oldest")).toBeNull();
    expect(activeReportPane).toHaveTextContent("最新一轮成品视觉验收（最新）");

    // 3. Opening「协作轨迹」pane from project_overview overflow menu lists steps strictly newest -> oldest (#3 -> #2 -> #1)
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const palette = await screen.findByTestId("command-palette-dialog");
    const projBoardItem = await within(palette).findByTestId("palette-item-proj-board-proj-alpha");
    fireEvent.mouseEnter(projBoardItem);
    fireEvent.keyDown(within(palette).getByRole("textbox"), { key: "Enter", ctrlKey: true });
    const overviewForTrace = await screen.findByTestId("execution-inspector-drawer");
    await user.click(within(overviewForTrace).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByRole("menuitem", { name: "协作轨迹" }));
    const traceView = await within(overviewDrawer).findByTestId("execution-trace-view");
    const timeline = within(traceView).getByTestId("trace-steps-timeline");
    const stepItems = within(timeline).getAllByTestId(/^trace-step-item-/);
    expect(stepItems.map((el) => el.getAttribute("data-testid"))).toEqual([
      "trace-step-item-3",
      "trace-step-item-2",
      "trace-step-item-1",
    ]);

    // 4. Clicking「打开试玩预览」on outcome card opens right-dock game_preview pane (click-to-start)
    await user.click(
      within(outcomeCard).getByTestId("outcome-open-preview-m-outcome-latest"),
    );
    const previewDrawer = await screen.findByTestId("execution-inspector-drawer");
    const previewPane = await within(previewDrawer).findByTestId("right-dock-game-preview-pane");
    expect(
      await within(previewPane).findByTestId("project-preview-view"),
    ).toBeInTheDocument();
    await user.click(within(previewPane).getByTestId("preview-start-btn"));
    expect(await within(previewPane).findByTestId("project-preview-iframe")).toBeInTheDocument();
  });

  it("keeps executionDrawerReducer restricted to execution-focused tabs with single-click collapse", () => {
    const validTabs: ExecutionDrawerTab[] = ["report", "trace", "workers"];
    for (const tab of validTabs) {
      const opened = executionDrawerReducer(INITIAL_EXECUTION_DRAWER_STATE, {
        type: "open",
        tab,
        jobId: "job-newest",
      });
      expect(opened.open).toBe(true);
      expect(opened.tab).toBe(tab);
      expect(executionDrawerReducer(opened, { type: "toggle" }).open).toBe(false);
    }
  });
});

describe("3. Visual Token Hygiene across the 4 Redesigned Views", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  it("enforces --gs-* design tokens with zero hardcoded hex/discordant Tailwind status colors", () => {
    const redesignedFiles = [
      "src/components/ExecutionInspectorDrawer.tsx",
      "src/components/InspectorTaskReportBody.tsx",
      "src/components/ExecutionTraceNetworkView.tsx",
      "src/components/CapabilitiesView.tsx",
      "src/components/ProjectCapabilitiesView.tsx",
      "src/components/ProjectPreviewView.tsx",
    ];

    const forbidden = [
      /#10b981/i,
      /#f59e0b/i,
      /#f43f5e/i,
      /\bbg-violet-\d+/,
      /\btext-violet-\d+/,
      /\bbg-emerald-500\b/,
      /\bbg-amber-500\b/,
      /\bbg-rose-500\b/,
      /\btext-rose-500\b/,
    ];

    for (const rel of redesignedFiles) {
      const fullPath = path.join(WEB_ROOT, rel);
      expect(fs.existsSync(fullPath), `${rel} should exist`).toBe(true);
      const src = fs.readFileSync(fullPath, "utf8");
      for (const re of forbidden) {
        expect(src, `${rel} should not match ${re}`).not.toMatch(re);
      }
    }
  });
});
