import fs from "node:fs";
import path from "node:path";
import { fireEvent, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill } from "@gamestudio/protocol";
import { ChatTurnMinimapOutline } from "../src/components/chat/ChatTurnMinimapOutline";
import { ChatsView } from "../src/components/ChatsView";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { SettingsRow } from "../src/components/settings/SettingsControls";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectTaskReportsResponse,
  type TaskReportRecord,
} from "../src/lib/api";

const LONG_TITLE =
  "超长策划架构规范文档：多端协同实时调度与全链路资产管线治理总纲_UltraLongUnbrokenIdentifierSegmentForOverflowRegressionTest2026";
const LONG_PATH =
  "docs/design/super-long-nested-directory-alpha/beta-gamma-delta/architecture-and-monetization-specification-v2026-final-edition.md";
const LONG_ROLE =
  "超长岗位名称_AdvancedSystemArchitectureAndFrontendLayoutDefectEngineer2026";
const LONG_PROJECT_NAME =
  "星穹远征：超长项目名称边界压测工程_StarVoyageOverflowStressTestProject_WithUltraLongSegment2026";
const LONG_SLASH_CMD =
  "/super-long-slash-command-identifier-for-overflow-check-2026";

const MOCK_PROJECT: Project = {
  id: "proj-overflow-1",
  slug: "overflow-stress-test",
  name: LONG_PROJECT_NAME,
  description: "超长标题与窄宽度边界测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const MOCK_SKILLS: Skill[] = [
  {
    id: "skill-overflow-1",
    slug: "overflow-stress-skill",
    scope: "project",
    projectId: MOCK_PROJECT.id,
    name: LONG_TITLE,
    description:
      "超长描述测试：SuperLongUnbrokenCapabilityDescriptionSegmentWithoutSpacesToVerifyMultilineWrappingInNarrowContainers2026",
    version: 1,
    contentMd: `# ${LONG_TITLE}\n\n正文内容。`,
    bundlePath: null,
    contentHash: "hash-ovf",
    requiredTools: [],
    requiredLocks: [],
    category: "engineering",
    preferredAgentId: null,
    checklist: [],
    expectedOutputs: [LONG_PATH],
    sourceKind: "manual",
    sourcePath: LONG_PATH,
    tags: [],
    engines: ["unity"],
    taskTypes: ["coding"],
    genres: [],
    license: "MIT",
    upstream: null,
    status: "active",
    toolScripts: [],
    externalTools: [],
    ownerRole: "engineer",
    cuiSpec: {
      slashCommand: LONG_SLASH_CMD,
      aliases: [],
      approvalCards: [],
    },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
];

const mockNoop = vi.fn();
const mockRefreshCatalog = vi.fn().mockResolvedValue(undefined);
const mockCan = () => true;
const mockDispatchVersionByProject: Record<string, number> = {};
const mockProjects = [MOCK_PROJECT];
const mockLocks = { locks: [] };
const mockTranscriptDeltas = {};
const mockTaskVersionById = {};
const mockSettledRunIds = new Set<string>();
const mockChats = [
  {
    conversationId: "conv-1",
    project: MOCK_PROJECT,
    task: {
      id: "task-chat-1",
      projectId: MOCK_PROJECT.id,
      parentTaskId: null,
      title: LONG_TITLE,
      description: "",
      status: "in_progress",
      priority: 80,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    },
    assignee: {
      id: "m1",
      displayName: LONG_ROLE,
      agentId: "antigravity",
    },
    latestRun: null,
    lastMessage: {
      id: "msg-1",
      conversationId: "conv-1",
      senderKind: "agent",
      msgType: "text",
      bodyMd:
        "SuperLongUnbrokenChatPreviewSegmentWithoutSpacesForOverflowTesting2026",
      payload: {},
      createdAt: 1_700_000_000_000,
    },
  },
];

let cachedMockStudio: Record<string, unknown> | null = null;

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () =>
    (cachedMockStudio ??= {
      selectedKnowledgePath: null,
      setSelectedKnowledgePath: mockNoop,
      setProjectKnowledgeCount: mockNoop,
      openExecutionDrawer: mockNoop,
      openProjectView: mockNoop,
      openKnowledgeDoc: mockNoop,
      openTaskReport: mockNoop,
      openWorkerLiveSession: mockNoop,
      selectedTaskReportId: null,
      setSelectedTaskReportId: mockNoop,
      dispatchVersionByProject: mockDispatchVersionByProject,
      skills: MOCK_SKILLS,
      projects: mockProjects,
      selectedProjectId: MOCK_PROJECT.id,
      setActiveTab: mockNoop,
      can: mockCan,
      refreshCatalog: mockRefreshCatalog,
      chats: mockChats,
      locks: mockLocks,
      selectedChatTaskId: "task-chat-1",
      setSelectedChatTaskId: mockNoop,
      producerMemberId: "m-admin",
      transcriptDeltasByRun: mockTranscriptDeltas,
      taskVersionById: mockTaskVersionById,
      settledRunIds: mockSettledRunIds,
      clearTranscriptDeltas: mockNoop,
      refreshChats: mockNoop,
      refreshInbox: mockNoop,
    }),
}));

