import { act, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorePlan, Project, WorkItem } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  StudioContext,
  type PendingWorkRouteTarget,
  type ProjectViewMode,
  type StudioContextValue,
  type StudioTab,
} from "../src/lib/store";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import {
  WorkspaceV3Provider,
  useWorkspaceV3,
  type WorkspaceV3ContextValue,
} from "../src/lib/v3/workspace-context";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";
import { WorkCol2Panel } from "../src/components/v3/shell/col2/WorkCol2Panel";
import { WorkStandaloneReportView } from "../src/components/v3/board/WorkStandaloneReportView";

const NOW = 1_700_000_000_000;

const PROJECT: Project = {
  id: "proj-promote",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "测试项目",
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

function Harness({
  onReady,
  renderPanels = false,
}: {
  onReady: (api: {
    getV3: () => WorkspaceV3ContextValue;
    getCol2Open: () => boolean;
    getSelectedCreativePlanId: () => string | null;
    emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
    switchToDocs: () => void;
  }) => void;
  renderPanels?: boolean;
}) {
  const [activeTab, setActiveTabState] = useState<StudioTab>("chat");
  const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>("overview");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(PROJECT.id);
  const [col2Open, setCol2Open] = useState<boolean>(true);
  const [selectedTaskReportId, setSelectedTaskReportId] = useState<string | null>(null);
  const [selectedCreativePlanId, setSelectedCreativePlanId] = useState<string | null>(null);
  const [pendingWorkRouteTarget, setPendingWorkRouteTarget] =
    useState<PendingWorkRouteTarget | null>(null);
  const [nonce, setNonce] = useState(1);

  const mockStudio = {
    authStatus: "authenticated",
    projects: [PROJECT],
    selectedProjectId,
    setSelectedProjectId,
    activeTab,
    setActiveTab: (tab: StudioTab) => setActiveTabState(tab),
    projectViewMode,
    setProjectViewMode,
    openProjectView: (pid: string, mode: ProjectViewMode) => {
      setSelectedProjectId(pid);
      setProjectViewMode(mode);
      setActiveTabState("chat");
    },
    col2Open,
    setCol2Open,
    selectedTaskReportId,
    setSelectedTaskReportId,
    selectedCreativePlanId,
    setSelectedCreativePlanId,
    pendingWorkRouteTarget,
    clearPendingWorkRouteTarget: (appliedNonce?: number) => {
      setPendingWorkRouteTarget((cur) =>
        !cur || appliedNonce === undefined || cur.nonce === appliedNonce ? null : cur,
      );
    },
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    workItemsVersionByProject: {},
    refreshAll: vi.fn(),
  } as unknown as StudioContextValue;

  function Capture({ children }: { children?: ReactNode }) {
    const v3 = useWorkspaceV3();
    onReady({
      getV3: () => v3,
      getCol2Open: () => col2Open,
      getSelectedCreativePlanId: () => selectedCreativePlanId,
      emitRoute: (target) => {
        const nextNonce = nonce + 1;
        setNonce(nextNonce);
        setProjectViewMode("board");
        setActiveTabState("chat");
        setPendingWorkRouteTarget({ ...target, nonce: nextNonce });
      },
      switchToDocs: () => {
        setProjectViewMode("knowledge");
        setActiveTabState("chat");
      },
    });
    return <>{children}</>;
  }

  return (
    <StudioContext.Provider value={mockStudio}>
      <WorkspaceV3Provider>
        <Capture>
          {renderPanels ? <HarnessPanels project={PROJECT} col2Open={col2Open} /> : null}
        </Capture>
      </WorkspaceV3Provider>
    </StudioContext.Provider>
  );
}

function HarnessPanels({ project, col2Open }: { project: Project; col2Open: boolean }) {
  const v3 = useWorkspaceV3();
  return (
    <div className="flex">
      {col2Open ? <WorkCol2Panel projectId={project.id} project={project} /> : null}
      {v3.standaloneWorkView ? (
        <WorkStandaloneReportView
          project={project}
          workItems={[]}
          jobs={[]}
          standaloneReportId={v3.selectedStandaloneReportId}
          standaloneWorkView={v3.standaloneWorkView}
          hideBackToBoard={col2Open}
          backLabel="返回任务列表"
          onBackToBoard={() => v3.clearWorkDetailAndStandalone()}
          onOpenWorkItem={() => undefined}
          onOpenStandaloneReport={() => undefined}
          onRefreshBoard={() => undefined}
        />
      ) : null}
    </div>
  );
}

const SAMPLE_WORK_ITEM: WorkItem = {
  id: "wi-combat-1",
  projectId: PROJECT.id,
  number: 1,
  title: "核心战斗弹幕对象池",
  descriptionMd: "",
  status: "in_progress",
  priority: "p1",
  ownerMemberId: "mem-owner",
  assigneeMemberId: null,
  parentItemId: null,
  milestoneId: null,
  phaseName: "",
  isMilestone: false,
  progressPct: 40,
  dueAt: null,
  labels: [],
  version: 1,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as WorkItem;

const SAMPLE_PLAN: ExplorePlan = {
  id: "plan-boss-phase2",
  projectId: PROJECT.id,
  title: "Boss 二阶段弹幕设计方案",
  summary: "分阶段弹幕与前摇提示",
  status: "ready",
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as ExplorePlan;

describe("HF-03 & P1-R2-01 RightDock promote routing after visiting Board", () => {
  beforeEach(() => {
    resetWorkCol2Store();
    clearProjectOverviewCache(PROJECT.id);
    vi.restoreAllMocks();
  });

  it("routes task_report, file_diff, and creative_plan into tasks domain and restores Col 2", async () => {
    resetWorkCol2Store();
    let apiRef!: {
      getV3: () => WorkspaceV3ContextValue;
      getCol2Open: () => boolean;
      getSelectedCreativePlanId: () => string | null;
      emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
      switchToDocs: () => void;
    };

    render(<Harness onReady={(a) => (apiRef = a)} />);

    // Step 1: Visit Board (R5: Board uses full-width layout declaratively; store col2Open stays true)
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 2: Switch to Docs while workEntryDomain stays "board"
    act(() => {
      apiRef.switchToDocs();
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("docs");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 3a: Promote linked task_report -> tasks domain, report tab, Col 2 restored
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: "wi-combat-1",
        subTab: "report",
        standaloneReportId: null,
        standaloneWorkView: null,
        creativePlanId: null,
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().selectedWorkItemId).toBe("wi-combat-1");
      expect(apiRef.getV3().selectedWorkDetailSubTab).toBe("report");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 3b: Re-visit Board & Docs, then promote unlinked file_diff/standalone report
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(true);
    });
    act(() => {
      apiRef.switchToDocs();
    });
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: null,
        subTab: null,
        standaloneReportId: "job-diff-standalone",
        standaloneWorkView: null,
        creativePlanId: null,
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().selectedStandaloneReportId).toBe("job-diff-standalone");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    // Step 3c: Re-visit Board & Docs, then promote creative_plan
    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(true);
    });
    act(() => {
      apiRef.switchToDocs();
    });
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: null,
        subTab: null,
        standaloneReportId: null,
        standaloneWorkView: "creative_plan",
        creativePlanId: "plan-boss-phase2",
      });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getV3().standaloneWorkView).toBe("creative_plan");
      expect(apiRef.getSelectedCreativePlanId()).toBe("plan-boss-phase2");
      expect(apiRef.getCol2Open()).toBe(true);
    });
  });

  it("P1-R2-01: auto-expands 方案草案, highlights active creative_plan, clears old WI-* active state, and avoids duplicate back bars", async () => {
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [SAMPLE_WORK_ITEM] } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], tasks: [] } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
      activePlan: SAMPLE_PLAN,
      plans: [SAMPLE_PLAN],
      expandedTicketsByPlanId: {},
    } as never);
    vi.spyOn(api, "getExplorePlan").mockResolvedValue({
      plan: SAMPLE_PLAN,
      expandedTickets: [],
    } as never);

    let apiRef!: {
      getV3: () => WorkspaceV3ContextValue;
      getCol2Open: () => boolean;
      getSelectedCreativePlanId: () => string | null;
      emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
      switchToDocs: () => void;
    };

    render(<Harness renderPanels onReady={(a) => (apiRef = a)} />);

    // Select a work item first, then visit Board & Docs, then promote creative_plan
    act(() => {
      apiRef.getV3().enterProjectTasks(PROJECT.id, { itemId: SAMPLE_WORK_ITEM.id });
    });
    expect(await screen.findByTestId("col2-work-item-wi-combat-1")).toHaveAttribute("data-active", "true");

    act(() => {
      apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
    });
    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("board");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    act(() => {
      apiRef.switchToDocs();
    });
    act(() => {
      apiRef.emitRoute({
        projectId: PROJECT.id,
        workItemId: null,
        subTab: null,
        standaloneReportId: null,
        standaloneWorkView: "creative_plan",
        creativePlanId: SAMPLE_PLAN.id,
      });
    });

    await waitFor(() => {
      expect(apiRef.getV3().activeDomain).toBe("tasks");
      expect(apiRef.getCol2Open()).toBe(true);
    });

    const toggleBtn = await screen.findByTestId("col2-work-explore-plans-toggle");
    await waitFor(() => expect(toggleBtn).toHaveAttribute("aria-expanded", "true"));

    const planRow = await screen.findByTestId(`col2-work-explore-plan-${SAMPLE_PLAN.id}`);
    expect(planRow).toHaveAttribute("data-active", "true");
    expect(planRow).toHaveAttribute("aria-current", "page");

    const oldWorkRow = await screen.findByTestId("col2-work-item-wi-combat-1");
    expect(oldWorkRow).toHaveAttribute("data-active", "false");

    const planHeader = await screen.findByTestId("work-standalone-plan-header");
    expect(within(planHeader).queryByRole("button", { name: /返回/ })).toBeNull();
    expect(screen.queryByTestId("topbar-back-button")).toBeNull();
  });
});
