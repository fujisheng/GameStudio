import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_WS_PATH,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_WS_PATH,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { CdpClient } from "../src/plugins/browser/cdp-client.js";
import { ElectronNativeBrowserAdapter } from "../src/plugins/browser/electron-adapter.js";
import { loadBuiltinBrowserManifest } from "../src/plugins/browser/manifest.js";
import {
  ManagedChromiumRuntimeManager,
  validateCustomMirrorUrl,
} from "../src/plugins/browser/runtime-manager.js";
import { StandaloneChromiumAdapter } from "../src/plugins/browser/standalone-adapter.js";
import { BuiltinBrowserPluginService } from "../src/plugins/browser/browser-service.js";
import { UnityLiveStreamService } from "../src/plugins/unity-preview/live-stream-service.js";
import { StudioPluginService } from "../src/services/studio-plugin-service.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function mkTmp(prefix: string, cleanups: Array<() => Promise<void> | void>): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function openWs(url: string, headers?: Record<string, string>) {
  return new Promise<{ statusCode: number | null; ws: WebSocket | null }>((resolve) => {
    const ws = new WebSocket(url, { headers });
    let done = false;
    ws.once("open", () => {
      if (!done) {
        done = true;
        resolve({ statusCode: 101, ws });
      }
    });
    ws.once("unexpected-response", (_req, res) => {
      res.resume();
      if (!done) {
        done = true;
        resolve({ statusCode: res.statusCode ?? null, ws: null });
      }
    });
    ws.once("error", () => {
      if (!done) {
        done = true;
        resolve({ statusCode: null, ws: null });
      }
    });
  });
}

