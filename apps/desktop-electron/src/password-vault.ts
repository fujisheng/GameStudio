import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_ELECTRON_BROWSER_PLUGIN_ID } from "./browser-data-migration.js";
import {
  formatMacOsTccRemovableVolumeGuidance,
  isMacOsRemovableVolumePath,
} from "./paths.js";

const VAULT_META_VERSION = 1;
const DEFAULT_LOCK_TIMEOUT_MIN = 30;
const MIN_LOCK_TIMEOUT_MIN = 1;
const MAX_LOCK_TIMEOUT_MIN = 240;
const DEK_LENGTH_BYTES = 32;
const GCM_IV_BYTES = 12;

export class VaultError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "VaultError";
  }
}

export interface VaultSystemPrimitives {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
  canPromptBiometric?: () => boolean;
  promptBiometric?: (reason: string) => Promise<boolean>;
  now?: () => number;
}

export interface VaultMetaFile {
  version: number;
  wrappedDekB64: string;
  lockTimeoutMin: number;
  createdAt: number;
  updatedAt: number;
}

export interface VaultStatus {
  available: boolean;
  initialized: boolean;
  locked: boolean;
  lockTimeoutMin: number;
  credentialCount: number;
  neverSaveCount: number;
  bookmarkCount: number;
  historyCount: number;
  biometricAvailable: boolean;
  unavailableReason: string | null;
}

export interface VaultCredentialSummary {
  id: string;
  origin: string;
  host: string;
  usernameHint: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
}

