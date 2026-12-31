import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSanitizedSubprocessEnv } from "../src/scheduling/acp-client.js";
import { parseWorkerRequestMergeArgs } from "../src/scheduling/mcp-gateway/arg-parsers.js";
import { recordWorkerTurnUsage } from "../src/scheduling/orchestrator/worker-runner.js";
import { WorkspaceManager } from "../src/scheduling/workspace/workspace-manager.js";
import { runProjectWorktreeSetupHooks } from "../src/scheduling/workspace/worktree-setup-hooks.js";
import { openDatabase, runMigrations } from "../src/db/database.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepoWithFiles(fileCount: number): string {
  const repo = makeTempDir("gs-track1-wt-repo-");
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test User"]);
  fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "demo-monorepo" }));
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(path.join(repo, "custom-extra"), { recursive: true });
  fs.writeFileSync(path.join(repo, "custom-extra", "keep-me.txt"), "present in full worktree");
  for (let i = 0; i < fileCount; i += 1) {
    const dir = path.join(repo, "src", `m${Math.floor(i / 50)}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `file-${i}.ts`), `export const v${i} = ${i};\n`);
  }
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "initial commit"]);
  return repo;
}

function createTestDb(dataDir: string) {
  const dbPath = path.join(dataDir, "studio.db");
  const db = openDatabase(dbPath);
  runMigrations(db);
  return db;
}

function seedProjectAndTicket(
  db: ReturnType<typeof createTestDb>,
  projectId: string,
  ticketId: string,
  _localPath: string,
  missionId?: string,
) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(projectId, `slug-${projectId}`, "Track1Repo", "web", now, now);
  if (missionId) {
    const memberId = `mem-${projectId}`;
    db.prepare(
      `INSERT INTO supervisor_missions (
         id, project_id, owner_member_id, title, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'in_progress', ?, ?)`,
    ).run(missionId, projectId, memberId, "用量回写任务", now, now);
  }
  db.prepare(
    `INSERT INTO orca_worker_jobs (
       id, project_id, task_title, role_label, agent_id, model_id,
       worktree_mode, spec_md, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ticketId,
    projectId,
    "标准全量工作树验证",
    "程序",
    "codex",
    "gpt-5",
    "isolated_worktree",
    "测试标准全量工作树与钩子",
    "running",
    now,
    now,
  );
  db.prepare(
    `INSERT INTO scheduling_tickets (
       id, project_id, title, mandate, status, mission_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ticketId,
    projectId,
    "标准全量工作树验证",
    "测试标准全量工作树与钩子",
    "running",
    missionId ?? null,
    now,
    now,
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Track 1 Worktree full checkout, generic setup hooks, env isolation, MCP hints, and usage writeback", () => {
  it("defaults >500-file repos to standard full git worktree with zero sparse checkout whitelist", async () => {
    const repo = initGitRepoWithFiles(605);
    const dataDir = makeTempDir("gs-track1-wt-data-");
    const db = createTestDb(dataDir);
    try {
      seedProjectAndTicket(db, "proj-full-wt", "tkt-full-wt", repo);
      const manager = new WorkspaceManager({
        db,
        dataDir,
        minFreeDiskGbOverride: 0,
      });

      const lease = await manager.prepareWorkspace({
        projectId: "proj-full-wt",
        projectRoot: repo,
        ticketId: "tkt-full-wt",
        requestedMode: "full_worktree",
      });

      expect(lease.mode).toBe("full_worktree");
      expect(lease.fullCheckoutReason).toBe("default_full_worktree");
      expect(fs.existsSync(path.join(lease.rootPath, "custom-extra", "keep-me.txt"))).toBe(true);
      expect(fs.existsSync(path.join(lease.rootPath, "src", "m12", "file-604.ts"))).toBe(true);
      let coreSparse = "";
      try {
        coreSparse = git(lease.rootPath, ["config", "--get", "core.sparseCheckout"]);
      } catch {
        coreSparse = "";
      }
      expect(coreSparse).not.toBe("true");
    } finally {
      db.close();
    }
  });

  it("runs generic .gamestudio setup hooks (sh, mjs, prepare.json) respecting setupPolicy run/skip/inherit", async () => {
    const repo = initGitRepoWithFiles(10);
    const wt = makeTempDir("gs-track1-setup-wt-");
    const gsDir = path.join(repo, ".gamestudio");
    fs.mkdirSync(gsDir, { recursive: true });
    fs.writeFileSync(
      path.join(gsDir, "worktree-setup.sh"),
      '#!/bin/sh\necho "sh:$STUDIO_PORT:$GAMESTUDIO_PORT" > .setup-sh.out\n',
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(gsDir, "worktree-setup.mjs"),
      'import fs from "node:fs"; fs.writeFileSync(".setup-mjs.out", `mjs:${process.env.STUDIO_PORT ?? ""}:${process.env.GAMESTUDIO_PORT ?? ""}`);\n',
    );
    fs.writeFileSync(
      path.join(gsDir, "worktree-prepare.json"),
      JSON.stringify({
        commands: [
          {
            command: `${process.execPath} -e "require('node:fs').writeFileSync('.setup-json.out', 'json-ok')"`,
          },
        ],
      }),
    );

    const prevStudioPort = process.env.STUDIO_PORT;
    const prevGsPort = process.env.GAMESTUDIO_PORT;
    process.env.STUDIO_PORT = "3900";
    process.env.GAMESTUDIO_PORT = "3901";
    try {
      const skipped = await runProjectWorktreeSetupHooks({
        projectRoot: repo,
        worktreePath: wt,
        setupPolicy: "skip",
      });
      expect(skipped.skipped).toBe(true);
      expect(skipped.hooksExecuted).toEqual([]);
      expect(fs.existsSync(path.join(wt, ".setup-sh.out"))).toBe(false);

      const inheritedSkip = await runProjectWorktreeSetupHooks({
        projectRoot: repo,
        worktreePath: wt,
        setupPolicy: "inherit",
        policyDefault: "skip",
      });
      expect(inheritedSkip.skipped).toBe(true);

      const ran = await runProjectWorktreeSetupHooks({
        projectRoot: repo,
        worktreePath: wt,
        setupPolicy: "run",
        policyDefault: "skip",
      });
      expect(ran.ran).toBe(true);
      expect(ran.hooksExecuted).toContain(".gamestudio/worktree-setup.sh");
      expect(ran.hooksExecuted).toContain(".gamestudio/worktree-setup.mjs");
      expect(ran.hooksExecuted.some((h) => h.includes("worktree-prepare.json"))).toBe(true);
      expect(fs.readFileSync(path.join(wt, ".setup-sh.out"), "utf8").trim()).toBe("sh::");
      expect(fs.readFileSync(path.join(wt, ".setup-mjs.out"), "utf8").trim()).toBe("mjs::");
      expect(fs.readFileSync(path.join(wt, ".setup-json.out"), "utf8").trim()).toBe("json-ok");
    } finally {
      if (prevStudioPort === undefined) delete process.env.STUDIO_PORT;
      else process.env.STUDIO_PORT = prevStudioPort;
      if (prevGsPort === undefined) delete process.env.GAMESTUDIO_PORT;
      else process.env.GAMESTUDIO_PORT = prevGsPort;
    }
  });

  it("strips host port and secret env vars in buildSanitizedSubprocessEnv", () => {
    const clean = buildSanitizedSubprocessEnv({
      PATH: "/usr/bin",
      STUDIO_PORT: "3900",
      GAMESTUDIO_PORT: "3900",
      STUDIO_HOST: "127.0.0.1",
      STUDIO_LOCAL_AUTO_AUTH: "1",
      STUDIO_LOCAL_AUTH_DIR: "/secret/dir",
      STUDIO_ADMIN_PASSWORD: "pw",
      STUDIO_TOKEN_SECRET: "tok",
    });
    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.STUDIO_PORT).toBeUndefined();
    expect(clean.GAMESTUDIO_PORT).toBeUndefined();
    expect(clean.STUDIO_HOST).toBeUndefined();
    expect(clean.STUDIO_LOCAL_AUTO_AUTH).toBeUndefined();
    expect(clean.STUDIO_LOCAL_AUTH_DIR).toBeUndefined();
    expect(clean.STUDIO_ADMIN_PASSWORD).toBeUndefined();
    expect(clean.STUDIO_TOKEN_SECRET).toBeUndefined();
  });

  it("names required subfields in worker_request_merge validation errors", () => {
    expect(() => parseWorkerRequestMergeArgs({})).toThrow(/decisions\[\]\.\{title, decision\}/);
    expect(() => parseWorkerRequestMergeArgs({})).toThrow(/technicalChoices\[\]\.\{topic, chosen, rationale\}/);
    const schemaSrc = fs.readFileSync(
      path.resolve(process.cwd(), "apps/server/src/scheduling/mcp-gateway/tool-schemas.ts"),
      "utf8",
    );
    expect(schemaSrc).toContain("technicalChoices");
    expect(schemaSrc).toContain("topic");
    expect(schemaSrc).toContain("decisions");
  });

  it("writes real ACP usage to orca_worker_jobs and supervisor_missions and marks acp_unreported when null", () => {
    const dataDir = makeTempDir("gs-track1-usage-");
    const db = createTestDb(dataDir);
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      seedProjectAndTicket(db, "proj-usage", "tkt-unreported", dataDir, "mis-unreported");
      recordWorkerTurnUsage(
        { deps: { db } } as unknown as Parameters<typeof recordWorkerTurnUsage>[0],
        { id: "tkt-unreported", projectId: "proj-usage", missionId: "mis-unreported" },
        null,
        "start_or_grace",
      );
      const tktRow = db
        .prepare("SELECT latest_report_json FROM scheduling_tickets WHERE id = ?")
        .get("tkt-unreported") as { latest_report_json: string };
      expect(JSON.parse(tktRow.latest_report_json)).toMatchObject({
        usageReported: false,
        usageSource: "acp_unreported",
      });

      seedProjectAndTicket(db, "proj-usage-2", "tkt-real", dataDir, "mis-real");
      recordWorkerTurnUsage(
        { deps: { db } } as unknown as Parameters<typeof recordWorkerTurnUsage>[0],
        { id: "tkt-real", projectId: "proj-usage-2", missionId: "mis-real" },
        {
          inputTokens: 1200,
          cachedInputTokens: 300,
          outputTokens: 450,
          totalTokens: 1950,
          costUsd: 0.0125,
          usageSource: "provider_actual",
        },
        "deliver_input",
      );
      const jobRow = db
        .prepare(
          "SELECT input_tokens, cached_tokens, output_tokens, cost_usd FROM orca_worker_jobs WHERE id = ?",
        )
        .get("tkt-real") as {
        input_tokens: number;
        cached_tokens: number;
        output_tokens: number;
        cost_usd: number;
      };
      expect(jobRow).toEqual({
        input_tokens: 1200,
        cached_tokens: 300,
        output_tokens: 450,
        cost_usd: 0.0125,
      });

      const missionRow = db
        .prepare(
          "SELECT total_worker_tokens, total_cached_tokens, total_cost_usd FROM supervisor_missions WHERE id = ?",
        )
        .get("mis-real") as {
        total_worker_tokens: number;
        total_cached_tokens: number;
        total_cost_usd: number;
      };
      expect(missionRow.total_worker_tokens).toBe(1950);
      expect(missionRow.total_cached_tokens).toBe(300);
      expect(missionRow.total_cost_usd).toBeCloseTo(0.0125, 6);
      expect(infoSpy.mock.calls.some((c) => String(c[0]).includes("usage_unreported"))).toBe(true);
      expect(infoSpy.mock.calls.some((c) => String(c[0]).includes("usage_recorded"))).toBe(true);
    } finally {
      infoSpy.mockRestore();
      db.close();
    }
  });
});
