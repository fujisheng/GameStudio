import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeCanonicalModelId } from "@gamestudio/protocol";
import { AcpClient, type AcpNewSessionResult } from "./acp-client.js";
import { getEnvValueCaseInsensitive } from "./process-spawn.js";
import {
  COORDINATOR_SANDBOX_POLICY,
  type DiscoveredProviderInfo,
  type DiscoveredProviderModel,
} from "./runtime-driver.js";

/** Declarative quota-pool & model-normalization profile for each ACP provider plugin */
export interface ProviderFailoverProfile {
  supportsInSessionModelSwitch: boolean;
  extractPoolId: (
    modelId: string | null | undefined,
    errorText?: string | null,
  ) => string;
  extractCanonicalModelId: (modelId: string) => string;
  mapUsageWindowToPoolId?: (
    windowId: string,
    modelId?: string | null,
  ) => string | null;
}

export interface AcpProviderDescriptor {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  candidatePaths?: string[];
  extraEnv?: Record<string, string | undefined>;
  probeTimeoutMs?: number;
  coordinatorModeId?: string;
  preferredMcpTransport?: "auto" | "http" | "stdio";
  failoverProfile?: ProviderFailoverProfile;
  configureCoordinatorWorkspace?: (
    coordDir: string,
    allowedMcpPrefix: string,
  ) => void | { extraEnv?: Record<string, string> };
}

const OPENCODE_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: true,
  extractPoolId: (modelId, errorText) => {
    const trimmed = (modelId ?? "").trim();
    const slashIdx = trimmed.indexOf("/");
    if (slashIdx > 0) {
      return trimmed.slice(0, slashIdx).toLowerCase();
    }
    const err = errorText ?? "";
    if (/google\s+ai|aistudio\.google\.com|gemini\s+api\s+key/i.test(err)) {
      return "google-ai-plan";
    }
    if (/opencode[- ]go/i.test(err)) {
      return "opencode-go";
    }
    return "default";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
  mapUsageWindowToPoolId: (windowId) => {
    const lower = windowId.trim().toLowerCase();
    if (
      lower.includes("rolling") ||
      lower.includes("5h") ||
      lower.includes("weekly") ||
      lower.includes("monthly")
    ) {
      return "opencode-go";
    }
    return null;
  },
};

const ANTIGRAVITY_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: true,
  extractPoolId: (modelId) => {
    const trimmed = (modelId ?? "").trim().toLowerCase();
    if (!trimmed) return "gemini";
    if (/(?:claude|anthropic|gpt|openai|oss|3p)/i.test(trimmed)) {
      return "3p";
    }
    return "gemini";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
  mapUsageWindowToPoolId: (windowId) => {
    const lower = windowId.trim().toLowerCase();
    if (lower.startsWith("gemini")) return "gemini";
    if (lower.startsWith("3p")) return "3p";
    return null;
  },
};

const GENERIC_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: false,
  extractPoolId: (modelId) => {
    const trimmed = (modelId ?? "").trim();
    const slashIdx = trimmed.indexOf("/");
    return slashIdx > 0 ? trimmed.slice(0, slashIdx).toLowerCase() : "default";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
};

export function resolveProviderFailoverProfile(
  descriptor?: { id?: string; failoverProfile?: ProviderFailoverProfile } | null,
  providerId?: string | null,
): ProviderFailoverProfile {
  if (descriptor?.failoverProfile) {
    return descriptor.failoverProfile;
  }
  const id = (descriptor?.id ?? providerId ?? "").trim().toLowerCase();
  if (id === "opencode2" || id === "opencode") {
    return OPENCODE_FAILOVER_PROFILE;
  }
  if (id === "antigravity" || id === "agy") {
    return ANTIGRAVITY_FAILOVER_PROFILE;
  }
  return GENERIC_FAILOVER_PROFILE;
}

