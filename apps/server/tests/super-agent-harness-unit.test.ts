import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  isUnitySafeParallelTicket,
  requiresUnityEditorExclusiveSerial,
} from "../src/scheduling/concurrency-policy.js";
import { WorkerActivityTracker } from "../src/scheduling/worker-activity-tracker.js";
import { runDeterministicPostGateAsync } from "../src/services/durable-execution-service.js";
import { EvolutionService } from "../src/services/evolution-service.js";
import { detectEngineType } from "../src/services/local-skill-scanner.js";
import { evaluateWikiAdmission } from "../src/services/project-knowledge-service.js";
import { ensureProjectLedgers } from "../src/services/project-ledger-service.js";
import { ProjectService } from "../src/services/project-service.js";
import { SkillService } from "../src/services/skill-service.js";
import { SuperAgentHarnessService } from "../src/services/super-agent-harness-service.js";
import { WorkflowService } from "../src/services/workflow-service.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "gs-harness-unit-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("Super Agent Harness Step 2: DB, Engine Detection, Ledgers, Protected Paths, Concurrency, Loop & Service (TDD)", () => {
  it("applies 026_super_agent_harness migration and detects Unity 6 layouts including 1-level subdirectories", () => {
    const dataDir = makeTempDir("gs-data-");
    const db = openDatabase(dataDir);
    runMigrations(db);

    const cols = db.prepare("PRAGMA table_info(scheduling_tickets)").all() as Array<{ name: string }>;
    const colNames = cols.map((c) => c.name);
    expect(colNames).toContain("intent_lane");
    expect(colNames).toContain("sprint_contract_json");
    expect(colNames).toContain("explore_plan_id");
    expect(colNames).toContain("hook_depth");

    const exploreTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='explore_plans'")
      .get();
    expect(exploreTable).toBeTruthy();
    db.close();

    // Root Unity via Assets + Packages/manifest.json
    const unityPkgDir = makeTempDir("unity-pkg-");
    fs.mkdirSync(path.join(unityPkgDir, "Assets"), { recursive: true });
    fs.mkdirSync(path.join(unityPkgDir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(unityPkgDir, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.render-pipelines.universal": "17.0.3" } }),
    );
    expect(detectEngineType(unityPkgDir)).toBe("unity");

    // 1-level nested Unity subdir (e.g. UnityClient/)
    const nestedUnityDir = makeTempDir("unity-nested-");
    fs.mkdirSync(path.join(nestedUnityDir, "UnityClient", "ProjectSettings"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(nestedUnityDir, "UnityClient", "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.0.10f1\n",
    );
    expect(detectEngineType(nestedUnityDir)).toBe("unity");
  });

  it("initializes non-empty structured cold-start ledgers with detected Unity version and constraints", () => {
    const projDir = makeTempDir("unity-ledger-");
    fs.mkdirSync(path.join(projDir, "Assets", "Scripts"), { recursive: true });
    fs.mkdirSync(path.join(projDir, "ProjectSettings"), { recursive: true });
    fs.writeFileSync(
      path.join(projDir, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.0.21f1\n",
    );

    ensureProjectLedgers(projDir, "CatPuzzle", "custom");

    const constraints = fs.readFileSync(
      path.join(projDir, "docs", "_ledger", "CONSTRAINTS.md"),
      "utf8",
    );
    const repoMap = fs.readFileSync(
      path.join(projDir, "docs", "_ledger", "REPO_MAP.md"),
      "utf8",
    );
    const digest = fs.readFileSync(
      path.join(projDir, "docs", "_ledger", "STATE_DIGEST.md"),
      "utf8",
    );

    expect(constraints).toContain("Unity");
    expect(repoMap).toContain("unity");
    expect(digest).toContain("unity");
    expect(digest).toContain("6000.0.21f1");
  });

  it("blocks modifications to gate.json protected_paths and ticket sprintContract protectedPaths", async () => {
    const repoDir = makeTempDir("gate-prot-");
    fs.mkdirSync(path.join(repoDir, "src", "core"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, "src", "ui"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "src", "core", "ball.ts"), "export const ball = 1;\n");
    fs.writeFileSync(path.join(repoDir, "src", "ui", "Home.tsx"), "export const Home = () => null;\n");
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        protected_paths: ["src/core/ball.ts"],
      }),
    );

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    git(repoDir, ["add", "-A"]);
    git(repoDir, ["commit", "-q", "-m", "init"]);
    const baseSha = git(repoDir, ["rev-parse", "HEAD"]);

    // Modify only non-protected file -> pass
    fs.writeFileSync(path.join(repoDir, "src", "ui", "Home.tsx"), "export const Home = () => 'ok';\n");
    const passReport = await runDeterministicPostGateAsync({
      workspaceRoot: repoDir,
      engineType: "web",
      jobStartedAt: Date.now() - 1000,
      jobCreatedAt: Date.now() - 2000,
      roleLabel: "frontend",
      deliverablesCount: 1,
      baseGitRef: baseSha,
    });
    expect(passReport.status).toBe("passed");
    expect(passReport.checks.find((c) => c.name === "gate:protected_paths")?.ok).toBe(true);

    // Modify protected file -> hard fail
    fs.writeFileSync(path.join(repoDir, "src", "core", "ball.ts"), "export const ball = 999;\n");
    const failReport = await runDeterministicPostGateAsync({
      workspaceRoot: repoDir,
      engineType: "web",
      jobStartedAt: Date.now() - 1000,
      jobCreatedAt: Date.now() - 2000,
      roleLabel: "frontend",
      deliverablesCount: 1,
      baseGitRef: baseSha,
      protectedPaths: ["src/ui/Home.tsx"],
    });
    expect(failReport.status).toBe("failed");
    const check = failReport.checks.find((c) => c.name === "gate:protected_paths");
    expect(check?.ok).toBe(false);
    expect(check?.severity).toBe("hard");
    expect(check?.detail).toContain("src/core/ball.ts");
  });

  it("splits Unity concurrency between read/pure-C#/concept art work and exclusive Scene/Prefab edits, and detects file edit thrash", () => {
    expect(
      isUnitySafeParallelTicket({
        title: "设计森系原画概念图",
        mandate: "先产出 3 张森林背景概念图，不改动 .unity 场景",
        roleLabel: "美术",
        taskType: "art_audio",
      }),
    ).toBe(true);
    expect(
      isUnitySafeParallelTicket({
        title: "编写 Pure Core 物理计算逻辑与 NUnit 单测",
        mandate: "修改 Assets/Scripts/Core/PhysicsCalc.cs，零 UnityEngine 耦合",
        roleLabel: "开发",
        taskType: "coding",
      }),
    ).toBe(true);
    expect(
      requiresUnityEditorExclusiveSerial({
        title: "调整主场景关卡 Prefab 与打包 APK",
        mandate: "更新 Assets/Scenes/Main.unity 与 LevelNode.prefab 并构建 Android APK",
        roleLabel: "开发",
        taskType: "integration",
      }),
    ).toBe(true);

    const tracker = new WorkerActivityTracker({ loopThreshold: 4 });
    tracker.start("tkt-thrash", 1000);
    let warnSeen = false;
    for (let i = 0; i < 4; i += 1) {
      tracker.onEvent(
        "tkt-thrash",
        {
          type: "tool_call",
          raw: {
            kind: "edit",
            title: "edit_file",
            rawInput: { path: "apps/web/src/App.tsx" },
          },
        },
        2000 + i * 1000,
      );
      const res = tracker.onEvent(
        "tkt-thrash",
        {
          type: "tool_call_update",
          raw: {
            kind: "execute",
            title: "npm run typecheck",
            status: "failed",
            rawOutput: `TS2322 error iteration ${i}`,
          },
        },
        2500 + i * 1000,
      );
      if (res.loopDetected?.kind === "file_edit_thrash") {
        warnSeen = true;
        expect(res.loopDetected.targetFile).toContain("App.tsx");
      }
    }
    expect(warnSeen).toBe(true);

    const stall = tracker.checkStallProgress("tkt-thrash", 45 * 60_000, 30 * 60_000);
    expect(stall?.kind).toBe("prolonged_no_progress");
  });

  it("manages hooks.json, dual-scope taste profile (<=15, wiki-isolated), explore plans, and Hashimoto proposals", () => {
    const dataDir = makeTempDir("gs-data-");
    const repoDir = makeTempDir("gs-repo-");
    const db = openDatabase(dataDir);
    runMigrations(db);
    const config = loadServerConfig({ dataDir, workspaceRoot: repoDir });
    const projectService = new ProjectService(db);
    const skillService = new SkillService(db);
    const workflowService = new WorkflowService(db);
    const evolutionService = new EvolutionService(db, {
      projectService,
      skillService,
      workflowService,
    });
    const project = projectService.createProject({
      slug: "demo-game",
      name: "DemoGame",
      engineType: "unity",
      settings: { starterWebDir: repoDir, localPath: repoDir },
    });
    db.prepare(
      `INSERT INTO project_dispatch_threads (project_id, orca_repo_path, updated_at, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(project.id, repoDir, Date.now(), Date.now());

    const harness = new SuperAgentHarnessService(db, {
      dataDir: config.dataDir,
      projectService,
      evolutionService,
    });

    // 1. Hooks CRUD & MAX_HOOK_CHAIN_DEPTH guard
    harness.upsertProjectHookRule(repoDir, {
      id: "auto-apk",
      name: "重大改动自动打包",
      trigger: "ticket_merged",
      condition: {
        taskTypes: ["coding", "frontend_ui"],
        excludeTitleRegex: "文档|打包",
        minChangedFiles: 1,
      },
      action: {
        type: "enqueue_ticket",
        taskType: "integration",
        title: "自动打包安卓 APK",
        roleLabel: "Release Engineer",
        mandate: "构建最新安卓安装包",
        dependsOnTriggerTicket: true,
      },
      enabled: true,
    });

    const matched = harness.evaluateTicketMergedHooks(
      repoDir,
      {
        id: "tkt-1",
        title: "重做首页布局",
        taskType: "frontend_ui",
        hookDepth: 0,
      },
      2,
    );
    expect(matched).toHaveLength(1);
    expect(matched[0]!.action.title).toBe("自动打包安卓 APK");

    // Depth >= 1 or integration task must never recurse
    expect(
      harness.evaluateTicketMergedHooks(
        repoDir,
        { id: "tkt-2", title: "自动打包安卓 APK", taskType: "integration", hookDepth: 1 },
        1,
      ),
    ).toHaveLength(0);

    // 2. Dual-scope Taste Profile cap (<= 15) & Wiki exclusion
    for (let i = 0; i < 15; i += 1) {
      harness.addTasteItem("studio", null, {
        category: "aesthetic",
        rule: `工作室规则 ${i}`,
      });
    }
    expect(() =>
      harness.addTasteItem("studio", null, {
        category: "aesthetic",
        rule: "超出上限第 16 条",
      }),
    ).toThrow(/15/);

    expect(
      evaluateWikiAdmission({
        relPath: ".gamestudio/taste-profile.md",
        title: "Taste",
        kind: "markdown",
      }).admitted,
    ).toBe(false);
    expect(
      evaluateWikiAdmission({
        relPath: ".gamestudio/plans/plan-1.md",
        title: "Plan",
        kind: "markdown",
      }).admitted,
    ).toBe(false);

    // 3. Explore Plan save to .gamestudio/plans
    const plan = harness.createOrUpdatePlan({
      projectId: project.id,
      lane: "L3_tech_explore",
      title: "核心战斗框架探索",
      summary: "讨论战斗状态机分离方案",
      goals: ["Pure Core 隔离"],
      nonGoals: ["不改存档格式"],
      tasks: [
        {
          key: "t1",
          title: "抽离战斗 Core",
          goal: "新建 CombatCore.ts",
          roleLabel: "Backend Engineer",
          taskType: "coding",
          executionGranularity: "ticket",
          targetFiles: ["src/core/combat.ts"],
          dependsOnKeys: [],
          acceptanceCriteria: ["单测全过"],
          selected: true,
        },
      ],
    });
    const savedPath = harness.savePlanArtifactToWorkspace(repoDir, plan.id);
    expect(savedPath).toBe(`.gamestudio/plans/${plan.id}.md`);
    expect(fs.existsSync(path.join(repoDir, savedPath!))).toBe(true);

    // 4. Hashimoto rework proposal -> approve -> materializes to .gamestudio/taste-profile.json & gate.json
    const prop = harness.analyzeTicketReworkAndPropose(project.id, {
      ticketId: "tkt-rework-1",
      title: "关卡地图重做",
      kind: "taste_profile",
      rule: "禁止使用 SVG 拼接代替生图 UI 资源",
      rationale: "盲审连续拦截 SVG 锯齿替身",
    });
    expect(prop).not.toBeNull();
    const approved = evolutionService.approveProposal(prop!.id);
    expect(approved.status).toBe("approved");
    expect(harness.getTasteProfile("project", repoDir).items.some((x) => x.rule.includes("SVG"))).toBe(true);

    const gateProp = harness.analyzeTicketReworkAndPropose(project.id, {
      ticketId: "tkt-rework-2",
      title: "背景更新",
      kind: "protected_path",
      protectedPath: "Assets/Prefabs/Ball.prefab",
      rationale: "改背景时意外触及球体预制体",
    });
    expect(gateProp).not.toBeNull();
    const approvedGate = evolutionService.approveProposal(gateProp!.id);
    expect(approvedGate.status).toBe("approved");
    const gateJson = JSON.parse(
      fs.readFileSync(path.join(repoDir, ".gamestudio", "gate.json"), "utf8"),
    ) as { protected_paths?: string[] };
    expect(gateJson.protected_paths).toContain("Assets/Prefabs/Ball.prefab");

    db.close();
  });

  it("heals dirty expanded explore_plans stuck at status=ready (3DBubbleShoter regression) via migration 034 and coexists with 032/033", () => {
    const dataDir = makeTempDir("gs-mig034-");
    const db = openDatabase(dataDir);
    runMigrations(db);
    const projectService = new ProjectService(db);
    const appliedMigrations = (
      db.prepare("SELECT name FROM schema_migrations").all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(appliedMigrations).toContain("032_performance_indexes.sql");
    expect(appliedMigrations).toContain("033_worker_stream_attachments.sql");
    expect(appliedMigrations).toContain("034_creative_report_workflow.sql");
    const idx032 = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_scheduling_effects_due_at'",
      )
      .get();
    expect(idx032).toBeTruthy();
    const wseCols = (
      db.prepare("PRAGMA table_info(worker_stream_entries)").all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(wseCols).toContain("attachments_json");
    const project = projectService.createProject({
      slug: "bubble-shooter-test",
      name: "3DBubbleShoter",
      engineType: "unity",
    });
    const harness = new SuperAgentHarnessService(db, {
      dataDir,
      projectService,
    });

    const now = Date.now();
    // 模拟线上脏状态：explore_plans.status='ready'，但 scheduling_tickets 已关联 explore_plan_id='plan-dirty'
    db.prepare(
      `INSERT INTO explore_plans (
         id, project_id, status, lane, title, summary, plan_json,
         expanded_ticket_ids_json, preview_html_path, created_at, updated_at
       ) VALUES (?, ?, 'ready', 'L3_visual_anchor', '四季长卷方案', '模拟脏状态', ?, '[]', NULL, ?, ?)`,
    ).run(
      "plan-dirty",
      project.id,
      JSON.stringify({
        id: "plan-dirty",
        projectId: project.id,
        status: "ready",
        lane: "L3_visual_anchor",
        title: "四季长卷方案",
        summary: "模拟脏状态",
        tasks: [],
        expandedTicketIds: [],
        createdAt: now,
        updatedAt: now,
      }),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, role_label, status, workspace_mode,
         explore_plan_id, created_at, updated_at
       ) VALUES ('tkt-linked-1', ?, '已展开工单', '执行目标', '策划', 'merged', 'serial_shared', 'plan-dirty', ?, ?)`,
    ).run(project.id, now, now);

    // 应用 034 迁移中的自愈 SQL
    const migrationSql = fs.readFileSync(
      path.resolve(
        __dirname,
        "../src/db/migrations/034_creative_report_workflow.sql",
      ),
      "utf8",
    );
    const healSql = migrationSql.slice(migrationSql.indexOf("UPDATE explore_plans"));
    db.exec(healSql);

    const row = db
      .prepare("SELECT status, expanded_ticket_ids_json FROM explore_plans WHERE id = 'plan-dirty'")
      .get() as { status: string; expanded_ticket_ids_json: string };
    expect(row.status).toBe("expanded");
    expect(JSON.parse(row.expanded_ticket_ids_json)).toEqual(["tkt-linked-1"]);

    expect(harness.getActivePlanForProject(project.id)).toBeNull();
    expect(() => harness.assertPlanNotExpanded("plan-dirty")).toThrowError(/不可重复转换/);
    expect(() =>
      harness.createOrUpdatePlan({
        id: "plan-dirty",
        projectId: project.id,
        title: "尝试复活",
        status: "ready",
      }),
    ).toThrowError(/不可重复转换/);

    db.close();
  });
});
