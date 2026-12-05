import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadServerConfig } from "../src/config.js";
import { backupDatabase, openDatabase, runMigrations } from "../src/db/database.js";
import { hashPassword, verifyPassword } from "../src/auth/password.js";
import {
  AuthError,
  TaskTokenRevocationSet,
  signTaskToken,
  verifyTaskToken,
} from "../src/auth/tokens.js";
import { AuthService } from "../src/auth/auth-service.js";

const EXPECTED_DOMAIN_TABLES = [
  "users",
  "sessions",
  "runner_tokens",
  "projects",
  "runner_project_bindings",
  "runners",
  "skills",
  "role_profiles",
  "members",
  "project_members",
  "tasks",
  "task_dependencies",
  "task_runs",
  "blockers",
  "gates",
  "artifacts",
  "conversations",
  "messages",
  "resource_locks",
  "lock_wait_queue",
];

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestudio-server-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SQLite WAL database, migrations, and rolling backups", () => {
  it("enables WAL and foreign keys, creates all 20 domain tables, and keeps migrations idempotent", () => {
    const dataDir = createTempDir();
    const db = openDatabase(dataDir);

    try {
      expect(fs.existsSync(path.join(dataDir, "artifacts"))).toBe(true);
      expect(fs.existsSync(path.join(dataDir, "skills"))).toBe(true);
      expect(fs.existsSync(path.join(dataDir, "backups"))).toBe(true);

      const journalMode = db.pragma("journal_mode", { simple: true });
      const foreignKeys = db.pragma("foreign_keys", { simple: true });
      const busyTimeout = db.pragma("busy_timeout", { simple: true });

      expect(String(journalMode).toLowerCase()).toBe("wal");
      expect(foreignKeys).toBe(1);
      expect(busyTimeout).toBe(5000);

      runMigrations(db);
      runMigrations(db);

      const rows = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tableNames = new Set(rows.map((r) => r.name));

      expect(tableNames.has("schema_migrations")).toBe(true);
      for (const table of EXPECTED_DOMAIN_TABLES) {
        expect(tableNames.has(table)).toBe(true);
      }
    } finally {
      db.close();
    }
  });

  it("retains only the latest 7 .db backups after 9 consecutive snapshots", async () => {
    const dataDir = createTempDir();
    const db = openDatabase(dataDir);

    try {
      runMigrations(db);
      const backupsDir = path.join(dataDir, "backups");
      const createdPaths: string[] = [];

      for (let i = 0; i < 9; i++) {
        const backupPath = await backupDatabase(db, backupsDir);
        createdPaths.push(backupPath);
      }

      const files = fs
        .readdirSync(backupsDir)
        .filter((file) => file.endsWith(".db"))
        .sort();
      expect(files).toHaveLength(7);

      const expectedKept = createdPaths.slice(2).map((p) => path.basename(p)).sort();
      expect(files).toEqual(expectedKept);

      const latestBackup = new Database(createdPaths[createdPaths.length - 1]!, {
        readonly: true,
      });
      try {
        const count = latestBackup
          .prepare("SELECT COUNT(*) as c FROM schema_migrations")
          .get() as { c: number };
        expect(count.c).toBeGreaterThanOrEqual(1);
      } finally {
        latestBackup.close();
      }
    } finally {
      db.close();
    }
  });
});

