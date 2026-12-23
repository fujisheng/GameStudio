import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChromiumBrowserImporter,
  decryptChromiumSecret,
  deriveMacV10Key,
  parseChromiumCookiesDb,
  parseNetscapeBookmarksHtml,
  parsePasswordsCsv,
} from "../src/browser-importer.js";
import { PasswordVaultService } from "../src/password-vault.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(dir);
  return dir;
}

function encryptMacV10(plainBytes: Buffer, safeStoragePassword: string): Buffer {
  const key = deriveMacV10Key(safeStoragePassword);
  const iv = Buffer.alloc(16, 0x20);
  const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
  return Buffer.concat([Buffer.from("v10", "ascii"), cipher.update(plainBytes), cipher.final()]);
}

function encryptWindowsV10(plainBytes: Buffer, masterKey: Buffer): Buffer {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, nonce);
  const ct = Buffer.concat([cipher.update(plainBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("v10", "ascii"), nonce, ct, tag]);
}

function buildSyntheticChromiumProfile(opts: {
  rootDir: string;
  profileDirName: string;
  displayName: string;
  safeStoragePassword: string;
  includeV20?: boolean;
}) {
  const profileDir = path.join(opts.rootDir, opts.profileDirName);
  fs.mkdirSync(path.join(profileDir, "Network"), { recursive: true });
  fs.writeFileSync(
    path.join(opts.rootDir, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          [opts.profileDirName]: { name: opts.displayName },
        },
      },
    }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(profileDir, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "Bookmarks Bar",
          children: [
            { type: "url", name: "Example Docs", url: "https://example.com/docs" },
            {
              type: "folder",
              name: "Dev",
              children: [{ type: "url", name: "GitHub", url: "https://github.com" }],
            },
          ],
        },
      },
    }),
    "utf8",
  );

  const hisDb = new DatabaseSync(path.join(profileDir, "History"));
  hisDb.exec("CREATE TABLE urls (url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)");
  const webkitNow = (BigInt(Date.now()) * 1000n) + 11_644_473_600_000_000n;
  hisDb
    .prepare("INSERT INTO urls VALUES (?, ?, ?, ?)")
    .run("https://portal.example.com/home", "Portal Home", 5, Number(webkitNow));
  hisDb.close();

  const cookieDb = new DatabaseSync(path.join(profileDir, "Network", "Cookies"));
  cookieDb.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER)",
  );
  const hostHash = crypto.createHash("sha256").update(".example.com", "utf8").digest();
  const c130Value = Buffer.concat([hostHash, Buffer.from("sess-c130-xyz", "utf8")]);
  cookieDb
    .prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(
      ".example.com",
      "sid",
      "",
      encryptMacV10(c130Value, opts.safeStoragePassword),
      "/",
      Number(webkitNow + 86_400_000_000n),
      1,
      1,
      1,
    );
  if (opts.includeV20) {
    cookieDb
      .prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(".blocked.test", "v20c", "", Buffer.from("v20-app-bound-blob"), "/", 0, 1, 1, 1);
  }
  cookieDb.close();

  const loginDb = new DatabaseSync(path.join(profileDir, "Login Data"));
  loginDb.exec(
    "CREATE TABLE logins (origin_url TEXT, action_url TEXT, username_value TEXT, password_value BLOB)",
  );
  loginDb
    .prepare("INSERT INTO logins VALUES (?, ?, ?, ?)")
    .run(
      "https://example.com/login",
      "https://example.com/auth",
      "bob@example.com",
      encryptMacV10(Buffer.from("ImportedPwd!42", "utf8"), opts.safeStoragePassword),
    );
  if (opts.includeV20) {
    loginDb
      .prepare("INSERT INTO logins VALUES (?, ?, ?, ?)")
      .run("https://blocked.test/login", "", "v20user", Buffer.from("v20-secret"));
  }
  loginDb.close();
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("ChromiumBrowserImporter (Chrome / Edge / Arc)", () => {
  it("detects Chrome/Edge/Arc read-only without calling keychain, imports bookmarks/history/v10 cookies (Chrome 130 32B prefix)/passwords, flags v20, and deletes temp copies", async () => {
    const userDataDir = createTempDir("gs-imp-ud-");
    const chromeRoot = createTempDir("gs-imp-chrome-");
    const edgeRoot = createTempDir("gs-imp-edge-");
    const arcRoot = createTempDir("gs-imp-arc-");
    buildSyntheticChromiumProfile({
      rootDir: chromeRoot,
      profileDirName: "Default",
      displayName: "Work Chrome",
      safeStoragePassword: "chrome-mock-kc-password",
      includeV20: true,
    });
    buildSyntheticChromiumProfile({
      rootDir: edgeRoot,
      profileDirName: "Profile 1",
      displayName: "QA Edge",
      safeStoragePassword: "edge-mock-kc-password",
    });
    buildSyntheticChromiumProfile({
      rootDir: arcRoot,
      profileDirName: "Default",
      displayName: "Main Arc",
      safeStoragePassword: "arc-mock-kc-password",
    });

    const vault = new PasswordVaultService({
      userDataDir,
      primitives: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(`W:${s}`, "utf8"),
        decryptString: (b) => b.toString("utf8").slice(2),
      },
    });
    const keychainSpy = vi.fn((desc: { id: string }) => {
      if (desc.id === "chrome") return "chrome-mock-kc-password";
      if (desc.id === "edge") return "edge-mock-kc-password";
      return "arc-mock-kc-password";
    });
    const importedCookies: Array<{ name: string; value: string; domain?: string }> = [];

    const importer = new ChromiumBrowserImporter({
      userDataDir,
      vault,
      platform: "darwin",
      overrideRoots: { chrome: chromeRoot, edge: edgeRoot, arc: arcRoot },
      keychainProvider: keychainSpy,
      setCookies: async (cookies) => {
        importedCookies.push(...cookies);
        return { imported: cookies.length, skipped: 0, warnings: [] };
      },
    });

    try {
      // Step 1 detection MUST NOT invoke keychain
      const detected = importer.detectChromiumProfiles();
      expect(detected.map((b) => b.browserId)).toEqual(["chrome", "edge", "arc"]);
      expect(detected.find((b) => b.browserId === "chrome")?.profiles[0]?.displayName).toBe("Work Chrome");
      expect(detected.find((b) => b.browserId === "edge")?.profiles[0]?.profileDirName).toBe("Profile 1");
      expect(detected.find((b) => b.browserId === "arc")?.profiles[0]?.displayName).toBe("Main Arc");
      expect(keychainSpy).not.toHaveBeenCalled();

      // Step 2 import Chrome (includes Chrome 130 32B SHA256 cookie prefix + v20 block)
      const res = await importer.importFromChromiumProfile({
        browserId: "chrome",
        profileDirName: "Default",
        includeBookmarks: true,
        includeHistory: true,
        includeCookies: true,
        includePasswords: true,
      });
      expect(res.ok).toBe(true);
      expect(res.bookmarksImported).toBe(2);
      expect(res.historyImported).toBe(1);
      expect(res.cookiesImported).toBe(1);
      expect(importedCookies[0]?.value).toBe("sess-c130-xyz");
      expect(res.passwordsImported).toBe(1);
      expect(res.v20BlockedCount).toBe(2);
      expect(res.needsFallback).toBe(true);
      expect(res.warnings.join(" ")).toContain("v20");

      // Encrypted vault stores NO plaintext password
      const dbRaw = fs.readFileSync(vault.dbPath);
      expect(dbRaw.includes(Buffer.from("ImportedPwd!42"))).toBe(false);
      expect(vault.listOriginHints("https://example.com")[0]?.usernameHint).toBe("bob@example.com");

      // Temp staging directory completely removed in finally
      const tmpRoot = path.join(userDataDir, "plugins", "gs.browser", "tmp");
      expect(fs.existsSync(tmpRoot) ? fs.readdirSync(tmpRoot) : []).toEqual([]);
    } finally {
      vault.close();
    }
  });

  it("supports Windows v10 AES-GCM decryption vector, v20 block message, CSV passwords and Netscape HTML bookmarks fallback", () => {
    const masterKey = crypto.randomBytes(32);
    const enc = encryptWindowsV10(Buffer.from("win-cookie-val", "utf8"), masterKey);
    const dec = decryptChromiumSecret(enc, {
      platform: "win32",
      kind: "cookie",
      windowsMasterKey: masterKey,
    });
    expect(dec).toEqual({ ok: true, value: "win-cookie-val", strippedHostHash: false });

    const v20 = decryptChromiumSecret(Buffer.from("v20xxxx"), {
      platform: "win32",
      kind: "password",
      windowsMasterKey: masterKey,
    });
    expect(v20).toEqual({ ok: false, reason: "v20_blocked" });

    const csv = `\uFEFFname,url,username,password,note\n"Acme, Inc.",https://acme.example.com/login,user1,"p,a""ss",my note`;
    const csvRows = parsePasswordsCsv(csv);
    expect(csvRows).toEqual([
      { origin: "https://acme.example.com", username: "user1", password: 'p,a"ss', note: "my note" },
    ]);

    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Tools</H3><DL><p><DT><A HREF="https://docs.example.com/a?x=1&amp;y=2">Docs &amp; API</A></DL><p></DL><p>`;
    const htmlBookmarks = parseNetscapeBookmarksHtml(html);
    expect(htmlBookmarks).toEqual([
      {
        url: "https://docs.example.com/a?x=1&y=2",
        title: "Docs & API",
        folder: "Tools",
        source: "import:html",
      },
    ]);
  });

  it("sets hostOnly correctly, skips expired and CHIPS partitioned cookies, prefers newer rows, and strips lowercase host SHA256 prefix", () => {
    const dir = createTempDir("gs-imp-cookie-audit-");
    const dbPath = path.join(dir, "Cookies");
    const kc = "audit-kc-pwd";
    const db = new DatabaseSync(dbPath);
    db.exec(
      "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT, creation_utc INTEGER, last_update_utc INTEGER, has_expires INTEGER)",
    );
    const nowUs = BigInt(Date.now()) * 1000n + 11_644_473_600_000_000n;
    const futureUs = Number(nowUs + 86_400_000_000n);
    const pastUs = Number(nowUs - 86_400_000_000n);
    const lowerHash = crypto.createHash("sha256").update("accounts.google.com", "utf8").digest();

    const ins = db.prepare(
      "INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    // 1. Host-only __Host-GAPS with lowercase host_key hash (Chrome 130+)
    ins.run(
      "Accounts.Google.com",
      "__Host-GAPS",
      "",
      encryptMacV10(Buffer.concat([lowerHash, Buffer.from("gaps-token")]), kc),
      "/",
      futureUs,
      1,
      1,
      1,
      "",
      100,
      200,
      1,
    );
    // 2. Domain cookie (.google.com)
    ins.run(".google.com", "__Secure-1PSID", "psid-val", Buffer.alloc(0), "/", futureUs, 1, 1, 0, "", 100, 200, 1);
    // 3. Session cookie (has_expires = 0, expires_utc = 0) MUST be kept
    ins.run("127.0.0.1", "gs_sid", "sess-alive", Buffer.alloc(0), "/", 0, 0, 1, 1, "", 100, 200, 0);
    // 4. Expired cookie MUST be skipped
    ins.run("127.0.0.1", "old_tok", "expired", Buffer.alloc(0), "/", pastUs, 0, 1, 1, "", 100, 200, 1);
    // 5. CHIPS partitioned cookie MUST be skipped so it never overwrites 1P gs_sid
    ins.run("127.0.0.1", "gs_sid", "chips-shadow", Buffer.alloc(0), "/", futureUs, 1, 1, 0, "https://other.site", 300, 400, 1);
    db.close();

    const macKey = deriveMacV10Key(kc);
    const parsed = parseChromiumCookiesDb(dbPath, {
      platform: "darwin",
      getMacKey: () => macKey,
      getWindowsMasterKey: () => null,
    });
    expect(parsed.cookies.map((c) => c.name)).toEqual(["__Host-GAPS", "__Secure-1PSID", "gs_sid"]);
    expect(parsed.cookies[0]).toMatchObject({ name: "__Host-GAPS", value: "gaps-token", hostOnly: true });
    expect(parsed.cookies[1]).toMatchObject({ name: "__Secure-1PSID", value: "psid-val", hostOnly: false, domain: ".google.com" });
    expect(parsed.cookies[2]).toMatchObject({ name: "gs_sid", value: "sess-alive", hostOnly: true });
    expect(parsed.expiredSkipped).toBe(1);
    expect(parsed.partitionedSkipped).toBe(1);
  });

  it("supports async detection, multi-browser/profile import with progress, keychain caching, per-browser error isolation, reload callback, and cancellation", async () => {
    const userDataDir = createTempDir("gs-imp-multi-ud-");
    const chromeRoot = createTempDir("gs-imp-multi-chrome-");
    const edgeRoot = createTempDir("gs-imp-multi-edge-");
    const brokenRoot = createTempDir("gs-imp-multi-arc-");
    buildSyntheticChromiumProfile({
      rootDir: chromeRoot,
      profileDirName: "Default",
      displayName: "Chrome Default",
      safeStoragePassword: "chrome-kc-password",
    });
    buildSyntheticChromiumProfile({
      rootDir: chromeRoot,
      profileDirName: "Profile 1",
      displayName: "Chrome Profile 1",
      safeStoragePassword: "chrome-kc-password",
    });
    buildSyntheticChromiumProfile({
      rootDir: edgeRoot,
      profileDirName: "Default",
      displayName: "Edge Default",
      safeStoragePassword: "edge-kc-password",
    });
    // Broken Arc profile (corrupt Cookies SQLite)
    const arcProfileDir = path.join(brokenRoot, "Default", "Network");
    fs.mkdirSync(arcProfileDir, { recursive: true });
    fs.writeFileSync(path.join(arcProfileDir, "Cookies"), "not a sqlite db", "utf8");

    const vault = new PasswordVaultService({
      userDataDir,
      primitives: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(`W:${s}`, "utf8"),
        decryptString: (b) => b.toString("utf8").slice(2),
      },
    });
    const progressEvents: Array<{ jobId: string; phase: string; percent: number }> = [];
    const keychainSpy = vi.fn((desc: { id: string }) =>
      desc.id === "chrome" ? "chrome-kc-password" : "edge-kc-password",
    );
    const reloadSpy = vi.fn(() => 2);
    const importer = new ChromiumBrowserImporter({
      userDataDir,
      vault,
      platform: "darwin",
      overrideRoots: { chrome: chromeRoot, edge: edgeRoot, arc: brokenRoot },
      keychainProvider: keychainSpy,
      setCookies: async (cookies) => ({ imported: cookies.length, skipped: 0, warnings: [] }),
      onCookiesImported: reloadSpy,
      onProgress: (ev) => progressEvents.push({ jobId: ev.jobId, phase: ev.phase, percent: ev.percent }),
    });

    try {
      const detected = await importer.detectChromiumProfilesAsync({ jobId: "det-1" });
      expect(detected.find((b) => b.browserId === "chrome")?.profiles).toHaveLength(2);
      expect(keychainSpy).not.toHaveBeenCalled();
      expect(progressEvents.some((e) => e.jobId === "det-1" && e.phase === "detecting")).toBe(true);

      progressEvents.length = 0;
      const res = await importer.importFromChromiumProfiles({
        jobId: "job-multi-1",
        targets: [
          { browserId: "chrome", profileDirName: "Default" },
          { browserId: "chrome", profileDirName: "Profile 1" },
          { browserId: "arc", profileDirName: "Default" },
          { browserId: "edge", profileDirName: "Default" },
        ],
        includeBookmarks: true,
        includeHistory: true,
        includeCookies: true,
        includePasswords: true,
      });

      expect(res.ok).toBe(true);
      expect(res.jobId).toBe("job-multi-1");
      expect(res.cancelled).toBe(false);
      expect(res.cookiesImported).toBe(3);
      expect(res.reloadedTabs).toBe(2);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      // Keychain cached once for Chrome even with 2 profiles, once for Edge
      expect(keychainSpy.mock.calls.filter((c) => c[0].id === "chrome")).toHaveLength(1);
      expect(keychainSpy.mock.calls.filter((c) => c[0].id === "edge")).toHaveLength(1);
      // Arc failure isolated without aborting Edge
      expect(res.profileResults).toHaveLength(4);
      expect(res.profileResults?.find((p) => p.browserId === "arc")?.ok).toBe(false);
      expect(res.profileResults?.find((p) => p.browserId === "edge")?.ok).toBe(true);
      expect(progressEvents.some((e) => e.phase === "bookmarks")).toBe(true);
      expect(progressEvents.some((e) => e.phase === "cookies")).toBe(true);
      expect(progressEvents.some((e) => e.phase === "passwords")).toBe(true);
      expect(progressEvents.some((e) => e.phase === "reloading")).toBe(true);
      expect(progressEvents.at(-1)?.phase).toBe("done");

      // Cancel check returns boolean cleanly
      expect(importer.cancelJob("nonexistent-job")).toBe(false);

      // Temp staging directory completely cleaned up
      const tmpRoot = path.join(userDataDir, "plugins", "gs.browser", "tmp");
      expect(fs.existsSync(tmpRoot) ? fs.readdirSync(tmpRoot) : []).toEqual([]);
    } finally {
      vault.close();
    }
  });
});