export function writeOpenCodeCoordinatorConfig(
  coordDir: string,
  allowedMcpPrefix = "gs-coord",
): { extraEnv: Record<string, string> } {
  fs.mkdirSync(coordDir, { recursive: true });
  // OpenCode loads project opencode.json cleanly when inside a git root
  if (!fs.existsSync(path.join(coordDir, ".git"))) {
    try {
      execFileSync("git", ["init", "-q"], {
        cwd: coordDir,
        stdio: ["ignore", "ignore", "ignore"],
        timeout: 4000,
        windowsHide: true,
      });
    } catch {
      // Ignore git init error in constrained environments
    }
  }

  // Isolate XDG_CONFIG_HOME so global user plugins/LSP (e.g. superpowers, csharp-ls) do not bloat Coordinator sessions
  const xdgConfigHome = path.join(coordDir, ".xdg-config");
  const xdgOpenCodeDir = path.join(xdgConfigHome, "opencode");
  fs.mkdirSync(xdgOpenCodeDir, { recursive: true });
  fs.writeFileSync(
    path.join(xdgOpenCodeDir, "opencode.json"),
    `${JSON.stringify({ plugins: [], lsp: {}, mcp: {} }, null, 2)}\n`,
    "utf8",
  );

  const isGlobalCoordinator =
    allowedMcpPrefix === "gsglobal" || allowedMcpPrefix.includes("global");
  const agentDescription = isGlobalCoordinator
    ? "GameStudio Global Superintend Coordinator (cross-project scheduling, project lifecycle & status relay only; MCP global_coord_* tools only; no solution or architecture design)"
    : "GameStudio Superintend Coordinator (scheduling & status relay only; MCP coord_* tools only; no solution or architecture design)";

  const configPath = path.join(coordDir, "opencode.json");
  const payload = {
    agent: {
      "gs-coordinator": {
        description: agentDescription,
        mode: "primary",
        permission: {
          read: "deny",
          edit: "deny",
          write: "deny",
          patch: "deny",
          bash: "deny",
          shell: "deny",
          glob: "deny",
          grep: "deny",
          list: "deny",
          webfetch: "deny",
          websearch: "deny",
          task: "deny",
          subagent: "deny",
          skill: "deny",
          question: "deny",
          worktree: "deny",
          todowrite: "deny",
          todoread: "deny",
          external_directory: "deny",
          execute: "allow",
        },
      },
    },
  };
  fs.writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return { extraEnv: { XDG_CONFIG_HOME: xdgConfigHome } };
}

const PREFERRED_SUBSCRIPTION_MODELS = [
  "opencode-go/glm-5.3-flash",
  "opencode-go/qwen3.8-flash",
  "opencode-go/qwen3.8-max",
  "opencode-go/minimax-m3.1-flash",
] as const;

export interface ExtractedSessionModels {
  configOptionId: string | null;
  currentModelId: string | null;
  models: DiscoveredProviderModel[];
}

/**
 * Extracts available models from both ACP `configOptions` (flat or grouped select options)
 * and `models.availableModels` so every ACP CLI variant is discovered and switchable.
 */
export function extractSessionModels(
  sess: Pick<AcpNewSessionResult, "configOptions" | "models">,
): ExtractedSessionModels {
  const modelOpt = sess.configOptions.find(
    (c) => c.id === "model" || c.category === "model",
  );
  const seen = new Set<string>();
  const models: DiscoveredProviderModel[] = [];

  const pushModel = (idRaw: unknown, nameRaw: unknown) => {
    const id = typeof idRaw === "string" ? idRaw.trim() : "";
    if (!id || seen.has(id)) return;
    seen.add(id);
    const name =
      typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : id;
    models.push({ id, name });
  };

  if (modelOpt?.options) {
    for (const opt of modelOpt.options) {
      if (typeof opt.value === "string") {
        pushModel(opt.value, opt.name);
      }
      if (Array.isArray(opt.options)) {
        for (const sub of opt.options) {
          if (typeof sub.value === "string") {
            pushModel(sub.value, sub.name);
          }
        }
      }
    }
  }

  if (Array.isArray(sess.models?.availableModels)) {
    for (const entry of sess.models.availableModels) {
      pushModel(entry.modelId ?? entry.id, entry.name ?? entry.modelId ?? entry.id);
    }
  }

  const currentModelId =
    modelOpt?.currentValue?.trim() ||
    sess.models?.currentModelId?.trim() ||
    null;

  return {
    configOptionId: modelOpt?.id ?? null,
    currentModelId,
    models,
  };
}

/**
 * Picks a paid/subscription model when an ACP provider defaults to a rate-limited free-tier model.
 * Returns null if the current default is already a non-free model.
 */
