import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  ConversationKindSchema,
  McpToolInputSchemas,
  MessageTypeSchema,
  SenderKindSchema,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  canTransitionTask,
  type Blocker,
  type Conversation,
  type ConversationKind,
  type Member,
  type Message,
  type MessageType,
  type OutputLanguage,
  type ProjectWorkspaceMode,
  type RoleProfile,
  type Runner,
  type SenderKind,
  type ServerToRunnerMessage,
  type ServerToWebEvent,
  type Task,
  type TaskRun,
  type WorkspaceMode,
} from "@gamestudio/protocol";
import { signTaskToken, type TaskTokenRevocationSet } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { BlockerService } from "./blocker-service.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";
import type { ReleasedGrant } from "./lock-service.js";
import { MemberService, type EffectiveMemberConfig } from "./member-service.js";
import { readStudioOutputLanguage } from "./output-language-helper.js";
import { ProjectService } from "./project-service.js";
import { RunnerService } from "./runner-service.js";
import type { DispatchedRunPlan } from "./scheduler-service.js";
import { SkillService } from "./skill-service.js";
import {
  TERMINAL_RUN_STATUSES,
  TaskService,
  mapTaskRunRow,
  type TaskRunRow,
} from "./task-service.js";

const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;

export type RunStartMessage = Extract<ServerToRunnerMessage, { type: "run.start" }>;
export type RunMessagePayload = Extract<ServerToRunnerMessage, { type: "run.message" }>;
export type LockGrantedMessage = Extract<ServerToRunnerMessage, { type: "lock.granted" }>;

/** 由 ConversationService 与 McpDispatcher 产出、交由 WsHub 投递或广播的副作用清单 */
export type McpSideEffect =
  | {
      type: "run.start";
      runnerId: string;
      plan: DispatchedRunPlan;
      message: RunStartMessage;
    }
  | {
      type: "run.message";
      runnerId: string;
      message: RunMessagePayload;
    }
  | {
      type: "lock.granted";
      runnerId: string;
      grant: ReleasedGrant;
      message: LockGrantedMessage;
    }
  | {
      type: "human.notification";
      projectId: string;
      taskId: string;
      messageId: string;
      targetMemberId: string;
      subject: string;
      bodyMd: string;
      blocking: boolean;
      turnPairId: string;
      ts: number;
    }
  | {
      type: "message.created";
      projectId: string;
      taskId: string;
      conversationId: string;
      message: Message;
    }
  | {
      type: "web.broadcast";
      projectId: string | null;
      event: ServerToWebEvent;
    }
  | {
      type: "scheduler.dispatch";
      projectId: string;
      reason: "subtask_created" | "task_completed";
    };

const AppendMessageInputSchema = z.object({
  conversationId: z.string().min(1),
  senderMemberId: z.string().min(1).nullable().optional(),
  senderKind: SenderKindSchema,
  msgType: MessageTypeSchema,
  bodyMd: z.string(),
  payload: z.record(z.unknown()).default({}),
  sourceExternalId: z.string().min(1).nullable().optional(),
  turnPairId: z.string().min(1).nullable().optional(),
  replyToMessageId: z.string().min(1).nullable().optional(),
  createdAt: z.number().int().optional(),
});

export interface AppendMessageInput {
  conversationId: string;
  senderMemberId?: string | null;
  senderKind: SenderKind;
  msgType: MessageType;
  bodyMd: string;
  payload?: Record<string, unknown>;
  sourceExternalId?: string | null;
  turnPairId?: string | null;
  replyToMessageId?: string | null;
  createdAt?: number;
}

export interface PaginatedMessagesResult {
  items: Message[];
  nextCursor: string | null;
}

export type AskMemberInput = z.infer<typeof McpToolInputSchemas.studio_ask_member>;
export type ReplyMessageInput = Omit<
  z.infer<typeof McpToolInputSchemas.studio_reply_message>,
  "runId"
> & {
  runId?: string;
};

export type AskMemberRoutedTier =
  | "human"
  | "target_task_active"
  | "target_task_resume"
  | "role_same_epic_active"
  | "role_project_active"
  | "epic_history_resume"
  | "consultation"
  | "escalated_max_turns"
  | "escalated_no_runner";

export interface AskMemberResult {
  status: "dispatched" | "escalated";
  messageId?: string;
  blockerId?: string;
  turnCount: number;
  turnPairId: string;
  routedTier: AskMemberRoutedTier;
  consultationRunPlan?: DispatchedRunPlan;
  blocker?: Blocker;
  sideEffects: McpSideEffect[];
}

export interface ReplyMessageResult {
  replyMessage: Message;
  wokeRunId: string | null;
  consultationCompletedRunId: string | null;
  sideEffects: McpSideEffect[];
}

export interface EscalatedBlocker {
  questionMessageId: string;
  escalationMessageId: string;
  taskId: string;
  projectId: string;
  runId: string | null;
  blocker: Blocker;
  sideEffects: McpSideEffect[];
}

export interface MemberReplyActor {
  memberId: string;
  projectId?: string;
}

export interface ConversationServiceOptions {
  taskService?: TaskService;
  memberService?: MemberService;
  projectService?: ProjectService;
  runnerService?: RunnerService;
  skillService?: SkillService;
  blockerService?: BlockerService;
  revocationSet?: TaskTokenRevocationSet;
  config?: Pick<
    ServerConfig,
    "tokenSecret" | "taskTokenTtlSec" | "questionMaxTurns" | "questionTimeoutSec"
  >;
  questionMaxTurns?: number;
  questionTimeoutSec?: number;
  now?: () => number;
}

interface ConversationRow {
  id: string;
  project_id: string;
  task_id: string;
  kind: string;
  created_at: number;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_member_id: string | null;
  sender_kind: string;
  msg_type: string;
  body_md: string;
  payload_json: string;
  source_external_id: string | null;
  turn_pair_id: string | null;
  reply_to_message_id: string | null;
  created_at: number;
}

interface MessageRowWithRowId extends MessageRow {
  _rowid: number;
}

const MessageDirectionSchema = z.enum(["asc", "desc"]);

interface RunWithTaskMetaRow extends TaskRunRow {
  task_parent_task_id: string | null;
  task_title: string;
  task_active_run_id: string | null;
}

interface RunnerCandidateRow {
  id: string;
  installed_agents_json: string;
  capabilities_json: string;
  max_concurrent_runs: number;
  adapter_type: string;
  local_path: string;
  is_primary: number;
  active_runs: number;
}

interface TimedOutQuestionRow {
  id: string;
  conversation_id: string;
  sender_member_id: string | null;
  body_md: string;
  payload_json: string;
  turn_pair_id: string | null;
  created_at: number;
  project_id: string;
  task_id: string;
  task_status: string;
  task_assignee_member_id: string | null;
  task_creator_member_id: string;
}

function mapConversationRow(row: ConversationRow): Conversation {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    kind: ConversationKindSchema.parse(row.kind),
    createdAt: row.created_at,
  };
}

function mapMessageRow(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderMemberId: row.sender_member_id,
    senderKind: SenderKindSchema.parse(row.sender_kind),
    msgType: MessageTypeSchema.parse(row.msg_type),
    bodyMd: row.body_md,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    sourceExternalId: row.source_external_id,
    turnPairId: row.turn_pair_id,
    replyToMessageId: row.reply_to_message_id,
    createdAt: row.created_at,
  };
}

function resolveSenderKindForMember(member: Member): SenderKind {
  return member.kind === "human" ? "human" : "agent";
}

function resolveConsultWorkspaceMode(
  roleMode: WorkspaceMode,
  projectMode: ProjectWorkspaceMode,
): ProjectWorkspaceMode {
  return roleMode !== "inherit" ? roleMode : projectMode;
}

function buildConsultationBriefMd(params: {
  callerTask: Task;
  subject: string;
  questionMd: string;
  questionMessageId: string;
  turnPairId: string;
  resumedFromRunId?: string;
  outputLanguage?: OutputLanguage;
}): string {
  const lines = [
    `[STUDIO_CONSULTATION] Read-only consultation request for Task '${params.callerTask.title}' (${params.callerTask.id})`,
    "",
    `- Question Message ID: ${params.questionMessageId}`,
    `- Turn Pair ID: ${params.turnPairId}`,
    `- Subject: ${params.subject}`,
  ];
  if (params.resumedFromRunId) {
    lines.push(`- Resumed Context Run ID: ${params.resumedFromRunId}`);
  }
  lines.push(
    "",
    "## Instructions",
    "",
    "1. Investigate read-only (do NOT acquire write locks or modify repository files).",
    `2. Answer by calling \`studio_reply_message\` with \`messageId: "${params.questionMessageId}"\`.`,
    ...(params.outputLanguage
      ? ["", buildOutputLanguageDirective(params.outputLanguage, "peer_consult")]
      : []),
    "",
    "## Question",
    "",
    params.questionMd,
  );
  return lines.join("\n");
}

function formatQuestionDeliveryMd(params: {
  callerTask: Task;
  callerMemberId: string;
  subject: string;
  questionMd: string;
  questionMessageId: string;
  turnPairId: string;
  blocking: boolean;
  outputLanguage?: OutputLanguage;
}): string {
  return [
    `[STUDIO_QUESTION] From ${params.callerMemberId} on task '${params.callerTask.title}' (${params.callerTask.id})`,
    `- Message ID: ${params.questionMessageId}`,
    `- Turn Pair ID: ${params.turnPairId}`,
    `- Blocking: ${params.blocking ? "yes" : "no"}`,
    `- Subject: ${params.subject}`,
    "",
    params.questionMd,
    "",
    `Reply via \`studio_reply_message\` with \`messageId: "${params.questionMessageId}"\`.`,
    ...(params.outputLanguage
      ? ["", buildOutputLanguageReminder(params.outputLanguage)]
      : []),
  ].join("\n");
}

