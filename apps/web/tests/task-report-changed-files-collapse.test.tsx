import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskReportDiffFileSummary } from "@gamestudio/protocol";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { TaskReportChangedFilesList } from "../src/components/TaskReportChangedFilesList";
import {
  api,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const mockSetSelectedTaskReportId = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenReportFileDiff = vi.fn();

vi.mock("../src/lib/store", () => ({
  useStudio: () => ({
    selectedTaskReportId: null,
    setSelectedTaskReportId: mockSetSelectedTaskReportId,
    reportsMobilePane: "list",
    setReportsMobilePane: vi.fn(),
    reportsNavNonce: 0,
    enterMobileSubPane: vi.fn(),
    exitMobileSubPane: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openExecutionDrawer: mockOpenExecutionDrawer,
    openReportFileDiff: mockOpenReportFileDiff,
    executionDrawerOpen: false,
    selectedExecutionJobId: null,
    selectedExecutionDiffFilePath: null,
    openWorkerLiveSession: vi.fn(),
    openProjectView: vi.fn(),
    dispatchVersionByProject: {},
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
  }),
}));

function makeDiffFiles(count: number, prefix = "src/module"): TaskReportDiffFileSummary[] {
  return Array.from({ length: count }, (_, idx) => ({
    path: `${prefix}/file-${idx + 1}.ts`,
    oldPath: null,
    status: idx === 0 ? "added" : "modified",
    additions: idx + 1,
    deletions: idx % 3,
    isBinary: false,
    isImage: false,
    similarity: null,
    inReport: true,
    inGit: true,
  }));
}

function makeTaskReport(
  taskId: string,
  title: string,
  changedFiles: string[],
  options?: { implOnly?: boolean },
): TaskReportRecord {
  const now = 1_765_600_000_000;
  return {
    taskId,
    projectId: "proj-collapse",
    title,
    roleLabel: "前端工程师",
    status: "done",
    source: "structured",
    agentId: "antigravity",
    modelId: "gemini-4-neon",
    modelTier: "t3",
    attemptNo: 1,
    branchName: `gs/ticket/${taskId}`,
    mergeCommitSha: "deadbeef1234",
    durationMs: 18_000,
    executiveSummary: `${title} 总结`,
    decisions: options?.implOnly
      ? []
      : [
          {
            title: "默认折叠改动文件列表",
            decision: "所有任务报告的改动文件默认处于折叠状态",
            rationale: "避免文件数量过多撑高版面影响阅读",
            alternatives: ["始终全量平铺"],
            owner: "producer",
          },
        ],
    technicalChoices: [],
    architecture: {
      overview: "",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: `${title} 实施说明`,
      steps: ["步骤一：收敛列表默认折叠", "步骤二：保留展开与 Diff 入口"],
      changedFiles,
    },
    outcome: {
      achieved: "阅读流畅且支持按需查看文件 Diff",
      metrics: ["默认 0 展开干扰"],
      verification: "Vitest 通过",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 3, total: 5, missingSections: [] },
    reportMdPath: `.gamestudio/task-reports/${taskId}.md`,
    markdownContent: `# ${title}`,
    createdAt: now,
    updatedAt: now + 10_000,
    finishedAt: now + 10_000,
  };
}

describe("TaskReportChangedFilesList default-collapsed behavior", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. renders collapsed by default with summary count/totals, toggles panel on click, and invokes onSelectFile", async () => {
    const user = userEvent.setup();
    const files = makeDiffFiles(3);
    const onSelectFile = vi.fn();

    render(
      <TaskReportChangedFilesList
        files={files}
        totals={{ files: 3, additions: 12, deletions: 4 }}
        unavailableReason="未找到基线提交"
        onSelectFile={onSelectFile}
      />,
    );

    const toggle = screen.getByTestId("report-changed-files-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("data-open", "false");
    expect(toggle).toHaveTextContent("关键改动文件 (3)");
    expect(toggle).toHaveTextContent("+12");
    expect(toggle).toHaveTextContent("-4");
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);
    expect(screen.queryByTestId("report-changed-files-panel")).toBeNull();
    expect(screen.queryByText(/未找到基线提交/)).toBeNull();

    // Expand on click
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("data-open", "true");
    const panel = screen.getByTestId("report-changed-files-panel");
    expect(panel).toHaveTextContent("未找到基线提交");
    const items = within(panel).getAllByTestId("report-changed-file-item");
    expect(items).toHaveLength(3);

    await user.click(items[1]!);
    expect(onSelectFile).toHaveBeenCalledTimes(1);
    expect(onSelectFile).toHaveBeenCalledWith(files[1]);

    // Collapse again on second click
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("data-open", "false");
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);
    expect(screen.queryByTestId("report-changed-files-panel")).toBeNull();
  });

  it("2. resets expanded state when resetKey changes and respects defaultExpanded", async () => {
    const user = userEvent.setup();
    const files = makeDiffFiles(2);
    const onSelectFile = vi.fn();

    const { rerender } = render(
      <TaskReportChangedFilesList
        files={files}
        resetKey="task-a"
        onSelectFile={onSelectFile}
      />,
    );

    const toggle = screen.getByTestId("report-changed-files-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByTestId("report-changed-file-item")).toHaveLength(2);

    // Switching resetKey resets back to collapsed
    rerender(
      <TaskReportChangedFilesList
        files={files}
        resetKey="task-b"
        onSelectFile={onSelectFile}
      />,
    );
    expect(screen.getByTestId("report-changed-files-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);

    // Explicit defaultExpanded renders open immediately
    rerender(
      <TaskReportChangedFilesList
        files={files}
        resetKey="task-c"
        defaultExpanded
        onSelectFile={onSelectFile}
      />,
    );
    expect(screen.getByTestId("report-changed-files-toggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getAllByTestId("report-changed-file-item")).toHaveLength(2);
  });

  it("3. defaults changed-files list to collapsed in ProjectTaskReportsView even with 12 files and resets when switching reports", async () => {
    const user = userEvent.setup();
    const report1Files = makeDiffFiles(12, "apps/web/src/r1").map((f) => f.path);
    const report2Files = makeDiffFiles(4, "apps/web/src/r2").map((f) => f.path);
    const report1 = makeTaskReport("tkt-r1", "大规模重构报告一", report1Files);
    const report2 = makeTaskReport("tkt-r2", "补充优化报告二", report2Files);

    const mockReports: ProjectTaskReportsResponse = {
      summary: {
        totalTasks: 2,
        completedTasks: 2,
        runningTasks: 0,
        attentionTasks: 0,
        structuredReportsCount: 2,
        synthesizedReportsCount: 0,
        coveragePercent: 100,
        totalDecisionsCount: 2,
        totalTechChoicesCount: 0,
        totalProcessArtifactsCount: 0,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [report1, report2],
      unlinkedProcessArtifacts: [],
    };

    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(mockReports);
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({ counts: [] });
    vi.spyOn(api, "getTaskReportDiffFiles").mockImplementation(async (_pid, tid) => ({
      taskId: tid,
      projectId: "proj-collapse",
      sourceKind: "merge_commit",
      baseRef: "main",
      headRef: "HEAD",
      branchName: `gs/ticket/${tid}`,
      mergeCommitSha: "deadbeef1234",
      unavailableReason: null,
      totals: { files: tid === "tkt-r1" ? 12 : 4, additions: 30, deletions: 10 },
      files:
        tid === "tkt-r1"
          ? makeDiffFiles(12, "apps/web/src/r1")
          : makeDiffFiles(4, "apps/web/src/r2"),
    }));

    render(
      <ProjectTaskReportsView projectId="proj-collapse" projectName="CollapseDemo" />,
    );

    const listScroll = await screen.findByTestId("task-reports-list-scroll");
    await user.click(within(listScroll).getByText("大规模重构报告一"));

    const detail1 = await screen.findByTestId("task-report-detail-view");
    const toggle1 = await within(detail1).findByTestId("report-changed-files-toggle");
    expect(toggle1).toHaveAttribute("aria-expanded", "false");
    expect(toggle1).toHaveTextContent("关键改动文件 (12)");
    expect(within(detail1).queryAllByTestId("report-changed-file-item")).toHaveLength(0);

    // Expand all 12 files
    await user.click(toggle1);
    expect(toggle1).toHaveAttribute("aria-expanded", "true");
    expect(within(detail1).getAllByTestId("report-changed-file-item")).toHaveLength(12);

    // Switch to report 2 -> collapsed again by default
    await user.click(within(listScroll).getByText("补充优化报告二"));
    const detail2 = await screen.findByTestId("task-report-detail-view");
    const toggle2 = await within(detail2).findByTestId("report-changed-files-toggle");
    expect(toggle2).toHaveAttribute("aria-expanded", "false");
    expect(toggle2).toHaveTextContent("关键改动文件 (4)");
    expect(within(detail2).queryAllByTestId("report-changed-file-item")).toHaveLength(0);
  });

  it("4. defaults both 2B section and implementation-dimension changedFiles to collapsed in InspectorTaskReportBody, resets on taskId switch, and preserves 1-click drawer collapse invariant", async () => {
    const user = userEvent.setup();
    const filesTaskA = makeDiffFiles(5, "src/task-a");
    const filesTaskB = makeDiffFiles(3, "src/task-b");
    const reportA = makeTaskReport(
      "tkt-a",
      "检查栏任务 A",
      filesTaskA.map((f) => f.path),
      { implOnly: true },
    );
    const reportB = makeTaskReport(
      "tkt-b",
      "检查栏任务 B",
      filesTaskB.map((f) => f.path),
      { implOnly: true },
    );
    const onOpenFileDiff = vi.fn();

    const { container, rerender } = render(
      <InspectorTaskReportBody
        projectId={null}
        taskId="tkt-a"
        job={null}
        structuredReport={reportA}
        loadingStructuredReport={false}
        diffFiles={filesTaskA}
        diffTotals={{ files: 5, additions: 15, deletions: 5 }}
        onOpenFileDiff={onOpenFileDiff}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    // 2B section collapsed by default
    const section2B = screen.getByTestId("drawer-report-changed-files-section");
    const mainToggle = within(section2B).getByTestId("report-changed-files-toggle");
    expect(mainToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(section2B).queryAllByTestId("report-changed-file-item")).toHaveLength(0);

    // Implementation dimension auto-opens as first populated dimension, yet its changedFiles remain collapsed
    const dims = screen.getByTestId("drawer-structured-report-dimensions");
    expect(dims).toHaveTextContent("检查栏任务 A 实施说明");
    const implToggle = within(dims).getByTestId("inspector-impl-changed-files-toggle");
    expect(implToggle).toHaveAttribute("aria-expanded", "false");
    expect(implToggle).toHaveTextContent("5");
    expect(within(dims).queryByTestId("inspector-impl-changed-files-panel")).toBeNull();

    // Preserves drawer single-click collapse invariant: no button named 关闭 or 收起
    expect(within(container).queryByRole("button", { name: /关闭|收起/ })).toBeNull();

    // Expand both and click a file inside implementation dimension
    await user.click(mainToggle);
    expect(within(section2B).getAllByTestId("report-changed-file-item")).toHaveLength(5);

    await user.click(implToggle);
    expect(implToggle).toHaveAttribute("aria-expanded", "true");
    const implPanel = within(dims).getByTestId("inspector-impl-changed-files-panel");
    const implFileButtons = within(implPanel).getAllByRole("button");
    expect(implFileButtons).toHaveLength(5);
    await user.click(implFileButtons[0]!);
    expect(onOpenFileDiff).toHaveBeenCalledTimes(1);

    // Switch taskId -> both collapse toggles reset to false
    rerender(
      <InspectorTaskReportBody
        projectId={null}
        taskId="tkt-b"
        job={null}
        structuredReport={reportB}
        loadingStructuredReport={false}
        diffFiles={filesTaskB}
        diffTotals={{ files: 3, additions: 6, deletions: 2 }}
        onOpenFileDiff={onOpenFileDiff}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    expect(
      within(screen.getByTestId("drawer-report-changed-files-section")).getByTestId(
        "report-changed-files-toggle",
      ),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      within(screen.getByTestId("drawer-structured-report-dimensions")).getByTestId(
        "inspector-impl-changed-files-toggle",
      ),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("inspector-impl-changed-files-panel")).toBeNull();
  });
});
