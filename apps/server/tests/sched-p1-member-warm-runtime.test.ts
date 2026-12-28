import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  DEFAULT_RUNTIME_POLICY_MODES,
  TOKEN_ECONOMY_PRESETS,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  AcpClient,
  evaluatePermissionRequest,
  extractAcpUsageMetrics,
} from "../src/scheduling/acp-client.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import {
  AcpRuntimeDriver,
  buildBotResidentSessionKey,
  type BotResidentHibernationInfo,
} from "../src/scheduling/acp-runtime-driver.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import {
  BOT_SANDBOX_POLICY,
  type AgentRuntimeDriver,
  type DriverSessionHandle,
} from "../src/scheduling/runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import {
  AcpBotDriver,
  classifyBotTurnModelTier,
  selectTieredModelFromStudioSettings,
  type BotDriver,
  type BotDriverTurnRequest,
  type BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import {
  MemberResidentSessionService,
  computeLedgerHash,
} from "../src/org/member-resident-session-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function writeFakeBotAcpScript(
  filePath: string,
  opts: {
    supportLoadSession?: boolean;
    failLoadSession?: boolean;
    promptDelayMs?: number;
    usageMode?: "result_camel" | "result_snake" | "update_usage" | "none";
    pidLogFile?: string;
    methodLogFile?: string;
    promptLogFile?: string;
    overlapLogFile?: string;
  } = {},
): void {
  const script = `
const fs = require("node:fs");
${opts.pidLogFile ? `fs.appendFileSync(${JSON.stringify(opts.pidLogFile)}, String(process.pid) + "\\n");` : ""}
let buf = "";
let activePrompts = 0;
let seq = 0;
let currentSessionId = "bot-sess-" + process.pid;
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}
function logLine(file, line) {
  if (file) fs.appendFileSync(file, line + "\\n");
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
    if (msg.method) logLine(${JSON.stringify(opts.methodLogFile ?? "")}, msg.method);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: ${Boolean(opts.supportLoadSession)},
            mcpCapabilities: { http: false, sse: false },
          },
          agentInfo: { name: "FakeBotACP", version: "1.0.0" },
        },
      });
    } else if (msg.method === "session/load") {
      if (${Boolean(opts.failLoadSession)}) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32004, message: "Session expired" },
        });
      } else {
        currentSessionId = msg.params.sessionId || currentSessionId;
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: currentSessionId,
            configOptions: [
              { id: "mode", category: "mode", currentValue: "gs-coordinator", options: [{ value: "build" }, { value: "gs-coordinator" }] },
            ],
          },
        });
      }
    } else if (msg.method === "session/new") {
      seq += 1;
      currentSessionId = "bot-sess-" + process.pid + "-" + seq;
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: currentSessionId,
          configOptions: [
            { id: "mode", category: "mode", currentValue: "build", options: [{ value: "build" }, { value: "gs-coordinator" }] },
          ],
        },
      });
    } else if (msg.method === "session/set_config_option") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { configOptions: [{ id: msg.params.configId, currentValue: msg.params.value }] },
      });
    } else if (msg.method === "session/prompt") {
      activePrompts += 1;
      const text = msg.params?.prompt?.[0]?.text || "";
      logLine(${JSON.stringify(opts.overlapLogFile ?? "")}, JSON.stringify({ event: "start", pid: process.pid, activePrompts, ts: Date.now(), text: text.slice(0, 40) }));
      logLine(${JSON.stringify(opts.promptLogFile ?? "")}, JSON.stringify({ sessionId: msg.params.sessionId, text }));
      const delay = ${opts.promptDelayMs ?? 0};
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
      logLine(${JSON.stringify(opts.overlapLogFile ?? "")}, JSON.stringify({ event: "end", pid: process.pid, activePrompts, ts: Date.now(), text: text.slice(0, 40) }));
      activePrompts -= 1;
      const usageMode = ${JSON.stringify(opts.usageMode ?? "none")};
      if (usageMode === "update_usage") {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: msg.params.sessionId,
            update: {
              sessionUpdate: "usage_update",
              usage: {
                input_tokens: 420,
                cache_read_input_tokens: 300,
                output_tokens: 80,
                cost_usd: 0.0025,
              },
            },
          },
        });
      }
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "BOT_REPLY:" + text.slice(0, 60) },
          },
        },
      });
      const result = { stopReason: "end_turn" };
      if (usageMode === "result_camel") {
        result.usage = {
          inputTokens: 1000,
          cachedInputTokens: 600,
          outputTokens: 200,
          totalTokens: 1200,
          costUsd: 0.012345,
        };
      } else if (usageMode === "result_snake") {
        result.usage = {
          input_tokens: 500,
          cached_input_tokens: 250,
          output_tokens: 100,
          cost_usd: 0.0042,
        };
      }
      send({ jsonrpc: "2.0", id: msg.id, result });
    } else if (msg.method === "session/cancel") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`;
  fs.writeFileSync(filePath, script, "utf8");
}

function makeTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  return fs.mkdtempSync(path.join(TEMP_BASE, prefix));
}

