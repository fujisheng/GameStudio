import fs from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { StudioGlobalBoardView } from "../src/components/StudioGlobalBoardView";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { deriveTurnExecutionStatus } from "../src/lib/dispatch-turn-status";
import { buildThemeCssVariables, STUDIO_THEMES } from "../src/lib/themes";
import type {
  DispatchOverview,
  ProjectDispatchState,
  ProjectDispatchThread,
  ProjectKnowledgeListing,
  ProjectTaskReportsResponse,
  StudioGlobalBoardResponse,
  WorkerJob,
} from "../src/lib/api";
import {
  buildGlobalOutcomeFingerprint,
  buildProjectOutcomeFingerprint,
  createEmptyCompletionSeenState,
  getCompletionSeenStorageKey,
  isCompletedJobUnread,
  isProjectOutcomeUnread,
  markCompletedJobSeen,
  markProjectOutcomeSeen,
  readCompletionSeenState,
  reconcileCompletedJobsSeenState,
  reconcileCompletionSeenState,
  resolveConnectionRuntimeSignal,
  resolveProjectDispatchSignal,
  resolveWorkerJobSignal,
  writeCompletionSeenState,
  type CompletionSeenState,
  type ProjectOutcomeSignalsMap,
} from "../src/lib/status-signals";
import { StudioProvider } from "../src/lib/store";

const WEB_ROOT = path.resolve(__dirname, "..");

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

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx < 0) return "";
  const openIdx = css.indexOf("{", idx);
  if (openIdx < 0) return "";
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(openIdx + 1, i);
    }
  }
  return "";
}

function extractCssVars(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(--gs-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    out[match[1]!] = match[2]!.trim();
  }
  return out;
}