export interface VaultCredentialSecret {
  id: string;
  origin: string;
  host: string;
  username: string;
  password: string;
  note: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface VaultOriginHint {
  id: string;
  origin: string;
  host: string;
  usernameHint: string;
  updatedAt: number;
}

export interface VaultBookmarkItem {
  id?: string;
  title: string;
  url: string;
  folder?: string;
  source?: string;
  createdAt?: number;
}

export interface VaultHistoryItem {
  id?: string;
  url: string;
  title: string;
  visitCount?: number;
  lastVisitedAt?: number;
  source?: string;
}

export interface OmniboxSuggestionItem {
  kind: "bookmark" | "history";
  title: string;
  url: string;
  source: string;
}

interface EncryptedCredentialPayload {
  username: string;
  password: string;
  note: string;
}

interface CredentialRow {
  id: string;
  origin: string;
  host: string;
  username_hint: string;
  ciphertext: string;
  iv: string;
  auth_tag: string;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  source: string;
}

const requireFn = createRequire(import.meta.url);

function createDefaultVaultPrimitives(): VaultSystemPrimitives {
  const getElectron = () => {
    if (!process.versions.electron) return {};
    try {
      return requireFn("electron") as {
        safeStorage?: {
          isEncryptionAvailable?: () => boolean;
          encryptString?: (s: string) => Buffer;
          decryptString?: (b: Buffer) => string;
        };
        systemPreferences?: {
          canPromptTouchID?: () => boolean;
          promptTouchID?: (reason: string) => Promise<void>;
        };
      };
    } catch {
      return {};
    }
  };

  return {
    isEncryptionAvailable: () => {
      const e = getElectron();
      try {
        return Boolean(e.safeStorage?.isEncryptionAvailable?.());
      } catch {
        return false;
      }
    },
    encryptString: (plainText) => {
      const e = getElectron();
      if (!e.safeStorage?.encryptString) {
        throw new VaultError("VAULT_ENCRYPTION_UNAVAILABLE", "系统安全存储不可用。");
      }
      return e.safeStorage.encryptString(plainText);
    },
    decryptString: (encrypted) => {
      const e = getElectron();
      if (!e.safeStorage?.decryptString) {
        throw new VaultError("VAULT_ENCRYPTION_UNAVAILABLE", "系统安全存储不可用。");
      }
      return e.safeStorage.decryptString(encrypted);
    },
    canPromptBiometric: () => {
      if (process.platform !== "darwin") return false;
      const e = getElectron();
      try {
        return Boolean(e.systemPreferences?.canPromptTouchID?.());
      } catch {
        return false;
      }
    },
    promptBiometric: async (reason) => {
      if (process.platform !== "darwin") return false;
      const e = getElectron();
      if (!e.systemPreferences?.promptTouchID) return false;
      try {
        await e.systemPreferences.promptTouchID(reason);
        return true;
      } catch {
        return false;
      }
    },
    now: () => Date.now(),
  };
}

export function normalizeExactOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function extractHost(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

export function redactVaultSecrets(text: string, secrets: ReadonlyArray<string> = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 2) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

export function redactVaultError(err: unknown, secrets: ReadonlyArray<string> = []): string {
  const raw = err instanceof Error ? err.message : String(err);
  return redactVaultSecrets(raw, secrets);
}

function chmodSafe(targetPath: string, mode: number): void {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // ignore filesystems that disallow chmod
  }
}

function clampLockTimeoutMin(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_LOCK_TIMEOUT_MIN;
  return Math.max(MIN_LOCK_TIMEOUT_MIN, Math.min(MAX_LOCK_TIMEOUT_MIN, Math.round(val)));
}

function buildAad(origin: string, id: string): Buffer {
  return Buffer.from(`${origin}|${id}`, "utf8");
}

function makeUsernameHint(username: string): string {
  return username.trim().slice(0, 120) || "(未填写用户名)";
}

/**
 * Electron 主进程专属加密密码库（Envelope Encryption）：
 * - 256-bit 随机 DEK 经 `safeStorage.encryptString` 封装落盘 `vault.meta.json` (`0600`)
 * - 每条凭据经 Node AES-256-GCM 独立 96-bit IV + AAD(`${origin}|${id}`) 加密存入 `vault.db` (`0600`)
 * - 若系统安全存储不可用，严禁降级为明文落盘
 * - 仅存在于 Electron 主进程，绝不挂到 Bridge RPC / Server / Agent CLI
 */
function isVaultStorageAccessError(err: unknown): boolean {
  const e = err as { code?: unknown; errcode?: unknown; message?: unknown } | null;
  if (
    e?.code === "ERR_SQLITE_ERROR" ||
    e?.errcode === 14 ||
    e?.code === "SQLITE_CANTOPEN" ||
    e?.code === "SQLITE_READONLY" ||
    e?.code === "SQLITE_PERM" ||
    e?.code === "EPERM" ||
    e?.code === "EACCES" ||
    e?.code === "EROFS"
  ) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /unable to open database file|permission denied|operation not permitted/i.test(msg);
}

function formatVaultStorageError(targetPath: string, err: unknown): string {
  const e = err as { code?: unknown; errcode?: unknown } | null;
  const raw = err instanceof Error ? err.message : String(err);
  const meta = [
    typeof e?.code === "string" ? e.code : null,
    typeof e?.errcode === "number" ? `errcode=${e.errcode}` : null,
  ].filter(Boolean);
  const reason = meta.length > 0 ? `${raw} (${meta.join(", ")})` : raw;
  if (isMacOsRemovableVolumePath(targetPath)) {
    return formatMacOsTccRemovableVolumeGuidance(targetPath, null, reason);
  }
  return `密码库存储不可用（${targetPath}）：${reason}`;
}

export class PasswordVaultService {
  vaultDir: string;
  metaPath: string;
  dbPath: string;

  private readonly primitives: VaultSystemPrimitives;
  private readonly openDatabase: (dbPath: string) => DatabaseSync;
  private readonly logger?: Pick<Console, "warn" | "error">;
  private db: DatabaseSync | null = null;
  private dbInitError: string | null = null;
  private fallbackFromDir: string | null = null;
  private fallbackNotice: string | null = null;
  private dek: Buffer | null = null;
  private dekExpiresAt = 0;
  private locked = false;
  private lockTimeoutMin = DEFAULT_LOCK_TIMEOUT_MIN;
  private closed = false;