describe("P1-2: Member Resident Single-Brain Runtime, Strict Sandbox, Real Metering & Dynamic Group Guardrails", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(opts?: { botDriver?: BotDriver }) {
    const tmp = makeTempDir("gs-p1-2-srv-");
    const wsDir = path.join(tmp, "ws");
    fs.mkdirSync(path.join(wsDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, "docs", "_ledger", "CONSTRAINTS.md"),
      "# Constraints\n" + "C".repeat(5000),
      "utf8",
    );
    fs.writeFileSync(
      path.join(wsDir, "docs", "_ledger", "STATE_DIGEST.md"),
      "# StateDigest\nSTATE_MARKER_OK\n" + "S".repeat(3200),
      "utf8",
    );
    fs.writeFileSync(
      path.join(wsDir, "docs", "_ledger", "REPO_MAP.md"),
      "# RepoMap\nREPO_MAP_MARKER_OK\n" + "R".repeat(2500),
      "utf8",
    );
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "p1-2-test-secret-0123456789abcdef0123",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        botDriver: opts?.botDriver,
        deferBackgroundStart: false,
      },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = loginAdmin.json().memberId as string;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        name: "P1-2 Test Project",
        slug: `p1-2-${Date.now()}`,
        engineType: "web",
        localPath: wsDir,
      },
    });
    const projectId = (projRes.json().project?.id ?? projRes.json().id) as string;
    const nowTs = Date.now();
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_repo_path, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET orca_repo_path = excluded.orca_repo_path, updated_at = excluded.updated_at`,
      )
      .run(projectId, wsDir, nowTs, nowTs);

    const membersRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie: adminCookie },
    });
    const members = membersRes.json().members as Array<{ memberId: string; orgRole: string; kind: string }>;
    const director = members.find((m) => m.orgRole === "director" && m.kind === "bot")!;

    const specRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "协作者A",
        reportsToMemberId: director.memberId,
      },
    });
    const botAId = specRes.json().member.memberId as string;

    const specBRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "协作者B",
        reportsToMemberId: director.memberId,
      },
    });
    const botBId = specBRes.json().member.memberId as string;

    return { server, adminCookie, adminMemberId, projectId, directorId: director.memberId, botAId, botBId, wsDir };
  }

  // ==================== 1. Bot Strict Sandbox ====================
  it("enforces coordinator-grade strict sandbox and gsorg MCP whitelist for role=bot", () => {
    const opts = [
      { optionId: "allow_1", kind: "allow_once" },
      { optionId: "deny_1", kind: "reject_once" },
    ];

    expect(
      evaluatePermissionRequest(BOT_SANDBOX_POLICY, {
        toolCall: { kind: "other", name: "org_post_message", title: "gsorg:org_post_message" },
        options: opts,
      }).allowed,
    ).toBe(true);

    expect(
      evaluatePermissionRequest(BOT_SANDBOX_POLICY, {
        toolCall: { kind: "mcp", name: "gsorg_read_inbox", title: "gsorg_read_inbox" },
        options: opts,
      }).allowed,
    ).toBe(true);

    expect(
      evaluatePermissionRequest(BOT_SANDBOX_POLICY, {
        toolCall: { kind: "other", name: "execute", title: "execute" },
        options: opts,
      }).allowed,
    ).toBe(true);

    // Non-whitelisted MCP tools must be denied
    for (const badName of ["coord_route", "worker_report", "browser_open", "custom_tool"]) {
      const dec = evaluatePermissionRequest(BOT_SANDBOX_POLICY, {
        toolCall: { kind: "mcp", name: badName, title: badName },
        options: opts,
      });
      expect(dec.allowed, `${badName} should be denied`).toBe(false);
      expect(dec.optionId).toBe("deny_1");
    }

    // READ/WRITE/SHELL/WEB/SUBAGENT must ALL be denied even if prefixed with org_
    for (const badKind of ["read", "grep", "glob", "write", "edit", "patch", "execute", "bash", "shell", "web", "webfetch", "subagent", "task"]) {
      const dec = evaluatePermissionRequest(BOT_SANDBOX_POLICY, {
        toolCall: { kind: badKind, name: "org_sneaky", title: "gsorg:org_sneaky" },
        options: opts,
      });
      expect(dec.allowed, `kind=${badKind} should be denied`).toBe(false);
      expect(dec.optionId).toBe("deny_1");
    }
  });

  // ==================== 2. Real Provider Usage Extraction ====================
  it("extracts normalized provider_actual usage metrics across formats and returns null when omitted", async () => {
    expect(
      extractAcpUsageMetrics({
        stopReason: "end_turn",
        usage: {
          inputTokens: 1000,
          cachedInputTokens: 600,
          outputTokens: 200,
          totalTokens: 1200,
          costUsd: 0.015,
        },
      }),
    ).toEqual({
      inputTokens: 1000,
      cachedInputTokens: 600,
      outputTokens: 200,
      totalTokens: 1200,
      costUsd: 0.015,
      usageSource: "provider_actual",
    });

    expect(
      extractAcpUsageMetrics({
        usage: {
          input_tokens: 500,
          cacheReadInputTokens: 200,
          output_tokens: 150,
          cost_usd: 0.005,
        },
      }),
    ).toEqual({
      inputTokens: 500,
      cachedInputTokens: 200,
      outputTokens: 150,
      totalTokens: 650,
      costUsd: 0.005,
      usageSource: "provider_actual",
    });

    expect(
      extractAcpUsageMetrics(
        { stopReason: "end_turn" },
        [
          {
            sessionUpdate: "usage_update",
            usage: {
              input_tokens: 300,
              cached_input_tokens: 120,
              output_tokens: 50,
              total_tokens: 350,
              cost_usd: 0.001,
            },
          },
        ],
      ),
    ).toEqual({
      inputTokens: 300,
      cachedInputTokens: 120,
      outputTokens: 50,
      totalTokens: 350,
      costUsd: 0.001,
      usageSource: "provider_actual",
    });

    // Missing usage MUST return null (never fabricate provider_actual)
    expect(extractAcpUsageMetrics({ stopReason: "end_turn" })).toBeNull();
    expect(extractAcpUsageMetrics({ usage: {} })).toBeNull();

    // End-to-end through AcpClient.prompt
    const tmp = makeTempDir("gs-p1-2-usage-");
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    for (const cfg of [
      { mode: "result_camel" as const, expectedIn: 1000, expectedCached: 600, expectedOut: 200, expectedTotal: 1200, expectedCost: 0.012345 },
      { mode: "result_snake" as const, expectedIn: 500, expectedCached: 250, expectedOut: 100, expectedTotal: 600, expectedCost: 0.0042 },
      { mode: "update_usage" as const, expectedIn: 420, expectedCached: 300, expectedOut: 80, expectedTotal: 500, expectedCost: 0.0025 },
      { mode: "none" as const },
    ]) {
      const scriptPath = path.join(tmp, `fake-${cfg.mode}.cjs`);
      writeFakeBotAcpScript(scriptPath, { usageMode: cfg.mode });
      const client = new AcpClient({
        command: process.execPath,
        args: [scriptPath],
        cwd: tmp,
        sandboxPolicy: BOT_SANDBOX_POLICY,
      });
      cleanups.push(() => client.close().catch(() => undefined));
      await client.initialize();
      const sess = await client.newSession({ cwd: tmp, mcpServers: [] });
      const res = await client.prompt(sess.sessionId, "hello");
      if (cfg.mode === "none") {
        expect(res.usage ?? null).toBeNull();
      } else {
        expect(res.usage).toEqual({
          inputTokens: cfg.expectedIn,
          cachedInputTokens: cfg.expectedCached,
          outputTokens: cfg.expectedOut,
          totalTokens: cfg.expectedTotal,
          costUsd: cfg.expectedCost,
          usageSource: "provider_actual",
        });
      }
      await client.close();
    }
  });

  // ==================== 3. AcpRuntimeDriver Resident Bot Pool ====================
  it("supports per-member resident warm sessions, serial per-member, parallel cross-member/project, loadSession resume/fallback, LRU, hibernation & close", async () => {
    const tmp = makeTempDir("gs-p1-2-pool-");
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const scriptPath = path.join(tmp, "fake-bot-warm.cjs");
    const pidLog = path.join(tmp, "pids.log");
    const methodLog = path.join(tmp, "methods.log");
    const promptLog = path.join(tmp, "prompts.log");
    const overlapLog = path.join(tmp, "overlap.log");
    writeFakeBotAcpScript(scriptPath, {
      supportLoadSession: true,
      promptDelayMs: 120,
      usageMode: "result_camel",
      pidLogFile: pidLog,
      methodLogFile: methodLog,
      promptLogFile: promptLog,
      overlapLogFile: overlapLog,
    });

    const configuredWorkspaces: Array<{ dir: string; prefix: string }> = [];
    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "fakebot",
      displayName: "Fake Bot ACP",
      command: process.execPath,
      args: [scriptPath],
      preferredMcpTransport: "stdio",
      coordinatorModeId: "gs-coordinator",
      configureCoordinatorWorkspace(dir, prefix) {
        configuredWorkspaces.push({ dir, prefix });
        return { extraEnv: { GS_BOT_ISOLATED: "1" } };
      },
    });

    const db = openDatabase(path.join(tmp, "db"));
    runMigrations(db);
    cleanups.push(() => { if (db.open) db.close(); });
    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    cleanups.push(() => queue.stop());
    const engine = new SchedulingEngine(db, queue, new WorkerSlots(2));
    const mergeQueue = new MergeQueueService(db, engine, new WorktreeManager());
    const gateway = new SchedulingMcpGateway({ engine, mergeQueue });
    await gateway.start();
    cleanups.push(() => gateway.stop());

    const hibernations: BotResidentHibernationInfo[] = [];
    const driver = new AcpRuntimeDriver({
      dataDir: tmp,
      registry,
      mcpGateway: gateway,
      onBotSessionHibernated: (info) => hibernations.push(info),
    });
    cleanups.push(() => driver.close());

    expect(buildBotResidentSessionKey("proj-1", "mem-1")).toBe("bot:proj-1:mem-1");

    // 3a. Same (projectId, memberId) serializes strictly & reuses warm session
    const [r1, r2] = await Promise.all([
      driver.startBotResidentTurn({
        projectId: "proj-1",
        memberId: "mem-1",
        providerId: "fakebot",
        prompt: "first-turn",
        coldFallbackPrompt: "cold-first-turn",
        poolMaxEntries: 2,
      }),
      driver.startBotResidentTurn({
        projectId: "proj-1",
        memberId: "mem-1",
        providerId: "fakebot",
        prompt: "second-turn",
        coldFallbackPrompt: "cold-second-turn",
        poolMaxEntries: 2,
      }),
    ]);
    expect(r1.warmSessionReused).toBe(false);
    expect(r2.warmSessionReused).toBe(true);
    expect(r2.sessionId).toBe(r1.sessionId);
    expect(r1.usage?.usageSource).toBe("provider_actual");
    expect(configuredWorkspaces.some((w) => w.prefix === "gsorg")).toBe(true);

    const overlapEvents = fs.readFileSync(overlapLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(overlapEvents.every((e: { activePrompts: number }) => e.activePrompts === 1)).toBe(true);

    // First turn used coldFallbackPrompt, second used warm prompt
    const promptEntries = fs.readFileSync(promptLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(promptEntries[0].text).toBe("cold-first-turn");
    expect(promptEntries[1].text).toBe("second-turn");

    // 3b. Different members / projects run concurrently
    const t0 = Date.now();
    const [m2Res, p2Res] = await Promise.all([
      driver.startBotResidentTurn({
        projectId: "proj-1",
        memberId: "mem-2",
        providerId: "fakebot",
        prompt: "mem2-parallel",
        poolMaxEntries: 3,
      }),
      driver.startBotResidentTurn({
        projectId: "proj-2",
        memberId: "mem-1",
        providerId: "fakebot",
        prompt: "proj2-parallel",
        poolMaxEntries: 3,
      }),
    ]);
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(230); // two 120ms turns ran concurrently (plus tiny startup)
    expect(m2Res.sessionKey).toBe("bot:proj-1:mem-2");
    expect(p2Res.sessionKey).toBe("bot:proj-2:mem-1");

    // 3c. LRU eviction when poolMaxEntries = 2: touch mem-1, then add mem-3 -> mem-2 evicted
    const now = Date.now();
    await driver.startBotResidentTurn({
      projectId: "proj-1",
      memberId: "mem-1",
      providerId: "fakebot",
      prompt: "touch-mem1",
      poolMaxEntries: 2,
      now: now + 100,
    });
    const evictions: BotResidentHibernationInfo[] = [];
    await driver.startBotResidentTurn({
      projectId: "proj-1",
      memberId: "mem-3",
      providerId: "fakebot",
      prompt: "evict-oldest",
      poolMaxEntries: 2,
      now: now + 200,
      onBeforeEvict: (info) => evictions.push(info),
    });
    expect(evictions.length).toBeGreaterThanOrEqual(1);
    expect(evictions.some((e) => e.reason === "lru_eviction")).toBe(true);
    expect(driver.listWarmBotResidentSessionKeys().length).toBeLessThanOrEqual(2);
    expect(driver.hasWarmBotResidentSession("proj-1", "mem-1")).toBe(true);

    // 3d. Explicit hibernate + lossless loadSession resume
    const savedId = r1.sessionId;
    const hib = await driver.hibernateBotResidentSession("proj-1", "mem-1", "manual");
    expect(hib?.driverSessionId).toBe(savedId);
    expect(driver.hasWarmBotResidentSession("proj-1", "mem-1")).toBe(false);

    const resumed = await driver.startBotResidentTurn({
      projectId: "proj-1",
      memberId: "mem-1",
      providerId: "fakebot",
      prompt: "resumed-warm",
      coldFallbackPrompt: "resumed-cold",
      savedDriverSessionId: savedId,
      poolMaxEntries: 4,
    });
    expect(resumed.warmSessionReused).toBe(true);
    expect(resumed.resumedViaLoadSession).toBe(true);
    expect(resumed.sessionId).toBe(savedId);

    // 3e. Idle eviction (60m)
    const evictedIdle = await driver.evictIdleBotResidentSessions(3_600_000, Date.now() + 3_600_001);
    expect(evictedIdle.length).toBeGreaterThanOrEqual(1);
    expect(driver.listWarmBotResidentSessionKeys()).toHaveLength(0);
    expect(hibernations.length).toBeGreaterThanOrEqual(2);

    // 3f. Failed loadSession falls back smoothly to newSession + coldFallbackPrompt
    const failScript = path.join(tmp, "fake-bot-fail-load.cjs");
    const failPromptLog = path.join(tmp, "fail-prompts.log");
    writeFakeBotAcpScript(failScript, {
      supportLoadSession: true,
      failLoadSession: true,
      promptLogFile: failPromptLog,
    });
    const failRegistry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    failRegistry.registerProvider({
      id: "failbot",
      displayName: "Fail Load ACP",
      command: process.execPath,
      args: [failScript],
      preferredMcpTransport: "stdio",
    });
    const failDriver = new AcpRuntimeDriver({
      dataDir: tmp,
      registry: failRegistry,
      mcpGateway: gateway,
    });
    cleanups.push(() => failDriver.close());
    const fallbackRes = await failDriver.startBotResidentTurn({
      projectId: "proj-1",
      memberId: "mem-fallback",
      providerId: "failbot",
      prompt: "warm-only-delta",
      coldFallbackPrompt: "cold-full-context",
      savedDriverSessionId: "expired-driver-sess",
    });
    expect(fallbackRes.warmSessionReused).toBe(false);
    expect(fallbackRes.resumedViaLoadSession).toBe(false);
    const failPrompts = fs.readFileSync(failPromptLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(failPrompts[0].text).toBe("cold-full-context");

    await failDriver.close();
    expect(failDriver.listWarmBotResidentSessionKeys()).toHaveLength(0);
  });

  // ==================== 4. MemberResidentSessionService ====================
  it("manages project runtime policy, unique resident session, cross-thread delta privacy, checkpoints, ledger hash & 60m hibernation", async () => {
    const { server, projectId, adminMemberId, botAId, botBId } = await bootServer();
    const svc = new MemberResidentSessionService(server.db);

    // 4a. Default balanced policy & project_org_configs overrides
    const defaultPolicy = svc.getEffectiveRuntimePolicy(projectId);
    expect(defaultPolicy.tokenEconomyMode).toBe(DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode);
    expect(defaultPolicy.maxGroupMessagesPerDynamicGroup).toBe(DEFAULT_MEMBER_RUNTIME_POLICY.maxGroupMessagesPerDynamicGroup);
    expect(defaultPolicy.residentIdleHibernateMs).toBe(3_600_000);
    expect(defaultPolicy.residentCompactThresholdRatio).toBe(0.55);

    server.db
      .prepare(
        `INSERT INTO project_org_configs (project_id, token_economy_mode, delegation_mode, updated_at)
         VALUES (?, 'ultra_lean', 'team_first', ?)`,
      )
      .run(projectId, Date.now());
    const ultra = svc.getEffectiveRuntimePolicy(projectId);
    expect(ultra.tokenEconomyMode).toBe("ultra_lean");
    expect(ultra.delegationMode).toBe("team_first");
    expect(ultra.maxGroupMessagesPerDynamicGroup).toBe(TOKEN_ECONOMY_PRESETS.ultra_lean.maxGroupMessagesPerDynamicGroup);

    // 4b. Unique resident session per (project_id, member_id) with integer ms timestamps
    const t0 = 1_700_000_000_000;
    const s1 = svc.getOrCreateResidentSession(projectId, botAId, t0);
    const s2 = svc.getOrCreateResidentSession(projectId, botAId, t0 + 1000);
    expect(s2.id).toBe(s1.id);
    expect(Number.isInteger(s1.createdAt)).toBe(true);
    expect(Number.isInteger(s1.lastActiveAt)).toBe(true);

    // 4c. Deterministic SHA-256 ledger hash
    const h1 = computeLedgerHash({ constraintsMd: "A\r\nB", stateDigestMd: "S", repoMapMd: "R" });
    const h2 = computeLedgerHash({ constraintsMd: "A\nB", stateDigestMd: "S", repoMapMd: "R" });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);

    // 4d. Cross-thread cursor delta (anti-split-brain + strict DM privacy + same-ms monotonicity)
    const dm = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "dm", title: "Owner与A私聊", participants: [adminMemberId, botAId], isPrivate: true },
      { memberId: adminMemberId },
    );
    const group = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "战斗讨论群", participants: [adminMemberId, botAId, botBId] },
      { memberId: adminMemberId },
    );
    const wi = server.ctx.workItemService.createWorkItem(projectId, {
      title: "战斗手感调优",
      doneMeans: "完成验收",
      ownerMemberId: botAId,
    });

    server.ctx.orgMessageBus.postMessage(
      projectId,
      dm.id,
      { msgType: "chat", bodyMd: "DM_SECRET_CHANGE_DASH_COOLDOWN " + "详".repeat(400), recipientMemberIds: [botAId] },
      { memberId: adminMemberId },
    );
    // Insert a second message with identical timestamp to verify cursor monotonicity
    const sameTs = Date.now();
    server.db
      .prepare(
        `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, body_md, created_at)
         VALUES (?, ?, ?, 'chat', ?, 'SAME_MS_EVENT_2', ?)`,
      )
      .run("msg-same-ms-2", projectId, dm.id, adminMemberId, sameTs);

    const deltaA = svc.collectCrossThreadDelta(projectId, botAId, null, group.id, { maxSummaryChars: 300 });
    expect(deltaA.events.length).toBeGreaterThanOrEqual(2);
    expect(deltaA.formattedMd).toContain("[来源: dm/Owner与A私聊]");
    expect(deltaA.formattedMd).toContain("DM_SECRET_CHANGE_DASH_COOLDOWN");
    // Summary clamped to <= 300 chars
    const dmEv = deltaA.events.find((e) => e.summary.includes("DM_SECRET_CHANGE_DASH_COOLDOWN"))!;
    expect(dmEv.summary.length).toBeLessThanOrEqual(300);

    // Bot B MUST NOT see Owner<->Bot A's private DM
    const deltaB = svc.collectCrossThreadDelta(projectId, botBId, null, group.id);
    expect(deltaB.formattedMd).not.toContain("DM_SECRET_CHANGE_DASH_COOLDOWN");
    expect(deltaB.formattedMd).not.toContain("SAME_MS_EVENT_2");

    // Re-querying from returned latestCursor yields 0 duplicates
    const deltaA2 = svc.collectCrossThreadDelta(projectId, botAId, deltaA.latestCursor, group.id);
    expect(deltaA2.events).toHaveLength(0);

    // Associated work item event appears in delta
    server.db
      .prepare(
        `INSERT INTO work_item_events (id, item_id, actor_member_id, kind, body_md, created_at)
         VALUES (?, ?, ?, 'progress', 'WI_EVENT_DELTA_CHECK', ?)`,
      )
      .run("wie-p1-2-1", wi.id, adminMemberId, Date.now() + 5);
    const deltaA3 = svc.collectCrossThreadDelta(projectId, botAId, deltaA.latestCursor, group.id);
    expect(deltaA3.events.some((e) => e.summary.includes("WI_EVENT_DELTA_CHECK"))).toBe(true);

    // 4e. Compaction threshold (55% ratio OR 10 turns)
    expect(
      svc.shouldCompactCheckpoint(
        { approxContextTokens: 70_400, turnCount: 1 },
        DEFAULT_MEMBER_RUNTIME_POLICY,
        128_000,
      ).shouldCompact,
    ).toBe(true);
    expect(
      svc.shouldCompactCheckpoint(
        { approxContextTokens: 1000, turnCount: 10 },
        DEFAULT_MEMBER_RUNTIME_POLICY,
        128_000,
      ).shouldCompact,
    ).toBe(true);
    expect(
      svc.shouldCompactCheckpoint(
        { approxContextTokens: 20_000, turnCount: 3 },
        DEFAULT_MEMBER_RUNTIME_POLICY,
        128_000,
      ).shouldCompact,
    ).toBe(false);

    // 4f. Write & read mind checkpoints + rotation state reset
    svc.recordTurnCompletion({
      projectId,
      memberId: botAId,
      driverSessionId: "drv-1",
      providerId: "fakebot",
      modelId: "m1",
      lastEventCursor: deltaA3.latestCursor,
      lastLedgerHash: h1,
      turnCount: 10,
      approxContextTokens: 72_000,
      now: t0 + 10_000,
    });
    const cp1 = svc.writeMindCheckpoint({
      projectId,
      memberId: botAId,
      summaryMd: "已确认冲刺冷却方案",
      coveredUntilCursor: deltaA3.latestCursor,
      ledgerHash: h1,
      approxTokens: 400,
      now: t0 + 11_000,
    });
    expect(cp1.checkpointSeq).toBe(1);
    const cp2 = svc.writeMindCheckpoint({
      projectId,
      memberId: botAId,
      summaryMd: "更新后的检查点",
      coveredUntilCursor: deltaA3.latestCursor,
      ledgerHash: h1,
      approxTokens: 500,
      now: t0 + 12_000,
    });
    expect(cp2.checkpointSeq).toBe(2);
    expect(svc.getLatestMindCheckpoint(projectId, botAId)?.id).toBe(cp2.id);
    const afterCp = svc.getResidentSession(projectId, botAId)!;
    expect(afterCp.latestCheckpointId).toBe(cp2.id);
    expect(afterCp.status).toBe("rotating");
    expect(afterCp.turnCount).toBe(0);
    expect(afterCp.driverSessionId).toBeNull();

    // 4g. Idle hibernation after 60m
    svc.recordTurnCompletion({
      projectId,
      memberId: botAId,
      driverSessionId: "drv-2",
      status: "active",
      now: t0 + 20_000,
    });
    // Use balanced preset for hibernation check
    server.db.prepare(`DELETE FROM project_org_configs WHERE project_id = ?`).run(projectId);
    const notYet = svc.hibernateIdleSessions(t0 + 20_000 + 59 * 60_000);
    expect(notYet).toHaveLength(0);
    const hibernated = svc.hibernateIdleSessions(t0 + 20_000 + 60 * 60_000);
    expect(hibernated.some((s) => s.memberId === botAId && s.status === "hibernated")).toBe(true);
    expect(Number.isInteger(hibernated[0]!.hibernatedAt)).toBe(true);
  });

  // ==================== 5. MemberReadContextGateway ====================
  it("orders cache-friendly static prefix with outputLanguage & skills, applies independent ledger budgets + hash diff, and clamps pass-by-reference summaries", async () => {
    const { server, projectId, adminMemberId, botAId } = await bootServer();
    const now = Date.now();

    // Configure outputLanguage on project & recommended skill catalog
    server.db
      .prepare(`UPDATE projects SET settings_json = ? WHERE id = ?`)
      .run(JSON.stringify({ outputLanguage: "en" }), projectId);
    server.db
      .prepare(
        `INSERT INTO skills (id, slug, scope, project_id, name, description, content_md, content_hash, created_at, updated_at)
         VALUES (?, ?, 'project', ?, ?, ?, '# skill', 'hash1', ?, ?)`,
      )
      .run("skill-balance", "game-balance", projectId, "数值平衡分析", "负责战斗公式与经济仿真。\n第二行忽略", now, now);
    const prof = server.ctx.memberProfileService.ensureBotProfileForMember(botAId);
    server.ctx.memberProfileService.updateProfile(
      projectId,
      botAId,
      {
        expectedVersion: prof.profileVersion,
        charterMd: "CHARTER_MARKER_ALPHA",
        neverRules: ["NEVER_RULE_BETA"],
        recommendedSkillIds: ["skill-balance"],
      },
      {},
    );
    server.ctx.memoryFreshnessService.writeFact(
      botAId,
      projectId,
      { scope: "project", kind: "preference", text: "PREF_MEMORY_GAMMA", sourceKind: "manual_ui" },
      { actorKind: "human", isOwner: true },
    );

    const group = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "设计群", participants: [adminMemberId, botAId] },
      { memberId: adminMemberId },
    );
    for (let i = 1; i <= 25; i += 1) {
      server.ctx.orgMessageBus.postMessage(
        projectId,
        group.id,
        { msgType: "chat", bodyMd: `HIST_MSG_${String(i).padStart(2, "0")}`, recipientMemberIds: [botAId] },
        { memberId: adminMemberId },
      );
    }

    const longItemTitle = "ITEM_LONG_" + "题".repeat(160);
    const wi = server.ctx.workItemService.createWorkItem(projectId, {
      title: longItemTitle,
      doneMeans: "完成_" + "验".repeat(380),
      ownerMemberId: botAId,
    });

    const svc = new MemberResidentSessionService(server.db);
    const cp = svc.writeMindCheckpoint({
      projectId,
      memberId: botAId,
      summaryMd: "CHECKPOINT_MARKER_DELTA",
      approxTokens: 200,
    });

    // Cold start assembly
    const cold = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: botAId,
      triggerKind: "work_item",
      triggerItemId: wi.id,
      threadId: group.id,
      warmSessionReused: false,
      latestCheckpoint: cp,
    });

    // Strict static prefix order
    const idxIdentity = cold.prompt.indexOf("成员人设档案");
    const idxCharter = cold.prompt.indexOf("CHARTER_MARKER_ALPHA");
    const idxNever = cold.prompt.indexOf("NEVER_RULE_BETA");
    const idxLang = cold.prompt.indexOf("Output Language Policy: en");
    const idxSkill = cold.prompt.indexOf("数值平衡分析");
    const idxPref = cold.prompt.indexOf("PREF_MEMORY_GAMMA");
    expect(idxIdentity).toBeGreaterThanOrEqual(0);
    expect(idxCharter).toBeGreaterThan(idxIdentity);
    expect(idxNever).toBeGreaterThan(idxCharter);
    expect(idxLang).toBeGreaterThan(idxNever);
    expect(idxSkill).toBeGreaterThan(idxLang);
    expect(idxPref).toBeGreaterThan(idxSkill);

    // Independent ledger budgets: oversized CONSTRAINTS.md does NOT crowd out STATE_DIGEST or REPO_MAP
    expect(cold.prompt).toContain("STATE_MARKER_OK");
    expect(cold.prompt).toContain("REPO_MAP_MARKER_OK");
    expect(cold.ledgerHash).toMatch(/^[0-9a-f]{64}$/);
    const cBlockMatch = cold.prompt.match(/### CONSTRAINTS\.md\n([\s\S]*?)(?:\n### |$)/);
    expect(cBlockMatch).toBeTruthy();
    expect(cBlockMatch![1]!.length).toBeLessThanOrEqual(3060); // 3000 budget + tiny truncation tag

    // Cold start includes checkpoint + recent 20 messages (not #1..#5)
    expect(cold.prompt).toContain("CHECKPOINT_MARKER_DELTA");
    expect(cold.prompt).toContain("HIST_MSG_25");
    expect(cold.prompt).not.toContain("HIST_MSG_01");

    // Pass-by-reference truncation (<= 300 chars)
    expect(cold.prompt).not.toContain("验".repeat(320));

    // Warm turn with identical ledger hash skips full ledger body
    const session = svc.recordTurnCompletion({
      projectId,
      memberId: botAId,
      driverSessionId: "drv-warm-1",
      lastLedgerHash: cold.ledgerHash,
      lastEventCursor: cold.latestEventCursor,
      status: "active",
    });
    const warm = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: botAId,
      triggerKind: "manual",
      threadId: group.id,
      manualPrompt: "WARM_TRIGGER_ONLY",
      warmSessionReused: true,
      residentSession: session,
      latestCheckpoint: cp,
    });
    expect(warm.ledgerUnchangedSkipped).toBe(true);
    expect(warm.prompt).toContain(`项目账本：无变更（hash: ${cold.ledgerHash!.slice(0, 8)}）`);
    expect(warm.prompt).not.toContain("CHECKPOINT_MARKER_DELTA");
    expect(warm.prompt).not.toContain("HIST_MSG_25");
    expect(warm.prompt).toContain("WARM_TRIGGER_ONLY");
    expect(warm.prompt).toContain("OUTPUT LANGUAGE REMINDER: en");
  });

  // ==================== 6. BotTurnRunner & AcpBotDriver ====================
  it("tiers models without overriding explicit pins, persists bot_turns new columns, falls back on legacy driver, and blocks concluded dynamic groups", async () => {
    // 6a. Model tier classification
    expect(classifyBotTurnModelTier({ triggerKind: "message", triggerMsgType: "chat", policy: DEFAULT_MEMBER_RUNTIME_POLICY })).toBe("economy");
    expect(classifyBotTurnModelTier({ triggerKind: "digest", policy: DEFAULT_MEMBER_RUNTIME_POLICY })).toBe("standard");
    expect(classifyBotTurnModelTier({ triggerKind: "message", triggerMsgType: "escalation", policy: DEFAULT_MEMBER_RUNTIME_POLICY })).toBe("standard");
    expect(classifyBotTurnModelTier({ triggerKind: "manual", text: "请做完整架构规划与汇总", policy: DEFAULT_MEMBER_RUNTIME_POLICY })).toBe("standard");

    // 6b. AcpBotDriver legacy fallback when startBotResidentTurn is absent
    const legacyRuntime: AgentRuntimeDriver = {
      driverName: "legacy",
      async startCoordinatorTurn() { throw new Error("unused"); },
      async startSession(spec): Promise<DriverSessionHandle> {
        expect(spec.role).toBe("bot");
        return { sessionId: "legacy-s1", providerId: "mock", modelId: "mock-m", text: "legacy ok" };
      },
      async sendPrompt() { throw new Error("unused"); },
      async cancelTurn() {},
      async stopSession() {},
      async listProviders() { return []; },
      async checkHealth() { return { reachable: true, driverName: "legacy", providers: [] }; },
      async close() {},
    };
    const acpBotLegacy = new AcpBotDriver(legacyRuntime, () => ({ providerId: "mock", modelId: "mock-m", modelEffort: null }));
    const legacyRes = await acpBotLegacy.executeTurn({
      turnId: "t-leg",
      projectId: "p-1",
      memberId: "m-1",
      prompt: "hi",
      providerId: null,
      modelId: null,
      modelEffort: null,
      readScopeTier: "R0",
      mcpToken: "tok",
      mcpHttpUrl: null,
      callTool: async () => ({}),
    });
    expect(legacyRes.outputText).toBe("legacy ok");
    expect(legacyRes.usageSource).toBe("estimated");

    // 6c. Full BotTurnRunner integration: actual usage metering, model_tier, mission_id, warm_session_reused, explicit pin, concluded group block
    const calls: BotDriverTurnRequest[] = [];
    const customDriver: BotDriver = {
      driverName: "custom-warm",
      async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
        calls.push(req);
        if (calls.length === 1) {
          return {
            outputText: "第一轮真实用量回复",
            driverName: "custom-warm",
            providerId: "prov-x",
            modelId: req.modelId ?? "eco-1",
            driverSessionId: "warm-drv-1",
            warmSessionReused: false,
            inputTokens: 800,
            cachedInputTokens: 200,
            outputTokens: 120,
            totalTokens: 920,
            estimatedCostUsd: 0.011,
            usageSource: "provider_actual",
          };
        }
        return {
          outputText: "第二轮暖复用回复",
          driverName: "custom-warm",
          providerId: "prov-x",
          modelId: req.modelId ?? "eco-1",
          driverSessionId: "warm-drv-1",
          warmSessionReused: true,
          inputTokens: 300,
          cachedInputTokens: 250,
          outputTokens: 50,
          totalTokens: 350,
          estimatedCostUsd: 0.002,
          usageSource: "provider_actual",
        };
      },
    };
    const { server, projectId, adminMemberId, botAId } = await bootServer({ botDriver: customDriver });
    const now = Date.now();

    // Seed studio model pool with economy/low & standard/medium models on available FakeAcpDriver provider
    server.db
      .prepare(
        `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, dispatcher_agent, updated_at)
         VALUES ('default', 3, ?, 'opencode2', ?)
         ON CONFLICT(id) DO UPDATE SET
           dispatch_schema_version = 3,
           model_pool_json = excluded.model_pool_json,
           dispatcher_agent = excluded.dispatcher_agent,
           updated_at = excluded.updated_at`,
      )
      .run(
        JSON.stringify({
          entries: [
            { providerId: "opencode2", modelId: "flash-lite-eco", cells: { text: "low" } },
            { providerId: "opencode2", modelId: "sonnet-std", cells: { text: "medium", reasoning: "medium" } },
            { providerId: "opencode2", modelId: "pinned-model-99", cells: { text: "high", reasoning: "high" } },
          ],
        }),
        now,
      );
    expect(selectTieredModelFromStudioSettings(server.db, "economy", "opencode2")?.modelId).toBe("flash-lite-eco");
    expect(selectTieredModelFromStudioSettings(server.db, "standard", "opencode2")?.modelId).toBe("sonnet-std");

    // Seed a supervisor mission & dynamic group linked to mission
    server.db
      .prepare(
        `INSERT INTO supervisor_missions (id, project_id, scope_kind, owner_member_id, title, created_at, updated_at)
         VALUES ('mis-1', ?, 'project', ?, 'Mission 1', ?, ?)`,
      )
      .run(projectId, botAId, now, now);
    const dynGroup = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "动态群1", participants: [adminMemberId, botAId] },
      { memberId: adminMemberId },
    );
    server.db
      .prepare(`UPDATE org_threads SET is_dynamic_group = 1, group_status = 'active', mission_id = 'mis-1' WHERE id = ?`)
      .run(dynGroup.id);

    const first = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botAId,
      triggerKind: "manual",
      threadId: dynGroup.id,
      manualPrompt: "简单问候",
    });
    expect(first.held).toBe(false);
    await waitUntil(() => {
      const row = server.db.prepare(`SELECT status, held_reason, error_message FROM bot_turns WHERE id = ?`).get(first.turn.id) as { status: string; held_reason: string | null; error_message: string | null };
      if (row.status === "held" || row.status === "failed") {
        throw new Error(`first turn unexpectedly ${row.status}: ${row.held_reason} / ${row.error_message}`);
      }
      return row.status === "completed";
    }, 5000, "first bot turn");

    const row1 = server.db
      .prepare(`SELECT cached_input_tokens, usage_source, model_tier, mission_id, warm_session_reused, input_tokens, output_tokens, total_tokens, estimated_cost_usd FROM bot_turns WHERE id = ?`)
      .get(first.turn.id) as Record<string, unknown>;
    expect(row1.cached_input_tokens).toBe(200);
    expect(row1.usage_source).toBe("provider_actual");
    expect(row1.model_tier).toBe("economy");
    expect(row1.mission_id).toBe("mis-1");
    expect(row1.warm_session_reused).toBe(0);
    expect(row1.estimated_cost_usd).toBe(0.011);

    // Explicit member model pin must NOT be overridden
    const profA = server.ctx.memberProfileService.ensureBotProfileForMember(botAId);
    server.ctx.memberProfileService.updateProfile(
      projectId,
      botAId,
      {
        expectedVersion: profA.profileVersion,
        turnModelPrefs: { providerId: "opencode2", modelId: "pinned-model-99" },
      },
      {},
    );
    const second = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botAId,
      triggerKind: "digest",
      threadId: dynGroup.id,
      manualPrompt: "复杂规划汇总",
    });
    await waitUntil(() => {
      const row = server.db.prepare(`SELECT status, held_reason, error_message FROM bot_turns WHERE id = ?`).get(second.turn.id) as { status: string; held_reason: string | null; error_message: string | null };
      if (row.status === "held" || row.status === "failed") {
        throw new Error(`second turn unexpectedly ${row.status}: ${row.held_reason} / ${row.error_message}`);
      }
      return row.status === "completed";
    }, 5000, "second bot turn");
    expect(calls[1]!.modelId).toBe("pinned-model-99");
    const row2 = server.db
      .prepare(`SELECT warm_session_reused, model_tier, cached_input_tokens, usage_source FROM bot_turns WHERE id = ?`)
      .get(second.turn.id) as Record<string, unknown>;
    expect(row2.warm_session_reused).toBe(1);
    expect(row2.model_tier).toBe("standard");
    expect(row2.cached_input_tokens).toBe(250);
    expect(row2.usage_source).toBe("provider_actual");

    // Dynamic group concluded -> blocked at scheduleBotTurn with 0 extra driver calls
    server.db.prepare(`UPDATE org_threads SET group_status = 'concluded' WHERE id = ?`).run(dynGroup.id);
    const blocked = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botAId,
      triggerKind: "manual",
      threadId: dynGroup.id,
      manualPrompt: "结案后不应再唤醒",
    });
    expect(blocked.held).toBe(true);
    expect(blocked.turn.heldReason).toBe("dynamic_group_concluded");
    expect(calls).toHaveLength(2);

    // If concluded AFTER queuing, executeQueuedTurn also intercepts with 0 driver calls
    const queuedId = "bturn-concluded-race";
    server.db
      .prepare(
        `INSERT INTO bot_turns (id, project_id, member_id, trigger_kind, thread_id, status, outcome, created_at, updated_at)
         VALUES (?, ?, ?, 'manual', ?, 'queued', 'pending', ?, ?)`,
      )
      .run(queuedId, projectId, botAId, dynGroup.id, Date.now(), Date.now());
    const raced = await server.ctx.botTurnRunner.executeQueuedTurn(queuedId);
    expect(raced?.status).toBe("held");
    expect(raced?.heldReason).toBe("dynamic_group_concluded");
    expect(calls).toHaveLength(2);
  });

  // ==================== 7. OrgGuardrailService ====================
  it("unifies >= boundary for maxConsecutiveBotMessagesInThread, enforces dynamic group hard guardrails, and sums real usage costs", async () => {
    const { server, projectId, adminMemberId, directorId, botAId, botBId } = await bootServer();
    const guard = server.ctx.orgGuardrailService;

    // 7a. Unified >= boundary in BOTH checkMessageGuardrails and checkPreTurnGuardrails
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxHopCount: 10, maxConsecutiveBotMessagesInThread: 2 } },
    });
    const normalCh = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "边界测试群", participants: [directorId, botAId] },
      { memberId: adminMemberId },
    );
    server.ctx.orgMessageBus.postMessage(projectId, normalCh.id, { msgType: "chat", bodyMd: "Bot 消息 1，内容足够长" }, { memberId: directorId, isBot: true });
    server.ctx.orgMessageBus.postMessage(projectId, normalCh.id, { msgType: "chat", bodyMd: "Bot 消息 2，内容足够长" }, { memberId: botAId, isBot: true });

    const msgDec = guard.checkMessageGuardrails({
      projectId,
      threadId: normalCh.id,
      senderKind: "bot",
      msgType: "question",
      bodyMd: "第 3 条应当拦截",
      hopCount: 1,
    });
    const preDec = guard.checkPreTurnGuardrails({
      projectId,
      memberId: directorId,
      hopCount: 1,
      threadId: normalCh.id,
      isDirector: true,
    });
    expect(msgDec.action).toBe("hold_and_escalate");
    expect(msgDec.heldReason).toBe("thread_bot_roundtrip_limit");
    expect(preDec.allowed).toBe(false);
    expect(preDec.heldReason).toBe("thread_bot_roundtrip_limit");

    // 7b. Dynamic group guardrails: concluded / turn cap / message cap
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxHopCount: 10, maxConsecutiveBotMessagesInThread: 50 } },
    });
    const dyn = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "动态协作群", participants: [adminMemberId, directorId, botAId, botBId] },
      { memberId: adminMemberId },
    );
    server.db
      .prepare(`UPDATE org_threads SET is_dynamic_group = 1, group_status = 'active', group_max_messages = 4, group_max_turns_per_member = 2 WHERE id = ?`)
      .run(dyn.id);

    // botA already spoke 2 turns -> turn cap blocks botA, still allows botB
    const now = Date.now();
    for (let i = 0; i < 2; i += 1) {
      server.db
        .prepare(
          `INSERT INTO bot_turns (id, project_id, member_id, trigger_kind, thread_id, status, outcome, created_at, updated_at)
           VALUES (?, ?, ?, 'message', ?, 'completed', 'acted', ?, ?)`,
        )
        .run(`bt-turncap-${i}`, projectId, botAId, dyn.id, now + i, now + i);
    }
    const turnCapA = guard.checkPreTurnGuardrails({ projectId, memberId: botAId, hopCount: 0, threadId: dyn.id, isDirector: false, now });
    expect(turnCapA.allowed).toBe(false);
    expect(turnCapA.heldReason).toBe("dynamic_group_turn_cap");
    const allowB = guard.checkPreTurnGuardrails({ projectId, memberId: botBId, hopCount: 0, threadId: dyn.id, isDirector: false, now });
    expect(allowB.allowed).toBe(true);

    // Post 4 non-system messages -> message cap blocks botB & flags requiresDirectorClosure
    for (let i = 0; i < 4; i += 1) {
      server.db
        .prepare(
          `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, body_md, created_at)
           VALUES (?, ?, ?, 'chat', ?, ?, ?)`,
        )
        .run(`msg-cap-${i}`, projectId, dyn.id, adminMemberId, `动态群消息 ${i + 1}`, now + 10 + i);
    }
    const msgCapB = guard.checkPreTurnGuardrails({ projectId, memberId: botBId, hopCount: 0, threadId: dyn.id, isDirector: false, now });
    expect(msgCapB.allowed).toBe(false);
    expect(msgCapB.heldReason).toBe("dynamic_group_message_cap");
    expect(msgCapB.shouldEscalate).toBe(true);
    expect(msgCapB.detail?.requiresDirectorClosure).toBe(true);

    // Concluded status blocks immediately
    server.db.prepare(`UPDATE org_threads SET group_status = 'concluded' WHERE id = ?`).run(dyn.id);
    const concludedDec = guard.checkPreTurnGuardrails({ projectId, memberId: botBId, hopCount: 0, threadId: dyn.id, isDirector: false, now });
    expect(concludedDec.allowed).toBe(false);
    expect(concludedDec.heldReason).toBe("dynamic_group_concluded");

    // 7c. Real provider_actual cost budget accounting
    server.db
      .prepare(
        `UPDATE project_members SET budget_override_json = ? WHERE project_id = ? AND member_id = ?`,
      )
      .run(JSON.stringify({ dailyUsd: 0.05 }), projectId, botBId);
    server.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, status, outcome,
           input_tokens, cached_input_tokens, output_tokens, total_tokens,
           estimated_cost_usd, usage_source, created_at, updated_at
         ) VALUES ('bt-real-cost-1', ?, ?, 'manual', 'completed', 'acted', 2000, 500, 400, 2400, 0.055, 'provider_actual', ?, ?)`,
      )
      .run(projectId, botBId, now, now);
    const budgetDec = guard.checkPreTurnGuardrails({
      projectId,
      memberId: botBId,
      hopCount: 0,
      isDirector: false,
      now,
    });
    expect(budgetDec.allowed).toBe(false);
    expect(budgetDec.heldReason).toBe("budget_exceeded");
    expect(budgetDec.detail?.providerActualCostUsd).toBe(0.055);
  });
});
