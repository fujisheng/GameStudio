import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_ELECTRON_BROWSER_PLUGIN_ID } from "../browser-data-migration.js";
import {
  formatMacOsTccRemovableVolumeGuidance,
  isMacOsRemovableVolumePath,
} from "../paths.js";
import {
  DEFAULT_LOCK_TIMEOUT_MIN,
  DEK_LENGTH_BYTES,
  GCM_IV_BYTES,
  VAULT_META_VERSION,
  VaultError,
  buildAad,
  chmodSafe,
  clampLockTimeoutMin,
  createDefaultVaultPrimitives,
  formatVaultStorageError,
  isVaultStorageAccessError,
  type CredentialRow,
  type EncryptedCredentialPayload,
  type VaultMetaFile,
  type VaultSystemPrimitives,
} from "./vault-types.js";

export interface VaultCryptoStoreOptions {
  userDataDir: string;
  fallbackUserDataDir?: string | null;
  primitives?: VaultSystemPrimitives;
  lockTimeoutMin?: number;
  openDatabase?: (dbPath: string) => DatabaseSync;
  logger?: Pick<Console, "warn" | "error">;
}

/**
 * Manages vault directory initialization (with macOS TCC fallback),
 * SQLite schema lifecycle, and envelope-encrypted DEK handling.
 */
export class VaultCryptoStore {
  vaultDir: string;
  metaPath: string;
  dbPath: string;

  readonly primitives: VaultSystemPrimitives;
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

  constructor(opts: VaultCryptoStoreOptions) {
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

  isUnavailable(): boolean {
    return !this.db && Boolean(this.dbInitError);
  }

  isLocked(): boolean {
    return this.locked;
  }

  getLockTimeoutMin(): number {
    return this.lockTimeoutMin;
  }

  now(): number {
    return this.primitives.now ? this.primitives.now() : Date.now();
  }

  loadMetaIfPresent(): VaultMetaFile | null {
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

  writeMeta(meta: VaultMetaFile): void {
    fs.mkdirSync(this.vaultDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.metaPath, JSON.stringify(meta, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    chmodSafe(this.metaPath, 0o600);
  }

  ensureDb(): DatabaseSync {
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

  clearDekInMemory(): void {
    if (this.dek) {
      this.dek.fill(0);
      this.dek = null;
    }
    this.dekExpiresAt = 0;
  }

  checkLockTimeout(): void {
    if (this.dek && this.now() >= this.dekExpiresAt) {
      this.clearDekInMemory();
      this.locked = true;
    }
  }

  touchDekExpiry(): void {
    this.dekExpiresAt = this.now() + this.lockTimeoutMin * 60_000;
  }

  requireAvailableEncryption(): void {
    if (!this.primitives.isEncryptionAvailable()) {
      throw new VaultError(
        "VAULT_ENCRYPTION_UNAVAILABLE",
        "系统安全存储（Keychain / DPAPI）不可用，已禁用密码持久化（拒绝明文降级）。",
        503,
      );
    }
  }

  requireDek(allowAutoUnwrap = true): Buffer {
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

  encryptPayload(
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

  decryptRow(dek: Buffer, row: CredentialRow): EncryptedCredentialPayload {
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

  hasDekInMemory(): boolean {
    this.checkLockTimeout();
    return this.dek !== null;
  }

  lockState(): void {
    this.clearDekInMemory();
    this.locked = true;
  }

  unlockState(): void {
    this.ensureDb();
    this.locked = false;
    this.requireDek(true);
  }

  setLockTimeoutMin(minutes: number): void {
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
