import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LAN_DISCOVERY_UDP_PORT } from "@gamestudio/protocol";
import { stripWindowsExtendedPathPrefix } from "./scheduling/process-spawn.js";

/** 服务端运行配置与核心阈值常量 */
export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  adminUsername: string;
  adminPassword: string;
  tokenSecret: string;
  cookieName: string;
  cookieSecure: boolean;
  sessionTtlSec: number;
  taskTokenTtlSec: number;
  leaseSec: number;
  disconnectGraceSec: number;
  questionMaxTurns: number;
  questionTimeoutSec: number;
  transcriptFlushIntervalMs: number;
  backupKeepCount: number;
  maxArtifactUploadBytes?: number;
  webDistDir: string | null;
  lanDiscoveryEnabled: boolean;
  lanDiscoveryPort: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveSafeConfiguredPath(rawPath: string): string {
  const cleaned = stripWindowsExtendedPathPrefix(rawPath.trim());
  if (/^[A-Za-z]:[\\/]/.test(cleaned) || cleaned.startsWith("\\\\")) {
    return process.platform === "win32" ? path.win32.resolve(cleaned) : cleaned;
  }
  return path.resolve(cleaned);
}

function resolveWebDistDir(env: NodeJS.ProcessEnv): string | null {
  const explicitDir = env.STUDIO_WEB_DIST_DIR?.trim();
  if (explicitDir) {
    return resolveSafeConfiguredPath(explicitDir);
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../web/dist"),
    path.resolve(currentDir, "../../../apps/web/dist"),
  ];

  for (const candidate of candidates) {
    const indexHtml = path.join(candidate, "index.html");
    if (fs.existsSync(indexHtml) && fs.statSync(indexHtml).isFile()) {
      return candidate;
    }
  }

  return null;
}

/** 从环境变量解析 Server 配置并填充生产级默认值 */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const dataDir = env.STUDIO_DATA_DIR?.trim()
    ? resolveSafeConfiguredPath(env.STUDIO_DATA_DIR.trim())
    : path.join(os.homedir(), ".gamestudio");

  const tokenSecret =
    env.STUDIO_TOKEN_SECRET?.trim() || crypto.randomBytes(32).toString("hex");

  return {
    port: parsePositiveInt(env.STUDIO_PORT, 3900),
    host: env.STUDIO_HOST?.trim() || "0.0.0.0",
    dataDir,
    adminUsername: env.STUDIO_ADMIN_USERNAME?.trim() || "admin",
    adminPassword: env.STUDIO_ADMIN_PASSWORD || "gamestudio",
    tokenSecret,
    cookieName: "studio_session",
    cookieSecure: env.STUDIO_COOKIE_SECURE === "true",
    sessionTtlSec: parsePositiveInt(env.STUDIO_SESSION_TTL_SEC, 30 * 24 * 3600),
    taskTokenTtlSec: parsePositiveInt(env.STUDIO_TASK_TOKEN_TTL_SEC, 12 * 3600),
    leaseSec: parsePositiveInt(env.STUDIO_LOCK_LEASE_SEC, 300),
    disconnectGraceSec: parsePositiveInt(env.STUDIO_RUNNER_GRACE_SEC, 90),
    questionMaxTurns: parsePositiveInt(env.STUDIO_QUESTION_MAX_TURNS, 3),
    questionTimeoutSec: parsePositiveInt(env.STUDIO_QUESTION_TIMEOUT_SEC, 15 * 60),
    transcriptFlushIntervalMs: parsePositiveInt(env.STUDIO_TRANSCRIPT_FLUSH_MS, 500),
    backupKeepCount: parsePositiveInt(env.STUDIO_BACKUP_KEEP_COUNT, 7),
    maxArtifactUploadBytes: parsePositiveInt(
      env.STUDIO_MAX_ARTIFACT_UPLOAD_BYTES,
      256 * 1024 * 1024,
    ),
    webDistDir: resolveWebDistDir(env),
    lanDiscoveryEnabled: env.STUDIO_DISCOVERY_ENABLED !== "false",
    lanDiscoveryPort:
      env.STUDIO_DISCOVERY_PORT === "0"
        ? 0
        : parsePositiveInt(env.STUDIO_DISCOVERY_PORT, LAN_DISCOVERY_UDP_PORT),
  };
}
