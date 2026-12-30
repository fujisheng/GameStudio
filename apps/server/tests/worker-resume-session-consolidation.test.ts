import fs from "node:fs";
import path from "node:path";
import type { WorkerSessionSummary } from "@gamestudio/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { WorkerStreamStore } from "../src/scheduling/worker-stream-store.js";
import {
  consolidateWorkerSessionSummaries,
  countLogicalAssignmentAttempts,
  deriveLogicalJobMetrics,
  isSeamlessRestartInterruptionError,
  resolveLogicalSessionAssignmentIds,
} from "../src/scheduling/worker-session-consolidation.js";
import type { SchedulingAssignment } from "../src/scheduling/types.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeSummary(
  overrides: Partial<WorkerSessionSummary> & Pick<WorkerSessionSummary, "assignmentId" | "attemptNo" | "status">,
): WorkerSessionSummary {
  const baseTs = 1_798_646_409_253;
  return {
    ticketId: "tkt-038ad32a",
    role: "worker",
    roleLabel: "前端",
    taskTitle: "优化任务执行中头像周围转圈动效：调研并替换为流畅流光效果",
    providerId: "antigravity",
    modelId: "gemini-pro-orchestrator-neon",
    modelEffort: "medium",
    effectiveModelLabel: "gemini-pro-orchestrator-neon",
    driverSessionId: "e3966b11-0c10-480f-8915-0e66c264af5c",
    ticketStatus: "running",
    isActive: false,
    canSendMessage: false,
    sendMode: "readonly",
    liveActivity: null,
    worktreeMode: "isolated_worktree",
    branchName: "gs/ticket/tkt-038ad32a",
    lastError: null,
    errorCategory: null,
    errorSummary: null,
    telemetry: null,
    startedAt: baseTs + 4_403,
    endedAt: null,
    createdAt: baseTs,
    ...overrides,
  };
}

function makeAssignment(
  overrides: Partial<SchedulingAssignment> & Pick<SchedulingAssignment, "id" | "attemptNo" | "status">,
): SchedulingAssignment {
  return {
    ticketId: "tkt-038ad32a",
    role: "worker",
    providerId: "antigravity",
    modelId: "gemini-pro-orchestrator-neon",
    modelEffort: "",
    driverSessionId: "e3966b11-0c10-480f-8915-0e66c264af5c",
    lastError: null,
    startedAt: 1_798_646_413_656,
    endedAt: null,
    createdAt: 1_798_646_409_253,
    ...overrides,
  };
}

