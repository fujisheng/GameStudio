import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("External Git merge auto-reconciliation & decision card dismissal (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServerAndRepo(slug: string) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, `gs-ext-merge-${slug}-`));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "src", "base.ts"), "export const base = 1;\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: `ext-merge-secret-${slug}-0123456789`,
      }),
      { runtimeDriver: new FakeAcpDriver() },
    );
    server.schedulingOrchestrator.effects.pause();
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const now = Date.now();
    const projectId = `proj-${slug}`;
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, description, engine_type, priority, status, default_workspace_mode, base_branch, git_remote, artifact_retention_days, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, '', 'web', 50, 'active', 'git_worktree', 'main', 'origin', 30, '{}', ?, ?)`,
      )
      .run(projectId, slug, `Proj-${slug}`, now, now);
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (project_id, orca_environment, orca_repo_path, status, created_at, updated_at)
         VALUES (?, 'local', ?, 'needs_you', ?, ?)`,
      )
      .run(projectId, repoDir, now, now);

    return { server, repoDir, projectId, now };
  }

  async function seedMergeBlockedTicketWithCard(
    ctx: Awaited<ReturnType<typeof setupServerAndRepo>>,
    slug: string,
    fileName: string,
  ) {
    const { server, repoDir, projectId, now } = ctx;
    const routed = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      { kind: "accept", triggerId: `trg-${slug}`, title: `Feature ${slug}`, mandate: `Add ${fileName}` },
    ]);
    const ticketId = routed[0]!.ticketId!;
    const wt = await server.schedulingOrchestrator.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId,
      slug,
      targetBranch: "main",
    });
    fs.writeFileSync(path.join(wt.worktreePath, "src", fileName), `export const v = '${slug}';\n`, "utf8");
    git(wt.worktreePath, ["add", "."]);
    git(wt.worktreePath, ["commit", "-q", "-m", `feat(${ticketId}): add ${fileName}`]);

    server.schedulingOrchestrator.engine.assignWorkspace(ticketId, {
      workspaceMode: "isolated_worktree",
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      baseGitRef: wt.baseCommitSha,
      targetBranch: "main",
    });
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merge_blocked', retained_reason = 'conflict', updated_at = ? WHERE id = ?")
      .run(now, ticketId);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, last_error, created_at, updated_at)
         VALUES (?, ?, ?, 'needs_human', 'L2', 'no_ff', 0, 'conflict', ?, ?)`,
      )
      .run(`mq-${slug}`, projectId, ticketId, now, now);
    const msgId = `msg-dec-${slug}`;
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'decision_card', 'Merge conflict', ?, 'pending_decision', ?)`,
      )
      .run(
        msgId,
        projectId,
        JSON.stringify({
          ticketId,
          mergeQueueDecision: true,
          options: [
            { id: "resolve_with_guidance", label: "按补充指引唤醒继续解决并自动合入" },
            { id: "approve_merge", label: "升档重试自动合入主干并清理 Worktree" },
            { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
            { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
          ],
        }),
        now,
      );
    return { ticketId, wt, msgId };
  }

  it("auto-detects external git merge into main, dismisses pending decision card, cleans worktree, and wakes dependent ticket", async () => {
    const ctx = await setupServerAndRepo("ancestor");
    const { server, repoDir, projectId } = ctx;
    const { ticketId, wt, msgId } = await seedMergeBlockedTicketWithCard(ctx, "anc", "anc.ts");

    // Add a downstream ticket depending on ticketId
    const depRouted = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-dep",
        title: "Downstream task",
        mandate: "Run after anc",
        dependsOn: [ticketId],
      },
    ]);
    const depTicketId = depRouted[0]!.ticketId!;
    expect(server.schedulingOrchestrator.engine.getTicket(depTicketId)!.status).toBe("waiting_deps");

    // User externally merges the branch into main in their own terminal!
    git(repoDir, ["merge", "--no-ff", "-m", "external merge", wt.branchName]);

    const reconciledIds = await server.schedulingOrchestrator.reconcileProjectExternalMerges(projectId);
    expect(reconciledIds).toContain(ticketId);

    // Ticket & merge queue are now cleanly merged
    expect(server.schedulingOrchestrator.engine.getTicket(ticketId)!.status).toBe("merged");
    const mq = server.db
      .prepare("SELECT status FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(ticketId) as { status: string };
    expect(mq.status).toBe("merged");

    // Pending decision card automatically disappeared (superseded)!
    const card = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
      .get(msgId) as { status: string };
    expect(card.status).toBe("superseded");

    // Leftover worktree was cleaned up
    expect(fs.existsSync(wt.worktreePath)).toBe(false);

    // Downstream dependent ticket woke up!
    expect(server.schedulingOrchestrator.engine.getTicket(depTicketId)!.status).toBe("queued");
  });

  it("auto-detects external squash/cherry-pick merge via patch equivalence (git cherry)", async () => {
    const ctx = await setupServerAndRepo("squash");
    const { server, repoDir, projectId } = ctx;
    const { ticketId, wt, msgId } = await seedMergeBlockedTicketWithCard(ctx, "sq", "sq.ts");

    // User externally squash-merges into main (not an ancestor SHA, but patch-equivalent!)
    git(repoDir, ["merge", "--squash", wt.branchName]);
    git(repoDir, ["commit", "-q", "-m", "manual squash of feature sq"]);

    const reconciledIds = await server.schedulingOrchestrator.reconcileProjectExternalMerges(projectId);
    expect(reconciledIds).toContain(ticketId);
    expect(server.schedulingOrchestrator.engine.getTicket(ticketId)!.status).toBe("merged");
    const card = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
      .get(msgId) as { status: string };
    expect(card.status).toBe("superseded");
  });

  it("auto-reconciles when user externally merged with ticketId in commit message AND deleted worktree/branch", async () => {
    const ctx = await setupServerAndRepo("deleted");
    const { server, repoDir, projectId } = ctx;
    const { ticketId, wt, msgId } = await seedMergeBlockedTicketWithCard(ctx, "del", "del.ts");

    // User merges externally, commits with ticketId, and deletes worktree + branch!
    git(repoDir, ["merge", "--no-ff", "-m", `Merge ticket ${ticketId}: external`, wt.branchName]);
    git(repoDir, ["worktree", "remove", "--force", wt.worktreePath]);
    git(repoDir, ["branch", "-D", wt.branchName]);

    // Clicking approve (or running reconcile) MUST recognize external merge instead of looping environment_blocked!
    const item = await server.schedulingOrchestrator.approveTicketMerge(projectId, ticketId);
    expect(item.status).toBe("merged");
    expect(server.schedulingOrchestrator.engine.getTicket(ticketId)!.status).toBe("merged");
    const card = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
      .get(msgId) as { status: string };
    expect(card.status).toBe("superseded");
  });

  it("supports explicit reconcile_external_merge choice on decision card even when worktree is gone without ticketId in git log", async () => {
    const ctx = await setupServerAndRepo("manual-confirm");
    const { server, repoDir, projectId } = ctx;
    const { ticketId, wt, msgId } = await seedMergeBlockedTicketWithCard(ctx, "man", "man.ts");

    // User manually copied code + deleted worktree without referencing ticketId in git log
    git(repoDir, ["worktree", "remove", "--force", wt.worktreePath]);
    git(repoDir, ["branch", "-D", wt.branchName]);

    await server.schedulingOrchestrator.resolveDecision(projectId, msgId, {
      choice: "我已在外部合入主干（核销卡片并清理）",
    });

    expect(server.schedulingOrchestrator.engine.getTicket(ticketId)!.status).toBe("merged");
    const mq = server.db
      .prepare("SELECT status FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(ticketId) as { status: string };
    expect(mq.status).toBe("merged");
    const card = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = ?")
      .get(msgId) as { status: string };
    expect(card.status).toBe("resolved");
  });
});
