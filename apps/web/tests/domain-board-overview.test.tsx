import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectOrgMember, User, WorkItem, WorkItemDependency, WorkItemDetail } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { buildProjectActivity } from "../src/lib/v3/project-activity";
import { STARTUP_PREFERENCE_OPTIONS } from "../src/lib/v3/settings-startup";
import { clearProjectOverviewCache, resetBoardUiState } from "../src/lib/v3/use-project-overview-data";
import { ProjectOverviewRightDockPane } from "../src/components/right-dock/ProjectOverviewRightDockPane";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import fs from "node:fs";
import path from "node:path";
import { BoardKanbanView, mapWorkItemToFiveColumn } from "../src/components/v3/board/BoardKanbanView";
import { BoardDependencyView } from "../src/components/v3/board/BoardDependencyView";
import { ProjectBoardListView } from "../src/components/board/ProjectBoardListView";
import { WorkItemCreateModal } from "../src/components/board/WorkItemCreateModal";
import { WorkItemDetailBody } from "../src/components/right-dock/WorkItemRightDockPane";
import userEvent from "@testing-library/user-event";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { MobileGovernanceHubView } from "../src/components/v3/mobile/MobileGovernanceHubView";
import { MobileProjectSwitcherSheet } from "../src/components/v3/mobile/MobileProjectSwitcherSheet";
import { ProjectSwitcherPopover } from "../src/components/v3/shell/ProjectSwitcherPopover";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";
import { resetMobileNavStackForTests } from "../src/lib/mobile-navigation";

