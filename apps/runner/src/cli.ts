#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ProjectEngineType } from "@gamestudio/protocol";
import {
  AuthService,
  ProjectService,
  buildServer,
  loadServerConfig,
  type BuiltServer,
} from "@gamestudio/server";
import { NativeCliAdapter } from "./adapter/native-cli-adapter.js";
import {
  createDefaultRunnerConfig,
  getDefaultRunnerConfigPath,
  loadRunnerConfig,
  saveRunnerConfig,
  type CliTemplate,
  type RunnerConfig,
  type RunnerProjectConfig,
} from "./config.js";
import {
  buildWindowsSchtasksCommand,
  getDefaultLaunchAgentPath,
  installHostMcpConfigs,
  installLaunchAgent,
  installWindowsServiceScript,
  type McpInstallTarget,
} from "./install/service-installer.js";
import { RunnerAgent } from "./runner-agent.js";

export interface LocalStudioProjectInput {
  slug?: string;
  projectSlug?: string;
  name?: string;
  localPath: string;
  engineType?: ProjectEngineType;
  repoKind?: "git" | "folder";
  locks?: string[];
}

export interface StartLocalStudioUpOptions {
  dataDir?: string;
  artifactsRoot?: string;
  cacheRoot?: string;
  host?: string;
  port?: number;
  bridgePort?: number;
  runnerName?: string;
  adminUsername?: string;
  adminPassword?: string;
  tokenSecret?: string;
  cliPaths?: Record<string, string>;
  cliTemplates?: Record<string, CliTemplate>;
  maxConcurrentRuns?: number;
  resourcePools?: Record<string, number>;
  minFreeDiskBytes?: number;
  heartbeatIntervalMs?: number;
  projects?: LocalStudioProjectInput[];
}

export interface LocalStudioUpHandle {
  server: BuiltServer;
  runner: RunnerAgent;
  url: string;
  runnerToken: string;
  adminUsername: string;
  adminPassword: string;
  close: () => Promise<void>;
}

export interface RunnerCliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
}

/** 校验当前模块是否作为 CLI 入口直接运行（兼容 .bin 软链接） */
export function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

function slugifyProjectPath(localPath: string): string {
  const base = path
    .basename(path.resolve(localPath))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "local-project";
}

function formatListeningUrl(
  host: string,
  listenAddress: string,
  rawAddress: ReturnType<BuiltServer["app"]["server"]["address"]>,
): string {
  const connectHost =
    host === "0.0.0.0" || host === "::" || host === "[::]"
      ? "127.0.0.1"
      : host;
  if (rawAddress && typeof rawAddress !== "string") {
    const formattedHost = connectHost.includes(":")
      ? `[${connectHost}]`
      : connectHost;
    return `http://${formattedHost}:${rawAddress.port}`;
  }
  return listenAddress.replace("0.0.0.0", "127.0.0.1");
}

/**
 * Spec §9.2 一键本机零 Docker 启动入口（`gamestudio up`）：
 * 1) 初始化 dataDir 与 artifactsRoot；
 * 2) 启动 @gamestudio/server (`buildServer`)；
 * 3) 创建本地 Runner 配对令牌并可选创建/绑定本地项目；
 * 4) 启动 RunnerAgent 连入本机监听地址并等待注册上线。
 */
