import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  ProjectEngineTypeSchema,
  ProjectSchema,
  ProjectStatusSchema,
  ProjectWorkspaceModeSchema,
  RepoKindSchema,
  RunnerProjectBindingSchema,
  type Project,
  type ProjectEngineType,
  type ProjectStatus,
  type ProjectWorkspaceMode,
  type RepoKind,
  type RunnerProjectBinding,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  buildUpdateSet,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  runSqliteWrite,
  stringifyJson,
} from "./json-helpers.js";

const CreateProjectInputSchema = ProjectSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

const UpdateProjectPatchSchema = CreateProjectInputSchema.partial();

const UpsertBindingInputSchema = RunnerProjectBindingSchema.omit({
  id: true,
});

export interface CreateProjectInput {
  slug: string;
  name: string;
  description?: string;
  engineType: ProjectEngineType;
  priority?: number;
  status?: ProjectStatus;
  defaultWorkspaceMode?: ProjectWorkspaceMode;
  baseBranch?: string;
  gitRemote?: string;
  artifactRetentionDays?: number;
  settings?: Record<string, unknown>;
}

export type UpdateProjectInput = Partial<CreateProjectInput>;

export interface UpsertRunnerBindingInput {
  projectId: string;
  runnerId: string;
  localPath: string;
  repoKind?: RepoKind;
  adapterMetadata?: Record<string, unknown>;
  projectLocks?: string[];
  isPrimary?: boolean;
  enabled?: boolean;
}

export interface ActiveWorkCounts {
  schedulingTickets: number;
  orcaWorkerJobs: number;
  taskRuns: number;
  workflowRuns: number;
}

export interface ProjectDeletionBackupSnapshot {
  capturedAt: string;
  project: Project;
  projectRow: Record<string, unknown>;
  dispatchThread: Record<string, unknown> | null;
  bindings: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  userAccess: Array<Record<string, unknown>>;
  childRowCounts: Record<string, number>;
}

export interface DeleteProjectResult {
  project: Project;
  snapshot: ProjectDeletionBackupSnapshot;
  deletedAt: number;
}

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  engine_type: string;
  priority: number;
  status: string;
  default_workspace_mode: string;
  base_branch: string;
  git_remote: string;
  artifact_retention_days: number;
  settings_json: string;
  created_at: number;
  updated_at: number;
}

interface BindingRow {
  id: string;
  project_id: string;
  runner_id: string;
  local_path: string;
  repo_kind: string;
  adapter_metadata_json: string;
  project_locks_json: string;
  is_primary: number;
  enabled: number;
}

