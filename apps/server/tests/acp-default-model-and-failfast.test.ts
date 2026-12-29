import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  inferModelCapabilityTier,
  isModelFreeTier,
  STUDIO_GLOBAL_SCOPE_ID,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  AcpClient,
  AcpProviderStreamError,
  detectAcpFatalProviderError,
} from "../src/scheduling/acp-client.js";
import {
  AcpProviderRegistry,
  detectOpenCodeLocalAuthAndConfig,
  pickPreferredSubscriptionModel,
  selectPreferredDefaultModel,
} from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import {
  classifyFailure,
  createDefaultConnectivityProbe,
  evaluateRecoveryDecision,
  formatActionableProviderError,
  isFreeModelQuotaError,
  RecoveryTracker,
} from "../src/scheduling/failure-recovery.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { COORDINATOR_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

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

describe("Win v0.6.2 acceptance fix: default model selection & provider error fail-fast (TDD)", () => {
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

  describe("1. Protocol free-model detection", () => {
    it("recognizes free suffixes including :free and big-pickle while keeping paid models non-free", () => {
      expect(isModelFreeTier("opencode/big-pickle")).toBe(true);
      expect(isModelFreeTier("big-pickle")).toBe(true);
      expect(isModelFreeTier("opencode/deepseek-v4.1-flash-free")).toBe(true);
      expect(isModelFreeTier("openrouter/llama-3.3-70b:free")).toBe(true);
      expect(isModelFreeTier("openrouter/foo:free:nitro")).toBe(true);
      expect(isModelFreeTier("opencode-go/iceman-contributor-free")).toBe(true);

      expect(isModelFreeTier("opencode-go/deepseek-v4.1-flash")).toBe(false);
      expect(isModelFreeTier("zhipuai-coding-plan/glm-4.7")).toBe(false);
      expect(isModelFreeTier("github-copilot/gpt-4.1")).toBe(false);
      expect(isModelFreeTier("opencode-go/glm-5.3-flash")).toBe(false);

      expect(inferModelCapabilityTier("openrouter/foo:free")).toBe("free");
      expect(inferModelCapabilityTier("opencode/big-pickle")).toBe("free");
      expect(inferModelCapabilityTier("opencode-go/deepseek-v4.1-flash")).toBe("t1");
    });
  });

  describe("2. Read-only local OpenCode auth/config detection", () => {
    it("reads auth.json on Windows & POSIX layouts and ignores empty credentials", () => {
      const winHome = trackDir("gs-oc-win-home-");
      const winAuthDir = path.join(winHome, ".local", "share", "opencode");
      fs.mkdirSync(winAuthDir, { recursive: true });
      fs.writeFileSync(
        path.join(winAuthDir, "auth.json"),
        JSON.stringify({
          "zhipuai-coding-plan": { type: "api", key: "zhipu-key-redacted" },
          "github-copilot": { type: "oauth", access: "gho-token-redacted" },
          "opencode-go": { type: "api", key: "go-key-redacted" },
          "empty-provider": { type: "api", key: "   " },
          "missing-key": { type: "oauth" },
        }),
        "utf8",
      );

      const winDetected = detectOpenCodeLocalAuthAndConfig({
        platform: "win32",
        homeDir: winHome,
        env: { USERPROFILE: winHome },
      });
      expect(winDetected.authenticatedProviders.has("opencode-go")).toBe(true);
      expect(winDetected.authenticatedProviders.has("zhipuai-coding-plan")).toBe(true);
      expect(winDetected.authenticatedProviders.has("github-copilot")).toBe(true);
      expect(winDetected.authenticatedProviders.has("empty-provider")).toBe(false);
      expect(winDetected.authenticatedProviders.has("missing-key")).toBe(false);
      expect(winDetected.authenticatedProviders.has("opencode")).toBe(false);

      // POSIX with XDG_DATA_HOME
      const posixHome = trackDir("gs-oc-posix-home-");
      const xdgData = path.join(posixHome, "xdg-data");
      fs.mkdirSync(path.join(xdgData, "opencode"), { recursive: true });
      fs.writeFileSync(
        path.join(xdgData, "opencode", "auth.json"),
        JSON.stringify({ anthropic: { type: "api", key: "sk-ant-test" } }),
        "utf8",
      );
      const posixDetected = detectOpenCodeLocalAuthAndConfig({
        platform: "darwin",
        homeDir: posixHome,
        env: { HOME: posixHome, XDG_DATA_HOME: xdgData },
      });
      expect(posixDetected.authenticatedProviders.has("anthropic")).toBe(true);
      expect(posixDetected.authenticatedProviders.has("opencode-go")).toBe(false);
    });

    it("reads opencode.db credential table read-only, user opencode.json model/apiKey, and env keys", () => {
      const home = trackDir("gs-oc-db-home-");
      const dataDir = path.join(home, ".local", "share", "opencode");
      const cfgDir = path.join(home, ".config", "opencode");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.mkdirSync(cfgDir, { recursive: true });

      const dbPath = path.join(dataDir, "opencode.db");
      const ocDb = new Database(dbPath);
      ocDb.exec(
        "CREATE TABLE credential (integration_id TEXT, value TEXT, active INTEGER, time_updated INTEGER)",
      );
      ocDb
        .prepare("INSERT INTO credential VALUES (?, ?, ?, ?)")
        .run("opencode-go", JSON.stringify({ type: "api", key: "k-go" }), 1, 100);
      ocDb
        .prepare("INSERT INTO credential VALUES (?, ?, ?, ?)")
        .run("empty-int", JSON.stringify({ type: "api", key: "" }), 1, 100);
      ocDb.close();

      fs.writeFileSync(
        path.join(cfgDir, "opencode.json"),
        JSON.stringify({
          model: "zhipuai-coding-plan/glm-4.7",
          provider: {
            "zhipuai-coding-plan": { options: { apiKey: "z-key" } },
            emptyprov: { options: { apiKey: "" } },
          },
        }),
        "utf8",
      );

      const detected = detectOpenCodeLocalAuthAndConfig({
        platform: "linux",
        homeDir: home,
        env: {
          HOME: home,
          // Isolated .gamestudio XDG_CONFIG_HOME must be ignored!
          XDG_CONFIG_HOME: path.join(home, ".gamestudio", "coordinator", ".xdg-config"),
          ANTHROPIC_API_KEY: "ant-env-key",
          DEEPSEEK_API_KEY: "ds-env-key",
        },
      });
      expect(detected.authenticatedProviders.has("opencode-go")).toBe(true);
      expect(detected.authenticatedProviders.has("zhipuai-coding-plan")).toBe(true);
      expect(detected.authenticatedProviders.has("anthropic")).toBe(true);
      expect(detected.authenticatedProviders.has("deepseek")).toBe(true);
      expect(detected.authenticatedProviders.has("empty-int")).toBe(false);
      expect(detected.authenticatedProviders.has("emptyprov")).toBe(false);
      expect(detected.userConfiguredModel).toBe("zhipuai-coding-plan/glm-4.7");
    });
  });

  describe("3. Preferred default model selection avoids free opencode/big-pickle", () => {
    it("overrides opencode/big-pickle with authenticated opencode-go/deepseek-v4.1-flash (DESKTOP-FJS scenario)", () => {
      const models = [
        { value: "opencode/big-pickle", name: "Big Pickle" },
        { value: "opencode/deepseek-v4.1-flash-free", name: "DeepSeek Free" },
        { value: "zhipuai-coding-plan/glm-4.7", name: "GLM-4.7" },
        { value: "github-copilot/gpt-4.1", name: "GPT-4.1" },
        { value: "opencode-go/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      ];

      const selected = selectPreferredDefaultModel("opencode/big-pickle", models, {
        providerId: "opencode2",
        authenticatedProviders: ["zhipuai-coding-plan", "github-copilot", "opencode-go"],
      });
      expect(selected.modelId).toBe("opencode-go/deepseek-v4.1-flash");
      expect(selected.switched).toBe(true);
      expect(selected.isFreeFallback).toBe(false);
      expect(pickPreferredSubscriptionModel("opencode/big-pickle", models, {
        providerId: "opencode2",
        authenticatedProviders: ["zhipuai-coding-plan", "github-copilot", "opencode-go"],
      })).toBe("opencode-go/deepseek-v4.1-flash");
    });

    it("prefers other authenticated providers when opencode-go is not available, respects user config, and skips cooled pools", () => {
      const models = [
        { value: "opencode/big-pickle", name: "Big Pickle" },
        { value: "unauth-provider/some-model", name: "Unauth" },
        { value: "zhipuai-coding-plan/glm-4.7", name: "GLM-4.7" },
        { value: "github-copilot/gpt-4.1", name: "GPT-4.1" },
      ];

      const pickedAuth = selectPreferredDefaultModel("opencode/big-pickle", models, {
        providerId: "opencode2",
        authenticatedProviders: ["zhipuai-coding-plan", "github-copilot"],
      });
      expect(["zhipuai-coding-plan/glm-4.7", "github-copilot/gpt-4.1"]).toContain(
        pickedAuth.modelId,
      );
      expect(pickedAuth.isFreeFallback).toBe(false);

      // User configured model wins if authenticated & non-free
      const pickedUser = selectPreferredDefaultModel("opencode/big-pickle", models, {
        providerId: "opencode2",
        authenticatedProviders: ["zhipuai-coding-plan", "github-copilot"],
        userConfiguredModel: "github-copilot/gpt-4.1",
      });
      expect(pickedUser.modelId).toBe("github-copilot/gpt-4.1");
      expect(pickedUser.reason).toBe("user_config");

      // Cooled pool is skipped
      const pickedUncooled = selectPreferredDefaultModel("opencode/big-pickle", models, {
        providerId: "opencode2",
        authenticatedProviders: ["zhipuai-coding-plan", "github-copilot"],
        userConfiguredModel: "github-copilot/gpt-4.1",
        cooledPools: new Set(["opencode2:github-copilot"]),
      });
      expect(pickedUncooled.modelId).toBe("zhipuai-coding-plan/glm-4.7");
    });

    it("marks free-only fallback clearly when no non-free models exist", () => {
      const freeOnly = [
        { value: "opencode/big-pickle", name: "Big Pickle" },
        { value: "openrouter/model:free", name: "Free Model" },
      ];
      const res = selectPreferredDefaultModel("opencode/big-pickle", freeOnly, {
        providerId: "opencode2",
        authenticatedProviders: ["opencode-go"],
      });
      expect(res.isFreeFallback).toBe(true);
      expect(res.reason).toBe("free_only_fallback");
      expect(res.modelId).toBeNull();
    });

    it("AcpRuntimeDriver switches default coordinator off big-pickle, preserves explicit selection, and does not spawn on passive discovery", async () => {
      const root = trackDir("gs-oc-driver-default-");
      const home = path.join(root, "home");
      const dataDir = path.join(root, "data");
      const authDir = path.join(home, ".local", "share", "opencode");
      fs.mkdirSync(authDir, { recursive: true });
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(
        path.join(authDir, "auth.json"),
        JSON.stringify({ "opencode-go": { type: "api", key: "go-key" } }),
        "utf8",
      );

      const spawnLog = path.join(root, "spawns.log");
      const setModelLog = path.join(root, "set-model.log");
      const fakeCli = path.join(root, "fake-opencode.cjs");
      fs.writeFileSync(
        fakeCli,
        `
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(spawnLog)}, "spawn\\n");
let buf = "";
let activeModel = "opencode/big-pickle";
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
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } }, agentInfo: { name: "opencode", version: "1.19.6" } } });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "sess-oc-1",
          configOptions: [
            {
              id: "model",
              category: "model",
              currentValue: "opencode/big-pickle",
              options: [
                { value: "opencode/big-pickle", name: "Big Pickle" },
                { value: "opencode-go/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
                { value: "zhipuai-coding-plan/glm-4.7", name: "GLM-4.7" },
              ],
            },
          ],
        },
      });
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") {
        activeModel = msg.params.value;
        fs.appendFileSync(${JSON.stringify(setModelLog)}, msg.params.value + "\\n");
      }
      send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "model=" + activeModel } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
process.stdin.resume();
`,
        "utf8",
      );

      const db = openDatabase(path.join(dataDir, "db"));
      runMigrations(db);
      const gateway = new SchedulingMcpGateway({
        callbacks: {
          onCoordRoute: () => ({ ok: true }),
          onCoordAskUser: () => ({ ok: true }),
          onCoordReply: () => ({ ok: true }),
          onCoordListTickets: () => [],
          onCoordNote: () => ({ ok: true }),
        } as never,
      });
      await gateway.start();

      const registry = new AcpProviderRegistry({
        skipDefaultBuiltins: true,
        platform: process.platform,
        homeDir: home,
        env: { HOME: home, USERPROFILE: home },
      });
      registry.registerProvider({
        id: "opencode2",
        displayName: "OpenCode ACP",
        command: process.execPath,
        args: [fakeCli],
        preferredMcpTransport: "http",
      });

      const driver = new AcpRuntimeDriver({
        dataDir,
        registry,
        mcpGateway: gateway,
        deferLiveProbeOnPassive: true,
        platform: process.platform,
        homeDir: home,
        env: { HOME: home, USERPROFILE: home },
        openCodeLogDirs: false,
      });
      cleanups.push(async () => {
        await driver.close();
        await gateway.stop();
        if (db.open) db.close();
      });

      // Passive startup discovery must NOT spawn opencode
      await driver.listProviders(false);
      expect(fs.existsSync(spawnLog)).toBe(false);

      // Default coordinator (no explicit modelId) picks authenticated opencode-go/deepseek-v4.1-flash
      let resolvedDefault = "";
      const defaultTurn = await driver.startCoordinatorTurn({
        projectId: "proj-def",
        providerId: "opencode2",
        modelId: null,
        prompt: "ping",
        onModelResolved: (m) => {
          resolvedDefault = m;
        },
      });
      expect(resolvedDefault).toBe("opencode-go/deepseek-v4.1-flash");
      expect(defaultTurn.text).toBe("model=opencode-go/deepseek-v4.1-flash");

      // Explicit user choice of opencode/big-pickle MUST be respected
      await driver.invalidateCoordinator("proj-def", { force: true });
      let resolvedExplicit = "";
      const explicitTurn = await driver.startCoordinatorTurn({
        projectId: "proj-def",
        providerId: "opencode2",
        modelId: "opencode/big-pickle",
        prompt: "ping",
        onModelResolved: (m) => {
          resolvedExplicit = m;
        },
      });
      expect(resolvedExplicit).toBe("opencode/big-pickle");
      expect(explicitTurn.text).toBe("model=opencode/big-pickle");
    });
  });

  describe("4. Fail-fast provider error detection in AcpClient", () => {
    it("parses OpenCode log lines accurately and ignores small/title/INFO lines", () => {
      const freeErrLine =
        'timestamp=2026-12-23T10:42:07.511Z level=ERROR run=aac3fd2f message="stream error" providerID=opencode modelID=big-pickle session.id=ses_abc123 small=false agent=gs-coordinator mode=primary error.error="AI_APICallError: Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going: https://opencode.ai/go?utm_source=gateway&utm_medium=refusal&utm_campaign=free-limit"';
      const parsed = detectAcpFatalProviderError(freeErrLine, {
        requireSessionId: "ses_abc123",
        source: "provider_log",
      });
      expect(parsed?.category).toBe("free_quota_exhausted");
      expect(parsed?.providerId).toBe("opencode");
      expect(parsed?.modelId).toBe("opencode/big-pickle");
      expect(parsed?.rawMessage).toContain("Free usage limit reached");

      // Wrong session id ignored
      expect(
        detectAcpFatalProviderError(freeErrLine, {
          requireSessionId: "ses_other",
          source: "provider_log",
        }),
      ).toBeNull();

      // Background title / small=true ignored
      const smallLine = freeErrLine.replace("small=false agent=gs-coordinator", "small=true agent=title");
      expect(
        detectAcpFatalProviderError(smallLine, {
          requireSessionId: "ses_abc123",
          source: "provider_log",
        }),
      ).toBeNull();

      // Normal INFO line ignored
      expect(
        detectAcpFatalProviderError(
          'timestamp=2026-12-23T10:42:06Z level=INFO session.id=ses_abc123 message="llm runtime selected"',
          { requireSessionId: "ses_abc123", source: "provider_log" },
        ),
      ).toBeNull();

      // 401/402/429 detection
      expect(
        detectAcpFatalProviderError("AI_APICallError: HTTP 401 Invalid API key", {
          source: "stderr",
        })?.category,
      ).toBe("fatal_auth");
      expect(
        detectAcpFatalProviderError("AI_APICallError: statusCode=402 Payment Required", {
          source: "stderr",
        })?.category,
      ).toBe("quota_exhausted");
      expect(
        detectAcpFatalProviderError("AI_APICallError: HTTP 429 Too Many Requests", {
          source: "stderr",
        })?.category,
      ).toBe("rate_limited");
    });

    it("fails fast on stderr, session/update error, and OpenCode log tailing while cancelling on grace-window recovery and preserving idleTimeoutMs", async () => {
      const root = trackDir("gs-acp-failfast-");
      const logDir = path.join(root, "logs");
      fs.mkdirSync(logDir, { recursive: true });
      const logFile = path.join(logDir, "opencode.log");
      fs.writeFileSync(logFile, "", "utf8");

      const fakeScript = path.join(root, "fake-failfast.cjs");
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
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "ses_ff_1", configOptions: [] } });
    } else if (msg.method === "session/prompt") {
      const mode = msg.params.prompt[0].text;
      if (mode === "stderr-free-limit") {
        process.stderr.write("AI_APICallError: Free usage limit reached. Subscribe to OpenCode Go.\\n");
      } else if (mode === "stderr-401") {
        process.stderr.write("AI_APICallError: HTTP 401 Invalid API key\\n");
      } else if (mode === "update-error") {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "ses_ff_1", update: { sessionUpdate: "error", error: "insufficient_quota: credit balance is too low" } } });
      } else if (mode === "log-free-limit") {
        setTimeout(() => {
          fs.appendFileSync(logFile, 'timestamp=2026-12-23T10:42:07.511Z level=ERROR run=x message="stream error" providerID=opencode modelID=big-pickle session.id=ses_other small=false agent=gs-coordinator error.error="AI_APICallError: Free usage limit reached"\\n');
          fs.appendFileSync(logFile, 'timestamp=2026-12-23T10:42:07.512Z level=ERROR run=x message="stream error" providerID=opencode modelID=big-pickle session.id=ses_ff_1 small=true agent=title error.error="AI_APICallError: Free usage limit reached"\\n');
          fs.appendFileSync(logFile, 'timestamp=2026-12-23T10:42:07.513Z level=ERROR run=x message="stream error" providerID=opencode modelID=big-pickle session.id=ses_ff_1 small=false agent=gs-coordinator error.error="AI_APICallError: Free usage limit reached. Free models work in OpenCode"\\n');
        }, 30);
      } else if (mode === "log-429-recovers") {
        fs.appendFileSync(logFile, 'timestamp=2026-12-23T10:42:07.513Z level=ERROR run=x message="stream error" session.id=ses_ff_1 small=false error.error="AI_APICallError: HTTP 429 Too Many Requests"\\n');
        setTimeout(() => {
          send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "ses_ff_1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "recovered" } } } });
          send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        }, 80);
      } else if (mode === "silent-slow") {
        // Never emits anything, should hit idleTimeoutMs cleanly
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
        sessionLogWatch: { logDirs: [logDir], pollIntervalMs: 30 },
        failFastGraceMs: 250,
      });
      cleanups.push(() => client.close());

      await client.initialize(5000);
      const sess = await client.newSession({ cwd: root, mcpServers: [] }, 5000);

      // stderr free quota limit
      const t0 = Date.now();
      await expect(
        client.prompt(sess.sessionId, "stderr-free-limit", { timeoutMs: 0, idleTimeoutMs: 180_000 }),
      ).rejects.toMatchObject({ name: "AcpProviderStreamError", category: "free_quota_exhausted" });
      expect(Date.now() - t0).toBeLessThan(1500);

      // stderr 401
      await expect(
        client.prompt(sess.sessionId, "stderr-401", { timeoutMs: 0, idleTimeoutMs: 180_000 }),
      ).rejects.toMatchObject({ name: "AcpProviderStreamError", category: "fatal_auth" });

      // session/update error
      await expect(
        client.prompt(sess.sessionId, "update-error", { timeoutMs: 0, idleTimeoutMs: 180_000 }),
      ).rejects.toMatchObject({ name: "AcpProviderStreamError", category: "quota_exhausted" });

      // log-file free quota limit (only matching session.id & small=false)
      const tLog = Date.now();
      await expect(
        client.prompt(sess.sessionId, "log-free-limit", { timeoutMs: 0, idleTimeoutMs: 180_000 }),
      ).rejects.toMatchObject({
        name: "AcpProviderStreamError",
        category: "free_quota_exhausted",
        modelId: "opencode/big-pickle",
      });
      expect(Date.now() - tLog).toBeLessThan(1500);

      // Grace window recovery cancels abort when healthy update arrives
      const recovered = await client.prompt(sess.sessionId, "log-429-recovers", {
        timeoutMs: 0,
        idleTimeoutMs: 5000,
      });
      expect(recovered.text).toBe("recovered");

      // Normal silent prompt still hits idleTimeoutMs
      await expect(
        client.prompt(sess.sessionId, "silent-slow", { timeoutMs: 0, idleTimeoutMs: 180 }),
      ).rejects.toThrow(/ACP request 'session\/prompt' idle for 180ms without any activity/);
    });
  });

  describe("5. Failure recovery classification & actionable Chinese copy", () => {
    it("classifies free quota limits and fatal API key errors while keeping transient 429 & ambiguous auth contracts", async () => {
      const freeErr =
        "AI_APICallError: Free usage limit reached. Free models work in OpenCode; subscribe to OpenCode Go to keep going";
      expect(classifyFailure(freeErr)).toBe("quota_exhausted");
      expect(isFreeModelQuotaError(freeErr, "opencode/big-pickle")).toBe(true);
      expect(classifyFailure("AI_APICallError: HTTP 401 Invalid API key")).toBe("fatal_auth");
      expect(classifyFailure("statusCode=402 Payment Required")).toBe("quota_exhausted");
      // Existing contracts remain intact
      expect(classifyFailure("HTTP 429 rate limit exceeded, retry after 2s")).toBe(
        "transient_network",
      );
      expect(classifyFailure("ACP error (-32000): Authentication required")).toBe(
        "fatal_auth",
      );

      const formatted = formatActionableProviderError({
        kind: "free_quota_exhausted",
        errorMessage: freeErr,
        providerId: "opencode2",
        modelId: "opencode/big-pickle",
      });
      expect(formatted).toContain("当前免费模型");
      expect(formatted).toContain("opencode/big-pickle");
      expect(formatted).toContain("额度已用完");
      expect(formatted).toContain("设置 → CLI 与模型");

      const tracker = new RecoveryTracker();
      const decision = await evaluateRecoveryDecision({
        key: "coord:test",
        errorMessage: "AI_APICallError: invalid_api_key",
        tracker,
        connectivityProbe: createDefaultConnectivityProbe("127.0.0.1", 50),
        maxAutoHealRounds: 0,
      });
      expect(decision.action).toBe("waiting_auth_recovery");
      if (decision.action === "waiting_auth_recovery") {
        expect(decision.category).toBe("auth_failed");
        expect(decision.retryable).toBe(false);
        expect(decision.requiresUserAction).toBe(true);
        expect(decision.userMessage).toContain("认证失败");
      }
    });
  });

  describe("6. SchedulingOrchestrator coordinator safe auto-fallback & actionable error surfacing", () => {
    async function setupServer(fakeDriver: FakeAcpDriver) {
      const tmpRoot = trackDir("gs-orch-ff-");
      const dataDir = path.join(tmpRoot, "data");
      const repoDir = path.join(tmpRoot, "game-repo");
      fs.mkdirSync(repoDir, { recursive: true });
      git(repoDir, ["init", "-q", "-b", "main"]);
      git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
      git(repoDir, ["config", "user.name", "Test"]);
      fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
      git(repoDir, ["add", "."]);
      git(repoDir, ["commit", "-q", "-m", "init"]);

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
          name: "QA FailFast",
          idea: "Test failfast",
          engineType: "web",
          localPath: repoDir,
          autoStart: false,
        }),
      });
      const created = (await createRes.json()) as { project: { id: string } };
      return { server, httpBase, cookie, projectId: created.project.id };
    }

    it("auto-fallbacks once safely when free model hits quota before acting, and refuses duplicate retry after side effects", async () => {
      const fakeDriver = new FakeAcpDriver();
      fakeDriver.providersOverride = [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: true,
          resolvedPath: "/usr/local/bin/opencode",
          version: "1.19.6",
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          defaultModelId: "opencode/big-pickle",
          models: [
            { id: "opencode/big-pickle", name: "Big Pickle" },
            { id: "opencode-go/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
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
          defaultModelId: "gemini-4-neon",
          models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
        },
      ];
      const { httpBase, cookie, projectId } = await setupServer(fakeDriver);
      await fetch(`${httpBase}/api/studio/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          modelFallbackPolicy: {
            enabled: true,
            globalFallbacks: [
              { providerId: "opencode2", modelId: "opencode-go/deepseek-v4.1-flash" },
            ],
          },
        }),
      });

      const calls: string[] = [];
      fakeDriver.onCoordinatorTurn = async ({ providerId, modelId, mcpHttpUrl, onModelResolved }) => {
        const eff = modelId || "opencode/big-pickle";
        calls.push(`${providerId}:${eff}`);
        onModelResolved?.(eff);
        if (eff === "opencode/big-pickle") {
          throw new AcpProviderStreamError({
            category: "free_quota_exhausted",
            rawMessage: "AI_APICallError: Free usage limit reached",
            providerId: "opencode",
            modelId: "opencode/big-pickle",
            source: "provider_log",
          });
        }
        await callMcpTool(mcpHttpUrl, "coord_reply", { text: "OK 已切换完成" });
        return { text: "" };
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "请回复 OK" }),
      });

      await vi.waitFor(
        async () => {
          const st = (await (
            await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
              headers: { Cookie: cookie },
            })
          ).json()) as { messages: Array<{ role: string; kind: string; contentMd: string }> };
          expect(st.messages.some((m) => m.contentMd.includes("OK 已切换完成"))).toBe(true);
        },
        { timeout: 5000 },
      );
      expect(calls).toEqual([
        "opencode2:opencode/big-pickle",
        "opencode2:opencode-go/deepseek-v4.1-flash",
      ]);

      // Side-effect guard: if coordinator already called coord_reply before stream error, do NOT retry
      let secondTurnCalls = 0;
      await fetch(`${httpBase}/api/studio/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          dispatcherAgent: "antigravity",
          dispatcherModel: "gemini-4-neon",
        }),
      });
      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl }) => {
        secondTurnCalls += 1;
        await callMcpTool(mcpHttpUrl, "coord_reply", { text: "已执行副作用" });
        throw new AcpProviderStreamError({
          category: "quota_exhausted",
          rawMessage: "AI_APICallError: insufficient_quota",
          providerId: "antigravity",
          modelId: "gemini-4-neon",
          source: "stderr",
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "第二条消息" }),
      });

      await vi.waitFor(
        async () => {
          const st = (await (
            await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
              headers: { Cookie: cookie },
            })
          ).json()) as { messages: Array<{ kind: string; contentMd: string }> };
          expect(st.messages.some((m) => m.kind === "error" && m.contentMd.includes("订阅额度"))).toBe(true);
        },
        { timeout: 5000 },
      );
      expect(secondTurnCalls).toBe(1);
    });

    it("surfaces actionable Chinese error & switch_model hint for both project and global coordinator when no fallback exists", async () => {
      const fakeDriver = new FakeAcpDriver();
      fakeDriver.providersOverride = [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: true,
          resolvedPath: "/usr/local/bin/opencode",
          version: "1.19.6",
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          defaultModelId: "opencode/big-pickle",
          models: [{ id: "opencode/big-pickle", name: "Big Pickle" }],
        },
      ];
      const { httpBase, cookie, projectId } = await setupServer(fakeDriver);
      await fetch(`${httpBase}/api/studio/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          modelFallbackPolicy: { enabled: false },
        }),
      });

      fakeDriver.onCoordinatorTurn = async ({ onModelResolved }) => {
        onModelResolved?.("opencode/big-pickle");
        throw new AcpProviderStreamError({
          category: "free_quota_exhausted",
          rawMessage: "AI_APICallError: Free usage limit reached",
          providerId: "opencode",
          modelId: "opencode/big-pickle",
          source: "provider_log",
        });
      };

      // Project coordinator
      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "项目总控测试" }),
      });

      await vi.waitFor(
        async () => {
          const st = (await (
            await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
              headers: { Cookie: cookie },
            })
          ).json()) as {
            messages: Array<{
              kind: string;
              contentMd: string;
              payload?: Record<string, unknown>;
            }>;
          };
          const errMsg = st.messages.find((m) => m.kind === "error");
          expect(errMsg).toBeDefined();
          expect(errMsg!.contentMd).toContain("当前免费模型");
          expect(errMsg!.contentMd).toContain("额度已用完");
          expect(errMsg!.contentMd).toContain("opencode/big-pickle");
          expect(errMsg!.payload?.category).toBe("free_quota_exhausted");
          expect(errMsg!.payload?.actionHint).toBe("switch_model");
        },
        { timeout: 5000 },
      );

      // Global coordinator
      expect(STUDIO_GLOBAL_SCOPE_ID).toBeTruthy();
      await fetch(`${httpBase}/api/dispatch/global/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "通用总控测试" }),
      });

      await vi.waitFor(
        async () => {
          const st = (await (
            await fetch(`${httpBase}/api/dispatch/global`, {
              headers: { Cookie: cookie },
            })
          ).json()) as {
            messages: Array<{
              kind: string;
              contentMd: string;
              payload?: Record<string, unknown>;
            }>;
          };
          const errMsg = st.messages.find((m) => m.kind === "error");
          expect(errMsg).toBeDefined();
          expect(errMsg!.contentMd).toContain("当前免费模型");
          expect(errMsg!.contentMd).toContain("额度已用完");
          expect(errMsg!.payload?.category).toBe("free_quota_exhausted");
          expect(errMsg!.payload?.actionHint).toBe("switch_model");
        },
        { timeout: 5000 },
      );
    });
  });
});
