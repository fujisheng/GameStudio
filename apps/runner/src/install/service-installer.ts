import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const RUNNER_LAUNCH_AGENT_LABEL = "com.gamestudio.runner";
export const RUNNER_WINDOWS_TASK_NAME = "GameStudioRunner";

export interface LaunchAgentOptions {
  label?: string;
  nodePath?: string;
  runnerEntryPath: string;
  args?: string[];
  configPath?: string;
  workingDirectory?: string;
  stdoutPath?: string;
  stderrPath?: string;
  env?: Record<string, string>;
}

export interface InstallLaunchAgentOptions extends LaunchAgentOptions {
  plistPath?: string;
}

export interface WindowsServiceOptions {
  taskName?: string;
  nodePath?: string;
  runnerEntryPath: string;
  args?: string[];
  configPath?: string;
}

export interface InstallWindowsServiceOptions extends WindowsServiceOptions {
  scriptPath: string;
}

export interface McpSnippetOptions {
  bridgeUrl?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
}

export interface McpSnippets {
  claude: string;
  codex: string;
  opencode: string;
}

export type McpInstallTarget = "claude" | "codex" | "opencode";

export interface InstallHostMcpOptions extends McpSnippetOptions {
  targets: McpInstallTarget[];
  claudeConfigPath?: string;
  codexConfigPath?: string;
  opencodeConfigPath?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function escapeTomlString(value: string): string {
  return JSON.stringify(value);
}

function resolveRunnerProgramArgs(options: {
  nodePath?: string;
  runnerEntryPath: string;
  args?: string[];
  configPath?: string;
}): string[] {
  const nodeBin = options.nodePath?.trim() || process.execPath;
  const baseArgs = options.args ?? ["connect"];
  const args = [nodeBin, options.runnerEntryPath, ...baseArgs];
  if (options.configPath && !args.includes("--config")) {
    args.push("--config", options.configPath);
  }
  return args;
}

function resolveLaunchAgentLogPaths(options: {
  stdoutPath?: string;
  stderrPath?: string;
}): { stdoutPath: string; stderrPath: string } {
  const logDir = path.join(os.homedir(), ".gamestudio-runner", "logs");
  return {
    stdoutPath: options.stdoutPath ?? path.join(logDir, "runner.stdout.log"),
    stderrPath: options.stderrPath ?? path.join(logDir, "runner.stderr.log"),
  };
}

/** 返回 macOS 默认 LaunchAgent plist 路径 */
export function getDefaultLaunchAgentPath(homeDir: string = os.homedir()): string {
  return path.join(
    path.resolve(homeDir),
    "Library",
    "LaunchAgents",
    `${RUNNER_LAUNCH_AGENT_LABEL}.plist`,
  );
}

/** 生成 macOS LaunchAgent XML plist 内容（纯字符串构造） */
export function buildLaunchAgentPlist(options: LaunchAgentOptions): string {
  const label = options.label?.trim() || RUNNER_LAUNCH_AGENT_LABEL;
  const programArgs = resolveRunnerProgramArgs(options);
  const { stdoutPath, stderrPath } = resolveLaunchAgentLogPaths(options);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${escapeXml(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...programArgs.map((arg) => `    <string>${escapeXml(arg)}</string>`),
    "  </array>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(stdoutPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(stderrPath)}</string>`,
  ];

  if (options.workingDirectory) {
    lines.push(
      "  <key>WorkingDirectory</key>",
      `  <string>${escapeXml(options.workingDirectory)}</string>`,
    );
  }

  const envEntries = Object.entries(options.env ?? {});
  if (envEntries.length > 0) {
    lines.push("  <key>EnvironmentVariables</key>", "  <dict>");
    for (const [key, val] of envEntries) {
      lines.push(
        `    <key>${escapeXml(key)}</key>`,
        `    <string>${escapeXml(val)}</string>`,
      );
    }
    lines.push("  </dict>");
  }

  lines.push("</dict>", "</plist>", "");
  return lines.join("\n");
}

/** 显式写入 macOS LaunchAgent plist 文件（默认仅写文件不自动调用 launchctl） */
export function installLaunchAgent(options: InstallLaunchAgentOptions): {
  plistPath: string;
  content: string;
} {
  const plistPath = path.resolve(
    options.plistPath ?? getDefaultLaunchAgentPath(),
  );
  const content = buildLaunchAgentPlist(options);
  const { stdoutPath, stderrPath } = resolveLaunchAgentLogPaths(options);
  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.mkdirSync(path.dirname(path.resolve(stdoutPath)), { recursive: true });
  fs.mkdirSync(path.dirname(path.resolve(stderrPath)), { recursive: true });
  fs.writeFileSync(plistPath, content, "utf8");
  return { plistPath, content };
}

function buildWindowsTaskCommandLine(options: WindowsServiceOptions): string {
  const programArgs = resolveRunnerProgramArgs(options);
  return programArgs
    .map((part) => (/\s|"/.test(part) ? `"${part.replace(/"/g, '\\"')}"` : part))
    .join(" ");
}

/** 构造安全的 Windows schtasks.exe 参数数组（供 shell: false 执行） */
export function buildWindowsSchtasksArgs(options: WindowsServiceOptions): {
  bin: "schtasks.exe";
  args: string[];
} {
  const taskName = options.taskName?.trim() || RUNNER_WINDOWS_TASK_NAME;
  const trCommand = buildWindowsTaskCommandLine(options);
  return {
    bin: "schtasks.exe",
    args: [
      "/Create",
      "/F",
      "/SC",
      "ONLOGON",
      "/TN",
      taskName,
      "/TR",
      trCommand,
    ],
  };
}

/** 生成用于文档/手动执行的 Windows schtasks 命令字符串 */
export function buildWindowsSchtasksCommand(
  options: WindowsServiceOptions,
): string {
  const { bin, args } = buildWindowsSchtasksArgs(options);
  const formattedArgs = args.map((arg) =>
    /\s|"/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg,
  );
  return `${bin} ${formattedArgs.join(" ")}`;
}

/** 生成 Windows PowerShell 开机自启注册脚本（使用 Register-ScheduledTask） */
export function buildWindowsInstallScript(
  options: WindowsServiceOptions,
): string {
  const taskName = options.taskName?.trim() || RUNNER_WINDOWS_TASK_NAME;
  const [nodeBin, ...restArgs] = resolveRunnerProgramArgs(options);
  const argLine = restArgs
    .map((part) => (/\s|"/.test(part) ? `"${part.replace(/"/g, '\\"')}"` : part))
    .join(" ");

  return [
    "$ErrorActionPreference = 'Stop'",
    `$TaskName = '${escapePowerShellSingleQuoted(taskName)}'`,
    `$ExePath = '${escapePowerShellSingleQuoted(nodeBin)}'`,
    `$TaskArgs = '${escapePowerShellSingleQuoted(argLine)}'`,
    "$Action = New-ScheduledTaskAction -Execute $ExePath -Argument $TaskArgs",
    "$Trigger = New-ScheduledTaskTrigger -AtLogOn",
    "$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)",
    "Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null",
    `Write-Host "Registered scheduled task: $TaskName"`,
    "",
  ].join("\n");
}

/** 显式写入 Windows PowerShell 服务注册脚本 */
export function installWindowsServiceScript(
  options: InstallWindowsServiceOptions,
): { scriptPath: string; content: string } {
  const scriptPath = path.resolve(options.scriptPath);
  const content = buildWindowsInstallScript(options);
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  fs.writeFileSync(scriptPath, content, "utf8");
  return { scriptPath, content };
}

function normalizeMcpOptions(options: McpSnippetOptions = {}): {
  bridgeUrl: string;
  mcpCommand: string;
  mcpArgs: string[];
} {
  return {
    bridgeUrl: (options.bridgeUrl?.trim() || "http://127.0.0.1:3910").replace(
      /\/+$/,
      "",
    ),
    mcpCommand: options.mcpCommand?.trim() || "studio-mcp",
    mcpArgs: options.mcpArgs ? [...options.mcpArgs] : [],
  };
}

function buildCodexTomlSection(
  mcpCommand: string,
  mcpArgs: string[],
  bridgeUrl: string,
): string {
  const argsToml = mcpArgs.map(escapeTomlString).join(", ");
  return [
    "[mcp_servers.studio-mcp]",
    `command = ${escapeTomlString(mcpCommand)}`,
    `args = [${argsToml}]`,
    "",
    "[mcp_servers.studio-mcp.env]",
    `STUDIO_BRIDGE_URL = ${escapeTomlString(bridgeUrl)}`,
    "",
  ].join("\n");
}

/** 生成 Claude Code、Codex 与 OpenCode 主机级 studio-mcp 配置片段（纯字符串构造） */
export function buildMcpSnippets(options: McpSnippetOptions = {}): McpSnippets {
  const { bridgeUrl, mcpCommand, mcpArgs } = normalizeMcpOptions(options);

  const claudeSnippet = JSON.stringify(
    {
      mcpServers: {
        "studio-mcp": {
          type: "stdio",
          command: mcpCommand,
          args: mcpArgs,
          env: {
            STUDIO_BRIDGE_URL: bridgeUrl,
          },
        },
      },
    },
    null,
    2,
  );

  const codexSnippet = buildCodexTomlSection(mcpCommand, mcpArgs, bridgeUrl);

  const opencodeSnippet = JSON.stringify(
    {
      mcp: {
        "studio-mcp": {
          type: "local",
          command: [mcpCommand, ...mcpArgs],
          enabled: true,
          environment: {
            STUDIO_BRIDGE_URL: bridgeUrl,
          },
        },
      },
    },
    null,
    2,
  );

  return {
    claude: `${claudeSnippet}\n`,
    codex: codexSnippet,
    opencode: `${opencodeSnippet}\n`,
  };
}

function readExistingJsonObject(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected JSON object in '${filePath}'`);
  }
  return parsed as Record<string, unknown>;
}

function upsertTomlStudioMcpSection(
  existingToml: string,
  sectionText: string,
): string {
  const lines = existingToml.split(/\r?\n/);
  const filtered: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const headerMatch = /^\[([^\]]+)\]\s*(?:#.*)?$/.exec(trimmed);
    if (headerMatch) {
      const tableName = headerMatch[1].trim();
      skipping =
        tableName === "mcp_servers.studio-mcp" ||
        tableName === "mcp_servers.studio-mcp.env" ||
        tableName === 'mcp_servers."studio-mcp"' ||
        tableName === 'mcp_servers."studio-mcp".env';
      if (skipping) {
        continue;
      }
    }
    if (!skipping) {
      filtered.push(line);
    }
  }

  const prefix = filtered.join("\n").trimEnd();
  return prefix.length > 0 ? `${prefix}\n\n${sectionText}` : sectionText;
}

/** 显式将 studio-mcp 写入指定 CLI 的全局配置文件（保留用户原有配置项） */
export function installHostMcpConfigs(options: InstallHostMcpOptions): {
  writtenPaths: Partial<Record<McpInstallTarget, string>>;
} {
  const { bridgeUrl, mcpCommand, mcpArgs } = normalizeMcpOptions(options);
  const home = os.homedir();
  const writtenPaths: Partial<Record<McpInstallTarget, string>> = {};

  for (const target of options.targets) {
    if (target === "claude") {
      const targetPath = path.resolve(
        options.claudeConfigPath ?? path.join(home, ".claude.json"),
      );
      const existing = readExistingJsonObject(targetPath);
      const prevServers =
        typeof existing.mcpServers === "object" &&
        existing.mcpServers !== null &&
        !Array.isArray(existing.mcpServers)
          ? (existing.mcpServers as Record<string, unknown>)
          : {};
      const next = {
        ...existing,
        mcpServers: {
          ...prevServers,
          "studio-mcp": {
            type: "stdio",
            command: mcpCommand,
            args: mcpArgs,
            env: {
              STUDIO_BRIDGE_URL: bridgeUrl,
            },
          },
        },
      };
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      writtenPaths.claude = targetPath;
      continue;
    }

    if (target === "codex") {
      const targetPath = path.resolve(
        options.codexConfigPath ?? path.join(home, ".codex", "config.toml"),
      );
      const existingToml = fs.existsSync(targetPath)
        ? fs.readFileSync(targetPath, "utf8")
        : "";
      const section = buildCodexTomlSection(mcpCommand, mcpArgs, bridgeUrl);
      const nextToml = upsertTomlStudioMcpSection(existingToml, section);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, nextToml, "utf8");
      writtenPaths.codex = targetPath;
      continue;
    }

    if (target === "opencode") {
      const targetPath = path.resolve(
        options.opencodeConfigPath ??
          path.join(home, ".config", "opencode", "opencode.json"),
      );
      const existing = readExistingJsonObject(targetPath);
      const prevMcp =
        typeof existing.mcp === "object" &&
        existing.mcp !== null &&
        !Array.isArray(existing.mcp)
          ? (existing.mcp as Record<string, unknown>)
          : {};
      const next = {
        ...existing,
        mcp: {
          ...prevMcp,
          "studio-mcp": {
            type: "local",
            command: [mcpCommand, ...mcpArgs],
            enabled: true,
            environment: {
              STUDIO_BRIDGE_URL: bridgeUrl,
            },
          },
        },
      };
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
      writtenPaths.opencode = targetPath;
    }
  }

  return { writtenPaths };
}
