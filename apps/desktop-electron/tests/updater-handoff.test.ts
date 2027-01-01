import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendHandoffErrorLog,
  handoffStateFilePath,
  readUpdateHandoffState,
  reconcileUpdateHandoffStateOnStartup,
  resolveBundledHandoffNodeBinary,
  stageAndLaunchWindowsUpdateHandoff,
  waitForHandoffHelperReady,
  writeUpdateHandoffState,
} from "../src/updater-handoff.js";
import {
  buildWindowsNsisSilentSpawnSpec,
  redactHandoffSensitiveString,
  runHandoffWorkerFromConfig,
} from "../src/updater-handoff-worker.js";
import { cleanupStaleStagingFiles } from "../src/updater.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(d);
  return d;
}

function readNdjsonLines(filePath: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function waitForFile(filePath: string, timeoutMs = 6000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Scheme B updater handoff — static guards & Item-129 compliance", () => {
  it("contains zero DETACHED_PROCESS and zero powershell in updater.ts and window-controller.ts", () => {
    const updaterSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/updater.ts"),
      "utf8",
    );
    const winCtrlSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/window-controller.ts"),
      "utf8",
    );
    expect(updaterSrc).not.toMatch(/DETACHED_PROCESS/);
    expect(updaterSrc).not.toMatch(/powershell/i);
    expect(winCtrlSrc).not.toMatch(/DETACHED_PROCESS/);
    expect(winCtrlSrc).not.toMatch(/powershell/i);
  });

  it("keeps handoff modules free of forbidden diagnostic labels and network egress APIs", () => {
    const forbiddenLabelRe = new RegExp(
      ["tele", "metry"].join("") + "|" + ["遥", "测"].join(""),
      "i",
    );
    const networkRe =
      /\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon)\s*\(|node:(?:http|https|http2|net|tls|dgram)\b|\bnet\.request\s*\(/;

    for (const rel of ["../src/updater-handoff.ts", "../src/updater-handoff-worker.ts"]) {
      const full = path.resolve(import.meta.dirname, rel);
      const src = fs.readFileSync(full, "utf8");
      expect(src).not.toMatch(forbiddenLabelRe);
      expect(src).not.toMatch(networkRe);
    }

    // Worker must stay 100% self-contained with zero relative imports so it can be copied to .mjs
    const workerSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/updater-handoff-worker.ts"),
      "utf8",
    );
    expect(workerSrc).not.toMatch(/from\s+["']\.\//);
  });

  it("redacts secrets and writes Item-129 error-only NDJSON strictly under dataDir/logs", () => {
    const dataDir = mkTempDir("gs-handoff-errlog-");
    const dirtyMessage =
      "Failed with Bearer super-secret-jwt studio_session=abc123def sk-ant-1234567890abcdef https://user:pw@example.com/setup.exe ghp_1234567890abcdefghijkl password=myPass!9";
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("super-secret-jwt");
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("abc123def");
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("sk-ant-1234567890abcdef");
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("user:pw@");
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("ghp_1234567890abcdefghijkl");
    expect(redactHandoffSensitiveString(dirtyMessage)).not.toContain("myPass!9");

    const { errorLogPath } = appendHandoffErrorLog({
      dataDir,
      handoffId: "h-redact-1",
      platform: "win32",
      phase: "applying",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      errorCode: "INSTALLER_EXIT_NONZERO",
      errorMessage: dirtyMessage,
      payload: {
        authorization: "Bearer should-not-leak",
        cookie: "studio_session=secretcookie",
        nested: { apiKey: "AIzaSySecret12345678901234567890", exitCode: 5 },
      },
      now: new Date("2027-01-02T03:04:05.000Z"),
    });

    expect(errorLogPath).toBe(path.join(dataDir, "logs", "error-2027-01-02.ndjson"));
    const rows = readNdjsonLines(errorLogPath);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.level).toBe("error");
    expect(row.domain).toBe("system");
    expect(row.event).toBe("desktop.updater.handoff_failed");
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain("super-secret-jwt");
    expect(serialized).not.toContain("should-not-leak");
    expect(serialized).not.toContain("secretcookie");
    expect(serialized).not.toContain("AIzaSySecret12345678901234567890");
    expect(serialized).not.toContain("myPass!9");
  });
});

