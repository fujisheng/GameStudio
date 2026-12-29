import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UNITY_GAME_PREVIEW_PLUGIN_ID } from "@gamestudio/protocol";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { UnityLiveStreamService } from "../src/plugins/unity-preview/live-stream-service.js";
import { UnityGamePreviewProvider } from "../src/plugins/unity-preview/preview-provider.js";
import { isParallelResearchTicket } from "../src/scheduling/concurrency-policy.js";
import {
  GlobalCoordRouteV2ArgsSchema,
  CoordRouteArgsSchema,
  normalizeGlobalCoordRouteArgs,
} from "../src/scheduling/mcp-gateway/arg-parsers.js";
import {
  WORKSPACE_TOOL_NAMES,
  createWorkspaceToolHandlers,
} from "../src/scheduling/mcp-gateway/handlers-workspace.js";
import {
  WORKER_TOOLS,
  buildWorkerToolsForSession,
} from "../src/scheduling/mcp-gateway/tool-schemas.js";
import type { McpToolHandlerContext, ScopedMcpTokenRecord } from "../src/scheduling/mcp-gateway/types.js";
import {
  assertNoSpuriousSparseDeletions,
  checkSpuriousSparseDeletions,
  checkUnityMetaCompanionIntegrity,
} from "../src/scheduling/merge-queue-service.js";
import {
  AsyncSemaphore,
  UnityAsmdefGraphResolver,
  UnityMetaCompanionResolver,
  WorkspaceManager,
  WorkspaceWriteLock,
  captureWorkspaceIntegritySnapshot,
  checkFreeDiskSpace,
  clearWorkspaceProfileCache,
  detectProjectWorkspaceProfile,
  expandPathsWithMetaCompanions,
  verifyReadOnlyIntegrity,
} from "../src/scheduling/workspace/index.js";
import {
  WorktreeManager,
  resolveNodeModulesSymlinkType,
  runGitExec,
} from "../src/scheduling/worktree-manager.js";
import { ProjectService } from "../src/services/project-service.js";
import { StudioPluginService } from "../src/services/studio-plugin-service.js";
import { TaskReportService } from "../src/services/task-report-service.js";
import { UnityPreviewService } from "../src/services/unity-preview-service.js";
import type { SchedulingTicket } from "../src/scheduling/types.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...(env ?? {}) },
  }).trim();
}

function writeFileWithMeta(root: string, rel: string, content: string, guid: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  fs.writeFileSync(`${full}.meta`, `fileFormatVersion: 2\nguid: ${guid}\n`, "utf8");
}

function createSyntheticUnityLfsRepo(baseDir: string): {
  repoDir: string;
  smudgeLogPath: string;
  coreGuid: string;
} {
  const repoDir = path.join(baseDir, "unity-repo");
  const smudgeLogPath = path.join(baseDir, "smudge-invocations.log");
  const smudgeScript = path.join(baseDir, "sim-lfs-smudge.cjs");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(smudgeLogPath, "", "utf8");
  fs.writeFileSync(
    smudgeScript,
    `const fs = require("node:fs");
if (process.env.GIT_LFS_SKIP_SMUDGE !== "1") {
  fs.appendFileSync(${JSON.stringify(smudgeLogPath)}, "smudge\\n");
}
process.stdin.pipe(process.stdout);
`,
    "utf8",
  );

  git(repoDir, ["init", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
  git(repoDir, ["config", "user.name", "GameStudio Test"]);
  const filterCmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(smudgeScript)}`;
  git(repoDir, ["config", "filter.simlfs.smudge", filterCmd]);
  git(repoDir, ["config", "filter.simlfs.clean", "cat"]);
  fs.writeFileSync(
    path.join(repoDir, ".gitattributes"),
    "*.png filter=lfs diff=lfs merge=lfs -text\n*.psd filter=simlfs diff=simlfs merge=simlfs -text\n",
    "utf8",
  );
  fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\nLibrary/\nTemp/\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Synthetic Unity Repo\n", "utf8");

  // Unity project markers (generic — no hardcoded project name)
  fs.mkdirSync(path.join(repoDir, "ProjectSettings"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "ProjectSettings", "ProjectVersion.txt"),
    "m_EditorVersion: 6000.0.28f1\n",
    "utf8",
  );
  fs.mkdirSync(path.join(repoDir, "Packages"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "Packages", "manifest.json"),
    JSON.stringify({ dependencies: { "com.unity.ugui": "2.0.0" } }, null, 2),
    "utf8",
  );

  const coreGuid = "11111111222222223333333344444444";
  const uiGuid = "aaaabbbbccccddddeeeeffff00001111";
  const audioGuid = "99998888777766665555444433332222";

  // Folder .meta files
  for (const dirMeta of [
    ["Assets.meta", "00000000000000000000000000000001"],
    ["Assets/Scripts.meta", "00000000000000000000000000000002"],
    ["Assets/Scripts/Core.meta", "00000000000000000000000000000003"],
    ["Assets/Scripts/UI.meta", "00000000000000000000000000000004"],
    ["Assets/Scripts/Audio.meta", "00000000000000000000000000000005"],
    ["Assets/Art.meta", "00000000000000000000000000000006"],
  ] as const) {
    fs.mkdirSync(path.dirname(path.join(repoDir, dirMeta[0])), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, dirMeta[0]),
      `fileFormatVersion: 2\nguid: ${dirMeta[1]}\nfolderAsset: yes\n`,
      "utf8",
    );
  }

  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Core/Game.Core.asmdef",
    JSON.stringify({ name: "Game.Core", references: [] }),
    coreGuid,
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Core/GameState.cs",
    "public class GameState { public int Score; }\n",
    "10000000000000000000000000000001",
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/UI/Game.UI.asmdef",
    JSON.stringify({ name: "Game.UI", references: [`GUID:${coreGuid}`] }),
    uiGuid,
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/UI/HudView.cs",
    "// UI architecture hud controller\npublic class HudView { public string apiKey = \"sk-ant-1234567890abcdef123456\"; }\n",
    "20000000000000000000000000000001",
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Audio/Game.Audio.asmdef",
    JSON.stringify({ name: "Game.Audio", references: [] }),
    audioGuid,
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Audio/SfxPlayer.cs",
    "public class SfxPlayer { public void PlayClick() {} }\n",
    "30000000000000000000000000000001",
  );
  writeFileWithMeta(
    repoDir,
    "Assets/Art/hero.psd",
    "SIM_PSD_CONTENT_NOT_SMUDGED",
    "40000000000000000000000000000001",
  );
  fs.writeFileSync(path.join(repoDir, ".env.local"), "SECRET_KEY=supersecretvalue12345\n", "utf8");

  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-q", "-m", "initial unity repo"]);
  // Reset smudge log after initial commit
  fs.writeFileSync(smudgeLogPath, "", "utf8");

  return { repoDir, smudgeLogPath, coreGuid };
}

function insertTicketRow(db: Database.Database, projectId: string, ticketId: string): void {
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO scheduling_tickets (
       id, project_id, title, mandate, role_label, status, workspace_mode, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'Developer', 'queued', 'isolated_worktree', ?, ?)`,
  ).run(ticketId, projectId, `Ticket ${ticketId}`, `Mandate for ${ticketId}`, now, now);
}

