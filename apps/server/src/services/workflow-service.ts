import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  CapabilityCategorySchema,
  SkillScopeSchema,
  TaskPrioritySchema,
  WorkflowRunSchema,
  WorkflowRunStatusSchema,
  WorkflowStageDefSchema,
  WorkflowTemplateSchema,
  type CapabilityCategory,
  type Gate,
  type SkillScope,
  type Task,
  type TaskDependency,
  type TaskPriority,
  type WorkflowRun,
  type WorkflowStageDef,
  type WorkflowTemplate,
} from "@gamestudio/protocol";
import { DagService } from "./dag-service.js";
import { GateService } from "./gate-service.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  runSqliteWrite,
  stringifyJson,
} from "./json-helpers.js";
import { AUTO_WORKER_MEMBER_ID } from "./seed-presets.js";
import { SkillService } from "./skill-service.js";
import { TaskService } from "./task-service.js";

const CreateTemplateInputSchema = z.object({
  slug: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().default(""),
  category: CapabilityCategorySchema.default("workflow"),
  scope: SkillScopeSchema.default("studio"),
  projectId: z.string().min(1).nullable().default(null),
  stages: z.array(WorkflowStageDefSchema).min(1),
});

const UpdateTemplatePatchSchema = CreateTemplateInputSchema.omit({
  scope: true,
  projectId: true,
}).partial();

export interface CreateWorkflowTemplateInput {
  slug: string;
  name: string;
  description?: string;
  category?: CapabilityCategory;
  scope?: SkillScope;
  projectId?: string | null;
  stages: WorkflowStageDef[];
}

export type UpdateWorkflowTemplateInput = Partial<
  Omit<CreateWorkflowTemplateInput, "scope" | "projectId">
>;

export interface StartWorkflowRunInput {
  templateId?: string;
  customStages?: WorkflowStageDef[];
  templateName?: string;
  projectId: string;
  title: string;
  goalMd?: string;
  priority?: TaskPriority;
  sourceDiscussionId?: string | null;
  createdByUserId?: string | null;
  creatorMemberId: string;
}

export interface StartWorkflowRunResult {
  workflowRun: WorkflowRun;
  epicTask: Task;
  stageTasks: Task[];
  dependencies: TaskDependency[];
}

interface WorkflowTemplateRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  scope: string;
  project_id: string | null;
  is_builtin: number;
  stages_json: string;
  created_at: number;
  updated_at: number;
}

interface WorkflowRunRow {
  id: string;
  template_id: string | null;
  template_name: string;
  project_id: string;
  epic_task_id: string;
  source_discussion_id: string | null;
  title: string;
  goal_md: string;
  status: string;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
}

