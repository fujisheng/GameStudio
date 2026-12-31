import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildTaskArtifactViewModel } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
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

async function setupServer() {
  const dataDir = createTempDir("gs-track1-media-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "track1-media-secret-0123456789ab",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  const loginBody = loginRes.json() as { sessionToken?: string; token?: string };
  const sessionToken =
    loginBody.sessionToken ??
    loginBody.token ??
    cookie.split("=").slice(1).join("=");

  return { server, dataDir, cookie, sessionToken };
}

describe("Track 1 report media persistence and WorkItem publishedDocs separation", () => {
  it("persists report images before worktree deletion, serves exact bytes via media route with security headers and ?sessionToken=, rejects traversal/non-image, and excludes QA screenshots from publishedDocs", async () => {
    const workspace = createTempDir("gs-track1-ws-");
    const worktree = createTempDir("gs-track1-wt-");
    const wtShots = path.join(worktree, "docs", "qa", "screenshots");
    fs.mkdirSync(wtShots, { recursive: true });
    const shotA = path.join(wtShots, "desktop-qa.png");
    const shotB = path.join(wtShots, "mobile-qa.png");
    fs.writeFileSync(shotA, PNG_BYTES);
    fs.writeFileSync(shotB, PNG_BYTES);

    const { server, cookie, sessionToken } = await setupServer();
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "Track1MediaProject",
        idea: "验证报告图片持久化",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "tkt-media-persist",
        project.id,
        "报告截图持久化验收",
        "QA",
        "codex",
        "gpt-5",
        "isolated_worktree",
        "持久化报告截图",
        "done",
        now - 5000,
        now,
        now,
      );

    // First persist directly with worktreePath via TaskReportService (simulates worker_report)
    const upserted = server.schedulingOrchestrator.taskReports.upsertTaskReport({
      projectId: project.id,
      taskId: "tkt-media-persist",
      source: "structured",
      workspaceRoot: workspace,
      worktreePath: worktree,
      payload: {
        reportType: "ui_ux_craft",
        executiveSummary: "已完成双端截图验收",
        decisions: [],
        technicalChoices: [],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "", steps: [], changedFiles: [] },
        outcome: { achieved: "截图齐全", metrics: [], verification: "ok", risksOrFollowups: [] },
        typedData: {
          uiUx: {
            visualDirection: "",
            interactionChanges: [],
            designTokensOrStyles: [],
            responsiveAndThemeChecks: [],
            visualShowcasePaths: [shotB],
          },
        },
        processArtifactPaths: [
          shotA,
          path.join(worktree, "docs", "qa", "screenshots", "missing-temp.png"),
        ],
        wikiDocsUpdated: [],
      },
    });

    const persistedMediaEntry = upserted.processArtifacts.find((a) =>
      a.rawUrl?.startsWith(`/api/projects/${project.id}/task-reports/tkt-media-persist/media/`),
    );
    expect(persistedMediaEntry).toBeDefined();
    expect(
      upserted.processArtifacts.some((a) => a.path.includes("missing-temp.png")),
    ).toBe(false);

    // Also verify pre-removal hook persists an existing unrewritten report row pointing to worktree file
    const wtShotC = path.join(wtShots, "pre-delete.png");
    fs.writeFileSync(wtShotC, PNG_BYTES);
    server.db
      .prepare(
        `UPDATE task_reports SET process_artifacts_json = ? WHERE task_id = ? AND project_id = ?`,
      )
      .run(JSON.stringify([wtShotC]), "tkt-media-persist", project.id);
    const hookRes = server.schedulingOrchestrator.taskReports.persistExistingReportMediaFromWorktree({
      projectId: project.id,
      taskId: "tkt-media-persist",
      worktreePath: worktree,
      workspaceRoot: workspace,
    });
    expect(hookRes.updated).toBe(true);
    expect(hookRes.persistedCount).toBe(1);

    // Delete the temporary worktree completely!
    fs.rmSync(worktree, { recursive: true, force: true });
    expect(fs.existsSync(worktree)).toBe(false);

    const mediaUrl = `/api/projects/${project.id}/task-reports/tkt-media-persist/media/pre-delete.png`;

    // Cookie request succeeds after worktree deletion
    const cookieRes = await server.app.inject({
      method: "GET",
      url: mediaUrl,
      headers: { cookie },
    });
    expect(cookieRes.statusCode).toBe(200);
    expect(cookieRes.headers["content-type"]).toBe("image/png");
    expect(cookieRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(cookieRes.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(Buffer.compare(cookieRes.rawPayload, PNG_BYTES)).toBe(0);

    // ?sessionToken= query auth also succeeds after worktree deletion
    const tokenRes = await server.app.inject({
      method: "GET",
      url: `${mediaUrl}?sessionToken=${encodeURIComponent(sessionToken)}`,
    });
    expect(tokenRes.statusCode).toBe(200);
    expect(Buffer.compare(tokenRes.rawPayload, PNG_BYTES)).toBe(0);

    // Traversal and non-image rejected with 400; missing image returns 404
    const travRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-media-persist/media/${encodeURIComponent("..%2fsecret.png")}`,
      headers: { cookie },
    });
    expect(travRes.statusCode).toBe(400);

    const badExtRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-media-persist/media/evil.html`,
      headers: { cookie },
    });
    expect(badExtRes.statusCode).toBe(400);

    const missingRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-media-persist/media/nope.png`,
      headers: { cookie },
    });
    expect(missingRes.statusCode).toBe(404);

    // WorkItemDetail view model keeps persisted QA screenshots out of publishedDocs
    const reportResp = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/tkt-media-persist`,
      headers: { cookie },
    });
    expect(reportResp.statusCode).toBe(200);
    const rep = (reportResp.json() as { report: { processArtifacts: Array<{ path: string; name: string; kind: string; rawUrl?: string }> } }).report;
    const vm = buildTaskArtifactViewModel({
      projectId: project.id,
      detail: {
        item: {
          id: "wi-media-1",
          projectId: project.id,
          number: 99,
          title: "截图分离验收",
          descriptionMd: "验收截图不进入正式文档",
          doneMeans: "publishedDocs 为空",
          itemType: "task",
          status: "in_progress",
          priority: "p1",
          labels: [],
          phaseName: null,
          parentItemId: null,
          missionId: null,
          milestoneId: null,
          originThreadId: null,
          originMessageId: null,
          requesterMemberId: null,
          ownerMemberId: null,
          assigneeMemberId: null,
          reviewerMemberId: null,
          delegatedToJobId: null,
          startAt: null,
          dueAt: null,
          actualStartAt: null,
          completedAt: null,
          progressPct: 50,
          progressMode: "manual",
          needsYouPayload: null,
          waitingNote: null,
          waitingWakeRef: null,
          checkbackAt: null,
          blockedReason: null,
          version: 1,
          archivedAt: null,
          archivedReason: null,
          createdAt: now,
          updatedAt: now,
        },
        checklists: [],
        dependencies: [],
        dependents: [],
        watcherMemberIds: [],
        events: [],
        links: [],
        linkedTickets: [],
        linkedReports: [
          {
            taskId: "tkt-media-persist",
            title: "报告截图持久化验收",
            reportType: "ui_ux_craft",
            status: "done",
            executiveSummary: "已完成双端截图验收",
            processArtifacts: rep.processArtifacts.map((a) => ({
              path: a.path,
              title: a.name,
              kind: a.kind,
              rawUrl: a.rawUrl,
              sourceTaskId: "tkt-media-persist",
            })),
            wikiDocsUpdated: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
        linkedExplorePlans: [],
        childWorkItems: [],
        linkedDocs: [],
      },
    });
    expect(vm.publishedDocs).toEqual([]);
    expect(vm.reportMediaItems?.some((m) => m.src === mediaUrl)).toBe(true);
  });
});
