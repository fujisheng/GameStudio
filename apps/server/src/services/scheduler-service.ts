import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AgentOverrideSchema,
  assertTaskTransition,
  MemberKindSchema,
  type ProjectWorkspaceMode,
  RoleDepartmentSchema,
  RolePermissionsSchema,
  RoleTierSchema,
  type Runner,
  type ServerToRunnerMessage,
  type Skill,
  type SkillSyncItem,
  type Task,
  type TaskPriority,
  type TaskRun,
  type WorkspaceMode,
  WorkspaceModeSchema,
  buildOutputLanguageDirective,
  type OutputLanguage,
} from "@gamestudio/protocol";
import { signTaskToken, type TaskTokenRevocationSet } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { DagService } from "./dag-service.js";
import { ServiceError, assertFound, parseJson, stringifyJson } from "./json-helpers.js";
import { MemberService, type EffectiveMemberConfig } from "./member-service.js";
import { readStudioOutputLanguage } from "./output-language-helper.js";
import { ProjectService } from "./project-service.js";
import { RunnerService } from "./runner-service.js";
import { AUTO_WORKER_MEMBER_ID } from "./seed-presets.js";
import { SkillService } from "./skill-service.js";
import {
  TERMINAL_RUN_STATUSES,
  TaskService,
  mapTaskRunRow,
  type TaskRow,
  type TaskRunRow,
  mapTaskRow,
} from "./task-service.js";

export interface SelectedRunner {
  runnerId: string;
  localPath: string;
}

export interface GitSyncOutcome {
  ok: boolean;
  headCommitSha?: string;
  conflictingFiles?: string[];
  error?: string;
}

export interface StaticLockAcquireInput {
  runnerId: string;
  projectId: string;
  taskId: string;
  runId: string;
  requiredLocks: string[];
  projectPriority: number;
  taskPriority: TaskPriority;
}

export type RunStartMessage = Extract<ServerToRunnerMessage, { type: "run.start" }>;

export interface DispatchedRunPlan {
  runnerId: string;
  run: TaskRun;
  task: Task;
  projectPriority: number;
  requiredLocks: string[];
  startMessage: RunStartMessage;
}

export interface SchedulerServiceOptions {
  taskService?: TaskService;
  dagService?: DagService;
  projectService?: ProjectService;
  runnerService?: RunnerService;
  skillService?: SkillService;
  memberService?: MemberService;
  revocationSet?: TaskTokenRevocationSet;
  config?: Pick<ServerConfig, "tokenSecret" | "taskTokenTtlSec">;
  acquireStaticLocks?: (input: StaticLockAcquireInput) => boolean;
}

interface CandidateRunnerRow {
  id: string;
  installed_agents_json: string;
  capabilities_json: string;
  max_concurrent_runs: number;
  local_path: string;
  is_primary: number;
  active_runs: number;
}

interface ReadyTaskCandidateRow extends TaskRow {
  project_priority: number;
  project_workspace_mode: ProjectWorkspaceMode;
  project_name: string;
}

function resolveWorkspaceMode(
  taskMode: WorkspaceMode,
  roleMode: WorkspaceMode,
  projectMode: ProjectWorkspaceMode,
): ProjectWorkspaceMode {
  if (taskMode !== "inherit") {
    return taskMode;
  }
  if (roleMode !== "inherit") {
    return roleMode;
  }
  return projectMode;
}

function slugifyBranchSegment(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "task";
}

const AUTO_CLI_PRIORITY = [
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "opencode2",
] as const;

function buildTaskBriefMd(
  task: Task,
  projectName: string,
  parentTitle: string | null,
  capabilityPacks: ReadonlyArray<Skill> = [],
  outputLanguage?: OutputLanguage,
): string {
  const lines = [
    `# ${task.title}`,
    "",
    `- Project: ${projectName} (${task.projectId})`,
    `- Task ID: ${task.id}`,
    `- Type: ${task.taskType} | Priority: ${task.priority}`,
  ];
  if (parentTitle) {
    lines.push(`- Parent Task: ${parentTitle} (${task.parentTaskId})`);
  }
  if (task.workflowStageKey) {
    lines.push(`- Workflow Stage: ${task.workflowStageKey}`);
  }
  if (task.description.trim()) {
    lines.push("", "## Description", "", task.description.trim());
  }
  if (task.acceptanceCriteria.trim()) {
    lines.push("", "## Acceptance Criteria", "", task.acceptanceCriteria.trim());
  }
  if (capabilityPacks.length > 0) {
    lines.push("", "## Attached Capability Packs");
    for (const cap of capabilityPacks) {
      lines.push("", `### ${cap.name} (\`${cap.slug}\`)`);
      if (cap.description) {
        lines.push(cap.description);
      }
      if (cap.checklist && cap.checklist.length > 0) {
        lines.push("Checklist:");
        for (const item of cap.checklist) {
          lines.push(`- [ ] ${item}`);
        }
      }
      if (cap.expectedOutputs && cap.expectedOutputs.length > 0) {
        lines.push(`Expected Outputs: ${cap.expectedOutputs.join(", ")}`);
      }
    }
  }
  if (outputLanguage) {
    lines.push("", buildOutputLanguageDirective(outputLanguage, "task_runner"));
  }
  return lines.join("\n");
}

