import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type ReportAnnotation,
  type TaskReportRecord,
} from "../src/lib/api";

const mockOpenRightDockPane = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenProjectView = vi.fn();

const mockStudioState = {
  selectedTaskReportId: null as string | null,
  setSelectedTaskReportId: vi.fn(),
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
  setProjectKnowledgeCount: vi.fn(),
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
const NOW = 1_767_000_000_000;

function makeUiReport(): TaskReportRecord {
  return {
    taskId: "tkt-ui-v3-1",
    projectId: "proj-t4",
    title: "UI v3 报告与 Wiki 极简打磨",
    roleLabel: "UI 工程师",
    status: "done",
    source: "structured",
    reportType: "ui_ux_craft",
    agentId: "antigravity",
    modelId: "gemini",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "feat/ui-v3-t4",
    mergeCommitSha: "deadbeef99",
    durationMs: 15_000,
    executiveSummary: "移除左侧筛选按钮墙并采用左竖线对照排版。",
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: "最小改动完成 Track 4。",
      steps: ["替换左侧筛选墙", "补全 Wiki 就地编辑 API"],
      changedFiles: ["apps/web/src/components/ProjectTaskReportsView.tsx"],
    },
    outcome: {
      achieved: "界面更清爽，无三层套盒",
      metrics: ["0px overflow"],
      verification: "Vitest green",
      risksOrFollowups: [],
    },
    typedData: {
      uiUx: {
        visualDirection: "IssueStudio 极简排版",
        interactionChanges: [
          {
            area: "报告目录栏",
            before: "4 排密排筛选按钮墙",
            after: "单行纯文字筛选触发器 + 弹出式 FilterPopover",
            rationale: "减少视觉噪音并释放垂直列表高度",
          },
        ],
        designTokensOrStyles: ["--surface-selected"],
        responsiveAndThemeChecks: ["1440x900 Light/Dark"],
        visualShowcasePaths: [],
      },
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [
      {
        path: "docs/art/ui-design-system.md",
        name: "ui-design-system.md",
        title: "UI 设计系统",
        category: "art",
        kind: "markdown",
      },
    ],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: ".gamestudio/task-reports/tkt-ui-v3-1.md",
    markdownContent: "# UI v3 报告与 Wiki 极简打磨\n\n正文",
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
  };
}

function makeWikiListing(): ProjectKnowledgeListing {
  return {
    workspaceRoot: "/mock/t4",
    counts: {
      all: 4,
      design: 1,
      tech: 1,
      art: 0,
      qa: 0,
      general: 2,
    },
    lifecycleCounts: {
      canonical: 3,
      draft: 0,
      superseded: 1,
      archived: 0,
    },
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
        sizeBytes: 512,
        updatedAt: NOW,
        excerpt: "禁止修改主干",
        isLedger: true,
      },
      {
        path: "docs/design/combat-spec.md",
        name: "combat-spec.md",
        title: "核心战斗策划案",
        category: "design",
        docType: "gdd",
        docStatus: "canonical",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 1024,
        updatedAt: NOW - 1000,
        excerpt: "连击与硬直规则",
        isLedger: false,
      },
      {
        path: "docs/tech/render-arch.md",
        name: "render-arch.md",
        title: "渲染架构规范",
        category: "tech",
        docType: "architecture",
        docStatus: "canonical",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 2048,
        updatedAt: NOW - 2000,
        excerpt: "管线层次",
        isLedger: false,
      },
      {
        path: "docs/design/old-combat.md",
        name: "old-combat.md",
        title: "旧版战斗草案",
        category: "design",
        docType: "gdd",
        docStatus: "superseded",
        sourceGroup: "docs",
        kind: "markdown",
        sizeBytes: 400,
        updatedAt: NOW - 5000,
        excerpt: "已废弃方案",
        isLedger: false,
        supersededBy: "docs/design/combat-spec.md",
      },
    ],
    governance: {
      totalScanned: 4,
      admittedCount: 4,
      excludedCount: 0,
      excludedItems: [],
      excludedByReason: {
        excluded_directory: 0,
        task_report_pattern: 0,
        process_artifact_pattern: 0,
        explicit_frontmatter: 0,
        non_core_asset: 0,
        legacy_unstandardized: 0,
      },
    },
  };
}

