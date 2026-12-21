import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { StudioPluginService } from "../src/services/studio-plugin-service.js";
import { loadBuiltinBrowserManifest } from "../src/plugins/browser/manifest.js";
import {
  LEGACY_BROWSER_PLUGIN_ID,
  migrateLegacyBrowserPluginDataDir,
} from "../src/plugins/browser/data-migration.js";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../src/db/migrations");
const MIGRATION_037_FILE = path.join(
  MIGRATIONS_DIR,
  "037_rename_builtin_browser_plugin.sql",
);

const tempDirs: string[] = [];

function createTempDir(prefix = "gs-browser-mig-"): string {
  const baseTmp = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Migration 037 & Server Builtin Browser Data Directory Migration", () => {
  it("migrates legacy gs.ego-browser plugin and project_plugin_configs to gs.browser without FK cascade data loss", () => {
    const dataDir = createTempDir("gs-mig037-");
    const pre037Dir = createTempDir("gs-mig037-sql-");
    const allSql = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql") && f < "037_")
      .sort();
    for (const file of allSql) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(pre037Dir, file));
    }

    const db = openDatabase(dataDir);
    try {
      runMigrations(db, { migrationDirs: [pre037Dir] });
      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES ('proj-mig-1', 'proj-mig-1', 'Migration Test', '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      ).run(now, now);

      const legacyConfig = JSON.stringify({
        defaultUrl: "http://localhost:5173",
        defaultViewport: "tablet",
      });
      const legacyManifest = JSON.stringify({
        id: LEGACY_BROWSER_PLUGIN_ID,
        name: "Legacy Browser",
        version: "2.1.0",
        kind: "tool",
        source: "local",
      });
      db.prepare(
        `INSERT INTO studio_plugins (id, manifest_json, source, kind, installed, enabled, config_json, installed_at, created_at, updated_at)
         VALUES (?, ?, 'local', 'tool', 1, 0, ?, ?, ?, ?)`,
      ).run(LEGACY_BROWSER_PLUGIN_ID, legacyManifest, legacyConfig, now - 5000, now - 10000, now - 1000);

      db.prepare(
        `INSERT INTO project_plugin_configs (project_id, plugin_id, config_json, updated_at)
         VALUES ('proj-mig-1', ?, '{"pinned":true}', ?)`,
      ).run(LEGACY_BROWSER_PLUGIN_ID, now - 2000);

      // Run full migrations including 037 with foreign_keys = ON
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
      runMigrations(db, { migrationDirs: [MIGRATIONS_DIR] });

      const oldPlugin = db
        .prepare("SELECT * FROM studio_plugins WHERE id = ?")
        .get(LEGACY_BROWSER_PLUGIN_ID);
      const newPlugin = db
        .prepare("SELECT * FROM studio_plugins WHERE id = ?")
        .get(BUILTIN_BROWSER_PLUGIN_ID) as
        | {
            id: string;
            manifest_json: string;
            installed: number;
            enabled: number;
            config_json: string;
            installed_at: number;
            created_at: number;
            updated_at: number;
          }
        | undefined;
      expect(oldPlugin).toBeUndefined();
      expect(newPlugin).toBeDefined();
      expect(newPlugin!.installed).toBe(1);
      expect(newPlugin!.enabled).toBe(0);
      expect(newPlugin!.config_json).toBe(legacyConfig);
      expect(newPlugin!.installed_at).toBe(now - 5000);
      expect(newPlugin!.created_at).toBe(now - 10000);
      expect(newPlugin!.updated_at).toBe(now - 1000);
      expect((JSON.parse(newPlugin!.manifest_json) as { id: string }).id).toBe(
        BUILTIN_BROWSER_PLUGIN_ID,
      );

      const oldProjectCfg = db
        .prepare("SELECT * FROM project_plugin_configs WHERE plugin_id = ?")
        .get(LEGACY_BROWSER_PLUGIN_ID);
      const newProjectCfg = db
        .prepare("SELECT * FROM project_plugin_configs WHERE plugin_id = ?")
        .get(BUILTIN_BROWSER_PLUGIN_ID) as
        | { project_id: string; plugin_id: string; config_json: string }
        | undefined;
      expect(oldProjectCfg).toBeUndefined();
      expect(newProjectCfg).toEqual({
        project_id: "proj-mig-1",
        plugin_id: BUILTIN_BROWSER_PLUGIN_ID,
        config_json: '{"pinned":true}',
        updated_at: now - 2000,
      });

      expect(db.pragma("foreign_key_check")).toEqual([]);

      // Re-running migration SQL directly when both rows exist is idempotent
      const migSql = fs.readFileSync(MIGRATION_037_FILE, "utf8");
      db.prepare(
        `INSERT INTO studio_plugins (id, manifest_json, source, kind, installed, enabled, config_json, installed_at, created_at, updated_at)
         VALUES (?, ?, 'local', 'tool', 1, 1, '{}', ?, ?, ?)`,
      ).run(LEGACY_BROWSER_PLUGIN_ID, legacyManifest, now, now, now);
      db.exec(migSql);
      expect(
        db.prepare("SELECT * FROM studio_plugins WHERE id = ?").get(LEGACY_BROWSER_PLUGIN_ID),
      ).toBeUndefined();
      expect(
        (
          db.prepare("SELECT enabled FROM studio_plugins WHERE id = ?").get(
            BUILTIN_BROWSER_PLUGIN_ID,
          ) as { enabled: number }
        ).enabled,
      ).toBe(0);

      // syncPluginManifests refreshes manifest while preserving enabled=0 and custom config
      const pluginService = new StudioPluginService(db);
      pluginService.syncPluginManifests([loadBuiltinBrowserManifest()]);
      const synced = pluginService.getPlugin(BUILTIN_BROWSER_PLUGIN_ID);
      expect(synced?.enabled).toBe(false);
      expect(synced?.config).toEqual({
        defaultUrl: "http://localhost:5173",
        defaultViewport: "tablet",
      });
      expect(synced?.manifest.id).toBe(BUILTIN_BROWSER_PLUGIN_ID);
      expect(synced?.manifest.name).toBe("内置浏览器");
    } finally {
      db.close();
    }
  });

  it("runs migration 037 cleanly on a fresh database with no legacy row", () => {
    const dataDir = createTempDir("gs-mig037-fresh-");
    const db = openDatabase(dataDir);
    try {
      runMigrations(db, { migrationDirs: [MIGRATIONS_DIR] });
      expect(db.pragma("foreign_key_check")).toEqual([]);
      const migSql = fs.readFileSync(MIGRATION_037_FILE, "utf8");
      expect(() => db.exec(migSql)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it("migrates legacy server plugin data directory preserving runtime, profile, and screenshots", () => {
    const dataDir = createTempDir("gs-srv-datadir-");
    const legacyDir = path.join(dataDir, "plugins", LEGACY_BROWSER_PLUGIN_ID);
    const targetDir = path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID);
    fs.mkdirSync(path.join(legacyDir, "runtime"), { recursive: true });
    fs.mkdirSync(path.join(legacyDir, "profiles", "default"), { recursive: true });
    fs.mkdirSync(path.join(legacyDir, "screenshots"), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "runtime", "bin"), "chrome-bin");
    fs.writeFileSync(path.join(legacyDir, "profiles", "default", "Cookies"), "cookie-db");
    fs.writeFileSync(path.join(legacyDir, "screenshots", "shot.png"), "png-data");

    const first = migrateLegacyBrowserPluginDataDir(dataDir);
    expect(first).toEqual({
      migrated: true,
      method: "rename",
      from: legacyDir,
      to: targetDir,
    });
    expect(fs.existsSync(legacyDir)).toBe(false);
    expect(fs.readFileSync(path.join(targetDir, "runtime", "bin"), "utf8")).toBe("chrome-bin");
    expect(fs.readFileSync(path.join(targetDir, "profiles", "default", "Cookies"), "utf8")).toBe("cookie-db");
    expect(fs.readFileSync(path.join(targetDir, "screenshots", "shot.png"), "utf8")).toBe("png-data");

    // Idempotent second run
    const second = migrateLegacyBrowserPluginDataDir(dataDir);
    expect(second.migrated).toBe(false);
    expect(second.reason).toBe("legacy_missing");
  });

  it("skips when target data dir is non-empty, replaces empty target, and falls back on EXDEV", () => {
    // Non-empty target skipped
    const skipDir = createTempDir("gs-srv-skip-");
    const skipLegacy = path.join(skipDir, "plugins", LEGACY_BROWSER_PLUGIN_ID);
    const skipTarget = path.join(skipDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID);
    fs.mkdirSync(skipLegacy, { recursive: true });
    fs.mkdirSync(skipTarget, { recursive: true });
    fs.writeFileSync(path.join(skipLegacy, "old.txt"), "old");
    fs.writeFileSync(path.join(skipTarget, "new.txt"), "new");
    const skipRes = migrateLegacyBrowserPluginDataDir(skipDir);
    expect(skipRes).toEqual({
      migrated: false,
      reason: "target_exists",
      from: skipLegacy,
      to: skipTarget,
    });
    expect(fs.readFileSync(path.join(skipTarget, "new.txt"), "utf8")).toBe("new");

    // Empty target replaced
    const emptyDir = createTempDir("gs-srv-empty-");
    const emptyLegacy = path.join(emptyDir, "plugins", LEGACY_BROWSER_PLUGIN_ID);
    const emptyTarget = path.join(emptyDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID);
    fs.mkdirSync(emptyLegacy, { recursive: true });
    fs.mkdirSync(emptyTarget, { recursive: true });
    fs.writeFileSync(path.join(emptyLegacy, "keep.txt"), "kept");
    const emptyRes = migrateLegacyBrowserPluginDataDir(emptyDir);
    expect(emptyRes.migrated).toBe(true);
    expect(fs.readFileSync(path.join(emptyTarget, "keep.txt"), "utf8")).toBe("kept");
    expect(fs.existsSync(emptyLegacy)).toBe(false);

    // EXDEV fallback copy + remove
    const exdevDir = createTempDir("gs-srv-exdev-");
    const exdevLegacy = path.join(exdevDir, "plugins", LEGACY_BROWSER_PLUGIN_ID);
    const exdevTarget = path.join(exdevDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID);
    fs.mkdirSync(path.join(exdevLegacy, "profiles", "default"), { recursive: true });
    fs.writeFileSync(path.join(exdevLegacy, "profiles", "default", "Cookies"), "exdev-cookie");
    const exdevRes = migrateLegacyBrowserPluginDataDir(exdevDir, {
      renameSync: () => {
        const err = new Error("EXDEV: cross-device link not permitted") as NodeJS.ErrnoException;
        err.code = "EXDEV";
        throw err;
      },
    });
    expect(exdevRes).toEqual({
      migrated: true,
      method: "copy",
      from: exdevLegacy,
      to: exdevTarget,
    });
    expect(fs.existsSync(exdevLegacy)).toBe(false);
    expect(
      fs.readFileSync(path.join(exdevTarget, "profiles", "default", "Cookies"), "utf8"),
    ).toBe("exdev-cookie");
  });
});