describe("NSIS /S /NORUN /D= command builder", () => {
  it("constructs verbatim unquoted /D= as last argument for plain and space/Unicode paths", () => {
    const plain = buildWindowsNsisSilentSpawnSpec({
      installerPath: "C:\\Users\\Alice\\staging\\update-0.9.6-setup.exe",
      installDir: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio",
      cwd: "C:\\Users\\Alice\\staging",
    });
    expect(plain.windowsVerbatimArguments).toBe(true);
    expect(plain.windowsHide).toBe(true);
    expect(plain.cwd).toBe("C:\\Users\\Alice\\staging");
    expect(plain.argv0).toBe("C:\\Users\\Alice\\staging\\update-0.9.6-setup.exe");
    expect(plain.args).toEqual([
      "/S",
      "/NORUN",
      "/D=C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio",
    ]);

    const spaced = buildWindowsNsisSilentSpawnSpec({
      installerPath: "C:\\Users\\测试 用户\\staging dir\\GameStudio's setup.exe",
      installDir: "\\\\?\\C:\\Users\\测试 用户\\Program Files\\GameStudio's App\\",
      cwd: "C:\\Users\\测试 用户\\staging dir",
    });
    expect(spaced.windowsVerbatimArguments).toBe(true);
    expect(spaced.windowsHide).toBe(true);
    expect(spaced.argv0).toBe('"C:\\Users\\测试 用户\\staging dir\\GameStudio\'s setup.exe"');
    const lastArg = spaced.args[spaced.args.length - 1]!;
    expect(lastArg).toBe("/D=C:\\Users\\测试 用户\\Program Files\\GameStudio's App");
    expect(lastArg).not.toContain('"');
    expect(spaced.args.slice(0, 2)).toEqual(["/S", "/NORUN"]);

    // Preserve root drive backslash
    const rootDrive = buildWindowsNsisSilentSpawnSpec({
      installerPath: "C:\\setup.exe",
      installDir: "D:\\",
      cwd: "C:\\",
    });
    expect(rootDrive.args[2]).toBe("/D=D:\\");

    expect(() =>
      buildWindowsNsisSilentSpawnSpec({
        installerPath: "C:\\setup.exe",
        installDir: 'C:\\Bad"Path',
        cwd: "C:\\",
      }),
    ).toThrow(/installDir/);
    expect(() =>
      buildWindowsNsisSilentSpawnSpec({
        installerPath: "C:\\setup.exe",
        installDir: "C:\\Bad\nPath",
        cwd: "C:\\",
      }),
    ).toThrow(/installDir/);
  });
});

