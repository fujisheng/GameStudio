import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  DispatchAttachmentSchema,
  extractChatQuotesFromPayload,
  type ChatQuote,
  type DispatchAttachment,
  type WorkerStreamDeliveryStatus,
  type WorkerStreamEntry,
  type WorkerStreamEntryKind,
  type WorkerStreamRole,
  type WorkerToolCallStatus,
} from "@gamestudio/protocol";
import type { DriverUpdateEvent } from "./runtime-driver.js";
import type { SchedulingInput, WorkerLiveActivity } from "./types.js";

const MAX_ASSISTANT_BODY_CHARS = 24_000;
const MAX_THINKING_BODY_CHARS = 12_000;
const MAX_TOOL_OUTPUT_PREVIEW_CHARS = 2_400;
const CHUNK_EMIT_THROTTLE_MS = 80;
const TRAILING_FLUSH_MS = 120;
const PERSIST_FLUSH_INTERVAL_MS = 500;

interface StreamRow {
  id: string;
  project_id: string;
  ticket_id: string;
  assignment_id: string | null;
  seq: number;
  role: WorkerStreamRole;
  kind: WorkerStreamEntryKind;
  subject: string;
  body: string;
  tool_call_id: string | null;
  tool_title: string | null;
  tool_kind: string | null;
  tool_status: WorkerToolCallStatus | null;
  tool_input_summary: string | null;
  tool_duration_ms: number | null;
  tool_output_preview: string | null;
  delivery_status: WorkerStreamDeliveryStatus | null;
  trigger_id: string | null;
  quotes_json?: string | null;
  attachments_json?: string | null;
  created_at: number;
  updated_at: number;
}

interface ActiveStreamBuffer {
  entry: WorkerStreamEntry;
  projectId: string;
  lastEmittedAt: number;
  lastLiveActivity: WorkerLiveActivity | null;
  dirty: boolean;
  needsPersist: boolean;
  pendingChunks: string[];
  totalChars: number;
  maxChars: number;
}

export interface WorkerStreamStoreOptions {
  persistFlushIntervalMs?: number;
  onEntryUpdated?: (
    projectId: string,
    entry: WorkerStreamEntry,
    liveActivity: WorkerLiveActivity | null,
  ) => void;
}

function newEntryId(): string {
  return `wse-${crypto.randomUUID().slice(0, 12)}`;
}

function mapStreamRow(row: StreamRow): WorkerStreamEntry {
  let quotes: ChatQuote[] | undefined;
  if (row.quotes_json) {
    try {
      const parsed = JSON.parse(row.quotes_json) as unknown;
      const valid = extractChatQuotesFromPayload({ quotes: parsed });
      if (valid.length > 0) {
        quotes = valid;
      }
    } catch {
      // 忽略畸形 quotes_json，保证历史日志流可正常回放
    }
  }
  let attachments: DispatchAttachment[] | undefined;
  if (row.attachments_json) {
    try {
      const parsed = JSON.parse(row.attachments_json) as unknown;
      if (Array.isArray(parsed)) {
        const valid = parsed
          .map((item) => DispatchAttachmentSchema.safeParse(item))
          .filter((r) => r.success)
          .map((r) => r.data);
        if (valid.length > 0) {
          attachments = valid;
        }
      }
    } catch {
      // 忽略畸形 attachments_json，保证历史日志流可正常回放
    }
  }
  return {
    id: row.id,
    ticketId: row.ticket_id,
    assignmentId: row.assignment_id,
    seq: row.seq,
    role: row.role,
    kind: row.kind,
    subject: row.subject,
    body: row.body,
    toolCallId: row.tool_call_id,
    toolTitle: row.tool_title,
    toolKind: row.tool_kind,
    toolStatus: row.tool_status,
    toolInputSummary: row.tool_input_summary ?? null,
    toolDurationMs: row.tool_duration_ms ?? null,
    toolOutputPreview: row.tool_output_preview,
    deliveryStatus: row.delivery_status,
    triggerId: row.trigger_id,
    ...(quotes ? { quotes } : {}),
    ...(attachments ? { attachments } : {}),
    streaming: false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function stripWorktreePrefix(rawPath: string): string {
  const clean = rawPath.trim().replace(/\\/g, "/");
  const wtMatch = /^.*?\/\.gamestudio\/worktrees\/[^/]+\/(.+)$/.exec(clean);
  if (wtMatch?.[1]) return wtMatch[1];
  return clean;
}

function stripAnsiCodes(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

function extractRawUpdate(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  if (obj.update && typeof obj.update === "object") {
    return obj.update as Record<string, unknown>;
  }
  return obj;
}

function extractToolInputSummary(rawUpdate: Record<string, unknown>): string | null {
  const rawInput = rawUpdate.rawInput;
  if (rawInput && typeof rawInput === "object") {
    const inp = rawInput as Record<string, unknown>;
    const pathKeys = ["Path", "path", "filePath", "file_path", "targetPath", "TargetFile", "uri", "Directory", "dir", "SearchDirectory"];
    for (const key of pathKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return stripWorktreePrefix(val).slice(0, 240);
      }
    }
    const cmdKeys = ["CommandLine", "commandLine", "command", "cmd", "script"];
    for (const key of cmdKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().replace(/\s+/g, " ").slice(0, 240);
      }
    }
    const searchKeys = ["pattern", "Pattern", "query", "Query"];
    for (const key of searchKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().slice(0, 180);
      }
    }
    if (Array.isArray(inp.queries) && inp.queries.length > 0) {
      const firstQ = inp.queries[0] as { pattern?: unknown } | string;
      const qText =
        typeof firstQ === "string"
          ? firstQ
          : firstQ && typeof firstQ === "object" && typeof firstQ.pattern === "string"
            ? firstQ.pattern
            : "";
      if (qText) {
        return (inp.queries.length > 1 ? `${qText} 等 ${inp.queries.length} 项` : qText).slice(0, 180);
      }
    }
    if (Array.isArray(inp.edits) && inp.edits.length > 0) {
      const firstPath = (inp.edits[0] as { path?: unknown } | undefined)?.path;
      if (typeof firstPath === "string" && firstPath.trim()) {
        const cleanFirst = stripWorktreePrefix(firstPath);
        return inp.edits.length > 1
          ? `${cleanFirst} 等 ${inp.edits.length} 个文件`
          : cleanFirst;
      }
    }
    const summaryKeys = ["summary", "title", "question", "state", "reason"];
    for (const key of summaryKeys) {
      const val = inp[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().slice(0, 180);
      }
    }
  }
  if (Array.isArray(rawUpdate.locations) && rawUpdate.locations.length > 0) {
    const first = rawUpdate.locations[0] as { path?: unknown; line?: unknown } | undefined;
    if (first && typeof first.path === "string" && first.path.trim()) {
      const rel = stripWorktreePrefix(first.path);
      return typeof first.line === "number" ? `${rel}:${first.line}` : rel;
    }
  }
  return null;
}

