import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  UNITY_LIVE_MCP_SERVER_NAME,
  UNITY_LIVE_WS_PATH,
  UnityLiveControlBodySchema,
  UnityLiveInputEventSchema,
  UnityLiveStartBodySchema,
  UnityLiveStatusSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Unity Preview P0: nested UnityClient discovery, build subdirs, UnityLockfile, and Live protocol (TDD)", () => {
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

  it("1. validates Unity Live Preview protocol constants and schemas", () => {
    expect(UNITY_LIVE_WS_PATH).toBe("/ws/plugins/gs.unity-game-preview/live");
    expect(UNITY_LIVE_MCP_SERVER_NAME).toBe("gs-unity-preview");

    const start = UnityLiveStartBodySchema.parse({
      carrier: "standalone_player",
      fps: 25,
      quality: 75,
      width: 1280,
      height: 720,
    });
    expect(start.carrier).toBe("standalone_player");
    expect(start.codec).toBe("jpeg");

    const ctrl = UnityLiveControlBodySchema.parse({
      action: "load_scene",
      sceneName: "Assets/Scenes/Main.unity",
    });
    expect(ctrl.action).toBe("load_scene");

    const input = UnityLiveInputEventSchema.parse({
      type: "pointer_down",
      x: 0.5,
      y: 0.25,
      button: 0,
    });
    expect(input.type).toBe("pointer_down");

    const status = UnityLiveStatusSchema.parse({
      projectId: "p1",
      state: "idle",
      carrier: null,
      codec: "jpeg",
      supportedCodecs: ["jpeg", "h264"],
      fps: 0,
      targetFps: 24,
      quality: 72,
      width: 1280,
      height: 720,
      sceneName: null,
      isPlaying: false,
      isPaused: false,
      subscribers: 0,
      bridgeConnected: false,
      editorRunning: false,
      standalonePlayerReady: false,
      standalonePlayerPath: null,
      bridgeInstalled: false,
      lastFrameAt: null,
      error: null,
    });
    expect(status.state).toBe("idle");
  });

  it("2. discovers nested UnityClient/ project, Temp/UnityLockfile, and artifacts/builds/webgl + .gamestudio/preview builds automatically", async () => {
    const tmp = makeTmp("gs-unity-nested-");
    const repoA = path.join(tmp, "BubbleRepo");
    const unitySub = path.join(repoA, "UnityClient");
    fs.mkdirSync(path.join(unitySub, "ProjectSettings"), { recursive: true });
    fs.mkdirSync(path.join(unitySub, "Assets", "Scenes"), { recursive: true });
    fs.mkdirSync(path.join(unitySub, "Temp"), { recursive: true });
    fs.writeFileSync(
      path.join(unitySub, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.3.22f1\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unitySub, "ProjectSettings", "ProjectSettings.asset"),
      [
        "PlayerSettings:",
        "  defaultScreenOrientation: 0",
        "  defaultScreenWidth: 1080",
        "  defaultScreenHeight: 1920",
      ].join("\n") + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unitySub, "Assets", "Scenes", "Level1.unity"),
      "%YAML 1.1\n",
      "utf8",
    );
    fs.writeFileSync(path.join(unitySub, "Temp", "UnityLockfile"), "locked", "utf8");

    // Place WebGL build under artifacts/builds/webgl (matching real 3DBubbleShoter layout)
    const webglA = path.join(repoA, "artifacts", "builds", "webgl");
    fs.mkdirSync(path.join(webglA, "Build"), { recursive: true });
    fs.writeFileSync(path.join(webglA, "index.html"), "<html>createUnityInstance</html>", "utf8");
    fs.writeFileSync(path.join(webglA, "Build", "webgl.loader.js"), "// loader", "utf8");

    // Second project placing WebGL build under .gamestudio/preview (matching ForestJam layout)
    const repoB = path.join(tmp, "ForestRepo");
    const webglB = path.join(repoB, ".gamestudio", "preview");
    fs.mkdirSync(path.join(webglB, "Build"), { recursive: true });
    fs.writeFileSync(path.join(webglB, "index.html"), "<html>createUnityInstance</html>", "utf8");
    fs.writeFileSync(path.join(webglB, "Build", "WebGL.loader.js"), "// loader", "utf8");

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "unity-nested-secret-0123456789ab",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const projA = server.ctx.projectService.createProject({
      name: "BubbleNested",
      slug: "bubble-nested",
      engineType: "unity",
      settings: { unityProjectPath: repoA },
    });
    const projB = server.ctx.projectService.createProject({
      name: "ForestPreview",
      slug: "forest-preview",
      engineType: "unity",
      settings: { unityProjectPath: repoB },
    });

    const statusA = server.ctx.unityPreviewService.getUnityPreviewStatus(projA.id);
    expect(statusA.inspection.isUnityProject).toBe(true);
    expect(statusA.inspection.unityVersion).toBe("6000.3.22f1");
    expect(statusA.inspection.unityProjectSubdir).toBe("UnityClient");
    expect(statusA.inspection.unityProjectPath).toBe(fs.realpathSync(unitySub));
    expect(statusA.inspection.editorRunning).toBe(true);
    expect(statusA.inspection.defaultScreenWidth).toBe(1080);
    expect(statusA.inspection.defaultScreenHeight).toBe(1920);
    expect(statusA.inspection.defaultOrientation).toBe("portrait");
    expect(statusA.inspection.scenes).toContain("Assets/Scenes/Level1.unity");
    expect(statusA.build.available).toBe(true);
    expect(statusA.build.source).toBe("workspace_build");
    expect(statusA.build.buildDir).toBe(fs.realpathSync(webglA));

    const statusB = server.ctx.unityPreviewService.getUnityPreviewStatus(projB.id);
    expect(statusB.build.available).toBe(true);
    expect(statusB.build.buildDir).toBe(fs.realpathSync(webglB));
  });
});
