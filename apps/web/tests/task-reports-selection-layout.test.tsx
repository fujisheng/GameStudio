import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import {
  api,
  type ExcludedKnowledgeCandidate,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
  type TaskReportSource,
} from "../src/lib/api";

const mockSetSelectedTaskReportId = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenWorkerLiveSession = vi.fn();
const mockReportProjectSubviewSignals = vi.fn();
const mockReportCompletedJobsSnapshot = vi.fn();
const mockMarkCompletedJobSeen = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null,
  setSelectedTaskReportId: mockSetSelectedTaskReportId,
  openKnowledgeDoc: mockOpenKnowledgeDoc,
  openExecutionDrawer: mockOpenExecutionDrawer,
  openReportFileDiff: mockOpenReportFileDiff,
  executionDrawerOpen: false,
  selectedExecutionJobId: null,
  selectedExecutionDiffFilePath: null,
  openWorkerLiveSession: mockOpenWorkerLiveSession,
  dispatchVersionByProject: {},
  reportProjectSubviewSignals: mockReportProjectSubviewSignals,
  reportCompletedJobsSnapshot: mockReportCompletedJobsSnapshot,
  isCompletedJobUnread: () => false,
  markCompletedJobSeen: mockMarkCompletedJobSeen,
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function extractCssBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx < 0) return "";
  const openIdx = css.indexOf("{", idx);
  if (openIdx < 0) return "";
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openIdx + 1, i);
      }
    }
  }
  return "";
}

