import fs from "node:fs";
import {
  MAX_HOOK_CHAIN_DEPTH,
  isExplorePlanConverted,
  redactSensitiveText,
  resolveLaneExecutionPolicy,
  type ChatInteractionMode,
  type ChatQuote,
  type DispatchActivityId,
  type DispatchRequest,
  type ExplorePlan,
  type ForceReleaseDependenciesRequest,
  type GlobalCoordStarterGenre,
  type IntentLane,
  type ManualHandoffRequest,
  type ModelCapabilityId,
  type ModelSwitchMode,
  type PendingCoordinatorSwitch,
  type ProjectEngineType,
  type QuotaPoolCooldown,
  type ResolveDispatchDecisionInput,
  type SchedulingInteraction,
  type SchedulingTaskType,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type UpdateTicketDependenciesRequest,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import type { OrgDecisionActor, OrgLifecycleHooks, OrgMessageAuthor } from "../org/org-hooks.js";
import { upsertStructuredCardMessageInDb } from "../org/org-message-bus.js";
import { isGlobalOrgScopeId } from "../org/org-scope.js";
import { DispatchAttachmentService } from "../services/dispatch-attachment-service.js";
import type { EvolutionService } from "../services/evolution-service.js";
import { ReportAnnotationService } from "../services/report-annotation-service.js";
import { SuperAgentHarnessService } from "../services/super-agent-harness-service.js";
import { TaskReportService } from "../services/task-report-service.js";
import { resolveProviderFailoverProfile } from "./acp-provider-registry.js";
import { AcpRuntimeDriver } from "./acp-runtime-driver.js";
import { CapabilityDispatchResolver, type EffectiveModelCatalogResult } from "./capability-dispatch.js";
import { reconcileStaleDecisionCards } from "./decision-card-lifecycle.js";
import type { DependencyEvalAction } from "./dependency-manager.js";
import {
  EffectPermanentFailureError,
  EffectsQueue,
  type EffectRecord,
} from "./effects-queue.js";
import {
  ExecutionTelemetryTracker,
  type ExecutionTelemetryWsEvent,
} from "./execution-telemetry-tracker.js";
import {
  RecoveryTracker,
  createDefaultConnectivityProbe,
  type ConnectivityProbe,
} from "./failure-recovery.js";
import { ensureGlobalThreadRow } from "./global-dispatch-helpers.js";
import { ImageGenCapabilityRegistry, type ImageGenCapabilityProvider } from "./image-gen-providers.js";
import {
  MergeQueueService,
  type IntegratorContext,
  type IntegratorResult,
  type MergeStageProgressEvent,
} from "./merge-queue-service.js";
import { ModelFailoverResolver, QuotaCooldownRegistry } from "./model-failover.js";
import { PreflightChecker, invalidatePreflightCache } from "./preflight-checker.js";
import {
  STUDIO_GLOBAL_COORD_KEY,
  type AgentRuntimeDriver,
  type DiscoveredProviderInfo,
  type RuntimeStatus,
} from "./runtime-driver.js";
import { SchedulingEngine } from "./scheduling-engine.js";
import { SchedulingMcpGateway } from "./scheduling-mcp-gateway.js";
import type { MergeQueueItem, SchedulingInput, SchedulingTicket, WorkerLiveActivity } from "./types.js";
import { WorkerActivityTracker } from "./worker-activity-tracker.js";
import { consolidateWorkerSessionSummaries } from "./worker-session-consolidation.js";
import { WorkerSlots } from "./worker-slots.js";
import { WorkerStreamStore } from "./worker-stream-store.js";
import { WorktreeManager } from "./worktree-manager.js";
import { WorkspaceManager } from "./workspace/index.js";
import * as chatDecisions from "./orchestrator/chat-decisions.js";
import * as chatTurns from "./orchestrator/chat-turns.js";
import {
  formatActionableCoordinatorStartupError,
  isCoordinatorStartupFailure,
  pickFallbackCoordinatorProvider,
  shouldEnableStartupWarmup,
} from "./orchestrator/git-helpers.js";
import * as harnessFacade from "./orchestrator/harness-facade.js";
import {
  buildSchedulingMcpCallbacks,
  handleWorkspaceUpgradeApprovalRequired,
} from "./orchestrator/mcp-handlers.js";
import * as mergeRunner from "./orchestrator/merge-runner.js";
import * as projections from "./orchestrator/projections.js";
import * as routingAndCollab from "./orchestrator/routing-and-collab.js";
import {
  OrchestratorRuntimeState,
  getRuntimeStateCounts,
} from "./orchestrator/state.js";
import * as ticketControl from "./orchestrator/ticket-control.js";
import type {
  ActiveCoordinatorRunState,
  DispatchMessageReceipt,
  OrchestratorRuntimeStateCounts,
  SchedulingOrchestratorDeps,
  SchedulingResilienceOptions,
  SettingsUpdateSummary,
  StudioSettingsSnapshot,
  WorkerLiveLogEntry,
} from "./orchestrator/types.js";
import * as workerRunner from "./orchestrator/worker-runner.js";

export {
  formatActionableCoordinatorStartupError,
  isCoordinatorStartupFailure,
  pickFallbackCoordinatorProvider,
  shouldEnableStartupWarmup,
  type ActiveCoordinatorRunState,
  type DispatchMessageReceipt,
  type OrchestratorRuntimeStateCounts,
  type SchedulingOrchestratorDeps,
  type SchedulingResilienceOptions,
  type SettingsUpdateSummary,
  type WorkerLiveLogEntry,
};

/**
 * Facade coordinating scheduling engine, effects queue, merge queue, MCP gateway,
 * runtime driver, projections, chat turns, and stall watchdog.
 */
export class SchedulingOrchestrator {
  readonly effects: EffectsQueue;
  readonly slots: WorkerSlots;
  readonly engine: SchedulingEngine;
  readonly worktrees: WorktreeManager;
  readonly workspaceManager: WorkspaceManager;
  readonly telemetryTracker: ExecutionTelemetryTracker;
  readonly preflightChecker: PreflightChecker;
  readonly mergeQueue: MergeQueueService;
  readonly mcpGateway: SchedulingMcpGateway;
  readonly driver: AgentRuntimeDriver;
  readonly attachments: DispatchAttachmentService;
  readonly taskReports: TaskReportService;
  readonly reportAnnotations: ReportAnnotationService;
  readonly workerStreams: WorkerStreamStore;
  readonly harness: SuperAgentHarnessService;
  readonly quotaCooldowns: QuotaCooldownRegistry;
  readonly failoverResolver: ModelFailoverResolver;
  readonly capabilityDispatchResolver: CapabilityDispatchResolver;
  readonly imageGenRegistry = new ImageGenCapabilityRegistry();
  readonly connectivityProbe: ConnectivityProbe;
  readonly state: OrchestratorRuntimeState;
  private botTurnDeadLetterHandler:
    | ((input: { turnId: string; projectId: string | null; errorMessage: string }) => void)
    | null = null;

  constructor(readonly deps: SchedulingOrchestratorDeps) {
    this.connectivityProbe = deps.connectivityProbe ?? createDefaultConnectivityProbe();
    this.state = new OrchestratorRuntimeState(
      new WorkerActivityTracker(),
      new RecoveryTracker(),
    );
    this.quotaCooldowns = new QuotaCooldownRegistry(deps.db);
    this.failoverResolver = new ModelFailoverResolver(this.quotaCooldowns);
    this.capabilityDispatchResolver = new CapabilityDispatchResolver(this.quotaCooldowns);
    this.attachments = new DispatchAttachmentService(deps.db, deps.config);
    this.taskReports = new TaskReportService(deps.db, {
      dataDir: deps.config.dataDir,
    });
    this.reportAnnotations = new ReportAnnotationService(deps.db);
    this.harness = new SuperAgentHarnessService(deps.db, {
      dataDir: deps.config.dataDir,
      projectService: deps.projectService,
    });
    this.workerStreams = new WorkerStreamStore(deps.db, {
      onEntryUpdated: (projectId, entry, liveActivity) => {
        deps.onBroadcastWorkerStream?.(projectId, {
          ticketId: entry.ticketId,
          assignmentId: entry.assignmentId,
          entry,
          liveActivity,
          telemetry: this.telemetryTracker.getTelemetry(entry.ticketId),
        });
      },
    });
    this.telemetryTracker = new ExecutionTelemetryTracker({
      db: deps.db,
      onBroadcast: (ev: ExecutionTelemetryWsEvent) => {
        deps.onBroadcastExecutionTelemetry?.(ev);
      },
    });
    const initialSettings = this.readSettingsSnapshot();

    this.effects = new EffectsQueue(deps.db, {
      sweepIntervalMs: 2000,
      baseBackoffMs: 1000,
      maxBackoffMs: 60_000,
      onDeadLetter: (item, error) => {
        this.handleEffectDeadLetter(item, error);
      },
    });
    this.slots = new WorkerSlots(initialSettings.maxConcurrentWorkers, () => {
      this.effects.rescheduleMatchingDueNow(
        "launch_assignment",
        (_payload, meta) => meta.lastError === "WorkerSlots capacity reached",
      );
      this.effects.kick();
    });
    this.engine = new SchedulingEngine(deps.db, this.effects, this.slots, {
      defaultProviderId: initialSettings.workerAgent,
      defaultModelId: initialSettings.workerModel || null,
      resolveRoutingSettings: () => this.readSettingsSnapshot(),
      resolveDispatchContext: () => {
        const rawCached =
          this.driver.getCachedProviders?.() ?? this.state.lastKnownProviders ?? [];
        const cached = this.augmentProvidersWithCapabilities(rawCached);
        const profilesByProvider = new Map<
          string,
          ReturnType<typeof resolveProviderFailoverProfile>
        >();
        for (const p of cached) {
          profilesByProvider.set(
            p.id,
            resolveProviderFailoverProfile(
              this.driver.getProviderDescriptor?.(p.id) ?? null,
              p.id,
            ),
          );
        }
        return {
          providers: cached,
          profilesByProvider,
          cooldowns: this.quotaCooldowns,
        };
      },
      shouldRunSerialPostReviewOrApproval: (ticket) => {
        if ((ticket.hookDepth ?? 0) >= MAX_HOOK_CHAIN_DEPTH) {
          return false;
        }
        const settings = this.readSettingsSnapshot();
        const policy = resolveLaneExecutionPolicy({
          lane: ticket.intentLane ?? "L1_fast",
          trustLevel: settings.trustLevel,
          taskType: ticket.taskType ?? "coding",
          modelFallbackPolicy: settings.modelFallbackPolicy,
          mergeAutoL0: settings.mergeAutoL0,
        });
        return policy.shouldRunBlindReview || policy.requireMergeApproval;
      },
      onTicketChanged: (ticketId) => {
        const changed = this.engine.getTicket(ticketId);
        if (
          changed &&
          (changed.status === "merged" ||
            changed.status === "stopped" ||
            changed.status === "failed")
        ) {
          this.state.activityTracker.clear(ticketId);
        }
        this.syncTicketProjection(ticketId);
        this.state.orgHooks?.onTicketChanged?.(ticketId);
      },
      onDependencyActions: (actions) => {
        this.handleDependencyEvaluationActions(actions);
      },
    });
    this.worktrees = new WorktreeManager({ db: deps.db });
    this.workspaceManager = new WorkspaceManager({
      db: deps.db,
      dataDir: deps.config.dataDir,
      worktrees: this.worktrees,
      statfs: deps.statfs,
      minFreeDiskGbOverride: deps.minFreeDiskGbOverride,
    });
    this.mergeQueue = new MergeQueueService(deps.db, this.engine, this.worktrees, {
      onBeforeRemoveWorktree: ({ projectId, ticketId, worktreePath, workspaceRoot }) => {
        this.taskReports.persistExistingReportMediaFromWorktree({
          projectId,
          taskId: ticketId,
          worktreePath,
          workspaceRoot,
        });
      },
    });
    this.mcpGateway = new SchedulingMcpGateway({
      engine: this.engine,
      mergeQueue: this.mergeQueue,
      streamStore: this.workerStreams,
      dataDir: deps.config.dataDir,
      getOutputLanguage: () => this.readSettingsSnapshot().outputLanguage,
      callbacks: buildSchedulingMcpCallbacks(this),
      workspaceManager: this.workspaceManager,
      resolveProjectRoot: (projectId) => this.resolveProjectRoot(projectId),
      resolveProjectEngineType: (projectId) =>
        deps.projectService.getProjectById(projectId)?.engineType ?? null,
      onUpgradeApprovalRequired: (req) => this.handleWorkspaceUpgradeApprovalRequired(req),
    });
    this.driver =
      deps.driver ??
      new AcpRuntimeDriver({
        dataDir: deps.config.dataDir,
        mcpGateway: this.mcpGateway,
        resolveProjectRoot: (projectId) => this.resolveProjectRoot(projectId),
      });
    this.preflightChecker = new PreflightChecker({
      driver: this.driver,
      workspaceManager: this.workspaceManager,
      statfs: deps.statfs,
      resolveCliBinary: deps.resolveCliBinary,
      checkAuthReadiness: deps.checkAuthReadiness,
    });
    this.registerEffectHandlers(initialSettings.maxConcurrentWorkers);
  }

  setOrgLifecycleHooks(hooks: OrgLifecycleHooks | null): void {
    this.state.orgHooks = hooks;
  }

  setBotTurnDeadLetterHandler(
    handler:
      | ((input: { turnId: string; projectId: string | null; errorMessage: string }) => void)
      | null,
  ): void {
    this.botTurnDeadLetterHandler = handler;
  }

  private handleEffectDeadLetter(item: EffectRecord, error: unknown): void {
    const now = Date.now();
    const rawMsg = error instanceof Error ? error.message : String(error ?? item.lastError ?? "Unknown error");
    const redactedReason = redactSensitiveText(rawMsg).slice(0, 500);
    const errorCategory =
      error instanceof EffectPermanentFailureError ? error.category : null;

    if (item.kind === "explore_turn") {
      const payload = item.payload as { projectId?: string; planId?: string };
      const projectId = typeof payload.projectId === "string" ? payload.projectId : null;
      if (!projectId) return;
      const planId =
        typeof payload.planId === "string" && payload.planId.trim()
          ? payload.planId.trim()
          : (this.state.activeExplorePlanIdsByProject.get(projectId) ?? null);
      this.state.activeExploreTurns.delete(projectId);
      this.state.exploreTurnActedProjects.delete(projectId);
      this.state.activeExplorePlanIdsByProject.delete(projectId);
      this.state.activeExploreRevisionContext.delete(projectId);

      if (planId) {
        const existingPlan = this.harness.getPlan(planId);
        if (existingPlan && !isExplorePlanConverted(existingPlan)) {
          const failedPlan: ExplorePlan = {
            ...existingPlan,
            status: "failed",
            revising: false,
            failureReason: redactedReason,
            failedAt: now,
            latestExplorerNote: redactedReason,
            updatedAt: now,
          };
          this.deps.db
            .prepare(
              `UPDATE explore_plans
               SET status = 'failed', failure_reason = ?, failed_at = ?, plan_json = ?, updated_at = ?
               WHERE id = ? AND status != 'expanded'`,
            )
            .run(redactedReason, now, JSON.stringify(failedPlan), now, planId);
          this.upsertCreativeReportAnchorMessage(projectId, failedPlan, {
            revising: false,
          });
          try {
            const cardPayload = this.buildCreativeReportCardPayload(
              projectId,
              failedPlan,
              false,
            );
            upsertStructuredCardMessageInDb(
              this.deps.db,
              {
                projectId,
                cardKind: "explore_plan_card",
                subject: `方案探索失败 · ${existingPlan.title}`.slice(0, 160),
                bodyMd: `方案探索无法继续：${redactedReason}`,
                payload: {
                  planId,
                  cardStatus: "failed",
                  exploreTurn: true,
                  ...(errorCategory ? { errorCategory } : {}),
                  failureReason: redactedReason,
                  failedAt: now,
                  creativeReportCard: cardPayload,
                },
                idempotencyKey: `card:explore_plan_card:${planId}`,
                onDuplicate: "update",
              },
              {
                onCardPersisted: (ev) => {
                  const payload = {
                    threadId: ev.threadId,
                    messageId: ev.messageId,
                    msgType: ev.msgType,
                    ts: ev.ts,
                  };
                  if (ev.updated && !ev.created) {
                    this.deps.onBroadcastOrgMessageUpdated?.(ev.projectId, payload);
                  } else {
                    this.deps.onBroadcastOrgMessageCreated?.(ev.projectId, payload);
                  }
                },
              },
            );
          } catch {
            // Non-fatal: plan status and anchor card already updated
          }
        }
      }
      this.syncProjectThreadState(projectId);
      this.deps.onBroadcastDispatchUpdated?.(projectId);
      return;
    }

    if (item.kind === "launch_assignment") {
      const payload = item.payload as { ticketId?: string; projectId?: string };
      const ticketId =
        typeof payload.ticketId === "string" && payload.ticketId.trim()
          ? payload.ticketId.trim()
          : item.effectKey;
      const ticket = this.engine.getTicket(ticketId);
      if (!ticket || ticket.status !== "queued") return;
      const reportJson = JSON.stringify({ state: "failed", summary: redactedReason });
      const res = this.deps.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'failed',
               error_category = COALESCE(?, error_category),
               requires_user_action = 1,
               execution_phase = 'failed',
               retained_reason = ?,
               latest_report_json = ?,
               updated_at = ?
           WHERE id = ? AND status = 'queued'`,
        )
        .run(
          errorCategory,
          `failed:${redactedReason.slice(0, 120)}`,
          reportJson,
          now,
          ticketId,
        );
      if (res.changes > 0) {
        this.deps.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'failed',
                 error_category = COALESCE(?, error_category),
                 last_error = ?,
                 ended_at = COALESCE(ended_at, ?)
             WHERE ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(errorCategory, redactedReason, now, ticketId);
        this.syncTicketProjection(ticketId);
        this.state.orgHooks?.onTicketChanged?.(ticketId);
        this.syncProjectThreadState(ticket.projectId);
        this.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
      }
      return;
    }

    if (item.kind === "bot_turn") {
      const payload = item.payload as { turnId?: string; projectId?: string };
      const turnId =
        typeof payload.turnId === "string" && payload.turnId.trim()
          ? payload.turnId.trim()
          : null;
      const projectId =
        typeof payload.projectId === "string" && payload.projectId.trim()
          ? payload.projectId.trim()
          : null;
      if (!turnId) return;
      if (this.botTurnDeadLetterHandler) {
        this.botTurnDeadLetterHandler({
          turnId,
          projectId,
          errorMessage: redactedReason,
        });
        return;
      }
      const turnTable =
        projectId && isGlobalOrgScopeId(projectId)
          ? "studio_global_bot_turns"
          : "bot_turns";
      this.deps.db
        .prepare(
          `UPDATE ${turnTable}
           SET status = 'failed',
               outcome = 'failed',
               error_message = ?,
               ended_at = COALESCE(ended_at, ?),
               updated_at = ?
           WHERE id = ? AND status IN ('queued', 'running')`,
        )
        .run(redactedReason, now, now, turnId);
    }
  }

  private get orgHooks(): OrgLifecycleHooks | null {
    return this.state.orgHooks;
  }

  private get serialSharedLeases(): Map<string, string> {
    return this.state.serialSharedLeases;
  }

  private get ticketCapsuleMap(): Map<string, string> {
    return this.state.ticketCapsuleMap;
  }

  enqueueOrgEffect(
    kind:
      | "bot_turn"
      | "item_checkback"
      | "memory_freshness_sweep"
      | "memory_compaction"
      | "org_automation_tick"
      | "org_external_dispatch",
    effectKey: string,
    payload: Record<string, unknown>,
    options?: { delayMs?: number },
  ): void {
    this.effects.enqueue(kind, effectKey, payload, options);
  }

  getRuntimeStateCounts(): OrchestratorRuntimeStateCounts {
    return getRuntimeStateCounts(this);
  }

  runWorkerStallWatchdogPass(now: number = Date.now()): {
    warnedTicketIds: string[];
    abortedTicketIds: string[];
  } {
    return workerRunner.runWorkerStallWatchdogPass(this, now);
  }

  private registerEffectHandlers(_maxConcurrentWorkers: number): void {
    this.effects.registerHandler(
      "route_turn",
      async (item) => {
        await this.handleRouteTurnEffect(item.payload as Parameters<typeof chatTurns.handleRouteTurnEffect>[1]);
      },
      { concurrency: 1 },
    );
    this.effects.registerHandler(
      "explore_turn",
      async (item) => {
        await this.handleExploreTurnEffect(item.payload as Parameters<typeof chatTurns.handleExploreTurnEffect>[1]);
      },
      { concurrency: 1 },
    );
    this.effects.registerHandler(
      "route_global_turn",
      async (item) => {
        await this.handleRouteGlobalTurnEffect(item.payload as Parameters<typeof chatTurns.handleRouteGlobalTurnEffect>[1]);
      },
      { concurrency: 1 },
    );
    this.effects.registerHandler(
      "launch_assignment",
      async (item) => {
        await this.handleLaunchAssignmentEffect(item.payload as Parameters<typeof workerRunner.handleLaunchAssignmentEffect>[1]);
      },
      { concurrency: () => this.slots.getMaxSlots() + 1 },
    );
    this.effects.registerPrioritySorter("launch_assignment", (items) => {
      return [...items].sort((a, b) => {
        const pa = Boolean((a.payload as { priorityHuman?: boolean }).priorityHuman);
        const pb = Boolean((b.payload as { priorityHuman?: boolean }).priorityHuman);
        const scoreA = this.engine.computeCriticalPathLaunchScore(a.effectKey, pa);
        const scoreB = this.engine.computeCriticalPathLaunchScore(b.effectKey, pb);
        if (scoreB !== scoreA) return scoreB - scoreA;
        return a.seq - b.seq;
      });
    });
    this.effects.registerHandler(
      "deliver_input",
      async (item) => {
        const p = item.payload as { projectId: string; ticketId: string };
        await this.handleDeliverInputEffect(p.ticketId);
      },
      { concurrency: 4 },
    );
    this.effects.registerHandler(
      "merge_ticket",
      async (item) => {
        const p = item.payload as { projectId: string; ticketId: string };
        await this.handleMergeTicketEffect(p.projectId, p.ticketId);
      },
      { concurrency: 4 },
    );
    this.effects.registerHandler(
      "cleanup_worktree",
      async (item) => {
        const p = item.payload as {
          projectId: string;
          ticketId: string;
          worktreePath: string | null;
          branchName: string | null;
        };
        const currentTicket = this.engine.getTicket(p.ticketId);
        if (
          currentTicket &&
          currentTicket.archivedAt === null &&
          currentTicket.endedAt === null &&
          currentTicket.status !== "merged" &&
          currentTicket.status !== "stopped"
        ) {
          return;
        }
        const projectRoot = this.resolveProjectRoot(p.projectId);
        if (projectRoot) {
          await this.worktrees.removeWorktree({
            projectRoot,
            worktreePath: p.worktreePath,
            branchName: p.branchName,
          });
        }
        this.engine.markWorktreeCleaned(p.ticketId);
      },
      { concurrency: 2 },
    );
    this.effects.registerHandler(
      "stop_session",
      async (item) => {
        const p = item.payload as {
          sessionId: string;
          ticketId?: string;
          assignmentId?: string;
        };
        if (p.ticketId && p.assignmentId) {
          const currentTicket = this.engine.getTicket(p.ticketId);
          if (
            currentTicket &&
            currentTicket.activeAssignmentId &&
            currentTicket.activeAssignmentId !== p.assignmentId &&
            (currentTicket.status === "running" ||
              currentTicket.status === "queued" ||
              currentTicket.status === "waiting_human")
          ) {
            const currentAsg = this.engine.getAssignment(currentTicket.activeAssignmentId);
            if (!currentAsg?.driverSessionId || currentAsg.driverSessionId === p.sessionId) {
              return;
            }
          }
        }
        if (p.sessionId) {
          await this.driver.stopSession(p.sessionId);
          const tok = this.state.activeSessionTokens.get(p.sessionId);
          if (tok) {
            this.state.activeSessionTokens.delete(p.sessionId);
            this.mcpGateway.revokeToken(tok);
          }
          if (p.ticketId && this.state.ticketActiveSessionId.get(p.ticketId) === p.sessionId) {
            this.state.ticketActiveSessionId.delete(p.ticketId);
          }
        }
      },
      { concurrency: 4 },
    );

    const orgEffectHandler = async (item: EffectRecord) => {
      await this.state.orgHooks?.handleOrgEffect?.(item);
    };
    this.effects.registerHandler("bot_turn", orgEffectHandler, { concurrency: 4 });
    this.effects.registerHandler("item_checkback", orgEffectHandler, { concurrency: 2 });
    this.effects.registerHandler("memory_freshness_sweep", orgEffectHandler, { concurrency: 1 });
    this.effects.registerHandler("memory_compaction", orgEffectHandler, { concurrency: 1 });
    this.effects.registerHandler("org_automation_tick", orgEffectHandler, { concurrency: 2 });
    this.effects.registerHandler("org_external_dispatch", orgEffectHandler, { concurrency: 2 });
  }

  async start(): Promise<void> {
    if (this.state.started || this.state.closed) return;
    this.state.started = true;
    await this.mcpGateway.start();
    const reconciled = this.engine.reconcileInterrupted();
    for (const tid of reconciled.reconciledMergedTicketIds) {
      const mergedTicket = this.engine.getTicket(tid);
      if (mergedTicket) {
        this.workerStreams.settleRunningToolCalls({
          projectId: mergedTicket.projectId,
          ticketId: tid,
          status: "completed",
        });
      }
      this.projectTicketState(tid);
      if (mergedTicket) {
        this.wakeDependentTickets(tid, mergedTicket.projectId);
      }
    }
    for (const tid of reconciled.reconciledTerminalTicketIds) {
      const terminalTicket = this.engine.getTicket(tid);
      if (terminalTicket) {
        this.workerStreams.settleRunningToolCalls({
          projectId: terminalTicket.projectId,
          ticketId: tid,
          status: terminalTicket.status === "merged" ? "completed" : "failed",
        });
      }
      this.projectTicketState(tid);
      if (terminalTicket) {
        this.engine.evaluateDependentsOfUpstream(tid, terminalTicket.projectId);
      }
    }
    if (reconciled.dependencyActions.length > 0) {
      this.handleDependencyEvaluationActions(reconciled.dependencyActions);
    }
    for (const tid of reconciled.recoveredTicketIds) {
      this.projectTicketState(tid);
    }
    const reconciledDecisions = reconcileStaleDecisionCards(this.deps.db);
    for (const pid of reconciledDecisions.affectedProjectIds) {
      this.syncProjectThreadState(pid);
    }
    this.syncGlobalThreadState();

    const threads = this.deps.db
      .prepare(
        "SELECT project_id, orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
      )
      .all() as Array<{ project_id: string; orca_repo_path: string | null }>;
    for (const row of threads) {
      if (row.orca_repo_path && fs.existsSync(row.orca_repo_path)) {
        try {
          await this.reconcileProjectExternalMerges(row.project_id);
        } catch {}
        try {
          await this.worktrees.reconcileOrphanWorktrees({
            projectRoot: row.orca_repo_path,
            tickets: this.engine.listTickets(row.project_id),
          });
        } catch {}
        try {
          this.workspaceManager.reconcileOrphanWorktrees(
            row.project_id,
            row.orca_repo_path,
          );
        } catch {}
        try {
          await this.workspaceManager.gcExpiredLeases(
            row.project_id,
            row.orca_repo_path,
          );
        } catch {}
      }
    }

    if (!this.state.closed && !this.state.workspaceGcTimer) {
      const gcTimer = setInterval(() => {
        if (this.state.closed || !this.deps.db.open) return;
        try {
          const rows = this.deps.db
            .prepare(
              "SELECT project_id, orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
            )
            .all() as Array<{ project_id: string; orca_repo_path: string | null }>;
          for (const r of rows) {
            if (r.orca_repo_path && fs.existsSync(r.orca_repo_path)) {
              void this.workspaceManager
                .gcExpiredLeases(r.project_id, r.orca_repo_path)
                .catch(() => undefined);
            }
          }
        } catch {}
      }, 10 * 60_000);
      gcTimer.unref?.();
      this.state.workspaceGcTimer = gcTimer;
    }

    try {
      const startupSettings = this.readSettingsSnapshot();
      this.workerStreams.pruneExpiredStreamPayloads(
        startupSettings.modelFallbackPolicy.streamRetentionDays,
      );
    } catch {}

    await this.effects.start();
    const { warnMs, abortMs, checkIntervalMs } = workerRunner.resolveWorkerStallThresholds(this);
    if (!this.state.closed && checkIntervalMs > 0 && (warnMs > 0 || abortMs > 0)) {
      const timer = setInterval(() => {
        if (this.state.closed) return;
        this.runWorkerStallWatchdogPass();
      }, checkIntervalMs);
      timer.unref?.();
      this.state.stallWatchdogTimer = timer;
    }

    const shouldPrewarmOnStart = shouldEnableStartupWarmup({
      explicit: this.deps.enableStartupWarmup,
    });
    if (!this.state.closed && shouldPrewarmOnStart && this.driver.prewarmCoordinator) {
      void this.prewarmGlobalCoordinatorInBackground();
    }
  }

  private async prewarmGlobalCoordinatorInBackground(): Promise<void> {
    if (this.state.closed || !this.deps.db.open || !this.driver.prewarmCoordinator) {
      return;
    }
    try {
      ensureGlobalThreadRow(this.deps.db);
      const settings = this.readSettingsSnapshot();
      const threadOverride = this.deps.db
        .prepare(
          "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
        )
        .get() as
        | { dispatcher_agent: string | null; dispatcher_model: string | null }
        | undefined;
      const providerId =
        threadOverride?.dispatcher_agent?.trim() || settings.dispatcherAgent;
      const modelId =
        threadOverride?.dispatcher_model?.trim() ||
        settings.dispatcherModel ||
        null;
      await this.driver.prewarmCoordinator({
        projectId: STUDIO_GLOBAL_COORD_KEY,
        role: "global_coordinator",
        allowedProjectIds: null,
        providerId,
        modelId,
      });
    } catch {}
  }

  setUsageSummaryProvider(
    provider: () => Promise<SubscriptionUsageSummary | null>,
  ): void {
    this.state.usageSummaryProvider = provider;
  }

  setEvolutionService(evo: EvolutionService): void {
    this.harness.setEvolutionService(evo);
  }

  setProjectCreator(
    creator: (
      input: {
        name?: string;
        idea: string;
        engineType?: ProjectEngineType;
        genre?: GlobalCoordStarterGenre;
        artStyle?: string;
        localPath?: string;
        autoStart?: boolean;
      },
      userId: string,
    ) => Promise<{ projectId: string; userMessage: unknown | null }>,
  ): void {
    this.state.projectCreator = creator;
  }

  setProjectTeamOrchestrator(
    orchestrator: OrchestratorRuntimeState["projectTeamOrchestrator"],
  ): void {
    this.state.projectTeamOrchestrator = orchestrator;
  }

  isDrainingForRestart(): boolean {
    return this.state.drainingForRestart;
  }

  setDrainingForRestart(draining: boolean): void {
    this.state.drainingForRestart = draining;
  }

  async waitForDrain(options?: {
    timeoutMs?: number;
    pollIntervalMs?: number;
  }): Promise<{
    drained: boolean;
    remainingRunning: number;
    remainingMerging: number;
  }> {
    const timeoutMs = Math.max(50, options?.timeoutMs ?? 30_000);
    const pollIntervalMs = Math.max(20, options?.pollIntervalMs ?? 120);
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const snap = this.getContinuitySnapshot();
      if (snap.runningWorkersCount === 0 && snap.mergingTicketsCount === 0) {
        return { drained: true, remainingRunning: 0, remainingMerging: 0 };
      }
      if (Date.now() >= deadline || this.state.closed) {
        return {
          drained: false,
          remainingRunning: snap.runningWorkersCount,
          remainingMerging: snap.mergingTicketsCount,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  getContinuitySnapshot(): {
    activeTasksCount: number;
    runningWorkersCount: number;
    queuedTicketsCount: number;
    mergingTicketsCount: number;
    willAutoResume: boolean;
  } {
    if (!this.deps.db.open) {
      return {
        activeTasksCount: 0,
        runningWorkersCount: 0,
        queuedTicketsCount: 0,
        mergingTicketsCount: 0,
        willAutoResume: true,
      };
    }
    const rows = this.deps.db
      .prepare(
        `SELECT status, COUNT(*) AS c
         FROM scheduling_tickets
         WHERE archived_at IS NULL
           AND ended_at IS NULL
           AND status IN ('running', 'queued', 'merging')
         GROUP BY status`,
      )
      .all() as Array<{ status: string; c: number }>;
    let runningWorkersCount = 0;
    let queuedTicketsCount = 0;
    let mergingTicketsCount = 0;
    for (const row of rows) {
      if (row.status === "running") runningWorkersCount = row.c;
      else if (row.status === "queued") queuedTicketsCount = row.c;
      else if (row.status === "merging") mergingTicketsCount = row.c;
    }
    return {
      activeTasksCount: runningWorkersCount + queuedTicketsCount + mergingTicketsCount,
      runningWorkersCount,
      queuedTicketsCount,
      mergingTicketsCount,
      willAutoResume: true,
    };
  }

  async close(): Promise<void> {
    if (this.state.closed) return;
    this.state.closed = true;
    this.effects.markShuttingDown();
    if (this.state.stallWatchdogTimer) {
      clearInterval(this.state.stallWatchdogTimer);
      this.state.stallWatchdogTimer = null;
    }
    if (this.state.workspaceGcTimer) {
      clearInterval(this.state.workspaceGcTimer);
      this.state.workspaceGcTimer = null;
    }
    this.telemetryTracker.close();
    invalidatePreflightCache();
    for (const timer of this.state.waitingHumanTimers.values()) {
      clearTimeout(timer);
    }
    this.state.waitingHumanTimers.clear();
    this.state.workerLiveLogs.clear();
    this.state.ticketCapsuleMap.clear();
    this.state.activeCapsuleByProject.clear();
    this.state.interruptedForSteerTickets.clear();
    this.state.activeSessionTokens.clear();
    this.state.ticketActiveSessionId.clear();
    this.state.lastIntegratorTargetByTicket.clear();
    this.state.hooksEvaluatedTicketIds.clear();
    this.workerStreams.clearInMemory();
    await this.driver.close();
    await this.effects.stop();
    await this.mcpGateway.stop();
  }

  refreshSlotLimit(): void {
    const snap = this.readSettingsSnapshot();
    this.slots.setMaxSlots(snap.maxConcurrentWorkers);
  }

  // ---- Routing, model catalog, cross-CLI collaboration & coordinator hot-switch ----
  readSettingsSnapshot(): StudioSettingsSnapshot {
    return routingAndCollab.readSettingsSnapshot(this);
  }
  createProjectForGlobalCoordinator(...args: Parameters<typeof routingAndCollab.createProjectForGlobalCoordinator> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.createProjectForGlobalCoordinator(this, ...args);
  }
  listQuotaCooldowns(): QuotaPoolCooldown[] {
    return routingAndCollab.listQuotaCooldowns(this);
  }
  clearQuotaCooldown(poolKey: string): boolean {
    return routingAndCollab.clearQuotaCooldown(this, poolKey);
  }
  listTicketInteractions(ticketId: string): SchedulingInteraction[] {
    return routingAndCollab.listTicketInteractions(this, ticketId);
  }
  resolveEffectiveModelId(providerId: string, modelId?: string | null) {
    return routingAndCollab.resolveEffectiveModelId(this, providerId, modelId);
  }
  extractPoolIdForTarget(providerId: string, modelId?: string | null, errorMessage?: string | null) {
    return routingAndCollab.extractPoolIdForTarget(this, providerId, modelId, errorMessage);
  }
  getPoolCooldownForTarget(...args: Parameters<typeof routingAndCollab.getPoolCooldownForTarget> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.getPoolCooldownForTarget(this, ...args);
  }
  collectTicketVisitedPools(ticketId: string) {
    return routingAndCollab.collectTicketVisitedPools(this, ticketId);
  }
  registerImageGenProvider(provider: ImageGenCapabilityProvider): () => void {
    return routingAndCollab.registerImageGenProvider(this, provider);
  }
  augmentProvidersWithCapabilities(providers: DiscoveredProviderInfo[]) {
    return routingAndCollab.augmentProvidersWithCapabilities(this, providers);
  }
  collectTicketTriggerIds(...args: Parameters<typeof routingAndCollab.collectTicketTriggerIds> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.collectTicketTriggerIds(this, ...args);
  }
  resolveCapabilityDispatch(...args: Parameters<typeof routingAndCollab.resolveCapabilityDispatch> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.resolveCapabilityDispatch(this, ...args);
  }
  resolveFailoverForTarget(...args: Parameters<typeof routingAndCollab.resolveFailoverForTarget> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.resolveFailoverForTarget(this, ...args);
  }
  getQuotaCooldownRegistry(): QuotaCooldownRegistry {
    return routingAndCollab.getQuotaCooldownRegistry(this);
  }
  assertSelectedModelOrThrow(...args: Parameters<typeof routingAndCollab.assertSelectedModelOrThrow> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.assertSelectedModelOrThrow(this, ...args);
  }
  validateDispatchTargetAndTags(...args: Parameters<typeof routingAndCollab.validateDispatchTargetAndTags> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.validateDispatchTargetAndTags(this, ...args);
  }
  getModelCatalogWithContext(forceRefresh = false) {
    return routingAndCollab.getModelCatalogWithContext(this, forceRefresh);
  }
  getModelCatalog(forceRefresh = false): Promise<EffectiveModelCatalogResult> {
    return routingAndCollab.getModelCatalog(this, forceRefresh);
  }
  simulateDispatch(...args: Parameters<typeof routingAndCollab.simulateDispatch> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.simulateDispatch(this, ...args);
  }
  recordAndAnnounceWorkerHandoff(...args: Parameters<typeof routingAndCollab.recordAndAnnounceWorkerHandoff> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.recordAndAnnounceWorkerHandoff(this, ...args);
  }
  runPeerReadOnlyTurn(...args: Parameters<typeof routingAndCollab.runPeerReadOnlyTurn> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.runPeerReadOnlyTurn(this, ...args);
  }
  buildCollaborationContext(...args: Parameters<typeof routingAndCollab.buildCollaborationContext> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.buildCollaborationContext(this, ...args);
  }
  handleWorkerConsultPeer(...args: Parameters<typeof routingAndCollab.handleWorkerConsultPeer> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.handleWorkerConsultPeer(this, ...args);
  }
  handleWorkerRequestReview(...args: Parameters<typeof routingAndCollab.handleWorkerRequestReview> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.handleWorkerRequestReview(this, ...args);
  }
  handleWorkerDelegateStage(...args: Parameters<typeof routingAndCollab.handleWorkerDelegateStage> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.handleWorkerDelegateStage(this, ...args);
  }
  manualHandoffTicket(...args: Parameters<typeof routingAndCollab.manualHandoffTicket> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.manualHandoffTicket(this, ...args);
  }
  getCoordinatorRuntimeStatus(coordKey: string) {
    return routingAndCollab.getCoordinatorRuntimeStatus(this, coordKey);
  }
  listPendingCoordinatorSwitches(): PendingCoordinatorSwitch[] {
    return routingAndCollab.listPendingCoordinatorSwitches(this);
  }
  resolveModeForCoordinator(...args: Parameters<typeof routingAndCollab.resolveModeForCoordinator> extends [unknown, ...infer R] ? R : never): ModelSwitchMode {
    return routingAndCollab.resolveModeForCoordinator(this, ...args);
  }
  resolveDynamicCoordinatorTarget(coordKey: string = STUDIO_GLOBAL_COORD_KEY) {
    return routingAndCollab.resolveDynamicCoordinatorTarget(this, coordKey);
  }
  resolveBotTurnModelTarget(...args: Parameters<typeof routingAndCollab.resolveBotTurnModelTarget> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.resolveBotTurnModelTarget(this, ...args);
  }
  resolveEffectiveCoordinatorTarget(coordKey: string) {
    return routingAndCollab.resolveEffectiveCoordinatorTarget(this, coordKey);
  }
  loadRecentCoordinatorMessages(...args: Parameters<typeof routingAndCollab.loadRecentCoordinatorMessages> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.loadRecentCoordinatorMessages(this, ...args);
  }
  recordCoordinatorHandoffAudit(...args: Parameters<typeof routingAndCollab.recordCoordinatorHandoffAudit> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.recordCoordinatorHandoffAudit(this, ...args);
  }
  broadcastCoordinatorKeyUpdate(coordKey: string): void {
    return routingAndCollab.broadcastCoordinatorKeyUpdate(this, coordKey);
  }
  requestCoordinatorModelSwitch(...args: Parameters<typeof routingAndCollab.requestCoordinatorModelSwitch> extends [unknown, ...infer R] ? R : never) {
    return routingAndCollab.requestCoordinatorModelSwitch(this, ...args);
  }
  finalizePendingCoordinatorSwitch(coordKey: string, pending: PendingCoordinatorSwitch, capsuleMessageId?: string | null) {
    return routingAndCollab.finalizePendingCoordinatorSwitch(this, coordKey, pending, capsuleMessageId);
  }
  onSettingsUpdated(change?: SettingsUpdateSummary): PendingCoordinatorSwitch[] {
    return routingAndCollab.onSettingsUpdated(this, change);
  }
  onProjectThreadSettingsUpdated(...args: Parameters<typeof routingAndCollab.onProjectThreadSettingsUpdated> extends [unknown, ...infer R] ? R : never): PendingCoordinatorSwitch | null {
    return routingAndCollab.onProjectThreadSettingsUpdated(this, ...args);
  }
  listProviders(forceRefresh = false): Promise<{ providers: DiscoveredProviderInfo[] }> {
    return routingAndCollab.listProviders(this, forceRefresh);
  }
  getRuntimeStatus(forceRefresh = false): Promise<RuntimeStatus> {
    return routingAndCollab.getRuntimeStatus(this, forceRefresh);
  }

  // ---- Ticket control ----
  listProjectTicketsAndMerges(projectId: string) {
    return ticketControl.listProjectTicketsAndMerges(this, projectId);
  }
  updateTicketDependencies(projectId: string, ticketId: string, req: UpdateTicketDependenciesRequest) {
    return ticketControl.updateTicketDependencies(this, projectId, ticketId, req);
  }
  forceReleaseTicketDependencies(projectId: string, ticketId: string, req: ForceReleaseDependenciesRequest) {
    return ticketControl.forceReleaseTicketDependencies(this, projectId, ticketId, req);
  }
  retryTicket(projectId: string, ticketId: string): Promise<SchedulingTicket> {
    return ticketControl.retryTicket(this, projectId, ticketId);
  }
  resumeTicketRecovery(
    projectId: string,
    ticketId: string,
    input: {
      mode: "auth_recovered" | "retry_now" | "upgrade_workspace";
      targetWorkspaceMode?: WorkspaceModeV2;
      actorUserId?: string | null;
    },
  ) {
    return ticketControl.resumeTicketRecovery(this, projectId, ticketId, input);
  }
  handleWorkspaceUpgradeApprovalRequired(
    req: Parameters<typeof handleWorkspaceUpgradeApprovalRequired>[1],
  ) {
    return handleWorkspaceUpgradeApprovalRequired(this, req);
  }
  stopTicket(projectId: string, ticketId: string): Promise<SchedulingTicket> {
    return ticketControl.stopTicket(this, projectId, ticketId);
  }
  archiveOrDeleteWorkerJob(projectId: string, jobId: string, options?: { mode?: "archive" | "permanent"; reason?: string }) {
    return ticketControl.archiveOrDeleteWorkerJob(this, projectId, jobId, options);
  }
  restoreWorkerJob(projectId: string, jobId: string): Promise<boolean> {
    return ticketControl.restoreWorkerJob(this, projectId, jobId);
  }

  // ---- Merge runner ----
  approveTicketMerge(projectId: string, ticketId: string, options?: { producerGuidance?: string | null; forceEscalated?: boolean; resolvingDecisionMessageId?: string }): Promise<MergeQueueItem> {
    return mergeRunner.approveTicketMerge(this, projectId, ticketId, options);
  }
  reconcileExternalMergedTicket(projectId: string, ticketId: string, options?: { forceManualConfirm?: boolean }) {
    return mergeRunner.reconcileExternalMergedTicket(this, projectId, ticketId, options);
  }
  reconcileProjectExternalMerges(projectId: string): Promise<string[]> {
    return mergeRunner.reconcileProjectExternalMerges(this, projectId);
  }
  scheduleProjectExternalMergeReconcile(projectId: string, minIntervalMs = 10_000): void {
    return mergeRunner.scheduleProjectExternalMergeReconcile(this, projectId, minIntervalMs);
  }
  discardTicketMerge(projectId: string, ticketId: string): Promise<MergeQueueItem | null> {
    return mergeRunner.discardTicketMerge(this, projectId, ticketId);
  }
  handleMergeTicketEffect(projectId: string, ticketId: string): Promise<void> {
    return mergeRunner.handleMergeTicketEffect(this, projectId, ticketId);
  }
  hasIdenticalPendingMergeCard(projectId: string, ticketId: string, question: string, excludeMessageId?: string): boolean {
    return mergeRunner.hasIdenticalPendingMergeCard(this, projectId, ticketId, question, excludeMessageId);
  }
  createMergeStageObserver(projectId: string, ticketId: string): (ev: MergeStageProgressEvent) => void {
    return mergeRunner.createMergeStageObserver(this, projectId, ticketId);
  }
  finalizeMergeOutcome(projectId: string, ticketId: string, result: MergeQueueItem, options?: { excludeDecisionMessageId?: string }): Promise<void> {
    return mergeRunner.finalizeMergeOutcome(this, projectId, ticketId, result, options);
  }
  runIntegratorSession(projectId: string, ctx: IntegratorContext, quotaRetryUsed = false): Promise<IntegratorResult> {
    return mergeRunner.runIntegratorSession(this, projectId, ctx, quotaRetryUsed);
  }
  checkpointDirtyWorkspace(projectId: string, message?: string) {
    return mergeRunner.checkpointDirtyWorkspace(this, projectId, message);
  }
  emitSerialMergeDecisionCard(projectId: string, ticket: SchedulingTicket, question: string): void {
    return mergeRunner.emitSerialMergeDecisionCard(this, projectId, ticket, question);
  }
  completeSerialSharedMerge(projectId: string, ticket: SchedulingTicket): Promise<void> {
    return mergeRunner.completeSerialSharedMerge(this, projectId, ticket);
  }
  evaluateAndEnqueueMergedHooks(projectId: string, ticket: SchedulingTicket, mergedCommitSha: string | null): Promise<void> {
    return mergeRunner.evaluateAndEnqueueMergedHooks(this, projectId, ticket, mergedCommitSha);
  }
  finalizeSerialMergedTicket(projectId: string, ticket: SchedulingTicket, summary: string): Promise<void> {
    return mergeRunner.finalizeSerialMergedTicket(this, projectId, ticket, summary);
  }

  // ---- Chat & decisions ----
  sendUserMessage(...args: Parameters<typeof chatDecisions.sendUserMessage> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.sendUserMessage(this, ...args);
  }
  resolveDecision(...args: Parameters<typeof chatDecisions.resolveDecision> extends [unknown, ...infer R] ? R : never): Promise<void> {
    return chatDecisions.resolveDecision(this, ...args);
  }
  sendGlobalUserMessage(...args: Parameters<typeof chatDecisions.sendGlobalUserMessage> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.sendGlobalUserMessage(this, ...args);
  }
  resolveGlobalDecision(...args: Parameters<typeof chatDecisions.resolveGlobalDecision> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.resolveGlobalDecision(this, ...args);
  }
  readGlobalProducerUtterancesForTrigger(triggerId: string) {
    return chatDecisions.readGlobalProducerUtterancesForTrigger(this, triggerId);
  }
  isGlobalRowVisible(...args: Parameters<typeof chatDecisions.isGlobalRowVisible> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.isGlobalRowVisible(this, ...args);
  }
  readGlobalRecentProducerContext(...args: Parameters<typeof chatDecisions.readGlobalRecentProducerContext> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.readGlobalRecentProducerContext(this, ...args);
  }
  readGlobalDispatchHistory(...args: Parameters<typeof chatDecisions.readGlobalDispatchHistory> extends [unknown, ...infer R] ? R : never) {
    return chatDecisions.readGlobalDispatchHistory(this, ...args);
  }

  // ---- Chat turns & creative report anchors ----
  handleRouteGlobalTurnEffect(...args: Parameters<typeof chatTurns.handleRouteGlobalTurnEffect> extends [unknown, ...infer R] ? R : never) {
    return chatTurns.handleRouteGlobalTurnEffect(this, ...args);
  }
  handleRouteTurnEffect(...args: Parameters<typeof chatTurns.handleRouteTurnEffect> extends [unknown, ...infer R] ? R : never) {
    return chatTurns.handleRouteTurnEffect(this, ...args);
  }
  resolveEditableExplorePlanId(projectId: string, preferredPlanId?: string | null) {
    return chatTurns.resolveEditableExplorePlanId(this, projectId, preferredPlanId);
  }
  buildCreativeReportCardPayload(...args: Parameters<typeof chatTurns.buildCreativeReportCardPayload> extends [unknown, ...infer R] ? R : never) {
    return chatTurns.buildCreativeReportCardPayload(this, ...args);
  }
  upsertCreativeReportAnchorMessage(...args: Parameters<typeof chatTurns.upsertCreativeReportAnchorMessage> extends [unknown, ...infer R] ? R : never) {
    return chatTurns.upsertCreativeReportAnchorMessage(this, ...args);
  }
  syncCreativeReportAnchor(projectId: string, plan: ExplorePlan): void {
    return chatTurns.syncCreativeReportAnchor(this, projectId, plan);
  }
  handleExploreTurnEffect(...args: Parameters<typeof chatTurns.handleExploreTurnEffect> extends [unknown, ...infer R] ? R : never) {
    return chatTurns.handleExploreTurnEffect(this, ...args);
  }

  // ---- Worker runner ----
  requestWorkerStatus(ticketId: string) {
    return workerRunner.requestWorkerStatus(this, ticketId);
  }
  getWorkerLiveActivity(ticketId: string): WorkerLiveActivity | null {
    return workerRunner.getWorkerLiveActivity(this, ticketId);
  }
  getWorkerSendCapability(ticket: SchedulingTicket | null): workerRunner.WorkerSendCapability {
    return workerRunner.getWorkerSendCapability(this, ticket);
  }
  getWorkerSessionSummaries(ticketId: string): WorkerSessionSummary[] {
    return consolidateWorkerSessionSummaries(
      workerRunner.getWorkerSessionSummaries(this, ticketId),
    );
  }
  ensureInputsRecordedInStream(projectId: string, ticketId: string, assignmentId: string, inputs: SchedulingInput[]) {
    return workerRunner.ensureInputsRecordedInStream(this, projectId, ticketId, assignmentId, inputs);
  }
  resolveQuotesFromTrigger(...args: Parameters<typeof workerRunner.resolveQuotesFromTrigger> extends [unknown, ...infer R] ? R : never) {
    return workerRunner.resolveQuotesFromTrigger(this, ...args);
  }
  sendWorkerDirectMessage(
    projectId: string,
    ticketId: string,
    message: string,
    interrupt = false,
    quotes: ChatQuote[] = [],
    attachmentIds: string[] = [],
  ): Promise<{ ticket: SchedulingTicket; entry: WorkerStreamEntry }> {
    return workerRunner.sendWorkerDirectMessage(this, projectId, ticketId, message, interrupt, quotes, attachmentIds);
  }
  steerTicket(projectId: string, ticketId: string, message: string, interrupt = false): Promise<SchedulingTicket> {
    return workerRunner.steerTicket(this, projectId, ticketId, message, interrupt);
  }
  handleLaunchAssignmentEffect(...args: Parameters<typeof workerRunner.handleLaunchAssignmentEffect> extends [unknown, ...infer R] ? R : never) {
    return workerRunner.handleLaunchAssignmentEffect(this, ...args);
  }
  handleDeliverInputEffect(ticketId: string): Promise<void> {
    return workerRunner.handleDeliverInputEffect(this, ticketId);
  }
  recordTerminalFailureArtifacts(...args: Parameters<typeof workerRunner.recordTerminalFailureArtifacts> extends [unknown, ...infer R] ? R : never) {
    return workerRunner.recordTerminalFailureArtifacts(this, ...args);
  }
  isTicketImmuneToFailure(ticket: SchedulingTicket | null, assignmentId?: string | null): boolean {
    return workerRunner.isTicketImmuneToFailure(this, ticket, assignmentId);
  }
  handleWorkerFailure(...args: Parameters<typeof workerRunner.handleWorkerFailure> extends [unknown, ...infer R] ? R : never) {
    return workerRunner.handleWorkerFailure(this, ...args);
  }
  clearWaitingHumanTimer(ticketId: string): void {
    return workerRunner.clearWaitingHumanTimer(this, ticketId);
  }
  scheduleWaitingHumanHibernation(ticketId: string): void {
    return workerRunner.scheduleWaitingHumanHibernation(this, ticketId);
  }
  hibernateWaitingWorker(ticketId: string): Promise<boolean> {
    return workerRunner.hibernateWaitingWorker(this, ticketId);
  }
  releaseSerialSharedLease(projectId: string, ticketId: string): void {
    return workerRunner.releaseSerialSharedLease(this, projectId, ticketId);
  }

  // ---- Projections & capsules ----
  resolveProjectRoot(projectId: string): string | null {
    return projections.resolveProjectRoot(this, projectId);
  }
  ensureThreadRow(projectId: string): void {
    return projections.ensureThreadRow(this, projectId);
  }
  ensureProgressCapsule(...args: Parameters<typeof projections.ensureProgressCapsule> extends [unknown, ...infer R] ? R : never) {
    return projections.ensureProgressCapsule(this, ...args);
  }
  refreshCapsuleMessage(capsuleId: string, projectId: string): void {
    return projections.refreshCapsuleMessage(this, capsuleId, projectId);
  }
  insertDispatchMessage(...args: Parameters<typeof projections.insertDispatchMessage> extends [unknown, ...infer R] ? R : never) {
    return projections.insertDispatchMessage(this, ...args);
  }
  syncTicketProjection(
    ticketId: string,
    opts?: { botTurnId?: string | null; triggerMessageId?: string | null },
  ): void {
    return projections.syncTicketProjection(this, ticketId, opts);
  }
  syncProjectThreadState(projectId: string): void {
    return projections.syncProjectThreadState(this, projectId);
  }
  recordTicketCompletionAndMaybeSynthesizeOutcome(...args: Parameters<typeof projections.recordTicketCompletionAndMaybeSynthesizeOutcome> extends [unknown, ...infer R] ? R : never) {
    return projections.recordTicketCompletionAndMaybeSynthesizeOutcome(this, ...args);
  }
  projectTicketState(ticketId: string): void {
    return projections.projectTicketState(this, ticketId);
  }
  buildProjectNameMap(): Map<string, string> {
    return projections.buildProjectNameMap(this);
  }
  syncGlobalThreadState(): void {
    return projections.syncGlobalThreadState(this);
  }
  wakeDependentTickets(upstreamTicketId: string, projectId: string): void {
    return projections.wakeDependentTickets(this, upstreamTicketId, projectId);
  }
  handleDependencyEvaluationActions(actions: DependencyEvalAction[]): void {
    return projections.handleDependencyEvaluationActions(this, actions);
  }
  ensureDependencyBlockedDecisionCard(...args: Parameters<typeof projections.ensureDependencyBlockedDecisionCard> extends [unknown, ...infer R] ? R : never) {
    return projections.ensureDependencyBlockedDecisionCard(this, ...args);
  }
  getTicketCapsuleId(ticketId: string): string | null {
    return projections.getTicketCapsuleId(this, ticketId);
  }
  getWorkerLiveLogs(ticketId: string): WorkerLiveLogEntry[] {
    return projections.getWorkerLiveLogs(this, ticketId);
  }
  appendWorkerLiveLog(ticketId: string, entry: WorkerLiveLogEntry): void {
    return projections.appendWorkerLiveLog(this, ticketId, entry);
  }

  // ---- Harness & explore plans ----
  queryExpandedTicketsForPlans(...args: Parameters<typeof harnessFacade.queryExpandedTicketsForPlans> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.queryExpandedTicketsForPlans(this, ...args);
  }
  hydrateLiveRevising(projectId: string, plan: ExplorePlan): ExplorePlan {
    return harnessFacade.hydrateLiveRevising(this, projectId, plan);
  }
  getHarnessState(projectId: string) {
    return harnessFacade.getHarnessState(this, projectId);
  }
  getExplorePlanDetail(projectId: string, planId: string) {
    return harnessFacade.getExplorePlanDetail(this, projectId, planId);
  }
  reviseExplorePlan(...args: Parameters<typeof harnessFacade.reviseExplorePlan> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.reviseExplorePlan(this, ...args);
  }
  saveExplorePlan(...args: Parameters<typeof harnessFacade.saveExplorePlan> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.saveExplorePlan(this, ...args);
  }
  expandExplorePlan(...args: Parameters<typeof harnessFacade.expandExplorePlan> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.expandExplorePlan(this, ...args);
  }
  skipExplorePlanToDispatch(...args: Parameters<typeof harnessFacade.skipExplorePlanToDispatch> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.skipExplorePlanToDispatch(this, ...args);
  }
  createDirectTicketForWorkItem(...args: Parameters<typeof harnessFacade.createDirectTicketForWorkItem> extends [unknown, ...infer R] ? R : never) {
    return harnessFacade.createDirectTicketForWorkItem(this, ...args);
  }
}
