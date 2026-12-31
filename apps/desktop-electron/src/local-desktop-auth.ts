import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type {
  LocalDesktopBootstrapArgs,
  LocalDesktopBootstrapResult,
} from "./contracts.js";
import { isPidAlive } from "./single-instance.js";

interface LocalDesktopAuthFilePayload {
  schemaVersion: number;
  pid: number;
  port: number;
  serverStartedAt?: number;
  secret: string;
}

export function isMacOsVolumePath(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "darwin" && /^\/Volumes\/[^/]+/i.test(targetPath.trim());
}

export function isStrictLoopbackServerUrl(
  rawUrl: string,
): { ok: true; port: number; normalizedUrl: string } | { ok: false; message: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:") {
      return {
        ok: false,
        message: "Only local HTTP loopback servers support local desktop auto-auth",
      };
    }
    const hostname = parsed.hostname.toLowerCase();
    const isLoopback =
      hostname === "127.0.0.1" ||
      hostname === "localhost" ||
      hostname === "::1" ||
      hostname === "[::1]";
    if (!isLoopback) {
      return {
        ok: false,
        message: "Target server is not a local loopback address",
      };
    }
    const port = parsed.port ? Number(parsed.port) : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return {
        ok: false,
        message: "Invalid loopback server port",
      };
    }
    return {
      ok: true,
      port,
      normalizedUrl: `http://${parsed.hostname}:${port}`,
    };
  } catch {
    return {
      ok: false,
      message: "Invalid server URL",
    };
  }
}

/**
 * Resolves candidate local desktop handshake secret file paths in strict
 * zero-TCC priority order:
 * 1. Explicit `STUDIO_LOCAL_AUTH_DIR`
 * 2. Internal-disk `${guiDataDir}/run/local-desktop-auth-<port>.json`
 * 3. Non-removable-volume `${dataDir}/run/local-desktop-auth-<port>.json`
 */
export function resolveLocalDesktopSecretCandidates(
  port: number,
  options: {
    env?: NodeJS.ProcessEnv;
    guiDataDir: string;
    dataDir?: string | null;
    platform?: NodeJS.Platform;
  },
): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const fileName = `local-desktop-auth-${port}.json`;
  const rawCandidates: string[] = [];

  const explicit = env.STUDIO_LOCAL_AUTH_DIR?.trim();
  if (explicit) {
    rawCandidates.push(path.join(explicit, fileName));
  }
  rawCandidates.push(path.join(options.guiDataDir, "run", fileName));

  const dataDir = options.dataDir?.trim();
  if (
    dataDir &&
    path.resolve(dataDir) !== path.resolve(options.guiDataDir) &&
    !isMacOsVolumePath(dataDir, platform)
  ) {
    rawCandidates.push(path.join(dataDir, "run", fileName));
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const candidate of rawCandidates) {
    const resolved = path.resolve(candidate);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      deduped.push(resolved);
    }
  }
  return deduped;
}

export function readValidLocalDesktopSecret(
  port: number,
  options: {
    env?: NodeJS.ProcessEnv;
    guiDataDir: string;
    dataDir?: string | null;
    platform?: NodeJS.Platform;
    isPidAliveFn?: (pid: number) => boolean;
  },
): { secret: string; pid: number; filePath: string } | null {
  const aliveFn = options.isPidAliveFn ?? isPidAlive;
  const candidates = resolveLocalDesktopSecretCandidates(port, options);
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) {
        continue;
      }
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<LocalDesktopAuthFilePayload>;
      if (
        parsed.schemaVersion !== 1 ||
        parsed.port !== port ||
        typeof parsed.pid !== "number" ||
        !Number.isInteger(parsed.pid) ||
        parsed.pid <= 0 ||
        typeof parsed.secret !== "string" ||
        parsed.secret.length < 32
      ) {
        continue;
      }
      if (!aliveFn(parsed.pid)) {
        continue;
      }
      return {
        secret: parsed.secret,
        pid: parsed.pid,
        filePath,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join("[REDACTED]");
    }
  }
  return out;
}

