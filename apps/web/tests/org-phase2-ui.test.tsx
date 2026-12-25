import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BotTurn,
  OrgGraphResponse,
  OrgMemberProposal,
  OrgProjectCostSummary,
  ProjectOrgMember,
} from "@gamestudio/protocol";

const openRightDockPaneMock = vi.fn();

const mockStudioState = {
  orgMembersVersionByProject: { "p-1": 0 },
  orgMessagesVersionByProject: { "p-1": 0 },
  orgTurnsVersionByProject: { "p-1": 0 },
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: openRightDockPaneMock,
    }),
  };
});

import { api } from "../src/lib/api";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { OrgCostAndGuardrailsPanel } from "../src/components/team/OrgCostAndGuardrailsPanel";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { OrgMemberProposalsCard } from "../src/components/team/OrgMemberProposalsCard";
import { OrgThreadsPanel } from "../src/components/team/OrgThreadsPanel";
import type { BotTurnReplayPanePayload, RightDockPaneRenderContext } from "../src/lib/right-dock";

const NOW = Date.UTC(2026, 11, 23, 9, 0, 0);

const SAMPLE_TURN: BotTurn = {
  id: "turn-1",
  projectId: "p-1",
  memberId: "bot-dir",
  memberDisplayName: "项目总管",
  triggerKind: "message",
  triggerMessageId: "msg-1",
  triggerDeliveryId: null,
  triggerItemId: null,
  triggerTicketId: null,
  threadId: "th-1",
  onBehalfOfMemberId: "m-owner",
  onBehalfOfUserId: "u-admin",
  idempotencyKey: null,
  hopCount: 5,
  status: "held",
  outcome: "held",
  heldReason: "hop_limit",
  providerId: "claude",
  modelId: "claude-sonnet-4",
  modelEffort: "low",
  driverName: "fake-bot",
  readScopeTier: "R1",
  inputSnapshot: {
    triggerSummary: "请协调整体美术与策划评审",
    personaPreferenceCount: 2,
    liveContextSources: ["ledger", "org_message", "work_items"],
  },
  contextRefs: [
    { kind: "persona_preference", id: "pref-1", label: "结论先行" },
    { kind: "work_item", id: "wi-1", label: "item:12" },
    { kind: "org_message", id: "msg-1", label: "评审请求" },
  ],
  actions: [
    {
      seq: 1,
      toolName: "org_read_doc",
      argsSummary: '{"path":"docs/design.md"}',
      ok: true,
      resultSummary: '{"bytes":1200}',
      durationMs: 18,
      ts: NOW,
    },
  ],
  outputText: "",
  errorMessage: null,
  inputTokens: 1200,
  outputTokens: 300,
  totalTokens: 1500,
  estimatedCostUsd: 0.0125,
  toolCallCount: 1,
  durationMs: 420,
  startedAt: NOW,
  endedAt: NOW + 420,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_GRAPH: OrgGraphResponse = {
  projectId: "p-1",
  orgMode: "team",
  multiBotEnabled: true,
  nodes: [
    {
      memberId: "m-owner",
      slug: "owner",
      displayName: "制作人",
      kind: "human",
      orgRole: "owner",
      title: "Owner",
      reportsToMemberId: null,
      depth: 0,
      childrenIds: ["bot-dir"],
      botStatus: "human",
      pausedReason: null,
      readScopeTier: null,
      autonomy: null,
      activeWorkItemsCount: 1,
      activeTicketsCount: 0,
      todayTurns: 0,
      todayTokens: 0,
      todayCostUsd: 0,
      dailyTurnsLimit: null,
      dailyTokensLimit: null,
      dailyUsdLimit: null,
      enabled: true,
      avatar: {},
    },
    {
      memberId: "bot-dir",
      slug: "director-p1",
      displayName: "项目总管",
      kind: "bot",
      orgRole: "director",
      title: "总管",
      reportsToMemberId: "m-owner",
      depth: 1,
      childrenIds: [],
      botStatus: "idle",
      pausedReason: null,
      readScopeTier: "R0",
      autonomy: "key_decisions",
      activeWorkItemsCount: 2,
      activeTicketsCount: 1,
      todayTurns: 3,
      todayTokens: 4500,
      todayCostUsd: 0.025,
      dailyTurnsLimit: 300,
      dailyTokensLimit: 200000,
      dailyUsdLimit: 5,
      enabled: true,
      avatar: {},
    },
  ],
  edges: [{ fromMemberId: "bot-dir", toMemberId: "m-owner", kind: "reports_to" }],
  roots: ["m-owner"],
  escalationPaths: { "bot-dir": ["m-owner"] },
  limits: {
    maxOrgDepth: 2,
    maxBots: 8,
    currentDepth: 1,
    currentBots: 1,
    dailyBudgetUsd: 10,
    allowR2CodeSummary: false,
  },
};

const SAMPLE_PROPOSAL: OrgMemberProposal = {
  id: "prop-1",
  projectId: "p-1",
  proposedByMemberId: "bot-dir",
  proposedByDisplayName: "项目总管",
  proposedByTurnId: "turn-1",
  kind: "bot",
  templateIdOrSlug: "starter-qa-reviewer-bot",
  archetypeId: "reviewer",
  displayName: "QA 盲审 Bot",
  title: "QA",
  orgRole: "reviewer",
  purposeMd: "负责独立盲审验证",
  reportsToMemberId: "bot-dir",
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

const SAMPLE_COSTS: OrgProjectCostSummary = {
  projectId: "p-1",
  windowDays: 7,
  sinceTs: NOW - 7 * 86_400_000,
  coordinationTurns: 5,
  heldTurns: 1,
  coordinationTokens: 6000,
  coordinationCostUsd: 0.04,
  executionTokens: 20000,
  executionCostUsd: 0.16,
  totalCostUsd: 0.2,
  overheadRatioPct: 20,
  dailyBudgetUsd: 10,
  byMember: [
    {
      memberId: "bot-dir",
      displayName: "项目总管",
      kind: "bot",
      turnCount: 5,
      heldCount: 1,
      coordinationTokens: 6000,
      coordinationCostUsd: 0.04,
      executionTokens: 20000,
      executionCostUsd: 0.16,
      totalCostUsd: 0.2,
    },
  ],
  byItem: [
    {
      itemId: "wi-1",
      itemNumber: 12,
      title: "战斗 HUD 联调",
      status: "in_progress",
      turnCount: 2,
      coordinationTokens: 2000,
      coordinationCostUsd: 0.01,
      executionTokens: 10000,
      executionCostUsd: 0.08,
      totalCostUsd: 0.09,
    },
  ],
  heldByReason: { hop_limit: 1 },
};

const SAMPLE_MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-owner",
    memberId: "m-owner",
    projectId: "p-1",
    kind: "human",
    slug: "owner",
    displayName: "制作人",
    userId: "u-admin",
    orgRole: "owner",
    title: "Owner",
    reportsToMemberId: null,
    enabled: true,
    isActive: true,
    avatar: {},
    notifyPrefs: {},
    templateSnapshot: {},
    overrides: {},
    permissions: {} as ProjectOrgMember["permissions"],
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    joinedAt: NOW,
  },
  {
    id: "pm-dir",
    memberId: "bot-dir",
    projectId: "p-1",
    kind: "bot",
    slug: "director-p1",
    displayName: "项目总管",
    userId: null,
    orgRole: "director",
    title: "总管",
    reportsToMemberId: "m-owner",
    enabled: true,
    isActive: true,
    avatar: {},
    notifyPrefs: {},
    templateSnapshot: {},
    overrides: {},
    permissions: {} as ProjectOrgMember["permissions"],
    sourceTemplateId: "tpl-starter-director",
    sourceTemplateVersion: 1,
    joinedAt: NOW,
  },
];

