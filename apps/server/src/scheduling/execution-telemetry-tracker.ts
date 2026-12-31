import type Database from "better-sqlite3";
import {
  EXECUTION_PHASE_META,
  ExecutionPhaseSchema,
  ExecutionTelemetrySchema,
  SchedulingErrorCategorySchema,
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  isTerminalExecutionPhase,
  mapLegacyWorkspaceMode,
  redactSensitiveText,
  type CheckoutProgress,
  type ExecutionAssigneeDisplay,
  type ExecutionPhase,
  type ExecutionRecoveryAction,
  type ExecutionTelemetry,
  type ModelDegradationNotice,
  type SchedulingErrorCategory,
  type ServerToWebEvent,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";

export type ExecutionTelemetryWsEvent = Extract<
  ServerToWebEvent,
  { type: "execution.telemetry" }
>;

export interface ExecutionTelemetryPatch {
  projectId?: string;
  assignmentId?: string | null;
  workItemId?: string | null;
  missionId?: string | null;
  workerId?: string | null;
  workerName?: string | null;
  assigneeDisplay?: ExecutionAssigneeDisplay | null;
  executorId?: string | null;
  modelId?: string | null;
  modelEffort?: string | null;
  effectiveModelLabel?: string | null;
  degradedFrom?: ModelDegradationNotice | null;
  workspaceMode?: WorkspaceModeV2 | null;
  workspacePath?: string | null;
  branchName?: string | null;
  checkoutProgress?: CheckoutProgress | null;
  lastActivityAt?: number | null;
  lastActivitySummary?: string | null;
  waitingReason?: string | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  recoveryActions?: ExecutionRecoveryAction[];
  nextRetryAt?: number | null;
  attemptNo?: number;
  maxAttempts?: number | null;
  /** Must be true when reopening a ticket from a terminal status/phase back to active. */
  allowReopen?: boolean;
  /** Force emitting a non-tick WS broadcast even when phase/waitingReason/errorCategory are unchanged. */
  forceBroadcast?: boolean;
}

export interface ExecutionTelemetryProgressPatch {
  phase?: ExecutionPhase;
  projectId?: string;
  assignmentId?: string | null;
  workItemId?: string | null;
  missionId?: string | null;
  checkoutProgress?: CheckoutProgress | null;
  lastActivityAt?: number | null;
  lastActivitySummary?: string | null;
}

interface TicketTelemetryRow {
  id: string;
  project_id: string;
  active_assignment_id: string | null;
  item_id: string | null;
  mission_id: string | null;
  status: string;
  provider_id: string | null;
  model_id: string | null;
  model_effort: string | null;
  workspace_mode: string | null;
  requested_workspace_mode: string | null;
  worktree_path: string | null;
  branch_name: string | null;
  error_category: string | null;
  retained_reason: string | null;
  execution_phase: string | null;
  execution_telemetry_json: string | null;
  created_at: number;
  updated_at: number;
}

export const DEFAULT_PROGRESS_THROTTLE_MS = 300;

const TERMINAL_TICKET_STATUSES = new Set([
  "merged",
  "stopped",
  "canceled",
  "cancelled",
  "failed",
]);

function mapTerminalTicketStatusToPhase(
  status: string | null | undefined,
): ExecutionPhase | null {
  const s = (status ?? "").trim().toLowerCase();
  if (s === "merged") return "completed";
  if (s === "failed") return "failed";
  if (s === "stopped" || s === "canceled" || s === "cancelled") return "canceled";
  return null;
}

function normalizeTerminalTelemetrySnapshot(
  telemetry: ExecutionTelemetry,
  terminalPhase: ExecutionPhase,
): ExecutionTelemetry {
  return sanitizeTelemetryStrings({
    ...telemetry,
    phase: terminalPhase,
    lastActivitySummary: EXECUTION_PHASE_META[terminalPhase].labelZh,
    waitingReason: null,
    nextRetryAt: null,
    ...(terminalPhase !== "failed"
      ? {
          errorCategory: null,
          errorSummary: null,
          recoveryActions: [],
        }
      : {}),
  });
}

/**
 * Generates canonical one-click recovery actions for attention, retry, and
 * failed phases.
 */
export function buildRecoveryActionsForPhase(
  phase: ExecutionPhase,
  errorCategory?: SchedulingErrorCategory | null,
  opts?: {
    providerId?: string | null;
    modelId?: string | null;
    targetWorkspaceMode?: WorkspaceModeV2;
  },
): ExecutionRecoveryAction[] {
  const target = {
    ...(opts?.providerId ? { providerId: opts.providerId } : {}),
    ...(opts?.modelId ? { modelId: opts.modelId } : {}),
  };
  if (phase === "waiting_auth_recovery") {
    return [
      {
        kind: "reauthenticate_and_resume",
        label: "认证已恢复，继续执行",
        primary: true,
        ...target,
      },
      {
        kind: "open_model_settings",
        label: "去修复认证",
        primary: false,
        ...target,
      },
    ];
  }
  if (phase === "waiting_user_approval") {
    return [
      {
        kind: "approve_or_reply",
        label: "查看并确认",
        primary: true,
      },
    ];
  }
  if (phase === "waiting_auto_retry") {
    return [
      {
        kind: "retry_now",
        label: "立即重试",
        primary: true,
      },
    ];
  }
  if (phase === "failed") {
    if (errorCategory === "model_capability_mismatch" || errorCategory === "model_unavailable") {
      return [
        {
          kind: "switch_model_handoff",
          label: "切换可用模型",
          primary: true,
          ...target,
        },
        {
          kind: "open_model_settings",
          label: "模型设置",
          primary: false,
          ...target,
        },
      ];
    }
    if (errorCategory === "cli_not_installed") {
      return [
        {
          kind: "open_cli_diagnostics",
          label: "CLI 诊断",
          primary: true,
          ...target,
        },
        {
          kind: "retry_now",
          label: "立即重试",
          primary: false,
        },
      ];
    }
    if (errorCategory === "workspace_create_failed") {
      return [
        {
          kind: "upgrade_workspace",
          label: "切换稀疏工作区重试",
          primary: true,
          targetWorkspaceMode: opts?.targetWorkspaceMode ?? "full_worktree",
        },
        {
          kind: "retry_now",
          label: "立即重试",
          primary: false,
        },
      ];
    }
    if (errorCategory === "auth_failed" || errorCategory === "credential_expired") {
      return [
        {
          kind: "reauthenticate_and_resume",
          label: "认证已恢复，继续执行",
          primary: true,
          ...target,
        },
        {
          kind: "open_model_settings",
          label: "去修复认证",
          primary: false,
          ...target,
        },
      ];
    }
    return [
      {
        kind: "retry_now",
        label: "立即重试",
        primary: true,
      },
    ];
  }
  return [];
}

function clampNonNegInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  return fallback;
}

function clampNullableNonNegInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  return null;
}

function clampPosInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(1, Math.trunc(value));
  }
  return fallback;
}

function clampNullablePosInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(1, Math.trunc(value));
  }
  return null;
}

function sanitizeBoundedText(
  value: string | null | undefined,
  maxLen: number,
): string | null {
  if (typeof value !== "string") return null;
  return redactSensitiveText(value).slice(0, maxLen);
}

function sanitizeCheckoutProgress(
  cp: CheckoutProgress | null | undefined,
): CheckoutProgress | null {
  if (!cp || typeof cp !== "object") return null;
  const rawPath = cp.currentPath;
  const currentPath =
    typeof rawPath === "string"
      ? redactSensitiveText(rawPath).slice(0, 260)
      : (rawPath ?? null);
  const percent =
    typeof cp.percent === "number" && Number.isFinite(cp.percent)
      ? Math.min(100, Math.max(0, cp.percent))
      : null;
  return {
    checkedOutFiles: clampNonNegInt(cp.checkedOutFiles, 0),
    totalFiles: clampNullableNonNegInt(cp.totalFiles),
    bytesProcessed: clampNonNegInt(cp.bytesProcessed, 0),
    totalBytes: clampNullableNonNegInt(cp.totalBytes),
    lfsFilesDownloaded: clampNonNegInt(cp.lfsFilesDownloaded, 0),
    lfsTotalFiles: clampNullableNonNegInt(cp.lfsTotalFiles),
    currentPath,
    percent,
  };
}

