import { render, renderHook, act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  StudioPluginManifestSchema,
  type ExplorePlan,
  type SprintContract,
  type StandingRuleProposal,
  type TasteProfile,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { StudioProvider, useStudio } from "../src/lib/store";
import { ExplorePlanPanel } from "../src/components/ExplorePlanPanel";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { selectStudioOption } from "./helpers/select-helper";
import type { WorkerJob } from "../src/lib/api";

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

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Super Agent Harness v2 UI (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-h");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders ExplorePlanPanel with Goals, Non-Goals, task checkboxes, and expand/save/skip actions", async () => {
    const user = userEvent.setup();
    const onToggleTask = vi.fn();
    const onExpand = vi.fn();
    const onSave = vi.fn();
    const onSkip = vi.fn();
    const plan: ExplorePlan = {
      id: "plan-1",
      projectId: "proj-1",
      status: "ready",
      lane: "L3_tech_explore",
      title: "主菜单信息架构改造方案",
      summary: "仅调整主菜单，保持战斗 HUD 不变",
      proposalMd: "",
      openQuestions: [],
      revision: 1,
      revisions: [],
      revising: false,
      latestExplorerNote: "",
      goals: ["梳理主菜单入口层级"],
      nonGoals: ["不修改战斗 HUD 逻辑"],
      lockedDecisions: ["沿用中性 Flat 令牌"],
      defaultAssumptions: ["桌面端 1360x860 优先"],
      visualAnchorRefs: [],
      previewHtmlPath: null,
      acceptanceCriteria: ["Typecheck 与单测通过"],
      tasks: [
        {
          key: "t1",
          title: "重构主菜单组件",
          goal: "合并入口分类",
          roleLabel: "前端",
          taskType: "frontend_ui",
          executionGranularity: "ticket",
          targetFiles: ["src/MainMenu.tsx"],
          dependsOnKeys: [],
          acceptanceCriteria: ["主菜单正常渲染"],
          selected: true,
        },
        {
          key: "t2",
          title: "补充样式细节",
          goal: "对齐间距",
          roleLabel: "前端",
          taskType: "frontend_ui",
          executionGranularity: "substep",
          targetFiles: ["src/MainMenu.tsx"],
          dependsOnKeys: ["t1"],
          acceptanceCriteria: ["间距正确"],
          selected: true,
        },
      ],
      writeScopeWarnings: ["任务 t1 与 t2 共享 src/MainMenu.tsx"],
      expandedTicketIds: [],
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_010_000,
    };

    render(
      <ExplorePlanPanel
        plan={plan}
        onToggleTask={onToggleTask}
        onExpand={onExpand}
        onSave={onSave}
        onSkip={onSkip}
      />,
    );

    expect(screen.getByTestId("explore-plan-panel")).toBeInTheDocument();
    expect(screen.getByText("主菜单信息架构改造方案")).toBeInTheDocument();
    expect(screen.getByText(/不修改战斗 HUD 逻辑/)).toBeInTheDocument();
    expect(screen.getByText(/共享 src\/MainMenu\.tsx/)).toBeInTheDocument();

    const firstCheckbox = screen.getByTestId("explore-plan-task-checkbox-t1");
    await user.click(firstCheckbox);
    expect(onToggleTask).toHaveBeenCalledWith("t1", false);

    await user.click(screen.getByTestId("explore-plan-expand-btn"));
    expect(onExpand).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("explore-plan-save-btn"));
    expect(onSave).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("explore-plan-skip-btn"));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it("renders Sprint Contract summary card in InspectorTaskReportBody", () => {
    const contract: SprintContract = {
      contractId: "sc-tkt-1",
      lane: "L2_optimistic",
      verificationDomain: "subjective_ia",
      goals: ["支持导出关卡 JSON 配置"],
      nonGoalsAndProtectedInvariants: ["保留左下角头像触发器位置"],
      protectedPaths: ["apps/web/src/components/AppShell.tsx"],
      defaultAssumptions: ["默认兼容现有保存路径"],
      targetFiles: ["src/export.ts"],
      visualAnchorRefs: [],
      acceptanceCriteria: ["导出文件可通过 Schema 校验"],
    };
    const job: WorkerJob = {
      id: "tkt-1",
      projectId: "proj-1",
      dispatchMessageId: "msg-1",
      orcaRunId: null,
      orcaDispatchId: null,
      taskTitle: "支持导出关卡 JSON",
      roleLabel: "全栈",
      taskType: "coding",
      agentId: "opencode2",
      modelId: "qwen3.8-max",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "支持导出关卡 JSON 配置",
      intentLane: "L2_optimistic",
      sprintContract: contract,
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "done",
      lastError: null,
      resultSummary: "已完成导出接口",
      previewUrl: null,
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_010_000,
      finishedAt: 1_765_000_010_000,
    };

    render(
      <InspectorTaskReportBody
        projectId="proj-1"
        taskId="tkt-1"
        job={job}
        structuredReport={null}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    const card = screen.getByTestId("drawer-sprint-contract-card");
    expect(card).toBeInTheDocument();
    expect(within(card).getByText(/保留左下角头像触发器位置/)).toBeInTheDocument();
    expect(within(card).getByText(/AppShell\.tsx/)).toBeInTheDocument();
  });

  it("supports composer Auto/Explore mode pill + Shift+Tab, standing-rule solidification, inline capsule steer, and Settings preMergeReviewMode + Studio Taste Profile", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);

    const now = 1_765_000_000_000;
    const project = {
      id: "proj-h",
      slug: "harness-ui",
      name: "HarnessUI",
      description: "Test",
      engineType: "web" as const,
      priority: 100,
      status: "active" as const,
      defaultWorkspaceMode: "isolated_worktree" as const,
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    };
    const standingProposal: StandingRuleProposal = {
      id: "auto-android-build-after-major-merge",
      summary: "当 coding 重大改动合入后 -> 自动串行派发构建安卓包",
      rule: {
        id: "auto-android-build-after-major-merge",
        name: "自动构建最新安卓包",
        trigger: "ticket_merged",
        condition: {
          taskTypes: ["coding"],
          minChangedFiles: 1,
        },
        action: {
          type: "enqueue_ticket",
          taskType: "integration",
          title: "自动构建最新安卓包",
          roleLabel: "Release Engineer",
          mandate: "构建最新安装包",
          dependsOnTriggerTicket: true,
        },
        enabled: true,
      },
    };
    const liveJob: WorkerJob = {
      id: "tkt-live",
      projectId: project.id,
      dispatchMessageId: "m-u1",
      orcaRunId: null,
      orcaDispatchId: null,
      taskTitle: "调整按钮配色",
      roleLabel: "前端",
      taskType: "frontend_ui",
      agentId: "opencode2",
      modelId: "qwen3.8-max",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "调整按钮配色",
      intentLane: "L2_optimistic",
      sprintContract: {
        contractId: "sc-live",
        lane: "L2_optimistic",
        verificationDomain: "objective",
        goals: ["使用中性色调"],
        nonGoalsAndProtectedInvariants: ["严禁删除现有按钮"],
        protectedPaths: [],
        defaultAssumptions: [],
        targetFiles: [],
        visualAnchorRefs: [],
        acceptanceCriteria: ["样式通过"],
      },
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    let studioTasteProfile: TasteProfile = {
      version: 1,
      scope: "studio",
      items: [
        {
          id: "taste-1",
          scope: "studio",
          category: "aesthetic",
          rule: "界面坚持平坦极简中性灰配色",
          enabled: true,
          createdAt: now,
        },
      ],
      updatedAt: now,
    };

    let settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "qwen3.8-max",
      workerAgent: "opencode2",
      workerModel: "qwen3.8-max",
      outputLanguage: "zh-CN" as const,
      trustLevel: "key_decisions" as const,
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "glm-5.3-flash",
      tierT2Model: "qwen3.8-max",
      tierT3Model: "gemini-4-neon",
      dailyBudgetUsd: 50,
      workerStallTimeoutSec: 900,
      evolutionMode: "approval_required" as const,
      maxConcurrentWorkers: 3,
      mergeAutoL0: true,
      mergeStrategy: "no_ff" as const,
      taskRouting: {},
      modelFallbackPolicy: {
        ...DEFAULT_MODEL_FALLBACK_POLICY,
        preMergeReviewMode: "all" as const,
        autoPreMergeReviewEnabled: true,
      },
      updatedAt: now,
    };

    const sendCalls: Array<Record<string, unknown>> = [];
    const hookRuleCalls: Array<Record<string, unknown>> = [];
    const steerCalls: Array<{ jobId: string; body: Record<string, unknown> }> = [];
    const settingsPatchCalls: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const parsed = new URL(url, "http://127.0.0.1:3900");
      const p = parsed.pathname;

      if (p === "/api/auth/me") {
        return jsonRes({
          authRequired: true,
          user: {
            id: "u1",
            username: "producer",
            displayName: "制作人",
            role: "producer",
            isActive: true,
            mustChangePassword: false,
            allProjects: true,
            permissions: ["view", "discuss", "task_manage", "review_approve", "governance_manage"],
            projectAccess: [],
            createdAt: now,
          },
        });
      }
      if (p === "/api/projects") return jsonRes({ projects: [project] });
      if (p === `/api/projects/${project.id}/dispatch`) {
        return jsonRes({
          project,
          thread: {
            projectId: project.id,
            orcaRepoPath: "/repo",
            dispatcherAgent: "opencode2",
            dispatcherModel: "qwen3.8-max",
            status: "working",
            activeGoal: "优化按钮配色",
            latestDigest: "进行中",
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          messages: [
            {
              id: "m-u1",
              projectId: project.id,
              role: "user",
              kind: "text",
              contentMd: "你后面记住，每次重大改动合入后都自动打安卓包",
              payload: { standingRuleProposal: standingProposal },
              status: "sent",
              decisionChoice: null,
              createdAt: now,
              resolvedAt: null,
            },
            {
              id: "m-cap-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "progress_capsule",
              contentMd: "执行进度：0/1 已完成",
              payload: {
                dispatcherAgent: "opencode2",
                jobs: [
                  {
                    id: liveJob.id,
                    taskTitle: liveJob.taskTitle,
                    roleLabel: liveJob.roleLabel,
                    status: "running",
                    intentLane: "L2_optimistic",
                    sprintContract: liveJob.sprintContract,
                  },
                ],
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 100,
              resolvedAt: null,
            },
          ],
          jobs: [liveJob],
          skills: [],
          ledgers: { constraintsMd: "", repoMapMd: "", stateDigestMd: "" },
          ledgersSummary: { constraintsCount: 0, stateUpdatedAt: now },
          compactionsCount: 0,
          pendingEvolutionsCount: 0,
          metrics: { totalJobs: 1, doneJobs: 0, failedJobs: 0, activeJobs: 1, todayCostUsd: 0, dailyBudgetUsd: 50 },
          mergeQueue: [],
          tickets: [],
          unreadInboxCount: 0,
        });
      }
      if (p === `/api/projects/${project.id}/harness/state`) {
        return jsonRes({
          activePlan: null,
          plans: [],
          hooks: { version: 1, rules: [] },
          projectTasteProfile: { version: 1, scope: "project", items: [], updatedAt: now },
          studioTasteProfile,
        });
      }
      if (p === `/api/projects/${project.id}/dispatch/messages` && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        sendCalls.push(body);
        return jsonRes(
          {
            userMessage: {
              id: "m-u2",
              projectId: project.id,
              role: "user",
              kind: "text",
              contentMd: String(body.text ?? ""),
              payload: { intentLane: "L3_tech_explore" },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 500,
              resolvedAt: null,
            },
            thread: {
              projectId: project.id,
              orcaRepoPath: "/repo",
              dispatcherAgent: "opencode2",
              dispatcherModel: "qwen3.8-max",
              status: "planning",
              activeGoal: String(body.text ?? ""),
              latestDigest: "探索中",
              lastError: null,
              createdAt: now,
              updatedAt: now + 500,
            },
            receipt: {
              messageId: "m-u2",
              routeTarget: "explore",
              lane: "L3_tech_explore",
              reason: "探索模式",
            },
          },
          202,
        );
      }
      if (p === `/api/projects/${project.id}/harness/hooks/rules` && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        hookRuleCalls.push(body);
        return jsonRes({ hooks: { version: 1, rules: [standingProposal.rule] } });
      }
      if (p === `/api/projects/${project.id}/dispatch/workers/${liveJob.id}/steer` && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        steerCalls.push({ jobId: liveJob.id, body });
        return jsonRes({ job: liveJob, entry: { id: "wse-s1" } });
      }
      if (p === "/api/harness/taste-profile" && method === "GET") {
        return jsonRes({ profile: studioTasteProfile });
      }
      if (p === "/api/harness/taste-profile" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        studioTasteProfile = {
          ...studioTasteProfile,
          items: [
            ...studioTasteProfile.items,
            {
              id: "taste-2",
              scope: "studio",
              category: (body.category as "aesthetic") ?? "aesthetic",
              rule: String(body.rule ?? ""),
              enabled: true,
              createdAt: now + 1000,
            },
          ],
        };
        return jsonRes({ profile: studioTasteProfile });
      }
      if (p.startsWith("/api/harness/taste-profile/") && method === "DELETE") {
        const id = p.split("/").pop()!;
        studioTasteProfile = {
          ...studioTasteProfile,
          items: studioTasteProfile.items.filter((it) => it.id !== id),
        };
        return jsonRes({ profile: studioTasteProfile });
      }
      if (p === "/api/studio/settings" && method === "GET") {
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/studio/settings" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        settingsPatchCalls.push(body);
        settings = { ...settings, ...(body as Partial<typeof settings>) };
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/runtime/providers") return jsonRes({ driverName: "acp", providers: [] });
      if (p === "/api/runtime/status") {
        return jsonRes({
          status: { available: true, appRunning: true, reachable: true, driverName: "acp", runtimeId: "acp", appVersion: "2.1.0", hosts: [], agents: [], providers: [], error: null },
        });
      }
      if (p === "/api/runtime/usage") return jsonRes({ usage: { generatedAt: now, dailyBudgetUsd: 50, overall: { level: "unknown", label: "未知", ratio: null, percent: null, enabledCount: 0, measurableCount: 0, unavailableCount: 0, bottleneckId: null, bottleneckName: null, totalTodayRuns: 0, totalActiveRuns: 0, totalTodayTokens: 0, totalTodayCostUsd: 0 }, items: [] } });
      if (p === "/api/dispatch/overview") return jsonRes({ projects: [], pendingDecisions: [] });
      if (p === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return jsonRes({ chats: [] });
      if (p === "/api/skills") return jsonRes({ skills: [] });
      return jsonRes({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    // 1. Standing rule solidification banner
    const solidifyBtn = await screen.findByTestId("standing-rule-solidify-btn");
    await user.click(solidifyBtn);
    await waitFor(() => expect(hookRuleCalls).toHaveLength(1));

    // 2. Inline worker steer from trailing summary status card (progress capsule is hidden)
    expect(screen.queryByTestId("progress-capsule-m-cap-1")).toBeNull();
    expect(
      await screen.findByTestId("turn-status-contract-hint"),
    ).toHaveTextContent("默认假设推进");
    const steerBtn = await screen.findByTestId(
      `turn-status-worker-steer-btn-${liveJob.id}`,
    );
    await user.click(steerBtn);
    const steerInput = await screen.findByTestId(
      `turn-status-worker-steer-input-${liveJob.id}`,
    );
    await user.type(steerInput, "主按钮保持黑色中性");
    await user.click(
      screen.getByTestId(`turn-status-worker-steer-submit-${liveJob.id}`),
    );
    await waitFor(() => expect(steerCalls).toHaveLength(1));
    expect(steerCalls[0]!.body.message).toBe("主按钮保持黑色中性");

    // 3. Composer mode toggle via Shift+Tab -> shows mode chip & sends mode="explore"
    const textarea = screen.getByTestId("dispatch-chat-input");
    const composerShell = screen.getByTestId("dispatch-composer-shell");
    expect(composerShell).toHaveAttribute("data-composer-mode", "auto");
    expect(screen.queryByTestId("dispatch-mode-chip")).toBeNull();
    textarea.focus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(composerShell).toHaveAttribute("data-composer-mode", "explore");
    expect(screen.getByTestId("dispatch-mode-chip")).toHaveTextContent("探索");

    await user.type(textarea, "先盘一下导出方案");
    await user.click(screen.getByTestId("dispatch-chat-send"));
    await waitFor(() => expect(sendCalls).toHaveLength(1));
    expect(sendCalls[0]!.mode).toBe("explore");

    // 4. Settings -> dispatch: preMergeReviewMode StudioSelect + Studio Taste Profile CRUD
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(screen.getByTestId("settings-nav-dispatch"));

    const modeSelect = await within(settingsView).findByTestId(
      "settings-failover-pre-merge-review-mode",
    );
    await selectStudioOption(user, modeSelect, "graded");
    await waitFor(() => {
      expect(
        settingsPatchCalls.some(
          (p) => (p.modelFallbackPolicy as Record<string, unknown> | undefined)?.preMergeReviewMode === "graded",
        ),
      ).toBe(true);
    });
    const savedPolicy = settingsPatchCalls[settingsPatchCalls.length - 1]!.modelFallbackPolicy as Record<string, unknown>;
    expect(savedPolicy.preMergeReviewMode).toBe("graded");

    const tasteCard = await within(settingsView).findByTestId("settings-taste-profile-card");
    expect(within(tasteCard).getByText("界面坚持平坦极简中性灰配色")).toBeInTheDocument();
    const tasteInput = within(tasteCard).getByTestId("settings-taste-rule-input");
    await user.type(tasteInput, "默认不修改战斗脚本");
    await user.click(within(tasteCard).getByTestId("settings-taste-rule-add-btn"));
    await waitFor(() =>
      expect(within(tasteCard).getByText("默认不修改战斗脚本")).toBeInTheDocument(),
    );
  });

  it("supports creative report revision loop, open question picks, revision history, and locks converted plans (expanded or dirty expandedTicketIds)", async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn();
    const onUpdateQuestions = vi.fn();
    const onOpenTicket = vi.fn();
    const onExpand = vi.fn();
    const basePlan: ExplorePlan = {
      id: "plan-cr-1",
      projectId: "proj-cr",
      status: "ready",
      lane: "L3_visual_anchor",
      title: "四季长卷创意报告",
      summary: "12 幕春夏秋冬大地图构想",
      proposalMd: "## 创意构想\n春季由晴日清竹林涧过渡到花谷。",
      openQuestions: [
        {
          id: "q-reuse",
          question: "现有 5 张底图是否全量复用？",
          options: ["全量复用", "全部重绘"],
          recommendedOption: "全量复用",
          selectedOption: null,
          resolved: false,
        },
      ],
      revision: 2,
      revisions: [
        {
          revision: 1,
          summary: "生成首版创意报告",
          addressedAnnotationIds: [],
          createdAt: 1_765_000_000_000,
        },
        {
          revision: 2,
          summary: "增加花谷过渡幕",
          addressedAnnotationIds: ["ann-1"],
          createdAt: 1_765_000_020_000,
        },
      ],
      revising: false,
      latestExplorerNote: "已按批注补充花谷过渡幕细节。",
      goals: ["完成四季过渡方案"],
      nonGoals: ["不改动现有球体材质"],
      lockedDecisions: [],
      defaultAssumptions: [],
      visualAnchorRefs: [],
      previewHtmlPath: null,
      acceptanceCriteria: ["12 幕衔接自然"],
      tasks: [
        {
          key: "t-spec",
          title: "落盘四季规范",
          goal: "编写规范文档",
          roleLabel: "主策划",
          taskType: "docs_ops",
          executionGranularity: "ticket",
          targetFiles: ["docs/art/DESIGN.md"],
          dependsOnKeys: [],
          acceptanceCriteria: ["规范齐全"],
          selected: true,
        },
      ],
      writeScopeWarnings: [],
      expandedTicketIds: [],
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_020_000,
    };

    const { rerender } = render(
      <ExplorePlanPanel
        plan={basePlan}
        onToggleTask={vi.fn()}
        onExpand={onExpand}
        onSave={vi.fn()}
        onSkip={vi.fn()}
        onRevise={onRevise}
        onUpdateQuestions={onUpdateQuestions}
        onOpenTicket={onOpenTicket}
      />,
    );

    expect(screen.getByTestId("creative-report-proposal")).toHaveTextContent(
      "春季由晴日清竹林涧过渡到花谷",
    );
    expect(screen.getByText("v2")).toBeInTheDocument();

    // 展开修订历史
    await user.click(screen.getByTestId("creative-report-history-toggle"));
    expect(screen.getByTestId("creative-report-revision-history")).toHaveTextContent(
      "增加花谷过渡幕",
    );

    // 点选待确认问题
    await user.click(screen.getByRole("button", { name: /全量复用/ }));
    expect(onUpdateQuestions).toHaveBeenCalledTimes(1);

    // 输入补充语并提交修订
    await user.type(
      screen.getByTestId("creative-report-revision-note-input"),
      "冬季再增加一幕雪夜灯火",
    );
    await user.click(screen.getByTestId("creative-report-submit-revision-btn"));
    await waitFor(() =>
      expect(onRevise).toHaveBeenCalledWith({
        annotationIds: [],
        questionAnswers: [{ questionId: "q-reuse", answer: "全量复用" }],
        producerNote: "冬季再增加一幕雪夜灯火",
      }),
    );

    // 修订中状态禁止重复提交与转工单
    rerender(
      <ExplorePlanPanel
        plan={{ ...basePlan, revising: true }}
        onToggleTask={vi.fn()}
        onExpand={onExpand}
        onSave={vi.fn()}
        onSkip={vi.fn()}
        onRevise={onRevise}
      />,
    );
    expect(screen.getByTestId("creative-report-revising-banner")).toBeInTheDocument();
    expect(screen.getByTestId("creative-report-submit-revision-btn")).toBeDisabled();
    expect(screen.getByTestId("explore-plan-expand-btn")).toBeDisabled();

    // 已定稿（含 status=ready 但 expandedTicketIds 非空的脏态兜底）彻底隐藏转工单与修订栏
    rerender(
      <ExplorePlanPanel
        plan={{ ...basePlan, status: "ready", expandedTicketIds: ["tkt-101"] }}
        expandedTickets={[
          {
            id: "tkt-101",
            title: "落盘四季规范",
            roleLabel: "主策划",
            status: "running",
            updatedAt: 1_765_000_030_000,
          },
        ]}
        onToggleTask={vi.fn()}
        onExpand={onExpand}
        onSave={vi.fn()}
        onSkip={vi.fn()}
        onRevise={onRevise}
        onOpenTicket={onOpenTicket}
      />,
    );
    expect(screen.getByTestId("explore-plan-converted-banner")).toHaveTextContent(
      "不可重复转换",
    );
    expect(screen.queryByTestId("explore-plan-expand-btn")).toBeNull();
    expect(screen.queryByTestId("explore-plan-skip-btn")).toBeNull();
    expect(screen.queryByTestId("creative-report-revision-bar")).toBeNull();
    await user.click(screen.getByTestId("creative-report-linked-ticket-tkt-101"));
    expect(onOpenTicket).toHaveBeenCalledWith("tkt-101");
  });

  it("renders single creative report chat card and collapses legacy exploreTurn verbose messages by default", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    const now = 1_765_000_000_000;
    const project = {
      id: "proj-cr-chat",
      slug: "creative-chat",
      name: "3DBubbleShoter",
      description: "Test",
      engineType: "unity" as const,
      priority: 100,
      status: "active" as const,
      defaultWorkspaceMode: "serial_shared" as const,
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    };
    const convertedPlan: ExplorePlan = {
      id: "plan-done-1",
      projectId: project.id,
      status: "expanded",
      lane: "L3_visual_anchor",
      title: "春夏秋冬四季大年长卷",
      summary: "已定稿转工单",
      proposalMd: "## 四季构想",
      openQuestions: [],
      revision: 2,
      revisions: [],
      revising: false,
      latestExplorerNote: "",
      goals: [],
      nonGoals: [],
      lockedDecisions: [],
      defaultAssumptions: [],
      visualAnchorRefs: [],
      previewHtmlPath: null,
      acceptanceCriteria: [],
      tasks: [],
      writeScopeWarnings: [],
      expandedTicketIds: ["tkt-a", "tkt-b"],
      createdAt: now,
      updatedAt: now + 5000,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      const p = new URL(url, "http://localhost:3900").pathname;
      if (p === "/api/auth/me") {
        return jsonRes({
          user: { id: "u-1", username: "admin", displayName: "制作人", role: "admin", permissions: ["view", "discuss", "task_manage", "settings_manage"] },
          member: null,
        });
      }
      if (p === "/api/studio/settings") {
        return jsonRes({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            trustLevel: "key_decisions",
            modelFallbackPolicy: DEFAULT_MODEL_FALLBACK_POLICY,
            maxConcurrentWorkers: 4,
            maxAutoHealRounds: 2,
            staleTimeoutMinutes: 15,
            mergeAutoL0: true,
            autoEvolutionEnabled: true,
            outputLanguage: "zh-CN",
          },
        });
      }
      if (p === "/api/projects") return jsonRes({ projects: [project] });
      if (p === `/api/projects/${project.id}/dispatch`) {
        return jsonRes({
          thread: {
            projectId: project.id,
            status: "idle",
            activeGoal: "",
            latestDigest: "",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            lastError: null,
            updatedAt: now,
          },
          messages: [
            {
              id: "m-legacy-exp",
              projectId: project.id,
              role: "dispatcher",
              kind: "text",
              contentMd: "这是历史遗留的超长探索回复正文，不应默认铺开。",
              payload: { exploreTurn: true },
              status: "sent",
              decisionChoice: null,
              createdAt: now,
              resolvedAt: null,
            },
            {
              id: "m-card-1",
              projectId: project.id,
              role: "dispatcher",
              kind: "text",
              contentMd: "创意报告已定稿",
              payload: {
                exploreTurn: true,
                creativeReportCard: {
                  planId: convertedPlan.id,
                  title: convertedPlan.title,
                  status: "expanded",
                  lane: "L3_visual_anchor",
                  revision: 2,
                  revising: false,
                  summaryExcerpt: "12 幕闭环方案",
                  latestChangeSummary: "已吸纳批注并转工单",
                  openQuestionCount: 0,
                  openAnnotationCount: 0,
                  taskCount: 2,
                  expandedTicketIds: ["tkt-a", "tkt-b"],
                  updatedAt: now + 5000,
                },
              },
              status: "sent",
              decisionChoice: null,
              createdAt: now + 1000,
              resolvedAt: null,
            },
          ],
          jobs: [],
          evolutionProposals: [],
        });
      }
      if (p === `/api/projects/${project.id}/harness/state`) {
        return jsonRes({
          activePlan: null,
          plans: [convertedPlan],
          expandedTicketsByPlanId: {
            [convertedPlan.id]: [
              { id: "tkt-a", title: "四季规范", roleLabel: "策划", status: "merged", updatedAt: now },
              { id: "tkt-b", title: "底图资产", roleLabel: "美术", status: "running", updatedAt: now },
            ],
          },
          hooks: { version: 1, rules: [] },
          projectTasteProfile: { version: 1, scope: "project", items: [], updatedAt: 0 },
          studioTasteProfile: { version: 1, scope: "studio", items: [], updatedAt: 0 },
        });
      }
      if (p === `/api/projects/${project.id}/dag`) return jsonRes({ tasks: [], dependencies: [] });
      if (p === "/api/runtime/status") {
        return jsonRes({
          status: { available: true, appRunning: true, reachable: true, driverName: "acp", runtimeId: "acp", appVersion: "2.1.0", hosts: [], agents: [], providers: [], error: null },
        });
      }
      if (p === "/api/runtime/usage") return jsonRes({ usage: { generatedAt: now, dailyBudgetUsd: 50, overall: { level: "unknown", label: "未知", ratio: null, percent: null, enabledCount: 0, measurableCount: 0, unavailableCount: 0, bottleneckId: null, bottleneckName: null, totalTodayRuns: 0, totalActiveRuns: 0, totalTodayTokens: 0, totalTodayCostUsd: 0 }, items: [] } });
      if (p === "/api/dispatch/overview") return jsonRes({ projects: [], pendingDecisions: [] });
      if (p === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return jsonRes({ chats: [] });
      if (p === "/api/skills") return jsonRes({ skills: [] });
      return jsonRes({});
    });
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.setItem("gamestudio_selected_project_id", project.id);

    render(<App />);

    // 历史遗留 exploreTurn 长回复默认折叠
    const collapsedBtn = await screen.findByTestId("legacy-explore-msg-collapsed-m-legacy-exp");
    expect(collapsedBtn).toBeInTheDocument();
    expect(screen.queryByText(/不应默认铺开/)).toBeNull();
    await user.click(collapsedBtn);
    expect(await screen.findByText(/不应默认铺开/)).toBeInTheDocument();

    // 创意报告入口卡只显示查看定稿报告，绝不出现转工单入口
    const card = await screen.findByTestId(`creative-report-chat-card-${convertedPlan.id}`);
    expect(within(card).getByText(/已定稿 · 已转 2 个工单/)).toBeInTheDocument();
    expect(within(card).getByTestId(`open-creative-report-btn-${convertedPlan.id}`)).toHaveTextContent(
      "查看定稿报告",
    );
    expect(within(card).queryByTestId(`open-creative-report-fullpage-btn-${convertedPlan.id}`)).toBeNull();
    // 输入框上方不再残留 activeExplorePlan 横幅
    expect(screen.queryByTestId("open-active-explore-plan-btn")).toBeNull();
  });

  it("closes 内置浏览器 dock mutually exclusively when opening creative report in drawer or fullpage mode", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StudioProvider>{children}</StudioProvider>
    );
    const { result } = renderHook(() => useStudio(), { wrapper });

    act(() => {
      result.current.setStudioPluginsSnapshot([
        ...result.current.studioPlugins.filter(
          (plugin) => plugin.manifest.id !== "gs.browser",
        ),
        {
          manifest: StudioPluginManifestSchema.parse({
            id: "gs.browser",
            name: "内置浏览器",
            description: "独立隔离内核浏览器插件",
            version: "2.0.0",
            author: "GameStudio",
            icon: "globe",
            kind: "tool",
            source: "local",
            engineTypes: [],
            capabilities: ["embedded_browser"],
            tags: [],
            priority: 220,
            defaultInstalled: false,
            defaultEnabled: true,
            removable: true,
            previewSubdirs: [],
            contributes: { rightDockPanel: true },
          }),
          installed: true,
          enabled: true,
          status: "active",
          config: {},
          installedAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]);
    });

    act(() => {
      result.current.openPluginDock("gs.browser", { url: "https://example.com" });
    });
    expect(result.current.activePluginDock?.pluginId).toBe("gs.browser");

    act(() => {
      result.current.openCreativeReport("plan-mutex-1", "proj-1", {
        mode: "drawer",
      });
    });
    expect(result.current.activePluginDock).toBeNull();
    expect(result.current.executionDrawerOpen).toBe(true);
    expect(result.current.selectedExecutionPlanId).toBe("plan-mutex-1");

    act(() => {
      result.current.openPluginDock("gs.browser", { url: "https://example.com/2" });
    });
    expect(result.current.activePluginDock?.pluginId).toBe("gs.browser");

    act(() => {
      result.current.openCreativeReport("plan-mutex-2", "proj-1", {
        mode: "fullpage",
      });
    });
    expect(result.current.activePluginDock?.pluginId).toBe("gs.browser");
    expect(result.current.executionDrawerOpen).toBe(true);
    expect(result.current.selectedCreativePlanId).toBe("plan-mutex-2");
  });
});
