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
  useStudio: () => mockStudioState,
}));

import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { extractSelectionAnchorFromContainer } from "../src/lib/report-annotations-ui";
import {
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
    setupDefaultStudioMock();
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

  it("3. ProjectTaskReportsView 支持划词内联 Codex 引用批注、虚下划线与序号图标、纯注释不展开左侧栏、按需划出左侧批注栏转任务", async () => {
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

    // 为 jsdom 提供非零文本矩形测量
    restoreRangeGeometry = mockRangeGeometry(makeDomRect(120, 200, 180, 18));

    render(
      <ProjectTaskReportsView
        projectId={report.projectId}
        projectName="批注演示项目"
      />,
    );

    const taskItem = await screen.findByTestId("task-report-item");
    await user.click(taskItem);
    const detailArticle = await screen.findByTestId("task-report-detail-view");

    // 确认无右侧独立批注窗口，且初始不展开左侧批注栏
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();
    expect(screen.queryByTestId("task-report-annotations-sidebar")).toBeNull();

    // 在执行摘要中模拟划词选中内容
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

    // 选中后立即内联出现 Codex 引用批注框（不弹出左侧/右侧批注栏）
    const composer = await screen.findByTestId("inline-annotation-composer");
    expect(composer).toHaveTextContent("解了 3 款主流动作游戏的");
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();

    // 输入第 1 条纯注释并保存
    await user.click(within(composer).getByTestId("inline-annotation-kind-question"));
    await user.type(
      within(composer).getByTestId("inline-annotation-input"),
      "这里仅作备忘记录，暂时不需要派发任务。",
    );
    await user.click(within(composer).getByTestId("inline-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(1);
    });

    // 保存纯注释后左侧批注栏依然不展开！正文出现引用态虚下划线 + 右侧序号 1 图标
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();
    const pin1 = await screen.findByTestId("annotation-margin-pin-ann-1");
    expect(pin1).toHaveTextContent("1");
    expect(
      screen.getByTestId("annotation-quote-underline-ann-1"),
    ).toBeInTheDocument();

    // 再通过区块「批注此段」内联添加第 2 条准备转任务的批注
    await user.click(screen.getByTestId("section-annotate-trigger-decisions"));
    const composer2 = await screen.findByTestId("inline-annotation-composer");
    expect(composer2).toHaveTextContent("评估裁决与关键决策");
    await user.type(
      within(composer2).getByTestId("inline-annotation-input"),
      "请补充主机端代表作品拆解并验证 30fps。",
    );
    await user.click(within(composer2).getByTestId("inline-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();
    const pin2 = await screen.findByTestId("annotation-margin-pin-ann-2");
    expect(pin2).toHaveTextContent("2");

    // 点击序号图标 1：就地弹出内联批注查看/编辑浮卡，可直接修改并保存
    await user.click(pin1);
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

    // 最终需要转任务时，点击顶部「批注转任务 (2)」按钮，从左侧划出批注栏
    const topToggle = screen.getByTestId("task-report-annotations-toggle");
    expect(topToggle).toHaveTextContent("批注转任务 (2)");
    await user.click(topToggle);

    const leftDrawer = await screen.findByTestId(
      "task-report-annotations-sidebar",
    );
    expect(leftDrawer).toHaveAttribute("data-placement", "left");
    const panel = within(leftDrawer).getByTestId("report-annotations-panel");

    // 取消勾选第 1 条纯注释，只保留第 2 条转任务
    const checkbox1 = within(panel).getByLabelText("勾选批注 ann-1");
    await user.click(checkbox1);

    await user.click(within(panel).getByTestId("annotation-split-multiple"));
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
    expect(mockOpenProjectView).toHaveBeenCalledWith(report.projectId, "chat", {
      navigationMode: "drill",
    });
  });

  it("4. ProjectTaskReportsView 归档过程产物支持左侧按需划出批注栏并完成整篇批注", async () => {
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
        "# 历史商业化变现调研报告\n\n## 保底曲线\n目前只测算了单卡池方案。",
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
          anchor: {},
          commentMd: "补充混池保底测算。",
          authorName: "制作人",
          conversionId: null,
          createdAt: 1_700_000_100_000,
          updatedAt: 1_700_000_100_000,
          resolvedAt: null,
        },
      });

    render(
      <ProjectTaskReportsView
        projectId="proj-ann-1"
        projectName="批注演示项目"
      />,
    );

    const legacySec = await screen.findByTestId("task-reports-legacy-artifacts");
    await user.click(within(legacySec).getByText("历史商业化变现调研报告"));
    await screen.findByTestId("legacy-process-artifact-view");

    await user.click(screen.getByTestId("legacy-artifact-annotations-toggle"));
    const leftDrawer = await screen.findByTestId(
      "task-report-annotations-sidebar",
    );
    expect(leftDrawer).toHaveAttribute("data-placement", "left");
    const panel = within(leftDrawer).getByTestId("report-annotations-panel");
    await user.type(
      within(panel).getByTestId("report-annotation-input"),
      "补充混池保底测算。",
    );
    await user.click(within(panel).getByTestId("report-annotation-submit-btn"));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        "proj-ann-1",
        expect.objectContaining({
          targetKind: "document",
          targetKey: "docs/reports/legacy-research.md",
          commentMd: "补充混池保底测算。",
        }),
      );
    });
  });

  it("5. ProjectKnowledgeBaseView 支持正文序号图标、顶部按需划出左侧批注栏与转任务闭环", async () => {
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

    render(
      <ProjectKnowledgeBaseView
        projectId="proj-ann-1"
        projectName="批注演示项目"
      />,
    );

    await screen.findByTestId("kb-doc-viewer");
    // 正文自动呈现已批注的序号 1 与虚下划线，左侧批注栏默认未展开
    const kbPin = await screen.findByTestId("annotation-margin-pin-ann-kb-1");
    expect(kbPin).toHaveTextContent("1");
    expect(screen.queryByTestId("report-annotations-panel")).toBeNull();

    const toggleBtn = await screen.findByTestId("wiki-doc-annotations-toggle");
    expect(toggleBtn).toHaveTextContent("批注转任务 (1)");
    await user.click(toggleBtn);

    const leftDrawer = await screen.findByTestId("wiki-annotations-sidebar");
    expect(leftDrawer).toHaveAttribute("data-placement", "left");
    const panel = within(leftDrawer).getByTestId("report-annotations-panel");
    expect(panel).toHaveTextContent("前 3 关出现卡手的概率需要仿真验证。");
    await user.click(within(panel).getByTestId("annotation-split-single"));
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

    render(
      <InspectorTaskReportBody
        projectId={report.projectId}
        taskId={report.taskId}
        job={job}
        structuredReport={report}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
        onOpenCoordinatorChat={onOpenCoordinatorChat}
      />,
    );

    const compactToggle = await screen.findByTestId(
      "inspector-annotations-toggle",
    );
    expect(compactToggle).toHaveTextContent("1");
    await user.click(compactToggle);

    const panel = await screen.findByTestId("report-annotations-panel");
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
    );
  });
});
