import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type Database from "better-sqlite3";
import {
  McpToolInputSchemas,
  McpToolNameSchema,
  TaskTokenPayloadSchema,
  type Artifact,
  type Blocker,
  type Gate,
  type McpToolName,
  type McpToolOutputMap,
  type Task,
  type TaskRun,
  type TaskTokenPayload,
} from "@gamestudio/protocol";
import type { TaskTokenRevocationSet } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { ArtifactService } from "./artifact-service.js";
import { BlockerService } from "./blocker-service.js";
import {
  ConversationService,
  type McpSideEffect,
} from "./conversation-service.js";
import { DagService } from "./dag-service.js";
import { GateService } from "./gate-service.js";
import {
  ServiceError,
  assertFound,
  parseWithSchema,
} from "./json-helpers.js";
import {
  LockService,
  buildLockKey,
  type ReleasedGrant,
} from "./lock-service.js";
import { MemberService } from "./member-service.js";
import { ProjectService } from "./project-service.js";
import { SchedulerService } from "./scheduler-service.js";
import {
  TERMINAL_RUN_STATUSES,
  TaskService,
  collectChildArtifactIdsForEpic,
} from "./task-service.js";

export type { McpSideEffect } from "./conversation-service.js";

export interface McpDispatchResult<K extends McpToolName = McpToolName> {
  output: McpToolOutputMap[K];
  effects: McpSideEffect[];
}

export interface McpDispatcherOptions {
  taskService?: TaskService;
  dagService?: DagService;
  schedulerService?: SchedulerService;
  lockService?: LockService;
  blockerService?: BlockerService;
  gateService?: GateService;
  artifactService?: ArtifactService;
  conversationService?: ConversationService;
  memberService?: MemberService;
  projectService?: ProjectService;
  revocationSet?: TaskTokenRevocationSet;
  onEpicNeedsFinalGate?: (info: {
    projectId: string;
    epicTask: Task;
    childIds: string[];
    gate?: Gate;
  }) => void;
  config?: Pick<
    ServerConfig,
    | "dataDir"
    | "tokenSecret"
    | "taskTokenTtlSec"
    | "leaseSec"
    | "disconnectGraceSec"
    | "questionMaxTurns"
    | "questionTimeoutSec"
  >;
  now?: () => number;
}

/** 13 工具 studio-mcp 统一鉴权、项目作用域隔离与领域服务分发器 */
export class McpDispatcher {
  private readonly taskService: TaskService;
  private readonly dagService: DagService;
  private readonly schedulerService: SchedulerService;
  private readonly lockService: LockService;
  private readonly blockerService: BlockerService;
  private readonly gateService: GateService;
  private readonly artifactService: ArtifactService;
  private readonly conversationService: ConversationService;
  private readonly memberService: MemberService;
  private readonly projectService: ProjectService;
  private readonly revocationSet?: TaskTokenRevocationSet;
  private readonly now: () => number;

  constructor(
    private readonly db: Database.Database,
    options: McpDispatcherOptions = {},
  ) {
    this.revocationSet = options.revocationSet;
    this.now = options.now ?? (() => Date.now());
    this.dagService = options.dagService ?? new DagService(db);
    this.memberService = options.memberService ?? new MemberService(db);
    this.projectService = options.projectService ?? new ProjectService(db);
    this.taskService =
      options.taskService ??
      new TaskService(db, {
        dagService: this.dagService,
        memberService: this.memberService,
        revocationSet: options.revocationSet,
        onEpicNeedsFinalGate: options.onEpicNeedsFinalGate,
      });
    this.lockService =
      options.lockService ??
      new LockService(db, {
        config: options.config,
      });
    this.schedulerService =
      options.schedulerService ??
      new SchedulerService(db, {
        taskService: this.taskService,
        dagService: this.dagService,
        projectService: this.projectService,
        memberService: this.memberService,
        revocationSet: options.revocationSet,
        config: options.config,
      });
    this.blockerService =
      options.blockerService ??
      new BlockerService(db, {
        taskService: this.taskService,
      });
    this.gateService =
      options.gateService ??
      new GateService(db, {
        taskService: this.taskService,
        dagService: this.dagService,
        lockService: this.lockService,
        revocationSet: options.revocationSet,
        onEpicNeedsFinalGate: options.onEpicNeedsFinalGate,
      });
    this.artifactService =
      options.artifactService ??
      new ArtifactService(db, {
        config: options.config,
        artifactsDir: options.config
          ? undefined
          : path.join(os.tmpdir(), "gamestudio-artifacts"),
      });
    this.conversationService =
      options.conversationService ??
      new ConversationService(db, {
        taskService: this.taskService,
        memberService: this.memberService,
        projectService: this.projectService,
        blockerService: this.blockerService,
        revocationSet: options.revocationSet,
        config: options.config,
        now: this.now,
      });
  }

