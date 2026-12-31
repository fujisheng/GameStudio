import type {
  WorkerLiveActivity,
  WorkerStreamEntry,
} from "./api";
import type { StudioIconName } from "../components/icons";

export type ToolCallCategory =
  | "read"
  | "edit"
  | "execute"
  | "search"
  | "collab"
  | "other";

export interface DescribedToolCall {
  category: ToolCallCategory;
  icon: StudioIconName;
  verb: string;
  target: string;
  fullTarget: string;
  status: "running" | "completed" | "failed";
  durationLabel: string | null;
  cleanedOutput: string | null;
}

export interface WorkerStreamPresentationOptions {
  jobStatus?: string | null;
}

const TERMINAL_WORKER_JOB_STATUSES = new Set([
  "done",
  "completed",
  "merged",
  "failed",
  "stopped",
  "cancelled",
  "blocked",
]);

const REOPENABLE_WORKER_STATUSES = new Set([
  ...TERMINAL_WORKER_JOB_STATUSES,
  "merge_blocked",
]);

const READONLY_WORKER_STATUSES = new Set([
  "merging",
  "ready_to_merge",
  "not_found",
]);

export function isTerminalWorkerJobStatus(status?: string | null): boolean {
  if (!status) return false;
  return TERMINAL_WORKER_JOB_STATUSES.has(status.trim().toLowerCase());
}

export function isReopenableWorkerStatus(status?: string | null): boolean {
  if (!status) return false;
  return REOPENABLE_WORKER_STATUSES.has(status.trim().toLowerCase());
}

export function isReadonlyWorkerStatus(status?: string | null): boolean {
  if (!status) return false;
  return READONLY_WORKER_STATUSES.has(status.trim().toLowerCase());
}

export type ProcessRunPresentation =
  | "grouped"
  | "single_tool"
  | "single_thinking"
  | "live_only";

export interface ProcessRunSummary {
  totalSteps: number;
  toolCount: number;
  thinkingCount: number;
  completedCount: number;
  runningCount: number;
  failedCount: number;
  totalDurationMs: number;
  durationLabel: string | null;
  categoryCounts: Partial<Record<ToolCallCategory, number>>;
  headline: string;
  detailLine: string;
  hasIssues: boolean;
  isLive: boolean;
}

export type WorkerStreamRenderBlock =
  | { type: "origin_prompt"; entry: WorkerStreamEntry }
  | { type: "user_message"; entry: WorkerStreamEntry }
  | { type: "assistant_message"; entry: WorkerStreamEntry }
  | {
      type: "process_run";
      id: string;
      presentation: ProcessRunPresentation;
      entries: WorkerStreamEntry[];
      priorEntries: WorkerStreamEntry[];
      runningEntries: WorkerStreamEntry[];
      failedEntries: WorkerStreamEntry[];
      liveThinkingEntry: WorkerStreamEntry | null;
      summary: ProcessRunSummary;
    }
  | { type: "progress_report"; entry: WorkerStreamEntry }
  | { type: "system_event"; entry: WorkerStreamEntry };

export const DEFAULT_EXPANDED_PROCESS_TAIL = 12;

export interface SlicedProcessEntries {
  visibleEntries: WorkerStreamEntry[];
  hiddenEarlierCount: number;
}

export interface WorkerSessionMetrics {
  totalToolCalls: number;
  totalThoughts: number;
  failedToolCalls: number;
  planProgress: { done: number; total: number } | null;
}

export function stripWorktreePrefix(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, "/");
  const match = /^.*?\/\.gamestudio\/worktrees\/[^/]+\/(.+)$/.exec(normalized);
  if (match?.[1]) return match[1];
  return normalized;
}

export function formatToolDurationMs(ms?: number | null): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return null;
  }
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

export function cleanToolOutputText(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const unwrapped = unwrapJsonContent(parsed);
      if (unwrapped) {
        return unwrapped.trim();
      }
    } catch {
      // Plain text starting with '[' (e.g. [stderr]) falls through naturally
    }
  }
  return trimmed;
}

