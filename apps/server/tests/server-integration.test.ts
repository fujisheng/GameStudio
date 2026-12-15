import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import WebSocket from "ws";
import {
  ServerToRunnerMessageSchema,
  ServerToWebEventSchema,
  type ServerToRunnerMessage,
  type ServerToWebEvent,
} from "@gamestudio/protocol";
import { loadServerConfig } from "../src/config.js";
import { buildServer } from "../src/app.js";
import {
  TaskTokenRevocationSet,
  verifyTaskToken,
} from "../src/auth/tokens.js";
import { TranscriptCoalescer } from "../src/realtime/transcript-buffer.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-srv-int-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function startTestServer(overrides: Record<string, string> = {}) {
  const dataDir = createTempDir();
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "integration-secret-password",
    STUDIO_TOKEN_SECRET: "integration-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "500",
    ...overrides,
  });

  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  const baseUrl = address.replace("http://", "");
  const httpBase = `http://${baseUrl}`;
  const wsBase = `ws://${baseUrl}`;

  cleanups.push(async () => {
    await server.close();
  });

  return { server, config, dataDir, httpBase, wsBase };
}

function extractSessionCookie(res: Response): string {
  const rawSetCookie = res.headers.get("set-cookie");
  if (!rawSetCookie) {
    throw new Error("Expected Set-Cookie header in response");
  }
  return rawSetCookie.split(";")[0]!;
}

class JsonWsClient<TIncoming> {
  readonly messages: TIncoming[] = [];
  private readonly waiters: Array<{
    predicate: (msg: TIncoming) => boolean;
    resolve: (msg: TIncoming) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(
    readonly ws: WebSocket,
    private readonly parser?: (raw: unknown) => TIncoming,
  ) {
    ws.on("message", (data) => {
      const raw = JSON.parse(data.toString("utf8")) as unknown;
      const parsed = this.parser ? this.parser(raw) : (raw as TIncoming);
      this.messages.push(parsed);

      for (let i = 0; i < this.waiters.length; i++) {
        const waiter = this.waiters[i]!;
        if (waiter.predicate(parsed)) {
          this.waiters.splice(i, 1);
          clearTimeout(waiter.timer);
          waiter.resolve(parsed);
          return;
        }
      }
    });
  }

  send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  waitFor<TMatch extends TIncoming>(
    predicate: (msg: TIncoming) => msg is TMatch,
    timeoutMs?: number,
    fromIndex?: number,
  ): Promise<TMatch>;
  waitFor(
    predicate: (msg: TIncoming) => boolean,
    timeoutMs?: number,
    fromIndex?: number,
  ): Promise<TIncoming>;
  waitFor(
    predicate: (msg: TIncoming) => boolean,
    timeoutMs = 5000,
    fromIndex = 0,
  ): Promise<TIncoming> {
    const existing = this.messages.slice(fromIndex).find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) {
          this.waiters.splice(idx, 1);
        }
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for WS message`));
      }, timeoutMs);

      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  async close(): Promise<void> {
    if (
      this.ws.readyState === WebSocket.CLOSED ||
      this.ws.readyState === WebSocket.CLOSING
    ) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

async function openWs<TIncoming>(
  url: string,
  headers: Record<string, string>,
  parser?: (raw: unknown) => TIncoming,
): Promise<JsonWsClient<TIncoming>> {
  const ws = new WebSocket(url, { headers });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", (err) => reject(err));
    ws.once("unexpected-response", (_req, res) => {
      reject(new Error(`Unexpected HTTP ${res.statusCode} on WS upgrade`));
    });
  });
  const client = new JsonWsClient<TIncoming>(ws, parser);
  cleanups.push(() => client.close());
  return client;
}

async function loginAsAdmin(httpBase: string): Promise<{
  cookie: string;
  producerMemberId: string;
}> {
  const res = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "integration-secret-password",
    }),
  });
  expect(res.status).toBe(200);
  const cookie = extractSessionCookie(res);
  expect(res.headers.get("set-cookie")).toContain("HttpOnly");

  const meRes = await fetch(`${httpBase}/api/auth/me`, {
    headers: { cookie },
  });
  expect(meRes.status).toBe(200);
  const meBody = (await meRes.json()) as {
    user: { username: string };
    producerMemberId: string;
  };
  expect(meBody.user.username).toBe("admin");

  return { cookie, producerMemberId: meBody.producerMemberId };
}

async function apiJson<T>(
  httpBase: string,
  cookie: string,
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers);
  if (cookie) {
    headers.set("cookie", cookie);
  }
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${httpBase}${urlPath}`, { ...init, headers });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

describe("Task 8 Integration: Fastify HTTP API, WsHub, TranscriptCoalescer & Sandbox", () => {
  it("completes auth -> project -> runner token -> WS register -> run.start -> mcp.invoke -> mcp.result loop", async () => {
    const { httpBase, wsBase } = await startTestServer();

    const health = await fetch(`${httpBase}/healthz`);
    expect(health.status).toBe(200);

    // Reject unauthenticated HTTP & WS upgrades cleanly
    const unauthProj = await fetch(`${httpBase}/api/projects`);
    expect(unauthProj.status).toBe(401);

    await expect(
      openWs(`${wsBase}/ws/client`, {}),
    ).rejects.toThrow(/401/);
    await expect(
      openWs(`${wsBase}/ws/runner`, { authorization: "Bearer invalid-token" }),
    ).rejects.toThrow(/401/);

    // 1. Admin login -> HttpOnly Cookie
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    // 2. Create project + agent member + assign member
    const { status: projStatus, body: projBody } = await apiJson<{
      project: { id: string; slug: string };
    }>(httpBase, cookie, "/api/projects", {
      method: "POST",
      body: JSON.stringify({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
        priority: 80,
      }),
    });
    expect(projStatus).toBe(201);
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const clientRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    expect(clientRole).toBeDefined();

    const { status: memberStatus, body: memberBody } = await apiJson<{
      member: { id: string };
    }>(httpBase, cookie, "/api/members", {
      method: "POST",
      body: JSON.stringify({
        kind: "agent",
        displayName: "FrostTD Client Dev",
        roleProfileId: clientRole.id,
      }),
    });
    expect(memberStatus).toBe(201);
    const agentMemberId = memberBody.member.id;

    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: agentMemberId, enabled: true }),
    });

    // 3. Create Runner pairing token
    const { status: tokStatus, body: tokBody } = await apiJson<{
      id: string;
      plainToken: string;
    }>(httpBase, cookie, "/api/runner-tokens", {
      method: "POST",
      body: JSON.stringify({ name: "Mac-Workstation" }),
    });
    expect(tokStatus).toBe(201);
    expect(tokBody.plainToken).toMatch(/^gst_runner_/);

    // 4. Connect web WS client & runner WS client
    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    runnerWs.send({
      type: "runner.register",
      name: "Mac-Workstation",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2", "codex", "claude", "antigravity"],
      capabilities: ["unity-mac"],
      maxConcurrentRuns: 4,
      resourcePools: { "host:unity-slot": 1 },
      bindings: [
        {
          projectId,
          localPath: "/Volumes/FData/FrostTD",
          accessible: true,
        },
      ],
    });

    const runnerOnlineEv = await webWs.waitFor(
      (ev) => ev.type === "runner.updated" && ev.status === "online",
    );
    expect(runnerOnlineEv.type).toBe("runner.updated");

