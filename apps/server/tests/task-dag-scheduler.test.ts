import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { ServerToRunnerMessageSchema } from "@gamestudio/protocol";
import { loadServerConfig, type ServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AuthService } from "../src/auth/auth-service.js";
import { TaskTokenRevocationSet, verifyTaskToken } from "../src/auth/tokens.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { seedBuiltInStudioPresets } from "../src/services/seed-presets.js";
import { ProjectService } from "../src/services/project-service.js";
import { RunnerService } from "../src/services/runner-service.js";
import { MemberService } from "../src/services/member-service.js";
import { SkillService } from "../src/services/skill-service.js";
import { DagService } from "../src/services/dag-service.js";
import { TaskService } from "../src/services/task-service.js";
import { SchedulerService } from "../src/services/scheduler-service.js";

const tempDirs: string[] = [];

function setupContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-dag-test-"));
  tempDirs.push(dir);
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dir,
    STUDIO_ADMIN_PASSWORD: "test-password",
    STUDIO_TOKEN_SECRET: "test-secret-key-0123456789abcdef",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);

  const projectService = new ProjectService(db);
  const runnerService = new RunnerService(db);
  const memberService = new MemberService(db);
  const skillService = new SkillService(db);
  const revocationSet = new TaskTokenRevocationSet();
  const dagService = new DagService(db);
  const epicGateSignals: Array<{ projectId: string; epicId: string; childIds: string[] }> = [];
  const taskService = new TaskService(db, {
    dagService,
    memberService,
    revocationSet,
    onEpicNeedsFinalGate: ({ projectId, epicTask, childIds }) => {
      epicGateSignals.push({ projectId, epicId: epicTask.id, childIds });
    },
  });
  const schedulerService = new SchedulerService(db, {
    taskService,
    dagService,
    projectService,
    runnerService,
    skillService,
    memberService,
    revocationSet,
    config,
  });

  return {
    db,
    config,
    authService,
    adminUserId,
    producerMemberId,
    projectService,
    runnerService,
    memberService,
    skillService,
    revocationSet,
    dagService,
    taskService,
    schedulerService,
    epicGateSignals,
  };
}

function createAgentMember(
  memberService: MemberService,
  roleSlug: string,
  displayName: string,
  preferredRunnerId: string | null = null,
) {
  const role = memberService.getRoleProfileBySlug(roleSlug);
  if (!role) {
    throw new Error(`Missing role ${roleSlug}`);
  }
  return memberService.createMember({
    kind: "agent",
    displayName,
    roleProfileId: role.id,
    preferredRunnerId,
  });
}

function registerOnlineRunner(
  authService: AuthService,
  runnerService: RunnerService,
  name: string,
  osName: "darwin" | "win32" | "linux",
  installedAgents: string[],
  capabilities: string[] = [],
  maxConcurrentRuns = 4,
) {
  const token = authService.createRunnerToken(name);
  return runnerService.registerRunner(token.id, {
    name,
    os: osName,
    arch: osName === "darwin" ? "arm64" : "x64",
    installedAgents,
    capabilities,
    maxConcurrentRuns,
  });
}

