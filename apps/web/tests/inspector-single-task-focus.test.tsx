import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  ProjectExecutionTrace,
  TaskReportRecord,
  WorkerJob,
} from "../src/lib/api";
import {
  filterTraceForFocusedJob,
  mergeTaskDeliverables,
  resolveInspectorMode,
  resolveOutcomeTargetJobId,
} from "../src/lib/inspector-focus";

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

function makeProject(): Project {
  const now = 1_765_400_000_000;
  return {
    id: "proj-focus",
    slug: "focus-demo",
    name: "FocusDemo",
    description: "Single-task focused inspector test project",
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
  };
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
    createdAt: 1_765_400_000_000,
  };
}

function makeJobs(projectId: string): WorkerJob[] {
  const t0 = 1_765_400_000_000;
  return [
    {
      id: "job-unrelated-old",
      projectId,
      dispatchMessageId: "cap-old",
      orcaDispatchId: null,
      roleLabel: "策划",
      taskTitle: "无关历史任务：经济数值初稿",
      agentId: "claude",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "Claude Sonnet 4",
      modelTier: "t2",
      worktreeMode: "serial_shared",
      skillIds: [],
      specMd: "# 历史任务书\n与当前验收卡无关。",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "无关历史任务总结。",
      previewUrl: null,
      deliverables: [],
      createdAt: t0,
      startedAt: t0 + 1000,
      finishedAt: t0 + 5000,
      updatedAt: t0 + 5000,
    },
    {
      id: "job-target-a",
      projectId,
      dispatchMessageId: "cap-shared",
      orcaDispatchId: "disp-target-a",
      roleLabel: "前端",
      taskTitle: "核心战斗 HUD 重构与动效打磨",
      agentId: "opencode2",
      modelId: "gemini-4-neon",
      effectiveModelLabel: "Gemini 4 Neon",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "# 目标任务书\n重构战斗 HUD，保持 60fps 与零报错。",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "已完成战斗 HUD 事件驱动重构，动态数字启用 tabular-nums。",
      previewUrl: `/api/projects/${projectId}/preview/index.html`,
      deliverables: [
        {
          path: "docs/art/hud-process.md",
          name: "hud-process.md",
          title: "HUD 视觉打磨过程",
          category: "art",
          kind: "markdown",
        },
      ],
      referencedDocs: [
        {
          path: "docs/art/ui-design-system.md",
          name: "ui-design-system.md",
          title: "UI 设计系统",
          category: "art",
          kind: "markdown",
        },
      ],
      gateReport: {
        status: "passed",
        ranAt: t0 + 25_000,
        checks: [
          {
            name: "typecheck",
            ok: true,
            severity: "hard",
            detail: "0 errors",
          },
          {
            name: "vitest",
            ok: true,
            severity: "hard",
            detail: "18/18 passed",
          },
        ],
      },
      costUsd: 0.042,
      createdAt: t0 + 10_000,
      startedAt: t0 + 11_000,
      finishedAt: t0 + 25_000,
      updatedAt: t0 + 25_000,
    },
    {
      id: "job-sibling-newer",
      projectId,
      dispatchMessageId: "cap-shared",
      orcaDispatchId: "disp-sibling",
      roleLabel: "音效",
      taskTitle: "同批次另一任务：打击音效合成",
      agentId: "codex",
      modelId: "gpt-5",
      effectiveModelLabel: "GPT-5",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "# 音效任务书\n合成 Web Audio 打击音效。",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "完成 6 组程序化打击音效。",
      previewUrl: null,
      deliverables: [],
      createdAt: t0 + 12_000,
      startedAt: t0 + 13_000,
      finishedAt: t0 + 30_000,
      updatedAt: t0 + 30_000,
    },
  ];
}

