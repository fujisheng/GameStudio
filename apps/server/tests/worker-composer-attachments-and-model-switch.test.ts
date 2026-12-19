import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { evaluatePermissionRequest } from "../src/scheduling/acp-client.js";
import type {
  PromptImageInput,
  SandboxPolicy,
} from "../src/scheduling/runtime-driver.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("Worker 会话图片附件投递与智能模型/推理档位热切 (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-worker-composer-"));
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
      STUDIO_TOKEN_SECRET: "worker-composer-secret-0123456789abcdef",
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

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Composer Worker Game",
        idea: "Verify worker attachments and hot model switching",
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
      projectId: projJson.project.id,
      repoDir,
    };
  }

  async function uploadPng(httpBase: string, cookie: string, projectId: string, name = "ui-ref.png") {
    const fd = new FormData();
    fd.append("file", new Blob([TINY_PNG], { type: "image/png" }), name);
    const res = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/attachments`,
      {
        method: "POST",
        headers: { Cookie: cookie },
        body: fd,
      },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { attachment: { id: string; url: string; name: string } };
    return json.attachment;
  }

  it("支持 Worker 会话仅附带图片发送、持久化回显、透传 ACP prompt.images 并拦截重复使用", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((res) => {
      releaseWorker = res;
    });
    cleanups.push(async () => releaseWorker());
    let workerStartedResolve!: () => void;
    const workerStarted = new Promise<void>((res) => {
      workerStartedResolve = res;
    });

    let deliveredImages: PromptImageInput[] = [];
    let deliveredPromptText = "";
    let promptReceivedResolve!: () => void;
    const promptReceived = new Promise<void>((res) => {
      promptReceivedResolve = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-att-1";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "调整 Worker 输入框视觉",
            mandate: "等待制作人补充图片参考后继续。",
            roleLabel: "前端",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    fakeDriver.onWorkerSession = async () => {
      workerStartedResolve();
      await workerGate;
    };

    fakeDriver.onWorkerPrompt = async ({ text, images }) => {
      deliveredPromptText = text;
      deliveredImages = images ?? [];
      promptReceivedResolve();
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动一个前端 Worker" }),
    });
    await workerStarted;

    // 1. 上传真实 PNG 图片
    const att = await uploadPng(httpBase, cookie, projectId, "codex-composer.png");

    // 2. 仅附带 attachmentIds（无正文）发送给运行中的 Worker
    const sendRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "   ",
          interrupt: true,
          attachmentIds: [att.id],
        }),
      },
    );
    expect(sendRes.status).toBe(200);
    const sendJson = (await sendRes.json()) as {
      accepted: boolean;
      entry: { id: string; attachments?: Array<{ id: string; name: string }> };
    };
    expect(sendJson.accepted).toBe(true);
    expect(sendJson.entry.attachments).toHaveLength(1);
    expect(sendJson.entry.attachments?.[0]?.id).toBe(att.id);

    await promptReceived;
    expect(deliveredImages).toHaveLength(1);
    expect(deliveredImages[0]?.attachmentId).toBe(att.id);
    expect(deliveredImages[0]?.dataBase64).toBe(TINY_PNG.toString("base64"));
    expect(deliveredPromptText).toContain(deliveredImages[0]!.absPath);

    // 3. logs 接口持久化回显该消息附件
    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as {
      entries: Array<{ id: string; attachments?: Array<{ id: string }> }>;
    };
    const loggedEntry = logsJson.entries.find((e) => e.id === sendJson.entry.id);
    expect(loggedEntry?.attachments).toHaveLength(1);
    expect(loggedEntry?.attachments?.[0]?.id).toBe(att.id);

    // 4. 同一附件二次发送必须返回 400 ATTACHMENT_ALREADY_USED
    const reuseRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "重复使用图片",
          interrupt: false,
          attachmentIds: [att.id],
        }),
      },
    );
    expect(reuseRes.status).toBe(400);
    const reuseJson = (await reuseRes.json()) as { error?: string };
    expect(reuseJson.error).toBe("ATTACHMENT_ALREADY_USED");

    // 5. 沙箱动态追加只读图片路径可放行读操作，且越界非白名单路径仍拦截
    const policy: SandboxPolicy = {
      role: "worker",
      allowedWorkspaceRoot: process.cwd(),
      allowedReadOnlyPaths: [deliveredImages[0]!.absPath],
      allowedMcpPrefixes: ["gs-worker"],
      allowFileReads: true,
      allowFileWrites: true,
      allowShell: true,
      allowWeb: false,
    };
    const allowImg = evaluatePermissionRequest(policy, {
      toolCall: { kind: "read", rawInput: { path: deliveredImages[0]!.absPath } },
      options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
    });
    expect(allowImg.allowed).toBe(true);
    const denyOther = evaluatePermissionRequest(policy, {
      toolCall: { kind: "read", rawInput: { path: "/etc/passwd" } },
      options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
    });
    expect(denyOther.allowed).toBe(false);
  });

  it("同 CLI 活跃 Worker 切换模型与推理档位优先无损热切换，跨 CLI 切换则保留工作区交接", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let workerTicketId = "";
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((res) => {
      releaseFirst = res;
    });
    cleanups.push(async () => releaseFirst());
    let firstStartedResolve!: () => void;
    const firstStarted = new Promise<void>((res) => {
      firstStartedResolve = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-sw-1";
      const routed = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "验证模型与档位切换",
            mandate: "保持会话在线等待模型切换测试。",
            roleLabel: "开发",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      workerTicketId = routed.results[0]?.ticketId ?? "";
    };

    let sessionCount = 0;
    fakeDriver.onWorkerSession = async () => {
      sessionCount += 1;
      if (sessionCount === 1) {
        firstStartedResolve();
        await firstGate;
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动开发 Worker 测试热切换" }),
    });
    await firstStarted;

    // 先读取当前工单真实 providerId（不同默认设置可能是 antigravity 或 opencode2）
    const initLogsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    const initLogsJson = (await initLogsRes.json()) as {
      job: { agentId: string };
    };
    const activeProviderId = initLogsJson.job.agentId;
    const otherProviderId =
      activeProviderId === "antigravity" ? "opencode2" : "antigravity";

    // 场景 A：同 CLI（activeProviderId -> activeProviderId）切换模型与推理档位
    const hotRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${workerTicketId}/handoff`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerId: activeProviderId,
          modelId: "opencode-go/deepseek-r2",
          modelEffort: "high",
        }),
      },
    );
    expect(hotRes.status).toBe(200);
    const hotJson = (await hotRes.json()) as {
      ticket: { providerId: string; modelId: string; modelEffort?: string | null };
      switchMode?: string | null;
      sessionPreserved?: boolean;
    };
    expect(hotJson.switchMode).toBe("same_cli_hot_switch");
    expect(hotJson.sessionPreserved).toBe(true);
    expect(hotJson.ticket.modelId).toBe("opencode-go/deepseek-r2");
    expect(hotJson.ticket.modelEffort).toBe("high");
    expect(fakeDriver.switchedModels.some((m) => m.modelId === "opencode-go/deepseek-r2")).toBe(true);

    // 验证 logs 同步反映新模型与档位，且记录了 handoff 系统事件
    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${workerTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    const logsJson = (await logsRes.json()) as {
      job: { modelId: string | null; modelEffort?: string | null };
      workers: Array<{ modelId: string | null; modelEffort?: string | null }>;
      entries: Array<{ kind: string; subject: string; body: string }>;
    };
    expect(logsJson.job.modelId).toBe("opencode-go/deepseek-r2");
    expect(logsJson.job.modelEffort).toBe("high");
    expect(logsJson.workers[0]?.modelEffort).toBe("high");
    expect(
      logsJson.entries.some((e) => e.kind === "system_event" && e.subject === "handoff"),
    ).toBe(true);

    // 场景 B：跨 CLI（activeProviderId -> otherProviderId）切换，走保留工作区交接
    const crossRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${workerTicketId}/handoff`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerId: otherProviderId,
          modelId: "gemini-4-neon",
          modelEffort: "medium",
        }),
      },
    );
    expect(crossRes.status).toBe(200);
    const crossJson = (await crossRes.json()) as {
      ticket: { providerId: string; modelId: string; modelEffort?: string | null };
      switchMode?: string | null;
      sessionPreserved?: boolean;
    };
    expect(crossJson.switchMode).toBe("cross_cli_handoff");
    expect(crossJson.sessionPreserved).toBe(false);
    expect(crossJson.ticket.providerId).toBe(otherProviderId);
    expect(crossJson.ticket.modelId).toBe("gemini-4-neon");
    expect(crossJson.ticket.modelEffort).toBe("medium");
  });
});
