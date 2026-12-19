import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as durableExec from "../src/services/durable-execution-service.js";
import { WorktreeManager } from "../src/scheduling/worktree-manager.js";

function initTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@gamestudio.local"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  fs.writeFileSync(path.join(dir, "README.md"), "# test\n", "utf8");
  fs.writeFileSync(path.join(dir, "locked.txt"), "initial\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  return dir;
}

describe("Async post-gate and worktree prepare hooks (non-blocking event loop)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("runs post-gate commands asynchronously without blocking event-loop timers and enforces protectedPaths", async () => {
    const repo = initTempGitRepo("gs-perf-gate-");
    dirs.push(repo);
    const gsDir = path.join(repo, ".gamestudio");
    fs.mkdirSync(gsDir, { recursive: true });
    const sleepCmd = `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 240)"`;
    fs.writeFileSync(
      path.join(gsDir, "gate.json"),
      JSON.stringify({
        commands: [{ name: "slow-pass", command: sleepCmd, timeoutSec: 5 }],
      }),
      "utf8",
    );

    const runAsync = (
      durableExec as unknown as {
        runDeterministicPostGateAsync?: (
          input: Parameters<typeof durableExec.runDeterministicPostGate>[0],
        ) => Promise<durableExec.GateReport>;
      }
    ).runDeterministicPostGateAsync;
    expect(typeof runAsync).toBe("function");

    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 25);
    let report: durableExec.GateReport;
    try {
      report = await runAsync!({
        workspaceRoot: repo,
        engineType: "web",
        jobStartedAt: Date.now(),
        jobCreatedAt: Date.now(),
        roleLabel: "code",
        deliverablesCount: 1,
        protectedPaths: ["locked.txt"],
      });
    } finally {
      clearInterval(timer);
    }

    expect(report.status).toBe("passed");
    expect(ticks).toBeGreaterThanOrEqual(3);

    // Modifying a protected file must fail gate:protected_paths
    fs.writeFileSync(path.join(repo, "locked.txt"), "tampered\n", "utf8");
    const violationReport = await runAsync!({
      workspaceRoot: repo,
      engineType: "web",
      jobStartedAt: Date.now(),
      jobCreatedAt: Date.now(),
      roleLabel: "code",
      deliverablesCount: 1,
      protectedPaths: ["locked.txt"],
    });
    expect(violationReport.status).toBe("failed");
    expect(
      violationReport.checks.find((c) => c.name === "gate:protected_paths")?.ok,
    ).toBe(false);

    // Failing shell command must fail gate
    fs.writeFileSync(
      path.join(gsDir, "gate.json"),
      JSON.stringify({
        commands: [
          {
            name: "always-fail",
            command: `${JSON.stringify(process.execPath)} -e "process.exit(1)"`,
            timeoutSec: 5,
          },
        ],
      }),
      "utf8",
    );
    const failReport = await runAsync!({
      workspaceRoot: repo,
      engineType: "web",
      jobStartedAt: Date.now(),
      jobCreatedAt: Date.now(),
      roleLabel: "code",
      deliverablesCount: 1,
    });
    expect(failReport.status).toBe("failed");
    expect(failReport.checks.find((c) => c.name === "gate:always-fail")?.ok).toBe(false);
  });

  it("runs worktree prepare hooks asynchronously without blocking event-loop timers", async () => {
    const repo = initTempGitRepo("gs-perf-wt-");
    dirs.push(repo);
    const gsDir = path.join(repo, ".gamestudio");
    fs.mkdirSync(gsDir, { recursive: true });
    const markerCmd = `${JSON.stringify(process.execPath)} -e "setTimeout(() => { require('node:fs').writeFileSync('prepared.flag', 'ok'); }, 240)"`;
    fs.writeFileSync(
      path.join(gsDir, "worktree-prepare.json"),
      JSON.stringify({
        commands: [{ command: markerCmd, timeoutSec: 5 }],
      }),
      "utf8",
    );

    const manager = new WorktreeManager();
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 25);
    let created: Awaited<ReturnType<WorktreeManager["createWorktree"]>>;
    try {
      created = await manager.createWorktree({
        projectRoot: repo,
        ticketId: "tkt-async-wt",
        slug: "async-prepare",
      });
    } finally {
      clearInterval(timer);
    }

    expect(fs.existsSync(path.join(created.worktreePath, "prepared.flag"))).toBe(true);
    expect(ticks).toBeGreaterThanOrEqual(3);

    await manager.removeWorktree({
      projectRoot: repo,
      worktreePath: created.worktreePath,
      branchName: created.branchName,
      forceDeleteBranch: true,
    });
    expect(fs.existsSync(created.worktreePath)).toBe(false);
  });
});
