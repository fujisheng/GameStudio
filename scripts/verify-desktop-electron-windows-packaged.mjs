#!/usr/bin/env node
/**
 * End-to-end Windows packaged-app verification harness (runs on win32 CI / Windows hosts).
 *
 * Covers the real user install + launch + upgrade path:
 * - Phase A: Silent NSIS install into a Unicode + space path (`/S /NORUN /D=...`), verifying
 *            every required payload under `resources/app`, `resources/web-dist`, and
 *            `resources/server-runtime`.
 * - Phase B: Launch installed `GameStudio.exe` with isolated Unicode `STUDIO_DATA_DIR`,
 *            verify `/healthz` CORS + Private-Network headers, CDP `get_desktop_diagnostics`
 *            (`spawnMode=win32_native_create_no_window`, `isPackaged=true`), zero-login local
 *            auto-auth mounts AppShell directly (`sessionKind=local_desktop_auto`) with no
 *            LoginView or connection error and 0 console/page errors, no `opencode` process is
 *            spawned, and detached `node.exe` survives parent exit.
 * - Phase C: Legacy server upgrade:
 *            (C1) Replace an incompatible legacy `0.4.20` server lacking Electron CORS headers;
 *            (C2) Re-run silent NSIS upgrade and confirm both `$INSTDIR\...\node.exe` and
 *                 `server-runtime\apps\server\dist\index.js` processes are killed.
 * - Phase D: Port-3900 occupation fallback via compiled installed `ServerManager`.
 * - Phase E: Real Windows auto-update E2E via 2-hop 302 local mock release servers,
 *            Minisign verification, mid-download server liveness, tamper rejection,
 *            verified installer capture receipt, and production pubkey/downgrade guards.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  WINDOWS_ICON_SIZES,
  parseIcoDirectory,
} from "../apps/desktop-electron/scripts/generate-icons.mjs";
import {
  generateMinisignKeypair,
  signFileWithMinisign,
} from "../apps/desktop-electron/scripts/sign-minisign.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHORTCUT_HELPER_PATH = path.join(
  REPO_ROOT,
  "apps",
  "desktop-electron",
  "scripts",
  "windows-shortcuts.ps1",
);
const EXPECTED_APP_USER_MODEL_ID = "com.gamestudio.workbench";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseCliArgs(argv) {
  const opts = {
    installer: null,
    workDir: null,
    timeoutMs: 35_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--installer" && argv[i + 1]) {
      opts.installer = path.resolve(argv[++i]);
    } else if (arg === "--work-dir" && argv[i + 1]) {
      opts.workDir = path.resolve(argv[++i]);
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      opts.timeoutMs = Number(argv[++i]) || 35_000;
    }
  }
  return opts;
}

function getTempBase() {
  return process.env.RUNNER_TEMP?.trim() || process.env.TMPDIR?.trim() || os.tmpdir();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate free TCP port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => {
      srv.close(() => resolve(true));
    });
  });
}

function readTail(filePath, maxLines = 50) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    return lines.slice(Math.max(0, lines.length - maxLines)).join("\n");
  } catch {
    return "(missing or unreadable)";
  }
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPidOnly(pid) {
  if (!pid || pid <= 0) return;
  try {
    spawnSync("taskkill", ["/PID", String(pid), "/F"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 8000,
    });
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }
}

function killPidForce(pid) {
  if (!pid || pid <= 0) return;
  try {
    spawnSync("taskkill", ["/PID", String(pid), "/F", "/T"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 8000,
    });
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }
}

function killProcessesUnderDir(dirPath) {
  if (!dirPath) return;
  const ps = [
    "$dir = ($env:GS_KILL_DIR).TrimEnd([char]92);",
    "if (-not $dir) { exit 0 };",
    "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {",
    "  $n = [string]$_.Name;",
    "  $ep = [string]$_.ExecutablePath;",
    "  ($n -ieq 'GameStudio.exe' -or $n -ieq 'node.exe') -and $ep -and $ep.StartsWith($dir, [System.StringComparison]::OrdinalIgnoreCase)",
    "} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
  ].join(" ");
  try {
    spawnSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
      {
        stdio: "ignore",
        windowsHide: true,
        timeout: 10_000,
        env: { ...process.env, GS_KILL_DIR: dirPath },
      },
    );
  } catch {
    // ignore cleanup failures
  }
}

async function waitPidExit(pid, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(150);
  }
  return !isPidAlive(pid);
}

function listWin32Processes() {
  const ps = [
    "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |",
    "Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine |",
    "ConvertTo-Json -Compress -Depth 2",
  ].join(" ");
  const res = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
    { encoding: "utf8", windowsHide: true, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
  );
  if (res.status !== 0 || !res.stdout?.trim()) return [];
  try {
    const parsed = JSON.parse(res.stdout.trim());
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function inspectShortcutViaHelper(lnkPath) {
  const res = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      SHORTCUT_HELPER_PATH,
      "-Action",
      "inspect",
      "-InspectPath",
      lnkPath,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 20_000 },
  );
  if (res.status !== 0 || !res.stdout?.trim()) {
    throw new Error(
      `inspectShortcutViaHelper failed for ${lnkPath} (status=${res.status}): ${res.stderr}`,
    );
  }
  const lines = res.stdout.trim().split(/\r?\n/);
  const b64 = lines[lines.length - 1].trim();
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
}

function createShortcutViaHelper(opts) {
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-File",
    SHORTCUT_HELPER_PATH,
    "-Action",
    "write",
    "-InspectPath",
    opts.lnkPath,
    "-TargetPath",
    opts.targetPath,
    "-WorkingDir",
    opts.workingDir || path.dirname(opts.targetPath),
    "-IconPath",
    opts.iconPath ?? opts.targetPath,
    "-IconIndex",
    String(opts.iconIndex ?? 0),
    "-Description",
    opts.description || "GameStudio",
    "-AppId",
    opts.appId ?? EXPECTED_APP_USER_MODEL_ID,
  ];
  const res = spawnSync("powershell", args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
  });
  if (res.status !== 0) {
    throw new Error(
      `createShortcutViaHelper failed for ${opts.lnkPath} (status=${res.status}): ${res.stderr}`,
    );
  }
}

function assertShortcutMatchesInstall(label, lnkPath, exePath) {
  assertFileExists(lnkPath, label);
  const info = inspectShortcutViaHelper(lnkPath);
  const targetLower = exePath.toLowerCase();
  if (
    !info.exists ||
    String(info.targetPath || "").toLowerCase() !== targetLower ||
    String(info.iconPath || "").toLowerCase() !== targetLower ||
    Number(info.iconIndex) !== 0 ||
    String(info.appUserModelId || "") !== EXPECTED_APP_USER_MODEL_ID
  ) {
    throw new Error(
      `${label} shortcut metadata check failed for ${lnkPath}: ${JSON.stringify({
        expectedExe: exePath,
        expectedAppId: EXPECTED_APP_USER_MODEL_ID,
        actual: info,
      })}`,
    );
  }
  return info;
}

function findGameStudioTriggeredOpencodeProcs(procs, rootPids, installDir) {
  const installLower = installDir.replace(/[\\/]+$/, "").toLowerCase();
  const gsPids = new Set();
  for (const pid of rootPids) {
    if (Number.isInteger(pid) && pid > 0) gsPids.add(pid);
  }
  for (const p of procs) {
    const pid = Number(p?.ProcessId || 0);
    const ep = String(p?.ExecutablePath || "").toLowerCase();
    if (pid > 0 && installLower && ep.startsWith(installLower)) {
      gsPids.add(pid);
    }
  }
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const p of procs) {
      const pid = Number(p?.ProcessId || 0);
      const ppid = Number(p?.ParentProcessId || 0);
      if (pid > 0 && ppid > 0 && gsPids.has(ppid) && !gsPids.has(pid)) {
        gsPids.add(pid);
        expanded = true;
      }
    }
  }
  const needle = /opencode|oh-my-opencode|lsp-daemon/i;
  return procs.filter((p) => {
    const pid = Number(p?.ProcessId || 0);
    if (!gsPids.has(pid)) return false;
    const name = String(p?.Name || "");
    const cmd = String(p?.CommandLine || "");
    return needle.test(name) || needle.test(cmd);
  });
}

async function runSilentUninstallBestEffort(uninstallerPath, installDir, timeoutMs = 15_000) {
  let child = null;
  try {
    child = spawn(uninstallerPath, ["/S", `_?=${installDir}`], {
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  } catch {
    return;
  }
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (child?.pid) {
        killPidForce(child.pid);
      }
      try {
        child?.unref();
      } catch {
        // ignore
      }
      finish();
    }, timeoutMs);
    child.once("exit", finish);
    child.once("error", finish);
  });
}

async function removeDirBestEffort(dirPath, timeoutMs = 15_000) {
  let child = null;
  try {
    child = spawn(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        "Remove-Item -LiteralPath $env:GS_WORK_DIR -Recurse -Force -ErrorAction SilentlyContinue",
      ],
      {
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, GS_WORK_DIR: dirPath },
      },
    );
  } catch {
    return;
  }
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (child?.pid) {
        killPidForce(child.pid);
      }
      try {
        child?.unref();
      } catch {
        // ignore
      }
      finish();
    }, timeoutMs);
    child.once("exit", finish);
    child.once("error", finish);
  });
}

function runSilentNsis(exePath, argsString, timeoutMs = 120_000) {
  const ps = [
    "$p = Start-Process -FilePath $env:GS_NSIS_EXE -ArgumentList $env:GS_NSIS_ARGS -Wait -PassThru -WindowStyle Hidden;",
    "if ($null -eq $p) { exit 99 };",
    "exit $p.ExitCode",
  ].join(" ");
  const res = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
    {
      stdio: "ignore",
      windowsHide: true,
      timeout: timeoutMs,
      env: {
        ...process.env,
        GS_NSIS_EXE: exePath,
        GS_NSIS_ARGS: argsString,
      },
    },
  );
  return res;
}

async function fetchHealthz(port) {
  const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
    cache: "no-store",
    headers: { Origin: "gamestudio://localhost" },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return {
    status: res.status,
    allowOrigin: res.headers.get("access-control-allow-origin"),
    allowPrivateNetwork: res.headers.get("access-control-allow-private-network"),
    body: json,
    text,
  };
}

async function waitForHealthz(port, predicate, timeoutMs = 35_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const h = await fetchHealthz(port);
      last = h;
      if (predicate(h)) return h;
    } catch (err) {
      last = { error: err instanceof Error ? err.message : String(err) };
    }
    await sleep(250);
  }
  throw new Error(
    `Timed out waiting for /healthz on 127.0.0.1:${port}; last=${JSON.stringify(last)}`,
  );
}

async function waitForPortClosed(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${port}/healthz`, { cache: "no-store" });
    } catch {
      return true;
    }
    await sleep(150);
  }
  return false;
}

async function connectCdp(cdpPort, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        target =
          list.find((t) => t.type === "page" && String(t.url).startsWith("gamestudio://")) ||
          list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (target?.webSocketDebuggerUrl) break;
      }
    } catch {
      // retry
    }
    await sleep(200);
  }
  if (!target?.webSocketDebuggerUrl) {
    throw new Error(`No Electron CDP page target found on port ${cdpPort}`);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP WS open timeout")), 6000);
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    ws.addEventListener(
      "error",
      (err) => {
        clearTimeout(timer);
        reject(new Error(`CDP WS error: ${err?.message || "unknown"}`));
      },
      { once: true },
    );
  });

  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const exceptions = [];

  ws.addEventListener("message", (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") {
      exceptions.push(
        msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          "Uncaught exception",
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (text.trim()) consoleErrors.push(text.trim());
    }
  });

  const cdp = (method, params = {}, timeout = 15_000) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJson = async (expression, awaitPromise = true) => {
    const res = await cdp("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Renderer eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  return { ws, cdp, evalJson, consoleErrors, exceptions };
}

function assertFileExists(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing packaged artifact (${label}): ${filePath}`);
  }
}

function spawnTrackedExe(exePath, args, env, cwd) {
  let stderr = "";
  let stdout = "";
  const proc = spawn(exePath, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout?.on("data", (d) => {
    stdout += d.toString();
    if (stdout.length > 32_000) stdout = stdout.slice(-32_000);
  });
  proc.stderr?.on("data", (d) => {
    stderr += d.toString();
    if (stderr.length > 32_000) stderr = stderr.slice(-32_000);
  });
  return {
    proc,
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

export function derivePhaseETargetVersion(installedVersion) {
  const cleaned = String(installedVersion || "").trim().replace(/^v/i, "");
  const core = cleaned.split(/[-+]/)[0] || "";
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(core);
  if (!match) {
    throw new Error(
      `Invalid installed app version for Phase E target derivation: ${String(installedVersion)}`,
    );
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  return `${major}.${minor}.${patch + 1}-e2e`;
}

export function parsePhaseENsisReceipt(raw) {
  const out = {};
  for (const line of String(raw || "").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) {
      out[key] = key === "exitCode" ? Number.parseInt(val, 10) : val;
    }
  }
  return out;
}

export function buildPhaseEMockNsisUpgradeScript({
  outExe,
  targetVersion,
  receiptPath,
  failExitCode = 0,
  productName = "GameStudio",
}) {
  const esc = (v) => String(v).replace(/"/g, '$\\"');
  const upgradeBody =
    failExitCode > 0
      ? `  SetErrorLevel ${Math.floor(failExitCode)}\n  Quit`
      : [
          `  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${esc(productName)}" "DisplayVersion" "${esc(targetVersion)}"`,
          `  IfFileExists "$INSTDIR\\resources\\app\\package.json" 0 pkg_done`,
          `    ClearErrors`,
          `    IfFileExists "$INSTDIR\\resources\\server-runtime\\bin\\node.exe" 0 pkg_path_node`,
          `      nsExec::ExecToStack '"$INSTDIR\\resources\\server-runtime\\bin\\node.exe" -e "const fs=require(String.fromCharCode(102,115));const p=process.argv[1];const d=JSON.parse(fs.readFileSync(p,String.fromCharCode(117,116,102,56)));d.version=process.argv[2];fs.writeFileSync(p,JSON.stringify(d,null,2));" "$INSTDIR\\resources\\app\\package.json" "${esc(targetVersion)}"'`,
          `      Pop $0`,
          `      Pop $1`,
          `      IntCmp $0 0 pkg_done`,
          `    pkg_path_node:`,
          `      nsExec::ExecToStack 'node -e "const fs=require(String.fromCharCode(102,115));const p=process.argv[1];const d=JSON.parse(fs.readFileSync(p,String.fromCharCode(117,116,102,56)));d.version=process.argv[2];fs.writeFileSync(p,JSON.stringify(d,null,2));" "$INSTDIR\\resources\\app\\package.json" "${esc(targetVersion)}"'`,
          `      Pop $0`,
          `      Pop $1`,
          `      IntCmp $0 0 pkg_done`,
          `      SetErrorLevel 9`,
          `      Quit`,
          `  pkg_done:`,
          `  SetErrorLevel 0`,
        ].join("\n");

  return `!include "FileFunc.nsh"
Unicode True
Name "${esc(productName)} Mock Upgrade ${esc(targetVersion)}"
OutFile "${esc(outExe)}"
RequestExecutionLevel user
SilentInstall silent
InstallDir "$LOCALAPPDATA\\Programs\\${esc(productName)}"

Section "Install"
  IfSilent 0 not_silent
  \${GetParameters} $R0
  ClearErrors
  \${GetOptions} $R0 "/NORUN" $R1
  IfErrors missing_norun norun_ok
  not_silent:
    SetErrorLevel 2
    Quit
  missing_norun:
    SetErrorLevel 3
    Quit
  norun_ok:
  FileOpen $R9 "${esc(receiptPath)}" w
  FileWrite $R9 "targetVersion=${esc(targetVersion)}$\\r$\\n"
  FileWrite $R9 "instDir=$INSTDIR$\\r$\\n"
  FileWrite $R9 "params=$R0$\\r$\\n"
  FileWrite $R9 "exitCode=${Math.floor(failExitCode)}$\\r$\\n"
  FileClose $R9
${upgradeBody}
SectionEnd
`;
}

export function buildWindowsJobObjectLauncherPs1({ exePath, args = [], receiptPath }) {
  const escPs = (v) => String(v).replace(/'/g, "''");
  const joinedArgs = args.map((a) => (/\s/.test(String(a)) ? `"${a}"` : String(a))).join(" ");
  const fallbackCmd = joinedArgs ? `"${exePath}" ${joinedArgs}` : `"${exePath}"`;
  return `$ErrorActionPreference = 'Stop'
$code = @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class GsJobHarness {
  [StructLayout(LayoutKind.Sequential)] public struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct STARTUPINFO { public uint cb; public string lpReserved; public string lpDesktop; public string lpTitle; public uint dwX; public uint dwY; public uint dwXSize; public uint dwYSize; public uint dwXCountChars; public uint dwYCountChars; public uint dwFillAttribute; public uint dwFlags; public ushort wShowWindow; public ushort cbReserved2; public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError; }
  [StructLayout(LayoutKind.Sequential)] public struct JOBOBJECT_BASIC_LIMIT_INFORMATION { public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)] public struct IO_COUNTERS { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
  [StructLayout(LayoutKind.Sequential)] public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION { public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo; public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed; }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int infoLength);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool CreateProcess(string lpApp, System.Text.StringBuilder lpCmd, IntPtr lpProcAttr, IntPtr lpThreadAttr, bool bInherit, uint dwFlags, IntPtr lpEnv, string lpCwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool IsProcessInJob(IntPtr hProcess, IntPtr hJob, out bool result);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint ResumeThread(IntPtr hThread);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMs);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr hObj);
  public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
  public const uint JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x0800;
  public const uint CREATE_SUSPENDED = 0x00000004;
  public static void Run(string exePath, string cmdLine, string receiptPath) {
    IntPtr hJob = CreateJobObject(IntPtr.Zero, null);
    if (hJob == IntPtr.Zero) throw new InvalidOperationException("CreateJobObject failed: " + Marshal.GetLastWin32Error());
    var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
    int infoSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
    if (!SetInformationJobObject(hJob, 9, ref info, infoSize)) {
      int err = Marshal.GetLastWin32Error();
      CloseHandle(hJob);
      throw new InvalidOperationException("SetInformationJobObject failed: " + err);
    }
    var si = new STARTUPINFO();
    si.cb = (uint)Marshal.SizeOf(typeof(STARTUPINFO));
    PROCESS_INFORMATION pi;
    var cmd = new System.Text.StringBuilder(cmdLine);
    if (!CreateProcess(exePath, cmd, IntPtr.Zero, IntPtr.Zero, false, CREATE_SUSPENDED, IntPtr.Zero, null, ref si, out pi)) {
      int err = Marshal.GetLastWin32Error();
      CloseHandle(hJob);
      throw new InvalidOperationException("CreateProcess failed: " + err);
    }
    try {
      bool assigned = AssignProcessToJobObject(hJob, pi.hProcess);
      if (!assigned) throw new InvalidOperationException("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
      bool inJob = false;
      if (!IsProcessInJob(pi.hProcess, hJob, out inJob)) throw new InvalidOperationException("IsProcessInJob failed: " + Marshal.GetLastWin32Error());
      if (ResumeThread(pi.hThread) == uint.MaxValue) throw new InvalidOperationException("ResumeThread failed: " + Marshal.GetLastWin32Error());
      string json = "{\\"pid\\":" + pi.dwProcessId + ",\\"assigned\\":" + (assigned ? "true" : "false") + ",\\"inJob\\":" + (inJob ? "true" : "false") + "}";
      File.WriteAllText(receiptPath, json, new UTF8Encoding(false));
      WaitForSingleObject(pi.hProcess, 120000);
    } finally {
      CloseHandle(pi.hThread);
      CloseHandle(pi.hProcess);
      CloseHandle(hJob);
    }
  }
}
'@
Add-Type -TypeDefinition $code
$exe = if ($env:GS_JOB_EXE) { $env:GS_JOB_EXE } else { '${escPs(exePath)}' }
$cmd = if ($env:GS_JOB_CMD) { $env:GS_JOB_CMD } else { '${escPs(fallbackCmd)}' }
$rec = if ($env:GS_JOB_RECEIPT) { $env:GS_JOB_RECEIPT } else { '${escPs(receiptPath)}' }
Remove-Item Env:GS_JOB_EXE,Env:GS_JOB_CMD,Env:GS_JOB_RECEIPT -ErrorAction SilentlyContinue
[GsJobHarness]::Run($exe, $cmd, $rec)
`;
}

function findMakensisForPhaseE() {
  const candidates = [
    process.env.MAKENSIS_PATH?.trim() || "",
    "makensis",
    "C:\\Program Files (x86)\\NSIS\\makensis.exe",
    "C:\\Program Files\\NSIS\\makensis.exe",
  ].filter(Boolean);
  for (const bin of candidates) {
    const res = spawnSync(bin, ["/VERSION"], { stdio: "ignore", windowsHide: true });
    if (res.status === 0) return bin;
  }
  return null;
}

async function compileAndSignMockNsis({ workDir, targetVersion, kp, keyFile, failExitCode = 0 }) {
  const makensis = findMakensisForPhaseE();
  if (!makensis) {
    throw new Error("Phase E2/E3 requires makensis on PATH or MAKENSIS_PATH to build real NSIS upgraders");
  }
  const tag = failExitCode > 0 ? `fail-${failExitCode}` : `ok-${targetVersion}`;
  const nsiPath = path.join(workDir, `mock-${tag}.nsi`);
  const outExe = path.join(workDir, `GameStudio_${targetVersion}_${tag}-setup.exe`);
  const receiptPath = path.join(workDir, `nsis-receipt-${tag}.json`);
  fs.writeFileSync(
    nsiPath,
    buildPhaseEMockNsisUpgradeScript({ outExe, targetVersion, receiptPath, failExitCode }),
    "utf8",
  );
  const res = spawnSync(makensis, [nsiPath], { encoding: "utf8", windowsHide: true });
  if (res.status !== 0 || !fs.existsSync(outExe)) {
    throw new Error(`makensis failed (${res.status}): ${res.stdout || ""}\n${res.stderr || ""}`);
  }
  const installerBytes = fs.readFileSync(outExe);
  const { signature } = await signFileWithMinisign(outExe, {
    keyFile,
    verifyPubkey: kp.publicKeyBase64,
  });
  return { outExe, installerBytes, signature, receiptPath };
}

export async function startMockWindowsUpdateReleaseServers({
  targetVersion,
  installerBytes,
  signature,
  tamperedBytes,
  chunkCount = 4,
  chunkDelayMs = 80,
  onMidDownloadProbe,
}) {
  let assetsPort = 0;
  let ghPort = 0;
  let midProbeFired = false;

  const assetsServer = http.createServer((req, res) => {
    if (req.url === "/release-assets/latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: targetVersion,
          notes: "Windows Phase E E2E",
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "windows-x86_64": {
              url: `http://127.0.0.1:${ghPort}/releases/latest/download/setup.exe`,
              signature,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/setup.exe") {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(installerBytes.length),
      });
      const totalChunks = Math.max(1, chunkCount);
      const chunkSize = Math.max(1, Math.ceil(installerBytes.length / totalChunks));
      let offset = 0;
      let sent = 0;
      const pushNext = async () => {
        if (res.writableEnded || res.destroyed) return;
        if (offset >= installerBytes.length) {
          res.end();
          return;
        }
        const slice = installerBytes.subarray(offset, offset + chunkSize);
        offset += chunkSize;
        sent += 1;
        res.write(slice);
        if (!midProbeFired && sent >= Math.max(1, Math.floor(totalChunks / 2))) {
          midProbeFired = true;
          if (onMidDownloadProbe) {
            try {
              await onMidDownloadProbe();
            } catch {
              // caller asserts probe outcome
            }
          }
        }
        if (offset < installerBytes.length) {
          setTimeout(() => void pushNext(), chunkDelayMs);
        } else {
          res.end();
        }
      };
      void pushNext();
      return;
    }
    if (req.url === "/release-assets/tampered-latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: targetVersion,
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "windows-x86_64": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/tampered-setup.exe`,
              signature,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/tampered-setup.exe") {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(tamperedBytes.length),
      });
      res.end(tamperedBytes);
      return;
    }
    res.writeHead(404).end();
  });

  const ghServer = http.createServer((req, res) => {
    if (req.url === "/releases/latest/download/latest.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v${targetVersion}/latest.json`,
      }).end();
      return;
    }
    if (req.url === `/releases/download/v${targetVersion}/latest.json`) {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/latest.json`,
      }).end();
      return;
    }
    if (req.url === "/releases/latest/download/setup.exe") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v${targetVersion}/setup.exe`,
      }).end();
      return;
    }
    if (req.url === `/releases/download/v${targetVersion}/setup.exe`) {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/setup.exe`,
      }).end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => assetsServer.listen(0, "127.0.0.1", r));
  assetsPort = assetsServer.address().port;
  await new Promise((r) => ghServer.listen(0, "127.0.0.1", r));
  ghPort = ghServer.address().port;

  return {
    ghPort,
    assetsPort,
    manifestUrl: `http://127.0.0.1:${ghPort}/releases/latest/download/latest.json`,
    tamperedManifestUrl: `http://127.0.0.1:${assetsPort}/release-assets/tampered-latest.json`,
    close: async () => {
      assetsServer.closeAllConnections?.();
      ghServer.closeAllConnections?.();
      await Promise.all([
        new Promise((r) => assetsServer.close(() => r())),
        new Promise((r) => ghServer.close(() => r())),
      ]);
    },
  };
}

export async function verifyPhaseEUpdateCapture({
  capturePath,
  expectedSha256,
  expectedSizeBytes,
  signature,
  publicKeyBase64,
  verifyMinisignSignature,
}) {
  if (!fs.existsSync(capturePath)) {
    throw new Error(`Phase E capture receipt missing: ${capturePath}`);
  }
  const receipt = JSON.parse(fs.readFileSync(capturePath, "utf8"));
  if (!receipt?.installerPath || !fs.existsSync(receipt.installerPath)) {
    throw new Error(`Phase E captured installer file missing: ${JSON.stringify(receipt)}`);
  }
  const buf = fs.readFileSync(receipt.installerPath);
  const actualSha256 = crypto.createHash("sha256").update(buf).digest("hex");
  if (buf.length !== expectedSizeBytes || receipt.sizeBytes !== expectedSizeBytes) {
    throw new Error(
      `Phase E captured installer size mismatch: expected=${expectedSizeBytes} disk=${buf.length} receipt=${receipt.sizeBytes}`,
    );
  }
  if (actualSha256 !== expectedSha256 || receipt.sha256 !== expectedSha256) {
    throw new Error(
      `Phase E captured installer SHA-256 mismatch: expected=${expectedSha256} disk=${actualSha256} receipt=${receipt.sha256}`,
    );
  }
  const verifyRes = await verifyMinisignSignature(
    receipt.installerPath,
    signature,
    publicKeyBase64,
  );
  if (!verifyRes?.valid) {
    throw new Error(`Phase E captured installer Minisign verification failed: ${JSON.stringify(verifyRes)}`);
  }
  return {
    ok: true,
    installerPath: receipt.installerPath,
    sizeBytes: buf.length,
    sha256: actualSha256,
    minisignAlgo: verifyRes.algo,
    keyIdHex: verifyRes.keyIdHex,
  };
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error(
      `verify-desktop-electron-windows-packaged.mjs must run on win32 (got ${process.platform})`,
    );
  }
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.installer || !fs.existsSync(opts.installer)) {
    throw new Error(`Missing --installer path or file does not exist: ${String(opts.installer)}`);
  }

  const baseTmp = getTempBase();
  fs.mkdirSync(baseTmp, { recursive: true });
  const workDir = opts.workDir
    ? opts.workDir
    : fs.mkdtempSync(path.join(baseTmp, "gs-win-pkg-e2e-"));
  const ownedWorkDir = !opts.workDir;
  const installDir = path.join(workDir, "测试 安装", "GameStudio");
  const unicodeDataDir = path.join(workDir, "用户 数据", ".gamestudio");
  const userDataDir = path.join(workDir, "用户 数据", "electron-user-data");
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(unicodeDataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const trackedPids = new Set();
  const cdpSessions = [];
  const activeServers = [];
  const report = {
    ok: false,
    installer: opts.installer,
    installDir,
    phases: {},
  };

  let lastDataDirForLogs = unicodeDataDir;
  let lastElectronHandle = null;
  let userDataKeepMarker = null;
  const seededLegacyLinks = [];

  try {
    // Phase A: Silent NSIS clean install to Unicode + space directory
    const installRes = runSilentNsis(opts.installer, `/S /NORUN /D=${installDir}`);
    if (installRes.status !== 0) {
      throw new Error(
        `NSIS silent install failed (status=${installRes.status}): error=${installRes.error?.message || ""}`,
      );
    }

    const requiredFiles = [
      ["GameStudio.exe", "GameStudio.exe"],
      ["Uninstall.exe", "Uninstall.exe"],
      ["resources/app/package.json", "app package.json"],
      ["resources/app/dist/main.js", "electron main.js"],
      ["resources/app/dist/preload.cjs", "electron preload.cjs"],
      ["resources/app/native/gs_unity_surface.node", "native addon"],
      ["resources/icon.ico", "icon.ico"],
      ["resources/icon.png", "icon.png"],
      ["resources/tray.png", "tray.png"],
      ["resources/web-dist/index.html", "web-dist index.html"],
      ["resources/server-runtime/apps/server/dist/index.js", "server dist index.js"],
      ["resources/server-runtime/bin/node.exe", "bundled node.exe"],
      [
        "resources/server-runtime/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
        "better_sqlite3.node",
      ],
      ["resources/server-runtime/packages/browser-cli/dist/cli.js", "browser-cli dist"],
      [
        "resources/server-runtime/apps/server/dist/native-plugins/unity-bridge/windows/GameStudioUnityBridge.dll",
        "GameStudioUnityBridge.dll",
      ],
      ["resources/server-runtime/runtime-manifest.json", "runtime-manifest.json"],
    ];
    for (const [rel, label] of requiredFiles) {
      assertFileExists(path.join(installDir, rel), label);
    }

    const installedIcoEntries = parseIcoDirectory(
      fs.readFileSync(path.join(installDir, "resources", "icon.ico")),
    );
    const installedIcoSizes = installedIcoEntries.map((e) => e.width);
    for (const requiredSize of WINDOWS_ICON_SIZES) {
      if (!installedIcoSizes.includes(requiredSize)) {
        throw new Error(
          `Phase A installed icon.ico missing size ${requiredSize}: got ${installedIcoSizes.join(",")}`,
        );
      }
    }
    if (!installedIcoEntries.every((e) => e.bpp === 32 && e.size > 0)) {
      throw new Error(
        `Phase A installed icon.ico has invalid entries: ${JSON.stringify(installedIcoEntries)}`,
      );
    }

    const exePath = path.join(installDir, "GameStudio.exe");
    const bundledNode = path.join(installDir, "resources", "server-runtime", "bin", "node.exe");

    const peInspectRes = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        [
          "$vi = (Get-Item -LiteralPath $env:GS_EXE).VersionInfo;",
          "Add-Type -AssemblyName System.Drawing;",
          "$ico = [System.Drawing.Icon]::ExtractAssociatedIcon($env:GS_EXE);",
          "$hasIcon = ($ico -ne $null -and $ico.Width -gt 0);",
          "if ($ico -ne $null) { $ico.Dispose() };",
          "$lnkPath = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\GameStudio\\GameStudio.lnk';",
          "$shellLinkPath = ''; $shellLinkIconPath = ''; $shellLinkIconIndex = -1;",
          "if (Test-Path -LiteralPath $lnkPath) { try { $sh = New-Object -ComObject Shell.Application; $dir = $sh.NameSpace([System.IO.Path]::GetDirectoryName($lnkPath)); $it = $dir.ParseName([System.IO.Path]::GetFileName($lnkPath)); $lnk = $it.GetLink; $shellLinkPath = [string]$lnk.Path; $iconRef = ''; $shellLinkIconIndex = [int]$lnk.GetIconLocation([ref]$iconRef); $shellLinkIconPath = [string]$iconRef } catch {} };",
          "$j = @{ productName = $vi.ProductName; fileDescription = $vi.FileDescription; originalFilename = $vi.OriginalFilename; hasIcon = $hasIcon; shellLinkPath = $shellLinkPath; shellLinkIconPath = $shellLinkIconPath; shellLinkIconIndex = $shellLinkIconIndex } | ConvertTo-Json -Compress;",
          "[Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($j))",
        ].join(" "),
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 20_000,
        env: { ...process.env, GS_EXE: exePath },
      },
    );
    if (peInspectRes.status !== 0) {
      throw new Error(
        `Phase A PE/icon/shortcut inspection failed (status=${peInspectRes.status}): ${peInspectRes.stderr}`,
      );
    }
    const peInfo = JSON.parse(
      Buffer.from((peInspectRes.stdout || "").trim(), "base64").toString("utf8"),
    );
    if (peInfo.productName !== "GameStudio") {
      throw new Error(
        `Phase A GameStudio.exe VersionInfo.ProductName mismatch: expected GameStudio, got ${String(peInfo.productName)}`,
      );
    }
    if (peInfo.fileDescription !== "GameStudio") {
      throw new Error(
        `Phase A GameStudio.exe VersionInfo.FileDescription mismatch: expected GameStudio, got ${String(peInfo.fileDescription)}`,
      );
    }
    if (peInfo.originalFilename !== "GameStudio.exe") {
      throw new Error(
        `Phase A GameStudio.exe VersionInfo.OriginalFilename mismatch: expected GameStudio.exe, got ${String(peInfo.originalFilename)}`,
      );
    }
    if (peInfo.hasIcon !== true) {
      throw new Error(`Phase A GameStudio.exe has no extractable embedded icon`);
    }

    const shortcutPath = path.join(
      process.env.APPDATA || "",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "GameStudio",
      "GameStudio.lnk",
    );
    const desktopShortcutPath = path.join(
      process.env.USERPROFILE || os.homedir(),
      "Desktop",
      "GameStudio.lnk",
    );
    assertFileExists(shortcutPath, "Start Menu shortcut");
    const lnkBuf = fs.readFileSync(shortcutPath);
    if (lnkBuf.length < 0x4c || lnkBuf.readUInt32LE(0) !== 0x0000004c) {
      throw new Error(`Phase A invalid MS-SHLLINK header in ${shortcutPath}`);
    }
    const linkFlags = lnkBuf.readUInt32LE(0x14);
    const hasIconLocation = (linkFlags & 0x40) !== 0;
    const isUnicodeLnk = (linkFlags & 0x80) !== 0;
    const iconIndex = lnkBuf.readInt32LE(0x38);
    const targetLower = exePath.toLowerCase();
    const hasExeUtf16 =
      lnkBuf.toString("utf16le").toLowerCase().includes(targetLower) ||
      lnkBuf.subarray(1).toString("utf16le").toLowerCase().includes(targetLower);
    if (!hasIconLocation || !isUnicodeLnk || iconIndex !== 0 || !hasExeUtf16) {
      throw new Error(
        `Phase A Start Menu shortcut binary check failed: ${JSON.stringify({
          shortcutPath,
          linkFlags: `0x${linkFlags.toString(16)}`,
          hasIconLocation,
          isUnicodeLnk,
          iconIndex,
          hasExeUtf16,
          shellLinkPath: peInfo.shellLinkPath,
          shellLinkIconPath: peInfo.shellLinkIconPath,
          shellLinkIconIndex: peInfo.shellLinkIconIndex,
        })}`,
      );
    }
    if (
      peInfo.shellLinkPath &&
      String(peInfo.shellLinkPath).toLowerCase() !== targetLower
    ) {
      throw new Error(
        `Phase A Shell.Application shortcut target mismatch: expected ${exePath}, got ${String(peInfo.shellLinkPath)}`,
      );
    }
    if (
      peInfo.shellLinkIconPath &&
      (String(peInfo.shellLinkIconPath).toLowerCase() !== targetLower ||
        Number(peInfo.shellLinkIconIndex) !== 0)
    ) {
      throw new Error(
        `Phase A Shell.Application shortcut icon mismatch: expected ${exePath},0, got ${String(peInfo.shellLinkIconPath)},${String(peInfo.shellLinkIconIndex)}`,
      );
    }
    const startMenuShortcutInfo = assertShortcutMatchesInstall(
      "Phase A Start Menu shortcut",
      shortcutPath,
      exePath,
    );
    const desktopShortcutInfo = assertShortcutMatchesInstall(
      "Phase A Desktop shortcut",
      desktopShortcutPath,
      exePath,
    );
    const shortcutIconOk = true;

    report.phases.phaseA_install = {
      ok: true,
      fileCountVerified: requiredFiles.length,
      iconSizes: installedIcoSizes,
      peProductName: peInfo.productName,
      peHasIcon: peInfo.hasIcon,
      shortcutIconOk,
      startMenuAppId: startMenuShortcutInfo.appUserModelId,
      desktopAppId: desktopShortcutInfo.appUserModelId,
    };

    // Phase B: Real installed GameStudio.exe launch + healthz/CORS/PNA + CDP diagnostics + UI login + opencode audit + detached survival
    const portB = await getFreePort();
    const cdpPortB = await getFreePort();
    const adminPassword = "win-e2e-pass";
    const canaryDir = path.join(workDir, "canary-bin");
    const opencodeCanaryMarker = path.join(workDir, "opencode-canary-spawned.txt");
    fs.mkdirSync(canaryDir, { recursive: true });
    fs.writeFileSync(
      path.join(canaryDir, "opencode.cmd"),
      '@echo off\r\necho spawned >> "%GS_CANARY_MARKER%"\r\nexit /b 0\r\n',
      "utf8",
    );
    const existingPathB = process.env.PATH || process.env.Path || "";
    const envB = {
      ...process.env,
      PATH: `${canaryDir};${existingPathB}`,
      GS_CANARY_MARKER: opencodeCanaryMarker,
      STUDIO_DATA_DIR: unicodeDataDir,
      GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDir,
      GAMESTUDIO_PORT: String(portB),
      STUDIO_ADMIN_PASSWORD: adminPassword,
      STUDIO_DISCOVERY_ENABLED: "false",
      GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
      GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
    };
    delete envB.Path;
    const appB = spawnTrackedExe(
      exePath,
      [`--remote-debugging-port=${cdpPortB}`],
      envB,
      workDir,
    );
    lastElectronHandle = appB;
    if (appB.proc.pid) trackedPids.add(appB.proc.pid);

    const healthB = await waitForHealthz(
      portB,
      (h) => h.status === 200 && h.body?.status === "ok",
      opts.timeoutMs,
    );
    if (healthB.allowOrigin !== "gamestudio://localhost") {
      throw new Error(
        `Phase B expected Access-Control-Allow-Origin: gamestudio://localhost, got ${String(healthB.allowOrigin)}`,
      );
    }
    if (healthB.allowPrivateNetwork !== "true") {
      throw new Error(
        `Phase B expected Access-Control-Allow-Private-Network: true, got ${String(healthB.allowPrivateNetwork)}`,
      );
    }
    const serverPidB = typeof healthB.body?.pid === "number" ? healthB.body.pid : null;
    if (serverPidB) trackedPids.add(serverPidB);

    const cdpB = await connectCdp(cdpPortB, 25_000);
    cdpSessions.push(cdpB);

    // Wait for bridge
    let bridgeB = null;
    const bridgeDeadline = Date.now() + 20_000;
    while (Date.now() < bridgeDeadline) {
      bridgeB = await cdpB
        .evalJson(`({
          href: location.href,
          runtime: window.gsDesktop?.runtime ?? null,
          platform: window.gsDesktop?.platform ?? null,
        })`)
        .catch(() => null);
      if (bridgeB?.runtime === "electron" && bridgeB?.platform === "win32") break;
      await sleep(200);
    }
    if (!bridgeB || bridgeB.runtime !== "electron" || bridgeB.platform !== "win32") {
      throw new Error(`Phase B Electron bridge missing/invalid: ${JSON.stringify(bridgeB)}`);
    }

    let diagB = null;
    const diagDeadline = Date.now() + 15_000;
    while (Date.now() < diagDeadline) {
      diagB = await cdpB
        .evalJson(`window.gsDesktop.invoke("get_desktop_diagnostics")`, true)
        .catch(() => null);
      if (diagB?.localServerRunning === true && diagB?.probe?.corsAllowsElectron === true) {
        break;
      }
      await sleep(500);
    }
    if (diagB?.isPackaged !== true) {
      throw new Error(`Phase B expected isPackaged=true, got ${JSON.stringify(diagB)}`);
    }
    if (diagB?.nativeSpawnerAvailable !== true) {
      throw new Error(
        `Phase B expected nativeSpawnerAvailable=true, got ${JSON.stringify(diagB)}`,
      );
    }
    if (diagB?.spawnMode !== "win32_native_create_no_window") {
      throw new Error(
        `Phase B expected spawnMode=win32_native_create_no_window, got ${String(diagB?.spawnMode)}`,
      );
    }
    if (diagB?.localServerRunning !== true || diagB?.probe?.corsAllowsElectron !== true) {
      throw new Error(`Phase B server/CORS unhealthy in diagnostics: ${JSON.stringify(diagB)}`);
    }
    if (diagB?.lastServerError !== null) {
      throw new Error(`Phase B unexpected lastServerError: ${String(diagB?.lastServerError)}`);
    }
    if (diagB?.resolvedStudioSource !== "bundled") {
      throw new Error(
        `Phase B expected resolvedStudioSource=bundled, got ${String(diagB?.resolvedStudioSource)}`,
      );
    }

    // Wait for zero-login local auto-auth to mount AppShell directly without LoginView or connection error
    let shellStateB = null;
    const shellDeadline = Date.now() + 25_000;
    while (Date.now() < shellDeadline) {
      shellStateB = await cdpB
        .evalJson(`({
          hasTrigger: Boolean(document.querySelector('[data-testid="account-menu-trigger"]')),
          hasSidebar: Boolean(document.querySelector('aside')),
          hasMain: Boolean(document.querySelector('main')),
          hasLoginView: Boolean(document.querySelector('[data-testid="login-view"]')),
          hasPassword: Boolean(document.querySelector('#login-password')),
          hasServerErrBox: Boolean(document.querySelector('[data-testid="desktop-local-server-error"]')),
          desktopShell: document.documentElement.dataset.desktopShell || null,
          desktopPlatform: document.documentElement.dataset.desktopPlatform || null,
          text: (document.body?.innerText || "").slice(0, 1200),
        })`)
        .catch(() => null);
      if (
        shellStateB?.hasTrigger &&
        shellStateB?.hasSidebar &&
        shellStateB?.hasMain &&
        !shellStateB?.hasServerErrBox &&
        !String(shellStateB.text).includes("暂时无法连接工作台服务端")
      ) {
        break;
      }
      await sleep(200);
    }
    if (
      !shellStateB?.hasTrigger ||
      !shellStateB?.hasSidebar ||
      !shellStateB?.hasMain ||
      shellStateB?.hasServerErrBox ||
      String(shellStateB?.text || "").includes("暂时无法连接工作台服务端") ||
      shellStateB?.hasLoginView ||
      shellStateB?.hasPassword ||
      shellStateB?.desktopShell !== "electron" ||
      shellStateB?.desktopPlatform !== "win32"
    ) {
      throw new Error(
        `Phase B zero-login auto-auth AppShell did not mount cleanly: ${JSON.stringify(shellStateB)}`,
      );
    }

    const autoAuthB = await cdpB.evalJson(`(async () => {
      const token = localStorage.getItem("gamestudio_app_token") || "";
      const hasSessionToken = token.length > 0;
      let meStatus = 0;
      let sessionKind = null;
      let username = null;
      if (hasSessionToken) {
        const meRes = await fetch("http://127.0.0.1:${portB}/api/auth/me", {
          headers: {
            "X-GameStudio-Client": "app",
            "Authorization": "Bearer " + token,
          },
        });
        meStatus = meRes.status;
        if (meRes.ok) {
          const meBody = await meRes.json();
          sessionKind = meBody?.sessionKind ?? null;
          username = meBody?.user?.username ?? null;
        }
      }
      return { hasSessionToken, meStatus, sessionKind, username };
    })()`);
    if (
      !autoAuthB?.hasSessionToken ||
      autoAuthB?.meStatus !== 200 ||
      autoAuthB?.sessionKind !== "local_desktop_auto" ||
      autoAuthB?.username !== "admin"
    ) {
      throw new Error(
        `Phase B local auto-auth session verification failed: ${JSON.stringify(autoAuthB)}`,
      );
    }

    // Verify frameless fused Windows topbar (no stacked windows-titlebar) & dynamic titleBarOverlay theme sync.
    // Poll until layout settles past the 110ms gsViewEnter translateY(2px) entrance animation while keeping headerTop <= 1 strict.
    const isTitlebarReady = (info) =>
      Boolean(
        info &&
          info.legacyCount === 0 &&
          info.desktopFrameless === "true" &&
          info.shellTop <= 1 &&
          info.dragRegion === "drag" &&
          info.headerTop <= 1 &&
          info.height >= 44 &&
          info.height <= 52 &&
          info.paddingRight >= 138 &&
          info.statusCount === 0,
      );
    let shellTitlebarInfo = null;
    const tbDeadline = Date.now() + 10_000;
    while (Date.now() < tbDeadline) {
      shellTitlebarInfo = await cdpB
        .evalJson(`(() => {
          const legacyCount = document.querySelectorAll('[data-testid="windows-titlebar"]').length;
          const shell = document.querySelector('[data-testid="spatial-shell-v5"]');
          const hdrs = Array.from(document.querySelectorAll(
            '.gs-v5-col3-header, .gs-v2-page-header, [data-v2-page-header="true"], .gs-unified-chat-header, .gs-v2-inbox-header, .gs-v2-team-header, .gs-v2-preview-toolbar'
          )).filter((el) => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
          });
          const activeHdr = hdrs.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0] || null;
          if (!shell || !activeHdr) return null;
          const st = getComputedStyle(activeHdr);
          const hdrRect = activeHdr.getBoundingClientRect();
          const shellRect = shell.getBoundingClientRect();
          return {
            legacyCount,
            desktopFrameless: document.documentElement.dataset.desktopFrameless || "",
            shellTop: Math.round(shellRect.top),
            dragRegion: st.getPropertyValue("-webkit-app-region") || st.getPropertyValue("app-region") || st.webkitAppRegion || st.appRegion || "",
            headerTop: Math.round(hdrRect.top),
            height: Math.round(hdrRect.height),
            paddingRight: parseFloat(st.paddingRight || "0"),
            statusCount: document.querySelectorAll('[data-testid="sidebar-runtime-status"]').length,
          };
        })()`)
        .catch(() => null);
      if (isTitlebarReady(shellTitlebarInfo)) break;
      await sleep(150);
    }
    if (!isTitlebarReady(shellTitlebarInfo)) {
      throw new Error(
        `Phase B AppShell frameless fused topbar check failed: ${JSON.stringify(shellTitlebarInfo)}`,
      );
    }
    await cdpB.evalJson(
      `window.gsDesktop.invoke("set_window_appearance", { theme: "light", bgHex: "#efeff0", titleBarBgHex: "#fcfcfc" })`,
      true,
    );
    await cdpB.evalJson(
      `window.gsDesktop.invoke("set_window_appearance", { theme: "dark", bgHex: "#08080a", titleBarBgHex: "#0f0f11" })`,
      true,
    );

    if (cdpB.consoleErrors.length > 0 || cdpB.exceptions.length > 0) {
      throw new Error(
        `Phase B console/page errors: console=${JSON.stringify(cdpB.consoleErrors)} exceptions=${JSON.stringify(cdpB.exceptions)}`,
      );
    }

    // Verify static runtime discovery recognizes canary opencode.cmd as reachable WITHOUT spawning it,
    // and assert zero GameStudio-triggered opencode / lsp-daemon processes during 30s idle window.
    const apiLoginRes = await fetch(`http://127.0.0.1:${portB}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: adminPassword }),
    });
    if (!apiLoginRes.ok) {
      throw new Error(`Phase B API login failed: HTTP ${apiLoginRes.status}`);
    }
    const rawSetCookie = apiLoginRes.headers.get("set-cookie") || "";
    const apiCookie = rawSetCookie.split(";")[0];
    if (!apiCookie) {
      throw new Error(`Phase B API login missing set-cookie header`);
    }
    const apiStatusRes = await fetch(`http://127.0.0.1:${portB}/api/runtime/status`, {
      headers: { Cookie: apiCookie },
    });
    if (!apiStatusRes.ok) {
      throw new Error(`Phase B /api/runtime/status failed: HTTP ${apiStatusRes.status}`);
    }
    const apiStatusJson = await apiStatusRes.json();
    if (apiStatusJson?.status?.reachable !== true) {
      throw new Error(
        `Phase B expected passive /api/runtime/status reachable=true via canary opencode.cmd, got ${JSON.stringify(apiStatusJson)}`,
      );
    }

    const idleDeadline = Date.now() + 30_000;
    let idleSamples = 0;
    while (Date.now() < idleDeadline) {
      const procsB = listWin32Processes();
      const gsOpencodeProcs = findGameStudioTriggeredOpencodeProcs(
        procsB,
        [appB.proc.pid, serverPidB],
        installDir,
      );
      idleSamples += 1;
      if (gsOpencodeProcs.length > 0) {
        throw new Error(
          `Phase B unexpected GameStudio-triggered opencode processes (sample=${idleSamples}): ${JSON.stringify(gsOpencodeProcs)}`,
        );
      }
      if (fs.existsSync(opencodeCanaryMarker)) {
        throw new Error(
          `Phase B canary opencode.cmd was spawned during startup/idle 30s window: ${opencodeCanaryMarker}`,
        );
      }
      await sleep(1000);
    }
    const opencodeProcs = [];

    const launchLogB = path.join(unicodeDataDir, "desktop-launch.log");
    const serverLogB = path.join(unicodeDataDir, "server-daemon.log");
    if (!fs.existsSync(launchLogB) || fs.statSync(launchLogB).size === 0) {
      throw new Error(`Phase B missing/empty desktop-launch.log: ${launchLogB}`);
    }
    if (!fs.existsSync(serverLogB) || fs.statSync(serverLogB).size === 0) {
      throw new Error(`Phase B missing/empty server-daemon.log: ${serverLogB}`);
    }
    const launchLogTextB = fs.readFileSync(launchLogB, "utf8");
    if (!launchLogTextB.includes("spawnMode=win32_native_create_no_window")) {
      throw new Error(`Phase B desktop-launch.log missing spawnMode=win32_native_create_no_window`);
    }

    // Close CDP + terminate GameStudio.exe alone (no /T tree kill) and confirm detached node.exe survives
    cdpB.ws.close();
    if (appB.proc.pid) {
      killPidOnly(appB.proc.pid);
      await waitPidExit(appB.proc.pid, 6000);
    }
    await sleep(800);
    const healthAfterExit = await fetchHealthz(portB);
    if (healthAfterExit.status !== 200 || healthAfterExit.body?.status !== "ok") {
      throw new Error(
        `Phase B detached server did not survive GameStudio.exe exit: ${JSON.stringify(healthAfterExit)}`,
      );
    }
    if (serverPidB) {
      killPidForce(serverPidB);
      await waitPidExit(serverPidB, 5000);
    }
    await waitForPortClosed(portB, 5000);
    killProcessesUnderDir(installDir);

    report.phases.phaseB_launchAndLogin = {
      ok: true,
      port: portB,
      serverVersion: healthB.body?.serverVersion ?? null,
      spawnMode: diagB.spawnMode,
      corsAllowOrigin: healthB.allowOrigin,
      corsAllowPrivateNetwork: healthB.allowPrivateNetwork,
      opencodeCount: opencodeProcs.length,
      idleMonitorMs: 30_000,
      idleSamples,
      canaryReachable: true,
      canarySpawned: false,
      survivedParentExit: true,
      titlebarVerified: true,
      titlebarInfo: shellTitlebarInfo,
      autoAuthSessionKind: autoAuthB.sessionKind,
    };

    // Phase C1: Replace stale incompatible legacy 0.4.12 server (no CORS header, no pid) + stale pid/lock files + UI login
    const legacyDir = path.join(
      workDir,
      "legacy-gamestudio-0412",
      "server-runtime",
      "apps",
      "server",
      "dist",
    );
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyNodeDir = path.join(workDir, "legacy-gamestudio-0412", "server-runtime", "bin");
    fs.mkdirSync(legacyNodeDir, { recursive: true });
    const legacyNode = path.join(legacyNodeDir, "node.exe");
    fs.copyFileSync(bundledNode, legacyNode);
    const portC1 = await getFreePort();
    const cdpPortC1 = await getFreePort();
    const dataDirC1 = path.join(workDir, "data-c1");
    const userDataDirC1 = path.join(workDir, "ud-c1");
    fs.mkdirSync(dataDirC1, { recursive: true });
    fs.mkdirSync(userDataDirC1, { recursive: true });
    lastDataDirForLogs = dataDirC1;

    const legacyScript = path.join(legacyDir, "index.js");
    fs.writeFileSync(
      legacyScript,
      [
        'const http = require("node:http");',
        "const srv = http.createServer((req, res) => {",
        '  res.writeHead(200, { "Content-Type": "application/json" });',
        '  res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.12", runnersOnline: 0 }));',
        "});",
        `srv.listen(${portC1}, "127.0.0.1");`,
      ].join("\n"),
      "utf8",
    );
    const legacyProc = spawn(legacyNode, [legacyScript], {
      cwd: legacyDir,
      windowsHide: true,
      stdio: "ignore",
    });
    if (legacyProc.pid) trackedPids.add(legacyProc.pid);
    await waitForHealthz(
      portC1,
      (h) => h.status === 200 && h.body?.serverVersion === "0.4.12" && !h.allowOrigin,
      10_000,
    );
    // Seed stale pid/lock files matching the legacy v0.4.12 process
    const pidFileC1 = path.join(dataDirC1, "gamestudio-server.pid");
    const lockFileC1 = path.join(dataDirC1, "server.lock");
    fs.writeFileSync(
      pidFileC1,
      JSON.stringify({ pid: legacyProc.pid, port: portC1 }),
      "utf8",
    );
    fs.writeFileSync(
      lockFileC1,
      JSON.stringify({ pid: legacyProc.pid, port: portC1 }),
      "utf8",
    );

    const legacyRoot = path.join(workDir, "legacy-gamestudio-0412", "server-runtime");
    const appC1 = spawnTrackedExe(
      exePath,
      [`--remote-debugging-port=${cdpPortC1}`],
      {
        ...process.env,
        STUDIO_DATA_DIR: dataDirC1,
        GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDirC1,
        GAMESTUDIO_PORT: String(portC1),
        GAMESTUDIO_ROOT: legacyRoot,
        GAMESTUDIO_NODE_BIN: legacyNode,
        STUDIO_ADMIN_PASSWORD: adminPassword,
        STUDIO_DISCOVERY_ENABLED: "false",
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
      },
      legacyRoot,
    );
    lastElectronHandle = appC1;
    if (appC1.proc.pid) trackedPids.add(appC1.proc.pid);

    const upgradedHealth = await waitForHealthz(
      portC1,
      (h) =>
        h.status === 200 &&
        h.body?.status === "ok" &&
        h.body?.serverVersion !== "0.4.12" &&
        h.allowOrigin === "gamestudio://localhost",
      opts.timeoutMs + 15_000,
    );
    if (typeof upgradedHealth.body?.pid === "number") {
      trackedPids.add(upgradedHealth.body.pid);
    }
    const oldPidKilled = legacyProc.pid ? await waitPidExit(legacyProc.pid, 5000) : false;
    if (!oldPidKilled) {
      throw new Error(`Phase C1 legacy v0.4.12 process PID=${legacyProc.pid} was not terminated`);
    }
    for (const f of [pidFileC1, lockFileC1]) {
      if (fs.existsSync(f)) {
        const raw = fs.readFileSync(f, "utf8");
        if (raw.includes(String(legacyProc.pid))) {
          throw new Error(`Phase C1 stale file ${f} still references old PID ${legacyProc.pid}`);
        }
      }
    }

    const cdpC1 = await connectCdp(cdpPortC1, 20_000);
    cdpSessions.push(cdpC1);
    const diagC1 = await cdpC1.evalJson(
      `window.gsDesktop.invoke("get_desktop_diagnostics")`,
      true,
    );
    if (
      diagC1?.localServerRunning !== true ||
      diagC1?.probe?.corsAllowsElectron !== true ||
      diagC1?.lastServerError !== null ||
      (diagC1?.staleServer !== null && diagC1?.staleServer !== undefined)
    ) {
      throw new Error(`Phase C1 diagnostics failed after upgrade: ${JSON.stringify(diagC1)}`);
    }
    const installDirLower = installDir.toLowerCase();
    if (
      diagC1?.resolvedStudioSource !== "bundled" ||
      !String(diagC1?.resolvedStudioRoot || "").toLowerCase().startsWith(installDirLower) ||
      !String(diagC1?.nodeBin || "").toLowerCase().startsWith(installDirLower) ||
      !Array.isArray(diagC1?.envOverrideWarnings) ||
      diagC1.envOverrideWarnings.length === 0
    ) {
      throw new Error(
        `Phase C1 bundled runtime precedence check failed: ${JSON.stringify({
          installDir,
          resolvedStudioSource: diagC1?.resolvedStudioSource,
          resolvedStudioRoot: diagC1?.resolvedStudioRoot,
          nodeBin: diagC1?.nodeBin,
          envOverrideWarnings: diagC1?.envOverrideWarnings,
        })}`,
      );
    }

    let c1State = null;
    const c1ShellDeadline = Date.now() + 25_000;
    while (Date.now() < c1ShellDeadline) {
      c1State = await cdpC1
        .evalJson(`({
          hasTrigger: Boolean(document.querySelector('[data-testid="account-menu-trigger"]')),
          hasLoginView: Boolean(document.querySelector('[data-testid="login-view"]')),
          hasPassword: Boolean(document.querySelector('#login-password')),
          hasServerErrBox: Boolean(document.querySelector('[data-testid="desktop-local-server-error"]')),
          hasStopStaleBtn: Boolean(document.querySelector('[data-testid="desktop-stop-stale-server-retry"]')),
        })`)
        .catch(() => null);
      if (
        c1State?.hasTrigger &&
        !c1State?.hasServerErrBox &&
        !c1State?.hasStopStaleBtn
      ) {
        break;
      }
      await sleep(200);
    }
    const c1ShellMounted = Boolean(
      c1State?.hasTrigger &&
        !c1State?.hasServerErrBox &&
        !c1State?.hasStopStaleBtn &&
        !c1State?.hasLoginView &&
        !c1State?.hasPassword,
    );
    if (!c1ShellMounted) {
      throw new Error(
        `Phase C1 zero-login auto-auth AppShell did not mount cleanly after legacy v0.4.12 auto-recovery: ${JSON.stringify(c1State)}`,
      );
    }
    const autoAuthC1 = await cdpC1.evalJson(`(async () => {
      const token = localStorage.getItem("gamestudio_app_token") || "";
      const hasSessionToken = token.length > 0;
      let meStatus = 0;
      let sessionKind = null;
      if (hasSessionToken) {
        const meRes = await fetch("http://127.0.0.1:${portC1}/api/auth/me", {
          headers: {
            "X-GameStudio-Client": "app",
            "Authorization": "Bearer " + token,
          },
        });
        meStatus = meRes.status;
        if (meRes.ok) {
          const meBody = await meRes.json();
          sessionKind = meBody?.sessionKind ?? null;
        }
      }
      return { hasSessionToken, meStatus, sessionKind };
    })()`);
    if (
      !autoAuthC1?.hasSessionToken ||
      autoAuthC1?.meStatus !== 200 ||
      autoAuthC1?.sessionKind !== "local_desktop_auto"
    ) {
      throw new Error(
        `Phase C1 local auto-auth session verification failed: ${JSON.stringify(autoAuthC1)}`,
      );
    }

    cdpC1.ws.close();
    if (appC1.proc.pid) {
      killPidForce(appC1.proc.pid);
      await waitPidExit(appC1.proc.pid, 5000);
    }
    if (legacyProc.pid) {
      killPidForce(legacyProc.pid);
      await waitPidExit(legacyProc.pid, 3000);
    }
    if (typeof upgradedHealth.body?.pid === "number") {
      killPidForce(upgradedHealth.body.pid);
      await waitPidExit(upgradedHealth.body.pid, 5000);
    }
    report.phases.phaseC1_legacyReplace = {
      ok: true,
      port: portC1,
      replacedVersion: "0.4.12",
      newVersion: upgradedHealth.body?.serverVersion ?? null,
      oldPidKilled,
      staleServerCleared: true,
      uiLoginOk: c1ShellMounted,
      autoAuthSessionKind: autoAuthC1.sessionKind,
    };

    // Phase C1b: Safety check — unrelated node.exe listening on test port MUST NOT be killed
    const unrelatedNodeDir = path.join(workDir, "unrelated-node-runtime");
    fs.mkdirSync(unrelatedNodeDir, { recursive: true });
    const unrelatedNode = path.join(unrelatedNodeDir, "node.exe");
    fs.copyFileSync(bundledNode, unrelatedNode);
    const unrelatedDir = path.join(workDir, "unrelated-app");
    fs.mkdirSync(unrelatedDir, { recursive: true });
    const unrelatedScript = path.join(unrelatedDir, "worker.js");
    const portC1b = await getFreePort();
    fs.writeFileSync(
      unrelatedScript,
      [
        'const http = require("node:http");',
        "const srv = http.createServer((req, res) => {",
        '  res.writeHead(200, { "Content-Type": "application/json" });',
        '  res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.12" }));',
        "});",
        `srv.listen(${portC1b}, "127.0.0.1");`,
      ].join("\n"),
      "utf8",
    );
    const unrelatedProc = spawn(unrelatedNode, [unrelatedScript], {
      cwd: unrelatedDir,
      windowsHide: true,
      stdio: "ignore",
    });
    if (unrelatedProc.pid) trackedPids.add(unrelatedProc.pid);
    try {
      await waitForHealthz(
        portC1b,
        (h) => h.status === 200 && h.body?.serverVersion === "0.4.12",
        10_000,
      );
      const smUrlC1b = pathToFileURL(
        path.join(installDir, "resources", "app", "dist", "server-manager.js"),
      ).href;
      const { ServerManager: SmC1b } = await import(smUrlC1b);
      const dataDirC1b = path.join(workDir, "data-c1b");
      fs.mkdirSync(dataDirC1b, { recursive: true });
      const mgrC1b = new SmC1b({
        appVersion: "0.6.1",
        resourceDir: null,
        execPath: exePath,
        cwd: workDir,
        env: {
          ...process.env,
          GAMESTUDIO_PORT: String(portC1b),
          STUDIO_DATA_DIR: dataDirC1b,
          GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
          GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        },
      });
      const resC1b = await mgrC1b.ensureLocalServer();
      if (resC1b.runtimeInfo?.localServerRunning !== false) {
        throw new Error(`Phase C1b expected unrelated server NOT treated as running: ${JSON.stringify(resC1b)}`);
      }
      if (resC1b.runtimeInfo?.staleServer?.matchedSignature !== false) {
        throw new Error(`Phase C1b expected matchedSignature=false for unrelated node: ${JSON.stringify(resC1b.runtimeInfo?.staleServer)}`);
      }
      await sleep(400);
      if (!isPidAlive(unrelatedProc.pid)) {
        throw new Error(`Phase C1b SAFETY VIOLATION: unrelated node.exe PID=${unrelatedProc.pid} was killed!`);
      }
      report.phases.phaseC1b_unrelatedNodeSafety = {
        ok: true,
        port: portC1b,
        unrelatedPid: unrelatedProc.pid,
        preserved: true,
      };
    } finally {
      if (unrelatedProc.pid) {
        killPidForce(unrelatedProc.pid);
        await waitPidExit(unrelatedProc.pid, 3000);
      }
    }

    // Phase C2: NSIS silent upgrade kills $INSTDIR node.exe AND server-runtime index.js node.exe,
    // removes dead pid/lock files, and preserves unrelated node.exe
    const dummyKeepalive = path.join(workDir, "dummy-keepalive.js");
    fs.writeFileSync(dummyKeepalive, "setInterval(() => {}, 1000);\n", "utf8");
    const unrelatedNsisDir = path.join(workDir, "unrelated-nsis");
    fs.mkdirSync(unrelatedNsisDir, { recursive: true });
    const unrelatedNsisScript = path.join(unrelatedNsisDir, "keepalive.js");
    fs.writeFileSync(unrelatedNsisScript, "setInterval(() => {}, 1000);\n", "utf8");
    const fakeServerIndex = path.join(
      workDir,
      "fake-tauri",
      "server-runtime",
      "apps",
      "server",
      "dist",
      "index.js",
    );
    fs.mkdirSync(path.dirname(fakeServerIndex), { recursive: true });
    fs.writeFileSync(fakeServerIndex, "setInterval(() => {}, 1000);\n", "utf8");

    const instNodeProc = spawn(bundledNode, [dummyKeepalive], {
      cwd: workDir,
      windowsHide: true,
      stdio: "ignore",
    });
    const fakeRuntimeProc = spawn(unrelatedNode, [fakeServerIndex], {
      cwd: path.dirname(fakeServerIndex),
      windowsHide: true,
      stdio: "ignore",
    });
    const unrelatedNsisProc = spawn(unrelatedNode, [unrelatedNsisScript], {
      cwd: unrelatedNsisDir,
      windowsHide: true,
      stdio: "ignore",
    });
    if (instNodeProc.pid) trackedPids.add(instNodeProc.pid);
    if (fakeRuntimeProc.pid) trackedPids.add(fakeRuntimeProc.pid);
    if (unrelatedNsisProc.pid) trackedPids.add(unrelatedNsisProc.pid);

    const userDotGsDirC2 = path.join(process.env.USERPROFILE || os.homedir(), ".gamestudio");
    fs.mkdirSync(userDotGsDirC2, { recursive: true });
    const c2PidFile = path.join(userDotGsDirC2, "gamestudio-server.pid");
    const c2LockFile = path.join(userDotGsDirC2, "server.lock");
    const seededC2Pid = !fs.existsSync(c2PidFile);
    const seededC2Lock = !fs.existsSync(c2LockFile);
    if (seededC2Pid) fs.writeFileSync(c2PidFile, JSON.stringify({ pid: 999998, port: 3900 }), "utf8");
    if (seededC2Lock) fs.writeFileSync(c2LockFile, JSON.stringify({ pid: 999998, port: 3900 }), "utf8");

    try {
      await sleep(600);
      if (
        !isPidAlive(instNodeProc.pid) ||
        !isPidAlive(fakeRuntimeProc.pid) ||
        !isPidAlive(unrelatedNsisProc.pid)
      ) {
        throw new Error("Phase C2 dummy node processes failed to stay alive before upgrade");
      }

      const upgradeRes = runSilentNsis(opts.installer, `/S /NORUN /D=${installDir}`);
      if (upgradeRes.status !== 0) {
        throw new Error(
          `Phase C2 NSIS silent upgrade failed (status=${upgradeRes.status}): error=${upgradeRes.error?.message || ""}`,
        );
      }
      const instKilled = await waitPidExit(instNodeProc.pid, 5000);
      const runtimeKilled = await waitPidExit(fakeRuntimeProc.pid, 5000);
      const unrelatedPreserved = isPidAlive(unrelatedNsisProc.pid);
      if (!instKilled || !runtimeKilled) {
        throw new Error(
          `Phase C2 NSIS upgrade failed to kill stale processes: instNodeKilled=${instKilled} fakeRuntimeKilled=${runtimeKilled}`,
        );
      }
      if (!unrelatedPreserved) {
        throw new Error(
          `Phase C2 SAFETY VIOLATION: NSIS upgrade killed unrelated node.exe PID=${unrelatedNsisProc.pid}!`,
        );
      }
      const deadPidFileRemoved = seededC2Pid ? !fs.existsSync(c2PidFile) : null;
      const deadLockFileRemoved = seededC2Lock ? !fs.existsSync(c2LockFile) : null;
      if (deadPidFileRemoved === false || deadLockFileRemoved === false) {
        throw new Error(
          `Phase C2 NSIS upgrade left dead pid/lock files: pidRemoved=${deadPidFileRemoved} lockRemoved=${deadLockFileRemoved}`,
        );
      }
      report.phases.phaseC2_nsisUpgradeKillsStale = {
        ok: true,
        instNodeKilled: instKilled,
        fakeRuntimeKilled: runtimeKilled,
        unrelatedNodePreserved: unrelatedPreserved,
        deadPidFileRemoved,
        deadLockFileRemoved,
      };
    } finally {
      if (unrelatedNsisProc.pid) {
        killPidForce(unrelatedNsisProc.pid);
        await waitPidExit(unrelatedNsisProc.pid, 3000);
      }
      if (seededC2Pid && fs.existsSync(c2PidFile)) {
        try { fs.rmSync(c2PidFile, { force: true }); } catch {}
      }
      if (seededC2Lock && fs.existsSync(c2LockFile)) {
        try { fs.rmSync(c2LockFile, { force: true }); } catch {}
      }
    }

    // Phase C3: Legacy Tauri 0.4.16 install dir & HKCU Uninstall registry cleanup
    const legacy0416Dir = path.join(workDir, "legacy-tauri-0416", "GameStudio");
    fs.mkdirSync(path.join(legacy0416Dir, "server-runtime", "apps", "server", "dist"), {
      recursive: true,
    });
    fs.writeFileSync(path.join(legacy0416Dir, "gamestudio-desktop.exe"), "legacy-tauri", "utf8");
    fs.writeFileSync(path.join(legacy0416Dir, "uninstall.exe"), "legacy-uninst", "utf8");
    fs.writeFileSync(
      path.join(legacy0416Dir, "server-runtime", "apps", "server", "dist", "index.js"),
      "// legacy\n",
      "utf8",
    );

    const homeDir = process.env.USERPROFILE || os.homedir();
    const userDotGsDir = path.join(homeDir, ".gamestudio");
    fs.mkdirSync(userDotGsDir, { recursive: true });
    userDataKeepMarker = path.join(userDotGsDir, ".gs-win-e2e-keep");
    fs.writeFileSync(userDataKeepMarker, "keep-me", "utf8");

    const seedRes = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        [
          "$k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GameStudio';",
          "New-Item -Path $k -Force | Out-Null;",
          "Set-ItemProperty -Path $k -Name InstallLocation -Value $env:GS_LEGACY_DIR -Type String;",
          "Set-ItemProperty -Path $k -Name MainBinaryName -Value 'gamestudio-desktop.exe' -Type String;",
          "Set-ItemProperty -Path $k -Name EstimatedSize -Value 1234 -Type DWord;",
          "Set-ItemProperty -Path $k -Name DisplayVersion -Value '0.4.16' -Type String",
        ].join(" "),
      ],
      {
        stdio: "ignore",
        windowsHide: true,
        timeout: 15_000,
        env: { ...process.env, GS_LEGACY_DIR: legacy0416Dir },
      },
    );
    if (seedRes.status !== 0) {
      throw new Error(`Phase C3 failed to seed HKCU Uninstall\\GameStudio (status=${seedRes.status})`);
    }

    // Seed legacy Tauri shortcuts holding the same AppUserModelID (exact v0.5.2 DESKTOP-FJS failure mode)
    const legacyFlatStartMenuLnk = path.join(
      process.env.APPDATA || "",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "GameStudio.lnk",
    );
    const legacyDesktopLnk = path.join(
      process.env.USERPROFILE || os.homedir(),
      "Desktop",
      "GameStudio-Legacy-E2E.lnk",
    );
    seededLegacyLinks.push(legacyFlatStartMenuLnk, legacyDesktopLnk);
    const legacyExePath = path.join(legacy0416Dir, "gamestudio-desktop.exe");
    createShortcutViaHelper({
      lnkPath: legacyFlatStartMenuLnk,
      targetPath: legacyExePath,
      workingDir: legacy0416Dir,
      iconPath: "",
      iconIndex: 0,
      description: "Legacy GameStudio",
      appId: EXPECTED_APP_USER_MODEL_ID,
    });
    createShortcutViaHelper({
      lnkPath: legacyDesktopLnk,
      targetPath: legacyExePath,
      workingDir: legacy0416Dir,
      iconPath: "",
      iconIndex: 0,
      description: "Legacy GameStudio Desktop",
      appId: EXPECTED_APP_USER_MODEL_ID,
    });

    const upgradeC3Res = runSilentNsis(opts.installer, `/S /NORUN /D=${installDir}`);
    if (upgradeC3Res.status !== 0) {
      throw new Error(
        `Phase C3 NSIS silent upgrade failed (status=${upgradeC3Res.status}): error=${upgradeC3Res.error?.message || ""}`,
      );
    }
    if (fs.existsSync(legacy0416Dir)) {
      throw new Error(`Phase C3 legacy Tauri 0.4.16 dir was not cleaned: ${legacy0416Dir}`);
    }
    if (fs.existsSync(legacyFlatStartMenuLnk)) {
      throw new Error(`Phase C3 legacy Start Menu shortcut was not removed: ${legacyFlatStartMenuLnk}`);
    }
    if (fs.existsSync(legacyDesktopLnk)) {
      throw new Error(`Phase C3 legacy Desktop shortcut was not removed: ${legacyDesktopLnk}`);
    }
    const c3StartMenuInfo = assertShortcutMatchesInstall(
      "Phase C3 Start Menu shortcut",
      shortcutPath,
      exePath,
    );
    const c3DesktopInfo = assertShortcutMatchesInstall(
      "Phase C3 Desktop shortcut",
      desktopShortcutPath,
      exePath,
    );
    assertFileExists(path.join(installDir, "GameStudio.exe"), "Phase C3 GameStudio.exe");
    assertFileExists(path.join(installDir, "Uninstall.exe"), "Phase C3 Uninstall.exe");
    if (!fs.existsSync(userDataKeepMarker)) {
      throw new Error(`Phase C3 deleted user data marker: ${userDataKeepMarker}`);
    }

    const regReadRes = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        "$p = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GameStudio' -ErrorAction Stop; $j = @{ InstallLocation = $p.InstallLocation; MainBinaryName = $p.MainBinaryName; EstimatedSize = $p.EstimatedSize; DisplayVersion = $p.DisplayVersion; DisplayIcon = $p.DisplayIcon } | ConvertTo-Json -Compress; [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($j))",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 15_000 },
    );
    if (regReadRes.status !== 0) {
      throw new Error(
        `Phase C3 failed reading HKCU Uninstall\\GameStudio (status=${regReadRes.status}): ${regReadRes.stderr}`,
      );
    }
    const regInfo = JSON.parse(
      Buffer.from((regReadRes.stdout || "").trim(), "base64").toString("utf8"),
    );
    const estimatedSizeKb = Number(regInfo.EstimatedSize || 0);
    if (regInfo.InstallLocation !== installDir) {
      throw new Error(
        `Phase C3 HKCU InstallLocation mismatch: expected ${installDir}, got ${String(regInfo.InstallLocation)}`,
      );
    }
    if (!String(regInfo.DisplayIcon || "").toLowerCase().includes("gamestudio.exe")) {
      throw new Error(
        `Phase C3 HKCU DisplayIcon missing GameStudio.exe: ${String(regInfo.DisplayIcon)}`,
      );
    }
    if (regInfo.MainBinaryName !== null && regInfo.MainBinaryName !== undefined) {
      throw new Error(
        `Phase C3 stale HKCU MainBinaryName still present: ${String(regInfo.MainBinaryName)}`,
      );
    }
    if (!(estimatedSizeKb > 50_000)) {
      throw new Error(
        `Phase C3 expected EstimatedSize > 50000 KB, got ${String(regInfo.EstimatedSize)}`,
      );
    }
    if (regInfo.DisplayVersion === "0.4.16") {
      throw new Error(`Phase C3 DisplayVersion stayed at 0.4.16`);
    }
    report.phases.phaseC3_legacyTauriCleanup = {
      ok: true,
      legacyDirRemoved: true,
      legacyShortcutsRemoved: true,
      startMenuAppId: c3StartMenuInfo.appUserModelId,
      desktopAppId: c3DesktopInfo.appUserModelId,
      registryCleaned: true,
      estimatedSizeKb,
      displayVersion: regInfo.DisplayVersion,
      userDataPreserved: true,
    };

    // Phase D: Port-3900 occupied by non-GameStudio service -> ServerManager falls back
    if (await isPortFree(3900)) {
      const dummy3900 = http.createServer((req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain", Connection: "close" });
        res.end("other-service");
      });
      activeServers.push(dummy3900);
      await new Promise((resolve, reject) => {
        dummy3900.once("error", reject);
        dummy3900.listen(3900, "127.0.0.1", resolve);
      });

      const dataDirD = path.join(workDir, "data-d");
      fs.mkdirSync(dataDirD, { recursive: true });
      lastDataDirForLogs = dataDirD;

      const smUrl = pathToFileURL(
        path.join(installDir, "resources", "app", "dist", "server-manager.js"),
      ).href;
      const { ServerManager } = await import(smUrl);
      const envD = { ...process.env };
      delete envD.GAMESTUDIO_PORT;
      delete envD.STUDIO_PORT;
      envD.STUDIO_DATA_DIR = dataDirD;
      envD.STUDIO_ADMIN_PASSWORD = adminPassword;
      envD.STUDIO_DISCOVERY_ENABLED = "false";
      envD.GAMESTUDIO_DISABLE_LAUNCH_AGENT = "1";
      envD.GAMESTUDIO_DISABLE_LEGACY_ROOT = "1";

      const mgrD = new ServerManager({
        appVersion: "0.5.1",
        resourceDir: null,
        execPath: exePath,
        cwd: workDir,
        startupTimeoutMs: opts.timeoutMs,
        env: envD,
      });
      const resD = await mgrD.ensureLocalServer();
      const fallbackPort = resD.runtimeInfo?.activePort ?? mgrD.getPort();
      const daemonPidD = mgrD.getDaemonPid();
      if (daemonPidD) trackedPids.add(daemonPidD);
      try {
        if (!resD.runtimeInfo?.localServerRunning) {
          throw new Error(
            `Phase D fallback server failed to start: ${JSON.stringify(resD.runtimeInfo)}`,
          );
        }
        if (!(fallbackPort > 3900 && fallbackPort <= 3920)) {
          throw new Error(
            `Phase D expected fallback port in 3901..3920, got ${String(fallbackPort)}`,
          );
        }
        report.phases.phaseD_portFallback = {
          ok: true,
          occupiedPort: 3900,
          fallbackPort,
        };
      } finally {
        await mgrD.stopDaemonServerGracefully().catch(() => undefined);
        if (daemonPidD) killPidForce(daemonPidD);
        dummy3900.closeAllConnections?.();
        await new Promise((resolve) => dummy3900.close(() => resolve()));
      }
    } else {
      report.phases.phaseD_portFallback = {
        ok: true,
        skippedReason: "port 3900 was already occupied on runner before Phase D",
      };
    }

    // Phase E: Real Windows auto-update E2E (2-hop 302 mock server, Minisign, verify-then-stop, tamper rejection, prod pubkey guard)
    const phaseEDir = path.join(workDir, "phase-e-update");
    const dataDirE = path.join(phaseEDir, "data");
    const userDataDirE = path.join(phaseEDir, "user-data");
    const captureFileE = path.join(phaseEDir, "captured-installer.json");
    fs.mkdirSync(dataDirE, { recursive: true });
    fs.mkdirSync(userDataDirE, { recursive: true });
    lastDataDirForLogs = dataDirE;

    const installedAppPkg = JSON.parse(
      fs.readFileSync(path.join(installDir, "resources", "app", "package.json"), "utf8"),
    );
    const installedAppVersion = String(installedAppPkg?.version || "").trim();
    const phaseETargetVersion = derivePhaseETargetVersion(installedAppVersion);

    const dummyInstallerPath = path.join(phaseEDir, `GameStudio_${phaseETargetVersion}_x64-setup.exe`);
    const dummyInstallerBytes = Buffer.alloc(256 * 1024, 0x4d);
    dummyInstallerBytes.write("MZ", 0, "ascii");
    fs.writeFileSync(dummyInstallerPath, dummyInstallerBytes);
    const expectedSha256E = crypto.createHash("sha256").update(dummyInstallerBytes).digest("hex");
    const tamperedBytesE = Buffer.from(dummyInstallerBytes);
    tamperedBytesE[4096] ^= 0x01;

    const kpE = generateMinisignKeypair({ encrypted: false });
    const keyFileE = path.join(phaseEDir, "phase-e-minisign.key");
    fs.writeFileSync(keyFileE, kpE.secretKeyText, { mode: 0o600 });
    const { signature: sigE } = await signFileWithMinisign(dummyInstallerPath, {
      keyFile: keyFileE,
      verifyPubkey: kpE.publicKeyBase64,
    });

    const portE = await getFreePort();
    const cdpPortE = await getFreePort();
    let localServerAliveDuringDownload = false;
    const mockE = await startMockWindowsUpdateReleaseServers({
      targetVersion: phaseETargetVersion,
      installerBytes: dummyInstallerBytes,
      signature: sigE,
      tamperedBytes: tamperedBytesE,
      chunkCount: 4,
      chunkDelayMs: 80,
      onMidDownloadProbe: async () => {
        const h = await fetchHealthz(portE);
        if (h.status === 200 && h.body?.status === "ok") {
          localServerAliveDuringDownload = true;
        }
      },
    });
    activeServers.push({
      closeAllConnections: () => undefined,
      close: () => void mockE.close(),
    });

    const appE = spawnTrackedExe(
      exePath,
      [`--remote-debugging-port=${cdpPortE}`],
      {
        ...process.env,
        STUDIO_DATA_DIR: dataDirE,
        GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDirE,
        GAMESTUDIO_PORT: String(portE),
        STUDIO_ADMIN_PASSWORD: adminPassword,
        STUDIO_DISCOVERY_ENABLED: "false",
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
        GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS: "1",
        GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
        GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kpE.publicKeyBase64,
        GAMESTUDIO_TEST_UPDATER_CAPTURE_INSTALLER_FILE: captureFileE,
      },
      workDir,
    );
    lastElectronHandle = appE;
    if (appE.proc.pid) trackedPids.add(appE.proc.pid);

    try {
      const healthE = await waitForHealthz(
        portE,
        (h) => h.status === 200 && h.body?.status === "ok",
        opts.timeoutMs,
      );
      if (typeof healthE.body?.pid === "number") {
        trackedPids.add(healthE.body.pid);
      }

      const cdpE = await connectCdp(cdpPortE, 25_000);
      cdpSessions.push(cdpE);
      const bridgeDeadlineE = Date.now() + 20_000;
      while (Date.now() < bridgeDeadlineE) {
        const b = await cdpE
          .evalJson(`({ runtime: window.gsDesktop?.runtime ?? null })`)
          .catch(() => null);
        if (b?.runtime === "electron") break;
        await sleep(200);
      }

      const checkE = await cdpE.evalJson(
        `window.gsDesktop.invoke("check_desktop_update", { endpoints: [${JSON.stringify(mockE.manifestUrl)}] })`,
        true,
      );
      if (!checkE?.available || checkE.version !== phaseETargetVersion || checkE.installDirWritable !== true) {
        throw new Error(`Phase E check_desktop_update failed: ${JSON.stringify(checkE)}`);
      }

      const insecureCheckE = await cdpE.evalJson(
        `window.gsDesktop.invoke("check_desktop_update", { endpoints: ["http://example.com/latest.json"] })`,
        true,
      );
      if (
        insecureCheckE?.available !== false ||
        !/HTTPS/i.test((insecureCheckE?.errors || []).join(" "))
      ) {
        throw new Error(`Phase E insecure HTTP was not rejected: ${JSON.stringify(insecureCheckE)}`);
      }

      const tamperErrE = await cdpE.evalJson(
        `(async () => {
          try {
            await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(mockE.tamperedManifestUrl)}],
              relaunch: false,
            });
            return "UNEXPECTED_SUCCESS";
          } catch (err) {
            return err && err.message ? err.message : String(err);
          }
        })()`,
        true,
      );
      if (!/Minisign Ed25519 验签失败/.test(String(tamperErrE))) {
        throw new Error(`Phase E tampered payload was not rejected: ${String(tamperErrE)}`);
      }
      const healthAfterTamper = await fetchHealthz(portE);
      if (healthAfterTamper.status !== 200 || healthAfterTamper.body?.status !== "ok") {
        throw new Error(`Phase E local server stopped after tampered download!`);
      }

      const installE = await cdpE.evalJson(
        `(async () => {
          const events = [];
          const unsub = window.gsDesktop.listen("desktop-update-progress", (ev) => {
            const p = ev && ev.payload && typeof ev.payload === "object" ? ev.payload : ev;
            events.push({ phase: p.phase, downloadedBytes: p.downloadedBytes, totalBytes: p.totalBytes });
          });
          try {
            const version = await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(mockE.manifestUrl)}],
              relaunch: false,
            });
            return { version, events };
          } finally {
            unsub();
          }
        })()`,
        true,
      );
      const phasesE = (installE?.events || []).map((e) => e.phase);
      const dlBytesE = (installE?.events || [])
        .filter((e) => e.phase === "downloading" && e.downloadedBytes > 0)
        .map((e) => e.downloadedBytes);
      if (
        installE?.version !== phaseETargetVersion ||
        !phasesE.includes("downloading") ||
        !phasesE.includes("verifying") ||
        !phasesE.includes("installing") ||
        phasesE[phasesE.length - 1] !== "installed" ||
        dlBytesE.length < 2 ||
        dlBytesE[dlBytesE.length - 1] <= dlBytesE[0]
      ) {
        throw new Error(`Phase E install progress check failed: ${JSON.stringify(installE)}`);
      }
      if (!localServerAliveDuringDownload) {
        throw new Error("Phase E local server was not alive during mid-download probe!");
      }

      const updaterUrlE = pathToFileURL(
        path.join(installDir, "resources", "app", "dist", "updater.js"),
      ).href;
      const contractsUrlE = pathToFileURL(
        path.join(installDir, "resources", "app", "dist", "contracts.js"),
      ).href;
      const { verifyMinisignSignature: installedVerify, checkDesktopUpdate: installedCheck } =
        await import(updaterUrlE);
      const { DEFAULT_MINISIGN_PUBKEY_B64 } = await import(contractsUrlE);

      const captureCheckE = await verifyPhaseEUpdateCapture({
        capturePath: captureFileE,
        expectedSha256: expectedSha256E,
        expectedSizeBytes: dummyInstallerBytes.length,
        signature: sigE,
        publicKeyBase64: kpE.publicKeyBase64,
        verifyMinisignSignature: installedVerify,
      });

      const serverStoppedAfterVerify = await waitForPortClosed(portE, 6000);
      if (!serverStoppedAfterVerify) {
        throw new Error(`Phase E expected local server :${portE} to stop after verification`);
      }

      const prodKeyReject = await installedVerify(
        captureCheckE.installerPath,
        sigE,
        DEFAULT_MINISIGN_PUBKEY_B64,
      );
      if (prodKeyReject.valid !== false) {
        throw new Error("Phase E production pubkey unexpectedly accepted synthetic signature!");
      }
      const downgradeCheckE = await installedCheck(
        ["https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"],
        {
          currentVersion: installedAppVersion,
          platform: "win32",
          arch: "x64",
          installDirWritable: true,
          fetchImpl: async () =>
            new Response(null, {
              status: 302,
              headers: { Location: `http://127.0.0.1:${mockE.assetsPort}/release-assets/latest.json` },
            }),
        },
      );
      if (
        downgradeCheckE.available !== false ||
        !/HTTPS|降级/.test((downgradeCheckE.errors || []).join(" "))
      ) {
        throw new Error(`Phase E HTTPS downgrade was not blocked: ${JSON.stringify(downgradeCheckE)}`);
      }

      report.phases.phaseE_realAutoUpdate = {
        ok: true,
        currentVersion: installedAppVersion,
        targetVersion: installE.version,
        phases: phasesE,
        downloadProgressSamples: dlBytesE.length,
        localServerAliveDuringDownload,
        tamperRejected: true,
        serverStoppedAfterVerify,
        captureVerified: captureCheckE,
        prodKeyRejectedSynthetic: true,
        httpsDowngradeBlocked: true,
      };
    } finally {
      await mockE.close().catch(() => undefined);
      if (appE.proc.pid) {
        killPidForce(appE.proc.pid);
        await waitPidExit(appE.proc.pid, 5000);
      }
    }

    // Phase E2: Real exit handoff (relaunch: true, NO captureInstallerFile mock) under S1 standard & S2 Job Object
    const e2Dir = path.join(workDir, "phase-e2-handoff");
    fs.mkdirSync(e2Dir, { recursive: true });
    const e2Results = {};
    const s1Target = derivePhaseETargetVersion(installedAppVersion);
    const s2Target = derivePhaseETargetVersion(s1Target);

    for (const scenario of [
      { key: "S1_standard", targetVersion: s1Target, useJobObject: false },
      { key: "S2_jobObject", targetVersion: s2Target, useJobObject: true },
    ]) {
      const scDir = path.join(e2Dir, scenario.key);
      const scData = path.join(scDir, "data");
      const scUserData = path.join(scDir, "user-data");
      fs.mkdirSync(scData, { recursive: true });
      fs.mkdirSync(scUserData, { recursive: true });
      lastDataDirForLogs = scData;

      const built = await compileAndSignMockNsis({
        workDir: scDir,
        targetVersion: scenario.targetVersion,
        kp: kpE,
        keyFile: keyFileE,
      });
      const mockS = await startMockWindowsUpdateReleaseServers({
        targetVersion: scenario.targetVersion,
        installerBytes: built.installerBytes,
        signature: built.signature,
        tamperedBytes: Buffer.from(built.installerBytes),
      });
      activeServers.push({ closeAllConnections: () => undefined, close: () => void mockS.close() });
      const portS = await getFreePort();
      const cdpPortS = await getFreePort();
      const childEnvS = {
        ...process.env,
        STUDIO_DATA_DIR: scData,
        GAMESTUDIO_ELECTRON_USER_DATA_DIR: scUserData,
        GAMESTUDIO_PORT: String(portS),
        STUDIO_ADMIN_PASSWORD: adminPassword,
        STUDIO_DISCOVERY_ENABLED: "false",
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
        GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS: "1",
        GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
        GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kpE.publicKeyBase64,
      };
      let oldPidS = 0;
      let jobLauncherProc = null;
      let appS = null;
      try {
        if (scenario.useJobObject) {
          const jobReceipt = path.join(scDir, "job-receipt.json");
          const ps1Path = path.join(scDir, "launch-in-job.ps1");
          const ps1Body = buildWindowsJobObjectLauncherPs1({
            exePath,
            args: [`--remote-debugging-port=${cdpPortS}`],
            receiptPath: jobReceipt,
          });
          fs.writeFileSync(ps1Path, `\uFEFF${ps1Body}`, "utf8");
          let jobStdout = "";
          let jobStderr = "";
          jobLauncherProc = spawn(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ps1Path],
            {
              env: {
                ...childEnvS,
                GS_JOB_EXE: exePath,
                GS_JOB_CMD: `"${exePath}" --remote-debugging-port=${cdpPortS}`,
                GS_JOB_RECEIPT: jobReceipt,
              },
              cwd: workDir,
              stdio: ["ignore", "pipe", "pipe"],
              windowsHide: true,
            },
          );
          jobLauncherProc.stdout?.on("data", (chunk) => {
            jobStdout += String(chunk);
          });
          jobLauncherProc.stderr?.on("data", (chunk) => {
            jobStderr += String(chunk);
          });
          const jrDeadline = Date.now() + 20_000;
          while (Date.now() < jrDeadline && !fs.existsSync(jobReceipt)) {
            if (jobLauncherProc.exitCode !== null) {
              throw new Error(
                `Phase E2 ${scenario.key} job launcher exited early (code=${jobLauncherProc.exitCode}): stdout=${jobStdout.trim()} stderr=${jobStderr.trim()}`,
              );
            }
            await sleep(100);
          }
          if (!fs.existsSync(jobReceipt)) {
            throw new Error(
              `Phase E2 ${scenario.key} timed out waiting for job-receipt.json: stdout=${jobStdout.trim()} stderr=${jobStderr.trim()}`,
            );
          }
          const jr = JSON.parse(fs.readFileSync(jobReceipt, "utf8").replace(/^\uFEFF/, ""));
          if (!jr.inJob) throw new Error(`Phase E2 ${scenario.key} expected IsProcessInJob=true`);
          oldPidS = jr.pid;
        } else {
          appS = spawnTrackedExe(exePath, [`--remote-debugging-port=${cdpPortS}`], childEnvS, workDir);
          oldPidS = appS.proc.pid;
        }
        trackedPids.add(oldPidS);
        const hBefore = await waitForHealthz(
          portS,
          (h) => h.status === 200 && h.body?.status === "ok",
          opts.timeoutMs,
        );
        if (hBefore.body?.pid) trackedPids.add(hBefore.body.pid);

        const cdpS = await connectCdp(cdpPortS, 25_000);
        cdpSessions.push(cdpS);
        const brDeadline = Date.now() + 20_000;
        while (Date.now() < brDeadline) {
          const b = await cdpS.evalJson(`({ runtime: window.gsDesktop?.runtime ?? null })`).catch(() => null);
          if (b?.runtime === "electron") break;
          await sleep(200);
        }

        const installedRes = await cdpS.evalJson(
          `window.gsDesktop.invoke("install_desktop_update", {
            endpoints: [${JSON.stringify(mockS.manifestUrl)}],
            relaunch: true,
          })`,
          true,
        );
        if (installedRes !== scenario.targetVersion) {
          throw new Error(`Phase E2 ${scenario.key} returned ${installedRes}, expected ${scenario.targetVersion}`);
        }
        cdpS.ws.close();

        const oldExited = await waitPidExit(oldPidS, 30_000);
        if (!oldExited) throw new Error(`Phase E2 ${scenario.key} old PID ${oldPidS} did not exit`);

        // Wait for NSIS receipt, new GameStudio.exe /healthz, and updated package.json
        const hAfter = await waitForHealthz(
          portS,
          (h) => h.status === 200 && h.body?.status === "ok",
          60_000,
        );
        if (hAfter.body?.pid) trackedPids.add(hAfter.body.pid);
        if (!fs.existsSync(built.receiptPath)) {
          throw new Error(`Phase E2 ${scenario.key} NSIS receipt missing`);
        }
        const nsisReceipt = parsePhaseENsisReceipt(fs.readFileSync(built.receiptPath, "utf8"));
        if (!String(nsisReceipt.params || "").includes("/NORUN")) {
          throw new Error(`Phase E2 ${scenario.key} NSIS missing /NORUN: ${JSON.stringify(nsisReceipt)}`);
        }
        const newPkg = JSON.parse(
          fs.readFileSync(path.join(installDir, "resources", "app", "package.json"), "utf8"),
        );
        if (newPkg.version !== scenario.targetVersion) {
          throw new Error(`Phase E2 ${scenario.key} package.json=${newPkg.version}, expected ${scenario.targetVersion}`);
        }
        const stateS = JSON.parse(
          fs.readFileSync(path.join(scUserData, "updater-handoff-state.json"), "utf8"),
        );
        for (const reqPhase of [
          "helper_ready",
          "waiting_parent",
          "applying",
          "verifying_version",
          "relaunching",
          "succeeded",
        ]) {
          if (!stateS.phaseHistory?.includes(reqPhase)) {
            throw new Error(`Phase E2 ${scenario.key} missing phase ${reqPhase}: ${JSON.stringify(stateS)}`);
          }
        }
        const newProcs = listWin32Processes().filter(
          (p) =>
            String(p?.Name || "").toLowerCase() === "gamestudio.exe" &&
            Number(p?.ProcessId) !== oldPidS,
        );
        if (newProcs.length === 0) {
          throw new Error(`Phase E2 ${scenario.key} no new GameStudio.exe PID found after relaunch`);
        }
        e2Results[scenario.key] = {
          ok: true,
          oldPid: oldPidS,
          newPid: Number(newProcs[0].ProcessId),
          targetVersion: scenario.targetVersion,
          phaseHistory: stateS.phaseHistory,
          nsisReceipt,
        };
      } finally {
        await mockS.close().catch(() => undefined);
        killProcessesUnderDir(installDir);
        if (jobLauncherProc?.pid) killPidForce(jobLauncherProc.pid);
        if (appS?.proc?.pid) killPidForce(appS.proc.pid);
        await sleep(500);
      }
    }
    report.phases.phaseE2_realExitHandoff = { ok: true, scenarios: e2Results };

    // Phase E3: Failure fallback relaunch (exit code 5) + forced helper spawn failure aborts quit
    const e3Dir = path.join(workDir, "phase-e3-failure");
    const e3Data = path.join(e3Dir, "data");
    const e3UserData = path.join(e3Dir, "user-data");
    fs.mkdirSync(e3Data, { recursive: true });
    fs.mkdirSync(e3UserData, { recursive: true });
    lastDataDirForLogs = e3Data;
    const e3Target = derivePhaseETargetVersion(s2Target);
    const builtFail = await compileAndSignMockNsis({
      workDir: e3Dir,
      targetVersion: e3Target,
      kp: kpE,
      keyFile: keyFileE,
      failExitCode: 5,
    });
    const mockE3 = await startMockWindowsUpdateReleaseServers({
      targetVersion: e3Target,
      installerBytes: builtFail.installerBytes,
      signature: builtFail.signature,
      tamperedBytes: Buffer.from(builtFail.installerBytes),
    });
    activeServers.push({ closeAllConnections: () => undefined, close: () => void mockE3.close() });
    const portE3 = await getFreePort();
    const cdpPortE3 = await getFreePort();
    const appE3 = spawnTrackedExe(
      exePath,
      [`--remote-debugging-port=${cdpPortE3}`],
      {
        ...process.env,
        STUDIO_DATA_DIR: e3Data,
        GAMESTUDIO_ELECTRON_USER_DATA_DIR: e3UserData,
        GAMESTUDIO_PORT: String(portE3),
        STUDIO_ADMIN_PASSWORD: adminPassword,
        STUDIO_DISCOVERY_ENABLED: "false",
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
        GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS: "1",
        GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
        GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kpE.publicKeyBase64,
      },
      workDir,
    );
    try {
      await waitForHealthz(portE3, (h) => h.status === 200 && h.body?.status === "ok", opts.timeoutMs);
      const cdpE3 = await connectCdp(cdpPortE3, 25_000);
      cdpSessions.push(cdpE3);
      const brDeadlineE3 = Date.now() + 20_000;
      while (Date.now() < brDeadlineE3) {
        const b = await cdpE3.evalJson(`({ runtime: window.gsDesktop?.runtime ?? null })`).catch(() => null);
        if (b?.runtime === "electron") break;
        await sleep(200);
      }
      await cdpE3.evalJson(
        `window.gsDesktop.invoke("install_desktop_update", {
          endpoints: [${JSON.stringify(mockE3.manifestUrl)}],
          relaunch: true,
        })`,
        true,
      );
      cdpE3.ws.close();
      await waitPidExit(appE3.proc.pid, 30_000);

      // Old app MUST automatically relaunch so user never sees an empty desktop!
      await waitForHealthz(portE3, (h) => h.status === 200 && h.body?.status === "ok", 60_000);
      const stateE3 = JSON.parse(
        fs.readFileSync(path.join(e3UserData, "updater-handoff-state.json"), "utf8"),
      );
      if (stateE3.phase !== "failed" || stateE3.acknowledged !== false) {
        throw new Error(`Phase E3a expected failed unacknowledged state: ${JSON.stringify(stateE3)}`);
      }
      if (!stateE3.errorLogPath || !fs.existsSync(stateE3.errorLogPath)) {
        throw new Error(`Phase E3a missing Item-129 error log: ${JSON.stringify(stateE3)}`);
      }
      if (!stateE3.stagedArtifactPath || !fs.existsSync(stateE3.stagedArtifactPath)) {
        throw new Error(`Phase E3a staged installer was unexpectedly deleted: ${JSON.stringify(stateE3)}`);
      }

      // E3b: Forced handoff spawn failure aborts quit and keeps parent alive
      killProcessesUnderDir(installDir);
      await sleep(500);
      const cdpPortE3b = await getFreePort();
      const portE3b = await getFreePort();
      const appE3b = spawnTrackedExe(
        exePath,
        [`--remote-debugging-port=${cdpPortE3b}`],
        {
          ...process.env,
          STUDIO_DATA_DIR: e3Data,
          GAMESTUDIO_ELECTRON_USER_DATA_DIR: e3UserData,
          GAMESTUDIO_PORT: String(portE3b),
          STUDIO_ADMIN_PASSWORD: adminPassword,
          STUDIO_DISCOVERY_ENABLED: "false",
          GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
          GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
          GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
          GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS: "1",
          GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
          GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kpE.publicKeyBase64,
          GAMESTUDIO_TEST_UPDATER_FORCE_HANDOFF_SPAWN_FAIL: "1",
          GAMESTUDIO_TEST_UPDATER_HANDOFF_TIMEOUT_MS: "800",
        },
        workDir,
      );
      try {
        await waitForHealthz(portE3b, (h) => h.status === 200 && h.body?.status === "ok", opts.timeoutMs);
        const cdpE3b = await connectCdp(cdpPortE3b, 25_000);
        cdpSessions.push(cdpE3b);
        const brDeadlineE3b = Date.now() + 20_000;
        while (Date.now() < brDeadlineE3b) {
          const b = await cdpE3b.evalJson(`({ runtime: window.gsDesktop?.runtime ?? null })`).catch(() => null);
          if (b?.runtime === "electron") break;
          await sleep(200);
        }
        const abortErr = await cdpE3b.evalJson(
          `(async () => {
            try {
              await window.gsDesktop.invoke("install_desktop_update", {
                endpoints: [${JSON.stringify(mockE3.manifestUrl)}],
                relaunch: true,
              });
              return "UNEXPECTED_SUCCESS";
            } catch (err) {
              return err && err.message ? err.message : String(err);
            }
          })()`,
          true,
        );
        if (!/HANDOFF_SPAWN_FAILED|交接/.test(String(abortErr))) {
          throw new Error(`Phase E3b expected HANDOFF_SPAWN_FAILED, got ${abortErr}`);
        }
        await sleep(1200);
        if (!isPidAlive(appE3b.proc.pid)) {
          throw new Error("Phase E3b parent process unexpectedly exited after handshake failure!");
        }
        const stQuery = await cdpE3b.evalJson(
          `window.gsDesktop.invoke("get_desktop_update_handoff_state")`,
        );
        if (stQuery?.phase !== "failed") {
          throw new Error(`Phase E3b expected failed state via IPC: ${JSON.stringify(stQuery)}`);
        }
        await cdpE3b.evalJson(`window.gsDesktop.invoke("dismiss_desktop_update_handoff_state")`);
        report.phases.phaseE3_failureFallbackAndHandshakeAbort = {
          ok: true,
          exitCode5FallbackRelaunched: true,
          errorLogPath: stateE3.errorLogPath,
          forcedSpawnFailAbortedQuit: true,
        };
      } finally {
        if (appE3b.proc.pid) killPidForce(appE3b.proc.pid);
      }
    } finally {
      await mockE3.close().catch(() => undefined);
      killProcessesUnderDir(installDir);
    }

    report.ok = true;
    console.log(JSON.stringify(report, null, 2));
  } catch (err) {
    const launchLogPath = path.join(lastDataDirForLogs, "desktop-launch.log");
    const serverLogPath = path.join(lastDataDirForLogs, "server-daemon.log");
    console.error("[verify-desktop-electron-windows-packaged] FAILED:", err);
    console.error("--- partial report ---\n", JSON.stringify(report, null, 2));
    console.error("--- desktop-launch.log tail ---\n", readTail(launchLogPath, 60));
    console.error("--- server-daemon.log tail ---\n", readTail(serverLogPath, 60));
    if (lastElectronHandle) {
      console.error("--- electron stdout ---\n", lastElectronHandle.getStdout());
      console.error("--- electron stderr ---\n", lastElectronHandle.getStderr());
    }
    const procs = listWin32Processes().filter((p) => {
      const n = String(p?.Name || "").toLowerCase();
      return n.includes("gamestudio") || n === "node.exe" || n.includes("opencode");
    });
    console.error("--- relevant Win32 processes ---\n", JSON.stringify(procs, null, 2));
    process.exitCode = 1;
  } finally {
    for (const s of cdpSessions) {
      try {
        s.ws.close();
      } catch {
        // ignore
      }
    }
    for (const srv of activeServers) {
      try {
        srv.closeAllConnections?.();
        srv.close();
      } catch {
        // ignore
      }
    }
    console.error(`[win-e2e ${new Date().toISOString()}] finally: cleaning trackedPids (${trackedPids.size})`);
    for (const pid of trackedPids) {
      if (isPidAlive(pid)) killPidForce(pid);
    }
    console.error(`[win-e2e ${new Date().toISOString()}] finally: killing processes under installDir & legacy-tauri`);
    killProcessesUnderDir(installDir);
    killProcessesUnderDir(path.join(workDir, "legacy-tauri"));
    const uninstaller = path.join(installDir, "Uninstall.exe");
    if (fs.existsSync(uninstaller)) {
      console.error(`[win-e2e ${new Date().toISOString()}] finally: running best-effort silent uninstall`);
      try {
        await runSilentUninstallBestEffort(uninstaller, installDir, 15_000);
      } catch {
        // ignore
      }
    }
    for (const lnk of seededLegacyLinks) {
      if (lnk && fs.existsSync(lnk)) {
        try {
          fs.unlinkSync(lnk);
        } catch {
          // ignore
        }
      }
    }
    if (userDataKeepMarker && fs.existsSync(userDataKeepMarker)) {
      try {
        fs.unlinkSync(userDataKeepMarker);
      } catch {
        // ignore
      }
    }
    if (ownedWorkDir) {
      console.error(`[win-e2e ${new Date().toISOString()}] finally: removing workDir`);
      try {
        await removeDirBestEffort(workDir, 15_000);
      } catch {
        // ignore cleanup warnings
      }
    }
    console.error(`[win-e2e ${new Date().toISOString()}] cleanup complete, exiting`);
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  main()
    .then(() => {
      process.exit(process.exitCode ?? 0);
    })
    .catch((err) => {
      console.error("[verify-desktop-electron-windows-packaged] fatal:", err);
      process.exit(1);
    });
}