function makeStructuredReport(projectId: string, taskId: string): TaskReportRecord {
  const t0 = 1_765_400_000_000;
  if (taskId === "job-sibling-newer") {
    return {
      taskId,
      projectId,
      title: "同批次另一任务：打击音效合成",
      roleLabel: "音效",
      status: "done",
      source: "synthesized",
      agentId: "codex",
      modelId: "gpt-5",
      modelTier: "t2",
      attemptNo: 1,
      branchName: "gs/ticket/sibling",
      mergeCommitSha: "abc12345",
      durationMs: 17_000,
      executiveSummary: "完成 6 组 Web Audio 打击音效与静音切换。",
      decisions: [],
      technicalChoices: [],
      architecture: {
        overview: "",
        modules: [],
        dataFlow: "",
        boundaries: [],
      },
      implementation: {
        approach: "使用 Web Audio Oscillator 合成打击音。",
        steps: ["编写音频合成器", "接入静音开关"],
        changedFiles: ["src/audio/sfx.ts"],
      },
      outcome: {
        achieved: "首次交互后零报错发声。",
        metrics: [],
        verification: "Playwright 实测 0 console error",
        risksOrFollowups: [],
      },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: {
        score: 2,
        total: 5,
        missingSections: ["decisions", "technicalChoices", "architecture"],
      },
      reportMdPath: ".gamestudio/task-reports/job-sibling-newer.md",
      markdownContent: "# 打击音效合成",
      createdAt: t0 + 12_000,
      updatedAt: t0 + 30_000,
      finishedAt: t0 + 30_000,
    };
  }

  return {
    taskId,
    projectId,
    title: "核心战斗 HUD 重构与动效打磨",
    roleLabel: "前端",
    status: "done",
    source: "structured",
    agentId: "opencode2",
    modelId: "gemini-4-neon",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/hud-refactor",
    mergeCommitSha: "9f8e7d6c5b4a",
    durationMs: 14_000,
    executiveSummary: "将战斗 HUD 切换为事件驱动渲染，彻底消除 rAF 每帧 DOM 抖动。",
    decisions: [
      {
        title: "HUD 刷新策略",
        decision: "采用状态变更订阅而非 requestAnimationFrame 全量刷写",
        rationale: "降低主线程布局抖动，保证 60fps 稳定性",
        alternatives: ["rAF 节流刷写"],
        owner: "worker",
      },
    ],
    technicalChoices: [
      {
        topic: "数字等宽排版方案",
        chosen: "CSS font-variant-numeric: tabular-nums",
        alternatives: ["固定宽度 span 拆分", "Canvas 绘制数字"],
        rationale: "原生 CSS 零运行时开销且与主题令牌完全一致",
        tradeoffs: "依赖字体自身 tabular figure 支持",
      },
    ],
    architecture: {
      overview: "拆分为 HudStore 订阅层与纯展示 HudOverlay 组件。",
      modules: [
        {
          name: "HudOverlay",
          paths: ["src/ui/HudOverlay.tsx"],
          responsibility: "渲染血条、连击数与技能冷却",
        },
      ],
      dataFlow: "CombatEngine -> HudEventBus -> HudOverlay",
      boundaries: ["禁止在 HUD 组件内直接修改战斗状态"],
    },
    implementation: {
      approach: "先补齐单测，再替换为订阅式渲染。",
      steps: ["建立事件总线", "接入 tabular-nums 样式", "通过 Playwright 双主题校验"],
      changedFiles: ["src/ui/HudOverlay.tsx", "src/ui/hud-bus.ts"],
    },
    outcome: {
      achieved: "战斗帧率稳定 60fps，连击数字零水平跳动。",
      metrics: ["帧时间 -32%", "0 console errors"],
      verification: "npm test 全部通过 + Playwright 1360x860 验收通过",
      risksOrFollowups: ["后续需在低端移动设备上复测阴影合成开销"],
    },
    gateReport: {
      status: "passed",
      ranAt: t0 + 25_000,
      checks: [
        {
          name: "typecheck",
          ok: true,
          severity: "hard",
          detail: "0 errors",
        },
        {
          name: "vitest",
          ok: true,
          severity: "hard",
          detail: "18/18 passed",
        },
      ],
    },
    processArtifacts: [
      {
        path: "docs/art/hud-process.md",
        name: "hud-process.md",
        title: "HUD 视觉打磨过程",
        category: "art",
        kind: "markdown",
      },
    ],
    wikiDocsUpdated: [
      {
        path: "docs/art/ui-design-system.md",
        name: "ui-design-system.md",
        title: "UI 设计系统",
        category: "art",
        kind: "markdown",
      },
    ],
    completeness: {
      score: 5,
      total: 5,
      missingSections: [],
    },
    reportMdPath: ".gamestudio/task-reports/job-target-a.md",
    markdownContent: "# 核心战斗 HUD 重构与动效打磨",
    createdAt: t0 + 10_000,
    updatedAt: t0 + 25_000,
    finishedAt: t0 + 25_000,
  };
}