export function pickPreferredSubscriptionModel(
  currentValue: string | undefined,
  options: ReadonlyArray<{ value?: string; name?: string }>,
): string | null {
  const cur = (currentValue ?? "").trim();
  const isFreeOrEmpty = !cur || /(?:^|[-_/])free$/i.test(cur) || /\bfree\b/i.test(cur);
  if (!isFreeOrEmpty) {
    return null;
  }

  const values = options
    .map((o) => o.value?.trim())
    .filter((v): v is string => Boolean(v));
  if (values.length === 0) {
    return null;
  }

  for (const preferred of PREFERRED_SUBSCRIPTION_MODELS) {
    if (values.includes(preferred)) {
      return preferred;
    }
  }

  const nonFreeSub = values.find(
    (v) => v.startsWith("opencode-go/") && !/free/i.test(v),
  );
  if (nonFreeSub) {
    return nonFreeSub;
  }

  return values.find((v) => !/free/i.test(v)) ?? null;
}

export interface BuiltinCandidatePathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/**
 * Returns platform-specific candidate binary paths for built-in ACP providers so
 * packaged desktop launchers and servers find CLIs even with minimal PATH.
 */
export function getBuiltinProviderCandidatePaths(
  command: string,
  options: BuiltinCandidatePathOptions = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home =
    options.homeDir?.trim() ||
    (platform === "win32"
      ? getEnvValueCaseInsensitive(env, "USERPROFILE")?.trim() ||
        getEnvValueCaseInsensitive(env, "HOME")?.trim()
      : getEnvValueCaseInsensitive(env, "HOME")?.trim()) ||
    os.homedir();

  if (platform !== "win32") {
    return [
      path.join(home, ".local/bin", command),
      `/opt/homebrew/bin/${command}`,
      `/usr/local/bin/${command}`,
    ];
  }

  const appData = getEnvValueCaseInsensitive(env, "APPDATA")?.trim();
  const localAppData = getEnvValueCaseInsensitive(env, "LOCALAPPDATA")?.trim();
  const programFiles = getEnvValueCaseInsensitive(env, "ProgramFiles")?.trim();
  const programFilesX86 = getEnvValueCaseInsensitive(env, "ProgramFiles(x86)")?.trim();
  const scoop = getEnvValueCaseInsensitive(env, "SCOOP")?.trim();
  const bunInstall = getEnvValueCaseInsensitive(env, "BUN_INSTALL")?.trim();
  const pnpmHome = getEnvValueCaseInsensitive(env, "PNPM_HOME")?.trim();
  const voltaHome = getEnvValueCaseInsensitive(env, "VOLTA_HOME")?.trim();
  const choco = getEnvValueCaseInsensitive(env, "ChocolateyInstall")?.trim();

  const raw: Array<string | null> = [];
  if (command === "opencode") {
    raw.push(
      path.join(home, ".opencode", "bin", "opencode"),
      path.join(home, ".local", "bin", "opencode"),
      appData ? path.join(appData, "npm", "opencode") : null,
      pnpmHome ? path.join(pnpmHome, "opencode") : null,
      localAppData ? path.join(localAppData, "pnpm", "opencode") : null,
      bunInstall ? path.join(bunInstall, "bin", "opencode") : null,
      path.join(home, ".bun", "bin", "opencode"),
      scoop ? path.join(scoop, "shims", "opencode") : null,
      path.join(home, "scoop", "shims", "opencode"),
      localAppData ? path.join(localAppData, "Programs", "opencode", "opencode") : null,
      localAppData ? path.join(localAppData, "Programs", "opencode", "bin", "opencode") : null,
      localAppData ? path.join(localAppData, "opencode", "opencode") : null,
      programFiles ? path.join(programFiles, "opencode", "opencode") : null,
      voltaHome ? path.join(voltaHome, "bin", "opencode") : null,
      choco ? path.join(choco, "bin", "opencode") : null,
      "C:\\ProgramData\\chocolatey\\bin\\opencode",
      path.join(home, ".cargo", "bin", "opencode"),
      path.join(home, "go", "bin", "opencode"),
    );
  } else if (command === "agy") {
    raw.push(
      path.join(home, ".antigravity", "bin", "agy"),
      path.join(home, ".gemini", "antigravity-cli", "bin", "agy"),
      path.join(home, ".local", "bin", "agy"),
      localAppData ? path.join(localAppData, "Programs", "Antigravity", "bin", "agy") : null,
      localAppData ? path.join(localAppData, "Programs", "Antigravity", "agy") : null,
      localAppData ? path.join(localAppData, "Programs", "antigravity", "bin", "agy") : null,
      localAppData ? path.join(localAppData, "Antigravity", "bin", "agy") : null,
      programFiles ? path.join(programFiles, "Antigravity", "bin", "agy") : null,
      programFilesX86 ? path.join(programFilesX86, "Antigravity", "bin", "agy") : null,
      appData ? path.join(appData, "npm", "agy") : null,
      pnpmHome ? path.join(pnpmHome, "agy") : null,
      localAppData ? path.join(localAppData, "pnpm", "agy") : null,
      bunInstall ? path.join(bunInstall, "bin", "agy") : null,
      path.join(home, ".bun", "bin", "agy"),
      scoop ? path.join(scoop, "shims", "agy") : null,
      path.join(home, "scoop", "shims", "agy"),
      voltaHome ? path.join(voltaHome, "bin", "agy") : null,
      choco ? path.join(choco, "bin", "agy") : null,
      "C:\\ProgramData\\chocolatey\\bin\\agy",
    );
  } else {
    raw.push(
      path.join(home, ".local", "bin", command),
      appData ? path.join(appData, "npm", command) : null,
      localAppData ? path.join(localAppData, "pnpm", command) : null,
      path.join(home, "scoop", "shims", command),
    );
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function defaultBuiltinProviders(
  options: BuiltinCandidatePathOptions = {},
): AcpProviderDescriptor[] {
  return [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: "opencode",
      args: ["acp"],
      candidatePaths: getBuiltinProviderCandidatePaths("opencode", options),
      coordinatorModeId: "gs-coordinator",
      preferredMcpTransport: "auto",
      failoverProfile: OPENCODE_FAILOVER_PROFILE,
      configureCoordinatorWorkspace: writeOpenCodeCoordinatorConfig,
    },
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      command: "agy",
      args: ["acp"],
      candidatePaths: getBuiltinProviderCandidatePaths("agy", options),
      preferredMcpTransport: "stdio",
      failoverProfile: ANTIGRAVITY_FAILOVER_PROFILE,
    },
  ];
}

