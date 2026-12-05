import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

/** 自定义流式 CLI 模板配置 Schema */
export const CliTemplateSchema = z.object({
  bin: z.string().min(1),
  startArgs: z.array(z.string()).default([]),
  resumeArgs: z.array(z.string()).optional(),
  streamFormat: z.enum(["jsonl", "text"]).default("jsonl"),
  env: z.record(z.string()).default({}),
  bidirectional: z.boolean().default(false),
});
export type CliTemplate = z.infer<typeof CliTemplateSchema>;

/** Runner Git 同步策略配置 Schema */
export const GitSyncConfigSchema = z.object({
  enabled: z.boolean().default(true),
  branchPrefix: z.string().min(1).default("studio/"),
  protectedBranches: z
    .array(z.string().min(1))
    .default(["main", "master"]),
});
export type GitSyncConfig = z.infer<typeof GitSyncConfigSchema>;

/** Runner 绑定的本地项目配置 Schema */
export const RunnerProjectConfigSchema = z.object({
  projectId: z.string().min(1).optional(),
  projectSlug: z.string().min(1),
  localPath: z.string().min(1),
  repoKind: z.enum(["git", "non_git", "folder"]).default("git"),
  locks: z.array(z.string().min(1)).default([]),
});
export type RunnerProjectConfig = z.infer<typeof RunnerProjectConfigSchema>;

const DEFAULT_RESOURCE_POOLS: Record<string, number> = {
  "host:unity-slot": 1,
  "host:build-slot": 1,
  "host:gpu": 1,
};

function defaultArtifactsRoot(): string {
  return path.join(os.homedir(), ".gamestudio-runner", "artifacts");
}

function defaultCacheRoot(): string {
  return path.join(os.homedir(), ".gamestudio-runner", "cache");
}

/** Runner 配置文件（~/.gamestudio-runner/config.json）完整 Schema */
export const RunnerConfigSchema = z.object({
  runnerName: z.string().min(1),
  serverUrl: z.string().min(1),
  runnerToken: z.string().min(1).optional(),
  adapter: z.string().min(1).default("native-cli"),
  bridgePort: z.number().int().min(1).max(65535).default(3910),
  cliPaths: z.record(z.string().min(1)).default({}),
  cliTemplates: z.record(CliTemplateSchema).optional(),
  maxConcurrentRuns: z.number().int().positive().default(4),
  resourcePools: z
    .record(z.number().int().nonnegative())
    .default(() => ({ ...DEFAULT_RESOURCE_POOLS })),
  artifactsRoot: z.string().min(1).default(defaultArtifactsRoot),
  cacheRoot: z.string().min(1).default(defaultCacheRoot),
  warmIdleTtlMs: z.number().int().positive().default(300_000),
  minFreeDiskBytes: z
    .number()
    .int()
    .nonnegative()
    .default(20 * 1024 ** 3),
  gitSync: GitSyncConfigSchema.default({}),
  projects: z.array(RunnerProjectConfigSchema).default([]),
});

export type RunnerConfig = z.infer<typeof RunnerConfigSchema>;
export type RunnerConfigInput = z.input<typeof RunnerConfigSchema>;

export interface ProjectAccessibilityResult {
  accessible: boolean;
  projectId?: string;
  projectSlug: string;
  localPath: string;
  repoKind: RunnerProjectConfig["repoKind"];
  isGitRepo: boolean;
  reason?: string;
}

/** 返回默认 Runner 配置文件路径（~/.gamestudio-runner/config.json） */
export function getDefaultRunnerConfigPath(homeDir?: string): string {
  if (!homeDir) {
    const envPath = process.env.GAMESTUDIO_RUNNER_CONFIG?.trim();
    if (envPath) {
      return path.resolve(envPath);
    }
  }
  const baseHome = homeDir ? path.resolve(homeDir) : os.homedir();
  return path.join(baseHome, ".gamestudio-runner", "config.json");
}

/** 构建带完整默认值的 RunnerConfig 对象 */
export function createDefaultRunnerConfig(
  overrides: Partial<RunnerConfigInput> = {},
): RunnerConfig {
  const baseInput: RunnerConfigInput = {
    runnerName: overrides.runnerName ?? (os.hostname() || "local-runner"),
    serverUrl: overrides.serverUrl ?? "ws://127.0.0.1:3900",
    ...overrides,
  };
  return RunnerConfigSchema.parse(baseInput);
}

/** 从磁盘读取并校验 Runner 配置文件 */
export function loadRunnerConfig(
  configPath: string = getDefaultRunnerConfigPath(),
): RunnerConfig {
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Runner config file not found at '${resolved}'`);
  }
  const rawText = fs.readFileSync(resolved, "utf8");
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Invalid JSON in runner config '${resolved}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return RunnerConfigSchema.parse(parsedJson);
}

/** 校验并原子写入 Runner 配置文件（0600 权限保护 runnerToken） */
export function saveRunnerConfig(
  config: RunnerConfig | RunnerConfigInput,
  configPath: string = getDefaultRunnerConfigPath(),
): RunnerConfig {
  const validated = RunnerConfigSchema.parse(config);
  const resolved = path.resolve(configPath);
  const parentDir = path.dirname(resolved);
  fs.mkdirSync(parentDir, { recursive: true });

  const tmpPath = path.join(
    parentDir,
    `.config.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  const payload = `${JSON.stringify(validated, null, 2)}\n`;
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, resolved);
    try {
      fs.chmodSync(resolved, 0o600);
    } catch {
      // Windows 等不支持 POSIX chmod 的平台安全忽略
    }
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      fs.rmSync(tmpPath, { force: true });
    }
    throw err;
  }

  return validated;
}

/** 检查项目绑定本地目录可达性及 Git 仓库状态 */
export function checkProjectAccessibility(
  project: Pick<
    RunnerProjectConfig,
    "projectId" | "projectSlug" | "localPath" | "repoKind"
  >,
): ProjectAccessibilityResult {
  const resolvedPath = path.resolve(project.localPath);
  const base: ProjectAccessibilityResult = {
    accessible: false,
    projectId: project.projectId,
    projectSlug: project.projectSlug,
    localPath: resolvedPath,
    repoKind: project.repoKind,
    isGitRepo: false,
  };

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolvedPath);
  } catch {
    return {
      ...base,
      reason: `Local path does not exist: '${resolvedPath}'`,
    };
  }

  if (!stat.isDirectory()) {
    return {
      ...base,
      reason: `Local path is not a directory: '${resolvedPath}'`,
    };
  }

  try {
    fs.accessSync(resolvedPath, fs.constants.R_OK);
  } catch {
    return {
      ...base,
      reason: `Local path is not readable: '${resolvedPath}'`,
    };
  }

  const isGitRepo = fs.existsSync(path.join(resolvedPath, ".git"));
  if (project.repoKind === "git" && !isGitRepo) {
    return {
      ...base,
      isGitRepo: false,
      reason: `Expected git repository (.git missing) at '${resolvedPath}'`,
    };
  }

  return {
    ...base,
    accessible: true,
    isGitRepo,
  };
}
