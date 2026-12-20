import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  acquireServerDataDirLock,
  probeTcpPortAvailable,
} from "../src/server-instance-lock.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Server single-owner dataDir lock & bind-before-mutate protection (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTempDir(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("acquires exclusive dataDir lock, rejects live owner, and reclaims stale dead-PID lock", () => {
    const dataDir = makeTempDir("gs-lock-");

    // 1. Live holder acquires cleanly
    const first = acquireServerDataDirLock(dataDir, {
      port: 3900,
      host: "127.0.0.1",
      pid: process.pid,
    });
    expect(first.acquired).toBe(true);
    cleanups.push(() => first.release());

    // 2. Another PID attempting to acquire while owner is alive MUST be rejected
    const second = acquireServerDataDirLock(dataDir, {
      port: 3900,
      host: "127.0.0.1",
      pid: process.pid + 12345,
    });
    expect(second.acquired).toBe(false);
    expect(second.owner?.pid).toBe(process.pid);

    first.release();
    expect(fs.existsSync(path.join(dataDir, "server.lock"))).toBe(false);

    // 3. Stale lock written by a dead PID is safely reclaimed
    fs.writeFileSync(
      path.join(dataDir, "server.lock"),
      JSON.stringify({
        pid: 99999999,
        port: 3900,
        host: "127.0.0.1",
        startedAt: Date.now() - 60_000,
      }),
      "utf8",
    );
    const reclaimed = acquireServerDataDirLock(dataDir, {
      port: 3900,
      host: "127.0.0.1",
      pid: process.pid,
    });
    expect(reclaimed.acquired).toBe(true);
    cleanups.push(() => reclaimed.release());
  });

  it("probes occupied TCP port as unavailable before opening SQLite", async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          blocker.close(() => resolve());
        }),
    );
    const addr = blocker.address() as net.AddressInfo;

    const busy = await probeTcpPortAvailable("127.0.0.1", addr.port);
    expect(busy.available).toBe(false);
    expect(busy.code).toBe("EADDRINUSE");

    const free = await probeTcpPortAvailable("127.0.0.1", 0);
    expect(free.available).toBe(true);
  });

  it("does NOT run reconcileInterrupted or mutate running tickets when deferBackgroundStart is enabled and listen fails with EADDRINUSE", async () => {
    const dataDir = makeTempDir("gs-bind-guard-");
    const baseEnv = {
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "bind-guard-secret-0123456789abcd",
    };

    const server1 = await buildServer(loadServerConfig(baseEnv), {
      runtimeDriver: new FakeAcpDriver(),
    });
    cleanups.push(() => server1.close());
    await server1.app.listen({ port: 0, host: "127.0.0.1" });
    const boundPort = (server1.app.server.address() as net.AddressInfo).port;

    // Seed an actively running ticket owned by Server 1
    const now = Date.now();
    const projectId = "proj-running-guard";
    server1.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, 'running-guard', 'RunningGuard', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, now, now);
    server1.db
      .prepare(
        `INSERT INTO scheduling_tickets
          (id, project_id, title, mandate, role_label, status, workspace_mode, active_assignment_id, created_at, updated_at)
         VALUES ('tkt-live-1', ?, 'Live Running Task', 'Keep running', 'dev', 'running', 'isolated_worktree', 'asg-live-1', ?, ?)`,
      )
      .run(projectId, now, now);
    server1.db
      .prepare(
        `INSERT INTO scheduling_assignments
          (id, ticket_id, attempt_no, role, provider_id, model_id, status, started_at, created_at)
         VALUES ('asg-live-1', 'tkt-live-1', 1, 'worker', 'antigravity', 'test-model', 'running', ?, ?)`,
      )
      .run(now, now);

    // Server 2 attempts to start with deferBackgroundStart: true on the SAME port & dataDir
    const server2 = await buildServer(
      loadServerConfig({ ...baseEnv, STUDIO_PORT: String(boundPort) }),
      {
        runtimeDriver: new FakeAcpDriver(),
        deferBackgroundStart: true,
      },
    );
    await expect(
      server2.app.listen({ port: boundPort, host: "127.0.0.1" }),
    ).rejects.toThrow();
    await server2.close();

    // Server 1's live running ticket & assignment MUST be completely untouched!
    const ticketAfter = server1.db
      .prepare("SELECT status, active_assignment_id FROM scheduling_tickets WHERE id = 'tkt-live-1'")
      .get() as { status: string; active_assignment_id: string };
    expect(ticketAfter.status).toBe("running");
    expect(ticketAfter.active_assignment_id).toBe("asg-live-1");

    const assignmentCount = (
      server1.db
        .prepare("SELECT COUNT(*) AS c FROM scheduling_assignments WHERE ticket_id = 'tkt-live-1'")
        .get() as { c: number }
    ).c;
    expect(assignmentCount).toBe(1);

    const pendingEffects = (
      server1.db
        .prepare("SELECT COUNT(*) AS c FROM scheduling_effects WHERE effect_key = 'tkt-live-1'")
        .get() as { c: number }
    ).c;
    expect(pendingEffects).toBe(0);
  });
});
