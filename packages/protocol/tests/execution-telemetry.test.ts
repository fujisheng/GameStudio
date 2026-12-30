import { describe, expect, it } from "vitest";
import {
  EXECUTION_PHASE_META,
  ExecutionPhaseBucketSchema,
  ExecutionPhaseSchema,
  ExecutionTelemetrySchema,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  isAgentWorkingPhase,
  isAttentionPhase,
  isPreparingPhase,
  isQueuedOrWaitingPhase,
  isTerminalExecutionPhase,
  type ExecutionPhase,
} from "../src/execution-telemetry.js";
import { deriveTaskLifecycleStage } from "../src/work-items.js";
import { ServerToWebEventSchema } from "../src/ws-protocol.js";

const EXPECTED_PHASES: ExecutionPhase[] = [
  "waiting_schedule",
  "waiting_executor",
  "checking_environment",
  "verifying_auth",
  "analyzing_scope",
  "preparing_workspace",
  "checking_out_files",
  "downloading_lfs",
  "starting_cli",
  "creating_session",
  "executing",
  "waiting_model",
  "waiting_user_approval",
  "waiting_auth_recovery",
  "waiting_auto_retry",
  "failed",
  "completed",
  "canceled",
];

describe("execution telemetry 18-phase state machine", () => {
  it("defines exact 18 phases, 5 buckets, and complete metadata", () => {
    expect(ExecutionPhaseSchema.options).toEqual(EXPECTED_PHASES);
    expect(ExecutionPhaseBucketSchema.options).toEqual([
      "queued_waiting",
      "preparing",
      "executing",
      "attention",
      "terminal",
    ]);

    for (const phase of EXPECTED_PHASES) {
      const meta = EXECUTION_PHASE_META[phase];
      expect(meta).toBeDefined();
      expect(meta.labelZh.trim().length).toBeGreaterThan(0);
      expect(meta.shortLabelZh.trim().length).toBeGreaterThan(0);
      expect(ExecutionPhaseBucketSchema.safeParse(meta.bucket).success).toBe(true);
      expect(["neutral", "accent", "success", "warning", "danger"]).toContain(meta.tone);
      expect(typeof meta.pulse).toBe("boolean");
    }
  });

  it("enforces mutually exclusive and exhaustive active/queued/terminal predicates", () => {
    for (const phase of EXPECTED_PHASES) {
      const active = isActivelyExecutingPhase(phase);
      const queued = isQueuedOrWaitingPhase(phase);
      const terminal = isTerminalExecutionPhase(phase);
      const matches = [active, queued, terminal].filter(Boolean).length;
      expect(matches, `phase ${phase} must match exactly one group`).toBe(1);
      expect(active).toBe(isPreparingPhase(phase) || isAgentWorkingPhase(phase));
    }

    expect(EXPECTED_PHASES.filter(isAttentionPhase).sort()).toEqual([
      "failed",
      "waiting_auth_recovery",
      "waiting_user_approval",
    ]);
  });

  it("derives execution phases from legacy statuses without inflating running counts", () => {
    expect(
      deriveExecutionPhaseFromLegacy({
        telemetryPhase: "downloading_lfs",
        ticketStatus: "queued",
      }),
    ).toBe("downloading_lfs");

    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "queued" })).toBe(
      "waiting_schedule",
    );
    expect(
      isActivelyExecutingPhase(deriveExecutionPhaseFromLegacy({ ticketStatus: "queued" })),
    ).toBe(false);

    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "queued",
        recoveryState: "waiting_network",
        lastError: "ACP error (-32000): provider authentication required",
      }),
    ).toBe("waiting_auth_recovery");

    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "queued",
        recoveryState: "auto_retrying",
      }),
    ).toBe("waiting_auto_retry");

    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "queued",
        recoveryState: "waiting_network",
        lastError: "ECONNRESET",
      }),
    ).toBe("waiting_auto_retry");

    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "waiting_human" })).toBe(
      "waiting_user_approval",
    );
    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "merge_blocked" })).toBe(
      "waiting_user_approval",
    );
    expect(deriveExecutionPhaseFromLegacy({ jobStatus: "needs_input" })).toBe(
      "waiting_user_approval",
    );

    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "running",
        liveActivityPhase: "initializing",
      }),
    ).toBe("creating_session");
    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "running",
        liveActivityPhase: "thinking",
      }),
    ).toBe("waiting_model");
    expect(
      deriveExecutionPhaseFromLegacy({
        ticketStatus: "running",
        liveActivityPhase: "responding",
      }),
    ).toBe("waiting_model");
    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "running" })).toBe("executing");

    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "starting" })).toBe(
      "starting_cli",
    );
    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "merged" })).toBe("completed");
    expect(deriveExecutionPhaseFromLegacy({ jobStatus: "done" })).toBe("completed");
    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "stopped" })).toBe("canceled");
    expect(deriveExecutionPhaseFromLegacy({ jobStatus: "cancelled" })).toBe("canceled");
    expect(deriveExecutionPhaseFromLegacy({ ticketStatus: "failed" })).toBe("failed");
  });

  it("counts execution buckets accurately", () => {
    const counts = countExecutionBuckets([
      "waiting_schedule",
      "waiting_executor",
      "checking_out_files",
      "executing",
      "waiting_model",
      "waiting_user_approval",
      "waiting_auth_recovery",
      "waiting_auto_retry",
      "failed",
      "completed",
      "canceled",
    ]);
    expect(counts).toEqual({
      total: 11,
      running: 3,
      preparing: 1,
      executing: 2,
      queued: 2,
      waitingAuth: 1,
      waitingApproval: 1,
      retrying: 1,
      failed: 1,
      completed: 1,
      canceled: 1,
      attention: 3,
    });
  });

  it("validates ExecutionTelemetrySchema with defaults and nested structures", () => {
    const now = 1_760_000_000_000;
    const parsed = ExecutionTelemetrySchema.parse({
      phase: "checking_out_files",
      phaseStartedAt: now,
      updatedAt: now,
      workspaceMode: "sparse_worktree",
      errorCategory: "auth_failed",
      checkoutProgress: {
        checkedOutFiles: 120,
        totalFiles: 300,
        percent: 40,
      },
      degradedFrom: {
        requestedProviderId: "opencode2",
        requestedModelId: "model-high",
        effectiveProviderId: "opencode2",
        effectiveModelId: "model-medium",
        reasonCode: "matrix_downgrade_fallback",
        reasonSummary: "Downgraded from high to medium",
      },
      assigneeDisplay: {
        kind: "delegated_worker",
        displayName: "项目主管 · 开发 CLI",
      },
      recoveryActions: [
        {
          kind: "reauthenticate_and_resume",
          label: "认证已恢复，继续执行",
          primary: true,
        },
      ],
    });
    expect(parsed.attemptNo).toBe(1);
    expect(parsed.elapsedMs).toBe(0);
    expect(parsed.checkoutProgress?.lfsFilesDownloaded).toBe(0);
    expect(parsed.degradedFrom?.capabilityLoss).toEqual([]);
  });

  it("prevents queued tickets from falsely masking failed or auth-blocked tickets in deriveTaskLifecycleStage", () => {
    const authBlocked = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        {
          status: "queued",
          ticketStatus: "queued",
          telemetry: { phase: "waiting_auth_recovery" },
        },
      ],
    });
    expect(authBlocked.exception).toBe("blocked");
    expect(authBlocked.needsYou).toBe(true);

    const telemetryFailed = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        {
          status: "queued",
          ticketStatus: "queued",
          telemetry: { phase: "failed" },
        },
      ],
    });
    expect(telemetryFailed.exception).toBe("failed");

    const failedPlusQueued = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        { status: "failed", ticketStatus: "failed" },
        {
          status: "queued",
          ticketStatus: "queued",
          telemetry: { phase: "waiting_schedule" },
        },
      ],
    });
    expect(failedPlusQueued.exception).toBe("failed");

    const failedPlusRetrying = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        { status: "failed", ticketStatus: "failed" },
        {
          status: "queued",
          ticketStatus: "queued",
          telemetry: { phase: "waiting_auto_retry" },
        },
      ],
    });
    expect(failedPlusRetrying.exception).toBe("failed");

    const failedPlusPreparing = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        { status: "failed", ticketStatus: "failed" },
        {
          status: "queued",
          ticketStatus: "queued",
          telemetry: { phase: "checking_out_files" },
        },
      ],
    });
    expect(failedPlusPreparing.exception).toBe("none");
  });

  it("parses execution.telemetry, extended worker.stream, and extended bot_turn.updated WS events", () => {
    const now = 1_760_000_000_000;
    const telemetry = {
      phase: "verifying_auth" as const,
      phaseStartedAt: now,
      updatedAt: now,
    };

    expect(
      ServerToWebEventSchema.safeParse({
        type: "execution.telemetry",
        projectId: "proj-1",
        ticketId: "tkt-1",
        telemetry,
        isProgressTick: false,
        ts: now,
      }).success,
    ).toBe(true);

    expect(
      ServerToWebEventSchema.safeParse({
        type: "worker.stream",
        projectId: "proj-1",
        ticketId: "tkt-1",
        entry: {
          id: "e-1",
          ticketId: "tkt-1",
          seq: 1,
          role: "system",
          kind: "system_event",
          body: "ok",
          createdAt: now,
          updatedAt: now,
        },
        telemetry,
        ts: now,
      }).success,
    ).toBe(true);

    // Legacy minimal bot_turn.updated stays valid
    expect(
      ServerToWebEventSchema.safeParse({
        type: "bot_turn.updated",
        projectId: "proj-1",
        memberId: "m-1",
        turnId: "turn-1",
        status: "noop",
        ts: now,
      }).success,
    ).toBe(true);

    // Extended bot_turn.updated parses cleanly
    expect(
      ServerToWebEventSchema.safeParse({
        type: "bot_turn.updated",
        projectId: "proj-1",
        memberId: "m-1",
        turnId: "turn-2",
        status: "noop",
        threadId: "th-1",
        triggerMessageId: "msg-1",
        missionId: "mis-1",
        outcome: "no_reply",
        replyPolicy: "optional_no_reply",
        heldReason: null,
        reasonSummary: "无需额外回复",
        errorSummary: null,
        degradedFrom: null,
        ts: now,
      }).success,
    ).toBe(true);
  });

  it("enforces terminal ticketStatus/jobStatus precedence over stale or inverted telemetry phases", () => {
    const stalePhases = [
      "waiting_model",
      "executing",
      "creating_session",
      "waiting_auth_recovery",
      "failed",
    ] as const;

    for (const stalePhase of stalePhases) {
      expect(
        deriveExecutionPhaseFromLegacy({
          ticketStatus: "merged",
          telemetry: { phase: stalePhase },
          liveActivityPhase: "thinking",
        }),
      ).toBe("completed");
      expect(
        deriveExecutionPhaseFromLegacy({
          jobStatus: "done",
          telemetryPhase: stalePhase,
          liveActivityPhase: "responding",
        }),
      ).toBe("completed");
      expect(
        deriveExecutionPhaseFromLegacy({
          ticketStatus: "stopped",
          telemetry: { phase: stalePhase },
        }),
      ).toBe("canceled");
      expect(
        deriveExecutionPhaseFromLegacy({
          ticketStatus: "canceled",
          telemetry: { phase: stalePhase },
        }),
      ).toBe("canceled");
      expect(
        deriveExecutionPhaseFromLegacy({
          jobStatus: "cancelled",
          telemetry: { phase: stalePhase },
        }),
      ).toBe("canceled");
      expect(
        deriveExecutionPhaseFromLegacy({
          ticketStatus: "failed",
          telemetry: { phase: stalePhase === "failed" ? "executing" : stalePhase },
        }),
      ).toBe("failed");
      expect(
        deriveExecutionPhaseFromLegacy({
          jobStatus: "failed",
          telemetryPhase: "waiting_model",
        }),
      ).toBe("failed");
    }

    const mergedWithStaleWaitingModel = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        {
          status: "done",
          ticketStatus: "merged",
          telemetry: { phase: "waiting_model" },
          executionPhase: "waiting_model",
        },
      ],
    });
    expect(mergedWithStaleWaitingModel.stage).not.toBe("executing");
    expect(mergedWithStaleWaitingModel.stage).toBe("reviewing");
    expect(mergedWithStaleWaitingModel.exception).toBe("none");
    expect(mergedWithStaleWaitingModel.needsYou).toBe(false);

    const mergedWithStaleAuthAndFailed = deriveTaskLifecycleStage({
      status: "in_progress",
      linkedTickets: [
        {
          status: "done",
          ticketStatus: "merged",
          errorCategory: "auth_failed",
          telemetry: { phase: "failed" },
          executionPhase: "waiting_auth_recovery",
        },
      ],
    });
    expect(mergedWithStaleAuthAndFailed.stage).toBe("reviewing");
    expect(mergedWithStaleAuthAndFailed.exception).toBe("none");
    expect(mergedWithStaleAuthAndFailed.needsYou).toBe(false);
  });
});
