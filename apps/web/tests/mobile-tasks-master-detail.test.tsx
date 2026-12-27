import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, WorkItem } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  StudioContext,
  type ProjectViewMode,
  type StudioContextValue,
  type StudioTab,
} from "../src/lib/store";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";
import { ProjectBoardHome } from "../src/components/v3/board/ProjectBoardHome";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";

const NOW = 1_700_000_000_000;

const PROJECT: Project = {
  id: "proj-mob-tasks",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "移动端任务主从测试项目",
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
    id: "wi-mob-1",
    projectId: PROJECT.id,
    number: 1,
    title: "Boss 二阶段弹幕前摇",
    descriptionMd: "补充可读性提示",
    status: "in_progress",
    priority: "p0",
    ownerMemberId: "mem-owner",
    assigneeMemberId: null,
    parentItemId: null,
    milestoneId: null,
    phaseName: "",
    isMilestone: false,
    progressPct: 50,
    dueAt: null,
    labels: [],
    version: 1,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW + 1000,
  },
  {
    id: "wi-mob-2",
    projectId: PROJECT.id,
    number: 2,
    title: "移动端 HUD 字库裁剪",
    descriptionMd: "控制中文字库体积",
    status: "planned",
    priority: "p1",
    ownerMemberId: "mem-owner",
    assigneeMemberId: null,
    parentItemId: null,
    milestoneId: null,
    phaseName: "",
    isMilestone: false,
    progressPct: 0,
    dueAt: null,
    labels: [],
    version: 1,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  },
] as unknown as WorkItem[];

function TasksHarness({ includeMobileTabBar = true }: { includeMobileTabBar?: boolean }) {
  const [activeTab, setActiveTab] = useState<StudioTab>("chat");
  const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>("board");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(PROJECT.id);
  const [col2Open, setCol2Open] = useState<boolean>(true);

  const mockStudio = {
    authStatus: "authenticated",
    projects: [PROJECT],
    selectedProjectId,
    setSelectedProjectId,
    activeTab,
    setActiveTab,
    projectViewMode,
    setProjectViewMode,
    openProjectView: (pid: string, mode: ProjectViewMode) => {
      setSelectedProjectId(pid);
      setProjectViewMode(mode);
      setActiveTab("chat");
    },
    col2Open,
    setCol2Open,
    dagByProject: {},
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
    orgMembersVersionByProject: {},
    members: [],
    currentMemberId: null,
    user: { id: "u-1", username: "owner", displayName: "Owner", role: "owner" },
    orgFeatureFlags: { org_work_items_board_v1: true },
    refreshAll: vi.fn(),
  } as unknown as StudioContextValue;

  return (
    <StudioContext.Provider value={mockStudio}>
      <WorkspaceV3Provider>
        <div className="flex h-screen flex-col">
          <div className="min-h-0 flex-1 overflow-hidden">
            <ProjectBoardHome />
          </div>
          {includeMobileTabBar ? (
            <MobileTabBar
              activeTab="project"
              needsYouCount={0}
              runningAgentsCount={0}
              onSelectTab={() => undefined}
              usage={null}
              usageLoading={false}
              usageError={null}
              quotaOpen={false}
              onQuotaOpenChange={() => undefined}
              onRefreshUsage={() => undefined}
              onOpenQuotaSettings={() => undefined}
            />
          ) : null}
        </div>
      </WorkspaceV3Provider>
    </StudioContext.Provider>
  );
}

describe("P1-R2-03 Mobile tasks master-detail flow", () => {
  beforeEach(() => {
    resetWorkCol2Store();
    clearProjectOverviewCache(PROJECT.id);
    vi.restoreAllMocks();
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: WORK_ITEMS } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], tasks: [] } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
      activePlan: null,
      plans: [],
      expandedTicketsByPlanId: {},
    } as never);
    vi.spyOn(api, "getWorkItemDetail").mockImplementation(async (_pid, id) => {
      const item = WORK_ITEMS.find((w) => w.id === id) ?? WORK_ITEMS[0]!;
      return {
        item,
        events: [],
        links: [],
        checklists: [],
        dependencies: [],
        dependents: [],
        children: [],
        linkedJobs: [],
        linkedTickets: [],
      } as never;
    });
  });

  it("Mobile (390px): opens task list -> detail with ← 返回任务 -> back to list -> detail -> re-tap 任务 tab returns to list", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    const user = userEvent.setup();
    render(<TasksHarness />);

    // 1. Lands on mobile task list (NOT dead-end auto-selected detail)
    const listView = await screen.findByTestId("mobile-tasks-list-view");
    expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();
    const taskRow = await within(listView).findByTestId("col2-work-item-wi-mob-1");

    // 2. Tap task row -> enters detail with ← 返回任务 button
    await user.click(taskRow);
    await screen.findByTestId("work-item-detail-canvas");
    const backBtn = await screen.findByTestId("mobile-task-detail-back");
    expect(backBtn).toHaveTextContent("返回任务");

    // 3. Tap ← 返回任务 -> back to mobile task list
    await user.click(backBtn);
    await screen.findByTestId("mobile-tasks-list-view");
    expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();

    // 4. Re-enter detail, then re-tap bottom 任务 tab -> returns to mobile task list
    await user.click(await screen.findByTestId("col2-work-item-wi-mob-2"));
    await screen.findByTestId("work-item-detail-canvas");
    await user.click(screen.getByTestId("mobile-tab-tasks"));
    await waitFor(() => {
      expect(screen.getByTestId("mobile-tasks-list-view")).toBeInTheDocument();
      expect(screen.queryByTestId("work-item-detail-canvas")).toBeNull();
    });
  });

  it("Desktop (1440px): preserves IssueStudio auto-select with zero back button", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    render(<TasksHarness includeMobileTabBar={false} />);

    await screen.findByTestId("work-item-detail-canvas");
    expect(screen.queryByTestId("mobile-tasks-list-view")).toBeNull();
    expect(screen.queryByTestId("work-detail-back-to-board")).toBeNull();
    expect(screen.queryByTestId("mobile-task-detail-back")).toBeNull();
  });
});
