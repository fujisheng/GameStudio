import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { WorkItem } from "@gamestudio/protocol";
import { ProjectTaskKanbanBoard } from "../src/components/ProjectTaskKanbanBoard";
import { api, type WorkerJob } from "../src/lib/api";

vi.mock("../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      claimWorkItem: vi.fn().mockResolvedValue({ item: {} }),
      transitionWorkItem: vi.fn().mockResolvedValue({ item: {} }),
      getProjectBoardTimeline: vi.fn().mockResolvedValue({
        projectId: "p-1",
        nowMs: Date.now(),
        rangeStartAt: Date.now() - 86_400_000 * 7,
        rangeEndAt: Date.now() + 86_400_000 * 14,
        rows: [],
        unscheduledRows: [],
        links: [],
      }),
    },
  };
});

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  const now = Date.now();
  return {
    id: "wi-1",
    projectId: "p-1",
    number: 1,
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: "录制 Boss 音效",
    descriptionMd: "",
    doneMeans: "",
    itemType: "art",
    status: "planned",
    priority: "p1",
    labels: [],
    phaseName: "",
    ownerMemberId: "m-owner",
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
    progressMode: "manual",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  const now = Date.now();
  return {
    id: "job-linked",
    projectId: "p-1",
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "子执行工单",
    roleLabel: "开发",
    agentId: "antigravity",
    modelId: null,
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "写代码",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "running",
    lastError: null,
    resultSummary: null,
    previewUrl: null,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    ...overrides,
  };
}

describe("ProjectTaskKanbanBoard Phase 1A Work Items fusion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("embeds linked tickets with zero duplicate cards by default (OD-3) and expands on toggle", () => {
    const wi = makeWorkItem({ id: "wi-1", title: "战斗系统改造", status: "in_progress" });
    const linkedJob = makeJob({ id: "job-linked", itemId: "wi-1", taskTitle: "战斗子工单" });
    const soloJob = makeJob({ id: "job-solo", itemId: null, taskTitle: "独立热修" });

    render(
      <ProjectTaskKanbanBoard
        projectId="p-1"
        projectName="测试项目"
        jobs={[linkedJob, soloJob]}
        dagTasks={[]}
        workItems={[wi]}
        orgFeatureFlags={{
          org_member_templates_v1: true,
          org_work_items_board_v1: true,
          org_gantt_view_v1: true,
        }}
        threadStatus="idle"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={() => {}}
        refreshIntervalSec={10}
        lastUpdatedAt={null}
        onRefreshNow={() => {}}
        onSelectJob={() => {}}
        onBackToChat={() => {}}
      />,
    );

    expect(screen.getByTestId("kanban-work-item-card-wi-1")).toBeTruthy();
    expect(screen.getByTestId("kanban-job-card-job-solo")).toBeTruthy();
    // Linked job must NOT appear as a duplicate standalone card by default
    expect(screen.queryByTestId("kanban-job-card-job-linked")).toBeNull();

    // Expanding embedded strip inside WorkItemCard shows the linked job row
    fireEvent.click(screen.getByTestId("work-item-toggle-tickets-wi-1"));
    expect(screen.getByTestId("embedded-ticket-row-job-linked")).toBeTruthy();

    // Toggling "展开底层工单" shows the extra standalone card
    fireEvent.click(screen.getByTestId("board-expand-linked-tickets-toggle"));
    expect(screen.getByTestId("kanban-job-card-job-linked")).toBeTruthy();
  });

  it("supports human zero-ticket claim and complete actions and respects feature flag fallback", async () => {
    const wi = makeWorkItem({ id: "wi-human", assigneeMemberId: null, status: "planned", version: 3 });
    const onRefreshWorkItems = vi.fn();

    const { rerender } = render(
      <ProjectTaskKanbanBoard
        projectId="p-1"
        projectName="测试项目"
        jobs={[]}
        dagTasks={[]}
        workItems={[wi]}
        orgFeatureFlags={{
          org_member_templates_v1: true,
          org_work_items_board_v1: true,
          org_gantt_view_v1: true,
        }}
        onRefreshWorkItems={onRefreshWorkItems}
        threadStatus="idle"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={() => {}}
        refreshIntervalSec={10}
        lastUpdatedAt={null}
        onRefreshNow={() => {}}
        onSelectJob={() => {}}
        onBackToChat={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId("work-item-menu-trigger-wi-human"));
    fireEvent.click(screen.getByTestId("work-item-claim-wi-human"));
    await waitFor(() => {
      expect(api.claimWorkItem).toHaveBeenCalledWith("p-1", "wi-human", 3);
    });

    fireEvent.click(screen.getByTestId("work-item-menu-trigger-wi-human"));
    fireEvent.click(screen.getByTestId("work-item-complete-wi-human"));
    await waitFor(() => {
      expect(api.transitionWorkItem).toHaveBeenCalledWith("p-1", "wi-human", {
        expectedVersion: 3,
        toStatus: "done",
        lifecycleStage: "completed",
      });
    });

    // Disabling feature flag hides view switcher & work item cards cleanly
    rerender(
      <ProjectTaskKanbanBoard
        projectId="p-1"
        projectName="测试项目"
        jobs={[]}
        dagTasks={[]}
        workItems={[wi]}
        orgFeatureFlags={{
          org_member_templates_v1: true,
          org_work_items_board_v1: false,
          org_gantt_view_v1: false,
        }}
        threadStatus="idle"
        loading={false}
        autoRefresh={false}
        onToggleAutoRefresh={() => {}}
        refreshIntervalSec={10}
        lastUpdatedAt={null}
        onRefreshNow={() => {}}
        onSelectJob={() => {}}
        onBackToChat={() => {}}
      />,
    );
    expect(screen.queryByTestId("board-view-switcher")).toBeNull();
    expect(screen.queryByTestId("kanban-work-item-card-wi-human")).toBeNull();
  });
});
