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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-cwd-test-"));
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
    STUDIO_TOKEN_SECRET: "cwd-test-hmac-secret-0123456789abcdef",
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
  projectId?: string;
  localPath?: string;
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
        bindings:
          params.projectId && params.localPath
            ? [
                {
                  projectId: params.projectId,
                  localPath: params.localPath,
                  accessible: true,
                },
              ]
            : [],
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
    received,
    waitForMsg,
    send: (msg: RunnerToServerMessage) => ws.send(JSON.stringify(msg)),
  };
}

describe("Capability packs, Workflow pipelines, and Discussion workspace", () => {
  it("seeds built-in capability packs & workflow templates, merges capability locks, and smart-routes member-auto-worker to installed CLI", async () => {
    const { httpBase, wsBase, cookie } = await startServerWithAuth();

    // 1. 内置 6 个能力包与 4 个工作流模板已就绪
    const skillsRes = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    const skillsJson = (await skillsRes.json()) as {
      skills: Array<{ id: string; slug: string; requiredLocks: string[] }>;
    };
    expect(skillsJson.skills.length).toBeGreaterThanOrEqual(6);
    const verifyCap = skillsJson.skills.find(
      (s) => s.slug === "unity-compile-verify",
    )!;
    const balanceCap = skillsJson.skills.find(
      (s) => s.slug === "game-config-balance",
    )!;
    expect(verifyCap.requiredLocks).toContain("unity-editor");
    expect(balanceCap.requiredLocks).toContain("excel-config");

    const wfRes = await fetch(`${httpBase}/api/workflows/templates`, {
      headers: { Cookie: cookie },
    });
    const wfJson = (await wfRes.json()) as {
      templates: Array<{ id: string; slug: string; isBuiltin: boolean }>;
    };
    expect(wfJson.templates.length).toBeGreaterThanOrEqual(4);

    // 2. 创建项目并连接仅安装 "opencode" 的 Runner（非默认的 opencode2/codex）
    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "frost-td",
        name: "FrostTD",
        engineType: "unity",
      }),
    });
    const proj = ((await projRes.json()) as { project: { id: string } }).project;

    const fakeRunner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Mac-OpenCode-Only",
      installedAgents: ["opencode"],
      projectId: proj.id,
      localPath: "/Volumes/FData/FrostDemo",
    });

    // 等 runner.register 在服务端完成绑定
    await new Promise((r) => setTimeout(r, 120));

    // 3. 按能力包组合创建任务（不手填 assigneeMemberId 与锁）
    const taskRes = await fetch(`${httpBase}/api/projects/${proj.id}/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        title: "修改配表并验证 Unity 编译",
        taskType: "code",
        capabilityIds: [balanceCap.id, verifyCap.id],
      }),
    });
    expect(taskRes.status).toBe(201);
    const createdTask = ((await taskRes.json()) as { task: any }).task;
    expect(createdTask.assigneeMemberId).toBe("member-auto-worker");
    expect(createdTask.requiredLocks).toEqual(
      expect.arrayContaining(["excel-config", "unity-editor"]),
    );

    // 验证调度自动降级选择 Runner 已安装的 "opencode" 派发 run.start
    const runStart = (await fakeRunner.waitForMsg(
      (m) => m.type === "run.start" && m.taskId === createdTask.id,
    )) as Extract<ServerToRunnerMessage, { type: "run.start" }>;
    expect(runStart.agentId).toBe("opencode");
    expect(runStart.skills.map((s) => s.slug)).toEqual(
      expect.arrayContaining(["game-config-balance", "unity-compile-verify"]),
    );
    expect(runStart.briefMd).toContain("Attached Capability Packs");

    fakeRunner.ws.close();
  });

  it("supports workflow CRUD, protects built-in templates, instantiates Epic + DAG subtasks, and executes Discussions with attachments & promotion", async () => {
    const { httpBase, wsBase, cookie } = await startServerWithAuth();

    // 1. 保护内置模板不可删除，允许新建自定义模板
    const delBuiltin = await fetch(
      `${httpBase}/api/workflows/templates/wf-quick-fix-iterate`,
      { method: "DELETE", headers: { Cookie: cookie } },
    );
    expect(delBuiltin.status).toBe(409);

    const createTplRes = await fetch(`${httpBase}/api/workflows/templates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "custom-2step",
        name: "自定义两步流",
        stages: [
          {
            key: "plan",
            name: "步骤一：策划案",
            taskType: "design",
            capabilitySlugs: ["game-design-spec"],
            dependsOn: [],
            requireGate: false,
          },
          {
            key: "impl",
            name: "步骤二：实现与验收",
            taskType: "code",
            capabilitySlugs: ["gameplay-code-impl"],
            dependsOn: ["plan"],
            requireGate: true,
            gateType: "playable_qa_review",
          },
        ],
      }),
    });
    expect(createTplRes.status).toBe(201);
    const customTpl = ((await createTplRes.json()) as { template: { id: string } })
      .template;

    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "disc-proj",
        name: "DiscProject",
        engineType: "unity",
      }),
    });
    const proj = ((await projRes.json()) as { project: { id: string } }).project;

    // 2. 启动自定义工作流，验证生成 in_progress 的 Epic + 1 个 ready + 1 个 backlog 依赖任务
    const runWfRes = await fetch(`${httpBase}/api/workflows/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        templateId: customTpl.id,
        projectId: proj.id,
        title: "新建连击技能系统",
        goalMd: "实现三段轻重击连招与取消后摇机制",
      }),
    });
    expect(runWfRes.status).toBe(201);
    const startedWf = (await runWfRes.json()) as {
      workflowRun: { id: string };
      epicTask: { id: string; status: string };
      stageTasks: Array<{ id: string; status: string; workflowStageKey: string; requireFinalGate: boolean }>;
      dependencies: Array<{ taskId: string; dependsOnTaskId: string }>;
    };
    expect(startedWf.epicTask.status).toBe("in_progress");
    const st1 = startedWf.stageTasks.find((t) => t.workflowStageKey === "plan")!;
    const st2 = startedWf.stageTasks.find((t) => t.workflowStageKey === "impl")!;
    expect(st1.status).toBe("ready");
    expect(st2.status).toBe("backlog");
    expect(st2.requireFinalGate).toBe(true);
    expect(startedWf.dependencies).toHaveLength(1);

    // 3. 方案讨论室全链路：跨项目创建讨论 + 上传附件 + 在线 Runner 流式对话 + 一键转化工作流与能力包
    const fakeRunner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Discussion-Runner",
      installedAgents: ["claude"],
    });
    await new Promise((r) => setTimeout(r, 100));

    const discRes = await fetch(`${httpBase}/api/discussions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        projectId: null,
        title: "跨项目：通用背包 UI 架构讨论",
        mode: "readonly_plan",
      }),
    });
    expect(discRes.status).toBe(201);
    const disc = ((await discRes.json()) as { discussion: { id: string } })
      .discussion;

    // 上传图片附件
    const fd = new FormData();
    fd.append(
      "file",
      new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
        type: "image/png",
      }),
      "wireframe.png",
    );
    const uploadRes = await fetch(
      `${httpBase}/api/discussions/${disc.id}/attachments`,
      {
        method: "POST",
        headers: { Cookie: cookie },
        body: fd,
      },
    );
    expect(uploadRes.status).toBe(201);
    const att = ((await uploadRes.json()) as { attachment: { id: string; isImage: boolean } })
      .attachment;
    expect(att.isImage).toBe(true);

    // 发送人类讨论消息，验证 Runner 收到 __STUDIO_SANDBOX__ 与只读约束及附件引用
    const sendMsgRes = await fetch(
      `${httpBase}/api/discussions/${disc.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          bodyMd: "请根据草图给一个复用背包方案",
          attachmentIds: [att.id],
        }),
      },
    );
    expect(sendMsgRes.status).toBe(200);
    const sendJson = (await sendMsgRes.json()) as {
      dispatched: boolean;
      runId: string;
    };
    expect(sendJson.dispatched).toBe(true);

    const discStart = (await fakeRunner.waitForMsg(
      (m) => m.type === "run.start" && m.runId === sendJson.runId,
    )) as Extract<ServerToRunnerMessage, { type: "run.start" }>;
    expect(discStart.localPath).toBe("__STUDIO_SANDBOX__");
    expect(discStart.systemPrompt).toContain("只读方案讨论模式");
    expect(discStart.attachments?.[0]?.id).toBe(att.id);

    // 模拟 Runner 上报流式增量 + turn_done 落库
    fakeRunner.send({
      type: "run.started",
      runId: discStart.runId,
      externalSessionId: "sess-disc-1",
      ts: Date.now(),
    });
    fakeRunner.send({
      type: "transcript.delta",
      runId: discStart.runId,
      seq: 1,
      eventKind: "tool_use",
      toolName: "read_file",
      text: "InventoryGrid.cs",
      ts: Date.now(),
    });
    fakeRunner.send({
      type: "transcript.delta",
      runId: discStart.runId,
      seq: 2,
      eventKind: "assistant_delta",
      text: "### 方案建议\n采用 **MVVM + 虚拟滚动列表** 实现通用背包。",
      ts: Date.now(),
    });
    fakeRunner.send({
      type: "transcript.delta",
      runId: discStart.runId,
      seq: 3,
      eventKind: "turn_done",
      ts: Date.now(),
    });

    await new Promise((r) => setTimeout(r, 120));

    const detailRes = await fetch(`${httpBase}/api/discussions/${disc.id}`, {
      headers: { Cookie: cookie },
    });
    const detailJson = (await detailRes.json()) as {
      discussion: { activeRunId: string | null; externalSessionId: string | null };
      messages: Array<{ senderKind: string; bodyMd: string; toolEvents: unknown[] }>;
    };
    expect(detailJson.discussion.activeRunId).toBeNull();
    expect(detailJson.discussion.externalSessionId).toBe("sess-disc-1");
    expect(detailJson.messages).toHaveLength(2);
    expect(detailJson.messages[1]!.bodyMd).toContain("MVVM");
    expect(detailJson.messages[1]!.toolEvents).toHaveLength(1);

    // 一键将方案讨论转化为项目工作流与能力包
    const promoteWfRes = await fetch(
      `${httpBase}/api/discussions/${disc.id}/promote-workflow`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          projectId: proj.id,
          templateId: customTpl.id,
          title: "通用背包落地流水线",
        }),
      },
    );
    expect(promoteWfRes.status).toBe(201);
    const promotedWf = (await promoteWfRes.json()) as {
      discussion: { status: string; promotedWorkflowRunId: string };
      epicTask: { description: string };
    };
    expect(promotedWf.discussion.status).toBe("decided");
    expect(promotedWf.epicTask.description).toContain("MVVM");

    const saveCapRes = await fetch(
      `${httpBase}/api/discussions/${disc.id}/save-capability`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          slug: "inventory-mvvm-pattern",
          name: "背包 MVVM 架构规范",
          category: "engineering",
        }),
      },
    );
    expect(saveCapRes.status).toBe(201);

    // Zod validation rejects malformed payloads across catalog, projects, and workflows routes with Format A errors
    const invalidCases: Array<{ method: string; url: string; body: unknown }> = [
      { method: "POST", url: "/api/skills", body: { name: "" } },
      { method: "PATCH", url: "/api/skills/nonexistent", body: { status: "bogus" } },
      { method: "POST", url: "/api/roles", body: { slug: "" } },
      { method: "PATCH", url: "/api/roles/nonexistent", body: { tier: "bogus" } },
      { method: "POST", url: "/api/members", body: { kind: "alien" } },
      { method: "POST", url: "/api/projects", body: { name: "" } },
      { method: "PATCH", url: `/api/projects/${proj.id}`, body: { priority: 999 } },
      { method: "PUT", url: `/api/projects/${proj.id}/bindings`, body: { runnerId: "" } },
      { method: "PUT", url: `/api/projects/${proj.id}/members`, body: { memberId: "" } },
      { method: "POST", url: "/api/workflows/templates", body: { slug: "bad", name: "bad", stages: [] } },
      { method: "PATCH", url: `/api/workflows/templates/${customTpl.id}`, body: { stages: [] } },
    ];
    for (const tc of invalidCases) {
      const res = await fetch(`${httpBase}${tc.url}`, {
        method: tc.method,
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(tc.body),
      });
      if (tc.url.includes("nonexistent")) {
        expect([400, 404]).toContain(res.status);
      } else {
        expect(res.status, `${tc.method} ${tc.url}`).toBe(400);
      }
      const errJson = (await res.json()) as { error?: unknown; message?: unknown };
      expect(typeof errJson.error).toBe("string");
      expect(typeof errJson.message).toBe("string");
    }

    fakeRunner.ws.close();
  });
});