function unwrapContentBlocks(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const clean = stripAnsiCodes(value).trim();
    return clean || null;
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      if (item && typeof item === "object") {
        const block = item as Record<string, unknown>;
        if (block.type === "diff" && typeof block.path === "string") {
          const pathLabel = stripWorktreePrefix(block.path);
          const snippet =
            typeof block.newText === "string"
              ? block.newText.trim().slice(0, 400)
              : "";
          parts.push(snippet ? `修改 ${pathLabel}\n${snippet}` : `修改 ${pathLabel}`);
          continue;
        }
        if (block.type === "content" && block.content) {
          const inner = unwrapContentBlocks(block.content);
          if (inner) parts.push(inner);
          continue;
        }
      }
      const part = unwrapContentBlocks(item);
      if (part) parts.push(part);
    }
    return parts.length > 0 ? parts.join("\n") : null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      const nested = unwrapContentBlocks(obj.content);
      if (nested) return nested;
    }
    if (obj.content && typeof obj.content === "object") {
      const nested = unwrapContentBlocks(obj.content);
      if (nested) return nested;
    }
    if (typeof obj.text === "string" && obj.text.trim()) {
      return stripAnsiCodes(obj.text).trim();
    }
    if (typeof obj.stdout === "string" || typeof obj.stderr === "string") {
      const stdout = typeof obj.stdout === "string" ? stripAnsiCodes(obj.stdout).trim() : "";
      const stderr = typeof obj.stderr === "string" ? stripAnsiCodes(obj.stderr).trim() : "";
      const combined = [stdout, stderr ? `[stderr] ${stderr}` : ""].filter(Boolean).join("\n");
      if (combined) return combined;
    }
    if (typeof obj.output === "string" && obj.output.trim()) {
      return stripAnsiCodes(obj.output).trim();
    }
    if (typeof obj.message === "string" && obj.message.trim()) {
      return stripAnsiCodes(obj.message).trim();
    }
    try {
      const serialized = JSON.stringify(value);
      return serialized && serialized !== "{}" && serialized !== "[]"
        ? serialized
        : null;
    } catch {
      return null;
    }
  }
  return String(value);
}

function extractTextPreview(value: unknown, maxLen: number): string | null {
  const unwrapped = unwrapContentBlocks(value);
  if (!unwrapped) return null;
  const trimmed = unwrapped.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function normalizeToolStatus(raw: unknown): WorkerToolCallStatus {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "completed" || s === "done" || s === "succeeded" || s === "success") {
    return "completed";
  }
  if (s === "failed" || s === "error" || s === "cancelled" || s === "denied") {
    return "failed";
  }
  return "running";
}

/**
 * Durable + real-time streaming conversation ledger for ACP Workers.
 * Coalesces streaming message/thought chunks into coherent Markdown turns,
 * upserts tool calls in place by toolCallId, tracks producer message delivery status,
 * and notifies WebSocket subscribers with minimal latency.
 */
export class WorkerStreamStore {
  private readonly activeAssistantBuf = new Map<string, ActiveStreamBuffer>();
  private readonly activeThinkingBuf = new Map<string, ActiveStreamBuffer>();
  private readonly trailingFlushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingPersistEntries = new Map<
    string,
    { projectId: string; entry: WorkerStreamEntry }
  >();
  private persistFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly persistFlushIntervalMs: number;
  private readonly seqCounters = new Map<string, number>();
  private readonly emittedAssistantInTurn = new Set<string>();
  private stmtMaxSeq: Database.Statement | null = null;
  private stmtUpsertEntry: Database.Statement | null = null;
  private stmtListByTicketLimited: Database.Statement | null = null;
  private stmtListByTicketAssignmentLimited: Database.Statement | null = null;

  constructor(
    private readonly db: Database.Database,
    private readonly options: WorkerStreamStoreOptions = {},
  ) {
    this.persistFlushIntervalMs = Math.max(
      10,
      Math.trunc(options.persistFlushIntervalMs ?? PERSIST_FLUSH_INTERVAL_MS),
    );
  }

  private appendChunkToBuffer(buf: ActiveStreamBuffer, text: string, now: number): void {
    const remaining = buf.maxChars - buf.totalChars;
    if (remaining <= 0) return;
    const piece = text.length > remaining ? text.slice(0, remaining) : text;
    buf.pendingChunks.push(piece);
    buf.totalChars += piece.length;
    buf.entry.updatedAt = now;
    buf.dirty = true;
    buf.needsPersist = true;
  }

  private materializeBufferBody(buf: ActiveStreamBuffer): void {
    if (buf.pendingChunks.length === 0) return;
    const joined = buf.pendingChunks.join("");
    buf.pendingChunks.length = 0;
    buf.entry.body = (buf.entry.body + joined).slice(0, buf.maxChars);
    buf.totalChars = buf.entry.body.length;
  }

  private clearTrailingTimer(ticketId: string): void {
    const timer = this.trailingFlushTimers.get(ticketId);
    if (timer) {
      clearTimeout(timer);
      this.trailingFlushTimers.delete(ticketId);
    }
  }

  private enqueuePendingPersist(projectId: string, entry: WorkerStreamEntry): void {
    this.pendingPersistEntries.set(entry.id, { projectId, entry: { ...entry } });
    this.schedulePersistFlush();
  }

  private schedulePersistFlush(): void {
    if (this.persistFlushTimer) return;
    const timer = setTimeout(() => {
      this.persistFlushTimer = null;
      try {
        this.flushPendingPersists();
      } catch {
        // 后台批量落盘异常不得拖垮主进程
      }
    }, this.persistFlushIntervalMs);
    timer.unref?.();
    this.persistFlushTimer = timer;
  }

  private clearPersistFlushTimerIfIdle(): void {
    if (this.pendingPersistEntries.size > 0 || !this.persistFlushTimer) {
      return;
    }
    clearTimeout(this.persistFlushTimer);
    this.persistFlushTimer = null;
  }

  private drainPendingPersistsForTicket(
    ticketId: string,
  ): Array<{ projectId: string; entry: WorkerStreamEntry }> {
    const drained: Array<{ projectId: string; entry: WorkerStreamEntry }> = [];
    for (const [id, item] of this.pendingPersistEntries.entries()) {
      if (item.entry.ticketId === ticketId) {
        drained.push(item);
        this.pendingPersistEntries.delete(id);
      }
    }
    this.clearPersistFlushTimerIfIdle();
    return drained;
  }