function unwrapJsonContent(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const clean = value.trim();
    return clean || null;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => unwrapJsonContent(item))
      .filter((x): x is string => Boolean(x));
    return parts.length > 0 ? parts.join("\n") : null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      const inner = unwrapJsonContent(obj.content);
      if (inner) return inner;
    }
    if (obj.content && typeof obj.content === "object") {
      const inner = unwrapJsonContent(obj.content);
      if (inner) return inner;
    }
    if (typeof obj.text === "string" && obj.text.trim()) {
      return obj.text.trim();
    }
    if (typeof obj.stdout === "string" || typeof obj.stderr === "string") {
      const out = typeof obj.stdout === "string" ? obj.stdout.trim() : "";
      const err = typeof obj.stderr === "string" ? obj.stderr.trim() : "";
      const joined = [out, err ? `[stderr] ${err}` : ""].filter(Boolean).join("\n");
      if (joined) return joined;
    }
    if (typeof obj.output === "string" && obj.output.trim()) {
      return obj.output.trim();
    }
    if (typeof obj.message === "string" && obj.message.trim()) {
      return obj.message.trim();
    }
  }
  return null;
}

export function stripLeadingNoiseEnvVars(raw: string): string {
  let text = raw.trim();
  if (!text) return text;
  // Strip optional leading "Run " display prefix
  text = text.replace(/^Run\s+/i, "").trim();
  // Unwrap simple shell wrappers like `bash -lc '...'` or `sh -c "..."`
  const shellWrapMatch = /^(?:\/bin\/)?(?:ba|z)?sh\s+-[a-z]*c\s+([\s\S]+)$/i.exec(text);
  if (shellWrapMatch?.[1]) {
    let inner = shellWrapMatch[1].trim();
    if (
      (inner.startsWith("'") && inner.endsWith("'")) ||
      (inner.startsWith('"') && inner.endsWith('"'))
    ) {
      inner = inner.slice(1, -1).trim();
    }
    text = inner;
  }
  // Iteratively strip leading `env` and KEY=VALUE (including empty KEY=) assignments
  for (let i = 0; i < 16; i += 1) {
    const next = text
      .replace(/^env\s+/i, "")
      .replace(/^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)\s+/, "")
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

const TOOL_CATEGORY_LABELS: Record<ToolCallCategory, string> = {
  read: "读取",
  edit: "编辑",
  execute: "执行",
  search: "检索",
  collab: "协作",
  other: "操作",
};

const TOOL_CATEGORY_ORDER: readonly ToolCallCategory[] = [
  "read",
  "edit",
  "execute",
  "search",
  "collab",
  "other",
];

function inferGsWorkerToolCategory(
  lowerTitle: string,
): { category: ToolCallCategory; icon: StudioIconName; verb: string } | null {
  const match = /(?:mcp_)?gs-worker[_\s.:/-]+([a-z0-9_]+)/i.exec(lowerTitle);
  const subName = match?.[1] ?? "";
  if (subName) {
    if (/^workspace_(?:read|list)(?:_|$)/.test(subName)) {
      return { category: "read", icon: "file-text", verb: "读取" };
    }
    if (/^workspace_search(?:_|$)/.test(subName)) {
      return { category: "search", icon: "search", verb: "检索" };
    }
    if (/^workspace_(?:edit|write|patch|delete|create)(?:_|$)/.test(subName)) {
      return { category: "edit", icon: "edit", verb: "编辑" };
    }
    if (/^workspace_(?:expand|git|run|exec|shell|command|test|build)(?:_|$)/.test(subName)) {
      return { category: "execute", icon: "terminal", verb: "执行" };
    }
    if (subName === "worker_report") {
      return { category: "collab", icon: "users", verb: "汇报" };
    }
    if (subName === "worker_request_merge") {
      return { category: "collab", icon: "users", verb: "合入" };
    }
    if (
      subName === "worker_consult" ||
      subName === "worker_delegate" ||
      subName === "worker_handback" ||
      subName === "worker_check_inputs" ||
      subName === "worker_read_context"
    ) {
      return { category: "collab", icon: "users", verb: "协作" };
    }
    // Unknown gs-worker tool falls through to generic action matching
  }

  if (lowerTitle.includes("worker_report")) {
    return { category: "collab", icon: "users", verb: "汇报" };
  }
  if (lowerTitle.includes("worker_request_merge")) {
    return { category: "collab", icon: "users", verb: "合入" };
  }
  if (
    lowerTitle.includes("worker_check_inputs") ||
    lowerTitle.includes("worker_consult") ||
    lowerTitle.includes("worker_delegate") ||
    lowerTitle.includes("worker_handback") ||
    lowerTitle.includes("worker_read_context")
  ) {
    return { category: "collab", icon: "users", verb: "协作" };
  }
  return null;
}

function inferToolCategory(
  rawTitle: string,
  rawKind: string,
): { category: ToolCallCategory; icon: StudioIconName; verb: string } {
  const titleLower = rawTitle.toLowerCase().trim();
  const strippedLower = stripLeadingNoiseEnvVars(rawTitle).toLowerCase();
  const kindLower = rawKind.toLowerCase().trim();

  const gsWorkerMatch = inferGsWorkerToolCategory(titleLower);
  if (gsWorkerMatch) {
    return gsWorkerMatch;
  }

  // Match explicit file-read/list/outline tools BEFORE shell command checks
  // so `read_file vitest.config.ts` stays `read`.
  if (
    kindLower === "read" ||
    /^(?:read_file|view_file|view_code_item|view_file_outline|list_dir|quick_outline|read_slices|cat|head|tail)\b/.test(
      titleLower,
    )
  ) {
    return { category: "read", icon: "file-text", verb: "读取" };
  }

  if (
    kindLower === "edit" ||
    kindLower === "write" ||
    /^(?:edit_file|write_file|apply_edits|replace_file_content|multi_replace_file_content|patch_file|create_file|delete_file)\b/.test(
      titleLower,
    )
  ) {
    return { category: "edit", icon: "edit", verb: "编辑" };
  }

  if (
    kindLower === "search" ||
    /^(?:batch_search|grep_search|grep|glob|find_by_name|search_code|search)\b/.test(
      titleLower,
    )
  ) {
    return { category: "search", icon: "search", verb: "检索" };
  }

  // Match shell / test / build / git commands BEFORE loose `\bread\b` / `\bsearch\b` patterns
  // so `npx vitest run read-helper.test.ts` stays `execute`.
  if (
    kindLower === "execute" ||
    kindLower === "bash" ||
    /^(?:run_command|run_checks|bash|sh|zsh|terminal|command|exec|vitest|npm|npx|pnpm|yarn|pytest|jest|tsc|node|python3?|cargo|go|git|curl|make|ls|mkdir|cp|mv|rm)\b/.test(
      strippedLower,
    ) ||
    /\b(?:vitest|npm\s+(?:test|run)|npx\s+vitest|pytest|jest|\btsc\b)\b/.test(
      strippedLower,
    )
  ) {
    return { category: "execute", icon: "terminal", verb: "执行" };
  }

  if (
    /\b(read_file|view_file|read|view|list_dir|outline|quick_outline|read_slices)\b/.test(
      titleLower,
    )
  ) {
    return { category: "read", icon: "file-text", verb: "读取" };
  }

  if (
    /\b(edit_file|write_file|apply_edits|replace_file_content|edit|write|patch|create|delete)\b/.test(
      titleLower,
    )
  ) {
    return { category: "edit", icon: "edit", verb: "编辑" };
  }

  if (/\b(batch_search|grep|glob|find|search|find_by_name)\b/.test(titleLower)) {
    return { category: "search", icon: "search", verb: "检索" };
  }

  if (
    /\b(run_command|run_checks|bash|shell|terminal|command|exec|test|vitest|npm)\b/.test(
      titleLower,
    )
  ) {
    return { category: "execute", icon: "terminal", verb: "执行" };
  }

  return { category: "other", icon: "wrench", verb: "工具" };
}

const LEADING_TOOL_VERB_RE =
  /^(?:read_file|edit_file|write_file|run_command|run_checks|batch_search|mcp_gs-worker_\w+|read|edit|write|bash|编辑|读取|检索|执行|写入)\s+(.+)$/i;

function stripLeadingToolVerbPrefix(text: string): string {
  const match = LEADING_TOOL_VERB_RE.exec(text);
  return match?.[1]?.trim() ? match[1].trim() : text;
}

function cleanToolTitleTarget(
  rawTitle: string,
  explicitSummary?: string | null,
): string {
  if (explicitSummary?.trim()) {
    return stripLeadingNoiseEnvVars(stripWorktreePrefix(explicitSummary));
  }
  const strippedLegacy = rawTitle
    .replace(/^\[(?:tool_call|tool_call_update):[^\]]+\]\s*/i, "")
    .trim();
  const normalized = stripWorktreePrefix(strippedLegacy || rawTitle);
  return stripLeadingNoiseEnvVars(stripLeadingToolVerbPrefix(normalized));
}