function sanitizeDegradedFrom(
  d: ModelDegradationNotice | null | undefined,
): ModelDegradationNotice | null {
  if (!d || typeof d !== "object") return null;
  const requestedProviderId =
    typeof d.requestedProviderId === "string" && d.requestedProviderId.trim()
      ? d.requestedProviderId.trim()
      : "unknown";
  const effectiveProviderId =
    typeof d.effectiveProviderId === "string" && d.effectiveProviderId.trim()
      ? d.effectiveProviderId.trim()
      : "unknown";
  const reasonCode =
    typeof d.reasonCode === "string" && d.reasonCode.trim()
      ? d.reasonCode.trim()
      : "degraded";
  const rawSummary =
    typeof d.reasonSummary === "string" ? d.reasonSummary : "";
  const reasonSummary =
    redactSensitiveText(rawSummary).slice(0, 300) ||
    reasonCode.slice(0, 300) ||
    "degraded";
  return {
    ...d,
    requestedProviderId,
    requestedModelId: d.requestedModelId ?? null,
    effectiveProviderId,
    effectiveModelId: d.effectiveModelId ?? null,
    reasonCode,
    reasonSummary,
    capabilityLoss: Array.isArray(d.capabilityLoss) ? d.capabilityLoss : [],
  };
}

function sanitizeRecoveryActions(
  actions: ExecutionRecoveryAction[] | undefined,
): ExecutionRecoveryAction[] {
  if (!Array.isArray(actions)) return [];
  return actions.slice(0, 4).map((action) => ({
    ...action,
    label:
      redactSensitiveText(typeof action.label === "string" ? action.label : "")
        .trim()
        .slice(0, 32) || "继续",
  }));
}

function sanitizeAssigneeDisplay(
  a: ExecutionAssigneeDisplay | null | undefined,
): ExecutionAssigneeDisplay | null {
  if (!a || typeof a !== "object") return null;
  const displayName =
    redactSensitiveText(typeof a.displayName === "string" ? a.displayName : "").trim() ||
    "Worker";
  return {
    ...a,
    displayName,
  };
}

function sanitizeWorkerId(w: string | null | undefined): string | null {
  if (typeof w !== "string" || !w.trim()) return null;
  return w;
}

function sanitizeErrorCategory(raw: unknown): SchedulingErrorCategory | null {
  return SchedulingErrorCategorySchema.safeParse(raw).data ?? null;
}

function sanitizeTelemetryStrings(t: ExecutionTelemetry): ExecutionTelemetry {
  return {
    ...t,
    phaseStartedAt: clampNonNegInt(t.phaseStartedAt, 0),
    startedAt: clampNullableNonNegInt(t.startedAt),
    elapsedMs: clampNonNegInt(t.elapsedMs, 0),
    workerId: sanitizeWorkerId(t.workerId),
    assigneeDisplay: sanitizeAssigneeDisplay(t.assigneeDisplay),
    degradedFrom: sanitizeDegradedFrom(t.degradedFrom),
    checkoutProgress: sanitizeCheckoutProgress(t.checkoutProgress),
    lastActivityAt: clampNullableNonNegInt(t.lastActivityAt),
    lastActivitySummary: sanitizeBoundedText(t.lastActivitySummary, 240),
    waitingReason: sanitizeBoundedText(t.waitingReason, 300),
    errorCategory: sanitizeErrorCategory(t.errorCategory),
    errorSummary: sanitizeBoundedText(t.errorSummary, 500),
    recoveryActions: sanitizeRecoveryActions(t.recoveryActions),
    nextRetryAt: clampNullableNonNegInt(t.nextRetryAt),
    attemptNo: clampPosInt(t.attemptNo, 1),
    maxAttempts: clampNullablePosInt(t.maxAttempts),
    updatedAt: clampNonNegInt(t.updatedAt, 0),
  };
}

