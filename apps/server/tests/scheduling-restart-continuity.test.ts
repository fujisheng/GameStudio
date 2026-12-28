import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import type {
  DriverSessionHandle,
  DriverStartSessionSpec,
} from "../src/scheduling/runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function waitFor<T>(
  fn: () => T | Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 8000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`waitFor timed out; last value: ${JSON.stringify(last)}`);
}

/**
 * Simulates real AcpClient behavior where `driver.close()` terminates live ACP child
 * processes and causes in-flight session/coordinator turns to reject with SIGTERM errors.
 */
class ShutdownInterruptibleFakeDriver extends FakeAcpDriver {
  readonly capturedStartSpecs: DriverStartSessionSpec[] = [];
  private readonly pendingRejectors = new Set<(err: Error) => void>();

  override async startCoordinatorTurn(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    providerId: string;
    modelId?: string | null;
    prompt: string;
    images?: DriverStartSessionSpec["images"];
    mcpHttpUrl?: string;
    onModelResolved?: (modelId: string) => void;
  }): Promise<DriverSessionHandle> {
    let rejector: ((err: Error) => void) | null = null;
    const raceClose = new Promise<never>((_resolve, reject) => {
      rejector = reject;
      this.pendingRejectors.add(reject);
    });
    try {
      return await Promise.race([super.startCoordinatorTurn(spec), raceClose]);
    } finally {
      if (rejector) this.pendingRejectors.delete(rejector);
    }
  }

  override async startSession(
    spec: DriverStartSessionSpec,
  ): Promise<DriverSessionHandle> {
    this.capturedStartSpecs.push(spec);
    let rejector: ((err: Error) => void) | null = null;
    const raceClose = new Promise<never>((_resolve, reject) => {
      rejector = reject;
      this.pendingRejectors.add(reject);
    });
    try {
      return await Promise.race([super.startSession(spec), raceClose]);
    } finally {
      if (rejector) this.pendingRejectors.delete(rejector);
    }
  }

  override async close(): Promise<void> {
    const rejectors = [...this.pendingRejectors];
    this.pendingRejectors.clear();
    for (const reject of rejectors) {
      reject(new Error("ACP process exited with code null (signal SIGTERM)"));
    }
    await super.close();
  }
}

