import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LockScopeSchema, TaskPrioritySchema, type TaskPriority } from "@gamestudio/protocol";
import { AuthService } from "../src/auth/auth-service.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { ServiceError } from "../src/services/json-helpers.js";
import {
  LockService,
  buildLockKey,
  type RevokedLockInfo,
} from "../src/services/lock-service.js";
import { MemberService } from "../src/services/member-service.js";
import { ProjectService } from "../src/services/project-service.js";
import { RunnerService } from "../src/services/runner-service.js";
import { seedBuiltInStudioPresets } from "../src/services/seed-presets.js";
import { TaskService } from "../src/services/task-service.js";

const tempDirs: string[] = [];

function setupLockContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-lock-test-"));
  tempDirs.push(dir);
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dir,
    STUDIO_ADMIN_PASSWORD: "test-password",
    STUDIO_TOKEN_SECRET: "test-secret-key-0123456789abcdef",
    STUDIO_LOCK_LEASE_SEC: "300",
    STUDIO_RUNNER_GRACE_SEC: "90",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);

  const projectService = new ProjectService(db);
  const runnerService = new RunnerService(db);
  const memberService = new MemberService(db);
  const taskService = new TaskService(db, { memberService });
  const revokedEvents: RevokedLockInfo[] = [];
  const lockService = new LockService(db, {
    config,
    onLockRevoked: (info) => {
      revokedEvents.push(info);
    },
  });

  return {
    db,
    config,
    authService,
    producerMemberId,
    projectService,
    runnerService,
    memberService,
    taskService,
    lockService,
    revokedEvents,
  };
}

