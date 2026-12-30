import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { AcpRpcError } from "../src/scheduling/acp-client.js";
import { EFFECT_DEAD_LETTER_DUE_AT } from "../src/scheduling/effects-queue.js";
import {
  getProviderDirtyAuthMarker,
  invalidatePreflightCache,
} from "../src/scheduling/preflight-checker.js";
import {
  WorkspaceManager,
  assertUnityWorkspaceSafetyFromDb,
  clearWorkspaceProfileCache,
  detectProjectWorkspaceProfile,
} from "../src/scheduling/workspace/index.js";
import { runGitExec } from "../src/scheduling/worktree-manager.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import { createCleanupStack, setupServer } from "./helpers/server-fixture.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const LFS_PAYLOAD_BYTES = 1_572_864; // 1.5 MiB per simulated LFS binary asset (200 * 1.5 MiB = 300 MiB)
const CORE_ASMDEF_GUID = "11111111222222223333333344444444";
const UI_ASMDEF_GUID = "22222222333333334444444455555555";
const COMBAT_ASMDEF_GUID = "33333333444444445555555566666666";
const AUDIO_ASMDEF_GUID = "44444444555555556666666677777777";

const NULL_GIT_CONFIG = process.platform === "win32" ? "NUL" : "/dev/null";

function runGit(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: NULL_GIT_CONFIG,
      ...(env ?? {}),
    },
  }).trim();
}

function makeGuid(prefixHex: string, index: number): string {
  return `${prefixHex.padEnd(24, "0")}${String(index).padStart(8, "0")}`.slice(0, 32);
}

function writeFileWithMeta(root: string, rel: string, content: string, guid: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  fs.writeFileSync(`${full}.meta`, `fileFormatVersion: 2\nguid: ${guid}\n`, "utf8");
}

function writeFolderMeta(root: string, relDir: string, guid: string): void {
  const metaPath = path.join(root, `${relDir}.meta`);
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(
    metaPath,
    `fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\n`,
    "utf8",
  );
}

function measureWorktreeDiskStats(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const walk = (cursor: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cursor, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".gamestudio") continue;
      const full = path.join(cursor, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  };
  if (fs.existsSync(dir)) {
    walk(dir);
  }
  return { files, bytes };
}

function readSmudgeInvocations(smudgeLogPath: string): string[] {
  if (!fs.existsSync(smudgeLogPath)) return [];
  const raw = fs.readFileSync(smudgeLogPath, "utf8").trim();
  return raw ? raw.split(/\r?\n/).filter(Boolean) : [];
}

function resetSmudgeLog(smudgeLogPath: string): void {
  fs.writeFileSync(smudgeLogPath, "", "utf8");
}

function extractTriggerId(prompt: string): string {
  const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
  return m?.[1] ?? "trg-w4";
}

function listFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 6000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

interface SyntheticUnityBenchRepo {
  repoDir: string;
  smudgeLogPath: string;
  lfsAssetCount: number;
  submodulePath: string;
  usingRealGitLfs: boolean;
}

