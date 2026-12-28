import fs from "node:fs";
import { createRequire } from "node:module";
import {
  formatMacOsTccRemovableVolumeGuidance,
  isMacOsRemovableVolumePath,
} from "../paths.js";

export const VAULT_META_VERSION = 1;
export const DEFAULT_LOCK_TIMEOUT_MIN = 30;
export const MIN_LOCK_TIMEOUT_MIN = 1;
export const MAX_LOCK_TIMEOUT_MIN = 240;
export const DEK_LENGTH_BYTES = 32;
export const GCM_IV_BYTES = 12;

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

export interface EncryptedCredentialPayload {
  username: string;
  password: string;
  note: string;
}

export interface CredentialRow {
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

export function createDefaultVaultPrimitives(): VaultSystemPrimitives {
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

export function extractHost(origin: string): string {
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

export function chmodSafe(targetPath: string, mode: number): void {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // ignore filesystems that disallow chmod
  }
}

export function clampLockTimeoutMin(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_LOCK_TIMEOUT_MIN;
  return Math.max(MIN_LOCK_TIMEOUT_MIN, Math.min(MAX_LOCK_TIMEOUT_MIN, Math.round(val)));
}

export function buildAad(origin: string, id: string): Buffer {
  return Buffer.from(`${origin}|${id}`, "utf8");
}

export function makeUsernameHint(username: string): string {
  return username.trim().slice(0, 120) || "(未填写用户名)";
}

export function isVaultStorageAccessError(err: unknown): boolean {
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

export function formatVaultStorageError(targetPath: string, err: unknown): string {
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
