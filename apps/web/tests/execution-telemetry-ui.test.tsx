import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BotTurnOutcomeSchema,
  EXECUTION_PHASE_META,
  ExecutionPhaseSchema,
  type ExecutionTelemetry,
  type OrgMessage,
  type Project,
  type ProjectOrgMember,
  type WorkItem,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import {
  TURN_OUTCOME_LABELS,
  TURN_STATUS_LABELS,
  formatWorkspaceLfsModeLabel,
  formatWorkspaceModeLabel,
} from "../src/lib/org-labels";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  buildChatSidebarModel,
  formatHonestWorkerBucketLabel,
  groupWorkersByParentBot,
} from "../src/lib/v3/chat-bot-tree";
import { formatProjectStatusLabel } from "../src/lib/v3/project-presentation";
import { resolveWorkItemAssigneeDisplay } from "../src/lib/work-item-assignee";
import { BotTurnOutcomeNotice } from "../src/components/execution/BotTurnOutcomeNotice";
import { ExecutionTelemetryStrip } from "../src/components/execution/ExecutionTelemetryStrip";
import { WorkItemCard } from "../src/components/board/WorkItemCard";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { formatMissionStatusZh } from "../src/components/v3/comm/SupervisorBriefCard";

const NOW = 1_767_000_000_000;

const PROJECT: Project = {
  id: "proj-w2c",
  name: "星际工程",
  slug: "star-eng",
  description: "",
  engineType: "unity",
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
  memberId: "m-dir",
  kind: "bot",
  slug: "director",
  displayName: "项目主管",
  userId: null,
  orgRole: "director",
  title: "总控",
  avatar: {},
  enabled: true,
  createdAt: NOW,
  updatedAt: NOW,
} as unknown as ProjectOrgMember;

