import type { WorkerLiveActivity, WorkerLivePhase } from "./types.js";

export type ToolLoopKind =
  | "identical_tool_failure"
  | "file_edit_thrash"
  | "prolonged_no_progress";

export interface ToolLoopWarning {
  kind: ToolLoopKind;
  toolTitle: string;
  streak: number;
  fingerprint: string;
  targetFile?: string;
}

export interface ActivityUpdateResult {
  activity: WorkerLiveActivity;
  changed: boolean;
  loopDetected?: ToolLoopWarning;
}

interface InternalTrackerState extends WorkerLiveActivity {
  lastFailureFingerprint: string | null;
  loopWarningIssued: boolean;
  pendingEditedFile: string | null;
  fileThrashCounts: Map<string, number>;
  thrashWarnedFiles: Set<string>;
  lastProgressAdvanceAt: number;
  prolongedWarningIssued: boolean;
}

export interface WorkerActivityTrackerOptions {
  loopThreshold?: number;
}

function extractRawUpdate(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  if (obj.update && typeof obj.update === "object") {
    return obj.update as Record<string, unknown>;
  }
  return obj;
}

function stripWorktreePrefix(rawPath: string): string {
  const clean = rawPath.trim().replace(/\\/g, "/");
  const wtMatch = /^.*?\/\.gamestudio\/worktrees\/[^/]+\/(.+)$/.exec(clean);
  if (wtMatch?.[1]) return wtMatch[1];
  return clean;
}

function extractTargetFromRawInput(rawUpdate: Record<string, unknown>): string {
  const rawInput = rawUpdate.rawInput;
  if (rawInput && typeof rawInput === "object") {
    const inp = rawInput as Record<string, unknown>;
    const pathKeys = ["Path", "path", "filePath", "file_path", "targetPath", "TargetFile"];
    for (const key of pathKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return stripWorktreePrefix(val);
      }
    }
    const cmdKeys = ["CommandLine", "commandLine", "command", "cmd", "script"];
    for (const key of cmdKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().replace(/\s+/g, " ").slice(0, 72);
      }
    }
    const searchKeys = ["pattern", "Pattern", "query", "Query"];
    for (const key of searchKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().slice(0, 60);
      }
    }
  }
  if (Array.isArray(rawUpdate.locations) && rawUpdate.locations.length > 0) {
    const first = rawUpdate.locations[0] as { path?: unknown } | undefined;
    if (first && typeof first.path === "string" && first.path.trim()) {
      return stripWorktreePrefix(first.path);
    }
  }
  return "";
}

function extractToolTitle(
  rawUpdate: Record<string, unknown>,
  fallbackText?: string,
): string {
  const target = extractTargetFromRawInput(rawUpdate);
  const rawTitle =
    typeof rawUpdate.title === "string" && rawUpdate.title.trim()
      ? rawUpdate.title.trim()
      : typeof rawUpdate.name === "string" && rawUpdate.name.trim()
        ? rawUpdate.name.trim()
        : typeof rawUpdate.kind === "string" && rawUpdate.kind.trim()
          ? rawUpdate.kind.trim()
          : (fallbackText ?? "").trim();
  const normalizedRawTitle = rawTitle.replace(/\s+/g, " ").trim();
  if (normalizedRawTitle && target && !normalizedRawTitle.includes(target)) {
    const strippedTarget = target.includes("/") ? target.split("/").pop() || target : target;
    if (!normalizedRawTitle.includes(strippedTarget)) {
      return `${normalizedRawTitle} ${target}`.slice(0, 96);
    }
  }
  return normalizedRawTitle.slice(0, 200);
}

function extractErrorSnippet(rawUpdate: Record<string, unknown>): string {
  const candidates = [rawUpdate.rawOutput, rawUpdate.error, rawUpdate.content];
  for (const cand of candidates) {
    if (typeof cand === "string" && cand.trim()) {
      return cand.trim();
    }
    if (cand && typeof cand === "object") {
      try {
        return JSON.stringify(cand);
      } catch {
        // Ignore circular objects
      }
    }
  }
  return "";
}

/** Builds a normalized deterministic fingerprint for consecutive identical tool failures. */
export function buildToolFailureFingerprint(
  toolTitle: string,
  errorSnippet: string,
): string {
  const normTitle = toolTitle.trim().toLowerCase().replace(/\s+/g, " ");
  const normErr = errorSnippet
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .slice(0, 160);
  return `${normTitle}::${normErr}`;
}

function toPublicActivity(state: InternalTrackerState): WorkerLiveActivity {
  return {
    phase: state.phase,
    currentToolTitle: state.currentToolTitle,
    lastEventAt: state.lastEventAt,
    phaseStartedAt: state.phaseStartedAt,
    toolCallCount: state.toolCallCount,
    consecutiveFailureStreak: state.consecutiveFailureStreak,
  };
}

