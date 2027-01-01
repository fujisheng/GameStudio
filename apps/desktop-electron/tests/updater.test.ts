import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MINISIGN_PUBKEY_B64 } from "../src/contracts.js";
import {
  Blake2b512Hasher,
  applyMacosAppSwap,
  buildWindowsNsisSilentSpawnSpec,
  checkDesktopUpdate,
  classifyUpdateEndpoint,
  cleanupStaleStagingFiles,
  createElectronNetFetchAdapter,
  expandUpdateEndpointTemplate,
  fetchFollowingSafeRedirects,
  generateSyntheticMinisignKeypair,
  hashBufferBlake2b512PureJs,
  installDesktopUpdate,
  isLoopbackUrl,
  parseDesktopUpdateResponse,
  pickBestDesktopUpdateIndex,
  resolveControlledTestUpdaterOptions,
  signMinisignSynthetic,
  verifyMinisignSignature,
  type ElectronClientRequestLike,
  type ElectronIncomingMessageLike,
  type ElectronNetLike,
} from "../src/updater.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];
const servers: http.Server[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(d);
  return d;
}

function createDummyApp(appPath: string, version: string): void {
  const macosDir = path.join(appPath, "Contents", "MacOS");
  fs.mkdirSync(macosDir, { recursive: true });
  fs.writeFileSync(
    path.join(appPath, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>DummyGameStudio</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>\n`,
    "utf8",
  );
  fs.writeFileSync(path.join(macosDir, "DummyGameStudio"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((r) => srv.close(() => r()));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Minisign Ed25519 updater & transport security", () => {
  it("classifies endpoints accurately and rejects public HTTP and embedded credentials", () => {
    expect(classifyUpdateEndpoint("http://127.0.0.1:3900/api/updates/desktop/latest.json")).toBe(
      "LanHttp",
    );
    expect(classifyUpdateEndpoint("http://192.168.1.50:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://10.0.0.5:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://mac-studio.local:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://[::1]:3900/latest.json")).toBe("LanHttp");
    expect(
      classifyUpdateEndpoint("https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"),
    ).toBe("StrictHttps");
    expect(() => classifyUpdateEndpoint("http://example.com/latest.json")).toThrow(/HTTPS/);
    expect(() => classifyUpdateEndpoint("https://user:pass@github.com/latest.json")).toThrow(/凭据/);
    expect(() => classifyUpdateEndpoint("ftp://127.0.0.1/latest.json")).toThrow(/协议/);
  });

  it("expands templates and picks highest semver candidate", () => {
    expect(
      expandUpdateEndpointTemplate(
        "http://127.0.0.1:3900/api/updates/desktop/{{target}}/{{arch}}/{{current_version}}",
        { target: "darwin", arch: "aarch64", currentVersion: "0.4.20" },
      ),
    ).toBe("http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20");

    const best = pickBestDesktopUpdateIndex(
      [
        { endpointIndex: 0, version: "0.4.21", endpoint: "http://lan/a" },
        { endpointIndex: 1, version: "0.4.22", endpoint: "https://mirror/b" },
        { endpointIndex: 2, version: "0.4.22", endpoint: "https://github/c" },
      ],
      "https://github/c",
    );
    expect(best).toBe(2);
  });

  it("verifies ED/Ed Minisign signatures and rejects every tamper vector", async () => {
    const kp = generateSyntheticMinisignKeypair();
    const other = generateSyntheticMinisignKeypair();
    const payload = Buffer.from("gamestudio-payload-v1", "utf8");
    const sigED = signMinisignSynthetic(payload, kp, {
      prehashed: true,
      trustedComment: "file:app.tar.gz\tversion:0.4.21",
    });
    const sigEd = signMinisignSynthetic(payload, kp, {
      prehashed: false,
      trustedComment: "file:app.tar.gz\tversion:0.4.21",
    });

    expect((await verifyMinisignSignature(payload, sigED, kp.publicKeyBase64)).valid).toBe(true);
    expect((await verifyMinisignSignature(payload, sigEd, kp.publicKeyBase64)).valid).toBe(true);

    const badPayload = Buffer.from(payload);
    badPayload[0] ^= 0xff;
    expect((await verifyMinisignSignature(badPayload, sigED, kp.publicKeyBase64)).valid).toBe(false);

    const lines = Buffer.from(sigED, "base64").toString("utf8").split("\n");
    const sigBin = Buffer.from(lines[1]!, "base64");
    sigBin[12] ^= 1;
    const tamperedSig = Buffer.from(
      [lines[0], sigBin.toString("base64"), lines[2], lines[3], ""].join("\n"),
    ).toString("base64");
    expect((await verifyMinisignSignature(payload, tamperedSig, kp.publicKeyBase64)).valid).toBe(false);

    const tamperedComment = Buffer.from(
      [lines[0], lines[1], "trusted comment: file:evil.tar.gz", lines[3], ""].join("\n"),
    ).toString("base64");
    expect((await verifyMinisignSignature(payload, tamperedComment, kp.publicKeyBase64)).valid).toBe(
      false,
    );

    expect((await verifyMinisignSignature(payload, sigED, other.publicKeyBase64)).valid).toBe(false);
  });

  it("verifies real production GameStudio artifact when present (read-only)", async () => {
    const latestPath = "/Volumes/FData/MacStorage/GameStudioData/releases/stable/latest.json";
    if (!fs.existsSync(latestPath)) {
      return;
    }
    const latest = JSON.parse(fs.readFileSync(latestPath, "utf8")) as {
      platforms: Record<string, { url?: string; signature?: string }>;
    };
    const entry = latest.platforms?.["darwin-aarch64"];
    const sig = entry?.signature;
    const urlPath = entry?.url?.split("?")[0];
    if (!sig || !urlPath) return;
    const archivePath = path.join(
      path.dirname(latestPath),
      "artifacts",
      path.basename(urlPath),
    );
    if (!fs.existsSync(archivePath)) {
      return;
    }
    const res = await verifyMinisignSignature(archivePath, sig, DEFAULT_MINISIGN_PUBKEY_B64);
    expect(res.valid).toBe(true);
    expect(res.algo).toBe("ED");
  });

  it("parses dynamic single-target and static latest.json responses and rejects insecure downloadUrl", () => {
    expect(
      parseDesktopUpdateResponse({
        status: 204,
        bodyJson: null,
        endpointUrl: "http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20",
        endpointIndex: 0,
        platformKey: "darwin-aarch64",
        currentVersion: "0.4.20",
      }),
    ).toBeNull();

    const dynamic = parseDesktopUpdateResponse({
      status: 200,
      bodyJson: {
        version: "0.4.21",
        notes: "New release",
        url: "/artifacts/app.tar.gz",
        signature: "abc",
      },
      endpointUrl: "http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20",
      endpointIndex: 0,
      platformKey: "darwin-aarch64",
      currentVersion: "0.4.20",
    });
    expect(dynamic?.downloadUrl).toBe("http://127.0.0.1:3900/artifacts/app.tar.gz");

    expect(() =>
      parseDesktopUpdateResponse({
        status: 200,
        bodyJson: {
          version: "0.4.21",
          url: "http://evil.example.com/app.tar.gz",
          signature: "abc",
        },
        endpointUrl: "https://github.com/org/repo/releases/latest/download/latest.json",
        endpointIndex: 0,
        platformKey: "darwin-aarch64",
        currentVersion: "0.4.20",
      }),
    ).toThrow(/HTTPS/);
  });

  it("performs check + tamper rejection + atomic macOS .app swap end-to-end", async () => {
    const work = mkTempDir("gs-updater-e2e-");
    const kp = generateSyntheticMinisignKeypair();
    const targetApp = path.join(work, "DummyGameStudio.app");
    const buildDir = path.join(work, "build-new");
    const newApp = path.join(buildDir, "DummyGameStudio.app");
    const archivePath = path.join(work, "DummyGameStudio_0.4.21_aarch64.app.tar.gz");
    const badArchivePath = path.join(work, "bad.app.tar.gz");

    createDummyApp(targetApp, "0.4.20");
    createDummyApp(newApp, "0.4.21");
    execFileSync("tar", ["-czf", archivePath, "-C", buildDir, "DummyGameStudio.app"]);
    const sig = signMinisignSynthetic(archivePath, kp, { prehashed: true });

    const badBuf = fs.readFileSync(archivePath);
    badBuf[Math.floor(badBuf.length / 2)] ^= 0x55;
    fs.writeFileSync(badArchivePath, badBuf);

    const srv = http.createServer((req, res) => {
      if (req.url === "/v204") {
        res.writeHead(204).end();
      } else if (req.url === "/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.4.21",
            notes: "Atomic swap test",
            pub_date: new Date().toISOString(),
            platforms: {
              "darwin-aarch64": { url: "/good.app.tar.gz", signature: sig },
            },
          }),
        );
      } else if (req.url === "/tampered.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.4.21",
            platforms: {
              "darwin-aarch64": { url: "/bad.app.tar.gz", signature: sig },
            },
          }),
        );
      } else if (req.url === "/good.app.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(fs.readFileSync(archivePath));
      } else if (req.url === "/bad.app.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(fs.readFileSync(badArchivePath));
      } else {
        res.writeHead(404).end();
      }
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;

    const checkRes = await checkDesktopUpdate(
      [`http://127.0.0.1:${port}/v204`, `http://127.0.0.1:${port}/latest.json`],
      { currentVersion: "0.4.20", platform: "darwin", arch: "arm64", installDirWritable: true },
    );
    expect(checkRes.available).toBe(true);
    expect(checkRes.version).toBe("0.4.21");
    expect(checkRes.checkedEndpoints).toHaveLength(2);

    // Tampered download MUST reject and leave target app untouched at 0.4.20
    const phasesBad: string[] = [];
    await expect(
      installDesktopUpdate(
        { endpoints: [`http://127.0.0.1:${port}/tampered.json`], relaunch: false },
        {
          currentVersion: "0.4.20",
          publicKey: kp.publicKeyBase64,
          stagingDir: path.join(work, "staging"),
          targetAppPath: targetApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          onProgress: (ev) => phasesBad.push(ev.phase),
        },
      ),
    ).rejects.toThrow(/验签/);
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain(
      "0.4.20",
    );
    expect(phasesBad).not.toContain("installed");

    // Valid download swaps atomically to 0.4.21 and emits downloading -> installing -> installed
    const phasesGood: string[] = [];
    let relaunched = false;
    let stoppedServer = false;
    const upgraded = await installDesktopUpdate(
      { endpoints: [`http://127.0.0.1:${port}/latest.json`], relaunch: true },
      {
        currentVersion: "0.4.20",
        publicKey: kp.publicKeyBase64,
        stagingDir: path.join(work, "staging"),
        targetAppPath: targetApp,
        platform: "darwin",
        arch: "arm64",
        installDirWritable: true,
        onProgress: (ev) => phasesGood.push(ev.phase),
        stopLocalServerBeforeInstall: async () => {
          stoppedServer = true;
        },
        relaunch: () => {
          relaunched = true;
        },
      },
    );
    expect(upgraded).toBe("0.4.21");
    expect(stoppedServer).toBe(true);
    expect(relaunched).toBe(true);
    expect(phasesGood[0]).toBe("downloading");
    expect(phasesGood).toContain("installing");
    expect(phasesGood[phasesGood.length - 1]).toBe("installed");
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain(
      "0.4.21",
    );
  });

  it("verifies real v0.9.3 GitHub latest.json and Minisign .sig artifacts when audit fixtures exist (read-only)", async () => {
    const base = "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3";
    const latestPath = path.join(base, "latest.json");
    if (!fs.existsSync(latestPath)) return;
    const latest = JSON.parse(fs.readFileSync(latestPath, "utf8")) as {
      version: string;
      platforms: Record<string, { url: string; signature: string }>;
    };
    expect(latest.version).toBe("0.9.3");
    expect(latest.platforms["windows-x86_64"]).toBeTruthy();
    expect(latest.platforms["darwin-aarch64"]).toBeTruthy();
    expect(latest.platforms["darwin-x86_64"]).toBeTruthy();

    const winExe = path.join(base, "GameStudio_0.9.3_x64-setup.exe");
    if (fs.existsSync(winExe)) {
      const res = await verifyMinisignSignature(
        winExe,
        latest.platforms["windows-x86_64"]!.signature,
        DEFAULT_MINISIGN_PUBKEY_B64,
      );
      expect(res.valid).toBe(true);
      expect(res.keyIdHex).toBe("ea495c27593bcaed");
    }
    const macTar = path.join(base, "GameStudio_0.9.3_aarch64.app.tar.gz");
    if (fs.existsSync(macTar)) {
      const res = await verifyMinisignSignature(
        macTar,
        latest.platforms["darwin-aarch64"]!.signature,
        DEFAULT_MINISIGN_PUBKEY_B64,
      );
      expect(res.valid).toBe(true);
      expect(res.keyIdHex).toBe("ea495c27593bcaed");
    }
  });

  it("follows 2-hop 302 redirects, resets idle timeout per chunk, throttles progress, and rejects HTTPS downgrade", async () => {
    const work = mkTempDir("gs-updater-redirect-");
    const kp = generateSyntheticMinisignKeypair();
    const targetApp = path.join(work, "DummyGameStudio.app");
    const buildDir = path.join(work, "build-new");
    createDummyApp(targetApp, "0.9.2");
    createDummyApp(path.join(buildDir, "DummyGameStudio.app"), "0.9.3");
    // Include a symlink to confirm tar -xzpf preserves symlinks
    fs.symlinkSync(
      "DummyGameStudio",
      path.join(buildDir, "DummyGameStudio.app", "Contents", "MacOS", "DummyLink"),
    );
    const archivePath = path.join(work, "GameStudio_0.9.3_aarch64.app.tar.gz");
    execFileSync("tar", ["-czpf", archivePath, "-C", buildDir, "DummyGameStudio.app"]);
    const archiveBytes = fs.readFileSync(archivePath);
    const sig = signMinisignSynthetic(archivePath, kp, { prehashed: true });

    // Stream in 4 chunks spaced 90ms apart (total ~270ms > idleTimeoutMs 180ms, proving stall timer resets per chunk)
    const srv = http.createServer((req, res) => {
      const addr = srv.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      if (req.url === "/releases/latest/download/latest.json") {
        res.writeHead(302, { Location: `${base}/releases/download/v0.9.3/latest.json` }).end();
      } else if (req.url === "/releases/download/v0.9.3/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.9.3",
            pub_date: "2026-12-30T10:00:00Z",
            platforms: {
              "darwin-aarch64": {
                url: `${base}/releases/latest/download/app.tar.gz`,
                signature: sig,
              },
            },
          }),
        );
      } else if (req.url === "/releases/latest/download/app.tar.gz") {
        res.writeHead(302, { Location: `${base}/releases/download/v0.9.3/app.tar.gz` }).end();
      } else if (req.url === "/releases/download/v0.9.3/app.tar.gz") {
        res.writeHead(302, { Location: `${base}/cdn/app.tar.gz` }).end();
      } else if (req.url === "/cdn/app.tar.gz") {
        res.writeHead(200, {
          "Content-Type": "application/gzip",
          "Content-Length": String(archiveBytes.length),
        });
        const chunkSize = Math.max(1, Math.ceil(archiveBytes.length / 4));
        let offset = 0;
        const push = () => {
          if (offset >= archiveBytes.length) {
            res.end();
            return;
          }
          res.write(archiveBytes.subarray(offset, offset + chunkSize));
          offset += chunkSize;
          setTimeout(push, 90);
        };
        push();
      } else if (req.url === "/stall-manifest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.9.4",
            pub_date: "2026-12-30T10:00:00Z",
            platforms: {
              "darwin-aarch64": {
                url: `${base}/stall.tar.gz`,
                signature: sig,
              },
            },
          }),
        );
      } else if (req.url === "/stall.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip", "Content-Length": "10000" });
        res.write(Buffer.alloc(16, 1));
        const killer = setTimeout(() => {
          try {
            res.destroy();
          } catch {
            // ignore
          }
        }, 500);
        res.on("close", () => clearTimeout(killer));
      } else {
        res.writeHead(404).end();
      }
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;

    const stagingDir = path.join(work, "separate-staging-dir");
    const upgraded = await installDesktopUpdate(
      {
        endpoints: [`http://127.0.0.1:${port}/releases/latest/download/latest.json`],
        relaunch: false,
      },
      {
        currentVersion: "0.9.2",
        publicKey: kp.publicKeyBase64,
        stagingDir,
        targetAppPath: targetApp,
        platform: "darwin",
        arch: "arm64",
        installDirWritable: true,
        timeoutMs: 180,
      },
    );
    expect(upgraded).toBe("0.9.3");
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain("0.9.3");
    const linkTarget = fs.readlinkSync(path.join(targetApp, "Contents", "MacOS", "DummyLink"));
    expect(linkTarget).toBe("DummyGameStudio");
    // Downloaded archive must be cleaned up after swap
    expect(fs.readdirSync(stagingDir).filter((f) => f.endsWith(".app.tar.gz"))).toEqual([]);

    // Verify HTTPS -> HTTP redirect downgrade is strictly blocked
    const fakeHttpsDowngradeFetch = async (url: string | URL) => {
      const s = String(url);
      if (s.startsWith("https://github.com/")) {
        return new Response(null, {
          status: 302,
          headers: { Location: `http://127.0.0.1:${port}/releases/download/v0.9.3/latest.json` },
        });
      }
      throw new Error(`Should not have followed downgrade to ${s}`);
    };
    const downgradeCheck = await checkDesktopUpdate(
      ["https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"],
      {
        currentVersion: "0.9.2",
        platform: "darwin",
        arch: "arm64",
        installDirWritable: true,
        fetchImpl: fakeHttpsDowngradeFetch,
      },
    );
    expect(downgradeCheck.available).toBe(false);
    expect(downgradeCheck.errors.join(" ")).toMatch(/HTTPS|降级/);

    // Verify truly stalled stream triggers idle timeout, cleans partial file, and keeps app at 0.9.3
    await expect(
      installDesktopUpdate(
        {
          endpoints: [`http://127.0.0.1:${port}/stall-manifest.json`],
          relaunch: false,
        },
        {
          currentVersion: "0.9.3",
          publicKey: kp.publicKeyBase64,
          stagingDir,
          targetAppPath: targetApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          idleTimeoutMs: 120,
          maxRetries: 0,
        },
      ),
    ).rejects.toThrow(/空闲超时/);
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain("0.9.3");
    expect(fs.readdirSync(stagingDir).filter((f) => f.endsWith(".app.tar.gz"))).toEqual([]);
  });

  it("stops local server on Windows strictly AFTER download and Minisign verification, builds safe delayed installer command, and cleans staging", async () => {
    const work = mkTempDir("gs-updater-win-order-");
    const kp = generateSyntheticMinisignKeypair();
    const fakeInstaller = Buffer.from("MZ-fake-windows-installer-v0.9.3");
    const sig = signMinisignSynthetic(fakeInstaller, kp, { prehashed: true });

    const callOrder: string[] = [];
    const srv = http.createServer((req, res) => {
      if (req.url === "/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.9.3",
            pub_date: "2026-12-30T10:00:00Z",
            platforms: {
              "windows-x86_64": { url: "/setup.exe", signature: sig },
            },
          }),
        );
      } else if (req.url === "/setup.exe") {
        callOrder.push("download_requested");
        // Verify server has NOT been stopped yet while downloading (critical for LAN updates!)
        expect(callOrder).not.toContain("server_stopped");
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(fakeInstaller);
      } else {
        res.writeHead(404).end();
      }
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;

    const stagingDir = path.join(work, "staging");
    fs.mkdirSync(stagingDir, { recursive: true });
    const oldFile = path.join(stagingDir, "update-0.9.0-old.exe");
    fs.writeFileSync(oldFile, "old");
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(oldFile, past, past);
    cleanupStaleStagingFiles(stagingDir, { maxAgeMs: 60 * 60 * 1000 });
    expect(fs.existsSync(oldFile)).toBe(false);

    // Windows silent NSIS spawn uses verbatim unquoted /D= as final argument (zero PowerShell!)
    const nsisSpec = buildWindowsNsisSilentSpawnSpec({
      installerPath: "C:\\用户\\测试 目录 (x64)\\GameStudio's setup.exe",
      installDir: "C:\\Users\\测试 用户\\AppData\\Local\\Programs\\GameStudio",
      cwd: "C:\\Users\\测试 用户\\staging",
    });
    expect(nsisSpec.windowsVerbatimArguments).toBe(true);
    expect(nsisSpec.windowsHide).toBe(true);
    expect(nsisSpec.args).toEqual([
      "/S",
      "/NORUN",
      "/D=C:\\Users\\测试 用户\\AppData\\Local\\Programs\\GameStudio",
    ]);

    let quitCalled = false;
    const progressMessages: string[] = [];
    const upgraded = await installDesktopUpdate(
      { endpoints: [`http://127.0.0.1:${port}/latest.json`], relaunch: true },
      {
        currentVersion: "0.9.2",
        publicKey: kp.publicKeyBase64,
        stagingDir,
        targetAppPath: work,
        platform: "win32",
        arch: "x64",
        installDirWritable: true,
        onProgress: (ev) => {
          if (ev.message) progressMessages.push(ev.message);
        },
        stopLocalServerBeforeInstall: async () => {
          callOrder.push("server_stopped");
        },
        runWindowsInstaller: async (p) => {
          expect(fs.existsSync(p)).toBe(true);
          callOrder.push("installer_launched");
        },
        quitForExternalInstaller: () => {
          callOrder.push("quit_called");
          quitCalled = true;
        },
      },
    );
    expect(upgraded).toBe("0.9.3");
    expect(quitCalled).toBe(true);
    expect(progressMessages.some((m) => m.includes("正在交接安装器并重启完成升级"))).toBe(true);
    expect(progressMessages.some((m) => m.includes("安装完成"))).toBe(false);
    expect(callOrder).toEqual([
      "download_requested",
      "server_stopped",
      "installer_launched",
      "quit_called",
    ]);

    // Rollback test for macOS corrupt archive leaves original .app intact
    const macTarget = path.join(work, "RollbackTest.app");
    createDummyApp(macTarget, "0.9.2");
    const corruptTar = path.join(work, "corrupt.app.tar.gz");
    fs.writeFileSync(corruptTar, Buffer.from("not-a-gzip"));
    await expect(
      applyMacosAppSwap({ archivePath: corruptTar, targetAppPath: macTarget, stagingDir }),
    ).rejects.toThrow();
    expect(fs.readFileSync(path.join(macTarget, "Contents", "Info.plist"), "utf8")).toContain("0.9.2");
  });

  it("re-verifies Minisign Ed25519 signature when retrying a staged installer and aborts quit on tampered or failed handoff", async () => {
    const work = mkTempDir("gs-staged-retry-");
    const userDataDir = path.join(work, "user-data");
    const dataDir = path.join(work, "data");
    const stagingDir = path.join(userDataDir, "updater-staging");
    fs.mkdirSync(stagingDir, { recursive: true });
    const kp = generateSyntheticMinisignKeypair();
    const payload = Buffer.from("MZ-valid-installer-bytes");
    const sig = signMinisignSynthetic(payload, kp, { prehashed: true });
    const stagedPath = path.join(stagingDir, "update-0.9.6-staged-setup.exe");
    fs.writeFileSync(stagedPath, payload);

    const { writeUpdateHandoffState } = await import("../src/updater-handoff.js");
    writeUpdateHandoffState(userDataDir, {
      handoffId: "h-retry-1",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "failed",
      phaseHistory: ["spawning_helper", "failed"],
      helperPid: null,
      stagedArtifactPath: stagedPath,
      stagedSignature: sig,
      errorCode: "INSTALLER_EXIT_NONZERO",
      errorMessage: "exit 5",
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });

    // Valid staged retry skips re-download and launches installer
    let launchedPath = "";
    let quitCalled = false;
    const ver = await installDesktopUpdate(
      { endpoints: [], relaunch: true, reuseStagedArtifact: true },
      {
        currentVersion: "0.9.4",
        publicKey: kp.publicKeyBase64,
        userDataDir,
        dataDir,
        stagingDir,
        targetAppPath: work,
        platform: "win32",
        arch: "x64",
        installDirWritable: true,
        runWindowsInstaller: async (p) => {
          launchedPath = p;
        },
        quitForExternalInstaller: () => {
          quitCalled = true;
        },
      },
    );
    expect(ver).toBe("0.9.6");
    expect(launchedPath).toBe(stagedPath);
    expect(quitCalled).toBe(true);

    // Tampered staged installer MUST be rejected by mandatory Minisign re-verification
    const tampered = Buffer.from(payload);
    tampered[5] ^= 0x01;
    fs.writeFileSync(stagedPath, tampered);
    let quitAfterTamper = false;
    await expect(
      installDesktopUpdate(
        { endpoints: [], relaunch: true, reuseStagedArtifact: true },
        {
          currentVersion: "0.9.4",
          publicKey: kp.publicKeyBase64,
          userDataDir,
          dataDir,
          stagingDir,
          targetAppPath: work,
          platform: "win32",
          arch: "x64",
          installDirWritable: true,
          quitForExternalInstaller: () => {
            quitAfterTamper = true;
          },
        },
      ),
    ).rejects.toThrow(/Minisign Ed25519 验签失败/);
    expect(quitAfterTamper).toBe(false);
    expect(fs.existsSync(stagedPath)).toBe(false);

    // Forced handoff spawn failure aborts quit and preserves freshly verified installer
    const srv = http.createServer((req, res) => {
      if (req.url === "/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.9.6",
            platforms: { "windows-x86_64": { url: "/setup.exe", signature: sig } },
          }),
        );
      } else if (req.url === "/setup.exe") {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(payload);
      } else {
        res.writeHead(404).end();
      }
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;
    let quitAfterFail = false;
    await expect(
      installDesktopUpdate(
        { endpoints: [`http://127.0.0.1:${port}/latest.json`], relaunch: true },
        {
          currentVersion: "0.9.4",
          publicKey: kp.publicKeyBase64,
          userDataDir,
          dataDir,
          stagingDir,
          targetAppPath: work,
          platform: "win32",
          arch: "x64",
          installDirWritable: true,
          forceHandoffSpawnFail: true,
          quitForExternalInstaller: () => {
            quitAfterFail = true;
          },
        },
      ),
    ).rejects.toThrow(/HANDOFF_SPAWN_FAILED|交接/);
    expect(quitAfterFail).toBe(false);
    expect(fs.readdirSync(stagingDir).some((f) => f.endsWith("-setup.exe"))).toBe(true);
  });

  it("strictly gates test updater overrides to explicit opt-in and loopback endpoints/downloads", async () => {
    const kp = generateSyntheticMinisignKeypair();
    expect(isLoopbackUrl("http://127.0.0.1:4100/latest.json")).toBe(true);
    expect(isLoopbackUrl("https://localhost:4100/latest.json")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:4100/latest.json")).toBe(true);
    expect(isLoopbackUrl("http://192.168.1.5:3900/latest.json")).toBe(false);
    expect(isLoopbackUrl("http://mac-studio.local:3900/latest.json")).toBe(false);
    expect(isLoopbackUrl("https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json")).toBe(false);

    // Disabled unless GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES === "1"
    expect(
      resolveControlledTestUpdaterOptions(
        { GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64 },
        ["http://127.0.0.1:4100/latest.json"],
      ),
    ).toEqual({ allowed: false });

    // Rejected for non-loopback GitHub and LAN endpoints even when opted in
    expect(
      resolveControlledTestUpdaterOptions(
        {
          GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
          GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
        },
        ["https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"],
      ),
    ).toEqual({ allowed: false });
    expect(
      resolveControlledTestUpdaterOptions(
        {
          GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
          GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
        },
        ["http://192.168.1.5:3900/latest.json"],
      ),
    ).toEqual({ allowed: false });

    // Allowed strictly for loopback endpoints with clamped numeric bounds
    const allowed = resolveControlledTestUpdaterOptions(
      {
        GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
        GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
        GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH: "/tmp/GameStudio.app",
        GAMESTUDIO_TEST_UPDATER_CAPTURE_INSTALLER_FILE: "/tmp/capture.json",
        GAMESTUDIO_TEST_UPDATER_IDLE_TIMEOUT_MS: "10",
        GAMESTUDIO_TEST_UPDATER_MAX_RETRIES: "99",
      },
      ["http://127.0.0.1:4100/latest.json"],
    );
    expect(allowed).toEqual({
      allowed: true,
      publicKeyOverride: kp.publicKeyBase64,
      targetAppPathOverride: "/tmp/GameStudio.app",
      captureInstallerFile: "/tmp/capture.json",
      idleTimeoutMsOverride: 50,
      maxRetriesOverride: 2,
    });

    // Loopback manifest redirecting downloadUrl to a non-loopback host MUST be rejected when publicKeyOnlyForLoopbackDownload is true
    const work = mkTempDir("gs-updater-loopback-guard-");
    const targetApp = path.join(work, "DummyGameStudio.app");
    createDummyApp(targetApp, "0.9.3");
    const sig = signMinisignSynthetic(Buffer.from("payload"), kp, { prehashed: true });
    let remoteFetched = false;
    const fakeFetch = async (url: string | URL) => {
      const s = String(url);
      if (s === "http://127.0.0.1:49999/latest.json") {
        return new Response(
          JSON.stringify({
            version: "0.9.4",
            pub_date: "2026-12-30T10:00:00Z",
            platforms: {
              "darwin-aarch64": {
                url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.4/app.tar.gz",
                signature: sig,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.startsWith("https://github.com/")) {
        remoteFetched = true;
        return new Response(Buffer.from("payload"), { status: 200 });
      }
      return new Response(null, { status: 404 });
    };
    await expect(
      installDesktopUpdate(
        { endpoints: ["http://127.0.0.1:49999/latest.json"], relaunch: false },
        {
          currentVersion: "0.9.3",
          publicKey: kp.publicKeyBase64,
          publicKeyOnlyForLoopbackDownload: true,
          stagingDir: path.join(work, "staging"),
          targetAppPath: targetApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          fetchImpl: fakeFetch,
        },
      ),
    ).rejects.toThrow(/测试公钥覆盖仅允许用于本机回环下载地址/);
    expect(remoteFetched).toBe(true);
  });

  it("adapts Electron net.request manual redirects, strips cross-origin credentials, blocks HTTPS downgrade, handles 204, and supports stream abort", async () => {
    const { EventEmitter } = await import("node:events");
    const observed: Array<{ url: string; headers?: Record<string, string> }> = [];
    const makeFakeNet = (
      handler: (
        url: string,
        req: EventEmitter & ElectronClientRequestLike,
        opts: { headers?: Record<string, string> },
      ) => void,
    ): ElectronNetLike => ({
      request(options) {
        observed.push({ url: options.url, headers: options.headers });
        const emitter = new EventEmitter() as EventEmitter & ElectronClientRequestLike;
        emitter.abort = () => {
          queueMicrotask(() => emitter.emit("error", new Error("net::ERR_ABORTED")));
        };
        emitter.end = () => {
          queueMicrotask(() => handler(options.url, emitter, options));
        };
        return emitter;
      },
    });

    const fakeNet = makeFakeNet((url, req) => {
      if (url === "https://github.com/org/repo/releases/latest/download/latest.json") {
        req.emit("redirect", 302, "GET", "https://github.com/org/repo/releases/download/v1/latest.json", {
          location: ["https://github.com/org/repo/releases/download/v1/latest.json"],
        });
      } else if (url === "https://github.com/org/repo/releases/download/v1/latest.json") {
        req.emit("redirect", 302, "GET", "https://release-assets.githubusercontent.com/latest.json", {});
      } else if (url === "https://release-assets.githubusercontent.com/latest.json") {
        const res = new EventEmitter() as EventEmitter & ElectronIncomingMessageLike;
        res.statusCode = 200;
        res.headers = { "content-type": "application/json" };
        req.emit("response", res);
        queueMicrotask(() => {
          res.emit("data", Buffer.from('{"ok":'));
          res.emit("data", Buffer.from("true}"));
          res.emit("end");
        });
      } else if (url === "https://github.com/downgrade") {
        req.emit("redirect", 302, "GET", "http://evil.example.com/payload", {});
      } else if (url === "https://github.com/no-content") {
        const res = new EventEmitter() as EventEmitter & ElectronIncomingMessageLike;
        res.statusCode = 204;
        res.headers = {};
        req.emit("response", res);
      }
    });
    const adaptedFetch = createElectronNetFetchAdapter(fakeNet);

    const { response, finalUrl } = await fetchFollowingSafeRedirects({
      url: "https://github.com/org/repo/releases/latest/download/latest.json",
      init: {
        method: "GET",
        headers: {
          Authorization: "Bearer secret",
          Cookie: "sid=abc",
        },
      },
      fetchImpl: adaptedFetch,
    });
    expect(finalUrl).toBe("https://release-assets.githubusercontent.com/latest.json");
    expect(await response.json()).toEqual({ ok: true });
    expect(observed[0]?.headers?.authorization).toBe("Bearer secret");
    expect(observed[0]?.headers?.cookie).toBe("sid=abc");
    expect(observed[2]?.headers?.authorization).toBeUndefined();
    expect(observed[2]?.headers?.cookie).toBeUndefined();

    await expect(
      fetchFollowingSafeRedirects({
        url: "https://github.com/downgrade",
        fetchImpl: adaptedFetch,
      }),
    ).rejects.toThrow(/HTTPS|降级/);

    const res204 = await adaptedFetch("https://github.com/no-content");
    expect(res204.status).toBe(204);
    expect(res204.body).toBeNull();

    let activeRes: (EventEmitter & ElectronIncomingMessageLike) | null = null;
    const stallNet = makeFakeNet((_url, req) => {
      const res = new EventEmitter() as EventEmitter & ElectronIncomingMessageLike;
      res.statusCode = 200;
      res.headers = { "content-length": "1000" };
      activeRes = res;
      req.emit("response", res);
      queueMicrotask(() => res.emit("data", Buffer.from("part1")));
    });
    const stallFetch = createElectronNetFetchAdapter(stallNet);
    const ac = new AbortController();
    const stallRes = await stallFetch("http://127.0.0.1:12345/stall", { signal: ac.signal });
    const reader = stallRes.body!.getReader();
    const first = await reader.read();
    expect(Buffer.from(first.value!).toString("utf8")).toBe("part1");
    ac.abort();
    await expect(reader.read()).rejects.toThrow(/aborted/i);
    expect(activeRes).not.toBeNull();
  });

  it("matches Node OpenSSL BLAKE2b-512 byte-for-byte with pure-JS streaming Blake2b512Hasher (Electron 45 BoringSSL fallback)", () => {
    const sizes = [0, 1, 127, 128, 129, 255, 256, 257, 1024 * 1024];
    for (const size of sizes) {
      const data = crypto.randomBytes(size);
      const expected = crypto.createHash("blake2b512").update(data).digest();
      const actual = hashBufferBlake2b512PureJs(data);
      expect(actual.equals(expected)).toBe(true);
    }

    // Irregular multi-chunk streaming across block boundaries
    const full = crypto.randomBytes(17 + 111 + 1 + 300 + 128 + 63);
    const hasher = new Blake2b512Hasher();
    const cuts = [17, 111, 1, 300, 128, 63];
    let pos = 0;
    for (const len of cuts) {
      hasher.update(full.subarray(pos, pos + len));
      pos += len;
    }
    const expectedStream = crypto.createHash("blake2b512").update(full).digest();
    expect(hasher.digest().equals(expectedStream)).toBe(true);
  });
});