function buildFallbackTelemetry(
  phase: ExecutionPhase,
  nowMs: number,
  ticketId: string,
): ExecutionTelemetry {
  const safeNow = clampNonNegInt(nowMs, 0);
  return {
    phase,
    phaseStartedAt: safeNow,
    startedAt: isActivelyExecutingPhase(phase) ? safeNow : null,
    elapsedMs: 0,
    workerId: sanitizeWorkerId(ticketId),
    workerName: null,
    assigneeDisplay: null,
    executorId: null,
    modelId: null,
    modelEffort: null,
    effectiveModelLabel: null,
    degradedFrom: null,
    workspaceMode: null,
    workspacePath: null,
    branchName: null,
    checkoutProgress: null,
    lastActivityAt: safeNow,
    lastActivitySummary: EXECUTION_PHASE_META[phase].labelZh.slice(0, 240),
    waitingReason: null,
    errorCategory: null,
    errorSummary: null,
    recoveryActions: [],
    nextRetryAt: null,
    attemptNo: 1,
    maxAttempts: null,
    updatedAt: safeNow,
  };
}

interface TicketMeta {
  projectId: string;
  assignmentId: string | null;
  workItemId: string | null;
  missionId: string | null;
}

export interface ExecutionTelemetryTrackerOptions {
  db: Database.Database;
  onBroadcast?: (event: ExecutionTelemetryWsEvent) => void;
  progressThrottleMs?: number;
  now?: () => number;
}

/**
 * Tracks all 18 execution phases per ticket in memory and SQLite, broadcasting
 * non-droppable phase transitions immediately (`isProgressTick: false`) and
 * 300ms-throttled progress ticks (`isProgressTick: true`).
 */
export class ExecutionTelemetryTracker {
  private readonly entries = new Map<string, ExecutionTelemetry>();
  private readonly metaByTicket = new Map<string, TicketMeta>();
  private readonly lastProgressEmitAt = new Map<string, number>();
  private readonly pendingProgressTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly progressThrottleMs: number;
  private readonly now: () => number;

  constructor(private readonly options: ExecutionTelemetryTrackerOptions) {
    this.progressThrottleMs = Math.max(
      0,
      options.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS,
    );
    this.now = options.now ?? (() => Date.now());
  }

  private readTicketRow(ticketId: string): TicketTelemetryRow | undefined {
    if (!this.options.db.open) return undefined;
    try {
      return this.options.db
        .prepare(
          `SELECT id, project_id, active_assignment_id, item_id, mission_id,
                  status, provider_id, model_id, model_effort,
                  workspace_mode, requested_workspace_mode, worktree_path, branch_name,
                  error_category, retained_reason,
                  execution_phase, execution_telemetry_json, created_at, updated_at
           FROM scheduling_tickets WHERE id = ?`,
        )
        .get(ticketId) as TicketTelemetryRow | undefined;
    } catch {
      return undefined;
    }
  }

  private clearPendingTimer(ticketId: string): void {
    const timer = this.pendingProgressTimers.get(ticketId);
    if (timer) {
      clearTimeout(timer);
      this.pendingProgressTimers.delete(ticketId);
    }
  }

  private persistToDb(
    ticketId: string,
    telemetry: ExecutionTelemetry,
    allowReopen = false,
  ): void {
    if (!this.options.db.open) return;
    try {
      const sql =
        !allowReopen && !isTerminalExecutionPhase(telemetry.phase)
          ? `UPDATE scheduling_tickets
             SET execution_phase = ?, execution_telemetry_json = ?
             WHERE id = ?
               AND LOWER(status) NOT IN ('merged', 'stopped', 'canceled', 'cancelled', 'failed')`
          : `UPDATE scheduling_tickets
             SET execution_phase = ?, execution_telemetry_json = ?
             WHERE id = ?`;
      this.options.db
        .prepare(sql)
        .run(telemetry.phase, JSON.stringify(telemetry), ticketId);
    } catch {
      // ignore if schema lacks telemetry columns in stripped unit test DBs
    }
  }

