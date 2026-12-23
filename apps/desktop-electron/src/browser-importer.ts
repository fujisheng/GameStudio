import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { BUILTIN_ELECTRON_BROWSER_PLUGIN_ID } from "./browser-data-migration.js";
import type { BrowserCookieInput } from "./browser-manager.js";
import type {
  ElectronImportExecuteArgs,
  ElectronImportExecuteResult,
  ElectronImportPhase,
  ElectronImportProfileResult,
  ElectronImportProgressPayload,
  ElectronImportTargetProfile,
} from "./contracts.js";
import {
  normalizeExactOrigin,
  redactVaultError,
  type PasswordVaultService,
  type VaultBookmarkItem,
  type VaultHistoryItem,
} from "./password-vault.js";

export type ChromiumBrowserId = "chrome" | "edge" | "arc";

export interface ChromiumBrowserDescriptor {
  id: ChromiumBrowserId;
  displayName: string;
  keychainService: string;
  keychainAccount: string;
  rootsByPlatform: {
    darwin: string[];
    win32: string[];
    linux: string[];
  };
}

export interface DetectedProfileDataAvailability {
  bookmarks: boolean;
  history: boolean;
  cookies: boolean;
  passwords: boolean;
}

export interface DetectedChromiumProfile {
  browserId: ChromiumBrowserId;
  browserName: string;
  profileDirName: string;
  displayName: string;
  profilePath: string;
  available: DetectedProfileDataAvailability;
}

export interface DetectedChromiumBrowser {
  browserId: ChromiumBrowserId;
  displayName: string;
  installed: boolean;
  rootPath: string | null;
  profiles: DetectedChromiumProfile[];
}

export interface ImportRequestOptions extends ElectronImportExecuteArgs {
  browserId: ChromiumBrowserId;
  profileDirName: string;
}

export type ImportExecutionResult = ElectronImportExecuteResult;

export interface FallbackFileImportResult {
  ok: boolean;
  bookmarksImported: number;
  bookmarksSkipped: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  warnings: string[];
}

export interface BrowserImporterDeps {
  userDataDir: string;
  vault: PasswordVaultService;
  setCookies: (
    cookies: ReadonlyArray<BrowserCookieInput>,
    opts?: {
      signal?: AbortSignal;
      onProgress?: (processed: number, total: number) => void;
    },
  ) => Promise<{
    imported: number;
    skipped: number;
    warnings: string[];
  }>;
  onCookiesImported?: () => number | Promise<number>;
  onProgress?: (event: ElectronImportProgressPayload) => void;
  useWorker?: boolean;
  platform?: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  keychainProvider?: (
    desc: ChromiumBrowserDescriptor,
  ) => string | null | Promise<string | null>;
  windowsDpapiUnwrap?: (
    encryptedKey: Buffer,
  ) => Buffer | null | Promise<Buffer | null>;
  overrideWindowsMasterKey?: Buffer | null;
}

interface ActiveImportJob {
  controller: AbortController;
  worker?: Worker;
  stageDirs: Set<string>;
}

const MAX_IMPORT_HISTORY_ROWS = 2000;
const BOOKMARK_CHUNK_SIZE = 250;
const HISTORY_CHUNK_SIZE = 250;
const PASSWORD_CHUNK_SIZE = 50;

const WEBKIT_EPOCH_OFFSET_US = 11_644_473_600_000_000n;
const PBKDF2_SALT = "saltysalt";
const PBKDF2_ITERATIONS_MAC = 1003;
const MAC_AES128_IV = Buffer.alloc(16, 0x20); // 16 ASCII spaces

export function getChromiumBrowserDescriptors(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): ChromiumBrowserDescriptor[] {
  const localAppData =
    env.LOCALAPPDATA?.trim() || path.join(homeDir, "AppData", "Local");
  return [
    {
      id: "chrome",
      displayName: "Google Chrome",
      keychainService: "Chrome Safe Storage",
      keychainAccount: "Chrome",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Google", "Chrome")],
        win32: [path.join(localAppData, "Google", "Chrome", "User Data")],
        linux: [path.join(homeDir, ".config", "google-chrome")],
      },
    },
    {
      id: "edge",
      displayName: "Microsoft Edge",
      keychainService: "Microsoft Edge Safe Storage",
      keychainAccount: "Microsoft Edge",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Microsoft Edge")],
        win32: [path.join(localAppData, "Microsoft", "Edge", "User Data")],
        linux: [path.join(homeDir, ".config", "microsoft-edge")],
      },
    },
    {
      id: "arc",
      displayName: "Arc",
      keychainService: "Arc Safe Storage",
      keychainAccount: "Arc",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Arc", "User Data")],
        win32: [
          path.join(
            localAppData,
            "Packages",
            "TheBrowserCompany.Arc_ttt1ap7aakyb4",
            "LocalCache",
            "Local",
            "Arc",
            "User Data",
          ),
          path.join(localAppData, "Arc", "User Data"),
        ],
        linux: [],
      },
    },
  ];
}

function readEnvTestOverrides(env: NodeJS.ProcessEnv = process.env): {
  roots: Partial<Record<ChromiumBrowserId, string>> | null;
  keychain: Partial<Record<ChromiumBrowserId, string>> | null;
} {
  const rawRoots = env.GS_BROWSER_IMPORT_TEST_ROOTS?.trim();
  if (!rawRoots) return { roots: null, keychain: null };
  try {
    const roots = JSON.parse(rawRoots) as Partial<Record<ChromiumBrowserId, string>>;
    let keychain: Partial<Record<ChromiumBrowserId, string>> | null = null;
    const rawKc = env.GS_BROWSER_IMPORT_TEST_KEYCHAIN_JSON?.trim();
    if (rawKc) {
      keychain = JSON.parse(rawKc) as Partial<Record<ChromiumBrowserId, string>>;
    }
    return { roots, keychain };
  } catch {
    return { roots: null, keychain: null };
  }
}

function resolveBrowserRoot(
  desc: ChromiumBrowserDescriptor,
  platform: NodeJS.Platform,
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>,
): string | null {
  const explicit = overrideRoots?.[desc.id];
  if (explicit) {
    return fs.existsSync(explicit) ? explicit : null;
  }
  const candidates =
    platform === "darwin"
      ? desc.rootsByPlatform.darwin
      : platform === "win32"
        ? desc.rootsByPlatform.win32
        : desc.rootsByPlatform.linux;
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveCookiesPath(profileDir: string): string | null {
  const nested = path.join(profileDir, "Network", "Cookies");
  if (fs.existsSync(nested)) return nested;
  const legacy = path.join(profileDir, "Cookies");
  if (fs.existsSync(legacy)) return legacy;
  return null;
}

function normalizeDomainFilters(raw?: string[]): string[] {
  if (!raw || raw.length === 0) return [];
  return raw
    .map((d) => d.trim().toLowerCase().replace(/^\./, ""))
    .filter(Boolean);
}

function hostMatchesFilters(hostOrUrl: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  let host = hostOrUrl.toLowerCase().replace(/^\./, "");
  try {
    if (hostOrUrl.includes("://")) {
      host = new URL(hostOrUrl).hostname.toLowerCase();
    }
  } catch {
    // keep raw string
  }
  return filters.some((f) => host === f || host.endsWith(`.${f}`));
}

function webkitTimestampToUnixMs(raw: unknown): number {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(Math.trunc(Number(raw ?? 0)));
    if (val <= WEBKIT_EPOCH_OFFSET_US) return Date.now();
    return Number((val - WEBKIT_EPOCH_OFFSET_US) / 1000n);
  } catch {
    return Date.now();
  }
}

function webkitTimestampToUnixSec(raw: unknown): number | undefined {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(Math.trunc(Number(raw ?? 0)));
    if (val <= WEBKIT_EPOCH_OFFSET_US) return undefined;
    const sec = Number((val - WEBKIT_EPOCH_OFFSET_US) / 1_000_000n);
    return Number.isFinite(sec) && sec > 0 ? sec : undefined;
  } catch {
    return undefined;
  }
}

function mapChromiumSameSite(raw: unknown): "Strict" | "Lax" | "None" | undefined {
  const num = Number(raw);
  if (num === 0) return "None";
  if (num === 1) return "Lax";
  if (num === 2) return "Strict";
  return undefined;
}

function copySqliteWithSidecars(srcPath: string, destPath: string): void {
  fs.copyFileSync(srcPath, destPath);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const srcSidecar = `${srcPath}${suffix}`;
    if (fs.existsSync(srcSidecar)) {
      fs.copyFileSync(srcSidecar, `${destPath}${suffix}`);
    }
  }
}

function runExecFileAsync(
  cmd: string,
  args: string[],
  opts: { timeout: number; signal?: AbortSignal; windowsHide?: boolean },
): Promise<string | null> {
  return new Promise((resolve) => {
    if (opts.signal?.aborted) {
      resolve(null);
      return;
    }
    execFile(
      cmd,
      args,
      {
        encoding: "utf8",
        timeout: opts.timeout,
        signal: opts.signal,
        windowsHide: opts.windowsHide,
      },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const trimmed = String(stdout ?? "").trim();
        resolve(trimmed || null);
      },
    );
  });
}