function formatReplyWakeMd(params: {
  questionId: string;
  replyMessage: Message;
  artifactIds: string[];
  outputLanguage?: OutputLanguage;
}): string {
  const lines = [
    `[STUDIO_REPLY] Reply received for question ${params.questionId}`,
    `- Reply Message ID: ${params.replyMessage.id}`,
  ];
  if (params.replyMessage.turnPairId) {
    lines.push(`- Turn Pair ID: ${params.replyMessage.turnPairId}`);
  }
  if (params.artifactIds.length > 0) {
    lines.push(`- Attached Artifacts: ${params.artifactIds.join(", ")}`);
  }
  lines.push("", params.replyMessage.bodyMd);
  if (params.outputLanguage) {
    lines.push("", buildOutputLanguageReminder(params.outputLanguage));
  }
  return lines.join("\n");
}

/** 统一会话、分页、防死循环守卫（3 轮上限 / 15 分钟超时）与确定性 4 级成员提问路由服务 */
export class ConversationService {
  private readonly taskService: TaskService;
  private readonly memberService: MemberService;
  private readonly projectService: ProjectService;
  private readonly runnerService: RunnerService;
  private readonly skillService: SkillService;
  private readonly blockerService: BlockerService;
  private readonly revocationSet?: TaskTokenRevocationSet;
  private readonly tokenSecret: string;
  private readonly taskTokenTtlSec: number;
  private readonly questionMaxTurns: number;
  private readonly questionTimeoutSec: number;
  private readonly now: () => number;

  constructor(
    private readonly db: Database.Database,
    options: ConversationServiceOptions = {},
  ) {
    this.memberService = options.memberService ?? new MemberService(db);
    this.revocationSet = options.revocationSet;
    this.taskService =
      options.taskService ??
      new TaskService(db, {
        memberService: this.memberService,
        revocationSet: options.revocationSet,
      });
    this.projectService = options.projectService ?? new ProjectService(db);
    this.runnerService = options.runnerService ?? new RunnerService(db);
    this.skillService = options.skillService ?? new SkillService(db);
    this.blockerService =
      options.blockerService ??
      new BlockerService(db, { taskService: this.taskService });
    this.tokenSecret =
      options.config?.tokenSecret ?? crypto.randomBytes(32).toString("hex");
    this.taskTokenTtlSec = options.config?.taskTokenTtlSec ?? 12 * 3600;
    this.questionMaxTurns =
      options.questionMaxTurns ?? options.config?.questionMaxTurns ?? 3;
    this.questionTimeoutSec =
      options.questionTimeoutSec ?? options.config?.questionTimeoutSec ?? 900;
    this.now = options.now ?? (() => Date.now());
  }