  constructor(opts: {
    userDataDir: string;
    fallbackUserDataDir?: string | null;
    primitives?: VaultSystemPrimitives;
    lockTimeoutMin?: number;
    openDatabase?: (dbPath: string) => DatabaseSync;
    logger?: Pick<Console, "warn" | "error">;
  }) {
    this.primitives = opts.primitives ?? createDefaultVaultPrimitives();
    this.openDatabase = opts.openDatabase ?? ((p) => new DatabaseSync(p));
    this.logger = opts.logger;
    if (opts.lockTimeoutMin !== undefined) {
      this.lockTimeoutMin = clampLockTimeoutMin(opts.lockTimeoutMin);
    }
    this.vaultDir = path.join(
      opts.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "vault",
    );
    this.metaPath = path.join(this.vaultDir, "vault.meta.json");
    this.dbPath = path.join(this.vaultDir, "vault.db");

    const primaryVaultDir = this.vaultDir;
    try {
      this.initStorageAt(opts.userDataDir);
    } catch (primaryErr) {
      const primaryReason = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      this.logger?.warn?.(
        `[password-vault] 初始化主密码库失败 (${primaryVaultDir}): ${primaryReason}`,
      );
      const fbDir = opts.fallbackUserDataDir?.trim() || "";
      const canFallback =
        Boolean(fbDir) && path.resolve(fbDir) !== path.resolve(opts.userDataDir);
      if (canFallback && isVaultStorageAccessError(primaryErr)) {
        try {
          this.initStorageAt(fbDir);
          this.fallbackFromDir = primaryVaultDir;
          this.fallbackNotice = isMacOsRemovableVolumePath(primaryVaultDir)
            ? formatMacOsTccRemovableVolumeGuidance(
                primaryVaultDir,
                this.vaultDir,
                primaryReason,
              )
            : `主密码库目录 ${primaryVaultDir} 无法访问（${primaryReason}），已回退至本地目录：${this.vaultDir}。`;
          return;
        } catch (fbErr) {
          const fbMsg = formatVaultStorageError(this.dbPath, fbErr);
          this.logger?.warn?.(`[password-vault] 回退密码库仍失败: ${fbMsg}`);
          this.db = null;
          this.dbInitError = `${formatVaultStorageError(primaryVaultDir, primaryErr)}\n回退失败：${fbMsg}`;
          this.locked = true;
          return;
        }
      }
      this.db = null;
      this.dbInitError = formatVaultStorageError(primaryVaultDir, primaryErr);
      this.locked = true;
    }
  }

  private initStorageAt(userDataDir: string): void {
    this.vaultDir = path.join(
      userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "vault",
    );
    this.metaPath = path.join(this.vaultDir, "vault.meta.json");
    this.dbPath = path.join(this.vaultDir, "vault.db");
    this.db = null;
    this.dbInitError = null;
    fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    chmodSafe(this.vaultDir, 0o700);
    this.loadMetaIfPresent();
    this.ensureDb();
  }

  getInitError(): string | null {
    return this.dbInitError;
  }

  getFallbackNotice(): string | null {
    return this.fallbackNotice;
  }

  getFallbackFromDir(): string | null {
    return this.fallbackFromDir;
  }

  private now(): number {
    return this.primitives.now ? this.primitives.now() : Date.now();
  }

  private loadMetaIfPresent(): VaultMetaFile | null {
    if (!fs.existsSync(this.metaPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.metaPath, "utf8")) as Partial<VaultMetaFile>;
      if (
        parsed.version === VAULT_META_VERSION &&
        typeof parsed.wrappedDekB64 === "string" &&
        parsed.wrappedDekB64.length > 0
      ) {
        this.lockTimeoutMin = clampLockTimeoutMin(
          typeof parsed.lockTimeoutMin === "number"
            ? parsed.lockTimeoutMin
            : this.lockTimeoutMin,
        );
        return {
          version: VAULT_META_VERSION,
          wrappedDekB64: parsed.wrappedDekB64,
          lockTimeoutMin: this.lockTimeoutMin,
          createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : this.now(),
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : this.now(),
        };
      }
    } catch {
      // malformed metadata will surface when attempting to unwrap
    }
    return null;
  }

