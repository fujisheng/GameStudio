import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChatQuote,
  Project,
  User,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { StudioIcon } from "../src/components/icons";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchState,
  StudioGlobalThread,
} from "../src/lib/api";
import {
  appendPendingChatQuote,
  buildDispatchMessageQuote,
  buildExplorePlanQuote,
  buildQuotedTargetIndex,
  buildStatusCardQuote,
  buildWorkerChipCardQuote,
  buildWorkerEntryQuote,
  extractChatSelectionQuote,
  findQuoteRangesInElement,
  formatChatQuoteHeader,
  getQuotedTargetSummary,
} from "../src/lib/chat-quotes-ui";
import { StudioProvider } from "../src/lib/store";

const WEB_ROOT = path.resolve(__dirname, "..");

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
    this.onclose?.(new CloseEvent("close"));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeUser(): User {
  const now = 1_765_000_000_000;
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
    createdAt: now,
  };
}

function makeProject(): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-quote-ui",
    slug: "quote-ui-demo",
    name: "QuoteDemo",
    description: "会话引用测试项目",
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
  };
}

function selectTextInsideElement(element: HTMLElement, phrase: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    const value = node.nodeValue ?? "";
    const idx = value.indexOf(phrase);
    if (idx >= 0) {
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, idx + phrase.length);
      Object.defineProperty(range, "getBoundingClientRect", {
        value: () => ({
          top: 180,
          left: 240,
          right: 380,
          bottom: 204,
          width: 140,
          height: 24,
          x: 240,
          y: 180,
          toJSON: () => ({}),
        }),
      });
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      fireEvent(document, new Event("selectionchange"));
      fireEvent.mouseUp(document);
      return;
    }
    node = walker.nextNode();
  }
  throw new Error(`Text phrase not found in element: ${phrase}`);
}

