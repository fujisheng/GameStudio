import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeCanonicalModelId } from "@gamestudio/protocol";
import { AcpClient, type AcpNewSessionResult } from "./acp-client.js";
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

function defaultBuiltinProviders(): AcpProviderDescriptor[] {
  const home = os.homedir();
  return [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: "opencode",
      args: ["acp"],
      candidatePaths: [
        path.join(home, ".local/bin/opencode"),
        "/opt/homebrew/bin/opencode",
        "/usr/local/bin/opencode",
      ],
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
      candidatePaths: [
        path.join(home, ".local/bin/agy"),
        "/opt/homebrew/bin/agy",
        "/usr/local/bin/agy",
      ],
      preferredMcpTransport: "stdio",
      failoverProfile: ANTIGRAVITY_FAILOVER_PROFILE,
    },
  ];
}

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveExecutablePath(
  command: string,
  candidatePaths: string[] = [],
  pathEnv: string = process.env.PATH ?? "",
): string | null {
  if (path.isAbsolute(command) && isExecutable(command)) {
    return command;
  }
  const pathDirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const full = path.join(dir, command);
    if (isExecutable(full)) {
      return full;
    }
  }
  for (const candidate of candidatePaths) {
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  return null;
}

export interface AcpProviderRegistryOptions {
  skipDefaultBuiltins?: boolean;
  cacheTtlMs?: number;
}

/**
 * Extensible ACP provider registry with binary resolution, capability auto-discovery,
 * TTL caching, and runtime registration for future CLIs (Claude Code, Codex, etc.).
 */
export class AcpProviderRegistry {
  private readonly descriptors = new Map<string, AcpProviderDescriptor>();
  private readonly cacheTtlMs: number;
  private cachedAt = 0;
  private cachedList: DiscoveredProviderInfo[] | null = null;
  private inFlightDiscover: Promise<DiscoveredProviderInfo[]> | null = null;

  constructor(options: AcpProviderRegistryOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? 300_000;
    if (!options.skipDefaultBuiltins) {
      for (const desc of defaultBuiltinProviders()) {
        this.registerProvider(desc);
      }
    }
  }

  registerProvider(descriptor: AcpProviderDescriptor): void {
    this.descriptors.set(descriptor.id, descriptor);
    this.cachedList = null;
    this.cachedAt = 0;
  }

  unregisterProvider(id: string): boolean {
    const removed = this.descriptors.delete(id);
    if (removed) {
      this.cachedList = null;
      this.cachedAt = 0;
    }
    return removed;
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
      if (shouldRefresh && Date.now() - this.cachedAt >= this.cacheTtlMs) {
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
      now - this.cachedAt < this.cacheTtlMs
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
      this.cachedAt = Date.now();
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
    const resolvedPath = resolveExecutablePath(
      desc.command,
      desc.candidatePaths,
    );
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

    const cwd = fs.existsSync(os.tmpdir()) ? os.tmpdir() : process.cwd();
    let probeXdgDir: string | null = null;
    let probeExtraEnv = desc.extraEnv;
    if (desc.id === "opencode2") {
      try {
        probeXdgDir = fs.mkdtempSync(path.join(cwd, "gs-oc-probe-xdg-"));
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

    const client = new AcpClient({
      command: resolvedPath,
      args: desc.args,
      cwd,
      sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
      extraEnv: probeExtraEnv,
      defaultRequestTimeoutMs: desc.probeTimeoutMs ?? 8_000,
    });

    try {
      const init = await client.initialize();
      let models: DiscoveredProviderModel[] | undefined;
      let modes: string[] | undefined;
      let defaultModelId: string | null = null;

      if (opts.probeModels) {
        const sess = await client.newSession({ cwd, mcpServers: [] });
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
      await client.close();
      if (probeXdgDir) {
        try {
          fs.rmSync(probeXdgDir, { recursive: true, force: true });
        } catch {}
      }
    }
  }
}
