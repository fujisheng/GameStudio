/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgMessage, ProjectOrgMember, SupervisorMission } from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import type { ActiveBotTurnSnapshot, BotTurnStreamEvent, LatestBotTurnOutcome } from "../src/lib/stores/types";
import { fromOrgMessages } from "../src/lib/chat-outline";
import {
  derivePrimaryActiveTurnsMap,
  removeActiveBotTurn,
  resolveThreadTurnQueue,
  selectPrimaryActiveBotTurn,
  upsertActiveBotTurn,
} from "../src/lib/v3/bot-turn-queue";
import {
  evolveOrgThreadMessages,
  resolveInterleavedReplyAnchor,
  resolveMessageTriggerId,
} from "../src/lib/v3/chat-message-evolution";
import {
  OrgMessageCard,
  shouldSuppressMessageBodyForCard,
} from "../src/components/v3/comm/OrgMessageCard";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { BotLiveTurnRow } from "../src/components/v3/comm/BotLiveTurnRow";
import { ChatTurnQueueStrip } from "../src/components/v3/comm/ChatTurnQueueStrip";
import { SupervisorMissionStrip } from "../src/components/v3/comm/SupervisorMissionStrip";

const NOW = 1_798_650_000_000;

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
  id: "thread-a-plus",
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
  unreadCount: 0,
  createdAt: NOW - 100_000,
  updatedAt: NOW - 1_000,
};

