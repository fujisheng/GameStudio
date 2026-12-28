import { execFileSync, spawn } from "node:child_process";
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
import {
  UNITY_UPM_PACKAGE_NAME,
  ensureUnityLiveBridgeInstalled,
  rollbackUnityLivePreviewUpmPackage,
} from "../src/plugins/unity-preview/bridge-generator.js";
import {
  UnityLiveStreamService,
  buildUnityBridgeJsonPacket,
  buildUnityBridgeVideoPacket,
  fitWithinBoxPreservingAspect,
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

  it("1. mounts standalone UPM package via Packages/manifest.json without polluting Assets/ and rolls back to clean git status", () => {
    const repoRoot = makeTmp("gs-unity-bridge-");
    const { unityDir } = createUnityGitRepo(repoRoot);

    const installed = ensureUnityLiveBridgeInstalled(unityDir, repoRoot);
    expect(installed.packageName).toBe(UNITY_UPM_PACKAGE_NAME);
    expect(fs.existsSync(installed.manifestPath)).toBe(true);
    expect(fs.existsSync(path.join(unityDir, "Assets", "GameStudioPreviewBridge"))).toBe(false);

    const bridgeCs = fs.readFileSync(path.join(installed.packageDir, "Runtime", "GameStudioLiveBridge.cs"), "utf8");
    expect(bridgeCs).toContain("CaptureScreenshotIntoRenderTexture");
    expect(bridgeCs).toContain("AsyncGPUReadback");
    expect(bridgeCs).toContain("GSUF");

    const inputSysCs = fs.readFileSync(
      path.join(installed.packageDir, "Runtime", "Adapters", "InputSystem", "InputSystemInputAdapter.cs"),
      "utf8",
    );
    expect(inputSysCs).toContain("InputSystem.QueueStateEvent");

    const editorBridgeCs = fs.readFileSync(
      path.join(installed.packageDir, "Editor", "GameStudioEditorLiveBridge.cs"),
      "utf8",
    );
    expect(editorBridgeCs).toContain("[InitializeOnLoad]");
    expect(editorBridgeCs).toContain("EditorApplication.update");

    const builderCs = fs.readFileSync(
      path.join(installed.packageDir, "Editor", "GameStudioStandaloneBuilder.cs"),
      "utf8",
    );
    expect(builderCs).toContain("BuildStandaloneForPreview");

    rollbackUnityLivePreviewUpmPackage(unityDir);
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
    expect(inputSeq[0]?.x).toBe(0.4);
    expect(inputSeq[0]?.y).toBe(0.6);
    expect(inputSeq[0]?.button).toBe(0);
    expect(inputSeq[1]?.buttons).toBe(1);
    expect(inputSeq[2]?.buttons).toBe(1);
    expect(inputSeq[2]?.x).toBe(0.65);
    expect(inputSeq[3]?.x).toBe(0.65);
    expect(inputSeq[3]?.y).toBe(0.3);
    expect(inputSeq[3]?.button).toBe(0);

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

  it("4. defaults to editor_attach with autoEnterPlay (ignoring stale lockfile), persists set_resolution/safeArea across domain reload, sends exit_play on stop, and preserves packaged standalone_player instant cached launch + stale rebuild + set_resolution sync", async () => {
    const tmp = makeTmp("gs-unity-opt1-");
    const repoRoot = path.join(tmp, "BubbleRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);
    fs.writeFileSync(
      path.join(unityDir, "ProjectSettings", "ProjectSettings.asset"),
      "PlayerSettings:\n  defaultScreenWidth: 1080\n  defaultScreenHeight: 1920\n  defaultScreenOrientation: 0\n",
      "utf8",
    );
    // Orphaned lockfile with no real Unity Editor holding it
    fs.mkdirSync(path.join(unityDir, "Temp"), { recursive: true });
    fs.writeFileSync(path.join(unityDir, "Temp", "UnityLockfile"), "stale", "utf8");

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
        STUDIO_TOKEN_SECRET: "unity-opt1-secret-0123456789abcd",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "Opt1Bubble",
      slug: "opt1-bubble",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const storageRoot =
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id);
    const playerDir = path.join(storageRoot, "standalone-player");
    const playerExec =
      process.platform === "darwin"
        ? path.join(
            playerDir,
            "GameStudioPreviewPlayer.app",
            "Contents",
            "MacOS",
            "GameStudioPreviewPlayer",
          )
        : process.platform === "win32"
          ? path.join(playerDir, "GameStudioPreviewPlayer.exe")
          : path.join(playerDir, "GameStudioPreviewPlayer.x86_64");
    fs.mkdirSync(path.dirname(playerExec), { recursive: true });
    fs.writeFileSync(playerExec, "#!/bin/sh\n", { mode: 0o755 });

    const spawnedArgs: string[][] = [];
    let buildCount = 0;
    let editorLaunchCount = 0;

    const origDiscover = server.ctx.unityPreviewService.discoverUnityEditors.bind(
      server.ctx.unityPreviewService,
    );
    server.ctx.unityPreviewService.discoverUnityEditors = () => [
      { version: "6000.3.22f1", editorPath: fakeEditorPath, hasWebGLSupport: false },
    ];
    cleanups.push(() => {
      server.ctx.unityPreviewService.discoverUnityEditors = origDiscover;
    });

    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        launchUnityEditor: async () => {
          editorLaunchCount += 1;
        },
        buildStandalonePlayer: async () => {
          buildCount += 1;
        },
        spawnStandalonePlayer: async (params) => {
          spawnedArgs.push(params.args);
          return { stop: async () => {} };
        },
      },
    });
    cleanups.push(() => liveService.close());

    const waitFor = async (cond: () => boolean, label: string, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (cond()) return;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Timed out waiting for: ${label}`);
    };

    const connectMockBridge = async (port: number) => {
      const received: Array<Record<string, unknown>> = [];
      const sock = await new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: "127.0.0.1", port }, () => resolve(s));
        s.once("error", reject);
      });
      cleanups.push(() => sock.destroy());
      let buf = Buffer.alloc(0);
      sock.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 5) {
          const len = buf.readUInt32BE(1);
          if (buf.length < 5 + len) break;
          received.push(JSON.parse(buf.subarray(5, 5 + len).toString("utf8")) as Record<string, unknown>);
          buf = buf.subarray(5 + len);
        }
      });
      return { sock, received };
    };

    // --- PART A: Default mode = Unity Play 模式 (editor_attach + autoEnterPlay) ---
    const editorStart = await liveService.startLiveSession(project.id, {
      launchEditor: true,
      safeArea: {
        top: 0.0709,
        bottom: 0.0389,
        left: 0,
        right: 0,
        cutoutType: "dynamic_island",
        profileId: "phone-iphone-16-pro",
      },
    });
    expect(editorStart.carrier).toBe("editor_attach");
    expect(editorStart.autoEnterPlay).toBe(true);
    expect(editorStart.state).toBe("starting");
    // Stale lockfile did NOT prevent Editor auto-launch!
    expect(editorLaunchCount).toBe(1);

    // UPM Editor bridge includes direct attach discovery, App Nap disable (mode 2), and non-destructive InputSystem modal suppression
    const editorBridgeCs = fs.readFileSync(
      path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME, "Editor", "GameStudioEditorLiveBridge.cs"),
      "utf8",
    );
    expect(fs.existsSync(path.join(unityDir, "Assets", "GameStudioPreviewBridge"))).toBe(false);
    expect(editorBridgeCs).toContain("GAMESTUDIO_LIVE_ATTACH_FILE");
    expect(editorBridgeCs).toContain("gs_bridge_configure_background_window(2)");
    expect(editorBridgeCs).toContain("gs_bridge_configure_background_window(3)");
    expect(editorBridgeCs).toContain("SuppressInputSystemRestartModalIfAutoPlay");

    const attachPath = path.join(storageRoot, "live-attach.json");
    const attachData = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(attachData.autoEnterPlay).toBe(true);
    expect(attachData.backgroundEditor).toBe(true);
    expect(attachData.bridgeVersion).toBe(5);
    expect(attachData.hasSafeArea).toBe(true);
    expect(attachData.cutoutType).toBe("dynamic_island");
    expect(attachData.profileId).toBe("phone-iphone-16-pro");

    // Connect mock Editor Play bridge and verify set_resolution persists to live-attach.json
    const edBridge = await connectMockBridge(Number(attachData.port));
    edBridge.sock.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token: attachData.token,
        projectId: project.id,
        carrier: "editor_attach",
        width: 540,
        height: 960,
        isPlaying: true,
        isPaused: false,
      }),
    );
    await waitFor(() => liveService.getLiveStatus(project.id).state === "streaming", "editor streaming");

    liveService.sendControl(project.id, {
      action: "set_resolution",
      width: 1600,
      height: 670,
      safeArea: {
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        cutoutType: "none",
        profileId: "desktop-21-9-uwqhd",
      },
    });
    const updatedAttach = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(updatedAttach.width).toBe(1600);
    expect(updatedAttach.height).toBe(670);
    expect(updatedAttach.profileId).toBe("desktop-21-9-uwqhd");
    await waitFor(
      () =>
        edBridge.received.some(
          (m) => m.type === "control" && m.action === "set_resolution" && m.hasSafeArea === true && m.profileId === "desktop-21-9-uwqhd",
        ),
      "flattened safeArea sent to editor bridge",
    );

    // Unexpected disconnect (domain reload) -> state starting + reconnecting=true, live-attach.json preserved
    edBridge.sock.destroy();
    await waitFor(() => liveService.getLiveStatus(project.id).reconnecting === true, "domain reload reconnecting");
    expect(liveService.getLiveStatus(project.id).state).toBe("starting");
    expect(fs.existsSync(attachPath)).toBe(true);

    // Reconnect and verify bridge_error surfaces compile error cleanly
    const edBridge2 = await connectMockBridge(Number(attachData.port));
    edBridge2.sock.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token: attachData.token,
        projectId: project.id,
        carrier: "editor_attach",
        width: 1600,
        height: 670,
        isPlaying: true,
        isPaused: false,
      }),
    );
    await waitFor(() => liveService.getLiveStatus(project.id).reconnecting === false, "reconnected");
    edBridge2.sock.write(
      buildUnityBridgeJsonPacket({
        type: "bridge_error",
        message: "脚本编译错误",
      }),
    );
    await waitFor(() => liveService.getLiveStatus(project.id).state === "error", "compile bridge_error");
    expect(liveService.getLiveStatus(project.id).error).toContain("脚本编译错误");

    // Stopping sends exit_play to Editor bridge before socket teardown
    await liveService.stopLiveSession(project.id);
    expect(
      edBridge2.received.some((m) => m.type === "control" && m.action === "exit_play"),
    ).toBe(true);

    // --- PART B: Packaged mode (standalone_player) preserved completely ---
    const built = await liveService.startLiveSession(project.id, {
      carrier: "standalone_player",
      rebuildPlayer: true,
    });
    expect(built.carrier).toBe("standalone_player");
    expect(built.width).toBe(540);
    expect(built.height).toBe(960);
    await waitFor(() => buildCount === 1 && spawnedArgs.length === 1, "initial build and spawn");
    expect(buildCount).toBe(1);
    expect(spawnedArgs).toHaveLength(1);
    expect(spawnedArgs[0]).toContain("-gsWidth");
    expect(spawnedArgs[0]).toContain("540");
    expect(spawnedArgs[0]).toContain("-gsHeight");
    expect(spawnedArgs[0]).toContain("960");
    expect(liveService.getLiveStatus(project.id).standaloneBuildStale).toBe(false);
    expect(liveService.getLiveStatus(project.id).editorLockActive).toBe(false);

    // Modify Assets/ file -> live status reports stale, yet cached player launches IMMEDIATELY without rebuilding!
    fs.writeFileSync(
      path.join(unityDir, "Assets", "Scenes", "Main.unity"),
      "%YAML 1.1\n# changed\n",
      "utf8",
    );
    const staleStatus = liveService.getLiveStatus(project.id);
    expect(staleStatus.standaloneBuildStale).toBe(true);
    expect(staleStatus.standaloneBuildStaleReason).toContain("工程");

    const instant = await liveService.startLiveSession(project.id, {
      carrier: "standalone_player",
    });
    expect(instant.carrier).toBe("standalone_player");
    expect(instant.state).toBe("starting");
    expect(buildCount).toBe(1);
    expect(spawnedArgs).toHaveLength(2);

    // Connect mock standalone bridge & test set_resolution + proportional MJPEG clamp
    const portIdx = spawnedArgs[1]!.indexOf("-gsBridgePort");
    const tokenIdx = spawnedArgs[1]!.indexOf("-gsBridgeToken");
    const port = Number(spawnedArgs[1]![portIdx + 1]);
    const token = spawnedArgs[1]![tokenIdx + 1]!;
    const pkgBridge = await connectMockBridge(port);

    const unsub = liveService.subscribeClient(project.id, () => {}, {
      clientKind: "remote_web",
      preferredTransport: "mjpeg_binary",
      binaryFrames: true,
    });
    cleanups.push(() => unsub());

    pkgBridge.sock.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token,
        projectId: project.id,
        carrier: "standalone_player",
        width: 540,
        height: 960,
        isPlaying: true,
        isPaused: false,
      }),
    );
    await waitFor(
      () => pkgBridge.received.some((c) => c.type === "set_stream_mode" && c.surfaceWidth === 540),
      "initial set_stream_mode 540x960",
    );

    expect(fitWithinBoxPreservingAspect(540, 960, 1280, 720)).toEqual({
      width: 406,
      height: 720,
    });
    const initialMode = [...pkgBridge.received].reverse().find((c) => c.type === "set_stream_mode");
    expect(initialMode?.surfaceWidth).toBe(540);
    expect(initialMode?.surfaceHeight).toBe(960);
    expect(initialMode?.streamWidth).toBe(406);
    expect(initialMode?.streamHeight).toBe(720);

    liveService.sendControl(project.id, { action: "set_resolution", width: 960, height: 720 });
    await waitFor(
      () => pkgBridge.received.some((c) => c.type === "set_stream_mode" && c.surfaceWidth === 960),
      "resized set_stream_mode 960x720",
    );
    const resizedMode = [...pkgBridge.received].reverse().find((c) => c.type === "set_stream_mode");
    expect(resizedMode?.surfaceWidth).toBe(960);
    expect(resizedMode?.surfaceHeight).toBe(720);
    expect(resizedMode?.streamWidth).toBe(960);
    expect(resizedMode?.streamHeight).toBe(720);

    pkgBridge.sock.write(
      buildUnityBridgeJsonPacket({
        type: "state",
        width: 438,
        height: 780,
        syncStreamSize: true,
        isPlaying: true,
        isPaused: false,
      }),
    );
    await waitFor(
      () => pkgBridge.received.some((c) => c.type === "set_stream_mode" && c.surfaceWidth === 438),
      "synced set_stream_mode 438x780",
    );
    const syncedStatus = liveService.getLiveStatus(project.id);
    expect(syncedStatus.width).toBe(438);
    expect(syncedStatus.height).toBe(780);
    const syncedMode = [...pkgBridge.received].reverse().find((c) => c.type === "set_stream_mode");
    expect(syncedMode?.surfaceWidth).toBe(438);
    expect(syncedMode?.surfaceHeight).toBe(780);
    expect(syncedMode?.streamWidth).toBe(404);
    expect(syncedMode?.streamHeight).toBe(720);
  }, 15_000);

  it("5. launches managed background Editor with -batchmode (no -nographics/-quit), tracks lifecycle, surfaces non-zero exit log tail, protects user-opened Editors, releases lock on standalone rebuild, and supports openVisibleEditor", async () => {
    const tmp = makeTmp("gs-unity-bg-lifecycle-");
    const repoRoot = path.join(tmp, "BgRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-bg-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "BgUnityDemo",
      slug: "bg-unity-demo",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });
    const storageRoot =
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id);
    const attachPath = path.join(storageRoot, "live-attach.json");

    // 5a. Launch hook receives exact -batchmode args/env (never -nographics or -quit) and cleans up on stop & idle
    const launchCalls: Array<{
      args: string[];
      env: Record<string, string>;
      backgroundEditor: boolean;
      logPath: string | null;
    }> = [];
    let managedStopCount = 0;
    const fakeEditor = path.join(tmp, "FakeEditor.sh");
    fs.writeFileSync(fakeEditor, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });

    const origDiscover = server.ctx.unityPreviewService.discoverUnityEditors.bind(
      server.ctx.unityPreviewService,
    );
    server.ctx.unityPreviewService.discoverUnityEditors = () => [
      { version: "6000.3.22f1", editorPath: fakeEditor, hasWebGLSupport: false },
    ];
    cleanups.push(() => {
      server.ctx.unityPreviewService.discoverUnityEditors = origDiscover;
    });

    const hookService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      idleTimeoutMs: 120,
      hooks: {
        launchUnityEditor: async (params) => {
          launchCalls.push({
            args: params.args,
            env: params.env,
            backgroundEditor: params.backgroundEditor,
            logPath: params.logPath,
          });
          if (params.backgroundEditor) {
            return {
              pid: 424242,
              stop: async () => {
                managedStopCount += 1;
              },
            };
          }
        },
        buildStandalonePlayer: async () => {},
        spawnStandalonePlayer: async () => ({ stop: async () => {} }),
      },
    });
    cleanups.push(() => hookService.close());

    const bgStatus = await hookService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
      autoEnterPlay: true,
    });
    expect(bgStatus.backgroundEditor).toBe(true);
    expect(bgStatus.managedEditorRunning).toBe(true);
    expect(launchCalls).toHaveLength(1);
    expect(launchCalls[0]?.backgroundEditor).toBe(true);
    expect(launchCalls[0]?.args).toContain("-batchmode");
    expect(launchCalls[0]?.args).toContain("-silent-crashes");
    expect(launchCalls[0]?.args).toContain("-projectPath");
    expect(launchCalls[0]?.args).toContain("-logFile");
    expect(launchCalls[0]?.args).not.toContain("-nographics");
    expect(launchCalls[0]?.args).not.toContain("-quit");
    expect(launchCalls[0]?.env.GAMESTUDIO_BACKGROUND_EDITOR).toBe("1");
    expect(launchCalls[0]?.env.GAMESTUDIO_LIVE_ATTACH_FILE).toBe(attachPath);

    const attachJson = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(attachJson.backgroundEditor).toBe(true);

    // Wait for idle timeout to automatically stop our managed background Editor
    await new Promise((r) => setTimeout(r, 280));
    expect(managedStopCount).toBe(1);
    expect(hookService.getLiveStatus(project.id).managedEditorRunning).toBe(false);
    expect(hookService.getLiveStatus(project.id).backgroundEditor).toBe(false);

    // 5b. Restart background Editor -> openVisibleEditor stops managed Editor and relaunches visible GUI
    await hookService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
    });
    const visibleStatus = await hookService.openVisibleEditor(project.id);
    expect(managedStopCount).toBe(2);
    expect(visibleStatus.backgroundEditor).toBe(false);
    expect(visibleStatus.managedEditorRunning).toBe(false);
    expect(launchCalls).toHaveLength(3);
    expect(launchCalls[2]?.backgroundEditor).toBe(false);
    expect(launchCalls[2]?.args).toEqual(["-projectPath", fs.realpathSync(unityDir)]);
    expect(launchCalls[2]?.env.GAMESTUDIO_BACKGROUND_EDITOR).toBeUndefined();
    const visibleAttach = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(visibleAttach.backgroundEditor).toBe(false);
    await hookService.stopLiveSession(project.id);

    // 5c. Switching to standalone_player rebuildPlayer terminates managed Editor to release lockfile
    const lockDir = path.join(unityDir, "Temp");
    fs.mkdirSync(lockDir, { recursive: true });
    const lockFile = path.join(lockDir, "UnityLockfile");
    const lockHolder = spawn(
      process.execPath,
      [
        "-e",
        `const fs=require('fs'); const fd=fs.openSync(${JSON.stringify(lockFile)},'w'); setInterval(()=>{}, 10000);`,
      ],
      { stdio: "ignore" },
    );
    cleanups.push(() => {
      try {
        lockHolder.kill("SIGKILL");
      } catch {}
    });
    // Wait until lsof sees the lock holder (macOS/Linux)
    const lockWaitDeadline = Date.now() + 2000;
    while (Date.now() < lockWaitDeadline && !hookService.getLiveStatus(project.id).editorLockActive) {
      await new Promise((r) => setTimeout(r, 30));
    }

    // Attaching while a user-visible Editor holds the lock sets backgroundEditor=false, skips spawn, and never kills lock holder
    const attachCallsBefore = launchCalls.length;
    const attachedUser = await hookService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
    });
    expect(attachedUser.backgroundEditor).toBe(false);
    expect(attachedUser.managedEditorRunning).toBe(false);
    expect(launchCalls).toHaveLength(attachCallsBefore);
    await hookService.stopLiveSession(project.id);
    expect(lockHolder.exitCode).toBeNull();

    // Standalone rebuild while user-visible Editor holds lock still rejects 409
    await expect(
      hookService.startLiveSession(project.id, {
        carrier: "standalone_player",
        rebuildPlayer: true,
      }),
    ).rejects.toMatchObject({ code: "UNITY_EDITOR_LOCKED", statusCode: 409 });

    // Kill user lock holder, restore discoverUnityEditors so explicit editorPath resolves cleanly,
    // then test real spawnManagedUnityEditor non-zero exit surfaces log tail
    lockHolder.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(lockFile, { force: true });
    server.ctx.unityPreviewService.discoverUnityEditors = origDiscover;

    const failingEditor = path.join(tmp, "FailUnity.sh");
    fs.writeFileSync(
      failingEditor,
      `#!/bin/sh
LOG=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-logFile" ]; then LOG="$2"; shift 2; continue; fi
  shift
done
echo "Normal startup line" > "$LOG"
echo "An error occurred while resolving packages: invalid dependencies" >> "$LOG"
exit 1
`,
      { mode: 0o755 },
    );
    const realSpawnService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        buildStandalonePlayer: async () => {},
        spawnStandalonePlayer: async () => ({ stop: async () => {} }),
      },
    });
    cleanups.push(() => realSpawnService.close());
    await realSpawnService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
      editorPath: failingEditor,
    });
    const errDeadline = Date.now() + 3000;
    while (Date.now() < errDeadline && realSpawnService.getLiveStatus(project.id).state !== "error") {
      await new Promise((r) => setTimeout(r, 30));
    }
    const failStatus = realSpawnService.getLiveStatus(project.id);
    expect(failStatus.state).toBe("error");
    expect(failStatus.error).toContain("code=1");
    expect(failStatus.error).toContain("invalid dependencies");
    expect(failStatus.buildLogTail?.some((l) => l.includes("invalid dependencies"))).toBe(true);
    expect(failStatus.managedEditorRunning).toBe(false);

    // Real managed background Editor holding lockfile gets terminated cleanly when switching to standalone rebuild
    const realBgEditor = path.join(tmp, "RealBgUnity.sh");
    fs.writeFileSync(
      realBgEditor,
      `#!/bin/sh
exec "${process.execPath}" -e 'const fs=require("fs"),p=require("path");const args=process.argv;const idx=args.indexOf("-projectPath");const dir=args[idx+1];fs.mkdirSync(p.join(dir,"Temp"),{recursive:true});const fd=fs.openSync(p.join(dir,"Temp","UnityLockfile"),"w");setInterval(()=>{},10000);' -- "$@"
`,
      { mode: 0o755 },
    );
    await realSpawnService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
      editorPath: realBgEditor,
    });
    const bgLockDeadline = Date.now() + 3000;
    while (
      Date.now() < bgLockDeadline &&
      !realSpawnService.getLiveStatus(project.id).editorLockActive
    ) {
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(realSpawnService.getLiveStatus(project.id).managedEditorRunning).toBe(true);
    const rebuilt = await realSpawnService.startLiveSession(project.id, {
      carrier: "standalone_player",
      rebuildPlayer: true,
      editorPath: realBgEditor,
    });
    expect(rebuilt.carrier).toBe("standalone_player");
    expect(rebuilt.managedEditorRunning).toBe(false);
    await realSpawnService.stopLiveSession(project.id);
  }, 15_000);

  it("6. preserves exact aspect ratio for high-res portrait (1206x2622, 1644x3840) and super-ultrawide (5120x1440) across start, set_resolution, mjpeg_binary, and hw_h264", async () => {
    const tmp = makeTmp("gs-unity-hires-aspect-");
    const repoRoot = path.join(tmp, "HiResRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-hires-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "HiResUnityDemo",
      slug: "hires-unity-demo",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });
    const storageRoot =
      server.ctx.unityPreviewService.resolvePreviewStorageRootForProject(project.id);
    const attachPath = path.join(storageRoot, "live-attach.json");

    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        launchUnityEditor: async () => ({ stop: async () => {} }),
        buildStandalonePlayer: async () => {},
        spawnStandalonePlayer: async () => ({ stop: async () => {} }),
      },
    });
    cleanups.push(() => liveService.close());

    const waitFor = async (predicate: () => boolean, label: string, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for: ${label}`);
    };

    const connectMockBridge = async (port: number) => {
      const received: Array<Record<string, unknown>> = [];
      const sock = await new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: "127.0.0.1", port }, () => resolve(s));
        s.once("error", reject);
      });
      cleanups.push(() => sock.destroy());
      let buf = Buffer.alloc(0);
      sock.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 5) {
          const len = buf.readUInt32BE(1);
          if (buf.length < 5 + len) break;
          received.push(JSON.parse(buf.subarray(5, 5 + len).toString("utf8")) as Record<string, unknown>);
          buf = buf.subarray(5 + len);
        }
      });
      return { sock, received };
    };

    // Start directly with iPhone 16 Pro physical resolution (1206x2622)
    const started = await liveService.startLiveSession(project.id, {
      carrier: "editor_attach",
      width: 1206,
      height: 2622,
      streamWidth: 1206,
      streamHeight: 2622,
    });
    expect(started.width).toBe(1206);
    expect(started.height).toBe(2622);

    const attachData = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(attachData.width).toBe(1206);
    expect(attachData.height).toBe(2622);
    expect(attachData.bridgeVersion).toBe(5);

    // Ensure mounted UPM C# bridges use MAX_CAPTURE_DIM=5120 and FitStreamResolution (no landscape min-clamp)
    const runtimeCs = fs.readFileSync(
      path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME, "Runtime", "GameStudioLiveBridge.cs"),
      "utf8",
    );
    const editorCs = fs.readFileSync(
      path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME, "Editor", "GameStudioEditorLiveBridge.cs"),
      "utf8",
    );
    expect(runtimeCs).toContain("MAX_CAPTURE_DIM = 5120");
    expect(runtimeCs).toContain("FitStreamResolution");
    expect(editorCs).toContain("COMPILED_BRIDGE_VERSION = 5");
    expect(editorCs).toContain("MAX_CAPTURE_DIM = 5120");
    expect(editorCs).not.toContain("_streamWidth = Mathf.Min(_captureWidth, MJPEG_MAX_WIDTH)");

    const bridge = await connectMockBridge(Number(attachData.port));
    const unsubMjpeg = liveService.subscribeClient(project.id, () => {}, {
      clientKind: "remote_web",
      preferredTransport: "mjpeg_binary",
      binaryFrames: true,
    });
    bridge.sock.write(
      buildUnityBridgeJsonPacket({
        type: "hello",
        token: attachData.token,
        projectId: project.id,
        carrier: "editor_attach",
        width: 1206,
        height: 2622,
        isPlaying: true,
        isPaused: false,
        hwEncoderAvailable: true,
      }),
    );

    // Verify mjpeg_binary fits 1206x2622 -> 332x720
    await waitFor(
      () =>
        bridge.received.some(
          (m) =>
            m.type === "set_stream_mode" &&
            m.mode === "mjpeg_binary" &&
            m.surfaceWidth === 1206 &&
            m.surfaceHeight === 2622 &&
            m.streamWidth === 332 &&
            m.streamHeight === 720,
        ),
      "mjpeg_binary 1206x2622 -> 332x720",
    );

    // Switch subscriber to hw_h264 and verify 1206x2622 -> 994x2160
    unsubMjpeg();
    const unsubH264 = liveService.subscribeClient(project.id, () => {}, {
      clientKind: "remote_web",
      preferredTransport: "hw_h264",
      supportsWebCodecs: true,
      binaryFrames: true,
    });
    cleanups.push(() => unsubH264());

    await waitFor(
      () =>
        bridge.received.some(
          (m) =>
            m.type === "set_stream_mode" &&
            m.mode === "hw_h264" &&
            m.surfaceWidth === 1206 &&
            m.surfaceHeight === 2622 &&
            m.streamWidth === 994 &&
            m.streamHeight === 2160,
        ),
      "hw_h264 1206x2622 -> 994x2160",
    );

    // set_resolution to Xperia 21:9 (1644x3840) preserves exact portrait dimensions & persists attach file
    liveService.sendControl(project.id, { action: "set_resolution", width: 1644, height: 3840 });
    expect(liveService.getLiveStatus(project.id)).toMatchObject({ width: 1644, height: 3840 });
    const xperiaAttach = JSON.parse(fs.readFileSync(attachPath, "utf8")) as Record<string, unknown>;
    expect(xperiaAttach.width).toBe(1644);
    expect(xperiaAttach.height).toBe(3840);
    await waitFor(
      () =>
        bridge.received.some(
          (m) =>
            m.type === "set_stream_mode" &&
            m.mode === "hw_h264" &&
            m.surfaceWidth === 1644 &&
            m.surfaceHeight === 3840 &&
            m.streamWidth === 924 &&
            m.streamHeight === 2160,
        ),
      "hw_h264 1644x3840 -> 924x2160",
    );

    // set_resolution to 32:9 DQHD (5120x1440) fits hw_h264 to 3840x1080 and mjpeg_binary to 1280x360
    liveService.sendControl(project.id, { action: "set_resolution", width: 5120, height: 1440 });
    expect(liveService.getLiveStatus(project.id)).toMatchObject({ width: 5120, height: 1440 });
    await waitFor(
      () =>
        bridge.received.some(
          (m) =>
            m.type === "set_stream_mode" &&
            m.mode === "hw_h264" &&
            m.surfaceWidth === 5120 &&
            m.surfaceHeight === 1440 &&
            m.streamWidth === 3840 &&
            m.streamHeight === 1080,
        ),
      "hw_h264 5120x1440 -> 3840x1080",
    );

    unsubH264();
    const unsubMjpeg2 = liveService.subscribeClient(project.id, () => {}, {
      clientKind: "remote_web",
      preferredTransport: "mjpeg_binary",
      binaryFrames: true,
    });
    cleanups.push(() => unsubMjpeg2());
    await waitFor(
      () =>
        bridge.received.some(
          (m) =>
            m.type === "set_stream_mode" &&
            m.mode === "mjpeg_binary" &&
            m.surfaceWidth === 5120 &&
            m.surfaceHeight === 1440 &&
            m.streamWidth === 1280 &&
            m.streamHeight === 360,
        ),
      "mjpeg_binary 5120x1440 -> 1280x360",
    );
  });

  it("7. prioritizes concrete C# compiler error lines (e.g. error CS0176) over generic tail line on managed editor exit", async () => {
    const tmp = makeTmp("gs-unity-cs-err-");
    const repoRoot = path.join(tmp, "CsErrRepo");
    createUnityGitRepo(repoRoot);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-cs-err-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const project = server.ctx.projectService.createProject({
      name: "CsErrUnity",
      slug: "cs-err-unity",
      engineType: "unity",
      settings: { unityProjectPath: repoRoot },
    });

    const failingEditor = path.join(tmp, "FailingCsEditor.sh");
    fs.writeFileSync(
      failingEditor,
      `#!/bin/sh
LOG=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-logFile" ]; then LOG="$2"; shift 2; continue; fi
  shift
done
cat > "$LOG" <<'EOF'
Refresh completed in 0.123 seconds.
Assets/GameStudioPreviewBridge/GameStudioLiveBridge.cs(1828,141): error CS0176: Member 'GameStudioLiveBridge.TryGetEditorGameViewScreenRect(out Rect)' cannot be accessed with an instance reference; qualify it with a type name instead
*** Tundra build failed (0.45 seconds)
Scripts have compiler errors.
EOF
exit 1
`,
      { mode: 0o755 },
    );

    const liveService = new UnityLiveStreamService({
      config: server.ctx.config,
      projectService: server.ctx.projectService,
      pluginService: server.ctx.studioPluginService,
      unityPreviewService: server.ctx.unityPreviewService,
      hooks: {
        buildStandalonePlayer: async () => {},
        spawnStandalonePlayer: async () => ({ stop: async () => {} }),
      },
    });
    cleanups.push(() => liveService.close());

    await liveService.startLiveSession(project.id, {
      carrier: "editor_attach",
      launchEditor: true,
      editorPath: failingEditor,
    });
    const errDeadline = Date.now() + 3000;
    while (Date.now() < errDeadline && liveService.getLiveStatus(project.id).state !== "error") {
      await new Promise((r) => setTimeout(r, 30));
    }
    const status = liveService.getLiveStatus(project.id);
    expect(status.state).toBe("error");
    expect(status.error).toContain("error CS0176");
    expect(status.error).not.toMatch(/：Scripts have compiler errors\.$/);
  });
});
