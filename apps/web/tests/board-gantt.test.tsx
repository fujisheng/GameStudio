import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DAY_MS, type BoardTimelineResponse } from "@gamestudio/protocol";
import {
  GANTT_ZOOM_PX_PER_DAY,
  bucketTimelineRowsForAgenda,
  buildOrthogonalDependencyPath,
  computeGanttBarGeometry,
  computeGanttVirtualRange,
} from "../src/lib/gantt-layout";
import { ProjectBoardGanttView } from "../src/components/board/ProjectBoardGanttView";

describe("gantt-layout & ProjectBoardGanttView", () => {
  it("computes zoom scales, virtualization slices, horizontal culling, orthogonal paths, and agenda buckets", () => {
    expect(GANTT_ZOOM_PX_PER_DAY.day).toBe(44);
    expect(GANTT_ZOOM_PX_PER_DAY.week).toBe(18);
    expect(GANTT_ZOOM_PX_PER_DAY.month).toBe(6);

    const vr = computeGanttVirtualRange(200, 360, 360, 36, 4);
    expect(vr.startIndex).toBe(6);
    expect(vr.endIndex).toBe(24);
    expect(vr.totalHeight).toBe(7200);

    const visibleGeom = computeGanttBarGeometry({
      startAt: 0,
      dueAt: 2 * DAY_MS,
      isMilestone: false,
      rangeStartAt: 0,
      pxPerDay: 44,
      rowIndex: 0,
      scrollLeft: 0,
      viewportWidth: 400,
    });
    expect(visibleGeom.visible).toBe(true);

    const culledGeom = computeGanttBarGeometry({
      startAt: 50 * DAY_MS,
      dueAt: 52 * DAY_MS,
      isMilestone: false,
      rangeStartAt: 0,
      pxPerDay: 44,
      rowIndex: 0,
      scrollLeft: 0,
      viewportWidth: 400,
    });
    expect(culledGeom.visible).toBe(false);

    const path = buildOrthogonalDependencyPath(100, 20, 200, 60);
    expect(path.startsWith("M 100 20")).toBe(true);
    expect(path.endsWith("200 60")).toBe(true);

    const now = Date.UTC(2026, 5, 10, 12, 0, 0);
    const buckets = bucketTimelineRowsForAgenda(
      [
        {
          id: "r-over",
          kind: "work_item",
          number: 1,
          title: "逾期任务",
          itemType: "task",
          status: "in_progress",
          priority: "p1",
          phaseName: "",
          parentItemId: null,
          owner: null,
          assignee: null,
          startAt: now - 3 * DAY_MS,
          dueAt: now - 2 * DAY_MS,
          actualStartAt: null,
          completedAt: null,
          barSource: "explicit",
          isMilestone: false,
          progressPct: 10,
          healthFlags: ["overdue"],
          version: 1,
          canEditSchedule: true,
          executions: [],
        },
      ],
      [
        {
          id: "r-un",
          kind: "work_item",
          number: 2,
          title: "未排期任务",
          itemType: "task",
          status: "planned",
          priority: "p2",
          phaseName: "",
          parentItemId: null,
          owner: null,
          assignee: null,
          startAt: null,
          dueAt: null,
          actualStartAt: null,
          completedAt: null,
          barSource: "unscheduled",
          isMilestone: false,
          progressPct: 0,
          healthFlags: ["unscheduled"],
          version: 1,
          canEditSchedule: true,
          executions: [],
        },
      ],
      now,
    );
    expect(buckets.map((b) => b.key)).toEqual(["overdue", "unscheduled"]);
  });

  it("renders desktop Gantt with unscheduled tray and switches to mobile agenda under 768px", () => {
    const base = Date.UTC(2026, 5, 1, 0, 0, 0);
    const timeline: BoardTimelineResponse = {
      projectId: "p-1",
      nowMs: base + 2 * DAY_MS,
      rangeStartAt: base - 2 * DAY_MS,
      rangeEndAt: base + 14 * DAY_MS,
      rows: [
        {
          id: "wi-1",
          kind: "work_item",
          number: 1,
          title: "核心战斗原型",
          itemType: "feature",
          status: "in_progress",
          priority: "p1",
          phaseName: "M1",
          parentItemId: null,
          owner: null,
          assignee: null,
          startAt: base,
          dueAt: base + 4 * DAY_MS,
          actualStartAt: null,
          completedAt: null,
          barSource: "explicit",
          isMilestone: false,
          progressPct: 40,
          healthFlags: [],
          version: 1,
          canEditSchedule: true,
          executions: [],
        },
      ],
      unscheduledRows: [
        {
          id: "wi-2",
          kind: "work_item",
          number: 2,
          title: "商店界面草图",
          itemType: "design",
          status: "planned",
          priority: "p2",
          phaseName: "",
          parentItemId: null,
          owner: null,
          assignee: null,
          startAt: null,
          dueAt: null,
          actualStartAt: null,
          completedAt: null,
          barSource: "unscheduled",
          isMilestone: false,
          progressPct: 0,
          healthFlags: ["unscheduled"],
          version: 1,
          canEditSchedule: true,
          executions: [],
        },
      ],
      links: [],
    };

    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    const { unmount } = render(
      <ProjectBoardGanttView
        projectId="p-1"
        timeline={timeline}
        onRefresh={vi.fn()}
        onOpenWorkItem={vi.fn()}
      />,
    );
    expect(screen.getByTestId("board-gantt-view")).toBeTruthy();
    expect(screen.getAllByText("核心战斗原型").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByTestId("gantt-unscheduled-tray-toggle"));
    expect(screen.getByText("设为今日起 (+1天)")).toBeTruthy();
    unmount();

    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    render(
      <ProjectBoardGanttView
        projectId="p-1"
        timeline={timeline}
        onRefresh={vi.fn()}
        onOpenWorkItem={vi.fn()}
      />,
    );
    expect(screen.getByTestId("gantt-mobile-agenda")).toBeTruthy();
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
  });

  it("renders full-bleed hosted Gantt with edge zoom/today controls and hides empty unscheduled tray", () => {
    const base = Date.UTC(2026, 5, 1, 0, 0, 0);
    const timeline: BoardTimelineResponse = {
      projectId: "p-1",
      nowMs: base + 2 * DAY_MS,
      rangeStartAt: base - 2 * DAY_MS,
      rangeEndAt: base + 14 * DAY_MS,
      rows: [
        {
          id: "wi-1",
          kind: "work_item",
          number: 1,
          title: "核心战斗原型",
          itemType: "feature",
          status: "in_progress",
          priority: "p1",
          phaseName: "M1",
          parentItemId: null,
          owner: null,
          assignee: null,
          startAt: base,
          dueAt: base + 4 * DAY_MS,
          actualStartAt: null,
          completedAt: null,
          barSource: "explicit",
          isMilestone: false,
          progressPct: 40,
          healthFlags: [],
          version: 1,
          canEditSchedule: true,
          executions: [],
        },
      ],
      unscheduledRows: [],
      links: [],
    };
    const onZoomChange = vi.fn();

    render(
      <ProjectBoardGanttView
        projectId="p-1"
        timeline={timeline}
        hostedInPageHeader
        onZoomChange={onZoomChange}
        onRefresh={vi.fn()}
        onOpenWorkItem={vi.fn()}
      />,
    );

    const view = screen.getByTestId("board-gantt-view");
    expect(view.className).toContain("gs-board-gantt-fullbleed");
    expect(view.className).not.toContain("gs-v2-board-surface");
    expect(view.className).not.toContain("gs-squircle");

    const edgeBar = screen.getByTestId("gantt-floating-microbar");
    expect(edgeBar.textContent).toContain("日");
    expect(edgeBar.textContent).toContain("周");
    expect(edgeBar.textContent).toContain("月");
    expect(edgeBar.textContent).toContain("今天");
    fireEvent.click(screen.getByRole("tab", { name: "日" }));
    expect(onZoomChange).toHaveBeenCalledWith("day");
    expect(screen.queryByTestId("gantt-unscheduled-tray-toggle")).toBeNull();
  });
});