  private flushPendingPersists(ticketId?: string): number {
    const buffers: ActiveStreamBuffer[] = [];
    if (ticketId) {
      const think = this.activeThinkingBuf.get(ticketId);
      const ans = this.activeAssistantBuf.get(ticketId);
      if (think) buffers.push(think);
      if (ans) buffers.push(ans);
    } else {
      buffers.push(...this.activeThinkingBuf.values(), ...this.activeAssistantBuf.values());
    }
    for (const buf of buffers) {
      if (!buf.needsPersist && buf.pendingChunks.length === 0) continue;
      this.materializeBufferBody(buf);
      if (buf.entry.body.trim()) {
        this.pendingPersistEntries.set(buf.entry.id, {
          projectId: buf.projectId,
          entry: { ...buf.entry },
        });
      }
      buf.needsPersist = false;
    }

    const batch: Array<{ projectId: string; entry: WorkerStreamEntry }> = [];
    if (ticketId) {
      for (const [id, item] of this.pendingPersistEntries.entries()) {
        if (item.entry.ticketId === ticketId) {
          batch.push(item);
          this.pendingPersistEntries.delete(id);
        }
      }
    } else if (this.pendingPersistEntries.size > 0) {
      batch.push(...this.pendingPersistEntries.values());
      this.pendingPersistEntries.clear();
    }
    this.clearPersistFlushTimerIfIdle();

    if (batch.length === 0 || !this.db.open) {
      return 0;
    }
    this.db.transaction(() => {
      for (const item of batch) {
        this.persistEntry(item.projectId, item.entry);
      }
    })();
    return batch.length;
  }

  private scheduleTrailingFlush(ticketId: string): void {
    if (this.trailingFlushTimers.has(ticketId)) return;
    const timer = setTimeout(() => {
      this.trailingFlushTimers.delete(ticketId);
      const now = Date.now();
      for (const buf of [
        this.activeThinkingBuf.get(ticketId),
        this.activeAssistantBuf.get(ticketId),
      ]) {
        if (!buf || !buf.dirty) continue;
        this.materializeBufferBody(buf);
        if (!buf.entry.body.trim()) continue;
        buf.dirty = false;
        buf.lastEmittedAt = now;
        if (buf.needsPersist) {
          this.enqueuePendingPersist(buf.projectId, buf.entry);
          buf.needsPersist = false;
        }
        this.emit(buf.projectId, buf.entry, buf.lastLiveActivity);
      }
    }, TRAILING_FLUSH_MS);
    timer.unref?.();
    this.trailingFlushTimers.set(ticketId, timer);
  }

  private nextSeq(ticketId: string): number {
    let current = this.seqCounters.get(ticketId);
    if (current === undefined) {
      if (!this.stmtMaxSeq) {
        this.stmtMaxSeq = this.db.prepare(
          "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
        );
      }
      const row = this.stmtMaxSeq.get(ticketId) as { max_seq: number } | undefined;
      current = row?.max_seq ?? 0;
    }
    const next = current + 1;
    this.seqCounters.set(ticketId, next);
    return next;
  }

  private persistEntry(projectId: string, entry: WorkerStreamEntry): void {
    const quotesJson =
      entry.quotes && entry.quotes.length > 0
        ? JSON.stringify(entry.quotes)
        : null;
    const attachmentsJson =
      entry.attachments && entry.attachments.length > 0
        ? JSON.stringify(entry.attachments)
        : null;
    if (!this.stmtUpsertEntry) {
      this.stmtUpsertEntry = this.db.prepare(
        `INSERT INTO worker_stream_entries (
           id, project_id, ticket_id, assignment_id, seq, role, kind, subject, body,
           tool_call_id, tool_title, tool_kind, tool_status, tool_input_summary,
           tool_duration_ms, tool_output_preview, delivery_status, trigger_id, quotes_json, attachments_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           body = excluded.body,
           tool_title = COALESCE(excluded.tool_title, worker_stream_entries.tool_title),
           tool_kind = COALESCE(excluded.tool_kind, worker_stream_entries.tool_kind),
           tool_status = COALESCE(excluded.tool_status, worker_stream_entries.tool_status),
           tool_input_summary = COALESCE(excluded.tool_input_summary, worker_stream_entries.tool_input_summary),
           tool_duration_ms = COALESCE(excluded.tool_duration_ms, worker_stream_entries.tool_duration_ms),
           tool_output_preview = COALESCE(excluded.tool_output_preview, worker_stream_entries.tool_output_preview),
           delivery_status = COALESCE(excluded.delivery_status, worker_stream_entries.delivery_status),
           quotes_json = COALESCE(excluded.quotes_json, worker_stream_entries.quotes_json),
           attachments_json = COALESCE(excluded.attachments_json, worker_stream_entries.attachments_json),
           updated_at = excluded.updated_at`,
      );
    }
    this.stmtUpsertEntry.run(
      entry.id,
      projectId,
      entry.ticketId,
      entry.assignmentId,
      entry.seq,
      entry.role,
      entry.kind,
      entry.subject,
      entry.body,
      entry.toolCallId ?? null,
      entry.toolTitle ?? null,
      entry.toolKind ?? null,
      entry.toolStatus ?? null,
      entry.toolInputSummary ?? null,
      entry.toolDurationMs ?? null,
      entry.toolOutputPreview ?? null,
      entry.deliveryStatus ?? null,
      entry.triggerId ?? null,
      quotesJson,
      attachmentsJson,
      entry.createdAt,
      entry.updatedAt,
    );
  }

  private emit(
    projectId: string,
    entry: WorkerStreamEntry,
    liveActivity: WorkerLiveActivity | null = null,
  ): void {
    this.options.onEntryUpdated?.(projectId, { ...entry }, liveActivity);
  }

  private flushBuffer(
    map: Map<string, ActiveStreamBuffer>,
    ticketId: string,
    liveActivity: WorkerLiveActivity | null = null,
  ): void {
    const buf = map.get(ticketId);
    if (!buf) return;
    map.delete(ticketId);
    if (
      !this.activeThinkingBuf.has(ticketId) &&
      !this.activeAssistantBuf.has(ticketId)
    ) {
      this.clearTrailingTimer(ticketId);
    }
    this.pendingPersistEntries.delete(buf.entry.id);
    this.materializeBufferBody(buf);
    const trimmed = buf.entry.body.trim();
    if (!trimmed) {
      buf.needsPersist = false;
      this.clearPersistFlushTimerIfIdle();
      return;
    }
    buf.entry.body = trimmed;
    buf.entry.streaming = false;
    buf.entry.updatedAt = Date.now();
    buf.needsPersist = false;
    const others = this.drainPendingPersistsForTicket(ticketId);
    if (this.db.open) {
      if (others.length > 0) {
        this.db.transaction(() => {
          for (const item of others) {
            this.persistEntry(item.projectId, item.entry);
          }
          this.persistEntry(buf.projectId, buf.entry);
        })();
      } else {
        this.persistEntry(buf.projectId, buf.entry);
      }
    }
    this.emit(buf.projectId, buf.entry, liveActivity);
  }

  /** Marks the start of a new prompt turn so fallback reply detection is scoped accurately. */
  beginTurn(ticketId: string): void {
    this.emittedAssistantInTurn.delete(ticketId);
  }

