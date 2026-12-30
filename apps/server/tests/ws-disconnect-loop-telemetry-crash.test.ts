import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExecutionTelemetrySchema } from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AcpClient } from "../src/scheduling/acp-client.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { ExecutionTelemetryTracker } from "../src/scheduling/execution-telemetry-tracker.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorkerActivityTracker } from "../src/scheduling/worker-activity-tracker.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function insertProjectAndTicket(
  db: ReturnType<typeof openDatabase>,
  projectId: string,
  ticketId: string,
): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(projectId, `slug-${projectId}`, "Telemetry Crash Test", "web", 10, now, now);
  db.prepare(
    `INSERT INTO scheduling_tickets (id, project_id, title, mandate, role_label, status, provider_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ticketId,
    projectId,
    "Long tool title regression ticket",
    "Verify telemetry sanitization and ACP fault isolation",
    "开发",
    "queued",
    "antigravity",
    now,
    now,
  );
}

describe("WS disconnect loop regression: telemetry ZodError, ACP listener isolation, tool title clamping & session/load replay", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-ws-loop-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      if (db?.open) db.close();
    } catch {
      // ignore close errors during cleanup
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. ExecutionTelemetryTracker sanitizes oversized/malformed fields BEFORE schema parsing and never throws ZodError", () => {
    const projectId = "proj-tel-1";
    const ticketId = "tkt-tel-421";
    insertProjectAndTicket(db, projectId, ticketId);

    const emitted: unknown[] = [];
    const tracker = new ExecutionTelemetryTracker({
      db,
      progressThrottleMs: 0,
      onBroadcast: (ev) => emitted.push(ev),
    });

    try {
      // Exact crash reproduction from server-daemon.log: creating_session -> executing with 421+ char summary + secret
      tracker.transitionPhase(ticketId, "creating_session", { projectId });
      const longSummary = `Run command: ${"a".repeat(420)} Bearer sk-secret-token-999999`;
      const afterExec = tracker.updateProgress(ticketId, {
        projectId,
        phase: "executing",
        lastActivitySummary: longSummary,
      });

      expect(afterExec.phase).toBe("executing");
      expect(afterExec.lastActivitySummary).not.toBeNull();
      expect(afterExec.lastActivitySummary!.length).toBeLessThanOrEqual(240);
      expect(afterExec.lastActivitySummary!).not.toContain("sk-secret-token-999999");
      expect(() => ExecutionTelemetrySchema.parse(afterExec)).not.toThrow();

      const persistedRow = db
        .prepare("SELECT execution_telemetry_json FROM scheduling_tickets WHERE id = ?")
        .get(ticketId) as { execution_telemetry_json: string };
      expect(() =>
        ExecutionTelemetrySchema.parse(JSON.parse(persistedRow.execution_telemetry_json)),
      ).not.toThrow();

      // Bounded fields in transitionPhase()
      const bounded = tracker.transitionPhase(ticketId, "waiting_user_approval", {
        projectId,
        waitingReason: `${"w".repeat(320)} Bearer sk-wait-secret-111111`,
        errorSummary: `${"e".repeat(520)} Bearer sk-err-secret-222222`,
        degradedFrom: {
          requestedProviderId: "claude",
          requestedModelId: "claude-opus",
          effectiveProviderId: "antigravity",
          effectiveModelId: "gemini-pro",
          reasonCode: "quota_exceeded",
          reasonSummary: `${"r".repeat(350)} Bearer sk-deg-secret-333333`,
          capabilityLoss: ["vision"],
        },
        checkoutProgress: {
          checkedOutFiles: 12,
          totalFiles: 100,
          bytesProcessed: 2048,
          totalBytes: 4096,
          lfsFilesDownloaded: 1,
          lfsTotalFiles: 5,
          currentPath: `Assets/${"LongFolder/".repeat(35)}file.prefab`,
          percent: 150,
        },
        recoveryActions: Array.from({ length: 6 }, (_, idx) => ({
          kind: "retry_now" as const,
          label: `Action-${idx}-${"x".repeat(60)}`,
          primary: idx === 0,
        })),
      });

      expect(() => ExecutionTelemetrySchema.parse(bounded)).not.toThrow();
      expect(bounded.waitingReason!.length).toBeLessThanOrEqual(300);
      expect(bounded.waitingReason!).not.toContain("sk-wait-secret-111111");
      expect(bounded.errorSummary!.length).toBeLessThanOrEqual(500);
      expect(bounded.errorSummary!).not.toContain("sk-err-secret-222222");
      expect(bounded.degradedFrom!.reasonSummary.length).toBeGreaterThanOrEqual(1);
      expect(bounded.degradedFrom!.reasonSummary.length).toBeLessThanOrEqual(300);
      expect(bounded.degradedFrom!.reasonSummary).not.toContain("sk-deg-secret-333333");
      expect(bounded.checkoutProgress!.currentPath!.length).toBeLessThanOrEqual(260);
      expect(bounded.checkoutProgress!.percent).toBe(100);
      expect(bounded.recoveryActions.length).toBe(4);
      for (const action of bounded.recoveryActions) {
        expect(action.label.length).toBeGreaterThanOrEqual(1);
        expect(action.label.length).toBeLessThanOrEqual(32);
      }

      // Empty degradedFrom.reasonSummary fallback + updateProgress negative percent clamping
      const degradedEmpty = tracker.transitionPhase(ticketId, "waiting_auto_retry", {
        projectId,
        degradedFrom: {
          requestedProviderId: "claude",
          requestedModelId: null,
          effectiveProviderId: "antigravity",
          effectiveModelId: null,
          reasonCode: "fallback_code",
          reasonSummary: "",
          capabilityLoss: [],
        },
      });
      expect(degradedEmpty.degradedFrom!.reasonSummary.length).toBeGreaterThanOrEqual(1);
      expect(degradedEmpty.degradedFrom!.reasonSummary.length).toBeLessThanOrEqual(300);

      const progClamped = tracker.updateProgress(ticketId, {
        projectId,
        checkoutProgress: {
          checkedOutFiles: 5,
          totalFiles: 10,
          bytesProcessed: 50,
          totalBytes: 100,
          lfsFilesDownloaded: 0,
          lfsTotalFiles: 0,
          currentPath: `src/${"nested/".repeat(45)}index.ts`,
          percent: -10,
        },
        lastActivitySummary: "y".repeat(310),
      });
      expect(() => ExecutionTelemetrySchema.parse(progClamped)).not.toThrow();
      expect(progClamped.checkoutProgress!.currentPath!.length).toBeLessThanOrEqual(260);
      expect(progClamped.checkoutProgress!.percent).toBe(0);
      expect(progClamped.lastActivitySummary!.length).toBeLessThanOrEqual(240);

      // hydrateFromDb with unknown legacy error_category and 700-char secret-bearing retained_reason
      const legacyTicketId = "tkt-legacy-hydrate";
      const now = Date.now();
      db.prepare(
        `INSERT INTO scheduling_tickets (id, project_id, title, mandate, role_label, status, provider_id, error_category, retained_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        legacyTicketId,
        projectId,
        "Legacy error row",
        "Check hydrateFromDb resilience",
        "开发",
        "failed",
        "antigravity",
        "legacy_weird_error",
        `${"z".repeat(700)} Bearer sk-legacy-secret-999999`,
        now - 1000,
        now,
      );
      const hydrated = tracker.hydrateFromDb(legacyTicketId);
      expect(hydrated).not.toBeNull();
      expect(() => ExecutionTelemetrySchema.parse(hydrated)).not.toThrow();
      expect(hydrated!.errorCategory).toBeNull();
      expect(hydrated!.errorSummary!.length).toBeLessThanOrEqual(500);
      expect(hydrated!.errorSummary!).not.toContain("sk-legacy-secret-999999");
      expect(emitted.length).toBeGreaterThan(0);
    } finally {
      tracker.close();
    }
  });

  it("2. WorkerActivityTracker normalizes newlines and caps unbounded 421-char tool_call titles to <= 200 chars", () => {
    const tracker = new WorkerActivityTracker();
    tracker.start("tkt-title-1", 1000);
    const longTitle = `Run script line1\nline2\r\n${"x".repeat(400)}`;
    expect(longTitle.length).toBeGreaterThanOrEqual(420);

    const res = tracker.onEvent(
      "tkt-title-1",
      {
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            title: longTitle,
            status: "in_progress",
          },
        },
      },
      1100,
    );

    expect(res.activity.currentToolTitle).not.toBeNull();
    expect(res.activity.currentToolTitle!).not.toMatch(/[\r\n]/);
    expect(res.activity.currentToolTitle!.length).toBeLessThanOrEqual(200);
  });

  it("3. AcpClient isolates throwing onUpdate and onClose listeners so healthy observers still run without crashing", async () => {
    const scriptPath = path.join(tmpRoot, "fake-acp-listeners.cjs");
    fs.writeFileSync(
      scriptPath,
      `
let buf = "";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: false, mcpCapabilities: { http: false, sse: false } },
          agentInfo: { name: "FakeListeners", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { sessionId: "sess-listen-1", configOptions: [] }
      });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "part-1 " } }
        }
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "part-2" } }
        }
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`,
      "utf8",
    );

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new AcpClient({
      command: process.execPath,
      args: [scriptPath],
      cwd: tmpRoot,
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });

    const receivedTexts: string[] = [];
    let healthyCloseCalled = false;

    client.onUpdate(() => {
      throw new Error("boom update listener Bearer sk-listener-secret-123456");
    });
    client.onUpdate((ev) => {
      const update = (ev.update ?? {}) as { content?: { text?: string } };
      if (typeof update.content?.text === "string") {
        receivedTexts.push(update.content.text);
      }
    });
    client.onClose(() => {
      throw new Error("boom close listener");
    });
    client.onClose(() => {
      healthyCloseCalled = true;
    });

    try {
      await client.initialize();
      const sess = await client.newSession({ cwd: tmpRoot, mcpServers: [] });
      const res = await client.prompt(sess.sessionId, "hello");
      expect(res.text).toBe("part-1 part-2");
      expect(receivedTexts).toEqual(["part-1 ", "part-2"]);
      await client.close();
      expect(healthyCloseCalled).toBe(true);
      expect(warnSpy).toHaveBeenCalled();
      const logged = warnSpy.mock.calls.flat().map(String).join(" ");
      expect(logged).not.toContain("sk-listener-secret-123456");
    } finally {
      await client.close().catch(() => undefined);
      warnSpy.mockRestore();
    }
  });

  it("4. AcpRuntimeDriver.startSession suppresses historical session/load replay updates while forwarding live prompt updates", async () => {
    const projectId = "proj-replay-1";
    insertProjectAndTicket(db, projectId, "tkt-replay-1");

    const scriptPath = path.join(tmpRoot, "fake-acp-load-replay.cjs");
    fs.writeFileSync(
      scriptPath,
      `
let buf = "";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, mcpCapabilities: { http: false, sse: false } },
          agentInfo: { name: "FakeReplay", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/load") {
      const sid = msg.params.sessionId;
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "HISTORICAL_THOUGHT" } }
        }
      });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "tool_call", title: "REPLAY_" + "a".repeat(414), status: "in_progress" }
        }
      });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { sessionId: sid, configOptions: [] }
      });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "LIVE_TURN_UPDATE" } }
        }
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`,
      "utf8",
    );

    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    const slots = new WorkerSlots(2);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager();
    const mergeQueue = new MergeQueueService(db, engine, worktrees);
    const gateway = new SchedulingMcpGateway({ engine, mergeQueue });
    await gateway.start();

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "antigravity",
      displayName: "Fake Replay ACP",
      command: process.execPath,
      args: [scriptPath],
      preferredMcpTransport: "stdio",
    });

    const driver = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "driver-data"),
      registry,
      mcpGateway: gateway,
    });

    const updates: Array<{ sessionId: string; type: string; text?: string }> = [];
    try {
      const handle = await driver.startSession({
        projectId,
        role: "worker",
        providerId: "antigravity",
        cwd: tmpRoot,
        ticketId: "tkt-replay-1",
        initialPrompt: "initial",
        resumeSessionId: "prev-sess-1",
        resumePrompt: "continue",
        sandboxPolicy: WORKER_SANDBOX_POLICY,
        onUpdate: (ev) => {
          updates.push({
            sessionId: ev.sessionId,
            type: ev.type,
            text: ev.text,
          });
        },
      });

      expect(handle.sessionId).toBe("prev-sess-1");
      expect(updates.filter((u) => u.text === "HISTORICAL_THOUGHT")).toHaveLength(0);
      expect(updates.filter((u) => u.type === "tool_call")).toHaveLength(0);
      const liveUpdates = updates.filter((u) => u.text === "LIVE_TURN_UPDATE");
      expect(liveUpdates).toHaveLength(1);
      expect(liveUpdates[0]!.sessionId).toBe("prev-sess-1");
    } finally {
      await driver.close();
      await gateway.stop();
      await queue.stop();
    }
  });
});
