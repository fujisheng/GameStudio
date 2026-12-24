import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgProjectPermissionsMap, ProjectOrgMember } from "@gamestudio/protocol";
import { CommSidebar } from "../src/components/v3/comm/CommSidebar";
import { CommunicationHome } from "../src/components/v3/comm/CommunicationHome";
import { api } from "../src/lib/api";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import {
  commSelectionStorageKey,
  readCommSelection,
} from "../src/lib/v3/workspace-state";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";

const NOW = 1_766_500_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: false,
  manage_timeline: false,
  assign: false,
  dispatch: false,
  approve_merge: false,
  approve_gate: false,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: false,
  template_manage: false,
  template_use: true,
};

function makeMember(
  memberId: string,
  displayName: string,
  overrides: Partial<ProjectOrgMember> = {},
): ProjectOrgMember {
  return {
    id: `pm-${memberId}`,
    projectId: "p-star",
    memberId,
    kind: "bot",
    slug: memberId,
    displayName,
    userId: null,
    orgRole: "member",
    title: "AI 伙伴",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b02" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
    ...overrides,
  };
}

function makeThread(
  id: string,
  kind: OrgThreadV3["kind"],
  title: string,
  overrides: Partial<OrgThreadV3> = {},
): OrgThreadV3 {
  return {
    id,
    projectId: "p-star",
    kind,
    title,
    ownerMemberId: null,
    workItemId: null,
    isPrivate: kind === "dm",
    participants: [],
    version: 1,
    createdByMemberId: "m-owner",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-owner",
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
    currentMemberId: "m-owner",
    projects: [
      {
        id: "p-star",
        name: "星际幸存者",
        slug: "star-survivor",
        description: "",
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
      },
    ],
    selectedProjectId: "p-star",
    projectViewMode: "comm",
    dispatchOverview: {
      projects: [],
      pendingDecisions: [
        {
          messageId: "dm-1",
          projectId: "p-star",
          projectName: "星际幸存者",
          scope: "project",
          title: "武器合成公式二选一",
          question: "选择方案 A 或 B",
          options: [{ id: "a", label: "采用方案 A" }],
          createdAt: NOW,
        },
      ],
      pendingEvolutions: [],
    },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
    dagByProject: {},
    skills: [],
    queuedChatQuotesByProject: {},
    liveWorkerActivityByTicketId: {},
    members: [],
    can: () => true,
    isProjectOutcomeUnread: () => false,
    isCompletedJobUnread: () => false,
    reportProjectSubviewSignals: vi.fn(),
    reportCompletedJobsSnapshot: vi.fn(),
    consumeQueuedProjectChatQuotes: vi.fn(() => []),
    setProjectKnowledgeCount: vi.fn(),
    openProjectView: vi.fn(),
    setProjectViewMode: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("CommSidebar & selection persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows empty groups state with two create-group entries by default, pinned supervisor badge, and no legacy '团队与机器人' text", async () => {
    const members = [
      makeMember("m-dir", "星领", { orgRole: "director", title: "总管", avatar: { presetId: "b01" } }),
      makeMember("m-dev", "周程序", { title: "主程序 Bot" }),
      makeMember("m-owner", "制作人", { kind: "human", userId: "u-owner", orgRole: "owner" }),
    ];
    vi.spyOn(api, "getPersonalOrgInbox").mockResolvedValue({
      memberId: "m-owner",
      needsYouItems: [],
      assignedToMeItems: [],
      ownedByMeItems: [],
      unclaimedItems: [],
      unreadDecisions: 0,
      deliveries: [],
      directorDigests: [],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ projects: [], totals: { needsYou: 0 }, needsYouWorkItems: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <WorkspaceV3Provider>
          <CommSidebar projectId="p-star" initialMembers={members} initialThreads={[]} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("comm-sidebar-supervisor")).toBeTruthy();
    expect(screen.getByTestId("comm-sidebar-supervisor-badge").textContent).toBe("1");
    expect(screen.getByTestId("comm-sidebar-groups-empty")).toBeTruthy();
    expect(screen.getByTestId("comm-sidebar-create-group-btn")).toBeTruthy();
    expect(screen.getByTestId("comm-sidebar-groups-empty-create-btn")).toBeTruthy();
    expect(screen.getByText("成员（1）")).toBeTruthy();
    expect(document.body.textContent).not.toContain("团队与机器人");

    // Clicking empty create-group opens CreateGroupModal
    fireEvent.click(screen.getByTestId("comm-sidebar-groups-empty-create-btn"));
    expect(await screen.findByTestId("create-group-modal")).toBeTruthy();
  });

  it("falls back to supervisor when persisted comm selection references a missing group or member", async () => {
    window.localStorage.setItem(
      commSelectionStorageKey("p-star"),
      JSON.stringify({ kind: "group", threadId: "missing-thread-id" }),
    );
    const members = [
      makeMember("m-dir", "星领", { orgRole: "director", title: "总管", avatar: { presetId: "b01" } }),
    ];
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(api, "getDirectorDailyDigest").mockResolvedValue({
      digest: {
        projectId: "p-star",
        dateKey: "2026-12-24",
        generatedAt: NOW,
        windowHours: 24,
        directorMemberId: "m-dir",
        directorName: "星领",
        needsYou: [],
        completed: [],
        risksAndBlocked: [],
        inProgressCount: 0,
        slowestInProgress: null,
        budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
        markdownSummary: "",
      },
    });
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
      projectId: "p-star",
      windowDays: 1,
      sinceTs: NOW - 86_400_000,
      coordinationTurns: 0,
      heldTurns: 0,
      coordinationTokens: 0,
      coordinationCostUsd: 0,
      executionTokens: 0,
      executionCostUsd: 0,
      totalCostUsd: 0,
      overheadRatioPct: 0,
      dailyBudgetUsd: null,
      byMember: [],
      byItem: [],
      heldByReason: {},
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/org/threads")) {
        return new Response(JSON.stringify({ threads: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          thread: {
            projectId: "p-star",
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
          items: [],
          projects: [],
          totals: { needsYou: 0 },
          needsYouWorkItems: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <WorkspaceV3Provider>
          <CommunicationHome />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(readCommSelection("p-star")).toEqual({ kind: "supervisor" });
    });
    expect(await screen.findByTestId("supervisor-report-view")).toBeTruthy();
  });

  it("handles large teams (35 members, 60 threads) cleanly without errors", () => {
    const members = [
      makeMember("m-dir", "星领", { orgRole: "director", title: "总管", avatar: { presetId: "b01" } }),
      ...Array.from({ length: 35 }, (_, idx) => makeMember(`m-${idx}`, `成员-${idx}`)),
    ];
    const threads = Array.from({ length: 60 }, (_, idx) =>
      makeThread(`th-${idx}`, idx % 10 === 0 ? "channel" : "dm", `会话-${idx}`, {
        participants: [`m-${idx % 35}`],
      }),
    );

    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <WorkspaceV3Provider>
          <CommSidebar projectId="p-star" initialMembers={members} initialThreads={threads} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    expect(screen.getByText("成员（35）")).toBeTruthy();
    expect(screen.getByTestId("comm-member-session-list")).toBeTruthy();
  });
});
