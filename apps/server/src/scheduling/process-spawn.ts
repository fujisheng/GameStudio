import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface PlatformSpawnSpec {
  command: string;
  args: string[];
  windowsHide: boolean;
  windowsVerbatimArguments: boolean;
  usesCmdWrapper: boolean;
}

const WINDOWS_CMD_UNSAFE_RE = /[\s"&<>|^()%!]/;
const CONTROL_CHAR_RE = /[\r\n\0]/;

/**
 * Looks up an environment variable key case-insensitively (required on Windows where
 * `Path` / `ComSpec` / `UserProfile` casing varies across shells and launchers).
 */
export function getEnvValueCaseInsensitive(
  env: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, key)) {
    return env[key];
  }
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target) {
      return v;
    }
  }
  return undefined;
}

/**
 * Returns true if the target command points to a Windows batch script (`.cmd` or `.bat`).
 */
export function isWindowsBatchFile(command: string): boolean {
  return /\.(?:cmd|bat)$/i.test(command.trim());
}

function quoteWindowsCmdToken(token: string, alwaysQuote = false): string {
  if (CONTROL_CHAR_RE.test(token)) {
    throw new Error("Invalid control character in Windows batch command/argument");
  }
  if (!alwaysQuote && token.length > 0 && !WINDOWS_CMD_UNSAFE_RE.test(token)) {
    return token;
  }
  const escaped = token.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}

/**
 * Builds a `cmd.exe /d /s /c` command string wrapped in outer double quotes so `/s`
 * strips only the outer pair and preserves inner quotes around paths/arguments containing spaces or `&`.
 */
export function buildWindowsCmdCommandLine(
  command: string,
  args: readonly string[],
): string {
  const parts = [
    quoteWindowsCmdToken(command, true),
    ...args.map((arg) => quoteWindowsCmdToken(arg, false)),
  ];
  return `"${parts.join(" ")}"`;
}

function resolveWindowsComSpec(env: NodeJS.ProcessEnv): string {
  const comSpec = getEnvValueCaseInsensitive(env, "ComSpec")?.trim();
  if (comSpec) {
    return comSpec;
  }
  const systemRoot = getEnvValueCaseInsensitive(env, "SystemRoot")?.trim();
  if (systemRoot) {
    return `${systemRoot.replace(/[\\/]+$/, "")}\\System32\\cmd.exe`;
  }
  return "cmd.exe";
}

/**
 * Resolves platform-safe subprocess spawn arguments.
 * On Windows, Node.js (>= 18.20.2 / 20.12.2 / 22 / 24) rejects direct `.cmd`/`.bat` execution
 * with `EINVAL` (CVE-2024-27980), so batch shims are wrapped via `ComSpec /d /s /c`.
 */
export function resolvePlatformSpawnSpec(
  command: string,
  args: readonly string[],
  options: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
  } = {},
): PlatformSpawnSpec {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (platform !== "win32") {
    return {
      command,
      args: [...args],
      windowsHide: false,
      windowsVerbatimArguments: false,
      usesCmdWrapper: false,
    };
  }

  if (isWindowsBatchFile(command)) {
    const comSpec = resolveWindowsComSpec(env);
    return {
      command: comSpec,
      args: ["/d", "/s", "/c", buildWindowsCmdCommandLine(command, args)],
      windowsHide: true,
      windowsVerbatimArguments: true,
      usesCmdWrapper: true,
    };
  }

  return {
    command,
    args: [...args],
    windowsHide: true,
    windowsVerbatimArguments: false,
    usesCmdWrapper: false,
  };
}

/**
 * Cross-platform direct CLI entrypoint check handling Windows drive-letter case differences
 * (e.g. `c:\...` vs `C:\...`) between `import.meta.url` and `process.argv[1]`.
 */
export function isDirectEntryPoint(
  metaUrl: string,
  argv1: string | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (typeof argv1 !== "string" || !argv1.trim()) {
    return false;
  }
  try {
    const entryPath = path.resolve(fileURLToPath(metaUrl));
    const argvPath = path.resolve(argv1);
    if (platform === "win32") {
      return entryPath.toLowerCase() === argvPath.toLowerCase();
    }
    return entryPath === argvPath;
  } catch {
    return false;
  }
}

/**
 * Best-effort process tree termination on Windows (`taskkill /PID <pid> /T /F`) so wrapped
 * `cmd.exe` shim trees exit without leaving orphan CLI processes.
 */
export function killWindowsProcessTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/PID", String(pid), "/T", "/F"],
      { windowsHide: true },
      () => {
        resolve();
      },
    );
  });
}
