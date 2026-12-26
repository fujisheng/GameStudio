import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectStructureAudit,
  type StandardizationApplyResult,
  type StandardizationRollbackResult,
} from "../src/lib/api";

const mockSetCreateProjectModalOpen = vi.fn();
const mockSetCreateProjectModalTab = vi.fn();
const mockRefreshAll = vi.fn(async () => undefined);
const mockOpenGameStudio = vi.fn();
const mockOpenProjectChat = vi.fn();
const mockSetSelectedProjectId = vi.fn();
const mockSetActiveTab = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenProjectView = vi.fn();

vi.mock("../src/lib/store", () => {
  const makeMock = () => ({
    createProjectModalOpen: true,
    setCreateProjectModalOpen: mockSetCreateProjectModalOpen,
    createProjectModalTab: "import",
    setCreateProjectModalTab: mockSetCreateProjectModalTab,
    runners: [],
    refreshAll: mockRefreshAll,
    openGameStudio: mockOpenGameStudio,
    openProjectChat: mockOpenProjectChat,
    setSelectedProjectId: mockSetSelectedProjectId,
    setActiveTab: mockSetActiveTab,
    proMode: false,
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
    setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
    openExecutionDrawer: mockOpenExecutionDrawer,
    openProjectView: mockOpenProjectView,
    dispatchVersionByProject: {},
  });
  return {
    useStudio: makeMock,
    useOptionalStudio: makeMock,
  };
});

const MOCK_UNSTANDARDIZED_AUDIT: ProjectStructureAudit = {
  workspaceRoot: "/Volumes/FData/LegacyTD",
  exists: true,
  isDirectory: true,
  isGitRepo: true,
  detectedEngine: "unity",
  hasManifest: false,
  complianceScore: 25,
  grade: "unstandardized",
  summary: "检测到老旧/非标准项目结构（25/100），建议导入时执行无损规范化。",
  checks: [
    {
      id: "ledgers_complete",
      title: "核心三账本骨架（docs/_ledger）",
      status: "missing",
      detail: "缺失项目长周期三账本",
      autoFixable: true,
    },
    {
      id: "wiki_boundary_clean",
      title: "Wiki 准入边界与过程文档隔离",
      status: "warn",
      detail: "检测到 3 份未规范散落/过程文档",
      autoFixable: true,
    },
  ],
  protectedZones: [
    {
      path: "Assets",
      kind: "engine_assets",
      label: "引擎资产目录（只读保护）",
      fileCount: 142,
    },
    {
      path: "ProjectSettings",
      kind: "config",
      label: "Unity 工程配置（只读保护）",
      fileCount: 24,
    },
  ],
  legacyDocDirs: ["Documentation", "notes"],
  discoveredSkillsCount: 1,
  docStats: {
    total: 5,
    coreWikiCount: 2,
    processQuarantineCount: 3,
    historicalCount: 0,
    unclassifiedCount: 1,
    missingFrontmatterCount: 2,
  },
  classifiedDocs: [
    {
      path: "Documentation/CoreGDD.md",
      title: "核心玩法策划案",
      kind: "markdown",
      detectedRole: "core_wiki",
      suggestedCategory: "design",
      suggestedDocType: "gdd",
      disposition: "admit_core",
      targetPath: "docs/design/CoreGDD.md",
      reason: "识别为核心策划文档，归入 Wiki 标准视图",
      hasFrontmatter: false,
    },
    {
      path: "notes/meeting-2024-05.md",
      title: "5月例会纪要",
      kind: "markdown",
      detectedRole: "process_artifact",
      suggestedCategory: "general",
      suggestedDocType: "process_artifact",
      disposition: "quarantine_process",
      reason: "位于过程产物/截图/临时笔记目录，不进入核心 Wiki",
      hasFrontmatter: false,
    },
  ],
  backups: [],
  manifest: null,
};

