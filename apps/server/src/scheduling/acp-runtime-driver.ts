import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeLegacyModelSelection } from "@gamestudio/protocol";
import {
  AcpClient,
  isAcpInitializeTimeoutError,
  resolveAcpInitializeTimeoutMs,
  resolveAcpSessionTimeoutMs,
  type AcpInitializeResult,
  type AcpNewSessionResult,
} from "./acp-client.js";
import {
  AcpProviderRegistry,
  detectOpenCodeLocalAuthAndConfig,
  extractSessionModels,
  extractThoughtLevelConfig,
  getOpenCodeLogDirs,
  resolveProviderFailoverProfile,
  selectPreferredDefaultModel,
  shouldDeferLiveAcpProbeOnPassiveDiscovery,
  type AcpProviderDescriptor,
  type PreferredModelSelectionContext,
} from "./acp-provider-registry.js";
import { resolveModelSwitchMode } from "./model-failover.js";
import {
  COORDINATOR_SANDBOX_POLICY,
  GLOBAL_COORDINATOR_SANDBOX_POLICY,
  STUDIO_GLOBAL_COORD_KEY,
  resolveMcpServerName,
  type AgentRuntimeDriver,
  type CoordinatorSwitchRequest,
  type CoordinatorSwitchResult,
  type DiscoveredProviderInfo,
  type DriverPromptResult,
  type DriverSessionHandle,
  type DriverStartSessionSpec,
  type DriverUpdateEvent,
  type PromptImageInput,
  type RuntimeHealthStatus,
  type SessionRole,
  type WarmCoordinatorInfo,
} from "./runtime-driver.js";
import {
  appendPluginAgentPromptHints,
  appendPluginMcpPromptHints,
  type SchedulingMcpGateway,
} from "./scheduling-mcp-gateway.js";
import {
  ensureProjectGitExcludeEntries,
  resolveProjectGamestudioSubdir,
} from "../services/gamestudio-paths.js";

export const DEFAULT_WORKER_IDLE_TIMEOUT_MS = 60 * 60_000;

export interface AcpRuntimeDriverOptions {
  dataDir: string;
  registry?: AcpProviderRegistry;
  mcpGateway: SchedulingMcpGateway;
  maxWarmCoordinatorTurns?: number;
  resolveProjectRoot?: (projectId: string) => string | null;
  deferLiveProbeOnPassive?: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  openCodeLogDirs?: string[] | false;
  promptFailFastGraceMs?: number;
  promptLogPollIntervalMs?: number;
  initializeTimeoutMs?: number;
  sessionTimeoutMs?: number;
  initializeMaxAttempts?: number;
  initializeRetryBackoffMs?: number;
  /** Idle timeout (ms) for silent hung worker prompts; 0 disables. Defaults to 60 minutes. */
  workerIdleTimeoutMs?: number;
}

interface WarmCoordinatorEntry {
  projectId: string;
  role: "coordinator" | "global_coordinator";
  coordDir: string;
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  resolvedModelId: string | null;
  isFreeFallback?: boolean;
  modelConfigOptionId: string | null;
  thoughtConfigOptionId: string | null;
  latestConfigOptions: AcpNewSessionResult["configOptions"];
  usesSetModelApi: boolean;
  client: AcpClient;
  sessionId: string;
  mcpToken: string;
  turnCount: number;
  activeTurnCount: number;
  pendingInvalidation: boolean;
  pendingSwitch: {
    providerId: string;
    modelId: string | null;
    modelEffort: string | null;
    reason?: string;
  } | null;
  turnChain: Promise<unknown>;
  onUpdate?: (event: DriverUpdateEvent) => void;
}

interface ActiveWorkerEntry {
  role: SessionRole;
  client: AcpClient;
  sessionId: string;
  mcpToken: string;
  providerId: string;
  modelConfigOptionId: string | null;
  thoughtConfigOptionId: string | null;
  latestConfigOptions: AcpNewSessionResult["configOptions"];
  usesSetModelApi: boolean;
  turnChain: Promise<unknown>;
  cancelRequested?: boolean;
}

async function applyAcpSessionModelSwitch(
  client: AcpClient,
  sessionId: string,
  modelConfigOptionId: string | null,
  usesSetModelApi: boolean,
  targetModel: string,
): Promise<AcpNewSessionResult["configOptions"]> {
  if (modelConfigOptionId) {
    try {
      return await client.setConfigOption(sessionId, modelConfigOptionId, targetModel);
    } catch {
      await client.setModel(sessionId, targetModel);
      return [];
    }
  }
  if (usesSetModelApi) {
    try {
      await client.setModel(sessionId, targetModel);
      return [];
    } catch {
      return await client.setConfigOption(sessionId, "model", targetModel);
    }
  }
  try {
    return await client.setConfigOption(sessionId, "model", targetModel);
  } catch {
    await client.setModel(sessionId, targetModel);
    return [];
  }
}

async function applyAcpSessionEffortSwitch(
  client: AcpClient,
  sessionId: string,
  latestConfigOptions: AcpNewSessionResult["configOptions"],
  fallbackThoughtConfigId: string | null,
  targetEffort: string | null,
): Promise<{
  appliedEffort: string | null;
  thoughtConfigOptionId: string | null;
  configOptions: AcpNewSessionResult["configOptions"];
}> {
  const thoughtCfg = extractThoughtLevelConfig(latestConfigOptions);
  const configOptionId = thoughtCfg?.configOptionId ?? fallbackThoughtConfigId;
  if (!configOptionId) {
    return {
      appliedEffort: null,
      thoughtConfigOptionId: null,
      configOptions: latestConfigOptions,
    };
  }

  const normalizedTarget = targetEffort?.trim() || null;
  if (!normalizedTarget) {
    if (
      thoughtCfg?.hasDefaultOption &&
      thoughtCfg.currentValue &&
      thoughtCfg.currentValue.toLowerCase() !== "default"
    ) {
      try {
        const updated = await client.setConfigOption(
          sessionId,
          configOptionId,
          "default",
        );
        return {
          appliedEffort: null,
          thoughtConfigOptionId: configOptionId,
          configOptions: updated.length > 0 ? updated : latestConfigOptions,
        };
      } catch {
        // 忽略重置回默认失败，保持当前会话运行
      }
    }
    return {
      appliedEffort: null,
      thoughtConfigOptionId: configOptionId,
      configOptions: latestConfigOptions,
    };
  }

  let matchedValue: string | null = null;
  if (thoughtCfg && thoughtCfg.options.length > 0) {
    const matched = thoughtCfg.options.find(
      (o) => o.value.toLowerCase() === normalizedTarget.toLowerCase(),
    );
    if (!matched) {
      return {
        appliedEffort: null,
        thoughtConfigOptionId: configOptionId,
        configOptions: latestConfigOptions,
      };
    }
    matchedValue = matched.value;
    if (
      thoughtCfg.currentValue &&
      thoughtCfg.currentValue.toLowerCase() === matched.value.toLowerCase()
    ) {
      return {
        appliedEffort: matched.value,
        thoughtConfigOptionId: configOptionId,
        configOptions: latestConfigOptions,
      };
    }
  } else if (thoughtCfg && thoughtCfg.options.length === 0) {
    // 明确返回空选项，该模型不支持档位调节
    return {
      appliedEffort: null,
      thoughtConfigOptionId: configOptionId,
      configOptions: latestConfigOptions,
    };
  } else {
    matchedValue = normalizedTarget;
  }

  try {
    const updated = await client.setConfigOption(
      sessionId,
      configOptionId,
      matchedValue,
    );
    return {
      appliedEffort: matchedValue,
      thoughtConfigOptionId: configOptionId,
      configOptions: updated.length > 0 ? updated : latestConfigOptions,
    };
  } catch {
    return {
      appliedEffort: null,
      thoughtConfigOptionId: configOptionId,
      configOptions: latestConfigOptions,
    };
  }
}

