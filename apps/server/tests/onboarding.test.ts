import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { OnboardingState } from "@gamestudio/protocol";
import { buildServer, type BuiltServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AuthService } from "../src/auth/auth-service.js";
import { OnboardingService } from "../src/services/onboarding-service.js";

const tempDirs: string[] = [];
const openServers: BuiltServer[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(
    path.join(process.env.TMPDIR || os.tmpdir(), "gamestudio-onboarding-test-"),
  );
  tempDirs.push(dir);
  return dir;
}

async function createTestServer(
  dataDir: string,
  adminPassword = "gamestudio",
): Promise<BuiltServer> {
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: adminPassword,
    STUDIO_TOKEN_SECRET: crypto.randomBytes(24).toString("hex"),
    STUDIO_DISCOVERY_ENABLED: "false",
  });
  const server = await buildServer(config, {
    enableStartupWarmup: false,
    deferBackgroundStart: true,
  });
  openServers.push(server);
  return server;
}

async function loginCookie(
  server: BuiltServer,
  username = "admin",
  password = "gamestudio",
): Promise<string> {
  const res = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password },
  });
  expect(res.statusCode).toBe(200);
  const setCookie = res.headers["set-cookie"];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(raw).toBeTruthy();
  return raw!.split(";")[0]!.trim();
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await srv.close().catch(() => undefined);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("OnboardingService legacy detection and zero-migration persistence", () => {
  it("reports required=true on a fresh DB with only default admin", () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "gamestudio",
      STUDIO_TOKEN_SECRET: "test-secret",
    });
    const db = openDatabase(dataDir);
    try {
      runMigrations(db);
      const auth = new AuthService(db, config);
      auth.ensureDefaultAdmin();
      const service = new OnboardingService({ db, config });
      const state = service.getState();

      expect(state.required).toBe(true);
      expect(state.legacyDetected).toBe(false);
      expect(state.completedAt).toBeNull();
      expect(state.skippedAt).toBeNull();
      expect(state.currentStep).toBe("welcome");
      expect(state.steps).toEqual({
        welcome: "pending",
        account: "pending",
        runtime: "pending",
        appearance: "pending",
        project: "pending",
        finish: "pending",
      });
    } finally {
      db.close();
    }
  });

  it("treats DB with an existing project as legacy completed", () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "gamestudio",
      STUDIO_TOKEN_SECRET: "test-secret",
    });
    const db = openDatabase(dataDir);
    try {
      runMigrations(db);
      new AuthService(db, config).ensureDefaultAdmin();
      const now = 1_700_000_000_000;
      db.prepare(
        `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
         VALUES ('p1', 'demo', 'Demo Game', 'web', ?, ?)`,
      ).run(now, now);

      const state = new OnboardingService({ db, config }).getState();
      expect(state.required).toBe(false);
      expect(state.legacyDetected).toBe(true);
      expect(state.completedAt).toBe(now);
    } finally {
      db.close();
    }
  });

  it("treats DB with changed default admin password as legacy completed", () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "gamestudio",
      STUDIO_TOKEN_SECRET: "test-secret",
    });
    const db = openDatabase(dataDir);
    try {
      runMigrations(db);
      const auth = new AuthService(db, config);
      const adminId = auth.ensureDefaultAdmin();
      auth.changeOwnPassword(adminId, "gamestudio", "new-secure-pass");

      const state = new OnboardingService({ db, config }).getState();
      expect(state.required).toBe(false);
      expect(state.legacyDetected).toBe(true);
      expect(state.completedAt).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });

  it("treats DB with multiple users as legacy completed", () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "gamestudio",
      STUDIO_TOKEN_SECRET: "test-secret",
    });
    const db = openDatabase(dataDir);
    try {
      runMigrations(db);
      const auth = new AuthService(db, config);
      auth.ensureDefaultAdmin();
      auth.createUser({
        username: "member1",
        displayName: "成员一",
        password: "password123",
        role: "member",
      });

      const state = new OnboardingService({ db, config }).getState();
      expect(state.required).toBe(false);
      expect(state.legacyDetected).toBe(true);
    } finally {
      db.close();
    }
  });

  it("treats DB with existing tasks, dispatch messages, global messages, or tickets as legacy completed", () => {
    for (const tableKind of [
      "tasks",
      "dispatch_messages",
      "studio_dispatch_messages",
      "scheduling_tickets",
    ] as const) {
      const dataDir = createTempDir();
      const config = loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "gamestudio",
        STUDIO_TOKEN_SECRET: "test-secret",
      });
      const db = openDatabase(dataDir);
      try {
        runMigrations(db);
        const auth = new AuthService(db, config);
        const adminId = auth.ensureDefaultAdmin();
        const now = Date.now();
        if (tableKind === "studio_dispatch_messages") {
          db.prepare(
            `INSERT INTO studio_dispatch_threads (id, status, created_at, updated_at)
             VALUES ('global', 'idle', ?, ?)`,
          ).run(now, now);
          db.prepare(
            `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, status, created_at)
             VALUES ('m1', 'user', 'text', 'hello', 'sent', ?)`,
          ).run(now);
        } else {
          db.pragma("foreign_keys = OFF");
          if (tableKind === "tasks") {
            db.prepare(
              `INSERT INTO tasks (id, project_id, title, task_type, creator_member_id, status, created_at, updated_at)
               VALUES ('t1', 'p1', 'Legacy Task', 'code', ?, 'backlog', ?, ?)`,
            ).run(adminId, now, now);
          } else if (tableKind === "dispatch_messages") {
            db.prepare(
              `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, status, created_at)
               VALUES ('d1', 'p1', 'user', 'text', 'hi', 'sent', ?)`,
            ).run(now);
          } else {
            db.prepare(
              `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
               VALUES ('tk1', 'p1', 'Ticket', 'Legacy mandate', 'queued', ?, ?)`,
            ).run(now, now);
          }
          db.pragma("foreign_keys = ON");
        }

        const state = new OnboardingService({ db, config }).getState();
        expect(state.required, `table=${tableKind}`).toBe(false);
        expect(state.legacyDetected, `table=${tableKind}`).toBe(true);
      } finally {
        db.close();
      }
    }
  });

  it("recovers cleanly when onboarding-state.json is corrupted", () => {
    const dataDir = createTempDir();
    fs.writeFileSync(
      path.join(dataDir, "onboarding-state.json"),
      "{not-valid-json",
      "utf8",
    );
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "gamestudio",
      STUDIO_TOKEN_SECRET: "test-secret",
    });
    const db = openDatabase(dataDir);
    try {
      runMigrations(db);
      new AuthService(db, config).ensureDefaultAdmin();
      const state = new OnboardingService({ db, config }).getState();
      expect(state.required).toBe(true);
      expect(state.legacyDetected).toBe(false);
      expect(state.currentStep).toBe("welcome");
    } finally {
      db.close();
    }
  });
});

