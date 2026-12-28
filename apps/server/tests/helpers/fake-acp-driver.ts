import type {
  AgentRuntimeDriver,
  CoordinatorSwitchRequest,
  CoordinatorSwitchResult,
  DiscoveredProviderInfo,
  DriverPromptResult,
  DriverSessionHandle,
  DriverStartSessionSpec,
  DriverUpdateEvent,
  PromptImageInput,
  RuntimeHealthStatus,
  SandboxPolicy,
  WarmCoordinatorInfo,
} from "../../src/scheduling/runtime-driver.js";

export async function callMcpTool(
  mcpHttpUrl: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(mcpHttpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Math.floor(Math.random() * 100_000),
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  const json = (await res.json()) as {
    result?: { content?: Array<{ text: string }> };
    error?: { code: number; message: string };
  };
  if (json.error) {
    throw new Error(`MCP error (${json.error.code}): ${json.error.message}`);
  }
  const text = json.result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text);
}

export class FakeAcpDriver implements AgentRuntimeDriver {
  readonly driverName = "acp";
  /** 默认与旧行为一致：sendPrompt 立即投递；若测试需模拟真实 ACP 串行 turn 阻塞可设为 true */
  serializeSendPromptBehindTurn = false;
  maxWarmCoordinatorTurns = 8;
  providersOverride: DiscoveredProviderInfo[] | null = null;
  invalidatedCoordinators: string[] = [];
  switchedModels: Array<{ sessionId: string; modelId: string; modelEffort?: string | null }> = [];
  switchModelAllowed = true;
  warmCoordinatorTurns = new Map<
    string,
    { providerId: string; modelId: string | null; count: number }
  >();
  activeCoordinatorTurns = new Map<string, number>();
  pendingCoordinatorSwitches = new Map<string, { providerId: string; modelId: string | null }>();
  pendingCoordinatorInvalidations = new Set<string>();
  coordinatorTurnCalls = 0;
  lastCoordinatorPrompt = "";
  coordinatorTurns: Array<{
    projectId: string;
    providerId: string;
    modelId: string | null;
  }> = [];
  workerSessions: Array<{
    sessionId: string;
    role: string;
    providerId: string;
    modelId: string | null;
    ticketId?: string;
    cwd: string;
    mcpHttpUrl?: string;
    resumeSessionId?: string | null;
    sandboxPolicy?: SandboxPolicy;
    prompts: string[];
    images?: PromptImageInput[];
    stopped: boolean;
    turnChain?: Promise<unknown>;
  }> = [];

  botSessions: Array<{
    sessionId: string;
    role: string;
    providerId: string;
    modelId: string | null;
    ticketId?: string;
    cwd: string;
    mcpHttpUrl?: string;
    resumeSessionId?: string | null;
    sandboxPolicy?: SandboxPolicy;
    prompts: string[];
    images?: PromptImageInput[];
    stopped: boolean;
    turnChain?: Promise<unknown>;
  }> = [];

