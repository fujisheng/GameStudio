import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  RegisterStudioPluginInputSchema,
  StudioPluginManifestSchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import type { BotDriver, BotDriverTurnRequest, BotDriverTurnResult } from "../src/org/bot-turn-runner.js";
import { loadBuiltinBrowserManifest } from "../src/plugins/browser/manifest.js";
import type { GamePreviewProvider, StudioPluginHostContext } from "../src/plugins/types.js";
import { UnityGamePreviewProvider } from "../src/plugins/unity-preview/preview-provider.js";
import {
  StudioPluginService,
  compareSemver,
} from "../src/services/studio-plugin-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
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

class FakeBotDriver implements BotDriver {
  readonly driverName = "fake-bot-w3";
  turns: Array<{ projectId: string; memberId: string; turnId: string }> = [];

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({ projectId: req.projectId, memberId: req.memberId, turnId: req.turnId });
    return {
      outputText: "NO_REPLY",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      estimatedCostUsd: 0.0001,
    };
  }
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

describe("Wave 3-4: Plugin Host least-privilege, hot-unload, project config API, semver sync & shared bot pause isolation (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture(options?: {
    botDriver?: BotDriver;
    listen?: boolean;
    setupBeforeBoot?: (server: Awaited<ReturnType<typeof buildServer>>) => Promise<void> | void;
  }) {
    const dataDir = mkTmp("gs-w3-4-data-", cleanups);
    const workspaceDir = mkTmp("gs-w3-4-ws-", cleanups);
    const previewDir = path.join(workspaceDir, "custom-preview");
    fs.mkdirSync(previewDir, { recursive: true });
    fs.writeFileSync(path.join(previewDir, "index.html"), "<html><body>provider-ok</body></html>", "utf8");

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "arch-w3-4-plugin-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      botDriver: options?.botDriver ?? new FakeBotDriver(),
      deferBackgroundStart: true,
    });
    if (options?.setupBeforeBoot) {
      await options.setupBeforeBoot(server);
    }
    const httpBase = options?.listen ? await server.app.listen({ port: 0, host: "127.0.0.1" }) : null;
    cleanups.push(async () => {
      if (options?.listen) {
        server.app.server.closeAllConnections?.();
      }
      await server.close();
    });

    const login = async (username: string, password: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password },
      });
      expect(res.statusCode).toBe(200);
      return String(res.headers["set-cookie"] ?? "").split(";")[0]!;
    };

    const adminCookie = await login("admin", "admin-password-123");

    const createProject = async (slug: string, name: string, engineType: "unity" | "web" = "web") => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: { slug, name, engineType },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project.id as string;
    };

    const createUser = async (
      username: string,
      preset: "viewer" | "collaborator",
      projectIds: string[],
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName: username,
          password: `${username}-password-123`,
          preset,
          projectAccess: projectIds.map((projectId) => ({ projectId })),
          mustChangePassword: false,
        },
      });
      expect(res.statusCode).toBe(201);
      return login(username, `${username}-password-123`);
    };

    return {
      server,
      config,
      dataDir,
      workspaceDir,
      previewDir,
      httpBase,
      adminCookie,
      createProject,
      createUser,
    };
  }

  it("extends StudioPluginManifestSchema with optional entry/governance fields and relaxes RegisterStudioPluginInputSchema by kind", async () => {
    // All 8 static builtin manifests + gs.browser remain 100% valid
    expect(BUILTIN_STUDIO_PLUGIN_MANIFESTS).toHaveLength(8);
    for (const manifest of BUILTIN_STUDIO_PLUGIN_MANIFESTS) {
      expect(() => StudioPluginManifestSchema.parse(manifest)).not.toThrow();
    }
    expect(() => StudioPluginManifestSchema.parse(loadBuiltinBrowserManifest())).not.toThrow();

    // Extended manifest fields parse cleanly
    const extended = StudioPluginManifestSchema.parse({
      id: "custom.ext-manifest",
      name: "Ext Manifest",
      description: "Plugin with entry metadata",
      kind: "tool",
      version: "1.2.3",
      serverEntry: "dist/server.js",
      uiEntry: "dist/ui.js",
      cliEntry: "bin/cli.js",
      apiVersion: "1.0.0",
      permissions: ["project:read", "plugin:config"],
      checksum: "sha256:0123456789abcdef",
    });
    expect(extended.serverEntry).toBe("dist/server.js");
    expect(extended.uiEntry).toBe("dist/ui.js");
    expect(extended.cliEntry).toBe("bin/cli.js");
    expect(extended.apiVersion).toBe("1.0.0");
    expect(extended.permissions).toEqual(["project:read", "plugin:config"]);
    expect(extended.checksum).toBe("sha256:0123456789abcdef");

    // Relaxed registration schema: tool & markdown_renderer allow omitted/empty engineTypes
    const toolParsed = RegisterStudioPluginInputSchema.parse({
      id: "custom.tool-no-engine",
      name: "Tool Without Engine",
      description: "A pure tool plugin",
      kind: "tool",
    });
    expect(toolParsed.engineTypes).toEqual([]);

    const mdParsed = RegisterStudioPluginInputSchema.parse({
      id: "custom.md-empty-engine",
      name: "Markdown Without Engine",
      description: "A markdown renderer plugin",
      kind: "markdown_renderer",
      engineTypes: [],
    });
    expect(mdParsed.engineTypes).toEqual([]);

    // game_preview still requires at least 1 engineType
    expect(() =>
      RegisterStudioPluginInputSchema.parse({
        id: "custom.preview-no-engine",
        name: "Preview No Engine",
        description: "Should fail",
        kind: "game_preview",
      }),
    ).toThrow(/engine/i);

    expect(() =>
      RegisterStudioPluginInputSchema.parse({
        id: "custom.preview-default-kind",
        name: "Default Kind No Engine",
        description: "Should fail",
        engineTypes: [],
      }),
    ).toThrow(/engine/i);

    // HTTP POST /api/plugins/register agrees
    const { server, adminCookie } = await bootFixture();
    const okTool = await server.app.inject({
      method: "POST",
      url: "/api/plugins/register",
      headers: { cookie: adminCookie },
      payload: {
        id: "custom.http-tool",
        name: "HTTP Tool",
        description: "Registered without engineTypes",
        kind: "tool",
        serverEntry: "dist/index.js",
        apiVersion: "1.0.0",
        permissions: ["config:read"],
      },
    });
    expect(okTool.statusCode).toBe(201);
    expect(okTool.json().plugin.manifest.engineTypes).toEqual([]);
    expect(okTool.json().plugin.manifest.serverEntry).toBe("dist/index.js");

    const okMd = await server.app.inject({
      method: "POST",
      url: "/api/plugins/register",
      headers: { cookie: adminCookie },
      payload: {
        id: "custom.http-md",
        name: "HTTP MD",
        description: "Registered with empty engineTypes",
        kind: "markdown_renderer",
        engineTypes: [],
      },
    });
    expect(okMd.statusCode).toBe(201);
    expect(okMd.json().plugin.manifest.engineTypes).toEqual([]);

    const badPreview = await server.app.inject({
      method: "POST",
      url: "/api/plugins/register",
      headers: { cookie: adminCookie },
      payload: {
        id: "custom.http-bad-preview",
        name: "Bad Preview",
        description: "Missing engineTypes",
        kind: "game_preview",
      },
    });
    expect(badPreview.statusCode).toBe(400);
  });

  it("severs Cycle 4 http/middleware imports from plugins/types.ts & plugins/host.ts and enforces least-privilege host context", async () => {
    const typesSrc = fs.readFileSync(path.resolve(__dirname, "../src/plugins/types.ts"), "utf8");
    const hostSrc = fs.readFileSync(path.resolve(__dirname, "../src/plugins/host.ts"), "utf8");
    expect(typesSrc).not.toMatch(/http\/middleware/);
    expect(hostSrc).not.toMatch(/http\/middleware/);

    let capturedHost: StudioPluginHostContext | null = null;
    const { server, adminCookie } = await bootFixture({
      async setupBeforeBoot(srv) {
        srv.ctx.pluginHost.register({
          id: "custom.least-priv-probe",
          manifest: StudioPluginManifestSchema.parse({
            id: "custom.least-priv-probe",
            name: "Least Priv Probe",
            description: "Inspects injected host context",
            kind: "tool",
            source: "custom",
          }),
          registerRoutes(app, host) {
            capturedHost = host;
            app.get(
              "/api/plugins/custom.least-priv-probe/check",
              { preHandler: host.auth.requireUserSession() },
              async (req) => {
                host.auth.assertPermission(req.authUser!, "view");
                return { ok: true };
              },
            );
          },
        });
        srv.ctx.pluginHost.syncManifestsToStore();
        await srv.ctx.pluginHost.registerAllRoutes(srv.app, {
          authService: srv.ctx.authService,
          requireUserSession: () => async (req) => {
            const cookie = String(req.headers.cookie ?? "");
            const match = cookie.match(new RegExp(`${srv.ctx.config.cookieName}=([^;]+)`));
            const user = srv.ctx.authService.verifySessionTokenWithMeta(match?.[1] ?? "")?.user;
            if (!user) throw new Error("unauthorized");
            req.authUser = user;
          },
          getProjectMeta: (projectId) => {
            const p = srv.ctx.projectService.getProjectById(projectId);
            return p ? { id: p.id, name: p.name, engineType: p.engineType } : null;
          },
        });
      },
    });
    // Unity preview provider registered directly from createUnityPreviewServerPlugin()
    const unityProvider = server.ctx.pluginHost.getGamePreviewProvider(UNITY_GAME_PREVIEW_PLUGIN_ID);
    expect(unityProvider).toBeDefined();
    expect(unityProvider).toBeInstanceOf(UnityGamePreviewProvider);
    expect(unityProvider?.engineTypes).toContain("unity");

    expect(capturedHost).not.toBeNull();
    const h = capturedHost!;
    expect("db" in h).toBe(false);
    expect("tokenSecret" in h.config).toBe(false);
    expect(typeof h.logger.info).toBe("function");
    expect(typeof h.auth.requireUserSession).toBe("function");
    expect(typeof h.projectAccess.canUserAccessProject).toBe("function");
    expect(typeof h.pluginConfig.getProjectConfig).toBe("function");
    expect(typeof h.previewService.registerProvider).toBe("function");
    expect(typeof h.registerRoutes).toBe("function");
    expect(typeof h.registerWsChannel).toBe("function");
    expect(typeof h.registerCapabilityProvider).toBe("function");

    const shim = h.appCtx as unknown as Record<string, unknown>;
    expect(Object.isFrozen(shim)).toBe(true);
    expect(Object.keys(shim).sort()).toEqual(["authService", "config"]);
    expect("db" in shim).toBe(false);
    expect("tokenSecret" in (shim.config as Record<string, unknown>)).toBe(false);

    const ping = await server.app.inject({
      method: "GET",
      url: "/api/plugins/custom.least-priv-probe/check",
      headers: { cookie: adminCookie },
    });
    expect(ping.statusCode).toBe(200);
    expect(ping.json()).toEqual({ ok: true });
  });

  it("tracks capability provider disposers, serves GamePreviewProvider, and hot-unloads routes/WS/hooks on DELETE /api/plugins/:pluginId", async () => {
    const pluginId = "custom.hot-unload";
    const onUninstall = vi.fn(async () => {});
    const onClose = vi.fn(async () => {});
    const disposeCap = vi.fn(() => {});
    const previewClose = vi.fn(async () => {});
    let resolvedPreviewDir = "";

    const previewProvider: GamePreviewProvider = {
      pluginId,
      engineTypes: ["godot"],
      getStatus: (pid) => ({
        projectId: pid,
        pluginId,
        pluginInstalled: true,
        pluginEnabled: true,
        available: true,
        buildDir: resolvedPreviewDir,
        entryFile: "index.html",
        previewUrl: `/sandbox/projects/${pid}/plugins/${pluginId}/preview/`,
        searchedSubdirs: ["export/web"],
      }),
      resolveServableDir: () => ({
        buildDir: resolvedPreviewDir,
        entryFile: "index.html",
        searchedSubdirs: ["export/web"],
      }),
      close: previewClose,
    };

    const customPlugin = {
      id: pluginId,
      manifest: StudioPluginManifestSchema.parse({
        id: pluginId,
        name: "Hot Unload Test",
        description: "Verifies disposer tracking and hot unload",
        kind: "game_preview",
        source: "custom",
        engineTypes: ["godot"],
        removable: true,
        contributes: { wsChannels: ["live"] },
      }),
      previewProvider,
      imageGenProvider: {
        label: "Hot Unload ImageGen",
        isAvailable: () => true,
      },
      wsChannels: [
        {
          channel: "live",
          onConnect: ({ ws }: { ws: WebSocket }) => {
            ws.send(JSON.stringify({ ok: true }));
          },
        },
      ],
      registerRoutes(app: import("fastify").FastifyInstance, host: StudioPluginHostContext) {
        app.get(`/api/plugins/${pluginId}/ping`, { preHandler: host.auth.requireUserSession() }, async (req) => {
          host.auth.assertPermission(req.authUser!, "view");
          return { alive: true };
        });
      },
      onUninstall,
      close: onClose,
    };

    const { server, previewDir, httpBase, adminCookie, createProject } = await bootFixture({
      listen: true,
      async setupBeforeBoot(srv) {
        srv.ctx.pluginHost.register(customPlugin);
        srv.ctx.pluginHost.syncManifestsToStore();
        srv.ctx.pluginHost.attachWsChannels(srv.wsHub);
        srv.ctx.pluginHost.attachCapabilityProviders({
          registerImageGenProvider: () => disposeCap,
        });
        await srv.ctx.pluginHost.registerAllRoutes(srv.app, {
          authService: srv.ctx.authService,
          requireUserSession: () => async (req) => {
            const cookie = String(req.headers.cookie ?? "");
            const match = cookie.match(new RegExp(`${srv.ctx.config.cookieName}=([^;]+)`));
            const user = srv.ctx.authService.verifySessionTokenWithMeta(match?.[1] ?? "")?.user;
            if (!user) throw new Error("unauthorized");
            req.authUser = user;
          },
          getProjectMeta: (pid) => {
            const p = srv.ctx.projectService.getProjectById(pid);
            return p ? { id: p.id, name: p.name, engineType: p.engineType } : null;
          },
        });
      },
    });
    resolvedPreviewDir = previewDir;
    const projectId = await createProject("hot-unload-proj", "Hot Unload Project", "web");

    expect(server.ctx.pluginHost.getGamePreviewProvider(pluginId)).toBeDefined();

    // Custom plugin route works before DELETE
    const pingBeforeMain = await fetch(`${httpBase}/api/plugins/${pluginId}/ping`, {
      headers: { Cookie: adminCookie },
    });
    expect(pingBeforeMain.status).toBe(200);
    expect(await pingBeforeMain.json()).toEqual({ alive: true });

    // Preview status delegates to GamePreviewProvider
    const statusRes = await fetch(
      `${httpBase}/api/projects/${projectId}/plugins/${pluginId}/preview-status`,
      { headers: { Cookie: adminCookie } },
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { available: boolean; pluginId: string };
    expect(statusJson.available).toBe(true);
    expect(statusJson.pluginId).toBe(pluginId);

    // Sandbox token + GamePreviewProvider asset serving
    const tokRes = await fetch(`${httpBase}/api/projects/${projectId}/plugins/sandbox-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ pluginId, ttlSec: 300 }),
    });
    expect(tokRes.status).toBe(200);
    const { token } = (await tokRes.json()) as { token: string };
    const sandboxRes = await fetch(
      `${httpBase}/sandbox/projects/${projectId}/plugins/${pluginId}/preview/?previewToken=${encodeURIComponent(token)}`,
    );
    expect(sandboxRes.status).toBe(200);
    expect(await sandboxRes.text()).toContain("provider-ok");

    // WS works before DELETE
    const wsBefore = await openWs(
      `${httpBase!.replace("http://", "ws://")}/ws/plugins/${pluginId}/live`,
      { Cookie: adminCookie },
    );
    expect(wsBefore.statusCode).toBe(101);
    wsBefore.ws?.close();

    expect(disposeCap).not.toHaveBeenCalled();

    // DELETE triggers pluginHost.unloadPlugin
    const delRes = await fetch(`${httpBase}/api/plugins/${pluginId}`, {
      method: "DELETE",
      headers: { Cookie: adminCookie },
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, pluginId });

    expect(onUninstall).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(previewClose).toHaveBeenCalledTimes(1);
    expect(disposeCap).toHaveBeenCalledTimes(1);
    expect(server.ctx.pluginHost.getPlugin(pluginId)).toBeUndefined();
    expect(server.ctx.pluginHost.getGamePreviewProvider(pluginId)).toBeUndefined();

    // Custom plugin route returns 410 PLUGIN_UNLOADED after DELETE
    const pingAfterMain = await fetch(`${httpBase}/api/plugins/${pluginId}/ping`, {
      headers: { Cookie: adminCookie },
    });
    expect(pingAfterMain.status).toBe(410);
    expect(((await pingAfterMain.json()) as { error?: string }).error).toBe("PLUGIN_UNLOADED");

    // WS blocked after DELETE
    const wsAfter = await openWs(
      `${httpBase!.replace("http://", "ws://")}/ws/plugins/${pluginId}/live`,
      { Cookie: adminCookie },
    );
    expect([403, 404]).toContain(wsAfter.statusCode);
  });

  it("supports GET/PUT /api/projects/:projectId/plugins/:pluginId/config with auth, schema checks, replace/merge, and semver-aware syncPluginManifests", async () => {
    const { server, adminCookie, createProject, createUser } = await bootFixture();
    const projectId = await createProject("cfg-proj", "Config Project", "unity");
    const viewerCookie = await createUser("cfg_viewer", "viewer", [projectId]);
    const outsiderCookie = await createUser("cfg_outsider", "collaborator", []);

    // Unauthenticated -> 401
    const unauth = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
    });
    expect(unauth.statusCode).toBe(401);

    // Outsider -> 403
    const outsider = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: outsiderCookie },
    });
    expect(outsider.statusCode).toBe(403);

    // Viewer can GET (200) but cannot PUT (403)
    const viewerGet = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: viewerCookie },
    });
    expect(viewerGet.statusCode).toBe(200);
    expect(viewerGet.json()).toMatchObject({
      projectId,
      pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
      config: {},
      updatedAt: null,
    });

    const viewerPut = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: viewerCookie },
      payload: { config: { defaultBuildSubdir: "Build/Out" } },
    });
    expect(viewerPut.statusCode).toBe(403);

    // Unknown plugin -> 404
    const missingPlugin = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/plugins/no.such.plugin/config`,
      headers: { cookie: adminCookie },
    });
    expect(missingPlugin.statusCode).toBe(404);
    expect(missingPlugin.json().error).toBe("PLUGIN_NOT_FOUND");

    // Invalid body -> 400
    const badBody = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: { config: "not-an-object" },
    });
    expect(badBody.statusCode).toBe(400);

    // Schema mismatch (boolean field given number) -> 400
    const badType = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: { config: { autoMountWorkerMcp: 123 } },
    });
    expect(badType.statusCode).toBe(400);

    // Schema mismatch (select option invalid) -> 400
    const badSelect = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: { config: { preferCompression: "lz4-invalid" } },
    });
    expect(badSelect.statusCode).toBe(400);

    // PUT default replace=true
    const put1 = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: {
        config: {
          defaultBuildSubdir: "Builds/Release",
          preferCompression: "brotli",
          autoMountWorkerMcp: false,
        },
      },
    });
    expect(put1.statusCode).toBe(200);
    expect(put1.json().config).toEqual({
      defaultBuildSubdir: "Builds/Release",
      preferCompression: "brotli",
      autoMountWorkerMcp: false,
    });
    expect(typeof put1.json().updatedAt).toBe("number");

    // PUT merge (replace=false) + null deletes key
    const putMerge = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: {
        replace: false,
        config: {
          defaultBuildSubdir: null,
          unityEditorPath: "/Applications/Unity/Unity",
        },
      },
    });
    expect(putMerge.statusCode).toBe(200);
    expect(putMerge.json().config).toEqual({
      preferCompression: "brotli",
      autoMountWorkerMcp: false,
      unityEditorPath: "/Applications/Unity/Unity",
    });

    // PUT replace=true replaces entire map
    const putReplace = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/config`,
      headers: { cookie: adminCookie },
      payload: {
        config: { preferCompression: "gzip" },
      },
    });
    expect(putReplace.statusCode).toBe(200);
    expect(putReplace.json().config).toEqual({ preferCompression: "gzip" });

    // Semver helper unit checks
    expect(compareSemver("2.0.0", "1.5.0")).toBeGreaterThan(0);
    expect(compareSemver("1.5.0", "2.0.0")).toBeLessThan(0);
    expect(compareSemver("2.0.0", "2.0.0")).toBe(0);
    expect(compareSemver("2.0.0-beta.1", "2.0.0")).toBeLessThan(0);
    expect(compareSemver("2.0.0-beta.2", "2.0.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("v2.1.0+build.5", "2.1.0")).toBe(0);

    // Semver-aware syncPluginManifests
    const semverDir = mkTmp("gs-w3-4-semver-", cleanups);
    const db = openDatabase(semverDir);
    runMigrations(db);
    cleanups.push(() => {
      if (db.open) db.close();
    });
    const svc = new StudioPluginService(db);

    const mkManifest = (version: string, description: string) =>
      StudioPluginManifestSchema.parse({
        id: "custom.semver-test",
        name: "Semver Test",
        description,
        version,
        kind: "tool",
        source: "local",
      });

    svc.syncPluginManifests([mkManifest("2.0.0", "v2 desc")]);
    svc.updatePluginState("custom.semver-test", { enabled: false, config: { keep: true, oldKey: 1 } });

    // Downgrade attempt (1.5.0 < 2.0.0) must NOT overwrite manifest_json
    svc.syncPluginManifests([mkManifest("1.5.0", "older desc")]);
    expect(svc.getPlugin("custom.semver-test")?.manifest.version).toBe("2.0.0");
    expect(svc.getPlugin("custom.semver-test")?.manifest.description).toBe("v2 desc");
    expect(svc.getPlugin("custom.semver-test")?.enabled).toBe(false);
    expect(svc.getPlugin("custom.semver-test")?.config).toEqual({ keep: true, oldKey: 1 });

    // Prerelease downgrade attempt (2.0.0-beta.1 < 2.0.0) must NOT overwrite manifest_json
    svc.syncPluginManifests([mkManifest("2.0.0-beta.1", "beta desc")]);
    expect(svc.getPlugin("custom.semver-test")?.manifest.version).toBe("2.0.0");
    expect(svc.getPlugin("custom.semver-test")?.manifest.description).toBe("v2 desc");

    // Upgrade (2.1.0 > 2.0.0) MUST update manifest_json while preserving enabled=false and config
    svc.syncPluginManifests([mkManifest("2.1.0", "v2.1 desc")]);
    expect(svc.getPlugin("custom.semver-test")?.manifest.version).toBe("2.1.0");
    expect(svc.getPlugin("custom.semver-test")?.manifest.description).toBe("v2.1 desc");
    expect(svc.getPlugin("custom.semver-test")?.enabled).toBe(false);

    // Same-version refresh (2.1.0 == 2.1.0) refreshes metadata & sanitizes deprecated keys
    svc.syncPluginManifests([mkManifest("2.1.0", "v2.1 refreshed")], {
      sanitizeConfigKeysByPluginId: { "custom.semver-test": ["oldKey"] },
    });
    expect(svc.getPlugin("custom.semver-test")?.manifest.description).toBe("v2.1 refreshed");
    expect(svc.getPlugin("custom.semver-test")?.config).toEqual({ keep: true });

    // Prerelease -> release upgrade works (1.0.0-alpha.1 -> 1.0.0)
    svc.syncPluginManifests([
      StudioPluginManifestSchema.parse({
        id: "custom.pre-to-rel",
        name: "PreToRel",
        description: "alpha",
        version: "1.0.0-alpha.1",
        kind: "tool",
        source: "local",
      }),
    ]);
    svc.syncPluginManifests([
      StudioPluginManifestSchema.parse({
        id: "custom.pre-to-rel",
        name: "PreToRel",
        description: "ga",
        version: "1.0.0",
        kind: "tool",
        source: "local",
      }),
    ]);
    expect(svc.getPlugin("custom.pre-to-rel")?.manifest.version).toBe("1.0.0");
    expect(svc.getPlugin("custom.pre-to-rel")?.manifest.description).toBe("ga");
  });

  it("isolates shared Bot pause and empty-turn auto-pause per project using member_project_runtime_state with legacy fallback", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, createProject } = await bootFixture({ botDriver: fakeBot });
    const projectA = await createProject("pause-proj-a", "Pause Project A", "web");
    const projectB = await createProject("pause-proj-b", "Pause Project B", "web");

    const createSharedBot = async (slug: string, displayName: string) => {
      const createRes = await server.app.inject({
        method: "POST",
        url: "/api/org/studio-members",
        headers: { cookie: adminCookie },
        payload: {
          kind: "bot",
          displayName,
          slug,
          studioShared: true,
          behaviorProfile: "specialist",
          charterMd: "Shared bot for pause isolation tests.",
          initialProjectId: projectA,
          initialOrgRole: "lead",
          initialTitle: "Shared Lead",
          initialPermissions: { message: true, edit_items: true, dispatch: true },
        },
      });
      expect(createRes.statusCode).toBe(201);
      const memberId = createRes.json().member.memberId as string;

      const attachRes = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectB}/org/members/attach`,
        headers: { cookie: adminCookie },
        payload: {
          memberId,
          orgRole: "lead",
          title: "Shared Lead B",
          permissions: { message: true, edit_items: true, dispatch: true },
        },
      });
      expect(attachRes.statusCode).toBe(201);
      return memberId;
    };

    const botId = await createSharedBot("shared-pause-bot-1", "Shared Pause Bot 1");

    // 1. Manual pause in Project A MUST NOT pause Project B or global bot_profiles
    const pauseARes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${botId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: true, reason: "maintenance_A" },
    });
    expect(pauseARes.statusCode).toBe(200);
    expect(pauseARes.json().ok).toBe(true);
    expect(pauseARes.json().profile.isPaused).toBe(true);
    expect(pauseARes.json().runtimeState).toMatchObject({
      projectId: projectA,
      memberId: botId,
      isPaused: true,
      pausedReason: "maintenance_A",
      source: "project_runtime_state",
    });

    const rowA = server.db
      .prepare("SELECT * FROM member_project_runtime_state WHERE project_id = ? AND member_id = ?")
      .get(projectA, botId) as { is_paused: number; paused_reason: string | null } | undefined;
    const rowB = server.db
      .prepare("SELECT * FROM member_project_runtime_state WHERE project_id = ? AND member_id = ?")
      .get(projectB, botId) as { is_paused: number } | undefined;
    const legacyRow = server.db
      .prepare("SELECT is_paused FROM bot_profiles WHERE member_id = ?")
      .get(botId) as { is_paused: number };
    expect(rowA?.is_paused).toBe(1);
    expect(rowA?.paused_reason).toBe("maintenance_A");
    expect(rowB).toBeUndefined();
    expect(legacyRow.is_paused).toBe(0);

    const turnA = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: botId,
      triggerKind: "manual",
      idempotencyKey: "pause-a-1",
    });
    expect(turnA.held).toBe(true);
    expect(turnA.turn.heldReason).toBe("bot_paused");

    const turnB = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectB,
      memberId: botId,
      triggerKind: "manual",
      idempotencyKey: "pause-b-1",
    });
    expect(turnB.held).toBe(false);
    expect(turnB.turn.status).toBe("queued");

    // Resume in Project A clears pause & resets consecutive_empty_turns
    const resumeARes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${botId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });
    expect(resumeARes.statusCode).toBe(200);
    expect(resumeARes.json().profile.isPaused).toBe(false);
    expect(resumeARes.json().runtimeState.isPaused).toBe(false);
    expect(resumeARes.json().runtimeState.consecutiveEmptyTurns).toBe(0);

    const turnA2 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: botId,
      triggerKind: "manual",
      idempotencyKey: "pause-a-2",
    });
    expect(turnA2.held).toBe(false);

    // 2. Empty-turn auto-pause in Project A MUST NOT pause Project B
    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: { maxConsecutiveEmptyTurns: 2, maxTurnsPerBotPerHour: 30, defaultBotDailyUsd: 100 },
      },
    });
    const s1 = server.ctx.botTurnRunner.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );
    expect(s1).toEqual({ autoPaused: false, streak: 1 });
    const s2 = server.ctx.botTurnRunner.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );
    expect(s2).toEqual({ autoPaused: true, streak: 2 });

    const autoHoldA = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: botId,
      triggerKind: "manual",
      idempotencyKey: "auto-a-1",
    });
    expect(autoHoldA.held).toBe(true);
    expect(autoHoldA.turn.heldReason).toBe("bot_paused");

    const autoAllowB = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectB,
      memberId: botId,
      triggerKind: "manual",
      idempotencyKey: "auto-b-1",
    });
    expect(autoAllowB.held).toBe(false);

    const actedB = server.ctx.botTurnRunner.recordTurnCompletionAndCheckEmptyStreak(
      projectB,
      botId,
      "acted",
    );
    expect(actedB).toEqual({ autoPaused: false, streak: 0 });
    const stateA = server.ctx.botTurnRunner.getBotProjectRuntimeState(projectA, botId);
    const stateB = server.ctx.botTurnRunner.getBotProjectRuntimeState(projectB, botId);
    expect(stateA.isPaused).toBe(true);
    expect(stateA.pausedReason).toBe("consecutive_empty_turns");
    expect(stateA.consecutiveEmptyTurns).toBe(2);
    expect(stateB.isPaused).toBe(false);
    expect(stateB.consecutiveEmptyTurns).toBe(0);
    expect(typeof stateB.lastTurnAt).toBe("number");

    // 3. Legacy bot_profiles.is_paused fallback + selective unpause migration
    const legacyBotId = await createSharedBot("shared-legacy-bot-2", "Shared Legacy Bot 2");
    server.db
      .prepare("UPDATE bot_profiles SET is_paused = 1, paused_reason = 'legacy_global' WHERE member_id = ?")
      .run(legacyBotId);

    const legacyHoldA = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: legacyBotId,
      triggerKind: "manual",
      idempotencyKey: "legacy-a-1",
    });
    const legacyHoldB = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectB,
      memberId: legacyBotId,
      triggerKind: "manual",
      idempotencyKey: "legacy-b-1",
    });
    expect(legacyHoldA.held).toBe(true);
    expect(legacyHoldA.turn.heldReason).toBe("bot_paused");
    expect(legacyHoldB.held).toBe(true);
    expect(legacyHoldB.turn.heldReason).toBe("bot_paused");

    // Unpause ONLY in Project B -> Project B runs, Project A stays paused via migrated row
    const unpauseLegacyB = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB}/members/${legacyBotId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });
    expect(unpauseLegacyB.statusCode).toBe(200);
    expect(unpauseLegacyB.json().runtimeState.isPaused).toBe(false);

    const afterUnpauseB = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectB,
      memberId: legacyBotId,
      triggerKind: "manual",
      idempotencyKey: "legacy-b-2",
    });
    const afterUnpauseA = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: legacyBotId,
      triggerKind: "manual",
      idempotencyKey: "legacy-a-2",
    });
    expect(afterUnpauseB.held).toBe(false);
    expect(afterUnpauseA.held).toBe(true);
    expect(afterUnpauseA.turn.heldReason).toBe("bot_paused");
  });
});
