import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  INBOX_GLOBAL_SCOPE_KEY,
  InboxReadStateSchema,
  normalizeInboxReadItemKey,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Inbox read state (migration 055, watermarks, overrides & WS broadcast)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
    vi.restoreAllMocks();
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-inbox-read-state-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "inbox-read-state-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "admin",
        password: "admin-password-123",
        clientMode: "app",
      },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminJson = loginAdmin.json();
    const adminToken = adminJson.sessionToken as string;
    const adminUserId = adminJson.user.id as string;
    const adminMemberId = adminJson.memberId as string;

    async function createProject(slug: string, name: string) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          slug,
          name,
          engineType: "web",
          description: "",
          status: "active",
          settings: {},
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project as { id: string; name: string; slug: string };
    }

    return { server, adminToken, adminUserId, adminMemberId, createProject };
  }

  it("1. applies migration 055 cleanly with expected tables, indexes, and zero FK violations", async () => {
    const { server } = await bootServer();
    const db = server.ctx.db;

    expect(db.pragma("foreign_key_check")).toEqual([]);
    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(tables).toContain("user_inbox_watermarks");
    expect(tables).toContain("user_inbox_item_reads");

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(indexes).toContain("idx_user_inbox_watermarks_user");
    expect(indexes).toContain("idx_user_inbox_item_reads_user_state");
    expect(indexes).toContain("idx_user_inbox_item_reads_user_project");

    const applied = db
      .prepare("SELECT name FROM schema_migrations WHERE name = '055_inbox_read_state.sql'")
      .get() as { name: string } | undefined;
    expect(applied?.name).toBe("055_inbox_read_state.sql");
  });

  it("2. marks all read globally and per project, advances watermarks monotonically, marks org deliveries read, and broadcasts org.inbox.updated even with 0 deliveries", async () => {
    const { server, adminToken, adminUserId, adminMemberId, createProject } =
      await bootServer();
    const projectA = await createProject("alpha", "Alpha Game");
    const projectB = await createProject("beta", "Beta Game");

    const broadcastSpy = vi.spyOn(server.ctx.wsHub, "broadcastToUser");

    // 0 org_deliveries present -> must still broadcast org.inbox.updated!
    const t1 = 1_767_000_000_000;
    const markGlobal1 = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { upToTs: t1 },
    });
    expect(markGlobal1.statusCode).toBe(200);
    const body1 = markGlobal1.json();
    expect(body1.ok).toBe(true);
    expect(body1.updatedDeliveriesCount).toBe(0);
    expect(body1.scopeKey).toBe(INBOX_GLOBAL_SCOPE_KEY);
    expect(body1.readAllBeforeTs).toBe(t1);
    expect(InboxReadStateSchema.parse(body1.readState).watermarkByScope[INBOX_GLOBAL_SCOPE_KEY]).toBe(t1);

    expect(broadcastSpy).toHaveBeenCalledWith(
      adminUserId,
      expect.objectContaining({ type: "org.inbox.updated", userId: adminUserId }),
    );

    // Watermark must never move backward
    const olderRes = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { upToTs: t1 - 60_000 },
    });
    expect(olderRes.statusCode).toBe(200);
    expect(olderRes.json().readAllBeforeTs).toBe(t1);
    expect(olderRes.json().readState.watermarkByScope[INBOX_GLOBAL_SCOPE_KEY]).toBe(t1);

    // Seed unread org_deliveries in project A and project B
    const now = Date.now();
    const db = server.ctx.db;
    const botMemberId = "m-bot-sender";
    db.prepare(
      `INSERT INTO members (id, kind, display_name, created_at, updated_at)
       VALUES (?, 'bot', '程序 Bot', ?, ?)`,
    ).run(botMemberId, now, now);

    const seedDelivery = (projId: string, suffix: string) => {
      db.prepare(
        `INSERT INTO org_threads (id, project_id, kind, title, created_at, updated_at)
         VALUES (?, ?, 'channel', ?, ?, ?)`,
      ).run(`th-${suffix}`, projId, `频道-${suffix}`, now, now);
      db.prepare(
        `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, subject, body_md, payload_json, created_at)
         VALUES (?, ?, ?, 'chat', ?, ?, 'hello', '{}', ?)`,
      ).run(`msg-${suffix}`, projId, `th-${suffix}`, botMemberId, `提醒-${suffix}`, now);
      db.prepare(
        `INSERT INTO org_deliveries (id, project_id, thread_id, message_id, recipient_member_id, recipient_user_id, reason, status, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'mention', 'unread', 1, ?, ?)`,
      ).run(`del-${suffix}`, projId, `th-${suffix}`, `msg-${suffix}`, adminMemberId, adminUserId, now, now);
    };

    seedDelivery(projectA.id, "a1");
    seedDelivery(projectB.id, "b1");

    // Mark project A only -> leaves project B unread
    const markProjA = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { projectId: projectA.id, upToTs: t1 + 10_000 },
    });
    expect(markProjA.statusCode).toBe(200);
    expect(markProjA.json().updatedDeliveriesCount).toBe(1);
    expect(markProjA.json().scopeKey).toBe(projectA.id);
    expect(markProjA.json().readState.watermarkByScope[projectA.id]).toBe(t1 + 10_000);

    const delA = db
      .prepare("SELECT status FROM org_deliveries WHERE id = 'del-a1'")
      .get() as { status: string };
    const delB = db
      .prepare("SELECT status FROM org_deliveries WHERE id = 'del-b1'")
      .get() as { status: string };
    expect(delA.status).toBe("read");
    expect(delB.status).toBe("unread");

    // GET /api/inbox/read-state and GET /api/org/inbox expose identical readState
    const readStateRes = await server.app.inject({
      method: "GET",
      url: "/api/inbox/read-state",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(readStateRes.statusCode).toBe(200);
    const orgInboxRes = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(orgInboxRes.statusCode).toBe(200);
    expect(orgInboxRes.json().readState).toEqual(readStateRes.json().readState);

    // Backward-compatible /api/org/deliveries/mark-all-read still works
    const legacyRes = await server.app.inject({
      method: "POST",
      url: "/api/org/deliveries/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { projectId: projectB.id },
    });
    expect(legacyRes.statusCode).toBe(200);
    expect(legacyRes.json()).toEqual({ ok: true, updatedCount: 1 });
  });

  it("3. covers 205 historical task_reports via watermark while leaving newer reports unread", async () => {
    const { server, adminToken, createProject } = await bootServer();
    const project = await createProject("bulk", "Bulk Reports");
    const db = server.ctx.db;

    const baseTs = 1_767_100_000_000;
    const insertReport = db.prepare(
      `INSERT INTO task_reports (task_id, project_id, title, role_label, source, executive_summary, created_at, updated_at)
       VALUES (?, ?, ?, '程序', 'structured', 'ok', ?, ?)`,
    );
    for (let i = 1; i <= 205; i += 1) {
      const ts = baseTs + i * 1_000;
      insertReport.run(`tkt-hist-${i}`, project.id, `历史报告 ${i}`, ts, ts);
    }

    const markTs = baseTs + 205 * 1_000;
    const markRes = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { upToTs: markTs },
    });
    expect(markRes.statusCode).toBe(200);

    // Newer report arriving after watermark
    const newerTs = markTs + 5_000;
    insertReport.run("tkt-new-1", project.id, "新报告", newerTs, newerTs);

    const orgInbox = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(orgInbox.statusCode).toBe(200);
    const wm = orgInbox.json().readState.watermarkByScope[INBOX_GLOBAL_SCOPE_KEY] as number;
    expect(wm).toBeGreaterThanOrEqual(markTs);
    expect(wm).toBeLessThan(newerTs);

    const histRows = db
      .prepare("SELECT task_id, updated_at FROM task_reports WHERE project_id = ?")
      .all(project.id) as Array<{ task_id: string; updated_at: number }>;
    const unread = histRows.filter((r) => r.updated_at > wm);
    expect(unread.map((r) => r.task_id)).toEqual(["tkt-new-1"]);
  });

  it("4. normalizes report/task_done keys on single-item read-state overrides and clears scoped unread overrides on subsequent mark-all-read", async () => {
    const { server, adminToken, adminUserId, createProject } = await bootServer();
    const projectA = await createProject("pa", "Project A");
    const projectB = await createProject("pb", "Project B");
    const broadcastSpy = vi.spyOn(server.ctx.wsHub, "broadcastToUser");

    expect(normalizeInboxReadItemKey("report:tkt-1")).toBe("task_outcome:tkt-1");
    expect(normalizeInboxReadItemKey("task_done:tkt-1")).toBe("task_outcome:tkt-1");
    expect(normalizeInboxReadItemKey("task_outcome:tkt-1")).toBe("task_outcome:tkt-1");

    // Mark report:tkt-1 as read -> stored as task_outcome:tkt-1
    const r1 = await server.app.inject({
      method: "POST",
      url: `/api/inbox/items/${encodeURIComponent("report:tkt-1")}/read-state`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { state: "read", projectId: projectA.id },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().itemKey).toBe("task_outcome:tkt-1");
    expect(r1.json().readState.itemOverrides["task_outcome:tkt-1"]).toMatchObject({
      state: "read",
      projectId: projectA.id,
    });
    expect(broadcastSpy).toHaveBeenCalledWith(
      adminUserId,
      expect.objectContaining({ type: "org.inbox.updated", userId: adminUserId }),
    );

    // Mark both projects' items unread (overrides after watermark)
    const uA = await server.app.inject({
      method: "POST",
      url: `/api/inbox/items/${encodeURIComponent("task_done:tkt-1")}/read-state`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { state: "unread", projectId: projectA.id },
    });
    expect(uA.statusCode).toBe(200);
    expect(uA.json().readState.itemOverrides["task_outcome:tkt-1"]?.state).toBe("unread");

    const uB = await server.app.inject({
      method: "POST",
      url: `/api/inbox/items/${encodeURIComponent("report:tkt-2")}/read-state`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { state: "unread", projectId: projectB.id },
    });
    expect(uB.statusCode).toBe(200);
    expect(uB.json().readState.itemOverrides["task_outcome:tkt-2"]?.state).toBe("unread");

    // Mark-all-read on project A clears tkt-1 unread override, leaves project B tkt-2 unread intact
    const mA = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { projectId: projectA.id },
    });
    expect(mA.statusCode).toBe(200);
    expect(mA.json().clearedUnreadOverrides).toBe(1);
    expect(mA.json().readState.itemOverrides["task_outcome:tkt-1"]).toBeUndefined();
    expect(mA.json().readState.itemOverrides["task_outcome:tkt-2"]?.state).toBe("unread");

    // Global mark-all-read clears remaining project B unread override
    const mAll = await server.app.inject({
      method: "POST",
      url: "/api/inbox/mark-all-read",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(mAll.statusCode).toBe(200);
    expect(mAll.json().clearedUnreadOverrides).toBe(1);
    expect(mAll.json().readState.itemOverrides["task_outcome:tkt-2"]).toBeUndefined();
  });
});