  recordUserMessage(params: {
    projectId: string;
    ticketId: string;
    assignmentId?: string | null;
    subject: string;
    body: string;
    triggerId?: string | null;
    deliveryStatus?: WorkerStreamDeliveryStatus;
    quotes?: ChatQuote[];
    attachments?: DispatchAttachment[];
    createdAt?: number;
  }): WorkerStreamEntry {
    this.flushBuffer(this.activeThinkingBuf, params.ticketId);
    this.flushBuffer(this.activeAssistantBuf, params.ticketId);
    const now = params.createdAt ?? Date.now();
    const quotes =
      params.quotes && params.quotes.length > 0 ? params.quotes : undefined;
    const attachments =
      params.attachments && params.attachments.length > 0
        ? params.attachments
        : undefined;
    const entry: WorkerStreamEntry = {
      id: newEntryId(),
      ticketId: params.ticketId,
      assignmentId: params.assignmentId ?? null,
      seq: this.nextSeq(params.ticketId),
      role: "user",
      kind: "user_prompt",
      subject: params.subject,
      body: params.body.trim(),
      deliveryStatus: params.deliveryStatus ?? "queued",
      triggerId: params.triggerId ?? null,
      ...(quotes ? { quotes } : {}),
      ...(attachments ? { attachments } : {}),
      streaming: false,
      createdAt: now,
      updatedAt: now,
    };
    this.persistEntry(params.projectId, entry);
    this.emit(params.projectId, entry, null);
    return entry;
  }

  updateDeliveryStatusByTriggers(
    projectId: string,
    ticketId: string,
    triggerIds: string[],
    status: WorkerStreamDeliveryStatus,
  ): void {
    if (triggerIds.length === 0) return;
    const now = Date.now();
    const selectStmt = this.db.prepare(
      `SELECT * FROM worker_stream_entries
       WHERE ticket_id = ? AND trigger_id = ? AND kind = 'user_prompt'`,
    );
    const updateStmt = this.db.prepare(
      `UPDATE worker_stream_entries
       SET delivery_status = ?, updated_at = ?
       WHERE id = ?`,
    );
    const updatedEntries: WorkerStreamEntry[] = [];
    this.db.transaction(() => {
      for (const trig of triggerIds) {
        const rows = selectStmt.all(ticketId, trig) as StreamRow[];
        for (const row of rows) {
          if (row.delivery_status === status) continue;
          updateStmt.run(status, now, row.id);
          updatedEntries.push(
            mapStreamRow({
              ...row,
              delivery_status: status,
              updated_at: now,
            }),
          );
        }
      }
    })();
    for (const updated of updatedEntries) {
      this.emit(projectId, updated, null);
    }
  }

  recordProgressReport(params: {
    projectId: string;
    ticketId: string;
    assignmentId?: string | null;
    subject: string;
    body: string;
    createdAt?: number;
    liveActivity?: WorkerLiveActivity | null;
  }): WorkerStreamEntry | null {
    const clean = params.body.trim();
    if (!clean) return null;
    this.flushBuffer(this.activeThinkingBuf, params.ticketId, params.liveActivity ?? null);
    this.flushBuffer(this.activeAssistantBuf, params.ticketId, params.liveActivity ?? null);
    const now = params.createdAt ?? Date.now();
    const entry: WorkerStreamEntry = {
      id: newEntryId(),
      ticketId: params.ticketId,
      assignmentId: params.assignmentId ?? null,
      seq: this.nextSeq(params.ticketId),
      role: "assistant",
      kind: "progress_report",
      subject: params.subject,
      body: clean.slice(0, MAX_ASSISTANT_BODY_CHARS),
      streaming: false,
      createdAt: now,
      updatedAt: now,
    };
    this.persistEntry(params.projectId, entry);
    this.emit(params.projectId, entry, params.liveActivity ?? null);
    return entry;
  }

  recordSystemEvent(params: {
    projectId: string;
    ticketId: string;
    assignmentId?: string | null;
    subject: string;
    body: string;
    liveActivity?: WorkerLiveActivity | null;
    createdAt?: number;
  }): WorkerStreamEntry | null {
    const clean = params.body.trim();
    if (!clean) return null;
    this.flushBuffer(this.activeThinkingBuf, params.ticketId);
    this.flushBuffer(this.activeAssistantBuf, params.ticketId);
    const now = params.createdAt ?? Date.now();
    const entry: WorkerStreamEntry = {
      id: newEntryId(),
      ticketId: params.ticketId,
      assignmentId: params.assignmentId ?? null,
      seq: this.nextSeq(params.ticketId),
      role: "system",
      kind: "system_event",
      subject: params.subject,
      body: clean.slice(0, 4000),
      streaming: false,
      createdAt: now,
      updatedAt: now,
    };
    this.persistEntry(params.projectId, entry);
    this.emit(params.projectId, entry, params.liveActivity ?? null);
    return entry;
  }

