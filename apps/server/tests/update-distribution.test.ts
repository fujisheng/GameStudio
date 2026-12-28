import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import type { ServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];

function createTestConfig(): { config: ServerConfig; dataDir: string } {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-updates-server-"));
  tempDirs.push(dataDir);
  const config: ServerConfig = {
    port: 0,
    host: "127.0.0.1",
    dataDir,
    adminUsername: "admin",
    adminPassword: "test-password",
    tokenSecret: "test-secret-0123456789abcdef0123456789abcdef",
    cookieName: "studio_session",
    cookieSecure: false,
    sessionTtlSec: 3600,
    taskTokenTtlSec: 3600,
    leaseSec: 300,
    disconnectGraceSec: 90,
    questionMaxTurns: 3,
    questionTimeoutSec: 300,
    transcriptFlushIntervalMs: 500,
    backupKeepCount: 3,
    webDistDir: null,
    lanDiscoveryEnabled: false,
    lanDiscoveryPort: 0,
  };
  return { config, dataDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function seedReleaseSlot(
  dataDir: string,
  channel: "stable" | "lan-dev",
  version: string,
  buildId: string,
  versionCode: number,
  options?: { historyId?: string },
) {
  const slotDir = path.join(dataDir, "releases", channel);
  const artifactsDir = path.join(slotDir, "artifacts");
  fs.mkdirSync(artifactsDir, { recursive: true });

  const tarName = `GameStudio_${version}_aarch64.app.tar.gz`;
  const zipName = `gamestudio-web-${version}.zip`;
  const apkName = `GameStudio-android-v${version}-b${versionCode}.apk`;

  fs.writeFileSync(path.join(artifactsDir, tarName), Buffer.from(`tar-${version}`));
  fs.writeFileSync(path.join(artifactsDir, zipName), Buffer.from(`zip-${buildId}`));
  fs.writeFileSync(path.join(artifactsDir, apkName), Buffer.from(`apk-${versionCode}`));

  const desktopLatest = {
    version,
    notes: `Release ${version}`,
    pub_date: "2026-12-15T10:00:00Z",
    platforms: {
      "darwin-aarch64": {
        signature: `sig-${version}`,
        url: `artifacts/${tarName}`,
      },
    },
  };

  const mobileManifest = {
    schemaVersion: 1,
    channel,
    publishedAt: "2026-12-15T10:00:00Z",
    gitCommit: "abc1234",
    webBundle: {
      version,
      buildId,
      url: `artifacts/${zipName}`,
      sha256: "a".repeat(64),
      signature: "ZmFrZS1zaWc=",
      sizeBytes: Buffer.byteLength(`zip-${buildId}`),
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
      notes: `Web ${version}`,
    },
    androidApk: {
      version,
      versionCode,
      url: `artifacts/${apkName}`,
      sha256: "b".repeat(64),
      signature: "ZmFrZS1hcGstc2ln",
      sizeBytes: Buffer.byteLength(`apk-${versionCode}`),
      minSdkVersion: 23,
      notes: `APK ${version}`,
    },
    ios: {
      minVersion: "0.4.0",
      testflightUrl: "",
    },
  };

  fs.writeFileSync(
    path.join(slotDir, "latest.json"),
    JSON.stringify(desktopLatest, null, 2),
  );
  fs.writeFileSync(
    path.join(slotDir, "mobile-manifest.json"),
    JSON.stringify(mobileManifest, null, 2),
  );

  if (options?.historyId) {
    const histDir = path.join(dataDir, "releases", "history", channel, options.historyId);
    fs.mkdirSync(histDir, { recursive: true });
    fs.writeFileSync(
      path.join(histDir, "latest.json"),
      JSON.stringify(desktopLatest, null, 2),
    );
    fs.writeFileSync(
      path.join(histDir, "mobile-manifest.json"),
      JSON.stringify(mobileManifest, null, 2),
    );
    fs.writeFileSync(
      path.join(histDir, "release-meta.json"),
      JSON.stringify(
        {
          releaseId: options.historyId,
          channel,
          publishedAt: "2026-12-15T10:00:00Z",
          version,
          kind: "full",
          gitCommit: "abc1234",
          hasDesktop: true,
          hasMobile: true,
        },
        null,
        2,
      ),
    );
  }
}

describe("Server Update Distribution API (/api/updates/*)", () => {
  it("exposes serverVersion in /healthz and returns empty /api/updates/status before any release", async () => {
    const { config } = createTestConfig();
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      const healthz = await server.app.inject({ method: "GET", url: "/healthz" });
      expect(healthz.statusCode).toBe(200);
      const healthBody = healthz.json() as { serverVersion?: string };
      expect(healthBody.serverVersion).toMatch(/^\d+\.\d+\.\d+/);

      const statusRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/status?channel=stable",
      });
      expect(statusRes.statusCode).toBe(200);
      const status = statusRes.json() as {
        hasDesktopLatest: boolean;
        hasMobileManifest: boolean;
        history: unknown[];
      };
      expect(status.hasDesktopLatest).toBe(false);
      expect(status.hasMobileManifest).toBe(false);
      expect(status.history).toEqual([]);

      // Format A error consistency on unpublished manifests
      const desktopMissing = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/latest.json?channel=stable",
      });
      expect(desktopMissing.statusCode).toBe(404);
      expect(desktopMissing.json()).toMatchObject({
        error: "DESKTOP_MANIFEST_NOT_FOUND",
        message: expect.any(String),
      });

      const mobileMissing = await server.app.inject({
        method: "GET",
        url: "/api/updates/mobile/manifest.json?channel=stable",
      });
      expect(mobileMissing.statusCode).toBe(404);
      expect(mobileMissing.json()).toMatchObject({
        error: "MOBILE_MANIFEST_NOT_FOUND",
        message: expect.any(String),
      });
    } finally {
      await server.close();
    }
  });

  it("serves dynamic Tauri updater responses, 204 when up-to-date, and rewrites LAN URLs from request Host", async () => {
    const { config, dataDir } = createTestConfig();
    seedReleaseSlot(dataDir, "stable", "0.4.0", "build-040", 6);
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      // Older client 0.3.2 -> 200 with dynamically rewritten LAN URL
      const upgradeRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/darwin/aarch64/0.3.2",
        headers: { host: "192.168.1.50:3900" },
      });
      expect(upgradeRes.statusCode).toBe(200);
      expect(upgradeRes.headers["cache-control"]).toContain("no-store");
      const upgradeBody = upgradeRes.json() as {
        version: string;
        url: string;
        signature: string;
      };
      expect(upgradeBody.version).toBe("0.4.0");
      expect(upgradeBody.signature).toBe("sig-0.4.0");
      expect(upgradeBody.url).toBe(
        "http://192.168.1.50:3900/api/updates/artifacts/stable/GameStudio_0.4.0_aarch64.app.tar.gz",
      );

      // Equal or newer client -> 204 No Content
      const sameRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/darwin/aarch64/0.4.0",
        headers: { host: "192.168.1.50:3900" },
      });
      expect(sameRes.statusCode).toBe(204);

      const newerRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/darwin/aarch64/0.5.0",
        headers: { host: "192.168.1.50:3900" },
      });
      expect(newerRes.statusCode).toBe(204);

      // Static latest.json & mobile-manifest.json rewrite URLs to requesting host
      const mobileRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/mobile/manifest.json?channel=stable",
        headers: { host: "192.168.1.50:3900" },
      });
      expect(mobileRes.statusCode).toBe(200);
      expect(mobileRes.headers["cache-control"]).toContain("no-store");
      const mobileBody = mobileRes.json() as {
        webBundle: { url: string; buildId: string };
        androidApk: { url: string; versionCode: number };
      };
      expect(mobileBody.webBundle.url).toBe(
        "http://192.168.1.50:3900/api/updates/artifacts/stable/gamestudio-web-0.4.0.zip",
      );
      expect(mobileBody.androidApk.url).toBe(
        "http://192.168.1.50:3900/api/updates/artifacts/stable/GameStudio-android-v0.4.0-b6.apk",
      );
    } finally {
      await server.close();
    }
  });

  it("streams artifacts safely with nosniff and blocks path traversal attempts", async () => {
    const { config, dataDir } = createTestConfig();
    seedReleaseSlot(dataDir, "stable", "0.4.0", "build-040", 6);
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      const okRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/artifacts/stable/gamestudio-web-0.4.0.zip",
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(okRes.body).toBe("zip-build-040");

      const traversal1 = await server.app.inject({
        method: "GET",
        url: "/api/updates/artifacts/stable/..%2F..%2Fgamestudio.db",
      });
      expect([400, 404]).toContain(traversal1.statusCode);

      const badChannel = await server.app.inject({
        method: "GET",
        url: "/api/updates/artifacts/invalid-channel/gamestudio-web-0.4.0.zip",
      });
      expect(badChannel.statusCode).toBe(400);
    } finally {
      await server.close();
    }
  });

  it("requires admin permission to roll back a release slot and atomically restores previous history snapshot", async () => {
    const { config, dataDir } = createTestConfig();
    seedReleaseSlot(dataDir, "stable", "0.4.0", "build-040", 6, {
      historyId: "rel-040",
    });
    seedReleaseSlot(dataDir, "stable", "0.4.1", "build-041", 7, {
      historyId: "rel-041",
    });

    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      // Unauthenticated rollback must be rejected
      const unauth = await server.app.inject({
        method: "POST",
        url: "/api/updates/rollback",
        payload: { channel: "stable", releaseId: "rel-040" },
      });
      expect(unauth.statusCode).toBe(401);

      // Login as admin
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "test-password", clientMode: "app" },
      });
      expect(login.statusCode).toBe(200);
      const token = (login.json() as { sessionToken: string }).sessionToken;

      const rollbackRes = await server.app.inject({
        method: "POST",
        url: "/api/updates/rollback",
        headers: { authorization: `Bearer ${token}` },
        payload: { channel: "stable", releaseId: "rel-040" },
      });
      expect(rollbackRes.statusCode).toBe(200);

      // Verify live mobile-manifest now serves build-040 again
      const mobileAfter = await server.app.inject({
        method: "GET",
        url: "/api/updates/mobile/manifest.json?channel=stable",
      });
      expect(mobileAfter.statusCode).toBe(200);
      expect((mobileAfter.json() as { webBundle: { buildId: string } }).webBundle.buildId).toBe(
        "build-040",
      );

      // Corrupt history manifest (desktop valid, mobile corrupt JSON) must reject with 400 Format A without clobbering active slot
      const badHistDir = path.join(dataDir, "releases", "history", "stable", "rel-bad-json");
      fs.mkdirSync(badHistDir, { recursive: true });
      fs.writeFileSync(
        path.join(badHistDir, "latest.json"),
        JSON.stringify({
          version: "9.9.9",
          notes: "Should never overwrite active slot",
          pub_date: "2026-12-15T10:00:00Z",
          platforms: {},
        }),
      );
      fs.writeFileSync(path.join(badHistDir, "mobile-manifest.json"), "{corrupt-json");

      const badRollback = await server.app.inject({
        method: "POST",
        url: "/api/updates/rollback",
        headers: { authorization: `Bearer ${token}` },
        payload: { channel: "stable", releaseId: "rel-bad-json" },
      });
      expect(badRollback.statusCode).toBe(400);
      expect(badRollback.json()).toMatchObject({
        error: "UPDATE_HISTORY_CORRUPT_MANIFEST",
        message: expect.any(String),
      });

      const desktopStill = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/latest.json?channel=stable",
      });
      expect(desktopStill.statusCode).toBe(200);
      expect((desktopStill.json() as { version: string }).version).toBe("0.4.0");

      // Route Zod validation on restart endpoints (all return 400 Format A in repo_dev mode)
      for (const [url, payload] of [
        ["/api/updates/announce-restart", { mode: "bogus_mode" }],
        ["/api/updates/restart-server", { drainTimeoutMs: 5 }],
        ["/api/updates/self-rebuild-and-restart", { mode: "bogus_mode" }],
      ] as const) {
        const res = await server.app.inject({
          method: "POST",
          url,
          headers: { authorization: `Bearer ${token}` },
          payload,
        });
        expect(res.statusCode).toBe(400);
        expect(typeof (res.json() as { error?: unknown }).error).toBe("string");
      }
    } finally {
      await server.close();
    }
  });
});
