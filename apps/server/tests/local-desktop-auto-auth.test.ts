import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import {
  DEFAULT_LOCAL_DESKTOP_MAX_RETAINED,
  LOCAL_DESKTOP_AUTO_USER_AGENT,
  LOCAL_DESKTOP_PROBE_USER_AGENT,
} from "../src/auth/auth-service.js";
import { loadServerConfig } from "../src/config.js";
import {
  RelayTunnelClient,
  isBlockedRelayLocalPath,
} from "../src/relay/relay-tunnel-client.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function parseListenPort(listenUrl: string): number {
  return Number(new URL(listenUrl).port);
}

function readSecretPayload(filePath: string): {
  schemaVersion: number;
  pid: number;
  port: number;
  serverStartedAt: number;
  secret: string;
} {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as {
    schemaVersion: number;
    pid: number;
    port: number;
    serverStartedAt: number;
    secret: string;
  };
}

describe("Local desktop auto-auth secret handshake & relay hard block (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  const savedEnv = new Map<string, string | undefined>();

  function setEnv(key: string, value: string | undefined) {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key]);
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
    for (const [k, v] of savedEnv.entries()) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    savedEnv.clear();
  });

  function setupTempServer(extraEnv: Record<string, string> = {}) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-local-auto-auth-"));
    const dataDir = path.join(tmpRoot, "data");
    const adminPassword = "initial-admin-password-123";
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: adminPassword,
      STUDIO_TOKEN_SECRET: `secret-${crypto.randomBytes(8).toString("hex")}`,
      ...extraEnv,
    });
    return { tmpRoot, dataDir, adminPassword, config };
  }

  async function startTestServer(extraEnv: Record<string, string> = {}) {
    const setup = setupTempServer(extraEnv);
    const server = await buildServer(setup.config, { runtimeDriver: new FakeAcpDriver() });
    const listenUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const port = parseListenPort(listenUrl);
    let closed = false;
    cleanups.push(async () => {
      if (!closed) {
        closed = true;
        await server.close();
      }
      fs.rmSync(setup.tmpRoot, { recursive: true, force: true });
    });
    return {
      ...setup,
      server,
      listenUrl,
      port,
      closeServer: async () => {
        if (!closed) {
          closed = true;
          await server.close();
        }
      },
    };
  }

  it("writes 0o600 primary and mirror secret files on listen and cleans them up on close only when pid matches", async () => {
    const mirrorDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-local-auth-mirror-"));
    cleanups.push(async () => {
      fs.rmSync(mirrorDir, { recursive: true, force: true });
    });
    setEnv("STUDIO_LOCAL_AUTH_DIR", mirrorDir);

    const t1 = await startTestServer();
    const primaryFile = path.join(t1.dataDir, "run", `local-desktop-auth-${t1.port}.json`);
    const mirrorFile = path.join(mirrorDir, `local-desktop-auth-${t1.port}.json`);

    expect(fs.existsSync(primaryFile)).toBe(true);
    expect(fs.existsSync(mirrorFile)).toBe(true);

    const primaryPayload = readSecretPayload(primaryFile);
    const mirrorPayload = readSecretPayload(mirrorFile);
    expect(primaryPayload.schemaVersion).toBe(1);
    expect(primaryPayload.pid).toBe(process.pid);
    expect(primaryPayload.port).toBe(t1.port);
    expect(primaryPayload.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(mirrorPayload).toEqual(primaryPayload);

    if (process.platform !== "win32") {
      expect(fs.statSync(primaryFile).mode & 0o777).toBe(0o600);
      expect(fs.statSync(mirrorFile).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(primaryFile)).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.dirname(mirrorFile)).mode & 0o777).toBe(0o700);
    }

    await t1.closeServer();
    expect(fs.existsSync(primaryFile)).toBe(false);
    expect(fs.existsSync(mirrorFile)).toBe(false);

    // Overwritten PID simulating a newer process must NOT be deleted on old server close
    const t2 = await startTestServer();
    const primaryFile2 = path.join(t2.dataDir, "run", `local-desktop-auth-${t2.port}.json`);
    const mirrorFile2 = path.join(mirrorDir, `local-desktop-auth-${t2.port}.json`);
    const newerPayload = {
      ...readSecretPayload(primaryFile2),
      pid: process.pid + 10000,
    };
    fs.writeFileSync(primaryFile2, JSON.stringify(newerPayload), { mode: 0o600 });
    fs.writeFileSync(mirrorFile2, JSON.stringify(newerPayload), { mode: 0o600 });

    await t2.closeServer();
    expect(fs.existsSync(primaryFile2)).toBe(true);
    expect(fs.existsSync(mirrorFile2)).toBe(true);
  });

  it("bootstraps local owner session (including renamed admin), exposes sessionKind on /api/auth/me, and protects /api/projects", async () => {
    const t = await startTestServer();
    const secretFile = path.join(t.dataDir, "run", `local-desktop-auth-${t.port}.json`);
    const { secret } = readSecretPayload(secretFile);

    // Rename default admin account to verify resolvePrimaryLocalOwner() does not depend on 'admin' username
    const adminRow = t.server.db
      .prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1")
      .get() as { id: string };
    t.server.ctx.authService.updateOwnProfile(adminRow.id, { username: "Fujisheng" });

    const res = await fetch(`${t.listenUrl}/api/auth/local-desktop-bootstrap`, {
      method: "POST",
      headers: {
        "X-GameStudio-Local-Bootstrap-Secret": secret,
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      user: { id: string; username: string; role: string };
      memberId: string;
      producerMemberId: string;
      sessionToken: string;
      authMode: string;
      sessionKind: string;
    };
    expect(body.user.id).toBe(adminRow.id);
    expect(body.user.username).toBe("Fujisheng");
    expect(body.memberId).toBeTruthy();
    expect(body.producerMemberId).toBeTruthy();
    expect(body.sessionToken.length).toBeGreaterThanOrEqual(32);
    expect(body.authMode).toBe("local_desktop_auto");
    expect(body.sessionKind).toBe("local_desktop_auto");

    const meRes = await fetch(`${t.listenUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${body.sessionToken}` },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { user: { username: string }; sessionKind: string };
    expect(meBody.user.username).toBe("Fujisheng");
    expect(meBody.sessionKind).toBe("local_desktop_auto");

    const projectsRes = await fetch(`${t.listenUrl}/api/projects`, {
      headers: { Authorization: `Bearer ${body.sessionToken}` },
    });
    expect(projectsRes.status).toBe(200);

    // Standard login reports sessionKind: "standard"
    const loginRes = await fetch(`${t.listenUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Fujisheng",
        password: t.adminPassword,
        clientMode: "app",
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { sessionToken: string };
    const stdMeRes = await fetch(`${t.listenUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginBody.sessionToken}` },
    });
    expect(stdMeRes.status).toBe(200);
    const stdMeBody = (await stdMeRes.json()) as { sessionKind: string };
    expect(stdMeBody.sessionKind).toBe("standard");
  });

  it("enforces secret, loopback, Origin, Sec-Fetch-Site, relay headers, CORS, disabled flag, and rate limit", async () => {
    const t = await startTestServer();
    const secretFile = path.join(t.dataDir, "run", `local-desktop-auth-${t.port}.json`);
    const { secret } = readSecretPayload(secretFile);

    // Missing secret -> 401
    const missingRes = await t.server.app.inject({
      method: "POST",
      url: "/api/auth/local-desktop-bootstrap",
      remoteAddress: "127.0.0.1",
    });
    expect(missingRes.statusCode).toBe(401);
    expect(missingRes.json().code).toBe("LOCAL_AUTO_AUTH_INVALID_SECRET");

    // Wrong secret -> 401
    const wrongRes = await t.server.app.inject({
      method: "POST",
      url: "/api/auth/local-desktop-bootstrap",
      remoteAddress: "127.0.0.1",
      headers: {
        "x-gamestudio-local-bootstrap-secret": "0".repeat(64),
      },
    });
    expect(wrongRes.statusCode).toBe(401);
    expect(wrongRes.json().code).toBe("LOCAL_AUTO_AUTH_INVALID_SECRET");

    // Non-loopback remoteAddress -> 403
    const remoteRes = await t.server.app.inject({
      method: "POST",
      url: "/api/auth/local-desktop-bootstrap",
      remoteAddress: "192.168.1.50",
      headers: {
        "x-gamestudio-local-bootstrap-secret": secret,
      },
    });
    expect(remoteRes.statusCode).toBe(403);
    expect(remoteRes.json().code).toBe("LOCAL_AUTO_AUTH_FORBIDDEN");

    // Origin headers -> 403
    for (const origin of [
      "https://evil.com",
      `http://127.0.0.1:${t.port}`,
      "gamestudio://localhost",
    ]) {
      const originRes = await t.server.app.inject({
        method: "POST",
        url: "/api/auth/local-desktop-bootstrap",
        remoteAddress: "127.0.0.1",
        headers: {
          origin,
          "x-gamestudio-local-bootstrap-secret": secret,
        },
      });
      expect(originRes.statusCode).toBe(403);
      expect(originRes.json().code).toBe("LOCAL_AUTO_AUTH_FORBIDDEN");
    }

    // Sec-Fetch-Site headers -> 403
    for (const sfs of ["same-origin", "cross-site", "none"]) {
      const sfsRes = await t.server.app.inject({
        method: "POST",
        url: "/api/auth/local-desktop-bootstrap",
        remoteAddress: "127.0.0.1",
        headers: {
          "sec-fetch-site": sfs,
          "x-gamestudio-local-bootstrap-secret": secret,
        },
      });
      expect(sfsRes.statusCode).toBe(403);
      expect(sfsRes.json().code).toBe("LOCAL_AUTO_AUTH_FORBIDDEN");
    }

    // Relay headers -> 403
    for (const relayHeaders of [
      { "x-gamestudio-via-relay": "1" },
      { "x-relay-token": "some-relay-token" },
    ]) {
      const relayRes = await t.server.app.inject({
        method: "POST",
        url: "/api/auth/local-desktop-bootstrap",
        remoteAddress: "127.0.0.1",
        headers: {
          ...relayHeaders,
          "x-gamestudio-local-bootstrap-secret": secret,
        },
      });
      expect(relayRes.statusCode).toBe(403);
      expect(relayRes.json().code).toBe("LOCAL_AUTO_AUTH_FORBIDDEN");
    }

    // CORS preflight must NOT allow X-GameStudio-Local-Bootstrap-Secret
    const optionsRes = await t.server.app.inject({
      method: "OPTIONS",
      url: "/api/auth/local-desktop-bootstrap",
      headers: {
        origin: `http://127.0.0.1:${t.port}`,
        "access-control-request-method": "POST",
        "access-control-request-headers": "X-GameStudio-Local-Bootstrap-Secret",
      },
    });
    const allowHeaders = String(
      optionsRes.headers["access-control-allow-headers"] ?? "",
    ).toLowerCase();
    expect(allowHeaders).not.toContain("x-gamestudio-local-bootstrap-secret");

    // Rate limit (>15 calls within window -> 429)
    let saw429 = false;
    for (let i = 0; i < 20; i += 1) {
      const rlRes = await t.server.app.inject({
        method: "POST",
        url: "/api/auth/local-desktop-bootstrap",
        remoteAddress: "127.0.0.1",
        headers: {
          "x-gamestudio-local-bootstrap-secret": secret,
        },
      });
      if (rlRes.statusCode === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);

    // Disabled via STUDIO_LOCAL_AUTO_AUTH=0 / false -> 403 and no secret file
    for (const disabledVal of ["0", "false"]) {
      setEnv("STUDIO_LOCAL_AUTO_AUTH", disabledVal);
      const tDisabled = await startTestServer();
      const disabledFile = path.join(
        tDisabled.dataDir,
        "run",
        `local-desktop-auth-${tDisabled.port}.json`,
      );
      expect(fs.existsSync(disabledFile)).toBe(false);
      const disabledRes = await fetch(`${tDisabled.listenUrl}/api/auth/local-desktop-bootstrap`, {
        method: "POST",
        headers: { "X-GameStudio-Local-Bootstrap-Secret": secret },
      });
      expect(disabledRes.status).toBe(403);
      const disabledBody = (await disabledRes.json()) as { code: string };
      expect(disabledBody.code).toBe("LOCAL_AUTO_AUTH_DISABLED");
    }
  });

  it("blocks local-desktop-bootstrap in RelayTunnelClient, strips forged secret header, and injects x-gamestudio-via-relay", async () => {
    expect(isBlockedRelayLocalPath("/api/auth/local-desktop-bootstrap")).toBe(true);
    expect(isBlockedRelayLocalPath("/api/auth/local-desktop-bootstrap?foo=1")).toBe(true);
    expect(isBlockedRelayLocalPath("/API/AUTH/LOCAL-DESKTOP-BOOTSTRAP/")).toBe(true);
    expect(isBlockedRelayLocalPath("//api/auth//local-desktop-bootstrap")).toBe(true);
    expect(isBlockedRelayLocalPath("/api/auth/%6cocal-desktop-bootstrap")).toBe(true);
    expect(isBlockedRelayLocalPath("/api/foo/../auth/local-desktop-bootstrap")).toBe(true);
    expect(isBlockedRelayLocalPath("/api/auth/login")).toBe(false);
    expect(isBlockedRelayLocalPath("/api/auth/me")).toBe(false);
    expect(isBlockedRelayLocalPath("/healthz")).toBe(false);

    let localHitCount = 0;
    let lastLocalHeaders: http.IncomingHttpHeaders = {};
    const stubServer = http.createServer((req, res) => {
      localHitCount += 1;
      lastLocalHeaders = req.headers;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () => new Promise<void>((resolve) => stubServer.close(() => resolve())),
    );
    const localPort = (stubServer.address() as { port: number }).port;

    const sent: Array<Record<string, unknown>> = [];
    const client = new RelayTunnelClient({
      resolveLocalPort: () => localPort,
      getRelayConfig: () => ({
        relayUrl: "ws://127.0.0.1:1",
        instanceId: "inst-test",
        instanceToken: "tok-test",
        enabled: true,
      }),
    });
    (client as unknown as { sendMessage: (m: Record<string, unknown>) => void }).sendMessage = (
      m,
    ) => {
      sent.push(m);
    };

    const handleMsg = (
      client as unknown as { handleRelayMessage: (m: Record<string, unknown>) => void }
    ).handleRelayMessage.bind(client);

    // Blocked bootstrap path must return 403 directly without hitting local server
    handleMsg({
      type: "http.request.start",
      reqId: "req-blocked",
      method: "POST",
      path: "/api/auth/%6cocal-desktop-bootstrap?x=1",
      headers: {
        "x-gamestudio-local-bootstrap-secret": "a".repeat(64),
      },
    });
    expect(localHitCount).toBe(0);
    const startMsg = sent.find((m) => m.type === "http.response.start" && m.reqId === "req-blocked");
    expect(startMsg?.statusCode).toBe(403);
    const chunkMsg = sent.find((m) => m.type === "http.response.chunk" && m.reqId === "req-blocked");
    const chunkText = Buffer.from(String(chunkMsg?.dataBase64 ?? ""), "base64").toString("utf8");
    expect(JSON.parse(chunkText).code).toBe("LOCAL_AUTO_AUTH_FORBIDDEN");
    expect(sent.some((m) => m.type === "http.response.end" && m.reqId === "req-blocked")).toBe(
      true,
    );

    // Normal path must strip forged secret header and inject x-gamestudio-via-relay: "1"
    handleMsg({
      type: "http.request.start",
      reqId: "req-allowed",
      method: "GET",
      path: "/api/auth/me",
      headers: {
        "X-GameStudio-Local-Bootstrap-Secret": "f".repeat(64),
        "x-gamestudio-via-relay": "spoofed",
      },
    });
    handleMsg({ type: "http.request.end", reqId: "req-allowed" });

    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 2000;
      const tick = () => {
        if (sent.some((m) => m.type === "http.response.end" && m.reqId === "req-allowed")) {
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for proxied relay response"));
          return;
        }
        setTimeout(tick, 15);
      };
      tick();
    });

    expect(localHitCount).toBe(1);
    expect(lastLocalHeaders["x-gamestudio-local-bootstrap-secret"]).toBeUndefined();
    expect(lastLocalHeaders["x-gamestudio-via-relay"]).toBe("1");
  });

  it("retains active desktop sessions up to cap, isolates probe_or_cli, prunes expired first, and keeps mobile/null-UA intact", async () => {
    const t = await startTestServer();
    const { secret } = readSecretPayload(
      path.join(t.dataDir, "run", `local-desktop-auth-${t.port}.json`),
    );

    // Mobile session via login
    const mobileRes = await fetch(`${t.listenUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "MobileApp/1.0",
      },
      body: JSON.stringify({
        username: "admin",
        password: t.adminPassword,
        clientMode: "app",
      }),
    });
    const mobileToken = ((await mobileRes.json()) as { sessionToken: string }).sessionToken;

    // Null-UA session
    const adminRow = t.server.db
      .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
      .get() as { id: string };
    const nullUaSession = t.server.ctx.authService.createSessionForUser(adminRow.id);

    // 5 consecutive interactive desktop bootstraps must ALL stay active
    const desktopTokens: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${t.listenUrl}/api/auth/local-desktop-bootstrap`, {
        method: "POST",
        headers: {
          "X-GameStudio-Local-Bootstrap-Secret": secret,
          "X-GameStudio-Local-Client-Kind": "desktop_interactive",
        },
      });
      expect(res.status).toBe(200);
      desktopTokens.push(((await res.json()) as { sessionToken: string }).sessionToken);
    }
    for (const tok of desktopTokens) {
      expect(t.server.ctx.authService.verifySessionToken(tok)?.id).toBe(adminRow.id);
    }

    // Flood probe_or_cli sessions — must NEVER evict active interactive desktop sessions
    // Use HTTP for first 5 (stay well under endpoint rate limit), then authService directly to test cap=10
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${t.listenUrl}/api/auth/local-desktop-bootstrap`, {
        method: "POST",
        headers: {
          "X-GameStudio-Local-Bootstrap-Secret": secret,
          "X-GameStudio-Local-Client-Kind": "probe_or_cli",
        },
      });
      expect(res.status).toBe(200);
    }
    for (let i = 0; i < 10; i += 1) {
      t.server.ctx.authService.createLocalDesktopSession({ clientKind: "probe_or_cli" });
    }
    const probeCountRow = t.server.db
      .prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND user_agent = ?")
      .get(adminRow.id, LOCAL_DESKTOP_PROBE_USER_AGENT) as { count: number };
    expect(probeCountRow.count).toBeLessThanOrEqual(10);
    for (const tok of desktopTokens) {
      expect(t.server.ctx.authService.verifySessionToken(tok)?.id).toBe(adminRow.id);
    }

    // Insert an already-expired interactive session and issue 17 more active ones (total 20 active + 1 expired)
    t.server.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "expired-desktop-sess",
        adminRow.id,
        crypto.createHash("sha256").update("expired-desktop-tok").digest("hex"),
        Date.now() - 60_000,
        LOCAL_DESKTOP_AUTO_USER_AGENT,
        Date.now() - 120_000,
      );
    for (let i = 0; i < 17; i += 1) {
      const issued = t.server.ctx.authService.createLocalDesktopSession({
        clientKind: "desktop_interactive",
      });
      desktopTokens.push(issued.sessionToken);
    }

    const expiredStillPresent = t.server.db
      .prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ?")
      .get("expired-desktop-sess") as { count: number };
    expect(expiredStillPresent.count).toBe(0);

    const autoCountRow = t.server.db
      .prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND user_agent = ?")
      .get(adminRow.id, LOCAL_DESKTOP_AUTO_USER_AGENT) as { count: number };
    expect(DEFAULT_LOCAL_DESKTOP_MAX_RETAINED).toBe(20);
    expect(autoCountRow.count).toBe(DEFAULT_LOCAL_DESKTOP_MAX_RETAINED);

    // Mobile & null-UA sessions remain valid
    expect(t.server.ctx.authService.verifySessionToken(mobileToken)?.id).toBe(adminRow.id);
    expect(t.server.ctx.authService.verifySessionToken(nullUaSession.sessionToken)?.id).toBe(
      adminRow.id,
    );
    // Newest desktop session remains valid
    expect(
      t.server.ctx.authService.verifySessionToken(desktopTokens[desktopTokens.length - 1]!)?.id,
    ).toBe(adminRow.id);
  });

  it("allows omitting currentPassword on /api/auth/change-password ONLY for local_desktop_auto + must_change_password=1 + default password hash", async () => {
    const t = await startTestServer();
    const { secret } = readSecretPayload(
      path.join(t.dataDir, "run", `local-desktop-auth-${t.port}.json`),
    );

    const bootRes = await fetch(`${t.listenUrl}/api/auth/local-desktop-bootstrap`, {
      method: "POST",
      headers: { "X-GameStudio-Local-Bootstrap-Secret": secret },
    });
    const localToken = ((await bootRes.json()) as { sessionToken: string }).sessionToken;

    const stdLoginRes = await fetch(`${t.listenUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: t.adminPassword,
        clientMode: "app",
      }),
    });
    const stdToken = ((await stdLoginRes.json()) as { sessionToken: string }).sessionToken;

    // 1. Standard session CANNOT omit currentPassword even when must_change_password=1 & default password
    const stdBypassRes = await fetch(`${t.listenUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${stdToken}`,
      },
      body: JSON.stringify({ newPassword: "new-strong-password-1" }),
    });
    expect(stdBypassRes.status).toBe(401);

    // 2. Local desktop auto session CAN omit currentPassword while still on default password with must_change_password=1
    const okRes = await fetch(`${t.listenUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localToken}`,
      },
      body: JSON.stringify({ currentPassword: "", newPassword: "new-strong-password-1" }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { ok: boolean; user: { mustChangePassword: boolean } };
    expect(okBody.ok).toBe(true);
    expect(okBody.user.mustChangePassword).toBe(false);

    // Current local session stays alive; other (standard) session is revoked
    expect(t.server.ctx.authService.verifySessionToken(localToken)).not.toBeNull();
    expect(t.server.ctx.authService.verifySessionToken(stdToken)).toBeNull();

    // 3. Once must_change_password=0, omitting currentPassword is rejected (401)
    const afterChangedRes = await fetch(`${t.listenUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localToken}`,
      },
      body: JSON.stringify({ newPassword: "another-password-2" }),
    });
    expect(afterChangedRes.status).toBe(401);

    // 4. Even if must_change_password=1 is manually flipped back on, hash no longer matches default adminPassword -> 401
    t.server.db.prepare("UPDATE users SET must_change_password = 1").run();
    const mismatchDefaultRes = await fetch(`${t.listenUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localToken}`,
      },
      body: JSON.stringify({ newPassword: "another-password-3" }),
    });
    expect(mismatchDefaultRes.status).toBe(401);

    // 5. Standard change with matching currentPassword still works
    const normalRes = await fetch(`${t.listenUrl}/api/auth/change-password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localToken}`,
      },
      body: JSON.stringify({
        currentPassword: "new-strong-password-1",
        newPassword: "final-strong-password-4",
      }),
    });
    expect(normalRes.status).toBe(200);
  });
});