  /** 按 (taskId, kind) 幂等获取或创建统一会话流 */
  getOrCreateConversation(
    projectId: string,
    taskId: string,
    kind: ConversationKind,
  ): Conversation {
    const validKind = parseWithSchema(
      ConversationKindSchema,
      kind,
      "INVALID_CONVERSATION_KIND",
    );
    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    const task = this.taskService.requireTaskById(taskId);
    if (task.projectId !== projectId) {
      throw new ServiceError(
        `Task '${taskId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    const nowMs = Math.trunc(this.now());
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO conversations (id, project_id, task_id, kind, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(task_id, kind) DO NOTHING`,
      )
      .run(id, projectId, taskId, validKind, nowMs);

    const row = this.db
      .prepare(
        "SELECT * FROM conversations WHERE task_id = ? AND kind = ? LIMIT 1",
      )
      .get(taskId, validKind) as ConversationRow | undefined;

    return mapConversationRow(
      assertFound(row, "Conversation missing after create", "INTERNAL_ERROR"),
    );
  }

  /** 向会话追加结构化消息（支持 sourceExternalId 幂等去重） */
  appendMessage(input: AppendMessageInput): Message {
    const data = parseWithSchema(
      AppendMessageInputSchema,
      input,
      "INVALID_MESSAGE_INPUT",
    );

    return this.db.transaction(() => {
      this.requireConversationById(data.conversationId);

      if (data.senderMemberId) {
        ensureRowExists(
          this.db,
          "members",
          data.senderMemberId,
          `Member '${data.senderMemberId}' not found`,
          "MEMBER_NOT_FOUND",
        );
      }

      if (data.replyToMessageId) {
        const parentMsg = this.requireMessageById(data.replyToMessageId);
        if (parentMsg.conversationId !== data.conversationId) {
          throw new ServiceError(
            `Reply target message '${data.replyToMessageId}' belongs to a different conversation`,
            400,
            "CONVERSATION_MISMATCH",
          );
        }
      }

      if (data.sourceExternalId) {
        const existing = this.db
          .prepare(
            "SELECT * FROM messages WHERE conversation_id = ? AND source_external_id = ? LIMIT 1",
          )
          .get(data.conversationId, data.sourceExternalId) as
          | MessageRow
          | undefined;
        if (existing) {
          return mapMessageRow(existing);
        }
      }

      const id = crypto.randomUUID();
      const createdAt = data.createdAt ?? Math.trunc(this.now());

      this.db
        .prepare(
          `INSERT INTO messages (
             id, conversation_id, sender_member_id, sender_kind, msg_type,
             body_md, payload_json, source_external_id, turn_pair_id,
             reply_to_message_id, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          data.conversationId,
          data.senderMemberId ?? null,
          data.senderKind,
          data.msgType,
          data.bodyMd,
          stringifyJson(data.payload),
          data.sourceExternalId ?? null,
          data.turnPairId ?? null,
          data.replyToMessageId ?? null,
          createdAt,
        );

      return this.requireMessageById(id);
    })();
  }

  /** 按时间顺序与稳定游标分页拉取会话消息（支持 direction='desc' 倒序取最新页并保持返回项升序） */
  listMessagesPaginated(
    conversationId: string,
    cursor?: string,
    limit = DEFAULT_PAGE_LIMIT,
    direction: "asc" | "desc" = "asc",
  ): PaginatedMessagesResult {
    this.requireConversationById(conversationId);

    const validDirection = parseWithSchema(
      MessageDirectionSchema,
      direction,
      "INVALID_DIRECTION",
    );

    if (!Number.isInteger(limit) || limit <= 0 || limit > MAX_PAGE_LIMIT) {
      throw new ServiceError(
        `limit must be an integer between 1 and ${MAX_PAGE_LIMIT}`,
        400,
        "INVALID_LIMIT",
      );
    }

    let anchor: { rowid: number; created_at: number } | undefined;
    if (cursor !== undefined) {
      const cursorMatch = /^(-?\d+):(\d+)$/.exec(cursor);
      if (cursorMatch) {
        const parsedCreatedAt = Number(cursorMatch[1]);
        const parsedRowId = Number(cursorMatch[2]);
        if (
          Number.isSafeInteger(parsedCreatedAt) &&
          Number.isSafeInteger(parsedRowId) &&
          parsedRowId > 0
        ) {
          anchor = this.db
            .prepare(
              "SELECT rowid, created_at FROM messages WHERE conversation_id = ? AND created_at = ? AND rowid = ? LIMIT 1",
            )
            .get(conversationId, parsedCreatedAt, parsedRowId) as
            | { rowid: number; created_at: number }
            | undefined;
        }
      } else {
        anchor = this.db
          .prepare(
            "SELECT rowid, created_at FROM messages WHERE id = ? AND conversation_id = ? LIMIT 1",
          )
          .get(cursor, conversationId) as
          | { rowid: number; created_at: number }
          | undefined;
      }

      if (!anchor) {
        throw new ServiceError(
          `Invalid pagination cursor '${cursor}'`,
          400,
          "INVALID_CURSOR",
        );
      }
    }

    if (validDirection === "desc") {
      const rows = (
        anchor
          ? this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM messages
                 WHERE conversation_id = ?
                   AND (created_at < ? OR (created_at = ? AND rowid < ?))
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?`,
              )
              .all(
                conversationId,
                anchor.created_at,
                anchor.created_at,
                anchor.rowid,
                limit + 1,
              )
          : this.db
              .prepare(
                `SELECT rowid AS _rowid, * FROM messages
                 WHERE conversation_id = ?
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?`,
              )
              .all(conversationId, limit + 1)
      ) as MessageRowWithRowId[];

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      pageRows.reverse();
      const items = pageRows.map(mapMessageRow);
      const nextCursor =
        hasMore && pageRows.length > 0
          ? `${pageRows[0].created_at}:${pageRows[0]._rowid}`
          : null;

      return { items, nextCursor };
    }

    const rows = (
      anchor
        ? this.db
            .prepare(
              `SELECT * FROM messages
               WHERE conversation_id = ?
                 AND (created_at > ? OR (created_at = ? AND rowid > ?))
               ORDER BY created_at ASC, rowid ASC
               LIMIT ?`,
            )
            .all(
              conversationId,
              anchor.created_at,
              anchor.created_at,
              anchor.rowid,
              limit + 1,
            )
        : this.db
            .prepare(
              `SELECT * FROM messages
               WHERE conversation_id = ?
               ORDER BY created_at ASC, rowid ASC
               LIMIT ?`,
            )
            .all(conversationId, limit + 1)
    ) as MessageRow[];

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = pageRows.map(mapMessageRow);
    const nextCursor =
      hasMore && items.length > 0 ? items[items.length - 1].id : null;

    return { items, nextCursor };
  }

  /**
   * 确定性 4 级成员提问路由与 3 轮防死循环守卫：
   * 1) 真人成员 -> structured_thread + human.notification
   * 2) 显式 targetTaskId -> 该任务活跃 Run 或 <24h external_session_id
   * 3) roleSlug / 共享 targetMemberId -> 同父 Epic 活跃 Run 优先，否则同项目最近活跃 Run
   * 4) 兜底 -> 同 Epic <24h external_session_id / 只读 consultation Run / 无在线 Runner 自动升格 human_decision 卡点
   */
  askMember(
    callerRun: TaskRun | string,
    rawInput: Omit<AskMemberInput, "runId"> & { runId?: string },
  ): AskMemberResult {
    const run = this.requireNonTerminalRun(callerRun);
    const callerTask = this.taskService.requireTaskById(run.taskId);
    if (
      run.runKind === "execution" &&
      this.taskService.isExecutionRunSuperseded(callerTask, run)
    ) {
      throw new ServiceError(
        `Run '${run.id}' has been superseded by a newer execution run on task '${callerTask.id}'`,
        409,
        "RUN_SUPERSEDED",
      );
    }

    const input = parseWithSchema(
      McpToolInputSchemas.studio_ask_member,
      rawInput,
      "INVALID_ASK_MEMBER_INPUT",
    );

    const targetTask = input.targetTaskId
      ? this.requireSameProjectTask(input.targetTaskId, run.projectId)
      : null;

    const targetMember = input.targetMemberId
      ? this.requireAccessibleMember(run.projectId, input.targetMemberId)
      : null;

    const roleProfile = input.roleSlug
      ? this.requireRoleProfileBySlug(input.roleSlug)
      : null;

    const turnPairId = this.resolveTurnPairId(run.memberId, input);
    const priorQuestionCount = this.countQuestionsInTurnPair(run.taskId, turnPairId);
    const turnCount = priorQuestionCount + 1;
    const nowMs = Math.trunc(this.now());
    const callerMember = this.requireMemberById(run.memberId);
    const thread = this.getOrCreateConversation(
      run.projectId,
      run.taskId,
      "structured_thread",
    );

    // 防死循环守卫：超过 questionMaxTurns（默认 3 轮）立即拦截并生成 spec_conflict 卡点
    if (turnCount > this.questionMaxTurns) {
      return this.escalateAskToBlocker({
        callerRun: run,
        callerTask,
        callerMember,
        thread,
        turnPairId,
        turnCount,
        routedTier: "escalated_max_turns",
        category: "spec_conflict",
        title: `Question loop limit (${this.questionMaxTurns}) exceeded: ${input.subject}`,
        detailMd: `Stopped automatic Q&A on turn ${turnCount} for pair '${turnPairId}'.\n\nLatest question:\n${input.questionMd}`,
        escalationReason: "MAX_TURNS_EXCEEDED",
        nowMs,
      });
    }

    const callerEpicId =
      callerTask.parentTaskId ??
      (callerTask.taskType === "epic" ? callerTask.id : null);

    // Tier 1: 目标解析为真人成员（kind === 'human'）
    const humanTarget = this.resolveHumanTarget(
      run.projectId,
      targetMember,
      targetTask,
      roleProfile,
    );
    if (humanTarget) {
      return this.dispatchQuestionToHuman({
        callerRun: run,
        callerTask,
        callerMember,
        humanMember: humanTarget,
        thread,
        input,
        turnPairId,
        turnCount,
        nowMs,
      });
    }

    // Tier 2: 显式指定 targetTaskId
    if (targetTask) {
      const activeTargetRun = this.findActiveExecutionRunForTask(
        targetTask.id,
        run.id,
        targetMember?.id,
      );
      if (activeTargetRun) {
        return this.dispatchQuestionToActiveRun({
          callerRun: run,
          callerTask,
          callerMember,
          targetRun: activeTargetRun,
          thread,
          input,
          turnPairId,
          turnCount,
          routedTier: "target_task_active",
          nowMs,
        });
      }

      const recentTaskRun = this.findRecentResumableRunForTask(
        targetTask.id,
        run.id,
        targetMember?.id,
        nowMs,
      );
      if (recentTaskRun) {
        const resumed = this.tryDispatchConsultationRun({
          callerRun: run,
          callerTask,
          callerMember,
          targetMemberId: recentTaskRun.memberId,
          thread,
          input,
          turnPairId,
          turnCount,
          routedTier: "target_task_resume",
          resumeSource: recentTaskRun,
          nowMs,
        });
        if (resumed) {
          return resumed;
        }
      }
    } else {
      // Tier 3: 按 roleSlug 或共享 targetMemberId 路由（同父 Epic 活跃优先，其次项目内最近活跃）
      const activeMatch = this.findActiveExecutionRunByMemberOrRole(
        run.projectId,
        callerEpicId,
        run.id,
        targetMember?.id,
        roleProfile?.slug,
      );
      if (activeMatch) {
        return this.dispatchQuestionToActiveRun({
          callerRun: run,
          callerTask,
          callerMember,
          targetRun: activeMatch.run,
          thread,
          input,
          turnPairId,
          turnCount,
          routedTier: activeMatch.sameEpic
            ? "role_same_epic_active"
            : "role_project_active",
          nowMs,
        });
      }

      // Tier 4a: 同父 Epic 下 24 小时内带有有效 external_session_id 的历史会话唤醒
      if (callerEpicId !== null) {
        const epicHistoryRun = this.findRecentResumableRunInEpic(
          run.projectId,
          callerEpicId,
          run.id,
          targetMember?.id,
          roleProfile?.slug,
          nowMs,
        );
        if (epicHistoryRun) {
          const resumed = this.tryDispatchConsultationRun({
            callerRun: run,
            callerTask,
            callerMember,
            targetMemberId: epicHistoryRun.memberId,
            thread,
            input,
            turnPairId,
            turnCount,
            routedTier: "epic_history_resume",
            resumeSource: epicHistoryRun,
            nowMs,
          });
          if (resumed) {
            return resumed;
          }
        }
      }
    }

    // Tier 4b: 拉起临时只读 consultation Run（绑定到提问 task_id，不占写锁）
    const consultMemberId = this.resolveConsultationMemberId(
      run.projectId,
      targetMember,
      targetTask,
      roleProfile,
    );
    if (consultMemberId) {
      const dispatched = this.tryDispatchConsultationRun({
        callerRun: run,
        callerTask,
        callerMember,
        targetMemberId: consultMemberId,
        thread,
        input,
        turnPairId,
        turnCount,
        routedTier: "consultation",
        nowMs,
      });
      if (dispatched) {
        return dispatched;
      }
    }

    // Tier 4c: 无在线可用 Runner 或无可用成员承接 -> 自动升格为 human_decision 卡点
    return this.escalateAskToBlocker({
      callerRun: run,
      callerTask,
      callerMember,
      thread,
      turnPairId,
      turnCount,
      routedTier: "escalated_no_runner",
      category: "human_decision",
      title: `No online runner available to consult on: ${input.subject}`,
      detailMd: `Could not route question to any active session, <24h resumable session, or online consultation runner.\n\nQuestion:\n${input.questionMd}`,
      escalationReason: "NO_ELIGIBLE_RUNNER",
      nowMs,
    });
  }

  /** 回复结构化提问，唤醒等待回复的提问方，并在 consultation Run 回复完后自动完结回收 */
  replyMessage(
    caller: TaskRun | string | MemberReplyActor,
    rawInput: ReplyMessageInput,
  ): ReplyMessageResult {
    const input = parseWithSchema(
      McpToolInputSchemas.studio_reply_message,
      rawInput,
      "INVALID_REPLY_INPUT",
    );

    const isRunActor =
      typeof caller === "string" || ("runKind" in caller && "taskId" in caller);
    const run = isRunActor
      ? this.requireNonTerminalRun(caller as TaskRun | string)
      : null;
    const actorMember = this.requireMemberById(
      run ? run.memberId : (caller as MemberReplyActor).memberId,
    );
    if (!actorMember.isActive) {
      throw new ServiceError(
        `Member '${actorMember.id}' is inactive`,
        400,
        "MEMBER_INACTIVE",
      );
    }
    const actorProjectId = run
      ? run.projectId
      : (caller as MemberReplyActor).projectId;

    const questionMsg = this.requireMessageById(input.messageId);
    if (questionMsg.msgType !== "question") {
      throw new ServiceError(
        `Message '${input.messageId}' is not a question (msgType '${questionMsg.msgType}')`,
        400,
        "INVALID_REPLY_TARGET",
      );
    }

    const conversation = this.requireConversationById(questionMsg.conversationId);

    if (actorProjectId !== undefined && conversation.projectId !== actorProjectId) {
      throw new ServiceError(
        `Message '${input.messageId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    if (run) {
      if (!this.isRunAuthorizedToReply(run, questionMsg)) {
        throw new ServiceError(
          `Run '${run.id}' is not an authorized recipient for question '${questionMsg.id}'`,
          403,
          "FORBIDDEN_REPLY_TARGET",
        );
      }
    } else if (
      actorMember.kind !== "human" &&
      questionMsg.payload.targetMemberId !== actorMember.id
    ) {
      throw new ServiceError(
        `Member '${actorMember.id}' is not an authorized recipient for question '${questionMsg.id}'`,
        403,
        "FORBIDDEN_REPLY_TARGET",
      );
    }

    if (input.artifactIds.length > 0) {
      this.verifyArtifactsBelongToProject(
        input.artifactIds,
        conversation.projectId,
      );
    }

    const nowMs = Math.trunc(this.now());
    const askerRunId =
      typeof questionMsg.payload.callerRunId === "string"
        ? questionMsg.payload.callerRunId
        : null;

    const txResult = this.db.transaction(() => {
      const createdReply = this.appendMessage({
        conversationId: conversation.id,
        senderMemberId: actorMember.id,
        senderKind: resolveSenderKindForMember(actorMember),
        msgType: "reply",
        bodyMd: input.replyMd,
        payload: {
          artifactIds: input.artifactIds,
          ...(run ? { replierRunId: run.id } : {}),
        },
        turnPairId: questionMsg.turnPairId,
        replyToMessageId: questionMsg.id,
        createdAt: nowMs,
      });

      let wokeRun: TaskRun | null = null;
      let deferredWakeRun: TaskRun | null = null;
      let queuedLiveRun: TaskRun | null = null;

      if (askerRunId) {
        const askerRun = this.taskService.getRunById(askerRunId);
        const askerTask = askerRun
          ? this.taskService.getTaskById(askerRun.taskId)
          : null;

        if (
          askerRun &&
          askerTask &&
          askerRun.projectId === conversation.projectId &&
          !TERMINAL_RUN_STATUSES.has(askerRun.status) &&
          askerTask.status !== "done" &&
          askerTask.status !== "cancelled"
        ) {
          if (
            askerRun.status === "waiting_reply" ||
            (askerRun.status === "waiting_input" &&
              askerTask.status === "in_progress")
          ) {
            const runnerRow = this.db
              .prepare("SELECT status FROM runners WHERE id = ? LIMIT 1")
              .get(askerRun.runnerId) as { status: string } | undefined;

            if (runnerRow?.status === "online") {
              const updateResult = this.db
                .prepare(
                  `UPDATE task_runs
                   SET status = 'running', last_activity_at = ?
                   WHERE id = ? AND status IN ('waiting_reply', 'waiting_input')`,
                )
                .run(nowMs, askerRun.id);

              if (updateResult.changes > 0) {
                wokeRun = this.taskService.requireRunById(askerRun.id);
              }
            } else {
              // Runner 离线时保留 waiting_reply / waiting_input，待重连投递回复后再激活为 running
              this.db
                .prepare(
                  "UPDATE task_runs SET last_activity_at = ? WHERE id = ?",
                )
                .run(nowMs, askerRun.id);
              deferredWakeRun = this.taskService.requireRunById(askerRun.id);
            }
          } else if (
            askerRun.status === "starting" ||
            askerRun.status === "running"
          ) {
            queuedLiveRun = askerRun;
          }
        }
      }

      let completedConsultRun: TaskRun | null = null;
      if (run && run.runKind === "consultation") {
        const consultUpdate = this.db
          .prepare(
            `UPDATE task_runs
             SET status = 'succeeded', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = ?
             WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .run(nowMs, nowMs, `Replied to message ${questionMsg.id}`, run.id);

        if (consultUpdate.changes > 0) {
          completedConsultRun = this.taskService.requireRunById(run.id);
        }
      }

      return {
        replyMessage: createdReply,
        wokeRun,
        deferredWakeRun,
        queuedLiveRun,
        completedConsultRun,
      };
    })();

    const {
      replyMessage,
      wokeRun,
      deferredWakeRun,
      queuedLiveRun,
      completedConsultRun,
    } = txResult;
    const sideEffects: McpSideEffect[] = [
      {
        type: "message.created",
        projectId: conversation.projectId,
        taskId: conversation.taskId,
        conversationId: conversation.id,
        message: replyMessage,
      },
    ];

    let wokeRunId: string | null = null;
    if (wokeRun || deferredWakeRun || queuedLiveRun) {
      const wakeMd = formatReplyWakeMd({
        questionId: questionMsg.id,
        replyMessage,
        artifactIds: input.artifactIds,
        outputLanguage: readStudioOutputLanguage(this.db),
      });

      const targetWakeRun = wokeRun ?? deferredWakeRun;
      if (targetWakeRun) {
        wokeRunId = targetWakeRun.id;
        const wakeToken = this.signFreshTaskTokenForRun(targetWakeRun, nowMs);

        if (wokeRun) {
          sideEffects.push({
            type: "web.broadcast",
            projectId: wokeRun.projectId,
            event: {
              type: "run.updated",
              projectId: wokeRun.projectId,
              taskId: wokeRun.taskId,
              runId: wokeRun.id,
              status: "running",
              externalSessionId: wokeRun.externalSessionId,
              ts: nowMs,
            },
          });
        }

        sideEffects.push({
          type: "run.message",
          runnerId: targetWakeRun.runnerId,
          message: {
            type: "run.message",
            runId: targetWakeRun.id,
            mode: "queue",
            messageMd: wakeMd,
            messageId: replyMessage.id,
            externalSessionId: targetWakeRun.externalSessionId,
            taskToken: wakeToken,
            payload: {
              kind: "question_reply",
              questionMessageId: questionMsg.id,
              replyMessageId: replyMessage.id,
              turnPairId: questionMsg.turnPairId,
              artifactIds: input.artifactIds,
            },
          },
        });
      } else if (queuedLiveRun) {
        sideEffects.push({
          type: "run.message",
          runnerId: queuedLiveRun.runnerId,
          message: {
            type: "run.message",
            runId: queuedLiveRun.id,
            mode: "queue",
            messageMd: wakeMd,
            messageId: replyMessage.id,
            externalSessionId: queuedLiveRun.externalSessionId,
            payload: {
              kind: "question_reply",
              questionMessageId: questionMsg.id,
              replyMessageId: replyMessage.id,
              turnPairId: questionMsg.turnPairId,
              artifactIds: input.artifactIds,
            },
          },
        });
      }
    }

    let consultationCompletedRunId: string | null = null;
    if (completedConsultRun) {
      this.revocationSet?.revoke(completedConsultRun.id);
      consultationCompletedRunId = completedConsultRun.id;

      sideEffects.push({
        type: "web.broadcast",
        projectId: completedConsultRun.projectId,
        event: {
          type: "run.updated",
          projectId: completedConsultRun.projectId,
          taskId: completedConsultRun.taskId,
          runId: completedConsultRun.id,
          status: "succeeded",
          externalSessionId: completedConsultRun.externalSessionId,
          ts: nowMs,
        },
      });
    }

    return {
      replyMessage,
      wokeRunId,
      consultationCompletedRunId,
      sideEffects,
    };
  }