function setupUiHarness(initial?: {
  projectMessages?: DispatchMessage[];
  globalMessages?: StudioGlobalDispatchMessage[];
  threadStatus?: ProjectDispatchThread["status"];
}) {
  const now = 1_765_000_000_000;
  const user = makeUser();
  const project = makeProject();

  const projectMessages: DispatchMessage[] = [
    ...(initial?.projectMessages ?? []),
  ];
  const globalMessages: StudioGlobalDispatchMessage[] = [
    ...(initial?.globalMessages ?? []),
  ];

  const projectSentBodies: Array<{
    text: string;
    mode?: string;
    quotes?: ChatQuote[];
  }> = [];
  const globalSentBodies: Array<{
    text: string;
    targetProjectIds?: string[];
    quotes?: ChatQuote[];
  }> = [];

  const thread: ProjectDispatchThread = {
    projectId: project.id,
    orcaEnvironment: "local",
    orcaRepoId: "repo-quote",
    orcaRepoPath: "/Volumes/FData/QuoteDemo",
    orcaRunId: "run-quote",
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "默认模型",
    status: initial?.threadStatus ?? "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    interruptedTurn: null,
    compactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  const globalThread: StudioGlobalThread = {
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
  };

  const dispatchState = (): ProjectDispatchState => ({
    thread,
    messages: [...projectMessages],
    jobs: [
      {
        id: "job-quote-1",
        projectId: project.id,
        dispatchMessageId: "msg-cap-1",
        orcaDispatchId: null,
        taskTitle: "战斗手感调优",
        roleLabel: "数值策划",
        agentId: "opencode2",
        modelId: "gpt-5",
        effectiveModelLabel: "gpt-5",
        modelTier: "t2",
        worktreeMode: "isolated_worktree",
        skillIds: [],
        specMd: "调整打击感",
        dependsOnJobIds: [],
        attemptNo: 1,
        maxAutoHealRounds: 2,
        status: "running",
        resultSummary: null,
        lastError: null,
        previewUrl: null,
        createdAt: now - 5_000,
        updatedAt: now - 1_000,
        startedAt: now - 5_000,
        finishedAt: null,
      },
    ],
    skills: [],
    userMessageOutline: [],
    messagePagination: {
      totalCount: projectMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: null,
      newestCursor: null,
    },
  });

  const globalState = (): StudioGlobalDispatchState => ({
    thread: globalThread,
    messages: [...globalMessages],
    messagePagination: {
      totalCount: globalMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: null,
      newestCursor: null,
    },
    userMessageOutline: [],
    activeTickets: [],
  });

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({
        authenticated: true,
        user,
        producerMemberId: "mem-1",
      });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [project] });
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
          sendShortcut: "enter",
        },
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp-local",
          appVersion: "1.0.0",
          hosts: [],
          agents: [{ id: "opencode2", name: "OpenCode", default: true }],
          providers: [],
          error: null,
        },
      });
    }
    if (pathname === "/api/runtime/usage") {
      return jsonResponse({
        usage: { overallLevel: "comfortable", providers: [], updatedAt: now },
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        threads: [thread],
        activeJobsCount: 1,
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (pathname === "/api/dispatch/global/messages" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        text?: string;
        targetProjectIds?: string[];
        quotes?: ChatQuote[];
      };
      globalSentBodies.push({
        text: body.text ?? "",
        targetProjectIds: body.targetProjectIds,
        quotes: body.quotes,
      });
      const userMessage: StudioGlobalDispatchMessage = {
        id: `gmsg-user-${globalSentBodies.length}`,
        role: "user",
        kind: "text",
        contentMd: body.text ?? "",
        targetProjectIds: body.targetProjectIds ?? [],
        linkedProjectId: null,
        linkedProjectMessageId: null,
        payload: body.quotes?.length ? { quotes: body.quotes } : {},
        status: "sent",
        decisionChoice: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };
      globalMessages.push(userMessage);
      return jsonResponse({ thread: globalThread, userMessage }, 202);
    }
    if (pathname === "/api/dispatch/global") {
      return jsonResponse(globalState());
    }
    if (
      pathname === `/api/projects/${project.id}/dispatch/messages` &&
      method === "POST"
    ) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        text?: string;
        mode?: string;
        quotes?: ChatQuote[];
      };
      projectSentBodies.push({
        text: body.text ?? "",
        mode: body.mode,
        quotes: body.quotes,
      });
      const userMessage: DispatchMessage = {
        id: `msg-user-${projectSentBodies.length}`,
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: body.text ?? "",
        payload: body.quotes?.length ? { quotes: body.quotes } : {},
        status: "sent",
        decisionChoice: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };
      projectMessages.push(userMessage);
      return jsonResponse({ userMessage, thread }, 202);
    }
    if (pathname === `/api/projects/${project.id}/dispatch`) {
      return jsonResponse(dispatchState());
    }
    return jsonResponse({
      items: [],
      discussions: [],
      workflows: [],
      roles: [],
      runners: [],
      chats: [],
      tasks: [],
      locks: [],
      templates: [],
      runs: [],
      blockers: [],
      gates: [],
    });
  });

  vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  return { project, projectSentBodies, globalSentBodies };
}

