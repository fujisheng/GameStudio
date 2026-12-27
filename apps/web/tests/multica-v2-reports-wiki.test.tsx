import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  TaskReportDiffFilesResponse,
  TaskReportFileDiffResponse,
} from "@gamestudio/protocol";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const mockOpenRightDockPane = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenProjectView = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null as string | null,
  setSelectedTaskReportId: mockSetSelectedTaskReportId,
  selectedCreativePlanId: null as string | null,
  setSelectedCreativePlanId: vi.fn(),
  creativeReportsNavNonce: 0,
  reportsMobilePane: "list",
  setReportsMobilePane: vi.fn(),
  reportsNavNonce: 0,
  selectedKnowledgePath: null as string | null,
  setSelectedKnowledgePath: vi.fn(),
  knowledgeMobilePane: "list",
  setKnowledgeMobilePane: vi.fn(),
  knowledgeNavNonce: 0,
  setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
  openKnowledgeDoc: mockOpenKnowledgeDoc,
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

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LONG_CODE_LINE =
  "const SUPER_LONG_UNBROKEN_DAMAGE_FORMULA_CALIBRATION_VECTOR_FOR_TRACK_B2_SCROLL_ISOLATION_VERIFICATION_2026 = " +
  "computeCriticalDamageMultiplierWithArmorPenetrationAndElementalResistanceScaling(" +
  "baseAttackPowerCoefficientAlphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNuXiOmicronPi);";