  onCoordinatorTurn?: (ctx: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    providerId: string;
    modelId: string | null;
    prompt: string;
    images?: PromptImageInput[];
    mcpHttpUrl?: string;
    turnNo: number;
    onUpdate?: (event: DriverUpdateEvent) => void;
  }) => Promise<string | void>;

  onWorkerSession?: (ctx: {
    role: string;
    providerId: string;
    modelId: string | null;
    ticketId?: string;
    cwd: string;
    mcpHttpUrl?: string;
    initialPrompt: string;
    images?: PromptImageInput[];
    sandboxPolicy?: SandboxPolicy;
    resumeSessionId?: string | null;
    sessionId: string;
    onUpdate?: DriverStartSessionSpec["onUpdate"];
  }) => Promise<string | void>;

  onBotSession?: (ctx: {
    role: string;
    providerId: string;
    modelId: string | null;
    ticketId?: string;
    cwd: string;
    mcpHttpUrl?: string;
    initialPrompt: string;
    images?: PromptImageInput[];
    sandboxPolicy?: SandboxPolicy;
    resumeSessionId?: string | null;
    sessionId: string;
    onUpdate?: DriverStartSessionSpec["onUpdate"];
  }) => Promise<string | void>;

  onWorkerPrompt?: (ctx: {
    ticketId?: string;
    cwd: string;
    mcpHttpUrl?: string;
    text: string;
    images?: PromptImageInput[];
    sessionId: string;
  }) => Promise<void>;

  async listProviders(_forceRefresh = false): Promise<DiscoveredProviderInfo[]> {
    if (this.providersOverride) {
      return this.providersOverride;
    }
    return [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
      },
    ];
  }

  async checkHealth(forceRefresh = false): Promise<RuntimeHealthStatus> {
    return {
      reachable: true,
      driverName: "acp",
      providers: await this.listProviders(forceRefresh),
      error: null,
    };
  }

  hasWarmCoordinator(
    projectId: string,
    providerId: string,
    modelId?: string | null,
  ): boolean {
    const normalizedModel = modelId?.trim() || null;
    const entry = this.warmCoordinatorTurns.get(projectId);
    return Boolean(
      entry &&
        !this.pendingCoordinatorInvalidations.has(projectId) &&
        entry.providerId === providerId &&
        entry.modelId === normalizedModel &&
        entry.count > 0 &&
        entry.count < this.maxWarmCoordinatorTurns,
    );
  }

  getWarmCoordinatorInfo(projectId: string): WarmCoordinatorInfo | null {
    const entry = this.warmCoordinatorTurns.get(projectId);
    if (!entry) return null;
    return {
      providerId: entry.providerId,
      modelId: entry.modelId,
      resolvedModelId: entry.modelId,
      sessionId: `coord-${projectId}`,
      activeTurns: this.activeCoordinatorTurns.get(projectId) ?? 0,
    };
  }

  listWarmCoordinatorKeys(): string[] {
    return Array.from(this.warmCoordinatorTurns.keys());
  }

  async requestCoordinatorSwitch(
    projectId: string,
    spec: CoordinatorSwitchRequest,
  ): Promise<CoordinatorSwitchResult> {
    const normalizedModel = spec.modelId?.trim() || null;
    const entry = this.warmCoordinatorTurns.get(projectId);
    if (!entry) {
      return { status: "noop", mode: null, sessionPreserved: false };
    }
    const mode =
      entry.providerId !== spec.providerId
        ? "cross_cli_handoff"
        : normalizedModel
          ? "same_cli_hot_switch"
          : "same_cli_restart";
    const active = this.activeCoordinatorTurns.get(projectId) ?? 0;
    if (active > 0) {
      if (entry.providerId === spec.providerId && entry.modelId === normalizedModel) {
        this.pendingCoordinatorSwitches.delete(projectId);
        return {
          status: "noop",
          mode: null,
          activeProviderId: entry.providerId,
          activeModelId: entry.modelId,
          sessionPreserved: true,
        };
      }
      this.pendingCoordinatorSwitches.set(projectId, {
        providerId: spec.providerId,
        modelId: normalizedModel,
      });
      return {
        status: "deferred",
        mode,
        activeProviderId: entry.providerId,
        activeModelId: entry.modelId,
        sessionPreserved: mode === "same_cli_hot_switch",
      };
    }
    if (mode === "same_cli_hot_switch" && normalizedModel) {
      entry.modelId = normalizedModel;
      this.switchedModels.push({ sessionId: `coord-${projectId}`, modelId: normalizedModel });
      return {
        status: "applied",
        mode,
        activeProviderId: entry.providerId,
        activeModelId: normalizedModel,
        sessionPreserved: true,
      };
    }
    this.warmCoordinatorTurns.delete(projectId);
    return {
      status: "applied",
      mode,
      activeProviderId: spec.providerId,
      activeModelId: normalizedModel,
      sessionPreserved: false,
    };
  }

  cancelPendingCoordinatorSwitch(projectId: string): void {
    this.pendingCoordinatorSwitches.delete(projectId);
  }

  async startCoordinatorTurn(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    providerId: string;
    modelId?: string | null;
    prompt: string;
    images?: PromptImageInput[];
    mcpHttpUrl?: string;
    onModelResolved?: (modelId: string) => void;
    onUpdate?: (event: DriverUpdateEvent) => void;
  }): Promise<DriverSessionHandle> {
    this.coordinatorTurnCalls += 1;
    this.lastCoordinatorPrompt = spec.prompt;
    const normalizedModel = spec.modelId?.trim() || null;
    const providers = await this.listProviders().catch(() => []);
    const matchingProvider = providers.find((p) => p.id === spec.providerId) as
      | (DiscoveredProviderInfo & { defaultModelId?: string | null })
      | undefined;
    const resolvedModel =
      normalizedModel || matchingProvider?.defaultModelId?.trim() || null;
    if (resolvedModel) {
      spec.onModelResolved?.(resolvedModel);
    }
    this.coordinatorTurns.push({
      projectId: spec.projectId,
      providerId: spec.providerId,
      modelId: normalizedModel,
    });
    const existing = this.warmCoordinatorTurns.get(spec.projectId);
    const shouldRotate =
      !existing ||
      this.pendingCoordinatorInvalidations.has(spec.projectId) ||
      existing.providerId !== spec.providerId ||
      existing.modelId !== normalizedModel ||
      existing.count >= this.maxWarmCoordinatorTurns;
    this.pendingCoordinatorInvalidations.delete(spec.projectId);
    this.warmCoordinatorTurns.set(spec.projectId, {
      providerId: spec.providerId,
      modelId: normalizedModel,
      count: shouldRotate ? 1 : existing.count + 1,
    });
    this.activeCoordinatorTurns.set(
      spec.projectId,
      (this.activeCoordinatorTurns.get(spec.projectId) ?? 0) + 1,
    );

    let replyText = "Coordinator turn processed";
    try {
      if (this.onCoordinatorTurn) {
        const custom = await this.onCoordinatorTurn({
          projectId: spec.projectId,
          role: spec.role,
          allowedProjectIds: spec.allowedProjectIds,
          providerId: spec.providerId,
          modelId: normalizedModel,
          prompt: spec.prompt,
          images: spec.images,
          mcpHttpUrl: spec.mcpHttpUrl,
          turnNo: this.coordinatorTurnCalls,
          onUpdate: spec.onUpdate,
        });
        if (typeof custom === "string") {
          replyText = custom;
        }
      }
      return {
        sessionId: `coord-${spec.projectId}`,
        providerId: spec.providerId,
        modelId: spec.modelId ?? null,
        text: replyText,
        stopReason: "end_turn",
      };
    } catch (err) {
      this.warmCoordinatorTurns.delete(spec.projectId);
      throw err;
    } finally {
      const nextActive = Math.max(
        0,
        (this.activeCoordinatorTurns.get(spec.projectId) ?? 1) - 1,
      );
      if (nextActive === 0) {
        this.activeCoordinatorTurns.delete(spec.projectId);
        if (this.pendingCoordinatorInvalidations.delete(spec.projectId)) {
          this.pendingCoordinatorSwitches.delete(spec.projectId);
          this.invalidatedCoordinators.push(spec.projectId);
          this.warmCoordinatorTurns.delete(spec.projectId);
        } else {
          const pending = this.pendingCoordinatorSwitches.get(spec.projectId);
          if (pending) {
            this.pendingCoordinatorSwitches.delete(spec.projectId);
            await this.requestCoordinatorSwitch(spec.projectId, pending);
          }
        }
      } else {
        this.activeCoordinatorTurns.set(spec.projectId, nextActive);
      }
    }
  }

  async startSession(
    spec: DriverStartSessionSpec,
  ): Promise<DriverSessionHandle> {
    const isBot = spec.role === "bot";
    const targetSessions = isBot ? this.botSessions : this.workerSessions;
    const seqNo = targetSessions.length + 1;
    const sessionId =
      spec.resumeSessionId?.trim() ||
      (isBot ? `bot-${seqNo}` : `wrk-${spec.ticketId ?? seqNo}-${seqNo}`);
    const effectivePrompt =
      spec.resumeSessionId?.trim() && spec.resumePrompt?.trim()
        ? spec.resumePrompt
        : spec.initialPrompt;
    let finishTurn!: () => void;
    const turnPromise = new Promise<void>((res) => {
      finishTurn = res;
    });
    const rec = {
      sessionId,
      role: spec.role,
      providerId: spec.providerId,
      modelId: spec.modelId?.trim() || null,
      ticketId: spec.ticketId,
      cwd: spec.cwd,
      mcpHttpUrl: spec.mcpHttpUrl,
      resumeSessionId: spec.resumeSessionId ?? null,
      sandboxPolicy: spec.sandboxPolicy,
      prompts: [effectivePrompt],
      ...(spec.images ? { images: spec.images } : {}),
      stopped: false,
      turnChain: turnPromise,
    };
    targetSessions.push(rec);
    spec.onSessionCreated?.(sessionId);
    const providers = await this.listProviders().catch(() => []);
    const matchingProvider = providers.find((p) => p.id === spec.providerId) as
      | (DiscoveredProviderInfo & { defaultModelId?: string | null })
      | undefined;
    const resolvedModel =
      rec.modelId || matchingProvider?.defaultModelId?.trim() || null;
    if (resolvedModel) {
      (
        spec as DriverStartSessionSpec & {
          onModelResolved?: (modelId: string) => void;
        }
      ).onModelResolved?.(resolvedModel);
    }
    try {
      let customText = isBot ? "Bot session finished" : "Worker session finished";
      const hook = isBot ? this.onBotSession : this.onWorkerSession;
      if (hook) {
        const res = await hook({
          role: spec.role,
          providerId: spec.providerId,
          modelId: rec.modelId,
          ticketId: spec.ticketId,
          cwd: spec.cwd,
          mcpHttpUrl: spec.mcpHttpUrl,
          initialPrompt: effectivePrompt,
          images: spec.images,
          sandboxPolicy: spec.sandboxPolicy,
          resumeSessionId: spec.resumeSessionId ?? null,
          sessionId,
          onUpdate: spec.onUpdate,
        });
        if (typeof res === "string") {
          customText = res;
        }
      }
      return {
        sessionId,
        providerId: spec.providerId,
        modelId: spec.modelId ?? null,
        text: customText,
        stopReason: "end_turn",
      };
    } finally {
      finishTurn();
    }
  }

  private findSessionRecord(sessionId: string) {
    for (let i = this.workerSessions.length - 1; i >= 0; i--) {
      if (this.workerSessions[i]!.sessionId === sessionId) {
        return this.workerSessions[i]!;
      }
    }
    for (let i = this.botSessions.length - 1; i >= 0; i--) {
      if (this.botSessions[i]!.sessionId === sessionId) {
        return this.botSessions[i]!;
      }
    }
    return undefined;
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
    const rec = this.findSessionRecord(sessionId);
    if (!rec || rec.stopped) {
      throw new Error(`Session '${sessionId}' is not active`);
    }
    if (!this.serializeSendPromptBehindTurn) {
      if (options?.shouldSkip?.()) {
        return { sessionId, text: "", stopReason: "skipped" };
      }
      rec.prompts.push(text);
      options?.onDispatched?.();
      if (this.onWorkerPrompt) {
        await this.onWorkerPrompt({
          ticketId: rec.ticketId,
          cwd: rec.cwd,
          mcpHttpUrl: rec.mcpHttpUrl,
          text,
          images: options?.images,
          sessionId,
        });
      }
      return { sessionId, text: "Prompt delivered" };
    }
    const prev = rec.turnChain ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        if (rec.stopped) {
          throw new Error(`Session '${sessionId}' stopped`);
        }
        if (options?.shouldSkip?.()) {
          return { sessionId, text: "", stopReason: "skipped" };
        }
        rec.prompts.push(text);
        options?.onDispatched?.();
        if (this.onWorkerPrompt) {
          await this.onWorkerPrompt({
            ticketId: rec.ticketId,
            cwd: rec.cwd,
            mcpHttpUrl: rec.mcpHttpUrl,
            text,
            images: options?.images,
            sessionId,
          });
        }
        return { sessionId, text: "Prompt delivered" };
      });
    rec.turnChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async cancelTurn(): Promise<void> {}

  async stopSession(sessionId: string): Promise<void> {
    const rec = this.findSessionRecord(sessionId);
    if (rec) rec.stopped = true;
  }

  async switchSessionModel(
    sessionId: string,
    modelId: string,
    modelEffort?: string | null,
  ): Promise<boolean> {
    const rec = this.findSessionRecord(sessionId);
    if (!rec || rec.stopped || !this.switchModelAllowed) {
      return false;
    }
    if (modelId.trim()) {
      rec.modelId = modelId.trim();
    }
    this.switchedModels.push({ sessionId, modelId, modelEffort });
    return true;
  }

  async invalidateCoordinator(
    projectId: string,
    options?: { force?: boolean },
  ): Promise<void> {
    if ((this.activeCoordinatorTurns.get(projectId) ?? 0) > 0 && !options?.force) {
      this.pendingCoordinatorInvalidations.add(projectId);
      return;
    }
    this.pendingCoordinatorInvalidations.delete(projectId);
    this.invalidatedCoordinators.push(projectId);
    this.warmCoordinatorTurns.delete(projectId);
  }

  async invalidateAllCoordinators(
    options?: { force?: boolean },
  ): Promise<void> {
    for (const pid of Array.from(this.warmCoordinatorTurns.keys())) {
      await this.invalidateCoordinator(pid, options);
    }
  }

  async close(): Promise<void> {
    this.warmCoordinatorTurns.clear();
  }
}
