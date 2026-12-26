import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  registerBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import {
  getMobileHeaderContext,
  resolveMobileBackAction,
} from "../src/lib/mobile-navigation";
import {
  createInitialNavigationHistoryState,
  formatNavigationLocationLabel,
  getAnyBackTarget,
  getTopbarDrillBackTarget,
  goBackInHistory,
  goForwardInHistory,
  pushNavigationSnapshot,
  type NavigationSnapshot,
} from "../src/lib/navigation-history";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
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

function makeProjects(): Project[] {
  const now = 1_765_400_000_000;
  return [
    {
      id: "proj-alpha",
      slug: "star-runner",
      name: "StarRunner",
      description: "Web 动作跑酷游戏",
      engineType: "web",
      priority: 90,
      status: "active",
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "proj-beta",
      slug: "dungeon-craft",
      name: "DungeonCraft",
      description: "Unity 地牢冒险原型",
      engineType: "unity",
      priority: 75,
      status: "active",
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
    },
  ];
}

function installNavigationTestBackend() {
  const now = 1_765_400_000_000;
  const user = makeUser();
  const projects = makeProjects();

  const alphaJob = {
    id: "tkt-alpha-1",
    projectId: "proj-alpha",
    dispatchMessageId: "msg-alpha-cap",
    orcaRunId: null,
    orcaDispatchId: null,
    taskTitle: "连击音效系统",
    roleLabel: "音频工程师",
    agentId: "opencode2",
    modelId: "glm-5",
    effectiveModelLabel: "glm-5",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    dependsOnJobIds: [],
    specMd: "实现连击音效",
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "完成连击音效合成与节拍对齐。",
    previewUrl: null,
    startedAt: now - 55_000,
    createdAt: now - 60_000,
    updatedAt: now - 10_000,
    finishedAt: now - 10_000,
  };

  const betaJob = {
    id: "tkt-beta-1",
    projectId: "proj-beta",
    dispatchMessageId: "msg-beta-cap",
    orcaRunId: null,
    orcaDispatchId: null,
    taskTitle: "地牢数值平衡报告",
    roleLabel: "数值策划",
    agentId: "antigravity",
    modelId: "gemini-pro",
    effectiveModelLabel: "gemini-pro",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    dependsOnJobIds: [],
    specMd: "分析地牢掉落曲线",
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    startedAt: now - 35_000,
    createdAt: now - 40_000,
    updatedAt: now - 2_000,
    finishedAt: null,
  };

  const alphaReport = {
    taskId: "tkt-alpha-1",
    projectId: "proj-alpha",
    title: "连击音效系统",
    roleLabel: "音频工程师",
    status: "done",
    source: "structured",
    agentId: "opencode2",
    modelId: "glm-5",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/alpha-1",
    mergeCommitSha: "abc12345",
    durationMs: 45_000,
    executiveSummary: "连击音效系统已上线并通过 0dB 峰值检查。",
    decisions: [],
    technicalChoices: [],
    architecture: { overview: "WebAudio 节拍合成器", modules: [], dataFlow: "", boundaries: [] },
    implementation: { approach: "程序化合成", steps: [], changedFiles: ["src/audio/combo.ts"] },
    outcome: { achieved: "延迟 < 12ms", metrics: [], verification: "unit test passed", risksOrFollowups: [] },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [
      {
        path: "docs/tech/combo-audio.md",
        title: "连击音效技术规格",
        exists: true,
      },
    ],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: null,
    markdownContent: "# 连击音效系统\n\n已通过 0dB 检查。",
    createdAt: now - 60_000,
    updatedAt: now - 10_000,
    finishedAt: now - 10_000,
  };

  const alphaKnowledgeItems = [
    {
      path: "docs/tech/combo-audio.md",
      name: "combo-audio.md",
      title: "连击音效技术规格",
      category: "tech",
      docType: "architecture",
      status: "canonical",
      sourceGroup: "docs",
      kind: "markdown",
      sizeBytes: 240,
      updatedAt: now - 10_000,
      producedByJobId: "tkt-alpha-1",
      producedByTitle: "连击音效系统",
      summary: "WebAudio 节拍与音量归一化设计",
    },
    {
      path: "docs/design/GDD.md",
      name: "GDD.md",
      title: "核心玩法策划案",
      category: "design",
      docType: "gdd",
      status: "canonical",
      sourceGroup: "docs",
      kind: "markdown",
      sizeBytes: 320,
      updatedAt: now - 20_000,
      summary: "跑酷连击与积分机制",
    },
  ];

  const knowledgeBodies: Record<string, string> = {
    "docs/tech/combo-audio.md": "# 连击音效技术规格\n\nWebAudio 节拍与音量归一化正文内容。",
    "docs/design/GDD.md": "# 核心玩法策划案\n\n跑酷连击核心循环说明。",
  };

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects });
    }
    if (pathname === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (pathname === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (pathname === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (pathname === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (pathname === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (pathname === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (pathname === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (pathname === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (pathname === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (pathname === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (pathname === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (pathname === "/api/runtime/status") {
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
    if (pathname === "/api/runtime/providers") {
      return jsonResponse({ driverName: "acp", providers: [] });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: now,
        },
      });
    }
    if (pathname === "/api/studio/plugins") {
      return jsonResponse({ plugins: [] });
    }
    if (pathname === "/api/studio/subscription-usage") {
      return jsonResponse({ providers: [], updatedAt: now });
    }
    if (pathname === "/api/lan/status" || pathname.startsWith("/api/lan/")) {
      return jsonResponse({ enabled: false, devices: [], pendingRequests: [] });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: "proj-alpha",
            projectName: "StarRunner",
            slug: "star-runner",
            engineType: "web",
            status: "idle",
            activeWorkersCount: 0,
            runningCount: 0,
            totalJobsCount: 1,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: "",
            latestDigest: "已完成连击音效",
            repoPath: "/Volumes/FData/proj-alpha",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: now - 10_000,
          },
          {
            projectId: "proj-beta",
            projectName: "DungeonCraft",
            slug: "dungeon-craft",
            engineType: "unity",
            status: "working",
            activeWorkersCount: 1,
            runningCount: 1,
            totalJobsCount: 1,
            doneJobsCount: 0,
            pendingDecisionCount: 0,
            activeGoal: "平衡分析",
            latestDigest: "执行中",
            repoPath: "/Volumes/FData/proj-beta",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: now - 2_000,
          },
        ],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/dispatch/global/board") {
      return jsonResponse({
        generatedAt: now,
        capacity: { used: 1, max: 3, queued: 0 },
        projects: [
          {
            projectId: "proj-alpha",
            projectName: "StarRunner",
            slug: "star-runner",
            engineType: "web",
            status: "idle",
            activeGoal: "",
            latestDigest: "已完成连击音效",
            repoPath: "/Volumes/FData/proj-alpha",
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 1,
            doneCount: 1,
            totalCount: 1,
            reportCount: 1,
            updatedAt: now - 10_000,
          },
          {
            projectId: "proj-beta",
            projectName: "DungeonCraft",
            slug: "dungeon-craft",
            engineType: "unity",
            status: "working",
            activeGoal: "平衡分析",
            latestDigest: "执行中",
            repoPath: "/Volumes/FData/proj-beta",
            runningCount: 1,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: 0,
            totalCount: 1,
            reportCount: 0,
            updatedAt: now - 2_000,
          },
        ],
        tasks: [
          {
            id: "tkt-beta-1",
            projectId: "proj-beta",
            projectName: "DungeonCraft",
            projectSlug: "dungeon-craft",
            title: "地牢数值平衡报告",
            roleLabel: "数值策划",
            taskType: "design",
            status: "running",
            ticketStatus: "running",
            originScope: "project",
            originGlobalMessageId: null,
            agentId: "antigravity",
            modelId: "gemini-pro",
            effectiveModelLabel: "gemini-pro",
            modelTier: "t2",
            livePhase: "tool_running",
            liveToolTitle: "sim.mjs",
            blockedReason: null,
            lastError: null,
            resultSummary: null,
            hasReport: false,
            reportSummary: null,
            isStale: false,
            staleReason: null,
            createdAt: now - 40_000,
            updatedAt: now - 2_000,
            finishedAt: null,
          },
          {
            id: "tkt-alpha-1",
            projectId: "proj-alpha",
            projectName: "StarRunner",
            projectSlug: "star-runner",
            title: "连击音效系统",
            roleLabel: "音频工程师",
            taskType: "art_audio",
            status: "done",
            ticketStatus: "merged",
            originScope: "project",
            originGlobalMessageId: null,
            agentId: "opencode2",
            modelId: "glm-5",
            effectiveModelLabel: "glm-5",
            modelTier: "t2",
            livePhase: null,
            liveToolTitle: null,
            blockedReason: null,
            lastError: null,
            resultSummary: "完成连击音效合成与节拍对齐。",
            hasReport: true,
            reportSummary: "连击音效系统已上线。",
            isStale: false,
            staleReason: null,
            createdAt: now - 60_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
        ],
        recentReports: [],
        totals: {
          projectCount: 2,
          activeProjectCount: 1,
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 1,
          reportCount: 1,
        },
      });
    }
    if (pathname === "/api/dispatch/global") {
      return jsonResponse({
        thread: {
          id: "global",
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
        },
        messages: [],
        messagePagination: {
          totalCount: 0,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
        userMessageOutline: [],
        activeTickets: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/dispatch$/.test(pathname)) {
      const pid = decodeURIComponent(pathname.split("/")[3] ?? "");
      const jobs = pid === "proj-beta" ? [betaJob] : [alphaJob];
      return jsonResponse({
        thread: {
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
          status: pid === "proj-beta" ? "working" : "idle",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [
          {
            id: `${pid}-u-1`,
            projectId: pid,
            role: "user",
            kind: "text",
            contentMd: `${pid} 创作者指令`,
            payload: {},
            status: "resolved",
            decisionChoice: null,
            resolvedAt: null,
            createdAt: now - 30_000,
          },
          {
            id: `${pid}-a-1`,
            projectId: pid,
            role: "dispatcher",
            kind: "text",
            contentMd: `${pid} 总控回复`,
            payload: {},
            status: "resolved",
            decisionChoice: null,
            resolvedAt: null,
            createdAt: now - 20_000,
          },
        ],
        jobs,
        skills: [],
        userMessageOutline: [],
      });
    }
    if (pathname === "/api/projects/proj-alpha/work-items") {
      return jsonResponse({
        items: [
          {
            id: "tkt-alpha-1",
            projectId: "proj-alpha",
            number: 1,
            key: "SR-1",
            title: "连击音效系统",
            status: "done",
            type: "task",
            priority: "p1",
            phaseName: "M1",
            progressPct: 100,
            updatedAt: now - 10_000,
            createdAt: now - 40_000,
          },
        ],
      });
    }
    if (pathname === "/api/projects/proj-alpha/task-reports") {
      return jsonResponse({
        summary: {
          totalTasks: 1,
          completedTasks: 1,
          runningTasks: 0,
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
        reports: [alphaReport],
        unlinkedProcessArtifacts: [],
      });
    }
    if (pathname === "/api/projects/proj-beta/task-reports") {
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
        },
        reports: [],
        unlinkedProcessArtifacts: [],
      });
    }
    if (pathname === "/api/projects/proj-alpha/task-reports/tkt-alpha-1/diff-files") {
      return jsonResponse({
        taskId: "tkt-alpha-1",
        files: [
          {
            path: "src/audio/combo.ts",
            status: "M",
            additions: 12,
            deletions: 3,
            existsInRepo: true,
          },
        ],
      });
    }
    if (pathname === "/api/projects/proj-alpha/task-reports/tkt-alpha-1/file-diff") {
      return jsonResponse({
        taskId: "tkt-alpha-1",
        filePath: "src/audio/combo.ts",
        status: "M",
        additions: 12,
        deletions: 3,
        patch: "@@ -1,2 +1,4 @@\n+export const combo = 1;\n",
      });
    }
    if (/^\/api\/projects\/[^/]+\/task-reports\/[^/]+$/.test(pathname)) {
      return jsonResponse({ report: alphaReport });
    }
    if (pathname === "/api/projects/proj-alpha/knowledge") {
      return jsonResponse({
        projectId: "proj-alpha",
        workspaceRoot: "/Volumes/FData/proj-alpha",
        items: alphaKnowledgeItems,
        counts: { all: 2, design: 1, tech: 1, art: 0, qa: 0, general: 0 },
      });
    }
    if (/^\/api\/projects\/[^/]+\/knowledge$/.test(pathname)) {
      return jsonResponse({
        projectId: pathname.split("/")[3],
        workspaceRoot: "/Volumes/FData/ws",
        items: [],
        counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
      });
    }
    if (pathname === "/api/projects/proj-alpha/knowledge/file") {
      const docPath = url.searchParams.get("path") ?? "docs/tech/combo-audio.md";
      const matchedItem =
        alphaKnowledgeItems.find((item) => item.path === docPath) ??
        alphaKnowledgeItems[0]!;
      return jsonResponse({
        item: matchedItem,
        content: knowledgeBodies[docPath] ?? "# 文档正文",
      });
    }
    if (/^\/api\/projects\/[^/]+\/dispatch\/workers\/[^/]+\/logs$/.test(pathname)) {
      const jobId = decodeURIComponent(pathname.split("/")[6] ?? "");
      const job = jobId === "tkt-beta-1" ? betaJob : alphaJob;
      return jsonResponse({
        job,
        workers: [
          {
            assignmentId: `asg-${job.id}-1`,
            attemptNo: 1,
            providerId: job.agentId,
            effectiveModelLabel: job.effectiveModelLabel,
            status: job.status,
          },
        ],
        entries: [
          {
            id: `entry-${job.id}-1`,
            assignmentId: `asg-${job.id}-1`,
            role: "assistant",
            kind: "message",
            subject: null,
            body: `正在处理 ${job.taskTitle}`,
            createdAt: now - 15_000,
          },
        ],
        messages: [],
        canSendMessage: job.status === "running",
        cannotSendReason: null,
        liveActivity: null,
      });
    }
    if (/^\/api\/projects\/[^/]+\/dag$/.test(pathname)) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (/^\/api\/projects\/[^/]+\/structure\/audit$/.test(pathname)) {
      return jsonResponse({
        audit: {
          projectId: pathname.split("/")[3],
          engineType: "web",
          complianceScore: 95,
          findings: [],
          summary: { totalChecks: 5, passedChecks: 5, warnings: 0, errors: 0 },
          scannedAt: now,
        },
      });
    }
    if (/^\/api\/projects\/[^/]+\/scheduling\/tickets$/.test(pathname)) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    return jsonResponse({});
  });
}

describe("Navigation History Model, Overlay Registry & Mobile Back Resolution (Unit)", () => {
  afterEach(() => {
    resetBackOverlayRegistryForTests();
  });

  it("distinguishes peer vs drill triggers and exposes topbar drill back only when stack top is drill", () => {
    const snapChat: NavigationSnapshot = {
      id: "snap-1",
      activeTab: "chat",
      projectId: "proj-alpha",
      projectViewMode: "chat",
      trigger: "peer",
      label: "StarRunner · 对话",
    };
    const snapBoardPeer: NavigationSnapshot = {
      id: "snap-2",
      activeTab: "chat",
      projectId: "proj-alpha",
      projectViewMode: "board",
      trigger: "peer",
      label: "StarRunner · 看板",
    };
    const snapSettingsDrill: NavigationSnapshot = {
      id: "snap-3",
      activeTab: "chat",
      projectId: "proj-alpha",
      projectViewMode: "board",
      trigger: "drill",
      label: "StarRunner · 看板",
    };

    expect(
      formatNavigationLocationLabel({
        activeTab: "chat",
        projectName: "StarRunner",
        projectViewMode: "reports",
        selectedTaskReportId: "tkt-1",
      }),
    ).toBe("StarRunner · 任务报告详情");

    let state = createInitialNavigationHistoryState();
    state = pushNavigationSnapshot(state, snapChat);
    // peer switch must NOT trigger topbar back button
    expect(getTopbarDrillBackTarget(state)).toBeNull();
    expect(getAnyBackTarget(state)?.label).toBe("StarRunner · 对话");

    state = pushNavigationSnapshot(state, snapBoardPeer);
    expect(getTopbarDrillBackTarget(state)).toBeNull();

    // drill push exposes topbar drill back
    state = pushNavigationSnapshot(state, snapSettingsDrill);
    expect(getTopbarDrillBackTarget(state)?.label).toBe("StarRunner · 看板");

    // goBackInHistory pops into forwardStack, and goForwardInHistory restores
    const backRes = goBackInHistory(state, {
      id: "cur-settings",
      activeTab: "settings",
      projectId: "proj-alpha",
      projectViewMode: "board",
      settingsSection: "general",
      trigger: "drill",
      label: "设置",
    });
    expect(backRes.target?.activeTab).toBe("chat");
    expect(backRes.target?.projectViewMode).toBe("board");
    expect(backRes.state.forwardStack).toHaveLength(1);

    const fwdRes = goForwardInHistory(backRes.state, backRes.target!);
    expect(fwdRes.target?.activeTab).toBe("settings");
  });

  it("consumes registered overlays in LIFO order before navigating back", () => {
    const first = vi.fn();
    const second = vi.fn();

    expect(hasActiveBackOverlay()).toBe(false);
    const unreg1 = registerBackOverlay("overlay-1", first);
    const unreg2 = registerBackOverlay("overlay-2", second);
    expect(hasActiveBackOverlay()).toBe(true);

    expect(consumeTopBackOverlay()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    unreg2();
    expect(consumeTopBackOverlay()).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);

    unreg1();
    expect(hasActiveBackOverlay()).toBe(false);
    expect(consumeTopBackOverlay()).toBe(false);
  });

  it("resolves mobile back priority: overlay -> popovers/drawers -> diff -> inspector -> history -> worker -> sub-pane -> view -> global_home", () => {
    const base = {
      hasActiveOverlay: false,
      mobileQuotaPopoverOpen: false,
      mobileTopAccountMenuOpen: false,
      mobileDrawerAccountMenuOpen: false,
      mobileDrawerOpen: false,
      quotaPopoverOpen: false,
      accountMenuOpen: false,
      executionDrawerOpen: false,
      executionDiffOpen: false,
      activeInspectorTaskId: null as string | null,
      createProjectModalOpen: false,
      accountModalOpen: false,
      launchWorkflowModalOpen: false,
      focusedWorkerSessionJobId: null as string | null,
      activeMobileSubPane: "list" as const,
      canGoBackNavigation: false,
      activeTab: "global_home" as const,
      projectViewMode: "chat" as const,
    };

    expect(resolveMobileBackAction({ ...base, hasActiveOverlay: true, mobileDrawerOpen: true })).toBe(
      "close_active_overlay",
    );
    expect(
      resolveMobileBackAction({
        ...base,
        executionDrawerOpen: true,
        executionDiffOpen: true,
        canGoBackNavigation: true,
      }),
    ).toBe("close_execution_diff");
    expect(
      resolveMobileBackAction({
        ...base,
        canGoBackNavigation: true,
        activeTab: "settings",
      }),
    ).toBe("navigate_history_back");
    expect(
      resolveMobileBackAction({
        ...base,
        focusedWorkerSessionJobId: "tkt-1",
        activeTab: "chat",
      }),
    ).toBe("close_worker_live_session");
    expect(
      resolveMobileBackAction({
        ...base,
        activeTab: "chat",
        projectViewMode: "knowledge",
        activeMobileSubPane: "reader",
      }),
    ).toBe("exit_mobile_sub_pane");

    const workerMobileHeader = getMobileHeaderContext({
      activeTab: "chat",
      projectViewMode: "chat",
      settingsSection: "general",
      projectName: "StarRunner",
      connectionChannel: "lan_direct",
      wsStatus: "connected",
      inWorkerLiveSession: true,
      workerRoleLabel: "音频工程师",
    });
    expect(workerMobileHeader.primary).toBe("StarRunner");
    expect(workerMobileHeader.secondary).toBe("音频工程师");
  });
});

describe("Cross-Platform Navigation Integration: Desktop Breadcrumb & Mobile Back (TDD)", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-alpha");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    resetBackOverlayRegistryForTests();
    MockWebSocket.instances = [];
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("WebSocket", MockWebSocket);
    window.history.replaceState(null, "", "/");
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

  it("Desktop: sidebar peer navigation never shows '返回 XXX', and topbar drill back uses icon-only button without visible text", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
    installNavigationTestBackend();
    const user = userEvent.setup();
    render(<App />);

    await screen.findByText("proj-alpha 总控回复");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    // 1. Peer sidebar clicks: board overview -> kanban -> reports -> wiki -> global_board -> never show topbar-back-button
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await screen.findByTestId("project-overview-home");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    await screen.findByTestId("project-task-kanban-board");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    await screen.findByTestId("task-reports-rollup-view");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    await user.click(screen.getByTestId("project-view-tab-kb"));
    await screen.findByTestId("project-knowledge-base-view");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    // Navigating back to project board overview explicitly via board-view-switcher-overview
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-overview"));
    await screen.findByTestId("project-overview-home");

    await user.click(screen.getByTestId("v1-nav-all-projects"));
    await screen.findByTestId("global-overview-view");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    // 2. Drill from global_board into cross-project Worker Live Session (proj-beta) via right dock global queue -> center canvas
    await user.keyboard("{Control>}.{/Control}");
    const globalQueueDrawer = await screen.findByTestId("execution-inspector-drawer");
    const workerChatBtn = await within(globalQueueDrawer).findByTestId(
      "drawer-global-task-chat-tkt-beta-1",
    );
    await user.click(workerChatBtn);
    const workerDock = await screen.findByTestId("execution-inspector-drawer");
    await within(workerDock).findByTestId("drawer-focused-worker-view");
    await user.click(within(workerDock).getByTestId("worker-pane-open-center"));

    // Regression check: setSelectedProjectId must NOT wipe focusedWorkerSessionJobId!
    await screen.findByTestId("worker-live-session-canvas");
    const backBtn = await screen.findByTestId("topbar-back-button");
    expect(backBtn.textContent).toContain("项目总览");
    expect(backBtn).toHaveAttribute("aria-label", expect.stringContaining("项目总览"));

    await user.click(backBtn);
    await screen.findByTestId("global-overview-view");
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();

    // 3. Drill from Task Report -> Wiki doc -> back returns to exact Task Report (not lost/rollup)
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-alpha"));
    await user.click(await screen.findByTestId("rail-nav-docs"));
    await user.click(await screen.findByTestId("project-view-tab-reports"));
    await screen.findByTestId("task-reports-rollup-view");
    const reportRow = (await screen.findAllByTestId("col2-docs-report-item")).find(
      (el) => el.getAttribute("data-task-id") === "tkt-alpha-1",
    )!;
    await user.click(reportRow);
    const linkedDocBtn = await screen.findByTestId(
      "report-wiki-doc-docs/tech/combo-audio.md",
    );
    await user.click(linkedDocBtn);

    // Strict 3-column contract: Wiki link inside Report opens knowledge_doc in RightDock (center stays on Report)
    const wikiDock = await screen.findByTestId("execution-inspector-drawer");
    expect(wikiDock).toHaveAttribute("data-active-pane-kind", "knowledge_doc");
    expect(await within(wikiDock).findByText("WebAudio 节拍与音量归一化正文内容。")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      await within(await screen.findByTestId("project-task-reports-view")).findByText(
        "连击音效系统已上线并通过 0dB 峰值检查。",
      ),
    ).toBeInTheDocument();

    // 4. Drill into Settings, switch multiple sections, single click back returns to exact report
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(screen.getByTestId("nav-settings"));
    await screen.findByTestId("studio-settings-view");
    await user.click(screen.getByTestId("settings-nav-appearance"));
    await user.click(screen.getByTestId("settings-nav-quotas"));

    expect(screen.queryByTestId("topbar-back-button")).toBeNull();
    const backFromSettingsBtn = await screen.findByTestId("settings-back-to-workspace");
    await user.click(backFromSettingsBtn);
    expect(
      await within(await screen.findByTestId("project-task-reports-view")).findByText(
        "连击音效系统已上线并通过 0dB 峰值检查。",
      ),
    ).toBeInTheDocument();

    // 5. Forward/Back keyboard shortcut (Meta+] forward to Settings, Meta+[ back to Report, popstate back to Wiki)
    fireEvent.keyDown(window, { key: "]", metaKey: true });
    await screen.findByTestId("studio-settings-view");
    fireEvent.keyDown(window, { key: "[", metaKey: true });
    expect(
      await within(await screen.findByTestId("project-task-reports-view")).findByText(
        "连击音效系统已上线并通过 0dB 峰值检查。",
      ),
    ).toBeInTheDocument();

    // Simulate browser popstate back -> pops peer entries back through proj-alpha overview to global_board
    for (let i = 0; i < 4 && !screen.queryByTestId("global-overview-view"); i += 1) {
      fireEvent(window, new PopStateEvent("popstate", { state: null }));
    }
    await screen.findByTestId("global-overview-view");
  });

  it("Mobile (390px): preserves exact caller on back (Chat -> Settings -> Chat, Report -> Wiki reader -> Report, and 2-tap exit on root)", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const backListeners: Array<() => void> = [];
    const minimizeApp = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        App: {
          addListener: vi.fn((ev: string, cb: () => void) => {
            if (ev === "backButton") backListeners.push(cb);
            return { remove: vi.fn() };
          }),
          minimizeApp,
        },
      },
    };

    window.localStorage.clear();
    installNavigationTestBackend();
    const user = userEvent.setup();
    render(<App />);

    // Mobile lands on global overview; no header back button initially
    await screen.findByTestId("global-overview-view");
    expect(screen.queryByTestId("mobile-header-back")).toBeNull();

    // Open Sheet -> enter StarRunner overview -> switch to Comm -> Open Settings -> Back returns to StarRunner Chat (NOT global_home!)
    await user.click(screen.getByTestId("mobile-project-pill"));
    await user.click(await screen.findByTestId("mobile-project-sheet-item-proj-alpha"));
    await user.click(await screen.findByTestId("mobile-tab-comm"));
    await screen.findByTestId("dispatch-chat-input");

    await user.click(screen.getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-settings"));
    expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
    await user.click(screen.getByTestId("mobile-me-settings-general"));
    await screen.findByTestId("studio-settings-view");

    const mobileBackBtn = await screen.findByTestId("mobile-header-back");
    await user.click(mobileBackBtn);
    await screen.findByTestId("dispatch-chat-input");

    // Enter Reports via ProjectOverviewHome "全部报告" -> open task report -> click linked Wiki doc -> lands directly on reader -> hardware back returns to task report!
    await user.click(await screen.findByTestId("mobile-tab-board"));
    const recentReports = await screen.findByTestId("overview-recent-reports");
    await user.click(within(recentReports).getByRole("button", { name: "全部报告" }));
    await screen.findByTestId("project-task-reports-view");
    const mobileReportRow = (await screen.findAllByTestId("task-report-item")).find(
      (el) => el.getAttribute("data-task-id") === "tkt-alpha-1",
    )!;
    await user.click(mobileReportRow);
    const linkedDocBtn = await screen.findByTestId(
      "report-wiki-doc-docs/tech/combo-audio.md",
    );
    await user.click(linkedDocBtn);

    // Strict 3-column contract: Wiki link inside a report opens knowledge_doc inside MobileHyperlinkSheet
    const wikiSheet = await screen.findByTestId("mobile-hyperlink-sheet");
    expect(await within(wikiSheet).findByText("WebAudio 节拍与音量归一化正文内容。")).toBeInTheDocument();

    // Trigger Android hardware back button -> pops knowledge_doc sheet and returns directly to Task Report reader!
    expect(backListeners.length).toBeGreaterThan(0);
    fireEvent(window, new Event("focus"));
    backListeners[backListeners.length - 1]!();

    await waitFor(() => {
      expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
      expect(screen.getByText("连击音效系统已上线并通过 0dB 峰值检查。")).toBeInTheDocument();
    });

    // Back step by step: report reader -> report list -> StarRunner overview -> global_home
    backListeners[backListeners.length - 1]!();
    await waitFor(() => {
      expect(screen.getByTestId("project-task-reports-view")).toHaveAttribute("data-mobile-pane", "list");
    });

    backListeners[backListeners.length - 1]!();
    await screen.findByTestId("project-overview-home");

    backListeners[backListeners.length - 1]!();
    await screen.findByTestId("dispatch-chat-input");

    backListeners[backListeners.length - 1]!();
    await screen.findByTestId("project-overview-home");

    backListeners[backListeners.length - 1]!();
    await screen.findByTestId("global-overview-view");

    // Root double-back hint then minimize
    backListeners[backListeners.length - 1]!();
    expect(await screen.findByTestId("mobile-exit-toast")).toBeInTheDocument();
    expect(minimizeApp).not.toHaveBeenCalled();

    backListeners[backListeners.length - 1]!();
    await waitFor(() => {
      expect(minimizeApp).toHaveBeenCalledTimes(1);
    });
  });

  it("Mobile (390px): unwinds active overlay -> drawer file diff -> drawer -> keeps global_home, and supports drilling into project from drawer", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const backListeners: Array<() => void> = [];
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        App: {
          addListener: vi.fn((ev: string, cb: () => void) => {
            if (ev === "backButton") backListeners.push(cb);
            return { remove: vi.fn() };
          }),
        },
      },
    };

    window.localStorage.clear();
    installNavigationTestBackend();
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("global-overview-view");
    await user.click(screen.getByTestId("mobile-open-inspector-button"));
    await screen.findByTestId("mobile-hyperlink-sheet");
    await user.click(await screen.findByTestId("drawer-global-task-tkt-alpha-1"));

    // Sheet opens in report tab; changed files render visible (<=5) so click opens diff inside LIFO sheet stack (2/2)
    await screen.findByTestId("mobile-hyperlink-sheet");
    const changedFileBtn = await screen.findByTestId("report-changed-file-item");
    await user.click(changedFileBtn);
    await screen.findByTestId("task-report-file-diff-panel");

    // Register a transient overlay while diff is open -> back closes overlay first, diff stays!
    const overlayClose = vi.fn();
    const unregOverlay = registerBackOverlay("test-lightbox", overlayClose);
    backListeners[backListeners.length - 1]!();
    expect(overlayClose).toHaveBeenCalledTimes(1);
    unregOverlay();
    expect(screen.getByTestId("task-report-file-diff-panel")).toBeInTheDocument();

    // Next back exits Diff back to Report inside sheet (sheet stays open)
    backListeners[backListeners.length - 1]!();
    await waitFor(() => {
      expect(screen.queryByTestId("task-report-file-diff-panel")).toBeNull();
    });
    expect(screen.getByTestId("mobile-hyperlink-sheet")).toBeInTheDocument();

    // Next back pops task_report -> global_queue, then closes sheet cleanly and stays on global overview
    backListeners[backListeners.length - 1]!();
    await waitFor(() => {
      if (screen.queryByTestId("mobile-hyperlink-sheet")) {
        backListeners[backListeners.length - 1]!();
      }
      expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
    });
    expect(screen.getByTestId("global-overview-view")).toBeInTheDocument();

    // Reopen drawer -> click task card to push task_report -> promote task_report to center -> back returns to global overview
    await user.click(screen.getByTestId("mobile-open-inspector-button"));
    const reopenSheet = await screen.findByTestId("mobile-hyperlink-sheet");
    const alphaCard = within(reopenSheet).queryByTestId("drawer-global-task-tkt-alpha-1");
    if (alphaCard) {
      await user.click(alphaCard);
    }
    await user.click(within(reopenSheet).getByTestId("mobile-hyperlink-sheet-more"));
    const reopenMoreMenu = await within(reopenSheet).findByTestId("mobile-hyperlink-sheet-more-menu");
    await user.click(await within(reopenMoreMenu).findByTestId("mobile-hyperlink-sheet-open-main"));
    await screen.findByTestId("project-task-reports-view");

    fireEvent(window, new Event("focus"));
    await waitFor(() => {
      if (!screen.queryByTestId("global-overview-view")) {
        backListeners[backListeners.length - 1]!();
      }
      expect(screen.getByTestId("global-overview-view")).toBeInTheDocument();
    });
  });
});
