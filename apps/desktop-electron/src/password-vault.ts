import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { VaultCredentialStore } from "./browser/vault-credentials.js";
import { VaultCryptoStore } from "./browser/vault-crypto-store.js";
import { VaultNavigationStore } from "./browser/vault-navigation-store.js";
import {
  VaultError,
  normalizeExactOrigin,
  redactVaultError,
  redactVaultSecrets,
  type OmniboxSuggestionItem,
  type VaultBookmarkItem,
  type VaultCredentialSecret,
  type VaultCredentialSummary,
  type VaultHistoryItem,
  type VaultMetaFile,
  type VaultOriginHint,
  type VaultStatus,
  type VaultSystemPrimitives,
} from "./browser/vault-types.js";

export {
  VaultError,
  normalizeExactOrigin,
  redactVaultError,
  redactVaultSecrets,
  type OmniboxSuggestionItem,
  type VaultBookmarkItem,
  type VaultCredentialSecret,
  type VaultCredentialSummary,
  type VaultHistoryItem,
  type VaultMetaFile,
  type VaultOriginHint,
  type VaultStatus,
  type VaultSystemPrimitives,
};

/**
 * Electron 主进程专属加密密码库（Envelope Encryption）：
 * - 256-bit 随机 DEK 经 `safeStorage.encryptString` 封装落盘 `vault.meta.json` (`0600`)
 * - 每条凭据经 Node AES-256-GCM 独立 96-bit IV + AAD(`${origin}|${id}`) 加密存入 `vault.db` (`0600`)
 * - 若系统安全存储不可用，严禁降级为明文落盘
 * - 仅存在于 Electron 主进程，绝不挂到 Bridge RPC / Server / Agent CLI
 */
export class PasswordVaultService {
  private readonly store: VaultCryptoStore;
  private readonly credentials: VaultCredentialStore;
  private readonly navigation: VaultNavigationStore;

  constructor(opts: {
    userDataDir: string;
    fallbackUserDataDir?: string | null;
    primitives?: VaultSystemPrimitives;
    lockTimeoutMin?: number;
    openDatabase?: (dbPath: string) => DatabaseSync;
    logger?: Pick<Console, "warn" | "error">;
  }) {
    this.store = new VaultCryptoStore(opts);
    this.credentials = new VaultCredentialStore(this.store);
    this.navigation = new VaultNavigationStore(this.store);
  }

  get vaultDir(): string {
    return this.store.vaultDir;
  }

  set vaultDir(value: string) {
    this.store.vaultDir = value;
  }

  get metaPath(): string {
    return this.store.metaPath;
  }

  set metaPath(value: string) {
    this.store.metaPath = value;
  }

  get dbPath(): string {
    return this.store.dbPath;
  }

  set dbPath(value: string) {
    this.store.dbPath = value;
  }

  getInitError(): string | null {
    return this.store.getInitError();
  }

  getFallbackNotice(): string | null {
    return this.store.getFallbackNotice();
  }

  getFallbackFromDir(): string | null {
    return this.store.getFallbackFromDir();
  }

  /** Test helper: whether a live decrypted DEK currently resides in memory. */
  hasDekInMemory(): boolean {
    return this.store.hasDekInMemory();
  }

  getStatus(): VaultStatus {
    this.store.checkLockTimeout();
    const available = this.store.primitives.isEncryptionAvailable();
    if (this.store.isUnavailable()) {
      return {
        available: false,
        initialized: false,
        locked: true,
        lockTimeoutMin: this.store.getLockTimeoutMin(),
        credentialCount: 0,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: Boolean(this.store.primitives.canPromptBiometric?.()),
        unavailableReason: this.store.getInitError(),
      };
    }
    this.store.ensureDb();
    return {
      available,
      initialized: fs.existsSync(this.store.metaPath),
      locked: this.store.isLocked(),
      lockTimeoutMin: this.store.getLockTimeoutMin(),
      credentialCount: this.credentials.countCredentials(),
      neverSaveCount: this.credentials.countNeverSaveOrigins(),
      bookmarkCount: this.navigation.countBookmarks(),
      historyCount: this.navigation.countHistory(),
      biometricAvailable: Boolean(this.store.primitives.canPromptBiometric?.()),
      unavailableReason: available
        ? null
        : "系统安全存储（Keychain / DPAPI）不可用，已禁用密码持久化。",
    };
  }

