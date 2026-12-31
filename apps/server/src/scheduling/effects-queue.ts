import type Database from "better-sqlite3";
import { redactSensitiveText } from "@gamestudio/protocol";
import type { EffectKind } from "./types.js";

/**
 * Thrown by an effect handler when backpressure (e.g. full WorkerSlots or busy serial queue)
 * prevents execution right now. Defers the effect without counting toward failure attempts.
 */
export class EffectLaterError extends Error {
  constructor(
    readonly delayMs: number,
    message = "Deferred effect due to temporary capacity or gate condition",
  ) {
    super(message);
    this.name = "EffectLaterError";
  }
}

/**
 * Thrown (or observed when `markShuttingDown()` is active) during graceful host shutdown.
 * Leaves the effect row intact in SQLite so startup recovery resumes cleanly without
 * deleting the effect or counting a host shutdown against failure/retry attempts.
 */
export class EffectShutdownAbortError extends Error {
  constructor(message = "Aborted effect during graceful host shutdown") {
    super(message);
    this.name = "EffectShutdownAbortError";
  }
}

/**
 * Thrown when an effect encounters a deterministic non-retryable configuration or
 * capability failure. Immediately dead-letters with 0 retries and triggers `onDeadLetter`.
 */
export class EffectPermanentFailureError extends Error {
  constructor(
    readonly category: string,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "EffectPermanentFailureError";
  }
}

export interface EffectRecord<TPayload = Record<string, unknown>> {
  kind: EffectKind;
  effectKey: string;
  seq: number;
  generation: number;
  payload: TPayload;
  dueAt: number;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export type EffectHandler<TPayload = Record<string, unknown>> = (
  item: EffectRecord<TPayload>,
) => Promise<void>;

export interface EffectHandlerOptions {
  concurrency?: number | (() => number);
}

/** Sentinel `due_at` marking an effect permanently dead-lettered without altering table CHECK constraints. */
export const EFFECT_DEAD_LETTER_DUE_AT = Number.MAX_SAFE_INTEGER;
export const DEFAULT_MAX_UNCAUGHT_RETRIES = 10;

export interface EffectsQueueOptions {
  sweepIntervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxUncaughtRetries?: number;
  onDeadLetter?: (item: EffectRecord, error: unknown) => void;
}

interface EffectRow {
  kind: EffectKind;
  effect_key: string;
  seq: number;
  generation: number;
  payload_json: string;
  due_at: number;
  attempts: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

interface RegisteredHandler {
  run: EffectHandler<Record<string, unknown>>;
  getConcurrency: () => number;
}

/**
 * SQLite-backed transactional outbox. Enqueue calls happen inside domain transactions and
 * wake via setImmediate/timer so side effects execute strictly after commit without 2.5s polling waits.
 */
export class EffectsQueue {
  private readonly handlers = new Map<EffectKind, RegisteredHandler>();
  private readonly prioritySorters = new Map<
    EffectKind,
    (items: EffectRecord[]) => EffectRecord[]
  >();
  private readonly inFlight = new Set<string>();
  private readonly inFlightPromises = new Set<Promise<void>>();
  private readonly activeByKind = new Map<EffectKind, number>();
  private readonly sweepIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxUncaughtRetries: number;
  private readonly onDeadLetter?: (item: EffectRecord, error: unknown) => void;
  private nextSeq = 0;
  private paused = false;
  private stopped = false;
  private shuttingDown = false;
  private wakeScheduled = false;
  private deferredTimer: ReturnType<typeof setTimeout> | null = null;
  private deferredTargetAt = Number.POSITIVE_INFINITY;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private activeDrainPromise: Promise<void> | null = null;
  private stmtEnqueue: Database.Statement | null = null;
  private stmtSelectDue: Database.Statement | null = null;
  private stmtSelectReady: Database.Statement | null = null;
  private stmtSelectNextDue: Database.Statement | null = null;
  private stmtDeleteDone: Database.Statement | null = null;