  /** 扫描超时未答复（默认 >=15 分钟）的阻塞提问，自动升格为 human_decision 卡点并防止重复升格 */
  sweepTimedOutQuestions(nowMs = this.now()): EscalatedBlocker[] {
    if (!Number.isFinite(nowMs)) {
      throw new ServiceError(
        "nowMs must be a finite timestamp",
        400,
        "INVALID_TIMESTAMP",
      );
    }

    const ts = Math.trunc(nowMs);
    const cutoff = ts - this.questionTimeoutSec * 1000;

    const candidates = this.db
      .prepare(
        `SELECT m.id, m.conversation_id, m.sender_member_id, m.body_md,
                m.payload_json, m.turn_pair_id, m.created_at,
                c.project_id, c.task_id,
                t.status AS task_status,
                t.assignee_member_id AS task_assignee_member_id,
                t.creator_member_id AS task_creator_member_id
         FROM messages m
         INNER JOIN conversations c ON c.id = m.conversation_id
         INNER JOIN tasks t ON t.id = c.task_id
         WHERE m.msg_type = 'question'
           AND m.created_at <= ?
           AND t.status NOT IN ('done', 'cancelled')
           AND NOT EXISTS (
             SELECT 1 FROM messages r
             WHERE r.reply_to_message_id = m.id
               AND r.msg_type IN ('reply', 'escalation')
           )
         ORDER BY m.created_at ASC, m.rowid ASC`,
      )
      .all(cutoff) as TimedOutQuestionRow[];

    const escalated: EscalatedBlocker[] = [];

    for (const row of candidates) {
      const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
      if (payload.blocking === false) {
        continue;
      }

      try {
        const result = this.db.transaction((): EscalatedBlocker | null => {
          const alreadyHandled = this.db
            .prepare(
              `SELECT 1 FROM messages
               WHERE reply_to_message_id = ?
                 AND msg_type IN ('reply', 'escalation')
               LIMIT 1`,
            )
            .get(row.id);
          if (alreadyHandled) {
            return null;
          }

          const task = this.taskService.getTaskById(row.task_id);
          if (
            !task ||
            task.status === "done" ||
            task.status === "cancelled" ||
            (task.status !== "blocked" && !canTransitionTask(task.status, "blocked"))
          ) {
            return null;
          }

          const callerRunId =
            typeof payload.callerRunId === "string" ? payload.callerRunId : null;
          const callerRun = callerRunId
            ? this.taskService.getRunById(callerRunId)
            : null;
          if (callerRun && TERMINAL_RUN_STATUSES.has(callerRun.status)) {
            return null;
          }

          const isSupersededRun =
            callerRun !== null &&
            callerRun.runKind === "execution" &&
            this.taskService.isExecutionRunSuperseded(task, callerRun);
          const effectiveRun = isSupersededRun ? null : callerRun;

          const subject =
            typeof payload.subject === "string" && payload.subject.trim()
              ? payload.subject.trim()
              : "Unanswered question";
          const reportedByMemberId =
            row.sender_member_id ??
            task.assigneeMemberId ??
            task.creatorMemberId;

          const blocker = this.blockerService.reportBlocker({
            projectId: row.project_id,
            taskId: row.task_id,
            runId: effectiveRun?.id ?? null,
            reportedByMemberId,
            ownerMemberId: task.creatorMemberId,
            category: "human_decision",
            title: `Question timed out (${this.questionTimeoutSec}s): ${subject}`,
            detailMd: `Question '${row.id}' received no reply within ${Math.round(this.questionTimeoutSec / 60)} minutes.\n\nQuestion:\n${row.body_md}`,
            pauseActiveRun: effectiveRun !== null,
          });

          const escalationMsg = this.appendMessage({
            conversationId: row.conversation_id,
            senderKind: "system",
            msgType: "escalation",
            bodyMd: `Question '${row.id}' timed out and was escalated to blocker '${blocker.id}'.`,
            payload: {
              blockerId: blocker.id,
              reason: "QUESTION_TIMEOUT",
              timedOutQuestionId: row.id,
            },
            turnPairId: row.turn_pair_id,
            replyToMessageId: row.id,
            createdAt: ts,
          });

          const updatedTask = this.taskService.requireTaskById(row.task_id);
          const sideEffects: McpSideEffect[] = [
            {
              type: "message.created",
              projectId: row.project_id,
              taskId: row.task_id,
              conversationId: row.conversation_id,
              message: escalationMsg,
            },
            {
              type: "web.broadcast",
              projectId: row.project_id,
              event: {
                type: "blocker.updated",
                projectId: row.project_id,
                taskId: row.task_id,
                blockerId: blocker.id,
                status: blocker.status,
                category: blocker.category,
                ts,
              },
            },
            {
              type: "web.broadcast",
              projectId: row.project_id,
              event: {
                type: "task.updated",
                projectId: row.project_id,
                taskId: updatedTask.id,
                status: updatedTask.status,
                progressPct: updatedTask.progressPct,
                statusSummary: updatedTask.statusSummary,
                ts,
              },
            },
          ];

          if (effectiveRun) {
            const refreshedRun = this.taskService.requireRunById(effectiveRun.id);
            sideEffects.push({
              type: "web.broadcast",
              projectId: row.project_id,
              event: {
                type: "run.updated",
                projectId: row.project_id,
                taskId: row.task_id,
                runId: refreshedRun.id,
                status: refreshedRun.status,
                externalSessionId: refreshedRun.externalSessionId,
                ts,
              },
            });
          }

          return {
            questionMessageId: row.id,
            escalationMessageId: escalationMsg.id,
            taskId: row.task_id,
            projectId: row.project_id,
            runId: effectiveRun?.id ?? null,
            blocker,
            sideEffects,
          };
        })();

        if (result) {
          escalated.push(result);
        }
      } catch {
        // 单个超时候选的异常不影响全局其他项目与任务继续扫描
        continue;
      }
    }

    return escalated;
  }

