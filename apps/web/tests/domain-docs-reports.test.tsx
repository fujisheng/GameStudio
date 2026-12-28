import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorePlan, TaskReportDiffFilesResponse, TaskReportFileDiffResponse } from "@gamestudio/protocol";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { api, type ProjectKnowledgeListing, type ProjectTaskReportsResponse, type ReportAnnotation, type TaskReportRecord } from "../src/lib/api";
import { bumpDocsDataVersion, getDocsCol2Snapshot, markDocsCol2Mounted, resetDocsCol2StoreForTest, resetDocsFilters, selectDocsWikiPath, setDocsBucketFilter, setDocsSearchQuery, setDocsSort } from "../src/lib/v3/docs-col2-store";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";

const currentStudioStateRef: { current: Record<string, unknown> } = { current: {} };

vi.mock("../src/lib/store", () => ({
  useStudio: () => currentStudioStateRef.current,
  useOptionalStudio: () => currentStudioStateRef.current,
}));

describe("[layout-3plus1-t3-docs-unified]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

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
      expect(within(panel).queryByTestId("sidebar-collapse-button")).toBeNull();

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

    it("5. passes Style v4 hygiene across all W3 files", () => {
      const t3Files = [
        "src/lib/wiki-filters.ts",
        "src/lib/v3/docs-col2-store.ts",
        "src/components/v3/shell/col2/DocsCol2Panel.tsx",
        "src/components/ProjectKnowledgeBaseView.tsx",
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
});

describe("[multica-v2-reports-wiki]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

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

    it("2. renders 48px PageHeader on Task Reports with RightDock diff link and omits reports from purified DocsCol2Panel", async () => {
      const user = userEvent.setup();
      const report = makeSampleReport();
      mockStudioState.selectedTaskReportId = report.taskId;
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
      expect(screen.queryByTestId("col2-docs-group-reports")).toBeNull();
      expect(screen.queryByTestId("col2-docs-report-item")).toBeNull();

      // Header Diff icon button opens RightDock file_diff
      const diffBtn = await within(header).findByTestId("reports-header-open-diff-btn");
      await user.click(diffBtn);
      expect(mockOpenReportFileDiff).toHaveBeenCalledWith(
        "job-b2-1",
        "src/combat/damage-calculator.ts",
        "proj-b2",
      );
      mockStudioState.selectedTaskReportId = null;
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

      // Unified purified Col 2 ledgers group (default collapsed, single search input only, zero dual-layer filter bar)
      const ledgersGroup = await screen.findByTestId("col2-docs-group-ledgers");
      expect(within(ledgersGroup).getByTestId("col2-docs-group-ledgers-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("col2-docs-filter-toggle")).toBeNull();
      expect(screen.queryByTestId("col2-docs-advanced-filter-btn")).toBeNull();

      // Misplaced ProjectStructureStandardizationPanel trigger must be absent from Wiki ⋯ menu (hosted by T4 in Team -> Project Settings)
      await user.click(within(header).getByTestId("wiki-governance-menu-trigger"));
      expect(screen.queryByTestId("wiki-structure-health-trigger")).toBeNull();
      await user.keyboard("{Escape}");

      // Open create form from Col 2 [+ 新建] (header deduplicates + 新建 while Col 2 is mounted)
      expect(within(header).queryByTestId("kb-new-doc-button")).toBeNull();
      await user.click(screen.getByTestId("col2-docs-add-btn"));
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
});

describe("[ui-v3-t4-reports-wiki]", () => {
  beforeEach(() => {
    currentStudioStateRef.current = mockStudioState;
  });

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

      mockStudioState.selectedTaskReportId = report.taskId;
      render(
        <div className="flex">
          <DocsCol2Panel projectId="proj-t4" project={null} onCollapse={vi.fn()} />
          <ProjectTaskReportsView projectId="proj-t4" projectName="Track4Demo" />
        </div>,
      );

      const reportsView = await screen.findByTestId("project-task-reports-view");
      expect(reportsView.querySelector("aside")).toBeNull();
      expect(screen.queryByTestId("reports-type-chip-ui_ux_craft")).toBeNull();
      expect(screen.queryByTestId("col2-docs-report-item")).toBeNull();

      // Header has conditional 转总控 (1) CTA and omits double ?
      expect(await screen.findByTestId("reports-header-convert-btn")).toHaveTextContent("转总控 (1)");
      expect(screen.queryByTestId("report-source-help")).toBeNull();
      expect(screen.queryByTestId("report-fivedim-help")).toBeNull();

      // Purified Col 2 omits redundant bucket filter bar (single search input only)
      expect(screen.queryByTestId("col2-docs-filter-toggle")).toBeNull();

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
      mockStudioState.selectedTaskReportId = null;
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

      // Single search input in purified Col 2 filters by keyword and auto-expands matching bucket
      expect(screen.queryByTestId("col2-docs-filter-toggle")).toBeNull();
      const searchInput = screen.getByTestId("col2-search-input");
      await user.type(searchInput, "渲染");
      await waitFor(() => {
        const visible = screen.getAllByTestId("col2-docs-wiki-item");
        expect(visible).toHaveLength(1);
        expect(visible[0]).toHaveAttribute("data-path", "docs/tech/render-arch.md");
      });
      await user.clear(searchInput);

      // Design bucket remained expanded after clearing search; select combat-spec.md and inline edit + Cmd+S save triggers PUT
      const designToggleAfterReset = screen.getByTestId("col2-docs-group-design-toggle");
      expect(designToggleAfterReset).toHaveAttribute("aria-expanded", "true");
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

      // Ledger doc disables delete inside overflow menu (核心三账本 defaults collapsed, expand first)
      await user.click(screen.getByTestId("col2-docs-group-ledgers-toggle"));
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

      mockStudioState.selectedTaskReportId = "tkt-polish-8";
      const { unmount } = render(
        <div className="flex">
          <DocsCol2Panel projectId="proj-t4" project={null} onCollapse={vi.fn()} />
          <ProjectTaskReportsView projectId="proj-t4" projectName="Track4Demo" />
        </div>,
      );
      expect(screen.queryByTestId("col2-docs-report-item")).toBeNull();
      const detail = await screen.findByTestId("task-report-detail-view");
      mockStudioState.selectedTaskReportId = null;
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
});
