import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { killPosixProcessTree } from "../src/scheduling/acp-client.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

describe("Drain-mode restart, repo-dev self-rebuild, and POSIX process-group cleanup (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  async function loginAdmin(
    server: Awaited<ReturnType<typeof buildServer>>,
  ): Promise<string> {
    const res = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "admin",
        password: "test-password-123",
        clientMode: "app",
      },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { sessionToken: string }).sessionToken;
  }

  it("1. killPosixProcessTree kills both detached parent and grandchild subprocesses", async () => {
    if (process.platform === "win32") return;
    const tmp = makeTmp("gs-pgid-");
    const childPidFile = path.join(tmp, "grandchild.pid");
    const childPidTmp = `${childPidFile}.tmp`;

    const parent = spawn(
      "/bin/sh",
      [
        "-c",
        `sleep 30 & echo $! > "${childPidTmp}" && mv "${childPidTmp}" "${childPidFile}"; wait`,
      ],
      { detached: true, stdio: "ignore" },
    );
    cleanups.push(() => {
      if (parent.pid) {
        try {
          process.kill(-parent.pid, "SIGKILL");
        } catch {}
      }
    });

    const deadline = Date.now() + 3000;
    let grandChildPid = Number.NaN;
    while (Date.now() < deadline) {
      if (fs.existsSync(childPidFile)) {
        const parsed = Number.parseInt(
          fs.readFileSync(childPidFile, "utf8").trim(),
          10,
        );
        if (Number.isInteger(parsed) && parsed > 0) {
          grandChildPid = parsed;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(Number.isInteger(grandChildPid) && grandChildPid > 0).toBe(true);
    expect(isPidAlive(grandChildPid)).toBe(true);

    expect(parent.pid).toBeDefined();
    killPosixProcessTree(parent.pid!, "SIGTERM");

    const waitExitDeadline = Date.now() + 3000;
    while (
      (isPidAlive(parent.pid!) || isPidAlive(grandChildPid)) &&
      Date.now() < waitExitDeadline
    ) {
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(isPidAlive(grandChildPid)).toBe(false);
  });

  it("2. POST /api/updates/restart-server mode='drain' waits for running ticket to drain before invoking restart hook", async () => {
    const tmp = makeTmp("gs-drain-");
    let restartCalledAt = 0;
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "drain-secret-0123456789abcdef",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        onRequestServerRestart: () => {
          restartCalledAt = Date.now();
          return { mode: "self_respawn", message: "restarting after drain" };
        },
      },
    );
    cleanups.push(() => server.close());

    const token = await loginAdmin(server);
    const project = server.ctx.projectService.createProject({
      name: "DrainProj",
      slug: "drain-proj",
      workspacePath: tmp,
      engineType: "web",
    });

    // Insert a synthetic running ticket directly to simulate an active worker
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets
         (id, project_id, title, mandate, role_label, task_type, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-drain-running",
        project.id,
        "Active Worker",
        "Finish before restart",
        "tech",
        "feature",
        "running",
        now,
        now,
      );

    // Finish the ticket 180ms after drain starts
    let settledAt = 0;
    const settleTimer = setTimeout(() => {
      settledAt = Date.now();
      server.db
        .prepare(
          `UPDATE scheduling_tickets SET status = 'merged', ended_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(settledAt, settledAt, "tkt-drain-running");
    }, 180);
    cleanups.push(() => clearTimeout(settleTimer));

    const res = await server.app.inject({
      method: "POST",
      url: "/api/updates/restart-server",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        reason: "drain_test",
        mode: "drain",
        drainTimeoutMs: 2000,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      ok: boolean;
      restartStrategy: string;
      drained: boolean;
      remainingRunning: number;
    };
    expect(body.ok).toBe(true);
    expect(body.restartStrategy).toBe("drain");
    expect(body.drained).toBe(true);
    expect(body.remainingRunning).toBe(0);
    expect(settledAt).toBeGreaterThan(0);
    expect(restartCalledAt).toBeGreaterThanOrEqual(settledAt);
    expect(server.schedulingOrchestrator.isDrainingForRestart()).toBe(true);
  });

  it("3. POST /api/updates/self-rebuild-and-restart rejects non-repo_dev, aborts on build failure, and restarts on build success", async () => {
    const tmp = makeTmp("gs-self-rebuild-");
    let restartCount = 0;
    let buildShouldPass = false;

    const standaloneServer = await buildServer(
      loadServerConfig({
        ...process.env,
        GAMESTUDIO_SERVER_RUNTIME_MODE: "standalone",
        STUDIO_DATA_DIR: path.join(tmp, "data-standalone"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "rebuild-secret-0123456789abcdef",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        serverRuntimeMode: "standalone",
        onRequestServerRestart: () => {
          restartCount += 1;
          return { mode: "self_respawn", message: "restarting" };
        },
      },
    );
    cleanups.push(() => standaloneServer.close());
    const standaloneToken = await loginAdmin(standaloneServer);

    const denied = await standaloneServer.app.inject({
      method: "POST",
      url: "/api/updates/self-rebuild-and-restart",
      headers: { authorization: `Bearer ${standaloneToken}` },
      payload: { mode: "immediate" },
    });
    expect(denied.statusCode).toBe(403);
    expect(restartCount).toBe(0);

    const devServer = await buildServer(
      loadServerConfig({
        ...process.env,
        GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
        STUDIO_DATA_DIR: path.join(tmp, "data-dev"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "rebuild-dev-secret-0123456789ab",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        serverRuntimeMode: "repo_dev",
        runSelfRebuild: async () => ({
          ok: buildShouldPass,
          output: buildShouldPass ? "build ok" : "TS2304: broken type",
          durationMs: 12,
        }),
        onRequestServerRestart: () => {
          restartCount += 1;
          return { mode: "self_respawn", message: "restarting" };
        },
      },
    );
    cleanups.push(() => devServer.close());
    const devToken = await loginAdmin(devServer);

    // Build failure -> must NOT restart!
    buildShouldPass = false;
    const failedRes = await devServer.app.inject({
      method: "POST",
      url: "/api/updates/self-rebuild-and-restart",
      headers: { authorization: `Bearer ${devToken}` },
      payload: { mode: "immediate" },
    });
    expect(failedRes.statusCode).toBe(200);
    const failedBody = failedRes.json() as {
      ok: boolean;
      phase: string;
      buildOutput: string;
    };
    expect(failedBody.ok).toBe(false);
    expect(failedBody.phase).toBe("build_failed");
    expect(failedBody.buildOutput).toContain("TS2304");
    expect(restartCount).toBe(0);

    // Build success -> triggers restart!
    buildShouldPass = true;
    const okRes = await devServer.app.inject({
      method: "POST",
      url: "/api/updates/self-rebuild-and-restart",
      headers: { authorization: `Bearer ${devToken}` },
      payload: { mode: "immediate" },
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = okRes.json() as { ok: boolean; phase: string };
    expect(okBody.ok).toBe(true);
    expect(okBody.phase).toBe("restarting");
    expect(restartCount).toBe(1);
  });
});