  private getStmtEnqueue(): Database.Statement {
    if (!this.stmtEnqueue) {
      this.stmtEnqueue = this.db.prepare(
        `INSERT INTO scheduling_effects (
           kind, effect_key, seq, generation, payload_json, due_at, attempts, last_error, created_at, updated_at
         ) VALUES (?, ?, ?, 1, ?, ?, 0, NULL, ?, ?)
         ON CONFLICT(kind, effect_key) DO UPDATE SET
           generation = scheduling_effects.generation + 1,
           payload_json = excluded.payload_json,
           due_at = excluded.due_at,
           attempts = 0,
           last_error = NULL,
           updated_at = excluded.updated_at`,
      );
    }
    return this.stmtEnqueue;
  }

  private getStmtSelectDue(): Database.Statement {
    if (!this.stmtSelectDue) {
      this.stmtSelectDue = this.db.prepare(
        `SELECT kind, effect_key, seq, generation, payload_json, due_at, attempts, last_error, created_at, updated_at
         FROM scheduling_effects
         WHERE due_at <= ?
         ORDER BY seq ASC
         LIMIT 64`,
      );
    }
    return this.stmtSelectDue;
  }

  private getStmtSelectReady(): Database.Statement {
    if (!this.stmtSelectReady) {
      this.stmtSelectReady = this.db.prepare(
        "SELECT kind, effect_key FROM scheduling_effects WHERE due_at <= ? ORDER BY seq ASC LIMIT 32",
      );
    }
    return this.stmtSelectReady;
  }

  private getStmtSelectNextDue(): Database.Statement {
    if (!this.stmtSelectNextDue) {
      this.stmtSelectNextDue = this.db.prepare(
        "SELECT MIN(due_at) AS next_due FROM scheduling_effects WHERE due_at > ? AND due_at < ?",
      );
    }
    return this.stmtSelectNextDue;
  }

  private getStmtDeleteDone(): Database.Statement {
    if (!this.stmtDeleteDone) {
      this.stmtDeleteDone = this.db.prepare(
        `DELETE FROM scheduling_effects
         WHERE kind = ? AND effect_key = ? AND generation = ?`,
      );
    }
    return this.stmtDeleteDone;
  }

  private resetCachedStatements(): void {
    this.stmtEnqueue = null;
    this.stmtSelectDue = null;
    this.stmtSelectReady = null;
    this.stmtSelectNextDue = null;
    this.stmtDeleteDone = null;
  }

  constructor(
    private readonly db: Database.Database,
    options: EffectsQueueOptions = {},
  ) {
    this.sweepIntervalMs = options.sweepIntervalMs ?? 2000;
    this.baseBackoffMs = options.baseBackoffMs ?? 1500;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.maxUncaughtRetries = Math.max(
      1,
      Math.floor(options.maxUncaughtRetries ?? DEFAULT_MAX_UNCAUGHT_RETRIES),
    );
    this.onDeadLetter = options.onDeadLetter;

    const maxSeqRow = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM scheduling_effects")
      .get() as { max_seq: number } | undefined;
    this.nextSeq = maxSeqRow?.max_seq ?? 0;

    if (this.sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        if (!this.stopped && !this.paused) {
          this.scheduleWake();
        }
      }, this.sweepIntervalMs);
      this.sweepTimer.unref?.();
    }
  }

  registerHandler<TPayload = Record<string, unknown>>(
    kind: EffectKind,
    handler: EffectHandler<TPayload>,
    options: EffectHandlerOptions = {},
  ): void {
    const rawConc = options.concurrency;
    const getConcurrency =
      typeof rawConc === "function"
        ? () => Math.max(1, Math.floor(rawConc()))
        : () => Math.max(1, Math.floor(rawConc ?? 1));
    this.handlers.set(kind, {
      run: handler as EffectHandler<Record<string, unknown>>,
      getConcurrency,
    });
    if (!this.stopped && !this.paused) {
      this.scheduleWake();
    }
  }

  /** 注册同 kind 就绪队列优先级排序器（默认 FIFO seq ASC） */
  registerPrioritySorter(
    kind: EffectKind,
    sorter: (items: EffectRecord[]) => EffectRecord[],
  ): void {
    this.prioritySorters.set(kind, sorter);
  }

