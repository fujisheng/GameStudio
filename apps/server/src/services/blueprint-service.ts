import crypto from "node:crypto";
import path from "node:path";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  TaskTypeSchema,
  type Discussion,
  type DiscussionAttachment,
  type DiscussionMessage,
  type DiscussionMode,
  type DiscussionStatus,
  type GateType,
  type Project,
  type ServerToRunnerMessage,
  type Task,
  type TaskType,
  type WorkflowRun,
  type WorkflowStageDef,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import type { ServerConfig } from "../config.js";
import type { DiscussionService } from "./discussion-service.js";
import {
  ServiceError,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";
import type { ProjectService } from "./project-service.js";
import { AUTO_WORKER_MEMBER_ID } from "./seed-presets.js";
import type { SkillService } from "./skill-service.js";
import {
  StarterGameGenreSchema,
  STARTER_GAME_GENRES,
  syncBlueprintDocsToWorkspace,
  type StarterGameGenre,
} from "./starter-game-generator.js";
import type { TaskService } from "./task-service.js";
import type { WorkflowService } from "./workflow-service.js";

export const BlueprintStageSchema = z.enum([
  "ideation",
  "concept_review",
  "blueprints",
  "task_plan",
  "executing",
  "review_done",
]);
export type BlueprintStage = z.infer<typeof BlueprintStageSchema>;

export const BlueprintDocKeySchema = z.enum([
  "concept",
  "tech",
  "art",
  "gameplay",
  "qa",
]);
export type BlueprintDocKey = z.infer<typeof BlueprintDocKeySchema>;

export const TaskDisciplineSchema = z.enum([
  "design",
  "tech",
  "art",
  "config",
  "qa",
]);
export type TaskDiscipline = z.infer<typeof TaskDisciplineSchema>;

export const PlannedTaskItemSchema = z.object({
  key: z.string().trim().min(1),
  title: z.string().trim().min(1),
  description: z.string().default(""),
  discipline: TaskDisciplineSchema.default("tech"),
  taskType: TaskTypeSchema.default("code"),
  capabilitySlugs: z.array(z.string().trim().min(1)).default([]),
  dependsOnKeys: z.array(z.string().trim().min(1)).default([]),
  acceptanceCriteria: z.string().default(""),
  requireGate: z.boolean().default(false),
});
export type PlannedTaskItem = z.infer<typeof PlannedTaskItemSchema>;

export const BlueprintRevisionEntrySchema = z.object({
  id: z.string().min(1),
  targetDoc: BlueprintDocKeySchema,
  note: z.string().min(1),
  createdTaskId: z.string().nullable().default(null),
  notifiedRunIds: z.array(z.string()).default([]),
  createdAt: z.number().int(),
});
export type BlueprintRevisionEntry = z.infer<typeof BlueprintRevisionEntrySchema>;

export interface ProjectBlueprint {
  projectId: string;
  stage: BlueprintStage;
  ideaMd: string;
  conceptDocMd: string;
  techDocMd: string;
  artDocMd: string;
  gameplayDocMd: string;
  qaDocMd: string;
  plannedTasks: PlannedTaskItem[];
  revisionHistory: BlueprintRevisionEntry[];
  discussionId: string | null;
  activeWorkflowRunId: string | null;
  pendingAiAction: string | null;
  updatedAt: number;
}

interface BlueprintRow {
  project_id: string;
  stage: string;
  idea_md: string;
  concept_doc_md: string;
  tech_doc_md: string;
  art_doc_md: string;
  gameplay_doc_md: string;
  qa_doc_md: string;
  planned_tasks_json: string;
  revision_history_json: string;
  discussion_id: string | null;
  active_workflow_run_id: string | null;
  pending_ai_action: string | null;
  updated_at: number;
}

export interface UpdateBlueprintInput {
  stage?: BlueprintStage;
  ideaMd?: string;
  conceptDocMd?: string;
  techDocMd?: string;
  artDocMd?: string;
  gameplayDocMd?: string;
  qaDocMd?: string;
  plannedTasks?: PlannedTaskItem[];
  discussionId?: string | null;
  activeWorkflowRunId?: string | null;
  pendingAiAction?: string | null;
}

export interface TriggerDiscussionPromptResult {
  blueprint: ProjectBlueprint;
  humanMessage: DiscussionMessage;
  runnerId: string | null;
  runStart: Extract<ServerToRunnerMessage, { type: "run.start" }> | null;
  agentId: string | null;
  warning: string | null;
}

export interface ReviseMidFlightInput {
  targetDoc: BlueprintDocKey;
  note: string;
  updatedDocMd?: string;
  createRevisionTask?: boolean;
  notifyActiveRuns?: "none" | "queue" | "interrupt";
}

export interface ActiveExecutionRunTarget {
  taskId: string;
  runId: string;
  runnerId: string;
}

export interface BlueprintChatSession {
  sessionId: string;
  projectId: string;
  title: string;
  mode: DiscussionMode;
  status: DiscussionStatus;
  capabilityIds: string[];
  preferredAgentId: string | null;
  runnerId: string | null;
  activeRunId: string | null;
  createdAt: number;
  updatedAt: number;
  messages: DiscussionMessage[];
  attachments: DiscussionAttachment[];
}

export interface UpdateBlueprintChatInput {
  mode?: DiscussionMode;
  capabilityIds?: string[];
  preferredAgentId?: string | null;
  runnerId?: string | null;
}

const DOC_COLUMN_BY_KEY: Readonly<Record<BlueprintDocKey, string>> = {
  concept: "concept_doc_md",
  tech: "tech_doc_md",
  art: "art_doc_md",
  gameplay: "gameplay_doc_md",
  qa: "qa_doc_md",
};

const DOC_TITLE_BY_KEY: Readonly<Record<BlueprintDocKey, string>> = {
  concept: "总概念方案",
  tech: "技术实现方案",
  art: "美术与界面方案",
  gameplay: "玩法与数值设计",
  qa: "QA 测试验收方案",
};

function mapBlueprintRow(row: BlueprintRow): ProjectBlueprint {
  const stage = BlueprintStageSchema.parse(row.stage);
  const rawTasks = parseJson<unknown[]>(row.planned_tasks_json, []);
  const plannedTasks = rawTasks
    .map((item) => PlannedTaskItemSchema.safeParse(item))
    .filter((res): res is { success: true; data: PlannedTaskItem } => res.success)
    .map((res) => res.data);

  const rawRevs = parseJson<unknown[]>(row.revision_history_json, []);
  const revisionHistory = rawRevs
    .map((item) => BlueprintRevisionEntrySchema.safeParse(item))
    .filter(
      (res): res is { success: true; data: BlueprintRevisionEntry } =>
        res.success,
    )
    .map((res) => res.data);

  return {
    projectId: row.project_id,
    stage,
    ideaMd: row.idea_md,
    conceptDocMd: row.concept_doc_md,
    techDocMd: row.tech_doc_md,
    artDocMd: row.art_doc_md,
    gameplayDocMd: row.gameplay_doc_md,
    qaDocMd: row.qa_doc_md,
    plannedTasks,
    revisionHistory,
    discussionId: row.discussion_id,
    activeWorkflowRunId: row.active_workflow_run_id,
    pendingAiAction: row.pending_ai_action,
    updatedAt: row.updated_at,
  };
}

function getStarterGenreFromProject(project: Project): StarterGameGenre {
  const raw = project.settings?.genre;
  const parsed = StarterGameGenreSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  if (project.engineType === "unity") {
    return "tower_defense";
  }
  return "custom";
}

function getArtStyleFromProject(project: Project): string {
  const raw = project.settings?.artStyle;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "明快现代风";
}

function gateTypeForDiscipline(discipline: TaskDiscipline): GateType {
  if (discipline === "design" || discipline === "config") {
    return "design_approval";
  }
  if (discipline === "art") {
    return "art_style_review";
  }
  if (discipline === "qa") {
    return "release_approval";
  }
  return "interactive_review";
}

function defaultCapabilitiesForDiscipline(
  discipline: TaskDiscipline,
  project: Project,
): string[] {
  switch (discipline) {
    case "design":
      return ["game-design-spec"];
    case "config":
      return ["game-config-balance"];
    case "art":
      return ["art-ui-review"];
    case "qa":
      return project.engineType === "unity"
        ? ["unity-compile-verify", "qa-smoke-verify"]
        : ["qa-smoke-verify"];
    case "tech":
      return project.engineType === "unity"
        ? ["gameplay-code-impl", "unity-compile-verify"]
        : ["gameplay-code-impl"];
  }
}

/** 面向零基础创作者的「五阶段全流程游戏蓝图」编排服务 */
export class BlueprintService {
  constructor(
    private readonly db: Database.Database,
    private readonly deps: {
      config: ServerConfig;
      projectService: ProjectService;
      skillService: SkillService;
      taskService: TaskService;
      workflowService: WorkflowService;
      discussionService: DiscussionService;
    },
  ) {}

  private gamesRoot(): string {
    return path.resolve(this.deps.config.dataDir, "games");
  }

  private mirrorDocsToDisk(project: Project, bp: ProjectBlueprint): void {
    const starterWebDir =
      typeof project.settings?.starterWebDir === "string"
        ? project.settings.starterWebDir.trim()
        : "";
    if (!starterWebDir) {
      return;
    }
    const allowedParentRoot =
      typeof project.settings?.workspaceParentDir === "string" &&
      project.settings.workspaceParentDir.trim()
        ? path.resolve(project.settings.workspaceParentDir.trim())
        : this.gamesRoot();
    syncBlueprintDocsToWorkspace(starterWebDir, allowedParentRoot, {
      conceptDocMd: bp.conceptDocMd,
      techDocMd: bp.techDocMd,
      artDocMd: bp.artDocMd,
      gameplayDocMd: bp.gameplayDocMd,
      qaDocMd: bp.qaDocMd,
    });
  }

  private pickExistingCapabilityIds(preferredIds: string[]): string[] {
    if (preferredIds.length === 0) {
      return [];
    }
    return this.deps.skillService
      .getSkillsByIds(preferredIds)
      .map((s) => s.id);
  }

  private ensurePrimaryDiscussion(
    project: Project,
    currentDiscussionId: string | null,
    ideaMd: string,
    actorUserId?: string | null,
  ): Discussion {
    if (currentDiscussionId) {
      const existing =
        this.deps.discussionService.getDiscussionById(currentDiscussionId);
      if (existing) {
        return existing;
      }
    }
    const existingForProject = this.deps.discussionService.listDiscussions({
      projectId: project.id,
      status: "open",
    })[0];
    if (existingForProject) {
      return existingForProject;
    }

    const defaultCaps = this.pickExistingCapabilityIds([
      "cap-game-design-spec",
      "cap-gameplay-code-impl",
    ]);
    return this.deps.discussionService.createDiscussion({
      projectId: project.id,
      title: `${project.name} · 创作对话`,
      topicMd: ideaMd || project.description || `${project.name} 核心玩法与迭代计划`,
      summaryMd: ideaMd ? `## 游戏灵感\n${ideaMd}` : "",
      mode: project.engineType === "web" ? "editable" : "readonly_plan",
      capabilityIds: defaultCaps,
      createdByUserId: actorUserId ?? null,
    });
  }

  getBlueprint(projectId: string): ProjectBlueprint | null {
    const row = this.db
      .prepare("SELECT * FROM project_blueprints WHERE project_id = ? LIMIT 1")
      .get(projectId) as BlueprintRow | undefined;
    return row ? mapBlueprintRow(row) : null;
  }

  clearPendingActionByDiscussionId(discussionId: string): void {
    this.db
      .prepare(
        "UPDATE project_blueprints SET pending_ai_action = NULL, updated_at = ? WHERE discussion_id = ? AND pending_ai_action IS NOT NULL",
      )
      .run(Date.now(), discussionId);
  }

  private mapDiscussionDetailToBlueprintChat(
    projectId: string,
    detail: {
      discussion: Discussion;
      messages: DiscussionMessage[];
      attachments: DiscussionAttachment[];
    },
  ): BlueprintChatSession {
    return {
      sessionId: detail.discussion.id,
      projectId,
      title: detail.discussion.title,
      mode: detail.discussion.mode,
      status: detail.discussion.status,
      capabilityIds: detail.discussion.capabilityIds,
      preferredAgentId: detail.discussion.preferredAgentId,
      runnerId: detail.discussion.runnerId,
      activeRunId: detail.discussion.activeRunId,
      createdAt: detail.discussion.createdAt,
      updatedAt: detail.discussion.updatedAt,
      messages: detail.messages,
      attachments: detail.attachments,
    };
  }

  getBlueprintChat(
    projectId: string,
    actorUserId?: string | null,
  ): { blueprint: ProjectBlueprint; chat: BlueprintChatSession } {
    const blueprint = this.getOrCreateBlueprint(projectId, actorUserId);
    const detail = this.deps.discussionService.getDiscussionDetail(
      blueprint.discussionId!,
    );
    return {
      blueprint,
      chat: this.mapDiscussionDetailToBlueprintChat(projectId, detail),
    };
  }

  getActiveChatRun(
    projectId: string,
    actorUserId?: string | null,
  ): {
    blueprint: ProjectBlueprint;
    sessionId: string;
    activeRunId: string | null;
  } {
    const blueprint = this.getOrCreateBlueprint(projectId, actorUserId);
    const sessionId = blueprint.discussionId!;
    const disc = this.deps.discussionService.getDiscussionById(sessionId);
    return {
      blueprint,
      sessionId,
      activeRunId: disc?.activeRunId ?? null,
    };
  }

  updateBlueprintChat(
    projectId: string,
    patch: UpdateBlueprintChatInput,
    actorUserId?: string | null,
  ): { blueprint: ProjectBlueprint; chat: BlueprintChatSession } {
    const blueprint = this.getOrCreateBlueprint(projectId, actorUserId);
    this.deps.discussionService.updateDiscussion(blueprint.discussionId!, patch);
    return this.getBlueprintChat(projectId, actorUserId);
  }

  sendBlueprintChatMessage(params: {
    projectId: string;
    user: AuthUser;
    bodyMd: string;
    attachmentIds?: string[];
    capabilityIds?: string[];
    preferredAgentId?: string | null;
    mode?: DiscussionMode;
    runnerId?: string | null;
    isRunnerOnline: (runnerId: string) => boolean;
  }): TriggerDiscussionPromptResult & {
    sessionId: string;
    chat: BlueprintChatSession;
  } {
    const blueprint = this.getOrCreateBlueprint(
      params.projectId,
      params.user.id,
    );
    const sessionId = blueprint.discussionId!;
    const prepared = this.deps.discussionService.prepareHumanTurnAndRunStart({
      discussionId: sessionId,
      user: params.user,
      bodyMd: params.bodyMd,
      attachmentIds: params.attachmentIds,
      capabilityIds: params.capabilityIds,
      preferredAgentId: params.preferredAgentId,
      mode: params.mode,
      runnerId: params.runnerId,
      isRunnerOnline: params.isRunnerOnline,
    });
    const detail = this.deps.discussionService.getDiscussionDetail(sessionId);
    return {
      blueprint,
      sessionId,
      chat: this.mapDiscussionDetailToBlueprintChat(params.projectId, detail),
      humanMessage: prepared.humanMessage,
      runnerId: prepared.runnerId,
      runStart: prepared.runStart,
      agentId: prepared.agentId,
      warning: prepared.warning,
    };
  }

  async saveBlueprintAttachmentStream(
    projectId: string,
    uploadedByUserId: string | null,
    fileName: string,
    mimeType: string,
    fileStream: NodeJS.ReadableStream & { truncated?: boolean },
  ): Promise<DiscussionAttachment> {
    const blueprint = this.getOrCreateBlueprint(projectId, uploadedByUserId);
    return this.deps.discussionService.saveAttachmentStream(
      blueprint.discussionId!,
      uploadedByUserId,
      fileName,
      mimeType,
      fileStream,
    );
  }

  getBlueprintAttachmentFile(
    projectId: string,
    attachmentId: string,
    actorUserId?: string | null,
  ): { attachment: DiscussionAttachment; absPath: string } {
    const blueprint = this.getOrCreateBlueprint(projectId, actorUserId);
    const resolved = this.deps.discussionService.getAttachmentFile(attachmentId);
    if (resolved.attachment.discussionId !== blueprint.discussionId) {
      throw new ServiceError(
        "Attachment does not belong to project blueprint",
        404,
        "ATTACHMENT_NOT_FOUND",
      );
    }
    return resolved;
  }

  getActiveExecutionRuns(projectId: string): ActiveExecutionRunTarget[] {
    const rows = this.db
      .prepare(
        `SELECT tr.id AS run_id, tr.task_id AS task_id, tr.runner_id AS runner_id
         FROM task_runs tr
         WHERE tr.project_id = ?
           AND tr.run_kind = 'execution'
           AND tr.status IN ('starting', 'running', 'waiting_input')`,
      )
      .all(projectId) as Array<{
      run_id: string;
      task_id: string;
      runner_id: string;
    }>;
    return rows.map((r) => ({
      runId: r.run_id,
      taskId: r.task_id,
      runnerId: r.runner_id,
    }));
  }

  /** 获取（若无则懒初始化）项目五阶段研发蓝图，并在工作流全部完成时自动推进到验收阶段 */
  getOrCreateBlueprint(
    projectId: string,
    actorUserId?: string | null,
  ): ProjectBlueprint {
    const project = this.deps.projectService.requireProjectById(projectId);
    const existingRow = this.db
      .prepare("SELECT * FROM project_blueprints WHERE project_id = ? LIMIT 1")
      .get(projectId) as BlueprintRow | undefined;

    if (!existingRow) {
      const now = Date.now();
      const ideaMd = (
        typeof project.settings?.starterIdea === "string"
          ? project.settings.starterIdea
          : project.description
      ).trim();
      const discussion = this.ensurePrimaryDiscussion(
        project,
        null,
        ideaMd,
        actorUserId,
      );
      const conceptDocMd = ideaMd
        ? this.buildBaselineConceptDoc(project, ideaMd)
        : "";
      const initialStage: BlueprintStage = ideaMd ? "concept_review" : "ideation";

      this.db
        .prepare(
          `INSERT INTO project_blueprints (
             project_id, stage, idea_md, concept_doc_md, tech_doc_md,
             art_doc_md, gameplay_doc_md, qa_doc_md, planned_tasks_json,
             revision_history_json, discussion_id, active_workflow_run_id,
             pending_ai_action, updated_at
           )
           VALUES (?, ?, ?, ?, '', '', '', '', '[]', '[]', ?, NULL, NULL, ?)`,
        )
        .run(
          projectId,
          initialStage,
          ideaMd,
          conceptDocMd,
          discussion.id,
          now,
        );

      const created = this.getBlueprint(projectId)!;
      this.mirrorDocsToDisk(project, created);
      return created;
    }

    let bp = mapBlueprintRow(existingRow);

    if (!bp.discussionId) {
      const disc = this.ensurePrimaryDiscussion(
        project,
        null,
        bp.ideaMd,
        actorUserId,
      );
      const now = Date.now();
      this.db
        .prepare(
          "UPDATE project_blueprints SET discussion_id = ?, updated_at = ? WHERE project_id = ?",
        )
        .run(disc.id, now, projectId);
      bp = { ...bp, discussionId: disc.id, updatedAt: now };
    }

    // 执行阶段的自动化完工收口检测
    if (bp.stage === "executing" && bp.activeWorkflowRunId) {
      const wfRow = this.db
        .prepare(
          "SELECT status, epic_task_id FROM workflow_runs WHERE id = ? LIMIT 1",
        )
        .get(bp.activeWorkflowRunId) as
        | { status: string; epic_task_id: string }
        | undefined;
      if (wfRow) {
        const epic = this.deps.taskService.getTaskById(wfRow.epic_task_id);
        const subtasks = this.deps.taskService.listSubtasks(wfRow.epic_task_id);
        const allSubtasksDone =
          subtasks.length > 0 && subtasks.every((t) => t.status === "done");
        if (
          wfRow.status === "completed" ||
          epic?.status === "done" ||
          allSubtasksDone
        ) {
          const now = Date.now();
          this.db
            .prepare(
              "UPDATE project_blueprints SET stage = 'review_done', updated_at = ? WHERE project_id = ?",
            )
            .run(now, projectId);
          bp = { ...bp, stage: "review_done", updatedAt: now };
        }
      }
    }

    return bp;
  }

  /** 更新蓝图任意文档、阶段或任务表 */
  updateBlueprint(
    projectId: string,
    patch: UpdateBlueprintInput,
  ): ProjectBlueprint {
    const project = this.deps.projectService.requireProjectById(projectId);
    const current = this.getOrCreateBlueprint(projectId);

    const nextStage =
      patch.stage !== undefined
        ? BlueprintStageSchema.parse(patch.stage)
        : current.stage;
    const nextTasks =
      patch.plannedTasks !== undefined
        ? patch.plannedTasks.map((t, idx) =>
            parseWithSchema(
              PlannedTaskItemSchema,
              {
                ...t,
                key: t.key?.trim() || `step-${idx + 1}`,
              },
              "INVALID_PLANNED_TASK",
            ),
          )
        : current.plannedTasks;

    if (patch.discussionId) {
      this.deps.discussionService.requireDiscussionById(patch.discussionId);
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE project_blueprints
         SET stage = ?,
             idea_md = ?,
             concept_doc_md = ?,
             tech_doc_md = ?,
             art_doc_md = ?,
             gameplay_doc_md = ?,
             qa_doc_md = ?,
             planned_tasks_json = ?,
             discussion_id = ?,
             active_workflow_run_id = ?,
             pending_ai_action = ?,
             updated_at = ?
         WHERE project_id = ?`,
      )
      .run(
        nextStage,
        patch.ideaMd ?? current.ideaMd,
        patch.conceptDocMd ?? current.conceptDocMd,
        patch.techDocMd ?? current.techDocMd,
        patch.artDocMd ?? current.artDocMd,
        patch.gameplayDocMd ?? current.gameplayDocMd,
        patch.qaDocMd ?? current.qaDocMd,
        stringifyJson(nextTasks),
        patch.discussionId !== undefined
          ? patch.discussionId
          : current.discussionId,
        patch.activeWorkflowRunId !== undefined
          ? patch.activeWorkflowRunId
          : current.activeWorkflowRunId,
        patch.pendingAiAction !== undefined
          ? patch.pendingAiAction
          : current.pendingAiAction,
        now,
        projectId,
      );

    const updated = this.getOrCreateBlueprint(projectId);
    this.mirrorDocsToDisk(project, updated);
    return updated;
  }

  buildBaselineConceptDoc(project: Project, idea: string): string {
    const genre = getStarterGenreFromProject(project);
    const meta = STARTER_GAME_GENRES[genre];
    const artStyle = getArtStyleFromProject(project);
    const cleanIdea = idea.trim() || project.description || project.name;
    return [
      `# 《${project.name}》游戏概念与调研总方案`,
      "",
      "## 1. 一句话定位与核心体验",
      `- **游戏类型**：${meta.label}`,
      `- **视觉氛围**：${artStyle}`,
      `- **核心创意**：${cleanIdea}`,
      `- **目标乐趣**：让玩家在进入游戏 15 秒内理解操作，通过清晰的正反馈循环（操作 -> 即时表现 -> 成长/通关）获得爽感。`,
      "",
      "## 2. 同类竞品调研要点",
      `- 参考同类${meta.shortLabel}佳作的核心节奏：**低门槛上手 + 渐进式难度曲线 + 明确的局内反馈**。`,
      `- 避免前期文本过多和无效等待，优先把最抓人的核心玩法做成第一版可交互原型。`,
      "",
      "## 3. 本版核心范围（MVP 必做清单）",
      `1. **核心机制**：${meta.defaultMechanicSummary}，并融入「${cleanIdea.slice(0, 60)}」特色设计。`,
      "2. **基础视觉与音效反馈**：明确区分可交互元素、主角/敌方状态与受击/得分反馈。",
      "3. **完整闭环**：开局指引 → 局内战斗/挑战 → 结算/重开按钮。",
    ].join("\n");
  }

  buildBaselineSpecialtyDocs(
    project: Project,
    conceptDocMd: string,
  ): {
    techDocMd: string;
    artDocMd: string;
    gameplayDocMd: string;
    qaDocMd: string;
  } {
    const isWeb = project.engineType === "web";
    const artStyle = getArtStyleFromProject(project);
    const conceptHint = conceptDocMd.trim().split("\n").slice(0, 8).join("\n");

    const techDocMd = isWeb
      ? [
          `# 《${project.name}》技术实现方案`,
          "",
          "## 1. 运行架构与文件结构",
          "- 采用自包含 HTML5 + Canvas + 原生 JS 状态机实现（零外部构建依赖），主入口为 `index.html`。",
          "- 模块划分为：核心状态 (`state`)、逻辑更新 (`update`)、画布渲染 (`render`)、输入与界面控制 (`controls`)。",
          "",
          "## 2. 关键技术点与沙箱兼容",
          "- 遵守严格浏览器沙箱规范：所有样式与脚本内联在工程目录中，不访问外部网络 CDN。",
          "- 保证窗口自适应缩放，鼠标/触控点击坐标准确换算为画布坐标系。",
          "",
          "## 3. 依据的总方案背景",
          conceptHint,
        ].join("\n")
      : [
          `# 《${project.name}》技术实现方案`,
          "",
          `## 1. 引擎架构（${project.engineType.toUpperCase()}）`,
          "- 严格遵循仓库现有 `AGENTS.md` 与目录分层，复用既有模块、事件总线与配置导表链路。",
          "- 改动隔离到独立 feature/worktree 或受资源锁保护的串行阶段，确保编译零报错。",
          "",
          "## 2. 数据驱动与边界兜底",
          "- 核心参数抽离到配置表或 Scriptable/JSON 数据源，避免硬编码魔数。",
          "- 为空引用、异常状态切换与边界输入提供防御检查与清理。",
        ].join("\n");

    const artDocMd = [
      `# 《${project.name}》美术与界面方案`,
      "",
      `## 1. 总体风格定调（${artStyle}）`,
      "- 主视觉保持高对比度：背景沉稳不抢戏，主角、敌方单位、交互按钮与伤害数字一眼可辨。",
      "",
      "## 2. UI 排版与视觉层级",
      "- **顶部 HUD**：仅保留生命、资源/金币、当前波次/分数 3~4 个关键信息。",
      "- **操作区**：核心按钮居中或底部置顶高亮，明确展示快捷键与费用。",
      "",
      "## 3. 特效与微反馈",
      "- 加入命中闪烁、状态颜色标记（例如减速冰蓝/灼烧橙红）、粒子或浮字提示，提升打击感与可玩性。",
    ].join("\n");

    const gameplayDocMd = [
      `# 《${project.name}》玩法与数值设计`,
      "",
      "## 1. 核心循环（Core Loop）",
      "1. 玩家观察局势 → 做出策略选择（建造/走位/出牌/匹配）。",
      "2. 触发实时战斗或连锁效果 → 击杀/消除获得资源奖励。",
      "3. 利用资源升级或扩充能力 → 应对更高强度波次或关卡。",
      "",
      "## 2. 初始数值基线",
      "- **前期破冰阶段（0~30秒）**：确保初始资源足够立刻体验 2 次以上核心操作，挫败感为 0。",
      "- **成长阶段**：每次升级/建造都能带来肉眼可见的战力跃迁或视觉变化。",
      "- **失败保护**：支持随时一键重新挑战，保留爽快重试节奏。",
    ].join("\n");

    const qaDocMd = [
      `# 《${project.name}》QA 测试验收方案`,
      "",
      "## 1. 核心冒烟测试清单",
      "- [ ] 入口正常加载，无控制台 JS/引擎红字报错、无白屏或资源缺失。",
      "- [ ] 玩家关键操作（点击/移动/建造/出牌）响应灵敏且坐标准确。",
      "- [ ] 胜负判定与「重新开始」闭环完整，重开后状态彻底清零无残留。",
      "- [ ] 连续快速点击、边界操作不会导致卡死或数值变为 NaN/负数溢出。",
      "",
      "## 2. 体验验收标准",
      "- 让零经验创作者打开预览后，无需阅读说明书即可在 15 秒内完成第一轮有效操作。",
    ].join("\n");

    return { techDocMd, artDocMd, gameplayDocMd, qaDocMd };
  }

  buildBaselineTaskPlan(
    project: Project,
    bp: ProjectBlueprint,
  ): PlannedTaskItem[] {
    const isWeb = project.engineType === "web";
    const items: PlannedTaskItem[] = [
      {
        key: "gameplay-core",
        title: "细化核心玩法逻辑与局内数值",
        description: `根据玩法与策划案落实《${project.name}》的核心机制、数值成长与操作规则。\n\n关键背景：${bp.ideaMd || project.description}`,
        discipline: isWeb ? "tech" : "config",
        taskType: isWeb ? "code" : "config",
        capabilitySlugs: isWeb
          ? ["game-design-spec", "gameplay-code-impl"]
          : ["game-design-spec", "game-config-balance"],
        dependsOnKeys: [],
        acceptanceCriteria: "核心玩法闭环可顺畅体验，初始参数合理且无报错。",
        requireGate: false,
      },
      {
        key: "art-ui-polish",
        title: "制作画面表现、HUD 与交互反馈",
        description: "按照美术与界面方案升级主画布视觉配色、HUD 状态条、受击/得分反馈与操作提示。",
        discipline: "art",
        taskType: isWeb ? "code" : "art",
        capabilitySlugs: isWeb
          ? ["art-ui-review", "gameplay-code-impl"]
          : ["art-ui-review"],
        dependsOnKeys: ["gameplay-core"],
        acceptanceCriteria: "界面清爽直观，状态与反馈清晰可见，无文字重叠或遮挡。",
        requireGate: false,
      },
      {
        key: "qa-final-verify",
        title: "全流程试玩测试与最终效果验收",
        description:
          "按 QA 验收方案逐项回归测试，修复边界问题；若是网页原型请确保 index.html 正常运行，若是引擎项目请完成刷新编译检查并上传效果图/试玩包供制作人拍板。",
        discipline: "qa",
        taskType: "qa",
        capabilitySlugs: defaultCapabilitiesForDiscipline("qa", project),
        dependsOnKeys: ["art-ui-polish"],
        acceptanceCriteria: "零红字报错，核心操作、胜负与重开全闭环通过。",
        requireGate: !isWeb,
      },
    ];
    return items;
  }

  /** 步骤①：基于创作者的一句话想法，由 AI 调研并输出结构化总概念方案 */
  startConceptResearch(params: {
    projectId: string;
    user: AuthUser;
    idea?: string;
    runnerId?: string | null;
    isRunnerOnline: (runnerId: string) => boolean;
  }): TriggerDiscussionPromptResult {
    const project = this.deps.projectService.requireProjectById(params.projectId);
    let bp = this.getOrCreateBlueprint(params.projectId, params.user.id);
    const idea = (params.idea ?? "").trim() || bp.ideaMd || project.description || project.name;
    const conceptBaseline = bp.conceptDocMd.trim()
      ? bp.conceptDocMd
      : this.buildBaselineConceptDoc(project, idea);

    bp = this.updateBlueprint(params.projectId, {
      stage: "concept_review",
      ideaMd: idea,
      conceptDocMd: conceptBaseline,
      pendingAiAction: "concept",
    });

    const discId = bp.discussionId!;
    const capIds = this.pickExistingCapabilityIds(["cap-game-design-spec"]);

    const promptBody = [
      `请作为我的首席游戏策划，为《${project.name}》做轻量竞品调研并撰写清晰的**游戏总方案**。`,
      "",
      `- **我的想法**：${idea}`,
      `- **当前项目类型**：${project.engineType === "web" ? "网页即时可玩原型（index.html）" : project.engineType}`,
      "",
      "请先用简洁大白话调研总结核心亮点，然后输出完整清晰的 Markdown 总方案，包含：",
      "1. 核心玩法循环（玩家进来第一分钟做什么、爽点在哪）",
      "2. 特色系统与创新机制",
      "3. 本轮 MVP 实现范围（哪些先做、哪些以后再加）",
      "4. 给零基础创作者的互动反馈建议",
    ].join("\n");

    const prepared = this.deps.discussionService.prepareHumanTurnAndRunStart({
      discussionId: discId,
      user: params.user,
      bodyMd: promptBody,
      capabilityIds: capIds.length > 0 ? capIds : undefined,
      mode: project.engineType === "web" ? "editable" : "readonly_plan",
      runnerId: params.runnerId ?? undefined,
      isRunnerOnline: params.isRunnerOnline,
    });

    if (!prepared.runStart) {
      this.updateBlueprint(params.projectId, { pendingAiAction: null });
      bp = this.getOrCreateBlueprint(params.projectId);
    } else {
      bp = this.getOrCreateBlueprint(params.projectId);
    }

    return {
      blueprint: bp,
      humanMessage: prepared.humanMessage,
      runnerId: prepared.runnerId,
      runStart: prepared.runStart,
      agentId: prepared.agentId,
      warning: prepared.warning,
    };
  }

  /** 步骤②：确认总方案后，细化为技术/美术/玩法/QA 四份专项方案 */
  generateSpecialtySpecs(params: {
    projectId: string;
    user: AuthUser;
    target?: "all" | "tech" | "art" | "gameplay" | "qa";
    customNote?: string;
    runnerId?: string | null;
    isRunnerOnline: (runnerId: string) => boolean;
  }): TriggerDiscussionPromptResult {
    const project = this.deps.projectService.requireProjectById(params.projectId);
    let bp = this.getOrCreateBlueprint(params.projectId, params.user.id);
    const concept =
      bp.conceptDocMd.trim() ||
      this.buildBaselineConceptDoc(project, bp.ideaMd || project.description);
    const baselineSpecs = this.buildBaselineSpecialtyDocs(project, concept);

    const target = params.target ?? "all";
    const pendingTag = target === "all" ? "specs" : `spec:${target}`;

    bp = this.updateBlueprint(params.projectId, {
      stage: "blueprints",
      conceptDocMd: concept,
      techDocMd: bp.techDocMd.trim() || baselineSpecs.techDocMd,
      artDocMd: bp.artDocMd.trim() || baselineSpecs.artDocMd,
      gameplayDocMd: bp.gameplayDocMd.trim() || baselineSpecs.gameplayDocMd,
      qaDocMd: bp.qaDocMd.trim() || baselineSpecs.qaDocMd,
      pendingAiAction: pendingTag,
    });

    const capIds = this.pickExistingCapabilityIds([
      "cap-game-design-spec",
      "cap-gameplay-code-impl",
      "cap-art-ui-review",
      "cap-qa-smoke-verify",
    ]);

    const extraNote = params.customNote?.trim()
      ? `\n\n创作者补充要求：${params.customNote.trim()}`
      : "";

    const promptBody =
      target === "all"
        ? [
            `我已确认《${project.name}》总方案！请帮我把方案拆细为 **技术、美术、玩法数值、QA 验收** 四份专项方案。`,
            "",
            "### 已确认的总方案：",
            concept,
            extraNote,
            "",
            "请严格按照以下分隔符输出四段（每段使用直观易懂的 Markdown）：",
            "===DOC:tech===",
            "(技术实现方案：文件结构、状态机与关键技术保障)",
            "===DOC:art===",
            "(美术与界面方案：视觉风格、配色层级、HUD 与反馈效果)",
            "===DOC:gameplay===",
            "(玩法与数值设计：核心循环、成长数值与节奏参数)",
            "===DOC:qa===",
            "(QA 验收方案：试玩检验清单与交互边界检查)",
          ].join("\n")
        : [
            `请基于《${project.name}》当前总方案，重点重写/完善 **${DOC_TITLE_BY_KEY[target]}**。`,
            "",
            "### 已确认的总方案：",
            concept,
            extraNote,
            "",
            `请以 \`===DOC:${target}===\` 开头输出完整更新后的 Markdown 方案。`,
          ].join("\n");

    const prepared = this.deps.discussionService.prepareHumanTurnAndRunStart({
      discussionId: bp.discussionId!,
      user: params.user,
      bodyMd: promptBody,
      capabilityIds: capIds.length > 0 ? capIds : undefined,
      mode: "readonly_plan",
      runnerId: params.runnerId ?? undefined,
      isRunnerOnline: params.isRunnerOnline,
    });

    if (!prepared.runStart) {
      this.updateBlueprint(params.projectId, { pendingAiAction: null });
    }
    bp = this.getOrCreateBlueprint(params.projectId);

    return {
      blueprint: bp,
      humanMessage: prepared.humanMessage,
      runnerId: prepared.runnerId,
      runStart: prepared.runStart,
      agentId: prepared.agentId,
      warning: prepared.warning,
    };
  }

  /** 步骤③：根据专项方案细化为可编辑、有依赖顺序的自动化任务表 */
  generateTaskPlan(params: {
    projectId: string;
    user: AuthUser;
    customNote?: string;
    runnerId?: string | null;
    isRunnerOnline: (runnerId: string) => boolean;
  }): TriggerDiscussionPromptResult {
    const project = this.deps.projectService.requireProjectById(params.projectId);
    let bp = this.getOrCreateBlueprint(params.projectId, params.user.id);
    const baselineTasks =
      bp.plannedTasks.length > 0
        ? bp.plannedTasks
        : this.buildBaselineTaskPlan(project, bp);

    bp = this.updateBlueprint(params.projectId, {
      stage: "task_plan",
      plannedTasks: baselineTasks,
      pendingAiAction: "tasks",
    });

    const extraNote = params.customNote?.trim()
      ? `\n补充安排要求：${params.customNote.trim()}`
      : "";

    const promptBody = [
      `专项方案已确认！请帮我把《${project.name}》的所有方案细化拆解成 **可执行任务表**，便于后续 Agent 逐项自动完成。`,
      "",
      `- 技术方案摘要：${bp.techDocMd.slice(0, 600)}`,
      `- 美术方案摘要：${bp.artDocMd.slice(0, 500)}`,
      `- 玩法数值摘要：${bp.gameplayDocMd.slice(0, 500)}`,
      `- QA 方案摘要：${bp.qaDocMd.slice(0, 400)}`,
      extraNote,
      "",
      "请先用几句话说明分工顺序，然后在最后用 `===TASKS_JSON===` 标记输出合法 JSON 数组，每项包含字段：",
      '`[{"key":"step-1","title":"任务名","description":"具体实施细节","discipline":"tech|art|design|config|qa","taskType":"code|art|design|config|qa","capabilitySlugs":["gameplay-code-impl"],"dependsOnKeys":[],"acceptanceCriteria":"验收点","requireGate":false}]`',
    ].join("\n");

    const prepared = this.deps.discussionService.prepareHumanTurnAndRunStart({
      discussionId: bp.discussionId!,
      user: params.user,
      bodyMd: promptBody,
      mode: "readonly_plan",
      runnerId: params.runnerId ?? undefined,
      isRunnerOnline: params.isRunnerOnline,
    });

    if (!prepared.runStart) {
      this.updateBlueprint(params.projectId, { pendingAiAction: null });
    }
    bp = this.getOrCreateBlueprint(params.projectId);

    return {
      blueprint: bp,
      humanMessage: prepared.humanMessage,
      runnerId: prepared.runnerId,
      runStart: prepared.runStart,
      agentId: prepared.agentId,
      warning: prepared.warning,
    };
  }

  /** 将讨论中 AI 返回的结构化方案或任务表自动解析写回 project_blueprints */
  applyDiscussionReplyToBlueprint(
    discussionId: string,
    bodyMd: string,
  ): ProjectBlueprint | null {
    const row = this.db
      .prepare(
        "SELECT * FROM project_blueprints WHERE discussion_id = ? LIMIT 1",
      )
      .get(discussionId) as BlueprintRow | undefined;
    if (!row || !row.pending_ai_action || !bodyMd.trim()) {
      return null;
    }

    const bp = mapBlueprintRow(row);
    const pending = bp.pendingAiAction ?? "";
    const trimmed = bodyMd.trim();

    if (pending === "concept") {
      const updated = this.updateBlueprint(bp.projectId, {
        stage: "concept_review",
        conceptDocMd: trimmed,
        pendingAiAction: null,
      });
      this.deps.discussionService.updateDiscussion(discussionId, {
        summaryMd: trimmed,
      });
      return updated;
    }

    if (pending === "specs") {
      const parsed = this.parseSpecialtySections(trimmed);
      return this.updateBlueprint(bp.projectId, {
        stage: "blueprints",
        techDocMd: parsed.tech ?? bp.techDocMd,
        artDocMd: parsed.art ?? bp.artDocMd,
        gameplayDocMd: parsed.gameplay ?? bp.gameplayDocMd,
        qaDocMd: parsed.qa ?? bp.qaDocMd,
        pendingAiAction: null,
      });
    }

    if (pending.startsWith("spec:")) {
      const key = pending.slice("spec:".length) as BlueprintDocKey;
      const single =
        this.extractSingleDocSection(trimmed, key) ?? trimmed;
      const patch: UpdateBlueprintInput = {
        stage: "blueprints",
        pendingAiAction: null,
      };
      if (key === "tech") patch.techDocMd = single;
      else if (key === "art") patch.artDocMd = single;
      else if (key === "gameplay") patch.gameplayDocMd = single;
      else if (key === "qa") patch.qaDocMd = single;
      else patch.conceptDocMd = single;
      return this.updateBlueprint(bp.projectId, patch);
    }

    if (pending === "tasks") {
      const parsedTasks = this.parseTasksJson(trimmed);
      return this.updateBlueprint(bp.projectId, {
        stage: "task_plan",
        plannedTasks: parsedTasks ?? bp.plannedTasks,
        pendingAiAction: null,
      });
    }

    return null;
  }

  private extractSingleDocSection(
    raw: string,
    key: BlueprintDocKey,
  ): string | null {
    const marker = `===DOC:${key}===`;
    const start = raw.indexOf(marker);
    if (start < 0) {
      return null;
    }
    const after = raw.slice(start + marker.length);
    const nextMatch = /===DOC:[a-z]+===/i.exec(after);
    const slice = nextMatch ? after.slice(0, nextMatch.index) : after;
    const cleaned = slice.trim();
    return cleaned || null;
  }

  private parseSpecialtySections(raw: string): {
    tech?: string;
    art?: string;
    gameplay?: string;
    qa?: string;
  } {
    const tech = this.extractSingleDocSection(raw, "tech") ?? undefined;
    const art = this.extractSingleDocSection(raw, "art") ?? undefined;
    const gameplay = this.extractSingleDocSection(raw, "gameplay") ?? undefined;
    const qa = this.extractSingleDocSection(raw, "qa") ?? undefined;
    if (tech || art || gameplay || qa) {
      return { tech, art, gameplay, qa };
    }
    return {};
  }

  private parseTasksJson(raw: string): PlannedTaskItem[] | null {
    let jsonCandidate: string | null = null;
    const markerIdx = raw.indexOf("===TASKS_JSON===");
    if (markerIdx >= 0) {
      const after = raw.slice(markerIdx + "===TASKS_JSON===".length).trim();
      const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(after);
      jsonCandidate = fenceMatch ? fenceMatch[1]!.trim() : after;
    } else {
      const arrayFence = /```(?:json)?\s*(\[\s*\{[\s\S]*?\}\s*\])\s*```/i.exec(
        raw,
      );
      if (arrayFence) {
        jsonCandidate = arrayFence[1]!.trim();
      }
    }
    if (!jsonCandidate) {
      return null;
    }
    const bracketStart = jsonCandidate.indexOf("[");
    const bracketEnd = jsonCandidate.lastIndexOf("]");
    if (bracketStart < 0 || bracketEnd <= bracketStart) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        jsonCandidate.slice(bracketStart, bracketEnd + 1),
      ) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return null;
      }
      const normalized = parsed
        .map((item, idx) =>
          PlannedTaskItemSchema.safeParse({
            ...(typeof item === "object" && item !== null ? item : {}),
            key:
              typeof (item as Record<string, unknown>)?.key === "string" &&
              ((item as Record<string, unknown>).key as string).trim()
                ? (item as Record<string, unknown>).key
                : `step-${idx + 1}`,
          }),
        )
        .filter((res): res is { success: true; data: PlannedTaskItem } =>
          res.success,
        )
        .map((res) => res.data);
      return normalized.length > 0 ? normalized : null;
    } catch {
      return null;
    }
  }

  /** 步骤④：把确认好的任务表正式启动成 Epic + DAG 流水线，交由 Agent 自动执行 */
  launchExecutionFromPlan(params: {
    projectId: string;
    creatorMemberId: string;
    actorUserId?: string | null;
  }): {
    blueprint: ProjectBlueprint;
    workflowRun: WorkflowRun;
    epicTask: Task;
    stageTasks: Task[];
  } {
    const project = this.deps.projectService.requireProjectById(params.projectId);
    let bp = this.getOrCreateBlueprint(params.projectId, params.actorUserId);
    const items =
      bp.plannedTasks.length > 0
        ? bp.plannedTasks
        : this.buildBaselineTaskPlan(project, bp);

    const customStages: WorkflowStageDef[] = items.map((item) => {
      const refDoc =
        item.discipline === "art"
          ? bp.artDocMd
          : item.discipline === "qa"
            ? bp.qaDocMd
            : item.discipline === "design" || item.discipline === "config"
              ? bp.gameplayDocMd
              : bp.techDocMd;

      const stageParts = [
        item.description.trim(),
        item.acceptanceCriteria.trim()
          ? `\n### 验收标准\n${item.acceptanceCriteria.trim()}`
          : "",
        refDoc.trim()
          ? `\n### 参考专项方案节选\n${refDoc.trim().slice(0, 1400)}`
          : "",
      ].filter(Boolean);

      return {
        key: item.key,
        name: item.title,
        descriptionTemplate: stageParts.join("\n"),
        taskType: item.taskType as TaskType,
        capabilitySlugs:
          item.capabilitySlugs.length > 0
            ? item.capabilitySlugs
            : defaultCapabilitiesForDiscipline(item.discipline, project),
        capabilityIds: [],
        dependsOn: item.dependsOnKeys,
        preferredAgentId: null,
        requireGate: item.requireGate,
        gateType: gateTypeForDiscipline(item.discipline),
        workspaceMode: "inherit",
      };
    });

    const goalSummary = [
      bp.ideaMd ? `原始构想：${bp.ideaMd}` : "",
      bp.conceptDocMd ? `总方案节选：\n${bp.conceptDocMd.slice(0, 1000)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const launched = this.deps.workflowService.startWorkflowRun({
      customStages,
      templateName: `${project.name} · 研发流水线`,
      projectId: project.id,
      title: `${project.name} 自动制作执行`,
      goalMd: goalSummary,
      priority: "p1",
      sourceDiscussionId: bp.discussionId,
      createdByUserId: params.actorUserId ?? null,
      creatorMemberId: params.creatorMemberId,
    });

    bp = this.updateBlueprint(project.id, {
      stage: "executing",
      plannedTasks: items,
      activeWorkflowRunId: launched.workflowRun.id,
      pendingAiAction: null,
    });

    if (bp.discussionId) {
      this.deps.discussionService.appendAssistantMessage(
        bp.discussionId,
        `🚀 已根据确认的任务表启动自动执行，共拆解 **${launched.stageTasks.length} 个任务**。Agent 正在按依赖顺序自主推进；途中你随时可点击「中途改方案 / 提具体要求」动态调整！`,
        "流水线调度",
      );
    }

    return {
      blueprint: bp,
      workflowRun: launched.workflowRun,
      epicTask: launched.epicTask,
      stageTasks: launched.stageTasks,
    };
  }

  /** 执行途中/验收阶段随时修改方案或追加具体实现需求，自动派生修正任务并通知运行中 Agent */
  applyMidFlightRevision(
    projectId: string,
    input: ReviseMidFlightInput,
    deps: {
      creatorMemberId: string;
      getActiveProjectRuns: (projectId: string) => ActiveExecutionRunTarget[];
      notifyActiveRun: (
        target: ActiveExecutionRunTarget,
        mode: "queue" | "interrupt",
        noteMd: string,
      ) => boolean;
      dispatchReadyRuns: () => void;
    },
  ): {
    blueprint: ProjectBlueprint;
    revision: BlueprintRevisionEntry;
    createdTask: Task | null;
    notifiedRunIds: string[];
  } {
    const project = this.deps.projectService.requireProjectById(projectId);
    const bp = this.getOrCreateBlueprint(projectId);
    const note = input.note.trim();
    if (!note) {
      throw new ServiceError(
        "Revision note cannot be empty",
        400,
        "INVALID_REVISION_NOTE",
      );
    }

    const col = DOC_COLUMN_BY_KEY[input.targetDoc];
    const currentText =
      input.targetDoc === "concept"
        ? bp.conceptDocMd
        : input.targetDoc === "tech"
          ? bp.techDocMd
          : input.targetDoc === "art"
            ? bp.artDocMd
            : input.targetDoc === "gameplay"
              ? bp.gameplayDocMd
              : bp.qaDocMd;

    const timestampLabel = new Date().toLocaleString("zh-CN", {
      hour12: false,
    });
    const nextDocText = input.updatedDocMd?.trim()
      ? input.updatedDocMd.trim()
      : [
          currentText.trim(),
          "",
          `### 方案变更补充 (${timestampLabel})`,
          note,
        ]
          .filter(Boolean)
          .join("\n");

    let createdTask: Task | null = null;
    const createTaskRequested = input.createRevisionTask !== false;
    const activeWf = bp.activeWorkflowRunId
      ? this.db
          .prepare(
            "SELECT id, epic_task_id FROM workflow_runs WHERE id = ? LIMIT 1",
          )
          .get(bp.activeWorkflowRunId) as
          | { id: string; epic_task_id: string }
          | undefined
      : undefined;

    if (
      createTaskRequested &&
      (bp.stage === "executing" || bp.stage === "review_done")
    ) {
      const discipline: TaskDiscipline =
        input.targetDoc === "art"
          ? "art"
          : input.targetDoc === "qa"
            ? "qa"
            : input.targetDoc === "gameplay"
              ? project.engineType === "web"
                ? "tech"
                : "config"
              : input.targetDoc === "concept"
                ? "design"
                : "tech";
      const slugs = defaultCapabilitiesForDiscipline(discipline, project);
      const capabilityIds = this.deps.skillService
        .getSkillsBySlugs(slugs, project.id)
        .map((s) => s.id);

      const hasAutoWorker = Boolean(
        this.db
          .prepare("SELECT id FROM members WHERE id = ? AND is_active = 1 LIMIT 1")
          .get(AUTO_WORKER_MEMBER_ID),
      );

      if (activeWf) {
        this.db
          .prepare(
            `UPDATE tasks SET status = 'in_progress', updated_at = ?
             WHERE id = ? AND status IN ('done', 'ready')`,
          )
          .run(Date.now(), activeWf.epic_task_id);
        this.db
          .prepare(
            "UPDATE workflow_runs SET status = 'active', updated_at = ? WHERE id = ?",
          )
          .run(Date.now(), activeWf.id);
      }

      createdTask = this.deps.taskService.createTask({
        projectId: project.id,
        parentTaskId: activeWf?.epic_task_id ?? null,
        title: `变更迭代(${DOC_TITLE_BY_KEY[input.targetDoc]}): ${note.slice(0, 28)}`,
        description: [
          `## 创作者中途方案修改 / 具体实现要求`,
          `- **关联文档**：${DOC_TITLE_BY_KEY[input.targetDoc]}`,
          `- **具体要求**：${note}`,
          "",
          "## 最新相关方案内容",
          nextDocText.slice(-1500),
        ].join("\n"),
        acceptanceCriteria: "按创作者最新修改意见落实到工程中并确保可运行无报错。",
        taskType: discipline === "art" ? "art" : discipline === "qa" ? "qa" : "code",
        priority: "p1",
        assigneeMemberId: hasAutoWorker ? AUTO_WORKER_MEMBER_ID : null,
        creatorMemberId: deps.creatorMemberId,
        workspaceMode: "inherit",
        requireFinalGate: false,
        capabilityIds,
        workflowRunId: activeWf?.id ?? null,
        workflowStageKey: `rev-${Date.now().toString(36)}`,
        autoAssign: true,
      });
    }

    const notifiedRunIds: string[] = [];
    const notifyMode = input.notifyActiveRuns ?? "queue";
    if (notifyMode !== "none") {
      const targets = deps.getActiveProjectRuns(project.id);
      for (const target of targets) {
        const sent = deps.notifyActiveRun(
          target,
          notifyMode,
          `[方案变更通知 · ${DOC_TITLE_BY_KEY[input.targetDoc]}] 创作者补充了具体要求：${note}`,
        );
        if (sent) {
          notifiedRunIds.push(target.runId);
        }
      }
    }

    const revEntry: BlueprintRevisionEntry = {
      id: crypto.randomUUID(),
      targetDoc: input.targetDoc,
      note,
      createdTaskId: createdTask?.id ?? null,
      notifiedRunIds,
      createdAt: Date.now(),
    };
    const nextHistory = [revEntry, ...bp.revisionHistory].slice(0, 50);
    const nextStage: BlueprintStage =
      createdTask && bp.stage === "review_done" ? "executing" : bp.stage;

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE project_blueprints
         SET ${col} = ?,
             revision_history_json = ?,
             stage = ?,
             updated_at = ?
         WHERE project_id = ?`,
      )
      .run(
        nextDocText,
        stringifyJson(nextHistory),
        nextStage,
        now,
        project.id,
      );

    const updated = this.getOrCreateBlueprint(project.id);
    this.mirrorDocsToDisk(project, updated);

    if (bp.discussionId) {
      const taskNote = createdTask
        ? `已新增优先执行任务「${createdTask.title}」`
        : "已记录进当前方案文档";
      this.deps.discussionService.appendAssistantMessage(
        bp.discussionId,
        `✏️ 已收到你对 **${DOC_TITLE_BY_KEY[input.targetDoc]}** 的修改意见：「${note}」。${taskNote}${notifiedRunIds.length > 0 ? `，并已同步提醒 ${notifiedRunIds.length} 个运行中的 Agent` : ""}。`,
        "变更协同",
      );
    }

    if (createdTask) {
      deps.dispatchReadyRuns();
    }

    return {
      blueprint: updated,
      revision: revEntry,
      createdTask,
      notifiedRunIds,
    };
  }
}
