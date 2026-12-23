import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export interface PreviewCliConfig {
  endpoint: string | null;
  socketPath: string | null;
  token: string;
  defaultProjectId: string | null;
  source: "flag" | "env" | "file";
}

export class PreviewCliError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly exitCode = 1,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "PreviewCliError";
  }
}

export function redactToken(text: string, token: string): string {
  if (!token || !text) return text;
  return text.split(token).join("[REDACTED]");
}

function defaultStudioDataDir(env: NodeJS.ProcessEnv, dataDirOverride?: string): string {
  const override = dataDirOverride?.trim();
  if (override) return path.resolve(override);
  const configured = env.STUDIO_DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.join(os.homedir(), ".gamestudio");
}

export function resolveLocalPreviewConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  dataDirOverride?: string,
): string {
  return path.join(defaultStudioDataDir(env, dataDirOverride), "run", "preview-cli.json");
}

function readConfigFile(configPath: string, defaultProjectId: string | null, source: "flag" | "file"): PreviewCliConfig {
  if (!fs.existsSync(configPath)) {
    throw new PreviewCliError(
      "CONFIG_NOT_FOUND",
      `未找到 Unity 预览 CLI 配置文件 (${configPath})，且未注入 GS_PREVIEW_ENDPOINT/GS_PREVIEW_TOKEN。请确认 GameStudio 服务端已启动且 Unity 游戏预览插件已启用。`,
      2,
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
  } catch (err) {
    throw new PreviewCliError(
      "CONFIG_INVALID",
      `无法解析 ${configPath}: ${err instanceof Error ? err.message : String(err)}`,
      2,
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
    throw new PreviewCliError(
      "CONFIG_INVALID",
      `配置文件 ${configPath} 缺少有效的 endpoint/socketPath 或 token 字段。`,
      2,
    );
  }
  return {
    endpoint,
    socketPath,
    token,
    defaultProjectId,
    source,
  };
}

/**
 * 解析 `gs preview` / `gs-preview` 连接配置：
 * 1. 显式 --config 文件
 * 2. ACP Worker/Integrator 环境变量 GS_PREVIEW_ENDPOINT / GS_PREVIEW_SOCKET / GS_PREVIEW_TOKEN
 * 3. ${STUDIO_DATA_DIR}/run/preview-cli.json 或 ~/.gamestudio/run/preview-cli.json
 * 错误消息严禁泄露 token 明文。
 */
export function resolvePreviewCliConfig(
  env: NodeJS.ProcessEnv = process.env,
  options?: { configPath?: string; dataDir?: string },
): PreviewCliConfig {
  const defaultProjectId = env.GS_PREVIEW_PROJECT_ID?.trim() || null;

  if (options?.configPath?.trim()) {
    return readConfigFile(path.resolve(options.configPath.trim()), defaultProjectId, "flag");
  }

  if (options?.dataDir?.trim()) {
    const filePath = resolveLocalPreviewConfigPath(env, options.dataDir);
    return readConfigFile(filePath, defaultProjectId, "file");
  }

  const envToken = env.GS_PREVIEW_TOKEN?.trim() || "";
  const envEndpoint = env.GS_PREVIEW_ENDPOINT?.trim() || null;
  const envSocket = env.GS_PREVIEW_SOCKET?.trim() || null;

  if (envToken && (envEndpoint || envSocket)) {
    return {
      endpoint: envEndpoint,
      socketPath: envSocket,
      token: envToken,
      defaultProjectId,
      source: "env",
    };
  }

  if (envToken && !envEndpoint && !envSocket) {
    throw new PreviewCliError(
      "CONFIG_NOT_FOUND",
      "已设置 GS_PREVIEW_TOKEN 但缺少 GS_PREVIEW_ENDPOINT 或 GS_PREVIEW_SOCKET。",
      2,
    );
  }

  const configPath = resolveLocalPreviewConfigPath(env);
  return readConfigFile(configPath, defaultProjectId, "file");
}

function sendHttpJson(params: {
  endpoint?: string | null;
  socketPath?: string | null;
  token: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}): Promise<{ status: number; text: string }> {
  const payload = JSON.stringify(params.body);
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8"),
      Authorization: `Bearer ${params.token}`,
      "x-gs-preview-token": params.token,
    };

    let req: http.ClientRequest;
    if (params.socketPath) {
      req = http.request(
        {
          socketPath: params.socketPath,
          path: "/agent/preview/rpc",
          method: "POST",
          headers,
        },
        handleRes,
      );
    } else if (params.endpoint) {
      const url = new URL(params.endpoint);
      req = http.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
          path: `${url.pathname}${url.search}`,
          method: "POST",
          headers,
        },
        handleRes,
      );
    } else {
      reject(new PreviewCliError("CONFIG_INVALID", "缺少有效的 preview RPC 连接地址", 2));
      return;
    }

    function handleRes(res: http.IncomingMessage) {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          text: Buffer.concat(chunks).toString("utf8"),
        });
      });
    }

    req.setTimeout(params.timeoutMs, () => {
      req.destroy(new Error(`请求超时 (${params.timeoutMs}ms)`));
    });
    req.on("error", (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

export class PreviewRpcClient {
  constructor(private readonly config: PreviewCliConfig) {}

  async call(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 150_000,
  ): Promise<unknown> {
    const body = { method, ...params };
    let res: { status: number; text: string };
    const useSocket = Boolean(this.config.socketPath && fs.existsSync(this.config.socketPath));
    try {
      res = await sendHttpJson({
        socketPath: useSocket ? this.config.socketPath : null,
        endpoint: this.config.endpoint,
        token: this.config.token,
        body,
        timeoutMs,
      });
    } catch (err) {
      // Fallback to loopback HTTP if Unix socket connection failed
      if (useSocket && this.config.endpoint) {
        try {
          res = await sendHttpJson({
            socketPath: null,
            endpoint: this.config.endpoint,
            token: this.config.token,
            body,
            timeoutMs,
          });
        } catch (fallbackErr) {
          throw new PreviewCliError(
            "CONNECTION_FAILED",
            redactToken(
              fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
              this.config.token,
            ),
            2,
          );
        }
      } else {
        throw new PreviewCliError(
          "CONNECTION_FAILED",
          redactToken(err instanceof Error ? err.message : String(err), this.config.token),
          2,
        );
      }
    }

    let parsed: {
      ok?: boolean;
      data?: unknown;
      error?: { code?: string; message?: string; status?: number };
    };
    try {
      parsed = JSON.parse(res.text) as typeof parsed;
    } catch {
      throw new PreviewCliError(
        "INVALID_RESPONSE",
        redactToken(`服务端返回非 JSON 响应 (HTTP ${res.status}): ${res.text.slice(0, 300)}`, this.config.token),
        1,
        res.status,
      );
    }

    if (res.status >= 400 || parsed.ok === false) {
      const code = parsed.error?.code || `HTTP_${res.status}`;
      const rawMsg = parsed.error?.message || `请求失败 (HTTP ${res.status})`;
      throw new PreviewCliError(
        code,
        redactToken(rawMsg, this.config.token),
        1,
        res.status,
      );
    }

    return parsed.data;
  }
}
