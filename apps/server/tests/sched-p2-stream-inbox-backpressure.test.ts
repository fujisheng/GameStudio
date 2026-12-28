import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  INBOX_UNREAD_REASONS,
  TOKEN_ECONOMY_PRESETS,
  type OrgDeliveryReason,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  DEFAULT_MAX_COMMITTED_SEQS_IN_EPOCH,
  DEFAULT_MAX_PENDING_BY_SEQ,
  DEFAULT_MAX_OPEN_SEGMENT_BYTES,
  TranscriptCoalescer,
} from "../src/realtime/transcript-buffer.js";
import {
  DEFAULT_MAX_PENDING_RUN_MESSAGES,
  DEFAULT_WS_MAX_BUFFERED_BYTES,
  WsHub,
  type WsHubOptions,
} from "../src/realtime/ws-hub.js";
import { WorkerStreamStore } from "../src/scheduling/worker-stream-store.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeTmpDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  return fs.mkdtempSync(path.join(TEMP_BASE, prefix));
}

async function waitForWsEvent(
  events: Array<Record<string, unknown>>,
  predicate: (ev: Record<string, unknown>) => boolean,
  timeoutMs = 3000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = events.find(predicate);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `Timed out waiting for WS event; received: ${JSON.stringify(events)}`,
  );
}