  onAcpEvent(
    projectId: string,
    ticketId: string,
    assignmentId: string | null,
    ev: DriverUpdateEvent,
    liveActivity: WorkerLiveActivity | null = null,
  ): void {
    const now = Date.now();

    if (ev.type === "agent_thought_chunk" && ev.text) {
      this.flushBuffer(this.activeAssistantBuf, ticketId, liveActivity);
      let buf = this.activeThinkingBuf.get(ticketId);
      if (!buf || buf.entry.assignmentId !== assignmentId) {
        if (buf) this.flushBuffer(this.activeThinkingBuf, ticketId, liveActivity);
        const entry: WorkerStreamEntry = {
          id: newEntryId(),
          ticketId,
          assignmentId,
          seq: this.nextSeq(ticketId),
          role: "assistant",
          kind: "thinking",
          subject: "thought",
          body: "",
          streaming: true,
          createdAt: now,
          updatedAt: now,
        };
        buf = {
          entry,
          projectId,
          lastEmittedAt: 0,
          lastLiveActivity: liveActivity,
          dirty: true,
          needsPersist: true,
          pendingChunks: [],
          totalChars: 0,
          maxChars: MAX_THINKING_BODY_CHARS,
        };
        this.activeThinkingBuf.set(ticketId, buf);
      }
      buf.lastLiveActivity = liveActivity;
      this.appendChunkToBuffer(buf, ev.text, now);
      if (now - buf.lastEmittedAt >= CHUNK_EMIT_THROTTLE_MS) {
        this.materializeBufferBody(buf);
        buf.lastEmittedAt = now;
        buf.dirty = false;
        if (buf.entry.body.trim()) {
          this.enqueuePendingPersist(projectId, buf.entry);
          buf.needsPersist = false;
        }
        this.emit(projectId, buf.entry, liveActivity);
      } else {
        this.scheduleTrailingFlush(ticketId);
        this.schedulePersistFlush();
      }
      return;
    }

    if (ev.type === "agent_message_chunk" && ev.text) {
      this.flushBuffer(this.activeThinkingBuf, ticketId, liveActivity);
      this.emittedAssistantInTurn.add(ticketId);
      let buf = this.activeAssistantBuf.get(ticketId);
      if (!buf || buf.entry.assignmentId !== assignmentId) {
        if (buf) this.flushBuffer(this.activeAssistantBuf, ticketId, liveActivity);
        const entry: WorkerStreamEntry = {
          id: newEntryId(),
          ticketId,
          assignmentId,
          seq: this.nextSeq(ticketId),
          role: "assistant",
          kind: "assistant_message",
          subject: "message",
          body: "",
          streaming: true,
          createdAt: now,
          updatedAt: now,
        };
        buf = {
          entry,
          projectId,
          lastEmittedAt: 0,
          lastLiveActivity: liveActivity,
          dirty: true,
          needsPersist: true,
          pendingChunks: [],
          totalChars: 0,
          maxChars: MAX_ASSISTANT_BODY_CHARS,
        };
        this.activeAssistantBuf.set(ticketId, buf);
      }
      buf.lastLiveActivity = liveActivity;
      this.appendChunkToBuffer(buf, ev.text, now);
      if (now - buf.lastEmittedAt >= CHUNK_EMIT_THROTTLE_MS) {
        this.materializeBufferBody(buf);
        buf.lastEmittedAt = now;
        buf.dirty = false;
        if (buf.entry.body.trim()) {
          this.enqueuePendingPersist(projectId, buf.entry);
          buf.needsPersist = false;
        }
        this.emit(projectId, buf.entry, liveActivity);
      } else {
        this.scheduleTrailingFlush(ticketId);
        this.schedulePersistFlush();
      }
      return;
    }

    if (ev.type === "plan") {
      const rawUpdate = extractRawUpdate(ev.raw);
      const rawEntries = Array.isArray(rawUpdate.entries)
        ? (rawUpdate.entries as Array<{
            content?: unknown;
            status?: unknown;
          }>)
        : [];
      const lines = rawEntries
        .map((item) => {
          const content =
            typeof item?.content === "string" ? item.content.trim() : "";
          if (!content) return null;
          const st = typeof item?.status === "string" ? item.status.toLowerCase() : "";
          if (st === "completed" || st === "done") return `- [x] ${content}`;
          if (st === "in_progress" || st === "running") {
            return `- [ ] ▸ **进行中**：${content}`;
          }
          return `- [ ] ${content}`;
        })
        .filter((x): x is string => Boolean(x));
      if (lines.length === 0) return;

      this.flushBuffer(this.activeThinkingBuf, ticketId, liveActivity);
      this.flushBuffer(this.activeAssistantBuf, ticketId, liveActivity);
      this.flushPendingPersists(ticketId);
      const body = lines.join("\n").slice(0, MAX_ASSISTANT_BODY_CHARS);
      const existingPlan = this.db
        .prepare(
          `SELECT * FROM worker_stream_entries
           WHERE ticket_id = ? AND kind = 'progress_report' AND subject = 'plan'
             AND COALESCE(assignment_id, '') = COALESCE(?, '')
           ORDER BY seq DESC LIMIT 1`,
        )
        .get(ticketId, assignmentId) as StreamRow | undefined;
      if (existingPlan) {
        const updated: WorkerStreamEntry = {
          ...mapStreamRow(existingPlan),
          body,
          streaming: false,
          updatedAt: now,
        };
        this.persistEntry(projectId, updated);
        this.emit(projectId, updated, liveActivity);
        return;
      }
      const planEntry: WorkerStreamEntry = {
        id: newEntryId(),
        ticketId,
        assignmentId,
        seq: this.nextSeq(ticketId),
        role: "assistant",
        kind: "progress_report",
        subject: "plan",
        body,
        streaming: false,
        createdAt: now,
        updatedAt: now,
      };
      this.persistEntry(projectId, planEntry);
      this.emit(projectId, planEntry, liveActivity);
      return;
    }

    if (ev.type === "tool_call" || ev.type === "tool_call_update") {
      this.flushBuffer(this.activeThinkingBuf, ticketId, liveActivity);
      this.flushBuffer(this.activeAssistantBuf, ticketId, liveActivity);
      this.flushPendingPersists(ticketId);
      const rawUpdate = extractRawUpdate(ev.raw);
      const toolCallId =
        typeof rawUpdate.toolCallId === "string" && rawUpdate.toolCallId.trim()
          ? rawUpdate.toolCallId.trim()
          : typeof rawUpdate.id === "string" && rawUpdate.id.trim()
            ? rawUpdate.id.trim()
            : null;
      const explicitTitle =
        typeof rawUpdate.title === "string" && rawUpdate.title.trim()
          ? rawUpdate.title.trim()
          : typeof rawUpdate.name === "string" && rawUpdate.name.trim()
            ? rawUpdate.name.trim()
            : typeof rawUpdate.kind === "string" && rawUpdate.kind.trim()
              ? rawUpdate.kind.trim()
              : (ev.text ?? "").trim() || null;
      const toolKind =
        typeof rawUpdate.kind === "string" && rawUpdate.kind.trim()
          ? rawUpdate.kind.trim()
          : null;
      const toolInputSummary = extractToolInputSummary(rawUpdate);
      const toolStatus = normalizeToolStatus(rawUpdate.status);
      const outputPreview =
        extractTextPreview(rawUpdate.rawOutput, MAX_TOOL_OUTPUT_PREVIEW_CHARS) ??
        extractTextPreview(rawUpdate.error, MAX_TOOL_OUTPUT_PREVIEW_CHARS) ??
        extractTextPreview(rawUpdate.content, MAX_TOOL_OUTPUT_PREVIEW_CHARS);

      if (toolCallId) {
        const existingRow = this.db
          .prepare(
            `SELECT * FROM worker_stream_entries
             WHERE ticket_id = ? AND tool_call_id = ?
             ORDER BY seq DESC LIMIT 1`,
          )
          .get(ticketId, toolCallId) as StreamRow | undefined;
        if (existingRow) {
          const alreadySettled =
            existingRow.tool_status === "completed" ||
            existingRow.tool_status === "failed";
          const effectiveStatus: WorkerToolCallStatus =
            alreadySettled && toolStatus === "running"
              ? existingRow.tool_status!
              : toolStatus;
          const nextTitle =
            explicitTitle && explicitTitle !== "tool"
              ? explicitTitle
              : existingRow.tool_title || explicitTitle || "tool";
          const nextInput = toolInputSummary ?? existingRow.tool_input_summary ?? null;
          const nextDuration =
            effectiveStatus === "completed" || effectiveStatus === "failed"
              ? existingRow.tool_duration_ms ?? Math.max(0, now - existingRow.created_at)
              : existingRow.tool_duration_ms ?? null;
          const formattedBody = nextInput
            ? `[${ev.type}:${effectiveStatus}] ${nextTitle} ${nextInput}`.trim()
            : `[${ev.type}:${effectiveStatus}] ${nextTitle}`.trim();
          const updated: WorkerStreamEntry = {
            ...mapStreamRow(existingRow),
            body: formattedBody,
            toolTitle: nextTitle,
            toolKind: toolKind ?? existingRow.tool_kind,
            toolStatus: effectiveStatus,
            toolInputSummary: nextInput,
            toolDurationMs: nextDuration,
            toolOutputPreview: outputPreview ?? existingRow.tool_output_preview,
            updatedAt: now,
            streaming: effectiveStatus === "running",
          };
          this.persistEntry(projectId, updated);
          this.emit(projectId, updated, liveActivity);
          return;
        }
      }

      const finalTitle = explicitTitle || "tool";
      const formattedBody = toolInputSummary
        ? `[${ev.type}:${toolStatus}] ${finalTitle} ${toolInputSummary}`.trim()
        : `[${ev.type}:${toolStatus}] ${finalTitle}`.trim();
      const entry: WorkerStreamEntry = {
        id: newEntryId(),
        ticketId,
        assignmentId,
        seq: this.nextSeq(ticketId),
        role: "assistant",
        kind: "tool_call",
        subject: ev.type,
        body: formattedBody,
        toolCallId,
        toolTitle: finalTitle,
        toolKind,
        toolStatus,
        toolInputSummary,
        toolDurationMs: toolStatus === "completed" || toolStatus === "failed" ? 0 : null,
        toolOutputPreview: outputPreview,
        streaming: toolStatus === "running",
        createdAt: now,
        updatedAt: now,
      };
      this.persistEntry(projectId, entry);
      this.emit(projectId, entry, liveActivity);
    }
  }

