import { DatabaseSync } from "node:sqlite";
import type { BrowserCookieInput } from "../browser-manager.js";
import {
  normalizeExactOrigin,
  type VaultBookmarkItem,
  type VaultHistoryItem,
} from "../password-vault.js";
import { decryptChromiumSecret } from "./importer-crypto.js";
import {
  hostMatchesFilters,
  mapChromiumSameSite,
  normalizeDomainFilters,
  webkitTimestampToUnixMs,
  webkitTimestampToUnixSec,
} from "./importer-discovery.js";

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