function makeTelemetry(overrides: Partial<ExecutionTelemetry> = {}): ExecutionTelemetry {
  return {
    phase: "waiting_schedule",
    phaseStartedAt: NOW - 30_000,
    startedAt: NOW - 30_000,
    elapsedMs: 30_000,
    workerId: "w-1",
    workerName: "开发助手",
    assigneeDisplay: null,
    executorId: "codex",
    modelId: "gpt-5.3-codex",
    modelEffort: null,
    effectiveModelLabel: "gpt-5.3-codex",
    degradedFrom: null,
    workspaceMode: "sparse_worktree",
    workspacePath: null,
    branchName: "feat/test",
    checkoutProgress: null,
    lastActivityAt: NOW - 2_000,
    lastActivitySummary: null,
    waitingReason: null,
    errorCategory: null,
    errorSummary: null,
    recoveryActions: [],
    nextRetryAt: null,
    attemptNo: 1,
    maxAttempts: 3,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeStudioMock(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-owner",
      username: "producer",
      displayName: "林川",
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
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-1",
    projectId: PROJECT.id,
    number: 1,
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: "修复战斗结算",
    descriptionMd: "需要核对伤害公式",
    doneMeans: "",
    itemType: "task",
    status: "in_progress",
    priority: "p1",
    labels: [],
    phaseName: "核心循环",
    ownerMemberId: DIRECTOR.memberId,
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
    progressPct: 20,
    progressMode: "manual",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 10_000,
    owner: {
      id: DIRECTOR.memberId,
      kind: "bot",
      displayName: DIRECTOR.displayName,
      slug: "director",
      userId: null,
      avatar: {},
    },
    assignee: null,
    ...overrides,
  };
}

describe("Wave 2C — Execution Telemetry, Recovery UX, Honest Counts & Assignee Display", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders exact Chinese labels for all 18 execution phases and never emits raw English queued", () => {
    for (const phase of ExecutionPhaseSchema.options) {
      const meta = EXECUTION_PHASE_META[phase];
      expect(meta.labelZh.length).toBeGreaterThan(0);
      expect(meta.shortLabelZh.length).toBeGreaterThan(0);

      const { unmount } = render(
        <ExecutionTelemetryStrip
          variant="full"
          telemetry={makeTelemetry({ phase })}
          jobStatus="queued"
        />,
      );
      expect(screen.getByTestId("execution-phase-label")).toHaveTextContent(meta.labelZh);
      expect(screen.getByTestId("execution-telemetry-strip")).toHaveAttribute("data-phase", phase);
      expect(screen.getByTestId("execution-telemetry-strip").textContent).not.toMatch(/\bqueued\b/);
      unmount();
    }
  });

  it("keeps org-labels dictionaries aligned with BotTurnStatus, BotTurnOutcome, and 4 workspace modes", () => {
    expect(TURN_STATUS_LABELS.noop).toBe("无需回复");
    expect(TURN_STATUS_LABELS.held).toBe("已挂起");
    for (const outcome of BotTurnOutcomeSchema.options) {
      expect(TURN_OUTCOME_LABELS[outcome]).toBeTruthy();
    }
    expect(formatWorkspaceModeLabel("shared_readonly")).toBe("共享只读");
    expect(formatWorkspaceModeLabel("sparse_worktree")).toBe("稀疏隔离");
    expect(formatWorkspaceModeLabel("adaptive_worktree")).toBe("自适应工作区");
    expect(formatWorkspaceModeLabel("full_worktree")).toBe("完整工作区");
    expect(formatWorkspaceLfsModeLabel("skip", true)).toBe("跳过 LFS");
  });

  it("never counts queued, waiting_auth_recovery, waiting_user_approval, or waiting_auto_retry as running", () => {
    const grouped = groupWorkersByParentBot({
      bots: [DIRECTOR],
      supervisorKey: DIRECTOR.memberId,
      jobs: [
        { id: "j-q", taskTitle: "排队单", status: "queued", ownerMemberId: DIRECTOR.memberId },
        {
          id: "j-auth",
          taskTitle: "认证失败单",
          status: "queued",
          ownerMemberId: DIRECTOR.memberId,
          recoveryState: "waiting_network",
          lastError: "ACP error (-32000): Authentication required",
        },
        {
          id: "j-retry",
          taskTitle: "重试单",
          status: "queued",
          ownerMemberId: DIRECTOR.memberId,
          recoveryState: "auto_retrying",
        },
        {
          id: "j-approve",
          taskTitle: "待确认单",
          status: "needs_input",
          ownerMemberId: DIRECTOR.memberId,
        },
      ],
    });

    expect(grouped.totalRunning).toBe(0);
    expect(grouped.runningCountByBotKey[DIRECTOR.memberId]).toBe(0);
    expect(grouped.totalBuckets.queued).toBe(1);
    expect(grouped.totalBuckets.waitingAuth).toBe(1);
    expect(grouped.totalBuckets.retrying).toBe(1);
    expect(grouped.totalBuckets.waitingApproval).toBe(1);
    expect(formatHonestWorkerBucketLabel(grouped.totalBuckets)?.text).toBe("1 待恢复认证");
    expect(formatHonestWorkerBucketLabel({ running: 1, preparing: 1, executing: 0 })?.text).toBe(
      "1 准备中",
    );
    expect(formatHonestWorkerBucketLabel({ queued: 2 })?.text).toBe("2 排队中");
    expect(formatHonestWorkerBucketLabel({ retrying: 1 })?.text).toBe("1 等待重试");
    expect(formatProjectStatusLabel(0, "active", { waitingAuth: 1 })).toBe("1 待恢复认证");

    const model = buildChatSidebarModel({
      members: [DIRECTOR],
      threads: [],
      jobs: [
        {
          id: "j-auth-2",
          taskTitle: "登录过期",
          status: "queued",
          ownerMemberId: DIRECTOR.memberId,
          lastError: "ACP error (-32000): Authentication required",
          recoveryState: "waiting_network",
        },
      ],
    });
    expect(model.totalRunningWorkers).toBe(0);
    expect(model.botNodes[0]?.runningWorkerCount).toBe(0);
    expect(model.botNodes[0]?.hasRunningActivity).toBe(false);
    expect(model.botNodes[0]?.waitingAuthCount).toBe(1);
  });

  it("renders checkout progress, degradedFrom notice, and auth recovery CTA with zero left vertical bar", async () => {
    const resumeSpy = vi
      .spyOn(api, "resumeTicketRecovery")
      .mockResolvedValue({ ok: true, ticketId: "tkt-auth", phase: "verifying_auth" });
    const openSettings = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <StudioContext.Provider value={makeStudioMock({ openSettings })}>
        <ExecutionTelemetryStrip
          variant="full"
          projectId={PROJECT.id}
          ticketId="tkt-ck"
          telemetry={makeTelemetry({
            phase: "checking_out_files",
            checkoutProgress: {
              checkedOutFiles: 1240,
              totalFiles: 3800,
              bytesProcessed: 412 * 1024 * 1024,
              totalBytes: null,
              lfsFilesDownloaded: 2,
              lfsTotalFiles: 5,
              percent: 33,
            },
            degradedFrom: {
              requestedProviderId: "claude",
              requestedModelId: "claude-opus-4",
              effectiveProviderId: "codex",
              effectiveModelId: "gpt-5.3-codex",
              reasonCode: "quota_exhausted",
              reasonSummary: "主模型额度耗尽，已自动切换备选",
              capabilityLoss: ["ultra_long_context"],
            },
          })}
        />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("execution-checkout-progress")).toHaveTextContent("1,240 / 3,800");
    expect(screen.getByTestId("execution-checkout-progress")).toHaveTextContent("LFS 2 / 5");
    expect(screen.getByTestId("execution-checkout-progress")).toHaveTextContent("33%");
    expect(screen.getByTestId("execution-degraded-notice")).toHaveTextContent("降级自 claude-opus-4");

    rerender(
      <StudioContext.Provider value={makeStudioMock({ openSettings })}>
        <ExecutionTelemetryStrip
          variant="full"
          projectId={PROJECT.id}
          ticketId="tkt-auth"
          telemetry={makeTelemetry({
            phase: "waiting_auth_recovery",
            errorCategory: "auth_failed",
            errorSummary: "ACP error (-32000): Authentication required with sk-proj-SECRET123456789",
          })}
        />
      </StudioContext.Provider>,
    );

    const bar = screen.getByTestId("execution-recovery-bar");
    expect(bar.className).not.toMatch(/border-l-/);
    expect(bar.textContent).not.toContain("sk-proj-SECRET123456789");

    const resumeBtn = screen.getByTestId("execution-recovery-btn-reauthenticate_and_resume");
    expect(resumeBtn.className).toContain("min-h-[44px]");
    await user.click(resumeBtn);
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledWith(PROJECT.id, "tkt-auth", { mode: "auth_recovered" });
    });

    await user.click(screen.getByTestId("execution-recovery-btn-open_model_settings"));
    expect(openSettings).toHaveBeenCalledWith("models");

    rerender(
      <StudioContext.Provider value={makeStudioMock({ openSettings })}>
        <ExecutionTelemetryStrip
          variant="full"
          projectId={PROJECT.id}
          ticketId="tkt-ws"
          telemetry={makeTelemetry({
            phase: "failed",
            errorCategory: "workspace_create_failed",
            errorSummary: "git worktree add failed",
          })}
        />
      </StudioContext.Provider>,
    );
    await user.click(screen.getByTestId("execution-recovery-btn-upgrade_workspace"));
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledWith(PROJECT.id, "tkt-ws", {
        mode: "upgrade_workspace",
        targetWorkspaceMode: "sparse_worktree",
      });
    });
  });

  it("renders borderless BotTurnOutcomeNotice for noop/held/failed and hides for acted", () => {
    const onOpenReplay = vi.fn();
    const onOpenModelSettings = vi.fn();
    const { rerender } = render(
      <BotTurnOutcomeNotice
        turnOutcome={{
          projectId: PROJECT.id,
          memberId: DIRECTOR.memberId,
          turnId: "turn-1",
          status: "completed",
          threadId: "th-1",
          triggerMessageId: "msg-1",
          missionId: null,
          outcome: "acted",
          replyPolicy: null,
          heldReason: null,
          reasonSummary: null,
          errorSummary: null,
          degradedFrom: null,
          ts: NOW,
        }}
        onOpenReplay={onOpenReplay}
      />,
    );
    expect(screen.queryByTestId("bot-turn-outcome-hint")).toBeNull();

    rerender(
      <BotTurnOutcomeNotice
        turnOutcome={{
          projectId: PROJECT.id,
          memberId: DIRECTOR.memberId,
          turnId: "turn-2",
          status: "noop",
          threadId: "th-1",
          triggerMessageId: "msg-1",
          missionId: null,
          outcome: "no_reply",
          replyPolicy: null,
          heldReason: null,
          reasonSummary: null,
          errorSummary: null,
          degradedFrom: null,
          ts: NOW,
        }}
        onOpenReplay={onOpenReplay}
      />,
    );
    const noopHint = screen.getByTestId("bot-turn-outcome-hint");
    expect(noopHint).toHaveTextContent("本轮无需回复");
    expect(noopHint.className).not.toMatch(/border-l-/);
    fireEvent.click(screen.getByTestId("bot-turn-outcome-replay-btn"));
    expect(onOpenReplay).toHaveBeenCalledWith("turn-2");

    rerender(
      <BotTurnOutcomeNotice
        turnOutcome={{
          projectId: PROJECT.id,
          memberId: DIRECTOR.memberId,
          turnId: "turn-3",
          status: "failed",
          threadId: "th-1",
          triggerMessageId: "msg-1",
          missionId: null,
          outcome: "failed",
          replyPolicy: null,
          heldReason: null,
          reasonSummary: null,
          errorSummary: "ACP error (-32000): Authentication required token=sk-proj-TOPSECRET999",
          degradedFrom: null,
          ts: NOW,
        }}
        onOpenReplay={onOpenReplay}
        onOpenModelSettings={onOpenModelSettings}
      />,
    );
    const failedHint = screen.getByTestId("bot-turn-outcome-hint");
    expect(failedHint.textContent).not.toContain("sk-proj-TOPSECRET999");
    fireEvent.click(screen.getByTestId("bot-turn-outcome-auth-btn"));
    expect(onOpenModelSettings).toHaveBeenCalledTimes(1);
  });

  it("refines SupervisorBriefCard mission status labels without 已开启", () => {
    expect(formatMissionStatusZh("open")).toBe("受理中");
    expect(formatMissionStatusZh("in_progress")).toBe("推进中");
    expect(formatMissionStatusZh("awaiting_summary")).toBe("待汇总");
    expect(formatMissionStatusZh("completed")).toBe("已收口");
    expect(formatMissionStatusZh("blocked")).toBe("已受阻");
    expect(formatMissionStatusZh("open")).not.toBe("已开启");
  });

  it("upgrades OrgMessageCard progress_capsule with 18-phase label, checkout %, degradedFrom, and inline auth recovery", async () => {
    const resumeSpy = vi
      .spyOn(api, "resumeTicketRecovery")
      .mockResolvedValue({ ok: true, ticketId: "tkt-a", phase: "verifying_auth" });
    const msg: OrgMessage = {
      id: "msg-prog",
      projectId: PROJECT.id,
      threadId: "th-1",
      seq: 1,
      authorKind: "bot",
      authorMemberId: DIRECTOR.memberId,
      authorUserId: null,
      msgType: "status",
      subject: "执行进度",
      bodyMd: "",
      parentMessageId: null,
      workItemId: null,
      payload: {
        card: "progress_capsule",
        jobs: [
          {
            ticketId: "tkt-a",
            title: "认证受阻任务",
            roleLabel: "开发助手",
            status: "queued",
            recoveryState: "waiting_network",
            lastError: "ACP error (-32000): Authentication required",
          },
          {
            ticketId: "tkt-b",
            title: "检出任务",
            status: "queued",
            telemetry: makeTelemetry({
              phase: "checking_out_files",
              checkoutProgress: {
                checkedOutFiles: 50,
                totalFiles: 100,
                bytesProcessed: 1024,
                totalBytes: null,
                lfsFilesDownloaded: 0,
                lfsTotalFiles: null,
                percent: 50,
              },
              degradedFrom: {
                requestedProviderId: "claude",
                requestedModelId: "opus",
                effectiveProviderId: "codex",
                effectiveModelId: "codex-mini",
                reasonCode: "rate_limited",
                reasonSummary: "触发限流降级",
                capabilityLoss: [],
              },
            }),
          },
        ],
      },
      createdAt: NOW,
    } as unknown as OrgMessage;

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <OrgMessageCard projectId={PROJECT.id} message={msg} />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("org-msg-progress-item-msg-prog-tkt-a")).toHaveTextContent("待恢复认证");
    expect(screen.getByTestId("org-msg-progress-item-msg-prog-tkt-b")).toHaveTextContent("检出中 50%");
    expect(screen.getByTestId("org-msg-degraded-tkt-b")).toHaveTextContent("已切换自 opus");
    fireEvent.click(screen.getByTestId("org-msg-recovery-resume-msg-prog"));
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledWith(PROJECT.id, "tkt-a", { mode: "auth_recovered" });
    });
  });

  it("renders Chinese phase in WorkItemDetailCanvas and retry calls resumeTicketRecovery instead of dispatchTicketFromWorkItem", async () => {
    const dispatchSpy = vi.spyOn(api, "dispatchTicketFromWorkItem");
    const resumeSpy = vi
      .spyOn(api, "resumeTicketRecovery")
      .mockResolvedValue({ ok: true, ticketId: "tkt-1", phase: "verifying_auth" });
    const item = makeWorkItem({
      linkedTickets: [
        {
          id: "tkt-1",
          title: "修复结算公式",
          status: "queued",
          ticketStatus: "queued",
          agentId: "codex",
          modelId: "gpt-5.3-codex",
          roleLabel: "开发助手",
          ownerMemberId: DIRECTOR.memberId,
          createdAt: NOW - 20_000,
          updatedAt: NOW - 5_000,
          telemetry: makeTelemetry({
            phase: "waiting_auth_recovery",
            errorCategory: "auth_failed",
            errorSummary: "ACP error (-32000): Authentication required",
          }),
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
      coordinator: { agentId: "claude", effectiveModelLabel: "Opus", modelSource: "explicit", status: "idle" },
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

    const linkedRow = await screen.findByTestId("work-detail-linked-ticket-tkt-1");
    expect(linkedRow).toHaveTextContent("待恢复认证");
    expect(linkedRow.textContent).not.toMatch(/\bqueued\b/);

    fireEvent.click(screen.getByTestId("work-detail-tab-execution"));
    const card = await screen.findByTestId("work-detail-active-ticket-card");
    expect(card).toHaveTextContent("正在等待认证恢复");
    expect(card.textContent).not.toMatch(/\bqueued\b/);

    fireEvent.click(screen.getByTestId("work-detail-ticket-retry-btn"));
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledWith(PROJECT.id, "tkt-1", { mode: "auth_recovered" });
    });
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it("eliminates false 未指派 via resolveWorkItemAssigneeDisplay while keeping undispatched items unassigned", () => {
    const dispatchedItem = makeWorkItem({
      linkedTickets: [
        {
          id: "tkt-9",
          title: "执行任务",
          status: "queued",
          agentId: "codex",
          roleLabel: "开发助手",
          ownerMemberId: DIRECTOR.memberId,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    const resDelegated = resolveWorkItemAssigneeDisplay(
      dispatchedItem,
      new Map([[DIRECTOR.memberId, DIRECTOR]]),
    );
    expect(resDelegated.kind).toBe("delegated_worker");
    expect(resDelegated.displayName).toBe("项目主管 · 开发助手");

    const explicitEff = makeWorkItem({
      effectiveAssignee: {
        kind: "delegated_worker",
        memberId: DIRECTOR.memberId,
        displayName: "项目主管 · 后端 CLI",
        roleLabel: "后端 CLI",
        executorLabel: "codex",
      },
    });
    expect(resolveWorkItemAssigneeDisplay(explicitEff).displayName).toBe("项目主管 · 后端 CLI");

    const trulyUnassigned = makeWorkItem({ linkedTickets: [], assignee: null, assigneeMemberId: null });
    expect(resolveWorkItemAssigneeDisplay(trulyUnassigned).kind).toBe("unassigned");
    expect(resolveWorkItemAssigneeDisplay(trulyUnassigned).displayName).toBe("未指派");

    const { rerender } = render(
      <WorkItemCard
        item={dispatchedItem}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(screen.getByTestId("work-item-effective-assignee-wi-1")).toHaveAttribute(
      "aria-label",
      "项目主管 · 开发助手",
    );

    rerender(
      <WorkItemCard
        item={trulyUnassigned}
        onOpen={vi.fn()}
        onClaim={vi.fn()}
        onComplete={vi.fn()}
        onArchive={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("work-item-effective-assignee-wi-1")).toBeNull();
    expect(screen.getByTestId("kanban-work-item-card-wi-1").textContent).not.toContain("未指派");
  });
});