  private dispatchQuestionToHuman(params: {
    callerRun: TaskRun;
    callerTask: Task;
    callerMember: Member;
    humanMember: Member;
    thread: Conversation;
    input: AskMemberInput;
    turnPairId: string;
    turnCount: number;
    nowMs: number;
  }): AskMemberResult {
    const { questionMsg, waitingRun } = this.db.transaction(() => {
      const msg = this.appendMessage({
        conversationId: params.thread.id,
        senderMemberId: params.callerMember.id,
        senderKind: resolveSenderKindForMember(params.callerMember),
        msgType: "question",
        bodyMd: params.input.questionMd,
        payload: {
          subject: params.input.subject,
          blocking: params.input.blocking,
          routedTier: "human",
          targetMemberId: params.humanMember.id,
          roleSlug: params.input.roleSlug ?? null,
          targetTaskId: params.input.targetTaskId ?? null,
          callerRunId: params.callerRun.id,
        },
        turnPairId: params.turnPairId,
        createdAt: params.nowMs,
      });

      const updated = params.input.blocking
        ? this.markRunWaitingReplyInTx(params.callerRun, params.nowMs)
        : null;
      return { questionMsg: msg, waitingRun: updated };
    })();

    const sideEffects: McpSideEffect[] = [
      {
        type: "message.created",
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        conversationId: params.thread.id,
        message: questionMsg,
      },
      {
        type: "human.notification",
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        messageId: questionMsg.id,
        targetMemberId: params.humanMember.id,
        subject: params.input.subject,
        bodyMd: params.input.questionMd,
        blocking: params.input.blocking,
        turnPairId: params.turnPairId,
        ts: params.nowMs,
      },
    ];

    if (waitingRun) {
      sideEffects.push({
        type: "web.broadcast",
        projectId: waitingRun.projectId,
        event: {
          type: "run.updated",
          projectId: waitingRun.projectId,
          taskId: waitingRun.taskId,
          runId: waitingRun.id,
          status: waitingRun.status,
          externalSessionId: waitingRun.externalSessionId,
          ts: params.nowMs,
        },
      });
    }

    return {
      status: "dispatched",
      messageId: questionMsg.id,
      turnCount: params.turnCount,
      turnPairId: params.turnPairId,
      routedTier: "human",
      sideEffects,
    };
  }

  private dispatchQuestionToActiveRun(params: {
    callerRun: TaskRun;
    callerTask: Task;
    callerMember: Member;
    targetRun: TaskRun;
    thread: Conversation;
    input: AskMemberInput;
    turnPairId: string;
    turnCount: number;
    routedTier:
      | "target_task_active"
      | "role_same_epic_active"
      | "role_project_active";
    nowMs: number;
  }): AskMemberResult {
    const { questionMsg, waitingRun } = this.db.transaction(() => {
      const msg = this.appendMessage({
        conversationId: params.thread.id,
        senderMemberId: params.callerMember.id,
        senderKind: resolveSenderKindForMember(params.callerMember),
        msgType: "question",
        bodyMd: params.input.questionMd,
        payload: {
          subject: params.input.subject,
          blocking: params.input.blocking,
          routedTier: params.routedTier,
          targetMemberId: params.targetRun.memberId,
          targetRunId: params.targetRun.id,
          targetTaskId: params.targetRun.taskId,
          roleSlug: params.input.roleSlug ?? null,
          callerRunId: params.callerRun.id,
        },
        turnPairId: params.turnPairId,
        createdAt: params.nowMs,
      });

      const updated = params.input.blocking
        ? this.markRunWaitingReplyInTx(params.callerRun, params.nowMs)
        : null;
      return { questionMsg: msg, waitingRun: updated };
    })();

    const deliveryToken =
      params.targetRun.status === "waiting_input"
        ? this.signFreshTaskTokenForRun(params.targetRun, params.nowMs)
        : undefined;

    const sideEffects: McpSideEffect[] = [
      {
        type: "message.created",
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        conversationId: params.thread.id,
        message: questionMsg,
      },
      {
        type: "run.message",
        runnerId: params.targetRun.runnerId,
        message: {
          type: "run.message",
          runId: params.targetRun.id,
          mode: "queue",
          messageMd: formatQuestionDeliveryMd({
            callerTask: params.callerTask,
            callerMemberId: params.callerMember.id,
            subject: params.input.subject,
            questionMd: params.input.questionMd,
            questionMessageId: questionMsg.id,
            turnPairId: params.turnPairId,
            blocking: params.input.blocking,
            outputLanguage: readStudioOutputLanguage(this.db),
          }),
          messageId: questionMsg.id,
          externalSessionId: params.targetRun.externalSessionId,
          ...(deliveryToken ? { taskToken: deliveryToken } : {}),
          payload: {
            kind: "studio_question",
            questionMessageId: questionMsg.id,
            callerTaskId: params.callerRun.taskId,
            callerRunId: params.callerRun.id,
            targetTaskId: params.targetRun.taskId,
            turnPairId: params.turnPairId,
            subject: params.input.subject,
          },
        },
      },
    ];

    if (waitingRun) {
      sideEffects.push({
        type: "web.broadcast",
        projectId: waitingRun.projectId,
        event: {
          type: "run.updated",
          projectId: waitingRun.projectId,
          taskId: waitingRun.taskId,
          runId: waitingRun.id,
          status: waitingRun.status,
          externalSessionId: waitingRun.externalSessionId,
          ts: params.nowMs,
        },
      });
    }

    return {
      status: "dispatched",
      messageId: questionMsg.id,
      turnCount: params.turnCount,
      turnPairId: params.turnPairId,
      routedTier: params.routedTier,
      sideEffects,
    };
  }

