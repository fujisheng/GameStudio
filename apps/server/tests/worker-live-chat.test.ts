import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import type { AgentRuntimeDriver } from "../src/scheduling/runtime-driver.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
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

describe("Worker Live Conversation Stream & Direct Messaging (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-worker-chat-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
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
      STUDIO_TOKEN_SECRET: "worker-chat-secret-0123456789abcdef",
    });

    const server = await buildServer(config, { runtimeDriver: fakeDriver });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    const loginJson = (await loginRes.json()) as { token?: string };

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Live Worker Chat Game",
        idea: "Build real-time combat loop",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return {
      server,
      httpBase,
      cookie,
      sessionToken: loginJson.token ?? "",
      projectId: projJson.project.id,
      repoDir,
    };
  }

  it("streams structured assistant markdown, thinking, in-place tool updates, and exposes active worker sessions + WS worker.stream events", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((res) => {
      releaseWorker = res;
    });
    cleanups.push(async () => {
      releaseWorker();
    });
    let workerReady!: () => void;
    const workerStarted = new Promise<void>((res) => {
      workerReady = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-1";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "打造战斗连击与受击顿帧",
            mandate: "实现连击计数与 60ms 受击顿帧，并输出验证说明。",
            roleLabel: "程序",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    const longMarkdownParagraph =
      "## 连击手感实现方案\n\n已完成以下核心逻辑：\n- 接入 100ms 输入缓冲与 60ms 受击顿帧\n- " +
      "保留 60fps 固定步长仿真与事件驱动 HUD 更新，支持双主题与多调色板平滑渲染。\n\n".repeat(25);

    fakeDriver.onWorkerSession = async ({ sessionId, mcpHttpUrl, onUpdate }) => {
      onUpdate?.({
        sessionId,
        type: "agent_thought_chunk",
        text: "先检查 combat.ts 结构，再决定顿帧计时器挂载点。",
      });
      onUpdate?.({
        sessionId,
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tc-edit-1",
            title: "edit src/combat.ts",
            kind: "edit",
            status: "running",
          },
        },
      });
      onUpdate?.({
        sessionId,
        type: "tool_call_update",
        raw: {
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tc-edit-1",
            title: "edit src/combat.ts",
            kind: "edit",
            status: "completed",
            rawOutput: "Updated 42 lines in src/combat.ts",
          },
        },
      });
      // Emit streaming markdown chunks in multiple pieces -> should coalesce into ONE assistant_message entry
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: longMarkdownParagraph.slice(0, 140),
      });
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: longMarkdownParagraph.slice(140),
      });
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "progress",
        summary: "已接入受击顿帧，等待微调确认",
      });
      workerReady();
      await workerGate;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "连击与受击顿帧已完成",
      });
    };

    // Connect a real WebSocket client to capture worker.stream events
    const wsUrl = `${httpBase.replace(/^http/, "ws")}/ws/client`;
    const ws = new WebSocket(wsUrl, {
      headers: { Cookie: cookie },
    });
    const wsEvents: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (buf) => {
      try {
        wsEvents.push(JSON.parse(buf.toString("utf8")) as Record<string, unknown>);
      } catch {}
    });
    cleanups.push(async () => {
      ws.close();
    });

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "给战斗加上连击和受击顿帧" }),
    });
    await workerStarted;

    // 1) GET /dispatch exposes liveActivity & workerSessions count on the running job
    const dispatchRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    expect(dispatchRes.status).toBe(200);
    const dispatchJson = (await dispatchRes.json()) as {
      jobs: Array<{
        id: string;
        activeWorkersCount?: number;
        workerSessions?: Array<{ assignmentId: string; isActive: boolean; role: string }>;
        liveActivity?: { phase: string } | null;
      }>;
    };
    const runningJob = dispatchJson.jobs.find((j) => j.id === workerTicketId);
    expect(runningJob).toBeDefined();
    expect(runningJob?.activeWorkersCount).toBe(1);
    expect(runningJob?.workerSessions?.length).toBeGreaterThanOrEqual(1);
    expect(runningJob?.workerSessions?.[0]?.isActive).toBe(true);
    expect(runningJob?.liveActivity).toBeTruthy();

    // 2) GET /workers/:jobId/logs returns structured Agent chat entries, active worker sessions, and full un-truncated markdown
    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as {
      activeWorkersCount: number;
      canSendMessage: boolean;
      workers: Array<{ assignmentId: string; role: string; isActive: boolean }>;
      entries: Array<{
        id: string;
        role: string;
        kind: string;
        body: string;
        toolCallId?: string | null;
        toolTitle?: string | null;
        toolStatus?: string | null;
        toolOutputPreview?: string | null;
      }>;
      messages: Array<{ body: string }>;
    };
    expect(logsJson.activeWorkersCount).toBe(1);
    expect(logsJson.canSendMessage).toBe(true);
    expect(logsJson.workers.length).toBe(1);

    // Coalesced full assistant markdown (NOT truncated at 600 chars, NOT shattered into separate entries)
    const assistantMsgs = logsJson.entries.filter(
      (e) => e.kind === "assistant_message",
    );
    expect(assistantMsgs.length).toBe(1);
    expect(assistantMsgs[0]!.body.length).toBeGreaterThan(700);
    expect(assistantMsgs[0]!.body).toBe(longMarkdownParagraph.trim());
    expect(assistantMsgs[0]!.body).toContain("## 连击手感实现方案");

    // Thinking entry captured
    expect(
      logsJson.entries.some(
        (e) => e.kind === "thinking" && e.body.includes("顿帧计时器挂载点"),
      ),
    ).toBe(true);

    // Tool call upserted in place by toolCallId (only 1 entry, status transitioned to completed)
    const toolEntries = logsJson.entries.filter((e) => e.toolCallId === "tc-edit-1");
    expect(toolEntries.length).toBe(1);
    expect(toolEntries[0]!.toolStatus).toBe("completed");
    expect(toolEntries[0]!.toolOutputPreview).toContain("Updated 42 lines");

    // Real-time worker.stream WS events were emitted
    await vi.waitFor(() => {
      expect(
        wsEvents.some(
          (ev) => ev.type === "worker.stream" && ev.ticketId === workerTicketId,
        ),
      ).toBe(true);
    });

    releaseWorker();
  });

  it("delivers direct producer message to a running worker via POST /workers/:jobId/messages, updates delivery status, and captures worker interactive reply without false silent-exit kill", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.serializeSendPromptBehindTurn = true;
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let finishFirstTurn!: () => void;
    const firstTurnGate = new Promise<void>((res) => {
      finishFirstTurn = res;
    });
    cleanups.push(async () => {
      finishFirstTurn();
    });
    let workerReady!: () => void;
    const workerStarted = new Promise<void>((res) => {
      workerReady = res;
    });
    const receivedFollowUps: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-1";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "微调卡片阴影与边框节奏",
            mandate: "微调卡片层次感与边框透明度。",
            roleLabel: "前端",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    let workerOnUpdate:
      | ((ev: { sessionId: string; type: string; text?: string; raw?: unknown }) => void)
      | undefined;

    fakeDriver.onWorkerSession = async ({ sessionId, onUpdate }) => {
      workerOnUpdate = onUpdate;
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "正在调整卡片阴影与边框。",
      });
      workerReady();
      // Wait until producer sends a direct message, then end first turn cleanly (as if interrupted or turn ended)
      await firstTurnGate;
    };

    fakeDriver.onWorkerPrompt = async ({ sessionId, mcpHttpUrl, text }) => {
      receivedFollowUps.push(text);
      workerOnUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "收到制作人微调指令，已将阴影柔化并将圆角调整为 16px。",
      });
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "progress",
        summary: "已按制作人反馈调整阴影与 16px 圆角",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "微调卡片阴影" }),
    });
    await workerStarted;

    // Producer sends a direct message to the running Worker (graceful non-interrupt mode)
    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "把卡片阴影再柔化一点，圆角改成 16px",
          interrupt: false,
        }),
      },
    );
    expect(sendRes.status).toBe(200);
    const sendJson = (await sendRes.json()) as {
      accepted: boolean;
      entry: { id: string; role: string; kind: string; body: string; deliveryStatus: string };
    };
    expect(sendJson.accepted).toBe(true);
    expect(sendJson.entry.role).toBe("user");
    expect(sendJson.entry.kind).toBe("user_prompt");
    expect(sendJson.entry.body).toBe("把卡片阴影再柔化一点，圆角改成 16px");

    // Release first turn so serialized sendPrompt executes next — silent-exit guard must NOT kill the worker!
    finishFirstTurn();

    await vi.waitFor(
      async () => {
        expect(
          receivedFollowUps.some((t) => t.includes("圆角改成 16px")),
        ).toBe(true);
        const logsRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
          { headers: { Cookie: cookie } },
        );
        const logsJson = (await logsRes.json()) as {
          job: { status: string };
          entries: Array<{
            id: string;
            role: string;
            kind: string;
            body: string;
            deliveryStatus?: string | null;
          }>;
        };
        expect(logsJson.job.status).toBe("running");
        const userEntry = logsJson.entries.find(
          (e) => e.id === sendJson.entry.id,
        );
        expect(userEntry?.deliveryStatus).toBe("delivered");
        expect(
          logsJson.entries.some(
            (e) =>
              e.kind === "assistant_message" &&
              e.body.includes("已将阴影柔化并将圆角调整为 16px"),
          ),
        ).toBe(true);
      },
      { timeout: 5000 },
    );

    // Stop worker -> history stays readable AND stopped session can be woken (canSendMessage=true);
    // once archived, sending another message returns 409 WORKER_SESSION_ENDED cleanly.
    await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/stop`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );

    // Persisted conversation history remains readable from SQLite even after clearing in-memory buffers
    server.schedulingOrchestrator.workerStreams.clearInMemory(workerTicketId);
    const persistedRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(persistedRes.status).toBe(200);
    const persistedJson = (await persistedRes.json()) as {
      canSendMessage: boolean;
      entries: Array<{ body: string }>;
    };
    expect(persistedJson.canSendMessage).toBe(true);
    expect(
      persistedJson.entries.some((e) =>
        e.body.includes("把卡片阴影再柔化一点，圆角改成 16px"),
      ),
    ).toBe(true);
    expect(
      persistedJson.entries.some((e) =>
        e.body.includes("已将阴影柔化并将圆角调整为 16px"),
      ),
    ).toBe(true);

    // Archive worker -> strictly readonly (409 WORKER_SESSION_ENDED and canSendMessage=false)
    await server.schedulingOrchestrator.archiveOrDeleteWorkerJob(
      projectId,
      workerTicketId,
      { mode: "archive" },
    );
    const endedRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "再改一下" }),
      },
    );
    expect(endedRes.status).toBe(409);
    const archivedLogsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(archivedLogsRes.status).toBe(200);
    const archivedLogsJson = (await archivedLogsRes.json()) as {
      canSendMessage: boolean;
    };
    expect(archivedLogsJson.canSendMessage).toBe(false);
  });

  it("supports interrupt=true mid-turn steer cleanly without triggering silent-exit failure", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.serializeSendPromptBehindTurn = true;
    const cancelSpy = vi.spyOn(fakeDriver, "cancelTurn");
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((res) => {
      releaseTurn = res;
    });
    cleanups.push(async () => releaseTurn());
    let ready!: () => void;
    const started = new Promise<void>((res) => {
      ready = res;
    });
    let onUpdateRef:
      | ((ev: { sessionId: string; type: string; text?: string; raw?: unknown }) => void)
      | undefined;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-int";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "调整菜单动画曲线",
            mandate: "实现菜单展开与收起动画。",
            roleLabel: "前端",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    fakeDriver.onWorkerSession = async ({ sessionId, onUpdate }) => {
      onUpdateRef = onUpdate;
      onUpdate?.({ sessionId, type: "agent_message_chunk", text: "开始调整菜单动画。" });
      ready();
      await turnGate;
    };

    fakeDriver.onWorkerPrompt = async ({ sessionId, text }) => {
      onUpdateRef?.({
        sessionId,
        type: "agent_message_chunk",
        text: `已按打断指令立即切换为：${text.slice(-12)}`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "调整菜单动画" }),
    });
    await started;

    const interruptRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "先停下，改成 180ms ease-out",
          interrupt: true,
        }),
      },
    );
    expect(interruptRes.status).toBe(200);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    releaseTurn();

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          job: { status: string };
          entries: Array<{ kind: string; body: string }>;
        };
        expect(json.job.status).toBe("running");
        expect(
          json.entries.some(
            (e) =>
              e.kind === "assistant_message" &&
              e.body.includes("已按打断指令立即切换为"),
          ),
        ).toBe(true);
      },
      { timeout: 4000 },
    );
  });

  it("handles real ACP session/cancel notifications quickly without hanging, survives cancelled session/prompt RPC errors, and delivers steer prompt", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-real-acp-steer-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({ commands: [{ name: "ok", command: "node -e 'process.exit(0)'" }] }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const stateDir = path.join(tmpRoot, "acp-state");
    fs.mkdirSync(stateDir, { recursive: true });
    const acpScriptPath = path.join(tmpRoot, "real-acp-steer.cjs");
    const script = `
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const STATE_DIR = ${JSON.stringify(stateDir)};
let buf = "";
let sessCounter = 0;
let mcpHttpUrl = null;
const pendingPrompts = new Map();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}
async function hitHttpMcp(url, bodyObj) {
  return new Promise((resolve) => {
    const req = http.request(url, { method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
      let out = "";
      res.on("data", c => out += c);
      res.on("end", () => resolve({ status: res.statusCode, body: out }));
    });
    req.on("error", (e) => resolve({ status: 0, err: e.message }));
    req.end(JSON.stringify(bodyObj));
  });
}
process.stdin.on("data", async (chunk) => {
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
          agentCapabilities: { loadSession: false, mcpCapabilities: { http: true, sse: false }, promptCapabilities: { embeddedContext: true } },
          agentInfo: { name: "RealSpecACP", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      sessCounter += 1;
      const mcp = (msg.params.mcpServers || []).find(s => s.type === "http");
      if (mcp) {
        mcpHttpUrl = mcp.url;
        await hitHttpMcp(mcpHttpUrl, { jsonrpc: "2.0", id: 91, method: "initialize", params: {} });
        await hitHttpMcp(mcpHttpUrl, { jsonrpc: "2.0", id: 92, method: "tools/list", params: {} });
      }
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "real-sess-" + sessCounter, configOptions: [] } });
    } else if (msg.method === "session/cancel") {
      fs.appendFileSync(path.join(STATE_DIR, "cancel-id.log"), String(msg.id ?? "notification") + "\\n");
      const active = pendingPrompts.get(msg.params.sessionId);
      if (active) {
        pendingPrompts.delete(msg.params.sessionId);
        send({ jsonrpc: "2.0", id: active.rpcId, error: { code: -32800, message: "Request cancelled" } });
      }
    } else if (msg.method === "session/prompt") {
      const text = msg.params.prompt?.[0]?.text || "";
      if (text.includes("Dispatch Coordinator") || text.includes("coord_route")) {
        const triggerMatch = /\\[triggerId=([^\\]]+)\\]/.exec(text);
        const triggerId = triggerMatch ? triggerMatch[1] : "trg-acp-1";
        await hitHttpMcp(mcpHttpUrl, {
          jsonrpc: "2.0",
          id: 93,
          method: "tools/call",
          params: {
            name: "coord_route",
            arguments: {
              decisions: [{
                kind: "accept",
                triggerId,
                title: "实时打断插话验证工单",
                mandate: "验证 ACP cancel 通知后会话存活并回应制作人。",
                roleLabel: "程序"
              }]
            }
          }
        });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      } else if (text.includes("human_reply")) {
        fs.appendFileSync(path.join(STATE_DIR, "followup.log"), text + "\\n");
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: msg.params.sessionId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "收到实时插话，已立刻切换方案并回应制作人。" } }
          }
        });
        send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      } else {
        fs.writeFileSync(path.join(STATE_DIR, "worker-started.flag"), msg.params.sessionId);
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: msg.params.sessionId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "正在执行第一轮长时间分析…" } }
          }
        });
        pendingPrompts.set(msg.params.sessionId, { rpcId: msg.id });
      }
    }
  }
});
`;
    fs.writeFileSync(acpScriptPath, script, "utf8");

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    for (const pid of ["opencode2", "antigravity"]) {
      registry.registerProvider({
        id: pid,
        displayName: `Real Spec ACP (${pid})`,
        command: process.execPath,
        args: [acpScriptPath],
        preferredMcpTransport: "http",
      });
    }

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "real-acp-steer-secret-0123456789ab",
    });

    let boundGateway: SchedulingMcpGateway | null = null;
    const gatewayProxy = new Proxy({} as SchedulingMcpGateway, {
      get(_target, prop) {
        const gw = boundGateway;
        if (!gw) {
          throw new Error("boundGateway not yet initialized");
        }
        const val = Reflect.get(gw, prop, gw);
        return typeof val === "function" ? val.bind(gw) : val;
      },
    });
    const realDriver = new AcpRuntimeDriver({
      dataDir,
      registry,
      mcpGateway: gatewayProxy,
    });
    const server = await buildServer(config, { runtimeDriver: realDriver });
    boundGateway = server.schedulingOrchestrator.mcpGateway;
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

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
        name: "Real ACP Steer Game",
        idea: "Verify real session/cancel notification",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    await fetch(`${httpBase}/api/projects/${project.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动一个会被插话的实时任务" }),
    });

    await vi.waitFor(
      () => {
        expect(fs.existsSync(path.join(stateDir, "worker-started.flag"))).toBe(true);
      },
      { timeout: 6000 },
    );

    const dispatchRes = await fetch(`${httpBase}/api/projects/${project.id}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const dispatchJson = (await dispatchRes.json()) as {
      jobs: Array<{ id: string; status: string }>;
    };
    const jobId = dispatchJson.jobs[0]!.id;

    const t0 = Date.now();
    const steerRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/workers/${jobId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "马上改为即时响应方案", interrupt: true }),
      },
    );
    const steerElapsed = Date.now() - t0;
    expect(steerRes.status).toBe(200);
    expect(steerElapsed).toBeLessThan(2000);
    await vi.waitFor(
      () => {
        expect(fs.readFileSync(path.join(stateDir, "cancel-id.log"), "utf8")).toContain(
          "notification",
        );
      },
      { timeout: 3000 },
    );

    await vi.waitFor(
      async () => {
        const logsRes = await fetch(
          `${httpBase}/api/projects/${project.id}/dispatch/workers/${jobId}/logs`,
          { headers: { Cookie: cookie } },
        );
        const logsJson = (await logsRes.json()) as {
          job: { status: string };
          entries: Array<{ kind: string; body: string; deliveryStatus?: string | null }>;
        };
        expect(logsJson.job.status).toBe("running");
        expect(
          logsJson.entries.some(
            (e) =>
              e.kind === "user_prompt" &&
              e.body === "马上改为即时响应方案" &&
              e.deliveryStatus === "delivered",
          ),
        ).toBe(true);
        expect(
          logsJson.entries.some(
            (e) =>
              e.kind === "assistant_message" &&
              e.body.includes("收到实时插话，已立刻切换方案并回应制作人"),
          ),
        ).toBe(true);
      },
      { timeout: 6000 },
    );
  }, 10_000);

  it("marks producer direct messages as 'read' when worker_check_inputs consumes them mid-turn and prevents duplicate re-delivery", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.serializeSendPromptBehindTurn = true;
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let workerMcpUrl = "";
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((res) => {
      releaseTurn = res;
    });
    cleanups.push(async () => releaseTurn());
    let ready!: () => void;
    const started = new Promise<void>((res) => {
      ready = res;
    });
    const followUpPrompts: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-read";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "验证 worker_check_inputs 已读状态",
            mandate: "验证盘中读取追单不重复投递。",
            roleLabel: "程序",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      workerMcpUrl = mcpHttpUrl!;
      ready();
      await turnGate;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已读取追单并完成收口",
      });
    };

    fakeDriver.onWorkerPrompt = async ({ text }) => {
      followUpPrompts.push(text);
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试盘中已读回执" }),
    });
    await started;

    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "顺便检查边界条件", interrupt: false }),
      },
    );
    expect(sendRes.status).toBe(200);
    const sent = (await sendRes.json()) as { entry: { id: string } };

    const checked = (await callMcpTool(workerMcpUrl, "worker_check_inputs", {})) as {
      inputs: Array<{ text: string }>;
    };
    expect(checked.inputs.some((i) => i.text === "顺便检查边界条件")).toBe(true);

    const logsAfterCheck = (await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    ).then((r) => r.json())) as {
      entries: Array<{ id: string; deliveryStatus?: string | null }>;
    };
    expect(logsAfterCheck.entries.find((e) => e.id === sent.entry.id)?.deliveryStatus).toBe(
      "read",
    );

    releaseTurn();
    await new Promise((r) => setTimeout(r, 150));
    expect(followUpPrompts.filter((p) => p.includes("顺便检查边界条件"))).toHaveLength(0);
  });

  it("extracts readable toolInputSummary, toolDurationMs, unwrapped toolOutputPreview, ACP plan checklists, and trailing streamed chunks", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((res) => {
      releaseWorker = res;
    });
    cleanups.push(async () => releaseWorker());
    let workerReady!: () => void;
    const workerStarted = new Promise<void>((res) => {
      workerReady = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-rich";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "验证可读工具与计划流解析",
            mandate: "验证语义化工具输入输出与尾部实时刷新。",
            roleLabel: "程序",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    fakeDriver.onWorkerSession = async ({ sessionId, onUpdate }) => {
      onUpdate?.({
        sessionId,
        type: "plan",
        raw: {
          update: {
            sessionUpdate: "plan",
            entries: [
              { content: "排查组件卡顿", status: "completed", priority: "high" },
              { content: "重构实时输出流", status: "in_progress", priority: "high" },
            ],
          },
        },
      });
      onUpdate?.({
        sessionId,
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tc-read-1",
            title: "read_file",
            kind: "read",
            status: "in_progress",
            rawInput: {
              Path: "/Volumes/FData/GameStudio/.gamestudio/worktrees/06ae009c-worker-worker/apps/web/src/App.tsx",
            },
          },
        },
      });
      await new Promise((r) => setTimeout(r, 15));
      onUpdate?.({
        sessionId,
        type: "tool_call_update",
        raw: {
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tc-read-1",
            status: "completed",
            rawOutput: {
              content: [
                { type: "text", text: "Showing lines 1-31 of 31\n1: import { AppShell }..." },
              ],
            },
          },
        },
      });
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "第一段实时文字，",
      });
      onUpdate?.({
        sessionId,
        type: "agent_message_chunk",
        text: "紧接着是尾部实时文字。",
      });
      workerReady();
      await workerGate;
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试可读性与尾部刷新" }),
    });
    await workerStarted;

    await vi.waitFor(
      async () => {
        const logsRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
          { headers: { Cookie: cookie } },
        );
        const logsJson = (await logsRes.json()) as {
          entries: Array<{
            kind: string;
            subject: string;
            body: string;
            toolCallId?: string | null;
            toolInputSummary?: string | null;
            toolDurationMs?: number | null;
            toolOutputPreview?: string | null;
          }>;
        };

        const tool = logsJson.entries.find((e) => e.toolCallId === "tc-read-1");
        expect(tool).toBeDefined();
        expect(tool?.toolInputSummary).toBe("apps/web/src/App.tsx");
        expect(tool?.toolDurationMs).toBeGreaterThanOrEqual(0);
        expect(tool?.toolOutputPreview).toContain("Showing lines 1-31");
        expect(tool?.toolOutputPreview).not.toContain('{"content":[{"type":"text"');

        const plan = logsJson.entries.find(
          (e) => e.kind === "progress_report" && e.subject === "plan",
        );
        expect(plan).toBeDefined();
        expect(plan?.body).toContain("排查组件卡顿");
        expect(plan?.body).toContain("重构实时输出流");

        const msg = logsJson.entries.find((e) => e.kind === "assistant_message");
        expect(msg?.body).toBe("第一段实时文字，紧接着是尾部实时文字。");
      },
      { timeout: 3000 },
    );

    releaseWorker();
  });

  it("settles lingering running tool_call entries when worker calls worker_report(ready) or stops without emitting tool_call_update(completed), and normalizes historical running rows on read", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let firstTicketId = "";
    let secondTicketId = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-settle";
      const isSecond = prompt.includes("第二个被停止的任务");
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: isSecond ? "会被手动停止的任务" : "验证结束态汇报不再转圈",
            mandate: "验证 tool_call 在 worker 结束或终止后正确收敛。",
            roleLabel: "程序",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      if (isSecond) {
        secondTicketId = routed.results[0]?.ticketId ?? "";
      } else {
        firstTicketId = routed.results[0]?.ticketId ?? "";
      }
    };

    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((res) => {
      releaseSecond = res;
    });
    cleanups.push(async () => releaseSecond());
    let secondStartedReady!: () => void;
    const secondStarted = new Promise<void>((res) => {
      secondStartedReady = res;
    });

    fakeDriver.onWorkerSession = async ({ sessionId, ticketId, mcpHttpUrl, onUpdate }) => {
      if (ticketId === firstTicketId) {
        onUpdate?.({
          sessionId,
          type: "tool_call",
          raw: {
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "tc-report-final",
              title: "mcp_gs-worker_worker_report",
              kind: "other",
              status: "in_progress",
              rawInput: {
                state: "ready",
                summary: "已完成最新 Android IL2CPP ARM64 安装包构建",
              },
            },
          },
        });
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "已完成最新 Android IL2CPP ARM64 安装包构建",
        });
        // Simulate SIGTERM killing the subprocess right before it could emit tool_call_update(completed)
        throw new Error("ACP subprocess exited (code 143) while awaiting response.");
      }

      onUpdate?.({
        sessionId,
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "tc-stop-1",
            title: "run_command",
            kind: "execute",
            status: "in_progress",
            rawInput: { command: "sleep 60" },
          },
        },
      });
      secondStartedReady();
      await secondGate;
    };

    const wsUrl = `${httpBase.replace(/^http/, "ws")}/ws/client`;
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    const wsEvents: Array<{ type?: string; ticketId?: string; entry?: { toolCallId?: string; toolStatus?: string } }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (buf) => {
      try {
        wsEvents.push(JSON.parse(buf.toString("utf8")));
      } catch {}
    });
    cleanups.push(async () => ws.close());

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试结束态汇报不转圈" }),
    });

    await vi.waitFor(
      async () => {
        const logsRes = await fetch(
          `${httpBase}/api/projects/${projectId}/dispatch/workers/${firstTicketId}/logs`,
          { headers: { Cookie: cookie } },
        );
        const logsJson = (await logsRes.json()) as {
          job: { status: string };
          entries: Array<{
            id: string;
            toolCallId?: string | null;
            toolStatus?: string | null;
            streaming?: boolean;
          }>;
        };
        expect(logsJson.job.status).toBe("done");
        const reportTool = logsJson.entries.find((e) => e.toolCallId === "tc-report-final");
        expect(reportTool).toBeDefined();
        expect(reportTool?.toolStatus).toBe("completed");
        expect(reportTool?.streaming).toBe(false);
      },
      { timeout: 5000 },
    );

    expect(
      wsEvents.some(
        (ev) =>
          ev.type === "worker.stream" &&
          ev.ticketId === firstTicketId &&
          ev.entry?.toolCallId === "tc-report-final" &&
          ev.entry?.toolStatus === "completed",
      ),
    ).toBe(true);

    // Historical DB row stuck at tool_status='running' on a finished job must also normalize on read
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO worker_stream_entries (
           id, project_id, ticket_id, assignment_id, seq, role, kind, subject, body,
           tool_call_id, tool_title, tool_kind, tool_status, created_at, updated_at
         ) VALUES (?, ?, ?, NULL, 999, 'assistant', 'tool_call', 'tool_call', '[tool_call:running] mcp_gs-worker_worker_report', 'tc-legacy-stuck', 'mcp_gs-worker_worker_report', 'other', 'running', ?, ?)`,
      )
      .run("wse-legacy-stuck", projectId, firstTicketId, now - 500, now - 500);

    const legacyRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${firstTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    const legacyJson = (await legacyRes.json()) as {
      entries: Array<{ toolCallId?: string | null; toolStatus?: string | null; streaming?: boolean }>;
    };
    const legacyEntry = legacyJson.entries.find((e) => e.toolCallId === "tc-legacy-stuck");
    expect(legacyEntry?.toolStatus).toBe("completed");
    expect(legacyEntry?.streaming).toBe(false);

    // Stop ticket mid-tool -> must settle running tool call immediately
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "第二个被停止的任务" }),
    });
    await secondStarted;
    await server.schedulingOrchestrator.stopTicket(projectId, secondTicketId);

    const stoppedRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${secondTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    const stoppedJson = (await stoppedRes.json()) as {
      job: { status: string };
      entries: Array<{ toolCallId?: string | null; toolStatus?: string | null; streaming?: boolean }>;
    };
    expect(stoppedJson.job.status).toBe("stopped");
    const stoppedTool = stoppedJson.entries.find((e) => e.toolCallId === "tc-stop-1");
    expect(stoppedTool?.toolStatus).toBe("failed");
    expect(stoppedTool?.streaming).toBe(false);
    releaseSecond();
  });

  it("does not let stale delayed stop_session from worker_report(failed) kill a fast-retried attempt reusing the same sessionId", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let targetTicketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-fast-retry";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "Fast retry after failed report",
            mandate: "Verify delayed stop_session from attempt 1 never kills attempt 2.",
            roleLabel: "程序",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      targetTicketId = routed.results[0]?.ticketId ?? "";
    };

    let attempt = 0;
    let firstSessionId = "";
    let attempt2SessionId = "";
    let attempt2ResumeId: string | null | undefined = null;

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, sessionId, resumeSessionId }) => {
      attempt += 1;
      if (attempt === 1) {
        firstSessionId = sessionId;
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "failed",
          summary: "Attempt 1 failed transiently",
        });
        return;
      }
      attempt2SessionId = sessionId;
      attempt2ResumeId = resumeSessionId;
      // Wait past the 150ms stop_session grace delay before completing attempt 2
      await new Promise((r) => setTimeout(r, 220));
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Attempt 2 survived and finished cleanly",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run fast retry verification" }),
    });

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{ id: string; status: string }>;
        };
        expect(json.tickets.find((t) => t.id === targetTicketId)?.status).toBe("failed");
      },
      { timeout: 4000 },
    );

    const retryRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${targetTicketId}/retry`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(retryRes.status).toBe(200);

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{ id: string; status: string }>;
        };
        expect(json.tickets.find((t) => t.id === targetTicketId)?.status).toBe("merged");
      },
      { timeout: 4000 },
    );

    expect(attempt).toBe(2);
    expect(attempt2ResumeId).toBe(firstSessionId);
    expect(attempt2SessionId).toBe(firstSessionId);
  });
});
