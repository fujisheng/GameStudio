import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Skill } from "@gamestudio/protocol";
import { buildServer, detectSourceAheadOfDist } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { countPendingMigrations, openDatabase, runMigrations } from "../src/db/database.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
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

async function startTestServer() {
  const dataDir = createTempDir("gs-cap-vis-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "cap-vis-password-123",
    STUDIO_TOKEN_SECRET: "cap-vis-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${address}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "cap-vis-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, httpBase: address, cookie };
}

describe("Capability visibility, local ACP sync, and stale-dist/migration detection", () => {
  it("1. GET /api/skills without projectId returns both built-in studio packs (including game design P0) AND visible project-scoped skills", async () => {
    const { httpBase, cookie } = await startTestServer();

    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "frost-td-vis",
        name: "FrostTD",
        engineType: "custom",
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Create a project-scoped skill (simulating synced or custom project capability)
    const createSkillRes = await fetch(`${httpBase}/api/skills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "level-tuning-agent",
        scope: "project",
        projectId: project.id,
        name: "关卡数值调优助手",
        description: "针对本项目关卡曲线进行调优",
        category: "design",
        contentMd: "# 关卡数值调优助手\n\n支持批量波次平衡。",
      }),
    });
    expect(createSkillRes.status).toBe(201);

    // Frontend store calls GET /api/skills with NO projectId query param
    const globalListRes = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    expect(globalListRes.status).toBe(200);
    const globalJson = (await globalListRes.json()) as { skills: Skill[] };
    const slugs = globalJson.skills.map((s) => s.slug);

    // Built-in P0 game design + asset + QA packs must be present
    expect(slugs).toContain("gs-game-brief-and-gdd");
    expect(slugs).toContain("gs-gameplay-systems-and-balance");
    expect(slugs).toContain("gs-product-research-and-ref-contract");
    expect(slugs).toContain("gs-web-game-ui-and-anti-slop");
    expect(slugs).toContain("gs-web-asset-pipeline-starter");
    expect(slugs).toContain("gs-game-qa-blind-review-and-gate");

    // Project-scoped skill MUST ALSO be returned by GET /api/skills so AppShell & ProjectCapabilitiesView display it
    const projSkill = globalJson.skills.find(
      (s) => s.slug === "level-tuning-agent" && s.scope === "project",
    );
    expect(projSkill).toBeDefined();
    expect(projSkill!.projectId).toBe(project.id);

    // Custom engine compatibility for gs-gameplay-systems-and-balance
    const balancePack = globalJson.skills.find(
      (s) => s.slug === "gs-gameplay-systems-and-balance",
    );
    expect(balancePack?.engines).toContain("custom");

    // Scoped GET /api/skills?projectId=<other> still isolates private skills
    const projBRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "other-game-vis",
        name: "OtherGame",
        engineType: "web",
      }),
    });
    expect(projBRes.status).toBe(201);
    const { project: projectB } = (await projBRes.json()) as {
      project: { id: string };
    };
    const scopedBRes = await fetch(`${httpBase}/api/skills?projectId=${projectB.id}`, {
      headers: { Cookie: cookie },
    });
    expect(scopedBRes.status).toBe(200);
    const scopedBJson = (await scopedBRes.json()) as { skills: Skill[] };
    expect(
      scopedBJson.skills.some((s) => s.slug === "level-tuning-agent"),
    ).toBe(false);
    expect(
      scopedBJson.skills.some((s) => s.slug === "gs-game-brief-and-gdd"),
    ).toBe(true);

    // Global GET /api/skills/readiness also covers project-scoped skills
    const readinessRes = await fetch(`${httpBase}/api/skills/readiness`, {
      headers: { Cookie: cookie },
    });
    expect(readinessRes.status).toBe(200);
    const readinessJson = (await readinessRes.json()) as {
      items: Array<{ skillId: string; slug: string }>;
    };
    expect(
      readinessJson.items.some((r) => r.skillId === projSkill!.id),
    ).toBe(true);
  });

  it("2. POST /api/projects/:id/sync-local-skills falls back to local workspace scan in ACP mode when zero runners are online", async () => {
    const { httpBase, cookie } = await startTestServer();

    const workspace = createTempDir("gs-acp-local-skills-");

    // Create project bound via ACP localPath (orca_repo_path), with NO runner bindings
    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "LocalAcpGame",
        idea: "Local ACP game with .agents/skills",
        engineType: "unity",
        localPath: workspace,
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Add a new local skill AFTER project creation (real-world "同步 .agents/skills" workflow)
    const skillDir = path.join(workspace, ".agents", "skills", "custom-game-loop");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      [
        "---",
        "name: 自定义核心循环设计",
        "description: 专为本地游戏项目定制的核心循环与数值设计规范。",
        "category: design",
        "engines: [unity, web]",
        "task_types: [design]",
        "---",
        "",
        "# 自定义核心循环设计",
        "",
        "输出 30 秒核心循环图与关键数值表。",
      ].join("\n"),
      "utf8",
    );

    // Sync local skills without any connected runner
    const syncRes = await fetch(
      `${httpBase}/api/projects/${project.id}/sync-local-skills`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      runnerId: string;
      createdCount: number;
      skills: Skill[];
      inspection: { discoveredSkills: Array<{ slug: string }> };
    };
    expect(syncJson.runnerId).toBe("local-acp");
    expect(syncJson.createdCount).toBe(1);
    expect(syncJson.inspection.discoveredSkills.map((s) => s.slug)).toContain(
      "custom-game-loop",
    );

    // Immediately visible in GET /api/skills (which refreshCatalog calls!)
    const afterRes = await fetch(`${httpBase}/api/skills`, {
      headers: { Cookie: cookie },
    });
    const afterJson = (await afterRes.json()) as { skills: Skill[] };
    expect(
      afterJson.skills.some(
        (s) => s.slug === "custom-game-loop" && s.projectId === project.id,
      ),
    ).toBe(true);
  });

  it("3. countPendingMigrations detects new SQL migrations in src/db/migrations even when dist/db/migrations only has older files", () => {
    const dataDir = createTempDir("gs-mig-drift-data-");
    const fakeDistMigrations = createTempDir("gs-mig-dist-");
    const fakeSrcMigrations = createTempDir("gs-mig-src-");

    fs.writeFileSync(
      path.join(fakeDistMigrations, "001_init.sql"),
      "CREATE TABLE t_demo (id TEXT PRIMARY KEY);",
      "utf8",
    );
    fs.writeFileSync(
      path.join(fakeSrcMigrations, "001_init.sql"),
      "CREATE TABLE t_demo (id TEXT PRIMARY KEY);",
      "utf8",
    );
    fs.writeFileSync(
      path.join(fakeSrcMigrations, "002_new_pack.sql"),
      "ALTER TABLE t_demo ADD COLUMN extra TEXT;",
      "utf8",
    );

    const db = openDatabase(dataDir);
    try {
      // Simulate server having applied only dist's 001_init.sql earlier
      runMigrations(db, { migrationDirs: [fakeDistMigrations] });
      expect(countPendingMigrations(db, { migrationDirs: [fakeDistMigrations] })).toBe(0);

      // When checking union of dist + src migration dirs, 002_new_pack.sql MUST be detected as pending!
      expect(
        countPendingMigrations(db, {
          migrationDirs: [fakeDistMigrations, fakeSrcMigrations],
        }),
      ).toBe(1);
    } finally {
      db.close();
    }
  });

  it("4. detectSourceAheadOfDist flags server/web drift when src files are newer than compiled dist", () => {
    const root = createTempDir("gs-dist-drift-");
    const serverSrc = path.join(root, "apps", "server", "src");
    const webSrc = path.join(root, "apps", "web", "src");
    const webDist = path.join(root, "apps", "web", "dist");
    fs.mkdirSync(serverSrc, { recursive: true });
    fs.mkdirSync(webSrc, { recursive: true });
    fs.mkdirSync(webDist, { recursive: true });

    const oldTime = new Date(Date.now() - 60_000);
    const newTime = new Date(Date.now());

    const webMeta = path.join(webDist, "build-meta.json");
    fs.writeFileSync(webMeta, JSON.stringify({ buildId: "old-build" }), "utf8");
    fs.utimesSync(webMeta, oldTime, oldTime);

    const serverFile = path.join(serverSrc, "seed-presets.ts");
    fs.writeFileSync(serverFile, "export const x = 1;", "utf8");
    fs.utimesSync(serverFile, newTime, newTime);

    const webFile = path.join(webSrc, "App.tsx");
    fs.writeFileSync(webFile, "export const App = () => null;", "utf8");
    fs.utimesSync(webFile, newTime, newTime);

    const drift = detectSourceAheadOfDist({
      loadedServerMtimeMs: oldTime.getTime(),
      serverSrcDirs: [serverSrc],
      webSrcDir: webSrc,
      webDistDir: webDist,
    });
    expect(drift.serverSourceAhead).toBe(true);
    expect(drift.webSourceAhead).toBe(true);
  });
});