  private emitWs(
    ticketId: string,
    telemetry: ExecutionTelemetry,
    isProgressTick: boolean,
    explicitMeta?: Partial<TicketMeta>,
  ): void {
    if (!this.options.onBroadcast) return;
    const cachedMeta = this.metaByTicket.get(ticketId);
    const projectId = explicitMeta?.projectId ?? cachedMeta?.projectId;
    if (!projectId) {
      const row = this.readTicketRow(ticketId);
      if (!row) return;
      const meta: TicketMeta = {
        projectId: row.project_id,
        assignmentId: explicitMeta?.assignmentId ?? row.active_assignment_id,
        workItemId: explicitMeta?.workItemId ?? row.item_id,
        missionId: explicitMeta?.missionId ?? row.mission_id,
      };
      this.metaByTicket.set(ticketId, meta);
      this.options.onBroadcast({
        type: "execution.telemetry",
        projectId: meta.projectId,
        ticketId,
        assignmentId: meta.assignmentId,
        workItemId: meta.workItemId,
        missionId: meta.missionId,
        telemetry,
        isProgressTick,
        ts: this.now(),
      });
      return;
    }
    const mergedMeta: TicketMeta = {
      projectId,
      assignmentId:
        explicitMeta?.assignmentId !== undefined
          ? explicitMeta.assignmentId
          : cachedMeta?.assignmentId ?? null,
      workItemId:
        explicitMeta?.workItemId !== undefined
          ? explicitMeta.workItemId
          : cachedMeta?.workItemId ?? null,
      missionId:
        explicitMeta?.missionId !== undefined
          ? explicitMeta.missionId
          : cachedMeta?.missionId ?? null,
    };
    this.metaByTicket.set(ticketId, mergedMeta);
    this.options.onBroadcast({
      type: "execution.telemetry",
      projectId: mergedMeta.projectId,
      ticketId,
      assignmentId: mergedMeta.assignmentId,
      workItemId: mergedMeta.workItemId,
      missionId: mergedMeta.missionId,
      telemetry,
      isProgressTick,
      ts: this.now(),
    });
  }

  /** Hydrates telemetry for `ticketId` from SQLite on cache miss or restart. */
  hydrateFromDb(ticketId: string): ExecutionTelemetry | null {
    const row = this.readTicketRow(ticketId);
    if (!row) return null;
    this.metaByTicket.set(ticketId, {
      projectId: row.project_id,
      assignmentId: row.active_assignment_id,
      workItemId: row.item_id,
      missionId: row.mission_id,
    });
    if (row.execution_telemetry_json) {
      try {
        const parsed = ExecutionTelemetrySchema.safeParse(
          JSON.parse(row.execution_telemetry_json),
        );
        if (parsed.success) {
          let safe = sanitizeTelemetryStrings(parsed.data);
          const terminalPhase = mapTerminalTicketStatusToPhase(row.status);
          if (terminalPhase && !isTerminalExecutionPhase(safe.phase)) {
            safe = normalizeTerminalTelemetrySnapshot(safe, terminalPhase);
          }
          this.entries.set(ticketId, safe);
          return safe;
        }
      } catch {
        // fall through to legacy synthesis
      }
    }
    const phase =
      ExecutionPhaseSchema.safeParse(row.execution_phase).data ??
      deriveExecutionPhaseFromLegacy({
        ticketStatus: row.status,
        errorCategory: row.error_category,
        retainedReason: row.retained_reason,
      });
    if (!row.execution_phase && !row.error_category && !row.retained_reason) {
      return null;
    }
    const nowMs = clampNonNegInt(this.now(), 0);
    const safeError = sanitizeBoundedText(row.retained_reason, 500);
    const errorCategory = sanitizeErrorCategory(row.error_category);
    const updatedAt = clampNonNegInt(row.updated_at || nowMs, nowMs);
    const createdAt = clampNonNegInt(row.created_at || nowMs, nowMs);
    const candidate = sanitizeTelemetryStrings({
      phase,
      phaseStartedAt: updatedAt,
      startedAt: isActivelyExecutingPhase(phase) ? updatedAt : null,
      elapsedMs: Math.max(0, updatedAt - createdAt),
      workerId: ticketId,
      workerName: null,
      assigneeDisplay: null,
      executorId: row.provider_id,
      modelId: row.model_id,
      modelEffort: row.model_effort || null,
      effectiveModelLabel: row.model_id || null,
      degradedFrom: null,
      workspaceMode: mapLegacyWorkspaceMode(
        row.requested_workspace_mode ?? row.workspace_mode,
      ),
      workspacePath: row.worktree_path,
      branchName: row.branch_name,
      checkoutProgress: null,
      lastActivityAt: null,
      lastActivitySummary: null,
      waitingReason: null,
      errorCategory,
      errorSummary: safeError,
      recoveryActions: buildRecoveryActionsForPhase(phase, errorCategory, {
        providerId: row.provider_id,
        modelId: row.model_id,
      }),
      nextRetryAt: null,
      attemptNo: 1,
      maxAttempts: null,
      updatedAt,
    });
    const parsedBuilt = ExecutionTelemetrySchema.safeParse(candidate);
    let built: ExecutionTelemetry;
    if (parsedBuilt.success) {
      built = parsedBuilt.data;
    } else {
      console.warn(
        "[execution-telemetry] hydrateFromDb schema fallback:",
        redactSensitiveText(parsedBuilt.error.message),
      );
      built = buildFallbackTelemetry(phase, updatedAt, ticketId);
    }
    this.entries.set(ticketId, built);
    return built;
  }