function makeTrace(projectId: string): ProjectExecutionTrace {
  const t0 = 1_765_400_000_000;
  return {
    projectId,
    selectedBatchId: "cap-shared",
    batches: [
      {
        id: "cap-old",
        title: "历史无关批次",
        createdAt: t0,
        totalJobs: 1,
        doneJobs: 1,
        activeJobs: 0,
        failedJobs: 0,
        dispatcherAgent: "opencode2",
        dispatcherModelLabel: "gpt-4.1",
      },
      {
        id: "cap-shared",
        title: "HUD 与音效并行批次",
        createdAt: t0 + 10_000,
        totalJobs: 2,
        doneJobs: 2,
        activeJobs: 0,
        failedJobs: 0,
        dispatcherAgent: "opencode2",
        dispatcherModelLabel: "gpt-4.1",
      },
    ],
    coordinator: {
      agentId: "opencode2",
      modelId: "gpt-4.1",
      effectiveModelLabel: "gpt-4.1",
      modelSource: "studio_setting",
      status: "idle",
    },
    nodes: [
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
        id: "worker:job-target-a",
        kind: "worker",
        jobId: "job-target-a",
        label: "前端 · 核心战斗 HUD 重构与动效打磨",
        roleLabel: "前端",
        taskTitle: "核心战斗 HUD 重构与动效打磨",
        agentId: "opencode2",
        modelId: "gemini-4-neon",
        effectiveModelLabel: "Gemini 4 Neon",
        modelSource: "tier_config",
        modelTier: "t2",
        worktreeMode: "isolated_worktree",
        status: "done",
        startedAt: t0 + 11_000,
        finishedAt: t0 + 25_000,
        durationMs: 14_000,
        attemptNo: 1,
        deliverablesCount: 1,
        costUsd: 0.042,
        dependsOnJobIds: [],
      },
      {
        id: "worker:job-sibling-newer",
        kind: "worker",
        jobId: "job-sibling-newer",
        label: "音效 · 同批次另一任务：打击音效合成",
        roleLabel: "音效",
        taskTitle: "同批次另一任务：打击音效合成",
        agentId: "codex",
        modelId: "gpt-5",
        effectiveModelLabel: "GPT-5",
        modelSource: "tier_config",
        modelTier: "t2",
        worktreeMode: "isolated_worktree",
        status: "done",
        startedAt: t0 + 13_000,
        finishedAt: t0 + 30_000,
        durationMs: 17_000,
        attemptNo: 1,
        deliverablesCount: 0,
        costUsd: 0.01,
        dependsOnJobIds: [],
      },
    ],
    edges: [
      {
        id: "edge-req",
        fromNodeId: "user",
        toNodeId: "coordinator",
        kind: "request",
        label: "发起需求",
        count: 1,
        status: "done",
        latestSummary: "重构 HUD 并补充打击音效",
        latestTimestamp: t0 + 10_000,
      },
      {
        id: "edge-dispatch-a",
        fromNodeId: "coordinator",
        toNodeId: "worker:job-target-a",
        kind: "dispatch",
        label: "派发前端",
        count: 1,
        status: "done",
        latestSummary: "派发 HUD 重构",
        latestTimestamp: t0 + 11_000,
      },
      {
        id: "edge-dispatch-sibling",
        fromNodeId: "coordinator",
        toNodeId: "worker:job-sibling-newer",
        kind: "dispatch",
        label: "派发音效",
        count: 1,
        status: "done",
        latestSummary: "派发打击音效",
        latestTimestamp: t0 + 13_000,
      },
    ],
    steps: [
      {
        id: "step-req",
        seq: 1,
        timestamp: t0 + 10_000,
        kind: "user_request",
        jobId: null,
        capsuleMessageId: "cap-shared",
        fromNodeId: "user",
        toNodeId: "coordinator",
        actorRole: "制作人",
        agentId: null,
        modelId: null,
        effectiveModelLabel: null,
        modelTier: null,
        title: "批次公共需求发起",
        detailMd: "需求文本",
        status: "done",
        source: "persisted",
      },
      {
        id: "step-a-start",
        seq: 2,
        timestamp: t0 + 11_000,
        kind: "worker_started",
        jobId: "job-target-a",
        capsuleMessageId: "cap-shared",
        fromNodeId: "coordinator",
        toNodeId: "worker:job-target-a",
        actorRole: "前端",
        agentId: "opencode2",
        modelId: "gemini-4-neon",
        effectiveModelLabel: "Gemini 4 Neon",
        modelTier: "t2",
        title: "启动前端子代理处理 HUD 重构",
        detailMd: "开始改造 HudOverlay",
        status: "done",
        source: "persisted",
      },
      {
        id: "step-sibling-start",
        seq: 3,
        timestamp: t0 + 13_000,
        kind: "worker_started",
        jobId: "job-sibling-newer",
        capsuleMessageId: "cap-shared",
        fromNodeId: "coordinator",
        toNodeId: "worker:job-sibling-newer",
        actorRole: "音效",
        agentId: "codex",
        modelId: "gpt-5",
        effectiveModelLabel: "GPT-5",
        modelTier: "t2",
        title: "无关兄弟任务步骤：启动音效合成",
        detailMd: "合成打击音效",
        status: "done",
        source: "persisted",
      },
      {
        id: "step-a-done",
        seq: 4,
        timestamp: t0 + 25_000,
        kind: "worker_completed",
        jobId: "job-target-a",
        capsuleMessageId: "cap-shared",
        fromNodeId: "worker:job-target-a",
        toNodeId: "coordinator",
        actorRole: "前端",
        agentId: "opencode2",
        modelId: "gemini-4-neon",
        effectiveModelLabel: "Gemini 4 Neon",
        modelTier: "t2",
        title: "完成 HUD 重构并通过门禁",
        detailMd: "0 console errors",
        status: "done",
        source: "persisted",
      },
    ],
  };
}