const WINDOWS_NATIVE_EXTS = [".exe", ".com"] as const;
const WINDOWS_BATCH_EXTS = [".cmd", ".bat"] as const;
const WINDOWS_RUNNABLE_EXTS = new Set<string>([
  ...WINDOWS_NATIVE_EXTS,
  ...WINDOWS_BATCH_EXTS,
]);

function isWindowsRunnableExtension(ext: string): boolean {
  return WINDOWS_RUNNABLE_EXTS.has(ext.toLowerCase());
}

function isPeBinary(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead >= 2 && buf[0] === 0x4d && buf[1] === 0x5a;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function getWindowsExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = getEnvValueCaseInsensitive(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD";
  const parsed = raw
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => isWindowsRunnableExtension(e));

  const nativeOrder: string[] = [];
  const batchOrder: string[] = [];
  for (const ext of parsed) {
    if ((WINDOWS_NATIVE_EXTS as readonly string[]).includes(ext)) {
      if (!nativeOrder.includes(ext)) nativeOrder.push(ext);
    } else if (!batchOrder.includes(ext)) {
      batchOrder.push(ext);
    }
  }
  for (const ext of WINDOWS_NATIVE_EXTS) {
    if (!nativeOrder.includes(ext)) nativeOrder.push(ext);
  }
  for (const ext of WINDOWS_BATCH_EXTS) {
    if (!batchOrder.includes(ext)) batchOrder.push(ext);
  }
  return [...nativeOrder, ...batchOrder];
}