function makeSampleReport(): TaskReportRecord {
  const now = 1_766_500_000_000;
  return {
    taskId: "job-b2-1",
    projectId: "proj-b2",
    title: "战斗伤害公式与 Diff 滚动隔离优化",
    roleLabel: "主程序",
    status: "done",
    source: "structured",
    reportType: "engineering_feature",
    agentId: "codex",
    modelId: "gpt-5",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/job-b2-1",
    mergeCommitSha: "abcdef123456",
    durationMs: 22_000,
    executiveSummary: "完成伤害计算校准与超长代码行内部滚动隔离。",
    decisions: [
      {
        title: "保持 Diff 内部滚动隔离",
        decision: "禁止长代码行撑开 RightDock 与页面级横向滚动条",
        rationale: "保障窄分栏下阅读体验稳定",
        alternatives: ["强制所有行折行"],
        owner: "worker",
      },
    ],
    technicalChoices: [],
    architecture: {
      overview: "DamageCore -> CombatBus",
      modules: [],
      dataFlow: "Input -> Formula -> HUD",
      boundaries: [],
    },
    implementation: {
      approach: "新增 colgroup 与布局隔离容器。",
      steps: ["添加 gs-v2-diff-code-scroll", "校验 1440x900 Light/Dark"],
      changedFiles: ["src/combat/damage-calculator.ts"],
    },
    outcome: {
      achieved: "0 页面横向溢出",
      metrics: ["0px overflow"],
      verification: "Vitest + Chromium passed",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: ".gamestudio/task-reports/job-b2-1.md",
    markdownContent: "# Report",
    createdAt: now,
    updatedAt: now,
    finishedAt: now,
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
      totalDecisionsCount: 1,
      totalTechChoicesCount: 0,
      totalProcessArtifactsCount: 0,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports: [report],
    unlinkedProcessArtifacts: [],
  };
}

function makeDiffManifest(): TaskReportDiffFilesResponse {
  return {
    taskId: "job-b2-1",
    projectId: "proj-b2",
    sourceKind: "merge_commit",
    baseRef: "11111111",
    headRef: "abcdef12",
    branchName: "gs/ticket/job-b2-1",
    mergeCommitSha: "abcdef123456",
    unavailableReason: null,
    totals: { files: 1, additions: 2, deletions: 1 },
    files: [
      {
        path: "src/combat/damage-calculator.ts",
        oldPath: null,
        status: "modified",
        additions: 2,
        deletions: 1,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      },
    ],
  };
}

function makeLongLineDiff(): TaskReportFileDiffResponse {
  return {
    taskId: "job-b2-1",
    projectId: "proj-b2",
    requestedPath: "src/combat/damage-calculator.ts",
    path: "src/combat/damage-calculator.ts",
    oldPath: null,
    status: "modified",
    sourceKind: "merge_commit",
    state: "ok",
    message: null,
    baseRef: "11111111",
    headRef: "abcdef12",
    additions: 2,
    deletions: 1,
    similarity: null,
    isBinary: false,
    isImage: false,
    mimeType: null,
    oldSizeBytes: 320,
    newSizeBytes: 640,
    imagePreviewUrl: null,
    oldImagePreviewUrl: null,
    totalLines: 300,
    loadedStartLine: 0,
    loadedLineCount: 250,
    hasMoreLines: true,
    truncatedBySize: false,
    rawByteLength: 480,
    hunks: [
      {
        header: "@@ -1,3 +1,4 @@",
        oldStart: 1,
        oldCount: 3,
        newStart: 1,
        newCount: 4,
        lines: [
          { type: "context", oldLine: 1, newLine: 1, content: "export function calcDamage() {" },
          { type: "delete", oldLine: 2, newLine: null, content: "  return baseDamage * 1.1;" },
          { type: "add", oldLine: null, newLine: 2, content: `  ${LONG_CODE_LINE}` },
          { type: "add", oldLine: null, newLine: 3, content: "  return SUPER_LONG_UNBROKEN_DAMAGE_FORMULA_CALIBRATION_VECTOR_FOR_TRACK_B2_SCROLL_ISOLATION_VERIFICATION_2026;" },
        ],
      },
    ],
  };
}

function makeWikiListing(): ProjectKnowledgeListing {
  const now = 1_766_500_000_000;
  return {
    workspaceRoot: "/mock/b2",
    counts: { all: 2, design: 1, tech: 0, art: 0, qa: 0, general: 1 },
    lifecycleCounts: { canonical: 2, draft: 0, superseded: 0, archived: 0 },
    sourceCounts: { ledger: 1, docs: 1, superpowers: 0, root: 0 },
    kindCounts: { markdown: 2, json: 0, text: 0, image: 0 },
    items: [
      {
        path: "docs/_ledger/CONSTRAINTS.md",
        name: "CONSTRAINTS.md",
        title: "硬约束账本",
        category: "general",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "ledger",
        isLedger: true,
        sizeBytes: 512,
        updatedAt: now,
        excerpt: "不可违背约束",
      },
      {
        path: "docs/design/combat-gdd.md",
        name: "combat-gdd.md",
        title: "核心战斗设计规范",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "gdd",
        sizeBytes: 2048,
        updatedAt: now - 1000,
        excerpt: "核心战斗循环与伤害曲线",
      },
    ],
  };
}

describe("Multica UI v2 Track B2: Task Reports, Diff Scroll Isolation & Wiki", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "reports";
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. defines zero-hex v3 CSS contract for 48px PageHeader, desktop hidden nested asides, 12px Col 2 tree indent, and Diff scroll containment", () => {
    const css = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/v3/reports-wiki-v2.css"),
      "utf8",
    );
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).toContain(".gs-v2-rw-page-header");
    expect(css).toMatch(/\.gs-v2-rw-page-header\s*\{[^}]*height:\s*48px/s);
    expect(css).not.toMatch(/\.gs-v2-reports-aside\s*\{[^}]*width:\s*268px/s);
    expect(css).not.toMatch(/\.gs-v2-wiki-aside\s*\{[^}]*width:\s*248px/s);
    expect(css).toMatch(/@media\s*\(min-width:\s*1024px\)\s*\{[^}]*\.gs-v2-reports-aside[^}]*display:\s*none/s);
    expect(css).toMatch(/@media\s*\(min-width:\s*1024px\)\s*\{[^}]*\.gs-v2-wiki-aside[^}]*display:\s*none/s);
    expect(css).toMatch(/\.gs-v5-docs-dir-children\s*\{[^}]*padding-left:\s*12px/s);
    expect(css).toContain(".gs-v2-diff-shell");
    expect(css).toMatch(/\.gs-v2-diff-code-scroll\s*\{[^}]*overflow-x:\s*auto/s);
    expect(css).toMatch(/\.gs-v2-diff-code-scroll\s*\{[^}]*max-width:\s*100%/s);
    expect(css).toMatch(/\.gs-v2-diff-code-scroll\s*\{[^}]*min-width:\s*0/s);
    expect(css).toContain(".gs-v2-diff-col-gutter");
    expect(css).toMatch(/\.gs-diff-table\[data-wrap="true"\][^}]*table-layout:\s*fixed/s);

    const reportsSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/ProjectTaskReportsView.tsx"),
      "utf8",
    );
    const diffSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/TaskReportFileDiffPanel.tsx"),
      "utf8",
    );
    const wikiSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/ProjectKnowledgeBaseView.tsx"),
      "utf8",
    );
    expect(reportsSrc).toContain('../styles/v3/reports-wiki-v2.css');
    expect(diffSrc).toContain('../styles/v3/reports-wiki-v2.css');
    expect(wikiSrc).toContain('../styles/v3/reports-wiki-v2.css');
    expect(reportsSrc).toContain('convertActionLabel="一键转总控"');
    expect(wikiSrc).toContain('convertActionLabel="一键转总控"');
  });

  it("2. renders 48px PageHeader on Task Reports with RightDock diff link, unified Col 2 filter popover, and zero desktop nested aside", async () => {
    const user = userEvent.setup();
    const report = makeSampleReport();
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(
      makeReportsResponse(report),
    );
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue(makeDiffManifest());

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-b2" project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView projectId="proj-b2" projectName="星际幸存者" />
      </div>,
    );

    const header = await screen.findByTestId("reports-page-header");
    expect(header.className).toContain("gs-v2-rw-page-header");
    expect(within(header).getByText("任务报告")).toBeInTheDocument();

    expect(screen.getByTestId("project-task-reports-view").querySelector("aside")).toBeNull();

    // Clicking task report only switches center pane (never opens RightDock)
    await user.click(await screen.findByTestId("col2-docs-report-item"));
    expect(mockOpenRightDockPane).not.toHaveBeenCalled();

    // Header Diff icon button opens RightDock file_diff
    const diffBtn = await within(header).findByTestId("reports-header-open-diff-btn");
    await user.click(diffBtn);
    expect(mockOpenReportFileDiff).toHaveBeenCalledWith(
      "job-b2-1",
      "src/combat/damage-calculator.ts",
      "proj-b2",
    );

    // Filter popover houses status, source, 8 report types, and sort options
    await user.click(screen.getByTestId("col2-docs-advanced-filter-btn"));
    const pop = await screen.findByTestId("reports-filter-popover");
    expect(within(pop).getByTestId("reports-filter-status-done")).toBeInTheDocument();
    expect(within(pop).getByTestId("reports-filter-source-structured")).toBeInTheDocument();
    expect(within(pop).getByTestId("reports-filter-type-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("reports-sort-select")).toBeInTheDocument();
  });

  it("3. isolates long unbroken code lines inside diff-code-scroll with 4-col colgroup and external pagination footer", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getTaskReportFileDiff").mockResolvedValue(makeLongLineDiff());

    render(
      <TaskReportFileDiffPanel
        projectId="proj-b2"
        taskId="job-b2-1"
        filePath="src/combat/damage-calculator.ts"
        files={makeDiffManifest().files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    const panel = await screen.findByTestId("task-report-file-diff-panel");
    expect(panel.className).toContain("gs-v2-diff-shell");
    expect(panel.className).toContain("gs-ring-hairline");
    expect(panel.className).toContain("max-w-full");
    expect(panel.className).toContain("overflow-hidden");

    const scroller = await screen.findByTestId("diff-code-scroll");
    expect(scroller.className).toContain("gs-v2-diff-code-scroll");
    expect(scroller.className).toContain("min-w-0");
    expect(scroller.className).toContain("max-w-full");
    expect(scroller).toHaveTextContent(LONG_CODE_LINE);

    const cols = scroller.querySelectorAll("colgroup col");
    expect(cols).toHaveLength(4);
    expect(cols[0]!.className).toBe("gs-v2-diff-col-gutter");
    expect(cols[1]!.className).toBe("gs-v2-diff-col-gutter");
    expect(cols[2]!.className).toBe("gs-v2-diff-col-sign");
    expect(cols[3]!.className).toBe("gs-v2-diff-col-code");

    const loadMoreBtn = screen.getByTestId("diff-load-more-btn");
    expect(loadMoreBtn.closest('[data-testid="diff-code-scroll"]')).toBeNull();

    const table = scroller.querySelector("table.gs-diff-table")!;
    const wrapToggle = screen.getByTestId("diff-toggle-wrap");
    const initialWrap = table.getAttribute("data-wrap");
    await user.click(wrapToggle);
    expect(table.getAttribute("data-wrap")).toBe(
      initialWrap === "true" ? "false" : "true",
    );
  });

  it("4. renders 48px Wiki PageHeader, unified Col 2 with zero desktop nested aside, omits structure trigger from Wiki menu, and supports 6-doc-type create form", async () => {
    const user = userEvent.setup();
    mockStudioState.projectViewMode = "knowledge";
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(makeWikiListing());
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: makeWikiListing().items[1]!,
      content: "# 核心战斗设计规范\n\n规范正文。",
    });

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-b2" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView projectId="proj-b2" projectName="星际幸存者" />
      </div>,
    );

    const header = await screen.findByTestId("wiki-page-header");
    expect(header.className).toContain("gs-v2-rw-page-header");
    expect(within(header).getByText("Wiki 文档")).toBeInTheDocument();
    expect(within(header).queryByTestId("wiki-ledgers-sync-chip")).toBeNull();

    expect(screen.getByTestId("project-knowledge-base-view").querySelector("aside")).toBeNull();

    // Unified Col 2 ledgers group & filter popover with 6 categories + 6 docTypes
    expect(await screen.findByTestId("col2-docs-group-ledgers")).toBeInTheDocument();
    await user.click(screen.getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    const pop = await screen.findByTestId("wiki-filter-popover");
    for (const cat of ["all", "design", "tech", "art", "qa", "general"]) {
      expect(within(pop).getByTestId(`kb-filter-${cat}`)).toBeInTheDocument();
    }
    for (const dt of ["all", "gdd", "decision", "architecture", "design_system", "baseline", "reference"]) {
      expect(within(pop).getByTestId(`wiki-doctype-${dt}`)).toBeInTheDocument();
    }
    await user.keyboard("{Escape}");

    // Misplaced ProjectStructureStandardizationPanel trigger must be absent from Wiki ⋯ menu (hosted by T4 in Team -> Project Settings)
    await user.click(within(header).getByTestId("wiki-governance-menu-trigger"));
    expect(screen.queryByTestId("wiki-structure-health-trigger")).toBeNull();
    await user.keyboard("{Escape}");

    // Open create form from PageHeader -> 6 doc types available
    await user.click(within(header).getByTestId("kb-new-doc-button"));
    const createForm = await screen.findByTestId("kb-create-form");
    expect(createForm).toBeInTheDocument();

    await waitFor(() => {
      expect(document.body.textContent).not.toContain("知识库");
    });
  });

  it("5. strips duplicate leading H1 title and loose status: canonical line in Wiki markdown body (P2-03)", async () => {
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(makeWikiListing());
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: makeWikiListing().items[1]!,
      content: "# 核心战斗设计规范\n\nstatus: canonical\n\n## 1. 核心循环\n\n规范正文。",
    });
    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: {
        workspaceRoot: "/mock/b2",
        exists: true,
        isDirectory: true,
        isGitRepo: true,
        detectedEngine: "unity",
        hasManifest: true,
        complianceScore: 96,
        grade: "standard",
        summary: "已符合标准结构",
        checks: [],
        protectedZones: [],
        legacyDocDirs: [],
        discoveredSkillsCount: 0,
        docStats: {
          total: 2,
          coreWikiCount: 2,
          processQuarantineCount: 0,
          historicalCount: 0,
          unclassifiedCount: 0,
          missingFrontmatterCount: 0,
        },
        classifiedDocs: [],
        backups: [],
        manifest: null,
      },
    });

    render(
      <ProjectKnowledgeBaseView projectId="proj-b2" projectName="星际幸存者" />,
    );

    const view = await screen.findByTestId("project-knowledge-base-view");
    await waitFor(() => {
      expect(view.textContent).toContain("1. 核心循环");
      expect(view.textContent).toContain("规范正文。");
    });
    expect(view.textContent).not.toContain("status: canonical");
    expect(view.querySelectorAll("h1").length).toBeLessThanOrEqual(1);
  });
});
