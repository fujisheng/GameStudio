import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface StudioOrgCliConfig {
  serverUrl?: string;
  token?: string;
  projectId?: string;
}

export interface OrgHttpClientOptions {
  serverUrl?: string;
  token?: string;
  defaultProjectId?: string;
  fetchImpl?: typeof fetch;
  configPath?: string;
}

export class OrgHttpClientError extends Error {
  readonly status?: number;
  readonly code?: string | number;

  constructor(message: string, opts: { status?: number; code?: string | number } = {}) {
    super(message);
    this.name = "OrgHttpClientError";
    this.status = opts.status;
    this.code = opts.code;
  }
}

export function getDefaultOrgCliConfigPath(): string {
  return path.join(os.homedir(), ".gamestudio", "cli.json");
}

export function loadOrgCliConfig(configPath = getDefaultOrgCliConfigPath()): StudioOrgCliConfig {
  try {
    if (!fs.existsSync(configPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const obj = parsed as Record<string, unknown>;
    return {
      serverUrl: typeof obj.serverUrl === "string" ? obj.serverUrl.trim() : undefined,
      token: typeof obj.token === "string" ? obj.token.trim() : undefined,
      projectId: typeof obj.projectId === "string" ? obj.projectId.trim() : undefined,
    };
  } catch {
    return {};
  }
}

export function saveOrgCliConfig(
  patch: StudioOrgCliConfig,
  configPath = getDefaultOrgCliConfigPath(),
): StudioOrgCliConfig {
  const current = loadOrgCliConfig(configPath);
  const next: StudioOrgCliConfig = {
    serverUrl: patch.serverUrl !== undefined ? patch.serverUrl : current.serverUrl,
    token: patch.token !== undefined ? patch.token : current.token,
    projectId: patch.projectId !== undefined ? patch.projectId : current.projectId,
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return next;
}

/**
 * Authenticated HTTP client for `gs org` CLI and optional `gsorg` MCP tools.
 * Supports both user session tokens and scoped `gsb_*` bridge tokens.
 */
export class OrgHttpClient {
  readonly serverUrl: string;
  readonly defaultProjectId?: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OrgHttpClientOptions = {}) {
    const fileCfg = loadOrgCliConfig(options.configPath);
    const rawUrl =
      options.serverUrl ??
      process.env.STUDIO_SERVER_URL ??
      fileCfg.serverUrl ??
      "http://127.0.0.1:3900";
    this.serverUrl = rawUrl.replace(/\/+$/, "");
    this.token =
      options.token ??
      process.env.STUDIO_BRIDGE_TOKEN ??
      process.env.STUDIO_TOKEN ??
      fileCfg.token;
    this.defaultProjectId =
      options.defaultProjectId ??
      process.env.STUDIO_PROJECT_ID ??
      fileCfg.projectId;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  hasToken(): boolean {
    return Boolean(this.token && this.token.trim().length > 0);
  }

  resolveProjectId(explicit?: string): string {
    const pid = explicit?.trim() || this.defaultProjectId?.trim();
    if (!pid) {
      throw new OrgHttpClientError(
        "Missing projectId: pass --project <id> or set STUDIO_PROJECT_ID / gs org config set --project <id>",
        { status: 400, code: "MISSING_PROJECT_ID" },
      );
    }
    return pid;
  }

  async request<T = unknown>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    urlPath: string,
    opts?: {
      query?: Record<string, string | number | boolean | undefined | null>;
      body?: unknown;
    },
  ): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts?.query ?? {})) {
      if (v !== undefined && v !== null && String(v).length > 0) {
        qs.set(k, String(v));
      }
    }
    const queryStr = qs.toString();
    const url = `${this.serverUrl}${urlPath}${queryStr ? `?${queryStr}` : ""}`;
    const headers: Record<string, string> = {};
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    let bodyStr: string | undefined;
    if (opts?.body !== undefined && method !== "GET" && method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      bodyStr = JSON.stringify(opts.body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, { method, headers, body: bodyStr });
    } catch (err) {
      throw new OrgHttpClientError(
        `Request to ${method} ${urlPath} failed: ${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR" },
      );
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!response.ok) {
      let msg = `HTTP ${response.status}`;
      let code: string | number = response.status;
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        const errObj = obj.error as Record<string, unknown> | string | undefined;
        if (typeof errObj === "string") {
          msg = errObj;
        } else if (errObj && typeof errObj === "object") {
          if (typeof errObj.message === "string") msg = errObj.message;
          if (typeof errObj.code === "string" || typeof errObj.code === "number") {
            code = errObj.code;
          }
        } else if (typeof obj.message === "string") {
          msg = obj.message;
        }
      } else if (typeof parsed === "string" && parsed.trim()) {
        msg = parsed.trim();
      }
      throw new OrgHttpClientError(`[${code}] ${msg}`, {
        status: response.status,
        code,
      });
    }

    return parsed as T;
  }
}
