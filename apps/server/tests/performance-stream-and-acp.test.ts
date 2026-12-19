import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AcpClient } from "../src/scheduling/acp-client.js";
import { WorkerStreamStore } from "../src/scheduling/worker-stream-store.js";

describe("WorkerStreamStore SQL limit/buffering and AcpClient streaming", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function setupStreamDb() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-stream-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
       VALUES (?, ?, ?, '', 'web', ?, ?)`,
    ).run("proj-1", "perf-proj", "PerfProj", now, now);
    db.prepare(
      `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
       VALUES (?, ?, 'T1', 'M1', 'running', ?, ?)`,
    ).run("tkt-1", "proj-1", now, now);
    return { db, dir };
  }

  it("pushes LIMIT into SQL in listEntries, preserves overlay/order, and evicts seqCounters on clearInMemory", () => {
    const { db } = setupStreamDb();
    try {
      const store = new WorkerStreamStore(db);
      for (let i = 1; i <= 300; i += 1) {
        store.recordSystemEvent({
          projectId: "proj-1",
          ticketId: "tkt-1",
          subject: "step",
          body: `entry-${i}`,
        });
      }

      // Add an un-flushed in-memory assistant chunk that must appear overlaid at the tail
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        type: "agent_message_chunk",
        text: "live-tail-chunk",
      });

      const prepareSpy = vi.spyOn(db, "prepare");
      const tail = store.listEntries("tkt-1", { limit: 20 });
      const sqlUsed = prepareSpy.mock.calls.map(([sql]) => String(sql)).join("\n");
      expect(sqlUsed).toMatch(/LIMIT\s+\?/i);
      expect(tail).toHaveLength(20);
      // Strictly ascending seq, ending with our overlaid live buffer (seq 301)
      for (let i = 1; i < tail.length; i += 1) {
        expect(tail[i]!.seq).toBeGreaterThan(tail[i - 1]!.seq);
      }
      expect(tail[tail.length - 1]!.body).toBe("live-tail-chunk");

      // Second read should reuse cached statement (0 new prepares)
      const beforeSecondRead = prepareSpy.mock.calls.length;
      const tail2 = store.listEntries("tkt-1", { limit: 20 });
      expect(tail2).toHaveLength(20);
      expect(prepareSpy.mock.calls.length).toBe(beforeSecondRead);

      // Flush and clearInMemory should evict seqCounters without losing monotonic seq continuity
      store.flushActiveTurn("proj-1", "tkt-1", "asg-1");
      store.clearInMemory("tkt-1");
      const seqCounters = (
        store as unknown as { seqCounters: Map<string, number> }
      ).seqCounters;
      expect(seqCounters.has("tkt-1")).toBe(false);

      const afterClear = store.recordSystemEvent({
        projectId: "proj-1",
        ticketId: "tkt-1",
        subject: "post-clear",
        body: "after",
      });
      expect(afterClear.seq).toBe(302);
    } finally {
      db.close();
    }
  });

  it("accumulates many small streaming chunks accurately up to MAX_ASSISTANT_BODY_CHARS", () => {
    const { db } = setupStreamDb();
    try {
      const store = new WorkerStreamStore(db);
      const chunk = "0123456789".repeat(10); // 100 chars
      for (let i = 0; i < 300; i += 1) {
        store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
          type: "agent_message_chunk",
          text: chunk,
        });
      }
      store.flushActiveTurn("proj-1", "tkt-1", "asg-1");
      const entries = store.listEntries("tkt-1", { limit: 10 });
      expect(entries).toHaveLength(1);
      expect(entries[0]!.body.length).toBe(24_000);
      expect(entries[0]!.body.startsWith("0123456789")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("decodes split multibyte UTF-8 chunks cleanly and avoids per-notification setTimeout churn in AcpClient", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-acp-"));
    dirs.push(dir);
    const scriptPath = path.join(dir, "fake-acp.cjs");
    fs.writeFileSync(
      scriptPath,
      `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "test/burst") {
    // 1. Emit a JSON-RPC notification whose UTF-8 Chinese bytes are split mid-character across writes
    const payload = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "你好世界🚀" } } },
      }) + "\\n",
      "utf8",
    );
    const splitAt = payload.indexOf(Buffer.from("你", "utf8")) + 1;
    process.stdout.write(payload.subarray(0, splitAt));
    setTimeout(() => {
      process.stdout.write(payload.subarray(splitAt));
      // 2. Emit 40 rapid session/update notifications
      for (let i = 0; i < 40; i++) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "x" } } },
          }) + "\\n",
        );
      }
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { ok: true } }) + "\\n");
    }, 15);
  } else if (req.method === "test/silent") {
    // Intentionally never respond so idle timeout fires
  }
});
`,
      "utf8",
    );

    const client = new AcpClient({
      command: process.execPath,
      args: [scriptPath],
      cwd: dir,
    });
    const receivedTexts: string[] = [];
    client.onUpdate((params) => {
      const update = params.update as { content?: { text?: string } } | undefined;
      if (update?.content?.text) receivedTexts.push(update.content.text);
    });

    try {
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
      const beforeTimers = setTimeoutSpy.mock.calls.length;
      const res = await client.request<{ ok: boolean }>(
        "test/burst",
        {},
        { timeoutMs: 5000, idleTimeoutMs: 1000 },
      );
      const timersCreated = setTimeoutSpy.mock.calls.length - beforeTimers;
      setTimeoutSpy.mockRestore();

      expect(res.ok).toBe(true);
      expect(receivedTexts[0]).toBe("你好世界🚀");
      expect(receivedTexts[0]).not.toContain("\uFFFD");
      expect(receivedTexts).toHaveLength(41);
      // Should NOT allocate a new setTimeout per notification (was 42+, should be <= 4)
      expect(timersCreated).toBeLessThanOrEqual(4);

      await expect(
        client.request("test/silent", {}, { timeoutMs: 5000, idleTimeoutMs: 120 }),
      ).rejects.toThrow(/idle for 120ms/i);
    } finally {
      await client.close();
    }
  });
});