  /**
   * 统一入口执行：
   * 1. 工具名与 TaskToken 有效性 / 吊销校验
   * 2. 伪造 projectId / taskId / runId 越权拦截
   * 3. Zod Schema 输入校验
   * 4. Run 归属与状态校验
   * 5. 分发至对应领域服务并收集 WsHub 副作用事件清单
   */
  async dispatch<K extends McpToolName>(
    token: TaskTokenPayload,
    toolName: K,
    rawArgs: unknown,
  ): Promise<McpDispatchResult<K>>;
  async dispatch(
    token: TaskTokenPayload,
    toolName: McpToolName,
    rawArgs: unknown,
  ): Promise<McpDispatchResult>;
  async dispatch(
    token: TaskTokenPayload,
    toolName: McpToolName,
    rawArgs: unknown,
  ): Promise<McpDispatchResult> {
    const validToolName = parseWithSchema(
      McpToolNameSchema,
      toolName,
      "UNKNOWN_MCP_TOOL",
    );
    const validToken = parseWithSchema(
      TaskTokenPayloadSchema,
      token,
      "INVALID_TOKEN",
    );

    if (this.revocationSet?.isRevoked(validToken.runId)) {
      throw new ServiceError(
        "Task token has been revoked",
        403,
        "TOKEN_REVOKED",
      );
    }

    const nowSec = Math.floor(this.now() / 1000);
    if (validToken.exp <= nowSec) {
      throw new ServiceError(
        "Task token has expired",
        401,
        "TOKEN_EXPIRED",
      );
    }

    const normalizedRaw = rawArgs === undefined ? {} : rawArgs;
    this.assertNoForgedScopeFields(normalizedRaw, validToken);

    const run = this.taskService.requireRunById(validToken.runId);
    if (run.projectId !== validToken.projectId) {
      throw new ServiceError(
        `Run '${run.id}' does not belong to token project '${validToken.projectId}'`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }
    if (run.taskId !== validToken.taskId) {
      throw new ServiceError(
        `Run '${run.id}' does not belong to token task '${validToken.taskId}'`,
        403,
        "RUN_TASK_MISMATCH",
      );
    }
    if (run.memberId !== validToken.memberId) {
      throw new ServiceError(
        `Run '${run.id}' does not belong to token member '${validToken.memberId}'`,
        403,
        "RUN_MEMBER_MISMATCH",
      );
    }
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      throw new ServiceError(
        `Run '${run.id}' is already in terminal status '${run.status}'`,
        409,
        "RUN_ALREADY_TERMINAL",
      );
    }

    const task = this.taskService.requireTaskById(run.taskId);
    if (task.projectId !== validToken.projectId) {
      throw new ServiceError(
        `Task '${task.id}' does not belong to token project '${validToken.projectId}'`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }
    if (
      run.runKind === "execution" &&
      this.taskService.isExecutionRunSuperseded(task, run)
    ) {
      throw new ServiceError(
        `Run '${run.id}' has been superseded by a newer execution run on task '${task.id}'`,
        409,
        "RUN_SUPERSEDED",
      );
    }

    switch (validToolName) {
      case "studio_get_task_context":
        return this.handleGetTaskContext(run, task, normalizedRaw);
      case "studio_update_progress":
        return this.handleUpdateProgress(run, normalizedRaw);
      case "studio_create_subtask":
        return this.handleCreateSubtask(run, normalizedRaw);
      case "studio_list_subtasks":
        return this.handleListSubtasks(run, normalizedRaw);
      case "studio_complete_task":
        return this.handleCompleteTask(run, normalizedRaw);
      case "studio_fail_task":
        return this.handleFailTask(run, normalizedRaw);
      case "studio_ask_member":
        return this.handleAskMember(run, normalizedRaw);
      case "studio_reply_message":
        return this.handleReplyMessage(run, normalizedRaw);
      case "studio_report_blocker":
        return this.handleReportBlocker(run, normalizedRaw);
      case "studio_request_gate":
        return this.handleRequestGate(run, normalizedRaw);
      case "studio_acquire_lock":
        return this.handleAcquireLock(run, normalizedRaw);
      case "studio_release_lock":
        return this.handleReleaseLock(run, normalizedRaw);
      case "studio_upload_artifact":
        return this.handleUploadArtifact(run, normalizedRaw);
    }
  }

  private handleGetTaskContext(
    run: TaskRun,
    task: Task,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_get_task_context"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_get_task_context,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const project = assertFound(
      this.projectService.getProjectById(run.projectId) ?? undefined,
      `Project '${run.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );

    const parentTask =
      args.includeParent && task.parentTaskId
        ? this.taskService.getTaskById(task.parentTaskId)
        : null;

    const upstreamArtifacts = args.includeArtifacts
      ? this.collectContextArtifacts(task, args.includeParent)
      : [];

    const openFeedback = this.collectOpenFeedback(task.id);

    return {
      output: {
        task: { ...task },
        project: { ...project },
        parentTask: parentTask ? { ...parentTask } : null,
        upstreamArtifacts,
        openFeedback,
      },
      effects: [],
    };
  }

  private handleUpdateProgress(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_update_progress"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_update_progress,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const updatedTask = this.taskService.updateProgress(
      run.id,
      args.progressPct,
      args.summary,
      args.phase,
    );
    const ts = Math.trunc(this.now());

    return {
      output: {
        ok: true,
        taskId: updatedTask.id,
        progressPct: updatedTask.progressPct,
      },
      effects: [
        this.makeTaskUpdatedEffect(updatedTask, ts),
      ],
    };
  }

  private handleCreateSubtask(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_create_subtask"> {
    this.assertExecutionRun(run, "studio_create_subtask");
    const args = parseWithSchema(
      McpToolInputSchemas.studio_create_subtask,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    if (args.parentTaskId) {
      const parent = this.taskService.requireTaskById(args.parentTaskId);
      if (parent.projectId !== run.projectId) {
        throw new ServiceError(
          `Parent task '${args.parentTaskId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
    }

    for (const depId of args.dependsOnTaskIds) {
      const depTask = this.taskService.requireTaskById(depId);
      if (depTask.projectId !== run.projectId) {
        throw new ServiceError(
          `Dependency task '${depId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
    }

    if (args.assigneeMemberId) {
      this.assertMemberScopedToProject(run.projectId, args.assigneeMemberId);
    }

    const created = this.taskService.createSubtask(run, {
      title: args.title,
      description: args.description,
      acceptanceCriteria: args.acceptanceCriteria,
      taskType: args.taskType,
      priority: args.priority,
      roleSlug: args.roleSlug,
      assigneeMemberId: args.assigneeMemberId,
      parentTaskId: args.parentTaskId,
      dependsOnTaskIds: args.dependsOnTaskIds,
      workspaceMode: args.workspaceMode,
      requiredLocks: args.requiredLocks,
      requireFinalGate: args.requireFinalGate,
    });

    const ts = Math.trunc(this.now());
    const effects: McpSideEffect[] = [this.makeTaskUpdatedEffect(created, ts)];
    if (created.status === "ready" && created.assigneeMemberId) {
      effects.push({
        type: "scheduler.dispatch",
        projectId: created.projectId,
        reason: "subtask_created",
      });
    }

    return {
      output: {
        taskId: created.id,
        status: created.status,
        assigneeMemberId: created.assigneeMemberId,
      },
      effects,
    };
  }

  private handleListSubtasks(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_list_subtasks"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_list_subtasks,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const parentTaskId = args.parentTaskId ?? run.taskId;
    const parentTask = this.taskService.requireTaskById(parentTaskId);
    if (parentTask.projectId !== run.projectId) {
      throw new ServiceError(
        `Parent task '${parentTaskId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    const subtasks = this.taskService.listSubtasks(parentTaskId, args.status);
    return {
      output: {
        tasks: subtasks.map((t) => ({ ...t })),
      },
      effects: [],
    };
  }

  private handleCompleteTask(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_complete_task"> {
    if (run.status === "paused_gate") {
      throw new ServiceError(
        `Run '${run.id}' is paused waiting for approval gate`,
        409,
        "PENDING_GATE_EXISTS",
      );
    }

    const args = parseWithSchema(
      McpToolInputSchemas.studio_complete_task,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const ts = Math.trunc(this.now());
    const result = this.taskService.completeTask(run.id, {
      summaryMd: args.summaryMd,
      artifactIds: args.artifactIds,
      handoffToChildren: args.handoffToChildren,
    });

    const releasedGrants = this.lockService.releaseLocksForRun(run.id, ts);
    const effects: McpSideEffect[] = [
      this.makeTaskUpdatedEffect(result.task, ts),
      this.makeRunUpdatedEffect(result.run, ts),
      ...this.buildEffectsForReleasedGrants(releasedGrants, ts),
    ];

    for (const unblockedId of result.unblockedTaskIds) {
      const unblocked = this.taskService.getTaskById(unblockedId);
      if (unblocked) {
        effects.push(this.makeTaskUpdatedEffect(unblocked, ts));
      }
    }

    const finalGateEpicIdSet = new Set(
      result.finalGateSignals.map((signal) => signal.epicTask.id),
    );
    if (!result.finalGateNotifiedByHook) {
      for (const signal of result.finalGateSignals) {
        const finalGate = this.ensureEpicFinalGate(
          signal.epicTask.id,
          signal.childIds.length,
        );
        const epicTask = this.taskService.requireTaskById(signal.epicTask.id);
        effects.push(
          this.makeGateUpdatedEffect(finalGate, ts),
          this.makeTaskUpdatedEffect(epicTask, ts),
        );
      }
    }

    for (const rolledUpId of result.rolledUpEpicIds) {
      if (finalGateEpicIdSet.has(rolledUpId)) {
        continue;
      }
      const parentEpic = this.taskService.getTaskById(rolledUpId);
      if (parentEpic) {
        effects.push(this.makeTaskUpdatedEffect(parentEpic, ts));
      }
    }

    if (result.unblockedTaskIds.length > 0) {
      effects.push({
        type: "scheduler.dispatch",
        projectId: run.projectId,
        reason: "task_completed",
      });
    }

    return {
      output: {
        ok: true,
        taskId: result.task.id,
        taskStatus: result.task.status,
        runStatus: result.run.status,
      },
      effects,
    };
  }

  private handleFailTask(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_fail_task"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_fail_task,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const ts = Math.trunc(this.now());
    const result = this.taskService.failTask(
      run.id,
      args.reasonCode,
      args.detailMd,
    );
    const releasedGrants = this.lockService.releaseLocksForRun(run.id, ts);

    return {
      output: {
        ok: true,
        taskId: result.task.id,
        blockerId: result.blocker.id,
        taskStatus: result.task.status,
      },
      effects: [
        this.makeTaskUpdatedEffect(result.task, ts),
        this.makeRunUpdatedEffect(result.run, ts),
        this.makeBlockerUpdatedEffect(result.blocker, ts),
        ...this.buildEffectsForReleasedGrants(releasedGrants, ts),
      ],
    };
  }

  private handleAskMember(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_ask_member"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_ask_member,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const res = this.conversationService.askMember(run, args);
    return {
      output: {
        status: res.status,
        ...(res.messageId !== undefined ? { messageId: res.messageId } : {}),
        ...(res.blockerId !== undefined ? { blockerId: res.blockerId } : {}),
        turnCount: res.turnCount,
      },
      effects: res.sideEffects,
    };
  }

  private handleReplyMessage(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_reply_message"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_reply_message,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const res = this.conversationService.replyMessage(run, args);
    const effects = [...res.sideEffects];
    if (res.consultationCompletedRunId) {
      const ts = Math.trunc(this.now());
      const grants = this.lockService.releaseLocksForRun(
        res.consultationCompletedRunId,
        ts,
      );
      effects.push(...this.buildEffectsForReleasedGrants(grants, ts));
    }

    return {
      output: {
        ok: true,
        replyMessageId: res.replyMessage.id,
        wokeRunId: res.wokeRunId,
      },
      effects,
    };
  }

  private handleReportBlocker(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_report_blocker"> {
    const args = parseWithSchema(
      McpToolInputSchemas.studio_report_blocker,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    if (args.ownerMemberId) {
      this.assertMemberScopedToProject(run.projectId, args.ownerMemberId);
    }

    const ts = Math.trunc(this.now());
    const blocker = this.blockerService.reportBlocker({
      projectId: run.projectId,
      taskId: run.taskId,
      runId: run.id,
      reportedByMemberId: run.memberId,
      ownerMemberId: args.ownerMemberId,
      category: args.category,
      title: args.title,
      detailMd: args.detailMd,
      suggestedOptions: args.suggestedOptions,
      pauseActiveRun: true,
    });

    const updatedTask = this.taskService.requireTaskById(run.taskId);
    const updatedRun = this.taskService.requireRunById(run.id);

    return {
      output: {
        ok: true,
        blockerId: blocker.id,
        taskStatus: updatedTask.status,
      },
      effects: [
        this.makeBlockerUpdatedEffect(blocker, ts),
        this.makeTaskUpdatedEffect(updatedTask, ts),
        this.makeRunUpdatedEffect(updatedRun, ts),
      ],
    };
  }

  private handleRequestGate(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_request_gate"> {
    this.assertExecutionRun(run, "studio_request_gate");
    const args = parseWithSchema(
      McpToolInputSchemas.studio_request_gate,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    if (args.reviewerMemberId) {
      this.assertMemberScopedToProject(run.projectId, args.reviewerMemberId);
    }

    const ts = Math.trunc(this.now());
    const gate = this.gateService.requestGate({
      projectId: run.projectId,
      taskId: run.taskId,
      runId: run.id,
      gateType: args.gateType,
      onApprove: args.onApprove,
      title: args.title,
      summaryMd: args.summaryMd,
      artifactIds: args.artifactIds,
      reviewerMemberId: args.reviewerMemberId,
      interactiveSchema: args.interactiveSchema,
    });

    const updatedTask = this.taskService.requireTaskById(run.taskId);
    const updatedRun = this.taskService.requireRunById(run.id);

    return {
      output: {
        ok: true,
        gateId: gate.id,
        taskStatus: updatedTask.status,
      },
      effects: [
        this.makeGateUpdatedEffect(gate, ts),
        this.makeTaskUpdatedEffect(updatedTask, ts),
        this.makeRunUpdatedEffect(updatedRun, ts),
      ],
    };
  }

  private handleAcquireLock(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_acquire_lock"> {
    if (run.runKind === "consultation") {
      throw new ServiceError(
        "Consultation runs are read-only and cannot acquire resource locks",
        403,
        "CONSULTATION_READ_ONLY",
      );
    }

    const args = parseWithSchema(
      McpToolInputSchemas.studio_acquire_lock,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const ts = Math.trunc(this.now());
    const { result, updatedRun } = this.db.transaction(() => {
      const lockResult = this.lockService.acquireLock({
        runnerId: run.runnerId,
        projectId: run.projectId,
        taskId: run.taskId,
        runId: run.id,
        scope: args.scope,
        resourceName: args.resourceName,
        reason: args.reason,
        nowMs: ts,
      });

      if (lockResult.status === "queued") {
        this.db
          .prepare(
            `UPDATE task_runs
             SET status = 'waiting_lock', pid = NULL, last_activity_at = ?
             WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .run(ts, run.id);

        return {
          result: lockResult,
          updatedRun: this.taskService.requireRunById(run.id),
        };
      }

      return { result: lockResult, updatedRun: null };
    })();

    const effects: McpSideEffect[] = [];

    if (result.status === "queued" && updatedRun) {
      effects.push(
        this.makeRunUpdatedEffect(updatedRun, ts),
        {
          type: "web.broadcast",
          projectId: run.projectId,
          event: {
            type: "lock.updated",
            runnerId: run.runnerId,
            lockKey: result.lockKey,
            action: "queued",
            queueLength: result.position,
            ts,
          },
        },
      );
    } else {
      effects.push({
        type: "web.broadcast",
        projectId: run.projectId,
        event: {
          type: "lock.updated",
          runnerId: run.runnerId,
          lockKey: result.lockKey,
          action: "acquired",
          holderRunId: run.id,
          ts,
        },
      });
    }

    return {
      output: result,
      effects,
    };
  }

  private handleReleaseLock(
    run: TaskRun,
    rawArgs: unknown,
  ): McpDispatchResult<"studio_release_lock"> {
    if (run.runKind === "consultation") {
      throw new ServiceError(
        "Consultation runs are read-only and cannot release resource locks",
        403,
        "CONSULTATION_READ_ONLY",
      );
    }

    const args = parseWithSchema(
      McpToolInputSchemas.studio_release_lock,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const ts = Math.trunc(this.now());
    const lockKey = buildLockKey(
      run.runnerId,
      args.scope,
      args.resourceName,
      run.projectId,
    );
    const grants = this.lockService.releaseLock(
      lockKey,
      run.id,
      args.leaseToken,
      ts,
    );

    const effects: McpSideEffect[] =
      grants.length > 0
        ? this.buildEffectsForReleasedGrants(grants, ts)
        : [
            {
              type: "web.broadcast",
              projectId: run.projectId,
              event: {
                type: "lock.updated",
                runnerId: run.runnerId,
                lockKey,
                action: "released",
                holderRunId: null,
                queueLength: 0,
                ts,
              },
            },
          ];

    return {
      output: {
        ok: true,
        lockKey,
        grantedNextRunIds: grants.map((g) => g.runId),
      },
      effects,
    };
  }

  private async handleUploadArtifact(
    run: TaskRun,
    rawArgs: unknown,
  ): Promise<McpDispatchResult<"studio_upload_artifact">> {
    const preUploadedArtifactId = this.extractExplicitArtifactId(rawArgs);
    const args = parseWithSchema(
      McpToolInputSchemas.studio_upload_artifact,
      rawArgs,
      "INVALID_MCP_ARGS",
    );

    const resolvedArtifactId =
      preUploadedArtifactId ??
      (typeof args.metadata?.artifactId === "string" &&
      args.metadata.artifactId.trim()
        ? args.metadata.artifactId.trim()
        : null);

    if (resolvedArtifactId) {
      const existing = this.artifactService.requireArtifactById(resolvedArtifactId);
      if (existing.projectId !== run.projectId) {
        throw new ServiceError(
          `Artifact '${resolvedArtifactId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
      if (args.pin && !existing.pinned) {
        this.db
          .prepare("UPDATE artifacts SET pinned = 1 WHERE id = ?")
          .run(existing.id);
      }
      return {
        output: {
          ok: true,
          artifactId: existing.id,
          kind: existing.kind,
          thumbnailReady: existing.thumbnailReady,
        },
        effects: [],
      };
    }

    if (args.localPath) {
      throw new ServiceError(
        "Local file artifacts must be streamed by Runner via POST /api/runner/artifacts/upload multipart endpoint",
        400,
        "ARTIFACT_MULTIPART_REQUIRED",
      );
    }

    if (args.kind === "build_link") {
      if (!args.url) {
        throw new ServiceError(
          "Artifact of kind 'build_link' requires a valid 'url'",
          400,
          "INVALID_ARTIFACT_INPUT",
        );
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(args.url);
      } catch {
        throw new ServiceError(
          "Artifact 'url' must be a valid http:// or https:// URL",
          400,
          "INVALID_ARTIFACT_INPUT",
        );
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new ServiceError(
          `Unsupported URL protocol '${parsedUrl.protocol}' for build_link; only http: and https: are allowed`,
          400,
          "INVALID_ARTIFACT_INPUT",
        );
      }

      const payload = {
        ...(args.metadata ?? {}),
        url: args.url,
      };
      const record = await this.artifactService.saveUploadedStream(
        {
          projectId: run.projectId,
          taskId: run.taskId,
          runId: run.id,
          uploadedByMemberId: run.memberId,
          kind: "build_link",
          name: args.name,
          fileName: "build-link.json",
          mimeType: "application/json; charset=utf-8",
          entryFile: args.entryFile ?? null,
          pinned: args.pin,
          metadata: payload,
        },
        Readable.from(JSON.stringify(payload)),
      );

      return {
        output: {
          ok: true,
          artifactId: record.id,
          kind: record.kind,
          thumbnailReady: record.thumbnailReady,
        },
        effects: [],
      };
    }

    if (
      (args.kind === "json" || args.kind === "markdown") &&
      args.metadata !== undefined
    ) {
      const isMd = args.kind === "markdown";
      const content =
        isMd && typeof args.metadata.contentMd === "string"
          ? args.metadata.contentMd
          : JSON.stringify(args.metadata);
      const record = await this.artifactService.saveUploadedStream(
        {
          projectId: run.projectId,
          taskId: run.taskId,
          runId: run.id,
          uploadedByMemberId: run.memberId,
          kind: args.kind,
          name: args.name,
          fileName: isMd ? "artifact.md" : "metadata.json",
          mimeType: isMd
            ? "text/markdown; charset=utf-8"
            : "application/json; charset=utf-8",
          entryFile: args.entryFile ?? null,
          pinned: args.pin,
          metadata: args.metadata,
        },
        Readable.from(content),
      );

      return {
        output: {
          ok: true,
          artifactId: record.id,
          kind: record.kind,
          thumbnailReady: record.thumbnailReady,
        },
        effects: [],
      };
    }

    throw new ServiceError(
      "Binary file artifacts must be uploaded via Runner multipart endpoint POST /api/runner/artifacts/upload",
      400,
      "ARTIFACT_MULTIPART_REQUIRED",
    );
  }

  private assertNoForgedScopeFields(
    rawArgs: unknown,
    token: TaskTokenPayload,
  ): void {
    if (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs)) {
      return;
    }
    const obj = rawArgs as Record<string, unknown>;
    if (obj.projectId !== undefined && obj.projectId !== token.projectId) {
      throw new ServiceError(
        "projectId in tool arguments does not match task token projectId",
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }
    if (obj.taskId !== undefined && obj.taskId !== token.taskId) {
      throw new ServiceError(
        "taskId in tool arguments does not match task token taskId",
        403,
        "TASK_ID_MISMATCH",
      );
    }
    if (obj.runId !== undefined && obj.runId !== token.runId) {
      throw new ServiceError(
        "runId in tool arguments does not match task token runId",
        403,
        "RUN_ID_MISMATCH",
      );
    }
  }

  private extractExplicitArtifactId(rawArgs: unknown): string | null {
    if (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs)) {
      return null;
    }
    const obj = rawArgs as Record<string, unknown>;
    if (!("artifactId" in obj) || obj.artifactId === undefined) {
      return null;
    }
    if (typeof obj.artifactId !== "string" || !obj.artifactId.trim()) {
      throw new ServiceError(
        "artifactId must be a non-empty string",
        400,
        "INVALID_MCP_ARGS",
      );
    }
    return obj.artifactId.trim();
  }

  private assertExecutionRun(run: TaskRun, toolName: McpToolName): void {
    if (run.runKind !== "execution") {
      throw new ServiceError(
        `Run '${run.id}' has runKind '${run.runKind}' and cannot invoke '${toolName}'`,
        409,
        "INVALID_RUN_KIND",
      );
    }
  }

  private assertMemberScopedToProject(projectId: string, memberId: string): void {
    const member = this.memberService.getMemberById(memberId);
    if (!member) {
      throw new ServiceError(
        `Member '${memberId}' not found`,
        404,
        "MEMBER_NOT_FOUND",
      );
    }
    if (member.kind === "human") {
      return;
    }
    const assigned = this.db
      .prepare(
        "SELECT enabled FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
      )
      .get(projectId, memberId) as { enabled: number } | undefined;

    if (!assigned) {
      const otherProject = this.db
        .prepare("SELECT 1 FROM project_members WHERE member_id = ? LIMIT 1")
        .get(memberId);
      if (otherProject) {
        throw new ServiceError(
          `Member '${memberId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
      throw new ServiceError(
        `Member '${memberId}' is not assigned to project '${projectId}'`,
        404,
        "PROJECT_MEMBER_NOT_FOUND",
      );
    }
    if (assigned.enabled !== 1 || !member.isActive) {
      throw new ServiceError(
        `Member '${memberId}' is disabled or inactive`,
        400,
        "MEMBER_INACTIVE",
      );
    }
  }

  private ensureEpicFinalGate(epicTaskId: string, childCount: number): Gate {
    const existingPending = this.gateService.listGatesForTask(
      epicTaskId,
      "pending",
    );
    if (existingPending.length > 0) {
      return existingPending[0];
    }

    const epicTask = this.taskService.requireTaskById(epicTaskId);
    const childArtifactIds = collectChildArtifactIdsForEpic(
      this.db,
      epicTask.projectId,
      epicTask.id,
    );
    return this.gateService.requestGate({
      projectId: epicTask.projectId,
      taskId: epicTask.id,
      runId: null,
      gateType: "release_approval",
      onApprove: "complete_task",
      title: `Final gate: ${epicTask.title}`,
      summaryMd: `All ${childCount} child tasks are done. Ready for final Epic approval.`,
      reviewerMemberId: epicTask.reviewerMemberId ?? epicTask.creatorMemberId,
      artifactIds: childArtifactIds,
    });
  }

  private buildEffectsForReleasedGrants(
    grants: ReleasedGrant[],
    ts: number,
  ): McpSideEffect[] {
    const effects: McpSideEffect[] = [];

    for (const grant of grants) {
      const waitingQueueRow = this.db
        .prepare(
          "SELECT 1 FROM lock_wait_queue WHERE run_id = ? AND status = 'waiting' LIMIT 1",
        )
        .get(grant.runId);

      if (!waitingQueueRow) {
        const dispatchedPlan = this.schedulerService.dispatchWaitingRun(grant.runId);

        if (dispatchedPlan) {
          effects.push(
            {
              type: "run.start",
              runnerId: dispatchedPlan.runnerId,
              plan: dispatchedPlan,
              message: dispatchedPlan.startMessage,
            },
            this.makeTaskUpdatedEffect(dispatchedPlan.task, ts),
            this.makeRunUpdatedEffect(dispatchedPlan.run, ts),
          );
        } else {
          const waitingRun = this.taskService.getRunById(grant.runId);
          const waitingTask = waitingRun
            ? this.taskService.getTaskById(waitingRun.taskId)
            : null;
          if (
            waitingRun &&
            waitingRun.status === "waiting_lock" &&
            waitingTask &&
            waitingTask.status === "in_progress"
          ) {
            this.db
              .prepare(
                `UPDATE task_runs
                 SET status = 'running', last_activity_at = ?
                 WHERE id = ? AND status = 'waiting_lock'`,
              )
              .run(ts, waitingRun.id);

            const resumedRun = this.taskService.requireRunById(waitingRun.id);
            effects.push(
              {
                type: "lock.granted",
                runnerId: grant.runnerId,
                grant,
                message: {
                  type: "lock.granted",
                  lockKey: grant.lockKey,
                  runId: grant.runId,
                  taskId: grant.taskId,
                  leaseToken: grant.leaseToken,
                  leaseExpiresAt: grant.leaseExpiresAt,
                  ticketId: grant.ticketId,
                },
              },
              this.makeRunUpdatedEffect(resumedRun, ts),
            );
          }
        }
      }

      effects.push({
        type: "web.broadcast",
        projectId: grant.projectId,
        event: {
          type: "lock.updated",
          runnerId: grant.runnerId,
          lockKey: grant.lockKey,
          action: "acquired",
          holderRunId: grant.runId,
          ts,
        },
      });
    }

    return effects;
  }

  private collectContextArtifacts(
    task: Task,
    includeParent: boolean,
  ): Array<Record<string, unknown>> {
    const depRows = this.db
      .prepare(
        "SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ? ORDER BY rowid ASC",
      )
      .all(task.id) as Array<{ depends_on_task_id: string }>;

    const sourceTaskIds: string[] = depRows.map((r) => r.depends_on_task_id);
    if (includeParent && task.parentTaskId) {
      sourceTaskIds.push(task.parentTaskId);
    }

    const seen = new Set<string>();
    const results: Array<Record<string, unknown>> = [];

    for (const srcTaskId of sourceTaskIds) {
      const items: Artifact[] = this.artifactService.listArtifactsForTask(srcTaskId);
      for (const item of items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          results.push({ ...item });
        }
      }
    }

    return results;
  }

  private collectOpenFeedback(taskId: string): Array<Record<string, unknown>> {
    const feedback: Array<Record<string, unknown>> = [];

    const openBlockers = this.blockerService
      .listBlockersForTask(taskId)
      .filter((b) => b.status === "open");
    for (const blocker of openBlockers) {
      feedback.push({
        source: "blocker",
        id: blocker.id,
        category: blocker.category,
        title: blocker.title,
        detailMd: blocker.detailMd,
        suggestedOptions: blocker.suggestedOptions,
        createdAt: blocker.createdAt,
      });
    }

    const gates = this.gateService.listGatesForTask(taskId);
    for (const gate of gates) {
      if (
        gate.status === "changes_requested" ||
        gate.status === "rejected" ||
        (gate.status === "approved" &&
          (gate.responseComment !== null || gate.responsePayload !== null))
      ) {
        feedback.push({
          source: "gate",
          id: gate.id,
          gateType: gate.gateType,
          status: gate.status,
          title: gate.title,
          responseComment: gate.responseComment,
          responsePayload: gate.responsePayload,
          decidedAt: gate.decidedAt,
        });
      }
    }

    const threadRow = this.db
      .prepare(
        "SELECT id FROM conversations WHERE task_id = ? AND kind = 'structured_thread' LIMIT 1",
      )
      .get(taskId) as { id: string } | undefined;
    if (threadRow) {
      const unansweredQuestions = this.db
        .prepare(
          `SELECT m.id, m.msg_type, m.body_md, m.turn_pair_id, m.created_at
           FROM messages m
           WHERE m.conversation_id = ?
             AND m.msg_type = 'question'
             AND NOT EXISTS (
               SELECT 1 FROM messages r
               WHERE r.reply_to_message_id = m.id
                 AND r.msg_type IN ('reply', 'escalation')
             )
           ORDER BY m.created_at ASC, m.rowid ASC`,
        )
        .all(threadRow.id) as Array<{
        id: string;
        msg_type: string;
        body_md: string;
        turn_pair_id: string | null;
        created_at: number;
      }>;

      for (const msg of unansweredQuestions) {
        feedback.push({
          source: "message",
          id: msg.id,
          msgType: msg.msg_type,
          bodyMd: msg.body_md,
          turnPairId: msg.turn_pair_id,
          createdAt: msg.created_at,
        });
      }
    }

    return feedback;
  }

  private makeTaskUpdatedEffect(task: Task, ts: number): McpSideEffect {
    return {
      type: "web.broadcast",
      projectId: task.projectId,
      event: {
        type: "task.updated",
        projectId: task.projectId,
        taskId: task.id,
        status: task.status,
        progressPct: task.progressPct,
        statusSummary: task.statusSummary,
        ts,
      },
    };
  }

  private makeRunUpdatedEffect(run: TaskRun, ts: number): McpSideEffect {
    return {
      type: "web.broadcast",
      projectId: run.projectId,
      event: {
        type: "run.updated",
        projectId: run.projectId,
        taskId: run.taskId,
        runId: run.id,
        status: run.status,
        externalSessionId: run.externalSessionId,
        ts,
      },
    };
  }

  private makeBlockerUpdatedEffect(blocker: Blocker, ts: number): McpSideEffect {
    return {
      type: "web.broadcast",
      projectId: blocker.projectId,
      event: {
        type: "blocker.updated",
        projectId: blocker.projectId,
        taskId: blocker.taskId,
        blockerId: blocker.id,
        status: blocker.status,
        category: blocker.category,
        ts,
      },
    };
  }

  private makeGateUpdatedEffect(gate: Gate, ts: number): McpSideEffect {
    return {
      type: "web.broadcast",
      projectId: gate.projectId,
      event: {
        type: "gate.updated",
        projectId: gate.projectId,
        taskId: gate.taskId,
        gateId: gate.id,
        status: gate.status,
        ts,
      },
    };
  }
}
