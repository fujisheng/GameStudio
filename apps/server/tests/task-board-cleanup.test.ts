import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-board-cleanup-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupBoardTestEnv() {
  const repoDir = createTempDir("gs-repo-");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });

  const driver = new FakeAcpDriver();
  const dataDir = createTempDir("gs-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "board-cleanup-secret-0123456789ab",
  });

  const server = await buildServer(config, { runtimeDriver: driver });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: "admin",
      password: "test-password-123",
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const rawSetCookie = loginRes.headers["set-cookie"];
  const cookieHeader = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "").split(";")[0]!
    : String(rawSetCookie ?? "").split(";")[0]!;

  const createRes = await server.app.inject({
    method: "POST",
    url: "/api/dispatch/projects",
    headers: { cookie: cookieHeader },
    payload: {
      name: "BoardCleanupGame",
      idea: "测试任务看板清理与归档恢复",
      engineType: "web",
      localPath: repoDir,
      autoStart: false,
    },
  });
  expect(createRes.statusCode).toBe(201);
  const { project } = createRes.json() as { project: { id: string } };
  return { app: server.app, cookie: cookieHeader, projectId: project.id, server };
}

function seedTicketAndJob(
  server: Awaited<ReturnType<typeof buildServer>>,
  params: {
    id: string;
    projectId: string;
    title: string;
    ticketStatus: "blocked" | "failed" | "stopped" | "running" | "merged" | "queued";
    jobStatus: "failed" | "stopped" | "running" | "done" | "queued" | "needs_input";
    blockedReason?: string | null;
    createdAt: number;
    updatedAt: number;
    onlyLegacyJob?: boolean;
  },
) {
  const db = server.db;
  if (!params.onlyLegacyJob) {
    db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, role_label, status, workspace_mode,
         retained_reason, provider_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, '程序', ?, 'serial_shared', ?, 'antigravity', ?, ?)`,
    ).run(
      params.id,
      params.projectId,
      params.title,
      `执行 ${params.title}`,
      params.ticketStatus,
      params.blockedReason ?? null,
      params.createdAt,
      params.updatedAt,
    );
  }

  db.prepare(
    `INSERT INTO orca_worker_jobs (
       id, project_id, task_title, role_label, agent_id, worktree_mode, spec_md,
       status, blocked_reason, last_error, created_at, updated_at, finished_at
     ) VALUES (?, ?, ?, '程序', 'antigravity', 'serial_shared', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.id,
    params.projectId,
    params.title,
    `执行 ${params.title}`,
    params.jobStatus,
    params.blockedReason ?? null,
    params.jobStatus === "failed" ? "构建失败" : null,
    params.createdAt,
    params.updatedAt,
    params.jobStatus === "done" ? params.updatedAt : null,
  );
}