/**
 * Tracks real-time ACP protocol execution phases for running Workers and detects
 * exact consecutive identical tool-failure loops without timer-based killing.
 */
export class WorkerActivityTracker {
  private readonly loopThreshold: number;
  private readonly entries = new Map<string, InternalTrackerState>();

  constructor(options: WorkerActivityTrackerOptions = {}) {
    this.loopThreshold = Math.max(2, options.loopThreshold ?? 5);
  }

  start(ticketId: string, now = Date.now()): WorkerLiveActivity {
    const state: InternalTrackerState = {
      phase: "initializing",
      currentToolTitle: null,
      lastEventAt: now,
      phaseStartedAt: now,
      toolCallCount: 0,
      consecutiveFailureStreak: 0,
      lastFailureFingerprint: null,
      loopWarningIssued: false,
      pendingEditedFile: null,
      fileThrashCounts: new Map(),
      thrashWarnedFiles: new Set(),
      lastProgressAdvanceAt: now,
      prolongedWarningIssued: false,
    };
    this.entries.set(ticketId, state);
    return toPublicActivity(state);
  }

  onEvent(
    ticketId: string,
    ev: { type: string; text?: string; raw?: unknown },
    now = Date.now(),
  ): ActivityUpdateResult {
    let state = this.entries.get(ticketId);
    if (!state) {
      this.start(ticketId, now);
      state = this.entries.get(ticketId)!;
    }

    const prevPhase = state.phase;
    const prevTool = state.currentToolTitle;
    state.lastEventAt = now;

    let loopDetected: ToolLoopWarning | undefined;

    const setPhase = (phase: WorkerLivePhase, toolTitle: string | null) => {
      if (state!.phase !== phase || state!.currentToolTitle !== toolTitle) {
        state!.phase = phase;
        state!.currentToolTitle = toolTitle;
        state!.phaseStartedAt = now;
      }
    };

    // Preserve waiting_human phase across trailing text/thought chunks emitted after blocked report
    if (
      state.phase === "waiting_human" &&
      (ev.type === "agent_message_chunk" || ev.type === "agent_thought_chunk")
    ) {
      return {
        activity: toPublicActivity(state),
        changed: false,
      };
    }

    if (ev.type === "agent_thought_chunk") {
      setPhase("thinking", null);
    } else if (ev.type === "agent_message_chunk") {
      setPhase("responding", null);
    } else if (ev.type === "tool_call") {
      const rawUpdate = extractRawUpdate(ev.raw);
      const title = extractToolTitle(rawUpdate, ev.text) || "tool";
      const kind = typeof rawUpdate.kind === "string" ? rawUpdate.kind.toLowerCase() : "";
      const target = extractTargetFromRawInput(rawUpdate);
      if (
        target &&
        (kind === "edit" ||
          kind === "write" ||
          /\b(edit|write|apply_edits)\b/i.test(title))
      ) {
        state.pendingEditedFile = target;
      }
      const status =
        typeof rawUpdate.status === "string" ? rawUpdate.status.toLowerCase() : "";
      state.toolCallCount += 1;
      if (status === "completed") {
        state.consecutiveFailureStreak = 0;
        state.lastFailureFingerprint = null;
        state.lastProgressAdvanceAt = now;
        state.prolongedWarningIssued = false;
        setPhase("thinking", null);
      } else {
        setPhase("tool_running", title);
      }
    } else if (ev.type === "tool_call_update") {
      const rawUpdate = extractRawUpdate(ev.raw);
      const title = extractToolTitle(rawUpdate, ev.text) || state.currentToolTitle || "tool";
      const status =
        typeof rawUpdate.status === "string" ? rawUpdate.status.toLowerCase() : "";

      if (status === "failed" || status === "error") {
        const errSnippet = extractErrorSnippet(rawUpdate);
        const fp = buildToolFailureFingerprint(title, errSnippet);
        if (state.lastFailureFingerprint === fp) {
          state.consecutiveFailureStreak += 1;
        } else {
          state.lastFailureFingerprint = fp;
          state.consecutiveFailureStreak = 1;
          state.loopWarningIssued = false;
        }
        setPhase("thinking", null);
        if (
          state.consecutiveFailureStreak >= this.loopThreshold &&
          !state.loopWarningIssued
        ) {
          state.loopWarningIssued = true;
          loopDetected = {
            kind: "identical_tool_failure",
            toolTitle: title,
            streak: state.consecutiveFailureStreak,
            fingerprint: fp,
          };
        } else if (state.pendingEditedFile) {
          const editedFile = state.pendingEditedFile;
          state.pendingEditedFile = null;
          const nextCount = (state.fileThrashCounts.get(editedFile) ?? 0) + 1;
          state.fileThrashCounts.set(editedFile, nextCount);
          const thrashThreshold = Math.max(4, this.loopThreshold);
          if (nextCount >= thrashThreshold && !state.thrashWarnedFiles.has(editedFile)) {
            state.thrashWarnedFiles.add(editedFile);
            loopDetected = {
              kind: "file_edit_thrash",
              toolTitle: title,
              streak: nextCount,
              fingerprint: `thrash::${editedFile.toLowerCase()}`,
              targetFile: editedFile,
            };
          }
        }
      } else if (status === "completed") {
        state.consecutiveFailureStreak = 0;
        state.lastFailureFingerprint = null;
        state.loopWarningIssued = false;
        state.lastProgressAdvanceAt = now;
        state.prolongedWarningIssued = false;
        setPhase("thinking", null);
      } else {
        setPhase("tool_running", title);
      }
    }

    const changed = prevPhase !== state.phase || prevTool !== state.currentToolTitle;
    return {
      activity: toPublicActivity(state),
      changed,
      loopDetected,
    };
  }

