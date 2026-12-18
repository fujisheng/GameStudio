import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  getMobileHeaderContext,
  resolveInitialStudioTab,
} from "../src/lib/mobile-navigation";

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
    createdAt: 1_765_200_000_000,
  };
}

function makeProjects(): Project[] {
  const now = 1_765_200_000_000;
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

describe("Studio Global Workspace UI: Universal Dispatcher + Global Board + Cross-Project Inspector (TDD)", () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    MockWebSocket.instances = [];
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  function installDualProjectMockBackend() {
    const now = 1_765_200_000_000;
    const projects = makeProjects();
    const user = makeUser();
    const sentGlobalRequests: Array<{ text: string; targetProjectIds: string[] }> = [];
    const resolvedGlobalDecisions: Array<{ messageId: string; body: unknown }> = [];

    let globalState = {
      thread: {
        id: "global",
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode2",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "working",
        activeGoal: "跨项目联调视觉与音效",
        latestDigest: "2 个项目工单同步推进中",
        lastError: null,
        createdAt: now - 60_000,
        updatedAt: now,
      },
      messages: [
        {
          id: "gmsg-user-1",
          role: "user",
          kind: "text",
          contentMd: "@StarRunner 增加连击音效；@DungeonCraft 输出战斗平衡报告",
          payload: {},
          targetProjectIds: ["proj-alpha", "proj-beta"],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: now - 50_000,
          resolvedAt: null,
        },
        {
          id: "gmsg-cap-1",
          role: "dispatcher",
          kind: "progress_capsule",
          contentMd: "跨项目调度进度：1/2 已完成",
          payload: {
            jobs: [
              {
                id: "tkt-alpha-1",
                projectId: "proj-alpha",
                projectName: "StarRunner",
                taskTitle: "连击音效系统",
                roleLabel: "音频",
                status: "running",
                agentId: "opencode2",
                modelId: "glm-5",
              },
              {
                id: "tkt-beta-1",
                projectId: "proj-beta",
                projectName: "DungeonCraft",
                taskTitle: "地牢数值平衡报告",
                roleLabel: "策划",
                status: "done",
                agentId: "antigravity",
                modelId: "gemini-pro",
                hasReport: true,
              },
            ],
          },
          targetProjectIds: ["proj-alpha", "proj-beta"],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: now - 40_000,
          resolvedAt: null,
        },
        {
          id: "gmsg-dec-1",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "请确认下一步目标项目",
          payload: {
            decisionKind: "project_disambiguation",
            title: "目标项目消歧",
            question: "请确认要将登录提示修复派发给哪个项目？",
            options: [
              { id: "opt_1", label: "StarRunner" },
              { id: "opt_2", label: "DungeonCraft" },
            ],
          },
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now - 20_000,
          resolvedAt: null,
        },
      ],
      messagePagination: {
        totalCount: 3,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: null,
        newestCursor: null,
      },
      userMessageOutline: [
        {
          id: "gmsg-user-1",
          turnIndex: 1,
          preview: "@StarRunner 增加连击音效",
          createdAt: now - 50_000,
        },
      ],
      activeTickets: [],
    };

    const boardResponse = {
      generatedAt: now,
      capacity: { used: 1, max: 3, queued: 0 },
      projects: [
        {
          projectId: "proj-alpha",
          projectName: "StarRunner",
          slug: "star-runner",
          engineType: "web",
          status: "working",
          activeGoal: "打击感与音效优化",
          latestDigest: "1 个工单正在推进",
          repoPath: "/repos/star-runner",
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 0,
          doneCount: 0,
          totalCount: 1,
          reportCount: 0,
          updatedAt: now,
        },
        {
          projectId: "proj-beta",
          projectName: "DungeonCraft",
          slug: "dungeon-craft",
          engineType: "unity",
          status: "new_outcome",
          activeGoal: "数值平衡与结构化报告",
          latestDigest: "已完成平衡报告",
          repoPath: "/repos/dungeon-craft",
          runningCount: 0,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 1,
          doneCount: 1,
          totalCount: 1,
          reportCount: 1,
          updatedAt: now - 5_000,
        },
      ],
      tasks: [
        {
          id: "tkt-alpha-1",
          projectId: "proj-alpha",
          projectName: "StarRunner",
          projectSlug: "star-runner",
          title: "连击音效系统",
          roleLabel: "音频",
          taskType: "art_audio",
          status: "running",
          ticketStatus: "running",
          originScope: "studio_global",
          originGlobalMessageId: "gmsg-user-1",
          agentId: "opencode2",
          modelId: "glm-5",
          effectiveModelLabel: "glm-5",
          modelTier: "t2",
          livePhase: "tool_running",
          liveToolTitle: "npm test",
          blockedReason: null,
          lastError: null,
          resultSummary: null,
          hasReport: false,
          reportSummary: null,
          isStale: false,
          staleReason: null,
          createdAt: now - 40_000,
          updatedAt: now - 1_000,
          finishedAt: null,
        },
        {
          id: "tkt-beta-1",
          projectId: "proj-beta",
          projectName: "DungeonCraft",
          projectSlug: "dungeon-craft",
          title: "地牢数值平衡报告",
          roleLabel: "策划",
          taskType: "design",
          status: "done",
          ticketStatus: "merged",
          originScope: "studio_global",
          originGlobalMessageId: "gmsg-user-1",
          agentId: "antigravity",
          modelId: "gemini-pro",
          effectiveModelLabel: "gemini-pro",
          modelTier: "t2",
          livePhase: null,
          liveToolTitle: null,
          blockedReason: null,
          lastError: null,
          resultSummary: "完成地牢掉落与怪物强度曲线平衡分析",
          hasReport: true,
          reportSummary: "地牢平衡报告摘要：曲线平滑，无数值崩坏。",
          isStale: false,
          staleReason: null,
          createdAt: now - 40_000,
          updatedAt: now - 5_000,
          finishedAt: now - 5_000,
        },
      ],
      recentReports: [
        {
          taskId: "tkt-beta-1",
          projectId: "proj-beta",
          projectName: "DungeonCraft",
          projectSlug: "dungeon-craft",
          title: "地牢数值平衡报告",
          roleLabel: "策划",
          status: "done",
          source: "structured",
          executiveSummary: "地牢平衡报告摘要：曲线平滑，无数值崩坏。",
          decisionsCount: 2,
          technicalChoicesCount: 1,
          completenessScore: 5,
          completenessTotal: 5,
          updatedAt: now - 5_000,
          finishedAt: now - 5_000,
        },
      ],
      totals: {
        projectCount: 2,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 1,
        reportCount: 1,
      },
    };

    const betaReportRecord = {
      taskId: "tkt-beta-1",
      projectId: "proj-beta",
      title: "地牢数值平衡报告",
      roleLabel: "策划",
      status: "done",
      source: "structured",
      agentId: "antigravity",
      modelId: "gemini-pro",
      modelTier: "t2",
      attemptNo: 1,
      branchName: "gs/ticket/beta-1",
      mergeCommitSha: "abcdef12",
      durationMs: 35_000,
      executiveSummary: "地牢平衡报告摘要：曲线平滑，无数值崩坏。",
      decisions: [
        {
          title: "怪物成长曲线",
          decision: "采用指数衰减阻尼曲线",
          rationale: "防止后期溢出",
          alternatives: [],
          owner: "worker",
        },
      ],
      technicalChoices: [],
      architecture: { overview: "JSON 平衡表", modules: [], dataFlow: "", boundaries: [] },
      implementation: { approach: "仿真 1000 局", steps: [], changedFiles: ["config/balance.json"] },
      outcome: { achieved: "胜率收敛 52%", metrics: [], verification: "sim passed", risksOrFollowups: [] },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: { score: 5, total: 5, missingSections: [] },
      reportMdPath: null,
      markdownContent: "# 地牢数值平衡报告\n\n曲线平滑，无数值崩坏。",
      createdAt: now - 40_000,
      updatedAt: now - 5_000,
      finishedAt: now - 5_000,
    };

    const projectDispatchById: Record<string, unknown> = {
      "proj-alpha": {
        thread: {
          projectId: "proj-alpha",
          orcaRepoPath: "/repos/star-runner",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "打击感与音效优化",
          latestDigest: "1 个工单正在推进",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-alpha-1",
            projectId: "proj-alpha",
            dispatchMessageId: "msg-alpha-cap",
            orcaRunId: null,
            orcaDispatchId: null,
            taskTitle: "连击音效系统",
            roleLabel: "音频",
            agentId: "opencode2",
            modelId: "glm-5",
            worktreeMode: "isolated_worktree",
            skillIds: [],
            specMd: "增加连击音效",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            createdAt: now - 40_000,
            updatedAt: now,
            startedAt: now - 35_000,
            finishedAt: null,
          },
        ],
        skills: [],
      },
      "proj-beta": {
        thread: {
          projectId: "proj-beta",
          orcaRepoPath: "/repos/dungeon-craft",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "new_outcome",
          activeGoal: "数值平衡与结构化报告",
          latestDigest: "已完成平衡报告",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-beta-1",
            projectId: "proj-beta",
            dispatchMessageId: "msg-beta-cap",
            orcaRunId: null,
            orcaDispatchId: null,
            taskTitle: "地牢数值平衡报告",
            roleLabel: "策划",
            agentId: "antigravity",
            modelId: "gemini-pro",
            worktreeMode: "isolated_worktree",
            skillIds: [],
            specMd: "输出地牢平衡报告",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "完成地牢掉落与怪物强度曲线平衡分析",
            previewUrl: null,
            createdAt: now - 40_000,
            updatedAt: now - 5_000,
            startedAt: now - 35_000,
            finishedAt: now - 5_000,
          },
        ],
        skills: [],
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.includes("/api/auth/me")) return jsonResponse({ user, producerMemberId: "m-1" });
      if (url.includes("/api/healthz")) return jsonResponse({ ok: true, webBuildId: null, serverCodeStale: false, pendingMigrationsCount: 0 });
      if (url.includes("/api/projects") && method === "GET" && !url.includes("/dispatch") && !url.includes("/task-reports") && !url.includes("/knowledge") && !url.includes("/dag")) {
        return jsonResponse({ projects });
      }
      if (url.includes("/api/dispatch/overview")) {
        return jsonResponse({
          projects: boardResponse.projects.map((p) => ({
            ...p,
            activeWorkersCount: p.runningCount,
            totalJobsCount: p.totalCount,
            doneJobsCount: p.doneCount,
            pendingDecisionCount: p.attentionCount,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
          })),
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
          globalThread: {
            status: globalState.thread.status,
            activeGoal: globalState.thread.activeGoal,
            latestDigest: globalState.thread.latestDigest,
            pendingDecisionCount: 1,
            updatedAt: now,
          },
        });
      }
      if (url.includes("/api/dispatch/global/board")) {
        return jsonResponse(boardResponse);
      }
      if (url.match(/\/api\/dispatch\/global\/decisions\/([^/]+)\/resolve/) && method === "POST") {
        const msgId = url.match(/\/api\/dispatch\/global\/decisions\/([^/]+)\/resolve/)![1]!;
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        resolvedGlobalDecisions.push({ messageId: msgId, body });
        globalState = {
          ...globalState,
          messages: globalState.messages.map((m) =>
            m.id === msgId ? { ...m, status: "resolved", decisionChoice: body.choice ?? body.freeText ?? "已确认" } : m,
          ),
        };
        return jsonResponse({ message: globalState.messages.find((m) => m.id === msgId), thread: globalState.thread });
      }
      if (url.includes("/api/dispatch/global/messages") && method === "POST") {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        sentGlobalRequests.push({
          text: body.text ?? "",
          targetProjectIds: body.targetProjectIds ?? [],
        });
        const newMsg = {
          id: `gmsg-user-${sentGlobalRequests.length + 1}`,
          role: "user",
          kind: "text",
          contentMd: body.text ?? "",
          payload: {},
          targetProjectIds: body.targetProjectIds ?? [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: Date.now(),
          resolvedAt: null,
        };
        globalState = {
          ...globalState,
          messages: [...globalState.messages, newMsg],
        };
        return jsonResponse({ userMessage: newMsg, thread: globalState.thread }, 202);
      }
      if (url.includes("/api/dispatch/global")) {
        return jsonResponse(globalState);
      }
      if (url.match(/\/api\/projects\/([^/]+)\/dispatch\/workers\/([^/]+)\/logs/)) {
        return jsonResponse({ messages: [], entries: [], workers: [], canSendMessage: false });
      }
      if (url.match(/\/api\/projects\/([^/]+)\/dispatch\/trace/)) {
        return jsonResponse({ nodes: [], edges: [], steps: [], capsules: [] });
      }
      if (url.match(/\/api\/projects\/([^/]+)\/dispatch/)) {
        const pid = url.match(/\/api\/projects\/([^/]+)\/dispatch/)![1]!;
        return jsonResponse(projectDispatchById[pid] ?? projectDispatchById["proj-alpha"]);
      }
      if (url.match(/\/api\/projects\/([^/]+)\/scheduling\/tickets/)) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
      }
      if (url.match(/\/api\/projects\/([^/]+)\/task-reports\/tkt-beta-1/)) {
        return jsonResponse({ report: betaReportRecord });
      }
      if (url.match(/\/api\/projects\/([^/]+)\/task-reports/)) {
        return jsonResponse({ reports: [betaReportRecord], rollups: { decisions: [], technicalChoices: [], architectureHighlights: [] }, legacyArtifacts: [] });
      }
      if (url.includes("/api/runtime/status")) {
        return jsonResponse({ status: { available: true, appRunning: true, reachable: true, driverName: "acp", runtimeId: "acp", appVersion: "1.0", hosts: [], agents: [], providers: [] } });
      }
      if (url.includes("/api/runtime/usage")) {
        return jsonResponse({ usage: { generatedAt: now, dailyBudgetUsd: 10, overall: { level: "plenty", label: "充裕", ratio: 0.1, percent: 10, enabledCount: 1, measurableCount: 1, unavailableCount: 0, bottleneckId: null, bottleneckName: null, totalTodayRuns: 0, totalActiveRuns: 0, totalTodayTokens: 0, totalTodayCostUsd: 0 }, items: [] } });
      }
      if (url.includes("/api/studio/settings")) {
        return jsonResponse({ settings: { dispatcherAgent: "opencode2", dispatcherModel: "", workerAgent: "antigravity", workerModel: "", trustLevel: "key_decisions", maxAutoHealRounds: 2, fastPathEnabled: true, maxConcurrentWorkers: 3 } });
      }
      if (url.includes("/api/inbox")) return jsonResponse({ blockers: [], gates: [] });
      return jsonResponse({
        runners: [],
        chats: [],
        discussions: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        runs: [],
        tasks: [],
        dependencies: [],
        items: [],
      });
    }) as unknown as typeof fetch;

    return { sentGlobalRequests, resolvedGlobalDecisions };
  }

  it("renders 项目总览 & 通用调度 in sidebar, supports global board + report inspection in docked drawer without leaving global view, and drill-down + back stack to single project", async () => {
    const { sentGlobalRequests, resolvedGlobalDecisions } =
      installDualProjectMockBackend();
    const user = userEvent.setup();
    render(<App />);

    // 1. Sidebar global section has all 4 entries and preserves default 252px resizable sidebar + footer avatar
    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(sidebar.className).toContain("lg:w-[var(--gs-left-sidebar-w)]");
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("252px");
    const globalSection = within(sidebar).getByTestId("sidebar-global-section");
    const globalBoardBtn = within(globalSection).getByTestId("nav-global-board");
    const globalChatBtn = within(globalSection).getByTestId("nav-global-chat");
    expect(globalBoardBtn).toHaveTextContent("项目总览");
    expect(globalChatBtn).toHaveTextContent("通用调度");
    expect(within(globalSection).getByTestId("nav-triage")).toBeInTheDocument();
    expect(within(globalSection).getByTestId("nav-global-capabilities")).toBeInTheDocument();
    expect(within(sidebar).getByTestId("account-menu-trigger")).toBeInTheDocument();

    // 2. Click 项目总览 -> renders both projects + active/done tasks + reports
    await user.click(globalBoardBtn);
    const boardView = await screen.findByTestId("studio-global-board-view");
    expect(within(boardView).getByText("StarRunner")).toBeInTheDocument();
    expect(within(boardView).getByText("DungeonCraft")).toBeInTheDocument();
    expect(within(boardView).getByText("连击音效系统")).toBeInTheDocument();
    expect(within(boardView).getByText("地牢数值平衡报告")).toBeInTheDocument();

    // Switch to 跨项目看板 & 任务报告 segmented modes
    await user.click(within(boardView).getByTestId("global-board-mode-kanban"));
    expect(await within(boardView).findByTestId("global-board-kanban-columns")).toBeInTheDocument();

    await user.click(within(boardView).getByTestId("global-board-mode-reports"));
    const reportsPane = await within(boardView).findByTestId("global-board-reports-list");
    expect(within(reportsPane).getByText("地牢平衡报告摘要：曲线平滑，无数值崩坏。")).toBeInTheDocument();

    // 3. Clicking report preview opens right docked inspector on proj-beta WITHOUT leaving global_board
    await user.click(within(reportsPane).getByTestId("global-report-preview-tkt-beta-1"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveTextContent("DungeonCraft");
    expect(screen.getByTestId("studio-global-board-view")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(drawer).getByText("地牢平衡报告摘要：曲线平滑，无数值崩坏。")).toBeInTheDocument();
    });

    // Clicking topbar drawer toggle closes it cleanly in 1 click
    await user.click(screen.getByTestId("open-execution-drawer-button"));
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });

    // 4. Drill down into StarRunner single project -> keeps original project views & shows topbar back button
    await user.click(within(boardView).getByTestId("global-board-mode-by_project"));
    await user.click(within(boardView).getByTestId("global-project-enter-proj-alpha"));
    expect(await screen.findByTestId("dispatch-chat-input")).toBeInTheDocument();
    const backBtn = await screen.findByTestId("topbar-back-button");
    expect(backBtn.textContent?.trim()).toBe("");
    expect(backBtn).toHaveAttribute("aria-label", expect.stringContaining("返回 项目总览"));

    // Clicking back returns cleanly to 项目总览
    await user.click(backBtn);
    expect(await screen.findByTestId("studio-global-board-view")).toBeInTheDocument();

    // 5. Switch to 通用调度 -> @ multi-project selection, send, decision resolve, and capsule inspector
    await user.click(globalChatBtn);
    const globalChat = await screen.findByTestId("studio-global-dispatcher-chat");
    expect(within(globalChat).getByText("连击音效系统")).toBeInTheDocument();

    // Resolve disambiguation decision card
    const disambigOpt = within(globalChat).getByRole("button", { name: "StarRunner" });
    await user.click(disambigOpt);
    await waitFor(() => {
      expect(resolvedGlobalDecisions.length).toBe(1);
    });

    // Select @StarRunner and @DungeonCraft and send cross-project instruction
    await user.click(within(globalChat).getByTestId("global-chat-mention-trigger"));
    const popover = await screen.findByTestId("global-project-mention-popover");
    await user.click(within(popover).getByTestId("global-mention-option-proj-alpha"));
    await user.click(within(popover).getByTestId("global-mention-option-proj-beta"));
    const input = within(globalChat).getByTestId("global-dispatch-chat-input");
    await user.type(input, "同步运行一次跨项目验证");
    await user.click(within(globalChat).getByTestId("global-dispatch-send-btn"));

    await waitFor(() => {
      expect(sentGlobalRequests.length).toBe(1);
    });
    expect(sentGlobalRequests[0]!.targetProjectIds).toEqual([
      "proj-alpha",
      "proj-beta",
    ]);
    expect(sentGlobalRequests[0]!.text).toContain("同步运行一次跨项目验证");
  });

  it("maps mobile global_home, global_board, global_chat, and single-project header context cleanly", () => {
    expect(
      resolveInitialStudioTab({
        savedTab: "global_board",
        isMobile: true,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_board");
    expect(
      resolveInitialStudioTab({
        savedTab: "global_chat",
        isMobile: true,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_chat");

    const globalHomeCtx = getMobileHeaderContext({
      activeTab: "global_home",
      projectViewMode: "chat",
      settingsSection: "general",
      projectName: "StarRunner",
      connectionChannel: "local",
      wsStatus: "connected",
    });
    expect(globalHomeCtx.primary).toBe("GameStudio");
    expect(globalHomeCtx.secondary).toBe("全局中心");
    expect(globalHomeCtx.showInspectorTrigger).toBe(false);

    const globalBoardCtx = getMobileHeaderContext({
      activeTab: "global_board",
      projectViewMode: "chat",
      settingsSection: "general",
      projectName: "StarRunner",
      connectionChannel: "local",
      wsStatus: "connected",
    });
    expect(globalBoardCtx.primary).toBe("GameStudio");
    expect(globalBoardCtx.secondary).toBe("全局任务总览");
    expect(globalBoardCtx.showInspectorTrigger).toBe(true);
  });
});
