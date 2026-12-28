import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_GLOBAL_SCOPE_ID } from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import {
  AcpClient,
  buildSanitizedAcpEnv,
  evaluatePermissionRequest,
  resolveAcpInitializeTimeoutMs,
  resolveAcpSessionTimeoutMs,
} from "../src/scheduling/acp-client.js";
import {
  AcpProviderRegistry,
  pickPreferredSubscriptionModel,
  writeOpenCodeCoordinatorConfig,
} from "../src/scheduling/acp-provider-registry.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { runStdioMcpBridge } from "../src/scheduling/mcp-stdio-bridge.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { WorkerActivityTracker } from "../src/scheduling/worker-activity-tracker.js";
import {
  COORDINATOR_SANDBOX_POLICY,
  EXPLORER_SANDBOX_POLICY,
  GLOBAL_COORDINATOR_SANDBOX_POLICY,
  INTEGRATOR_SANDBOX_POLICY,
  WORKER_SANDBOX_POLICY,
  resolveMcpServerName,
} from "../src/scheduling/runtime-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function writeFakeAcpScript(
  filePath: string,
  opts: {
    httpMcp?: boolean;
    requestTools?: boolean;
    pidLogFile?: string;
    supportLoadSession?: boolean;
    failLoadSession?: boolean;
    methodLogFile?: string;
  },
): void {
  const script = `
const fs = require("node:fs");
const http = require("node:http");
${opts.pidLogFile ? `fs.appendFileSync(${JSON.stringify(opts.pidLogFile)}, String(process.pid) + "\\n");` : ""}
let buf = "";
let currentSessionId = "fake-sess-1";
const pendingPermResolvers = new Map();
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}
function logMethod(m) {
  ${opts.methodLogFile ? `fs.appendFileSync(${JSON.stringify(opts.methodLogFile)}, m + "\\n");` : ""}
}
async function hitHttpMcp(url, bodyObj) {
  return new Promise((resolve) => {
    try {
      const req = http.request(url, { method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
        let out = "";
        res.on("data", c => out += c);
        res.on("end", () => resolve({ status: res.statusCode, body: out }));
      });
      req.on("error", (e) => resolve({ status: 0, err: e.message }));
      req.end(JSON.stringify(bodyObj));
    } catch (e) { resolve({ status: 0, err: String(e) }); }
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
    if (msg.method) logMethod(msg.method);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: ${Boolean(opts.supportLoadSession)},
            mcpCapabilities: { http: ${Boolean(opts.httpMcp)}, sse: false },
            promptCapabilities: { embeddedContext: true }
          },
          agentInfo: { name: "FakeACP", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/load") {
      if (${Boolean(opts.failLoadSession)}) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32004, message: "Session not found" }
        });
      } else {
        const mcpHttp = (msg.params.mcpServers || []).find(s => s.type === "http");
        if (mcpHttp) {
          await hitHttpMcp(mcpHttp.url, { jsonrpc: "2.0", id: 97, method: "initialize", params: {} });
          await hitHttpMcp(mcpHttp.url, { jsonrpc: "2.0", id: 98, method: "tools/list", params: {} });
        }
        currentSessionId = msg.params.sessionId || currentSessionId;
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: currentSessionId,
            configOptions: [
              { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "build", options: [{ value: "build", name: "Build" }] }
            ]
          }
        });
      }
    } else if (msg.method === "session/new") {
      // Simulate probing HTTP MCP server if given
      const mcpHttp = (msg.params.mcpServers || []).find(s => s.type === "http");
      if (mcpHttp) {
        await hitHttpMcp(mcpHttp.url, { jsonrpc: "2.0", id: 99, method: "initialize", params: {} });
        await hitHttpMcp(mcpHttp.url, { jsonrpc: "2.0", id: 100, method: "tools/list", params: {} });
      }
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: currentSessionId,
          configOptions: [
            { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "build", options: [{ value: "build", name: "Build" }, { value: "gs-coordinator", name: "gs-coordinator" }] }
          ]
        }
      });
    } else if (msg.method === "session/set_config_option") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { configOptions: [{ id: msg.params.configId, currentValue: msg.params.value }] }
      });
    } else if (msg.method === "session/prompt") {
      if (${Boolean(opts.requestTools)}) {
        // Ask permission for forbidden 'read' tool and await response like a real ACP agent
        await new Promise((resolvePerm) => {
          pendingPermResolvers.set("perm-read", resolvePerm);
          send({
            jsonrpc: "2.0",
            id: "perm-read",
            method: "session/request_permission",
            params: {
              sessionId: msg.params.sessionId,
              toolCall: { kind: "read", title: "Read file", rawInput: { path: "/etc/passwd" } },
              options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }]
            }
          });
        });
      }
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ECHO:" + (msg.params.prompt?.[0]?.text || "") } }
        }
      });
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { stopReason: "end_turn", envLeak: process.env.ORCA_AGENT_SESSION_ID || null }
      });
    } else if (msg.method === "session/cancel") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.id !== undefined && msg.result !== undefined) {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: currentSessionId,
          update: { sessionUpdate: "permission_probe_result", content: { type: "text", text: JSON.stringify(msg.result) } }
        }
      });
      const r = pendingPermResolvers.get(String(msg.id));
      if (r) { pendingPermResolvers.delete(String(msg.id)); r(); }
    }
  }
});
`;
  fs.writeFileSync(filePath, script, "utf8");
}

