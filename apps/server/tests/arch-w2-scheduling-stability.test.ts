import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { TranscriptCoalescer } from "../src/realtime/transcript-buffer.js";
import { AcpClient } from "../src/scheduling/acp-client.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { RecoveryTracker } from "../src/scheduling/failure-recovery.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { COORDINATOR_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorkerActivityTracker } from "../src/scheduling/worker-activity-tracker.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorkerStreamStore } from "../src/scheduling/worker-stream-store.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const SCHED_SRC_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "../src/scheduling",
);

function makeTmpDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  return fs.mkdtempSync(path.join(TEMP_BASE, prefix));
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepo(repoDir: string): void {
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ["init", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
  git(repoDir, ["config", "user.name", "GameStudio Test"]);
  fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Arch W2 Test\n", "utf8");
  fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, ".gamestudio", "gate.json"),
    JSON.stringify({
      commands: [{ name: "noop-gate", command: "node -e 'process.exit(0)'" }],
    }),
    "utf8",
  );
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-q", "-m", "initial"]);
}

function collectSourceFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFilesRecursive(abs));
    } else if (entry.name.endsWith(".ts")) {
      out.push(abs);
    }
  }
  return out;
}

describe("Arch Wave 2 (W2-3): scheduling decomposition, transactions, async git, memory hygiene & watchdog", () => {
  const tempDirs: string[] = [];
  const cleanups: Array<() => Promise<void>> = [];

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
  });

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function trackDir(prefix: string): string {
    const dir = makeTmpDir(prefix);
    tempDirs.push(dir);
    return dir;
  }

  function createProjectDb() {
    const root = trackDir("gs-w2-3-");
    const dataDir = path.join(root, "data");
    const repoDir = path.join(root, "repo");
    initGitRepo(repoDir);
    const db = openDatabase(dataDir);
    runMigrations(db);
    const now = Date.now();
    const projectId = "proj-w2-3";
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "w2-3", "W2-3", "web", 10, now, now);
    cleanups.push(async () => {
      if (db.open) db.close();
    });
    return { root, dataDir, repoDir, db, projectId };
  }

  async function setupOrchestratorServer(
    fakeDriver: FakeAcpDriver,
    extraOpts?: {
      workerStallWarnMs?: number;
      workerStallAbortMs?: number;
      workerStallCheckIntervalMs?: number;
    },
  ) {
    const root = trackDir("gs-w2-3-srv-");
    const dataDir = path.join(root, "data");
    const repoDir = path.join(root, "repo");
    initGitRepo(repoDir);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password",
        STUDIO_TOKEN_SECRET: "test-secret-0123456789abcdef",
      }),
      { runtimeDriver: fakeDriver },
    );
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => server.close());

    if (extraOpts) {
      const orch = server.schedulingOrchestrator as unknown as {
        deps: Record<string, unknown>;
      };
      if (extraOpts.workerStallWarnMs !== undefined) {
        orch.deps.workerStallWarnMs = extraOpts.workerStallWarnMs;
      }
      if (extraOpts.workerStallAbortMs !== undefined) {
        orch.deps.workerStallAbortMs = extraOpts.workerStallAbortMs;
      }
      if (extraOpts.workerStallCheckIntervalMs !== undefined) {
        orch.deps.workerStallCheckIntervalMs = extraOpts.workerStallCheckIntervalMs;
      }
    }

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password" }),
    });
    const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;
    const createRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "W2-3 Project",
        idea: "Stability test",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const created = (await createRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, repoDir, projectId: created.project.id };
  }

  describe("1. WorkerStreamStore seqCounter release & batch transactions", () => {
    it("releases per-ticket seqCounters and re-hydrates MAX(seq) from SQLite cleanly", () => {
      const { db, projectId } = createProjectDb();
      const store = new WorkerStreamStore(db);
      const tkt = "tkt-seq-1";
      const e1 = store.recordUserMessage({
        projectId,
        ticketId: tkt,
        subject: "user",
        body: "first",
        triggerId: "tr-1",
      });
      const e2 = store.recordUserMessage({
        projectId,
        ticketId: tkt,
        subject: "user",
        body: "second",
        triggerId: "tr-2",
      });
      expect(e1.seq).toBe(1);
      expect(e2.seq).toBe(2);
      expect(store.hasSeqCounter(tkt)).toBe(true);
      expect(store.getSeqCounterSize()).toBe(1);

      store.releaseTicketSeqCounter(tkt);
      expect(store.hasSeqCounter(tkt)).toBe(false);
      expect(store.getSeqCounterSize()).toBe(0);

      const e3 = store.recordUserMessage({
        projectId,
        ticketId: tkt,
        subject: "user",
        body: "third",
        triggerId: "tr-3",
      });
      expect(e3.seq).toBe(3);
    });

    it("wraps updateDeliveryStatusByTriggers, settleRunningToolCalls, and pruneExpiredStreamPayloads in SQLite transactions", () => {
      const { db, projectId } = createProjectDb();
      const emitted: string[] = [];
      const store = new WorkerStreamStore(db, {
        onEntryUpdated: (_pid, entry) => emitted.push(`${entry.id}:${entry.deliveryStatus ?? entry.toolStatus}`),
      });
      const txSpy = vi.spyOn(db, "transaction");
      const tkt = "tkt-tx-1";
      store.recordUserMessage({
        projectId,
        ticketId: tkt,
        subject: "user",
        body: "msg",
        triggerId: "tr-tx",
        deliveryStatus: "queued",
      });
      store.onAcpEvent(projectId, tkt, null, {
        type: "tool_call",
        raw: { toolCallId: "tc-1", title: "read_file", status: "running" },
      });

      const beforeCalls = txSpy.mock.calls.length;
      store.updateDeliveryStatusByTriggers(projectId, tkt, ["tr-tx"], "delivered");
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforeCalls);

      const beforeSettle = txSpy.mock.calls.length;
      store.settleRunningToolCalls({ projectId, ticketId: tkt, status: "completed" });
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforeSettle);

      const beforePrune = txSpy.mock.calls.length;
      store.pruneExpiredStreamPayloads(1);
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforePrune);
      expect(emitted.length).toBeGreaterThan(0);
    });
  });

  describe("2. RecoveryTracker rateLimitHits expiry & ticket-scoped cleanup", () => {
    it("prunes expired single-hit rateLimitHits buckets and clears deliver:/integ: keys via clearTicket", () => {
      const tracker = new RecoveryTracker();
      const t0 = 10_000;
      expect(tracker.recordRateLimitHit("pool-old", t0, 5_000)).toBe(1);
      expect(tracker.recordRateLimitHit("pool-fresh", t0 + 10_000, 30_000)).toBe(1);
      expect(tracker.hasRateLimitHits("pool-old")).toBe(false);
      expect(tracker.hasRateLimitHits("pool-fresh")).toBe(true);

      tracker.setInternal("tkt-a", {
        startedAt: t0,
        networkAttempts: 1,
        authReprobeAttempts: 0,
        autoHealAttempts: 0,
        info: { state: "waiting_network", reason: "r", attempt: 1, nextRetryAt: t0 + 1000 },
      });
      tracker.setInternal("deliver:tkt-a", {
        startedAt: t0,
        networkAttempts: 1,
        authReprobeAttempts: 0,
        autoHealAttempts: 0,
        info: { state: "waiting_network", reason: "r", attempt: 1, nextRetryAt: t0 + 1000 },
      });
      tracker.setInternal("integ:tkt-a", {
        startedAt: t0,
        networkAttempts: 1,
        authReprobeAttempts: 0,
        autoHealAttempts: 0,
        info: { state: "waiting_network", reason: "r", attempt: 1, nextRetryAt: t0 + 1000 },
      });
      tracker.recordRateLimitHit("tkt-a", t0 + 10_000, 60_000);
      tracker.recordRateLimitHit("deliver:tkt-a", t0 + 10_000, 60_000);
      tracker.recordRateLimitHit("integ:tkt-a", t0 + 10_000, 60_000);

      tracker.clearTicket("tkt-a");
      expect(tracker.get("tkt-a")).toBeNull();
      expect(tracker.get("deliver:tkt-a")).toBeNull();
      expect(tracker.get("integ:tkt-a")).toBeNull();
      expect(tracker.hasRateLimitHits("tkt-a")).toBe(false);
      expect(tracker.hasRateLimitHits("deliver:tkt-a")).toBe(false);
      expect(tracker.hasRateLimitHits("integ:tkt-a")).toBe(false);
    });
  });

  describe("3. TranscriptCoalescer bounded FIFO writesByRun", () => {
    it("evicts oldest entries beyond maxWritesByRunEntries while keeping recent evicted run metrics readable", async () => {
      const { db, projectId } = createProjectDb();
      const now = Date.now();
      const memberId = "mem-tc";
      const taskId = "task-tc";
      const runnerId = "runner-tc";
      db.prepare(
        `INSERT INTO members (id, display_name, kind, created_at, updated_at) VALUES (?, 'Agent', 'agent', ?, ?)`,
      ).run(memberId, now, now);
      db.prepare(
        `INSERT INTO runners (id, name, os, arch, status, capabilities_json)
         VALUES (?, 'Runner', 'darwin', 'arm64', 'online', '[]')`,
      ).run(runnerId);
      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, creator_member_id, status, created_at, updated_at)
         VALUES (?, ?, 'T', 'code', ?, 'in_progress', ?, ?)`,
      ).run(taskId, projectId, memberId, now, now);

      const coalescer = new TranscriptCoalescer(db, 500, { maxWritesByRunEntries: 5 });
      cleanups.push(() => coalescer.stop());

      for (let i = 1; i <= 8; i++) {
        const runId = `run-fifo-${i}`;
        db.prepare(
          `INSERT INTO task_runs (id, task_id, project_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at)
           VALUES (?, ?, ?, ?, ?, ?, 'codex', 'running', ?, ?)`,
        ).run(runId, taskId, projectId, memberId, i, runnerId, now, now);
        coalescer.pushDelta({
          runId,
          seq: 1,
          eventKind: "assistant_delta",
          text: `delta-${i}`,
          ts: now + i,
          projectId,
          taskId,
          memberId,
        });
        await coalescer.flushRun(runId);
        coalescer.evictRun(runId);
      }

      expect(coalescer.writesByRun.size).toBe(5);
      expect(coalescer.writesByRun.has("run-fifo-1")).toBe(false);
      expect(coalescer.writesByRun.has("run-fifo-2")).toBe(false);
      expect(coalescer.writesByRun.has("run-fifo-3")).toBe(false);
      expect(coalescer.writesByRun.get("run-fifo-8")).toBeGreaterThanOrEqual(1);
    });
  });

  describe("4. AcpClient async log tailer & prompt chunk cap", () => {
    it("uses async fs.promises in startSessionLogTailer (zero sync FS) and caps prompt chunks", async () => {
      const acpClientSrc = fs.readFileSync(path.join(SCHED_SRC_DIR, "acp-client.ts"), "utf8");
      const tailerStart = acpClientSrc.indexOf("private startSessionLogTailer(");
      const tailerEnd = acpClientSrc.indexOf("private rejectAllPending(", tailerStart);
      expect(tailerStart).toBeGreaterThan(-1);
      expect(tailerEnd).toBeGreaterThan(tailerStart);
      const tailerBody = acpClientSrc.slice(tailerStart, tailerEnd);
      expect(tailerBody).not.toMatch(/\b(existsSync|readdirSync|statSync|openSync|readSync|closeSync)\b/);

      const root = trackDir("gs-acp-async-");
      const logDir = path.join(root, "logs");
      fs.mkdirSync(logDir, { recursive: true });
      const logFile = path.join(logDir, "opencode.log");
      fs.writeFileSync(logFile, "", "utf8");

      const fakeScript = path.join(root, "fake-acp.cjs");
      fs.writeFileSync(
        fakeScript,
        `
const fs = require("node:fs");
const logFile = ${JSON.stringify(logFile)};
let buf = "";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "ses_async_1", configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      const mode = msg.params.prompt[0].text;
      if (mode === "flood") {
        for (let i = 0; i < 40; i++) {
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "ses_async_1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "X".repeat(50) } } } });
        }
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      } else if (mode === "log-err") {
        setTimeout(() => {
          fs.appendFileSync(logFile, 'timestamp=2026-12-28T00:00:00Z level=ERROR run=x message="stream error" providerID=opencode modelID=big-pickle session.id=ses_async_1 small=false agent=gs-coordinator error.error="AI_APICallError: Free usage limit reached"\\n');
        }, 30);
      }
    }
  }
});
process.stdin.resume();
`,
        "utf8",
      );

      const client = new AcpClient({
        command: process.execPath,
        args: [fakeScript],
        cwd: root,
        sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
        sessionLogWatch: { logDirs: [logDir], pollIntervalMs: 25 },
        failFastGraceMs: 120,
      });
      cleanups.push(() => client.close());

      await client.initialize(5000);
      const sess = await client.newSession({ cwd: root, mcpServers: [] }, 5000);

      const flood = await client.prompt(sess.sessionId, "flood", {
        timeoutMs: 5000,
        idleTimeoutMs: 5000,
        maxOutputChars: 128,
      });
      expect(flood.text.length).toBeLessThan(260);
      expect(flood.text).toContain("truncated");

      await expect(
        client.prompt(sess.sessionId, "log-err", {
          timeoutMs: 5000,
          idleTimeoutMs: 5000,
        }),
      ).rejects.toMatchObject({
        name: "AcpProviderStreamError",
        category: "free_quota_exhausted",
      });
    });
  });

  describe("5. AcpRuntimeDriver finally serialization, worker idle timeout & stall watchdog", () => {
    it("serializes coordinator finally teardown/switch without deadlock or reusing dying entry, and enforces workerIdleTimeoutMs", async () => {
      const root = trackDir("gs-acp-driver-race-");
      const dataDir = path.join(root, "data");
      fs.mkdirSync(dataDir, { recursive: true });
      const db = openDatabase(dataDir);
      runMigrations(db);
      const gateway = new SchedulingMcpGateway({
        engine: {} as never,
        mergeQueue: {} as never,
      });
      await gateway.start();

      const fakeCli = path.join(root, "fake-race-cli.cjs");
      fs.writeFileSync(
        fakeCli,
        `
