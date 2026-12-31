import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { WorkspaceSetupPolicy } from "@gamestudio/protocol";
import { logRuntimeEvent } from "../../lib/runtime-log.js";
import { getDefaultLocalDiagnosticLogger } from "../../diagnostics/index.js";
import { buildSanitizedSubprocessEnv } from "../acp-client.js";

export interface RunProjectWorktreeSetupHooksInput {
  projectRoot: string;
  worktreePath: string;
  branchName?: string | null;
  baseCommitSha?: string | null;
  targetBranch?: string | null;
  runtimeTmpDir?: string | null;
  setupPolicy?: WorkspaceSetupPolicy | null;
  policyDefault?: WorkspaceSetupPolicy | null;
  timeoutSec?: number | null;
}

export interface RunProjectWorktreeSetupHooksResult {
  ran: boolean;
  skipped: boolean;
  hooksExecuted: string[];
}

function isContainedInside(rootReal: string, candidateReal: string): boolean {
  const r = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  const c = process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
  return c === r || c.startsWith(r + path.sep);
}

function resolveRegularHookFile(rootReal: string, relFile: string): string | null {
  const absCandidate = path.join(rootReal, ".gamestudio", relFile);
  if (!fs.existsSync(absCandidate)) return null;
  const lstat = fs.lstatSync(absCandidate);
  if (lstat.isSymbolicLink() || !lstat.isFile()) return null;
  const real = fs.realpathSync(absCandidate);
  if (!isContainedInside(rootReal, real)) return null;
  return real;
}

function execHookAsync(
  bin: string,
  args: string[],
  options: {
    cwd: string;
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
  },
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        env: options.env,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      },
    );
  });
}

function resolveEffectiveSetupPolicy(
  explicit: WorkspaceSetupPolicy | null | undefined,
  policyDefault: WorkspaceSetupPolicy | null | undefined,
): "run" | "skip" {
  if (explicit === "skip") return "skip";
  if (explicit === "run") return "run";
  if (policyDefault === "skip") return "skip";
  return "run";
}

/**
 * Runs generic, engine-agnostic project-defined worktree initialization hooks
 * located under `<projectRoot>/.gamestudio/`:
 *   1. `worktree-setup.sh` (POSIX shell script)
 *   2. `worktree-setup.mjs` (cross-platform Node ESM script)
 *   3. `worktree-prepare.json` (`{ command?, commands?: [{ command, timeoutSec? }] }`, max 5)
 *
 * Host runtime port/secret env vars are stripped before execution so project
 * hooks and tests never collide with a live control-plane server.
 */