describe("Phase 2 Org & Bot Turn UI components", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    openRightDockPaneMock.mockReset();
  });

  it("renders BotTurnReplayRightDockPane with held reason, persona vs live context separation, and actions", async () => {
    vi.spyOn(api, "getBotTurnDetail").mockResolvedValue({ turn: SAMPLE_TURN });
    const openPane = vi.fn();
    const ctx: RightDockPaneRenderContext<BotTurnReplayPanePayload> = {
      tab: {
        id: "t-replay",
        kind: "bot_turn_replay",
        singletonKey: "bturn:p-1:turn-1",
        payload: { projectId: "p-1", turnId: "turn-1", memberId: "bot-dir" },
        openedAt: NOW,
      },
      payload: { projectId: "p-1", turnId: "turn-1", memberId: "bot-dir" },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane,
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    render(<BotTurnReplayRightDockPane {...ctx} />);
    await waitFor(() => {
      expect(screen.getByTestId("bot-turn-replay-pane")).toBeTruthy();
      expect(screen.getByTestId("bot-turn-held-reason").textContent).toContain("hop_limit");
    });

    expect(screen.getByText(/加载的人设档案/)).toBeTruthy();
    expect(screen.getByText(/按需实时读取的权威上下文/)).toBeTruthy();
    expect(screen.getByTestId("bot-turn-actions-list").textContent).toContain("org_read_doc");
    fireEvent.click(screen.getByTestId("replay-ref-work_item-wi-1"));
    expect(openPane).toHaveBeenCalledWith({
      kind: "work_item",
      fromRightDock: true,
      payload: { projectId: "p-1", itemId: "wi-1" },
    });
  });

  it("renders OrgGraphPanel with depth/bot limits, pause toggle, and cycle error display", async () => {
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    const pauseSpy = vi
      .spyOn(api, "setBotMemberPaused")
      .mockResolvedValue({ ok: true, profile: null });
    vi.spyOn(api, "updateMemberReporting").mockRejectedValueOnce(new Error("ORG_CYCLE: 禁止环状汇报"));

    render(<OrgGraphPanel projectId="p-1" canManageOrg />);
    await waitFor(() => {
      expect(screen.getByTestId("org-graph-panel")).toBeTruthy();
      expect(screen.getByText("层级 1/2")).toBeTruthy();
      expect(screen.getByText("Bot 1/8")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("org-graph-pause-bot-dir"));
    await waitFor(() => {
      expect(pauseSpy).toHaveBeenCalledWith("p-1", "bot-dir", true, "管理员手动暂停");
    });

    // Open StudioSelect dropdown and choose __none__
    fireEvent.click(screen.getByTestId("org-graph-reporting-bot-dir"));
    const noneOption = await screen.findByRole("option", { name: /无（顶层 \/ Owner）/ });
    fireEvent.click(noneOption);
    await waitFor(() => {
      expect(screen.getByTestId("org-graph-error").textContent).toContain("ORG_CYCLE");
    });
  });

  it("gates OrgMemberProposalsCard approval buttons by canManageOrg", async () => {
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [SAMPLE_PROPOSAL] });
    const decideSpy = vi
      .spyOn(api, "decideOrgMemberProposal")
      .mockResolvedValue({ proposal: { ...SAMPLE_PROPOSAL, status: "approved" } });

    const { unmount } = render(<OrgMemberProposalsCard projectId="p-1" canManageOrg={false} />);
    await waitFor(() => {
      expect(screen.getByTestId("org-proposal-prop-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("proposal-approve-prop-1")).toBeNull();
    unmount();

    render(<OrgMemberProposalsCard projectId="p-1" canManageOrg />);
    await waitFor(() => {
      expect(screen.getByTestId("proposal-approve-prop-1")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("proposal-approve-prop-1"));
    await waitFor(() => {
      expect(decideSpy).toHaveBeenCalledWith("p-1", "prop-1", { decision: "approved" });
    });
  });

  it("renders OrgCostAndGuardrailsPanel and opens replay pane on turn click", async () => {
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue(SAMPLE_COSTS);
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValue({
      turns: [SAMPLE_TURN],
      pool: { studioActive: 1, studioMax: 4, projectActive: 1, projectMax: 2 },
    });
    vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValue({
      config: {
        maxHopCount: 4,
        maxConsecutiveBotMessagesInThread: 6,
        maxTurnsPerBotPerHour: 30,
        maxTurnsPerBotPerDay: 300,
        defaultBotDailyTokens: 200000,
        defaultBotDailyUsd: 5,
        projectDailyBudgetUsd: 0,
        maxConsecutiveEmptyTurns: 3,
        ticketFailureCircuitBreakerThreshold: 3,
        suppressBotAckOnlyMessages: true,
        botPoolProjectConcurrency: 2,
        botPoolStudioConcurrency: 4,
        defaultAllowR2CodeSummary: false,
      },
      events: [
        {
          id: "ge-1",
          projectId: "p-1",
          memberId: "bot-dir",
          turnId: "turn-1",
          threadId: "th-1",
          messageId: "msg-1",
          workItemId: null,
          guardrailCode: "hop_limit",
          severity: "warning",
          summary: "消息跳数达上限，已拦截",
          detail: {},
          createdAt: NOW,
        },
      ],
    });

    render(<OrgCostAndGuardrailsPanel projectId="p-1" />);
    await waitFor(() => {
      expect(screen.getByTestId("org-cost-guardrails-panel")).toBeTruthy();
      expect(screen.getByText("20.0%")).toBeTruthy();
      expect(screen.getByTestId("org-guardrail-events-list").textContent).toContain("hop_limit");
    });

    fireEvent.click(screen.getByTestId("org-turn-row-turn-1"));
    expect(openRightDockPaneMock).toHaveBeenCalledWith({
      kind: "bot_turn_replay",
      payload: { projectId: "p-1", turnId: "turn-1", memberId: "bot-dir" },
    });
  });

  it("formats missing pool limits from guardrails or falls back to 不限 without undefined/NaN", async () => {
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValueOnce({
      ...SAMPLE_COSTS,
      dailyBudgetUsd: 12.5,
    });
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValueOnce({
      turns: [],
      pool: { studioActive: 0, projectActive: 0 } as unknown as {
        studioActive: number;
        studioMax: number;
        projectActive: number;
        projectMax: number;
      },
    });
    vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValueOnce({
      config: {
        maxHopCount: 4,
        maxConsecutiveBotMessagesInThread: 6,
        maxTurnsPerBotPerHour: 30,
        maxTurnsPerBotPerDay: 300,
        defaultBotDailyTokens: 200000,
        defaultBotDailyUsd: 5,
        projectDailyBudgetUsd: 0,
        maxConsecutiveEmptyTurns: 3,
        ticketFailureCircuitBreakerThreshold: 3,
        suppressBotAckOnlyMessages: true,
        botPoolProjectConcurrency: 2,
        botPoolStudioConcurrency: 4,
        defaultAllowR2CodeSummary: false,
      },
      events: [],
    });

    const { unmount } = render(<OrgCostAndGuardrailsPanel projectId="p-1" />);
    await waitFor(() => {
      expect(screen.getByText("池：项目 0/2 · 全局 0/4")).toBeTruthy();
      expect(screen.getByText("日预算 $12.5")).toBeTruthy();
    });
    expect(screen.getByTestId("org-cost-guardrails-panel").textContent).not.toMatch(/undefined|NaN/);
    unmount();

    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValueOnce({
      ...SAMPLE_COSTS,
      dailyBudgetUsd: null,
    });
    vi.spyOn(api, "listProjectBotTurns").mockResolvedValueOnce({
      turns: [],
      pool: { studioActive: 0, projectActive: 0 } as unknown as {
        studioActive: number;
        studioMax: number;
        projectActive: number;
        projectMax: number;
      },
    });
    vi.spyOn(api, "getProjectOrgGuardrails").mockResolvedValueOnce({
      config: undefined as unknown as {
        maxHopCount: number;
        maxConsecutiveBotMessagesInThread: number;
        maxTurnsPerBotPerHour: number;
        maxTurnsPerBotPerDay: number;
        defaultBotDailyTokens: number;
        defaultBotDailyUsd: number;
        projectDailyBudgetUsd: number;
        maxConsecutiveEmptyTurns: number;
        ticketFailureCircuitBreakerThreshold: number;
        suppressBotAckOnlyMessages: boolean;
        botPoolProjectConcurrency: number;
        botPoolStudioConcurrency: number;
        defaultAllowR2CodeSummary: boolean;
      },
      events: [],
    });

    render(<OrgCostAndGuardrailsPanel projectId="p-1" />);
    await waitFor(() => {
      expect(screen.getByText("池：项目 0/不限 · 全局 0/不限")).toBeTruthy();
      expect(screen.getByText("未配置（不限）")).toBeTruthy();
    });
    expect(screen.getByTestId("org-cost-guardrails-panel").textContent).not.toMatch(/undefined|NaN/);
  });

  it("supports inline @ autocomplete and replay button in OrgThreadsPanel", async () => {
    vi.spyOn(api, "listOrgThreads").mockResolvedValue({
      threads: [
        {
          id: "th-1",
          projectId: "p-1",
          kind: "channel",
          title: "研发频道",
          ownerMemberId: null,
          workItemId: null,
          isPrivate: false,
          participants: [],
          version: 1,
          createdByMemberId: "m-owner",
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
        title: "研发频道",
        ownerMemberId: null,
        workItemId: null,
        isPrivate: false,
        participants: [],
        version: 1,
        createdByMemberId: "m-owner",
        createdAt: NOW,
        updatedAt: NOW,
      },
      messages: [
        {
          id: "msg-bot-1",
          projectId: "p-1",
          threadId: "th-1",
          msgType: "answer",
          authorMemberId: "bot-dir",
          authorUserId: null,
          authorDisplayName: "项目总管",
          authorKind: "bot",
          replyToMessageId: null,
          workItemId: null,
          subject: "",
          bodyMd: "已检查相关文档。",
          payload: { botTurnId: "turn-1" },
          hopCount: 2,
          idempotencyKey: null,
          version: 1,
          createdAt: NOW,
        },
      ],
    });

    render(<OrgThreadsPanel projectId="p-1" members={SAMPLE_MEMBERS} />);
    await waitFor(() => {
      expect(screen.getByTestId("msg-replay-turn-msg-bot-1")).toBeTruthy();
      expect(screen.getByText("hop 2")).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("msg-replay-turn-msg-bot-1"));
    expect(openRightDockPaneMock).toHaveBeenCalledWith({
      kind: "bot_turn_replay",
      payload: { projectId: "p-1", turnId: "turn-1" },
    });

    const input = screen.getByTestId("org-thread-msg-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "@dir" } });
    await waitFor(() => {
      expect(screen.getByTestId("org-mention-autocomplete")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("mention-opt-mem:bot-dir"));
    expect(input.value).toBe("@director-p1 ");
  });
});
