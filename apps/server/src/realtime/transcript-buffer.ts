import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { TranscriptEventKind } from "@gamestudio/protocol";

/** 待合并写入 SQLite 的流式转写增量事件 */
export interface TranscriptDeltaInput {
  runId: string;
  seq: number;
  eventKind: TranscriptEventKind;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  payload?: Record<string, unknown>;
  externalSessionId?: string;
  ts: number;
  projectId?: string;
  taskId?: string;
  memberId?: string;
}

export interface TranscriptFlushStats {
  transactionCount: number;
  runIds: string[];
  messageWritesByRun: Record<string, number>;
}

export const DEFAULT_MAX_OPEN_SEGMENT_BYTES = 256 * 1024;
export const DEFAULT_MAX_PENDING_BY_SEQ = 2000;
export const DEFAULT_MAX_COMMITTED_SEQS_IN_EPOCH = 2000;

export interface TranscriptCoalescerOptions {
  onFlush?: (stats: TranscriptFlushStats) => void;
  /** Maximum number of entries retained in writesByRun diagnostic map (FIFO, default 500). */
  maxWritesByRunEntries?: number;
  /** Maximum UTF-8 byte size for openAssistant/openThinking buffers per turn (default 256 KB). */
  maxOpenSegmentBytes?: number;
  /** Maximum FIFO entries retained in pendingBySeq per run (default 2000). */
  maxPendingBySeqEntries?: number;
  /** Maximum FIFO entries retained in committedSeqsInEpoch per run (default 2000). */
  maxCommittedSeqsEntries?: number;
}

interface OpenTextSegment {
  messageId: string;
  text: string;
  firstSeq: number;
  lastSeq: number;
  sourceExternalId: string;
  truncated?: boolean;
}

function truncateUtf8Bytes(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (maxBytes <= 0 || !text) {
    return { text: "", truncated: Boolean(text) };
  }
  if (text.length * 3 <= maxBytes) {
    return { text, truncated: false };
  }
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { text, truncated: false };
  }
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    let sliceEnd = mid;
    if (sliceEnd > 0) {
      const lastUnit = text.charCodeAt(sliceEnd - 1);
      if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
        sliceEnd -= 1;
      }
    }
    const bytes = Buffer.byteLength(text.slice(0, sliceEnd), "utf8");
    if (bytes <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let end = lo;
  if (end > 0) {
    const lastUnit = text.charCodeAt(end - 1);
    if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
      end -= 1;
    }
  }
  return { text: text.slice(0, end), truncated: true };
}

interface RunMeta {
  projectId: string;
  taskId: string;
  memberId: string;
}

interface RunTranscriptState {
  runId: string;
  meta: RunMeta | null;
  conversationId: string | null;
  pendingBySeq: Map<number, TranscriptDeltaInput>;
  committedSeqsInEpoch: Set<number>;
  turnIndex: number;
  segmentIndex: number;
  openAssistant: OpenTextSegment | null;
  openThinking: OpenTextSegment | null;
}

const IMMEDIATE_FLUSH_KINDS = new Set<TranscriptEventKind>([
  "tool_use",
  "tool_result",
  "turn_done",
]);

/**
 * 500ms 合并缓冲流式转写写入器：
 * - 内存中按 (runId, seq) 去重缓冲 `assistant_delta` / `thinking_summary`
 * - 定时在单个 SQLite 事务中批量聚合追加或更新同回合 `messages` 行，避免机械盘 NAS IOPS 写放大
 * - 收到 `tool_use` / `tool_result` / `turn_done` 或 Run 结束时立即强制刷盘
 */
export class TranscriptCoalescer {
  private readonly flushIntervalMs: number;
  private readonly maxWritesByRunEntries: number;
  private readonly maxOpenSegmentBytes: number;
  private readonly maxPendingBySeqEntries: number;
  private readonly maxCommittedSeqsEntries: number;
  private readonly options: TranscriptCoalescerOptions;
  private readonly states = new Map<string, RunTranscriptState>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  totalTransactions = 0;
  readonly writesByRun = new Map<string, number>();