    // 5. Create ready task assigned to agent -> auto-dispatches run.start with in-memory taskToken
    const { status: taskStatus, body: taskBody } = await apiJson<{
      task: { id: string; status: string; activeRunId: string | null };
    }>(httpBase, cookie, `/api/projects/${projectId}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: "Implement Frost Tower Ability",
        description: "Add chain frost slow module",
        taskType: "code",
        priority: "p1",
        assigneeMemberId: agentMemberId,
        creatorMemberId: producerMemberId,
      }),
    });
    expect(taskStatus).toBe(201);
    const taskId = taskBody.task.id;

    const runStartMsg = await runnerWs.waitFor(
      (msg): msg is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        msg.type === "run.start" && msg.taskId === taskId,
    );
    expect(runStartMsg.taskToken).toBeTruthy();
    expect(runStartMsg.localPath).toBe("/Volumes/FData/FrostTD");

    // 6. Runner emits run.started -> invoke mcp.invoke -> receives mcp.result
    runnerWs.send({
      type: "run.started",
      runId: runStartMsg.runId,
      pid: 4242,
      externalSessionId: "ext-sess-001",
      ts: Date.now(),
    });

    await webWs.waitFor(
      (ev) =>
        ev.type === "run.updated" &&
        ev.runId === runStartMsg.runId &&
        ev.status === "running",
    );

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "req-ctx-1",
      runId: runStartMsg.runId,
      taskToken: runStartMsg.taskToken,
      toolName: "studio_get_task_context",
      args: { includeParent: true, includeArtifacts: true },
    });

    const ctxResult = await runnerWs.waitFor(
      (msg): msg is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        msg.type === "mcp.result" && msg.requestId === "req-ctx-1",
    );
    expect(ctxResult.ok).toBe(true);
    expect((ctxResult.result as { task: { id: string } }).task.id).toBe(taskId);

    // Update progress via MCP -> broadcasts task.updated
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "req-prog-1",
      runId: runStartMsg.runId,
      taskToken: runStartMsg.taskToken,
      toolName: "studio_update_progress",
      args: { progressPct: 60, summary: "Ability module implemented", phase: "verify" },
    });

    const progResult = await runnerWs.waitFor(
      (msg): msg is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        msg.type === "mcp.result" && msg.requestId === "req-prog-1",
    );
    expect(progResult.ok).toBe(true);

    const taskProgEv = await webWs.waitFor(
      (ev) =>
        ev.type === "task.updated" &&
        ev.taskId === taskId &&
        ev.progressPct === 60,
    );
    expect(taskProgEv.type).toBe("task.updated");

    // Complete task via MCP -> revokes token; replay must be rejected with 403
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "req-done-1",
      runId: runStartMsg.runId,
      taskToken: runStartMsg.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Completed cleanly" },
    });

    const doneResult = await runnerWs.waitFor(
      (msg): msg is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        msg.type === "mcp.result" && msg.requestId === "req-done-1",
    );
    expect(doneResult.ok).toBe(true);

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "req-replay-1",
      runId: runStartMsg.runId,
      taskToken: runStartMsg.taskToken,
      toolName: "studio_update_progress",
      args: { progressPct: 99, summary: "Replay attempt" },
    });
    const replayResult = await runnerWs.waitFor(
      (msg): msg is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        msg.type === "mcp.result" && msg.requestId === "req-replay-1",
    );
    expect(replayResult.ok).toBe(false);
    expect(replayResult.error?.code).toBe(403);
  });

  it("coalesces 8x100 high-frequency transcript.delta frames into <=2 DB writes/run/sec without SQLITE_BUSY while broadcasting all 800 in real time", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "burst-proj",
          name: "Burst Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Burst Dev",
          roleProfileId: devRole.id,
        }),
      },
    );
    const memberId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "BurstRunner" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    runnerWs.send({
      type: "runner.register",
      name: "BurstRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 10,
      bindings: [{ projectId, localPath: "/tmp/burst-proj", accessible: true }],
    });
    await webWs.waitFor((ev) => ev.type === "runner.updated" && ev.status === "online");

    // Create 8 concurrent tasks and collect their 8 active runIds
    const runStarts: Array<{ taskId: string; runId: string }> = [];
    for (let i = 0; i < 8; i++) {
      const { body: tBody } = await apiJson<{ task: { id: string } }>(
        httpBase,
        cookie,
        `/api/projects/${projectId}/tasks`,
        {
          method: "POST",
          body: JSON.stringify({
            title: `Burst Task ${i}`,
            taskType: "code",
            assigneeMemberId: memberId,
            creatorMemberId: producerMemberId,
          }),
        },
      );
      const startMsg = await runnerWs.waitFor(
        (msg): msg is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
          msg.type === "run.start" && msg.taskId === tBody.task.id,
      );
      runnerWs.send({
        type: "run.started",
        runId: startMsg.runId,
        pid: 5000 + i,
        ts: Date.now(),
      });
      runStarts.push({ taskId: tBody.task.id, runId: startMsg.runId });
    }

    // Instrument real SQLite prepare statements touching `messages` (INSERT/UPDATE)
    const db = server.db;
    const origPrepare = db.prepare.bind(db);
    let messageWriteStatements = 0;
    let messageFlushTxCount = 0;
    const origTransaction = db.transaction.bind(db);

    (db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      const normalized = sql.replace(/\s+/g, " ").trim().toUpperCase();
      if (
        normalized.startsWith("INSERT INTO MESSAGES") ||
        normalized.startsWith("UPDATE MESSAGES")
      ) {
        const origRun = stmt.run.bind(stmt);
        stmt.run = ((...args: unknown[]) => {
          messageWriteStatements += 1;
          return origRun(...args);
        }) as typeof stmt.run;
      }
      return stmt;
    }) as typeof db.prepare;

    (db as { transaction: typeof db.transaction }).transaction = ((fn: (...args: unknown[]) => unknown) => {
      const wrapped = origTransaction((...args: unknown[]) => {
        const before = messageWriteStatements;
        const result = fn(...args);
        if (messageWriteStatements > before) {
          messageFlushTxCount += 1;
        }
        return result;
      });
      return wrapped;
    }) as typeof db.transaction;

    // Emit 8 x 100 transcript.delta frames within ~750ms
    const expectedTextByRun = new Map<string, string>();
    for (const r of runStarts) {
      expectedTextByRun.set(r.runId, "");
    }

    const startWallMs = Date.now();
    for (let seq = 0; seq < 100; seq++) {
      for (let rIdx = 0; rIdx < 8; rIdx++) {
        const { runId } = runStarts[rIdx]!;
        const chunk = `[r${rIdx}:s${String(seq).padStart(3, "0")}]`;
        expectedTextByRun.set(runId, expectedTextByRun.get(runId)! + chunk);
        runnerWs.send({
          type: "transcript.delta",
          runId,
          seq,
          eventKind: "assistant_delta",
          text: chunk,
          ts: Date.now(),
        });
      }
      // Spread bursts over ~750ms to span two 500ms coalescing windows
      if (seq % 10 === 9 && seq < 99) {
        await new Promise((resolve) => setTimeout(resolve, 75));
      }
    }

    // Verify all 800 transcript.delta events arrive at web client in real time
    const deadline = Date.now() + 5000;
    while (
      webWs.messages.filter((m) => m.type === "transcript.delta").length < 800 &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const receivedDeltas = webWs.messages.filter(
      (m) => m.type === "transcript.delta",
    );
    expect(receivedDeltas).toHaveLength(800);

    // Wait for the 500ms coalescing window to flush remaining buffered deltas
    await new Promise((resolve) => setTimeout(resolve, 650));
    const totalElapsedSec = Math.max(1, (Date.now() - startWallMs) / 1000);

    // Restore original methods cleanly
    (db as { prepare: typeof db.prepare }).prepare = origPrepare;
    (db as { transaction: typeof db.transaction }).transaction = origTransaction;

    // Verify <= 2 DB writes per run per second and <= 2 batch flush transactions per second
    const writesPerRunPerSec = messageWriteStatements / 8 / totalElapsedSec;
    expect(writesPerRunPerSec).toBeLessThanOrEqual(2);
    expect(messageFlushTxCount).toBeLessThanOrEqual(
      Math.ceil(totalElapsedSec * 2),
    );
    expect(messageWriteStatements).toBeLessThanOrEqual(16);

    // Verify 100% content & seq order integrity via HTTP messages API
    for (const { taskId, runId } of runStarts) {
      const { status, body } = await apiJson<{
        items: Array<{ bodyMd: string; msgType: string }>;
      }>(httpBase, cookie, `/api/tasks/${taskId}/messages?kind=task_session`);
      expect(status).toBe(200);
      const combined = body.items
        .filter((m) => m.msgType === "chat")
        .map((m) => m.bodyMd)
        .join("");
      expect(combined).toBe(expectedTextByRun.get(runId));
    }
  });

  it("streams multipart artifact uploads, serves WebP ETag thumbnails, and isolates /sandbox/artifacts/:id/* with strict CSP and zero Cookie leak", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "sandbox-proj",
          name: "Sandbox Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const uiRole = rolesBody.roles.find((r) => r.slug === "ui-artist")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "UI Artist",
          roleProfileId: uiRole.id,
        }),
      },
    );
    const memberId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "ArtRunner" }) },
    );

    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "ArtRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["codex"],
      capabilities: [],
      maxConcurrentRuns: 2,
      bindings: [{ projectId, localPath: "/tmp/art", accessible: true }],
    });

    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Upload UI screenshot and bbox review HTML",
          taskType: "art",
          assigneeMemberId: memberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const runStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === taskBody.task.id,
    );

    // 1. Multipart upload real PNG image
    const pngBuffer = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 24, g: 144, b: 255 },
      },
    })
      .png()
      .toBuffer();

    const imgForm = new FormData();
    imgForm.append("kind", "image");
    imgForm.append("name", "design-master.png");
    imgForm.append("fileName", "design-master.png");
    imgForm.append(
      "file",
      new Blob([new Uint8Array(pngBuffer)], { type: "image/png" }),
      "design-master.png",
    );

    const imgUploadRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: imgForm,
    });
    expect(imgUploadRes.status).toBe(201);
    const imgArtifact = (await imgUploadRes.json()) as {
      artifact: { id: string; thumbnailReady: boolean; kind: string };
    };
    expect(imgArtifact.artifact.thumbnailReady).toBe(true);

    // 2. Verify WebP thumbnail + ETag + Cache-Control + 304 Not Modified
    const thumbRes = await fetch(
      `${httpBase}/api/artifacts/${imgArtifact.artifact.id}/thumbnail`,
      { headers: { cookie } },
    );
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toContain("image/webp");
    const etag = thumbRes.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(thumbRes.headers.get("cache-control")).toBeTruthy();

    const thumbCached = await fetch(
      `${httpBase}/api/artifacts/${imgArtifact.artifact.id}/thumbnail`,
      { headers: { cookie, "if-none-match": etag! } },
    );
    expect(thumbCached.status).toBe(304);

    // 3. Reject path traversal filenames on multipart upload
    const evilForm = new FormData();
    evilForm.append("kind", "image");
    evilForm.append("name", "../../evil.png");
    evilForm.append("fileName", "../../evil.png");
    evilForm.append(
      "file",
      new Blob([new Uint8Array(pngBuffer)], { type: "image/png" }),
      "evil.png",
    );
    const evilRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: evilForm,
    });
    expect(evilRes.status).toBe(400);

    // 4. Multipart upload HTML bundle & verify /sandbox/artifacts/:id/index.html CSP + zero Cookie
    const htmlContent =
      "<!doctype html><html><body><h1>BBox Review</h1><script>window.x=1;</script></body></html>";
    const htmlForm = new FormData();
    htmlForm.append("kind", "html_bundle");
    htmlForm.append("name", "bbox-review");
    htmlForm.append("fileName", "index.html");
    htmlForm.append("entryFile", "index.html");
    htmlForm.append(
      "file",
      new Blob([htmlContent], { type: "text/html" }),
      "index.html",
    );

    const htmlUploadRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: htmlForm,
    });
    expect(htmlUploadRes.status).toBe(201);
    const htmlArtifact = (await htmlUploadRes.json()) as {
      artifact: { id: string };
    };

    // Request WITHOUT any session cookie (must succeed cleanly & NOT set cookies)
    const sandboxRes = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArtifact.artifact.id}/index.html`,
    );
    expect(sandboxRes.status).toBe(200);
    expect(sandboxRes.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(sandboxRes.headers.get("content-security-policy")).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'",
    );
    expect(sandboxRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(sandboxRes.headers.get("set-cookie")).toBeNull();
    expect(await sandboxRes.text()).toBe(htmlContent);

    // Even for legacy rows saved as bare "text/html" without charset, sandbox enforces UTF-8
    server.db
      .prepare("UPDATE artifacts SET mime_type = 'text/html' WHERE id = ?")
      .run(htmlArtifact.artifact.id);
    const bareSandboxRes = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArtifact.artifact.id}/index.html`,
    );
    expect(bareSandboxRes.status).toBe(200);
    expect(bareSandboxRes.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );

    // Even when Cookie header is sent by browser, sandbox must never emit Set-Cookie or depend on session auth
    const sandboxWithCookie = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArtifact.artifact.id}/index.html`,
      { headers: { cookie } },
    );
    expect(sandboxWithCookie.status).toBe(200);
    expect(sandboxWithCookie.headers.get("set-cookie")).toBeNull();

    // 5. Same-origin XSS protection on /api/artifacts/:id/raw and /file for HTML & SVG artifacts
    for (const suffix of ["raw", "file"]) {
      const rawHtmlRes = await fetch(
        `${httpBase}/api/artifacts/${htmlArtifact.artifact.id}/${suffix}`,
        { headers: { cookie } },
      );
      expect(rawHtmlRes.status).toBe(200);
      expect(rawHtmlRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(rawHtmlRes.headers.get("content-disposition")).toMatch(
        /^attachment;/,
      );
      expect(rawHtmlRes.headers.get("content-security-policy")).toContain(
        "sandbox",
      );
    }

    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const svgForm = new FormData();
    svgForm.append("kind", "file");
    svgForm.append("name", "xss.svg");
    svgForm.append("fileName", "xss.svg");
    svgForm.append(
      "file",
      new Blob([svgContent], { type: "image/svg+xml" }),
      "xss.svg",
    );
    const svgUploadRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: svgForm,
    });
    expect(svgUploadRes.status).toBe(201);
    const svgArtifact = (await svgUploadRes.json()) as {
      artifact: { id: string };
    };
    const rawSvgRes = await fetch(
      `${httpBase}/api/artifacts/${svgArtifact.artifact.id}/raw`,
      { headers: { cookie } },
    );
    expect(rawSvgRes.status).toBe(200);
    expect(rawSvgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rawSvgRes.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(rawSvgRes.headers.get("content-security-policy")).toContain("sandbox");

    // Path traversal on sandbox endpoint must fail cleanly with 400/404 and never set cookies
    const traversalRes = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArtifact.artifact.id}/..%2f..%2fgamestudio.db`,
    );
    expect([400, 404]).toContain(traversalRes.status);
    expect(traversalRes.headers.get("set-cookie")).toBeNull();
  });

  it("dispatches run.message (interrupt/queue) via POST /api/tasks/:id/chat and lock.revoked via POST /api/locks/force-release", async () => {
    const { httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "chat-lock-proj",
          name: "Chat Lock Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const createDev = async (name: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "agent",
            displayName: name,
            roleProfileId: devRole.id,
          }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const dev1Id = await createDev("Dev 1");
    const dev2Id = await createDev("Dev 2");

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "LockRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );

    runnerWs.send({
      type: "runner.register",
      name: "LockRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      resourcePools: { "host:unity-slot": 1 },
      bindings: [{ projectId, localPath: "/tmp/lock-proj", accessible: true }],
    });
    const runnerRegEv = await webWs.waitFor(
      (ev): ev is Extract<ServerToWebEvent, { type: "runner.updated" }> =>
        ev.type === "runner.updated" && ev.status === "online",
    );
    const runnerId = runnerRegEv.runnerId;

    // Task 1 & Task 2 running on LockRunner
    const { body: t1Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Task 1 holding lock",
          taskType: "code",
          assigneeMemberId: dev1Id,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run1 = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t1Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run1.runId,
      pid: 7001,
      externalSessionId: "sess-chat-1",
      ts: Date.now(),
    });

    const { body: t2Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Task 2 queued on lock",
          taskType: "code",
          assigneeMemberId: dev2Id,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run2 = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t2Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run2.runId,
      pid: 7002,
      ts: Date.now(),
    });

    // 1. Mobile direct chat (mode: 'interrupt') -> sends run.message to online Runner
    const { status: chatStatus, body: chatBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      mode: string;
      runId: string;
    }>(httpBase, cookie, `/api/tasks/${t1Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        messageMd: "Stop writing new class; reuse ChainBeamModule",
        mode: "interrupt",
      }),
    });
    expect(chatStatus).toBe(200);
    expect(chatBody.ok).toBe(true);
    expect(chatBody.delivered).toBe(true);
    expect(chatBody.mode).toBe("interrupt");

    const runMsg = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" && m.runId === run1.runId,
    );
    expect(runMsg.mode).toBe("interrupt");
    expect(runMsg.messageMd).toContain("ChainBeamModule");
    expect(runMsg.externalSessionId).toBe("sess-chat-1");
    expect(runMsg.taskToken).toBeTruthy();

    // 2. Run1 acquires project:unity-editor, Run2 queues for it, then force-release revokes & grants Run2
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "acq-1",
      runId: run1.runId,
      taskToken: run1.taskToken,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "unity-editor", reason: "verify" },
    });
    const acq1Res = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "acq-1",
    );
    expect(acq1Res.ok).toBe(true);
    const lockKey = (acq1Res.result as { lockKey: string }).lockKey;

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "acq-2",
      runId: run2.runId,
      taskToken: run2.taskToken,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "unity-editor", reason: "qa" },
    });
    const acq2Res = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "acq-2",
    );
    expect((acq2Res.result as { status: string }).status).toBe("queued");

    const { status: forceStatus, body: forceBody } = await apiJson<{
      ok: boolean;
      lockKey: string;
      grantedNextRunIds: string[];
    }>(httpBase, cookie, "/api/locks/force-release", {
      method: "POST",
      body: JSON.stringify({
        lockKey,
        reason: "Producer manual override",
      }),
    });
    expect(forceStatus).toBe(200);
    expect(forceBody.ok).toBe(true);
    expect(forceBody.grantedNextRunIds).toEqual([run2.runId]);

    const revokedMsg = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "lock.revoked" }> =>
        m.type === "lock.revoked" && m.runId === run1.runId,
    );
    expect(revokedMsg.lockKey).toBe(lockKey);
    expect(revokedMsg.reason).toContain("Producer manual override");

    const grantedMsg = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "lock.granted" }> =>
        m.type === "lock.granted" && m.runId === run2.runId,
    );
    expect(grantedMsg.lockKey).toBe(lockKey);
    expect(grantedMsg.taskId).toBe(t2Body.task.id);
    expect(runnerId).toBeTruthy();

    // 3. Verify inbox gate decision resumes paused task & wakes run
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "gate-req-1",
      runId: run1.runId,
      taskToken: run1.taskToken,
      toolName: "studio_request_gate",
      args: {
        gateType: "interactive_review",
        onApprove: "resume_task",
        title: "Confirm UI Bounds",
        summaryMd: "Check bbox",
        artifactIds: [],
      },
    });
    const gateReqRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "gate-req-1",
    );
    const gateId = (gateReqRes.result as { gateId: string }).gateId;

    const { status: inboxStatus, body: inboxBody } = await apiJson<{
      gates: Array<{ id: string }>;
      blockers: Array<{ id: string }>;
    }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
    expect(inboxStatus).toBe(200);
    expect(inboxBody.gates.some((g) => g.id === gateId)).toBe(true);

    const { status: decideStatus, body: decideBody } = await apiJson<{
      gate: { status: string };
      wakeRunId: string | null;
    }>(httpBase, cookie, `/api/gates/${gateId}/decide`, {
      method: "POST",
      body: JSON.stringify({
        decision: "approved",
        comment: "Looks great",
        responsePayload: { boxes: [[10, 20, 100, 100]] },
      }),
    });
    expect(decideStatus).toBe(200);
    expect(decideBody.gate.status).toBe("approved");
    expect(decideBody.wakeRunId).toBe(run1.runId);

    const gateWakeMsg = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" &&
        m.runId === run1.runId &&
        m.messageMd.includes("Looks great"),
    );
    expect(gateWakeMsg.payload).toMatchObject({
      kind: "gate_decision",
      gateId,
      decision: "approved",
    });
  });

  it("handles tool_use immediate flush, out-of-order seqs, run.exited(0), git conflict escalation, static lock dispatchWaitingRun, and Epic final gate hook", async () => {
    const { httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "hooks-proj",
          name: "Hooks Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const leadRole = rolesBody.roles.find((r) => r.slug === "producer-orchestrator")!;
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const makeAgent = async (name: string, roleProfileId: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({ kind: "agent", displayName: name, roleProfileId }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const leadId = await makeAgent("Lead Agent", leadRole.id);
    const dev1Id = await makeAgent("Client Dev 1", devRole.id);
    const dev2Id = await makeAgent("Client Dev 2", devRole.id);

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "HooksRunner" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    runnerWs.send({
      type: "runner.register",
      name: "HooksRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["antigravity", "opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      bindings: [{ projectId, localPath: "/tmp/hooks", accessible: true }],
    });
    await webWs.waitFor((ev) => ev.type === "runner.updated" && ev.status === "online");

    // 1. Epic with requireFinalGate: true -> lead hands off to 1 child -> child completes -> Epic gets release_approval gate
    const { body: epicBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Epic Feature",
          taskType: "epic",
          assigneeMemberId: leadId,
          creatorMemberId: producerMemberId,
          requireFinalGate: true,
        }),
      },
    );
    const epicRun = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === epicBody.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: epicRun.runId,
      pid: 8100,
      ts: Date.now(),
    });

    // Out-of-order deltas + tool_use immediate flush + turn_done immediate flush
    runnerWs.send({
      type: "transcript.delta",
      runId: epicRun.runId,
      seq: 1,
      eventKind: "assistant_delta",
      text: "world",
      ts: Date.now(),
    });
    runnerWs.send({
      type: "transcript.delta",
      runId: epicRun.runId,
      seq: 0,
      eventKind: "assistant_delta",
      text: "Hello ",
      ts: Date.now(),
    });
    runnerWs.send({
      type: "transcript.delta",
      runId: epicRun.runId,
      seq: 2,
      eventKind: "tool_use",
      toolName: "studio_create_subtask",
      toolCallId: "tc-1",
      ts: Date.now(),
    });
    runnerWs.send({
      type: "transcript.delta",
      runId: epicRun.runId,
      seq: 3,
      eventKind: "turn_done",
      ts: Date.now(),
    });

    // Wait briefly for immediate flushes
    await new Promise((r) => setTimeout(r, 40));
    const { body: msgPage } = await apiJson<{
      items: Array<{ msgType: string; bodyMd: string }>;
    }>(httpBase, cookie, `/api/tasks/${epicBody.task.id}/messages?kind=task_session`);
    expect(msgPage.items.map((m) => m.msgType)).toEqual(["chat", "tool_event"]);
    expect(msgPage.items[0]!.bodyMd).toBe("Hello world");

    // Lead creates 1 subtask via MCP & hands off to children
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "sub-1",
      runId: epicRun.runId,
      taskToken: epicRun.taskToken,
      toolName: "studio_create_subtask",
      args: {
        title: "Subtask 1",
        taskType: "code",
        assigneeMemberId: dev1Id,
        requiredLocks: ["project:excel-config"],
      },
    });
    const subRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "sub-1",
    );
    expect(subRes.ok).toBe(true);
    const subTaskId = (subRes.result as { taskId: string }).taskId;

    const subRun = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === subTaskId,
    );
    runnerWs.send({
      type: "run.started",
      runId: subRun.runId,
      pid: 8101,
      ts: Date.now(),
    });

    // Create a second task requiring the SAME static lock -> must wait in waiting_lock until Subtask 1 completes
    const { body: t2Body } = await apiJson<{
      task: { id: string; status: string };
    }>(httpBase, cookie, `/api/projects/${projectId}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: "Waiting Static Lock Task",
        taskType: "config",
        assigneeMemberId: dev2Id,
        creatorMemberId: producerMemberId,
        requiredLocks: ["project:excel-config"],
      }),
    });
    expect(t2Body.task.status).toBe("queued");

    // Lead hands off Epic -> Epic stays in_progress
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "handoff-1",
      runId: epicRun.runId,
      taskToken: epicRun.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Split complete", handoffToChildren: true },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "handoff-1",
    );

    // Heartbeat with active run
    runnerWs.send({
      type: "runner.heartbeat",
      activeRunIds: [subRun.runId],
      heldLeaseTokens: [],
      ts: Date.now(),
    });

    // Complete Subtask 1 -> (a) releases static lock so Task 2 receives run.start, AND (b) triggers onEpicNeedsFinalGate
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "done-sub-1",
      runId: subRun.runId,
      taskToken: subRun.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Subtask 1 done" },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "done-sub-1",
    );

    const t2Start = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t2Body.task.id,
    );
    expect(t2Start.taskId).toBe(t2Body.task.id);

    const finalGateEv = await webWs.waitFor(
      (ev) => ev.type === "gate.updated" && ev.taskId === epicBody.task.id,
    );
    expect(finalGateEv.type).toBe("gate.updated");

    // 2. Test run.exited(0) -> waiting_input & git.merge_result conflict -> spec_conflict blocker
    runnerWs.send({
      type: "run.started",
      runId: t2Start.runId,
      pid: 8102,
      ts: Date.now(),
    });
    runnerWs.send({
      type: "run.exited",
      runId: t2Start.runId,
      exitCode: 0,
      ts: Date.now(),
    });
    await webWs.waitFor(
      (ev) =>
        ev.type === "run.updated" &&
        ev.runId === t2Start.runId &&
        ev.status === "waiting_input",
    );

    runnerWs.send({
      type: "git.merge_result",
      requestId: "merge-1",
      projectId,
      taskId: t2Body.task.id,
      ok: false,
      conflictingFiles: ["Assets/Frost.cs"],
      error: "Merge conflict",
    });
    const conflictEv = await webWs.waitFor(
      (ev) =>
        ev.type === "blocker.updated" &&
        ev.taskId === t2Body.task.id &&
        ev.category === "spec_conflict",
    );
    expect(conflictEv.type).toBe("blocker.updated");
  });

  it("rejects cross-runner ownership spoofing on WS lifecycle, transcript, and git frames", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "ownership-proj",
          name: "Ownership Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Owned Dev",
          roleProfileId: devRole.id,
        }),
      },
    );
    const devId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: devId, enabled: true }),
    });

    const { body: tokA } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "Runner-A" }) },
    );
    const { body: tokB } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "Runner-B" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerA = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokA.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    const runnerB = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokB.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    // Runner A registers on projectId first (primary); Runner B registers without owning taskA
    runnerA.send({
      type: "runner.register",
      name: "Runner-A",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      bindings: [{ projectId, localPath: "/tmp/own-a", accessible: true }],
    });
    await webWs.waitFor((ev) => ev.type === "runner.updated" && ev.status === "online");

    runnerB.send({
      type: "runner.register",
      name: "Runner-B",
      os: "linux",
      arch: "x64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      bindings: [],
    });
    await new Promise((r) => setTimeout(r, 30));

    // Task A starts on Runner A (Runner B is not bound to projectId)
    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Runner A Exclusive Task",
          taskType: "code",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const runStartA = await runnerA.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === taskBody.task.id,
    );
    runnerA.send({
      type: "run.started",
      runId: runStartA.runId,
      pid: 9101,
      ts: Date.now(),
    });
    await webWs.waitFor(
      (ev) =>
        ev.type === "run.updated" &&
        ev.runId === runStartA.runId &&
        ev.status === "running",
    );

    // Runner B attempts to spoof run.started, transcript.delta, run.exited, run.failed, git.sync_result, git.merge_result
    runnerB.send({
      type: "run.started",
      runId: runStartA.runId,
      pid: 99999,
      externalSessionId: "hijacked-sess",
      ts: Date.now(),
    });
    runnerB.send({
      type: "transcript.delta",
      runId: runStartA.runId,
      seq: 0,
      eventKind: "assistant_delta",
      text: "SPOOFED_DELTA",
      ts: Date.now(),
    });
    runnerB.send({
      type: "run.exited",
      runId: runStartA.runId,
      exitCode: 1,
      ts: Date.now(),
    });
    runnerB.send({
      type: "run.failed",
      runId: runStartA.runId,
      reason: "spoofed failure",
      ts: Date.now(),
    });
    runnerB.send({
      type: "git.sync_result",
      requestId: "spoof-git-sync",
      projectId,
      taskId: taskBody.task.id,
      ok: false,
      error: "spoofed dirty tree",
    });
    runnerB.send({
      type: "git.merge_result",
      requestId: "spoof-git-merge",
      projectId,
      taskId: taskBody.task.id,
      ok: false,
      conflictingFiles: ["spoof.cs"],
      error: "spoofed conflict",
    });

    await new Promise((r) => setTimeout(r, 80));
    await server.transcriptCoalescer.flushAll();

    // Verify zero impact on Runner A's run, task, transcript, or blockers
    const { body: detailBody } = await apiJson<{
      task: { status: string };
      runs: Array<{ id: string; status: string; pid: number | null; externalSessionId: string | null }>;
      blockers: Array<{ id: string }>;
    }>(httpBase, cookie, `/api/tasks/${taskBody.task.id}`);
    expect(detailBody.task.status).toBe("in_progress");
    expect(detailBody.runs[0]!.status).toBe("running");
    expect(detailBody.runs[0]!.pid).toBe(9101);
    expect(detailBody.runs[0]!.externalSessionId).toBeNull();
    expect(detailBody.blockers).toHaveLength(0);

    const { body: msgsBody } = await apiJson<{ items: Array<{ bodyMd: string }> }>(
      httpBase,
      cookie,
      `/api/tasks/${taskBody.task.id}/messages?kind=task_session`,
    );
    expect(msgsBody.items).toHaveLength(0);
    expect(
      webWs.messages.some(
        (m) => m.type === "transcript.delta" && m.text === "SPOOFED_DELTA",
      ),
    ).toBe(false);

    // Abruptly reset Runner B socket (exercises WS error/close resilience without crashing server)
    runnerB.ws.terminate();
    await new Promise((r) => setTimeout(r, 40));

    // Legitimate Runner A can still complete its run normally
    runnerA.send({
      type: "mcp.invoke",
      requestId: "legit-complete",
      runId: runStartA.runId,
      taskToken: runStartA.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Legitimately finished" },
    });
    const completeRes = await runnerA.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "legit-complete",
    );
    expect(completeRes.ok).toBe(true);
  });

  it("preserves offline waiting runs & held locks across >90s sleep and delivers fresh tokens upon runner reconnect", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "offline-wake-proj",
          name: "Offline Wake Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const makeDev = async (name: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "agent",
            displayName: name,
            roleProfileId: devRole.id,
          }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const dev1 = await makeDev("Wake Dev 1");
    const dev2 = await makeDev("Wake Dev 2");
    const dev3 = await makeDev("Wake Dev 3");

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "SleepRunner" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWs1 = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    const registerRunner = (ws: JsonWsClient<ServerToRunnerMessage>) => {
      ws.send({
        type: "runner.register",
        name: "SleepRunner",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["opencode2"],
        capabilities: [],
        maxConcurrentRuns: 6,
        bindings: [{ projectId, localPath: "/tmp/sleep", accessible: true }],
      });
    };

    registerRunner(runnerWs1);
    const onlineEv = await webWs.waitFor(
      (ev): ev is Extract<ServerToWebEvent, { type: "runner.updated" }> =>
        ev.type === "runner.updated" && ev.status === "online",
    );
    const runnerId = onlineEv.runnerId;

    const createAndStartTask = async (title: string, assigneeMemberId: string, sess: string) => {
      const { body: tBody } = await apiJson<{ task: { id: string } }>(
        httpBase,
        cookie,
        `/api/projects/${projectId}/tasks`,
        {
          method: "POST",
          body: JSON.stringify({
            title,
            taskType: "code",
            assigneeMemberId,
            creatorMemberId: producerMemberId,
          }),
        },
      );
      const start = await runnerWs1.waitFor(
        (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
          m.type === "run.start" && m.taskId === tBody.task.id,
      );
      runnerWs1.send({
        type: "run.started",
        runId: start.runId,
        pid: 12000 + Math.floor(Math.random() * 1000),
        externalSessionId: sess,
        ts: Date.now(),
      });
      await webWs.waitFor(
        (ev) =>
          ev.type === "run.updated" &&
          ev.runId === start.runId &&
          ev.status === "running",
      );
      return { taskId: tBody.task.id, start };
    };

    // Task 1: waiting_input (exited 0) + holds project:unity-editor lock
    const t1 = await createAndStartTask("Wait Input Task", dev1, "sess-wake-1");
    runnerWs1.send({
      type: "mcp.invoke",
      requestId: "lock-hold-1",
      runId: t1.start.runId,
      taskToken: t1.start.taskToken,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "unity-editor" },
    });
    const lockRes = await runnerWs1.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "lock-hold-1",
    );
    expect(lockRes.ok).toBe(true);

    runnerWs1.send({
      type: "run.exited",
      runId: t1.start.runId,
      exitCode: 0,
      ts: Date.now(),
    });
    await webWs.waitFor(
      (ev) =>
        ev.type === "run.updated" &&
        ev.runId === t1.start.runId &&
        ev.status === "waiting_input",
    );

    // Task 2: paused_gate (resume_task)
    const t2 = await createAndStartTask("Paused Gate Task", dev2, "sess-wake-2");
    runnerWs1.send({
      type: "mcp.invoke",
      requestId: "gate-wake-req",
      runId: t2.start.runId,
      taskToken: t2.start.taskToken,
      toolName: "studio_request_gate",
      args: {
        gateType: "interactive_review",
        onApprove: "resume_task",
        title: "Offline gate",
        summaryMd: "Check while runner asleep",
        artifactIds: [],
      },
    });
    const gateRes = await runnerWs1.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "gate-wake-req",
    );
    const gateId = (gateRes.result as { gateId: string }).gateId;

    // Task 3: waiting_reply (question to human producer)
    const t3 = await createAndStartTask("Waiting Reply Task", dev3, "sess-wake-3");
    runnerWs1.send({
      type: "mcp.invoke",
      requestId: "ask-human-req",
      runId: t3.start.runId,
      taskToken: t3.start.taskToken,
      toolName: "studio_ask_member",
      args: {
        targetMemberId: producerMemberId,
        subject: "Offline question",
        questionMd: "Proceed with option A?",
        blocking: true,
      },
    });
    const askRes = await runnerWs1.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "ask-human-req",
    );
    const questionMsgId = (askRes.result as { messageId: string }).messageId;

    // Runner disconnects (workstation sleeps)
    await runnerWs1.close();
    await webWs.waitFor(
      (ev) =>
        ev.type === "runner.updated" &&
        ev.runnerId === runnerId &&
        ev.status === "offline",
    );

    // While offline, producer wakes all 3 via chat, gate approval, and question reply
    const { body: chatOffline } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
    }>(httpBase, cookie, `/api/tasks/${t1.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({
        messageMd: "Wake up chat while offline",
        mode: "interrupt",
      }),
    });
    expect(chatOffline.ok).toBe(true);
    expect(chatOffline.delivered).toBe(false);
    expect(chatOffline.queuedOffline).toBe(true);

    const { status: gateDecideStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${gateId}/decide`,
      {
        method: "POST",
        body: JSON.stringify({ decision: "approved", comment: "Go ahead offline" }),
      },
    );
    expect(gateDecideStatus).toBe(200);

    const { status: replyStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/messages/${questionMsgId}/reply`,
      {
        method: "POST",
        body: JSON.stringify({ replyMd: "Yes, use option A" }),
      },
    );
    expect(replyStatus).toBe(200);

    // Verify all 3 runs stay in their non-running waiting states while offline
    const checkRunStatus = (runId: string) =>
      (
        server.db
          .prepare("SELECT status FROM task_runs WHERE id = ?")
          .get(runId) as { status: string }
      ).status;
    expect(checkRunStatus(t1.start.runId)).toBe("waiting_input");
    expect(checkRunStatus(t2.start.runId)).toBe("paused_gate");
    expect(checkRunStatus(t3.start.runId)).toBe("waiting_reply");

    // Advance periodic sweep past 90s offline -> waiting runs must NOT become lost or blocked!
    server.wsHub.runPeriodicSweep(Date.now() + 95_000);
    expect(checkRunStatus(t1.start.runId)).toBe("waiting_input");
    expect(checkRunStatus(t2.start.runId)).toBe("paused_gate");
    expect(checkRunStatus(t3.start.runId)).toBe("waiting_reply");

    // Now test reconnect lock preservation near 90s threshold:
    // Re-seed lock (since >90s sweep reclaimed old lock while asleep) and simulate disconnect at -85s -> reconnect -> sweep at +6s
    const runnerWs2 = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    registerRunner(runnerWs2);

    // All 3 queued wakeups must arrive with fresh taskTokens & externalSessionIds, and transition runs to running!
    const wake1 = await runnerWs2.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" && m.runId === t1.start.runId,
    );
    const wake2 = await runnerWs2.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" && m.runId === t2.start.runId,
    );
    const wake3 = await runnerWs2.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" && m.runId === t3.start.runId,
    );

    expect(wake1.mode).toBe("interrupt");
    expect(wake1.externalSessionId).toBe("sess-wake-1");
    expect(wake1.taskToken).toBeTruthy();
    expect(wake2.externalSessionId).toBe("sess-wake-2");
    expect(wake2.taskToken).toBeTruthy();
    expect(wake3.externalSessionId).toBe("sess-wake-3");
    expect(wake3.taskToken).toBeTruthy();

    expect(checkRunStatus(t1.start.runId)).toBe("running");
    expect(checkRunStatus(t2.start.runId)).toBe("running");
    expect(checkRunStatus(t3.start.runId)).toBe("running");

    // Delivered fresh token must work immediately in mcp.invoke (NOT revoked as lost!)
    runnerWs2.send({
      type: "mcp.invoke",
      requestId: "wake-ctx-check",
      runId: t1.start.runId,
      taskToken: wake1.taskToken!,
      toolName: "studio_get_task_context",
      args: {},
    });
    const wakeCtxRes = await runnerWs2.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "wake-ctx-check",
    );
    expect(wakeCtxRes.ok).toBe(true);

    // Re-acquire lock on runnerWs2, simulate disconnect 85s ago, reconnect at 85s, sweep at +6s (91s since disconnect) BEFORE any heartbeat!
    runnerWs2.send({
      type: "mcp.invoke",
      requestId: "lock-reacq",
      runId: t1.start.runId,
      taskToken: wake1.taskToken!,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "unity-editor" },
    });
    const reacqRes = await runnerWs2.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "lock-reacq",
    );
    expect(reacqRes.ok).toBe(true);

    // Put run1 in waiting_input so run itself isn't reaped, then disconnect & backdate disconnectedAt + acquired_at
    runnerWs2.send({
      type: "run.exited",
      runId: t1.start.runId,
      exitCode: 0,
      ts: Date.now(),
    });
    await webWs.waitFor(
      (ev) =>
        ev.type === "run.updated" &&
        ev.runId === t1.start.runId &&
        ev.status === "waiting_input",
    );

    const eightyFiveSecAgo = Date.now() - 85_000;
    server.db
      .prepare("UPDATE resource_locks SET acquired_at = ? WHERE holder_run_id = ?")
      .run(eightyFiveSecAgo, t1.start.runId);

    const offlineCursor2 = webWs.messages.length;
    await runnerWs2.close();
    await webWs.waitFor(
      (ev) =>
        ev.type === "runner.updated" &&
        ev.runnerId === runnerId &&
        ev.status === "offline",
      5000,
      offlineCursor2,
    );

    // Backdate runner_disconnect timestamp in lock_service by replaying disconnect at eightyFiveSecAgo
    const lockSvc = (server.wsHub as unknown as {
      deps: { lockService: { handleRunnerDisconnect: (id: string, ts: number) => void; disconnectedAtByRunner: Map<string, number> } };
    }).deps.lockService;
    lockSvc.disconnectedAtByRunner.set(runnerId, eightyFiveSecAgo);

    // Reconnect at 85s BEFORE 90s expires, without sending runner.heartbeat
    const onlineCursor3 = webWs.messages.length;
    const runnerWs3 = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    registerRunner(runnerWs3);
    await webWs.waitFor(
      (ev) =>
        ev.type === "runner.updated" &&
        ev.runnerId === runnerId &&
        ev.status === "online",
      5000,
      onlineCursor3,
    );

    // Sweep at +6s (91s after disconnect) -> held lock must STILL remain intact!
    server.wsHub.runPeriodicSweep(Date.now() + 6_000);
    const { body: locksAfterReconnect } = await apiJson<{
      locks: Array<{ holderRunId: string }>;
    }>(httpBase, cookie, `/api/locks?runnerId=${encodeURIComponent(runnerId)}`);
    expect(locksAfterReconnect.locks.some((l) => l.holderRunId === t1.start.runId)).toBe(true);
    expect(
      runnerWs3.messages.some((m) => m.type === "lock.revoked"),
    ).toBe(false);
  });
});

