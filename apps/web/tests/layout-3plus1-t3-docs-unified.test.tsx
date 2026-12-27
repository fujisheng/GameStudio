import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorePlan } from "@gamestudio/protocol";
import { useRef } from "react";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { WikiFilterPopover } from "../src/components/WikiFilterPopover";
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
  resetDocsFilters,
  selectDocsWikiPath,
  setDocsBucketFilter,
  setDocsSearchQuery,
  setDocsSort,
} from "../src/lib/v3/docs-col2-store";
import { DEFAULT_WIKI_FILTERS } from "../src/lib/wiki-filters";

const mockOpenRightDockPane = vi.fn();
const mockOpenReportFileDiff = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenTaskReport = vi.fn();
const mockOpenCreativeReport = vi.fn();
const mockOpenProjectView = vi.fn();
const mockSetSelectedTaskReportId = vi.fn();
const mockSetSelectedCreativePlanId = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();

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

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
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
    counts: { all: 7, design: 2, tech: 1, art: 2, qa: 0, general: 2 },
    lifecycleCounts: { canonical: 6, draft: 0, superseded: 1, archived: 0 },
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
        path: "DESIGN.md",
        name: "DESIGN.md",
        title: "视觉设计合约 DESIGN.md",
        category: "art",
        docType: "design_system",
        docStatus: "canonical",
        sourceGroup: "root",
        kind: "markdown",
        sizeBytes: 1800,
        updatedAt: NOW - 2500,
        excerpt: "色彩与排版合约",
        isLedger: false,
      },
      {
        path: "AGENTS.md",
        name: "AGENTS.md",
        title: "项目开发规范",
        category: "general",
        docType: "baseline",
        docStatus: "canonical",
        sourceGroup: "root",
        kind: "markdown",
        sizeBytes: 1400,
        updatedAt: NOW - 2200,
        excerpt: "研发硬约束",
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
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "knowledge";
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

  it("1. docs-col2-store preserves referential snapshot stability, per-project isolation, recommended sort, nonces, and mount ref-count", () => {
    const snapA1 = getDocsCol2Snapshot("proj-a");
    const snapA2 = getDocsCol2Snapshot("proj-a");
    expect(snapA1).toBe(snapA2);
    expect(snapA1.docsBucketFilter).toBe("active");
    expect(snapA1.docsSort).toBe("recommended");

    setDocsSearchQuery("proj-a", "连招");
    setDocsBucketFilter("proj-a", "art");
    setDocsSort("proj-a", "title_asc");
    selectDocsWikiPath("proj-a", "docs/design/combat-core.md");
    bumpDocsDataVersion("proj-a");

    const snapAAfter = getDocsCol2Snapshot("proj-a");
    const snapB = getDocsCol2Snapshot("proj-b");
    expect(snapAAfter.searchQuery).toBe("连招");
    expect(snapAAfter.docsBucketFilter).toBe("art");
    expect(snapAAfter.docsSort).toBe("title_asc");
    expect(snapAAfter.wikiSelectionNonce).toBe(1);
    expect(snapAAfter.dataVersion).toBe(1);
    expect(snapB.searchQuery).toBe("");
    expect(snapB.docsBucketFilter).toBe("active");
    expect(snapB.docsSort).toBe("recommended");
    expect(snapB.wikiSelectionNonce).toBe(0);

    resetDocsFilters("proj-a");
    expect(getDocsCol2Snapshot("proj-a").docsBucketFilter).toBe("active");
    expect(getDocsCol2Snapshot("proj-a").docsSort).toBe("recommended");
    expect(getDocsCol2Snapshot("proj-a").searchQuery).toBe("");

    const dispose1 = markDocsCol2Mounted();
    const dispose2 = markDocsCol2Mounted();
    dispose1();
    dispose2();
  });

  it("2. DocsCol2Panel renders purified 5+1 semantic groups, zero reports/rollup/creative/archives, single dropdown, recommended sort cycle, and shield-check governance dialog", async () => {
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
    expect(within(panel).getByTestId("wiki-governance-toggle")).toBeInTheDocument();
    expect(within(panel).getByTestId("sidebar-collapse-button")).toBeInTheDocument();

    // No duplicate bucket filter dropdown, dual-layer [sliders] button, or task report / rollup / creative / archive groups
    expect(within(panel).queryByTestId("col2-docs-filter-toggle")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-advanced-filter-btn")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-group-reports")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-group-creative")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-group-archives")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-report-item")).toBeNull();
    expect(within(panel).queryByTestId("project-view-tab-reports")).toBeNull();

    // ALL 6 collapsible buckets (including 核心三账本 and Historical) default to collapsed when no doc is active
    const ledgers = await within(panel).findByTestId("col2-docs-group-ledgers");
    const ledgersToggle = within(ledgers).getByTestId("col2-docs-group-ledgers-toggle");
    expect(ledgersToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(ledgers).getByTestId("col2-ledgers-refresh-btn")).toBeInTheDocument();
    expect(within(panel).queryByTestId("col2-docs-ledger-CONSTRAINTS.md")).toBeNull();

    expect(await within(panel).findByTestId("col2-docs-group-standards")).toHaveTextContent("硬约束与规范");
    expect(within(panel).getByTestId("col2-docs-group-standards-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(await within(panel).findByTestId("col2-docs-group-architecture")).toHaveTextContent("架构设计");
    expect(within(panel).getByTestId("col2-docs-group-architecture-toggle")).toHaveAttribute("aria-expanded", "false");
    const artGroup = await within(panel).findByTestId("col2-docs-group-art");
    expect(artGroup).toHaveTextContent("美术与视觉风格");
    expect(within(artGroup).getByTestId("col2-docs-group-art-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(await within(panel).findByTestId("col2-docs-group-design")).toHaveTextContent("玩法与策划文档");
    expect(within(panel).getByTestId("col2-docs-group-design-toggle")).toHaveAttribute("aria-expanded", "false");
    const histToggle = await within(panel).findByTestId("col2-docs-wiki-historical-toggle");
    expect(histToggle).toHaveAttribute("aria-expanded", "false");

    // Expanding 核心三账本 and 美术与视觉风格 reveals their rows cleanly
    await user.click(ledgersToggle);
    expect(within(ledgers).getByTestId("col2-docs-ledger-CONSTRAINTS.md")).toBeInTheDocument();
    expect(within(ledgers).getByTestId("col2-docs-ledger-REPO_MAP.md")).toBeInTheDocument();
    expect(within(ledgers).getByTestId("col2-docs-ledger-STATE_DIGEST.md")).toBeInTheDocument();

    await user.click(within(artGroup).getByTestId("col2-docs-group-art-toggle"));
    expect(within(artGroup).getByText("视觉设计合约 DESIGN.md")).toBeInTheDocument();

    // Slot 1 [shield-check] hosts governance dialog with amber dot for excluded items
    const govToggle = within(panel).getByTestId("wiki-governance-toggle");
    expect(govToggle.querySelector('[data-dot-tone="warning"]')).not.toBeNull();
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

    // Header sort icon cycles recommended -> updated_desc -> title_asc -> recommended
    const sortBtn = within(panel).getByTestId("col2-docs-sort-toggle");
    expect(sortBtn).toHaveAttribute("data-sort", "recommended");
    await user.click(sortBtn);
    expect(sortBtn).toHaveAttribute("data-sort", "updated_desc");
    await user.click(sortBtn);
    expect(sortBtn).toHaveAttribute("data-sort", "title_asc");
    await user.click(sortBtn);
    expect(sortBtn).toHaveAttribute("data-sort", "recommended");

    // Slot 2 `/` search auto-expands matching buckets and hides non-matching 0-doc buckets
    const searchInput = within(panel).getByTestId("col2-search-input");
    await user.type(searchInput, "帧同步");
    await waitFor(() => {
      const visibleWiki = within(panel).getAllByTestId("col2-docs-wiki-item");
      expect(visibleWiki).toHaveLength(1);
      expect(visibleWiki[0]).toHaveAttribute("data-path", "docs/tech/net-sync.md");
      expect(within(panel).queryByTestId("col2-docs-group-ledgers")).toBeNull();
      expect(within(panel).queryByTestId("col2-docs-group-art")).toBeNull();
    });

    // No duplicate segment switcher bar
    expect(within(panel).queryByTestId("col2-docs-seg-all")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-seg-wiki")).toBeNull();
    expect(within(panel).queryByTestId("col2-docs-seg-reports")).toBeNull();
  });

  it("3. desktop Wiki converges PageHeader (#4 P0), moves download into ⋯ menu, deduplicates + New when Col 2 mounted, and replaces disabled lock button with meta hint", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "deleteProjectKnowledgeFile").mockRejectedValue(
      new Error("403 PROTECTED_LEDGER_FILE"),
    );

    render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-docs-t3" project={null} onCollapse={vi.fn()} />
        <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="T3Demo" />
      </div>,
    );

    const wikiView = await screen.findByTestId("project-knowledge-base-view");
    const header = await screen.findByTestId("wiki-page-header");
    expect(wikiView.querySelector("aside")).toBeNull();

    // #4 P0: disabled lock button removed, download moved to ⋯, + 新建 deduplicated while Col 2 is mounted
    expect(within(header).queryByTestId("kb-ledger-lock-btn")).toBeNull();
    expect(within(header).queryByTestId("kb-download-doc-btn")).toBeNull();
    expect(within(header).queryByTestId("kb-new-doc-button")).toBeNull();

    // Selecting ledger (after expanding 核心三账本) displays quiet protection hint in meta line under title
    await user.click(await screen.findByTestId("col2-docs-group-ledgers-toggle"));
    await user.click(await screen.findByTestId("col2-docs-ledger-CONSTRAINTS.md"));
    await waitFor(() => {
      expect(screen.getByTestId("kb-ledger-protected-hint")).toHaveTextContent("核心账本受保护");
    });
    expect(within(header).queryByTestId("kb-ledger-lock-btn")).toBeNull();

    // Wiki image doc opens RightDock image_viewer (expand Art bucket first)
    await user.click(await screen.findByTestId("col2-docs-group-art-toggle"));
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

    // Select regular doc -> Wiki ⋯ menu includes 下载文档, omits structure trigger, and keeps clear Chinese 删除文档 verb
    await user.click(
      (await screen.findAllByTestId("col2-docs-wiki-item")).find(
        (el) => el.getAttribute("data-path") === "docs/design/combat-core.md",
      )!,
    );
    await user.click(screen.getByTestId("wiki-governance-menu-trigger"));
    expect(await screen.findByTestId("kb-download-doc-btn")).toHaveTextContent("下载文档");
    expect(screen.queryByTestId("wiki-structure-health-trigger")).toBeNull();
    const deleteMenuBtn = await screen.findByTestId("kb-delete-doc-button");
    expect(deleteMenuBtn).toHaveTextContent("删除文档");
    await user.click(deleteMenuBtn);
    const confirmDialog = await screen.findByTestId("kb-delete-confirm-dialog");
    await user.click(within(confirmDialog).getByTestId("kb-delete-confirm-dialog-confirm"));
    await waitFor(() => {
      expect(document.body.textContent).toContain("核心三账本受保护，禁止删除。");
    });

    // ProjectStructureStandardizationPanel.tsx remains intact and ProjectTeamPanel calls bumpDocsDataVersion
    expect(
      fs.existsSync(
        path.join(WEB_ROOT, "src/components/ProjectStructureStandardizationPanel.tsx"),
      ),
    ).toBe(true);
    const teamPanelSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/team/ProjectTeamPanel.tsx"),
      "utf8",
    );
    expect(teamPanelSrc).toMatch(/onApplied=[\s\S]{0,120}bumpDocsDataVersion\(projectId\)/);

    // Col 2 [+ 新建] opens Wiki create form in Col 3
    await user.click(screen.getByTestId("col2-docs-add-btn"));
    expect(await screen.findByTestId("kb-create-form")).toBeInTheDocument();
  });

  it("4. preserves mobile (<1024px) purified Wiki without 任务报告 tab and keeps Reports aside intact", async () => {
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
    expect(within(wikiView).queryByTestId("mobile-docs-domain-switcher")).toBeNull();
    expect(within(wikiView).queryByTestId("mobile-docs-switch-reports")).toBeNull();
    expect(await within(wikiView).findByTestId("mobile-wiki-bucket-art")).toBeInTheDocument();
  });

  it("5. passes Style v4 hygiene across all W3 files and refactors WikiFilterPopover (#16) to StudioSelect rows", () => {
    const t3Files = [
      "src/lib/wiki-filters.ts",
      "src/lib/v3/docs-col2-store.ts",
      "src/components/v3/shell/col2/DocsCol2Panel.tsx",
      "src/components/ProjectKnowledgeBaseView.tsx",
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
    expect(col2Src).not.toContain("docsSegment");
    expect(col2Src).not.toContain("docsTypeFilter");

    // #16: WikiFilterPopover renders 6 labeled StudioSelect rows without duplicate 仅看现行 switch
    function PopoverHarness() {
      const anchorRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button ref={anchorRef} type="button">anchor</button>
          <WikiFilterPopover
            open
            anchorRef={anchorRef}
            onClose={vi.fn()}
            filters={{ ...DEFAULT_WIKI_FILTERS }}
            onUpdateFilter={vi.fn()}
            onToggleCanonicalOnly={vi.fn()}
            onReset={vi.fn()}
            categoryCounts={{ all: 5, design: 2, tech: 1, art: 1, qa: 0, general: 1 }}
            docTypeCounts={{ all: 5, gdd: 2, decision: 0, architecture: 1, design_system: 1, baseline: 1, reference: 0 }}
            statusOptionCounts={{ all: 5, active: 4, canonical: 4, draft: 0, superseded: 1, archived: 0, historical: 1 }}
            filteredCount={5}
            totalCount={5}
            filtersActive={false}
          />
        </div>
      );
    }
    const { unmount } = render(<PopoverHarness />);
    const pop = screen.getByTestId("wiki-filter-popover");
    expect(within(pop).queryByTestId("kb-canonical-only-toggle")).toBeNull();
    expect(within(pop).getByTestId("wiki-filter-category-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("wiki-filter-doctype-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("wiki-filter-status-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("wiki-filter-source-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("wiki-filter-kind-select")).toBeInTheDocument();
    expect(within(pop).getByTestId("wiki-filter-sort-select")).toBeInTheDocument();
    unmount();
  });

  it("6. enforces P3 craft regressions: mobile Wiki ledger dedupe, single bucket dropdown, annotate icon, inline editor toolbar, dashed amber underlines, and MM-DD HH:mm dates", async () => {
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
      const ledgersToggle = within(ledgersStrip).getByTestId("kb-ledgers-strip-toggle");
      expect(ledgersToggle).toHaveAttribute("aria-expanded", "false");
      await user.click(ledgersToggle);
      expect(ledgersStrip).toHaveTextContent("硬约束");

      const activeSection = await screen.findByTestId("wiki-section-active");
      const activeRows = within(activeSection).getAllByTestId("kb-doc-item");
      expect(
        activeRows.some((el) => el.getAttribute("data-path") === "docs/_ledger/CONSTRAINTS.md"),
      ).toBe(false);
      expect(
        activeRows.some((el) => el.getAttribute("data-path") === "docs/design/combat-core.md"),
      ).toBe(true);

      // Mobile removes duplicate bucket filter dropdown, keeping only the single search bar
      expect(screen.queryByTestId("wiki-filters-toggle")).toBeNull();

      // Enter mobile Wiki reader on a non-ledger doc
      const combatRow = (await screen.findByTestId("wiki-section-active"))
        .querySelector('[data-path="docs/design/combat-core.md"]') as HTMLElement;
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

    // Desktop inline editor renders calm 36px Markdown toolbar, and standalone header shows + 新建 when Col 2 unmounted
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    mockStudioState.projectViewMode = "knowledge";
    const standalone = render(
      <ProjectKnowledgeBaseView projectId="proj-docs-t3" projectName="StandaloneDemo" />,
    );
    expect(await screen.findByTestId("kb-new-doc-button")).toBeInTheDocument();
    standalone.unmount();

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
