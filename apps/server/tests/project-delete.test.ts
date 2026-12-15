import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AuthService } from "../src/auth/auth-service.js";
import { seedBuiltInStudioPresets } from "../src/services/seed-presets.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { ProjectService } from "../src/services/project-service.js";
import { RunnerService } from "../src/services/runner-service.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-project-delete-"): string {
  const base = process.env.TMPDIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

function setupUnitDb() {
  const dir = createTempDir("gs-proj-del-unit-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dir,
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "project-delete-test-secret-0123456789",
  });
  const db = openDatabase(config.dataDir);
  runMigrations(db);
  const authService = new AuthService(db, config);
  const adminUserId = authService.ensureDefaultAdmin();
  const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);
  return { db, config, authService, adminUserId, producerMemberId };
}

async function setupHttpServer() {
  const dataDir = createTempDir("gs-proj-del-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "project-delete-http-secret-0123456789",
  });
  const server = await buildServer(config);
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
  const adminCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "").split(";")[0]!
    : String(rawSetCookie ?? "").split(";")[0]!;

  return { server, dataDir, adminCookie };
}

describe("ProjectService.deleteProject", () => {
  it("throws 404 PROJECT_NOT_FOUND for an unknown project id", () => {
    const { db } = setupUnitDb();
    try {
      const projectService = new ProjectService(db);
      expect(() => projectService.deleteProject("missing-project-id")).toThrowError(
        ServiceError,
      );
      try {
        projectService.deleteProject("missing-project-id");
      } catch (err) {
        expect((err as ServiceError).statusCode).toBe(404);
        expect((err as ServiceError).code).toBe("PROJECT_NOT_FOUND");
      }
    } finally {
      db.close();
    }
  });

  it("blocks deletion with 409 PROJECT_HAS_ACTIVE_WORK when active scheduling_tickets, orca_worker_jobs, task_runs, or workflow_runs exist", () => {
    const { db, authService, producerMemberId } = setupUnitDb();
    try {
      const projectService = new ProjectService(db);
      const runnerService = new RunnerService(db);
      const now = Date.now();

      const runnerToken = authService.createRunnerToken("LocalRunner");
      const runner = runnerService.registerRunner(runnerToken.id, {
        name: "LocalRunner",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["antigravity"],
      });

      const expectConflict = (projectId: string) => {
        try {
          projectService.deleteProject(projectId);
          expect.unreachable("Expected 409 PROJECT_HAS_ACTIVE_WORK");
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceError);
          expect((err as ServiceError).statusCode).toBe(409);
          expect((err as ServiceError).code).toBe("PROJECT_HAS_ACTIVE_WORK");
        }
      };

      // 1. Active scheduling_ticket
      const pTicket = projectService.createProject({
        slug: "active-ticket-proj",
        name: "ActiveTicketProj",
        engineType: "web",
      });
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, created_at, updated_at
         ) VALUES ('tkt-active-1', ?, 'Running Ticket', 'Do work', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?)`,
      ).run(pTicket.id, now, now);
      expectConflict(pTicket.id);
      expect(projectService.getProjectById(pTicket.id)).not.toBeNull();

      // 2. Active non-archived orca_worker_job
      const pJob = projectService.createProject({
        slug: "active-job-proj",
        name: "ActiveJobProj",
        engineType: "web",
      });
      db.prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, worktree_mode, spec_md,
           status, created_at, updated_at
         ) VALUES ('job-active-1', ?, 'Running Job', '开发', 'antigravity', 'current', '', 'running', ?, ?)`,
      ).run(pJob.id, now, now);
      expectConflict(pJob.id);

      // 3. Active task_run
      const pTaskRun = projectService.createProject({
        slug: "active-run-proj",
        name: "ActiveRunProj",
        engineType: "unity",
      });
      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, priority, creator_member_id, status, created_at, updated_at)
         VALUES ('task-active-1', ?, 'Active Task', 'code', 'p1', ?, 'in_progress', ?, ?)`,
      ).run(pTaskRun.id, producerMemberId, now, now);
      db.prepare(
        `INSERT INTO task_runs (id, project_id, task_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at)
         VALUES ('run-active-1', ?, 'task-active-1', ?, 1, ?, 'antigravity', 'running', ?, ?)`,
      ).run(pTaskRun.id, producerMemberId, runner.id, now, now);
      expectConflict(pTaskRun.id);

      // 4. Active workflow_run
      const pWorkflow = projectService.createProject({
        slug: "active-wf-proj",
        name: "ActiveWfProj",
        engineType: "web",
      });
      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, priority, creator_member_id, status, created_at, updated_at)
         VALUES ('epic-active-1', ?, 'Epic', 'design', 'p1', ?, 'in_progress', ?, ?)`,
      ).run(pWorkflow.id, producerMemberId, now, now);
      db.prepare(
        `INSERT INTO workflow_runs (id, template_name, project_id, epic_task_id, title, status, created_at, updated_at)
         VALUES ('wf-active-1', 'default', ?, 'epic-active-1', 'Active WF', 'active', ?, ?)`,
      ).run(pWorkflow.id, now, now);
      expectConflict(pWorkflow.id);
    } finally {
      db.close();
    }
  });

  it("deletes an idle project with only terminal work, cascades project child rows, and nulls global linked_project_id", () => {
    const { db, authService, producerMemberId } = setupUnitDb();
    try {
      const projectService = new ProjectService(db);
      const runnerService = new RunnerService(db);
      const now = Date.now();

      const runnerToken = authService.createRunnerToken("LocalRunner");
      const runner = runnerService.registerRunner(runnerToken.id, {
        name: "LocalRunner",
        os: "darwin",
        arch: "arm64",
        installedAgents: ["antigravity"],
      });

      const proj = projectService.createProject({
        slug: "idle-td-remnant",
        name: "tower-defense",
        description: "Terminal-only test project",
        engineType: "web",
      });

      projectService.upsertRunnerBinding({
        projectId: proj.id,
        runnerId: runner.id,
        localPath: "/tmp/nonexistent-td-path",
        repoKind: "folder",
        isPrimary: true,
        enabled: true,
      });

      db.prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', '/tmp/nonexistent-td-path', 'idle', ?, ?)`,
      ).run(proj.id, now, now);

      db.prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, status, created_at)
         VALUES ('msg-done-1', ?, 'user', 'text', 'hello', 'sent', ?)`,
      ).run(proj.id, now);

      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, created_at, updated_at
         ) VALUES ('tkt-merged-1', ?, 'Done Ticket', 'Done', '开发', 'merged', 'isolated_worktree', 'antigravity', ?, ?)`,
      ).run(proj.id, now, now);

      db.prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, worktree_mode, spec_md,
           status, created_at, updated_at, finished_at
         ) VALUES ('job-done-1', ?, 'Done Job', '开发', 'antigravity', 'current', '', 'done', ?, ?, ?)`,
      ).run(proj.id, now, now, now);

      db.prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, priority, creator_member_id, status, created_at, updated_at)
         VALUES ('task-done-1', ?, 'Done Task', 'code', 'p1', ?, 'done', ?, ?)`,
      ).run(proj.id, producerMemberId, now, now);

      db.prepare(
        `INSERT INTO task_runs (id, project_id, task_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at, ended_at)
         VALUES ('run-done-1', ?, 'task-done-1', ?, 1, ?, 'antigravity', 'succeeded', ?, ?, ?)`,
      ).run(proj.id, producerMemberId, runner.id, now, now, now);

      db.prepare(
        `INSERT INTO workflow_runs (id, template_name, project_id, epic_task_id, title, status, created_at, updated_at)
         VALUES ('wf-done-1', 'default', ?, 'task-done-1', 'Completed WF', 'completed', ?, ?)`,
      ).run(proj.id, now, now);

      db.prepare(
        `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, linked_project_id, status, created_at)
         VALUES ('gmsg-1', 'dispatcher', 'text', 'linked msg', ?, 'sent', ?)`,
      ).run(proj.id, now);

      const deleted = projectService.deleteProject(proj.id);
      expect(deleted.project.id).toBe(proj.id);
      expect(deleted.snapshot.project.slug).toBe("idle-td-remnant");
      expect(deleted.snapshot.bindings).toHaveLength(1);
      expect(deleted.snapshot.dispatchThread?.project_id).toBe(proj.id);

      expect(projectService.getProjectById(proj.id)).toBeNull();
      expect(
        (
          db
            .prepare("SELECT COUNT(*) as n FROM project_dispatch_threads WHERE project_id = ?")
            .get(proj.id) as { n: number }
        ).n,
      ).toBe(0);
      expect(
        (
          db
            .prepare("SELECT COUNT(*) as n FROM dispatch_messages WHERE project_id = ?")
            .get(proj.id) as { n: number }
        ).n,
      ).toBe(0);

      const gmsg = db
        .prepare("SELECT linked_project_id FROM studio_dispatch_messages WHERE id = 'gmsg-1'")
        .get() as { linked_project_id: string | null };
      expect(gmsg.linked_project_id).toBeNull();
    } finally {
      db.close();
    }
  });
});

