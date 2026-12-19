import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EgoBrowserDetection } from "@gamestudio/protocol";

export interface DetectEgoBrowserOptions {
  executablePathOverride?: string | null;
  cliPathOverride?: string | null;
  platform?: NodeJS.Platform;
  homeDir?: string;
  fileExists?: (filePath: string) => boolean;
  runCommand?: (cmd: string, args: string[]) => string | null;
  isDesktopRunning?: () => boolean;
}

function defaultFileExists(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultRunCommand(cmd: string, args: string[]): string | null {
  try {
    const res = spawnSync(cmd, args, {
      encoding: "utf8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
    return combined || null;
  } catch {
    return null;
  }
}

function defaultIsDesktopRunning(platform: NodeJS.Platform): boolean {
  try {
    if (platform === "darwin") {
      const out = execFileSync("pgrep", ["-f", "ego lite.app/Contents/MacOS/ego lite"], {
        encoding: "utf8",
        timeout: 1_500,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      return out.trim().length > 0;
    }
    if (platform === "win32") {
      const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq ego lite.exe"], {
        encoding: "utf8",
        timeout: 2_000,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      return /ego lite\.exe/i.test(out);
    }
    return false;
  } catch {
    return false;
  }
}

function expandHome(rawPath: string, homeDir: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(homeDir, trimmed.slice(2));
  }
  return trimmed;
}

function resolveCandidateExecutables(
  platform: NodeJS.Platform,
  homeDir: string,
): { ego: string[]; fallback: string[] } {
  if (platform === "darwin") {
    return {
      ego: [
        "/Applications/ego lite.app/Contents/MacOS/ego lite",
        path.join(homeDir, "Applications/ego lite.app/Contents/MacOS/ego lite"),
        "/Applications/Ego Lite.app/Contents/MacOS/Ego Lite",
      ],
      fallback: [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      ],
    };
  }
  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(homeDir, "AppData", "Local");
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    return {
      ego: [
        path.join(localAppData, "Programs", "ego lite", "ego lite.exe"),
        path.join(localAppData, "Citro Labs", "ego lite", "Application", "ego lite.exe"),
        path.join(programFiles, "ego lite", "ego lite.exe"),
      ],
      fallback: [
        path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      ],
    };
  }
  return {
    ego: [
      path.join(homeDir, ".local", "share", "ego", "ego-lite"),
      "/usr/bin/ego-lite",
    ],
    fallback: [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/google-chrome",
    ],
  };
}

function resolveCandidateCliPaths(
  platform: NodeJS.Platform,
  homeDir: string,
): string[] {
  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(homeDir, "AppData", "Local");
    return [
      path.join(localAppData, "ego", "bin", "ego-browser.exe"),
      path.join(homeDir, ".local", "bin", "ego-browser.exe"),
    ];
  }
  return [
    path.join(homeDir, ".local", "bin", "ego-browser"),
    path.join(
      homeDir,
      ".local",
      "share",
      "ego",
      "active_version_dir",
      "Helpers",
      "ego-browser",
    ),
    "/usr/local/bin/ego-browser",
    "/opt/homebrew/bin/ego-browser",
  ];
}

function parseVersions(rawOutput: string | null): {
  version: string | null;
  chromiumVersion: string | null;
} {
  if (!rawOutput) {
    return { version: null, chromiumVersion: null };
  }
  const egoMatch = rawOutput.match(/ego-browser\s+([0-9]+(?:\.[0-9]+)+)/i);
  const chromiumMatch = rawOutput.match(/chromium\s+([0-9]+(?:\.[0-9]+)+)/i);
  const chromeMatch = rawOutput.match(/(?:Chrome|Chromium)\s+([0-9]+(?:\.[0-9]+)+)/i);
  return {
    version: egoMatch?.[1] ?? null,
    chromiumVersion: chromiumMatch?.[1] ?? chromeMatch?.[1] ?? null,
  };
}

/** 自动探测本机已安装的 Ego Lite 内核、ego-browser CLI 及降级 Chromium 可执行文件 */
export function detectEgoBrowserInstallation(
  options: DetectEgoBrowserOptions = {},
): EgoBrowserDetection {
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? os.homedir();
  const exists = options.fileExists ?? defaultFileExists;
  const runCmd = options.runCommand ?? defaultRunCommand;
  const checkDesktop =
    options.isDesktopRunning ?? (() => defaultIsDesktopRunning(platform));

  const candidates = resolveCandidateExecutables(platform, homeDir);
  const cliCandidates = resolveCandidateCliPaths(platform, homeDir);

  let executablePath: string | null = null;
  let kernelKind: EgoBrowserDetection["kernelKind"] = "none";

  const overrideExe = options.executablePathOverride?.trim();
  if (overrideExe) {
    const expanded = expandHome(overrideExe, homeDir);
    if (exists(expanded)) {
      executablePath = expanded;
      kernelKind = /ego/i.test(path.basename(expanded))
        ? "ego_lite"
        : "chromium_fallback";
    }
  }

  if (!executablePath) {
    for (const candidate of candidates.ego) {
      if (exists(candidate)) {
        executablePath = candidate;
        kernelKind = "ego_lite";
        break;
      }
    }
  }

  if (!executablePath) {
    for (const candidate of candidates.fallback) {
      if (exists(candidate)) {
        executablePath = candidate;
        kernelKind = "chromium_fallback";
        break;
      }
    }
  }

  let cliPath: string | null = null;
  const overrideCli = options.cliPathOverride?.trim();
  if (overrideCli) {
    const expanded = expandHome(overrideCli, homeDir);
    if (exists(expanded)) {
      cliPath = expanded;
    }
  }
  if (!cliPath) {
    for (const candidate of cliCandidates) {
      if (exists(candidate)) {
        cliPath = candidate;
        break;
      }
    }
  }

  let version: string | null = null;
  let chromiumVersion: string | null = null;
  if (cliPath) {
    const parsed = parseVersions(runCmd(cliPath, ["--version"]));
    version = parsed.version;
    chromiumVersion = parsed.chromiumVersion;
  } else if (executablePath && kernelKind === "chromium_fallback") {
    const parsed = parseVersions(runCmd(executablePath, ["--version"]));
    chromiumVersion = parsed.chromiumVersion;
  }

  const localDesktopRunning = kernelKind === "ego_lite" ? checkDesktop() : false;

  let note: string;
  if (kernelKind === "ego_lite") {
    note = localDesktopRunning
      ? "已探测到本机 Ego Lite（桌面版运行中），支持零弹窗独立内嵌内核或桥接复用当前登录态。"
      : "已探测到本机 Ego Lite，将以零弹窗无头内核模式内嵌运行（不重复下载内核）。";
  } else if (kernelKind === "chromium_fallback") {
    note =
      "未探测到 Ego Lite，已自动降级匹配本机 Chromium/Chrome 内核；安装 Ego Lite 后可解锁 TaskSpace 与本机登录态协同。";
  } else {
    note =
      "未探测到 Ego Lite 或本机 Chromium 内核，请在插件配置中指定可执行文件路径或安装 Ego Lite。";
  }

  return {
    installed: Boolean(executablePath),
    kernelKind,
    executablePath,
    cliPath,
    version,
    chromiumVersion,
    localDesktopRunning,
    note,
  };
}