export async function runProjectWorktreeSetupHooks(
  input: RunProjectWorktreeSetupHooksInput,
): Promise<RunProjectWorktreeSetupHooksResult> {
  const setupSpan = getDefaultLocalDiagnosticLogger().startSpan({
    domain: "worker",
    event: "worker.workspace_setup",
    level: "debug",
    payload: {
      phase: "setup_hooks",
      branchName: input.branchName ?? null,
      worktreePath: input.worktreePath,
    },
  });
  const effectivePolicy = resolveEffectiveSetupPolicy(
    input.setupPolicy,
    input.policyDefault,
  );
  if (effectivePolicy === "skip") {
    logRuntimeEvent("info", "worktree.setup", "setup_hook_skipped", {
      worktreePath: input.worktreePath,
      reason: "policy_skip",
    });
    setupSpan.end({
      message: "setup hooks skipped by policy",
      payload: { skipped: true, hooksExecuted: [] },
    });
    return { ran: false, skipped: true, hooksExecuted: [] };
  }

  const rootReal = fs.realpathSync(input.projectRoot);
  const wtReal = fs.realpathSync(input.worktreePath);
  const timeoutSecRaw =
    typeof input.timeoutSec === "number" && Number.isFinite(input.timeoutSec)
      ? input.timeoutSec
      : 60;
  const defaultTimeoutMs = Math.min(Math.max(Math.round(timeoutSecRaw) * 1000, 1000), 300_000);

  const hookEnv = buildSanitizedSubprocessEnv(process.env, {
    GAMESTUDIO_PROJECT_ROOT: rootReal,
    GAMESTUDIO_WORKTREE_PATH: wtReal,
    ...(input.branchName ? { GAMESTUDIO_WORKTREE_BRANCH: input.branchName } : {}),
    ...(input.baseCommitSha ? { GAMESTUDIO_BASE_COMMIT: input.baseCommitSha } : {}),
    ...(input.targetBranch ? { GAMESTUDIO_TARGET_BRANCH: input.targetBranch } : {}),
    ...(input.runtimeTmpDir ? { TMPDIR: input.runtimeTmpDir } : {}),
  });

  const hooksExecuted: string[] = [];

  // 1. Optional POSIX shell hook: .gamestudio/worktree-setup.sh
  const shHook = resolveRegularHookFile(rootReal, "worktree-setup.sh");
  if (shHook) {
    if (process.platform === "win32") {
      logRuntimeEvent("warn", "worktree.setup", "setup_hook_skipped", {
        hook: ".gamestudio/worktree-setup.sh",
        reason: "posix_only_on_win32",
      });
    } else {
      logRuntimeEvent("info", "worktree.setup", "setup_hook_start", {
        hook: ".gamestudio/worktree-setup.sh",
        worktreePath: wtReal,
      });
      try {
        await execHookAsync("/bin/sh", [shHook], {
          cwd: wtReal,
          timeoutMs: defaultTimeoutMs,
          env: hookEnv,
        });
        hooksExecuted.push(".gamestudio/worktree-setup.sh");
        logRuntimeEvent("info", "worktree.setup", "setup_hook_done", {
          hook: ".gamestudio/worktree-setup.sh",
          worktreePath: wtReal,
        });
      } catch (err) {
        logRuntimeEvent("error", "worktree.setup", "setup_hook_failed", {
          hook: ".gamestudio/worktree-setup.sh",
          worktreePath: wtReal,
          message: err instanceof Error ? err.message : String(err),
        });
        setupSpan.fail(err, { payload: { hook: ".gamestudio/worktree-setup.sh" } });
        throw new Error(
          `Worktree setup hook failed (.gamestudio/worktree-setup.sh): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // 2. Optional cross-platform Node hook: .gamestudio/worktree-setup.mjs
  const mjsHook = resolveRegularHookFile(rootReal, "worktree-setup.mjs");
  if (mjsHook) {
    logRuntimeEvent("info", "worktree.setup", "setup_hook_start", {
      hook: ".gamestudio/worktree-setup.mjs",
      worktreePath: wtReal,
    });
    try {
      await execHookAsync(process.execPath, [mjsHook], {
        cwd: wtReal,
        timeoutMs: defaultTimeoutMs,
        env: hookEnv,
      });
      hooksExecuted.push(".gamestudio/worktree-setup.mjs");
      logRuntimeEvent("info", "worktree.setup", "setup_hook_done", {
        hook: ".gamestudio/worktree-setup.mjs",
        worktreePath: wtReal,
      });
    } catch (err) {
      logRuntimeEvent("error", "worktree.setup", "setup_hook_failed", {
        hook: ".gamestudio/worktree-setup.mjs",
        worktreePath: wtReal,
        message: err instanceof Error ? err.message : String(err),
      });
      setupSpan.fail(err, { payload: { hook: ".gamestudio/worktree-setup.mjs" } });
      throw new Error(
        `Worktree setup hook failed (.gamestudio/worktree-setup.mjs): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 3. Backward-compatible JSON command hook: .gamestudio/worktree-prepare.json
  const prepareConfigPath = resolveRegularHookFile(rootReal, "worktree-prepare.json");
  if (prepareConfigPath) {
    let parsed: {
      command?: string;
      commands?: Array<{ command?: string; timeoutSec?: number }>;
    };
    try {
      parsed = JSON.parse(
        await fs.promises.readFile(prepareConfigPath, "utf8"),
      ) as typeof parsed;
    } catch (err) {
      throw new Error(
        `Worktree prepare config invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const cmds: Array<{ command: string; timeoutSec?: number }> = [];
    if (typeof parsed.command === "string" && parsed.command.trim()) {
      cmds.push({ command: parsed.command });
    }
    if (Array.isArray(parsed.commands)) {
      for (const item of parsed.commands) {
        if (typeof item?.command === "string" && item.command.trim()) {
          cmds.push({ command: item.command, timeoutSec: item.timeoutSec });
        }
      }
    }

    const isWin = process.platform === "win32";
    const shellBin = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/sh";
    for (const item of cmds.slice(0, 5)) {
      const timeoutMs =
        item.timeoutSec !== undefined
          ? Math.min(Math.max(item.timeoutSec * 1000, 1000), 120_000)
          : Math.min(defaultTimeoutMs, 120_000);
      const shellArgs = isWin ? ["/d", "/s", "/c", item.command] : ["-c", item.command];
      logRuntimeEvent("info", "worktree.setup", "setup_hook_start", {
        hook: ".gamestudio/worktree-prepare.json",
        worktreePath: wtReal,
      });
      try {
        await execHookAsync(shellBin, shellArgs, {
          cwd: wtReal,
          timeoutMs,
          env: hookEnv,
        });
        hooksExecuted.push(`.gamestudio/worktree-prepare.json:${item.command}`);
        logRuntimeEvent("info", "worktree.setup", "setup_hook_done", {
          hook: ".gamestudio/worktree-prepare.json",
          worktreePath: wtReal,
        });
      } catch (err) {
        logRuntimeEvent("error", "worktree.setup", "setup_hook_failed", {
          hook: ".gamestudio/worktree-prepare.json",
          worktreePath: wtReal,
          message: err instanceof Error ? err.message : String(err),
        });
        setupSpan.fail(err, { payload: { hook: ".gamestudio/worktree-prepare.json" } });
        throw new Error(
          `Worktree prepare command failed (${item.command}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  setupSpan.end({
    message: hooksExecuted.length > 0 ? "setup hooks executed" : "no setup hooks found",
    payload: {
      ran: hooksExecuted.length > 0,
      skipped: false,
      hooksExecuted,
    },
  });
  return {
    ran: hooksExecuted.length > 0,
    skipped: false,
    hooksExecuted,
  };
}
