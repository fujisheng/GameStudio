import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  ServerToRunnerMessageSchema,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "gamestudio-creator-studio-test-"),
  );
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startServerWithAuth() {
  const dataDir = createTempDir();
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "creator-test-hmac-secret-0123456789ab",
    STUDIO_TRANSCRIPT_FLUSH_MS: "200",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${address}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "test-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    server,
    dataDir,
    httpBase: address,
    wsBase: address.replace("http://", "ws://"),
    cookie,
  };
}

async function connectFakeRunner(params: {
  httpBase: string;
  wsBase: string;
  cookie: string;
  name: string;
  installedAgents: string[];
}) {
  const tokRes = await fetch(`${params.httpBase}/api/runner-tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: params.cookie,
    },
    body: JSON.stringify({ name: params.name }),
  });
  const tokJson = (await tokRes.json()) as { plainToken: string };

  const ws = new WebSocket(`${params.wsBase}/ws/runner`, {
    headers: { Authorization: `Bearer ${tokJson.plainToken}` },
  });
  const received: ServerToRunnerMessage[] = [];
  const waiters: Array<{
    pred: (m: ServerToRunnerMessage) => boolean;
    resolve: (m: ServerToRunnerMessage) => void;
  }> = [];

  await new Promise<void>((resolve, reject) => {
    ws.on("error", reject);
    ws.on("open", () => {
      const reg: RunnerToServerMessage = {
        type: "runner.register",
        name: params.name,
        os: "darwin",
        arch: "arm64",
        adapterType: "native-cli",
        installedAgents: params.installedAgents,
        capabilities: [],
        maxConcurrentRuns: 4,
        resourcePools: { "host:unity-slot": 1 },
        bindings: [],
      };
      ws.send(JSON.stringify(reg));
      resolve();
    });
    ws.on("message", (buf) => {
      const parsed = ServerToRunnerMessageSchema.safeParse(
        JSON.parse(buf.toString("utf8")),
      );
      if (!parsed.success) return;
      received.push(parsed.data);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i]!.pred(parsed.data)) {
          const w = waiters.splice(i, 1)[0]!;
          w.resolve(parsed.data);
        }
      }
    });
  });

  const waitForMsg = (
    pred: (m: ServerToRunnerMessage) => boolean,
    timeoutMs = 3000,
  ) => {
    const hit = received.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise<ServerToRunnerMessage>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for runner message")),
        timeoutMs,
      );
      waiters.push({
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  };

  return {
    ws,
    send: (m: RunnerToServerMessage) => ws.send(JSON.stringify(m)),
    waitForMsg,
  };
}

describe("Zero-Config Creator Studio & 5-Stage Blueprint Pipeline", () => {
  it("scaffolds a playable HTML5 game from an idea, enforces strict preview sandbox CSP, and executes 5-stage blueprint -> tasks -> mid-flight revision", async () => {
    const { dataDir, httpBase, wsBase, cookie } = await startServerWithAuth();

    // 1. 零配置一句话开启新游戏
    const createRes = await fetch(`${httpBase}/api/projects/create-from-idea`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        name: "极地冰霜塔防",
        idea: "做一个冰霜塔叠3层冻住怪物的策略塔防游戏，带火焰范围塔和金币升级。",
        genre: "tower_defense",
        artStyle: "明快现代风",
        autoStartResearch: false,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      project: {
        id: string;
        slug: string;
        engineType: string;
        settings: Record<string, unknown>;
      };
      discussion: { id: string };
      blueprint: { projectId: string; stage: string; conceptDocMd: string };
      previewUrl: string;
    };
    expect(created.project.engineType).toBe("web");
    expect(created.blueprint.stage).toBe("concept_review");
    expect(created.blueprint.conceptDocMd).toContain("极地冰霜塔防");

    const gameDir = String(created.project.settings.starterWebDir);
    expect(gameDir.startsWith(path.resolve(dataDir, "games"))).toBe(true);
    expect(fs.existsSync(path.join(gameDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(gameDir, "GAME_DESIGN.md"))).toBe(true);
    expect(fs.existsSync(path.join(gameDir, "AGENTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(gameDir, "docs", "CONCEPT.md"))).toBe(true);

    // 2. 项目产物列表与沙箱实时试玩预览（Cookie 剥离 + 严格 CSP + 越界防穿刺）
    const artRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/artifacts`,
      { headers: { Cookie: cookie } },
    );
    expect(artRes.status).toBe(200);
    const artJson = (await artRes.json()) as {
      hasLiveWebPreview: boolean;
      liveWebPreviewUrl: string;
      artifacts: unknown[];
    };
    expect(artJson.hasLiveWebPreview).toBe(true);
    expect(artJson.liveWebPreviewUrl).toBe(
      `/sandbox/projects/${created.project.id}/preview/`,
    );

    const previewRes = await fetch(`${httpBase}${artJson.liveWebPreviewUrl}`, {
      headers: { Cookie: cookie },
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("set-cookie")).toBeNull();
    expect(previewRes.headers.get("content-security-policy")).toContain(
      "connect-src 'none'",
    );
    const html = await previewRes.text();
    expect(html).toContain("极地冰霜塔防");
    expect(html).toContain("gameCanvas");

    // 路径穿越必须拦截
    const traversalRes = await fetch(
      `${httpBase}/sandbox/projects/${created.project.id}/preview/%2e%2e/gamestudio.db`,
    );
    expect([400, 403, 404]).toContain(traversalRes.status);

    // 普通导入项目没有 starterWebDir 时预览必须返回 404
    const importRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        slug: "imported-unity-only",
        name: "ImportedUnity",
        engineType: "unity",
      }),
    });
    expect(importRes.status).toBe(201);
    const imported = (await importRes.json()) as { project: { id: string } };
    const noPreviewRes = await fetch(
      `${httpBase}/sandbox/projects/${imported.project.id}/preview`,
    );
    expect(noPreviewRes.status).toBe(404);

    // 3. 连接假 Runner，端到端验证 AI 讨论结果结构化回填到蓝图 4 专项文档与任务表
    const runner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Creator-Test-Runner",
      installedAgents: ["claude"],
    });
    cleanups.push(async () => {
      runner.ws.close();
    });
    await new Promise((r) => setTimeout(r, 80));

    const specsRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/blueprint/generate-specs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(specsRes.status).toBe(200);
    const specsReq = await runner.waitForMsg((m) => m.type === "run.start");
    if (specsReq.type !== "run.start") throw new Error("Expected run.start");

    runner.send({
      type: "transcript.delta",
      runId: specsReq.runId,
      seq: 1,
      eventKind: "assistant_delta",
      text: [
        "===DOC:tech===",
        "# 自定义技术方案\n使用 Canvas 双缓冲渲染。",
        "===DOC:art===",
        "# 自定义美术方案\n冷色调冰霜高光。",
        "===DOC:gameplay===",
        "# 自定义玩法数值\n每波金币奖励 +20%。",
        "===DOC:qa===",
        "# 自定义 QA 方案\n覆盖三层冰冻回归。",
      ].join("\n"),
      ts: Date.now(),
    });
    runner.send({
      type: "transcript.delta",
      runId: specsReq.runId,
      seq: 2,
      eventKind: "turn_done",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 120));

    const bpAfterSpecsRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/blueprint`,
      { headers: { Cookie: cookie } },
    );
    const bpAfterSpecs = (await bpAfterSpecsRes.json()) as {
      blueprint: {
        stage: string;
        techDocMd: string;
        artDocMd: string;
        gameplayDocMd: string;
        qaDocMd: string;
      };
    };
    expect(bpAfterSpecs.blueprint.stage).toBe("blueprints");
    expect(bpAfterSpecs.blueprint.techDocMd).toContain("使用 Canvas 双缓冲渲染");
    expect(bpAfterSpecs.blueprint.artDocMd).toContain("冷色调冰霜高光");
    expect(bpAfterSpecs.blueprint.gameplayDocMd).toContain("每波金币奖励 +20%");
    expect(bpAfterSpecs.blueprint.qaDocMd).toContain("覆盖三层冰冻回归");

    const tasksRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/blueprint/generate-tasks`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(tasksRes.status).toBe(200);
    const tasksReq = await runner.waitForMsg(
      (m) => m.type === "run.start" && m.runId !== specsReq.runId,
    );
    if (tasksReq.type !== "run.start") throw new Error("Expected tasks run.start");

    runner.send({
      type: "transcript.delta",
      runId: tasksReq.runId,
      seq: 1,
      eventKind: "assistant_delta",
      text: [
        "拆解任务如下：",
        "===TASKS_JSON===",
        "```json",
        JSON.stringify([
          {
            key: "frost-fx",
            title: "实现冰晶破裂粒子与震屏",
            description: "在 Canvas 渲染层增加粒子数组与轻微震动",
            discipline: "art",
            taskType: "art",
            capabilitySlugs: ["art-ui-review"],
            dependsOnKeys: [],
            acceptanceCriteria: "3 层冰冻可见冰晶破裂",
            requireGate: false,
          },
          {
            key: "qa-frost",
            title: "验证冰霜塔 3 层冻结闭环",
            description: "检查无报错与重开状态清理",
            discipline: "qa",
            taskType: "qa",
            capabilitySlugs: ["qa-smoke-verify"],
            dependsOnKeys: ["frost-fx"],
            acceptanceCriteria: "无红字报错",
            requireGate: true,
          },
        ]),
        "```",
      ].join("\n"),
      ts: Date.now(),
    });
    runner.send({
      type: "transcript.delta",
      runId: tasksReq.runId,
      seq: 2,
      eventKind: "turn_done",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 120));

    // 4. 启动执行 & 验证 Epic + DAG 子任务创建
    const launchRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/blueprint/launch`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(launchRes.status).toBe(201);
    const launchJson = (await launchRes.json()) as {
      blueprint: { stage: string; activeWorkflowRunId: string | null };
      workflowRun: { id: string };
      epicTask: { id: string; status: string };
      stageTasks: Array<{ id: string; title: string }>;
    };
    expect(launchJson.blueprint.stage).toBe("executing");
    expect(launchJson.blueprint.activeWorkflowRunId).toBe(
      launchJson.workflowRun.id,
    );
    expect(launchJson.epicTask.status).toBe("in_progress");
    expect(launchJson.stageTasks).toHaveLength(2);
    expect(launchJson.stageTasks[0]?.title).toContain(
      "实现冰晶破裂粒子与震屏",
    );

    // 5. 中途修改方案并追加优先执行任务
    const reviseRes = await fetch(
      `${httpBase}/api/projects/${created.project.id}/blueprint/revise`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          targetDoc: "gameplay",
          note: "冰霜塔叠加第 3 层时触发全屏轻微震动和冰晶破裂粒子特效",
          createRevisionTask: true,
          notifyActiveRuns: "queue",
        }),
      },
    );
    expect(reviseRes.status).toBe(200);
    const reviseJson = (await reviseRes.json()) as {
      blueprint: {
        gameplayDocMd: string;
        revisionHistory: Array<{ note: string; createdTaskId: string | null }>;
      };
      createdTask: { id: string; title: string; parentTaskId: string } | null;
    };
    expect(reviseJson.blueprint.gameplayDocMd).toContain("冰晶破裂粒子特效");
    expect(reviseJson.createdTask).not.toBeNull();
    expect(reviseJson.createdTask?.parentTaskId).toBe(launchJson.epicTask.id);
    expect(reviseJson.blueprint.revisionHistory[0]?.createdTaskId).toBe(
      reviseJson.createdTask?.id,
    );
  });

  it("supports decoupled blueprint chat CRUD, attachment isolation, message turns, cancel, and keeps blueprints.routes.ts free of raw SQL and discussionService", async () => {
    const routesSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/http/routes/blueprints.routes.ts"),
      "utf8",
    );
    expect(routesSrc).not.toContain("ctx.db.prepare");
    expect(routesSrc).not.toContain("ctx.discussionService");

    const { httpBase, wsBase, cookie } = await startServerWithAuth();
    const createRes = await fetch(`${httpBase}/api/projects/create-from-idea`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "蓝图对话测试",
        idea: "一个带重力反转的平台跳跃游戏。",
        genre: "adventure",
        autoStartResearch: false,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      project: { id: string };
    };
    const projectId = created.project.id;

    // Create a second project for cross-project attachment IDOR verification
    const otherRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "other-blueprint-proj",
        name: "OtherProj",
        engineType: "web",
      }),
    });
    expect(otherRes.status).toBe(201);
    const otherProjectId = ((await otherRes.json()) as { project: { id: string } })
      .project.id;

    // 1. GET /blueprint returns both blueprint and chat
    const bpRes = await fetch(`${httpBase}/api/projects/${projectId}/blueprint`, {
      headers: { Cookie: cookie },
    });
    expect(bpRes.status).toBe(200);
    const bpJson = (await bpRes.json()) as {
      blueprint: { projectId: string; discussionId: string | null };
      chat: {
        sessionId: string;
        mode: string;
        capabilityIds: string[];
        messages: unknown[];
        attachments: unknown[];
      };
    };
    expect(bpJson.blueprint.projectId).toBe(projectId);
    expect(bpJson.chat.sessionId).toBe(bpJson.blueprint.discussionId);
    expect(Array.isArray(bpJson.chat.messages)).toBe(true);
    expect(Array.isArray(bpJson.chat.attachments)).toBe(true);

    // 2. GET /blueprint/chat
    const chatRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat`,
      { headers: { Cookie: cookie } },
    );
    expect(chatRes.status).toBe(200);
    const chatJson = (await chatRes.json()) as {
      blueprint: { projectId: string };
      chat: { sessionId: string; mode: string; capabilityIds: string[] };
    };
    expect(chatJson.chat.sessionId).toBe(bpJson.chat.sessionId);

    // 3. PATCH /blueprint/chat updates mode and capabilityIds
    const patchRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          mode: "editable",
          capabilityIds: ["cap-game-design-spec"],
        }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      chat: { mode: string; capabilityIds: string[] };
    };
    expect(patchJson.chat.mode).toBe("editable");
    expect(patchJson.chat.capabilityIds).toEqual(["cap-game-design-spec"]);

    // 4. Upload and download attachment via blueprint chat routes + cross-project IDOR guard
    const bytes = Buffer.from("blueprint-sketch-content-123");
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "text/plain" }), "sketch.txt");
    const uploadRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat/attachments`,
      {
        method: "POST",
        headers: { Cookie: cookie },
        body: form,
      },
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as {
      attachment: { id: string; name: string };
    };
    expect(uploadJson.attachment.name).toBe("sketch.txt");

    const dlRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat/attachments/${uploadJson.attachment.id}`,
      { headers: { Cookie: cookie } },
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await dlRes.arrayBuffer()).equals(bytes)).toBe(true);

    const idorRes = await fetch(
      `${httpBase}/api/projects/${otherProjectId}/blueprint/chat/attachments/${uploadJson.attachment.id}`,
      { headers: { Cookie: cookie } },
    );
    expect(idorRes.status).toBe(404);
    const idorJson = (await idorRes.json()) as { error: string };
    expect(idorJson.error).toBe("ATTACHMENT_NOT_FOUND");

    // 5. Connect fake runner, send message with attachment, verify reply persists
    const runner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Blueprint-Chat-Runner",
      installedAgents: ["claude"],
    });
    cleanups.push(async () => {
      runner.ws.close();
    });
    await new Promise((r) => setTimeout(r, 80));

    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          bodyMd: "增加双段跳与重力反转音效说明",
          attachmentIds: [uploadJson.attachment.id],
        }),
      },
    );
    expect(sendRes.status).toBe(200);
    const sendJson = (await sendRes.json()) as {
      dispatched: boolean;
      runId: string | null;
      humanMessage: { bodyMd: string };
    };
    expect(sendJson.dispatched).toBe(true);
    expect(sendJson.runId).toBeTruthy();

    const firstRun = await runner.waitForMsg((m) => m.type === "run.start");
    if (firstRun.type !== "run.start") throw new Error("Expected run.start");

    runner.send({
      type: "transcript.delta",
      runId: firstRun.runId,
      seq: 1,
      eventKind: "assistant_delta",
      text: "已补充重力反转与二段跳音效规范。",
      ts: Date.now(),
    });
    runner.send({
      type: "transcript.delta",
      runId: firstRun.runId,
      seq: 2,
      eventKind: "turn_done",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 120));

    const afterMsgRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat`,
      { headers: { Cookie: cookie } },
    );
    const afterMsgJson = (await afterMsgRes.json()) as {
      chat: { messages: Array<{ senderKind: string; bodyMd: string }> };
    };
    expect(
      afterMsgJson.chat.messages.some(
        (m) =>
          m.senderKind === "human" &&
          m.bodyMd.includes("增加双段跳与重力反转音效说明"),
      ),
    ).toBe(true);
    expect(
      afterMsgJson.chat.messages.some(
        (m) =>
          m.senderKind !== "human" &&
          m.bodyMd.includes("已补充重力反转与二段跳音效规范"),
      ),
    ).toBe(true);

    // 6. Start a second turn and cancel via /blueprint/chat/cancel
    const send2Res = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ bodyMd: "继续细化第二关布局" }),
      },
    );
    expect(send2Res.status).toBe(200);
    await runner.waitForMsg(
      (m) => m.type === "run.start" && m.runId !== firstRun.runId,
    );

    const cancelRes = await fetch(
      `${httpBase}/api/projects/${projectId}/blueprint/chat/cancel`,
      {
        method: "POST",
        headers: { Cookie: cookie },
      },
    );
    expect(cancelRes.status).toBe(200);
    const cancelJson = (await cancelRes.json()) as {
      ok: boolean;
      blueprint: { pendingAiAction: string | null };
      chat: { activeRunId: string | null };
    };
    expect(cancelJson.ok).toBe(true);
    expect(cancelJson.chat.activeRunId).toBeNull();
    expect(cancelJson.blueprint.pendingAiAction).toBeNull();
  });
});
