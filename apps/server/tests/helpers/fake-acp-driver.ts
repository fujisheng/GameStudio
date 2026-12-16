import type {
  AgentRuntimeDriver,
  DiscoveredProviderInfo,
  DriverPromptResult,
  DriverSessionHandle,
  DriverStartSessionSpec,
  DriverUpdateEvent,
  PromptImageInput,
  RuntimeHealthStatus,
  SandboxPolicy,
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
  switchedModels: Array<{ sessionId: string; modelId: string }> = [];
  switchModelAllowed = true;
  warmCoordinatorTurns = new Map<
    string,
    { providerId: string; modelId: string | null; count: number }
  >();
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
        entry.providerId === providerId &&
        entry.modelId === normalizedModel &&
        entry.count > 0 &&
        entry.count < this.maxWarmCoordinatorTurns,
    );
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
    let replyText = "Coordinator turn processed";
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
    const existing = this.warmCoordinatorTurns.get(spec.projectId);
    const shouldRotate =
      !existing ||
      existing.providerId !== spec.providerId ||
      existing.modelId !== normalizedModel ||
      existing.count >= this.maxWarmCoordinatorTurns;
    this.warmCoordinatorTurns.set(spec.projectId, {
      providerId: spec.providerId,
      modelId: normalizedModel,
      count: shouldRotate ? 1 : existing.count + 1,
    });
    return {
      sessionId: `coord-${spec.projectId}`,
      providerId: spec.providerId,
      modelId: spec.modelId ?? null,
      text: replyText,
      stopReason: "end_turn",
    };
  }

  async startSession(
    spec: DriverStartSessionSpec,
  ): Promise<DriverSessionHandle> {
    const seqNo = this.workerSessions.length + 1;
    const sessionId =
      spec.resumeSessionId?.trim() ||
      `wrk-${spec.ticketId ?? seqNo}-${seqNo}`;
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
      stopped: false,
      turnChain: turnPromise,
    };
    this.workerSessions.push(rec);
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
      let customText = "Worker session finished";
      if (this.onWorkerSession) {
        const res = await this.onWorkerSession({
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

  async switchSessionModel(sessionId: string, modelId: string): Promise<boolean> {
    const rec = this.findSessionRecord(sessionId);
    if (!rec || rec.stopped || !this.switchModelAllowed) {
      return false;
    }
    rec.modelId = modelId;
    this.switchedModels.push({ sessionId, modelId });
    return true;
  }

  async invalidateCoordinator(projectId: string): Promise<void> {
    this.invalidatedCoordinators.push(projectId);
    this.warmCoordinatorTurns.delete(projectId);
  }

  async invalidateAllCoordinators(): Promise<void> {
    for (const pid of this.warmCoordinatorTurns.keys()) {
      this.invalidatedCoordinators.push(pid);
    }
    this.warmCoordinatorTurns.clear();
  }

  async close(): Promise<void> {
    this.warmCoordinatorTurns.clear();
  }
}