function makeUser(): User {
  return {
    id: "user-signal-1",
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

function makeProjects(): Project[] {
  const now = 1_765_400_000_000;
  return [
    {
      id: "proj-active",
      slug: "star-runner",
      name: "StarRunner",
      description: "Active project",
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
      id: "proj-bg",
      slug: "dungeon-craft",
      name: "DungeonCraft",
      description: "Background project",
      engineType: "unity",
      priority: 80,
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

function makeJob(overrides: Partial<WorkerJob> & { id: string }): WorkerJob {
  const now = 1_765_400_100_000;
  return {
    projectId: "proj-active",
    dispatchMessageId: "msg-1",
    orcaDispatchId: null,
    taskTitle: `任务 ${overrides.id}`,
    roleLabel: "程序",
    agentId: "codex",
    modelId: "gpt-5.4",
    effectiveModelLabel: "gpt-5.4",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "完成任务",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "已完成",
    previewUrl: null,
    createdAt: now - 30_000,
    updatedAt: now,
    finishedAt: now,
    deliverables: [],
    referencedDocs: [],
    ...overrides,
  };
}

function makeThread(
  projectId: string,
  status: ProjectDispatchThread["status"],
): ProjectDispatchThread {
  const now = 1_765_400_000_000;
  return {
    projectId,
    orcaRepoPath: `/repo/${projectId}`,
    dispatcherAgent: "claude",
    dispatcherModel: "claude-opus-4-6",
    status,
    activeGoal: "完成当前迭代",
    latestDigest: status === "new_outcome" ? "阶段任务已交付" : "待命",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function installSignalTestBackend(opts?: {
  bgInitialStatus?: ProjectDispatchThread["status"];
}) {
  const now = 1_765_400_000_000;
  const projects = makeProjects();
  const skills: Skill[] = [
    {
      id: "skill-ui",
      slug: "gs-ui-polish",
      scope: "project",
      projectId: "proj-active",
      name: "界面规范",
      description: "UI 规范",
      version: 1,
      contentMd: "# 界面规范",
      bundlePath: null,
      contentHash: "h1",
      requiredTools: [],
      requiredLocks: [],
      category: "art",
      preferredAgentId: null,
      checklist: [],
      expectedOutputs: [],
      sourceKind: "manual",
      sourcePath: null,
      tags: [],
      engines: ["web"],
      taskTypes: ["frontend_ui"],
      genres: [],
      license: null,
      upstream: null,
      status: "active",
      toolScripts: [],
      externalTools: [],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const reportsData: ProjectTaskReportsResponse = {
    summary: {
      totalTasks: 2,
      completedTasks: 2,
      runningTasks: 0,
      attentionTasks: 0,
      structuredReportsCount: 1,
      synthesizedReportsCount: 1,
      coveragePercent: 100,
      totalDecisionsCount: 0,
      totalTechChoicesCount: 0,
      totalProcessArtifactsCount: 0,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports: [
      {
        taskId: "job-done-old",
        projectId: "proj-active",
        title: "历史已完成任务报告",
        roleLabel: "程序",
        status: "done",
        source: "structured",
        agentId: "codex",
        modelId: "gpt-5.4",
        modelTier: "t2",
        attemptNo: 1,
        branchName: null,
        mergeCommitSha: null,
        gateReport: null,
        reportMdPath: null,
        markdownContent: "# 历史已完成任务报告",
        createdAt: now - 100_000,
        finishedAt: now - 50_000,
        updatedAt: now - 50_000,
        durationMs: 45_000,
        executiveSummary: "已完成基础逻辑",
        decisions: [],
        technicalChoices: [],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "", steps: [], changedFiles: [] },
        outcome: {
          achieved: "基础逻辑完成",
          metrics: [],
          verification: "vitest passed",
          risksOrFollowups: [],
        },
        processArtifacts: [],
        wikiDocsUpdated: [],
        completeness: { score: 5, total: 5, missingSections: [] },
      },
      {
        taskId: "job-done-old-2",
        projectId: "proj-active",
        title: "历史第二份完成报告",
        roleLabel: "QA",
        status: "done",
        source: "synthesized",
        agentId: "claude",
        modelId: "claude-sonnet-4-6",
        modelTier: "t2",
        attemptNo: 1,
        branchName: null,
        mergeCommitSha: null,
        gateReport: null,
        reportMdPath: null,
        markdownContent: "# 历史第二份完成报告",
        createdAt: now - 90_000,
        finishedAt: now - 40_000,
        updatedAt: now - 40_000,
        durationMs: 45_000,
        executiveSummary: "验证完成",
        decisions: [],
        technicalChoices: [],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "", steps: [], changedFiles: [] },
        outcome: {
          achieved: "全部通过",
          metrics: [],
          verification: "ok",
          risksOrFollowups: [],
        },
        processArtifacts: [],
        wikiDocsUpdated: [],
        completeness: { score: 3, total: 5, missingSections: [] },
      },
    ],
    unlinkedProcessArtifacts: [],
  };

  const kbListing: ProjectKnowledgeListing = {
    workspaceRoot: "/repo/star-runner",
    counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
    lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
    sourceCounts: { ledger: 0, docs: 1, superpowers: 0, root: 0 },
    kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
    items: [
      {
        path: "docs/design/gdd.md",
        name: "gdd.md",
        title: "核心玩法策划案",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "gdd",
        admissionStatus: "admitted",
        sizeBytes: 1200,
        updatedAt: now,
        excerpt: "核心玩法",
      },
    ],
  };

  const globalBoard: StudioGlobalBoardResponse = {
    generatedAt: now,
    projects: [
      {
        projectId: "proj-active",
        projectName: "StarRunner",
        slug: "star-runner",
        engineType: "web",
        status: "new_outcome",
        activeGoal: "完成主玩法",
        latestDigest: "阶段成果已合入",
        repoPath: "/repo/star-runner",
        runningCount: 0,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 2,
        doneCount: 2,
        totalCount: 2,
        reportCount: 2,
        updatedAt: now,
      },
    ],
    tasks: [
      {
        id: "job-done-old",
        projectId: "proj-active",
        projectName: "StarRunner",
        projectSlug: "star-runner",
        title: "历史已完成任务",
        roleLabel: "程序",
        taskType: "coding",
        status: "done",
        ticketStatus: "merged",
        originScope: "project",
        originGlobalMessageId: null,
        agentId: "codex",
        modelId: "gpt-5.4",
        effectiveModelLabel: "gpt-5.4",
        modelTier: "t2",
        livePhase: null,
        liveToolTitle: null,
        blockedReason: null,
        lastError: null,
        resultSummary: "完成",
        hasReport: true,
        reportSummary: "完成",
        isStale: false,
        staleReason: null,
        createdAt: now - 100_000,
        updatedAt: now - 50_000,
        finishedAt: now - 50_000,
      },
    ],
    recentReports: [],
    capacity: { used: 0, max: 4, queued: 0 },
    totals: {
      projectCount: 2,
      activeProjectCount: 0,
      runningCount: 0,
      queuedCount: 0,
      attentionCount: 0,
      doneTodayCount: 2,
      reportCount: 2,
    },
  };

  const backend = {
    overview: {
      projects: [
        {
          projectId: "proj-active",
          projectName: "StarRunner",
          slug: "star-runner",
          engineType: "web",
          status: "new_outcome",
          activeWorkersCount: 0,
          totalJobsCount: 5,
          doneJobsCount: 3,
          pendingDecisionCount: 0,
          activeGoal: "主循环完成",
          latestDigest: "首轮原型已交付",
          repoPath: "/repo/star-runner",
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: now,
        },
        {
          projectId: "proj-bg",
          projectName: "DungeonCraft",
          slug: "dungeon-craft",
          engineType: "unity",
          status: opts?.bgInitialStatus ?? "working",
          activeWorkersCount: opts?.bgInitialStatus === "working" ? 1 : 0,
          totalJobsCount: 2,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "后台任务执行中",
          latestDigest: "1 个工单正在后台推进",
          repoPath: "/repo/dungeon-craft",
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
      globalThread: {
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        pendingDecisionCount: 0,
        updatedAt: now,
      },
    } as DispatchOverview,
    dispatchByProject: {
      "proj-active": {
        thread: makeThread("proj-active", "new_outcome"),
        messages: [
          {
            id: "m-1",
            projectId: "proj-active",
            role: "dispatcher",
            kind: "text",
            contentMd: "已完成阶段交付。",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
        ],
        jobs: [makeJob({ id: "job-done-old", status: "done" })],
        skills,
        knowledgeCount: 1,
        screenshots: [],
      } as ProjectDispatchState,
      "proj-bg": {
        thread: makeThread("proj-bg", opts?.bgInitialStatus ?? "working"),
        messages: [],
        jobs: [
          makeJob({
            id: "job-bg-1",
            projectId: "proj-bg",
            taskTitle: "地牢数值计算",
            status: opts?.bgInitialStatus === "working" ? "running" : "done",
          }),
        ],
        skills: [],
        knowledgeCount: 0,
        screenshots: [],
      } as ProjectDispatchState,
    } as Record<string, ProjectDispatchState>,
  };

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const p = url.pathname;

    if (p === "/api/auth/me") {
      return jsonResponse({ user: makeUser(), producerMemberId: "member-1" });
    }
    if (p === "/api/healthz") {
      return jsonResponse({
        ok: true,
        webBuildId: null,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      });
    }
    if (p === "/api/projects") return jsonResponse({ projects });
    if (p === "/api/dispatch/overview") return jsonResponse(backend.overview);
    if (p === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.1.0",
          hosts: [{ id: "local", name: "本机自研 ACP", kind: "local" }],
          agents: [{ id: "claude", name: "Claude Code", default: true }],
          providers: [
            {
              id: "claude",
              displayName: "Claude Code",
              available: true,
              resolvedPath: "/usr/local/bin/claude",
              version: "1.0.0",
              supportsHttpMcp: true,
              supportsStdioMcp: true,
              models: [{ id: "claude-opus-4-6", name: "Opus 4.6" }],
            },
          ],
          error: null,
        },
      });
    }
    if (p === "/api/settings") {
      return jsonResponse({
        settings: {
          theme: "light",
          palette: "neutral",
          dispatcherAgent: "claude",
          dispatcherModel: "claude-opus-4-6",
          workerAgent: "codex",
          workerModel: "gpt-5.4",
        },
      });
    }
    if (p === "/api/subscription/usage") {
      return jsonResponse({
        overall: {
          level: "plenty",
          remainingRatio: 0.85,
          totalTodayRuns: 2,
          totalActiveRuns: 0,
          totalTodayTokens: 1000,
          totalTodayCostUsd: 0.1,
        },
        items: [],
        quotaCooldowns: [],
        updatedAt: now,
      });
    }
    if (p === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
    if (p === "/api/chats") return jsonResponse({ items: [] });
    if (p === "/api/runners") return jsonResponse({ runners: [] });
    if (p === "/api/locks") return jsonResponse({ locks: [], waitQueue: [] });
    if (p === "/api/runner-tokens") return jsonResponse({ tokens: [] });
    if (p === "/api/skills") return jsonResponse({ skills });
    if (p === "/api/capabilities/host-tools") {
      return jsonResponse({
        tools: [
          {
            id: "node",
            name: "Node.js",
            available: true,
            version: "22.0.0",
            resolvedPath: "/usr/local/bin/node",
            installHint: "",
          },
        ],
      });
    }
    if (p === "/api/roles") return jsonResponse({ roles: [] });
    if (p === "/api/members") return jsonResponse({ members: [] });
    if (p === "/api/users") return jsonResponse({ users: [makeUser()] });
    if (p === "/api/workflows/templates") return jsonResponse({ templates: [] });
    if (p === "/api/workflows/runs") return jsonResponse({ runs: [] });
    if (p === "/api/discussions") return jsonResponse({ discussions: [] });
    if (p === "/api/nodes") return jsonResponse({ nodes: [] });
    if (p === "/api/lan-discovery/status") {
      return jsonResponse({ enabled: true, udpPort: 3901, mdnsActive: true, pairedDevices: [] });
    }
    if (p === "/api/client/connect-info") {
      return jsonResponse({
        port: 3900,
        localUrl: "http://127.0.0.1:3900",
        lanUrls: ["http://192.168.1.10:3900"],
        recommendedMobileUrl: "http://192.168.1.10:3900",
      });
    }
    if (p === "/api/relay/config") {
      return jsonResponse({
        config: {
          enabled: true,
          relayUrl: "wss://relay.example.com",
          nodeId: "node-1",
          nodeName: "Mac",
          hasRelaySecret: true,
          allowInsecureLan: false,
          endpointUrl: "https://relay.example.com/r/node-1",
          clientAccessToken: "tok",
          updatedAt: now,
          status: {
            state: "connected",
            connectedAt: now,
            lastError: null,
            reconnectAttempts: 0,
            latencyMs: 24,
            activeHttpRequests: 0,
            activeWsConnections: 0,
          },
        },
      });
    }
    if (p === "/api/dispatch/global/board") return jsonResponse(globalBoard);

    const dispatchMatch = p.match(/^\/api\/projects\/([^/]+)\/dispatch$/);
    if (dispatchMatch) {
      const pid = dispatchMatch[1]!;
      return jsonResponse(
        backend.dispatchByProject[pid] ?? backend.dispatchByProject["proj-active"],
      );
    }
    const dagMatch = p.match(/^\/api\/projects\/([^/]+)\/dag$/);
    if (dagMatch) return jsonResponse({ tasks: [] });
    const reportsMatch = p.match(/^\/api\/projects\/([^/]+)\/task-reports$/);
    if (reportsMatch) return jsonResponse(reportsData);
    const kbMatch = p.match(/^\/api\/projects\/([^/]+)\/knowledge$/);
    if (kbMatch) return jsonResponse(kbListing);
    const kbFileMatch = p.match(/^\/api\/projects\/([^/]+)\/knowledge\/file$/);
    if (kbFileMatch) {
      return jsonResponse({
        item: kbListing.items[0],
        content: "# 核心玩法策划案\n\n内容",
      });
    }
    if (p.includes("/tickets")) return jsonResponse({ tickets: [] });
    if (p.includes("/merge-queue")) return jsonResponse({ items: [] });

    return jsonResponse({});
  });

  return backend;
}

describe("Status Signal System (Restrained Green Dots, Unread Completion Dismissal, Motion Hygiene)", () => {
  const origInnerWidth = window.innerWidth;
  const origMatchMedia = window.matchMedia;

  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-active");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    vi.stubGlobal("WebSocket", MockWebSocket);
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    }));
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    window.matchMedia = origMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. enforces restrained signal semantics: only in-progress states breathe, read done/idle/queued/stopped/ready are quiet (0 green dots)", () => {
    // Truly in-progress -> breathing green dot
    for (const status of ["running", "starting"]) {
      const sig = resolveWorkerJobSignal(status);
      expect(sig.kind).toBe("in_progress");
      expect(sig.showDot).toBe(true);
      expect(sig.breathing).toBe(true);
      expect(sig.tone).toBe("success");
      expect(sig.dotClass).toContain("gs-dot-success");
      expect(sig.dotClass).toContain("gs-dot-breathe");
      expect(sig.dotClass).not.toContain("animate-pulse");
    }

    // Done (already seen / default) -> quiet (no green dot, quiet check icon)
    const doneQuiet = resolveWorkerJobSignal("done");
    expect(doneQuiet.kind).toBe("quiet");
    expect(doneQuiet.showDot).toBe(false);
    expect(doneQuiet.breathing).toBe(false);
    expect(doneQuiet.dotClass).toBe("");
    expect(doneQuiet.quietIcon).toBe("check");
    expect(doneQuiet.label).toBe("已完成");

    // Done (unread completion) -> static green dot (NO breathing)
    const doneUnread = resolveWorkerJobSignal("done", { unreadCompletion: true });
    expect(doneUnread.kind).toBe("unread_completion");
    expect(doneUnread.showDot).toBe(true);
    expect(doneUnread.breathing).toBe(false);
    expect(doneUnread.tone).toBe("success");
    expect(doneUnread.dotClass).toContain("gs-dot-success");
    expect(doneUnread.dotClass).not.toContain("gs-dot-breathe");
    expect(doneUnread.dotClass).not.toContain("animate-pulse");

    // Attention -> static amber dot (never breathes)
    for (const status of ["needs_input", "needs_you"]) {
      const sig = resolveWorkerJobSignal(status);
      expect(sig.kind).toBe("attention");
      expect(sig.showDot).toBe(true);
      expect(sig.breathing).toBe(false);
      expect(sig.tone).toBe("warning");
      expect(sig.dotClass).toContain("gs-dot-warning");
      expect(sig.dotClass).not.toContain("gs-dot-breathe");
      expect(sig.dotClass).not.toContain("animate-pulse");
    }

    // Failed -> static danger dot
    const failedSig = resolveWorkerJobSignal("failed");
    expect(failedSig.kind).toBe("blocked_error");
    expect(failedSig.showDot).toBe(true);
    expect(failedSig.breathing).toBe(false);
    expect(failedSig.dotClass).toContain("gs-dot-danger");

    // Queued / stopped -> quiet, no dot, preserves quietIcon
    const queuedSig = resolveWorkerJobSignal("queued");
    expect(queuedSig.kind).toBe("quiet");
    expect(queuedSig.showDot).toBe(false);
    expect(queuedSig.quietIcon).toBe("clock");

    const stoppedSig = resolveWorkerJobSignal("stopped");
    expect(stoppedSig.kind).toBe("quiet");
    expect(stoppedSig.showDot).toBe(false);
    expect(stoppedSig.quietIcon).toBe("pause");

    // Project dispatch signals: planning & working breathe; read new_outcome is quiet; unread new_outcome is static green dot
    const planningProj = resolveProjectDispatchSignal({ threadStatus: "planning" });
    expect(planningProj.kind).toBe("in_progress");
    expect(planningProj.breathing).toBe(true);
    expect(planningProj.dotClass).toContain("gs-dot-success");
    expect(planningProj.dotClass).toContain("gs-dot-breathe");

    const readOutcomeProj = resolveProjectDispatchSignal({
      threadStatus: "new_outcome",
      hasUnreadCompletion: false,
    });
    expect(readOutcomeProj.kind).toBe("quiet");
    expect(readOutcomeProj.showDot).toBe(false);

    const unreadOutcomeProj = resolveProjectDispatchSignal({
      threadStatus: "new_outcome",
      hasUnreadCompletion: true,
    });
    expect(unreadOutcomeProj.kind).toBe("unread_completion");
    expect(unreadOutcomeProj.showDot).toBe(true);
    expect(unreadOutcomeProj.breathing).toBe(false);
    expect(unreadOutcomeProj.dotClass).toContain("gs-dot-success");

    // Healthy connection states are quiet (no green dots)
    const acpReady = resolveConnectionRuntimeSignal({
      kind: "acp",
      state: "ready",
      label: "ACP 已就绪",
    });
    expect(acpReady.kind).toBe("quiet");
    expect(acpReady.showDot).toBe(false);
    expect(acpReady.dotClass).toBe("");

    const relayConnected = resolveConnectionRuntimeSignal({
      kind: "relay",
      state: "connected",
      label: "已连接",
    });
    expect(relayConnected.kind).toBe("quiet");
    expect(relayConnected.showDot).toBe(false);

    const relayConnecting = resolveConnectionRuntimeSignal({
      kind: "relay",
      state: "connecting",
      label: "连接中",
    });
    expect(relayConnecting.kind).toBe("in_progress");
    expect(relayConnecting.showDot).toBe(true);
    expect(relayConnecting.breathing).toBe(true);
    expect(relayConnecting.dotClass).toContain("gs-dot-warning");
    expect(relayConnecting.dotClass).toContain("gs-dot-breathe");
  });

  it("2. handles cold-start baseline, unread completion arrival, immediate dismissal on view, offline updates, and re-run completions", () => {
    const p1Done: ProjectOutcomeSignalsMap = {
      "proj-1": buildProjectOutcomeFingerprint({
        projectId: "proj-1",
        status: "new_outcome",
        doneJobsCount: 2,
        updatedAt: 1000,
        latestDigest: "done 2",
      }),
      __global__: buildGlobalOutcomeFingerprint({
        status: "new_outcome",
        updatedAt: 1000,
        latestDigest: "global done",
      }),
    };

    // Cold start silently establishes baseline -> 0 false unread green dots
    const { nextSeen: baseline } = reconcileCompletionSeenState(
      createEmptyCompletionSeenState(),
      p1Done,
      null,
    );
    expect(isProjectOutcomeUnread(baseline, p1Done, "proj-1", null)).toBe(false);
    expect(isProjectOutcomeUnread(baseline, p1Done, "__global__", null)).toBe(false);

    // Background project moves working -> new_outcome while producer is viewing proj-active
    const p2Working: ProjectOutcomeSignalsMap = {
      ...p1Done,
      "proj-2": buildProjectOutcomeFingerprint({
        projectId: "proj-2",
        status: "working",
        doneJobsCount: 0,
        updatedAt: 2000,
        latestDigest: "working",
      }),
    };
    const { nextSeen: afterWorking } = reconcileCompletionSeenState(
      baseline,
      p2Working,
      { scope: "project", projectId: "proj-active", viewMode: "chat" },
    );
    expect(isProjectOutcomeUnread(afterWorking, p2Working, "proj-2", null)).toBe(false);

    const p2Finished: ProjectOutcomeSignalsMap = {
      ...p1Done,
      "proj-2": buildProjectOutcomeFingerprint({
        projectId: "proj-2",
        status: "new_outcome",
        doneJobsCount: 1,
        updatedAt: 3000,
        latestDigest: "finished job",
      }),
    };
    const activeOther = {
      scope: "project" as const,
      projectId: "proj-active",
      viewMode: "chat" as const,
    };
    const { nextSeen: withUnread } = reconcileCompletionSeenState(
      afterWorking,
      p2Finished,
      activeOther,
    );
    expect(isProjectOutcomeUnread(withUnread, p2Finished, "proj-2", activeOther)).toBe(true);

    // Producer views proj-2 -> immediate dismissal, persists across storage & project switches
    const afterSeen = markProjectOutcomeSeen(withUnread, p2Finished, "proj-2");
    expect(isProjectOutcomeUnread(afterSeen, p2Finished, "proj-2", activeOther)).toBe(false);

    const storageKey = getCompletionSeenStorageKey("user-signal-1");
    writeCompletionSeenState(storageKey, afterSeen);
    const reloaded: CompletionSeenState = readCompletionSeenState(storageKey);
    expect(isProjectOutcomeUnread(reloaded, p2Finished, "proj-2", activeOther)).toBe(false);

    // Offline update: persisted baseline predates current doneCount -> unread lights up
    const p2MoreDone: ProjectOutcomeSignalsMap = {
      ...p2Finished,
      "proj-2": buildProjectOutcomeFingerprint({
        projectId: "proj-2",
        status: "new_outcome",
        doneJobsCount: 2,
        updatedAt: 4000,
        latestDigest: "second batch done",
      }),
    };
    expect(isProjectOutcomeUnread(reloaded, p2MoreDone, "proj-2", activeOther)).toBe(true);

    // Per-job unread completion: cold-start quiet, new completion lights up, click dismisses, retry re-triggers
    const jobOld = { id: "j-1", status: "done", finishedAt: 1000, updatedAt: 1000 };
    const { nextSeen: jobsBaseline } = reconcileCompletedJobsSeenState(
      createEmptyCompletionSeenState(),
      "proj-2",
      [jobOld],
      null,
    );
    expect(isCompletedJobUnread(jobsBaseline, "proj-2", jobOld)).toBe(false);

    const jobNew = { id: "j-2", status: "done", finishedAt: 2000, updatedAt: 2000 };
    const { nextSeen: jobsUnread } = reconcileCompletedJobsSeenState(
      jobsBaseline,
      "proj-2",
      [jobOld, jobNew],
      null,
    );
    expect(isCompletedJobUnread(jobsUnread, "proj-2", jobNew)).toBe(true);

    const jobsDismissed = markCompletedJobSeen(jobsUnread, "proj-2", jobNew);
    expect(isCompletedJobUnread(jobsDismissed, "proj-2", jobNew)).toBe(false);

    const jobNewRerun = { id: "j-2", status: "done", finishedAt: 3500, updatedAt: 3500 };
    expect(isCompletedJobUnread(jobsDismissed, "proj-2", jobNewRerun)).toBe(true);
  });

  it("3. keeps read completed UI quiet (0 green dots) and shows static green dot on background completion until clicked", async () => {
    const backend = installSignalTestBackend({ bgInitialStatus: "working" });
    const user = userEvent.setup();
    render(<App />);

    // Wait for initial render to settle (sidebar ACP status pill has been removed)
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    const activeProjRow = await screen.findByTestId("project-switcher-item-proj-active");
    expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();
    expect(screen.queryByText("ACP 已就绪")).toBeNull();

    // Active project StarRunner (status=new_outcome, cold-start read) has idle attribute on button and NO visible dot (P1-03)
    expect(activeProjRow.getAttribute("data-status-signal")).toBe("idle");
    expect(activeProjRow.querySelector(".gs-status-dot")).toBeNull();
    expect(screen.queryByTestId("topbar-progress-pill")).toBeNull();

    // Background project DungeonCraft (status=working) shows running signal in Project Switcher
    const bgProjRow = await screen.findByTestId("project-switcher-item-proj-bg");
    expect(bgProjRow.getAttribute("data-status-signal")).toBe("running");

    // Simulate background project finishing while producer stays on StarRunner
    const nowDone = 1_765_400_900_000;
    backend.overview = {
      ...backend.overview,
      projects: backend.overview.projects.map((proj) =>
        proj.projectId === "proj-bg"
          ? {
              ...proj,
              status: "new_outcome",
              activeWorkersCount: 0,
              doneJobsCount: 2,
              latestDigest: "地牢数值计算已交付",
              updatedAt: nowDone,
            }
          : proj,
      ),
    };
    backend.dispatchByProject["proj-bg"] = {
      ...backend.dispatchByProject["proj-bg"]!,
      thread: makeThread("proj-bg", "new_outcome"),
      jobs: [
        makeJob({
          id: "job-bg-1",
          projectId: "proj-bg",
          taskTitle: "地牢数值计算",
          status: "done",
          finishedAt: nowDone,
          updatedAt: nowDone,
        }),
      ],
    };

    const ws = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    act(() => {
      ws?.emitServerEvent({
        type: "dispatch.updated",
        projectId: "proj-bg",
        ts: nowDone,
      });
    });

    // Background project row settles to idle attribute with no visible dot after finishing (P1-03)
    await waitFor(() => {
      const row = screen.getByTestId("project-switcher-item-proj-bg");
      expect(row.getAttribute("data-status-signal")).toBe("idle");
      expect(row.querySelector('[data-status-signal="in_progress"]')).toBeNull();
    });

    await user.click(screen.getByTestId("project-switcher-item-proj-bg"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await waitFor(() => {
      const row = screen.getByTestId("project-switcher-item-proj-bg");
      expect(row.querySelector('[data-status-signal="in_progress"]')).toBeNull();
    });

    await user.click(screen.getByTestId("project-switcher-item-proj-active"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await waitFor(() => {
      const row = screen.getByTestId("project-switcher-item-proj-bg");
      expect(row.querySelector('[data-status-signal="in_progress"]')).toBeNull();
    });
  });

  it("4. removes permanent green dots from Kanban, Task Reports, Wiki, Capabilities, Settings, and Global Board", async () => {
    installSignalTestBackend({ bgInitialStatus: "new_outcome" });
    const now = 1_765_400_100_000;

    // A) Kanban: done column & done cards have 0 green dots; unread done item shows static green dot and clears on click
    const onMarkJobSeen = vi.fn();
    const { container: kanbanContainer } = render(
      <ProjectTaskKanbanBoard
        projectName="StarRunner"
        jobs={[
          makeJob({ id: "j-done-read", taskTitle: "已读完成任务", status: "done" }),
          makeJob({ id: "j-done-unread", taskTitle: "未读新完成任务", status: "done" }),
          makeJob({ id: "j-run", taskTitle: "进行中任务", status: "running" }),
          makeJob({ id: "j-attn", taskTitle: "待拍板任务", status: "needs_input" }),
        ]}
        dagTasks={[]}
        threadStatus="working"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={10}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onBackToChat={vi.fn()}
        isJobCompletionUnread={(job) => job.id === "j-done-unread"}
        onMarkJobCompletionSeen={onMarkJobSeen}
      />,
    );

    const doneCol = within(kanbanContainer).getByTestId("kanban-column-completed");
    // Column header has no green dot
    expect(doneCol.querySelector("h2")!.parentElement!.querySelector(".gs-dot-success")).toBeNull();
    // Read done card has 0 green dots, unread done card has 1 static green dot
    const readDoneCard = within(doneCol).getByTestId("kanban-job-card-j-done-read");
    expect(readDoneCard.querySelector(".gs-dot-success")).toBeNull();
    const unreadDoneCard = within(doneCol).getByTestId("kanban-job-card-j-done-unread");
    const unreadDot = unreadDoneCard.querySelector(".gs-dot-success");
    expect(unreadDot).not.toBeNull();
    expect(unreadDot!.className).not.toContain("gs-dot-breathe");

    // Running card uses gs-dot-breathe, needs_input does NOT breathe
    const runCard = within(kanbanContainer).getByTestId("kanban-job-card-j-run");
    expect(runCard.querySelector(".gs-dot-breathe")).not.toBeNull();
    const attnCard = within(kanbanContainer).getByTestId("kanban-job-card-j-attn");
    expect(attnCard.querySelector(".gs-dot-breathe")).toBeNull();
    expect(attnCard.querySelector(".animate-pulse")).toBeNull();

    const user = userEvent.setup();
    await user.click(unreadDoneCard);
    expect(onMarkJobSeen).toHaveBeenCalledWith(expect.objectContaining({ id: "j-done-unread" }));
    cleanup();

    // B) Task Reports: read done report list & detail have 0 green dots
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      const { container: reportsContainer } = render(
        <StudioProvider>
          <ProjectTaskReportsView projectId="proj-active" projectName="StarRunner" />
        </StudioProvider>,
      );
      await waitFor(() => {
        expect(within(reportsContainer).getByText("历史已完成任务报告")).toBeInTheDocument();
      });
      expect(reportsContainer.querySelectorAll(".gs-dot-success").length).toBe(0);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
    cleanup();

    // C) Wiki: canonical docs & active section & toggle have 0 green dots
    const { container: kbContainer } = render(
      <StudioProvider>
        <ProjectKnowledgeBaseView projectId="proj-active" projectName="StarRunner" />
      </StudioProvider>,
    );
    await waitFor(() => {
      expect(within(kbContainer).getAllByText("核心玩法策划案").length).toBeGreaterThan(0);
    });
    expect(kbContainer.querySelectorAll(".gs-dot-success").length).toBe(0);
    cleanup();

    // D) Capabilities: active skills & available host tools have 0 green dots
    const { container: capContainer } = render(
      <StudioProvider>
        <ProjectCapabilitiesView
          projectId="proj-active"
          projectName="StarRunner"
          viewMode="project"
        />
      </StudioProvider>,
    );
    await waitFor(() => {
      expect(within(capContainer).getAllByText("界面规范").length).toBeGreaterThan(0);
    });
    expect(capContainer.querySelectorAll(".gs-dot-success").length).toBe(0);
    cleanup();

    // E) Settings: network connected / ACP providers available have 0 green dots while keeping text labels
    const { container: settingsContainer } = render(
      <StudioProvider>
        <StudioSettingsView />
      </StudioProvider>,
    );
    await waitFor(() => {
      expect(within(settingsContainer).getByTestId("studio-settings-view")).toBeInTheDocument();
    });
    await user.click(within(settingsContainer).getByTestId("settings-nav-network"));
    await waitFor(() => {
      expect(within(settingsContainer).getByTestId("relay-status-badge")).toHaveTextContent("已连接");
    });
    expect(settingsContainer.querySelectorAll(".gs-dot-success").length).toBe(0);
    cleanup();

    // F) Global Board: settled done project/task have 0 green dots
    const { container: globalContainer } = render(
      <StudioProvider>
        <StudioGlobalBoardView />
      </StudioProvider>,
    );
    await waitFor(() => {
      expect(within(globalContainer).getByText("StarRunner")).toBeInTheDocument();
    });
    expect(globalContainer.querySelectorAll(".gs-dot-success").length).toBe(0);
    cleanup();

    // G) TurnExecutionStatusCard worker chips: only running breathes green; queued & needs_input never breathe green
    const workingCardStatus = deriveTurnExecutionStatus({
      thread: makeThread("proj-active", "working"),
      messages: [],
      jobs: [makeJob({ id: "job-chip-run", status: "running" })],
      nowMs: now,
      activeAgent: "claude",
      effectiveModelLabel: "claude-opus-4-6",
    })!;
    const { container: chipContainer } = render(
      <TurnExecutionStatusCard
        status={workingCardStatus}
        activeAgent="claude"
        effectiveModelLabel="claude-opus-4-6"
        activeWorkers={[
          { id: "chip-run", roleLabel: "程序", taskTitle: "运行中任务", status: "running" },
          { id: "chip-queue", roleLabel: "美术", taskTitle: "排队中任务", status: "queued" },
          { id: "chip-attn", roleLabel: "策划", taskTitle: "待确认任务", status: "needs_input" },
        ]}
        onOpenWorker={vi.fn()}
      />,
    );
    const runChip = within(chipContainer).getByTestId("turn-status-worker-chip-chip-run");
    expect(runChip.querySelector(".gs-dot-success.gs-dot-breathe")).not.toBeNull();
    const queuedChip = within(chipContainer).getByTestId("turn-status-worker-chip-chip-queue");
    expect(queuedChip.querySelector(".gs-dot-success")).toBeNull();
    expect(queuedChip.querySelector(".gs-dot-breathe")).toBeNull();
    const attnChip = within(chipContainer).getByTestId("turn-status-worker-chip-chip-attn");
    expect(attnChip.querySelector(".gs-dot-success")).toBeNull();
    expect(attnChip.querySelector(".gs-dot-breathe")).toBeNull();
    expect(attnChip.querySelector(".gs-dot-warning")).not.toBeNull();
  });

  it("5. preserves 6-palette Light/Dark WCAG contrast for status tokens and respects prefers-reduced-motion", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

    // 1. CSS defines .gs-dot-breathe and clamps it + animate-pulse under prefers-reduced-motion & data-reduced-motion="true"
    expect(indexCss).toContain("@keyframes gsDotBreathe");
    expect(indexCss).toContain(".gs-dot-breathe");
    expect(indexCss).toContain("--gs-nav-unread-dot: var(--gs-success)");

    // P1-R2-02 guard: every opacity inside @keyframes gsDotBreathe must stay >= 0.85 (>= 0.90)
    // so light-mode amber dots never dip below WCAG 3.0:1 non-text contrast at animation trough.
    const breatheStart = indexCss.indexOf("@keyframes gsDotBreathe");
    const breatheBlock = indexCss.slice(breatheStart, indexCss.indexOf(".gs-dot-breathe", breatheStart));
    const opacities = Array.from(breatheBlock.matchAll(/opacity\s*:\s*([0-9.]+)/g)).map((m) =>
      Number.parseFloat(m[1]),
    );
    expect(opacities.length).toBeGreaterThanOrEqual(2);
    for (const op of opacities) {
      expect(op).toBeGreaterThanOrEqual(0.85);
      expect(op).toBeGreaterThanOrEqual(0.9);
    }

    const mediaReducedIdx = indexCss.indexOf("@media (prefers-reduced-motion: reduce)");
    const mediaReducedBlock = indexCss.slice(mediaReducedIdx, mediaReducedIdx + 700);
    expect(mediaReducedBlock).toContain(".gs-dot-breathe");
    expect(mediaReducedBlock).toContain(".animate-pulse");

    const attrReducedIdx = indexCss.indexOf('html[data-reduced-motion="true"]');
    const attrReducedBlock = indexCss.slice(attrReducedIdx, attrReducedIdx + 700);
    expect(attrReducedBlock).toContain(".gs-dot-breathe");
    expect(attrReducedBlock).toContain(".animate-pulse");

    // 2. Contrast check across all 32 themes for --gs-success / --gs-warning / --gs-danger
    const baseLight = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="light"]'));
    const baseDark = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="dark"]'));

    for (const preset of STUDIO_THEMES) {
      const base = preset.mode === "light" ? baseLight : baseDark;
      const merged = { ...base, ...buildThemeCssVariables(preset) };

      for (const semanticVar of ["--gs-success", "--gs-warning", "--gs-danger"]) {
        for (const bgVar of ["--gs-bg", "--gs-sidebar", "--gs-surface"]) {
          const ratio = contrastRatio(merged[semanticVar]!, merged[bgVar]!);
          expect(
            ratio,
            `${preset.id} ${semanticVar} vs ${bgVar} contrast`,
          ).toBeGreaterThanOrEqual(4.0);
        }
      }
    }
  });
});