export function describeToolCall(
  entry: WorkerStreamEntry,
  options?: WorkerStreamPresentationOptions,
): DescribedToolCall {
  const rawTitle = entry.toolTitle || entry.body || "tool";
  const rawKind = entry.toolKind || "";
  const { category, icon, verb } = inferToolCategory(rawTitle, rawKind);
  const fullTarget = cleanToolTitleTarget(rawTitle, entry.toolInputSummary);
  const rawStatus = entry.toolStatus ?? "completed";
  let status = rawStatus;
  if (rawStatus === "running" && isTerminalWorkerJobStatus(options?.jobStatus)) {
    const normalizedJob = options?.jobStatus?.trim().toLowerCase() ?? "";
    const succeeded =
      normalizedJob === "done" ||
      normalizedJob === "completed" ||
      normalizedJob === "merged";
    const titleLower = rawTitle.toLowerCase();
    const isFinalReport =
      titleLower.includes("worker_report") ||
      titleLower.includes("worker_request_merge");
    status = succeeded || isFinalReport ? "completed" : "failed";
  }
  return {
    category,
    icon,
    verb,
    target: fullTarget,
    fullTarget,
    status,
    durationLabel: formatToolDurationMs(entry.toolDurationMs),
    cleanedOutput: cleanToolOutputText(entry.toolOutputPreview),
  };
}