describe("Task Board cleanup, soft-delete archive, restore, and permanent delete APIs", () => {
  it("soft-deletes (archives) a blocked worker job, heals project status, and supports restore", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 48 * 3600 * 1000;

    seedTicketAndJob(server, {
      id: "tkt-stale-blocked",
      projectId,
      title: "旧版受阻工单",
      ticketStatus: "blocked",
      jobStatus: "failed",
      blockedReason: "旧依赖已废弃",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-done-1",
      projectId,
      title: "已完成功能",
      ticketStatus: "merged",
      jobStatus: "done",
      createdAt: oldTs,
      updatedAt: oldTs + 1000,
    });

    // Archive the stale blocked ticket
    const archiveRes = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-stale-blocked`,
      headers: { cookie },
      payload: { mode: "archive", reason: "已过期不需要" },
    });
    expect(archiveRes.statusCode).toBe(200);
    expect(archiveRes.json()).toMatchObject({
      ok: true,
      mode: "archive",
      jobId: "tkt-stale-blocked",
    });

    // Active dispatch state excludes archived job and exposes archivedJobsCount
    const stateRes = await app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/dispatch`,
      headers: { cookie },
    });
    expect(stateRes.statusCode).toBe(200);
    const stateJson = stateRes.json() as {
      jobs: Array<{ id: string }>;
      archivedJobsCount: number;
      thread: { status: string };
    };
    expect(stateJson.jobs.map((j) => j.id)).toEqual(["tkt-done-1"]);
    expect(stateJson.archivedJobsCount).toBe(1);
    expect(stateJson.thread.status).toBe("new_outcome");

    // Archived endpoint lists the archived item
    const archivedListRes = await app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/dispatch/board/archived`,
      headers: { cookie },
    });
    expect(archivedListRes.statusCode).toBe(200);
    const archivedList = archivedListRes.json() as {
      jobs: Array<{ id: string; archivedReason: string | null }>;
      dagTasks: Array<{ id: string }>;
    };
    expect(archivedList.jobs).toHaveLength(1);
    expect(archivedList.jobs[0]!.id).toBe("tkt-stale-blocked");
    expect(archivedList.jobs[0]!.archivedReason).toBe("已过期不需要");

    // Restore brings it back
    const restoreRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-stale-blocked/restore`,
      headers: { cookie },
      payload: {},
    });
    expect(restoreRes.statusCode).toBe(200);

    const stateAfterRestore = (
      await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dispatch`,
        headers: { cookie },
      })
    ).json() as {
      jobs: Array<{ id: string }>;
      archivedJobsCount: number;
    };
    expect(stateAfterRestore.jobs.map((j) => j.id)).toContain("tkt-stale-blocked");
    expect(stateAfterRestore.archivedJobsCount).toBe(0);
  });

  it("supports permanent deletion including legacy orca_worker_jobs rows without scheduling_tickets", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 72 * 3600 * 1000;

    seedTicketAndJob(server, {
      id: "job-legacy-only",
      projectId,
      title: "历史遗留阻塞任务",
      ticketStatus: "blocked",
      jobStatus: "stopped",
      blockedReason: "老引擎遗留",
      createdAt: oldTs,
      updatedAt: oldTs,
      onlyLegacyJob: true,
    });

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/job-legacy-only?mode=permanent`,
      headers: { cookie },
    });
    expect(delRes.statusCode).toBe(200);

    const stateRes = await app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/dispatch`,
      headers: { cookie },
    });
    const stateJson = stateRes.json() as {
      jobs: Array<{ id: string }>;
      archivedJobsCount: number;
    };
    expect(stateJson.jobs).toHaveLength(0);
    expect(stateJson.archivedJobsCount).toBe(0);
  });

  it("batch cleans up stale/blocked jobs + DAG tasks, skips active running jobs, and supports batch restore", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 72 * 3600 * 1000;

    seedTicketAndJob(server, {
      id: "tkt-b1",
      projectId,
      title: "阻塞项 1",
      ticketStatus: "blocked",
      jobStatus: "failed",
      blockedReason: "超时",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-b2",
      projectId,
      title: "已停止项 2",
      ticketStatus: "stopped",
      jobStatus: "stopped",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-live",
      projectId,
      title: "正在执行中的工单",
      ticketStatus: "running",
      jobStatus: "running",
      createdAt: oldTs,
      updatedAt: Date.now(),
    });

    const dagCreateRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/tasks`,
      headers: { cookie },
      payload: {
        title: "受阻的 DAG 任务",
        taskType: "code",
        priority: "p2",
        status: "blocked",
      },
    });
    expect(dagCreateRes.statusCode).toBe(201);
    const { task: dagTask } = dagCreateRes.json() as { task: { id: string } };

    // Empty batch should be rejected by Zod schema with 400
    const badRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/board/cleanup`,
      headers: { cookie },
      payload: { jobIds: [], dagTaskIds: [] },
    });
    expect(badRes.statusCode).toBe(400);

    // Batch cleanup tries to include running job too -> server safely skips running job!
    const cleanupRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/board/cleanup`,
      headers: { cookie },
      payload: {
        jobIds: ["tkt-b1", "tkt-b2", "tkt-live"],
        dagTaskIds: [dagTask.id],
        mode: "archive",
        reason: "批量清理过期/受阻任务",
      },
    });
    expect(cleanupRes.statusCode).toBe(200);
    const cleanupJson = cleanupRes.json() as {
      ok: boolean;
      cleanedJobIds: string[];
      cleanedDagTaskIds: string[];
      skippedJobIds: string[];
      totalCleaned: number;
    };
    expect(cleanupJson.cleanedJobIds).toEqual(
      expect.arrayContaining(["tkt-b1", "tkt-b2"]),
    );
    expect(cleanupJson.cleanedDagTaskIds).toEqual([dagTask.id]);
    expect(cleanupJson.skippedJobIds).toEqual(["tkt-live"]);
    expect(cleanupJson.totalCleaned).toBe(3);

    const dagAfter = (
      await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dag`,
        headers: { cookie },
      })
    ).json() as { tasks: Array<{ id: string }> };
    expect(dagAfter.tasks.map((t) => t.id)).not.toContain(dagTask.id);

    // Batch restore (Undo) brings all 3 back
    const undoRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/board/restore`,
      headers: { cookie },
      payload: {
        jobIds: ["tkt-b1", "tkt-b2"],
        dagTaskIds: [dagTask.id],
      },
    });
    expect(undoRes.statusCode).toBe(200);
    const undoJson = undoRes.json() as {
      restoredJobIds: string[];
      restoredDagTaskIds: string[];
      totalRestored: number;
    };
    expect(undoJson.totalRestored).toBe(3);

    const dagRestored = (
      await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dag`,
        headers: { cookie },
      })
    ).json() as { tasks: Array<{ id: string }> };
    expect(dagRestored.tasks.map((t) => t.id)).toContain(dagTask.id);
  });

  it("archives and restores a single DAG task via /api/tasks/:id", async () => {
    const { app, cookie, projectId } = await setupBoardTestEnv();
    const createRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/tasks`,
      headers: { cookie },
      payload: {
        title: "待归档 DAG 单项",
        taskType: "design",
        priority: "p1",
        status: "blocked",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { task } = createRes.json() as { task: { id: string } };

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/tasks/${task.id}`,
      headers: { cookie },
      payload: { mode: "archive", reason: "需求取消" },
    });
    expect(delRes.statusCode).toBe(200);

    const dagListAfter = (
      await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dag`,
        headers: { cookie },
      })
    ).json() as { tasks: Array<{ id: string }> };
    expect(dagListAfter.tasks.map((t) => t.id)).not.toContain(task.id);

    const restoreRes = await app.inject({
      method: "POST",
      url: `/api/tasks/${task.id}/restore`,
      headers: { cookie },
      payload: {},
    });
    expect(restoreRes.statusCode).toBe(200);

    const dagListRestored = (
      await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dag`,
        headers: { cookie },
      })
    ).json() as { tasks: Array<{ id: string }> };
    expect(dagListRestored.tasks.map((t) => t.id)).toContain(task.id);
  });

  it("handles duplicate archive idempotently, rejects duplicate permanent delete & non-existent items with 404, and validates mode", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 48 * 3600 * 1000;

    seedTicketAndJob(server, {
      id: "tkt-dup-job",
      projectId,
      title: "重复清理测试工单",
      ticketStatus: "failed",
      jobStatus: "failed",
      createdAt: oldTs,
      updatedAt: oldTs,
    });

    // Invalid mode -> 400 VALIDATION_ERROR
    const invalidRes = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-dup-job`,
      headers: { cookie },
      payload: { mode: "nuke" },
    });
    expect(invalidRes.statusCode).toBe(400);

    // Non-existent worker job -> 404 JOB_NOT_FOUND
    const missingJobRes = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-does-not-exist`,
      headers: { cookie },
      payload: { mode: "archive" },
    });
    expect(missingJobRes.statusCode).toBe(404);
    expect(missingJobRes.json()).toMatchObject({ error: "JOB_NOT_FOUND" });

    // Non-existent DAG task -> 404 TASK_NOT_FOUND
    const missingTaskRes = await app.inject({
      method: "DELETE",
      url: "/api/tasks/task-does-not-exist",
      headers: { cookie },
      payload: { mode: "archive" },
    });
    expect(missingTaskRes.statusCode).toBe(404);
    expect(missingTaskRes.json()).toMatchObject({ error: "TASK_NOT_FOUND" });

    // Non-existent restore -> 404
    const missingRestoreRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-does-not-exist/restore`,
      headers: { cookie },
      payload: {},
    });
    expect(missingRestoreRes.statusCode).toBe(404);

    // First archive -> succeeds with alreadyArchived: false
    const firstArchive = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-dup-job?mode=&reason=`,
      headers: { cookie },
    });
    expect(firstArchive.statusCode).toBe(200);
    const firstJson = firstArchive.json() as {
      ok: boolean;
      mode: string;
      archivedAt: number;
      alreadyArchived: boolean;
    };
    expect(firstJson.ok).toBe(true);
    expect(firstJson.mode).toBe("archive");
    expect(typeof firstJson.archivedAt).toBe("number");
    expect(firstJson.alreadyArchived).toBe(false);

    // Second archive (duplicate) -> idempotent 200 OK, same archivedAt, alreadyArchived: true
    const secondArchive = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-dup-job`,
      headers: { cookie },
      payload: { mode: "archive", reason: "再次归档" },
    });
    expect(secondArchive.statusCode).toBe(200);
    const secondJson = secondArchive.json() as {
      ok: boolean;
      archivedAt: number;
      alreadyArchived: boolean;
    };
    expect(secondJson.archivedAt).toBe(firstJson.archivedAt);
    expect(secondJson.alreadyArchived).toBe(true);

    // Permanent delete removes it completely; repeating permanent delete returns 404
    const firstPerm = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-dup-job?mode=permanent`,
      headers: { cookie },
    });
    expect(firstPerm.statusCode).toBe(200);
    expect(firstPerm.json()).toMatchObject({ ok: true, mode: "permanent" });

    const secondPerm = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-dup-job?mode=permanent`,
      headers: { cookie },
    });
    expect(secondPerm.statusCode).toBe(404);
    expect(secondPerm.json()).toMatchObject({ error: "JOB_NOT_FOUND" });
  });

  it("protects done & already-archived items in batch cleanup, isolates partial failures, and tracks archivedDagTasksCount", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 72 * 3600 * 1000;

    seedTicketAndJob(server, {
      id: "tkt-clean-ok",
      projectId,
      title: "可清理失败工单",
      ticketStatus: "failed",
      jobStatus: "failed",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-clean-fail",
      projectId,
      title: "将触发异常的工单",
      ticketStatus: "stopped",
      jobStatus: "stopped",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-done-protected",
      projectId,
      title: "已完成受保护工单",
      ticketStatus: "merged",
      jobStatus: "done",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    seedTicketAndJob(server, {
      id: "tkt-already-archived",
      projectId,
      title: "已归档工单",
      ticketStatus: "stopped",
      jobStatus: "stopped",
      createdAt: oldTs,
      updatedAt: oldTs,
    });

    // Archive one beforehand
    const preArchive = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-already-archived`,
      headers: { cookie },
      payload: { mode: "archive" },
    });
    expect(preArchive.statusCode).toBe(200);

    // Create one blocked DAG task and one done DAG task
    const dagBlockedRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/tasks`,
      headers: { cookie },
      payload: {
        title: "可清理 DAG",
        taskType: "code",
        priority: "p2",
        status: "blocked",
      },
    });
    const dagBlocked = (dagBlockedRes.json() as { task: { id: string } }).task;

    const dagDoneRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/tasks`,
      headers: { cookie },
      payload: {
        title: "已完成 DAG",
        taskType: "code",
        priority: "p2",
        status: "done",
      },
    });
    const dagDone = (dagDoneRes.json() as { task: { id: string } }).task;

    // Simulate a per-item runtime failure on tkt-clean-fail during batch cleanup
    const origArchive =
      server.schedulingOrchestrator.archiveOrDeleteWorkerJob.bind(
        server.schedulingOrchestrator,
      );
    server.schedulingOrchestrator.archiveOrDeleteWorkerJob = async (
      pid,
      jid,
      opts,
    ) => {
      if (jid === "tkt-clean-fail") {
        throw new Error("Simulated SQLite busy error");
      }
      return origArchive(pid, jid, opts);
    };

    try {
      const batchRes = await app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/dispatch/board/cleanup`,
        headers: { cookie },
        payload: {
          jobIds: [
            "tkt-clean-ok",
            "tkt-clean-fail",
            "tkt-done-protected",
            "tkt-already-archived",
            "tkt-missing",
          ],
          dagTaskIds: [dagBlocked.id, dagDone.id, "dag-missing"],
          mode: "archive",
          reason: "批量回归清理",
        },
      });
      expect(batchRes.statusCode).toBe(200);
      const batchJson = batchRes.json() as {
        ok: boolean;
        cleanedJobIds: string[];
        cleanedDagTaskIds: string[];
        skippedJobIds: string[];
        skippedDagTaskIds: string[];
        failedItems: Array<{ kind: "job" | "dag"; id: string; error: string }>;
        totalCleaned: number;
      };

      expect(batchJson.ok).toBe(true);
      expect(batchJson.cleanedJobIds).toEqual(["tkt-clean-ok"]);
      expect(batchJson.cleanedDagTaskIds).toEqual([dagBlocked.id]);
      expect(batchJson.skippedJobIds).toEqual(
        expect.arrayContaining([
          "tkt-done-protected",
          "tkt-already-archived",
          "tkt-missing",
        ]),
      );
      expect(batchJson.skippedDagTaskIds).toEqual(
        expect.arrayContaining([dagDone.id, "dag-missing"]),
      );
      expect(batchJson.failedItems).toEqual([
        {
          kind: "job",
          id: "tkt-clean-fail",
          error: "Simulated SQLite busy error",
        },
      ]);
      expect(batchJson.totalCleaned).toBe(2);

      // Verify dispatch state reflects both archivedJobsCount and archivedDagTasksCount
      const stateRes = await app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/dispatch`,
        headers: { cookie },
      });
      const stateJson = stateRes.json() as {
        jobs: Array<{ id: string }>;
        archivedJobsCount: number;
        archivedDagTasksCount: number;
      };
      expect(stateJson.jobs.map((j) => j.id)).toContain("tkt-done-protected");
      expect(stateJson.jobs.map((j) => j.id)).toContain("tkt-clean-fail");
      expect(stateJson.jobs.map((j) => j.id)).not.toContain("tkt-clean-ok");
      expect(stateJson.archivedJobsCount).toBe(2); // tkt-already-archived + tkt-clean-ok
      expect(stateJson.archivedDagTasksCount).toBe(1); // dagBlocked
    } finally {
      server.schedulingOrchestrator.archiveOrDeleteWorkerJob = origArchive;
    }
  });

  it("keeps archived_at intact when syncTicketProjection runs after archive and stops active running job on delete", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const now = Date.now();

    seedTicketAndJob(server, {
      id: "tkt-running-del",
      projectId,
      title: "运行中手动删除任务",
      ticketStatus: "running",
      jobStatus: "running",
      createdAt: now - 60_000,
      updatedAt: now,
    });

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-running-del`,
      headers: { cookie },
      payload: { mode: "archive", reason: "手动终止归档" },
    });
    expect(delRes.statusCode).toBe(200);

    // Simulate a late ticket projection write (e.g. from async stop callback or restore of projection row)
    server.db
      .prepare("DELETE FROM orca_worker_jobs WHERE id = ?")
      .run("tkt-running-del");
    // Invoke syncTicketProjection via engine's onTicketChanged hook (triggered by stopTicket or direct update)
    (
      server.schedulingOrchestrator as unknown as {
        syncTicketProjection: (ticketId: string) => void;
      }
    ).syncTicketProjection("tkt-running-del");

    const row = server.db
      .prepare("SELECT status, archived_at, archived_reason FROM orca_worker_jobs WHERE id = ?")
      .get("tkt-running-del") as {
        status: string;
        archived_at: number | null;
        archived_reason: string | null;
      };
    expect(row.status).toBe("stopped");
    expect(row.archived_at).not.toBeNull();
    expect(row.archived_reason).toBe("手动终止归档");
  });

  it("handles duplicate archive & duplicate permanent delete for DAG tasks and supports permanent batch purge of archived items", async () => {
    const { app, cookie, projectId, server } = await setupBoardTestEnv();
    const oldTs = Date.now() - 48 * 3600 * 1000;

    const createRes = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/tasks`,
      headers: { cookie },
      payload: {
        title: "DAG 重复删除测试",
        taskType: "code",
        priority: "p2",
        status: "blocked",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { task } = createRes.json() as { task: { id: string } };

    // 1st archive -> alreadyArchived: false
    const arch1 = await app.inject({
      method: "DELETE",
      url: `/api/tasks/${task.id}?mode=archive`,
      headers: { cookie },
      payload: { mode: "archive", reason: "首次归档" },
    });
    expect(arch1.statusCode).toBe(200);
    const arch1Json = arch1.json() as {
      ok: boolean;
      archivedAt: number;
      alreadyArchived: boolean;
    };
    expect(arch1Json.alreadyArchived).toBe(false);
    expect(typeof arch1Json.archivedAt).toBe("number");

    // 2nd archive -> idempotent 200 OK, alreadyArchived: true, preserves archivedAt
    const arch2 = await app.inject({
      method: "DELETE",
      url: `/api/tasks/${task.id}`,
      headers: { cookie },
      payload: { mode: "archive", reason: "重复归档" },
    });
    expect(arch2.statusCode).toBe(200);
    const arch2Json = arch2.json() as {
      archivedAt: number;
      alreadyArchived: boolean;
    };
    expect(arch2Json.alreadyArchived).toBe(true);
    expect(arch2Json.archivedAt).toBe(arch1Json.archivedAt);

    // 1st permanent delete -> 200 OK, 2nd permanent delete -> 404 TASK_NOT_FOUND
    const perm1 = await app.inject({
      method: "DELETE",
      url: `/api/tasks/${task.id}?mode=permanent`,
      headers: { cookie },
    });
    expect(perm1.statusCode).toBe(200);
    const perm2 = await app.inject({
      method: "DELETE",
      url: `/api/tasks/${task.id}?mode=permanent`,
      headers: { cookie },
    });
    expect(perm2.statusCode).toBe(404);
    expect(perm2.json()).toMatchObject({ error: "TASK_NOT_FOUND" });

    // Batch permanent purge removes an already-archived worker job cleanly
    seedTicketAndJob(server, {
      id: "tkt-arch-then-purge",
      projectId,
      title: "归档后批量永久清理",
      ticketStatus: "stopped",
      jobStatus: "stopped",
      createdAt: oldTs,
      updatedAt: oldTs,
    });
    await app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/dispatch/workers/tkt-arch-then-purge`,
      headers: { cookie },
      payload: { mode: "archive" },
    });
    const purgeBatch = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/board/cleanup`,
      headers: { cookie },
      payload: {
        jobIds: ["tkt-arch-then-purge"],
        dagTaskIds: [],
        mode: "permanent",
        reason: "彻底清空",
      },
    });
    expect(purgeBatch.statusCode).toBe(200);
    expect(purgeBatch.json()).toMatchObject({
      ok: true,
      mode: "permanent",
      cleanedJobIds: ["tkt-arch-then-purge"],
      totalCleaned: 1,
    });
  });
});
