import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { AcpClient, evaluatePermissionRequest } from "../src/scheduling/acp-client.js";
import { COORDINATOR_SANDBOX_POLICY, WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

// Valid 1x1 PNG binary
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

function createTempDir(prefix = "gamestudio-dispatch-img-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

async function setupTestServer(driver = new FakeAcpDriver()) {
  const dataDir = createTempDir("gs-dispatch-img-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "dispatch-img-secret-0123456789abcdef",
  });
  const server = await buildServer(config, { runtimeDriver: driver });
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "test-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  const loginBody = (await loginRes.json()) as { sessionToken?: string };
  const sessionToken = loginBody.sessionToken ?? cookie.split("=")[1] ?? "";

  const createProject = async (slug: string, name: string) => {
    const repoDir = createTempDir(`gs-proj-${slug}-`);
    const projectRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug,
        name,
        description: "图片发送测试项目",
        engineType: "web",
        settings: { localPath: repoDir },
      }),
    });
    expect(projectRes.status).toBe(201);
    const { project } = (await projectRes.json()) as {
      project: { id: string; slug: string; name: string };
    };
    return project;
  };

  return { server, httpBase, cookie, sessionToken, driver, createProject };
}

async function uploadImage(
  httpBase: string,
  cookie: string,
  projectId: string,
  bytes: Buffer,
  fileName: string,
  mimeType: string,
) {
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type: mimeType }), fileName);
  return fetch(`${httpBase}/api/projects/${projectId}/dispatch/attachments`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: fd,
  });
}

