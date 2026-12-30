import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  type Project,
  type ProjectOrgMember,
  type WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  clearProjectOverviewCache,
  resetBoardUiState,
} from "../src/lib/v3/use-project-overview-data";
import { WorkItemCard } from "../src/components/board/WorkItemCard";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { Col2DomainHost } from "../src/components/v3/shell/Col2DomainHost";
import { GlobalOverviewView } from "../src/components/v3/global/GlobalOverviewView";
import { MobileWorkbenchBoardTab } from "../src/components/v3/mobile/workbench/MobileWorkbenchBoardTab";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";
import { invalidateScopedWorkItemsCache } from "../src/lib/v3/use-scoped-work-items";
import { resetMobileNavStackForTests } from "../src/lib/mobile-navigation";

const workspaceV3HookRef: { current: () => Record<string, unknown> } = {
  current: () => ({}),
};

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => workspaceV3HookRef.current(),
}));

const WEB_SRC = path.resolve(__dirname, "../src");
const NOW = 1_766_600_000_000;

const PROJECT: Project = {
  id: "p-br",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "呼吸感看板测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
};

const ASSIGNEE_MEMBER: ProjectOrgMember = {
  memberId: "m-dev",
  projectId: PROJECT.id,
  kind: "bot",
  roleTemplateId: "tpl-dev",
  displayName: "周程序",
  roleTitle: "主程序",
  status: "active",
  avatar: { avatarId: "studio-a-eng-1" },
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
} as unknown as ProjectOrgMember;