function checkLocalHealthz(port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/healthz",
        method: "GET",
        timeout: timeoutMs,
        headers: {
          Host: `127.0.0.1:${port}`,
          Connection: "close",
        },
      },
      (res) => {
        res.resume();
        resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 500);
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
    req.end();
  });
}

function postBootstrapRequest(
  port: number,
  secret: string,
  timeoutMs: number,
): Promise<{ statusCode: number; bodyText: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/api/auth/local-desktop-bootstrap",
        method: "POST",
        timeout: timeoutMs,
        headers: {
          Host: `127.0.0.1:${port}`,
          Accept: "application/json",
          "Content-Type": "application/json",
          "Content-Length": "2",
          "X-GameStudio-Local-Bootstrap-Secret": secret,
          "X-GameStudio-Local-Client-Kind": "desktop_interactive",
          Connection: "close",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("Local bootstrap request timed out"));
    });
    req.on("error", reject);
    req.write("{}");
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BootstrapLocalDesktopSessionDeps {
  getPort: () => number;
  guiDataDir: string;
  getDataDir?: () => string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  ensureLocalServer?: () => Promise<{
    started?: boolean;
    runtimeInfo?: { localServerRunning?: boolean; lastServerError?: string | null };
  }>;
  isPidAliveFn?: (pid: number) => boolean;
  retryWaitMs?: number;
  requestTimeoutMs?: number;
}