/** 同机亲和 + 项目优先级调度选路、Run 启动、Git 同步结果处理与退出安全网服务 */
export class SchedulerService {
  private readonly dagService: DagService;
  private readonly taskService: TaskService;
  private readonly projectService: ProjectService;
  private readonly runnerService: RunnerService;
  private readonly skillService: SkillService;
  private readonly memberService: MemberService;
  private readonly revocationSet?: TaskTokenRevocationSet;
  private readonly tokenSecret: string;
  private readonly taskTokenTtlSec: number;
  private readonly acquireStaticLocks?: SchedulerServiceOptions["acquireStaticLocks"];

  constructor(
    private readonly db: Database.Database,
    options: SchedulerServiceOptions = {},
  ) {
    this.dagService = options.dagService ?? new DagService(db);
    this.memberService = options.memberService ?? new MemberService(db);
    this.revocationSet = options.revocationSet;
    this.taskService =
      options.taskService ??
      new TaskService(db, {
        dagService: this.dagService,
        memberService: this.memberService,
        revocationSet: options.revocationSet,
      });
    this.projectService = options.projectService ?? new ProjectService(db);
    this.runnerService = options.runnerService ?? new RunnerService(db);
    this.skillService = options.skillService ?? new SkillService(db);
    this.tokenSecret =
      options.config?.tokenSecret ?? crypto.randomBytes(32).toString("hex");
    this.taskTokenTtlSec = options.config?.taskTokenTtlSec ?? 12 * 3600;
    this.acquireStaticLocks = options.acquireStaticLocks;
  }

  /**
   * 为就绪任务选择最合适 Runner：
   * 1. preferredRunnerId / runner_override_id 强固定校验
   * 2. 在线 + 已绑定启用本项目 + 安装目标 CLI + 满足全部 capabilities + 剩余并发槽位 > 0
   * 3. 同机亲和加分（命中上游依赖最后 Run 所在 Runner 优先）
   * 4. is_primary 与剩余并发余量降序
   */
  selectRunnerForTask(taskId: string): SelectedRunner | null {
    const task = this.taskService.requireTaskById(taskId);
    const project = this.projectService.getProjectById(task.projectId);
    if (!project || project.status !== "active") {
      return null;
    }

    if (!task.assigneeMemberId) {
      return null;
    }

    const effective = this.tryResolveMemberConfig(
      task.projectId,
      task.assigneeMemberId,
    );
    if (!effective || !effective.enabled || effective.kind === "human") {
      return null;
    }

    const localityHits = this.computeUpstreamLocalityHits(task.id);
    return this.selectBestRunnerCandidate(
      task,
      effective,
      localityHits,
    );
  }

  /** 按项目优先级 DESC、任务优先级 ASC、创建时间 ASC 批量出队派发就绪任务 */
  dispatchReadyTasks(): DispatchedRunPlan[] {
    const candidates = this.db
      .prepare(
        `SELECT t.*, p.priority AS project_priority,
                p.default_workspace_mode AS project_workspace_mode,
                p.name AS project_name
         FROM tasks t
         INNER JOIN projects p ON p.id = t.project_id
         WHERE p.status = 'active'
           AND t.status IN ('ready', 'queued', 'changes_requested')
           AND t.active_run_id IS NULL
           AND t.assignee_member_id IS NOT NULL
         ORDER BY
           p.priority DESC,
           CASE t.priority
             WHEN 'p0' THEN 0
             WHEN 'p1' THEN 1
             WHEN 'p2' THEN 2
             ELSE 3
           END ASC,
           t.created_at ASC,
           t.id ASC`,
      )
      .all() as ReadyTaskCandidateRow[];

    const plans: DispatchedRunPlan[] = [];

    for (const candidateRow of candidates) {
      const task = mapTaskRow(candidateRow);
      if (!this.dagService.areDependenciesSatisfied(task.id)) {
        continue;
      }

      const selected = this.selectRunnerForTask(task.id);
      if (!selected) {
        continue;
      }

      const plan = this.tryCreateRunPlan(
        task,
        selected,
        candidateRow.project_priority,
        candidateRow.project_workspace_mode,
        candidateRow.project_name,
      );
      if (plan) {
        plans.push(plan);
      }
    }

    return plans;
  }

