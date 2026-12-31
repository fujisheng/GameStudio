import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isTrustedMainUiIpcSender } from "../src/ipc-handlers.js";
import {
  bootstrapLocalDesktopSession,
  isStrictLoopbackServerUrl,
  readValidLocalDesktopSecret,
  resolveLocalDesktopSecretCandidates,
} from "../src/local-desktop-auth.js";
import {
  ServerManager,
  extractPlistEnvVar,
  launchAgentHasDistinctDataDir,
} from "../src/server-manager.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function makeTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  cleanups.push(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });
  return dir;
}

describe("Electron local desktop auto-auth IPC & LaunchAgent dual-dataDir guard (TDD)", () => {
  it("validates strict loopback server URLs and rejects LAN/remote hosts", () => {
    expect(isStrictLoopbackServerUrl("http://127.0.0.1:3900")).toEqual({
      ok: true,
      port: 3900,
      normalizedUrl: "http://127.0.0.1:3900",
    });
    expect(isStrictLoopbackServerUrl("http://localhost:4010/")).toEqual({
      ok: true,
      port: 4010,
      normalizedUrl: "http://localhost:4010",
    });
    expect(isStrictLoopbackServerUrl("http://[::1]:3901")).toEqual({
      ok: true,
      port: 3901,
      normalizedUrl: "http://[::1]:3901",
    });

    for (const bad of [
      "https://example.com",
      "https://127.0.0.1:3900",
      "http://192.168.1.10:3900",
      "http://10.0.0.2:3900",
      "not-a-url",
    ]) {
      expect(isStrictLoopbackServerUrl(bad).ok).toBe(false);
    }
  });

  it("prioritizes zero-TCC secret file candidates and skips macOS /Volumes paths", () => {
    const candidates = resolveLocalDesktopSecretCandidates(3900, {
      env: { STUDIO_LOCAL_AUTH_DIR: "/custom/auth" },
      guiDataDir: "/Users/alice/Library/Application Support/GameStudio",
      dataDir: "/Volumes/FData/MacStorage/GameStudioData",
      platform: "darwin",
    });
    expect(candidates).toEqual([
      path.resolve("/custom/auth/local-desktop-auth-3900.json"),
      path.resolve(
        "/Users/alice/Library/Application Support/GameStudio/run/local-desktop-auth-3900.json",
      ),
    ]);

    const nonVolumeCandidates = resolveLocalDesktopSecretCandidates(3900, {
      env: {},
      guiDataDir: "/home/alice/.config/GameStudio",
      dataDir: "/home/alice/.gamestudio",
      platform: "linux",
    });
    expect(nonVolumeCandidates).toEqual([
      path.resolve("/home/alice/.config/GameStudio/run/local-desktop-auth-3900.json"),
      path.resolve("/home/alice/.gamestudio/run/local-desktop-auth-3900.json"),
    ]);
  });

  it("rejects stale PID, mismatched port, invalid schema, and short secrets when reading secret files", () => {
    const guiDataDir = makeTempDir("gs-electron-secret-");
    const runDir = path.join(guiDataDir, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const filePath = path.join(runDir, "local-desktop-auth-4123.json");
    const goodSecret = "a".repeat(64);

    // Bad schemaVersion
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 2, pid: process.pid, port: 4123, secret: goodSecret }),
    );
    expect(readValidLocalDesktopSecret(4123, { guiDataDir })).toBeNull();

    // Wrong port
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 1, pid: process.pid, port: 9999, secret: goodSecret }),
    );
    expect(readValidLocalDesktopSecret(4123, { guiDataDir })).toBeNull();

    // Short secret
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 1, pid: process.pid, port: 4123, secret: "short" }),
    );
    expect(readValidLocalDesktopSecret(4123, { guiDataDir })).toBeNull();

    // Dead PID
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 1, pid: 999999, port: 4123, secret: goodSecret }),
    );
    expect(
      readValidLocalDesktopSecret(4123, {
        guiDataDir,
        isPidAliveFn: () => false,
      }),
    ).toBeNull();

    // Valid secret with live PID
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 1, pid: process.pid, port: 4123, secret: goodSecret }),
    );
    expect(
      readValidLocalDesktopSecret(4123, {
        guiDataDir,
        isPidAliveFn: () => true,
      }),
    ).toEqual({
      secret: goodSecret,
      pid: process.pid,
      filePath: path.resolve(filePath),
    });

    // EPERM from process.kill(pid, 0) is treated as alive via default isPidAlive
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      const err = new Error("EPERM") as NodeJS.ErrnoException;
      err.code = "EPERM";
      throw err;
    });
    cleanups.push(() => {
      killSpy.mockRestore();
    });
    expect(readValidLocalDesktopSecret(4123, { guiDataDir })?.secret).toBe(goodSecret);
  });

  it("performs clean loopback bootstrap POST without Origin/Sec-Fetch-Site and maps error codes without leaking secrets", async () => {
    const guiDataDir = makeTempDir("gs-electron-boot-");
    const runDir = path.join(guiDataDir, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const secret = "b".repeat(64);
    const issuedToken = "tok-never-leak-in-errors";

    let capturedHeaders: http.IncomingHttpHeaders = {};
    let mode: "ok" | "disabled" | "server_error" = "ok";

    const server = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (req.url === "/api/auth/local-desktop-bootstrap" && req.method === "POST") {
        capturedHeaders = req.headers;
        if (mode === "disabled") {
          res.writeHead(403, { "content-type": "application/json" });
          res.end(JSON.stringify({ code: "LOCAL_AUTO_AUTH_DISABLED", error: "disabled" }));
          return;
        }
        if (mode === "server_error") {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: `boom ${secret} ${issuedToken}` }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            sessionToken: issuedToken,
            user: { id: "u1", username: "Fujisheng", role: "admin" },
            memberId: "m1",
            producerMemberId: "m1",
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as { port: number }).port;

    const secretFile = path.join(runDir, `local-desktop-auth-${port}.json`);
    fs.writeFileSync(
      secretFile,
      JSON.stringify({
        schemaVersion: 1,
        pid: process.pid,
        port,
        serverStartedAt: Date.now(),
        secret,
      }),
      { mode: 0o600 },
    );

    // Non-loopback rejected immediately without hitting server
    const remoteRes = await bootstrapLocalDesktopSession(
      { serverUrl: "https://remote.example.com" },
      { getPort: () => port, guiDataDir, env: {} },
    );
    expect(remoteRes.ok).toBe(false);
    if (!remoteRes.ok) {
      expect(remoteRes.code).toBe("NOT_LOCAL_SERVER");
    }

    // Valid loopback handshake
    const okRes = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${port}` },
      { getPort: () => port, guiDataDir, env: {} },
    );
    expect(okRes).toEqual({
      ok: true,
      sessionToken: issuedToken,
      user: { id: "u1", username: "Fujisheng", role: "admin" },
      memberId: "m1",
      producerMemberId: "m1",
      authMode: "local_desktop_auto",
      sessionKind: "local_desktop_auto",
      serverUrl: `http://127.0.0.1:${port}`,
    });
    expect(capturedHeaders["x-gamestudio-local-bootstrap-secret"]).toBe(secret);
    expect(capturedHeaders["x-gamestudio-local-client-kind"]).toBe("desktop_interactive");
    expect(capturedHeaders.origin).toBeUndefined();
    expect(capturedHeaders["sec-fetch-site"]).toBeUndefined();

    // Disabled mapping
    mode = "disabled";
    const disabledRes = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${port}` },
      { getPort: () => port, guiDataDir, env: {} },
    );
    expect(disabledRes.ok).toBe(false);
    if (!disabledRes.ok) {
      expect(disabledRes.code).toBe("LOCAL_AUTO_AUTH_DISABLED");
    }

    // Error redaction: secret/token must NEVER leak in message
    mode = "server_error";
    const errRes = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${port}` },
      { getPort: () => port, guiDataDir, env: {} },
    );
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.code).toBe("BOOTSTRAP_FAILED");
      expect(errRes.message).not.toContain(secret);
      expect(errRes.message).not.toContain(issuedToken);
    }

    // Missing secret while server is healthy -> LOCAL_SECRET_UNAVAILABLE
    fs.unlinkSync(secretFile);
    const missingSecretRes = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${port}` },
      { getPort: () => port, guiDataDir, env: {}, retryWaitMs: 50 },
    );
    expect(missingSecretRes.ok).toBe(false);
    if (!missingSecretRes.ok) {
      expect(missingSecretRes.code).toBe("LOCAL_SECRET_UNAVAILABLE");
    }

    // Unreachable port triggers ensureLocalServer once and returns LOCAL_SERVER_UNREACHABLE
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const ensureLocalServer = vi.fn(async () => ({
      started: false,
      runtimeInfo: { localServerRunning: false, lastServerError: "down" },
    }));
    const downRes = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${port}` },
      {
        getPort: () => port,
        guiDataDir,
        env: {},
        ensureLocalServer,
        retryWaitMs: 50,
      },
    );
    expect(ensureLocalServer).toHaveBeenCalledTimes(1);
    expect(downRes.ok).toBe(false);
    if (!downRes.ok) {
      expect(downRes.code).toBe("LOCAL_SERVER_UNREACHABLE");
    }
  });

  it("trusts only the active main UI WebContents sender for bootstrap_local_desktop_session", () => {
    const mainWc = {
      isDestroyed: () => false,
      getURL: () => "gamestudio://localhost/",
    };
    const browserTabWc = {
      isDestroyed: () => false,
      getURL: () => "https://evil.example.com",
    };
    const devMainWc = {
      isDestroyed: () => false,
      getURL: () => "http://127.0.0.1:5173/#/chat",
    };

    expect(isTrustedMainUiIpcSender(mainWc, mainWc, null)).toBe(true);
    expect(isTrustedMainUiIpcSender(browserTabWc, mainWc, null)).toBe(false);
    expect(
      isTrustedMainUiIpcSender(
        { isDestroyed: () => true, getURL: () => "gamestudio://localhost/" },
        { isDestroyed: () => true, getURL: () => "gamestudio://localhost/" },
        null,
      ),
    ).toBe(false);
    expect(isTrustedMainUiIpcSender(devMainWc, devMainWc, "http://127.0.0.1:5173")).toBe(true);
    expect(isTrustedMainUiIpcSender(devMainWc, devMainWc, "http://127.0.0.1:9999")).toBe(false);
  });

  it("parses LaunchAgent STUDIO_DATA_DIR and refuses automatic bootout when plist points to a distinct dataDir", async () => {
    const plistXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.gamestudio.server</string>
  <key>ProgramArguments</key><array>
    <string>/bin/sh</string>
    <string>/bin/echo</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>STUDIO_DATA_DIR</key><string>/Volumes/FData/MacStorage/GameStudioData</string>
    <key>STUDIO_PORT</key><string>3900</string>
  </dict>
</dict></plist>`;

    expect(extractPlistEnvVar(plistXml, "STUDIO_DATA_DIR")).toBe(
      "/Volumes/FData/MacStorage/GameStudioData",
    );
    expect(
      launchAgentHasDistinctDataDir(
        plistXml,
        "/Users/alice/Library/Application Support/GameStudio",
      ),
    ).toEqual({
      distinct: true,
      plistDataDir: "/Volumes/FData/MacStorage/GameStudioData",
    });
    expect(
      launchAgentHasDistinctDataDir(plistXml, "/Volumes/FData/MacStorage/GameStudioData"),
    ).toEqual({
      distinct: false,
      plistDataDir: "/Volumes/FData/MacStorage/GameStudioData",
    });

    if (process.platform === "darwin") {
      const fakeHome = makeTempDir("gs-fake-home-");
      const localDataDir = makeTempDir("gs-local-datadir-");
      const launchAgentsDir = path.join(fakeHome, "Library", "LaunchAgents");
      const dummyNode = path.join(fakeHome, "node");
      const dummyEntry = path.join(fakeHome, "index.js");
      fs.mkdirSync(launchAgentsDir, { recursive: true });
      fs.writeFileSync(dummyNode, "");
      fs.writeFileSync(dummyEntry, "");
      const distinctPlistDir = path.join(fakeHome, "external-studio-data");
      const fakeRoot = path.join(fakeHome, "fake-root");
      fs.mkdirSync(path.join(fakeRoot, "apps", "server", "dist"), { recursive: true });
      fs.mkdirSync(path.join(fakeRoot, "apps", "web", "dist"), { recursive: true });
      fs.writeFileSync(
        path.join(fakeRoot, "apps", "server", "package.json"),
        JSON.stringify({ version: "0.9.1" }),
      );
      fs.writeFileSync(path.join(fakeRoot, "apps", "server", "dist", "index.js"), "");
      fs.writeFileSync(path.join(fakeRoot, "apps", "web", "dist", "index.html"), "<html></html>");
      fs.writeFileSync(
        path.join(launchAgentsDir, "com.gamestudio.server.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.gamestudio.server</string>
  <key>ProgramArguments</key><array>
    <string>${dummyNode}</string>
    <string>${dummyEntry}</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>STUDIO_DATA_DIR</key><string>${distinctPlistDir}</string>
  </dict>
</dict></plist>`,
      );

      const manager = new ServerManager({
        appVersion: "0.9.1",
        dataDir: localDataDir,
        env: { HOME: fakeHome, GAMESTUDIO_ROOT: fakeRoot },
        probeFn: vi.fn(async () => ({
          probe: "healthy" as const,
          serverVersion: "0.9.0",
          serverPid: 4242,
          corsAllowsElectron: true,
          error: null,
        })),
      });

      // Stub private launchctl helpers so unit tests NEVER touch the host LaunchAgent.
      const restartSpy = vi
        .spyOn(
          manager as unknown as { tryRestartViaLaunchAgent: (port: number) => Promise<boolean> },
          "tryRestartViaLaunchAgent",
        )
        .mockResolvedValue(true);
      const startSpy = vi
        .spyOn(
          manager as unknown as { tryStartViaLaunchAgent: (port: number) => Promise<boolean> },
          "tryStartViaLaunchAgent",
        )
        .mockResolvedValue(true);
      const bootoutSpy = vi.spyOn(manager, "tryBootoutLaunchAgent");

      // Explicit call not passed -> refuses to bootout distinct LaunchAgent
      await manager.tryBootoutLaunchAgent();
      const logPath = path.join(localDataDir, "desktop-launch.log");
      expect(fs.existsSync(logPath)).toBe(true);
      expect(fs.readFileSync(logPath, "utf8")).toContain("refusing automatic bootout");

      // ensureLocalServer keeps connecting to the usable LaunchAgent instead of booting it out
      bootoutSpy.mockClear();
      restartSpy.mockClear();
      startSpy.mockClear();
      const ensured = await manager.ensureLocalServer();
      expect(bootoutSpy).not.toHaveBeenCalled();
      expect(ensured.runtimeInfo.localServerRunning).toBe(true);
      expect(ensured.runtimeInfo.serverSource).toBe("launch_agent");
    }
  });

  it("detects distinct LaunchAgent STUDIO_DATA_DIR via pure XML parsing without probing /Volumes paths", async () => {
    if (process.platform !== "darwin") return;
    const fakeHome = makeTempDir("gs-fake-home-zero-tcc-");
    const localDataDir = makeTempDir("gs-local-datadir-zero-tcc-");
    const launchAgentsDir = path.join(fakeHome, "Library", "LaunchAgents");
    fs.mkdirSync(launchAgentsDir, { recursive: true });
    fs.writeFileSync(
      path.join(launchAgentsDir, "com.gamestudio.server.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.gamestudio.server</string>
  <key>ProgramArguments</key><array>
    <string>/Volumes/FData/nonexistent-or-eperm/node</string>
    <string>/Volumes/FData/nonexistent-or-eperm/index.js</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>STUDIO_DATA_DIR</key><string>/Volumes/FData/MacStorage/GameStudioData</string>
  </dict>
</dict></plist>`,
    );

    const manager = new ServerManager({
      appVersion: "0.9.1",
      dataDir: localDataDir,
      env: { HOME: fakeHome },
      probeFn: vi.fn(async () => ({
        probe: "healthy" as const,
        serverVersion: "0.9.1",
        serverPid: 4242,
        corsAllowsElectron: true,
        error: null,
      })),
    });

    expect(manager.getLaunchAgentDistinctDataDir()).toBe(
      "/Volumes/FData/MacStorage/GameStudioData",
    );
    await manager.tryBootoutLaunchAgent();
    const logPath = path.join(localDataDir, "desktop-launch.log");
    expect(fs.existsSync(logPath)).toBe(true);
    expect(fs.readFileSync(logPath, "utf8")).toContain("refusing automatic bootout");
  });

  it("retries local bootstrap once after re-reading rotated secret on 401 and routes refresh_local_desktop_session IPC", async () => {
    const guiDataDir = makeTempDir("gs-electron-rotate-");
    const runDir = path.join(guiDataDir, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const oldSecret = "c".repeat(64);
    const newSecret = "d".repeat(64);
    const issuedToken = "tok-after-rotation";

    let seenSecrets: string[] = [];
    let seenClientKinds: Array<string | undefined> = [];
    let serverPort = 0;

    const server = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (req.url === "/api/auth/local-desktop-bootstrap" && req.method === "POST") {
        const provided = String(req.headers["x-gamestudio-local-bootstrap-secret"] ?? "");
        seenSecrets.push(provided);
        seenClientKinds.push(
          typeof req.headers["x-gamestudio-local-client-kind"] === "string"
            ? req.headers["x-gamestudio-local-client-kind"]
            : undefined,
        );
        if (provided === oldSecret) {
          fs.writeFileSync(
            path.join(runDir, `local-desktop-auth-${serverPort}.json`),
            JSON.stringify({
              schemaVersion: 1,
              pid: process.pid,
              port: serverPort,
              serverStartedAt: Date.now(),
              secret: newSecret,
            }),
            { mode: 0o600 },
          );
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ code: "LOCAL_BOOTSTRAP_SECRET_INVALID", error: "rotated" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            sessionToken: issuedToken,
            user: { id: "u1", username: "Fujisheng", role: "admin" },
            memberId: "m1",
            producerMemberId: "m1",
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    serverPort = (server.address() as { port: number }).port;

    fs.writeFileSync(
      path.join(runDir, `local-desktop-auth-${serverPort}.json`),
      JSON.stringify({
        schemaVersion: 1,
        pid: process.pid,
        port: serverPort,
        serverStartedAt: Date.now(),
        secret: oldSecret,
      }),
      { mode: 0o600 },
    );

    const res = await bootstrapLocalDesktopSession(
      { serverUrl: `http://127.0.0.1:${serverPort}` },
      { getPort: () => serverPort, guiDataDir, env: {} },
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.sessionToken).toBe(issuedToken);
    }
    expect(seenSecrets).toEqual([oldSecret, newSecret]);
    expect(seenClientKinds).toEqual(["desktop_interactive", "desktop_interactive"]);

    // Verify preload exposes refreshLocalDesktopAuth / refreshLocalDesktopSession and ipc-handlers routes refresh_local_desktop_session
    const preloadSrc = fs.readFileSync(
      path.resolve(process.cwd(), "apps/desktop-electron/src/preload.cts"),
      "utf8",
    );
    expect(preloadSrc).toContain('"refresh_local_desktop_session"');
    expect(preloadSrc).toContain("refreshLocalDesktopAuth:");
    expect(preloadSrc).toContain("refreshLocalDesktopSession:");

    const { createDesktopCommandDispatcher } = await import("../src/ipc-handlers.js");
    const refreshSpy = vi.fn(async (args?: { serverUrl?: string }) => ({
      ok: true as const,
      sessionToken: "tok-refreshed",
      user: { id: "u1", username: "Fujisheng", role: "admin" },
      memberId: "m1",
      producerMemberId: "m1",
      authMode: "local_desktop_auto" as const,
      sessionKind: "local_desktop_auto" as const,
      serverUrl: args?.serverUrl ?? `http://127.0.0.1:${serverPort}`,
    }));
    const stubHandlers = new Proxy(
      { bootstrapLocalDesktopSession: refreshSpy },
      {
        get(target, prop) {
          if (prop in target) return target[prop as keyof typeof target];
          return vi.fn();
        },
      },
    ) as unknown as Parameters<typeof createDesktopCommandDispatcher>[0];
    const dispatch = createDesktopCommandDispatcher(stubHandlers);
    const routed = await dispatch(
      "refresh_local_desktop_session",
      { serverUrl: `http://127.0.0.1:${serverPort}` },
    );
    expect(refreshSpy).toHaveBeenCalledWith({
      serverUrl: `http://127.0.0.1:${serverPort}`,
    });
    expect(routed).toMatchObject({ ok: true, sessionToken: "tok-refreshed" });
  });
});