function makeMessages(projectId: string): DispatchMessage[] {
  const t0 = 1_765_400_000_000;
  return [
    {
      id: "cap-shared",
      projectId,
      role: "dispatcher",
      kind: "progress_capsule",
      contentMd: "并行派发 HUD 重构与音效合成",
      payload: {
        dispatcherAgent: "opencode2",
        jobs: [
          {
            id: "job-target-a",
            taskTitle: "核心战斗 HUD 重构与动效打磨",
            roleLabel: "前端",
            status: "done",
            agentId: "opencode2",
            effectiveModelLabel: "Gemini 4 Neon",
          },
          {
            id: "job-sibling-newer",
            taskTitle: "同批次另一任务：打击音效合成",
            roleLabel: "音效",
            status: "done",
            agentId: "codex",
            effectiveModelLabel: "GPT-5",
          },
        ],
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 10_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-target-a",
      projectId,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "前端 HUD 重构任务已通过门禁并合入。",
      payload: {
        ticketId: "job-target-a",
        capsuleMessageId: "cap-shared",
        previewUrl: `/api/projects/${projectId}/preview/index.html`,
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 26_000,
      resolvedAt: null,
    },
    {
      id: "m-outcome-sibling-newer",
      projectId,
      role: "dispatcher",
      kind: "outcome_card",
      contentMd: "同批次打击音效合成已完成并归档。",
      payload: {
        ticketId: "job-sibling-newer",
        capsuleMessageId: "cap-shared",
      },
      status: "sent",
      decisionChoice: null,
      createdAt: t0 + 28_000,
      resolvedAt: null,
    },
  ];
}

function installFocusMock(opts?: {
  failTaskReportApi?: boolean;
  includeCapabilityV2?: boolean;
}) {
  const project = makeProject();
  const user = makeUser();
  const jobs = makeJobs(project.id);
  const messages = makeMessages(project.id);
  const trace = makeTrace(project.id);
  const fetchedReportTaskIds: string[] = [];
  const capabilitySkills = opts?.includeCapabilityV2
    ? [
        {
          id: "cap-gs-vfx-unity-authoring",
          slug: "gs-vfx-unity-authoring",
          scope: "studio",
          projectId: null,
          name: "Unity 特效实操编排与 6 宫格盲审闭环",
          description: "工具驱动 VFX 生产",
          version: 1,
          contentMd: "# Unity VFX",
          bundlePath: null,
          contentHash: "hash-vfx",
          requiredTools: [],
          requiredLocks: [],
          category: "art",
          preferredAgentId: null,
          checklist: [],
          expectedOutputs: ["filmstrip.png"],
          sourceKind: "builtin",
          sourcePath: null,
          tags: ["builtin", "v2", "vfx"],
          engines: ["unity", "web"],
          taskTypes: ["art_audio"],
          genres: [],
          license: "MIT",
          upstream: null,
          status: "active",
          ownerRole: "art_vfx",
          engineRole: "shared",
          cliSpec: {
            namespace: "vfx",
            actions: [
              {
                id: "build-shuriken",
                label: "生成 6 宫格胶片",
                description: "输出 6 宫格胶片 PNG",
                command: "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --json",
                params: [
                  {
                    name: "preset",
                    label: "预设",
                    type: "enum",
                    required: true,
                    defaultValue: "fire_slash",
                    options: ["fire_slash", "arcane_nova"],
                  },
                ],
                outputs: [{ kind: "image", pathHint: "filmstrip.png" }],
                requiresApproval: null,
              },
            ],
          },
          cuiSpec: {
            slashCommand: "/vfx",
            aliases: ["/fx"],
            intakeCard: {
              title: "VFX 快选",
              maxQuestions: 2,
              fields: [
                {
                  name: "preset",
                  label: "预设",
                  type: "enum",
                  required: true,
                  defaultValue: "fire_slash",
                  options: ["fire_slash", "arcane_nova"],
                },
              ],
            },
            approvalCards: [],
          },
          uiSpec: {
            workshopPanel: "runner_and_doctor",
            inspectorViewer: "vfx_filmstrip",
            mcpAppEntry: null,
          },
          promptLayers: null,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        },
      ]
    : [];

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
            activeGoal: "单任务聚焦检查栏重构",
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
      const thread: ProjectDispatchThread = {
        projectId: project.id,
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
        activeGoal: "单任务聚焦检查栏重构",
        latestDigest: "",
        lastError: null,
        createdAt: 1_765_400_000_000,
        updatedAt: 1_765_400_030_000,
      };
      const state: ProjectDispatchState = {
        thread,
        messages,
        jobs,
        skills: [],
      };
      return jsonResponse(state);
    }
    const taskReportMatch = /^\/api\/projects\/([^/]+)\/task-reports\/([^/]+)$/.exec(
      url.pathname,
    );
    if (taskReportMatch) {
      const taskId = decodeURIComponent(taskReportMatch[2]!);
      fetchedReportTaskIds.push(taskId);
      if (opts?.failTaskReportApi) {
        return jsonResponse({ error: "not found" }, 404);
      }
      return jsonResponse({
        report: makeStructuredReport(project.id, taskId),
      });
    }
    if (url.pathname === `/api/projects/${project.id}/dispatch/trace`) {
      return jsonResponse(trace);
    }
    if (url.pathname.includes("/knowledge/file")) {
      return jsonResponse({
        item: {
          path: "docs/art/hud-process.md",
          name: "hud-process.md",
          kind: "markdown",
        },
        content: "# HUD 视觉打磨过程\n\n采用事件总线与等宽数字实现零抖动。",
      });
    }
    if (url.pathname.endsWith("/logs")) {
      return jsonResponse({
        messages: [
          {
            id: "log-1",
            role: "assistant",
            body: "已完成 HudOverlay 事件驱动重构并通过 18 个用例。",
          },
        ],
      });
    }
    if (url.pathname.endsWith("/scheduling/tickets")) {
      return jsonResponse({
        tickets: [
          {
            id: "job-target-a",
            projectId: project.id,
            title: "核心战斗 HUD 重构与动效打磨",
            mandate: "重构 HUD",
            roleLabel: "前端",
            status: "merged",
            workspaceMode: "isolated_worktree",
            worktreePath: "/Volumes/FData/wt/hud",
            branchName: "gs/ticket/hud-refactor",
            createdAt: 1_765_400_010_000,
            updatedAt: 1_765_400_025_000,
            endedAt: 1_765_400_025_000,
          },
        ],
        mergeQueue: [],
      });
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
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: Date.now(),
        },
      });
    }
    if (url.pathname === "/api/capabilities/gs-vfx-unity-authoring/run") {
      return jsonResponse({
        result: {
          runId: "caprun-merge-1",
          slug: "gs-vfx-unity-authoring",
          actionId: "build-shuriken",
          ok: true,
          status: "completed",
          summary: "火焰斩 6 宫格胶片已生成",
          durationMs: 120,
          viewerHint: "vfx_filmstrip",
          data: { preset: "fire_slash", overexposurePass: true },
          artifacts: [],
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
      skills: capabilitySkills,
      roles: [],
      members: [],
      templates: [],
      runs: [],
      discussions: [],
      providers: [],
    });
  });

  return { fetchedReportTaskIds };
}