export async function defaultReadMacKeychainPasswordAsync(
  desc: ChromiumBrowserDescriptor,
  signal?: AbortSignal,
): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const primary = await runExecFileAsync(
    "security",
    ["find-generic-password", "-w", "-s", desc.keychainService, "-a", desc.keychainAccount],
    { timeout: 60_000, signal },
  );
  if (primary) return primary;
  if (signal?.aborted) return null;
  return runExecFileAsync(
    "security",
    ["find-generic-password", "-w", "-s", desc.keychainService],
    { timeout: 60_000, signal },
  );
}

export async function defaultWindowsDpapiUnwrapAsync(
  encryptedKey: Buffer,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  const b64 = encryptedKey.toString("base64");
  const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${b64}'); $u=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Convert]::ToBase64String($u)`;
  const out = await runExecFileAsync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
    { timeout: 20_000, signal, windowsHide: true },
  );
  return out ? Buffer.from(out, "base64") : null;
}

async function readWindowsMasterKeyAsync(
  localStatePath: string,
  dpapiUnwrap: (buf: Buffer) => Buffer | null | Promise<Buffer | null>,
): Promise<Buffer | null> {
  try {
    const rawJson = await fs.promises.readFile(localStatePath, "utf8");
    const localState = JSON.parse(rawJson) as {
      os_crypt?: { encrypted_key?: string };
    };
    const b64 = localState.os_crypt?.encrypted_key;
    if (!b64) return null;
    const raw = Buffer.from(b64, "base64");
    if (raw.length <= 5 || raw.subarray(0, 5).toString("ascii") !== "DPAPI") {
      return null;
    }
    return await dpapiUnwrap(raw.subarray(5));
  } catch {
    return null;
  }
}

