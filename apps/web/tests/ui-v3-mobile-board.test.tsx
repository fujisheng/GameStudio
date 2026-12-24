import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, WorkItem, WorkItemDetail, WorkItemDependency } from "@gamestudio/protocol";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileProjectHeader } from "../src/components/v3/mobile/MobileProjectHeader";
import { MobileWorkItemPage } from "../src/components/v3/mobile/MobileWorkItemPage";
import { ProjectBoardListView } from "../src/components/board/ProjectBoardListView";
import { ProjectBoardGanttView } from "../src/components/board/ProjectBoardGanttView";
import { BoardDependencyView } from "../src/components/v3/board/BoardDependencyView";
import { ProjectOverviewHome } from "../src/components/v3/board/ProjectOverviewHome";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";

const NOW = 1_766_500_000_000;

const TEST_PROJECT: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "肉鸽动作游戏",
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

const WORK_ITEMS: WorkItem[] = [
  {
    id: "wi-1",
    projectId: TEST_PROJECT.id,
    number: 101,
    itemType: "task",
    title: "接入战斗打击感震屏参数",
    descriptionMd: "调整 Hitstop 与相机抖动",
    doneMeans: "",
    status: "in_progress",
    priority: "p0",
    phaseName: "M1",
    tags: [],
    progressPct: 60,
    estimateHours: 8,
    actualHours: null,
    startAt: NOW - 86_400_000,
    dueAt: NOW + 86_400_000,
    completedAt: null,
    parentItemId: null,
    sortOrder: 1,
    ownerMemberId: null,
    assigneeMemberId: null,
    createdByMemberId: null,
    dependsOnItemIds: [],
    healthFlags: [],
    needsYouQuestion: null,
    needsYouOptions: [],
    needsYouAnswer: null,
    needsYouAnsweredAt: null,
    statusReason: null,
    archivedAt: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as WorkItem,
  {
    id: "wi-2",
    projectId: TEST_PROJECT.id,
    number: 102,
    itemType: "milestone",
    title: "输出 Boss 二阶段状态机设计",
    descriptionMd: "整理阶段切换条件",
    doneMeans: "",
    status: "needs_you",
    priority: "p1",
    phaseName: "M1",
    tags: [],
    progressPct: 30,
    estimateHours: 12,
    actualHours: null,
    startAt: NOW,
    dueAt: NOW + 2 * 86_400_000,
    completedAt: null,
    parentItemId: null,
    sortOrder: 2,
    ownerMemberId: null,
    assigneeMemberId: null,
    createdByMemberId: null,
    dependsOnItemIds: ["wi-1"],
    healthFlags: [],
    needsYouQuestion: null,
    needsYouOptions: [],
    needsYouAnswer: null,
    needsYouAnsweredAt: null,
    statusReason: null,
    archivedAt: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as WorkItem,
];

const DEPS: WorkItemDependency[] = [
  {
    itemId: "wi-2",
    dependsOnItemId: "wi-1",
    depType: "blocks",
    lagHours: 0,
    createdAt: NOW,
  },
];

const DETAIL_PAYLOAD: WorkItemDetail = {
  item: WORK_ITEMS[0]!,
  checklists: [],
  dependencies: [],
  dependents: [],
  events: [],
  linkedTickets: [],
  watcherMemberIds: [],
  links: [],
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("UI v3 mobile board header, 5 views, detail page & states", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    clearProjectOverviewCache();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/");
    clearProjectOverviewCache();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders MobileProjectHeader with drawer trigger, P-B 50/50 size=lg switcher and create action", async () => {
    const user = userEvent.setup();
    const onOpenDrawer = vi.fn();
    const onModeChange = vi.fn();
    const onCreateWorkItem = vi.fn();

    render(
      <MobileProjectHeader
        projectName={TEST_PROJECT.name}
        subtitle="项目概览"
        mode="board"
        onModeChange={onModeChange}
        onOpenDrawer={onOpenDrawer}
        onCreateWorkItem={onCreateWorkItem}
        onToggleInspector={vi.fn()}
        triageCount={1}
      />,
    );

    const header = screen.getByTestId("mobile-project-header");
    expect(within(header).getByTestId("mobile-drawer-trigger")).toBeInTheDocument();
    expect(within(header).getByTestId("mobile-header-context")).toHaveTextContent("星际幸存者");
    expect(within(header).getByTestId("mobile-header-create-work-item")).toBeInTheDocument();

    const switcher = within(header).getByTestId("workspace-mode-switcher");
    expect(switcher.className).toContain("h-8");
    expect(switcher.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    const tabs = within(switcher).getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute("data-segment-equal", "true");
    expect(tabs[1]).toHaveAttribute("data-segment-equal", "true");

    await user.click(tabs[1]!);
    expect(onModeChange).toHaveBeenCalledWith("comm");
    await user.click(within(header).getByTestId("mobile-header-create-work-item"));
    expect(onCreateWorkItem).toHaveBeenCalledTimes(1);
    await user.click(within(header).getByTestId("mobile-drawer-trigger"));
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);
  });

  it("renders mobile card list, mobile agenda gantt, and vertical dependency chain", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();

    const { rerender } = render(
      <ProjectBoardListView
        items={WORK_ITEMS}
        onOpen={onOpen}
        onClaim={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );

    const mobileCards = screen.getByTestId("board-list-mobile-cards");
    expect(mobileCards.className).toContain("md:hidden");
    expect(within(mobileCards).getByText("接入战斗打击感震屏参数")).toBeInTheDocument();
    await user.click(within(mobileCards).getByTestId("board-list-mobile-card-wi-1"));
    expect(onOpen).toHaveBeenCalledWith("wi-1");

    rerender(
      <BoardDependencyView
        items={WORK_ITEMS}
        dependencies={DEPS}
        onOpenWorkItem={onOpen}
      />,
    );
    const mobileDeps = screen.getByTestId("board-dependency-mobile-list");
    expect(mobileDeps.className).toContain("md:hidden");
    expect(within(mobileDeps).getByTestId("dependency-mobile-node-wi-2")).toBeInTheDocument();
    await user.click(within(mobileDeps).getByTestId("dependency-mobile-node-wi-2"));
    expect(onOpen).toHaveBeenCalledWith("wi-2");

    rerender(
      <ProjectBoardGanttView
        projectId={TEST_PROJECT.id}
        timeline={{
          projectId: TEST_PROJECT.id,
          nowMs: NOW,
          links: [],
          unscheduledRows: [],
          rows: WORK_ITEMS.map((wi) => ({
            id: wi.id,
            kind: "work_item" as const,
            number: wi.number,
            title: wi.title,
            status: wi.status,
            priority: wi.priority,
            phaseName: wi.phaseName,
            startAt: wi.startAt,
            dueAt: wi.dueAt,
            progressPct: wi.progressPct,
            isMilestone: wi.itemType === "milestone",
            version: wi.version,
            owner: null,
            assignee: null,
            completedAt: null,
            parentItemId: null,
            itemType: wi.itemType,
            tags: [],
            dependsOnItemIds: wi.dependsOnItemIds,
            healthFlags: [],
            needsYouPending: false,
            executions: [],
            estimateHours: wi.estimateHours,
          })) as unknown as import("@gamestudio/protocol").BoardTimelineResponse["rows"],
          rangeStartAt: NOW - 3 * 86_400_000,
          rangeEndAt: NOW + 10 * 86_400_000,
        }}
        loading={false}
        onRefresh={vi.fn()}
        onOpenWorkItem={onOpen}
      />,
    );
    expect(await screen.findByTestId("gantt-mobile-agenda")).toBeInTheDocument();
  });

  it("renders MobileWorkItemPage reusing WorkItemDetailBody with layout='page'", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/work-items/${WORK_ITEMS[0]!.id}`)) {
        return jsonResponse(DETAIL_PAYLOAD);
      }
      if (url.includes("/org/members")) return jsonResponse({ members: [] });
      return jsonResponse({});
    });
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <MobileWorkItemPage
          projectId={TEST_PROJECT.id}
          itemId={WORK_ITEMS[0]!.id}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    const page = screen.getByTestId("mobile-work-item-page");
    expect(page).toBeInTheDocument();
    await waitFor(() => {
      expect(within(page).getByTestId("work-item-right-dock-pane")).toHaveAttribute(
        "data-layout",
        "page",
      );
    });
    await user.click(within(page).getByTestId("mobile-work-item-back"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports empty, loading, and error QA board states on ProjectOverviewHome", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ items: [], members: [] }));

    window.history.replaceState({}, "", "/?qaBoardState=empty");
    const { rerender } = render(
      <ToastProvider>
        <ProjectOverviewHome
          project={TEST_PROJECT}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(await screen.findByTestId("board-empty-state")).toBeInTheDocument();

    window.history.replaceState({}, "", "/?qaBoardState=loading");
    rerender(
      <ToastProvider>
        <ProjectOverviewHome
          project={{ ...TEST_PROJECT, id: "p-loading" }}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(await screen.findByTestId("board-loading-skeleton")).toBeInTheDocument();

    window.history.replaceState({}, "", "/?qaBoardState=error");
    rerender(
      <ToastProvider>
        <ProjectOverviewHome
          project={{ ...TEST_PROJECT, id: "p-error" }}
          onOpenWorkItem={vi.fn()}
          onCreateWorkItem={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(await screen.findByTestId("board-error-state")).toBeInTheDocument();
  });
});
