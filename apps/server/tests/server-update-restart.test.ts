import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer, loadServerConfig } from "../src/index.js";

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
});
