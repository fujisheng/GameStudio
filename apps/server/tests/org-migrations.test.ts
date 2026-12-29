import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Org migrations 001..039+ (idempotency, FK integrity & backfill)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("applies all migrations idempotently on a fresh database with zero FK violations", () => {
    const tmp = makeTmp("gs-org-mig-fresh-");
    const db = openDatabase(tmp);
    cleanups.push(() => db.close());

    runMigrations(db);
    // Running again must be a clean no-op
    runMigrations(db);

    const fkViolations = db.pragma("foreign_key_check") as unknown[];
    expect(fkViolations).toEqual([]);

    const memberCols = (
      db.pragma("table_info(members)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(memberCols).toContain("slug");
    expect(memberCols).toContain("avatar_json");
    expect(memberCols).toContain("source_template_id");
    expect(memberCols).toContain("source_template_version");
    expect(memberCols).toContain("studio_shared");
    expect(memberCols).toContain("studio_member_note");

    const pmCols = (
      db.pragma("table_info(project_members)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(pmCols).toContain("budget_override_json");
    expect(pmCols).toContain("read_scope_override_json");

    // 'bot' kind must be accepted on members
    db.prepare(
      `INSERT INTO members (id, kind, slug, display_name, is_active, created_at, updated_at)
       VALUES ('m-bot-test', 'bot', 'bot-test', '测试机器人', 1, 1, 1)`,
    ).run();
    const row = db
      .prepare("SELECT kind, slug FROM members WHERE id = 'm-bot-test'")
      .get() as { kind: string; slug: string };
    expect(row).toEqual({ kind: "bot", slug: "bot-test" });

    const msgCols = (
      db.pragma("table_info(dispatch_messages)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(msgCols).toContain("author_user_id");
    expect(msgCols).toContain("author_member_id");
    expect(msgCols).toContain("resolved_by_user_id");
    expect(msgCols).toContain("resolved_by_member_id");

    const ticketCols = (
      db.pragma("table_info(scheduling_tickets)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(ticketCols).toContain("owner_member_id");
    expect(ticketCols).toContain("item_id");

    const jobCols = (
      db.pragma("table_info(orca_worker_jobs)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(jobCols).toContain("owner_member_id");
    expect(jobCols).toContain("item_id");

    // Verify migration 040 tables and starter seeds (zero auto-added project_members)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    ).map((t) => t.name);
    for (const name of [
      "archetypes",
      "member_templates",
      "member_template_versions",
      "org_templates",
      "work_items",
      "work_item_dependencies",
      "work_item_checklists",
      "work_item_watchers",
      "work_item_events",
      "work_item_links",
      "bot_profiles",
      "bot_profile_revisions",
      "member_memory_facts",
      "member_memory_topics",
      "member_memory_journal",
      "member_memory_audit",
      "memory_compaction_proposals",
      "org_threads",
      "org_messages",
      "org_deliveries",
      "org_mentions",
      "bot_turns",
      "org_member_proposals",
      "org_guardrail_events",
      "org_member_automations",
      "org_automation_runs",
      "org_external_channel_bindings",
      "org_external_channel_deliveries",
      "org_bridge_tokens",
    ]) {
      expect(tables).toContain(name);
    }

    const botProfileCols = (
      db.pragma("table_info(bot_profiles)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(botProfileCols).toContain("consecutive_empty_turns");
    expect(botProfileCols).toContain("last_turn_at");

    const archetypes = db.prepare("SELECT slug FROM archetypes").all() as Array<{ slug: string }>;
    expect(archetypes.map((a) => a.slug).sort()).toEqual([
      "director",
      "manager",
      "observer",
      "specialist",
    ]);

    const memberTemplates = db
      .prepare("SELECT slug FROM member_templates WHERE source = 'system'")
      .all() as Array<{ slug: string }>;
    expect(memberTemplates.map((t) => t.slug).sort()).toEqual([
      "starter-director",
      "starter-human-collaborator",
      "starter-qa-reviewer-bot",
      "starter-specialist-bot",
    ]);

    const orgTemplates = db
      .prepare("SELECT slug FROM org_templates WHERE source = 'system'")
      .all() as Array<{ slug: string }>;
    expect(orgTemplates.map((t) => t.slug).sort()).toEqual([
      "starter-blank",
      "starter-solo",
    ]);

    const pmCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM project_members").get() as { cnt: number }
    ).cnt;
    expect(pmCount).toBe(0);

    const settingsCols = (
      db.pragma("table_info(studio_settings)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(settingsCols).toContain("org_settings_json");

    // Verify migration 047 additive lifecycle_stage column & migration 056 lineage columns
    const workItemCols = (
      db.pragma("table_info(work_items)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(workItemCols).toContain("lifecycle_stage");
    expect(workItemCols).toContain("origin_thread_id");
    expect(workItemCols).toContain("review_policy");
    expect(workItemCols).toContain("review_submitted_at");
    expect(workItemCols).toContain("review_submitted_by_member_id");
    expect(ticketCols).toContain("initiator_member_id");
    expect(ticketCols).toContain("session_purpose");
    expect(jobCols).toContain("initiator_member_id");
    expect(jobCols).toContain("session_purpose");
    const taskReportCols = (
      db.pragma("table_info(task_reports)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(taskReportCols).toContain("source_session_id");
    expect(taskReportCols).toContain("initiator_member_id");
    expect(taskReportCols).toContain("work_item_id");
    const migCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM schema_migrations").get() as { cnt: number }
    ).cnt;
    expect(migCount).toBeGreaterThanOrEqual(56);

    // Verify migration 052 global org scope mirror tables & CHECK constraint
    const globalTables = [
      "studio_global_members",
      "studio_global_org_threads",
      "studio_global_org_messages",
      "studio_global_org_deliveries",
      "studio_global_org_mentions",
      "studio_global_bot_turns",
      "studio_global_guardrail_events",
      "studio_global_member_runtime_state",
      "studio_global_resident_sessions",
      "studio_global_mind_checkpoints",
    ];
    for (const tbl of globalTables) {
      const exists = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(tbl);
      expect(exists).toBeTruthy();
    }
    expect(() => {
      db.prepare(
        `INSERT INTO studio_global_org_threads (id, project_id, kind, title, created_at, updated_at)
         VALUES ('bad-scope-1', 'proj-not-global', 'channel', 'bad', 1, 1)`,
      ).run();
    }).toThrow();

    // Verify migration 051 additive source_dispatch_message_id column & unique partial index
    const orgMsgCols = (
      db.pragma("table_info(org_messages)") as Array<{ name: string; type: string }>
    ).map((c) => c.name);
    expect(orgMsgCols).toContain("source_dispatch_message_id");
    const orgMsgIndexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'org_messages'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(orgMsgIndexes).toContain("idx_org_messages_source_dispatch_msg");
    expect(orgMsgIndexes).toContain("idx_org_messages_project_thread_created");
  });

  it("applies migration 050 additively with missions, resident sessions, checkpoints, configs, and create_group backfill", () => {
    const tmp = makeTmp("gs-org-mig-050-");
    const db = openDatabase(tmp);
    cleanups.push(() => db.close());

    runMigrations(db);
    runMigrations(db);

    expect(db.pragma("foreign_key_check")).toEqual([]);

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    ).map((t) => t.name);
    for (const name of [
      "supervisor_missions",
      "project_org_configs",
      "member_resident_sessions",
      "member_mind_checkpoints",
    ]) {
      expect(tables).toContain(name);
    }

    const colMap = (table: string): Record<string, string> => {
      const rows = db.pragma(`table_info(${table})`) as Array<{ name: string; type: string }>;
      return Object.fromEntries(rows.map((r) => [r.name, r.type]));
    };

    const missionCols = colMap("supervisor_missions");
    expect(Object.keys(missionCols)).toEqual([
      "id",
      "project_id",
      "scope_kind",
      "origin_thread_id",
      "origin_message_id",
      "owner_member_id",
      "requested_by_user_id",
      "title",
      "original_request_text",
      "status",
      "delegation_mode",
      "summary_cadence",
      "token_economy_mode",
      "summary_emitted_at",
      "summary_message_id",
      "total_coord_tokens",
      "total_worker_tokens",
      "total_cached_tokens",
      "total_cost_usd",
      "created_at",
      "updated_at",
      "completed_at",
    ]);
    for (const tsCol of ["summary_emitted_at", "created_at", "updated_at", "completed_at"]) {
      expect(missionCols[tsCol]).toBe("INTEGER");
    }

    const ticketCols = colMap("scheduling_tickets");
    expect(ticketCols.mission_id).toBe("TEXT");
    expect(ticketCols.batch_id).toBe("TEXT");
    expect(ticketCols.worktree_gc_after).toBe("INTEGER");

    const wiCols = colMap("work_items");
    expect(wiCols.mission_id).toBe("TEXT");
    expect(wiCols.parent_item_id).toBe("TEXT");

    const turnCols = colMap("bot_turns");
    expect(turnCols.cached_input_tokens).toBe("INTEGER");
    expect(turnCols.usage_source).toBe("TEXT");
    expect(turnCols.model_tier).toBe("TEXT");
    expect(turnCols.mission_id).toBe("TEXT");
    expect(turnCols.warm_session_reused).toBe("INTEGER");

    const threadCols = colMap("org_threads");
    expect(threadCols.is_dynamic_group).toBe("INTEGER");
    expect(threadCols.group_max_messages).toBe("INTEGER");
    expect(threadCols.group_max_turns_per_member).toBe("INTEGER");
    expect(threadCols.group_status).toBe("TEXT");
    expect(threadCols.mission_id).toBe("TEXT");
    expect(threadCols.concluded_at).toBe("INTEGER");

    const cfgCols = colMap("project_org_configs");
    expect(Object.keys(cfgCols)).toEqual([
      "project_id",
      "token_economy_mode",
      "delegation_mode",
      "auto_group_mode",
      "summary_cadence",
      "updated_at",
      "workspace_policy_json",
    ]);
    expect(cfgCols.updated_at).toBe("INTEGER");

    const rsCols = colMap("member_resident_sessions");
    expect(Object.keys(rsCols)).toEqual([
      "id",
      "project_id",
      "member_id",
      "provider_id",
      "model_id",
      "driver_session_id",
      "status",
      "last_event_cursor",
      "last_ledger_hash",
      "turn_count",
      "approx_context_tokens",
      "latest_checkpoint_id",
      "last_active_at",
      "hibernated_at",
      "created_at",
      "updated_at",
    ]);
    for (const tsCol of ["last_active_at", "hibernated_at", "created_at", "updated_at"]) {
      expect(rsCols[tsCol]).toBe("INTEGER");
    }

    const cpCols = colMap("member_mind_checkpoints");
    expect(Object.keys(cpCols)).toEqual([
      "id",
      "project_id",
      "member_id",
      "resident_session_id",
      "checkpoint_seq",
      "summary_md",
      "covered_until_cursor",
      "ledger_hash",
      "approx_tokens",
      "created_at",
    ]);
    expect(cpCols.created_at).toBe("INTEGER");

    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const idx of [
      "idx_supervisor_missions_project_status",
      "idx_supervisor_missions_owner_status",
      "idx_scheduling_tickets_mission",
      "idx_scheduling_tickets_batch",
      "idx_scheduling_tickets_worktree_gc_after",
      "idx_work_items_mission",
      "idx_bot_turns_mission",
      "idx_org_threads_dynamic_group",
      "idx_member_resident_sessions_status_active",
      "idx_member_mind_checkpoints_member_seq",
    ]) {
      expect(indexes).toContain(idx);
    }

    // Verify JSON boolean create_group backfill on archetypes & starter director template
    const arcRows = db
      .prepare("SELECT id, default_permissions_json FROM archetypes")
      .all() as Array<{ id: string; default_permissions_json: string }>;
    const arcPerms = Object.fromEntries(
      arcRows.map((r) => [r.id, JSON.parse(r.default_permissions_json) as Record<string, unknown>]),
    );
    expect(arcPerms.director?.create_group).toBe(true);
    expect(arcPerms.manager?.create_group).toBe(true);
    expect(arcPerms.specialist?.create_group).not.toBe(true);
    expect(arcPerms.observer?.create_group).not.toBe(true);

    const dirTpl = db
      .prepare("SELECT default_permissions_json FROM member_templates WHERE id = 'tpl-starter-director'")
      .get() as { default_permissions_json: string };
    expect((JSON.parse(dirTpl.default_permissions_json) as Record<string, unknown>).create_group).toBe(true);

    const dirTplVer = db
      .prepare("SELECT spec_json FROM member_template_versions WHERE template_id = 'tpl-starter-director' AND version = 1")
      .get() as { spec_json: string };
    expect(
      ((JSON.parse(dirTplVer.spec_json) as Record<string, unknown>).defaultPermissions as Record<string, unknown>)
        .create_group,
    ).toBe(true);

    // Constraints & cascade verification
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-50', 'proj-50', 'Proj 50', 'web', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO members (id, kind, slug, display_name, is_active, created_at, updated_at)
       VALUES ('m-50', 'bot', 'bot-50', 'Bot 50', 1, ?, ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO project_org_configs (project_id, token_economy_mode, delegation_mode, auto_group_mode, summary_cadence, updated_at)
       VALUES ('p-50', 'balanced', 'smart', 'allow_project_auto', 'batch_closure', ?)`,
    ).run(now);
    expect(() =>
      db
        .prepare(
          `INSERT INTO project_org_configs (project_id, token_economy_mode, updated_at)
           VALUES ('p-50', 'invalid', ?)`,
        )
        .run(now),
    ).toThrow(/CHECK|UNIQUE|PRIMARY KEY/i);

    db.prepare(
      `INSERT INTO member_resident_sessions (id, project_id, member_id, last_active_at, created_at, updated_at)
       VALUES ('rs-50', 'p-50', 'm-50', ?, ?, ?)`,
    ).run(now, now, now);
    expect(() =>
      db
        .prepare(
          `INSERT INTO member_resident_sessions (id, project_id, member_id, last_active_at, created_at, updated_at)
           VALUES ('rs-50-dup', 'p-50', 'm-50', ?, ?, ?)`,
        )
        .run(now, now, now),
    ).toThrow(/UNIQUE/i);

    db.prepare(
      `INSERT INTO member_mind_checkpoints (id, project_id, member_id, resident_session_id, checkpoint_seq, summary_md, created_at)
       VALUES ('cp-50', 'p-50', 'm-50', 'rs-50', 1, 'summary', ?)`,
    ).run(now);

    db.prepare("DELETE FROM member_resident_sessions WHERE id = 'rs-50'").run();
    expect(
      db.prepare("SELECT id FROM member_mind_checkpoints WHERE id = 'cp-50'").all(),
    ).toEqual([]);

    db.prepare("DELETE FROM projects WHERE id = 'p-50'").run();
    expect(
      db.prepare("SELECT project_id FROM project_org_configs WHERE project_id = 'p-50'").all(),
    ).toEqual([]);
  });

  it("upgrades an existing pre-039 DB preserving existing FKs and backfilling human members for users", () => {
    const tmp = makeTmp("gs-org-mig-upgrade-");
    const srcMigDir = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      "../src/db/migrations",
    );
    const preDir = path.join(tmp, "pre039");
    fs.mkdirSync(preDir, { recursive: true });
    for (const file of fs.readdirSync(srcMigDir).sort()) {
      if (!file.endsWith(".sql")) continue;
      if (Number(file.slice(0, 3)) < 39) {
        fs.copyFileSync(path.join(srcMigDir, file), path.join(preDir, file));
      }
    }

    const db = openDatabase(path.join(tmp, "data"));
    cleanups.push(() => db.close());

    runMigrations(db, { migrationDirs: [preDir] });

    const now = Date.now();
    db.prepare(
      `INSERT INTO role_profiles (
         id, slug, name, department, tier, system_prompt,
         skill_ids_json, default_agent_id, required_capabilities_json, default_workspace_mode, permissions_json
       ) VALUES ('role-producer-orchestrator', 'producer-orchestrator', '制作人', 'production', 'lead', '', '[]', 'antigravity', '[]', 'inherit', '{}')`,
    ).run();
    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at)
       VALUES ('u-owner', 'owner', '主创', 'admin', 'hash', 1, ?),
              ('u-artist', 'artist a', '主美小李', 'member', 'hash', 1, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO members (id, kind, display_name, role_profile_id, user_id, agent_override_json, is_active)
       VALUES ('m-owner', 'human', '制作人(我)', 'role-producer-orchestrator', 'u-owner', '{}', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-1', 'proj-1', '测试项目', 'web', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO project_members (id, project_id, member_id, enabled)
       VALUES ('pm-1', 'p-1', 'm-owner', 1)`,
    ).run();

    // Now run full migrations including 039+
    runMigrations(db, { migrationDirs: [srcMigDir] });

    const fkViolations = db.pragma("foreign_key_check") as unknown[];
    expect(fkViolations).toEqual([]);

    // Existing owner member kept intact
    const ownerMember = db
      .prepare("SELECT id, user_id FROM members WHERE user_id = 'u-owner' AND kind = 'human'")
      .all() as Array<{ id: string; user_id: string }>;
    expect(ownerMember).toEqual([{ id: "m-owner", user_id: "u-owner" }]);

    // Missing human member for u-artist backfilled automatically
    const artistMember = db
      .prepare("SELECT id, display_name, slug, kind FROM members WHERE user_id = 'u-artist'")
      .all() as Array<{ id: string; display_name: string; slug: string; kind: string }>;
    expect(artistMember).toHaveLength(1);
    expect(artistMember[0]!.display_name).toBe("主美小李");
    expect(artistMember[0]!.kind).toBe("human");
    expect(artistMember[0]!.slug).toBeTruthy();

    // Existing project_members FK still points to m-owner
    const pm = db
      .prepare("SELECT member_id FROM project_members WHERE id = 'pm-1'")
      .get() as { member_id: string };
    expect(pm.member_id).toBe("m-owner");

    // Existing non-blank project p-1 received explicit director bot, bot_profile, revision v1, and home thread
    const directorPm = db
      .prepare("SELECT member_id, org_role, permissions_json FROM project_members WHERE project_id = 'p-1' AND org_role = 'director'")
      .get() as { member_id: string; org_role: string; permissions_json: string } | undefined;
    expect(directorPm?.member_id).toBe("bot-director-p-1");
    expect(directorPm?.org_role).toBe("director");
    expect((JSON.parse(directorPm?.permissions_json ?? "{}") as Record<string, unknown>).create_group).toBe(true);

    const bp = db
      .prepare("SELECT behavior_profile, profile_version FROM bot_profiles WHERE member_id = 'bot-director-p-1'")
      .get() as { behavior_profile: string; profile_version: number } | undefined;
    expect(bp).toEqual({ behavior_profile: "coordinator", profile_version: 1 });

    const homeThread = db
      .prepare("SELECT kind, owner_member_id FROM org_threads WHERE project_id = 'p-1' AND kind = 'home'")
      .get() as { kind: string; owner_member_id: string } | undefined;
    expect(homeThread).toEqual({ kind: "home", owner_member_id: "bot-director-p-1" });

    // Running migrations again stays idempotent
    runMigrations(db, { migrationDirs: [srcMigDir] });
    expect(db.pragma("foreign_key_check")).toEqual([]);
    const phase3Tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'org_%'").all() as Array<{ name: string }>
    ).map((t) => t.name);
    expect(phase3Tables).toContain("org_member_automations");
    expect(phase3Tables).toContain("org_external_channel_bindings");
    expect(phase3Tables).toContain("org_bridge_tokens");
  });

  it("does NOT backfill a director bot onto starter-blank projects during upgrade", () => {
    const tmp = makeTmp("gs-org-mig-blank-");
    const srcMigDir = path.resolve(
      path.dirname(new URL(import.meta.url).pathname),
      "../src/db/migrations",
    );
    const preDir = path.join(tmp, "pre041");
    fs.mkdirSync(preDir, { recursive: true });
    for (const file of fs.readdirSync(srcMigDir).sort()) {
      if (!file.endsWith(".sql")) continue;
      if (Number(file.slice(0, 3)) < 41) {
        fs.copyFileSync(path.join(srcMigDir, file), path.join(preDir, file));
      }
    }

    const db = openDatabase(path.join(tmp, "data"));
    cleanups.push(() => db.close());
    runMigrations(db, { migrationDirs: [preDir] });

    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, settings_json, created_at, updated_at)
       VALUES ('p-blank', 'proj-blank', '空白项目', 'web', '{"org":{"appliedOrgTemplateSlug":"starter-blank","orgMode":"solo"}}', ?, ?)`,
    ).run(now, now);

    runMigrations(db, { migrationDirs: [srcMigDir] });
    expect(db.pragma("foreign_key_check")).toEqual([]);

    const directors = db
      .prepare("SELECT * FROM project_members WHERE project_id = 'p-blank' AND org_role = 'director'")
      .all();
    expect(directors).toHaveLength(0);
  });
});
