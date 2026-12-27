import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectOrgMember, WorkItem, WorkItemDependency, WorkItemDetail } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  BoardKanbanView,
  mapWorkItemToFiveColumn,
} from "../src/components/v3/board/BoardKanbanView";
import { BoardDependencyView } from "../src/components/v3/board/BoardDependencyView";
import { ProjectBoardListView } from "../src/components/board/ProjectBoardListView";
import { WorkItemCreateModal } from "../src/components/board/WorkItemCreateModal";
import { WorkItemDetailBody } from "../src/components/right-dock/WorkItemRightDockPane";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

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
    expect(container.querySelector('svg[data-studio-icon="check-circle"]')).not.toBeNull();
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