function detectRealGitLfs(): boolean {
  try {
    execFileSync("git", ["lfs", "version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates an isolated synthetic Unity 6 + Git LFS (deterministic clean/smudge
 * filter fallback when git-lfs is absent) + .asmdef + .meta + local bare submodule
 * repository inside `baseDir`.
 */
function createSyntheticUnityLfsBenchmarkRepo(
  baseDir: string,
  options?: { lfsCounts?: { chars: number; envs: number; videos: number } },
): SyntheticUnityBenchRepo {
  const counts = options?.lfsCounts ?? { chars: 80, envs: 80, videos: 40 };
  const lfsAssetCount = counts.chars + counts.envs + counts.videos;
  const usingRealGitLfs = false; // Always use deterministic local clean/smudge filter when measuring exact smudge counts without network
  void detectRealGitLfs;

  const bareSubDir = path.join(baseDir, "submodules-bare", "shared-tooling.git");
  const subSeedDir = path.join(baseDir, "submodule-seed");
  fs.mkdirSync(path.dirname(bareSubDir), { recursive: true });
  fs.mkdirSync(subSeedDir, { recursive: true });

  runGit(path.dirname(bareSubDir), ["init", "-q", "--bare", "-b", "main", bareSubDir]);
  runGit(subSeedDir, ["init", "-q", "-b", "main"]);
  runGit(subSeedDir, ["config", "user.email", "test@gamestudio.local"]);
  runGit(subSeedDir, ["config", "user.name", "GameStudio Test"]);
  fs.writeFileSync(path.join(subSeedDir, "README.md"), "# SharedTooling Submodule\n", "utf8");
  writeFileWithMeta(
    subSeedDir,
    "ToolHelper.cs",
    "namespace SharedTooling { public static class ToolHelper { public static int Version => 1; } }\n",
    "55555555666666667777777700000001",
  );
  runGit(subSeedDir, ["add", "."]);
  runGit(subSeedDir, ["commit", "-q", "-m", "init shared tooling"]);
  runGit(subSeedDir, ["remote", "add", "origin", bareSubDir]);
  runGit(subSeedDir, ["push", "-q", "-u", "origin", "main"]);
  fs.rmSync(subSeedDir, { recursive: true, force: true });

  const payloadBinPath = path.join(baseDir, "lfs-payload-1.5mb.bin");
  if (!fs.existsSync(payloadBinPath)) {
    fs.writeFileSync(payloadBinPath, Buffer.alloc(LFS_PAYLOAD_BYTES, 0x5a));
  }
  const smudgeLogPath = path.join(baseDir, "smudge-invocations.log");
  fs.writeFileSync(smudgeLogPath, "", "utf8");

  const cleanScriptPath = path.join(baseDir, "sim-lfs-clean.sh");
  fs.writeFileSync(
    cleanScriptPath,
    `#!/bin/sh
HASH=$( (command -v shasum >/dev/null 2>&1 && shasum -a 256 || sha256sum) | awk '{print $1}' )
printf 'version https://git-lfs.github.com/spec/v1\\noid sha256:%s\\nsize ${LFS_PAYLOAD_BYTES}\\n' "$HASH"
`,
    { encoding: "utf8", mode: 0o755 },
  );

  const smudgeScriptPath = path.join(baseDir, "sim-lfs-smudge.sh");
  const escapedLog = smudgeLogPath.replace(/'/g, "'\\''");
  const escapedPayload = payloadBinPath.replace(/'/g, "'\\''");
  fs.writeFileSync(
    smudgeScriptPath,
    `#!/bin/sh
if [ "$GIT_LFS_SKIP_SMUDGE" = "1" ]; then
  cat
else
  cat >/dev/null
  printf '%s\\n' "$1" >> '${escapedLog}'
  cat '${escapedPayload}'
fi
`,
    { encoding: "utf8", mode: 0o755 },
  );

  const repoDir = path.join(baseDir, "unity-bench-repo");
  fs.mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ["init", "-q", "-b", "main"]);
  runGit(repoDir, ["config", "user.email", "test@gamestudio.local"]);
  runGit(repoDir, ["config", "user.name", "GameStudio Test"]);
  const escapedClean = cleanScriptPath.replace(/'/g, "'\\''");
  const escapedSmudge = smudgeScriptPath.replace(/'/g, "'\\''");
  runGit(repoDir, ["config", "filter.lfs.clean", `sh '${escapedClean}'`]);
  runGit(repoDir, ["config", "filter.lfs.smudge", `sh '${escapedSmudge}' %f`]);
  runGit(repoDir, ["config", "filter.lfs.required", "true"]);

  fs.writeFileSync(
    path.join(repoDir, ".gitattributes"),
    [
      "*.png filter=lfs diff=lfs merge=lfs -text",
      "*.fbx filter=lfs diff=lfs merge=lfs -text",
      "*.mp4 filter=lfs diff=lfs merge=lfs -text",
      "",
    ].join("\n"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(repoDir, ".gitignore"),
    "node_modules/\nLibrary/\nTemp/\nLogs/\n",
    "utf8",
  );
  fs.writeFileSync(path.join(repoDir, "README.md"), "# Synthetic Unity Benchmark Repo\n", "utf8");
  fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, ".gamestudio", "gate.json"),
    JSON.stringify({ commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }] }),
    "utf8",
  );

  // Unity project markers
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

  // Folder .meta files
  writeFolderMeta(repoDir, "Assets", "00000000000000000000000000000001");
  writeFolderMeta(repoDir, "Assets/Scripts", "00000000000000000000000000000002");
  writeFolderMeta(repoDir, "Assets/Scripts/Core", "00000000000000000000000000000003");
  writeFolderMeta(repoDir, "Assets/Scripts/UI", "00000000000000000000000000000004");
  writeFolderMeta(repoDir, "Assets/Scripts/Combat", "00000000000000000000000000000005");
  writeFolderMeta(repoDir, "Assets/Scripts/Audio", "00000000000000000000000000000006");
  writeFolderMeta(repoDir, "Assets/Art", "00000000000000000000000000000007");
  writeFolderMeta(repoDir, "Assets/Art/Characters", "00000000000000000000000000000008");
  writeFolderMeta(repoDir, "Assets/Art/Environments", "00000000000000000000000000000009");
  writeFolderMeta(repoDir, "Assets/Video", "0000000000000000000000000000000a");
  writeFolderMeta(repoDir, "Submodules", "0000000000000000000000000000000b");

  // Core (30 .cs + .meta)
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Core/Game.Core.asmdef",
    JSON.stringify({ name: "Game.Core", references: [] }),
    CORE_ASMDEF_GUID,
  );
  for (let i = 1; i <= 30; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Scripts/Core/CoreSystem${idx}.cs`,
      `namespace Game.Core { public class CoreSystem${idx} { public int TickCount; } }\n`,
      makeGuid("a10000000000000000000000", i),
    );
  }

  // UI (40 .cs + .meta + 10 .lua + .meta, references Core by GUID)
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/UI/Game.UI.asmdef",
    JSON.stringify({ name: "Game.UI", references: [`GUID:${CORE_ASMDEF_GUID}`] }),
    UI_ASMDEF_GUID,
  );
  for (let i = 1; i <= 40; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Scripts/UI/UiWidget${idx}.cs`,
      `// UI architecture module ${idx}\nnamespace Game.UI { public class UiWidget${idx} { public bool Visible; } }\n`,
      makeGuid("b20000000000000000000000", i),
    );
  }
  for (let i = 1; i <= 10; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Scripts/UI/UiPanel${idx}.lua`,
      `-- UI Lua panel ${idx}\nreturn { name = "UiPanel${idx}" }\n`,
      makeGuid("b25000000000000000000000", i),
    );
  }

  // Combat (25 .cs + .meta, references Core by GUID)
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Combat/Game.Combat.asmdef",
    JSON.stringify({ name: "Game.Combat", references: [`GUID:${CORE_ASMDEF_GUID}`] }),
    COMBAT_ASMDEF_GUID,
  );
  for (let i = 1; i <= 25; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Scripts/Combat/CombatSkill${idx}.cs`,
      `namespace Game.Combat { public class CombatSkill${idx} { public int Damage = ${i * 10}; } }\n`,
      makeGuid("c30000000000000000000000", i),
    );
  }

  // Audio (15 .cs + .meta)
  writeFileWithMeta(
    repoDir,
    "Assets/Scripts/Audio/Game.Audio.asmdef",
    JSON.stringify({ name: "Game.Audio", references: [] }),
    AUDIO_ASMDEF_GUID,
  );
  for (let i = 1; i <= 15; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Scripts/Audio/AudioCue${idx}.cs`,
      `namespace Game.Audio { public class AudioCue${idx} { public void PlayHitSound() {} } }\n`,
      makeGuid("d40000000000000000000000", i),
    );
  }

  // LFS-tracked binary assets + .meta (stored via clean filter as small pointers in git odb)
  for (let i = 1; i <= counts.chars; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Art/Characters/CharModel${idx}.fbx`,
      `SYNTHETIC_FBX_CHAR_${idx}`,
      makeGuid("e50000000000000000000000", i),
    );
  }
  for (let i = 1; i <= counts.envs; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Art/Environments/EnvTex${idx}.png`,
      `SYNTHETIC_PNG_ENV_${idx}`,
      makeGuid("e60000000000000000000000", i),
    );
  }
  for (let i = 1; i <= counts.videos; i += 1) {
    const idx = String(i).padStart(2, "0");
    writeFileWithMeta(
      repoDir,
      `Assets/Video/Cutscene${idx}.mp4`,
      `SYNTHETIC_MP4_CUTSCENE_${idx}`,
      makeGuid("e70000000000000000000000", i),
    );
  }

  const skipEnv = { GIT_LFS_SKIP_SMUDGE: "1" };
  runGit(repoDir, ["add", "."], skipEnv);
  runGit(repoDir, ["commit", "-q", "-m", "initial synthetic unity lfs repo"], skipEnv);
  runGit(
    repoDir,
    ["-c", "protocol.file.allow=always", "submodule", "add", "-q", bareSubDir, "Submodules/SharedTooling"],
    skipEnv,
  );
  runGit(repoDir, ["commit", "-q", "-m", "add shared tooling submodule"], skipEnv);
  resetSmudgeLog(smudgeLogPath);

  return {
    repoDir,
    smudgeLogPath,
    lfsAssetCount,
    submodulePath: "Submodules/SharedTooling",
    usingRealGitLfs,
  };
}

function insertProjectAndTicketRows(
  db: ReturnType<typeof openDatabase>,
  projectId: string,
  repoDir: string,
  ticketId: string,
): void {
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO projects (id, slug, name, engine_type, created_at, updated_at)
     VALUES (?, ?, ?, 'unity', ?, ?)`,
  ).run(projectId, `proj-${projectId}`, `Bench Unity ${projectId}`, now, now);
  db.prepare(
    `INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at)
     VALUES (?, ?, 'idle', ?, ?)`,
  ).run(projectId, repoDir, now, now);
  db.prepare(
    `INSERT OR IGNORE INTO scheduling_tickets (
       id, project_id, title, mandate, role_label, status, workspace_mode, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'Developer', 'queued', 'isolated_worktree', ?, ?)`,
  ).run(ticketId, projectId, `Ticket ${ticketId}`, `Mandate ${ticketId}`, now, now);
}

class ScriptableBotDriver implements BotDriver {
  readonly driverName = "scriptable-bot-w4";
  calls: BotDriverTurnRequest[] = [];
  handler?: (req: BotDriverTurnRequest, idx: number) => Promise<BotDriverTurnResult>;

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    const idx = this.calls.length;
    this.calls.push(req);
    if (this.handler) return this.handler(req, idx);
    return {
      outputText: "你好！我在的，请问今天想推进什么任务？",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 42,
      outputTokens: 16,
      totalTokens: 58,
      estimatedCostUsd: 0.001,
    };
  }
}

