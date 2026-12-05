import type { McpToolName, McpToolOutputMap } from "@gamestudio/protocol";

export interface BridgeClientOptions {
  bridgeUrl?: string;
  defaultRunId?: string;
  fetchImpl?: typeof fetch;
}

export interface BridgeClientErrorOptions {
  status?: number;
  code?: number | string;
  cause?: unknown;
}

/** 本地 Loopback 桥调用异常（包含缺失 runId、网络失败与 HTTP/业务非成功状态） */
export class BridgeClientError extends Error {
  readonly status?: number;
  readonly code?: number | string;

  constructor(message: string, options: BridgeClientErrorOptions = {}) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "BridgeClientError";
    this.status = options.status;
    this.code = options.code;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 与本地 Runner Loopback 桥（默认 http://127.0.0.1:3910）通信的 HTTP 客户端。
 * 仅解析并透传 runId 与工具参数，绝不读取、存储或转发任何 taskToken。
 */
export class BridgeClient {
  private readonly bridgeUrl: string;
  private readonly defaultRunId?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BridgeClientOptions = {}) {
    const rawUrl =
      options.bridgeUrl ??
      (process.env.STUDIO_BRIDGE_URL || "http://127.0.0.1:3910");
    this.bridgeUrl = rawUrl.replace(/\/+$/, "");
    this.defaultRunId = options.defaultRunId;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** 解析当前调用生效的 runId（优先级：args.runId > defaultRunId > STUDIO_RUN_ID） */
  resolveRunId(argsRunId?: unknown): string | undefined {
    if (argsRunId !== undefined) {
      return typeof argsRunId === "string" && argsRunId.trim().length > 0
        ? argsRunId.trim()
        : undefined;
    }
    if (
      typeof this.defaultRunId === "string" &&
      this.defaultRunId.trim().length > 0
    ) {
      return this.defaultRunId.trim();
    }
    const envRunId = process.env.STUDIO_RUN_ID;
    if (typeof envRunId === "string" && envRunId.trim().length > 0) {
      return envRunId.trim();
    }
    return undefined;
  }

  /** 调用 POST /mcp/invoke 执行指定 studio-mcp 工具并返回解包结果 */
  async invoke<K extends McpToolName>(
    toolName: K,
    args?: Record<string, unknown>,
  ): Promise<McpToolOutputMap[K]> {
    if (args !== undefined && !isPlainRecord(args)) {
      throw new BridgeClientError("Tool arguments must be a plain JSON object", {
        status: 400,
        code: "INVALID_ARGS",
      });
    }

    const normalizedArgs: Record<string, unknown> = args ? { ...args } : {};
    const runId = this.resolveRunId(normalizedArgs.runId);
    if (!runId) {
      throw new BridgeClientError(
        "Missing runId: provide runId in tool arguments, defaultRunId, or STUDIO_RUN_ID",
        { status: 400, code: "MISSING_RUN_ID" },
      );
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.bridgeUrl}/mcp/invoke`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-studio-run-id": runId,
        },
        body: JSON.stringify({
          toolName,
          runId,
          args: normalizedArgs,
        }),
      });
    } catch (err) {
      throw new BridgeClientError(
        `Bridge request failed: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    const rawText = await response.text();
    let parsed: unknown;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = undefined;
      }
    }

    if (!response.ok) {
      const { code, message } = extractBridgeError(
        parsed,
        rawText,
        response.status,
      );
      throw new BridgeClientError(message, {
        status: response.status,
        code,
      });
    }

    if (isPlainRecord(parsed)) {
      if (parsed.ok === false) {
        const { code, message } = extractBridgeError(
          parsed,
          rawText,
          response.status,
        );
        throw new BridgeClientError(message, {
          status: typeof code === "number" ? code : response.status,
          code,
        });
      }
      if (parsed.ok === true && "result" in parsed) {
        return parsed.result as McpToolOutputMap[K];
      }
    }

    return parsed as McpToolOutputMap[K];
  }
}

function extractBridgeError(
  parsed: unknown,
  rawText: string,
  status: number,
): { code?: number | string; message: string } {
  if (isPlainRecord(parsed)) {
    const errObj = parsed.error;
    if (isPlainRecord(errObj)) {
      const code =
        typeof errObj.code === "number" || typeof errObj.code === "string"
          ? errObj.code
          : undefined;
      const msg =
        typeof errObj.message === "string" && errObj.message.length > 0
          ? errObj.message
          : `Bridge error (HTTP ${status})`;
      return { code, message: code !== undefined ? `[${code}] ${msg}` : msg };
    }
    if (typeof errObj === "string" && errObj.length > 0) {
      return {
        code:
          typeof parsed.code === "number" || typeof parsed.code === "string"
            ? parsed.code
            : undefined,
        message: errObj,
      };
    }
    if (typeof parsed.message === "string" && parsed.message.length > 0) {
      return {
        code:
          typeof parsed.code === "number" || typeof parsed.code === "string"
            ? parsed.code
            : undefined,
        message: parsed.message,
      };
    }
  }
  const fallback = rawText.trim();
  return {
    code: status,
    message: fallback.length > 0 ? fallback : `Bridge returned HTTP ${status}`,
  };
}