const WEB_ROOT = path.resolve(__dirname, "..");
const COMPONENTS_DIR = path.join(WEB_ROOT, "src/components");

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsxFiles(full));
    } else if (entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results.sort();
}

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

function extractClassStrings(source: string): string[] {
  const results: string[] = [];
  // Match className="..."
  const doubleRe = /className="([^"]*)"/g;
  for (const match of source.matchAll(doubleRe)) {
    if (match[1]) results.push(match[1]);
  }
  // Match className={`...`} (static segments stripped of ${...})
  const tmplRe = /className=\{`([\s\S]*?)`\}/g;
  for (const match of source.matchAll(tmplRe)) {
    if (match[1]) {
      results.push(match[1].replace(/\$\{[\s\S]*?\}/g, " "));
    }
  }
  return results;
}

describe("1. Centralized Overflow Tokens & CSS Containment Contract (index.css)", () => {
  const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

  it("defines centralized --gs-split-sidebar-* tokens and .gs-main-canvas container query root", () => {
    expect(indexCss).toContain("--gs-split-sidebar-min:");
    expect(indexCss).toContain("--gs-split-sidebar-compact:");

    const mainCanvas = extractCssBlock(indexCss, ".gs-main-canvas");
    expect(mainCanvas).toContain("container-type: inline-size");
    expect(mainCanvas).toContain("container-name: gs-main");
  });

  it("enforces flex-col containment and min-w-0/overflow:hidden on sidebar, doc rows, cap rows, nav leaves, badges, and prose", () => {
    const wikiSidebar = extractCssBlock(indexCss, ".gs-wiki-sidebar");
    expect(wikiSidebar).toContain("min-width: 0");
    expect(wikiSidebar).toContain("max-width: 100%");

    const wikiHeader = extractCssBlock(indexCss, ".gs-wiki-header");
    expect(wikiHeader).toContain("min-width: 0");

    const countBadge = extractCssBlock(indexCss, ".gs-wiki-count-badge");
    expect(countBadge).toContain("flex-shrink: 0");

    const activeChip = extractCssBlock(indexCss, ".gs-wiki-active-chip");
    expect(activeChip).toContain("max-width: 100%");

    const docList = extractCssBlock(indexCss, ".gs-wiki-doc-list");
    expect(docList).toContain("min-width: 0");
    expect(docList).toContain("max-width: 100%");

    const docRow = extractCssBlock(indexCss, ".gs-wiki-doc-row");
    expect(docRow).toContain("align-items: stretch");
    expect(docRow).toContain("min-width: 0");
    expect(docRow).toContain("max-width: 100%");
    expect(docRow).toContain("overflow: hidden");

    const capItem = extractCssBlock(indexCss, ".gs-cap-list-item");
    expect(capItem).toContain("align-items: stretch");
    expect(capItem).toContain("min-width: 0");
    expect(capItem).toContain("max-width: 100%");
    expect(capItem).toContain("overflow: hidden");

    const sidebarLeaf = extractCssBlock(indexCss, ".gs-sidebar-leaf");
    expect(sidebarLeaf).toContain("min-width: 0");
    expect(sidebarLeaf).toContain("max-width: 100%");
    expect(sidebarLeaf).toContain("overflow: hidden");

    const badge = extractCssBlock(indexCss, ".gs-badge");
    expect(badge).toContain("max-width: 100%");

    const prose = extractCssBlock(indexCss, ".gs-wiki-prose");
    expect(prose).toContain("overflow-wrap: anywhere");

    expect(indexCss).toContain("@container gs-main");
    expect(indexCss).toContain(".gs-split-pane");
    expect(indexCss).toContain(".gs-split-grid-pane");
    expect(indexCss).toContain(".gs-settings-layout");

    const settingsNav = extractCssBlock(indexCss, ".gs-settings-nav {");
    expect(settingsNav).toContain("flex-wrap: wrap");
    expect(settingsNav).toContain("overflow-x: visible");
    const settingsNavBtn = extractCssBlock(indexCss, ".gs-settings-nav > button");
    expect(settingsNavBtn).toContain("width: auto");
  });
});

