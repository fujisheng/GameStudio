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
import type { Project } from "@gamestudio/protocol";
import {
  api,
  type ProjectDispatchState,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type ReportAnnotation,
  type ReportAnnotationConversion,
  type TaskReportRecord,
  type WorkerJob,
} from "../src/lib/api";

const mockStudioState: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => mockStudioState,
  useStudio: () => mockStudioState,
}));

import { useRef } from "react";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { ReportInlineAnnotationLayer } from "../src/components/ReportInlineAnnotationLayer";
import { extractSelectionAnchorFromContainer } from "../src/lib/report-annotations-ui";
import {
  ANNOTATION_UNDERLINE_BOTTOM_OFFSET_PX,
  deduplicateOverlappingAnnotationRects,
  findQuoteRangeInContainer,
  hitTestAnnotationAtPoint,
  layoutMarginPins,
  mergeLineRects,
  type ResolvedAnnotationLayout,
} from "../src/lib/report-annotation-dom";

const mockOpenKnowledgeDoc = vi.fn();
const mockOpenTaskReport = vi.fn();
const mockOpenProjectView = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockStageQuoteToProjectChat = vi.fn();
const mockStageQuoteToGlobalChat = vi.fn();

function setupDefaultStudioMock() {
  Object.keys(mockStudioState).forEach((k) => delete mockStudioState[k]);
  const project: Project = {
    id: "proj-ann-1",
    slug: "ann-demo",
    name: "批注演示项目",
    description: "测试报告批注与转任务",
    engineType: "web",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
  Object.assign(mockStudioState, {
    selectedProjectId: project.id,
    projects: [project],
    skills: [],
    studioSettings: {
      trustLevel: "key_decisions",
      dispatcherAgent: "opencode",
      dispatcherModel: "",
      workerAgent: "opencode",
      workerModel: "",
      outputLanguage: "zh-CN",
    },
    sendShortcut: "enter",
    dispatchVersionByProject: {},
    dagByProject: {},
    projectViewMode: "reports",
    setProjectViewMode: vi.fn(),
    executionDrawerOpen: false,
    openExecutionDrawer: mockOpenExecutionDrawer,
    closeExecutionDrawer: vi.fn(),
    focusedWorkerSessionJobId: null,
    openWorkerLiveSession: mockOpenWorkerLiveSession,
    liveWorkerActivityByTicketId: {},
    setActiveCapabilityRun: vi.fn(),
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
    openKnowledgeDoc: mockOpenKnowledgeDoc,
    selectedTaskReportId: null,
    setSelectedTaskReportId: mockSetSelectedTaskReportId,
    openTaskReport: mockOpenTaskReport,
    openProjectView: mockOpenProjectView,
    openTaskInspector: vi.fn(),
    openReportFileDiff: vi.fn(),
    selectedExecutionJobId: null,
    selectedExecutionDiffFilePath: null,
    setProjectKnowledgeCount: vi.fn(),
    reportProjectSubviewSignals: vi.fn(),
    isProjectOutcomeUnread: () => false,
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    refreshAll: vi.fn().mockResolvedValue(undefined),
    refreshProjectDag: vi.fn().mockResolvedValue(undefined),
    refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
    markDecisionResolved: vi.fn(),
    openProjectChat: vi.fn(),
    stageQuoteToProjectChat: mockStageQuoteToProjectChat,
    queuedChatQuotesByProject: {},
    consumeQueuedProjectChatQuotes: vi.fn(() => []),
    stageQuoteToGlobalChat: mockStageQuoteToGlobalChat,
    queuedGlobalChatQuotes: [],
    consumeQueuedGlobalChatQuotes: vi.fn(() => []),
    openCreateProjectModal: vi.fn(),
    can: () => true,
    loadingData: false,
    syncStatus: "connected",
    syncError: null,
    retrySyncNow: vi.fn(),
  });
}

function buildSampleReport(): TaskReportRecord {
  return {
    taskId: "tkt-research-1",
    projectId: "proj-ann-1",
    title: "动作游戏核心打击感与竞品调研报告",
    roleLabel: "Design Researcher",
    status: "done",
    source: "structured",
    agentId: "opencode",
    modelId: "gemini-4",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/tkt-research-1",
    mergeCommitSha: "deadbeef1234",
    durationMs: 120_000,
    executiveSummary: "本次调研拆解了 3 款主流动作游戏的打击感曲线与反馈节点。",
    decisions: [
      {
        title: "打击感核心参数基准",
        decision: "采用 4 帧受击顿帧配合轻微镜头震动作为基础动作模板",
        rationale: "兼顾手感和连招流畅度",
        alternatives: ["无顿帧纯靠音效"],
        owner: "worker",
      },
    ],
    technicalChoices: [],
    architecture: {
      overview: "采用时间缩放与物理震动解耦设计",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: "基于动作关键帧表完成竞品横评",
      steps: ["采集视频帧率", "拆解顿帧窗口"],
      changedFiles: ["docs/design/research-combat.md"],
    },
    outcome: {
      achieved: "输出完整对照表格与初步推荐值",
      metrics: ["对比样本 3 款"],
      verification: "人工帧数抽检",
      risksOrFollowups: ["移动端低帧率适配尚未测量"],
    },
    gateReport: null,
    processArtifacts: [
      {
        path: "docs/design/research-combat.md",
        name: "research-combat.md",
        title: "动作战斗竞品调研全文",
        category: "design",
        kind: "markdown",
      },
    ],
    wikiDocsUpdated: [],
    completeness: { score: 4, total: 5, missingSections: ["technicalChoices"] },
    reportMdPath: ".gamestudio/task-reports/tkt-research-1.md",
    markdownContent: "# 任务报告\n",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    finishedAt: 1_700_000_100_000,
  };
}

function makeDomRect(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON() {
      return {};
    },
  } as DOMRect;
}

function mockRangeGeometry(rect: DOMRect): () => void {
  const originalGetBoundingClientRect = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect",
  );
  const originalGetClientRects = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getClientRects",
  );
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: () => rect,
  });
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    writable: true,
    value: () => [rect] as unknown as DOMRectList,
  });
  return () => {
    if (originalGetBoundingClientRect) {
      Object.defineProperty(
        Range.prototype,
        "getBoundingClientRect",
        originalGetBoundingClientRect,
      );
    } else {
      delete (Range.prototype as { getBoundingClientRect?: unknown })
        .getBoundingClientRect;
    }
    if (originalGetClientRects) {
      Object.defineProperty(
        Range.prototype,
        "getClientRects",
        originalGetClientRects,
      );
    } else {
      delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    }
  };
}