describe("[ui-v3-board-overview]", () => {
  const NOW = 1_766_500_000_000;

  const DAY = 86_400_000;

  const PROJECT: Project = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "肉鸽动作",
    engineType: "unity",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const MEMBER_SUMMARY = {
    id: "m-dev",
    kind: "bot" as const,
    displayName: "周程序",
    slug: "dev",
    userId: null,
    avatar: {},
  };

  const MEMBERS: ProjectOrgMember[] = [
    {
      id: "pm-dev",
      projectId: PROJECT.id,
      memberId: "m-dev",
      kind: "bot",
      slug: "dev",
      displayName: "周程序",
      userId: null,
      orgRole: "member",
      title: "程序",
      reportsToMemberId: null,
      permissions: {} as ProjectOrgMember["permissions"],
      notifyPrefs: {},
      avatar: {},
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    },
  ];

  function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
    return {
      projectId: PROJECT.id,
      parentItemId: null,
      milestoneId: null,
      originMessageId: null,
      legacyTaskId: null,
      title: `工作项 ${overrides.number}`,
      descriptionMd: "",
      doneMeans: "",
      itemType: "task",
      status: "planned",
      priority: "p2",
      labels: [],
      phaseName: "M2",
      ownerMemberId: "m-dev",
      assigneeMemberId: "m-dev",
      claimedAt: null,
      requesterMemberId: null,
      reviewerMemberId: null,
      needsYouMemberId: null,
      needsYouPayload: null,
      startAt: NOW - DAY,
      dueAt: NOW + 3 * DAY,
      actualStartAt: null,
      completedAt: null,
      estimateHours: 8,
      actualHours: null,
      isMilestone: false,
      progressPct: 40,
      progressMode: "manual",
      waitingNote: null,
      waitingWakeRef: null,
      checkbackAt: null,
      blockedReason: null,
      version: 1,
      archivedAt: null,
      archivedReason: null,
      createdAt: NOW - 5 * DAY,
      updatedAt: NOW,
      assignee: MEMBER_SUMMARY,
      owner: MEMBER_SUMMARY,
      ...overrides,
    };
  }

  function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: {
        id: "u-1",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        permissions: [],
        allProjects: true,
        projectAccess: [],
        isActive: true,
        mustChangePassword: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      currentMemberId: "m-producer",
      projects: [PROJECT],
      selectedProjectId: PROJECT.id,
      projectViewMode: "overview",
      activeTab: "chat",
      members: [],
      dagByProject: {},
      dispatchVersionByProject: {},
      workItemsVersionByProject: {},
      orgMembersVersionByProject: {},
      liveWorkerActivityByTicketId: {},
      skills: [],
      openProjectView: vi.fn(),
      setProjectViewMode: vi.fn(),
      openRightDockPane: vi.fn(),
      openWorkerLiveSession: vi.fn(),
      isProjectSubviewUnread: vi.fn(() => false),
      isCompletedJobUnread: vi.fn(() => false),
      bumpProjectDispatchVersion: vi.fn(),
      bumpWorkItemsVersion: vi.fn(),
      sendShortcut: vi.fn(),
      ...overrides,
    } as unknown as StudioContextValue;
  }

  describe("ui-v3 project-activity and board overview", () => {
    beforeEach(() => {
      clearProjectOverviewCache();
      resetBoardUiState();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("buildProjectActivity merges reports, workItems, digest, and turns sorted desc and deduped", () => {
      const entries = buildProjectActivity({
        reports: [
          { id: "r-1", taskTitle: "Boss AI 验收", summary: "通过", updatedAt: NOW - 1000, status: "done" },
          { id: "r-1", taskTitle: "Boss AI 验收", summary: "重复", updatedAt: NOW - 1000, status: "done" },
        ],
        workItems: [makeItem({ id: "w-1", number: 7, title: "武器平衡", updatedAt: NOW - 500 })],
        digest: {
          id: "d-1",
          projectId: PROJECT.id,
          dateKey: "2026-12-24",
          summaryMd: "今日推进顺利",
          highlights: ["完成Boss"],
          risks: [],
          createdAt: NOW,
        } as never,
        turns: [
          { id: "t-1", memberName: "周程序", summary: "修复卡顿", createdAt: NOW - 2000 },
        ],
        limit: 10,
      });
      expect(entries).toHaveLength(4);
      expect(entries.map((e) => e.id)).toEqual(["digest:d-1", "work_item:w-1", "report:r-1", "turn:t-1"]);
    });

    it("RES-P2-02: simplifies startup last_location hint and strips raw 【需要你决定】 prefix from digest activity", () => {
      const lastLocation = STARTUP_PREFERENCE_OPTIONS.find((opt) => opt.value === "last_location");
      expect(lastLocation?.hint).toBe("恢复上次离开时的项目与视图");

      const structuredEntries = buildProjectActivity({
        digest: {
          id: "d-struct",
          projectId: PROJECT.id,
          dateKey: "2026-12-25",
          markdownSummary: "【需要你决定】(2)\n- item:204 武器合成公式二选一\n- item:216 中文字库裁剪\n【已完成】(1)\n- item:198 主角冲刺",
          needsYou: [
            { number: 204, title: "武器合成公式二选一" },
            { number: 216, title: "中文字库裁剪" },
          ],
          completed: [{ number: 198, title: "主角冲刺" }],
          risksAndBlocked: [],
          inProgressCount: 3,
          generatedAt: NOW,
        } as never,
        limit: 5,
      });
      expect(structuredEntries[0]?.summary).toBeDefined();
      expect(structuredEntries[0]?.summary).not.toContain("【需要你决定】");
      expect(structuredEntries[0]?.summary).not.toContain("item:");

      const markdownOnlyEntries = buildProjectActivity({
        digest: {
          id: "d-md-only",
          projectId: PROJECT.id,
          dateKey: "2026-12-25",
          markdownSummary: "【需要你决定】(1)\n- item:204 武器合成公式二选一",
          generatedAt: NOW,
        } as never,
        limit: 5,
      });
      expect(markdownOnlyEntries[0]?.summary).toBeDefined();
      expect(markdownOnlyEntries[0]?.summary).not.toContain("【需要你决定】");
      expect(markdownOnlyEntries[0]?.summary).not.toContain("item:");
      expect(markdownOnlyEntries[0]?.summary).toContain("WI-204");
    });

    it("keeps dock overview milestone summary consistent", async () => {
      const items = [
        makeItem({ id: "w-1", number: 1, title: "Boss 三阶段", priority: "p0", status: "in_progress", labels: ["重点"], progressPct: 60 }),
        makeItem({ id: "w-2", number: 2, title: "音效接入", priority: "p1", status: "done", progressPct: 100 }),
        makeItem({ id: "w-3", number: 3, title: "美术风格拍板", priority: "p0", status: "needs_you", progressPct: 20 }),
      ];
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items } as never);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: PROJECT.id, status: "idle", latestDigest: "M2 推进中" },
        jobs: [],
        archivedJobsCount: 0,
        archivedDagTasksCount: 0,
      } as never);
      vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);

      const studio = makeStudioValue();
      const { container } = render(
        <StudioContext.Provider value={studio}>
          <ProjectOverviewRightDockPane
            payload={{ projectId: PROJECT.id }}
            tab={{ id: "t-1", kind: "project_overview", title: PROJECT.name, singletonKey: "project_overview", openedAt: NOW, payload: { projectId: PROJECT.id } }}
            active
            wide={false}
            toggleWide={vi.fn()}
            openPane={vi.fn()}
            updateTab={vi.fn()}
            closeTab={vi.fn()}
            closeDock={vi.fn()}
            isMobileViewport={false}
          />
        </StudioContext.Provider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("dock-overview-milestone-summary")).toBeTruthy();
      });

      expect(screen.getByTestId("dock-overview-milestone-summary").textContent).toContain("已完成 1/3 项（加权）");
      expect(container.querySelector('[data-testid="dock-overview-milestone-summary"]')).toBeTruthy();
    });
  });
});