function isExecutable(filePath: string, isWin = process.platform === "win32"): boolean {
  try {
    if (!isWin) {
      fs.accessSync(filePath, fs.constants.X_OK);
      return fs.statSync(filePath).isFile();
    }
    fs.accessSync(filePath, fs.constants.F_OK);
    if (!fs.statSync(filePath).isFile()) {
      return false;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (isWindowsRunnableExtension(ext)) {
      return true;
    }
    if (ext === "") {
      // Only allow extensionless files on Windows if they are genuine PE ("MZ") binaries,
      // skipping POSIX `#!/bin/sh` shims created by npm/pnpm/Antigravity.
      return isPeBinary(filePath);
    }
    return false;
  } catch {
    return false;
  }
}

function resolveCandidateWithWinExts(
  basePath: string,
  isWin: boolean,
  winExts: readonly string[],
): string | null {
  if (!isWin) {
    return isExecutable(basePath, false) ? basePath : null;
  }
  const ext = path.extname(basePath).toLowerCase();
  if (isWindowsRunnableExtension(ext)) {
    return isExecutable(basePath, true) ? basePath : null;
  }
  if (ext !== "") {
    return null;
  }
  for (const winExt of winExts) {
    const lowerCandidate = `${basePath}${winExt}`;
    if (isExecutable(lowerCandidate, true)) {
      return lowerCandidate;
    }
    if (process.platform !== "win32") {
      const upperCandidate = `${basePath}${winExt.toUpperCase()}`;
      if (isExecutable(upperCandidate, true)) {
        return upperCandidate;
      }
    }
  }
  if (isExecutable(basePath, true)) {
    return basePath;
  }
  return null;
}

function runWindowsWhereFallback(command: string): string[] {
  if (process.platform !== "win32") {
    return [];
  }
  try {
    const out = execFileSync("where.exe", [command], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split(/\r?\n/);
  } catch {
    return [];
  }
}

function rankWindowsExecutableTier(filePath: string): number {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".exe") return 0;
  if (ext === ".com") return 1;
  if (ext === ".cmd") return 2;
  if (ext === ".bat") return 3;
  return 4;
}

export interface ResolveExecutableOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  pathDelimiter?: string;
  whereFallback?: (command: string) => string[];
}

export function resolveExecutablePath(
  command: string,
  candidatePaths: string[] = [],
  pathEnv?: string,
  options: ResolveExecutableOptions = {},
): string | null {
  const platform = options.platform ?? process.platform;
  const isWin = platform === "win32";
  const env = options.env ?? process.env;
  const winExts = isWin ? getWindowsExtensions(env) : [];
  const trimmedCmd = command.trim().replace(/^"+|"+$/g, "");
  if (!trimmedCmd) {
    return null;
  }

  const isPathLike =
    path.isAbsolute(trimmedCmd) ||
    /^[A-Za-z]:[\\/]/.test(trimmedCmd) ||
    trimmedCmd.includes("/") ||
    trimmedCmd.includes("\\");
  if (isPathLike) {
    return resolveCandidateWithWinExts(trimmedCmd, isWin, winExts);
  }

  const rawPath =
    pathEnv !== undefined
      ? pathEnv
      : (getEnvValueCaseInsensitive(env, "PATH") ?? "");
  const delimiter = options.pathDelimiter ?? (isWin ? ";" : path.delimiter);
  const pathDirs = rawPath
    .split(delimiter)
    .map((d) => d.trim().replace(/^"+|"+$/g, "").trim())
    .filter(Boolean);

  for (const dir of pathDirs) {
    const match = resolveCandidateWithWinExts(
      path.join(dir, trimmedCmd),
      isWin,
      winExts,
    );
    if (match) {
      return match;
    }
  }

  for (const candidate of candidatePaths) {
    const cleaned = candidate.trim().replace(/^"+|"+$/g, "");
    if (!cleaned) continue;
    const match = resolveCandidateWithWinExts(cleaned, isWin, winExts);
    if (match) {
      return match;
    }
  }

  if (isWin) {
    const whereLines = options.whereFallback
      ? options.whereFallback(trimmedCmd)
      : runWindowsWhereFallback(trimmedCmd);
    const runnableHits = whereLines
      .map((line) => line.trim().replace(/^"+|"+$/g, ""))
      .filter((line) => line.length > 0 && isExecutable(line, true));
    if (runnableHits.length > 0) {
      runnableHits.sort(
        (a, b) => rankWindowsExecutableTier(a) - rankWindowsExecutableTier(b),
      );
      return runnableHits[0]!;
    }
  }

  return null;
}

