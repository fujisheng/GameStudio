import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { SchedulingTicket } from "../src/lib/api";
import { getStudioSelectOptionValues, selectStudioOption } from "./helpers/select-helper";
import {
  createMockState,
  createWebAppHarness,
  installFetchMock,
  seedProjectChatStartup,
} from "./helpers/web-app-harness";

describe("@gamestudio/web PWA & Workbench — Trace, Mobile & Inspector (20-29)", () => {
  const { setupLifecycle, openSettings } = createWebAppHarness();
  setupLifecycle();

  it("20. shows main & sub-agent executors/models in progress capsule and opens docked execution trace & collaboration network view", async () => {
    const state = createMockState(true);
    const now = Date.now();
    state.studioSettings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "gpt-4.1",
      workerAgent: "antigravity",
      workerModel: "",
      trustLevel: "key_decisions",
      maxAutoHealRounds: 2,
      updatedAt: now,
    };
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: "repo-1",
          orcaRepoPath: "/Volumes/FData/FrostTD",
          orcaRunId: "run-20",
          dispatcherAgent: "opencode2",
          dispatcherModel: "gpt-4.1",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: "gpt-4.1",
          effectiveDispatcherModelLabel: "gpt-4.1",
          status: "working",
          activeGoal: "构建执行过程协作网",
          latestDigest: "2 个子代理协同执行中",
          lastError: null,
          createdAt: now - 30_000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-user-20",
            projectId: "proj-frosttd",
            role: "user",
            kind: "text",
            contentMd: "帮我设计并实现关卡编辑器",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 25_000,
            resolvedAt: null,
          },
          {
            id: "msg-cap-20",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "后台协同进度：1/2 完成",
            payload: {
              totalJobs: 2,
              dispatcherAgent: "opencode2",
              dispatcherModel: "gpt-4.1",
              dispatcherModelLabel: "gpt-4.1",
              jobs: [
                {
                  id: "job-20-design",
                  taskTitle: "编写关卡编辑规则",
                  roleLabel: "策划",
                  agentId: "claude",
                  modelId: "claude-sonnet-4",
                  effectiveModelLabel: "claude-sonnet-4",
                  modelTier: "t2",
                  status: "done",
                  attemptNo: 1,
                  dependsOnJobIds: [],
                },
                {
                  id: "job-20-tech",
                  taskTitle: "实现拖拽编辑面板",
                  roleLabel: "技术",
                  agentId: "antigravity",
                  modelId: null,
                  effectiveModelLabel: "默认模型",
                  modelTier: "t3",
                  status: "running",
                  attemptNo: 1,
                  dependsOnJobIds: ["job-20-design"],
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 20_000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-20-design",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-20",
            orcaEnvironment: "local",
            orcaRunId: "run-20",
            orcaDispatchId: "disp-20-design",
            taskTitle: "编写关卡编辑规则",
            roleLabel: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelSource: "tier_config",
            modelTier: "t2",
            worktreeMode: "current",
            skillIds: [],
            specMd: "# 关卡编辑规则",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已输出关卡数据结构文档",
            previewUrl: null,
            startedAt: now - 18_000,
            createdAt: now - 20_000,
            updatedAt: now - 10_000,
            finishedAt: now - 10_000,
          },
          {
            id: "job-20-tech",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-20",
            orcaEnvironment: "local",
            orcaRunId: "run-20",
            orcaDispatchId: "disp-20-tech",
            taskTitle: "实现拖拽编辑面板",
            roleLabel: "技术",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelSource: "executor_default",
            modelTier: "t3",
            worktreeMode: "new-child",
            skillIds: [],
            specMd: "# 拖拽编辑面板",
            dependsOnJobIds: ["job-20-design"],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 9_000,
            createdAt: now - 20_000,
            updatedAt: now - 2_000,
            finishedAt: null,
          },
        ],
        skills: state.skills,
        knowledgeCount: 2,
      },
    };
    state.executionTraceByProject = {
      "proj-frosttd": {
        projectId: "proj-frosttd",
        selectedBatchId: "msg-cap-20",
        coordinator: {
          agentId: "opencode2",
          modelId: "gpt-4.1",
          effectiveModelLabel: "gpt-4.1",
          modelSource: "studio_setting",
          status: "working",
        },
        batches: [
          {
            id: "msg-cap-20",
            title: "编写关卡编辑规则 等 2 项",
            createdAt: now - 20_000,
            totalJobs: 2,
            doneJobs: 1,
            failedJobs: 0,
            activeJobs: 1,
            dispatcherAgent: "opencode2",
            dispatcherModelLabel: "gpt-4.1",
          },
        ],
        nodes: [
          {
            id: "user",
            kind: "user",
            label: "创作者",
            roleLabel: "创作者",
            jobId: null,
            taskTitle: null,
            agentId: "human",
            modelId: null,
            effectiveModelLabel: "人类指令",
            modelTier: null,
            modelSource: "executor_default",
            worktreeMode: null,
            status: "active",
            attemptNo: null,
            dependsOnJobIds: [],
            startedAt: null,
            finishedAt: null,
            durationMs: null,
            deliverablesCount: 0,
            costUsd: 0,
          },
          {
            id: "coordinator",
            kind: "coordinator",
            label: "主代理 · 总控",
            roleLabel: "总控",
            jobId: null,
            taskTitle: null,
            agentId: "opencode2",
            modelId: "gpt-4.1",
            effectiveModelLabel: "gpt-4.1",
            modelTier: null,
            modelSource: "studio_setting",
            worktreeMode: null,
            status: "working",
            attemptNo: null,
            dependsOnJobIds: [],
            startedAt: now - 24_000,
            finishedAt: null,
            durationMs: null,
            deliverablesCount: 0,
            costUsd: 0,
          },
          {
            id: "worker:job-20-design",
            kind: "worker",
            label: "策划 · 编写关卡编辑规则",
            roleLabel: "策划",
            jobId: "job-20-design",
            taskTitle: "编写关卡编辑规则",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            modelSource: "tier_config",
            worktreeMode: "current",
            status: "done",
            attemptNo: 1,
            dependsOnJobIds: [],
            startedAt: now - 18_000,
            finishedAt: now - 10_000,
            durationMs: 8_000,
            deliverablesCount: 1,
            costUsd: 0.012,
          },
          {
            id: "worker:job-20-tech",
            kind: "worker",
            label: "技术 · 实现拖拽编辑面板",
            roleLabel: "技术",
            jobId: "job-20-tech",
            taskTitle: "实现拖拽编辑面板",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelTier: "t3",
            modelSource: "executor_default",
            worktreeMode: "new-child",
            status: "running",
            attemptNo: 1,
            dependsOnJobIds: ["job-20-design"],
            startedAt: now - 9_000,
            finishedAt: null,
            durationMs: null,
            deliverablesCount: 0,
            costUsd: 0,
          },
        ],
        edges: [
          {
            id: "edge-req",
            fromNodeId: "user",
            toNodeId: "coordinator",
            kind: "request",
            label: "下达目标",
            count: 1,
            status: "done",
            latestSummary: "帮我设计并实现关卡编辑器",
            latestTimestamp: now - 25_000,
          },
          {
            id: "edge-disp-design",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-design",
            kind: "dispatch",
            label: "派发任务",
            count: 1,
            status: "done",
            latestSummary: "已派单给策划子代理",
            latestTimestamp: now - 18_000,
          },
          {
            id: "edge-disp-tech",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-tech",
            kind: "dispatch",
            label: "派发任务",
            count: 1,
            status: "active",
            latestSummary: "上游完成后自动拉起技术子代理",
            latestTimestamp: now - 9_000,
          },
          {
            id: "edge-dep-1",
            fromNodeId: "worker:job-20-design",
            toNodeId: "worker:job-20-tech",
            kind: "dependency",
            label: "上游交付依赖",
            count: 1,
            status: "done",
            latestSummary: "技术依赖策划完成",
            latestTimestamp: now - 10_000,
          },
          {
            id: "edge-rep-design",
            fromNodeId: "worker:job-20-design",
            toNodeId: "coordinator",
            kind: "report",
            label: "汇报成果",
            count: 1,
            status: "done",
            latestSummary: "已输出关卡数据结构文档",
            latestTimestamp: now - 10_000,
          },
        ],
        steps: [
          {
            id: "s-1",
            seq: 1,
            timestamp: now - 25_000,
            kind: "user_request",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: null,
            fromNodeId: "user",
            toNodeId: "coordinator",
            actorRole: "创作者",
            agentId: "human",
            modelId: null,
            effectiveModelLabel: "人类指令",
            modelTier: null,
            title: "发起研发目标",
            detailMd: "帮我设计并实现关卡编辑器",
            status: "done",
          },
          {
            id: "s-2",
            seq: 2,
            timestamp: now - 22_000,
            kind: "coordinator_plan_done",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: null,
            fromNodeId: "coordinator",
            toNodeId: "user",
            actorRole: "总控",
            agentId: "opencode2",
            modelId: "gpt-4.1",
            effectiveModelLabel: "gpt-4.1",
            modelTier: null,
            title: "总控规划 2 个子代理任务",
            detailMd: "策划 (claude/claude-sonnet-4) -> 技术 (antigravity/默认模型)",
            status: "done",
          },
          {
            id: "s-3",
            seq: 3,
            timestamp: now - 18_000,
            kind: "worker_started",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-design",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-design",
            actorRole: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            title: "启动策划子代理",
            detailMd: "开始编写关卡编辑规则",
            status: "done",
          },
          {
            id: "s-4",
            seq: 4,
            timestamp: now - 10_000,
            kind: "worker_completed",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-design",
            fromNodeId: "worker:job-20-design",
            toNodeId: "coordinator",
            actorRole: "策划",
            agentId: "claude",
            modelId: "claude-sonnet-4",
            effectiveModelLabel: "claude-sonnet-4",
            modelTier: "t2",
            title: "策划子代理交付完成",
            detailMd: "已输出关卡数据结构文档",
            status: "done",
          },
          {
            id: "s-5",
            seq: 5,
            timestamp: now - 9_000,
            kind: "worker_started",
            source: "persisted",
            capsuleMessageId: "msg-cap-20",
            jobId: "job-20-tech",
            fromNodeId: "coordinator",
            toNodeId: "worker:job-20-tech",
            actorRole: "技术",
            agentId: "antigravity",
            modelId: null,
            effectiveModelLabel: "默认模型",
            modelTier: "t3",
            title: "启动技术子代理",
            detailMd: "前置策划已完成，启动实现拖拽编辑面板",
            status: "running",
          },
        ],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    // 1. 冗余进度胶囊不再渲染；在末尾进行中汇总卡片直接可见主代理和活跃子代理的执行器与模型
    const statusCard = await screen.findByTestId("message-execution-status");
    expect(screen.queryByTestId("progress-capsule-msg-cap-20")).toBeNull();
    expect(statusCard).toHaveTextContent(/opencode2/);
    expect(statusCard).toHaveTextContent(/gpt-4\.1/);
    expect(within(statusCard).getByTestId("turn-status-worker-runtime-job-20-tech")).toHaveTextContent(/antigravity/);
    expect(within(statusCard).getByTestId("turn-status-worker-runtime-job-20-tech")).toHaveTextContent(/默认模型/);

    // 2. 点击末尾汇总卡片协作轨迹入口直达应用内非遮挡右侧停靠栏「协作网与执行步骤」视图
    await user.click(within(statusCard).getByTestId("turn-status-open-trace"));

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");

    const traceView = await within(drawer).findByTestId("execution-trace-view");
    expect(within(traceView).getByTestId("trace-coordinator-card")).toHaveTextContent(/opencode2/);
    expect(within(traceView).getByTestId("trace-coordinator-card")).toHaveTextContent(/gpt-4\.1/);

    const designCard = within(traceView).getByTestId("trace-worker-card-job-20-design");
    expect(designCard).toHaveTextContent(/claude/);
    expect(designCard).toHaveTextContent(/claude-sonnet-4/);

    const techCard = within(traceView).getByTestId("trace-worker-card-job-20-tech");
    expect(techCard).toHaveTextContent(/antigravity/);
    expect(techCard).toHaveTextContent(/默认模型/);

    // 3. 协作关系网 SVG 节点、连线及按时序排列的执行步骤均正确渲染
    const graphArea = within(traceView).getByTestId("trace-collaboration-network");
    expect(within(graphArea).getByTestId("collab-node-coordinator")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-node-worker:job-20-design")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-node-worker:job-20-tech")).toBeInTheDocument();
    expect(within(graphArea).getByTestId("collab-edge-edge-dep-1")).toBeInTheDocument();

    const timeline = within(traceView).getByTestId("trace-steps-timeline");
    expect(within(timeline).getByTestId("trace-step-item-1")).toBeInTheDocument();
    expect(within(timeline).getByTestId("trace-step-item-5")).toHaveTextContent(/启动技术子代理/);

    // 4. 点击协作网节点筛选相关步骤，并切换关系表视图检索边关系
    await user.click(within(graphArea).getByTestId("collab-node-worker:job-20-tech"));
    expect(within(timeline).queryByTestId("trace-step-item-1")).toBeNull();
    expect(within(timeline).getByTestId("trace-step-item-5")).toBeInTheDocument();

    await user.click(within(traceView).getByTestId("trace-graph-view-table"));
    const edgesTable = await within(traceView).findByTestId("trace-edges-table");
    expect(edgesTable).toHaveTextContent(/上游交付依赖/);

    // 5. 回归：直接点击末尾汇总卡片中的子代理芯片仍可直接查看任务报告
    await user.click(within(statusCard).getByTestId("turn-status-worker-chip-job-20-tech"));
    expect(await within(drawer).findByTestId("drawer-task-report-view")).toBeInTheDocument();
  });

  it("21. locks root viewport with h-dvh, syncs dynamic theme-color meta across palettes, and preserves desktop constraints", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const rootShell = await screen.findByTestId("app-shell-root");
    expect(rootShell.className).toContain("h-dvh");
    expect(rootShell.className).toContain("overflow-hidden");
    expect(rootShell.className).not.toContain("min-h-screen");

    // 桌面硬约束回归：左树默认 268px（jsdom 1024px 视口扣除 rail 56 + utility 40 + min main 340 + min right 340 = 248px）
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = await screen.findByTestId("primary-icon-rail");
    const col2 = await screen.findByTestId("col2-domain-host");
    expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
    expect(rail.style.getPropertyValue("--gs-v5-col1-w")).toBe("52px");
    expect(col2.style.getPropertyValue("--gs-v5-col2-w")).toBe("260px");
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    

    const themeMeta = document.head.querySelector('meta[name="theme-color"]');
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    const settingsView = await openSettings(user, "appearance");
    expect(screen.getByTestId("settings-nav-general")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-models")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-dispatch")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-quotas")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-plugins")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-network")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-updates")).toBeInTheDocument();
    expect(screen.getByTestId("settings-nav-account")).toBeInTheDocument();

    await user.click(within(settingsView).getByTestId("settings-theme-mode-light"));
    expect(themeMeta?.getAttribute("content")).toBe("#efeff0");
    await user.click(within(settingsView).getByTestId("settings-theme-mode-dark"));
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    const appearanceCard = await within(settingsView).findByTestId(
      "settings-appearance-card",
    );
    const themeSelect = within(appearanceCard).getByTestId("settings-theme-select");
    await user.click(themeSelect);
    await user.click(within(await screen.findByTestId("settings-theme-listbox")).getByTestId("settings-theme-option-gruvbox-dark"));
    expect(themeMeta?.getAttribute("content")).toBe("#282828");

    await user.click(themeSelect);
    await user.click(within(await screen.findByTestId("settings-theme-listbox")).getByTestId("settings-theme-option-tokyo-night"));
    expect(themeMeta?.getAttribute("content")).toBe("#1a1b26");

    await user.click(within(appearanceCard).getByTestId("settings-theme-reset-button"));
    expect(themeMeta?.getAttribute("content")).toBe("#08080a");

    await user.click(screen.getByTestId("settings-back-to-workspace"));
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");
    expect(drawer).not.toHaveAttribute("data-mobile-sheet");
  });

  it("22. renders minimalist mobile app header, left project drawer, global home, zero bottom tab bar, and bottom-sheet inspector drawer", async () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      render(<App />);

      const mobileHeader = await screen.findByTestId("mobile-project-header");
      expect(within(mobileHeader).queryByRole("combobox")).toBeNull();
      expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();

      const pillTrigger = within(mobileHeader).getByTestId("mobile-project-pill");
      await user.click(pillTrigger);
      const sheet = await screen.findByTestId("mobile-project-sheet");
      expect(sheet).toHaveAttribute("role", "dialog");
      expect(within(sheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();

      // Switch to 3DBubble project via Bottom-Sheet switcher, then navigate to comm via 4-Tab bar
      await user.click(within(sheet).getByTestId("mobile-project-sheet-item-proj-bubble"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
      expect(await screen.findByTestId(/mobile-tasks-list-view|work-item-detail-canvas|v3-tasks-empty-shell|project-task-kanban-board/)).toBeInTheDocument();
      const projectHeader = await screen.findByTestId("mobile-project-header");
      expect(within(projectHeader).getByTestId("mobile-project-pill")).toHaveTextContent("3DBubble");

      await user.click(screen.getByTestId("mobile-tab-comm"));
      expect(await screen.findByTestId("v3-communication-home")).toBeInTheDocument();

      // Open mobile hyperlink sheet & dismiss via close button
      await user.click(within(await screen.findByTestId("mobile-project-header")).getByTestId("mobile-open-inspector-button"));
      const inspector = await screen.findByTestId("mobile-hyperlink-sheet");
      expect(inspector).toBeInTheDocument();

      await user.click(within(inspector).getByTestId("mobile-hyperlink-sheet-more"));
      await user.click(await within(inspector).findByTestId("mobile-hyperlink-more-close-all"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-hyperlink-sheet")).toBeNull();
      });

      // Return to Global Overview via Bottom-Sheet switcher (preserves activeDomain; open Board via More popover)
      await user.click(within(await screen.findByTestId("mobile-project-header")).getByTestId("mobile-project-pill"));
      const sheet2 = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(sheet2).getByTestId("mobile-project-sheet-all-projects"));
      await user.click(screen.getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-item-board"));
      expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-tab-bar")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });

  it("23. integrates Capacitor StatusBar, Haptics, Keyboard tracking, and hardware backButton in App", async () => {
    const statusSetStyle = vi.fn(async () => undefined);
    const statusSetBg = vi.fn(async () => undefined);
    const statusSetOverlays = vi.fn(async () => undefined);
    const keyboardSetStyle = vi.fn(async () => undefined);
    const hapticsSelectionChanged = vi.fn(async () => undefined);
    const keyboardListeners: Record<string, Array<(info?: { keyboardHeight?: number }) => void>> = {};
    const appListeners: Record<string, Array<() => void>> = {};

    const win = window as unknown as Record<string, unknown>;
    win.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        StatusBar: {
          setOverlaysWebView: statusSetOverlays,
          setStyle: statusSetStyle,
          setBackgroundColor: statusSetBg,
        },
        Keyboard: {
          setStyle: keyboardSetStyle,
          addListener: vi.fn(
            async (
              eventName: string,
              cb: (info?: { keyboardHeight?: number }) => void,
            ) => {
              keyboardListeners[eventName] = keyboardListeners[eventName] ?? [];
              keyboardListeners[eventName]!.push(cb);
              return { remove: vi.fn(async () => undefined) };
            },
          ),
        },
        Haptics: {
          selectionChanged: hapticsSelectionChanged,
          impact: vi.fn(async () => undefined),
          notification: vi.fn(async () => undefined),
        },
        App: {
          addListener: vi.fn(async (eventName: string, cb: () => void) => {
            appListeners[eventName] = appListeners[eventName] ?? [];
            appListeners[eventName]!.push(cb);
            return { remove: vi.fn(async () => undefined) };
          }),
        },
      },
    };

    const origWidth = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      const state = createMockState(true);
      installFetchMock(state);
      const user = userEvent.setup();
      render(<App />);

      const mobileHeader = await screen.findByTestId("mobile-project-header");
      await waitFor(() => {
        expect(statusSetStyle).toHaveBeenCalledWith({ style: "DARK" });
        expect(statusSetBg).toHaveBeenCalledWith({ color: "#08080a" });
      });

      await user.click(
        within(mobileHeader).getByTestId("mobile-project-pill"),
      );
      const navSheet = await screen.findByTestId("mobile-project-sheet");
      expect(navSheet).toBeInTheDocument();
      await user.click(
        within(navSheet).getByTestId("mobile-project-sheet-item-proj-frosttd"),
      );
      expect(hapticsSelectionChanged).toHaveBeenCalled();

      act(() => {
        keyboardListeners.keyboardWillShow?.forEach((cb) =>
          cb({ keyboardHeight: 300 }),
        );
      });
      await waitFor(() => {
        expect(document.documentElement.dataset.keyboardOpen).toBe("true");
      });

      act(() => {
        keyboardListeners.keyboardWillHide?.forEach((cb) => cb());
      });
      await waitFor(() => {
        expect(document.documentElement.dataset.keyboardOpen).toBe("false");
      });

      await user.click(
        within(mobileHeader).getByTestId("mobile-project-pill"),
      );
      expect(await screen.findByTestId("mobile-project-sheet")).toBeInTheDocument();

      act(() => {
        appListeners.backButton?.forEach((cb) => cb());
      });
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
      delete win.Capacitor;
      delete document.documentElement.dataset.keyboardOpen;
      delete document.documentElement.dataset.platform;
      document.documentElement.style.removeProperty("--gs-keyboard-height");
    }
  });

  it("25. enables v3.1 model selection in ModelPickerModal and pinned coordinator StudioSelect in StudioSettingsView", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user, "models");
    await user.click(within(settingsView).getByTestId("settings-open-model-picker"));
    const modal = await screen.findByTestId("model-picker-modal");
    await user.click(
      await within(modal).findByTestId(
        "model-picker-row-opencode2::opencode-go/glm-5.3-flash",
      ),
    );
    await user.click(within(modal).getByTestId("model-picker-done"));

    await user.click(
      within(settingsView).getByTestId("settings-global-dispatch-prefs-toggle"),
    );
    const coordModelSelect = within(settingsView).getByTestId(
      "settings-pinned-coordinator-select",
    );
    expect(coordModelSelect).toHaveAttribute("role", "combobox");
    expect(coordModelSelect).not.toBeDisabled();
    expect(await getStudioSelectOptionValues(user, coordModelSelect)).toContain(
      "opencode2::opencode-go/glm-5.3-flash",
    );

    await selectStudioOption(
      user,
      coordModelSelect,
      "opencode2::opencode-go/glm-5.3-flash",
    );

    await waitFor(() => {
      const matched = state.calls.some((c) => {
        if (c.method !== "PATCH" || c.path !== "/api/studio/settings") return false;
        const body = c.body as {
          dispatchSchemaVersion?: number;
          modelPool?: { pinnedCoordinator?: { providerId: string; modelId: string } | null };
        };
        return (
          body.dispatchSchemaVersion === 3 &&
          body.modelPool?.pinnedCoordinator?.providerId === "opencode2" &&
          body.modelPool?.pinnedCoordinator?.modelId === "opencode-go/glm-5.3-flash"
        );
      });
      expect(matched).toBe(true);
    });
  });

  it("26. renders worktree branch & merge queue badges with approve and discard controls in ExecutionInspectorDrawer", async () => {
    const now = 1_765_000_000_000;
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-merge-ui",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "needs_you",
          activeGoal: "测试合入队列控制",
          latestDigest: "等待裁决",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-merge-1",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-merge-1",
            taskTitle: "核心战斗合入分支",
            roleLabel: "主程",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "isolated",
            skillIds: [],
            specMd: "实现并合入主干",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: "Merge conflict in src/core.ts",
            blockedReason: "Merge conflict in src/core.ts",
            resultSummary: "待审批合并",
            previewUrl: null,
            baseGitRef: "abc1234",
            startedAt: now - 5000,
            createdAt: now - 6000,
            updatedAt: now,
            finishedAt: null,
          },
          {
            id: "tkt-merge-2",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-merge-2",
            taskTitle: "实验性废弃分支",
            roleLabel: "UI",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "isolated",
            skillIds: [],
            specMd: "试验性改动",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "needs_input",
            lastError: null,
            blockedReason: "Superseded",
            resultSummary: "可废弃",
            previewUrl: null,
            baseGitRef: "abc1234",
            startedAt: now - 4000,
            createdAt: now - 5000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-merge-1",
            projectId: "proj-frosttd",
            title: "核心战斗合入分支",
            mandate: "实现并合入主干",
            roleLabel: "主程",
            status: "merge_blocked",
            workspaceMode: "isolated_worktree",
            worktreePath: "/repo/.gamestudio/worktrees/tkt-merge-1",
            branchName: "gs/tkt-merge-1/feat",
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: "L2 conflict",
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: null,
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            createdAt: now - 6000,
            updatedAt: now,
            endedAt: null,
          },
          {
            id: "tkt-merge-2",
            projectId: "proj-frosttd",
            title: "实验性废弃分支",
            mandate: "试验性改动",
            roleLabel: "UI",
            status: "merge_blocked",
            workspaceMode: "isolated_worktree",
            worktreePath: "/repo/.gamestudio/worktrees/tkt-merge-2",
            branchName: "gs/tkt-merge-2/discard",
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: "needs approval",
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: null,
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            createdAt: now - 5000,
            updatedAt: now,
            endedAt: null,
          },
        ],
        mergeQueue: [
          {
            id: "mq-1",
            projectId: "proj-frosttd",
            ticketId: "tkt-merge-1",
            status: "needs_human",
            tier: "L2",
            mergeStrategy: "no_ff",
            requireApproval: true,
            conflictingFiles: ["src/core.ts"],
            gateReport: null,
            integratorAttempts: 1,
            mergedCommitSha: null,
            lastError: "Conflict in src/core.ts",
            createdAt: now - 2000,
            updatedAt: now,
            mergedAt: null,
          },
          {
            id: "mq-2",
            projectId: "proj-frosttd",
            ticketId: "tkt-merge-2",
            status: "needs_human",
            tier: "L0",
            mergeStrategy: "no_ff",
            requireApproval: true,
            conflictingFiles: [],
            gateReport: null,
            integratorAttempts: 0,
            mergedCommitSha: null,
            lastError: null,
            createdAt: now - 1000,
            updatedAt: now,
            mergedAt: null,
          },
        ],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const branch1 = await within(drawer).findByTestId("job-branch-tkt-merge-1");
    expect(branch1).toHaveTextContent("gs/tkt-merge-1/feat");
    expect(within(drawer).getByTestId("job-merge-badge-tkt-merge-1")).toHaveTextContent(/L2/);

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-merge-1"));
    await user.click(await screen.findByTestId("drawer-merge-approve-tkt-merge-1"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-merge-1/merge/approve",
        ),
      ).toBe(true);
    });

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-merge-2"));
    await user.click(await screen.findByTestId("drawer-merge-discard-tkt-merge-2"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-merge-2/merge/discard",
        ),
      ).toBe(true);
    });
  });

  it("27. displays real-time live execution phase and tool counter for running workers in ExecutionInspectorDrawer", async () => {
    const now = 1_765_000_000_000;
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-live-phase",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "观察实时阶段",
          latestDigest: "1 个工单正在后台推进",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [
          {
            id: "tkt-phase-1",
            projectId: "proj-frosttd",
            dispatchMessageId: null,
            orcaRunId: null,
            orcaDispatchId: "tkt-phase-1",
            taskTitle: "全局视觉打磨",
            roleLabel: "前端",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "serial_shared",
            skillIds: [],
            specMd: "优化 UI 表现",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "running",
            lastError: null,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 3000,
            createdAt: now - 4000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-phase-1",
            projectId: "proj-frosttd",
            title: "全局视觉打磨",
            mandate: "优化 UI 表现",
            roleLabel: "前端",
            status: "running",
            workspaceMode: "serial_shared",
            worktreePath: null,
            branchName: null,
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: null,
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: "asg-1",
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            liveActivity: {
              phase: "tool_running",
              currentToolTitle: "npx vitest run",
              lastEventAt: now,
              phaseStartedAt: now - 1000,
              toolCallCount: 4,
              consecutiveFailureStreak: 0,
            },
            createdAt: now - 4000,
            updatedAt: now,
            endedAt: null,
          } as SchedulingTicket & { liveActivity?: unknown },
        ],
        mergeQueue: [],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const phaseBadge = await within(drawer).findByTestId("job-live-phase-tkt-phase-1");
    expect(phaseBadge).toHaveTextContent("执行工具: npx vitest run");
    expect(phaseBadge).toHaveTextContent("4 次工具");
  });

  it("29. displays waiting_network recovery state in progress_capsule and ExecutionInspectorDrawer with immediate retry", async () => {
    const now = 1_765_000_000_000;
    const recoveryReason = "网络中断，已挂起等待网络恢复后自动续跑 (ENOTFOUND)";
    const state = createMockState(true);
    state.dispatchByProject = {
      "proj-frosttd": {
        thread: {
          projectId: "proj-frosttd",
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: "run-net-recovery",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "working",
          activeGoal: "联网同步关卡",
          latestDigest: "1 个工单等待网络恢复",
          lastError: null,
          createdAt: now - 5000,
          updatedAt: now,
        },
        messages: [
          {
            id: "msg-cap-net-1",
            projectId: "proj-frosttd",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "执行进度：0/1 已完成",
            payload: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              dispatcherModelLabel: "默认模型",
              jobs: [
                {
                  id: "tkt-net-1",
                  taskTitle: "联网同步关卡",
                  roleLabel: "程序",
                  status: "queued",
                  attemptNo: 1,
                  agentId: "antigravity",
                  modelId: null,
                  effectiveModelLabel: "默认模型",
                  lastError: recoveryReason,
                  recoveryState: "waiting_network",
                  nextRetryAt: now + 10_000,
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 3000,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "tkt-net-1",
            projectId: "proj-frosttd",
            dispatchMessageId: "msg-cap-net-1",
            orcaRunId: null,
            orcaDispatchId: "tkt-net-1",
            taskTitle: "联网同步关卡",
            roleLabel: "程序",
            agentId: "antigravity",
            modelId: null,
            worktreeMode: "serial_shared",
            skillIds: [],
            specMd: "同步远程资源",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "queued",
            lastError: `waiting_network:${recoveryReason}`,
            resultSummary: null,
            previewUrl: null,
            startedAt: now - 3000,
            createdAt: now - 4000,
            updatedAt: now,
            finishedAt: null,
          },
        ],
        skills: [],
      },
    };
    state.schedulingTicketsByProject = {
      "proj-frosttd": {
        tickets: [
          {
            id: "tkt-net-1",
            projectId: "proj-frosttd",
            title: "联网同步关卡",
            mandate: "同步远程资源",
            roleLabel: "程序",
            status: "queued",
            workspaceMode: "serial_shared",
            worktreePath: null,
            branchName: null,
            baseGitRef: "abc1234",
            targetBranch: "main",
            mergeCommitSha: null,
            retainedReason: `waiting_network:${recoveryReason}`,
            dependsOn: [],
            originMessageId: null,
            activeAssignmentId: "asg-net-1",
            providerId: "antigravity",
            modelId: null,
            latestReport: null,
            humanAction: null,
            handedBackTriggers: [],
            recovery: {
              state: "waiting_network",
              reason: recoveryReason,
              attempt: 2,
              nextRetryAt: now + 10_000,
            },
            createdAt: now - 4000,
            updatedAt: now,
            endedAt: null,
          } as SchedulingTicket,
        ],
        mergeQueue: [],
      },
    };

    installFetchMock(state);
    seedProjectChatStartup("proj-frosttd");
    const user = userEvent.setup();
    render(<App />);

    const chip = await screen.findByTestId("turn-status-worker-chip-tkt-net-1");
    expect(screen.queryByTestId("progress-capsule-msg-cap-net-1")).toBeNull();
    expect(chip).toHaveTextContent("等待网络恢复");

    await user.keyboard("{Control>}.{/Control}");
    const drawer = await screen.findByTestId("execution-inspector-drawer");

    const recoveryBadge = await within(drawer).findByTestId("job-recovery-badge-tkt-net-1");
    expect(recoveryBadge).toHaveTextContent(/等待网络恢复/);
    expect(recoveryBadge.className).toContain("text-[var(--warning,var(--gs-warning))]");
    expect(recoveryBadge.className).not.toContain("gs-badge");

    const errorSummary = await within(drawer).findByTestId("job-error-summary-tkt-net-1");
    expect(errorSummary).toHaveTextContent(recoveryReason);

    await user.click(within(drawer).getByTestId("drawer-worker-more-tkt-net-1"));
    await user.click(await screen.findByTestId("drawer-retry-now-tkt-net-1"));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.method === "POST" &&
            c.path === "/api/projects/proj-frosttd/scheduling/tickets/tkt-net-1/retry",
        ),
      ).toBe(true);
    });
  });
});
