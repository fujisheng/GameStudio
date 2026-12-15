import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue, EffectLaterError } from "../src/scheduling/effects-queue.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Scheduling Engine, Durable Effects & WorkerSlots (TDD)", () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  let projectId: string;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sched-v3-"));
    db = openDatabase(tmpDir);
    runMigrations(db);

    projectId = "proj-v3-test";
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "test-project", "Test Project", "web", 10, now, now);
  });

  afterEach(() => {
    try {
      if (db?.open) db.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("EffectsQueue", () => {
    it("executes enqueued effect only after transaction commits and ignores rolled-back transactions", async () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const handled: Array<{ kind: string; key: string; payload: unknown }> = [];
      queue.registerHandler("launch_assignment", async (item) => {
        handled.push({ kind: item.kind, key: item.effectKey, payload: item.payload });
      });

      // Rolled back transaction must NOT execute or persist
      expect(() => {
        db.transaction(() => {
          queue.enqueue("launch_assignment", "t-rollback", { id: 1 });
          throw new Error("abort tx");
        })();
      }).toThrow("abort tx");

      await new Promise((r) => setTimeout(r, 30));
      expect(handled).toHaveLength(0);
      expect(queue.pendingCount()).toBe(0);

      // Committed transaction wakes via setImmediate (fast, no 60s wait)
      const t0 = performance.now();
      db.transaction(() => {
        queue.enqueue("launch_assignment", "t-commit", { id: 2 });
      })();

      await vi.waitFor(() => {
        expect(handled).toHaveLength(1);
      }, { timeout: 1000 });
      expect(performance.now() - t0).toBeLessThan(500);
      expect(handled[0]).toEqual({
        kind: "launch_assignment",
        key: "t-commit",
        payload: { id: 2 },
      });
      await queue.stop();
    });

    it("coalesces duplicate (kind, key) while preserving seq order and preventing stale completion deletion", async () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });

      let resolveFirst!: () => void;
      const firstStarted = new Promise<void>((res) => {
        resolveFirst = res;
      });
      let allowFirstFinish!: () => void;
      const firstGate = new Promise<void>((res) => {
        allowFirstFinish = res;
      });
      const seenVersions: number[] = [];

      queue.registerHandler("deliver_input", async (item) => {
        const v = (item.payload as { v: number }).v;
        seenVersions.push(v);
        if (v === 1) {
          resolveFirst();
          await firstGate;
        }
      });

      queue.enqueue("deliver_input", "ticket-1", { v: 1 });
      await firstStarted;

      // Enqueue newer payload for the same key BEFORE v=1 finishes
      queue.enqueue("deliver_input", "ticket-1", { v: 2 });
      const rowBeforeFinish = db
        .prepare("SELECT generation, seq FROM scheduling_effects WHERE kind = ? AND effect_key = ?")
        .get("deliver_input", "ticket-1") as { generation: number; seq: number };
      expect(rowBeforeFinish.generation).toBe(2);

      allowFirstFinish();

      await vi.waitFor(() => {
        expect(seenVersions).toEqual([1, 2]);
      }, { timeout: 1000 });
      await queue.stop();
    });

    it("defers EffectLaterError without incrementing attempts, applies backoff on normal error, and reloads on restart", async () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000, baseBackoffMs: 20 });
      let callCount = 0;

      queue.registerHandler("launch_assignment", async () => {
        callCount += 1;
        if (callCount === 1) {
          throw new EffectLaterError(20, "slots full");
        }
        if (callCount === 2) {
          const rowAfterLater = db
            .prepare("SELECT attempts FROM scheduling_effects WHERE kind = ? AND effect_key = ?")
            .get("launch_assignment", "t-retry") as { attempts: number };
          expect(rowAfterLater.attempts).toBe(0);
          throw new Error("transient crash");
        }
      });

      queue.enqueue("launch_assignment", "t-retry", { ticketId: "t-retry" });
      await vi.waitFor(() => {
        expect(callCount).toBe(3);
      }, { timeout: 2000 });

      const finalRow = db
        .prepare("SELECT * FROM scheduling_effects WHERE kind = ? AND effect_key = ?")
        .get("launch_assignment", "t-retry");
      expect(finalRow).toBeUndefined();
      await queue.stop();

      // Restart reload test without registering handler first -> persisted -> new EffectsQueue processes it
      const queueBeforeRestart = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      queueBeforeRestart.enqueue("merge_ticket", "t-persist", { ok: true });
      await queueBeforeRestart.stop();

      const reloaded = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      let reloadedPayload: unknown = null;
      reloaded.registerHandler("merge_ticket", async (item) => {
        reloadedPayload = item.payload;
      });
      await reloaded.start();
      await vi.waitFor(() => {
        expect(reloadedPayload).toEqual({ ok: true });
      }, { timeout: 1000 });
      await reloaded.stop();
    });
  });

  describe("WorkerSlots", () => {
    it("enforces maxSlots, grants +1 priorityHuman slot, and invokes onSlotFreed on release", () => {
      const freed: number[] = [];
      const slots = new WorkerSlots(2, () => freed.push(Date.now()));

      expect(slots.tryAcquire("t1")).toBe(true);
      expect(slots.tryAcquire("t2")).toBe(true);
      expect(slots.tryAcquire("t3")).toBe(false);

      // Human priority gets +1 extra slot (total up to maxSlots + 1 = 3)
      expect(slots.tryAcquire("t3", { priorityHuman: true })).toBe(true);
      expect(slots.tryAcquire("t4", { priorityHuman: true })).toBe(false);
      expect(slots.activeCount()).toBe(3);

      slots.release("t1");
      expect(freed.length).toBe(1);
      // Even with 2 remaining (equal to maxSlots=2), normal non-human can still see active=2
      slots.release("t2");
      expect(slots.tryAcquire("t4")).toBe(true);
    });
  });

  describe("SchedulingEngine", () => {
    it("handles deterministic fast-path commands (/stop, /status, /retry, direct waiting_human reply) in <5ms without coordinator turn", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      const batch = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "msg-1",
          title: "Implement HUD",
          mandate: "Build player health bar HUD",
          roleLabel: "前端",
          workspaceMode: "isolated_worktree",
        },
      ]);
      expect(batch[0]?.accepted).toBe(true);
      const ticketId = batch[0]!.ticketId!;

      engine.markAssignmentRunning(ticketId, engine.getTicket(ticketId)!.activeAssignmentId!, "sess-1");

      // Mark waiting_human
      engine.workerReport(ticketId, {
        state: "blocked",
        summary: "Need choice on style",
        humanAction: "Pixel or Vector?",
      });
      expect(engine.getTicket(ticketId)?.status).toBe("waiting_human");

      // Direct human reply fast-path (when there's a waiting_human ticket)
      const tStart = performance.now();
      const replyRes = engine.tryDeterministicFastRoute(projectId, "Use pixel style", "msg-reply-1");
      expect(replyRes.handled).toBe(true);
      expect(replyRes.action).toBe("human_reply");
      expect(performance.now() - tStart).toBeLessThan(20);
      expect(engine.getTicket(ticketId)?.status).toBe("running");

      // /status fast-path
      const statusRes = engine.tryDeterministicFastRoute(projectId, "/status", "msg-status");
      expect(statusRes.handled).toBe(true);
      expect(statusRes.action).toBe("status");
      expect(statusRes.summary).toContain(ticketId);

      // /stop <id> fast-path
      const stopRes = engine.tryDeterministicFastRoute(projectId, `/stop ${ticketId}`, "msg-stop");
      expect(stopRes.handled).toBe(true);
      expect(stopRes.action).toBe("stop");
      expect(engine.getTicket(ticketId)?.status).toBe("stopped");
      expect(engine.getTicket(ticketId)?.retainedReason).toContain("stopped");

      // /retry <id> fast-path
      const retryRes = engine.tryDeterministicFastRoute(projectId, `/retry ${ticketId}`, "msg-retry");
      expect(retryRes.handled).toBe(true);
      expect(retryRes.action).toBe("retry");
      expect(engine.getTicket(ticketId)?.status).toBe("queued");

      // Stop all
      const stopAll = engine.tryDeterministicFastRoute(projectId, "/stop all", "msg-stop-all");
      expect(stopAll.handled).toBe(true);
      expect(engine.getTicket(ticketId)?.status).toBe("stopped");

      // Verify zero route_turn effects were queued by fast-path
      const routeTurns = db
        .prepare("SELECT * FROM scheduling_effects WHERE kind = 'route_turn'")
        .all();
      expect(routeTurns).toHaveLength(0);
    });

    it("supports partial routeBatch validity, attach, addNote, and workOnly workerReport constraints", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      const results = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "trg-a",
          title: "Task A",
          mandate: "Do Task A",
          roleLabel: "程序",
          workspaceMode: "isolated_worktree",
        },
        {
          kind: "attach",
          triggerId: "trg-bad",
          ticketId: "non-existent",
          note: "attach to ghost",
        },
        {
          kind: "ignore",
          triggerId: "trg-ign",
          reason: "greeting only",
        },
      ]);

      expect(results[0]?.accepted).toBe(true);
      expect(results[1]?.accepted).toBe(false);
      expect(results[1]?.refusedReason).toMatch(/not found/i);
      expect(results[2]?.accepted).toBe(true);

      const ticketId = results[0]!.ticketId!;
      const ticket = engine.getTicket(ticketId)!;
      expect(ticket.status).toBe("queued");
      expect(slots.tryAcquire(ticketId)).toBe(true);
      engine.markAssignmentRunning(ticketId, ticket.activeAssignmentId!, "sess-a");

      // Attach follow-up
      const attachRes = engine.routeBatch(projectId, [
        {
          kind: "attach",
          triggerId: "trg-a-followup",
          ticketId,
          note: "Also add unit test",
        },
      ]);
      expect(attachRes[0]?.accepted).toBe(true);

      // Add read-only cross-ticket note (from_human = 0)
      const noteInput = engine.addNote(ticketId, "API response field renamed to score");
      expect(noteInput.fromHuman).toBe(false);
      expect(noteInput.kind).toBe("note");

      // Ready transitions isolated_worktree ticket to ready_to_merge
      const readyRes = engine.workerReport(ticketId, {
        state: "ready",
        summary: "Implemented and tested",
      });
      expect(readyRes.status).toBe("ready_to_merge");
      expect(slots.activeCount()).toBe(0);

      // Refuses attach to ready_to_merge / merging / merged ticket
      const refuseAttach = engine.routeBatch(projectId, [
        {
          kind: "attach",
          triggerId: "trg-late",
          ticketId,
          note: "too late",
        },
      ]);
      expect(refuseAttach[0]?.accepted).toBe(false);

      // Ended ticket refuses workerReport (workOnly invariant)
      engine.markTicketMerged(ticketId, "abc1234");
      expect(() =>
        engine.workerReport(ticketId, { state: "progress", summary: "ghost write" }),
      ).toThrow(/ended/i);
    });

    it("enforces worker_handback idempotency and anti-ping-pong against re-attaching same trigger", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      const [created] = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "trg-1",
          title: "UI Polish",
          mandate: "Fix HUD margins",
        },
      ]);
      const ticketId = created!.ticketId!;
      engine.markAssignmentRunning(ticketId, engine.getTicket(ticketId)!.activeAssignmentId!, "s1");

      engine.routeBatch(projectId, [
        {
          kind: "attach",
          triggerId: "trg-out-of-scope",
          ticketId,
          note: "Rewrite audio engine",
        },
      ]);

      // First handback succeeds and enqueues route_turn
      const hb1 = engine.workerHandback(ticketId, "trg-out-of-scope", "Audio engine is outside UI HUD mandate");
      expect(hb1.queued).toBe(true);

      const routeTurn = db
        .prepare("SELECT payload_json FROM scheduling_effects WHERE kind = 'route_turn'")
        .get() as { payload_json: string } | undefined;
      expect(routeTurn).toBeDefined();
      expect(routeTurn!.payload_json).toContain("trg-out-of-scope");

      // Second handback of same trigger on same ticket is idempotent (queued: false)
      const hb2 = engine.workerHandback(ticketId, "trg-out-of-scope", "duplicate");
      expect(hb2.queued).toBe(false);

      // Attempting to re-attach the SAME trigger back to the SAME ticket MUST be refused!
      const [pingPong] = engine.routeBatch(projectId, [
        {
          kind: "attach",
          triggerId: "trg-out-of-scope",
          ticketId,
          note: "try again",
        },
      ]);
      expect(pingPong?.accepted).toBe(false);
      expect(pingPong?.refusedReason).toMatch(/handed back|handback/i);
    });

    it("recovers running assignments after host restart via reconcileInterrupted", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      const [res] = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "trg-rec",
          title: "Long job",
          mandate: "Build combat",
        },
      ]);
      const ticketId = res!.ticketId!;
      const firstAssignmentId = engine.getTicket(ticketId)!.activeAssignmentId!;
      engine.markAssignmentRunning(ticketId, firstAssignmentId, "sess-old");

      const rec = engine.reconcileInterrupted();
      expect(rec.recoveredTickets).toBe(1);

      const updatedTicket = engine.getTicket(ticketId)!;
      expect(updatedTicket.status).toBe("queued");
      expect(updatedTicket.activeAssignmentId).not.toBe(firstAssignmentId);

      const oldRow = db
        .prepare("SELECT status FROM scheduling_assignments WHERE id = ?")
        .get(firstAssignmentId) as { status: string };
      expect(oldRow.status).toBe("interrupted");

      const newRow = db
        .prepare("SELECT attempt_no, status FROM scheduling_assignments WHERE id = ?")
        .get(updatedTicket.activeAssignmentId!) as { attempt_no: number; status: string };
      expect(newRow.attempt_no).toBe(2);
      expect(newRow.status).toBe("pending");
    });

    it("enqueues stop_session effect when workerReport finishes, fails, or drops a running worker", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      for (const outcome of ["ready", "failed", "dropped"] as const) {
        const [created] = engine.routeBatch(projectId, [
          {
            kind: "accept",
            triggerId: `trg-${outcome}`,
            title: `Task ${outcome}`,
            mandate: "Verify session cleanup",
          },
        ]);
        const tid = created!.ticketId!;
        const t = engine.getTicket(tid)!;
        expect(slots.tryAcquire(tid)).toBe(true);
        const sessId = `sess-${outcome}`;
        engine.markAssignmentRunning(tid, t.activeAssignmentId!, sessId);

        engine.workerReport(tid, {
          state: outcome,
          summary: `Report ${outcome}`,
        });

        const stopEffect = db
          .prepare(
            "SELECT payload_json FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?",
          )
          .get(tid) as { payload_json: string } | undefined;
        expect(stopEffect).toBeDefined();
        expect(JSON.parse(stopEffect!.payload_json).sessionId).toBe(sessId);
        expect(slots.activeCount()).toBe(0);
      }
    });

    it("supports non-blocking EffectsQueue dispatch, dynamic concurrency, rescheduleDueNow, and awaited shutdown", async () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      let concurrencyLimit = 1;
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((res) => {
        releaseFirst = res;
      });
      const events: string[] = [];

      queue.registerHandler(
        "launch_assignment",
        async (item) => {
          events.push(`launch-start:${item.effectKey}`);
          if (item.effectKey === "k1") {
            await firstGate;
          }
          events.push(`launch-done:${item.effectKey}`);
        },
        { concurrency: () => concurrencyLimit },
      );

      queue.registerHandler(
        "route_turn",
        async (item) => {
          events.push(`route:${item.effectKey}`);
        },
        { concurrency: 1 },
      );

      await queue.start();
      queue.enqueue("launch_assignment", "k1", { id: "k1" });
      await vi.waitFor(() => expect(events).toContain("launch-start:k1"));

      // While k1 is still blocked in flight, route_turn must NOT be blocked by drain()
      queue.enqueue("route_turn", "r1", { id: "r1" });
      await vi.waitFor(() => expect(events).toContain("route:r1"));

      // With dynamic concurrency=1, k2 waits; raising concurrencyLimit=2 lets k2 run concurrently
      queue.enqueue("launch_assignment", "k2", { id: "k2" });
      await new Promise((r) => setTimeout(r, 25));
      expect(events).not.toContain("launch-start:k2");

      concurrencyLimit = 2;
      queue.kick();
      await vi.waitFor(() => expect(events).toContain("launch-done:k2"));

      // Deferred item wakes immediately via rescheduleDueNow & rescheduleMatchingDueNow
      queue.enqueue("route_turn", "r-deferred-1", { ticketId: "up-1" }, { delayMs: 60_000 });
      queue.enqueue("route_turn", "r-deferred-2", { ticketId: "up-2" }, { delayMs: 60_000 });
      expect(queue.rescheduleDueNow("route_turn", "r-deferred-1")).toBe(true);
      await vi.waitFor(() => expect(events).toContain("route:r-deferred-1"));
      expect(events).not.toContain("route:r-deferred-2");

      const woke = queue.rescheduleMatchingDueNow(
        "route_turn",
        (p) => p.ticketId === "up-2",
      );
      expect(woke).toBe(1);
      await vi.waitFor(() => expect(events).toContain("route:r-deferred-2"));

      // stop() waits cleanly for k1 in-flight promise to settle
      let stopResolved = false;
      const stopPromise = queue.stop().then(() => {
        stopResolved = true;
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(stopResolved).toBe(false);
      releaseFirst();
      await stopPromise;
      expect(stopResolved).toBe(true);
    });

    it("enforces idempotent retryTicket (queued wake / running stop), getLastDriverSessionId, and markTicketWaitingRecovery", () => {
      const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
      const slots = new WorkerSlots(3);
      const engine = new SchedulingEngine(db, queue, slots);

      const [created] = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: "trg-retry-safe",
          title: "Resilient Task",
          mandate: "Handle retry cleanly",
        },
      ]);
      const tid = created!.ticketId!;

      // Mark waiting recovery while queued + deferred -> keeps queued & releases slot
      expect(slots.tryAcquire(tid)).toBe(true);
      queue.enqueue("launch_assignment", tid, { projectId, ticketId: tid }, { delayMs: 60_000 });
      const waiting = engine.markTicketWaitingRecovery(tid, "waiting_network:offline");
      expect(waiting.status).toBe("queued");
      expect(waiting.retainedReason).toBe("waiting_network:offline");
      expect(slots.activeCount()).toBe(0);

      // Idempotent retryTicket on already-queued ticket does NOT spawn duplicate assignment & resets due_at
      const r1 = engine.retryTicket(tid);
      const r2 = engine.retryTicket(tid);
      expect(r1.activeAssignmentId).toBe(waiting.activeAssignmentId);
      expect(r2.activeAssignmentId).toBe(waiting.activeAssignmentId);
      expect(r2.retainedReason).toBeNull();
      expect(engine.listAssignments(tid).length).toBe(1);
      const effAfterRetry = db
        .prepare("SELECT due_at FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
        .get(tid) as { due_at: number };
      expect(effAfterRetry.due_at).toBeLessThanOrEqual(Date.now() + 50);

      // Simulate running session 1, then retryTicket on running stops old session cleanly
      const asg1Id = r2.activeAssignmentId!;
      expect(slots.tryAcquire(tid)).toBe(true);
      engine.markAssignmentRunning(tid, asg1Id, "sess-prev-valid");
      expect(engine.getLastDriverSessionId(tid)).toBe("sess-prev-valid");

      const rRunningRetry = engine.retryTicket(tid);
      expect(rRunningRetry.status).toBe("queued");
      expect(rRunningRetry.activeAssignmentId).not.toBe(asg1Id);
      expect(engine.listAssignments(tid).length).toBe(2);
      expect(slots.activeCount()).toBe(0);

      const asg1Row = db
        .prepare("SELECT status FROM scheduling_assignments WHERE id = ?")
        .get(asg1Id) as { status: string };
      expect(asg1Row.status).toBe("stopped");
      const stopEff = db
        .prepare("SELECT payload_json FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?")
        .get(tid) as { payload_json: string } | undefined;
      expect(stopEff).toBeDefined();
      expect(JSON.parse(stopEff!.payload_json).sessionId).toBe("sess-prev-valid");
      // Still remembers last non-null sessionId across assignment 2 (which has null driverSessionId)
      expect(engine.getLastDriverSessionId(tid)).toBe("sess-prev-valid");
    });
  });
});