describe("报告批注内联重做与总控一键转任务工作流（TDD）", () => {
  let restoreRangeGeometry: (() => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    resetDocsCol2StoreForTest();
    setupDefaultStudioMock();
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "reports";
  });

  afterEach(() => {
    restoreRangeGeometry?.();
    restoreRangeGeometry = null;
    cleanup();
    vi.restoreAllMocks();
  });

  it("1. DOM 锚定纯函数支持跨行内标签匹配、上下文消歧、矩形合并、防碰撞排布与点击命中", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <section data-annotation-section-key="summary" data-annotation-section-label="执行摘要">
        <p>第一段讨论<strong>受击顿帧</strong>窗口的基准参数。</p>
      </section>
      <section data-annotation-section-key="decisions" data-annotation-section-label="关键决策">
        <p>次要段落也提到<code>受击顿帧</code>，而核心段落指出在移动端需要动态缩减<code>受击顿帧</code>时长以维持流畅度。</p>
      </section>
    `;
    document.body.appendChild(container);

    const range = findQuoteRangeInContainer(container, {
      sectionKey: "decisions",
      quoteText: "受击顿帧时长",
      prefixText: "需要动态缩减",
      suffixText: "以维持流畅度",
    });
    expect(range).not.toBeNull();
    expect(range!.toString().replace(/\s+/g, " ").trim()).toBe("受击顿帧时长");

    // 合并同行矩形并保留跨行矩形
    const merged = mergeLineRects([
      { left: 10, top: 20, width: 30, height: 16 },
      { left: 41, top: 21, width: 25, height: 15 },
      { left: 10, top: 44, width: 40, height: 16 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({ left: 10, top: 20, width: 56, height: 16 });
    expect(merged[1]).toEqual({ left: 10, top: 44, width: 40, height: 16 });

    // 边注序号图标防碰撞排布（相近高度自动下推 >= 6px）
    const pinPositions = layoutMarginPins(
      [
        { id: "ann-1", desiredTop: 40 },
        { id: "ann-2", desiredTop: 44 },
        { id: "ann-3", desiredTop: 48 },
      ],
      { pinHeight: 24, gap: 6, minTop: 4 },
    );
    expect(pinPositions.get("ann-1")).toBe(40);
    expect(pinPositions.get("ann-2")).toBe(70);
    expect(pinPositions.get("ann-3")).toBe(100);

    // 命中测试
    const layouts: ResolvedAnnotationLayout[] = [
      {
        annotation: {
          id: "ann-hit-1",
          projectId: "p",
          targetKind: "task_report",
          targetKey: "t",
          targetTitle: "t",
          sourceTaskId: null,
          kind: "issue",
          status: "open",
          anchor: {},
          commentMd: "c",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1,
          updatedAt: 1,
          resolvedAt: null,
        },
        indexNumber: 1,
        rects: [{ left: 100, top: 50, width: 120, height: 18 }],
        desiredTop: 50,
        pinTop: 50,
        hasRangeMatch: true,
        sectionEl: null,
      },
    ];
    expect(hitTestAnnotationAtPoint({ x: 140, y: 69 }, layouts)).toBe("ann-hit-1");
    expect(hitTestAnnotationAtPoint({ x: 140, y: 95 }, layouts)).toBeNull();

    container.remove();
  });

  it("2. extractSelectionAnchorFromContainer 提取划词引用与语境，并忽略批注 UI 内部选区", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <section data-annotation-section-key="decisions" data-annotation-section-label="1. 采用的关键决策">
        <h3>1. 采用的关键决策</h3>
        <p>第一阶段仅抽样 3 款动作游戏做帧率对比，后续可补充主机端作品。</p>
      </section>
      <div data-annotation-ui="true">
        <p>批注浮卡内部文字不应触发二次划词</p>
        <textarea>输入框里的内容</textarea>
      </div>
    `;
    document.body.appendChild(container);
    const p = container.querySelector("section p")!;
    const textNode = p.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 4);
    range.setEnd(textNode, 15);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    const anchor = extractSelectionAnchorFromContainer(container, sel);
    expect(anchor).not.toBeNull();
    expect(anchor!.sectionKey).toBe("decisions");
    expect(anchor!.sectionLabel).toBe("1. 采用的关键决策");
    expect(anchor!.quoteText).toBe("仅抽样 3 款动作游戏");
    expect(anchor!.prefixText).toContain("第一阶段");
    expect(anchor!.suffixText).toContain("做帧率对比");

    // 批注 UI 内部选区必须被忽略
    const uiP = container.querySelector('[data-annotation-ui="true"] p')!;
    const uiRange = document.createRange();
    uiRange.setStart(uiP.firstChild as Text, 0);
    uiRange.setEnd(uiP.firstChild as Text, 6);
    sel.removeAllRanges();
    sel.addRange(uiRange);
    expect(extractSelectionAnchorFromContainer(container, sel)).toBeNull();

    sel.removeAllRanges();
    container.remove();
  });

  it("3. ProjectTaskReportsView 仅保留划词批注（无批注此段/整篇表单）并支持划词与报告卡右键引用到总控对话", async () => {
    const user = userEvent.setup();
    const report = buildSampleReport();
    const reportsRes: ProjectTaskReportsResponse = {
      summary: {
        totalTasks: 1,
        completedTasks: 1,
        runningTasks: 0,
        attentionTasks: 0,
        structuredReportsCount: 1,
        synthesizedReportsCount: 0,
        coveragePercent: 100,
        totalDecisionsCount: 1,
        totalTechChoicesCount: 0,
        totalProcessArtifactsCount: 1,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [report],
      unlinkedProcessArtifacts: [],
    };

    const storedAnnotations: ReportAnnotation[] = [];
    const storedConversions: ReportAnnotationConversion[] = [];

    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(reportsRes);
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [],
    });
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: report.taskId,
      projectId: report.projectId,
      sourceKind: "no_git_context",
      baseRef: null,
      headRef: null,
      branchName: null,
      mergeCommitSha: null,
      unavailableReason: null,
      totals: { files: 0, additions: 0, deletions: 0 },
      files: [],
    });
    vi.spyOn(api, "listReportAnnotations").mockImplementation(async () => ({
      annotations: [...storedAnnotations],
      conversions: [...storedConversions],
    }));
    vi.spyOn(api, "createReportAnnotation").mockImplementation(
      async (_pid, input) => {
        const created: ReportAnnotation = {
          id: `ann-${storedAnnotations.length + 1}`,
          projectId: report.projectId,
          targetKind: input.targetKind,
          targetKey: input.targetKey,
          targetTitle: input.targetTitle ?? report.title,
          sourceTaskId: input.sourceTaskId ?? report.taskId,
          kind: input.kind ?? "issue",
          status: "open",
          anchor: input.anchor ?? {},
          commentMd: input.commentMd,
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_200_000 + storedAnnotations.length * 100,
          updatedAt: 1_700_000_200_000 + storedAnnotations.length * 100,
          resolvedAt: null,
        };
        storedAnnotations.push(created);
        return { annotation: created };
      },
    );
    vi.spyOn(api, "updateReportAnnotation").mockImplementation(
      async (_pid, annId, patch) => {
        const target = storedAnnotations.find((a) => a.id === annId)!;
        if (patch.commentMd !== undefined) target.commentMd = patch.commentMd;
        if (patch.kind !== undefined) target.kind = patch.kind;
        if (patch.status !== undefined) target.status = patch.status;
        target.updatedAt += 50;
        return { annotation: { ...target } };
      },
    );
    const convertSpy = vi
      .spyOn(api, "convertReportAnnotations")
      .mockImplementation(async (_pid, input) => {
        const conv: ReportAnnotationConversion = {
          id: "conv-1",
          projectId: report.projectId,
          targetKind: input.targetKind,
          targetKey: input.targetKey,
          targetTitle: report.title,
          dispatchMessageId: "msg-conv-1",
          annotationIds:
            input.annotationIds ?? storedAnnotations.map((a) => a.id),
          splitStrategy: input.splitStrategy ?? "auto",
          producerNote: input.producerNote ?? "",
          compiledPromptMd: "【报告批注转任务】...",
          dispatchState: "assigned",
          derivedTickets: [
            {
              id: "tkt-follow-1",
              title: "补充主机端动作样本拆解",
              roleLabel: "Design Researcher",
              status: "running",
              linkKind: "created",
              providerId: "opencode",
              modelId: "gemini-4",
              createdAt: 1_700_000_300_000,
              updatedAt: 1_700_000_300_000,
            },
          ],
          createdAt: 1_700_000_300_000,
        };
        storedConversions.unshift(conv);
        storedAnnotations.forEach((a) => {
          if (conv.annotationIds.includes(a.id)) {
            a.status = "converted";
            a.conversionId = conv.id;
          }
        });
        return {
          conversion: conv,
          updatedAnnotations: [...storedAnnotations],
          dispatchMessageId: "msg-conv-1",
          receipt: {
            messageId: "msg-conv-1",
            routeTarget: "coordinator",
            lane: "L2_optimistic",
            reason: "由报告批注一键转任务直达项目总控",
          },
        };
      });

    restoreRangeGeometry = mockRangeGeometry(makeDomRect(120, 200, 180, 18));

    render(
      <div className="flex">
        <DocsCol2Panel projectId={report.projectId} project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView
          projectId={report.projectId}
          projectName="批注演示项目"
        />
      </div>,
    );

    const taskItem = await screen.findByTestId("col2-docs-report-item");
    await user.click(taskItem);
    const detailArticle = await screen.findByTestId("task-report-detail-view");

    // 确认无「批注此段」区块按钮，且初始不展开左侧批注栏
    expect(screen.queryByTestId("section-annotate-trigger-decisions")).toBeNull();
    expect(screen.queryByTestId("section-annotate-trigger-executiveSummary")).toBeNull();
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();
    expect(screen.queryByTestId("task-report-annotations-sidebar")).toBeNull();

    // 在执行摘要中划词：先弹出轻浮胶囊条 [引用] [批注]，不立即弹出大输入框
    const summaryTextEl = within(detailArticle).getByText(
      /拆解了 3 款主流动作游戏的打击感曲线/,
    );
    const textNode = summaryTextEl.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 5);
    range.setEnd(textNode, 18);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(detailArticle);

    const selBar = await screen.findByTestId("report-selection-toolbar");
    expect(screen.queryByTestId("inline-annotation-composer")).toBeNull();
    expect(within(selBar).getByTestId("report-selection-quote-btn")).toBeInTheDocument();

    // 点击「批注」后展开 Codex 内联划词批注框
    await user.click(within(selBar).getByTestId("report-selection-annotate-btn"));
    const composer = await screen.findByTestId("inline-annotation-composer");
    expect(composer).toHaveTextContent("解了 3 款主流动作游戏的");

    // 输入第 1 条纯划词批注并保存
    await user.click(within(composer).getByTestId("inline-annotation-kind-question"));
    await user.type(
      within(composer).getByTestId("inline-annotation-input"),
      "这里仅作备忘记录，暂时不需要派发任务。",
    );
    await user.click(within(composer).getByTestId("inline-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();
    const pin1 = await screen.findByTestId("annotation-margin-pin-ann-1");
    expect(pin1).toHaveAttribute("data-annotation-cluster", "true");
    expect(pin1).toHaveTextContent("#1");
    expect(
      screen.getByTestId("annotation-quote-underline-ann-1"),
    ).toBeInTheDocument();

    // 在关键决策段落再次划词，演示第 2 条划词批注
    const decisionTextEl = within(detailArticle).getByText(
      /采用 4 帧受击顿帧配合轻微镜头震动/,
    );
    const decNode = decisionTextEl.firstChild as Text;
    const decRange = document.createRange();
    decRange.setStart(decNode, 2);
    decRange.setEnd(decNode, 16);
    sel.removeAllRanges();
    sel.addRange(decRange);
    fireEvent.mouseUp(detailArticle);

    const selBar2 = await screen.findByTestId("report-selection-toolbar");
    await user.click(within(selBar2).getByTestId("report-selection-annotate-btn"));
    const composer2 = await screen.findByTestId("inline-annotation-composer");
    expect(composer2).toHaveTextContent("4 帧受击顿帧配合轻微镜头");
    await user.type(
      within(composer2).getByTestId("inline-annotation-input"),
      "请补充主机端代表作品拆解并验证 30fps。",
    );
    await user.click(within(composer2).getByTestId("inline-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(2);
    });
    const pin2 = await screen.findByTestId("annotation-margin-pin-ann-2");
    expect(pin2).toHaveAttribute("data-annotation-cluster", "true");
    expect(pin2).toHaveTextContent("#2");

    // 划词后点击「引用」，直达项目总控对话并携带 task_report 划词引用
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(detailArticle);
    const selBar3 = await screen.findByTestId("report-selection-toolbar");
    await user.click(within(selBar3).getByTestId("report-selection-quote-btn"));
    expect(mockStageQuoteToProjectChat).toHaveBeenCalledWith(
      report.projectId,
      expect.objectContaining({
        sourceSession: "task_report",
        scope: "selection",
        targetKind: "task_report",
        targetId: report.taskId,
        quoteText: "解了 3 款主流动作游戏的",
      }),
      expect.objectContaining({ navigateToChat: true }),
    );

    // 点击琥珀细下划线所在坐标：就地弹出查看/编辑浮卡，可直接修改并保存
    fireEvent.click(detailArticle, { clientX: 130, clientY: 208 });
    const popover = await screen.findByTestId("inline-annotation-popover");
    expect(popover).toHaveTextContent("这里仅作备忘记录，暂时不需要派发任务。");
    await user.click(within(popover).getByTestId("inline-popover-edit-btn"));
    const editBox = within(popover).getByTestId("inline-popover-edit-input");
    await user.clear(editBox);
    await user.type(editBox, "备忘：待后续手动核实主机帧率表现。");
    await user.click(within(popover).getByTestId("inline-popover-save-btn"));
    await waitFor(() => {
      expect(api.updateReportAnnotation).toHaveBeenCalledWith(
        report.projectId,
        "ann-1",
        expect.objectContaining({ commentMd: "备忘：待后续手动核实主机帧率表现。" }),
      );
    });

    // 右键左侧报告卡片可将整份报告引用到总控对话
    fireEvent.contextMenu(taskItem, { clientX: 160, clientY: 220 });
    const cardMenu = await screen.findByTestId("quote-context-menu");
    expect(within(cardMenu).queryByTestId("context-menu-action-annotate")).toBeNull();
    await user.click(within(cardMenu).getByTestId("context-menu-action-quote"));
    expect(mockStageQuoteToProjectChat).toHaveBeenCalledWith(
      report.projectId,
      expect.objectContaining({
        sourceSession: "task_report",
        scope: "card",
        targetKind: "task_report",
        targetId: report.taskId,
      }),
      expect.objectContaining({ navigateToChat: true }),
    );

    // 需要转任务时点击顶部批注图标按钮或条件出现的「转总控 (2)」，右侧划出批注栏（无整篇输入表单）
    const topToggle = screen.getByTestId("task-report-annotations-toggle");
    expect(topToggle).toHaveAttribute("aria-label", "批注 (2)");
    expect(screen.getByTestId("reports-header-convert-btn")).toHaveTextContent("转总控 (2)");
    await user.click(topToggle);

    // 抽屉展开时隐藏页头重复的「转总控 (N)」按钮
    expect(screen.queryByTestId("reports-header-convert-btn")).toBeNull();

    const rightDrawer = await screen.findByTestId(
      "task-report-annotations-sidebar",
    );
    expect(rightDrawer).toHaveAttribute("data-placement", "right");
    expect(within(rightDrawer).getByTestId("close-annotations-drawer")).toBeInTheDocument();
    expect(within(rightDrawer).queryByText("返回列表")).toBeNull();
    const panel = within(rightDrawer).getByTestId("report-annotations-panel");
    expect(within(panel).queryByTestId("report-annotation-input")).toBeNull();

    const checkbox1 = within(panel).getByLabelText("勾选批注 ann-1");
    await user.click(checkbox1);

    await user.click(within(panel).getByTestId("annotation-split-strategy-select"));
    await user.click(await screen.findByRole("option", { name: "拆分多个任务" }));
    await user.type(
      within(panel).getByTestId("annotation-convert-note-input"),
      "仅转第 2 条到调研工单。",
    );
    await user.click(within(panel).getByTestId("annotation-convert-submit-btn"));

    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(
        report.projectId,
        expect.objectContaining({
          targetKind: "task_report",
          targetKey: report.taskId,
          splitStrategy: "multiple",
          producerNote: "仅转第 2 条到调研工单。",
          annotationIds: ["ann-2"],
        }),
      );
    });

    expect(panel).toHaveTextContent("补充主机端动作样本拆解");
    await user.click(
      within(panel).getByTestId("annotation-goto-coordinator-btn"),
    );
    expect(mockOpenProjectView).toHaveBeenCalledWith(report.projectId, "comm", {
      navigationMode: "drill",
    });
  });

  it("4. ProjectTaskReportsView 归档过程产物支持划词批注（无整篇表单）与卡片右键引用到总控对话", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({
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
        totalProcessArtifactsCount: 1,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [],
      unlinkedProcessArtifacts: [
        {
          path: "docs/reports/legacy-research.md",
          name: "legacy-research.md",
          title: "历史商业化变现调研报告",
          category: "design",
          kind: "markdown",
          docType: "process_artifact",
          exclusionReason: "excluded_directory",
          exclusionDetail: "位于过程目录",
          sizeBytes: 1500,
          updatedAt: 1_700_000_000_000,
          excerpt: "历史抽卡模型对比",
        },
      ],
    });
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/reports/legacy-research.md",
        name: "legacy-research.md",
        title: "历史商业化变现调研报告",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "process_artifact",
        admissionStatus: "excluded",
        sizeBytes: 1500,
        updatedAt: 1_700_000_000_000,
        excerpt: "",
      },
      content:
        "# 历史商业化变现调研报告\n\n## 保底曲线\n目前只测算了单卡池方案，混池尚未验证。",
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [],
    });
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [],
      conversions: [],
    });
    const createSpy = vi
      .spyOn(api, "createReportAnnotation")
      .mockResolvedValue({
        annotation: {
          id: "ann-leg-1",
          projectId: "proj-ann-1",
          targetKind: "document",
          targetKey: "docs/reports/legacy-research.md",
          targetTitle: "历史商业化变现调研报告",
          sourceTaskId: null,
          kind: "issue",
          status: "open",
          anchor: {
            sectionLabel: "保底曲线",
            quoteText: "单卡池方案",
          },
          commentMd: "补充混池保底测算。",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_100_000,
          updatedAt: 1_700_000_100_000,
          resolvedAt: null,
        },
      });

    restoreRangeGeometry = mockRangeGeometry(makeDomRect(100, 180, 150, 18));

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-ann-1" project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView
          projectId="proj-ann-1"
          projectName="批注演示项目"
        />
      </div>,
    );

    const legacySec = await screen.findByTestId("col2-docs-group-archives");
    const legacyRow = within(legacySec)
      .getByText("历史商业化变现调研报告")
      .closest("button") as HTMLElement;

    // 右键归档过程产物卡片可直接引用到总控对话
    fireEvent.contextMenu(legacyRow, { clientX: 150, clientY: 280 });
    const legacyMenu = await screen.findByTestId("quote-context-menu");
    await user.click(within(legacyMenu).getByTestId("context-menu-action-quote"));
    expect(mockStageQuoteToProjectChat).toHaveBeenCalledWith(
      "proj-ann-1",
      expect.objectContaining({
        scope: "card",
        targetKind: "process_artifact",
        targetId: "docs/reports/legacy-research.md",
      }),
      expect.objectContaining({ navigateToChat: true }),
    );

    // 点开归档过程产物，通过正文划词完成批注（左侧栏无无划词表单）
    await user.click(legacyRow);
    const legacyView = await screen.findByTestId("legacy-process-artifact-view");
    const bodyEl = await within(legacyView).findByText(/目前只测算了单卡池方案/);
    const tNode = bodyEl.firstChild as Text;
    const range = document.createRange();
    range.setStart(tNode, 6);
    range.setEnd(tNode, 11);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent.mouseUp(legacyView);

    const selBar = await screen.findByTestId("report-selection-toolbar");
    await user.click(within(selBar).getByTestId("report-selection-annotate-btn"));
    const inlineComposer = await screen.findByTestId("inline-annotation-composer");
    await user.type(
      within(inlineComposer).getByTestId("inline-annotation-input"),
      "补充混池保底测算。",
    );
    await user.click(
      within(inlineComposer).getByTestId("inline-annotation-submit-btn"),
    );

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        "proj-ann-1",
        expect.objectContaining({
          targetKind: "document",
          targetKey: "docs/reports/legacy-research.md",
          anchor: expect.objectContaining({ quoteText: "单卡池方案" }),
          commentMd: "补充混池保底测算。",
        }),
      );
    });

    await user.click(screen.getByTestId("legacy-artifact-annotations-toggle"));
    const leftDrawer = await screen.findByTestId(
      "task-report-annotations-sidebar",
    );
    expect(
      within(leftDrawer).queryByTestId("report-annotation-input"),
    ).toBeNull();
  });

  it("5. ProjectKnowledgeBaseView 支持 Wiki 卡片右键引用、正文划词引用与划词批注转任务", async () => {
    const user = userEvent.setup();
    const listing: ProjectKnowledgeListing = {
      workspaceRoot: "/mock/ws",
      counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
      lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
      sourceCounts: { ledger: 0, docs: 1, superpowers: 0, root: 0 },
      kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
      items: [
        {
          path: "docs/design/research-sample.md",
          name: "research-sample.md",
          title: "Roguelike 构筑深度调研",
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          docType: "reference",
          admissionStatus: "admitted",
          sizeBytes: 2100,
          updatedAt: 1_700_000_000_000,
          excerpt: "构筑流派与随机事件配比",
          producedByJobId: "tkt-wiki-src",
          producedByRole: "Design",
        },
      ],
    };

    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: listing.items[0]!,
      content: "# Roguelike 构筑深度调研\n\n## 词条池\n当前未统计前期卡手率。",
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [
        {
          targetKind: "document",
          targetKey: "docs/design/research-sample.md",
          openCount: 1,
          convertedCount: 0,
          resolvedCount: 0,
          totalCount: 1,
        },
      ],
    });
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [
        {
          id: "ann-kb-1",
          projectId: "proj-ann-1",
          targetKind: "document",
          targetKey: "docs/design/research-sample.md",
          targetTitle: "Roguelike 构筑深度调研",
          sourceTaskId: "tkt-wiki-src",
          kind: "question",
          status: "open",
          anchor: {
            sectionLabel: "词条池",
            quoteText: "当前未统计前期卡手率",
          },
          commentMd: "前 3 关出现卡手的概率需要仿真验证。",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_050_000,
          updatedAt: 1_700_000_050_000,
          resolvedAt: null,
        },
      ],
      conversions: [],
    });
    const convertSpy = vi
      .spyOn(api, "convertReportAnnotations")
      .mockResolvedValue({
        conversion: {
          id: "conv-kb-1",
          projectId: "proj-ann-1",
          targetKind: "document",
          targetKey: "docs/design/research-sample.md",
          targetTitle: "Roguelike 构筑深度调研",
          dispatchMessageId: "msg-kb-1",
          annotationIds: ["ann-kb-1"],
          splitStrategy: "single",
          producerNote: "",
          compiledPromptMd: "【报告批注转任务】...",
          dispatchState: "dispatching",
          derivedTickets: [],
          createdAt: 1_700_000_080_000,
        },
        updatedAnnotations: [],
        dispatchMessageId: "msg-kb-1",
        receipt: {
          messageId: "msg-kb-1",
          routeTarget: "coordinator",
          lane: "L2_optimistic",
          reason: "由报告批注一键转任务直达项目总控",
        },
      });

    restoreRangeGeometry = mockRangeGeometry(makeDomRect(80, 160, 140, 18));

    mockStudioState.projectViewMode = "knowledge";
    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-ann-1" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView
          projectId="proj-ann-1"
          projectName="批注演示项目"
        />
      </div>,
    );

    const viewer = await screen.findByTestId("kb-doc-viewer");
    // 左侧 Col 2 Wiki 文档卡片右键可直接引用到总控对话
    const kbItem = await screen.findByTestId("col2-docs-wiki-item");
    fireEvent.contextMenu(kbItem, { clientX: 140, clientY: 200 });
    const kbMenu = await screen.findByTestId("quote-context-menu");
    expect(within(kbMenu).queryByTestId("context-menu-action-annotate")).toBeNull();
    await user.click(within(kbMenu).getByTestId("context-menu-action-quote"));
    expect(mockStageQuoteToProjectChat).toHaveBeenCalledWith(
      "proj-ann-1",
      expect.objectContaining({
        sourceSession: "wiki_doc",
        scope: "card",
        targetKind: "wiki_doc",
        targetId: "docs/design/research-sample.md",
      }),
      expect.objectContaining({ navigateToChat: true }),
    );

    // Wiki 正文划词弹出轻量工具条 [引用] [批注]
    const wikiText = within(viewer).getByText(/当前未统计前期卡手率/);
    const wNode = wikiText.firstChild as Text;
    const wRange = document.createRange();
    wRange.setStart(wNode, 0);
    wRange.setEnd(wNode, 10);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(wRange);
    fireEvent.mouseUp(viewer);

    const wikiToolbar = await screen.findByTestId("report-selection-toolbar");
    await user.click(within(wikiToolbar).getByTestId("report-selection-quote-btn"));
    expect(mockStageQuoteToProjectChat).toHaveBeenCalledWith(
      "proj-ann-1",
      expect.objectContaining({
        sourceSession: "wiki_doc",
        scope: "selection",
        targetKind: "wiki_doc",
        targetId: "docs/design/research-sample.md",
        quoteText: "当前未统计前期卡手率",
      }),
      expect.objectContaining({ navigateToChat: true }),
    );

    // 正文自动呈现已批注的序号 1 与虚下划线，左侧批注栏默认未展开
    const kbPin = await screen.findByTestId("annotation-margin-pin-ann-kb-1");
    expect(kbPin).toHaveTextContent("1");
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();

    const toggleBtn = await screen.findByTestId("wiki-doc-annotations-toggle");
    expect(toggleBtn).toHaveAttribute("aria-label", "批注 (1)");
    await user.click(toggleBtn);

    const leftDrawer = await screen.findByTestId("wiki-annotations-sidebar");
    expect(leftDrawer).toHaveAttribute("data-placement", "left");
    const panel = within(leftDrawer).getByTestId("report-annotations-panel");
    expect(within(panel).queryByTestId("report-annotation-input")).toBeNull();
    expect(panel).toHaveTextContent("前 3 关出现卡手的概率需要仿真验证。");
    await user.click(within(panel).getByTestId("annotation-split-strategy-select"));
    await user.click(await screen.findByRole("option", { name: "合为 1 个任务" }));
    await user.click(within(panel).getByTestId("annotation-convert-submit-btn"));

    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(
        "proj-ann-1",
        expect.objectContaining({
          targetKind: "document",
          targetKey: "docs/design/research-sample.md",
          sourceTaskId: "tkt-wiki-src",
          splitStrategy: "single",
          annotationIds: ["ann-kb-1"],
        }),
      );
    });
  });

  it("6. InspectorTaskReportBody 在无 StudioProvider 时安全渲染紧凑批注条并支持快捷转总控任务", async () => {
    const user = userEvent.setup();
    const report = buildSampleReport();
    const job: WorkerJob = {
      id: report.taskId,
      projectId: report.projectId,
      dispatchMessageId: "msg-origin-1",
      orcaDispatchId: null,
      taskTitle: report.title,
      roleLabel: report.roleLabel,
      agentId: "opencode",
      modelId: "gemini-4",
      status: "done",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "调研打击感",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      resultSummary: report.executiveSummary,
      previewUrl: null,
      lastError: null,
      gateStatus: null,
      gateReport: null,
      createdAt: report.createdAt,
      startedAt: report.createdAt,
      updatedAt: report.updatedAt,
      finishedAt: report.finishedAt,
    };

    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [
        {
          id: "ann-insp-1",
          projectId: report.projectId,
          targetKind: "task_report",
          targetKey: report.taskId,
          targetTitle: report.title,
          sourceTaskId: report.taskId,
          kind: "issue",
          status: "open",
          anchor: {},
          commentMd: "抽屉里直接发现这里遗漏了音效同步分析。",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_060_000,
          updatedAt: 1_700_000_060_000,
          resolvedAt: null,
        },
      ],
      conversions: [],
    });
    const convertSpy = vi
      .spyOn(api, "convertReportAnnotations")
      .mockResolvedValue({
        conversion: {
          id: "conv-insp-1",
          projectId: report.projectId,
          targetKind: "task_report",
          targetKey: report.taskId,
          targetTitle: report.title,
          dispatchMessageId: "msg-insp-1",
          annotationIds: ["ann-insp-1"],
          splitStrategy: "auto",
          producerNote: "",
          compiledPromptMd: "【报告批注转任务】...",
          dispatchState: "dispatching",
          derivedTickets: [],
          createdAt: 1_700_000_090_000,
        },
        updatedAnnotations: [],
        dispatchMessageId: "msg-insp-1",
        receipt: {
          messageId: "msg-insp-1",
          routeTarget: "coordinator",
          lane: "L2_optimistic",
          reason: "由报告批注一键转任务直达项目总控",
        },
      });
    const onOpenCoordinatorChat = vi.fn();
    const onQuoteToChat = vi.fn();
    restoreRangeGeometry = mockRangeGeometry(makeDomRect(120, 180, 160, 18));

    render(
      <InspectorTaskReportBody
        projectId={report.projectId}
        taskId={report.taskId}
        job={job}
        structuredReport={report}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
        onOpenCoordinatorChat={onOpenCoordinatorChat}
        onQuoteToChat={onQuoteToChat}
      />,
    );

    // 支持右键检查栏报告卡片直接原地引用
    const summarySec = await screen.findByTestId("drawer-report-summary-section");
    fireEvent.contextMenu(summarySec, { clientX: 980, clientY: 220 });
    const drawerCtx = await screen.findByTestId("quote-context-menu");
    await user.click(within(drawerCtx).getByTestId("context-menu-action-quote"));
    expect(onQuoteToChat).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSession: "task_report",
        scope: "card",
        targetKind: "task_report",
        targetId: report.taskId,
      }),
    );

    // 支持在检查栏报告正文划词引用
    const summaryText = within(summarySec).getByText(
      /拆解了 3 款主流动作游戏的打击感曲线/,
    );
    const sNode = summaryText.firstChild as Text;
    const sRange = document.createRange();
    sRange.setStart(sNode, 5);
    sRange.setEnd(sNode, 18);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(sRange);
    fireEvent.mouseUp(summarySec);
    const drawerSelBar = await screen.findByTestId("report-selection-toolbar");
    await user.click(within(drawerSelBar).getByTestId("report-selection-quote-btn"));
    expect(onQuoteToChat).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSession: "task_report",
        scope: "selection",
        targetKind: "task_report",
        targetId: report.taskId,
      }),
    );

    const compactToggle = await screen.findByTestId(
      "inspector-annotations-toggle",
    );
    expect(compactToggle).toHaveTextContent("1");
    await user.click(compactToggle);

    const panel = await screen.findByTestId("report-annotations-panel");
    expect(within(panel).queryByTestId("report-annotation-input")).toBeNull();
    expect(panel).toHaveTextContent("抽屉里直接发现这里遗漏了音效同步分析。");
    await user.click(within(panel).getByTestId("annotation-convert-submit-btn"));

    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledTimes(1);
    });

    await user.click(
      within(panel).getByTestId("annotation-goto-coordinator-btn"),
    );
    expect(onOpenCoordinatorChat).toHaveBeenCalledTimes(1);
  });

  it("8. ProjectDispatcherChatView 点击携带 task_report 与 wiki_doc 引用的卡片分别跳回任务报告与 Wiki 文档", async () => {
    mockStudioState.projectViewMode = "chat";
    const user = userEvent.setup();
    const state: ProjectDispatchState = {
      thread: {
        projectId: "proj-ann-1",
        orcaEnvironment: "local",
        orcaRepoId: null,
        orcaRepoPath: "/mock/ws",
        orcaRunId: null,
        dispatcherAgent: "opencode",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "idle",
        activeGoal: "跟进报告和Wiki引用",
        latestDigest: "",
        lastError: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000,
      },
      messages: [
        {
          id: "msg-cross-quote-1",
          projectId: "proj-ann-1",
          role: "user",
          kind: "text",
          contentMd: "请对照这两份材料修改",
          payload: {
            quotes: [
              {
                id: "qt-rep-jump",
                sourceSession: "task_report",
                scope: "card",
                targetKind: "task_report",
                targetId: "tkt-research-1",
                sourceLabel: "任务报告",
                title: "动作打击感调研",
                quoteText: "采用 4 帧受击顿帧",
                intent: "default",
              },
              {
                id: "qt-wiki-jump",
                sourceSession: "wiki_doc",
                scope: "selection",
                targetKind: "wiki_doc",
                targetId: "docs/design/research-sample.md",
                sourceLabel: "Wiki 文档",
                title: "Roguelike 构筑调研",
                quoteText: "当前未统计前期卡手率",
                intent: "default",
              },
            ],
          },
          status: "sent",
          decisionChoice: null,
          createdAt: 1_700_000_100_000,
          resolvedAt: null,
        },
      ],
      jobs: [],
      skills: [],
    };

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue(state);
    vi.spyOn(api, "listDispatchMessages").mockResolvedValue({
      messages: state.messages,
      pagination: {
        totalCount: 1,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: null,
        newestCursor: null,
      },
    });

    render(<ProjectDispatcherChatView />);

    const repCard = await screen.findByTestId("message-quote-card-qt-rep-jump");
    await user.click(repCard);
    expect(mockOpenTaskReport).toHaveBeenCalledWith(
      "tkt-research-1",
      "proj-ann-1",
      { target: "right_dock" },
    );

    const wikiCard = await screen.findByTestId("message-quote-card-qt-wiki-jump");
    await user.click(wikiCard);
    expect(mockOpenKnowledgeDoc).toHaveBeenCalledWith(
      "docs/design/research-sample.md",
      "proj-ann-1",
      { target: "right_dock" },
    );
  });

  it("7. ProjectDispatcherChatView 对批注转任务消息渲染来源徽标条并支持跳回原报告", async () => {
    mockStudioState.projectViewMode = "chat";
    const user = userEvent.setup();
    const state: ProjectDispatchState = {
      thread: {
        projectId: "proj-ann-1",
        orcaEnvironment: "local",
        orcaRepoId: null,
        orcaRepoPath: "/mock/ws",
        orcaRunId: null,
        dispatcherAgent: "opencode",
        dispatcherModel: "",
        effectiveDispatcherAgent: "opencode",
        effectiveDispatcherModel: null,
        effectiveDispatcherModelLabel: "默认模型",
        status: "idle",
        activeGoal: "跟进报告批注修改",
        latestDigest: "",
        lastError: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000,
      },
      messages: [
        {
          id: "msg-conv-badge-1",
          projectId: "proj-ann-1",
          role: "user",
          kind: "text",
          contentMd:
            "【报告批注转任务】针对 任务报告《核心战斗调研》（任务 ID：tkt-research-1）\n1. [问题待改] 制作人批注：补充主机样本",
          payload: {
            reportReviewConversion: {
              conversionId: "conv-badge-1",
              targetKind: "task_report",
              targetKey: "tkt-research-1",
              targetTitle: "核心战斗调研",
              sourceTaskId: "tkt-research-1",
              splitStrategy: "multiple",
              annotationIds: ["ann-1"],
              annotationCount: 1,
            },
          },
          status: "sent",
          decisionChoice: null,
          createdAt: 1_700_000_100_000,
          resolvedAt: null,
        },
      ],
      jobs: [],
      skills: [],
    };

    vi.spyOn(api, "getProjectDispatch").mockResolvedValue(state);
    vi.spyOn(api, "listDispatchMessages").mockResolvedValue({
      messages: state.messages,
      pagination: {
        totalCount: 1,
        hasMoreOlder: false,
        hasMoreNewer: false,
        oldestCursor: null,
        newestCursor: null,
      },
    });

    render(<ProjectDispatcherChatView />);

    const sourceChip = await screen.findByTestId(
      "dispatch-msg-report-conversion-msg-conv-badge-1",
    );
    expect(sourceChip).toHaveTextContent("来自报告批注");
    expect(sourceChip).toHaveTextContent("核心战斗调研");
    await user.click(sourceChip);
    expect(mockOpenTaskReport).toHaveBeenCalledWith(
      "tkt-research-1",
      "proj-ann-1",
      { target: "right_dock" },
    );
  });

  it("deduplicateOverlappingAnnotationRects 按 active > open > converted > resolved > 输入顺序仅保留一层", () => {
    const baseRect = { left: 20, top: 40, width: 140, height: 18 };
    const nearRect = { left: 21, top: 41, width: 139, height: 17 };
    const otherRect = { left: 20, top: 72, width: 90, height: 18 };

    // 1. 同状态同位置：保留先序
    const sameStatus = deduplicateOverlappingAnnotationRects([
      {
        annotationId: "a1",
        status: "open",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "a2",
        status: "open",
        active: false,
        rects: [nearRect],
      },
      {
        annotationId: "a3",
        status: "open",
        active: false,
        rects: [otherRect],
      },
    ]);
    expect(sameStatus.get("a1")?.has(0)).toBeFalsy();
    expect(sameStatus.get("a2")?.has(0)).toBe(true);
    expect(sameStatus.get("a3")?.has(0)).toBeFalsy();

    // 2. active 优先级高于 open / converted / resolved
    const statusPriority = deduplicateOverlappingAnnotationRects([
      {
        annotationId: "r-resolved",
        status: "resolved",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "r-converted",
        status: "converted",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "r-open",
        status: "open",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "r-active",
        status: "resolved",
        active: true,
        rects: [baseRect],
      },
    ]);
    expect(statusPriority.get("r-active")?.has(0)).toBeFalsy();
    expect(statusPriority.get("r-open")?.has(0)).toBe(true);
    expect(statusPriority.get("r-converted")?.has(0)).toBe(true);
    expect(statusPriority.get("r-resolved")?.has(0)).toBe(true);

    // 3. 无 active 时 open > converted > resolved
    const openWins = deduplicateOverlappingAnnotationRects([
      {
        annotationId: "r-resolved",
        status: "resolved",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "r-converted",
        status: "converted",
        active: false,
        rects: [baseRect],
      },
      {
        annotationId: "r-open",
        status: "open",
        active: false,
        rects: [baseRect],
      },
    ]);
    expect(openWins.get("r-open")?.has(0)).toBeFalsy();
    expect(openWins.get("r-converted")?.has(0)).toBe(true);
    expect(openWins.get("r-resolved")?.has(0)).toBe(true);
  });

  it("ReportInlineAnnotationLayer 同段多批注仅渲染一层可见高亮并支持 hover 切换，且虚下划线留白 +2px", () => {
    const restoreRange = mockRangeGeometry(makeDomRect(100, 120, 160, 18));
    try {
      const makeAnn = (
        id: string,
        status: ReportAnnotation["status"],
        commentMd: string,
      ): ReportAnnotation => ({
        id,
        projectId: "proj-ann-1",
        targetKind: "task_report",
        targetKey: "tkt-research-1",
        targetTitle: "动作手感报告",
        sourceTaskId: "tkt-research-1",
        kind: "issue",
        status,
        anchor: {
          sectionKey: "executiveSummary",
          sectionLabel: "执行摘要",
          quoteText: "4 帧受击顿帧配合 140ms",
        },
        commentMd,
        authorName: "制作人",
        conversionId: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        resolvedAt: null,
      });

      const annotations = [
        makeAnn("ann-dup-1", "open", "第一条批注"),
        makeAnn("ann-dup-2", "open", "第二条批注"),
      ];

      function Harness({ hoveredId }: { hoveredId: string | null }) {
        const containerRef = useRef<HTMLDivElement | null>(null);
        return (
          <div ref={containerRef} className="relative">
            <section
              data-annotation-section-key="executiveSummary"
              data-annotation-section-label="执行摘要"
            >
              <p>本次验证了 4 帧受击顿帧配合 140ms 完美格挡判定。</p>
            </section>
            <ReportInlineAnnotationLayer
              containerRef={containerRef}
              active
              hoveredAnnotationId={hoveredId}
              controller={{
                annotations,
                conversions: [],
                loading: false,
                error: null,
                clearError: vi.fn(),
                reload: vi.fn().mockResolvedValue(undefined),
                createAnnotation: vi.fn().mockResolvedValue(null),
                updateAnnotation: vi.fn().mockResolvedValue(null),
                deleteAnnotation: vi.fn().mockResolvedValue(false),
                convertAnnotations: vi.fn().mockResolvedValue(null),
              }}
            />
          </div>
        );
      }

      const { rerender } = render(<Harness hoveredId={null} />);

      const u1 = screen.getByTestId("annotation-quote-underline-ann-dup-1");
      const u2 = screen.getByTestId("annotation-quote-underline-ann-dup-2");
      const clusterBtn = screen.getByTestId("annotation-margin-pin-ann-dup-1");
      expect(clusterBtn).toHaveAttribute("data-annotation-cluster", "true");
      expect(clusterBtn).toHaveAttribute("data-cluster-count", "2");
      expect(clusterBtn).toHaveAttribute("data-annotation-ids", "ann-dup-1,ann-dup-2");
      expect(clusterBtn).toHaveTextContent("2");
      expect(u1.getAttribute("data-overlap-suppressed")).toBe("false");
      expect(u2.getAttribute("data-overlap-suppressed")).toBe("true");
      expect(u1.style.height).toBe(`${18 + ANNOTATION_UNDERLINE_BOTTOM_OFFSET_PX}px`);

      rerender(<Harness hoveredId="ann-dup-2" />);
      expect(u1.getAttribute("data-overlap-suppressed")).toBe("true");
      expect(u2.getAttribute("data-active")).toBe("true");
      expect(u2.getAttribute("data-overlap-suppressed")).toBe("false");
    } finally {
      restoreRange();
    }
  });

  it("ReportInlineAnnotationLayer 在容器触发 animationend 后会重新计算批注矩形坐标", async () => {
    let currentRect = makeDomRect(100, 120, 160, 18);
    const originalGetBoundingClientRect = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect",
    );
    const originalGetClientRects = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getClientRects",
    );
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      writable: true,
      value: () => currentRect,
    });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      writable: true,
      value: () => [currentRect] as unknown as DOMRectList,
    });

    try {
      const annotations: ReportAnnotation[] = [
        {
          id: "ann-anim-1",
          projectId: "proj-ann-1",
          targetKind: "task_report",
          targetKey: "tkt-research-1",
          targetTitle: "动作手感报告",
          sourceTaskId: "tkt-research-1",
          kind: "issue",
          status: "open",
          anchor: {
            sectionKey: "executiveSummary",
            sectionLabel: "执行摘要",
            quoteText: "4 帧受击顿帧配合 140ms",
          },
          commentMd: "验证动画结束重算",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
          resolvedAt: null,
        },
      ];

      function Harness() {
        const containerRef = useRef<HTMLDivElement | null>(null);
        return (
          <div
            ref={containerRef}
            data-testid="anim-report-container"
            className="relative"
          >
            <section
              data-annotation-section-key="executiveSummary"
              data-annotation-section-label="执行摘要"
            >
              <p>本次验证了 4 帧受击顿帧配合 140ms 完美格挡判定。</p>
            </section>
            <ReportInlineAnnotationLayer
              containerRef={containerRef}
              active
              controller={{
                annotations,
                conversions: [],
                loading: false,
                error: null,
                clearError: vi.fn(),
                reload: vi.fn().mockResolvedValue(undefined),
                createAnnotation: vi.fn().mockResolvedValue(null),
                updateAnnotation: vi.fn().mockResolvedValue(null),
                deleteAnnotation: vi.fn().mockResolvedValue(false),
                convertAnnotations: vi.fn().mockResolvedValue(null),
              }}
            />
          </div>
        );
      }

      render(<Harness />);
      const underline = screen.getByTestId("annotation-quote-underline-ann-anim-1");
      expect(underline.style.top).toBe("120px");

      currentRect = makeDomRect(100, 148, 160, 18);
      fireEvent(
        screen.getByTestId("anim-report-container"),
        new Event("animationend", { bubbles: true }),
      );

      await waitFor(() => {
        expect(
          screen.getByTestId("annotation-quote-underline-ann-anim-1").style.top,
        ).toBe("148px");
      });
    } finally {
      if (originalGetBoundingClientRect) {
        Object.defineProperty(
          Range.prototype,
          "getBoundingClientRect",
          originalGetBoundingClientRect,
        );
      }
      if (originalGetClientRects) {
        Object.defineProperty(
          Range.prototype,
          "getClientRects",
          originalGetClientRects,
        );
      }
    }
  });

  it("opens inline annotation popover directly on pin click with quick-reply, 转总控, and 全部批注", async () => {
    const originalGetBoundingClientRect = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect",
    );
    const originalGetClientRects = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getClientRects",
    );
    try {
      const rect = makeDomRect(80, 120, 140, 18);
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value: () => rect,
      });
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: () => [rect],
      });

      const user = userEvent.setup();
      const onOpenAnnotationsDrawer = vi.fn();
      const onRequestConvertInDrawer = vi.fn();
      const updateAnnotation = vi.fn().mockResolvedValue(null);
      const annotations: ReportAnnotation[] = [
        {
          id: "ann-pop-1",
          projectId: "proj-ann-1",
          targetKind: "task_report",
          targetKey: "tkt-pop-1",
          targetTitle: "报告标题",
          sourceTaskId: "tkt-pop-1",
          kind: "suggestion",
          status: "open",
          anchor: {
            sectionKey: "executiveSummary",
            sectionLabel: "执行摘要",
            quoteText: "4 帧受击顿帧",
          },
          commentMd: "请确认移动端表现一致",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
          resolvedAt: null,
        },
      ];

      function PopoverHarness() {
        const containerRef = useRef<HTMLDivElement | null>(null);
        return (
          <div ref={containerRef} className="relative">
            <section
              data-annotation-section-key="executiveSummary"
              data-annotation-section-label="执行摘要"
            >
              <p>本次验证了 4 帧受击顿帧配合格挡判定。</p>
            </section>
            <ReportInlineAnnotationLayer
              containerRef={containerRef}
              active
              convertActionLabel="转总控"
              onOpenAnnotationsDrawer={onOpenAnnotationsDrawer}
              onRequestConvertInDrawer={onRequestConvertInDrawer}
              controller={{
                annotations,
                conversions: [],
                loading: false,
                error: null,
                clearError: vi.fn(),
                reload: vi.fn().mockResolvedValue(undefined),
                createAnnotation: vi.fn().mockResolvedValue(null),
                updateAnnotation,
                deleteAnnotation: vi.fn().mockResolvedValue(false),
                convertAnnotations: vi.fn().mockResolvedValue(null),
              }}
            />
          </div>
        );
      }

      render(<PopoverHarness />);
      await user.click(await screen.findByTestId("annotation-margin-pin-ann-pop-1"));
      const popover = await screen.findByTestId("inline-annotation-popover");
      expect(popover).toHaveTextContent("请确认移动端表现一致");
      expect(within(popover).getByText("转总控")).toBeInTheDocument();

      const quickReply = within(popover).getByTestId("inline-popover-quick-reply-input");
      await user.type(quickReply, "已同步安卓实测");
      await user.click(within(popover).getByRole("button", { name: "回复" }));
      expect(updateAnnotation).toHaveBeenCalledWith(
        "ann-pop-1",
        expect.objectContaining({
          commentMd: expect.stringContaining("已同步安卓实测"),
        }),
      );

      await user.click(within(popover).getByRole("button", { name: "全部批注" }));
      expect(onOpenAnnotationsDrawer).toHaveBeenCalledWith("ann-pop-1");
    } finally {
      if (originalGetBoundingClientRect) {
        Object.defineProperty(
          Range.prototype,
          "getBoundingClientRect",
          originalGetBoundingClientRect,
        );
      }
      if (originalGetClientRects) {
        Object.defineProperty(
          Range.prototype,
          "getClientRects",
          originalGetClientRects,
        );
      }
    }
  });

  it("recovers fuzzy quote underlines when demo quoteText omits an inline word (no orphan pin)", async () => {
    const originalGetBoundingClientRect = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getBoundingClientRect",
    );
    const originalGetClientRects = Object.getOwnPropertyDescriptor(
      Range.prototype,
      "getClientRects",
    );
    const mockRect = {
      left: 24,
      top: 140,
      width: 240,
      height: 18,
      right: 264,
      bottom: 158,
      x: 24,
      y: 140,
      toJSON: () => ({}),
    } as DOMRect;
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => mockRect,
    });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [mockRect],
    });
    try {
      const annotations: ReportAnnotation[] = [
        {
          id: "ann-fuzzy-1",
          projectId: "p1",
          targetKind: "task_report",
          targetKey: "t-fuzzy",
          targetTitle: "Fuzzy Report",
          sourceTaskId: "t-fuzzy",
          kind: "issue",
          status: "open",
          anchor: {
            sectionKey: "outcome",
            sectionLabel: "确定性门禁与验收证据",
            quoteText: "二阶段冷却 4.5s 是否缩短至 3.2s",
          },
          commentMd: "建议缩短到 3.2s",
          authorName: "林策",
          conversionId: null,
          resolvedAt: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ];
      function FuzzyHarness() {
        const containerRef = useRef<HTMLDivElement | null>(null);
        return (
          <div ref={containerRef} className="relative">
            <section
              data-annotation-section-key="outcome"
              data-annotation-section-label="确定性门禁与验收证据"
            >
              <h2>确定性门禁与验收证据</h2>
              <p>需确认 Boss 二阶段技能冷却 4.5s 是否缩短至 3.2s</p>
            </section>
            <ReportInlineAnnotationLayer
              containerRef={containerRef}
              active
              controller={{
                annotations,
                conversions: [],
                loading: false,
                error: null,
                clearError: vi.fn(),
                reload: vi.fn().mockResolvedValue(undefined),
                createAnnotation: vi.fn().mockResolvedValue(null),
                updateAnnotation: vi.fn().mockResolvedValue(null),
                deleteAnnotation: vi.fn().mockResolvedValue(false),
                convertAnnotations: vi.fn().mockResolvedValue(null),
              }}
            />
          </div>
        );
      }

      render(<FuzzyHarness />);
      expect(await screen.findByTestId("annotation-margin-pin-ann-fuzzy-1")).toBeInTheDocument();
      expect(screen.getByTestId("annotation-quote-underline-ann-fuzzy-1")).toBeInTheDocument();
    } finally {
      if (originalGetBoundingClientRect) {
        Object.defineProperty(
          Range.prototype,
          "getBoundingClientRect",
          originalGetBoundingClientRect,
        );
      }
      if (originalGetClientRects) {
        Object.defineProperty(
          Range.prototype,
          "getClientRects",
          originalGetClientRects,
        );
      }
    }
  });
});
