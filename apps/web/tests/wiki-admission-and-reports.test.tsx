import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import { api, type ProjectKnowledgeListing, type ProjectTaskReportsResponse } from "../src/lib/api";

const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenProjectView = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenTaskReport = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();

const mockStudioState = {
  selectedKnowledgePath: null as string | null,
  setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
  setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
  openExecutionDrawer: mockOpenExecutionDrawer,
  openProjectView: mockOpenProjectView,
  openKnowledgeDoc: mockOpenKnowledgeDoc,
  openTaskReport: mockOpenTaskReport,
  selectedTaskReportId: null as string | null,
  setSelectedTaskReportId: mockSetSelectedTaskReportId,
  activeTab: "chat",
  projectViewMode: "reports",
  dispatchVersionByProject: {},
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

const MOCK_WIKI_LISTING: ProjectKnowledgeListing = {
  workspaceRoot: "/mock/workspace",
  counts: { all: 2, design: 1, tech: 1, art: 0, qa: 0, general: 0 },
  lifecycleCounts: { canonical: 2, draft: 0, superseded: 0, archived: 0 },
  sourceCounts: { ledger: 0, docs: 2, superpowers: 0, root: 0 },
  kindCounts: { markdown: 2, json: 0, text: 0, image: 0 },
  governance: {
    totalScanned: 5,
    admittedCount: 2,
    excludedCount: 3,
    excludedByReason: {
      excluded_directory: 1,
      task_report_pattern: 1,
      process_artifact_pattern: 1,
      explicit_frontmatter: 0,
      non_core_asset: 0,
      legacy_unstandardized: 0,
    },
    excludedItems: [
      {
        path: "docs/tech/chat-pagination-report.md",
        name: "chat-pagination-report.md",
        title: "会话分页技术实现报告",
        category: "tech",
        kind: "markdown",
        docType: "task_report",
        exclusionReason: "task_report_pattern",
        exclusionDetail: "标题识别为单次任务交付/实现/验收报告，应归入任务报告体系",
        sizeBytes: 2400,
        updatedAt: 1_700_000_900_000,
        excerpt: "本次任务实现细节",
        producedByJobId: "job-1",
        producedByRole: "Frontend",
        producedByTitle: "会话分页优化",
      },
      {
        path: "docs/reports/legacy-sprint-notes.md",
        name: "legacy-sprint-notes.md",
        title: "旧项目迭代记录",
        category: "general",
        kind: "markdown",
        docType: "process_artifact",
        exclusionReason: "excluded_directory",
        exclusionDetail: "位于任务/阶段报告目录，统一归口至任务报告体系",
        sizeBytes: 1800,
        updatedAt: 1_700_000_800_000,
        excerpt: "历史会议过程记录",
      },
    ],
  },
  items: [
    {
      path: "docs/design/gdd-core.md",
      name: "gdd-core.md",
      title: "核心玩法策划案",
      category: "design",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      docType: "gdd",
      admissionStatus: "admitted",
      sizeBytes: 4200,
      updatedAt: 1_700_000_950_000,
      excerpt: "核心战斗与经济循环设计",
    },
    {
      path: "docs/tech/architecture-v2.md",
      name: "architecture-v2.md",
      title: "整体系统架构规范",
      category: "tech",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      docType: "architecture",
      admissionStatus: "admitted",
      sizeBytes: 5100,
      updatedAt: 1_700_000_910_000,
      excerpt: "控制面、调度引擎与前后端边界",
    },
  ],
};

const MOCK_REPORTS_RESPONSE: ProjectTaskReportsResponse = {
  summary: {
    totalTasks: 2,
    completedTasks: 2,
    runningTasks: 0,
    attentionTasks: 0,
    structuredReportsCount: 1,
    synthesizedReportsCount: 1,
    coveragePercent: 100,
    totalDecisionsCount: 2,
    totalTechChoicesCount: 1,
    totalProcessArtifactsCount: 2,
    recentDecisions: [
      {
        taskId: "tkt-wiki-gov",
        taskTitle: "Wiki 准入边界治理与结构化任务报告建设",
        roleLabel: "Knowledge Architect",
        title: "Wiki 与过程报告物理分层",
        decision: "Wiki 仅收录核心固化资产，任务过程报告收口至独立任务报告体系",
        rationale: "彻底治理老旧项目导入后的文档泛滥问题",
        owner: "producer",
        updatedAt: 1_700_000_980_000,
      },
    ],
    recentTechChoices: [
      {
        taskId: "tkt-wiki-gov",
        taskTitle: "Wiki 准入边界治理与结构化任务报告建设",
        roleLabel: "Knowledge Architect",
        topic: "任务报告持久化",
        chosen: "SQLite task_reports + .gamestudio/task-reports/*.md 快照",
        rationale: "支持跨任务汇总查询且物理隔离出 Wiki 扫描路径",
        alternatives: ["仅靠文件系统扫描 docs/reports/"],
        updatedAt: 1_700_000_980_000,
      },
    ],
    architectureHighlights: [
      {
        taskId: "tkt-wiki-gov",
        taskTitle: "Wiki 准入边界治理与结构化任务报告建设",
        roleLabel: "Knowledge Architect",
        overview: "双轨知识分层架构：ProjectKnowledgeService（核心 Wiki）与 TaskReportService（任务报告中心）",
        modulesCount: 2,
        dataFlow: "Worker MCP -> TaskReportService -> SQLite + Markdown Snapshot -> Web Hub",
        updatedAt: 1_700_000_980_000,
      },
    ],
  },
  reports: [
    {
      taskId: "tkt-wiki-gov",
      projectId: "proj-1",
      title: "Wiki 准入边界治理与结构化任务报告建设",
      roleLabel: "Knowledge Architect",
      status: "done",
      source: "structured",
      agentId: "opencode",
      modelId: "gemini-4",
      modelTier: "t2",
      attemptNo: 1,
      branchName: "gs/ticket/460655cc-wiki",
      mergeCommitSha: "abc123456789",
      durationMs: 185_000,
      executiveSummary: "建立核心 Wiki 准入规则与五维结构化任务报告中心",
      decisions: [
        {
          title: "Wiki 与过程报告物理分层",
          decision: "Wiki 仅收录核心固化资产，任务过程报告收口至独立任务报告体系",
          rationale: "彻底治理老旧项目导入后的文档泛滥问题",
          alternatives: ["全部进 Wiki 仅靠标签过滤"],
          owner: "producer",
        },
      ],
      technicalChoices: [
        {
          topic: "任务报告持久化",
          chosen: "SQLite task_reports + .gamestudio/task-reports/*.md 快照",
          alternatives: ["仅靠文件系统扫描 docs/reports/"],
          rationale: "支持跨任务汇总查询且物理隔离出 Wiki 扫描路径",
          tradeoffs: "快照文件仅做可读镜像，以 SQLite 为主索引",
        },
      ],
      architecture: {
        overview: "双轨知识分层架构：ProjectKnowledgeService（核心 Wiki）与 TaskReportService（任务报告中心）",
        modules: [
          {
            name: "WikiAdmissionEvaluator",
            responsibility: "确定性判定文档准入并生成治理统计",
            paths: ["apps/server/src/services/project-knowledge-service.ts"],
          },
          {
            name: "TaskReportService",
            responsibility: "结构化任务报告读写、历史工单自动合成与项目汇总",
            paths: ["apps/server/src/services/task-report-service.ts"],
          },
        ],
        dataFlow: "Worker MCP -> TaskReportService -> SQLite + Snapshot -> ProjectTaskReportsView",
        boundaries: ["严禁过程产物默认进入 Wiki", "严禁破坏极简三栏布局"],
      },
      implementation: {
        approach: "按协议 -> DB 迁移 017 -> 服务端 -> Web 前端 TDD 落地",
        steps: ["扩展 knowledge 与 task-reports 协议", "新增 017 迁移", "上线任务报告视图"],
        changedFiles: [
          "packages/protocol/src/task-reports.ts",
          "apps/server/src/services/task-report-service.ts",
        ],
      },
      outcome: {
        achieved: "Wiki 文档大幅瘦身，所有任务均具备完整结构化报告与项目级汇总",
        metrics: ["核心 Wiki 仅保留固化文档", "任务报告五维完整度 5/5"],
        verification: "npm run build && npm run typecheck && npm test 全绿",
        risksOrFollowups: ["后续可扩展项目级自定义准入规则"],
      },
      gateReport: {
        status: "passed",
        ranAt: 1_700_000_980_000,
        checks: [{ name: "typecheck", ok: true, severity: "hard", detail: "0 errors" }],
      },
      processArtifacts: [
        {
          path: "docs/tech/chat-pagination-report.md",
          name: "chat-pagination-report.md",
          title: "会话分页技术实现报告",
          category: "tech",
          kind: "markdown",
          docType: "task_report",
        },
      ],
      wikiDocsUpdated: [
        {
          path: "docs/tech/architecture-v2.md",
          name: "architecture-v2.md",
          title: "整体系统架构规范",
          category: "tech",
          kind: "markdown",
          docStatus: "canonical",
        },
      ],
      completeness: { score: 5, total: 5, missingSections: [] },
      reportMdPath: ".gamestudio/task-reports/tkt-wiki-gov.md",
      markdownContent: "# 任务报告：Wiki 准入边界治理与结构化任务报告建设\n",
      createdAt: 1_700_000_800_000,
      updatedAt: 1_700_000_980_000,
      finishedAt: 1_700_000_980_000,
    },
  ],
  unlinkedProcessArtifacts: [
    {
      path: "docs/reports/legacy-sprint-notes.md",
      name: "legacy-sprint-notes.md",
      title: "旧项目迭代记录",
      category: "general",
      kind: "markdown",
      docType: "process_artifact",
      exclusionReason: "excluded_directory",
      exclusionDetail: "位于任务/阶段报告目录，统一归口至任务报告体系",
      sizeBytes: 1800,
      updatedAt: 1_700_000_800_000,
      excerpt: "历史会议过程记录",
    },
  ],
};

describe("Wiki Admission Governance UI & Structured Task Reports Hub", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "reports";
    vi.clearAllMocks();
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(MOCK_WIKI_LISTING);
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: MOCK_WIKI_LISTING.items[0]!,
      content: "# 核心玩法策划案\n\n核心设计内容。",
    });
    vi.spyOn(api, "updateKnowledgeDocAdmission").mockResolvedValue({
      item: MOCK_WIKI_LISTING.items[0]!,
      content: "---\nwiki: true\n---\n# Promoted",
    });
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(MOCK_REPORTS_RESPONSE);
    vi.spyOn(api, "upsertProjectTaskReport").mockResolvedValue({
      report: {
        ...MOCK_REPORTS_RESPONSE.reports[0]!,
        source: "manual",
        executiveSummary: "已更新的执行摘要",
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. renders Wiki governance bar, opens audit list, supports promote & demote, and links to Task Reports", async () => {
    const user = userEvent.setup();
    render(
      <ProjectKnowledgeBaseView projectId="proj-1" projectName="TestGame" />,
    );

    const govMenuTrigger = await screen.findByTestId("wiki-governance-menu-trigger");
    await user.click(govMenuTrigger);
    const govToggle = await screen.findByTestId("wiki-governance-toggle");
    expect(govToggle).toHaveTextContent("3");

    // Open governance audit panel, promote an excluded doc, jump to task reports, and demote an active doc
    await user.click(govToggle);
    const panel = await screen.findByTestId("wiki-governance-panel");
    expect(panel).toHaveTextContent("会话分页技术实现报告");

    const promoteButtons = within(panel).getAllByTestId("wiki-promote-doc-btn");
    await user.click(promoteButtons[0]!);
    await waitFor(() => {
      expect(api.updateKnowledgeDocAdmission).toHaveBeenCalledWith(
        "proj-1",
        "docs/tech/chat-pagination-report.md",
        true,
      );
    });

    await user.click(within(panel).getByTestId("wiki-goto-task-reports"));
    expect(mockOpenProjectView).toHaveBeenCalledWith("proj-1", "reports", {
      navigationMode: "drill",
    });

    // Demote currently active core doc out of Wiki via header ⋯ menu
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    await user.click(await screen.findByTestId("kb-exclude-from-wiki-button"));
    await waitFor(() => {
      expect(api.updateKnowledgeDocAdmission).toHaveBeenCalledWith(
        "proj-1",
        "docs/design/gdd-core.md",
        false,
      );
    });
  });

  it("2. renders Project Task Reports Rollup, per-task 5-dimension structured report, editor save, and legacy process archive", async () => {
    const user = userEvent.setup();
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      render(
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectTaskReportsView projectId="proj-1" projectName="TestGame" />
        </div>,
      );

      // Purified DocsCol2Panel contains zero task reports or process archives
      expect(screen.queryByTestId("col2-docs-group-reports")).toBeNull();
      expect(screen.queryByTestId("col2-docs-group-archives")).toBeNull();

      // Default view shows Project Rollup summary
      const rollup = await screen.findByTestId("task-reports-rollup-view");
      expect(rollup).toHaveTextContent("Wiki 与过程报告物理分层");
      expect(rollup).toHaveTextContent("任务报告持久化");
      expect(rollup).toHaveTextContent("双轨知识分层架构");

      // Click into a task report to inspect all 5 structured dimensions
      const taskItems = await screen.findAllByTestId("task-report-item");
      await user.click(taskItems[0]!);

      const detail = await screen.findByTestId("task-report-detail-view");
      expect(detail).toHaveTextContent("采用的关键决策");
      expect(detail).toHaveTextContent("技术方案与选型理由");
      expect(detail).toHaveTextContent("整体架构设计");
      expect(detail).toHaveTextContent("最终实施方案");
      expect(detail).toHaveTextContent("最终达成效果与验收证据");
      expect(detail).toHaveTextContent("WikiAdmissionEvaluator");
      expect(detail).toHaveTextContent("docs/tech/chat-pagination-report.md");

      // Open inline editor via header ⋯ menu and save updated executive summary
      await user.click(screen.getByTestId("reports-header-more-btn"));
      await user.click(await screen.findByTestId("task-report-edit-btn"));
      const form = await screen.findByTestId("task-report-editor-form");
      const summaryInput = within(form).getByTestId("task-report-edit-summary");
      await user.clear(summaryInput);
      await user.type(summaryInput, "已更新的执行摘要");
      await user.click(within(form).getByTestId("task-report-save-btn"));

      await waitFor(() => {
        expect(api.upsertProjectTaskReport).toHaveBeenCalledWith(
          "proj-1",
          "tkt-wiki-gov",
          expect.objectContaining({
            executiveSummary: "已更新的执行摘要",
          }),
        );
      });

      // Click legacy unlinked process artifact inside Reports mobile aside
      await user.click(screen.getByTestId("reports-mobile-back-to-list"));
      await user.click(await screen.findByText("旧项目迭代记录"));
      const legacyView = await screen.findByTestId("legacy-process-artifact-view");
      expect(legacyView).toHaveTextContent("docs/reports/legacy-sprint-notes.md");
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });
});