const MOCK_STANDARD_AUDIT: ProjectStructureAudit = {
  ...MOCK_UNSTANDARDIZED_AUDIT,
  hasManifest: true,
  complianceScore: 95,
  grade: "standard",
  summary: "项目已符合 GameStudio 标准结构（95/100）",
  checks: MOCK_UNSTANDARDIZED_AUDIT.checks.map((c) => ({ ...c, status: "pass" })),
  backups: [
    {
      runId: "std-1797000001-aa11bb",
      createdAt: 1_797_000_001_000,
      mode: "non_destructive",
      createdCount: 5,
      modifiedCount: 0,
      movedCount: 0,
      rolledBackAt: null,
    },
  ],
  manifest: {
    schemaVersion: 1,
    standardVersion: "1.0",
    artifactRoot: ".gamestudio",
    projectName: "LegacyTD",
    engineType: "unity",
    standardizationMode: "non_destructive",
    standardizedAt: 1_797_000_001_000,
    protectedZones: ["Assets", "ProjectSettings"],
    extraDocDirs: ["Documentation", "notes"],
    wikiRules: {
      admittedPaths: ["Documentation/CoreGDD.md"],
      quarantinedPaths: ["notes/meeting-2024-05.md"],
      categoryOverrides: { "Documentation/CoreGDD.md": "design" },
      docTypeOverrides: { "Documentation/CoreGDD.md": "gdd" },
    },
    lastRunId: "std-1797000001-aa11bb",
  },
};

const MOCK_WIKI_LISTING: ProjectKnowledgeListing = {
  workspaceRoot: "/Volumes/FData/LegacyTD",
  counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
  lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
  sourceCounts: { ledger: 0, docs: 1, superpowers: 0, root: 0 },
  kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
  governance: {
    totalScanned: 2,
    admittedCount: 1,
    excludedCount: 1,
    excludedByReason: {
      excluded_directory: 0,
      task_report_pattern: 0,
      process_artifact_pattern: 0,
      explicit_frontmatter: 0,
      non_core_asset: 0,
      legacy_unstandardized: 1,
    },
    excludedItems: [
      {
        path: "notes/meeting-2024-05.md",
        name: "meeting-2024-05.md",
        title: "5月例会纪要",
        category: "general",
        kind: "markdown",
        docType: "process_artifact",
        exclusionReason: "legacy_unstandardized",
        exclusionDetail: "老旧项目未规范/过程文档，已由标准结构清单隔离出核心 Wiki",
        sizeBytes: 320,
        updatedAt: 1_797_000_000_000,
        excerpt: "历史会议记录",
      },
    ],
  },
  items: [
    {
      path: "Documentation/CoreGDD.md",
      name: "CoreGDD.md",
      title: "核心玩法策划案",
      category: "design",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      docType: "gdd",
      admissionStatus: "admitted",
      sizeBytes: 1200,
      updatedAt: 1_797_000_000_000,
      excerpt: "波次塔防核心循环",
    },
  ],
};