export async function startLocalStudioUp(
  options: StartLocalStudioUpOptions = {},
): Promise<LocalStudioUpHandle> {
  const dataDir = path.resolve(
    options.dataDir?.trim() || path.join(os.homedir(), ".gamestudio"),
  );
  const artifactsRoot = path.resolve(
    options.artifactsRoot?.trim() || path.join(dataDir, "runner-artifacts"),
  );
  const cacheRoot = path.resolve(
    options.cacheRoot?.trim() || path.join(dataDir, "runner-cache"),
  );
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(artifactsRoot, { recursive: true });
  fs.mkdirSync(cacheRoot, { recursive: true });

  const host = options.host?.trim() || "127.0.0.1";
  const port = options.port ?? 3900;
  const bridgePort = options.bridgePort ?? 3910;
  const runnerName =
    options.runnerName?.trim() || os.hostname() || "local-runner";

  const serverConfig = loadServerConfig({
    ...process.env,
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: host,
    STUDIO_PORT: String(port),
    ...(options.adminUsername
      ? { STUDIO_ADMIN_USERNAME: options.adminUsername }
      : {}),
    ...(options.adminPassword
      ? { STUDIO_ADMIN_PASSWORD: options.adminPassword }
      : {}),
    ...(options.tokenSecret
      ? { STUDIO_TOKEN_SECRET: options.tokenSecret }
      : {}),
  });

  const server = await buildServer(serverConfig);
  let runner: RunnerAgent | null = null;

  try {
    const listenAddress = await server.app.listen({ port, host });
    const url = formatListeningUrl(
      host,
      listenAddress,
      server.app.server.address(),
    );

    const authService = new AuthService(server.db, serverConfig);
    const tokenFilePath = path.join(dataDir, "local-runner-token.json");
    let runnerToken: string | null = null;

    if (fs.existsSync(tokenFilePath)) {
      try {
        const raw = fs.readFileSync(tokenFilePath, "utf8");
        const parsed = JSON.parse(raw) as {
          tokenId?: unknown;
          plainToken?: unknown;
        };
        if (
          typeof parsed.tokenId === "string" &&
          parsed.tokenId.length > 0 &&
          typeof parsed.plainToken === "string" &&
          parsed.plainToken.length > 0
        ) {
          const row = server.db
            .prepare(
              "SELECT id, revoked_at FROM runner_tokens WHERE id = ? LIMIT 1",
            )
            .get(parsed.tokenId) as
            | { id: string; revoked_at: number | null }
            | undefined;
          const verified = authService.verifyRunnerToken(parsed.plainToken);
          if (row && row.revoked_at === null && verified?.id === row.id) {
            runnerToken = parsed.plainToken;
          }
        }
      } catch {
        // 忽略损坏的本地令牌缓存，重新签发
      }
    }

    if (!runnerToken) {
      const minted = authService.createRunnerToken(runnerName);
      runnerToken = minted.plainToken;
      fs.writeFileSync(
        tokenFilePath,
        `${JSON.stringify(
          {
            tokenId: minted.id,
            plainToken: minted.plainToken,
            runnerName,
          },
          null,
          2,
        )}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      fs.chmodSync(tokenFilePath, 0o600);
    }

    const projectService = new ProjectService(server.db);
    const runnerProjects: RunnerProjectConfig[] = [];
    for (const projInput of options.projects ?? []) {
      const localPath = path.resolve(projInput.localPath);
      const slug =
        projInput.slug?.trim() ||
        projInput.projectSlug?.trim() ||
        slugifyProjectPath(localPath);
      const existing = projectService.getProjectBySlug(slug);
      const project =
        existing ??
        projectService.createProject({
          slug,
          name: projInput.name?.trim() || path.basename(localPath) || slug,
          engineType: projInput.engineType ?? "custom",
        });

      const repoKind =
        projInput.repoKind ??
        (fs.existsSync(path.join(localPath, ".git")) ? "git" : "folder");

      runnerProjects.push({
        projectId: project.id,
        projectSlug: project.slug,
        localPath,
        repoKind,
        locks: projInput.locks ? [...projInput.locks] : [],
      });
    }

    const runnerConfig = createDefaultRunnerConfig({
      runnerName,
      serverUrl: url,
      runnerToken,
      bridgePort,
      artifactsRoot,
      cacheRoot,
      ...(options.cliPaths ? { cliPaths: options.cliPaths } : {}),
      ...(options.cliTemplates ? { cliTemplates: options.cliTemplates } : {}),
      ...(options.maxConcurrentRuns !== undefined
        ? { maxConcurrentRuns: options.maxConcurrentRuns }
        : {}),
      ...(options.resourcePools ? { resourcePools: options.resourcePools } : {}),
      ...(options.minFreeDiskBytes !== undefined
        ? { minFreeDiskBytes: options.minFreeDiskBytes }
        : {}),
      projects: runnerProjects,
    });

    runner = new RunnerAgent({
      config: runnerConfig,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
    });

    await runner.start();
    await runner.waitForRegistered(10_000);

    let closed = false;
    const close = async (): Promise<void> => {
      if (closed) {
        return;
      }
      closed = true;
      try {
        await runner?.stop();
      } finally {
        await server.close();
      }
    };

    return {
      server,
      runner,
      url,
      runnerToken,
      adminUsername: serverConfig.adminUsername,
      adminPassword: serverConfig.adminPassword,
      close,
    };
  } catch (err) {
    if (runner) {
      await runner.stop().catch(() => {});
    }
    await server.close().catch(() => {});
    throw err;
  }
}

interface ParsedArgs {
  flags: Record<string, string[]>;
  booleans: Set<string>;
  positionals: string[];
}

function parseCliArgs(tokens: string[]): ParsedArgs {
  const flags: Record<string, string[]> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      const key = token.slice(2, eqIdx);
      const val = token.slice(eqIdx + 1);
      flags[key] ??= [];
      flags[key]!.push(val);
      continue;
    }
    const key = token.slice(2);
    const next = tokens[i + 1];
    if (next === undefined || next.startsWith("--")) {
      booleans.add(key);
      continue;
    }
    flags[key] ??= [];
    flags[key]!.push(next);
    i += 1;
  }

  return { flags, booleans, positionals };
}

function getLastFlag(parsed: ParsedArgs, key: string): string | undefined {
  const values = parsed.flags[key];
  return values && values.length > 0 ? values[values.length - 1] : undefined;
}

function parsePortFlag(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0 || n > 65535) {
    throw new Error(`Invalid port for --${label}: '${raw}'`);
  }
  return n;
}

function getCliUsageText(): string {
  return [
    "GameStudio 统一命令行工具 (gamestudio / gamestudio-runner)",
    "",
    "用法:",
    "  gamestudio up [--data-dir <dir>] [--host <ip>] [--port <port>] [--bridge-port <port>] [--project <path> ...]",
    "  gamestudio-runner connect [--config <path>] [--server <url>] [--token <token>] [--name <name>] [--bridge-port <port>] [--save]",
    "  gamestudio-runner install-service [--config <path>] [--name <label>] [--out <path>] [--platform <darwin|win32>]",
    "  gamestudio-runner install-mcp [--targets <claude,codex,opencode>] [--bridge-url <url>] [--mcp-command <cmd>]",
    "  gamestudio-runner discover-agents [--config <path>] [--json]",
    "  gamestudio --help",
    "",
  ].join("\n");
}

function waitForShutdownSignal(externalSignal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (externalSignal?.aborted) {
      resolve();
      return;
    }
    const onDone = () => {
      process.off("SIGINT", onDone);
      process.off("SIGTERM", onDone);
      externalSignal?.removeEventListener("abort", onDone);
      resolve();
    };
    process.once("SIGINT", onDone);
    process.once("SIGTERM", onDone);
    externalSignal?.addEventListener("abort", onDone, { once: true });
  });
}

function resolveRunnerCliEntryPath(): string {
  return fileURLToPath(import.meta.url);
}

/** 执行统一 CLI 子命令（connect / up / install-service / install-mcp / discover-agents / --help） */
export async function runRunnerCli(
  argv: string[],
  io: RunnerCliIo = {},
): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;

  const subcommand = argv[0];
  if (
    !subcommand ||
    subcommand === "--help" ||
    subcommand === "-h" ||
    subcommand === "help"
  ) {
    writeOut(getCliUsageText());
    return 0;
  }

  const parsed = parseCliArgs(argv.slice(1));

  try {
    if (subcommand === "discover-agents") {
      const explicitConfig = getLastFlag(parsed, "config");
      const defaultConfigPath = getDefaultRunnerConfigPath();
      let config: RunnerConfig | null = null;
      if (explicitConfig) {
        config = loadRunnerConfig(explicitConfig);
      } else if (fs.existsSync(defaultConfigPath)) {
        config = loadRunnerConfig(defaultConfigPath);
      }

      const adapter = new NativeCliAdapter({
        cliPaths: config?.cliPaths,
        cliTemplates: config?.cliTemplates,
      });
      const agents = await adapter.discoverAgents();

      if (parsed.booleans.has("json")) {
        writeOut(`${JSON.stringify({ agents }, null, 2)}\n`);
      } else {
        for (const agent of agents) {
          const statusLabel = agent.available ? "AVAILABLE" : "MISSING  ";
          writeOut(
            `${statusLabel} ${agent.agentId.padEnd(14)} bin=${agent.binPath} bidi=${String(agent.supportsBidirectionalStream)} mcp=${String(agent.supportsMcpConfig)}\n`,
          );
        }
      }
      return 0;
    }

    if (subcommand === "install-mcp") {
      const rawTargets = parsed.flags.targets?.flatMap((v) =>
        v.split(",").map((s) => s.trim()),
      ) ??
        parsed.flags.target ?? ["claude", "codex", "opencode"];
      const validTargets: McpInstallTarget[] = [];
      for (const t of rawTargets) {
        if (t === "claude" || t === "codex" || t === "opencode") {
          if (!validTargets.includes(t)) {
            validTargets.push(t);
          }
        } else if (t.length > 0) {
          throw new Error(
            `Unsupported MCP install target '${t}'; expected claude, codex, or opencode`,
          );
        }
      }

      const { writtenPaths } = installHostMcpConfigs({
        targets: validTargets,
        bridgeUrl: getLastFlag(parsed, "bridge-url"),
        mcpCommand: getLastFlag(parsed, "mcp-command"),
        claudeConfigPath: getLastFlag(parsed, "claude-config"),
        codexConfigPath: getLastFlag(parsed, "codex-config"),
        opencodeConfigPath: getLastFlag(parsed, "opencode-config"),
      });

      for (const [target, filePath] of Object.entries(writtenPaths)) {
        writeOut(`已写入 ${target} studio-mcp 配置: ${filePath}\n`);
      }
      return 0;
    }

    if (subcommand === "install-service") {
      const platform =
        getLastFlag(parsed, "platform") ?? process.platform;
      const configPath = getLastFlag(parsed, "config");
      const outPath = getLastFlag(parsed, "out");
      const name = getLastFlag(parsed, "name");
      const runnerEntryPath = resolveRunnerCliEntryPath();

      if (platform === "darwin") {
        const res = installLaunchAgent({
          runnerEntryPath,
          configPath,
          plistPath: outPath ?? getDefaultLaunchAgentPath(),
          label: name,
        });
        writeOut(`已生成 macOS LaunchAgent: ${res.plistPath}\n`);
        writeOut(`启用命令: launchctl load -w "${res.plistPath}"\n`);
        return 0;
      }

      if (platform === "win32") {
        const scriptPath =
          outPath ??
          path.join(
            os.homedir(),
            ".gamestudio-runner",
            "install-gamestudio-runner.ps1",
          );
        const res = installWindowsServiceScript({
          runnerEntryPath,
          configPath,
          scriptPath,
          taskName: name,
        });
        const schtasksCmd = buildWindowsSchtasksCommand({
          runnerEntryPath,
          configPath,
          taskName: name,
        });
        writeOut(`已生成 Windows 开机自启脚本: ${res.scriptPath}\n`);
        writeOut(`或直接执行: ${schtasksCmd}\n`);
        return 0;
      }

      throw new Error(
        `install-service currently supports darwin and win32 (received '${platform}')`,
      );
    }

    if (subcommand === "connect") {
      const explicitConfig = getLastFlag(parsed, "config");
      const configPath = explicitConfig
        ? path.resolve(explicitConfig)
        : getDefaultRunnerConfigPath();
      const serverFlag = getLastFlag(parsed, "server");
      const tokenFlag =
        getLastFlag(parsed, "token") ?? env.STUDIO_RUNNER_TOKEN?.trim();
      const nameFlag = getLastFlag(parsed, "name");
      const bridgePortFlag = parsePortFlag(
        getLastFlag(parsed, "bridge-port"),
        "bridge-port",
      );
      const artifactsRootFlag = getLastFlag(parsed, "artifacts-root");
      const cacheRootFlag = getLastFlag(parsed, "cache-root");

      let config: RunnerConfig;
      if (fs.existsSync(configPath)) {
        const loaded = loadRunnerConfig(configPath);
        config = createDefaultRunnerConfig({
          ...loaded,
          ...(serverFlag ? { serverUrl: serverFlag } : {}),
          ...(tokenFlag ? { runnerToken: tokenFlag } : {}),
          ...(nameFlag ? { runnerName: nameFlag } : {}),
          ...(bridgePortFlag !== undefined
            ? { bridgePort: bridgePortFlag }
            : {}),
          ...(artifactsRootFlag ? { artifactsRoot: artifactsRootFlag } : {}),
          ...(cacheRootFlag ? { cacheRoot: cacheRootFlag } : {}),
        });
      } else {
        if (explicitConfig && (!serverFlag || !tokenFlag)) {
          throw new Error(`Runner config file not found at '${configPath}'`);
        }
        config = createDefaultRunnerConfig({
          runnerName: nameFlag,
          serverUrl: serverFlag ?? "ws://127.0.0.1:3900",
          runnerToken: tokenFlag,
          bridgePort: bridgePortFlag,
          artifactsRoot: artifactsRootFlag,
          cacheRoot: cacheRootFlag,
        });
      }

      if (!config.runnerToken) {
        throw new Error(
          "Missing runner token: pass --token <token>, set STUDIO_RUNNER_TOKEN, or configure runnerToken in config.json",
        );
      }

      if (parsed.booleans.has("save")) {
        saveRunnerConfig(config, configPath);
        writeOut(`已保存 Runner 配置至 ${configPath}\n`);
      }

      const agent = new RunnerAgent({
        config,
        onError: (err) => {
          writeErr(`[gamestudio-runner] ${err.message}\n`);
        },
        onRegistered: () => {
          writeOut(
            `[gamestudio-runner] 已上线注册 '${config.runnerName}' -> ${config.serverUrl} (LoopbackBridge ${agent.getBridgeUrl()})\n`,
          );
        },
      });

      await agent.start();
      writeOut(
        `[gamestudio-runner] 启动中，LoopbackBridge=${agent.getBridgeUrl()}，目标控制面=${config.serverUrl}\n`,
      );
      await waitForShutdownSignal(io.signal);
      await agent.stop();
      return 0;
    }

    if (subcommand === "up") {
      const projectFlags = parsed.flags.project ?? [];
      const projects: LocalStudioProjectInput[] = projectFlags.map(
        (localPath) => ({
          localPath,
        }),
      );

      const handle = await startLocalStudioUp({
        dataDir: getLastFlag(parsed, "data-dir"),
        artifactsRoot: getLastFlag(parsed, "artifacts-root"),
        cacheRoot: getLastFlag(parsed, "cache-root"),
        host: getLastFlag(parsed, "host"),
        port: parsePortFlag(getLastFlag(parsed, "port"), "port"),
        bridgePort: parsePortFlag(
          getLastFlag(parsed, "bridge-port"),
          "bridge-port",
        ),
        runnerName: getLastFlag(parsed, "name"),
        adminPassword: getLastFlag(parsed, "admin-password"),
        projects,
      });

      writeOut(
        [
          `[gamestudio] 本地一体模式已就绪: ${handle.url}`,
          `[gamestudio] 管理员账号: ${handle.adminUsername} / 口令: ${handle.adminPassword}`,
          `[gamestudio] 本地 Runner 已自动配对上线 (LoopbackBridge: ${handle.runner.getBridgeUrl()})`,
          "",
        ].join("\n"),
      );

      await waitForShutdownSignal(io.signal);
      await handle.close();
      return 0;
    }

    writeErr(
      `未知子命令 '${subcommand}'。\n\n${getCliUsageText()}`,
    );
    return 1;
  } catch (err) {
    writeErr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  void runRunnerCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(
        `${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exitCode = 1;
    });
}
