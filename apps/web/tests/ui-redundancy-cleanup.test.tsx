import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CapabilityDoctorReport,
  Skill,
  SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import type {
  ProjectExecutionTrace,
  ProjectTaskReportsResponse,
  WorkerJob,
} from "../src/lib/api";
import { api } from "../src/lib/api";
import { deriveTurnExecutionStatus } from "../src/lib/dispatch-turn-status";
import { getIndicatorSummaryText } from "../src/lib/subscription-usage-ui";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { App } from "../src/App";

function makeMultiWindowUsage(): SubscriptionUsageSummary {
  const now = 1_765_000_000_000;
  return {
    generatedAt: now,
    dailyBudgetUsd: 10,
    overall: {
      level: "elevated",
      label: "偏高",
      ratio: 0.72,
      percent: 72,
      enabledCount: 3,
      measurableCount: 3,
      unavailableCount: 0,
      bottleneckId: "antigravity",
      bottleneckName: "Antigravity ACP",
      totalTodayRuns: 10,
      totalActiveRuns: 1,
      totalTodayTokens: 18_500,
      totalTodayCostUsd: 3.6,
    },
    items: [
      {
        id: "antigravity",
        providerId: "antigravity",
        displayName: "Antigravity ACP",
        planLabel: "Antigravity Pro",
        kind: "provider",
        enabled: true,
        available: true,
        roles: ["worker"],
        activeModel: "gemini-3-pro",
        modelsCount: 2,
        version: "1.5.25",
        quota: {
          availability: "available",
          source: "cli_probe",
          unit: "percent",
          used: 72,
          limit: 100,
          remaining: 28,
          ratio: 0.72,
          percent: 72,
          level: "elevated",
          levelLabel: "偏高",
          resetCycle: "weekly",
          resetAt: now + 48 * 3600 * 1000,
          note: null,
          windows: [
            {
              id: "gemini-weekly",
              label: "Gemini · 每周",
              group: "Gemini",
              resetCycle: "weekly",
              usedPercent: 72,
              remainingPercent: 28,
              level: "elevated",
              levelLabel: "偏高",
              resetAt: now + 48 * 3600 * 1000,
            },
            {
              id: "gemini-5h",
              label: "Gemini · 5小时",
              group: "Gemini",
              resetCycle: "rolling_5h",
              usedPercent: 1,
              remainingPercent: 99,
              level: "plenty",
              levelLabel: "充裕",
              resetAt: now + 4 * 3600 * 1000,
            },
          ],
        },
        localUsage: {
          todayRuns: 6,
          cycleRuns: 18,
          activeRuns: 1,
          todayTokens: 12_000,
          cycleTokens: 54_000,
          todayCostUsd: 2.6,
          cycleCostUsd: 6.4,
          lastUsedAt: now - 30_000,
        },
        error: null,
      },
      {
        id: "opencode2",
        providerId: "opencode2",
        displayName: "OpenCode ACP",
        planLabel: "OpenCode Go",
        kind: "provider",
        enabled: true,
        available: true,
        roles: ["coordinator"],
        activeModel: "opencode-go/glm-5.3-flash",
        modelsCount: 4,
        version: "2.1.0",
        quota: {
          availability: "available",
          source: "provider_api",
          unit: "usd",
          used: 4.5,
          limit: 20,
          remaining: 15.5,
          ratio: 0.225,
          percent: 23,
          level: "plenty",
          levelLabel: "充裕",
          resetCycle: "monthly",
          resetAt: now + 10 * 24 * 3600 * 1000,
          note: null,
        },
        localUsage: {
          todayRuns: 4,
          cycleRuns: 12,
          activeRuns: 0,
          todayTokens: 6500,
          cycleTokens: 42_000,
          todayCostUsd: 1.0,
          cycleCostUsd: 4.5,
          lastUsedAt: now - 120_000,
        },
        error: null,
      },
      {
        id: "claude",
        providerId: "claude",
        displayName: "Claude Code",
        planLabel: "Max",
        kind: "provider",
        enabled: true,
        available: true,
        roles: ["worker"],
        activeModel: "claude-opus-4",
        modelsCount: 2,
        version: "1.0.0",
        quota: {
          availability: "available",
          source: "provider_api",
          unit: "percent",
          used: 92,
          limit: 100,
          remaining: 8,
          ratio: 0.92,
          percent: 92,
          level: "critical",
          levelLabel: "接近上限",
          resetCycle: "daily",
          resetAt: now + 3 * 3600 * 1000,
          note: null,
        },
        localUsage: {
          todayRuns: 0,
          cycleRuns: 0,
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
  };
}

function makeWorkerJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  const now = Date.now();
  return {
    id: overrides.id ?? "job-1",
    projectId: "proj-1",
    dispatchMessageId: "msg-cap-1",
    orcaDispatchId: null,
    roleLabel: "程序",
    taskTitle: overrides.taskTitle ?? "核心战斗优化",
    specMd: "",
    status: overrides.status ?? "running",
    agentId: "antigravity",
    modelId: "gemini-3-pro",
    effectiveModelLabel: "gemini-3-pro",
    modelTier: "t2",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    dependsOnJobIds: [],
    referencedDocs: [],
    deliverables: [],
    createdAt: now - 60_000,
    startedAt: now - 30_000,
    updatedAt: now,
    finishedAt: null,
    ...overrides,
  };
}

describe("UI Redundancy Cleanup — single-perspective, zero complementary/duplicate metrics", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. SubscriptionQuotaEntry eliminates remaining+used duplication across trigger, multi-window rows, single-quota cards, and summary strip", () => {
    const usage = makeMultiWindowUsage();

    // Trigger summary text reports range status only — no complementary used % contradicting remaining chips
    expect(getIndicatorSummaryText(usage, false, null)).toBe("偏高");

    const { rerender } = render(
      <SubscriptionQuotaEntry
        usage={usage}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId("subscription-quota-trigger");
    // Trigger renders a calm icon-only CD dial (remaining ratio 0.28), never duplicate text/percent clutter
    expect(trigger.textContent?.trim()).toBe("");
    expect(within(trigger).queryByText(/72%/)).toBeNull();
    expect(within(trigger).getByTestId("subscription-quota-dial")).toHaveAttribute(
      "data-remaining-ratio",
      "0.28",
    );

    const popover = screen.getByTestId("subscription-quota-popover");

    // Multi-window card: shows "剩 28%" / "剩 99%", NEVER complementary "已用 72%" / "已用 1%"
    const agyCard = within(popover).getByTestId("quota-item-antigravity");
    expect(within(agyCard).getByText("剩 28%")).toBeInTheDocument();
    expect(within(agyCard).getByText("剩 99%")).toBeInTheDocument();
    expect(within(agyCard).queryByText(/已用/)).toBeNull();

    // Single measurable USD card: remaining shown ONCE in header, ceiling shown under bar, NEVER "已用"
    const ocCard = within(popover).getByTestId("quota-item-opencode2");
    expect(within(ocCard).getByTestId("quota-item-remaining-opencode2")).toHaveTextContent(
      "剩余 $15.50",
    );
    expect(within(ocCard).getByText(/周期上限 \$20\.00/)).toBeInTheDocument();
    expect(within(ocCard).getAllByText(/\$15\.50/)).toHaveLength(1);
    expect(within(ocCard).queryByText(/已用/)).toBeNull();

    // Single measurable percent card: remaining shown once, NEVER "已用 92%" or redundant "100%"
    const claudeCard = within(popover).getByTestId("quota-item-claude");
    expect(within(claudeCard).getByTestId("quota-item-remaining-claude")).toHaveTextContent(
      "剩余 8%",
    );
    expect(within(claudeCard).queryByText(/已用/)).toBeNull();
    expect(within(claudeCard).queryByText(/周期上限/)).toBeNull();

    // Summary strip omits duplicate "最紧剩余" (first card already shows tightest item)
    const strip = within(popover).getByTestId("quota-popover-summary-strip");
    expect(within(strip).queryByText("最紧剩余")).toBeNull();
    expect(within(strip).getByText("今日调用")).toBeInTheDocument();
    expect(within(strip).getByText("今日消耗")).toBeInTheDocument();

    // Popover header subtitle does not repeat "最紧：xxx"
    expect(within(popover).queryByText(/最紧：/)).toBeNull();

    // When only 1 subscription item exists, summary strip is omitted so today stats are not duplicated with the single card footer
    const singleUsage: SubscriptionUsageSummary = {
      ...usage,
      overall: {
        ...usage.overall,
        enabledCount: 1,
        measurableCount: 1,
      },
      items: [usage.items[1]!],
    };
    rerender(
      <SubscriptionQuotaEntry
        usage={singleUsage}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    expect(
      within(screen.getByTestId("subscription-quota-popover")).queryByTestId(
        "quota-popover-summary-strip",
      ),
    ).toBeNull();
  });

  it("2. ProjectTaskKanbanBoard removes duplicate 4-lane legend, duplicate active status pill, duplicate stale pill, and duplicate folded-done counts", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const staleCreated = now - 72 * 3600 * 1000;
    const jobs: WorkerJob[] = [
      makeWorkerJob({ id: "job-run", status: "running", taskTitle: "执行中任务" }),
      makeWorkerJob({
        id: "job-stale",
        status: "failed",
        taskTitle: "过期失败任务",
        createdAt: staleCreated,
        updatedAt: staleCreated,
      }),
      ...Array.from({ length: 10 }, (_, idx) =>
        makeWorkerJob({
          id: `job-done-${idx}`,
          status: "done",
          taskTitle: `完成项 ${idx + 1}`,
          finishedAt: now - idx * 60_000,
        }),
      ),
    ];

    render(
      <ProjectTaskKanbanBoard
        projectName="NeonArena"
        jobs={jobs}
        dagTasks={[]}
        archivedJobsCount={2}
        threadStatus="working"
        loading={false}
        autoRefresh={true}
        onToggleAutoRefresh={vi.fn()}
        refreshIntervalSec={5}
        lastUpdatedAt={now}
        onRefreshNow={vi.fn()}
        onSelectJob={vi.fn()}
        onLoadArchivedItems={vi.fn().mockResolvedValue({ jobs: [], dagTasks: [] })}
        onBackToChat={vi.fn()}
      />,
    );

    const summary = screen.getByTestId("project-kanban-summary");
    // No duplicate 4-column legend text inside summary (each column header already displays its count)
    expect(within(summary).queryByText(/待执行 0/)).toBeNull();
    expect(within(summary).queryByText(/待确认\/受阻 1/)).toBeNull();

    // When active workers exist, show the interactive Worker button without duplicate static "实时推进中" badge
    expect(within(summary).getByTestId("kanban-active-workers-toggle")).toHaveTextContent(
      "1 个 Worker 执行中",
    );
    expect(within(summary).queryByText("实时推进中")).toBeNull();

    // Stale count appears in the filter tab, NOT duplicated as an extra static pill in header
    expect(within(summary).queryByTestId("kanban-summary-stale-pill")).toBeNull();
    expect(within(summary).getByTestId("kanban-filter-stale")).toHaveTextContent("已过期");

    // Expanding active workers panel does not repeat "(1)" in panel heading
    await user.click(within(summary).getByTestId("kanban-active-workers-toggle"));
    const workersPanel = screen.getByTestId("kanban-active-workers-panel");
    expect(within(workersPanel).getByText("当前执行中的 Worker")).toBeInTheDocument();
    expect(within(workersPanel).queryByText(/当前执行中的 Worker（/)).toBeNull();

    // Completed column shows top 5 newest items directly + frameless expand-more button with remaining count
    const doneCol = screen.getByTestId("kanban-column-completed");
    expect(within(doneCol).queryByTestId("kanban-done-folded-summary")).toBeNull();
    expect(within(doneCol).getAllByTestId(/^kanban-job-card-/).length).toBe(5);
    expect(within(doneCol).getByTestId("kanban-done-expand-button")).toHaveTextContent(
      "展开查看更多（还有 5 项）",
    );
  });

  it("3. TurnExecutionStatusCard & deriveTurnExecutionStatus eliminate duplicated stageLabel prefix in headline and duplicated model in detail", () => {
    const now = 1_765_000_000_000;
    const planning = deriveTurnExecutionStatus({
      thread: {
        projectId: "p1",
        status: "planning",
        activeGoal: "优化界面",
        dispatcherAgent: "opencode2",
        dispatcherModel: "glm-5",
        updatedAt: now - 2000,
      } as never,
      messages: [],
      jobs: [],
      nowMs: now,
      activeAgent: "opencode2",
      effectiveModelLabel: "glm-5",
    });
    expect(planning).not.toBeNull();
    expect(planning!.stageLabel).toBe("进行中");
    expect(planning!.headline).not.toContain("进行中");
    expect(planning!.detail).not.toContain("opencode2");
    expect(planning!.detail).not.toContain("glm-5");

    const completed = deriveTurnExecutionStatus({
      thread: {
        projectId: "p1",
        status: "new_outcome",
        activeGoal: "优化界面",
        updatedAt: now - 1000,
      } as never,
      messages: [],
      jobs: [],
      nowMs: now,
      activeAgent: "opencode2",
      effectiveModelLabel: "glm-5",
    });
    expect(completed).not.toBeNull();
    expect(completed!.stageLabel).toBe("已完成");
    expect(completed!.headline).not.toBe("已完成");

    render(
      <TurnExecutionStatusCard
        status={planning!}
        activeAgent="opencode2"
        effectiveModelLabel="glm-5"
      />,
    );
    const card = screen.getByTestId("message-execution-status");
    expect(within(card).getAllByText(/进行中/)).toHaveLength(1);
    expect(within(card).getAllByText(/opencode2 · glm-5/)).toHaveLength(1);
  });

  it("4. ExecutionTraceNetworkView avoids redundant N/N step count when unfiltered, and WorkerLiveChatPanel hides duplicate header context in task-focused mode", () => {
    const trace: ProjectExecutionTrace = {
      projectId: "p1",
      selectedBatchId: "b1",
      batches: [],
      coordinator: {
        agentId: "opencode2",
        modelId: "glm-5",
        effectiveModelLabel: "glm-5",
        modelSource: "studio_setting",
        status: "idle",
      },
      nodes: [],
      edges: [],
      steps: [
        {
          id: "s1",
          seq: 1,
          kind: "user_request",
          actorRole: "制作人",
          fromNodeId: "user",
          toNodeId: "coordinator",
          capsuleMessageId: null,
          jobId: null,
          agentId: "opencode2",
          modelId: "glm-5",
          effectiveModelLabel: "glm-5",
          modelTier: null,
          status: "done",
          title: "发起任务",
          detailMd: "",
          timestamp: 1_765_000_000_000,
          source: "persisted",
        },
        {
          id: "s2",
          seq: 2,
          kind: "worker_completed",
          actorRole: "程序",
          fromNodeId: "worker:j1",
          toNodeId: "coordinator",
          capsuleMessageId: null,
          jobId: "j1",
          agentId: "antigravity",
          modelId: "gemini-3-pro",
          effectiveModelLabel: "gemini-3-pro",
          modelTier: "t2",
          status: "done",
          title: "完成任务",
          detailMd: "",
          timestamp: 1_765_000_005_000,
          source: "persisted",
        },
      ],
    };

    render(
      <ExecutionTraceNetworkView
        trace={trace}
        loading={false}
        error={null}
        scope="latest"
        selectedBatchId="b1"
        onSelectBatch={vi.fn()}
        onRefresh={vi.fn()}
        onOpenJobReport={vi.fn()}
        onOpenJobLogs={vi.fn()}
      />,
    );
    const traceView = screen.getByTestId("execution-trace-view");
    expect(within(traceView).getByText("2 步")).toBeInTheDocument();
    expect(within(traceView).queryByText("2 / 2 步")).toBeNull();

    render(
      <WorkerLiveChatPanel
        taskTitle="重复标题检测任务"
        roleLabel="程序"
        jobStatus="running"
        entries={[]}
        rawLogs={[]}
        loading={false}
        showRawLogs={false}
        onToggleRawLogs={vi.fn()}
        onRefresh={vi.fn()}
        liveActivity={{
          phase: "thinking",
          currentToolTitle: null,
          lastEventAt: Date.now(),
          phaseStartedAt: Date.now() - 2000,
          toolCallCount: 2,
          consecutiveFailureStreak: 0,
        }}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={false}
        draftText=""
        onDraftChange={vi.fn()}
        interruptMode={false}
        onInterruptModeChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
        hideHeaderContext={true}
      />,
    );
    const livePanel = screen.getByTestId("worker-live-chat-panel");
    expect(within(livePanel).queryByText(/重复标题检测任务/)).toBeNull();
    expect(within(livePanel).queryByTestId("worker-chat-live-phase")).toBeNull();
  });

  it("5. MobileNavDrawer shows connection channel once and avoids repeating theme state in subtitle", () => {
    render(
      <MobileNavDrawer
        open={true}
        onClose={vi.fn()}
        activeTab="global_home"
        projectViewMode="chat"
        effectiveProjectId={null}
        projects={[]}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={0}
        connectionLabel="内网 · 在线"
        canManageProjects={true}
        refreshingRuntime={false}
        isProjectOutcomeUnread={() => false}
        isProjectSubviewUnread={() => false}
        markProjectOutcomeSeen={vi.fn()}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={vi.fn()}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        displayInitial="制"
        username="producer"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        accountMenuOpen={true}
        onAccountMenuOpenChange={vi.fn()}
        quotaPopoverOpen={false}
        onQuotaPopoverOpenChange={vi.fn()}
        subscriptionUsage={null}
        subscriptionUsageLoading={false}
        subscriptionUsageError={null}
        onRefreshSubscriptionUsage={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    const drawer = screen.getByTestId("mobile-nav-drawer");
    expect(within(drawer).getAllByText("内网 · 在线")).toHaveLength(1);
    expect(within(drawer).queryByText(/当前：深色主题/)).toBeNull();
  });

  it("6. Full AppShell integration verifies deduplicated sidebar tree, Settings, Capabilities, Wiki, Task Reports, and Execution Inspector", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    Element.prototype.scrollIntoView = vi.fn();
    class StubWebSocket {
      readyState = 1;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.(new Event("open")));
      }
      send() {}
      close() {}
    }
    vi.stubGlobal("WebSocket", StubWebSocket as unknown as typeof WebSocket);

    const usage = makeMultiWindowUsage();
    const now = Date.now();
    const project = {
      id: "proj-1",
      slug: "neon-td",
      name: "NeonTD",
      description: "塔防原型",
      engineType: "web",
      status: "active",
      priority: 80,
      defaultWorkspaceMode: "worktree",
      createdAt: now - 10_000,
      updatedAt: now,
    };
    const jobs: WorkerJob[] = [
      makeWorkerJob({ id: "job-active-1", status: "running", taskTitle: "战斗手感调优" }),
      ...Array.from({ length: 6 }, (_, i) =>
        makeWorkerJob({
          id: `job-done-${i}`,
          status: "done",
          taskTitle: `历史任务 ${i + 1}`,
          finishedAt: now - (i + 1) * 60_000,
        }),
      ),
    ];
    const mockSkills: Skill[] = [
      {
        id: "sk-proj-1",
        slug: "neon-rules",
        scope: "project",
        projectId: "proj-1",
        name: "项目美术规范",
        description: "项目专属规范",
        version: 1,
        contentMd: "# 规范",
        bundlePath: null,
        contentHash: "h1",
        requiredTools: [],
        requiredLocks: [],
        category: "art",
        preferredAgentId: null,
        engines: ["web"],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "sk-studio-1",
        slug: "studio-proto",
        scope: "studio",
        projectId: null,
        name: "通用原型能力",
        description: "跨项目复用",
        version: 1,
        contentMd: "# 通用",
        bundlePath: null,
        contentHash: "h2",
        requiredTools: [],
        requiredLocks: [],
        category: "engineering",
        preferredAgentId: null,
        engines: ["web"],
        createdAt: now,
        updatedAt: now,
      },
    ];
    const taskReportsRes: ProjectTaskReportsResponse = {
      summary: {
        totalTasks: 5,
        completedTasks: 4,
        runningTasks: 1,
        attentionTasks: 0,
        structuredReportsCount: 3,
        synthesizedReportsCount: 2,
        coveragePercent: 60,
        totalDecisionsCount: 7,
        totalTechChoicesCount: 4,
        totalProcessArtifactsCount: 2,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [
        {
          taskId: "rep-unlinked-1",
          projectId: "proj-1",
          title: "独立测试交付报告",
          roleLabel: "程序",
          status: "done",
          source: "synthesized",
          agentId: "antigravity",
          modelId: null,
          modelTier: null,
          attemptNo: 1,
          branchName: null,
          mergeCommitSha: null,
          durationMs: 1200,
          executiveSummary: "已完成独立交付。",
          decisions: [],
          technicalChoices: [],
          architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
          implementation: { approach: "", steps: [], changedFiles: [] },
          outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
          gateReport: null,
          processArtifacts: [],
          wikiDocsUpdated: [],
          completeness: { score: 3, total: 5, missingSections: [] },
          reportMdPath: ".gamestudio/task-reports/rep-unlinked-1.md",
          markdownContent: "# 独立测试交付报告",
          createdAt: now,
          updatedAt: now,
          finishedAt: now,
          workItemId: null,
        },
      ],
      unlinkedProcessArtifacts: [],
    };
    const doctorRes: CapabilityDoctorReport = {
      checkedAt: now,
      hostTools: [
        {
          id: "node",
          name: "Node.js",
          tier: "L0",
          available: true,
          version: "v24.0.0",
          resolvedPath: "/usr/local/bin/node",
          installHint: "",
        },
        {
          id: "blender",
          name: "Blender",
          tier: "L1",
          available: false,
          version: null,
          resolvedPath: null,
          installHint: "brew install blender",
        },
      ],
      packs: [],
    };

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/auth/me") {
          return jsonRes({
            user: {
              id: "u-admin",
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
            },
            producerMemberId: "m-1",
          });
        }
        if (url.pathname === "/api/runtime/usage") return jsonRes({ usage });
        if (url.pathname === "/api/projects") return jsonRes({ projects: [project] });
        if (url.pathname === "/api/dispatch/overview") {
          return jsonRes({
            projects: [
              {
                projectId: "proj-1",
                status: "working",
                totalJobsCount: jobs.length,
                doneJobsCount: 6,
                activeWorkersCount: 1,
                pendingDecisionCount: 0,
              },
            ],
            pendingDecisions: [],
          });
        }
        if (url.pathname === "/api/projects/proj-1/dispatch") {
          return jsonRes({
            thread: {
              projectId: "proj-1",
              status: "working",
              activeGoal: "打磨界面",
              dispatcherAgent: "opencode2",
              dispatcherModel: "glm-5",
              updatedAt: now,
            },
            messages: [],
            jobs,
            screenshots: [],
            metrics: { totalCostUsd: 0.12, compactionCount: 0 },
          });
        }
        if (url.pathname === "/api/projects/proj-1/scheduling/tickets") {
          return jsonRes({ tickets: [], mergeQueue: [] });
        }
        if (url.pathname === "/api/projects/proj-1/dag") {
          return jsonRes({ tasks: [], dependencies: [] });
        }
        if (url.pathname === "/api/projects/proj-1/task-reports") {
          return jsonRes(taskReportsRes);
        }
        if (url.pathname === "/api/projects/proj-1/knowledge") {
          return jsonRes({
            projectId: "proj-1",
            workspaceRoot: "/tmp/ws",
            items: [
              {
                path: "docs/design/gdd.md",
                name: "gdd.md",
                title: "核心策划案",
                category: "design",
                kind: "markdown",
                sizeBytes: 512,
                docStatus: "canonical",
                updatedAt: now,
              },
              {
                path: "docs/tech/arch.md",
                name: "arch.md",
                title: "架构文档",
                category: "tech",
                kind: "markdown",
                sizeBytes: 600,
                docStatus: "canonical",
                updatedAt: now,
              },
            ],
            counts: { all: 2, design: 1, tech: 1, art: 0, qa: 0, general: 0 },
            lifecycleCounts: { canonical: 2, draft: 0, superseded: 0, archived: 0 },
          });
        }
        if (url.pathname === "/api/projects/proj-1/knowledge/file") {
          return jsonRes({ content: "# 文档正文" });
        }
        if (url.pathname === "/api/skills") return jsonRes({ skills: mockSkills });
        if (url.pathname === "/api/skills/readiness") return jsonRes({ items: [] });
        if (url.pathname === "/api/capabilities/doctor") return jsonRes(doctorRes);
        if (url.pathname === "/api/studio/settings") {
          return jsonRes({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              workerAgent: "antigravity",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              tierT1Model: "",
              tierT2Model: "",
              tierT3Model: "",
              dailyBudgetUsd: 10,
              workerStallTimeoutSec: 900,
              evolutionMode: "approval_required",
              maxConcurrentWorkers: 3,
              mergeAutoL0: true,
              mergeStrategy: "no_ff",
              updatedAt: now,
            },
          });
        }
        if (url.pathname === "/api/runtime/status") {
          return jsonRes({
            status: {
              available: true,
              appRunning: true,
              reachable: true,
              driverName: "acp",
              runtimeId: "self-hosted-acp",
              appVersion: "1.0.0",
              hosts: [],
              agents: [],
              providers: [],
              error: null,
            },
          });
        }
        if (url.pathname === "/api/runtime/providers") {
          return jsonRes({ driverName: "acp", providers: [] });
        }
        if (url.pathname === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
        if (url.pathname === "/api/chats") return jsonRes({ chats: [] });
        if (url.pathname === "/api/discussions") return jsonRes({ discussions: [] });
        if (url.pathname === "/api/runners") return jsonRes({ runners: [] });
        if (url.pathname === "/api/locks") return jsonRes({ locks: [] });
        if (url.pathname === "/api/roles") return jsonRes({ roles: [] });
        if (url.pathname === "/api/members") return jsonRes({ members: [] });
        if (url.pathname === "/api/workflows") return jsonRes({ templates: [], runs: [] });
        if (url.pathname === "/api/users") return jsonRes({ users: [] });
        if (url.pathname === "/api/relay/config") {
          return jsonRes({
            config: {
              enabled: false,
              relayUrl: "",
              nodeId: "local",
              nodeName: "Local",
              hasRelaySecret: false,
              allowInsecureLan: false,
              endpointUrl: null,
              updatedAt: now,
              status: {
                state: "disabled",
                connectedAt: null,
                lastError: null,
                reconnectAttempts: 0,
                latencyMs: null,
                activeHttpRequests: 0,
                activeWsConnections: 0,
              },
            },
          });
        }
        if (url.pathname === "/api/client/connect-info") {
          return jsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null });
        }
        return jsonRes({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    // (a) 3+1 rail & Docs Col 2 keep labels clean (no duplicate numeric "1 进行" badges)
    await user.click(await screen.findByTestId("project-view-tab-board"));
    const sidebar = await screen.findByTestId("desktop-sidebar");
    await within(sidebar).findByTestId("project-view-tab-board");
    expect(within(sidebar).queryAllByText("1 进行").length).toBeLessThanOrEqual(1);
    await user.click(within(sidebar).getByTestId("rail-nav-docs"));
    expect(within(sidebar).queryByTestId("project-view-tab-reports")).toBeNull();
    const docsCol2Initial = await within(sidebar).findByTestId("col2-docs-panel");
    expect(docsCol2Initial).toBeInTheDocument();

    // (b) Right Execution Inspector (project overview via supervisor context trigger): no complementary "近 4/6 条已完成" and no duplicate "执行中"
    await user.click(within(sidebar).getByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await user.click(await screen.findByTestId("supervisor-open-overview-dock"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const activeWorkerCard = await within(drawer).findByTestId("drawer-worker-card-job-active-1");
    expect(within(drawer).queryByTestId("drawer-toggle-all-history")).toBeNull();
    expect(within(drawer).queryByText(/近 4\/6 条已完成/)).toBeNull();
    expect(within(drawer).queryByText(/共 7）/)).toBeNull();
    expect(within(activeWorkerCard).getAllByText(/执行中/)).toHaveLength(1);
    const workerCardBtn = activeWorkerCard.querySelector<HTMLElement>('[role="button"]') ?? activeWorkerCard;
    await user.click(workerCardBtn);
    const focusedView = await within(drawer).findByTestId("drawer-focused-worker-view");
    expect(focusedView).toBeInTheDocument();
    await user.keyboard("{Control>}.{/Control}");

    // (c) Project Work Rollup: opens cleanly via Tasks domain Col 2 without duplicating counts
    await user.click(within(sidebar).getByTestId("rail-nav-tasks"));
    await user.click(await within(sidebar).findByTestId("col2-work-status-filter"));
    await user.click(await screen.findByTestId("col2-work-status-opt-unlinked_reports"));
    await user.click(await within(sidebar).findByTestId("col2-work-rollup-btn"));
    const rollupMain = await screen.findByTestId("work-rollup-view");
    expect(within(rollupMain).queryByText(/自动合成 2/)).toBeNull();

    // (d) Project Wiki: count lives in Col 2 Docs panel ("文档" / "5" = 3 core ledgers + 2 wiki docs) and header omits "现行 2 / 共 2"
    await user.click(within(sidebar).getByTestId("rail-nav-docs"));
    const kbView = await screen.findByTestId("project-knowledge-base-view");
    const docsCol2 = within(sidebar).getByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(docsCol2).toHaveTextContent("文档");
      expect(docsCol2).toHaveTextContent("5");
    });
    expect(within(kbView).queryByText("现行 2 / 共 2")).toBeNull();

    // (e) Project Capabilities: Col 2 hosts single filter trigger while open; collapsed Col 2 moves it to Col 3 header
    await user.click(within(sidebar).getByTestId("project-view-tab-team"));
    await user.click(await within(sidebar).findByTestId("project-view-tab-skills"));
    const capView = await screen.findByTestId("project-capabilities-view");
    expect(within(capView).queryByTestId("capabilities-filter-trigger")).toBeNull();
    await user.click(within(sidebar).getByTestId("sidebar-collapse-button"));
    await user.click(await within(capView).findByTestId("capabilities-filter-trigger"));
    const scopeToggle = await within(capView).findByTestId("cap-scope-filter-all");
    expect(scopeToggle).toHaveTextContent("仅项目专属");
    expect(scopeToggle).not.toHaveTextContent("+1");
    await user.click(scopeToggle);
    const activeScopeToggle = within(capView).getByTestId("cap-scope-filter-project");
    expect(activeScopeToggle).toHaveTextContent("含通用能力");
    expect(activeScopeToggle).not.toHaveTextContent("(2)");

    await user.click(within(capView).getByTestId("capabilities-header-more"));
    await user.click(await screen.findByTestId("capabilities-doctor-menu-item"));
    const doctorStrip = await within(capView).findByTestId("capability-doctor-strip");
    expect(within(doctorStrip).queryByText(/1\/2 就绪/)).toBeNull();
    await user.click(screen.getByTestId("col3-restore-col2-btn"));

    // (f) Settings -> Appearance (no duplicate width text) & Quotas (remaining-based quota status)
    await user.click(screen.getByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(screen.getByTestId("settings-nav-appearance"));
    expect(within(settingsView).queryByText(/当前 420 px/)).toBeNull();

    await user.click(screen.getByTestId("settings-nav-quotas"));
    const quotaCard = await within(settingsView).findByTestId(
      "settings-subscription-quotas-card",
    );
    const agyRow = within(quotaCard).getByTestId("settings-quota-row-antigravity");
    expect(agyRow).toHaveTextContent("剩 28%");
    expect(agyRow).not.toHaveTextContent("(72%)");

    vi.unstubAllGlobals();
  });
});

// Keep api import referenced cleanly if needed
void api;
