import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BrowserCliError,
  EXIT_CODES,
  type BrowserCliConfig,
} from "./types.js";

function defaultStudioDataDir(env: NodeJS.ProcessEnv): string {
  const configured = env.STUDIO_DATA_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(os.homedir(), ".gamestudio");
}

export function resolveLocalConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(defaultStudioDataDir(env), "run", "browser-cli.json");
}

/**
 * 解析 `gs-browser` 连接配置：
 * 1. 优先读取 ACP Worker/Integrator 注入的环境变量 `GS_BROWSER_ENDPOINT` / `GS_BROWSER_SOCKET` / `GS_BROWSER_TOKEN`
 * 2. 回退读取本地 `${STUDIO_DATA_DIR}/run/browser-cli.json`（权限 0600）
 * 任何错误消息中严禁打印 token 明文。
 */
export function resolveBrowserCliConfig(
  env: NodeJS.ProcessEnv = process.env,
): BrowserCliConfig {
  const envToken = env.GS_BROWSER_TOKEN?.trim() || "";
  const envEndpoint = env.GS_BROWSER_ENDPOINT?.trim() || null;
  const envSocket = env.GS_BROWSER_SOCKET?.trim() || null;
  const defaultSpace = env.GS_BROWSER_SPACE?.trim() || null;

  if (envToken && (envEndpoint || envSocket)) {
    return {
      endpoint: envEndpoint,
      socketPath: envSocket,
      token: envToken,
      defaultSpace,
      source: "env",
    };
  }

  if (envToken && !envEndpoint && !envSocket) {
    throw new BrowserCliError(
      "CONFIG_NOT_FOUND",
      "已设置 GS_BROWSER_TOKEN 但缺少 GS_BROWSER_ENDPOINT 或 GS_BROWSER_SOCKET。",
      EXIT_CODES.UNAVAILABLE,
    );
  }

  const configPath = resolveLocalConfigPath(env);
  if (!fs.existsSync(configPath)) {
    throw new BrowserCliError(
      "CONFIG_NOT_FOUND",
      `未找到内置浏览器 CLI 配置文件 (${configPath})，且未注入 GS_BROWSER_ENDPOINT/GS_BROWSER_TOKEN。请确认 GameStudio 服务端已启动且内置浏览器插件已启用。`,
      EXIT_CODES.UNAVAILABLE,
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
  } catch (err) {
    throw new BrowserCliError(
      "CONFIG_NOT_FOUND",
      `无法解析 ${configPath}: ${err instanceof Error ? err.message : String(err)}`,
      EXIT_CODES.UNAVAILABLE,
    );
  }

  const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
  const endpoint =
    typeof parsed.endpoint === "string" && parsed.endpoint.trim()
      ? parsed.endpoint.trim()
      : null;
  const socketPath =
    typeof parsed.socketPath === "string" && parsed.socketPath.trim()
      ? parsed.socketPath.trim()
      : null;

  if (!token || (!endpoint && !socketPath)) {
    throw new BrowserCliError(
      "CONFIG_NOT_FOUND",
      `配置文件 ${configPath} 缺少有效的 endpoint/socketPath 或 token 字段。`,
      EXIT_CODES.UNAVAILABLE,
    );
  }

  return {
    endpoint,
    socketPath,
    token,
    defaultSpace,
    source: "file",
  };
}
