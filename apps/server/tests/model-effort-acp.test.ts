import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { resolveWorkerRouting } from "../src/services/routing-and-skills-service.js";
import { ModelFailoverResolver, QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";

const TEMP_BASE =
  process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

function createFakeAcpScript(logPath: string): string {
  return `
const fs = require("node:fs");
let buf = "";
let currentModel = "gemini-4-neon";
let currentThought = "high";

const MODELS = [
  { value: "gemini-4-neon", name: "Gemini Neon" },
  { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
];

function getThoughtOption(modelId) {
  if (modelId === "gemini-4-neon") {
    return {
      id: "thought_level",
      name: "Thinking Level",
      category: "thought_level",
      type: "select",
      currentValue: currentThought || "high",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
        { value: "xhigh", name: "Extra" },
      ],
    };
  }
  if (modelId === "claude-opus-5-5") {
    return {
      id: "thought_level",
      name: "Thinking Level",
      category: "thought_level",
      type: "select",
      currentValue: "medium",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    };
  }
  return null;
}

function buildConfigOptions(modelId) {
  const opts = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: modelId,
      options: MODELS,
    },
  ];
  const thought = getThoughtOption(modelId);
  if (thought) opts.push(thought);
  opts.push({
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "default",
    options: [
      { value: "default", name: "Default" },
      { value: "auto", name: "Auto" },
    ],
  });
  return opts;
}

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
    fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(msg) + "\\n");
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { mcpCapabilities: { http: false } },
          agentInfo: { name: "MockEffortACP", version: "1.5.25" },
        },
      });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "sess-effort-1",
          configOptions: buildConfigOptions(currentModel),
          models: {
            currentModelId: "gemini-4-neon-high",
            availableModels: [
              { modelId: "gemini-4-neon-high", name: "Gemini Neon (High)" },
              { modelId: "gemini-4-neon-xhigh", name: "Gemini Neon (XHigh)" },
              { modelId: "gemini-4-neon-low", name: "Gemini Neon (Low)" },
              { modelId: "claude-opus-5-5-medium", name: "Claude Opus 5.5 (Medium)" },
              { modelId: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)" },
              { modelId: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
            ],
          },
        },
      });
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") {
        currentModel = msg.params.value;
      } else if (msg.params.configId === "thought_level" || msg.params.configId === "effort") {
        currentThought = msg.params.value;
      }
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          configOptions: buildConfigOptions(currentModel),
        },
      });
    } else if (msg.method === "session/prompt") {
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`;
}

describe("ACP model discovery deduplication & effort end-to-end (TDD)", () => {
  it("excludes legacy cartesian availableModels variants when configOptions[model] exists and probes per-model supportedEfforts", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-effort-discover-"));
    const logPath = path.join(tmpRoot, "rpc.jsonl");
    const binPath = path.join(tmpRoot, "fake-acp.cjs");
    fs.writeFileSync(binPath, createFakeAcpScript(logPath), "utf8");
    cleanups.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "antigravity",
      displayName: "Antigravity ACP",
      command: process.execPath,
      args: [binPath],
      preferredMcpTransport: "stdio",
    });

    const discovered = await registry.discoverAll({ forceRefresh: true });
    expect(discovered).toHaveLength(1);
    const provider = discovered[0]!;
    expect(provider.available).toBe(true);
    expect(provider.supportsEffort).toBe(true);
    expect(provider.thoughtConfigOptionId).toBe("thought_level");

    // Only the 3 clean base models from configOptions[model] (no (High)/(Low)/(XHigh) pollution)
    expect(provider.models?.map((m) => m.id)).toEqual([
      "gemini-4-neon",
      "claude-opus-5-5",
      "gemini-pro-orchestrator-neon",
    ]);

    const neon = provider.models?.find((m) => m.id === "gemini-4-neon");
    expect(neon?.displayName ?? neon?.name).toBe("Gemini Neon");
    expect(neon?.effortConfigId).toBe("thought_level");
    expect(neon?.defaultEffort).toBe("high");
    expect(neon?.supportedEfforts?.map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);

    const opus = provider.models?.find((m) => m.id === "claude-opus-5-5");
    expect(opus?.defaultEffort).toBe("medium");
    expect(opus?.supportedEfforts?.map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);

    const orch = provider.models?.find((m) => m.id === "gemini-pro-orchestrator-neon");
    expect(orch?.supportedEfforts).toBeUndefined();
  });

  it("applies both model and thought_level in startSession, splits legacy combined IDs, and hot-switches effort on warm coordinator", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-effort-driver-"));
    const logPath = path.join(tmpRoot, "rpc.jsonl");
    const binPath = path.join(tmpRoot, "fake-acp.cjs");
    fs.writeFileSync(binPath, createFakeAcpScript(logPath), "utf8");

    const db = openDatabase(path.join(tmpRoot, "db"));
    runMigrations(db);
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
      displayName: "Antigravity ACP",
      command: process.execPath,
      args: [binPath],
      preferredMcpTransport: "stdio",
    });

    const driver = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "runtime"),
      registry,
      mcpGateway: gateway,
    });

    cleanups.push(async () => {
      await driver.close();
      await gateway.stop();
      await queue.stop();
      if (db.open) db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    // 1) Worker startSession with explicit model + effort
    await driver.startSession({
      projectId: "proj-1",
      role: "worker",
      providerId: "antigravity",
      modelId: "claude-opus-5-5",
      modelEffort: "high",
      cwd: tmpRoot,
      initialPrompt: "hello",
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });

    // 2) Legacy combined model ID should split into base model + effort
    await driver.startSession({
      projectId: "proj-1",
      role: "worker",
      providerId: "antigravity",
      modelId: "gemini-4-neon-xhigh",
      cwd: tmpRoot,
      initialPrompt: "legacy",
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });

    // 3) Warm coordinator effort-only switch should apply thought_level in-session
    await driver.startCoordinatorTurn({
      projectId: "proj-coord",
      providerId: "antigravity",
      modelId: "gemini-4-neon",
      modelEffort: "low",
      prompt: "turn 1",
    });
    const sw = await driver.requestCoordinatorSwitch("proj-coord", {
      providerId: "antigravity",
      modelId: "gemini-4-neon",
      modelEffort: "xhigh",
      reason: "studio_settings_updated",
    });
    expect(sw.status).toBe("applied");
    expect(sw.sessionPreserved).toBe(true);
    expect(driver.getWarmCoordinatorInfo("proj-coord")?.modelEffort).toBe("xhigh");

    const calls = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
      .filter((m) => m.method === "session/set_config_option")
      .map((m) => [m.params?.configId, m.params?.value]);

    expect(calls).toContainEqual(["model", "claude-opus-5-5"]);
    expect(calls).toContainEqual(["thought_level", "high"]);
    expect(calls).toContainEqual(["thought_level", "xhigh"]);
    expect(calls).toContainEqual(["thought_level", "low"]);
  });

  it("resolves worker effort precedence and persists migration 031 columns and failover effort", () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-effort-db-"));
    const db = openDatabase(path.join(tmpRoot, "db"));
    runMigrations(db);
    cleanups.push(() => {
      if (db.open) db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const cols = db
      .prepare("PRAGMA table_info(studio_settings)")
      .all() as Array<{ name: string }>;
    expect(cols.map((c) => c.name)).toContain("dispatcher_effort");
    expect(cols.map((c) => c.name)).toContain("worker_effort");

    const routedDefault = resolveWorkerRouting({
      explicitTaskType: "coding",
      roleLabel: "程序",
      taskTitle: "实现接口",
      goalMd: "实现设置页档位保存",
      settings: {
        workerAgent: "antigravity",
        workerModel: "gemini-4-neon",
        workerEffort: "high",
        taskRouting: {
          coding: { enabled: true, providerId: "", modelId: "" },
        },
      },
    });
    expect(routedDefault.modelEffort).toBe("high");

    const routedTaskRule = resolveWorkerRouting({
      explicitTaskType: "design",
      roleLabel: "策划",
      taskTitle: "设计档位方案",
      goalMd: "撰写简报",
      settings: {
        workerAgent: "antigravity",
        workerModel: "gemini-4-neon",
        workerEffort: "medium",
        taskRouting: {
          design: {
            enabled: true,
            providerId: "opencode2",
            modelId: "opencode-go/glm-5.4",
            effort: "max",
          },
        },
      },
    });
    expect(routedTaskRule.providerId).toBe("opencode2");
    expect(routedTaskRule.modelId).toBe("opencode-go/glm-5.4");
    expect(routedTaskRule.modelEffort).toBe("max");

    const routedCrossCliEmptyEffort = resolveWorkerRouting({
      explicitTaskType: "qa_verify",
      roleLabel: "QA",
      taskTitle: "跑测试",
      goalMd: "验收",
      settings: {
        workerAgent: "antigravity",
        workerModel: "gemini-4-neon",
        workerEffort: "xhigh",
        taskRouting: {
          qa_verify: {
            enabled: true,
            providerId: "opencode2",
            modelId: "opencode-go/qwen4-max",
          },
        },
      },
    });
    expect(routedCrossCliEmptyEffort.modelEffort).toBeNull();

    // Failover propagates fallback target effort
    const cooldowns = new QuotaCooldownRegistry(db);
    const resolver = new ModelFailoverResolver(cooldowns);
    const failover = resolver.resolve({
      currentProviderId: "antigravity",
      currentModelId: "gemini-4-neon",
      taskType: "coding",
      policy: {
        ...DEFAULT_MODEL_FALLBACK_POLICY,
        globalFallbacks: [
          {
            providerId: "opencode2",
            modelId: "opencode-go/glm-5.4",
            effort: "max",
          },
        ],
      },
      taskRouting: {},
      providers: [
        {
          id: "antigravity",
          displayName: "Antigravity ACP",
          available: true,
          resolvedPath: "/bin/agy",
          version: "1.5.25",
          supportsHttpMcp: false,
          supportsStdioMcp: true,
          models: [{ id: "gemini-4-neon", name: "Gemini Neon" }],
        },
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: true,
          resolvedPath: "/bin/opencode",
          version: "2.5.1",
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          models: [{ id: "opencode-go/glm-5.4", name: "GLM-5.4" }],
        },
      ],
    });
    expect(failover.switched).toBe(true);
    if (failover.switched) {
      expect(failover.modelEffort).toBe("max");
    }
  });
});