export interface AcpProviderRegistryOptions {
  skipDefaultBuiltins?: boolean;
  cacheTtlMs?: number;
  failureCacheTtlMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/**
 * Extensible ACP provider registry with binary resolution, capability auto-discovery,
 * TTL caching, and runtime registration for future CLIs (Claude Code, Codex, etc.).
 */
export class AcpProviderRegistry {
  private readonly descriptors = new Map<string, AcpProviderDescriptor>();
  private readonly cacheTtlMs: number;
  private readonly failureCacheTtlMs: number;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly degradedModelProbeIds = new Set<string>();
  private cachedAt = 0;
  private cacheExpiresAt = 0;
  private cachedList: DiscoveredProviderInfo[] | null = null;
  private inFlightDiscover: Promise<DiscoveredProviderInfo[]> | null = null;

  constructor(options: AcpProviderRegistryOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? 300_000;
    this.failureCacheTtlMs = options.failureCacheTtlMs ?? 15_000;
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    if (!options.skipDefaultBuiltins) {
      for (const desc of defaultBuiltinProviders({
        platform: this.platform,
        env: this.env,
        homeDir: options.homeDir,
      })) {
        this.registerProvider(desc);
      }
    }
  }

  registerProvider(descriptor: AcpProviderDescriptor): void {
    this.descriptors.set(descriptor.id, descriptor);
    this.cachedList = null;
    this.cachedAt = 0;
    this.cacheExpiresAt = 0;
    this.degradedModelProbeIds.delete(descriptor.id);
  }

  unregisterProvider(id: string): boolean {
    const removed = this.descriptors.delete(id);
    if (removed) {
      this.cachedList = null;
      this.cachedAt = 0;
      this.cacheExpiresAt = 0;
      this.degradedModelProbeIds.delete(id);
    }
    return removed;
  }

  resolveProviderBinary(desc: AcpProviderDescriptor): string | null {
    return resolveExecutablePath(desc.command, desc.candidatePaths, undefined, {
      platform: this.platform,
      env: this.env,
    });
  }

  getProvider(id: string): AcpProviderDescriptor | null {
    return this.descriptors.get(id) ?? null;
  }

  listDescriptors(): AcpProviderDescriptor[] {
    return Array.from(this.descriptors.values());
  }

  /**
   * Synchronous non-blocking provider lookup for coordinator/worker hot paths.
   * Returns cached provider metadata immediately and refreshes asynchronously if missing/stale.
   */
  getCachedProviders(
    options: { triggerBackgroundRefresh?: boolean } = {},
  ): DiscoveredProviderInfo[] | null {
    const shouldRefresh = options.triggerBackgroundRefresh !== false;
    if (this.cachedList) {
      if (shouldRefresh && Date.now() >= this.cacheExpiresAt) {
        void this.discoverAll({ forceRefresh: false }).catch(() => undefined);
      }
      return this.cachedList;
    }
    if (shouldRefresh) {
      void this.discoverAll({ forceRefresh: false }).catch(() => undefined);
    }
    return null;
  }

  async discoverAll(
    options: { forceRefresh?: boolean; skipLiveProbe?: boolean; probeModels?: boolean } = {},
  ): Promise<DiscoveredProviderInfo[]> {
    const now = Date.now();
    if (
      !options.forceRefresh &&
      this.cachedList &&
      now < this.cacheExpiresAt
    ) {
      return this.cachedList;
    }

    const probeModels = options.probeModels ?? !options.skipLiveProbe;
    const canDeduplicate =
      !options.forceRefresh && !options.skipLiveProbe && probeModels;
    if (canDeduplicate && this.inFlightDiscover) {
      return this.inFlightDiscover;
    }

    const descriptors = this.listDescriptors();
    const runDiscover = Promise.all(
      descriptors.map((desc) =>
        this.probeOne(desc, {
          skipLiveProbe: options.skipLiveProbe === true,
          probeModels,
        }),
      ),
    ).then((results) => {
      const useShortTtl =
        results.every((r) => !r.available) ||
        results.some((r) => r.resolvedPath !== null && !r.available) ||
        (probeModels &&
          results.some(
            (r) => r.available && this.degradedModelProbeIds.has(r.id),
          ));
      this.cachedAt = Date.now();
      this.cacheExpiresAt =
        this.cachedAt +
        (useShortTtl ? this.failureCacheTtlMs : this.cacheTtlMs);
      this.cachedList = results;
      return results;
    });

    if (!canDeduplicate) {
      return runDiscover;
    }

    const tracked = runDiscover.finally(() => {
      if (this.inFlightDiscover === tracked) {
        this.inFlightDiscover = null;
      }
    });
    this.inFlightDiscover = tracked;
    return tracked;
  }

