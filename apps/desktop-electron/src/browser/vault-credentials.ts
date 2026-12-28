import crypto from "node:crypto";
import type { VaultCryptoStore } from "./vault-crypto-store.js";
import {
  VaultError,
  chmodSafe,
  extractHost,
  makeUsernameHint,
  normalizeExactOrigin,
  redactVaultError,
  type CredentialRow,
  type VaultCredentialSecret,
  type VaultCredentialSummary,
  type VaultOriginHint,
} from "./vault-types.js";

/**
 * Encrypted credential & never-save-origin repository backed by VaultCryptoStore.
 */
export class VaultCredentialStore {
  constructor(private readonly store: VaultCryptoStore) {}

  countCredentials(): number {
    const db = this.store.ensureDb();
    return Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM credentials").get() as { cnt?: number })?.cnt ?? 0,
    );
  }

  countNeverSaveOrigins(): number {
    const db = this.store.ensureDb();
    return Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM never_save_origins").get() as { cnt?: number })?.cnt ?? 0,
    );
  }

  listSummaries(query?: string): VaultCredentialSummary[] {
    if (this.store.isUnavailable()) return [];
    const db = this.store.ensureDb();
    const q = (query ?? "").trim().toLowerCase();
    const rows = db
      .prepare(
        "SELECT id, origin, host, username_hint, source, created_at, updated_at, last_used_at FROM credentials ORDER BY updated_at DESC",
      )
      .all() as unknown as Array<Omit<CredentialRow, "ciphertext" | "iv" | "auth_tag">>;
    const filtered = q
      ? rows.filter(
          (r) =>
            r.origin.toLowerCase().includes(q) ||
            r.host.toLowerCase().includes(q) ||
            r.username_hint.toLowerCase().includes(q),
        )
      : rows;
    return filtered.map((r) => ({
      id: r.id,
      origin: r.origin,
      host: r.host,
      usernameHint: r.username_hint,
      source: r.source,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
      lastUsedAt: r.last_used_at !== null ? Number(r.last_used_at) : null,
    }));
  }

  listOriginHints(rawUrlOrOrigin: string): VaultOriginHint[] {
    const origin = normalizeExactOrigin(rawUrlOrOrigin);
    if (!origin) return [];
    if (this.store.isUnavailable()) return [];
    const db = this.store.ensureDb();
    const rows = db
      .prepare(
        "SELECT id, origin, host, username_hint, updated_at FROM credentials WHERE origin = ? ORDER BY COALESCE(last_used_at, updated_at) DESC",
      )
      .all(origin) as unknown as Array<{
      id: string;
      origin: string;
      host: string;
      username_hint: string;
      updated_at: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      origin: r.origin,
      host: r.host,
      usernameHint: r.username_hint,
      updatedAt: Number(r.updated_at),
    }));
  }

  isNeverSaveOrigin(rawUrlOrOrigin: string): boolean {
    const origin = normalizeExactOrigin(rawUrlOrOrigin);
    if (!origin) return true;
    if (this.store.isUnavailable()) return false;
    const db = this.store.ensureDb();
    const row = db
      .prepare("SELECT origin FROM never_save_origins WHERE origin = ?")
      .get(origin) as { origin?: string } | undefined;
    return Boolean(row?.origin);
  }

  addNeverSaveOrigin(rawUrlOrOrigin: string): string {
    const origin = normalizeExactOrigin(rawUrlOrOrigin);
    if (!origin) {
      throw new VaultError("INVALID_ORIGIN", "无效的站点地址（仅支持 http/https）。");
    }
    const db = this.store.ensureDb();
    db.prepare(
      "INSERT OR REPLACE INTO never_save_origins (origin, created_at) VALUES (?, ?)",
    ).run(origin, this.store.now());
    return origin;
  }

  removeNeverSaveOrigin(rawUrlOrOrigin: string): boolean {
    const origin = normalizeExactOrigin(rawUrlOrOrigin) ?? rawUrlOrOrigin.trim();
    const db = this.store.ensureDb();
    const res = db
      .prepare("DELETE FROM never_save_origins WHERE origin = ?")
      .run(origin);
    return Number(res.changes ?? 0) > 0;
  }

  listNeverSaveOrigins(): Array<{ origin: string; createdAt: number }> {
    if (this.store.isUnavailable()) return [];
    const db = this.store.ensureDb();
    const rows = db
      .prepare("SELECT origin, created_at FROM never_save_origins ORDER BY created_at DESC")
      .all() as unknown as Array<{ origin: string; created_at: number }>;
    return rows.map((r) => ({ origin: r.origin, createdAt: Number(r.created_at) }));
  }

  checkCredentialMatch(
    rawUrlOrOrigin: string,
    username: string,
    password: string,
  ): { status: "new" | "unchanged" | "updated"; existingId: string | null } {
    const origin = normalizeExactOrigin(rawUrlOrOrigin);
    if (!origin) return { status: "new", existingId: null };
    if (!this.store.primitives.isEncryptionAvailable()) {
      return { status: "new", existingId: null };
    }
    this.store.checkLockTimeout();
    if (this.store.isLocked()) {
      return { status: "new", existingId: null };
    }
    if (this.store.isUnavailable()) {
      return { status: "new", existingId: null };
    }
    const db = this.store.ensureDb();
    const normalizedUser = username.trim();
    const rows = db
      .prepare("SELECT * FROM credentials WHERE origin = ?")
      .all(origin) as unknown as CredentialRow[];
    if (rows.length === 0) return { status: "new", existingId: null };
    const dek = this.store.requireDek(false);
    for (const row of rows) {
      const dec = this.store.decryptRow(dek, row);
      if (dec.username.trim().toLowerCase() === normalizedUser.toLowerCase()) {
        if (dec.password === password) {
          return { status: "unchanged", existingId: row.id };
        }
        return { status: "updated", existingId: row.id };
      }
    }
    return { status: "new", existingId: null };
  }

  saveOrUpdateCredential(input: {
    id?: string;
    origin: string;
    username: string;
    password: string;
    note?: string;
    source?: string;
  }): { summary: VaultCredentialSummary; action: "created" | "updated" | "unchanged" } {
    const origin = normalizeExactOrigin(input.origin);
    if (!origin) {
      throw new VaultError("INVALID_ORIGIN", "无效的站点地址（仅支持 http/https）。");
    }
    if (!input.password) {
      throw new VaultError("EMPTY_PASSWORD", "密码不能为空。");
    }
    const db = this.store.ensureDb();
    const dek = this.store.requireDek(false);
    const now = this.store.now();
    const username = input.username.trim();
    const note = (input.note ?? "").trim();
    const source = (input.source ?? "manual").trim() || "manual";
    const host = extractHost(origin);
    const hint = makeUsernameHint(username);

    let targetRow: CredentialRow | null = null;
    if (input.id) {
      targetRow =
        (db.prepare("SELECT * FROM credentials WHERE id = ?").get(input.id) as unknown as
          | CredentialRow
          | undefined) ?? null;
    } else {
      const existingRows = db
        .prepare("SELECT * FROM credentials WHERE origin = ?")
        .all(origin) as unknown as CredentialRow[];
      for (const row of existingRows) {
        try {
          const dec = this.store.decryptRow(dek, row);
          if (dec.username.trim().toLowerCase() === username.toLowerCase()) {
            targetRow = row;
            break;
          }
        } catch {
          // ignore unreadable unrelated row when checking duplicates
        }
      }
    }

    if (targetRow) {
      let unchanged = false;
      try {
        const prev = this.store.decryptRow(dek, targetRow);
        unchanged =
          targetRow.origin === origin &&
          prev.username === username &&
          prev.password === input.password &&
          prev.note === note;
      } catch {
        unchanged = false;
      }
      if (unchanged) {
        return {
          action: "unchanged",
          summary: {
            id: targetRow.id,
            origin: targetRow.origin,
            host: targetRow.host,
            usernameHint: targetRow.username_hint,
            source: targetRow.source,
            createdAt: Number(targetRow.created_at),
            updatedAt: Number(targetRow.updated_at),
            lastUsedAt: targetRow.last_used_at !== null ? Number(targetRow.last_used_at) : null,
          },
        };
      }
      const enc = this.store.encryptPayload(dek, origin, targetRow.id, {
        username,
        password: input.password,
        note,
      });
      db.prepare(
        `UPDATE credentials
         SET origin = ?, host = ?, username_hint = ?, ciphertext = ?, iv = ?, auth_tag = ?, updated_at = ?, source = ?
         WHERE id = ?`,
      ).run(origin, host, hint, enc.ciphertextB64, enc.ivB64, enc.authTagB64, now, source, targetRow.id);
      chmodSafe(this.store.dbPath, 0o600);
      return {
        action: "updated",
        summary: {
          id: targetRow.id,
          origin,
          host,
          usernameHint: hint,
          source,
          createdAt: Number(targetRow.created_at),
          updatedAt: now,
          lastUsedAt: targetRow.last_used_at !== null ? Number(targetRow.last_used_at) : null,
        },
      };
    }

    const id = `cred-${crypto.randomUUID().slice(0, 12)}`;
    const enc = this.store.encryptPayload(dek, origin, id, {
      username,
      password: input.password,
      note,
    });
    db.prepare(
      `INSERT INTO credentials (id, origin, host, username_hint, ciphertext, iv, auth_tag, created_at, updated_at, last_used_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(id, origin, host, hint, enc.ciphertextB64, enc.ivB64, enc.authTagB64, now, now, source);
    chmodSafe(this.store.dbPath, 0o600);
    return {
      action: "created",
      summary: {
        id,
        origin,
        host,
        usernameHint: hint,
        source,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: null,
      },
    };
  }

  deleteCredential(id: string): boolean {
    const db = this.store.ensureDb();
    const res = db.prepare("DELETE FROM credentials WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  getCredentialForAutofill(
    id: string,
    expectedRawUrlOrOrigin: string,
  ): { id: string; origin: string; username: string; password: string } {
    const expectedOrigin = normalizeExactOrigin(expectedRawUrlOrOrigin);
    if (!expectedOrigin) {
      throw new VaultError("INVALID_ORIGIN", "当前页面地址不支持自动填充。", 400);
    }
    const db = this.store.ensureDb();
    const dek = this.store.requireDek(false);
    const row = db.prepare("SELECT * FROM credentials WHERE id = ?").get(id) as unknown as
      | CredentialRow
      | undefined;
    if (!row) {
      throw new VaultError("CREDENTIAL_NOT_FOUND", "未找到该密码记录。", 404);
    }
    if (row.origin !== expectedOrigin) {
      throw new VaultError(
        "ORIGIN_MISMATCH",
        "站点 Origin 不精确匹配，已阻止跨站或协议降级填充。",
        403,
      );
    }
    const dec = this.store.decryptRow(dek, row);
    db.prepare("UPDATE credentials SET last_used_at = ? WHERE id = ?").run(this.store.now(), id);
    return {
      id: row.id,
      origin: row.origin,
      username: dec.username,
      password: dec.password,
    };
  }

  async revealCredential(
    id: string,
    opts?: { reason?: string; fallbackConfirmed?: boolean },
  ): Promise<VaultCredentialSecret> {
    const db = this.store.ensureDb();
    const canBio = Boolean(this.store.primitives.canPromptBiometric?.());
    if (canBio) {
      const ok = await this.store.primitives.promptBiometric?.(
        opts?.reason ?? "查看已保存密码",
      );
      if (!ok) {
        throw new VaultError(
          "VAULT_AUTH_DENIED",
          "系统生物识别认证未通过，已拒绝显示明文密码。",
          403,
        );
      }
    } else if (!opts?.fallbackConfirmed) {
      throw new VaultError(
        "VAULT_AUTH_REQUIRED",
        "当前设备不支持 Touch ID，请确认系统身份验证后查看明文密码。",
        403,
      );
    }

    const dek = this.store.requireDek(false);
    const row = db.prepare("SELECT * FROM credentials WHERE id = ?").get(id) as unknown as
      | CredentialRow
      | undefined;
    if (!row) {
      throw new VaultError("CREDENTIAL_NOT_FOUND", "未找到该密码记录。", 404);
    }
    const dec = this.store.decryptRow(dek, row);
    return {
      id: row.id,
      origin: row.origin,
      host: row.host,
      username: dec.username,
      password: dec.password,
      note: dec.note,
      source: row.source,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  upsertCredentialsBatch(
    entries: ReadonlyArray<{
      origin: string;
      username: string;
      password: string;
      note?: string;
      source?: string;
    }>,
  ): {
    imported: number;
    updated: number;
    skipped: number;
    warnings: string[];
  } {
    if (entries.length === 0) {
      return { imported: 0, updated: 0, skipped: 0, warnings: [] };
    }
    const db = this.store.ensureDb();
    const dek = this.store.requireDek(false);
    const now = this.store.now();
    const selectByOrigin = db.prepare("SELECT * FROM credentials WHERE origin = ?");
    const updateStmt = db.prepare(
      `UPDATE credentials
       SET origin = ?, host = ?, username_hint = ?, ciphertext = ?, iv = ?, auth_tag = ?, updated_at = ?, source = ?
       WHERE id = ?`,
    );
    const insertStmt = db.prepare(
      `INSERT INTO credentials (id, origin, host, username_hint, ciphertext, iv, auth_tag, created_at, updated_at, last_used_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    );

    const originCache = new Map<
      string,
      Array<{ id: string; username: string; password: string; note: string; createdAt: number; lastUsedAt: number | null; source: string }>
    >();

    const loadOriginRows = (origin: string) => {
      const cached = originCache.get(origin);
      if (cached) return cached;
      const rows = selectByOrigin.all(origin) as unknown as CredentialRow[];
      const decoded: Array<{
        id: string;
        username: string;
        password: string;
        note: string;
        createdAt: number;
        lastUsedAt: number | null;
        source: string;
      }> = [];
      for (const row of rows) {
        try {
          const dec = this.store.decryptRow(dek, row);
          decoded.push({
            id: row.id,
            username: dec.username,
            password: dec.password,
            note: dec.note,
            createdAt: Number(row.created_at),
            lastUsedAt: row.last_used_at !== null ? Number(row.last_used_at) : null,
            source: row.source,
          });
        } catch {
          // ignore unreadable unrelated row when checking duplicates
        }
      }
      originCache.set(origin, decoded);
      return decoded;
    };

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const warnings: string[] = [];

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const entry of entries) {
        const origin = normalizeExactOrigin(entry.origin);
        if (!origin || !entry.password) {
          skipped += 1;
          continue;
        }
        const username = entry.username.trim();
        const note = (entry.note ?? "").trim();
        const source = (entry.source ?? "import").trim() || "import";
        const host = extractHost(origin);
        const hint = makeUsernameHint(username);
        try {
          const existingList = loadOriginRows(origin);
          const match = existingList.find(
            (r) => r.username.trim().toLowerCase() === username.toLowerCase(),
          );
          if (match) {
            if (match.password === entry.password && match.note === note) {
              skipped += 1;
              continue;
            }
            const enc = this.store.encryptPayload(dek, origin, match.id, {
              username,
              password: entry.password,
              note,
            });
            updateStmt.run(
              origin,
              host,
              hint,
              enc.ciphertextB64,
              enc.ivB64,
              enc.authTagB64,
              now,
              source,
              match.id,
            );
            match.username = username;
            match.password = entry.password;
            match.note = note;
            match.source = source;
            updated += 1;
          } else {
            const id = `cred-${crypto.randomUUID().slice(0, 12)}`;
            const enc = this.store.encryptPayload(dek, origin, id, {
              username,
              password: entry.password,
              note,
            });
            insertStmt.run(
              id,
              origin,
              host,
              hint,
              enc.ciphertextB64,
              enc.ivB64,
              enc.authTagB64,
              now,
              now,
              source,
            );
            existingList.push({
              id,
              username,
              password: entry.password,
              note,
              createdAt: now,
              lastUsedAt: null,
              source,
            });
            imported += 1;
          }
        } catch (err) {
          skipped += 1;
          if (warnings.length < 5) {
            warnings.push(redactVaultError(err, [entry.password]));
          }
        }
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
    chmodSafe(this.store.dbPath, 0o600);
    return { imported, updated, skipped, warnings };
  }
}
