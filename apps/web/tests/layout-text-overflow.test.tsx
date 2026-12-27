import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill } from "@gamestudio/protocol";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { SettingsRow } from "../src/components/settings/SettingsControls";
import { api } from "../src/lib/api";

const LONG_PROJECT_NAME =
  "SuperDuperUnbrokenProjectTitleForGameStudioNavigationAndTopbarOverflowAudit2026EditionV2";
const LONG_DOC_TITLE =
  "SuperDuperUnbrokenWikiDocumentHeadingThatMustNotOverflowTheLeftDirectoryColumnOrBreakTheReaderLayoutAtNarrowWidths";
const LONG_DOC_PATH =
  "docs/design/very-long-nested-subdirectory-module/super-long-unbroken-document-title-for-wiki-left-column-overflow-stress-test-design-specification-v2-final.md";
const LONG_ROLE_LABEL =
  "PrincipalSystemsNarrativeAndMonetizationArchitectRoleLabelWithoutSpaces";
const LONG_TASK_TITLE =
  "UltraLongUnbrokenTaskReportTitleWithoutSpacesForLeftSidebarAndInspectorDrawerOverflowVerification_20261213_CaseA";
const LONG_ARTIFACT_PATH =
  "docs/qa/verification-log-20261213-extremely-long-unbroken-legacy-report-filename-for-task-reports-sidebar-overflow.md";

const SAMPLE_PROJECT: Project = {
  id: "proj-overflow-1",
  slug: "overflow-audit-project",
  name: LONG_PROJECT_NAME,
  description: "Overflow regression test project",
  engineType: "web",
  status: "active",
  priority: 70,
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const SAMPLE_SKILLS: Skill[] = [
  {
    id: "cap-overflow-test",
    slug: "gs-ultra-long-capability-slug-identifier-for-left-column-overflow-verification",
    scope: "studio",
    projectId: null,
    name: "UltraLongUnbrokenCapabilityTitleWithoutSpacesForLeftListOverflowVerification_20261213",
    description:
      "VeryLongUnbrokenCapabilitySummaryTokenWithoutSpacesForLeftCardMultiLineWrapAndOverflowAudit_20261213",
    version: 1,
    contentMd: "# Capability Spec\n\nOverflow stress test.",
    bundlePath: null,
    contentHash: "hash-cap-overflow",
    requiredTools: [],
    requiredLocks: [],
    category: "engineering",
    preferredAgentId: null,
    checklist: ["Zero horizontal overflow"],
    expectedOutputs: [
      "artifacts/very-long-unbroken-expected-output-filename-for-detail-pill-containment-test.json",
    ],
    sourceKind: "builtin",
    sourcePath: null,
    tags: ["builtin"],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: ["coding"],
    genres: [],
    license: "MIT",
    upstream: "GameStudio",
    status: "active",
    toolScripts: [],
    externalTools: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
];

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    skills: SAMPLE_SKILLS,
    projects: [SAMPLE_PROJECT],
    selectedProjectId: SAMPLE_PROJECT.id,
    can: () => true,
    refreshCatalog: vi.fn().mockResolvedValue(undefined),
    dispatchVersionByProject: {},
    openTaskReport: vi.fn(),
    openExecutionDrawer: vi.fn(),
    reportProjectSubviewSignals: vi.fn(),
  }),
}));

const WEB_SRC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src",
);

function readCssSource(): string {
  return fs.readFileSync(path.join(WEB_SRC_DIR, "index.css"), "utf8");
}

function collectComponentFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectComponentFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Site-wide layout text overflow & container containment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      workspaceRoot: "/tmp/mock-workspace",
      counts: {
        all: 1,
        design: 1,
        tech: 0,
        art: 0,
        qa: 0,
        general: 0,
      },
      lifecycleCounts: {
        canonical: 1,
        draft: 0,
        superseded: 0,
        archived: 0,
      },
      sourceCounts: {
        ledger: 0,
        docs: 1,
        superpowers: 0,
        root: 0,
      },
      kindCounts: {
        markdown: 1,
        json: 0,
        text: 0,
        image: 0,
      },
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
          path: LONG_DOC_PATH,
          name: "super-long-unbroken-document-title.md",
          title: LONG_DOC_TITLE,
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          docType: "gdd",
          admissionStatus: "admitted",
          sizeBytes: 2048,
          updatedAt: 1_700_000_000_000,
          excerpt: "Overflow test doc",
          producedByJobId: "job-1",
          producedByRole: LONG_ROLE_LABEL,
          producedByTitle: LONG_TASK_TITLE,
        },
      ],
    });

    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: LONG_DOC_PATH,
        name: "super-long-unbroken-document-title.md",
        title: LONG_DOC_TITLE,
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        docType: "gdd",
        admissionStatus: "admitted",
        sizeBytes: 2048,
        updatedAt: 1_700_000_000_000,
        excerpt: "Overflow test doc",
        supersededBy: LONG_DOC_PATH,
      },
      content: `# ${LONG_DOC_TITLE}\n\n${LONG_DOC_PATH}`,
    });

    vi.spyOn(api, "getProjectLedgers").mockResolvedValue({
      workspaceRoot: "/tmp/mock-workspace",
      constraintsPath: "docs/_ledger/CONSTRAINTS.md",
      repoMapPath: "docs/_ledger/REPO_MAP.md",
      stateDigestPath: "docs/_ledger/STATE_DIGEST.md",
      constraintsMd: "# CONSTRAINTS",
      repoMapMd: "# REPO_MAP",
      stateDigestMd: "# STATE_DIGEST",
      updatedAt: 1_700_000_000_000,
    });

    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({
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
        recentDecisions: [
          {
            taskId: "task-overflow-1",
            taskTitle: LONG_TASK_TITLE,
            roleLabel: LONG_ROLE_LABEL,
            title: LONG_DOC_TITLE,
            decision: "Adopt unified CSS containment",
            rationale: "Zero horizontal breakout",
            owner: "worker",
            updatedAt: 1_700_000_000_000,
          },
        ],
        recentTechChoices: [
          {
            taskId: "task-overflow-1",
            taskTitle: LONG_TASK_TITLE,
            roleLabel: LONG_ROLE_LABEL,
            topic: "VeryLongUnbrokenTechnicalTopicIdentifier",
            chosen: "ContainerQueriesAndStretchButtons",
            rationale: "Handles narrow panel resizing smoothly",
            alternatives: [],
            updatedAt: 1_700_000_000_000,
          },
        ],
        architectureHighlights: [],
      },
      reports: [
        {
          taskId: "task-overflow-1",
          projectId: SAMPLE_PROJECT.id,
          title: LONG_TASK_TITLE,
          roleLabel: LONG_ROLE_LABEL,
          status: "done",
          source: "structured",
          agentId: "claude-ultra-long-agent-identifier",
          modelId: "claude-sonnet-4-6-very-long-variant",
          modelTier: "T1",
          attemptNo: 1,
          branchName: "gs/ticket/super-long-unbroken-branch-name-overflow-verification",
          mergeCommitSha: "abcdef123456",
          durationMs: 1200,
          executiveSummary: LONG_DOC_TITLE,
          decisions: [
            {
              title: LONG_DOC_TITLE,
              decision: "Enforce containment",
              rationale: "Avoid breakout",
              alternatives: [],
              owner: "worker",
            },
          ],
          technicalChoices: [
            {
              topic: "VeryLongUnbrokenTechnicalTopicIdentifier",
              chosen: "ContainerQueries",
              alternatives: [],
              rationale: "Works with resizable panels",
            },
          ],
          architecture: {
            overview: "Containment layout",
            modules: [
              {
                name: LONG_DOC_TITLE,
                responsibility: "Render constrained column",
                paths: [LONG_ARTIFACT_PATH],
              },
            ],
            dataFlow: "aside -> main",
            boundaries: [LONG_ROLE_LABEL],
          },
          implementation: {
            approach: "Unified CSS & Tailwind fixes",
            steps: ["Update index.css"],
            changedFiles: [LONG_ARTIFACT_PATH],
          },
          outcome: {
            achieved: "Zero overflow",
            metrics: ["0px overflow"],
            verification: "Chromium verified",
            risksOrFollowups: [],
          },
          gateReport: null,
          processArtifacts: [
            {
              path: LONG_ARTIFACT_PATH,
              name: "verification-log.md",
              title: LONG_TASK_TITLE,
              category: "qa",
              kind: "markdown",
              docType: "process_artifact",
            },
          ],
          wikiDocsUpdated: [
            {
              path: LONG_DOC_PATH,
              name: "spec.md",
              title: LONG_DOC_TITLE,
              category: "design",
              kind: "markdown",
            },
          ],
          completeness: { score: 5, total: 5, missingSections: [] },
          reportMdPath: LONG_ARTIFACT_PATH,
          markdownContent: "",
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
          finishedAt: 1_700_000_000_000,
        },
      ],
      unlinkedProcessArtifacts: [
        {
          path: LONG_ARTIFACT_PATH,
          name: "verification-log-extremely-long-filename.md",
          title: LONG_TASK_TITLE,
          category: "qa",
          kind: "markdown",
          docType: "process_artifact",
          exclusionReason: "process_artifact_pattern",
          exclusionDetail: "Legacy process artifact",
          sizeBytes: 512,
          updatedAt: 1_700_000_000_000,
          excerpt: "Legacy excerpt",
        },
      ],
    });

    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({
      items: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. defines responsive split tokens, container queries, button flex-stretch, and overflow containment in index.css", () => {
    const css = readCssSource();
    expect(css).toContain("--gs-split-sidebar-width");
    expect(css).toContain("--gs-split-sidebar-wide");
    expect(css).toContain("--gs-split-cap-width");
    expect(css).toContain("--gs-split-stack-bp");

    expect(css).toMatch(/\.gs-wiki-doc-row\s*\{[\s\S]*align-items:\s*stretch/);
    expect(css).toMatch(/\.gs-wiki-doc-row\s*\{[\s\S]*min-width:\s*0/);
    expect(css).toMatch(/\.gs-wiki-doc-row\s*\{[\s\S]*overflow-x:\s*clip/);

    expect(css).toMatch(/\.gs-cap-list-item\s*\{[\s\S]*align-items:\s*stretch/);
    expect(css).toMatch(/\.gs-cap-list-item\s*\{[\s\S]*min-width:\s*0/);
    expect(css).toMatch(/\.gs-cap-list-item\s*\{[\s\S]*overflow-x:\s*clip/);

    expect(css).toMatch(/\.gs-select-trigger\s*\{[\s\S]*min-width:\s*0/);
    expect(css).toMatch(/\.gs-select-trigger\s*\{[\s\S]*max-width:\s*100%/);
    expect(css).toContain(".gs-badge-clamp");
    expect(css).toContain(".gs-badge-wrap");

    expect(css).toContain(".gs-sidebar-shell");
    expect(css).toContain(".gs-split-view");
    expect(css).toContain(".gs-split-main");
    expect(css).toContain(".gs-split-grid-wrap");
    expect(css).toContain(".gs-settings-shell");
    expect(css).toContain(".gs-kanban-container");
    expect(css).toMatch(/@container\s*\(\s*max-width:/);
    expect(css).toMatch(/\.gs-wiki-prose[\s\S]*overflow-wrap:\s*anywhere/);
  });

  it("2. Wiki view constrains left directory column, title/path tooltips, role badge, and reader heading", async () => {
    render(
      <div className="flex">
        <DocsCol2Panel projectId={SAMPLE_PROJECT.id} project={SAMPLE_PROJECT} onCollapse={() => {}} />
        <ProjectKnowledgeBaseView
          projectId={SAMPLE_PROJECT.id}
          projectName={LONG_PROJECT_NAME}
        />
      </div>,
    );

    const docBtn = await screen.findByTestId("col2-docs-wiki-item");
    const root = screen.getByTestId("project-knowledge-base-view");
    const col2 = screen.getByTestId("col2-docs-panel");
    const main = root.querySelector("main");

    expect(root.className).toContain("gs-split-view");
    expect(root.querySelector("aside")).toBeNull();
    expect(col2.className).toContain("overflow-hidden");
    expect(col2.className).toContain("min-w-0");
    expect(main?.className).toContain("gs-split-main");
    expect(main?.className).toContain("min-w-0");
    expect(main?.className).toContain("overflow-x-hidden");

    expect(docBtn.className).toContain("items-stretch");
    expect(docBtn.className).toContain("min-w-0");
    expect(docBtn.className).toContain("max-w-full");

    const titleEl = docBtn.querySelector(`[title="${LONG_DOC_TITLE}"]`);
    expect(docBtn.getAttribute("data-path")).toBe(LONG_DOC_PATH);
    expect(titleEl).not.toBeNull();
    expect(titleEl?.className).toContain("truncate");

    await waitFor(() => {
      const readerHeading = main?.querySelector("h2");
      expect(readerHeading?.className).toContain("break-words");
    });
  });

  it("3. Task Reports view constrains left index items, legacy artifacts, role badges, and squeezed rollup/detail cards", async () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    try {
      render(
        <div className="flex">
          <DocsCol2Panel projectId={SAMPLE_PROJECT.id} project={SAMPLE_PROJECT} onCollapse={() => {}} />
          <ProjectTaskReportsView
            projectId={SAMPLE_PROJECT.id}
            projectName={LONG_PROJECT_NAME}
          />
        </div>,
      );

      const repBtn = await screen.findByTestId("task-report-item");
      const root = screen.getByTestId("project-task-reports-view");
      const col2 = screen.getByTestId("col2-docs-panel");
      const main = root.querySelector("main");

      expect(root.className).toContain("gs-split-view");
      expect(col2.className).toContain("overflow-hidden");
      expect(col2.className).toContain("min-w-0");
      expect(within(col2).queryByTestId("col2-docs-report-item")).toBeNull();
      expect(main?.className).toContain("gs-split-main");
      expect(main?.className).toContain("min-w-0");
      expect(main?.className).toContain("overflow-x-hidden");

      expect(repBtn.className).toContain("items-stretch");
      expect(repBtn.className).toContain("min-w-0");
      expect(repBtn.className).toContain("max-w-full");
      expect(repBtn.textContent).toContain(LONG_TASK_TITLE);

      // Rollup overview KPI grid uses container-query responsive grid
      expect(main?.querySelector(".gs-report-kpi-grid")).not.toBeNull();
      // Rollup decision/tech headers wrap safely inside narrow containers
      const decisionTitle = within(main!).getByText(LONG_DOC_TITLE);
      expect(decisionTitle.className).toContain("break-words");
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: origWidth,
      });
    }
  });

  it("4. Capabilities view uses container-query split grid and prevents button flex-col expansion", async () => {
    render(<ProjectCapabilitiesView viewMode="studio" />);

    const root = screen.getByTestId("project-capabilities-view");
    expect(root.querySelector(".gs-split-grid-wrap")).not.toBeNull();
    expect(root.querySelector(".gs-split-grid")).not.toBeNull();

    const listBtn = root.querySelector('button[data-testid^="capability-card-"]');
    expect(listBtn).not.toBeNull();
    expect(listBtn?.className).toContain("items-stretch");
    expect(listBtn?.className).toContain("min-w-0");
    expect(listBtn?.className).toContain("max-w-full");
  });

  it("5. SettingsRow allows flex-wrap and container shrinking instead of rigid nowrap overflow", () => {
    const { container } = render(
      <SettingsRow
        label="SuperLongUnbrokenSettingsLabelWithoutSpaces"
        hint="Hint text"
        testId="settings-row-overflow-test"
      >
        <button type="button">Action</button>
      </SettingsRow>,
    );
    const row = container.querySelector(
      '[data-testid="settings-row-overflow-test"]',
    ) as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(row.className).not.toContain("sm:flex-nowrap");
  });

  it("6. Site-wide TSX button flex-col guard: every <button> with flex-col explicitly sets cross-axis alignment", () => {
    const componentsDir = path.join(WEB_SRC_DIR, "components");
    const files = collectComponentFiles(componentsDir);
    const violations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      let idx = 0;
      while ((idx = content.indexOf("<button", idx)) !== -1) {
        const nextChar = content[idx + 7] ?? "";
        if (!/[\s>]/.test(nextChar)) {
          idx += 7;
          continue;
        }
        // Scan until closing '>' outside quotes and JSX braces {...}
        let braceDepth = 0;
        let quote: '"' | "'" | "`" | null = null;
        let end = idx + 7;
        while (end < content.length) {
          const ch = content[end];
          if (quote) {
            if (ch === "\\" && end + 1 < content.length) {
              end += 2;
              continue;
            }
            if (ch === quote) quote = null;
          } else {
            if (ch === '"' || ch === "'" || ch === "`") {
              quote = ch;
            } else if (ch === "{") {
              braceDepth += 1;
            } else if (ch === "}") {
              braceDepth = Math.max(0, braceDepth - 1);
            } else if (ch === ">" && braceDepth === 0) {
              break;
            }
          }
          end += 1;
        }
        const tagText = content.slice(idx, end + 1);
        if (
          /\bflex-col\b/.test(tagText) &&
          !/\bitems-(stretch|center|end)\b/.test(tagText)
        ) {
          const line = content.slice(0, idx).split("\n").length;
          violations.push(
            `${path.relative(WEB_SRC_DIR, file)}:${line} <button> uses flex-col without items-stretch/items-center/items-end`,
          );
        }
        idx = end + 1;
      }
    }

    expect(violations).toEqual([]);
  });
});