  private tryDispatchConsultationRun(params: {
    callerRun: TaskRun;
    callerTask: Task;
    callerMember: Member;
    targetMemberId: string;
    thread: Conversation;
    input: AskMemberInput;
    turnPairId: string;
    turnCount: number;
    routedTier: "target_task_resume" | "epic_history_resume" | "consultation";
    resumeSource?: TaskRun;
    nowMs: number;
  }): AskMemberResult | null {
    const project = this.projectService.getProjectById(params.callerRun.projectId);
    if (!project) {
      return null;
    }

    const effective = this.tryResolveEffectiveMember(
      params.callerRun.projectId,
      params.targetMemberId,
    );
    if (!effective || !effective.enabled || effective.kind === "human") {
      return null;
    }
    if (params.resumeSource && params.resumeSource.agentId !== effective.agentId) {
      return null;
    }

    const selected = params.resumeSource
      ? this.selectSpecificRunnerIfEligible(
          params.callerRun.projectId,
          params.resumeSource.runnerId,
          effective,
        )
      : this.selectConsultationRunner(params.callerRun.projectId, effective);

    if (!selected) {
      return null;
    }

    const consultRunId = crypto.randomUUID();
    const questionMessageId = crypto.randomUUID();
    const externalSessionId = params.resumeSource?.externalSessionId ?? null;
    const briefMd = buildConsultationBriefMd({
      callerTask: params.callerTask,
      subject: params.input.subject,
      questionMd: params.input.questionMd,
      questionMessageId,
      turnPairId: params.turnPairId,
      resumedFromRunId: params.resumeSource?.id,
      outputLanguage: readStudioOutputLanguage(this.db),
    });

    const skills = this.skillService.getSkillBundlePayload(effective.skillIds);
    const syncedSkillHashes: Record<string, string> = {};
    for (const skill of skills) {
      syncedSkillHashes[skill.skillId] = skill.contentHash;
    }

    const exp = Math.floor(params.nowMs / 1000) + this.taskTokenTtlSec;
    const taskToken = signTaskToken(
      {
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        runId: consultRunId,
        memberId: effective.memberId,
        roleProfileId: effective.roleProfileId,
        exp,
      },
      this.tokenSecret,
    );

    const workspaceMode = resolveConsultWorkspaceMode(
      effective.defaultWorkspaceMode,
      project.defaultWorkspaceMode,
    );

    const { consultRun, questionMsg } = this.db.transaction(() => {
      const runnerRow = this.runnerService.getRunnerById(selected.runnerId);
      if (!runnerRow || runnerRow.status !== "online") {
        return { consultRun: null, questionMsg: null };
      }

      const activeRow = this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM task_runs WHERE runner_id = ? AND status IN ('starting', 'running')",
        )
        .get(selected.runnerId) as { count: number };
      if (activeRow.count >= runnerRow.maxConcurrentRuns) {
        return { consultRun: null, questionMsg: null };
      }

      const attemptRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next_attempt FROM task_runs WHERE task_id = ? AND run_kind = 'consultation'",
        )
        .get(params.callerRun.taskId) as { next_attempt: number };

      this.db
        .prepare(
          `INSERT INTO task_runs (
             id, project_id, task_id, member_id, attempt_no, run_kind,
             runner_id, adapter_type, agent_id, external_session_id, pid,
             branch_name, base_commit_sha, head_commit_sha, worktree_path,
             adapter_state_json, synced_skill_hashes_json, status,
             started_at, last_activity_at, ended_at, outcome_summary
           )
           VALUES (?, ?, ?, ?, ?, 'consultation', ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, '{}', ?, 'starting', ?, ?, NULL, NULL)`,
        )
        .run(
          consultRunId,
          params.callerRun.projectId,
          params.callerRun.taskId,
          effective.memberId,
          attemptRow.next_attempt,
          selected.runnerId,
          selected.adapterType,
          effective.agentId,
          externalSessionId,
          stringifyJson(syncedSkillHashes),
          params.nowMs,
          params.nowMs,
        );

      this.db
        .prepare(
          `INSERT INTO messages (
             id, conversation_id, sender_member_id, sender_kind, msg_type,
             body_md, payload_json, source_external_id, turn_pair_id,
             reply_to_message_id, created_at
           )
           VALUES (?, ?, ?, ?, 'question', ?, ?, NULL, ?, NULL, ?)`,
        )
        .run(
          questionMessageId,
          params.thread.id,
          params.callerMember.id,
          resolveSenderKindForMember(params.callerMember),
          params.input.questionMd,
          stringifyJson({
            subject: params.input.subject,
            blocking: params.input.blocking,
            routedTier: params.routedTier,
            targetMemberId: effective.memberId,
            targetRunId: consultRunId,
            resumedFromRunId: params.resumeSource?.id ?? null,
            roleSlug: params.input.roleSlug ?? effective.roleSlug,
            targetTaskId: params.input.targetTaskId ?? null,
            callerRunId: params.callerRun.id,
          }),
          params.turnPairId,
          params.nowMs,
        );

      if (params.input.blocking) {
        this.db
          .prepare(
            "UPDATE task_runs SET status = 'waiting_reply', pid = NULL, last_activity_at = ? WHERE id = ?",
          )
          .run(params.nowMs, params.callerRun.id);
      }

      return {
        consultRun: this.taskService.requireRunById(consultRunId),
        questionMsg: this.requireMessageById(questionMessageId),
      };
    })();

    if (!consultRun || !questionMsg) {
      return null;
    }

    const startMessage: RunStartMessage = {
      type: "run.start",
      runId: consultRun.id,
      taskToken,
      projectId: params.callerRun.projectId,
      taskId: params.callerRun.taskId,
      agentId: effective.agentId,
      localPath: selected.localPath,
      workspaceMode,
      briefMd,
      skills,
      memberId: effective.memberId,
      roleProfileId: effective.roleProfileId,
      runKind: "consultation",
      model: effective.model,
      effort: effective.effort,
      systemPrompt: effective.systemPrompt,
      branchName: null,
      baseCommitSha: null,
      externalSessionId,
    };

    const plan: DispatchedRunPlan = {
      runnerId: selected.runnerId,
      run: consultRun,
      task: params.callerTask,
      projectPriority: project.priority,
      requiredLocks: [],
      startMessage,
    };

    const sideEffects: McpSideEffect[] = [
      {
        type: "message.created",
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        conversationId: params.thread.id,
        message: questionMsg,
      },
      {
        type: "run.start",
        runnerId: selected.runnerId,
        plan,
        message: startMessage,
      },
      {
        type: "web.broadcast",
        projectId: params.callerRun.projectId,
        event: {
          type: "run.updated",
          projectId: params.callerRun.projectId,
          taskId: params.callerRun.taskId,
          runId: consultRun.id,
          status: consultRun.status,
          externalSessionId: consultRun.externalSessionId,
          ts: params.nowMs,
        },
      },
    ];

    if (params.input.blocking) {
      const updatedCallerRun = this.taskService.requireRunById(params.callerRun.id);
      sideEffects.push({
        type: "web.broadcast",
        projectId: updatedCallerRun.projectId,
        event: {
          type: "run.updated",
          projectId: updatedCallerRun.projectId,
          taskId: updatedCallerRun.taskId,
          runId: updatedCallerRun.id,
          status: updatedCallerRun.status,
          externalSessionId: updatedCallerRun.externalSessionId,
          ts: params.nowMs,
        },
      });
    }

    return {
      status: "dispatched",
      messageId: questionMsg.id,
      turnCount: params.turnCount,
      turnPairId: params.turnPairId,
      routedTier: params.routedTier,
      consultationRunPlan: plan,
      sideEffects,
    };
  }

  private escalateAskToBlocker(params: {
    callerRun: TaskRun;
    callerTask: Task;
    callerMember: Member;
    thread: Conversation;
    turnPairId: string;
    turnCount: number;
    routedTier: "escalated_max_turns" | "escalated_no_runner";
    category: "spec_conflict" | "human_decision";
    title: string;
    detailMd: string;
    escalationReason: string;
    nowMs: number;
  }): AskMemberResult {
    const { blocker, escalationMsg } = this.db.transaction(() => {
      const createdBlocker = this.blockerService.reportBlocker({
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        runId: params.callerRun.id,
        reportedByMemberId: params.callerMember.id,
        ownerMemberId: params.callerTask.creatorMemberId,
        category: params.category,
        title: params.title,
        detailMd: params.detailMd,
        pauseActiveRun: true,
      });

      const createdEscalation = this.appendMessage({
        conversationId: params.thread.id,
        senderKind: "system",
        msgType: "escalation",
        bodyMd: `${params.title} (blocker '${createdBlocker.id}')`,
        payload: {
          blockerId: createdBlocker.id,
          reason: params.escalationReason,
          turnCount: params.turnCount,
        },
        turnPairId: params.turnPairId,
        createdAt: params.nowMs,
      });

      return { blocker: createdBlocker, escalationMsg: createdEscalation };
    })();

    const updatedTask = this.taskService.requireTaskById(params.callerTask.id);
    const updatedRun = this.taskService.requireRunById(params.callerRun.id);

    const sideEffects: McpSideEffect[] = [
      {
        type: "message.created",
        projectId: params.callerRun.projectId,
        taskId: params.callerRun.taskId,
        conversationId: params.thread.id,
        message: escalationMsg,
      },
      {
        type: "web.broadcast",
        projectId: params.callerRun.projectId,
        event: {
          type: "blocker.updated",
          projectId: params.callerRun.projectId,
          taskId: params.callerRun.taskId,
          blockerId: blocker.id,
          status: blocker.status,
          category: blocker.category,
          ts: params.nowMs,
        },
      },
      {
        type: "web.broadcast",
        projectId: params.callerRun.projectId,
        event: {
          type: "task.updated",
          projectId: updatedTask.projectId,
          taskId: updatedTask.id,
          status: updatedTask.status,
          progressPct: updatedTask.progressPct,
          statusSummary: updatedTask.statusSummary,
          ts: params.nowMs,
        },
      },
      {
        type: "web.broadcast",
        projectId: params.callerRun.projectId,
        event: {
          type: "run.updated",
          projectId: updatedRun.projectId,
          taskId: updatedRun.taskId,
          runId: updatedRun.id,
          status: updatedRun.status,
          externalSessionId: updatedRun.externalSessionId,
          ts: params.nowMs,
        },
      },
    ];

    return {
      status: "escalated",
      messageId: escalationMsg.id,
      blockerId: blocker.id,
      turnCount: params.turnCount,
      turnPairId: params.turnPairId,
      routedTier: params.routedTier,
      blocker,
      sideEffects,
    };
  }

  private isRunAuthorizedToReply(run: TaskRun, questionMsg: Message): boolean {
    const payload = questionMsg.payload;
    const callerRunId =
      typeof payload.callerRunId === "string" ? payload.callerRunId : null;
    if (callerRunId && run.id === callerRunId) {
      return false;
    }

    if (payload.routedTier === "human") {
      return run.memberId === payload.targetMemberId;
    }

    const targetRunId =
      typeof payload.targetRunId === "string" ? payload.targetRunId : null;
    const targetTaskId =
      typeof payload.targetTaskId === "string" ? payload.targetTaskId : null;
    const targetMemberId =
      typeof payload.targetMemberId === "string" ? payload.targetMemberId : null;
    const roleSlug =
      typeof payload.roleSlug === "string" ? payload.roleSlug : null;

    if (targetRunId) {
      if (run.id === targetRunId) {
        return true;
      }
      if (
        targetTaskId &&
        run.runKind === "execution" &&
        run.taskId === targetTaskId &&
        (!targetMemberId || run.memberId === targetMemberId)
      ) {
        const origTarget = this.taskService.getRunById(targetRunId);
        if (origTarget && TERMINAL_RUN_STATUSES.has(origTarget.status)) {
          return true;
        }
      }
      return false;
    }

    if (targetTaskId) {
      return run.taskId === targetTaskId;
    }
    if (targetMemberId) {
      return run.memberId === targetMemberId;
    }
    if (roleSlug) {
      const effective = this.tryResolveEffectiveMember(run.projectId, run.memberId);
      return effective?.roleSlug === roleSlug;
    }
    return false;
  }

  private markRunWaitingReplyInTx(callerRun: TaskRun, nowMs: number): TaskRun {
    this.db
      .prepare(
        "UPDATE task_runs SET status = 'waiting_reply', pid = NULL, last_activity_at = ? WHERE id = ?",
      )
      .run(nowMs, callerRun.id);

    return this.taskService.requireRunById(callerRun.id);
  }

  private resolveTurnPairId(callerMemberId: string, input: AskMemberInput): string {
    if (input.turnPairId) {
      return input.turnPairId;
    }
    if (input.targetMemberId) {
      const sorted = [callerMemberId, input.targetMemberId].sort();
      return `auto:${sorted[0]}:${sorted[1]}`;
    }
    if (input.targetTaskId) {
      return `auto:task:${input.targetTaskId}:${callerMemberId}`;
    }
    return `auto:role:${input.roleSlug!}:${callerMemberId}`;
  }

  private countQuestionsInTurnPair(taskId: string, turnPairId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM messages m
         INNER JOIN conversations c ON c.id = m.conversation_id
         WHERE c.task_id = ?
           AND m.turn_pair_id = ?
           AND m.msg_type = 'question'`,
      )
      .get(taskId, turnPairId) as { count: number };
    return row.count;
  }

  private resolveHumanTarget(
    projectId: string,
    targetMember: Member | null,
    targetTask: Task | null,
    roleProfile: RoleProfile | null,
  ): Member | null {
    if (targetMember) {
      return targetMember.kind === "human" ? targetMember : null;
    }

    if (targetTask) {
      if (!targetTask.assigneeMemberId) {
        return null;
      }
      const assignee = this.memberService.getMemberById(
        targetTask.assigneeMemberId,
      );
      return assignee && assignee.isActive && assignee.kind === "human"
        ? assignee
        : null;
    }

    if (roleProfile) {
      const nonHumanCount = this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM project_members pm
           INNER JOIN members m ON m.id = pm.member_id
           INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
           WHERE pm.project_id = ?
             AND pm.enabled = 1
             AND m.is_active = 1
             AND m.kind != 'human'
             AND rp.slug = ?`,
        )
        .get(projectId, roleProfile.slug) as { count: number };

      if (nonHumanCount.count > 0) {
        return null;
      }

      const projectHuman = this.db
        .prepare(
          `SELECT m.id
           FROM project_members pm
           INNER JOIN members m ON m.id = pm.member_id
           INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
           WHERE pm.project_id = ?
             AND pm.enabled = 1
             AND m.is_active = 1
             AND m.kind = 'human'
             AND rp.slug = ?
           ORDER BY m.id ASC
           LIMIT 1`,
        )
        .get(projectId, roleProfile.slug) as { id: string } | undefined;

      if (projectHuman) {
        return this.memberService.getMemberById(projectHuman.id);
      }

      const studioHuman = this.db
        .prepare(
          `SELECT m.id
           FROM members m
           INNER JOIN role_profiles rp ON rp.id = m.role_profile_id
           WHERE m.is_active = 1
             AND m.kind = 'human'
             AND rp.slug = ?
             AND NOT EXISTS (
               SELECT 1 FROM project_members pm2
               WHERE pm2.project_id = ? AND pm2.member_id = m.id AND pm2.enabled = 0
             )
           ORDER BY m.id ASC
           LIMIT 1`,
        )
        .get(roleProfile.slug, projectId) as { id: string } | undefined;

      return studioHuman ? this.memberService.getMemberById(studioHuman.id) : null;
    }

    return null;
  }

  private findActiveExecutionRunForTask(
    taskId: string,
    excludeRunId: string,
    memberId?: string,
  ): TaskRun | null {
    const memberClause = memberId ? "AND tr.member_id = ?" : "";
    const params: unknown[] = [taskId, excludeRunId];
    if (memberId) {
      params.push(memberId);
    }

    const row = this.db
      .prepare(
        `SELECT tr.*, t.active_run_id AS task_active_run_id,
                t.parent_task_id AS task_parent_task_id, t.title AS task_title
         FROM task_runs tr
         INNER JOIN tasks t ON t.id = tr.task_id
         INNER JOIN runners r ON r.id = tr.runner_id
         WHERE tr.task_id = ?
           AND tr.id != ?
           AND tr.run_kind = 'execution'
           AND tr.status IN ('starting', 'running', 'waiting_input')
           AND r.status = 'online'
           ${memberClause}
         ORDER BY (tr.id = t.active_run_id) DESC,
                  (tr.status IN ('starting', 'running')) DESC,
                  tr.last_activity_at DESC,
                  tr.attempt_no DESC
         LIMIT 1`,
      )
      .get(...params) as RunWithTaskMetaRow | undefined;

    return row ? mapTaskRunRow(row) : null;
  }

  private findRecentResumableRunForTask(
    taskId: string,
    excludeRunId: string,
    memberId: string | undefined,
    nowMs: number,
  ): TaskRun | null {
    const cutoff = nowMs - DAY_MS;
    const memberClause = memberId ? "AND tr.member_id = ?" : "";
    const params: unknown[] = [taskId, excludeRunId, cutoff];
    if (memberId) {
      params.push(memberId);
    }

    const rows = this.db
      .prepare(
        `SELECT tr.*
         FROM task_runs tr
         INNER JOIN runners r ON r.id = tr.runner_id
         WHERE tr.task_id = ?
           AND tr.id != ?
           AND tr.run_kind = 'execution'
           AND tr.status IN ('succeeded', 'failed', 'cancelled', 'lost')
           AND tr.external_session_id IS NOT NULL
           AND tr.external_session_id != ''
           AND r.status = 'online'
           AND COALESCE(tr.ended_at, tr.last_activity_at, tr.started_at) >= ?
           ${memberClause}
         ORDER BY (tr.status = 'succeeded') DESC,
                  COALESCE(tr.ended_at, tr.last_activity_at, tr.started_at) DESC,
                  tr.attempt_no DESC`,
      )
      .all(...params) as TaskRunRow[];

    for (const row of rows) {
      const candidate = mapTaskRunRow(row);
      const effective = this.tryResolveEffectiveMember(
        candidate.projectId,
        candidate.memberId,
      );
      if (!effective || !effective.enabled || effective.kind === "human") {
        continue;
      }
      if (candidate.agentId !== effective.agentId) {
        continue;
      }
      return candidate;
    }

    return null;
  }

  private findActiveExecutionRunByMemberOrRole(
    projectId: string,
    callerEpicId: string | null,
    excludeRunId: string,
    memberId?: string,
    roleSlug?: string,
  ): { run: TaskRun; sameEpic: boolean } | null {
    if (!memberId && !roleSlug) {
      return null;
    }

    const conditions = [
      "tr.project_id = ?",
      "tr.id != ?",
      "tr.run_kind = 'execution'",
      "tr.status IN ('starting', 'running', 'waiting_input')",
      "r.status = 'online'",
    ];
    const params: unknown[] = [projectId, excludeRunId];

    if (memberId) {
      conditions.push("tr.member_id = ?");
      params.push(memberId);
    }
    if (roleSlug) {
      conditions.push("rp.slug = ?");
      params.push(roleSlug);
    }

    const epicSelect =
      callerEpicId !== null
        ? "CASE WHEN (t.parent_task_id = ? OR t.id = ?) THEN 1 ELSE 0 END AS same_epic"
        : "0 AS same_epic";
    const selectParams: unknown[] =
      callerEpicId !== null ? [callerEpicId, callerEpicId] : [];

    const row = this.db
      .prepare(
        `SELECT tr.*, ${epicSelect}
         FROM task_runs tr
         INNER JOIN tasks t ON t.id = tr.task_id
         INNER JOIN runners r ON r.id = tr.runner_id
         INNER JOIN members m ON m.id = tr.member_id
         LEFT JOIN project_members pm ON pm.project_id = tr.project_id AND pm.member_id = tr.member_id
         INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
         WHERE ${conditions.join(" AND ")}
         ORDER BY same_epic DESC,
                  (tr.status IN ('starting', 'running')) DESC,
                  tr.last_activity_at DESC,
                  tr.started_at DESC,
                  tr.id ASC
         LIMIT 1`,
      )
      .get(...selectParams, ...params) as
      | (TaskRunRow & { same_epic: number })
      | undefined;

    if (!row) {
      return null;
    }
    return {
      run: mapTaskRunRow(row),
      sameEpic: row.same_epic === 1,
    };
  }

  private findRecentResumableRunInEpic(
    projectId: string,
    callerEpicId: string,
    excludeRunId: string,
    memberId: string | undefined,
    roleSlug: string | undefined,
    nowMs: number,
  ): TaskRun | null {
    if (!memberId && !roleSlug) {
      return null;
    }

    const cutoff = nowMs - DAY_MS;
    const conditions = [
      "tr.project_id = ?",
      "tr.id != ?",
      "tr.run_kind = 'execution'",
      "tr.status IN ('succeeded', 'failed', 'cancelled', 'lost')",
      "(t.parent_task_id = ? OR t.id = ?)",
      "tr.external_session_id IS NOT NULL",
      "tr.external_session_id != ''",
      "r.status = 'online'",
      "COALESCE(tr.ended_at, tr.last_activity_at, tr.started_at) >= ?",
    ];
    const params: unknown[] = [
      projectId,
      excludeRunId,
      callerEpicId,
      callerEpicId,
      cutoff,
    ];

    if (memberId) {
      conditions.push("tr.member_id = ?");
      params.push(memberId);
    }
    if (roleSlug) {
      conditions.push("rp.slug = ?");
      params.push(roleSlug);
    }

    const rows = this.db
      .prepare(
        `SELECT tr.*
         FROM task_runs tr
         INNER JOIN tasks t ON t.id = tr.task_id
         INNER JOIN runners r ON r.id = tr.runner_id
         INNER JOIN members m ON m.id = tr.member_id
         LEFT JOIN project_members pm ON pm.project_id = tr.project_id AND pm.member_id = tr.member_id
         INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
         WHERE ${conditions.join(" AND ")}
         ORDER BY (tr.status = 'succeeded') DESC,
                  COALESCE(tr.ended_at, tr.last_activity_at, tr.started_at) DESC,
                  tr.attempt_no DESC`,
      )
      .all(...params) as TaskRunRow[];

    for (const row of rows) {
      const candidate = mapTaskRunRow(row);
      const effective = this.tryResolveEffectiveMember(
        candidate.projectId,
        candidate.memberId,
      );
      if (!effective || !effective.enabled || effective.kind === "human") {
        continue;
      }
      if (candidate.agentId !== effective.agentId) {
        continue;
      }
      return candidate;
    }

    return null;
  }

  private resolveConsultationMemberId(
    projectId: string,
    targetMember: Member | null,
    targetTask: Task | null,
    roleProfile: RoleProfile | null,
  ): string | null {
    if (targetMember) {
      return targetMember.kind !== "human" ? targetMember.id : null;
    }
    if (targetTask?.assigneeMemberId) {
      const assignee = this.memberService.getMemberById(
        targetTask.assigneeMemberId,
      );
      if (assignee && assignee.isActive && assignee.kind !== "human") {
        return assignee.id;
      }
    }
    if (!roleProfile) {
      return null;
    }

    const row = this.db
      .prepare(
        `SELECT m.id
         FROM project_members pm
         INNER JOIN members m ON m.id = pm.member_id
         INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
         WHERE pm.project_id = ?
           AND pm.enabled = 1
           AND m.is_active = 1
           AND m.kind != 'human'
           AND rp.slug = ?
         ORDER BY (m.kind = 'agent') DESC, m.id ASC
         LIMIT 1`,
      )
      .get(projectId, roleProfile.slug) as { id: string } | undefined;

    return row?.id ?? null;
  }

  private selectSpecificRunnerIfEligible(
    projectId: string,
    runnerId: string,
    effective: EffectiveMemberConfig,
  ): { runnerId: string; localPath: string; adapterType: string } | null {
    const row = this.db
      .prepare(
        `SELECT r.id, r.installed_agents_json, r.capabilities_json, r.max_concurrent_runs,
                r.adapter_type, b.local_path, b.is_primary,
                (SELECT COUNT(*) FROM task_runs tr
                 WHERE tr.runner_id = r.id AND tr.status IN ('starting', 'running')) AS active_runs
         FROM runners r
         INNER JOIN runner_project_bindings b ON b.runner_id = r.id
         WHERE b.project_id = ?
           AND r.id = ?
           AND b.enabled = 1
           AND r.status = 'online'
         LIMIT 1`,
      )
      .get(projectId, runnerId) as RunnerCandidateRow | undefined;

    if (!row || !this.doesCandidateSatisfy(row, effective)) {
      return null;
    }

    return {
      runnerId: row.id,
      localPath: row.local_path,
      adapterType: row.adapter_type,
    };
  }

  private selectConsultationRunner(
    projectId: string,
    effective: EffectiveMemberConfig,
  ): { runnerId: string; localPath: string; adapterType: string } | null {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.installed_agents_json, r.capabilities_json, r.max_concurrent_runs,
                r.adapter_type, b.local_path, b.is_primary,
                (SELECT COUNT(*) FROM task_runs tr
                 WHERE tr.runner_id = r.id AND tr.status IN ('starting', 'running')) AS active_runs
         FROM runners r
         INNER JOIN runner_project_bindings b ON b.runner_id = r.id
         WHERE b.project_id = ?
           AND b.enabled = 1
           AND r.status = 'online'`,
      )
      .all(projectId) as RunnerCandidateRow[];

    const eligible = rows
      .filter((row) => this.doesCandidateSatisfy(row, effective))
      .map((row) => ({
        runnerId: row.id,
        localPath: row.local_path,
        adapterType: row.adapter_type,
        isPrimary: row.is_primary,
        remainingSlots: row.max_concurrent_runs - row.active_runs,
      }));

    if (eligible.length === 0) {
      return null;
    }

    eligible.sort((a, b) => {
      if (b.isPrimary !== a.isPrimary) {
        return b.isPrimary - a.isPrimary;
      }
      if (b.remainingSlots !== a.remainingSlots) {
        return b.remainingSlots - a.remainingSlots;
      }
      return a.runnerId.localeCompare(b.runnerId);
    });

    return {
      runnerId: eligible[0].runnerId,
      localPath: eligible[0].localPath,
      adapterType: eligible[0].adapterType,
    };
  }

  private doesCandidateSatisfy(
    candidate: RunnerCandidateRow,
    effective: EffectiveMemberConfig,
  ): boolean {
    if (
      effective.preferredRunnerId !== null &&
      candidate.id !== effective.preferredRunnerId
    ) {
      return false;
    }
    const installedAgents = parseJson<string[]>(
      candidate.installed_agents_json,
      [],
    );
    if (!installedAgents.includes(effective.agentId)) {
      return false;
    }
    const capabilities = parseJson<string[]>(candidate.capabilities_json, []);
    if (
      !effective.requiredCapabilities.every((cap) => capabilities.includes(cap))
    ) {
      return false;
    }
    return candidate.max_concurrent_runs - candidate.active_runs > 0;
  }

  private signFreshTaskTokenForRun(run: TaskRun, nowMs: number): string {
    const effective = this.tryResolveEffectiveMember(run.projectId, run.memberId);
    const roleProfileId =
      effective?.roleProfileId ?? this.requireMemberById(run.memberId).roleProfileId;
    const exp = Math.floor(nowMs / 1000) + this.taskTokenTtlSec;
    return signTaskToken(
      {
        projectId: run.projectId,
        taskId: run.taskId,
        runId: run.id,
        memberId: run.memberId,
        roleProfileId,
        exp,
      },
      this.tokenSecret,
    );
  }

  private tryResolveEffectiveMember(
    projectId: string,
    memberId: string,
  ): EffectiveMemberConfig | null {
    try {
      return this.memberService.resolveEffectiveMemberConfig(projectId, memberId);
    } catch (err) {
      if (
        err instanceof ServiceError &&
        (err.code === "PROJECT_MEMBER_NOT_FOUND" || err.code === "MEMBER_NOT_FOUND")
      ) {
        return null;
      }
      throw err;
    }
  }

  private requireNonTerminalRun(callerRun: TaskRun | string): TaskRun {
    const runId = typeof callerRun === "string" ? callerRun : callerRun.id;
    const run = this.taskService.requireRunById(runId);
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      throw new ServiceError(
        `Run '${run.id}' is already in terminal status '${run.status}'`,
        409,
        "RUN_ALREADY_TERMINAL",
      );
    }
    return run;
  }

  private requireSameProjectTask(taskId: string, projectId: string): Task {
    const task = this.taskService.requireTaskById(taskId);
    if (task.projectId !== projectId) {
      throw new ServiceError(
        `Task '${taskId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }
    return task;
  }

  private requireAccessibleMember(projectId: string, memberId: string): Member {
    const member = this.requireMemberById(memberId);
    if (!member.isActive) {
      throw new ServiceError(
        `Member '${memberId}' is inactive`,
        400,
        "MEMBER_INACTIVE",
      );
    }

    const pmRow = this.db
      .prepare(
        "SELECT enabled FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
      )
      .get(projectId, memberId) as { enabled: number } | undefined;

    if (member.kind === "human") {
      if (pmRow && pmRow.enabled !== 1) {
        throw new ServiceError(
          `Member '${memberId}' is disabled in project '${projectId}'`,
          403,
          "MEMBER_DISABLED",
        );
      }
      return member;
    }

    if (!pmRow) {
      const otherProjectRow = this.db
        .prepare(
          "SELECT 1 FROM project_members WHERE member_id = ? LIMIT 1",
        )
        .get(memberId);
      if (otherProjectRow) {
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

    if (pmRow.enabled !== 1) {
      throw new ServiceError(
        `Member '${memberId}' is disabled in project '${projectId}'`,
        403,
        "MEMBER_DISABLED",
      );
    }

    return member;
  }

  private requireRoleProfileBySlug(roleSlug: string): RoleProfile {
    const role = this.memberService.getRoleProfileBySlug(roleSlug);
    return assertFound(
      role ?? undefined,
      `Role profile '${roleSlug}' not found`,
      "ROLE_PROFILE_NOT_FOUND",
    );
  }

  private requireMemberById(memberId: string): Member {
    const member = this.memberService.getMemberById(memberId);
    return assertFound(
      member ?? undefined,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
  }

  private requireConversationById(conversationId: string): Conversation {
    const row = this.db
      .prepare("SELECT * FROM conversations WHERE id = ? LIMIT 1")
      .get(conversationId) as ConversationRow | undefined;
    return mapConversationRow(
      assertFound(
        row,
        `Conversation '${conversationId}' not found`,
        "CONVERSATION_NOT_FOUND",
      ),
    );
  }

  private requireMessageById(messageId: string): Message {
    const row = this.db
      .prepare("SELECT * FROM messages WHERE id = ? LIMIT 1")
      .get(messageId) as MessageRow | undefined;
    return mapMessageRow(
      assertFound(row, `Message '${messageId}' not found`, "MESSAGE_NOT_FOUND"),
    );
  }

  private verifyArtifactsBelongToProject(
    artifactIds: string[],
    projectId: string,
  ): void {
    const stmt = this.db.prepare(
      "SELECT id, project_id FROM artifacts WHERE id = ? LIMIT 1",
    );
    for (const artifactId of artifactIds) {
      const row = stmt.get(artifactId) as
        | { id: string; project_id: string }
        | undefined;
      const found = assertFound(
        row,
        `Artifact '${artifactId}' not found`,
        "ARTIFACT_NOT_FOUND",
      );
      if (found.project_id !== projectId) {
        throw new ServiceError(
          `Artifact '${artifactId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
    }
  }
}