function mapTemplateRow(row: WorkflowTemplateRow): WorkflowTemplate {
  return WorkflowTemplateSchema.parse({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    scope: row.scope,
    projectId: row.project_id,
    isBuiltin: row.is_builtin === 1,
    stages: parseJson<WorkflowStageDef[]>(row.stages_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapWorkflowRunRow(row: WorkflowRunRow): WorkflowRun {
  return WorkflowRunSchema.parse({
    id: row.id,
    templateId: row.template_id,
    templateName: row.template_name,
    projectId: row.project_id,
    epicTaskId: row.epic_task_id,
    sourceDiscussionId: row.source_discussion_id,
    title: row.title,
    goalMd: row.goal_md,
    status: WorkflowRunStatusSchema.parse(row.status),
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/** 对工作流阶段进行合法性与拓扑排序校验（存在悬空依赖或环时直接抛错） */
function validateAndSortStages(stages: ReadonlyArray<WorkflowStageDef>): WorkflowStageDef[] {
  const byKey = new Map<string, WorkflowStageDef>();
  for (const st of stages) {
    if (byKey.has(st.key)) {
      throw new ServiceError(
        `Duplicate workflow stage key '${st.key}'`,
        400,
        "DUPLICATE_STAGE_KEY",
      );
    }
    byKey.set(st.key, st);
  }

  for (const st of stages) {
    for (const dep of st.dependsOn) {
      if (dep === st.key) {
        throw new ServiceError(
          `Stage '${st.key}' cannot depend on itself`,
          400,
          "WORKFLOW_STAGE_CYCLE",
        );
      }
      if (!byKey.has(dep)) {
        throw new ServiceError(
          `Stage '${st.key}' references unknown dependency '${dep}'`,
          400,
          "UNKNOWN_STAGE_DEPENDENCY",
        );
      }
    }
  }

  const state = new Map<string, 0 | 1 | 2>();
  const ordered: WorkflowStageDef[] = [];

  const visit = (key: string) => {
    const s = state.get(key) ?? 0;
    if (s === 1) {
      throw new ServiceError(
        `Workflow stages contain a dependency cycle near '${key}'`,
        400,
        "WORKFLOW_STAGE_CYCLE",
      );
    }
    if (s === 2) {
      return;
    }
    state.set(key, 1);
    const st = byKey.get(key)!;
    for (const dep of st.dependsOn) {
      visit(dep);
    }
    state.set(key, 2);
    ordered.push(st);
  };

  for (const st of stages) {
    visit(st.key);
  }
  return ordered;
}

/** 可组合工作流模板管理与流水线 DAG 自动实例化服务 */
export class WorkflowService {
  private readonly skillService: SkillService;
  private readonly taskService: TaskService;
  private readonly dagService: DagService;
  private readonly gateService: GateService;

  constructor(
    private readonly db: Database.Database,
    deps: {
      skillService?: SkillService;
      taskService?: TaskService;
      dagService?: DagService;
      gateService?: GateService;
    } = {},
  ) {
    this.skillService = deps.skillService ?? new SkillService(db);
    this.dagService = deps.dagService ?? new DagService(db);
    this.taskService =
      deps.taskService ?? new TaskService(db, { dagService: this.dagService });
    this.gateService =
      deps.gateService ??
      new GateService(db, {
        taskService: this.taskService,
        dagService: this.dagService,
      });
  }

  listTemplates(projectId?: string): WorkflowTemplate[] {
    if (projectId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM workflow_templates
           WHERE scope = 'studio' OR (scope = 'project' AND project_id = ?)
           ORDER BY is_builtin DESC, scope ASC, name ASC`,
        )
        .all(projectId) as WorkflowTemplateRow[];
      return rows.map(mapTemplateRow);
    }
    const rows = this.db
      .prepare(
        "SELECT * FROM workflow_templates WHERE scope = 'studio' ORDER BY is_builtin DESC, name ASC",
      )
      .all() as WorkflowTemplateRow[];
    return rows.map(mapTemplateRow);
  }

  getTemplateById(id: string): WorkflowTemplate | null {
    const row = this.db
      .prepare("SELECT * FROM workflow_templates WHERE id = ? LIMIT 1")
      .get(id) as WorkflowTemplateRow | undefined;
    return row ? mapTemplateRow(row) : null;
  }

  requireTemplateById(id: string): WorkflowTemplate {
    return assertFound(
      this.getTemplateById(id) ?? undefined,
      `Workflow template '${id}' not found`,
      "WORKFLOW_TEMPLATE_NOT_FOUND",
    );
  }

  createTemplate(input: CreateWorkflowTemplateInput): WorkflowTemplate {
    const data = parseWithSchema(
      CreateTemplateInputSchema,
      input,
      "INVALID_WORKFLOW_TEMPLATE_INPUT",
    );
    if (data.scope === "project") {
      if (!data.projectId) {
        throw new ServiceError(
          "Project-scoped workflow template requires projectId",
          400,
          "MISSING_PROJECT_ID",
        );
      }
      ensureRowExists(
        this.db,
        "projects",
        data.projectId,
        `Project '${data.projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );
    } else if (data.projectId !== null) {
      throw new ServiceError(
        "Studio-scoped workflow template must not specify projectId",
        400,
        "INVALID_STUDIO_TEMPLATE_PROJECT",
      );
    }

    const sortedStages = validateAndSortStages(data.stages);
    const now = Date.now();
    const id = crypto.randomUUID();

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO workflow_templates (
               id, slug, name, description, category, scope, project_id,
               is_builtin, stages_json, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            data.name,
            data.description,
            data.category,
            data.scope,
            data.projectId,
            stringifyJson(sortedStages),
            now,
            now,
          );
      },
      {
        uniqueMessage: `Workflow template slug '${data.slug}' already exists in ${data.scope} scope`,
        uniqueCode: "WORKFLOW_TEMPLATE_SLUG_CONFLICT",
      },
    );

    return this.requireTemplateById(id);
  }

  updateTemplate(
    id: string,
    patch: UpdateWorkflowTemplateInput,
  ): WorkflowTemplate {
    const existing = this.requireTemplateById(id);
    const data = parseWithSchema(
      UpdateTemplatePatchSchema,
      patch,
      "INVALID_WORKFLOW_TEMPLATE_PATCH",
    );
    const nextStages = data.stages
      ? validateAndSortStages(data.stages)
      : existing.stages;

    const now = Date.now();
    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `UPDATE workflow_templates
             SET slug = ?, name = ?, description = ?, category = ?, stages_json = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            data.slug ?? existing.slug,
            data.name ?? existing.name,
            data.description ?? existing.description,
            data.category ?? existing.category,
            stringifyJson(nextStages),
            now,
            id,
          );
      },
      {
        uniqueMessage: `Workflow template slug '${data.slug ?? existing.slug}' already exists`,
        uniqueCode: "WORKFLOW_TEMPLATE_SLUG_CONFLICT",
      },
    );

    return this.requireTemplateById(id);
  }

  deleteTemplate(id: string): void {
    const existing = this.requireTemplateById(id);
    if (existing.isBuiltin) {
      throw new ServiceError(
        "内置工作流模板不可删除，可复制新建自定义模板",
        409,
        "BUILTIN_TEMPLATE_PROTECTED",
      );
    }
    this.db.prepare("DELETE FROM workflow_templates WHERE id = ?").run(id);
  }

  listWorkflowRuns(projectId?: string): WorkflowRun[] {
    if (projectId) {
      const rows = this.db
        .prepare(
          "SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY created_at DESC",
        )
        .all(projectId) as WorkflowRunRow[];
      return rows.map(mapWorkflowRunRow);
    }
    const rows = this.db
      .prepare("SELECT * FROM workflow_runs ORDER BY created_at DESC")
      .all() as WorkflowRunRow[];
    return rows.map(mapWorkflowRunRow);
  }

  getWorkflowRunDetail(workflowRunId: string): {
    run: WorkflowRun;
    epicTask: Task | null;
    stageTasks: Task[];
    dependencies: TaskDependency[];
    gates: Gate[];
  } {
    const row = this.db
      .prepare("SELECT * FROM workflow_runs WHERE id = ? LIMIT 1")
      .get(workflowRunId) as WorkflowRunRow | undefined;
    const run = mapWorkflowRunRow(
      assertFound(
        row,
        `Workflow run '${workflowRunId}' not found`,
        "WORKFLOW_RUN_NOT_FOUND",
      ),
    );
    const epicTask = this.taskService.getTaskById(run.epicTaskId);
    const stageTasks = this.taskService.listSubtasks(run.epicTaskId);
    const dependencies = this.dagService
      .listDependencies(run.projectId)
      .filter((dep) =>
        stageTasks.some(
          (st) => st.id === dep.taskId || st.id === dep.dependsOnTaskId,
        ),
      );
    const gates: Gate[] = [];
    for (const st of stageTasks) {
      gates.push(...this.gateService.listGatesForTask(st.id));
    }
    return {
      run,
      epicTask,
      stageTasks,
      dependencies,
      gates,
    };
  }

  /** 将工作流模板 + 目标描述一键实例化为 Epic + DAG 子任务流水线 */
  startWorkflowRun(input: StartWorkflowRunInput): StartWorkflowRunResult {
    const title = input.title.trim();
    if (!title) {
      throw new ServiceError(
        "Workflow title cannot be empty",
        400,
        "INVALID_WORKFLOW_INPUT",
      );
    }
    const goalMd = (input.goalMd ?? "").trim();
    const priority = TaskPrioritySchema.parse(input.priority ?? "p1");

    const projectRow = this.db
      .prepare("SELECT id, status FROM projects WHERE id = ? LIMIT 1")
      .get(input.projectId) as { id: string; status: string } | undefined;
    const project = assertFound(
      projectRow,
      `Project '${input.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    if (project.status === "archived") {
      throw new ServiceError(
        `Project '${input.projectId}' is archived`,
        409,
        "PROJECT_ARCHIVED",
      );
    }

    let templateId: string | null = null;
    let templateName = input.templateName?.trim() || "自定义工作流";
    let rawStages: WorkflowStageDef[];

    if (input.templateId) {
      const tpl = this.requireTemplateById(input.templateId);
      templateId = tpl.id;
      templateName = tpl.name;
      rawStages = input.customStages?.length ? input.customStages : tpl.stages;
    } else if (input.customStages?.length) {
      rawStages = input.customStages.map((s) => WorkflowStageDefSchema.parse(s));
    } else {
      throw new ServiceError(
        "Either templateId or customStages is required",
        400,
        "MISSING_WORKFLOW_STAGES",
      );
    }

    const sortedStages = validateAndSortStages(rawStages);
    const workflowRunId = crypto.randomUUID();
    const now = Date.now();
    const hasAutoWorker = Boolean(
      this.db
        .prepare("SELECT id FROM members WHERE id = ? AND is_active = 1 LIMIT 1")
        .get(AUTO_WORKER_MEMBER_ID),
    );
    const stageAssignee = hasAutoWorker ? AUTO_WORKER_MEMBER_ID : null;

    let epicTask!: Task;
    const stageTasks: Task[] = [];
    const dependencies: TaskDependency[] = [];

    this.db.transaction(() => {
      const epicDescription = goalMd
        ? `${goalMd}\n\n---\n工作流模板：${templateName}`
        : `工作流模板：${templateName}`;

      epicTask = this.taskService.createTask({
        projectId: input.projectId,
        title,
        description: epicDescription,
        taskType: "epic",
        priority,
        creatorMemberId: input.creatorMemberId,
        assigneeMemberId: null,
        status: "in_progress",
        requireFinalGate: false,
        workflowRunId,
      });

      const taskIdByStageKey = new Map<string, string>();
      const allCreatedDeps: TaskDependency[] = [];

      for (const stage of sortedStages) {
        const resolvedByIds =
          stage.capabilityIds.length > 0
            ? this.skillService.getSkillsByIds(stage.capabilityIds)
            : [];
        const resolvedBySlugs =
          stage.capabilitySlugs.length > 0
            ? this.skillService.getSkillsBySlugs(
                stage.capabilitySlugs,
                input.projectId,
              )
            : [];
        const combinedCapIds = Array.from(
          new Set([
            ...resolvedByIds.map((s) => s.id),
            ...resolvedBySlugs.map((s) => s.id),
          ]),
        );

        const upstreamTaskIds = stage.dependsOn
          .map((depKey) => taskIdByStageKey.get(depKey))
          .filter((id): id is string => Boolean(id));

        const stageDescParts = [
          `## 工作流阶段：${stage.name}`,
          stage.descriptionTemplate.trim(),
        ].filter(Boolean);
        if (goalMd) {
          stageDescParts.push("", "## 总目标背景", goalMd);
        }

        const childTask = this.taskService.createTask({
          projectId: input.projectId,
          parentTaskId: epicTask.id,
          title: `${title} · ${stage.name}`,
          description: stageDescParts.join("\n"),
          acceptanceCriteria: stage.requireGate
            ? "完成后通过 studio_request_gate 上传关键产物并发起人工验收拍板。"
            : "",
          taskType: stage.taskType,
          priority,
          assigneeMemberId: stageAssignee,
          creatorMemberId: input.creatorMemberId,
          workspaceMode: stage.workspaceMode ?? "inherit",
          requireFinalGate: stage.requireGate,
          dependsOnTaskIds: upstreamTaskIds,
          capabilityIds: combinedCapIds,
          preferredAgentId: stage.preferredAgentId ?? null,
          workflowRunId,
          workflowStageKey: stage.key,
          autoAssign: true,
        });

        taskIdByStageKey.set(stage.key, childTask.id);
        stageTasks.push(childTask);
        allCreatedDeps.push(
          ...this.dagService
            .listDependencies(input.projectId)
            .filter((d) => d.taskId === childTask.id),
        );
      }

      dependencies.push(...allCreatedDeps);

      this.db
        .prepare(
          `INSERT INTO workflow_runs (
             id, template_id, template_name, project_id, epic_task_id,
             source_discussion_id, title, goal_md, status, created_by_user_id,
             created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        )
        .run(
          workflowRunId,
          templateId,
          templateName,
          input.projectId,
          epicTask.id,
          input.sourceDiscussionId ?? null,
          title,
          goalMd,
          input.createdByUserId ?? null,
          now,
          now,
        );

      if (input.sourceDiscussionId) {
        this.db
          .prepare(
            `UPDATE discussions
             SET promoted_workflow_run_id = ?, status = 'decided', updated_at = ?
             WHERE id = ?`,
          )
          .run(workflowRunId, now, input.sourceDiscussionId);
      }
    })();

    const run = mapWorkflowRunRow(
      this.db
        .prepare("SELECT * FROM workflow_runs WHERE id = ? LIMIT 1")
        .get(workflowRunId) as WorkflowRunRow,
    );

    return {
      workflowRun: run,
      epicTask,
      stageTasks,
      dependencies,
    };
  }
}
