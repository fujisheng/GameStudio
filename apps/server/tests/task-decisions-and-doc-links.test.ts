import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import type { BotDriver, BotDriverTurnRequest, BotDriverTurnResult } from "../src/org/bot-turn-runner.js";
import { BOT_TOOLS } from "../src/scheduling/mcp-gateway/tool-schemas.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

class FakeDecisionBotDriver implements BotDriver {
  readonly driverName = "fake-decision-bot";
  handler?: (req: BotDriverTurnRequest) => Promise<BotDriverTurnResult>;
  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    if (this.handler) return this.handler(req);
    return { outputText: "NO_REPLY", driverName: this.driverName, totalTokens: 0, estimatedCostUsd: 0 };
  }
}

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/db/migrations",
);

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const BACKFILL_MARKER =
  "-- ==================== 2. Idempotent Historical Backfill ====================";

describe("Item 126 Stage 1 — migration 057, task decisions CRUD/promote, doc links & reverse knowledge links", () => {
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

  async function bootFixture() {
    const tmp = makeTmp("gs-item126-s1-");
    const ws = path.join(tmp, "project-ws");
    fs.mkdirSync(path.join(ws, "docs/design"), { recursive: true });
    fs.mkdirSync(path.join(ws, "docs/tech"), { recursive: true });
    fs.writeFileSync(
      path.join(ws, "docs/design/combat-base.md"),
      "---\nstatus: canonical\ndoc_type: gdd\nwiki: true\n---\n\n# 战斗基础规范\n\n核心战斗规则。",
      "utf8",
    );
    fs.writeFileSync(
      path.join(ws, "docs/tech/render-notes.md"),
      "---\nstatus: canonical\ndoc_type: architecture\nwiki: true\n---\n\n# 渲染管线规范\n\n公共技术基线。",
      "utf8",
    );

    const fakeBot = new FakeDecisionBotDriver();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "item126-s1-test-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        botDriver: fakeBot,
        deferBackgroundStart: false,
      },
    );
    cleanups.push(() => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = login.json().memberId as string;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: "item126-proj",
        name: "Item126TestProj",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
        settings: { starterWebDir: ws },
      },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at)
         VALUES (?, ?, 'idle', ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET orca_repo_path = excluded.orca_repo_path, updated_at = excluded.updated_at`,
      )
      .run(projectId, ws, now, now);

    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    return { server, fakeBot, cookie, projectId, ws, adminMemberId, directorId: director.memberId };
  }

  it("applies migration 057 cleanly on fresh DB and upgrades 001..056 with idempotent formal-doc backfill", () => {
    const freshDir = makeTmp("gs-mig-057-fresh-");
    const freshDb = openDatabase(freshDir);
    cleanups.push(() => freshDb.close());
    runMigrations(freshDb);
    runMigrations(freshDb);
    expect(freshDb.pragma("foreign_key_check")).toEqual([]);
    const migCount = (
      freshDb.prepare("SELECT COUNT(*) AS cnt FROM schema_migrations").get() as { cnt: number }
    ).cnt;
    expect(migCount).toBe(57);

    // Upgrade test from 001..056
    const preDir = makeTmp("gs-mig-056-only-");
    const allSql = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const f of allSql.filter((n) => Number(n.slice(0, 3)) <= 56)) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(preDir, f));
    }
    const upDir = makeTmp("gs-mig-057-upgrade-");
    const upDb = openDatabase(upDir);
    cleanups.push(() => upDb.close());
    runMigrations(upDb, { migrationDirs: [preDir] });

    const now = 1_766_000_000_000;
    upDb
      .prepare(
        `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
         VALUES ('p-1', 'p-1', 'Proj1', 'web', ?, ?)`,
      )
      .run(now, now);
    upDb
      .prepare(
        `INSERT INTO members (id, kind, slug, display_name, is_active, created_at, updated_at)
         VALUES ('m-1', 'human', 'u-1', 'Owner', 1, ?, ?)`,
      )
      .run(now, now);
    upDb
      .prepare(
        `INSERT INTO work_items (id, project_id, number, title, owner_member_id, created_at, updated_at)
         VALUES ('wi-1', 'p-1', 1, 'Boss 战设计', 'm-1', ?, ?)`,
      )
      .run(now, now);
    upDb
      .prepare(
        `INSERT INTO task_reports (task_id, project_id, title, report_type, source, wiki_docs_updated_json, work_item_id, created_at, updated_at)
         VALUES ('rep-1', 'p-1', 'R1', 'engineering_feature', 'structured', ?, 'wi-1', ?, ?)`,
      )
      .run(
        JSON.stringify([
          "docs/design/boss-gdd.md",
          { path: "docs/tech/boss-ai.md", title: "Boss AI 方案" },
          "docs/reports/should-skip.md",
          "artifacts/should-skip.png",
        ]),
        now,
        now,
      );
    upDb
      .prepare(
        `INSERT INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
         VALUES ('lk-1', 'wi-1', 'artifact', 'docs/art/boss-assets.md', ?, ?),
                ('lk-bad', 'wi-1', 'artifact', 'docs/../escape.md', '{}', ?)`,
      )
      .run(JSON.stringify({ title: "Boss 美术规范" }), now, now);

    // Run full migrations including 057
    runMigrations(upDb);
    expect(upDb.pragma("foreign_key_check")).toEqual([]);
    const rowsAfterFirst = upDb
      .prepare("SELECT doc_path_norm, title, source FROM work_item_doc_links ORDER BY doc_path_norm")
      .all() as Array<{ doc_path_norm: string; title: string; source: string }>;
    expect(rowsAfterFirst.map((r) => r.doc_path_norm)).toEqual([
      "docs/art/boss-assets.md",
      "docs/design/boss-gdd.md",
      "docs/tech/boss-ai.md",
    ]);

    // Re-run backfill SQL to confirm strict idempotency
    const mig057Sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "057_task_decisions_and_doc_links.sql"),
      "utf8",
    );
    const idx = mig057Sql.indexOf(BACKFILL_MARKER);
    expect(idx).toBeGreaterThan(0);
    upDb.exec(mig057Sql.slice(idx));
    const rowsAfterSecond = upDb
      .prepare("SELECT doc_path_norm FROM work_item_doc_links ORDER BY doc_path_norm")
      .all();
    expect(rowsAfterSecond).toHaveLength(3);
  });

  it("supports task-local decisions CRUD without polluting docs, promotes decisions to docs with auto backlink, and isolates 0-doc tasks", async () => {
    const { server, fakeBot, cookie, projectId, ws, adminMemberId, directorId } = await bootFixture();

    // Create discovery task + lightweight 0-doc task + child subtasks
    const mainWi = server.ctx.workItemService.createWorkItem(projectId, {
      title: "动作战斗手感调研",
      descriptionMd: "评估弹反与闪避路线。",
      itemType: "decision",
      priority: "p1",
    });
    const lightWi = server.ctx.workItemService.createWorkItem(projectId, {
      title: "修复气泡尖角像素偏移",
      descriptionMd: "小修任务，不应产生任何文档关联。",
      itemType: "bug",
      priority: "p3",
    });

    // 1. Decision CRUD stays strictly inside task
    const createDec = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/decisions`,
      headers: { cookie },
      payload: {
        title: "采用强闪避+轻弹反路线",
        status: "open",
        rationale: "等待原型数据确认",
        options: [
          { label: "方案 A：硬核弹反", pros: "上限高", cons: "新手劝退率 68%", chosen: false },
          { label: "方案 B：强闪避+轻弹反", pros: "平衡", cons: "需黄光预警", chosen: true },
        ],
      },
    });
    expect(createDec.statusCode).toBe(201);
    const decisionId = createDec.json().decision.id as string;

    const patchDec = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/decisions/${decisionId}`,
      headers: { cookie },
      payload: {
        status: "decided",
        rationale: "内部试玩确认方案 B 兼顾新手与高手体验",
      },
    });
    expect(patchDec.statusCode).toBe(200);
    expect(patchDec.json().decision.status).toBe("decided");

    // Verify zero new files created in docs/ before promote
    const docsBeforePromote = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/knowledge`,
      headers: { cookie },
    });
    expect(docsBeforePromote.statusCode).toBe(200);
    expect(docsBeforePromote.json().items.map((i: { path: string }) => i.path).sort()).toEqual([
      "docs/design/combat-base.md",
      "docs/tech/render-notes.md",
    ]);

    // 2. Detail endpoint includes decisions, publishedDocs, taskArchetype, effectiveProgress
    const detailBefore = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}`,
      headers: { cookie },
    });
    expect(detailBefore.statusCode).toBe(200);
    expect(detailBefore.json().taskArchetype).toBe("discovery");
    expect(detailBefore.json().decisions).toHaveLength(1);
    expect(detailBefore.json().publishedDocs).toEqual([]);

    // 3. Explicit promote creates formal doc + bidirectional link
    const promoteRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/decisions/${decisionId}/promote`,
      headers: { cookie },
      payload: {
        category: "design",
        role: "conclusion",
        title: "动作战斗手感方向定案",
      },
    });
    expect(promoteRes.statusCode).toBe(201);
    const promotedPath = promoteRes.json().decision.promotedDocPath as string;
    expect(promotedPath).toMatch(/^docs\/design\/decision-wi-/);
    expect(fs.existsSync(path.join(ws, promotedPath))).toBe(true);

    // 4. Explicit doc-link bind & unbind
    const linkRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/doc-links`,
      headers: { cookie },
      payload: {
        docPath: "docs/design/combat-base.md",
        role: "reference",
        title: "战斗基础规范",
      },
    });
    expect(linkRes.statusCode).toBe(201);

    // Knowledge list & single file endpoints return linkedWorkItems, omitting 0-doc lightWi
    const knowledgeRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/knowledge`,
      headers: { cookie },
    });
    expect(knowledgeRes.statusCode).toBe(200);
    const kItems = knowledgeRes.json().items as Array<{
      path: string;
      linkedWorkItems?: Array<{ id: string; code: string; role: string }>;
    }>;
    const promotedDocItem = kItems.find((i) => i.path === promotedPath);
    expect(promotedDocItem?.linkedWorkItems).toHaveLength(1);
    expect(promotedDocItem?.linkedWorkItems?.[0]?.id).toBe(mainWi.id);
    expect(promotedDocItem?.linkedWorkItems?.[0]?.role).toBe("conclusion");

    const renderDocItem = kItems.find((i) => i.path === "docs/tech/render-notes.md");
    expect(renderDocItem?.linkedWorkItems ?? []).toEqual([]);

    // Ensure lightweight 0-doc task never appears anywhere in knowledge linkedWorkItems
    const allLinkedIds = kItems.flatMap((i) => (i.linkedWorkItems ?? []).map((w) => w.id));
    expect(allLinkedIds).not.toContain(lightWi.id);

    const fileRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/knowledge/file?path=${encodeURIComponent("docs/design/combat-base.md")}`,
      headers: { cookie },
    });
    expect(fileRes.statusCode).toBe(200);
    expect(fileRes.json().item.linkedWorkItems.map((w: { id: string }) => w.id)).toContain(mainWi.id);

    // Unlink combat-base.md
    const unlinkRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/doc-links?docPath=${encodeURIComponent("docs/design/combat-base.md")}`,
      headers: { cookie },
    });
    expect(unlinkRes.statusCode).toBe(200);
    expect(unlinkRes.json().removed).toBe(true);

    const fileAfterUnlink = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/knowledge/file?path=${encodeURIComponent("docs/design/combat-base.md")}`,
      headers: { cookie },
    });
    expect(fileAfterUnlink.json().item.linkedWorkItems).toEqual([]);

    // 5. Bot tool org_record_decision registered in BOT_TOOLS and executes end-to-end
    expect(BOT_TOOLS.some((t) => t.name === "org_record_decision")).toBe(true);
    let botResult: unknown = null;
    fakeBot.handler = async (req) => {
      botResult = await req.callTool("org_record_decision", {
        itemId: mainWi.id,
        title: "暂不启用全屏慢动作",
        rationale: "为后续多人联机预留架构空间",
      });
      return { outputText: "DONE", driverName: fakeBot.driverName, totalTokens: 20, estimatedCostUsd: 0 };
    };
    const scheduled = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: directorId,
      triggerKind: "manual",
      onBehalfOfMemberId: adminMemberId,
      idempotencyKey: `item126-dec:${Date.now()}`,
    });
    expect(scheduled.held).toBe(false);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const st = server.ctx.botTurnRunner.getTurnDetail(projectId, scheduled.turn.id)?.status;
      if (st && ["completed", "noop", "failed"].includes(st)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect((botResult as { decision: { title: string } }).decision.title).toBe(
      "暂不启用全屏慢动作",
    );

    const deleteRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}/decisions/${decisionId}`,
      headers: { cookie },
    });
    expect(deleteRes.statusCode).toBe(200);
    const detailAfter = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/work-items/${mainWi.id}`,
      headers: { cookie },
    });
    expect(detailAfter.json().decisions).toHaveLength(1);
    expect(detailAfter.json().decisions[0].title).toBe("暂不启用全屏慢动作");
  });
});