function expectServiceError(fn: () => unknown, statusCode: number, code?: string) {
  try {
    fn();
    expect.unreachable(`Expected ServiceError(${statusCode})`);
  } catch (err) {
    expect(err).toBeInstanceOf(ServiceError);
    const serviceErr = err as ServiceError;
    expect(serviceErr.statusCode).toBe(statusCode);
    if (code) {
      expect(serviceErr.code).toBe(code);
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("DagService: cycle detection, cross-project rejection, and ready propagation", () => {
  it("rejects cyclic (A->B->C->A), self, and cross-project dependencies with 400 and promotes backlog tasks when deps finish", () => {
    const ctx = setupContext();
    try {
      const frostTd = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      });
      const bubble = ctx.projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
      });

      const macRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-1",
        "darwin",
        ["opencode2", "codex", "antigravity"],
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
        isPrimary: true,
      });

      const clientAgent = createAgentMember(ctx.memberService, "client-dev", "Client Dev");
      ctx.memberService.assignMemberToProject({
        projectId: frostTd.id,
        memberId: clientAgent.id,
      });

      const tA = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Task A",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        status: "backlog",
      });
      const tB = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Task B",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        status: "backlog",
      });
      const tC = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Task C",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        status: "backlog",
      });
      const tOtherProject = ctx.taskService.createTask({
        projectId: bubble.id,
        title: "Bubble Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });

      ctx.dagService.addDependency(frostTd.id, tB.id, tA.id);
      ctx.dagService.addDependency(frostTd.id, tC.id, tB.id);

      // Adding A depends on C completes A -> B -> C -> A cycle
      expectServiceError(
        () => ctx.dagService.addDependency(frostTd.id, tA.id, tC.id),
        400,
        "CYCLIC_DEPENDENCY",
      );
      // Self dependency
      expectServiceError(
        () => ctx.dagService.addDependency(frostTd.id, tA.id, tA.id),
        400,
        "CYCLIC_DEPENDENCY",
      );
      // Cross-project dependency
      expectServiceError(
        () => ctx.dagService.addDependency(frostTd.id, tA.id, tOtherProject.id),
        400,
        "CROSS_PROJECT_DEPENDENCY",
      );

      // Adding an unsatisfied dependency to an already 'ready' task must throw 409 (never bypass state machine ready -> backlog)
      const readyStandalone = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Already Ready Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });
      expect(readyStandalone.status).toBe("ready");
      expectServiceError(
        () => ctx.dagService.addDependency(frostTd.id, readyStandalone.id, tA.id),
        409,
        "INVALID_TASK_STATE",
      );
      expect(ctx.taskService.getTaskById(readyStandalone.id)?.status).toBe("ready");

      // Adding an already-satisfied ('done') dependency to a 'ready' task is permitted and keeps 'ready'
      const alreadyDoneDep = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Already Done Dep",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });
      ctx.taskService.transitionStatus(alreadyDoneDep.id, "in_progress");
      ctx.taskService.transitionStatus(alreadyDoneDep.id, "done");
      ctx.dagService.addDependency(frostTd.id, readyStandalone.id, alreadyDoneDep.id);
      expect(ctx.taskService.getTaskById(readyStandalone.id)?.status).toBe("ready");

      // T1 -> T3 done dependency + T2 -> T4 artifact_ready dependency + unrelated draft
      const t1 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T1 Config",
        taskType: "config",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientAgent.id,
      });
      const t3 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T3 Client",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientAgent.id,
        status: "backlog",
      });
      ctx.dagService.addDependency(frostTd.id, t3.id, t1.id, "done");

      const t2 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T2 Art",
        taskType: "art",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientAgent.id,
      });
      const t4 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T4 Integration",
        taskType: "qa",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientAgent.id,
        status: "backlog",
      });
      ctx.dagService.addDependency(frostTd.id, t4.id, t2.id, "artifact_ready");

      const draftTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Unscheduled Draft",
        taskType: "design",
        creatorMemberId: ctx.producerMemberId,
        status: "backlog",
      });

      const plans = ctx.schedulerService.dispatchReadyTasks();
      const t1Plan = plans.find((p) => p.task.id === t1.id);
      const t2Plan = plans.find((p) => p.task.id === t2.id);
      expect(t1Plan).toBeDefined();
      expect(t2Plan).toBeDefined();
      expect(plans.find((p) => p.task.id === t3.id)).toBeUndefined();
      expect(plans.find((p) => p.task.id === t4.id)).toBeUndefined();

      expect(ctx.dagService.evaluateReadyTasks(frostTd.id)).toEqual([]);

      // Completing T1 promotes T3 from backlog -> ready
      const completedT1 = ctx.taskService.completeTask(t1Plan!.run.id, {
        summaryMd: "T1 finished",
      });
      expect(completedT1.task.status).toBe("done");
      expect(completedT1.unblockedTaskIds).toEqual([t3.id]);
      expect(ctx.taskService.getTaskById(t3.id)?.status).toBe("ready");
      expect(ctx.taskService.getTaskById(t4.id)?.status).toBe("backlog");
      expect(ctx.taskService.getTaskById(draftTask.id)?.status).toBe("backlog");

      // Uploading an artifact for T2 satisfies artifact_ready while T2 is still in_progress
      ctx.db
        .prepare(
          `INSERT INTO artifacts (id, project_id, task_id, run_id, uploaded_by_member_id, kind, name, storage_rel_path, mime_type, size_bytes, created_at)
           VALUES ('art-1', ?, ?, ?, ?, 'image', 'icon.png', 'p/t/a/icon.png', 'image/png', 1024, ?)`,
        )
        .run(frostTd.id, t2.id, t2Plan!.run.id, clientAgent.id, Date.now());

      expect(ctx.dagService.evaluateReadyTasks(frostTd.id)).toEqual([t4.id]);
      expect(ctx.taskService.getTaskById(t4.id)?.status).toBe("ready");

      // Diamond DAG (dRoot -> dLeft, dRoot -> dRight, dLeft+dRight -> dJoin) must be permitted and wait for BOTH parents
      const dRoot = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Diamond Root",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
      });
      const dLeft = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Diamond Left",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        dependsOnTaskIds: [dRoot.id],
      });
      const dRight = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Diamond Right",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        dependsOnTaskIds: [dRoot.id],
      });
      const dJoin = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Diamond Join",
        taskType: "qa",
        creatorMemberId: ctx.producerMemberId,
        dependsOnTaskIds: [dLeft.id, dRight.id],
      });
      expect(dJoin.status).toBe("backlog");

      ctx.taskService.transitionStatus(dRoot.id, "in_progress");
      ctx.taskService.transitionStatus(dRoot.id, "done");
      expect(new Set(ctx.dagService.evaluateReadyTasks(frostTd.id))).toEqual(
        new Set([dLeft.id, dRight.id]),
      );

      ctx.taskService.transitionStatus(dLeft.id, "in_progress");
      ctx.taskService.transitionStatus(dLeft.id, "done");
      expect(ctx.dagService.evaluateReadyTasks(frostTd.id)).toEqual([]);
      expect(ctx.taskService.getTaskById(dJoin.id)?.status).toBe("backlog");

      ctx.taskService.transitionStatus(dRight.id, "in_progress");
      ctx.taskService.transitionStatus(dRight.id, "done");
      expect(ctx.dagService.evaluateReadyTasks(frostTd.id)).toEqual([dJoin.id]);
      expect(ctx.taskService.getTaskById(dJoin.id)?.status).toBe("ready");
    } finally {
      ctx.db.close();
    }
  });
});

