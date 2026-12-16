import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type Database from "better-sqlite3";
import {
  CapabilityCategorySchema,
  DiscussionAttachmentSchema,
  DiscussionMessageSchema,
  DiscussionModeSchema,
  DiscussionSchema,
  DiscussionStatusSchema,
  SenderKindSchema,
  SkillScopeSchema,
  TaskPrioritySchema,
  TaskTypeSchema,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  type CapabilityCategory,
  type Discussion,
  type DiscussionAttachment,
  type DiscussionMessage,
  type DiscussionMode,
  type DiscussionStatus,
  type DiscussionToolEvent,
  type ServerToRunnerMessage,
  type Skill,
  type SkillScope,
  type Task,
  type TaskPriority,
  type TaskType,
  type WorkflowStageDef,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import { signTaskToken } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { readStudioOutputLanguage } from "./output-language-helper.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  stringifyJson,
} from "./json-helpers.js";
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
  resolveWorkspaceRootForProjectDb,
} from "./gamestudio-paths.js";
import { AUTO_WORKER_MEMBER_ID } from "./seed-presets.js";
import { SkillService } from "./skill-service.js";
import { TaskService } from "./task-service.js";
import type { StartWorkflowRunResult, WorkflowService } from "./workflow-service.js";

const AUTO_DISCUSSION_CLI_PRIORITY = [
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "opencode2",
] as const;

const IMAGE_MIME_PREFIX = "image/";
const MAX_DISCUSSION_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface CreateDiscussionInput {
  projectId?: string | null;
  title: string;
  topicMd?: string;
  summaryMd?: string;
  mode?: DiscussionMode;
  capabilityIds?: string[];
  preferredAgentId?: string | null;
  runnerId?: string | null;
  createdByUserId?: string | null;
}

export interface UpdateDiscussionInput {
  title?: string;
  topicMd?: string;
  summaryMd?: string;
  mode?: DiscussionMode;
  status?: DiscussionStatus;
  capabilityIds?: string[];
  preferredAgentId?: string | null;
  runnerId?: string | null;
}

interface DiscussionRow {
  id: string;
  project_id: string | null;
  title: string;
  topic_md: string;
  summary_md: string;
  mode: string;
  status: string;
  capability_ids_json: string;
  preferred_agent_id: string | null;
  runner_id: string | null;
  external_session_id: string | null;
  active_run_id: string | null;
  attachment_ids_json: string;
  promoted_task_id: string | null;
  promoted_workflow_run_id: string | null;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
}

interface DiscussionMessageRow {
  id: string;
  discussion_id: string;
  sender_kind: string;
  sender_user_id: string | null;
  sender_label: string;
  agent_id: string | null;
  capability_ids_json: string;
  body_md: string;
  attachment_ids_json: string;
  tool_events_json: string;
  created_at: number;
}

interface DiscussionAttachmentRow {
  id: string;
  discussion_id: string;
  uploaded_by_user_id: string | null;
  name: string;
  mime_type: string;
  storage_rel_path: string;
  size_bytes: number;
  is_image: number;
  created_at: number;
}