const INLINE_STDIO_BRIDGE_CODE = `
const http=require("node:http"),https=require("node:https");
const url=process.argv[1];
let b="";
function wrapErr(raw,status){
  const t=(raw||"").trim();
  if(!t)return "HTTP "+status;
  try{const p=JSON.parse(t);if(p&&typeof p==="object"&&!Array.isArray(p)){if(typeof p.error==="string"&&p.error.trim())return p.error.trim();if(typeof p.message==="string"&&p.message.trim())return p.message.trim();}}catch{}
  return t.slice(0,300);
}
function post(line,id){
  const u=new URL(url),t=u.protocol==="https:"?https:http;
  const r=t.request(u,{method:"POST",headers:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(line)}},res=>{
    const chunks=[];res.on("data",c=>chunks.push(Buffer.isBuffer(c)?c:Buffer.from(c)));res.on("end",()=>{
      if(id===undefined||id===null)return;
      const o=Buffer.concat(chunks).toString("utf8").trim(),st=res.statusCode||500;
      if(o){try{const p=JSON.parse(o);if(p&&typeof p==="object"&&!Array.isArray(p)&&p.jsonrpc==="2.0"&&("result" in p||"error" in p)){process.stdout.write(o+"\\n");return;}}catch{}}
      if(st>=400||o){const m=wrapErr(o,st);process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,error:{code:-32000,message:st>=400?"HTTP "+st+": "+m:m}})+"\\n");}
    });
  });
  r.on("error",e=>{if(id!==undefined&&id!==null)process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,error:{code:-32603,message:e.message}})+"\\n");});
  r.end(line);
}
process.stdin.setEncoding("utf8");
process.stdin.on("data",c=>{
  b+=c;
  for(;;){
    const i=b.indexOf("\\n");if(i<0)break;
    const l=b.slice(0,i).trim();b=b.slice(i+1);if(!l)continue;
    let id;try{id=JSON.parse(l).id;}catch{process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}})+"\\n");continue;}
    post(l,id);
  }
});
process.stdin.resume();
`;

function buildStdioBridgeServerConfig(
  name: string,
  httpUrl: string,
): Record<string, unknown> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const localCompiled = path.join(currentDir, "mcp-stdio-bridge.js");
  const distCompiled = path.resolve(
    currentDir,
    "../../dist/scheduling/mcp-stdio-bridge.js",
  );

  if (fs.existsSync(localCompiled)) {
    return {
      name,
      command: process.execPath,
      args: [localCompiled, "--url", httpUrl],
      env: [],
    };
  }
  if (fs.existsSync(distCompiled)) {
    return {
      name,
      command: process.execPath,
      args: [distCompiled, "--url", httpUrl],
      env: [],
    };
  }
  return {
    name,
    command: process.execPath,
    args: ["-e", INLINE_STDIO_BRIDGE_CODE, httpUrl],
    env: [],
  };
}

/**
 * Self-hosted ACP runtime driver talking directly to subscription CLIs (`opencode acp`, `agy acp`,
 * and extensible registry entries). Maintains a persistent warm Coordinator session per project.
 */
export class AcpRuntimeDriver implements AgentRuntimeDriver {
  readonly driverName = "acp";
  private readonly registry: AcpProviderRegistry;
  private readonly deferLiveProbeOnPassive: boolean;
  private readonly warmCoordinators = new Map<string, WarmCoordinatorEntry>();
  private readonly pendingWarmups = new Map<string, Promise<WarmCoordinatorEntry>>();
  private readonly inflightWarmClients = new Set<AcpClient>();
  private readonly coordEpoch = new Map<string, number>();
  private readonly coordOpChains = new Map<string, Promise<unknown>>();
  private readonly activeSessions = new Map<string, ActiveWorkerEntry>();
  private readonly coordExtraEnvCache = new Map<
    string,
    Record<string, string>
  >();
  private closed = false;

  constructor(private readonly options: AcpRuntimeDriverOptions) {
    this.registry = options.registry ?? new AcpProviderRegistry();
    this.deferLiveProbeOnPassive = shouldDeferLiveAcpProbeOnPassiveDiscovery({
      explicit: options.deferLiveProbeOnPassive,
      platform: options.platform,
      env: options.env,
    });
  }

  getRegistry(): AcpProviderRegistry {
    return this.registry;
  }

  getProviderDescriptor(providerId: string): AcpProviderDescriptor | null {
    return this.registry.getProvider(providerId);
  }

  async listProviders(forceRefresh = false): Promise<DiscoveredProviderInfo[]> {
    return this.registry.discoverAll({
      forceRefresh,
      skipLiveProbe: !forceRefresh && this.deferLiveProbeOnPassive,
    });
  }

  getCachedProviders(): DiscoveredProviderInfo[] | null {
    return this.registry.getCachedProviders({
      triggerBackgroundRefresh: !this.deferLiveProbeOnPassive,
    });
  }

  async checkHealth(forceRefresh = false): Promise<RuntimeHealthStatus> {
    const providers = await this.listProviders(forceRefresh);
    const anyAvailable = providers.some((p) => p.available);
    return {
      reachable: anyAvailable,
      driverName: this.driverName,
      providers,
      error: anyAvailable ? null : "未检测到可用的订阅 CLI（opencode / agy）",
    };
  }

  private resolveDescriptorAndBin(providerId: string): {
    desc: AcpProviderDescriptor;
    binPath: string;
  } {
    const desc = this.registry.getProvider(providerId);
    if (!desc) {
      throw new Error(`ACP provider '${providerId}' is not registered`);
    }
    const binPath = this.registry.resolveProviderBinary(desc);
    if (!binPath) {
      throw new Error(
        `ACP executable '${desc.command}' for provider '${providerId}' not found`,
      );
    }
    return { desc, binPath };
  }

  private buildMcpServersForClient(
    role: SessionRole,
    supportsHttpMcp: boolean,
    preferredTransport: "auto" | "http" | "stdio" | undefined,
    mcpToken: string,
  ): Array<Record<string, unknown>> {
    const serverName = resolveMcpServerName(role);
    const httpUrl = this.options.mcpGateway.getHttpMcpUrl(mcpToken);
    const useHttp =
      preferredTransport === "http" ||
      (preferredTransport !== "stdio" && supportsHttpMcp);

    const servers: Array<Record<string, unknown>> = [];
    if (useHttp) {
      servers.push({
        type: "http",
        name: serverName,
        url: httpUrl,
        headers: [],
      });
    } else {
      servers.push(buildStdioBridgeServerConfig(serverName, httpUrl));
    }

    // 动态挂载已启用且允许当前角色访问的插件 MCP 服务（总控角色在网关层硬隔离）
    const pluginServers =
      this.options.mcpGateway.listAvailablePluginMcpServersForRole?.(role) ?? [];
    for (const ps of pluginServers) {
      const pluginUrl = ps.getUrl(mcpToken);
      if (useHttp) {
        servers.push({
          type: "http",
          name: ps.serverName,
          url: pluginUrl,
          headers: [],
        });
      } else {
        servers.push(buildStdioBridgeServerConfig(ps.serverName, pluginUrl));
      }
    }

    return servers;
  }

  private resolveCoordinatorDir(
    projectId: string,
    role: "coordinator" | "global_coordinator",
  ): string {
    if (role !== "global_coordinator" && projectId !== STUDIO_GLOBAL_COORD_KEY) {
      const projectRoot = this.options.resolveProjectRoot?.(projectId) ?? null;
      const localCoordDir = resolveProjectGamestudioSubdir(
        projectRoot,
        "coordinator",
      );
      if (localCoordDir) {
        ensureProjectGitExcludeEntries(projectRoot);
        return localCoordDir;
      }
    }
    return path.join(this.options.dataDir, "coordinators", projectId);
  }

  private hasReusableWarmEntry(
    projectId: string,
    providerId: string,
    modelId?: string | null,
    modelEffort?: string | null,
  ): boolean {
    const normalizedModel = modelId?.trim() || null;
    const normalizedEffort = modelEffort?.trim() || null;
    const maxTurns = Math.max(1, this.options.maxWarmCoordinatorTurns ?? 8);
    const entry = this.warmCoordinators.get(projectId);
    if (!entry) return false;
    const expectedCoordDir = this.resolveCoordinatorDir(projectId, entry.role);
    return Boolean(
      entry.client.isAlive() &&
        !entry.pendingInvalidation &&
        entry.coordDir === expectedCoordDir &&
        entry.providerId === providerId &&
        entry.modelId === normalizedModel &&
        entry.modelEffort === normalizedEffort &&
        entry.turnCount < maxTurns,
    );
  }

