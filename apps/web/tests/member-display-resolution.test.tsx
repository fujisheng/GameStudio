import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BotTurn,
  OrgMemberProposal,
  ProjectOrgMember,
  WorkItem,
  WorkItemDetail,
} from "@gamestudio/protocol";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const RAW_OWNER_UUID = "66887fe7-6596-4834-aaf1-123456789abc";
const UNKNOWN_UUID = "99999999-aaaa-4bbb-8ccc-000000000001";

const mockStudioState = {
  currentMemberId: RAW_OWNER_UUID,
  user: {
    id: "u-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    avatarId: "preset-1",
    avatarUrl: null,
  },
  members: [
    {
      id: RAW_OWNER_UUID,
      kind: "human" as const,
      displayName: "制作人(我)",
      roleProfileId: "role-1",
      userId: "u-admin",
      isActive: true,
      agentOverride: {},
      avatar: { avatarId: "preset-1" },
    },
  ],
  workItemsVersionByProject: { "p-1": 0 },
  orgMembersVersionByProject: { "p-1": 0 },
  orgMessagesVersionByProject: { "p-1": 0 },
  orgTurnsVersionByProject: { "p-1": 0 },
  bumpWorkItemsVersion: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => mockStudioState,
  useStudio: () => mockStudioState,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: vi.fn(),
    }),
  };
});

import { api } from "../src/lib/api";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  formatMemberDisplayLabel,
  looksLikeRawMemberId,
  resolveMemberDisplay,
} from "../src/lib/member-display";
import { WorkItemRightDockPane } from "../src/components/right-dock/WorkItemRightDockPane";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { WorkItemCreateModal } from "../src/components/board/WorkItemCreateModal";
import { ProjectBoardListView } from "../src/components/board/ProjectBoardListView";
import { OrgThreadsPanel } from "../src/components/team/OrgThreadsPanel";
import { OrgMemberProposalsCard } from "../src/components/team/OrgMemberProposalsCard";

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-1",
    projectId: "p-1",
    number: 1,
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: "验收测试工作项 v0.6.0",
    descriptionMd: "",
    doneMeans: "",
    itemType: "task",
    status: "in_progress",
    priority: "p1",
    labels: [],
    phaseName: "",
    ownerMemberId: RAW_OWNER_UUID,
    assigneeMemberId: RAW_OWNER_UUID,
    claimedAt: NOW,
    requesterMemberId: null,
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: null,
    dueAt: null,
    actualStartAt: NOW,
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
    createdAt: NOW,
    updatedAt: NOW,
    owner: {
      id: RAW_OWNER_UUID,
      kind: "human",
      displayName: "制作人(我)",
      slug: "u-admin",
      userId: "u-admin",
      avatar: {},
    },
    assignee: {
      id: RAW_OWNER_UUID,
      kind: "human",
      displayName: "制作人(我)",
      slug: "u-admin",
      userId: "u-admin",
      avatar: {},
    },
    ...overrides,
  };
}

