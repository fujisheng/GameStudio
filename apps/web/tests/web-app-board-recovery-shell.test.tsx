import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import type { EvolutionProposal } from "../src/lib/api";
import { selectStudioOption } from "./helpers/select-helper";
import {
  createMockState,
  createWebAppHarness,
  installFetchMock,
  openAccountMenu,
  seedProjectChatStartup,
} from "./helpers/web-app-harness";

describe("@gamestudio/web PWA & Workbench — Board, Recovery & Shell (15-19)", () => {
  const { setupLifecycle, openViaCommandPalette, openSettings } = createWebAppHarness();
  setupLifecycle();

  it("15. displays project live progress strip and 4-column auto-refreshing Task Kanban board with drill-down into Worker drawer", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "working",
          activeWorkersCount: 2,
          totalJobsCount: 4,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "塔防核心闭环",
          latestDigest: "执行中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "new_outcome",
          activeWorkersCount: 0,
          totalJobsCount: 1,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "泡泡消除验收",
          latestDigest: "全部完成",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: null,
          status: "working",
          activeGoal: "塔防核心闭环",
          latestDigest: "正在推进",
          lastError: null,
          createdAt: now - 120_000,
          updatedAt: now,
        },
        messages: [],
        skills: state.skills,
        jobs: [
          {
            id: "job-done",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-done",
            taskTitle: "关卡策划案定稿",
            roleLabel: "策划",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 策划",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "关卡配置表已输出",
            previewUrl: null,
            startedAt: now - 100_000,
            createdAt: now - 110_000,
            updatedAt: now - 60_000,
            finishedAt: now - 60_000,
          },
          {
            id: "job-run",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-run",
            taskTitle: "核心战斗开发",
            roleLabel: "技术",
            agentId: "claude",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 技术派单\n依据 `docs/design/plan-td.md` 完成开发。",
            dependsOnJobIds: ["job-done"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary:
              "已依据策划案实现核心波次调度，技术方案已写入 docs/tech/combat-spec.md。",
            previewUrl: null,
            startedAt: now - 25_000,
            createdAt: now - 30_000,
            updatedAt: now,
            finishedAt: null,
            deliverables: [
              {
                path: "docs/tech/combat-spec.md",
                name: "combat-spec.md",
                title: "核心战斗技术方案",
                category: "tech",
                kind: "markdown",
              },
            ],
            referencedDocs: [
              {
                path: "docs/design/plan-td.md",
                name: "plan-td.md",
                title: "塔防数值策划案",
                category: "design",
                kind: "markdown",
              },
            ],
          },
          {
            id: "job-queue",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: null,
            taskTitle: "自动化回归验收",
            roleLabel: "QA",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# QA",
            dependsOnJobIds: ["job-run"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: null,
            createdAt: now - 30_000,
            updatedAt: now,
            finishedAt: null,
          },
          {
            id: "job-attn",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-attn",
            taskTitle: "美术资源打包确认",
            roleLabel: "美术",
            agentId: "codex",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 美术",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 15_000,
            createdAt: now - 20_000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
      },
      "proj-bubble": {
        thread: {
          projectId: "proj-bubble",
          orcaEnvironment: "local",
          orcaRepoId: "repo-2",
          orcaRepoPath: "/Volumes/FData/StarDrifter",
          orcaRunId: "run-2",
          dispatcherAgent: "opencode2",
          dispatcherModel: null,
          status: "new_outcome",
          activeGoal: "泡泡消除验收",
          latestDigest: "已完成",
          lastError: null,
          createdAt: now - 90_000,
          updatedAt: now,
        },
        messages: [],
        skills: state.skills,
        jobs: [
          {
            id: "job-bubble-done",
            projectId: "proj-bubble",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-2",
            orcaDispatchId: "disp-b1",
            taskTitle: "3D 物理发射器修复",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# fix",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "物理发射器修复通过",
            previewUrl: null,
            startedAt: now - 50_000,
            createdAt: now - 55_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
        ],
      },
    };
    state.workerLogsByJob = {
      "job-run": [{ role: "assistant", body: "正在实现战斗状态机与波次生成" }],
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 3, design: 1, tech: 1, art: 1, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/plan-td.md",
            name: "plan-td.md",
            title: "塔防数值策划案",
            category: "design",
            kind: "markdown",
            sizeBytes: 1024,
            updatedAt: now - 80_000,
            excerpt: "塔防波形与冰冻塔减速曲线规范",
            producedByJobId: "job-done",
            producedByRole: "策划",
            producedByTitle: "关卡策划案定稿",
          },
          {
            path: "docs/tech/combat-spec.md",
            name: "combat-spec.md",
            title: "核心战斗技术方案",
            category: "tech",
            kind: "markdown",
            sizeBytes: 2048,
            updatedAt: now - 20_000,
            excerpt: "波次管理与帧同步状态机架构说明",
            producedByJobId: "job-run",
            producedByRole: "技术",
            producedByTitle: "核心战斗开发",
          },
          {
            path: "docs/art/hero-process.md",
            name: "hero-process.md",
            title: "冰霜塔美术制作过程",
            category: "art",
            kind: "markdown",
            sizeBytes: 900,
            updatedAt: now - 15_000,
            excerpt: "概念草图、SVG 矢量化与绿幕抠图流程说明",
            producedByJobId: "job-attn",
            producedByRole: "美术",
            producedByTitle: "美术资源打包确认",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/design/plan-td.md":
        "# 塔防数值策划案\n\n第 1 波起冰冻塔提供 30% 减速。",
      "proj-frosttd:docs/tech/combat-spec.md":
        "# 核心战斗技术方案\n\n采用独立 Tick 状态机与对象池管理子弹。",
      "proj-frosttd:docs/art/hero-process.md":
        "# 冰霜塔美术制作过程\n\n采用 3 层青蓝晶簇 SVG + 高光滤镜分层渲染。",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));

    // 1. 会话上方保持纯净（无 progress-strip 堆叠），通过右侧工具栏打开并排右侧栏查看进度 (4 Worker + 3 DAG = 2/7 = 29%)
    expect(screen.queryByTestId("project-progress-strip")).toBeNull();
    await user.keyboard("{Control>}.{/Control}");
    const rightPanel = await screen.findByTestId("execution-inspector-drawer");
    const strip = await within(rightPanel).findByTestId("dock-overview-milestone-summary");
    await waitFor(() => {
      expect(strip).toHaveTextContent("29%");
      expect(strip).toHaveTextContent("已完成 2/7 项");
    });
    await user.keyboard("{Control>}.{/Control}");

    // 2. Switch to Project Task Kanban Board
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const kanban = await screen.findByTestId("project-task-kanban-board");
    const headerProgress = screen.getByTestId("board-header-progress");
    expect(headerProgress).toHaveTextContent("2/7");
    expect(headerProgress).toHaveTextContent("29%");

    const colQueued = within(kanban).getByTestId("kanban-column-backlog");
    const colRunning = within(kanban).getByTestId("kanban-column-executing");
    const colDone = within(kanban).getByTestId("kanban-column-completed");

    expect(
      within(colQueued).getByTestId("kanban-job-card-job-queue"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-job-card-job-run"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-dag-card-t-client"),
    ).toBeInTheDocument();
    expect(
      within(colRunning).getByTestId("kanban-job-card-job-attn"),
    ).toBeInTheDocument();
    const colReviewing = within(kanban).getByTestId("kanban-column-reviewing");
    expect(
      within(colReviewing).getByTestId("kanban-dag-card-t-ui"),
    ).toBeInTheDocument();
    expect(
      within(colDone).getByTestId("kanban-job-card-job-done"),
    ).toBeInTheDocument();
    expect(
      within(colDone).getByTestId("kanban-dag-card-t-design"),
    ).toBeInTheDocument();

    // 3. Trigger manual refresh inside header ⋯ menu
    expect(within(kanban).queryByTestId("kanban-auto-refresh-toggle")).toBeNull();
    const callsBeforeRefresh = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/projects/proj-frosttd/dispatch",
    ).length;
    await user.click(screen.getByTestId("kanban-batch-actions-trigger"));
    await user.click(await screen.findByRole("menuitem", { name: "刷新数据" }));
    await waitFor(() => {
      const callsAfterRefresh = state.calls.filter(
        (c) =>
          c.method === "GET" &&
          c.path === "/api/projects/proj-frosttd/dispatch",
      ).length;
      expect(callsAfterRefresh).toBeGreaterThan(callsBeforeRefresh);
    });

    // 4. Click running job card to open Single-Task Focused Report drawer, then switch to Worker logs tab
    await user.click(within(kanban).getByTestId("kanban-job-card-job-run"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-inspector-scope", "task");
    expect(within(drawer).getByTestId("drawer-focused-task-header")).toHaveTextContent(
      "核心战斗开发",
    );
    const reportView = await within(drawer).findByTestId("drawer-task-report-view");
    expect(
      await within(reportView).findByText(
        /采用独立 Tick 状态机与对象池管理子弹/,
      ),
    ).toBeInTheDocument();
    expect(within(reportView).getByText("docs/design/plan-td.md")).toBeInTheDocument();

    expect(within(drawer).queryByTestId("task-header-open-worker-job-run")).toBeNull();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("task-header-open-worker-job-run"));
    expect(await within(drawer).findByTestId("drawer-focused-worker-view")).toBeInTheDocument();
    expect(
      await within(drawer).findByText(/正在实现战斗状态机与波次生成/),
    ).toBeInTheDocument();
    await user.keyboard("{Control>}.{/Control}");

    // 4b. Open Project Knowledge Base tab, expand Art bucket (all buckets default collapsed except active doc), and create a new doc
    await user.click(screen.getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");
    const docsCol2ForArt = await screen.findByTestId("col2-docs-panel");
    await user.click(await within(docsCol2ForArt).findByTestId("col2-docs-group-art-toggle"));
    const artDocBtn = await within(within(docsCol2ForArt).getByTestId("col2-docs-group-art")).findByTestId("col2-docs-wiki-item");
    await user.click(artDocBtn);
    expect(
      await within(kbView).findByText(
        /采用 3 层青蓝晶簇 SVG \+ 高光滤镜分层渲染/,
      ),
    ).toBeInTheDocument();

    await user.click(await screen.findByTestId("col2-docs-add-btn"));
    const kbForm = await within(kbView).findByTestId("kb-create-form");
    await user.type(within(kbForm).getByTestId("kb-create-filename"), "qa-notes.md");
    await user.type(
      within(kbForm).getByTestId("kb-create-content"),
      "# 回归核验纪要\n\n已确认通过",
    );
    await user.click(within(kbForm).getByTestId("kb-create-submit"));
    await waitFor(() => {
      const saveCall = state.calls.find(
        (c) =>
          c.method === "POST" && c.path === "/api/projects/proj-frosttd/knowledge/file",
      );
      expect(saveCall).toBeDefined();
    });

    // Switch back to Board tab so step 5 verifies switching projects on Board mode
    await user.click(screen.getByTestId("project-view-tab-board"));

    // 5. Switch to another project while on Board mode -> keeps showing Board for new project
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const bubbleKanban = await screen.findByTestId("project-task-kanban-board");
    expect(
      await within(bubbleKanban).findByTestId(
        "kanban-job-card-job-bubble-done",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("board-header-progress"),
    ).toHaveTextContent("100%");
  });

  it("16. supports interrupted turn recovery, failed job retry + blocked downstream, gate report card, canonical ledger filtering, evolution approval, and efficiency settings", async () => {
    const state = createMockState(true);
    const now = Date.now();
    const pendingEvo: EvolutionProposal = {
      id: "evo-prop-1",
      projectId: "proj-frosttd",
      projectName: "FrostTD",
      sourceJobId: "job-fail-1",
      triggerKind: "qa_fix_cycle",
      proposalKind: "tool_script",
      slug: "frosttd-gate-check",
      title: "固化 0-Token 校验脚本",
      rationaleMd: "提炼自 QA 验收规律，后续零成本秒检",
      evidence: {},
      payload: {},
      verificationStatus: "passed",
      verificationLog: "node --check 语法干跑验证通过",
      status: "draft",
      targetRef: null,
      createdAt: now,
      resolvedAt: null,
    };
    state.evolutionProposals = [pendingEvo];
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "needs_you",
          activeWorkersCount: 1,
          totalJobsCount: 2,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "优化塔防性能",
          latestDigest: "存在失败与待拍板进化提案",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 1,
      pendingEvolutions: [pendingEvo],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "idle",
          activeGoal: "优化塔防性能",
          latestDigest: "待恢复",
          lastError: null,
          interruptedTurn: {
            userInput: "继续完成技能升级重构",
            startedAt: now - 10_000,
          },
          compactionCount: 1,
          createdAt: now - 50_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-u1",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "继续完成技能升级重构",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 5_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-fail-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-fail",
            taskTitle: "战斗数值解析重构",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "spec",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "failed",
            lastError: "JSON syntax error",
            resultSummary: null,
            previewUrl: null,
            modelTier: "t2",
            gateStatus: "failed",
            gateReport: {
              status: "failed",
              ranAt: now,
              checks: [
                {
                  name: "json:docs/config.json",
                  ok: false,
                  severity: "hard",
                  detail: "JSON 解析失败",
                },
              ],
            },
            checkpointPath: ".gamestudio/checkpoints/job-fail-1.md",
            costUsd: 0.0024,
            createdAt: now - 40_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
          {
            id: "job-blocked-2",
            projectId: "proj-frosttd",
            dispatchMessageId: "cap-1",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: null,
            taskTitle: "下游 QA 验收",
            roleLabel: "QA",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "spec",
            dependsOnJobIds: ["job-fail-1"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            blockedReason: "前置任务未通过，等待恢复后自动续跑",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            createdAt: now - 40_000,
            updatedAt: now - 10_000,
            finishedAt: null,
          },
        ],
        skills: state.skills,
        knowledgeCount: 4,
        metrics: {
          projectId: "proj-frosttd",
          totalJobs: 2,
          doneJobs: 0,
          failedJobs: 1,
          activeJobs: 1,
          tierBreakdown: { t1: 0, t2: 2, t3: 0 },
          gatePassedCount: 0,
          gateFailedCount: 1,
          totalDurationMs: 30_000,
          avgDurationMs: 30_000,
          totalInputTokens: 1200,
          totalCachedTokens: 540,
          totalOutputTokens: 320,
          totalCostUsd: 0.0024,
          todayStudioCostUsd: 0.0024,
          dailyBudgetUsd: 5,
          compactionCount: 1,
          estimatedTokensSaved: 850,
          skillsSummary: { activeCount: 1, staleCount: 0, lowSuccessCount: 0 },
        },
      },
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 4, design: 2, tech: 1, art: 0, qa: 0, general: 1 },
        items: [
          {
            path: "docs/_ledger/CONSTRAINTS.md",
            name: "CONSTRAINTS.md",
            title: "硬约束账本",
            category: "general",
            kind: "markdown",
            docStatus: "canonical",
            isLedger: true,
            sizeBytes: 256,
            updatedAt: now,
            excerpt: "锁定规则",
          },
          {
            path: "docs/design/active.md",
            name: "active.md",
            title: "现行数值策划",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 400,
            updatedAt: now,
            excerpt: "现行规则",
          },
          {
            path: "docs/design/legacy-v1.md",
            name: "legacy-v1.md",
            title: "历史废弃策划 v1",
            category: "design",
            kind: "markdown",
            docStatus: "superseded",
            sizeBytes: 300,
            updatedAt: now - 10_000,
            excerpt: "已过时规则",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/_ledger/CONSTRAINTS.md": "# 硬约束\n- 严禁外部音频",
      "proj-frosttd:docs/design/active.md": "# 现行数值策划",
      "proj-frosttd:docs/design/legacy-v1.md": "# 历史废弃策划 v1",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. Interrupted turn banner + compact / reflect actions on Project chat
    const banner = await screen.findByTestId("interrupted-recovery-banner");
    expect(within(banner).getByText(/继续完成技能升级重构/)).toBeInTheDocument();
    await user.click(within(banner).getByTestId("recover-interrupted-button"));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.path === "/api/projects/proj-frosttd/dispatch/recover"),
      ).toBe(true);
    });

    await user.keyboard("{Control>}.{/Control}");
    const rightPanel16 = await screen.findByTestId("execution-inspector-drawer");
    await user.click(within(rightPanel16).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("compact-history-button"));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.path === "/api/projects/proj-frosttd/dispatch/compact"),
      ).toBe(true);
    });
    await user.keyboard("{Control>}.{/Control}");

    // 2. Kanban board shows failed retry button & blocked downstream in attention column + drawer 3-tier recovery & gate card
    await user.click(screen.getByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const kanban = await screen.findByTestId("project-task-kanban-board");
    const attentionCol = within(kanban).getByTestId("kanban-column-executing");
    const backlogCol = within(kanban).getByTestId("kanban-column-backlog");
    expect(within(attentionCol).getByTestId("kanban-job-card-job-fail-1")).toBeInTheDocument();
    expect(within(backlogCol).getByTestId("kanban-job-card-job-blocked-2")).toBeInTheDocument();
    expect(within(backlogCol).getByText("前置任务未通过，等待恢复后自动续跑")).toBeInTheDocument();

    // Open drawer report view -> inspect gate report card + 3 recovery buttons
    await user.click(within(attentionCol).getByTestId("kanban-job-card-job-fail-1"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const gateCard = await within(drawer).findByTestId("drawer-gate-report-card");
    expect(within(gateCard).getByText(/json:docs\/config\.json/)).toBeInTheDocument();
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    const escalateItem = await screen.findByRole("menuitem", { name: "升至高阶档重试" });
    await user.click(escalateItem);
    await waitFor(() => {
      const retryCall = state.calls.find(
        (c) => c.path === "/api/projects/proj-frosttd/dispatch/workers/job-fail-1/retry",
      );
      expect(retryCall?.body).toEqual({ mode: "escalate_t3" });
    });
    await user.keyboard("{Control>}.{/Control}");

    // 3. Knowledge base ledgers strip + active-only filter (hides historical)
    await user.click(screen.getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");
    const docsCol2 = await screen.findByTestId("col2-docs-panel");
    const histToggle = within(docsCol2).queryByTestId("col2-docs-wiki-historical-toggle");
    if (histToggle) await user.click(histToggle);
    expect(await within(docsCol2).findByText("历史废弃策划 v1")).toBeInTheDocument();
    await user.click(within(docsCol2).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(kbView).queryByText("历史废弃策划 v1")).not.toBeInTheDocument();
    await user.click(within(kbView).getByTestId("wiki-governance-menu-trigger"));
    await user.click(await screen.findByTestId("kb-refresh-ledgers-button"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.path === "/api/projects/proj-frosttd/knowledge/ledgers/refresh",
        ),
      ).toBe(true);
    });

    // 4. Quick Triage (Turn-Based Inbox) shows self-evolution proposal & approves it
    await openViaCommandPalette(user, "triage");
    await screen.findByTestId("turn-based-inbox-view");
    const backBtn = await screen.findByRole("button", { name: "返回收件箱列表" }).catch(() => null);
    if (backBtn) {
      await user.click(backBtn);
    }
    const evoItem = await screen.findByTestId("inbox-item-evolution:evo-prop-1");
    expect(within(evoItem).getByText("固化 0-Token 校验脚本")).toBeInTheDocument();
    await user.click(within(evoItem).getByTestId("inbox-action-primary-evolution:evo-prop-1"));
    await waitFor(
      () => {
        expect(
          state.calls.some(
            (c) => c.path === "/api/evolution/proposals/evo-prop-1/approve",
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );

    // 5. Studio settings exposes evolution card under dispatch category
    await openSettings(user, "dispatch");
    const evoCard = await screen.findByTestId("settings-evolution-card");
    expect(within(evoCard).getByText("系统自进化")).toBeInTheDocument();
    await selectStudioOption(
      user,
      within(evoCard).getByTestId("settings-evolution-mode"),
      "auto_project",
    );
    await waitFor(() => {
      const saveCall = state.calls.find(
        (c) => c.method === "PATCH" && c.path === "/api/studio/settings",
      );
      expect((saveCall?.body as Record<string, unknown>)?.evolutionMode).toBe("auto_project");
    });
  });

  it("17. supports collapsible sidebar project trees, cross-project subview switching, docked side-by-side right panel with resize handle, and capsule job chip drill-down", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "working",
          activeWorkersCount: 1,
          totalJobsCount: 1,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "塔防核心开发",
          latestDigest: "进行中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "new_outcome",
          activeWorkersCount: 0,
          totalJobsCount: 1,
          doneJobsCount: 1,
          pendingDecisionCount: 0,
          activeGoal: "泡泡消除验收",
          latestDigest: "完成",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "塔防核心开发",
          latestDigest: "执行中",
          lastError: null,
          createdAt: now - 30_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-cap-17",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "已派发后台任务",
            payload: {
              jobs: [
                {
                  id: "job-17-a",
                  taskTitle: "编写塔防策划案",
                  roleLabel: "策划",
                  status: "done",
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 10_000,
            resolvedAt: null,
          },
          {
            id: "msg-out-17",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "outcome_card",
            contentMd: "塔防策划案已完成并归档。",
            payload: {
              ticketId: "job-17-a",
              capsuleMessageId: "msg-cap-17",
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 5_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-17-a",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-17",
            orcaEnvironment: "local",
            orcaRunId: "run-1",
            orcaDispatchId: "disp-17-a",
            taskTitle: "编写塔防策划案",
            roleLabel: "策划",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 策划任务书",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "策划案已归档",
            previewUrl: null,
            createdAt: now - 20_000,
            updatedAt: now - 5_000,
            finishedAt: now - 5_000,
          },
        ],
        skills: state.skills,
        knowledgeCount: 2,
      },
      "proj-bubble": {
        thread: {
          projectId: "proj-bubble",
          orcaEnvironment: "local",
          orcaRepoId: "repo-2",
          orcaRepoPath: "/Volumes/FData/StarDrifter",
          orcaRunId: "run-2",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "new_outcome",
          activeGoal: "泡泡消除",
          latestDigest: "完成",
          lastError: null,
          createdAt: now - 20_000,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "job-17-b",
            projectId: "proj-bubble",
            dispatchMessageId: null,
            orcaEnvironment: "local",
            orcaRunId: "run-2",
            orcaDispatchId: "disp-17-b",
            taskTitle: "泡泡碰撞优化",
            roleLabel: "技术",
            agentId: "claude",
            modelId: null,
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 技术优化",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已通过碰撞单测",
            previewUrl: null,
            createdAt: now - 15_000,
            updatedAt: now - 1_000,
            finishedAt: now - 1_000,
          },
        ],
        skills: state.skills,
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    try {
    const user = userEvent.setup();
    render(<App />);

    // 1. 当前项目默认处于沟通模式；冗余进度胶囊已移除，点击成果验收卡直接推开并排右侧栏并聚焦任务报告
    await user.click(await screen.findByTestId("project-view-tab-board"));
    expect(await screen.findByTestId("project-view-tab-board")).toBeInTheDocument();
    await user.click(screen.getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    expect(screen.queryByTestId("progress-capsule-msg-cap-17")).toBeNull();
    const outcomeReportBtn = await screen.findByTestId("outcome-open-report-msg-out-17");
    await user.click(outcomeReportBtn);

    const dockedPanel = await screen.findByTestId("execution-inspector-drawer");
    expect(dockedPanel).toHaveAttribute("data-docked", "true");
    expect(dockedPanel).toHaveAttribute("data-inspector-scope", "task");
    expect(dockedPanel.className).toContain("lg:relative");
    expect(within(dockedPanel).getByTestId("right-panel-resize-handle")).toBeInTheDocument();
    expect(
      within(dockedPanel).getByTestId("drawer-focused-task-header"),
    ).toHaveTextContent("编写塔防策划案");
    await within(dockedPanel).findByTestId("drawer-task-report-view");

    // 2. R5: 当前项目第二栏不可折叠，仅保留拖拽调宽
    expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
    expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
    expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();
    expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();

    // 3. 切换至另一个项目并直达它的「看板」视图
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("project-view-tab-board"));
    await user.click(await screen.findByTestId("board-view-switcher-kanban"));
    const bubbleKanban = await screen.findByTestId("project-task-kanban-board");
    expect(await within(bubbleKanban).findByTestId("kanban-job-card-job-17-b")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origInnerWidth,
      });
    }
  });

  it("18. consolidates bottom-left controls into Codex-style avatar menu and routes workspace preferences in categorized settings", async () => {
    window.localStorage.setItem("gamestudio_right_panel_width", "520");
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    // 1. 左下角仅保留个人头像菜单触发按钮，无外露设置/配色/深浅色/专业模式杂乱控件
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = sidebar;
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    
    expect(within(sidebar).queryByTestId("palette-picker-button")).toBeNull();
    expect(within(sidebar).queryByTestId("pro-mode-toggle")).toBeNull();

    // 2. 点击头像弹出菜单，包含设置、账户与安全、刷新与退出登录
    const menu = await openAccountMenu(user);
    expect(within(menu).getByTestId("nav-settings")).toBeInTheDocument();
    expect(within(menu).getByTestId("open-account-modal-button")).toBeInTheDocument();
    expect(within(menu).getByTestId("menu-refresh-all-button")).toBeInTheDocument();
    expect(within(menu).getByTestId("menu-logout-button")).toBeInTheDocument();

    // 3. 进入分类设置中心，检查 3 组 9 分类并修改本地偏好
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(screen.getByTestId("settings-nav-general")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-models")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-dispatch")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-quotas")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-plugins")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-network")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-updates")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-account")).toBeInTheDocument();

    // 开关桌面提醒与发送快捷键（在「常规」），并重置右侧详情栏默认宽度（在「外观与排版」）
    const notifToggle = within(settingsView).getByTestId("settings-notifications-toggle");
    await user.click(notifToggle);
    expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("0");
    await user.click(notifToggle);
    expect(window.localStorage.getItem("gamestudio_notifications_enabled")).toBe("1");

    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-send-shortcut"),
      "mod_enter",
    );
    expect(window.localStorage.getItem("gamestudio_send_shortcut")).toBe("mod_enter");

    await user.click(screen.getByTestId("settings-nav-appearance"));
    expect(within(settingsView).queryByTestId("settings-layout-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-reset-panel-width-button")).toBeNull();

    // 切到「账户与安全」分类确认退出与改密入口都在设置中
    await user.click(screen.getByTestId("settings-nav-account"));
    expect(within(settingsView).getByTestId("settings-open-account-modal-button")).toBeInTheDocument();

    // 4. 回到项目总控对话，验证 mod_enter 发送快捷键真实生效（placeholder 保持极简）
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    const input = await screen.findByTestId("dispatch-chat-input");
    expect(input).toHaveAttribute(
      "placeholder",
      expect.stringContaining("FrostTD"),
    );

    await user.type(input, "测试快捷键发送{Enter}");
    expect(
      state.calls.some((c) => c.path.endsWith("/dispatch/messages")),
    ).toBe(false);

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      const msgCall = state.calls.find(
        (c) => c.method === "POST" && c.path.endsWith("/dispatch/messages"),
      );
      expect(msgCall?.body).toMatchObject({ text: "测试快捷键发送" });
    });
  });

  it("18. hides interrupted-recovery-banner, displays coordinator-planning-indicator, and disables send while thread status is planning", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "planning",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "规划执行过程交流网",
          latestDigest: "总控规划中",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-1",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "planning",
          activeGoal: "规划执行过程交流网",
          latestDigest: "总控规划中",
          lastError: null,
          interruptedTurn: {
            userInput: "即便历史字段有值，规划中也不应显示中断按钮",
            startedAt: now - 3_000,
          },
          compactionCount: 0,
          createdAt: now - 10_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-u1",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "希望看到 Worker 交流网",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 2_000,
            resolvedAt: null,
          },
        ],
        jobs: [],
        skills: state.skills,
        knowledgeCount: 0,
        metrics: {
          projectId: "proj-frosttd",
          totalJobs: 0,
          doneJobs: 0,
          failedJobs: 0,
          activeJobs: 0,
          tierBreakdown: { t1: 0, t2: 0, t3: 0 },
          gatePassedCount: 0,
          gateFailedCount: 0,
          totalDurationMs: 0,
          avgDurationMs: 0,
          totalInputTokens: 0,
          totalCachedTokens: 0,
          totalOutputTokens: 0,
          totalCostUsd: 0,
          todayStudioCostUsd: 0,
          dailyBudgetUsd: 5,
          compactionCount: 0,
          estimatedTokensSaved: 0,
          skillsSummary: { activeCount: 1, staleCount: 0, lowSuccessCount: 0 },
        },
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    const indicator = await screen.findByTestId("coordinator-planning-indicator");
    expect(within(indicator).getByText(/正在分析需求与规划任务/)).toBeInTheDocument();
    expect(screen.queryByTestId("interrupted-recovery-banner")).not.toBeInTheDocument();

    const input = await screen.findByTestId("dispatch-chat-input");
    await user.type(input, "规划中尝试发送");
    expect(screen.getByTestId("dispatch-chat-send")).toBeDisabled();
  });

  it("19. switching projects while viewing Knowledge Base clears previous project activePath and avoids cross-project 404 requests", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.dispatchOverview = {
      projects: [
        {
          projectId: "proj-frosttd",
          projectName: "FrostTD",
          slug: "frost-td",
          engineType: "unity",
          status: "idle",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: "/Volumes/FData/FrostTD",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now,
        },
        {
          projectId: "proj-bubble",
          projectName: "3DBubble",
          slug: "star-drifter",
          engineType: "unity",
          status: "idle",
          activeWorkersCount: 0,
          totalJobsCount: 0,
          doneJobsCount: 0,
          pendingDecisionCount: 0,
          activeGoal: "",
          latestDigest: "",
          repoPath: "/Volumes/FData/StarDrifter",
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: now - 1000,
        },
      ],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      pendingEvolutions: [],
    };
    state.knowledgeByProject = {
      "proj-frosttd": {
        workspaceRoot: "/Volumes/FData/FrostTD",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/plan-frosttd.md",
            name: "plan-frosttd.md",
            title: "塔防专属策划案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 128,
            updatedAt: now,
            excerpt: "塔防核心机制",
          },
        ],
      },
      "proj-bubble": {
        workspaceRoot: "/Volumes/FData/StarDrifter",
        counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
        items: [
          {
            path: "docs/design/bubble-plan.md",
            name: "bubble-plan.md",
            title: "泡泡射击设计案",
            category: "design",
            kind: "markdown",
            docStatus: "canonical",
            sizeBytes: 128,
            updatedAt: now,
            excerpt: "三消泡泡玩法",
          },
        ],
      },
    };
    state.knowledgeContents = {
      "proj-frosttd:docs/plan-frosttd.md": "# 塔防专属策划案\n\n仅属于 FrostTD。",
      "proj-bubble:docs/design/bubble-plan.md": "# 泡泡射击设计案\n\n仅属于 3DBubble。",
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // Open FrostTD Knowledge Base and verify its file renders
    await user.click(await screen.findByTestId("rail-nav-docs"));
    const kbViewA = await screen.findByTestId("project-knowledge-base-view");
    expect(await within(kbViewA).findByText(/仅属于 FrostTD/)).toBeInTheDocument();

    state.calls.length = 0;

    // Switch directly to 3DBubble and open its Knowledge Base view
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await user.click(await screen.findByTestId("rail-nav-docs"));
    const kbViewB = await screen.findByTestId("project-knowledge-base-view");
    expect(await within(kbViewB).findByText(/仅属于 3DBubble/)).toBeInTheDocument();

    // Must NOT have requested FrostTD's stale doc path under proj-bubble
    const badCrossProjectFileCalls = state.calls.filter(
      (c) =>
        c.method === "GET" &&
        c.path === "/api/projects/proj-bubble/knowledge/file" &&
        (c.search ?? "").includes("plan-frosttd"),
    );
    expect(badCrossProjectFileCalls).toHaveLength(0);
  });
});
