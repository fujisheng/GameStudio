import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_MAGIC,
  type UnityLiveServerWsEvent,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { ensureUnityLiveBridgeInstalled } from "../src/plugins/unity-preview/bridge-generator.js";
import {
  UnityLiveStreamService,
  buildUnityBridgeJsonPacket,
  buildUnityBridgeVideoPacket,
} from "../src/plugins/unity-preview/live-stream-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Unity C# Live Bridge generator & UnityLiveStreamService (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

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

  it("1. installs isolated C# bridge scripts (ScreenCapture + AsyncGPUReadback + Input injection) and keeps git status 100% clean via .git/info/exclude", () => {
    const repoRoot = makeTmp("gs-unity-bridge-");
    const { unityDir } = createUnityGitRepo(repoRoot);

    const installed = ensureUnityLiveBridgeInstalled(unityDir, repoRoot);
    expect(fs.existsSync(installed.runtimeBridgePath)).toBe(true);
    expect(fs.existsSync(installed.editorBridgePath)).toBe(true);
    expect(fs.existsSync(installed.standaloneBuilderPath)).toBe(true);

    const bridgeCs = fs.readFileSync(installed.runtimeBridgePath, "utf8");
    expect(bridgeCs).toContain("CaptureScreenshotIntoRenderTexture");
    expect(bridgeCs).toContain("AsyncGPUReadback");
    expect(bridgeCs).toContain("InputSystem.QueueStateEvent");
    expect(bridgeCs).toContain("GSUF");

    const editorBridgeCs = fs.readFileSync(installed.editorBridgePath, "utf8");
    expect(editorBridgeCs).toContain("[InitializeOnLoad]");
    expect(editorBridgeCs).toContain("EditorApplication.update");

    const builderCs = fs.readFileSync(installed.standaloneBuilderPath, "utf8");
    expect(builderCs).toContain("BuildStandaloneForPreview");

    // Must NOT pollute git status!
    const gitStatus = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    expect(gitStatus).toBe("");
  });

  it("2. runs full loopback binary frame streaming, token auth, input/control roundtrip, screenshot capture, idle pause, and Worker MCP tools", async () => {
    const tmp = makeTmp("gs-unity-live-");
    const repoRoot = path.join(tmp, "GameRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);
    fs.mkdirSync(path.join(unityDir, "Temp"), { recursive: true });
    fs.writeFileSync(path.join(unityDir, "Temp", "UnityLockfile"), "editor-open", "utf8");

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-live-secret-0123456789abcd",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "LiveUnityDemo",
      slug: "live-unity-demo",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      idleTimeoutMs: 5_000,
    });
    cleanups.push(() => liveService.close());

    // Start in editor_attach mode (since Temp/UnityLockfile exists)
    const started = await liveService.startLiveSession(project.id, {
      carrier: "editor_attach",
      fps: 24,
      quality: 75,
      width: 1280,
      height: 720,
    });
    expect(started.state).toBe("starting");
    expect(started.carrier).toBe("editor_attach");
    expect(started.bridgeInstalled).toBe(true);

    // Verify attach file written for Unity Editor to pick up
    const attachFile = path.join(
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id),
      "live-attach.json",
    );
    expect(fs.existsSync(attachFile)).toBe(true);
    const attachMeta = JSON.parse(fs.readFileSync(attachFile, "utf8")) as {
      host: string;
      port: number;
      token: string;
    };
    expect(attachMeta.host).toBe("127.0.0.1");
    expect(attachMeta.port).toBeGreaterThan(0);

    // Subscribe a frontend listener
    const receivedEvents: UnityLiveServerWsEvent[] = [];
    const unsubscribe = liveService.subscribeClient(project.id, (ev) => {
      receivedEvents.push(ev);
    });
    cleanups.push(() => unsubscribe());

    // Simulate Unity C# Bridge connecting over loopback TCP
    const bridgeCommandsReceived: Array<Record<string, unknown>> = [];
    const fakeUnitySocket = await new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection(
        { host: attachMeta.host, port: attachMeta.port },
        () => resolve(sock),
      );
      sock.once("error", reject);
    });
    cleanups.push(() => fakeUnitySocket.destroy());

    let cmdBuf = Buffer.alloc(0);
    fakeUnitySocket.on("data", (chunk) => {
      cmdBuf = Buffer.concat([cmdBuf, chunk]);
      while (cmdBuf.length >= 5) {
        const len = cmdBuf.readUInt32BE(1);
        if (cmdBuf.length < 5 + len) break;
        const payload = cmdBuf.subarray(5, 5 + len).toString("utf8");
        cmdBuf = cmdBuf.subarray(5 + len);
        bridgeCommandsReceived.push(JSON.parse(payload) as Record<string, unknown>);
      }
    });

    // Send hello handshake + 1 binary JPEG frame + 1 Unity console log
    fakeUnitySocket.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token: attachMeta.token,
        projectId: project.id,
        carrier: "editor_attach",
        sceneName: "Assets/Scenes/Main.unity",
        width: 1280,
        height: 720,
        isPlaying: true,
        isPaused: false,
      }),
    );

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    fakeUnitySocket.write(
      buildUnityBridgeVideoPacket({
        codecId: UNITY_LIVE_CODEC_ID_JPEG,
        width: 1280,
        height: 720,
        keyframe: true,
        payload: fakeJpeg,
      }),
    );

    fakeUnitySocket.write(
      buildUnityBridgeJsonPacket({
        type: "console",
        level: "log",
        message: "[Game] Level 1 started",
      }),
    );

    // Wait for bridge hello + frame to be processed
    await new Promise((r) => setTimeout(r, 120));

    const liveStatus = liveService.getLiveStatus(project.id);
    expect(liveStatus.state).toBe("streaming");
    expect(liveStatus.bridgeConnected).toBe(true);
    expect(liveStatus.sceneName).toBe("Assets/Scenes/Main.unity");
    expect(liveStatus.isPlaying).toBe(true);
    expect(liveStatus.lastFrameAt).toBeGreaterThan(0);

    expect(receivedEvents.some((e) => e.type === "frame" && e.width === 1280)).toBe(true);
    expect(
      receivedEvents.some(
        (e) => e.type === "console" && e.entry.message.includes("Level 1 started"),
      ),
    ).toBe(true);

    // Send control & full drag input sequence -> verify Unity bridge socket receives them in exact order with buttons held
    liveService.sendControl(project.id, { action: "pause" });
    liveService.sendInput(project.id, {
      type: "pointer_down",
      x: 0.4,
      y: 0.6,
      button: 0,
    });
    liveService.sendInput(project.id, {
      type: "pointer_move",
      x: 0.5,
      y: 0.45,
      buttons: 1,
    });
    liveService.sendInput(project.id, {
      type: "pointer_move",
      x: 0.65,
      y: 0.3,
      buttons: 1,
    });
    liveService.sendInput(project.id, {
      type: "pointer_up",
      x: 0.65,
      y: 0.3,
      button: 0,
    });
    await new Promise((r) => setTimeout(r, 80));

    expect(bridgeCommandsReceived.some((c) => c.type === "control" && c.action === "pause")).toBe(
      true,
    );
    const inputSeq = bridgeCommandsReceived.filter((c) => c.type === "input");
    expect(inputSeq.map((c) => c.inputType)).toEqual([
      "pointer_down",
      "pointer_move",
      "pointer_move",
      "pointer_up",
    ]);
    expect(inputSeq[1]?.buttons).toBe(1);
    expect(inputSeq[2]?.buttons).toBe(1);
    expect(inputSeq[2]?.x).toBe(0.65);

    // Capture screenshot via service & MCP
    const shot = await liveService.captureScreenshot(project.id);
    expect(fs.existsSync(shot.filePath)).toBe(true);
    expect(shot.width).toBe(1280);
    expect(shot.height).toBe(720);

    // Verify MCP JSON-RPC tools/list and unity_preview_console
    const listRpc = await liveService.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    const tools = (listRpc?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toContain("unity_preview_screenshot");
    expect(tools.map((t) => t.name)).toContain("unity_preview_interact");

    const consoleRpc = await liveService.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "unity_preview_console", arguments: { projectId: project.id } },
    });
    expect(JSON.stringify(consoleRpc)).toContain("Level 1 started");

    // Unsubscribe last viewer -> must send set_streaming=false to save GPU/CPU!
    unsubscribe();
    await new Promise((r) => setTimeout(r, 80));
    expect(
      bridgeCommandsReceived.some((c) => c.type === "set_streaming" && c.active === false),
    ).toBe(true);

    // Stop cleanly
    await liveService.stopLiveSession(project.id);
    expect(liveService.getLiveStatus(project.id).state).toBe("idle");
    expect(fs.existsSync(attachFile)).toBe(false);
    expect(UNITY_LIVE_FRAME_MAGIC).toBe(0x47535546);
  });

  it("3. launches Unity Editor via launchUnityEditor hook when editor_attach is started with launchEditor=true and rejects with UNITY_EDITOR_NOT_FOUND when missing", async () => {
    const tmp = makeTmp("gs-unity-launch-");
    const repoRoot = path.join(tmp, "GameRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);
    const fakeEditorPath = path.join(tmp, "FakeUnity");
    fs.writeFileSync(fakeEditorPath, "#!/bin/sh\n", { mode: 0o755 });

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-launch-secret-0123456789abc",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "LaunchEditorDemo",
      slug: "launch-editor-demo",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const launched: Array<{ projectId: string; unityProjectPath: string; editorPath: string }> = [];
    let attachExistedDuringLaunch = false;
    const attachFile = path.join(
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id),
      "live-attach.json",
    );

    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        launchUnityEditor: async (params) => {
          attachExistedDuringLaunch = fs.existsSync(attachFile);
          launched.push(params);
        },
      },
    });
    cleanups.push(() => liveService.close());

    const started = await liveService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
      editorPath: fakeEditorPath,
    });
    expect(started.state).toBe("starting");
    expect(attachExistedDuringLaunch).toBe(true);
    expect(launched).toHaveLength(1);
    expect(launched[0]?.unityProjectPath).toBe(fs.realpathSync(unityDir));
    expect(launched[0]?.editorPath).toBe(fs.realpathSync(fakeEditorPath));

    await liveService.stopLiveSession(project.id);

    // When no editor is discovered at all, reject explicitly with UNITY_EDITOR_NOT_FOUND
    const origDiscover = server.ctx.unityPreviewService.discoverUnityEditors.bind(
      server.ctx.unityPreviewService,
    );
    server.ctx.unityPreviewService.discoverUnityEditors = () => [];
    try {
      await expect(
        liveService.startLiveSession(project.id, {
          carrier: "editor_attach",
          launchEditor: true,
        }),
      ).rejects.toMatchObject({
        code: "UNITY_EDITOR_NOT_FOUND",
        statusCode: 400,
      });
    } finally {
      server.ctx.unityPreviewService.discoverUnityEditors = origDiscover;
    }
  });
});
