import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  type BotDriver,
  type BotDriverTurnRequest,
  type BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { sanitizeWorkItemDescriptionMd } from "../src/org/work-item-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 8000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class RecordingBotDriver implements BotDriver {
  readonly driverName = "recording-track1-bot";
  turns: Array<{ memberId: string; turnId: string; prompt: string }> = [];
  nextReply = "已完成核验并推进待审阅，真实改动 1 个文件且门禁通过。请查看任务交付报告了解详情。";

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({
      memberId: req.memberId,
      turnId: req.turnId,
      prompt: req.prompt,
    });
    return {
      outputText: this.nextReply,
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-standard",
      modelTier: req.modelTier,
      inputTokens: 80,
      cachedInputTokens: 10,
      outputTokens: 40,
      totalTokens: 120,
      estimatedCostUsd: 0.002,
      usageSource: "provider_actual",
      warmSessionReused: false,
    };
  }
}

describe("Track 1 Director ticket_result threading, read-only evidence, mission sync, outcome flags, and structured logs", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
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

  async function bootMonorepoServer() {
    const dataDir = makeTmp("gs-track1-dir-data-");
    const repoDir = makeTmp("gs-track1-dir-repo-");
    fs.mkdirSync(path.join(repoDir, "apps", "server"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, "apps", "web"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "package.json"), JSON.stringify({ name: "non-game-monorepo" }));
    fs.writeFileSync(path.join(repoDir, "README.md"), "# monorepo\n");
    git(repoDir, ["init", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@example.com"]);
    git(repoDir, ["config", "user.name", "Test User"]);
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "init"]);

    const featureBranch = "ticket/tkt-ev-1";
    git(repoDir, ["checkout", "-b", featureBranch]);
    fs.writeFileSync(path.join(repoDir, "apps", "server", "fix.ts"), "export const fixed = true;\n");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-m", "fix: track1 evidence"]);
    const branchSha = git(repoDir, ["rev-parse", "HEAD"]);
    git(repoDir, ["checkout", "main"]);
    git(repoDir, ["merge", "--no-ff", featureBranch, "-m", "Merge ticket tkt-ev-1"]);
    const mergeSha = git(repoDir, ["rev-parse", "HEAD"]);

    const botDriver = new RecordingBotDriver();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "track1-password-123",
      STUDIO_TOKEN_SECRET: "track1-director-secret-0123456789",
    });
    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      botDriver,
    });
    await server.app.ready();
    cleanups.push(() => server.close());

    const loginRes = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "track1-password-123" },
    });
    const rawCookie = loginRes.headers["set-cookie"];
    const firstCookie = Array.isArray(rawCookie)
      ? (rawCookie[0] ?? "")
      : typeof rawCookie === "string"
        ? rawCookie
        : "";
    const cookie = firstCookie.split(";")[0] ?? "";

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "NonGameMonorepo",
        idea: "非游戏 Monorepo 项目",
        localPath: repoDir,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };
    return { server, botDriver, cookie, projectId: project.id, repoDir, branchSha, mergeSha };
  }

  it("strips internal omsg- IDs from work item descriptions", () => {
    const cleaned = sanitizeWorkItemDescriptionMd(
      "修复登录互踢问题\n来源消息: omsg-abcdef123456\n（参见 omsg-998877665544）",
    );
    expect(cleaned).not.toContain("omsg-");
    expect(cleaned).toContain("修复登录互踢问题");
  });

  it("wakes director on ticket_result with non-null threadId, injects real Git/gate evidence & concise rules, posts reply to origin thread, syncs mission on reviewing/done, marks non-game outcome_card preview=false, and emits redacted 401/bot-turn logs", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { server, botDriver, projectId, branchSha, mergeSha } = await bootMonorepoServer();
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const originThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName,
    );
    const mission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      originThreadId: originThread.id,
      ownerMemberId: director.memberId,
      title: "Track 1 终态汇报与同步验证",
    });

    // Create a WorkItem linked to the mission & origin thread
    const wi = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "修复服务端 401 与汇报",
        descriptionMd: "需要修复并核验\nomsg-leak12345678",
        doneMeans: "单测通过",
        itemType: "bug",
        ownerMemberId: director.memberId,
        originThreadId: originThread.id,
        missionId: mission.id,
      },
      { memberId: director.memberId, isBot: true },
    );
    expect(wi.descriptionMd).not.toContain("omsg-");

    // Seed a merged ticket with real Git SHAs + gate report
    const { ticketId } = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      itemId: wi.id,
      title: "修复会话修剪",
      mandate: "修复本机桌面会话互踢",
      ownerMemberId: director.memberId,
      missionId: mission.id,
    });
    const now = Date.now();
    const gateJson = JSON.stringify({
      status: "pass",
      checks: [
        { name: "typecheck", ok: true },
        { name: "vitest", ok: true },
      ],
    });
    server.db
      .prepare(
        `UPDATE scheduling_tickets
         SET status = 'merged', branch_name = ?, merge_commit_sha = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run("ticket/tkt-ev-1", mergeSha, now, ticketId);
    server.db
      .prepare(
        `UPDATE orca_worker_jobs
         SET status = 'done', gate_status = 'pass', gate_report_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ?`,
      )
      .run(gateJson, now, now, ticketId);

    // 1. Read-only gateway exposes real Git + gate evidence
    const gateway = (
      server.ctx.botTurnRunner as unknown as {
        readGateway: {
          readTicketStatus: (p: string, t: string) => Record<string, unknown>;
          readTaskReport: (p: string, t: string) => Record<string, unknown>;
        };
      }
    ).readGateway;
    const ticketStatus = gateway.readTicketStatus(projectId, ticketId);
    expect((ticketStatus.gitEvidence as { totalFiles: number }).totalFiles).toBe(1);
    expect((ticketStatus.gateEvidence as { status: string }).status).toBe("pass");
    const taskReport = gateway.readTaskReport(projectId, ticketId);
    expect((taskReport.gitEvidence as { totalFiles: number }).totalFiles).toBe(1);
    expect((taskReport.gateEvidence as { status: string }).status).toBe("pass");

    // 2. Non-game monorepo outcome_card sets isGamePreviewProject/canPreview/hasPreview = false
    const ticketObj = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    server.schedulingOrchestrator.recordTicketCompletionAndMaybeSynthesizeOutcome(
      projectId,
      ticketObj,
      {
        title: "修复会话修剪已完成",
        detailMd: `主干提交 ${mergeSha} 分支提交 ${branchSha}`,
        outcomeCardMd: `主干合入提交 \`${mergeSha.slice(0, 12)}\`（来源分支提交 \`${branchSha.slice(0, 12)}\`）`,
        payloadExtra: {
          mergeCommitSha: mergeSha,
          branchCommitSha: branchSha,
        },
      },
    );
    const outcomeRow = server.db
      .prepare(
        `SELECT payload_json FROM dispatch_messages
         WHERE project_id = ? AND kind = 'outcome_card'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(projectId) as { payload_json: string } | undefined;
    expect(outcomeRow).toBeDefined();
    const outcomePayload = JSON.parse(outcomeRow!.payload_json) as Record<string, unknown>;
    expect(outcomePayload.isGamePreviewProject).toBe(false);
    expect(outcomePayload.canPreview).toBe(false);
    expect(outcomePayload.hasPreview).toBe(false);
    expect(outcomePayload.mergeCommitSha).toBe(mergeSha);
    expect(outcomePayload.branchCommitSha).toBe(branchSha);

    // 3. ticket_result wake passes non-null threadId, injects evidence + concise rules, and posts reply to origin thread
    server.ctx.botTurnRunner.onTicketResultForBot(ticketId);
    await waitUntil(() => botDriver.turns.length >= 1, 8000, "ticket_result bot turn");
    const lastTurnPrompt = botDriver.turns[0]!.prompt;
    expect(lastTurnPrompt).toContain("真实代码改动与自动化门禁核验");
    expect(lastTurnPrompt).toContain("apps/server/fix.ts");
    expect(lastTurnPrompt).toContain("3–5 行精炼自然中文结论");

    await waitUntil(
      () => {
        const msgs = server.ctx.orgMessageBus.listThreadMessages(
          projectId,
          originThread.id,
          { memberId: director.memberId, isBot: true },
          50,
        ).messages;
        return msgs.some((m) => m.bodyMd.includes("已完成核验并推进待审阅"));
      },
      8000,
      "auto-posted director reply in origin thread",
    );

    const queuedTurn = server.db
      .prepare(
        `SELECT thread_id FROM bot_turns WHERE project_id = ? AND trigger_kind = 'ticket_result' ORDER BY created_at DESC LIMIT 1`,
      )
      .get(projectId) as { thread_id: string | null };
    expect(queuedTurn.thread_id).toBe(originThread.id);

    // 4. Mission operational status syncs out of in_progress when WorkItem moves to reviewing
    server.db
      .prepare(
        `UPDATE work_items SET lifecycle_stage = 'reviewing', updated_at = ? WHERE id = ?`,
      )
      .run(Date.now(), wi.id);
    const syncedMission = server.ctx.botTurnRunner
      .getMissionService()
      .syncMissionOperationalStatus(projectId, mission.id, { hasRunningBotTurn: false });
    expect(syncedMission?.status).toBe("completed");

    // 5. Unauthenticated request logs structured 401 without secret plaintext
    const unauthRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/task-reports?sessionToken=top-secret-query-token-xyz`,
    });
    expect(unauthRes.statusCode).toBe(401);

    const allLogs = [...infoSpy.mock.calls, ...warnSpy.mock.calls]
      .map((args) => args.map(String).join(" "))
      .join("\n");
    expect(allLogs).toContain("[gamestudio]");
    expect(allLogs).toContain("bot.turn");
    expect(allLogs).toContain("401");
    expect(allLogs).not.toContain("top-secret-query-token-xyz");
    expect(allLogs).not.toContain("track1-password-123");
  });
});