  private writeMeta(meta: VaultMetaFile): void {
    fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.metaPath, JSON.stringify(meta, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    chmodSafe(this.metaPath, 0o600);
  }

  private ensureDb(): DatabaseSync {
    if (this.closed) {
      throw new VaultError("VAULT_CLOSED", "密码库已关闭。", 503);
    }
    if (this.db) return this.db;
    if (this.dbInitError) {
      try {
        fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
        chmodSafe(this.vaultDir, 0o700);
      } catch (err) {
        this.dbInitError = formatVaultStorageError(this.dbPath, err);
        throw new VaultError("VAULT_STORAGE_UNAVAILABLE", this.dbInitError, 503);
      }
    }
    let db: DatabaseSync;
    try {
      db = this.openDatabase(this.dbPath);
    } catch (err) {
      if (this.dbInitError) {
        throw new VaultError("VAULT_STORAGE_UNAVAILABLE", this.dbInitError, 503);
      }
      throw err;
    }
    chmodSafe(this.dbPath, 0o600);
    this.dbInitError = null;
    db.exec(`
      PRAGMA journal_mode = DELETE;
      CREATE TABLE IF NOT EXISTS credentials (
        id TEXT PRIMARY KEY,
        origin TEXT NOT NULL,
        host TEXT NOT NULL,
        username_hint TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_used_at INTEGER,
        source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_credentials_origin ON credentials(origin);
      CREATE TABLE IF NOT EXISTS never_save_origins (
        origin TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        folder TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS history_entries (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        visit_count INTEGER NOT NULL DEFAULT 1,
        last_visited_at INTEGER NOT NULL,
        source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_history_last_visited ON history_entries(last_visited_at DESC);
    `);
    chmodSafe(this.dbPath, 0o600);
    this.db = db;
    return db;
  }

  private clearDekInMemory(): void {
    if (this.dek) {
      this.dek.fill(0);
      this.dek = null;
    }
    this.dekExpiresAt = 0;
  }

  private checkLockTimeout(): void {
    if (this.dek && this.now() >= this.dekExpiresAt) {
      this.clearDekInMemory();
      this.locked = true;
    }
  }

  private touchDekExpiry(): void {
    this.dekExpiresAt = this.now() + this.lockTimeoutMin * 60_000;
  }

  private requireAvailableEncryption(): void {
    if (!this.primitives.isEncryptionAvailable()) {
      throw new VaultError(
        "VAULT_ENCRYPTION_UNAVAILABLE",
        "系统安全存储（Keychain / DPAPI）不可用，已禁用密码持久化（拒绝明文降级）。",
        503,
      );
    }
  }

  private requireDek(allowAutoUnwrap = true): Buffer {
    this.checkLockTimeout();
    this.requireAvailableEncryption();
    if (this.dek) {
      this.touchDekExpiry();
      return this.dek;
    }
    if (this.locked && !allowAutoUnwrap) {
      throw new VaultError("VAULT_LOCKED", "密码库已锁定，请先解锁后再操作。", 423);
    }
    const existingMeta = this.loadMetaIfPresent();
    if (existingMeta) {
      let unwrapped: string;
      try {
        unwrapped = this.primitives.decryptString(
          Buffer.from(existingMeta.wrappedDekB64, "base64"),
        );
      } catch {
        throw new VaultError(
          "VAULT_DEK_UNWRAP_FAILED",
          "无法通过系统安全存储解密密码库主密钥，请确认钥匙串权限后重试。",
          500,
        );
      }
      const keyBuf = Buffer.from(unwrapped, "base64");
      if (keyBuf.length !== DEK_LENGTH_BYTES) {
        keyBuf.fill(0);
        throw new VaultError("VAULT_META_CORRUPTED", "密码库主密钥长度异常。", 500);
      }
      this.dek = keyBuf;
      this.locked = false;
      this.touchDekExpiry();
      return keyBuf;
    }

    const newDek = crypto.randomBytes(DEK_LENGTH_BYTES);
    const wrapped = this.primitives.encryptString(newDek.toString("base64"));
    const now = this.now();
    this.writeMeta({
      version: VAULT_META_VERSION,
      wrappedDekB64: wrapped.toString("base64"),
      lockTimeoutMin: this.lockTimeoutMin,
      createdAt: now,
      updatedAt: now,
    });
    this.dek = newDek;
    this.locked = false;
    this.touchDekExpiry();
    return newDek;
  }

  private encryptPayload(
    dek: Buffer,
    origin: string,
    id: string,
    payload: EncryptedCredentialPayload,
  ): { ciphertextB64: string; ivB64: string; authTagB64: string } {
    const iv = crypto.randomBytes(GCM_IV_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", dek, iv);
    cipher.setAAD(buildAad(origin, id));
    const plain = Buffer.from(JSON.stringify(payload), "utf8");
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    plain.fill(0);
    const authTag = cipher.getAuthTag();
    return {
      ciphertextB64: encrypted.toString("base64"),
      ivB64: iv.toString("base64"),
      authTagB64: authTag.toString("base64"),
    };
  }

  private decryptRow(dek: Buffer, row: CredentialRow): EncryptedCredentialPayload {
    try {
      const iv = Buffer.from(row.iv, "base64");
      const authTag = Buffer.from(row.auth_tag, "base64");
      const ciphertext = Buffer.from(row.ciphertext, "base64");
      const decipher = crypto.createDecipheriv("aes-256-gcm", dek, iv);
      decipher.setAAD(buildAad(row.origin, row.id));
      decipher.setAuthTag(authTag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const parsed = JSON.parse(plain.toString("utf8")) as Partial<EncryptedCredentialPayload>;
      plain.fill(0);
      return {
        username: typeof parsed.username === "string" ? parsed.username : "",
        password: typeof parsed.password === "string" ? parsed.password : "",
        note: typeof parsed.note === "string" ? parsed.note : "",
      };
    } catch {
      throw new VaultError(
        "VAULT_DECRYPT_FAILED",
        "凭据解密或完整性校验失败（数据可能已损坏或被篡改）。",
        500,
      );
    }
  }

  /** Test helper: whether a live decrypted DEK currently resides in memory. */
  hasDekInMemory(): boolean {
    this.checkLockTimeout();
    return this.dek !== null;
  }

  getStatus(): VaultStatus {
    this.checkLockTimeout();
    const available = this.primitives.isEncryptionAvailable();
    if (!this.db && this.dbInitError) {
      return {
        available: false,
        initialized: false,
        locked: true,
        lockTimeoutMin: this.lockTimeoutMin,
        credentialCount: 0,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: Boolean(this.primitives.canPromptBiometric?.()),
        unavailableReason: this.dbInitError,
      };
    }
    const db = this.ensureDb();
    const credCount = Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM credentials").get() as { cnt?: number })?.cnt ?? 0,
    );
    const neverCount = Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM never_save_origins").get() as { cnt?: number })?.cnt ?? 0,
    );
    const bookmarkCount = Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM bookmarks").get() as { cnt?: number })?.cnt ?? 0,
    );
    const historyCount = Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM history_entries").get() as { cnt?: number })?.cnt ?? 0,
    );
    return {
      available,
      initialized: fs.existsSync(this.metaPath),
      locked: this.locked,
      lockTimeoutMin: this.lockTimeoutMin,
      credentialCount: credCount,
      neverSaveCount: neverCount,
      bookmarkCount,
      historyCount,
      biometricAvailable: Boolean(this.primitives.canPromptBiometric?.()),
      unavailableReason: available
        ? null
        : "系统安全存储（Keychain / DPAPI）不可用，已禁用密码持久化。",
    };
  }

  lock(): VaultStatus {
    this.clearDekInMemory();
    this.locked = true;
    return this.getStatus();
  }

  unlock(): VaultStatus {
    this.ensureDb();
    this.locked = false;
    this.requireDek(true);
    return this.getStatus();
  }

  setLockTimeoutMin(minutes: number): VaultStatus {
    this.ensureDb();
    this.lockTimeoutMin = clampLockTimeoutMin(minutes);
    const meta = this.loadMetaIfPresent();
    if (meta) {
      this.writeMeta({
        ...meta,
        lockTimeoutMin: this.lockTimeoutMin,
        updatedAt: this.now(),
      });
    }
    if (this.dek) {
      this.touchDekExpiry();
    }
    return this.getStatus();
  }

  listSummaries(query?: string): VaultCredentialSummary[] {
    if (!this.db && this.dbInitError) return [];
    const db = this.ensureDb();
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
    if (!this.db && this.dbInitError) return [];
    const db = this.ensureDb();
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
    if (!this.db && this.dbInitError) return false;
    const db = this.ensureDb();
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
    const db = this.ensureDb();
    db.prepare(
      "INSERT OR REPLACE INTO never_save_origins (origin, created_at) VALUES (?, ?)",
    ).run(origin, this.now());
    return origin;
  }

  removeNeverSaveOrigin(rawUrlOrOrigin: string): boolean {
    const origin = normalizeExactOrigin(rawUrlOrOrigin) ?? rawUrlOrOrigin.trim();
    const db = this.ensureDb();
    const res = db
      .prepare("DELETE FROM never_save_origins WHERE origin = ?")
      .run(origin);
    return Number(res.changes ?? 0) > 0;
  }

  listNeverSaveOrigins(): Array<{ origin: string; createdAt: number }> {
    if (!this.db && this.dbInitError) return [];
    const db = this.ensureDb();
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
    if (!this.primitives.isEncryptionAvailable()) {
      return { status: "new", existingId: null };
    }
    this.checkLockTimeout();
    if (this.locked) {
      return { status: "new", existingId: null };
    }
    if (!this.db && this.dbInitError) {
      return { status: "new", existingId: null };
    }
    const db = this.ensureDb();
    const normalizedUser = username.trim();
    const rows = db
      .prepare("SELECT * FROM credentials WHERE origin = ?")
      .all(origin) as unknown as CredentialRow[];
    if (rows.length === 0) return { status: "new", existingId: null };
    const dek = this.requireDek(false);
    for (const row of rows) {
      const dec = this.decryptRow(dek, row);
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
    const db = this.ensureDb();
    const dek = this.requireDek(false);
    const now = this.now();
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
          const dec = this.decryptRow(dek, row);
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
        const prev = this.decryptRow(dek, targetRow);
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
      const enc = this.encryptPayload(dek, origin, targetRow.id, {
        username,
        password: input.password,
        note,
      });
      db.prepare(
        `UPDATE credentials
         SET origin = ?, host = ?, username_hint = ?, ciphertext = ?, iv = ?, auth_tag = ?, updated_at = ?, source = ?
         WHERE id = ?`,
      ).run(origin, host, hint, enc.ciphertextB64, enc.ivB64, enc.authTagB64, now, source, targetRow.id);
      chmodSafe(this.dbPath, 0o600);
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
    const enc = this.encryptPayload(dek, origin, id, {
      username,
      password: input.password,
      note,
    });
    db.prepare(
      `INSERT INTO credentials (id, origin, host, username_hint, ciphertext, iv, auth_tag, created_at, updated_at, last_used_at, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(id, origin, host, hint, enc.ciphertextB64, enc.ivB64, enc.authTagB64, now, now, source);
    chmodSafe(this.dbPath, 0o600);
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
    const db = this.ensureDb();
    const res = db.prepare("DELETE FROM credentials WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  /**
   * 严格按精确 Origin（scheme + host + port）解密单条凭据，仅用于用户显式点击自动填充。
   * 绝不向渲染进程广播明文密码，绝不对子域或 HTTP 降级站点返回凭据。
   */
  getCredentialForAutofill(
    id: string,
    expectedRawUrlOrOrigin: string,
  ): { id: string; origin: string; username: string; password: string } {
    const expectedOrigin = normalizeExactOrigin(expectedRawUrlOrOrigin);
    if (!expectedOrigin) {
      throw new VaultError("INVALID_ORIGIN", "当前页面地址不支持自动填充。", 400);
    }
    const db = this.ensureDb();
    const dek = this.requireDek(false);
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
    const dec = this.decryptRow(dek, row);
    db.prepare("UPDATE credentials SET last_used_at = ? WHERE id = ?").run(this.now(), id);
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
    const db = this.ensureDb();
    const canBio = Boolean(this.primitives.canPromptBiometric?.());
    if (canBio) {
      const ok = await this.primitives.promptBiometric?.(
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

    const dek = this.requireDek(false);
    const row = db.prepare("SELECT * FROM credentials WHERE id = ?").get(id) as unknown as
      | CredentialRow
      | undefined;
    if (!row) {
      throw new VaultError("CREDENTIAL_NOT_FOUND", "未找到该密码记录。", 404);
    }
    const dec = this.decryptRow(dek, row);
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
    const db = this.ensureDb();
    const dek = this.requireDek(false);
    const now = this.now();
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
          const dec = this.decryptRow(dek, row);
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
            const enc = this.encryptPayload(dek, origin, match.id, {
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
            const enc = this.encryptPayload(dek, origin, id, {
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
    chmodSafe(this.dbPath, 0o600);
    return { imported, updated, skipped, warnings };
  }

  upsertBookmarks(items: ReadonlyArray<VaultBookmarkItem>): { imported: number; skipped: number } {
    if (items.length === 0) return { imported: 0, skipped: 0 };
    const db = this.ensureDb();
    const stmt = db.prepare(
      `INSERT INTO bookmarks (id, title, url, folder, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET title = excluded.title, folder = excluded.folder`,
    );
    let imported = 0;
    let skipped = 0;
    const now = this.now();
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
    const db = this.ensureDb();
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
    const now = this.now();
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
    if (!this.db && this.dbInitError) return;
    const db = this.ensureDb();
    const now = this.now();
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
    if (!this.db && this.dbInitError) return [];
    const db = this.ensureDb();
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

  close(): void {
    this.clearDekInMemory();
    this.closed = true;
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }
}
