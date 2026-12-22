import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_ELECTRON_BROWSER_PLUGIN_ID } from "./browser-data-migration.js";
import type { BrowserCookieInput } from "./browser-manager.js";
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

export interface ImportRequestOptions {
  browserId: ChromiumBrowserId;
  profileDirName: string;
  includeBookmarks?: boolean;
  includeHistory?: boolean;
  includeCookies?: boolean;
  includePasswords?: boolean;
  domainFilter?: string[];
}

export interface ImportExecutionResult {
  ok: boolean;
  browserId: ChromiumBrowserId;
  profileDirName: string;
  bookmarksImported: number;
  bookmarksSkipped: number;
  historyImported: number;
  historySkipped: number;
  cookiesImported: number;
  cookiesSkipped: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  v20BlockedCount: number;
  warnings: string[];
  needsFallback: boolean;
}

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
  setCookies: (cookies: ReadonlyArray<BrowserCookieInput>) => Promise<{
    imported: number;
    skipped: number;
    warnings: string[];
  }>;
  platform?: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  keychainProvider?: (desc: ChromiumBrowserDescriptor) => string | null;
  windowsDpapiUnwrap?: (encryptedKey: Buffer) => Buffer | null;
  overrideWindowsMasterKey?: Buffer | null;
}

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
      if (plain.subarray(0, 32).equals(expectedHash)) {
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

export function parseChromiumCookiesDb(
  copiedDbPath: string,
  opts: {
    platform: NodeJS.Platform;
    domainFilter?: string[];
    getMacKey: () => Buffer | null;
    getWindowsMasterKey: () => Buffer | null;
  },
): {
  cookies: BrowserCookieInput[];
  skipped: number;
  v20BlockedCount: number;
  keyMissing: boolean;
} {
  const filters = normalizeDomainFilters(opts.domainFilter);
  const db = new DatabaseSync(copiedDbPath, { readOnly: true, readBigInts: true });
  try {
    const rows = db
      .prepare(
        "SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite FROM cookies",
      )
      .all() as unknown as Array<{
      host_key?: string;
      name?: string;
      value?: string;
      encrypted_value?: Uint8Array | Buffer | null;
      path?: string;
      expires_utc?: number | bigint;
      is_secure?: number;
      is_httponly?: number;
      samesite?: number;
    }>;

    const cookies: BrowserCookieInput[] = [];
    let skipped = 0;
    let v20BlockedCount = 0;
    let keyMissing = false;
    let macKeyCache: Buffer | null | undefined;
    let winKeyCache: Buffer | null | undefined;

    for (const row of rows) {
      const hostKey = String(row.host_key ?? "").trim();
      const name = String(row.name ?? "").trim();
      if (!hostKey || !name || !hostMatchesFilters(hostKey, filters)) {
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

      const expires = webkitTimestampToUnixSec(row.expires_utc);
      const sameSite = mapChromiumSameSite(row.samesite);
      cookies.push({
        name,
        value: cookieValue,
        domain: hostKey,
        path: String(row.path ?? "/") || "/",
        ...(expires !== undefined ? { expires } : {}),
        secure: Boolean(row.is_secure),
        httpOnly: Boolean(row.is_httponly),
        ...(sameSite ? { sameSite } : {}),
      });
    }

    return { cookies, skipped, v20BlockedCount, keyMissing };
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

    for (const row of rows) {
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

/**
 * 共享 Chromium 系本地浏览器数据导入器（仅支持 Google Chrome、Microsoft Edge、Arc）。
 * 严格用户触发：探测阶段零 Keychain 弹窗、零敏感库读取；导入阶段复制至 0700 临时目录并在 finally 彻底清除。
 */
export class ChromiumBrowserImporter {
  private readonly platform: NodeJS.Platform;
  private readonly tmpRoot: string;

  constructor(private readonly deps: BrowserImporterDeps) {
    this.platform = deps.platform ?? process.platform;
    this.tmpRoot = path.join(
      deps.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "tmp",
    );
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

  /** Step 1: 只读枚举本机 Chrome / Edge / Arc 可用配置文件与数据存在性（绝不访问敏感文件或钥匙串）。 */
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

  /** Step 2: 用户显式授权后，复制目标 SQLite/JSON 至 0700 临时目录，解析导入并立即清理临时拷贝。 */
  async importFromChromiumProfile(
    opts: ImportRequestOptions,
  ): Promise<ImportExecutionResult> {
    const warnings: string[] = [];
    const { roots, keychain } = this.resolveEffectiveOverrides();
    const desc = getChromiumBrowserDescriptors().find((d) => d.id === opts.browserId);
    if (!desc) {
      throw new Error(`不支持的浏览器类型: ${String(opts.browserId)}`);
    }
    const rootPath = resolveBrowserRoot(desc, this.platform, roots);
    if (!rootPath) {
      return {
        ok: false,
        browserId: opts.browserId,
        profileDirName: opts.profileDirName,
        bookmarksImported: 0,
        bookmarksSkipped: 0,
        historyImported: 0,
        historySkipped: 0,
        cookiesImported: 0,
        cookiesSkipped: 0,
        passwordsImported: 0,
        passwordsUpdated: 0,
        passwordsSkipped: 0,
        v20BlockedCount: 0,
        warnings: [`未检测到 ${desc.displayName} 数据目录。`],
        needsFallback: true,
      };
    }

    const safeProfileName = path.basename(opts.profileDirName);
    const profilePath = path.join(rootPath, safeProfileName);
    if (!fs.existsSync(profilePath)) {
      return {
        ok: false,
        browserId: opts.browserId,
        profileDirName: safeProfileName,
        bookmarksImported: 0,
        bookmarksSkipped: 0,
        historyImported: 0,
        historySkipped: 0,
        cookiesImported: 0,
        cookiesSkipped: 0,
        passwordsImported: 0,
        passwordsUpdated: 0,
        passwordsSkipped: 0,
        v20BlockedCount: 0,
        warnings: [`未找到配置文件 '${safeProfileName}'。`],
        needsFallback: true,
      };
    }

    fs.mkdirSync(this.tmpRoot, { recursive: true, mode: 0o700 });
    const stageDir = path.join(this.tmpRoot, `import-${crypto.randomUUID().slice(0, 12)}`);
    fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(stageDir, 0o700);
      } catch {
        // ignore
      }
    }

    let bookmarksImported = 0;
    let bookmarksSkipped = 0;
    let historyImported = 0;
    let historySkipped = 0;
    let cookiesImported = 0;
    let cookiesSkipped = 0;
    let passwordsImported = 0;
    let passwordsUpdated = 0;
    let passwordsSkipped = 0;
    let v20BlockedCount = 0;
    let macKeyResolved: Buffer | null | undefined;
    let winKeyResolved: Buffer | null | undefined;

    const getMacKey = (): Buffer | null => {
      if (macKeyResolved !== undefined) return macKeyResolved;
      const rawPwd = this.deps.keychainProvider
        ? this.deps.keychainProvider(desc)
        : keychain && typeof keychain[desc.id] === "string"
          ? keychain[desc.id]!
          : defaultReadMacKeychainPassword(desc);
      macKeyResolved = rawPwd ? deriveMacV10Key(rawPwd) : null;
      return macKeyResolved;
    };

    const getWindowsMasterKey = (): Buffer | null => {
      if (winKeyResolved !== undefined) return winKeyResolved;
      if (this.deps.overrideWindowsMasterKey !== undefined) {
        winKeyResolved = this.deps.overrideWindowsMasterKey;
        return winKeyResolved;
      }
      const localStatePath = path.join(rootPath, "Local State");
      winKeyResolved = readWindowsMasterKey(
        localStatePath,
        this.deps.windowsDpapiUnwrap ?? defaultWindowsDpapiUnwrap,
      );
      return winKeyResolved;
    };

    const sourceTag = `import:${desc.id}`;

    try {
      if (opts.includeBookmarks) {
        const bmSrc = path.join(profilePath, "Bookmarks");
        if (fs.existsSync(bmSrc)) {
          const bmCopy = path.join(stageDir, "Bookmarks");
          fs.copyFileSync(bmSrc, bmCopy);
          const items = parseChromiumBookmarksJson(fs.readFileSync(bmCopy, "utf8"), sourceTag);
          const res = this.deps.vault.upsertBookmarks(items);
          bookmarksImported = res.imported;
          bookmarksSkipped = res.skipped;
        }
      }

      if (opts.includeHistory) {
        const hisSrc = path.join(profilePath, "History");
        if (fs.existsSync(hisSrc)) {
          const hisCopy = path.join(stageDir, "History");
          copySqliteWithSidecars(hisSrc, hisCopy);
          const items = parseChromiumHistoryDb(hisCopy, sourceTag);
          const res = this.deps.vault.upsertHistory(items);
          historyImported = res.imported;
          historySkipped = res.skipped;
        }
      }

      if (opts.includeCookies) {
        const cookieSrc = resolveCookiesPath(profilePath);
        if (cookieSrc) {
          const cookieCopy = path.join(stageDir, "Cookies");
          copySqliteWithSidecars(cookieSrc, cookieCopy);
          const parsedCookies = parseChromiumCookiesDb(cookieCopy, {
            platform: this.platform,
            domainFilter: opts.domainFilter,
            getMacKey,
            getWindowsMasterKey,
          });
          v20BlockedCount += parsedCookies.v20BlockedCount;
          cookiesSkipped += parsedCookies.skipped;
          if (parsedCookies.keyMissing) {
            warnings.push(
              `无法获取 ${desc.displayName} 钥匙串解密密钥，部分 Cookie 未导入。`,
            );
          }
          if (parsedCookies.cookies.length > 0) {
            const setRes = await this.deps.setCookies(parsedCookies.cookies);
            cookiesImported += setRes.imported;
            cookiesSkipped += setRes.skipped;
            warnings.push(...setRes.warnings);
          }
        }
      }

      if (opts.includePasswords) {
        const loginSrc = path.join(profilePath, "Login Data");
        if (fs.existsSync(loginSrc)) {
          const loginCopy = path.join(stageDir, "Login Data");
          copySqliteWithSidecars(loginSrc, loginCopy);
          const parsedLogins = parseChromiumLoginDataDb(loginCopy, {
            platform: this.platform,
            domainFilter: opts.domainFilter,
            getMacKey,
            getWindowsMasterKey,
          });
          v20BlockedCount += parsedLogins.v20BlockedCount;
          passwordsSkipped += parsedLogins.skipped;
          if (parsedLogins.keyMissing) {
            warnings.push(
              `无法获取 ${desc.displayName} 钥匙串解密密钥，部分密码未导入。`,
            );
          }
          for (const entry of parsedLogins.entries) {
            try {
              const saved = this.deps.vault.saveOrUpdateCredential({
                origin: entry.origin,
                username: entry.username,
                password: entry.password,
                source: sourceTag,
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
      }

      if (v20BlockedCount > 0) {
        warnings.push(
          `检测到 ${v20BlockedCount} 条 v20 App-Bound 加密数据，受操作系统保护无法直接读取。请改用「文件导入（CSV 密码 / HTML 书签 / storageState.json）」完成迁移。`,
        );
      }

      return {
        ok: true,
        browserId: desc.id,
        profileDirName: safeProfileName,
        bookmarksImported,
        bookmarksSkipped,
        historyImported,
        historySkipped,
        cookiesImported,
        cookiesSkipped,
        passwordsImported,
        passwordsUpdated,
        passwordsSkipped,
        v20BlockedCount,
        warnings: Array.from(new Set(warnings)),
        needsFallback: v20BlockedCount > 0,
      };
    } finally {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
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
