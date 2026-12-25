import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";
import { WorkerSlots } from "../src/scheduling/worker-slots.js";
import { SchedulingEngine } from "../src/scheduling/scheduling-engine.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";
import { MergeQueueService } from "../src/scheduling/merge-queue-service.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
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

describe("Settings Persistence, Live CLI/Model Propagation & Task-Type Routing (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-routing-tdd-"));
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
      STUDIO_TOKEN_SECRET: "routing-test-secret-0123456789abc",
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
        name: "Routing Test Game",
        idea: "Build RPG combat",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, repoDir, tmpRoot };
  }

  it("Bugfix 1: updating dispatcher/worker CLI & model in /api/studio/settings takes effect immediately without restart and reflects in existing project dispatch state", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    // Before updating settings, project thread already exists (created with initial defaults opencode2 / antigravity)
    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "antigravity",
        dispatcherModel: "gemini-2.5-flash",
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      settings: {
        dispatcherAgent: string;
        dispatcherModel: string;
        workerAgent: string;
        workerModel: string;
      };
    };
    expect(patchJson.settings.dispatcherAgent).toBe("antigravity");
    expect(patchJson.settings.dispatcherModel).toBe("gemini-2.5-flash");
    expect(patchJson.settings.workerAgent).toBe("opencode2");
    expect(patchJson.settings.workerModel).toBe("opencode-go/qwen3.8-max");

    // Existing project thread state must immediately show the updated global coordinator CLI/model
    const dispatchBefore = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    const dispatchBeforeJson = (await dispatchBefore.json()) as {
      thread: {
        effectiveDispatcherAgent?: string;
        effectiveDispatcherModel?: string | null;
      };
    };
    expect(dispatchBeforeJson.thread.effectiveDispatcherAgent).toBe("antigravity");
    expect(dispatchBeforeJson.thread.effectiveDispatcherModel).toBe("gemini-2.5-flash");

    // Now send a message -> coordinator & worker must BOTH use the newly saved settings live!
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-live";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "实现背包数据接口",
            mandate: "实现后端背包接口与序列化",
            roleLabel: "后端程序",
          },
        ],
      });
    };
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "done",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "实现后端背包数据接口" }),
    });

    await vi.waitFor(() => {
      expect(fakeDriver.coordinatorTurns.length).toBeGreaterThanOrEqual(1);
      expect(fakeDriver.workerSessions.length).toBeGreaterThanOrEqual(1);
    }, { timeout: 5000 });

    expect(fakeDriver.coordinatorTurns[0]).toMatchObject({
      providerId: "antigravity",
      modelId: "gemini-2.5-flash",
    });
    expect(fakeDriver.workerSessions[0]).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/qwen3.8-max",
    });
  });

  it("Feature 2: persists taskRouting rules and dispatches distinct CLI & model per task type without leaking incompatible default workerModel", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "antigravity",
        workerModel: "gemini-2.5-pro",
        tierT1Model: "gemini-2.5-flash-lite",
        tierT2Model: "",
        tierT3Model: "gemini-3-ultra",
        taskRouting: {
          design: {
            enabled: true,
            providerId: "opencode2",
            modelId: "opencode-go/qwen3.8-max",
          },
          frontend_ui: {
            enabled: true,
            providerId: "antigravity",
            modelId: "claude-sonnet-4",
          },
          docs_ops: {
            enabled: true,
            providerId: "opencode2",
            modelId: "",
          },
          qa_verify: {
            enabled: false,
            providerId: "opencode2",
            modelId: "should-not-apply",
          },
        },
      }),
    });
    expect(patchRes.status).toBe(200);

    // Re-read GET /api/studio/settings to prove taskRouting persisted cleanly
    const getRes = await fetch(`${httpBase}/api/studio/settings`, {
      headers: { Cookie: cookie },
    });
    const getJson = (await getRes.json()) as {
      settings: {
        taskRouting?: Record<
          string,
          { enabled: boolean; providerId: string; modelId: string }
        >;
      };
    };
    expect(getJson.settings.taskRouting?.design).toEqual({
      enabled: true,
      providerId: "opencode2",
      modelId: "opencode-go/qwen3.8-max",
    });
    expect(getJson.settings.taskRouting?.frontend_ui).toEqual({
      enabled: true,
      providerId: "antigravity",
      modelId: "claude-sonnet-4",
    });
    expect(getJson.settings.taskRouting?.docs_ops).toEqual({
      enabled: true,
      providerId: "opencode2",
      modelId: "",
    });
    expect(getJson.settings.taskRouting?.qa_verify?.enabled).toBe(false);

    // Dispatch 4 distinct task types in one batch
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-batch";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "战斗数值策划案",
            mandate: "撰写回合制战斗数值与成长曲线策划案",
            roleLabel: "数值策划",
          },
          {
            kind: "accept",
            triggerId,
            title: "优化主界面 HUD 样式",
            mandate: "优化血条与技能栏布局与动效",
            roleLabel: "前端 UI 工程师",
            taskType: "frontend_ui",
          },
          {
            kind: "accept",
            triggerId,
            title: "整理项目 Wiki 文档",
            mandate: "整理 README 与文档说明",
            roleLabel: "文档整理",
          },
          {
            kind: "accept",
            triggerId,
            title: "回归验证核心架构重构",
            mandate: "跨模块全量重构验证与复杂算法排错",
            roleLabel: "QA 测试工程师",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "completed",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "并行推进策划、前端、文档和架构回归测试" }),
    });

    await vi.waitFor(() => {
      expect(fakeDriver.workerSessions.length).toBe(4);
    }, { timeout: 6000 });

    const ticketsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
      { headers: { Cookie: cookie } },
    );
    const ticketsJson = (await ticketsRes.json()) as {
      tickets: Array<{
        id: string;
        title: string;
        taskType?: string;
        providerId: string;
        modelId: string | null;
        modelTier?: string;
        modelSource?: string;
      }>;
    };

    const byTitle = new Map(ticketsJson.tickets.map((t) => [t.title, t]));

    // 1. design -> opencode2 + opencode-go/qwen3.8-max (task_type_rule)
    expect(byTitle.get("战斗数值策划案")).toMatchObject({
      taskType: "design",
      providerId: "opencode2",
      modelId: "opencode-go/qwen3.8-max",
      modelSource: "task_type_rule",
    });

    // 2. frontend_ui -> antigravity + claude-sonnet-4 (task_type_rule)
    expect(byTitle.get("优化主界面 HUD 样式")).toMatchObject({
      taskType: "frontend_ui",
      providerId: "antigravity",
      modelId: "claude-sonnet-4",
      modelSource: "task_type_rule",
    });

    // 3. docs_ops -> opencode2 + null (must NOT leak antigravity's gemini-2.5-pro or tierT1Model!)
    expect(byTitle.get("整理项目 Wiki 文档")).toMatchObject({
      taskType: "docs_ops",
      providerId: "opencode2",
      modelId: null,
      modelSource: "executor_default",
    });

    // 4. qa_verify (rule disabled) -> falls back to workerAgent=antigravity + tierT3Model=gemini-3-ultra (complex arch keywords -> T3!)
    expect(byTitle.get("回归验证核心架构重构")).toMatchObject({
      taskType: "qa_verify",
      providerId: "antigravity",
      modelId: "gemini-3-ultra",
      modelTier: "t3",
      modelSource: "tier_config",
    });

    // Verify FakeAcpDriver actually launched sessions with those exact providerId/modelId pairs
    const sessionByTicketId = new Map(
      fakeDriver.workerSessions.map((s) => [s.ticketId, s]),
    );
    expect(sessionByTicketId.get(byTitle.get("战斗数值策划案")!.id)).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/qwen3.8-max",
    });
    expect(sessionByTicketId.get(byTitle.get("整理项目 Wiki 文档")!.id)).toMatchObject({
      providerId: "opencode2",
      modelId: null,
    });
    expect(sessionByTicketId.get(byTitle.get("回归验证核心架构重构")!.id)).toMatchObject({
      providerId: "antigravity",
      modelId: "gemini-3-ultra",
    });
  });

  it("Feature 3: retrying a failed ticket picks up newly saved taskRouting CLI/model settings", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-retry";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "修复登录界面样式",
            mandate: "修复移动端登录界面布局对齐",
            roleLabel: "前端",
          },
        ],
      });
    };

    let attempt = 0;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      attempt += 1;
      if (attempt === 1) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "failed",
          summary: "first attempt failed",
        });
      } else {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "second attempt succeeded",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "修复移动端登录界面样式" }),
    });

    let failedTicketId = "";
    await vi.waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      const json = (await res.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(json.tickets[0]?.status).toBe("failed");
      failedTicketId = json.tickets[0]!.id;
    }, { timeout: 5000 });

    // Now producer updates frontend_ui rule to opencode2 / opencode-go/glm-5.3-flash and retries
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        taskRouting: {
          frontend_ui: {
            enabled: true,
            providerId: "opencode2",
            modelId: "opencode-go/glm-5.3-flash",
          },
        },
      }),
    });

    const retryRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${failedTicketId}/retry`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(retryRes.status).toBe(200);

    await vi.waitFor(() => {
      expect(fakeDriver.workerSessions.length).toBe(2);
    }, { timeout: 5000 });

    expect(fakeDriver.workerSessions[1]).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/glm-5.3-flash",
    });
  });

  it("Bugfix 4: AcpProviderRegistry discovers models from sess.models.availableModels & grouped configOptions, and AcpRuntimeDriver applies model via session/set_model when configOptions lacks model", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-acp-model-fallback-"));
    const logPath = path.join(tmpRoot, "rpc-log.jsonl");
    const fakeBin = path.join(tmpRoot, "fake-models-acp.cjs");

    fs.writeFileSync(
      fakeBin,
      `