function extractOpeningButtonTags(source: string): string[] {
  const tags: string[] = [];
  let idx = 0;
  while (idx < source.length) {
    const start = source.indexOf("<button", idx);
    if (start < 0) break;
    const nextChar = source[start + 7];
    if (nextChar && !/[\s>]/.test(nextChar)) {
      idx = start + 7;
      continue;
    }
    let braceDepth = 0;
    let quote: string | null = null;
    let i = start + 7;
    while (i < source.length) {
      const ch = source[i]!;
      if (quote) {
        if (ch === "\\" && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === "{") braceDepth += 1;
      else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
      else if (ch === ">" && braceDepth === 0) {
        tags.push(source.slice(start, i + 1));
        i += 1;
        break;
      }
      i += 1;
    }
    idx = i;
  }
  return tags;
}

describe("2. Site-Wide Static Anti-Pattern Guards Across All Component TSX Files", () => {
  const tsxFiles = walkTsxFiles(COMPONENTS_DIR);

  it("ensures no full-width or left-aligned <button flex-col> lacks items-stretch and overflow-hidden", () => {
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const src = fs.readFileSync(file, "utf8");
      for (const tag of extractOpeningButtonTags(src)) {
        const clsList = extractClassStrings(tag);
        for (const cls of clsList) {
          const tokens = cls.trim().split(/\s+/).filter(Boolean);
          const isFlexCol = tokens.includes("flex-col");
          const isFullOrLeft =
            tokens.includes("w-full") ||
            tokens.includes("text-left") ||
            tokens.includes("flex-1");
          if (isFlexCol && isFullOrLeft) {
            if (
              !tokens.includes("items-stretch") ||
              !tokens.includes("overflow-hidden")
            ) {
              violations.push(
                `${path.relative(WEB_ROOT, file)}: missing items-stretch/overflow-hidden on <button class="${cls.trim()}">`,
              );
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids mixing display flex/inline-flex with .truncate on the same element (breaks ellipsis)", () => {
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const src = fs.readFileSync(file, "utf8");
      for (const cls of extractClassStrings(src)) {
        const tokens = cls.trim().split(/\s+/).filter(Boolean);
        const hasFlexDisplay =
          tokens.includes("flex") || tokens.includes("inline-flex");
        const hasTruncate = tokens.includes("truncate");
        if (hasFlexDisplay && hasTruncate) {
          violations.push(
            `${path.relative(WEB_ROOT, file)}: flex/inline-flex mixed with truncate in "${cls.trim()}"`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("requires minmax(0,1fr) instead of bare 1fr on multi-column split CSS grids", () => {
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const src = fs.readFileSync(file, "utf8");
      const matches = src.match(/grid-cols-\[[^\]]+\]/g) ?? [];
      for (const m of matches) {
        if (/_1fr(?:_|])/.test(m)) {
          violations.push(`${path.relative(WEB_ROOT, file)}: ${m}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

describe("3. Component Render Containment With Extreme Long Titles & Paths", () => {
  const MOCK_WIKI: ProjectKnowledgeListing = {
    workspaceRoot: "/mock/repo",
    counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
    lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
    sourceCounts: { ledger: 0, docs: 1, superpowers: 0, root: 0 },
    kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
    governance: {
      totalScanned: 1,
      admittedCount: 1,
      excludedCount: 0,
      excludedByReason: {
        excluded_directory: 0,
        task_report_pattern: 0,
        process_artifact_pattern: 0,
        explicit_frontmatter: 0,
        non_core_asset: 0,
        legacy_unstandardized: 0,
      },
      excludedItems: [],
    },
    items: [
      {
        path: LONG_PATH,
        name: path.basename(LONG_PATH),
        title: LONG_TITLE,
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "gdd",
        admissionStatus: "admitted",
        sizeBytes: 4096,
        updatedAt: 1_700_000_000_000,
        excerpt: "超长标题测试正文",
        producedByRole: LONG_ROLE,
        producedByJobId: "job-1",
      },
    ],
  };

  const MOCK_REPORT: TaskReportRecord = {
    taskId: "job-1",
    projectId: MOCK_PROJECT.id,
    title: LONG_TITLE,
    roleLabel: LONG_ROLE,
    status: "done",
    source: "structured",
    agentId: "antigravity",
    modelId: "gemini-pro-ultra-long-model-name",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "gs/ticket/ultra-long-branch-name-overflow-verification-test",
    mergeCommitSha: "abcdef123456",
    durationMs: 120_000,
    executiveSummary: "验证超长任务报告标题与交付物路径收敛",
    decisions: [
      {
        title: LONG_TITLE,
        decision: "左列单行省略，右列断词换行",
        rationale: "避免超框",
        alternatives: [],
        owner: "producer",
      },
    ],
    technicalChoices: [
      {
        topic: LONG_TITLE,
        chosen: "统一布局约束",
        alternatives: [],
        rationale: "统一准则",
      },
    ],
    architecture: {
      overview: "三栏 + 容器查询",
      modules: [
        {
          name: LONG_TITLE,
          responsibility: "边界收敛",
          paths: [LONG_PATH],
        },
      ],
      dataFlow: "Container -> SplitWidth",
      boundaries: [],
    },
    implementation: {
      approach: "按批次重构",
      steps: ["红灯", "绿灯"],
      changedFiles: [LONG_PATH],
    },
    outcome: {
      achieved: "零溢出",
      metrics: [LONG_TITLE],
      verification: "Vitest + Chromium",
      risksOrFollowups: [],
    },
    gateReport: {
      status: "passed",
      ranAt: 1_700_000_000_000,
      checks: [
        {
          name: "monorepo-typecheck-ultra-long-check-name",
          ok: true,
          severity: "hard",
          detail: LONG_PATH,
        },
      ],
    },
    processArtifacts: [
      {
        path: LONG_PATH,
        name: path.basename(LONG_PATH),
        title: LONG_TITLE,
        category: "design",
        kind: "markdown",
        docType: "task_report",
      },
    ],
    wikiDocsUpdated: [
      {
        path: LONG_PATH,
        name: path.basename(LONG_PATH),
        title: LONG_TITLE,
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
      },
    ],
    completeness: { score: 5, total: 5, missingSections: [] },
    reportMdPath: ".gamestudio/task-reports/job-1.md",
    markdownContent: "# Report",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_000_000,
  };

  const MOCK_REPORTS_RESP: ProjectTaskReportsResponse = {
    summary: {
      totalTasks: 1,
      completedTasks: 1,
      runningTasks: 0,
      attentionTasks: 0,
      structuredReportsCount: 1,
      synthesizedReportsCount: 0,
      coveragePercent: 100,
      totalDecisionsCount: 1,
      totalTechChoicesCount: 1,
      totalProcessArtifactsCount: 1,
      recentDecisions: [],
      recentTechChoices: [],
      architectureHighlights: [],
    },
    reports: [MOCK_REPORT],
    unlinkedProcessArtifacts: [
      {
        path: LONG_PATH,
        name: path.basename(LONG_PATH),
        title: LONG_TITLE,
        category: "general",
        kind: "markdown",
        docType: "process_artifact",
        exclusionReason: "excluded_directory",
        exclusionDetail: "隔离过程报告",
        sizeBytes: 1200,
        updatedAt: 1_700_000_000_000,
        excerpt: "摘要",
      },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(MOCK_WIKI);
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: MOCK_WIKI.items[0]!,
      content: `# ${LONG_TITLE}\n\n正文。`,
    });
    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: {
        projectName: MOCK_PROJECT.name,
        engineType: "unity",
        complianceScore: 100,
        issues: [],
        recommendedActions: [],
        metrics: { totalDocs: 1, coreDocs: 1, excludedDocs: 0, missingFiles: [] },
      },
    } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue(MOCK_REPORTS_RESP);
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
    vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue({
      checkedAt: 1_700_000_000_000,
      hostTools: [],
      packs: [],
    });
    vi.spyOn(api, "listTaskMessages").mockResolvedValue({
      items: [],
      hasOlder: false,
      nextCursor: null,
    } as never);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("1. Wiki (ProjectKnowledgeBaseView): constrains left sidebar & doc rows while preserving lg:w-[320px] and wrapping reader header", async () => {
    render(
      <div className="flex">
        <DocsCol2Panel projectId={MOCK_PROJECT.id} project={MOCK_PROJECT} onCollapse={() => {}} />
        <ProjectKnowledgeBaseView
          projectId={MOCK_PROJECT.id}
          projectName={MOCK_PROJECT.name}
        />
      </div>,
    );

    const root = await screen.findByTestId("project-knowledge-base-view");
    expect(root.className).toContain("gs-split-pane");
    expect(root.querySelector("aside")).toBeNull();

    const col2 = await screen.findByTestId("col2-docs-panel");
    expect(col2.className).toContain("overflow-hidden");
    expect(col2.className).toContain("min-w-0");

    const docBtn = await screen.findByTestId("col2-docs-wiki-item");
    expect(docBtn.className).toContain("items-stretch");
    expect(docBtn.className).toContain("min-w-0");
    expect(docBtn.className).toContain("max-w-full");
    expect(docBtn.className).toContain("overflow-hidden");

    const titleEl = within(docBtn).getByText(LONG_TITLE);
    expect(titleEl.className).toContain("truncate");
    expect(titleEl.getAttribute("title")).toBe(LONG_TITLE);

    expect(docBtn.getAttribute("data-path")).toBe(LONG_PATH);

    const readerTitle = await screen.findByRole("heading", {
      level: 2,
      name: LONG_TITLE,
    });
    expect(readerTitle.className).toContain("break-words");
    expect(readerTitle.className).toContain("[overflow-wrap:anywhere]");
  });

  it("2. Task Reports (ProjectTaskReportsView): constrains rollup, report items, legacy items, and right detail headings/paths", async () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 900,
    });
    try {
      render(
        <ProjectTaskReportsView
          projectId={MOCK_PROJECT.id}
          projectName={MOCK_PROJECT.name}
        />,
      );

      const root = await screen.findByTestId("project-task-reports-view");
      expect(root.className).toContain("gs-split-pane");
      const aside = root.querySelector("aside");
      expect(aside).toBeTruthy();
      expect(aside!.className).toContain("overflow-hidden");
      expect(aside!.className).toContain("min-w-0");

      const reportBtn = await screen.findByTestId("task-report-item");
      expect(reportBtn.className).toContain("items-stretch");
      expect(reportBtn.className).toContain("min-w-0");
      expect(reportBtn.className).toContain("max-w-full");
      expect(reportBtn.className).toContain("overflow-hidden");
      const reportTitleEl = within(reportBtn).getByText(LONG_TITLE);
      expect(reportTitleEl.className).toContain("line-clamp-2");
      expect(reportTitleEl.className).toContain("break-words");

      const legacyBtn = aside!.querySelector('button[data-testid^="legacy-artifact-item-"]');
      expect(legacyBtn).toBeTruthy();
      expect(legacyBtn!.className).toContain("items-stretch");
      expect(legacyBtn!.className).toContain("min-w-0");
      expect(legacyBtn!.className).toContain("overflow-hidden");
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("3. Capabilities (ProjectCapabilitiesView): uses gs-split-grid-pane, stretches buttons, and separates flex from truncate on subtitle", async () => {
    render(
      <ProjectCapabilitiesView
        projectId={MOCK_PROJECT.id}
        projectName={MOCK_PROJECT.name}
        viewMode="project"
      />,
    );

    const root = await screen.findByTestId("project-capabilities-view");
    const grid = root.querySelector(".gs-split-grid-pane");
    expect(grid).toBeTruthy();

    const card = await screen.findByTestId("capability-card-overflow-stress-skill");
    expect(card.className).toContain("items-stretch");
    expect(card.className).toContain("min-w-0");
    expect(card.className).toContain("max-w-full");
    expect(card.className).toContain("overflow-hidden");

    const slashLeaf = within(card).getByText(LONG_SLASH_CMD);
    expect(slashLeaf.className).toContain("truncate");

    const detailHeading = within(
      await screen.findByTestId("capability-detail-pane"),
    ).getByRole("heading", { level: 2, name: LONG_TITLE });
    expect(detailHeading.className).toContain("break-words");
    expect(detailHeading.className).toContain("[overflow-wrap:anywhere]");
  });

  it("4. SettingsRow, InspectorTaskReportBody, MobileAppHeader, ChatOutlineNav, and ChatsView apply unified overflow containment", () => {
    // SettingsRow
    render(
      <SettingsRow testId="test-settings-row" label="超长设置标签项用于验证窄画布换行能力">
        <button type="button" className="w-[240px]">选择模型</button>
      </SettingsRow>,
    );
    const settingsRow = screen.getByTestId("test-settings-row");
    expect(settingsRow.className).toContain("flex-wrap");
    expect(settingsRow.className).not.toContain("sm:flex-nowrap");
    const labelDiv = screen.getByText("超长设置标签项用于验证窄画布换行能力");
    expect(labelDiv.className).not.toContain("sm:whitespace-nowrap");

    cleanup();

    // MobileAppHeader
    render(
      <MobileAppHeader
        activeTab="chat"
        projectViewMode="chat"
        settingsSection="general"
        projectName={LONG_PROJECT_NAME}
        connectionChannel="lan_direct"
        wsStatus="connected"
        triageCount={0}
        activeWorkersCount={0}
        mobileDrawerOpen={false}
        onOpenDrawer={vi.fn()}
        executionDrawerOpen={false}
        onToggleExecutionDrawer={vi.fn()}
        subscriptionUsage={null}
        subscriptionUsageLoading={false}
        subscriptionUsageError={null}
        mobileQuotaPopoverOpen={false}
        onMobileQuotaOpenChange={vi.fn()}
        onRefreshSubscriptionUsage={vi.fn()}
        onOpenSettings={vi.fn()}
        displayName="Producer"
        displayInitial="Y"
        username="producer"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        topAccountMenuOpen={false}
        onTopAccountMenuOpenChange={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    const headerContext = screen.getByTestId("mobile-header-context");
    expect(headerContext.className).toContain("min-w-0");
    expect(headerContext.className).toContain("overflow-hidden");
    expect(screen.getByTitle(LONG_PROJECT_NAME).className).toContain("truncate");

    cleanup();

    // InspectorTaskReportBody
    render(
      <InspectorTaskReportBody
        projectId={MOCK_PROJECT.id}
        taskId={MOCK_REPORT.taskId}
        job={null}
        structuredReport={MOCK_REPORT}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    const detailCell = screen.getByText(LONG_PATH, { selector: "span.text-right" });
    expect(detailCell.className).toContain("break-words");
    expect(detailCell.className).not.toContain("shrink-0");

    cleanup();

    // ChatTurnMinimapOutline
    render(
      <ChatTurnMinimapOutline
        items={[
          {
            id: "m1",
            turnIndex: 1,
            role: "user",
            createdAt: 1_700_000_000_000,
            preview: LONG_TITLE,
            loaded: true,
          },
          {
            id: "m2",
            turnIndex: 2,
            role: "user",
            createdAt: 1_700_000_060_000,
            preview: "第二轮",
            loaded: true,
          },
        ]}
        activeId="m1"
        onSelectTurn={vi.fn()}
      />,
    );
    const minimap = screen.getByTestId("chat-turn-minimap-outline");
    fireEvent.focus(within(minimap).getByTestId("chat-outline-tick-m1"));
    const panel = screen.getByTestId("chat-outline-panel");
    expect(panel.className).toContain("overflow-hidden");
    expect(screen.getByText(LONG_TITLE).className).toContain(
      "[overflow-wrap:anywhere]",
    );

    cleanup();

    // ChatsView
    const { container } = render(<ChatsView />);
    const grid = container.querySelector(".gs-chats-grid");
    expect(grid).toBeTruthy();
    const chatBtn = screen.getByTestId("chat-item-task-chat-1");
    expect(chatBtn.className).toContain("overflow-hidden");

    // StudioGlobalBoardView static overflow containment checks
    const globalBoardSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/StudioGlobalBoardView.tsx"),
      "utf8",
    );
    expect(globalBoardSrc).not.toContain("<span>{task.roleLabel}</span>");
    expect(globalBoardSrc).toContain("gs-card rounded-2xl border p-4 min-w-0 overflow-hidden");
  });
});