describe("1. Pure single-task focus helpers (inspector-focus)", () => {
  it("resolves inspector mode from selectedJobId", () => {
    expect(resolveInspectorMode("job-target-a")).toBe("task");
    expect(resolveInspectorMode("  job-target-a  ")).toBe("task");
    expect(resolveInspectorMode(null)).toBe("project");
    expect(resolveInspectorMode("")).toBe("project");
  });

  it("prioritizes payload.ticketId / payload.jobId over newer sibling jobs in the same capsule", () => {
    const jobs = makeJobs("proj-focus");
    expect(
      resolveOutcomeTargetJobId(
        { ticketId: "job-target-a", capsuleMessageId: "cap-shared" },
        jobs,
      ),
    ).toBe("job-target-a");

    expect(
      resolveOutcomeTargetJobId(
        { jobId: "job-unrelated-old", capsuleMessageId: "cap-shared" },
        jobs,
      ),
    ).toBe("job-unrelated-old");

    // Legacy outcome card without ticketId/jobId falls back to newest job in capsule
    expect(
      resolveOutcomeTargetJobId({ capsuleMessageId: "cap-shared" }, jobs),
    ).toBe("job-sibling-newer");

    // Even if an archived ticketId is not present in active jobs list, preserve the explicit ticketId
    expect(
      resolveOutcomeTargetJobId({ ticketId: "tkt-archived-99" }, jobs),
    ).toBe("tkt-archived-99");
  });

  it("filters execution trace strictly to the focused task and excludes unrelated sibling workers and steps", () => {
    const trace = makeTrace("proj-focus");
    const filtered = filterTraceForFocusedJob(trace, "job-target-a");

    expect(filtered.nodes.map((n) => n.id)).toContain("worker:job-target-a");
    expect(filtered.nodes.map((n) => n.id)).toContain("coordinator");
    expect(filtered.nodes.map((n) => n.id)).not.toContain(
      "worker:job-sibling-newer",
    );

    expect(filtered.edges.map((e) => e.id)).toContain("edge-dispatch-a");
    expect(filtered.edges.map((e) => e.id)).not.toContain(
      "edge-dispatch-sibling",
    );

    expect(filtered.steps.map((s) => s.id)).toEqual([
      "step-a-start",
      "step-a-done",
    ]);
  });

  it("merges and deduplicates deliverables across WorkerJob and TaskReportRecord", () => {
    const job = makeJobs("proj-focus")[1]!;
    const report = makeStructuredReport("proj-focus", "job-target-a");
    const merged = mergeTaskDeliverables(job, report);

    expect(merged.textDocs.map((d) => d.path)).toEqual([
      "docs/art/hud-process.md",
    ]);
    expect(merged.wikiDocs.map((d) => d.path)).toEqual([
      "docs/art/ui-design-system.md",
    ]);
    expect(merged.imageDocs).toEqual([]);
  });
});

