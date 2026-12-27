import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorePlan } from "@gamestudio/protocol";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";
import {
  bumpDocsDataVersion,
  getDocsCol2Snapshot,
  markDocsCol2Mounted,
  resetDocsCol2StoreForTest,
  selectDocsReportTarget,
  selectDocsWikiPath,
  setDocsSearchQuery,
  setDocsSort,
  setDocsTypeFilter,
} from "../src/lib/v3/docs-col2-store";
import type { DocsSegmentV5 } from "../src/lib/v3/workspace-context";

const mockOpenRightDockPane = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenTaskReport = vi.fn();
const mockOpenCreativeReport = vi.fn();
const mockOpenProjectView = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();
const mockSetSelectedCreativePlanId = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();
const mockSetDocsSegment = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null as string | null,
  setSelectedTaskReportId: mockSetSelectedTaskReportId,
  selectedCreativePlanId: null as string | null,
  setSelectedCreativePlanId: mockSetSelectedCreativePlanId,
  creativeReportsNavNonce: 0,
  reportsMobilePane: "list" as "list" | "reader",
  setReportsMobilePane: vi.fn(),
  reportsNavNonce: 0,
  selectedKnowledgePath: null as string | null,
  setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
  knowledgeMobilePane: "list" as "list" | "reader",
  setKnowledgeMobilePane: vi.fn(),
  knowledgeNavNonce: 0,
  setProjectKnowledgeCount: vi.fn(),
  openKnowledgeDoc: mockOpenKnowledgeDoc,
  openTaskReport: mockOpenTaskReport,
  openCreativeReport: mockOpenCreativeReport,
  openRightDockPane: mockOpenRightDockPane,
  openExecutionDrawer: vi.fn(),
  openReportFileDiff: mockOpenReportFileDiff,
  executionDrawerOpen: false,
  selectedExecutionJobId: null,
  selectedExecutionDiffFilePath: null,
  openWorkerLiveSession: vi.fn(),
  openProjectView: mockOpenProjectView,
  activeTab: "chat",
  projectViewMode: "reports",
  dispatchVersionByProject: {},
  reportProjectSubviewSignals: vi.fn(),
  reportCompletedJobsSnapshot: vi.fn(),
  isCompletedJobUnread: () => false,
  markCompletedJobSeen: vi.fn(),
  stageQuoteToProjectChat: vi.fn(),
};

let mockDocsSegment: DocsSegmentV5 = "all";

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => ({
    docsSegment: mockDocsSegment,
    setDocsSegment: (next: DocsSegmentV5) => {
      mockDocsSegment = next;
      mockSetDocsSegment(next);
    },
  }),
}));

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = 1_767_100_000_000;

function makeReportFixture(): TaskReportRecord {
  return {
    taskId: "tkt-combat-m2",
    projectId: "proj-docs-t3",
    title: "核心战斗连招与受击反馈里程碑验收报告",
    roleLabel: "QA 盲审员",
    status: "done",
    source: "structured",
    reportType: "qa_verification",
    agentId: "claude",
    modelId: "claude-sonnet-4-6",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "feat/combat-m2",
    mergeCommitSha: "abc123def456",
    durationMs: 32_000,
    executiveSummary: "战斗循环已达标，有条件放行至美术打磨。",
    decisions: [],
    technicalChoices: [],
    architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
    implementation: {
      approach: "完成三段连招与受击停顿校验",
      steps: ["校验连击窗口"],
      changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
    },
    outcome: {
      achieved: "60fps 稳定",
      metrics: ["hitstop 50ms"],
      verification: "Playwright PASS",
      risksOrFollowups: [],
    },
    typedData: {
      qa: {
        verdict: "conditional_pass",
        testScope: "核心战斗连招与受击窗口",
        coverageSummary: "核心路径 100% 覆盖",
        testMatrix: [],
        defects: [],
      },
    },
    gateReport: null,
    processArtifacts: [
      {
        path: "artifacts/combat/hit-preview.png",
        name: "hit-preview.png",
        title: "受击帧截图",
        category: "qa",
        kind: "image",
        rawUrl: "/api/projects/proj-docs-t3/knowledge/raw?path=artifacts%2Fcombat%2Fhit-preview.png",
      },
    ],
    wikiDocsUpdated: [
      {
        path: "docs/design/combat-core.md",
        name: "combat-core.md",
        title: "核心战斗设计规范",
        category: "design",
        kind: "markdown",
      },
    ],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: ".gamestudio/task-reports/tkt-combat-m2.md",
    markdownContent: "# 核心战斗连招与受击反馈里程碑验收报告\n\n验收结论。",
    createdAt: NOW - 10_000,
    updatedAt: NOW,
    finishedAt: NOW,
  };
}

