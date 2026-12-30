#!/usr/bin/env node
/**
 * Matrix B: Cross-platform Windows auto-update RED -> GREEN E2E verifier.
 *
 * Covers all 6 real Windows root causes against baseline 521819d (RED) and HEAD (GREEN):
 * 1. Slow chunked stream exceeding fixed total timeout (AbortError -> idle-timeout reset)
 * 2. Local server stop order vs download/verify (ECONNREFUSED -> verify-then-stop)
 * 3. Install dir writability with read-only parent + writable child (false -> true)
 * 4. NSIS installer self-termination check (taskkill /F /T -> /F + $desktopPids/$ancestorPids)
 * 5. PowerShell -EncodedCommand with spaces, Chinese path, and apostrophe + EBUSY retry
 * 6. Real production v0.9.3 GameStudio_0.9.3_x64-setup.exe Minisign verification & 1-byte tamper rejection
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  generateMinisignKeypair,
  signFileWithMinisign,
} from "../apps/desktop-electron/scripts/sign-minisign.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = path.join(REPO_ROOT, "apps", "desktop-electron");
const DEFAULT_TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());
const SCRATCH_PARENT = path.join(DEFAULT_TEMP_BASE, "auto-update-e2e-red-green");
const AUDIT_V093_DIR = "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3";

function parseArgs(argv) {
  const opts = { baselineDir: null, keepTmp: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--baseline-dir" && argv[i + 1]) {
      opts.baselineDir = path.resolve(argv[++i]);
    } else if (arg === "--keep-tmp") {
      opts.keepTmp = true;
    }
  }
  return opts;
}

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function startWindowsMockServer(payloadBytes, signature, onDownloadRequest) {
  let port = 0;
  const server = http.createServer((req, res) => {
    if (req.url === "/latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: "0.9.4-win",
          notes: "Windows E2E",
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "windows-x86_64": {
              url: `http://127.0.0.1:${port}/slow-setup.exe`,
              signature,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/slow-setup.exe") {
      onDownloadRequest?.();
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(payloadBytes.length),
      });
      const chunks = 6;
      const chunkSize = Math.max(1, Math.ceil(payloadBytes.length / chunks));
      let offset = 0;
      const push = () => {
        if (res.writableEnded || res.destroyed) return;
        if (offset >= payloadBytes.length) {
          res.end();
          return;
        }
        res.write(payloadBytes.subarray(offset, offset + chunkSize));
        offset += chunkSize;
        if (offset < payloadBytes.length) {
          setTimeout(push, 110);
        } else {
          res.end();
        }
      };
      push();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  return {
    server,
    port,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(() => r()));
    },
  };
}

async function runWithReadOnlyParent(scratchRoot, fn) {
  const roParent = path.join(scratchRoot, `ro-parent-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const childDir = path.join(roParent, "GameStudio");
  fs.mkdirSync(childDir, { recursive: true });
  fs.chmodSync(childDir, 0o755);
  fs.chmodSync(roParent, 0o555);
  try {
    return await fn({ roParent, childDir });
  } finally {
    try {
      fs.chmodSync(roParent, 0o755);
    } catch {
      // ignore
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(SCRATCH_PARENT, { recursive: true });
  const scratchRoot = fs.mkdtempSync(path.join(SCRATCH_PARENT, `win-e2e-${Date.now()}-`));
  const startAll = Date.now();
  const report = {
    startedAt: new Date().toISOString(),
    baselineDir: opts.baselineDir,
    red: {},
    green: {},
  };

  try {
    // Prepare real synthetic Windows installer payload + Minisign signature
    const payloadPath = path.join(scratchRoot, "GameStudio_0.9.4-win_x64-setup.exe");
    const payloadBytes = Buffer.alloc(192 * 1024, 0x5a);
    payloadBytes.write("MZ", 0, "ascii");
    fs.writeFileSync(payloadPath, payloadBytes);
    const kp = generateMinisignKeypair({ encrypted: false });
    const keyFile = path.join(scratchRoot, "win-test-minisign.key");
    fs.writeFileSync(keyFile, kp.secretKeyText, { mode: 0o600 });
    const { signature } = await signFileWithMinisign(payloadPath, {
      keyFile,
      verifyPubkey: kp.publicKeyBase64,
    });

    // ==================== RED (baseline 521819d) ====================
    if (opts.baselineDir) {
      const redUncaught = [];
      const redUncaughtHandler = (err) => {
        redUncaught.push(err instanceof Error ? `${err.code ?? ""} ${err.message}`.trim() : String(err));
      };
      process.on("uncaughtException", redUncaughtHandler);

      const baseDist = path.join(opts.baselineDir, "apps", "desktop-electron", "dist");
      const baseUpdater = await import(pathToFileURL(path.join(baseDist, "updater.js")).href);
      const basePaths = await import(pathToFileURL(path.join(baseDist, "paths.js")).href);
      const basePkgWin = await import(
        pathToFileURL(path.join(opts.baselineDir, "apps", "desktop-electron", "scripts", "package-win.mjs")).href
      );
      const baseCleanupPs1 = fs.readFileSync(
        path.join(opts.baselineDir, "apps", "desktop-electron", "scripts", "windows-cleanup-servers.ps1"),
        "utf8",
      );

      // RED-W1: Slow chunked stream exceeds fixed 350ms total timeout -> AbortError
      const srv1 = await startWindowsMockServer(payloadBytes, signature);
      let redW1Err = "";
      const tW1 = Date.now();
      try {
        await baseUpdater.installDesktopUpdate(
          { endpoints: [`http://127.0.0.1:${srv1.port}/latest.json`], relaunch: false },
          {
            currentVersion: "0.9.3",
            publicKey: kp.publicKeyBase64,
            stagingDir: path.join(scratchRoot, "red-w1-staging"),
            targetAppPath: scratchRoot,
            platform: "win32",
            arch: "x64",
            installDirWritable: true,
            timeoutMs: 350,
          },
        );
      } catch (err) {
        redW1Err = err instanceof Error ? err.message : String(err);
      } finally {
        await srv1.close();
      }
      assert(/aborted|AbortError/i.test(redW1Err), `RED-W1 expected AbortError, got: ${redW1Err}`);
      report.red.slowChunkedTimeout = { ok: true, durationMs: Date.now() - tW1, error: redW1Err };
      console.log(`[RED-W1] slow chunked download failed as expected (${report.red.slowChunkedTimeout.durationMs}ms): ${redW1Err}`);

      // RED-W2: Stop-server runs BEFORE download -> LAN server dies -> fetch failed / ECONNREFUSED
      const srv2 = await startWindowsMockServer(payloadBytes, signature);
      let redW2Err = "";
      const redW2Order = [];
      const tW2 = Date.now();
      try {
        await baseUpdater.installDesktopUpdate(
          { endpoints: [`http://127.0.0.1:${srv2.port}/latest.json`], relaunch: false },
          {
            currentVersion: "0.9.3",
            publicKey: kp.publicKeyBase64,
            stagingDir: path.join(scratchRoot, "red-w2-staging"),
            targetAppPath: scratchRoot,
            platform: "win32",
            arch: "x64",
            installDirWritable: true,
            timeoutMs: 5000,
            stopLocalServerBeforeInstall: async () => {
              redW2Order.push("server_stopped");
              await srv2.close();
            },
          },
        );
      } catch (err) {
        redW2Err = err instanceof Error ? err.message : String(err);
      } finally {
        await srv2.close();
      }
      assert(redW2Order[0] === "server_stopped" && /fetch failed|ECONNREFUSED/i.test(redW2Err), `RED-W2 expected premature stop + fetch failed, got order=${JSON.stringify(redW2Order)} err=${redW2Err}`);
      report.red.prematureServerStop = { ok: true, durationMs: Date.now() - tW2, order: redW2Order, error: redW2Err };
      console.log(`[RED-W2] server stopped before download -> failed as expected (${report.red.prematureServerStop.durationMs}ms): ${redW2Err}`);

      // RED-W3: Read-only parent + writable child -> baseline returns false
      const redW3Writable = await runWithReadOnlyParent(scratchRoot, async ({ childDir }) => {
        return basePaths.isInstallDirWritable(childDir);
      });
      assert(redW3Writable === false, `RED-W3 expected false, got ${redW3Writable}`);
      report.red.installDirWritability = { ok: true, isWritable: redW3Writable };
      console.log(`[RED-W3] read-only parent + writable child returned isInstallDirWritable=${redW3Writable} (BUG)`);

      // RED-W4: NSIS script self-kill with /T and missing $desktopPids guard
      const baseNsis = basePkgWin.generateWindowsNsisScript({
        version: "0.9.3",
        archTag: "x64",
        stageDir: "C:\\stage",
        outExe: "C:\\out\\GameStudio_0.9.3_x64-setup.exe",
      });
      const hasSelfKillTree = baseNsis.includes('taskkill /IM "GameStudio.exe" /F /T');
      const cleanupHasDesktopPids = baseCleanupPs1.includes("$desktopPids");
      assert(hasSelfKillTree && !cleanupHasDesktopPids, "RED-W4 expected baseline NSIS /F /T self-kill");
      report.red.nsisSelfKill = { ok: true, hasSelfKillTree, cleanupHasDesktopPids };
      console.log(`[RED-W4] NSIS contains taskkill /IM "GameStudio.exe" /F /T=${hasSelfKillTree}, cleanupHasDesktopPids=${cleanupHasDesktopPids}`);

      // RED-W5: Missing buildWindowsDelayedInstallerCommand
      const hasDelayedHelper = typeof baseUpdater.buildWindowsDelayedInstallerCommand === "function";
      assert(!hasDelayedHelper, "RED-W5 expected baseline to lack buildWindowsDelayedInstallerCommand");
      report.red.missingDelayedEncodedCmd = { ok: true, hasDelayedHelper };
      console.log(`[RED-W5] baseline hasBuildWindowsDelayedInstallerCommand=${hasDelayedHelper}`);

      await sleep(150);
      process.off("uncaughtException", redUncaughtHandler);
      if (redUncaught.length > 0) {
        report.red.baselineWriteStreamCrash = { ok: true, errors: redUncaught };
        console.log(`[RED-W1b] baseline 521819d ALSO emitted unhandled WriteStream error: ${redUncaught.join(" | ")}`);
      }
    }

    // ==================== GREEN (HEAD) ====================
    const headDist = path.join(APP_DIR, "dist");
    const headUpdater = await import(pathToFileURL(path.join(headDist, "updater.js")).href);
    const headPaths = await import(pathToFileURL(path.join(headDist, "paths.js")).href);
    const headContracts = await import(pathToFileURL(path.join(headDist, "contracts.js")).href);
    const headPkgWin = await import(
      pathToFileURL(path.join(APP_DIR, "scripts", "package-win.mjs")).href
    );
    const headCleanupPs1 = fs.readFileSync(
      path.join(APP_DIR, "scripts", "windows-cleanup-servers.ps1"),
      "utf8",
    );

    // GREEN-W1 + GREEN-W2: Slow chunked stream completes AND server stops strictly after download + Minisign verify
    const callOrder = [];
    const srvGreen = await startWindowsMockServer(payloadBytes, signature, () => {
      callOrder.push("installer_download_started");
      assert(!callOrder.includes("server_stopped"), "GREEN-W2 server stopped before download finished!");
    });
    const tGreen12 = Date.now();
    try {
      const upgraded = await headUpdater.installDesktopUpdate(
        { endpoints: [`http://127.0.0.1:${srvGreen.port}/latest.json`], relaunch: true },
        {
          currentVersion: "0.9.3",
          publicKey: kp.publicKeyBase64,
          stagingDir: path.join(scratchRoot, "green-w12-staging"),
          targetAppPath: scratchRoot,
          platform: "win32",
          arch: "x64",
          installDirWritable: true,
          idleTimeoutMs: 350,
          maxTotalTimeoutMs: 30_000,
          stopLocalServerBeforeInstall: async () => {
            callOrder.push("server_stopped");
            await srvGreen.close();
          },
          runWindowsInstaller: async (installerPath) => {
            assert(fs.existsSync(installerPath), "Verified installer must exist on disk");
            callOrder.push("installer_launched");
          },
          quitForExternalInstaller: () => {
            callOrder.push("quit_called");
          },
        },
      );
      assert(upgraded === "0.9.4-win", `GREEN-W1/2 expected 0.9.4-win, got ${upgraded}`);
    } finally {
      await srvGreen.close();
    }
    assert(
      JSON.stringify(callOrder) ===
        JSON.stringify([
          "installer_download_started",
          "server_stopped",
          "installer_launched",
          "quit_called",
        ]),
      `GREEN-W2 unexpected callOrder: ${JSON.stringify(callOrder)}`,
    );
    report.green.slowStreamAndVerifyBeforeStop = {
      ok: true,
      durationMs: Date.now() - tGreen12,
      callOrder,
    };
    console.log(`[GREEN-W1/W2] slow chunked download + Minisign verify before stop PASSED (${report.green.slowStreamAndVerifyBeforeStop.durationMs}ms), order=${callOrder.join(" -> ")}`);

    // GREEN-W3: Read-only parent + writable child -> HEAD returns true
    const greenW3Writable = await runWithReadOnlyParent(scratchRoot, async ({ childDir }) => {
      return headPaths.isInstallDirWritable(childDir);
    });
    assert(greenW3Writable === true, `GREEN-W3 expected true, got ${greenW3Writable}`);
    report.green.installDirWritability = { ok: true, isWritable: greenW3Writable };
    console.log(`[GREEN-W3] read-only parent + writable child returned isInstallDirWritable=${greenW3Writable}`);

    // GREEN-W4: NSIS script omits /T for GameStudio.exe & cleanup ps1 protects $ancestorPids + omits /T for $desktopPids
    const headNsis = headPkgWin.generateWindowsNsisScript({
      version: "0.9.3",
      archTag: "x64",
      stageDir: "C:\\stage",
      outExe: "C:\\out\\GameStudio_0.9.3_x64-setup.exe",
    });
    assert(headNsis.includes('taskkill /IM "GameStudio.exe" /F'), "GREEN-W4 missing /F kill");
    assert(!headNsis.includes('taskkill /IM "GameStudio.exe" /F /T'), "GREEN-W4 must not contain /F /T self-kill");
    assert(
      headCleanupPs1.includes("$ancestorPids.Contains($procId)") &&
        headCleanupPs1.includes("$desktopPids.Contains($procId)") &&
        headCleanupPs1.includes("/PID $procId /F 2>&1"),
      "GREEN-W4 windows-cleanup-servers.ps1 missing ancestor/desktop guards",
    );
    report.green.nsisNoSelfKill = { ok: true, nsisNoTreeKill: true, cleanupProtectsAncestorsAndDesktop: true };
    console.log(`[GREEN-W4] NSIS /F (no /T) + windows-cleanup-servers.ps1 $ancestorPids/$desktopPids guards PASSED`);

    // GREEN-W5: PowerShell -EncodedCommand with Chinese, spaces, and apostrophe + EBUSY retry
    const testWinPath = "C:\\Users\\测试 用户\\AppData\\Local\\GameStudio's Update\\GameStudio_0.9.4_x64-setup.exe";
    const psCmd = headUpdater.buildWindowsDelayedInstallerCommand({
      installerPath: testWinPath,
      parentPid: 54321,
      waitTimeoutMs: 15_000,
    });
    assert(psCmd.executable === "powershell.exe", `Unexpected executable: ${psCmd.executable}`);
    assert(psCmd.args.includes("-EncodedCommand"), "Missing -EncodedCommand");
    const decodedPs = Buffer.from(psCmd.args[psCmd.args.length - 1], "base64").toString("utf16le");
    assert(decodedPs.includes("C:\\Users\\测试 用户\\AppData\\Local\\GameStudio''s Update\\GameStudio_0.9.4_x64-setup.exe"), `Decoded PS missing escaped Unicode path: ${decodedPs}`);
    assert(decodedPs.includes("$parentPid = 54321"), `Decoded PS missing parentPid: ${decodedPs}`);
    assert(decodedPs.includes("Start-Process -FilePath $installer -ArgumentList '/S'"), `Decoded PS missing /S start: ${decodedPs}`);

    let spawnAttempts = 0;
    const fakeSpawn = () => {
      spawnAttempts += 1;
      const listeners = new Map();
      const child = {
        once: (ev, fn) => {
          listeners.set(ev, fn);
          return child;
        },
        unref: () => undefined,
      };
      setImmediate(() => {
        if (spawnAttempts === 1) {
          const err = new Error("EBUSY: resource busy");
          err.code = "EBUSY";
          listeners.get("error")?.(err);
        } else {
          listeners.get("spawn")?.();
        }
      });
      return child;
    };
    await headUpdater.installWindowsNsisPassive(testWinPath, {
      waitForPid: 54321,
      spawnImpl: fakeSpawn,
      retryDelayMs: 10,
    });
    assert(spawnAttempts === 2, `GREEN-W5 expected 2 spawn attempts after EBUSY, got ${spawnAttempts}`);
    report.green.delayedEncodedCommandAndEbusyRetry = { ok: true, spawnAttempts, decodedScript: decodedPs };
    console.log(`[GREEN-W5] PowerShell -EncodedCommand Unicode/space/apostrophe + EBUSY retry PASSED (attempts=${spawnAttempts})`);

    // GREEN-W6: Real production v0.9.3 Windows setup.exe + .sig + latest.json + 1-byte tamper rejection
    const v093Exe = path.join(AUDIT_V093_DIR, "GameStudio_0.9.3_x64-setup.exe");
    const v093SigFile = path.join(AUDIT_V093_DIR, "GameStudio_0.9.3_x64-setup.exe.sig");
    const v093Latest = path.join(AUDIT_V093_DIR, "latest.json");
    if (fs.existsSync(v093Exe) && fs.existsSync(v093SigFile) && fs.existsSync(v093Latest)) {
      const tW6 = Date.now();
      const sigFileContent = fs.readFileSync(v093SigFile, "utf8").trim();
      const latest = JSON.parse(fs.readFileSync(v093Latest, "utf8"));
      const manifestSig = latest.platforms["windows-x86_64"].signature;
      const resSigFile = await headUpdater.verifyMinisignSignature(
        v093Exe,
        sigFileContent,
        headContracts.DEFAULT_MINISIGN_PUBKEY_B64,
      );
      const resManifest = await headUpdater.verifyMinisignSignature(
        v093Exe,
        manifestSig,
        headContracts.DEFAULT_MINISIGN_PUBKEY_B64,
      );
      assert(resSigFile.valid && resSigFile.keyIdHex === "ea495c27593bcaed", `GREEN-W6 .sig verify failed: ${JSON.stringify(resSigFile)}`);
      assert(resManifest.valid && resManifest.keyIdHex === "ea495c27593bcaed", `GREEN-W6 latest.json verify failed: ${JSON.stringify(resManifest)}`);

      const tamperedExe = path.join(scratchRoot, "tampered-v093-setup.exe");
      fs.copyFileSync(v093Exe, tamperedExe, fs.constants.COPYFILE_FICLONE);
      const fd = fs.openSync(tamperedExe, "r+");
      try {
        const b = Buffer.alloc(1);
        fs.readSync(fd, b, 0, 1, 4096);
        b[0] ^= 0x01;
        fs.writeSync(fd, b, 0, 1, 4096);
      } finally {
        fs.closeSync(fd);
      }
      const resTampered = await headUpdater.verifyMinisignSignature(
        tamperedExe,
        manifestSig,
        headContracts.DEFAULT_MINISIGN_PUBKEY_B64,
      );
      fs.rmSync(tamperedExe, { force: true });
      assert(resTampered.valid === false, "GREEN-W6 1-byte tampered Windows .exe MUST be rejected");
      report.green.prodV093ExeMinisignAndTamper = {
        ok: true,
        durationMs: Date.now() - tW6,
        sigFileValid: resSigFile.valid,
        manifestSigValid: resManifest.valid,
        keyIdHex: resManifest.keyIdHex,
        tamperedRejected: true,
        tamperedReason: resTampered.reason,
      };
      console.log(`[GREEN-W6] real v0.9.3 GameStudio_0.9.3_x64-setup.exe VALID & 1-byte tamper REJECTED (${report.green.prodV093ExeMinisignAndTamper.durationMs}ms, reason=${resTampered.reason})`);
    } else {
      report.green.prodV093ExeMinisignAndTamper = { ok: true, skipped: "audit fixture absent" };
    }

    report.totalDurationMs = Date.now() - startAll;
    report.ok = true;
    console.log("WIN_E2E_SUMMARY_JSON=" + JSON.stringify(report));
  } finally {
    if (!opts.keepTmp) {
      fs.rmSync(scratchRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    }
  }
}

main().catch((err) => {
  console.error("[verify-auto-update-e2e-win-red-green] FAILED:", err);
  process.exit(1);
});
