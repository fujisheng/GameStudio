import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Phase 1A: Work Item optimistic-locked claim race, transitions, DFS cycle, and personal inbox", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServerWithTwoUsers() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-wi-race-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "wi-race-secret-0123456789abcdef01",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = loginAdmin.json().memberId as string;

    await server.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: adminCookie },
      payload: {
        username: "collab_a",
        displayName: "协作者小王",
        password: "collab-password-123",
        role: "member",
        allProjects: true,
        permissions: ["view", "discuss", "task_manage", "project_manage"],
        mustChangePassword: false,
      },
    });
    const loginCollab = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "collab_a", password: "collab-password-123" },
    });
    const collabCookie = String(loginCollab.headers["set-cookie"] ?? "").split(";")[0]!;
    const collabMemberId = loginCollab.json().memberId as string;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: { slug: "race-proj", name: "认领竞态项目", engineType: "web" },
    });
    const projectId = projRes.json().project.id as string;

    return {
      server,
      projectId,
      adminCookie,
      adminMemberId,
      collabCookie,
      collabMemberId,
    };
  }

  it("allows exactly one winner in a concurrent claim race and returns 409 ITEM_VERSION_CONFLICT for the loser", async () => {
    const { server, projectId, adminCookie, collabCookie } =
      await bootServerWithTwoUsers();

    const createRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "录制战斗音效样片", itemType: "art", priority: "p1" },
    });
    expect(createRes.statusCode).toBe(201);
    const item = createRes.json().item;
    expect(item.version).toBe(1);
    expect(item.assigneeMemberId).toBeNull();

    const [resA, resB] = await Promise.all([
      server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items/${item.id}/claim`,
        headers: { cookie: adminCookie },
        payload: { expectedVersion: 1 },
      }),
      server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items/${item.id}/claim`,
        headers: { cookie: collabCookie },
        payload: { expectedVersion: 1 },
      }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const loser = resA.statusCode === 409 ? resA : resB;
    expect(loser.json().error).toBe("ITEM_VERSION_CONFLICT");
  });

  it("supports human zero-ticket lifecycle, blocks waiting/done when active ticket linked, rejects dependency cycles, and routes Needs You inbox per user", async () => {
    const { server, projectId, adminCookie, adminMemberId, collabCookie, collabMemberId } =
      await bootServerWithTwoUsers();

    // Create two items for dependency cycle test & human lifecycle
    const aRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "人类任务 A", itemType: "design", ownerMemberId: adminMemberId },
    });
    const bRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "任务 B", itemType: "task", ownerMemberId: collabMemberId },
    });
    const itemA = aRes.json().item;
    const itemB = bRes.json().item;

    // Human zero-ticket transition planned -> in_progress -> done
    const startA = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemA.id}/transition`,
      headers: { cookie: adminCookie },
      payload: { expectedVersion: itemA.version, toStatus: "in_progress" },
    });
    expect(startA.statusCode).toBe(200);

    // Ask collaborator on itemB -> appears ONLY in collab's needsYouItems
    const askRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemB.id}/ask-human`,
      headers: { cookie: adminCookie },
      payload: {
        expectedVersion: itemB.version,
        needsYouMemberId: collabMemberId,
        question: "Boss 阶段血量是否采用三段制？",
        options: [{ id: "yes", label: "三段制" }, { id: "no", label: "两段制" }],
      },
    });
    expect(askRes.statusCode).toBe(200);

    const collabInbox = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { cookie: collabCookie },
    });
    expect(collabInbox.json().needsYouItems.map((i: { id: string }) => i.id)).toContain(itemB.id);

    const adminInbox = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { cookie: adminCookie },
    });
    expect(adminInbox.json().needsYouItems.map((i: { id: string }) => i.id)).not.toContain(itemB.id);

    // Answer decision -> converges back to in_progress
    const ansRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemB.id}/answer`,
      headers: { cookie: collabCookie },
      payload: { choice: "三段制" },
    });
    expect(ansRes.statusCode).toBe(200);
    expect(ansRes.json().item.status).toBe("in_progress");

    // Dependency cycle detection (B -> A, then A -> B must 409)
    const depOk = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemB.id}/dependencies`,
      headers: { cookie: adminCookie },
      payload: { dependsOnItemId: itemA.id, depType: "finish_to_start" },
    });
    expect(depOk.statusCode).toBe(201);

    const depCycle = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemA.id}/dependencies`,
      headers: { cookie: adminCookie },
      payload: { dependsOnItemId: itemB.id, depType: "finish_to_start" },
    });
    expect(depCycle.statusCode).toBe(409);
    expect(depCycle.json().error).toBe("ITEM_DEPENDENCY_CYCLE");

    // Active linked ticket blocks waiting and non-forced done
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, item_id, owner_member_id, created_at, updated_at
         ) VALUES ('tkt-live-1', ?, '执行工单', '实现逻辑', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?, ?, ?)`,
      )
      .run(projectId, itemA.id, adminMemberId, now, now);

    const waitingFail = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemA.id}/transition`,
      headers: { cookie: adminCookie },
      payload: { expectedVersion: startA.json().item.version, toStatus: "waiting", waitingNote: "等美术" },
    });
    expect(waitingFail.statusCode).toBe(409);
    expect(waitingFail.json().error).toBe("ITEM_ACTIVE_TICKETS_BLOCK_WAITING");

    const doneFail = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemA.id}/transition`,
      headers: { cookie: adminCookie },
      payload: { expectedVersion: startA.json().item.version, toStatus: "done" },
    });
    expect(doneFail.statusCode).toBe(409);
    expect(doneFail.json().error).toBe("ITEM_ACTIVE_TICKETS_BLOCK_CLOSE");

    // Force close with reason succeeds
    const doneForce = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${itemA.id}/transition`,
      headers: { cookie: adminCookie },
      payload: {
        expectedVersion: startA.json().item.version,
        toStatus: "done",
        force: true,
        reason: "已在真机手工验收通过",
      },
    });
    expect(doneForce.statusCode).toBe(200);
    expect(doneForce.json().item.status).toBe("done");
    expect(doneForce.json().item.progressPct).toBe(100);
  });
});