function createRunFixture(
  ctx: ReturnType<typeof setupLockContext>,
  params: {
    projectId: string;
    runnerId: string;
    memberId: string;
    title: string;
    priority?: TaskPriority;
    status?: "starting" | "running" | "waiting_lock";
  },
) {
  const task = ctx.taskService.createTask({
    projectId: params.projectId,
    title: params.title,
    taskType: "code",
    priority: params.priority ?? "p2",
    creatorMemberId: ctx.producerMemberId,
    assigneeMemberId: params.memberId,
    status: "in_progress",
  });
  const runId = `run-${task.id}`;
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO task_runs (
         id, project_id, task_id, member_id, attempt_no, run_kind,
         runner_id, adapter_type, agent_id, status, started_at, last_activity_at
       )
       VALUES (?, ?, ?, ?, 1, 'execution', ?, 'native-cli', 'opencode2', ?, ?, ?)`,
    )
    .run(
      runId,
      params.projectId,
      task.id,
      params.memberId,
      params.runnerId,
      params.status ?? "running",
      now,
      now,
    );
  ctx.db
    .prepare("UPDATE tasks SET active_run_id = ? WHERE id = ?")
    .run(runId, task.id);

  return { taskId: task.id, runId };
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

describe("buildLockKey & input validation", () => {
  it("builds normalized two-tier lock keys and rejects invalid inputs", () => {
    expect(buildLockKey("mac-1", "project", "unity-editor", "proj-a")).toBe(
      "runner:mac-1:project:proj-a:unity-editor",
    );
    expect(buildLockKey("mac-1", "project", "project:unity-editor", "proj-a")).toBe(
      "runner:mac-1:project:proj-a:unity-editor",
    );
    expect(buildLockKey("mac-1", "host", "unity-slot")).toBe(
      "runner:mac-1:host:unity-slot",
    );
    expect(buildLockKey("mac-1", "host", "host:unity-slot")).toBe(
      "runner:mac-1:host:unity-slot",
    );

    expectServiceError(
      () => buildLockKey("mac-1", "project", "unity-editor"),
      400,
      "MISSING_PROJECT_ID",
    );
    expectServiceError(
      () => buildLockKey("", "host", "unity-slot"),
      400,
      "INVALID_RUNNER_ID",
    );
    expectServiceError(
      () => buildLockKey("mac-1", "host", "host:"),
      400,
      "INVALID_RESOURCE_NAME",
    );
  });
});

describe("LockService: project-scoped isolation", () => {
  it("allows concurrent project:unity-editor locks across FrostTD and StarDrifter on the same Mac Runner while serializing same-project contention", () => {
    const ctx = setupLockContext();
    try {
      const frostTd = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
        priority: 80,
      });
      const bubble = ctx.projectService.createProject({
        slug: "star-drifter",
        name: "StarDrifter",
        engineType: "unity",
        priority: 60,
      });

      const macToken = ctx.authService.createRunnerToken("Mac-M3");
      const macRunner = ctx.runnerService.registerRunner(macToken.id, {
        name: "Mac-M3",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["opencode2"],
      });
      const winToken = ctx.authService.createRunnerToken("Win-4090");
      const winRunner = ctx.runnerService.registerRunner(winToken.id, {
        name: "Win-4090",
        os: "win32",
        arch: "x64",
        installedAgents: ["opencode2"],
      });

      const role = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const clientAgent = ctx.memberService.createMember({
        kind: "agent",
        displayName: "Client Dev",
        roleProfileId: role.id,
      });

      const artRun1 = createRunFixture(ctx, {
        projectId: frostTd.id,
        runnerId: macRunner.id,
        memberId: clientAgent.id,
        title: "FrostTD Compile",
      });
      const artRun2 = createRunFixture(ctx, {
        projectId: frostTd.id,
        runnerId: macRunner.id,
        memberId: clientAgent.id,
        title: "FrostTD UI Test",
      });
      const bubbleRun = createRunFixture(ctx, {
        projectId: bubble.id,
        runnerId: macRunner.id,
        memberId: clientAgent.id,
        title: "Bubble Compile",
      });
      const artWinRun = createRunFixture(ctx, {
        projectId: frostTd.id,
        runnerId: winRunner.id,
        memberId: clientAgent.id,
        title: "FrostTD Win Build",
      });

      const now = 1_700_000_000_000;
      const artLock = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: frostTd.id,
        taskId: artRun1.taskId,
        runId: artRun1.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p2",
        nowMs: now,
      });
      expect(artLock).toEqual({
        status: "acquired",
        lockKey: `runner:${macRunner.id}:project:${frostTd.id}:unity-editor`,
        leaseToken: expect.any(String),
        leaseExpiresAt: now + 300_000,
      });

      // Different project on the SAME runner immediately acquires without blocking
      const bubbleLock = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: bubble.id,
        taskId: bubbleRun.taskId,
        runId: bubbleRun.runId,
        scope: "project",
        resourceName: "project:unity-editor",
        priority: "p2",
        nowMs: now + 100,
      });
      expect(bubbleLock).toEqual({
        status: "acquired",
        lockKey: `runner:${macRunner.id}:project:${bubble.id}:unity-editor`,
        leaseToken: expect.any(String),
        leaseExpiresAt: now + 100 + 300_000,
      });

      // Same project on a DIFFERENT runner immediately acquires
      const winLock = ctx.lockService.acquireLock({
        runnerId: winRunner.id,
        projectId: frostTd.id,
        taskId: artWinRun.taskId,
        runId: artWinRun.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p2",
        nowMs: now + 150,
      });
      expect(winLock.status).toBe("acquired");

      // Second run in FrostTD on the SAME Mac runner must queue behind artRun1
      const queuedArt2 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: frostTd.id,
        taskId: artRun2.taskId,
        runId: artRun2.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p1",
        nowMs: now + 200,
      });
      expect(queuedArt2).toEqual({
        status: "queued",
        lockKey: `runner:${macRunner.id}:project:${frostTd.id}:unity-editor`,
        ticketId: expect.any(String),
        position: 1,
      });

      const snapshot = ctx.lockService.listActiveLocksAndQueue(macRunner.id);
      expect(snapshot.locks).toHaveLength(2);
      expect(snapshot.waitQueue).toHaveLength(1);
      expect(snapshot.waitQueue[0].runId).toBe(artRun2.runId);
      expect(snapshot.waitQueue[0].status).toBe("waiting");

      // Releasing artRun1 immediately promotes artRun2
      if (artLock.status !== "acquired") {
        throw new Error("Expected acquired");
      }
      const grants = ctx.lockService.releaseLock(
        artLock.lockKey,
        artRun1.runId,
        artLock.leaseToken,
      );
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        lockKey: artLock.lockKey,
        runnerId: macRunner.id,
        scope: "project",
        projectId: frostTd.id,
        taskId: artRun2.taskId,
        runId: artRun2.runId,
        leaseToken: expect.any(String),
      });
      expect(grants[0].leaseToken).not.toBe(artLock.leaseToken);
    } finally {
      ctx.db.close();
    }
  });
});

describe("LockService: host-scoped pooled locks, cross-project priority queue, and idempotency", () => {
  it("enforces host pool capacities, cross-project/task priority dequeue order in lock_wait_queue, and idempotent re-acquire", () => {
    const ctx = setupLockContext();
    try {
      const lowProject = ctx.projectService.createProject({
        slug: "low-proj",
        name: "StarDrifter",
        engineType: "unity",
        priority: 30,
      });
      const highProject = ctx.projectService.createProject({
        slug: "high-proj",
        name: "FrostTD",
        engineType: "unity",
        priority: 90,
      });

      const macToken = ctx.authService.createRunnerToken("Mac-Pool");
      const macRunner = ctx.runnerService.registerRunner(macToken.id, {
        name: "Mac-Pool",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["opencode2"],
        resourcePools: {
          "host:unity-slot": 1,
          "host:build-slot": 1,
          "host:gpu": 2,
        },
      });

      const role = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const agent = ctx.memberService.createMember({
        kind: "agent",
        displayName: "Pool Agent",
        roleProfileId: role.id,
      });

      const holderRun = createRunFixture(ctx, {
        projectId: lowProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Holder Run",
        priority: "p2",
      });
      const lowRun = createRunFixture(ctx, {
        projectId: lowProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Low Project P0 Run",
        priority: "p0",
      });
      const highRunP2 = createRunFixture(ctx, {
        projectId: highProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "High Project P2 Run",
        priority: "p2",
      });
      const highRunP0 = createRunFixture(ctx, {
        projectId: highProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "High Project P0 Run",
        priority: "p0",
      });
      const highRunP2Fifo = createRunFixture(ctx, {
        projectId: highProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "High Project P2 FIFO Second",
        priority: "p2",
      });
      const buildSlotRun = createRunFixture(ctx, {
        projectId: highProject.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Build Slot Run",
        priority: "p1",
      });

      const t0 = 1_700_100_000_000;
      const unitySlotKey = buildLockKey(macRunner.id, "host", "host:unity-slot");

      const r1Lock = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: lowProject.id,
        taskId: holderRun.taskId,
        runId: holderRun.runId,
        scope: "host",
        resourceName: "host:unity-slot",
        priority: "p2",
        nowMs: t0,
      });
      expect(r1Lock.status).toBe("acquired");
      expect(r1Lock.lockKey).toBe(unitySlotKey);

      // Independent host pool (host:build-slot) acquires immediately
      const buildLock = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: buildSlotRun.taskId,
        runId: buildSlotRun.runId,
        scope: "host",
        resourceName: "build-slot",
        priority: "p1",
        nowMs: t0 + 10,
      });
      expect(buildLock.status).toBe("acquired");
      expect(buildLock.lockKey).toBe(buildLockKey(macRunner.id, "host", "build-slot"));

      // Queue low-priority project (priority=30, p0) FIRST
      const qLow = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: lowProject.id,
        taskId: lowRun.taskId,
        runId: lowRun.runId,
        scope: "host",
        resourceName: "unity-slot",
        priority: "p0",
        nowMs: t0 + 100,
      });
      expect(qLow).toMatchObject({ status: "queued", lockKey: unitySlotKey, position: 1 });

      // Queue high-priority project (priority=90, p2) SECOND -> jumps ahead of lowProject
      const qHighP2 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP2.taskId,
        runId: highRunP2.runId,
        scope: "host",
        resourceName: "host:unity-slot",
        priority: "p2",
        nowMs: t0 + 200,
      });
      expect(qHighP2).toMatchObject({ status: "queued", lockKey: unitySlotKey, position: 1 });

      // Queue high-priority project (priority=90, p0) THIRD -> jumps ahead of p2 within same project
      const qHighP0 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP0.taskId,
        runId: highRunP0.runId,
        scope: "host",
        resourceName: "unity-slot",
        priority: "p0",
        nowMs: t0 + 300,
      });
      expect(qHighP0).toMatchObject({ status: "queued", lockKey: unitySlotKey, position: 1 });

      // Queue another (priority=90, p2) at SAME timestamp as qHighP2 -> FIFO puts it behind qHighP2 (position 3)
      const qHighP2Second = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP2Fifo.taskId,
        runId: highRunP2Fifo.runId,
        scope: "host",
        resourceName: "unity-slot",
        priority: "p2",
        nowMs: t0 + 200,
      });
      expect(qHighP2Second).toMatchObject({ status: "queued", lockKey: unitySlotKey, position: 3 });

      // Idempotent re-acquire while already queued returns same ticketId & current position (2)
      const qHighP2Retry = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP2.taskId,
        runId: highRunP2.runId,
        scope: "host",
        resourceName: "unity-slot",
        priority: "p2",
        nowMs: t0 + 350,
      });
      expect(qHighP2Retry).toEqual({
        status: "queued",
        lockKey: unitySlotKey,
        ticketId: qHighP2.status === "queued" ? qHighP2.ticketId : "",
        position: 2,
      });

      // Verify lock_wait_queue rows persisted in SQLite with priority metadata
      const queueRows = ctx.db
        .prepare(
          `SELECT run_id, project_priority, task_priority_rank, status
           FROM lock_wait_queue
           WHERE lock_key = ?
           ORDER BY project_priority DESC, task_priority_rank ASC, requested_at ASC, rowid ASC`,
        )
        .all(unitySlotKey) as Array<{
        run_id: string;
        project_priority: number;
        task_priority_rank: number;
        status: string;
      }>;
      expect(queueRows).toEqual([
        { run_id: highRunP0.runId, project_priority: 90, task_priority_rank: 0, status: "waiting" },
        { run_id: highRunP2.runId, project_priority: 90, task_priority_rank: 2, status: "waiting" },
        { run_id: highRunP2Fifo.runId, project_priority: 90, task_priority_rank: 2, status: "waiting" },
        { run_id: lowRun.runId, project_priority: 30, task_priority_rank: 0, status: "waiting" },
      ]);

      // Wrong leaseToken or non-holder release rejected cleanly
      expectServiceError(
        () => ctx.lockService.releaseLock(unitySlotKey, holderRun.runId, "wrong-token"),
        403,
        "INVALID_LEASE_TOKEN",
      );
      expectServiceError(
        () => ctx.lockService.releaseLock(unitySlotKey, lowRun.runId),
        404,
        "LOCK_NOT_HELD",
      );

      // Release holderRun -> highRunP0 wakes first
      if (r1Lock.status !== "acquired") throw new Error("Expected acquired");
      const g1 = ctx.lockService.releaseLock(unitySlotKey, holderRun.runId, r1Lock.leaseToken);
      expect(g1.map((g) => g.runId)).toEqual([highRunP0.runId]);
      // Host-scoped resource_locks row keeps project_id = null
      const hostLockRow = ctx.db
        .prepare("SELECT project_id, holder_run_id FROM resource_locks WHERE lock_key = ?")
        .get(unitySlotKey) as { project_id: string | null; holder_run_id: string };
      expect(hostLockRow).toEqual({ project_id: null, holder_run_id: highRunP0.runId });

      // Mark highRunP2Fifo cancelled while waiting -> next release skips it cleanly and promotes lowRun after highRunP2
      const g2 = ctx.lockService.releaseLock(unitySlotKey, highRunP0.runId, g1[0].leaseToken);
      expect(g2.map((g) => g.runId)).toEqual([highRunP2.runId]);

      ctx.db
        .prepare("UPDATE task_runs SET status = 'cancelled' WHERE id = ?")
        .run(highRunP2Fifo.runId);
      const g3 = ctx.lockService.releaseLock(unitySlotKey, highRunP2.runId, g2[0].leaseToken);
      expect(g3.map((g) => g.runId)).toEqual([lowRun.runId]);

      const skippedRow = ctx.db
        .prepare("SELECT status FROM lock_wait_queue WHERE lock_key = ? AND run_id = ?")
        .get(unitySlotKey, highRunP2Fifo.runId) as { status: string };
      expect(skippedRow.status).toBe("cancelled");

      // Pooled capacity = 2 on host:gpu + idempotent re-acquire without double-counting
      const gpuA = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP0.taskId,
        runId: highRunP0.runId,
        scope: "host",
        resourceName: "host:gpu",
        priority: "p1",
        nowMs: t0 + 500,
      });
      const gpuB = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: lowProject.id,
        taskId: holderRun.taskId,
        runId: holderRun.runId,
        scope: "host",
        resourceName: "gpu",
        priority: "p2",
        nowMs: t0 + 510,
      });
      expect(gpuA.status).toBe("acquired");
      expect(gpuB.status).toBe("acquired");

      // Re-acquiring gpuA while pool is full (2/2) refreshes & returns existing leaseToken without blocking
      const gpuARefresh = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP0.taskId,
        runId: highRunP0.runId,
        scope: "host",
        resourceName: "gpu",
        priority: "p1",
        nowMs: t0 + 600,
      });
      expect(gpuARefresh).toEqual({
        status: "acquired",
        lockKey: gpuA.lockKey,
        leaseToken: gpuA.status === "acquired" ? gpuA.leaseToken : "",
        leaseExpiresAt: t0 + 600 + 300_000,
      });

      // Third run must queue when 2/2 slots are genuinely held
      const gpuC = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: highProject.id,
        taskId: highRunP2.taskId,
        runId: highRunP2.runId,
        scope: "host",
        resourceName: "gpu",
        priority: "p2",
        nowMs: t0 + 650,
      });
      expect(gpuC).toMatchObject({ status: "queued", position: 1 });
    } finally {
      ctx.db.close();
    }
  });
});

describe("LockService: 300s lease renewal, 90s disconnect grace reclamation, and admin forceReleaseLock", () => {
  it("renews leases on heartbeat, keeps locks at 60s disconnect, reclaims at >=90s or >=300s expiry, and force-releases immediately", () => {
    const ctx = setupLockContext();
    try {
      const project = ctx.projectService.createProject({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
        priority: 85,
      });

      const macToken = ctx.authService.createRunnerToken("Mac-Grace");
      const macRunner = ctx.runnerService.registerRunner(macToken.id, {
        name: "Mac-Grace",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["opencode2"],
        resourcePools: { "host:gpu": 2 },
      });

      const role = ctx.memberService.getRoleProfileBySlug("client-dev")!;
      const agent = ctx.memberService.createMember({
        kind: "agent",
        displayName: "Grace Agent",
        roleProfileId: role.id,
      });

      const r1 = createRunFixture(ctx, {
        projectId: project.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Holder 1",
        priority: "p2",
      });
      const r2 = createRunFixture(ctx, {
        projectId: project.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Waiter 2",
        priority: "p1",
      });
      const r3 = createRunFixture(ctx, {
        projectId: project.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Waiter 3",
        priority: "p2",
      });
      const r4 = createRunFixture(ctx, {
        projectId: project.id,
        runnerId: macRunner.id,
        memberId: agent.id,
        title: "Waiter 4",
        priority: "p3",
      });

      const t0 = 1_700_200_000_000;
      const lock1 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: project.id,
        taskId: r1.taskId,
        runId: r1.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p2",
        nowMs: t0,
      });
      expect(lock1.status).toBe("acquired");

      const q2 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: project.id,
        taskId: r2.taskId,
        runId: r2.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p1",
        nowMs: t0 + 1_000,
      });
      expect(q2.status).toBe("queued");

      // 1) Renew lease at +200s -> extends expiry to t0 + 500s
      const renewedCount = ctx.lockService.renewLeasesForRunner(
        macRunner.id,
        [r1.runId],
        t0 + 200_000,
      );
      expect(renewedCount).toBe(1);
      expect(ctx.lockService.reclaimExpiredLeases(t0 + 350_000)).toEqual([]);

      // Reclaim after renewed 300s expiry (t0 + 500s) -> wakes r2 immediately
      const expiredGrants = ctx.lockService.reclaimExpiredLeases(t0 + 500_000);
      expect(expiredGrants).toHaveLength(1);
      expect(expiredGrants[0].runId).toBe(r2.runId);
      expect(expiredGrants[0].leaseExpiresAt).toBe(t0 + 500_000 + 300_000);
      expect(ctx.revokedEvents.at(-1)).toMatchObject({
        lockKey: lock1.lockKey,
        runId: r1.runId,
      });

      // 2) Runner disconnect grace period (90s)
      const q3 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: project.id,
        taskId: r3.taskId,
        runId: r3.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p2",
        nowMs: t0 + 505_000,
      });
      expect(q3.status).toBe("queued");

      const disconnectAt = t0 + 510_000;
      ctx.lockService.handleRunnerDisconnect(macRunner.id, disconnectAt);

      // At 60s (< 90s grace), must NOT reclaim r2's lock
      expect(ctx.lockService.reclaimExpiredLeases(disconnectAt + 60_000)).toEqual([]);
      expect(
        ctx.lockService.listActiveLocksAndQueue(macRunner.id).locks.map((l) => l.holderRunId),
      ).toEqual([r2.runId]);

      // If runner reconnects & sends heartbeat before 90s, disconnect state clears
      expect(
        ctx.lockService.renewLeasesForRunner(macRunner.id, [r2.runId], disconnectAt + 70_000),
      ).toBe(1);
      expect(ctx.lockService.reclaimExpiredLeases(disconnectAt + 95_000)).toEqual([]);

      // Disconnect again and exceed 90s grace without reconnect -> immediate reclaim + wake r3
      const secondDisconnectAt = t0 + 610_000;
      ctx.lockService.handleRunnerDisconnect(macRunner.id, secondDisconnectAt);
      expect(ctx.lockService.reclaimExpiredLeases(secondDisconnectAt + 60_000)).toEqual([]);
      const graceGrants = ctx.lockService.reclaimExpiredLeases(secondDisconnectAt + 91_000);
      expect(graceGrants).toHaveLength(1);
      expect(graceGrants[0]).toMatchObject({
        lockKey: lock1.lockKey,
        runId: r3.runId,
        taskId: r3.taskId,
        leaseExpiresAt: secondDisconnectAt + 91_000 + 300_000,
      });

      // Subsequent sweep 1s later must NOT prematurely reclaim r3's newly granted lease
      expect(ctx.lockService.reclaimExpiredLeases(secondDisconnectAt + 92_000)).toEqual([]);

      // 3) Admin forceReleaseLock immediately clears holder and wakes waiting run
      const q4 = ctx.lockService.acquireLock({
        runnerId: macRunner.id,
        projectId: project.id,
        taskId: r4.taskId,
        runId: r4.runId,
        scope: "project",
        resourceName: "unity-editor",
        priority: "p3",
        nowMs: secondDisconnectAt + 93_000,
      });
      expect(q4.status).toBe("queued");

      const forceGrants = ctx.lockService.forceReleaseLock(
        lock1.lockKey,
        "Producer manual unlock",
        secondDisconnectAt + 94_000,
      );
      expect(forceGrants).toHaveLength(1);
      expect(forceGrants[0].runId).toBe(r4.runId);
      expect(ctx.revokedEvents.at(-1)).toMatchObject({
        lockKey: lock1.lockKey,
        runId: r3.runId,
        reason: "Producer manual unlock",
      });

      const afterForce = ctx.lockService.listActiveLocksAndQueue(macRunner.id);
      expect(afterForce.locks).toHaveLength(1);
      expect(afterForce.locks[0].holderRunId).toBe(r4.runId);
      expect(afterForce.waitQueue).toEqual([]);

      // Also verify forceReleaseLock on pooled host lock clears ALL holders and wakes up to pool capacity
      const gpuKey = buildLockKey(macRunner.id, "host", "gpu");
      expect(
        ctx.lockService.acquireLock({
          runnerId: macRunner.id,
          projectId: project.id,
          taskId: r1.taskId,
          runId: r1.runId,
          scope: "host",
          resourceName: "gpu",
          nowMs: secondDisconnectAt + 95_000,
        }).status,
      ).toBe("acquired");
      expect(
        ctx.lockService.acquireLock({
          runnerId: macRunner.id,
          projectId: project.id,
          taskId: r2.taskId,
          runId: r2.runId,
          scope: "host",
          resourceName: "gpu",
          nowMs: secondDisconnectAt + 95_000,
        }).status,
      ).toBe("acquired");
      expect(
        ctx.lockService.acquireLock({
          runnerId: macRunner.id,
          projectId: project.id,
          taskId: r3.taskId,
          runId: r3.runId,
          scope: "host",
          resourceName: "gpu",
          priority: "p0",
          nowMs: secondDisconnectAt + 95_000,
        }).status,
      ).toBe("queued");
      expect(
        ctx.lockService.acquireLock({
          runnerId: macRunner.id,
          projectId: project.id,
          taskId: r4.taskId,
          runId: r4.runId,
          scope: "host",
          resourceName: "gpu",
          priority: "p2",
          nowMs: secondDisconnectAt + 95_000,
        }).status,
      ).toBe("queued");

      const poolForceGrants = ctx.lockService.forceReleaseLock(
        gpuKey,
        "Reset GPU pool",
        secondDisconnectAt + 96_000,
      );
      expect(poolForceGrants.map((g) => g.runId)).toEqual([r3.runId, r4.runId]);

      // releaseLocksForRun releases all locks held by a run and cancels any queued entries
      const r3PoolGrants = ctx.lockService.releaseLocksForRun(
        r3.runId,
        secondDisconnectAt + 97_000,
      );
      expect(r3PoolGrants).toEqual([]);
      expect(
        ctx.lockService
          .listActiveLocksAndQueue(macRunner.id)
          .locks.filter((l) => l.lockKey === gpuKey)
          .map((l) => l.holderRunId),
      ).toEqual([r4.runId]);

      // Subsequent disconnect cycle starts a fresh 90s grace window without invoking renewLeasesForRunner
      const thirdDisconnectAt = secondDisconnectAt + 98_000;
      ctx.lockService.handleRunnerDisconnect(macRunner.id, thirdDisconnectAt);
      expect(ctx.lockService.reclaimExpiredLeases(thirdDisconnectAt + 60_000)).toEqual([]);
      ctx.lockService.reclaimExpiredLeases(thirdDisconnectAt + 90_000);
      expect(ctx.lockService.listActiveLocksAndQueue(macRunner.id).locks).toEqual([]);

      // Cross-project & terminal-run guards on acquireLock
      const otherProject = ctx.projectService.createProject({
        slug: "other-proj",
        name: "OtherProj",
        engineType: "unity",
      });
      expectServiceError(
        () =>
          ctx.lockService.acquireLock({
            runnerId: macRunner.id,
            projectId: otherProject.id,
            taskId: r1.taskId,
            runId: r1.runId,
            scope: "project",
            resourceName: "unity-editor",
          }),
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );

      ctx.db.prepare("UPDATE task_runs SET status = 'cancelled' WHERE id = ?").run(r1.runId);
      expectServiceError(
        () =>
          ctx.lockService.acquireLock({
            runnerId: macRunner.id,
            projectId: project.id,
            taskId: r1.taskId,
            runId: r1.runId,
            scope: "project",
            resourceName: "unity-editor",
          }),
        409,
        "RUN_ALREADY_TERMINAL",
      );
    } finally {
      ctx.db.close();
    }
  });
});

// Keep imported schemas referenced so protocol types stay validated
void LockScopeSchema;
void TaskPrioritySchema;
