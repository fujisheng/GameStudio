import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadServerConfig } from "../src/config.js";
import {
  buildUnityBridgeJsonPacket,
  buildUnityBridgeVideoPacket,
  UnityLiveStreamService,
} from "../src/plugins/unity-preview/live-stream-service.js";
import { buildServer } from "../src/app.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function createUnityGitRepo(root: string): { unityDir: string } {
  fs.mkdirSync(root, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  const unityDir = path.join(root, "UnityClient");
  fs.mkdirSync(path.join(unityDir, "ProjectSettings"), { recursive: true });
  fs.mkdirSync(path.join(unityDir, "Assets", "Scenes"), { recursive: true });
  fs.writeFileSync(
    path.join(unityDir, "ProjectSettings", "ProjectVersion.txt"),
    "m_EditorVersion: 6000.3.22f1\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(unityDir, "Assets", "Scenes", "Main.unity"),
    "%YAML 1.1\n",
    "utf8",
  );
  execFileSync("git", ["add", "-A"], { cwd: root, stdio: "ignore" });
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "init"],
    { cwd: root, stdio: "ignore" },
  );
  return { unityDir };
}

function createFakeUnityBridge(port: number, token: string, projectId: string) {
  const socket = net.createConnection({ host: "127.0.0.1", port });
  const received: Array<Record<string, unknown>> = [];
  let buf: Buffer = Buffer.alloc(0);
  let snapshotCounter = 0;

  socket.on("connect", () => {
    socket.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token,
        projectId,
        carrier: "standalone_player",
        sceneName: "Main",
        width: 640,
        height: 360,
        isPlaying: true,
        supportedCodecs: ["jpeg"],
      }),
    );
  });

  socket.on("data", (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const ch = buf.readUInt8(0);
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      const body = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      if (ch === 1) {
        const msg = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
        received.push(msg);
        if (msg.type === "request_snapshot") {
          snapshotCounter += 1;
          socket.write(
            buildUnityBridgeJsonPacket({
              type: "snapshot_result",
              requestId: msg.requestId,
              width: 640,
              height: 360,
              dataBase64: Buffer.from(`FRESH_SNAP_${snapshotCounter}`).toString("base64"),
            }),
          );
        }
      }
    }
  });

  return {
    socket,
    received,
    sendVideoFrame(payload: string) {
      socket.write(
        buildUnityBridgeVideoPacket({
          codecId: 1,
          width: 640,
          height: 360,
          keyframe: true,
          payload: Buffer.from(payload),
        }),
      );
    },
    sendConsole(level: "log" | "warning" | "error", message: string) {
      socket.write(
        buildUnityBridgeJsonPacket({
          type: "console",
          level,
          message,
          ts: Date.now(),
        }),
      );
    },
    close() {
      socket.destroy();
    },
  };
}