  getTelemetry(ticketId: string): ExecutionTelemetry | null {
    return this.entries.get(ticketId) ?? this.hydrateFromDb(ticketId);
  }

  transitionPhase(
    ticketId: string,
    phase: ExecutionPhase,
    patch: ExecutionTelemetryPatch = {},
  ): ExecutionTelemetry {
    this.clearPendingTimer(ticketId);
    const nowMs = this.now();
    const prev = this.entries.get(ticketId) ?? this.hydrateFromDb(ticketId);
    const guardNonTerminal = !patch.allowReopen && !isTerminalExecutionPhase(phase);
    const row =
      !prev || !patch.projectId || guardNonTerminal
        ? this.readTicketRow(ticketId)
        : undefined;
    if (guardNonTerminal) {
      if (prev && isTerminalExecutionPhase(prev.phase)) {
        return prev;
      }
      const dbTerminalPhase = mapTerminalTicketStatusToPhase(row?.status);
      if (dbTerminalPhase) {
        const terminalSnap = prev
          ? normalizeTerminalTelemetrySnapshot(prev, dbTerminalPhase)
          : buildFallbackTelemetry(dbTerminalPhase, row?.updated_at ?? nowMs, ticketId);
        this.entries.set(ticketId, terminalSnap);
        return terminalSnap;
      }
    }
    if (row || patch.projectId) {
      const existingMeta = this.metaByTicket.get(ticketId);
      this.metaByTicket.set(ticketId, {
        projectId: patch.projectId ?? existingMeta?.projectId ?? row!.project_id,
        assignmentId:
          patch.assignmentId !== undefined
            ? patch.assignmentId
            : existingMeta?.assignmentId ?? row?.active_assignment_id ?? null,
        workItemId:
          patch.workItemId !== undefined
            ? patch.workItemId
            : existingMeta?.workItemId ?? row?.item_id ?? null,
        missionId:
          patch.missionId !== undefined
            ? patch.missionId
            : existingMeta?.missionId ?? row?.mission_id ?? null,
      });
    }

    const phaseChanged = !prev || prev.phase !== phase;
    const isFreshStart =
      phase === "checking_environment" ||
      phase === "verifying_auth" ||
      phase === "analyzing_scope";
    const clearStaleError =
      isActivelyExecutingPhase(phase) || phase === "completed" || phase === "canceled";

    const startedAt =
      prev?.startedAt ??
      (isActivelyExecutingPhase(phase) ? nowMs : null);
    const phaseStartedAt = phaseChanged ? nowMs : prev?.phaseStartedAt ?? nowMs;
    const elapsedMs = startedAt !== null ? Math.max(0, nowMs - startedAt) : 0;

    const effectiveErrorCategory =
      patch.errorCategory !== undefined
        ? patch.errorCategory
        : clearStaleError
          ? null
          : prev?.errorCategory ?? null;
    const effectiveErrorSummary =
      patch.errorSummary !== undefined
        ? patch.errorSummary
        : clearStaleError
          ? null
          : prev?.errorSummary ?? null;
    const effectiveProviderId =
      patch.executorId !== undefined
        ? patch.executorId
        : prev?.executorId ?? row?.provider_id ?? null;
    const effectiveModelId =
      patch.modelId !== undefined
        ? patch.modelId
        : prev?.modelId ?? row?.model_id ?? null;
    const recoveryActions =
      patch.recoveryActions !== undefined
        ? patch.recoveryActions
        : clearStaleError
          ? []
          : buildRecoveryActionsForPhase(phase, effectiveErrorCategory, {
              providerId: effectiveProviderId,
              modelId: effectiveModelId,
            });

    const candidateRaw: ExecutionTelemetry = sanitizeTelemetryStrings({
      phase,
      phaseStartedAt,
      startedAt,
      elapsedMs,
      workerId: patch.workerId !== undefined ? patch.workerId : prev?.workerId ?? ticketId,
      workerName: patch.workerName !== undefined ? patch.workerName : prev?.workerName ?? null,
      assigneeDisplay:
        patch.assigneeDisplay !== undefined
          ? patch.assigneeDisplay
          : prev?.assigneeDisplay ?? null,
      executorId: effectiveProviderId,
      modelId: effectiveModelId,
      modelEffort:
        patch.modelEffort !== undefined
          ? patch.modelEffort
          : prev?.modelEffort ?? row?.model_effort ?? null,
      effectiveModelLabel:
        patch.effectiveModelLabel !== undefined
          ? patch.effectiveModelLabel
          : effectiveModelId ?? prev?.effectiveModelLabel ?? null,
      degradedFrom:
        patch.degradedFrom !== undefined
          ? patch.degradedFrom
          : prev?.degradedFrom ?? null,
      workspaceMode:
        patch.workspaceMode !== undefined
          ? patch.workspaceMode
          : prev?.workspaceMode ??
            mapLegacyWorkspaceMode(row?.requested_workspace_mode ?? row?.workspace_mode),
      workspacePath:
        patch.workspacePath !== undefined
          ? patch.workspacePath
          : prev?.workspacePath ?? row?.worktree_path ?? null,
      branchName:
        patch.branchName !== undefined
          ? patch.branchName
          : prev?.branchName ?? row?.branch_name ?? null,
      checkoutProgress:
        patch.checkoutProgress !== undefined
          ? patch.checkoutProgress
          : isFreshStart
            ? null
            : prev?.checkoutProgress ?? null,
      lastActivityAt:
        patch.lastActivityAt !== undefined
          ? patch.lastActivityAt
          : prev?.lastActivityAt ?? nowMs,
      lastActivitySummary:
        patch.lastActivitySummary !== undefined
          ? patch.lastActivitySummary
          : EXECUTION_PHASE_META[phase].labelZh,
      waitingReason:
        patch.waitingReason !== undefined
          ? patch.waitingReason
          : clearStaleError
            ? null
            : prev?.waitingReason ?? null,
      errorCategory: effectiveErrorCategory,
      errorSummary: effectiveErrorSummary,
      recoveryActions,
      nextRetryAt:
        patch.nextRetryAt !== undefined
          ? patch.nextRetryAt
          : clearStaleError || isTerminalExecutionPhase(phase)
            ? null
            : prev?.nextRetryAt ?? null,
      attemptNo: patch.attemptNo ?? prev?.attemptNo ?? 1,
      maxAttempts:
        patch.maxAttempts !== undefined ? patch.maxAttempts : prev?.maxAttempts ?? null,
      updatedAt: nowMs,
    });

    const parsedNext = ExecutionTelemetrySchema.safeParse(candidateRaw);
    let sanitized: ExecutionTelemetry;
    if (parsedNext.success) {
      sanitized = parsedNext.data;
    } else {
      console.warn(
        "[execution-telemetry] transitionPhase schema fallback:",
        redactSensitiveText(parsedNext.error.message),
      );
      sanitized = buildFallbackTelemetry(phase, nowMs, ticketId);
    }
    const unchangedCoreState =
      Boolean(prev) &&
      prev!.phase === sanitized.phase &&
      (prev!.waitingReason ?? null) === (sanitized.waitingReason ?? null) &&
      (prev!.errorCategory ?? null) === (sanitized.errorCategory ?? null) &&
      !patch.forceBroadcast;
    this.entries.set(ticketId, sanitized);
    if (!unchangedCoreState) {
      this.persistToDb(ticketId, sanitized, Boolean(patch.allowReopen));
      this.emitWs(ticketId, sanitized, false, {
        projectId: patch.projectId,
        assignmentId: patch.assignmentId,
        workItemId: patch.workItemId,
        missionId: patch.missionId,
      });
    }
    return sanitized;
  }

