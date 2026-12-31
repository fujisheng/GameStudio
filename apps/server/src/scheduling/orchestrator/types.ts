import type Database from "better-sqlite3";
import type {
  DispatchPreset,
  ExecutionTelemetry,
  IntentLane,
  ModelCatalogOverrides,
  ModelFallbackPolicy,
  ModelPoolConfig,
  ModelSwitchMode,
  NormalizedActivityRoutingConfig,
  NormalizedCapabilityPoolsConfig,
  OutputLanguage,
  SchedulingTaskType,
  TaskTypeRoutingRule,
  TrustLevel,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../../config.js";
import type { ProjectService } from "../../services/project-service.js";
import type { SkillService } from "../../services/skill-service.js";
import type { ConnectivityProbe } from "../failure-recovery.js";
import type { ExecutionTelemetryWsEvent } from "../execution-telemetry-tracker.js";
import type { PreflightCheckerOptions } from "../preflight-checker.js";
import type { AgentRuntimeDriver } from "../runtime-driver.js";
import type { WorkerLiveActivity } from "../types.js";
import type { StatfsFn } from "../workspace/disk-and-locks.js";

export interface SchedulingResilienceOptions {
  connectivityProbe?: ConnectivityProbe;
  networkBackoffBaseMs?: number;
  networkBackoffMaxMs?: number;
  maxNetworkWaitMs?: number;
  authReprobeDelaysMs?: readonly number[];
  autoHealBackoffBaseMs?: number;
  consultTimeoutMs?: number;
  enableStartupWarmup?: boolean;
  /** Soft stall warning threshold in ms (default 30 min; 0 disables). */
  workerStallWarnMs?: number;
  /** Hard silent stall abort threshold in ms (default 60 min; 0 disables). */
  workerStallAbortMs?: number;
  /** Watchdog polling interval in ms (default 60s). */
  workerStallCheckIntervalMs?: number;
  /** Optional statfs override for workspace & pre-flight disk checks. */
  statfs?: StatfsFn;
  /** Optional minimum free disk override (GB) for workspace checks. */
  minFreeDiskGbOverride?: number;
  /** Optional CLI binary availability check override for pre-flight. */
  resolveCliBinary?: PreflightCheckerOptions["resolveCliBinary"];
  /** Optional auth credential readiness check override for pre-flight. */
  checkAuthReadiness?: PreflightCheckerOptions["checkAuthReadiness"];
}

export interface SchedulingOrchestratorDeps extends SchedulingResilienceOptions {
  config: ServerConfig;
  db: Database.Database;
  projectService: ProjectService;
  skillService?: SkillService;
  driver?: AgentRuntimeDriver;
  onBroadcastDispatchUpdated?: (projectId: string) => void;
  onBroadcastStudioDispatchUpdated?: (affectedProjectIds?: string[]) => void;
  onBroadcastOrgMessageCreated?: (
    projectId: string,
    payload: {
      threadId: string;
      messageId: string;
      msgType: string;
      ts: number;
    },
  ) => void;
  onBroadcastOrgMessageUpdated?: (
    projectId: string,
    payload: {
      threadId: string;
      messageId: string;
      msgType: string;
      ts: number;
    },
  ) => void;
  onBroadcastWorkerStream?: (
    projectId: string,
    payload: {
      ticketId: string;
      assignmentId?: string | null;
      entry: WorkerStreamEntry;
      liveActivity?: WorkerLiveActivity | null;
      telemetry?: ExecutionTelemetry | null;
    },
  ) => void;
  onBroadcastExecutionTelemetry?: (event: ExecutionTelemetryWsEvent) => void;
}

export interface StudioSettingsSnapshot {
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort: string;
  workerAgent: string;
  workerModel: string;
  workerEffort: string;
  outputLanguage: OutputLanguage;
  trustLevel: TrustLevel;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  taskRouting: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy: ModelFallbackPolicy;
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  modelCatalogOverrides: ModelCatalogOverrides;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelPool: ModelPoolConfig;
  maxConcurrentWorkers: number;
  maxAutoHealRounds: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
}

export interface DispatchMessageReceipt {
  messageId: string;
  routeTarget: "fast_command" | "explore" | "coordinator";
  lane: IntentLane;
  reason: string;
}

export interface ActiveCoordinatorRunState {
  providerId: string;
  modelId: string | null;
  resolvedModelId: string | null;
  startedAt: number;
}

export interface CoordinatorHandoffBriefRecord {
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string | null;
  mode: ModelSwitchMode;
  reason: string;
}

export interface SettingsUpdateSummary {
  coordinatorTargetChanged?: boolean;
  outputLanguageChanged?: boolean;
}

export interface WorkerLiveLogEntry {
  role: "system" | "assistant";
  subject: string;
  body: string;
  createdAt: number;
}

export interface OrchestratorRuntimeStateCounts {
  workerLiveLogs: number;
  ticketCapsuleMap: number;
  hooksEvaluatedTicketIds: number;
  interruptedForSteerTickets: number;
  activeSessionTokens: number;
  lastIntegratorTargetByTicket: number;
  activeCapsuleByProject: number;
  streamSeqCounters: number;
  recoveryEntries: number;
  recoveryRateLimitBuckets: number;
}