function makeMsg(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: "p-1",
    threadId: HOME_THREAD.id,
    msgType: "chat",
    authorMemberId: DIRECTOR.memberId,
    authorUserId: null,
    authorDisplayName: "项目总管",
    authorKind: "bot",
    replyToMessageId: null,
    workItemId: null,
    subject: "",
    bodyMd: "",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeMission(overrides: Partial<SupervisorMission> & { id: string; title: string }): SupervisorMission {
  return {
    projectId: "p-1",
    scopeKind: "project",
    originThreadId: HOME_THREAD.id,
    originMessageId: "omsg-u1",
    ownerMemberId: DIRECTOR.memberId,
    requestedByUserId: "u-1",
    originalRequestText: overrides.title,
    status: "in_progress",
    delegationMode: "smart",
    summaryCadence: "batch_closure",
    tokenEconomyMode: "balanced",
    summaryEmittedAt: null,
    summaryMessageId: null,
    totalCoordTokens: 1200,
    totalWorkerTokens: 4800,
    totalCachedTokens: 600,
    totalCostUsd: 0.08,
    createdAt: NOW - 20_000,
    updatedAt: NOW - 2_000,
    completedAt: null,
    ...overrides,
  };
}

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
    activeBotTurnQueueByThreadId: {},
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

describe("Plan A+ chat UX, multi-slot turn queue & single-card evolution", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe("1. Multi-slot active bot turn queue", () => {
    it("keeps Turn 1 running as primary when Turn 2/3 queue, and removes only Turn 1 on completion", () => {
      const t1: ActiveBotTurnSnapshot = {
        projectId: "p-1",
        memberId: "bot-dir",
        turnId: "bturn-1",
        threadId: HOME_THREAD.id,
        status: "running",
        triggerMessageId: "u-1",
        startedAt: NOW,
      };
      const t2: ActiveBotTurnSnapshot = {
        ...t1,
        turnId: "bturn-2",
        status: "queued",
        triggerMessageId: "u-2",
        startedAt: NOW + 200,
      };
      const t3: ActiveBotTurnSnapshot = {
        ...t1,
        turnId: "bturn-3",
        status: "queued",
        triggerMessageId: "u-3",
        startedAt: NOW + 400,
      };

      let queue = upsertActiveBotTurn({}, t1);
      queue = upsertActiveBotTurn(queue, t2);
      queue = upsertActiveBotTurn(queue, t3);

      expect(queue[HOME_THREAD.id]).toHaveLength(3);
      expect(selectPrimaryActiveBotTurn(queue[HOME_THREAD.id])?.turnId).toBe("bturn-1");
      expect(derivePrimaryActiveTurnsMap(queue)[HOME_THREAD.id]?.turnId).toBe("bturn-1");

      // Completing Turn 1 must NOT wipe Turn 2 or Turn 3
      queue = removeActiveBotTurn(queue, HOME_THREAD.id, "bturn-1");
      expect(queue[HOME_THREAD.id]?.map((t) => t.turnId)).toEqual(["bturn-2", "bturn-3"]);
      expect(derivePrimaryActiveTurnsMap(queue)[HOME_THREAD.id]?.turnId).toBe("bturn-2");

      // Resolve queue prefers multi-slot queue over legacy single-slot map
      const resolved = resolveThreadTurnQueue(HOME_THREAD.id, queue, {});
      expect(resolved.map((t) => t.turnId)).toEqual(["bturn-2", "bturn-3"]);

      // Emptying remaining turns deletes thread entry cleanly
      queue = removeActiveBotTurn(queue, HOME_THREAD.id, "bturn-2");
      queue = removeActiveBotTurn(queue, HOME_THREAD.id, "bturn-3");
      expect(queue[HOME_THREAD.id]).toBeUndefined();
    });
  });

  describe("2. Zero-flicker terminal reconciliation & BotLiveTurnRow reply anchor", () => {
    it("keeps streamed draft visible during grace period on completed turn until persisted text arrives, ignoring status progress_capsule", async () => {
      const bus = createStreamBus();
      const userMsg = makeMsg({
        id: "u-1",
        authorMemberId: "m-owner",
        authorUserId: "u-1",
        authorKind: "human",
        bodyMd: "优化头像流光动效",
        createdAt: NOW,
      });
      const progressCard = makeMsg({
        id: "cap-1",
        msgType: "status",
        bodyMd: "执行进度：0/1 已完成",
        payload: {
          cardKind: "progress_capsule",
          botTurnId: "bturn-grace",
          doneCount: 0,
          totalCount: 1,
        },
        createdAt: NOW + 100,
      });
      let stored: OrgMessage[] = [userMsg, progressCard];
      const listSpy = vi.spyOn(api, "listOrgThreadMessages").mockImplementation(async () => ({
        thread: HOME_THREAD,
        messages: stored,
      }));
      vi.spyOn(api, "listProjectMissions").mockResolvedValue({ missions: [] });
      vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 0 });

      const { rerender } = render(
        <StudioContext.Provider
          value={makeStudio({
            subscribeBotTurnStream: bus.subscribe,
            activeBotTurnQueueByThreadId: {
              [HOME_THREAD.id]: [
                {
                  projectId: "p-1",
                  memberId: DIRECTOR.memberId,
                  turnId: "bturn-grace",
                  threadId: HOME_THREAD.id,
                  status: "running",
                  triggerMessageId: userMsg.id,
                  startedAt: NOW,
                },
              ],
            },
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

      await waitFor(() => expect(listSpy).toHaveBeenCalled());
      const callsBeforeComplete = listSpy.mock.calls.length;

      act(() => {
        bus.emit({
          type: "bot_turn.delta",
          projectId: "p-1",
          memberId: DIRECTOR.memberId,
          turnId: "bturn-grace",
          threadId: HOME_THREAD.id,
          seq: 1,
          kind: "text",
          textDelta: "流光动效工单已派发，完成后立即回传。",
          ts: NOW + 200,
        });
      });

      await waitFor(() => {
        expect(screen.getByTestId("bot-streaming-draft")).toHaveTextContent(
          "流光动效工单已派发，完成后立即回传。",
        );
      });

      // Terminal WS arrives BEFORE persisted chat reply lands in HTTP reload
      const outcome: LatestBotTurnOutcome = {
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "bturn-grace",
        status: "completed",
        threadId: HOME_THREAD.id,
        triggerMessageId: userMsg.id,
        missionId: null,
        outcome: "acted",
        replyPolicy: "mandatory_reply",
        heldReason: null,
        reasonSummary: null,
        errorSummary: null,
        degradedFrom: null,
        ts: NOW + 300,
      };
      rerender(
        <StudioContext.Provider
          value={makeStudio({
            subscribeBotTurnStream: bus.subscribe,
            activeBotTurnQueueByThreadId: {},
            latestTurnOutcomeByThreadId: { [HOME_THREAD.id]: outcome },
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

      // Must NOT vanish immediately; triggers reconciliation reload
      expect(screen.getByTestId("bot-streaming-draft")).toHaveTextContent(
        "流光动效工单已派发，完成后立即回传。",
      );
      await waitFor(() => {
        expect(listSpy.mock.calls.length).toBeGreaterThan(callsBeforeComplete);
      });

      // Now persisted text arrives with matching botTurnId -> atomic swap, exactly 1 copy
      stored = [
        userMsg,
        progressCard,
        makeMsg({
          id: "bot-reply-final",
          msgType: "chat",
          replyToMessageId: userMsg.id,
          bodyMd: "流光动效工单已派发，完成后立即回传。",
          payload: { botTurnId: "bturn-grace", autoPostedPlainText: true },
          createdAt: NOW + 350,
        }),
      ];
      rerender(
        <StudioContext.Provider
          value={makeStudio({
            subscribeBotTurnStream: bus.subscribe,
            orgMessagesVersionByProject: { "p-1": 2 },
            latestTurnOutcomeByThreadId: { [HOME_THREAD.id]: outcome },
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
        expect(screen.getAllByText("流光动效工单已派发，完成后立即回传。")).toHaveLength(1);
      });
    });

    it("renders clickable reply anchor on BotLiveTurnRow", () => {
      const onJump = vi.fn();
      render(
        <BotLiveTurnRow
          projectId="p-1"
          identity={{ kind: "bot", displayName: "项目总管", roleTitle: "项目主管" }}
          statusLabel="正在输入…"
          draftText="正在回复你 earlier 的问题"
          replyAnchor={{ messageId: "u-1", preview: "修复气泡尖角" }}
          onJumpToMessage={onJump}
        />,
      );
      const anchor = screen.getByTestId("bot-live-turn-reply-anchor");
      expect(anchor).toHaveTextContent("↩ 回应「修复气泡尖角」");
      fireEvent.click(anchor);
      expect(onJump).toHaveBeenCalledWith("u-1");
    });
  });

  describe("3. OrgMessageCard Plan A+: body dedupe, no ghost work_item card, >=3 steps collapse, direct thumbnails", () => {
    it("suppresses duplicated bodyMd for progress_capsule and outcome_card without hiding genuine plain text", () => {
      const capMsg = makeMsg({
        id: "cap-dup",
        msgType: "status",
        subject: "执行进度：0/1 已完成",
        bodyMd: "执行进度：0/1 已完成",
        payload: { cardKind: "progress_capsule", doneCount: 0, totalCount: 1 },
      });
      const outMsg = makeMsg({
        id: "out-dup",
        msgType: "report",
        subject: "工单完成：头像流光动效",
        bodyMd: "已完成头像流光环绕动效替换并通过亮暗主题与减弱动态效果验收。",
        payload: {
          cardKind: "outcome_card",
          title: "工单完成：头像流光动效",
          detailMd: "已完成头像流光环绕动效替换并通过亮暗主题与减弱动态效果验收。",
        },
      });
      const plainReply = makeMsg({
        id: "chat-ok",
        msgType: "chat",
        bodyMd: "收到，我先帮你拆成两步推进。",
        payload: {},
      });

      expect(shouldSuppressMessageBodyForCard(capMsg)).toBe(true);
      expect(shouldSuppressMessageBodyForCard(outMsg)).toBe(true);
      expect(shouldSuppressMessageBodyForCard(plainReply)).toBe(false);

      render(
        <>
          <OrgMessageCard projectId="p-1" message={capMsg} />
          <OrgMessageCard projectId="p-1" message={outMsg} />
        </>,
      );
      expect(screen.queryByTestId("org-msg-guardrail-alert-cap-dup")).toBeNull();
      expect(screen.queryByTestId("org-msg-guardrail-alert-out-dup")).toBeNull();
    });

    it("hides stacked ghost work_item card under primary cards and shows lightweight header link instead", () => {
      const onOpenWorkItem = vi.fn();
      const capWithWi = makeMsg({
        id: "cap-wi",
        msgType: "status",
        workItemId: "wi-152",
        subject: "执行进度：0/1 已完成",
        bodyMd: "执行进度：0/1 已完成",
        payload: {
          cardKind: "progress_capsule",
          workItemNumber: 152,
          doneCount: 0,
          totalCount: 1,
          jobs: [{ id: "tkt-1", taskTitle: "替换流光环", status: "running" }],
        },
      });
      render(
        <OrgMessageCard
          projectId="p-1"
          message={capWithWi}
          onOpenWorkItem={onOpenWorkItem}
        />,
      );
      expect(screen.queryByTestId("org-msg-work-item-cap-wi")).toBeNull();
      const link = screen.getByTestId("org-msg-card-work-item-link-cap-wi");
      expect(link).toHaveTextContent("WI-152");
      fireEvent.click(link);
      expect(onOpenWorkItem).toHaveBeenCalledWith("wi-152");
    });

    it("collapses >=3 sub-steps by default into single-line toggle pill while keeping media thumbnails visible directly (desktop & 390px)", () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: q.includes("max-width"),
        media: q,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));

      try {
        const evolvedMsg = makeMsg({
          id: "cap-3steps",
          msgType: "status",
          subject: "头像流光优化进度",
          bodyMd: "执行进度：2/3 已完成",
          payload: {
            cardKind: "progress_capsule",
            doneCount: 2,
            totalCount: 3,
            media: [
              { id: "shot-1", src: "/api/projects/p-1/dispatch/attachments/shot-1", alt: "流光对比图" },
            ],
            jobs: [
              { id: "j-1", taskTitle: "调研流光方案", status: "done" },
              { id: "j-2", taskTitle: "实现渐变尾迹", status: "done" },
              { id: "j-3", taskTitle: "亮暗双主题回归", status: "running" },
            ],
          },
        });
        render(<OrgMessageCard projectId="p-1" message={evolvedMsg} />);

        // Media thumbnail is ALWAYS visible without expanding steps
        expect(screen.getByTestId("org-msg-media-strip-cap-3steps")).toBeInTheDocument();
        expect(screen.getByAltText("流光对比图")).toBeInTheDocument();

        // Steps >= 3 start collapsed
        const toggle = screen.getByTestId("org-msg-steps-toggle-cap-3steps");
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect(screen.queryByTestId("org-msg-progress-item-cap-3steps-j-1")).toBeNull();

        // Clicking expands inline
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByTestId("org-msg-progress-item-cap-3steps-j-1")).toBeInTheDocument();
        expect(screen.getByTestId("org-msg-progress-item-cap-3steps-j-3")).toBeInTheDocument();
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });

  describe("4. In-place card evolution, causal ordering, queue strip, multi-mission strip & outline fix", () => {
    it("merges progress_capsule + outcome_card for the same ticket/mission and orders Bot reply text before card", () => {
      const u1 = makeMsg({
        id: "u-1",
        authorMemberId: "m-owner",
        authorUserId: "u-1",
        authorKind: "human",
        bodyMd: "修一下流光动效",
        createdAt: NOW,
      });
      const cap = makeMsg({
        id: "cap-1",
        msgType: "status",
        workItemId: "wi-152",
        subject: "执行进度：0/1 已完成",
        bodyMd: "执行进度：0/1 已完成",
        payload: {
          cardKind: "progress_capsule",
          missionId: "mis-152",
          jobs: [
            { id: "tkt-152", taskTitle: "调研流光效果", status: "done" },
            { id: "tkt-152b", taskTitle: "替换动效样式", status: "done" },
            { id: "tkt-152c", taskTitle: "截图核验", status: "done" },
          ],
        },
        createdAt: NOW + 1_000,
      });
      const botText = makeMsg({
        id: "bot-1",
        msgType: "chat",
        replyToMessageId: "u-1",
        bodyMd: "收到，已派发前端工单处理流光动效。",
        payload: { botTurnId: "bturn-152", missionId: "mis-152" },
        createdAt: NOW + 2_000,
      });
      const outcome = makeMsg({
        id: "out-1",
        msgType: "report",
        workItemId: "wi-152",
        subject: "工单完成：头像流光动效",
        bodyMd: "已完成替换并合入主干。",
        payload: {
          cardKind: "outcome_card",
          ticketId: "tkt-152",
          missionId: "mis-152",
          title: "工单完成：头像流光动效",
          detailMd: "已完成替换并合入主干。",
          cardStatus: "merged",
        },
        createdAt: NOW + 8_000,
      });

      const evolved = evolveOrgThreadMessages([u1, cap, botText, outcome]);
      // progress_capsule is absorbed into outcome_card -> 3 items instead of 4
      expect(evolved).toHaveLength(3);
      expect(evolved.map((m) => m.id)).toEqual(["u-1", "bot-1", "out-1"]);
      expect((evolved[2]?.payload as Record<string, unknown>).evolvedFromProgressCapsule).toBe(true);
      expect(Array.isArray((evolved[2]?.payload as Record<string, unknown>).evolvedSteps)).toBe(true);

      // Causal ordering when no outcome exists yet: Bot reply precedes progress_capsule
      const pendingEvolved = evolveOrgThreadMessages([u1, cap, botText]);
      expect(pendingEvolved.map((m) => m.id)).toEqual(["u-1", "bot-1", "cap-1"]);
    });

    it("resolves interleaved reply anchor from replyToMessageId or legacy payload triggerMessageId", () => {
      const u1 = makeMsg({ id: "u-1", authorKind: "human", authorUserId: "u-1", bodyMd: "第一条需求：气泡尖角" });
      const u2 = makeMsg({ id: "u-2", authorKind: "human", authorUserId: "u-1", bodyMd: "第二条需求：头像流光", createdAt: NOW + 500 });
      const bot = makeMsg({
        id: "b-1",
        bodyMd: "已处理尖角问题",
        payload: { triggerMessageId: "u-1" },
        createdAt: NOW + 1_000,
      });
      expect(resolveMessageTriggerId(bot)).toBe("u-1");
      const anchor = resolveInterleavedReplyAnchor(bot, 2, [u1, u2, bot], new Map([[u1.id, u1], [u2.id, u2]]));
      expect(anchor?.targetId).toBe("u-1");
      expect(anchor?.preview).toContain("第一条需求");
    });

    it("keeps botTurnId-linked plain replies in dm chat-outline while still excluding group thread replies", () => {
      const u1 = makeMsg({
        id: "u-1",
        authorMemberId: "m-owner",
        authorUserId: "u-1",
        authorKind: "human",
        bodyMd: "帮我查一下",
        createdAt: NOW,
      });
      const botReply = makeMsg({
        id: "b-1",
        msgType: "chat",
        replyToMessageId: "u-1",
        bodyMd: "已经核查完毕",
        payload: { botTurnId: "bturn-1", autoPostedPlainText: true },
        createdAt: NOW + 500,
      });
      const dmOutline = fromOrgMessages([u1, botReply], {
        currentMemberId: "m-owner",
        currentUserId: "u-1",
        mode: "dm",
      });
      expect(dmOutline.map((it) => it.id)).toEqual(["u-1", "b-1"]);
      expect(dmOutline[1]?.role).toBe("assistant");
    });

    it("renders ChatTurnQueueStrip only when >=2 turns are active/queued and expands queue list", () => {
      const active: ActiveBotTurnSnapshot = {
        projectId: "p-1",
        memberId: DIRECTOR.memberId,
        turnId: "t-1",
        threadId: HOME_THREAD.id,
        status: "running",
        triggerMessageId: "u-1",
        startedAt: NOW,
      };
      const queued: ActiveBotTurnSnapshot = {
        ...active,
        turnId: "t-2",
        status: "queued",
        triggerMessageId: "u-2",
        startedAt: NOW + 100,
      };

      const { rerender } = render(
        <ChatTurnQueueStrip activeTurns={[active]} messages={[]} />,
      );
      expect(screen.queryByTestId("chat-turn-queue-strip")).toBeNull();

      const onJump = vi.fn();
      rerender(
        <ChatTurnQueueStrip
          activeTurns={[active, queued]}
          messages={[
            makeMsg({ id: "u-1", authorKind: "human", bodyMd: "第一条需求" }),
            makeMsg({ id: "u-2", authorKind: "human", bodyMd: "第二条排队需求" }),
          ]}
          onJumpToMessage={onJump}
        />,
      );
      const strip = screen.getByTestId("chat-turn-queue-strip");
      expect(strip).toHaveTextContent("排队 1 条");
      fireEvent.click(screen.getByTestId("chat-turn-queue-toggle"));
      const itemBtn = screen.getByTestId("chat-turn-queue-item-t-2");
      expect(itemBtn).toHaveTextContent("第二条排队需求");
      fireEvent.click(itemBtn);
      expect(onJump).toHaveBeenCalledWith("u-2");
    });

    it("upgrades SupervisorMissionStrip to multi-mission switcher when >=2 active missions exist", () => {
      const m1 = makeMission({ id: "mis-1", title: "修复气泡尖角", updatedAt: NOW });
      const m2 = makeMission({ id: "mis-2", title: "优化头像流光", updatedAt: NOW - 1000 });
      const onJump = vi.fn();

      render(
        <SupervisorMissionStrip
          missions={[m1, m2]}
          testId="supervisor-mission-strip"
          onJumpToMessage={onJump}
        />,
      );
      const strip = screen.getByTestId("supervisor-mission-strip");
      expect(strip).toHaveTextContent("2 个进行中任务");
      fireEvent.click(screen.getByTestId("mission-strip-multi-toggle"));
      const list = screen.getByTestId("mission-strip-multi-list");
      expect(within(list).getByText("修复气泡尖角")).toBeInTheDocument();
      expect(within(list).getByText("优化头像流光")).toBeInTheDocument();
    });
  });

  describe("5. MemberChatView integration check", () => {
    it("shows interleaved reply anchor and evolved card inside MemberChatView", async () => {
      const dmThread: OrgThreadV3 = { ...HOME_THREAD, id: "dm-a-plus", kind: "dm", isPrivate: true };
      const u1 = makeMsg({ id: "u-1", threadId: dmThread.id, authorMemberId: "m-owner", authorUserId: "u-1", authorKind: "human", bodyMd: "第一条", createdAt: NOW });
      const u2 = makeMsg({ id: "u-2", threadId: dmThread.id, authorMemberId: "m-owner", authorUserId: "u-1", authorKind: "human", bodyMd: "第二条", createdAt: NOW + 100 });
      const b1 = makeMsg({ id: "b-1", threadId: dmThread.id, replyToMessageId: "u-1", bodyMd: "回复第一条正文", payload: { botTurnId: "t-dm-1" }, createdAt: NOW + 200 });
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({ thread: dmThread, messages: [u1, u2, b1] });
      vi.spyOn(api, "listProjectMissions").mockResolvedValue({ missions: [] });
      vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 0 });

      render(
        <StudioContext.Provider value={makeStudio()}>
          <MemberChatView projectId="p-1" member={DIRECTOR} sessions={[dmThread]} activeThreadId={dmThread.id} />
        </StudioContext.Provider>,
      );

      const anchor = await screen.findByTestId("msg-reply-anchor-b-1");
      expect(anchor).toHaveTextContent("↩ 回应「第一条」");
    });
  });

  describe("6. Cross-branch seams (Items 117 + 118 + 120)", () => {
    it("ignores systemMirrored cards carrying botTurnId in both dm outline and live-turn persistence check", async () => {
      const bus = createStreamBus();
      const userMsg = makeMsg({
        id: "u-seam-1",
        authorMemberId: "m-owner",
        authorUserId: "u-1",
        authorKind: "human",
        bodyMd: "评估方案并给出计划",
        createdAt: NOW,
      });
      const mirroredExploreCard = makeMsg({
        id: "card-explore-seam",
        msgType: "report",
        replyToMessageId: userMsg.id,
        bodyMd: "探索方案正文内容",
        payload: {
          cardKind: "explore_plan_card",
          systemMirrored: true,
          botTurnId: "bturn-seam-mirror",
        },
        createdAt: NOW + 100,
      });
      const mirroredDecisionCard = makeMsg({
        id: "card-decision-seam",
        msgType: "decision",
        replyToMessageId: userMsg.id,
        bodyMd: "请拍板选择方案",
        payload: {
          cardKind: "decision_card",
          systemMirrored: true,
          botTurnId: "bturn-seam-mirror",
        },
        createdAt: NOW + 120,
      });
      const mirroredCapsule = makeMsg({
        id: "card-capsule-seam",
        msgType: "status",
        replyToMessageId: userMsg.id,
        bodyMd: "执行进度：0/1 已完成",
        payload: {
          cardKind: "progress_capsule",
          systemMirrored: true,
          botTurnId: "bturn-seam-mirror",
        },
        createdAt: NOW + 140,
      });

      const dmOutline = fromOrgMessages(
        [userMsg, mirroredExploreCard, mirroredDecisionCard, mirroredCapsule],
        {
          currentMemberId: "m-owner",
          currentUserId: "u-1",
          mode: "dm",
        },
      );
      expect(dmOutline.map((it) => it.id)).toEqual([userMsg.id]);

      const stored: OrgMessage[] = [
        userMsg,
        mirroredExploreCard,
        mirroredDecisionCard,
        mirroredCapsule,
      ];
      vi.spyOn(api, "listOrgThreadMessages").mockImplementation(async () => ({
        thread: HOME_THREAD,
        messages: stored,
      }));
      vi.spyOn(api, "listProjectMissions").mockResolvedValue({ missions: [] });
      vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true, updatedCount: 0 });

      render(
        <StudioContext.Provider
          value={makeStudio({
            subscribeBotTurnStream: bus.subscribe,
            activeBotTurnQueueByThreadId: {
              [HOME_THREAD.id]: [
                {
                  projectId: "p-1",
                  memberId: DIRECTOR.memberId,
                  turnId: "bturn-seam-mirror",
                  threadId: HOME_THREAD.id,
                  status: "running",
                  triggerMessageId: userMsg.id,
                  startedAt: NOW,
                },
              ],
            },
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

      await waitFor(() => expect(api.listOrgThreadMessages).toHaveBeenCalled());
      act(() => {
        bus.emit({
          type: "bot_turn.delta",
          projectId: "p-1",
          memberId: DIRECTOR.memberId,
          turnId: "bturn-seam-mirror",
          threadId: HOME_THREAD.id,
          seq: 1,
          kind: "text",
          textDelta: "这是尚未落库的流式正文。",
          ts: NOW + 200,
        });
      });

      await waitFor(() => {
        expect(screen.getByTestId("bot-streaming-draft")).toHaveTextContent(
          "这是尚未落库的流式正文。",
        );
      });
    });

    it("renders Chinese labels for ticket lifecycle statuses and counts merged tickets with stale running status as completed", () => {
      const outcomeMsg = makeMsg({
        id: "out-zh-seam",
        msgType: "report",
        subject: "多工单收口",
        bodyMd: "全部子步骤状态已汇总。",
        payload: {
          cardKind: "outcome_card",
          title: "多工单收口",
          detailMd: "全部子步骤状态已汇总。",
          evolvedSteps: [
            { id: "s-1", taskTitle: "步骤一", status: "canceled", ticketStatus: "canceled" },
            { id: "s-2", taskTitle: "步骤二", status: "interrupted", ticketStatus: "interrupted" },
            { id: "s-3", taskTitle: "步骤三", status: "merging", ticketStatus: "merging" },
            { id: "s-4", taskTitle: "步骤四", status: "ready_to_merge", ticketStatus: "ready_to_merge" },
          ],
        },
      });
      const capMsg = makeMsg({
        id: "cap-stale-seam",
        msgType: "status",
        subject: "执行进度：3/3 已完成",
        bodyMd: "执行进度：3/3 已完成",
        payload: {
          cardKind: "progress_capsule",
          doneCount: 3,
          totalCount: 3,
          jobs: [
            { id: "t-1", taskTitle: "已合入一", status: "running", ticketStatus: "merged" },
            { id: "t-2", taskTitle: "已合入二", status: "running", ticketStatus: "merged" },
            { id: "t-3", taskTitle: "已合入三", status: "done", ticketStatus: "merged" },
          ],
        },
      });

      render(
        <>
          <OrgMessageCard projectId="p-1" message={outcomeMsg} />
          <OrgMessageCard projectId="p-1" message={capMsg} />
        </>,
      );

      fireEvent.click(screen.getByTestId("org-msg-steps-toggle-out-zh-seam"));
      expect(screen.getByTestId("org-msg-progress-item-out-zh-seam-s-1")).toHaveTextContent("已取消");
      expect(screen.getByTestId("org-msg-progress-item-out-zh-seam-s-2")).toHaveTextContent("已中断");
      expect(screen.getByTestId("org-msg-progress-item-out-zh-seam-s-3")).toHaveTextContent("合入中");
      expect(screen.getByTestId("org-msg-progress-item-out-zh-seam-s-4")).toHaveTextContent("待合入");

      expect(screen.getByTestId("org-msg-steps-toggle-cap-stale-seam")).toHaveTextContent("已执行 3 步");
    });
  });
});