describe("Self-Hosted ACP Driver, Provider Registry & MCP Sandbox (TDD)", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;
  let queue: EffectsQueue;
  let slots: WorkerSlots;
  let engine: SchedulingEngine;
  let worktrees: WorktreeManager;
  let mergeQueue: MergeQueueService;
  let gateway: SchedulingMcpGateway;
  const projectId = "proj-acp-test";

  beforeEach(async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-acp-tests-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "acp-proj", "ACP Proj", "web", 10, now, now);

    queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    slots = new WorkerSlots(3);
    engine = new SchedulingEngine(db, queue, slots);
    worktrees = new WorktreeManager();
    mergeQueue = new MergeQueueService(db, engine, worktrees);
    gateway = new SchedulingMcpGateway({
      engine,
      mergeQueue,
    });
    await gateway.start();
  });

  afterEach(async () => {
    await gateway?.stop();
    await queue?.stop();
    try {
      if (db?.open) db.close();
    } catch {}
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("evaluates tool sandbox policies strictly for coordinator vs workspace-contained worker", () => {
    // Coordinator blocks read, write, bash, glob, grep, browser, subagent; allows coord_* MCP tools
    const readDenial = evaluatePermissionRequest(COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "read", title: "Read source file", rawInput: { path: "/Volumes/FData/GameStudio/package.json" } },
      options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
    });
    expect(readDenial.allowed).toBe(false);
    expect(readDenial.optionId).toBe("deny_1");

    const bashDenial = evaluatePermissionRequest(COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "execute", title: "Run bash command", rawInput: { command: "ls" } },
      options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
    });
    expect(bashDenial.allowed).toBe(false);

    const codeModeAllow = evaluatePermissionRequest(COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "other", name: "execute", title: "execute" },
      options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
    });
    expect(codeModeAllow.allowed).toBe(true);

    const mcpAllow = evaluatePermissionRequest(COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "mcp", title: "gs-coord:coord_route", name: "coord_route" },
      options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
    });
    expect(mcpAllow.allowed).toBe(true);
    expect(mcpAllow.optionId).toBe("allow_1");

    // Global coordinator enforces the same strict sandbox, allows gsglobal MCP & execute wrapper, blocks opencode.worktree_list
    expect(resolveMcpServerName("global_coordinator")).toBe("gsglobal");
    expect(resolveMcpServerName("coordinator")).toBe("gs-coordinator");

    const globalMcpAllow = evaluatePermissionRequest(GLOBAL_COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "mcp", title: "gsglobal:global_coord_route", name: "global_coord_route" },
      options: [{ optionId: "allow_g", kind: "allow_once" }, { optionId: "deny_g", kind: "reject_once" }],
    });
    expect(globalMcpAllow.allowed).toBe(true);

    const globalCodeModeAllow = evaluatePermissionRequest(GLOBAL_COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "other", name: "execute", title: "execute" },
      options: [{ optionId: "allow_g", kind: "allow_once" }, { optionId: "deny_g", kind: "reject_once" }],
    });
    expect(globalCodeModeAllow.allowed).toBe(true);

    const globalWorktreeDeny = evaluatePermissionRequest(GLOBAL_COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "other", name: "worktree_list", title: "opencode.worktree_list" },
      options: [{ optionId: "allow_g", kind: "allow_once" }, { optionId: "deny_g", kind: "reject_once" }],
    });
    expect(globalWorktreeDeny.allowed).toBe(false);
    expect(globalWorktreeDeny.optionId).toBe("deny_g");

    const globalReadDeny = evaluatePermissionRequest(GLOBAL_COORDINATOR_SANDBOX_POLICY, {
      toolCall: { kind: "read", title: "Read file", rawInput: { path: "/etc/hosts" } },
      options: [{ optionId: "allow_g", kind: "allow_once" }, { optionId: "deny_g", kind: "reject_once" }],
    });
    expect(globalReadDeny.allowed).toBe(false);

    // Worker allows writes inside assigned worktree, rejects path traversal outside worktree
    const wtPolicy = {
      ...WORKER_SANDBOX_POLICY,
      allowedWorkspaceRoot: path.join(tmpRoot, "wt-a"),
    };
    fs.mkdirSync(wtPolicy.allowedWorkspaceRoot, { recursive: true });

    const insideRes = evaluatePermissionRequest(wtPolicy, {
      toolCall: { kind: "edit", title: "Edit inside worktree", rawInput: { filePath: path.join(wtPolicy.allowedWorkspaceRoot, "src/main.ts") } },
      options: [{ optionId: "allow_w", kind: "allow_once" }, { optionId: "deny_w", kind: "reject_once" }],
    });
    expect(insideRes.allowed).toBe(true);

    const escapeRes = evaluatePermissionRequest(wtPolicy, {
      toolCall: { kind: "edit", title: "Edit host file", rawInput: { filePath: "/etc/hosts" } },
      options: [{ optionId: "allow_w", kind: "allow_once" }, { optionId: "deny_w", kind: "reject_once" }],
    });
    expect(escapeRes.allowed).toBe(false);
  });

  it("strips Orca and host Antigravity env vars from spawned ACP processes", () => {
    const clean = buildSanitizedAcpEnv({
      PATH: "/usr/bin",
      ORCA_AGENT_SESSION_ID: "leak-id",
      ORCA_AGENT_SESSION_SPAWN_TOKEN: "leak-tok",
      ORCA_CHAT_SCRATCH_DIR: "/tmp/leak",
      ANTIGRAVITY_SOURCE_METADATA: "leak-meta",
      ANTIGRAVITY_APP_DATA_DIR: "/tmp/agy",
    });
    expect(clean.ORCA_AGENT_SESSION_ID).toBeUndefined();
    expect(clean.ORCA_AGENT_SESSION_SPAWN_TOKEN).toBeUndefined();
    expect(clean.ORCA_CHAT_SCRATCH_DIR).toBeUndefined();
    expect(clean.ANTIGRAVITY_SOURCE_METADATA).toBeUndefined();
    expect(clean.ANTIGRAVITY_APP_DATA_DIR).toBeUndefined();
    expect(clean.PATH).toBe("/usr/bin");
  });

  it("drives fake ACP subprocess lifecycle, handles permission denials, and records streaming updates", async () => {
    const fakeAgentPath = path.join(tmpRoot, "fake-acp.cjs");
    writeFakeAcpScript(fakeAgentPath, { httpMcp: true, requestTools: true });

    const client = new AcpClient({
      command: process.execPath,
      args: [fakeAgentPath],
      cwd: tmpRoot,
      sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
      extraEnv: { ORCA_AGENT_SESSION_ID: "should-be-stripped" },
    });

    const updates: string[] = [];
    client.onUpdate((u) => updates.push(JSON.stringify(u)));

    const init = await client.initialize();
    expect(init.agentInfo?.name).toBe("FakeACP");
    expect(init.supportsHttpMcp).toBe(true);

    const sess = await client.newSession({ cwd: tmpRoot, mcpServers: [] });
    expect(sess.sessionId).toBe("fake-sess-1");

    const promptRes = await client.prompt(sess.sessionId, "Dispatch UI task");
    expect(promptRes.text).toContain("ECHO:Dispatch UI task");
    expect(updates.some((u) => u.includes("deny"))).toBe(true);

    await client.close();
  });

  it("supports extensible ACP provider discovery and custom provider registration (claude/codex readiness)", async () => {
    const fakeAcpPath = path.join(tmpRoot, "custom-claude-acp.cjs");
    writeFakeAcpScript(fakeAcpPath, { httpMcp: true });

    const registry = new AcpProviderRegistry();
    expect(registry.listDescriptors().map((d) => d.id)).toEqual(
      expect.arrayContaining(["opencode2", "antigravity"]),
    );

    registry.registerProvider({
      id: "claude",
      displayName: "Claude Code CLI",
      command: process.execPath,
      args: [fakeAcpPath],
      preferredMcpTransport: "http",
    });

    const discovered = await registry.discoverAll({ forceRefresh: true });
    const claude = discovered.find((d) => d.id === "claude");
    expect(claude).toBeDefined();
    expect(claude?.available).toBe(true);
    expect(claude?.supportsHttpMcp).toBe(true);
    expect(claude?.version).toBe("1.0.0");

    // Second call uses cache unless forceRefresh
    const cached = await registry.discoverAll();
    expect(cached.find((d) => d.id === "claude")?.available).toBe(true);
  }, 15_000);

  it("enforces role-isolated HTTP MCP gateway, answers -32601 to server/discover, and rejects ended ticket writes", async () => {
    const coordToken = gateway.issueToken({ role: "coordinator", projectId });
    const coordUrl = gateway.getHttpMcpUrl(coordToken);

    // 1. Unknown method `server/discover` (probed by agy acp) must immediately return -32601
    const discoverResp = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: {} }),
    });
    expect(discoverResp.status).toBe(200);
    const discoverJson = (await discoverResp.json()) as { error?: { code: number } };
    expect(discoverJson.error?.code).toBe(-32601);

    // 2. Unauthorized token rejected
    const badResp = await fetch(gateway.getHttpMcpUrl("invalid-token"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(badResp.status).toBe(401);

    // 3. Coordinator tools/list only contains coord_* tools
    const listResp = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listJson = (await listResp.json()) as { result: { tools: Array<{ name: string }> } };
    const coordToolNames = listJson.result.tools.map((t) => t.name);
    expect(coordToolNames).toContain("coord_route");
    expect(coordToolNames).not.toContain("worker_report");

    // 4. Coordinator calls coord_route -> creates ticket in SchedulingEngine
    const callResp = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "coord_route",
          arguments: {
            decisions: [
              {
                kind: "accept",
                triggerId: "mcp-t1",
                title: "Build Inventory",
                mandate: "Create inventory grid",
              },
            ],
          },
        },
      }),
    });
    const callJson = (await callResp.json()) as { result: { content: Array<{ text: string }> } };
    const parsedRoute = JSON.parse(callJson.result.content[0]!.text) as { results: Array<{ ticketId: string }> };
    const ticketId = parsedRoute.results[0]!.ticketId;
    expect(engine.getTicket(ticketId)?.title).toBe("Build Inventory");

    // 5. Worker token cannot call coord_route, CAN call worker_report, and stops working once ticket ends
    const workerToken = gateway.issueToken({ role: "worker", projectId, ticketId });
    const workerUrl = gateway.getHttpMcpUrl(workerToken);

    const crossRole = await fetch(workerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "coord_route", arguments: { decisions: [] } },
      }),
    });
    const crossJson = (await crossRole.json()) as { error?: { code: number } };
    expect(crossJson.error).toBeDefined();

    // End the ticket, then attempt worker_report -> must be rejected
    engine.stopTicket(ticketId, "ended_test");
    const endedReport = await fetch(workerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "worker_report",
          arguments: { state: "progress", summary: "late write" },
        },
      }),
    });
    const endedJson = (await endedReport.json()) as { error?: { message: string } };
    expect(endedJson.error?.message).toMatch(/ended/i);
  });

  it("keeps warm Coordinator ACP session across turns (zero cold re-spawn) and writes opencode.json sandbox config", async () => {
    const fakeAgentPath = path.join(tmpRoot, "warm-acp.cjs");
    const pidLogFile = path.join(tmpRoot, "pids.log");
    writeFakeAcpScript(fakeAgentPath, { httpMcp: true, pidLogFile });

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "opencode2",
      displayName: "Fake OpenCode ACP",
      command: process.execPath,
      args: [fakeAgentPath],
      coordinatorModeId: "gs-coordinator",
      configureCoordinatorWorkspace: (dir) => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, "opencode.json"),
          JSON.stringify({
            agents: {
              "gs-coordinator": {
                mode: "primary",
                permissions: [
                  { action: "*", resource: "*", effect: "deny" },
                  { action: "gs-coord*", resource: "*", effect: "allow" },
                ],
              },
            },
          }),
        );
      },
    });

    const driver = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "data"),
      registry,
      mcpGateway: gateway,
    });

    const h1 = await driver.startCoordinatorTurn({
      projectId,
      providerId: "opencode2",
      prompt: "First turn",
    });
    const t0 = performance.now();
    const h2 = await driver.startCoordinatorTurn({
      projectId,
      providerId: "opencode2",
      prompt: "Second turn",
    });
    const elapsedMs = performance.now() - t0;

    expect(h1.sessionId).toBe(h2.sessionId);
    expect(h1.text).toContain("ECHO:First turn");
    expect(h2.text).toContain("ECHO:Second turn");
    expect(elapsedMs).toBeLessThan(150);

    // Only ONE process spawned across both turns!
    const pids = fs.readFileSync(pidLogFile, "utf8").trim().split("\n");
    expect(pids).toHaveLength(1);

    // Coordinator sandbox opencode.json generated cleanly
    const ocConfigPath = path.join(tmpRoot, "data", "coordinators", projectId, "opencode.json");
    expect(fs.existsSync(ocConfigPath)).toBe(true);
    const ocConfig = JSON.parse(fs.readFileSync(ocConfigPath, "utf8")) as {
      agents: { "gs-coordinator": { permissions: Array<{ action: string; effect: string }> } };
    };
    expect(ocConfig.agents["gs-coordinator"].permissions[0]).toEqual({
      action: "*",
      resource: "*",
      effect: "deny",
    });

    await driver.close();
  });

  it("writes OpenCode v2 agent/permission schema + isolated XDG_CONFIG_HOME, auto-picks subscription model over free tier, and waits for MCP tools/list", async () => {
    const coordDir = path.join(tmpRoot, "coord-xdg");
    const cfgRes = writeOpenCodeCoordinatorConfig(coordDir);
    expect(cfgRes?.extraEnv?.XDG_CONFIG_HOME).toBe(
      path.join(coordDir, ".xdg-config"),
    );

    const ocConfig = JSON.parse(
      fs.readFileSync(path.join(coordDir, "opencode.json"), "utf8"),
    ) as {
      agent: { "gs-coordinator": { permission: Record<string, string> } };
    };
    expect(ocConfig.agent["gs-coordinator"].permission).toMatchObject({
      read: "deny",
      edit: "deny",
      write: "deny",
      bash: "deny",
      shell: "deny",
      glob: "deny",
      grep: "deny",
      subagent: "deny",
      external_directory: "deny",
      execute: "allow",
    });

    const xdgOpencodeJson = path.join(
      coordDir,
      ".xdg-config",
      "opencode",
      "opencode.json",
    );
    expect(JSON.parse(fs.readFileSync(xdgOpencodeJson, "utf8"))).toEqual({
      plugin: [],
      plugins: [],
      lsp: false,
      mcp: {},
    });

    expect(
      pickPreferredSubscriptionModel("opencode/muse-ember-1.1-free", [
        { value: "opencode/muse-ember-1.1-free", name: "Free" },
        { value: "opencode-go/qwen3.8-max", name: "Qwen" },
        { value: "opencode-go/glm-5.3-flash", name: "GLM Flash" },
      ]),
    ).toBe("opencode-go/glm-5.3-flash");
    expect(
      pickPreferredSubscriptionModel("opencode-go/qwen3.8-max", [
        { value: "opencode-go/qwen3.8-max", name: "Qwen" },
      ]),
    ).toBeNull();

    const tok1 = gateway.issueToken({ role: "coordinator", projectId });
    const tok2 = gateway.issueToken({ role: "coordinator", projectId });

    const wait1Promise = gateway.waitForToolsListed(tok1, 500);
    await fetch(gateway.getHttpMcpUrl(tok1), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list" }),
    });
    expect(await wait1Promise).toBe(true);
    expect(await gateway.waitForToolsListed(tok2, 60)).toBe(false);

    // Global coordinator OpenCode config denies worktree/todowrite/todoread and uses global_coord_* description
    const globalCoordDir = path.join(tmpRoot, "coord-global-xdg");
    writeOpenCodeCoordinatorConfig(globalCoordDir, "gsglobal");
    const globalOcConfig = JSON.parse(
      fs.readFileSync(path.join(globalCoordDir, "opencode.json"), "utf8"),
    ) as {
      agent: { "gs-coordinator": { description: string; permission: Record<string, string> } };
    };
    expect(globalOcConfig.agent["gs-coordinator"].description).toContain("global_coord_*");
    expect(globalOcConfig.agent["gs-coordinator"].description).toMatch(/no solution/i);
    expect(globalOcConfig.agent["gs-coordinator"].permission).toMatchObject({
      worktree: "deny",
      todowrite: "deny",
      todoread: "deny",
      execute: "allow",
    });
  });

  it("supports timeoutMs: 0 infinite-duration prompts, activity-resetting idleTimeoutMs, and immediate crash failure", async () => {
    const tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-acp-prompt-timeout-"));

    const scriptPath = path.join(tmpDir, "fake-prompt-cli.cjs");
    fs.writeFileSync(
      scriptPath,
      `
let buf = "";
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-1", configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      const text = msg.params?.prompt?.[0]?.text || "";
      if (text.includes("stream-and-finish")) {
        let step = 0;
        const t = setInterval(() => {
          step += 1;
          send({
            jsonrpc: "2.0",
            method: "session/update",
            params: { sessionId: "s-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "p" + step } } }
          });
          if (step >= 5) {
            clearInterval(t);
            send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
          }
        }, 70);
      } else if (text.includes("crash-child")) {
        setTimeout(() => process.exit(1), 40);
      } else if (text.includes("go-silent")) {
        // Never responds and emits nothing
      }
    }
  }
});
`,
    );

    const client = new AcpClient({
      command: process.execPath,
      args: [scriptPath],
      cwd: tmpDir,
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });

    try {
      await client.initialize();
      const sess = await client.newSession({ cwd: tmpDir, mcpServers: [] });

      // 1. Worker mode (timeoutMs=0, idleTimeoutMs=0) completes long streaming work without timeout
      const okRes = await client.prompt(sess.sessionId, "stream-and-finish", {
        timeoutMs: 0,
        idleTimeoutMs: 0,
      });
      expect(okRes.stopReason).toBe("end_turn");
      expect(okRes.text).toBe("p1p2p3p4p5");

      // 2. Idle timer resets on every session/update (~350ms total > 200ms idleTimeoutMs!)
      const resetRes = await client.prompt(sess.sessionId, "stream-and-finish", {
        timeoutMs: 0,
        idleTimeoutMs: 200,
      });
      expect(resetRes.stopReason).toBe("end_turn");

      // 3. Truly silent coordinator rejects after idleTimeoutMs
      await expect(
        client.prompt(sess.sessionId, "go-silent", {
          timeoutMs: 0,
          idleTimeoutMs: 120,
        }),
      ).rejects.toThrow(/idle/i);

      // 4. Child process crash fails immediately under timeoutMs: 0
      await expect(
        client.prompt(sess.sessionId, "crash-child", {
          timeoutMs: 0,
          idleTimeoutMs: 0,
        }),
      ).rejects.toThrow(/exited|not running/i);
    } finally {
      await client.close().catch(() => undefined);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("WorkerActivityTracker tracks live execution phases and emits non-destructive loop warnings after 5 identical failed tool calls", () => {
    const tracker = new WorkerActivityTracker({ loopThreshold: 5 });
    tracker.start("tkt-track-1", 1000);
    expect(tracker.get("tkt-track-1")).toMatchObject({
      phase: "initializing",
      currentToolTitle: null,
      toolCallCount: 0,
      consecutiveFailureStreak: 0,
    });

    tracker.onEvent(
      "tkt-track-1",
      { type: "agent_thought_chunk", text: "planning" },
      1100,
    );
    expect(tracker.get("tkt-track-1")?.phase).toBe("thinking");

    tracker.onEvent(
      "tkt-track-1",
      {
        type: "tool_call",
        raw: { update: { sessionUpdate: "tool_call", title: "npx vitest run", status: "in_progress" } },
      },
      1200,
    );
    expect(tracker.get("tkt-track-1")).toMatchObject({
      phase: "tool_running",
      currentToolTitle: "npx vitest run",
      toolCallCount: 1,
    });

    tracker.onEvent(
      "tkt-track-1",
      { type: "agent_message_chunk", text: "done check" },
      1300,
    );
    expect(tracker.get("tkt-track-1")?.phase).toBe("responding");

    // 4 consecutive failures do not trigger warning; completed resets streak
    for (let i = 0; i < 4; i++) {
      const r = tracker.onEvent(
        "tkt-track-1",
        {
          type: "tool_call_update",
          raw: {
            update: {
              sessionUpdate: "tool_call_update",
              title: "edit src/a.ts",
              status: "failed",
              rawOutput: "syntax error",
            },
          },
        },
        1400 + i,
      );
      expect(r.loopDetected).toBeUndefined();
    }
    expect(tracker.get("tkt-track-1")?.consecutiveFailureStreak).toBe(4);

    tracker.onEvent(
      "tkt-track-1",
      {
        type: "tool_call_update",
        raw: { update: { sessionUpdate: "tool_call_update", title: "edit src/a.ts", status: "completed" } },
      },
      1500,
    );
    expect(tracker.get("tkt-track-1")?.consecutiveFailureStreak).toBe(0);

    // 5 identical failures trigger loopDetected exactly once
    let warningCount = 0;
    for (let i = 0; i < 6; i++) {
      const r = tracker.onEvent(
        "tkt-track-1",
        {
          type: "tool_call_update",
          raw: {
            update: {
              sessionUpdate: "tool_call_update",
              title: "edit src/stuck.ts",
              status: "failed",
              rawOutput: "permission denied line 12",
            },
          },
        },
        1600 + i,
      );
      if (r.loopDetected) warningCount += 1;
    }
    expect(warningCount).toBe(1);

    tracker.onWaitingHuman("tkt-track-1", 1700);
    expect(tracker.get("tkt-track-1")?.phase).toBe("waiting_human");

    tracker.clear("tkt-track-1");
    expect(tracker.get("tkt-track-1")).toBeNull();
  });

  it("supports inline replyText in coord_route with boundary enforcement and rotates warm Coordinator after maxWarmCoordinatorTurns", async () => {
    const replies: string[] = [];
    const gwWithReply = new SchedulingMcpGateway({
      engine,
      mergeQueue,
      callbacks: {
        onCoordReply: ({ text }) => {
          replies.push(text);
        },
      },
    });
    await gwWithReply.start();
    try {
      const coordToken = gwWithReply.issueToken({ role: "coordinator", projectId });
      const coordUrl = gwWithReply.getHttpMcpUrl(coordToken);

      // 1. Boundary violation inside replyText must fail BEFORE routeBatch creates a ticket
      const badResp = await fetch(coordUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "coord_route",
            arguments: {
              decisions: [
                {
                  kind: "accept",
                  triggerId: "tr-inline-bad",
                  title: "Should Not Create",
                  mandate: "Specific design delegated to Worker",
                },
              ],
              replyText: "技术方案：采用 WebSocket 反向代理实现",
            },
          },
        }),
      });
      const badJson = (await badResp.json()) as {
        error?: { message?: string };
        result?: { isError?: boolean };
      };
      expect(Boolean(badJson.error || badJson.result?.isError)).toBe(true);
      expect(
        engine.listTickets(projectId).some((t) => t.title === "Should Not Create"),
      ).toBe(false);
      expect(replies).toEqual([]);

      // 2. Valid replyText routes ticket and delivers onCoordReply in one round
      const okResp = await fetch(coordUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "coord_route",
            arguments: {
              decisions: [
                {
                  kind: "accept",
                  triggerId: "tr-inline-ok",
                  title: "Audio Mix Ticket",
                  mandate: "Adjust audio mix levels; technical design delegated to Worker",
                },
              ],
              replyText: "已派单工单 Audio Mix Ticket 执行，技术方案由 Worker 自主设计。",
            },
          },
        }),
      });
      const okJson = (await okResp.json()) as {
        result: { content: Array<{ text: string }> };
      };
      const parsed = JSON.parse(okJson.result.content[0]!.text) as {
        results: Array<{ accepted: boolean; ticketId: string }>;
        replied?: boolean;
      };
      expect(parsed.replied).toBe(true);
      expect(parsed.results[0]?.accepted).toBe(true);
      expect(replies).toEqual([
        "已派单工单 Audio Mix Ticket 执行，技术方案由 Worker 自主设计。",
      ]);

      // 3. Warm Coordinator rotation after maxWarmCoordinatorTurns = 2
      const fakeAgentPath = path.join(tmpRoot, "rotate-acp.cjs");
      const pidLogFile = path.join(tmpRoot, "rotate-pids.log");
      writeFakeAcpScript(fakeAgentPath, { httpMcp: true, pidLogFile });

      const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
      registry.registerProvider({
        id: "opencode2",
        displayName: "Fake OpenCode ACP",
        command: process.execPath,
        args: [fakeAgentPath],
        coordinatorModeId: "gs-coordinator",
      });

      const driver = new AcpRuntimeDriver({
        dataDir: path.join(tmpRoot, "data-rotate"),
        registry,
        mcpGateway: gwWithReply,
        maxWarmCoordinatorTurns: 2,
      });

      try {
        expect(driver.hasWarmCoordinator(projectId, "opencode2", null)).toBe(false);
        await driver.startCoordinatorTurn({
          projectId,
          providerId: "opencode2",
          prompt: "turn 1",
        });
        expect(driver.hasWarmCoordinator(projectId, "opencode2", null)).toBe(true);
        await driver.startCoordinatorTurn({
          projectId,
          providerId: "opencode2",
          prompt: "turn 2",
        });
        // Exhausted 2 turns -> ready to rotate on next turn
        expect(driver.hasWarmCoordinator(projectId, "opencode2", null)).toBe(false);
        await driver.startCoordinatorTurn({
          projectId,
          providerId: "opencode2",
          prompt: "turn 3",
        });
        const pids = fs
          .readFileSync(pidLogFile, "utf8")
          .trim()
          .split(/\r?\n/)
          .filter(Boolean);
        expect(pids.length).toBe(2);
        expect(pids[0]).not.toBe(pids[1]);
      } finally {
        await driver.close();
      }

      // 4. Prewarmed empty coordinator (turnCount === 0) must NOT count as warm until Turn 1 completes,
      //    while Turn 1 still reuses the prewarmed process and ACP session without spawning a 2nd child.
      const prewarmAgentPath = path.join(tmpRoot, "prewarm-acp.cjs");
      const prewarmPidLog = path.join(tmpRoot, "prewarm-pids.log");
      writeFakeAcpScript(prewarmAgentPath, { httpMcp: true, pidLogFile: prewarmPidLog });
      const prewarmRegistry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
      prewarmRegistry.registerProvider({
        id: "opencode2",
        displayName: "Fake OpenCode ACP",
        command: process.execPath,
        args: [prewarmAgentPath],
        coordinatorModeId: "gs-coordinator",
      });
      const prewarmDriver = new AcpRuntimeDriver({
        dataDir: path.join(tmpRoot, "data-prewarm"),
        registry: prewarmRegistry,
        mcpGateway: gwWithReply,
      });
      try {
        await prewarmDriver.prewarmCoordinator({
          projectId: STUDIO_GLOBAL_SCOPE_ID,
          role: "global_coordinator",
          providerId: "opencode2",
          modelId: null,
        });
        expect(
          prewarmDriver.hasWarmCoordinator(STUDIO_GLOBAL_SCOPE_ID, "opencode2", null),
        ).toBe(false);

        await prewarmDriver.prewarmCoordinator({
          projectId: STUDIO_GLOBAL_SCOPE_ID,
          role: "global_coordinator",
          providerId: "opencode2",
          modelId: null,
        });
        const pidsAfterDoublePrewarm = fs
          .readFileSync(prewarmPidLog, "utf8")
          .trim()
          .split(/\r?\n/)
          .filter(Boolean);
        expect(pidsAfterDoublePrewarm).toHaveLength(1);

        const turn1 = await prewarmDriver.startCoordinatorTurn({
          projectId: STUDIO_GLOBAL_SCOPE_ID,
          role: "global_coordinator",
          providerId: "opencode2",
          modelId: null,
          prompt: "first real turn after prewarm",
        });
        expect(turn1.sessionId).toBeTruthy();
        const pidsAfterTurn1 = fs
          .readFileSync(prewarmPidLog, "utf8")
          .trim()
          .split(/\r?\n/)
          .filter(Boolean);
        expect(pidsAfterTurn1).toHaveLength(1);
        expect(
          prewarmDriver.hasWarmCoordinator(STUDIO_GLOBAL_SCOPE_ID, "opencode2", null),
        ).toBe(true);
      } finally {
        await prewarmDriver.close();
      }
    } finally {
      await gwWithReply.stop();
    }
  });

  it("resumes prior session via session/load with fallback to session/new, and guards AcpClient spawn/pipe errors", async () => {
    // 1. AcpClient rejects cleanly on non-existent binary (no uncaught EventEmitter error)
    const missingClient = new AcpClient({
      command: path.join(tmpRoot, "does-not-exist-binary"),
      args: [],
      cwd: tmpRoot,
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });
    await expect(missingClient.initialize()).rejects.toThrow();

    // 2. session/load hit: preserves sessionId and delivers resumePrompt
    const loadScript = path.join(tmpRoot, "load-ok.cjs");
    const methodLogOk = path.join(tmpRoot, "methods-ok.log");
    writeFakeAcpScript(loadScript, {
      httpMcp: true,
      supportLoadSession: true,
      methodLogFile: methodLogOk,
    });
    const regOk = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    regOk.registerProvider({
      id: "antigravity",
      displayName: "Fake Load ACP",
      command: process.execPath,
      args: [loadScript],
      preferredMcpTransport: "http",
    });
    const drvOk = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "data-load-ok"),
      registry: regOk,
      mcpGateway: gateway,
    });
    try {
      const h = await drvOk.startSession({
        projectId,
        role: "worker",
        providerId: "antigravity",
        cwd: tmpRoot,
        ticketId: "tkt-resume-1",
        initialPrompt: "FULL_INITIAL_PROMPT",
        resumeSessionId: "prev-sess-999",
        resumePrompt: "SHORT_RESUME_PROMPT",
        sandboxPolicy: WORKER_SANDBOX_POLICY,
      });
      expect(h.sessionId).toBe("prev-sess-999");
      expect(h.text).toContain("SHORT_RESUME_PROMPT");
      const methods = fs.readFileSync(methodLogOk, "utf8");
      expect(methods).toContain("session/load");
      expect(methods).not.toContain("session/new");
    } finally {
      await drvOk.close();
    }

    // 3. session/load failure -> seamless fallback to session/new + initialPrompt
    const fallbackScript = path.join(tmpRoot, "load-fail.cjs");
    const methodLogFail = path.join(tmpRoot, "methods-fail.log");
    writeFakeAcpScript(fallbackScript, {
      httpMcp: true,
      supportLoadSession: true,
      failLoadSession: true,
      methodLogFile: methodLogFail,
    });
    const regFail = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    regFail.registerProvider({
      id: "antigravity",
      displayName: "Fake Fallback ACP",
      command: process.execPath,
      args: [fallbackScript],
      preferredMcpTransport: "http",
    });
    const drvFail = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "data-load-fail"),
      registry: regFail,
      mcpGateway: gateway,
    });
    try {
      const h = await drvFail.startSession({
        projectId,
        role: "worker",
        providerId: "antigravity",
        cwd: tmpRoot,
        ticketId: "tkt-resume-2",
        initialPrompt: "FULL_INITIAL_PROMPT",
        resumeSessionId: "stale-sess-888",
        resumePrompt: "SHORT_RESUME_PROMPT",
        sandboxPolicy: WORKER_SANDBOX_POLICY,
      });
      expect(h.sessionId).toBe("fake-sess-1");
      expect(h.text).toContain("FULL_INITIAL_PROMPT");
      const methods = fs.readFileSync(methodLogFail, "utf8");
      expect(methods).toContain("session/load");
      expect(methods).toContain("session/new");
    } finally {
      await drvFail.close();
    }
  });

  it("exposes single-type MCP schemas and accepts nullables, state aliases, single-string deliverables, and shorthand taskReport in worker_report & worker_request_merge", async () => {
    const coordToken = gateway.issueToken({ role: "coordinator", projectId });
    const coordUrl = gateway.getHttpMcpUrl(coordToken);

    const routeRes = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "coord_route",
          arguments: {
            decisions: [
              {
                kind: "accept",
                triggerId: "tr-lenient-serial",
                title: "Lenient Serial Report",
                mandate: "Verify lenient worker_report arguments",
                workspaceMode: "serial_shared",
              },
              {
                kind: "accept",
                triggerId: "tr-lenient-iso",
                title: "Lenient Isolated Merge",
                mandate: "Verify lenient worker_request_merge arguments",
                workspaceMode: "isolated_worktree",
              },
            ],
          },
        },
      }),
    });
    const routeJson = (await routeRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const routed = JSON.parse(routeJson.result.content[0]!.text) as {
      results: Array<{ ticketId: string }>;
    };
    const serialTicketId = routed.results[0]!.ticketId;
    const isoTicketId = routed.results[1]!.ticketId;

    const serialPending = engine.listPendingInputs(serialTicketId);
    engine.markInputsDelivered(serialTicketId, serialPending.map((p) => p.id));
    const isoPending = engine.listPendingInputs(isoTicketId);
    engine.markInputsDelivered(isoTicketId, isoPending.map((p) => p.id));

    const serialToken = gateway.issueToken({ role: "worker", projectId, ticketId: serialTicketId });
    const serialUrl = gateway.getHttpMcpUrl(serialToken);
    const isoToken = gateway.issueToken({ role: "worker", projectId, ticketId: isoTicketId });
    const isoUrl = gateway.getHttpMcpUrl(isoToken);

    // 1. tools/list schema assertions
    const listRes = await fetch(serialUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          inputSchema: Record<string, any>;
        }>;
      };
    };
    const workerReportTool = listJson.result.tools.find((t) => t.name === "worker_report")!;
    const workerMergeTool = listJson.result.tools.find((t) => t.name === "worker_request_merge")!;
    const workerCheckTool = listJson.result.tools.find((t) => t.name === "worker_check_inputs")!;

    expect(workerReportTool.inputSchema.properties.humanAction.type).toBe("string");
    expect(workerReportTool.inputSchema.properties.taskReport.properties).toMatchObject({
      executiveSummary: expect.any(Object),
      decisions: expect.any(Object),
      technicalChoices: expect.any(Object),
      architecture: expect.any(Object),
      implementation: expect.any(Object),
      outcome: expect.any(Object),
      processArtifactPaths: expect.any(Object),
      wikiDocsUpdated: expect.any(Object),
    });
    expect(workerMergeTool.inputSchema.properties.taskReport.properties).toMatchObject({
      executiveSummary: expect.any(Object),
      decisions: expect.any(Object),
      outcome: expect.any(Object),
    });
    expect(workerCheckTool.inputSchema.additionalProperties).not.toBe(false);

    const hasUnionTypeArray = (node: unknown): boolean => {
      if (!node || typeof node !== "object") return false;
      if (Array.isArray(node)) return node.some(hasUnionTypeArray);
      const rec = node as Record<string, unknown>;
      if (Array.isArray(rec.type)) return true;
      return Object.values(rec).some(hasUnionTypeArray);
    };
    for (const tool of listJson.result.tools) {
      expect(hasUnionTypeArray(tool.inputSchema)).toBe(false);
    }

    const callTool = async (url: string, name: string, args: Record<string, unknown>) => {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 10000),
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      return (await resp.json()) as {
        result?: { content: Array<{ text: string }> };
        error?: { code: number; message: string };
      };
    };

    // 2. Nullables, objects/booleans for humanAction, single-string deliverables, state aliases
    const rNulls = await callTool(serialUrl, "worker_report", {
      state: "progress",
      summary: "打包与校验已完成，正在整理结构化任务报告。",
      humanAction: null,
      deliverables: null,
      taskReport: null,
    });
    expect(rNulls.error).toBeUndefined();
    expect(JSON.parse(rNulls.result!.content[0]!.text).ok).toBe(true);

    const rEmptyObj = await callTool(serialUrl, "worker_report", {
      state: "in_progress",
      summary: "使用别名与空对象调用汇报工具",
      humanAction: {},
      deliverables: "/tmp/build.apk",
      taskReport: {},
    });
    expect(rEmptyObj.error).toBeUndefined();
    expect(engine.getTicket(serialTicketId)?.status).not.toBe("waiting_human");

    const rBool = await callTool(serialUrl, "worker_report", {
      state: "working",
      summary: "布尔值 humanAction",
      humanAction: false,
      deliverables: ["", "/tmp/a.apk"],
    });
    expect(rBool.error).toBeUndefined();

    const rFallbackSummary = await callTool(serialUrl, "worker_report", {
      state: "progress",
      summary: "   ",
      message: "fallback message summary",
      taskReport: JSON.stringify({
        executiveSummary: "JSON 任务报告",
        decisions: ["放宽校验"],
        technicalChoices: [{ name: "Gateway", choice: "Lenient", reason: "Compat" }],
        architecture: "Gateway -> Engine",
        implementation: { approach: "coerce", files: ["scheduling-mcp-gateway.ts"] },
        outcome: { achieved: "ok", verification: ["vitest"], risks: [] },
        processArtifactPaths: "artifacts/apk.log",
        wikiDocsUpdated: null,
      }),
    });
    expect(rFallbackSummary.error).toBeUndefined();

    const rCheckExtra = await callTool(serialUrl, "worker_check_inputs", {
      toolSummary: "Check follow-ups",
    });
    expect(rCheckExtra.error).toBeUndefined();

    const rObjHuman = await callTool(serialUrl, "worker_report", {
      state: "waiting_human",
      summary: "需要制作人确认",
      humanAction: { question: "是否立即发布？" },
    });
    expect(rObjHuman.error).toBeUndefined();
    expect(engine.getTicket(serialTicketId)?.status).toBe("waiting_human");

    const rDoneAlias = await callTool(serialUrl, "worker_report", {
      state: "completed",
      summary: "任务已完成",
    });
    expect(rDoneAlias.error).toBeUndefined();
    expect(JSON.parse(rDoneAlias.result!.content[0]!.text).ticketStatus).toBe("ready_to_merge");

    // 3. worker_request_merge with nullable taskReport and array verificationEvidence
    const rMerge = await callTool(isoUrl, "worker_request_merge", {
      summary: "完成构建与测试",
      verificationEvidence: ["npm run build ok", "npm test ok"],
      taskReport: null,
    });
    expect(rMerge.error).toBeUndefined();
    expect(JSON.parse(rMerge.result!.content[0]!.text).ok).toBe(true);

    // 4. Truly empty summary without fallback produces concise readable error (not raw JSON array)
    const rInvalid = await callTool(isoUrl, "worker_report", {
      state: "progress",
      summary: "   ",
    });
    expect(rInvalid.error).toBeDefined();
    expect(rInvalid.error!.message.trim().startsWith("[")).toBe(false);
  });

  it("wraps non-JSON-RPC HTTP errors and preserves multi-byte UTF-8 chunks in mcp-stdio-bridge", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/err401") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized or revoked MCP session token" }));
        return;
      }
      const payload = Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: { message: "中文进度汇报完成" },
        }),
        "utf8",
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      // Split right inside a 3-byte UTF-8 Chinese character
      const splitIdx = payload.indexOf(Buffer.from("进", "utf8")) + 1;
      res.write(payload.subarray(0, splitIdx));
      setTimeout(() => {
        res.end(payload.subarray(splitIdx));
      }, 15);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    try {
      const stdin1 = new PassThrough();
      const stdout1 = new PassThrough();
      const lines1: string[] = [];
      let buf1 = "";
      stdout1.on("data", (chunk: Buffer | string) => {
        buf1 += chunk.toString("utf8");
        for (;;) {
          const idx = buf1.indexOf("\n");
          if (idx < 0) break;
          lines1.push(buf1.slice(0, idx));
          buf1 = buf1.slice(idx + 1);
        }
      });

      await runStdioMcpBridge(`http://127.0.0.1:${port}/err401`, {
        stdin: stdin1,
        stdout: stdout1,
      });
      stdin1.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call" })}\n`);
      await vi.waitFor(() => {
        expect(lines1.length).toBe(1);
      }, { timeout: 2000 });
      const errResp = JSON.parse(lines1[0]!) as {
        jsonrpc: string;
        id: number;
        error?: { code: number; message: string };
      };
      expect(errResp.jsonrpc).toBe("2.0");
      expect(errResp.id).toBe(1);
      expect(errResp.error?.message).toContain("Unauthorized");

      const stdin2 = new PassThrough();
      const stdout2 = new PassThrough();
      const lines2: string[] = [];
      let buf2 = "";
      stdout2.on("data", (chunk: Buffer | string) => {
        buf2 += chunk.toString("utf8");
        for (;;) {
          const idx = buf2.indexOf("\n");
          if (idx < 0) break;
          lines2.push(buf2.slice(0, idx));
          buf2 = buf2.slice(idx + 1);
        }
      });
      await runStdioMcpBridge(`http://127.0.0.1:${port}/ok-utf8`, {
        stdin: stdin2,
        stdout: stdout2,
      });
      stdin2.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call" })}\n`);
      await vi.waitFor(() => {
        expect(lines2.length).toBe(1);
      }, { timeout: 2000 });
      const okResp = JSON.parse(lines2[0]!) as {
        result: { message: string };
      };
      expect(okResp.result.message).toBe("中文进度汇报完成");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("exposes typed taskReport MCP schema (0 union arrays), injects per-ticket guidance in tools/list, and forwards typedData", async () => {
    const coordToken = gateway.issueToken({ role: "coordinator", projectId });
    const coordUrl = gateway.getHttpMcpUrl(coordToken);

    const routeRes = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "coord_route",
          arguments: {
            decisions: [
              {
                kind: "accept",
                triggerId: "tr-art-typed-1",
                title: "Boss 斩击粒子特效与贴图制作",
                roleLabel: "VFX Artist",
                taskType: "art_audio",
                mandate: "制作 Boss 斩击粒子特效并交付预览截图",
                workspaceMode: "serial_shared",
              },
            ],
          },
        },
      }),
    });
    const routeJson = (await routeRes.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const artTicketId = JSON.parse(routeJson.result.content[0]!.text).results[0]!.ticketId as string;
    const artPending = engine.listPendingInputs(artTicketId);
    engine.markInputsDelivered(artTicketId, artPending.map((p) => p.id));

    const artToken = gateway.issueToken({
      role: "worker",
      projectId,
      ticketId: artTicketId,
    });
    const artUrl = gateway.getHttpMcpUrl(artToken);

    const listRes = await fetch(artUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/list" }),
    });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string; inputSchema: Record<string, any> }> };
    };
    const workerReportTool = listJson.result.tools.find((t) => t.name === "worker_report")!;
    const trProps = workerReportTool.inputSchema.properties.taskReport.properties;
    expect(trProps.reportType).toMatchObject({ type: "string" });
    expect(trProps.typedData.properties).toMatchObject({
      bugfix: expect.any(Object),
      uiUx: expect.any(Object),
      artAudio: expect.any(Object),
      design: expect.any(Object),
      research: expect.any(Object),
      qa: expect.any(Object),
      releaseOps: expect.any(Object),
    });
    expect(workerReportTool.inputSchema.properties.taskReport.description).toContain("art_asset");

    const hasUnionTypeArray = (node: unknown): boolean => {
      if (!node || typeof node !== "object") return false;
      if (Array.isArray(node)) return node.some(hasUnionTypeArray);
      const rec = node as Record<string, unknown>;
      if (Array.isArray(rec.type)) return true;
      return Object.values(rec).some(hasUnionTypeArray);
    };
    for (const tool of listJson.result.tools) {
      expect(hasUnionTypeArray(tool.inputSchema)).toBe(false);
    }

    const reportRes = await fetch(artUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "worker_report",
          arguments: {
            state: "ready",
            summary: "完成 Boss 特效与 6 宫格预览",
            taskReport: {
              reportType: "art_asset",
              executiveSummary: "完成 Boss 蓄力斩击粒子与材质",
              typedData: {
                artAudio: {
                  creativeDirection: "冷青金属锋芒配合琥珀拖尾",
                  assetSpecs: [
                    {
                      name: "BossSlashVFX",
                      assetType: "vfx",
                      path: "artifacts/vfx/slash.png",
                      specs: "120 particles max",
                    },
                  ],
                },
              },
              outcome: {
                achieved: "已提交暗亮双底预览",
                verification: "像素零过曝",
              },
            },
          },
        },
      }),
    });
    const reportJson = (await reportRes.json()) as { result?: { content: Array<{ text: string }> }; error?: unknown };
    expect(reportJson.error).toBeUndefined();
    const persistedTicket = engine.getTicket(artTicketId);
    expect(persistedTicket?.latestReport?.taskReport?.reportType).toBe("art_asset");
    expect(persistedTicket?.latestReport?.taskReport?.typedData?.artAudio?.assetSpecs[0]?.name).toBe("BossSlashVFX");
  });

  it("injects gs-browser CLI env/PATH/prompt hint strictly for worker and integrator, revokes on close, and strips from coordinator/global_coordinator/explorer", async () => {
    expect(EXPLORER_SANDBOX_POLICY.allowShell).toBe(false);
    const fakeBinDir = path.join(tmpRoot, "fake-browser-bin");
    fs.mkdirSync(fakeBinDir, { recursive: true });
    gateway.registerAgentCliProvider({
      pluginId: "gs.browser",
      routeName: "browser",
      commandName: "gs-browser",
      allowedRoles: new Set(["worker", "integrator"]),
      isPluginActive: () => true,
      isEnabled: () => true,
      handleAgentRpc: async () => ({ ok: true, data: {} }),
      getPromptHint: () => "### 内置浏览器 CLI（gs-browser）\n- 使用 gs-browser run 执行网页操作。",
      resolveBinDir: () => fakeBinDir,
      buildEnv: ({ endpoint, socketPath, token }) => ({
        GS_BROWSER_ENDPOINT: endpoint,
        GS_BROWSER_TOKEN: token,
        ...(socketPath ? { GS_BROWSER_SOCKET: socketPath } : {}),
      }),
    });

    const probeBin = path.join(tmpRoot, "probe-acp-env.mjs");
    fs.writeFileSync(
      probeBin,
      `
let buf = "";
function send(o) { process.stdout.write(JSON.stringify(o) + "\\n"); }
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
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "probe-sess-" + Math.random().toString(36).slice(2, 6), configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      const promptText = msg.params.prompt?.[0]?.text || "";
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: JSON.stringify({
                endpoint: process.env.GS_BROWSER_ENDPOINT || null,
                token: process.env.GS_BROWSER_TOKEN || null,
                hasBinInPath: (process.env.PATH || "").split(${JSON.stringify(path.delimiter)}).includes(${JSON.stringify(fakeBinDir)}),
                hasHint: promptText.includes("gs-browser run"),
              }),
            },
          },
        },
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`,
      { mode: 0o644 },
    );

    const prevEndpoint = process.env.GS_BROWSER_ENDPOINT;
    const prevToken = process.env.GS_BROWSER_TOKEN;
    process.env.GS_BROWSER_ENDPOINT = "http://127.0.0.1:9999/should-strip";
    process.env.GS_BROWSER_TOKEN = "host-secret-should-strip";
    try {
      const reg = new AcpProviderRegistry({ skipDefaultBuiltins: true });
      reg.registerProvider({
        id: "probe-env",
        displayName: "Probe Env",
        command: process.execPath,
        args: [probeBin],
        preferredMcpTransport: "http",
      });
      const driver = new AcpRuntimeDriver({
        dataDir: path.join(tmpRoot, "data"),
        registry: reg,
        mcpGateway: gateway,
      });

      const runRole = async (role: "worker" | "integrator" | "explorer" | "coordinator" | "global_coordinator") => {
        const chunks: string[] = [];
        const policy =
          role === "worker"
            ? { ...WORKER_SANDBOX_POLICY, allowedWorkspaceRoot: tmpRoot }
            : role === "integrator"
              ? { ...INTEGRATOR_SANDBOX_POLICY, allowedWorkspaceRoot: tmpRoot }
              : role === "explorer"
                ? { ...EXPLORER_SANDBOX_POLICY, allowedWorkspaceRoot: tmpRoot }
                : role === "global_coordinator"
                  ? GLOBAL_COORDINATOR_SANDBOX_POLICY
                  : COORDINATOR_SANDBOX_POLICY;
        const handle = await driver.startSession({
          projectId,
          role,
          providerId: "probe-env",
          cwd: tmpRoot,
          initialPrompt: "BASE_PROMPT",
          sandboxPolicy: policy,
          onUpdate: (ev) => {
            if (ev.text) chunks.push(ev.text);
          },
        });
        await handle.resultPromise;
        const payload = JSON.parse(chunks.join("")) as {
          endpoint: string | null;
          token: string | null;
          hasBinInPath: boolean;
          hasHint: boolean;
        };
        await driver.stopSession(handle.sessionId);
        return payload;
      };

      const workerEnv = await runRole("worker");
      expect(workerEnv.endpoint).toBe(gateway.getAgentCliEndpoint("browser"));
      expect(workerEnv.token).toBeTruthy();
      expect(workerEnv.hasBinInPath).toBe(true);
      expect(workerEnv.hasHint).toBe(true);
      // After session close, worker token must be revoked (401)
      const revokedProbe = await fetch(gateway.getAgentCliEndpoint("browser"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${workerEnv.token}`,
        },
        body: JSON.stringify({ op: "status" }),
      });
      expect(revokedProbe.status).toBe(401);

      const integratorEnv = await runRole("integrator");
      expect(integratorEnv.endpoint).toBe(gateway.getAgentCliEndpoint("browser"));
      expect(integratorEnv.token).toBeTruthy();
      expect(integratorEnv.hasBinInPath).toBe(true);
      expect(integratorEnv.hasHint).toBe(true);

      for (const blockedRole of ["explorer", "coordinator", "global_coordinator"] as const) {
        const deniedEnv = await runRole(blockedRole);
        expect(deniedEnv.endpoint).toBeNull();
        expect(deniedEnv.token).toBeNull();
        expect(deniedEnv.hasBinInPath).toBe(false);
        expect(deniedEnv.hasHint).toBe(false);
      }

      await driver.close();
    } finally {
      if (prevEndpoint === undefined) delete process.env.GS_BROWSER_ENDPOINT;
      else process.env.GS_BROWSER_ENDPOINT = prevEndpoint;
      if (prevToken === undefined) delete process.env.GS_BROWSER_TOKEN;
      else process.env.GS_BROWSER_TOKEN = prevToken;
    }
  });

  it("resolves platform/env ACP initialize & session timeouts and includes sanitized stderr on timeout", async () => {
    expect(resolveAcpInitializeTimeoutMs({ platform: "win32", env: {} })).toBe(25_000);
    expect(resolveAcpInitializeTimeoutMs({ platform: "darwin", env: {} })).toBe(15_000);
    expect(
      resolveAcpInitializeTimeoutMs({
        platform: "win32",
        env: { STUDIO_ACP_INITIALIZE_TIMEOUT_MS: "42000" },
      }),
    ).toBe(42_000);
    expect(
      resolveAcpInitializeTimeoutMs({
        platform: "win32",
        env: { STUDIO_ACP_INITIALIZE_TIMEOUT_MS: "999999" },
      }),
    ).toBe(180_000);
    expect(
      resolveAcpInitializeTimeoutMs({
        platform: "win32",
        explicitMs: 500,
        env: { STUDIO_ACP_INITIALIZE_TIMEOUT_MS: "42000" },
      }),
    ).toBe(500);

    expect(resolveAcpSessionTimeoutMs({ platform: "win32", env: {} })).toBe(30_000);
    expect(resolveAcpSessionTimeoutMs({ platform: "darwin", env: {} })).toBe(20_000);
    expect(
      resolveAcpSessionTimeoutMs({
        platform: "darwin",
        env: { STUDIO_ACP_SESSION_TIMEOUT_MS: "55000" },
      }),
    ).toBe(55_000);

    const hangScript = path.join(tmpRoot, "hang-init-stderr.cjs");
    fs.writeFileSync(
      hangScript,
      `
process.stderr.write("opencode auth failed:\\n  missing api key\\n");
setInterval(() => {}, 1000);
`,
      "utf8",
    );
    const client = new AcpClient({
      command: process.execPath,
      args: [hangScript],
      cwd: tmpRoot,
      sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
    });
    try {
      await expect(client.initialize(120)).rejects.toThrow(
        /ACP request 'initialize' timed out after 120ms.*stderr:.*opencode auth failed:\s+missing api key/,
      );
    } finally {
      await client.close();
    }
  });

  it("retries cold-start initialize timeout cleanly on both startCoordinatorTurn and startSession", async () => {
    const attemptFile = path.join(tmpRoot, "retry-attempts.txt");
    const pidFile = path.join(tmpRoot, "retry-pids.txt");
    const flakyInitScript = path.join(tmpRoot, "flaky-init.cjs");
    fs.writeFileSync(
      flakyInitScript,
      `
const fs = require("node:fs");
const attemptFile = ${JSON.stringify(attemptFile)};
const pidFile = ${JSON.stringify(pidFile)};
fs.appendFileSync(pidFile, String(process.pid) + "\\n");
let count = 0;
try { count = Number(fs.readFileSync(attemptFile, "utf8").trim()) || 0; } catch {}
count += 1;
fs.writeFileSync(attemptFile, String(count), "utf8");
const shouldHang = count % 2 === 1;
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const req = JSON.parse(line);
    if (req.method === "initialize") {
      if (shouldHang) {
        process.stderr.write("cold start warming up\\n");
        return;
      }
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
    } else if (req.method === "session/new") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { sessionId: "s-ok", configOptions: [] } }) + "\\n");
    } else if (req.method === "session/prompt") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-ok", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } } } }) + "\\n");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { stopReason: "end_turn" } }) + "\\n");
    }
  }
});
`,
      "utf8",
    );

    const reg = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    reg.registerProvider({
      id: "flaky-cli",
      displayName: "Flaky CLI",
      command: process.execPath,
      args: [flakyInitScript],
    });
    const driver = new AcpRuntimeDriver({
      dataDir: tmpRoot,
      registry: reg,
      mcpGateway: gateway,
      initializeTimeoutMs: 180,
      initializeMaxAttempts: 2,
      initializeRetryBackoffMs: 20,
    });

    try {
      const coordHandle = await driver.startCoordinatorTurn({
        projectId,
        providerId: "flaky-cli",
        modelId: null,
        prompt: "hi",
        mcpToken: gateway.issueToken({ role: "coordinator", projectId }),
        mcpHttpUrl: "",
      });
      await coordHandle.resultPromise;

      const workerHandle = await driver.startSession({
        role: "worker",
        projectId,
        providerId: "flaky-cli",
        modelId: null,
        cwd: tmpRoot,
        sandboxPolicy: WORKER_SANDBOX_POLICY,
        initialPrompt: "run",
      });
      await workerHandle.resultPromise;
      await driver.stopSession(workerHandle.sessionId);

      const pids = fs
        .readFileSync(pidFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((n) => Number(n));
      expect(pids).toHaveLength(4);
      // Attempts 1 and 3 timed out and must have been cleanly terminated
      for (const deadPid of [pids[0]!, pids[2]!]) {
        let alive = false;
        try {
          process.kill(deadPid, 0);
          alive = true;
        } catch {
          alive = false;
        }
        expect(alive).toBe(false);
      }
    } finally {
      await driver.close();
    }
  });
});