describe("Handoff state machine, readiness handshake & startup reconciliation", () => {
  it("resolves helper_ready, aborts on timeout, and aborts early on dead helper PID", async () => {
    const userDataDir = mkTempDir("gs-handoff-handshake-");
    const statePath = handoffStateFilePath(userDataDir);

    writeUpdateHandoffState(userDataDir, {
      handoffId: "h-ok",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "spawning_helper",
      phaseHistory: ["spawning_helper"],
      helperPid: null,
      stagedArtifactPath: null,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });

    setTimeout(() => {
      writeUpdateHandoffState(userDataDir, {
        handoffId: "h-ok",
        platform: "win32",
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        phase: "helper_ready",
        phaseHistory: ["spawning_helper", "helper_ready"],
        helperPid: process.pid,
        stagedArtifactPath: null,
        errorCode: null,
        errorMessage: null,
        errorLogPath: null,
        updatedAt: new Date().toISOString(),
        acknowledged: false,
      });
    }, 60);

    const ready = await waitForHandoffHelperReady({
      statePath,
      handoffId: "h-ok",
      expectedPid: process.pid,
      timeoutMs: 1500,
      pollIntervalMs: 20,
    });
    expect(ready.phase).toBe("helper_ready");
    expect(ready.helperPid).toBe(process.pid);

    // Timeout
    writeUpdateHandoffState(userDataDir, {
      handoffId: "h-timeout",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "spawning_helper",
      phaseHistory: ["spawning_helper"],
      helperPid: null,
      stagedArtifactPath: null,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });
    await expect(
      waitForHandoffHelperReady({
        statePath,
        handoffId: "h-timeout",
        timeoutMs: 180,
        pollIntervalMs: 20,
      }),
    ).rejects.toThrow(/HANDOFF_HANDSHAKE_TIMEOUT|超时/);

    // Early exit
    await expect(
      waitForHandoffHelperReady({
        statePath,
        handoffId: "h-dead",
        expectedPid: 99999999,
        timeoutMs: 1500,
        pollIntervalMs: 20,
        earlyExitGraceMs: 40,
        isPidAliveFn: () => false,
      }),
    ).rejects.toThrow(/HANDOFF_HELPER_EXITED_EARLY|提前退出/);
  });

  it("protects unacknowledged failed staged installer on startup and cleans up once upgraded", () => {
    const work = mkTempDir("gs-handoff-reconcile-");
    const userDataDir = path.join(work, "user-data");
    const dataDir = path.join(work, "data");
    const stagingDir = path.join(userDataDir, "updater-staging");
    fs.mkdirSync(stagingDir, { recursive: true });

    const failedPkg = path.join(stagingDir, "update-0.9.6-123-setup.exe");
    const stalePkg = path.join(stagingDir, "update-0.9.1-old-setup.exe");
    const staleWorker = path.join(stagingDir, "gs-updater-handoff-old.mjs");
    fs.writeFileSync(failedPkg, "verified-installer");
    fs.writeFileSync(stalePkg, "stale-installer");
    fs.writeFileSync(staleWorker, "old-worker");
    const oldTime = new Date(Date.now() - 3 * 60 * 60 * 1000);
    fs.utimesSync(failedPkg, oldTime, oldTime);
    fs.utimesSync(stalePkg, oldTime, oldTime);
    fs.utimesSync(staleWorker, oldTime, oldTime);

    writeUpdateHandoffState(userDataDir, {
      handoffId: "h-fail-1",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "failed",
      phaseHistory: ["spawning_helper", "helper_ready", "applying", "failed"],
      helperPid: 99999999,
      stagedArtifactPath: failedPkg,
      stagedSignature: "fake-sig",
      errorCode: "INSTALLER_EXIT_NONZERO",
      errorMessage: "exit 5",
      errorLogPath: path.join(dataDir, "logs", "error-2027-01-01.ndjson"),
      updatedAt: oldTime.toISOString(),
      acknowledged: false,
    });

    const resOld = reconcileUpdateHandoffStateOnStartup({
      userDataDir,
      dataDir,
      stagingDir,
      currentVersion: "0.9.4",
    });
    expect(resOld.state?.phase).toBe("failed");
    expect(resOld.state?.acknowledged).toBe(false);
    expect(resOld.preservePaths).toContain(path.resolve(failedPkg));

    cleanupStaleStagingFiles(stagingDir, {
      maxAgeMs: 60 * 60 * 1000,
      preservePaths: resOld.preservePaths,
    });
    expect(fs.existsSync(failedPkg)).toBe(true);
    expect(fs.existsSync(stalePkg)).toBe(false);
    expect(fs.existsSync(staleWorker)).toBe(false);

    // Interrupted non-terminal handoff with dead helper becomes failed + Item-129 error log
    writeUpdateHandoffState(userDataDir, {
      handoffId: "h-int-1",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "applying",
      phaseHistory: ["spawning_helper", "helper_ready", "applying"],
      helperPid: 99999999,
      stagedArtifactPath: failedPkg,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: oldTime.toISOString(),
      acknowledged: false,
    });
    const resInt = reconcileUpdateHandoffStateOnStartup({
      userDataDir,
      dataDir,
      stagingDir,
      currentVersion: "0.9.4",
      isPidAliveFn: () => false,
    });
    expect(resInt.state?.phase).toBe("failed");
    expect(resInt.state?.errorCode).toBe("HANDOFF_INTERRUPTED");
    expect(resInt.state?.errorLogPath && fs.existsSync(resInt.state.errorLogPath)).toBe(true);
    expect(resInt.preservePaths).toContain(path.resolve(failedPkg));

    // When new version boots (currentVersion >= targetVersion), mark succeeded + acknowledged & clean staging
    const resUpgraded = reconcileUpdateHandoffStateOnStartup({
      userDataDir,
      dataDir,
      stagingDir,
      currentVersion: "0.9.6",
    });
    expect(resUpgraded.state?.phase).toBe("succeeded");
    expect(resUpgraded.state?.acknowledged).toBe(true);
    expect(fs.existsSync(failedPkg)).toBe(false);
  });

  it("stages B1a node binary copy + worker + config and aborts quit when handshake fails", async () => {
    const work = mkTempDir("gs-handoff-stage-win-");
    const userDataDir = path.join(work, "user-data");
    const dataDir = path.join(work, "data");
    const stagingDir = path.join(userDataDir, "updater-staging");
    const installDir = path.join(work, "install");
    const resourceDir = path.join(installDir, "resources");
    const bundledNodeDir = path.join(resourceDir, "server-runtime", "bin");
    fs.mkdirSync(bundledNodeDir, { recursive: true });
    fs.mkdirSync(stagingDir, { recursive: true });

    const fakeBundledNode = path.join(bundledNodeDir, "node.exe");
    fs.writeFileSync(fakeBundledNode, "FAKE-NODE-EXE-CONTENT");
    const installerPath = path.join(stagingDir, "update-0.9.6-setup.exe");
    fs.writeFileSync(installerPath, "MZ-FAKE-SETUP");

    const resolvedNode = resolveBundledHandoffNodeBinary({
      platform: "win32",
      resourceDir,
      targetAppPath: installDir,
      studioRoot: null,
      env: {},
    });
    expect(resolvedNode).toBe(fakeBundledNode);

    const calls: Array<{ exePath: string; args?: string[]; cwd?: string }> = [];
    await expect(
      stageAndLaunchWindowsUpdateHandoff({
        userDataDir,
        dataDir,
        stagingDir,
        installDir,
        appExecutablePath: path.join(installDir, "GameStudio.exe"),
        installerPath,
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        parentPid: process.pid,
        resourceDir,
        stagedSignature: "sig-b64",
        stagedEndpoint: "https://example.com/latest.json",
        handshakeTimeoutMs: 220,
        nativeSpawner: (opts) => {
          calls.push({ exePath: opts.exePath, args: opts.args, cwd: opts.cwd });
          return { ok: true, pid: process.pid }; // never writes helper_ready -> timeout!
        },
      }),
    ).rejects.toThrow(/HANDOFF_HANDSHAKE_TIMEOUT|超时/);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.cwd).toBe(stagingDir);
    expect(path.basename(calls[0]!.exePath)).toMatch(/^gs-handoff-node-.*\.exe$/);
    expect(fs.existsSync(installerPath)).toBe(true); // preserved for retry!
    const state = readUpdateHandoffState(userDataDir);
    expect(state?.phase).toBe("failed");
    expect(state?.acknowledged).toBe(false);
    expect(state?.errorLogPath && fs.existsSync(state.errorLogPath)).toBe(true);
    expect(state?.stagedArtifactPath).toBe(installerPath);
  });
});

