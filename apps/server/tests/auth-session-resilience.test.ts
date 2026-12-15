import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Server Session Sliding TTL & Stale-Cookie Fallback (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function setupServer(extraEnv: Record<string, string> = {}) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-auth-resilience-"));
    const dataDir = path.join(tmpRoot, "data");
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: `secret-${crypto.randomBytes(8).toString("hex")}`,
      ...extraEnv,
    });
    return { tmpRoot, dataDir, config };
  }

  it("raises default sessionTtlSec to 30 days (2592000s) when unset", () => {
    const cfg = loadServerConfig({ STUDIO_DATA_DIR: TEMP_BASE });
    expect(cfg.sessionTtlSec).toBe(30 * 24 * 3600);
  });

  it("renews active session TTL and refreshes cookie when remaining lifetime is below 50%, without churning fresh sessions", async () => {
    const { tmpRoot, config } = setupServer({ STUDIO_SESSION_TTL_SEC: "100" });
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "test-password-123",
        clientMode: "app",
      }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toContain("studio_session=");

    // Fresh session (> 50% remaining): should NOT send a redundant Set-Cookie renewal header
    const freshMe = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(freshMe.status).toBe(200);
    expect(freshMe.headers.get("set-cookie")).toBeNull();

    // Backdate remaining lifetime to 20s (< 50% of 100s TTL)
    const beforeNow = Date.now();
    server.db
      .prepare("UPDATE sessions SET expires_at = ?")
      .run(beforeNow + 20_000);

    const renewedMe = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(renewedMe.status).toBe(200);
    const setCookieHeader = renewedMe.headers.get("set-cookie");
    expect(setCookieHeader).toBeTruthy();
    expect(setCookieHeader).toContain("studio_session=");

    const dbRow = server.db
      .prepare("SELECT expires_at FROM sessions ORDER BY created_at DESC LIMIT 1")
      .get() as { expires_at: number };
    expect(dbRow.expires_at).toBeGreaterThan(Date.now() + 80_000);
  });

  it("falls back to valid Authorization Bearer token when Cookie carries an expired or revoked token", async () => {
    const { tmpRoot, config } = setupServer({ STUDIO_SESSION_TTL_SEC: "600" });
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "test-password-123",
        clientMode: "app",
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { sessionToken?: string };
    const bearerToken = loginJson.sessionToken ?? "";
    expect(bearerToken.length).toBeGreaterThan(10);

    // Send a stale/invalid Cookie alongside a valid Bearer token
    const meRes = await fetch(`${httpBase}/api/auth/me`, {
      headers: {
        Cookie: "studio_session=stale-expired-cookie-token",
        Authorization: `Bearer ${bearerToken}`,
      },
    });
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as { user: { username: string } };
    expect(meJson.user.username).toBe("admin");
  });

  it("rejects truly expired sessions with 401 and deletes the expired DB row", async () => {
    const { tmpRoot, config } = setupServer({ STUDIO_SESSION_TTL_SEC: "600" });
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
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

    server.db.prepare("UPDATE sessions SET expires_at = ?").run(Date.now() - 5000);

    const expiredRes = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(expiredRes.status).toBe(401);
    const countRow = server.db
      .prepare("SELECT COUNT(*) AS c FROM sessions")
      .get() as { c: number };
    expect(countRow.c).toBe(0);
  });
});
