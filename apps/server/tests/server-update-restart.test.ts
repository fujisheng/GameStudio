import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerToWebEventSchema } from "@gamestudio/protocol";
import {
  buildServer,
  detectSupervisedRestartMode,
  loadServerConfig,
} from "../src/index.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

describe("Server Update Restart API & Healthz Freshness Signals (TDD)", () => {
  it("protects POST /api/updates/restart-server with governance_manage and invokes injected graceful restart hook", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-srv-restart-"));
    const webDistDir = path.join(tmpDir, "web-dist");
    fs.mkdirSync(webDistDir, { recursive: true });
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html>ok</html>");
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-srv-01", appVersion: "0.4.15" }),
    );

    const restartSpy = vi.fn(async () => ({
      mode: "daemon_restart" as const,
      message: "服务端正在重启，请稍候数秒自动重连",
    }));

    const config = loadServerConfig({
      STUDIO_DATA_DIR: path.join(tmpDir, "data"),
      STUDIO_PORT: "0",
      STUDIO_WEB_DIST_DIR: webDistDir,
      STUDIO_ADMIN_PASSWORD: "admin-secret-password",
      STUDIO_LAN_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      enableStartupWarmup: false,
      onRequestServerRestart: restartSpy,
    });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    // Unauthenticated request rejected
    const unauth = await server.app.inject({
      method: "POST",
      url: "/api/updates/restart-server",
    });
    expect(unauth.statusCode).toBe(401);
    expect(restartSpy).not.toHaveBeenCalled();

    // Login as admin (has governance_manage)
    const loginRes = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "admin",
        password: "admin-secret-password",
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = loginRes.headers["set-cookie"]?.toString().split(";")[0] ?? "";
    expect(cookie).toBeTruthy();

    // Healthz exposes version & build metadata for desktop/mobile/web freshness checks
    const healthRes = await server.app.inject({
      method: "GET",
      url: "/healthz",
    });
    expect(healthRes.statusCode).toBe(200);
    const healthJson = healthRes.json() as Record<string, unknown>;
    expect(healthJson.status).toBe("ok");
    expect(typeof healthJson.serverVersion).toBe("string");
    expect(healthJson.webBuildId).toBe("build-srv-01");
    expect(typeof healthJson.serverCodeStale).toBe("boolean");
    expect(typeof healthJson.pendingMigrationsCount).toBe("number");

    // Admin triggers controlled server restart
    const restartRes = await server.app.inject({
      method: "POST",
      url: "/api/updates/restart-server",
      headers: { cookie },
      payload: { reason: "apply_update" },
    });
    expect(restartRes.statusCode).toBe(200);
    const restartJson = restartRes.json() as Record<string, unknown>;
    expect(restartJson.ok).toBe(true);
    expect(restartJson.mode).toBe("daemon_restart");
    expect(restartSpy).toHaveBeenCalledTimes(1);
  });

  it("broadcasts server.restarting over /ws/client with active task continuity summary and exposes continuity on /healthz", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-srv-restart-ws-"));
    const webDistDir = path.join(tmpDir, "web-dist");
    fs.mkdirSync(webDistDir, { recursive: true });
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html>v1</html>");
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-v1", appVersion: "0.4.18" }),
    );

    const restartSpy = vi.fn(async () => ({
      mode: "self_respawn" as const,
      message: "服务端正在平滑重启以加载最新版本，请稍候数秒自动重连",
    }));

    const config = loadServerConfig({
      STUDIO_DATA_DIR: path.join(tmpDir, "data"),
      STUDIO_PORT: "0",
      STUDIO_HOST: "127.0.0.1",
      STUDIO_WEB_DIST_DIR: webDistDir,
      STUDIO_ADMIN_PASSWORD: "admin-secret-password",
      STUDIO_LAN_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      enableStartupWarmup: false,
      onRequestServerRestart: restartSpy,
    });
    const listenUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${listenUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "admin-secret-password",
        clientMode: "app",
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { sessionToken: string };
    expect(loginJson.sessionToken).toBeTruthy();

    // Create a project and seed one running + one queued ticket in SQLite
    const projRes = await fetch(`${listenUrl}/api/dispatch/projects`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginJson.sessionToken}`,
      },
      body: JSON.stringify({
        name: "Restart Broadcast Game",
        idea: "Verify server.restarting broadcast",
        engineType: "web",
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const projJson = (await projRes.json()) as { project: { id: string } };
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, role_label, provider_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-run-1",
        projJson.project.id,
        "Active Worker",
        "Build combat",
        "running",
        "开发",
        "codex",
        now,
        now,
      );
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, role_label, provider_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-q-1",
        projJson.project.id,
        "Queued Worker",
        "Build audio",
        "queued",
        "开发",
        "codex",
        now,
        now,
      );

    // /healthz reports continuity summary
    const hzRes = await fetch(`${listenUrl}/healthz`);
    expect(hzRes.status).toBe(200);
    const hzJson = (await hzRes.json()) as {
      continuity?: {
        activeTasksCount: number;
        runningWorkersCount: number;
        queuedTicketsCount: number;
        mergingTicketsCount: number;
        willAutoResume: boolean;
      };
    };
    expect(hzJson.continuity).toEqual({
      activeTasksCount: 2,
      runningWorkersCount: 1,
      queuedTicketsCount: 1,
      mergingTicketsCount: 0,
      willAutoResume: true,
    });

    // Connect a real /ws/client subscriber
    const wsUrl =
      listenUrl.replace(/^http:/, "ws:") +
      `/ws/client?token=${encodeURIComponent(loginJson.sessionToken)}`;
    const receivedEvents: unknown[] = [];
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (raw) => {
      receivedEvents.push(JSON.parse(String(raw)));
    });
    cleanups.push(async () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    });

    // Trigger restart -> client receives server.restarting event + HTTP returns continuity
    const restartRes = await fetch(`${listenUrl}/api/updates/restart-server`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginJson.sessionToken}`,
      },
      body: JSON.stringify({ reason: "manual_server_update" }),
    });
    expect(restartRes.status).toBe(200);
    const restartJson = (await restartRes.json()) as {
      ok: boolean;
      mode: string;
      serverStartedAt: number;
      continuity: {
        activeTasksCount: number;
        runningWorkersCount: number;
        queuedTicketsCount: number;
        mergingTicketsCount: number;
        willAutoResume: boolean;
      };
    };
    expect(restartJson.ok).toBe(true);
    expect(typeof restartJson.serverStartedAt).toBe("number");
    expect(restartJson.continuity).toEqual({
      activeTasksCount: 2,
      runningWorkersCount: 1,
      queuedTicketsCount: 1,
      mergingTicketsCount: 0,
      willAutoResume: true,
    });

    await new Promise((r) => setTimeout(r, 80));
    const restartingEv = receivedEvents.find(
      (ev) =>
        ev &&
        typeof ev === "object" &&
        (ev as { type?: string }).type === "server.restarting",
    );
    expect(restartingEv).toBeDefined();
    const parsed = ServerToWebEventSchema.safeParse(restartingEv);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.type === "server.restarting") {
      expect(parsed.data.reason).toBe("manual_server_update");
      expect(parsed.data.mode).toBe("self_respawn");
      expect(parsed.data.activeTasksCount).toBe(2);
      expect(parsed.data.runningWorkersCount).toBe(1);
      expect(parsed.data.queuedTicketsCount).toBe(1);
      expect(parsed.data.willAutoResume).toBe(true);
    }
  });

  it("serves newly rebuilt client static assets without restarting the server when only webDistDir changes", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-client-only-update-"));
    const webDistDir = path.join(tmpDir, "web-dist");
    fs.mkdirSync(webDistDir, { recursive: true });
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html>client-v1</html>");
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-client-v1", appVersion: "0.4.18" }),
    );

    const config = loadServerConfig({
      STUDIO_DATA_DIR: path.join(tmpDir, "data"),
      STUDIO_PORT: "0",
      STUDIO_WEB_DIST_DIR: webDistDir,
      STUDIO_ADMIN_PASSWORD: "admin-secret-password",
      STUDIO_LAN_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, { enableStartupWarmup: false });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const firstIndex = await server.app.inject({ method: "GET", url: "/" });
    expect(firstIndex.statusCode).toBe(200);
    expect(firstIndex.body).toBe("<html>client-v1</html>");

    // Simulate client-only rebuild replacing the dist directory completely (rm -rf && mkdir)
    fs.rmSync(webDistDir, { recursive: true, force: true });
    fs.mkdirSync(webDistDir, { recursive: true });
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html>client-v2</html>");
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-client-v2", appVersion: "0.4.18" }),
    );

    // Without restarting server: /healthz reflects new webBuildId while serverCodeStale remains false,
    // and GET / immediately serves the rebuilt index.html
    const hz = await server.app.inject({ method: "GET", url: "/healthz" });
    expect(hz.statusCode).toBe(200);
    const hzJson = hz.json() as Record<string, unknown>;
    expect(hzJson.webBuildId).toBe("build-client-v2");
    expect(hzJson.loadedWebBuildId).toBe("build-client-v1");
    expect(hzJson.serverCodeStale).toBe(false);

    const secondIndex = await server.app.inject({ method: "GET", url: "/" });
    expect(secondIndex.statusCode).toBe(200);
    expect(secondIndex.body).toBe("<html>client-v2</html>");
  });

  it("detects daemon_restart only when directly supervised (ppid=1 for launchd or explicit STUDIO_SUPERVISED=1)", () => {
    // Inherited XPC_SERVICE_NAME from an ancestor process (ppid != 1) must NOT misclassify as daemon_restart
    expect(
      detectSupervisedRestartMode(
        { XPC_SERVICE_NAME: "com.gamestudio.server" },
        86418,
      ),
    ).toBe(false);

    // Direct launchd child (ppid === 1) with XPC_SERVICE_NAME IS supervised
    expect(
      detectSupervisedRestartMode(
        { XPC_SERVICE_NAME: "com.gamestudio.server" },
        1,
      ),
    ).toBe(true);

    // Explicit STUDIO_SUPERVISED=1 (e.g. LaunchAgent plist or Docker supervisor) IS supervised unless ppid check overridden by STUDIO_SUPERVISED=0
    expect(
      detectSupervisedRestartMode({ STUDIO_SUPERVISED: "1" }, 1),
    ).toBe(true);
    expect(
      detectSupervisedRestartMode(
        { STUDIO_SUPERVISED: "0", XPC_SERVICE_NAME: "com.gamestudio.server" },
        1,
      ),
    ).toBe(false);
  });
});
