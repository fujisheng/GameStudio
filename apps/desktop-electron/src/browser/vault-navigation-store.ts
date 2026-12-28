import crypto from "node:crypto";
import type { VaultCryptoStore } from "./vault-crypto-store.js";
import {
  normalizeExactOrigin,
  type OmniboxSuggestionItem,
  type VaultBookmarkItem,
  type VaultHistoryItem,
} from "./vault-types.js";

/**
 * Bookmark, browsing history, and omnibox suggestion store backed by VaultCryptoStore.
 */
export class VaultNavigationStore {
  constructor(private readonly store: VaultCryptoStore) {}

  countBookmarks(): number {
    const db = this.store.ensureDb();
    return Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM bookmarks").get() as { cnt?: number })?.cnt ?? 0,
    );
  }

  countHistory(): number {
    const db = this.store.ensureDb();
    return Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM history_entries").get() as { cnt?: number })?.cnt ?? 0,
    );
  }

  upsertBookmarks(items: ReadonlyArray<VaultBookmarkItem>): { imported: number; skipped: number } {
    if (items.length === 0) return { imported: 0, skipped: 0 };
    const db = this.store.ensureDb();
    const stmt = db.prepare(
      `INSERT INTO bookmarks (id, title, url, folder, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET title = excluded.title, folder = excluded.folder`,
    );
    let imported = 0;
    let skipped = 0;
    const now = this.store.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items) {
        const url = (item.url ?? "").trim();
        if (!normalizeExactOrigin(url)) {
          skipped += 1;
          continue;
        }
        const title = (item.title ?? "").trim() || url;
        stmt.run(
          item.id ?? `bm-${crypto.randomUUID().slice(0, 10)}`,
          title.slice(0, 300),
          url,
          (item.folder ?? "").slice(0, 200),
          item.source ?? "import",
          item.createdAt ?? now,
        );
        imported += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
    return { imported, skipped };
  }

  upsertHistory(items: ReadonlyArray<VaultHistoryItem>): { imported: number; skipped: number } {
    if (items.length === 0) return { imported: 0, skipped: 0 };
    const db = this.store.ensureDb();
    const stmt = db.prepare(
      `INSERT INTO history_entries (id, url, title, visit_count, last_visited_at, source)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         title = CASE WHEN excluded.title != '' THEN excluded.title ELSE history_entries.title END,
         visit_count = MAX(history_entries.visit_count, excluded.visit_count),
         last_visited_at = MAX(history_entries.last_visited_at, excluded.last_visited_at)`,
    );
    let imported = 0;
    let skipped = 0;
    const now = this.store.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items) {
        const url = (item.url ?? "").trim();
        if (!normalizeExactOrigin(url)) {
          skipped += 1;
          continue;
        }
        stmt.run(
          item.id ?? `his-${crypto.randomUUID().slice(0, 10)}`,
          url,
          (item.title ?? "").trim().slice(0, 300) || url,
          Math.max(1, Math.round(item.visitCount ?? 1)),
          item.lastVisitedAt ?? now,
          item.source ?? "import",
        );
        imported += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
    return { imported, skipped };
  }

  recordVisit(url: string, title?: string): void {
    const cleanUrl = url.trim();
    if (!normalizeExactOrigin(cleanUrl)) return;
    if (this.store.isUnavailable()) return;
    const db = this.store.ensureDb();
    const now = this.store.now();
    const cleanTitle = (title ?? "").trim().slice(0, 300);
    db.prepare(
      `INSERT INTO history_entries (id, url, title, visit_count, last_visited_at, source)
       VALUES (?, ?, ?, 1, ?, 'browsing')
       ON CONFLICT(url) DO UPDATE SET
         title = CASE WHEN excluded.title != '' THEN excluded.title ELSE history_entries.title END,
         visit_count = history_entries.visit_count + 1,
         last_visited_at = excluded.last_visited_at`,
    ).run(`his-${crypto.randomUUID().slice(0, 10)}`, cleanUrl, cleanTitle || cleanUrl, now);
  }

  queryOmniboxSuggestions(query: string, limit = 8): OmniboxSuggestionItem[] {
    if (this.store.isUnavailable()) return [];
    const db = this.store.ensureDb();
    const q = query.trim().toLowerCase();
    const maxItems = Math.max(1, Math.min(20, Math.round(limit)));
    const pattern = `%${q}%`;

    const bmRows = (
      q
        ? db
            .prepare(
              "SELECT title, url, source FROM bookmarks WHERE LOWER(title) LIKE ? OR LOWER(url) LIKE ? ORDER BY created_at DESC LIMIT ?",
            )
            .all(pattern, pattern, maxItems)
        : db
            .prepare(
              "SELECT title, url, source FROM bookmarks ORDER BY created_at DESC LIMIT ?",
            )
            .all(maxItems)
    ) as unknown as Array<{ title: string; url: string; source: string }>;

    const hisRows = (
      q
        ? db
            .prepare(
              "SELECT title, url, source FROM history_entries WHERE LOWER(title) LIKE ? OR LOWER(url) LIKE ? ORDER BY last_visited_at DESC LIMIT ?",
            )
            .all(pattern, pattern, maxItems)
        : db
            .prepare(
              "SELECT title, url, source FROM history_entries ORDER BY last_visited_at DESC LIMIT ?",
            )
            .all(maxItems)
    ) as unknown as Array<{ title: string; url: string; source: string }>;

    const out: OmniboxSuggestionItem[] = [];
    const seen = new Set<string>();
    for (const r of bmRows) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      out.push({ kind: "bookmark", title: r.title, url: r.url, source: r.source });
      if (out.length >= maxItems) return out;
    }
    for (const r of hisRows) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      out.push({ kind: "history", title: r.title, url: r.url, source: r.source });
      if (out.length >= maxItems) return out;
    }
    return out;
  }
}