function makeFakeTicket(partial: Partial<SchedulingTicket> & { id: string; projectId: string }): SchedulingTicket {
  const now = Date.now();
  return {
    title: "Test ticket",
    mandate: "Test mandate",
    roleLabel: "Developer",
    taskType: "coding",
    status: "failed",
    workspaceMode: "isolated_worktree",
    worktreePath: null,
    branchName: null,
    targetBranch: "main",
    baseGitRef: null,
    activeAssignmentId: null,
    activeSessionId: null,
    retainedReason: null,
    worktreeGcAfter: null,
    attemptCount: 1,
    createdAt: now,
    updatedAt: now,
    endedAt: now,
    archivedAt: null,
    ...partial,
  } as SchedulingTicket;
}

describe("Wave 2B: Decoupled 4-Mode WorkspaceManager, Unity/LFS/GC Safety & MCP Tools", () => {
  let tmpRoot: string;
  let dataDir: string;
  let repoDir: string;
  let smudgeLogPath: string;
  let db: Database.Database;
  let manager: WorkspaceManager;
  const projectId = "proj-w2b-1";

  beforeEach(() => {
    clearWorkspaceProfileCache();
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w2b-ws-"));
    dataDir = path.join(tmpRoot, "data");
    const created = createSyntheticUnityLfsRepo(tmpRoot);
    repoDir = created.repoDir;
    smudgeLogPath = created.smudgeLogPath;

    db = openDatabase(dataDir);
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'unity', ?, ?, ?)`,
    ).run(
      projectId,
      "synth-unity",
      "SynthUnity",
      "Synthetic Unity project",
      JSON.stringify({ localPath: repoDir, unityProjectPath: repoDir }),
      now,
      now,
    );

    manager = new WorkspaceManager({
      db,
      dataDir,
      hasGitLfsOverride: async () => false,
      minFreeDiskGbOverride: 0,
      isUnityEditorLockActive: async () => false,
    });
  });

  afterEach(() => {
    db?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. detects Unity, Git LFS, repo profile without hardcoding, and expands .meta + .asmdef GUID dependencies", async () => {
    const profile = await detectProjectWorkspaceProfile(repoDir);
    expect(profile.isGitRepo).toBe(true);
    expect(profile.isUnityProject).toBe(true);
    expect(profile.unitySubdir).toBe("");
    expect(profile.unityEditorVersion).toBe("6000.0.28f1");
    expect(profile.usesGitLfs).toBe(true);
    expect(profile.isLargeRepo).toBe(true);
    expect(profile.recommendedPrepConcurrency).toBe(1);

    const treeSet = new Set([
      "Assets.meta",
      "Assets/Scripts.meta",
      "Assets/Scripts/UI.meta",
      "Assets/Scripts/UI/HudView.cs",
      "Assets/Scripts/UI/HudView.cs.meta",
    ]);
    const expanded = expandPathsWithMetaCompanions(["Assets/Scripts/UI/HudView.cs"], treeSet);
    expect(expanded).toContain("Assets/Scripts/UI/HudView.cs");
    expect(expanded).toContain("Assets/Scripts/UI/HudView.cs.meta");
    expect(expanded).toContain("Assets/Scripts/UI.meta");
    expect(expanded).toContain("Assets/Scripts.meta");
    expect(expanded).toContain("Assets.meta");

    const metaResolver = new UnityMetaCompanionResolver();
    const fromRepo = await metaResolver.resolveFromRepo(repoDir, "HEAD", [
      "Assets/Scripts/UI/HudView.cs",
    ]);
    expect(fromRepo).toContain("Assets/Scripts/UI/HudView.cs.meta");

    const asmResolver = new UnityAsmdefGraphResolver();
    const deps = await asmResolver.resolveTransitiveDependencies(
      repoDir,
      "HEAD",
      ["Assets/Scripts/UI"],
      { maxHops: 3 },
    );
    expect(deps.resolvedDirs).toContain("Assets/Scripts/UI");
    expect(deps.resolvedDirs).toContain("Assets/Scripts/Core");
    expect(deps.resolvedDirs).not.toContain("Assets/Scripts/Audio");
  });

  it("2. shared_readonly creates 0 worktrees, 0 branches, 0 smudge calls, verifies integrity, and isolates task reports", async () => {
    const scratchPath = path.join(repoDir, "scratch.txt");
    fs.writeFileSync(scratchPath, "user wip\n", "utf8");

    const beforeBranches = git(repoDir, ["branch", "--list"]);
    insertTicketRow(db, projectId, "tkt-ro-1");
    const lease = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-ro-1",
      requestedMode: "shared_readonly",
      analysisTargetMode: "pinned_commit",
      readOnlySandboxLevel: "strict",
    });

    expect(lease.mode).toBe("shared_readonly");
    expect(lease.accessMode).toBe("readonly");
    expect(lease.branchName).toBeNull();
    expect(lease.analysisTargetMode).toBe("pinned_commit");
    expect(lease.dirtyAtStart).toBe(true);
    expect(lease.runtimeEnv.reportsDir.startsWith(dataDir)).toBe(true);
    expect(fs.existsSync(path.join(repoDir, ".gamestudio", "worktrees"))).toBe(false);
    expect(git(repoDir, ["branch", "--list"])).toBe(beforeBranches);
    expect(fs.readFileSync(smudgeLogPath, "utf8")).toBe("");

    // TaskReportService reportsDirOverride must NOT touch projectRoot
    const reportSvc = new TaskReportService(db);
    const saved = reportSvc.upsertTaskReport({
      projectId,
      taskId: "tkt-ro-1",
      title: "UI Architecture Summary",
      source: "structured",
      workspaceRoot: repoDir,
      reportsDirOverride: lease.runtimeEnv.reportsDir,
      payload: {
        executiveSummary: "Read-only UI architecture analysis complete.",
        decisions: [],
        technicalChoices: [],
        architecture: {
          overview: "Read-only UI overview",
          modules: [],
          dataFlow: "",
          boundaries: [],
        },
        implementation: {
          approach: "Inspection only",
          steps: [],
          changedFiles: [],
        },
        outcome: {
          achieved: "Zero workspace mutation",
          metrics: [],
          verification: "Integrity check passed",
          risksOrFollowups: [],
        },
        typedData: {},
        processArtifactPaths: [],
        wikiDocsUpdated: [],
      },
    });
    expect(saved.reportMdPath).toBeTruthy();
    expect(saved.reportMdPath!.startsWith(fs.realpathSync(lease.runtimeEnv.reportsDir))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, ".gamestudio", "task-reports"))).toBe(false);

    // Integrity check passes when untouched
    const cleanCheck = await manager.verifyReadOnlyLeaseIntegrity(lease.workspaceId);
    expect(cleanCheck).toEqual({ ok: true, violations: [] });

    // Integrity check detects dirty file mutation
    fs.writeFileSync(scratchPath, "mutated by rogue tool\n", "utf8");
    const dirtyCheck = await manager.verifyReadOnlyLeaseIntegrity(lease.workspaceId);
    expect(dirtyCheck.ok).toBe(false);
    expect(dirtyCheck.violations.some((v) => v.field === "dirtyFile")).toBe(true);

    // Snapshot mismatch check directly
    const afterSnap = await captureWorkspaceIntegritySnapshot(repoDir);
    expect(verifyReadOnlyIntegrity(lease.integrityBefore!, afterSnap).ok).toBe(false);
  });

  it("3. sparse/adaptive worktrees isolate per-worktree config, skip smudge, expose transparent git-show MCP reads, expand paths, and upgrade in-place losslessly", async () => {
    const progressPhases: string[] = [];
    insertTicketRow(db, projectId, "tkt-adapt-1");
    const lease = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-adapt-1",
      slug: "ui-refactor",
      requestedMode: "adaptive_worktree",
      targetPaths: ["Assets/Scripts/UI"],
      lfsMode: "skip",
      onProgress: (ev) => progressPhases.push(ev.phase),
    });

    expect(lease.mode).toBe("adaptive_worktree");
    expect(progressPhases).toContain("analyzing_scope");
    expect(progressPhases).toContain("preparing_workspace");
    expect(progressPhases).toContain("checking_out_files");
    expect(fs.readFileSync(smudgeLogPath, "utf8")).toBe("");

    // Main repo .git/config must NEVER have core.sparseCheckout=true
    const mainSparseCfg = await runGitExec(
      repoDir,
      ["config", "--local", "--get", "core.sparseCheckout"],
      { throwOnError: false },
    );
    expect(mainSparseCfg.stdout).not.toBe("true");
    const mainWtCfg = await runGitExec(
      repoDir,
      ["config", "--local", "--get", "extensions.worktreeConfig"],
      { throwOnError: false },
    );
    expect(mainWtCfg.stdout).toBe("true");

    // UI + Core (via GUID .asmdef) + Packages + ProjectSettings checked out; Audio & Art omitted
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Scripts/UI/HudView.cs"))).toBe(true);
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Scripts/Core/GameState.cs"))).toBe(true);
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Scripts/Audio/SfxPlayer.cs"))).toBe(false);
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Art/hero.psd"))).toBe(false);

    // MCP handlers end-to-end
    const wsHandlers = createWorkspaceToolHandlers({ workspaceManager: manager });
    expect(WORKSPACE_TOOL_NAMES).toHaveLength(6);
    const fakeCtx = {
      deps: {} as McpToolHandlerContext["deps"],
      callbacks: {},
      assertProjectAllowed: () => undefined,
      assertLiveWorkerTicket: () => "tkt-adapt-1",
      consumePendingInputsGuard: () => null,
      grantTokenProjectAccess: () => undefined,
    };
    const session: ScopedMcpTokenRecord = {
      token: "tok-1",
      role: "worker",
      projectId,
      ticketId: "tkt-adapt-1",
      createdAt: Date.now(),
    };

    const treeRes = (await wsHandlers.workspace_list_repo_tree!(fakeCtx, session, {
      prefix: "Assets/Scripts/Audio",
    })) as { entries: Array<{ path: string; checkedOut: boolean }> };
    const audioEntry = treeRes.entries.find((e) => e.path === "Assets/Scripts/Audio/SfxPlayer.cs");
    expect(audioEntry?.checkedOut).toBe(false);

    const readAudio = (await wsHandlers.workspace_read_repo_file!(fakeCtx, session, {
      path: "Assets/Scripts/Audio/SfxPlayer.cs",
    })) as { source: string; checkedOut: boolean; content: string };
    expect(readAudio.source).toBe("git_object");
    expect(readAudio.checkedOut).toBe(false);
    expect(readAudio.content).toContain("SfxPlayer");

    // Redaction & secret blocking
    const readUi = (await wsHandlers.workspace_read_repo_file!(fakeCtx, session, {
      path: "Assets/Scripts/UI/HudView.cs",
    })) as { content: string };
    expect(readUi.content).not.toContain("sk-ant-1234567890abcdef123456");
    await expect(
      wsHandlers.workspace_read_repo_file!(fakeCtx, session, { path: ".env.local" }),
    ).rejects.toThrow(/敏感|密钥|secret/i);
    await expect(
      wsHandlers.workspace_read_repo_file!(fakeCtx, session, { path: "../escape.txt" }),
    ).rejects.toThrow(/穿越|FORBIDDEN/i);

    const searchRes = (await wsHandlers.workspace_search_repo!(fakeCtx, session, {
      query: "PlayClick",
    })) as { matches: Array<{ path: string }> };
    expect(searchRes.matches.some((m) => m.path === "Assets/Scripts/Audio/SfxPlayer.cs")).toBe(true);

    const gitInfo = (await wsHandlers.workspace_git_info!(fakeCtx, session, {})) as {
      mode: string;
      isUnityProject: boolean;
    };
    expect(gitInfo.mode).toBe("adaptive_worktree");
    expect(gitInfo.isUnityProject).toBe(true);

    // Incremental expandPaths brings Audio + Audio.meta onto disk
    const expandRes = (await wsHandlers.workspace_expand_paths!(fakeCtx, session, {
      paths: ["Assets/Scripts/Audio"],
      includeMeta: true,
      reason: "need audio event",
    })) as { ok: boolean };
    expect(expandRes.ok).toBe(true);
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Scripts/Audio/SfxPlayer.cs"))).toBe(true);
    expect(fs.existsSync(path.join(lease.rootPath, "Assets/Scripts/Audio.meta"))).toBe(true);

    // Lossless in-place sparse/adaptive -> full upgrade preserving commit + staged + unstaged + untracked
    const hudPath = path.join(lease.rootPath, "Assets/Scripts/UI/HudView.cs");
    fs.writeFileSync(hudPath, "// commit change\npublic class HudView {}\n", "utf8");
    git(lease.rootPath, ["add", "Assets/Scripts/UI/HudView.cs"]);
    git(lease.rootPath, ["commit", "-q", "-m", "feat(ui): branch commit"]);
    const branchCommitSha = git(lease.rootPath, ["rev-parse", "HEAD"]);

    fs.writeFileSync(path.join(lease.rootPath, "Assets/Scripts/Core/GameState.cs"), "// unstaged edit\n", "utf8");
    fs.writeFileSync(path.join(lease.rootPath, "untracked-note.txt"), "keep me intact\n", "utf8");

    // Missing fullCheckoutReason must reject
    await expect(
      manager.upgradeWorkspace({
        workspaceId: lease.workspaceId,
        targetMode: "full_worktree",
        reason: "need full build",
      }),
    ).rejects.toThrow(/fullCheckoutReason/);

    const upgraded = await manager.upgradeWorkspace({
      workspaceId: lease.workspaceId,
      targetMode: "full_worktree",
      fullCheckoutReason: "full_project_build",
      reason: "Full build required",
      approvedByUserId: "user-1",
    });
    expect(upgraded.status).toBe("completed");
    if (upgraded.status === "completed") {
      expect(upgraded.diffTransferMethod).toBe("in_place_expand");
      expect(upgraded.lease.rootPath).toBe(lease.rootPath);
      expect(fs.existsSync(path.join(lease.rootPath, "Assets/Art/hero.psd"))).toBe(true);
      expect(git(lease.rootPath, ["rev-parse", "HEAD"])).toBe(branchCommitSha);
      expect(fs.readFileSync(path.join(lease.rootPath, "Assets/Scripts/Core/GameState.cs"), "utf8")).toContain(
        "unstaged edit",
      );
      expect(fs.readFileSync(path.join(lease.rootPath, "untracked-note.txt"), "utf8")).toBe(
        "keep me intact\n",
      );
    }

    // Downgrade forbidden
    await expect(
      manager.upgradeWorkspace({
        workspaceId: lease.workspaceId,
        targetMode: "sparse_worktree",
        reason: "try downgrade",
      }),
    ).rejects.toThrow(/降级/);

    // Verify --no-cone sparse checkout with .meta companions via --stdin
    insertTicketRow(db, projectId, "tkt-nocone-1");
    const noConeLease = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-nocone-1",
      slug: "nocone-ui",
      requestedMode: "sparse_worktree",
      targetPaths: ["Assets/Scripts/UI/HudView.cs"],
      useNoCone: true,
      lfsMode: "skip",
    });
    expect(fs.existsSync(path.join(noConeLease.rootPath, "Assets/Scripts/UI/HudView.cs"))).toBe(true);
    expect(fs.existsSync(path.join(noConeLease.rootPath, "Assets/Scripts/UI/HudView.cs.meta"))).toBe(true);
    expect(fs.existsSync(path.join(noConeLease.rootPath, "Assets/Scripts/UI.meta"))).toBe(true);
    expect(fs.existsSync(path.join(noConeLease.rootPath, "Assets/Art/hero.psd"))).toBe(false);
  });

  it("4. blocks agent self-escalation from shared_readonly -> writable until userAuthorizedWrite/approvedByUserId", async () => {
    insertTicketRow(db, projectId, "tkt-esc-1");
    const roLease = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-esc-1",
      requestedMode: "shared_readonly",
      readOnlySandboxLevel: "strict",
    });

    let callbackFired = false;
    const wsHandlers = createWorkspaceToolHandlers({
      workspaceManager: manager,
      onUpgradeApprovalRequired: () => {
        callbackFired = true;
      },
    });
    const fakeCtx = {
      deps: {} as McpToolHandlerContext["deps"],
      callbacks: {},
      assertProjectAllowed: () => undefined,
      assertLiveWorkerTicket: () => "tkt-esc-1",
      consumePendingInputsGuard: () => null,
      grantTokenProjectAccess: () => undefined,
    };
    const session: ScopedMcpTokenRecord = {
      token: "tok-ro",
      role: "worker",
      projectId,
      ticketId: "tkt-esc-1",
      createdAt: Date.now(),
    };

    const blocked = (await wsHandlers.workspace_request_upgrade!(fakeCtx, session, {
      targetMode: "sparse_worktree",
      reason: "I want to edit HudView.cs",
      targetPaths: ["Assets/Scripts/UI"],
    })) as { status: string; upgradeEventId: string };
    expect(blocked.status).toBe("approval_required");
    expect(callbackFired).toBe(true);
    expect(fs.existsSync(path.join(repoDir, ".gamestudio", "worktrees"))).toBe(false);

    // Explicit human approval completes upgrade and preserves runtimeEnv
    const approved = await manager.upgradeWorkspace({
      workspaceId: roLease.workspaceId,
      targetMode: "sparse_worktree",
      reason: "Human approved UI edit",
      targetPaths: ["Assets/Scripts/UI"],
      approvedByUserId: "owner-1",
    });
    expect(approved.status).toBe("completed");
    if (approved.status === "completed") {
      expect(approved.lease.parentWorkspaceId).toBe(roLease.workspaceId);
      expect(approved.lease.runtimeDir).toBe(roLease.runtimeDir);
      expect(fs.existsSync(approved.lease.rootPath)).toBe(true);
    }
  });

  it("5. enforces spurious sparse deletion guard, Unity .meta merge guard, and Unity Editor sparse/readonly guards", async () => {
    insertTicketRow(db, projectId, "tkt-merge-guard");
    const wt = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-merge-guard",
      requestedMode: "sparse_worktree",
      targetPaths: ["Assets/Scripts/UI"],
    });

    // Clean sparse checkout has ZERO spurious deletions even though Audio/Art are skip-worktree
    const cleanSparse = await checkSpuriousSparseDeletions(
      wt.rootPath,
      wt.sparsePaths,
      { baseRef: wt.baseCommitSha },
    );
    expect(cleanSparse.ok).toBe(true);

    // Force-deleting a sparse-omitted file in index must trigger SPURIOUS_SPARSE_DELETION_DETECTED
    git(wt.rootPath, ["rm", "--cached", "--sparse", "Assets/Scripts/Audio/SfxPlayer.cs"]);
    await expect(
      assertNoSpuriousSparseDeletions(wt.rootPath, wt.sparsePaths, {
        baseRef: wt.baseCommitSha,
      }),
    ).rejects.toThrow(/SPURIOUS_SPARSE_DELETION_DETECTED/);
    git(wt.rootPath, ["reset", "HEAD"]);
    git(wt.rootPath, ["sparse-checkout", "reapply"]);

    // Adding Assets/Scripts/UI/NoMeta.cs without .meta fails Unity .meta guard
    fs.writeFileSync(path.join(wt.rootPath, "Assets/Scripts/UI/NoMeta.cs"), "class NoMeta {}\n", "utf8");
    git(wt.rootPath, ["add", "Assets/Scripts/UI/NoMeta.cs"]);
    git(wt.rootPath, ["commit", "-q", "-m", "missing meta"]);
    const metaCheck = await checkUnityMetaCompanionIntegrity(wt.rootPath, wt.baseCommitSha!);
    expect(metaCheck.ok).toBe(false);
    expect(metaCheck.missingMetaForAssets).toContain("Assets/Scripts/UI/NoMeta.cs");

    // Unity Editor guards on shared_readonly & sparse_worktree
    const config = loadServerConfig({ dataDir });
    const projectService = new ProjectService(db);
    const pluginService = new StudioPluginService(db);
    pluginService.ensureBuiltinPluginsSeeded();
    pluginService.updatePluginState(UNITY_GAME_PREVIEW_PLUGIN_ID, {
      installed: true,
      enabled: true,
    });
    const previewService = new UnityPreviewService(config, db, projectService, pluginService);
    const liveService = new UnityLiveStreamService({
      config,
      projectService,
      pluginService,
      unityPreviewService: previewService,
    });
    const provider = new UnityGamePreviewProvider({
      unityPreviewService: previewService,
      liveService,
    });

    const manifestBefore = fs.readFileSync(path.join(repoDir, "Packages/manifest.json"), "utf8");
    // shared_readonly lease on repoDir blocks manifest modification
    insertTicketRow(db, projectId, "tkt-unity-ro");
    await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-unity-ro",
      requestedMode: "shared_readonly",
      readOnlySandboxLevel: "strict",
    });
    expect(() => provider.packageManager.install(projectId)).toThrow(
      expect.objectContaining({ code: "READONLY_WORKSPACE_MODIFICATION_DENIED" }),
    );
    expect(fs.readFileSync(path.join(repoDir, "Packages/manifest.json"), "utf8")).toBe(manifestBefore);

    // Point project to sparse worktree and verify Unity Editor launch is blocked
    db.prepare("UPDATE projects SET settings_json = ? WHERE id = ?").run(
      JSON.stringify({ localPath: wt.rootPath, unityProjectPath: wt.rootPath }),
      projectId,
    );
    expect(() => previewService.startHeadlessWebGLBuild(projectId, {})).toThrow(
      expect.objectContaining({ code: "UNITY_EDITOR_REQUIRES_FULL_WORKSPACE" }),
    );
    await expect(liveService.startLiveSession(projectId, {})).rejects.toMatchObject({
      code: "UNITY_EDITOR_REQUIRES_FULL_WORKSPACE",
    });
    await liveService.close();
    previewService.close();
  });

  it("6. enforces all 5 ironclad GC safety gates (dirty/unmerged/Unity-locked preserved_dirty, clean deleted)", async () => {
    const wtMgr = new WorktreeManager({ db });
    const now = Date.now();
    const expired = now - 5_000;

    const wtClean = await wtMgr.createWorktree({ projectRoot: repoDir, ticketId: "tkt-gc-clean", slug: "clean" });
    const wtDirty = await wtMgr.createWorktree({ projectRoot: repoDir, ticketId: "tkt-gc-dirty", slug: "dirty" });
    const wtUnmerged = await wtMgr.createWorktree({ projectRoot: repoDir, ticketId: "tkt-gc-unm", slug: "unmerged" });
    const wtLocked = await wtMgr.createWorktree({ projectRoot: repoDir, ticketId: "tkt-gc-lock", slug: "locked" });

    fs.writeFileSync(path.join(wtDirty.worktreePath, "uncommitted.txt"), "save me\n", "utf8");
    fs.writeFileSync(path.join(wtUnmerged.worktreePath, "feature.txt"), "unmerged work\n", "utf8");
    git(wtUnmerged.worktreePath, ["add", "feature.txt"]);
    git(wtUnmerged.worktreePath, ["commit", "-q", "-m", "unmerged commit"]);

    const tickets = [
      makeFakeTicket({ id: "tkt-gc-clean", projectId, worktreePath: wtClean.worktreePath, branchName: wtClean.branchName, worktreeGcAfter: expired }),
      makeFakeTicket({ id: "tkt-gc-dirty", projectId, worktreePath: wtDirty.worktreePath, branchName: wtDirty.branchName, worktreeGcAfter: expired }),
      makeFakeTicket({ id: "tkt-gc-unm", projectId, worktreePath: wtUnmerged.worktreePath, branchName: wtUnmerged.branchName, worktreeGcAfter: expired }),
      makeFakeTicket({ id: "tkt-gc-lock", projectId, worktreePath: wtLocked.worktreePath, branchName: wtLocked.branchName, worktreeGcAfter: expired }),
    ];

    const res = await wtMgr.reconcileExpiredFailedWorktrees(tickets, now, {
      isUnityEditorLockActive: async (p) => p === wtLocked.worktreePath,
    });

    expect(res.removedTicketIds).toEqual(["tkt-gc-clean"]);
    expect(fs.existsSync(wtClean.worktreePath)).toBe(false);
    expect(fs.existsSync(wtDirty.worktreePath)).toBe(true);
    expect(fs.existsSync(wtUnmerged.worktreePath)).toBe(true);
    expect(fs.existsSync(wtLocked.worktreePath)).toBe(true);
    expect(res.skipped.find((s) => s.ticketId === "tkt-gc-dirty")?.reason).toBe("dirty_uncommitted_changes");
    expect(res.skipped.find((s) => s.ticketId === "tkt-gc-unm")?.reason).toBe("unmerged_commits_present");
    expect(res.skipped.find((s) => s.ticketId === "tkt-gc-lock")?.reason).toBe("unity_editor_lock_active");

    // Direct removeWorktree without forceUserDiscard also blocks dirty tree
    await expect(
      wtMgr.removeWorktree({
        projectRoot: repoDir,
        worktreePath: wtDirty.worktreePath,
        branchName: wtDirty.branchName,
      }),
    ).rejects.toMatchObject({ code: "WORKTREE_DELETE_BLOCKED" });
    expect(fs.existsSync(wtDirty.worktreePath)).toBe(true);

    // Exercise WorkspaceManager.gcExpiredLeases & reconcileOrphanWorktrees
    insertTicketRow(db, projectId, "tkt-lease-dirty");
    const dirtyLease = await manager.prepareWorkspace({
      projectId,
      projectRoot: repoDir,
      ticketId: "tkt-lease-dirty",
      slug: "lease-dirty",
      requestedMode: "sparse_worktree",
      targetPaths: ["Assets/Scripts/UI"],
    });
    manager.releaseLeaseLock(dirtyLease.workspaceId);
    fs.writeFileSync(path.join(dirtyLease.rootPath, "dirty-lease.txt"), "keep\n", "utf8");
    db.prepare("UPDATE workspace_leases SET gc_after = ? WHERE workspace_id = ?").run(
      expired,
      dirtyLease.workspaceId,
    );

    const gcLeaseRes = await manager.gcExpiredLeases(projectId, repoDir, now);
    expect(gcLeaseRes.cleanedIds).not.toContain(dirtyLease.workspaceId);
    expect(gcLeaseRes.preservedDirty).toEqual([
      { workspaceId: dirtyLease.workspaceId, reason: "dirty_uncommitted_changes" },
    ]);
    expect(fs.existsSync(dirtyLease.rootPath)).toBe(true);
    const persisted = manager.getLease(dirtyLease.workspaceId);
    expect(persisted?.status).toBe("preserved_dirty");
    expect(persisted?.gcBlockedReason).toBe("dirty_uncommitted_changes");

    const orphanDir = path.join(fs.realpathSync(repoDir), ".gamestudio", "worktrees", "unknown-orphan");
    fs.mkdirSync(orphanDir, { recursive: true });
    const missingId = "ws-missing-on-disk";
    insertTicketRow(db, projectId, "tkt-missing-1");
    db.prepare(
      `INSERT INTO workspace_leases (
         workspace_id, project_id, ticket_id, mode, access_mode, root_path, runtime_dir,
         status, created_at, updated_at
       ) VALUES (?, ?, 'tkt-missing-1', 'sparse_worktree', 'scoped_write', ?, ?, 'active', ?, ?)`,
    ).run(missingId, projectId, path.join(repoDir, ".gamestudio", "worktrees", "gone-dir"), dataDir, now, now);

    const recon = manager.reconcileOrphanWorktrees(projectId, repoDir);
    expect(recon.markedMissingIds).toContain(missingId);
    expect(recon.unknownDiskDirs.some((d) => d.endsWith("unknown-orphan"))).toBe(true);
    expect(fs.existsSync(orphanDir)).toBe(true);
    expect(manager.getLease(missingId)?.status).toBe("cleaned");
    expect(manager.getLease(missingId)?.gcBlockedReason).toBe("missing_on_disk");
  });

  it("7. checks Windows junction, statfs disk guard, AsyncSemaphore, WorkspaceWriteLock, read-only intent, and V2 arg parsers", async () => {
    expect(resolveNodeModulesSymlinkType("win32")).toBe("junction");
    expect(resolveNodeModulesSymlinkType("darwin")).toBe("dir");
    expect(resolveNodeModulesSymlinkType("linux")).toBe("dir");

    await expect(
      checkFreeDiskSpace(repoDir, 1024, 10, {
        statfs: async () => ({ bavail: 1024, bsize: 1024 }),
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_DISK_SPACE" });

    // Semaphore caps concurrency to 1
    const sem = new AsyncSemaphore(1);
    let active = 0;
    let maxObserved = 0;
    await Promise.all(
      [1, 2, 3].map(() =>
        sem.run(async () => {
          active += 1;
          maxObserved = Math.max(maxObserved, active);
          await new Promise((r) => setTimeout(r, 15));
          active -= 1;
        }),
      ),
    );
    expect(maxObserved).toBe(1);

    // WriteLock permits concurrent readers but excludes writers
    const rw = new WorkspaceWriteLock();
    const r1 = await rw.acquireSharedRead("k", "reader-1");
    const r2 = await rw.acquireSharedRead("k", "reader-2");
    expect(rw.getLockState("k").mode).toBe("shared_read");
    expect(rw.getLockState("k").holders).toHaveLength(2);
    let writerEntered = false;
    const wPromise = rw.acquireExclusiveWrite("k", "writer-1").then((rel) => {
      writerEntered = true;
      rel();
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(writerEntered).toBe(false);
    r1();
    r2();
    await wPromise;
    expect(writerEntered).toBe(true);

    // Expanded concurrency-policy read-only intent detection
    for (const prompt of [
      "请帮我总结当前项目的 UI 架构",
      "梳理一下登录流程",
      "解读调度模块代码",
      "查看当前项目结构",
      "分析性能瓶颈原因",
      "走读调度队列逻辑",
      "代码审查当前分支",
      "项目结构盘点与问答",
    ]) {
      expect(
        isParallelResearchTicket({
          title: prompt,
          mandate: prompt,
          roleLabel: "Developer",
          taskType: "coding",
        }),
      ).toBe(true);
    }
    expect(
      isParallelResearchTicket({
        title: "修改 UI 架构并修复 Bug",
        mandate: "修改代码",
        roleLabel: "Developer",
        taskType: "coding",
      }),
    ).toBe(false);
    expect(
      isParallelResearchTicket({
        title: "分析并修改登录按钮",
        mandate: "分析后调整登录按钮样式",
        roleLabel: "Developer",
        taskType: "coding",
      }),
    ).toBe(false);

    // Arg-parsers accept all 4 V2 modes + legacy modes
    const parsedCoord = CoordRouteArgsSchema.parse({
      decisions: [
        {
          kind: "accept",
          triggerId: "tr-1",
          title: "Summarize UI",
          mandate: "Summarize UI",
          workspaceMode: "shared_readonly",
        },
      ],
    });
    expect(parsedCoord.decisions[0]?.kind).toBe("accept");

    const normalizedGlobal = normalizeGlobalCoordRouteArgs({
      decisions: [
        {
          kind: "accept",
          triggerId: "tr-g1",
          projectId,
          title: "Sparse fix",
          mandate: "Fix HUD",
          workspaceMode: "sparse_worktree",
        },
      ],
    });
    const firstGlobal = (normalizedGlobal.decisions as Array<Record<string, unknown>>)[0]!;
    expect(firstGlobal.workspaceMode).toBe("isolated_worktree");
    expect(firstGlobal.requestedWorkspaceMode).toBe("sparse_worktree");

    expect(
      GlobalCoordRouteV2ArgsSchema.parse({
        decisions: [
          {
            kind: "accept",
            triggerId: "tr-g2",
            projectId,
            title: "Adaptive UI",
            mandate: "Adjust UI",
            workspaceMode: "adaptive_worktree",
          },
        ],
      }).decisions,
    ).toHaveLength(1);

    // buildWorkerToolsForSession hides expand/merge for readonly tickets
    expect(WORKER_TOOLS.some((t) => t.name === "workspace_list_repo_tree")).toBe(true);
    const roTools = buildWorkerToolsForSession(
      {
        getTicket: () => ({
          ...makeFakeTicket({ id: "t-ro", projectId }),
          accessMode: "readonly",
          requestedWorkspaceMode: "shared_readonly",
        }),
      } as never,
      { token: "t", role: "worker", projectId, ticketId: "t-ro", createdAt: Date.now() },
    );
    expect(roTools.some((t) => t.name === "workspace_expand_paths")).toBe(false);
    expect(roTools.some((t) => t.name === "worker_request_merge")).toBe(false);
    expect(roTools.some((t) => t.name === "workspace_read_repo_file")).toBe(true);
  });
});