describe("DELETE /api/projects/:id HTTP API", () => {
  it("enforces project_manage permission (403), rejects active work (409), writes reversible backup, and keeps local workspace files intact", async () => {
    const { server, dataDir, adminCookie } = await setupHttpServer();

    // Create a non-admin member without project_manage permission
    const createUserRes = await server.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: adminCookie },
      payload: {
        username: "viewer_only",
        displayName: "Viewer",
        password: "viewer-password-123",
        role: "member",
        allProjects: true,
        permissions: ["view", "discuss"],
        mustChangePassword: false,
      },
    });
    expect(createUserRes.statusCode).toBe(201);
    const viewerLogin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "viewer_only",
        password: "viewer-password-123",
      },
    });
    expect(viewerLogin.statusCode).toBe(200);
    const viewerCookie = String(viewerLogin.headers["set-cookie"] ?? "").split(";")[0]!;

    // Create local workspace directory with a real file that MUST NEVER be deleted
    const localWorkspace = createTempDir("gs-real-workspace-");
    const sentinelFile = path.join(localWorkspace, "README.md");
    fs.writeFileSync(sentinelFile, "# Keep me safe\n", "utf8");

    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/projects/quick-setup",
      headers: { cookie: adminCookie },
      payload: {
        slug: "tower-defense-legacy",
        name: "tower-defense",
        description: "Legacy remnant",
        engineType: "web",
        localPath: localWorkspace,
        standardizeOnImport: false,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { project } = createRes.json() as { project: { id: string; slug: string } };

    // 1. Viewer cannot delete -> 403
    const forbiddenRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}`,
      headers: { cookie: viewerCookie },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // 2. Active ticket blocks deletion -> 409
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, created_at, updated_at
         ) VALUES ('tkt-http-active', ?, 'Active', 'Do', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?)`,
      )
      .run(project.id, now, now);

    const conflictRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}`,
      headers: { cookie: adminCookie },
    });
    expect(conflictRes.statusCode).toBe(409);
    const conflictBody = conflictRes.json() as { error: string };
    expect(conflictBody.error).toBe("PROJECT_HAS_ACTIVE_WORK");

    // Mark ticket merged so project becomes eligible for safe removal
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-http-active'")
      .run();

    // 3. Admin deletes idle project -> 200 + reversible JSON backup + local files untouched
    const deleteRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}`,
      headers: { cookie: adminCookie },
    });
    expect(deleteRes.statusCode).toBe(200);
    const deleteJson = deleteRes.json() as {
      deleted: boolean;
      project: { id: string; slug: string };
      backupPath: string;
    };
    expect(deleteJson.deleted).toBe(true);
    expect(deleteJson.project.id).toBe(project.id);
    expect(deleteJson.backupPath.startsWith(path.resolve(dataDir, "backups", "deleted-projects"))).toBe(true);
    expect(fs.existsSync(deleteJson.backupPath)).toBe(true);

    const backupSnapshot = JSON.parse(
      fs.readFileSync(deleteJson.backupPath, "utf8"),
    ) as {
      project: { id: string; slug: string };
      dispatchThread: { project_id: string; orca_repo_path: string } | null;
      bindings: unknown[];
    };
    expect(backupSnapshot.project.id).toBe(project.id);
    expect(backupSnapshot.dispatchThread?.orca_repo_path).toBe(localWorkspace);

    // Project list no longer includes deleted project
    const listRes = await server.app.inject({
      method: "GET",
      url: "/api/projects",
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const { projects } = listRes.json() as { projects: Array<{ id: string }> };
    expect(projects.some((p) => p.id === project.id)).toBe(false);

    // Local workspace files remain 100% untouched
    expect(fs.existsSync(sentinelFile)).toBe(true);
    expect(fs.readFileSync(sentinelFile, "utf8")).toBe("# Keep me safe\n");
  });
});