let buf = "";
let sessSeq = 0;
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
    } else if (msg.method === "session/new") {
      sessSeq += 1;
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-" + process.pid + "-" + sessSeq, configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      const text = msg.params.prompt[0].text;
      if (text === "turn1") {
        setTimeout(() => {
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok:" + msg.params.sessionId } } } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        }, 80);
      } else if (text === "turn2") {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok:" + msg.params.sessionId } } } });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      } else if (text === "worker-active") {
        let count = 0;
        const t = setInterval(() => {
          count += 1;
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "tick" } } } });
          if (count >= 4) {
            clearInterval(t);
            send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          }
        }, 55);
      } else if (text === "worker-hang") {
        // Silent hang
      }
    }
  }
});
process.stdin.resume();
`,
        "utf8",
      );

      const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
      registry.registerProvider({
        id: "fake",
        displayName: "Fake CLI",
        command: process.execPath,
        args: [fakeCli],
        preferredMcpTransport: "http",
      });
      const driver = new AcpRuntimeDriver({
        dataDir,
        registry,
        mcpGateway: gateway,
        deferLiveProbeOnPassive: true,
        openCodeLogDirs: false,
        workerIdleTimeoutMs: 140,
      });
      cleanups.push(async () => {
        await driver.close();
        await gateway.stop();
        if (db.open) db.close();
      });

      const p1 = driver.startCoordinatorTurn({
        projectId: "proj-race",
        providerId: "fake",
        prompt: "turn1",
      });
      // Wait until warm session is genuinely active in turn1, then invalidate (sets pendingInvalidation) while launching turn2
      const warmDeadline = Date.now() + 3000;
      while (
        Date.now() < warmDeadline &&
        (driver.getWarmCoordinatorInfo("proj-race")?.activeTurns ?? 0) === 0
      ) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(driver.getWarmCoordinatorInfo("proj-race")?.activeTurns).toBe(1);
      await driver.invalidateCoordinator("proj-race");
      const p2 = driver.startCoordinatorTurn({
        projectId: "proj-race",
        providerId: "fake",
        prompt: "turn2",
      });

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1.sessionId).not.toBe(r2.sessionId);

      // Worker emitting updates every 55ms (>220ms total > 140ms idle) must succeed
      const activeRes = await driver.startSession({
        projectId: "proj-race",
        role: "worker",
        providerId: "fake",
        cwd: root,
        ticketId: "tkt-active",
        initialPrompt: "worker-active",
        mcpToken: gateway.issueToken({ role: "worker", projectId: "proj-race", ticketId: "tkt-active" }),
        mcpHttpUrl: "http://127.0.0.1:1/noop",
        sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
      });
      expect(activeRes.text).toBe("ticktickticktick");
      await driver.stopSession(activeRes.sessionId);

      // Silent hung worker must hit workerIdleTimeoutMs
      await expect(
        driver.startSession({
          projectId: "proj-race",
          role: "worker",
          providerId: "fake",
          cwd: root,
          ticketId: "tkt-hang",
          initialPrompt: "worker-hang",
          mcpToken: gateway.issueToken({ role: "worker", projectId: "proj-race", ticketId: "tkt-hang" }),
          mcpHttpUrl: "http://127.0.0.1:1/noop",
          sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
        }),
      ).rejects.toThrow(/idle for 140ms/i);
    });

    it("wires checkStallProgress watchdog (warn without kill, hard-abort on prolonged silence)", async () => {
      const tracker = new WorkerActivityTracker();
      tracker.start("tkt-w1", 1000);
      expect(tracker.checkHardStall("tkt-w1", 1000 + 31 * 60_000, 60 * 60_000)).toBeNull();
      expect(tracker.checkAllStallProgress(1000 + 31 * 60_000, 30 * 60_000)).toHaveLength(1);
      // Waiting human must never trigger hard stall
      tracker.onWaitingHuman("tkt-w1", 1000 + 40 * 60_000);
      expect(tracker.checkHardStall("tkt-w1", 1000 + 200 * 60_000, 60 * 60_000)).toBeNull();

      const fakeDriver = new FakeAcpDriver();
      const stoppedSessions: string[] = [];
      const origStop = fakeDriver.stopSession.bind(fakeDriver);
      fakeDriver.stopSession = async (sid: string) => {
        stoppedSessions.push(sid);
        return origStop(sid);
      };
      let releaseWorker!: () => void;
      fakeDriver.onWorkerSession = async () => {
        await new Promise<void>((resolve) => {
          releaseWorker = resolve;
        });
        throw new Error("watchdog aborted hung session");
      };

      const { server, projectId } = await setupOrchestratorServer(fakeDriver, {
        workerStallWarnMs: 100,
        workerStallAbortMs: 250,
      });

      const [res] = server.schedulingOrchestrator.engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tr-stall", title: "Hung Task", mandate: "hang" },
      ]);
      const ticketId = res!.ticketId!;
      server.schedulingOrchestrator.effects.kick();

      const waitRunning = async () => {
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          if (
            server.schedulingOrchestrator.engine.getTicket(ticketId)?.status === "running" &&
            fakeDriver.workerSessions.length > 0
          ) {
            return;
          }
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error("ticket did not reach running");
      };
      await waitRunning();
      const activeSid = fakeDriver.workerSessions[0]!.sessionId;

      const tNow = Date.now();
      // Soft warn only (does not stop session)
      const softRes = server.schedulingOrchestrator.runWorkerStallWatchdogPass(tNow + 150);
      expect(softRes.warnedTicketIds).toContain(ticketId);
      expect(softRes.abortedTicketIds).not.toContain(ticketId);
      expect(stoppedSessions).not.toContain(activeSid);

      // Hard abort triggers stopSession on silent hung worker
      const hardRes = server.schedulingOrchestrator.runWorkerStallWatchdogPass(tNow + 300);
      expect(hardRes.abortedTicketIds).toContain(ticketId);
      await new Promise((r) => setTimeout(r, 40));
      expect(stoppedSessions).toContain(activeSid);
      releaseWorker?.();
    });
  });

  describe("6. MergeQueueService transaction atomicity & zero execFileSync", () => {
    it("rolls back merge queue row when engine transition throws across reconcileExternalMerge, escalateToL2, discardMerge, and merge completion", async () => {
      const { repoDir, db, projectId } = createProjectDb();
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(4);
      const engine = new SchedulingEngine(db, queue, slots);
      const worktrees = new WorktreeManager();
      const mergeQueue = new MergeQueueService(db, engine, worktrees);
      cleanups.push(() => queue.stop());

      // Case A: reconcileExternalMerge rollback
      const [r1] = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tx-m1", title: "TX Reconcile", mandate: "m1" },
      ]);
      const id1 = r1!.ticketId!;
      const wt1 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id1, slug: "tx-m1" });
      engine.assignWorkspace(id1, {
        worktreePath: wt1.worktreePath,
        branchName: wt1.branchName,
        baseGitRef: wt1.baseCommitSha,
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt1.worktreePath, "m1.txt"), "m1\n");
      git(wt1.worktreePath, ["add", "m1.txt"]);
      git(wt1.worktreePath, ["commit", "-q", "-m", "m1"]);
      engine.workerReport(id1, { state: "ready", summary: "ok" });
      mergeQueue.enqueueMerge(id1);

      const spyMerged = vi.spyOn(engine, "markTicketMerged").mockImplementationOnce(() => {
        throw new Error("simulated markTicketMerged crash");
      });
      await expect(
        mergeQueue.reconcileExternalMerge(id1, { projectRoot: repoDir, forceManualConfirm: true }),
      ).rejects.toThrow("simulated markTicketMerged crash");
      expect(mergeQueue.getItem(id1)?.status).toBe("queued");
      expect(engine.getTicket(id1)?.status).toBe("ready_to_merge");
      spyMerged.mockRestore();

      // Case B: escalateToL2 rollback on markTicketMergeBlocked failure (corrupt worktree missing)
      const [r1b] = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tx-m1b", title: "TX Escalate", mandate: "m1b" },
      ]);
      const id1b = r1b!.ticketId!;
      engine.workerReport(id1b, { state: "ready", summary: "ok" });
      mergeQueue.enqueueMerge(id1b);
      const spyBlocked = vi.spyOn(engine, "markTicketMergeBlocked").mockImplementationOnce(() => {
        throw new Error("simulated markTicketMergeBlocked crash");
      });
      await expect(
        mergeQueue.processTicketMerge(id1b, { projectRoot: repoDir }),
      ).rejects.toThrow("simulated markTicketMergeBlocked crash");
      expect(mergeQueue.getItem(id1b)?.status).toBe("queued");
      expect(engine.getTicket(id1b)?.status).toBe("ready_to_merge");
      spyBlocked.mockRestore();

      // Case C: discardMerge rollback on engine.stopTicket failure
      const [r2] = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tx-m2", title: "TX Discard", mandate: "m2" },
      ]);
      const id2 = r2!.ticketId!;
      const wt2 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id2, slug: "tx-m2" });
      engine.assignWorkspace(id2, {
        worktreePath: wt2.worktreePath,
        branchName: wt2.branchName,
        baseGitRef: wt2.baseCommitSha,
        targetBranch: "main",
      });
      engine.workerReport(id2, { state: "ready", summary: "ok" });
      mergeQueue.enqueueMerge(id2);

      const spyStop = vi.spyOn(engine, "stopTicket").mockImplementationOnce(() => {
        throw new Error("simulated stopTicket crash");
      });
      await expect(mergeQueue.discardMerge(id2, { projectRoot: repoDir })).rejects.toThrow(
        "simulated stopTicket crash",
      );
      expect(mergeQueue.getItem(id2)?.status).toBe("queued");
      spyStop.mockRestore();

      // Case D: dirty-main merge with add + modify + delete works with async git helpers
      fs.writeFileSync(path.join(repoDir, "keep.txt"), "orig\n");
      fs.writeFileSync(path.join(repoDir, "delme.txt"), "bye\n");
      git(repoDir, ["add", "keep.txt", "delme.txt"]);
      git(repoDir, ["commit", "-q", "-m", "add keep and delme"]);

      const [r3] = engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tx-dirty", title: "Dirty Async", mandate: "dirty" },
      ]);
      const id3 = r3!.ticketId!;
      const wt3 = await worktrees.createWorktree({ projectRoot: repoDir, ticketId: id3, slug: "dirty-async" });
      engine.assignWorkspace(id3, {
        worktreePath: wt3.worktreePath,
        branchName: wt3.branchName,
        baseGitRef: wt3.baseCommitSha,
        targetBranch: "main",
      });
      fs.writeFileSync(path.join(wt3.worktreePath, "added.txt"), "hello\n");
      fs.writeFileSync(path.join(wt3.worktreePath, "keep.txt"), "updated\n");
      fs.rmSync(path.join(wt3.worktreePath, "delme.txt"));
      git(wt3.worktreePath, ["add", "-A"]);
      git(wt3.worktreePath, ["commit", "-q", "-m", "dirty async changes"]);
      engine.workerReport(id3, { state: "ready", summary: "ok" });
      fs.writeFileSync(path.join(repoDir, "README.md"), "# User Dirty Edit\n");
      mergeQueue.enqueueMerge(id3);
      const dirtyRes = await mergeQueue.processTicketMerge(id3, { projectRoot: repoDir });
      expect(dirtyRes.status).toBe("merged");
      expect(fs.readFileSync(path.join(repoDir, "added.txt"), "utf8")).toBe("hello\n");
      expect(fs.readFileSync(path.join(repoDir, "keep.txt"), "utf8")).toBe("updated\n");
      expect(fs.existsSync(path.join(repoDir, "delme.txt"))).toBe(false);
      expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe("# User Dirty Edit\n");

      // Source assertion: zero execFileSync in merge-queue-service.ts
      const mqSrc = fs.readFileSync(path.join(SCHED_SRC_DIR, "merge-queue-service.ts"), "utf8");
      expect(mqSrc).not.toContain("execFileSync");
    });
  });

  describe("7. SchedulingOrchestrator resolveDecision order, transactions, leak cleanup & zero execFileSync", () => {
    it("keeps decision cards pending_decision when downstream fails and allows clean retry (project & global)", async () => {
      const fakeDriver = new FakeAcpDriver();
      const { server, projectId } = await setupOrchestratorServer(fakeDriver);
      const orch = server.schedulingOrchestrator;

      const [r1] = orch.engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tr-dec-1", title: "Merge Card", mandate: "m" },
      ]);
      const ticketId = r1!.ticketId!;
      orch.engine.workerReport(ticketId, { state: "ready", summary: "ready" });
      orch.engine.markTicketMergeBlocked(ticketId, "conflict");

      const now = Date.now();
      const msgId = "msg-dec-retry";
      server.db
        .prepare(
          `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
           VALUES (?, ?, 'dispatcher', 'decision_card', 'Merge conflict', ?, 'pending_decision', ?)`,
        )
        .run(
          msgId,
          projectId,
          JSON.stringify({
            ticketId,
            mergeQueueDecision: true,
            title: "Merge Card",
            question: "Resolve?",
            options: [
              { id: "approve_merge", label: "Approve" },
              { id: "discard_merge", label: "Discard" },
            ],
          }),
          now,
        );

      const globalMsgId = "gmsg-dec-retry";
      server.db
        .prepare(
          `INSERT INTO studio_dispatch_messages (
             id, role, kind, content_md, payload_json, target_project_ids_json,
             linked_project_id, linked_project_message_id, status, created_at
           ) VALUES (?, 'dispatcher', 'decision_card', 'Merge conflict', ?, ?, ?, ?, 'pending_decision', ?)`,
        )
        .run(
          globalMsgId,
          JSON.stringify({ ticketId, mergeQueueDecision: true }),
          JSON.stringify([projectId]),
          projectId,
          msgId,
          now,
        );

      const discardSpy = vi
        .spyOn(orch, "discardTicketMerge")
        .mockRejectedValueOnce(new Error("downstream discard failure"));

      await expect(
        orch.resolveGlobalDecision(globalMsgId, { choice: "discard_merge" }),
      ).rejects.toThrow("downstream discard failure");

      const projStatusAfterErr = server.db
        .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
        .get(msgId) as { status: string };
      const globalStatusAfterErr = server.db
        .prepare("SELECT status FROM studio_dispatch_messages WHERE id = ?")
        .get(globalMsgId) as { status: string };
      expect(projStatusAfterErr.status).toBe("pending_decision");
      expect(globalStatusAfterErr.status).toBe("pending_decision");

      // Retry succeeds and marks both resolved
      discardSpy.mockRestore();
      await orch.resolveGlobalDecision(globalMsgId, { choice: "discard_merge" });
      const projStatusAfterRetry = server.db
        .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
        .get(msgId) as { status: string };
      const globalStatusAfterRetry = server.db
        .prepare("SELECT status FROM studio_dispatch_messages WHERE id = ?")
        .get(globalMsgId) as { status: string };
      expect(projStatusAfterRetry.status).toBe("resolved");
      expect(globalStatusAfterRetry.status).toBe("resolved");
    });

    it("wraps stopTicket, archiveOrDeleteWorkerJob, and restoreWorkerJob in SQLite transactions and cleans all 7 leaky maps", async () => {
      const fakeDriver = new FakeAcpDriver();
      const { server, projectId } = await setupOrchestratorServer(fakeDriver);
      const orch = server.schedulingOrchestrator;

      const [r1] = orch.engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tr-clean-1", title: "Leak Test", mandate: "m" },
      ]);
      const ticketId = r1!.ticketId!;

      // Populate runtime maps via public/stream paths
      orch.workerStreams.recordUserMessage({
        projectId,
        ticketId,
        subject: "user",
        body: "hi",
        triggerId: "tr-u1",
      });
      expect(orch.workerStreams.hasSeqCounter(ticketId)).toBe(true);

      const txSpy = vi.spyOn(server.db, "transaction");
      const beforeStop = txSpy.mock.calls.length;
      await orch.stopTicket(projectId, ticketId);
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforeStop);

      const afterStopCounts = orch.getRuntimeStateCounts();
      expect(afterStopCounts.workerLiveLogs).toBe(0);
      expect(afterStopCounts.ticketCapsuleMap).toBe(0);
      expect(afterStopCounts.interruptedForSteerTickets).toBe(0);
      expect(afterStopCounts.lastIntegratorTargetByTicket).toBe(0);
      expect(afterStopCounts.streamSeqCounters).toBe(0);

      const beforeArchive = txSpy.mock.calls.length;
      await orch.archiveOrDeleteWorkerJob(projectId, ticketId, { mode: "archive" });
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforeArchive);

      const beforeRestore = txSpy.mock.calls.length;
      await orch.restoreWorkerJob(projectId, ticketId);
      expect(txSpy.mock.calls.length).toBeGreaterThan(beforeRestore);

      // Verify zero execFileSync in scheduling-orchestrator.ts and orchestrator/**
      const orchFiles = [
        path.join(SCHED_SRC_DIR, "scheduling-orchestrator.ts"),
        ...collectSourceFilesRecursive(path.join(SCHED_SRC_DIR, "orchestrator")),
      ];
      for (const file of orchFiles) {
        expect(fs.readFileSync(file, "utf8")).not.toContain("execFileSync");
      }
    });

    it("does not pollute activeCapsuleByProject outside coord turn, deduplicates/resets hooksEvaluatedTicketIds, and emits fresh follow-up card when approve_merge stays needs_human", async () => {
      const fakeDriver = new FakeAcpDriver();
      const { server, projectId, repoDir } = await setupOrchestratorServer(fakeDriver);
      const orch = server.schedulingOrchestrator;

      // 1) activeCapsuleByProject is NOT set when ensureProgressCapsule runs outside an active coordinator turn
      const [rh] = orch.engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tr-cap-1", title: "Cap Test", mandate: "c" },
      ]);
      const capTicket = orch.engine.getTicket(rh!.ticketId!)!;
      orch.ensureProgressCapsule(projectId, [capTicket]);
      expect(orch.getRuntimeStateCounts().activeCapsuleByProject).toBe(0);

      // 2) hooksEvaluatedTicketIds prevents duplicate hook evaluation and clears on stop/archive/retry
      orch.harness.upsertProjectHookRule(repoDir, {
        id: "hook-followup",
        name: "Followup Hook",
        trigger: "ticket_merged",
        condition: { minChangedFiles: 0 },
        action: {
          type: "enqueue_ticket",
          taskType: "integration",
          title: "Post-merge Followup",
          roleLabel: "QA",
          mandate: "Check merge",
          dependsOnTriggerTicket: true,
        },
        enabled: true,
      });
      await orch.evaluateAndEnqueueMergedHooks(projectId, capTicket, null);
      expect(orch.state.hooksEvaluatedTicketIds.has(capTicket.id)).toBe(true);
      await orch.evaluateAndEnqueueMergedHooks(projectId, capTicket, null);
      expect(
        orch.engine.listTickets(projectId).filter((t) => t.title === "Post-merge Followup").length,
      ).toBe(1);
      await orch.stopTicket(projectId, capTicket.id);
      expect(orch.state.hooksEvaluatedTicketIds.has(capTicket.id)).toBe(false);

      // 3) resolveDecision(approve_merge) staying needs_human resolves old card AND emits a fresh follow-up card
      const [rm] = orch.engine.routeBatch(projectId, [
        { kind: "accept", triggerId: "tr-recard", title: "Still Conflicted", mandate: "m" },
      ]);
      const mergeTicketId = rm!.ticketId!;
      orch.engine.workerReport(mergeTicketId, { state: "ready", summary: "ready" });
      orch.engine.markTicketMergeBlocked(mergeTicketId, "conflict");
      const oldMsgId = "msg-old-merge-card";
      server.db
        .prepare(
          `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
           VALUES (?, ?, 'dispatcher', 'decision_card', 'Conflict headline', ?, 'pending_decision', ?)`,
        )
        .run(
          oldMsgId,
          projectId,
          JSON.stringify({
            ticketId: mergeTicketId,
            mergeQueueDecision: true,
            question: "Conflict headline",
            options: [{ id: "approve_merge", label: "Approve" }],
          }),
          Date.now(),
        );
      const approveSpy = vi
        .spyOn(orch.mergeQueue, "approveMerge")
        .mockResolvedValueOnce({
          id: "mq-recard",
          projectId,
          ticketId: mergeTicketId,
          status: "needs_human",
          tier: "L2",
          mergeStrategy: "no_ff",
          requireApproval: false,
          conflictingFiles: ["src/a.ts"],
          gateReport: null,
          integratorAttempts: 2,
          mergedCommitSha: null,
          lastError: "still conflicted",
          createdAt: Date.now(),
          updatedAt: Date.now(),
          mergedAt: null,
        });
      await orch.resolveDecision(projectId, oldMsgId, { choice: "approve_merge" });
      approveSpy.mockRestore();

      const oldStatus = server.db
        .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
        .get(oldMsgId) as { status: string };
      expect(oldStatus.status).toBe("resolved");
      const pendingCards = server.db
        .prepare(
          `SELECT id, payload_json FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
        )
        .all(projectId) as Array<{ id: string; payload_json: string }>;
      const followUp = pendingCards.find((c) => {
        if (c.id === oldMsgId) return false;
        try {
          return JSON.parse(c.payload_json).ticketId === mergeTicketId;
        } catch {
          return false;
        }
      });
      expect(followUp).toBeDefined();
    });
  });
});