function mapDiscussionRow(row: DiscussionRow): Discussion {
  return DiscussionSchema.parse({
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    topicMd: row.topic_md,
    summaryMd: row.summary_md,
    mode: DiscussionModeSchema.parse(row.mode),
    status: DiscussionStatusSchema.parse(row.status),
    capabilityIds: parseJson<string[]>(row.capability_ids_json, []),
    preferredAgentId: row.preferred_agent_id,
    runnerId: row.runner_id,
    externalSessionId: row.external_session_id,
    activeRunId: row.active_run_id,
    attachmentIds: parseJson<string[]>(row.attachment_ids_json, []),
    promotedTaskId: row.promoted_task_id,
    promotedWorkflowRunId: row.promoted_workflow_run_id,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapDiscussionMessageRow(row: DiscussionMessageRow): DiscussionMessage {
  return DiscussionMessageSchema.parse({
    id: row.id,
    discussionId: row.discussion_id,
    senderKind: SenderKindSchema.parse(row.sender_kind),
    senderUserId: row.sender_user_id,
    senderLabel: row.sender_label,
    agentId: row.agent_id,
    capabilityIds: parseJson<string[]>(row.capability_ids_json, []),
    bodyMd: row.body_md,
    attachmentIds: parseJson<string[]>(row.attachment_ids_json, []),
    toolEvents: parseJson<DiscussionToolEvent[]>(row.tool_events_json, []),
    createdAt: row.created_at,
  });
}

function mapAttachmentRow(row: DiscussionAttachmentRow): DiscussionAttachment {
  return DiscussionAttachmentSchema.parse({
    id: row.id,
    discussionId: row.discussion_id,
    uploadedByUserId: row.uploaded_by_user_id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    isImage: row.is_image === 1,
    createdAt: row.created_at,
  });
}

function sanitizeAttachmentFileName(rawName: string): string {
  const base = path.basename(rawName.trim() || "attachment");
  const safe = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_");
  if (!safe || safe === "." || safe === "..") {
    return "attachment.bin";
  }
  return safe;
}

/** 独立方案讨论室服务（支持多能力包动态挂载、附件传图、只读调研模式与一键落地工作流/任务/能力包） */
export class DiscussionService {
  readonly artifactsDir: string;
  private readonly skillService: SkillService;
  private readonly taskService: TaskService;
  private readonly workflowService?: WorkflowService;
  private readonly resolveProjectWorkspaceRoot: (
    projectId: string,
  ) => string | null;

  constructor(
    private readonly db: Database.Database,
    private readonly deps: {
      config: ServerConfig;
      skillService?: SkillService;
      taskService?: TaskService;
      workflowService?: WorkflowService;
      resolveProjectWorkspaceRoot?: (projectId: string) => string | null;
    },
  ) {
    this.artifactsDir = path.resolve(deps.config.dataDir, "artifacts");
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    this.skillService = deps.skillService ?? new SkillService(db);
    this.taskService = deps.taskService ?? new TaskService(db);
    this.workflowService = deps.workflowService;
    this.resolveProjectWorkspaceRoot =
      deps.resolveProjectWorkspaceRoot ??
      ((projectId) => resolveWorkspaceRootForProjectDb(this.db, projectId));
  }

  private resolveDiscussionArtifactsDir(
    projectId: string | null | undefined,
  ): string {
    if (projectId) {
      const ws = this.resolveProjectWorkspaceRoot(projectId);
      const localDir = resolveProjectGamestudioSubdir(ws, "artifacts");
      if (localDir) {
        ensureProjectGitExcludeEntries(ws);
        return localDir;
      }
    }
    return this.artifactsDir;
  }

  private candidateDiscussionArtifactDirs(
    projectId: string | null | undefined,
  ): string[] {
    const out: string[] = [];
    if (projectId) {
      const ws = this.resolveProjectWorkspaceRoot(projectId);
      if (ws) {
        const localDir = path.resolve(ws, ".gamestudio", "artifacts");
        if (fs.existsSync(localDir)) {
          out.push(localDir);
        }
      }
    }
    out.push(this.artifactsDir);
    return Array.from(new Set(out.map((d) => path.resolve(d))));
  }

  listDiscussions(options: {
    projectId?: string;
    status?: DiscussionStatus;
  } = {}): Discussion[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (options.projectId) {
      clauses.push("project_id = ?");
      params.push(options.projectId);
    }
    if (options.status) {
      clauses.push("status = ?");
      params.push(options.status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM discussions ${whereSql} ORDER BY updated_at DESC`)
      .all(...params) as DiscussionRow[];
    return rows.map(mapDiscussionRow);
  }

  getDiscussionById(id: string): Discussion | null {
    const row = this.db
      .prepare("SELECT * FROM discussions WHERE id = ? LIMIT 1")
      .get(id) as DiscussionRow | undefined;
    return row ? mapDiscussionRow(row) : null;
  }

  requireDiscussionById(id: string): Discussion {
    return assertFound(
      this.getDiscussionById(id) ?? undefined,
      `Discussion '${id}' not found`,
      "DISCUSSION_NOT_FOUND",
    );
  }

  getDiscussionDetail(id: string): {
    discussion: Discussion;
    messages: DiscussionMessage[];
    attachments: DiscussionAttachment[];
  } {
    const discussion = this.requireDiscussionById(id);
    const msgRows = this.db
      .prepare(
        "SELECT * FROM discussion_messages WHERE discussion_id = ? ORDER BY created_at ASC, rowid ASC",
      )
      .all(id) as DiscussionMessageRow[];
    const attRows = this.db
      .prepare(
        "SELECT * FROM discussion_attachments WHERE discussion_id = ? ORDER BY created_at ASC",
      )
      .all(id) as DiscussionAttachmentRow[];

    return {
      discussion,
      messages: msgRows.map(mapDiscussionMessageRow),
      attachments: attRows.map(mapAttachmentRow),
    };
  }

  createDiscussion(input: CreateDiscussionInput): Discussion {
    const title = input.title.trim();
    if (!title) {
      throw new ServiceError(
        "Discussion title cannot be empty",
        400,
        "INVALID_DISCUSSION_INPUT",
      );
    }
    if (input.projectId) {
      ensureRowExists(
        this.db,
        "projects",
        input.projectId,
        `Project '${input.projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );
    }
    if (input.runnerId) {
      ensureRowExists(
        this.db,
        "runners",
        input.runnerId,
        `Runner '${input.runnerId}' not found`,
        "RUNNER_NOT_FOUND",
      );
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const mode = DiscussionModeSchema.parse(input.mode ?? "readonly_plan");

    this.db
      .prepare(
        `INSERT INTO discussions (
           id, project_id, title, topic_md, summary_md, mode, status,
           capability_ids_json, preferred_agent_id, runner_id,
           external_session_id, active_run_id, attachment_ids_json,
           promoted_task_id, promoted_workflow_run_id, created_by_user_id,
           created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, NULL, NULL, '[]', NULL, NULL, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId ?? null,
        title,
        (input.topicMd ?? "").trim(),
        (input.summaryMd ?? "").trim(),
        mode,
        stringifyJson(input.capabilityIds ?? []),
        input.preferredAgentId ?? null,
        input.runnerId ?? null,
        input.createdByUserId ?? null,
        now,
        now,
      );

    return this.requireDiscussionById(id);
  }

  updateDiscussion(id: string, patch: UpdateDiscussionInput): Discussion {
    const existing = this.requireDiscussionById(id);
    const nextTitle =
      patch.title !== undefined ? patch.title.trim() : existing.title;
    if (!nextTitle) {
      throw new ServiceError(
        "Discussion title cannot be empty",
        400,
        "INVALID_DISCUSSION_INPUT",
      );
    }

    const nextMode =
      patch.mode !== undefined
        ? DiscussionModeSchema.parse(patch.mode)
        : existing.mode;
    const nextStatus =
      patch.status !== undefined
        ? DiscussionStatusSchema.parse(patch.status)
        : existing.status;

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE discussions
         SET title = ?,
             topic_md = ?,
             summary_md = ?,
             mode = ?,
             status = ?,
             capability_ids_json = ?,
             preferred_agent_id = ?,
             runner_id = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextTitle,
        patch.topicMd !== undefined ? patch.topicMd : existing.topicMd,
        patch.summaryMd !== undefined ? patch.summaryMd : existing.summaryMd,
        nextMode,
        nextStatus,
        stringifyJson(patch.capabilityIds ?? existing.capabilityIds),
        patch.preferredAgentId !== undefined
          ? patch.preferredAgentId
          : existing.preferredAgentId,
        patch.runnerId !== undefined ? patch.runnerId : existing.runnerId,
        now,
        id,
      );

    return this.requireDiscussionById(id);
  }

  deleteDiscussion(id: string): void {
    const existing = this.requireDiscussionById(id);
    this.db.prepare("DELETE FROM discussions WHERE id = ?").run(id);
    for (const baseDir of this.candidateDiscussionArtifactDirs(existing.projectId)) {
      const dir = path.resolve(baseDir, "discussions", id);
      if (dir.startsWith(baseDir + path.sep)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }

  async saveAttachmentStream(
    discussionId: string,
    uploadedByUserId: string | null,
    fileName: string,
    mimeType: string,
    fileStream: NodeJS.ReadableStream & { truncated?: boolean },
  ): Promise<DiscussionAttachment> {
    const existing = this.requireDiscussionById(discussionId);
    const attId = crypto.randomUUID();
    const safeFileName = sanitizeAttachmentFileName(fileName);
    const relPath = path.posix.join("discussions", discussionId, attId, safeFileName);
    const baseDir = this.resolveDiscussionArtifactsDir(existing.projectId);
    const absPath = path.resolve(baseDir, relPath);
    if (!absPath.startsWith(baseDir + path.sep)) {
      throw new ServiceError("Invalid attachment path", 400, "INVALID_PATH");
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    try {
      await pipeline(fileStream, fs.createWriteStream(absPath));
    } catch (err) {
      fs.rmSync(path.dirname(absPath), { recursive: true, force: true });
      throw err;
    }

    const sizeBytes = fs.statSync(absPath).size;
    if (fileStream.truncated || sizeBytes > MAX_DISCUSSION_ATTACHMENT_BYTES) {
      fs.rmSync(path.dirname(absPath), { recursive: true, force: true });
      throw new ServiceError(
        "Discussion attachment exceeds 25MB limit",
        413,
        "PAYLOAD_TOO_LARGE",
      );
    }

    const normalizedMime = (mimeType || "application/octet-stream").toLowerCase();
    const isImage = normalizedMime.startsWith(IMAGE_MIME_PREFIX) ? 1 : 0;
    const now = Date.now();
    const nextAttachmentIds = Array.from(
      new Set([...existing.attachmentIds, attId]),
    );

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO discussion_attachments (
             id, discussion_id, uploaded_by_user_id, name, mime_type,
             storage_rel_path, size_bytes, is_image, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          attId,
          discussionId,
          uploadedByUserId,
          safeFileName,
          normalizedMime,
          relPath,
          sizeBytes,
          isImage,
          now,
        );

      this.db
        .prepare(
          "UPDATE discussions SET attachment_ids_json = ?, updated_at = ? WHERE id = ?",
        )
        .run(stringifyJson(nextAttachmentIds), now, discussionId);
    })();

    return mapAttachmentRow(
      this.db
        .prepare("SELECT * FROM discussion_attachments WHERE id = ? LIMIT 1")
        .get(attId) as DiscussionAttachmentRow,
    );
  }

  getAttachmentFile(attachmentId: string): {
    attachment: DiscussionAttachment;
    absPath: string;
  } {
    const row = this.db
      .prepare(
        `SELECT a.*, d.project_id AS discussion_project_id
         FROM discussion_attachments a
         LEFT JOIN discussions d ON d.id = a.discussion_id
         WHERE a.id = ? LIMIT 1`,
      )
      .get(attachmentId) as
      | (DiscussionAttachmentRow & { discussion_project_id?: string | null })
      | undefined;
    const found = assertFound(
      row,
      `Discussion attachment '${attachmentId}' not found`,
      "ATTACHMENT_NOT_FOUND",
    );
    for (const baseDir of this.candidateDiscussionArtifactDirs(
      found.discussion_project_id,
    )) {
      const absPath = path.resolve(baseDir, found.storage_rel_path);
      if (absPath !== baseDir && !absPath.startsWith(baseDir + path.sep)) {
        throw new ServiceError("Invalid attachment path", 400, "INVALID_PATH");
      }
      if (fs.existsSync(absPath)) {
        return {
          attachment: mapAttachmentRow(found),
          absPath,
        };
      }
    }
    throw new ServiceError(
      `Attachment file '${attachmentId}' missing on disk`,
      404,
      "ATTACHMENT_FILE_MISSING",
    );
  }

  /** 写入人类消息并准备直发给在线 Runner 的 run.start 控制指令 */
  prepareHumanTurnAndRunStart(params: {
    discussionId: string;
    user: AuthUser;
    bodyMd: string;
    attachmentIds?: string[];
    capabilityIds?: string[];
    preferredAgentId?: string | null;
    mode?: DiscussionMode;
    runnerId?: string | null;
    isRunnerOnline: (runnerId: string) => boolean;
  }): {
    discussion: Discussion;
    humanMessage: DiscussionMessage;
    runnerId: string | null;
    runStart: Extract<ServerToRunnerMessage, { type: "run.start" }> | null;
    agentId: string | null;
    warning: string | null;
  } {
    const trimmedBody = params.bodyMd.trim();
    const attachmentIds = params.attachmentIds ?? [];
    if (!trimmedBody && attachmentIds.length === 0) {
      throw new ServiceError(
        "Message bodyMd cannot be empty",
        400,
        "INVALID_DISCUSSION_MESSAGE",
      );
    }

    let discussion = this.requireDiscussionById(params.discussionId);
    if (discussion.activeRunId) {
      throw new ServiceError(
        "AI 正在回复本讨论，请等待本轮输出结束或先点击「停止生成」",
        409,
        "DISCUSSION_BUSY",
      );
    }

    const patch: UpdateDiscussionInput = {};
    if (params.capabilityIds !== undefined) {
      patch.capabilityIds = params.capabilityIds;
    }
    if (params.preferredAgentId !== undefined) {
      patch.preferredAgentId = params.preferredAgentId;
    }
    if (params.mode !== undefined) {
      patch.mode = params.mode;
    }
    if (params.runnerId !== undefined) {
      patch.runnerId = params.runnerId;
    }
    if (Object.keys(patch).length > 0) {
      discussion = this.updateDiscussion(discussion.id, patch);
    }

    const msgId = crypto.randomUUID();
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO discussion_messages (
           id, discussion_id, sender_kind, sender_user_id, sender_label,
           agent_id, capability_ids_json, body_md, attachment_ids_json, tool_events_json, created_at
         )
         VALUES (?, ?, 'human', ?, ?, NULL, ?, ?, ?, '[]', ?)`,
      )
      .run(
        msgId,
        discussion.id,
        params.user.id,
        params.user.displayName || params.user.username,
        stringifyJson(discussion.capabilityIds),
        trimmedBody,
        stringifyJson(attachmentIds),
        now,
      );

    const humanMessage = mapDiscussionMessageRow(
      this.db
        .prepare("SELECT * FROM discussion_messages WHERE id = ? LIMIT 1")
        .get(msgId) as DiscussionMessageRow,
    );

    const target = this.selectRunnerAndPath(discussion, params.isRunnerOnline);
    if (!target) {
      this.db
        .prepare("UPDATE discussions SET updated_at = ? WHERE id = ?")
        .run(now, discussion.id);
      return {
        discussion: this.requireDiscussionById(discussion.id),
        humanMessage,
        runnerId: null,
        runStart: null,
        agentId: null,
        warning:
          "当前没有可用的在线 Runner 节点，消息已保留，Runner 上线后可继续追问",
      };
    }

    const capabilities = this.skillService.getSkillsByIds(discussion.capabilityIds);
    const agentId = this.pickDiscussionAgent(
      discussion.preferredAgentId,
      capabilities,
      target.installedAgents,
    );
    if (!agentId) {
      return {
        discussion: this.requireDiscussionById(discussion.id),
        humanMessage,
        runnerId: null,
        runStart: null,
        agentId: null,
        warning: `Runner '${target.runnerId}' 未安装可用的 CLI 工具`,
      };
    }

    const canResumeExternal =
      Boolean(discussion.externalSessionId) &&
      discussion.runnerId === target.runnerId;
    const runId = crypto.randomUUID();
    const exp = Math.floor(now / 1000) + this.deps.config.taskTokenTtlSec;
    const taskToken = signTaskToken(
      {
        projectId: discussion.projectId ?? "studio-global",
        taskId: discussion.id,
        runId,
        memberId: AUTO_WORKER_MEMBER_ID,
        roleProfileId: "role-design-specialist",
        exp,
      },
      this.deps.config.tokenSecret,
    );

    const skillsPayload = this.skillService.getSkillBundlePayload(
      discussion.capabilityIds,
    );
    const { systemPrompt, briefMd } = this.buildDiscussionPrompt({
      discussion,
      capabilities,
      latestHumanMessage: trimmedBody,
      excludeMessageId: humanMessage.id,
      resumingExternal: canResumeExternal,
    });

    const attachments = this.buildRunnerAttachmentRefs(attachmentIds);

    this.db
      .prepare(
        `UPDATE discussions
         SET active_run_id = ?, runner_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(runId, target.runnerId, now, discussion.id);

    const runStart: Extract<ServerToRunnerMessage, { type: "run.start" }> = {
      type: "run.start",
      runId,
      taskToken,
      projectId: discussion.projectId ?? "studio-global",
      taskId: discussion.id,
      agentId,
      localPath: target.localPath,
      workspaceMode: "shared_locked",
      briefMd,
      skills: skillsPayload,
      memberId: AUTO_WORKER_MEMBER_ID,
      roleProfileId: "role-design-specialist",
      runKind: "discussion",
      systemPrompt,
      externalSessionId: canResumeExternal ? discussion.externalSessionId : null,
      executionScope: "discussion",
      attachments,
    };

    return {
      discussion: this.requireDiscussionById(discussion.id),
      humanMessage,
      runnerId: target.runnerId,
      runStart,
      agentId,
      warning: null,
    };
  }

  /** 将 AI 回合输出持久化为 discussion_messages 并解锁讨论活跃态 */
  finalizeDiscussionTurn(params: {
    discussionId: string;
    runId: string;
    agentId: string;
    bodyMd: string;
    toolEvents: DiscussionToolEvent[];
    externalSessionId?: string | null;
    clearActiveRun?: boolean;
  }): DiscussionMessage | null {
    const existing = this.getDiscussionById(params.discussionId);
    if (!existing) {
      return null;
    }

    const trimmed = params.bodyMd.trim();
    const now = Date.now();
    let createdMsg: DiscussionMessage | null = null;

    this.db.transaction(() => {
      if (trimmed || params.toolEvents.length > 0) {
        const msgId = crypto.randomUUID();
        const label = `能力协同 (${params.agentId})`;
        this.db
          .prepare(
            `INSERT INTO discussion_messages (
               id, discussion_id, sender_kind, sender_user_id, sender_label,
               agent_id, capability_ids_json, body_md, attachment_ids_json, tool_events_json, created_at
             )
             VALUES (?, ?, 'agent', NULL, ?, ?, ?, ?, '[]', ?, ?)`,
          )
          .run(
            msgId,
            existing.id,
            label,
            params.agentId,
            stringifyJson(existing.capabilityIds),
            trimmed || "（本轮未返回文本回复，请展开上方工具调用查看详细过程）",
            stringifyJson(params.toolEvents),
            now,
          );
        createdMsg = mapDiscussionMessageRow(
          this.db
            .prepare("SELECT * FROM discussion_messages WHERE id = ? LIMIT 1")
            .get(msgId) as DiscussionMessageRow,
        );
      }

      if (params.clearActiveRun !== false) {
        this.db
          .prepare(
            `UPDATE discussions
             SET active_run_id = CASE WHEN active_run_id = ? THEN NULL ELSE active_run_id END,
                 external_session_id = COALESCE(?, external_session_id),
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            params.runId,
            params.externalSessionId ?? null,
            now,
            existing.id,
          );
      } else if (params.externalSessionId) {
        this.db
          .prepare(
            "UPDATE discussions SET external_session_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(params.externalSessionId, now, existing.id);
      }
    })();

    return createdMsg;
  }

  /** 向讨论时间线写入一条静态助手引导或状态反馈消息（不触发外部 CLI 运行） */
  appendAssistantMessage(
    discussionId: string,
    bodyMd: string,
    senderLabel = "创作助手",
  ): DiscussionMessage {
    const existing = this.requireDiscussionById(discussionId);
    const trimmed = bodyMd.trim();
    if (!trimmed) {
      throw new ServiceError(
        "Assistant message cannot be empty",
        400,
        "INVALID_DISCUSSION_MESSAGE",
      );
    }
    const msgId = crypto.randomUUID();
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO discussion_messages (
             id, discussion_id, sender_kind, sender_user_id, sender_label,
             agent_id, capability_ids_json, body_md, attachment_ids_json, tool_events_json, created_at
           )
           VALUES (?, ?, 'agent', NULL, ?, NULL, '[]', ?, '[]', '[]', ?)`,
        )
        .run(msgId, existing.id, senderLabel.trim() || "创作助手", trimmed, now);
      this.db
        .prepare("UPDATE discussions SET updated_at = ? WHERE id = ?")
        .run(now, existing.id);
    })();
    return mapDiscussionMessageRow(
      this.db
        .prepare("SELECT * FROM discussion_messages WHERE id = ? LIMIT 1")
        .get(msgId) as DiscussionMessageRow,
    );
  }

  recordDiscussionSystemError(
    discussionId: string,
    runId: string,
    reason: string,
  ): Discussion | null {
    const existing = this.getDiscussionById(discussionId);
    if (!existing) {
      return null;
    }
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO discussion_messages (
             id, discussion_id, sender_kind, sender_user_id, sender_label,
             agent_id, capability_ids_json, body_md, attachment_ids_json, tool_events_json, created_at
           )
           VALUES (?, ?, 'system', NULL, '控制面提示', NULL, '[]', ?, '[]', '[]', ?)`,
        )
        .run(
          crypto.randomUUID(),
          discussionId,
          `本轮讨论执行中断：${reason}`,
          now,
        );

      this.db
        .prepare(
          `UPDATE discussions
           SET active_run_id = CASE WHEN active_run_id = ? THEN NULL ELSE active_run_id END,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(runId, now, discussionId);
    })();
    return this.getDiscussionById(discussionId);
  }

  clearActiveRun(discussionId: string, runId?: string): Discussion | null {
    const existing = this.getDiscussionById(discussionId);
    if (!existing) {
      return null;
    }
    const now = Date.now();
    if (runId) {
      this.db
        .prepare(
          `UPDATE discussions
           SET active_run_id = CASE WHEN active_run_id = ? THEN NULL ELSE active_run_id END,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(runId, now, discussionId);
    } else {
      this.db
        .prepare(
          "UPDATE discussions SET active_run_id = NULL, updated_at = ? WHERE id = ?",
        )
        .run(now, discussionId);
    }
    return this.getDiscussionById(discussionId);
  }

  /** 将讨论结论一键转为看板正式任务或 Epic */
  promoteToTask(
    discussionId: string,
    input: {
      projectId?: string;
      title?: string;
      description?: string;
      taskType?: TaskType;
      priority?: TaskPriority;
      requireFinalGate?: boolean;
      capabilityIds?: string[];
      preferredAgentId?: string | null;
      creatorMemberId: string;
    },
  ): { discussion: Discussion; task: Task } {
    const existing = this.requireDiscussionById(discussionId);
    const targetProjectId = input.projectId ?? existing.projectId;
    if (!targetProjectId) {
      throw new ServiceError(
        "请先为该讨论选择一个归属项目后再转为研发任务",
        400,
        "PROJECT_REQUIRED_FOR_PROMOTE",
      );
    }

    const fallbackBody = this.resolvePromotedGoalMarkdown(existing);
    const task = this.taskService.createTask({
      projectId: targetProjectId,
      title: input.title?.trim() || existing.title,
      description: input.description?.trim() || fallbackBody,
      taskType: TaskTypeSchema.parse(input.taskType ?? "code"),
      priority: TaskPrioritySchema.parse(input.priority ?? "p1"),
      creatorMemberId: input.creatorMemberId,
      requireFinalGate: input.requireFinalGate ?? false,
      capabilityIds: input.capabilityIds ?? existing.capabilityIds,
      preferredAgentId:
        input.preferredAgentId !== undefined
          ? input.preferredAgentId
          : existing.preferredAgentId,
      autoAssign: true,
    });

    this.db
      .prepare(
        "UPDATE discussions SET promoted_task_id = ?, status = 'decided', updated_at = ? WHERE id = ?",
      )
      .run(task.id, Date.now(), existing.id);

    return {
      discussion: this.requireDiscussionById(existing.id),
      task,
    };
  }

  /** 将讨论结论一键注入工作流模板启动研发流水线 */
  promoteToWorkflow(
    discussionId: string,
    input: {
      projectId?: string;
      templateId?: string;
      customStages?: WorkflowStageDef[];
      title?: string;
      goalMd?: string;
      priority?: TaskPriority;
      createdByUserId: string;
      creatorMemberId: string;
    },
  ): { discussion: Discussion } & StartWorkflowRunResult {
    if (!this.workflowService) {
      throw new ServiceError(
        "WorkflowService is not initialized",
        500,
        "INTERNAL_ERROR",
      );
    }
    const existing = this.requireDiscussionById(discussionId);
    const targetProjectId = input.projectId ?? existing.projectId;
    if (!targetProjectId) {
      throw new ServiceError(
        "请先为该讨论选择一个归属项目后再启动工作流",
        400,
        "PROJECT_REQUIRED_FOR_PROMOTE",
      );
    }

    const goalMd =
      input.goalMd?.trim() || this.resolvePromotedGoalMarkdown(existing);
    const started = this.workflowService.startWorkflowRun({
      templateId: input.templateId,
      customStages: input.customStages,
      projectId: targetProjectId,
      title: input.title?.trim() || existing.title,
      goalMd,
      priority: input.priority ?? "p1",
      sourceDiscussionId: existing.id,
      createdByUserId: input.createdByUserId,
      creatorMemberId: input.creatorMemberId,
    });

    return {
      discussion: this.requireDiscussionById(existing.id),
      ...started,
    };
  }

  /** 将方案结论沉淀为可复用的能力包 */
  saveAsCapability(
    discussionId: string,
    input: {
      slug: string;
      name: string;
      description?: string;
      scope?: SkillScope;
      projectId?: string | null;
      category?: CapabilityCategory;
      requiredLocks?: string[];
      contentMd?: string;
    },
  ): Skill {
    const existing = this.requireDiscussionById(discussionId);
    const scope = SkillScopeSchema.parse(input.scope ?? "studio");
    const targetProjectId =
      scope === "project" ? (input.projectId ?? existing.projectId) : null;
    if (scope === "project" && !targetProjectId) {
      throw new ServiceError(
        "项目级能力包必须关联所属项目",
        400,
        "MISSING_PROJECT_ID",
      );
    }

    const contentMd =
      input.contentMd?.trim() || this.resolvePromotedGoalMarkdown(existing);

    return this.skillService.createSkill({
      slug: input.slug.trim(),
      name: input.name.trim(),
      description:
        input.description?.trim() || `沉淀自方案讨论《${existing.title}》`,
      scope,
      projectId: targetProjectId,
      category: CapabilityCategorySchema.parse(input.category ?? "general"),
      requiredLocks: input.requiredLocks ?? [],
      contentMd,
      sourceKind: "manual",
      tags: ["from-discussion"],
    });
  }

  private resolvePromotedGoalMarkdown(discussion: Discussion): string {
    if (discussion.summaryMd.trim()) {
      return discussion.summaryMd.trim();
    }
    const latestAgent = this.db
      .prepare(
        `SELECT body_md FROM discussion_messages
         WHERE discussion_id = ? AND sender_kind = 'agent'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(discussion.id) as { body_md: string } | undefined;
    if (latestAgent?.body_md.trim()) {
      return latestAgent.body_md.trim();
    }
    return discussion.topicMd.trim() || discussion.title;
  }

  private selectRunnerAndPath(
    discussion: Discussion,
    isRunnerOnline: (runnerId: string) => boolean,
  ): { runnerId: string; localPath: string; installedAgents: string[] } | null {
    interface RunnerCandidateRow {
      id: string;
      installed_agents_json: string;
      status: string;
    }

    if (discussion.projectId) {
      const bindings = this.db
        .prepare(
          `SELECT r.id, r.installed_agents_json, b.local_path, b.is_primary
           FROM runner_project_bindings b
           INNER JOIN runners r ON r.id = b.runner_id
           WHERE b.project_id = ? AND b.enabled = 1 AND r.status = 'online'
           ORDER BY b.is_primary DESC, r.id ASC`,
        )
        .all(discussion.projectId) as Array<{
        id: string;
        installed_agents_json: string;
        local_path: string;
        is_primary: number;
      }>;

      const preferred = discussion.runnerId
        ? bindings.find(
            (b) => b.id === discussion.runnerId && isRunnerOnline(b.id),
          )
        : undefined;
      const picked =
        preferred ?? bindings.find((b) => isRunnerOnline(b.id));
      if (picked) {
        return {
          runnerId: picked.id,
          localPath: picked.local_path,
          installedAgents: parseJson<string[]>(
            picked.installed_agents_json,
            [],
          ),
        };
      }
    }

    const runners = this.db
      .prepare("SELECT id, installed_agents_json, status FROM runners WHERE status = 'online' ORDER BY id ASC")
      .all() as RunnerCandidateRow[];
    const preferredRunner = discussion.runnerId
      ? runners.find(
          (r) => r.id === discussion.runnerId && isRunnerOnline(r.id),
        )
      : undefined;
    const pickedRunner =
      preferredRunner ?? runners.find((r) => isRunnerOnline(r.id));
    if (!pickedRunner) {
      return null;
    }
    return {
      runnerId: pickedRunner.id,
      localPath: "__STUDIO_SANDBOX__",
      installedAgents: parseJson<string[]>(
        pickedRunner.installed_agents_json,
        [],
      ),
    };
  }

  private pickDiscussionAgent(
    preferredAgentId: string | null,
    capabilities: ReadonlyArray<Skill>,
    installedAgents: ReadonlyArray<string>,
  ): string | null {
    if (installedAgents.length === 0) {
      return null;
    }
    if (preferredAgentId && installedAgents.includes(preferredAgentId)) {
      return preferredAgentId;
    }
    for (const cap of capabilities) {
      if (
        cap.preferredAgentId &&
        installedAgents.includes(cap.preferredAgentId)
      ) {
        return cap.preferredAgentId;
      }
    }
    for (const candidate of AUTO_DISCUSSION_CLI_PRIORITY) {
      if (installedAgents.includes(candidate)) {
        return candidate;
      }
    }
    return installedAgents[0] ?? null;
  }

  private buildDiscussionPrompt(params: {
    discussion: Discussion;
    capabilities: ReadonlyArray<Skill>;
    latestHumanMessage: string;
    excludeMessageId: string;
    resumingExternal: boolean;
  }): { systemPrompt: string; briefMd: string } {
    const modeRule =
      params.discussion.mode === "readonly_plan"
        ? "【只读方案讨论模式】允许读取仓库源码、配置与资产目录调研现状，严禁修改/写入任何工程代码、资源或提交 Git。请直接给出结构清晰的 Markdown 方案与关键取舍。"
        : "【协同实验模式】允许调研工程并在必要时直接修改本地文件进行方案验证。";

    const capSummaryLines =
      params.capabilities.length > 0
        ? [
            "当前挂载的能力包组合：",
            ...params.capabilities.map(
              (c) => `- **${c.name}** (\`${c.slug}\`): ${c.description || c.contentMd.slice(0, 120)}`,
            ),
          ]
        : ["当前未限定特定能力包，请按资深全栈游戏研发顾问视角给出专业方案。"];

    const outputLanguage = readStudioOutputLanguage(this.db);
    const systemPrompt = [
      `你正在 GameStudio 方案讨论室与制作人实时探讨《${params.discussion.title}》。`,
      modeRule,
      ...capSummaryLines,
      "输出要求：使用标准 Markdown（标题、对比表格、关键文件路径、清单），简洁直接、不输出空泛客套。",
      buildOutputLanguageDirective(outputLanguage, "discussion"),
    ].join("\n\n");

    const sections: string[] = [];
    if (params.resumingExternal) {
      if (params.capabilities.length > 0) {
        sections.push(
          `[当前生效能力包: ${params.capabilities.map((c) => c.name).join(" + ")}]`,
        );
      }
      sections.push(params.latestHumanMessage);
      sections.push(buildOutputLanguageReminder(outputLanguage));
      return { systemPrompt, briefMd: sections.join("\n\n") };
    }

    sections.push(`# 方案讨论：${params.discussion.title}`);
    if (params.discussion.topicMd.trim()) {
      sections.push(`## 初始背景说明\n${params.discussion.topicMd.trim()}`);
    }
    if (params.discussion.summaryMd.trim()) {
      sections.push(`## 当前已确认结论草稿\n${params.discussion.summaryMd.trim()}`);
    }

    const recentRows = this.db
      .prepare(
        `SELECT * FROM discussion_messages
         WHERE discussion_id = ? AND id <> ? AND sender_kind <> 'system'
         ORDER BY created_at DESC, rowid DESC LIMIT 10`,
      )
      .all(params.discussion.id, params.excludeMessageId) as DiscussionMessageRow[];
    if (recentRows.length > 0) {
      const historyLines = recentRows
        .reverse()
        .map(
          (r) =>
            `### ${r.sender_label}\n${r.body_md.slice(0, 1200)}`,
        );
      sections.push(`## 此前讨论记录\n${historyLines.join("\n\n")}`);
    }

    sections.push(`## 制作人最新发言\n${params.latestHumanMessage}`);
    return { systemPrompt, briefMd: sections.join("\n\n") };
  }

  private buildRunnerAttachmentRefs(attachmentIds: ReadonlyArray<string>) {
    if (attachmentIds.length === 0) {
      return [];
    }
    const placeholders = attachmentIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT id, name, mime_type FROM discussion_attachments WHERE id IN (${placeholders})`,
      )
      .all(...attachmentIds) as Array<{
      id: string;
      name: string;
      mime_type: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      mimeType: row.mime_type,
      downloadPath: `/api/runner/discussion-attachments/${row.id}`,
    }));
  }
}
