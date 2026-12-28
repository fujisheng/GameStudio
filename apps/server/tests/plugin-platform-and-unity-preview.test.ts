import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS,
  MARKDOWN_DIAGRAM_PLUGIN_ID,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  WEB_GAME_PREVIEW_PLUGIN_ID,
  type CustomPluginPreviewStatusResponse,
  type StudioPluginRecord,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { SANDBOX_CSP_HEADER } from "../src/http/middleware.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-plugin-test-"): string {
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

async function startTestServer() {
  const dataDir = createTempDir("gamestudio-plugin-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "plugin-test-hmac-secret-0123456789abcdef",
    STUDIO_DISCOVERY_ENABLED: "false",
  });
  const server = await buildServer(config);
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    server.app.server.closeAllConnections?.();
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
  expect(loginRes.status).toBe(200);
  await loginRes.text();
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, dataDir, httpBase, cookie };
}

describe("Plugin Platform, Settings Store & Built-in Unity Game Preview (TDD)", () => {
  it("seeds built-in plugins including「Unity 游戏预览」, supports full Store lifecycle & custom plugin extension", async () => {
    const { server, httpBase, cookie } = await startTestServer();

    // 1. List plugins from Store (gs.browser + 2 game_preview + 6 markdown_renderer = 9)
    const listRes = await fetch(`${httpBase}/api/plugins`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    expect(listJson.plugins).toHaveLength(9);
    expect(listJson.plugins.some((p) => p.manifest.id === BUILTIN_BROWSER_PLUGIN_ID)).toBe(true);
    const unityPlugin = listJson.plugins.find(
      (p) => p.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID,
    );
    const webPlugin = listJson.plugins.find(
      (p) => p.manifest.id === WEB_GAME_PREVIEW_PLUGIN_ID,
    );

    const rendererListRes = await fetch(
      `${httpBase}/api/plugins?kind=markdown_renderer`,
      { headers: { Cookie: cookie } },
    );
    expect(rendererListRes.status).toBe(200);
    const rendererListJson = (await rendererListRes.json()) as {
      plugins: StudioPluginRecord[];
    };
    expect(rendererListJson.plugins).toHaveLength(6);
    expect(rendererListJson.plugins.map((p) => p.manifest.id)).toEqual([
      ...BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS,
    ]);
    for (const renderer of rendererListJson.plugins) {
      expect(renderer.manifest.source).toBe("builtin");
      expect(renderer.manifest.kind).toBe("markdown_renderer");
      expect(renderer.manifest.removable).toBe(false);
      expect(renderer.installed).toBe(true);
      expect(renderer.enabled).toBe(true);
      expect(renderer.status).toBe("active");
    }

    // Toggle gs.diagram off, re-run ensureBuiltinPluginsSeeded(), verify idempotency preserves user state
    const disableDiagramRes = await fetch(
      `${httpBase}/api/plugins/${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableDiagramRes.status).toBe(200);
    await disableDiagramRes.text();

    server.ctx.studioPluginService.ensureBuiltinPluginsSeeded();
    const afterReseed = server.ctx.studioPluginService.getPlugin(
      MARKDOWN_DIAGRAM_PLUGIN_ID,
    );
    expect(afterReseed?.enabled).toBe(false);
    expect(afterReseed?.status).toBe("disabled");
    expect(server.ctx.studioPluginService.listPlugins()).toHaveLength(9);

    // Deleting built-in markdown_renderer plugin rejected with 400
    const delDiagramRes = await fetch(
      `${httpBase}/api/plugins/${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
      {
        method: "DELETE",
        headers: { Cookie: cookie },
      },
    );
    expect(delDiagramRes.status).toBe(400);
    await delDiagramRes.text();

    // Restore gs.diagram
    const restoreDiagramRes = await fetch(
      `${httpBase}/api/plugins/${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: true }),
      },
    );
    expect(restoreDiagramRes.status).toBe(200);
    await restoreDiagramRes.text();

    expect(unityPlugin).toBeDefined();
    expect(unityPlugin?.manifest.name).toBe("Unity 游戏预览");
    expect(unityPlugin?.manifest.source).toBe("builtin");
    expect(unityPlugin?.manifest.kind).toBe("game_preview");
    expect(unityPlugin?.manifest.engineTypes).toContain("unity");
    expect(unityPlugin?.installed).toBe(true);
    expect(unityPlugin?.enabled).toBe(true);
    expect(unityPlugin?.status).toBe("active");

    expect(webPlugin).toBeDefined();
    expect(webPlugin?.status).toBe("active");

    // 2. Disable plugin
    const disableRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableRes.status).toBe(200);
    const disabledJson = (await disableRes.json()) as {
      plugin: StudioPluginRecord;
    };
    expect(disabledJson.plugin.enabled).toBe(false);
    expect(disabledJson.plugin.status).toBe("disabled");

    // 3. Uninstall plugin -> forces enabled=false and status=not_installed
    const uninstallRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ installed: false }),
      },
    );
    expect(uninstallRes.status).toBe(200);
    const uninstalledJson = (await uninstallRes.json()) as {
      plugin: StudioPluginRecord;
    };
    expect(uninstalledJson.plugin.installed).toBe(false);
    expect(uninstalledJson.plugin.enabled).toBe(false);
    expect(uninstalledJson.plugin.status).toBe("not_installed");

    // Enabling an uninstalled plugin without installing must fail with 409
    const enableWhileUninstalledRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: true }),
      },
    );
    expect(enableWhileUninstalledRes.status).toBe(409);
    await enableWhileUninstalledRes.text();

    // 4. Reinstall + enable + update config
    const reinstallRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          installed: true,
          enabled: true,
          config: { defaultBuildSubdir: "Build/WebGL", preferCompression: "brotli" },
        }),
      },
    );
    expect(reinstallRes.status).toBe(200);
    const reinstalledJson = (await reinstallRes.json()) as {
      plugin: StudioPluginRecord;
    };
    expect(reinstalledJson.plugin.installed).toBe(true);
    expect(reinstalledJson.plugin.enabled).toBe(true);
    expect(reinstalledJson.plugin.status).toBe("active");
    expect(reinstalledJson.plugin.config).toMatchObject({
      defaultBuildSubdir: "Build/WebGL",
      preferCompression: "brotli",
    });

    // 5. Register custom game preview plugin for Godot extensibility
    const regRes = await fetch(`${httpBase}/api/plugins/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: "custom.godot-preview",
        name: "Godot HTML5 预览",
        description: "预览 Godot 导出的 Web/WASM 工程",
        version: "1.0.0",
        author: "StudioTools",
        kind: "game_preview",
        engineTypes: ["godot"],
        tags: ["Godot", "HTML5"],
        previewSubdirs: ["export/web"],
      }),
    });
    expect(regRes.status).toBe(201);
    const regJson = (await regRes.json()) as { plugin: StudioPluginRecord };
    expect(regJson.plugin.manifest.id).toBe("custom.godot-preview");
    expect(regJson.plugin.manifest.source).toBe("custom");
    expect(regJson.plugin.status).toBe("active");

    // Duplicate ID registration rejected with 409
    const dupRes = await fetch(`${httpBase}/api/plugins/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: UNITY_GAME_PREVIEW_PLUGIN_ID,
        name: "Conflict",
        description: "Should fail",
        kind: "game_preview",
        engineTypes: ["unity"],
      }),
    });
    expect(dupRes.status).toBe(409);
    await dupRes.text();

    // Deleting built-in plugin rejected with 400
    const delBuiltinRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "DELETE",
        headers: { Cookie: cookie },
      },
    );
    expect(delBuiltinRes.status).toBe(400);
    await delBuiltinRes.text();

    // Deleting custom plugin succeeds
    const delCustomRes = await fetch(
      `${httpBase}/api/plugins/custom.godot-preview`,
      {
        method: "DELETE",
        headers: { Cookie: cookie },
      },
    );
    expect(delCustomRes.status).toBe(200);
    await delCustomRes.text();
  });

  it("inspects Unity workspace, detects compressed WebGL builds, enforces WebGL sandbox CSP/MIME/encoding and plugin toggle gating", async () => {
    const { httpBase, cookie } = await startTestServer();
    const unityWorkspace = createTempDir("unity-workspace-");

    // Build realistic Unity project structure + compressed WebGL output
    fs.mkdirSync(path.join(unityWorkspace, "Assets", "Scenes"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(unityWorkspace, "ProjectSettings"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(unityWorkspace, "Builds", "WebGL", "Build"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(unityWorkspace, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.3.22f1\nm_EditorVersionWithRevision: 6000.3.22f1 (abcd1234)\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "ProjectSettings", "EditorBuildSettings.asset"),
      "%YAML 1.1\n  - enabled: 1\n    path: Assets/Scenes/Main.unity\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "Assets", "Scenes", "Main.unity"),
      "%YAML 1.1\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "Builds", "WebGL", "index.html"),
      "<!doctype html><html><body><canvas id='unity-canvas'></canvas></body></html>",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "Builds", "WebGL", "Build", "Demo.loader.js"),
      "function createUnityInstance() { return Promise.resolve({}); }",
      "utf8",
    );
    fs.writeFileSync(
      path.join(
        unityWorkspace,
        "Builds",
        "WebGL",
        "Build",
        "Demo.framework.js.gz",
      ),
      zlib.gzipSync(Buffer.from("console.log('unity framework');", "utf8")),
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "Builds", "WebGL", "Build", "Demo.wasm.br"),
      zlib.brotliCompressSync(Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])),
    );
    fs.writeFileSync(
      path.join(unityWorkspace, "Builds", "WebGL", "Build", "Demo.data"),
      "UNITY_DATA_BLOB",
      "utf8",
    );

    const setupRes = await fetch(`${httpBase}/api/projects/quick-setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "unity-arena",
        name: "UnityArena",
        description: "3D Arena",
        engineType: "unity",
        localPath: unityWorkspace,
        repoKind: "folder",
        syncLocalSkills: false,
        standardizeOnImport: false,
      }),
    });
    expect(setupRes.status).toBe(201);
    const { project } = (await setupRes.json()) as { project: { id: string } };

    // 1. Existing web preview route stays 404 when no starterWebDir
    const oldPreviewRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/preview`,
    );
    expect(oldPreviewRes.status).toBe(404);
    await oldPreviewRes.text();
    expect(SANDBOX_CSP_HEADER).toContain("connect-src 'none'");

    // 2. Unity preview status auto-detects project & build
    const statusRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/status`,
      { headers: { Cookie: cookie } },
    );
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as UnityPreviewStatusResponse;
    expect(status.pluginInstalled).toBe(true);
    expect(status.pluginEnabled).toBe(true);
    expect(status.inspection.isUnityProject).toBe(true);
    expect(status.inspection.unityVersion).toBe("6000.3.22f1");
    expect(status.inspection.scenes).toContain("Assets/Scenes/Main.unity");
    expect(status.build.available).toBe(true);
    expect(status.build.source).toBe("workspace_build");
    expect(status.build.compression).toBe("mixed");
    expect(status.build.loaderFile).toBe("Build/Demo.loader.js");
    expect(status.build.frameworkFile).toBe("Build/Demo.framework.js.gz");
    expect(status.build.wasmFile).toBe("Build/Demo.wasm.br");

    // 3. No trailing slash redirects cleanly so relative Build/ URLs resolve
    const redirectRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview`,
      { redirect: "manual", headers: { Cookie: cookie } },
    );
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get("location")).toBe(
      `/sandbox/projects/${project.id}/plugins/unity-preview/`,
    );
    await redirectRes.text();

    // 4. Sandbox serves index.html with cookie-stripping + WebGL CSP
    const indexRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/`,
      { headers: { Cookie: cookie } },
    );
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("set-cookie")).toBeNull();
    const csp = indexRes.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain(
      `/sandbox/projects/${project.id}/plugins/unity-preview/`,
    );
    expect(indexRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(indexRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await indexRes.text()).toContain("unity-canvas");

    // 5. Compressed .wasm.br and .framework.js.gz headers
    const wasmBrRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/Build/Demo.wasm.br`,
      { headers: { Cookie: cookie } },
    );
    expect(wasmBrRes.status).toBe(200);
    expect(wasmBrRes.headers.get("content-type")).toBe("application/wasm");
    expect(wasmBrRes.headers.get("content-encoding")).toBe("br");
    expect((await wasmBrRes.arrayBuffer()).byteLength).toBeGreaterThanOrEqual(8);

    const fwGzRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/Build/Demo.framework.js.gz`,
      { headers: { Cookie: cookie } },
    );
    expect(fwGzRes.status).toBe(200);
    expect(fwGzRes.headers.get("content-type")).toContain(
      "application/javascript",
    );
    expect(fwGzRes.headers.get("content-encoding")).toBe("gzip");
    expect(await fwGzRes.text()).toContain("unity framework");

    // 6. Traversal blocked
    const traversalRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/%2e%2e/gamestudio.db`,
    );
    expect([400, 403, 404]).toContain(traversalRes.status);
    await traversalRes.text();

    // 7. Binding a custom build path works and rejects invalid path
    const badBindRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/config`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ webglBuildPath: "/nonexistent/webgl/path" }),
      },
    );
    expect(badBindRes.status).toBe(400);
    await badBindRes.text();

    // 8. Disabling「Unity 游戏预览」gates sandbox with 403 PLUGIN_DISABLED
    const disableRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableRes.status).toBe(200);
    await disableRes.text();

    const gatedRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/`,
      { headers: { Cookie: cookie } },
    );
    expect(gatedRes.status).toBe(403);
    const gatedBody = (await gatedRes.json()) as { error?: string };
    expect(gatedBody.error).toBe("PLUGIN_DISABLED");

    // Re-enabling restores 200
    const enableRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: true }),
      },
    );
    expect(enableRes.status).toBe(200);
    await enableRes.text();

    const restoredRes = await fetch(
      `${httpBase}/sandbox/projects/${project.id}/plugins/unity-preview/`,
      { headers: { Cookie: cookie } },
    );
    expect(restoredRes.status).toBe(200);
    await restoredRes.text();
  });

  it("generates an executable Unity-WebGL WASM verification sample and supports custom game preview plugin sandboxes", async () => {
    const { httpBase, cookie } = await startTestServer();

    // 1. Unity project without pre-built WebGL -> generate verification sample
    const unityCreateRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "unity-sample-proj",
        name: "UnitySampleProj",
        engineType: "unity",
      }),
    });
    expect(unityCreateRes.status).toBe(201);
    const { project: unityProj } = (await unityCreateRes.json()) as {
      project: { id: string };
    };

    const sampleRes = await fetch(
      `${httpBase}/api/projects/${unityProj.id}/plugins/unity-preview/sample`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ title: "Starlight Unity Sample" }),
      },
    );
    expect(sampleRes.status).toBe(201);
    const sampleStatus = (await sampleRes.json()) as UnityPreviewStatusResponse;
    expect(sampleStatus.build.available).toBe(true);
    expect(sampleStatus.build.source).toBe("sample_build");
    expect(sampleStatus.build.wasmFile).toBe("Build/GameStudioSample.wasm");

    // Fetch & actually execute the served WASM binary!
    const wasmRes = await fetch(
      `${httpBase}/sandbox/projects/${unityProj.id}/plugins/unity-preview/Build/GameStudioSample.wasm`,
      { headers: { Cookie: cookie } },
    );
    expect(wasmRes.status).toBe(200);
    expect(wasmRes.headers.get("content-type")).toBe("application/wasm");
    const wasmBytes = new Uint8Array(await wasmRes.arrayBuffer());
    expect(WebAssembly.validate(wasmBytes)).toBe(true);

    const { instance } = await WebAssembly.instantiate(wasmBytes);
    const exports = instance.exports as {
      getVersion: () => number;
      stepScore: (score: number, delta: number) => number;
      tickOrb: (angle: number, step: number) => number;
    };
    expect(exports.getVersion()).toBe(6000);
    expect(exports.stepScore(100, 25)).toBe(125);
    expect(exports.tickOrb(350, 20)).toBe(10);

    // Verify loader & framework scripts are served cleanly
    const loaderRes = await fetch(
      `${httpBase}/sandbox/projects/${unityProj.id}/plugins/unity-preview/Build/GameStudioSample.loader.js`,
      { headers: { Cookie: cookie } },
    );
    expect(loaderRes.status).toBe(200);
    expect(await loaderRes.text()).toContain("createUnityInstance");

    // 2. Register a custom Godot preview plugin and serve its sandbox
    const regRes = await fetch(`${httpBase}/api/plugins/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: "custom.godot-preview",
        name: "Godot HTML5 预览",
        description: "Godot Web 预览插件",
        kind: "game_preview",
        engineTypes: ["godot"],
        previewSubdirs: ["export/web"],
      }),
    });
    expect(regRes.status).toBe(201);

    const godotDir = createTempDir("godot-proj-");
    fs.mkdirSync(path.join(godotDir, "export", "web"), { recursive: true });
    fs.writeFileSync(
      path.join(godotDir, "export", "web", "index.html"),
      "<!doctype html><html><body>Godot Web Export Ready</body></html>",
      "utf8",
    );

    const godotSetupRes = await fetch(`${httpBase}/api/projects/quick-setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "godot-runner",
        name: "GodotRunner",
        engineType: "godot",
        localPath: godotDir,
        repoKind: "folder",
        syncLocalSkills: false,
        standardizeOnImport: false,
      }),
    });
    expect(godotSetupRes.status).toBe(201);
    const { project: godotProj } = (await godotSetupRes.json()) as {
      project: { id: string };
    };

    const customStatusRes = await fetch(
      `${httpBase}/api/projects/${godotProj.id}/plugins/custom.godot-preview/preview-status`,
      { headers: { Cookie: cookie } },
    );
    expect(customStatusRes.status).toBe(200);
    const customStatus =
      (await customStatusRes.json()) as CustomPluginPreviewStatusResponse;
    expect(customStatus.available).toBe(true);
    expect(customStatus.entryFile).toBe("index.html");

    const customHtmlRes = await fetch(
      `${httpBase}/sandbox/projects/${godotProj.id}/plugins/custom.godot-preview/preview/`,
      { headers: { Cookie: cookie } },
    );
    expect(customHtmlRes.status).toBe(200);
    expect(await customHtmlRes.text()).toContain("Godot Web Export Ready");
  });
});
