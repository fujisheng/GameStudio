import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import type { ServerConfig } from "../src/config.js";
import { syncReleaseFromGitHub } from "../src/services/github-release-sync.js";
import { UpdateDistributionService } from "../src/services/update-distribution-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function createTestConfig(): { config: ServerConfig; dataDir: string } {
  const dataDir = createTempDir("gs-gh-sync-server-");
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

async function startFakeGitHubServers(options: {
  privateKey: crypto.KeyObject;
  tamperWebBytes?: boolean;
  tamperWebSig?: boolean;
  corruptDesktopJson?: boolean;
}) {
  const webZipBytes = Buffer.from("PK\x03\x04real-web-ota-bundle-0.4.12");
  const apkBytes = Buffer.from("PK\x03\x04real-android-apk-0.4.12");
  const tarBytes = Buffer.from("fake-macos-tar-gz-0.4.12");

  const webSha = sha256Hex(webZipBytes);
  const apkSha = sha256Hex(apkBytes);
  const tarSha = sha256Hex(tarBytes);

  const webZipName = "gamestudio-web-0.4.12-gh0412.zip";
  const apkName = "GameStudio-android-v0.4.12-b18.apk";
  const tarName = "GameStudio_0.4.12_aarch64.app.tar.gz";

  const unsignedWeb = {
    version: "0.4.12",
    buildId: "gh0412",
    url: `https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/${webZipName}`,
    sha256: webSha,
    sizeBytes: webZipBytes.length,
    minNativeVersion: "0.4.0",
    minServerApiVersion: "0.4.0",
    notes: "GitHub Actions v0.4.12",
  };
  const webSig = options.tamperWebSig
    ? Buffer.alloc(64, 9).toString("base64")
    : crypto
        .sign(null, Buffer.from(buildWebBundleSigningPayload(unsignedWeb), "utf8"), options.privateKey)
        .toString("base64");

  const unsignedApk = {
    version: "0.4.12",
    versionCode: 18,
    url: `https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/${apkName}`,
    sha256: apkSha,
    sizeBytes: apkBytes.length,
    minSdkVersion: 23,
    notes: "GitHub Actions v0.4.12",
  };
  const apkSig = crypto
    .sign(null, Buffer.from(buildAndroidApkSigningPayload(unsignedApk), "utf8"), options.privateKey)
    .toString("base64");

  const mobileManifestBuf = Buffer.from(
    JSON.stringify(
      {
        schemaVersion: 1,
        channel: "stable",
        publishedAt: "2026-12-15T15:30:00Z",
        gitCommit: "999aaaa",
        webBundle: { ...unsignedWeb, signature: webSig },
        androidApk: { ...unsignedApk, signature: apkSig },
        ios: { minVersion: "0.4.0", testflightUrl: "" },
      },
      null,
      2,
    ),
  );

  const latestJsonBuf = options.corruptDesktopJson
    ? Buffer.from("{malformed-desktop-manifest")
    : Buffer.from(
        JSON.stringify(
          {
            version: "0.4.12",
            notes: "GitHub Actions v0.4.12",
            pub_date: "2026-12-15T15:30:00Z",
            platforms: {
              "darwin-aarch64": {
                signature: "minisign-sig-v0412",
                url: `https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/${tarName}`,
              },
            },
          },
          null,
          2,
        ),
      );

  const checksumsBuf = Buffer.from(
    [
      `${webSha}  ${webZipName}`,
      `${apkSha}  ${apkName}`,
      `${tarSha}  ${tarName}`,
    ].join("\n") + "\n",
  );

  const assetPayloads: Record<string, Buffer> = {
    "mobile-manifest.json": mobileManifestBuf,
    "latest.json": latestJsonBuf,
    "SHA256SUMS.txt": checksumsBuf,
    [webZipName]: options.tamperWebBytes
      ? Buffer.from("CORRUPTED-WEB-BYTES")
      : webZipBytes,
    [apkName]: apkBytes,
    [tarName]: tarBytes,
  };

  let cdnReceivedAuthHeader = false;
  let apiReceivedAuthHeader = false;

  // Separate CDN server to verify Authorization header is NOT leaked on redirect
  const cdnServer = http.createServer((req, res) => {
    if (req.headers.authorization) {
      cdnReceivedAuthHeader = true;
    }
    const name = decodeURIComponent((req.url || "").replace(/^\/cdn\//, ""));
    const payload = assetPayloads[name];
    if (!payload) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(payload);
  });
  await new Promise<void>((resolve) => cdnServer.listen(0, "127.0.0.1", resolve));
  openServers.push(cdnServer);
  const cdnAddr = cdnServer.address() as { port: number };
  const cdnBase = `http://127.0.0.1:${cdnAddr.port}`;

  const apiServer = http.createServer((req, res) => {
    if (req.headers.authorization === "Bearer test-gh-token") {
      apiReceivedAuthHeader = true;
    } else {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Unauthorized" }));
      return;
    }

    const url = req.url || "";
    const apiAddr = apiServer.address() as { port: number };
    const apiBase = `http://127.0.0.1:${apiAddr.port}`;

    if (
      url === "/repos/fujisheng/GameStudio/releases/latest" ||
      url === "/repos/fujisheng/GameStudio/releases/tags/v0.4.12"
    ) {
      const assets = Object.keys(assetPayloads).map((name, idx) => ({
        id: idx + 1,
        name,
        url: `${apiBase}/repos/fujisheng/GameStudio/releases/assets/${idx + 1}`,
        browser_download_url: `https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/${name}`,
        size: assetPayloads[name]!.length,
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          tag_name: "v0.4.12",
          html_url: "https://github.com/fujisheng/GameStudio/releases/tag/v0.4.12",
          published_at: "2026-12-15T15:30:00Z",
          assets,
        }),
      );
      return;
    }

    const assetMatch = /^\/repos\/fujisheng\/GameStudio\/releases\/assets\/(\d+)$/.exec(url);
    if (assetMatch) {
      const idx = Number.parseInt(assetMatch[1]!, 10) - 1;
      const name = Object.keys(assetPayloads)[idx];
      if (!name) {
        res.writeHead(404);
        res.end("missing");
        return;
      }
      // Mimic GitHub private asset redirect to S3/CDN
      res.writeHead(302, {
        Location: `${cdnBase}/cdn/${encodeURIComponent(name)}`,
      });
      res.end();
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  openServers.push(apiServer);
  const apiAddr = apiServer.address() as { port: number };

  return {
    apiBaseUrl: `http://127.0.0.1:${apiAddr.port}`,
    getStats: () => ({ apiReceivedAuthHeader, cdnReceivedAuthHeader }),
  };
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("GitHub Release Sync -> Local Hot-Update Distribution Channel", () => {
  it("downloads private GitHub release assets via authenticated redirect without leaking Bearer token to CDN, verifies Ed25519 + SHA-256, and serves via /api/updates/*", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const fakeGh = await startFakeGitHubServers({ privateKey });
    const { config, dataDir } = createTestConfig();

    const syncResult = await syncReleaseFromGitHub({
      repo: "fujisheng/GameStudio",
      channel: "stable",
      releasesDir: path.join(dataDir, "releases"),
      token: "test-gh-token",
      apiBaseUrl: fakeGh.apiBaseUrl,
      publicKeyBase64: pubBase64,
    });

    expect(syncResult.ok).toBe(true);
    expect(syncResult.tag).toBe("v0.4.12");
    expect(syncResult.version).toBe("0.4.12");
    expect(syncResult.webBuildId).toBe("gh0412");
    expect(syncResult.syncedAssets).toContain("gamestudio-web-0.4.12-gh0412.zip");
    expect(syncResult.syncedAssets).toContain("GameStudio-android-v0.4.12-b18.apk");
    expect(syncResult.syncedAssets).toContain("GameStudio_0.4.12_aarch64.app.tar.gz");

    // Security check: Bearer token sent to GitHub API, NEVER leaked to redirected CDN
    const stats = fakeGh.getStats();
    expect(stats.apiReceivedAuthHeader).toBe(true);
    expect(stats.cdnReceivedAuthHeader).toBe(false);

    // Existing hot-update server channel immediately serves the synced GitHub release!
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      const desktopRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/desktop/darwin/aarch64/0.4.11",
        headers: { host: "127.0.0.1:3900" },
      });
      expect(desktopRes.statusCode).toBe(200);
      const desktopBody = desktopRes.json() as { version: string; url: string; signature: string };
      expect(desktopBody.version).toBe("0.4.12");
      expect(desktopBody.signature).toBe("minisign-sig-v0412");
      expect(desktopBody.url).toBe(
        "http://127.0.0.1:3900/api/updates/artifacts/stable/GameStudio_0.4.12_aarch64.app.tar.gz",
      );

      const mobileRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/mobile/manifest.json?channel=stable",
        headers: { host: "192.168.1.9:3900" },
      });
      expect(mobileRes.statusCode).toBe(200);
      const mobileBody = mobileRes.json() as {
        webBundle: { version: string; buildId: string; url: string };
        androidApk: { version: string; versionCode: number; url: string };
      };
      expect(mobileBody.webBundle.buildId).toBe("gh0412");
      expect(mobileBody.webBundle.url).toBe(
        "http://192.168.1.9:3900/api/updates/artifacts/stable/gamestudio-web-0.4.12-gh0412.zip",
      );
      expect(mobileBody.androidApk.versionCode).toBe(18);

      const statusRes = await server.app.inject({
        method: "GET",
        url: "/api/updates/status?channel=stable",
      });
      expect(statusRes.statusCode).toBe(200);
      const statusBody = statusRes.json() as {
        githubSync?: { repo: string; tag: string };
        history: Array<{ releaseId: string }>;
      };
      expect(statusBody.githubSync?.repo).toBe("fujisheng/GameStudio");
      expect(statusBody.githubSync?.tag).toBe("v0.4.12");
      expect(statusBody.history.length).toBeGreaterThanOrEqual(1);
    } finally {
      await server.close();
    }
  });

  it("rejects corrupted SHA-256 download or invalid Ed25519 signature without modifying local slot", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const badShaGh = await startFakeGitHubServers({ privateKey, tamperWebBytes: true });
    const releasesDir1 = path.join(createTempDir("gs-gh-badsha-"), "releases");
    await expect(
      syncReleaseFromGitHub({
        repo: "fujisheng/GameStudio",
        channel: "stable",
        releasesDir: releasesDir1,
        token: "test-gh-token",
        apiBaseUrl: badShaGh.apiBaseUrl,
        publicKeyBase64: pubBase64,
      }),
    ).rejects.toThrow(/SHA-256/i);
    expect(new UpdateDistributionService({ dataDir: path.dirname(releasesDir1) }).getMobileManifest("stable", null)).toBeNull();

    const badSigGh = await startFakeGitHubServers({ privateKey, tamperWebSig: true });
    const releasesDir2 = path.join(createTempDir("gs-gh-badsig-"), "releases");
    await expect(
      syncReleaseFromGitHub({
        repo: "fujisheng/GameStudio",
        channel: "stable",
        releasesDir: releasesDir2,
        token: "test-gh-token",
        apiBaseUrl: badSigGh.apiBaseUrl,
        publicKeyBase64: pubBase64,
      }),
    ).rejects.toThrow(/Ed25519|签名/i);
    expect(new UpdateDistributionService({ dataDir: path.dirname(releasesDir2) }).getMobileManifest("stable", null)).toBeNull();

    const corruptDesktopGh = await startFakeGitHubServers({
      privateKey,
      corruptDesktopJson: true,
    });
    const releasesDir3 = path.join(createTempDir("gs-gh-baddesktop-"), "releases");
    await expect(
      syncReleaseFromGitHub({
        repo: "fujisheng/GameStudio",
        channel: "stable",
        releasesDir: releasesDir3,
        token: "test-gh-token",
        apiBaseUrl: corruptDesktopGh.apiBaseUrl,
        publicKeyBase64: pubBase64,
      }),
    ).rejects.toMatchObject({
      statusCode: 502,
      code: "INVALID_GITHUB_DESKTOP_MANIFEST",
    });
  });

  it("requires admin permission on POST /api/updates/sync-github", async () => {
    const { config } = createTestConfig();
    const server = await buildServer(config, { runtimeDriver: new FakeAcpDriver() });
    try {
      const unauth = await server.app.inject({
        method: "POST",
        url: "/api/updates/sync-github",
        payload: { repo: "fujisheng/GameStudio", channel: "stable" },
      });
      expect(unauth.statusCode).toBe(401);
    } finally {
      await server.close();
    }
  });

  it("verifies and rewrites androidApk.abis entries when syncing from GitHub Releases", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    const universalApk = Buffer.from("PK\x03\x04universal-apk");
    const arm64Apk = Buffer.from("PK\x03\x04arm64-apk");
    const webZip = Buffer.from("PK\x03\x04web-zip");
    const signApk = (buf: Buffer) =>
      crypto
        .sign(
          null,
          Buffer.from(
            buildAndroidApkSigningPayload({
              version: "0.9.3",
              versionCode: 42,
              sha256: sha256Hex(buf),
              sizeBytes: buf.length,
              minSdkVersion: 23,
            }),
            "utf8",
          ),
          privateKey,
        )
        .toString("base64");
    const unsignedWeb = {
      version: "0.9.3",
      buildId: "b42",
      url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/gamestudio-web-0.9.3-b42.zip",
      sha256: sha256Hex(webZip),
      sizeBytes: webZip.length,
      minNativeVersion: "0.9.3",
      minServerApiVersion: "0.9.3",
      notes: "Web 0.9.3",
    };
    const webSig = crypto
      .sign(null, Buffer.from(buildWebBundleSigningPayload(unsignedWeb), "utf8"), privateKey)
      .toString("base64");

    const assetsMap: Record<string, Buffer> = {
      "mobile-manifest.json": Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          channel: "stable",
          publishedAt: "2026-12-30T10:00:00Z",
          gitCommit: "1234567",
          webBundle: { ...unsignedWeb, signature: webSig },
          androidApk: {
            version: "0.9.3",
            versionCode: 42,
            url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42.apk",
            sha256: sha256Hex(universalApk),
            signature: signApk(universalApk),
            sizeBytes: universalApk.length,
            minSdkVersion: 23,
            notes: "APK 0.9.3",
            abis: {
              "arm64-v8a": {
                url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42-arm64-v8a.apk",
                sha256: sha256Hex(arm64Apk),
                signature: signApk(arm64Apk),
                sizeBytes: arm64Apk.length,
              },
            },
          },
        }),
      ),
      "gamestudio-web-0.9.3-b42.zip": webZip,
      "GameStudio-android-v0.9.3-b42.apk": universalApk,
      "GameStudio-android-v0.9.3-b42-arm64-v8a.apk": arm64Apk,
    };
    const names = Object.keys(assetsMap);
    const srv = http.createServer((req, res) => {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      if (req.url === "/repos/fujisheng/GameStudio/releases/latest") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            tag_name: "v0.9.3",
            assets: names.map((name, i) => ({
              id: i + 1,
              name,
              url: `${base}/assets/${i + 1}`,
              size: assetsMap[name]!.length,
            })),
          }),
        );
        return;
      }
      const m = /^\/assets\/(\d+)$/.exec(req.url || "");
      if (m) {
        const name = names[Number.parseInt(m[1]!, 10) - 1];
        if (!name) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(assetsMap[name]);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    openServers.push(srv);
    const apiBaseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    const { dataDir } = createTestConfig();
    const res = await syncReleaseFromGitHub({
      repo: "fujisheng/GameStudio",
      channel: "stable",
      releasesDir: path.join(dataDir, "releases"),
      apiBaseUrl,
      publicKeyBase64: pubBase64,
    });
    expect(res.syncedAssets).toContain("GameStudio-android-v0.9.3-b42-arm64-v8a.apk");

    const svc = new UpdateDistributionService({ dataDir });
    const mobile = svc.getMobileManifest("stable", "http://192.168.1.9:3900");
    expect(mobile?.androidApk?.abis?.["arm64-v8a"]?.url).toBe(
      "http://192.168.1.9:3900/api/updates/artifacts/stable/GameStudio-android-v0.9.3-b42-arm64-v8a.apk",
    );
  });
});
