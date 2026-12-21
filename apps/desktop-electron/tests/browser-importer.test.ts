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
});