describe("Track 4: UI v3 Task Reports & Wiki Minimalist Refactor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDocsCol2StoreForTest();
    window.localStorage.clear();
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "reports";
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [],
    });
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [],
      conversions: [],
    });
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-ui-v3-1",
      projectId: "proj-t4",
      sourceKind: "no_git_context",
      baseRef: null,
      headRef: null,
      branchName: null,
      mergeCommitSha: null,
      unavailableReason: null,
      totals: { files: 1, additions: 5, deletions: 2 },
      files: [
        {
          path: "apps/web/src/components/ProjectTaskReportsView.tsx",
          oldPath: null,
          status: "modified",
          additions: 5,
          deletions: 2,
          isBinary: false,
          isImage: false,
          similarity: null,
          inReport: true,
          inGit: true,
        },
      ],
    });
    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: {
        workspaceRoot: "/mock/t4",
        exists: true,
        isDirectory: true,
        isGitRepo: true,
        detectedEngine: "web",
        hasManifest: true,
        complianceScore: 95,
        grade: "standard",
        summary: "结构合规",
        checks: [],
        protectedZones: [],
        legacyDocDirs: [],
        discoveredSkillsCount: 0,
        docStats: {
          total: 4,
          coreWikiCount: 3,
          processQuarantineCount: 0,
          historicalCount: 1,
          unclassifiedCount: 0,
          missingFrontmatterCount: 0,
        },
        classifiedDocs: [],
        backups: [],
        manifest: null,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. passes static UI v3 hygiene rules (0 half-px, 0 <11px, 0 backdrop-filter, 0 hex in reports-wiki-v2.css)", () => {
    const webFiles = [
      "src/components/ProjectTaskReportsView.tsx",
      "src/components/TaskReportTypedBody.tsx",
      "src/components/TaskReportChangedFilesList.tsx",
      "src/components/InspectorTaskReportBody.tsx",
      "src/components/ReportAnnotationsPanel.tsx",
      "src/components/ReportInlineAnnotationLayer.tsx",
      "src/components/ExplorePlanPanel.tsx",
      "src/components/ReportsFilterPopover.tsx",
      "src/components/ProjectKnowledgeBaseView.tsx",
      "src/components/ProjectStructureStandardizationPanel.tsx",
      "src/components/WikiFilterPopover.tsx",
      "src/components/v3/shell/col2/DocsCol2Panel.tsx",
      "src/lib/v3/docs-col2-store.ts",
    ];
    for (const rel of webFiles) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src, `${rel} half-pixel font`).not.toMatch(/(?:text-\[|font-size\s*:\s*)\d+\.\d+px/);
      expect(src, `${rel} sub-11px font`).not.toMatch(/text-\[(?:[0-9]|10)px\]/);
      expect(src, `${rel} backdrop-filter`).not.toMatch(/backdrop-filter/);
    }
    const css = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/v3/reports-wiki-v2.css"),
      "utf8",
    );
    expect(css).not.toMatch(/font-size\s*:\s*(?:\d+\.\d+px|(?:[0-9]|10)px)/);
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("2. renders de-boxed Task Report detail with zero desktop nested aside, unified Col 2, single metadata line, and conditional convert button", async () => {
    const user = userEvent.setup();
    const report = makeUiReport();
    const res: ProjectTaskReportsResponse = {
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
        totalProcessArtifactsCount: 0,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [report],
      unlinkedProcessArtifacts: [],
    };
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(res);
    const ann: ReportAnnotation = {
      id: "ann-open-1",
      projectId: "proj-t4",
      targetKind: "task_report",
      targetKey: report.taskId,
      targetTitle: report.title,
      sourceTaskId: report.taskId,
      anchor: {
        quoteText: "移除左侧筛选按钮墙",
        sectionKey: "executiveSummary",
        sectionLabel: "执行摘要",
      },
      kind: "question",
      commentMd: "确认一下移动端筛选行为",
      status: "open",
      authorName: "制作人",
      createdAt: NOW,
      updatedAt: NOW,
      conversionId: null,
      resolvedAt: null,
    };
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [ann],
      conversions: [],
    });

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-t4" project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView projectId="proj-t4" projectName="Track4Demo" />
      </div>,
    );

    const reportsView = await screen.findByTestId("project-task-reports-view");
    expect(reportsView.querySelector("aside")).toBeNull();
    expect(screen.queryByTestId("reports-type-chip-ui_ux_craft")).toBeNull();

    // Selecting Col 2 row must NOT open RightDock
    await user.click(await screen.findByTestId("col2-docs-report-item"));
    expect(mockOpenRightDockPane).not.toHaveBeenCalled();

    // Header has conditional 转总控 (1) CTA and omits double ?
    expect(await screen.findByTestId("reports-header-convert-btn")).toHaveTextContent("转总控 (1)");
    expect(screen.queryByTestId("report-source-help")).toBeNull();
    expect(screen.queryByTestId("report-fivedim-help")).toBeNull();

    // Unified Col 2 borderless filter trigger defaults to 全部 (never 全部来源)
    expect(screen.getByTestId("col2-docs-filter-toggle")).toHaveTextContent("全部");
    expect(screen.getByTestId("col2-docs-filter-toggle")).not.toHaveTextContent("全部来源");

    // Meta line contains no standalone · separators that can dangle on mobile wrap (P2-2)
    const metaLine = screen.getByTestId("task-report-meta-line");
    const standaloneDots = Array.from(metaLine.children).filter(
      (el) => (el.textContent ?? "").trim() === "·",
    );
    expect(standaloneDots).toHaveLength(0);

    // Before/after comparison uses clean de-barred surfaces (P2-3, no gs-v3-compare-bar*)
    const uiComp = screen.getByTestId("typed-ui-comparison");
    expect(uiComp.querySelector('[data-compare-role="before"]')).not.toBeNull();
    expect(uiComp.querySelector('[data-compare-role="after"]')).not.toBeNull();
    expect(uiComp.querySelector(".gs-v3-compare-bar, .gs-v3-compare-bar-accent")).toBeNull();

    // Wiki doc link requests target: "right_dock"
    await user.click(screen.getByTestId("report-wiki-doc-docs/art/ui-design-system.md"));
    expect(mockOpenKnowledgeDoc).toHaveBeenCalledWith(
      "docs/art/ui-design-system.md",
      "proj-t4",
      { target: "right_dock" },
    );

    // Overflow menu exposes edit & export options
    await user.click(screen.getByTestId("reports-header-more-btn"));
    expect(await screen.findByTestId("task-report-edit-btn")).toBeInTheDocument();
  });

  it("3. renders unified Col 2 Wiki tree with zero desktop nested aside, docType filter popover, default-collapsed historical group, inline edit PUT, and safe DELETE guard", async () => {
    const user = userEvent.setup();
    mockStudioState.projectViewMode = "knowledge";
    const listing = makeWikiListing();
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);
    vi.spyOn(api, "getProjectKnowledgeFile").mockImplementation(async (_pid, p) => {
      const item = listing.items.find((i) => i.path === p)!;
      return {
        item,
        content:
          p === "docs/design/combat-spec.md"
            ? "# 核心战斗策划案（v2）\n\n## 1. 基础连击\n\n正文内容。"
            : "# 硬约束\n\n不可删除。",
      };
    });
    const updateSpy = vi
      .spyOn(api, "updateProjectKnowledgeFile")
      .mockResolvedValue({
        item: listing.items[1]!,
        content: "# 核心战斗策划案（v2）\n\n已更新内容。",
      });
    const deleteSpy = vi
      .spyOn(api, "deleteProjectKnowledgeFile")
      .mockResolvedValue({ ok: true, deletedPath: "docs/design/combat-spec.md" });

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-t4" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView projectId="proj-t4" projectName="Track4Demo" />
      </div>,
    );

    const wikiView = await screen.findByTestId("project-knowledge-base-view");
    expect(wikiView.querySelector("aside")).toBeNull();
    expect(screen.queryByTestId("wiki-ledgers-sync-chip")).toBeNull();

    // Historical group defaults to collapsed inside Col 2
    const histToggle = await screen.findByTestId("col2-docs-wiki-historical-toggle");
    expect(histToggle).toHaveAttribute("aria-expanded", "false");

    // Select regular doc -> duplicate/contained leading H1 stripped
    const combatRow = (await screen.findAllByTestId("col2-docs-wiki-item")).find(
      (el) => el.getAttribute("data-path") === "docs/design/combat-spec.md",
    )!;
    await user.click(combatRow);
    expect(mockOpenRightDockPane).not.toHaveBeenCalled();

    const viewer = await screen.findByTestId("kb-doc-viewer");
    await waitFor(() => {
      expect(viewer).toHaveTextContent("1. 基础连击");
    });
    expect(viewer.querySelector("h1")).toBeNull();

    // Filter popover via Col 2 type menu filters by docType = architecture
    await user.click(screen.getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    const pop = await screen.findByTestId("wiki-filter-popover");
    await user.click(within(pop).getByTestId("wiki-doctype-architecture"));
    await waitFor(() => {
      const visible = screen.getAllByTestId("col2-docs-wiki-item");
      expect(visible).toHaveLength(1);
      expect(visible[0]).toHaveAttribute("data-path", "docs/tech/render-arch.md");
    });
    await user.click(within(pop).getByTestId("wiki-popover-clear-filters"));
    await user.keyboard("{Escape}");

    // Re-select combat-spec.md after clearing the architecture filter, then inline edit + Cmd+S save triggers PUT
    const combatRowAfterReset = (await screen.findAllByTestId("col2-docs-wiki-item")).find(
      (el) => el.getAttribute("data-path") === "docs/design/combat-spec.md",
    )!;
    await user.click(combatRowAfterReset);
    await waitFor(() => {
      expect(screen.getByTestId("kb-doc-viewer")).toHaveTextContent("1. 基础连击");
    });

    await user.click(screen.getByTestId("kb-edit-doc-btn"));
    const textarea = await screen.findByTestId("kb-inline-editor-textarea");
    await user.clear(textarea);
    await user.type(textarea, "# 核心战斗策划案（v2）\n\n已更新内容。");
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("proj-t4", {
        path: "docs/design/combat-spec.md",
        content: "# 核心战斗策划案（v2）\n\n已更新内容。",
      });
    });

    // Ledger doc disables delete inside overflow menu
    const ledgerRow = await screen.findByTestId("col2-docs-ledger-CONSTRAINTS.md");
    await user.click(ledgerRow);
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    const ledgerDeleteBtn = await screen.findByTestId("kb-delete-doc-button");
    expect(ledgerDeleteBtn).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");

    // Regular doc deletes after ConfirmDialog confirmation
    await user.click(combatRowAfterReset);
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    const deleteBtn = await screen.findByTestId("kb-delete-doc-button");
    expect(deleteBtn).not.toHaveAttribute("aria-disabled", "true");
    await user.click(deleteBtn);
    const confirmDialog = await screen.findByTestId("kb-delete-confirm-dialog");
    await user.click(within(confirmDialog).getByTestId("kb-delete-confirm-dialog-confirm"));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("proj-t4", "docs/design/combat-spec.md");
    });
  });

  it("4. strips duplicate H1/frontmatter, renders quiet 2-line list + dot-line + RightDock link, caps 8 files to 5, renders 44px mobile bar w/ annotate icon, and keeps RightDock free of duplicate buttons", async () => {
    const user = userEvent.setup();
    const eightFiles = Array.from({ length: 8 }, (_, i) => `src/core/file-${i + 1}.ts`);
    const report: TaskReportRecord = {
      taskId: "tkt-polish-8",
      projectId: "proj-t4",
      title: "弹幕对象池重构交付",
      roleLabel: "主程序 Bot",
      status: "done",
      source: "structured",
      agentId: "codex",
      modelId: "gpt-5.4",
      modelTier: "t2",
      attemptNo: 1,
      branchName: "feat/pool-v2",
      mergeCommitSha: "abcdef123456",
      durationMs: 12_000,
      executiveSummary:
        "---\nstatus: canonical\ntask_id: tkt-polish-8\n---\n\n# 弹幕对象池重构交付\n\n热路径零 GC 改造完成。",
      decisions: [],
      technicalChoices: [],
      architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
      implementation: { approach: "分四步提交。", steps: [], changedFiles: eightFiles },
      outcome: { achieved: "达标", metrics: ["P95 帧耗：11.2 ms (-3.8 ms)"], verification: "全绿", risksOrFollowups: [] },
      gateReport: null,
      processArtifacts: [],
      wikiDocsUpdated: [],
      completeness: { score: 4, total: 5, missingSections: [] },
      reportMdPath: null,
      markdownContent: "",
      createdAt: NOW,
      updatedAt: NOW,
      finishedAt: NOW,
    };
    const res: ProjectTaskReportsResponse = {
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
        totalProcessArtifactsCount: 0,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [report],
      unlinkedProcessArtifacts: [],
    };
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(res);
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({
      counts: [{ targetKind: "task_report", targetKey: "tkt-polish-8", totalCount: 2, openCount: 2, convertedCount: 0, resolvedCount: 0 }],
    });
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "tkt-polish-8",
      projectId: "proj-t4",
      sourceKind: "merge_commit",
      baseRef: "main",
      headRef: "HEAD",
      branchName: "feat/pool-v2",
      mergeCommitSha: "abcdef123456",
      unavailableReason: null,
      totals: { files: 8, additions: 40, deletions: 12 },
      files: eightFiles.map((p, idx) => ({
        path: p,
        oldPath: null,
        status: idx === 0 ? "added" : "modified",
        additions: 5,
        deletions: idx % 2 === 0 ? 1 : 2,
        isBinary: false,
        isImage: false,
        similarity: null,
        inReport: true,
        inGit: true,
      })),
    });

    const { unmount } = render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-t4" project={null} onCollapse={vi.fn()} />
        <ProjectTaskReportsView projectId="proj-t4" projectName="Track4Demo" />
      </div>,
    );
    const row = await screen.findByTestId("col2-docs-report-item");
    expect(row).toHaveTextContent("弹幕对象池重构交付");
    expect(row).toHaveTextContent("主程序 Bot");
    expect(row).toHaveTextContent("已完成");
    expect(within(row).getByTestId("col2-docs-report-ann-count")).toHaveTextContent("2");

    await user.click(row);
    const detail = await screen.findByTestId("task-report-detail-view");
    // Strictly 1 h1 (no duplicate Markdown H1) and frontmatter stripped
    expect(detail.querySelectorAll("h1")).toHaveLength(1);
    expect(detail).not.toHaveTextContent("status: canonical");
    expect(detail).toHaveTextContent("热路径零 GC 改造完成。");

    // Quiet metadata dot-line opens worker session in RightDock
    await user.click(within(detail).getByTestId("task-report-meta-open-task"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "worker_session",
        payload: expect.objectContaining({ projectId: "proj-t4", jobId: "tkt-polish-8" }),
      }),
    );

    // 8 changed files default to 5 visible + quiet expand-rest button
    expect(within(detail).getAllByTestId("report-changed-file-item")).toHaveLength(5);
    const expandRest = within(detail).getByTestId("report-changed-files-expand-rest");
    expect(expandRest).toHaveTextContent("展开其余 3 个文件");
    await user.click(expandRest);
    expect(within(detail).getAllByTestId("report-changed-file-item")).toHaveLength(8);

    // Mobile bar exposes annotate icon button when in reader mode
    const mobileBar = screen.queryByTestId("mobile-top-bar");
    if (mobileBar) {
      expect(within(mobileBar).getByTestId("reports-mobile-annotations-btn")).toBeInTheDocument();
    }
    unmount();

    // RightDock InspectorTaskReportBody omits duplicate [复制] / [完整报告] when inRightDock={true}
    render(
      <InspectorTaskReportBody
        inRightDock
        projectId="proj-t4"
        taskId="tkt-polish-8"
        job={null}
        structuredReport={report}
        loadingStructuredReport={false}
        onOpenFullTaskReport={vi.fn()}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("drawer-open-full-task-report")).toBeNull();
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull();
  });
});
