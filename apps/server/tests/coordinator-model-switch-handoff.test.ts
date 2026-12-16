import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorkerActivityTracker } from "../src/scheduling/worker-activity-tracker.js";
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

function writeControllableAcpScript(
  filePath: string,
  opts: {
    pidLogFile: string;
    eventLogFile: string;
    providerTag: string;
    initialModel?: string;
    rejectModelSwitch?: boolean;
    useSetModelOnly?: boolean;
  },
): void {
  const script = `
const fs = require("node:fs");
const http = require("node:http");

fs.appendFileSync(${JSON.stringify(opts.pidLogFile)}, String(process.pid) + "\\n");

function logEvent(ev) {
  fs.appendFileSync(${JSON.stringify(opts.eventLogFile)}, JSON.stringify({ pid: process.pid, provider: ${JSON.stringify(opts.providerTag)}, ...ev }) + "\\n");
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

async function hitHttp(url, method, bodyObj) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method,
      headers: bodyObj ? { "Content-Type": "application/json" } : {},
    }, (res) => {
      let out = "";
      res.on("data", (c) => (out += c));
      res.on("end", () => resolve({ status: res.statusCode, body: out }));
    });
    req.on("error", reject);
    if (bodyObj) req.end(JSON.stringify(bodyObj));
    else req.end();
  });
}

let buf = "";
let activeModel = ${JSON.stringify(opts.initialModel ?? "model-a")};
let currentSessionId = ${JSON.stringify(`${opts.providerTag}-sess-`)} + String(process.pid);
let lastMcpUrl = null;
let hasPrompted = false;

process.stdin.on("data", async (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method) {
      logEvent({ kind: "rpc", method: msg.method, model: activeModel, params: msg.params });
    }
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: false,
            mcpCapabilities: { http: true, sse: false },
            promptCapabilities: { embeddedContext: true }
          },
          agentInfo: { name: "ControllableACP", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      const mcpHttp = (msg.params.mcpServers || []).find((s) => s.type === "http");
      if (mcpHttp) {
        lastMcpUrl = mcpHttp.url;
        await hitHttp(mcpHttp.url, "POST", { jsonrpc: "2.0", id: 99, method: "initialize", params: {} });
        await hitHttp(mcpHttp.url, "POST", { jsonrpc: "2.0", id: 100, method: "tools/list", params: {} });
      }
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: currentSessionId,
          configOptions: [
            { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "build", options: [{ value: "build", name: "Build" }, { value: "gs-coordinator", name: "gs-coordinator" }] },
            ${
              opts.useSetModelOnly
                ? ""
                : `{ id: "model", name: "Model", category: "model", type: "select", currentValue: activeModel, options: [{ value: "model-a", name: "Model A" }, { value: "model-b", name: "Model B" }, { value: "model-c", name: "Model C" }, { value: "gemini-3-pro", name: "Gemini 3 Pro" }] }`
            }
          ],
          models: {
            currentModelId: activeModel,
            availableModels: [
              { modelId: "model-a", name: "Model A" },
              { modelId: "model-b", name: "Model B" },
              { modelId: "model-c", name: "Model C" },
              { modelId: "gemini-3-pro", name: "Gemini 3 Pro" }
            ]
          }
        }
      });
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") {
        if (${Boolean(opts.rejectModelSwitch)} && hasPrompted) {
          send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Model switch unsupported in active session" } });
          continue;
        }
        activeModel = String(msg.params.value || activeModel);
      }
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { configOptions: [{ id: msg.params.configId, currentValue: msg.params.value }] }
      });
    } else if (msg.method === "session/set_model") {
      if (${Boolean(opts.rejectModelSwitch)} && hasPrompted) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "session/set_model unsupported" } });
        continue;
      }
      activeModel = String(msg.params.modelId || activeModel);
      send({ jsonrpc: "2.0", id: msg.id, result: { currentModelId: activeModel } });
    } else if (msg.method === "session/prompt") {
      hasPrompted = true;
      const promptText = String(msg.params.prompt?.[0]?.text || "");
      const modelAtStart = activeModel;
      logEvent({ kind: "prompt_start", model: modelAtStart, sessionId: msg.params.sessionId, promptText });
      const gateMatch = /\\[GATE=([^\\]]+)\\]/.exec(promptText);
      if (gateMatch) {
        await hitHttp(gateMatch[1], "GET");
      }
      let mcpOk = true;
      if (lastMcpUrl) {
        const mcpRes = await hitHttp(lastMcpUrl, "POST", { jsonrpc: "2.0", id: 201, method: "tools/list", params: {} });
        mcpOk = mcpRes.status === 200;
      }
      logEvent({ kind: "prompt_finish", model: activeModel, modelAtStart, mcpOk, sessionId: msg.params.sessionId });
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "MODEL=" + activeModel + ";MCP=" + String(mcpOk) + ";PID=" + process.pid + ";" + promptText }
          }
        }
      });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { stopReason: "end_turn" }
      });
    }
  }
});
`;
  fs.writeFileSync(filePath, script, "utf8");
}