describe("Dispatch session image attachments end-to-end", () => {
  it("uploads, validates security headers & ?sessionToken auth, sends image-only message, and persists in dispatch state + outline", async () => {
    const { httpBase, cookie, sessionToken, createProject } =
      await setupTestServer();
    const project = await createProject("img-chat-1", "ImageChatOne");

    // 1. Upload valid PNG
    const uploadRes = await uploadImage(
      httpBase,
      cookie,
      project.id,
      TINY_PNG,
      "ui-bug.png",
      "image/png",
    );
    expect(uploadRes.status).toBe(201);
    const { attachment } = (await uploadRes.json()) as {
      attachment: {
        id: string;
        projectId: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
        isImage: boolean;
        url: string;
      };
    };
    expect(attachment.projectId).toBe(project.id);
    expect(attachment.mimeType).toBe("image/png");
    expect(attachment.sizeBytes).toBe(TINY_PNG.length);
    expect(attachment.isImage).toBe(true);
    expect(attachment.url).toBe(
      `/api/projects/${encodeURIComponent(project.id)}/dispatch/attachments/${encodeURIComponent(attachment.id)}`,
    );

    // 2. Fetch raw image using ?sessionToken= (simulating Tauri/Capacitor <img> without Cookie)
    const rawRes = await fetch(
      `${httpBase}${attachment.url}?sessionToken=${encodeURIComponent(sessionToken)}`,
    );
    expect(rawRes.status).toBe(200);
    expect(rawRes.headers.get("content-type")).toBe("image/png");
    expect(rawRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rawRes.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'",
    );
    const downloaded = Buffer.from(await rawRes.arrayBuffer());
    expect(downloaded.equals(TINY_PNG)).toBe(true);

    // 3. Send image-only message (empty text + attachmentIds)
    const sendRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "", attachmentIds: [attachment.id] }),
      },
    );
    expect(sendRes.status).toBe(202);
    const sent = (await sendRes.json()) as {
      userMessage: {
        id: string;
        contentMd: string;
        payload: { attachments?: Array<{ id: string; name: string }> };
      };
    };
    expect(sent.userMessage.contentMd).toBe("");
    expect(sent.userMessage.payload.attachments).toHaveLength(1);
    expect(sent.userMessage.payload.attachments![0]!.id).toBe(attachment.id);

    // 4. Reload GET /dispatch and verify message attachments & non-empty outline preview
    const stateRes = await fetch(`${httpBase}/api/projects/${project.id}/dispatch`, {
      headers: { Cookie: cookie },
    });
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as {
      messages: Array<{
        id: string;
        payload: { attachments?: Array<{ id: string; name: string }> };
      }>;
      userMessageOutline: Array<{ id: string; preview: string }>;
    };
    const foundMsg = state.messages.find((m) => m.id === sent.userMessage.id);
    expect(foundMsg?.payload.attachments?.[0]?.id).toBe(attachment.id);
    const outlineEntry = state.userMessageOutline.find(
      (o) => o.id === sent.userMessage.id,
    );
    expect(outlineEntry?.preview).toContain("图片");
  });

  it("rejects non-image, spoofed magic bytes, empty files, oversized files, and cross-project attachment reuse", async () => {
    const { httpBase, cookie, createProject } = await setupTestServer();
    const projectA = await createProject("img-sec-a", "ImageSecA");
    const projectB = await createProject("img-sec-b", "ImageSecB");

    // Disguised .png with plain text bytes -> 400 UNSUPPORTED_IMAGE_TYPE
    const spoofRes = await uploadImage(
      httpBase,
      cookie,
      projectA.id,
      Buffer.from("<html><script>alert(1)</script></html>"),
      "fake.png",
      "image/png",
    );
    expect(spoofRes.status).toBe(400);

    // Empty file -> 400 EMPTY_FILE
    const emptyRes = await uploadImage(
      httpBase,
      cookie,
      projectA.id,
      Buffer.alloc(0),
      "empty.png",
      "image/png",
    );
    expect(emptyRes.status).toBe(400);

    // Oversized >10MB file -> 413 IMAGE_TOO_LARGE
    const hugeBuf = Buffer.concat([TINY_PNG, Buffer.alloc(10 * 1024 * 1024 + 64)]);
    const hugeRes = await uploadImage(
      httpBase,
      cookie,
      projectA.id,
      hugeBuf,
      "huge.png",
      "image/png",
    );
    expect(hugeRes.status).toBe(413);

    // Upload valid image on projectA, attempt to send in projectB -> rejected
    const okRes = await uploadImage(
      httpBase,
      cookie,
      projectA.id,
      TINY_PNG,
      "secret.png",
      "image/png",
    );
    expect(okRes.status).toBe(201);
    const { attachment } = (await okRes.json()) as { attachment: { id: string } };

    const crossSend = await fetch(
      `${httpBase}/api/projects/${projectB.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "偷用别的项目图片",
          attachmentIds: [attachment.id],
        }),
      },
    );
    expect(crossSend.status).toBeGreaterThanOrEqual(400);
    expect(crossSend.status).toBeLessThan(500);
  });

  it("forwards attached images to Coordinator and downstream Worker with read-only sandbox allowlist", async () => {
    const driver = new FakeAcpDriver();
    let capturedCoordImages: unknown[] | undefined;
    let capturedWorkerImages: unknown[] | undefined;
    let capturedWorkerReadOnlyPaths: string[] | undefined;

    driver.onCoordinatorTurn = async (ctx) => {
      capturedCoordImages = (ctx as { images?: unknown[] }).images;
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(ctx.prompt);
      const triggerId = triggerMatch?.[1] ?? "msg-1";
      await callMcpTool(ctx.mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "按截图调整 HUD 按钮",
            roleLabel: "前端研发",
            mandate: "根据制作人附带截图调整 HUD 按钮样式，具体实现由 Worker 自主设计。",
          },
        ],
        replyText: "已收到截图并派单处理。",
      });
    };

    driver.onWorkerSession = async (ctx) => {
      capturedWorkerImages = (ctx as { images?: unknown[] }).images;
      capturedWorkerReadOnlyPaths = (
        ctx as { sandboxPolicy?: { allowedReadOnlyPaths?: string[] } }
      ).sandboxPolicy?.allowedReadOnlyPaths;
      await callMcpTool(ctx.mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已查看截图并完成调整",
      });
    };

    const { httpBase, cookie, createProject } = await setupTestServer(driver);
    const project = await createProject("img-forward", "ImageForward");

    const uploadRes = await uploadImage(
      httpBase,
      cookie,
      project.id,
      TINY_PNG,
      "hud-mockup.png",
      "image/png",
    );
    expect(uploadRes.status).toBe(201);
    const { attachment } = (await uploadRes.json()) as { attachment: { id: string } };

    const sendRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "把主界面按钮按这张参考图改一下",
          attachmentIds: [attachment.id],
        }),
      },
    );
    expect(sendRes.status).toBe(202);

    // Wait for coordinator + worker effects to run
    const deadline = Date.now() + 8000;
    while (
      (!capturedCoordImages || !capturedWorkerImages) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 40));
    }

    expect(capturedCoordImages).toBeDefined();
    expect(capturedCoordImages!.length).toBe(1);
    expect(capturedWorkerImages).toBeDefined();
    expect(capturedWorkerImages!.length).toBe(1);
    expect(capturedWorkerReadOnlyPaths).toBeDefined();
    expect(capturedWorkerReadOnlyPaths!.length).toBe(1);

    // Verify sandbox policy allows READ on the attached image path, denies WRITE
    const imagePath = capturedWorkerReadOnlyPaths![0]!;
    const workspaceRoot = createTempDir("gs-wt-sandbox-");
    const policy = {
      ...WORKER_SANDBOX_POLICY,
      allowedWorkspaceRoot: workspaceRoot,
      allowedReadOnlyPaths: [imagePath],
    };
    const readDecision = evaluatePermissionRequest(policy, {
      toolCall: { kind: "read", name: "read", rawInput: { path: imagePath } },
      options: [{ optionId: "allow", kind: "allow_once" }],
    });
    expect(readDecision.allowed).toBe(true);

    const writeDecision = evaluatePermissionRequest(policy, {
      toolCall: { kind: "write", name: "write", rawInput: { path: imagePath } },
      options: [{ optionId: "deny", kind: "reject_once" }],
    });
    expect(writeDecision.allowed).toBe(false);
  });

  it("allows pure-image messages in Discussions when attachmentIds is non-empty", async () => {
    const { httpBase, cookie, createProject } = await setupTestServer();
    const project = await createProject("disc-img", "DiscussionImage");

    const createDiscRes = await fetch(`${httpBase}/api/discussions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        projectId: project.id,
        title: "美术参考图讨论",
      }),
    });
    expect(createDiscRes.status).toBe(201);
    const { discussion } = (await createDiscRes.json()) as {
      discussion: { id: string };
    };

    const fd = new FormData();
    fd.append("file", new Blob([TINY_PNG], { type: "image/png" }), "ref.png");
    const attRes = await fetch(
      `${httpBase}/api/discussions/${discussion.id}/attachments`,
      {
        method: "POST",
        headers: { Cookie: cookie },
        body: fd,
      },
    );
    expect(attRes.status).toBe(201);
    const { attachment } = (await attRes.json()) as { attachment: { id: string } };

    const msgRes = await fetch(
      `${httpBase}/api/discussions/${discussion.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          bodyMd: "",
          attachmentIds: [attachment.id],
        }),
      },
    );
    expect(msgRes.status).toBe(200);
    const msgJson = (await msgRes.json()) as {
      humanMessage: { attachmentIds: string[] };
    };
    expect(msgJson.humanMessage.attachmentIds).toEqual([attachment.id]);
  });

  it("sends ACP image content blocks only when agent declares promptCapabilities.image=true", async () => {
    const tmpDir = createTempDir("gs-acp-img-");
    const mockScriptPath = path.join(tmpDir, "mock-acp-agent.mjs");
    fs.writeFileSync(
      mockScriptPath,
      `
import readline from "node:readline";
const supportsImage = process.env.MOCK_SUPPORT_IMAGE === "1";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          promptCapabilities: { image: supportsImage },
        },
      },
    }) + "\\n");
  } else if (req.method === "session/new") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { sessionId: "sess-mock-1", configOptions: [] },
    }) + "\\n");
  } else if (req.method === "session/prompt") {
    const blocks = req.params?.prompt ?? [];
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: req.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: JSON.stringify(blocks.map((b) => b.type)) },
        },
      },
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { stopReason: "end_turn" },
    }) + "\\n");
  }
});
`,
      "utf8",
    );

    const sampleImg = {
      attachmentId: "datt-test",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: TINY_PNG.length,
      absPath: path.join(tmpDir, "shot.png"),
      dataBase64: TINY_PNG.toString("base64"),
    };

    // Case 1: Agent declares promptCapabilities.image = true
    const clientWithImg = new AcpClient({
      command: process.execPath,
      args: [mockScriptPath],
      cwd: tmpDir,
      sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
      extraEnv: { MOCK_SUPPORT_IMAGE: "1" },
    });
    cleanups.push(() => clientWithImg.close());
    const initWith = await clientWithImg.initialize();
    expect(initWith.supportsImagePrompt).toBe(true);
    const sessWith = await clientWithImg.newSession({ cwd: tmpDir, mcpServers: [] });
    const resWith = await clientWithImg.prompt(sessWith.sessionId, "看图", 5000, [
      sampleImg,
    ]);
    expect(JSON.parse(resWith.text)).toEqual(["text", "image"]);

    // Case 2: Agent does NOT support image prompts -> falls back to text-only safely
    const clientTextOnly = new AcpClient({
      command: process.execPath,
      args: [mockScriptPath],
      cwd: tmpDir,
      sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
      extraEnv: { MOCK_SUPPORT_IMAGE: "0" },
    });
    cleanups.push(() => clientTextOnly.close());
    const initWithout = await clientTextOnly.initialize();
    expect(initWithout.supportsImagePrompt).toBe(false);
    const sessWithout = await clientTextOnly.newSession({ cwd: tmpDir, mcpServers: [] });
    const resWithout = await clientTextOnly.prompt(sessWithout.sessionId, "看图", 5000, [
      sampleImg,
    ]);
    expect(JSON.parse(resWithout.text)).toEqual(["text"]);
  });
});