  /** 当静态锁队列授予资源后，为处于 waiting_lock 的执行 Run 生成 run.start 派发计划 */
  dispatchWaitingRun(runId: string): DispatchedRunPlan | null {
    const run = this.taskService.requireRunById(runId);
    if (run.runKind !== "execution" || run.status !== "waiting_lock") {
      return null;
    }

    const project = this.projectService.getProjectById(run.projectId);
    if (!project || project.status !== "active") {
      return null;
    }

    const effective = this.tryResolveMemberConfig(run.projectId, run.memberId);
    if (!effective || !effective.enabled || effective.kind === "human") {
      return null;
    }

    const runner = this.runnerService.getRunnerById(run.runnerId);
    if (!runner || runner.status !== "online") {
      return null;
    }

    const binding = this.db
      .prepare(
        `SELECT local_path FROM runner_project_bindings
         WHERE project_id = ? AND runner_id = ? AND enabled = 1
         LIMIT 1`,
      )
      .get(run.projectId, runner.id) as { local_path: string } | undefined;
    if (!binding) {
      return null;
    }

    if (!this.doesRunnerSatisfyTask(runner, run.agentId ? { ...effective, agentId: run.agentId } : effective, undefined)) {
      return null;
    }

    return this.db.transaction((): DispatchedRunPlan | null => {
      const freshRun = this.taskService.requireRunById(runId);
      if (freshRun.runKind !== "execution" || freshRun.status !== "waiting_lock") {
        return null;
      }

      const freshTask = this.taskService.requireTaskById(freshRun.taskId);
      if (
        freshTask.activeRunId !== freshRun.id ||
        (freshTask.status !== "queued" &&
          freshTask.status !== "ready" &&
          freshTask.status !== "changes_requested")
      ) {
        return null;
      }

      if (!this.dagService.areDependenciesSatisfied(freshTask.id)) {
        return null;
      }

      if (!this.hasRunnerCapacity(runner.id, runner.maxConcurrentRuns)) {
        return null;
      }

      const now = Date.now();
      const workspaceMode = resolveWorkspaceMode(
        freshTask.workspaceMode,
        effective.defaultWorkspaceMode,
        project.defaultWorkspaceMode,
      );
      const { skills, syncedSkillHashes } = this.resolveSkillsPayload(
        effective.skillIds,
      );
      const taskToken = this.signFreshTaskToken(
        freshTask.projectId,
        freshTask.id,
        freshRun.id,
        effective,
        now,
      );

      assertTaskTransition(freshTask.status, "in_progress");
      this.db
        .prepare(
          `UPDATE task_runs
           SET status = 'starting', synced_skill_hashes_json = ?, adapter_state_json = ?, last_activity_at = ?
           WHERE id = ?`,
        )
        .run(
          stringifyJson(syncedSkillHashes),
          this.stripPreStartLockWait(freshRun.adapterState),
          now,
          freshRun.id,
        );

      this.db
        .prepare(
          "UPDATE tasks SET status = 'in_progress', active_run_id = ?, updated_at = ? WHERE id = ?",
        )
        .run(freshRun.id, now, freshTask.id);

      return this.buildDispatchedRunPlan({
        runId: freshRun.id,
        taskId: freshTask.id,
        runnerId: runner.id,
        localPath: binding.local_path,
        workspaceMode,
        projectPriority: project.priority,
        projectName: project.name,
        effective,
        skills,
        taskToken,
        branchName: freshRun.branchName,
        baseCommitSha: freshRun.baseCommitSha,
        externalSessionId: freshRun.externalSessionId,
      });
    })();
  }

  markRunStarted(
    runId: string,
    pid: number | null,
    externalSessionId?: string,
  ): void {
    const run = this.taskService.requireRunById(runId);
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      throw new ServiceError(
        `Run '${runId}' is already in terminal status '${run.status}'`,
        409,
        "RUN_ALREADY_TERMINAL",
      );
    }