function mapProjectRow(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    engineType: ProjectEngineTypeSchema.parse(row.engine_type),
    priority: row.priority,
    status: ProjectStatusSchema.parse(row.status),
    defaultWorkspaceMode: ProjectWorkspaceModeSchema.parse(
      row.default_workspace_mode,
    ),
    baseBranch: row.base_branch,
    gitRemote: row.git_remote,
    artifactRetentionDays: row.artifact_retention_days,
    settings: parseJson<Record<string, unknown>>(row.settings_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBindingRow(row: BindingRow): RunnerProjectBinding {
  return {
    id: row.id,
    projectId: row.project_id,
    runnerId: row.runner_id,
    localPath: row.local_path,
    repoKind: RepoKindSchema.parse(row.repo_kind),
    adapterMetadata: parseJson<Record<string, unknown>>(
      row.adapter_metadata_json,
      {},
    ),
    projectLocks: parseJson<string[]>(row.project_locks_json, []),
    isPrimary: row.is_primary === 1,
    enabled: row.enabled === 1,
  };
}

/** 多项目管理与 Runner 本地路径映射目录服务 */
export class ProjectService {
  constructor(private readonly db: Database.Database) {}

  createProject(input: CreateProjectInput): Project {
    const data = parseWithSchema(
      CreateProjectInputSchema,
      input,
      "INVALID_PROJECT_INPUT",
    );
    const id = crypto.randomUUID();
    const now = Date.now();

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO projects (
               id, slug, name, description, engine_type, priority, status,
               default_workspace_mode, base_branch, git_remote,
               artifact_retention_days, settings_json, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            data.name,
            data.description,
            data.engineType,
            data.priority,
            data.status,
            data.defaultWorkspaceMode,
            data.baseBranch,
            data.gitRemote,
            data.artifactRetentionDays,
            stringifyJson(data.settings),
            now,
            now,
          );
      },
      {
        uniqueMessage: `Project slug '${data.slug}' already exists`,
        uniqueCode: "PROJECT_SLUG_CONFLICT",
      },
    );

    return this.requireProjectById(id);
  }

  updateProject(id: string, patch: UpdateProjectInput): Project {
    this.requireProjectById(id);
    const data = parseWithSchema(
      UpdateProjectPatchSchema,
      patch,
      "INVALID_PROJECT_PATCH",
    );

    const { clauses, values } = buildUpdateSet([
      ["slug", data.slug],
      ["name", data.name],
      ["description", data.description],
      ["engine_type", data.engineType],
      ["priority", data.priority],
      ["status", data.status],
      ["default_workspace_mode", data.defaultWorkspaceMode],
      ["base_branch", data.baseBranch],
      ["git_remote", data.gitRemote],
      ["artifact_retention_days", data.artifactRetentionDays],
      [
        "settings_json",
        data.settings !== undefined ? stringifyJson(data.settings) : undefined,
      ],
    ]);

    if (clauses.length === 0) {
      return this.requireProjectById(id);
    }

    clauses.push("updated_at = ?");
    values.push(Date.now(), id);

    runSqliteWrite(
      () => {
        this.db
          .prepare(`UPDATE projects SET ${clauses.join(", ")} WHERE id = ?`)
          .run(...values);
      },
      {
        uniqueMessage: `Project slug '${data.slug ?? ""}' already exists`,
        uniqueCode: "PROJECT_SLUG_CONFLICT",
      },
    );

    return this.requireProjectById(id);
  }

  /** 变更项目状态（paused 仅冻结新任务派发，不影响已运行中的 Run） */
  setStatus(id: string, status: ProjectStatus): Project {
    const parsedStatus = parseWithSchema(
      ProjectStatusSchema,
      status,
      "INVALID_PROJECT_STATUS",
    );
    return this.updateProject(id, { status: parsedStatus });
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare("SELECT * FROM projects ORDER BY priority DESC, created_at ASC")
      .all() as ProjectRow[];
    return rows.map(mapProjectRow);
  }

  getProjectById(id: string): Project | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ? LIMIT 1")
      .get(id) as ProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  getProjectBySlug(slug: string): Project | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE slug = ? LIMIT 1")
      .get(slug) as ProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  /** 创建或更新某台 Runner 与逻辑项目的本地目录映射 */
  upsertRunnerBinding(input: UpsertRunnerBindingInput): RunnerProjectBinding {
    const data = parseWithSchema(
      UpsertBindingInputSchema,
      input,
      "INVALID_BINDING_INPUT",
    );

    ensureRowExists(
      this.db,
      "projects",
      data.projectId,
      `Project '${data.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    ensureRowExists(
      this.db,
      "runners",
      data.runnerId,
      `Runner '${data.runnerId}' not found`,
      "RUNNER_NOT_FOUND",
    );

    const id = crypto.randomUUID();
    const saveBinding = this.db.transaction(() => {
      if (data.isPrimary) {
        this.db
          .prepare(
            "UPDATE runner_project_bindings SET is_primary = 0 WHERE project_id = ? AND runner_id != ?",
          )
          .run(data.projectId, data.runnerId);
      }

      this.db
        .prepare(
          `INSERT INTO runner_project_bindings (
             id, project_id, runner_id, local_path, repo_kind,
             adapter_metadata_json, project_locks_json, is_primary, enabled
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, runner_id) DO UPDATE SET
             local_path = excluded.local_path,
             repo_kind = excluded.repo_kind,
             adapter_metadata_json = excluded.adapter_metadata_json,
             project_locks_json = excluded.project_locks_json,
             is_primary = excluded.is_primary,
             enabled = excluded.enabled`,
        )
        .run(
          id,
          data.projectId,
          data.runnerId,
          data.localPath,
          data.repoKind,
          stringifyJson(data.adapterMetadata),
          stringifyJson(data.projectLocks),
          data.isPrimary ? 1 : 0,
          data.enabled ? 1 : 0,
        );
    });

    saveBinding();

    const row = this.db
      .prepare(
        "SELECT * FROM runner_project_bindings WHERE project_id = ? AND runner_id = ? LIMIT 1",
      )
      .get(data.projectId, data.runnerId) as BindingRow | undefined;

    return mapBindingRow(
      assertFound(row, "Runner binding missing after upsert", "INTERNAL_ERROR"),
    );
  }

  listBindings(projectId: string): RunnerProjectBinding[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM runner_project_bindings WHERE project_id = ? ORDER BY is_primary DESC, id ASC",
      )
      .all(projectId) as BindingRow[];
    return rows.map(mapBindingRow);
  }

  requireProjectById(id: string): Project {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ? LIMIT 1")
      .get(id) as ProjectRow | undefined;
    return mapProjectRow(
      assertFound(row, `Project '${id}' not found`, "PROJECT_NOT_FOUND"),
    );
  }

  getActiveWorkCounts(projectId: string): ActiveWorkCounts {
    const countQuery = (sql: string): number =>
      (this.db.prepare(sql).get(projectId) as { n: number }).n;
    return {
      schedulingTickets: countQuery(
        `SELECT COUNT(*) as n FROM scheduling_tickets
         WHERE project_id = ? AND archived_at IS NULL
           AND status NOT IN ('merged', 'done', 'stopped', 'failed', 'dropped')`,
      ),
      orcaWorkerJobs: countQuery(
        `SELECT COUNT(*) as n FROM orca_worker_jobs
         WHERE project_id = ? AND archived_at IS NULL
           AND status IN ('queued', 'starting', 'running', 'needs_input')`,
      ),
      taskRuns: countQuery(
        `SELECT COUNT(*) as n FROM task_runs
         WHERE project_id = ?
           AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
      ),
      workflowRuns: countQuery(
        `SELECT COUNT(*) as n FROM workflow_runs
         WHERE project_id = ? AND status = 'active'`,
      ),
    };
  }

  assertCanDeleteProject(id: string): {
    project: Project;
    activeCounts: ActiveWorkCounts;
  } {
    const project = this.requireProjectById(id);
    const activeCounts = this.getActiveWorkCounts(id);
    const totalActive =
      activeCounts.schedulingTickets +
      activeCounts.orcaWorkerJobs +
      activeCounts.taskRuns +
      activeCounts.workflowRuns;
    if (totalActive > 0) {
      throw new ServiceError(
        `Project '${project.name}' cannot be deleted while active tickets/jobs/runs exist (tickets=${activeCounts.schedulingTickets}, jobs=${activeCounts.orcaWorkerJobs}, taskRuns=${activeCounts.taskRuns}, workflowRuns=${activeCounts.workflowRuns})`,
        409,
        "PROJECT_HAS_ACTIVE_WORK",
      );
    }
    return { project, activeCounts };
  }

  captureDeletionSnapshot(id: string): ProjectDeletionBackupSnapshot {
    const project = this.requireProjectById(id);
    const projectRow = assertFound(
      this.db
        .prepare("SELECT * FROM projects WHERE id = ? LIMIT 1")
        .get(id) as Record<string, unknown> | undefined,
      `Project '${id}' not found`,
      "PROJECT_NOT_FOUND",
    );
    const dispatchThread =
      (this.db
        .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ? LIMIT 1")
        .get(id) as Record<string, unknown> | undefined) ?? null;
    const bindings = this.db
      .prepare("SELECT * FROM runner_project_bindings WHERE project_id = ?")
      .all(id) as Array<Record<string, unknown>>;
    const members = this.db
      .prepare("SELECT * FROM project_members WHERE project_id = ?")
      .all(id) as Array<Record<string, unknown>>;
    const userAccess = this.db
      .prepare("SELECT * FROM user_project_access WHERE project_id = ?")
      .all(id) as Array<Record<string, unknown>>;

    const childTables = [
      "dispatch_messages",
      "scheduling_tickets",
      "orca_worker_jobs",
      "discussions",
      "project_blueprints",
      "tasks",
      "task_runs",
      "workflow_runs",
      "artifacts",
      "skills",
      "task_reports",
    ] as const;
    const childRowCounts: Record<string, number> = {};
    for (const table of childTables) {
      childRowCounts[table] = (
        this.db
          .prepare(`SELECT COUNT(*) as n FROM "${table}" WHERE project_id = ?`)
          .get(id) as { n: number }
      ).n;
    }

    return {
      capturedAt: new Date().toISOString(),
      project,
      projectRow,
      dispatchThread,
      bindings,
      members,
      userAccess,
      childRowCounts,
    };
  }

  /** 安全删除空闲项目记录（仅移除控制台登记，不删除本地磁盘文件） */
  deleteProject(id: string): DeleteProjectResult {
    const tx = this.db.transaction(() => {
      const { project } = this.assertCanDeleteProject(id);
      const snapshot = this.captureDeletionSnapshot(id);
      this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
      return {
        project,
        snapshot,
        deletedAt: Date.now(),
      };
    });
    return tx();
  }
}