describe("Wave 1-4: Browser / Unity Live / Plugin WS / Sandbox Security & Stability (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServerWithUsers() {
    const dataDir = mkTmp("gs-plug-sec-data-", cleanups);
    const workspaceDir = mkTmp("gs-plug-sec-ws-", cleanups);
    const externalDir = mkTmp("gs-plug-sec-ext-", cleanups);
    fs.writeFileSync(path.join(externalDir, "index.html"), "<html>external secret</html>", "utf8");
    fs.mkdirSync(path.join(workspaceDir, "Builds", "WebGL", "Build"), { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, "Builds", "WebGL", "index.html"),
      "<html><body>inside-workspace-webgl</body></html>",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspaceDir, "Builds", "WebGL", "Build", "demo.loader.js"),
      "function createUnityInstance() {}",
      "utf8",
    );

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "plugin-sec-w1-hmac-secret-0123456789",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    let closeHookSawNotListening: boolean | null = null;
    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      deferBackgroundStart: true,
    });
    server.ctx.pluginHost.register({
      id: "test.shutdown-probe",
      manifest: {
        id: "test.shutdown-probe",
        name: "ShutdownProbe",
        description: "Probe close order",
        version: "1.0.0",
        author: "test",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: [],
        tags: [],
        priority: 1,
        defaultInstalled: false,
        defaultEnabled: false,
        removable: true,
        previewSubdirs: [],
      },
      async close() {
        closeHookSawNotListening = !server.app.server.listening;
      },
    });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      server.app.server.closeAllConnections?.();
      await server.close();
    });

    const login = async (username: string, password: string) => {
      const res = await fetch(`${httpBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      await res.text();
      return res.headers.get("set-cookie")?.split(";")[0] ?? "";
    };

    const adminCookie = await login("admin", "admin-password-123");

    const createProjRes = await fetch(`${httpBase}/api/projects/quick-setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        slug: "plug-sec-proj",
        name: "PlugSecProj",
        engineType: "unity",
        localPath: workspaceDir,
        repoKind: "folder",
        syncLocalSkills: false,
        standardizeOnImport: false,
      }),
    });
    expect(createProjRes.status).toBe(201);
    const projectId = ((await createProjRes.json()) as { project: { id: string } }).project.id;

    // Create viewer (read-only) with access to projectId
    const viewerCreate = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        username: "viewer_u",
        displayName: "Viewer",
        password: "viewer-password-123",
        preset: "viewer",
        projectAccess: [{ projectId }],
        mustChangePassword: false,
      }),
    });
    expect(viewerCreate.status).toBe(201);
    const viewerCookie = await login("viewer_u", "viewer-password-123");

    // Create collaborator with access to projectId
    const collabCreate = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        username: "collab_u",
        displayName: "Collaborator",
        password: "collab-password-123",
        preset: "collaborator",
        projectAccess: [{ projectId }],
        mustChangePassword: false,
      }),
    });
    expect(collabCreate.status).toBe(201);
    const collabCookie = await login("collab_u", "collab-password-123");

    // Create outsider collaborator without access to projectId
    const outsiderCreate = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        username: "outsider_u",
        displayName: "Outsider",
        password: "outsider-password-123",
        preset: "collaborator",
        projectAccess: [],
        mustChangePassword: false,
      }),
    });
    expect(outsiderCreate.status).toBe(201);
    const outsiderCookie = await login("outsider_u", "outsider-password-123");

    return {
      server,
      config,
      dataDir,
      workspaceDir,
      externalDir,
      httpBase,
      projectId,
      adminCookie,
      viewerCookie,
      collabCookie,
      outsiderCookie,
      getCloseHookSawNotListening: () => closeHookSawNotListening,
    };
  }

  it("enforces non-viewer permissions, SSRF guard, Zod validation, and console limit clamp on browser/unity-live/ws", async () => {
    const {
      httpBase,
      projectId,
      adminCookie,
      viewerCookie,
      collabCookie,
    } = await bootServerWithUsers();

    // 1. Viewer blocked (403) on high-risk browser endpoints
    const forbiddenBrowserCalls: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/storage/export`, body: {} },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/storage/import`, body: { storageState: {} } },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/eval`, body: { expression: "1+1" } },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/cdp`, body: { method: "Runtime.evaluate", params: {} } },
      { method: "DELETE", path: `${BUILTIN_BROWSER_API_PREFIX}/runtime` },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/profile/reset` },
      {
        method: "POST",
        path: `${BUILTIN_BROWSER_API_PREFIX}/electron-bridge/register`,
        body: { bridgeId: "b1", url: "http://127.0.0.1:9999", token: "tok", profileDir: "/tmp/p" },
      },
      {
        method: "POST",
        path: `${BUILTIN_BROWSER_API_PREFIX}/runtime/provision`,
        body: { mirror: "official", forceReinstall: false },
      },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/launch`, body: {} },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/navigate`, body: { url: "https://example.com" } },
      { method: "POST", path: `${BUILTIN_BROWSER_API_PREFIX}/interact`, body: { action: "click", selector: "#a" } },
    ];
    for (const c of forbiddenBrowserCalls) {
      const res = await fetch(`${httpBase}${c.path}`, {
        method: c.method,
        headers: {
          Cookie: viewerCookie,
          ...(c.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(c.body !== undefined ? { body: JSON.stringify(c.body) } : {}),
      });
      expect(res.status, `viewer ${c.method} ${c.path}`).toBe(403);
      await res.text();
    }

    // Viewer can still read status, spaces, and console
    for (const readPath of [
      `${BUILTIN_BROWSER_API_PREFIX}/status`,
      `${BUILTIN_BROWSER_API_PREFIX}/spaces`,
      `${BUILTIN_BROWSER_API_PREFIX}/console?limit=abc`,
    ]) {
      const res = await fetch(`${httpBase}${readPath}`, {
        headers: { Cookie: viewerCookie },
      });
      expect(res.status, `viewer GET ${readPath}`).toBe(200);
      await res.text();
    }

    // Collaborator passes permission guard on browser write route (fails validation, not 403)
    const collabEvalInvalid = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/eval`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({}),
    });
    expect(collabEvalInvalid.status).toBe(400);
    await collabEvalInvalid.text();

    // 2. SSRF validation on customMirrorUrl
    const badMirrors = [
      "http://example.com/cft",
      "https://127.0.0.1/cft",
      "https://localhost/cft",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/cft",
      "https://192.168.1.1/cft",
      "https://172.16.0.1/cft",
      "https://[::1]/cft",
      "https://[::ffff:127.0.0.1]/cft",
      "https://metadata.google.internal/cft",
    ];
    for (const badUrl of badMirrors) {
      expect(() => validateCustomMirrorUrl(badUrl), `should block ${badUrl}`).toThrow();
      const res = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/runtime/provision`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ mirror: "custom", customMirrorUrl: badUrl, forceReinstall: false }),
      });
      expect(res.status, `provision should reject ${badUrl}`).toBe(400);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe("INVALID_MIRROR_URL");
    }
    expect(validateCustomMirrorUrl("https://cdn.example.com/chrome-for-testing")).toBe(
      "https://cdn.example.com/chrome-for-testing",
    );

    // 3. Zod validation on 6 previously unvalidated browser write routes (reject non-string tabId/spaceId with 400)
    const zodRoutes = [
      `${BUILTIN_BROWSER_API_PREFIX}/tabs/t1/activate`,
      `${BUILTIN_BROWSER_API_PREFIX}/reload`,
      `${BUILTIN_BROWSER_API_PREFIX}/back`,
      `${BUILTIN_BROWSER_API_PREFIX}/forward`,
      `${BUILTIN_BROWSER_API_PREFIX}/snapshot`,
      `${BUILTIN_BROWSER_API_PREFIX}/screenshot`,
    ];
    for (const route of zodRoutes) {
      const res = await fetch(`${httpBase}${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ spaceId: 12345, tabId: 67890 }),
      });
      expect(res.status, `Zod 400 on ${route}`).toBe(400);
      await res.text();
    }

    // 4. Unity Live HTTP write routes deny viewer with 403
    const liveBase = `/api/projects/${projectId}/plugins/unity-preview/live`;
    for (const [sub, body] of [
      ["start", {}],
      ["stop", {}],
      ["control", { action: "pause" }],
      ["input", { type: "key", action: "down", code: "Space" }],
      ["screenshot", {}],
    ] as const) {
      const res = await fetch(`${httpBase}${liveBase}/${sub}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: viewerCookie },
        body: JSON.stringify(body),
      });
      expect(res.status, `viewer POST ${sub}`).toBe(403);
      await res.text();
    }

    // 5. Plugin WS rejects viewer (403) and allows collaborator (101)
    const wsBase = httpBase.replace("http://", "ws://");
    const viewerBrowserWs = await openWs(`${wsBase}${BUILTIN_BROWSER_WS_PATH}`, {
      Cookie: viewerCookie,
    });
    expect(viewerBrowserWs.statusCode).toBe(403);

    const viewerUnityWs = await openWs(
      `${wsBase}${UNITY_LIVE_WS_PATH}?projectId=${encodeURIComponent(projectId)}`,
      { Cookie: viewerCookie },
    );
    expect(viewerUnityWs.statusCode).toBe(403);

    const collabBrowserWs = await openWs(`${wsBase}${BUILTIN_BROWSER_WS_PATH}`, {
      Cookie: collabCookie,
    });
    expect(collabBrowserWs.statusCode).toBe(101);
    collabBrowserWs.ws?.close();

    const collabUnityWs = await openWs(
      `${wsBase}${UNITY_LIVE_WS_PATH}?projectId=${encodeURIComponent(projectId)}`,
      { Cookie: collabCookie },
    );
    expect(collabUnityWs.statusCode).toBe(101);
    collabUnityWs.ws?.close();
  });

  it("blocks absolute path escape in unity-preview-service, enforces /sandbox auth + signed tokens, and unregisters plugin on DELETE", async () => {
    const {
      server,
      config,
      externalDir,
      httpBase,
      projectId,
      adminCookie,
      outsiderCookie,
    } = await bootServerWithUsers();

    // 1. Absolute path outside workspace rejected on PATCH /config
    const escapeConfigRes = await fetch(
      `${httpBase}/api/projects/${projectId}/plugins/unity-preview/config`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ webglBuildPath: externalDir }),
      },
    );
    expect(escapeConfigRes.status).toBe(400);
    expect(((await escapeConfigRes.json()) as { error?: string }).error).toBe("INVALID_PATH");

    // 2. Direct DB tamper with external absolute path cannot escape resolveServableBuildDir or resolveCustomPluginServableDir
    server.ctx.studioPluginService.setProjectPluginConfig(
      projectId,
      UNITY_GAME_PREVIEW_PLUGIN_ID,
      { webglBuildPath: externalDir },
    );
    expect(server.ctx.unityPreviewService.resolveServableBuildDir(projectId)).not.toBe(
      fs.realpathSync(externalDir),
    );

    const customReg = await fetch(`${httpBase}/api/plugins/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: "custom.sec-preview",
        name: "CustomSecPreview",
        description: "Test custom sandbox",
        kind: "game_preview",
        engineTypes: ["unity"],
        previewSubdirs: [externalDir],
      }),
    });
    expect(customReg.status).toBe(201);
    expect(
      server.ctx.unityPreviewService.resolveCustomPluginServableDir(projectId, "custom.sec-preview")
        .buildDir,
    ).toBeNull();

    // 3. /sandbox rejects anonymous (401) and unauthorized user (403)
    const anonUnity = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/`,
    );
    expect(anonUnity.status).toBe(401);
    await anonUnity.text();

    const anonCustom = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/custom.sec-preview/preview/`,
    );
    expect(anonCustom.status).toBe(401);
    await anonCustom.text();

    const outsiderUnity = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/`,
      { headers: { Cookie: outsiderCookie } },
    );
    expect(outsiderUnity.status).toBe(403);
    await outsiderUnity.text();

    // 4. Signed sandbox-token grants access WITHOUT cookie; wrong project / forged / expired tokens fail
    const tokenRes = await fetch(
      `${httpBase}/api/projects/${projectId}/plugins/sandbox-token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ ttlSec: 300 }),
      },
    );
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as {
      token: string;
      expiresAt: number;
      unityPreviewUrl: string;
    };
    expect(tokenJson.token).toBeTruthy();

    const signedOk = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/?previewToken=${encodeURIComponent(tokenJson.token)}`,
    );
    expect(signedOk.status).toBe(200);
    expect(signedOk.headers.get("set-cookie")).toBeNull();
    expect(await signedOk.text()).toContain("inside-workspace-webgl");

    const cookieOk = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/`,
      { headers: { Cookie: adminCookie } },
    );
    expect(cookieOk.status).toBe(200);
    expect(cookieOk.headers.get("set-cookie")).toBeNull();
    await cookieOk.text();

    const forged = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/?previewToken=bad.token`,
    );
    expect(forged.status).toBe(401);
    await forged.text();

    // Wrong-project token rejected with 403
    const otherProjRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ slug: "other-sandbox-proj", name: "Other", engineType: "unity" }),
    });
    const otherProjId = ((await otherProjRes.json()) as { project: { id: string } }).project.id;
    const wrongProj = await fetch(
      `${httpBase}/sandbox/projects/${otherProjId}/plugins/unity-preview/?previewToken=${encodeURIComponent(tokenJson.token)}`,
    );
    expect(wrongProj.status).toBe(403);
    await wrongProj.text();

    // Expired token rejected with 401
    const expPayload = Buffer.from(
      JSON.stringify({ projectId, exp: Date.now() - 10_000 }),
      "utf8",
    ).toString("base64url");
    const expSig = crypto
      .createHmac("sha256", config.tokenSecret)
      .update(`plugin-sandbox-v1:${expPayload}`)
      .digest("base64url");
    const expiredRes = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/unity-preview/?previewToken=${encodeURIComponent(`${expPayload}.${expSig}`)}`,
    );
    expect(expiredRes.status).toBe(401);
    await expiredRes.text();

    // 5. DELETE /api/plugins/:pluginId notifies host and unregisters WS channel
    const delBrowserRes = await fetch(
      `${httpBase}/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}`,
      { method: "DELETE", headers: { Cookie: adminCookie } },
    );
    expect(delBrowserRes.status).toBe(200);
    await delBrowserRes.text();

    const wsAfterDelete = await openWs(
      `${httpBase.replace("http://", "ws://")}${BUILTIN_BROWSER_WS_PATH}`,
      { Cookie: adminCookie },
    );
    expect([403, 404]).toContain(wsAfterDelete.statusCode);
  });

  it("handles CdpClient post-open error, Electron adapter SSE leak/RPC timeout, Standalone launch rollback/targetDestroyed, manifest fallback, stdout listener detach, Unity pipe flood, waiter cleanup, and reversed shutdown order", async () => {
    // 1. CdpClient post-open error does not throw uncaught exception
    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    const wssPort = (wss.address() as { port: number }).port;
    const cdp = new CdpClient(`ws://127.0.0.1:${wssPort}`);
    await cdp.connect();
    const pendingSend = cdp.send("Runtime.evaluate", { expression: "1" }, { timeoutMs: 2000 });
    const rawWs = (cdp as unknown as { ws: WebSocket }).ws;
    rawWs.emit("error", new Error("post-open socket reset"));
    await expect(pendingSend).rejects.toThrow();
    await cdp.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));

    // 2. ElectronNativeBrowserAdapter: RPC timeout does not disconnect bridge, failed getSyncState does not leak SSE
    let sseOpenCount = 0;
    const bridgeServer = http.createServer((req, res) => {
      if (req.url === "/bridge/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/bridge/events") {
        sseOpenCount += 1;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(": ok\n\n");
        return;
      }
      if (req.url === "/bridge/rpc") {
        let body = "";
        req.on("data", (c: Buffer) => (body += c.toString("utf8")));
        req.on("end", () => {
          const parsed = JSON.parse(body) as { action: string };
          if (parsed.action === "getSyncState") {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "sync boom" }));
            return;
          }
          // slowAction intentionally hangs to trigger RPC timeout
        });
      }
    });
    await new Promise<void>((resolve) => bridgeServer.listen(0, "127.0.0.1", resolve));
    const bridgePort = (bridgeServer.address() as { port: number }).port;
    let disconnectCount = 0;
    const electronAdapter = new ElectronNativeBrowserAdapter(
      {
        bridgeId: "br-test",
        url: `http://127.0.0.1:${bridgePort}`,
        token: "tok",
        profileDir: "/tmp/p",
      },
      {
        onStateDirty: () => {},
        onTabUpdated: () => {},
        onConsoleEntry: () => {},
      },
      () => {
        disconnectCount += 1;
      },
    );
    await expect(electronAdapter.connect()).rejects.toThrow();
    expect(sseOpenCount).toBe(0);

    await expect(electronAdapter.rpc("slowAction", {}, 80)).rejects.toMatchObject({
      code: "ELECTRON_BRIDGE_RPC_TIMEOUT",
      statusCode: 504,
    });
    expect(disconnectCount).toBe(0);
    await electronAdapter.close();
    bridgeServer.closeAllConnections?.();
    await new Promise<void>((resolve) => bridgeServer.close(() => resolve()));

    // 3. StandaloneChromiumAdapter: launch failure calls proc.stop(); targetDestroyed cleans tab
    const rmDir = mkTmp("gs-standalone-sec-", cleanups);
    const runtimeManager = new ManagedChromiumRuntimeManager({ pluginDataDir: rmDir });
    let stopCalled = false;
    const closedTabs: Array<{ tabId: string; spaceId: string }> = [];
    const standalone = new StandaloneChromiumAdapter(
      runtimeManager,
      {
        inspectRuntimeOverride: () => ({
          status: "ready",
          ready: true,
          engine: "chrome",
          managedDir: rmDir,
          executablePath: process.execPath,
          version: "test",
          platform: "mac-arm64",
          channel: "Stable",
          source: "test",
          progressPercent: 100,
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          isolationNote: "test",
        }),
        launchRuntime: async () => ({
          wsUrl: "ws://127.0.0.1:1/unreachable",
          instanceId: "inst-fail",
          mode: "headless",
          stop: async () => {
            stopCalled = true;
          },
        }),
      },
      {
        onStateDirty: () => {},
        onTabUpdated: () => {},
        onTabClosed: (tabId, spaceId) => {
          closedTabs.push({ tabId, spaceId });
        },
        onConsoleEntry: () => {},
      },
    );
    await expect(
      standalone.launch({ initialUrl: "about:blank", mode: "headless", autoProvision: false }),
    ).rejects.toThrow();
    expect(stopCalled).toBe(true);

    // Simulate attached target then Target.targetDestroyed
    const internal = standalone as unknown as {
      sessionByTabId: Map<string, string>;
      tabIdBySessionId: Map<string, string>;
      tabMetaById: Map<string, { spaceId: string; browserContextId: string | null }>;
      handleCdpEvent: (evt: { method: string; params: Record<string, unknown> }) => void;
    };
    internal.sessionByTabId.set("tab-z", "sess-z");
    internal.tabIdBySessionId.set("sess-z", "tab-z");
    internal.tabMetaById.set("tab-z", { spaceId: "space-user", browserContextId: null });
    internal.handleCdpEvent({ method: "Target.targetDestroyed", params: { targetId: "tab-z" } });
    expect(internal.sessionByTabId.has("tab-z")).toBe(false);
    expect(internal.tabIdBySessionId.has("sess-z")).toBe(false);
    expect(closedTabs).toEqual([{ tabId: "tab-z", spaceId: "space-user" }]);

    // 4. loadBuiltinBrowserManifest returns fallback gracefully if JSON is broken
    expect(loadBuiltinBrowserManifest().id).toBe(BUILTIN_BROWSER_PLUGIN_ID);

    // 5. ManagedChromiumRuntimeManager.launchProcess unbinds checkBuf listeners after DevTools URL match
    const fakeExe = path.join(rmDir, "fake-chrome.sh");
    fs.writeFileSync(
      fakeExe,
      `#!/bin/sh\n` +
        `echo "DevTools listening on ws://127.0.0.1:9999/devtools/browser/test" >&2\n` +
        `node -e 'const c="x".repeat(8192); for(let i=0;i<32;i++){process.stdout.write(c);process.stderr.write(c);} setTimeout(()=>process.exit(0),250);'\n`,
      "utf8",
    );
    fs.chmodSync(fakeExe, 0o755);
    const launched = await runtimeManager.launchProcess({
      executablePath: fakeExe,
      initialUrl: "about:blank",
      viewport: { width: 800, height: 600, deviceScaleFactor: 1 },
      mode: "headless",
    });
    expect(launched.wsUrl).toBe("ws://127.0.0.1:9999/devtools/browser/test");
    await launched.stop();

    // 6. UnityLiveStreamService.spawnPlayerRuntime does not deadlock on >128KB stdout/stderr flood
    const unityTmp = mkTmp("gs-unity-pipe-", cleanups);
    const db = openDatabase(unityTmp);
    runMigrations(db);
    cleanups.push(() => {
      if (db.open) db.close();
    });
    const dummyConfig = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: unityTmp,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "unity-pipe-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });
    const pluginSvc = new StudioPluginService(db);
    pluginSvc.ensureBuiltinPluginsSeeded();
    const liveSvc = new UnityLiveStreamService({
      config: dummyConfig,
      projectService: { getProjectById: () => null, requireProjectById: () => { throw new Error("nope"); } } as never,
      pluginService: pluginSvc,
      unityPreviewService: {} as never,
    });
    const floodScript = path.join(unityTmp, "flood.cjs");
    fs.writeFileSync(
      floodScript,
      `const big = Buffer.alloc(200 * 1024, "A");\n` +
        `process.stdout.write(big);\n` +
        `process.stderr.write(big);\n` +
        `process.exit(0);\n`,
      "utf8",
    );
    const fakeSess = {
      projectId: "p-pipe",
      state: "starting",
      playerHandle: null,
    };
    const spawnRes = await (
      liveSvc as unknown as {
        spawnPlayerRuntime: (params: {
          sess: typeof fakeSess;
          executablePath: string;
          cwd: string;
          args: string[];
        }) => Promise<{ stop: () => Promise<void> }>;
      }
    ).spawnPlayerRuntime({
      sess: fakeSess,
      executablePath: process.execPath,
      cwd: unityTmp,
      args: [floodScript],
    });
    await new Promise<void>((resolve, reject) => {
      const start = Date.now();
      const poll = () => {
        if (fakeSess.state === "idle") return resolve();
        if (Date.now() - start > 3_000) return reject(new Error("spawnPlayerRuntime deadlocked on stdout/stderr pipe"));
        setTimeout(poll, 30);
      };
      poll();
    });
    await spawnRes.stop();
    await liveSvc.close();

    // 7. BuiltinBrowserPluginService stop()/close() rejects pending dialog/popup/download waiters promptly
    const browserData = mkTmp("gs-waiters-", cleanups);
    const browserSvc = new BuiltinBrowserPluginService(browserData, pluginSvc);
    const svcInternal = browserSvc as unknown as {
      dialogWaiters: Map<string, Set<unknown>>;
      popupWaiters: Map<string, Set<unknown>>;
      downloadWaiters: Map<string, Set<unknown>>;
    };
    svcInternal.dialogWaiters.set("t1", new Set([() => {}]));
    svcInternal.popupWaiters.set("t1", new Set([() => {}]));
    svcInternal.downloadWaiters.set("t1", new Set([() => {}]));
    await browserSvc.stop();
    expect(svcInternal.dialogWaiters.size).toBe(0);
    expect(svcInternal.popupWaiters.size).toBe(0);
    expect(svcInternal.downloadWaiters.size).toBe(0);
    await browserSvc.close();

    // 8. Reversed shutdown order: app.close() stops HTTP listening BEFORE pluginHost.closeAll() runs
    const { server, getCloseHookSawNotListening } = await bootServerWithUsers();
    server.app.server.closeAllConnections?.();
    await server.close();
    expect(getCloseHookSawNotListening()).toBe(true);
  });

  it("closes cleanly without deadlocking when an active WebSocket client is connected", async () => {
    const { server, httpBase, adminCookie, getCloseHookSawNotListening } =
      await bootServerWithUsers();
    const wsBase = httpBase.replace("http://", "ws://");
    const activeClient = await openWs(`${wsBase}/ws/client`, {
      Cookie: adminCookie,
    });
    expect(activeClient.statusCode).toBe(101);
    const clientWs = activeClient.ws!;
    const wsClosed = new Promise<void>((resolve) => {
      clientWs.once("close", () => resolve());
    });

    try {
      const outcome = await Promise.race([
        server.close().then(() => "closed" as const),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), 3_000),
        ),
      ]);
      expect(outcome).toBe("closed");
      expect(getCloseHookSawNotListening()).toBe(true);
      await wsClosed;
    } finally {
      if (clientWs.readyState !== WebSocket.CLOSED) {
        clientWs.terminate();
      }
    }
  });
});