describe("Member display resolution helpers & raw UUID guards", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("detects raw UUIDs and internal member IDs and formats (我) without duplication", () => {
    expect(looksLikeRawMemberId(RAW_OWNER_UUID)).toBe(true);
    expect(looksLikeRawMemberId("member-user-66887fe7")).toBe(true);
    expect(looksLikeRawMemberId("bot-a1b2c3d4e5f6")).toBe(true);
    expect(looksLikeRawMemberId("制作人")).toBe(false);
    expect(looksLikeRawMemberId("项目总管")).toBe(false);

    expect(formatMemberDisplayLabel("制作人", true)).toBe("制作人(我)");
    expect(formatMemberDisplayLabel("制作人(我)", true)).toBe("制作人(我)");
    expect(formatMemberDisplayLabel("制作人（我）", true)).toBe("制作人（我）");
    expect(formatMemberDisplayLabel("策划小王", false)).toBe("策划小王");
  });

  it("resolves display names from project members, global studio members, or hydrated summaries and hides unknown UUIDs", () => {
    const map = buildMemberDisplayMap(
      [
        {
          id: RAW_OWNER_UUID,
          kind: "human",
          displayName: "制作人",
          userId: "u-admin",
          avatar: { avatarId: "preset-1" },
        },
        {
          memberId: "bot-dir",
          kind: "bot",
          displayName: "项目总管",
        },
      ],
      { currentMemberId: RAW_OWNER_UUID, currentUserId: "u-admin", currentUser: mockStudioState.user },
    );

    const owner = resolveMemberDisplay(RAW_OWNER_UUID, map);
    expect(owner.displayName).toBe("制作人(我)");
    expect(owner.isUnknown).toBe(false);
    expect(owner.avatarId).toBe("preset-1");

    const unknown = resolveMemberDisplay(UNKNOWN_UUID, map);
    expect(unknown.displayName).toBe("未知成员");
    expect(unknown.isUnknown).toBe(true);

    const opts = buildMemberSelectOptions({
      members: [],
      extraMembers: [
        { id: RAW_OWNER_UUID, kind: "human", displayName: "制作人(我)" },
      ],
      selectedMemberId: UNKNOWN_UUID,
      emptyOption: { value: "", label: "未指派（待认领）" },
      currentMemberId: RAW_OWNER_UUID,
      currentUserId: "u-admin",
      currentUser: mockStudioState.user,
    });
    expect(opts.find((o) => o.value === RAW_OWNER_UUID)?.label).toBe("制作人(我)");
    expect(opts.find((o) => o.value === UNKNOWN_UUID)?.label).toBe("未知成员");
  });

  it("WorkItemRightDockPane resolves 执行人 from hydrated assignee summary even when project members list omits it", async () => {
    const detail: WorkItemDetail = {
      item: makeWorkItem(),
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [UNKNOWN_UUID],
      events: [
        {
          id: "ev-1",
          itemId: "wi-1",
          actorMemberId: RAW_OWNER_UUID,
          actorUserId: "u-admin",
          actorDisplayName: null,
          kind: "claim",
          bodyMd: "",
          payload: {},
          createdAt: NOW,
        },
      ],
      links: [],
      linkedTickets: [],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: {} as never,
    });

    render(
      <WorkItemRightDockPane
        tab={{
          id: "tab-wi-1",
          kind: "work_item",
          singletonKey: "wi:p-1:wi-1",
          payload: { projectId: "p-1", itemId: "wi-1" },
          openedAt: NOW,
        }}
        payload={{ projectId: "p-1", itemId: "wi-1" }}
        active
        wide={false}
        isMobileViewport={false}
        openPane={vi.fn()}
        updateTab={vi.fn()}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("work-item-right-dock-pane")).toBeTruthy();
    });
    const assigneeSelect = screen.getByTestId("work-item-assignee-select");
    expect(assigneeSelect.textContent).toContain("制作人(我)");
    expect(assigneeSelect.textContent).not.toContain(RAW_OWNER_UUID);
    expect(screen.getByTestId("work-item-right-dock-pane").textContent).not.toContain(UNKNOWN_UUID);
    expect(screen.getByTestId("work-item-right-dock-pane").textContent).toContain("未知成员");
  });

  it("WorkItemRightDockPane gracefully displays 未知成员 when assignee UUID is absent everywhere", async () => {
    const detail: WorkItemDetail = {
      item: makeWorkItem({ assigneeMemberId: UNKNOWN_UUID, assignee: null }),
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
    };
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      effectivePermissions: {} as never,
    });

    render(
      <WorkItemRightDockPane
        tab={{
          id: "tab-wi-2",
          kind: "work_item",
          singletonKey: "wi:p-1:wi-1",
          payload: { projectId: "p-1", itemId: "wi-1" },
          openedAt: NOW,
        }}
        payload={{ projectId: "p-1", itemId: "wi-1" }}
        active
        wide={false}
        isMobileViewport={false}
        openPane={vi.fn()}
        updateTab={vi.fn()}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("work-item-assignee-select")).toBeTruthy();
    });
    const assigneeSelect = screen.getByTestId("work-item-assignee-select");
    expect(assigneeSelect.textContent).toContain("未知成员");
    expect(assigneeSelect.textContent).not.toContain(UNKNOWN_UUID);
  });

  it("WorkItemCreateModal, ProjectBoardListView, OrgThreadsPanel, OrgMemberProposalsCard, and BotTurnReplayRightDockPane never expose raw UUIDs", async () => {
    const botMember: ProjectOrgMember = {
      id: "pm-bot",
      projectId: "p-1",
      memberId: "bot-dir",
      kind: "bot",
      slug: "director",
      displayName: "项目总管",
      userId: null,
      orgRole: "director",
      title: "总管",
      reportsToMemberId: null,
      permissions: {} as never,
      notifyPrefs: {},
      avatar: {},
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    };

    const { unmount: u1 } = render(
      <WorkItemCreateModal
        projectId="p-1"
        members={[botMember]}
        currentMemberId={RAW_OWNER_UUID}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );
    expect(screen.getByTestId("work-item-create-modal").textContent).not.toContain(RAW_OWNER_UUID);
    expect(screen.getByTestId("work-item-create-modal").textContent).toContain("制作人(我)");
    u1();

    const { unmount: u2 } = render(
      <ProjectBoardListView
        items={[makeWorkItem({ assigneeMemberId: UNKNOWN_UUID, assignee: null })]}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onStatusChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("board-list-view").textContent).toContain("未知成员");
    expect(screen.getByTestId("board-list-view").textContent).not.toContain(UNKNOWN_UUID);
    u2();

    vi.spyOn(api, "listOrgThreads").mockResolvedValue({
      threads: [
        {
          id: "th-1",
          projectId: "p-1",
          kind: "channel",
          title: "研发",
          ownerMemberId: null,
          workItemId: null,
          isPrivate: false,
          participants: [],
          version: 1,
          createdByMemberId: RAW_OWNER_UUID,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: {
        id: "th-1",
        projectId: "p-1",
        kind: "channel",
        title: "研发",
        ownerMemberId: null,
        workItemId: null,
        isPrivate: false,
        participants: [],
        version: 1,
        createdByMemberId: RAW_OWNER_UUID,
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [
        {
          id: "msg-1",
          projectId: "p-1",
          threadId: "th-1",
          msgType: "chat",
          authorMemberId: UNKNOWN_UUID,
          authorUserId: null,
          authorDisplayName: "",
          authorKind: "human",
          replyToMessageId: null,
          workItemId: null,
          subject: "",
          bodyMd: "你好",
          payload: {},
          hopCount: 0,
          idempotencyKey: null,
          version: 1,
          createdAt: NOW,
        },
      ],
    });
    const { unmount: u3 } = render(<OrgThreadsPanel projectId="p-1" members={[botMember]} />);
    await waitFor(() => {
      expect(screen.getByText("你好")).toBeTruthy();
    });
    expect(screen.getByTestId("org-threads-panel").textContent).not.toContain(UNKNOWN_UUID);
    u3();

    const proposal: OrgMemberProposal = {
      id: "prop-raw",
      projectId: "p-1",
      proposedByMemberId: UNKNOWN_UUID,
      proposedByDisplayName: "",
      proposedByTurnId: null,
      kind: "bot",
      templateIdOrSlug: null,
      archetypeId: null,
      displayName: "测试 Bot",
      title: "",
      orgRole: "member",
      purposeMd: "",
      reportsToMemberId: null,
      readScope: {},
      permissions: {},
      budget: {},
      status: "pending",
      decisionNote: null,
      decidedByUserId: null,
      decidedByMemberId: null,
      decidedAt: null,
      createdMemberId: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [proposal] });
    const { unmount: u4 } = render(
      <OrgMemberProposalsCard projectId="p-1" canManageOrg={false} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("org-proposal-prop-raw")).toBeTruthy();
    });
    expect(screen.getByTestId("org-proposal-prop-raw").textContent).not.toContain(UNKNOWN_UUID);
    u4();

    const turn: BotTurn = {
      id: "turn-raw",
      projectId: "p-1",
      memberId: UNKNOWN_UUID,
      memberDisplayName: "",
      triggerKind: "manual",
      triggerMessageId: null,
      triggerDeliveryId: null,
      triggerItemId: null,
      triggerTicketId: null,
      threadId: null,
      onBehalfOfMemberId: null,
      onBehalfOfUserId: null,
      idempotencyKey: null,
      hopCount: 0,
      status: "completed",
      outcome: "acted",
      heldReason: null,
      providerId: "opencode2",
      modelId: null,
      modelEffort: null,
      driverName: "acp-bot",
      readScopeTier: "R0",
      inputSnapshot: {},
      contextRefs: [],
      actions: [],
      outputText: "ok",
      errorMessage: null,
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
      estimatedCostUsd: 0,
      toolCallCount: 0,
      durationMs: 10,
      startedAt: NOW,
      endedAt: NOW + 10,
      createdAt: NOW,
      updatedAt: NOW,
    };
    vi.spyOn(api, "getBotTurnDetail").mockResolvedValue({ turn });
    render(
      <BotTurnReplayRightDockPane
        tab={{
          id: "tab-bt",
          kind: "bot_turn_replay",
          singletonKey: "bturn:p-1:turn-raw",
          payload: { projectId: "p-1", turnId: "turn-raw", memberId: UNKNOWN_UUID },
          openedAt: NOW,
        }}
        payload={{ projectId: "p-1", turnId: "turn-raw", memberId: UNKNOWN_UUID }}
        active
        wide={false}
        isMobileViewport={false}
        openPane={vi.fn()}
        updateTab={vi.fn()}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("bot-turn-replay-pane")).toBeTruthy();
    });
    expect(screen.getByTestId("bot-turn-replay-pane").textContent).not.toContain(UNKNOWN_UUID);
    expect(screen.getByTestId("bot-turn-replay-pane").textContent).toContain("未知成员");
  });
});
