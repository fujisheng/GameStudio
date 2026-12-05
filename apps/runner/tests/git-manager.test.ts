import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { SkillSyncItem } from "@gamestudio/protocol";
import {
  RUNNER_LAUNCH_AGENT_LABEL,
  RunnerConfigSchema,
  buildLaunchAgentPlist,
  buildMcpSnippets,
  buildWindowsInstallScript,
  buildWindowsSchtasksArgs,
  buildWindowsSchtasksCommand,
  checkFreeDiskBytes,
  checkProjectAccessibility,
  cleanupStaleSandboxes,
  createDefaultRunnerConfig,
  createWorktree,
  getDefaultLaunchAgentPath,
  getDefaultRunnerConfigPath,
  getDirtyFiles,
  installHostMcpConfigs,
  installLaunchAgent,
  installWindowsServiceScript,
  isProtectedBranch,
  loadRunnerConfig,
  mergeBranches,
  prepareRunSandbox,
  removeRunSandbox,
  removeWorktree,
  saveRunnerConfig,
  syncBranch,
  syncSkillCache,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function gitCmd(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  return stdout.trim();
}

async function setupBareAndTwoClones(): Promise<{
  root: string;
  bareRemote: string;
  winClone: string;
  macClone: string;
  initialSha: string;
}> {
  const root = makeTempDir("gs-git-test-");
  const bareRemote = path.join(root, "remote.git");
  const winClone = path.join(root, "win-clone");
  const macClone = path.join(root, "mac-clone");

  fs.mkdirSync(bareRemote, { recursive: true });
  await gitCmd(bareRemote, ["init", "--bare"]);
  await gitCmd(bareRemote, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  await gitCmd(root, ["clone", bareRemote, winClone]);
  await gitCmd(winClone, ["config", "user.name", "Win Runner"]);
  await gitCmd(winClone, ["config", "user.email", "win@gamestudio.local"]);
  await gitCmd(winClone, ["checkout", "-b", "main"]);

  fs.writeFileSync(path.join(winClone, "README.md"), "# FrostTD\n", "utf8");
  fs.writeFileSync(
    path.join(winClone, "shared-config.json"),
    JSON.stringify({ version: 1, towers: ["arrow"] }, null, 2) + "\n",
    "utf8",
  );
  await gitCmd(winClone, ["add", "."]);
  await gitCmd(winClone, ["commit", "-m", "chore: initial main commit"]);
  await gitCmd(winClone, ["push", "-u", "origin", "main"]);

  const initialSha = await gitCmd(winClone, ["rev-parse", "HEAD"]);

  await gitCmd(root, ["clone", bareRemote, macClone]);
  await gitCmd(macClone, ["config", "user.name", "Mac Runner"]);
  await gitCmd(macClone, ["config", "user.email", "mac@gamestudio.local"]);

  return { root, bareRemote, winClone, macClone, initialSha };
}

function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function serverStyleSkillHash(contentMd: string, bundleUrl: string | null = null): string {
  return crypto
    .createHash("sha256")
    .update(contentMd, "utf8")
    .update("\0", "utf8")
    .update(bundleUrl ?? "", "utf8")
    .digest("hex");
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("GitManager & cross-machine handoff", () => {
  it("prepares studio/* branch on winClone, pushes to bare remote, and fetch_and_ff syncs exact SHA on macClone", async () => {
    const { bareRemote, winClone, macClone } = await setupBareAndTwoClones();

    // 1. prepare_branch on winClone creates studio/frost-tower from main
    const prepWin = await syncBranch({
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });
    expect(prepWin.ok).toBe(true);
    expect(await gitCmd(winClone, ["branch", "--show-current"])).toBe(
      "studio/frost-tower",
    );

    // 2. Commit change on winClone and push
    fs.mkdirSync(path.join(winClone, "Assets"), { recursive: true });
    fs.writeFileSync(
      path.join(winClone, "Assets", "FrostTower.cs"),
      "public class FrostTower {}\n",
      "utf8",
    );
    await gitCmd(winClone, ["add", "."]);
    await gitCmd(winClone, ["commit", "-m", "feat: add frost tower stub"]);
    const winCommitSha = await gitCmd(winClone, ["rev-parse", "HEAD"]);

    const pushWin = await syncBranch({
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "push",
    });
    expect(pushWin.ok).toBe(true);
    expect(pushWin.headCommitSha).toBe(winCommitSha);
    expect(
      await gitCmd(bareRemote, ["rev-parse", "refs/heads/studio/frost-tower"]),
    ).toBe(winCommitSha);

    // 3. fetch_and_ff on macClone pulls winClone's exact headCommitSha cleanly
    const ffMac = await syncBranch({
      localPath: macClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "fetch_and_ff",
      targetCommitSha: pushWin.headCommitSha,
    });
    expect(ffMac.ok).toBe(true);
    expect(ffMac.headCommitSha).toBe(winCommitSha);
    expect(await gitCmd(macClone, ["branch", "--show-current"])).toBe(
      "studio/frost-tower",
    );
    expect(
      fs.readFileSync(path.join(macClone, "Assets", "FrostTower.cs"), "utf8"),
    ).toBe("public class FrostTower {}\n");

    // 4. Subsequent commit pushed by winClone fast-forwards cleanly on existing macClone branch
    fs.writeFileSync(
      path.join(winClone, "Assets", "FrostChain.cs"),
      "public class FrostChain {}\n",
      "utf8",
    );
    await gitCmd(winClone, ["add", "."]);
    await gitCmd(winClone, ["commit", "-m", "feat: add frost chain"]);
    const secondPush = await syncBranch({
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "push",
    });
    expect(secondPush.ok).toBe(true);

    const secondFf = await syncBranch({
      localPath: macClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "fetch_and_ff",
      targetCommitSha: secondPush.headCommitSha,
    });
    expect(secondFf.ok).toBe(true);
    expect(secondFf.headCommitSha).toBe(secondPush.headCommitSha);
    expect(
      fs.existsSync(path.join(macClone, "Assets", "FrostChain.cs")),
    ).toBe(true);
  });

  it("refuses dirty working tree without overwriting or resetting uncommitted files", async () => {
    const { winClone, macClone } = await setupBareAndTwoClones();

    // Push branch from winClone so macClone has something to sync
    await syncBranch({
      localPath: winClone,
      branchName: "studio/dirty-check",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });
    fs.writeFileSync(path.join(winClone, "upstream.txt"), "from win\n", "utf8");
    await gitCmd(winClone, ["add", "."]);
    await gitCmd(winClone, ["commit", "-m", "feat: upstream change"]);
    const pushRes = await syncBranch({
      localPath: winClone,
      branchName: "studio/dirty-check",
      baseBranch: "main",
      gitRemote: "origin",
      action: "push",
    });
    expect(pushRes.ok).toBe(true);

    // Dirty macClone with BOTH modified tracked file (" M README.md") and untracked file ("?? wip notes.txt")
    const modifiedReadme = "# FrostTD\nUNCOMMITTED_LOCAL_EDIT_KEEP_ME\n";
    fs.writeFileSync(path.join(macClone, "README.md"), modifiedReadme, "utf8");
    fs.writeFileSync(
      path.join(macClone, "wip notes.txt"),
      "producer hand-edited notes\n",
      "utf8",
    );

    const dirty = await getDirtyFiles(macClone);
    expect(dirty).toEqual(["README.md", "wip notes.txt"]);

    for (const action of ["prepare_branch", "fetch_and_ff", "push"] as const) {
      const res = await syncBranch({
        localPath: macClone,
        branchName: "studio/dirty-check",
        baseBranch: "main",
        gitRemote: "origin",
        action,
        targetCommitSha: pushRes.headCommitSha,
      });
      expect(res.ok).toBe(false);
      expect(res.error).toBe("DIRTY_WORKTREE");
      expect(res.dirtyFiles).toEqual(["README.md", "wip notes.txt"]);
    }

    const mergeDirtyRes = await mergeBranches({
      localPath: macClone,
      targetBranch: "studio/dirty-check",
      sourceBranches: [],
    });
    expect(mergeDirtyRes.ok).toBe(false);
    expect(mergeDirtyRes.error).toBe("DIRTY_WORKTREE");
    expect(mergeDirtyRes.dirtyFiles).toEqual(["README.md", "wip notes.txt"]);

    // Verify zero git reset --hard occurred: exact local edits remain intact
    expect(fs.readFileSync(path.join(macClone, "README.md"), "utf8")).toBe(
      modifiedReadme,
    );
    expect(fs.readFileSync(path.join(macClone, "wip notes.txt"), "utf8")).toBe(
      "producer hand-edited notes\n",
    );
  });

  it("enforces protected-branch red line on main, master, refs/heads/*, whitespace, and custom protected branches", async () => {
    const { root, winClone, initialSha } = await setupBareAndTwoClones();

    expect(isProtectedBranch("main")).toBe(true);
    expect(isProtectedBranch("  master  ")).toBe(true);
    expect(isProtectedBranch("refs/heads/main")).toBe(true);
    expect(isProtectedBranch("refs/heads/master")).toBe(true);
    expect(isProtectedBranch("release/v1", ["main", "master", "release/*"])).toBe(
      true,
    );
    expect(isProtectedBranch("studio/frost-tower")).toBe(false);

    for (const protectedTarget of [
      "main",
      "master",
      "refs/heads/main",
      "  master  ",
    ]) {
      for (const action of ["prepare_branch", "push", "fetch_and_ff"] as const) {
        const res = await syncBranch({
          localPath: winClone,
          branchName: protectedTarget,
          baseBranch: "main",
          gitRemote: "origin",
          action,
        });
        expect(res.ok).toBe(false);
        expect(res.error).toBe("PROTECTED_BRANCH_FORBIDDEN");
      }

      const wtRes = await createWorktree({
        localPath: winClone,
        worktreePath: path.join(root, "wt-forbidden"),
        branchName: protectedTarget,
        baseRef: "main",
      });
      expect(wtRes.ok).toBe(false);
      expect(wtRes.error).toBe("PROTECTED_BRANCH_FORBIDDEN");

      const mergeRes = await mergeBranches({
        localPath: winClone,
        targetBranch: protectedTarget,
        sourceBranches: [],
      });
      expect(mergeRes.ok).toBe(false);
      expect(mergeRes.error).toBe("PROTECTED_BRANCH_FORBIDDEN");
    }

    const customMergeRes = await mergeBranches({
      localPath: winClone,
      targetBranch: "refs/heads/release/prod",
      sourceBranches: [],
      protectedBranches: ["main", "master", "release/prod"],
    });
    expect(customMergeRes.ok).toBe(false);
    expect(customMergeRes.error).toBe("PROTECTED_BRANCH_FORBIDDEN");
    expect(await gitCmd(winClone, ["rev-parse", "HEAD"])).toBe(initialSha);
  });

  it("manages git worktrees, merges non-conflicting branches with --no-ff, and aborts cleanly on merge conflict", async () => {
    const { root, winClone } = await setupBareAndTwoClones();

    const prep = await syncBranch({
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });
    expect(prep.ok).toBe(true);

    // Non-conflicting parallel worktrees
    const wt1Path = path.join(root, "worktrees", "wt-logic");
    const wt2Path = path.join(root, "worktrees", "wt-ui");

    const wt1 = await createWorktree({
      localPath: winClone,
      worktreePath: wt1Path,
      branchName: "studio/frost-tower/logic",
      baseRef: "studio/frost-tower",
    });
    const wt2 = await createWorktree({
      localPath: winClone,
      worktreePath: wt2Path,
      branchName: "studio/frost-tower/ui",
      baseRef: "studio/frost-tower",
    });
    expect(wt1.ok).toBe(true);
    expect(wt2.ok).toBe(true);

    fs.writeFileSync(path.join(wt1Path, "logic.ts"), "export const slowPct = 35;\n", "utf8");
    await gitCmd(wt1Path, ["add", "."]);
    await gitCmd(wt1Path, ["commit", "-m", "feat: frost logic"]);

    fs.writeFileSync(path.join(wt2Path, "ui.ts"), "export const cooldownSec = 6;\n", "utf8");
    await gitCmd(wt2Path, ["add", "."]);
    await gitCmd(wt2Path, ["commit", "-m", "feat: frost ui"]);

    await removeWorktree({ localPath: winClone, worktreePath: wt1Path });
    await removeWorktree({ localPath: winClone, worktreePath: wt2Path });
    expect(fs.existsSync(wt1Path)).toBe(false);
    expect(fs.existsSync(wt2Path)).toBe(false);

    const cleanMerge = await mergeBranches({
      localPath: winClone,
      targetBranch: "studio/frost-tower",
      sourceBranches: ["studio/frost-tower/logic", "studio/frost-tower/ui"],
    });
    expect(cleanMerge.ok).toBe(true);
    expect(cleanMerge.headCommitSha).toBeTruthy();
    expect(fs.existsSync(path.join(winClone, "logic.ts"))).toBe(true);
    expect(fs.existsSync(path.join(winClone, "ui.ts"))).toBe(true);
    expect(
      Number.parseInt(
        await gitCmd(winClone, ["rev-list", "--count", "--merges", "HEAD"]),
        10,
      ),
    ).toBeGreaterThanOrEqual(2);

    // Conflicting parallel worktrees
    const wtA = path.join(root, "worktrees", "wt-conflict-a");
    const wtB = path.join(root, "worktrees", "wt-conflict-b");
    expect(
      (
        await createWorktree({
          localPath: winClone,
          worktreePath: wtA,
          branchName: "studio/frost-tower/conflict-a",
          baseRef: "studio/frost-tower",
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await createWorktree({
          localPath: winClone,
          worktreePath: wtB,
          branchName: "studio/frost-tower/conflict-b",
          baseRef: "studio/frost-tower",
        })
      ).ok,
    ).toBe(true);

    fs.writeFileSync(
      path.join(wtA, "shared-config.json"),
      JSON.stringify({ version: 2, tower: "frost-a" }, null, 2) + "\n",
      "utf8",
    );
    await gitCmd(wtA, ["add", "."]);
    await gitCmd(wtA, ["commit", "-m", "feat: config from A"]);

    fs.writeFileSync(
      path.join(wtB, "shared-config.json"),
      JSON.stringify({ version: 2, tower: "frost-b" }, null, 2) + "\n",
      "utf8",
    );
    await gitCmd(wtB, ["add", "."]);
    await gitCmd(wtB, ["commit", "-m", "feat: config from B"]);

    await removeWorktree({ localPath: winClone, worktreePath: wtA });
    await removeWorktree({ localPath: winClone, worktreePath: wtB });

    const conflictMerge = await mergeBranches({
      localPath: winClone,
      targetBranch: "studio/frost-tower",
      sourceBranches: [
        "studio/frost-tower/conflict-a",
        "studio/frost-tower/conflict-b",
      ],
    });
    expect(conflictMerge.ok).toBe(false);
    expect(conflictMerge.error).toBe("MERGE_CONFLICT");
    expect(conflictMerge.conflictingFiles).toEqual(["shared-config.json"]);

    // Verify spotless clean working tree after automatic git merge --abort
    expect(await getDirtyFiles(winClone)).toEqual([]);
    const gitDir = path.join(winClone, ".git");
    expect(fs.existsSync(path.join(gitDir, "MERGE_HEAD"))).toBe(false);
  });

  it("re-attaches existing branch cleanly on createWorktree retry after removeWorktree (preserving D/F safety and handling active-checkout collisions)", async () => {
    const { root, winClone } = await setupBareAndTwoClones();

    const prep = await syncBranch({
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });
    expect(prep.ok).toBe(true);

    const wt1Path = path.join(root, "worktrees", "retry-wt-1");
    const wt1 = await createWorktree({
      localPath: winClone,
      worktreePath: wt1Path,
      branchName: "studio/frost-tower/retry-logic",
      baseRef: "studio/frost-tower",
    });
    expect(wt1.ok).toBe(true);
    expect(wt1.branchName).toBe("studio/frost-tower--retry-logic");

    fs.writeFileSync(path.join(wt1Path, "attempt1.ts"), "export const v = 1;\n", "utf8");
    await gitCmd(wt1Path, ["add", "."]);
    await gitCmd(wt1Path, ["commit", "-m", "attempt 1 commit"]);

    expect((await removeWorktree({ localPath: winClone, worktreePath: wt1Path })).ok).toBe(true);
    expect(fs.existsSync(wt1Path)).toBe(false);

    // Retry after removeWorktree (changes_requested): re-attaches existing D/F safe branch with prior commit intact
    const wt2Path = path.join(root, "worktrees", "retry-wt-2");
    const wt2 = await createWorktree({
      localPath: winClone,
      worktreePath: wt2Path,
      branchName: "studio/frost-tower/retry-logic",
      baseRef: "studio/frost-tower",
    });
    expect(wt2.ok).toBe(true);
    expect(wt2.branchName).toBe("studio/frost-tower--retry-logic");
    expect(fs.existsSync(path.join(wt2Path, "attempt1.ts"))).toBe(true);

    // If branch is still actively checked out elsewhere, derives a collision-safe retry branch without failing
    const wt3Path = path.join(root, "worktrees", "retry-wt-3");
    const wt3 = await createWorktree({
      localPath: winClone,
      worktreePath: wt3Path,
      branchName: "studio/frost-tower/retry-logic",
      baseRef: "studio/frost-tower",
    });
    expect(wt3.ok).toBe(true);
    expect(wt3.branchName).toMatch(/^studio\/frost-tower--retry-logic-r[a-z0-9]+$/);

    await removeWorktree({ localPath: winClone, worktreePath: wt2Path });
    await removeWorktree({ localPath: winClone, worktreePath: wt3Path });
  });
});

describe("RunnerConfig, Sandbox, Cleanup & ServiceInstaller", () => {
  it("validates RunnerConfigSchema defaults, persists/loads config, and checks project accessibility", async () => {
    const tempDir = makeTempDir("gs-config-test-");
    const gitProjectDir = path.join(tempDir, "FrostTD");
    const folderProjectDir = path.join(tempDir, "DesignAssets");
    const missingDir = path.join(tempDir, "DoesNotExist");

    fs.mkdirSync(gitProjectDir, { recursive: true });
    await gitCmd(gitProjectDir, ["init"]);
    fs.mkdirSync(folderProjectDir, { recursive: true });

    expect(getDefaultRunnerConfigPath(tempDir)).toBe(
      path.join(tempDir, ".gamestudio-runner", "config.json"),
    );

    const cfg = createDefaultRunnerConfig({
      runnerName: "Mac-Workstation",
      serverUrl: "wss://nas.example.ts.net",
      runnerToken: "runner-secret-token",
      artifactsRoot: path.join(tempDir, "artifacts"),
      cacheRoot: path.join(tempDir, "cache"),
      cliTemplates: {
        "custom-agent": {
          bin: "/usr/local/bin/custom-agent",
          startArgs: ["--json"],
          streamFormat: "jsonl",
        },
      },
      projects: [
        {
          projectSlug: "frost-td",
          localPath: gitProjectDir,
          repoKind: "git",
          locks: ["unity-editor", "git-sync"],
        },
        {
          projectSlug: "design-assets",
          localPath: folderProjectDir,
          repoKind: "non_git",
          locks: [],
        },
      ],
    });

    expect(cfg.adapter).toBe("native-cli");
    expect(cfg.bridgePort).toBe(3910);
    expect(cfg.maxConcurrentRuns).toBe(4);
    expect(cfg.warmIdleTtlMs).toBe(300_000);
    expect(cfg.minFreeDiskBytes).toBe(20 * 1024 ** 3);
    expect(cfg.resourcePools).toEqual({
      "host:unity-slot": 1,
      "host:build-slot": 1,
      "host:gpu": 1,
    });
    expect(cfg.gitSync).toEqual({
      enabled: true,
      branchPrefix: "studio/",
      protectedBranches: ["main", "master"],
    });

    const configPath = path.join(tempDir, "runner-config.json");
    saveRunnerConfig(cfg, configPath);
    const loaded = loadRunnerConfig(configPath);
    expect(RunnerConfigSchema.parse(loaded)).toEqual(cfg);

    expect(checkProjectAccessibility(cfg.projects[0])).toMatchObject({
      accessible: true,
      isGitRepo: true,
    });
    expect(checkProjectAccessibility(cfg.projects[1])).toMatchObject({
      accessible: true,
      isGitRepo: false,
    });
    expect(
      checkProjectAccessibility({
        projectSlug: "bad-git",
        localPath: folderProjectDir,
        repoKind: "git",
      }),
    ).toMatchObject({
      accessible: false,
      isGitRepo: false,
    });
    expect(
      checkProjectAccessibility({
        projectSlug: "missing",
        localPath: missingDir,
        repoKind: "non_git",
      }),
    ).toMatchObject({
      accessible: false,
    });
  });

  it("prepares out-of-repo run sandbox, validates skill checksums/slugs, caches skills, and never writes taskToken to disk", async () => {
    const tempDir = makeTempDir("gs-sandbox-test-");
    const repoDir = path.join(tempDir, "repo");
    const artifactsRoot = path.join(tempDir, "artifacts");
    const cacheRoot = path.join(tempDir, "cache");

    fs.mkdirSync(repoDir, { recursive: true });
    await gitCmd(repoDir, ["init"]);
    await gitCmd(repoDir, ["config", "user.name", "Test"]);
    await gitCmd(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    fs.writeFileSync(path.join(repoDir, "Game.sln"), "", "utf8");
    await gitCmd(repoDir, ["add", "."]);
    await gitCmd(repoDir, ["commit", "-m", "init"]);

    const skill1Content = "# FUI CLI\nGenerate UGUI prefabs safely.\n";
    const skill2Content = "# Level Tuning\nValidate wave difficulty curves.\n";
    const skills: SkillSyncItem[] = [
      {
        skillId: "sk-1",
        slug: "fui-cli",
        version: 2,
        contentHash: sha256Hex(skill1Content),
        contentMd: skill1Content,
      },
      {
        skillId: "sk-2",
        slug: "level-tuning_v1",
        version: 1,
        contentHash: serverStyleSkillHash(skill2Content, null),
        contentMd: skill2Content,
        bundleUrl: null,
      },
    ];

    expect(syncSkillCache(cacheRoot, skills)).toBe(2);
    // Second sync with identical skills hits cache
    expect(syncSkillCache(cacheRoot, skills)).toBe(0);

    const prepared = prepareRunSandbox({
      runId: "run-abc-123",
      artifactsRoot,
      cacheRoot,
      repoPath: repoDir,
      briefMd: "# Task Brief\nImplement frost tower UI.\n",
      skills,
      bridgeUrl: "http://127.0.0.1:3910",
    });

    expect(prepared.sandboxDir).toBe(
      path.join(artifactsRoot, "runs", "run-abc-123"),
    );
    expect(fs.readFileSync(prepared.briefPath, "utf8")).toContain(
      "Implement frost tower UI.",
    );
    expect(
      fs.readFileSync(
        path.join(prepared.skillsDir, "fui-cli", "SKILL.md"),
        "utf8",
      ),
    ).toBe(skill1Content);
    expect(
      fs.readFileSync(
        path.join(prepared.skillsDir, "level-tuning_v1", "SKILL.md"),
        "utf8",
      ),
    ).toBe(skill2Content);

    const mcpJsonText = fs.readFileSync(prepared.mcpConfigPath, "utf8");
    const mcpJson = JSON.parse(mcpJsonText) as {
      mcpServers: {
        "studio-mcp": {
          command: string;
          args: string[];
          env: Record<string, string>;
        };
      };
    };
    expect(mcpJson.mcpServers["studio-mcp"].env).toEqual({
      STUDIO_RUN_ID: "run-abc-123",
      STUDIO_BRIDGE_URL: "http://127.0.0.1:3910",
    });
    expect(mcpJsonText.toLowerCase()).not.toContain("tasktoken");
    expect(mcpJsonText).not.toContain("task_token");

    // Target repo remains completely clean
    expect(await getDirtyFiles(repoDir)).toEqual([]);

    // Reject sandbox inside target repository
    expect(() =>
      prepareRunSandbox({
        runId: "run-inside",
        artifactsRoot: path.join(repoDir, ".studio"),
        repoPath: repoDir,
        briefMd: "bad",
        skills: [],
      }),
    ).toThrow(/outside/i);

    // Reject unsafe slug & tampered checksum
    expect(() =>
      syncSkillCache(cacheRoot, [
        {
          skillId: "sk-bad-slug",
          slug: "../evil",
          version: 1,
          contentHash: sha256Hex("x"),
          contentMd: "x",
        },
      ]),
    ).toThrow(/slug/i);

    expect(() =>
      prepareRunSandbox({
        runId: "run-tampered",
        artifactsRoot,
        briefMd: "tamper test",
        skills: [
          {
            skillId: "sk-tamper",
            slug: "valid-slug",
            version: 1,
            contentHash: sha256Hex("original"),
            contentMd: "tampered content",
          },
        ],
      }),
    ).toThrow(/checksum|hash/i);
  });

  it("checks free disk bytes and cleans up stale sandboxes while keeping fresh ones", () => {
    const tempDir = makeTempDir("gs-cleanup-test-");
    const artifactsRoot = path.join(tempDir, "artifacts");
    const nestedNonExistent = path.join(artifactsRoot, "runs", "future-run");

    const freeBytes = checkFreeDiskBytes(nestedNonExistent);
    expect(freeBytes).toBeGreaterThan(0);

    const nowMs = Date.now();
    const staleRun = path.join(artifactsRoot, "runs", "stale-run");
    const freshRun = path.join(artifactsRoot, "runs", "fresh-run");
    const staleWt = path.join(artifactsRoot, "worktrees", "stale-wt");
    const freshWt = path.join(artifactsRoot, "worktrees", "fresh-wt");

    for (const dir of [staleRun, freshRun, staleWt, freshWt]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "payload.bin"), "0123456789abcdef", "utf8");
    }

    const tenDaysAgo = new Date(nowMs - 10 * 24 * 3600 * 1000);
    const twoDaysAgo = new Date(nowMs - 2 * 24 * 3600 * 1000);
    fs.utimesSync(staleRun, tenDaysAgo, tenDaysAgo);
    fs.utimesSync(staleWt, tenDaysAgo, tenDaysAgo);
    fs.utimesSync(freshRun, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(freshWt, twoDaysAgo, twoDaysAgo);

    const cleanupRes = cleanupStaleSandboxes(
      artifactsRoot,
      7 * 24 * 3600 * 1000,
      nowMs,
    );
    expect(cleanupRes.freedBytes).toBeGreaterThanOrEqual(32);
    expect(cleanupRes.cleanedPaths.sort()).toEqual([staleRun, staleWt].sort());
    expect(fs.existsSync(staleRun)).toBe(false);
    expect(fs.existsSync(staleWt)).toBe(false);
    expect(fs.existsSync(freshRun)).toBe(true);
    expect(fs.existsSync(freshWt)).toBe(true);

    const singleRemoved = removeRunSandbox(freshRun);
    expect(singleRemoved.removed).toBe(true);
    expect(singleRemoved.freedBytes).toBeGreaterThanOrEqual(16);
    expect(fs.existsSync(freshRun)).toBe(false);

    const missingRemoved = removeRunSandbox(freshRun);
    expect(missingRemoved).toEqual({ freedBytes: 0, removed: false });
  });

  it("generates LaunchAgent plist, Windows schtasks/PowerShell scripts, and host MCP configs safely", () => {
    const tempDir = makeTempDir("gs-install-test-");

    expect(RUNNER_LAUNCH_AGENT_LABEL).toBe("com.gamestudio.runner");
    expect(getDefaultLaunchAgentPath(tempDir)).toBe(
      path.join(tempDir, "Library", "LaunchAgents", "com.gamestudio.runner.plist"),
    );

    const plistXml = buildLaunchAgentPlist({
      runnerEntryPath: "/Applications/GameStudio/cli.js",
      configPath: "/Users/dev/.gamestudio-runner/config.json",
      stdoutPath: path.join(tempDir, "logs", "out.log"),
      stderrPath: path.join(tempDir, "logs", "err.log"),
      env: { STUDIO_TAG: "mac&studio" },
    });
    expect(plistXml).toContain("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
    expect(plistXml).toContain("<string>com.gamestudio.runner</string>");
    expect(plistXml).toContain("<key>RunAtLoad</key>");
    expect(plistXml).toContain("<key>KeepAlive</key>");
    expect(plistXml).toContain("mac&amp;studio");

    const installedPlist = installLaunchAgent({
      plistPath: path.join(tempDir, "LaunchAgents", "com.gamestudio.runner.plist"),
      runnerEntryPath: "/Applications/GameStudio/cli.js",
    });
    expect(fs.existsSync(installedPlist.plistPath)).toBe(true);

    const schArgs = buildWindowsSchtasksArgs({
      taskName: "GameStudioRunner",
      runnerEntryPath: "C:\\GameStudio\\dist\\cli.js",
      configPath: "C:\\Users\\Dev\\.gamestudio-runner\\config.json",
    });
    expect(schArgs.bin).toBe("schtasks.exe");
    expect(schArgs.args).toContain("/Create");
    expect(schArgs.args).toContain("ONLOGON");
    expect(buildWindowsSchtasksCommand({ runnerEntryPath: "C:\\cli.js" })).toContain(
      "schtasks.exe",
    );

    const psScript = buildWindowsInstallScript({
      taskName: "GameStudioRunner",
      runnerEntryPath: "C:\\GameStudio\\dist\\cli.js",
    });
    expect(psScript).toContain("Register-ScheduledTask");
    expect(psScript).toContain("GameStudioRunner");

    const installedPs = installWindowsServiceScript({
      scriptPath: path.join(tempDir, "install-runner.ps1"),
      runnerEntryPath: "C:\\GameStudio\\dist\\cli.js",
    });
    expect(fs.existsSync(installedPs.scriptPath)).toBe(true);

    const snippets = buildMcpSnippets({
      bridgeUrl: "http://127.0.0.1:3910",
      mcpCommand: "studio-mcp",
      mcpArgs: [],
    });
    expect(snippets.claude).toContain('"studio-mcp"');
    expect(snippets.codex).toContain("[mcp_servers.studio-mcp]");
    expect(snippets.opencode).toContain('"studio-mcp"');
    expect(snippets.claude).not.toContain("taskToken");

    const claudePath = path.join(tempDir, ".claude.json");
    const codexPath = path.join(tempDir, ".codex", "config.toml");
    const opencodePath = path.join(tempDir, "opencode.json");

    fs.writeFileSync(
      claudePath,
      JSON.stringify({ mcpServers: { existingTool: { command: "echo" } }, theme: "dark" }),
      "utf8",
    );
    fs.mkdirSync(path.dirname(codexPath), { recursive: true });
    fs.writeFileSync(codexPath, 'model = "o3"\n', "utf8");
    fs.writeFileSync(
      opencodePath,
      JSON.stringify({ mcp: { other: { type: "local", command: ["other"] } } }),
      "utf8",
    );

    installHostMcpConfigs({
      targets: ["claude", "codex", "opencode"],
      claudeConfigPath: claudePath,
      codexConfigPath: codexPath,
      opencodeConfigPath: opencodePath,
      bridgeUrl: "http://127.0.0.1:3910",
      mcpCommand: "studio-mcp",
      mcpArgs: [],
    });

    const parsedClaude = JSON.parse(fs.readFileSync(claudePath, "utf8")) as {
      theme: string;
      mcpServers: Record<string, unknown>;
    };
    expect(parsedClaude.theme).toBe("dark");
    expect(parsedClaude.mcpServers.existingTool).toBeDefined();
    expect(parsedClaude.mcpServers["studio-mcp"]).toBeDefined();

    const codexToml = fs.readFileSync(codexPath, "utf8");
    expect(codexToml).toContain('model = "o3"');
    expect(codexToml).toContain("[mcp_servers.studio-mcp]");
    expect(codexToml).toContain("STUDIO_BRIDGE_URL");

    const parsedOpenCode = JSON.parse(fs.readFileSync(opencodePath, "utf8")) as {
      mcp: Record<string, unknown>;
    };
    expect(parsedOpenCode.mcp.other).toBeDefined();
    expect(parsedOpenCode.mcp["studio-mcp"]).toBeDefined();
  });

  it("creates default ~/.gamestudio-runner/logs directory in installLaunchAgent when stdout/stderr paths default", () => {
    const tempHome = makeTempDir("gs-launchagent-home-");
    const prevHome = process.env.HOME;
    process.env.HOME = tempHome;
    try {
      const plistPath = path.join(
        tempHome,
        "Library",
        "LaunchAgents",
        "com.gamestudio.runner.plist",
      );
      const installed = installLaunchAgent({
        plistPath,
        runnerEntryPath: "/Applications/GameStudio/cli.js",
      });
      expect(fs.existsSync(installed.plistPath)).toBe(true);
      expect(
        fs.existsSync(path.join(tempHome, ".gamestudio-runner", "logs")),
      ).toBe(true);
    } finally {
      if (prevHome === undefined) {
        delete process.env.HOME;
      } else {
        process.env.HOME = prevHome;
      }
    }
  });
});
