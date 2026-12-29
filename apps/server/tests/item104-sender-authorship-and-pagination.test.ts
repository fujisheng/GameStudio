import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { upsertStructuredCardMessageInDb } from "../src/org/org-message-bus.js";
import { truncateMarkdownSafe } from "../src/scheduling/orchestrator/merge-runner.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/db/migrations",
);

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  "/Volumes/FData/MacStorage/Temporary/gamestudio";

describe("Item 104: legacy message authorship backfill, latest-N pagination, default card author, and Markdown-safe truncation", () => {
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

  async function bootServer() {
    const tmp = makeTmp("gs-item104-srv-");
    const dataDir = path.join(tmp, "data");
    const repoDir = path.join(tmp, "ws");
    fs.mkdirSync(repoDir, { recursive: true });

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "item104-secret-0123456789abcdef01234567",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        enableStartupWarmup: false,
        deferBackgroundStart: true,
      },
    );
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => server.close());

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "admin-password-123",
      }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    const loginBody = (await loginRes.json()) as {
      user: { id: string; displayName: string };
      memberId: string;
    };

    const createProject = async (slug: string, name: string) => {
      const res = await fetch(`${httpBase}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          slug,
          name,
          engineType: "web",
          orgTemplateSlug: "starter-solo",
          settings: { localPath: repoDir },
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { project: { id: string } };
      return json.project.id;
    };

    return {
      server,
      httpBase,
      cookie,
      adminUserId: loginBody.user.id,
      adminMemberId: loginBody.memberId,
      createProject,
    };
  }

  it("1. migration 056 backfills legacy dispatch_messages, org_messages user rows, and null-author structured cards idempotently", () => {
    const preDir = makeTmp("gs-mig-053-only-");
    const allSqlFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const preFiles = allSqlFiles.filter((f) => Number(f.slice(0, 3)) <= 53);
    expect(preFiles).toHaveLength(53);
    for (const file of preFiles) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(preDir, file));
    }

    const dataDir = makeTmp("gs-mig-056-test-");
    const db = openDatabase(dataDir);
    cleanups.push(() => db.close());

    runMigrations(db, { migrationDirs: [preDir] });

    const now = 1_765_000_000_000;
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-104', 'p-104', 'Bubble', 'unity', ?, ?),
              ('p-104-no-pm-human', 'p-104-no-pm-human', 'NoHuman', 'web', ?, ?)`,
    ).run(now, now, now, now);

    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at)
       VALUES ('u-owner', 'fujisheng', 'Jason', 'admin', 'hash', 1, ?)`,
    ).run(now);

    db.prepare(
      `INSERT INTO members (id, kind, slug, display_name, user_id, is_active, created_at, updated_at)
       VALUES ('m-owner', 'human', 'u-fujisheng', '制作人(我)', 'u-owner', 1, ?, ?),
              ('m-dir', 'bot', 'director-104', '泡泡龙负责人', NULL, 1, ?, ?)`,
    ).run(now, now, now, now);

    db.prepare(
      `INSERT INTO project_members (id, project_id, member_id, enabled, org_role, title, joined_at)
       VALUES ('pm-1', 'p-104', 'm-owner', 1, 'owner', '管理员', ?),
              ('pm-2', 'p-104', 'm-dir', 1, 'director', '项目主管', ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO org_threads (id, project_id, kind, title, owner_member_id, participants_json, created_at, updated_at)
       VALUES ('th-home', 'p-104', 'home', '主管对话', 'm-dir', '["m-dir"]', ?, ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, author_user_id, author_member_id, created_at)
       VALUES ('dm-legacy-1', 'p-104', 'user', 'text', '调整首页', '{}', 'sent', NULL, NULL, ?),
              ('dm-legacy-2', 'p-104', 'dispatcher', 'outcome_card', '完成', '{}', 'sent', NULL, NULL, ?),
              ('dm-no-pm-human', 'p-104-no-pm-human', 'user', 'text', '无项目人类', '{}', 'sent', NULL, NULL, ?)`,
    ).run(now + 1, now + 2, now + 3);

    db.prepare(
      `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, author_user_id, body_md, payload_json, source_dispatch_message_id, created_at)
       VALUES ('om-legacy-user-1', 'p-104', 'th-home', 'chat', NULL, NULL, '调整首页', '{"legacyRole":"user","backfilledFromDispatch":true}', 'dm-legacy-1', ?),
              ('om-legacy-user-payload-only', 'p-104', 'th-home', 'chat', NULL, NULL, '补一条', '{"legacyRole":"user"}', NULL, ?),
              ('om-card-null-author', 'p-104', 'th-home', 'status', NULL, NULL, '执行进度：1/1 已完成', '{"cardKind":"progress_capsule"}', NULL, ?),
              ('om-system-keep-null', 'p-104', 'th-home', 'system', NULL, NULL, '系统提示', '{"legacyRole":"system"}', NULL, ?)`,
    ).run(now + 1, now + 2, now + 3, now + 4);

    // Apply migration 056 using canonical migrations dir
    runMigrations(db, { migrationDirs: [MIGRATIONS_DIR] });
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // Re-run migration 056 SQL directly to verify strict idempotency
    const mig056Path = path.join(MIGRATIONS_DIR, "056_backfill_legacy_message_authorship.sql");
    const mig056Sql = fs.readFileSync(mig056Path, "utf8");
    db.exec(mig056Sql);
    expect(db.pragma("foreign_key_check")).toEqual([]);

    const dm1 = db
      .prepare("SELECT author_member_id, author_user_id, created_at FROM dispatch_messages WHERE id = 'dm-legacy-1'")
      .get() as { author_member_id: string | null; author_user_id: string | null; created_at: number };
    expect(dm1).toEqual({
      author_member_id: "m-owner",
      author_user_id: "u-owner",
      created_at: now + 1,
    });

    const dmFallback = db
      .prepare("SELECT author_member_id, author_user_id FROM dispatch_messages WHERE id = 'dm-no-pm-human'")
      .get() as { author_member_id: string | null; author_user_id: string | null };
    expect(dmFallback).toEqual({
      author_member_id: "m-owner",
      author_user_id: "u-owner",
    });

    const om1 = db
      .prepare("SELECT author_member_id, author_user_id FROM org_messages WHERE id = 'om-legacy-user-1'")
      .get() as { author_member_id: string | null; author_user_id: string | null };
    expect(om1).toEqual({ author_member_id: "m-owner", author_user_id: "u-owner" });

    const om2 = db
      .prepare("SELECT author_member_id, author_user_id FROM org_messages WHERE id = 'om-legacy-user-payload-only'")
      .get() as { author_member_id: string | null; author_user_id: string | null };
    expect(om2).toEqual({ author_member_id: "m-owner", author_user_id: "u-owner" });

    const omCard = db
      .prepare("SELECT author_member_id, author_user_id FROM org_messages WHERE id = 'om-card-null-author'")
      .get() as { author_member_id: string | null; author_user_id: string | null };
    expect(omCard).toEqual({ author_member_id: "m-dir", author_user_id: null });

    const omSys = db
      .prepare("SELECT author_member_id, author_user_id FROM org_messages WHERE id = 'om-system-keep-null'")
      .get() as { author_member_id: string | null; author_user_id: string | null };
    expect(omSys).toEqual({ author_member_id: null, author_user_id: null });
  });

  it("2. backfillLegacyDispatchMessagesToHomeThread assigns project human owner and hydrateMessages infers legacyRole authorKind", async () => {
    const { server, adminMemberId, adminUserId, createProject } = await bootServer();
    const projectId = await createProject("item104-backfill", "回填归属测试");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const baseTs = 1_766_000_000_000;
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, payload_json, status,
           author_user_id, author_member_id, created_at
         ) VALUES ('dm-null-user', ?, 'user', 'text', '历史需求消息', '{}', 'sent', NULL, NULL, ?)`,
      )
      .run(projectId, baseTs + 100);

    const res = server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
    expect(res.migrated).toBe(1);

    const backfilled = server.db
      .prepare(
        `SELECT author_member_id, author_user_id
         FROM org_messages
         WHERE project_id = ? AND source_dispatch_message_id = 'dm-null-user'`,
      )
      .get(projectId) as { author_member_id: string | null; author_user_id: string | null };
    expect(backfilled).toEqual({
      author_member_id: adminMemberId,
      author_user_id: adminUserId,
    });

    // Also test defensive hydration when a row already has NULL author_member_id & author_user_id
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           body_md, payload_json, created_at
         ) VALUES ('om-raw-legacy-user', ?, ?, 'chat', NULL, NULL, '无作者旧用户消息', '{"legacyRole":"user"}', ?),
                  ('om-raw-sys', ?, ?, 'system', NULL, NULL, '系统消息', '{"legacyRole":"system"}', ?)`,
      )
      .run(projectId, homeThread.id, baseTs + 200, projectId, homeThread.id, baseTs + 300);

    const listed = server.ctx.orgMessageBus.listThreadMessages(projectId, homeThread.id, {
      isSystem: true,
    });
    const backfilledMsg = listed.messages.find((m) => m.bodyMd === "历史需求消息");
    const rawUserMsg = listed.messages.find((m) => m.id === "om-raw-legacy-user");
    const rawSysMsg = listed.messages.find((m) => m.id === "om-raw-sys");

    expect(backfilledMsg?.authorKind).toBe("human");
    expect(rawUserMsg?.authorKind).toBe("human");
    expect(rawSysMsg?.authorKind).toBeUndefined();
  });

  it("3. listThreadMessages returns latest limit messages in ascending order and supports beforeCursor pagination", async () => {
    const { server, adminMemberId, adminUserId, createProject } = await bootServer();
    const projectId = await createProject("item104-pagination", "最新消息分页测试");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const baseTs = 1_767_000_000_000;
    const stmt = server.db.prepare(
      `INSERT INTO org_messages (
         id, project_id, thread_id, msg_type, author_member_id, author_user_id,
         body_md, payload_json, created_at
       ) VALUES (?, ?, ?, 'chat', ?, ?, ?, '{}', ?)`,
    );
    for (let i = 1; i <= 150; i += 1) {
      stmt.run(
        `m-${i}`,
        projectId,
        homeThread.id,
        i % 2 === 1 ? adminMemberId : director.memberId,
        i % 2 === 1 ? adminUserId : null,
        `msg-${i}`,
        baseTs + i * 1000,
      );
    }

    const latest = server.ctx.orgMessageBus.listThreadMessages(projectId, homeThread.id, {
      isSystem: true,
    });
    expect(latest.messages).toHaveLength(100);
    expect(latest.messages[0]?.bodyMd).toBe("msg-51");
    expect(latest.messages[99]?.bodyMd).toBe("msg-150");
    for (let i = 1; i < latest.messages.length; i += 1) {
      expect(latest.messages[i]!.createdAt).toBeGreaterThan(latest.messages[i - 1]!.createdAt);
    }

    // Posting message #151 must appear immediately in default listThreadMessages
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           body_md, payload_json, created_at
         ) VALUES ('m-151', ?, ?, 'chat', ?, ?, 'msg-151', '{}', ?)`,
      )
      .run(projectId, homeThread.id, adminMemberId, adminUserId, baseTs + 151 * 1000);

    const afterPost = server.ctx.orgMessageBus.listThreadMessages(projectId, homeThread.id, {
      isSystem: true,
    });
    expect(afterPost.messages).toHaveLength(100);
    expect(afterPost.messages[0]?.bodyMd).toBe("msg-52");
    expect(afterPost.messages[99]?.bodyMd).toBe("msg-151");

    // beforeCursor pagination loads earlier page in ascending order
    const olderPage = server.ctx.orgMessageBus.listThreadMessages(
      projectId,
      homeThread.id,
      { isSystem: true },
      50,
      afterPost.messages[0]!.id,
    );
    expect(olderPage.messages).toHaveLength(50);
    expect(olderPage.messages[0]?.bodyMd).toBe("msg-2");
    expect(olderPage.messages[49]?.bodyMd).toBe("msg-51");

    // Bot readThreadMessages also gets the latest 100 messages
    const botView = server.ctx.memberReadContextGateway.readThreadMessages(
      projectId,
      director.memberId,
      homeThread.id,
    );
    expect(botView.messages[99]?.bodyMd).toBe("msg-151");

    // readRecentThreadHistory labels null-author legacyRole='user' as '制作人' instead of '系统'
    server.db
      .prepare(
        `INSERT INTO org_messages (
           id, project_id, thread_id, msg_type, author_member_id, author_user_id,
           body_md, payload_json, created_at
         ) VALUES ('m-legacy-hist', ?, ?, 'chat', NULL, NULL, '旧需求上下文', '{"legacyRole":"user"}', ?)`,
      )
      .run(projectId, homeThread.id, baseTs + 152 * 1000);

    const gatewayAny = server.ctx.memberReadContextGateway as unknown as {
      readRecentThreadHistory: (
        pid: string,
        mid: string,
        tid: string,
        excludeId: string | null,
        limit: number,
        maxChars: number,
      ) => Array<{ id: string; authorLabel: string }>;
    };
    const recentHistory = gatewayAny.readRecentThreadHistory(
      projectId,
      director.memberId,
      homeThread.id,
      null,
      5,
      200,
    );
    expect(recentHistory.find((h) => h.id === "m-legacy-hist")?.authorLabel).toBe("制作人");
  });

  it("4. upsertStructuredCardMessageInDb fills default bot author when authorMemberId is omitted", async () => {
    const { server, createProject } = await bootServer();
    const projectId = await createProject("item104-card-author", "卡片作者兜底测试");
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );

    const inserted = upsertStructuredCardMessageInDb(server.db, {
      projectId,
      threadId: homeThread.id,
      cardKind: "progress_capsule",
      bodyMd: "执行进度：1/1 已完成",
      idempotencyKey: "item104-card-k1",
    });
    expect(inserted.created).toBe(true);
    expect(inserted.message?.authorMemberId).toBe(director.memberId);

    const persisted = server.db
      .prepare("SELECT author_member_id FROM org_messages WHERE id = ?")
      .get(inserted.message!.id) as { author_member_id: string | null };
    expect(persisted.author_member_id).toBe(director.memberId);
  });

  it("5. truncateMarkdownSafe never cuts inline backticks, code fences, or Markdown links mid-token", () => {
    const realNasSummary =
      "已完成最新 Android IL2CPP ARM64 安装包构建并自动分发至 NAS 网盘，请制作人查收：\n" +
      "- 最新安装包文件名：`3DBubbleShoot_v1.0.0_20261215_2348_IL2CPP_arm64.apk`（93,714,652 bytes / 89M）\n" +
      "- NAS 下载路径：`/Volumes/Data/3DBubbleShootBuild/3DBubbleShoot_v1.0.0_20261215_2348_IL2CPP_arm64.apk`（校验通过）";

    const at500 = truncateMarkdownSafe(realNasSummary, 500);
    expect(at500).toBe(realNasSummary);

    const at200 = truncateMarkdownSafe(realNasSummary, 200);
    expect(at200.length).toBeLessThanOrEqual(200);
    expect((at200.match(/`/g) ?? []).length % 2).toBe(0);

    const stubInline = `${"x".repeat(90)}与 \`ref_symbol_that_is_very_long\``;
    const truncatedStub = truncateMarkdownSafe(stubInline, 97);
    expect(truncatedStub.length).toBeLessThanOrEqual(97);
    expect((truncatedStub.match(/`/g) ?? []).length % 2).toBe(0);

    const fenced = "示例：\n```ts\nconst answer = 42;\nconsole.log(answer);\nconsole.log('more');\n```";
    const truncatedFence = truncateMarkdownSafe(fenced, 40);
    expect(truncatedFence.length).toBeLessThanOrEqual(40);
    expect((truncatedFence.match(/```/g) ?? []).length % 2).toBe(0);

    const linkText = "请查看 [完整验收报告](https://example.com/very/long/path/to/report.html) 获取详情";
    const truncatedLink = truncateMarkdownSafe(linkText, 30);
    expect(truncatedLink.length).toBeLessThanOrEqual(30);
    expect(truncatedLink).not.toMatch(/\[[^\]]*\]\([^)]*$/);
  });
});