const fs = require("node:fs");
let buf = "";
let activeModel = "legacy-default";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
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
          agentInfo: { name: "ModelsOnlyACP", version: "1.2.3" }
        }
      });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "sess-models-1",
          configOptions: [],
          models: {
            currentModelId: activeModel,
            availableModels: [
              { modelId: "custom/fast-v1", name: "Fast V1" },
              { modelId: "custom/pro-v2", name: "Pro V2" }
            ]
          }
        }
      });
    } else if (msg.method === "session/set_model") {
      activeModel = msg.params.modelId;
      send({ jsonrpc: "2.0", id: msg.id, result: { modelId: activeModel } });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { stopReason: "end_turn" }
      });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`,
      "utf8",
    );

    const db = openDatabase(path.join(tmpRoot, "db"));
    runMigrations(db);
    const queue = new EffectsQueue(db, { sweepIntervalMs: 60_000 });
    const slots = new WorkerSlots(2);
    const engine = new SchedulingEngine(db, queue, slots);
    const worktrees = new WorktreeManager();
    const mergeQueue = new MergeQueueService(db, engine, worktrees);
    const gateway = new SchedulingMcpGateway({ engine, mergeQueue });
    await gateway.start();

    cleanups.push(async () => {
      await gateway.stop();
      await queue.stop();
      if (db.open) db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "models-only-cli",
      displayName: "Models Only CLI",
      command: process.execPath,
      args: [fakeBin],
      preferredMcpTransport: "stdio",
    });

    const discovered = await registry.discoverAll({ forceRefresh: true });
    expect(discovered).toHaveLength(1);
    expect(discovered[0]?.available).toBe(true);
    expect(discovered[0]?.models).toEqual([
      { id: "custom/fast-v1", name: "Fast V1", authStatus: "unknown" },
      { id: "custom/pro-v2", name: "Pro V2", authStatus: "unknown" },
    ]);

    const driver = new AcpRuntimeDriver({
      dataDir: path.join(tmpRoot, "runtime"),
      registry,
      mcpGateway: gateway,
    });
    cleanups.push(async () => {
      await driver.close();
    });

    const handle = await driver.startSession({
      projectId: "proj-1",
      role: "worker",
      providerId: "models-only-cli",
      modelId: "custom/pro-v2",
      cwd: tmpRoot,
      initialPrompt: "hello",
      sandboxPolicy: WORKER_SANDBOX_POLICY,
    });

    expect(handle.modelId).toBe("custom/pro-v2");
    const rpcLines = fs
      .readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { method?: string; params?: Record<string, unknown> });
    expect(
      rpcLines.some(
        (m) =>
          m.method === "session/set_model" &&
          m.params?.modelId === "custom/pro-v2",
      ),
    ).toBe(true);
  });
});