export function defaultReadMacKeychainPassword(
  desc: ChromiumBrowserDescriptor,
): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const out = execFileSync(
      "security",
      [
        "find-generic-password",
        "-w",
        "-s",
        desc.keychainService,
        "-a",
        desc.keychainAccount,
      ],
      { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

function defaultWindowsDpapiUnwrap(encryptedKey: Buffer): Buffer | null {
  if (process.platform !== "win32") return null;
  try {
    const b64 = encryptedKey.toString("base64");
    const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${b64}'); $u=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Convert]::ToBase64String($u)`;
    const out = execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
      {
        encoding: "utf8",
        timeout: 15_000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
    return out ? Buffer.from(out, "base64") : null;
  } catch {
    return null;
  }
}

function readWindowsMasterKey(
  localStatePath: string,
  dpapiUnwrap: (buf: Buffer) => Buffer | null,
): Buffer | null {
  if (!fs.existsSync(localStatePath)) return null;
  try {
    const localState = JSON.parse(fs.readFileSync(localStatePath, "utf8")) as {
      os_crypt?: { encrypted_key?: string };
    };
    const b64 = localState.os_crypt?.encrypted_key;
    if (!b64) return null;
    const raw = Buffer.from(b64, "base64");
    // Strip leading "DPAPI" 5-byte prefix.
    if (raw.length <= 5 || raw.subarray(0, 5).toString("ascii") !== "DPAPI") {
      return null;
    }
    return dpapiUnwrap(raw.subarray(5));
  } catch {
    return null;
  }
}

export function deriveMacV10Key(safeStoragePassword: string): Buffer {
  return crypto.pbkdf2Sync(
    safeStoragePassword,
    PBKDF2_SALT,
    PBKDF2_ITERATIONS_MAC,
    16,
    "sha1",
  );
}

export type DecryptSecretResult =
  | { ok: true; value: string; strippedHostHash: boolean }
  | { ok: false; reason: "v20_blocked" | "missing_key" | "decrypt_failed" };

/**
 * 解密 Chromium 系 `encrypted_value`：
 * - macOS `v10`: PBKDF2-HMAC-SHA1('saltysalt', 1003, 16) + AES-128-CBC (16 spaces IV)
 * - Chrome 130+ Cookie 明文前若含 32 字节 `SHA256(host_key)` 校验前缀，自动剥离
 * - Windows `v10`: AES-256-GCM (`nonce=3..15`, `ct=15..-16`, `tag=-16..`)
 * - `v20` (App-Bound Encryption): 明确返回 `v20_blocked`
 */
export function decryptChromiumSecret(
  rawBuf: Uint8Array | Buffer | null | undefined,
  opts: {
    platform: NodeJS.Platform;
    kind: "cookie" | "password";
    hostKey?: string;
    macKey?: Buffer | null;
    windowsMasterKey?: Buffer | null;
  },
): DecryptSecretResult {
  if (!rawBuf || rawBuf.length === 0) {
    return { ok: true, value: "", strippedHostHash: false };
  }
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  if (buf.length < 3) {
    return { ok: true, value: buf.toString("utf8"), strippedHostHash: false };
  }
  const prefix = buf.subarray(0, 3).toString("ascii");
  if (prefix === "v20") {
    return { ok: false, reason: "v20_blocked" };
  }
  if (prefix !== "v10" && prefix !== "v11") {
    return { ok: true, value: buf.toString("utf8"), strippedHostHash: false };
  }

  try {
    let plain: Buffer;
    if (opts.platform === "win32" || opts.windowsMasterKey) {
      const masterKey = opts.windowsMasterKey;
      if (!masterKey || masterKey.length !== 32) {
        return { ok: false, reason: "missing_key" };
      }
      if (buf.length < 3 + 12 + 16) {
        return { ok: false, reason: "decrypt_failed" };
      }
      const nonce = buf.subarray(3, 15);
      const authTag = buf.subarray(buf.length - 16);
      const ciphertext = buf.subarray(15, buf.length - 16);
      const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, nonce);
      decipher.setAuthTag(authTag);
      plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } else {
      const macKey = opts.macKey;
      if (!macKey || macKey.length !== 16) {
        return { ok: false, reason: "missing_key" };
      }
      const ciphertext = buf.subarray(3);
      const decipher = crypto.createDecipheriv("aes-128-cbc", macKey, MAC_AES128_IV);
      plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }

    let strippedHostHash = false;
    if (opts.kind === "cookie" && opts.hostKey && plain.length >= 32) {
      const expectedHash = crypto.createHash("sha256").update(opts.hostKey, "utf8").digest();
      const lowerHost = opts.hostKey.toLowerCase();
      const expectedLowerHash =
        lowerHost !== opts.hostKey
          ? crypto.createHash("sha256").update(lowerHost, "utf8").digest()
          : null;
      if (
        plain.subarray(0, 32).equals(expectedHash) ||
        (expectedLowerHash !== null && plain.subarray(0, 32).equals(expectedLowerHash))
      ) {
        plain = plain.subarray(32);
        strippedHostHash = true;
      }
    }
    const value = plain.toString("utf8");
    return { ok: true, value, strippedHostHash };
  } catch {
    return { ok: false, reason: "decrypt_failed" };
  }
}

export function parseChromiumBookmarksJson(
  rawJson: string,
  source: string,
): VaultBookmarkItem[] {
  const out: VaultBookmarkItem[] = [];
  let parsed: { roots?: Record<string, unknown> };
  try {
    parsed = JSON.parse(rawJson) as { roots?: Record<string, unknown> };
  } catch {
    return out;
  }
  if (!parsed.roots || typeof parsed.roots !== "object") return out;

  const visit = (node: unknown, folderPath: string) => {
    if (!node || typeof node !== "object") return;
    const obj = node as {
      type?: string;
      name?: string;
      url?: string;
      children?: unknown[];
      date_added?: string | number;
    };
    if (obj.type === "url" && typeof obj.url === "string") {
      if (normalizeExactOrigin(obj.url)) {
        out.push({
          title: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : obj.url,
          url: obj.url.trim(),
          folder: folderPath,
          source,
          createdAt: obj.date_added ? webkitTimestampToUnixMs(obj.date_added) : Date.now(),
        });
      }
      return;
    }
    if (Array.isArray(obj.children)) {
      const nextFolder =
        typeof obj.name === "string" && obj.name.trim()
          ? folderPath
            ? `${folderPath}/${obj.name.trim()}`
            : obj.name.trim()
          : folderPath;
      for (const child of obj.children) {
        visit(child, nextFolder);
      }
    }
  };

  for (const rootNode of Object.values(parsed.roots)) {
    visit(rootNode, "");
  }
  return out;
}

export function parseChromiumHistoryDb(
  copiedDbPath: string,
  source: string,
  limit = 1000,
): VaultHistoryItem[] {
  const db = new DatabaseSync(copiedDbPath, { readOnly: true, readBigInts: true });
  try {
    const rows = db
      .prepare(
        "SELECT url, title, visit_count, last_visit_time FROM urls ORDER BY last_visit_time DESC LIMIT ?",
      )
      .all(limit) as unknown as Array<{
      url?: string;
      title?: string;
      visit_count?: number;
      last_visit_time?: number | bigint;
    }>;
    const out: VaultHistoryItem[] = [];
    for (const row of rows) {
      const url = String(row.url ?? "").trim();
      if (!normalizeExactOrigin(url)) continue;
      out.push({
        url,
        title: String(row.title ?? "").trim() || url,
        visitCount: Math.max(1, Number(row.visit_count ?? 1)),
        lastVisitedAt: webkitTimestampToUnixMs(row.last_visit_time),
        source,
      });
    }
    return out;
  } finally {
    db.close();
  }
}

export function dbHasV10EncryptedValues(
  copiedDbPath: string,
  table: "cookies" | "logins",
  column: "encrypted_value" | "password_value",
): boolean {
  const db = new DatabaseSync(copiedDbPath, { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT 1 AS hit FROM ${table} WHERE ${column} IS NOT NULL AND length(${column}) >= 3 AND substr(${column}, 1, 3) IN (X'763130', X'763131') LIMIT 1`,
      )
      .get() as { hit?: number } | undefined;
    return Boolean(row?.hit);
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export function parseChromiumCookiesDb(
  copiedDbPath: string,
  opts: {
    platform: NodeJS.Platform;
    domainFilter?: string[];
    getMacKey: () => Buffer | null;
    getWindowsMasterKey: () => Buffer | null;
    nowUnixSec?: number;
    onProgress?: (processed: number, total: number) => void;
    shouldCancel?: () => boolean;
  },
): {
  cookies: BrowserCookieInput[];
  skipped: number;
  expiredSkipped: number;
  partitionedSkipped: number;
  v20BlockedCount: number;
  keyMissing: boolean;
} {
  const filters = normalizeDomainFilters(opts.domainFilter);
  const nowSec = opts.nowUnixSec ?? Math.floor(Date.now() / 1000);
  const db = new DatabaseSync(copiedDbPath, { readOnly: true, readBigInts: true });
  try {
    const cols = new Set<string>(
      (
        db.prepare("PRAGMA table_info(cookies)").all() as unknown as Array<{
          name?: string;
        }>
      )
        .map((c) => String(c.name ?? "").toLowerCase())
        .filter(Boolean),
    );
    const hasTopFrame = cols.has("top_frame_site_key");
    const hasHasExpires = cols.has("has_expires");
    const hasCreationUtc = cols.has("creation_utc");
    const hasLastUpdateUtc = cols.has("last_update_utc");

    const selectCols = [
      "host_key",
      "name",
      "value",
      "encrypted_value",
      "path",
      "expires_utc",
      "is_secure",
      "is_httponly",
      "samesite",
      hasTopFrame ? "top_frame_site_key" : "'' AS top_frame_site_key",
      hasHasExpires ? "has_expires" : "1 AS has_expires",
    ].join(", ");
    const orderBy =
      hasLastUpdateUtc && hasCreationUtc
        ? "ORDER BY last_update_utc ASC, creation_utc ASC"
        : hasCreationUtc
          ? "ORDER BY creation_utc ASC"
          : "";

    const rows = db
      .prepare(`SELECT ${selectCols} FROM cookies ${orderBy}`)
      .all() as unknown as Array<{
      host_key?: string;
      name?: string;
      value?: string;
      encrypted_value?: Uint8Array | Buffer | null;
      path?: string;
      expires_utc?: number | bigint;
      is_secure?: number | bigint;
      is_httponly?: number | bigint;
      samesite?: number | bigint;
      top_frame_site_key?: string;
      has_expires?: number | bigint;
    }>;

    const deduped = new Map<string, BrowserCookieInput>();
    let skipped = 0;
    let expiredSkipped = 0;
    let partitionedSkipped = 0;
    let v20BlockedCount = 0;
    let keyMissing = false;
    let macKeyCache: Buffer | null | undefined;
    let winKeyCache: Buffer | null | undefined;
    const total = rows.length;

    for (let i = 0; i < total; i += 1) {
      if (opts.shouldCancel?.()) break;
      if (i > 0 && i % 200 === 0) {
        opts.onProgress?.(i, total);
      }
      const row = rows[i]!;
      const hostKey = String(row.host_key ?? "").trim();
      const name = String(row.name ?? "").trim();
      if (!hostKey || !name || !hostMatchesFilters(hostKey, filters)) {
        skipped += 1;
        continue;
      }
      const topFrameKey = String(row.top_frame_site_key ?? "").trim();
      if (topFrameKey) {
        partitionedSkipped += 1;
        skipped += 1;
        continue;
      }
      const hasExpiresFlag =
        row.has_expires === undefined ? true : Number(row.has_expires) !== 0;
      const expires = hasExpiresFlag ? webkitTimestampToUnixSec(row.expires_utc) : undefined;
      if (expires !== undefined && expires <= nowSec) {
        expiredSkipped += 1;
        skipped += 1;
        continue;
      }

      let cookieValue = typeof row.value === "string" ? row.value : "";
      if (!cookieValue && row.encrypted_value && row.encrypted_value.length > 0) {
        const prefix = Buffer.from(row.encrypted_value).subarray(0, 3).toString("ascii");
        if (prefix === "v20") {
          v20BlockedCount += 1;
          skipped += 1;
          continue;
        }
        if (prefix === "v10" || prefix === "v11") {
          if (opts.platform === "win32") {
            if (winKeyCache === undefined) winKeyCache = opts.getWindowsMasterKey();
          } else {
            if (macKeyCache === undefined) macKeyCache = opts.getMacKey();
          }
        }
        const dec = decryptChromiumSecret(row.encrypted_value, {
          platform: opts.platform,
          kind: "cookie",
          hostKey,
          macKey: macKeyCache ?? null,
          windowsMasterKey: winKeyCache ?? null,
        });
        if (!dec.ok) {
          if (dec.reason === "v20_blocked") v20BlockedCount += 1;
          if (dec.reason === "missing_key") keyMissing = true;
          skipped += 1;
          continue;
        }
        cookieValue = dec.value;
      }
      if (/[\x00-\x08\x0a-\x1f\x7f]/.test(cookieValue)) {
        skipped += 1;
        continue;
      }

      const cookiePath = String(row.path ?? "/") || "/";
      const hostOnly = !hostKey.startsWith(".");
      const isHostPrefix = name.startsWith("__Host-");
      const isSecurePrefix = name.startsWith("__Secure-");
      const secure = isHostPrefix || isSecurePrefix ? true : Boolean(Number(row.is_secure ?? 0));
      let sameSite = mapChromiumSameSite(row.samesite);
      if (sameSite === "None" && !secure) {
        sameSite = undefined;
      }
      const key = `${hostKey.toLowerCase()}\0${cookiePath}\0${name}`;
      deduped.set(key, {
        name,
        value: cookieValue,
        domain: hostKey,
        hostOnly: isHostPrefix ? true : hostOnly,
        path: isHostPrefix ? "/" : cookiePath,
        ...(expires !== undefined ? { expires } : {}),
        secure,
        httpOnly: Boolean(Number(row.is_httponly ?? 0)),
        ...(sameSite ? { sameSite } : {}),
      });
    }
    opts.onProgress?.(total, total);

    return {
      cookies: Array.from(deduped.values()),
      skipped,
      expiredSkipped,
      partitionedSkipped,
      v20BlockedCount,
      keyMissing,
    };
  } finally {
    db.close();
  }
}

export function parseChromiumLoginDataDb(
  copiedDbPath: string,
  opts: {
    platform: NodeJS.Platform;
    domainFilter?: string[];
    getMacKey: () => Buffer | null;
    getWindowsMasterKey: () => Buffer | null;
    onProgress?: (processed: number, total: number) => void;
    shouldCancel?: () => boolean;
  },
): {
  entries: Array<{ origin: string; username: string; password: string }>;
  skipped: number;
  v20BlockedCount: number;
  keyMissing: boolean;
} {
  const filters = normalizeDomainFilters(opts.domainFilter);
  const db = new DatabaseSync(copiedDbPath, { readOnly: true, readBigInts: true });
  try {
    const rows = db
      .prepare(
        "SELECT origin_url, action_url, username_value, password_value FROM logins",
      )
      .all() as unknown as Array<{
      origin_url?: string;
      action_url?: string;
      username_value?: string;
      password_value?: Uint8Array | Buffer | null;
    }>;

    const entries: Array<{ origin: string; username: string; password: string }> = [];
    let skipped = 0;
    let v20BlockedCount = 0;
    let keyMissing = false;
    let macKeyCache: Buffer | null | undefined;
    let winKeyCache: Buffer | null | undefined;
    const total = rows.length;

    for (let i = 0; i < total; i += 1) {
      if (opts.shouldCancel?.()) break;
      if (i > 0 && i % 200 === 0) {
        opts.onProgress?.(i, total);
      }
      const row = rows[i]!;
      const origin =
        normalizeExactOrigin(String(row.origin_url ?? "")) ??
        normalizeExactOrigin(String(row.action_url ?? ""));
      if (!origin || !hostMatchesFilters(origin, filters)) {
        skipped += 1;
        continue;
      }
      if (!row.password_value || row.password_value.length === 0) {
        skipped += 1;
        continue;
      }
      const prefix = Buffer.from(row.password_value).subarray(0, 3).toString("ascii");
      if (prefix === "v20") {
        v20BlockedCount += 1;
        skipped += 1;
        continue;
      }
      if (prefix === "v10" || prefix === "v11") {
        if (opts.platform === "win32") {
          if (winKeyCache === undefined) winKeyCache = opts.getWindowsMasterKey();
        } else {
          if (macKeyCache === undefined) macKeyCache = opts.getMacKey();
        }
      }
      const dec = decryptChromiumSecret(row.password_value, {
        platform: opts.platform,
        kind: "password",
        macKey: macKeyCache ?? null,
        windowsMasterKey: winKeyCache ?? null,
      });
      if (!dec.ok || !dec.value) {
        if (!dec.ok && dec.reason === "v20_blocked") v20BlockedCount += 1;
        if (!dec.ok && dec.reason === "missing_key") keyMissing = true;
        skipped += 1;
        continue;
      }
      entries.push({
        origin,
        username: String(row.username_value ?? "").trim(),
        password: dec.value,
      });
    }
    opts.onProgress?.(total, total);

    return { entries, skipped, v20BlockedCount, keyMissing };
  } finally {
    db.close();
  }
}

/** RFC-4180 CSV parser supporting quoted commas, embedded newlines, escaped quotes, and UTF-8 BOM. */
export function parsePasswordsCsv(
  rawText: string,
): Array<{ origin: string; username: string; password: string; note: string }> {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length < 2) return [];

  const headers = rows[0]!.map((h) => h.trim().toLowerCase());
  const findCol = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const urlIdx = findCol(["url", "origin", "website", "login_uri"]);
  const userIdx = findCol(["username", "user", "login_username", "email"]);
  const passIdx = findCol(["password", "pass", "login_password"]);
  const noteIdx = findCol(["note", "notes", "comments"]);
  if (urlIdx < 0 || passIdx < 0) return [];

  const out: Array<{ origin: string; username: string; password: string; note: string }> = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r]!;
    const rawUrl = (cols[urlIdx] ?? "").trim();
    const password = cols[passIdx] ?? "";
    if (!rawUrl || !password) continue;
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const origin = normalizeExactOrigin(withScheme);
    if (!origin) continue;
    out.push({
      origin,
      username: userIdx >= 0 ? (cols[userIdx] ?? "").trim() : "",
      password,
      note: noteIdx >= 0 ? (cols[noteIdx] ?? "").trim() : "",
    });
  }
  return out;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

export function parseNetscapeBookmarksHtml(
  html: string,
  source = "import:html",
): VaultBookmarkItem[] {
  const out: VaultBookmarkItem[] = [];
  const folderStack: string[] = [];
  const tokenRegex = /<H3[^>]*>([\s\S]*?)<\/H3>|<\/DL>|<A\s+[^>]*HREF=["']([^"']+)["'][^>]*>([\s\S]*?)<\/A>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    if (match[1] !== undefined) {
      folderStack.push(decodeHtmlEntities(match[1].replace(/<[^>]+>/g, "").trim()));
    } else if (match[0].toUpperCase().startsWith("</DL")) {
      folderStack.pop();
    } else if (match[2] !== undefined) {
      const url = decodeHtmlEntities(match[2].trim());
      if (!normalizeExactOrigin(url)) continue;
      const title = decodeHtmlEntities((match[3] ?? "").replace(/<[^>]+>/g, "").trim()) || url;
      out.push({
        url,
        title,
        folder: folderStack.filter(Boolean).join("/"),
        source,
      });
    }
  }
  return out;
}

function listProfilesInRoot(
  desc: ChromiumBrowserDescriptor,
  rootPath: string,
): DetectedChromiumProfile[] {
  const infoCache: Record<string, { name?: string; gaia_name?: string }> = {};
  const localStatePath = path.join(rootPath, "Local State");
  if (fs.existsSync(localStatePath)) {
    try {
      const ls = JSON.parse(fs.readFileSync(localStatePath, "utf8")) as {
        profile?: { info_cache?: Record<string, { name?: string; gaia_name?: string }> };
      };
      if (ls.profile?.info_cache && typeof ls.profile.info_cache === "object") {
        Object.assign(infoCache, ls.profile.info_cache);
      }
    } catch {
      // ignore invalid Local State JSON
    }
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const profileNames = new Set<string>();
  for (const key of Object.keys(infoCache)) {
    if (fs.existsSync(path.join(rootPath, key))) {
      profileNames.add(key);
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)) {
      profileNames.add(entry.name);
    }
  }

  const profiles: DetectedChromiumProfile[] = [];
  for (const dirName of Array.from(profileNames).sort()) {
    const profilePath = path.join(rootPath, dirName);
    const available: DetectedProfileDataAvailability = {
      bookmarks: fs.existsSync(path.join(profilePath, "Bookmarks")),
      history: fs.existsSync(path.join(profilePath, "History")),
      cookies: resolveCookiesPath(profilePath) !== null,
      passwords: fs.existsSync(path.join(profilePath, "Login Data")),
    };
    const meta = infoCache[dirName];
    const displayName =
      (typeof meta?.name === "string" && meta.name.trim()) ||
      (typeof meta?.gaia_name === "string" && meta.gaia_name.trim()) ||
      dirName;
    profiles.push({
      browserId: desc.id,
      browserName: desc.displayName,
      profileDirName: dirName,
      displayName,
      profilePath,
      available,
    });
  }
  return profiles;
}

async function pathExistsAsync(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function resolveBrowserRootAsync(
  desc: ChromiumBrowserDescriptor,
  platform: NodeJS.Platform,
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>,
): Promise<string | null> {
  const explicit = overrideRoots?.[desc.id];
  if (explicit) {
    return (await pathExistsAsync(explicit)) ? explicit : null;
  }
  const candidates =
    platform === "darwin"
      ? desc.rootsByPlatform.darwin
      : platform === "win32"
        ? desc.rootsByPlatform.win32
        : desc.rootsByPlatform.linux;
  for (const candidate of candidates) {
    if (await pathExistsAsync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function resolveCookiesPathAsync(profileDir: string): Promise<string | null> {
  const nested = path.join(profileDir, "Network", "Cookies");
  if (await pathExistsAsync(nested)) return nested;
  const legacy = path.join(profileDir, "Cookies");
  if (await pathExistsAsync(legacy)) return legacy;
  return null;
}

export async function copySqliteWithSidecarsAsync(
  srcPath: string,
  destPath: string,
): Promise<void> {
  await fs.promises.copyFile(srcPath, destPath);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const srcSidecar = `${srcPath}${suffix}`;
    if (await pathExistsAsync(srcSidecar)) {
      await fs.promises.copyFile(srcSidecar, `${destPath}${suffix}`);
    }
  }
}

export async function listProfilesInRootAsync(
  desc: ChromiumBrowserDescriptor,
  rootPath: string,
): Promise<DetectedChromiumProfile[]> {
  const infoCache: Record<string, { name?: string; gaia_name?: string }> = {};
  const localStatePath = path.join(rootPath, "Local State");
  if (await pathExistsAsync(localStatePath)) {
    try {
      const ls = JSON.parse(await fs.promises.readFile(localStatePath, "utf8")) as {
        profile?: { info_cache?: Record<string, { name?: string; gaia_name?: string }> };
      };
      if (ls.profile?.info_cache && typeof ls.profile.info_cache === "object") {
        Object.assign(infoCache, ls.profile.info_cache);
      }
    } catch {
      // ignore invalid Local State JSON
    }
  }

  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(rootPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const profileNames = new Set<string>();
  for (const key of Object.keys(infoCache)) {
    if (await pathExistsAsync(path.join(rootPath, key))) {
      profileNames.add(key);
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)) {
      profileNames.add(entry.name);
    }
  }

  const profiles: DetectedChromiumProfile[] = [];
  for (const dirName of Array.from(profileNames).sort()) {
    const profilePath = path.join(rootPath, dirName);
    const [bookmarks, history, cookiesPath, passwords] = await Promise.all([
      pathExistsAsync(path.join(profilePath, "Bookmarks")),
      pathExistsAsync(path.join(profilePath, "History")),
      resolveCookiesPathAsync(profilePath),
      pathExistsAsync(path.join(profilePath, "Login Data")),
    ]);
    const meta = infoCache[dirName];
    const displayName =
      (typeof meta?.name === "string" && meta.name.trim()) ||
      (typeof meta?.gaia_name === "string" && meta.gaia_name.trim()) ||
      dirName;
    profiles.push({
      browserId: desc.id,
      browserName: desc.displayName,
      profileDirName: dirName,
      displayName,
      profilePath,
      available: {
        bookmarks,
        history,
        cookies: cookiesPath !== null,
        passwords,
      },
    });
  }
  return profiles;
}

export async function detectChromiumProfilesWithAsyncFs(opts: {
  platform: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  signal?: AbortSignal;
  onBrowserProgress?: (
    browserId: ChromiumBrowserId,
    displayName: string,
    index: number,
    total: number,
  ) => void;
}): Promise<DetectedChromiumBrowser[]> {
  const descriptors = getChromiumBrowserDescriptors();
  const out: DetectedChromiumBrowser[] = [];
  for (let i = 0; i < descriptors.length; i += 1) {
    if (opts.signal?.aborted) break;
    const desc = descriptors[i]!;
    opts.onBrowserProgress?.(desc.id, desc.displayName, i, descriptors.length);
    const rootPath = await resolveBrowserRootAsync(desc, opts.platform, opts.overrideRoots);
    if (!rootPath) {
      out.push({
        browserId: desc.id,
        displayName: desc.displayName,
        installed: false,
        rootPath: null,
        profiles: [],
      });
      continue;
    }
    const profiles = await listProfilesInRootAsync(desc, rootPath);
    out.push({
      browserId: desc.id,
      displayName: desc.displayName,
      installed: true,
      rootPath,
      profiles,
    });
  }
  return out;
}

interface ExtractedProfileData {
  bookmarks: VaultBookmarkItem[];
  history: VaultHistoryItem[];
  cookies: BrowserCookieInput[];
  cookiesSkipped: number;
  cookiesExpiredSkipped: number;
  cookiesPartitionedSkipped: number;
  cookiesKeyMissing: boolean;
  logins: Array<{ origin: string; username: string; password: string }>;
  passwordsSkipped: number;
  passwordsKeyMissing: boolean;
  v20BlockedCount: number;
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function makeEmptyResult(
  jobId: string,
  primary: ElectronImportTargetProfile,
  cancelled: boolean,
): ElectronImportExecuteResult {
  return {
    ok: !cancelled,
    jobId,
    cancelled,
    browserId: primary.browserId,
    profileDirName: primary.profileDirName,
    bookmarksImported: 0,
    bookmarksSkipped: 0,
    historyImported: 0,
    historySkipped: 0,
    cookiesImported: 0,
    cookiesSkipped: 0,
    cookiesExpiredSkipped: 0,
    cookiesPartitionedSkipped: 0,
    passwordsImported: 0,
    passwordsUpdated: 0,
    passwordsSkipped: 0,
    v20BlockedCount: 0,
    reloadedTabs: 0,
    profileResults: [],
    warnings: [],
    needsFallback: false,
  };
}

/**
 * 共享 Chromium 系本地浏览器数据导入器（仅支持 Google Chrome、Microsoft Edge、Arc）。
 * 严格用户触发：探测阶段零 Keychain 弹窗、零敏感库读取；异步 worker_thread / fs.promises 执行并支持随时取消；
 * 导入阶段复制至 0700 临时目录并在 finally 彻底清除。
 */
export class ChromiumBrowserImporter {
  private readonly platform: NodeJS.Platform;
  private readonly tmpRoot: string;
  private readonly activeJobs = new Map<string, ActiveImportJob>();

  constructor(private readonly deps: BrowserImporterDeps) {
    this.platform = deps.platform ?? process.platform;
    this.tmpRoot = path.join(
      deps.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "tmp",
    );
  }

  private resolveWorkerUrl(): URL | null {
    if (this.deps.useWorker === false) return null;
    try {
      const candidate = new URL("./browser-importer-worker.js", import.meta.url);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore in non-file URL environments (Vitest TS transform)
    }
    return null;
  }

  private emitProgress(event: ElectronImportProgressPayload): void {
    try {
      this.deps.onProgress?.(event);
    } catch {
      // ignore listener errors
    }
  }

  private resolveEffectiveOverrides(): {
    roots: Partial<Record<ChromiumBrowserId, string>> | undefined;
    keychain: Partial<Record<ChromiumBrowserId, string>> | null;
  } {
    const envTest = readEnvTestOverrides(process.env);
    return {
      roots: this.deps.overrideRoots ?? envTest.roots ?? undefined,
      keychain: envTest.keychain,
    };
  }

  cancelJob(jobId?: string): boolean {
    if (jobId) {
      const job = this.activeJobs.get(jobId);
      if (!job) return false;
      job.controller.abort();
      if (job.worker) {
        void job.worker.terminate().catch(() => undefined);
      }
      for (const dir of job.stageDirs) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
      job.stageDirs.clear();
      return true;
    }
    if (this.activeJobs.size === 0) return false;
    for (const job of this.activeJobs.values()) {
      job.controller.abort();
      if (job.worker) {
        void job.worker.terminate().catch(() => undefined);
      }
      for (const dir of job.stageDirs) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
      job.stageDirs.clear();
    }
    return true;
  }

  /** Step 1 (sync legacy helper): 只读枚举本机 Chrome / Edge / Arc 可用配置文件与数据存在性。 */
  detectChromiumProfiles(): DetectedChromiumBrowser[] {
    const { roots } = this.resolveEffectiveOverrides();
    const descriptors = getChromiumBrowserDescriptors();
    return descriptors.map((desc) => {
      const rootPath = resolveBrowserRoot(desc, this.platform, roots);
      if (!rootPath) {
        return {
          browserId: desc.id,
          displayName: desc.displayName,
          installed: false,
          rootPath: null,
          profiles: [],
        };
      }
      return {
        browserId: desc.id,
        displayName: desc.displayName,
        installed: true,
        rootPath,
        profiles: listProfilesInRoot(desc, rootPath),
      };
    });
  }

  /** Step 1 (non-blocking async / worker_thread): 只读扫描 Chrome / Edge / Arc，零主线程阻塞、零钥匙串读取、支持取消。 */
  async detectChromiumProfilesAsync(opts?: {
    jobId?: string;
    signal?: AbortSignal;
  }): Promise<DetectedChromiumBrowser[]> {
    const jobId = opts?.jobId?.trim() || `detect-${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    const job: ActiveImportJob = { controller, stageDirs: new Set() };
    this.activeJobs.set(jobId, job);
    const onExternalAbort = () => controller.abort();
    opts?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    const { roots } = this.resolveEffectiveOverrides();
    const workerUrl = this.resolveWorkerUrl();
    try {
      this.emitProgress({
        jobId,
        phase: "detecting",
        targetIndex: 0,
        targetCount: 3,
        processed: 0,
        total: 3,
        percent: 5,
        message: "正在扫描本机 Chrome / Edge / Arc 配置文件…",
      });
      let browsers: DetectedChromiumBrowser[];
      if (workerUrl) {
        browsers = await new Promise<DetectedChromiumBrowser[]>((resolve, reject) => {
          const worker = new Worker(workerUrl, {
            workerData: {
              kind: "detect",
              platform: this.platform,
              overrideRoots: roots,
            },
          });
          job.worker = worker;
          let settled = false;
          const finishResolve = (val: DetectedChromiumBrowser[]) => {
            if (settled) return;
            settled = true;
            resolve(val);
          };
          const finishReject = (err: unknown) => {
            if (settled) return;
            settled = true;
            reject(err);
          };
          controller.signal.addEventListener(
            "abort",
            () => {
              void worker.terminate().catch(() => undefined);
              finishResolve([]);
            },
            { once: true },
          );
          worker.on("message", (msg: Record<string, unknown>) => {
            if (msg.type === "progress") {
              const idx = Number(msg.index ?? 0);
              const total = Math.max(1, Number(msg.total ?? 3));
              this.emitProgress({
                jobId,
                phase: "detecting",
                browserId: msg.browserId as ChromiumBrowserId | undefined,
                browserName: typeof msg.displayName === "string" ? msg.displayName : undefined,
                targetIndex: idx,
                targetCount: total,
                processed: idx,
                total,
                percent: Math.round(((idx + 0.5) / total) * 100),
                message: `正在检测 ${String(msg.displayName ?? "")}…`,
              });
            } else if (msg.type === "detect_result") {
              void worker.terminate().catch(() => undefined);
              finishResolve(
                Array.isArray(msg.browsers) ? (msg.browsers as DetectedChromiumBrowser[]) : [],
              );
            } else if (msg.type === "error") {
              void worker.terminate().catch(() => undefined);
              finishReject(new Error(String(msg.error ?? "探测失败")));
            }
          });
          worker.on("error", finishReject);
          worker.on("exit", (code) => {
            if (!settled) {
              if (controller.signal.aborted) finishResolve([]);
              else finishReject(new Error(`Browser detect worker exited with code ${code}`));
            }
          });
        });
      } else {
        browsers = await detectChromiumProfilesWithAsyncFs({
          platform: this.platform,
          overrideRoots: roots,
          signal: controller.signal,
          onBrowserProgress: (browserId, displayName, idx, total) => {
            this.emitProgress({
              jobId,
              phase: "detecting",
              browserId,
              browserName: displayName,
              targetIndex: idx,
              targetCount: total,
              processed: idx,
              total,
              percent: Math.round(((idx + 0.5) / Math.max(1, total)) * 100),
              message: `正在检测 ${displayName}…`,
            });
          },
        });
      }
      this.emitProgress({
        jobId,
        phase: controller.signal.aborted ? "cancelled" : "done",
        targetIndex: browsers.length,
        targetCount: browsers.length,
        processed: browsers.length,
        total: browsers.length,
        percent: 100,
        message: controller.signal.aborted ? "已取消扫描" : "扫描完成",
      });
      return browsers;
    } finally {
      opts?.signal?.removeEventListener("abort", onExternalAbort);
      this.activeJobs.delete(jobId);
    }
  }

  private async extractProfileInProcess(params: {
    desc: ChromiumBrowserDescriptor;
    profilePath: string;
    stageDir: string;
    opts: ElectronImportExecuteArgs;
    getMacKey: () => Promise<Buffer | null>;
    getWinKey: () => Promise<Buffer | null>;
    signal: AbortSignal;
    onSubProgress: (phase: ElectronImportPhase, processed: number, total: number, message: string) => void;
  }): Promise<ExtractedProfileData> {
    const out: ExtractedProfileData = {
      bookmarks: [],
      history: [],
      cookies: [],
      cookiesSkipped: 0,
      cookiesExpiredSkipped: 0,
      cookiesPartitionedSkipped: 0,
      cookiesKeyMissing: false,
      logins: [],
      passwordsSkipped: 0,
      passwordsKeyMissing: false,
      v20BlockedCount: 0,
    };
    const sourceTag = `import:${params.desc.id}`;

    if (params.opts.includeBookmarks && !params.signal.aborted) {
      const bmSrc = path.join(params.profilePath, "Bookmarks");
      if (await pathExistsAsync(bmSrc)) {
        params.onSubProgress("reading", 0, 1, `正在读取 ${params.desc.displayName} 书签…`);
        const bmCopy = path.join(params.stageDir, "Bookmarks");
        await fs.promises.copyFile(bmSrc, bmCopy);
        out.bookmarks = parseChromiumBookmarksJson(
          await fs.promises.readFile(bmCopy, "utf8"),
          sourceTag,
        );
        await yieldEventLoop();
      }
    }

    if (params.opts.includeHistory && !params.signal.aborted) {
      const hisSrc = path.join(params.profilePath, "History");
      if (await pathExistsAsync(hisSrc)) {
        params.onSubProgress("reading", 0, 1, `正在复制并读取 ${params.desc.displayName} 历史记录…`);
        const hisCopy = path.join(params.stageDir, "History");
        await copySqliteWithSidecarsAsync(hisSrc, hisCopy);
        out.history = parseChromiumHistoryDb(hisCopy, sourceTag, MAX_IMPORT_HISTORY_ROWS);
        await yieldEventLoop();
      }
    }

    let cachedMacKey: Buffer | null = null;
    let cachedWinKey: Buffer | null = null;
    let macKeyFetched = false;
    let winKeyFetched = false;

    const ensureKeyIfNeeded = async (copiedDbPath: string, table: "cookies" | "logins", column: "encrypted_value" | "password_value") => {
      if (!dbHasV10EncryptedValues(copiedDbPath, table, column)) return;
      if (this.platform === "win32") {
        if (!winKeyFetched) {
          winKeyFetched = true;
          params.onSubProgress("keychain", 0, 1, `正在读取 ${params.desc.displayName} 系统解密密钥…`);
          cachedWinKey = await params.getWinKey();
        }
      } else {
        if (!macKeyFetched) {
          macKeyFetched = true;
          params.onSubProgress("keychain", 0, 1, `请在系统弹窗中允许读取 ${params.desc.displayName} 钥匙串…`);
          cachedMacKey = await params.getMacKey();
        }
      }
    };

    if (params.opts.includeCookies && !params.signal.aborted) {
      const cookieSrc = await resolveCookiesPathAsync(params.profilePath);
      if (cookieSrc) {
        params.onSubProgress("reading", 0, 1, `正在复制 ${params.desc.displayName} Cookies 数据库…`);
        const cookieCopy = path.join(params.stageDir, "Cookies");
        await copySqliteWithSidecarsAsync(cookieSrc, cookieCopy);
        await ensureKeyIfNeeded(cookieCopy, "cookies", "encrypted_value");
        if (!params.signal.aborted) {
          const parsedCookies = parseChromiumCookiesDb(cookieCopy, {
            platform: this.platform,
            domainFilter: params.opts.domainFilter,
            getMacKey: () => cachedMacKey,
            getWindowsMasterKey: () => cachedWinKey,
            shouldCancel: () => params.signal.aborted,
            onProgress: (processed, total) => {
              params.onSubProgress(
                "reading",
                processed,
                total,
                `正在解密 ${params.desc.displayName} Cookies (${processed}/${total})…`,
              );
            },
          });
          out.cookies = parsedCookies.cookies;
          out.cookiesSkipped = parsedCookies.skipped;
          out.cookiesExpiredSkipped = parsedCookies.expiredSkipped;
          out.cookiesPartitionedSkipped = parsedCookies.partitionedSkipped;
          out.cookiesKeyMissing = parsedCookies.keyMissing;
          out.v20BlockedCount += parsedCookies.v20BlockedCount;
        }
        await yieldEventLoop();
      }
    }

    if (params.opts.includePasswords && !params.signal.aborted) {
      const loginSrc = path.join(params.profilePath, "Login Data");
      if (await pathExistsAsync(loginSrc)) {
        params.onSubProgress("reading", 0, 1, `正在复制 ${params.desc.displayName} 登录凭据数据库…`);
        const loginCopy = path.join(params.stageDir, "Login Data");
        await copySqliteWithSidecarsAsync(loginSrc, loginCopy);
        await ensureKeyIfNeeded(loginCopy, "logins", "password_value");
        if (!params.signal.aborted) {
          const parsedLogins = parseChromiumLoginDataDb(loginCopy, {
            platform: this.platform,
            domainFilter: params.opts.domainFilter,
            getMacKey: () => cachedMacKey,
            getWindowsMasterKey: () => cachedWinKey,
            shouldCancel: () => params.signal.aborted,
            onProgress: (processed, total) => {
              params.onSubProgress(
                "reading",
                processed,
                total,
                `正在解密 ${params.desc.displayName} 密码 (${processed}/${total})…`,
              );
            },
          });
          out.logins = parsedLogins.entries;
          out.passwordsSkipped = parsedLogins.skipped;
          out.passwordsKeyMissing = parsedLogins.keyMissing;
          out.v20BlockedCount += parsedLogins.v20BlockedCount;
        }
        await yieldEventLoop();
      }
    }

    return out;
  }

  private async extractProfileInWorker(params: {
    workerUrl: URL;
    job: ActiveImportJob;
    desc: ChromiumBrowserDescriptor;
    profilePath: string;
    stageDir: string;
    opts: ElectronImportExecuteArgs;
    getMacKey: () => Promise<Buffer | null>;
    getWinKey: () => Promise<Buffer | null>;
    onSubProgress: (phase: ElectronImportPhase, processed: number, total: number, message: string) => void;
  }): Promise<ExtractedProfileData> {
    return new Promise<ExtractedProfileData>((resolve, reject) => {
      const worker = new Worker(params.workerUrl, {
        workerData: {
          kind: "extract_profile",
          platform: this.platform,
          browserId: params.desc.id,
          displayName: params.desc.displayName,
          profilePath: params.profilePath,
          stageDir: params.stageDir,
          includeBookmarks: Boolean(params.opts.includeBookmarks),
          includeHistory: Boolean(params.opts.includeHistory),
          includeCookies: Boolean(params.opts.includeCookies),
          includePasswords: Boolean(params.opts.includePasswords),
          domainFilter: params.opts.domainFilter ?? [],
          historyLimit: MAX_IMPORT_HISTORY_ROWS,
        },
      });
      params.job.worker = worker;
      let settled = false;
      const doneResolve = (val: ExtractedProfileData) => {
        if (settled) return;
        settled = true;
        if (params.job.worker === worker) params.job.worker = undefined;
        resolve(val);
      };
      const doneReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        if (params.job.worker === worker) params.job.worker = undefined;
        reject(err);
      };
      const onAbort = () => {
        void worker.terminate().catch(() => undefined);
        doneReject(new Error("IMPORT_CANCELLED"));
      };
      params.job.controller.signal.addEventListener("abort", onAbort, { once: true });

      worker.on("message", (msg: Record<string, unknown>) => {
        if (msg.type === "progress") {
          params.onSubProgress(
            (msg.phase as ElectronImportPhase) || "reading",
            Number(msg.processed ?? 0),
            Number(msg.total ?? 0),
            String(msg.message ?? ""),
          );
          return;
        }
        if (msg.type === "request_key") {
          const reqId = Number(msg.reqId ?? 0);
          const keyKind = msg.keyKind === "win" ? "win" : "mac";
          void (async () => {
            try {
              params.onSubProgress(
                "keychain",
                0,
                1,
                keyKind === "mac"
                  ? `请在系统弹窗中允许读取 ${params.desc.displayName} 钥匙串…`
                  : `正在读取 ${params.desc.displayName} 系统解密密钥…`,
              );
              const keyBuf =
                keyKind === "win" ? await params.getWinKey() : await params.getMacKey();
              worker.postMessage({
                type: "key_response",
                reqId,
                keyHex: keyBuf ? keyBuf.toString("hex") : null,
              });
            } catch {
              worker.postMessage({ type: "key_response", reqId, keyHex: null });
            }
          })();
          return;
        }
        if (msg.type === "extract_result") {
          params.job.controller.signal.removeEventListener("abort", onAbort);
          void worker.terminate().catch(() => undefined);
          doneResolve(msg.data as ExtractedProfileData);
          return;
        }
        if (msg.type === "error") {
          params.job.controller.signal.removeEventListener("abort", onAbort);
          void worker.terminate().catch(() => undefined);
          doneReject(new Error(String(msg.error ?? "读取浏览器配置失败")));
        }
      });
      worker.on("error", (err) => {
        params.job.controller.signal.removeEventListener("abort", onAbort);
        doneReject(err);
      });
      worker.on("exit", (code) => {
        params.job.controller.signal.removeEventListener("abort", onAbort);
        if (!settled) {
          if (params.job.controller.signal.aborted) {
            doneReject(new Error("IMPORT_CANCELLED"));
          } else {
            doneReject(new Error(`Browser import worker exited with code ${code}`));
          }
        }
      });
    });
  }

  /** Step 2 (multi-browser / multi-profile, non-blocking, cancellable): 执行导入并实时推送进度。 */
  async importFromChromiumProfiles(
    opts: ElectronImportExecuteArgs,
  ): Promise<ElectronImportExecuteResult> {
    const rawTargets: ElectronImportTargetProfile[] =
      Array.isArray(opts.targets) && opts.targets.length > 0
        ? opts.targets
        : opts.browserId && opts.profileDirName
          ? [{ browserId: opts.browserId, profileDirName: opts.profileDirName }]
          : [];
    if (rawTargets.length === 0) {
      throw new Error("请至少选择一个要导入的浏览器配置文件。");
    }
    const targets: ElectronImportTargetProfile[] = rawTargets.map((t) => ({
      browserId: t.browserId,
      profileDirName: path.basename(t.profileDirName),
    }));
    const jobId = opts.jobId?.trim() || `import-${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    const job: ActiveImportJob = { controller, stageDirs: new Set() };
    this.activeJobs.set(jobId, job);

    const agg = makeEmptyResult(jobId, targets[0]!, false);
    const { roots, keychain } = this.resolveEffectiveOverrides();
    const descriptors = getChromiumBrowserDescriptors();
    const macKeyCache = new Map<ChromiumBrowserId, Buffer | null>();
    const winKeyCache = new Map<ChromiumBrowserId, Buffer | null>();
    const workerUrl = this.resolveWorkerUrl();
    const totalTargets = targets.length;

    const getMacKeyForBrowser = async (desc: ChromiumBrowserDescriptor): Promise<Buffer | null> => {
      if (macKeyCache.has(desc.id)) return macKeyCache.get(desc.id)!;
      const rawPwd = this.deps.keychainProvider
        ? await this.deps.keychainProvider(desc)
        : keychain && typeof keychain[desc.id] === "string"
          ? keychain[desc.id]!
          : await defaultReadMacKeychainPasswordAsync(desc, controller.signal);
      const derived = rawPwd ? deriveMacV10Key(rawPwd) : null;
      macKeyCache.set(desc.id, derived);
      return derived;
    };

    const getWinKeyForBrowser = async (
      desc: ChromiumBrowserDescriptor,
      rootPath: string,
    ): Promise<Buffer | null> => {
      if (winKeyCache.has(desc.id)) return winKeyCache.get(desc.id)!;
      let key: Buffer | null = null;
      if (this.deps.overrideWindowsMasterKey !== undefined) {
        key = this.deps.overrideWindowsMasterKey;
      } else {
        const localStatePath = path.join(rootPath, "Local State");
        key = await readWindowsMasterKeyAsync(
          localStatePath,
          this.deps.windowsDpapiUnwrap ??
            ((buf) => defaultWindowsDpapiUnwrapAsync(buf, controller.signal)),
        );
      }
      winKeyCache.set(desc.id, key);
      return key;
    };

    try {
      await fs.promises.mkdir(this.tmpRoot, { recursive: true, mode: 0o700 });

      for (let tIdx = 0; tIdx < totalTargets; tIdx += 1) {
        if (controller.signal.aborted) {
          agg.cancelled = true;
          break;
        }
        const target = targets[tIdx]!;
        const desc = descriptors.find((d) => d.id === target.browserId);
        const profileResult: ElectronImportProfileResult = {
          ok: false,
          browserId: target.browserId,
          browserName: desc?.displayName ?? target.browserId,
          profileDirName: target.profileDirName,
          bookmarksImported: 0,
          bookmarksSkipped: 0,
          historyImported: 0,
          historySkipped: 0,
          cookiesImported: 0,
          cookiesSkipped: 0,
          cookiesExpiredSkipped: 0,
          cookiesPartitionedSkipped: 0,
          passwordsImported: 0,
          passwordsUpdated: 0,
          passwordsSkipped: 0,
          v20BlockedCount: 0,
          warnings: [],
          error: null,
        };

        const emitTargetProgress = (
          phase: ElectronImportPhase,
          subPct: number,
          processed: number,
          total: number,
          message: string,
        ) => {
          const overall = ((tIdx + Math.max(0, Math.min(1, subPct))) / totalTargets) * 95;
          this.emitProgress({
            jobId,
            phase,
            browserId: target.browserId,
            browserName: profileResult.browserName,
            profileDirName: target.profileDirName,
            targetIndex: tIdx,
            targetCount: totalTargets,
            processed,
            total,
            percent: Math.round(overall),
            message,
          });
        };

        if (!desc) {
          profileResult.error = `不支持的浏览器类型: ${String(target.browserId)}`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          continue;
        }

        const rootPath = await resolveBrowserRootAsync(desc, this.platform, roots);
        if (!rootPath) {
          profileResult.error = `未检测到 ${desc.displayName} 数据目录。`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          agg.needsFallback = true;
          continue;
        }

        const profilePath = path.join(rootPath, target.profileDirName);
        if (!(await pathExistsAsync(profilePath))) {
          profileResult.error = `未找到配置文件 '${target.profileDirName}'。`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          agg.needsFallback = true;
          continue;
        }

        const stageDir = path.join(this.tmpRoot, `import-${crypto.randomUUID().slice(0, 12)}`);
        await fs.promises.mkdir(stageDir, { recursive: true, mode: 0o700 });
        if (process.platform !== "win32") {
          try {
            await fs.promises.chmod(stageDir, 0o700);
          } catch {
            // ignore
          }
        }
        job.stageDirs.add(stageDir);

        try {
          emitTargetProgress(
            "preparing",
            0.05,
            0,
            1,
            `正在准备 ${desc.displayName} (${target.profileDirName})…`,
          );

          const onSubProgress = (
            phase: ElectronImportPhase,
            processed: number,
            total: number,
            message: string,
          ) => {
            const frac = total > 0 ? processed / total : 0;
            emitTargetProgress(phase, 0.08 + frac * 0.42, processed, total, message);
          };

          const extracted = workerUrl
            ? await this.extractProfileInWorker({
                workerUrl,
                job,
                desc,
                profilePath,
                stageDir,
                opts,
                getMacKey: () => getMacKeyForBrowser(desc),
                getWinKey: () => getWinKeyForBrowser(desc, rootPath),
                onSubProgress,
              })
            : await this.extractProfileInProcess({
                desc,
                profilePath,
                stageDir,
                opts,
                getMacKey: () => getMacKeyForBrowser(desc),
                getWinKey: () => getWinKeyForBrowser(desc, rootPath),
                signal: controller.signal,
                onSubProgress,
              });

          if (controller.signal.aborted) {
            agg.cancelled = true;
            break;
          }

          profileResult.v20BlockedCount += extracted.v20BlockedCount;
          profileResult.cookiesSkipped += extracted.cookiesSkipped;
          profileResult.cookiesExpiredSkipped = extracted.cookiesExpiredSkipped;
          profileResult.cookiesPartitionedSkipped = extracted.cookiesPartitionedSkipped;
          profileResult.passwordsSkipped += extracted.passwordsSkipped;

          if (extracted.cookiesKeyMissing) {
            profileResult.warnings.push(
              `无法获取 ${desc.displayName} 钥匙串解密密钥，部分 Cookie 未导入。`,
            );
          }
          if (extracted.passwordsKeyMissing) {
            profileResult.warnings.push(
              `无法获取 ${desc.displayName} 钥匙串解密密钥，部分密码未导入。`,
            );
          }

          // 1. Write Bookmarks in transactional chunks
          if (extracted.bookmarks.length > 0 && !controller.signal.aborted) {
            const total = extracted.bookmarks.length;
            for (let i = 0; i < total; i += BOOKMARK_CHUNK_SIZE) {
              if (controller.signal.aborted) break;
              const chunk = extracted.bookmarks.slice(i, i + BOOKMARK_CHUNK_SIZE);
              const res = this.deps.vault.upsertBookmarks(chunk);
              profileResult.bookmarksImported += res.imported;
              profileResult.bookmarksSkipped += res.skipped;
              const processed = Math.min(total, i + chunk.length);
              emitTargetProgress(
                "bookmarks",
                0.5 + (processed / total) * 0.1,
                processed,
                total,
                `正在导入 ${desc.displayName} 书签 (${processed}/${total})…`,
              );
              await yieldEventLoop();
            }
          }

          // 2. Write History in transactional chunks
          if (extracted.history.length > 0 && !controller.signal.aborted) {
            const total = extracted.history.length;
            for (let i = 0; i < total; i += HISTORY_CHUNK_SIZE) {
              if (controller.signal.aborted) break;
              const chunk = extracted.history.slice(i, i + HISTORY_CHUNK_SIZE);
              const res = this.deps.vault.upsertHistory(chunk);
              profileResult.historyImported += res.imported;
              profileResult.historySkipped += res.skipped;
              const processed = Math.min(total, i + chunk.length);
              emitTargetProgress(
                "history",
                0.6 + (processed / total) * 0.1,
                processed,
                total,
                `正在导入 ${desc.displayName} 历史记录 (${processed}/${total})…`,
              );
              await yieldEventLoop();
            }
          }

          // 3. Import Cookies into Electron built-in browser session
          if (extracted.cookies.length > 0 && !controller.signal.aborted) {
            const total = extracted.cookies.length;
            emitTargetProgress(
              "cookies",
              0.7,
              0,
              total,
              `正在写入 ${desc.displayName} 登录态 Cookies (0/${total})…`,
            );
            const setRes = await this.deps.setCookies(extracted.cookies, {
              signal: controller.signal,
              onProgress: (processed, tot) => {
                emitTargetProgress(
                  "cookies",
                  0.7 + (tot > 0 ? (processed / tot) * 0.18 : 0.18),
                  processed,
                  tot,
                  `正在写入 ${desc.displayName} 登录态 Cookies (${processed}/${tot})…`,
                );
              },
            });
            profileResult.cookiesImported += setRes.imported;
            profileResult.cookiesSkipped += setRes.skipped;
            profileResult.warnings.push(...setRes.warnings);
          }

          // 4. Write Passwords in transactional AES-256-GCM encrypted chunks
          if (extracted.logins.length > 0 && !controller.signal.aborted) {
            const sourceTag = `import:${desc.id}`;
            const total = extracted.logins.length;
            for (let i = 0; i < total; i += PASSWORD_CHUNK_SIZE) {
              if (controller.signal.aborted) break;
              const chunk = extracted.logins
                .slice(i, i + PASSWORD_CHUNK_SIZE)
                .map((e) => ({ ...e, source: sourceTag }));
              const res = this.deps.vault.upsertCredentialsBatch(chunk);
              profileResult.passwordsImported += res.imported;
              profileResult.passwordsUpdated += res.updated;
              profileResult.passwordsSkipped += res.skipped;
              profileResult.warnings.push(...res.warnings);
              const processed = Math.min(total, i + chunk.length);
              emitTargetProgress(
                "passwords",
                0.88 + (processed / total) * 0.12,
                processed,
                total,
                `正在加密导入 ${desc.displayName} 已保存密码 (${processed}/${total})…`,
              );
              await yieldEventLoop();
            }
          }

          if (controller.signal.aborted) {
            agg.cancelled = true;
            break;
          }

          if (profileResult.v20BlockedCount > 0) {
            profileResult.warnings.push(
              `检测到 ${profileResult.v20BlockedCount} 条 v20 App-Bound 加密数据，受操作系统保护无法直接读取。请改用「文件导入（CSV 密码 / HTML 书签 / storageState.json）」完成迁移。`,
            );
          }
          if (extracted.cookiesExpiredSkipped > 0) {
            profileResult.warnings.push(
              `${desc.displayName} 已跳过 ${extracted.cookiesExpiredSkipped} 条过期 Cookie。`,
            );
          }

          profileResult.ok = true;
        } catch (err) {
          if (controller.signal.aborted || (err instanceof Error && err.message === "IMPORT_CANCELLED")) {
            agg.cancelled = true;
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          profileResult.ok = false;
          profileResult.error = `${desc.displayName} (${target.profileDirName}) 导入失败：${msg}`;
          profileResult.warnings.push(profileResult.error);
          agg.needsFallback = true;
        } finally {
          job.stageDirs.delete(stageDir);
          try {
            await fs.promises.rm(stageDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
        }

        agg.bookmarksImported += profileResult.bookmarksImported;
        agg.bookmarksSkipped += profileResult.bookmarksSkipped;
        agg.historyImported += profileResult.historyImported;
        agg.historySkipped += profileResult.historySkipped;
        agg.cookiesImported += profileResult.cookiesImported;
        agg.cookiesSkipped += profileResult.cookiesSkipped;
        agg.cookiesExpiredSkipped =
          (agg.cookiesExpiredSkipped ?? 0) + (profileResult.cookiesExpiredSkipped ?? 0);
        agg.cookiesPartitionedSkipped =
          (agg.cookiesPartitionedSkipped ?? 0) + (profileResult.cookiesPartitionedSkipped ?? 0);
        agg.passwordsImported += profileResult.passwordsImported;
        agg.passwordsUpdated += profileResult.passwordsUpdated;
        agg.passwordsSkipped += profileResult.passwordsSkipped;
        agg.v20BlockedCount += profileResult.v20BlockedCount;
        agg.warnings.push(...profileResult.warnings);
        if (profileResult.v20BlockedCount > 0) {
          agg.needsFallback = true;
        }
        agg.profileResults!.push(profileResult);
      }

      if (
        !agg.cancelled &&
        agg.cookiesImported > 0 &&
        opts.reloadActiveTabAfterCookieImport !== false &&
        this.deps.onCookiesImported
      ) {
        this.emitProgress({
          jobId,
          phase: "reloading",
          targetIndex: totalTargets,
          targetCount: totalTargets,
          processed: 0,
          total: 1,
          percent: 97,
          message: "正在刷新已打开的网页以应用新导入的登录态…",
        });
        try {
          agg.reloadedTabs = await this.deps.onCookiesImported();
        } catch {
          agg.reloadedTabs = 0;
        }
      }

      agg.warnings = Array.from(new Set(agg.warnings));
      const anySuccess = agg.profileResults!.some((p) => p.ok);
      agg.ok = !agg.cancelled && (anySuccess || agg.profileResults!.length === 0);

      this.emitProgress({
        jobId,
        phase: agg.cancelled ? "cancelled" : "done",
        targetIndex: totalTargets,
        targetCount: totalTargets,
        processed: totalTargets,
        total: totalTargets,
        percent: agg.cancelled ? Math.min(99, Math.round((agg.profileResults!.length / totalTargets) * 100)) : 100,
        message: agg.cancelled ? "已取消导入" : "导入完成",
      });
      return agg;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  /** Legacy single-profile entrypoint delegating to importFromChromiumProfiles. */
  async importFromChromiumProfile(
    opts: ImportRequestOptions,
  ): Promise<ImportExecutionResult> {
    return this.importFromChromiumProfiles({
      ...opts,
      targets: [{ browserId: opts.browserId, profileDirName: opts.profileDirName }],
    });
  }

  /** CSV 密码 / Netscape HTML 书签零权限兜底导入 */
  importFallbackFiles(input: {
    passwordsCsv?: string;
    bookmarksHtml?: string;
  }): FallbackFileImportResult {
    let bookmarksImported = 0;
    let bookmarksSkipped = 0;
    let passwordsImported = 0;
    let passwordsUpdated = 0;
    let passwordsSkipped = 0;
    const warnings: string[] = [];

    if (input.bookmarksHtml && input.bookmarksHtml.trim()) {
      const bmItems = parseNetscapeBookmarksHtml(input.bookmarksHtml, "import:html");
      const bmRes = this.deps.vault.upsertBookmarks(bmItems);
      bookmarksImported = bmRes.imported;
      bookmarksSkipped = bmRes.skipped;
    }

    if (input.passwordsCsv && input.passwordsCsv.trim()) {
      const pwdItems = parsePasswordsCsv(input.passwordsCsv);
      if (pwdItems.length === 0) {
        warnings.push("未在 CSV 文件中识别到有效的 url/password 列。");
      }
      for (const entry of pwdItems) {
        try {
          const saved = this.deps.vault.saveOrUpdateCredential({
            origin: entry.origin,
            username: entry.username,
            password: entry.password,
            note: entry.note,
            source: "import:csv",
          });
          if (saved.action === "created") passwordsImported += 1;
          else if (saved.action === "updated") passwordsUpdated += 1;
          else passwordsSkipped += 1;
        } catch (err) {
          passwordsSkipped += 1;
          warnings.push(redactVaultError(err, [entry.password]));
        }
      }
    }

    return {
      ok: true,
      bookmarksImported,
      bookmarksSkipped,
      passwordsImported,
      passwordsUpdated,
      passwordsSkipped,
      warnings: Array.from(new Set(warnings)),
    };
  }
}