describe("TaskService & DagService: Epic rollup with mixed terminal states", () => {
  it("keeps Epic in_progress after handoffToChildren and rolls up on done+cancelled mix for both requireFinalGate=0 and 1", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      });
      const macRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-1",
        "darwin",
        ["antigravity", "opencode2", "codex"],
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
        isPrimary: true,
      });

      const orchestrator = createAgentMember(
        ctx.memberService,
        "producer-orchestrator",
        "Orchestrator",
      );
      const clientDev = createAgentMember(ctx.memberService, "client-dev", "Client Dev");
      ctx.memberService.assignMemberToProject({
        projectId: project.id,
        memberId: orchestrator.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: project.id,
        memberId: clientDev.id,
      });

      // Epic 1: requireFinalGate = false
      const epicAuto = ctx.taskService.createTask({
        projectId: project.id,
        title: "Frost Tower Auto",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: orchestrator.id,
        requireFinalGate: false,
        epicBranch: "studio/frost-auto",
      });

      const [epicPlan1] = ctx.schedulerService.dispatchReadyTasks();
      expect(epicPlan1.task.id).toBe(epicAuto.id);

      const child1 = ctx.taskService.createSubtask(epicPlan1.run, {
        title: "Config",
        roleSlug: "client-dev",
      });
      const child2 = ctx.taskService.createSubtask(epicPlan1.run, {
        title: "Optional Bonus",
        roleSlug: "client-dev",
      });
      const child3 = ctx.taskService.createSubtask(epicPlan1.run, {
        title: "Ability",
        assigneeMemberId: clientDev.id,
        dependsOnTaskIds: [child1.id],
      });
      expect(child1.status).toBe("ready");
      expect(child1.assigneeMemberId).toBe(clientDev.id);
      expect(child1.epicBranch).toBe("studio/frost-auto");
      expect(child3.status).toBe("backlog");

      // Handoff only closes orchestrator run; Epic stays in_progress
      const handoffResult = ctx.taskService.completeTask(epicPlan1.run.id, {
        summaryMd: "Delegated to subtasks",
        handoffToChildren: true,
      });
      expect(handoffResult.run.status).toBe("succeeded");
      expect(handoffResult.task.status).toBe("in_progress");
      expect(handoffResult.task.activeRunId).toBeNull();
      expect(handoffResult.epicRollup).toEqual({ action: "none", childIds: [] });

      // Client dev cannot call createSubtask (403)
      const childPlans = ctx.schedulerService.dispatchReadyTasks();
      const child1Plan = childPlans.find((p) => p.task.id === child1.id)!;
      const child2Plan = childPlans.find((p) => p.task.id === child2.id)!;
      expectServiceError(
        () =>
          ctx.taskService.createSubtask(child1Plan.run, {
            title: "Unauthorized Subtask",
          }),
        403,
        "FORBIDDEN_CREATE_TASK",
      );

      // Complete child1 -> unlocks child3; Epic still in_progress
      const c1Done = ctx.taskService.completeTask(child1Plan.run.id, {
        summaryMd: "C1 done",
      });
      expect(c1Done.unblockedTaskIds).toEqual([child3.id]);
      expect(c1Done.epicRollup.action).toBe("none");
      expect(ctx.taskService.getTaskById(epicAuto.id)?.status).toBe("in_progress");

      // Cancel child2 -> Epic still in_progress while child3 is pending
      const c2Cancel = ctx.taskService.cancelTask(child2.id);
      expect(c2Cancel.cancelledRunIds).toEqual([child2Plan.run.id]);
      expect(c2Cancel.epicRollup.action).toBe("none");
      expect(ctx.taskService.getTaskById(epicAuto.id)?.status).toBe("in_progress");

      // Dispatch and complete child3 -> Epic automatically rolls up to done
      const [child3Plan] = ctx.schedulerService.dispatchReadyTasks();
      expect(child3Plan.task.id).toBe(child3.id);
      const c3Done = ctx.taskService.completeTask(child3Plan.run.id, {
        summaryMd: "C3 done",
      });
      expect(c3Done.epicRollup.action).toBe("auto_done");
      expect(new Set(c3Done.epicRollup.childIds)).toEqual(new Set([child1.id, child3.id]));
      const epicAfterAuto = ctx.taskService.getTaskById(epicAuto.id)!;
      expect(epicAfterAuto.status).toBe("done");
      expect(epicAfterAuto.progressPct).toBe(100);

      // Epic 2: requireFinalGate = true
      const epicGated = ctx.taskService.createTask({
        projectId: project.id,
        title: "Frost Tower Gated",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: orchestrator.id,
        requireFinalGate: true,
      });
      const [epicPlan2] = ctx.schedulerService.dispatchReadyTasks();
      const gatedChild1 = ctx.taskService.createSubtask(epicPlan2.run, {
        title: "Core Work",
        assigneeMemberId: clientDev.id,
      });
      const gatedChild2 = ctx.taskService.createSubtask(epicPlan2.run, {
        title: "Cut Scope",
        assigneeMemberId: clientDev.id,
      });
      ctx.taskService.completeTask(epicPlan2.run.id, {
        summaryMd: "Split",
        handoffToChildren: true,
      });

      const gatedPlans = ctx.schedulerService.dispatchReadyTasks();
      const gc1Plan = gatedPlans.find((p) => p.task.id === gatedChild1.id)!;
      ctx.taskService.completeTask(gc1Plan.run.id, { summaryMd: "Core done" });

      // Cancelling the only remaining non-done child triggers final gate rollup
      const cancelGc2 = ctx.taskService.cancelTask(gatedChild2.id);
      expect(cancelGc2.epicRollup).toEqual({
        action: "create_final_gate",
        childIds: [gatedChild1.id],
      });
      expect(ctx.taskService.getTaskById(epicGated.id)?.status).toBe("in_review");
      expect(ctx.epicGateSignals).toEqual([
        {
          projectId: project.id,
          epicId: epicGated.id,
          childIds: [gatedChild1.id],
        },
      ]);

      // All-cancelled children (0 done) must NOT roll up to done
      const epicAllCancelled = ctx.taskService.createTask({
        projectId: project.id,
        title: "Cancelled Children Epic",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: orchestrator.id,
      });
      const [epicPlan3] = ctx.schedulerService.dispatchReadyTasks();
      const onlyChild = ctx.taskService.createSubtask(epicPlan3.run, {
        title: "Only Child",
        assigneeMemberId: clientDev.id,
      });
      ctx.taskService.completeTask(epicPlan3.run.id, {
        summaryMd: "Split",
        handoffToChildren: true,
      });
      const cancelOnly = ctx.taskService.cancelTask(onlyChild.id);
      expect(cancelOnly.epicRollup).toEqual({ action: "none", childIds: [] });
      expect(ctx.taskService.getTaskById(epicAllCancelled.id)?.status).toBe("in_progress");
    } finally {
      ctx.db.close();
    }
  });
});