function makeReportsResponse(report: TaskReportRecord): ProjectTaskReportsResponse {
  return {
    summary: {
      totalTasks: 1,
      completedTasks: 1,
      runningTasks: 0,
      attentionTasks: 0,
      structuredReportsCount: 1,
      synthesizedReportsCount: 0,
      coveragePercent: 100,
      totalDecisionsCount: 0,
      totalTechChoicesCount: 0,
      totalProcessArtifactsCount: 1,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports: [report],
    unlinkedProcessArtifacts: [
      {
        path: "docs/reports/legacy-sprint-01.md",
        name: "legacy-sprint-01.md",
        title: "Sprint 01 过程记录",
        category: "general",
        kind: "markdown",
        docType: "process_artifact",
        exclusionReason: "excluded_directory",
        exclusionDetail: "过程报告归档",
        sizeBytes: 1200,
        updatedAt: NOW - 20_000,
        excerpt: "历史会议记录",
      },
    ],
  };
}

function makeCreativePlan(): ExplorePlan {
  return {
    id: "plan-rogue-1",
    projectId: "proj-docs-t3",
    title: "无尽模式词条构筑创意草案",
    summary: "将现有连击系统扩展为可叠层构筑体验。",
    status: "ready",
    revision: 2,
    revising: false,
    cards: [],
    tickets: [],
    createdAt: NOW - 5_000,
    updatedAt: NOW - 2_000,
  } as unknown as ExplorePlan;
}

function makeWikiListing(): ProjectKnowledgeListing {
  return {
    workspaceRoot: "/mock/docs-t3",
    counts: { all: 5, design: 2, tech: 1, art: 1, qa: 0, general: 1 },
    lifecycleCounts: { canonical: 4, draft: 0, superseded: 1, archived: 0 },
    items: [
      {
        path: "docs/_ledger/CONSTRAINTS.md",
        name: "CONSTRAINTS.md",
        title: "硬约束",
        category: "general",
        docType: "baseline",
        docStatus: "canonical",
        sourceGroup: "ledger",
        kind: "markdown",
        sizeBytes: 400,
        updatedAt: NOW,
        excerpt: "架构硬约束",
        isLedger: true,
      },
      {
        path: "docs/design/combat-core.md",
        name: "combat-core.md",
        title: "核心战斗设计规范",
        category: "design",
        docType: "gdd",
        docStatus: "canonical",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 900,
        updatedAt: NOW - 1000,
        excerpt: "连击与硬直",
        isLedger: false,
      },
      {
        path: "docs/tech/net-sync.md",
        name: "net-sync.md",
        title: "帧同步架构",
        category: "tech",
        docType: "architecture",
        docStatus: "canonical",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 1100,
        updatedAt: NOW - 2000,
        excerpt: "确定性同步",
        isLedger: false,
      },
      {
        path: "docs/art/ui-frame.png",
        name: "ui-frame.png",
        title: "HUD 框架参考图",
        category: "art",
        docType: "reference",
        docStatus: "canonical",
        sourceGroup: "docs",
        kind: "image",
        rawUrl: "/api/projects/proj-docs-t3/knowledge/raw?path=docs%2Fart%2Fui-frame.png",
        sizeBytes: 2400,
        updatedAt: NOW - 3000,
        excerpt: "HUD 布局",
        isLedger: false,
      },
      {
        path: "docs/design/combat-old.md",
        name: "combat-old.md",
        title: "旧版战斗草稿",
        category: "design",
        docType: "gdd",
        docStatus: "superseded",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 500,
        updatedAt: NOW - 4000,
        excerpt: "旧版",
        isLedger: false,
        supersededBy: "docs/design/combat-core.md",
      },
    ],
    governance: {
      totalScanned: 6,
      admittedCount: 5,
      excludedCount: 1,
      excludedByReason: {
        excluded_directory: 1,
        task_report_pattern: 0,
        process_artifact_pattern: 0,
        explicit_frontmatter: 0,
        non_core_asset: 0,
        legacy_unstandardized: 0,
      },
      excludedItems: [
        {
          path: "docs/reports/legacy-sprint-01.md",
          name: "legacy-sprint-01.md",
          title: "Sprint 01 过程记录",
          category: "general",
          kind: "markdown",
          docType: "process_artifact",
          exclusionReason: "excluded_directory",
          exclusionDetail: "过程报告归档",
          sizeBytes: 1200,
          updatedAt: NOW - 20_000,
          excerpt: "历史会议记录",
        },
      ],
    },
  };
}

describe("Wave 2 T3: 3+1 Unified Docs & Deliverables", () => {
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    mockDocsSegment = "all";
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "reports";
    mockStudioState.selectedTaskReportId = null;
    mockStudioState.selectedCreativePlanId = null;
    mockStudioState.selectedKnowledgePath = null;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(
      makeReportsResponse(makeReportFixture()),
    );
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
      plans: [makeCreativePlan()],
      expandedTicketsByPlanId: {},
    } as never);
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(makeWikiListing());
    vi.spyOn(api, "getProjectKnowledgeFile").mockImplementation(async (_pid, p) => {
      const listing = makeWikiListing();
      const item = listing.items.find((i) => i.path === p) ?? {
        path: p,
        name: p.split("/").pop() ?? p,
        title: "过程归档文档",
        category: "general" as const,
        docType: "process_artifact" as const,
        docStatus: "canonical" as const,
        sourceGroup: "docs" as const,
        kind: "markdown" as const,
        sizeBytes: 100,
        updatedAt: NOW,
        excerpt: "",
        isLedger: false,
      };
      return {
        item,
        content: `# ${item.title}\n\n文档正文内容。`,
      };
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [
        {
          targetKind: "task_report",
          targetKey: "tkt-combat-m2",
          totalCount: 3,
          openCount: 3,
          convertedCount: 0,
          resolvedCount: 0,
        },
      ],
    });
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [],
      conversions: [],
    });
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-combat-m2",
      projectId: "proj-docs-t3",
      sourceKind: "merge_commit",
      baseRef: "main",
      headRef: "HEAD",
      branchName: "feat/combat-m2",
      mergeCommitSha: "abc123def456",
      unavailableReason: null,
      totals: { files: 1, additions: 10, deletions: 4 },
      files: [
        {
          path: "apps/web/src/components/ProjectTaskReportsView.tsx",
          oldPath: null,
          status: "modified",
          additions: 10,
          deletions: 4,
          isBinary: false,
          isImage: false,
          similarity: null,
          inReport: true,
          inGit: true,
        },
      ],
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

  it("1. docs-col2-store preserves referential snapshot stability, per-project isolation, nonces, and mount ref-count", () => {
    const snapA1 = getDocsCol2Snapshot("proj-a");
    const snapA2 = getDocsCol2Snapshot("proj-a");
    expect(snapA1).toBe(snapA2);

    setDocsSearchQuery("proj-a", "连招");
    setDocsTypeFilter("proj-a", "reports");
    setDocsSort("proj-a", "title_asc");
    selectDocsReportTarget("proj-a", { kind: "task", taskId: "t1" });
    selectDocsWikiPath("proj-a", "docs/design/combat-core.md");
    bumpDocsDataVersion("proj-a");

    const snapAAfter = getDocsCol2Snapshot("proj-a");
    const snapB = getDocsCol2Snapshot("proj-b");
    expect(snapAAfter.searchQuery).toBe("连招");
    expect(snapAAfter.docsTypeFilter).toBe("reports");
    expect(snapAAfter.docsSort).toBe("title_asc");
    expect(snapAAfter.reportsSelectionNonce).toBe(1);
    expect(snapAAfter.wikiSelectionNonce).toBe(1);
    expect(snapAAfter.dataVersion).toBe(1);
    expect(snapB.searchQuery).toBe("");
    expect(snapB.docsTypeFilter).toBe("all");
    expect(snapB.reportsSelectionNonce).toBe(0);

    const dispose1 = markDocsCol2Mounted();
    const dispose2 = markDocsCol2Mounted();
    dispose1();
    dispose2();
  });

  it("2. DocsCol2Panel renders header icons, filter/sort/segment controls, all 5 groups, collapsible Wiki dirs without tree lines, and archive governance dialog", async () => {
    const user = userEvent.setup();
    const promoteSpy = vi
      .spyOn(api, "updateKnowledgeDocAdmission")
      .mockResolvedValue({
        item: makeWikiListing().items[1]!,
        content: "# Promoted",
      });

    render(
      <DocsCol2Panel projectId="proj-docs-t3" project={null} onCollapse={vi.fn()} />,
    );

    const panel = await screen.findByTestId("col2-docs-panel");
    expect(within(panel).getByText("文档")).toBeInTheDocument();
    expect(within(panel).getByTestId("col2-docs-add-btn")).toBeInTheDocument();
    expect(within(panel).getByTestId("col2-docs-advanced-filter-btn")).toBeInTheDocument();
    expect(within(panel).getByTestId("sidebar-collapse-button")).toBeInTheDocument();

    // All 5 groups exist
    const ledgers = await within(panel).findByTestId("col2-docs-group-ledgers");
    expect(within(ledgers).getByTestId("col2-docs-ledger-CONSTRAINTS.md")).toBeInTheDocument();
    expect(within(ledgers).getByTestId("col2-docs-ledger-REPO_MAP.md")).toBeInTheDocument();
    expect(within(ledgers).getByTestId("col2-docs-ledger-STATE_DIGEST.md")).toBeInTheDocument();

    const reportsGroup = await within(panel).findByTestId("col2-docs-group-reports");
    const reportRow = await within(reportsGroup).findByTestId("col2-docs-report-item");
    expect(reportRow).toHaveTextContent("核心战斗连招与受击反馈里程碑验收报告");
    expect(reportRow).toHaveTextContent("QA 盲审员");
    expect(reportRow).toHaveTextContent("有条件");
    expect(within(reportRow).getByTestId("col2-docs-report-ann-count")).toHaveTextContent("3");

    // ExplorePlan separated cleanly into 汇总与创意报告
    const creativeGroup = await within(panel).findByTestId("col2-docs-group-creative");
    expect(within(creativeGroup).getByTestId("project-view-tab-reports")).toBeInTheDocument();
    expect(await within(creativeGroup).findByTestId("col2-docs-creative-item-plan-rogue-1")).toBeInTheDocument();

    // Project Wiki collapsible directories (zero vertical tree lines)
    const wikiGroup = await within(panel).findByTestId("col2-docs-group-wiki");
    expect(within(wikiGroup).getByTestId("project-view-tab-kb")).toBeInTheDocument();
    const designDirBtn = await within(wikiGroup).findByTestId("col2-docs-wiki-dir-docs/design");
    expect(designDirBtn).toHaveAttribute("aria-expanded", "true");
    await user.click(designDirBtn);
    expect(designDirBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(designDirBtn);
    expect(designDirBtn).toHaveAttribute("aria-expanded", "true");

    // Archive group header hosts shield-check governance toggle
    const archiveGroup = await within(panel).findByTestId("col2-docs-group-archives");
    const govToggle = within(archiveGroup).getByTestId("wiki-governance-toggle");
    await user.click(govToggle);
    const govPanel = await screen.findByTestId("wiki-governance-panel");
    expect(govPanel).toHaveTextContent("Sprint 01 过程记录");
    await user.click(within(govPanel).getByTestId("wiki-promote-doc-btn"));
    await waitFor(() => {
      expect(promoteSpy).toHaveBeenCalledWith(
        "proj-docs-t3",
        "docs/reports/legacy-sprint-01.md",
        true,
      );
    });

    // Sort cycles 最近更新 -> 最早更新 -> 标题 A-Z
    const sortBtn = within(panel).getByTestId("col2-docs-sort-toggle");
    expect(sortBtn).toHaveTextContent("最近更新");
    await user.click(sortBtn);
    expect(sortBtn).toHaveTextContent("最早更新");
    await user.click(sortBtn);
    expect(sortBtn).toHaveTextContent("标题 A-Z");

    // Unified borderless type filter menu (全部 / Wiki / 任务报告 / 三账本)
    await user.click(within(panel).getByTestId("col2-docs-filter-toggle"));
    expect(await screen.findByTestId("col2-docs-filter-opt-all")).toBeInTheDocument();
    expect(screen.getByTestId("col2-docs-filter-opt-wiki")).toBeInTheDocument();
    expect(screen.getByTestId("col2-docs-filter-opt-reports")).toBeInTheDocument();
    expect(screen.getByTestId("col2-docs-filter-opt-ledgers")).toBeInTheDocument();
    await user.click(screen.getByTestId("col2-docs-filter-opt-ledgers"));
    expect(within(panel).queryByTestId("col2-docs-group-reports")).toBeNull();
    expect(within(panel).getByTestId("col2-docs-group-ledgers")).toBeInTheDocument();

    // Reset filter & verify `/` search filters across groups
    await user.click(within(panel).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-all"));
    const searchInput = within(panel).getByTestId("col2-search-input");
    await user.type(searchInput, "帧同步");
    await waitFor(() => {
      const visibleWiki = within(panel).getAllByTestId("col2-docs-wiki-item");
      expect(visibleWiki).toHaveLength(1);
      expect(visibleWiki[0]).toHaveAttribute("data-path", "docs/tech/net-sync.md");
    });
    expect(within(panel).queryByTestId("col2-docs-report-item")).toBeNull();

    // Single consolidated borderless filter row (no duplicate col2-docs-seg-* bar)
    expect(within(panel).queryByTestId("col2-docs-seg-all")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-seg-wiki")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-seg-reports")).toBeNull();

    // Switching via the single dropdown syncs with workspace docsSegment
    await user.click(within(panel).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-wiki"));
    expect(mockSetDocsSegment).toHaveBeenCalledWith("wiki");
    await user.click(within(panel).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-reports"));
    expect(mockSetDocsSegment).toHaveBeenCalledWith("reports");
  });

  it("3. desktop Reports + Wiki have zero nested asides, preserve RightDock C4 openings, editorial toolbar, 403 delete guard, and omit structure trigger", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "deleteProjectKnowledgeFile").mockRejectedValue(
      new Error("403 PROTECTED_LEDGER_FILE"),
    );

    const { rerender } = render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-docs-t3" project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView projectId="proj-docs-t3" projectName="T3Demo" />
      </div>,
    );

    const reportsView = await screen.findByTestId("project-task-reports-view");
    expect(reportsView.querySelector("aside")).toBeNull();

    // Clicking Col 2 report switches Col 3 without opening RightDock
    await user.click(await screen.findByTestId("col2-docs-report-item"));
    expect(mockOpenRightDockPane).not.toHaveBeenCalled();

    // #3 P0: edit & download moved into ⋯ menu, diff stays in header
    expect(screen.queryByTestId("reports-header-edit-btn")).toBeNull();
    expect(screen.queryByTestId("reports-header-download-btn")).toBeNull();
    expect(await screen.findByTestId("reports-header-open-diff-btn")).toBeInTheDocument();
    await user.click(screen.getByTestId("reports-header-more-btn"));
    const moreMenu = await screen.findByTestId("reports-header-more-menu");
    expect(moreMenu.textContent).toContain("编辑");
    expect(moreMenu.textContent).toContain("导出");
    fireEvent.keyDown(window, { key: "Escape" });

    // Clicking [file-diff] opens RightDock file_diff
    await user.click(screen.getByTestId("reports-header-open-diff-btn"));
    expect(mockOpenReportFileDiff).toHaveBeenCalledWith(
      "tkt-combat-m2",
      "apps/web/src/components/ProjectTaskReportsView.tsx",
      "proj-docs-t3",
    );

    // Desktop left annotations drawer opens outside any <aside>
    await user.click(screen.getByTestId("task-report-annotations-toggle"));
    const annDrawer = await screen.findByTestId("task-report-annotations-sidebar");
    expect(annDrawer.closest("aside")).toBeNull();

    // Switch to Wiki on desktop
    mockStudioState.projectViewMode = "knowledge";
    rerender(
      <div className="flex">
        <DocsCol2Panel projectId="proj-docs-t3" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="T3Demo" />
      </div>,
    );

    const wikiView = await screen.findByTestId("project-knowledge-base-view");
    expect(wikiView.querySelector("aside")).toBeNull();
    expect(await screen.findByTestId("kb-download-doc-btn")).toBeInTheDocument();

    // Selecting ledger disables lock/delete guard
    await user.click(await screen.findByTestId("col2-docs-ledger-CONSTRAINTS.md"));
    await waitFor(() => {
      expect(screen.getByTestId("kb-ledger-lock-btn")).toBeDisabled();
    });

    // Wiki image doc opens RightDock image_viewer
    await user.click(
      (await screen.findAllByTestId("col2-docs-wiki-item")).find(
        (el) => el.getAttribute("data-path") === "docs/art/ui-frame.png",
      )!,
    );
    const stageThumb = await screen.findByTestId("wiki-image-stage-thumb");
    const stageImgBtn = within(stageThumb).getByRole("button");
    await user.click(stageImgBtn);
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "image_viewer",
      }),
    );

    // Select regular doc -> Wiki ⋯ menu omits structure trigger and keeps clear Chinese 删除文档 verb
    await user.click(
      (await screen.findAllByTestId("col2-docs-wiki-item")).find(
        (el) => el.getAttribute("data-path") === "docs/design/combat-core.md",
      )!,
    );
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    expect(screen.queryByTestId("wiki-structure-health-trigger")).toBeNull();
    const deleteMenuBtn = await screen.findByTestId("kb-delete-doc-button");
    expect(deleteMenuBtn).toHaveTextContent("删除文档");
    await user.click(deleteMenuBtn);
    const confirmDialog = await screen.findByTestId("kb-delete-confirm-dialog");
    await user.click(within(confirmDialog).getByTestId("kb-delete-confirm-dialog-confirm"));
    await waitFor(() => {
      expect(document.body.textContent).toContain("核心三账本受保护，禁止删除。");
    });

    // ProjectStructureStandardizationPanel.tsx must remain intact on disk for T4
    expect(
      fs.existsSync(
        path.join(WEB_ROOT, "src/components/ProjectStructureStandardizationPanel.tsx"),
      ),
    ).toBe(true);

    // Col 2 [+ 新建] opens Wiki create form in Col 3
    await user.click(screen.getByTestId("col2-docs-add-btn"));
    expect(await screen.findByTestId("kb-create-form")).toBeInTheDocument();
  });

  it("4. preserves mobile (<1024px) drill-down aside in both Reports and Wiki", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });

    const { rerender } = render(
      <ProjectTaskReportsView projectId="proj-docs-t3" projectName="MobileDemo" />,
    );
    const reportsView = await screen.findByTestId("project-task-reports-view");
    expect(reportsView.querySelector("aside")).not.toBeNull();

    rerender(
      <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="MobileDemo" />,
    );
    const wikiView = await screen.findByTestId("project-knowledge-base-view");
    expect(wikiView.querySelector("aside")).not.toBeNull();
  });

  it("5. passes Style v4 hygiene across all T3-owned files", () => {
    const t3Files = [
      "src/lib/v3/docs-col2-store.ts",
      "src/components/v3/shell/col2/DocsCol2Panel.tsx",
      "src/components/ProjectTaskReportsView.tsx",
      "src/components/ProjectKnowledgeBaseView.tsx",
      "src/components/ReportsFilterPopover.tsx",
      "src/components/WikiFilterPopover.tsx",
      "src/styles/v3/reports-wiki-v2.css",
    ];
    for (const rel of t3Files) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src, `${rel} backdrop-filter`).not.toMatch(/backdrop-filter/);
      expect(src, `${rel} fractional font`).not.toMatch(/(?:text-\[|font-size\s*:\s*)\d+\.\d+px/);
      expect(src, `${rel} sub-11px font`).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
      expect(src, `${rel} left accent border-l-2+`).not.toMatch(/\bborder-l-(?:[2-9]|\[\s*(?:1\.5|[2-9])\s*px\])/);
    }
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/reports-wiki-v2.css"), "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/border-left\s*:\s*(?:1\.5|[2-9])px/);
    expect(css).toMatch(/\.gs-v5-docs-dir-children\s*\{[^}]*padding-left:\s*12px/s);
    const col2Src = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/v3/shell/col2/DocsCol2Panel.tsx"),
      "utf8",
    );
    expect(col2Src).not.toContain("知识库");
  });

  it("6. enforces P3 craft regressions: mobile Wiki ledger dedupe, annotate icon, inline editor toolbar, dashed amber underlines, and MM-DD HH:mm dates", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const origSetKbMobilePane = mockStudioState.setKnowledgeMobilePane;
    const origKbMobilePane = mockStudioState.knowledgeMobilePane;
    mockStudioState.setKnowledgeMobilePane = undefined as unknown as typeof mockStudioState.setKnowledgeMobilePane;
    mockStudioState.knowledgeMobilePane = undefined as unknown as typeof mockStudioState.knowledgeMobilePane;

    try {
      const { unmount } = render(
        <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="MobileDemo" />,
      );
      const ledgersStrip = await screen.findByTestId("kb-ledgers-strip");
      expect(ledgersStrip).toHaveTextContent("硬约束");

      const activeSection = await screen.findByTestId("wiki-section-active");
      const activeRows = within(activeSection).getAllByTestId("kb-doc-item");
      expect(
        activeRows.some((el) => el.getAttribute("data-path") === "docs/_ledger/CONSTRAINTS.md"),
      ).toBe(false);
      expect(
        activeRows.some((el) => el.getAttribute("data-path") === "docs/design/combat-core.md"),
      ).toBe(true);

      // Filtering explicitly by ledger source re-includes canonical ledgers in the filtered list
      await user.click(screen.getByTestId("wiki-filters-toggle"));
      await user.click(await screen.findByTestId("wiki-source-ledger"));
      await waitFor(() => {
        const ledgerActiveRows = within(screen.getByTestId("wiki-section-active")).getAllByTestId("kb-doc-item");
        expect(
          ledgerActiveRows.some((el) => el.getAttribute("data-path") === "docs/_ledger/CONSTRAINTS.md"),
        ).toBe(true);
      });
      await user.click(screen.getByTestId("wiki-popover-clear-filters"));
      await user.click(screen.getByTestId("wiki-filters-toggle"));

      // Enter mobile Wiki reader on a non-ledger doc
      const combatRow = within(screen.getByTestId("wiki-section-active"))
        .getAllByTestId("kb-doc-item")
        .find((el) => el.getAttribute("data-path") === "docs/design/combat-core.md")!;
      await user.click(combatRow);
      expect(await screen.findByTestId("kb-doc-viewer")).toBeInTheDocument();

      const mobileTopBar = screen.getByTestId("mobile-top-bar");
      expect(mobileTopBar.className).toContain("gs-v3-mobile-report-bar");
      expect(mobileTopBar.closest("main")).toBeNull();
      const annBtn = screen.getByTestId("wiki-mobile-annotations-btn");
      const annSvg = annBtn.querySelector("svg");
      expect(annSvg).toHaveAttribute("data-studio-icon", "annotate");
      unmount();
    } finally {
      mockStudioState.setKnowledgeMobilePane = origSetKbMobilePane;
      mockStudioState.knowledgeMobilePane = origKbMobilePane;
    }

    // Desktop inline editor renders calm 36px Markdown toolbar
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    mockStudioState.projectViewMode = "knowledge";
    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-docs-t3" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="DesktopDemo" />
      </div>,
    );
    const desktopCombatRow = (await screen.findAllByTestId("col2-docs-wiki-item")).find(
      (el) => el.getAttribute("data-path") === "docs/design/combat-core.md",
    )!;
    await user.click(desktopCombatRow);
    await screen.findByTestId("kb-doc-viewer");
    await user.click(await screen.findByTestId("kb-edit-doc-btn"));
    const toolbar = await screen.findByTestId("kb-inline-editor-toolbar");
    expect(toolbar).toBeInTheDocument();
    expect(toolbar).toHaveTextContent("H2");
    expect(toolbar).toHaveTextContent("粗体");
    expect(toolbar).toHaveTextContent("代码块");
    expect(toolbar.textContent).toMatch(/\d+ 行 · \d+ 字/);

    // Verify dashed amber underlines & deterministic MM-DD HH:mm formatters across P3 files
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/reports-wiki-v2.css"), "utf8");
    expect(css).toMatch(/\.gs-annotation-underline-rect\s*\{[^}]*border-bottom:\s*2px dashed/s);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/(?:text-\[|font-size\s*:\s*)\d+\.\d+px/);
    expect(css).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
    expect(css).not.toMatch(/border-left\s*:\s*(?:1\.5|[2-9])px/);

    const dateFiles = [
      "src/components/v3/shell/col2/DocsCol2Panel.tsx",
      "src/components/ProjectKnowledgeBaseView.tsx",
      "src/components/ExplorePlanPanel.tsx",
      "src/components/ReportAnnotationsPanel.tsx",
    ];
    for (const rel of dateFiles) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src, `${rel} toLocaleString`).not.toContain("toLocaleString");
      expect(src, `${rel} toLocaleDateString`).not.toContain("toLocaleDateString");
    }
  });
});