  settleRunningToolCalls(params: {
    projectId: string;
    ticketId: string;
    assignmentId?: string | null;
    status: "completed" | "failed";
    toolNameHint?: string | null;
    onlyLatestMatching?: boolean;
    liveActivity?: WorkerLiveActivity | null;
  }): WorkerStreamEntry[] {
    this.flushPendingPersists(params.ticketId);
    const order = params.onlyLatestMatching ? "DESC" : "ASC";
    const rows = (
      params.assignmentId
        ? this.db
            .prepare(
              `SELECT * FROM worker_stream_entries
               WHERE ticket_id = ? AND kind = 'tool_call' AND tool_status = 'running'
                 AND (assignment_id = ? OR assignment_id IS NULL)
               ORDER BY seq ${order}`,
            )
            .all(params.ticketId, params.assignmentId)
        : this.db
            .prepare(
              `SELECT * FROM worker_stream_entries
               WHERE ticket_id = ? AND kind = 'tool_call' AND tool_status = 'running'
               ORDER BY seq ${order}`,
            )
            .all(params.ticketId)
    ) as StreamRow[];

    const hint = params.toolNameHint?.trim().toLowerCase() ?? "";
    const matched = hint
      ? rows.filter((row) => {
          const title = (row.tool_title ?? "").toLowerCase();
          const body = (row.body ?? "").toLowerCase();
          return title.includes(hint) || body.includes(hint);
        })
      : rows;

    const targets = params.onlyLatestMatching ? matched.slice(0, 1) : matched;
    if (targets.length === 0) return [];

    const now = Date.now();
    const updatedList: WorkerStreamEntry[] = [];
    this.db.transaction(() => {
      for (const row of targets) {
        const nextDuration = row.tool_duration_ms ?? Math.max(0, now - row.created_at);
        const nextBody = /^\[(?:tool_call|tool_call_update):running\]/i.test(row.body)
          ? row.body.replace(
              /^\[(?:tool_call|tool_call_update):running\]/i,
              `[tool_call_update:${params.status}]`,
            )
          : row.body;
        const updated: WorkerStreamEntry = {
          ...mapStreamRow(row),
          body: nextBody,
          toolStatus: params.status,
          toolDurationMs: nextDuration,
          streaming: false,
          updatedAt: now,
        };
        this.persistEntry(params.projectId, updated);
        updatedList.push(updated);
      }
    })();
    for (const updated of updatedList) {
      this.emit(params.projectId, updated, params.liveActivity ?? null);
    }
    return updatedList;
  }

  flushActiveTurn(
    projectId: string,
    ticketId: string,
    assignmentId: string | null,
    fallbackReplyText?: string | null,
    liveActivity: WorkerLiveActivity | null = null,
    options?: { settleRunningToolsAs?: "completed" | "failed" | null },
  ): void {
    this.flushBuffer(this.activeThinkingBuf, ticketId, liveActivity);
    this.flushBuffer(this.activeAssistantBuf, ticketId, liveActivity);
    this.flushPendingPersists(ticketId);

    if (options?.settleRunningToolsAs) {
      this.settleRunningToolCalls({
        projectId,
        ticketId,
        assignmentId,
        status: options.settleRunningToolsAs,
        liveActivity,
      });
    }

    const trimmedFallback = fallbackReplyText?.trim() ?? "";
    const ignoredGenericReply =
      trimmedFallback === "Worker session finished" ||
      trimmedFallback === "Prompt delivered";
    if (
      trimmedFallback &&
      !ignoredGenericReply &&
      !this.emittedAssistantInTurn.has(ticketId)
    ) {
      const now = Date.now();
      const entry: WorkerStreamEntry = {
        id: newEntryId(),
        ticketId,
        assignmentId,
        seq: this.nextSeq(ticketId),
        role: "assistant",
        kind: "assistant_message",
        subject: "message",
        body: trimmedFallback.slice(0, MAX_ASSISTANT_BODY_CHARS),
        streaming: false,
        createdAt: now,
        updatedAt: now,
      };
      this.persistEntry(projectId, entry);
      this.emit(projectId, entry, liveActivity);
    }
    this.emittedAssistantInTurn.delete(ticketId);
  }