describe("Process-exit safety net, explicit failure, and cascade cancellation", () => {
  it("marks exitCode=0 without terminal MCP call as waiting_input while preserving in_progress, blocks on exitCode=1/failTask, and cascades cancelTask", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      });
      const macRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-1",
        "darwin",
        ["antigravity", "opencode2"],
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
      });

      const orchestrator = createAgentMember(
        ctx.memberService,
        "producer-orchestrator",
        "Orchestrator",
      );
      const clientDev = createAgentMember(ctx.memberService, "client-dev", "Client Dev");
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: orchestrator.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: clientDev.id });

      // 1) Process exit code 0 safety net
      const task1 = ctx.taskService.createTask({
        projectId: project.id,
        title: "Safety Net Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientDev.id,
      });
      const [plan1] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(plan1.run.id, 1001, "ext-1");
      ctx.schedulerService.handleProcessExit(plan1.run.id, 0);

      const run1After = ctx.taskService.getRunById(plan1.run.id)!;
      const task1After = ctx.taskService.getTaskById(task1.id)!;
      expect(run1After.status).toBe("waiting_input");
      expect(run1After.endedAt).toBeNull();
      expect(run1After.pid).toBeNull();
      expect(task1After.status).toBe("in_progress");
      expect(ctx.revocationSet.isRevoked(plan1.run.id)).toBe(false);

      // Process exit 0 while waiting_reply (turn-yielded) must NOT overwrite waiting_reply
      const taskYield = ctx.taskService.createTask({
        projectId: project.id,
        title: "Turn Yield Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientDev.id,
      });
      const [planYield] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(planYield.run.id, 1004, "ext-yield");
      ctx.db
        .prepare("UPDATE task_runs SET status = 'waiting_reply' WHERE id = ?")
        .run(planYield.run.id);
      ctx.schedulerService.handleProcessExit(planYield.run.id, 0);
      expect(ctx.taskService.getRunById(planYield.run.id)?.status).toBe("waiting_reply");
      expect(ctx.taskService.getTaskById(taskYield.id)?.status).toBe("in_progress");

      // Process exit 0 after completeTask must remain succeeded
      ctx.taskService.completeTask(plan1.run.id, { summaryMd: "Actually finished" });
      ctx.schedulerService.handleProcessExit(plan1.run.id, 0);
      expect(ctx.taskService.getRunById(plan1.run.id)?.status).toBe("succeeded");
      expect(ctx.revocationSet.isRevoked(plan1.run.id)).toBe(true);

      // 2) Non-zero process exit creates tool_or_env_error blocker and revokes token
      const task2 = ctx.taskService.createTask({
        projectId: project.id,
        title: "Crash Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientDev.id,
      });
      const [plan2] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(plan2.run.id, 1002);
      ctx.schedulerService.handleProcessExit(plan2.run.id, 1);

      expect(ctx.taskService.getRunById(plan2.run.id)?.status).toBe("failed");
      const task2After = ctx.taskService.getTaskById(task2.id)!;
      expect(task2After.status).toBe("blocked");
      expect(task2After.activeRunId).toBeNull();
      expect(ctx.revocationSet.isRevoked(plan2.run.id)).toBe(true);
      const blocker2 = ctx.db
        .prepare("SELECT category, status FROM blockers WHERE task_id = ?")
        .get(task2.id) as { category: string; status: string };
      expect(blocker2).toEqual({ category: "tool_or_env_error", status: "open" });

      // 3) Explicit failTask
      const task3 = ctx.taskService.createTask({
        projectId: project.id,
        title: "Explicit Fail Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: clientDev.id,
      });
      const [plan3] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(plan3.run.id, 1003);
      const failRes = ctx.taskService.failTask(
        plan3.run.id,
        "UNITY_COMPILE_ERROR",
        "CS0246 missing type",
      );
      expect(failRes.run.status).toBe("failed");
      expect(failRes.task.status).toBe("blocked");
      expect(failRes.blocker.category).toBe("tool_or_env_error");
      expect(failRes.blocker.title).toBe("UNITY_COMPILE_ERROR");
      expect(ctx.revocationSet.isRevoked(plan3.run.id)).toBe(true);

      // 4) Cascade cancelTask
      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Epic to Cancel",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: orchestrator.id,
      });
      const [epicPlan] = ctx.schedulerService.dispatchReadyTasks();
      const subDone = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Already Done Subtask",
        assigneeMemberId: clientDev.id,
      });
      const subRunning = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Running Subtask",
        assigneeMemberId: clientDev.id,
      });
      const subBacklog = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Backlog Subtask",
        assigneeMemberId: clientDev.id,
        dependsOnTaskIds: [subRunning.id],
      });
      ctx.taskService.completeTask(epicPlan.run.id, {
        summaryMd: "Split",
        handoffToChildren: true,
      });

      const subPlans = ctx.schedulerService.dispatchReadyTasks();
      const subDonePlan = subPlans.find((p) => p.task.id === subDone.id)!;
      const subRunningPlan = subPlans.find((p) => p.task.id === subRunning.id)!;
      ctx.taskService.completeTask(subDonePlan.run.id, { summaryMd: "Sub done" });

      const cancelResult = ctx.taskService.cancelTask(epic.id);
      expect(cancelResult.task.status).toBe("cancelled");
      expect(cancelResult.cancelledRunIds).toEqual([subRunningPlan.run.id]);
      expect(new Set(cancelResult.cancelledTaskIds)).toEqual(
        new Set([epic.id, subRunning.id, subBacklog.id]),
      );
      // Already done child must stay done
      expect(ctx.taskService.getTaskById(subDone.id)?.status).toBe("done");
      expect(ctx.taskService.getTaskById(subRunning.id)?.status).toBe("cancelled");
      expect(ctx.taskService.getTaskById(subBacklog.id)?.status).toBe("cancelled");
      expect(ctx.taskService.getRunById(subRunningPlan.run.id)?.status).toBe("cancelled");
      expect(ctx.revocationSet.isRevoked(subRunningPlan.run.id)).toBe(true);
    } finally {
      ctx.db.close();
    }
  });
});