function buildReportsFixture(): ProjectTaskReportsResponse {
  const reports: TaskReportRecord[] = Array.from({ length: 87 }, (_, i) => {
    const status =
      i === 0
        ? "running"
        : i === 1
          ? "needs_input"
          : i === 2
            ? "failed"
            : "done";
    const source: TaskReportSource =
      i % 3 === 0 ? "structured" : i % 3 === 1 ? "manual" : "synthesized";
    const taskId = `tkt-${String(i + 1).padStart(3, "0")}`;
    const title =
      i === 0
        ? "进行中任务：自动构建与热更新发布"
        : i === 1
          ? "待关注任务：移动端抽屉手势待拍板"
          : i === 2
            ? "待关注任务：资源校验异常待排查"
            : `已完成任务 #${i + 1}：三栏工作台布局与调色板对齐`;
    const roleLabel =
      i === 0
        ? "Release Automation Engineer"
        : i === 1 || i === 2
          ? "UI Interaction Engineer"
          : "Frontend Engineer";
    const score = i === 0 ? 1 : 5;
    return {
      taskId,
      projectId: "proj-reports-1",
      title,
      roleLabel,
      status,
      source,
      agentId: "antigravity",
      modelId: "gemini",
      modelTier: "t2",
      attemptNo: 1,
      branchName: `gs/ticket/${taskId}`,
      mergeCommitSha: status === "done" ? "abc12345" : null,
      durationMs: 18_000,
      executiveSummary: `${title} 摘要`,
      decisions: [],
      technicalChoices: [],
      architecture: {
        overview: "双轨分层架构",
        modules: [],
        dataFlow: "",
        boundaries: [],
      },
      implementation: {
        approach: "最小修复",
        steps: ["编写单测", "修复样式"],
        changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
      },
      outcome: {
        achieved: "完整展示无裁切",
        metrics: ["0px overflow"],
        verification: "vitest & chromium",
        risksOrFollowups: [],
      },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: {
        score,
        total: 5,
        missingSections: score < 5 ? ["decisions", "technicalChoices", "architecture", "outcome"] : [],
      },
      reportMdPath: `.gamestudio/task-reports/${taskId}.md`,
      markdownContent: `# ${title}\n`,
      createdAt: 1_700_000_000_000 + i * 1000,
      updatedAt: 1_700_000_000_000 + i * 1000,
      finishedAt: status === "done" ? 1_700_000_000_000 + i * 1000 : null,
    };
  });

  const unlinkedProcessArtifacts: ExcludedKnowledgeCandidate[] = [
    {
      path: "docs/art/subscription-quota-redesign-v2.md",
      name: "subscription-quota-redesign-v2.md",
      title: "订阅额度指示器折叠态与展开弹窗视觉",
      category: "art",
      kind: "markdown",
      docType: "task_report",
      exclusionReason: "task_report_pattern",
      exclusionDetail: "任务报告",
      sizeBytes: 1200,
      updatedAt: 1_700_000_000_000,
      excerpt: "过程归档 1",
    },
    {
      path: "docs/art/inspector-and-four-views-redesign-v4.md",
      name: "inspector-and-four-views-redesign-v4.md",
      title: "右侧检查栏排序修复与四视图重构",
      category: "art",
      kind: "markdown",
      docType: "task_report",
      exclusionReason: "task_report_pattern",
      exclusionDetail: "任务报告",
      sizeBytes: 1400,
      updatedAt: 1_700_000_001_000,
      excerpt: "过程归档 2",
    },
    {
      path: "docs/art/visual-polish-v2.1.md",
      name: "visual-polish-v2.1.md",
      title: "GameStudio 全局 UI 视觉质感与舒适度",
      category: "art",
      kind: "markdown",
      docType: "process_artifact",
      exclusionReason: "process_artifact_pattern",
      exclusionDetail: "过程产物",
      sizeBytes: 1600,
      updatedAt: 1_700_000_002_000,
      excerpt: "过程归档 3",
    },
  ];

  return {
    summary: {
      totalTasks: 87,
      completedTasks: 84,
      runningTasks: 1,
      attentionTasks: 2,
      structuredReportsCount: 29,
      synthesizedReportsCount: 29,
      coveragePercent: 100,
      totalDecisionsCount: 141,
      totalTechChoicesCount: 92,
      totalProcessArtifactsCount: 22,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports,
    unlinkedProcessArtifacts,
  };
}

function expectNonCollapsingButtonClasses(el: HTMLElement) {
  expect(el).toHaveClass("shrink-0");
  expect(el).toHaveClass("items-stretch");
  expect(el).toHaveClass("overflow-hidden");
  expect(el).toHaveClass("min-w-0");
}

describe("Task Reports Left Sidebar Selection & Filter Non-Collapse Contract", () => {
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(buildReportsFixture());
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-001",
      projectId: "proj-reports-1",
      sourceKind: "no_git_context",
      baseRef: null,
      headRef: null,
      branchName: null,
      mergeCommitSha: null,
      unavailableReason: null,
      totals: { files: 0, additions: 0, deletions: 0 },
      files: [],
    });
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/art/subscription-quota-redesign-v2.md",
        name: "subscription-quota-redesign-v2.md",
        title: "订阅额度指示器折叠态与展开弹窗视觉",
        category: "art",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "task_report",
        admissionStatus: "excluded",
        sizeBytes: 1200,
        updatedAt: 1_700_000_000_000,
        excerpt: "",
      },
      content: "# Archive Content",
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    vi.restoreAllMocks();
  });

  it("1. enforces flex-shrink: 0 alongside overflow: hidden on list rows and sidebar headers in index.css", () => {
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

    const wikiDocRow = extractCssBlock(css, ".gs-wiki-doc-row {");
    expect(wikiDocRow).toContain("overflow: hidden;");
    expect(wikiDocRow).toContain("flex-shrink: 0;");

    const wikiHeader = extractCssBlock(css, ".gs-wiki-header {");
    expect(wikiHeader).toContain("flex-shrink: 0;");

    const capListItem = extractCssBlock(css, ".gs-cap-list-item {");
    expect(capListItem).toContain("overflow: hidden;");
    expect(capListItem).toContain("flex-shrink: 0;");

    const sidebarLeaf = extractCssBlock(css, ".gs-sidebar-leaf {");
    expect(sidebarLeaf).toContain("overflow: hidden;");
    expect(sidebarLeaf).toContain("flex-shrink: 0;");
  });

  it("2. marks scroll pane, direct children, and all row items non-shrinking under 87 reports", async () => {
    render(
      <ProjectTaskReportsView projectId="proj-reports-1" projectName="GameStudio" />,
    );

    const scrollPane = await screen.findByTestId("task-reports-list-scroll");
    expect(scrollPane).toHaveClass("flex-col");
    expect(scrollPane).toHaveClass("min-h-0");
    expect(scrollPane).toHaveClass("overflow-y-auto");

    const rollupBtn = await screen.findByTestId("task-reports-rollup-tab");
    expectNonCollapsingButtonClasses(rollupBtn);

    const legacySection = screen.getByTestId("task-reports-legacy-artifacts");
    expect(legacySection).toHaveClass("shrink-0");

    const reportsSection = rollupBtn.nextElementSibling as HTMLElement | null;
    expect(reportsSection?.tagName).toBe("SECTION");
    expect(reportsSection).toHaveClass("shrink-0");

    const aside = scrollPane.closest("aside");
    const header = aside?.querySelector(".gs-wiki-header");
    expect(header).toHaveClass("shrink-0");

    const taskItems = await screen.findAllByTestId("task-report-item");
    expect(taskItems).toHaveLength(87);
    expectNonCollapsingButtonClasses(taskItems[0]!);
    expectNonCollapsingButtonClasses(taskItems[86]!);

    const legacyButtons = within(legacySection).getAllByRole("button");
    expect(legacyButtons).toHaveLength(3);
    for (const btn of legacyButtons) {
      expectNonCollapsingButtonClasses(btn);
    }
  });

  it("3. preserves rollup selection & full content across 全部 / 已完成 / 进行中 / 待关注 filters", async () => {
    const user = userEvent.setup();
    render(
      <ProjectTaskReportsView projectId="proj-reports-1" projectName="GameStudio" />,
    );

    const rollupBtn = await screen.findByTestId("task-reports-rollup-tab");

    const verifyRollupFullDisplay = (expectedTaskCount: number) => {
      expect(rollupBtn).toHaveAttribute("data-selected", "true");
      expect(rollupBtn).toHaveAttribute("aria-current", "page");
      expectNonCollapsingButtonClasses(rollupBtn);
      expect(rollupBtn).toHaveTextContent("项目任务报告汇总");
      expect(rollupBtn).toHaveTextContent("核心决策、技术选型与过程产物总览");
      expect(screen.queryAllByTestId("task-report-item")).toHaveLength(
        expectedTaskCount,
      );
    };

    // Initial state: 全部 (87)
    verifyRollupFullDisplay(87);

    // Switch across all status filter options inside ReportsFilterPopover and return to 全部
    const openPopover = async () => {
      await user.click(screen.getByTestId("reports-filter-trigger"));
      return screen.findByTestId("reports-filter-popover");
    };
    let pop = await openPopover();
    await user.click(within(pop).getByTestId("reports-filter-status-done"));
    verifyRollupFullDisplay(84);

    await user.click(within(pop).getByTestId("reports-filter-status-active"));
    verifyRollupFullDisplay(1);

    await user.click(within(pop).getByTestId("reports-filter-status-attention"));
    verifyRollupFullDisplay(2);

    await user.click(within(pop).getByTestId("reports-filter-status-all"));
    verifyRollupFullDisplay(87);
    await user.keyboard("{Escape}");
  });

  it("4. keeps selected task items (done, running, needs_input) & legacy artifact unclipped across filters and source pills", async () => {
    const user = userEvent.setup();
    render(
      <ProjectTaskReportsView projectId="proj-reports-1" projectName="GameStudio" />,
    );

    await screen.findByTestId("task-reports-rollup-tab");

    const assertSelectedTaskRow = (
      taskId: string,
      expectedTitle: string,
      expectedBadge: string,
      expectedScore: string,
    ) => {
      const row = screen
        .getAllByTestId("task-report-item")
        .find((el) => el.getAttribute("data-task-id") === taskId);
      expect(row).toBeDefined();
      expect(row!).toHaveAttribute("data-selected", "true");
      expect(row!).toHaveAttribute("aria-current", "page");
      expectNonCollapsingButtonClasses(row!);
      expect(row!).toHaveTextContent(expectedTitle);
      expect(row!).toHaveTextContent(expectedBadge);
      expect(row!).toHaveTextContent(expectedScore);
    };

    const openPopover = async () => {
      await user.click(screen.getByTestId("reports-filter-trigger"));
      return screen.findByTestId("reports-filter-popover");
    };

    // Select running task in 全部, switch to 进行中 and back to 全部
    const runningRow = screen
      .getAllByTestId("task-report-item")
      .find((el) => el.getAttribute("data-task-id") === "tkt-001")!;
    await user.click(runningRow);
    assertSelectedTaskRow("tkt-001", "进行中任务：自动构建与热更新发布", "#tkt-001", "Release Automation Engineer");

    let pop = await openPopover();
    await user.click(within(pop).getByTestId("reports-filter-status-active"));
    assertSelectedTaskRow("tkt-001", "进行中任务：自动构建与热更新发布", "#tkt-001", "Release Automation Engineer");

    await user.click(within(pop).getByTestId("reports-filter-status-all"));
    assertSelectedTaskRow("tkt-001", "进行中任务：自动构建与热更新发布", "#tkt-001", "Release Automation Engineer");

    // Select needs_input task in 待关注 and switch back to 全部
    await user.click(within(pop).getByTestId("reports-filter-status-attention"));
    await user.keyboard("{Escape}");
    const attentionRow = screen
      .getAllByTestId("task-report-item")
      .find((el) => el.getAttribute("data-task-id") === "tkt-002")!;
    await user.click(attentionRow);
    assertSelectedTaskRow("tkt-002", "待关注任务：移动端抽屉手势待拍板", "#tkt-002", "UI Interaction Engineer");

    pop = await openPopover();
    await user.click(within(pop).getByTestId("reports-filter-status-all"));
    await user.keyboard("{Escape}");
    assertSelectedTaskRow("tkt-002", "待关注任务：移动端抽屉手势待拍板", "#tkt-002", "UI Interaction Engineer");

    // Select done task and verify source filter overlay preserves non-collapsing display
    const doneRow = screen
      .getAllByTestId("task-report-item")
      .find((el) => el.getAttribute("data-task-id") === "tkt-004")!;
    await user.click(doneRow);
    assertSelectedTaskRow("tkt-004", "已完成任务 #4：三栏工作台布局与调色板对齐", "#tkt-004", "Frontend Engineer");

    pop = await openPopover();
    await user.click(within(pop).getByTestId("reports-filter-status-done"));
    assertSelectedTaskRow("tkt-004", "已完成任务 #4：三栏工作台布局与调色板对齐", "#tkt-004", "Frontend Engineer");

    // Overlay source filters
    await user.click(within(pop).getByTestId("reports-filter-source-structured"));
    assertSelectedTaskRow("tkt-004", "已完成任务 #4：三栏工作台布局与调色板对齐", "#tkt-004", "Frontend Engineer");

    await user.click(within(pop).getByTestId("reports-filter-source-manual"));
    expect(screen.getByTestId("task-reports-rollup-tab")).toHaveClass("shrink-0");

    await user.click(within(pop).getByTestId("reports-filter-source-synthesized"));
    expect(screen.getByTestId("task-reports-rollup-tab")).toHaveClass("shrink-0");

    await user.click(within(pop).getByTestId("reports-filter-source-all"));
    await user.click(within(pop).getByTestId("reports-filter-status-all"));
    await user.keyboard("{Escape}");
    assertSelectedTaskRow("tkt-004", "已完成任务 #4：三栏工作台布局与调色板对齐", "#tkt-004", "Frontend Engineer");

    // Legacy artifact selection
    const legacySection = screen.getByTestId("task-reports-legacy-artifacts");
    const firstLegacyBtn = within(legacySection).getAllByRole("button")[0]!;
    await user.click(firstLegacyBtn);
    await waitFor(() => {
      expect(firstLegacyBtn).toHaveAttribute("data-selected", "true");
    });
    expect(firstLegacyBtn).toHaveAttribute("aria-current", "page");
    expectNonCollapsingButtonClasses(firstLegacyBtn);
  });

  it("5. keeps error callout non-shrinking inside the scroll pane when report loading fails", async () => {
    vi.spyOn(api, "listProjectTaskReports").mockRejectedValue(
      new Error("无法连接控制面服务端"),
    );

    render(
      <ProjectTaskReportsView projectId="proj-reports-1" projectName="GameStudio" />,
    );

    const retryBtn = await screen.findByTestId("task-reports-retry-button");
    const callout = retryBtn.closest(".gs-callout");
    expect(callout).not.toBeNull();
    expect(callout!).toHaveClass("shrink-0");
    expect(screen.getByTestId("task-reports-rollup-tab")).toHaveClass("shrink-0");
  });
});
