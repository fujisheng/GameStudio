import type Database from "better-sqlite3";
import {
  INBOX_GLOBAL_SCOPE_KEY,
  normalizeInboxReadItemKey,
  type InboxItemReadOverride,
  type InboxItemReadStateValue,
  type InboxReadState,
} from "@gamestudio/protocol";

const MAX_ITEM_OVERRIDES = 500;

interface WatermarkRow {
  scope_key: string;
  read_all_before_ts: number;
}

interface ItemReadRow {
  item_key: string;
  project_id: string | null;
  state: InboxItemReadStateValue;
  updated_at: number;
}

export interface MarkAllInboxReadResult {
  scopeKey: string;
  readAllBeforeTs: number;
  clearedUnreadOverrides: number;
  readState: InboxReadState;
}

export interface SetInboxItemReadStateResult {
  itemKey: string;
  state: InboxItemReadStateValue;
  updatedAt: number;
  readState: InboxReadState;
}

/**
 * Persists per-user inbox read watermarks and per-item read/unread overrides
 * (covering non-org_delivery sources such as `task_reports` and `orca_worker_jobs`).
 */
export class InboxReadStateService {
  constructor(private readonly db: Database.Database) {}

  getReadState(userId: string): InboxReadState {
    const watermarkRows = this.db
      .prepare(
        `SELECT scope_key, read_all_before_ts
         FROM user_inbox_watermarks
         WHERE user_id = ?`,
      )
      .all(userId) as WatermarkRow[];

    const watermarkByScope: Record<string, number> = {};
    for (const row of watermarkRows) {
      if (Number.isFinite(row.read_all_before_ts)) {
        watermarkByScope[row.scope_key] = row.read_all_before_ts;
      }
    }

    const overrideRows = this.db
      .prepare(
        `SELECT item_key, project_id, state, updated_at
         FROM user_inbox_item_reads
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(userId, MAX_ITEM_OVERRIDES) as ItemReadRow[];

    const itemOverrides: Record<string, InboxItemReadOverride> = {};
    for (const row of overrideRows) {
      itemOverrides[row.item_key] = {
        state: row.state,
        updatedAt: row.updated_at,
        projectId: row.project_id ?? null,
      };
    }

    return { watermarkByScope, itemOverrides };
  }

  markAllRead(
    userId: string,
    projectId?: string,
    upToTs?: number,
  ): MarkAllInboxReadResult {
    const now = Date.now();
    const targetTs =
      typeof upToTs === "number" && Number.isFinite(upToTs) && upToTs >= 0
        ? Math.floor(upToTs)
        : now;
    const scopeKey =
      projectId && projectId.trim().length > 0
        ? projectId.trim()
        : INBOX_GLOBAL_SCOPE_KEY;
    const clearCutoff = Math.max(targetTs, now);

    const txn = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO user_inbox_watermarks (user_id, scope_key, read_all_before_ts, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, scope_key) DO UPDATE SET
             read_all_before_ts = MAX(user_inbox_watermarks.read_all_before_ts, excluded.read_all_before_ts),
             updated_at = MAX(user_inbox_watermarks.updated_at, excluded.updated_at)`,
        )
        .run(userId, scopeKey, targetTs, now);

      const wmRow = this.db
        .prepare(
          `SELECT read_all_before_ts
           FROM user_inbox_watermarks
           WHERE user_id = ? AND scope_key = ?
           LIMIT 1`,
        )
        .get(userId, scopeKey) as { read_all_before_ts: number } | undefined;

      const effectiveTs = wmRow?.read_all_before_ts ?? targetTs;

      let clearedUnreadOverrides = 0;
      if (scopeKey === INBOX_GLOBAL_SCOPE_KEY) {
        clearedUnreadOverrides = this.db
          .prepare(
            `DELETE FROM user_inbox_item_reads
             WHERE user_id = ? AND state = 'unread' AND updated_at <= ?`,
          )
          .run(userId, clearCutoff).changes;
      } else {
        clearedUnreadOverrides = this.db
          .prepare(
            `DELETE FROM user_inbox_item_reads
             WHERE user_id = ? AND project_id = ? AND state = 'unread' AND updated_at <= ?`,
          )
          .run(userId, scopeKey, clearCutoff).changes;
      }

      return { effectiveTs, clearedUnreadOverrides };
    });

    const { effectiveTs, clearedUnreadOverrides } = txn();
    return {
      scopeKey,
      readAllBeforeTs: effectiveTs,
      clearedUnreadOverrides,
      readState: this.getReadState(userId),
    };
  }

  setItemReadState(
    userId: string,
    rawItemKey: string,
    state: InboxItemReadStateValue,
    projectId?: string | null,
  ): SetInboxItemReadStateResult {
    const itemKey = normalizeInboxReadItemKey(rawItemKey);
    const normalizedProjectId =
      projectId && projectId.trim().length > 0 ? projectId.trim() : null;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO user_inbox_item_reads (user_id, item_key, project_id, state, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, item_key) DO UPDATE SET
           state = excluded.state,
           project_id = COALESCE(excluded.project_id, user_inbox_item_reads.project_id),
           updated_at = MAX(user_inbox_item_reads.updated_at + 1, excluded.updated_at)`,
      )
      .run(userId, itemKey, normalizedProjectId, state, now);

    const row = this.db
      .prepare(
        `SELECT updated_at
         FROM user_inbox_item_reads
         WHERE user_id = ? AND item_key = ?
         LIMIT 1`,
      )
      .get(userId, itemKey) as { updated_at: number } | undefined;

    return {
      itemKey,
      state,
      updatedAt: row?.updated_at ?? now,
      readState: this.getReadState(userId),
    };
  }
}