  hasWarmCoordinator(
    projectId: string,
    providerId: string,
    modelId?: string | null,
    modelEffort?: string | null,
  ): boolean {
    if (!this.hasReusableWarmEntry(projectId, providerId, modelId, modelEffort)) {
      return false;
    }
    const entry = this.warmCoordinators.get(projectId);
    return Boolean(entry && entry.turnCount > 0);
  }

  getWarmCoordinatorInfo(projectId: string): WarmCoordinatorInfo | null {
    const entry = this.warmCoordinators.get(projectId);
    if (!entry || !entry.client.isAlive()) {
      return null;
    }
    return {
      providerId: entry.providerId,
      modelId: entry.modelId,
      modelEffort: entry.modelEffort,
      resolvedModelId: entry.resolvedModelId,
      sessionId: entry.sessionId,
      activeTurns: entry.activeTurnCount,
    };
  }

  listWarmCoordinatorKeys(): string[] {
    return Array.from(this.warmCoordinators.keys());
  }

  private enqueueCoordOp<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.coordOpChains.get(projectId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.coordOpChains.set(projectId, tail);
    void tail.finally(() => {
      if (this.coordOpChains.get(projectId) === tail) {
        this.coordOpChains.delete(projectId);
      }
    });
    return run;
  }

  private async teardownWarmEntry(
    projectId: string,
    entry: WarmCoordinatorEntry,
  ): Promise<void> {
    if (this.warmCoordinators.get(projectId) === entry) {
      this.warmCoordinators.delete(projectId);
    }
    this.options.mcpGateway.revokeToken(entry.mcpToken);
    await entry.client.close().catch(() => undefined);
  }

  private async applySwitchToIdleEntry(
    entry: WarmCoordinatorEntry,
    target: {
      providerId: string;
      modelId: string | null;
      modelEffort?: string | null;
    },
  ): Promise<CoordinatorSwitchResult> {
    const normalizedModel = target.modelId?.trim() || null;
    const normalizedEffort = target.modelEffort?.trim() || null;
    if (
      entry.providerId === target.providerId &&
      entry.modelId === normalizedModel &&
      entry.modelEffort === normalizedEffort
    ) {
      return {
        status: "noop",
        mode: null,
        activeProviderId: entry.providerId,
        activeModelId: entry.resolvedModelId ?? entry.modelId,
        activeModelEffort: entry.modelEffort,
        sessionPreserved: true,
      };
    }

    const desc = this.registry.getProvider(target.providerId);
    const mode = resolveModelSwitchMode({
      fromProviderId: entry.providerId,
      toProviderId: target.providerId,
      toModelId: normalizedModel ?? entry.modelId,
      profile: resolveProviderFailoverProfile(desc, target.providerId),
    });

    const canHotSwitchEffortOnly =
      entry.providerId === target.providerId &&
      entry.modelId === normalizedModel &&
      entry.modelEffort !== normalizedEffort &&
      Boolean(entry.thoughtConfigOptionId) &&
      entry.client.isAlive();

    if (
      (canHotSwitchEffortOnly ||
        (mode === "same_cli_hot_switch" && normalizedModel)) &&
      entry.client.isAlive()
    ) {
      try {
        let nextOpts = entry.latestConfigOptions;
        if (normalizedModel && normalizedModel !== entry.modelId) {
          const updated = await applyAcpSessionModelSwitch(
            entry.client,
            entry.sessionId,
            entry.modelConfigOptionId,
            entry.usesSetModelApi,
            normalizedModel,
          );
          if (updated.length > 0) {
            nextOpts = updated;
          }
          entry.modelId = normalizedModel;
          entry.resolvedModelId = normalizedModel;
        }
        const effortResult = await applyAcpSessionEffortSwitch(
          entry.client,
          entry.sessionId,
          nextOpts,
          entry.thoughtConfigOptionId,
          normalizedEffort,
        );
        entry.latestConfigOptions = effortResult.configOptions;
        entry.thoughtConfigOptionId = effortResult.thoughtConfigOptionId;
        entry.modelEffort = effortResult.appliedEffort ?? normalizedEffort;
        return {
          status: "applied",
          mode: "same_cli_hot_switch",
          activeProviderId: entry.providerId,
          activeModelId: entry.resolvedModelId ?? entry.modelId,
          activeModelEffort: entry.modelEffort,
          sessionPreserved: true,
        };
      } catch {
        await this.teardownWarmEntry(entry.projectId, entry);
        return {
          status: "applied",
          mode: "same_cli_restart",
          activeProviderId: target.providerId,
          activeModelId: normalizedModel,
          activeModelEffort: normalizedEffort,
          sessionPreserved: false,
        };
      }
    }

    await this.teardownWarmEntry(entry.projectId, entry);
    return {
      status: "applied",
      mode,
      activeProviderId: target.providerId,
      activeModelId: normalizedModel,
      activeModelEffort: normalizedEffort,
      sessionPreserved: false,
    };
  }

  async requestCoordinatorSwitch(
    projectId: string,
    spec: CoordinatorSwitchRequest,
  ): Promise<CoordinatorSwitchResult> {
    const normalizedModel = spec.modelId?.trim() || null;
    const normalizedEffort = spec.modelEffort?.trim() || null;
    const entry = this.warmCoordinators.get(projectId);
    if (!entry || !entry.client.isAlive()) {
      this.coordEpoch.set(projectId, (this.coordEpoch.get(projectId) ?? 0) + 1);
      return {
        status: "noop",
        mode: null,
        sessionPreserved: false,
      };
    }

    const desc = this.registry.getProvider(spec.providerId);
    const mode = resolveModelSwitchMode({
      fromProviderId: entry.providerId,
      toProviderId: spec.providerId,
      toModelId: normalizedModel ?? entry.modelId,
      profile: resolveProviderFailoverProfile(desc, spec.providerId),
    });

    if (entry.activeTurnCount > 0) {
      if (
        entry.providerId === spec.providerId &&
        entry.modelId === normalizedModel &&
        entry.modelEffort === normalizedEffort
      ) {
        entry.pendingSwitch = null;
        return {
          status: "noop",
          mode: null,
          activeProviderId: entry.providerId,
          activeModelId: entry.resolvedModelId ?? entry.modelId,
          activeModelEffort: entry.modelEffort,
          sessionPreserved: true,
        };
      }
      entry.pendingSwitch = {
        providerId: spec.providerId,
        modelId: normalizedModel,
        modelEffort: normalizedEffort,
        reason: spec.reason,
      };
      return {
        status: "deferred",
        mode,
        activeProviderId: entry.providerId,
        activeModelId: entry.resolvedModelId ?? entry.modelId,
        activeModelEffort: entry.modelEffort,
        sessionPreserved: mode === "same_cli_hot_switch",
      };
    }

    return this.enqueueCoordOp(projectId, async () => {
      const current = this.warmCoordinators.get(projectId);
      if (!current || !current.client.isAlive()) {
        return {
          status: "noop",
          mode: null,
          sessionPreserved: false,
        };
      }
      if (current.activeTurnCount > 0) {
        if (
          current.providerId === spec.providerId &&
          current.modelId === normalizedModel &&
          current.modelEffort === normalizedEffort
        ) {
          current.pendingSwitch = null;
          return {
            status: "noop",
            mode: null,
            activeProviderId: current.providerId,
            activeModelId: current.resolvedModelId ?? current.modelId,
            activeModelEffort: current.modelEffort,
            sessionPreserved: true,
          };
        }
        current.pendingSwitch = {
          providerId: spec.providerId,
          modelId: normalizedModel,
          modelEffort: normalizedEffort,
          reason: spec.reason,
        };
        return {
          status: "deferred",
          mode,
          activeProviderId: current.providerId,
          activeModelId: current.resolvedModelId ?? current.modelId,
          activeModelEffort: current.modelEffort,
          sessionPreserved: mode === "same_cli_hot_switch",
        };
      }
      return this.applySwitchToIdleEntry(current, {
        providerId: spec.providerId,
        modelId: normalizedModel,
        modelEffort: normalizedEffort,
      });
    });
  }