  onWaitingHuman(ticketId: string, now = Date.now()): void {
    const state = this.entries.get(ticketId);
    if (!state) return;
    state.lastEventAt = now;
    state.phase = "waiting_human";
    state.currentToolTitle = null;
    state.phaseStartedAt = now;
    state.consecutiveFailureStreak = 0;
    state.lastFailureFingerprint = null;
    state.loopWarningIssued = false;
  }

  /** Sets stage-level activity (e.g. L0/L1 merge & gate progress) while preserving accumulated toolCount. */
  setStageActivity(
    ticketId: string,
    phase: WorkerLivePhase,
    currentToolTitle: string | null,
    now = Date.now(),
  ): WorkerLiveActivity {
    let state = this.entries.get(ticketId);
    if (!state) {
      this.start(ticketId, now);
      state = this.entries.get(ticketId)!;
    }
    state.lastEventAt = now;
    if (state.phase !== phase || state.currentToolTitle !== currentToolTitle) {
      state.phase = phase;
      state.currentToolTitle = currentToolTitle;
      state.phaseStartedAt = now;
    }
    state.consecutiveFailureStreak = 0;
    state.lastFailureFingerprint = null;
    state.loopWarningIssued = false;
    return toPublicActivity(state);
  }

  checkStallProgress(
    ticketId: string,
    now = Date.now(),
    thresholdMs = 30 * 60_000,
  ): ToolLoopWarning | null {
    const state = this.entries.get(ticketId);
    if (!state || state.phase === "waiting_human" || state.prolongedWarningIssued) {
      return null;
    }
    if (now - state.lastProgressAdvanceAt >= thresholdMs) {
      state.prolongedWarningIssued = true;
      return {
        kind: "prolonged_no_progress",
        toolTitle: state.currentToolTitle ?? state.phase,
        streak: state.consecutiveFailureStreak,
        fingerprint: `stall::${ticketId}`,
      };
    }
    return null;
  }

  listTrackedTicketIds(): string[] {
    return Array.from(this.entries.keys());
  }

  checkAllStallProgress(
    now = Date.now(),
    thresholdMs = 30 * 60_000,
  ): Array<{ ticketId: string; warning: ToolLoopWarning }> {
    const out: Array<{ ticketId: string; warning: ToolLoopWarning }> = [];
    for (const ticketId of this.entries.keys()) {
      const warning = this.checkStallProgress(ticketId, now, thresholdMs);
      if (warning) {
        out.push({ ticketId, warning });
      }
    }
    return out;
  }

  /**
   * Detects strictly silent hung Workers (no ACP event at all for >= hardThresholdMs).
   * Never fires for Workers waiting on human input or still emitting streaming updates.
   */
  checkHardStall(
    ticketId: string,
    now = Date.now(),
    hardThresholdMs = 60 * 60_000,
  ): {
    stalled: true;
    silentMs: number;
    noProgressMs: number;
    phase: WorkerLivePhase;
    currentToolTitle: string | null;
  } | null {
    const state = this.entries.get(ticketId);
    if (!state || state.phase === "waiting_human") {
      return null;
    }
    const silentMs = now - state.lastEventAt;
    if (silentMs >= hardThresholdMs) {
      return {
        stalled: true,
        silentMs,
        noProgressMs: now - state.lastProgressAdvanceAt,
        phase: state.phase,
        currentToolTitle: state.currentToolTitle,
      };
    }
    return null;
  }

  get(ticketId: string): WorkerLiveActivity | null {
    const state = this.entries.get(ticketId);
    return state ? toPublicActivity(state) : null;
  }

  clear(ticketId: string): void {
    this.entries.delete(ticketId);
  }
}