export async function bootstrapLocalDesktopSession(
  args: LocalDesktopBootstrapArgs,
  deps: BootstrapLocalDesktopSessionDeps,
): Promise<LocalDesktopBootstrapResult> {
  const localPort = deps.getPort();
  const targetUrl = args?.serverUrl?.trim() || `http://127.0.0.1:${localPort}`;
  const validated = isStrictLoopbackServerUrl(targetUrl);
  if (!validated.ok) {
    return {
      ok: false,
      code: "NOT_LOCAL_SERVER",
      message: validated.message,
    };
  }

  const port = validated.port;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const dataDir = deps.getDataDir?.() ?? null;
  const retryWaitMs = deps.retryWaitMs ?? 2000;
  const requestTimeoutMs = deps.requestTimeoutMs ?? 5000;

  const readSecret = () =>
    readValidLocalDesktopSecret(port, {
      env,
      guiDataDir: deps.guiDataDir,
      dataDir,
      platform,
      isPidAliveFn: deps.isPidAliveFn,
    });

  let ensuredOnce = false;
  let secretInfo = readSecret();

  if (!secretInfo && port === localPort && deps.ensureLocalServer) {
    const healthyBeforeEnsure = await checkLocalHealthz(port, 800);
    if (!healthyBeforeEnsure) {
      ensuredOnce = true;
      await deps.ensureLocalServer().catch(() => undefined);
    }
    const deadline = Date.now() + retryWaitMs;
    while (!secretInfo && Date.now() < deadline) {
      secretInfo = readSecret();
      if (secretInfo) {
        break;
      }
      await sleep(120);
    }
  }

  if (!secretInfo) {
    const reachable = await checkLocalHealthz(port, 1200);
    if (!reachable) {
      return {
        ok: false,
        code: "LOCAL_SERVER_UNREACHABLE",
        message: `Local GameStudio server on port ${port} is unreachable`,
      };
    }
    return {
      ok: false,
      code: "LOCAL_SECRET_UNAVAILABLE",
      message: `Local desktop bootstrap secret for port ${port} is unavailable`,
    };
  }

  const attemptPost = async (secret: string) => {
    const res = await postBootstrapRequest(port, secret, requestTimeoutMs);
    let parsed: Record<string, unknown> | null = null;
    try {
      const json = JSON.parse(res.bodyText) as unknown;
      if (json && typeof json === "object") {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
    return { statusCode: res.statusCode, parsed };
  };

  const seenSecrets: string[] = [secretInfo.secret];
  try {
    let outcome = await attemptPost(secretInfo.secret);

    // Handle possible restart race where secret rotated between read and POST
    if (outcome.statusCode === 401) {
      let refreshed = readSecret();
      if (!refreshed || refreshed.secret === secretInfo.secret) {
        await sleep(120);
        refreshed = readSecret();
      }
      if (refreshed && refreshed.secret !== secretInfo.secret) {
        seenSecrets.push(refreshed.secret);
        outcome = await attemptPost(refreshed.secret);
      }
    }

    if (outcome.statusCode === 200 && outcome.parsed) {
      const sessionToken =
        typeof outcome.parsed.sessionToken === "string"
          ? outcome.parsed.sessionToken
          : "";
      const user =
        outcome.parsed.user && typeof outcome.parsed.user === "object"
          ? (outcome.parsed.user as Record<string, unknown>)
          : null;
      const memberId =
        typeof outcome.parsed.memberId === "string" ? outcome.parsed.memberId : "";
      const producerMemberId =
        typeof outcome.parsed.producerMemberId === "string"
          ? outcome.parsed.producerMemberId
          : "";
      if (sessionToken && user && memberId && producerMemberId) {
        return {
          ok: true,
          sessionToken,
          user,
          memberId,
          producerMemberId,
          authMode: "local_desktop_auto",
          sessionKind: "local_desktop_auto",
          serverUrl: validated.normalizedUrl,
        };
      }
      return {
        ok: false,
        code: "BOOTSTRAP_FAILED",
        message: "Local bootstrap response was missing required session fields",
      };
    }

    if (
      outcome.statusCode === 403 &&
      outcome.parsed?.code === "LOCAL_AUTO_AUTH_DISABLED"
    ) {
      return {
        ok: false,
        code: "LOCAL_AUTO_AUTH_DISABLED",
        message: "Local desktop auto-auth is disabled on this server",
      };
    }

    if (outcome.statusCode === 401) {
      return {
        ok: false,
        code: "LOCAL_SECRET_UNAVAILABLE",
        message: "Local desktop bootstrap secret was rejected by the server",
      };
    }

    return {
      ok: false,
      code: "BOOTSTRAP_FAILED",
      message: `Local desktop bootstrap failed (HTTP ${outcome.statusCode})`,
    };
  } catch (err) {
    if (!ensuredOnce && port === localPort && deps.ensureLocalServer) {
      ensuredOnce = true;
      await deps.ensureLocalServer().catch(() => undefined);
      const retrySecret = readSecret();
      if (retrySecret) {
        seenSecrets.push(retrySecret.secret);
        try {
          const retry = await attemptPost(retrySecret.secret);
          if (retry.statusCode === 200 && retry.parsed) {
            const sessionToken =
              typeof retry.parsed.sessionToken === "string"
                ? retry.parsed.sessionToken
                : "";
            const user =
              retry.parsed.user && typeof retry.parsed.user === "object"
                ? (retry.parsed.user as Record<string, unknown>)
                : null;
            const memberId =
              typeof retry.parsed.memberId === "string" ? retry.parsed.memberId : "";
            const producerMemberId =
              typeof retry.parsed.producerMemberId === "string"
                ? retry.parsed.producerMemberId
                : "";
            if (sessionToken && user && memberId && producerMemberId) {
              return {
                ok: true,
                sessionToken,
                user,
                memberId,
                producerMemberId,
                authMode: "local_desktop_auto",
                sessionKind: "local_desktop_auto",
                serverUrl: validated.normalizedUrl,
              };
            }
          }
        } catch {
          // fall through to unreachable
        }
      }
      return {
        ok: false,
        code: "LOCAL_SERVER_UNREACHABLE",
        message: `Local GameStudio server on port ${port} is unreachable`,
      };
    }

    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "LOCAL_SERVER_UNREACHABLE",
      message: redactSecrets(msg, seenSecrets),
    };
  }
}