function makeItem(
  overrides: Partial<WorkItem> & { id: string; title: string },
): WorkItem {
  return {
    projectId: PROJECT.id,
    number: 101,
    itemType: "task",
    status: "planned",
    lifecycleStage: "backlog",
    priority: "p2",
    descriptionMd: "这是一段不应该出现在移动看板卡片上的长描述文案。",
    doneMeans: "验证通过",
    phaseName: "M2 核心战斗闭环",
    isMilestone: false,
    progressPct: 0,
    version: 1,
    labels: [],
    ownerMemberId: null,
    assigneeMemberId: null,
    owner: null,
    assignee: null,
    checklistDone: 0,
    checklistTotal: 0,
    childCount: 0,
    reportCount: 0,
    dueAt: null,
    startAt: null,
    blockedReason: null,
    waitingNote: null,
    needsYouPayload: null,
    healthFlags: [],
    linkedTickets: [],
    createdAt: NOW - 3 * DAY_MS,
    updatedAt: NOW - 3600_000,
    archivedAt: null,
    ...overrides,
  } as unknown as WorkItem;
}

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    selectedProject: PROJECT,
    activeTab: "chat",
    projectViewMode: "overview",
    members: [],
    user: { id: "u-1", username: "producer", displayName: "林策", role: "owner" },
    currentMemberId: "m-owner",
    effectiveCol2Width: 260,
    col2MaxAllowed: 320,
    col2Open: true,
    setCol2Width: vi.fn(),
    resetCol2Width: vi.fn(),
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
    orgMembersVersionByProject: {},
    dagByProject: {},
    openProjectView: vi.fn(),
    openCreateProjectModal: vi.fn(),
    setProjectViewMode: vi.fn(),
    setActiveTab: vi.fn(),
    openExecutionDrawer: vi.fn(),
    openTaskInspector: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    isCompletedJobUnread: () => false,
    markCompletedJobSeen: vi.fn(),
    bumpWorkItemsVersion: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    orgFeatureFlags: {
      org_member_templates_v1: true,
      org_work_items_board_v1: true,
      org_gantt_view_v1: true,
    },
    ...overrides,
  } as unknown as StudioContextValue;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Item 121 — Board Breathing Room, 3-Layer Cards & Redundant List Removal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    clearProjectOverviewCache();
    resetBoardUiState();
    resetAllProjectsInlineStateForTests();
    invalidateScopedWorkItemsCache();
    resetMobileNavStackForTests();
  });

  afterEach(() => {
    cleanup();
  });

  describe("1. CSS geometry tokens & Quiet Style v4 invariants", () => {
    it("sets generous card radius, padding, column width, gap, and W3C scroll chaining", () => {
      const tokensCss = stripComments(
        fs.readFileSync(path.join(WEB_SRC, "styles/multica-tokens.css"), "utf8"),
      );
      const boardCss = stripComments(
        fs.readFileSync(path.join(WEB_SRC, "styles/v3/board.css"), "utf8"),
      );
      const v5Css = stripComments(
        fs.readFileSync(path.join(WEB_SRC, "styles/work-detail-v5.css"), "utf8"),
      );
      const mobCss = stripComments(
        fs.readFileSync(path.join(WEB_SRC, "styles/v3/mobile-workbench.css"), "utf8"),
      );

      expect(tokensCss).toMatch(/--radius-board-card:\s*10px\s*;/);

      expect(boardCss).toMatch(/\.gs-v2-board-card\s*\{[^}]*padding:\s*14px\s+16px\s*;/);
      expect(boardCss).toMatch(/\.gs-v2-board-column\s*\{[^}]*padding:\s*14px\s*;/);
      expect(boardCss).toMatch(/\.gs-v2-board-column\s*\{[^}]*min-width:\s*296px\s*;/);
      expect(boardCss).toMatch(
        /\.gs-v2-board-column-header\s*\{[^}]*padding:\s*2px\s+4px\s+12px\s*;/,
      );
      expect(boardCss).toMatch(/overscroll-behavior-x:\s*contain\s*;/);
      expect(boardCss).toMatch(/overscroll-behavior-y:\s*auto\s*;/);
      expect(boardCss).toMatch(/gap:\s*18px\s*;/);

      expect(v5Css).toMatch(
        /\.gs-v2-board-scroll\[data-kanban-cols="4"\]\s*\{[^}]*minmax\(292px,\s*1fr\)/,
      );
      expect(v5Css).toMatch(
        /\.gs-v2-board-scroll\[data-kanban-cols="4"\]\s*\{[^}]*gap:\s*18px\s*;/,
      );
      expect(v5Css).toMatch(
        /\.gs-v2-board-scroll\[data-kanban-cols="3"\]\s*\{[^}]*minmax\(296px,\s*1fr\)/,
      );
      expect(v5Css).toMatch(
        /\.gs-v2-board-scroll\[data-kanban-cols="3"\]\s*\{[^}]*gap:\s*18px\s*;/,
      );

      expect(mobCss).toMatch(/\.gs-mob-wb-card\s*\{[^}]*padding:\s*16px\s*;/);
      expect(mobCss).toMatch(/\.gs-mob-wb-card\s*\{[^}]*gap:\s*10px\s*;/);

      for (const [name, content] of [
        ["board.css", boardCss],
        ["work-detail-v5.css", v5Css],
        ["mobile-workbench.css", mobCss],
      ] as const) {
        expect(content, `${name}: no !important`).not.toContain("!important");
        expect(content, `${name}: no fractional px font-size`).not.toMatch(
          /font-size\s*:\s*\d+\.\d+px/,
        );
        expect(content, `${name}: no <11px font-size`).not.toMatch(
          /font-size\s*:\s*(?:[0-9]|10)px\b/,
        );
        expect(content, `${name}: no backdrop-filter`).not.toMatch(/backdrop-filter/i);
        expect(content, `${name}: no left accent bar`).not.toMatch(
          /border-left\s*:\s*(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\b/,
        );
      }
    });
  });

  describe("2. Strict 3-layer WorkItemCard information diet", () => {
    it("renders only 2 clean layers when unassigned with zero high-value signals (no phase row, no 未指派, no empty footer)", () => {
      const item = makeItem({
        id: "wi-quiet",
        number: 223,
        title: "技能升级三选一 UI 动效节奏微调",
        priority: "p2",
        phaseName: "M2 核心战斗闭环",
        assigneeMemberId: null,
        assignee: null,
        checklistDone: 0,
        checklistTotal: 0,
        progressPct: 0,
      });

      render(<WorkItemCard item={item} onOpen={vi.fn()} />);

      const card = screen.getByTestId("kanban-work-item-card-wi-quiet");
      expect(within(card).getByTestId("work-item-priority-label")).toHaveTextContent("P2");
      expect(card.textContent).toContain("WI-223");
      expect(card.textContent).toContain("技能升级三选一 UI 动效节奏微调");
      expect(card.textContent).not.toContain("未指派");
      expect(card.textContent).not.toContain("M2 核心战斗闭环");
      expect(within(card).queryByTestId("work-item-chip-row-wi-quiet")).toBeNull();
      expect(within(card).queryByTestId("work-item-meta-row-wi-quiet")).toBeNull();
      expect(within(card).queryByTestId("work-item-assignee-avatar-wi-quiet")).toBeNull();

      // Title uses relaxed 14px / 1.45 leading
      const titleEl = card.querySelector(".gs-v2-board-card-title");
      expect(titleEl?.className).toContain("text-[14px]");
      expect(titleEl?.className).toContain("leading-[1.45]");
    });

    it("puts circular assignee avatar in Layer 1 top-right and caps Layer 3 to max 2 quiet signals", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const onOpenInDock = vi.fn();
      const onQuickDispatch = vi.fn();
      const onOpenDiscussion = vi.fn();
      const item = makeItem({
        id: "wi-busy",
        number: 204,
        title: "武器合成公式与 DPS 曲线平衡表",
        priority: "p0",
        status: "needs_you",
        needsYouPayload: {
          question: "选择方案 A 还是 B？",
          options: [{ id: "a", label: "A" }],
          askedAt: NOW,
        } as WorkItem["needsYouPayload"],
        assigneeMemberId: ASSIGNEE_MEMBER.memberId,
        assignee: {
          id: ASSIGNEE_MEMBER.memberId,
          kind: "bot",
          displayName: "周程序",
          slug: "dev",
          userId: null,
          avatar: { avatarId: "studio-a-eng-1" },
        },
        checklistDone: 2,
        checklistTotal: 5,
        reportCount: 3,
        phaseName: "M2 核心战斗闭环",
        dueAt: NOW + 2 * DAY_MS,
      });

      render(
        <WorkItemCard
          item={item}
          onOpen={onOpen}
          onOpenInDock={onOpenInDock}
          onQuickDispatch={onQuickDispatch}
          onOpenDiscussion={onOpenDiscussion}
        />,
      );

      const card = screen.getByTestId("kanban-work-item-card-wi-busy");
      const avatarWrap = within(card).getByTestId("work-item-assignee-avatar-wi-busy");
      expect(avatarWrap).toHaveAttribute("aria-label", "周程序");
      expect(avatarWrap.querySelector('[data-avatar-shape="circle"]')).not.toBeNull();
      expect(within(card).queryByTestId("work-item-chip-row-wi-busy")).toBeNull();

      const footer = within(card).getByTestId("work-item-meta-row-wi-busy");
      expect(within(footer).getByTestId("work-item-needs-you-badge-wi-busy")).toHaveTextContent(
        "待拍板",
      );
      expect(within(footer).getByTestId("work-item-subcount-wi-busy")).toHaveTextContent("2/5");
      // Report count and due date are omitted when checklist already fills the secondary slot
      expect(within(footer).queryByTestId("work-item-report-indicator-wi-busy")).toBeNull();

      // Core interactions intact
      await user.click(card);
      expect(onOpen).toHaveBeenCalledWith("wi-busy");
      fireEvent.click(card, { metaKey: true });
      expect(onOpenInDock).toHaveBeenCalledWith("wi-busy");
      await user.click(within(card).getByTestId("work-item-quick-run-wi-busy"));
      expect(onQuickDispatch).toHaveBeenCalledWith(item);
      await user.click(within(card).getByTestId("work-item-quick-chat-wi-busy"));
      expect(onOpenDiscussion).toHaveBeenCalledWith(item);
    });

    it("keeps project badge visible in all-projects cross-board mode", () => {
      const item = makeItem({
        id: "wi-cross",
        number: 88,
        title: "跨项目粒子管线合批",
        priority: "p1",
      });
      render(<WorkItemCard item={item} projectName="余烬纪元" onOpen={vi.fn()} />);
      expect(screen.getByTestId("work-item-project-badge")).toHaveTextContent("余烬纪元");
    });
  });

  describe("3. Redundant task list removed from Board domain", () => {
    it("removes list switcher tab in ProjectBoardHome and falls back legacy boardView='list' to Kanban", async () => {
      const mockEnterProjectTasks = vi.fn();
      const mockOpenRightDockPane = vi.fn();
      workspaceV3HookRef.current = () => ({
        activeDomain: "board",
        boardView: "list",
        setBoardView: vi.fn(),
        setActiveDomain: vi.fn(),
        enterProjectTasks: mockEnterProjectTasks,
        enterProjectBoard: vi.fn(),
        enterProjectComm: vi.fn(),
        openGlobalOverview: vi.fn(),
        globalFilter: "all",
        needsYouCount: 0,
        projectNeedsYouItems: [],
        projectAttentionById: {},
        pinnedProjectIds: [],
      });
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { status: "idle" },
        jobs: [],
        archivedJobsCount: 0,
        archivedDagTasksCount: 0,
      } as never);
      vi.spyOn(api, "listWorkItems").mockResolvedValue({
        items: [makeItem({ id: "wi-1", number: 1, title: "看板任务一" })],
      } as never);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);

      render(
        <StudioContext.Provider value={makeStudio()}>
          <RightDockActionsContext.Provider
            value={{
              openRightDockPane: mockOpenRightDockPane,
              activateRightDockTab: vi.fn(),
              closeRightDockTab: vi.fn(),
              closeRightDock: vi.fn(),
            }}
          >
            <ProjectBoardHome />
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );

      const header = await screen.findByTestId("board-page-header");
      expect(within(header).getByTestId("board-view-switcher-kanban")).toBeInTheDocument();
      expect(within(header).getByTestId("board-view-switcher-gantt")).toBeInTheDocument();
      expect(within(header).getByTestId("board-view-switcher-dependency")).toBeInTheDocument();
      expect(within(header).queryByTestId("board-view-switcher-list")).toBeNull();
      expect(screen.queryByTestId("mobile-board-tab-list")).toBeNull();

      // Legacy "list" boardView renders Kanban instead of ProjectBoardListView
      expect(await screen.findByTestId("project-task-kanban-board")).toBeInTheDocument();
      expect(screen.queryByTestId("board-list-view")).toBeNull();

      // Card click routes to Tasks detail view; Cmd+Click opens RightDock
      const card = await screen.findByTestId("kanban-work-item-card-wi-1");
      fireEvent.click(card);
      expect(mockEnterProjectTasks).toHaveBeenCalledWith(PROJECT.id, {
        navigationMode: "drill",
        itemId: "wi-1",
        subTab: null,
      });
      fireEvent.click(card, { metaKey: true });
      expect(mockOpenRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "work_item",
          payload: { projectId: PROJECT.id, itemId: "wi-1" },
        }),
      );
    });

    it("unmounts Col2DomainHost on single-project board while keeping tasks Col 2 intact", async () => {
      workspaceV3HookRef.current = () => ({
        activeDomain: "board",
        isAllProjectsScope: false,
      });
      const { rerender, container } = render(
        <StudioContext.Provider value={makeStudio()}>
          <Col2DomainHost
            settingsSearchQuery=""
            onSettingsSearchQueryChange={vi.fn()}
          />
        </StudioContext.Provider>,
      );
      expect(container.firstChild).toBeNull();
      expect(screen.queryByTestId("col2-work-panel")).toBeNull();

      workspaceV3HookRef.current = () => ({
        activeDomain: "tasks",
        isAllProjectsScope: false,
      });
      rerender(
        <StudioContext.Provider value={makeStudio()}>
          <Col2DomainHost
            settingsSearchQuery=""
            onSettingsSearchQueryChange={vi.fn()}
          />
        </StudioContext.Provider>,
      );
      expect(await screen.findByTestId("col2-domain-host")).toBeInTheDocument();
      expect(screen.getByTestId("col2-domain-host")).toHaveAttribute("data-domain", "tasks");
    });

    it("removes redundant list tab from GlobalOverviewView all-projects switcher", () => {
      workspaceV3HookRef.current = () => ({
        isAllProjectsScope: true,
        globalFilter: "all",
        overview: {
          totals: {
            totalProjects: 1,
            runningCount: 0,
            needsYouCount: 0,
            blockedCount: 0,
            doneCount: 0,
          },
          projects: [],
        },
        overviewLoading: false,
        overviewError: null,
        setGlobalFilter: vi.fn(),
        refreshOverview: vi.fn(),
      });
      render(
        <StudioContext.Provider value={makeStudio()}>
          <RightDockActionsContext.Provider
            value={{
              openRightDockPane: vi.fn(),
              activateRightDockTab: vi.fn(),
              closeRightDockTab: vi.fn(),
              closeRightDock: vi.fn(),
            }}
          >
            <GlobalOverviewView />
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("global-board-tab-list")).toBeNull();
      expect(screen.getByTestId("global-board-tab-kanban")).toBeInTheDocument();
      expect(screen.getByTestId("global-board-tab-gantt")).toBeInTheDocument();
      expect(screen.getByTestId("global-board-tab-dependency")).toBeInTheDocument();
    });
  });

  describe("4. MobileWorkbenchBoardTab calm 3-layer cards", () => {
    it("removes description paragraph, 未指派 text, and duplicate 查看详情 button while keeping move sheet and detail tap", async () => {
      vi.spyOn(api, "listWorkItems").mockResolvedValue({
        items: [
          makeItem({
            id: "wi-mob",
            number: 17,
            title: "移动端看板留白精修",
            status: "in_progress",
            lifecycleStage: "executing",
            descriptionMd: "这段正文摘要不应该出现在移动看板卡片里。",
            assigneeMemberId: null,
            assignee: null,
          }),
        ],
      } as never);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [] } as never);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);

      render(
        <StudioContext.Provider value={makeStudio()}>
          <MobileWorkbenchBoardTab project={PROJECT} />
        </StudioContext.Provider>,
      );

      const card = await screen.findByTestId("mobile-board-card-wi-mob");
      expect(card.textContent).not.toContain("这段正文摘要不应该出现在移动看板卡片里");
      expect(card.textContent).not.toContain("未指派");
      expect(card.textContent).not.toContain("查看详情");
      expect(card.querySelector("p")).toBeNull();

      // Move sheet still opens from 流转状态 button
      fireEvent.click(screen.getByTestId("mobile-board-move-btn-wi-mob"));
      expect(await screen.findByTestId("mobile-board-move-sheet")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("mobile-board-move-option-completed"));

      // Tapping card body opens detail view
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-board-move-sheet")).toBeNull();
      });
      fireEvent.click(screen.getByTestId("mobile-board-card-open-wi-mob"));
      expect(await screen.findByTestId("mobile-board-task-detail-view")).toBeInTheDocument();
    });
  });
});
