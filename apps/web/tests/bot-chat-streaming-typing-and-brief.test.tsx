/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DirectorDailyDigest,
  OrgMessage,
  ProjectOrgMember,
  SupervisorMission,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import type { BotTurnStreamEvent } from "../src/lib/stores/types";
import { buildChatSidebarModel } from "../src/lib/v3/chat-bot-tree";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";
import {
  resetScopedCommDataCacheForTests,
  useScopedCommData,
} from "../src/lib/v3/use-scoped-comm-data";
import { ChatMemberAvatar } from "../src/components/v3/comm/ChatMemberAvatar";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import {
  SupervisorBriefCard,
  selectPrimaryBriefMission,
} from "../src/components/v3/comm/SupervisorBriefCard";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";
import { ChatCol2Panel } from "../src/components/v3/shell/col2/ChatCol2Panel";

const NOW = 1_798_563_246_962;

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-1",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "项目总管",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: {},
  notifyPrefs: {},
  avatar: { presetId: "b01" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW - 100_000,
} as unknown as ProjectOrgMember;

const HOME_THREAD: OrgThreadV3 = {
  id: "thread-home-1",
  projectId: "p-1",
  kind: "home",
  title: "项目总管对话",
  ownerMemberId: DIRECTOR.memberId,
  workItemId: null,
  isPrivate: false,
  participants: [DIRECTOR.memberId],
  version: 1,
  createdByMemberId: DIRECTOR.memberId,
  activeTurnStatus: null,
  unreadCount: 1,
  createdAt: NOW - 100_000,
  updatedAt: NOW - 1_000,
};

const EMPTY_DIGEST: DirectorDailyDigest = {
  projectId: "p-1",
  dateKey: "2026-12-30",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: DIRECTOR.memberId,
  directorName: "项目总管",
  needsYou: [],
  completed: [],
  risksAndBlocked: [],
  inProgressCount: 0,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 0 },
  markdownSummary: "",
  projectProgressPct: null,
  totalWorkItemsCount: 0,
  doneWorkItemsCount: 0,
};

