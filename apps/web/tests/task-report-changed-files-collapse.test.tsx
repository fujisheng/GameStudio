import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskReportDiffFileSummary } from "@gamestudio/protocol";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { TaskReportChangedFilesList } from "../src/components/TaskReportChangedFilesList";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import { formatReportShortRef } from "../src/lib/task-report-presentation";
import {
  api,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const mockSetSelectedTaskReportId = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenReportFileDiff = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null as string | null,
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
  activeTab: "chat",
  projectViewMode: "reports",
  dispatchVersionByProject: {},
  reportProjectSubviewSignals: vi.fn(),
  reportCompletedJobsSnapshot: vi.fn(),
  isCompletedJobUnread: () => false,
  markCompletedJobSeen: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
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

describe("TaskReportChangedFilesList quiet compact behavior", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. renders up to 5 files expanded by default with totals, collapses on header toggle, and invokes onSelectFile", async () => {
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
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("data-open", "true");
    expect(toggle).toHaveTextContent("改动文件 (3)");
    expect(toggle).toHaveTextContent("+12");
    expect(toggle).toHaveTextContent("-4");
    const panel = screen.getByTestId("report-changed-files-panel");
    expect(panel).toHaveTextContent("未找到基线提交");
    const items = within(panel).getAllByTestId("report-changed-file-item");
    expect(items).toHaveLength(3);

    await user.click(items[1]!);
    expect(onSelectFile).toHaveBeenCalledTimes(1);
    expect(onSelectFile).toHaveBeenCalledWith(files[1]);

    // Collapse on toggle click
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("data-open", "false");
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);
    expect(screen.queryByTestId("report-changed-files-panel")).toBeNull();

    // Expand again on second click
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("data-open", "true");
    expect(screen.getAllByTestId("report-changed-file-item")).toHaveLength(3);
  });

  it("2. resets expanded state when resetKey changes and respects explicit defaultExpanded={false}", async () => {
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
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);

    // Switching resetKey resets back to default (expanded)
    rerender(
      <TaskReportChangedFilesList
        files={files}
        resetKey="task-b"
        onSelectFile={onSelectFile}
      />,
    );
    expect(screen.getByTestId("report-changed-files-toggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getAllByTestId("report-changed-file-item")).toHaveLength(2);

    // Explicit defaultExpanded={false} renders collapsed immediately
    rerender(
      <TaskReportChangedFilesList
        files={files}
        resetKey="task-c"
        defaultExpanded={false}
        onSelectFile={onSelectFile}
      />,
    );
    expect(screen.getByTestId("report-changed-files-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryAllByTestId("report-changed-file-item")).toHaveLength(0);
  });

  it("3. caps visible changed files to 5 by default in ProjectTaskReportsView, expands rest on click, and resets when switching reports", async () => {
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

    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      render(
        <ProjectTaskReportsView projectId="proj-collapse" projectName="CollapseDemo" />,
      );

      const reportItems = await screen.findAllByTestId("task-report-item");
      expect(reportItems.length).toBeGreaterThanOrEqual(2);
      await user.click(await screen.findByText("大规模重构报告一"));

      const detail1 = await screen.findByTestId("task-report-detail-view");
      const toggle1 = await within(detail1).findByTestId("report-changed-files-toggle");
      expect(toggle1).toHaveAttribute("aria-expanded", "true");
      expect(toggle1).toHaveTextContent("改动文件 (12)");
      expect(within(detail1).getAllByTestId("report-changed-file-item")).toHaveLength(5);

      const expandRest = within(detail1).getByTestId("report-changed-files-expand-rest");
      expect(expandRest).toHaveTextContent("展开其余 7 个文件");
      await user.click(expandRest);
      expect(within(detail1).getAllByTestId("report-changed-file-item")).toHaveLength(12);
      expect(expandRest).toHaveTextContent("仅显示前 5 个文件");

      // Switch to report 2 -> resets cleanly with all 4 files visible
      await user.click(screen.getByText("补充优化报告二"));
      const detail2 = await screen.findByTestId("task-report-detail-view");
      const toggle2 = await within(detail2).findByTestId("report-changed-files-toggle");
      expect(toggle2).toHaveAttribute("aria-expanded", "true");
      expect(toggle2).toHaveTextContent("改动文件 (4)");
      expect(within(detail2).getAllByTestId("report-changed-file-item")).toHaveLength(4);
      expect(within(detail2).queryByTestId("report-changed-files-expand-rest")).toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("4. keeps 2B section visible (<=5) while implementation-dimension changedFiles stay collapsed in InspectorTaskReportBody, resets on taskId switch, and preserves 1-click drawer collapse invariant", async () => {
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

    // 2B section shows 5 quiet rows by default
    const section2B = screen.getByTestId("drawer-report-changed-files-section");
    const mainToggle = within(section2B).getByTestId("report-changed-files-toggle");
    expect(mainToggle).toHaveAttribute("aria-expanded", "true");
    expect(within(section2B).getAllByTestId("report-changed-file-item")).toHaveLength(5);

    // Section 2B renders TaskReportChangedFilesList; duplicate impl toggle must stay hidden when diffFiles is non-empty (P2-5)
    const dims = screen.getByTestId("drawer-structured-report-dimensions");
    expect(dims).toHaveTextContent("检查栏任务 A 实施说明");
    expect(within(dims).queryByTestId("inspector-impl-changed-files-toggle")).toBeNull();
    expect(within(dims).queryByTestId("inspector-impl-changed-files-panel")).toBeNull();

    // Preserves drawer single-click collapse invariant: no button named 关闭 or 收起
    expect(within(container).queryByRole("button", { name: /关闭|收起/ })).toBeNull();

    // Clicking a file in Section 2B invokes onOpenFileDiff
    const mainFiles = within(section2B).getAllByTestId("report-changed-file-item");
    expect(mainFiles).toHaveLength(5);
    await user.click(mainFiles[0]!);
    expect(onOpenFileDiff).toHaveBeenCalledTimes(1);

    // Collapse 2B manually, then switch taskId -> 2B resets to expanded and duplicate impl toggle stays absent
    await user.click(mainToggle);
    expect(mainToggle).toHaveAttribute("aria-expanded", "false");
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
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByTestId("drawer-structured-report-dimensions")).queryByTestId(
        "inspector-impl-changed-files-toggle",
      ),
    ).toBeNull();
    expect(screen.queryByTestId("inspector-impl-changed-files-panel")).toBeNull();
  });

  it("formatReportShortRef preserves full tail segments instead of mid-word slicing (P2-1)", () => {
    expect(formatReportShortRef("uiv3-rep-delivery-8files")).toBe("#delivery-8files");
    expect(formatReportShortRef("uiv3-rep-proj-alpha-delivery-8files")).toBe("#delivery-8files");
    expect(formatReportShortRef("tkt-001")).toBe("#tkt-001");
    expect(formatReportShortRef("12345678-1234-5678-9abc-def012345678")).toBe("#12345678");
  });
});
