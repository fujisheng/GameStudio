import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { ProjectStructureStandardizationPanel } from "../src/components/ProjectStructureStandardizationPanel";
import { StudioGlobalBoardView } from "../src/components/StudioGlobalBoardView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import {
  api,
  type ProjectKnowledgeListing,
  type ProjectStructureAudit,
} from "../src/lib/api";
import { selectStudioOption } from "./helpers/select-helper";

const mockSetCreateProjectModalOpen = vi.fn();
const mockSetCreateProjectModalTab = vi.fn();
const mockOpenCreateProjectModal = vi.fn();
const mockRefreshAll = vi.fn(async () => undefined);
const mockRefreshRuntimeAndDispatch = vi.fn(async () => undefined);
const mockOpenGameStudio = vi.fn();
const mockOpenProjectChat = vi.fn();
const mockSetSelectedProjectId = vi.fn();
const mockSetActiveTab = vi.fn();
const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const mockOpenExecutionDrawer = vi.fn();
const mockOpenProjectView = vi.fn();
const mockCan = vi.fn(() => true);

let mockStoreOverrides: Record<string, unknown> = {};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    createProjectModalOpen: true,
    setCreateProjectModalOpen: mockSetCreateProjectModalOpen,
    createProjectModalTab: "import",
    setCreateProjectModalTab: mockSetCreateProjectModalTab,
    openCreateProjectModal: mockOpenCreateProjectModal,
    runners: [{ id: "r-1", name: "LocalRunner", status: "online" }],
    projects: [],
    selectedProjectId: "all",
    skills: [],
    studioSettings: null,
    sendShortcut: "enter",
    dispatchVersionByProject: {},
    globalDispatchVersion: 0,
    globalBoardVersion: 0,
    bumpGlobalDispatchVersion: vi.fn(),
    pendingGlobalMentionProjectIds: [],
    setPendingGlobalMentionProjectIds: vi.fn(),
    dagByProject: {},
    projectViewMode: "chat",
    setProjectViewMode: vi.fn(),
    executionDrawerOpen: false,
    openExecutionDrawer: mockOpenExecutionDrawer,
    closeExecutionDrawer: vi.fn(),
    focusedWorkerSessionJobId: null,
    openWorkerLiveSession: vi.fn(),
    liveWorkerActivityByTicketId: {},
    setActiveCapabilityRun: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openProjectView: mockOpenProjectView,
    openTaskInspector: vi.fn(),
    openTaskReport: vi.fn(),
    openGlobalChatWithProjects: vi.fn(),
    setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
    reportProjectSubviewSignals: vi.fn(),
    isProjectOutcomeUnread: () => false,
    markProjectOutcomeSeen: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    refreshAll: mockRefreshAll,
    refreshProjectDag: vi.fn(),
    refreshRuntimeAndDispatch: mockRefreshRuntimeAndDispatch,
    markDecisionResolved: vi.fn(),
    openProjectChat: mockOpenProjectChat,
    openGameStudio: mockOpenGameStudio,
    setSelectedProjectId: mockSetSelectedProjectId,
    setActiveTab: mockSetActiveTab,
    can: mockCan,
    proMode: false,
    loadingData: false,
    syncStatus: "idle",
    syncError: null,
    retrySyncNow: vi.fn(),
    selectedKnowledgePath: null,
    setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
    ...mockStoreOverrides,
  }),
}));

const MOCK_BROWSE_ROOT = {
  currentPath: "/Volumes/FData",
  parentPath: "/Volumes",
  defaultNewProjectParentDir: "/Volumes/FData/GameStudioData/games",
  quickRoots: [
    {
      id: "default-games",
      label: "默认项目目录",
      path: "/Volumes/FData/GameStudioData/games",
      kind: "default_games" as const,
    },
    {
      id: "home",
      label: "主目录 (~)",
      path: "/Users/dev",
      kind: "home" as const,
    },
  ],
  entries: [
    {
      name: "MyUnityGame",
      path: "/Volumes/FData/MyUnityGame",
      isGitRepo: true,
      hasGamestudioDir: false,
      detectedEngine: "unity" as const,
      readable: true,
    },
    {
      name: "CustomGames",
      path: "/Volumes/FData/CustomGames",
      isGitRepo: false,
      hasGamestudioDir: false,
      detectedEngine: "custom" as const,
      readable: true,
    },
  ],
  truncated: false,
};