  enqueue(
    kind: EffectKind,
    effectKey: string,
    payload: Record<string, unknown>,
    options: { delayMs?: number } = {},
  ): void {
    const now = Date.now();
    const delay = Math.max(0, options.delayMs ?? 0);
    const dueAt = now + delay;
    const seq = ++this.nextSeq;
    const payloadJson = JSON.stringify(payload);

    this.getStmtEnqueue().run(
      kind,
      effectKey,
      seq,
      payloadJson,
      dueAt,
      now,
      now,
    );

    if (!this.stopped && !this.paused) {
      if (delay > 0) {
        this.scheduleDeferredWake(dueAt);
      } else {
        this.scheduleWake();
      }
    }
  }

  pendingCount(kind?: EffectKind): number {
    if (kind) {
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS c FROM scheduling_effects WHERE kind = ? AND due_at < ?",
        )
        .get(kind, EFFECT_DEAD_LETTER_DUE_AT) as { c: number };
      return row.c;
    }
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM scheduling_effects WHERE due_at < ?")
      .get(EFFECT_DEAD_LETTER_DUE_AT) as { c: number };
    return row.c;
  }

  deadLetterCount(kind?: EffectKind): number {
    if (kind) {
      const row = this.db
        .prepare(
          "SELECT COUNT(*) AS c FROM scheduling_effects WHERE kind = ? AND due_at >= ?",
        )
        .get(kind, EFFECT_DEAD_LETTER_DUE_AT) as { c: number };
      return row.c;
    }
    const row = this.db
      .prepare("SELECT COUNT(*) AS c FROM scheduling_effects WHERE due_at >= ?")
      .get(EFFECT_DEAD_LETTER_DUE_AT) as { c: number };
    return row.c;
  }

  listDeadLetters(kind?: EffectKind): EffectRecord[] {
    const rows = (
      kind
        ? this.db
            .prepare(
              `SELECT kind, effect_key, seq, generation, payload_json, due_at, attempts, last_error, created_at, updated_at
               FROM scheduling_effects
               WHERE kind = ? AND due_at >= ?
               ORDER BY updated_at DESC`,
            )
            .all(kind, EFFECT_DEAD_LETTER_DUE_AT)
        : this.db
            .prepare(
              `SELECT kind, effect_key, seq, generation, payload_json, due_at, attempts, last_error, created_at, updated_at
               FROM scheduling_effects
               WHERE due_at >= ?
               ORDER BY updated_at DESC`,
            )
            .all(EFFECT_DEAD_LETTER_DUE_AT)
    ) as EffectRow[];
    return rows.map((row) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      } catch {
        payload = {};
      }
      return {
        kind: row.kind,
        effectKey: row.effect_key,
        seq: row.seq,
        generation: row.generation,
        payload,
        dueAt: row.due_at,
        attempts: row.attempts,
        lastError: row.last_error,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  }

  hasReadyQueuedMatching(kind: EffectKind, keyPrefix?: string): boolean {
    if (!this.db.open) return false;
    const now = Date.now();
    const rows = keyPrefix
      ? (this.db
          .prepare(
            `SELECT effect_key FROM scheduling_effects
             WHERE kind = ? AND due_at <= ? AND effect_key LIKE ? ESCAPE '\\'
             LIMIT 16`,
          )
          .all(
            kind,
            now,
            `${keyPrefix.replace(/[\\%_]/g, "\\$&")}%`,
          ) as Array<{ effect_key: string }>)
      : (this.db
          .prepare(
            `SELECT effect_key FROM scheduling_effects
             WHERE kind = ? AND due_at <= ?
             LIMIT 16`,
          )
          .all(kind, now) as Array<{ effect_key: string }>);
    return rows.some((r) => !this.inFlight.has(`${kind}::${r.effect_key}`));
  }

  pause(): void {
    this.paused = true;
  }

  /** Marks queue as tearing down so in-flight handlers preserve their outbox rows. */
  markShuttingDown(): void {
    this.shuttingDown = true;
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    if (!this.stopped) {
      this.scheduleWake();
    }
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.paused = false;
    this.shuttingDown = false;
    if (!this.sweepTimer && this.sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        if (!this.stopped && !this.paused) {
          this.scheduleWake();
        }
      }, this.sweepIntervalMs);
      this.sweepTimer.unref?.();
    }
    this.scheduleWake();
  }

  async stop(): Promise<void> {
    this.shuttingDown = true;
    this.stopped = true;
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.deferredTargetAt = Number.POSITIVE_INFINITY;
    if (this.activeDrainPromise) {
      await this.activeDrainPromise;
    }
    if (this.inFlightPromises.size > 0) {
      await Promise.allSettled([...this.inFlightPromises]);
    }
    this.resetCachedStatements();
  }

  /** Trigger an immediate check when capacity/slots open up. */
  kick(): void {
    if (!this.stopped && !this.paused) {
      this.scheduleWake();
    }
  }

  /** Immediately wakes a single deferred effect without waiting for its backoff timer. */
  rescheduleDueNow(kind: EffectKind, effectKey: string): boolean {
    if (!this.db.open) return false;
    const now = Date.now();
    const res = this.db
      .prepare(
        `UPDATE scheduling_effects
         SET due_at = MIN(due_at, ?), updated_at = ?
         WHERE kind = ? AND effect_key = ? AND due_at < ?`,
      )
      .run(now, now, kind, effectKey, EFFECT_DEAD_LETTER_DUE_AT);
    if (res.changes > 0) {
      this.kick();
      return true;
    }
    return false;
  }

  /** Immediately wakes deferred effects of a kind whose payload/metadata matches the predicate (FIFO). */
  rescheduleMatchingDueNow(
    kind: EffectKind,
    predicate: (
      payload: Record<string, unknown>,
      meta: { effectKey: string; lastError: string | null },
    ) => boolean,
    options?: { limit?: number },
  ): number {
    if (!this.db.open) return 0;
    const rows = this.db
      .prepare(
        "SELECT effect_key, payload_json, last_error FROM scheduling_effects WHERE kind = ? AND due_at < ? ORDER BY created_at ASC",
      )
      .all(kind, EFFECT_DEAD_LETTER_DUE_AT) as Array<{
      effect_key: string;
      payload_json: string;
      last_error: string | null;
    }>;
    if (rows.length === 0) return 0;

    const maxWake =
      options?.limit && options.limit > 0 ? Math.floor(options.limit) : Number.POSITIVE_INFINITY;
    const now = Date.now();
    const stmt = this.db.prepare(
      `UPDATE scheduling_effects
       SET due_at = MIN(due_at, ?), updated_at = ?
       WHERE kind = ? AND effect_key = ? AND due_at < ?`,
    );
    let updated = 0;
    this.db.transaction(() => {
      for (const row of rows) {
        if (updated >= maxWake) break;
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (
          predicate(payload, {
            effectKey: row.effect_key,
            lastError: row.last_error,
          })
        ) {
          const r = stmt.run(now, now, kind, row.effect_key, EFFECT_DEAD_LETTER_DUE_AT);
          if (r.changes > 0) updated += 1;
        }
      }
    })();
    if (updated > 0) {
      this.kick();
    }
    return updated;
  }

  private scheduleWake(): void {
    if (this.wakeScheduled || this.stopped || this.paused) {
      return;
    }
    this.wakeScheduled = true;
    setImmediate(() => {
      this.wakeScheduled = false;
      void this.drain();
    });
  }

  private scheduleDeferredWake(dueAt: number): void {
    if (this.stopped || this.paused) {
      return;
    }
    if (dueAt >= this.deferredTargetAt && this.deferredTimer) {
      return;
    }
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.deferredTargetAt = dueAt;
    const waitMs = Math.max(1, dueAt - Date.now());
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null;
      this.deferredTargetAt = Number.POSITIVE_INFINITY;
      this.scheduleWake();
    }, waitMs);
    this.deferredTimer.unref?.();
  }

  private drain(): Promise<void> {
    if (this.stopped || this.paused || !this.db.open) {
      return Promise.resolve();
    }

    const work = (async () => {
      const now = Date.now();
      const rows = this.getStmtSelectDue().all(now) as EffectRow[];

      const parsedItems: EffectRecord[] = rows.map((row) => {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          payload = {};
        }
        return {
          kind: row.kind,
          effectKey: row.effect_key,
          seq: row.seq,
          generation: row.generation,
          payload,
          dueAt: row.due_at,
          attempts: row.attempts,
          lastError: row.last_error,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });

      // 对注册了优先级排序器的 kind（如关键路径加权 launch_assignment）重排就绪项
      let orderedItems: EffectRecord[] = parsedItems;
      if (this.prioritySorters.size > 0 && parsedItems.length > 1) {
        const grouped = new Map<EffectKind, EffectRecord[]>();
        for (const it of parsedItems) {
          if (!this.prioritySorters.has(it.kind)) continue;
          const bucket = grouped.get(it.kind) ?? [];
          bucket.push(it);
          grouped.set(it.kind, bucket);
        }
        for (const [kind, bucket] of grouped.entries()) {
          if (bucket.length <= 1) continue;
          const sortedBucket = this.prioritySorters.get(kind)!(bucket);
          let cursor = 0;
          orderedItems = orderedItems.map((it) =>
            it.kind === kind ? sortedBucket[cursor++]! : it,
          );
        }
      }

      for (const item of orderedItems) {
        if (this.stopped || this.paused) break;
        const reg = this.handlers.get(item.kind);
        if (!reg) continue;
        const compositeKey = `${item.kind}::${item.effectKey}`;
        if (this.inFlight.has(compositeKey)) continue;
        const activeCount = this.activeByKind.get(item.kind) ?? 0;
        if (activeCount >= reg.getConcurrency()) continue;

        this.inFlight.add(compositeKey);
        this.activeByKind.set(item.kind, activeCount + 1);
        const execPromise = this.executeOne(item, reg.run, compositeKey);
        this.inFlightPromises.add(execPromise);
        void execPromise.finally(() => {
          this.inFlightPromises.delete(execPromise);
          this.scheduleNextWakeFromDb();
        });
      }

      this.scheduleNextWakeFromDb();
    })();

    this.activeDrainPromise = work;
    return work.finally(() => {
      if (this.activeDrainPromise === work) {
        this.activeDrainPromise = null;
      }
    });
  }

  private scheduleNextWakeFromDb(): void {
    if (this.stopped || this.paused || !this.db.open) {
      return;
    }
    const checkNow = Date.now();
    const ready = this.getStmtSelectReady().all(checkNow) as Array<{
      kind: EffectKind;
      effect_key: string;
    }>;

    const canRunAnother = ready.some((r) => {
      const reg = this.handlers.get(r.kind);
      if (!reg) return false;
      if (this.inFlight.has(`${r.kind}::${r.effect_key}`)) return false;
      const activeCount = this.activeByKind.get(r.kind) ?? 0;
      return activeCount < reg.getConcurrency();
    });
    if (canRunAnother) {
      this.scheduleWake();
      return;
    }

    const futureRow = this.getStmtSelectNextDue().get(
      checkNow,
      EFFECT_DEAD_LETTER_DUE_AT,
    ) as { next_due: number | null } | undefined;
    if (futureRow?.next_due != null) {
      this.scheduleDeferredWake(futureRow.next_due);
    }
  }

  private async executeOne(
    item: EffectRecord,
    run: EffectHandler<Record<string, unknown>>,
    compositeKey: string,
  ): Promise<void> {
    try {
      await run(item);
      if (!this.db.open || this.shuttingDown) return;
      this.getStmtDeleteDone().run(item.kind, item.effectKey, item.generation);
    } catch (err) {
      if (!this.db.open || this.shuttingDown || err instanceof EffectShutdownAbortError) {
        return;
      }
      const now = Date.now();
      if (err instanceof EffectLaterError) {
        const nextDue = now + Math.max(5, err.delayMs);
        const redactedMsg = redactSensitiveText(err.message).slice(0, 500);
        this.db
          .prepare(
            `UPDATE scheduling_effects
             SET due_at = ?, last_error = ?, updated_at = ?
             WHERE kind = ? AND effect_key = ? AND generation = ?`,
          )
          .run(nextDue, redactedMsg, now, item.kind, item.effectKey, item.generation);
        this.scheduleDeferredWake(nextDue);
      } else if (err instanceof EffectPermanentFailureError) {
        const nextAttempts = item.attempts + 1;
        const redactedMsg = redactSensitiveText(err.message).slice(0, 500);
        const deadLetterError = `[dead_letter:${err.category}] ${redactedMsg}`.slice(0, 500);
        const nextPayload: Record<string, unknown> = {
          ...item.payload,
          __deadLetter: {
            deadLetteredAt: now,
            attempts: nextAttempts,
            maxUncaughtRetries: 0,
            permanent: true,
            category: err.category,
            lastError: redactedMsg,
          },
        };
        this.db
          .prepare(
            `UPDATE scheduling_effects
             SET attempts = ?, due_at = ?, last_error = ?, payload_json = ?, updated_at = ?
             WHERE kind = ? AND effect_key = ? AND generation = ?`,
          )
          .run(
            nextAttempts,
            EFFECT_DEAD_LETTER_DUE_AT,
            deadLetterError,
            JSON.stringify(nextPayload),
            now,
            item.kind,
            item.effectKey,
            item.generation,
          );
        try {
          this.onDeadLetter?.(
            {
              ...item,
              payload: nextPayload,
              attempts: nextAttempts,
              dueAt: EFFECT_DEAD_LETTER_DUE_AT,
              lastError: deadLetterError,
              updatedAt: now,
            },
            err,
          );
        } catch {
          // Never let dead-letter observer break queue worker cleanup
        }
        return;
      } else {
        const rawMessage = err instanceof Error ? err.message : String(err);
        const message = redactSensitiveText(rawMessage).slice(0, 500);
        const nextAttempts = item.attempts + 1;
        if (nextAttempts >= this.maxUncaughtRetries) {
          const deadLetterError = `[dead_letter] max uncaught retries (${this.maxUncaughtRetries}) exceeded: ${message}`.slice(
            0,
            500,
          );
          const nextPayload: Record<string, unknown> = {
            ...item.payload,
            __deadLetter: {
              deadLetteredAt: now,
              attempts: nextAttempts,
              maxUncaughtRetries: this.maxUncaughtRetries,
              lastError: message,
            },
          };
          this.db
            .prepare(
              `UPDATE scheduling_effects
               SET attempts = ?, due_at = ?, last_error = ?, payload_json = ?, updated_at = ?
               WHERE kind = ? AND effect_key = ? AND generation = ?`,
            )
            .run(
              nextAttempts,
              EFFECT_DEAD_LETTER_DUE_AT,
              deadLetterError,
              JSON.stringify(nextPayload),
              now,
              item.kind,
              item.effectKey,
              item.generation,
            );
          try {
            this.onDeadLetter?.(
              {
                ...item,
                payload: nextPayload,
                attempts: nextAttempts,
                dueAt: EFFECT_DEAD_LETTER_DUE_AT,
                lastError: deadLetterError,
                updatedAt: now,
              },
              err,
            );
          } catch {
            // Never let dead-letter observer break queue worker cleanup
          }
          return;
        }
        const backoff = Math.min(
          this.maxBackoffMs,
          this.baseBackoffMs * Math.pow(2, Math.min(item.attempts, 8)),
        );
        const nextDue = now + backoff;
        this.db
          .prepare(
            `UPDATE scheduling_effects
             SET attempts = ?, due_at = ?, last_error = ?, updated_at = ?
             WHERE kind = ? AND effect_key = ? AND generation = ?`,
          )
          .run(nextAttempts, nextDue, message, now, item.kind, item.effectKey, item.generation);
        this.scheduleDeferredWake(nextDue);
      }
    } finally {
      this.inFlight.delete(compositeKey);
      const cur = this.activeByKind.get(item.kind) ?? 1;
      if (cur <= 1) {
        this.activeByKind.delete(item.kind);
      } else {
        this.activeByKind.set(item.kind, cur - 1);
      }
    }
  }
}