describe("SchedulerService: locality affinity, project priority, paused freeze, and git sync outcomes", () => {
  it("prefers upstream runner for shared_locked downstream tasks, enforces project priority under slot pressure, freezes paused projects, and records git outcomes", () => {
    const ctx = setupContext();
    try {
      const frostTd = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
        priority: 80,
        defaultWorkspaceMode: "shared_locked",
      });
      const bubble = ctx.projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
        priority: 50,
        defaultWorkspaceMode: "shared_locked",
      });

      // Mac is primary, Win is secondary
      const macRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "MacBook-M3",
        "darwin",
        ["antigravity", "opencode2", "codex"],
        ["unity-mac"],
        4,
      );
      const winRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Win-RTX4090",
        "win32",
        ["opencode2", "codex"],
        ["unity-win"],
        4,
      );

      ctx.projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
        isPrimary: true,
      });
      ctx.projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: winRunner.id,
        localPath: "D:\\Work\\FrostTD",
        isPrimary: false,
      });

      // Design specialist pinned to Win Runner; Client dev has no runner preference
      const winDesigner = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Win Designer",
        winRunner.id,
      );
      const sharedClientDev = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Shared Client Dev",
        null,
      );
      const macRole = ctx.memberService.createRoleProfile({
        slug: "mac-qa",
        name: "Mac QA",
        department: "qa",
        tier: "specialist",
        defaultAgentId: "antigravity",
        requiredCapabilities: ["unity-mac"],
      });
      const macQaMember = ctx.memberService.createMember({
        kind: "agent",
        displayName: "Mac QA Member",
        roleProfileId: macRole.id,
      });

      ctx.memberService.assignMemberToProject({ projectId: frostTd.id, memberId: winDesigner.id });
      ctx.memberService.assignMemberToProject({ projectId: frostTd.id, memberId: sharedClientDev.id });
      ctx.memberService.assignMemberToProject({ projectId: frostTd.id, memberId: macQaMember.id });

      // T1 runs on Win Runner
      const t1 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T1 Win Config",
        taskType: "config",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: winDesigner.id,
        workspaceMode: "shared_locked",
      });
      const t3 = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T3 Shared Downstream",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
        workspaceMode: "shared_locked",
        dependsOnTaskIds: [t1.id],
      });
      const tMacOnly = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "T4 Mac Capability Task",
        taskType: "qa",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: macQaMember.id,
        workspaceMode: "shared_locked",
        dependsOnTaskIds: [t1.id],
      });

      const [t1Plan] = ctx.schedulerService.dispatchReadyTasks();
      expect(t1Plan.runnerId).toBe(winRunner.id);
      expect(ServerToRunnerMessageSchema.safeParse(t1Plan.startMessage).success).toBe(true);
      const tokenClaims = verifyTaskToken(
        t1Plan.startMessage.taskToken,
        ctx.config.tokenSecret,
        ctx.revocationSet,
      );
      expect(tokenClaims.projectId).toBe(frostTd.id);
      expect(tokenClaims.runId).toBe(t1Plan.run.id);

      ctx.schedulerService.markRunStarted(t1Plan.run.id, 9001, "opencode-sess-1");
      const startedRun = ctx.taskService.getRunById(t1Plan.run.id)!;
      expect(startedRun.status).toBe("running");
      expect(startedRun.pid).toBe(9001);
      expect(startedRun.externalSessionId).toBe("opencode-sess-1");

      ctx.schedulerService.recordGitSyncOutcome(t1.id, {
        ok: true,
        headCommitSha: "deadbeef1234",
      });
      expect(ctx.taskService.getRunById(t1Plan.run.id)?.headCommitSha).toBe("deadbeef1234");

      ctx.taskService.completeTask(t1Plan.run.id, { summaryMd: "Config exported" });

      // Locality affinity: T3 chooses Win Runner even though Mac is primary!
      expect(ctx.schedulerService.selectRunnerForTask(t3.id)).toEqual({
        runnerId: winRunner.id,
        localPath: "D:\\Work\\FrostTD",
      });
      // Capability requirement: tMacOnly must choose Mac Runner despite T1 running on Win
      expect(ctx.schedulerService.selectRunnerForTask(tMacOnly.id)).toEqual({
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
      });

      // Dispatch T3 and T4 and complete/clear so slots are clean for priority test
      const downstreamPlans = ctx.schedulerService.dispatchReadyTasks();
      const t3Plan = downstreamPlans.find((p) => p.task.id === t3.id)!;
      expect(t3Plan.runnerId).toBe(winRunner.id);
      expect(t3Plan.startMessage.baseCommitSha).toBe("deadbeef1234");

      // Record git merge conflict -> blocked + spec_conflict with conflictingFiles
      ctx.schedulerService.recordGitSyncOutcome(t3.id, {
        ok: false,
        conflictingFiles: ["Assets/Scenes/Battle.unity", "Assets/Config/Waves.json"],
        error: "git merge aborted due to conflicts",
      });
      expect(ctx.taskService.getTaskById(t3.id)?.status).toBe("blocked");
      const conflictBlocker = ctx.db
        .prepare("SELECT category, detail_md FROM blockers WHERE task_id = ?")
        .get(t3.id) as { category: string; detail_md: string };
      expect(conflictBlocker.category).toBe("spec_conflict");
      expect(conflictBlocker.detail_md).toContain("Assets/Scenes/Battle.unity");

      // Record dirty worktree sync error -> blocked + tool_or_env_error
      const tMacPlan = downstreamPlans.find((p) => p.task.id === tMacOnly.id)!;
      ctx.schedulerService.recordGitSyncOutcome(tMacOnly.id, {
        ok: false,
        error: "Dirty working tree has uncommitted changes",
      });
      expect(ctx.taskService.getTaskById(tMacOnly.id)?.status).toBe("blocked");
      const dirtyBlocker = ctx.db
        .prepare("SELECT category, detail_md FROM blockers WHERE task_id = ?")
        .get(tMacOnly.id) as { category: string; detail_md: string };
      expect(dirtyBlocker.category).toBe("tool_or_env_error");

      // Project priority under single-slot contention + paused freeze
      // Give a dedicated 1-slot runner to both projects
      const soloRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Solo-Runner",
        "linux",
        ["codex"],
        ["solo"],
        1,
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: frostTd.id,
        runnerId: soloRunner.id,
        localPath: "/srv/frosttd",
      });
      ctx.projectService.upsertRunnerBinding({
        projectId: bubble.id,
        runnerId: soloRunner.id,
        localPath: "/srv/bubble",
      });
      const soloRole = ctx.memberService.createRoleProfile({
        slug: "solo-worker",
        name: "Solo Worker",
        department: "engineering",
        tier: "specialist",
        defaultAgentId: "codex",
        requiredCapabilities: ["solo"],
      });
      const soloMember = ctx.memberService.createMember({
        kind: "agent",
        displayName: "Solo Agent",
        roleProfileId: soloRole.id,
      });
      ctx.memberService.assignMemberToProject({ projectId: frostTd.id, memberId: soloMember.id });
      ctx.memberService.assignMemberToProject({ projectId: bubble.id, memberId: soloMember.id });

      // Create low-priority Bubble task BEFORE high-priority FrostTD task
      const lowTask = ctx.taskService.createTask({
        projectId: bubble.id,
        title: "Low Priority Bubble Task",
        taskType: "code",
        priority: "p0",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: soloMember.id,
      });
      const highTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "High Priority FrostTD Task",
        taskType: "code",
        priority: "p2",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: soloMember.id,
      });

      const priorityPlans = ctx.schedulerService.dispatchReadyTasks();
      expect(priorityPlans).toHaveLength(1);
      expect(priorityPlans[0].task.id).toBe(highTask.id);
      expect(priorityPlans[0].runnerId).toBe(soloRunner.id);
      expect(ctx.taskService.getTaskById(lowTask.id)?.status).toBe("ready");

      // Pause FrostTD: running task stays running, new ready task is frozen
      ctx.projectService.setStatus(frostTd.id, "paused");
      const frozenTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Should Stay Frozen",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
      });
      expect(ctx.schedulerService.selectRunnerForTask(frozenTask.id)).toBeNull();
      // Solo runner is still busy with highTask; pause did not stop highTask's run
      expect(ctx.taskService.getRunById(priorityPlans[0].run.id)?.status).toBe("starting");

      // Complete highTask -> now lowTask (Bubble, active) dispatches, frozenTask (FrostTD, paused) does not
      ctx.taskService.completeTask(priorityPlans[0].run.id, { summaryMd: "High done" });
      const nextPlans = ctx.schedulerService.dispatchReadyTasks();
      expect(nextPlans.map((p) => p.task.id)).toEqual([lowTask.id]);
      expect(ctx.taskService.getTaskById(frozenTask.id)?.status).toBe("ready");

      // Human-assigned ready task is never auto-dispatched to CLI runners
      ctx.projectService.setStatus(frostTd.id, "active");
      ctx.memberService.assignMemberToProject({
        projectId: frostTd.id,
        memberId: ctx.producerMemberId,
      });
      const humanTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Human Decision Task",
        taskType: "design",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: ctx.producerMemberId,
      });
      expect(ctx.schedulerService.selectRunnerForTask(humanTask.id)).toBeNull();

      // changes_requested re-dispatches with prior externalSessionId preserved
      ctx.taskService.transitionStatus(frozenTask.id, "in_progress");
      expect(ctx.schedulerService.dispatchReadyTasks()).toEqual([]);
      const reopenTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Reopenable Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
      });
      const [firstAttempt] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(firstAttempt.run.id, 7777, "sess-reopen-1");
      ctx.db
        .prepare("UPDATE task_runs SET status = 'paused_gate', pid = NULL WHERE id = ?")
        .run(firstAttempt.run.id);
      ctx.db
        .prepare("UPDATE tasks SET status = 'changes_requested', active_run_id = NULL WHERE id = ?")
        .run(reopenTask.id);
      const [secondAttempt] = ctx.schedulerService.dispatchReadyTasks();
      expect(secondAttempt.task.id).toBe(reopenTask.id);
      expect(secondAttempt.run.attemptNo).toBe(2);
      expect(secondAttempt.startMessage.externalSessionId).toBe("sess-reopen-1");

      // Static lock hook returning false holds task in queued/waiting_lock, then dispatchWaitingRun starts it upon lock grant
      const lockHoldingScheduler = new SchedulerService(ctx.db, {
        taskService: ctx.taskService,
        dagService: ctx.dagService,
        projectService: ctx.projectService,
        runnerService: ctx.runnerService,
        skillService: ctx.skillService,
        memberService: ctx.memberService,
        revocationSet: ctx.revocationSet,
        config: ctx.config,
        acquireStaticLocks: () => false,
      });
      const lockedTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Static Locked Task",
        taskType: "config",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
        requiredLocks: ["project:excel-config"],
      });
      const lockedPlans = lockHoldingScheduler.dispatchReadyTasks();
      expect(lockedPlans).toHaveLength(0);
      const lockedTaskAfter = ctx.taskService.getTaskById(lockedTask.id)!;
      expect(lockedTaskAfter.status).toBe("queued");
      expect(lockedTaskAfter.activeRunId).not.toBeNull();
      const waitingRunId = lockedTaskAfter.activeRunId!;
      expect(ctx.taskService.getRunById(waitingRunId)?.status).toBe("waiting_lock");

      // Subsequent dispatchReadyTasks must not duplicate or fail on active waiting_lock run
      expect(ctx.schedulerService.dispatchReadyTasks()).toEqual([]);

      // Granting the lock calls dispatchWaitingRun -> returns complete DispatchedRunPlan and starts task
      const grantedPlan = ctx.schedulerService.dispatchWaitingRun(waitingRunId);
      expect(grantedPlan).not.toBeNull();
      expect(grantedPlan!.run.id).toBe(waitingRunId);
      expect(grantedPlan!.run.status).toBe("starting");
      expect(grantedPlan!.task.status).toBe("in_progress");
      expect(ServerToRunnerMessageSchema.safeParse(grantedPlan!.startMessage).success).toBe(true);
      const waitingTokenClaims = verifyTaskToken(
        grantedPlan!.startMessage.taskToken,
        ctx.config.tokenSecret,
        ctx.revocationSet,
      );
      expect(waitingTokenClaims.runId).toBe(waitingRunId);

      // changes_requested -> queued (waiting_lock) -> dispatchWaitingRun preserves externalSessionId
      const lockedReopenTask = ctx.taskService.createTask({
        projectId: frostTd.id,
        title: "Locked Reopenable Task",
        taskType: "config",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
        requiredLocks: ["project:excel-config"],
      });
      const [firstLockedPlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(firstLockedPlan.run.id, 8888, "sess-locked-1");
      ctx.db
        .prepare("UPDATE task_runs SET status = 'succeeded', pid = NULL WHERE id = ?")
        .run(firstLockedPlan.run.id);
      ctx.db
        .prepare("UPDATE tasks SET status = 'in_review', active_run_id = NULL WHERE id = ?")
        .run(lockedReopenTask.id);
      ctx.taskService.transitionStatus(lockedReopenTask.id, "changes_requested");

      expect(lockHoldingScheduler.dispatchReadyTasks()).toHaveLength(0);
      const lockedReopenQueued = ctx.taskService.getTaskById(lockedReopenTask.id)!;
      expect(lockedReopenQueued.status).toBe("queued");
      const waitingReopenRun = ctx.taskService.getRunById(lockedReopenQueued.activeRunId!)!;
      expect(waitingReopenRun.status).toBe("waiting_lock");
      expect(waitingReopenRun.externalSessionId).toBe("sess-locked-1");

      const resumedFromLock = ctx.schedulerService.dispatchWaitingRun(waitingReopenRun.id)!;
      expect(resumedFromLock.run.status).toBe("starting");
      expect(resumedFromLock.task.status).toBe("in_progress");
      expect(resumedFromLock.startMessage.externalSessionId).toBe("sess-locked-1");
    } finally {
      ctx.db.close();
    }
  });
});