describe("Scheduling Phase 2 (3/3): inbox unread parity, stream batching, WS backpressure & hibernation sweep", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function createServerConfig(dataDir: string) {
    return loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "sched-p2-3-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });
  }

  function setupProjectDb() {
    const dir = makeTmpDir("gs-p2-3-db-");
    const db = openDatabase(dir);
    runMigrations(db);
    cleanups.push(() => {
      if (db.open) db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
       VALUES (?, ?, ?, '', 'web', ?, ?)`,
    ).run("proj-1", "p2-3-proj", "P2-3 Project", now, now);
    db.prepare(
      `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
       VALUES (?, ?, 'T1', 'M1', 'running', ?, ?)`,
    ).run("tkt-1", "proj-1", now, now);
    db.prepare(
      `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
       VALUES (?, ?, 'T2', 'M2', 'running', ?, ?)`,
    ).run("tkt-2", "proj-1", now, now);
    return { db, dir, now };
  }

  // ==================== 1. OrgMessageBus Inbox Unread Parity ====================
  describe("1. OrgMessageBus unread parity using INBOX_UNREAD_REASONS", () => {
    it("matches WS countUnreadMentionsForUser (with/without memberId) and HTTP GET /api/org/inbox across all 7 reasons and excludes thread_participant", async () => {
      const dir = makeTmpDir("gs-p2-3-inbox-");
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

      const server = await buildServer(createServerConfig(dir), {
        runtimeDriver: new FakeAcpDriver(),
        deferBackgroundStart: true,
      });
      await server.app.listen({ host: "127.0.0.1", port: 0 });
      const addr = server.app.server.address() as { port: number };
      const wsBase = `ws://127.0.0.1:${addr.port}`;
      cleanups.push(() => server.close());

      const loginAdmin = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "admin-password-123" },
      });
      const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;

      const createUserRes = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username: "collab_p23",
          displayName: "小李",
          password: "user-password-123",
          role: "member",
          allProjects: true,
          permissions: ["view", "discuss", "task_manage"],
          mustChangePassword: false,
        },
      });
      expect(createUserRes.statusCode).toBe(201);

      const loginB = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "collab_p23", password: "user-password-123" },
      });
      const userB = {
        userId: loginB.json().user.id as string,
        memberId: loginB.json().memberId as string,
        cookie: String(loginB.headers["set-cookie"] ?? "").split(";")[0]!,
      };
      const userBAuth = server.ctx.authService.getUserById(userB.userId)!;

      const projRes = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: {
          slug: "inbox-parity-proj",
          name: "InboxParity",
          engineType: "web",
          orgTemplateSlug: "starter-solo",
        },
      });
      expect(projRes.statusCode).toBe(201);
      const projectId = projRes.json().project.id as string;

      server.ctx.memberTemplateService.ensureUserAsProjectMember(
        projectId,
        userB.userId,
        { orgRole: "member", title: "程序" },
      );

      const chRes = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/threads`,
        headers: { cookie: adminCookie },
        payload: { kind: "channel", title: "未读对齐频道", participants: [userB.memberId] },
      });
      expect(chRes.statusCode).toBe(201);
      const threadId = chRes.json().thread.id as string;

      // Seed 8 unread deliveries: 7 canonical INBOX_UNREAD_REASONS + 1 thread_participant
      const reasons: OrgDeliveryReason[] = [
        ...INBOX_UNREAD_REASONS,
        "thread_participant",
      ];
      const msgIdsByReason = new Map<OrgDeliveryReason, string>();
      const baseTs = Date.now();
      const insertMsg = server.db.prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           subject, body_md, payload_json, hop_count, version, created_at
         ) VALUES (?, ?, ?, 'chat', NULL, NULL, ?, ?, '{}', 0, 1, ?)`,
      );
      const insertDel = server.db.prepare(
        `INSERT INTO org_deliveries (
           id, project_id, thread_id, message_id, recipient_member_id, recipient_user_id,
           reason, wake_requested, status, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'unread', 1, ?, ?)`,
      );

      reasons.forEach((reason, idx) => {
        const msgId = `omsg-parity-${reason}`;
        msgIdsByReason.set(reason, msgId);
        insertMsg.run(msgId, projectId, threadId, `subj-${reason}`, `body-${reason}`, baseTs + idx);
        insertDel.run(
          `odel-parity-${reason}`,
          projectId,
          threadId,
          msgId,
          userB.memberId,
          userB.userId,
          reason,
          baseTs + idx,
          baseTs + idx,
        );
      });

      // WS helper counts with and without memberId MUST both be 7
      expect(
        server.ctx.orgMessageBus.countUnreadMentionsForUser(userB.userId, userB.memberId),
      ).toBe(7);
      expect(
        server.ctx.orgMessageBus.countUnreadMentionsForUser(userB.userId, null),
      ).toBe(7);

      // listUserInboxDeliveries with and without memberId MUST both be 7 (6 deliveries + 1 digest, 0 thread_participant)
      const listWithMember = server.ctx.orgMessageBus.listUserInboxDeliveries(
        userBAuth,
        userB.memberId,
        null,
      );
      expect(listWithMember.unreadMentions).toBe(7);
      expect(listWithMember.unreadMessages).toBe(7);
      expect(listWithMember.deliveries).toHaveLength(6);
      expect(listWithMember.directorDigests).toHaveLength(1);
      expect(
        listWithMember.deliveries.some((d) => d.delivery.reason === "thread_participant"),
      ).toBe(false);

      const listWithoutMember = server.ctx.orgMessageBus.listUserInboxDeliveries(
        userBAuth,
        null,
        null,
      );
      expect(listWithoutMember.unreadMentions).toBe(7);
      expect(listWithoutMember.unreadMessages).toBe(7);
      expect(listWithoutMember.deliveries).toHaveLength(6);
      expect(listWithoutMember.directorDigests).toHaveLength(1);
      expect(
        listWithoutMember.deliveries.some((d) => d.delivery.reason === "thread_participant"),
      ).toBe(false);

      // HTTP GET /api/org/inbox agrees 100%
      const inboxBefore = await server.app.inject({
        method: "GET",
        url: "/api/org/inbox",
        headers: { cookie: userB.cookie },
      });
      expect(inboxBefore.statusCode).toBe(200);
      expect(inboxBefore.json().unreadMentions).toBe(7);
      expect(inboxBefore.json().unreadMessages).toBe(7);
      expect(inboxBefore.json().deliveries).toHaveLength(6);
      expect(inboxBefore.json().directorDigests).toHaveLength(1);

      // Connect WS and mark direct delivery as read -> WS event matches HTTP unread counts (6)
      const ws = new WebSocket(`${wsBase}/ws/client`, { headers: { cookie: userB.cookie } });
      const wsEvents: Array<Record<string, unknown>> = [];
      ws.on("message", (raw) => {
        try {
          wsEvents.push(JSON.parse(raw.toString()) as Record<string, unknown>);
        } catch {
          // ignore
        }
      });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      cleanups.push(() => {
        ws.close();
      });

      const directMsgId = msgIdsByReason.get("direct")!;
      const readRes = await server.app.inject({
        method: "POST",
        url: `/api/org/deliveries/${directMsgId}/read`,
        headers: { cookie: userB.cookie },
        payload: { expectedVersion: 1 },
      });
      expect(readRes.statusCode).toBe(200);

      const inboxEv = await waitForWsEvent(
        wsEvents,
        (ev) => ev.type === "org.inbox.updated" && ev.userId === userB.userId,
      );
      expect(inboxEv.unreadMentions).toBe(6);

      const inboxAfter = await server.app.inject({
        method: "GET",
        url: "/api/org/inbox",
        headers: { cookie: userB.cookie },
      });
      expect(inboxAfter.statusCode).toBe(200);
      expect(inboxAfter.json().unreadMentions).toBe(6);
      expect(inboxAfter.json().unreadMessages).toBe(6);

      const inboxIncludeRead = await server.app.inject({
        method: "GET",
        url: "/api/org/inbox?includeRead=true",
        headers: { cookie: userB.cookie },
      });
      expect(inboxIncludeRead.statusCode).toBe(200);
      expect(inboxIncludeRead.json().unreadMentions).toBe(6);
      expect(inboxIncludeRead.json().unreadMessages).toBe(6);
      expect(
        (
          inboxIncludeRead.json().deliveries as Array<{
            delivery: { reason: string };
          }>
        ).some((d) => d.delivery.reason === "thread_participant"),
      ).toBe(false);
    });
  });

  // ==================== 2. WorkerStreamStore Decoupled Emit & 500ms Batch Persist ====================
  describe("2. WorkerStreamStore 80ms push + 500ms batch single-transaction persist", () => {
    it("emits immediately on 80ms cadence while deferring SQLite writes into one 500ms transaction and keeping listEntries consistent", () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_000_000);
      const { db } = setupProjectDb();

      const emittedByTicket = new Map<string, string[]>();
      const store = new WorkerStreamStore(db, {
        onEntryUpdated: (_pid, entry) => {
          const list = emittedByTicket.get(entry.ticketId) ?? [];
          list.push(entry.body);
          emittedByTicket.set(entry.ticketId, list);
        },
      });
      cleanups.push(() => store.close());

      const countRows = () =>
        (
          db
            .prepare("SELECT COUNT(*) AS cnt FROM worker_stream_entries")
            .get() as { cnt: number }
        ).cnt;

      // Feed 5 chunks to tkt-1 spaced 85ms apart, and 3 chunks to tkt-2 spaced 85ms apart
      // (keep fake clock advancing in lockstep with setSystemTime so the 500ms timer fires accurately)
      let elapsed = 0;
      const advanceTo = (target: number) => {
        if (target > elapsed) {
          vi.advanceTimersByTime(target - elapsed);
          elapsed = target;
        }
      };
      for (let i = 0; i < 5; i += 1) {
        advanceTo(i * 85);
        store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
          sessionId: "ses-1",
          type: "agent_message_chunk",
          text: `A${i}-`,
        });
        if (i < 3) {
          advanceTo(i * 85 + 10);
          store.onAcpEvent("proj-1", "tkt-2", "asg-2", {
            sessionId: "ses-2",
            type: "agent_message_chunk",
            text: `B${i}-`,
          });
        }
      }

      // Immediate WS pushes at 80ms cadence
      expect(emittedByTicket.get("tkt-1")).toHaveLength(5);
      expect(emittedByTicket.get("tkt-2")).toHaveLength(3);

      // Before 500ms window closes (at t=400ms): ZERO rows persisted to SQLite
      advanceTo(400);
      expect(countRows()).toBe(0);

      // In-memory read consistency via listEntries without writing to DB
      const liveEntries = store.listEntries("tkt-1");
      expect(liveEntries).toHaveLength(1);
      expect(liveEntries[0]!.body).toBe("A0-A1-A2-A3-A4-");
      expect(liveEntries[0]!.streaming).toBe(true);
      expect(countRows()).toBe(0);

      // Advance to t=500ms -> SINGLE transaction flushes both tickets
      const txSpy = vi.spyOn(db, "transaction");
      advanceTo(500);
      expect(txSpy).toHaveBeenCalledTimes(1);

      const rows = db
        .prepare("SELECT ticket_id, body FROM worker_stream_entries ORDER BY ticket_id ASC")
        .all() as Array<{ ticket_id: string; body: string }>;
      expect(rows).toEqual([
        { ticket_id: "tkt-1", body: "A0-A1-A2-A3-A4-" },
        { ticket_id: "tkt-2", body: "B0-B1-B2-" },
      ]);
      expect(store.getPendingPersistCount()).toBe(0);
    });

    it("flushes synchronously on phase switch, tool_call updates, readSessionWindow, searchSessionEntries, flushAll, and close", () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_010_000);
      const { db } = setupProjectDb();

      const store = new WorkerStreamStore(db);
      cleanups.push(() => store.close());

      // 1. Thinking -> Assistant phase switch flushes thinking immediately
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "agent_thought_chunk",
        text: "think-a",
      });
      expect(
        db.prepare("SELECT COUNT(*) AS cnt FROM worker_stream_entries").get(),
      ).toEqual({ cnt: 0 });

      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "agent_message_chunk",
        text: "ans-a",
      });
      const thinkRows = db
        .prepare("SELECT kind, body FROM worker_stream_entries WHERE ticket_id = 'tkt-1'")
        .all() as Array<{ kind: string; body: string }>;
      expect(thinkRows).toEqual([{ kind: "thinking", body: "think-a" }]);

      // 2. tool_call flushes assistant_message AND writes tool_call immediately
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "tool_call",
        raw: { toolCallId: "tc-1", title: "read_file", status: "running" },
      });
      const afterToolCall = db
        .prepare(
          "SELECT kind, body, tool_status FROM worker_stream_entries WHERE ticket_id = 'tkt-1' ORDER BY seq ASC",
        )
        .all() as Array<{ kind: string; body: string; tool_status: string | null }>;
      expect(afterToolCall).toHaveLength(3);
      expect(afterToolCall[1]).toMatchObject({ kind: "assistant_message", body: "ans-a" });
      expect(afterToolCall[2]).toMatchObject({ kind: "tool_call", tool_status: "running" });

      // 3. tool_call_update persists completed immediately
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "tool_call_update",
        raw: { toolCallId: "tc-1", title: "read_file", status: "completed" },
      });
      const toolRow = db
        .prepare(
          "SELECT tool_status FROM worker_stream_entries WHERE ticket_id = 'tkt-1' AND tool_call_id = 'tc-1'",
        )
        .get() as { tool_status: string };
      expect(toolRow.tool_status).toBe("completed");

      // 4. readSessionWindow flushes pending chunks before reading SQLite
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "agent_message_chunk",
        text: "search-token-alpha",
      });
      const win = store.readSessionWindow("tkt-1", { scope: "conversation" });
      expect(win.entries.some((e) => e.body.includes("search-token-alpha"))).toBe(true);

      // 5. searchSessionEntries flushes pending chunks before querying SQLite
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "agent_message_chunk",
        text: "-beta-needle",
      });
      const hits = store.searchSessionEntries("tkt-1", { query: "beta-needle" });
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0]!.snippet).toContain("beta-needle");

      // 6. flushAll persists buffered text immediately
      store.onAcpEvent("proj-1", "tkt-1", "asg-1", {
        sessionId: "ses-1",
        type: "agent_message_chunk",
        text: "-gamma",
      });
      store.flushAll();
      const gammaRow = db
        .prepare(
          "SELECT body FROM worker_stream_entries WHERE ticket_id = 'tkt-1' ORDER BY seq DESC LIMIT 1",
        )
        .get() as { body: string };
      expect(gammaRow.body).toContain("-gamma");
      expect(store.getPendingPersistCount()).toBe(0);

      // 7. close flushes pending buffered text immediately
      store.onAcpEvent("proj-1", "tkt-2", "asg-2", {
        sessionId: "ses-2",
        type: "agent_message_chunk",
        text: "tkt2-final",
      });
      store.close();
      const tkt2Row = db
        .prepare("SELECT body FROM worker_stream_entries WHERE ticket_id = 'tkt-2'")
        .get() as { body: string } | undefined;
      expect(tkt2Row?.body).toBe("tkt2-final");
      expect(store.getPendingPersistCount()).toBe(0);
    });
  });

  // ==================== 3. WsHub Backpressure & pendingRunMessages FIFO 500 Cap ====================
  describe("3. WsHub 4MB backpressure and pendingRunMessages FIFO 500 cap", () => {
    function makeClientSocket(bufferedAmount: number) {
      const sent: string[] = [];
      const ws = {
        readyState: WebSocket.OPEN,
        bufferedAmount,
        send: vi.fn((data: string) => {
          sent.push(data);
        }),
      } as unknown as WebSocket;
      return { ws, sent };
    }

    it("uses 4MB default backpressure threshold, drops only stream chunks on slow sockets, and delivers all 9 critical events", () => {
      const authService = { canUserAccessProject: () => true };

      // Default 4 MB boundary check
      const defaultHub = new WsHub({ authService } as unknown as WsHubOptions);
      const defaultSockets = (
        defaultHub as unknown as {
          clientSockets: Map<
            WebSocket,
            { userId: string; subscribedProjectId: string | null }
          >;
        }
      ).clientSockets;
      const atLimit = makeClientSocket(DEFAULT_WS_MAX_BUFFERED_BYTES);
      const overLimit = makeClientSocket(DEFAULT_WS_MAX_BUFFERED_BYTES + 1);
      defaultSockets.set(atLimit.ws, { userId: "u1", subscribedProjectId: null });
      defaultSockets.set(overLimit.ws, { userId: "u1", subscribedProjectId: null });

      expect(DEFAULT_WS_MAX_BUFFERED_BYTES).toBe(4 * 1024 * 1024);
      defaultHub.broadcastToWeb("proj-1", {
        type: "worker.stream",
        projectId: "proj-1",
        ticketId: "tkt-1",
        entry: {
          id: "wse-1",
          ticketId: "tkt-1",
          assignmentId: null,
          seq: 1,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: "chunk",
          streaming: true,
          createdAt: 1,
          updatedAt: 1,
        },
        ts: 1,
      });
      expect(atLimit.sent).toHaveLength(1);
      expect(overLimit.sent).toHaveLength(0);
      expect(defaultHub.getDroppedBackpressureFrameCount()).toBe(1);

      // Configurable threshold check for all 3 droppable + 9 critical events
      const hub = new WsHub({
        authService,
        maxBufferedAmountBytes: 1024,
      } as unknown as WsHubOptions);
      const clientSockets = (
        hub as unknown as {
          clientSockets: Map<
            WebSocket,
            { userId: string; subscribedProjectId: string | null }
          >;
        }
      ).clientSockets;
      const fast = makeClientSocket(128);
      const slow = makeClientSocket(2048);
      clientSockets.set(fast.ws, { userId: "u1", subscribedProjectId: null });
      clientSockets.set(slow.ws, { userId: "u1", subscribedProjectId: null });

      // 3 droppable streaming chunk events
      hub.broadcastToWeb("proj-1", {
        type: "worker.stream",
        projectId: "proj-1",
        ticketId: "tkt-1",
        entry: {
          id: "wse-2",
          ticketId: "tkt-1",
          assignmentId: null,
          seq: 2,
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: "chunk",
          streaming: true,
          createdAt: 2,
          updatedAt: 2,
        },
        ts: 2,
      });
      hub.broadcastToWeb("proj-1", {
        type: "transcript.delta",
        projectId: "proj-1",
        taskId: "task-1",
        runId: "run-1",
        seq: 1,
        eventKind: "assistant_delta",
        text: "delta",
        ts: 3,
      });
      hub.broadcastToWeb("proj-1", {
        type: "discussion.delta",
        discussionId: "disc-1",
        projectId: "proj-1",
        runId: "run-2",
        seq: 1,
        eventKind: "assistant_delta",
        text: "disc-delta",
        ts: 4,
      });

      expect(fast.sent).toHaveLength(3);
      expect(slow.sent).toHaveLength(0);
      expect(hub.getDroppedBackpressureFrameCount()).toBe(3);
      expect(clientSockets.has(slow.ws)).toBe(true);

      // 9 critical state events MUST NEVER be dropped on slow clients
      const criticalWebEvents = [
        { type: "dispatch.updated", projectId: "proj-1", ts: 10 },
        { type: "studio_dispatch.updated", scope: "global", ts: 11 },
        {
          type: "org.message.created",
          projectId: "proj-1",
          threadId: "th-1",
          messageId: "m-1",
          msgType: "chat",
          ts: 12,
        },
        {
          type: "work_item.updated",
          projectId: "proj-1",
          itemId: "wi-1",
          status: "in_progress",
          version: 2,
          ts: 13,
        },
        {
          type: "bot_turn.updated",
          projectId: "proj-1",
          memberId: "mem-1",
          turnId: "turn-1",
          status: "running",
          ts: 14,
        },
        {
          type: "server.restarting",
          reason: "upgrade",
          mode: "self_respawn",
          activeTasksCount: 0,
          runningWorkersCount: 0,
          queuedTicketsCount: 0,
          mergingTicketsCount: 0,
          willAutoResume: true,
          ts: 15,
        },
        {
          type: "gate.updated",
          projectId: "proj-1",
          taskId: "task-1",
          gateId: "gate-1",
          status: "pending",
          ts: 16,
        },
        {
          type: "blocker.updated",
          projectId: "proj-1",
          taskId: "task-1",
          blockerId: "blk-1",
          status: "open",
          ts: 17,
        },
      ] as const;

      for (const ev of criticalWebEvents) {
        hub.broadcastToWeb(
          ev.type === "studio_dispatch.updated" || ev.type === "server.restarting"
            ? null
            : "proj-1",
          ev as never,
        );
      }
      hub.broadcastToUser("u1", {
        type: "org.inbox.updated",
        userId: "u1",
        unreadDecisions: 1,
        unreadMentions: 3,
        ts: 18,
      });

      expect(fast.sent).toHaveLength(3 + 9);
      expect(slow.sent).toHaveLength(9);
      const slowTypes = slow.sent.map(
        (raw) => (JSON.parse(raw) as { type: string }).type,
      );
      expect(slowTypes).toEqual([
        "dispatch.updated",
        "studio_dispatch.updated",
        "org.message.created",
        "work_item.updated",
        "bot_turn.updated",
        "server.restarting",
        "gate.updated",
        "blocker.updated",
        "org.inbox.updated",
      ]);
      expect(hub.getDroppedBackpressureFrameCount()).toBe(3);
    });

    it("caps pendingRunMessages at FIFO 500 globally and warns on eviction", () => {
      expect(DEFAULT_MAX_PENDING_RUN_MESSAGES).toBe(500);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const hub = new WsHub({
        taskService: {
          getRunById: (runId: string) => ({
            id: runId,
            status: "running",
            projectId: "proj-1",
            taskId: "task-1",
            memberId: "mem-1",
            runnerId: "runner-offline",
          }),
        },
      } as unknown as WsHubOptions);

      for (let i = 1; i <= 525; i += 1) {
        const res = hub.deliverWakeupMessage({
          runnerId: "runner-offline",
          runId: "run-active",
          messageMd: `msg-${i}`,
        });
        expect(res.delivered).toBe(false);
      }

      expect(hub.getPendingRunMessageCount("runner-offline")).toBe(500);
      expect(hub.getPendingRunMessageCount()).toBe(500);
      expect(hub.getEvictedPendingRunMessageCount()).toBe(25);
      expect(warnSpy).toHaveBeenCalled();

      const pendingMap = (
        hub as unknown as {
          pendingRunMessages: Map<string, Array<{ messageMd: string }>>;
        }
      ).pendingRunMessages;
      const queued = pendingMap.get("runner-offline")!;
      expect(queued).toHaveLength(500);
      expect(queued[0]!.messageMd).toBe("msg-26");
      expect(queued[499]!.messageMd).toBe("msg-525");

      // Multi-runner global FIFO cap check
      const smallHub = new WsHub({
        maxPendingRunMessages: 10,
        taskService: {
          getRunById: (runId: string) => ({
            id: runId,
            status: "running",
            projectId: "proj-1",
            taskId: "task-1",
            memberId: "mem-1",
            runnerId: "runner-a",
          }),
        },
      } as unknown as WsHubOptions);

      for (let i = 1; i <= 14; i += 1) {
        const runnerId = i % 2 === 1 ? "runner-a" : "runner-b";
        smallHub.deliverWakeupMessage({
          runnerId,
          runId: "run-active",
          messageMd: `g-${i}`,
        });
      }
      expect(smallHub.getPendingRunMessageCount()).toBe(10);
      expect(smallHub.getEvictedPendingRunMessageCount()).toBe(4);
      const smallMap = (
        smallHub as unknown as {
          pendingRunMessages: Map<string, Array<{ messageMd: string }>>;
        }
      ).pendingRunMessages;
      const allRemaining = [
        ...(smallMap.get("runner-a") ?? []),
        ...(smallMap.get("runner-b") ?? []),
      ].map((e) => e.messageMd);
      expect(allRemaining).not.toContain("g-1");
      expect(allRemaining).not.toContain("g-2");
      expect(allRemaining).not.toContain("g-3");
      expect(allRemaining).not.toContain("g-4");
      expect(allRemaining).toContain("g-5");
      expect(allRemaining).toContain("g-14");
    });
  });

  // ==================== 4. TranscriptCoalescer 256 KB & FIFO 2000 Caps ====================
  describe("4. TranscriptCoalescer 256KB open segment cap and FIFO 2000 seq caps", () => {
    function setupTranscriptDb() {
      const { db, now } = setupProjectDb();
      db.prepare(
        `INSERT INTO members (id, display_name, kind, created_at, updated_at)
         VALUES ('mem-tc', 'Agent', 'agent', ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO runners (id, name, os, arch, status, capabilities_json)
         VALUES ('runner-tc', 'Runner', 'darwin', 'arm64', 'online', '[]')`,
      ).run();
      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, creator_member_id, status, created_at, updated_at)
         VALUES ('task-tc', 'proj-1', 'T', 'code', 'mem-tc', 'in_progress', ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO task_runs (id, task_id, project_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at)
         VALUES ('run-tc', 'task-tc', 'proj-1', 'mem-tc', 1, 'runner-tc', 'codex', 'running', ?, ?)`,
      ).run(now, now);
      return { db, now };
    }

    it("caps openAssistant.text and openThinking.text at 256KB without breaking multibyte UTF-8 and resets cleanly on turn_done", async () => {
      expect(DEFAULT_MAX_OPEN_SEGMENT_BYTES).toBe(256 * 1024);
      const { db, now } = setupTranscriptDb();
      const coalescer = new TranscriptCoalescer(db, 500);
      cleanups.push(() => coalescer.stop());

      const chunk10kA = "A".repeat(10 * 1024);
      const chunk10kT = "T".repeat(10 * 1024);
      let seq = 1;
      for (let i = 0; i < 40; i += 1) {
        coalescer.pushDelta({
          runId: "run-tc",
          seq: seq++,
          eventKind: "assistant_delta",
          text: chunk10kA,
          ts: now + seq,
          projectId: "proj-1",
          taskId: "task-tc",
          memberId: "mem-tc",
        });
        coalescer.pushDelta({
          runId: "run-tc",
          seq: seq++,
          eventKind: "thinking_summary",
          text: chunk10kT,
          ts: now + seq,
          projectId: "proj-1",
          taskId: "task-tc",
          memberId: "mem-tc",
        });
        if (i % 5 === 4) {
          await coalescer.flushRun("run-tc");
        }
      }
      await coalescer.flushRun("run-tc");

      const states = (
        coalescer as unknown as {
          states: Map<
            string,
            {
              openAssistant: { text: string; truncated?: boolean } | null;
              openThinking: { text: string; truncated?: boolean } | null;
            }
          >;
        }
      ).states;
      const state = states.get("run-tc")!;
      expect(Buffer.byteLength(state.openAssistant!.text, "utf8")).toBe(256 * 1024);
      expect(Buffer.byteLength(state.openThinking!.text, "utf8")).toBe(256 * 1024);

      const dbMsgs = db
        .prepare("SELECT body_md, payload_json FROM messages ORDER BY rowid ASC")
        .all() as Array<{ body_md: string; payload_json: string }>;
      expect(dbMsgs).toHaveLength(2);
      for (const m of dbMsgs) {
        expect(Buffer.byteLength(m.body_md, "utf8")).toBeLessThanOrEqual(256 * 1024);
        expect(JSON.parse(m.payload_json).truncated).toBe(true);
      }

      // turn_done resets open segment cleanly
      coalescer.pushDelta({
        runId: "run-tc",
        seq: seq++,
        eventKind: "turn_done",
        ts: now + seq,
      });
      coalescer.pushDelta({
        runId: "run-tc",
        seq: seq++,
        eventKind: "assistant_delta",
        text: "fresh-turn-reply",
        ts: now + seq,
      });
      await coalescer.flushRun("run-tc");
      expect(states.get("run-tc")!.openAssistant!.text).toBe("fresh-turn-reply");

      // Multibyte UTF-8 + emoji boundary safety
      const smallCoalescer = new TranscriptCoalescer(db, 500, {
        maxOpenSegmentBytes: 100,
      });
      cleanups.push(() => smallCoalescer.stop());
      smallCoalescer.pushDelta({
        runId: "run-tc",
        seq: 10_000,
        eventKind: "assistant_delta",
        text: "汉🚀".repeat(30),
        ts: now + 10_000,
        projectId: "proj-1",
        taskId: "task-tc",
        memberId: "mem-tc",
      });
      await smallCoalescer.flushRun("run-tc");
      const smallState = (
        smallCoalescer as unknown as {
          states: Map<string, { openAssistant: { text: string } | null }>;
        }
      ).states.get("run-tc")!;
      const clampedText = smallState.openAssistant!.text;
      expect(Buffer.byteLength(clampedText, "utf8")).toBeLessThanOrEqual(100);
      expect(clampedText).not.toContain("\uFFFD");
      // No dangling UTF-16 high surrogate at tail
      const tailCode = clampedText.charCodeAt(clampedText.length - 1);
      expect(tailCode < 0xd800 || tailCode > 0xdbff).toBe(true);
    });

    it("caps pendingBySeq and committedSeqsInEpoch at FIFO 2000", async () => {
      expect(DEFAULT_MAX_PENDING_BY_SEQ).toBe(2000);
      expect(DEFAULT_MAX_COMMITTED_SEQS_IN_EPOCH).toBe(2000);
      const { db, now } = setupTranscriptDb();
      const coalescer = new TranscriptCoalescer(db, 60_000);
      cleanups.push(() => coalescer.stop());

      // 1. pendingBySeq FIFO 2000
      for (let seq = 1; seq <= 2200; seq += 1) {
        coalescer.pushDelta({
          runId: "run-tc",
          seq,
          eventKind: "assistant_delta",
          text: "x",
          ts: now + seq,
          projectId: "proj-1",
          taskId: "task-tc",
          memberId: "mem-tc",
        });
      }
      const states = (
        coalescer as unknown as {
          states: Map<
            string,
            {
              pendingBySeq: Map<number, unknown>;
              committedSeqsInEpoch: Set<number>;
            }
          >;
        }
      ).states;
      const st = states.get("run-tc")!;
      expect(st.pendingBySeq.size).toBe(2000);
      expect(st.pendingBySeq.has(1)).toBe(false);
      expect(st.pendingBySeq.has(200)).toBe(false);
      expect(st.pendingBySeq.has(201)).toBe(true);
      expect(st.pendingBySeq.has(2200)).toBe(true);

      // 2. committedSeqsInEpoch FIFO 2000
      await coalescer.flushRun("run-tc");
      const freshCoalescer = new TranscriptCoalescer(db, 60_000);
      cleanups.push(() => freshCoalescer.stop());
      for (let seq = 1; seq <= 2500; seq += 1) {
        freshCoalescer.pushDelta({
          runId: "run-tc",
          seq,
          eventKind: "assistant_delta",
          text: "y",
          ts: now + seq,
          projectId: "proj-1",
          taskId: "task-tc",
          memberId: "mem-tc",
        });
        if (seq % 250 === 0) {
          await freshCoalescer.flushRun("run-tc");
        }
      }
      const freshState = (
        freshCoalescer as unknown as {
          states: Map<string, { committedSeqsInEpoch: Set<number> }>;
        }
      ).states.get("run-tc")!;
      expect(freshState.committedSeqsInEpoch.size).toBe(2000);
      expect(freshState.committedSeqsInEpoch.has(1)).toBe(false);
      expect(freshState.committedSeqsInEpoch.has(500)).toBe(false);
      expect(freshState.committedSeqsInEpoch.has(501)).toBe(true);
      expect(freshState.committedSeqsInEpoch.has(2500)).toBe(true);
    });
  });

  // ==================== 5. app.ts Resident Session Hibernation Sweep Timer ====================
  describe("5. app.ts 5-minute resident session hibernation timer & teardown", () => {
    it("registers an unrefed 5-minute interval timer and clears it on close()", async () => {
      const dir = makeTmpDir("gs-p2-3-timer-");
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

      const realSetInterval = globalThis.setInterval.bind(globalThis);
      const createdHandles: Array<{ ms: number; handle: ReturnType<typeof setInterval>; unrefSpy: ReturnType<typeof vi.spyOn> }> = [];
      vi.spyOn(globalThis, "setInterval").mockImplementation(((
        fn: (...args: unknown[]) => void,
        ms?: number,
        ...args: unknown[]
      ) => {
        const handle = realSetInterval(fn, ms, ...args);
        const unrefSpy = vi.spyOn(handle, "unref");
        createdHandles.push({ ms: Number(ms), handle, unrefSpy });
        return handle;
      }) as typeof globalThis.setInterval);
      const clearSpy = vi.spyOn(globalThis, "clearInterval");

      const server = await buildServer(createServerConfig(dir), {
        runtimeDriver: new FakeAcpDriver(),
      });
      const fiveMinEntry = createdHandles.find((entry) => entry.ms === 300_000);
      expect(fiveMinEntry).toBeDefined();
      expect(fiveMinEntry!.unrefSpy).toHaveBeenCalled();

      await server.close();
      expect(clearSpy).toHaveBeenCalledWith(fiveMinEntry!.handle);
    });

    it("invokes hibernateIdleSessions and driver.evictIdleBotResidentSessions safely, respects ultra_lean policy min, and stops after close()", async () => {
      const dir = makeTmpDir("gs-p2-3-sweep-");
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

      const driver = new FakeAcpDriver() as FakeAcpDriver & {
        evictIdleBotResidentSessions: ReturnType<typeof vi.fn>;
      };
      driver.evictIdleBotResidentSessions = vi.fn(async () => []);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const server = await buildServer(createServerConfig(dir), {
        runtimeDriver: driver,
        deferBackgroundStart: true,
        residentHibernateSweepIntervalMs: 30,
      } as Parameters<typeof buildServer>[1]);
      const residentSvc = server.ctx.botTurnRunner.getResidentSessionService();
      let hibernateCalls = 0;
      const hibernateSpy = vi
        .spyOn(residentSvc, "hibernateIdleSessions")
        .mockImplementation(() => {
          hibernateCalls += 1;
          if (hibernateCalls === 1) {
            throw new Error("boom-hibernate-isolated");
          }
          return [];
        });

      await server.startBackgroundServices();
      await new Promise((resolve) => setTimeout(resolve, 110));

      expect(hibernateSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(warnSpy).toHaveBeenCalled();
      expect(driver.evictIdleBotResidentSessions.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(driver.evictIdleBotResidentSessions).toHaveBeenCalledWith(
        DEFAULT_MEMBER_RUNTIME_POLICY.residentIdleHibernateMs,
      );

      // Insert a project using ultra_lean policy -> threshold shrinks to 30m (1_800_000 ms)
      const now = Date.now();
      server.db
        .prepare(
          `INSERT INTO projects (id, slug, name, description, engine_type, created_at, updated_at)
           VALUES ('proj-lean', 'lean', 'Lean', '', 'web', ?, ?)`,
        )
        .run(now, now);
      server.db
        .prepare(
          `INSERT INTO project_org_configs (project_id, token_economy_mode, updated_at)
           VALUES ('proj-lean', 'ultra_lean', ?)`,
        )
        .run(now);

      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(driver.evictIdleBotResidentSessions).toHaveBeenCalledWith(
        TOKEN_ECONOMY_PRESETS.ultra_lean.residentIdleHibernateMs,
      );

      await server.close();
      const hibernateCountAtClose = hibernateSpy.mock.calls.length;
      const evictCountAtClose = driver.evictIdleBotResidentSessions.mock.calls.length;
      await new Promise((resolve) => setTimeout(resolve, 90));
      expect(hibernateSpy.mock.calls.length).toBe(hibernateCountAtClose);
      expect(driver.evictIdleBotResidentSessions.mock.calls.length).toBe(evictCountAtClose);
    });
  });
});