function createStreamBus() {
  const listeners = new Map<string, Set<(ev: BotTurnStreamEvent) => void>>();
  return {
    subscribe: (threadId: string, fn: (ev: BotTurnStreamEvent) => void) => {
      let set = listeners.get(threadId);
      if (!set) {
        set = new Set();
        listeners.set(threadId, set);
      }
      set.add(fn);
      return () => {
        set?.delete(fn);
      };
    },
    emit: (ev: BotTurnStreamEvent) => {
      if (!ev.threadId) return;
      for (const fn of listeners.get(ev.threadId) ?? []) {
        fn(ev);
      }
    },
  };
}

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    user: { id: "u-1", username: "owner", displayName: "林川", role: "admin", isActive: true },
    currentMemberId: "m-owner",
    members: [],
    projects: [{ id: "p-1", slug: "p1", name: "GameStudio", engineType: "web" }],
    selectedProjectId: "p-1",
    activeTab: "chat",
    projectViewMode: "comm",
    sendShortcut: "enter",
    orgMembersVersionByProject: {},
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    dispatchVersionByProject: {},
    globalDispatchVersion: 0,
    dagByProject: {},
    liveWorkerActivityByTicketId: {},
    executionTelemetryByTicketId: {},
    activeBotTurnsByThreadId: {},
    latestTurnOutcomeByThreadId: {},
    focusedWorkerSessionJobId: null,
    focusedWorkerSessionProjectId: null,
    bumpOrgMessagesVersion: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    openSettings: vi.fn(),
    setActiveTab: vi.fn(),
    openProjectView: vi.fn(),
    retrySyncNow: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Item 107 · Bot typing indicator, streaming draft, spinning ring, zero empty brief & zero yellow dot", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetScopedCommDataCacheForTests();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders optimistic 正在输入… (never 思考中), switches to 正在查阅…, streams markdown draft, handles reset, and dedupes on final message", async () => {
    const bus = createStreamBus();
    let storedMessages: OrgMessage[] = [];
    vi.spyOn(api, "listOrgThreadMessages").mockImplementation(async () => ({
      thread: HOME_THREAD,
      messages: storedMessages,
    }));
    vi.spyOn(api, "listProjectMissions").mockResolvedValue({ missions: [] });
    vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 1 });
    vi.spyOn(api, "postOrgThreadMessage").mockImplementation(async (_pid, _tid, body) => {
      const msg: OrgMessage = {
        id: "omsg-user-1",
        projectId: "p-1",
        threadId: HOME_THREAD.id,
        authorMemberId: "m-owner",
        authorUserId: "u-1",
        authorKind: "human",
        msgType: "chat",
        subject: "",
        bodyMd: String(body.bodyMd ?? ""),
        payload: {},
        replyToMessageId: null,
        workItemId: null,
        idempotencyKey: null,
        hopCount: 0,
        version: 1,
        createdAt: NOW,
      };
      storedMessages = [msg];
      return { message: msg, deliveries: [], deduplicated: false };
    });

    const studio = makeStudio({ subscribeBotTurnStream: bus.subscribe });
    const { container, rerender } = render(
      <StudioContext.Provider value={studio}>
        <UnifiedSupervisorChatBody
          projectId="p-1"
          directorMember={DIRECTOR}
          homeThread={HOME_THREAD}
          members={[DIRECTOR]}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => expect(api.listOrgThreadMessages).toHaveBeenCalled());

    fireEvent.change(screen.getByTestId("dispatch-chat-input"), { target: { value: "你现在能做什么？" } });
    fireEvent.click(screen.getByTestId("dispatch-chat-send"));

    const typingEl = await screen.findByTestId("bot-typing-indicator");
    expect(typingEl.textContent).toContain("正在输入…");
    expect(container.textContent).not.toContain("思考中");
    expect(screen.getByTestId("bot-live-turn-avatar-ring")).toBeInTheDocument();

    act(() => {
      bus.emit({
        type: "bot_turn.delta",
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-99",
        threadId: HOME_THREAD.id,
        seq: 0,
        kind: "status",
        activityPhase: "tool",
        toolLabel: "正在查阅…",
        ts: NOW + 100,
      });
    });
    expect(screen.getByTestId("bot-typing-indicator").textContent).toContain("正在查阅…");

    act(() => {
      bus.emit({
        type: "bot_turn.delta",
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-99",
        threadId: HOME_THREAD.id,
        seq: 1,
        kind: "text",
        textDelta: "第一段 ",
        ts: NOW + 200,
      });
      bus.emit({
        type: "bot_turn.delta",
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-99",
        threadId: HOME_THREAD.id,
        seq: 2,
        kind: "text",
        textDelta: "第二段",
        ts: NOW + 260,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("bot-streaming-draft").textContent).toContain("第一段 第二段");
    });

    // Reset reverts cleanly to typing indicator
    act(() => {
      bus.emit({
        type: "bot_turn.delta",
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-99",
        threadId: HOME_THREAD.id,
        seq: 3,
        kind: "reset",
        ts: NOW + 300,
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId("bot-streaming-draft")).toBeNull();
      expect(screen.getByTestId("bot-typing-indicator")).toBeInTheDocument();
    });

    // Stream final draft then deliver final persisted message with matching botTurnId -> zero duplicate
    act(() => {
      bus.emit({
        type: "bot_turn.delta",
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-99",
        threadId: HOME_THREAD.id,
        seq: 4,
        kind: "text",
        textDelta: "最终回复正文",
        ts: NOW + 350,
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("bot-streaming-draft").textContent).toContain("最终回复正文");
    });

    storedMessages = [
      ...storedMessages,
      {
        id: "omsg-bot-99",
        projectId: "p-1",
        threadId: HOME_THREAD.id,
        authorMemberId: DIRECTOR.memberId,
        authorUserId: null,
        authorKind: "bot",
        msgType: "chat",
        subject: "",
        bodyMd: "最终回复正文",
        payload: { botTurnId: "bturn-99" },
        replyToMessageId: null,
        workItemId: null,
        idempotencyKey: null,
        hopCount: 0,
        version: 1,
        createdAt: NOW + 400,
      },
    ];
    rerender(
      <StudioContext.Provider
        value={makeStudio({
          subscribeBotTurnStream: bus.subscribe,
          orgMessagesVersionByProject: { "p-1": 2 },
        })}
      >
        <UnifiedSupervisorChatBody
          projectId="p-1"
          directorMember={DIRECTOR}
          homeThread={HOME_THREAD}
          members={[DIRECTOR]}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.queryByTestId("bot-streaming-draft")).toBeNull();
      expect(screen.getAllByText("最终回复正文")).toHaveLength(1);
    });
  });

  it("shows optimistic 正在输入… in MemberChatView and GroupChatView and hides empty shell messages", async () => {
    const dmThread: OrgThreadV3 = {
      ...HOME_THREAD,
      id: "dm-1",
      kind: "dm",
      isPrivate: true,
      participants: ["m-owner", DIRECTOR.memberId],
    };
    const groupThread: OrgThreadV3 = {
      ...HOME_THREAD,
      id: "grp-1",
      kind: "channel",
      settings: { mentionOnly: false },
      participants: ["m-owner", DIRECTOR.memberId],
    };
    const emptyMsg: OrgMessage = {
      id: "omsg-empty-1",
      projectId: "p-1",
      threadId: dmThread.id,
      authorMemberId: DIRECTOR.memberId,
      authorUserId: null,
      authorKind: "bot",
      msgType: "chat",
      subject: "",
      bodyMd: "   ",
      payload: {},
      replyToMessageId: null,
      workItemId: null,
      idempotencyKey: null,
      hopCount: 0,
      version: 1,
      createdAt: NOW - 500,
    };
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: dmThread,
      messages: [emptyMsg],
    });
    vi.spyOn(api, "listProjectMissions").mockResolvedValue({ missions: [] });
    vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 1 });
    vi.spyOn(api, "postOrgThreadMessage").mockResolvedValue({
      message: { ...emptyMsg, id: "omsg-u-dm", bodyMd: "hi", authorMemberId: "m-owner", authorKind: "human" },
      deliveries: [],
      deduplicated: false,
    });

    const { unmount } = render(
      <StudioContext.Provider value={makeStudio()}>
        <MemberChatView
          projectId="p-1"
          member={DIRECTOR}
          sessions={[dmThread]}
          activeThreadId={dmThread.id}
        />
      </StudioContext.Provider>,
    );
    await waitFor(() => expect(api.listOrgThreadMessages).toHaveBeenCalled());
    expect(screen.queryByTestId("dm-msg-omsg-empty-1")).toBeNull();

    fireEvent.change(screen.getByTestId("member-chat-input"), { target: { value: "hi" } });
    fireEvent.click(screen.getByTestId("member-chat-send-btn"));
    expect((await screen.findByTestId("bot-typing-indicator")).textContent).toContain("正在输入…");
    unmount();

    const beforeGroupCalls = vi.mocked(api.listOrgThreadMessages).mock.calls.length;
    render(
      <StudioContext.Provider value={makeStudio()}>
        <GroupChatView projectId="p-1" thread={groupThread} members={[DIRECTOR]} />
      </StudioContext.Provider>,
    );
    await waitFor(() =>
      expect(vi.mocked(api.listOrgThreadMessages).mock.calls.length).toBeGreaterThan(
        beforeGroupCalls,
      ),
    );
    fireEvent.change(screen.getByTestId("group-chat-input"), { target: { value: "大家看下" } });
    fireEvent.click(screen.getByTestId("group-chat-send-btn"));
    expect((await screen.findByTestId("bot-typing-indicator")).textContent).toContain("正在输入…");
  });

  it("renders luminous flow aura inside ChatMemberAvatar and reflects real-time activeBotTurnsByThreadId in chat-bot-tree", () => {
    render(
      <ChatMemberAvatar
        kind="bot"
        avatarId="b01"
        displayName="项目总管"
        isBot={true}
        size="lg"
        hasRunningActivity={true}
        runningRingTestId="bot-running-ring-test"
      />,
    );
    const ring = screen.getByTestId("bot-running-ring-test");
    expect(ring.className).toContain("rounded-full");
    expect(ring.className).toContain("gs-avatar-running-aura");
    expect(ring).toHaveAttribute("data-avatar-running-aura", "luminous-flow");
    expect(ring.querySelector("svg")).toBeNull();
    expect(ring.querySelector(".gs-avatar-aura-ribbon")).not.toBeNull();
    expect(ring.querySelector(".gs-avatar-aura-glow-ring")).not.toBeNull();

    const activeBotTurns = {
      [HOME_THREAD.id]: {
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-live",
        threadId: HOME_THREAD.id,
        status: "queued" as const,
        triggerMessageId: "omsg-1",
        startedAt: NOW,
      },
    };
    const model = buildChatSidebarModel({
      members: [DIRECTOR],
      threads: [HOME_THREAD],
      jobs: [],
      activeBotTurnsByThreadId: activeBotTurns,
    });
    expect(model.botNodes[0]?.hasRunningActivity).toBe(true);
    expect(model.botNodes[0]?.latestSummary).toBe("正在输入…");
  });

  it("re-fetches updated versionKey in useScopedCommData instead of swallowing in-flight refreshes", async () => {
    let callCount = 0;
    let resolveFirst!: (v: { members: ProjectOrgMember[] }) => void;
    vi.spyOn(api, "listProjectOrgMembers").mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        }) as never;
      }
      return Promise.resolve({ members: [DIRECTOR] }) as never;
    });
    vi.spyOn(threadsApi, "listThreads").mockImplementation(async () => [
      {
        ...HOME_THREAD,
        activeTurnStatus: callCount >= 2 ? "running" : null,
      },
    ]);

    function Probe({ turnVer }: { turnVer: number }) {
      const snap = useScopedCommData({ kind: "project", projectId: "p-1" });
      return (
        <div data-testid="probe-status">
          {`${turnVer}:${snap.threads[0]?.activeTurnStatus ?? "none"}`}
        </div>
      );
    }

    const { rerender } = render(
      <StudioContext.Provider value={makeStudio({ orgTurnsVersionByProject: { "p-1": 0 } })}>
        <Probe turnVer={0} />
      </StudioContext.Provider>,
    );
    await waitFor(() => expect(callCount).toBe(1));

    // Bump version while request #1 is still in flight
    rerender(
      <StudioContext.Provider value={makeStudio({ orgTurnsVersionByProject: { "p-1": 1 } })}>
        <Probe turnVer={1} />
      </StudioContext.Provider>,
    );
    await act(async () => {
      resolveFirst({ members: [DIRECTOR] });
    });

    await waitFor(() => {
      expect(callCount).toBe(2);
      expect(screen.getByTestId("probe-status").textContent).toBe("1:running");
    });
  });

  it("excludes org_message from pending dot & SupervisorBriefCard, fixes !digest bug, and hides hollow completed missions", async () => {
    const orgMsgDelivery: NeedsYouItem = {
      id: "org_message:omsg-reply-1",
      source: "org_message",
      projectId: "p-1",
      projectName: "GameStudio",
      title: "回复消息",
      summary: "我目前是项目总管",
      options: [],
      createdAt: NOW,
      respond: vi.fn(),
    };
    const realWorkDecision: NeedsYouItem = {
      id: "work_item:wi-1",
      source: "work_item",
      projectId: "p-1",
      projectName: "GameStudio",
      title: "需要拍板",
      summary: "选择方案",
      options: [{ label: "通过", value: "ok", tone: "primary" }],
      createdAt: NOW,
      respond: vi.fn(),
    };

    // 1. Hollow completed mission is filtered out
    const hollowMission: SupervisorMission = {
      id: "mis-hollow",
      projectId: "p-1",
      originThreadId: HOME_THREAD.id,
      originMessageId: "omsg-u-1",
      ownerMemberId: DIRECTOR.memberId,
      requestedByUserId: "u-1",
      title: "你现在能做什么事？可以调用的工具有哪些？",
      originalRequestText: "你现在能做什么事？",
      status: "completed",
      delegationMode: "smart",
      summaryCadence: "batch_closure",
      tokenEconomyMode: "balanced",
      totalCoordTokens: 34872,
      totalWorkerTokens: 0,
      totalCachedTokens: 0,
      totalCostUsd: 0,
      summaryMessageId: null,
      completedAt: NOW,
      createdAt: NOW - 30_000,
      updatedAt: NOW,
    } as unknown as SupervisorMission;
    expect(selectPrimaryBriefMission([hollowMission], NOW)).toBeNull();

    // 2. Empty digest + org_message only -> renders nothing
    const quiet = render(
      <SupervisorBriefCard
        projectId="p-1"
        directorMember={DIRECTOR}
        initialDigest={EMPTY_DIGEST}
        needsYouItems={[orgMsgDelivery]}
        missions={[hollowMission]}
      />,
    );
    expect(quiet.container.innerHTML).toBe("");
    quiet.unmount();

    // 3. Empty digest + real work_item decision -> renders pending decision bar (fixes !digest bug)
    render(
      <SupervisorBriefCard
        projectId="p-1"
        directorMember={DIRECTOR}
        initialDigest={EMPTY_DIGEST}
        needsYouItems={[realWorkDecision]}
        missions={[]}
      />,
    );
    expect(screen.getByTestId("supervisor-needs-you-toggle")).toHaveTextContent("待你拍板（1");
    cleanup();

    // 4. UnifiedSupervisorChatBody hides mission strip for hollow completed mission & auto-marks thread read
    const markReadSpy = vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 1 });
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: HOME_THREAD,
      messages: [
        {
          id: "omsg-reply-1",
          projectId: "p-1",
          threadId: HOME_THREAD.id,
          authorMemberId: DIRECTOR.memberId,
          authorUserId: null,
          authorKind: "bot",
          msgType: "chat",
          subject: "",
          bodyMd: "纯问答回复",
          payload: {},
          replyToMessageId: null,
          workItemId: null,
          idempotencyKey: null,
          hopCount: 0,
          version: 1,
          createdAt: NOW,
        },
      ],
    });
    render(
      <StudioContext.Provider value={makeStudio()}>
        <UnifiedSupervisorChatBody
          projectId="p-1"
          directorMember={DIRECTOR}
          homeThread={HOME_THREAD}
          members={[DIRECTOR]}
          missions={[hollowMission]}
        />
      </StudioContext.Provider>,
    );
    await waitFor(() => expect(markReadSpy).toHaveBeenCalledTimes(1));
    expect(markReadSpy).toHaveBeenCalledWith("p-1", HOME_THREAD.id);
    expect(screen.queryByTestId("supervisor-mission-strip")).toBeNull();
    cleanup();

    // 5. ChatCol2Panel does not render yellow pending dot for org_message only
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [DIRECTOR] } as never);
    vi.spyOn(threadsApi, "listThreads").mockResolvedValue([HOME_THREAD]);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ thread: null, jobs: [], messages: [] } as never);
    render(
      <StudioContext.Provider value={makeStudio()}>
        <ChatCol2Panel
          projectId="p-1"
          project={{ id: "p-1", slug: "p1", name: "GameStudio", engineType: "web" } as never}
        />
      </StudioContext.Provider>,
    );
    const supRow = await screen.findByTestId("v1-nav-supervisor");
    expect(within(supRow).queryByTestId("col2-chat-supervisor-pending-dot")).toBeNull();
  });
});
