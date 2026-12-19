import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Skill } from "@gamestudio/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  captureGitBaseline,
  rollbackWorkspaceToBaseline,
  runDeterministicPostGate,
} from "../src/services/durable-execution-service.js";
import { buildKnowledgeIndexMarkdown } from "../src/services/project-knowledge-service.js";
import {
  materializeAndCompileProgressiveSkills,
  selectSkillsForCoordinator,
} from "../src/services/routing-and-skills-service.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-durable-test-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

async function setupServer(fakeDriver: FakeAcpDriver) {
  const dataDir = createTempDir("gs-durable-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "durable-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: fakeDriver,
  });
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "test-password-123" }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, dataDir, httpBase, cookie };
}

function initGitWorkspace(dir: string) {
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@gamestudio.local"], {
    cwd: dir,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.name", "Test"], {
    cwd: dir,
    stdio: "ignore",
  });
  fs.writeFileSync(path.join(dir, "README.md"), "# DurableGame\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
}

describe("GameStudio Self-Hosted ACP: Recovery, Ledgers, Tiering, Gate & Evolution", () => {
  it("1. reconciles interrupted running assignments and recovers crashed tickets cleanly", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "重启后已续跑完成",
      });
    };

    const { server, httpBase, cookie } = await setupServer(fakeDriver);

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "CrashRecoverGame",
        idea: "做一个冒险小游戏",
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Simulate a running ticket + assignment left behind after a process crash
    const now = Date.now() - 5000;
    const crashedTicketId = "tkt-crashed-1";
    const crashedAsgId = "asg-crashed-1";
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
          id, project_id, title, mandate, role_label, workspace_mode, status,
          active_assignment_id, provider_id, depends_on_json, created_at, updated_at
        ) VALUES (?, ?, '恢复崩溃工单', '继续完成战斗模块', '技术', 'serial_shared', 'running', ?, 'antigravity', '[]', ?, ?)`,
      )
      .run(crashedTicketId, project.id, crashedAsgId, now, now);

    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
          id, ticket_id, attempt_no, role, provider_id, driver_session_id, status, started_at, created_at
        ) VALUES (?, ?, 1, 'worker', 'antigravity', 'dead-session-1', 'running', ?, ?)`,
      )
      .run(crashedAsgId, crashedTicketId, now, now);

    const recoverRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/recover`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(recoverRes.status).toBe(200);
    const recJson = (await recoverRes.json()) as { recovered: boolean };
    expect(recJson.recovered).toBe(true);

    const oldAsg = server.db
      .prepare("SELECT status FROM scheduling_assignments WHERE id = ?")
      .get(crashedAsgId) as { status: string };
    expect(oldAsg.status).toBe("interrupted");

    await vi.waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${project.id}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const t = json.tickets.find((item) => item.id === crashedTicketId);
      expect(t?.status).toBe("merged");
    }, { timeout: 5000 });

    const assignments = server.schedulingOrchestrator.engine.listAssignments(crashedTicketId);
    expect(assignments).toHaveLength(2);
    expect(assignments[0]!.status).toBe("interrupted");
    expect(assignments[1]!.attemptNo).toBe(2);
  });

  it("2. captures Git baseline + restores clean tree on rollback, holds dependent tickets on failure, retries and unblocks downstream", async () => {
    const repoDir = createTempDir("durable-git-repo-");
    initGitWorkspace(repoDir);

    const baseline = captureGitBaseline(repoDir);
    expect(baseline.isGitRepo).toBe(true);
    expect(baseline.baseGitRef).toMatch(/^[0-9a-f]{40}$/);

    fs.writeFileSync(path.join(repoDir, "README.md"), "DIRTY_CONTENT", "utf8");
    const rolledBack = rollbackWorkspaceToBaseline(repoDir, baseline.baseGitRef);
    expect(rolledBack.ok).toBe(true);
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe(
      "# DurableGame\n",
    );

    const fakeDriver = new FakeAcpDriver();
    let phase = 1;
    let ticket1Id = "";
    let ticket2Id = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-dep-1";
      const r1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "实现核心连击玩法",
            mandate: "创建 src/combo.js 实现连击",
            roleLabel: "技术",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      ticket1Id = r1.results[0]!.ticketId!;

      const r2 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-2`,
            title: "QA 回归验收",
            mandate: "验证连击玩法无报错",
            roleLabel: "QA",
            workspaceMode: "serial_shared",
            dependsOn: [ticket1Id],
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      ticket2Id = r2.results[0]!.ticketId!;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      if (ticketId === ticket1Id && phase === 1) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "failed",
          summary: "TypeError in combo calculation",
        });
      } else {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "修复并验证完成",
        });
      }
    };

    const { httpBase, cookie } = await setupServer(fakeDriver);

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "GitRetryGame",
        idea: "初始化",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    await fetch(`${httpBase}/api/projects/${project.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "开发连击功能并做QA" }),
    });

    await vi.waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${project.id}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      const json = (await res.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const t1 = json.tickets.find((t) => t.id === ticket1Id);
      const t2 = json.tickets.find((t) => t.id === ticket2Id);
      expect(t1?.status).toBe("failed");
      expect(t2?.status).toBe("waiting_deps");
    }, { timeout: 5000 });

    // Dependent QA ticket must not launch before ticket1 succeeds
    expect(fakeDriver.workerSessions.some((s) => s.ticketId === ticket2Id)).toBe(
      false,
    );

    phase = 2;
    const retryRes = await fetch(
      `${httpBase}/api/projects/${project.id}/scheduling/tickets/${ticket1Id}/retry`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(retryRes.status).toBe(200);

    await vi.waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${project.id}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      const json = (await res.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const t1 = json.tickets.find((t) => t.id === ticket1Id);
      const t2 = json.tickets.find((t) => t.id === ticket2Id);
      expect(t1?.status).toBe("merged");
      expect(t2?.status).toBe("merged");
    }, { timeout: 5000 });
  });

  it("3. maintains 3 ledgers, filters superseded/archived docs from active index, and preserves constraints in rolling compaction", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie } = await setupServer(fakeDriver);

    const workspace = createTempDir("ledger-kb-");
    fs.mkdirSync(path.join(workspace, "docs", "design"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs", "archive"), { recursive: true });
    fs.writeFileSync(
      path.join(workspace, "docs", "design", "old-v1.md"),
      "---\nstatus: superseded\n---\n# 旧版策划案 v1\n过时规则。",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs", "design", "current-v2.md"),
      "---\nstatus: canonical\n---\n# 现行策划案 v2\n最新核心玩法。",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs", "archive", "legacy.md"),
      "# 归档文档\n已归档。",
      "utf8",
    );

    const activeIndex = buildKnowledgeIndexMarkdown(workspace);
    expect(activeIndex).toContain("docs/design/current-v2.md");
    expect(activeIndex).not.toContain("docs/design/old-v1.md");
    expect(activeIndex).not.toContain("docs/archive/legacy.md");
    expect(activeIndex).toContain("已自动过滤 2 份历史已替代/归档文档");

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "LongCycleGame",
        idea: "长周期",
        localPath: workspace,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    const statusPatch = await fetch(
      `${httpBase}/api/projects/${project.id}/knowledge/status`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          path: "docs/design/current-v2.md",
          status: "draft",
        }),
      },
    );
    expect(statusPatch.status).toBe(200);
    const updatedItem = (await statusPatch.json()) as {
      item: { docStatus: string };
    };
    expect(updatedItem.item.docStatus).toBe("draft");

    const baseTime = Date.now() - 100_000;
    for (let i = 0; i < 10; i += 1) {
      server.db
        .prepare(
          `INSERT INTO dispatch_messages (
            id, project_id, role, kind, content_md, payload_json, status, decision_choice, created_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `msg-h-${i}`,
          project.id,
          i === 1 ? "dispatcher" : i % 2 === 0 ? "user" : "dispatcher",
          i === 1 ? "decision_card" : "text",
          i === 1 ? "确认计分公式" : `历史对话轮次 #${i}`,
          i === 1 ? JSON.stringify({ title: "连击倍率上限" }) : "{}",
          i === 1 ? "resolved" : "sent",
          i === 1 ? "最高锁定为 5x 倍率" : null,
          baseTime + i * 1000,
          i === 1 ? baseTime + 1500 : null,
        );
    }

    const compactRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/compact`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
      },
    );
    expect(compactRes.status).toBe(200);
    const compacted = (await compactRes.json()) as {
      compaction: { seqNo: number; constraintsAdded: string[] };
    };
    expect(compacted.compaction.seqNo).toBe(1);
    expect(compacted.compaction.constraintsAdded[0]).toContain(
      "最高锁定为 5x 倍率",
    );

    const ledgersRes = await fetch(
      `${httpBase}/api/projects/${project.id}/knowledge/ledgers`,
      { headers: { Cookie: cookie } },
    );
    expect(ledgersRes.status).toBe(200);
    const ledgers = (await ledgersRes.json()) as {
      constraintsMd: string;
      repoMapMd: string;
      stateDigestMd: string;
    };
    expect(ledgers.constraintsMd).toContain("最高锁定为 5x 倍率");
    expect(ledgers.repoMapMd).toContain("REPO_MAP");
    expect(ledgers.stateDigestMd).toContain("已压缩轮数");
  });

  it("4. runs T0 fast path (/status), progressive L0/L1/L2 skill materialization, and health/metrics telemetry", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: triggerMatch?.[1] ?? "trg-skill-1",
            title: "完善战斗打击感",
            mandate: "优化战斗反馈并更新文档",
            roleLabel: "技术",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "打击感优化完成",
      });
    };

    const { httpBase, cookie } = await setupServer(fakeDriver);

    const workspace = createTempDir("fastpath-skills-");
    fs.writeFileSync(
      path.join(workspace, "index.html"),
      "<html><body></body></html>",
      "utf8",
    );

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "FastSkillGame",
        idea: "web game",
        localPath: workspace,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Create 23 project skills -> verify L0 Top-18 cap + L1/L2 materialization
    const longContent = "# 详细指南\n\n" + "核心规范条目详细说明。".repeat(80);
    const firstSkillRes = await fetch(`${httpBase}/api/skills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "web-combat-juice",
        scope: "project",
        projectId: project.id,
        name: "Web 战斗打击感",
        description: "web combat feel",
        contentMd: longContent,
        checklist: ["加入受击顿帧", "验证零报错"],
        expectedOutputs: ["docs/tech/combat-juice.md"],
        category: "engineering",
      }),
    });
    expect(firstSkillRes.status).toBe(201);

    for (let i = 0; i < 22; i += 1) {
      await fetch(`${httpBase}/api/skills`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          slug: `extra-skill-${String(i).padStart(2, "0")}`,
          scope: "project",
          projectId: project.id,
          name: `辅助技能 ${i}`,
          contentMd: `技能 ${i} 内容`,
        }),
      });
    }

    // 4a. T0 Fast-Path /status -> ZERO ACP coordinator LLM turns
    const fastStatusRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "/status" }),
      },
    );
    expect(fastStatusRes.status).toBe(202);
    expect(fakeDriver.coordinatorTurnCalls).toBe(0);

    // 4b. L0 Top-18 preselection & L1/L2 progressive skill materialization
    const stateRes = await fetch(`${httpBase}/api/projects/${project.id}/dispatch`, {
      headers: { Cookie: cookie },
    });
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as { skills: Skill[] };
    const { selected, totalActiveCount } = selectSkillsForCoordinator(
      stateJson.skills,
      "web",
      "web combat feel",
      18,
    );
    expect(selected).toHaveLength(18);
    expect(totalActiveCount).toBeGreaterThanOrEqual(23);
    expect(selected.some((s) => s.slug === "web-combat-juice")).toBe(true);

    const compiledMd = materializeAndCompileProgressiveSkills(selected, workspace);
    expect(compiledMd).toContain("详细规范全文（按需读取 L2）");
    expect(compiledMd).toContain(".gamestudio/skills/web-combat-juice/SKILL.md");
    expect(
      fs.existsSync(
        path.join(workspace, ".gamestudio", "skills", "web-combat-juice", "SKILL.md"),
      ),
    ).toBe(true);

    // 4c. Execute a real ACP ticket + verify /skills/health and /dispatch/metrics
    await fetch(`${httpBase}/api/projects/${project.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "给战斗加入打击感和受击反馈" }),
    });
    await vi.waitFor(async () => {
      const mRes = await fetch(
        `${httpBase}/api/projects/${project.id}/dispatch/metrics`,
        { headers: { Cookie: cookie } },
      );
      expect(mRes.status).toBe(200);
      const metrics = (await mRes.json()) as { doneJobs: number };
      expect(metrics.doneJobs).toBe(1);
    }, { timeout: 5000 });

    const healthRes = await fetch(
      `${httpBase}/api/skills/health?projectId=${project.id}`,
      { headers: { Cookie: cookie } },
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      items: Array<{ skill: { slug: string } }>;
    };
    expect(healthJson.items.some((i) => i.skill.slug === "web-combat-juice")).toBe(
      true,
    );
  });

  it("5. intercepts bad JSON and external CDN violations via 0-Token deterministic post-gate", () => {
    const workspace = createTempDir("post-gate-");
    fs.writeFileSync(
      path.join(workspace, "AGENTS.md"),
      "必须保持 index.html 离线自包含，不依赖外网 CDN。",
      "utf8",
    );
    fs.mkdirSync(path.join(workspace, "docs"), { recursive: true });
    fs.writeFileSync(
      path.join(workspace, "index.html"),
      '<html><body><script src="https://cdn.example.com/lib.js"></script></body></html>',
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs", "config.json"),
      "{ invalid-json",
      "utf8",
    );

    const now = Date.now();
    const failReport = runDeterministicPostGate({
      workspaceRoot: workspace,
      engineType: "web",
      jobStartedAt: now - 5000,
      jobCreatedAt: now - 5000,
      roleLabel: "技术",
      deliverablesCount: 2,
    });
    expect(failReport.status).toBe("failed");
    expect(
      failReport.checks.some((c) => !c.ok && c.name === "json:docs/config.json"),
    ).toBe(true);
    expect(
      failReport.checks.some(
        (c) => !c.ok && c.name === "web:self_contained_no_cdn",
      ),
    ).toBe(true);

    fs.writeFileSync(
      path.join(workspace, "index.html"),
      "<html><body><script>console.log('ok')</script></body></html>",
      "utf8",
    );
    fs.writeFileSync(
      path.join(workspace, "docs", "config.json"),
      '{"moves":30}',
      "utf8",
    );

    const passReport = runDeterministicPostGate({
      workspaceRoot: workspace,
      engineType: "web",
      jobStartedAt: now - 5000,
      jobCreatedAt: now - 5000,
      roleLabel: "技术",
      deliverablesCount: 2,
    });
    expect(passReport.status).toBe("passed");
    expect(passReport.checks.every((c) => c.ok)).toBe(true);
  });

  it("6. persists self-hosted ACP concurrency/merge settings and runs 5-kind controlled self-evolution with reject cooldown", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie } = await setupServer(fakeDriver);

    const patchSettingsRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        maxConcurrentWorkers: 4,
        mergeAutoL0: false,
        mergeStrategy: "squash",
      }),
    });
    expect(patchSettingsRes.status).toBe(200);
    const patchedSettings = (await patchSettingsRes.json()) as {
      settings: {
        maxConcurrentWorkers: number;
        mergeAutoL0: boolean;
        mergeStrategy: string;
      };
    };
    expect(patchedSettings.settings).toMatchObject({
      maxConcurrentWorkers: 4,
      mergeAutoL0: false,
      mergeStrategy: "squash",
    });

    const getSettingsRes = await fetch(`${httpBase}/api/studio/settings`, {
      headers: { Cookie: cookie },
    });
    expect(getSettingsRes.status).toBe(200);
    const gotSettings = (await getSettingsRes.json()) as {
      settings: Record<string, unknown>;
    };
    expect(gotSettings.settings.maxConcurrentWorkers).toBe(4);
    expect(gotSettings.settings.mergeAutoL0).toBe(false);
    expect(gotSettings.settings.mergeStrategy).toBe("squash");
    expect("fastRouterApiKey" in gotSettings.settings).toBe(false);
    expect("orcaEnvironment" in gotSettings.settings).toBe(false);

    const workspace = createTempDir("evo-workspace-");
    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "EvoGame",
        idea: "web",
        localPath: workspace,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
          id, project_id, dispatch_message_id, orca_environment, orca_run_id, orca_dispatch_id,
          task_title, role_label, agent_id, model_id, worktree_mode, skill_ids_json,
          spec_md, depends_on_job_ids_json, attempt_no, max_auto_heal_rounds,
          status, last_error, result_summary, created_at, updated_at, finished_at
        ) VALUES
        ('evo-job-dev', ?, NULL, 'local', NULL, 'd1', '碰撞修复', '技术', 'antigravity', NULL, 'serial_shared', '[]', 'spec', '[]', 2, 2, 'done', 'null hitbox', '补充边界判空处理', ?, ?, ?),
        ('evo-job-qa', ?, NULL, 'local', NULL, 'd2', '冒烟回归', 'QA', 'antigravity', NULL, 'serial_shared', '[]', 'spec', '[]', 1, 2, 'done', NULL, '全部冒烟用例通过', ?, ?, ?)`,
      )
      .run(
        project.id,
        now - 10_000,
        now - 5_000,
        now - 5_000,
        project.id,
        now - 4_000,
        now,
        now,
      );

    await fetch(`${httpBase}/api/skills`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "evo-winning-skill",
        scope: "project",
        projectId: project.id,
        name: "高胜率通用技巧",
        contentMd: "稳定有效的工程方法论",
      }),
    });
    server.db
      .prepare(
        "UPDATE skills SET usage_count = 3, success_count = 3 WHERE slug = 'evo-winning-skill'",
      )
      .run();

    const evoSvc = server.dispatcherService.getEvolutionService();
    const r1 = evoSvc.reflectOnTrigger({
      projectId: project.id,
      triggerKind: "human_steer",
      sourceJobId: "evo-job-dev",
      note: "严禁使用外部音频文件，全部音频必须用 Web Audio 合成",
    });
    const r2 = evoSvc.reflectOnTrigger({
      projectId: project.id,
      triggerKind: "auto_heal_success",
      sourceJobId: "evo-job-dev",
    });
    const r3 = evoSvc.reflectOnTrigger({
      projectId: project.id,
      triggerKind: "qa_fix_cycle",
      sourceJobId: "evo-job-qa",
    });
    const r4Res = await fetch(
      `${httpBase}/api/projects/${project.id}/evolution/reflect`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ triggerKind: "milestone" }),
      },
    );
    expect(r4Res.status).toBe(200);
    const r4 = ((await r4Res.json()) as { proposals: Array<{ id: string }> })
      .proposals;

    const allDrafts = [...r1, ...r2, ...r3];
    expect(allDrafts.length + r4.length).toBeGreaterThanOrEqual(5);

    const listRes = await fetch(
      `${httpBase}/api/evolution/proposals?projectId=${project.id}&status=draft`,
      { headers: { Cookie: cookie } },
    );
    const { proposals } = (await listRes.json()) as {
      proposals: Array<{
        id: string;
        proposalKind: string;
        slug: string;
        verificationStatus: string;
      }>;
    };

    const kinds = new Set(proposals.map((p) => p.proposalKind));
    expect(kinds.has("constraint")).toBe(true);
    expect(kinds.has("project_skill")).toBe(true);
    expect(kinds.has("tool_script")).toBe(true);
    expect(kinds.has("workflow_template")).toBe(true);
    expect(kinds.has("studio_skill")).toBe(true);

    const toolDraft = proposals.find((p) => p.proposalKind === "tool_script")!;
    expect(toolDraft.verificationStatus).toBe("passed");

    for (const prop of proposals) {
      const appRes = await fetch(
        `${httpBase}/api/evolution/proposals/${prop.id}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: "{}",
        },
      );
      expect(appRes.status).toBe(200);
    }

    const constraintsMd = fs.readFileSync(
      path.join(workspace, "docs", "_ledger", "CONSTRAINTS.md"),
      "utf8",
    );
    expect(constraintsMd).toContain("Web Audio 合成");
    expect(
      fs.existsSync(path.join(workspace, "tools", `${toolDraft.slug}.cjs`)),
    ).toBe(true);

    const studioSkills = server.db
      .prepare("SELECT slug FROM skills WHERE scope = 'studio'")
      .all() as Array<{ slug: string }>;
    expect(studioSkills.some((s) => s.slug === "evo-winning-skill")).toBe(true);

    const wfCount = (
      server.db
        .prepare("SELECT COUNT(*) AS c FROM workflow_templates WHERE project_id = ?")
        .get(project.id) as { c: number }
    ).c;
    expect(wfCount).toBeGreaterThanOrEqual(1);

    const rejectCandidates = evoSvc.reflectOnTrigger({
      projectId: project.id,
      triggerKind: "human_steer",
      note: "临时的单次拒绝测试规则",
    });
    expect(rejectCandidates.length).toBe(1);
    const rejRes = await fetch(
      `${httpBase}/api/evolution/proposals/${rejectCandidates[0]!.id}/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ reason: "不需要" }),
      },
    );
    expect(rejRes.status).toBe(200);

    const duplicateAfterReject = evoSvc.reflectOnTrigger({
      projectId: project.id,
      triggerKind: "human_steer",
      note: "临时的单次拒绝测试规则",
    });
    expect(duplicateAfterReject.length).toBe(0);
  });
});