  constructor(
    private readonly db: Database.Database,
    flushIntervalMs = 500,
    options: TranscriptCoalescerOptions = {},
  ) {
    this.flushIntervalMs = Math.max(20, Math.trunc(flushIntervalMs));
    this.maxWritesByRunEntries = Math.max(
      1,
      Math.trunc(options.maxWritesByRunEntries ?? 500),
    );
    this.maxOpenSegmentBytes = Math.max(
      1,
      Math.trunc(options.maxOpenSegmentBytes ?? DEFAULT_MAX_OPEN_SEGMENT_BYTES),
    );
    this.maxPendingBySeqEntries = Math.max(
      1,
      Math.trunc(options.maxPendingBySeqEntries ?? DEFAULT_MAX_PENDING_BY_SEQ),
    );
    this.maxCommittedSeqsEntries = Math.max(
      1,
      Math.trunc(
        options.maxCommittedSeqsEntries ?? DEFAULT_MAX_COMMITTED_SEQS_IN_EPOCH,
      ),
    );
    this.options = options;
  }

  /** 推入一条来自 Runner WS 的实时流式事件 */
  pushDelta(ev: TranscriptDeltaInput): void {
    if (this.stopped) {
      return;
    }
    const state = this.getOrCreateState(ev);

    // 检测到新会话启动且 seq 从低位重新开始时重置同 epoch 去重集
    if (
      ev.eventKind === "session_init" &&
      state.committedSeqsInEpoch.has(ev.seq)
    ) {
      state.committedSeqsInEpoch.clear();
    }

    if (state.committedSeqsInEpoch.has(ev.seq)) {
      return;
    }

    const boundedEv =
      (ev.eventKind === "assistant_delta" || ev.eventKind === "thinking_summary") &&
      ev.text &&
      ev.text.length * 3 > this.maxOpenSegmentBytes
        ? { ...ev, text: truncateUtf8Bytes(ev.text, this.maxOpenSegmentBytes).text }
        : ev;

    if (state.pendingBySeq.has(boundedEv.seq)) {
      state.pendingBySeq.delete(boundedEv.seq);
    }
    state.pendingBySeq.set(boundedEv.seq, boundedEv);
    while (state.pendingBySeq.size > this.maxPendingBySeqEntries) {
      const oldestSeq = state.pendingBySeq.keys().next().value;
      if (oldestSeq === undefined) break;
      state.pendingBySeq.delete(oldestSeq);
    }

    if (IMMEDIATE_FLUSH_KINDS.has(boundedEv.eventKind)) {
      this.flushRunsSync([boundedEv.runId]);
      return;
    }

    this.ensureTimerScheduled();
  }

  /** 立即刷盘指定 Run 的全部未落盘片段 */
  async flushRun(runId: string): Promise<void> {
    this.flushRunsSync([runId]);
  }

  /** 立即在单个事务中刷盘当前全部待落盘 Run */
  async flushAll(): Promise<void> {
    const dirtyRunIds: string[] = [];
    for (const [runId, state] of this.states) {
      if (state.pendingBySeq.size > 0) {
        dirtyRunIds.push(runId);
      }
    }
    if (dirtyRunIds.length > 0) {
      this.flushRunsSync(dirtyRunIds);
    } else {
      this.clearTimerIfIdle();
    }
  }

  /** 清理已进入终态的 Run 内存状态与去重集，并按 FIFO 上限（默认 500）裁剪 writesByRun */
  evictRun(runId: string): void {
    this.states.delete(runId);
    this.trimWritesByRunCap();
    this.clearTimerIfIdle();
  }

  private trimWritesByRunCap(): void {
    while (this.writesByRun.size > this.maxWritesByRunEntries) {
      let victimKey: string | undefined;
      for (const candidate of this.writesByRun.keys()) {
        if (!this.states.has(candidate)) {
          victimKey = candidate;
          break;
        }
      }
      if (victimKey === undefined) {
        victimKey = this.writesByRun.keys().next().value;
      }
      if (victimKey === undefined) {
        break;
      }
      this.writesByRun.delete(victimKey);
    }
  }

  hasRunState(runId: string): boolean {
    return this.states.has(runId);
  }

