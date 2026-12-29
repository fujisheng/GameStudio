#!/usr/bin/env node
/**
 * GameStudio 控制面服务端 macOS launchd 独立守护管理脚本
 *
 * 目标：将 `:3900` Node 服务托付给用户级 LaunchAgent（`com.gamestudio.server`），
 * 彻底解耦 Orca / 终端会话生命周期；意外退出后由系统在 `ThrottleInterval=3s` 内自动拉起。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LAUNCH_AGENT_LABEL = "com.gamestudio.server";
export const ASSOCIATED_BUNDLE_IDENTIFIER = "com.gamestudio.workbench";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

function escapeXml(raw) {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function sanitizePathEntry(rawEntry) {
  const trimmed = String(rawEntry || "").trim();
  if (!trimmed || !trimmed.startsWith("/")) {
    return null;
  }
  if (/\/orca\/agy-sessions\//i.test(trimmed)) {
    return null;
  }
  if (/\/Application Support\/orca\/[^/]*sessions\//i.test(trimmed)) {
    return null;
  }
  if (/^\/Volumes\/(?:.*\/)?node_modules\/\.bin(?:\/|$)/i.test(trimmed)) {
    return null;
  }
  const normalized = path.posix.normalize(trimmed);
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

export function buildEnrichedPath(nodeBin, homeDir, rawPath = "") {
  const candidates = [
    path.posix.dirname(nodeBin),
    path.posix.join(homeDir, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...String(rawPath || "").split(":"),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const deduped = [];
  for (const raw of candidates) {
    const clean = sanitizePathEntry(raw);
    if (clean && !deduped.includes(clean)) {
      deduped.push(clean);
    }
  }
  return deduped.join(":");
}

export function resolveDaemonConfig(env = process.env, options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const homeDir = path.resolve(options.homeDir || os.homedir());
  const nodeBin = path.resolve(options.nodeBin || process.execPath);
  const dataDir = path.resolve(
    env.STUDIO_DATA_DIR?.trim() || "/Volumes/FData/MacStorage/GameStudioData",
  );
  const tmpDir = path.resolve(
    env.TMPDIR?.trim() || path.join(dataDir, "tmp"),
  );
  const host = env.STUDIO_HOST?.trim() || "0.0.0.0";
  const parsedPort = Number.parseInt(String(env.STUDIO_PORT || "3900"), 10);
  const port =
    Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : 3900;

  return {
    label: LAUNCH_AGENT_LABEL,
    associatedBundleIdentifiers: [ASSOCIATED_BUNDLE_IDENTIFIER],
    repoRoot,
    entryPath: path.join(repoRoot, "apps", "server", "dist", "index.js"),
    webDistDir: path.join(repoRoot, "apps", "web", "dist"),
    dataDir,
    tmpDir,
    host,
    port,
    nodeBin,
    homeDir,
    plistPath: path.join(
      homeDir,
      "Library",
      "LaunchAgents",
      `${LAUNCH_AGENT_LABEL}.plist`,
    ),
    logPath: path.join(homeDir, "Library", "Logs", "GameStudio", "server-daemon.log"),
    pathEnv: buildEnrichedPath(nodeBin, homeDir, env.PATH || ""),
  };
}

export function buildLaunchAgentPlist(config) {
  const envEntries = [
    ["HOME", config.homeDir],
    ["PATH", config.pathEnv],
    ["TMPDIR", config.tmpDir],
    ["STUDIO_DATA_DIR", config.dataDir],
    ["STUDIO_HOST", config.host],
    ["STUDIO_PORT", String(config.port)],
    ["STUDIO_SUPERVISED", "1"],
    ["STUDIO_WEB_DIST_DIR", config.webDistDir],
  ];

  const envXml = envEntries
    .map(
      ([key, val]) =>
        `    <key>${escapeXml(key)}</key>\n    <string>${escapeXml(val)}</string>`,
    )
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${escapeXml(config.label)}</string>`,
    "  <key>AssociatedBundleIdentifiers</key>",
    "  <array>",
    ...(config.associatedBundleIdentifiers || [ASSOCIATED_BUNDLE_IDENTIFIER]).map(
      (id) => `    <string>${escapeXml(id)}</string>`,
    ),
    "  </array>",
    "  <key>ProgramArguments</key>",
    "  <array>",
    `    <string>${escapeXml(config.nodeBin)}</string>`,
    `    <string>${escapeXml(config.entryPath)}</string>`,
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  <string>${escapeXml(config.homeDir)}</string>`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    envXml,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>ThrottleInterval</key>",
    "  <integer>3</integer>",
    "  <key>ExitTimeOut</key>",
    "  <integer>15</integer>",
    "  <key>ProcessType</key>",
    "  <string>Interactive</string>",
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(config.logPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(config.logPath)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, content, "utf8");
  fs.renameSync(tmpFile, filePath);
}

export function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function domainTarget() {
  if (typeof process.getuid !== "function") {
    throw new Error("launchctl 仅支持 POSIX/macOS 用户域");
  }
  return `gui/${process.getuid()}`;
}

function readLaunchdState(domain, label) {
  const res = spawnSync("launchctl", ["print", `${domain}/${label}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    return { loaded: false, pid: null };
  }
  const match = /\bpid\s*=\s*(\d+)/.exec(res.stdout || "");
  const pid = match ? Number.parseInt(match[1], 10) : null;
  return {
    loaded: true,
    pid: Number.isInteger(pid) && pid > 0 ? pid : null,
  };
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function findListeningGameStudioPids(port) {
  const res = spawnSync(
    "lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  if (res.status !== 0 || !res.stdout) {
    return [];
  }
  const pids = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    const pid = Number.parseInt(line.trim(), 10);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const ps = spawnSync("ps", ["-p", String(pid), "-o", "command="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const cmd = (ps.stdout || "").toLowerCase();
    if (cmd.includes("apps/server/dist/index.js") || cmd.includes("gamestudio")) {
      pids.push(pid);
    }
  }
  return pids;
}

async function stopListeningGameStudioProcesses(port, timeoutMs = 8000) {
  const pids = findListeningGameStudioPids(port);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // ignore
    }
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const alive = findListeningGameStudioPids(port).some((p) => isPidAlive(p));
    if (!alive) {
      return;
    }
    await sleepMs(100);
  }
  for (const pid of findListeningGameStudioPids(port)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }
}

async function fetchHealthz(port, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function formatHealthzTimeoutError(port, timeoutMs, context = {}) {
  const lines = [
    `等待 http://127.0.0.1:${port}/healthz 就绪超时（${timeoutMs}ms）。`,
    "若后台服务或数据目录位于外置磁盘（如 /Volumes/...），进程可能正在等待 macOS「系统设置 → 隐私与安全性 → 文件与文件夹 / 可移除宗卷」授权。",
  ];
  const externalPaths = [context.entryPath, context.dataDir].filter(
    (p) => typeof p === "string" && p.startsWith("/Volumes/"),
  );
  if (externalPaths.length > 0) {
    lines.push(`涉及的外置磁盘路径：${externalPaths.join("、")}。`);
  }
  if (context.logPath) {
    lines.push(`请检查日志：${context.logPath}`);
  }
  return lines.join(" ");
}

export async function waitForHealthzReady(
  port,
  timeoutMs = 8000,
  options = {},
) {
  const deadline = Date.now() + timeoutMs;
  const excludeStartedAt =
    typeof options.excludeStartedAt === "number" ? options.excludeStartedAt : null;
  const fetchHealthzFn = options.fetchHealthzFn ?? fetchHealthz;
  const sleepFn = options.sleepFn ?? sleepMs;
  while (Date.now() < deadline) {
    const hz = await fetchHealthzFn(port, 1200);
    if (
      hz &&
      hz.status === "ok" &&
      (excludeStartedAt === null || hz.serverStartedAt !== excludeStartedAt)
    ) {
      return hz;
    }
    await sleepFn(120);
  }
  throw new Error(
    formatHealthzTimeoutError(port, timeoutMs, {
      entryPath: options.entryPath,
      dataDir: options.dataDir,
      logPath: options.logPath,
    }),
  );
}

async function bootoutIfLoaded(domain, label) {
  spawnSync("launchctl", ["bootout", `${domain}/${label}`], {
    stdio: "pipe",
  });
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (!readLaunchdState(domain, label).loaded) {
      return;
    }
    await sleepMs(100);
  }
}

async function runInstallOrStart(config) {
  if (!fs.existsSync(config.entryPath)) {
    throw new Error(`服务端构建入口不存在: ${config.entryPath}（请先构建服务端）`);
  }
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.tmpDir, { recursive: true });
  fs.mkdirSync(path.dirname(config.plistPath), { recursive: true });
  fs.mkdirSync(path.dirname(config.logPath), { recursive: true });

  atomicWrite(config.plistPath, buildLaunchAgentPlist(config));

  const domain = domainTarget();
  await bootoutIfLoaded(domain, config.label);
  await stopListeningGameStudioProcesses(config.port, 8000);

  execFileSync("launchctl", ["bootstrap", domain, config.plistPath], {
    stdio: "pipe",
  });
  execFileSync("launchctl", ["kickstart", `${domain}/${config.label}`], {
    stdio: "pipe",
  });

  const healthz = await waitForHealthzReady(config.port, 8000, {
    entryPath: config.entryPath,
    dataDir: config.dataDir,
    logPath: config.logPath,
  });
  const launchState = readLaunchdState(domain, config.label);
  const listeningPids = findListeningGameStudioPids(config.port);

  return {
    ok: true,
    action: "install",
    label: config.label,
    plistPath: config.plistPath,
    pid: launchState.pid ?? listeningPids[0] ?? null,
    launchdLoaded: launchState.loaded,
    healthz,
  };
}

async function runRestart(config) {
  if (!fs.existsSync(config.plistPath)) {
    return runInstallOrStart(config);
  }
  const domain = domainTarget();
  const state = readLaunchdState(domain, config.label);
  const beforeHealthz = await fetchHealthz(config.port, 1200);
  const beforeListeningPids = findListeningGameStudioPids(config.port);
  const hasForeignListener = beforeListeningPids.some(
    (pid) => state.pid === null || pid !== state.pid,
  );
  if (state.loaded) {
    if (hasForeignListener) {
      // 若 :3900 当前被 GameStudio.app 内置服务端等非 launchd 进程占用，先优雅停止再由 launchd 接管，避免 EADDRINUSE 假成功
      await stopListeningGameStudioProcesses(config.port, 8000);
    }
    execFileSync("launchctl", ["kickstart", "-k", `${domain}/${config.label}`], {
      stdio: "pipe",
    });
  } else {
    await stopListeningGameStudioProcesses(config.port, 8000);
    execFileSync("launchctl", ["bootstrap", domain, config.plistPath], {
      stdio: "pipe",
    });
    execFileSync("launchctl", ["kickstart", `${domain}/${config.label}`], {
      stdio: "pipe",
    });
  }
  const healthz = await waitForHealthzReady(config.port, 10000, {
    excludeStartedAt: beforeHealthz?.serverStartedAt ?? null,
    entryPath: config.entryPath,
    dataDir: config.dataDir,
    logPath: config.logPath,
  });
  const after = readLaunchdState(domain, config.label);
  const listeningPids = findListeningGameStudioPids(config.port);
  return {
    ok: true,
    action: "restart",
    label: config.label,
    pid: after.pid ?? listeningPids[0] ?? null,
    launchdLoaded: after.loaded,
    healthz,
  };
}

async function runStop(config) {
  const domain = domainTarget();
  await bootoutIfLoaded(domain, config.label);
  await stopListeningGameStudioProcesses(config.port, 8000);
  return {
    ok: true,
    action: "stop",
    label: config.label,
    stopped: true,
    listening: findListeningGameStudioPids(config.port).length > 0,
  };
}

async function runStatus(config) {
  const domain = domainTarget();
  const launchState = readLaunchdState(domain, config.label);
  const listeningPids = findListeningGameStudioPids(config.port);
  const healthz = await fetchHealthz(config.port, 1500);
  return {
    label: config.label,
    plistPath: config.plistPath,
    plistExists: fs.existsSync(config.plistPath),
    launchdLoaded: launchState.loaded,
    pid: launchState.pid ?? listeningPids[0] ?? null,
    listening: listeningPids.length > 0,
    healthz,
  };
}

async function runCli() {
  const cmd = (process.argv[2] || "status").trim().toLowerCase();
  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(
      [
        "Usage: node scripts/server-daemon.mjs <install|start|restart|stop|status>",
        "  install / start   写入并加载 ~/Library/LaunchAgents/com.gamestudio.server.plist 并等待健康就绪",
        "  restart           通过 launchctl kickstart -k 平滑重启独立守护服务",
        "  stop              卸载 LaunchAgent 并优雅停止 :3900 服务进程",
        "  status            查看 LaunchAgent 状态、监听 PID 与 /healthz 详情",
      ].join("\n"),
    );
    return;
  }

  const config = resolveDaemonConfig(process.env);
  if (cmd === "install" || cmd === "start") {
    console.log(JSON.stringify(await runInstallOrStart(config), null, 2));
    return;
  }
  if (cmd === "restart") {
    console.log(JSON.stringify(await runRestart(config), null, 2));
    return;
  }
  if (cmd === "stop") {
    console.log(JSON.stringify(await runStop(config), null, 2));
    return;
  }
  if (cmd === "status") {
    console.log(JSON.stringify(await runStatus(config), null, 2));
    return;
  }
  throw new Error(`未知子命令: ${cmd}（支持 install / start / restart / stop / status）`);
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  runCli().catch((err) => {
    console.error("[server-daemon] 执行失败:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
