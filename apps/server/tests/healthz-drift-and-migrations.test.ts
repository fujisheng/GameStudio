import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  countPendingMigrations,
  openDatabase,
  resolveMigrationDirsForMode,
  runMigrations,
} from "../src/db/database.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("/healthz drift split & runtime migration isolation (TDD)", () => {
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

  it("runMigrations runtime mode uses dist/db/migrations exclusively without executing unbuilt src/db/migrations SQL", () => {
    const tmp = makeTmp("gs-mig-iso-");
    const distMig = path.join(tmp, "dist", "db", "migrations");
    const srcMig = path.join(tmp, "src", "db", "migrations");
    fs.mkdirSync(distMig, { recursive: true });
    fs.mkdirSync(srcMig, { recursive: true });

    fs.writeFileSync(
      path.join(distMig, "001_base.sql"),
      "CREATE TABLE t_base (id INTEGER PRIMARY KEY);\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(srcMig, "001_base.sql"),
      "CREATE TABLE t_base (id INTEGER PRIMARY KEY);\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(srcMig, "002_unbuilt_feature.sql"),
      "CREATE TABLE t_unbuilt (id INTEGER PRIMARY KEY);\n",
      "utf8",
    );

    const runtimeDirs = resolveMigrationDirsForMode("runtime", [distMig, srcMig]);
    expect(runtimeDirs).toEqual([distMig]);

    const driftDirs = resolveMigrationDirsForMode("drift_check", [distMig, srcMig]);
    expect(driftDirs).toEqual([distMig, srcMig]);

    const db = openDatabase(path.join(tmp, "data"));
    cleanups.push(() => db.close());

    runMigrations(db, { migrationDirs: runtimeDirs });
    // Only 001_base.sql ran; unbuilt 002_unbuilt_feature.sql was NOT prematurely executed!
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 't_%'")
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual(["t_base"]);

    // Drift check STILL reports 1 pending unbuilt migration!
    expect(countPendingMigrations(db, { migrationDirs: driftDirs })).toBe(1);
  });

  it("/healthz exposes granular drift flags (serverSourceAhead, serverDistStale, webSourceAhead, webDistChanged, webBuiltAt, serverRuntimeMode)", async () => {
    const tmp = makeTmp("gs-hz-split-");
    const webDistDir = path.join(tmp, "web-dist");
    fs.mkdirSync(webDistDir, { recursive: true });
    const builtAt = "2026-12-20T03:30:00.000Z";
    fs.writeFileSync(
      path.join(webDistDir, "build-meta.json"),
      JSON.stringify({ buildId: "build-alpha-1", appVersion: "0.4.18", builtAt }),
      "utf8",
    );
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<html></html>", "utf8");

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmp, "data"),
        STUDIO_WEB_DIST_DIR: webDistDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "hz-split-secret-0123456789abcdef",
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    cleanups.push(() => server.close());

    const res = await server.app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.webBuildId).toBe("build-alpha-1");
    expect(body.webBuiltAt).toBe(builtAt);
    expect(body.webBuiltAtMs).toBe(Date.parse(builtAt));
    expect(typeof body.serverSourceAhead).toBe("boolean");
    expect(typeof body.serverDistStale).toBe("boolean");
    expect(typeof body.webSourceAhead).toBe("boolean");
    expect(typeof body.webDistChanged).toBe("boolean");
    expect(["repo_dev", "bundled_desktop", "standalone"]).toContain(body.serverRuntimeMode);
  });
});