describe("Consultation and superseded run isolation", () => {
  it("isolates consultation runs from locality, git sync, session resume, and task transitions, and blocks superseded execution runs", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
        defaultWorkspaceMode: "shared_locked",
      });
      const macRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "MacBook-M3",
        "darwin",
        ["antigravity", "opencode2", "codex"],
      );
      const winRunner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Win-RTX4090",
        "win32",
        ["opencode2", "codex"],
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: macRunner.id,
        localPath: "/Volumes/FData/FrostTD",
        isPrimary: true,
      });
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: winRunner.id,
        localPath: "D:\\Work\\FrostTD",
        isPrimary: false,
      });

      const winDesigner = createAgentMember(
        ctx.memberService,
        "design-specialist",
        "Win Designer",
        winRunner.id,
      );
      const macConsultant = createAgentMember(
        ctx.memberService,
        "tech-lead",
        "Mac Consultant",
        macRunner.id,
      );
      const sharedClientDev = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Shared Client Dev",
      );
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: winDesigner.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: macConsultant.id });
      ctx.memberService.assignMemberToProject({ projectId: project.id, memberId: sharedClientDev.id });

      const upstream = ctx.taskService.createTask({
        projectId: project.id,
        title: "Upstream Design",
        taskType: "design",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: winDesigner.id,
      });
      const downstream = ctx.taskService.createTask({
        projectId: project.id,
        title: "Downstream Code",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
        dependsOnTaskIds: [upstream.id],
      });

      const [upstreamPlan] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(upstreamPlan.run.id, 3001, "exec-sess-win");
      ctx.schedulerService.recordGitSyncOutcome(upstream.id, {
        ok: true,
        headCommitSha: "exec-sha-111",
      });

      // Insert a newer consultation run on Mac Runner attached to the same upstream task
      const consultRunId = "consult-run-1";
      const now = Date.now();
      ctx.db
        .prepare(
          `INSERT INTO task_runs (
             id, project_id, task_id, member_id, attempt_no, run_kind,
             runner_id, adapter_type, agent_id, external_session_id,
             head_commit_sha, status, started_at, last_activity_at
           )
           VALUES (?, ?, ?, ?, 2, 'consultation', ?, 'native-cli', 'antigravity', 'consult-sess-mac', 'consult-sha-999', 'starting', ?, ?)`,
        )
        .run(consultRunId, project.id, upstream.id, macConsultant.id, macRunner.id, now + 10, now + 10);

      // Consultation run lifecycle must not mutate main task status/activeRunId or create blockers
      ctx.schedulerService.markRunStarted(consultRunId, 4001, "consult-sess-mac");
      expect(ctx.taskService.getTaskById(upstream.id)?.activeRunId).toBe(upstreamPlan.run.id);

      expectServiceError(
        () => ctx.taskService.completeTask(consultRunId, { summaryMd: "Nope" }),
        409,
        "INVALID_RUN_KIND",
      );
      expectServiceError(
        () => ctx.taskService.failTask(consultRunId, "ERR", "Nope"),
        409,
        "INVALID_RUN_KIND",
      );
      expectServiceError(
        () => ctx.taskService.updateProgress(consultRunId, 99, "Nope"),
        409,
        "INVALID_RUN_KIND",
      );

      // Non-zero exit on consultation run fails only that consultation run, NOT upstream task
      ctx.schedulerService.handleProcessExit(consultRunId, 1);
      expect(ctx.taskService.getRunById(consultRunId)?.status).toBe("failed");
      expect(ctx.revocationSet.isRevoked(consultRunId)).toBe(true);
      expect(ctx.taskService.getTaskById(upstream.id)?.status).toBe("in_progress");
      expect(ctx.taskService.getTaskById(upstream.id)?.activeRunId).toBe(upstreamPlan.run.id);
      const upstreamBlockers = ctx.db
        .prepare("SELECT COUNT(*) AS count FROM blockers WHERE task_id = ?")
        .get(upstream.id) as { count: number };
      expect(upstreamBlockers.count).toBe(0);

      // Complete upstream execution run -> downstream locality & baseCommitSha ignore consultation run
      ctx.taskService.completeTask(upstreamPlan.run.id, { summaryMd: "Design done" });
      expect(ctx.schedulerService.selectRunnerForTask(downstream.id)).toEqual({
        runnerId: winRunner.id,
        localPath: "D:\\Work\\FrostTD",
      });
      const [downstreamPlan] = ctx.schedulerService.dispatchReadyTasks();
      expect(downstreamPlan.runnerId).toBe(winRunner.id);
      expect(downstreamPlan.startMessage.baseCommitSha).toBe("exec-sha-111");

      // Reopen upstream via changes_requested -> ignores consultation session, resumes execution session
      ctx.db
        .prepare("UPDATE tasks SET status = 'changes_requested', active_run_id = NULL WHERE id = ?")
        .run(upstream.id);
      const [upstreamAttempt2] = ctx.schedulerService.dispatchReadyTasks();
      expect(upstreamAttempt2.run.attemptNo).toBe(2);
      expect(upstreamAttempt2.startMessage.externalSessionId).toBe("exec-sess-win");
      ctx.taskService.completeTask(upstreamAttempt2.run.id, { summaryMd: "Design updated" });

      // Superseded execution run protection (attempt 1 paused_gate while attempt 2 is active and after attempt 2 finishes)
      const gatedTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Superseded Guard Task",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
      });
      ctx.taskService.completeTask(downstreamPlan.run.id, { summaryMd: "Done" });
      const [attempt1] = ctx.schedulerService.dispatchReadyTasks();
      ctx.schedulerService.markRunStarted(attempt1.run.id, 5001, "sess-sup-1");
      ctx.db
        .prepare("UPDATE task_runs SET status = 'paused_gate', pid = NULL WHERE id = ?")
        .run(attempt1.run.id);
      ctx.db
        .prepare("UPDATE tasks SET status = 'changes_requested', active_run_id = NULL WHERE id = ?")
        .run(gatedTask.id);

      const [attempt2] = ctx.schedulerService.dispatchReadyTasks();
      expect(attempt2.run.attemptNo).toBe(2);
      ctx.schedulerService.markRunStarted(attempt2.run.id, 5002, "sess-sup-2");

      // Superseded attempt1 cannot mutate or transition gatedTask
      expectServiceError(
        () => ctx.taskService.completeTask(attempt1.run.id, { summaryMd: "Stale complete" }),
        409,
        "RUN_SUPERSEDED",
      );
      expectServiceError(
        () => ctx.taskService.failTask(attempt1.run.id, "STALE_FAIL", "Stale fail"),
        409,
        "RUN_SUPERSEDED",
      );
      expectServiceError(
        () => ctx.schedulerService.markRunStarted(attempt1.run.id, 5009),
        409,
        "RUN_SUPERSEDED",
      );

      // Superseded attempt1 process exit only closes attempt1 row and never blocks gatedTask or clears attempt2
      ctx.schedulerService.handleProcessExit(attempt1.run.id, 1);
      expect(ctx.taskService.getRunById(attempt1.run.id)?.status).toBe("failed");
      expect(ctx.revocationSet.isRevoked(attempt1.run.id)).toBe(true);
      expect(ctx.taskService.getTaskById(gatedTask.id)?.status).toBe("in_progress");
      expect(ctx.taskService.getTaskById(gatedTask.id)?.activeRunId).toBe(attempt2.run.id);
      const gatedBlockers = ctx.db
        .prepare("SELECT COUNT(*) AS count FROM blockers WHERE task_id = ?")
        .get(gatedTask.id) as { count: number };
      expect(gatedBlockers.count).toBe(0);

      // Complete attempt2 cleanly -> gatedTask becomes done
      ctx.taskService.completeTask(attempt2.run.id, { summaryMd: "Attempt 2 done" });
      expect(ctx.taskService.getTaskById(gatedTask.id)?.status).toBe("done");

      // Post-completion stale attempt protection (activeRunId is now null, newer attempt already exists)
      const postCompleteStaleTask = ctx.taskService.createTask({
        projectId: project.id,
        title: "Post-Complete Stale Guard",
        taskType: "code",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: sharedClientDev.id,
      });
      const [staleAttempt1] = ctx.schedulerService.dispatchReadyTasks();
      ctx.db
        .prepare("UPDATE task_runs SET status = 'paused_gate' WHERE id = ?")
        .run(staleAttempt1.run.id);
      ctx.db
        .prepare("UPDATE tasks SET status = 'changes_requested', active_run_id = NULL WHERE id = ?")
        .run(postCompleteStaleTask.id);
      const [freshAttempt2] = ctx.schedulerService.dispatchReadyTasks();
      ctx.taskService.completeTask(freshAttempt2.run.id, { summaryMd: "Fresh attempt 2 done" });
      expect(ctx.taskService.getTaskById(postCompleteStaleTask.id)?.status).toBe("done");
      expect(ctx.taskService.getTaskById(postCompleteStaleTask.id)?.activeRunId).toBeNull();

      expectServiceError(
        () => ctx.taskService.completeTask(staleAttempt1.run.id, { summaryMd: "Stale" }),
        409,
        "RUN_SUPERSEDED",
      );
      expectServiceError(
        () => ctx.taskService.failTask(staleAttempt1.run.id, "STALE", "Stale"),
        409,
        "RUN_SUPERSEDED",
      );
      ctx.schedulerService.handleProcessExit(staleAttempt1.run.id, 1);
      expect(ctx.taskService.getRunById(staleAttempt1.run.id)?.status).toBe("failed");
      expect(ctx.taskService.getTaskById(postCompleteStaleTask.id)?.status).toBe("done");
    } finally {
      ctx.db.close();
    }
  });

  it("assigns epicBranch directly without subtask suffix for Epic tasks in git_worktree mode", () => {
    const ctx = setupContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "worktree-epic-proj",
        name: "Worktree Epic Project",
        engineType: "unity",
        defaultWorkspaceMode: "git_worktree",
      });
      const runner = registerOnlineRunner(
        ctx.authService,
        ctx.runnerService,
        "Mac-WT",
        "darwin",
        ["antigravity", "opencode2", "codex"],
      );
      ctx.projectService.upsertRunnerBinding({
        projectId: project.id,
        runnerId: runner.id,
        localPath: "/tmp/wt-proj",
        isPrimary: true,
      });
      const orchestrator = createAgentMember(
        ctx.memberService,
        "producer-orchestrator",
        "Orch-WT",
      );
      const clientDev = createAgentMember(
        ctx.memberService,
        "client-dev",
        "Dev-WT",
      );
      ctx.memberService.assignMemberToProject({
        projectId: project.id,
        memberId: orchestrator.id,
      });
      ctx.memberService.assignMemberToProject({
        projectId: project.id,
        memberId: clientDev.id,
      });

      const epic = ctx.taskService.createTask({
        projectId: project.id,
        title: "Combat Core System",
        taskType: "epic",
        creatorMemberId: ctx.producerMemberId,
        assigneeMemberId: orchestrator.id,
        workspaceMode: "git_worktree",
        epicBranch: "studio/combat-core",
      });

      const [epicPlan] = ctx.schedulerService.dispatchReadyTasks();
      expect(epicPlan.task.id).toBe(epic.id);
      expect(epicPlan.run.branchName).toBe("studio/combat-core");
      expect(epicPlan.startMessage.branchName).toBe("studio/combat-core");

      const child = ctx.taskService.createSubtask(epicPlan.run, {
        title: "Damage Calculator",
        taskType: "code",
        assigneeMemberId: clientDev.id,
        workspaceMode: "git_worktree",
      });
      ctx.taskService.completeTask(epicPlan.run.id, {
        summaryMd: "Delegated",
        handoffToChildren: true,
      });

      const [childPlan] = ctx.schedulerService.dispatchReadyTasks();
      expect(childPlan.task.id).toBe(child.id);
      expect(childPlan.run.branchName).toBe(
        `studio/combat-core/damage-calculator-${child.id.slice(0, 6)}`,
      );
    } finally {
      ctx.db.close();
    }
  });
});
