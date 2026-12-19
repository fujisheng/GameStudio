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
  buildTaskReportCardQuote,
  buildTaskReportSelectionQuote,
  buildWikiDocCardQuote,
  buildWikiDocSelectionQuote,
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

      const reportCardQuote = buildTaskReportCardQuote({
        taskId: "tkt-rep-1",
        title: "UI 重构报告",
        roleLabel: "前端",
        summary: "已重构上下文菜单",
        projectId: "proj-1",
      });
      expect(reportCardQuote.sourceSession).toBe("task_report");
      expect(reportCardQuote.scope).toBe("card");
      expect(reportCardQuote.targetKind).toBe("task_report");
      expect(reportCardQuote.targetId).toBe("tkt-rep-1");

      const reportSelQuote = buildTaskReportSelectionQuote({
        taskId: "tkt-rep-1",
        reportTitle: "UI 重构报告",
        sectionLabel: "达成效果",
        quoteText: "选中卡片右键即可引用",
        projectId: "proj-1",
      });
      expect(reportSelQuote.sourceSession).toBe("task_report");
      expect(reportSelQuote.scope).toBe("selection");
      expect(reportSelQuote.targetKind).toBe("task_report");

      const wikiCardQuote = buildWikiDocCardQuote({
        path: "docs/art/ui-design-system.md",
        title: "UI 设计规范",
        excerpt: "Codex 极简三栏规范",
        projectId: "proj-1",
      });
      expect(wikiCardQuote.sourceSession).toBe("wiki_doc");
      expect(wikiCardQuote.scope).toBe("card");
      expect(wikiCardQuote.targetKind).toBe("wiki_doc");
      expect(wikiCardQuote.targetId).toBe("docs/art/ui-design-system.md");

      const wikiSelQuote = buildWikiDocSelectionQuote({
        path: "docs/art/ui-design-system.md",
        title: "UI 设计规范",
        sectionLabel: "配色系统",
        quoteText: "仅使用 --gs-* 变量",
        projectId: "proj-1",
      });
      expect(wikiSelQuote.sourceSession).toBe("wiki_doc");
      expect(wikiSelQuote.scope).toBe("selection");
      expect(wikiSelQuote.targetKind).toBe("wiki_doc");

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
      expect(indexCss).toContain(".gs-quote-card-selected");
      expect(indexCss).toContain(".gs-context-menu");

      const markerIdx = indexCss.indexOf(".gs-quoted-target-draft");
      expect(markerIdx).toBeGreaterThan(-1);
      const quoteSection = indexCss.slice(markerIdx);
      expect(quoteSection).toContain("var(--gs-");
      expect(quoteSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });
  });

  describe("2. 项目总控对话引用（卡片选中右键引用 + 纯划词批注 + 回跳高亮）", () => {
    it("卡片不渲染显式引用/批注按钮；支持选中卡片后右键引用、直接右键状态卡与Worker芯片、发送持久化与回跳定位", async () => {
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

      // 0) 确认卡片和消息上不渲染显式引用/批注按钮
      const astRow = await screen.findByText("建议先统一顶部间距，再调整侧边栏折叠动画。");
      expect(screen.queryByTestId("quote-trigger-msg-dec-1")).toBeNull();
      expect(screen.queryByTestId("quote-annotate-trigger-msg-dec-1")).toBeNull();
      expect(screen.queryByTestId("quote-trigger-msg-out-1")).toBeNull();
      expect(screen.queryByTestId("quote-trigger-turn-status-card")).toBeNull();
      expect(screen.queryByTestId("quote-worker-chip-job-quote-1")).toBeNull();

      // 1) 在总控普通回复划词选中，弹出划词胶囊条并点击「引用」加入待发引用栏
      selectTextInsideElement(astRow, "统一顶部间距");

      const toolbar = await screen.findByTestId("chat-quote-selection-toolbar");
      await user.click(
        within(toolbar).getByTestId("chat-quote-selection-add-btn"),
      );

      const pendingBar = await screen.findByTestId("dispatch-pending-quotes");
      expect(pendingBar).toHaveTextContent("统一顶部间距");

      // 原消息展示只读草稿引用态标识
      const astWrapper = astRow.closest("[data-quote-target-id='msg-ast-1']") as HTMLElement;
      expect(astWrapper).toHaveAttribute("data-quote-state", "draft");
      expect(
        within(astWrapper).getByTestId("quote-source-badge-msg-ast-1"),
      ).toHaveTextContent("引用中");

      // 2) 左键点击决策卡非按钮区使其选中，然后右键弹出菜单引用（菜单不包含批注项）
      const decCard = screen.getByTestId("decision-card-msg-dec-1");
      await user.click(within(decCard).getByText("草稿保存策略"));
      expect(decCard).toHaveAttribute("data-card-selected", "true");

      fireEvent.contextMenu(decCard, { clientX: 320, clientY: 260 });
      const ctxMenu1 = await screen.findByTestId("quote-context-menu");
      expect(within(ctxMenu1).queryByTestId("context-menu-action-annotate")).toBeNull();
      await user.click(within(ctxMenu1).getByTestId("context-menu-action-quote"));

      // 3) 直接右键成果验收卡、执行状态卡和 Worker 任务芯片均可引用
      const outCard = screen.getByTestId("outcome-card-msg-out-1");
      fireEvent.contextMenu(outCard, { clientX: 340, clientY: 300 });
      const ctxMenu2 = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctxMenu2).getByTestId("context-menu-action-quote"));

      const statusCard = screen.getByTestId("message-execution-status");
      fireEvent.contextMenu(statusCard, { clientX: 360, clientY: 340 });
      const ctxMenu3 = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctxMenu3).getByTestId("context-menu-action-quote"));

      const workerChip = screen.getByTestId("turn-status-worker-item-job-quote-1");
      fireEvent.contextMenu(workerChip, { clientX: 380, clientY: 360 });
      const ctxMenu4 = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctxMenu4).getByTestId("context-menu-action-quote"));

      expect(within(pendingBar).getAllByTestId("pending-quote-item")).toHaveLength(5);
      expect(pendingBar).toHaveTextContent("草稿保存策略");
      expect(pendingBar).toHaveTextContent("成果验收卡");
      expect(pendingBar).toHaveTextContent("后台协同执行中");
      expect(pendingBar).toHaveTextContent("战斗手感调优");

      // 4) 输入补充内容并发送
      await user.type(
        screen.getByTestId("dispatch-chat-input"),
        "请基于这些引用一起处理",
      );
      await user.click(screen.getByTestId("dispatch-chat-send"));

      await waitFor(() => {
        expect(projectSentBodies).toHaveLength(1);
      });
      expect(projectSentBodies[0]?.text).toBe("请基于这些引用一起处理");
      expect(projectSentBodies[0]?.quotes).toHaveLength(5);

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

    it("仅保留划词批注（支持选区胶囊或选区右键触发），切换「仅作注释」并直接发送", async () => {
      const now = 1_765_000_000_000;
      const { projectSentBodies } = setupUiHarness({
        projectMessages: [
          {
            id: "msg-ast-inline",
            projectId: "proj-quote-ui",
            role: "dispatcher",
            kind: "text",
            contentMd: "战斗镜头震动幅度建议微调到 0.35 以提升连击舒适度。",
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
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );

      const astText = await screen.findByText(
        "战斗镜头震动幅度建议微调到 0.35 以提升连击舒适度。",
      );
      selectTextInsideElement(astText, "微调到 0.35");

      // 在划词选区上直接右键也可弹出包含「引用选中内容」与「划词批注」的上下文菜单
      fireEvent.contextMenu(astText, { clientX: 280, clientY: 220 });
      const ctxMenu = await screen.findByTestId("quote-context-menu");
      expect(
        within(ctxMenu).getByTestId("context-menu-action-quote"),
      ).toBeInTheDocument();
      await user.click(
        within(ctxMenu).getByTestId("context-menu-action-annotate"),
      );

      const inlineBox = await screen.findByTestId("chat-inline-quote-composer");
      expect(inlineBox.className).not.toContain("fixed");
      expect(inlineBox).toHaveTextContent("微调到 0.35");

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
      expect(projectSentBodies[0]?.quotes?.[0]?.scope).toBe("selection");
      expect(projectSentBodies[0]?.quotes?.[0]?.quoteText).toBe("微调到 0.35");
      expect(projectSentBodies[0]?.quotes?.[0]?.intent).toBe("note");
      expect(projectSentBodies[0]?.quotes?.[0]?.note).toBe(
        "先记一下数值，暂不动代码",
      );
    });
  });

  describe("3. 工作室通用全局总控对话引用（跨项目进度卡右键引用 + 普通回复）", () => {
    it("移除显式按钮，通过右键跨项目进度卡与普通消息完成引用、发送与回跳定位", async () => {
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

      const capRow = await screen.findByTestId("global-msg-gmsg-cap-1");
      expect(screen.queryByTestId("quote-trigger-gmsg-cap-1")).toBeNull();
      expect(screen.queryByTestId("quote-global-job-job-g1")).toBeNull();

      // 右键跨项目进度卡引用整卡
      fireEvent.contextMenu(capRow, { clientX: 300, clientY: 220 });
      const ctx1 = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctx1).getByTestId("context-menu-action-quote"));

      // 右键跨项目子任务行单独引用该任务卡
      const jobItem = screen.getByTestId("global-capsule-job-job-g1");
      fireEvent.contextMenu(jobItem, { clientX: 310, clientY: 260 });
      const ctx2 = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctx2).getByTestId("context-menu-action-quote"));

      const pendingBar = await screen.findByTestId("global-pending-quotes");
      expect(within(pendingBar).getAllByTestId("pending-quote-item")).toHaveLength(2);
      expect(pendingBar).toHaveTextContent("跨项目调度进度");
      expect(pendingBar).toHaveTextContent("实现会话引用");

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
      expect(globalSentBodies[0]?.quotes?.[1]?.targetKind).toBe("worker_card");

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
        expect(capRow.className).toContain("gs-message-jump-highlight");
      });
    });
  });

  describe("4. 子 Worker 实时会话引用（右键整条 + 划词引用/批注 + 只读态保护）", () => {
    it("移除消息显式按钮，支持右键引用整条阶段汇报、划词引用与只读保护", async () => {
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

      expect(screen.queryByTestId("quote-trigger-wse-ast-1")).toBeNull();
      expect(screen.queryByTestId("quote-annotate-trigger-wse-ast-1")).toBeNull();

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

      // 右键阶段总结条目整条引用
      const progBlock = screen
        .getByText("测试全部通过，准备合入。")
        .closest("[data-quote-target-id='wse-prog-1']") as HTMLElement;
      fireEvent.contextMenu(progBlock, { clientX: 280, clientY: 260 });
      const ctxMenu = await screen.findByTestId("quote-context-menu");
      await user.click(within(ctxMenu).getByTestId("context-menu-action-quote"));

      expect(screen.getByTestId("worker-pending-quotes")).toHaveTextContent(
        "键盘 ESC 关闭支持",
      );
      expect(screen.getByTestId("worker-pending-quotes")).toHaveTextContent(
        "测试全部通过，准备合入。",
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
          expect.objectContaining({
            targetId: "wse-prog-1",
            scope: "message",
          }),
        ]),
      });

      // 只读状态：不渲染新增引用菜单项，但保留复制与历史引用展示
      rerender(<StatefulWorkerPanel readOnly />);
      fireEvent.contextMenu(
        screen
          .getByText("已修复列表空态，同时补齐了键盘 ESC 关闭支持。")
          .closest("[data-quote-target-id='wse-ast-1']") as HTMLElement,
        { clientX: 280, clientY: 200 },
      );
      const readOnlyMenu = await screen.findByTestId("quote-context-menu");
      expect(
        within(readOnlyMenu).queryByTestId("context-menu-action-quote"),
      ).toBeNull();
      expect(
        within(readOnlyMenu).getByTestId("context-menu-action-copy"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("quote-source-badge-wse-prog-1")).toBeVisible();
      expect(screen.getByTestId("message-quote-list")).toHaveTextContent(
        "测试全部通过，准备合入。",
      );
    });
  });
});