  lock(): VaultStatus {
    this.store.lockState();
    return this.getStatus();
  }

  unlock(): VaultStatus {
    this.store.unlockState();
    return this.getStatus();
  }

  setLockTimeoutMin(minutes: number): VaultStatus {
    this.store.setLockTimeoutMin(minutes);
    return this.getStatus();
  }

  listSummaries(query?: string): VaultCredentialSummary[] {
    return this.credentials.listSummaries(query);
  }

  listOriginHints(rawUrlOrOrigin: string): VaultOriginHint[] {
    return this.credentials.listOriginHints(rawUrlOrOrigin);
  }

  isNeverSaveOrigin(rawUrlOrOrigin: string): boolean {
    return this.credentials.isNeverSaveOrigin(rawUrlOrOrigin);
  }

  addNeverSaveOrigin(rawUrlOrOrigin: string): string {
    return this.credentials.addNeverSaveOrigin(rawUrlOrOrigin);
  }

  removeNeverSaveOrigin(rawUrlOrOrigin: string): boolean {
    return this.credentials.removeNeverSaveOrigin(rawUrlOrOrigin);
  }

  listNeverSaveOrigins(): Array<{ origin: string; createdAt: number }> {
    return this.credentials.listNeverSaveOrigins();
  }

  checkCredentialMatch(
    rawUrlOrOrigin: string,
    username: string,
    password: string,
  ): { status: "new" | "unchanged" | "updated"; existingId: string | null } {
    return this.credentials.checkCredentialMatch(rawUrlOrOrigin, username, password);
  }

  saveOrUpdateCredential(input: {
    id?: string;
    origin: string;
    username: string;
    password: string;
    note?: string;
    source?: string;
  }): { summary: VaultCredentialSummary; action: "created" | "updated" | "unchanged" } {
    return this.credentials.saveOrUpdateCredential(input);
  }

  deleteCredential(id: string): boolean {
    return this.credentials.deleteCredential(id);
  }

  /**
   * 严格按精确 Origin（scheme + host + port）解密单条凭据，仅用于用户显式点击自动填充。
   * 绝不向渲染进程广播明文密码，绝不对子域或 HTTP 降级站点返回凭据。
   */
  getCredentialForAutofill(
    id: string,
    expectedRawUrlOrOrigin: string,
  ): { id: string; origin: string; username: string; password: string } {
    return this.credentials.getCredentialForAutofill(id, expectedRawUrlOrOrigin);
  }

  async revealCredential(
    id: string,
    opts?: { reason?: string; fallbackConfirmed?: boolean },
  ): Promise<VaultCredentialSecret> {
    return this.credentials.revealCredential(id, opts);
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
    return this.credentials.upsertCredentialsBatch(entries);
  }

  upsertBookmarks(items: ReadonlyArray<VaultBookmarkItem>): { imported: number; skipped: number } {
    return this.navigation.upsertBookmarks(items);
  }

  upsertHistory(items: ReadonlyArray<VaultHistoryItem>): { imported: number; skipped: number } {
    return this.navigation.upsertHistory(items);
  }

  recordVisit(url: string, title?: string): void {
    this.navigation.recordVisit(url, title);
  }

  queryOmniboxSuggestions(query: string, limit = 8): OmniboxSuggestionItem[] {
    return this.navigation.queryOmniboxSuggestions(query, limit);
  }

  close(): void {
    this.store.close();
  }
}