describe("/api/onboarding HTTP routes", () => {
  it("requires authentication on GET and PATCH", async () => {
    const server = await createTestServer(createTempDir());
    const getRes = await server.app.inject({
      method: "GET",
      url: "/api/onboarding",
    });
    expect(getRes.statusCode).toBe(401);

    const patchRes = await server.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      payload: { action: "skip" },
    });
    expect(patchRes.statusCode).toBe(401);
  });

  it("persists mid-wizard progress across password change without legacy misclassification", async () => {
    const server = await createTestServer(createTempDir());
    const cookie = await loginCookie(server);

    const initialRes = await server.app.inject({
      method: "GET",
      url: "/api/onboarding",
      headers: { cookie },
    });
    expect(initialRes.statusCode).toBe(200);
    const initial = initialRes.json() as OnboardingState;
    expect(initial.required).toBe(true);
    expect(initial.currentStep).toBe("welcome");

    const progressRes = await server.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      headers: { cookie },
      payload: {
        action: "progress",
        currentStep: "account",
        steps: { welcome: "completed" },
      },
    });
    expect(progressRes.statusCode).toBe(200);

    const pwdRes = await server.app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: {
        currentPassword: "gamestudio",
        newPassword: "strong-password-123",
      },
    });
    expect(pwdRes.statusCode).toBe(200);

    const reloadRes = await server.app.inject({
      method: "GET",
      url: "/api/onboarding",
      headers: { cookie },
    });
    expect(reloadRes.statusCode).toBe(200);
    const reloaded = reloadRes.json() as OnboardingState;
    expect(reloaded.required).toBe(true);
    expect(reloaded.legacyDetected).toBe(false);
    expect(reloaded.currentStep).toBe("account");
    expect(reloaded.steps.welcome).toBe("completed");
  });

  it("persists completion across logout/login and server restart", async () => {
    const dataDir = createTempDir();
    const server1 = await createTestServer(dataDir);
    const cookie1 = await loginCookie(server1);

    const completeRes = await server1.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      headers: { cookie: cookie1 },
      payload: {
        action: "complete",
        summary: {
          themeId: "nord",
          selectedProviderId: "opencode2",
          outputLanguage: "zh-CN",
        },
      },
    });
    expect(completeRes.statusCode).toBe(200);
    const completed = completeRes.json() as OnboardingState;
    expect(completed.required).toBe(false);
    expect(completed.completedAt).toBeGreaterThan(0);
    expect(completed.steps.finish).toBe("completed");
    expect(completed.summary.themeId).toBe("nord");

    await server1.app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: cookie1 },
    });
    const cookie2 = await loginCookie(server1);
    const afterRelogin = (
      await server1.app.inject({
        method: "GET",
        url: "/api/onboarding",
        headers: { cookie: cookie2 },
      })
    ).json() as OnboardingState;
    expect(afterRelogin.required).toBe(false);
    expect(afterRelogin.completedAt).toBe(completed.completedAt);

    await server1.close();
    openServers.pop();

    const server2 = await createTestServer(dataDir);
    const cookie3 = await loginCookie(server2);
    const afterRestart = (
      await server2.app.inject({
        method: "GET",
        url: "/api/onboarding",
        headers: { cookie: cookie3 },
      })
    ).json() as OnboardingState;
    expect(afterRestart.required).toBe(false);
    expect(afterRestart.completedAt).toBe(completed.completedAt);
    expect(afterRestart.summary.selectedProviderId).toBe("opencode2");
  });

  it("supports skip and reopen flows on fresh or legacy DBs", async () => {
    const server = await createTestServer(createTempDir());
    const cookie = await loginCookie(server);

    const skipRes = await server.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      headers: { cookie },
      payload: { action: "skip" },
    });
    expect(skipRes.statusCode).toBe(200);
    const skipped = skipRes.json() as OnboardingState;
    expect(skipped.required).toBe(false);
    expect(skipped.skippedAt).toBeGreaterThan(0);
    expect(skipped.completedAt).toBeGreaterThan(0);

    const reopenRes = await server.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      headers: { cookie },
      payload: { action: "reopen" },
    });
    expect(reopenRes.statusCode).toBe(200);
    const reopened = reopenRes.json() as OnboardingState;
    expect(reopened.required).toBe(true);
    expect(reopened.reopenedAt).toBeGreaterThan(0);
    expect(reopened.completedAt).toBeNull();
    expect(reopened.skippedAt).toBeNull();
    expect(reopened.currentStep).toBe("welcome");

    const doneRes = await server.app.inject({
      method: "PATCH",
      url: "/api/onboarding",
      headers: { cookie },
      payload: { action: "complete" },
    });
    expect(doneRes.statusCode).toBe(200);
    const done = doneRes.json() as OnboardingState;
    expect(done.required).toBe(false);
    expect(done.reopenedAt).toBeNull();
    expect(done.completedAt).toBeGreaterThan(0);
  });
});