describe("会话引用功能全场景 TDD（总控对话 + 全局总控 + 子 Worker）", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("1. 纯逻辑库与图标/样式护栏", () => {
    it("正确提取 DOM 划词选区锚点并生成普通消息、总控卡片、状态卡与 Worker 条目的引用对象", () => {
      const container = document.createElement("div");
      const msgDiv = document.createElement("div");
      msgDiv.setAttribute("data-quote-target-id", "msg-a1");
      msgDiv.setAttribute("data-quote-target-kind", "assistant_message");
      msgDiv.setAttribute("data-quote-source-label", "总控回复");
      msgDiv.setAttribute("data-quote-title", "架构说明");
      msgDiv.textContent = "前文介绍：右侧栏默认宽度 420px 支持拖拽。后续补充。";
      container.appendChild(msgDiv);
      document.body.appendChild(container);

      const textNode = msgDiv.firstChild!;
      const targetPhrase = "右侧栏默认宽度 420px";
      const startOffset = msgDiv.textContent!.indexOf(targetPhrase);
      const range = document.createRange();
      range.setStart(textNode, startOffset);
      range.setEnd(textNode, startOffset + targetPhrase.length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);

      const extracted = extractChatSelectionQuote(
        container,
        sel,
        "project_dispatch",
      );
      expect(extracted).not.toBeNull();
      expect(extracted?.scope).toBe("selection");
      expect(extracted?.targetKind).toBe("assistant_message");
      expect(extracted?.targetId).toBe("msg-a1");
      expect(extracted?.sourceLabel).toBe("总控回复");
      expect(extracted?.title).toBe("架构说明");
      expect(extracted?.quoteText).toBe("右侧栏默认宽度 420px");
      expect(extracted?.prefixText).toContain("前文介绍");

      // 在容器内反查 Range
      const foundRanges = findQuoteRangesInElement(
        msgDiv,
        "右侧栏默认宽度 420px",
        extracted?.prefixText,
        extracted?.suffixText,
      );
      expect(foundRanges).toHaveLength(1);
      expect(foundRanges[0]?.toString()).toBe("右侧栏默认宽度 420px");

      document.body.removeChild(container);
      sel?.removeAllRanges();

      // 整卡/整片构建
      const decisionMsg: DispatchMessage = {
        id: "msg-dec-1",
        projectId: "proj-1",
        role: "dispatcher",
        kind: "decision_card",
        contentMd: "是否启用新着色方案",
        payload: {
          title: "主题配色确认",
          question: "请选择默认调色板：neutral 或 slate。",
        },
        status: "pending_decision",
        decisionChoice: null,
        createdAt: 1000,
        resolvedAt: null,
      };
      const decQuote = buildDispatchMessageQuote(
        decisionMsg,
        "project_dispatch",
      );
      expect(decQuote.scope).toBe("card");
      expect(decQuote.targetKind).toBe("decision_card");
      expect(decQuote.title).toBe("主题配色确认");
      expect(decQuote.quoteText).toContain("请选择默认调色板");
      expect(formatChatQuoteHeader(decQuote)).toBe("决策确认卡 · 主题配色确认");

      const outcomeQuote = buildDispatchMessageQuote(
        {
          id: "msg-out-hdr",
          role: "dispatcher",
          kind: "outcome_card",
          contentMd: "已完成输入法组合键回归。",
          payload: {},
        },
        "project_dispatch",
      );
      expect(outcomeQuote.title).toBeUndefined();
      expect(formatChatQuoteHeader(outcomeQuote)).toBe("成果验收卡");
      expect(
        formatChatQuoteHeader({
          sourceLabel: "成果验收卡",
          title: "成果验收卡",
        }),
      ).toBe("成果验收卡");

      const statusQuote = buildStatusCardQuote({
        sourceSession: "project_dispatch",
        stageLabel: "并行执行中",
        headline: "2 个 Worker 正在推进",
        detail: "后端和前端同步开发中",
        activeWorkers: [{ roleLabel: "前端", taskTitle: "重构输入框" }],
      });
      expect(statusQuote.scope).toBe("card");
      expect(statusQuote.targetKind).toBe("status_card");
      expect(statusQuote.quoteText).toContain("2 个 Worker 正在推进");

      const workerChipQuote = buildWorkerChipCardQuote({
        sourceSession: "global_dispatch",
        parentCardId: "gmsg-cap-1",
        workerId: "job-1",
        projectName: "Demo",
        roleLabel: "数值策划",
        taskTitle: "调整伤害公式",
        status: "running",
      });
      expect(workerChipQuote.scope).toBe("card");
      expect(workerChipQuote.targetKind).toBe("worker_card");
      expect(workerChipQuote.subTargetId).toBe("job-1");

      const planQuote = buildExplorePlanQuote({
        id: "plan-1",
        title: "探索战斗系统方案",
        summary: "拆解打击感与受击反馈",
        goals: ["帧判定精确到 16ms"],
      });
      expect(planQuote.scope).toBe("card");
      expect(planQuote.targetKind).toBe("explore_plan");

      const workerEntry: WorkerStreamEntry = {
        id: "wse-p-1",
        ticketId: "tkt-1",
        assignmentId: null,
        seq: 1,
        role: "assistant",
        kind: "progress_report",
        subject: "plan",
        body: "- [x] 完成核心算法\n- [ ] 补全单测",
        streaming: false,
        createdAt: 1000,
        updatedAt: 1000,
      };
      const workerQuote = buildWorkerEntryQuote(workerEntry, {
        roleLabel: "开发",
      });
      expect(workerQuote.sourceSession).toBe("worker_session");
      expect(workerQuote.scope).toBe("message");
      expect(workerQuote.targetKind).toBe("worker_progress");

      // 去重合并与索引统计
      const pending = appendPendingChatQuote([], decQuote);
      expect(appendPendingChatQuote(pending, decQuote)).toHaveLength(1);
      const index = buildQuotedTargetIndex(
        [
          {
            id: "msg-u-1",
            payload: { quotes: [statusQuote] },
          },
        ],
        [decQuote],
      );
      expect(getQuotedTargetSummary(index, "msg-dec-1").state).toBe("draft");
      expect(getQuotedTargetSummary(index, statusQuote.targetId).state).toBe(
        "referenced",
      );
      expect(
        getQuotedTargetSummary(index, statusQuote.targetId).referencedCount,
      ).toBe(1);
    });

    it("注册 quote 矢量图标并保证 CSS 引用样式仅复用 --gs-* 变量且零硬编码纯色", () => {
      const { container } = render(<StudioIcon name="quote" size="sm" />);
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("data-studio-icon")).toBe("quote");
      expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);

      const indexCss = fs.readFileSync(
        path.join(WEB_ROOT, "src/index.css"),
        "utf8",
      );
      expect(indexCss).toContain(".gs-quoted-target-draft");
      expect(indexCss).toContain(".gs-quoted-target-referenced");
      expect(indexCss).toContain(".gs-quote-pending-chip");
      expect(indexCss).toContain(".gs-quote-sent-card");
      expect(indexCss).toContain(".gs-quote-inline-composer");

      const markerIdx = indexCss.indexOf(".gs-quoted-target-draft");
      expect(markerIdx).toBeGreaterThan(-1);
      const quoteSection = indexCss.slice(markerIdx);
      expect(quoteSection).toContain("var(--gs-");
      expect(quoteSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });
  });

  describe("2. 项目总控对话引用（划词 + 整张卡片 + 文档流内联批注 + 回跳高亮）", () => {
    it("支持划词引用、一键引用决策卡/成果卡/状态卡、原文引用态标识、发送持久化及回跳定位", async () => {
      const now = 1_765_000_000_000;
      const initialMessages: DispatchMessage[] = [
        {
          id: "msg-ast-1",
          projectId: "proj-quote-ui",
          role: "dispatcher",
          kind: "text",
          contentMd: "建议先统一顶部间距，再调整侧边栏折叠动画。",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: now - 4_000,
          resolvedAt: null,
        },
        {
          id: "msg-dec-1",
          projectId: "proj-quote-ui",
          role: "dispatcher",
          kind: "decision_card",
          contentMd: "是否开启自动保存草稿",
          payload: {
            title: "草稿保存策略",
            question: "确认在本地保留多项目草稿？",
            options: [{ id: "opt-1", label: "确认开启" }],
          },
          status: "pending_decision",
          decisionChoice: null,
          createdAt: now - 3_000,
          resolvedAt: null,
        },
        {
          id: "msg-out-1",
          projectId: "proj-quote-ui",
          role: "dispatcher",
          kind: "outcome_card",
          contentMd: "已完成输入法组合键与快捷键冲突排查。",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: now - 2_000,
          resolvedAt: null,
        },
      ];

      const { projectSentBodies } = setupUiHarness({
        projectMessages: initialMessages,
        threadStatus: "working",
      });
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      // 1) 在总控普通回复划词选中，弹出内联工具条并加入待发引用栏
      const astRow = await screen.findByText("建议先统一顶部间距，再调整侧边栏折叠动画。");
      selectTextInsideElement(astRow, "统一顶部间距");

      const toolbar = await screen.findByTestId("chat-quote-selection-toolbar");
      await user.click(
        within(toolbar).getByTestId("chat-quote-selection-add-btn"),
      );

      const pendingBar = await screen.findByTestId("dispatch-pending-quotes");
      expect(pendingBar).toHaveTextContent("统一顶部间距");

      // 原消息展示草稿引用态标识
      const astWrapper = astRow.closest("[data-quote-target-id='msg-ast-1']") as HTMLElement;
      expect(astWrapper).toHaveAttribute("data-quote-state", "draft");
      expect(
        within(astWrapper).getByTestId("quote-source-badge-msg-ast-1"),
      ).toHaveTextContent("引用中");

      // 2) 一键引用决策卡与成果验收卡及执行状态卡
      await user.click(screen.getByTestId("quote-trigger-msg-dec-1"));
      await user.click(screen.getByTestId("quote-trigger-msg-out-1"));
      await user.click(screen.getByTestId("quote-trigger-turn-status-card"));

      expect(within(pendingBar).getAllByTestId("pending-quote-item")).toHaveLength(4);
      expect(pendingBar).toHaveTextContent("草稿保存策略");
      expect(pendingBar).toHaveTextContent("成果验收卡");
      expect(pendingBar).toHaveTextContent("后台协同执行中");
      expect(pendingBar).toHaveTextContent("战斗手感调优");

      // 3) 输入补充内容并发送
      await user.type(
        screen.getByTestId("dispatch-chat-input"),
        "请基于这些引用一起处理",
      );
      await user.click(screen.getByTestId("dispatch-chat-send"));

      await waitFor(() => {
        expect(projectSentBodies).toHaveLength(1);
      });
      expect(projectSentBodies[0]?.text).toBe("请基于这些引用一起处理");
      expect(projectSentBodies[0]?.quotes).toHaveLength(4);

      // 发送后气泡内展示引用卡片列表，原文状态切换为「已被引用」，点击引用块高亮原文
      const userMsgRow = (
        await screen.findByText("请基于这些引用一起处理")
      ).closest("[data-message-id]") as HTMLElement;
      const quoteList = within(userMsgRow).getByTestId("message-quote-list");
      expect(quoteList).toHaveTextContent("统一顶部间距");
      expect(quoteList).toHaveTextContent("草稿保存策略");

      expect(astWrapper).toHaveAttribute("data-quote-state", "referenced");
      expect(
        within(astWrapper).getByTestId("quote-source-badge-msg-ast-1"),
      ).toHaveTextContent("已被引用");

      // 点击第一条引用卡片回跳高亮原文
      const jumpBtn = within(quoteList).getAllByRole("button")[0]!;
      await user.click(jumpBtn);
      await waitFor(() => {
        expect(
          astRow.closest("[data-message-id='msg-ast-1']"),
        ).toHaveAttribute("data-highlighted", "true");
      });
    });

    it("支持卡片就地展开文档流内联批注框（非浮层），切换「仅作注释」与「转为任务」并直接发送", async () => {
      const now = 1_765_000_000_000;
      const { projectSentBodies } = setupUiHarness({
        projectMessages: [
          {
            id: "msg-dec-inline",
            projectId: "proj-quote-ui",
            role: "dispatcher",
            kind: "decision_card",
            contentMd: "是否调整战斗镜头震动幅度",
            payload: { title: "镜头震动确认", question: "建议微调到 0.35" },
            status: "pending_decision",
            decisionChoice: null,
            createdAt: now - 2_000,
            resolvedAt: null,
          },
        ],
      });
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      const annotateTrigger = await screen.findByTestId(
        "quote-annotate-trigger-msg-dec-inline",
      );
      await user.click(annotateTrigger);

      const inlineBox = await screen.findByTestId("chat-inline-quote-composer");
      // 确认它是文档流内联卡片而不是 fixed 遮罩弹窗
      expect(inlineBox.className).not.toContain("fixed");

      await user.click(within(inlineBox).getByTestId("inline-quote-intent-note"));
      await user.type(
        within(inlineBox).getByTestId("inline-quote-note-input"),
        "先记一下数值，暂不动代码",
      );
      await user.click(within(inlineBox).getByTestId("inline-quote-send-btn"));

      await waitFor(() => {
        expect(projectSentBodies).toHaveLength(1);
      });
      expect(projectSentBodies[0]?.mode).toBe("explore");
      expect(projectSentBodies[0]?.quotes?.[0]?.intent).toBe("note");
      expect(projectSentBodies[0]?.quotes?.[0]?.note).toBe(
        "先记一下数值，暂不动代码",
      );
    });
  });

  describe("3. 工作室通用全局总控对话引用（跨项目进度卡 + 决策卡 + 普通回复）", () => {
    it("支持在通用总控引用跨项目进度卡与普通消息，发送携带 quotes 且点击可定位回原文", async () => {
      const now = 1_765_000_000_000;
      const { globalSentBodies } = setupUiHarness({
        globalMessages: [
          {
            id: "gmsg-cap-1",
            role: "dispatcher",
            kind: "progress_capsule",
            contentMd: "正在跨项目协调构建与验证",
            targetProjectIds: ["proj-quote-ui"],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            payload: {
              jobs: [
                {
                  id: "job-g1",
                  projectId: "proj-quote-ui",
                  projectName: "QuoteDemo",
                  taskTitle: "实现会话引用",
                  roleLabel: "开发",
                  status: "running",
                },
              ],
            },
            status: "sent",
            decisionChoice: null,
            createdAt: now - 3_000,
            resolvedAt: null,
          },
          {
            id: "gmsg-ast-1",
            role: "dispatcher",
            kind: "text",
            contentMd: "所有项目构建缓存均位于外置盘。",
            targetProjectIds: [],
            linkedProjectId: null,
            linkedProjectMessageId: null,
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now - 2_000,
            resolvedAt: null,
          },
        ],
      });
      const user = userEvent.setup();

      render(
        <StudioProvider>
          <StudioGlobalDispatcherChatView />
        </StudioProvider>,
      );

      // 一键引用跨项目进度卡 + 普通回复
      const capTrigger = await screen.findByTestId("quote-trigger-gmsg-cap-1");
      await user.click(capTrigger);
      await user.click(screen.getByTestId("quote-trigger-gmsg-ast-1"));

      const pendingBar = await screen.findByTestId("global-pending-quotes");
      expect(within(pendingBar).getAllByTestId("pending-quote-item")).toHaveLength(2);
      expect(pendingBar).toHaveTextContent("跨项目调度进度");

      await user.type(
        screen.getByTestId("global-dispatch-chat-input"),
        "优先关注第一个进度卡",
      );
      await user.click(screen.getByTestId("global-dispatch-send-btn"));

      await waitFor(() => {
        expect(globalSentBodies).toHaveLength(1);
      });
      expect(globalSentBodies[0]?.quotes).toHaveLength(2);
      expect(globalSentBodies[0]?.quotes?.[0]?.targetKind).toBe(
        "progress_capsule",
      );

      const capEl = screen
        .getByTestId("quote-source-badge-gmsg-cap-1")
        .closest("[data-quote-target-id='gmsg-cap-1']") as HTMLElement;
      expect(capEl).toHaveAttribute("data-quote-state", "referenced");

      // 点击已发送消息里的引用块回跳并高亮该卡片
      const sentBubble = (await screen.findByText("优先关注第一个进度卡")).closest(
        "[data-testid^='global-msg-']",
      ) as HTMLElement;
      const quoteBtn = within(sentBubble).getAllByRole("button")[0]!;
      await user.click(quoteBtn);

      await waitFor(() => {
        const capRow = screen.getByTestId("global-msg-gmsg-cap-1");
        expect(capRow.className).toContain("gs-message-jump-highlight");
      });
    });
  });

  describe("4. 子 Worker 实时会话引用（画布模式 + 抽屉只读态保护）", () => {
    it("支持划词引用和整片引用 Worker 消息，发送携带 quotes 并回跳高亮，只读模式隐藏可发送引用操作", async () => {
      const now = 1_765_000_000_000;
      const entries: WorkerStreamEntry[] = [
        {
          id: "wse-ast-1",
          ticketId: "tkt-1",
          assignmentId: "asg-1",
          seq: 1,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: "已修复列表空态，同时补齐了键盘 ESC 关闭支持。",
          streaming: false,
          createdAt: now - 3_000,
          updatedAt: now - 3_000,
        },
        {
          id: "wse-prog-1",
          ticketId: "tkt-1",
          assignmentId: "asg-1",
          seq: 2,
          role: "assistant",
          kind: "progress_report",
          subject: "report",
          body: "测试全部通过，准备合入。",
          streaming: false,
          createdAt: now - 2_000,
          updatedAt: now - 2_000,
        },
        {
          id: "wse-usr-old",
          ticketId: "tkt-1",
          assignmentId: "asg-1",
          seq: 3,
          role: "user",
          kind: "user_prompt",
          subject: "human_reply",
          body: "历史跟进消息",
          quotes: [
            {
              id: "qt-old-1",
              sourceSession: "worker_session",
              scope: "message",
              targetKind: "worker_progress",
              targetId: "wse-prog-1",
              sourceLabel: "阶段总结",
              quoteText: "测试全部通过，准备合入。",
              intent: "note",
            },
          ],
          deliveryStatus: "read",
          streaming: false,
          createdAt: now - 1_000,
          updatedAt: now - 1_000,
        },
      ];

      const onSendWithQuotes = vi.fn();
      const user = userEvent.setup();

      function StatefulWorkerPanel({ readOnly = false }: { readOnly?: boolean }) {
        const [draft, setDraft] = useState("");
        const [pendingQuotes, setPendingQuotes] = useState<ChatQuote[]>([]);
        return (
          <WorkerLiveChatPanel
            projectId="proj-1"
            variant={readOnly ? "drawer" : "canvas"}
            taskTitle="实现引用"
            roleLabel="前端"
            jobStatus={readOnly ? "done" : "running"}
            entries={entries}
            rawLogs={[]}
            loading={false}
            liveActivity={null}
            canSendMessage={!readOnly}
            cannotSendReason={readOnly ? "会话已结束" : null}
            showComposer={!readOnly}
            draftText={draft}
            onDraftChange={setDraft}
            pendingQuotes={pendingQuotes}
            onPendingQuotesChange={setPendingQuotes}
            sending={false}
            onSend={() => {}}
            onSendWithQuotes={onSendWithQuotes}
          />
        );
      }

      const { rerender } = render(<StatefulWorkerPanel />);

      // 历史消息已存在引用块和原文被引用态标识
      const progBadge = screen.getByTestId("quote-source-badge-wse-prog-1");
      expect(progBadge).toHaveTextContent("已被引用");

      // 在 Worker 回复上划词引用
      const astNode = screen.getByText(
        "已修复列表空态，同时补齐了键盘 ESC 关闭支持。",
      );
      selectTextInsideElement(astNode, "键盘 ESC 关闭支持");
      const toolbar = await screen.findByTestId("chat-quote-selection-toolbar");
      await user.click(
        within(toolbar).getByTestId("chat-quote-selection-add-btn"),
      );

      expect(screen.getByTestId("worker-pending-quotes")).toHaveTextContent(
        "键盘 ESC 关闭支持",
      );

      // 输入并发送
      await user.type(screen.getByTestId("drawer-steer-input"), "补充快捷键测试");
      await user.click(screen.getByTestId("drawer-steer-send"));

      expect(onSendWithQuotes).toHaveBeenCalledTimes(1);
      expect(onSendWithQuotes).toHaveBeenCalledWith({
        text: "补充快捷键测试",
        quotes: expect.arrayContaining([
          expect.objectContaining({
            targetId: "wse-ast-1",
            quoteText: "键盘 ESC 关闭支持",
          }),
        ]),
      });

      // 只读状态：不渲染新增引用按钮，但保留历史引用展示与原文标识
      rerender(<StatefulWorkerPanel readOnly />);
      expect(screen.queryByTestId("quote-trigger-wse-ast-1")).toBeNull();
      expect(screen.getByTestId("quote-source-badge-wse-prog-1")).toBeVisible();
      expect(screen.getByTestId("message-quote-list")).toHaveTextContent(
        "测试全部通过，准备合入。",
      );
    });
  });
});
