import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PasswordVaultService,
  VaultError,
  normalizeExactOrigin,
  redactVaultError,
  type VaultSystemPrimitives,
} from "../src/password-vault.js";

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

function createMockPrimitives(overrides: Partial<VaultSystemPrimitives> = {}) {
  const state = {
    available: true,
    clock: 1_700_000_000_000,
    bioAvailable: true,
    bioResult: true,
    promptCalls: 0,
  };
  const primitives: VaultSystemPrimitives = {
    isEncryptionAvailable: () => state.available,
    encryptString: (plain) => Buffer.from(`MOCKENC:${plain}`, "utf8"),
    decryptString: (buf) => {
      const s = buf.toString("utf8");
      if (!s.startsWith("MOCKENC:")) throw new Error("bad wrap");
      return s.slice(8);
    },
    canPromptBiometric: () => state.bioAvailable,
    promptBiometric: async () => {
      state.promptCalls += 1;
      return state.bioResult;
    },
    now: () => state.clock,
    ...overrides,
  };
  return { state, primitives };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("PasswordVaultService (Item 33 Phase C)", () => {
  it("encrypts credentials with wrapped DEK + AES-256-GCM + AAD, writes 0600 files, and stores zero plaintext", async () => {
    const userDataDir = createTempDir("gs-vault-");
    const { state, primitives } = createMockPrimitives();
    const vault = new PasswordVaultService({ userDataDir, primitives, lockTimeoutMin: 30 });
    try {
      expect(vault.getStatus().available).toBe(true);
      const saved = vault.saveOrUpdateCredential({
        origin: "https://github.com/login",
        username: "alice@example.com",
        password: "SuperSecretPassword!99",
        note: "work acct",
        source: "manual",
      });
      expect(saved.action).toBe("created");
      expect(saved.summary.origin).toBe("https://github.com");
      expect(saved.summary.usernameHint).toBe("alice@example.com");

      // File permissions 0600 (POSIX) and zero plaintext anywhere in vault/
      if (process.platform !== "win32") {
        expect(fs.statSync(vault.vaultDir).mode & 0o777).toBe(0o700);
        expect(fs.statSync(vault.metaPath).mode & 0o777).toBe(0o600);
        expect(fs.statSync(vault.dbPath).mode & 0o777).toBe(0o600);
      }
      const metaRaw = fs.readFileSync(vault.metaPath);
      const dbRaw = fs.readFileSync(vault.dbPath);
      expect(metaRaw.includes(Buffer.from("SuperSecretPassword!99"))).toBe(false);
      expect(dbRaw.includes(Buffer.from("SuperSecretPassword!99"))).toBe(false);

      // Exact origin matching rejects subdomain and HTTP downgrade
      expect(vault.listOriginHints("https://github.com")).toHaveLength(1);
      expect(vault.listOriginHints("http://github.com")).toHaveLength(0);
      expect(vault.listOriginHints("https://gist.github.com")).toHaveLength(0);
      expect(vault.listOriginHints("https://github.com:8443")).toHaveLength(0);
      expect(() =>
        vault.getCredentialForAutofill(saved.summary.id, "http://github.com"),
      ).toThrow(VaultError);
      expect(() =>
        vault.getCredentialForAutofill(saved.summary.id, "https://sub.github.com"),
      ).toThrow(VaultError);

      // Exact origin autofill succeeds
      const filled = vault.getCredentialForAutofill(saved.summary.id, "https://github.com/signin");
      expect(filled.password).toBe("SuperSecretPassword!99");

      // Biometric reveal gating
      state.bioResult = false;
      await expect(vault.revealCredential(saved.summary.id)).rejects.toThrow(/认证未通过/);
      expect(state.promptCalls).toBe(1);
      state.bioResult = true;
      const revealed = await vault.revealCredential(saved.summary.id);
      expect(revealed.password).toBe("SuperSecretPassword!99");
      expect(state.promptCalls).toBe(2);

      // Non-biometric fallback requires explicit confirmation
      state.bioAvailable = false;
      await expect(vault.revealCredential(saved.summary.id)).rejects.toThrow(/Touch ID/);
      const fbRevealed = await vault.revealCredential(saved.summary.id, { fallbackConfirmed: true });
      expect(fbRevealed.password).toBe("SuperSecretPassword!99");

      // Secret redaction helper
      expect(redactVaultError(new Error("boom SuperSecretPassword!99"), ["SuperSecretPassword!99"])).toBe(
        "boom [REDACTED]",
      );
    } finally {
      vault.close();
    }
  });

  it("blocks cross-origin ciphertext swap via AAD, enforces lock timeout & manual lock, and never falls back to plaintext", () => {
    const userDataDir = createTempDir("gs-vault-aad-");
    const { state, primitives } = createMockPrimitives();
    const vault = new PasswordVaultService({ userDataDir, primitives, lockTimeoutMin: 5 });
    try {
      const a = vault.saveOrUpdateCredential({
        origin: "https://a.example.com",
        username: "u1",
        password: "pw1",
      });
      const b = vault.saveOrUpdateCredential({
        origin: "https://b.example.com",
        username: "u2",
        password: "pw2",
      });

      // Tamper DB: copy ciphertext/iv/auth_tag from row A into row B (different AAD)
      const rawDb = new DatabaseSync(vault.dbPath);
      const rowA = rawDb
        .prepare("SELECT ciphertext, iv, auth_tag FROM credentials WHERE id = ?")
        .get(a.summary.id) as { ciphertext: string; iv: string; auth_tag: string };
      rawDb
        .prepare("UPDATE credentials SET ciphertext = ?, iv = ?, auth_tag = ? WHERE id = ?")
        .run(rowA.ciphertext, rowA.iv, rowA.auth_tag, b.summary.id);
      rawDb.close();

      expect(() =>
        vault.getCredentialForAutofill(b.summary.id, "https://b.example.com"),
      ).toThrow(/完整性校验失败/);

      // Manual lock clears DEK in memory and blocks decryption until unlock()
      expect(vault.hasDekInMemory()).toBe(true);
      expect(vault.lock().locked).toBe(true);
      expect(vault.hasDekInMemory()).toBe(false);
      expect(() =>
        vault.getCredentialForAutofill(a.summary.id, "https://a.example.com"),
      ).toThrow(/已锁定/);
      expect(vault.unlock().locked).toBe(false);
      expect(vault.hasDekInMemory()).toBe(true);

      // Idle timeout (5 min) clears DEK in memory
      state.clock += 5 * 60_000 + 1;
      expect(vault.hasDekInMemory()).toBe(false);
      expect(vault.getStatus().locked).toBe(true);

      // Never-save origins
      expect(vault.addNeverSaveOrigin("https://bank.example.com/login")).toBe("https://bank.example.com");
      expect(vault.isNeverSaveOrigin("https://bank.example.com")).toBe(true);
      expect(vault.isNeverSaveOrigin("http://bank.example.com")).toBe(false);
      expect(vault.removeNeverSaveOrigin("https://bank.example.com")).toBe(true);
      expect(vault.isNeverSaveOrigin("https://bank.example.com")).toBe(false);

      // Bookmarks / history omnibox suggestions
      vault.upsertBookmarks([{ title: "GameStudio Docs", url: "https://docs.gamestudio.dev", folder: "Work" }]);
      vault.upsertHistory([{ title: "Dashboard", url: "https://dash.gamestudio.dev", visitCount: 3 }]);
      const suggestions = vault.queryOmniboxSuggestions("gamestudio");
      expect(suggestions.map((s) => s.kind)).toEqual(["bookmark", "history"]);
      expect(normalizeExactOrigin("javascript:alert(1)")).toBeNull();
    } finally {
      vault.close();
    }

    // safeStorage unavailable -> refuses persistence (no plaintext fallback)
    const unavailDir = createTempDir("gs-vault-noenc-");
    const unavail = new PasswordVaultService({
      userDataDir: unavailDir,
      primitives: {
        isEncryptionAvailable: () => false,
        encryptString: vi.fn(),
        decryptString: vi.fn(),
      },
    });
    try {
      expect(unavail.getStatus().available).toBe(false);
      expect(() =>
        unavail.saveOrUpdateCredential({
          origin: "https://example.com",
          username: "u",
          password: "pw",
        }),
      ).toThrow(/拒绝明文降级/);
    } finally {
      unavail.close();
    }
  });

  it("falls back to fallbackUserDataDir when primary SQLite open throws ERR_SQLITE_ERROR / errcode 14 (macOS TCC)", () => {
    const primaryDir = createTempDir("gs-vault-tcc-primary-");
    const fallbackDir = createTempDir("gs-vault-tcc-fallback-");
    const { primitives } = createMockPrimitives();
    const tccErr = Object.assign(new Error("unable to open database file"), {
      code: "ERR_SQLITE_ERROR",
      errcode: 14,
    });
    const vault = new PasswordVaultService({
      userDataDir: primaryDir,
      fallbackUserDataDir: fallbackDir,
      primitives,
      openDatabase: (dbPath) => {
        if (dbPath.startsWith(primaryDir)) {
          throw tccErr;
        }
        return new DatabaseSync(dbPath);
      },
    });
    try {
      expect(vault.dbPath.startsWith(fallbackDir)).toBe(true);
      expect(vault.getInitError()).toBeNull();
      expect(vault.getFallbackFromDir()).toContain(primaryDir);
      expect(vault.getFallbackNotice()).toBeTruthy();
      expect(vault.getStatus().available).toBe(true);
      const saved = vault.saveOrUpdateCredential({
        origin: "https://example.com",
        username: "alice",
        password: "pw-in-fallback",
      });
      expect(saved.action).toBe("created");
    } finally {
      vault.close();
    }
  });

  it("enters degraded mode instead of throwing when both primary and fallback SQLite opens fail with EPERM/SQLITE_CANTOPEN", () => {
    const primaryDir = createTempDir("gs-vault-dead-primary-");
    const fallbackDir = createTempDir("gs-vault-dead-fallback-");
    const { primitives } = createMockPrimitives();
    const cantOpenErr = Object.assign(new Error("unable to open database file"), {
      code: "ERR_SQLITE_ERROR",
      errcode: 14,
    });
    const vault = new PasswordVaultService({
      userDataDir: primaryDir,
      fallbackUserDataDir: fallbackDir,
      primitives,
      openDatabase: () => {
        throw cantOpenErr;
      },
    });
    try {
      expect(vault.getInitError()).toContain("unable to open database file");
      const status = vault.getStatus();
      expect(status.available).toBe(false);
      expect(status.locked).toBe(true);
      expect(status.unavailableReason).toContain("unable to open database file");
      // Passive read/visit APIs must not crash Electron
      expect(vault.listSummaries()).toEqual([]);
      expect(vault.listOriginHints("https://example.com")).toEqual([]);
      expect(vault.listNeverSaveOrigins()).toEqual([]);
      expect(vault.isNeverSaveOrigin("https://example.com")).toBe(false);
      expect(vault.queryOmniboxSuggestions("test")).toEqual([]);
      expect(vault.checkCredentialMatch("https://example.com", "a", "b")).toEqual({
        status: "new",
        existingId: null,
      });
      expect(() => vault.recordVisit("https://example.com", "Example")).not.toThrow();
      // Mutating calls fail with structured VaultError
      expect(() =>
        vault.saveOrUpdateCredential({
          origin: "https://example.com",
          username: "u",
          password: "pw",
        }),
      ).toThrow(/VAULT_STORAGE_UNAVAILABLE|不可用|unable to open database file/);
    } finally {
      vault.close();
    }
  });

  it("batches upsertBookmarks, upsertHistory, and upsertCredentialsBatch inside SQLite transactions with zero plaintext leak", () => {
    const userDataDir = createTempDir("gs-vault-batch-");
    const { primitives } = createMockPrimitives();
    const vault = new PasswordVaultService({ userDataDir, primitives });
    try {
      const bmItems = Array.from({ length: 1000 }, (_, i) => ({
        title: `Bookmark ${i}`,
        url: `https://bm-${i}.example.com/`,
        folder: "Bulk",
      }));
      const bmRes = vault.upsertBookmarks(bmItems);
      expect(bmRes).toEqual({ imported: 1000, skipped: 0 });

      const hisItems = Array.from({ length: 1000 }, (_, i) => ({
        title: `History ${i}`,
        url: `https://his-${i}.example.com/`,
        visitCount: i + 1,
        lastVisitedAt: 1_700_000_000_000 + i,
      }));
      const hisRes = vault.upsertHistory(hisItems);
      expect(hisRes).toEqual({ imported: 1000, skipped: 0 });

      const batchRes = vault.upsertCredentialsBatch([
        { origin: "https://alpha.example.com/login", username: "u1", password: "SecretBatchPassword!1", source: "import:chrome" },
        { origin: "https://alpha.example.com/auth", username: "u1", password: "SecretBatchPassword!2", source: "import:chrome" },
        { origin: "https://alpha.example.com", username: "u1", password: "SecretBatchPassword!2", source: "import:chrome" },
        { origin: "https://beta.example.com", username: "u2", password: "SecretBatchPassword!3", source: "import:edge" },
        { origin: "javascript:alert(1)", username: "bad", password: "bad", source: "import:edge" },
      ]);
      expect(batchRes.imported).toBe(2);
      expect(batchRes.updated).toBe(1);
      expect(batchRes.skipped).toBe(2);
      const dbRaw = fs.readFileSync(vault.dbPath);
      expect(dbRaw.includes(Buffer.from("SecretBatchPassword!1"))).toBe(false);
      expect(dbRaw.includes(Buffer.from("SecretBatchPassword!2"))).toBe(false);
      expect(dbRaw.includes(Buffer.from("SecretBatchPassword!3"))).toBe(false);
      expect(vault.getStatus().bookmarkCount).toBe(1000);
      expect(vault.getStatus().historyCount).toBe(1000);
      expect(vault.getStatus().credentialCount).toBe(2);
    } finally {
      vault.close();
    }
  });
});
