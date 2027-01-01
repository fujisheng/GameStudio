import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MINISIGN_PUBKEY_B64 } from "../src/contracts.js";
import { compareSemverStrings, isInstallDirWritable } from "../src/paths.js";
import {
  buildWindowsNsisSilentSpawnSpec,
  generateSyntheticMinisignKeypair,
  installDesktopUpdate,
  signMinisignSynthetic,
  verifyMinisignSignature,
} from "../src/updater.js";
import { generateWindowsNsisScript } from "../scripts/package-win.mjs";
import {
  buildPhaseEMockNsisUpgradeScript,
  buildWindowsJobObjectLauncherPs1,
  derivePhaseETargetVersion,
  parsePhaseENsisReceipt,
  startMockWindowsUpdateReleaseServers,
  verifyPhaseEUpdateCapture,
} from "../../../scripts/verify-desktop-electron-windows-packaged.mjs";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const AUDIT_V093_DIR = "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3";
const cleanupDirs: string[] = [];
const cleanupServers: http.Server[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  cleanupDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanupServers.length > 0) {
    const s = cleanupServers.pop()!;
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }
  while (cleanupDirs.length > 0) {
    const d = cleanupDirs.pop()!;
    try {
      fs.chmodSync(d, 0o755);
    } catch {
      // ignore
    }
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

describe("Windows auto-update E2E regression & Phase E helpers", () => {
  it("completes slow chunked download and stops local server strictly after Minisign verification", async () => {
    const work = mkTempDir("gs-win-e2e-slow-");
    const kp = generateSyntheticMinisignKeypair();
    const payload = Buffer.alloc(96 * 1024, 0x5a);
    payload.write("MZ", 0, "ascii");
    const sig = signMinisignSynthetic(payload, kp, { prehashed: true });

    const callOrder: string[] = [];
    let port = 0;
    const srv = http.createServer((req, res) => {
      if (req.url === "/latest.json") {
        callOrder.push("manifest_fetched");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.9.4",
            pub_date: "2026-12-30T14:00:00Z",
            platforms: {
              "windows-x86_64": { url: `http://127.0.0.1:${port}/setup.exe`, signature: sig },
            },
          }),
        );
      } else if (req.url === "/setup.exe") {
        expect(callOrder).not.toContain("server_stopped");
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(payload.length),
        });
        const chunks = 6;
        const size = Math.ceil(payload.length / chunks);
        let offset = 0;
        const push = () => {
          res.write(payload.subarray(offset, offset + size));
          offset += size;
          if (offset >= payload.length) {
            callOrder.push("installer_downloaded");
            res.end();
            return;
          }
          setTimeout(push, 80);
        };
        push();
      } else {
        res.writeHead(404).end();
      }
    });
    cleanupServers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    port = (srv.address() as { port: number }).port;

    const upgraded = await installDesktopUpdate(
      { endpoints: [`http://127.0.0.1:${port}/latest.json`], relaunch: true },
      {
        currentVersion: "0.9.3",
        publicKey: kp.publicKeyBase64,
        stagingDir: path.join(work, "staging"),
        targetAppPath: work,
        platform: "win32",
        arch: "x64",
        installDirWritable: true,
        idleTimeoutMs: 260,
        maxTotalTimeoutMs: 30_000,
        stopLocalServerBeforeInstall: async () => {
          callOrder.push("server_stopped");
          srv.closeAllConnections?.();
          await new Promise<void>((r) => srv.close(() => r()));
        },
        runWindowsInstaller: async (p) => {
          expect(fs.existsSync(p)).toBe(true);
          callOrder.push("installer_launched");
        },
        quitForExternalInstaller: () => {
          callOrder.push("quit_called");
        },
      },
    );
    expect(upgraded).toBe("0.9.4");
    expect(callOrder).toEqual([
      "manifest_fetched",
      "installer_downloaded",
      "server_stopped",
      "installer_launched",
      "quit_called",
    ]);
  });

  it("checks install dir writability on target directory itself even when parent is read-only", () => {
    const parent = mkTempDir("gs-win-ro-parent-");
    const child = path.join(parent, "GameStudio");
    fs.mkdirSync(child, { recursive: true });
    fs.chmodSync(child, 0o755);
    fs.chmodSync(parent, 0o555);
    try {
      expect(isInstallDirWritable(child)).toBe(true);
    } finally {
      fs.chmodSync(parent, 0o755);
    }
  });

  it("prevents NSIS self-termination and builds Scheme B verbatim /S /NORUN /D= args plus Phase E2/E3 harness builders", async () => {
    const nsis = generateWindowsNsisScript({
      version: "0.9.3",
      archTag: "x64",
      stageDir: "C:\\stage",
      outExe: "C:\\out\\GameStudio_0.9.3_x64-setup.exe",
    });
    expect(nsis).toContain('taskkill /IM "GameStudio.exe" /F');
    expect(nsis).not.toContain('taskkill /IM "GameStudio.exe" /F /T');

    const cleanupPs1 = fs.readFileSync(
      path.resolve(import.meta.dirname, "../scripts/windows-cleanup-servers.ps1"),
      "utf8",
    );
    expect(cleanupPs1).toContain("$ancestorPids.Contains($procId)");
    expect(cleanupPs1).toContain("$desktopPids.Contains($procId)");

    const unicodePath = "C:\\Users\\测试 用户\\AppData\\Local\\GameStudio's Update\\GameStudio_0.9.4_x64-setup.exe";
    const installDir = "C:\\Users\\测试 用户\\AppData\\Local\\Programs\\GameStudio";
    const spec = buildWindowsNsisSilentSpawnSpec({
      installerPath: unicodePath,
      installDir,
      cwd: "C:\\Users\\测试 用户\\staging",
    });
    expect(spec.windowsVerbatimArguments).toBe(true);
    expect(spec.windowsHide).toBe(true);
    expect(spec.args).toEqual(["/S", "/NORUN", `/D=${installDir}`]);

    const mockNsisOk = buildPhaseEMockNsisUpgradeScript({
      outExe: "C:\\tmp\\mock-ok.exe",
      targetVersion: "0.9.7-e2e",
      receiptPath: "C:\\tmp\\receipt.json",
    });
    expect(mockNsisOk).toContain("IfSilent");
    expect(mockNsisOk).toContain('"/NORUN"');
    expect(mockNsisOk).toContain("0.9.7-e2e");
    expect(mockNsisOk).toContain("DisplayVersion");

    const mockNsisFail = buildPhaseEMockNsisUpgradeScript({
      outExe: "C:\\tmp\\mock-fail.exe",
      targetVersion: "0.9.8-e2e",
      receiptPath: "C:\\tmp\\fail-receipt.txt",
      failExitCode: 5,
    });
    expect(mockNsisFail).toContain("SetErrorLevel 5");
    expect(mockNsisFail).toContain("Quit");
    expect(mockNsisFail).not.toContain("Abort ");

    const parsedReceipt = parsePhaseENsisReceipt(
      "targetVersion=0.9.7-e2e\r\ninstDir=C:\\Users\\测试 用户\\GameStudio\r\nparams=/S /NORUN /D=C:\\Users\\测试 用户\\GameStudio\r\nexitCode=0\r\n",
    );
    expect(parsedReceipt).toEqual({
      targetVersion: "0.9.7-e2e",
      instDir: "C:\\Users\\测试 用户\\GameStudio",
      params: "/S /NORUN /D=C:\\Users\\测试 用户\\GameStudio",
      exitCode: 0,
    });

    const jobPs1 = buildWindowsJobObjectLauncherPs1({
      exePath: "C:\\App\\GameStudio.exe",
      args: ["--remote-debugging-port=9222"],
      receiptPath: "C:\\tmp\\job-receipt.json",
    });
    expect(jobPs1).toContain("JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE");
    expect(jobPs1).toContain("JOB_OBJECT_LIMIT_BREAKAWAY_OK");
    expect(jobPs1).toContain("System.Text.StringBuilder");
    expect(jobPs1).toContain("AssignProcessToJobObject");
    expect(jobPs1).toContain("IsProcessInJob");
    expect(jobPs1).toContain("CloseHandle");
  });

  it("derives Phase E target version strictly newer than any installed SemVer version", () => {
    expect(derivePhaseETargetVersion("0.9.3")).toBe("0.9.4-e2e");
    expect(derivePhaseETargetVersion("0.9.4")).toBe("0.9.5-e2e");
    expect(derivePhaseETargetVersion("v1.2.9")).toBe("1.2.10-e2e");
    expect(derivePhaseETargetVersion("0.9.4-rc.1")).toBe("0.9.5-e2e");
    for (const version of ["0.9.3", "0.9.4", "0.9.4-rc.1", "1.0.0", "2.10.99"]) {
      const target = derivePhaseETargetVersion(version);
      expect(compareSemverStrings(target, version)).toBeGreaterThan(0);
    }
    expect(() => derivePhaseETargetVersion("")).toThrow(/Invalid installed app version/);
    expect(() => derivePhaseETargetVersion("bad")).toThrow(/Invalid installed app version/);
  });

  it("verifies Phase E mock 2-hop 302 servers and installer capture receipt helper", async () => {
    const work = mkTempDir("gs-win-phase-e-helper-");
    const kp = generateSyntheticMinisignKeypair();
    const installerBytes = Buffer.alloc(64 * 1024, 0x33);
    installerBytes.write("MZ", 0, "ascii");
    const expectedSha256 = crypto.createHash("sha256").update(installerBytes).digest("hex");
    const tamperedBytes = Buffer.from(installerBytes);
    tamperedBytes[1024] ^= 0x01;
    const signature = signMinisignSynthetic(installerBytes, kp, { prehashed: true });

    let probeHit = false;
    const mock = await startMockWindowsUpdateReleaseServers({
      targetVersion: "0.9.4-e2e",
      installerBytes,
      signature,
      tamperedBytes,
      chunkCount: 4,
      chunkDelayMs: 25,
      onMidDownloadProbe: async () => {
        probeHit = true;
      },
    });
    try {
      const capturedInstaller = path.join(work, "captured.exe");
      const capturePath = path.join(work, "capture.json");
      await installDesktopUpdate(
        { endpoints: [mock.manifestUrl], relaunch: false },
        {
          currentVersion: "0.9.3",
          publicKey: kp.publicKeyBase64,
          stagingDir: path.join(work, "staging"),
          targetAppPath: work,
          platform: "win32",
          arch: "x64",
          installDirWritable: true,
          runWindowsInstaller: async (p) => {
            fs.copyFileSync(p, capturedInstaller);
            fs.writeFileSync(
              capturePath,
              JSON.stringify({
                installerPath: capturedInstaller,
                sizeBytes: installerBytes.length,
                sha256: expectedSha256,
              }),
              "utf8",
            );
          },
        },
      );
      expect(probeHit).toBe(true);
      const verified = await verifyPhaseEUpdateCapture({
        capturePath,
        expectedSha256,
        expectedSizeBytes: installerBytes.length,
        signature,
        publicKeyBase64: kp.publicKeyBase64,
        verifyMinisignSignature,
      });
      expect(verified.ok).toBe(true);
      expect(verified.sha256).toBe(expectedSha256);

      await expect(
        installDesktopUpdate(
          { endpoints: [mock.tamperedManifestUrl], relaunch: false },
          {
            currentVersion: "0.9.3",
            publicKey: kp.publicKeyBase64,
            stagingDir: path.join(work, "staging"),
            targetAppPath: work,
            platform: "win32",
            arch: "x64",
            installDirWritable: true,
            maxRetries: 0,
          },
        ),
      ).rejects.toThrow(/Minisign Ed25519 验签失败/);
    } finally {
      await mock.close();
    }
  });

  it("verifies real v0.9.3 Windows installer Minisign signature and rejects 1-byte tamper when audit fixtures exist", async () => {
    const exePath = path.join(AUDIT_V093_DIR, "GameStudio_0.9.3_x64-setup.exe");
    const sigPath = path.join(AUDIT_V093_DIR, "GameStudio_0.9.3_x64-setup.exe.sig");
    const latestPath = path.join(AUDIT_V093_DIR, "latest.json");
    if (!fs.existsSync(exePath) || !fs.existsSync(sigPath) || !fs.existsSync(latestPath)) return;

    const latest = JSON.parse(fs.readFileSync(latestPath, "utf8")) as {
      platforms: Record<string, { signature: string }>;
    };
    const sigFromFile = fs.readFileSync(sigPath, "utf8").trim();
    const res1 = await verifyMinisignSignature(exePath, sigFromFile, DEFAULT_MINISIGN_PUBKEY_B64);
    const res2 = await verifyMinisignSignature(
      exePath,
      latest.platforms["windows-x86_64"]!.signature,
      DEFAULT_MINISIGN_PUBKEY_B64,
    );
    expect(res1.valid).toBe(true);
    expect(res2.valid).toBe(true);
    expect(res2.keyIdHex).toBe("ea495c27593bcaed");

    const work = mkTempDir("gs-win-tamper-v093-");
    const tampered = path.join(work, "tampered.exe");
    fs.copyFileSync(exePath, tampered, fs.constants.COPYFILE_FICLONE);
    const fd = fs.openSync(tampered, "r+");
    try {
      const b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, 4096);
      b[0] ^= 0x01;
      fs.writeSync(fd, b, 0, 1, 4096);
    } finally {
      fs.closeSync(fd);
    }
    const tamperedRes = await verifyMinisignSignature(
      tampered,
      latest.platforms["windows-x86_64"]!.signature,
      DEFAULT_MINISIGN_PUBKEY_B64,
    );
    expect(tamperedRes.valid).toBe(false);
  });
});