describe("Project Onboarding Standardization UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    mockSetCreateProjectModalOpen.mockReset();
    mockOpenProjectChat.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("previews legacy structure without requiring a remote runner and submits standardization options on import", async () => {
    const user = userEvent.setup();
    const previewSpy = vi
      .spyOn(api, "previewProjectStandardization")
      .mockResolvedValue({
        inspection: {
          ok: true,
          localPath: "/Volumes/FData/LegacyTD",
          exists: true,
          isDirectory: true,
          isGitRepo: true,
          detectedEngine: "unity",
          hasAgentsMd: false,
          agentsMdPreview: null,
          discoveredSkills: [],
        },
        audit: MOCK_UNSTANDARDIZED_AUDIT,
      });

    const quickSetupSpy = vi
      .spyOn(api, "quickSetupProject")
      .mockResolvedValue({
        project: {
          id: "proj-legacy-1",
          slug: "legacy-td",
          name: "LegacyTD",
          description: "Legacy Unity TD",
          engineType: "unity",
          priority: 80,
          status: "active",
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 14,
          settings: {},
          createdAt: 1_797_000_000_000,
          updatedAt: 1_797_000_000_000,
        },
        binding: null,
        syncedSkills: [],
        syncWarning: null,
        standardization: null,
      });

    render(<CreateProjectModal />);

    const nameInput = screen.getByPlaceholderText(/FrostTD/);
    await user.type(nameInput, "LegacyTD");

    const pathInput = screen.getByPlaceholderText(/MyUnityGame/);
    await user.type(pathInput, "/Volumes/FData/LegacyTD");

    // Preview button works even when runners list is empty!
    const previewBtn = screen.getByTestId("import-preview-structure-btn");
    expect(previewBtn).not.toBeDisabled();
    await user.click(previewBtn);

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          localPath: "/Volumes/FData/LegacyTD",
        }),
      );
    });

    const previewCard = await screen.findByTestId("import-structure-preview");
    expect(within(previewCard).getByText(/25\/100/)).toBeTruthy();
    expect(within(previewCard).getByText("Assets")).toBeTruthy();
    expect(within(previewCard).getByText(/隔离 3 份/)).toBeTruthy();

    // Switch mode to organize_docs and submit
    await user.click(screen.getByTestId("import-mode-organize_docs"));
    await user.click(screen.getByRole("button", { name: /导入项目/ }));

    await waitFor(() => {
      expect(quickSetupSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "LegacyTD",
          localPath: "/Volumes/FData/LegacyTD",
          standardizeOnImport: true,
          standardizationMode: "organize_docs",
        }),
      );
    });
  });

  it("renders structure health panel in Wiki and supports apply + rollback", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(MOCK_WIKI_LISTING);
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: MOCK_WIKI_LISTING.items[0]!,
      content: "# 核心玩法策划案\n正文",
    });
    const getAuditSpy = vi
      .spyOn(api, "getProjectStandardization")
      .mockResolvedValue({ audit: MOCK_UNSTANDARDIZED_AUDIT });

    const applyResult: StandardizationApplyResult = {
      runId: "std-1797000001-aa11bb",
      mode: "non_destructive",
      workspaceRoot: "/Volumes/FData/LegacyTD",
      createdFiles: ["docs/_ledger/CONSTRAINTS.md", ".gamestudio/project.json"],
      createdDirs: ["docs/design", "docs/tech"],
      modifiedFiles: [],
      movedFiles: [],
      quarantinedDocs: ["notes/meeting-2024-05.md"],
      admittedDocs: ["Documentation/CoreGDD.md"],
      skippedSafetyItems: [],
      warnings: [],
      manifest: MOCK_STANDARD_AUDIT.manifest!,
      audit: MOCK_STANDARD_AUDIT,
    };
    const applySpy = vi
      .spyOn(api, "applyProjectStandardization")
      .mockResolvedValue({ result: applyResult });

    const rollbackResult: StandardizationRollbackResult = {
      runId: "std-1797000001-aa11bb",
      restoredFiles: [],
      movedBackFiles: [],
      removedCreatedFiles: [".gamestudio/project.json"],
      warnings: [],
      audit: {
        ...MOCK_UNSTANDARDIZED_AUDIT,
        backups: [
          {
            ...MOCK_STANDARD_AUDIT.backups[0]!,
            rolledBackAt: 1_797_000_005_000,
          },
        ],
      },
    };
    const rollbackSpy = vi
      .spyOn(api, "rollbackProjectStandardization")
      .mockResolvedValue({ result: rollbackResult });

    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      effectivePermissions: {},
    } as never);
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] } as never);
    render(<ProjectTeamPanel projectId="proj-legacy-1" />);

    await user.click(await screen.findByTestId("team-overflow-menu-trigger"));
    await user.click(await screen.findByTestId("team-open-project-settings-btn"));
    await waitFor(() => {
      expect(getAuditSpy).toHaveBeenCalledWith("proj-legacy-1");
    });
    const panel = await screen.findByTestId("wiki-structure-panel");
    expect(panel.querySelectorAll(".gs-doc-entry")).toHaveLength(0);
    expect(within(panel).getByTestId("structure-mode-non_destructive").className).not.toContain("gs-ring-hairline");
    expect(within(panel).getByTestId("structure-mode-organize_docs").className).not.toContain("gs-ring-hairline");
    expect(within(panel).getByText("Assets")).toBeTruthy();
    expect(within(panel).getByText(/核心三账本骨架/)).toBeTruthy();
    // P1-07: hide unrelated invite/chat buttons on project_settings & show explicit status text per check
    expect(screen.queryByTestId("team-goto-comm-btn")).toBeNull();
    expect(screen.queryByTestId("team-open-add-member-btn")).toBeNull();
    expect(within(panel).getAllByTestId(/^structure-check-status-/).length).toBe(
      MOCK_UNSTANDARDIZED_AUDIT.checks.length,
    );

    await user.click(screen.getByTestId("structure-apply-btn"));
    await waitFor(() => {
      expect(applySpy).toHaveBeenCalledWith(
        "proj-legacy-1",
        expect.objectContaining({
          mode: "non_destructive",
          ensureLedgers: true,
          quarantineLegacyProcessDocs: true,
        }),
      );
    });

    // After apply, backup item & rollback button appear
    const rollbackBtn = await screen.findByTestId("structure-rollback-btn");
    await user.click(rollbackBtn);
    await waitFor(() => {
      expect(rollbackSpy).toHaveBeenCalledWith(
        "proj-legacy-1",
        "std-1797000001-aa11bb",
      );
    });
  });
});
