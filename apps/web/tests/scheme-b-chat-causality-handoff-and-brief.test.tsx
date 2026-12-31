/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DirectorDailyDigest,
  OrgMessage,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  evolveOrgThreadMessages,
  resolveInterleavedReplyAnchor,
} from "../src/lib/v3/chat-message-evolution";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";

const NOW = Date.now() - 60_000; // Always within today so HH:MM formatting never rolls over at midnight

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

function makeMsg(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: "p-1",
    threadId: "thread-home",
    authorMemberId: DIRECTOR.memberId,
    authorUserId: null,
    authorKind: "bot",
    msgType: "chat",
    subject: "",
    bodyMd: "",
    payload: {},
    replyToMessageId: null,
    workItemId: null,
    idempotencyKey: null,
    hopCount: 0,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeStudio(overrides?: Partial<StudioContextValue>): StudioContextValue {
  return {
    openSettings: vi.fn(),
    studioSettings: {
      dispatchSchemaVersion: 3,
      modelPool: {
        version: 3,
        mode: "matrix",
        entries: [
          {
            providerId: "antigravity",
            modelId: "gemini-2.5-pro",
            cells: { text: "high", coding: "high", reasoning: "high" },
          },
          {
            providerId: "codex",
            modelId: "gpt-4.1",
            cells: { text: "medium", coding: "medium", reasoning: "medium" },
          },
        ],
      },
    },
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Scheme B Web: causal cluster reorder, honest card header, real handoff modal, and brief convergence", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("3.1 reorders causal cluster even with intervening system error and suppresses false reply anchor on same turn", () => {
    const u1 = makeMsg({
      id: "u-1",
      authorMemberId: "m-owner",
      authorUserId: "u-owner",
      authorKind: "human",
      bodyMd: "调研本地 Codex 接入可行性",
      createdAt: NOW,
    });
    const cap = makeMsg({
      id: "cap-1",
      msgType: "status",
      subject: "执行进度：0/2 已完成",
      bodyMd: "执行进度：0/2 已完成",
      payload: {
        cardKind: "progress_capsule",
        missionId: "mis-1",
        botTurnId: "turn-1",
        triggerMessageId: "u-1",
        jobs: [{ id: "tkt-1", taskTitle: "调研", status: "failed" }],
      },
      createdAt: NOW + 1_000,
    });
    const sysErr = makeMsg({
      id: "sys-1",
      authorMemberId: null,
      authorKind: undefined,
      msgType: "system",
      bodyMd: "系统：工单失败",
      payload: {
        ticketId: "tkt-1",
        missionId: "mis-1",
        triggerMessageId: "u-1",
      },
      createdAt: NOW + 1_500,
    });
    const bot = makeMsg({
      id: "bot-1",
      msgType: "chat",
      replyToMessageId: "u-1",
      bodyMd: "收到，按方案 A 处理。我已创建工单并派发调研。",
      payload: {
        missionId: "mis-1",
        botTurnId: "turn-1",
        triggerMessageId: "u-1",
      },
      createdAt: NOW + 2_000,
    });

    const evolved = evolveOrgThreadMessages([u1, cap, sysErr, bot]);
    expect(evolved.map((m) => m.id)).toEqual(["u-1", "bot-1", "cap-1", "sys-1"]);

    const byId = new Map(evolved.map((m) => [m.id, m]));
    expect(resolveInterleavedReplyAnchor(bot, 1, evolved, byId)).toBeNull();
    // Single turn with intervening system message still yields no false anchor
    const botAfterSys = [u1, sysErr, bot];
    expect(
      resolveInterleavedReplyAnchor(
        bot,
        2,
        botAfterSys,
        new Map(botAfterSys.map((m) => [m.id, m])),
      ),
    ).toBeNull();
  });

  it("3.2 renders '2 项失败' instead of '阻塞中 0/2', shows soft degradation hint, and opens real handoff modal calling manualHandoffTicket", async () => {
    const handoffSpy = vi.spyOn(api, "manualHandoffTicket").mockResolvedValue({
      ticket: { id: "tkt-1", status: "queued" },
      switchMode: "cross_cli_handoff",
      sessionPreserved: false,
    } as never);
    const openSettings = vi.fn();
    const studio = makeStudio({ openSettings });

    const capMsg = makeMsg({
      id: "cap-fail",
      msgType: "status",
      subject: "执行进度：0/2 已完成",
      bodyMd: "执行进度：0/2 已完成",
      payload: {
        cardKind: "progress_capsule",
        cardStatus: "failed",
        doneCount: 0,
        totalCount: 2,
        jobs: [
          {
            id: "tkt-1",
            taskTitle: "调研本地 Codex",
            roleLabel: "调研分析",
            status: "failed",
            ticketStatus: "failed",
            errorCategory: "model_capability_mismatch",
            errorSummary: "缺少可用模型",
            degradedFrom: {
              requestedProviderId: "antigravity",
              requestedModelId: null,
              effectiveProviderId: "antigravity",
              effectiveModelId: "gemini-2.5-pro",
              reasonCode: "matrix_soft_capability_fallback",
              reasonSummary: "已自动在已选池内降级到可用模型",
              capabilityLoss: ["reasoning"],
            },
          },
          {
            id: "tkt-2",
            taskTitle: "调研本地 Codex（复核）",
            roleLabel: "调研分析",
            status: "failed",
            ticketStatus: "failed",
            errorCategory: "model_capability_mismatch",
            errorSummary: "缺少可用模型",
          },
        ],
      },
    });

    render(
      <StudioContext.Provider value={studio}>
        <RightDockActionsContext.Provider
          value={{
            openRightDockPane: vi.fn(),
            openRightDockTab: vi.fn(),
          } as never}
        >
          <OrgMessageCard projectId="p-1" message={capMsg} />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const card = screen.getByTestId("org-msg-progress-capsule-cap-fail");
    expect(card).toHaveAttribute("data-card-status", "failed");
    expect(card.textContent).toContain("2 项失败");
    expect(card.textContent).not.toContain("阻塞中");
    // Scheme B: soft-capability fallback notice is suppressed (zero noisy yellow alert in chat)
    expect(screen.queryByTestId("org-msg-degraded-tkt-1")).toBeNull();

    // Left button opens settings; right button opens real handoff modal (NOT openSettings)
    fireEvent.click(screen.getByTestId("org-msg-recovery-settings-cap-fail"));
    expect(openSettings).toHaveBeenCalledWith("models");
    openSettings.mockClear();

    fireEvent.click(screen.getByTestId("org-msg-recovery-switch-cap-fail"));
    expect(openSettings).not.toHaveBeenCalled();
    expect(await screen.findByTestId("org-msg-handoff-modal")).toBeTruthy();

    fireEvent.click(screen.getByTestId("org-msg-handoff-confirm"));
    await waitFor(() => {
      expect(handoffSpy).toHaveBeenCalledTimes(1);
    });
    expect(handoffSpy.mock.calls[0]?.[0]).toBe("p-1");
    expect(handoffSpy.mock.calls[0]?.[1]).toBe("tkt-1");
    expect(handoffSpy.mock.calls[0]?.[2]).toMatchObject({ mode: "manual" });
  });

  it("3.3 SupervisorBriefCard formats HH:MM timestamp, omits '运行中 0', and converges on demand when hideMissionSummary is true", () => {
    const riskDigest: DirectorDailyDigest = {
      projectId: "p-1",
      dateKey: "2026-12-31",
      generatedAt: NOW,
      windowHours: 24,
      inProgressCount: 0,
      needsYou: [],
      completed: [],
      risksAndBlocked: [
        {
          itemId: "wi-1",
          number: 1,
          title: "调研本地 Codex",
          status: "in_progress",
          note: "关联工单全部失败，待处理",
        },
      ],
      summaryMd: "有 1 项风险待处理",
    } as unknown as DirectorDailyDigest;

    const r1 = render(
      <SupervisorBriefCard
        projectId="p-1"
        directorMember={DIRECTOR}
        initialDigest={riskDigest}
        hideMissionSummary
        missions={[]}
      />,
    );
    expect(r1.container.textContent).not.toContain("2026-12-31");
    expect(r1.container.textContent).toMatch(/\d{2}:\d{2}/);
    expect(r1.container.textContent).not.toContain("运行中 0");
    expect(r1.container.textContent).toContain("风险 1");
    r1.unmount();

    const onlyInProgressDigest: DirectorDailyDigest = {
      ...riskDigest,
      inProgressCount: 2,
      risksAndBlocked: [],
    };
    const r2 = render(
      <SupervisorBriefCard
        projectId="p-1"
        directorMember={DIRECTOR}
        initialDigest={onlyInProgressDigest}
        hideMissionSummary
        missions={[]}
      />,
    );
    expect(r2.container.innerHTML).toBe("");
  });
});