  cancelPendingCoordinatorSwitch(projectId: string): void {
    const entry = this.warmCoordinators.get(projectId);
    if (entry) {
      entry.pendingSwitch = null;
    }
  }

  async prewarmCoordinator(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    authorUserId?: string | null;
    canManageProjects?: boolean;
    providerId: string;
    modelId?: string | null;
    modelEffort?: string | null;
  }): Promise<void> {
    if (this.closed) return;
    const resolvedRole: "coordinator" | "global_coordinator" =
      spec.role ??
      (spec.projectId === STUDIO_GLOBAL_COORD_KEY
        ? "global_coordinator"
        : "coordinator");
    const normalizedModel = spec.modelId?.trim() || null;
    const normalizedEffort = spec.modelEffort?.trim() || null;
    if (
      this.hasReusableWarmEntry(
        spec.projectId,
        spec.providerId,
        normalizedModel,
        normalizedEffort,
      )
    ) {
      return;
    }
    const existingWarmup = this.pendingWarmups.get(spec.projectId);
    if (existingWarmup) {
      await existingWarmup.catch(() => undefined);
      return;
    }
    const epochAtStart = this.coordEpoch.get(spec.projectId) ?? 0;
    const warmup = this.createWarmCoordinator(
      spec.projectId,
      spec.providerId,
      normalizedModel,
      normalizedEffort,
      resolvedRole,
      spec.allowedProjectIds ?? null,
      spec.authorUserId ?? null,
      spec.canManageProjects,
    )
      .then((created) => {
        const epochChanged =
          (this.coordEpoch.get(spec.projectId) ?? 0) !== epochAtStart;
        if (this.closed || epochChanged) {
          this.options.mcpGateway.revokeToken(created.mcpToken);
          void created.client.close().catch(() => undefined);
          return created;
        }
        const prev = this.warmCoordinators.get(spec.projectId);
        if (prev && prev !== created) {
          this.options.mcpGateway.revokeToken(prev.mcpToken);
          void prev.client.close().catch(() => undefined);
        }
        this.warmCoordinators.set(spec.projectId, created);
        return created;
      })
      .finally(() => {
        if (this.pendingWarmups.get(spec.projectId) === warmup) {
          this.pendingWarmups.delete(spec.projectId);
        }
      });
    this.pendingWarmups.set(spec.projectId, warmup);
    await warmup.catch(() => undefined);
  }

  async startCoordinatorTurn(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    authorUserId?: string | null;
    canManageProjects?: boolean;
    providerId: string;
    modelId?: string | null;
    modelEffort?: string | null;
    prompt: string;
    images?: PromptImageInput[];
    onModelResolved?: (modelId: string) => void;
    onUpdate?: (event: DriverUpdateEvent) => void;
  }): Promise<DriverSessionHandle> {
    const resolvedRole: "coordinator" | "global_coordinator" =
      spec.role ??
      (spec.projectId === STUDIO_GLOBAL_COORD_KEY
        ? "global_coordinator"
        : "coordinator");
    const normalizedModel = spec.modelId?.trim() || null;
    const normalizedEffort = spec.modelEffort?.trim() || null;
    const maxTurns = Math.max(1, this.options.maxWarmCoordinatorTurns ?? 8);

    // Deadlock-free acquisition loop: never await entry.turnChain while holding enqueueCoordOp,
    // so the turn's finally block can safely serialize teardownWarmEntry/applySwitchToIdleEntry via enqueueCoordOp.
    let run!: Promise<DriverSessionHandle>;
    for (;;) {
      const existingBefore = this.warmCoordinators.get(spec.projectId);
      if (existingBefore && existingBefore.activeTurnCount > 0) {
        await existingBefore.turnChain.catch(() => undefined);
        continue;
      }

      const acquired = await this.enqueueCoordOp(spec.projectId, async () => {
        const pendingWarmup = this.pendingWarmups.get(spec.projectId);
        if (pendingWarmup) {
          await pendingWarmup.catch(() => undefined);
        }
        let entry = this.warmCoordinators.get(spec.projectId);
        if (entry && entry.activeTurnCount > 0) {
          return { retryWait: entry.turnChain, run: null as Promise<DriverSessionHandle> | null };
        }

        const expectedCoordDir = this.resolveCoordinatorDir(
          spec.projectId,
          resolvedRole,
        );

        // Reuse idle same-CLI warm session via unified in-session hot-switch when model or effort changed
        if (
          entry &&
          entry.client.isAlive() &&
          !entry.pendingInvalidation &&
          entry.role === resolvedRole &&
          entry.coordDir === expectedCoordDir &&
          entry.providerId === spec.providerId &&
          (entry.modelId !== normalizedModel ||
            entry.modelEffort !== normalizedEffort) &&
          entry.turnCount < maxTurns
        ) {
          await this.applySwitchToIdleEntry(entry, {
            providerId: spec.providerId,
            modelId: normalizedModel,
            modelEffort: normalizedEffort,
          });
          entry = this.warmCoordinators.get(spec.projectId);
        }

        const needsNewWarmSession =
          !entry ||
          !entry.client.isAlive() ||
          entry.pendingInvalidation ||
          entry.role !== resolvedRole ||
          entry.coordDir !== expectedCoordDir ||
          entry.providerId !== spec.providerId ||
          entry.modelId !== normalizedModel ||
          entry.modelEffort !== normalizedEffort ||
          entry.turnCount >= maxTurns;

        if (needsNewWarmSession) {
          if (entry) {
            await this.teardownWarmEntry(spec.projectId, entry);
          }
          entry = await this.createWarmCoordinator(
            spec.projectId,
            spec.providerId,
            normalizedModel,
            normalizedEffort,
            resolvedRole,
            spec.allowedProjectIds ?? null,
            spec.authorUserId ?? null,
            spec.canManageProjects,
          );
          this.warmCoordinators.set(spec.projectId, entry);
        }

        const targetEntry = entry!;
        if (resolvedRole === "global_coordinator") {
          if (this.options.mcpGateway.updateTokenGlobalContext) {
            this.options.mcpGateway.updateTokenGlobalContext(targetEntry.mcpToken, {
              allowedProjectIds: spec.allowedProjectIds ?? null,
              authorUserId: spec.authorUserId ?? null,
              canManageProjects: spec.canManageProjects,
            });
          } else {
            this.options.mcpGateway.updateTokenAllowedProjects?.(
              targetEntry.mcpToken,
              spec.allowedProjectIds ?? null,
            );
          }
        }
        targetEntry.onUpdate = spec.onUpdate;
        if (targetEntry.resolvedModelId) {
          spec.onModelResolved?.(targetEntry.resolvedModelId);
        }

        targetEntry.activeTurnCount += 1;
        const prevChain = targetEntry.turnChain;
        const turnRun = prevChain
          .catch(() => undefined)
          .then(async (): Promise<DriverSessionHandle> => {
            const turnModelId = targetEntry.resolvedModelId ?? targetEntry.modelId;
            let turnResult: DriverSessionHandle | undefined;
            let turnError: unknown = null;
            let hasTurnError = false;
            try {
              targetEntry.turnCount += 1;
              const res = await targetEntry.client.prompt(
                targetEntry.sessionId,
                spec.prompt,
                { timeoutMs: 0, idleTimeoutMs: 180_000 },
                spec.images,
              );
              turnResult = {
                sessionId: targetEntry.sessionId,
                providerId: targetEntry.providerId,
                modelId: turnModelId,
                text: res.text,
                stopReason: res.stopReason,
              };
            } catch (err) {
              hasTurnError = true;
              turnError = err;
            } finally {
              await this.enqueueCoordOp(spec.projectId, async () => {
                targetEntry.activeTurnCount = Math.max(
                  0,
                  targetEntry.activeTurnCount - 1,
                );
                if (hasTurnError) {
                  await this.teardownWarmEntry(spec.projectId, targetEntry).catch(
                    () => undefined,
                  );
                  return;
                }
                if (
                  targetEntry.activeTurnCount === 0 &&
                  this.warmCoordinators.get(spec.projectId) === targetEntry
                ) {
                  if (targetEntry.pendingInvalidation) {
                    targetEntry.pendingInvalidation = false;
                    targetEntry.pendingSwitch = null;
                    await this.teardownWarmEntry(spec.projectId, targetEntry).catch(
                      () => undefined,
                    );
                  } else if (targetEntry.pendingSwitch) {
                    const pending = targetEntry.pendingSwitch;
                    targetEntry.pendingSwitch = null;
                    await this.applySwitchToIdleEntry(targetEntry, pending).catch(
                      async () => {
                        await this.teardownWarmEntry(spec.projectId, targetEntry).catch(
                          () => undefined,
                        );
                      },
                    );
                  }
                }
              });
            }
            if (hasTurnError) {
              throw turnError;
            }
            return turnResult!;
          });

        targetEntry.turnChain = turnRun.then(
          () => undefined,
          () => undefined,
        );
        return { retryWait: null as Promise<unknown> | null, run: turnRun };
      });

      if (acquired.retryWait) {
        await acquired.retryWait.catch(() => undefined);
        continue;
      }
      run = acquired.run!;
      break;
    }

    return run;
  }

  private resolveInitTimeoutMs(desc: AcpProviderDescriptor): number {
    return resolveAcpInitializeTimeoutMs({
      explicitMs: this.options.initializeTimeoutMs ?? desc.initializeTimeoutMs,
      platform: this.options.platform,
      env: this.options.env,
    });
  }

  private resolveSessionTimeoutMs(): number {
    return resolveAcpSessionTimeoutMs({
      explicitMs: this.options.sessionTimeoutMs,
      platform: this.options.platform,
      env: this.options.env,
    });
  }

  private resolveWorkerIdleTimeoutMs(): number {
    if (
      typeof this.options.workerIdleTimeoutMs === "number" &&
      Number.isFinite(this.options.workerIdleTimeoutMs) &&
      this.options.workerIdleTimeoutMs >= 0
    ) {
      return Math.round(this.options.workerIdleTimeoutMs);
    }
    const raw = (this.options.env ?? process.env).STUDIO_ACP_WORKER_IDLE_TIMEOUT_MS;
    if (raw?.trim()) {
      const parsed = Number(raw.trim());
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.round(parsed);
      }
    }
    return DEFAULT_WORKER_IDLE_TIMEOUT_MS;
  }

  private buildDefaultModelSelectionContext(
    providerId: string,
  ): PreferredModelSelectionContext {
    if (providerId === "opencode2") {
      const detected = detectOpenCodeLocalAuthAndConfig({
        platform: this.options.platform,
        env: this.options.env,
        homeDir: this.options.homeDir,
      });
      return {
        providerId,
        authenticatedProviders: detected.authenticatedProviders,
        userConfiguredModel: detected.userConfiguredModel,
      };
    }
    return { providerId };
  }

  private resolveSessionLogWatch(desc: AcpProviderDescriptor) {
    if (desc.id !== "opencode2" || this.options.openCodeLogDirs === false) {
      return undefined;
    }
    const logDirs = Array.isArray(this.options.openCodeLogDirs)
      ? this.options.openCodeLogDirs
      : getOpenCodeLogDirs({
          platform: this.options.platform,
          env: this.options.env,
          homeDir: this.options.homeDir,
        });
    if (logDirs.length === 0) return undefined;
    return {
      logDirs,
      ...(this.options.promptLogPollIntervalMs !== undefined
        ? { pollIntervalMs: this.options.promptLogPollIntervalMs }
        : {}),
    };
  }

  private async spawnAndInitializeWithRetry(params: {
    desc: AcpProviderDescriptor;
    binPath: string;
    cwd: string;
    sandboxPolicy: DriverStartSessionSpec["sandboxPolicy"];
    extraEnv: Record<string, string | undefined>;
    trackWarm?: boolean;
    onClientCreated?: (client: AcpClient) => void;
  }): Promise<{ client: AcpClient; init: AcpInitializeResult }> {
    const baseInitTimeoutMs = this.resolveInitTimeoutMs(params.desc);
    const maxAttempts = Math.max(
      1,
      Math.min(4, Math.round(this.options.initializeMaxAttempts ?? 2)),
    );
    const backoffMs = Math.max(0, Math.round(this.options.initializeRetryBackoffMs ?? 500));
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.closed) {
        throw new Error("ACP runtime driver closed");
      }
      const attemptTimeoutMs =
        attempt === 1
          ? baseInitTimeoutMs
          : Math.min(
              Math.max(baseInitTimeoutMs, 45_000),
              Math.round(baseInitTimeoutMs * 1.4),
            );
      const sessionLogWatch = this.resolveSessionLogWatch(params.desc);
      const client = new AcpClient({
        command: params.binPath,
        args: params.desc.args,
        cwd: params.cwd,
        sandboxPolicy: params.sandboxPolicy,
        extraEnv: params.extraEnv,
        ...(sessionLogWatch ? { sessionLogWatch } : {}),
        ...(this.options.promptFailFastGraceMs !== undefined
          ? { failFastGraceMs: this.options.promptFailFastGraceMs }
          : {}),
      });
      if (params.trackWarm) {
        this.inflightWarmClients.add(client);
      }
      params.onClientCreated?.(client);
      try {
        const init = await client.initialize(attemptTimeoutMs);
        return { client, init };
      } catch (err) {
        lastError = err;
        if (params.trackWarm) {
          this.inflightWarmClients.delete(client);
        }
        await client.close().catch(() => undefined);
        const canRetry =
          attempt < maxAttempts && !this.closed && isAcpInitializeTimeoutError(err);
        if (!canRetry) {
          throw err;
        }
        if (backoffMs > 0) {
          await new Promise((r) => setTimeout(r, backoffMs * attempt));
        }
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(String(lastError ?? "ACP initialize failed"));
  }

  private async createWarmCoordinator(
    projectId: string,
    providerId: string,
    modelId: string | null,
    modelEffort: string | null = null,
    role: "coordinator" | "global_coordinator" = "coordinator",
    allowedProjectIds: Set<string> | null = null,
    authorUserId: string | null = null,
    canManageProjects?: boolean,
  ): Promise<WarmCoordinatorEntry> {
    const { desc, binPath } = this.resolveDescriptorAndBin(providerId);
    const coordDir = this.resolveCoordinatorDir(projectId, role);
    const serverName = resolveMcpServerName(role);
    const coordCacheKey = `${providerId}::${coordDir}`;

    if (!this.coordExtraEnvCache.has(coordCacheKey)) {
      fs.mkdirSync(coordDir, { recursive: true });
      const setupRes = desc.configureCoordinatorWorkspace?.(coordDir, serverName);
      this.coordExtraEnvCache.set(
        coordCacheKey,
        setupRes && typeof setupRes === "object" && setupRes.extraEnv
          ? setupRes.extraEnv
          : {},
      );
    }
    const coordExtraEnv = this.coordExtraEnvCache.get(coordCacheKey) ?? {};

    const mcpToken = this.options.mcpGateway.issueToken({
      role,
      projectId,
      ...(role === "global_coordinator"
        ? {
            allowedProjectIds,
            authorUserId,
            ...(canManageProjects !== undefined ? { canManageProjects } : {}),
          }
        : {}),
    });

    const sandboxPolicy =
      role === "global_coordinator"
        ? GLOBAL_COORDINATOR_SANDBOX_POLICY
        : COORDINATOR_SANDBOX_POLICY;

    let capturedEntry: WarmCoordinatorEntry | null = null;
    let client: AcpClient | null = null;
    try {
      const initialized = await this.spawnAndInitializeWithRetry({
        desc,
        binPath,
        cwd: coordDir,
        sandboxPolicy,
        extraEnv: {
          ...desc.extraEnv,
          ...coordExtraEnv,
          GS_BROWSER_ENDPOINT: undefined,
          GS_BROWSER_TOKEN: undefined,
          GS_BROWSER_SOCKET: undefined,
          GS_BROWSER_SPACE: undefined,
          GS_PREVIEW_ENDPOINT: undefined,
          GS_PREVIEW_TOKEN: undefined,
          GS_PREVIEW_SOCKET: undefined,
          GS_PREVIEW_PROJECT_ID: undefined,
        },
        trackWarm: true,
        onClientCreated: (created) => {
          created.onUpdate((rawEvent) => {
            capturedEntry?.onUpdate?.({
              sessionId: String(rawEvent.sessionId ?? capturedEntry?.sessionId ?? ""),
              type: String(
                (rawEvent.update as Record<string, unknown> | undefined)?.sessionUpdate ??
                  "update",
              ),
              raw: rawEvent,
            });
          });
          created.onClose(() => {
            if (this.warmCoordinators.get(projectId) === capturedEntry) {
              this.warmCoordinators.delete(projectId);
              this.options.mcpGateway.revokeToken(mcpToken);
            }
          });
        },
      });
      client = initialized.client;
      const init = initialized.init;
      const mcpServers = this.buildMcpServersForClient(
        role,
        init.supportsHttpMcp,
        desc.preferredMcpTransport,
        mcpToken,
      );
      const sess = await client.newSession(
        { cwd: coordDir, mcpServers },
        this.resolveSessionTimeoutMs(),
      );

      let latestConfigOptions = sess.configOptions;
      if (desc.coordinatorModeId) {
        const modeOpt = sess.configOptions.find(
          (c) => c.id === "mode" || c.category === "mode",
        );
        if (
          modeOpt?.options?.some((o) => o.value === desc.coordinatorModeId)
        ) {
          const updatedModeOpts = await client.setConfigOption(
            sess.sessionId,
            modeOpt.id,
            desc.coordinatorModeId,
          );
          if (updatedModeOpts.length > 0) {
            latestConfigOptions = updatedModeOpts;
          }
        }
      }

      const extractedModels = extractSessionModels(sess);
      const cachedModels =
        this.registry.getCachedProviders({ triggerBackgroundRefresh: false })
          ?.find((p) => p.id === providerId)?.models ?? extractedModels.models;
      const legacyNormalized = normalizeLegacyModelSelection(
        modelId ?? "",
        modelEffort ?? "",
        cachedModels.length > 0 ? cachedModels : extractedModels.models,
      );
      const targetModelRaw = legacyNormalized.modelId || null;
      const targetEffort = legacyNormalized.effort || null;
      const usesSetModelApi =
        !extractedModels.configOptionId &&
        Array.isArray(sess.models?.availableModels) &&
        sess.models.availableModels.length > 0;
      const autoSelection = targetModelRaw
        ? null
        : selectPreferredDefaultModel(
            extractedModels.currentModelId ?? undefined,
            extractedModels.models.map((m) => ({ value: m.id, name: m.name })),
            this.buildDefaultModelSelectionContext(providerId),
          );
      const effectiveModel = targetModelRaw ?? autoSelection?.modelId ?? null;
      if (autoSelection?.isFreeFallback) {
        console.warn(
          `[acp] provider=${providerId} project=${projectId} only free-tier models available; falling back to ${effectiveModel ?? extractedModels.currentModelId ?? "CLI default"}`,
        );
      }
      if (effectiveModel && effectiveModel !== extractedModels.currentModelId) {
        const updated = await applyAcpSessionModelSwitch(
          client,
          sess.sessionId,
          extractedModels.configOptionId,
          usesSetModelApi,
          effectiveModel,
        );
        if (updated.length > 0) {
          latestConfigOptions = updated;
        }
      }
      const effortApplied = await applyAcpSessionEffortSwitch(
        client,
        sess.sessionId,
        latestConfigOptions,
        extractedModels.thoughtConfigOptionId,
        targetEffort,
      );
      const resolvedModelId =
        effectiveModel ?? extractedModels.currentModelId ?? null;
      const coordModeOpt = sess.configOptions.find(
        (c) => c.id === "mode" || c.category === "mode",
      );
      const coordModes = coordModeOpt?.options
        ?.map((o) => o.value)
        .filter((v): v is string => typeof v === "string");
      this.registry.recordLiveDiscovery(providerId, {
        resolvedPath: binPath,
        version: init.agentInfo?.version ?? null,
        supportsHttpMcp: init.supportsHttpMcp,
        supportsImagePrompt: init.supportsImagePrompt,
        modes: coordModes,
        defaultModelId: resolvedModelId ?? extractedModels.currentModelId ?? null,
        thoughtConfigOptionId:
          effortApplied.thoughtConfigOptionId ??
          extractedModels.thoughtConfigOptionId ??
          undefined,
        supportsEffort:
          extractedModels.models.some((m) => (m.supportedEfforts?.length ?? 0) > 0)
            ? true
            : undefined,
        models: extractedModels.models.length > 0 ? extractedModels.models : undefined,
      });

      if (init.supportsHttpMcp && desc.preferredMcpTransport !== "stdio") {
        await this.options.mcpGateway.waitForToolsListed(mcpToken, 1500);
      }

      capturedEntry = {
        projectId,
        role,
        coordDir,
        providerId,
        modelId,
        modelEffort: targetEffort ?? effortApplied.appliedEffort,
        resolvedModelId,
        ...(autoSelection?.isFreeFallback ? { isFreeFallback: true } : {}),
        modelConfigOptionId: extractedModels.configOptionId,
        thoughtConfigOptionId: effortApplied.thoughtConfigOptionId,
        latestConfigOptions: effortApplied.configOptions,
        usesSetModelApi,
        client,
        sessionId: sess.sessionId,
        mcpToken,
        mcpServerName: serverName,
        turnCount: 0,
        activeTurnCount: 0,
        pendingInvalidation: false,
        pendingSwitch: null,
        turnChain: Promise.resolve(),
      } as WarmCoordinatorEntry & { mcpServerName: string };
      return capturedEntry;
    } catch (err) {
      this.options.mcpGateway.revokeToken(mcpToken);
      if (client) {
        await client.close();
      }
      throw err;
    } finally {
      if (client) {
        this.inflightWarmClients.delete(client);
      }
    }
  }

  async startSession(spec: DriverStartSessionSpec): Promise<DriverSessionHandle> {
    const { desc, binPath } = this.resolveDescriptorAndBin(spec.providerId);
    const ownsToken = !spec.mcpToken;
    const mcpToken =
      spec.mcpToken ??
      this.options.mcpGateway.issueToken({
        role: spec.role,
        projectId: spec.projectId,
        ticketId: spec.ticketId,
        assignmentId: spec.assignmentId,
        allowedWorkspaceRoot: spec.sandboxPolicy.allowedWorkspaceRoot ?? spec.cwd,
      });

    const cliInjection = this.options.mcpGateway.buildAgentCliSessionInjection?.(
      spec.role,
      mcpToken,
      {
        projectId: spec.projectId,
        ticketId: spec.ticketId,
        assignmentId: spec.assignmentId,
      },
    ) ?? { extraEnv: {}, prependPathDirs: [], promptHints: [] };

    const sessionExtraEnv: Record<string, string | undefined> = {
      ...desc.extraEnv,
    };
    const hasCliEnv =
      cliInjection.prependPathDirs.length > 0 ||
      Object.keys(cliInjection.extraEnv).length > 0;
    if (hasCliEnv) {
      if (cliInjection.prependPathDirs.length > 0) {
        const existingPath =
          sessionExtraEnv.PATH ??
          sessionExtraEnv.Path ??
          process.env.PATH ??
          process.env.Path ??
          "";
        sessionExtraEnv.PATH = [
          ...cliInjection.prependPathDirs,
          ...(existingPath ? [existingPath] : []),
        ].join(path.delimiter);
      }
      Object.assign(sessionExtraEnv, cliInjection.extraEnv);
    } else {
      sessionExtraEnv.GS_BROWSER_ENDPOINT = undefined;
      sessionExtraEnv.GS_BROWSER_TOKEN = undefined;
      sessionExtraEnv.GS_BROWSER_SOCKET = undefined;
      sessionExtraEnv.GS_BROWSER_SPACE = undefined;
      sessionExtraEnv.GS_PREVIEW_ENDPOINT = undefined;
      sessionExtraEnv.GS_PREVIEW_TOKEN = undefined;
      sessionExtraEnv.GS_PREVIEW_SOCKET = undefined;
      sessionExtraEnv.GS_PREVIEW_PROJECT_ID = undefined;
    }

    let activeSessionId = "";
    let client!: AcpClient;

    try {
      const initialized = await this.spawnAndInitializeWithRetry({
        desc,
        binPath,
        cwd: spec.cwd,
        sandboxPolicy: spec.sandboxPolicy,
        extraEnv: sessionExtraEnv,
        onClientCreated: (created) => {
          created.onUpdate((rawEvent) => {
            const update = (rawEvent.update ?? {}) as Record<string, unknown>;
            const content = update.content as { text?: string } | undefined;
            spec.onUpdate?.({
              sessionId: activeSessionId,
              type: String(update.sessionUpdate ?? "update"),
              text: typeof content?.text === "string" ? content.text : undefined,
              raw: rawEvent,
            });
          });
        },
      });
      client = initialized.client;
      const init = initialized.init;
      const sessionTimeoutMs = this.resolveSessionTimeoutMs();
      const mcpServers = this.buildMcpServersForClient(
        spec.role,
        init.supportsHttpMcp,
        desc.preferredMcpTransport,
        mcpToken,
      );
      let sess: Awaited<ReturnType<AcpClient["newSession"]>> | null = null;
      let usedResume = false;
      const candidateResumeId = spec.resumeSessionId?.trim();
      if (init.supportsLoadSession && candidateResumeId) {
        try {
          sess = await client.loadSession(
            {
              sessionId: candidateResumeId,
              cwd: spec.cwd,
              mcpServers,
            },
            sessionTimeoutMs,
          );
          usedResume = true;
        } catch {
          sess = null;
        }
      }
      if (!sess) {
        sess = await client.newSession({ cwd: spec.cwd, mcpServers }, sessionTimeoutMs);
      }
      activeSessionId = sess.sessionId;
      const rawEffectivePrompt =
        usedResume && spec.resumePrompt?.trim()
          ? spec.resumePrompt
          : spec.initialPrompt;
      const effectivePrompt = appendPluginAgentPromptHints(
        appendPluginMcpPromptHints(
          rawEffectivePrompt,
          spec.role,
          this.options.mcpGateway.listAvailablePluginMcpServersForRole?.(spec.role) ?? [],
        ),
        spec.role,
        cliInjection.promptHints,
      );

      const extractedModels = extractSessionModels(sess);
      const cachedWorkerModels =
        this.registry.getCachedProviders({ triggerBackgroundRefresh: false })
          ?.find((p) => p.id === spec.providerId)?.models ?? extractedModels.models;
      const workerLegacy = normalizeLegacyModelSelection(
        spec.modelId ?? "",
        spec.modelEffort ?? "",
        cachedWorkerModels.length > 0
          ? cachedWorkerModels
          : extractedModels.models,
      );
      const workerModelRaw = workerLegacy.modelId || null;
      const workerEffort = workerLegacy.effort || null;
      const workerUsesSetModelApi =
        !extractedModels.configOptionId &&
        Array.isArray(sess.models?.availableModels) &&
        sess.models.availableModels.length > 0;
      const workerAutoSelection = workerModelRaw
        ? null
        : selectPreferredDefaultModel(
            extractedModels.currentModelId ?? undefined,
            extractedModels.models.map((m) => ({ value: m.id, name: m.name })),
            this.buildDefaultModelSelectionContext(spec.providerId),
          );
      const effectiveModel = workerModelRaw || workerAutoSelection?.modelId || null;
      if (workerAutoSelection?.isFreeFallback) {
        console.warn(
          `[acp] worker provider=${spec.providerId} project=${spec.projectId} only free-tier models available; falling back to ${effectiveModel ?? extractedModels.currentModelId ?? "CLI default"}`,
        );
      }
      let workerConfigOptions = sess.configOptions;
      if (effectiveModel && effectiveModel !== extractedModels.currentModelId) {
        const updated = await applyAcpSessionModelSwitch(
          client,
          sess.sessionId,
          extractedModels.configOptionId,
          workerUsesSetModelApi,
          effectiveModel,
        );
        if (updated.length > 0) {
          workerConfigOptions = updated;
        }
      }
      const workerEffortApplied = await applyAcpSessionEffortSwitch(
        client,
        sess.sessionId,
        workerConfigOptions,
        extractedModels.thoughtConfigOptionId,
        workerEffort,
      );
      workerConfigOptions = workerEffortApplied.configOptions;
      const resolvedModelId =
        effectiveModel ?? extractedModels.currentModelId ?? null;
      if (resolvedModelId) {
        spec.onModelResolved?.(resolvedModelId);
      }

      // Only grant write/build mode to write-capable roles; peer & explorer sessions remain read-only
      const modeOpt = sess.configOptions.find(
        (c) => c.id === "mode" || c.category === "mode",
      );
      const sessionModes = modeOpt?.options
        ?.map((o) => o.value)
        .filter((v): v is string => typeof v === "string");
      this.registry.recordLiveDiscovery(spec.providerId, {
        resolvedPath: binPath,
        version: init.agentInfo?.version ?? null,
        supportsHttpMcp: init.supportsHttpMcp,
        supportsImagePrompt: init.supportsImagePrompt,
        modes: sessionModes,
        defaultModelId: resolvedModelId ?? extractedModels.currentModelId ?? null,
        thoughtConfigOptionId:
          workerEffortApplied.thoughtConfigOptionId ??
          extractedModels.thoughtConfigOptionId ??
          undefined,
        supportsEffort:
          extractedModels.models.some((m) => (m.supportedEfforts?.length ?? 0) > 0)
            ? true
            : undefined,
        models: extractedModels.models.length > 0 ? extractedModels.models : undefined,
      });
      if (modeOpt?.options) {
        if (spec.role === "peer" || spec.role === "explorer") {
          const readOnlyMode =
            modeOpt.options.find((o) => o.value === "plan")?.value ??
            modeOpt.options.find((o) => o.value === "ask")?.value;
          if (readOnlyMode && readOnlyMode !== modeOpt.currentValue) {
            await client.setConfigOption(sess.sessionId, modeOpt.id, readOnlyMode);
          }
        } else if (spec.role !== "coordinator") {
          const autoMode =
            modeOpt.options.find((o) => o.value === "auto")?.value ??
            modeOpt.options.find((o) => o.value === "build")?.value;
          if (autoMode && autoMode !== modeOpt.currentValue) {
            await client.setConfigOption(sess.sessionId, modeOpt.id, autoMode);
          }
        }
      }

      const entry: ActiveWorkerEntry = {
        role: spec.role,
        client,
        sessionId: sess.sessionId,
        mcpToken,
        providerId: spec.providerId,
        modelConfigOptionId: extractedModels.configOptionId,
        thoughtConfigOptionId: workerEffortApplied.thoughtConfigOptionId,
        latestConfigOptions: workerConfigOptions,
        usesSetModelApi:
          !extractedModels.configOptionId &&
          Array.isArray(sess.models?.availableModels) &&
          sess.models.availableModels.length > 0,
        turnChain: Promise.resolve(),
      };
      this.activeSessions.set(sess.sessionId, entry);
      client.onClose(() => {
        this.activeSessions.delete(sess.sessionId);
        if (ownsToken) {
          this.options.mcpGateway.revokeToken(mcpToken);
        }
      });

      spec.onSessionCreated?.(sess.sessionId, { resumed: usedResume });

      const promptPromise = client.prompt(
        sess.sessionId,
        effectivePrompt,
        {
          timeoutMs: 0,
          idleTimeoutMs: this.resolveWorkerIdleTimeoutMs(),
        },
        spec.images,
      );
      entry.turnChain = promptPromise.then(
        () => undefined,
        () => undefined,
      );

      let result: Awaited<typeof promptPromise>;
      try {
        result = await promptPromise;
      } catch (promptErr) {
        if (entry.cancelRequested && client.isAlive()) {
          entry.cancelRequested = false;
          return {
            sessionId: sess.sessionId,
            providerId: spec.providerId,
            modelId: resolvedModelId ?? spec.modelId ?? null,
            text: "",
            stopReason: "cancelled",
          };
        }
        throw promptErr;
      }
      entry.cancelRequested = false;
      return {
        sessionId: sess.sessionId,
        providerId: spec.providerId,
        modelId: resolvedModelId ?? spec.modelId ?? null,
        text: result.text,
        stopReason: result.stopReason,
      };
    } catch (err) {
      if (activeSessionId) {
        this.activeSessions.delete(activeSessionId);
      }
      this.options.mcpGateway.revokeToken(mcpToken);
      if (client) {
        await client.close();
      }
      throw err;
    }
  }

  async sendPrompt(
    sessionId: string,
    text: string,
    options?: {
      onDispatched?: () => void;
      shouldSkip?: () => boolean;
      images?: PromptImageInput[];
    },
  ): Promise<DriverPromptResult> {
    const entry = this.activeSessions.get(sessionId);
    if (!entry || !entry.client.isAlive()) {
      throw new Error(`ACP session '${sessionId}' is not active`);
    }
    const next = entry.turnChain
      .catch(() => undefined)
      .then(async () => {
        if (!entry.client.isAlive()) {
          throw new Error(`ACP session '${sessionId}' is not active`);
        }
        if (options?.shouldSkip?.()) {
          return {
            sessionId,
            text: "",
            stopReason: "skipped",
          };
        }
        entry.cancelRequested = false;
        if (options?.images?.length) {
          entry.client.addAllowedReadOnlyPaths(
            options.images.map((img) => img.absPath),
          );
        }
        options?.onDispatched?.();
        try {
          const res = await entry.client.prompt(
            sessionId,
            text,
            {
              timeoutMs: 0,
              idleTimeoutMs: this.resolveWorkerIdleTimeoutMs(),
            },
            options?.images,
          );
          return {
            sessionId,
            text: res.text,
            stopReason: res.stopReason,
          };
        } catch (promptErr) {
          if (entry.cancelRequested && entry.client.isAlive()) {
            entry.cancelRequested = false;
            return {
              sessionId,
              text: "",
              stopReason: "cancelled",
            };
          }
          throw promptErr;
        }
      });
    entry.turnChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async cancelTurn(sessionId: string): Promise<void> {
    const entry = this.activeSessions.get(sessionId);
    if (entry) {
      entry.cancelRequested = true;
      await entry.client.cancel(sessionId);
      return;
    }
    for (const warm of this.warmCoordinators.values()) {
      if (warm.sessionId === sessionId) {
        await warm.client.cancel(sessionId);
        return;
      }
    }
  }

  async switchSessionModel(
    sessionId: string,
    modelId: string,
    modelEffort?: string | null,
  ): Promise<boolean> {
    const targetModel = modelId.trim();
    const shouldSwitchEffort = modelEffort !== undefined;
    const normalizedEffort = shouldSwitchEffort
      ? modelEffort?.trim() || null
      : undefined;
    if (!targetModel && !shouldSwitchEffort) return false;

    const entry = this.activeSessions.get(sessionId);
    if (entry) {
      if (!entry.client.isAlive()) {
        return false;
      }
      return entry.turnChain
        .catch(() => undefined)
        .then(async () => {
          if (!entry.client.isAlive()) return false;
          try {
            if (targetModel) {
              const updated = await applyAcpSessionModelSwitch(
                entry.client,
                sessionId,
                entry.modelConfigOptionId,
                entry.usesSetModelApi,
                targetModel,
              );
              if (updated.length > 0) {
                entry.latestConfigOptions = updated;
              }
            }
            if (shouldSwitchEffort) {
              const hasEffortTarget = Boolean(
                entry.thoughtConfigOptionId ||
                  entry.latestConfigOptions.some(
                    (c) =>
                      c.category === "thought_level" ||
                      /thought|effort|reasoning/i.test(c.id),
                  ),
              );
              if (!targetModel && !hasEffortTarget) {
                return false;
              }
              if (hasEffortTarget) {
                const effortRes = await applyAcpSessionEffortSwitch(
                  entry.client,
                  sessionId,
                  entry.latestConfigOptions,
                  entry.thoughtConfigOptionId,
                  normalizedEffort ?? null,
                );
                entry.latestConfigOptions = effortRes.configOptions;
                entry.thoughtConfigOptionId = effortRes.thoughtConfigOptionId;
              }
            }
            return true;
          } catch {
            return false;
          }
        });
    }

    for (const warm of this.warmCoordinators.values()) {
      if (warm.sessionId === sessionId) {
        if (!warm.client.isAlive()) return false;
        return warm.turnChain
          .catch(() => undefined)
          .then(async () => {
            if (!warm.client.isAlive()) return false;
            try {
              if (targetModel) {
                const updated = await applyAcpSessionModelSwitch(
                  warm.client,
                  sessionId,
                  warm.modelConfigOptionId,
                  warm.usesSetModelApi,
                  targetModel,
                );
                if (updated.length > 0) {
                  warm.latestConfigOptions = updated;
                }
                warm.modelId = targetModel;
                warm.resolvedModelId = targetModel;
              }
              if (shouldSwitchEffort) {
                const effortRes = await applyAcpSessionEffortSwitch(
                  warm.client,
                  sessionId,
                  warm.latestConfigOptions,
                  warm.thoughtConfigOptionId,
                  normalizedEffort ?? null,
                );
                warm.latestConfigOptions = effortRes.configOptions;
                warm.thoughtConfigOptionId = effortRes.thoughtConfigOptionId;
                warm.modelEffort = effortRes.appliedEffort ?? normalizedEffort ?? null;
              }
              return true;
            } catch {
              return false;
            }
          });
      }
    }
    return false;
  }

  async stopSession(sessionId: string): Promise<void> {
    const entry = this.activeSessions.get(sessionId);
    if (entry) {
      this.activeSessions.delete(sessionId);
      this.options.mcpGateway.revokeToken(entry.mcpToken);
      await entry.client.close();
      return;
    }
    for (const [projId, warm] of this.warmCoordinators.entries()) {
      if (warm.sessionId === sessionId) {
        this.warmCoordinators.delete(projId);
        this.options.mcpGateway.revokeToken(warm.mcpToken);
        await warm.client.close();
        return;
      }
    }
  }

  async invalidateCoordinator(
    projectId: string,
    options?: { force?: boolean },
  ): Promise<void> {
    this.coordEpoch.set(projectId, (this.coordEpoch.get(projectId) ?? 0) + 1);
    const warm = this.warmCoordinators.get(projectId);
    if (!warm) return;
    if (warm.activeTurnCount > 0 && !options?.force) {
      warm.pendingInvalidation = true;
      return;
    }
    if (options?.force) {
      await this.teardownWarmEntry(projectId, warm);
      return;
    }
    await this.enqueueCoordOp(projectId, async () => {
      const latest = this.warmCoordinators.get(projectId);
      if (!latest) return;
      if (latest.activeTurnCount > 0) {
        latest.pendingInvalidation = true;
        return;
      }
      await this.teardownWarmEntry(projectId, latest);
    });
  }

  async invalidateAllCoordinators(
    options?: { force?: boolean },
  ): Promise<void> {
    const keys = new Set([
      ...this.warmCoordinators.keys(),
      ...this.pendingWarmups.keys(),
    ]);
    await Promise.all(
      Array.from(keys).map((key) => this.invalidateCoordinator(key, options)),
    );
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.inflightWarmClients.size > 0) {
      await Promise.allSettled(
        [...this.inflightWarmClients].map((c) => c.close().catch(() => undefined)),
      );
      this.inflightWarmClients.clear();
    }
    if (this.pendingWarmups.size > 0) {
      await Promise.allSettled([...this.pendingWarmups.values()]);
    }
    const closers: Array<Promise<void>> = [];
    for (const warm of this.warmCoordinators.values()) {
      this.options.mcpGateway.revokeToken(warm.mcpToken);
      closers.push(warm.client.close());
    }
    this.warmCoordinators.clear();
    for (const sess of this.activeSessions.values()) {
      this.options.mcpGateway.revokeToken(sess.mcpToken);
      closers.push(sess.client.close());
    }
    this.activeSessions.clear();
    await Promise.all(closers);
  }
}

export function fallbackTempCwd(): string {
  return fs.existsSync(os.tmpdir()) ? os.tmpdir() : process.cwd();
}