export function extractThinkingPreview(
  body: string,
  streaming = false,
): string {
  const lines = body
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^[-*#>\s]+/, "")
        .replace(/`([^`]+)`/g, "$1")
        .trim(),
    )
    .filter(Boolean);
  if (lines.length === 0) {
    return streaming ? "正在推导下一步…" : "思考过程";
  }
  const chosen = streaming ? lines[lines.length - 1]! : lines[0]!;
  return chosen.length > 96 ? `${chosen.slice(0, 95)}…` : chosen;
}

export function formatLiveActivityHeadline(
  activity: WorkerLiveActivity | null | undefined,
): string | null {
  if (!activity) return null;
  switch (activity.phase) {
    case "tool_running": {
      const rawTool = activity.currentToolTitle?.trim();
      if (!rawTool || rawTool === "tool") return "正在调用工具";
      const clean = stripWorktreePrefix(rawTool);
      const { verb } = inferToolCategory(clean, "");
      const target = stripLeadingNoiseEnvVars(stripLeadingToolVerbPrefix(clean));
      if (target !== clean) {
        return `正在${verb} ${target}`;
      }
      return clean.includes(":") ? clean : `正在${verb} ${target}`;
    }
    case "thinking":
      return "模型思考中";
    case "responding":
      return "实时输出回复中";
    case "waiting_human":
      return "等待制作人确认";
    case "initializing":
    default:
      return "初始化会话中";
  }
}

export function summarizeToolCategoryCounts(
  entries: readonly WorkerStreamEntry[],
  options?: WorkerStreamPresentationOptions,
): Array<{ category: ToolCallCategory; label: string; count: number }> {
  const counts: Record<ToolCallCategory, number> = {
    read: 0,
    edit: 0,
    execute: 0,
    search: 0,
    collab: 0,
    other: 0,
  };
  for (const entry of entries) {
    const desc = describeToolCall(entry, options);
    counts[desc.category] += 1;
  }
  return TOOL_CATEGORY_ORDER
    .filter((cat) => counts[cat] > 0)
    .map((cat) => ({ category: cat, label: TOOL_CATEGORY_LABELS[cat], count: counts[cat] }));
}

function buildProcessRunBlock(
  streak: WorkerStreamEntry[],
  options?: WorkerStreamPresentationOptions,
): Extract<WorkerStreamRenderBlock, { type: "process_run" }> {
  const completedEntries: WorkerStreamEntry[] = [];
  const runningEntries: WorkerStreamEntry[] = [];
  const failedEntries: WorkerStreamEntry[] = [];
  const toolEntries: WorkerStreamEntry[] = [];
  const categoryCounts: Partial<Record<ToolCallCategory, number>> = {};
  let totalDurationMs = 0;
  let thinkingCount = 0;
  const isTerminalJob = isTerminalWorkerJobStatus(options?.jobStatus);

  let liveThinkingIdx = -1;
  if (!isTerminalJob) {
    for (let i = streak.length - 1; i >= 0; i -= 1) {
      const item = streak[i]!;
      if (item.kind === "thinking" && item.streaming) {
        liveThinkingIdx = i;
        break;
      }
    }
  }
  const liveThinkingEntry = liveThinkingIdx >= 0 ? streak[liveThinkingIdx]! : null;
  const priorEntries: WorkerStreamEntry[] = [];

  for (let i = 0; i < streak.length; i += 1) {
    const item = streak[i]!;
    if (item.kind === "thinking") {
      thinkingCount += 1;
      if (i !== liveThinkingIdx) {
        priorEntries.push(item);
      }
      continue;
    }

    toolEntries.push(item);
    const desc = describeToolCall(item, options);
    categoryCounts[desc.category] = (categoryCounts[desc.category] ?? 0) + 1;
    if (typeof item.toolDurationMs === "number" && item.toolDurationMs > 0) {
      totalDurationMs += item.toolDurationMs;
    }
    if (desc.status === "running") {
      runningEntries.push(item);
    } else if (desc.status === "failed") {
      failedEntries.push(item);
    } else {
      completedEntries.push(item);
      priorEntries.push(item);
    }
  }

  const isLive = !isTerminalJob && (runningEntries.length > 0 || liveThinkingEntry !== null);
  const hasIssues = failedEntries.length > 0;
  const toolCount = toolEntries.length;

  let presentation: ProcessRunPresentation;
  if (priorEntries.length === 0) {
    presentation = "live_only";
  } else if (
    streak.length === 1 &&
    priorEntries.length === 1 &&
    streak[0]!.kind === "tool_call"
  ) {
    presentation = "single_tool";
  } else if (
    streak.length === 1 &&
    priorEntries.length === 1 &&
    streak[0]!.kind === "thinking"
  ) {
    presentation = "single_thinking";
  } else {
    presentation = "grouped";
  }

  const detailParts = TOOL_CATEGORY_ORDER
    .filter((cat) => (categoryCounts[cat] ?? 0) > 0)
    .map((cat) => `${TOOL_CATEGORY_LABELS[cat]} ${categoryCounts[cat]}`);
  if (thinkingCount > 0) {
    detailParts.push(`思考 ${thinkingCount}`);
  }
  if (failedEntries.length > 0) {
    detailParts.push(`${failedEntries.length} 项失败`);
  }
  const detailLine = detailParts.join(" · ");

  let headline: string;
  if (toolCount === 1 && thinkingCount === 0) {
    const desc = describeToolCall(toolEntries[0]!, options);
    headline = `${desc.verb} ${desc.target}`;
  } else if (
    toolCount === 1 &&
    thinkingCount >= 1 &&
    runningEntries.length === 0 &&
    failedEntries.length === 0
  ) {
    const desc = describeToolCall(toolEntries[0]!, options);
    headline = `思考并${desc.verb} ${desc.target}`;
  } else if (toolCount === 0 && thinkingCount >= 1) {
    headline =
      thinkingCount === 1 ? "思考过程" : `思考过程（${thinkingCount} 段）`;
  } else if (isLive) {
    headline = `已执行 ${streak.length} 步过程`;
  } else if (failedEntries.length > 0) {
    headline = `过程 ${streak.length} 步`;
  } else {
    headline = `已完成 ${streak.length} 步过程`;
  }

  return {
    type: "process_run",
    id: `pr-${streak[0]!.id}`,
    presentation,
    entries: streak,
    priorEntries,
    runningEntries,
    failedEntries,
    liveThinkingEntry,
    summary: {
      totalSteps: streak.length,
      toolCount,
      thinkingCount,
      completedCount: completedEntries.length,
      runningCount: runningEntries.length,
      failedCount: failedEntries.length,
      totalDurationMs,
      durationLabel: totalDurationMs > 0 ? formatToolDurationMs(totalDurationMs) : null,
      categoryCounts,
      headline,
      detailLine,
      hasIssues,
      isLive,
    },
  };
}

export function groupWorkerStreamBlocks(
  entries: readonly WorkerStreamEntry[],
  options?: WorkerStreamPresentationOptions,
): WorkerStreamRenderBlock[] {
  const blocks: WorkerStreamRenderBlock[] = [];
  let processStreak: WorkerStreamEntry[] = [];

  const flushProcessStreak = () => {
    if (processStreak.length === 0) return;
    blocks.push(buildProcessRunBlock(processStreak, options));
    processStreak = [];
  };

  for (const entry of entries) {
    if (entry.kind === "thinking" || entry.kind === "tool_call") {
      processStreak.push(entry);
      continue;
    }
    flushProcessStreak();

    if (entry.kind === "user_prompt" && entry.subject === "origin") {
      blocks.push({ type: "origin_prompt", entry });
    } else if (entry.kind === "user_prompt") {
      blocks.push({ type: "user_message", entry });
    } else if (entry.kind === "progress_report") {
      blocks.push({ type: "progress_report", entry });
    } else if (entry.kind === "system_event") {
      blocks.push({ type: "system_event", entry });
    } else {
      blocks.push({ type: "assistant_message", entry });
    }
  }
  flushProcessStreak();
  return blocks;
}

/** Progressively slices long process runs to the latest `tailCount` steps while preserving earlier failed/running steps. */
export function sliceExpandedProcessEntries(
  entries: readonly WorkerStreamEntry[],
  showAllEarlier: boolean,
  tailCount: number = DEFAULT_EXPANDED_PROCESS_TAIL,
): SlicedProcessEntries {
  if (showAllEarlier || entries.length <= tailCount) {
    return { visibleEntries: [...entries], hiddenEarlierCount: 0 };
  }
  const tailStart = Math.max(0, entries.length - tailCount);
  const visibleEntries = entries.filter((entry, idx) => {
    if (idx >= tailStart) return true;
    return (
      entry.kind === "tool_call" &&
      (entry.toolStatus === "failed" || entry.toolStatus === "running")
    );
  });
  return {
    visibleEntries,
    hiddenEarlierCount: entries.length - visibleEntries.length,
  };
}

/** Parses markdown `- [x]` / `- [ ]` checklist lines in plan reports. */
export function parsePlanChecklistStats(
  body: string,
): { done: number; total: number } | null {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^-\s*\[[ xX]\]/.test(l));
  if (lines.length === 0) return null;
  const done = lines.filter((l) => /^-\s*\[[xX]\]/.test(l)).length;
  return { done, total: lines.length };
}

/** Computes concise session-level metrics for the aligned canvas metadata strip. */
export function computeWorkerSessionMetrics(
  entries: readonly WorkerStreamEntry[],
  liveActivity: WorkerLiveActivity | null | undefined,
): WorkerSessionMetrics {
  let rawToolCalls = 0;
  let totalThoughts = 0;
  let failedToolCalls = 0;
  let planProgress: { done: number; total: number } | null = null;

  for (const entry of entries) {
    if (entry.kind === "tool_call") {
      rawToolCalls += 1;
      if (entry.toolStatus === "failed") {
        failedToolCalls += 1;
      }
    } else if (entry.kind === "thinking") {
      totalThoughts += 1;
    }
  }

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.kind === "progress_report" && entry.subject === "plan") {
      const parsed = parsePlanChecklistStats(entry.body);
      if (parsed) {
        planProgress = parsed;
        break;
      }
    }
  }

  return {
    totalToolCalls: Math.max(rawToolCalls, liveActivity?.toolCallCount ?? 0),
    totalThoughts,
    failedToolCalls,
    planProgress,
  };
}

const DELIVERY_STATUS_RANK: Record<string, number> = {
  queued: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

function pickMonotonicDeliveryStatus(
  existing?: WorkerStreamEntry["deliveryStatus"],
  incoming?: WorkerStreamEntry["deliveryStatus"],
): WorkerStreamEntry["deliveryStatus"] {
  const existingRank = existing ? (DELIVERY_STATUS_RANK[existing] ?? 0) : 0;
  const incomingRank = incoming ? (DELIVERY_STATUS_RANK[incoming] ?? 0) : 0;
  if (incomingRank === 0 && existingRank === 0) {
    return incoming ?? existing;
  }
  return incomingRank >= existingRank ? incoming : existing;
}

/** 单调合并同一条流事件，防止较晚返回的 HTTP `queued` 响应覆写 WS 已推送的 `delivered`/`read` 或较新正文。 */
export function mergeWorkerStreamEntry(
  existing: WorkerStreamEntry,
  incoming: WorkerStreamEntry,
): WorkerStreamEntry {
  const deliveryStatus = pickMonotonicDeliveryStatus(
    existing.deliveryStatus,
    incoming.deliveryStatus,
  );
  if (existing.updatedAt > incoming.updatedAt) {
    return {
      ...existing,
      deliveryStatus,
    };
  }
  return {
    ...existing,
    ...incoming,
    deliveryStatus,
  };
}

export function upsertWorkerStreamEntry(
  prev: readonly WorkerStreamEntry[],
  incoming: WorkerStreamEntry,
): WorkerStreamEntry[] {
  const idx = prev.findIndex((item) => item.id === incoming.id);
  if (idx >= 0) {
    const next = [...prev];
    next[idx] = mergeWorkerStreamEntry(prev[idx]!, incoming);
    return next;
  }
  return [...prev, incoming].sort((a, b) => a.seq - b.seq);
}

const RESTART_RECOVERY_BODY_RE = /(?:服务端重启后恢复执行|服务重启后恢复执行|主机重启后恢复执行)/;
const HOT_RESUME_SESSION_BODY_RE = /(?:已热恢复原会话|loadSession\s*命中)/;
const FALLBACK_NEW_SESSION_BODY_RE = /回退新建会话/;

export interface QuietSystemEventDivider {
  skip: boolean;
  text: string;
  title?: string;
  isResumeDivider?: boolean;
}

/**
 * Collapses paired restart `recovery` + hot-resume `session_started` system entries into a single
 * quiet inline divider without exposing raw `Worker #N (...)` attempt numbers or session UUIDs.
 */
export function resolveQuietSystemEventDivider(
  blocks: readonly WorkerStreamRenderBlock[],
  blockIdx: number,
): QuietSystemEventDivider {
  const block = blocks[blockIdx];
  if (!block || block.type !== "system_event") {
    return { skip: true, text: "" };
  }
  const entry = block.entry;
  const body = entry.body.trim();
  const prevBlock = blockIdx > 0 ? blocks[blockIdx - 1] : null;
  const nextBlock = blockIdx + 1 < blocks.length ? blocks[blockIdx + 1] : null;

  const isRestartRecovery =
    entry.subject === "recovery" && RESTART_RECOVERY_BODY_RE.test(body);
  const nextIsHotResume =
    nextBlock?.type === "system_event" &&
    nextBlock.entry.subject === "session_started" &&
    HOT_RESUME_SESSION_BODY_RE.test(nextBlock.entry.body) &&
    !FALLBACK_NEW_SESSION_BODY_RE.test(nextBlock.entry.body);

  if (isRestartRecovery && nextIsHotResume) {
    return { skip: true, text: "" };
  }

  if (
    entry.subject === "session_started" &&
    HOT_RESUME_SESSION_BODY_RE.test(body) &&
    !FALLBACK_NEW_SESSION_BODY_RE.test(body)
  ) {
    const prevWasRestartRecovery =
      prevBlock?.type === "system_event" &&
      prevBlock.entry.subject === "recovery" &&
      RESTART_RECOVERY_BODY_RE.test(prevBlock.entry.body);
    return {
      skip: false,
      text:
        prevWasRestartRecovery || body.includes("重启")
          ? "服务端重启后已热恢复原会话"
          : "已热恢复原会话",
      title: body,
      isResumeDivider: true,
    };
  }

  return { skip: false, text: body };
}