const MOCK_AUDIT: ProjectStructureAudit = {
  workspaceRoot: "/Volumes/FData/MyUnityGame",
  exists: true,
  isDirectory: true,
  isGitRepo: true,
  detectedEngine: "unity",
  hasManifest: false,
  complianceScore: 30,
  grade: "unstandardized",
  summary: "检测到老旧 Unity 项目结构（30/100）",
  checks: [],
  protectedZones: [
    {
      path: "Assets",
      kind: "engine_assets",
      label: "引擎资产目录（只读保护）",
      fileCount: 42,
    },
  ],
  legacyDocDirs: [],
  discoveredSkillsCount: 0,
  docStats: {
    total: 0,
    coreWikiCount: 0,
    processQuarantineCount: 0,
    historicalCount: 0,
    unclassifiedCount: 0,
    missingFrontmatterCount: 0,
  },
  classifiedDocs: [],
  backups: [],
  manifest: null,
};

describe("First-time Onboarding, Workspace Picker, Custom Dir, and .gamestudio UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    mockStoreOverrides = {};
    mockSetCreateProjectModalOpen.mockReset();
    mockSetCreateProjectModalTab.mockReset();
    mockOpenCreateProjectModal.mockReset();
    mockRefreshAll.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lets user browse/select an existing workspace in Import tab, auto-fills name, warns on duplicate, and isolates Escape to picker", async () => {
    const user = userEvent.setup();
    const apiAny = api as Record<string, unknown>;
    expect(typeof apiAny.browseWorkspaceDirectories).toBe("function");

    const browseSpy = vi
      .spyOn(api, "browseWorkspaceDirectories")
      .mockResolvedValue(MOCK_BROWSE_ROOT);

    const previewSpy = vi
      .spyOn(api, "previewProjectStandardization")
      .mockResolvedValue({
        inspection: {
          ok: true,
          localPath: "/Volumes/FData/MyUnityGame",
          exists: true,
          isDirectory: true,
          isGitRepo: true,
          detectedEngine: "unity",
          hasAgentsMd: false,
          agentsMdPreview: null,
          discoveredSkills: [],
        },
        audit: MOCK_AUDIT,
        existingProjects: [
          {
            id: "proj-existing-1",
            name: "MyUnityGame",
            slug: "myunitygame",
          },
        ],
      });

    const quickSetupSpy = vi
      .spyOn(api, "quickSetupProject")
      .mockResolvedValue({
        project: {
          id: "proj-new-1",
          slug: "myunitygame",
          name: "MyUnityGame",
          description: "",
          engineType: "unity",
          priority: 80,
          status: "active",
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 14,
          settings: {},
          createdAt: 1,
          updatedAt: 1,
        },
        binding: null,
        syncedSkills: [],
        syncWarning: null,
        standardization: null,
      });

    render(<CreateProjectModal />);

    // Runner selection should NOT clutter the main import card before expanding Advanced
    expect(screen.queryByLabelText("选择本机执行机")).toBeNull();

    // Click workspace browse button
    const browseBtn = screen.getByTestId("import-browse-dir-btn");
    await user.click(browseBtn);

    const picker = await screen.findByTestId("workspace-directory-picker");
    expect(picker).toBeInTheDocument();
    expect(browseSpy).toHaveBeenCalled();

    // Escape closes ONLY the picker, keeping CreateProjectModal open
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("workspace-directory-picker")).toBeNull();
    });
    expect(mockSetCreateProjectModalOpen).not.toHaveBeenCalledWith(false);

    // Re-open picker and select MyUnityGame
    await user.click(browseBtn);
    const pickerReopened = await screen.findByTestId("workspace-directory-picker");
    await user.click(within(pickerReopened).getByText("MyUnityGame"));
    await user.click(within(pickerReopened).getByTestId("picker-confirm-btn"));

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          localPath: "/Volumes/FData/MyUnityGame",
        }),
      );
    });

    // Auto-filled name from folder basename + duplicate warning displayed
    expect((screen.getByPlaceholderText(/FrostTD/) as HTMLInputElement).value).toBe(
      "MyUnityGame",
    );
    expect(screen.getByTestId("import-duplicate-warning")).toBeTruthy();

    // Submit form
    await user.click(screen.getByRole("button", { name: /导入项目/ }));
    await waitFor(() => {
      expect(quickSetupSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "MyUnityGame",
          localPath: "/Volumes/FData/MyUnityGame",
          standardizeOnImport: true,
        }),
      );
    });
  });

  it("lets user choose target parent directory and create new folder when creating a new project", async () => {
    const user = userEvent.setup();
    mockStoreOverrides = { createProjectModalTab: "idea", proMode: false };

    vi.spyOn(api, "browseWorkspaceDirectories").mockImplementation(async (params) => {
      if (params?.path === "/Volumes/FData/NewStudioRoot") {
        return {
          ...MOCK_BROWSE_ROOT,
          currentPath: "/Volumes/FData/NewStudioRoot",
          parentPath: "/Volumes/FData",
          entries: [],
        };
      }
      return MOCK_BROWSE_ROOT;
    });
    const createDirSpy = vi
      .spyOn(api, "createWorkspaceDirectory")
      .mockResolvedValue({
        path: "/Volumes/FData/NewStudioRoot",
        name: "NewStudioRoot",
      });
    const craftSpy = vi.spyOn(api, "createCraftProject").mockResolvedValue({
      project: {
        id: "proj-craft-1",
        slug: "star-td",
        name: "Star TD",
        description: "desc",
        engineType: "web",
        priority: 80,
        status: "active",
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 14,
        settings: {},
        createdAt: 1,
        updatedAt: 1,
      },
      thread: {} as never,
      userMessage: null,
    });

    render(<CreateProjectModal />);

    // Default parentDir loaded into idea-parent-dir-input
    const parentInput = (await screen.findByTestId(
      "idea-parent-dir-input",
    )) as HTMLInputElement;
    await waitFor(() => {
      expect(parentInput.value).toBe("/Volumes/FData/GameStudioData/games");
    });

    await user.type(
      screen.getByPlaceholderText(/星际防御战/),
      "Star TD",
    );
    await user.type(
      screen.getByPlaceholderText(/用大白话描述玩法/),
      "做一个太空塔防游戏",
    );

    // Open parent dir picker & create a new folder
    await user.click(screen.getByTestId("idea-browse-dir-btn"));
    const picker = await screen.findByTestId("workspace-directory-picker");
    await user.click(within(picker).getByTestId("picker-new-folder-toggle"));
    await user.type(
      within(picker).getByTestId("picker-new-folder-input"),
      "NewStudioRoot",
    );
    await user.click(within(picker).getByTestId("picker-new-folder-submit"));

    await waitFor(() => {
      expect(createDirSpy).toHaveBeenCalledWith({
        parentPath: "/Volumes/FData",
        name: "NewStudioRoot",
      });
    });

    await user.click(within(picker).getByTestId("picker-confirm-btn"));
    expect(parentInput.value).toBe("/Volumes/FData/NewStudioRoot");

    await user.click(
      screen.getByRole("button", { name: /创建项目/ }),
    );
    await waitFor(() => {
      expect(craftSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Star TD",
          parentDir: "/Volumes/FData/NewStudioRoot",
        }),
      );
    });
  });

  it("keeps empty-project center views clean without duplicate creation forms or button groups", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockResolvedValue(MOCK_BROWSE_ROOT);
    vi.spyOn(api, "getGlobalDispatchBoard").mockResolvedValue({
      projects: [],
      tasks: [],
      recentReports: [],
      capacity: { used: 0, max: 3, queued: 0 },
    } as never);
    vi.spyOn(api, "getGlobalDispatch").mockResolvedValue({
      thread: {
        id: "global",
        dispatcherAgent: "opencode2",
        dispatcherModel: null,
        status: "idle",
        activeGoal: "",
        latestDigest: "",
        updatedAt: 1,
      },
      messages: [],
      pagination: { totalCount: 0, hasMoreOlder: false, hasMoreNewer: false },
      outline: [],
      activeWorkers: [],
    } as never);

    // 1. ProjectDispatcherChatView empty state: clean hint only, no inline creation form
    const { unmount } = render(<ProjectDispatcherChatView />);
    expect(screen.getByTestId("project-chat-empty-state")).toBeTruthy();
    expect(screen.queryByTestId("empty-create-name-input")).toBeNull();
    expect(screen.queryByTestId("empty-import-project-btn")).toBeNull();
    expect(screen.queryByTestId("empty-browse-parent-dir-btn")).toBeNull();
    unmount();

    // 2. StudioGlobalBoardView empty state: no duplicate create/import button group
    const boardView = render(<StudioGlobalBoardView />);
    expect(await screen.findByText("还没有接入任何项目")).toBeTruthy();
    expect(screen.queryByTestId("global-board-empty-import-project")).toBeNull();
    expect(screen.queryByTestId("global-board-empty-new-project")).toBeNull();
    boardView.unmount();

    // 3. StudioGlobalDispatcherChatView empty state: no duplicate create/import button group
    render(<StudioGlobalDispatcherChatView />);
    expect(await screen.findByText("工作室通用调度台")).toBeTruthy();
    expect(screen.queryByTestId("global-chat-empty-import-project")).toBeNull();
    expect(screen.queryByTestId("global-chat-empty-new-project")).toBeNull();
  });

  it("resolves .gamestudio/ledger/* dynamically in Wiki and supports workspace binding in Standardization panel", async () => {
    const user = userEvent.setup();
    const listing: ProjectKnowledgeListing = {
      workspaceRoot: "/Volumes/FData/MyUnityGame",
      counts: { all: 1, design: 0, tech: 0, art: 0, qa: 0, general: 1 },
      lifecycleCounts: { canonical: 1, draft: 0, superseded: 0, archived: 0 },
      sourceCounts: { ledger: 1, docs: 0, superpowers: 0, root: 0 },
      kindCounts: { markdown: 1, json: 0, text: 0, image: 0 },
      items: [
        {
          path: ".gamestudio/ledger/CONSTRAINTS.md",
          name: "CONSTRAINTS.md",
          title: "硬约束账本",
          category: "general",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "ledger",
          docType: "decision",
          admissionStatus: "admitted",
          isLedger: true,
          sizeBytes: 120,
          updatedAt: 1000,
          excerpt: "统一 .gamestudio",
        },
      ],
    };

    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);
    const getFileSpy = vi
      .spyOn(api, "getProjectKnowledgeFile")
      .mockResolvedValue({
        item: listing.items[0]!,
        content: "# 硬约束\n- 放在 .gamestudio/ledger/",
      });
    vi.spyOn(api, "getProjectStandardization").mockResolvedValue({
      audit: MOCK_AUDIT,
    });

    const kbView = render(
      <div className="flex">
        <DocsCol2Panel projectId="proj-1" project={null} onCollapse={() => {}} />
        <ProjectKnowledgeBaseView projectId="proj-1" projectName="UnityGame" />
      </div>,
    );
    const ledgerBtn = await screen.findByTestId("col2-docs-ledger-CONSTRAINTS.md");
    await user.click(ledgerBtn);
    await waitFor(() => {
      expect(getFileSpy).toHaveBeenCalledWith(
        "proj-1",
        ".gamestudio/ledger/CONSTRAINTS.md",
      );
    });
    kbView.unmount();

    // Unbound workspace in ProjectStructureStandardizationPanel
    vi.spyOn(api, "browseWorkspaceDirectories").mockResolvedValue(MOCK_BROWSE_ROOT);
    const bindSpy = vi.spyOn(api, "bindProjectWorkspace").mockResolvedValue({
      thread: {} as never,
      audit: MOCK_AUDIT,
      standardization: null,
    });
    const onApplied = vi.fn(async () => undefined);
    render(
      <ProjectStructureStandardizationPanel
        projectId="proj-unbound"
        projectName="UnboundProj"
        audit={{ ...MOCK_AUDIT, workspaceRoot: null, exists: false }}
        loading={false}
        onRefresh={async () => undefined}
        onApplied={onApplied}
        onClose={() => undefined}
      />,
    );

    const bindBtn = screen.getByTestId("structure-bind-workspace-btn");
    await user.click(bindBtn);
    const picker = await screen.findByTestId("workspace-directory-picker");
    await user.click(within(picker).getByText("MyUnityGame"));
    await user.click(within(picker).getByTestId("picker-confirm-btn"));

      await waitFor(() => {
        expect(bindSpy).toHaveBeenCalledWith("proj-unbound", {
          localPath: "/Volumes/FData/MyUnityGame",
          standardize: true,
          standardizationMode: "non_destructive",
        });
      });
  });

  it("uses StudioSelect dropdowns in CreateProjectModal (idea + import advanced) and grouped quick roots in WorkspaceDirectoryPicker", async () => {
    const user = userEvent.setup();
    mockStoreOverrides = { createProjectModalTab: "idea", proMode: false };
    vi.spyOn(api, "browseWorkspaceDirectories").mockResolvedValue({
      ...MOCK_BROWSE_ROOT,
      quickRoots: [
        ...MOCK_BROWSE_ROOT.quickRoots,
        {
          id: "vol-fdata",
          label: "FData",
          path: "/Volumes/FData",
          kind: "volume" as const,
        },
      ],
    });
    const craftSpy = vi.spyOn(api, "createCraftProject").mockResolvedValue({
      project: {
        id: "proj-craft-2",
        slug: "card-fun",
        name: "Card Fun",
        description: "desc",
        engineType: "web",
        priority: 80,
        status: "active",
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 14,
        settings: {},
        createdAt: 1,
        updatedAt: 1,
      },
      thread: {} as never,
      userMessage: null,
    });

    const { rerender } = render(<CreateProjectModal />);
    await selectStudioOption(
      user,
      screen.getByTestId("create-project-genre-select"),
      "card",
    );
    await selectStudioOption(
      user,
      screen.getByTestId("create-project-art-style-select"),
      "像素复古",
    );

    // Switch engine via StudioSelect and verify web-only controls hide, then return to web
    await selectStudioOption(
      user,
      screen.getByTestId("create-project-idea-engine-select"),
      "unity",
    );
    expect(screen.queryByTestId("create-project-genre-select")).toBeNull();
    await selectStudioOption(
      user,
      screen.getByTestId("create-project-idea-engine-select"),
      "web",
    );
    expect(screen.getByTestId("create-project-genre-select")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/用大白话描述玩法/), "卡牌肉鸽原型");
    await user.click(screen.getByRole("button", { name: /创建项目/ }));
    await waitFor(() => {
      expect(craftSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          engineType: "web",
          genre: "card",
          artStyle: "像素复古",
        }),
      );
    });

    // Open WorkspaceDirectoryPicker and verify grouped quick roots + Escape layering
    await user.click(screen.getByTestId("idea-browse-dir-btn"));
    const picker = await screen.findByTestId("workspace-directory-picker");
    expect(within(picker).queryByText("快捷位置：")).toBeNull();
    const quickSelect = await within(picker).findByTestId("picker-quick-roots-select");
    await user.click(quickSelect);
    const listbox = await screen.findByRole("listbox", { name: "快捷位置" });
    expect(within(listbox).getByRole("group", { name: "项目目录" })).toBeInTheDocument();
    expect(within(listbox).getByRole("group", { name: "常用目录" })).toBeInTheDocument();
    expect(within(listbox).getByRole("group", { name: "外置卷" })).toBeInTheDocument();
    // Escape closes ONLY the select listbox, NOT the directory picker
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: "快捷位置" })).toBeNull();
    expect(screen.getByTestId("workspace-directory-picker")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByTestId("workspace-directory-picker")).toBeNull();
    });

    // Import tab Advanced engine StudioSelect auto-updates default locks
    mockStoreOverrides = { createProjectModalTab: "import", proMode: false };
    rerender(<CreateProjectModal />);
    await user.click(screen.getByText(/高级工程参数/));
    const importEngineSelect = await screen.findByTestId("create-project-import-engine-select");
    await selectStudioOption(user, importEngineSelect, "godot");
    expect(screen.getByPlaceholderText(/unity-editor/)).toHaveValue("godot-editor, git-sync");
  });
});