  private async probeOne(
    desc: AcpProviderDescriptor,
    opts: { skipLiveProbe: boolean; probeModels: boolean },
  ): Promise<DiscoveredProviderInfo> {
    this.degradedModelProbeIds.delete(desc.id);
    const resolvedPath = this.resolveProviderBinary(desc);
    if (!resolvedPath) {
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: false,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        error: `Executable '${desc.command}' not found`,
      };
    }

    if (opts.skipLiveProbe) {
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: true,
        resolvedPath,
        version: null,
        supportsHttpMcp: desc.preferredMcpTransport === "http",
        supportsStdioMcp: true,
      };
    }

    const tempRoot = fs.existsSync(os.tmpdir()) ? os.tmpdir() : process.cwd();
    const isWin = this.platform === "win32";
    const initTimeoutMs = desc.probeTimeoutMs ?? (isWin ? 20_000 : 12_000);
    const sessionTimeoutMs = desc.probeTimeoutMs ?? (isWin ? 25_000 : 20_000);
    let probeWorkDir: string | null = null;
    let probeXdgDir: string | null = null;
    let client: AcpClient | null = null;

    try {
      try {
        probeWorkDir = fs.mkdtempSync(path.join(tempRoot, "gs-acp-probe-cwd-"));
      } catch {
        probeWorkDir = null;
      }
      const cwd = probeWorkDir ?? tempRoot;

      let probeExtraEnv = desc.extraEnv;
      if (desc.id === "opencode2") {
        try {
          probeXdgDir = fs.mkdtempSync(path.join(tempRoot, "gs-oc-probe-xdg-"));
          const xdgOpenCode = path.join(probeXdgDir, "opencode");
          fs.mkdirSync(xdgOpenCode, { recursive: true });
          fs.writeFileSync(
            path.join(xdgOpenCode, "opencode.json"),
            JSON.stringify({ plugins: [], lsp: {}, mcp: {} }),
            "utf8",
          );
          probeExtraEnv = { ...desc.extraEnv, XDG_CONFIG_HOME: probeXdgDir };
        } catch {
          probeXdgDir = null;
        }
      }

      client = new AcpClient({
        command: resolvedPath,
        args: desc.args,
        cwd,
        sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
        extraEnv: probeExtraEnv,
        defaultRequestTimeoutMs: initTimeoutMs,
      });

      const init = await client.initialize(initTimeoutMs);
      let models: DiscoveredProviderModel[] | undefined;
      let modes: string[] | undefined;
      let defaultModelId: string | null = null;

      if (opts.probeModels) {
        try {
          const sess = await client.newSession(
            { cwd, mcpServers: [] },
            sessionTimeoutMs,
          );
          const extracted = extractSessionModels(sess);
          if (extracted.models.length > 0) {
            models = extracted.models;
          }
          const preferredDefault = pickPreferredSubscriptionModel(
            extracted.currentModelId ?? undefined,
            extracted.models.map((m) => ({ value: m.id, name: m.name })),
          );
          defaultModelId = preferredDefault ?? extracted.currentModelId ?? null;
          const modeOpt = sess.configOptions.find(
            (c) => c.id === "mode" || c.category === "mode",
          );
          if (modeOpt?.options) {
            modes = modeOpt.options
              .map((o) => o.value)
              .filter((v): v is string => typeof v === "string");
          }
        } catch {
          // initialize() already succeeded so ACP is ready; only optional model discovery degraded
          this.degradedModelProbeIds.add(desc.id);
        }
      }

      return {
        id: desc.id,
        displayName: desc.displayName,
        available: true,
        resolvedPath,
        version: init.agentInfo?.version ?? null,
        supportsHttpMcp: init.supportsHttpMcp,
        supportsStdioMcp: true,
        modes,
        defaultModelId,
        models,
      };
    } catch (err) {
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: false,
        resolvedPath,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (client) {
        await client.close().catch(() => undefined);
      }
      if (probeXdgDir) {
        try {
          fs.rmSync(probeXdgDir, { recursive: true, force: true });
        } catch {}
      }
      if (probeWorkDir) {
        try {
          fs.rmSync(probeWorkDir, { recursive: true, force: true });
        } catch {}
      }
    }
  }
}