describe("Unity Preview CLI RPC Gateway, Role Boundaries & MCP Expansion (TDD)", () => {
  const cleanups: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("writes run/preview-cli.json (0600), enforces token & role auth on /agent/preview/rpc, and injects GS_PREVIEW_* only for worker/integrator", async () => {
    const tmp = makeTmp("gs-preview-gw-");
    const dataDir = path.join(tmp, "data");
    const repoRoot = path.join(tmp, "DemoUnity");
    createUnityGitRepo(repoRoot);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "preview-cli-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    const closed = { done: false };
    cleanups.push(async () => {
      if (!closed.done) {
        closed.done = true;
        await server.close();
      }
    });

    const project = server.ctx.projectService.createProject({
      name: "PreviewCliDemo",
      slug: "preview-cli-demo",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const cfgPath = path.join(dataDir, "run", "preview-cli.json");
    expect(fs.existsSync(cfgPath)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(cfgPath).mode & 0o777).toBe(0o600);
    }
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as {
      endpoint: string;
      socketPath: string | null;
      token: string;
      pid: number;
    };
    expect(cfg.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/agent\/preview\/rpc$/);
    expect(cfg.pid).toBe(process.pid);
    expect(cfg.token.length).toBeGreaterThan(10);

    // 1. Missing/invalid token -> 401
    const unauth = await fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method: "projects" }),
    });
    expect(unauth.status).toBe(401);

    // 2. Valid local token via x-gs-preview-token -> 200 lists Unity project
    const okRes = await fetch(cfg.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gs-preview-token": cfg.token,
      },
      body: JSON.stringify({ method: "projects" }),
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      data: { projects: Array<{ id: string; slug: string }> };
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.data.projects.some((p) => p.id === project.id)).toBe(true);

    // 3. Forbidden roles (coordinator / global_coordinator / explorer) -> 403
    const gw = server.ctx.schedulingOrchestrator.mcpGateway;
    for (const role of ["coordinator", "global_coordinator", "explorer"] as const) {
      const tok = gw.issueToken({ role, projectId: project.id });
      const res = await fetch(cfg.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ method: "projects" }),
      });
      expect(res.status, `role ${role} should be forbidden`).toBe(403);
      const inj = gw.buildAgentCliSessionInjection(role, tok, { projectId: project.id });
      expect(inj.extraEnv.GS_PREVIEW_ENDPOINT).toBeUndefined();
      expect(inj.extraEnv.GS_PREVIEW_TOKEN).toBeUndefined();
    }

    // 4. Allowed roles (worker / integrator) -> receive GS_PREVIEW_* env & 200
    for (const role of ["worker", "integrator"] as const) {
      const tok = gw.issueToken({ role, projectId: project.id });
      const inj = gw.buildAgentCliSessionInjection(role, tok, { projectId: project.id });
      expect(inj.extraEnv.GS_PREVIEW_ENDPOINT).toBe(cfg.endpoint);
      expect(inj.extraEnv.GS_PREVIEW_TOKEN).toBe(tok);
      expect(inj.extraEnv.GS_PREVIEW_PROJECT_ID).toBe(project.id);
      const res = await fetch(cfg.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ method: "status", project: "preview-cli-demo" }),
      });
      expect(res.status).toBe(200);
    }

    // 5. Server shutdown cleans up preview-cli.json
    closed.done = true;
    await server.close();
    expect(fs.existsSync(cfgPath)).toBe(false);
  });

  it("supports handleAgentRpc wait/interact batch/control/fresh screenshot/console, project refs, and expanded MCP tools", async () => {
    const tmp = makeTmp("gs-preview-rpc-ops-");
    const repoRoot = path.join(tmp, "RpcUnity");
    const { unityDir } = createUnityGitRepo(repoRoot);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "preview-rpc-ops-secret-0123456789abcd",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "RpcUnityGame",
      slug: "rpc-unity-game",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const storageRoot =
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id);
    const fakePlayer =
      process.platform === "darwin"
        ? path.join(
            storageRoot,
            "standalone-player",
            "GameStudioPreviewPlayer.app",
            "Contents",
            "MacOS",
            "GameStudioPreviewPlayer",
          )
        : process.platform === "win32"
          ? path.join(storageRoot, "standalone-player", "GameStudioPreviewPlayer.exe")
          : path.join(storageRoot, "standalone-player", "GameStudioPreviewPlayer.x86_64");
    fs.mkdirSync(path.dirname(fakePlayer), { recursive: true });
    fs.writeFileSync(fakePlayer, "#!/bin/sh\n", { mode: 0o755 });

    let bridge: ReturnType<typeof createFakeUnityBridge> | null = null;
    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        buildStandalonePlayer: async () => {},
        spawnStandalonePlayer: async (params) => {
          const port = Number(params.args[params.args.indexOf("-gsBridgePort") + 1]);
          const token = params.args[params.args.indexOf("-gsBridgeToken") + 1]!;
          bridge = createFakeUnityBridge(port, token, project.id);
          cleanups.push(() => bridge?.close());
          setTimeout(() => {
            bridge?.sendVideoFrame("CACHED_JPEG_FRAME");
            bridge?.sendConsole("log", "hello log");
            bridge?.sendConsole("error", "boom error");
          }, 40);
          return { stop: async () => bridge?.close() };
        },
      },
    });
    cleanups.push(() => liveService.close());

    const caller = {
      role: "worker" as const,
      projectId: project.id,
      tokenKey: "testtok",
      isLocalCli: true,
    };

    // Resolve by slug, name, and workspace path
    expect(liveService.resolveProjectId(project.id)).toBe(project.id);
    expect(liveService.resolveProjectId("rpc-unity-game")).toBe(project.id);
    expect(liveService.resolveProjectId("RpcUnityGame")).toBe(project.id);
    expect(liveService.resolveProjectId(unityDir)).toBe(project.id);

    // Start + wait
    const startRpc = await liveService.handleAgentRpc(
      {
        method: "start",
        project: "rpc-unity-game",
        carrier: "standalone_player",
        width: 800,
        height: 600,
        wait: true,
        timeoutMs: 4000,
      },
      caller,
    );
    expect(startRpc.ok).toBe(true);
    const waitRpc = await liveService.handleAgentRpc(
      { method: "wait", project: project.id, timeoutMs: 3000, requireFrame: true },
      caller,
    );
    expect(waitRpc.ok).toBe(true);

    // Interact batch with sequential events
    const interactRpc = await liveService.handleAgentRpc(
      {
        method: "interact",
        project: "rpc-unity-game",
        events: [
          { type: "pointer_down", x: 0.5, y: 0.8, button: 0, buttons: 1 },
          { type: "pointer_move", x: 0.3, y: 0.4, buttons: 1, delayMs: 10 },
          { type: "pointer_up", x: 0.3, y: 0.4, button: 0, buttons: 0, delayMs: 10 },
        ],
      },
      caller,
    );
    expect(interactRpc.ok).toBe(true);
    expect((interactRpc.data as { dispatched: number }).dispatched).toBe(3);
    const inputDeadline = Date.now() + 1000;
    while (
      Date.now() < inputDeadline &&
      bridge!.received.filter((m) => m.type === "input").length < 3
    ) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(bridge!.received.filter((m) => m.type === "input")).toHaveLength(3);

    // Control set_resolution + resume
    const ctrlRpc = await liveService.handleAgentRpc(
      {
        method: "control",
        project: project.id,
        action: "set_resolution",
        width: 1080,
        height: 1920,
      },
      caller,
    );
    expect(ctrlRpc.ok).toBe(true);
    expect(liveService.getLiveStatus(project.id).width).toBe(1080);

    // Screenshot fresh: true bypasses cached lastJpegFrame and always requests a new snapshot
    const shotCached = await liveService.handleAgentRpc(
      { method: "screenshot", project: project.id, fresh: false, includeBase64: true },
      caller,
    );
    expect(shotCached.ok).toBe(true);
    const cachedText = Buffer.from(
      (shotCached.data as { dataBase64: string }).dataBase64,
      "base64",
    ).toString("utf8");
    const shotFresh = await liveService.handleAgentRpc(
      { method: "screenshot", project: project.id, fresh: true, includeBase64: true },
      caller,
    );
    expect(shotFresh.ok).toBe(true);
    const freshText = Buffer.from(
      (shotFresh.data as { dataBase64: string }).dataBase64,
      "base64",
    ).toString("utf8");
    expect(freshText).toMatch(/^FRESH_SNAP_\d+$/);
    expect(freshText).not.toBe(cachedText);

    // Even with an active WS subscriber (captureMode !== "off") & cached lastJpegFrame, fresh: true bypasses cache
    const unsub = liveService.subscribeClient(project.id, () => {}, {
      preferredTransport: "mjpeg_binary",
      binaryFrames: true,
    });
    cleanups.push(() => unsub());
    bridge!.sendVideoFrame("STALE_CACHED_JPEG");
    await new Promise((r) => setTimeout(r, 40));
    const shotAfterSubCached = await liveService.handleAgentRpc(
      { method: "screenshot", project: project.id, fresh: false, includeBase64: true },
      caller,
    );
    expect(
      Buffer.from((shotAfterSubCached.data as { dataBase64: string }).dataBase64, "base64").toString("utf8"),
    ).toBe("STALE_CACHED_JPEG");
    const shotAfterSubFresh = await liveService.handleAgentRpc(
      { method: "screenshot", project: project.id, fresh: true, includeBase64: true },
      caller,
    );
    expect(
      Buffer.from((shotAfterSubFresh.data as { dataBase64: string }).dataBase64, "base64").toString("utf8"),
    ).toMatch(/^FRESH_SNAP_\d+$/);

    // Console level filter
    const consoleErr = await liveService.handleAgentRpc(
      { method: "console", project: project.id, level: "error", limit: 10 },
      caller,
    );
    expect(consoleErr.ok).toBe(true);
    const entries = (consoleErr.data as { entries: Array<{ level: string; message: string }> }).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.message).toBe("boom error");

    // Expanded MCP tool schemas
    const toolsList = (await liveService.handleMcpRpcRequest({
      id: 1,
      method: "tools/list",
    })) as { result: { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> } };
    const startTool = toolsList.result.tools.find((t) => t.name === "unity_preview_start_live")!;
    expect(startTool.inputSchema.properties).toHaveProperty("launchEditor");
    expect(startTool.inputSchema.properties).toHaveProperty("autoEnterPlay");
    expect(startTool.inputSchema.properties).toHaveProperty("backgroundEditor");
    expect(startTool.inputSchema.properties).toHaveProperty("width");
    expect(startTool.inputSchema.properties).toHaveProperty("height");
    expect(startTool.inputSchema.properties).toHaveProperty("sceneName");
    const ctrlTool = toolsList.result.tools.find((t) => t.name === "unity_preview_control")!;
    const ctrlAction = ctrlTool.inputSchema.properties.action as { enum: string[] };
    expect(ctrlAction.enum).toContain("set_resolution");
    expect(ctrlAction.enum).toContain("exit_play");
    expect(ctrlAction.enum).toContain("refresh_assets");
    expect(ctrlAction.enum).toContain("open_visible_editor");
    const shotTool = toolsList.result.tools.find((t) => t.name === "unity_preview_screenshot")!;
    expect(shotTool.inputSchema.properties).toHaveProperty("fresh");

    // Stop
    const stopRpc = await liveService.handleAgentRpc({ method: "stop", project: project.id }, caller);
    expect(stopRpc.ok).toBe(true);
  });
});