function createGateServer() {
  const waiters: Array<() => void> = [];
  let enteredCount = 0;
  let releaseAllFlag = false;
  const enteredWaiters: Array<() => void> = [];

  const server = http.createServer((_req, res) => {
    enteredCount += 1;
    while (enteredWaiters.length > 0) {
      enteredWaiters.shift()!();
    }
    if (releaseAllFlag) {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("released");
      return;
    }
    waiters.push(() => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("released");
    });
  });

  return {
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as { port: number };
      return `http://127.0.0.1:${addr.port}/gate`;
    },
    waitForEntry(targetCount = 1): Promise<void> {
      if (enteredCount >= targetCount) return Promise.resolve();
      return new Promise((resolve) => {
        const check = () => {
          if (enteredCount >= targetCount) resolve();
          else enteredWaiters.push(check);
        };
        enteredWaiters.push(check);
      });
    },
    releaseOne(): void {
      const fn = waiters.shift();
      if (fn) fn();
    },
    releaseAll(): void {
      releaseAllFlag = true;
      while (waiters.length > 0) {
        waiters.shift()!();
      }
    },
    async close(): Promise<void> {
      this.releaseAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("Coordinator Mid-Turn Model Switch & Unified Handoff Pipeline (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupDriverHarness(scriptOpts?: {
    rejectModelSwitch?: boolean;
    useSetModelOnly?: boolean;
  }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-coord-switch-drv-"));
    const db = openDatabase(path.join(tmpRoot, "studio.db"));
    runMigrations(db);
    const queue = new EffectsQueue(db, { sweepIntervalMs: 0 });
    const slots = new WorkerSlots(2);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager(path.join(tmpRoot, "worktrees"));
    const mergeQueue = new MergeQueueService(db, engine, queue, worktrees);
    const gateway = new SchedulingMcpGateway({
      db,
      engine,
      worktrees,
      mergeQueue,
      workerStreams: new WorkerStreamStoreFallback(db),
      activityTracker: new WorkerActivityTracker(),
    });
    await gateway.start();

    const pidLogFile = path.join(tmpRoot, "pids.log");
    const eventLogFile = path.join(tmpRoot, "events.jsonl");
    const ocScript = path.join(tmpRoot, "oc-acp.cjs");
    const agyScript = path.join(tmpRoot, "agy-acp.cjs");
    writeControllableAcpScript(ocScript, {
      pidLogFile,
      eventLogFile,
      providerTag: "opencode2",
      initialModel: "model-a",
      rejectModelSwitch: scriptOpts?.rejectModelSwitch,
      useSetModelOnly: scriptOpts?.useSetModelOnly,
    });
    writeControllableAcpScript(agyScript, {
      pidLogFile,
      eventLogFile,
      providerTag: "antigravity",
      initialModel: "gemini-3-pro",
      rejectModelSwitch: scriptOpts?.rejectModelSwitch,
    });

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: process.execPath,
      args: [ocScript],
      preferredMcpTransport: "http",
      coordinatorModeId: "gs-coordinator",
    });
    registry.registerProvider({
      id: "antigravity",
      displayName: "Antigravity ACP",
      command: process.execPath,
      args: [agyScript],
      preferredMcpTransport: "http",
    });

    const driver = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "data"),
      registry,
      mcpGateway: gateway,
    });

    cleanups.push(async () => {
      await driver.close();
      await gateway.stop();
      await queue.stop();
      db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    return { driver, pidLogFile, eventLogFile, tmpRoot };
  }

  async function setupHttpServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-coord-switch-http-"));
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

    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.5.1",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        defaultModelId: "opencode-go/model-a",
        models: [
          { id: "opencode-go/model-a", name: "Model A" },
          { id: "opencode-go/model-b", name: "Model B" },
          { id: "opencode-go/model-c", name: "Model C" },
        ],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        defaultModelId: "gemini-3-pro",
        models: [
          { id: "gemini-3-pro", name: "Gemini 3 Pro" },
          { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
        ],
      },
    ];

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "coord-switch-test-secret-0123456789abc",
    });

    const server = await buildServer(config, {
      runtimeDriver: fakeDriver,
    });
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
        name: "Switch Test Game",
        idea: "Test mid-turn coordinator model switching",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, repoDir, tmpRoot };
  }

  it("1. Real AcpRuntimeDriver: defers same-CLI switch mid-turn (COI), completes Turn 1 cleanly with active MCP token, then hot-switches in-session on same PID & sessionId before Turn 2", async () => {
    const { driver, pidLogFile, eventLogFile } = await setupDriverHarness();
    const gate = createGateServer();
    cleanups.push(() => gate.close());
    const gateUrl = await gate.listen();
    const projectId = "proj-real-hot-switch";

    const turn1Promise = driver.startCoordinatorTurn({
      projectId,
      providerId: "opencode2",
      modelId: "model-a",
      prompt: `[GATE=${gateUrl}] Turn 1 prompt`,
    });

    await gate.waitForEntry(1);

    // Mid-turn switch request via unified driver switch contract
    const switchReqFn = (
      driver as unknown as {
        requestCoordinatorSwitch?: (
          pid: string,
          spec: { providerId: string; modelId?: string | null; reason?: string },
        ) => Promise<{
          status: string;
          mode: string | null;
          activeProviderId?: string;
          activeModelId?: string | null;
        }>;
      }
    ).requestCoordinatorSwitch;
    expect(typeof switchReqFn).toBe("function");

    const switchRes = await switchReqFn!.call(driver, projectId, {
      providerId: "opencode2",
      modelId: "model-b",
      reason: "studio_settings_updated",
    });
    expect(switchRes).toMatchObject({
      status: "deferred",
      mode: "same_cli_hot_switch",
      activeProviderId: "opencode2",
      activeModelId: "model-a",
    });

    // Warm session must remain alive on original model while Turn 1 is still running
    expect(driver.hasWarmCoordinator(projectId, "opencode2", "model-a")).toBe(true);

    // Release Turn 1 -> must succeed with model-a AND live MCP token
    gate.releaseOne();
    const h1 = await turn1Promise;
    expect(h1.providerId).toBe("opencode2");
    expect(h1.modelId).toBe("model-a");
    expect(h1.text).toContain("MODEL=model-a;MCP=true;");

    // Immediately after Turn 1 settles, warm coordinator must already be hot-switched to model-b on SAME PID/sessionId!
    expect(driver.hasWarmCoordinator(projectId, "opencode2", "model-b")).toBe(true);

    const h2 = await driver.startCoordinatorTurn({
      projectId,
      providerId: "opencode2",
      modelId: "model-b",
      prompt: "Turn 2 prompt",
    });
    expect(h2.sessionId).toBe(h1.sessionId);
    expect(h2.modelId).toBe("model-b");
    expect(h2.text).toContain("MODEL=model-b;MCP=true;");

    const pids = fs.readFileSync(pidLogFile, "utf8").trim().split("\n").filter(Boolean);
    expect(pids).toHaveLength(1);

    const events = fs
      .readFileSync(eventLogFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string; method?: string; model?: string });
    const promptFinishIdx = events.findIndex((e) => e.kind === "prompt_finish" && e.model === "model-a");
    const postTurnSwitchIdx = events.findIndex(
      (e, idx) =>
        idx > promptFinishIdx &&
        e.kind === "rpc" &&
        (e.method === "session/set_config_option" || e.method === "session/set_model"),
    );
    const turn2StartIdx = events.findIndex((e) => e.kind === "prompt_start" && e.model === "model-b");
    expect(promptFinishIdx).toBeGreaterThan(-1);
    expect(postTurnSwitchIdx).toBeGreaterThan(promptFinishIdx);
    expect(turn2StartIdx).toBeGreaterThan(postTurnSwitchIdx);
  }, 15_000);

  it("2. Real AcpRuntimeDriver: turn-safe invalidateAllCoordinators(), same_cli_restart fallback, and cross_cli_handoff never abort active turn", async () => {
    // 2A: invalidateAllCoordinators() during active turn defers until turn ends
    const hA = await setupDriverHarness();
    const gateA = createGateServer();
    cleanups.push(() => gateA.close());
    const gateUrlA = await gateA.listen();
    const pidA = "proj-safe-invalidate";

    const tA1 = hA.driver.startCoordinatorTurn({
      projectId: pidA,
      providerId: "opencode2",
      modelId: "model-a",
      prompt: `[GATE=${gateUrlA}] Turn A1`,
    });
    await gateA.waitForEntry(1);

    // Calling invalidateAllCoordinators mid-turn MUST NOT kill the active child process!
    await hA.driver.invalidateAllCoordinators();
    gateA.releaseOne();
    const resA1 = await tA1;
    expect(resA1.text).toContain("MODEL=model-a;MCP=true;");

    // Next turn spawns fresh session after deferred invalidation completed
    await hA.driver.startCoordinatorTurn({
      projectId: pidA,
      providerId: "opencode2",
      modelId: "model-a",
      prompt: "Turn A2",
    });
    const pidsA = fs.readFileSync(hA.pidLogFile, "utf8").trim().split("\n").filter(Boolean);
    expect(pidsA.length).toBe(2);

    // 2B: Hot-switch rejected by CLI -> falls back cleanly to same_cli_restart AFTER Turn 1 completes
    const hB = await setupDriverHarness({ rejectModelSwitch: true });
    const gateB = createGateServer();
    cleanups.push(() => gateB.close());
    const gateUrlB = await gateB.listen();
    const pidB = "proj-hot-switch-fallback";

    const tB1 = hB.driver.startCoordinatorTurn({
      projectId: pidB,
      providerId: "opencode2",
      modelId: "model-a",
      prompt: `[GATE=${gateUrlB}] Turn B1`,
    });
    await gateB.waitForEntry(1);
    const reqB = (
      hB.driver as unknown as {
        requestCoordinatorSwitch?: (
          pid: string,
          spec: { providerId: string; modelId?: string | null },
        ) => Promise<{ status: string }>;
      }
    ).requestCoordinatorSwitch;
    expect(typeof reqB).toBe("function");
    await reqB!.call(hB.driver, pidB, { providerId: "opencode2", modelId: "model-b" });
    gateB.releaseOne();
    const resB1 = await tB1;
    expect(resB1.text).toContain("MODEL=model-a;MCP=true;");

    const resB2 = await hB.driver.startCoordinatorTurn({
      projectId: pidB,
      providerId: "opencode2",
      modelId: "model-b",
      prompt: "Turn B2",
    });
    expect(resB2.text).toContain("MODEL=model-b;MCP=true;");

    // 2C: Cross-CLI switch mid-turn -> Turn 1 completes on opencode2, Turn 2 runs on antigravity
    const hC = await setupDriverHarness();
    const gateC = createGateServer();
    cleanups.push(() => gateC.close());
    const gateUrlC = await gateC.listen();
    const pidC = "proj-cross-cli-drv";

    const tC1 = hC.driver.startCoordinatorTurn({
      projectId: pidC,
      providerId: "opencode2",
      modelId: "model-a",
      prompt: `[GATE=${gateUrlC}] Turn C1`,
    });
    await gateC.waitForEntry(1);
    const reqC = (
      hC.driver as unknown as {
        requestCoordinatorSwitch?: (
          pid: string,
          spec: { providerId: string; modelId?: string | null },
        ) => Promise<{ status: string; mode: string | null }>;
      }
    ).requestCoordinatorSwitch;
    const swC = await reqC!.call(hC.driver, pidC, {
      providerId: "antigravity",
      modelId: "gemini-3-pro",
    });
    expect(swC.mode).toBe("cross_cli_handoff");
    gateC.releaseOne();
    const resC1 = await tC1;
    expect(resC1.providerId).toBe("opencode2");
    expect(resC1.text).toContain("MODEL=model-a;MCP=true;");

    const resC2 = await hC.driver.startCoordinatorTurn({
      projectId: pidC,
      providerId: "antigravity",
      modelId: "gemini-3-pro",
      prompt: "Turn C2",
    });
    expect(resC2.providerId).toBe("antigravity");
    expect(resC2.modelId).toBe("gemini-3-pro");
  }, 20_000);

  it("3. Full-stack HTTP PATCH /api/studio/settings mid-turn coalesces switches, keeps Turn 1 on old model with 0 errors, records handoff trace, and applies new model on Turn 2", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupHttpServer(fakeDriver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-a",
      }),
    });

    let releaseTurn1!: () => void;
    let turn1Entered!: () => void;
    const turn1EnteredPromise = new Promise<void>((r) => {
      turn1Entered = r;
    });
    const turn1GatePromise = new Promise<void>((r) => {
      releaseTurn1 = r;
    });
    let turnCount = 0;
    cleanups.push(async () => {
      releaseTurn1?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, modelId }) => {
      turnCount += 1;
      if (turnCount === 1) {
        turn1Entered();
        await turn1GatePromise;
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: `Turn 1 completed on ${modelId}`,
        });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: `Turn 2 completed on ${modelId}`,
      });
    };

    const msg1Res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "第一轮消息" }),
    });
    expect(msg1Res.status).toBe(202);
    await turn1EnteredPromise;

    // Switch A -> B, then quickly B -> C while Turn 1 is active
    const patch1Res = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-b",
      }),
    });
    expect(patch1Res.status).toBe(200);

    const patch2Res = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-c",
      }),
    });
    expect(patch2Res.status).toBe(200);
    const patch2Json = (await patch2Res.json()) as {
      pendingCoordinatorSwitches?: Array<{
        scope: string;
        projectId: string | null;
        fromModelId: string | null;
        toModelId: string | null;
        mode: string;
      }>;
    };
    expect(Array.isArray(patch2Json.pendingCoordinatorSwitches)).toBe(true);
    expect(patch2Json.pendingCoordinatorSwitches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: "project",
          projectId,
          fromModelId: "opencode-go/model-a",
          toModelId: "opencode-go/model-c",
          mode: "same_cli_hot_switch",
        }),
      ]),
    );

    // While Turn 1 is active, dispatch state must keep effectiveDispatcherModel on model-a + expose pendingCoordinatorSwitch
    const midDispatchRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const midDispatch = (await midDispatchRes.json()) as {
      thread: {
        effectiveDispatcherAgent?: string;
        effectiveDispatcherModel?: string | null;
        pendingCoordinatorSwitch?: {
          fromModelId: string | null;
          toModelId: string | null;
          mode: string;
        } | null;
      };
    };
    expect(midDispatch.thread.effectiveDispatcherModel).toBe("opencode-go/model-a");
    expect(midDispatch.thread.pendingCoordinatorSwitch).toMatchObject({
      fromModelId: "opencode-go/model-a",
      toModelId: "opencode-go/model-c",
      mode: "same_cli_hot_switch",
    });

    // Never invalidated mid-turn
    expect(fakeDriver.invalidatedCoordinators).not.toContain(projectId);

    // Release Turn 1
    releaseTurn1();

    await vi.waitFor(
      async () => {
        const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const json = (await res.json()) as {
          thread: {
            status: string;
            effectiveDispatcherModel?: string | null;
            pendingCoordinatorSwitch?: unknown;
          };
          messages: Array<{ role: string; kind: string; contentMd: string }>;
        };
        expect(json.messages.some((m) => m.contentMd.includes("Turn 1 completed on opencode-go/model-a"))).toBe(true);
        expect(json.messages.some((m) => m.kind === "error")).toBe(false);
        expect(json.thread.status).not.toBe("error");
        expect(json.thread.effectiveDispatcherModel).toBe("opencode-go/model-c");
        expect(json.thread.pendingCoordinatorSwitch ?? null).toBeNull();
      },
      { timeout: 5000 },
    );

    // Execution trace records coordinator_handoff
    const traceRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace`, {
      headers: { Cookie: cookie },
    });
    expect(traceRes.status).toBe(200);
    const traceJson = (await traceRes.json()) as {
      steps: Array<{ kind: string; agentId?: string | null; modelId?: string | null }>;
    };
    expect(
      traceJson.steps.some(
        (s) => s.kind === "coordinator_handoff" && s.modelId === "opencode-go/model-c",
      ),
    ).toBe(true);

    // Turn 2 runs on model-c
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "第二轮消息" }),
    });
    await vi.waitFor(() => {
      expect(fakeDriver.coordinatorTurns.length).toBeGreaterThanOrEqual(2);
    }, { timeout: 5000 });
    expect(fakeDriver.coordinatorTurns[0]).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/model-a",
    });
    expect(fakeDriver.coordinatorTurns[1]).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/model-c",
    });
  }, 15_000);

  it("4. Full-stack HTTP cross-CLI switch mid-turn completes Turn 1 cleanly and injects unified high-fidelity handoff context into Turn 2", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupHttpServer(fakeDriver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-a",
      }),
    });

    let releaseTurn1!: () => void;
    let turn1Entered!: () => void;
    const turn1EnteredPromise = new Promise<void>((r) => {
      turn1Entered = r;
    });
    const turn1GatePromise = new Promise<void>((r) => {
      releaseTurn1 = r;
    });
    const capturedPrompts: string[] = [];
    cleanups.push(async () => {
      releaseTurn1?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt, providerId, modelId }) => {
      capturedPrompts.push(prompt);
      if (capturedPrompts.length === 1) {
        turn1Entered();
        await turn1GatePromise;
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: `第1轮在 ${providerId}/${modelId} 原上下文内完整完成`,
        });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: `第2轮由 ${providerId}/${modelId} 接力完成`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请确认第一轮上下文" }),
    });
    await turn1EnteredPromise;

    // Cross-CLI switch mid-turn
    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "antigravity",
        dispatcherModel: "gemini-3-pro",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      pendingCoordinatorSwitches?: Array<{ mode: string; toProviderId: string; toModelId: string }>;
    };
    expect(patchJson.pendingCoordinatorSwitches?.[0]).toMatchObject({
      mode: "cross_cli_handoff",
      toProviderId: "antigravity",
      toModelId: "gemini-3-pro",
    });

    releaseTurn1();
    await vi.waitFor(
      async () => {
        const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const json = (await res.json()) as {
          thread: { effectiveDispatcherAgent?: string; pendingCoordinatorSwitch?: unknown };
          messages: Array<{ contentMd: string; kind: string }>;
        };
        expect(json.messages.some((m) => m.contentMd.includes("原上下文内完整完成"))).toBe(true);
        expect(json.messages.some((m) => m.kind === "error")).toBe(false);
        expect(json.thread.effectiveDispatcherAgent).toBe("antigravity");
        expect(json.thread.pendingCoordinatorSwitch ?? null).toBeNull();
      },
      { timeout: 5000 },
    );

    // Send Turn 2 -> must run on antigravity/gemini-3-pro AND receive unified coordinator handoff context!
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请基于上一轮继续" }),
    });
    await vi.waitFor(() => {
      expect(capturedPrompts.length).toBeGreaterThanOrEqual(2);
    }, { timeout: 5000 });

    expect(fakeDriver.coordinatorTurns[1]).toMatchObject({
      providerId: "antigravity",
      modelId: "gemini-3-pro",
    });
    expect(capturedPrompts[1]).toContain("opencode2");
    expect(capturedPrompts[1]).toContain("opencode-go/model-a");
    expect(capturedPrompts[1]).toContain("antigravity");
    expect(capturedPrompts[1]).toContain("请确认第一轮上下文");
    expect(capturedPrompts[1]).toContain("原上下文内完整完成");
  }, 15_000);

  it("5. Global coordinator mid-turn switch, project thread override switch, A->B->A switch-back cancellation, and unrelated settings isolation", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupHttpServer(fakeDriver);

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-a",
      }),
    });

    // 5A: Global coordinator mid-turn switch
    let releaseGlobal1!: () => void;
    let enteredGlobal1!: () => void;
    const enteredGlobal1P = new Promise<void>((r) => {
      enteredGlobal1 = r;
    });
    const gateGlobal1P = new Promise<void>((r) => {
      releaseGlobal1 = r;
    });
    let globalCall = 0;
    cleanups.push(async () => {
      releaseGlobal1?.();
      releaseProj1?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ role, mcpHttpUrl, modelId }) => {
      if (role === "global_coordinator") {
        globalCall += 1;
        if (globalCall === 1) {
          enteredGlobal1();
          await gateGlobal1P;
          await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
            text: `Global turn 1 on ${modelId}`,
          });
          return;
        }
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: `Global turn 2 on ${modelId}`,
        });
        return;
      }
    };

    const g1Res = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "查询工作室状态" }),
    });
    expect(g1Res.status).toBe(202);
    await enteredGlobal1P;

    const gPatchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/model-b",
      }),
    });
    expect(gPatchRes.status).toBe(200);

    const gStateMid = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      thread: {
        effectiveDispatcherModel?: string | null;
        pendingCoordinatorSwitch?: { scope: string; toModelId: string | null } | null;
      };
    };
    expect(gStateMid.thread.effectiveDispatcherModel).toBe("opencode-go/model-a");
    expect(gStateMid.thread.pendingCoordinatorSwitch).toMatchObject({
      scope: "global",
      toModelId: "opencode-go/model-b",
    });

    releaseGlobal1();
    await vi.waitFor(
      async () => {
        const gStateAfter = (await (
          await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
        ).json()) as {
          thread: {
            effectiveDispatcherModel?: string | null;
            pendingCoordinatorSwitch?: unknown;
          };
          messages: Array<{ contentMd: string; kind: string }>;
        };
        expect(gStateAfter.messages.some((m) => m.contentMd.includes("Global turn 1 on opencode-go/model-a"))).toBe(true);
        expect(gStateAfter.messages.some((m) => m.kind === "error")).toBe(false);
        expect(gStateAfter.thread.effectiveDispatcherModel).toBe("opencode-go/model-b");
        expect(gStateAfter.thread.pendingCoordinatorSwitch ?? null).toBeNull();
      },
      { timeout: 5000 },
    );

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "通用总控第二轮" }),
    });
    await vi.waitFor(
      async () => {
        const gState2 = (await (
          await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
        ).json()) as { messages: Array<{ contentMd: string }> };
        expect(gState2.messages.some((m) => m.contentMd.includes("Global turn 2 on opencode-go/model-b"))).toBe(true);
      },
      { timeout: 5000 },
    );

    // 5B + 5C + 5D: Project thread override mid-turn, A->B->A cancellation, and unrelated settings isolation
    let releaseProj1!: () => void;
    let enteredProj1!: () => void;
    const enteredProj1P = new Promise<void>((r) => {
      enteredProj1 = r;
    });
    const gateProj1P = new Promise<void>((r) => {
      releaseProj1 = r;
    });
    let projTurn = 0;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, modelId }) => {
      projTurn += 1;
      if (projTurn === 1) {
        enteredProj1();
        await gateProj1P;
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: `Proj turn 1 on ${modelId}`,
        });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "coord_reply", {
        text: `Proj turn 2 on ${modelId}`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "项目第一轮" }),
    });
    await enteredProj1P;

    // 5D: Unrelated settings update MUST NOT produce pending switch or invalidate warm coordinators
    const invBefore = fakeDriver.invalidatedCoordinators.length;
    const unrelatedRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerModel: "gemini-2.5-flash",
        maxConcurrentWorkers: 4,
      }),
    });
    const unrelatedJson = (await unrelatedRes.json()) as {
      pendingCoordinatorSwitches?: unknown[];
    };
    expect(unrelatedJson.pendingCoordinatorSwitches ?? []).toEqual([]);
    expect(fakeDriver.invalidatedCoordinators.length).toBe(invBefore);

    // 5C: Switch B -> A (back to currently running model-b) cancels pending switch!
    const tPatchB = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ dispatcherModel: "opencode-go/model-c" }),
    });
    expect(tPatchB.status).toBe(200);
    const tPatchBJson = (await tPatchB.json()) as {
      pendingCoordinatorSwitch?: { toModelId: string | null } | null;
    };
    expect(tPatchBJson.pendingCoordinatorSwitch?.toModelId).toBe("opencode-go/model-c");

    const tPatchBack = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ dispatcherModel: "opencode-go/model-b" }),
    });
    const tPatchBackJson = (await tPatchBack.json()) as {
      pendingCoordinatorSwitch?: unknown;
    };
    expect(tPatchBackJson.pendingCoordinatorSwitch ?? null).toBeNull();

    // 5B: Finally set project override to model-c mid-turn -> completes Turn 1 on model-b, applies model-c for Turn 2
    const tPatchFinal = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ dispatcherModel: "opencode-go/model-c" }),
    });
    const tPatchFinalJson = (await tPatchFinal.json()) as {
      pendingCoordinatorSwitch?: { toModelId: string | null } | null;
    };
    expect(tPatchFinalJson.pendingCoordinatorSwitch?.toModelId).toBe("opencode-go/model-c");

    releaseProj1();
    await vi.waitFor(
      async () => {
        const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const json = (await res.json()) as {
          thread: { effectiveDispatcherModel?: string | null; pendingCoordinatorSwitch?: unknown };
          messages: Array<{ contentMd: string }>;
        };
        expect(json.messages.some((m) => m.contentMd.includes("Proj turn 1 on opencode-go/model-b"))).toBe(true);
        expect(json.thread.effectiveDispatcherModel).toBe("opencode-go/model-c");
        expect(json.thread.pendingCoordinatorSwitch ?? null).toBeNull();
      },
      { timeout: 5000 },
    );
  }, 20_000);
});

class WorkerStreamStoreFallback {
  constructor(private readonly db: ReturnType<typeof openDatabase>) {}
  listEntries() {
    return [];
  }
  appendEntry() {
    throw new Error("unused");
  }
  recordSystemEvent() {}
  flushActiveTurn() {}
}