describe("Final branch review integration regressions: WS hardening, artifact uploads, cache eviction, and Epic rollups", () => {
  it("survives malformed WS upgrade URL with 400, disconnects active WS on runner token DELETE, and rejects unregistered token artifact upload", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    // 1) Malformed WS upgrade URL -> HTTP/1.1 400 Bad Request, server stays healthy
    const port = Number(new URL(httpBase).port);
    const rawUpgradeResponse = await new Promise<string>((resolve, reject) => {
      const sock = net.connect(port, "127.0.0.1");
      const chunks: Buffer[] = [];
      sock.setTimeout(3000);
      sock.on("connect", () => {
        sock.write(
          "GET http://[::1 HTTP/1.1\r\n" +
            `Host: 127.0.0.1:${port}\r\n` +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
            "Sec-WebSocket-Version: 13\r\n\r\n",
        );
      });
      sock.on("data", (chunk) =>
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk),
      );
      sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      sock.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
      sock.on("error", reject);
    });
    expect(rawUpgradeResponse).toContain("HTTP/1.1 400 Bad Request");
    expect(rawUpgradeResponse).toContain("INVALID_REQUEST");

    const healthRes = await fetch(`${httpBase}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ status: "ok" });

    // 2) Runner token DELETE immediately closes active registered & unregistered /ws/runner connections
    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "ws-revoke-proj",
          name: "WS Revoke Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Revoke Dev",
          roleProfileId: devRole.id,
        }),
      },
    );
    const memberId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId, enabled: true }),
    });

    const { body: tokA } = await apiJson<{ id: string; plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "RunnerA" }) },
    );
    const { body: tokB } = await apiJson<{ id: string; plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "RunnerB-Unreg" }) },
    );
    const { body: tokUnreg } = await apiJson<{ id: string; plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "UnusedToken" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWsA = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokA.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    const runnerWsB = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokB.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );

    runnerWsA.send({
      type: "runner.register",
      name: "RunnerA",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 2,
      bindings: [{ projectId, localPath: "/tmp/ws-revoke", accessible: true }],
    });
    const onlineEv = await webWs.waitFor(
      (ev): ev is Extract<ServerToWebEvent, { type: "runner.updated" }> =>
        ev.type === "runner.updated" && ev.status === "online",
    );

    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Token mismatch upload task",
          taskType: "code",
          assigneeMemberId: memberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const runStart = await runnerWsA.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === taskBody.task.id,
    );

    // 3) Unregistered runner token cannot upload artifacts for RunnerA's run -> 403 RUNNER_MISMATCH
    const unregForm = new FormData();
    unregForm.append("kind", "markdown");
    unregForm.append("name", "spoof.md");
    unregForm.append(
      "file",
      new Blob(["spoof"], { type: "text/markdown" }),
      "spoof.md",
    );
    const unregUploadRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokUnreg.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: unregForm,
    });
    expect(unregUploadRes.status).toBe(403);
    expect(await unregUploadRes.json()).toMatchObject({ error: "RUNNER_MISMATCH" });

    const closePromiseA = new Promise<number>((resolve) => {
      runnerWsA.ws.once("close", (code) => resolve(code));
    });
    const closePromiseB = new Promise<number>((resolve) => {
      runnerWsB.ws.once("close", (code) => resolve(code));
    });

    const delA = await apiJson<{ ok: boolean }>(
      httpBase,
      cookie,
      `/api/runner-tokens/${tokA.id}`,
      { method: "DELETE" },
    );
    expect(delA.status).toBe(200);
    const delB = await apiJson<{ ok: boolean }>(
      httpBase,
      cookie,
      `/api/runner-tokens/${tokB.id}`,
      { method: "DELETE" },
    );
    expect(delB.status).toBe(200);

    expect(await closePromiseA).toBe(1008);
    expect(await closePromiseB).toBe(1008);
    await webWs.waitFor(
      (ev) =>
        ev.type === "runner.updated" &&
        ev.runnerId === onlineEv.runnerId &&
        ev.status === "offline",
    );

    // Keep server reference verified alive
    expect(server.db.open).toBe(true);
  });

  it("handles Chinese artifact download headers, truncated upload 413 cleanup, and nested-first html_bundle serving", async () => {
    const { server, dataDir, httpBase, wsBase } = await startTestServer({
      STUDIO_MAX_ARTIFACT_UPLOAD_BYTES: "512",
    });
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "artifact-edge-proj",
          name: "Artifact Edge Project",
          engineType: "web",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Bundle Dev",
          roleProfileId: devRole.id,
        }),
      },
    );
    const memberId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "BundleRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "BundleRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 2,
      bindings: [{ projectId, localPath: "/tmp/art-edge", accessible: true }],
    });

    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Upload Chinese and nested html_bundle",
          taskType: "code",
          assigneeMemberId: memberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const runStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === taskBody.task.id,
    );

    // 1) Chinese filename download succeeds 200 with pure ASCII filename + UTF-8 filename*
    const chineseName = "关卡设计文档.md";
    const zhForm = new FormData();
    zhForm.append("kind", "markdown");
    zhForm.append("name", chineseName);
    zhForm.append("fileName", chineseName);
    zhForm.append(
      "file",
      new Blob(["# 关卡设计\n内容"], { type: "text/markdown" }),
      chineseName,
    );
    const zhRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: zhForm,
    });
    expect(zhRes.status).toBe(201);
    const zhArtifact = (await zhRes.json()) as { artifact: { id: string } };

    for (const suffix of ["file", "raw"]) {
      const dl = await fetch(
        `${httpBase}/api/artifacts/${zhArtifact.artifact.id}/${suffix}`,
        { headers: { cookie } },
      );
      expect(dl.status).toBe(200);
      const disp = dl.headers.get("content-disposition")!;
      expect(disp).toContain(`filename*=UTF-8''${encodeURIComponent(chineseName)}`);
      const asciiMatch = disp.match(/filename="([^"]*)"/);
      expect(asciiMatch?.[1]).toBe("______.md");
      expect(await dl.text()).toBe("# 关卡设计\n内容");
    }

    // 2) Truncated single-file upload returns 413 and cleans up disk + DB
    const oversizedBuf = Buffer.alloc(1024, 0x61);
    const truncSingleForm = new FormData();
    truncSingleForm.append("kind", "file");
    truncSingleForm.append("name", "too-big.bin");
    truncSingleForm.append("fileName", "too-big.bin");
    truncSingleForm.append("file", new Blob([oversizedBuf]), "too-big.bin");
    const truncSingleRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: truncSingleForm,
    });
    expect(truncSingleRes.status).toBe(413);
    expect(await truncSingleRes.json()).toMatchObject({ error: "PAYLOAD_TOO_LARGE" });

    // 3) Truncated 2nd file in multi-file html_bundle returns 413 and cleans up 1st file + DB row
    const truncMultiForm = new FormData();
    truncMultiForm.append("kind", "html_bundle");
    truncMultiForm.append("name", "truncated-bundle");
    truncMultiForm.append("entryFile", "index.html");
    truncMultiForm.append(
      "file",
      new Blob(["<html>ok</html>"], { type: "text/html" }),
      "index.html",
    );
    truncMultiForm.append(
      "file",
      new Blob([oversizedBuf], { type: "application/javascript" }),
      "assets/huge.js",
    );
    const truncMultiRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: truncMultiForm,
    });
    expect(truncMultiRes.status).toBe(413);

    const dbArtifactsAfterTrunc = server.db
      .prepare("SELECT id FROM artifacts WHERE task_id = ?")
      .all(taskBody.task.id) as Array<{ id: string }>;
    expect(dbArtifactsAfterTrunc).toEqual([{ id: zhArtifact.artifact.id }]);
    const taskArtifactSubdirs = fs.readdirSync(
      path.join(dataDir, "artifacts", projectId, taskBody.task.id),
    );
    expect(taskArtifactSubdirs).toEqual([zhArtifact.artifact.id]);

    // 4) Nested-first html_bundle (assets/app.js first, pages/index.html second, entryFile=pages/index.html)
    const nestedForm = new FormData();
    nestedForm.append("kind", "html_bundle");
    nestedForm.append("name", "nested-bundle");
    nestedForm.append("entryFile", "pages/index.html");
    nestedForm.append(
      "file",
      new Blob(["console.log('nested-ok');"], { type: "application/javascript" }),
      "assets/app.js",
    );
    nestedForm.append(
      "file",
      new Blob(["<!doctype html><html><body>Nested Entry</body></html>"], {
        type: "text/html",
      }),
      "pages/index.html",
    );
    const nestedRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: nestedForm,
    });
    expect(nestedRes.status).toBe(201);
    const nestedArtifact = (await nestedRes.json()) as { artifact: { id: string } };

    const defaultEntryRes = await fetch(
      `${httpBase}/sandbox/artifacts/${nestedArtifact.artifact.id}`,
    );
    expect(defaultEntryRes.status).toBe(200);
    expect(defaultEntryRes.headers.get("content-type")).toContain("text/html");
    expect(await defaultEntryRes.text()).toContain("Nested Entry");

    const explicitPageRes = await fetch(
      `${httpBase}/sandbox/artifacts/${nestedArtifact.artifact.id}/pages/index.html`,
    );
    expect(explicitPageRes.status).toBe(200);
    expect(await explicitPageRes.text()).toContain("Nested Entry");

    const assetRes = await fetch(
      `${httpBase}/sandbox/artifacts/${nestedArtifact.artifact.id}/assets/app.js`,
    );
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toContain("javascript");
    expect(await assetRes.text()).toBe("console.log('nested-ok');");
  });

  it("evicts transcript/runMeta caches on cancel & completion, flushes on cancel, clears inbox, and handles 3-level Epic rollup without duplicate gate.updated", async () => {
    const baseMs = Date.now();
    const { server, httpBase, wsBase } = await startTestServer({
      STUDIO_TASK_TOKEN_TTL_SEC: String(48 * 3600),
    });
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    // 1) Verify TranscriptCoalescer stopped guard
    const tempCoalescer = new TranscriptCoalescer(server.db, 500);
    await tempCoalescer.stop();
    tempCoalescer.pushDelta({
      runId: "stopped-run-1",
      seq: 0,
      eventKind: "assistant_delta",
      text: "should-be-ignored",
      ts: Date.now(),
    });
    expect(tempCoalescer.hasRunState("stopped-run-1")).toBe(false);

    // Setup project, roles, members, runner
    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "rollup-cache-proj",
          name: "Rollup & Cache Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const orchRole = rolesBody.roles.find((r) => r.slug === "producer-orchestrator")!;
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const makeMember = async (name: string, roleProfileId: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({ kind: "agent", displayName: name, roleProfileId }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const orchId = await makeMember("Orch3L-Int", orchRole.id);
    const devId = await makeMember("Dev3L-Int", devRole.id);

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "RollupRunner" }) },
    );

    const webWs = await openWs<ServerToWebEvent>(
      `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`,
      { cookie },
      (raw) => ServerToWebEventSchema.parse(raw),
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "RollupRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["antigravity", "opencode2"],
      capabilities: [],
      maxConcurrentRuns: 5,
      bindings: [{ projectId, localPath: "/tmp/rollup-int", accessible: true }],
    });
    await webWs.waitFor((ev) => ev.type === "runner.updated" && ev.status === "online");

    // 2) Cancel task flushes buffered deltas, evicts TranscriptCoalescer + runMetaCache, clears Inbox blocker/gate, and broadcasts updates
    const { body: cancelTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Task to cancel with deltas and blocker",
          taskType: "code",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const cancelStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === cancelTaskBody.task.id,
    );

    runnerWs.send({
      type: "transcript.delta",
      runId: cancelStart.runId,
      seq: 0,
      eventKind: "assistant_delta",
      text: "Buffered before cancel",
      ts: Date.now(),
    });
    await webWs.waitFor(
      (ev) => ev.type === "transcript.delta" && ev.runId === cancelStart.runId,
    );
    expect(server.transcriptCoalescer.hasRunState(cancelStart.runId)).toBe(true);
    expect(server.wsHub.hasCachedRunMeta(cancelStart.runId)).toBe(true);

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "blk-cancel-1",
      runId: cancelStart.runId,
      taskToken: cancelStart.taskToken,
      toolName: "studio_report_blocker",
      args: {
        category: "missing_asset",
        title: "Need cancel cleanup",
        detailMd: "Blocked before cancel",
      },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "blk-cancel-1",
    );

    const { status: cancelStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/tasks/${cancelTaskBody.task.id}/cancel`,
      { method: "POST" },
    );
    expect(cancelStatus).toBe(200);

    // Buffered delta flushed immediately & caches evicted (while writesByRun preserves metric)
    expect(server.transcriptCoalescer.hasRunState(cancelStart.runId)).toBe(false);
    expect(server.wsHub.hasCachedRunMeta(cancelStart.runId)).toBe(false);
    expect(server.transcriptCoalescer.writesByRun.get(cancelStart.runId)).toBeGreaterThanOrEqual(1);

    const { body: msgsAfterCancel } = await apiJson<{
      items: Array<{ bodyMd: string; msgType: string }>;
    }>(httpBase, cookie, `/api/tasks/${cancelTaskBody.task.id}/messages?kind=task_session`);
    expect(
      msgsAfterCancel.items.some((m) => m.bodyMd.includes("Buffered before cancel")),
    ).toBe(true);

    // Inbox cleared and blocker.updated(resolved) broadcast
    await webWs.waitFor(
      (ev) =>
        ev.type === "blocker.updated" &&
        ev.taskId === cancelTaskBody.task.id &&
        ev.status === "resolved",
    );
    const { body: inboxAfterCancel } = await apiJson<{
      blockers: Array<{ taskId: string }>;
      gates: Array<{ taskId: string }>;
    }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
    expect(inboxAfterCancel.blockers).toHaveLength(0);

    // Verify 48h revocation TTL from STUDIO_TASK_TOKEN_TTL_SEC via buildServer revocationSet
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => baseMs + 36 * 3600 * 1000);
    try {
      const ctxRevocationSet = (
        server.wsHub as unknown as {
          deps: { revocationSet: import("../src/auth/tokens.js").TaskTokenRevocationSet };
        }
      ).deps.revocationSet;
      expect(ctxRevocationSet.isRevoked(cancelStart.runId)).toBe(true);
      expect(() =>
        verifyTaskToken(
          cancelStart.taskToken,
          "integration-hmac-secret-0123456789abcdef",
          ctxRevocationSet,
        ),
      ).toThrow();
    } finally {
      nowSpy.mockRestore();
    }

    // 3) 3-level Epic rollup (Epic[requireFinalGate=true] -> Feature[requireFinalGate=false] -> Subtask) via POST /api/gates/:id/decide
    const { body: epicBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Top 3L Epic",
          taskType: "epic",
          assigneeMemberId: orchId,
          creatorMemberId: producerMemberId,
          reviewerMemberId: producerMemberId,
          requireFinalGate: true,
        }),
      },
    );
    const epicStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === epicBody.task.id,
    );

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "create-feature-1",
      runId: epicStart.runId,
      taskToken: epicStart.taskToken,
      toolName: "studio_create_subtask",
      args: {
        title: "Mid Feature",
        taskType: "code",
        assigneeMemberId: orchId,
        requireFinalGate: false,
      },
    });
    const featCreateRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "create-feature-1",
    );
    const featureId = (featCreateRes.result as { taskId: string }).taskId;

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "handoff-epic-1",
      runId: epicStart.runId,
      taskToken: epicStart.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Delegated to feature", handoffToChildren: true },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "handoff-epic-1",
    );
    expect(server.wsHub.hasCachedRunMeta(epicStart.runId)).toBe(false);

    const featureStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === featureId,
    );
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "create-leaf-1",
      runId: featureStart.runId,
      taskToken: featureStart.taskToken,
      toolName: "studio_create_subtask",
      args: {
        title: "Leaf Gated Subtask",
        taskType: "code",
        assigneeMemberId: devId,
      },
    });
    const leafCreateRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "create-leaf-1",
    );
    const leafId = (leafCreateRes.result as { taskId: string }).taskId;

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "handoff-feat-1",
      runId: featureStart.runId,
      taskToken: featureStart.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Delegated to leaf", handoffToChildren: true },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "handoff-feat-1",
    );

    const leafStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === leafId,
    );

    // Upload artifact on leaf task
    const artForm = new FormData();
    artForm.append("kind", "markdown");
    artForm.append("name", "leaf-report.md");
    artForm.append(
      "file",
      new Blob(["# Leaf Report"], { type: "text/markdown" }),
      "leaf-report.md",
    );
    const artUploadRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": leafStart.taskToken,
      },
      body: artForm,
    });
    expect(artUploadRes.status).toBe(201);
    const leafArtifactId = ((await artUploadRes.json()) as { artifact: { id: string } })
      .artifact.id;

    runnerWs.send({
      type: "mcp.invoke",
      requestId: "leaf-gate-req",
      runId: leafStart.runId,
      taskToken: leafStart.taskToken,
      toolName: "studio_request_gate",
      args: {
        gateType: "design_approval",
        onApprove: "complete_task",
        title: "Leaf Signoff",
        summaryMd: "Approve leaf",
        artifactIds: [leafArtifactId],
      },
    });
    const leafGateRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "leaf-gate-req",
    );
    const leafGateId = (leafGateRes.result as { gateId: string }).gateId;

    const wsCursorBeforeDecide = webWs.messages.length;
    const { status: decideStatus, body: decideBody } = await apiJson<{
      createdFinalGate: { id: string; taskId: string; artifactIds: string[] } | null;
    }>(httpBase, cookie, `/api/gates/${leafGateId}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision: "approved", comment: "LGTM" }),
    });
    expect(decideStatus).toBe(200);
    expect(decideBody.createdFinalGate).not.toBeNull();
    expect(decideBody.createdFinalGate!.taskId).toBe(epicBody.task.id);
    expect(decideBody.createdFinalGate!.artifactIds).toEqual([leafArtifactId]);

    await webWs.waitFor(
      (ev) =>
        ev.type === "task.updated" &&
        ev.taskId === featureId &&
        ev.status === "done",
      5000,
      wsCursorBeforeDecide,
    );
    await webWs.waitFor(
      (ev) =>
        ev.type === "task.updated" &&
        ev.taskId === epicBody.task.id &&
        ev.status === "in_review",
      5000,
      wsCursorBeforeDecide,
    );

    const finalGateId = decideBody.createdFinalGate!.id;
    const gateEventsAfterDecide = webWs.messages
      .slice(wsCursorBeforeDecide)
      .filter(
        (ev): ev is Extract<ServerToWebEvent, { type: "gate.updated" }> =>
          ev.type === "gate.updated" && ev.gateId === finalGateId,
      );
    expect(gateEventsAfterDecide).toHaveLength(1);
    expect(server.wsHub.hasCachedRunMeta(leafStart.runId)).toBe(false);
  });
});

describe("Plan 3 Step 7: DAG edges, global chats aggregation, <24h chat follow-up, multipart limit bump, and static PWA serving", () => {
  it("returns scoped tasks & dependency edges on GET /api/projects/:projectId/dag and 404 for unknown project", async () => {
    const { httpBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projABody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "dag-proj-a",
          name: "DAG Project A",
          engineType: "unity",
        }),
      },
    );
    const { body: projBBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "dag-proj-b",
          name: "DAG Project B",
          engineType: "web",
        }),
      },
    );
    const projAId = projABody.project.id;
    const projBId = projBBody.project.id;

    // Create 3 tasks in Project A (t1 -> t2 -> t3) and 2 tasks in Project B (b1 -> b2)
    const createTask = async (projectId: string, title: string, status?: string) => {
      const { status: st, body } = await apiJson<{ task: { id: string } }>(
        httpBase,
        cookie,
        `/api/projects/${projectId}/tasks`,
        {
          method: "POST",
          body: JSON.stringify({
            title,
            taskType: "code",
            creatorMemberId: producerMemberId,
            ...(status ? { status } : {}),
          }),
        },
      );
      expect(st).toBe(201);
      return body.task.id;
    };

    const a1 = await createTask(projAId, "Task A1");
    const a2 = await createTask(projAId, "Task A2", "backlog");
    const a3 = await createTask(projAId, "Task A3", "backlog");
    const b1 = await createTask(projBId, "Task B1");
    const b2 = await createTask(projBId, "Task B2", "backlog");

    await apiJson(httpBase, cookie, `/api/tasks/${a2}/dependencies`, {
      method: "POST",
      body: JSON.stringify({ dependsOnTaskId: a1, condition: "done" }),
    });
    await apiJson(httpBase, cookie, `/api/tasks/${a3}/dependencies`, {
      method: "POST",
      body: JSON.stringify({ dependsOnTaskId: a2, condition: "artifact_ready" }),
    });
    await apiJson(httpBase, cookie, `/api/tasks/${b2}/dependencies`, {
      method: "POST",
      body: JSON.stringify({ dependsOnTaskId: b1, condition: "done" }),
    });

    const missingRes = await fetch(`${httpBase}/api/projects/non-existent-proj/dag`, {
      headers: { cookie },
    });
    expect(missingRes.status).toBe(404);
    expect(await missingRes.json()).toMatchObject({ error: "PROJECT_NOT_FOUND" });

    const { status: dagStatus, body: dagBody } = await apiJson<{
      tasks: Array<{ id: string; projectId: string; title: string }>;
      dependencies: Array<{
        id: string;
        projectId: string;
        taskId: string;
        dependsOnTaskId: string;
        condition: string;
      }>;
    }>(httpBase, cookie, `/api/projects/${projAId}/dag`);
    expect(dagStatus).toBe(200);
    expect(dagBody.tasks.map((t) => t.id).sort()).toEqual([a1, a2, a3].sort());
    expect(dagBody.tasks.every((t) => t.projectId === projAId)).toBe(true);
    expect(dagBody.dependencies).toHaveLength(2);
    expect(dagBody.dependencies).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        projectId: projAId,
        taskId: a2,
        dependsOnTaskId: a1,
        condition: "done",
      }),
      expect.objectContaining({
        id: expect.any(String),
        projectId: projAId,
        taskId: a3,
        dependsOnTaskId: a2,
        condition: "artifact_ready",
      }),
    ]);
  });

  it("aggregates cross-project chats on GET /api/chats with projectId filter and activity DESC ordering", async () => {
    const { httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: proj1Body } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "chats-alpha",
          name: "Chats Alpha",
          engineType: "unity",
          priority: 90,
        }),
      },
    );
    const { body: proj2Body } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "chats-beta",
          name: "Chats Beta",
          engineType: "godot",
          priority: 40,
        }),
      },
    );
    const proj1Id = proj1Body.project.id;
    const proj2Id = proj2Body.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Chats Agent",
          roleProfileId: devRole.id,
        }),
      },
    );
    const devId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${proj1Id}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: devId, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "ChatsRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "ChatsRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      bindings: [{ projectId: proj1Id, localPath: "/tmp/chats-alpha", accessible: true }],
    });
    await new Promise((r) => setTimeout(r, 30));

    // Task 1 (Project 1): active run with run.started
    const { body: t1Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${proj1Id}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Alpha Active Run Task",
          taskType: "code",
          priority: "p0",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run1Start = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t1Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run1Start.runId,
      pid: 9301,
      externalSessionId: "sess-chats-alpha",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 25));

    // Task 2 (Project 2): no run, has task_session via offline chat (newer timestamp)
    const { body: t2Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${proj2Id}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Beta Chat Only Task",
          taskType: "design",
          priority: "p1",
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/tasks/${t2Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        messageMd: "Draft design prompt for Beta",
        mode: "queue",
      }),
    });

    // Task 3 (Project 2): untouched backlog task with no runs and no task_session -> excluded
    await apiJson(httpBase, cookie, `/api/projects/${proj2Id}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: "Unused Backlog Task",
        taskType: "qa",
        status: "backlog",
        creatorMemberId: producerMemberId,
      }),
    });

    interface ChatFeedItem {
      conversationId: string;
      project: { id: string; name: string; slug: string; priority: number; status: string };
      task: {
        id: string;
        title: string;
        status: string;
        taskType: string;
        priority: string;
        progressPct: number;
        statusSummary: string;
        assigneeMemberId: string | null;
      };
      assignee: {
        id: string;
        displayName: string;
        roleSlug: string;
        agentId: string;
      } | null;
      latestRun: {
        id: string;
        status: string;
        runKind: string;
        runnerId: string;
        agentId: string;
        externalSessionId: string | null;
        startedAt: number;
        endedAt: number | null;
      } | null;
      lastMessage: {
        id: string;
        senderKind: string;
        msgType: string;
        bodyMd: string;
        createdAt: number;
      } | null;
    }

    const { status: allStatus, body: allBody } = await apiJson<{ chats: ChatFeedItem[] }>(
      httpBase,
      cookie,
      "/api/chats",
    );
    expect(allStatus).toBe(200);
    expect(allBody.chats).toHaveLength(2);
    // Beta has newer activity than Alpha
    expect(allBody.chats[0]!.task.id).toBe(t2Body.task.id);
    expect(allBody.chats[0]!.project).toMatchObject({
      id: proj2Id,
      name: "Chats Beta",
      slug: "chats-beta",
      priority: 40,
      status: "active",
    });
    expect(allBody.chats[0]!.assignee).toBeNull();
    expect(allBody.chats[0]!.latestRun).toBeNull();
    expect(allBody.chats[0]!.lastMessage).toMatchObject({
      senderKind: "human",
      msgType: "chat",
      bodyMd: "Draft design prompt for Beta",
    });

    expect(allBody.chats[1]!.task.id).toBe(t1Body.task.id);
    expect(allBody.chats[1]!.project).toMatchObject({
      id: proj1Id,
      name: "Chats Alpha",
      slug: "chats-alpha",
      priority: 90,
      status: "active",
    });
    expect(allBody.chats[1]!.assignee).toEqual({
      id: devId,
      displayName: "Chats Agent",
      roleSlug: "client-dev",
      agentId: "opencode2",
    });
    expect(allBody.chats[1]!.latestRun).toMatchObject({
      id: run1Start.runId,
      status: "running",
      runKind: "execution",
      agentId: "opencode2",
      externalSessionId: "sess-chats-alpha",
    });

    // Sending a chat message on Alpha bumps Alpha above Beta in DESC activity order
    await new Promise((r) => setTimeout(r, 15));
    await apiJson(httpBase, cookie, `/api/tasks/${t1Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        messageMd: "Latest ping to Alpha",
        mode: "queue",
      }),
    });

    const { body: reorderedBody } = await apiJson<{ chats: ChatFeedItem[] }>(
      httpBase,
      cookie,
      "/api/chats",
    );
    expect(reorderedBody.chats.map((c) => c.task.id)).toEqual([
      t1Body.task.id,
      t2Body.task.id,
    ]);
    expect(reorderedBody.chats[0]!.lastMessage?.bodyMd).toBe("Latest ping to Alpha");

    // Filter by projectId
    const { status: filteredStatus, body: filteredBody } = await apiJson<{
      chats: ChatFeedItem[];
    }>(httpBase, cookie, `/api/chats?projectId=${encodeURIComponent(proj2Id)}`);
    expect(filteredStatus).toBe(200);
    expect(filteredBody.chats).toHaveLength(1);
    expect(filteredBody.chats[0]!.task.id).toBe(t2Body.task.id);
  });

  it("resumes <24h completed execution runs via consultation run.start on online runner and falls back offline otherwise", async () => {
    const { server, config, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "chat-resume-proj",
          name: "Chat Resume Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Resume Dev",
          roleProfileId: devRole.id,
        }),
      },
    );
    const devId = memberBody.member.id;
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: devId, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "ResumeRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "ResumeRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 4,
      bindings: [{ projectId, localPath: "/tmp/resume-proj", accessible: true }],
    });
    await new Promise((r) => setTimeout(r, 30));

    // Create & complete Task 1 with externalSessionId
    const { body: t1Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Completed Task With Session",
          taskType: "code",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run1Start = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t1Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run1Start.runId,
      pid: 9401,
      externalSessionId: "ext-followup-sess-1",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "done-resume-1",
      runId: run1Start.runId,
      taskToken: run1Start.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Initial implementation done" },
    });
    const doneRes1 = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "done-resume-1",
    );
    expect(doneRes1.ok).toBe(true);

    // Follow-up chat on done task -> dispatches consultation run.start with preserved externalSessionId
    const { status: followStatus, body: followBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      mode: string;
      runId: string | null;
      message: { id: string; bodyMd: string };
    }>(httpBase, cookie, `/api/tasks/${t1Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        messageMd: "Explain how the damage curve scales",
        mode: "queue",
      }),
    });
    expect(followStatus).toBe(200);
    expect(followBody.ok).toBe(true);
    expect(followBody.delivered).toBe(true);
    expect(followBody.queuedOffline).toBe(false);
    expect(followBody.mode).toBe("queue");
    expect(followBody.runId).toBeTruthy();

    const consultStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.runId === followBody.runId,
    );
    expect(consultStart.runKind).toBe("consultation");
    expect(consultStart.externalSessionId).toBe("ext-followup-sess-1");
    expect(consultStart.briefMd).toBe("Explain how the damage curve scales");
    expect(consultStart.localPath).toBe("/tmp/resume-proj");
    const decodedToken = verifyTaskToken(
      consultStart.taskToken,
      config.tokenSecret,
      new TaskTokenRevocationSet(),
    );
    expect(decodedToken.runId).toBe(followBody.runId);
    expect(decodedToken.taskId).toBe(t1Body.task.id);

    // Task status remains 'done' when consultation starts and exits
    runnerWs.send({
      type: "run.started",
      runId: consultStart.runId,
      pid: 9402,
      ts: Date.now(),
    });
    runnerWs.send({
      type: "run.exited",
      runId: consultStart.runId,
      exitCode: 0,
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 30));
    const { body: taskAfterConsult } = await apiJson<{
      task: { status: string; activeRunId: string | null };
    }>(httpBase, cookie, `/api/tasks/${t1Body.task.id}`);
    expect(taskAfterConsult.task.status).toBe("done");
    expect(taskAfterConsult.task.activeRunId).toBeNull();

    // Create & complete Task 2, then backdate ended_at > 24h -> must fall back offline (queuedOffline: true, runId: null)
    const { body: t2Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Expired >24h Task",
          taskType: "code",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run2Start = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t2Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run2Start.runId,
      pid: 9403,
      externalSessionId: "ext-expired-sess",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "done-resume-2",
      runId: run2Start.runId,
      taskToken: run2Start.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Done long ago" },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "done-resume-2",
    );

    const oldTs = Date.now() - 25 * 3600 * 1000;
    server.db
      .prepare(
        "UPDATE task_runs SET started_at = ?, last_activity_at = ?, ended_at = ? WHERE id = ?",
      )
      .run(oldTs, oldTs, oldTs, run2Start.runId);

    const { status: expiredChatStatus, body: expiredChatBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${t2Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Too old to resume", mode: "queue" }),
    });
    expect(expiredChatStatus).toBe(200);
    expect(expiredChatBody).toMatchObject({
      ok: true,
      delivered: false,
      queuedOffline: true,
      runId: null,
    });

    // Create & complete Task 3 (<24h), then disconnect runner -> offline fallback preserved
    const { body: t3Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Offline Runner Done Task",
          taskType: "code",
          assigneeMemberId: devId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const run3Start = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === t3Body.task.id,
    );
    runnerWs.send({
      type: "run.started",
      runId: run3Start.runId,
      pid: 9404,
      externalSessionId: "ext-offline-sess",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "done-resume-3",
      runId: run3Start.runId,
      taskToken: run3Start.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Done before sleep" },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "done-resume-3",
    );

    await runnerWs.close();
    await new Promise((r) => setTimeout(r, 30));

    const { status: offlineChatStatus, body: offlineChatBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${t3Body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Runner offline now", mode: "interrupt" }),
    });
    expect(offlineChatStatus).toBe(200);
    expect(offlineChatBody).toMatchObject({
      ok: true,
      delivered: false,
      queuedOffline: true,
      runId: null,
    });
  });

  it("serves static PWA & SPA fallback securely, enforces /api|/sandbox boundaries, blocks traversal, and allows >20 multipart files", async () => {
    const parentTemp = createTempDir();
    const webDistDir = path.join(parentTemp, "dist");
    fs.mkdirSync(path.join(webDistDir, "assets"), { recursive: true });
    const indexHtml = "<!doctype html><html><body><h1>GameStudio PWA</h1></body></html>";
    fs.writeFileSync(path.join(webDistDir, "index.html"), indexHtml, "utf8");
    fs.writeFileSync(path.join(webDistDir, "sw.js"), "self.addEventListener('fetch',()=>{});", "utf8");
    fs.writeFileSync(
      path.join(webDistDir, "manifest.webmanifest"),
      '{"name":"GameStudio"}',
      "utf8",
    );
    fs.writeFileSync(path.join(webDistDir, "icon.svg"), "<svg></svg>", "utf8");
    fs.writeFileSync(
      path.join(webDistDir, "assets", "app.js"),
      "console.log('pwa');",
      "utf8",
    );
    fs.writeFileSync(
      path.join(webDistDir, "assets", "app.css"),
      "body{margin:0;}",
      "utf8",
    );
    fs.writeFileSync(path.join(parentTemp, "secret.txt"), "TOP_SECRET_LEAK", "utf8");

    const { config, httpBase, wsBase } = await startTestServer({
      STUDIO_WEB_DIST_DIR: webDistDir,
    });
    expect(config.webDistDir).toBe(path.resolve(webDistDir));

    // Root & HEAD
    const rootRes = await fetch(`${httpBase}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toContain("text/html");
    expect(rootRes.headers.get("cache-control")).toBe("no-cache");
    expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rootRes.headers.get("set-cookie")).toBeNull();
    expect(await rootRes.text()).toBe(indexHtml);

    const headRootRes = await fetch(`${httpBase}/`, { method: "HEAD" });
    expect(headRootRes.status).toBe(200);
    expect(headRootRes.headers.get("content-type")).toContain("text/html");
    expect(headRootRes.headers.get("content-length")).toBe(
      String(Buffer.byteLength(indexHtml)),
    );
    expect(headRootRes.headers.get("set-cookie")).toBeNull();

    // Immutable assets
    const jsRes = await fetch(`${httpBase}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("javascript");
    expect(jsRes.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(jsRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(jsRes.headers.get("set-cookie")).toBeNull();
    expect(await jsRes.text()).toBe("console.log('pwa');");

    const cssRes = await fetch(`${httpBase}/assets/app.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get("content-type")).toContain("text/css");
    expect(cssRes.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(await cssRes.text()).toBe("body{margin:0;}");

    const swRes = await fetch(`${httpBase}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get("cache-control")).toBe("no-cache");
    expect(swRes.headers.get("set-cookie")).toBeNull();
    await swRes.text();

    const manifestRes = await fetch(`${httpBase}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("content-type")).toContain("application/manifest+json");
    expect(manifestRes.headers.get("cache-control")).toBe("no-cache");
    await manifestRes.text();

    const svgRes = await fetch(`${httpBase}/icon.svg`);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(svgRes.headers.get("cache-control")).toBe("no-cache");
    await svgRes.text();

    // Client SPA fallback (GET & HEAD)
    const spaRes = await fetch(`${httpBase}/board`);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("content-type")).toContain("text/html");
    expect(spaRes.headers.get("cache-control")).toBe("no-cache");
    expect(spaRes.headers.get("set-cookie")).toBeNull();
    expect(await spaRes.text()).toBe(indexHtml);

    const headSpaRes = await fetch(`${httpBase}/board`, { method: "HEAD" });
    expect(headSpaRes.status).toBe(200);
    expect(headSpaRes.headers.get("content-type")).toContain("text/html");
    expect(headSpaRes.headers.get("set-cookie")).toBeNull();

    // Missing /assets/* returns 404 (not index.html)
    const missingAssetRes = await fetch(`${httpBase}/assets/does-not-exist.js`);
    expect(missingAssetRes.status).toBe(404);
    await missingAssetRes.text();

    // Unknown /api/* returns JSON 404 (NEVER index.html)
    const apiMissingRes = await fetch(`${httpBase}/api/missing`);
    expect(apiMissingRes.status).toBe(404);
    expect(apiMissingRes.headers.get("content-type")).toContain("application/json");
    expect(await apiMissingRes.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });

    const wsUnknownRes = await fetch(`${httpBase}/ws/unknown`);
    expect(wsUnknownRes.status).toBe(404);
    expect(wsUnknownRes.headers.get("content-type")).toContain("application/json");
    await wsUnknownRes.text();

    const sandboxUnknownRes = await fetch(`${httpBase}/sandbox/unknown`);
    expect(sandboxUnknownRes.status).toBe(404);
    expect(sandboxUnknownRes.headers.get("content-type")).toContain("application/json");
    expect(sandboxUnknownRes.headers.get("set-cookie")).toBeNull();
    await sandboxUnknownRes.text();

    const postBoardRes = await fetch(`${httpBase}/board`, { method: "POST" });
    expect(postBoardRes.status).toBe(404);
    expect(postBoardRes.headers.get("content-type")).toContain("application/json");
    await postBoardRes.text();

    // Path traversal blocked (both fetch encoded slashes & raw unnormalized http.request paths)
    for (const evilPath of [
      "/..%2fsecret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/%5csecret.txt",
    ]) {
      const travRes = await fetch(`${httpBase}${evilPath}`);
      expect([400, 404]).toContain(travRes.status);
      expect(travRes.headers.get("set-cookie")).toBeNull();
      const bodyText = await travRes.text();
      expect(bodyText).not.toContain("TOP_SECRET_LEAK");
      expect(bodyText).not.toContain("GameStudio PWA");
    }

    const baseUrlObj = new URL(httpBase);
    const sendRawPath = (rawPath: string) =>
      new Promise<{ status: number; setCookie: string | string[] | undefined; body: string }>(
        (resolve, reject) => {
          const req = http.request(
            {
              host: baseUrlObj.hostname,
              port: Number(baseUrlObj.port),
              method: "GET",
              path: rawPath,
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on("data", (c: Buffer) => chunks.push(c));
              res.on("end", () =>
                resolve({
                  status: res.statusCode ?? 0,
                  setCookie: res.headers["set-cookie"],
                  body: Buffer.concat(chunks).toString("utf8"),
                }),
              );
            },
          );
          req.on("error", reject);
          req.end();
        },
      );

    for (const rawEvilPath of [
      "/%2e%2e/secret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "/../secret.txt",
      "/assets/../../secret.txt",
    ]) {
      const rawTrav = await sendRawPath(rawEvilPath);
      expect(rawTrav.status).toBe(400);
      expect(rawTrav.setCookie).toBeUndefined();
      expect(rawTrav.body).not.toContain("TOP_SECRET_LEAK");
      expect(rawTrav.body).not.toContain("GameStudio PWA");
    }

    // Multipart upload >20 files (25 files) + /sandbox/artifacts/:id/* strict CSP still enforced
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);
    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "pwa-bundle-proj",
          name: "PWA Bundle Project",
          engineType: "web",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;
    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Bundle Uploader",
          roleProfileId: devRole.id,
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: memberBody.member.id, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "PwaRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "PwaRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 2,
      bindings: [{ projectId, localPath: "/tmp/pwa-bundle", accessible: true }],
    });

    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Upload 25-file bundle",
          taskType: "code",
          assigneeMemberId: memberBody.member.id,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const runStart = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
        m.type === "run.start" && m.taskId === taskBody.task.id,
    );

    const bundleForm = new FormData();
    bundleForm.append("kind", "html_bundle");
    bundleForm.append("name", "large-bundle");
    bundleForm.append("entryFile", "index.html");
    bundleForm.append(
      "file",
      new Blob(["<!doctype html><html><body>Bundle 25</body></html>"], {
        type: "text/html",
      }),
      "index.html",
    );
    for (let i = 1; i <= 24; i++) {
      bundleForm.append(
        "file",
        new Blob([`export const chunk${i} = ${i};`], {
          type: "application/javascript",
        }),
        `assets/chunk-${i}.js`,
      );
    }

    const bundleRes = await fetch(`${httpBase}/api/runner/artifacts/upload`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokBody.plainToken}`,
        "x-task-token": runStart.taskToken,
      },
      body: bundleForm,
    });
    expect(bundleRes.status).toBe(201);
    const bundleArt = (await bundleRes.json()) as { artifact: { id: string } };

    const sandboxRes = await fetch(
      `${httpBase}/sandbox/artifacts/${bundleArt.artifact.id}/index.html`,
      { headers: { cookie } },
    );
    expect(sandboxRes.status).toBe(200);
    expect(sandboxRes.headers.get("content-security-policy")).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'",
    );
    expect(sandboxRes.headers.get("set-cookie")).toBeNull();
    expect(await sandboxRes.text()).toContain("Bundle 25");

    // Default loadServerConfig without STUDIO_WEB_DIST_DIR yields null when apps/web/dist/index.html is absent
    const probed = loadServerConfig({});
    expect(
      probed.webDistDir === null ||
        fs.existsSync(path.join(probed.webDistDir, "index.html")),
    ).toBe(true);
  });

  it("enforces chat state machine guards (409 cancelled, no bypass of paused_gate/blocked/waiting_reply/waiting_lock/queued/paused project/unrelated consult), supports desc message pagination, and keeps GET /api/chats strictly read-only", async () => {
    const { server, httpBase, wsBase } = await startTestServer();
    const { cookie, producerMemberId } = await loginAsAdmin(httpBase);

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "chat-guard-proj",
          name: "Chat Guard Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const createMember = async (name: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "agent",
            displayName: name,
            roleProfileId: devRole.id,
          }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const devA = await createMember("Guard Dev A");
    const devB = await createMember("Guard Dev B");
    const devC = await createMember("Guard Dev C");
    const devD = await createMember("Guard Dev D");
    const devE = await createMember("Guard Dev E");

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "GuardRunner" }) },
    );
    const runnerWs = await openWs<ServerToRunnerMessage>(
      `${wsBase}/ws/runner`,
      { authorization: `Bearer ${tokBody.plainToken}` },
      (raw) => ServerToRunnerMessageSchema.parse(raw),
    );
    runnerWs.send({
      type: "runner.register",
      name: "GuardRunner",
      os: "darwin",
      arch: "arm64",
      installedAgents: ["opencode2"],
      capabilities: [],
      maxConcurrentRuns: 8,
      bindings: [{ projectId, localPath: "/tmp/guard-proj", accessible: true }],
    });
    await new Promise((r) => setTimeout(r, 30));

    const startTask = async (
      title: string,
      assigneeMemberId: string,
      sessionId: string,
      requiredLocks: string[] = [],
    ) => {
      const { body } = await apiJson<{ task: { id: string } }>(
        httpBase,
        cookie,
        `/api/projects/${projectId}/tasks`,
        {
          method: "POST",
          body: JSON.stringify({
            title,
            taskType: "code",
            assigneeMemberId,
            creatorMemberId: producerMemberId,
            requiredLocks,
          }),
        },
      );
      const start = await runnerWs.waitFor(
        (m): m is Extract<ServerToRunnerMessage, { type: "run.start" }> =>
          m.type === "run.start" && m.taskId === body.task.id,
      );
      runnerWs.send({
        type: "run.started",
        runId: start.runId,
        pid: 8100 + Math.floor(Math.random() * 500),
        externalSessionId: sessionId,
        ts: Date.now(),
      });
      await new Promise((r) => setTimeout(r, 15));
      return { taskId: body.task.id, start };
    };

    // 1. Read-only GET /api/chats check: task with a task_run but no task_session must not mutate conversations
    const holder = await startTask("Lock Holder & Chats ReadOnly", devA, "sess-guard-a");
    const convCountBeforeChats = (
      server.db
        .prepare(
          "SELECT COUNT(*) AS count FROM conversations WHERE task_id = ? AND kind = 'task_session'",
        )
        .get(holder.taskId) as { count: number }
    ).count;
    expect(convCountBeforeChats).toBe(0);

    const { status: chatsStatus, body: chatsRes } = await apiJson<{
      chats: Array<{ conversationId: string | null; task: { id: string } }>;
    }>(httpBase, cookie, `/api/chats?projectId=${encodeURIComponent(projectId)}`);
    expect(chatsStatus).toBe(200);
    const holderChat = chatsRes.chats.find((c) => c.task.id === holder.taskId);
    expect(holderChat).toBeDefined();
    expect(holderChat!.conversationId).toBeNull();

    const convCountAfterChats = (
      server.db
        .prepare(
          "SELECT COUNT(*) AS count FROM conversations WHERE task_id = ? AND kind = 'task_session'",
        )
        .get(holder.taskId) as { count: number }
    ).count;
    expect(convCountAfterChats).toBe(0);

    // Acquire dynamic lock on holder so devE can wait on it
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-acq-holder",
      runId: holder.start.runId,
      taskToken: holder.start.taskToken,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "guard-lock" },
    });
    const holderLockRes = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-acq-holder",
    );
    expect(holderLockRes.ok).toBe(true);

    // 2. Cancelled task -> 409 INVALID_TASK_STATE
    const cancelledTask = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Cancelled Chat Target",
          taskType: "code",
          status: "backlog",
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/tasks/${cancelledTask.body.task.id}/cancel`, {
      method: "POST",
    });
    const { status: cancelledChatStatus, body: cancelledChatBody } = await apiJson<{
      error: string;
    }>(httpBase, cookie, `/api/tasks/${cancelledTask.body.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Should be rejected", mode: "queue" }),
    });
    expect(cancelledChatStatus).toBe(409);
    expect(cancelledChatBody.error).toBe("INVALID_TASK_STATE");

    // 3. paused_gate (in_review) -> queued in task_session, NOT delivered, run stays paused_gate
    const gateTask = await startTask("Paused Gate Guard", devB, "sess-guard-b");
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-gate",
      runId: gateTask.start.runId,
      taskToken: gateTask.start.taskToken,
      toolName: "studio_request_gate",
      args: {
        gateType: "interactive_review",
        onApprove: "resume_task",
        title: "Need gate",
        summaryMd: "Wait gate",
        artifactIds: [],
      },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-gate",
    );

    // 4. blocked (activeRun paused waiting_input) -> queued in task_session, NOT delivered, stays blocked
    const blockedTask = await startTask("Blocked Guard", devC, "sess-guard-c");
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-blocker",
      runId: blockedTask.start.runId,
      taskToken: blockedTask.start.taskToken,
      toolName: "studio_report_blocker",
      args: {
        category: "human_decision",
        title: "Need decision",
        detailMd: "Choose A or B",
        pauseActiveRun: true,
      },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-blocker",
    );

    // 5. waiting_reply -> queued in task_session, NOT delivered, stays waiting_reply
    const replyTask = await startTask("Waiting Reply Guard", devD, "sess-guard-d");
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-ask",
      runId: replyTask.start.runId,
      taskToken: replyTask.start.taskToken,
      toolName: "studio_ask_member",
      args: {
        targetMemberId: producerMemberId,
        subject: "Need answer",
        questionMd: "What color?",
        blocking: true,
      },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-ask",
    );

    // 6. waiting_lock -> queued in task_session, NOT delivered, stays waiting_lock
    const lockTask = await startTask("Waiting Lock Guard", devE, "sess-guard-e");
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-acq-wait",
      runId: lockTask.start.runId,
      taskToken: lockTask.start.taskToken,
      toolName: "studio_acquire_lock",
      args: { scope: "project", resourceName: "guard-lock" },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-acq-wait",
    );

    // 7. queued static lock wait task -> queued in task_session, NOT delivered
    const { body: queuedTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Static Queued Guard",
          taskType: "code",
          assigneeMemberId: devA,
          creatorMemberId: producerMemberId,
          requiredLocks: ["guard-lock"],
        }),
      },
    );
    expect(
      (
        server.db
          .prepare("SELECT status FROM tasks WHERE id = ?")
          .get(queuedTaskBody.task.id) as { status: string }
      ).status,
    ).toBe("queued");

    const runnerMsgsBeforeGuards = runnerWs.messages.length;

    for (const [tid, expectedTaskStatus, expectedRunStatus] of [
      [gateTask.taskId, "in_review", "paused_gate"],
      [blockedTask.taskId, "blocked", "waiting_input"],
      [replyTask.taskId, "in_progress", "waiting_reply"],
      [lockTask.taskId, "in_progress", "waiting_lock"],
      [queuedTaskBody.task.id, "queued", "waiting_lock"],
    ] as const) {
      const { status, body } = await apiJson<{
        ok: boolean;
        delivered: boolean;
        queuedOffline: boolean;
        runId: string | null;
      }>(httpBase, cookie, `/api/tasks/${tid}/chat`, {
        method: "POST",
        body: JSON.stringify({ messageMd: `Note while ${expectedRunStatus}`, mode: "interrupt" }),
      });
      expect(status).toBe(200);
      expect(body).toMatchObject({
        ok: true,
        delivered: false,
        queuedOffline: true,
        runId: null,
      });

      const taskRow = server.db
        .prepare("SELECT status FROM tasks WHERE id = ?")
        .get(tid) as { status: string };
      expect(taskRow.status).toBe(expectedTaskStatus);
      const runRow = server.db
        .prepare("SELECT status FROM task_runs WHERE task_id = ? ORDER BY attempt_no DESC LIMIT 1")
        .get(tid) as { status: string };
      expect(runRow.status).toBe(expectedRunStatus);
    }

    await new Promise((r) => setTimeout(r, 40));
    const emittedDuringGuards = runnerWs.messages
      .slice(runnerMsgsBeforeGuards)
      .filter((m) => m.type === "run.message" || m.type === "run.start");
    expect(emittedDuringGuards).toEqual([]);

    // 8. Valid in_progress + waiting_input still delivers & wakes run
    runnerWs.send({
      type: "run.exited",
      runId: holder.start.runId,
      exitCode: 0,
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 30));
    const { body: wakeWaitingInput } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${holder.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Turn 2 instructions", mode: "queue" }),
    });
    expect(wakeWaitingInput).toMatchObject({
      ok: true,
      delivered: true,
      queuedOffline: false,
      runId: holder.start.runId,
    });
    const wokenMsg = await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "run.message" }> =>
        m.type === "run.message" && m.runId === holder.start.runId,
    );
    expect(wokenMsg.messageMd).toBe("Turn 2 instructions");

    // 9. GET /api/tasks/:id/messages?direction=desc returns latest messages in chronological order & paginates backward
    await apiJson(httpBase, cookie, `/api/tasks/${holder.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Msg 2", mode: "queue" }),
    });
    await apiJson(httpBase, cookie, `/api/tasks/${holder.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Msg 3", mode: "queue" }),
    });
    const { body: descPage1 } = await apiJson<{
      items: Array<{ bodyMd: string }>;
      nextCursor: string | null;
    }>(httpBase, cookie, `/api/tasks/${holder.taskId}/messages?direction=desc&limit=2`);
    expect(descPage1.items.map((m) => m.bodyMd)).toEqual(["Msg 2", "Msg 3"]);
    expect(descPage1.nextCursor).toBeTruthy();

    const { body: descPage2 } = await apiJson<{
      items: Array<{ bodyMd: string }>;
      nextCursor: string | null;
    }>(
      httpBase,
      cookie,
      `/api/tasks/${holder.taskId}/messages?direction=desc&limit=2&cursor=${encodeURIComponent(descPage1.nextCursor!)}`,
    );
    expect(descPage2.items.map((m) => m.bodyMd)).toEqual(["Turn 2 instructions"]);
    expect(descPage2.nextCursor).toBeNull();

    // 10. Completed task follow-up must NOT hijack unrelated consultation run & must respect paused project
    runnerWs.send({
      type: "mcp.invoke",
      requestId: "guard-complete-holder",
      runId: holder.start.runId,
      taskToken: holder.start.taskToken,
      toolName: "studio_complete_task",
      args: { summaryMd: "Done" },
    });
    await runnerWs.waitFor(
      (m): m is Extract<ServerToRunnerMessage, { type: "mcp.result" }> =>
        m.type === "mcp.result" && m.requestId === "guard-complete-holder",
    );

    // Seed an active unrelated consultation run on holder.taskId for devB (NOT task assignee devA)
    const unrelatedConsultId = "consult-unrelated-1";
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO task_runs (
           id, project_id, task_id, member_id, attempt_no, run_kind,
           runner_id, adapter_type, agent_id, external_session_id, pid,
           adapter_state_json, synced_skill_hashes_json, status,
           started_at, last_activity_at
         )
         VALUES (?, ?, ?, ?, 1, 'consultation', ?, 'native-cli', 'opencode2', 'ext-other', NULL, '{}', '{}', 'running', ?, ?)`,
      )
      .run(
        unrelatedConsultId,
        projectId,
        holder.taskId,
        devB,
        holder.start.runId ? (server.db.prepare("SELECT runner_id FROM task_runs WHERE id = ?").get(holder.start.runId) as { runner_id: string }).runner_id : "",
        now,
        now,
      );

    // Chat on done task must NOT hijack unrelatedConsultId (must spawn its own consultation for assignee devA)
    const { body: doneFollowUp } = await apiJson<{
      delivered: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${holder.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Follow up on done", mode: "queue" }),
    });
    expect(doneFollowUp.delivered).toBe(true);
    expect(doneFollowUp.runId).toBeTruthy();
    expect(doneFollowUp.runId).not.toBe(unrelatedConsultId);

    // Pause project -> follow-up chat on done task must stay queuedOffline and NOT spawn/steer consultation
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/status`, {
      method: "POST",
      body: JSON.stringify({ status: "paused" }),
    });
    const msgsBeforePausedDone = runnerWs.messages.length;
    const { body: pausedDoneChat } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${holder.taskId}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Follow up while paused", mode: "queue" }),
    });
    expect(pausedDoneChat).toMatchObject({
      ok: true,
      delivered: false,
      queuedOffline: true,
      runId: null,
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(
      runnerWs.messages
        .slice(msgsBeforePausedDone)
        .filter((m) => m.type === "run.start" || m.type === "run.message"),
    ).toEqual([]);
  });

  it("exposes build drift, server staleness, and pending migration diagnostics on /healthz", async () => {
    const dataDir = createTempDir();
    const webDistDir = createTempDir();
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html><body>ok</body></html>", "utf8");
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-v1", builtAt: new Date().toISOString() }),
      "utf8",
    );

    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "drift-test-password-1",
      STUDIO_TOKEN_SECRET: "drift-test-secret-0123456789abcdef",
      STUDIO_WEB_DIST_DIR: webDistDir,
    });
    const server = await buildServer(config);
    cleanups.push(async () => server.close());
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });

    const res1 = await fetch(`${httpBase}/healthz`);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as Record<string, unknown>;
    expect(body1).toMatchObject({
      status: "ok",
      webBuildId: "build-v1",
      loadedWebBuildId: "build-v1",
      buildMismatch: false,
      serverCodeStale: false,
      pendingMigrationsCount: 0,
    });
    expect(typeof body1.serverStartedAt).toBe("number");

    // Simulate frontend rebuild without restarting server process
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-v2", builtAt: new Date().toISOString() }),
      "utf8",
    );
    const res2 = await fetch(`${httpBase}/healthz`);
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as Record<string, unknown>;
    expect(body2).toMatchObject({
      status: "ok",
      webBuildId: "build-v2",
      loadedWebBuildId: "build-v1",
      buildMismatch: true,
    });
  });
});