describe("worker-session-consolidation (restart hot-resume lineage)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("recognizes host restart and hibernation interruption reasons", () => {
    expect(isSeamlessRestartInterruptionError("Host restarted while running")).toBe(true);
    expect(isSeamlessRestartInterruptionError("Detached after host restart")).toBe(true);
    expect(isSeamlessRestartInterruptionError("Hibernated while waiting for human")).toBe(true);
    expect(isSeamlessRestartInterruptionError("服务端重启后恢复执行")).toBe(true);
    expect(isSeamlessRestartInterruptionError("Silent exit after reminder")).toBe(false);
    expect(isSeamlessRestartInterruptionError("当前订阅/模型达到使用上限")).toBe(false);
    expect(isSeamlessRestartInterruptionError(null)).toBe(false);
  });

  it("merges WI-152 restart hot-resume pair into a single continuous logical session", () => {
    const asg1 = makeSummary({
      assignmentId: "asg-cf7cc40b",
      attemptNo: 1,
      status: "interrupted",
      lastError: "Host restarted while running",
      errorSummary: "Host restarted while running",
      startedAt: 1_798_646_413_656,
      endedAt: 1_798_647_546_395,
      createdAt: 1_798_646_409_253,
      isActive: false,
      canSendMessage: false,
      sendMode: "readonly",
    });
    const asg2 = makeSummary({
      assignmentId: "asg-ca382570",
      attemptNo: 2,
      status: "running",
      modelEffort: "",
      lastError: null,
      errorSummary: null,
      startedAt: 1_798_647_555_144,
      endedAt: null,
      createdAt: 1_798_647_546_395,
      isActive: true,
      canSendMessage: true,
      sendMode: "live",
      liveActivity: {
        phase: "tool_running",
        currentToolTitle: "git status --short",
        lastEventAt: 1_798_647_605_953,
        phaseStartedAt: 1_798_647_605_000,
        toolCallCount: 5,
        consecutiveFailureStreak: 0,
      },
    });

    const consolidated = consolidateWorkerSessionSummaries([asg2, asg1]);
    expect(consolidated).toHaveLength(1);
    expect(consolidated[0]).toMatchObject({
      assignmentId: "asg-ca382570",
      attemptNo: 1,
      status: "running",
      isActive: true,
      canSendMessage: true,
      sendMode: "live",
      driverSessionId: "e3966b11-0c10-480f-8915-0e66c264af5c",
      startedAt: 1_798_646_413_656,
      createdAt: 1_798_646_409_253,
      endedAt: null,
      lastError: null,
      mergedAssignmentIds: ["asg-cf7cc40b", "asg-ca382570"],
      resumedCount: 1,
    });
    expect(consolidated[0]!.liveActivity?.currentToolTitle).toBe("git status --short");

    // Idempotent when called repeatedly
    expect(consolidateWorkerSessionSummaries(consolidated)).toEqual(consolidated);

    const metrics = deriveLogicalJobMetrics(
      { attemptNo: 2, startedAt: 1_798_647_555_144 },
      consolidated,
    );
    expect(metrics).toEqual({
      attemptNo: 1,
      startedAt: 1_798_646_413_656,
    });

    expect(resolveLogicalSessionAssignmentIds(consolidated, "asg-ca382570")).toEqual([
      "asg-cf7cc40b",
      "asg-ca382570",
    ]);
    expect(resolveLogicalSessionAssignmentIds(consolidated, "asg-cf7cc40b")).toEqual([
      "asg-cf7cc40b",
      "asg-ca382570",
    ]);
    expect(resolveLogicalSessionAssignmentIds(consolidated, undefined)).toBeUndefined();
  });

  it("merges multi-restart chains including detached null-session entries and preserves earliest start time and last non-null sessionId", () => {
    const chain = [
      makeSummary({
        assignmentId: "asg-1",
        attemptNo: 1,
        status: "interrupted",
        driverSessionId: "abef9b8d-4d82-41da-b86b-b395d4b769e0",
        lastError: "Host restarted while running",
        startedAt: 1_798_633_470_832,
        endedAt: 1_798_633_590_611,
        createdAt: 1_798_633_467_791,
      }),
      makeSummary({
        assignmentId: "asg-2",
        attemptNo: 2,
        status: "interrupted",
        driverSessionId: null,
        lastError: "Detached after host restart",
        startedAt: null,
        endedAt: 1_798_635_000_000,
        createdAt: 1_798_633_590_611,
      }),
      makeSummary({
        assignmentId: "asg-3",
        attemptNo: 3,
        status: "interrupted",
        driverSessionId: "abef9b8d-4d82-41da-b86b-b395d4b769e0",
        lastError: "Hibernated while waiting for human",
        startedAt: 1_798_638_443_842,
        endedAt: 1_798_638_491_735,
        createdAt: 1_798_635_000_000,
      }),
      makeSummary({
        assignmentId: "asg-4",
        attemptNo: 4,
        status: "completed",
        driverSessionId: null,
        lastError: null,
        startedAt: null,
        endedAt: 1_798_639_377_213,
        createdAt: 1_798_638_491_735,
      }),
    ];

    const out = consolidateWorkerSessionSummaries(chain);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      assignmentId: "asg-4",
      attemptNo: 1,
      status: "completed",
      driverSessionId: "abef9b8d-4d82-41da-b86b-b395d4b769e0",
      startedAt: 1_798_633_470_832,
      createdAt: 1_798_633_467_791,
      endedAt: 1_798_639_377_213,
      mergedAssignmentIds: ["asg-1", "asg-2", "asg-3", "asg-4"],
      resumedCount: 3,
    });
  });

  it("does NOT merge independent retries, completed follow-ups, provider switches, quota handoffs with new sessionId, or integrator roles", () => {
    const failedToRunning = consolidateWorkerSessionSummaries([
      makeSummary({
        assignmentId: "asg-f1",
        attemptNo: 1,
        status: "failed",
        lastError: "Silent exit",
        startedAt: 1000,
        endedAt: 2000,
        createdAt: 900,
      }),
      makeSummary({
        assignmentId: "asg-f2",
        attemptNo: 2,
        status: "running",
        isActive: true,
        startedAt: 3000,
        createdAt: 2500,
      }),
    ]);
    expect(failedToRunning).toHaveLength(2);
    expect(failedToRunning.map((s) => [s.assignmentId, s.attemptNo])).toEqual([
      ["asg-f2", 2],
      ["asg-f1", 1],
    ]);

    const completedToRunning = consolidateWorkerSessionSummaries([
      makeSummary({ assignmentId: "asg-c1", attemptNo: 1, status: "completed", createdAt: 900 }),
      makeSummary({ assignmentId: "asg-c2", attemptNo: 2, status: "running", isActive: true, createdAt: 2000 }),
    ]);
    expect(completedToRunning).toHaveLength(2);

    const stoppedToRunning = consolidateWorkerSessionSummaries([
      makeSummary({ assignmentId: "asg-s1", attemptNo: 1, status: "stopped", createdAt: 900 }),
      makeSummary({ assignmentId: "asg-s2", attemptNo: 2, status: "running", isActive: true, createdAt: 2000 }),
    ]);
    expect(stoppedToRunning).toHaveLength(2);

    const crossProvider = consolidateWorkerSessionSummaries([
      makeSummary({
        assignmentId: "asg-p1",
        attemptNo: 1,
        status: "interrupted",
        providerId: "claude",
        lastError: "Host restarted while running",
        createdAt: 900,
      }),
      makeSummary({
        assignmentId: "asg-p2",
        attemptNo: 2,
        status: "running",
        providerId: "antigravity",
        isActive: true,
        createdAt: 2000,
      }),
    ]);
    expect(crossProvider).toHaveLength(2);

    const quotaNewSession = consolidateWorkerSessionSummaries([
      makeSummary({
        assignmentId: "asg-q1",
        attemptNo: 1,
        status: "interrupted",
        driverSessionId: "sess-old",
        lastError: "当前订阅/模型达到使用上限",
        createdAt: 900,
      }),
      makeSummary({
        assignmentId: "asg-q2",
        attemptNo: 2,
        status: "running",
        driverSessionId: "sess-new",
        isActive: true,
        createdAt: 2000,
      }),
    ]);
    expect(quotaNewSession).toHaveLength(2);

    const workerVsIntegrator = consolidateWorkerSessionSummaries([
      makeSummary({
        assignmentId: "asg-w1",
        attemptNo: 1,
        role: "worker",
        status: "interrupted",
        lastError: "Host restarted while running",
        createdAt: 900,
      }),
      makeSummary({
        assignmentId: "asg-i2",
        attemptNo: 2,
        role: "integrator",
        status: "running",
        isActive: true,
        createdAt: 2000,
      }),
    ]);
    expect(workerVsIntegrator).toHaveLength(2);
  });

  it("merges only the restart continuation segment in a mixed failed -> interrupted -> running history", () => {
    const out = consolidateWorkerSessionSummaries([
      makeSummary({
        assignmentId: "asg-1",
        attemptNo: 1,
        status: "failed",
        driverSessionId: "sess-a",
        lastError: "Build failed",
        startedAt: 1000,
        endedAt: 2000,
        createdAt: 900,
      }),
      makeSummary({
        assignmentId: "asg-2",
        attemptNo: 2,
        status: "interrupted",
        driverSessionId: "sess-b",
        lastError: "Host restarted while running",
        startedAt: 3000,
        endedAt: 4000,
        createdAt: 2500,
      }),
      makeSummary({
        assignmentId: "asg-3",
        attemptNo: 3,
        status: "running",
        driverSessionId: "sess-b",
        lastError: null,
        startedAt: 5000,
        endedAt: null,
        createdAt: 4000,
        isActive: true,
      }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      assignmentId: "asg-3",
      attemptNo: 2,
      status: "running",
      startedAt: 3000,
      mergedAssignmentIds: ["asg-2", "asg-3"],
      resumedCount: 1,
    });
    expect(out[1]).toMatchObject({
      assignmentId: "asg-1",
      attemptNo: 1,
      status: "failed",
      startedAt: 1000,
    });
    expect(out[1]!.mergedAssignmentIds).toBeUndefined();

    expect(
      countLogicalAssignmentAttempts([
        makeAssignment({ id: "asg-1", attemptNo: 1, status: "failed", driverSessionId: "sess-a", lastError: "Build failed" }),
        makeAssignment({ id: "asg-2", attemptNo: 2, status: "interrupted", driverSessionId: "sess-b", lastError: "Host restarted while running" }),
        makeAssignment({ id: "asg-3", attemptNo: 3, status: "running", driverSessionId: "sess-b", lastError: null }),
      ]),
    ).toBe(2);
  });

  it("integrates end-to-end with SchedulingOrchestrator, WorkerStreamStore.listEntries(assignmentIds), getWorkerLogs, and getProjectDispatch", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-resume-consol-"));
    const dataDir = path.join(tmpRoot, "data");
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "resume-consol-secret-0123456789",
    });
    const driver = new FakeAcpDriver();
    const server = await buildServer(config, { runtimeDriver: driver });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Resume Consolidation Project",
        idea: "Verify restart session consolidation",
        engineType: "web",
        autoStart: false,
      }),
    });
    const projectId = ((await projRes.json()) as { project: { id: string } }).project.id;

    const t0 = 1_798_646_409_253;
    const tStart1 = t0 + 4_403;
    const tRestart = tStart1 + 1_132_739;
    const tStart2 = tRestart + 8_749;

    // Seed Ticket A: pure host-restart hot-resume (WI-152 shape)
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
          id, project_id, title, mandate, role_label, workspace_mode, status,
          active_assignment_id, provider_id, model_id, depends_on_json, created_at, updated_at
        ) VALUES ('tkt-hot', ?, 'Hot Resume Ticket', 'Finish work', '前端', 'isolated_worktree', 'running', 'asg-hot-2', 'antigravity', 'gemini-pro-orchestrator-neon', '[]', ?, ?)`,
      )
      .run(projectId, t0, tStart2);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
          id, ticket_id, attempt_no, role, provider_id, model_id, driver_session_id, status, last_error, started_at, ended_at, created_at
        ) VALUES
          ('asg-hot-1', 'tkt-hot', 1, 'worker', 'antigravity', 'gemini-pro-orchestrator-neon', 'e3966b11-0c10-480f-8915-0e66c264af5c', 'interrupted', 'Host restarted while running', ?, ?, ?),
          ('asg-hot-2', 'tkt-hot', 2, 'worker', 'antigravity', 'gemini-pro-orchestrator-neon', 'e3966b11-0c10-480f-8915-0e66c264af5c', 'running', NULL, ?, NULL, ?)`,
      )
      .run(tStart1, tRestart, t0, tStart2, tRestart);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
          id, project_id, orca_environment, task_title, role_label, agent_id, model_id, worktree_mode, spec_md, depends_on_job_ids_json,
          attempt_no, status, started_at, created_at, updated_at, finished_at
        ) VALUES ('tkt-hot', ?, 'local', 'Hot Resume Ticket', '前端', 'antigravity', 'gemini-pro-orchestrator-neon', 'isolated_worktree', 'spec', '[]', 2, 'running', ?, ?, ?, NULL)`,
      )
      .run(projectId, tStart2, t0, tStart2);

    const stream = new WorkerStreamStore(server.db);
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-hot",
      assignmentId: "asg-hot-1",
      subject: "session_started",
      body: "Worker #1 (antigravity) 已启动会话",
      createdAt: tStart1,
    });
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-hot",
      assignmentId: "asg-hot-2",
      subject: "recovery",
      body: "服务端重启后恢复执行，请检查当前工作区进度并继续完成。",
      createdAt: tRestart,
    });
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-hot",
      assignmentId: "asg-hot-2",
      subject: "session_started",
      body: "Worker #2 (antigravity · gemini-pro-orchestrator-neon) 已热恢复原会话（loadSession 命中: e3966b11-0c10-480f-8915-0e66c264af5c）",
      createdAt: tStart2,
    });

    // Seed Ticket B: mixed failed -> interrupted (host restart) -> running
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
          id, project_id, title, mandate, role_label, workspace_mode, status,
          active_assignment_id, provider_id, model_id, depends_on_json, created_at, updated_at
        ) VALUES ('tkt-mix', ?, 'Mixed Retry Ticket', 'Finish mix', '前端', 'isolated_worktree', 'running', 'asg-mix-3', 'antigravity', 'gemini-pro-orchestrator-neon', '[]', ?, ?)`,
      )
      .run(projectId, t0, tStart2);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
          id, ticket_id, attempt_no, role, provider_id, model_id, driver_session_id, status, last_error, started_at, ended_at, created_at
        ) VALUES
          ('asg-mix-1', 'tkt-mix', 1, 'worker', 'antigravity', 'gemini-pro-orchestrator-neon', 'sess-mix-1', 'failed', 'Compile error', ?, ?, ?),
          ('asg-mix-2', 'tkt-mix', 2, 'worker', 'antigravity', 'gemini-pro-orchestrator-neon', 'sess-mix-2', 'interrupted', 'Host restarted while running', ?, ?, ?),
          ('asg-mix-3', 'tkt-mix', 3, 'worker', 'antigravity', 'gemini-pro-orchestrator-neon', 'sess-mix-2', 'running', NULL, ?, NULL, ?)`,
      )
      .run(t0 + 100, t0 + 200, t0, tStart1, tRestart, t0 + 300, tStart2, tRestart);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
          id, project_id, orca_environment, task_title, role_label, agent_id, model_id, worktree_mode, spec_md, depends_on_job_ids_json,
          attempt_no, status, started_at, created_at, updated_at, finished_at
        ) VALUES ('tkt-mix', ?, 'local', 'Mixed Retry Ticket', '前端', 'antigravity', 'gemini-pro-orchestrator-neon', 'isolated_worktree', 'spec', '[]', 3, 'running', ?, ?, ?, NULL)`,
      )
      .run(projectId, tStart2, t0, tStart2);
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-mix",
      assignmentId: "asg-mix-1",
      subject: "note",
      body: "round1-only-entry",
      createdAt: t0 + 150,
    });
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-mix",
      assignmentId: "asg-mix-2",
      subject: "note",
      body: "round2-before-restart",
      createdAt: tStart1 + 10,
    });
    stream.recordSystemEvent({
      projectId,
      ticketId: "tkt-mix",
      assignmentId: "asg-mix-3",
      subject: "note",
      body: "round2-after-restart",
      createdAt: tStart2 + 10,
    });
    stream.close();

    // 1. Orchestrator summaries are consolidated
    const hotSummaries = server.schedulingOrchestrator.getWorkerSessionSummaries("tkt-hot");
    expect(hotSummaries).toHaveLength(1);
    expect(hotSummaries[0]!.attemptNo).toBe(1);
    expect(hotSummaries[0]!.startedAt).toBe(tStart1);
    expect(hotSummaries[0]!.mergedAssignmentIds).toEqual(["asg-hot-1", "asg-hot-2"]);

    // 2. Worker logs HTTP API returns consolidated worker + earliest startedAt + continuous entries
    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/tkt-hot/logs?limit=120`,
      { headers: { Cookie: cookie } },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as {
      job: { attemptNo: number; startedAt: number | null };
      workers: WorkerSessionSummary[];
      entries: Array<{ assignmentId: string | null; body: string }>;
    };
    expect(logsJson.workers).toHaveLength(1);
    expect(logsJson.job.attemptNo).toBe(1);
    expect(logsJson.job.startedAt).toBe(tStart1);
    expect(logsJson.entries.map((e) => e.assignmentId)).toEqual([
      "asg-hot-1",
      "asg-hot-2",
      "asg-hot-2",
    ]);

    // 3. Mixed ticket filtered by active assignment returns merged restart segment and excludes round 1
    const mixLogsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/tkt-mix/logs?limit=120&assignmentId=asg-mix-3`,
      { headers: { Cookie: cookie } },
    );
    expect(mixLogsRes.status).toBe(200);
    const mixLogsJson = (await mixLogsRes.json()) as {
      job: { attemptNo: number; startedAt: number | null };
      workers: WorkerSessionSummary[];
      entries: Array<{ assignmentId: string | null; body: string }>;
    };
    expect(mixLogsJson.workers).toHaveLength(2);
    expect(mixLogsJson.job.attemptNo).toBe(2);
    expect(mixLogsJson.entries.map((e) => e.body)).toEqual([
      "round2-before-restart",
      "round2-after-restart",
    ]);

    // 4. Project dispatch API normalizes attemptNo and startedAt on jobs
    const dispRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    expect(dispRes.status).toBe(200);
    const dispJson = (await dispRes.json()) as {
      jobs: Array<{ id: string; attemptNo: number; startedAt: number | null; workerSessions?: WorkerSessionSummary[] }>;
    };
    const hotJob = dispJson.jobs.find((j) => j.id === "tkt-hot")!;
    expect(hotJob.attemptNo).toBe(1);
    expect(hotJob.startedAt).toBe(tStart1);
    expect(hotJob.workerSessions).toHaveLength(1);
  });
});