describe("Wave 4 — Synthetic Unity+LFS Before-vs-After Benchmark & Scenarios A-H E2E", () => {
  const suiteTmpDirs: string[] = [];
  const { cleanups, runAll } = createCleanupStack();

  beforeEach(() => {
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("GIT_CONFIG_GLOBAL", NULL_GIT_CONFIG);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    invalidatePreflightCache();
    clearWorkspaceProfileCache();
    await runAll();
  });

  afterAll(() => {
    while (suiteTmpDirs.length > 0) {
      const dir = suiteTmpDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    suiteTmpDirs.push(dir);
    return dir;
  }

  it(
    "Benchmark: compares legacy full checkout vs shared_readonly, sparse_worktree, adaptive_worktree + expandPaths, and concurrent 3RO+1W",
    { timeout: 60_000 },
    async () => {
      const baseDir = makeTempDir("gs-sched-w4-bench-");
      const dataDir = path.join(baseDir, "data");
      fs.mkdirSync(dataDir, { recursive: true });

      const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir);
      const profile = await detectProjectWorkspaceProfile(synth.repoDir);
      expect(profile.isUnityProject).toBe(true);
      expect(profile.usesGitLfs).toBe(true);
      expect(profile.submodules).toContain(synth.submodulePath);

      const db = openDatabase(path.join(dataDir, "studio.db"));
      runMigrations(db);
      cleanups.push(async () => db.close());

      const manager = new WorkspaceManager({
        db,
        dataDir,
        hasGitLfsOverride: false,
        minFreeDiskGbOverride: 0,
      });

      const projectId = "proj-w4-bench";

      // 1. Legacy baseline full checkout (NO --no-checkout, NO GIT_LFS_SKIP_SMUDGE=1)
      const legacyWtPath = path.join(baseDir, "legacy-full-wt");
      resetSmudgeLog(synth.smudgeLogPath);
      const legacyStart = performance.now();
      runGit(
        synth.repoDir,
        ["worktree", "add", "-q", legacyWtPath, "-b", "legacy-full-bench", "HEAD"],
        { GIT_LFS_SKIP_SMUDGE: "0" },
      );
      const legacyLatencyMs = Math.round((performance.now() - legacyStart) * 100) / 100;
      const legacyStats = measureWorktreeDiskStats(legacyWtPath);
      const legacySmudges = readSmudgeInvocations(synth.smudgeLogPath).length;
      expect(legacyStats.bytes).toBeGreaterThanOrEqual(200 * 1024 * 1024);
      expect(legacyStats.files).toBeGreaterThanOrEqual(600);
      expect(legacySmudges).toBe(synth.lfsAssetCount);

      // Immediately free legacy full checkout payload before running new modes
      runGit(synth.repoDir, ["worktree", "remove", "--force", legacyWtPath]);
      runGit(synth.repoDir, ["branch", "-D", "legacy-full-bench"]);

      // 2. shared_readonly
      insertProjectAndTicketRows(db, projectId, synth.repoDir, "tkt-bench-ro");
      resetSmudgeLog(synth.smudgeLogPath);
      const roStart = performance.now();
      const roLease = await manager.prepareWorkspace({
        projectId,
        projectRoot: synth.repoDir,
        ticketId: "tkt-bench-ro",
        requestedMode: "shared_readonly",
        readOnlySandboxLevel: "strict",
      });
      const roLatencyMs = Math.round((performance.now() - roStart) * 100) / 100;
      const roSmudges = readSmudgeInvocations(synth.smudgeLogPath).length;
      expect(roLease.mode).toBe("shared_readonly");
      expect(roLease.actualDiskBytes).toBe(0);
      expect(roLease.checkedOutFiles).toBe(0);
      expect(roLease.branchName).toBeNull();
      expect(roSmudges).toBe(0);
      expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "worktrees"))).toBe(false);
      manager.releaseLeaseLock(roLease.workspaceId);

      // 3. sparse_worktree targeting Assets/Scripts/Combat
      insertProjectAndTicketRows(db, projectId, synth.repoDir, "tkt-bench-sparse");
      resetSmudgeLog(synth.smudgeLogPath);
      const sparseStart = performance.now();
      const sparseLease = await manager.prepareWorkspace({
        projectId,
        projectRoot: synth.repoDir,
        ticketId: "tkt-bench-sparse",
        slug: "combat-sparse",
        requestedMode: "sparse_worktree",
        targetPaths: ["Assets/Scripts/Combat"],
        lfsMode: "skip",
      });
      const sparseLatencyMs = Math.round((performance.now() - sparseStart) * 100) / 100;
      const sparseStats = measureWorktreeDiskStats(sparseLease.rootPath);
      const sparseSmudges = readSmudgeInvocations(synth.smudgeLogPath).length;
      const diskReductionPct =
        Math.round((1 - sparseStats.bytes / legacyStats.bytes) * 10000) / 100;
      const fileRatioPct =
        Math.round((sparseStats.files / legacyStats.files) * 10000) / 100;

      expect(sparseStats.bytes).toBeLessThan(legacyStats.bytes * 0.05);
      expect(sparseStats.files).toBeLessThan(legacyStats.files * 0.30);
      expect(sparseSmudges).toBe(0);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Combat/CombatSkill01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Combat/CombatSkill01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Core/CoreSystem01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Core/CoreSystem01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Combat.meta"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Core.meta"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Packages/manifest.json"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "ProjectSettings/ProjectVersion.txt"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Audio/AudioCue01.cs"))).toBe(false);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/UI/UiWidget01.cs"))).toBe(false);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Art/Characters/CharModel01.fbx"))).toBe(false);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Video/Cutscene01.mp4"))).toBe(false);

      const mainSparseFlag = await runGitExec(
        synth.repoDir,
        ["config", "--local", "--get", "core.sparseCheckout"],
        { throwOnError: false },
      );
      expect(mainSparseFlag.stdout).not.toBe("true");
      manager.releaseLeaseLock(sparseLease.workspaceId);

      // 4. adaptive_worktree + incremental expandPaths(['Assets/Scripts/Audio'])
      insertProjectAndTicketRows(db, projectId, synth.repoDir, "tkt-bench-adaptive");
      resetSmudgeLog(synth.smudgeLogPath);
      const adaptiveStart = performance.now();
      const adaptiveLease = await manager.prepareWorkspace({
        projectId,
        projectRoot: synth.repoDir,
        ticketId: "tkt-bench-adaptive",
        slug: "combat-adaptive",
        requestedMode: "adaptive_worktree",
        targetPaths: ["Assets/Scripts/Combat"],
        lfsMode: "skip",
      });
      const adaptiveLatencyMs = Math.round((performance.now() - adaptiveStart) * 100) / 100;
      const adaptiveBefore = measureWorktreeDiskStats(adaptiveLease.rootPath);

      const expandStart = performance.now();
      const expandRes = await manager.expandPaths(
        adaptiveLease.workspaceId,
        ["Assets/Scripts/Audio"],
        { includeMeta: true, resolveAsmdef: true, reason: "benchmark audio expand" },
      );
      const expandLatencyMs = Math.round((performance.now() - expandStart) * 100) / 100;
      const adaptiveAfter = measureWorktreeDiskStats(adaptiveLease.rootPath);
      const adaptiveSmudges = readSmudgeInvocations(synth.smudgeLogPath).length;
      expect(expandRes.ok).toBe(true);
      expect(adaptiveAfter.files - adaptiveBefore.files).toBeGreaterThan(0);
      expect(adaptiveAfter.bytes - adaptiveBefore.bytes).toBeGreaterThan(0);
      expect(fs.existsSync(path.join(adaptiveLease.rootPath, "Assets/Scripts/Audio/AudioCue01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(adaptiveLease.rootPath, "Assets/Scripts/Audio/AudioCue01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(adaptiveLease.rootPath, "Assets/Scripts/Audio.meta"))).toBe(true);
      expect(adaptiveSmudges).toBe(0);

      const mainSparseFlagAfterExpand = await runGitExec(
        synth.repoDir,
        ["config", "--local", "--get", "core.sparseCheckout"],
        { throwOnError: false },
      );
      expect(mainSparseFlagAfterExpand.stdout).not.toBe("true");
      manager.releaseLeaseLock(adaptiveLease.workspaceId);

      // 5. Concurrency benchmark: 3 concurrent shared_readonly + 1 sparse_worktree
      for (const id of ["tkt-conc-ro1", "tkt-conc-ro2", "tkt-conc-ro3", "tkt-conc-w1"]) {
        insertProjectAndTicketRows(db, projectId, synth.repoDir, id);
      }
      resetSmudgeLog(synth.smudgeLogPath);
      const concOrigin = performance.now();
      const [cRo1, cRo2, cRo3, cWrite] = await Promise.all([
        (async () => {
          const lease = await manager.prepareWorkspace({
            projectId,
            projectRoot: synth.repoDir,
            ticketId: "tkt-conc-ro1",
            requestedMode: "shared_readonly",
            readOnlySandboxLevel: "strict",
          });
          return { lease, elapsedMs: Math.round((performance.now() - concOrigin) * 100) / 100 };
        })(),
        (async () => {
          const lease = await manager.prepareWorkspace({
            projectId,
            projectRoot: synth.repoDir,
            ticketId: "tkt-conc-ro2",
            requestedMode: "shared_readonly",
            readOnlySandboxLevel: "strict",
          });
          return { lease, elapsedMs: Math.round((performance.now() - concOrigin) * 100) / 100 };
        })(),
        (async () => {
          const lease = await manager.prepareWorkspace({
            projectId,
            projectRoot: synth.repoDir,
            ticketId: "tkt-conc-ro3",
            requestedMode: "shared_readonly",
            readOnlySandboxLevel: "strict",
          });
          return { lease, elapsedMs: Math.round((performance.now() - concOrigin) * 100) / 100 };
        })(),
        (async () => {
          const lease = await manager.prepareWorkspace({
            projectId,
            projectRoot: synth.repoDir,
            ticketId: "tkt-conc-w1",
            slug: "concurrent-sparse",
            requestedMode: "sparse_worktree",
            targetPaths: ["Assets/Scripts/UI"],
            lfsMode: "skip",
          });
          return { lease, elapsedMs: Math.round((performance.now() - concOrigin) * 100) / 100 };
        })(),
      ]);
      const concSmudges = readSmudgeInvocations(synth.smudgeLogPath).length;
      expect(cRo1.lease.lockMode).toBe("shared_read");
      expect(cRo2.lease.lockMode).toBe("shared_read");
      expect(cRo3.lease.lockMode).toBe("shared_read");
      expect(cWrite.lease.lockMode).toBe("exclusive_write");
      const roMaxMs = Math.max(cRo1.elapsedMs, cRo2.elapsedMs, cRo3.elapsedMs);
      expect(roMaxMs).toBeLessThan(1000);
      expect(
        new Set([
          cRo1.lease.runtimeEnv.runtimeRoot,
          cRo2.lease.runtimeEnv.runtimeRoot,
          cRo3.lease.runtimeEnv.runtimeRoot,
        ]).size,
      ).toBe(3);
      expect(concSmudges).toBe(0);
      manager.releaseLeaseLock(cRo1.lease.workspaceId);
      manager.releaseLeaseLock(cRo2.lease.workspaceId);
      manager.releaseLeaseLock(cRo3.lease.workspaceId);
      manager.releaseLeaseLock(cWrite.lease.workspaceId);

      const metrics = {
        syntheticRepo: {
          lfsAssetCount: synth.lfsAssetCount,
          lfsPayloadBytesPerAsset: LFS_PAYLOAD_BYTES,
          coreCs: 30,
          uiCs: 40,
          uiLua: 10,
          combatCs: 25,
          audioCs: 15,
          submodule: synth.submodulePath,
          usingRealGitLfs: synth.usingRealGitLfs,
        },
        legacyFullCheckout: {
          latencyMs: legacyLatencyMs,
          diskBytes: legacyStats.bytes,
          checkedOutFiles: legacyStats.files,
          smudgeCount: legacySmudges,
        },
        sharedReadonly: {
          latencyMs: roLatencyMs,
          diskBytes: roLease.actualDiskBytes,
          checkedOutFiles: roLease.checkedOutFiles,
          smudgeCount: roSmudges,
        },
        sparseWorktreeCombat: {
          latencyMs: sparseLatencyMs,
          diskBytes: sparseStats.bytes,
          diskReductionPct,
          checkedOutFiles: sparseStats.files,
          fileRatioPct,
          smudgeCount: sparseSmudges,
          mainRepoSparseFlag: mainSparseFlag.stdout || "unset",
        },
        adaptiveWorktreeCombatPlusAudioExpand: {
          prepLatencyMs: adaptiveLatencyMs,
          beforeFiles: adaptiveBefore.files,
          beforeBytes: adaptiveBefore.bytes,
          expandLatencyMs,
          afterFiles: adaptiveAfter.files,
          afterBytes: adaptiveAfter.bytes,
          deltaFiles: adaptiveAfter.files - adaptiveBefore.files,
          deltaBytes: adaptiveAfter.bytes - adaptiveBefore.bytes,
          smudgeCount: adaptiveSmudges,
          mainRepoSparseFlag: mainSparseFlagAfterExpand.stdout || "unset",
        },
        concurrency3RoPlus1Sparse: {
          roElapsedMs: [cRo1.elapsedMs, cRo2.elapsedMs, cRo3.elapsedMs],
          roMaxMs,
          writeSparseElapsedMs: cWrite.elapsedMs,
          smudgeCount: concSmudges,
        },
      };
      console.log(`[SCHED_W4_BENCHMARK_JSON] ${JSON.stringify(metrics)}`);
    },
  );

  it("Scenario A: greeting '你好' responds cleanly with 0 missions, 0 work items, and 0 worker tickets", async () => {
    const tmp = makeTempDir("gs-sched-w4-sca-");
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(ws, { recursive: true });
    const fakeBot = new ScriptableBotDriver();
    const fakeAcp = new FakeAcpDriver();

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "w4-sca-secret-0123456789abcdef012345",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: fakeAcp, botDriver: fakeBot, deferBackgroundStart: false },
    );
    cleanups.push(async () => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: `w4-sca-${Math.random().toString(36).slice(2, 7)}`,
        name: "Scenario A Project",
        engineType: "unity",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(pRes.statusCode).toBe(201);
    const projectId = pRes.json().project.id as string;
    server.db
      .prepare(
        "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(projectId, ws, Date.now(), Date.now());
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName || "项目主管",
    );

    const postRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie },
      payload: { msgType: "chat", bodyMd: "你好" },
    });
    expect(postRes.statusCode).toBe(201);
    expect(postRes.json().missionId).toBeUndefined();

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0];
      return turn?.status === "completed";
    }, 5000, "Scenario A supervisor reply");

    const turn = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0]!;
    expect(fakeBot.calls[0]!.prompt).toContain("严禁输出 NO_REPLY");
    const replyMsg = server.db
      .prepare(
        "SELECT body_md, msg_type FROM org_messages WHERE project_id = ? AND idempotency_key = ?",
      )
      .get(projectId, `bot-turn-reply:${turn.id}`) as
      | { body_md: string; msg_type: string }
      | undefined;
    expect(replyMsg?.msg_type).toBe("chat");
    expect(replyMsg?.body_md).toContain("你好");

    expect(
      (
        server.db
          .prepare("SELECT COUNT(*) AS cnt FROM supervisor_missions WHERE project_id = ?")
          .get(projectId) as { cnt: number }
      ).cnt,
    ).toBe(0);
    expect(server.ctx.workItemService.listWorkItems(projectId)).toHaveLength(0);
    expect(
      (
        server.db
          .prepare("SELECT COUNT(*) AS cnt FROM scheduling_tickets WHERE project_id = ?")
          .get(projectId) as { cnt: number }
      ).cnt,
    ).toBe(0);
  });

  it(
    "Scenario B: read-only UI architecture summary uses shared_readonly, 0 worktrees, 0 smudges, untouched scratch.txt, isolated report",
    { timeout: 20_000 },
    async () => {
    const baseDir = makeTempDir("gs-sched-w4-scb-");
    const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir, {
      lfsCounts: { chars: 4, envs: 4, videos: 2 },
    });
    const scratchPath = path.join(synth.repoDir, "scratch.txt");
    fs.writeFileSync(scratchPath, "user wip note\n", "utf8");

    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupServer({
      prefix: "gs-sched-w4-scb-srv-",
      driver: fakeDriver,
      withGitRepo: false,
      login: true,
      createProject: {
        name: "Scenario B Unity",
        engineType: "unity",
        localPath: synth.repoDir,
        autoStart: false,
      },
      cleanups,
    });

    const createWtSpy = vi.spyOn(server.schedulingOrchestrator.worktrees, "createWorktree");
    let roTicketId = "";
    let readUiContent = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: "总结当前项目的 UI 架构",
            mandate: "请帮我总结当前项目的 UI 架构",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      roTicketId = res.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      const file = (await callMcpTool(mcpHttpUrl!, "workspace_read_repo_file", {
        path: "Assets/Scripts/UI/UiWidget01.cs",
      })) as { content?: string };
      readUiContent = file.content ?? "";
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "UI architecture summarized cleanly",
        taskReport: {
          reportType: "research",
          executiveSummary: "UI architecture consists of 40 C# widgets and 10 Lua panels referencing Game.Core.",
        },
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请帮我总结当前项目的 UI 架构" }),
    });

    await vi.waitFor(
      () => {
        expect(roTicketId).not.toBe("");
        const t = server.schedulingOrchestrator.engine.getTicket(roTicketId);
        expect(t?.status).toBe("merged");
        expect(t?.executionPhase).toBe("completed");
      },
      { timeout: 6000 },
    );

    const t = server.schedulingOrchestrator.engine.getTicket(roTicketId)!;
    expect(t.requestedWorkspaceMode).toBe("shared_readonly");
    expect(t.accessMode).toBe("readonly");
    expect(t.branchName).toBeNull();
    expect(readUiContent).toContain("UiWidget01");
    expect(createWtSpy).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "worktrees"))).toBe(false);
    expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "skills"))).toBe(false);
    expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "task-reports"))).toBe(false);
    expect(readSmudgeInvocations(synth.smudgeLogPath)).toHaveLength(0);
    expect(fs.readFileSync(scratchPath, "utf8")).toBe("user wip note\n");
    expect(
      (
        server.db
          .prepare("SELECT COUNT(*) AS cnt FROM scheduling_merge_queue WHERE ticket_id = ?")
          .get(roTicketId) as { cnt: number }
      ).cnt,
    ).toBe(0);

    const roReportsDir = server.schedulingOrchestrator.workspaceManager.resolveWorkerRuntimeEnv(
      projectId,
      roTicketId,
      1,
    ).reportsDir;
    expect(listFilesRecursive(roReportsDir).length).toBeGreaterThan(0);
  });

  it(
    "Scenario C: scoped combat edit uses sparse_worktree with Combat+Core+Packages+ProjectSettings+.meta and 0 Art/Video/LFS smudges",
    { timeout: 20_000 },
    async () => {
    const baseDir = makeTempDir("gs-sched-w4-scc-");
    const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir, {
      lfsCounts: { chars: 4, envs: 4, videos: 2 },
    });

    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupServer({
      prefix: "gs-sched-w4-scc-srv-",
      driver: fakeDriver,
      withGitRepo: false,
      login: true,
      createProject: {
        name: "Scenario C Combat",
        engineType: "unity",
        localPath: synth.repoDir,
        autoStart: false,
      },
      cleanups,
    });

    let ticketId = "";
    let observedCwd = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: "修改战斗技能逻辑",
            mandate: "请修改 Assets/Scripts/Combat/CombatSkill01.cs 的技能伤害计算逻辑",
            taskType: "coding",
            workspaceMode: "sparse_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = res.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      observedCwd = cwd;
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Combat/CombatSkill01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Combat/CombatSkill01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Core/CoreSystem01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Core/CoreSystem01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Packages/manifest.json"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "ProjectSettings/ProjectVersion.txt"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Audio/AudioCue01.cs"))).toBe(false);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/UI/UiWidget01.cs"))).toBe(false);
      expect(fs.existsSync(path.join(cwd, "Assets/Art/Characters/CharModel01.fbx"))).toBe(false);
      expect(fs.existsSync(path.join(cwd, "Assets/Video/Cutscene01.mp4"))).toBe(false);

      fs.writeFileSync(
        path.join(cwd, "Assets/Scripts/Combat/CombatSkill01.cs"),
        "namespace Game.Combat { public class CombatSkill01 { public int Damage = 25; } }\n",
        "utf8",
      );
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Updated CombatSkill01 damage calculation",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "帮我修改战斗技能逻辑" }),
    });

    await vi.waitFor(
      () => {
        expect(ticketId).not.toBe("");
        expect(server.schedulingOrchestrator.engine.getTicket(ticketId)?.status).toBe("merged");
      },
      { timeout: 8000 },
    );

    const t = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    expect(t.requestedWorkspaceMode).toBe("sparse_worktree");
    expect(observedCwd).not.toBe(synth.repoDir);
    expect(readSmudgeInvocations(synth.smudgeLogPath)).toHaveLength(0);
    expect(
      runGit(synth.repoDir, ["show", "HEAD:Assets/Scripts/Combat/CombatSkill01.cs"]),
    ).toContain("Damage = 25");
  });

  it(
    "Scenario D: mid-task missing module discovery via tree/git-show read/expand_paths continues in same session without restart",
    { timeout: 20_000 },
    async () => {
    const baseDir = makeTempDir("gs-sched-w4-scd-");
    const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir, {
      lfsCounts: { chars: 4, envs: 4, videos: 2 },
    });

    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupServer({
      prefix: "gs-sched-w4-scd-srv-",
      driver: fakeDriver,
      withGitRepo: false,
      login: true,
      createProject: {
        name: "Scenario D Adaptive",
        engineType: "unity",
        localPath: synth.repoDir,
        autoStart: false,
      },
      cleanups,
    });

    let ticketId = "";
    let workerSessions = 0;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: "战斗技能接入命中音效",
            mandate: "先修改 Assets/Scripts/Combat/CombatSkill01.cs，再按需读取并接入缺失的音频模块",
            taskType: "coding",
            workspaceMode: "adaptive_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = res.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      workerSessions += 1;
      const treeRes = (await callMcpTool(mcpHttpUrl!, "workspace_list_repo_tree", {
        prefix: "Assets/Scripts/Audio",
      })) as { entries: Array<{ path: string; checkedOut: boolean }> };
      const cueEntry = treeRes.entries.find((e) => e.path === "Assets/Scripts/Audio/AudioCue01.cs");
      expect(cueEntry?.checkedOut).toBe(false);

      const readRes = (await callMcpTool(mcpHttpUrl!, "workspace_read_repo_file", {
        path: "Assets/Scripts/Audio/AudioCue01.cs",
      })) as { source: string; checkedOut: boolean; content: string };
      expect(readRes.source).toBe("git_object");
      expect(readRes.checkedOut).toBe(false);
      expect(readRes.content).toContain("PlayHitSound");

      const expandRes = (await callMcpTool(mcpHttpUrl!, "workspace_expand_paths", {
        paths: ["Assets/Scripts/Audio"],
        includeMeta: true,
        reason: "wire combat hit sound",
      })) as { ok: boolean };
      expect(expandRes.ok).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Audio/AudioCue01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Audio/AudioCue01.cs.meta"))).toBe(true);
      expect(fs.existsSync(path.join(cwd, "Assets/Scripts/Audio.meta"))).toBe(true);

      fs.writeFileSync(
        path.join(cwd, "Assets/Scripts/Combat/CombatSkill01.cs"),
        "namespace Game.Combat { public class CombatSkill01 { public int Damage = 33; } }\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(cwd, "Assets/Scripts/Audio/AudioCue01.cs"),
        "namespace Game.Audio { public class AudioCue01 { public void PlayHitSound() { /* wired */ } } }\n",
        "utf8",
      );
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Expanded Audio module mid-task and wired hit sound",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "给 Assets/Scripts/Combat 接入命中音效" }),
    });

    await vi.waitFor(
      () => {
        expect(ticketId).not.toBe("");
        expect(server.schedulingOrchestrator.engine.getTicket(ticketId)?.status).toBe("merged");
      },
      { timeout: 8000 },
    );

    expect(workerSessions).toBe(1);
    expect(readSmudgeInvocations(synth.smudgeLogPath)).toHaveLength(0);
    expect(
      runGit(synth.repoDir, ["show", "HEAD:Assets/Scripts/Audio/AudioCue01.cs"]),
    ).toContain("/* wired */");
  });

  it(
    "Scenario E: auth failure fails fast in Pre-Flight (0 worktrees) and routes runtime -32000 to waiting_auth_recovery + resume-in-place",
    { timeout: 25_000 },
    async () => {
    // Part E1: Pre-Flight auth failure
    {
      const secret1 = "sk-ant-w4-e1-secret1234567890";
      const fakeDriver = new FakeAcpDriver();
      let starts = 0;
      fakeDriver.onWorkerSession = async () => {
        starts += 1;
      };
      const { server, httpBase, cookie, projectId } = await setupServer({
        prefix: "gs-sched-w4-sce1-",
        driver: fakeDriver,
        withGitRepo: true,
        login: true,
        createProject: { name: "Scenario E1 Auth", engineType: "web", autoStart: false },
        schedulingOptions: {
          checkAuthReadiness: async () => ({
            ok: false,
            category: "auth_failed",
            reason: `invalid credential Bearer ${secret1}`,
          }),
        },
        cleanups,
      });
      const createWtSpy = vi.spyOn(server.schedulingOrchestrator.worktrees, "createWorktree");

      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: extractTriggerId(prompt),
              title: "E1 preflight auth test",
              mandate: "Modify README.md",
              taskType: "coding",
            },
          ],
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Modify README.md" }),
      });

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const raw = await res.text();
          expect(raw).not.toContain(secret1);
          const json = JSON.parse(raw) as {
            tickets: Array<{ status: string; executionPhase?: string; errorCategory?: string }>;
          };
          expect(json.tickets[0]?.status).toBe("blocked");
          expect(json.tickets[0]?.executionPhase).toBe("waiting_auth_recovery");
          expect(json.tickets[0]?.errorCategory).toBe("auth_failed");
        },
        { timeout: 4000 },
      );

      expect(createWtSpy).not.toHaveBeenCalled();
      expect(starts).toBe(0);
      await runAll();
      invalidatePreflightCache();
    }

    // Part E2: Runtime -32000 -> waiting_auth_recovery (never waiting_network) -> resume-in-place
    {
      const secret2 = "sk-live-w4-e2-secret9876543210";
      const fakeDriver = new FakeAcpDriver();
      let probeCalls = 0;
      let authHealthy = true;
      let throwAuth = true;

      const { server, httpBase, cookie, projectId } = await setupServer({
        prefix: "gs-sched-w4-sce2-",
        driver: fakeDriver,
        withGitRepo: true,
        login: true,
        createProject: { name: "Scenario E2 Auth", engineType: "web", autoStart: false },
        schedulingOptions: {
          connectivityProbe: {
            check: async () => {
              probeCalls += 1;
              return { reachable: false, detail: "offline" };
            },
          },
          checkAuthReadiness: async () =>
            authHealthy
              ? { ok: true }
              : { ok: false, category: "auth_failed", reason: `still unauth Bearer ${secret2}` },
        },
        cleanups,
      });

      const wiRes = await fetch(`${httpBase}/api/projects/${projectId}/work-items`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ title: "E2 Work Item", itemType: "task" }),
      });
      const wiJson = (await wiRes.json()) as { item?: { id: string }; id?: string };
      const workItemId = wiJson.item?.id ?? wiJson.id ?? null;

      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: extractTriggerId(prompt),
              title: "E2 runtime auth test",
              mandate: "Modify README.md with auth recovery note",
              taskType: "coding",
              workspaceMode: "isolated_worktree",
            },
          ],
        });
      };

      let resumedCwd = "";
      fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
        if (throwAuth) {
          throw new AcpRpcError(
            -32000,
            `provider authentication required: Bearer ${secret2}`,
            { apiKey: secret2 },
          );
        }
        resumedCwd = cwd;
        fs.writeFileSync(path.join(cwd, "README.md"), "# Game\nRecovered cleanly\n", "utf8");
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "Finished in exact preserved workspace",
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Update README.md" }),
      });

      let ticketId = "";
      let origWsId: string | null = null;
      let origWtPath: string | null = null;
      let providerId = "";

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const raw = await res.text();
          expect(raw).not.toContain(secret2);
          const json = JSON.parse(raw) as {
            tickets: Array<{
              id: string;
              providerId: string;
              status: string;
              executionPhase?: string;
              errorCategory?: string;
              worktreeGcAfter?: number | null;
              workspaceId?: string | null;
              worktreePath?: string | null;
            }>;
          };
          const t = json.tickets[0];
          expect(t?.status).toBe("blocked");
          expect(t?.executionPhase).toBe("waiting_auth_recovery");
          expect(t?.errorCategory).toBe("auth_failed");
          expect(t?.worktreeGcAfter ?? null).toBeNull();
          ticketId = t!.id;
          providerId = t!.providerId;
          origWsId = t!.workspaceId ?? null;
          origWtPath = t!.worktreePath ?? null;
        },
        { timeout: 5000 },
      );

      if (workItemId) {
        server.db
          .prepare("UPDATE scheduling_tickets SET item_id = ? WHERE id = ?")
          .run(workItemId, ticketId);
      }

      expect(probeCalls).toBe(0);
      expect(origWtPath).toBeTruthy();
      expect(fs.existsSync(origWtPath!)).toBe(true);
      expect(getProviderDirtyAuthMarker(providerId)?.category).toBe("auth_failed");

      authHealthy = false;
      const conflictRes = await fetch(
        `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/resume-recovery`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ mode: "auth_recovered" }),
        },
      );
      expect(conflictRes.status).toBe(409);
      expect(await conflictRes.text()).not.toContain(secret2);

      authHealthy = true;
      throwAuth = false;
      const resumeRes = await fetch(
        `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/resume-recovery`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ mode: "auth_recovered" }),
        },
      );
      expect(resumeRes.status).toBe(200);
      const resumeJson = (await resumeRes.json()) as {
        ok: boolean;
        ticketId: string;
        ticket: { id: string; workspaceId?: string | null; worktreePath?: string | null };
      };
      expect(resumeJson.ok).toBe(true);
      expect(resumeJson.ticket.id).toBe(ticketId);
      expect(resumeJson.ticket.workspaceId ?? null).toBe(origWsId);
      expect(resumeJson.ticket.worktreePath ?? null).toBe(origWtPath);

      await vi.waitFor(
        () => {
          const t = server.schedulingOrchestrator.engine.getTicket(ticketId);
          expect(t?.status).toBe("merged");
          expect(t?.id).toBe(ticketId);
          if (workItemId) expect(t?.itemId).toBe(workItemId);
          expect(t?.workspaceId ?? null).toBe(origWsId);
          expect(resumedCwd).toBe(origWtPath);
        },
        { timeout: 6000 },
      );
    }
  });

  it(
    "Scenario F: Unity Editor guard blocks sparse_worktree and authorized in-place upgrade to full_worktree preserves commits, edits, and untracked files",
    { timeout: 20_000 },
    async () => {
    const baseDir = makeTempDir("gs-sched-w4-scf-");
    const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir, {
      lfsCounts: { chars: 4, envs: 4, videos: 2 },
    });
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId } = await setupServer({
      prefix: "gs-sched-w4-scf-srv-",
      driver: fakeDriver,
      withGitRepo: false,
      login: true,
      createProject: {
        name: "Scenario F Unity",
        engineType: "unity",
        localPath: synth.repoDir,
        autoStart: false,
      },
      cleanups,
    });

    insertProjectAndTicketRows(server.db, projectId, synth.repoDir, "tkt-scf-1");
    const manager = server.schedulingOrchestrator.workspaceManager;
    const sparseLease = await manager.prepareWorkspace({
      projectId,
      projectRoot: synth.repoDir,
      ticketId: "tkt-scf-1",
      slug: "unity-guard",
      requestedMode: "sparse_worktree",
      targetPaths: ["Assets/Scripts/Combat"],
      lfsMode: "skip",
    });

    // Both WorkspaceManager.assertUnityEditorSafe and standalone DB guard must block sparse_worktree
    expect(() => manager.assertUnityEditorSafe(projectId, sparseLease.rootPath)).toThrowError(
      ServiceError,
    );
    try {
      assertUnityWorkspaceSafetyFromDb(server.db, projectId, sparseLease.rootPath, {
        operation: "launch_editor",
      });
      throw new Error("Expected UNITY_EDITOR_REQUIRES_FULL_WORKSPACE");
    } catch (err) {
      expect((err as ServiceError).code).toBe("UNITY_EDITOR_REQUIRES_FULL_WORKSPACE");
    }

    // Add branch commit + unstaged edit + untracked file before upgrading
    const combatFile = path.join(sparseLease.rootPath, "Assets/Scripts/Combat/CombatSkill01.cs");
    fs.writeFileSync(
      combatFile,
      "namespace Game.Combat { public class CombatSkill01 { public int Damage = 99; } }\n",
      "utf8",
    );
    runGit(sparseLease.rootPath, ["add", "Assets/Scripts/Combat/CombatSkill01.cs"]);
    runGit(sparseLease.rootPath, ["commit", "-q", "-m", "feat(combat): branch commit before full upgrade"]);
    const savedCommitSha = runGit(sparseLease.rootPath, ["rev-parse", "HEAD"]);

    fs.writeFileSync(
      path.join(sparseLease.rootPath, "Assets/Scripts/Core/CoreSystem01.cs"),
      "// unstaged core edit preserved across upgrade\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(sparseLease.rootPath, "unity-verify-note.txt"),
      "preserve untracked note\n",
      "utf8",
    );

    const upgraded = await manager.upgradeWorkspace({
      workspaceId: sparseLease.workspaceId,
      targetMode: "full_worktree",
      fullCheckoutReason: "unity_editor_verification",
      reason: "Upgrade for full Unity Editor verification",
      approvedByUserId: "owner-1",
      lfsMode: "skip",
    });
    expect(upgraded.status).toBe("completed");
    if (upgraded.status === "completed") {
      expect(upgraded.diffTransferMethod).toBe("in_place_expand");
      expect(upgraded.lease.rootPath).toBe(sparseLease.rootPath);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Scripts/Audio/AudioCue01.cs"))).toBe(true);
      expect(fs.existsSync(path.join(sparseLease.rootPath, "Assets/Art/Characters/CharModel01.fbx"))).toBe(true);
      expect(runGit(sparseLease.rootPath, ["rev-parse", "HEAD"])).toBe(savedCommitSha);
      expect(
        fs.readFileSync(path.join(sparseLease.rootPath, "Assets/Scripts/Core/CoreSystem01.cs"), "utf8"),
      ).toContain("unstaged core edit preserved");
      expect(
        fs.readFileSync(path.join(sparseLease.rootPath, "unity-verify-note.txt"), "utf8"),
      ).toBe("preserve untracked note\n");
    }

    // Unity Editor guard now passes cleanly on full_worktree
    expect(() => manager.assertUnityEditorSafe(projectId, sparseLease.rootPath)).not.toThrow();
    expect(() =>
      assertUnityWorkspaceSafetyFromDb(server.db, projectId, sparseLease.rootPath, {
        operation: "launch_editor",
      }),
    ).not.toThrow();
  });

  it(
    "Scenario G: 3 concurrent read-only workers share projectRoot via shared_read with isolated runtimeEnv and intact uncommitted files",
    { timeout: 20_000 },
    async () => {
    const baseDir = makeTempDir("gs-sched-w4-scg-");
    const synth = createSyntheticUnityLfsBenchmarkRepo(baseDir, {
      lfsCounts: { chars: 4, envs: 4, videos: 2 },
    });
    const wipFile = path.join(synth.repoDir, "user-wip.txt");
    fs.writeFileSync(wipFile, "do not disturb\n", "utf8");

    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupServer({
      prefix: "gs-sched-w4-scg-srv-",
      driver: fakeDriver,
      withGitRepo: false,
      login: true,
      createProject: {
        name: "Scenario G Concurrent RO",
        engineType: "unity",
        localPath: synth.repoDir,
        autoStart: false,
      },
      cleanups,
    });

    const ticketIds: string[] = [];
    let activeConcurrent = 0;
    let peakConcurrent = 0;
    let releaseBarrier!: () => void;
    const allThreeInside = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: `只读分析模块 ${ticketIds.length + 1}`,
            mandate: `请只读总结项目架构（批次 ${ticketIds.length + 1}）`,
            workspaceMode: "shared_readonly",
            accessMode: "readonly",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketIds.push(res.results[0]!.ticketId);
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      expect(cwd).toBe(fs.realpathSync(synth.repoDir));
      activeConcurrent += 1;
      peakConcurrent = Math.max(peakConcurrent, activeConcurrent);
      if (activeConcurrent >= 3) {
        releaseBarrier();
      }
      await Promise.race([
        allThreeInside,
        new Promise((r) => setTimeout(r, 3000)),
      ]);
      await callMcpTool(mcpHttpUrl!, "workspace_read_repo_file", {
        path: "Assets/Scripts/Core/CoreSystem01.cs",
      });
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Concurrent read-only analysis complete",
        taskReport: {
          reportType: "research",
          executiveSummary: "Read-only concurrent inspection succeeded with zero workspace writes.",
        },
      });
      activeConcurrent -= 1;
    };

    await Promise.all([1, 2, 3].map((i) =>
      fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: `请只读分析第 ${i} 部分代码结构` }),
      }),
    ));

    await vi.waitFor(
      () => {
        expect(ticketIds).toHaveLength(3);
        for (const id of ticketIds) {
          expect(server.schedulingOrchestrator.engine.getTicket(id)?.status).toBe("merged");
        }
      },
      { timeout: 8000 },
    );

    expect(peakConcurrent).toBe(3);
    expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "worktrees"))).toBe(false);
    expect(fs.existsSync(path.join(synth.repoDir, ".gamestudio", "task-reports"))).toBe(false);
    expect(fs.readFileSync(wipFile, "utf8")).toBe("do not disturb\n");
    expect(readSmudgeInvocations(synth.smudgeLogPath)).toHaveLength(0);

    const reportDirs = ticketIds.map(
      (id) =>
        server.schedulingOrchestrator.workspaceManager.resolveWorkerRuntimeEnv(
          projectId,
          id,
          1,
        ).reportsDir,
    );
    expect(new Set(reportDirs).size).toBe(3);
    for (const dir of reportDirs) {
      expect(listFilesRecursive(dir).length).toBeGreaterThan(0);
    }
  });

  it("Scenario H: missing capability dead-letters on attempt 1, controlled downgrade flags matrix_downgrade_fallback, and readExplorePlans aliases summary_md", async () => {
    const fakeAcp = new FakeAcpDriver();
    const { server, projectId } = await setupServer({
      prefix: "gs-sched-w4-sch-",
      driver: fakeAcp,
      withGitRepo: true,
      login: true,
      createProject: { name: "Scenario H Matrix", engineType: "unity", autoStart: false },
      buildOptions: { deferBackgroundStart: false },
      cleanups,
    });

    // Part H1: Empty v3 model pool -> deterministic 0-retry dead-letter & explore_plans.status='failed'
    server.db
      .prepare(
        `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, dispatcher_agent, updated_at)
         VALUES ('default', 3, ?, 'opencode2', ?)
         ON CONFLICT(id) DO UPDATE SET
           dispatch_schema_version = 3,
           model_pool_json = excluded.model_pool_json,
           updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify({ entries: [] }), Date.now());

    const planFail = server.schedulingOrchestrator.harness.createOrUpdatePlan({
      projectId,
      lane: "L3_tech_explore",
      status: "exploring",
      title: "Scenario H 空池快速失败",
      summary: "Bearer sk-h-secret1234567890",
      proposalMd: "",
      revising: true,
    });

    server.schedulingOrchestrator.effects.enqueue("explore_turn", `exp-h-fail:${planFail.id}`, {
      projectId,
      triggerId: `trg-h-fail-${planFail.id}`,
      text: "帮我设计整套系统方案",
      planId: planFail.id,
      lane: "L3_tech_explore",
    });
    server.schedulingOrchestrator.effects.kick();

    await waitUntil(() => {
      const row = server.db
        .prepare("SELECT status, failure_reason, failed_at FROM explore_plans WHERE id = ?")
        .get(planFail.id) as { status: string; failure_reason: string | null; failed_at: number | null };
      return row.status === "failed";
    }, 5000, "Scenario H explore plan failed");

    const effRow = server.db
      .prepare("SELECT attempts, due_at FROM scheduling_effects WHERE effect_key = ?")
      .get(`exp-h-fail:${planFail.id}`) as { attempts: number; due_at: number };
    expect(effRow.attempts).toBe(1);
    expect(effRow.due_at).toBe(EFFECT_DEAD_LETTER_DUE_AT);

    // Part H2: Controlled pool downgrade sets matrix_downgrade_fallback + degradedFrom
    fakeAcp.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [
          {
            id: "med-only-model",
            label: "Reasoning Medium Only",
            authStatus: "authenticated",
          },
        ],
      },
    ];
    server.db
      .prepare("UPDATE studio_settings SET model_pool_json = ?, updated_at = ? WHERE id = 'default'")
      .run(
        JSON.stringify({
          entries: [
            {
              providerId: "opencode2",
              modelId: "med-only-model",
              cells: { text: "medium", reasoning: "medium", tool_calling: "medium" },
            },
          ],
        }),
        Date.now(),
      );
    fakeAcp.onWorkerSession = async () => ({ text: "可控降级方案草案完成。" });

    const planDown = server.schedulingOrchestrator.harness.createOrUpdatePlan({
      projectId,
      lane: "L3_tech_explore",
      status: "exploring",
      title: "Scenario H 可控降级",
      summary: "测试受控降级提示",
      proposalMd: "",
      revising: true,
    });
    await server.schedulingOrchestrator.handleExploreTurnEffect({
      projectId,
      triggerId: `trg-h-down-${planDown.id}`,
      text: "梳理背包模块",
      planId: planDown.id,
      lane: "L3_tech_explore",
    });

    const evRow = server.db
      .prepare(
        `SELECT payload_json FROM dispatch_execution_events
         WHERE project_id = ? AND kind = 'coordinator_plan_start'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(projectId) as { payload_json: string } | undefined;
    expect(evRow).toBeTruthy();
    const payload = JSON.parse(evRow!.payload_json) as {
      dispatchDecision?: { selectionSource?: string; degradedFrom?: { reasonCode?: string } };
    };
    expect(payload.dispatchDecision?.selectionSource).toBe("matrix_downgrade_fallback");
    expect(payload.dispatchDecision?.degradedFrom?.reasonCode).toBe("matrix_downgrade_fallback");

    // Part H3: readExplorePlans aliases summary === summary_md, redacts secrets, guards __global__
    const plans = server.ctx.memberReadContextGateway.readExplorePlans(projectId) as Array<{
      id: string;
      summary: string;
      summary_md: string;
    }>;
    expect(plans.length).toBeGreaterThanOrEqual(2);
    const failedRead = plans.find((p) => p.id === planFail.id)!;
    expect(failedRead.summary).toBe(failedRead.summary_md);
    expect(failedRead.summary).not.toContain("sk-h-secret1234567890");
    expect(server.ctx.memberReadContextGateway.readExplorePlans("__global__")).toEqual([]);
  });
});