describe("2. Single-task focused ExecutionInspectorDrawer (DOM integration)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-focus");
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

  it("focuses strictly on the outcome card's target task across Report, Workers, and Trace tabs with zero unrelated tasks or global ops clutter", async () => {
    const { fetchedReportTaskIds } = installFocusMock();
    const user = userEvent.setup();
    render(<App />);

    // Click「查看执行结果」on job-target-a's outcome card (even though job-sibling-newer is newer in the same capsule!)
    const outcomeCard = await screen.findByTestId("outcome-card-m-outcome-target-a");
    await user.click(
      within(outcomeCard).getByTestId("outcome-open-report-m-outcome-target-a"),
    );

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(drawer.className).toContain("lg:relative");

    // 1. Pinned single-task header identifies ONLY job-target-a
    const focusedHeader = await within(drawer).findByTestId(
      "drawer-focused-task-header",
    );
    expect(focusedHeader).toHaveTextContent("核心战斗 HUD 重构与动效打磨");

    // 2. Report tab renders structured five-dimension task report from tkt-460655cc
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    await waitFor(() => {
      expect(fetchedReportTaskIds).toContain("job-target-a");
    });
    expect(
      await within(reportView).findByText(/彻底消除 rAF 每帧 DOM 抖动/),
    ).toBeInTheDocument();
    expect(within(reportView).getByTestId("drawer-report-type-badge")).toHaveTextContent("界面交互");
    expect(within(reportView).getByText("完整度 5/5")).toBeInTheDocument();
    expect(within(reportView).getByText("结构化提交")).toBeInTheDocument();

    // Structured dimensions are accessible inside drawer
    const dims = within(reportView).getByTestId(
      "drawer-structured-report-dimensions",
    );
    expect(dims).toHaveTextContent("HUD 刷新策略");
    expect(dims).toHaveTextContent("技术方案与选型");
    expect(dims).toHaveTextContent("整体架构设计");
    expect(dims).toHaveTextContent("实施方案");
    expect(within(reportView).getByText("帧时间 -32%")).toBeInTheDocument();

    // STRICTLY NO unrelated job switcher pills or unrelated task titles
    expect(within(drawer).queryAllByTestId(/^report-job-pill-/)).toHaveLength(0);
    expect(drawer).not.toHaveTextContent("无关历史任务：经济数值初稿");
    expect(drawer).not.toHaveTextContent("同批次另一任务：打击音效合成");

    // 3. Opening「执行」(worker_session) pane via ⋯ stays strictly focused on job-target-a
    expect(within(drawer).queryByTestId("task-header-open-worker-job-target-a")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-worker-job-target-a"));
    const focusedWorker = await within(drawer).findByTestId(
      "drawer-focused-worker-view",
    );
    expect(
      within(focusedWorker).getByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("核心战斗 HUD 重构与动效打磨");
    // P1-01: embedded RightDock suppresses the duplicate inner "Worker 实时输出" bar
    expect(focusedWorker).not.toHaveTextContent(
      "Worker 实时输出 (核心战斗 HUD 重构与动效打磨)",
    );
    expect(
      await within(focusedWorker).findByText(/已完成 HudOverlay 事件驱动重构/),
    ).toBeInTheDocument();
    expect(within(focusedWorker).getByTestId("drawer-steer-input")).toBeInTheDocument();

    // STRICTLY NO other worker cards and NO global project-progress-strip/memory/reflect buttons
    expect(
      within(focusedWorker).queryByTestId("drawer-worker-card-job-unrelated-old"),
    ).toBeNull();
    expect(
      within(focusedWorker).queryByTestId("drawer-worker-card-job-sibling-newer"),
    ).toBeNull();
    expect(within(focusedWorker).queryByTestId("project-progress-strip")).toBeNull();
    expect(within(focusedWorker).queryByTestId("compact-history-button")).toBeNull();
    expect(within(focusedWorker).queryByTestId("trigger-reflect-button")).toBeNull();

    // 4. Opening「协作」(trace) pane via ⋯ stays strictly focused on job-target-a
    expect(within(focusedWorker).queryByTestId("task-header-open-trace-job-target-a")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-trace-job-target-a"));
    const traceView = await within(drawer).findByTestId("execution-trace-view");
    expect(within(traceView).queryByTestId("trace-batch-select")).toBeNull();
    expect(
      within(traceView).getByTestId("trace-worker-card-job-target-a"),
    ).toBeInTheDocument();
    expect(
      within(traceView).queryByTestId("trace-worker-card-job-sibling-newer"),
    ).toBeNull();
    expect(traceView).toHaveTextContent("完成 HUD 重构并通过门禁");
    expect(traceView).not.toHaveTextContent("无关兄弟任务步骤：启动音效合成");
  });

  it("gracefully falls back to WorkerJob summary/deliverables when structured task report API is unavailable", async () => {
    installFocusMock({ failTaskReportApi: true });
    const user = userEvent.setup();
    render(<App />);

    const outcomeCard = await screen.findByTestId("outcome-card-m-outcome-target-a");
    await user.click(
      within(outcomeCard).getByTestId("outcome-open-report-m-outcome-target-a"),
    );

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    expect(reportView).toHaveTextContent("已完成战斗 HUD 事件驱动重构");
    expect(
      within(reportView).getByTestId("drawer-gate-report-card"),
    ).toBeInTheDocument();
    expect(within(drawer).queryAllByTestId(/^report-job-pill-/)).toHaveLength(0);
  });

  it("switches seamlessly between focused tasks and preserves project overview mode via topbar progress pill", async () => {
    const { fetchedReportTaskIds } = installFocusMock();
    const user = userEvent.setup();
    render(<App />);

    // Focus task A via outcome card
    await user.click(
      await screen.findByTestId("outcome-open-report-m-outcome-target-a"),
    );
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(
      await within(drawer).findByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("核心战斗 HUD 重构与动效打磨");

    expect(screen.queryByTestId("progress-capsule-cap-shared")).toBeNull();
    // Click sibling outcome card -> seamlessly refocuses onto job-sibling-newer without showing job-target-a
    await user.click(
      screen.getByTestId("outcome-open-report-m-outcome-sibling-newer"),
    );
    await waitFor(() => {
      expect(fetchedReportTaskIds).toContain("job-sibling-newer");
    });
    const activeReportPane = await within(drawer).findByTestId(
      "right-dock-task-report-pane",
    );
    expect(
      within(activeReportPane).getByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("同批次另一任务：打击音效合成");
    expect(activeReportPane).not.toHaveTextContent("核心战斗 HUD 重构与动效打磨");

    // Single click on external toggle closes drawer completely
    await user.keyboard("{Control>}.{/Control}");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // R5: Header removes 简报详情 button; open Project Overview Mode via CommandPalette Ctrl+Enter -> displays ONLY current task (NOT stuck in single-task mode)
    expect(screen.queryByTestId("supervisor-open-overview-dock")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const palette = await screen.findByTestId("command-palette-dialog");
    const projBoardItem = await within(palette).findByTestId("palette-item-proj-board-proj-focus");
    fireEvent.mouseEnter(projBoardItem);
    fireEvent.keyDown(within(palette).getByRole("textbox"), { key: "Enter", ctrlKey: true });
    const overviewDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(overviewDrawer).toHaveAttribute("data-inspector-scope", "project");
    expect(
      await within(overviewDrawer).findByTestId("dock-overview-milestone-summary"),
    ).toBeInTheDocument();
    expect(
      within(overviewDrawer).getByTestId("drawer-worker-card-job-sibling-newer"),
    ).toBeInTheDocument();
    expect(
      within(overviewDrawer).getByTestId("drawer-worker-card-job-target-a"),
    ).toBeInTheDocument();
  });

  it("isolates global capability tool preview to project overview mode and never pollutes single-task focus", async () => {
    installFocusMock({ includeCapabilityV2: true });
    const user = userEvent.setup();
    render(<App />);

    // 1. Focus a specific task via outcome card first
    await user.click(
      await screen.findByTestId("outcome-open-report-m-outcome-target-a"),
    );
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(
      within(drawer).queryByTestId("inspector-capability-preview"),
    ).toBeNull();

    // 2. Run a capability tool via CUI slash palette -> switches to project overview and shows capability preview
    await user.click(screen.getByTestId("dispatch-attach-trigger-btn"));
    await user.click(screen.getByTestId("cui-slash-trigger-btn"));
    await user.click(
      await screen.findByTestId("cui-slash-item-gs-vfx-unity-authoring"),
    );
    await user.click(await screen.findByTestId("cui-intake-run-btn"));

    await waitFor(() => {
      expect(drawer).toHaveAttribute("data-inspector-scope", "project");
    });
    expect(
      await within(drawer).findByTestId("inspector-capability-preview"),
    ).toBeInTheDocument();

    // 3. Re-opening a task outcome card immediately hides global capability preview in single-task focus
    await user.click(
      screen.getByTestId("outcome-open-report-m-outcome-target-a"),
    );
    await waitFor(() => {
      expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    });
    expect(
      within(drawer).queryByTestId("inspector-capability-preview"),
    ).toBeNull();
  });
});