  /** 停止定时器并刷盘全部剩余缓冲 */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flushAll();
  }

  private getOrCreateState(ev: TranscriptDeltaInput): RunTranscriptState {
    let state = this.states.get(ev.runId);
    if (!state) {
      state = {
        runId: ev.runId,
        meta:
          ev.projectId && ev.taskId && ev.memberId
            ? {
                projectId: ev.projectId,
                taskId: ev.taskId,
                memberId: ev.memberId,
              }
            : null,
        conversationId: null,
        pendingBySeq: new Map(),
        committedSeqsInEpoch: new Set(),
        turnIndex: 0,
        segmentIndex: 0,
        openAssistant: null,
        openThinking: null,
      };
      this.states.set(ev.runId, state);
    } else if (!state.meta && ev.projectId && ev.taskId && ev.memberId) {
      state.meta = {
        projectId: ev.projectId,
        taskId: ev.taskId,
        memberId: ev.memberId,
      };
    }
    return state;
  }

  private ensureTimerScheduled(): void {
    if (this.stopped || this.flushTimer) {
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const dirtyRunIds: string[] = [];
      for (const [runId, state] of this.states) {
        if (state.pendingBySeq.size > 0) {
          dirtyRunIds.push(runId);
        }
      }
      if (dirtyRunIds.length > 0) {
        this.flushRunsSync(dirtyRunIds);
      }
    }, this.flushIntervalMs);
    this.flushTimer.unref();
  }

  private clearTimerIfIdle(): void {
    if (!this.flushTimer) {
      return;
    }
    for (const state of this.states.values()) {
      if (state.pendingBySeq.size > 0) {
        return;
      }
    }
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }

  private flushRunsSync(targetRunIds: string[]): void {
    const batches: Array<{
      state: RunTranscriptState;
      events: TranscriptDeltaInput[];
    }> = [];

    for (const runId of targetRunIds) {
      const state = this.states.get(runId);
      if (!state || state.pendingBySeq.size === 0) {
        continue;
      }
      const events = [...state.pendingBySeq.values()].sort(
        (a, b) => a.seq - b.seq,
      );
      state.pendingBySeq.clear();
      for (const ev of events) {
        if (state.committedSeqsInEpoch.has(ev.seq)) {
          state.committedSeqsInEpoch.delete(ev.seq);
        }
        state.committedSeqsInEpoch.add(ev.seq);
        while (state.committedSeqsInEpoch.size > this.maxCommittedSeqsEntries) {
          const oldestCommitted = state.committedSeqsInEpoch.values().next().value;
          if (oldestCommitted === undefined) break;
          state.committedSeqsInEpoch.delete(oldestCommitted);
        }
      }
      batches.push({ state, events });
    }

    if (batches.length === 0) {
      this.clearTimerIfIdle();
      return;
    }

    const messageWritesByRun: Record<string, number> = {};

    const writeBatchTx = this.db.transaction(() => {
      const insertMessageStmt = this.db.prepare(
        `INSERT INTO messages (
           id, conversation_id, sender_member_id, sender_kind, msg_type,
           body_md, payload_json, source_external_id, turn_pair_id,
           reply_to_message_id, created_at
         )
         VALUES (?, ?, ?, 'agent', ?, ?, ?, ?, NULL, NULL, ?)`,
      );
      const updateMessageStmt = this.db.prepare(
        "UPDATE messages SET body_md = ?, payload_json = ? WHERE id = ?",
      );
      const findByExternalStmt = this.db.prepare(
        "SELECT id, body_md FROM messages WHERE conversation_id = ? AND source_external_id = ? LIMIT 1",
      );
      const updateRunActivityStmt = this.db.prepare(
        `UPDATE task_runs
         SET external_session_id = COALESCE(?, external_session_id),
             last_activity_at = ?
         WHERE id = ?`,
      );

      for (const { state, events } of batches) {
        const meta = this.resolveRunMeta(state);
        if (!meta) {
          continue;
        }
        const conversationId = this.resolveConversationId(state, meta);

        let latestExternalSessionId: string | null = null;
        let latestTs = 0;

        let assistantAcc = "";
        let assistantFirstSeq = -1;
        let assistantLastSeq = -1;
        let assistantTs = 0;

        let thinkingAcc = "";
        let thinkingFirstSeq = -1;
        let thinkingLastSeq = -1;
        let thinkingTs = 0;

        const recordWrite = () => {
          messageWritesByRun[state.runId] =
            (messageWritesByRun[state.runId] ?? 0) + 1;
          this.writesByRun.set(
            state.runId,
            (this.writesByRun.get(state.runId) ?? 0) + 1,
          );
          this.trimWritesByRunCap();
        };

        const flushAccumulatedChannel = (channel: "assistant" | "thinking") => {
          const isAssistant = channel === "assistant";
          const accText = isAssistant ? assistantAcc : thinkingAcc;
          if (!accText) {
            return;
          }

          const firstSeq = isAssistant ? assistantFirstSeq : thinkingFirstSeq;
          const lastSeq = isAssistant ? assistantLastSeq : thinkingLastSeq;
          const ts = isAssistant ? assistantTs : thinkingTs;
          const openSeg = isAssistant ? state.openAssistant : state.openThinking;

          if (openSeg) {
            openSeg.lastSeq = lastSeq;
            if (!openSeg.truncated) {
              const clamped = truncateUtf8Bytes(
                openSeg.text + accText,
                this.maxOpenSegmentBytes,
              );
              openSeg.text = clamped.text;
              openSeg.truncated = clamped.truncated;
              const payloadJson = JSON.stringify({
                runId: state.runId,
                eventKind: isAssistant ? "assistant_delta" : "thinking_summary",
                turnIndex: state.turnIndex,
                segmentIndex: state.segmentIndex,
                firstSeq: openSeg.firstSeq,
                lastSeq: openSeg.lastSeq,
                ...(clamped.truncated ? { truncated: true } : {}),
              });
              updateMessageStmt.run(openSeg.text, payloadJson, openSeg.messageId);
              recordWrite();
            }
          } else {
            const sourceExternalId = `transcript:${state.runId}:turn:${state.turnIndex}:seg:${state.segmentIndex}:${channel}`;
            const existing = findByExternalStmt.get(
              conversationId,
              sourceExternalId,
            ) as { id: string; body_md: string } | undefined;

            if (existing) {
              const clamped = truncateUtf8Bytes(
                existing.body_md + accText,
                this.maxOpenSegmentBytes,
              );
              const payloadJson = JSON.stringify({
                runId: state.runId,
                eventKind: isAssistant ? "assistant_delta" : "thinking_summary",
                turnIndex: state.turnIndex,
                segmentIndex: state.segmentIndex,
                firstSeq,
                lastSeq,
                ...(clamped.truncated ? { truncated: true } : {}),
              });
              updateMessageStmt.run(clamped.text, payloadJson, existing.id);
              recordWrite();
              const nextSeg: OpenTextSegment = {
                messageId: existing.id,
                text: clamped.text,
                firstSeq,
                lastSeq,
                sourceExternalId,
                truncated: clamped.truncated,
              };
              if (isAssistant) {
                state.openAssistant = nextSeg;
              } else {
                state.openThinking = nextSeg;
              }
            } else {
              const clamped = truncateUtf8Bytes(accText, this.maxOpenSegmentBytes);
              const msgId = crypto.randomUUID();
              const payloadJson = JSON.stringify({
                runId: state.runId,
                eventKind: isAssistant ? "assistant_delta" : "thinking_summary",
                turnIndex: state.turnIndex,
                segmentIndex: state.segmentIndex,
                firstSeq,
                lastSeq,
                ...(clamped.truncated ? { truncated: true } : {}),
              });
              insertMessageStmt.run(
                msgId,
                conversationId,
                meta.memberId,
                "chat",
                clamped.text,
                payloadJson,
                sourceExternalId,
                ts || Date.now(),
              );
              recordWrite();
              const nextSeg: OpenTextSegment = {
                messageId: msgId,
                text: clamped.text,
                firstSeq,
                lastSeq,
                sourceExternalId,
                truncated: clamped.truncated,
              };
              if (isAssistant) {
                state.openAssistant = nextSeg;
              } else {
                state.openThinking = nextSeg;
              }
            }
          }

          if (isAssistant) {
            assistantAcc = "";
            assistantFirstSeq = -1;
            assistantLastSeq = -1;
          } else {
            thinkingAcc = "";
            thinkingFirstSeq = -1;
            thinkingLastSeq = -1;
          }
        };

        for (const ev of events) {
          if (ev.ts > latestTs) {
            latestTs = ev.ts;
          }
          const extId =
            ev.externalSessionId ??
            (typeof ev.payload?.externalSessionId === "string"
              ? ev.payload.externalSessionId
              : null);
          if (extId) {
            latestExternalSessionId = extId;
          }

          if (ev.eventKind === "assistant_delta") {
            if (ev.text) {
              if (assistantFirstSeq < 0) {
                assistantFirstSeq = ev.seq;
                assistantTs = ev.ts;
              }
              if (
                !state.openAssistant?.truncated &&
                Buffer.byteLength(assistantAcc, "utf8") < this.maxOpenSegmentBytes
              ) {
                assistantAcc += ev.text;
              }
              assistantLastSeq = ev.seq;
            }
          } else if (ev.eventKind === "thinking_summary") {
            if (ev.text) {
              if (thinkingFirstSeq < 0) {
                thinkingFirstSeq = ev.seq;
                thinkingTs = ev.ts;
              }
              if (
                !state.openThinking?.truncated &&
                Buffer.byteLength(thinkingAcc, "utf8") < this.maxOpenSegmentBytes
              ) {
                thinkingAcc += ev.text;
              }
              thinkingLastSeq = ev.seq;
            }
          } else if (
            ev.eventKind === "tool_use" ||
            ev.eventKind === "tool_result"
          ) {
            // 遇到工具块前先把此前缓冲文本落盘并切分段落，保持消息时间顺序完全准确
            flushAccumulatedChannel("thinking");
            flushAccumulatedChannel("assistant");
            state.openThinking = null;
            state.openAssistant = null;
            state.segmentIndex += 1;

            const sourceExternalId = `transcript:${state.runId}:turn:${state.turnIndex}:seq:${ev.seq}:${ev.eventKind}`;
            const dup = findByExternalStmt.get(conversationId, sourceExternalId);
            if (!dup) {
              const bodyMd =
                ev.text ??
                (ev.toolName
                  ? `[${ev.eventKind}] ${ev.toolName}`
                  : `[${ev.eventKind}]`);
              insertMessageStmt.run(
                crypto.randomUUID(),
                conversationId,
                meta.memberId,
                "tool_event",
                bodyMd,
                JSON.stringify({
                  runId: state.runId,
                  eventKind: ev.eventKind,
                  seq: ev.seq,
                  toolName: ev.toolName ?? null,
                  toolCallId: ev.toolCallId ?? null,
                  ...(ev.payload ?? {}),
                }),
                sourceExternalId,
                ev.ts,
              );
              recordWrite();
            }
          } else if (ev.eventKind === "turn_done") {
            flushAccumulatedChannel("thinking");
            flushAccumulatedChannel("assistant");
            state.openThinking = null;
            state.openAssistant = null;
            state.turnIndex += 1;
            state.segmentIndex = 0;
          }
        }

        flushAccumulatedChannel("thinking");
        flushAccumulatedChannel("assistant");

        updateRunActivityStmt.run(
          latestExternalSessionId,
          latestTs || Date.now(),
          state.runId,
        );
      }
    });

    writeBatchTx();
    this.totalTransactions += 1;
    this.clearTimerIfIdle();

    this.options.onFlush?.({
      transactionCount: this.totalTransactions,
      runIds: batches.map((b) => b.state.runId),
      messageWritesByRun,
    });
  }

  private resolveRunMeta(state: RunTranscriptState): RunMeta | null {
    if (state.meta) {
      return state.meta;
    }
    const row = this.db
      .prepare(
        "SELECT project_id, task_id, member_id FROM task_runs WHERE id = ? LIMIT 1",
      )
      .get(state.runId) as
      | { project_id: string; task_id: string; member_id: string }
      | undefined;

    if (!row) {
      return null;
    }
    state.meta = {
      projectId: row.project_id,
      taskId: row.task_id,
      memberId: row.member_id,
    };
    return state.meta;
  }

  private resolveConversationId(
    state: RunTranscriptState,
    meta: RunMeta,
  ): string {
    if (state.conversationId) {
      return state.conversationId;
    }
    const nowMs = Date.now();
    this.db
      .prepare(
        `INSERT INTO conversations (id, project_id, task_id, kind, created_at)
         VALUES (?, ?, ?, 'task_session', ?)
         ON CONFLICT(task_id, kind) DO NOTHING`,
      )
      .run(crypto.randomUUID(), meta.projectId, meta.taskId, nowMs);

    const row = this.db
      .prepare(
        "SELECT id FROM conversations WHERE task_id = ? AND kind = 'task_session' LIMIT 1",
      )
      .get(meta.taskId) as { id: string };

    state.conversationId = row.id;
    return row.id;
  }
}