describe("AuthService, password hashing, and task_token HMAC verification", () => {
  it("initializes default admin idempotently, hashes session/runner tokens, and enforces revocation", () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_PASSWORD: "super-secret-password",
      STUDIO_TOKEN_SECRET: "unit-test-hmac-secret-0123456789",
    });
    const db = openDatabase(config.dataDir);

    try {
      runMigrations(db);
      const auth = new AuthService(db, config);

      const adminId1 = auth.ensureDefaultAdmin();
      const adminId2 = auth.ensureDefaultAdmin();
      expect(adminId1).toBeTruthy();
      expect(adminId2).toBe(adminId1);

      const storedHashRow = db
        .prepare("SELECT password_hash FROM users WHERE id = ?")
        .get(adminId1) as { password_hash: string };
      expect(storedHashRow.password_hash).not.toBe("super-secret-password");
      expect(verifyPassword("super-secret-password", storedHashRow.password_hash)).toBe(true);
      expect(verifyPassword("wrong-password", storedHashRow.password_hash)).toBe(false);

      const hashed = hashPassword("custom-pass");
      expect(verifyPassword("custom-pass", hashed)).toBe(true);
      expect(verifyPassword("other-pass", hashed)).toBe(false);

      expect(() => auth.loginWithPassword("admin", "wrong-password")).toThrow(AuthError);

      const { sessionToken, user } = auth.loginWithPassword(
        "admin",
        "super-secret-password",
        "Vitest/1.0",
      );
      expect(user.id).toBe(adminId1);
      expect(user.role).toBe("admin");
      expect(sessionToken.length).toBeGreaterThan(20);

      const sessionRow = db
        .prepare("SELECT token_hash, user_agent FROM sessions WHERE user_id = ?")
        .get(adminId1) as { token_hash: string; user_agent: string };
      expect(sessionRow.token_hash).not.toBe(sessionToken);
      expect(sessionRow.user_agent).toBe("Vitest/1.0");

      const verifiedUser = auth.verifySessionToken(sessionToken);
      expect(verifiedUser?.id).toBe(adminId1);

      auth.logout(sessionToken);
      expect(auth.verifySessionToken(sessionToken)).toBeNull();

      const runnerToken = auth.createRunnerToken("MacBook-M3");
      const tokenRow = db
        .prepare("SELECT token_hash FROM runner_tokens WHERE id = ?")
        .get(runnerToken.id) as { token_hash: string };
      expect(tokenRow.token_hash).not.toBe(runnerToken.plainToken);

      expect(auth.verifyRunnerToken(runnerToken.plainToken)).toEqual({
        id: runnerToken.id,
        runnerId: null,
      });

      auth.revokeRunnerToken(runnerToken.id);
      expect(auth.verifyRunnerToken(runnerToken.plainToken)).toBeNull();
    } finally {
      db.close();
    }
  });

  it("signs/verifies task_token and rejects expired, forged, or revoked runId tokens", () => {
    const secret = "task-token-hmac-secret-key";
    const revocationSet = new TaskTokenRevocationSet();
    const nowSec = Math.floor(Date.now() / 1000);

    const payload = {
      projectId: "proj-frost-td",
      taskId: "task-001",
      runId: "run-abc-123",
      memberId: "member-client-dev",
      roleProfileId: "role-client-dev",
      exp: nowSec + 3600,
    };

    const token = signTaskToken(payload, secret);
    const decoded = verifyTaskToken(token, secret, revocationSet);
    expect(decoded).toEqual(payload);

    // Forged signature
    const [encodedPart] = token.split(".");
    expect(() =>
      verifyTaskToken(`${encodedPart}.forgedsignature`, secret, revocationSet),
    ).toThrow(AuthError);

    try {
      verifyTaskToken(`${encodedPart}.forgedsignature`, secret, revocationSet);
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect([401, 403]).toContain((err as AuthError).statusCode);
    }

    // Expired token
    const expiredToken = signTaskToken(
      { ...payload, runId: "run-expired", exp: nowSec - 10 },
      secret,
    );
    try {
      verifyTaskToken(expiredToken, secret, revocationSet);
      expect.unreachable("Expired token should have thrown AuthError");
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect([401, 403]).toContain((err as AuthError).statusCode);
    }

    // Revoked runId replay rejection (Review Focus #4)
    revocationSet.revoke(payload.runId);
    expect(revocationSet.isRevoked(payload.runId)).toBe(true);
    try {
      verifyTaskToken(token, secret, revocationSet);
      expect.unreachable("Revoked token should have thrown AuthError");
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect((err as AuthError).statusCode).toBe(403);
    }
  });

  it("retains TaskTokenRevocationSet entries across custom TTL > 24h until configured expiry", () => {
    const secret = "task-token-hmac-secret-key-ttl";
    const baseMs = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => baseMs);

    try {
      const ttl48h = 48 * 3600;
      const revocationSet = new TaskTokenRevocationSet(ttl48h);
      const baseSec = Math.floor(baseMs / 1000);
      const longToken = signTaskToken(
        {
          projectId: "proj-ttl",
          taskId: "task-ttl",
          runId: "run-long-lived",
          memberId: "member-1",
          roleProfileId: "role-1",
          exp: baseSec + ttl48h,
        },
        secret,
      );

      revocationSet.revoke("run-long-lived");
      expect(revocationSet.isRevoked("run-long-lived")).toBe(true);

      // Advance 36h (> 24h default, < 48h custom TTL): revocation must STILL hold
      nowSpy.mockImplementation(() => baseMs + 36 * 3600 * 1000);
      expect(revocationSet.isRevoked("run-long-lived")).toBe(true);
      expect(() => verifyTaskToken(longToken, secret, revocationSet)).toThrow(
        AuthError,
      );

      // Advance past 48h custom TTL: revocation entry prunes/expires cleanly
      nowSpy.mockImplementation(() => baseMs + 48 * 3600 * 1000 + 5000);
      expect(revocationSet.isRevoked("run-long-lived")).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