  updateProgress(
    ticketId: string,
    patch: ExecutionTelemetryProgressPatch,
  ): ExecutionTelemetry {
    const existing = this.entries.get(ticketId) ?? this.hydrateFromDb(ticketId);
    if (existing && isTerminalExecutionPhase(existing.phase)) {
      this.clearPendingTimer(ticketId);
      return existing;
    }
    const dbRow = this.readTicketRow(ticketId);
    if (dbRow && TERMINAL_TICKET_STATUSES.has(dbRow.status.trim().toLowerCase())) {
      const dbTerminalPhase = mapTerminalTicketStatusToPhase(dbRow.status)!;
      const terminalSnap = existing
        ? normalizeTerminalTelemetrySnapshot(existing, dbTerminalPhase)
        : buildFallbackTelemetry(dbTerminalPhase, dbRow.updated_at || this.now(), ticketId);
      this.clearPendingTimer(ticketId);
      this.entries.set(ticketId, terminalSnap);
      return terminalSnap;
    }
    if (patch.phase && (!existing || existing.phase !== patch.phase)) {
      return this.transitionPhase(ticketId, patch.phase, {
        projectId: patch.projectId,
        assignmentId: patch.assignmentId,
        workItemId: patch.workItemId,
        missionId: patch.missionId,
        checkoutProgress: patch.checkoutProgress,
        lastActivityAt: patch.lastActivityAt,
        lastActivitySummary: patch.lastActivitySummary,
      });
    }

    const nowMs = this.now();
    const base =
      existing ??
      this.transitionPhase(ticketId, patch.phase ?? "executing", {
        projectId: patch.projectId,
        assignmentId: patch.assignmentId,
        workItemId: patch.workItemId,
        missionId: patch.missionId,
      });
    const updatedCandidate = sanitizeTelemetryStrings({
      ...base,
      checkoutProgress:
        patch.checkoutProgress !== undefined
          ? patch.checkoutProgress
          : base.checkoutProgress,
      lastActivityAt:
        patch.lastActivityAt !== undefined ? patch.lastActivityAt : nowMs,
      lastActivitySummary:
        patch.lastActivitySummary !== undefined
          ? patch.lastActivitySummary
          : base.lastActivitySummary,
      elapsedMs:
        base.startedAt !== null ? Math.max(0, nowMs - base.startedAt) : base.elapsedMs,
      updatedAt: nowMs,
    });
    const parsedUpdated = ExecutionTelemetrySchema.safeParse(updatedCandidate);
    let updated: ExecutionTelemetry;
    if (parsedUpdated.success) {
      updated = parsedUpdated.data;
    } else {
      console.warn(
        "[execution-telemetry] updateProgress schema fallback:",
        redactSensitiveText(parsedUpdated.error.message),
      );
      updated = base;
    }
    this.entries.set(ticketId, updated);

    const lastEmit = this.lastProgressEmitAt.get(ticketId) ?? 0;
    const elapsedSinceEmit = nowMs - lastEmit;
    if (this.progressThrottleMs === 0 || elapsedSinceEmit >= this.progressThrottleMs) {
      this.clearPendingTimer(ticketId);
      this.lastProgressEmitAt.set(ticketId, nowMs);
      this.emitWs(ticketId, updated, true, {
        projectId: patch.projectId,
        assignmentId: patch.assignmentId,
        workItemId: patch.workItemId,
        missionId: patch.missionId,
      });
    } else if (!this.pendingProgressTimers.has(ticketId)) {
      const waitMs = Math.max(10, this.progressThrottleMs - elapsedSinceEmit);
      const timer = setTimeout(() => {
        this.pendingProgressTimers.delete(ticketId);
        const latest = this.entries.get(ticketId);
        if (!latest || isTerminalExecutionPhase(latest.phase)) return;
        this.lastProgressEmitAt.set(ticketId, this.now());
        this.emitWs(ticketId, latest, true, {
          projectId: patch.projectId,
          assignmentId: patch.assignmentId,
          workItemId: patch.workItemId,
          missionId: patch.missionId,
        });
      }, waitMs);
      timer.unref?.();
      this.pendingProgressTimers.set(ticketId, timer);
    }

    return updated;
  }

  clear(ticketId: string): void {
    this.clearPendingTimer(ticketId);
    this.entries.delete(ticketId);
    this.metaByTicket.delete(ticketId);
    this.lastProgressEmitAt.delete(ticketId);
  }

  close(): void {
    for (const timer of this.pendingProgressTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingProgressTimers.clear();
  }
}
