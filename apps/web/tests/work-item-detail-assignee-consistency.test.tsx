import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  Project,
  ProjectOrgMember,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";

const NOW = 1_767_000_000_000;

const PROJECT: Project = {
  id: "proj-optb",
  name: "GameStudio",
  slug: "gamestudio",
  description: "",
  engineType: "web",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: PROJECT.id,
  memberId: "bot-director",
  kind: "bot",
  slug: "director",
  displayName: "项目总管",
  userId: null,
  orgRole: "director",
  title: "总控",
  avatar: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
} as unknown as ProjectOrgMember;

function makeStudioMock(): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-owner",
      username: "producer",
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
    producerMemberId: "m-owner",
    currentMemberId: "m-owner",
    can: () => true,
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    members: [],
    skills: [],
    openSettings: vi.fn(),
    openProjectView: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    liveWorkerActivityByTicketId: {},
    executionTelemetryByTicketId: {},
    latestTurnOutcomeByThreadId: {},
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
  } as unknown as StudioContextValue;
}

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-optb-1",
    projectId: PROJECT.id,
    number: 151,
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: "聊天界面多消息交互优化",
    descriptionMd: "需要核对展示一致",
    doneMeans: "",
    itemType: "task",
    status: "in_progress",
    lifecycleStage: "executing",
    priority: "p1",
    labels: [],
    phaseName: "",
    ownerMemberId: DIRECTOR.memberId,
    assigneeMemberId: null,
    claimedAt: null,
    requesterMemberId: "m-owner",
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: null,
    dueAt: null,
    actualStartAt: NOW - 10_000,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: false,
    progressPct: 10,
    progressMode: "auto_tickets",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 10_000,
    updatedAt: NOW,
    owner: {
      id: DIRECTOR.memberId,
      kind: "bot",
      displayName: "项目总管",
      slug: "director",
      userId: null,
      avatar: {},
    },
    assignee: null,
    ...overrides,
  };
}

describe("WorkItemDetailCanvas Overview assignee consistency", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows clean delegated name without 委派执行 prefix when assigneeMemberId is null and delegated worker exists", async () => {
    const item = makeWorkItem({
      linkedTickets: [
        {
          id: "tkt-fe-1",
          title: "前端交互改造",
          status: "running",
          ticketStatus: "running",
          agentId: "codex",
          modelId: "gpt-5.3-codex",
          roleLabel: "前端",
          ownerMemberId: DIRECTOR.memberId,
          createdAt: NOW - 10_000,
          updatedAt: NOW - 1_000,
        },
      ],
    });
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: item.linkedTickets ?? [],
      linkedReports: [],
      linkedExplorePlans: [],
    } as never);
    vi.spyOn(api, "getProjectExecutionTrace").mockResolvedValue({
      projectId: PROJECT.id,
      coordinator: {
        agentId: "claude",
        effectiveModelLabel: "Opus",
        modelSource: "explicit",
        status: "idle",
      },
      batches: [],
      nodes: [],
      edges: [],
      steps: [],
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane: vi.fn() } as never}>
          <WorkItemDetailCanvas
            project={PROJECT}
            itemId={item.id}
            workItems={[item]}
            jobs={[]}
            projectMembers={[DIRECTOR]}
            onBackToBoard={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const assigneeSelect = await screen.findByLabelText("工作项执行人");
    expect(assigneeSelect.textContent).toContain("项目总管 · 前端");
    expect(assigneeSelect.textContent).not.toContain("委派执行：");
    expect(assigneeSelect.textContent).not.toContain("未指派");
    expect(assigneeSelect.getAttribute("data-value") ?? "").toBe("");
  });

  it("keeps 未指派 when assigneeMemberId is null and no ticket or job is delegated", async () => {
    const item = makeWorkItem({
      status: "planned",
      lifecycleStage: "backlog",
      linkedTickets: [],
    });
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [],
    } as never);
    vi.spyOn(api, "getProjectExecutionTrace").mockResolvedValue({
      projectId: PROJECT.id,
      coordinator: {
        agentId: "claude",
        effectiveModelLabel: "Opus",
        modelSource: "explicit",
        status: "idle",
      },
      batches: [],
      nodes: [],
      edges: [],
      steps: [],
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane: vi.fn() } as never}>
          <WorkItemDetailCanvas
            project={PROJECT}
            itemId={item.id}
            workItems={[item]}
            jobs={[]}
            projectMembers={[DIRECTOR]}
            onBackToBoard={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const assigneeSelect = await screen.findByLabelText("工作项执行人");
    expect(assigneeSelect.textContent).toBe("未指派");
    expect(assigneeSelect.textContent).not.toContain("委派执行：");
  });
});