  listEntries(
    ticketId: string,
    options?: {
      limit?: number;
      assignmentId?: string;
      assignmentIds?: readonly string[];
      fallbackInputs?: SchedulingInput[];
      fallbackResultSummary?: string | null;
      fallbackUpdatedAt?: number;
      terminalJobStatus?: "done" | "completed" | "merged" | "failed" | "stopped" | null;
    },
  ): WorkerStreamEntry[] {
    const limit = Math.min(Math.max(options?.limit ?? 120, 10), 400);
    const isTerminalRead = Boolean(options?.terminalJobStatus);
    const filterIds = Array.from(
      new Set(
        (options?.assignmentIds && options.assignmentIds.length > 0
          ? options.assignmentIds
          : options?.assignmentId
            ? [options.assignmentId]
            : []
        )
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    const filterSet = filterIds.length > 0 ? new Set(filterIds) : null;
    let rows: StreamRow[];
    if (filterIds.length === 1) {
      if (!this.stmtListByTicketAssignmentLimited) {
        this.stmtListByTicketAssignmentLimited = this.db.prepare(
          `SELECT * FROM (
             SELECT * FROM worker_stream_entries
             WHERE ticket_id = ? AND (assignment_id = ? OR assignment_id IS NULL)
             ORDER BY seq DESC
             LIMIT ?
           ) ORDER BY seq ASC`,
        );
      }
      rows = this.stmtListByTicketAssignmentLimited.all(
        ticketId,
        filterIds[0]!,
        limit,
      ) as StreamRow[];
    } else if (filterIds.length > 1) {
      const placeholders = filterIds.map(() => "?").join(", ");
      rows = this.db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM worker_stream_entries
             WHERE ticket_id = ? AND (assignment_id IN (${placeholders}) OR assignment_id IS NULL)
             ORDER BY seq DESC
             LIMIT ?
           ) ORDER BY seq ASC`,
        )
        .all(ticketId, ...filterIds, limit) as StreamRow[];
    } else {
      if (!this.stmtListByTicketLimited) {
        this.stmtListByTicketLimited = this.db.prepare(
          `SELECT * FROM (
             SELECT * FROM worker_stream_entries
             WHERE ticket_id = ?
             ORDER BY seq DESC
             LIMIT ?
           ) ORDER BY seq ASC`,
        );
      }
      rows = this.stmtListByTicketLimited.all(ticketId, limit) as StreamRow[];
    }

    const byId = new Map<string, WorkerStreamEntry>();
    for (const row of rows) {
      byId.set(row.id, mapStreamRow(row));
    }

    // Overlay pending batched persists & active streaming buffers so zero un-flushed tokens are missed
    for (const item of this.pendingPersistEntries.values()) {
      if (item.entry.ticketId !== ticketId) continue;
      if (!item.entry.body.trim()) continue;
      if (
        filterSet &&
        item.entry.assignmentId &&
        !filterSet.has(item.entry.assignmentId)
      ) {
        continue;
      }
      byId.set(item.entry.id, {
        ...item.entry,
        streaming: !isTerminalRead && item.entry.streaming,
      });
    }
    for (const buf of [
      this.activeThinkingBuf.get(ticketId),
      this.activeAssistantBuf.get(ticketId),
    ]) {
      if (!buf) continue;
      this.materializeBufferBody(buf);
      if (!buf.entry.body.trim()) continue;
      if (
        filterSet &&
        buf.entry.assignmentId &&
        !filterSet.has(buf.entry.assignmentId)
      ) {
        continue;
      }
      byId.set(buf.entry.id, { ...buf.entry, streaming: !isTerminalRead });
    }

    let entries = Array.from(byId.values()).sort((a, b) => a.seq - b.seq);

    if (isTerminalRead) {
      const terminalSucceeded =
        options?.terminalJobStatus === "done" ||
        options?.terminalJobStatus === "completed" ||
        options?.terminalJobStatus === "merged";
      entries = entries.map((entry) => {
        if (entry.kind === "tool_call" && entry.toolStatus === "running") {
          const titleLower = `${entry.toolTitle ?? ""} ${entry.body}`.toLowerCase();
          const isFinalReport =
            titleLower.includes("worker_report") ||
            titleLower.includes("worker_request_merge");
          const settledStatus: WorkerToolCallStatus =
            terminalSucceeded || isFinalReport ? "completed" : "failed";
          const settledBody = /^\[(?:tool_call|tool_call_update):running\]/i.test(entry.body)
            ? entry.body.replace(
                /^\[(?:tool_call|tool_call_update):running\]/i,
                `[tool_call_update:${settledStatus}]`,
              )
            : entry.body;
          return {
            ...entry,
            body: settledBody,
            toolStatus: settledStatus,
            toolDurationMs:
              entry.toolDurationMs ?? Math.max(0, entry.updatedAt - entry.createdAt),
            streaming: false,
          };
        }
        return entry.streaming ? { ...entry, streaming: false } : entry;
      });
    }

    // Graceful fallback for historical tickets created before migration 018
    if (entries.length === 0) {
      let seq = 1;
      for (const inp of options?.fallbackInputs ?? []) {
        entries.push({
          id: `legacy-inp-${inp.id}`,
          ticketId,
          assignmentId: null,
          seq: seq++,
          role: inp.fromHuman ? "user" : "system",
          kind: inp.fromHuman ? "user_prompt" : "system_event",
          subject: inp.kind,
          body: inp.text,
          deliveryStatus: inp.readAt
            ? "read"
            : inp.deliveredAt
              ? "delivered"
              : "queued",
          triggerId: inp.triggerId,
          streaming: false,
          createdAt: inp.createdAt,
          updatedAt: inp.deliveredAt ?? inp.createdAt,
        });
      }
      if (options?.fallbackResultSummary?.trim()) {
        const ts = options.fallbackUpdatedAt ?? Date.now();
        entries.push({
          id: `legacy-report-${ticketId}`,
          ticketId,
          assignmentId: null,
          seq: seq++,
          role: "assistant",
          kind: "progress_report",
          subject: "report",
          body: options.fallbackResultSummary.trim(),
          streaming: false,
          createdAt: ts,
          updatedAt: ts,
        });
      }
    }

    return entries.slice(-limit);
  }

  toLegacyLogMessages(entries: readonly WorkerStreamEntry[]): Array<{
    id: string;
    role: string;
    subject: string;
    body: string;
    createdAt: number;
  }> {
    return entries.map((e) => ({
      id: e.id,
      role: e.kind === "thinking" ? "reasoning" : e.role,
      subject: e.subject,
      body: e.body,
      createdAt: e.createdAt,
    }));
  }

  /**
   * Cursor-paginated session stream reader (used by MCP `worker_read_session` & handoff inspect).
   * Scope defaults to "conversation" to avoid flooding context with noisy file/shell stdout.
   */
  readSessionWindow(
    ticketId: string,
    options?: {
      afterSeq?: number;
      limit?: number;
      scope?: "conversation" | "tools" | "all";
      assignmentId?: string;
      maxBodyChars?: number;
    },
  ): {
    entries: WorkerStreamEntry[];
    hasMore: boolean;
    nextAfterSeq: number;
    totalCount: number;
  } {
    this.flushPendingPersists(ticketId);
    const afterSeq = Math.max(0, options?.afterSeq ?? 0);
    const limit = Math.min(Math.max(options?.limit ?? 20, 1), 60);
    const scope = options?.scope ?? "conversation";
    const maxBodyChars = Math.min(Math.max(options?.maxBodyChars ?? 2_000, 200), 4_000);

    const kindClause =
      scope === "conversation"
        ? `kind IN ('user_prompt', 'assistant_message', 'progress_report', 'system_event')`
        : scope === "tools"
          ? `kind = 'tool_call'`
          : `kind != 'thinking'`;

    const whereParts = [`ticket_id = ?`, `seq > ?`, kindClause];
    const params: unknown[] = [ticketId, afterSeq];
    if (options?.assignmentId) {
      whereParts.push(`assignment_id = ?`);
      params.push(options.assignmentId);
    }
    const whereSql = whereParts.join(" AND ");

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM worker_stream_entries WHERE ${whereSql}`)
      .get(...params) as { cnt: number };

    const rows = this.db
      .prepare(
        `SELECT * FROM worker_stream_entries
         WHERE ${whereSql}
         ORDER BY seq ASC
         LIMIT ?`,
      )
      .all(...params, limit + 1) as StreamRow[];

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const entries = sliced.map((r) => {
      const mapped = mapStreamRow(r);
      return {
        ...mapped,
        body:
          mapped.body.length > maxBodyChars
            ? `${mapped.body.slice(0, maxBodyChars)}…`
            : mapped.body,
      };
    });
    const nextAfterSeq =
      entries.length > 0 ? entries[entries.length - 1]!.seq : afterSeq;

    return {
      entries,
      hasMore,
      nextAfterSeq,
      totalCount: totalRow?.cnt ?? entries.length,
    };
  }

  /**
   * Keyword search over persisted ticket stream entries (used by MCP `worker_search_session`).
   */
  searchSessionEntries(
    ticketId: string,
    options: {
      query: string;
      scope?: "conversation" | "tools" | "all";
      limit?: number;
    },
  ): Array<{
    seq: number;
    kind: WorkerStreamEntryKind;
    role: WorkerStreamRole;
    assignmentId: string | null;
    subject: string;
    toolTitle: string | null;
    snippet: string;
    createdAt: number;
  }> {
    const query = options.query.trim();
    if (!query) return [];
    this.flushPendingPersists(ticketId);
    const scope = options.scope ?? "all";
    const limit = Math.min(Math.max(options.limit ?? 15, 1), 40);
    const escaped = query.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;

    const kindClause =
      scope === "conversation"
        ? `kind IN ('user_prompt', 'assistant_message', 'progress_report', 'system_event')`
        : scope === "tools"
          ? `kind = 'tool_call'`
          : `kind != 'thinking'`;

    const rows = this.db
      .prepare(
        `SELECT * FROM worker_stream_entries
         WHERE ticket_id = ?
           AND ${kindClause}
           AND (
             LOWER(body) LIKE LOWER(?) ESCAPE '\\'
             OR LOWER(COALESCE(tool_title, '')) LIKE LOWER(?) ESCAPE '\\'
             OR LOWER(COALESCE(tool_output_preview, '')) LIKE LOWER(?) ESCAPE '\\'
             OR LOWER(subject) LIKE LOWER(?) ESCAPE '\\'
           )
         ORDER BY seq DESC
         LIMIT ?`,
      )
      .all(ticketId, pattern, pattern, pattern, pattern, limit) as StreamRow[];

    return rows.map((row) => {
      const hay = [
        row.tool_title,
        row.body,
        row.tool_output_preview,
      ]
        .filter(Boolean)
        .join(" | ");
      const idx = hay.toLowerCase().indexOf(query.toLowerCase());
      let snippet = hay.slice(0, 360);
      if (idx > 80) {
        const start = Math.max(0, idx - 80);
        snippet = `${start > 0 ? "…" : ""}${hay.slice(start, start + 360)}`;
      }
      if (snippet.length >= 360) {
        snippet = `${snippet}…`;
      }
      return {
        seq: row.seq,
        kind: row.kind,
        role: row.role,
        assignmentId: row.assignment_id,
        subject: row.subject,
        toolTitle: row.tool_title,
        snippet,
        createdAt: row.created_at,
      };
    });
  }

  /**
   * TTL retention cleanup: clears bulky `thinking` text and `tool_output_preview`
   * on finished tickets (`merged` / `stopped`) older than `retentionDays`, keeping
   * conversation prompts, assistant summaries, and tool titles intact forever.
   */
  pruneExpiredStreamPayloads(
    retentionDays: number,
    now: number = Date.now(),
  ): { prunedRows: number } {
    const safeDays = Math.max(1, retentionDays);
    const cutoff = now - safeDays * 86_400_000;
    return this.db.transaction(() => {
      const prunedThinking = this.db
        .prepare(
          `UPDATE worker_stream_entries
           SET body = ''
           WHERE kind = 'thinking'
             AND length(body) > 0
             AND ticket_id IN (
               SELECT id FROM scheduling_tickets
               WHERE status IN ('merged', 'stopped')
                 AND ended_at IS NOT NULL
                 AND ended_at < ?
             )`,
        )
        .run(cutoff);
      const prunedToolOut = this.db
        .prepare(
          `UPDATE worker_stream_entries
           SET tool_output_preview = NULL
           WHERE kind = 'tool_call'
             AND tool_output_preview IS NOT NULL
             AND ticket_id IN (
               SELECT id FROM scheduling_tickets
               WHERE status IN ('merged', 'stopped')
                 AND ended_at IS NOT NULL
                 AND ended_at < ?
             )`,
        )
        .run(cutoff);
      return {
        prunedRows: prunedThinking.changes + prunedToolOut.changes,
      };
    })();
  }

  /** Flushes all buffered streaming entries to SQLite synchronously in a single transaction. */
  flushAll(): void {
    this.flushPendingPersists();
  }

  /** Flushes all pending buffered entries and stops internal flush timers. */
  close(): void {
    this.flushAll();
    if (this.persistFlushTimer) {
      clearTimeout(this.persistFlushTimer);
      this.persistFlushTimer = null;
    }
    for (const timer of this.trailingFlushTimers.values()) {
      clearTimeout(timer);
    }
    this.trailingFlushTimers.clear();
    this.pendingPersistEntries.clear();
    this.activeAssistantBuf.clear();
    this.activeThinkingBuf.clear();
    this.emittedAssistantInTurn.clear();
    this.seqCounters.clear();
  }

  getPendingPersistCount(): number {
    return this.pendingPersistEntries.size;
  }

  /** Releases the cached sequence counter for a finished/stopped/archived ticket (re-hydrated from SQLite if reopened). */
  releaseTicketSeqCounter(ticketId: string): void {
    this.flushPendingPersists(ticketId);
    this.seqCounters.delete(ticketId);
  }

  hasSeqCounter(ticketId: string): boolean {
    return this.seqCounters.has(ticketId);
  }

  getSeqCounterSize(): number {
    return this.seqCounters.size;
  }

  clearInMemory(ticketId?: string): void {
    if (!ticketId) {
      this.close();
      return;
    }
    this.flushPendingPersists(ticketId);
    this.clearTrailingTimer(ticketId);
    this.activeAssistantBuf.delete(ticketId);
    this.activeThinkingBuf.delete(ticketId);
    this.emittedAssistantInTurn.delete(ticketId);
    this.releaseTicketSeqCounter(ticketId);
  }
}
