import type { RelayServerConfig } from "./relay-server.js";

function parseIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** 从环境变量加载 Relay 配置（禁止在代码中硬编码任何公网地址或密钥） */
export function loadRelayServerConfig(
  env: NodeJS.ProcessEnv = process.env,
): RelayServerConfig {
  const sharedSecret = env.RELAY_SHARED_SECRET?.trim() ?? "";
  if (sharedSecret.length < 8) {
    throw new Error(
      "RELAY_SHARED_SECRET environment variable must be set (minimum 8 characters)",
    );
  }

  const allowedOrigins = (env.RELAY_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    host: env.RELAY_HOST?.trim() || "127.0.0.1",
    port: parseIntEnv(env.RELAY_PORT, 3910),
    sharedSecret,
    publicBaseUrl: env.RELAY_PUBLIC_URL?.trim() || undefined,
    requireTls: env.RELAY_REQUIRE_TLS === "true",
    tlsCertPath: env.RELAY_TLS_CERT?.trim() || undefined,
    tlsKeyPath: env.RELAY_TLS_KEY?.trim() || undefined,
    allowedOrigins,
    heartbeatIntervalMs: parseIntEnv(env.RELAY_HEARTBEAT_INTERVAL_MS, 20_000),
    heartbeatTimeoutMs: parseIntEnv(env.RELAY_HEARTBEAT_TIMEOUT_MS, 60_000),
    requestTimeoutMs: parseIntEnv(env.RELAY_REQUEST_TIMEOUT_MS, 60_000),
    maxBodyBytes: parseIntEnv(env.RELAY_MAX_BODY_BYTES, 64 * 1024 * 1024),
    maxConcurrentHttpPerNode: parseIntEnv(env.RELAY_MAX_CONCURRENT_HTTP, 64),
    maxConcurrentWsPerNode: parseIntEnv(env.RELAY_MAX_CONCURRENT_WS, 32),
    rateLimitWindowMs: parseIntEnv(env.RELAY_RATE_LIMIT_WINDOW_MS, 60_000),
    rateLimitMaxRequests: parseIntEnv(env.RELAY_RATE_LIMIT_MAX_REQUESTS, 300),
    authFailMaxAttempts: parseIntEnv(env.RELAY_AUTH_FAIL_MAX_ATTEMPTS, 20),
    pairingRateLimitMaxRequests: parseIntEnv(env.RELAY_PAIRING_RATE_LIMIT, 10),
  };
}