describe("Scheduling Restart & App-Upgrade Continuity (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createTestEnv() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-restart-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Restart Test\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "restart-test-secret-0123456789abc",
    });

    cleanups.push(async () => {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    return { tmpRoot, dataDir, repoDir, config };
  }

  async function loginAndCreateProject(httpBase: string, repoDir: string) {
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
        name: "Continuity Test Game",
        idea: "Verify task survival across restart",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { cookie, projectId: projJson.project.id };
  }

  it("preserves running worker without failing (even when maxAutoHealRounds=0) across server.close() and auto-resumes with same sessionId + high-fidelity handoff fallback", async () => {
    const { dataDir, repoDir, config } = createTestEnv();
    const driver1 = new ShutdownInterruptibleFakeDriver();
    const server1 = await buildServer(config, { runtimeDriver: driver1 });
    let server1Closed = false;
    cleanups.push(async () => {
      if (!server1Closed) await server1.close();
    });
    const httpBase1 = await server1.app.listen({ port: 0, host: "127.0.0.1" });
    const { cookie, projectId } = await loginAndCreateProject(httpBase1, repoDir);

    server1.db
      .prepare("UPDATE studio_settings SET max_auto_heal_rounds = 0 WHERE id = 'default'")
      .run();

    driver1.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-1";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "Build HUD System",
            mandate: "Create src/hud.ts and commit it",
            roleLabel: "程序",
          },
        ],
      });
      return "Dispatched";
    };

    let workerEntered!: () => void;
    const workerStartedPromise = new Promise<void>((res) => {
      workerEntered = res;
    });
    driver1.onWorkerSession = async ({ cwd, onUpdate, sessionId }) => {
      fs.mkdirSync(path.join(cwd, "src"), { recursive: true });
      fs.writeFileSync(path.join(cwd, "src", "hud-partial.ts"), "export const partial = true;\n");
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "Creating src/hud-partial.ts before upgrade interruption...",
      });
      workerEntered();
      // Keep running indefinitely until driver1.close() interrupts it with SIGTERM
      await new Promise<never>(() => undefined);
    };

    const sendRes = await fetch(`${httpBase1}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Implement HUD system" }),
    });
    expect(sendRes.status).toBe(202);

    await workerStartedPromise;
    await waitFor(
      () => server1.schedulingOrchestrator.engine.listTickets(projectId),
      (list) => list.length === 1 && list[0]!.status === "running",
    );
    const ticketBefore = server1.schedulingOrchestrator.engine.listTickets(projectId)[0]!;
    const firstSessionId = driver1.workerSessions[0]!.sessionId;

    // Graceful shutdown while worker is running and maxAutoHealRounds = 0
    await server1.close();
    server1Closed = true;

    // Inspect persisted DB BEFORE second server boots
    const midDb = new Database(path.join(dataDir, "gamestudio.db"), { readonly: true });
    try {
      const midTicket = midDb
        .prepare("SELECT status, ended_at, retained_reason FROM scheduling_tickets WHERE id = ?")
        .get(ticketBefore.id) as {
        status: string;
        ended_at: number | null;
        retained_reason: string | null;
      };
      expect(midTicket.status).toBe("running");
      expect(midTicket.ended_at).toBeNull();

      const errorMsgs = midDb
        .prepare(
          "SELECT content_md FROM dispatch_messages WHERE project_id = ? AND kind = 'error'",
        )
        .all(projectId) as Array<{ content_md: string }>;
      expect(errorMsgs).toEqual([]);

      const streamCount = (
        midDb
          .prepare("SELECT COUNT(*) AS c FROM worker_stream_entries WHERE ticket_id = ?")
          .get(ticketBefore.id) as { c: number }
      ).c;
      expect(streamCount).toBeGreaterThan(0);
    } finally {
      midDb.close();
    }

    // Boot second server on the exact same dataDir (simulating upgrade/reinstall)
    const driver2 = new ShutdownInterruptibleFakeDriver();
    driver2.onWorkerSession = async ({ cwd, mcpHttpUrl, resumeSessionId }) => {
      expect(resumeSessionId).toBe(firstSessionId);
      // Partial file written before shutdown is still present in the isolated worktree
      expect(fs.existsSync(path.join(cwd, "src", "hud-partial.ts"))).toBe(true);
      fs.writeFileSync(path.join(cwd, "src", "hud.ts"), "export const hudReady = true;\n");
      git(cwd, ["add", "."]);
      git(cwd, ["commit", "-q", "-m", "feat: finish HUD after restart"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "Finished HUD after upgrade resume",
        verificationEvidence: "HUD files committed",
      });
    };

    const server2 = await buildServer(config, { runtimeDriver: driver2 });
    cleanups.push(async () => {
      await server2.close();
    });
    const httpBase2 = await server2.app.listen({ port: 0, host: "127.0.0.1" });

    await waitFor(
      () => server2.schedulingOrchestrator.engine.listTickets(projectId),
      (list) => list.length === 1 && list[0]!.status === "merged",
      10_000,
    );

    const workerStartSpecs = driver2.capturedStartSpecs.filter(
      (s) => s.role === "worker",
    );
    expect(workerStartSpecs.length).toBe(1);
    const resumeSpec = workerStartSpecs[0]!;
    expect(resumeSpec.resumeSessionId).toBe(firstSessionId);
    expect(resumeSpec.resumePrompt).toContain("恢复");
    // High-fidelity handoff fallback must ALSO be embedded in initialPrompt if session/load fails
    expect(resumeSpec.initialPrompt).toContain("高保真");

    const login2 = await fetch(`${httpBase2}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    expect(login2.status).toBe(200);
    // Original client session cookie from BEFORE server restart remains valid without re-login
    const meWithOldCookie = await fetch(`${httpBase2}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(meWithOldCookie.status).toBe(200);
    expect(fs.existsSync(path.join(repoDir, "src", "hud.ts"))).toBe(true);
  });

  it(
    "recovers interrupted merging / ready_to_merge tickets on startup while leaving needs_human / require_approval items alone",
    async () => {
    const { dataDir, repoDir, config } = createTestEnv();
    const driver1 = new ShutdownInterruptibleFakeDriver();
    const server1 = await buildServer(config, { runtimeDriver: driver1 });
    const httpBase1 = await server1.app.listen({ port: 0, host: "127.0.0.1" });
    const { projectId } = await loginAndCreateProject(httpBase1, repoDir);
    await server1.close();

    // Seed two tickets with real isolated worktrees before server2 boots
    const wtMgr = new WorktreeManager();
    const db = openDatabase(dataDir);
    runMigrations(db);
    try {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);
      const created = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "trg-m1",
          title: "Auto Merge Interrupted",
          mandate: "Commit feature-m1",
          roleLabel: "程序",
        },
        {
          kind: "accept",
          triggerId: "trg-m2",
          title: "Needs Human Preserved",
          mandate: "Commit feature-m2",
          roleLabel: "程序",
        },
      ]);
      const t1 = created[0]!.ticketId!;
      const t2 = created[1]!.ticketId!;

      const wt1 = await wtMgr.createWorktree({
        projectRoot: repoDir,
        ticketId: t1,
        slug: "auto-merge-interrupted",
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt1.worktreePath, "m1.ts"), "export const m1 = 1;\n");
      git(wt1.worktreePath, ["add", "."]);
      git(wt1.worktreePath, ["commit", "-q", "-m", "feat: m1"]);
      engine.assignWorkspace(t1, {
        workspaceMode: "isolated_worktree",
        worktreePath: wt1.worktreePath,
        branchName: wt1.branchName,
        baseGitRef: wt1.baseCommitSha,
        targetBranch: wt1.targetBranch,
      });

      const wt2 = await wtMgr.createWorktree({
        projectRoot: repoDir,
        ticketId: t2,
        slug: "needs-human-preserved",
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt2.worktreePath, "m2.ts"), "export const m2 = 2;\n");
      git(wt2.worktreePath, ["add", "."]);
      git(wt2.worktreePath, ["commit", "-q", "-m", "feat: m2"]);
      engine.assignWorkspace(t2, {
        workspaceMode: "isolated_worktree",
        worktreePath: wt2.worktreePath,
        branchName: wt2.branchName,
        baseGitRef: wt2.baseCommitSha,
        targetBranch: wt2.targetBranch,
      });

      const now = Date.now();
      // Simulate t1 interrupted mid-merge (`status='merging'`, queue `status='rebasing'`)
      db.prepare(
        "UPDATE scheduling_tickets SET status = 'merging', updated_at = ? WHERE id = ?",
      ).run(now, t1);
      db.prepare(
        `INSERT INTO scheduling_merge_queue
          (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, created_at, updated_at)
         VALUES (?, ?, ?, 'rebasing', 'L0', 'no_ff', 0, ?, ?)`,
      ).run("mq-m1", projectId, t1, now, now);

      // Simulate t2 awaiting producer approval (`ready_to_merge` + `needs_human`)
      db.prepare(
        "UPDATE scheduling_tickets SET status = 'ready_to_merge', updated_at = ? WHERE id = ?",
      ).run(now, t2);
      db.prepare(
        `INSERT INTO scheduling_merge_queue
          (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, last_error, created_at, updated_at)
         VALUES (?, ?, ?, 'needs_human', 'L2', 'no_ff', 1, 'Needs approval', ?, ?)`,
      ).run("mq-m2", projectId, t2, now, now);
      db.prepare("DELETE FROM scheduling_effects").run();
    } finally {
      db.close();
    }

    const driver2 = new ShutdownInterruptibleFakeDriver();
    const server2 = await buildServer(config, { runtimeDriver: driver2 });
    cleanups.push(async () => {
      await server2.close();
    });

    await waitFor(
      () => server2.schedulingOrchestrator.engine.listTickets(projectId),
      (list) => list.some((t) => t.title === "Auto Merge Interrupted" && t.status === "merged"),
      10_000,
    );

    const ticketsAfter = server2.schedulingOrchestrator.engine.listTickets(projectId);
    const t2After = ticketsAfter.find((t) => t.title === "Needs Human Preserved")!;
    expect(t2After.status).toBe("ready_to_merge");
    expect(fs.existsSync(path.join(repoDir, "m1.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "m2.ts"))).toBe(false);
  }, 15_000);

  it("preserves in-flight coordinator route_turn across graceful shutdown without writing thread error and completes routing on reboot", async () => {
    const { dataDir, repoDir, config } = createTestEnv();
    const driver1 = new ShutdownInterruptibleFakeDriver();
    const server1 = await buildServer(config, { runtimeDriver: driver1 });
    let server1Closed = false;
    cleanups.push(async () => {
      if (!server1Closed) await server1.close();
    });
    const httpBase1 = await server1.app.listen({ port: 0, host: "127.0.0.1" });
    const { cookie, projectId } = await loginAndCreateProject(httpBase1, repoDir);

    let coordEntered!: () => void;
    const coordEnteredPromise = new Promise<void>((res) => {
      coordEntered = res;
    });
    driver1.onCoordinatorTurn = async () => {
      coordEntered();
      await new Promise<never>(() => undefined);
    };

    const sendRes = await fetch(`${httpBase1}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Add pause menu" }),
    });
    expect(sendRes.status).toBe(202);
    await coordEnteredPromise;

    await server1.close();
    server1Closed = true;

    const midDb = new Database(path.join(dataDir, "gamestudio.db"), { readonly: true });
    try {
      const threadRow = midDb
        .prepare("SELECT status, last_error FROM project_dispatch_threads WHERE project_id = ?")
        .get(projectId) as { status: string; last_error: string | null };
      expect(threadRow.status).not.toBe("error");

      const errorMsgs = midDb
        .prepare(
          "SELECT content_md FROM dispatch_messages WHERE project_id = ? AND kind = 'error'",
        )
        .all(projectId) as Array<{ content_md: string }>;
      expect(errorMsgs).toEqual([]);

      const effectCount = (
        midDb
          .prepare("SELECT COUNT(*) AS c FROM scheduling_effects WHERE kind = 'route_turn'")
          .get() as { c: number }
      ).c;
      expect(effectCount).toBe(1);
    } finally {
      midDb.close();
    }

    const driver2 = new ShutdownInterruptibleFakeDriver();
    driver2.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-coord";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "Build Pause Menu",
            mandate: "Create src/pause.ts",
            roleLabel: "前端UI",
          },
        ],
      });
      return "Routed after restart";
    };
    driver2.onWorkerSession = async ({ cwd, mcpHttpUrl }) => {
      fs.mkdirSync(path.join(cwd, "src"), { recursive: true });
      fs.writeFileSync(path.join(cwd, "src", "pause.ts"), "export const pause = true;\n");
      git(cwd, ["add", "."]);
      git(cwd, ["commit", "-q", "-m", "feat: pause menu"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "Pause menu done",
        verificationEvidence: "Committed",
      });
    };

    const server2 = await buildServer(config, { runtimeDriver: driver2 });
    cleanups.push(async () => {
      await server2.close();
    });

    await waitFor(
      () => server2.schedulingOrchestrator.engine.listTickets(projectId),
      (list) => list.length === 1 && list[0]!.status === "merged",
      10_000,
    );
    expect(fs.existsSync(path.join(repoDir, "src", "pause.ts"))).toBe(true);
  });

  it(
    "wakes stranded queued tickets (missing effect or future due_at) and waiting_human tickets with undelivered human_reply on startup",
    async () => {
    const { dataDir, repoDir, config } = createTestEnv();
    const driver1 = new ShutdownInterruptibleFakeDriver();
    const server1 = await buildServer(config, { runtimeDriver: driver1 });
    const httpBase1 = await server1.app.listen({ port: 0, host: "127.0.0.1" });
    const { projectId } = await loginAndCreateProject(httpBase1, repoDir);
    await server1.close();

    const db = openDatabase(dataDir);
    runMigrations(db);
    let qMissingId = "";
    let qFutureId = "";
    let wHumanId = "";
    try {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);
      const created = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "trg-q1", title: "Queued Missing", mandate: "Task q1" },
        { kind: "accept", triggerId: "trg-q2", title: "Queued Future", mandate: "Task q2" },
        { kind: "accept", triggerId: "trg-w1", title: "Waiting Human Reply", mandate: "Task w1" },
      ]);
      qMissingId = created[0]!.ticketId!;
      qFutureId = created[1]!.ticketId!;
      wHumanId = created[2]!.ticketId!;

      // Make q1 lose its launch_assignment effect
      db.prepare("DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?").run(
        qMissingId,
      );
      // Make q2 have a stale future backoff (1 hour from now)
      db.prepare(
        "UPDATE scheduling_effects SET due_at = ?, attempts = 4, last_error = 'stale backoff' WHERE kind = 'launch_assignment' AND effect_key = ?",
      ).run(Date.now() + 3_600_000, qFutureId);

      // Make w1 running -> waiting_human -> human replied right before shutdown, leaving undelivered input & stale assignment
      const wAsg = engine.getTicket(wHumanId)!.activeAssignmentId!;
      engine.markAssignmentRunning(wHumanId, wAsg, "sess-wh-prior");
      engine.workerReport(wHumanId, {
        state: "blocked",
        summary: "Need decision",
        humanAction: "Confirm layout",
      });
      // Simulate server crashed after saving human_reply input before deliver_input ran
      const now = Date.now();
      db.prepare(
        `INSERT INTO scheduling_inputs (id, ticket_id, trigger_id, kind, from_human, text, created_at)
         VALUES ('inp-wh-1', ?, 'trg-reply-1', 'human_reply', 1, 'Use dark theme', ?)`,
      ).run(wHumanId, now);
      db.prepare(
        "DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
      ).run(wHumanId);
    } finally {
      db.close();
    }

    const driver2 = new ShutdownInterruptibleFakeDriver();
    const seenHumanPrompts: string[] = [];
    driver2.onWorkerSession = async ({ ticketId, cwd, mcpHttpUrl, initialPrompt }) => {
      if (ticketId === wHumanId) {
        seenHumanPrompts.push(initialPrompt);
      }
      fs.writeFileSync(path.join(cwd, `${ticketId}.txt`), "done\n");
      git(cwd, ["add", "."]);
      git(cwd, ["commit", "-q", "-m", `feat: ${ticketId}`]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: `Completed ${ticketId}`,
        verificationEvidence: "ok",
      });
    };

    const server2 = await buildServer(config, { runtimeDriver: driver2 });
    cleanups.push(async () => {
      await server2.close();
    });

    await waitFor(
      () => server2.schedulingOrchestrator.engine.listTickets(projectId),
      (list) =>
        [qMissingId, qFutureId, wHumanId].every(
          (id) => list.find((t) => t.id === id)?.status === "merged",
        ),
      12_000,
    );
    expect(seenHumanPrompts.join("\n")).toContain("Use dark theme");
  }, 15_000);

  it("resets attempts and last_error when EffectsQueue.enqueue overwrites an existing effect", () => {
    const { dataDir } = createTestEnv();
    const db = openDatabase(dataDir);
    runMigrations(db);
    cleanups.push(async () => {
      db.close();
    });

    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    queue.pause();
    queue.enqueue("launch_assignment", "tkt-reset-test", { step: 1 });
    db.prepare(
      "UPDATE scheduling_effects SET attempts = 5, last_error = 'previous error' WHERE kind = 'launch_assignment' AND effect_key = 'tkt-reset-test'",
    ).run();

    queue.enqueue("launch_assignment", "tkt-reset-test", { step: 2 });
    const row = db
      .prepare(
        "SELECT attempts, last_error, generation FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = 'tkt-reset-test'",
      )
      .get() as { attempts: number; last_error: string | null; generation: number };

    expect(row.attempts).toBe(0);
    expect(row.last_error).toBeNull();
    expect(row.generation).toBe(2);
  });

  it("isolates runtime recoverInterruptedThread(projectA) / POST /dispatch/recover to projectA without interrupting projectB running workers", async () => {
    const envA = createTestEnv();
    const envB = createTestEnv();
    const driver = new FakeAcpDriver();
    driver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "recovered ok",
      });
    };

    const server = await buildServer(envA.config, { runtimeDriver: driver });
    cleanups.push(async () => {
      await server.close();
    });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const { cookie, projectId: projectA } = await loginAndCreateProject(
      httpBase,
      envA.repoDir,
    );
    const projBRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Project B Continuity",
        idea: "Must stay untouched during projectA recover",
        engineType: "web",
        localPath: envB.repoDir,
        autoStart: false,
      }),
    });
    expect(projBRes.status).toBe(201);
    const projectB = ((await projBRes.json()) as { project: { id: string } }).project.id;

    const now = Date.now() - 5000;
    // Project A: running ticket to recover
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
          id, project_id, title, mandate, role_label, workspace_mode, status,
          active_assignment_id, provider_id, depends_on_json, created_at, updated_at
        ) VALUES ('tkt-rec-a', ?, 'Recover A', 'Finish A', '技术', 'serial_shared', 'running', 'asg-rec-a', 'antigravity', '[]', ?, ?)`,
      )
      .run(projectA, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
          id, ticket_id, attempt_no, role, provider_id, driver_session_id, status, started_at, created_at
        ) VALUES ('asg-rec-a', 'tkt-rec-a', 1, 'worker', 'antigravity', 'sess-a-1', 'running', ?, ?)`,
      )
      .run(now, now);

    // Project B: running + stranded queued + waiting_human tickets that MUST stay untouched
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
          id, project_id, title, mandate, role_label, workspace_mode, status,
          active_assignment_id, provider_id, depends_on_json, created_at, updated_at
        ) VALUES
          ('tkt-rec-b', ?, 'Running B', 'Keep B running', '技术', 'serial_shared', 'running', 'asg-rec-b', 'antigravity', '[]', ?, ?),
          ('tkt-rec-b-queued', ?, 'Queued B', 'Keep B queued', '技术', 'serial_shared', 'queued', 'asg-rec-b-q', 'antigravity', '[]', ?, ?),
          ('tkt-rec-b-wh', ?, 'WaitingHuman B', 'Keep B waiting_human', '技术', 'serial_shared', 'waiting_human', 'asg-rec-b-wh', 'antigravity', '[]', ?, ?)`,
      )
      .run(projectB, now, now, projectB, now, now, projectB, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
          id, ticket_id, attempt_no, role, provider_id, driver_session_id, status, started_at, created_at
        ) VALUES
          ('asg-rec-b', 'tkt-rec-b', 1, 'worker', 'antigravity', 'sess-b-1', 'running', ?, ?),
          ('asg-rec-b-q', 'tkt-rec-b-queued', 1, 'worker', 'antigravity', NULL, 'pending', NULL, ?),
          ('asg-rec-b-wh', 'tkt-rec-b-wh', 1, 'worker', 'antigravity', 'sess-b-wh', 'running', ?, ?)`,
      )
      .run(now, now, now, now, now);

    // Runtime recover scoped to project A
    const recoverRes = await fetch(
      `${httpBase}/api/projects/${projectA}/dispatch/recover`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(recoverRes.status).toBe(200);
    expect(((await recoverRes.json()) as { recovered: boolean }).recovered).toBe(true);

    // Project A recovered cleanly
    const asgA = server.db
      .prepare("SELECT status FROM scheduling_assignments WHERE id = 'asg-rec-a'")
      .get() as { status: string };
    expect(asgA.status).toBe("interrupted");
    await waitFor(
      () => server.schedulingOrchestrator.engine.listTickets(projectA),
      (list) => list.find((t) => t.id === "tkt-rec-a")?.status === "merged",
      5000,
    );

    // Project B MUST remain completely untouched
    const ticketB = server.db
      .prepare("SELECT status, active_assignment_id FROM scheduling_tickets WHERE id = 'tkt-rec-b'")
      .get() as { status: string; active_assignment_id: string | null };
    expect(ticketB.status).toBe("running");
    expect(ticketB.active_assignment_id).toBe("asg-rec-b");

    const asgB = server.db
      .prepare("SELECT status, ended_at FROM scheduling_assignments WHERE id = 'asg-rec-b'")
      .get() as { status: string; ended_at: number | null };
    expect(asgB.status).toBe("running");
    expect(asgB.ended_at).toBeNull();
    expect(server.schedulingOrchestrator.engine.listAssignments("tkt-rec-b")).toHaveLength(1);

    const bRecoveryInputs = (
      server.db
        .prepare("SELECT COUNT(*) AS c FROM scheduling_inputs WHERE ticket_id = 'tkt-rec-b' AND kind = 'recovery'")
        .get() as { c: number }
    ).c;
    expect(bRecoveryInputs).toBe(0);

    const bLaunchEffects = (
      server.db
        .prepare(
          "SELECT COUNT(*) AS c FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key IN ('tkt-rec-b', 'tkt-rec-b-queued')",
        )
        .get() as { c: number }
    ).c;
    expect(bLaunchEffects).toBe(0);

    const ticketBWh = server.db
      .prepare("SELECT active_assignment_id FROM scheduling_tickets WHERE id = 'tkt-rec-b-wh'")
      .get() as { active_assignment_id: string | null };
    expect(ticketBWh.active_assignment_id).toBe("asg-rec-b-wh");
    const asgBWh = server.db
      .prepare("SELECT status FROM scheduling_assignments WHERE id = 'asg-rec-b-wh'")
      .get() as { status: string };
    expect(asgBWh.status).toBe("running");

    // Cold-start parity: reconcileInterrupted() without args still recovers project B
    const coldRec = server.schedulingOrchestrator.engine.reconcileInterrupted();
    expect(coldRec.recoveredTickets).toBe(1);
    const asgBAfterCold = server.db
      .prepare("SELECT status FROM scheduling_assignments WHERE id = 'asg-rec-b'")
      .get() as { status: string };
    expect(asgBAfterCold.status).toBe("interrupted");
  });
});