describe("Real handoff worker execution (synthetic installer & macOS open mocks)", () => {
  // POSIX #!/bin/sh mock executables require shell-less execve; real Windows PE
  // execution is verified end-to-end by verify-desktop-electron-windows-packaged.mjs Phase E2/E3.
  it.skipIf(process.platform === "win32")("runs windows_nsis_upgrade success path: waits parent, passes /S /NORUN /D=, verifies version, relaunches new app, cleans staging", async () => {
    const work = mkTempDir("gs-worker-win-ok-");
    const userDataDir = path.join(work, "user-data");
    const dataDir = path.join(work, "data");
    const stagingDir = path.join(userDataDir, "updater-staging");
    const installDir = path.join(work, "GameStudio Install");
    const pkgDir = path.join(installDir, "resources", "app");
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "0.9.4" }));

    const installerReceipt = path.join(work, "installer-receipt.json");
    const relaunchReceipt = path.join(work, "relaunch-receipt.json");
    const mockInstaller = path.join(stagingDir, "update-0.9.6-setup.sh");
    fs.writeFileSync(
      mockInstaller,
      `#!/bin/sh
echo "$*" > "${installerReceipt}"
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p,JSON.stringify({version:'0.9.6'}));" "${path.join(pkgDir, "package.json")}"
exit 0
`,
      { mode: 0o755 },
    );
    const mockApp = path.join(installDir, "GameStudio");
    fs.writeFileSync(
      mockApp,
      `#!/bin/sh
echo "$$|$*" > "${relaunchReceipt}"
exit 0
`,
      { mode: 0o755 },
    );

    const fakeParent = spawn(process.execPath, ["-e", "setTimeout(()=>process.exit(0), 150)"], {
      stdio: "ignore",
      windowsHide: true,
    });
    const statePath = handoffStateFilePath(userDataDir);
    const configPath = path.join(stagingDir, "gs-handoff-config-testok.json");
    const workerPath = path.join(stagingDir, "gs-updater-handoff-testok.mjs");
    fs.writeFileSync(workerPath, "// placeholder");

    writeUpdateHandoffState(userDataDir, {
      handoffId: "testok",
      platform: "win32",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "spawning_helper",
      phaseHistory: ["spawning_helper"],
      helperPid: null,
      stagedArtifactPath: mockInstaller,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        mode: "windows_nsis_upgrade",
        handoffId: "testok",
        platform: "win32",
        statePath,
        dataDir,
        stagingDir,
        installDir,
        parentPid: fakeParent.pid,
        installerPath: mockInstaller,
        appExecutablePath: mockApp,
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        configPath,
        workerScriptPath: workerPath,
        useDirectWin32NsisArgs: false,
        settleDelayMs: 20,
        retryDelayMs: 10,
      }),
    );

    await runHandoffWorkerFromConfig(configPath);
    const state = readUpdateHandoffState(userDataDir);
    expect(state?.phase).toBe("succeeded");
    expect(state?.phaseHistory).toEqual([
      "spawning_helper",
      "helper_ready",
      "waiting_parent",
      "applying",
      "verifying_version",
      "relaunching",
      "succeeded",
    ]);
    expect(await waitForFile(installerReceipt)).toBe(true);
    expect(fs.readFileSync(installerReceipt, "utf8").trim()).toBe(`/S /NORUN /D=${installDir}`);
    expect(await waitForFile(relaunchReceipt)).toBe(true);
    expect(fs.readFileSync(relaunchReceipt, "utf8").trim()).toContain("--replace-existing");
    expect(fs.existsSync(mockInstaller)).toBe(false);
    expect(fs.existsSync(configPath)).toBe(false);
    expect(fs.existsSync(workerPath)).toBe(false);
    // Item 129: success path creates zero error log files
    expect(fs.existsSync(path.join(dataDir, "logs"))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("handles installer exit code 5 and version mismatch by writing Item-129 error log, preserving staged installer, and auto-relaunching old app", async () => {
    for (const scenario of [
      { name: "exit5", exitCode: 5, newVer: "0.9.4", expectCode: "INSTALLER_EXIT_NONZERO" },
      { name: "vermismatch", exitCode: 0, newVer: "0.9.4", expectCode: "VERSION_VERIFY_MISMATCH" },
    ]) {
      const work = mkTempDir(`gs-worker-win-${scenario.name}-`);
      const userDataDir = path.join(work, "user-data");
      const dataDir = path.join(work, "data");
      const stagingDir = path.join(userDataDir, "updater-staging");
      const installDir = path.join(work, "install");
      const pkgDir = path.join(installDir, "resources", "app");
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ version: "0.9.4" }));

      const fallbackReceipt = path.join(work, "fallback-receipt.txt");
      const mockInstaller = path.join(stagingDir, `update-${scenario.name}.sh`);
      fs.writeFileSync(
        mockInstaller,
        `#!/bin/sh
node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({version:'${scenario.newVer}'}));" "${path.join(pkgDir, "package.json")}"
exit ${scenario.exitCode}
`,
        { mode: 0o755 },
      );
      const mockApp = path.join(installDir, "GameStudio");
      fs.writeFileSync(
        mockApp,
        `#!/bin/sh
echo "fallback|$*" > "${fallbackReceipt}"
exit 0
`,
        { mode: 0o755 },
      );

      const statePath = handoffStateFilePath(userDataDir);
      const configPath = path.join(stagingDir, "gs-handoff-config.json");
      writeUpdateHandoffState(userDataDir, {
        handoffId: scenario.name,
        platform: "win32",
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        phase: "spawning_helper",
        phaseHistory: ["spawning_helper"],
        helperPid: null,
        stagedArtifactPath: mockInstaller,
        stagedSignature: "sig-ok",
        errorCode: null,
        errorMessage: null,
        errorLogPath: null,
        updatedAt: new Date().toISOString(),
        acknowledged: false,
      });
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          mode: "windows_nsis_upgrade",
          handoffId: scenario.name,
          platform: "win32",
          statePath,
          dataDir,
          stagingDir,
          installDir,
          parentPid: 99999999,
          installerPath: mockInstaller,
          appExecutablePath: mockApp,
          fromVersion: "0.9.4",
          targetVersion: "0.9.6",
          configPath,
          useDirectWin32NsisArgs: false,
          settleDelayMs: 10,
          retryDelayMs: 5,
        }),
      );

      await runHandoffWorkerFromConfig(configPath);
      const state = readUpdateHandoffState(userDataDir);
      expect(state?.phase).toBe("failed");
      expect(state?.acknowledged).toBe(false);
      expect(state?.errorCode).toBe(scenario.expectCode);
      expect(state?.errorLogPath && fs.existsSync(state.errorLogPath)).toBe(true);
      expect(fs.existsSync(mockInstaller)).toBe(true);
      expect(await waitForFile(fallbackReceipt)).toBe(true);
      expect(fs.readFileSync(fallbackReceipt, "utf8")).toContain("fallback|--replace-existing");

      const logRows = readNdjsonLines(state!.errorLogPath!);
      expect(logRows).toHaveLength(1);
      expect(logRows[0]!.level).toBe("error");
      expect(logRows[0]!.event).toBe("desktop.updater.handoff_failed");
    }
  });

  it.skipIf(process.platform === "win32")("retries macos_relaunch open command on transient failure and records Item-129 log on permanent failure", async () => {
    const work = mkTempDir("gs-worker-mac-");
    const userDataDir = path.join(work, "user-data");
    const dataDir = path.join(work, "data");
    const stagingDir = path.join(userDataDir, "updater-staging");
    fs.mkdirSync(stagingDir, { recursive: true });
    const countFile = path.join(work, "open-count.txt");
    const openMock = path.join(work, "mock-open.sh");
    fs.writeFileSync(
      openMock,
      `#!/bin/sh
c=0
if [ -f "${countFile}" ]; then c=$(cat "${countFile}"); fi
c=$((c+1))
echo "$c" > "${countFile}"
if [ "$c" -lt 2 ]; then exit 1; fi
echo "$*" > "${work}/open-args.txt"
exit 0
`,
      { mode: 0o755 },
    );

    const statePath = handoffStateFilePath(userDataDir);
    const configPath = path.join(stagingDir, "mac-cfg.json");
    writeUpdateHandoffState(userDataDir, {
      handoffId: "mac-ok",
      platform: "darwin",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "spawning_helper",
      phaseHistory: ["spawning_helper"],
      helperPid: null,
      stagedArtifactPath: null,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        mode: "macos_relaunch",
        handoffId: "mac-ok",
        platform: "darwin",
        statePath,
        dataDir,
        stagingDir,
        parentPid: 99999999,
        targetAppPath: "/tmp/GameStudio.app",
        openBinary: openMock,
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        configPath,
        settleDelayMs: 10,
        retryDelayMs: 5,
      }),
    );
    await runHandoffWorkerFromConfig(configPath);
    expect(readUpdateHandoffState(userDataDir)?.phase).toBe("succeeded");
    expect(fs.readFileSync(countFile, "utf8").trim()).toBe("2");
    expect(fs.readFileSync(path.join(work, "open-args.txt"), "utf8").trim()).toBe(
      "-n /tmp/GameStudio.app --args --replace-existing",
    );

    // Permanent failure
    const openFail = path.join(work, "mock-open-fail.sh");
    fs.writeFileSync(openFail, "#!/bin/sh\nexit 7\n", { mode: 0o755 });
    const configFail = path.join(stagingDir, "mac-cfg-fail.json");
    writeUpdateHandoffState(userDataDir, {
      handoffId: "mac-fail",
      platform: "darwin",
      fromVersion: "0.9.4",
      targetVersion: "0.9.6",
      phase: "spawning_helper",
      phaseHistory: ["spawning_helper"],
      helperPid: null,
      stagedArtifactPath: null,
      errorCode: null,
      errorMessage: null,
      errorLogPath: null,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    });
    fs.writeFileSync(
      configFail,
      JSON.stringify({
        mode: "macos_relaunch",
        handoffId: "mac-fail",
        platform: "darwin",
        statePath,
        dataDir,
        stagingDir,
        parentPid: 99999999,
        targetAppPath: "/tmp/GameStudio.app",
        openBinary: openFail,
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        configPath: configFail,
        settleDelayMs: 10,
        retryDelayMs: 5,
      }),
    );
    await runHandoffWorkerFromConfig(configFail);
    const failedState = readUpdateHandoffState(userDataDir);
    expect(failedState?.phase).toBe("failed");
    expect(failedState?.errorLogPath && fs.existsSync(failedState.errorLogPath)).toBe(true);
  });

  it("skips relaunch_only when a different live instance already owns the lock", async () => {
    const work = mkTempDir("gs-worker-relaunch-lock-");
    const statePath = path.join(work, "relaunch-state.json");
    const configPath = path.join(work, "relaunch-cfg.json");
    const lockPath = path.join(work, "instance.lock");
    const receiptPath = path.join(work, "unexpected-relaunch.txt");
    const openMock = path.join(work, "mock-open.sh");
    fs.writeFileSync(openMock, `#!/bin/sh\necho launched > "${receiptPath}"\n`, { mode: 0o755 });
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid }), "utf8");

    fs.writeFileSync(
      configPath,
      JSON.stringify({
        mode: "relaunch_only",
        handoffId: "rl-1",
        platform: "darwin",
        statePath,
        dataDir: work,
        stagingDir: work,
        parentPid: 99999999,
        targetAppPath: "/tmp/GameStudio.app",
        openBinary: openMock,
        instanceLockPath: lockPath,
        configPath,
        settleDelayMs: 10,
        retryDelayMs: 5,
      }),
    );
    await runHandoffWorkerFromConfig(configPath);
    expect(fs.existsSync(receiptPath)).toBe(false);
  });
});
