import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeEffectiveTaskProgress } from "@gamestudio/protocol";
import {
  TaskStatusRingIcon,
  buildProgressWedgePath,
  resolveTaskStatusRingKind,
} from "../src/components/v3/shared/TaskStatusRingIcon";
import { TaskDetailHeroHeader } from "../src/components/v3/board/TaskDetailHeroHeader";

vi.mock("../src/components/right-dock", () => ({
  RightDockUtilityCluster: () => null,
}));

describe("Item 126 Stage 1 — Unified TaskStatusRingIcon family & live progress wedge", () => {
  afterEach(() => {
    cleanup();
  });

  it("maps all task statuses and lifecycle stages to the unified ring family kinds", () => {
    expect(resolveTaskStatusRingKind("backlog")).toBe("backlog");
    expect(resolveTaskStatusRingKind("planned")).toBe("backlog");
    expect(resolveTaskStatusRingKind("todo")).toBe("todo");
    expect(resolveTaskStatusRingKind("pending")).toBe("todo");
    expect(resolveTaskStatusRingKind("in_progress")).toBe("in_progress");
    expect(resolveTaskStatusRingKind("running")).toBe("in_progress");
    expect(resolveTaskStatusRingKind("discussing")).toBe("discussing");
    expect(resolveTaskStatusRingKind("in_progress", "planning")).toBe("discussing");
    expect(resolveTaskStatusRingKind("in_progress", "reviewing")).toBe("reviewing");
    expect(resolveTaskStatusRingKind("in_review")).toBe("reviewing");
    expect(resolveTaskStatusRingKind("needs_you")).toBe("reviewing");
    expect(resolveTaskStatusRingKind("blocked")).toBe("blocked");
    expect(resolveTaskStatusRingKind("failed")).toBe("blocked");
    expect(resolveTaskStatusRingKind("done")).toBe("done");
    expect(resolveTaskStatusRingKind("completed")).toBe("done");
    expect(resolveTaskStatusRingKind("merged")).toBe("done");
    expect(resolveTaskStatusRingKind("canceled")).toBe("cancelled");
    expect(resolveTaskStatusRingKind("cancelled")).toBe("cancelled");
    expect(resolveTaskStatusRingKind("stopped")).toBe("cancelled");
  });

  it("renders unified r=6 outer ring across every status with ZERO hardcoded hex literals", () => {
    const cases = [
      { status: "backlog", expectedKind: "backlog" },
      { status: "todo", expectedKind: "todo" },
      { status: "in_progress", expectedKind: "in_progress", progress: 45 },
      { status: "discussing", expectedKind: "discussing", progress: 30 },
      { status: "reviewing", expectedKind: "reviewing" },
      { status: "blocked", expectedKind: "blocked" },
      { status: "done", expectedKind: "done" },
      { status: "cancelled", expectedKind: "cancelled" },
    ] as const;

    for (const c of cases) {
      const { container, unmount } = render(
        <TaskStatusRingIcon
          status={c.status}
          progress={"progress" in c ? c.progress : undefined}
        />,
      );
      const svg = container.querySelector("svg")!;
      expect(svg).not.toBeNull();
      expect(svg.getAttribute("viewBox")).toBe("0 0 16 16");
      expect(svg.getAttribute("data-status-ring-kind")).toBe(c.expectedKind);
      const outer = svg.querySelector('circle[r="6"]');
      expect(outer).not.toBeNull();
      expect(outer!.getAttribute("fill")).toBe("none");
      expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      unmount();
    }
  });

  it("renders done as green outer ring + green inner dot with ZERO checkmark path", () => {
    const { container } = render(<TaskStatusRingIcon status="done" />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("data-status-ring-kind")).toBe("done");
    expect(svg.getAttribute("data-progress-pct")).toBe("100");
    // Must NEVER contain any checkmark <path>
    expect(svg.querySelectorAll("path")).toHaveLength(0);
    const circles = svg.querySelectorAll("circle");
    expect(circles).toHaveLength(2);
    expect(circles[0]!.getAttribute("r")).toBe("6");
    expect(circles[0]!.getAttribute("stroke")).toContain("--success");
    expect(circles[1]!.getAttribute("r")).toBe("2.8");
    expect(circles[1]!.getAttribute("fill")).toContain("--success");
  });

  it("dynamically scales in_progress inner sector wedge path with real progress (20% / 50% / 80% / 0% min starter)", () => {
    const renderPct = (pct: number) => {
      const { container, unmount } = render(
        <TaskStatusRingIcon status="in_progress" progress={pct} />,
      );
      const svg = container.querySelector("svg")!;
      const wedge = svg.querySelector('path[data-progress-wedge="true"]');
      const d = wedge?.getAttribute("d") ?? "";
      const attrPct = svg.getAttribute("data-progress-pct");
      unmount();
      return { d, attrPct };
    };

    const p0 = renderPct(0);
    const p20 = renderPct(20);
    const p50 = renderPct(50);
    const p80 = renderPct(80);

    expect(p0.attrPct).toBe("0");
    expect(p0.d).toBe(buildProgressWedgePath(15));
    expect(p20.attrPct).toBe("20");
    expect(p50.attrPct).toBe("50");
    expect(p80.attrPct).toBe("80");

    expect(p20.d).not.toBe(p50.d);
    expect(p50.d).not.toBe(p80.d);
    expect(p20.d).not.toBe(p80.d);
  });

  it("updates TaskDetailHeroHeader ring wedge live as subtask completion progresses from 25% to 75%", () => {
    const baseItem = {
      id: "wi-ring-1",
      projectId: "proj-1",
      number: 42,
      parentItemId: null,
      milestoneId: null,
      originMessageId: null,
      legacyTaskId: null,
      title: "Boss 三阶段实现",
      descriptionMd: "",
      doneMeans: "",
      itemType: "epic" as const,
      status: "in_progress" as const,
      priority: "p1" as const,
      labels: [],
      phaseName: "",
      ownerMemberId: "m-1",
      assigneeMemberId: null,
      claimedAt: null,
      requesterMemberId: null,
      reviewerMemberId: null,
      needsYouMemberId: null,
      needsYouPayload: null,
      startAt: null,
      dueAt: null,
      actualStartAt: null,
      completedAt: null,
      estimateHours: null,
      actualHours: null,
      isMilestone: false,
      progressPct: 0,
      progressMode: "auto_subtasks" as const,
      waitingNote: null,
      waitingWakeRef: null,
      checkbackAt: null,
      blockedReason: null,
      version: 1,
      archivedAt: null,
      archivedReason: null,
      createdAt: 1000,
      updatedAt: 2000,
    };
    const commonProps = {
      projectName: "测试项目",
      showProjectContext: false,
      item: baseItem,
      hideBackToBoard: true,
      backLabel: "返回",
      backTestId: "back",
      onBackToBoard: vi.fn(),
      isExecutingPulse: false,
      isReviewing: false,
      hasSummaryEntry: false,
      onOpenSummary: vi.fn(),
      onRequestChanges: vi.fn(),
      primaryActionLabel: "完成",
      onPrimaryAction: vi.fn(),
      demotePrimaryCta: false,
      busy: false,
      isBookmarked: false,
      onToggleBookmark: vi.fn(),
      copiedLink: false,
      onCopyLink: vi.fn(),
      moreMenuOpen: false,
      onToggleMoreMenu: vi.fn(),
      onCloseMoreMenu: vi.fn(),
      moreMenuItems: [],
      moreBtnRef: { current: null },
      showPropsToggle: false,
      propsOpen: false,
      onToggleProps: vi.fn(),
    };

    const p25 = computeEffectiveTaskProgress({
      status: baseItem.status,
      totalSubtasks: 4,
      doneSubtasks: 1,
    });
    const { rerender, container } = render(
      <TaskDetailHeroHeader {...commonProps} lifecycleStage="executing" progress={p25} />,
    );
    const svg1 = screen.getByTestId("work-detail-header").querySelector("svg[data-status-ring-kind]")!;
    const d1 = svg1.querySelector('path[data-progress-wedge="true"]')!.getAttribute("d");
    expect(svg1.getAttribute("data-progress-pct")).toBe("25");

    const p75 = computeEffectiveTaskProgress({
      status: baseItem.status,
      totalSubtasks: 4,
      doneSubtasks: 3,
    });
    rerender(
      <TaskDetailHeroHeader {...commonProps} lifecycleStage="executing" progress={p75} />,
    );
    const svg2 = container.querySelector("svg[data-status-ring-kind]")!;
    const d2 = svg2.querySelector('path[data-progress-wedge="true"]')!.getAttribute("d");
    expect(svg2.getAttribute("data-progress-pct")).toBe("75");
    expect(d2).not.toBe(d1);
  });
});