describe("[ui-v3-board-views]", () => {
  const NOW = 1_766_500_000_000;

  const DAY = 86_400_000;

  const MEMBER_SUMMARY = {
    id: "m-1",
    kind: "human" as const,
    displayName: "林策",
    slug: "lin",
    userId: "u-1",
    avatar: {},
  };

  const MEMBERS: ProjectOrgMember[] = [
    {
      id: "pm-1",
      projectId: "p-1",
      memberId: "m-1",
      kind: "human",
      slug: "lin",
      displayName: "林策",
      userId: "u-1",
      orgRole: "owner",
      title: "制作人",
      reportsToMemberId: null,
      permissions: {} as ProjectOrgMember["permissions"],
      notifyPrefs: {},
      avatar: {},
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    },
  ];

  function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
    return {
      projectId: "p-1",
      parentItemId: null,
      milestoneId: null,
      originMessageId: null,
      legacyTaskId: null,
      title: `工作项 ${overrides.number}`,
      descriptionMd: "详情描述",
      doneMeans: "通过验收",
      itemType: "task",
      status: "planned",
      priority: "p2",
      labels: [],
      phaseName: "M2",
      ownerMemberId: "m-1",
      assigneeMemberId: "m-1",
      claimedAt: null,
      requesterMemberId: null,
      reviewerMemberId: null,
      needsYouMemberId: null,
      needsYouPayload: null,
      startAt: NOW - DAY,
      dueAt: NOW + 2 * DAY,
      actualStartAt: null,
      completedAt: null,
      estimateHours: 8,
      actualHours: null,
      isMilestone: false,
      progressPct: 30,
      progressMode: "manual",
      waitingNote: null,
      waitingWakeRef: null,
      checkbackAt: null,
      blockedReason: null,
      version: 1,
      archivedAt: null,
      archivedReason: null,
      createdAt: NOW - DAY,
      updatedAt: NOW,
      assignee: MEMBER_SUMMARY,
      owner: MEMBER_SUMMARY,
      ...overrides,
    };
  }

  function makeStudio(): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: {
        id: "u-1",
        username: "admin",
        displayName: "林策",
        role: "admin",
        permissions: [],
        allProjects: true,
        projectAccess: [],
        isActive: true,
        mustChangePassword: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      currentMemberId: "m-1",
      members: [],
      projects: [],
      workItemsVersionByProject: {},
      bumpWorkItemsVersion: vi.fn(),
    } as unknown as StudioContextValue;
  }

  describe("ui-v3 board views", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("maps 7 work-item statuses to 5 kanban columns and renders large list cleanly", () => {
      expect(mapWorkItemToFiveColumn("planned")).toBe("planned");
      expect(mapWorkItemToFiveColumn("in_progress")).toBe("in_progress");
      expect(mapWorkItemToFiveColumn("needs_you")).toBe("needs_you");
      expect(mapWorkItemToFiveColumn("waiting")).toBe("waiting_blocked");
      expect(mapWorkItemToFiveColumn("blocked")).toBe("waiting_blocked");
      expect(mapWorkItemToFiveColumn("done")).toBe("done");
      expect(mapWorkItemToFiveColumn("canceled")).toBe("done");

      const items = Array.from({ length: 105 }, (_, i) =>
        makeItem({
          id: `w-${i}`,
          number: i + 1,
          title: `长标题任务-${i}-用于验证窄列截断不溢出`,
          status: i % 5 === 0 ? "planned" : i % 5 === 1 ? "in_progress" : i % 5 === 2 ? "needs_you" : i % 5 === 3 ? "blocked" : "done",
        }),
      );

      render(
        <BoardKanbanView
          workItems={items}
          jobs={[]}
          dagTasks={[]}
          onOpenWorkItem={vi.fn()}
          onOpenJob={vi.fn()}
          onOpenDagTask={vi.fn()}
        />,
      );

      expect(screen.getByTestId("kanban-column-backlog")).toBeTruthy();
      expect(screen.getByTestId("kanban-column-executing")).toBeTruthy();
      expect(screen.getByTestId("kanban-column-reviewing")).toBeTruthy();
      expect(screen.getByTestId("kanban-column-completed")).toBeTruthy();
      expect(screen.queryByTestId("kanban-column-needs_you")).toBeNull();
    });

    it("renders ProjectBoardListView as a full-bleed grouped Linear table with 7 ordered columns, row navigation, responsive @container rules, and unified done check icon", () => {
      const onOpen = vi.fn();
      const { container } = render(
        <ProjectBoardListView
          items={[
            makeItem({ id: "w-1", number: 42, title: "Boss 三阶段血条优化", phaseName: "M2 核心战斗闭环", status: "in_progress", childCount: 3 }),
            makeItem({ id: "w-2", number: 43, title: "音效回归", status: "done", progressPct: 100 }),
          ]}
          projectMembers={MEMBERS}
          searchQuery="Boss"
          onOpen={onOpen}
          onClaim={vi.fn()}
          onStatusChange={vi.fn()}
        />,
      );
      const listWrap = screen.getByTestId("board-list-view");
      expect(listWrap.className).toContain("gs-board-list-wrap");
      expect(listWrap.className).toContain("gs-board-list-fullbleed");
      expect(listWrap.className).not.toContain("gs-v2-board-surface");
      const table = container.querySelector("table")!;
      expect(table.className).not.toContain("min-w-[740px]");
      const headerEls = screen.getAllByRole("columnheader");
      expect(headerEls.map((th) => th.textContent?.trim())).toEqual([
        "编号",
        "任务标题",
        "优先级",
        "负责人",
        "子单/进度",
        "截止日",
        "操作/快速状态",
      ]);
      expect(headerEls[1]!.className).toContain("min-w-[220px]");
      expect(headerEls[5]!.className).toContain("gs-bl-col-due");
      // Only non-empty groups render (executing + completed; reviewing & backlog omitted)
      expect(screen.getByTestId("board-list-group-executing")).toBeTruthy();
      expect(screen.getByTestId("board-list-group-completed")).toBeTruthy();
      expect(screen.queryByTestId("board-list-group-reviewing")).toBeNull();
      expect(screen.queryByTestId("board-list-group-backlog")).toBeNull();
      expect(screen.getByText("3 子单")).toBeTruthy();
      expect(container.querySelector(".gs-bl-phase-tag")?.textContent).toContain("M2 核心战斗闭环");
      expect(container.querySelector(".gs-dot-success")).toBeNull();
      expect(container.querySelector('svg[data-status-ring-kind="done"]')).not.toBeNull();
      expect(container.querySelectorAll('svg[data-status-ring-kind="done"] path')).toHaveLength(0);
      expect(screen.getByTestId("search-highlight").textContent).toBe("Boss");
      fireEvent.click(screen.getByTestId("board-list-row-w-1"));
      expect(onOpen).toHaveBeenCalledWith("w-1");

      const boardCss = fs.readFileSync(
        path.resolve(__dirname, "../src/styles/v3/board.css"),
        "utf8",
      );
      expect(boardCss).toContain("@container (max-width: 759px)");
      expect(boardCss).toMatch(/@container \(max-width: 759px\)[\s\S]*?\.gs-bl-col-due\s*\{\s*display:\s*none;/);
      expect(boardCss).toMatch(/\.gs-v2-board-scroll-wrap\s*\{[^}]*flex:\s*1 1 0%/);
      expect(boardCss).toMatch(/\.gs-v2-board-scroll\s*\{[^}]*min-height:\s*0/);
      expect(boardCss).toMatch(/@container \(min-width: 1080px\)[\s\S]*?grid-template-rows:\s*minmax\(0,\s*1fr\)/);
    });

    it("renders BoardDependencyView critical path nodes without isolated milestone hijack, shows blocked label/legend, centers parents, and reports cycle error", () => {
      const items = [
        makeItem({ id: "a", number: 1, title: "策划案", estimateHours: 4 }),
        makeItem({ id: "b", number: 2, title: "战斗原型", estimateHours: 10 }),
        makeItem({ id: "c", number: 3, title: "图标草图", estimateHours: 2 }),
      ];
      const deps: WorkItemDependency[] = [
        { dependsOnItemId: "a", itemId: "b", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
      ];
      const onOpen = vi.fn();
      const { rerender, unmount } = render(
        <BoardDependencyView
          items={items}
          dependencies={deps}
          onOpenWorkItem={onOpen}
        />,
      );

      const nodeB = screen.getByTestId("dependency-node-b");
      expect(nodeB.getAttribute("data-critical")).toBe("true");
      fireEvent.click(nodeB);
      expect(onOpen).toHaveBeenCalledWith("b");
      unmount();

      // Connected DAG + 168h isolated milestone + blocked node + 2 parent -> 2 children each
      const richItems = [
        makeItem({ id: "p1", number: 1, title: "压测主任务", estimateHours: 6 }),
        makeItem({ id: "p2", number: 2, title: "公式主任务", estimateHours: 6 }),
        makeItem({ id: "c1", number: 3, title: "子任务 3", estimateHours: 6 }),
        makeItem({ id: "c2", number: 4, title: "子任务 4", estimateHours: 6 }),
        makeItem({ id: "c3", number: 5, title: "子任务 5", estimateHours: 6 }),
        makeItem({ id: "c4", number: 6, title: "子任务 6", estimateHours: 6 }),
        makeItem({ id: "blk", number: 7, title: "签名证书阻塞", status: "blocked", estimateHours: 6 }),
        makeItem({
          id: "ms",
          number: 9,
          title: "M2 里程碑",
          isMilestone: true,
          estimateHours: null,
          startAt: NOW - 3 * DAY,
          dueAt: NOW + 4 * DAY,
        }),
      ];
      const richDeps: WorkItemDependency[] = [
        { dependsOnItemId: "p1", itemId: "c1", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
        { dependsOnItemId: "p1", itemId: "c2", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
        { dependsOnItemId: "p2", itemId: "c3", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
        { dependsOnItemId: "p2", itemId: "c4", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
        { dependsOnItemId: "blk", itemId: "c1", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
      ];
      const { container, rerender: rerenderRich } = render(
        <BoardDependencyView
          items={richItems}
          dependencies={richDeps}
          hostedInPageHeader
          onOpenWorkItem={onOpen}
        />,
      );
      expect(screen.getByTestId("dependency-node-ms").getAttribute("data-critical")).toBe("false");
      expect(screen.getByTestId("dependency-node-c1").getAttribute("data-critical")).toBe("true");
      const criticalPaths = container.querySelectorAll('svg path[data-critical="true"]');
      expect(criticalPaths.length).toBeGreaterThan(0);
      const legend = screen.getByTestId("dependency-floating-legend");
      expect(screen.getByTestId("dependency-purpose-hint").textContent).toContain("梳理任务前后置关系");
      expect(legend.textContent).toContain("12h");
      expect(legend.textContent).not.toContain("168h");
      expect(screen.getByTestId("dependency-legend-blocked").textContent).toContain("阻塞");
      expect(screen.getByTestId("dependency-legend-parallel").textContent).toContain("无前置可并行");
      expect(screen.getByTestId("dependency-edge-blocked-label-blk-c1").textContent).toContain("阻塞");
      expect(screen.getByTestId("dependency-parallel-band").textContent).toContain("无前置 · 可并行支线");
      const blkNode = screen.getByTestId("dependency-node-blk");
      expect(blkNode.getAttribute("data-blocked")).toBe("true");
      expect(blkNode.textContent).toContain("阻塞");

      const topOf = (id: string) => parseFloat(screen.getByTestId(`dependency-node-${id}`).style.top);
      expect(Math.abs(topOf("p1") - (topOf("c1") + topOf("c2")) / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(topOf("p2") - (topOf("c3") + topOf("c4")) / 2)).toBeLessThanOrEqual(2);

      // Zero dependencies shows restrained purpose empty state + parallel branch cards
      rerenderRich(
        <BoardDependencyView
          items={items}
          dependencies={[]}
          hostedInPageHeader
          onOpenWorkItem={onOpen}
          onAddDependency={vi.fn()}
        />,
      );
      expect(screen.getByTestId("dependency-no-links-empty")).toBeTruthy();
      expect(screen.getByTestId("dependency-parallel-band").textContent).toContain("无前置 · 可并行支线 (3)");

      rerenderRich(
        <BoardDependencyView
          items={items}
          dependencies={[
            { dependsOnItemId: "a", itemId: "b", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
            { dependsOnItemId: "b", itemId: "a", depType: "finish_to_start", lagHours: 0, createdAt: NOW },
          ]}
          onOpenWorkItem={onOpen}
        />,
      );
      void rerender;
      expect(screen.getByTestId("dependency-cycle-error").textContent).toContain("检测到循环依赖");
    });

    it("renders WorkItemCreateModal inside Dialog with Esc close and 8 item types", async () => {
      const createSpy = vi.spyOn(api, "createWorkItem").mockResolvedValue({ item: makeItem({ id: "new-1", number: 99 }) } as never);
      const onClose = vi.fn();
      const onCreated = vi.fn();

      render(
        <StudioContext.Provider value={makeStudio()}>
          <WorkItemCreateModal
            projectId="p-1"
            members={MEMBERS}
            currentMemberId="m-1"
            onClose={onClose}
            onCreated={onCreated}
          />
        </StudioContext.Provider>,
      );

      expect(screen.getByTestId("work-item-create-modal")).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.change(screen.getByPlaceholderText("例如：完成 Boss 三阶段血条 UI 稿"), {
        target: { value: "新增存档容错" },
      });
      fireEvent.click(screen.getByRole("button", { name: "创建工作项" }));
      await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
      expect(onCreated).toHaveBeenCalledTimes(1);
    });

    it("renders WorkItemDetailBody in dock and page layouts with inline needs-you reply and dependencies", async () => {
      const detail: WorkItemDetail = {
        item: makeItem({
          id: "w-ny",
          number: 8,
          title: "选择战斗镜头方案",
          status: "needs_you",
          needsYouPayload: {
            question: "使用哪种默认镜头距离？",
            options: [{ id: "opt-1", label: "中景 12m" }],
          },
        }),
        checklists: [{ id: "cl-1", itemId: "w-ny", title: "真机验证", isDone: false, assigneeMemberId: null, sortOrder: 0, doneAt: null, doneByMemberId: null, createdAt: NOW }],
        dependencies: [{ dependsOnItemId: "w-prev", itemId: "w-ny", depType: "finish_to_start", lagHours: 0, createdAt: NOW }],
        dependents: [],
        watcherMemberIds: [],
        events: [{ id: "ev-1", itemId: "w-ny", actorMemberId: "m-1", actorUserId: null, kind: "comment", bodyMd: "等待确认", payload: {}, createdAt: NOW }],
        links: [],
        linkedTickets: [],
      };
      vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: MEMBERS } as never);
      const answerSpy = vi.spyOn(api, "answerWorkItemDecision").mockResolvedValue({} as never);

      render(
        <StudioContext.Provider value={makeStudio()}>
          <WorkItemDetailBody projectId="p-1" itemId="w-ny" layout="page" />
        </StudioContext.Provider>,
      );

      await waitFor(() => expect(screen.getByTestId("work-item-right-dock-pane")).toBeTruthy());
      expect(screen.getByTestId("work-item-right-dock-pane").getAttribute("data-layout")).toBe("page");
      expect(screen.getByTestId("work-item-dependencies-section")).toBeTruthy();
      expect(screen.getByTestId("work-item-needs-you-card")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "中景 12m" }));
      await waitFor(() => {
        expect(answerSpy).toHaveBeenCalledWith("p-1", "w-ny", expect.objectContaining({ choice: "中景 12m" }));
      });
    });
  });
});

describe("[r3-ia-dedupe-board-team-switcher]", () => {
  const NOW = 1_766_800_000_000;

  const ADMIN_USER: User = {
    id: "u-r3-admin",
    username: "admin",
    displayName: "林川",
    role: "admin",
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const LIMITED_USER: User = {
    ...ADMIN_USER,
    id: "u-r3-member",
    username: "member",
    displayName: "成员",
    role: "member",
    permissions: ["view", "discuss"],
  };

  const PROJ_ALPHA: Project = {
    id: "proj-alpha",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "太空肉鸽射击",
    engineType: "unity",
    priority: 95,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJ_BETA: Project = {
    id: "proj-beta",
    name: "余烬纪元",
    slug: "ember-era",
    description: "战术卡牌对战",
    engineType: "web",
    priority: 85,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  class QuietWebSocket {
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function installFetch(user: User = ADMIN_USER) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3989").pathname;

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "m-owner" });
      }
      if (pathname === "/healthz" || pathname === "/api/healthz") {
        return jsonResponse({ status: "ok", ok: true, serverVersion: "0.8.1" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [PROJ_ALPHA, PROJ_BETA] });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: 0,
            runningProjects: 0,
            runningAgents: 0,
            needsYou: 0,
            todaySpendUsd: 0,
            budgetRemainingPct: 100,
          },
          projects: [PROJ_ALPHA, PROJ_BETA].map((proj) => ({
            pulse: {
              id: proj.id,
              projectId: proj.id,
              name: proj.name,
              projectName: proj.name,
              slug: proj.slug,
              description: proj.description,
              engineType: proj.engineType,
              projectStatus: "active",
              status: "idle",
              activeGoal: "M1",
              latestDigest: "正常运行",
              repoPath: null,
              icon: null,
              color: null,
              active: true,
              runningCount: 0,
              queuedCount: 0,
              attentionCount: 0,
              doneTodayCount: 0,
              doneCount: 1,
              totalCount: 2,
              reportCount: 0,
              updatedAt: NOW,
            },
            milestone: null,
            keyItem: null,
            directorSnippet: null,
            runningMembers: [],
            needsYouCount: 0,
            todaySpendUsd: 0,
            health: "normal",
          })),
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            { projectId: PROJ_ALPHA.id, projectName: PROJ_ALPHA.name, runningCount: 0, pendingDecisionCount: 0 },
            { projectId: PROJ_BETA.id, projectName: PROJ_BETA.name, runningCount: 0, pendingDecisionCount: 0 },
          ],
          pendingDecisions: [],
        });
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-owner",
          needsYouItems: [],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 0,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname === "/api/workflows" || pathname === "/api/workflows/templates") {
        return jsonResponse({ templates: [], runs: [] });
      }
      if (pathname === "/api/workflows/runs") {
        return jsonResponse({ runs: [] });
      }
      const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
      if (projectMatch) {
        const pid = decodeURIComponent(projectMatch[1]!);
        const rest = projectMatch[2]!;
        if (rest === "org/members") {
          return jsonResponse({ members: [], orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false } });
        }
        if (rest === "org/threads") {
          return jsonResponse({ threads: [] });
        }
        if (rest === "work-items") {
          return jsonResponse({ items: [] });
        }
        if (rest === "blueprint") {
          return jsonResponse({
            blueprint: {
              projectId: pid,
              stage: "ideation",
              conceptMd: "",
              techDocMd: "",
              artDocMd: "",
              gameplayDocMd: "",
              qaDocMd: "",
              plannedTasks: [],
              pendingAiAction: null,
              updatedAt: NOW,
            },
          });
        }
        if (rest === "dispatch") {
          return jsonResponse({
            thread: {
              projectId: pid,
              status: "idle",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              activeGoal: "",
              latestDigest: "",
              lastError: null,
              createdAt: NOW,
              updatedAt: NOW,
            },
            messages: [],
            jobs: [],
            messagePagination: {
              totalCount: 0,
              hasMoreOlder: false,
              hasMoreNewer: false,
              oldestCursor: null,
              newestCursor: null,
            },
          });
        }
        if (rest === "preview" || rest === "preview/artifacts") {
          return jsonResponse({ items: [], artifacts: [], screenshots: [], reports: [] });
        }
        if (rest === "task-reports") {
          return jsonResponse({ reports: [] });
        }
        if (rest === "knowledge") {
          return jsonResponse({ workspaceRoot: `/repo/${pid}`, counts: { all: 0 }, items: [] });
        }
      }

      return jsonResponse({
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        archetypes: [],
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
        items: [],
        messages: [],
        artifacts: [],
        automations: [],
      });
    });
  }

  function renderApp() {
    return render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
  }

  describe("Trial Polish R3 Track 2: IA dedupe, Workflows -> Team, Creator Studio -> Switcher, Circular badges", () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
      vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
      resetAllProjectsSubViewForTests();
      resetAllProjectsInlineStateForTests();
      resetInboxCategoryFilterForTests();
      resetScopedWorkItemsCacheForTests();
      resetMobileNavStackForTests();
    });

    afterEach(() => {
      cleanup();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: originalHeight });
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      resetAllProjectsSubViewForTests();
      resetAllProjectsInlineStateForTests();
      resetInboxCategoryFilterForTests();
      resetScopedWorkItemsCacheForTests();
    });

    it("removes workflows and creator studio from Global Board (desktop & mobile) and keeps only overview + cross-project board views", async () => {
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
      installFetch();
      const user = userEvent.setup();
      renderApp();

      await user.click(await screen.findByTestId("project-view-tab-board"));
      const boardCol2 = await screen.findByTestId("col2-global-board-panel");

      expect(within(boardCol2).getByTestId("col2-studio-tool-overview")).toBeInTheDocument();
      expect(within(boardCol2).getByTestId("col2-studio-tool-cross_board")).toBeInTheDocument();
      expect(within(boardCol2).queryByTestId("col2-studio-tool-workflows")).toBeNull();
      expect(within(boardCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
      expect(boardCol2.textContent ?? "").not.toMatch(/工作流编排|创意工作室|创作工作室/);

      // Global Board project filter rows have circular badges
      const boardProjRow = within(boardCol2).getByTestId(`col2-global-board-project-${PROJ_ALPHA.id}`);
      const boardBadge = boardProjRow.querySelector(".gs-v2-proj-badge") as HTMLElement | null;
      expect(boardBadge).not.toBeNull();
      expect(boardBadge?.className).toContain("rounded-full");
      expect(boardBadge?.style.borderRadius).toBe("9999px");
      expect(boardBadge).toHaveAttribute("data-avatar-shape", "circle");

      const modeSwitcher = await screen.findByTestId("global-board-mode-switcher");
      expect(
        within(modeSwitcher)
          .getAllByRole("tab")
          .map((el) => el.textContent?.trim()),
      ).toEqual(["总览", "看板", "甘特", "依赖"]);

      // Mobile viewport check
      cleanup();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
      resetAllProjectsSubViewForTests();
      renderApp();

      const projectsTabBtn = await screen.findByTestId("mobile-tab-projects");
      await user.click(projectsTabBtn);
      await waitFor(() => {
        expect(screen.getByTestId("mobile-projects-tab-view")).toBeInTheDocument();
      });
      const projectsList = screen.getByTestId("mobile-projects-list");
      expect(within(projectsList).queryByRole("button", { name: "工作流编排" })).toBeNull();
      expect(within(projectsList).queryByRole("button", { name: "创作工作室" })).toBeNull();
      expect(within(projectsList).queryByRole("button", { name: "创意工作室" })).toBeNull();
    });

    it("removes duplicate collab group from Global Team and makes Workflows uniquely belong to Team (desktop & mobile)", async () => {
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
      installFetch(ADMIN_USER);
      const user = userEvent.setup();
      renderApp();

      await user.click(await screen.findByTestId("project-view-tab-team"));
      const teamCol2 = await screen.findByTestId("col2-global-team-panel");

      expect(within(teamCol2).queryByTestId("col2-studio-group-collab")).toBeNull();
      expect(within(teamCol2).queryByTestId("col2-studio-tool-overview")).toBeNull();
      expect(within(teamCol2).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
      expect(within(teamCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
      expect(within(teamCol2).queryByTestId("col2-studio-tool-discussions")).toBeNull();

      const platformGroup = within(teamCol2).getByTestId("col2-studio-group-platform");
      const toolButtons = Array.from(
        platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']"),
      );
      expect(toolButtons.map((b) => b.getAttribute("data-testid"))).toEqual([
        "col2-studio-tool-member_templates",
        "col2-studio-tool-capabilities",
        "col2-studio-tool-workflows",
        "col2-studio-tool-nodes",
        "col2-studio-tool-users",
      ]);

      await user.click(within(platformGroup).getByTestId("col2-studio-tool-workflows"));
      expect(await screen.findByTestId("workflows-view")).toBeInTheDocument();
      expect(screen.getByTestId("project-view-tab-team")).toHaveAttribute("data-active", "true");
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

      // Re-clicking left rail Team icon while on Workflows must stay on Workflows (not reset to member_templates)
      await user.click(screen.getByTestId("project-view-tab-team"));
      expect(await screen.findByTestId("workflows-view")).toBeInTheDocument();
      expect(within(teamCol2).getByTestId("col2-studio-tool-workflows")).toHaveAttribute("data-active", "true");

      // Verify permission gating (4 tools without user_manage)
      cleanup();
      resetAllProjectsSubViewForTests();
      vi.restoreAllMocks();
      installFetch(LIMITED_USER);
      renderApp();
      await user.click(await screen.findByTestId("project-view-tab-team"));
      const limitedTeamCol2 = await screen.findByTestId("col2-global-team-panel");
      const limitedPlatform = within(limitedTeamCol2).getByTestId("col2-studio-group-platform");
      expect(limitedPlatform.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(4);
      expect(within(limitedTeamCol2).queryByTestId("col2-studio-tool-users")).toBeNull();

      // Mobile viewport Team check via pushed 工作室治理 hub
      cleanup();
      resetAllProjectsSubViewForTests();
      vi.restoreAllMocks();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
      installFetch(ADMIN_USER);
      renderApp();
      await user.click(await screen.findByTestId("mobile-tab-me"));
      await user.click(await screen.findByTestId("mobile-me-governance"));
      expect(await screen.findByTestId("mobile-governance-hub-view")).toBeInTheDocument();
      await user.click(await screen.findByTestId("mobile-governance-tool-workflows"));
      await waitFor(() => {
        expect(screen.getByTestId("mobile-pushed-tool-header")).toHaveTextContent("工作流编排");
      });
      expect(screen.queryByRole("button", { name: "创作工作室" })).toBeNull();
      expect(screen.queryByRole("button", { name: "项目总览" })).toBeNull();
      expect(screen.queryByRole("button", { name: "全局调度" })).toBeNull();
      expect(screen.queryByRole("button", { name: "讨论室" })).toBeNull();
    });

    it("opens Creator Studio from desktop Switcher footer without breaking single-project or all-projects scope", async () => {
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "false");
      window.localStorage.setItem("gamestudio_selected_project_id", PROJ_ALPHA.id);
      installFetch();
      const user = userEvent.setup();
      renderApp();

      const trigger = await screen.findByTestId("project-switcher-trigger");
      expect(trigger).toHaveAttribute("data-scope", "project");

      // Open Switcher and verify Creator Studio sits directly adjacent to New Project
      await user.click(trigger);
      const pop = await screen.findByTestId("project-switcher-popover");
      const creatorBtn = within(pop).getByTestId("project-switcher-creator-studio");
      const createProjBtn = within(pop).getByTestId("project-switcher-create-project");
      expect(creatorBtn).toHaveTextContent("创意工作室");
      expect(creatorBtn.nextElementSibling).toBe(createProjBtn);

      // Click Creator Studio from Single-Project scope -> stays data-scope="project"
      await user.click(creatorBtn);
      expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
      expect(screen.queryByTestId("col2-domain-host")).toBeNull();
      expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "project");

      // Clicking a Col 1 domain exits Creator Studio back to single-project workspace
      await user.click(screen.getByTestId("rail-nav-tasks"));
      await waitFor(() => {
        expect(screen.queryByTestId("game-creator-studio")).toBeNull();
        expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "project");
      });

      // Re-open Creator Studio and exit via selecting a project in Switcher
      await user.click(screen.getByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-creator-studio"));
      expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
      await user.click(screen.getByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId(`project-switcher-item-${PROJ_BETA.id}`));
      await waitFor(() => {
        expect(screen.queryByTestId("game-creator-studio")).toBeNull();
      });

      // Switch to All-Projects scope -> open Creator Studio -> stays data-scope="all"
      await user.click(screen.getByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

      await user.click(screen.getByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-creator-studio"));
      expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
      expect(screen.queryByTestId("col2-domain-host")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

      // Clicking same domain (tasks) exits Creator Studio staying data-scope="all"
      await user.click(screen.getByTestId("rail-nav-tasks"));
      await waitFor(() => {
        expect(screen.queryByTestId("game-creator-studio")).toBeNull();
        expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");
      });
    });

    it("renders circular project avatar badges in desktop ProjectSwitcherPopover and mobile MobileProjectSwitcherSheet, and places Creator Studio next to New Project", async () => {
      const user = userEvent.setup();
      const { unmount } = render(
        <ProjectSwitcherPopover
          open={true}
          projects={[PROJ_ALPHA, PROJ_BETA]}
          activeProjectId={PROJ_ALPHA.id}
          pinnedProjectIds={[]}
          attentionById={{}}
          runningCountById={{}}
          isAllProjectsScope={false}
          onSelectProject={vi.fn()}
          onOpenAllProjects={vi.fn()}
          onCreateProject={vi.fn()}
          onClose={vi.fn()}
        />,
      );

      const deskPop = screen.getByTestId("project-switcher-popover");
      const deskBadges = [
        within(deskPop).getByTestId("project-switcher-all-projects").querySelector(".gs-v2-proj-badge"),
        within(deskPop).getByTestId(`project-switcher-item-${PROJ_ALPHA.id}`).querySelector(".gs-v2-proj-badge"),
        within(deskPop).getByTestId(`project-switcher-item-${PROJ_BETA.id}`).querySelector(".gs-v2-proj-badge"),
      ] as HTMLElement[];

      for (const badge of deskBadges) {
        expect(badge).not.toBeNull();
        expect(badge.className).toContain("rounded-full");
        expect(badge.style.borderRadius).toBe("9999px");
        expect(badge).toHaveAttribute("data-avatar-shape", "circle");
      }

      const deskCreator = within(deskPop).getByTestId("project-switcher-creator-studio");
      const deskCreate = within(deskPop).getByTestId("project-switcher-create-project");
      expect(deskCreator).toHaveTextContent("创意工作室");
      expect(deskCreator.nextElementSibling).toBe(deskCreate);
      unmount();

      const onClose = vi.fn();
      render(
        <MobileProjectSwitcherSheet
          open={true}
          onClose={onClose}
          projects={[PROJ_ALPHA, PROJ_BETA]}
          activeProjectId={PROJ_ALPHA.id}
          canManageProjects={true}
          onSelectProject={vi.fn()}
          onOpenAllProjects={vi.fn()}
          onCreateProject={vi.fn()}
        />,
      );

      const mobSheet = screen.getByTestId("mobile-project-sheet");
      const mobBadges = [
        within(mobSheet).getByTestId("mobile-project-sheet-all-projects").querySelector(".gs-mob-proj-badge"),
        within(mobSheet).getByTestId(`mobile-project-sheet-item-${PROJ_ALPHA.id}`).querySelector(".gs-mob-proj-badge"),
        within(mobSheet).getByTestId(`mobile-project-sheet-item-${PROJ_BETA.id}`).querySelector(".gs-mob-proj-badge"),
      ] as HTMLElement[];

      for (const badge of mobBadges) {
        expect(badge).not.toBeNull();
        expect(badge.className).toContain("rounded-full");
        expect(badge.style.borderRadius).toBe("9999px");
        expect(badge).toHaveAttribute("data-avatar-shape", "circle");
      }

      const mobCreator = within(mobSheet).getByTestId("mobile-project-sheet-creator-studio");
      const mobCreate = within(mobSheet).getByTestId("mobile-project-sheet-create-project");
      expect(mobCreator).toHaveTextContent("创意工作室");
      expect(mobCreator.nextElementSibling).toBe(mobCreate);

      await user.click(mobCreator);
      expect(onClose).toHaveBeenCalledTimes(1);

      // MobileGovernanceHubView stays deduplicated with 5 global tools
      render(
        <MobileGovernanceHubView
          canManageUsers={true}
          onBack={vi.fn()}
          onSelectTool={vi.fn()}
        />,
      );
      const govHub = screen.getByTestId("mobile-governance-hub-view");
      expect(govHub.textContent ?? "").not.toMatch(/创意工作室|创作工作室/);
      expect(within(govHub).getByTestId("mobile-governance-tool-workflows")).toBeInTheDocument();
    });

    it("opens and exits Creator Studio cleanly on mobile via MobileProjectSwitcherSheet and pushed header", async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
      window.localStorage.setItem("gamestudio_v8_all_projects_scope", "false");
      window.localStorage.setItem("gamestudio_selected_project_id", PROJ_ALPHA.id);
      installFetch();
      const user = userEvent.setup();
      renderApp();

      await user.click(await screen.findByTestId("mobile-project-pill"));
      const sheet = await screen.findByTestId("mobile-project-sheet");
      await user.click(within(sheet).getByTestId("mobile-project-sheet-creator-studio"));
      expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();

      await user.click(screen.getByTestId("mobile-pushed-tool-back"));
      await waitFor(() => {
        expect(screen.queryByTestId("game-creator-studio")).toBeNull();
      });
    });
  });
});
