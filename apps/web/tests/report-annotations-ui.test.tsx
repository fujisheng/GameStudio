import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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

describe("报告批注与总控一键转任务前端工作流（TDD）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultStudioMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("1. extractSelectionAnchorFromContainer 能提取划词引用与最近区块/Markdown 标题锚点", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <section data-annotation-section-key="decisions" data-annotation-section-label="1. 采用的关键决策">
        <h3>1. 采用的关键决策</h3>
        <p>第一阶段仅抽样 3 款动作游戏做帧率对比，后续可补充主机端作品。</p>
      </section>
    `;
    document.body.appendChild(container);
    const p = container.querySelector("p")!;
    const textNode = p.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 4);
    range.setEnd(textNode, 15); // "仅抽样 3 款动作游戏"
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

    sel.removeAllRanges();
    container.remove();
  });

  it("2. ProjectTaskReportsView 支持区块快捷批注、新建多条批注、选策略交由总控转任务并追踪派生多工单", async () => {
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
          createdAt: 1_700_000_200_000 + storedAnnotations.length,
          updatedAt: 1_700_000_200_000 + storedAnnotations.length,
          resolvedAt: null,
        };
        storedAnnotations.push(created);
        return { annotation: created };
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
          annotationIds: input.annotationIds ?? storedAnnotations.map((a) => a.id),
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
            {
              id: "tkt-follow-2",
              title: "落地 30fps 移动端降帧验证",
              roleLabel: "QA Engineer",
              status: "queued",
              linkKind: "created",
              providerId: "codex",
              modelId: "gpt-5",
              createdAt: 1_700_000_300_100,
              updatedAt: 1_700_000_300_100,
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

    render(
      <ProjectTaskReportsView
        projectId={report.projectId}
        projectName="批注演示项目"
      />,
    );

    // 选定报告进入详情
    const taskItem = await screen.findByTestId("task-report-item");
    await user.click(taskItem);
    await screen.findByTestId("task-report-detail-view");

    // 点击调研评估报告的「评估裁决与关键决策」区块快捷批注按钮
    await user.click(
      screen.getByTestId("section-annotate-trigger-decisions"),
    );

    const panel = await screen.findByTestId("report-annotations-panel");
    expect(panel).toHaveTextContent("评估裁决与关键决策");

    // 添加第 1 条批注
    const inputBox = within(panel).getByTestId("report-annotation-input");
    await user.type(inputBox, "样本只包含手游，需要补充主机端代表作品拆解。");
    await user.click(within(panel).getByTestId("report-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(1);
    });
    expect(panel).toHaveTextContent("样本只包含手游，需要补充主机端代表作品拆解。");

    // 添加第 2 条全篇延伸批注
    await user.click(within(panel).getByTestId("annotation-kind-followup"));
    await user.type(
      within(panel).getByTestId("report-annotation-input"),
      "另外验证移动端 30fps 场景下的受击顿帧表现。",
    );
    await user.click(within(panel).getByTestId("report-annotation-submit-btn"));

    await waitFor(() => {
      expect(api.createReportAnnotation).toHaveBeenCalledTimes(2);
    });

    // 选择拆分多个任务 + 输入补充说明 + 转总控任务
    await user.click(within(panel).getByTestId("annotation-split-multiple"));
    await user.type(
      within(panel).getByTestId("annotation-convert-note-input"),
      "请分别派发给调研和 QA 两个工单并行推进。",
    );
    await user.click(within(panel).getByTestId("annotation-convert-submit-btn"));

    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(
        report.projectId,
        expect.objectContaining({
          targetKind: "task_report",
          targetKey: report.taskId,
          splitStrategy: "multiple",
          producerNote: "请分别派发给调研和 QA 两个工单并行推进。",
          annotationIds: ["ann-1", "ann-2"],
        }),
      );
    });

    // 验证转化追踪条呈现派生出的 2 个工单及「前往总控对话」按钮
    expect(panel).toHaveTextContent("补充主机端动作样本拆解");
    expect(panel).toHaveTextContent("落地 30fps 移动端降帧验证");
    const gotoChatBtn = within(panel).getByTestId("annotation-goto-coordinator-btn");
    await user.click(gotoChatBtn);
    expect(mockOpenProjectView).toHaveBeenCalledWith(report.projectId, "chat", {
      navigationMode: "drill",
    });
  });

  it("3. ProjectTaskReportsView 归档过程产物支持直接批注并交由总控转任务", async () => {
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
      content: "# 历史商业化变现调研报告\n\n## 保底曲线\n目前只测算了单卡池方案。",
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({ counts: [] });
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
      <ProjectTaskReportsView projectId="proj-ann-1" projectName="批注演示项目" />,
    );

    const legacySec = await screen.findByTestId("task-reports-legacy-artifacts");
    await user.click(within(legacySec).getByText("历史商业化变现调研报告"));
    await screen.findByTestId("legacy-process-artifact-view");

    await user.click(screen.getByTestId("legacy-artifact-annotations-toggle"));
    const panel = await screen.findByTestId("report-annotations-panel");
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

  it("4. ProjectKnowledgeBaseView 支持对 Wiki 调研报告开启批注并一键转总控任务", async () => {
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
          anchor: { sectionLabel: "词条池", quoteText: "当前未统计前期卡手率" },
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

    render(
      <ProjectKnowledgeBaseView
        projectId="proj-ann-1"
        projectName="批注演示项目"
      />,
    );

    await screen.findByTestId("kb-doc-viewer");
    const toggleBtn = await screen.findByTestId("wiki-doc-annotations-toggle");
    expect(toggleBtn).toHaveTextContent("1");
    await user.click(toggleBtn);

    const panel = await screen.findByTestId("report-annotations-panel");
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

  it("5. InspectorTaskReportBody 在无 StudioProvider 时安全渲染紧凑批注条并支持快捷转总控任务", async () => {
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

    await user.click(within(panel).getByTestId("annotation-goto-coordinator-btn"));
    expect(onOpenCoordinatorChat).toHaveBeenCalledTimes(1);
  });

  it("6. ProjectDispatcherChatView 对批注转任务消息渲染来源徽标条并支持跳回原报告", async () => {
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
          contentMd: "【报告批注转任务】针对 任务报告《核心战斗调研》（任务 ID：tkt-research-1）\n1. [问题待改] 制作人批注：补充主机样本",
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
