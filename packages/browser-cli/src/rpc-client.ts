import fs from "node:fs";
import http from "node:http";
import {
  BrowserCliError,
  EXIT_CODES,
  mapErrorCodeToExitCode,
  type BrowserCliConfig,
  type BrowserRpcResponse,
  type SpaceSummary,
} from "./types.js";

export interface BrowserRpcClientOptions {
  timeoutMs?: number;
}

/**
 * 复用 Keep-Alive 连接调用 GameStudio 服务端 `/agent/browser/rpc`。
 * POSIX 下优先走 `0600` Unix Domain Socket，不可用时自动回退 loopback HTTP。
 */
export class BrowserRpcClient {
  private readonly agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
  private readonly defaultTimeoutMs: number;
  private lastSpacesSummary: SpaceSummary[] = [];
  private socketUnavailable = false;

  constructor(
    private readonly config: BrowserCliConfig,
    options: BrowserRpcClientOptions = {},
  ) {
    this.defaultTimeoutMs = options.timeoutMs ?? 30_000;
  }

  getSpacesSummary(): SpaceSummary[] {
    return this.lastSpacesSummary;
  }

  close(): void {
    this.agent.destroy();
  }

  async call<T = unknown>(
    op: string,
    params: Record<string, unknown> = {},
    opts?: { timeoutMs?: number },
  ): Promise<T> {
    const timeoutMs = opts?.timeoutMs ?? this.defaultTimeoutMs;
    const payload = JSON.stringify({ op, params });

    const useSocketFirst =
      Boolean(this.config.socketPath) &&
      !this.socketUnavailable &&
      fs.existsSync(this.config.socketPath!);

    let rawResult: { statusCode: number; body: string };
    try {
      if (useSocketFirst) {
        try {
          rawResult = await this.sendViaSocket(payload, timeoutMs);
        } catch (err) {
          if (this.config.endpoint && isSocketConnectError(err)) {
            this.socketUnavailable = true;
            rawResult = await this.sendViaHttp(payload, timeoutMs);
          } else {
            throw err;
          }
        }
      } else if (this.config.endpoint) {
        rawResult = await this.sendViaHttp(payload, timeoutMs);
      } else {
        throw new BrowserCliError(
          "CONNECTION_REFUSED",
          "无法连接到内置浏览器 Unix Socket，且未配置回退 loopback endpoint。",
          EXIT_CODES.UNAVAILABLE,
        );
      }
    } catch (err) {
      if (err instanceof BrowserCliError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|timed out/i.test(msg);
      throw new BrowserCliError(
        isTimeout ? "RPC_TIMEOUT" : "CONNECTION_REFUSED",
        isTimeout
          ? `内置浏览器 RPC '${op}' 超时（${timeoutMs}ms）`
          : `无法连接到 GameStudio 内置浏览器 RPC: ${msg}`,
        isTimeout ? EXIT_CODES.ERROR : EXIT_CODES.UNAVAILABLE,
      );
    }

    let parsed: BrowserRpcResponse<T>;
    try {
      parsed = JSON.parse(rawResult.body) as BrowserRpcResponse<T>;
    } catch {
      throw new BrowserCliError(
        "INVALID_RESPONSE",
        `内置浏览器 RPC 返回了非 JSON 响应 (HTTP ${rawResult.statusCode})`,
        EXIT_CODES.ERROR,
        rawResult.statusCode,
      );
    }

    if (Array.isArray(parsed.spacesSummary)) {
      this.lastSpacesSummary = parsed.spacesSummary;
    }

    if (!parsed.ok || rawResult.statusCode >= 400) {
      const code = parsed.error?.code ?? "RPC_ERROR";
      const message = sanitizeToken(
        parsed.error?.message ?? `RPC '${op}' 失败 (HTTP ${rawResult.statusCode})`,
        this.config.token,
      );
      const status = parsed.error?.status ?? rawResult.statusCode;
      throw new BrowserCliError(code, message, mapErrorCodeToExitCode(code, status), status);
    }

    return parsed.data as T;
  }

  private sendViaSocket(
    payload: string,
    timeoutMs: number,
  ): Promise<{ statusCode: number; body: string }> {
    return this.executeRequest(
      {
        socketPath: this.config.socketPath!,
        path: "/agent/browser/rpc",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          Authorization: `Bearer ${this.config.token}`,
        },
        timeout: timeoutMs,
      },
      payload,
      timeoutMs,
    );
  }

  private sendViaHttp(
    payload: string,
    timeoutMs: number,
  ): Promise<{ statusCode: number; body: string }> {
    const url = new URL(this.config.endpoint!);
    return this.executeRequest(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "POST",
        agent: this.agent,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          Authorization: `Bearer ${this.config.token}`,
        },
        timeout: timeoutMs,
      },
      payload,
      timeoutMs,
    );
  }

  private executeRequest(
    options: http.RequestOptions,
    payload: string,
    timeoutMs: number,
  ): Promise<{ statusCode: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      });
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`RPC timeout after ${timeoutMs}ms`));
      });
      req.once("error", reject);
      req.write(payload);
      req.end();
    });
  }
}

function isSocketConnectError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "ENOTSOCK" || code === "EACCES";
}

function sanitizeToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[REDACTED]");
}