    const task = this.taskService.requireTaskById(run.taskId);
    if (
      run.runKind === "execution" &&
      this.taskService.isExecutionRunSuperseded(task, run)
    ) {
      throw new ServiceError(
        `Run '${runId}' has been superseded by a newer execution run on task '${task.id}'`,
        409,
        "RUN_SUPERSEDED",
      );
    }

    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE task_runs
           SET status = 'running',
               pid = ?,
               external_session_id = COALESCE(?, external_session_id),
               adapter_state_json = ?,
               last_activity_at = ?
           WHERE id = ?`,
        )
        .run(
          pid,
          externalSessionId ?? null,
          this.stripPreStartLockWait(run.adapterState),
          now,
          runId,
        );

      if (run.runKind !== "execution") {
        return;
      }

      if (
        task.status === "ready" ||
        task.status === "queued" ||
        task.status === "changes_requested"
      ) {
        assertTaskTransition(task.status, "in_progress");
        this.db
          .prepare(
            "UPDATE tasks SET status = 'in_progress', active_run_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(runId, now, task.id);
      } else if (task.status === "in_progress" && task.activeRunId === null) {
        this.db
          .prepare(
            "UPDATE tasks SET active_run_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(runId, now, task.id);
      }
    })();
  }

  recordGitSyncOutcome(taskId: string, outcome: GitSyncOutcome): void {
    const task = this.taskService.requireTaskById(taskId);
    const targetRunRow = (task.activeRunId
      ? this.db
          .prepare(
            "SELECT * FROM task_runs WHERE id = ? AND run_kind = 'execution' LIMIT 1",
          )
          .get(task.activeRunId)
      : this.db
          .prepare(
            "SELECT * FROM task_runs WHERE task_id = ? AND run_kind = 'execution' ORDER BY attempt_no DESC, started_at DESC LIMIT 1",
          )
          .get(taskId)) as TaskRunRow | undefined;

    const targetRun = targetRunRow ? mapTaskRunRow(targetRunRow) : null;
    const now = Date.now();

    if (outcome.ok) {
      this.db.transaction(() => {
        if (targetRun && outcome.headCommitSha) {
          this.db
            .prepare(
              "UPDATE task_runs SET head_commit_sha = ?, last_activity_at = ? WHERE id = ?",
            )
            .run(outcome.headCommitSha, now, targetRun.id);
        }
        this.db
          .prepare("UPDATE tasks SET updated_at = ? WHERE id = ?")
          .run(now, taskId);
      })();
      return;
    }

    const conflicts = outcome.conflictingFiles ?? [];
    const hasConflicts = conflicts.length > 0;
    const category = hasConflicts ? "spec_conflict" : "tool_or_env_error";
    const title = hasConflicts ? "Git merge conflict aborted" : "Git sync aborted";

    const detailLines: string[] = [];
    if (outcome.error) {
      detailLines.push(outcome.error);
    }
    if (hasConflicts) {
      detailLines.push(
        "Conflicting files:",
        ...conflicts.map((filePath) => `- ${filePath}`),
      );
    }
    const detailMd =
      detailLines.length > 0 ? detailLines.join("\n") : "Git sync failed.";

    const activeRunId =
      targetRun && !TERMINAL_RUN_STATUSES.has(targetRun.status)
        ? targetRun.id
        : null;
    const reportedByMemberId =
      targetRun?.memberId ?? task.assigneeMemberId ?? task.creatorMemberId;

    this.taskService.blockTaskWithBlocker({
      projectId: task.projectId,
      taskId: task.id,
      runId: activeRunId,
      reportedByMemberId,
      ownerMemberId: task.creatorMemberId,
      category,
      title,
      detailMd,
      outcomeSummary: detailMd,
      statusSummary: title,
    });
  }

  /**
   * 进程退出安全网：
   * - consultation 或已被新 Run 接替的旧 execution Run 退出时仅更新该 task_runs 记录，绝不改写主任务状态或清空 active_run_id
   * - 当前活跃 execution Run：exitCode === 0 且仍为 starting/running 时置为 waiting_input（绝不猜 done），Task 保持 in_progress
   * - 当前活跃 execution Run：exitCode === 0 且已让出回合（waiting_lock/waiting_reply/paused_gate）时不覆盖
   * - 当前活跃 execution Run：exitCode !== 0 且未终态时标为 failed、Task 置 blocked 并生成 tool_or_env_error 卡点
   */
  handleProcessExit(runId: string, exitCode: number): void {
    const run = this.taskService.requireRunById(runId);
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      return;
    }

    const task = this.taskService.requireTaskById(run.taskId);
    const isNonPrimaryRun =
      run.runKind !== "execution" ||
      this.taskService.isExecutionRunSuperseded(task, run);

    if (isNonPrimaryRun) {
      const now = Date.now();
      if (exitCode === 0) {
        this.markRunExitedCleanly(run, now);
      } else {
        this.db
          .prepare(
            `UPDATE task_runs
             SET status = 'failed', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = ?
             WHERE id = ?`,
          )
          .run(
            now,
            now,
            `Non-primary (${run.runKind}) run exited with code ${exitCode}.`,
            runId,
          );
        this.revocationSet?.revoke(runId);
      }
      return;
    }

    if (exitCode === 0) {
      this.markRunExitedCleanly(run, Date.now());
      return;
    }

    this.taskService.failTask(
      runId,
      "PROCESS_EXIT_NON_ZERO",
      `Task run '${runId}' exited unexpectedly with exit code ${exitCode}.`,
    );
  }

  private markRunExitedCleanly(run: TaskRun, now: number): void {
    if (run.status === "starting" || run.status === "running") {
      this.db
        .prepare(
          "UPDATE task_runs SET status = 'waiting_input', pid = NULL, last_activity_at = ? WHERE id = ?",
        )
        .run(now, run.id);
    } else if (run.pid !== null) {
      this.db
        .prepare(
          "UPDATE task_runs SET pid = NULL, last_activity_at = ? WHERE id = ?",
        )
        .run(now, run.id);
    }
  }

  private tryCreateRunPlan(
    task: Task,
    selected: SelectedRunner,
    projectPriority: number,
    projectWorkspaceMode: ProjectWorkspaceMode,
    projectName: string,
  ): DispatchedRunPlan | null {
    const effective = this.tryResolveMemberConfig(
      task.projectId,
      task.assigneeMemberId!,
    );
    if (!effective) {
      return null;
    }

    const runner = this.runnerService.getRunnerById(selected.runnerId);
    if (!runner || runner.status !== "online") {
      return null;
    }

    return this.db.transaction((): DispatchedRunPlan | null => {
      const freshTask = this.taskService.requireTaskById(task.id);
      if (
        freshTask.activeRunId !== null ||
        (freshTask.status !== "ready" &&
          freshTask.status !== "queued" &&
          freshTask.status !== "changes_requested")
      ) {
        return null;
      }

      if (!this.hasRunnerCapacity(selected.runnerId, runner.maxConcurrentRuns)) {
        return null;
      }

      const attemptRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next_attempt FROM task_runs WHERE task_id = ? AND run_kind = 'execution'",
        )
        .get(freshTask.id) as { next_attempt: number };

      const runId = crypto.randomUUID();
      const now = Date.now();
      const workspaceMode = resolveWorkspaceMode(
        freshTask.workspaceMode,
        effective.defaultWorkspaceMode,
        projectWorkspaceMode,
      );
      const epicBranch = this.resolveEffectiveEpicBranch(freshTask);
      const branchName =
        workspaceMode === "git_worktree" &&
        freshTask.taskType !== "epic" &&
        epicBranch
          ? `${epicBranch}/${slugifyBranchSegment(freshTask.title)}-${freshTask.id.slice(0, 6)}`
          : epicBranch;
      const baseCommitSha = this.findLatestUpstreamHeadSha(freshTask.id);
      const externalSessionId =
        freshTask.status === "changes_requested"
          ? this.findLastExternalSessionId(
              freshTask.id,
              effective.memberId,
              effective.agentId,
            )
          : null;

      const combinedSkillIds = Array.from(
        new Set([...effective.skillIds, ...(freshTask.capabilityIds ?? [])]),
      );
      const { skills, syncedSkillHashes, capabilityPacks } = this.resolveSkillsPayload(
        combinedSkillIds,
      );
      const resolvedAgentId = this.resolveTargetAgentIdForRunner(
        freshTask,
        effective,
        capabilityPacks,
        runner.installedAgents,
      );
      const effectiveForRun = { ...effective, agentId: resolvedAgentId };
      const taskToken = this.signFreshTaskToken(
        freshTask.projectId,
        freshTask.id,
        runId,
        effectiveForRun,
        now,
      );

      this.db
        .prepare(
          `INSERT INTO task_runs (
             id, project_id, task_id, member_id, attempt_no, run_kind,
             runner_id, adapter_type, agent_id, external_session_id, pid,
             branch_name, base_commit_sha, head_commit_sha, worktree_path,
             adapter_state_json, synced_skill_hashes_json, status,
             started_at, last_activity_at, ended_at, outcome_summary
           )
           VALUES (?, ?, ?, ?, ?, 'execution', ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, '{}', ?, 'starting', ?, ?, NULL, NULL)`,
        )
        .run(
          runId,
          freshTask.projectId,
          freshTask.id,
          effective.memberId,
          attemptRow.next_attempt,
          runner.id,
          runner.adapterType,
          resolvedAgentId,
          externalSessionId,
          branchName,
          baseCommitSha,
          stringifyJson(syncedSkillHashes),
          now,
          now,
        );

      if (freshTask.requiredLocks.length > 0 && this.acquireStaticLocks) {
        const acquired = this.acquireStaticLocks({
          runnerId: runner.id,
          projectId: freshTask.projectId,
          taskId: freshTask.id,
          runId,
          requiredLocks: freshTask.requiredLocks,
          projectPriority,
          taskPriority: freshTask.priority,
        });
        if (!acquired) {
          this.db
            .prepare(
              "UPDATE task_runs SET status = 'waiting_lock', adapter_state_json = ? WHERE id = ?",
            )
            .run(stringifyJson({ preStartLockWait: true }), runId);
          if (freshTask.status !== "queued") {
            assertTaskTransition(freshTask.status, "queued");
          }
          this.db
            .prepare(
              "UPDATE tasks SET status = 'queued', active_run_id = ?, updated_at = ? WHERE id = ?",
            )
            .run(runId, now, freshTask.id);
          return null;
        }
      }

      assertTaskTransition(freshTask.status, "in_progress");
      this.db
        .prepare(
          "UPDATE tasks SET status = 'in_progress', active_run_id = ?, updated_at = ? WHERE id = ?",
        )
        .run(runId, now, freshTask.id);

      return this.buildDispatchedRunPlan({
        runId,
        taskId: freshTask.id,
        runnerId: runner.id,
        localPath: selected.localPath,
        workspaceMode,
        projectPriority,
        projectName,
        effective: effectiveForRun,
        skills,
        capabilityPacks,
        taskToken,
        branchName,
        baseCommitSha,
        externalSessionId,
      });
    })();
  }

  private hasRunnerCapacity(runnerId: string, maxConcurrentRuns: number): boolean {
    const activeRow = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM task_runs WHERE runner_id = ? AND status IN ('starting', 'running')",
      )
      .get(runnerId) as { count: number };
    return activeRow.count < maxConcurrentRuns;
  }

  private doesRunnerSatisfyTask(
    runner: Runner,
    effective: EffectiveMemberConfig,
    task: Task | undefined,
  ): boolean {
    if (
      effective.preferredRunnerId !== null &&
      runner.id !== effective.preferredRunnerId
    ) {
      return false;
    }
    const capabilityPacks = task?.capabilityIds?.length
      ? this.skillService.getSkillsByIds(task.capabilityIds)
      : [];
    const targetAgent = this.pickCandidateAgentId(
      task,
      effective,
      capabilityPacks,
      runner.installedAgents,
    );
    if (!targetAgent) {
      return false;
    }
    return effective.requiredCapabilities.every((cap) =>
      runner.capabilities.includes(cap),
    );
  }

  private resolveTargetAgentIdForRunner(
    task: Task,
    effective: EffectiveMemberConfig,
    capabilityPacks: ReadonlyArray<Skill>,
    installedAgents: ReadonlyArray<string>,
  ): string {
    return (
      this.pickCandidateAgentId(
        task,
        effective,
        capabilityPacks,
        installedAgents,
      ) ?? effective.agentId
    );
  }

  private pickCandidateAgentId(
    task: Task | undefined,
    effective: EffectiveMemberConfig,
    capabilityPacks: ReadonlyArray<Skill>,
    installedAgents: ReadonlyArray<string>,
  ): string | null {
    const explicitTaskAgent = task?.preferredAgentId?.trim() || null;
    if (explicitTaskAgent) {
      return installedAgents.includes(explicitTaskAgent)
        ? explicitTaskAgent
        : null;
    }

    if (effective.memberId !== AUTO_WORKER_MEMBER_ID) {
      return installedAgents.includes(effective.agentId)
        ? effective.agentId
        : null;
    }

    for (const cap of capabilityPacks) {
      if (
        cap.preferredAgentId &&
        installedAgents.includes(cap.preferredAgentId)
      ) {
        return cap.preferredAgentId;
      }
    }

    if (installedAgents.includes(effective.agentId)) {
      return effective.agentId;
    }

    for (const fallbackCli of AUTO_CLI_PRIORITY) {
      if (installedAgents.includes(fallbackCli)) {
        return fallbackCli;
      }
    }

    return installedAgents[0] ?? null;
  }

  private resolveSkillsPayload(skillIds: string[]): {
    skills: SkillSyncItem[];
    syncedSkillHashes: Record<string, string>;
    capabilityPacks: Skill[];
  } {
    const capabilityPacks = this.skillService.getSkillsByIds(skillIds);
    const skills = this.skillService.getSkillBundlePayload(skillIds);
    const syncedSkillHashes: Record<string, string> = {};
    for (const skill of skills) {
      syncedSkillHashes[skill.skillId] = skill.contentHash;
    }
    return { skills, syncedSkillHashes, capabilityPacks };
  }

  private signFreshTaskToken(
    projectId: string,
    taskId: string,
    runId: string,
    effective: EffectiveMemberConfig,
    nowMs: number,
  ): string {
    const exp = Math.floor(nowMs / 1000) + this.taskTokenTtlSec;
    return signTaskToken(
      {
        projectId,
        taskId,
        runId,
        memberId: effective.memberId,
        roleProfileId: effective.roleProfileId,
        exp,
      },
      this.tokenSecret,
    );
  }

  private buildDispatchedRunPlan(params: {
    runId: string;
    taskId: string;
    runnerId: string;
    localPath: string;
    workspaceMode: ProjectWorkspaceMode;
    projectPriority: number;
    projectName: string;
    effective: EffectiveMemberConfig;
    skills: SkillSyncItem[];
    capabilityPacks?: Skill[];
    taskToken: string;
    branchName: string | null;
    baseCommitSha: string | null;
    externalSessionId: string | null;
  }): DispatchedRunPlan {
    const updatedTask = this.taskService.requireTaskById(params.taskId);
    const parentTitle = updatedTask.parentTaskId
      ? (
          this.db
            .prepare("SELECT title FROM tasks WHERE id = ? LIMIT 1")
            .get(updatedTask.parentTaskId) as { title: string } | undefined
        )?.title ?? null
      : null;
    const capabilityPacks =
      params.capabilityPacks ??
      (updatedTask.capabilityIds?.length
        ? this.skillService.getSkillsByIds(updatedTask.capabilityIds)
        : []);
    const outputLanguage = readStudioOutputLanguage(this.db);
    const briefMd = buildTaskBriefMd(
      updatedTask,
      params.projectName,
      parentTitle,
      capabilityPacks,
      outputLanguage,
    );

    const runRow = assertFound(
      this.db
        .prepare("SELECT * FROM task_runs WHERE id = ? LIMIT 1")
        .get(params.runId) as TaskRunRow | undefined,
      "Dispatched run missing after update",
      "INTERNAL_ERROR",
    );

    const startMessage: RunStartMessage = {
      type: "run.start",
      runId: params.runId,
      taskToken: params.taskToken,
      projectId: updatedTask.projectId,
      taskId: updatedTask.id,
      agentId: params.effective.agentId,
      localPath: params.localPath,
      workspaceMode: params.workspaceMode,
      briefMd,
      skills: params.skills,
      memberId: params.effective.memberId,
      roleProfileId: params.effective.roleProfileId,
      runKind: "execution",
      model: params.effective.model,
      effort: params.effective.effort,
      systemPrompt: params.effective.systemPrompt,
      branchName: params.branchName,
      baseCommitSha: params.baseCommitSha,
      externalSessionId: params.externalSessionId,
    };

    return {
      runnerId: params.runnerId,
      run: mapTaskRunRow(runRow),
      task: updatedTask,
      projectPriority: params.projectPriority,
      requiredLocks: updatedTask.requiredLocks,
      startMessage,
    };
  }

  private tryResolveMemberConfig(
    projectId: string,
    memberId: string,
  ): EffectiveMemberConfig | null {
    try {
      return this.memberService.resolveEffectiveMemberConfig(projectId, memberId);
    } catch (err) {
      if (
        err instanceof ServiceError &&
        err.code === "PROJECT_MEMBER_NOT_FOUND" &&
        memberId === AUTO_WORKER_MEMBER_ID
      ) {
        return this.resolveGlobalAutoWorkerConfig(projectId);
      }
      if (
        err instanceof ServiceError &&
        (err.code === "PROJECT_MEMBER_NOT_FOUND" || err.code === "MEMBER_NOT_FOUND")
      ) {
        return null;
      }
      throw err;
    }
  }

  private resolveGlobalAutoWorkerConfig(
    projectId: string,
  ): EffectiveMemberConfig | null {
    const row = this.db
      .prepare(
        `SELECT m.id, m.kind, m.display_name, m.user_id, m.role_profile_id, m.preferred_runner_id,
                m.agent_override_json, m.is_active,
                rp.slug AS role_slug, rp.name AS role_name, rp.department, rp.tier,
                rp.system_prompt, rp.skill_ids_json,
                rp.default_agent_id, rp.default_model, rp.default_effort,
                rp.required_capabilities_json, rp.default_workspace_mode, rp.permissions_json
         FROM members m
         INNER JOIN role_profiles rp ON rp.id = m.role_profile_id
         WHERE m.id = ? LIMIT 1`,
      )
      .get(AUTO_WORKER_MEMBER_ID) as
      | {
          id: string;
          kind: string;
          display_name: string;
          user_id: string | null;
          role_profile_id: string;
          preferred_runner_id: string | null;
          agent_override_json: string;
          is_active: number;
          role_slug: string;
          role_name: string;
          department: string;
          tier: string;
          system_prompt: string;
          skill_ids_json: string;
          default_agent_id: string;
          default_model: string | null;
          default_effort: string | null;
          required_capabilities_json: string;
          default_workspace_mode: string;
          permissions_json: string;
        }
      | undefined;

    if (!row || row.is_active !== 1) {
      return null;
    }

    const override = AgentOverrideSchema.parse(
      parseJson<Record<string, unknown>>(row.agent_override_json, {}),
    );
    return {
      projectId,
      memberId: row.id,
      kind: MemberKindSchema.parse(row.kind),
      displayName: row.display_name,
      userId: row.user_id,
      roleProfileId: row.role_profile_id,
      roleSlug: row.role_slug,
      roleName: row.role_name,
      department: RoleDepartmentSchema.parse(row.department),
      tier: RoleTierSchema.parse(row.tier),
      systemPrompt: row.system_prompt,
      skillIds: Array.from(
        new Set([
          ...parseJson<string[]>(row.skill_ids_json, []),
          ...(override.extraSkillIds ?? []),
        ]),
      ),
      agentId: override.agentId ?? row.default_agent_id,
      model: override.model ?? row.default_model,
      effort: override.effort ?? row.default_effort,
      requiredCapabilities: parseJson<string[]>(row.required_capabilities_json, []),
      preferredRunnerId: row.preferred_runner_id,
      defaultWorkspaceMode: WorkspaceModeSchema.parse(row.default_workspace_mode),
      permissions: RolePermissionsSchema.parse(
        parseJson<Record<string, unknown>>(row.permissions_json, {}),
      ),
      enabled: true,
    };
  }

  private computeUpstreamLocalityHits(taskId: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT tr.runner_id
         FROM task_dependencies td
         INNER JOIN task_runs tr ON tr.task_id = td.depends_on_task_id
         WHERE td.task_id = ?
           AND tr.run_kind = 'execution'
           AND tr.id = (
             SELECT tr2.id
             FROM task_runs tr2
             WHERE tr2.task_id = td.depends_on_task_id
               AND tr2.run_kind = 'execution'
             ORDER BY (tr2.status = 'succeeded') DESC, tr2.attempt_no DESC, tr2.started_at DESC
             LIMIT 1
           )`,
      )
      .all(taskId) as Array<{ runner_id: string }>;

    const hits = new Map<string, number>();
    for (const row of rows) {
      hits.set(row.runner_id, (hits.get(row.runner_id) ?? 0) + 1);
    }
    return hits;
  }

  private selectBestRunnerCandidate(
    task: Task,
    effective: EffectiveMemberConfig,
    localityHits: Map<string, number>,
  ): SelectedRunner | null {
    const candidates = this.db
      .prepare(
        `SELECT r.id, r.installed_agents_json, r.capabilities_json, r.max_concurrent_runs,
                b.local_path, b.is_primary,
                (SELECT COUNT(*) FROM task_runs tr
                 WHERE tr.runner_id = r.id AND tr.status IN ('starting', 'running')) AS active_runs
         FROM runners r
         INNER JOIN runner_project_bindings b ON b.runner_id = r.id
         WHERE b.project_id = ?
           AND b.enabled = 1
           AND r.status = 'online'`,
      )
      .all(task.projectId) as CandidateRunnerRow[];

    const capabilityPacks = task.capabilityIds?.length
      ? this.skillService.getSkillsByIds(task.capabilityIds)
      : [];

    const eligible = candidates
      .filter((candidate) => {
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
        if (
          !this.pickCandidateAgentId(
            task,
            effective,
            capabilityPacks,
            installedAgents,
          )
        ) {
          return false;
        }
        const capabilities = parseJson<string[]>(candidate.capabilities_json, []);
        if (
          !effective.requiredCapabilities.every((cap) =>
            capabilities.includes(cap),
          )
        ) {
          return false;
        }
        return candidate.max_concurrent_runs - candidate.active_runs > 0;
      })
      .map((candidate) => ({
        runnerId: candidate.id,
        localPath: candidate.local_path,
        localityScore: localityHits.get(candidate.id) ?? 0,
        isPrimary: candidate.is_primary,
        remainingSlots: candidate.max_concurrent_runs - candidate.active_runs,
      }));

    if (eligible.length === 0) {
      return null;
    }

    eligible.sort((a, b) => {
      if (b.localityScore !== a.localityScore) {
        return b.localityScore - a.localityScore;
      }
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
    };
  }

  private resolveEffectiveEpicBranch(task: Task): string | null {
    if (task.epicBranch) {
      return task.epicBranch;
    }
    let parentId = task.parentTaskId;
    const visited = new Set<string>();
    const stmt = this.db.prepare(
      "SELECT parent_task_id, epic_branch FROM tasks WHERE id = ? LIMIT 1",
    );

    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const row = stmt.get(parentId) as
        | { parent_task_id: string | null; epic_branch: string | null }
        | undefined;
      if (!row) {
        break;
      }
      if (row.epic_branch) {
        return row.epic_branch;
      }
      parentId = row.parent_task_id;
    }
    return null;
  }

  private findLatestUpstreamHeadSha(taskId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT tr.head_commit_sha
         FROM task_dependencies td
         INNER JOIN task_runs tr ON tr.task_id = td.depends_on_task_id
         WHERE td.task_id = ?
           AND tr.run_kind = 'execution'
           AND tr.head_commit_sha IS NOT NULL
         ORDER BY (tr.status = 'succeeded') DESC, tr.ended_at DESC, tr.started_at DESC
         LIMIT 1`,
      )
      .get(taskId) as { head_commit_sha: string } | undefined;
    return row?.head_commit_sha ?? null;
  }

  private findLastExternalSessionId(
    taskId: string,
    memberId: string,
    agentId: string,
  ): string | null {
    const row = this.db
      .prepare(
        `SELECT external_session_id
         FROM task_runs
         WHERE task_id = ?
           AND run_kind = 'execution'
           AND member_id = ?
           AND agent_id = ?
           AND external_session_id IS NOT NULL
         ORDER BY attempt_no DESC, started_at DESC
         LIMIT 1`,
      )
      .get(taskId, memberId, agentId) as { external_session_id: string } | undefined;
    return row?.external_session_id ?? null;
  }

  private stripPreStartLockWait(adapterState: Record<string, unknown>): string {
    if (!("preStartLockWait" in adapterState)) {
      return stringifyJson(adapterState);
    }
    const { preStartLockWait: _removed, ...rest } = adapterState;
    return stringifyJson(rest);
  }
}
