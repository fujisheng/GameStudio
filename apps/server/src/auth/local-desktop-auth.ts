import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface LocalDesktopAuthFilePayload {
  schemaVersion: 1;
  pid: number;
  port: number;
  serverStartedAt: number;
  secret: string;
}

export interface LocalDesktopAuthOptions {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homedir?: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function isLoopbackRemoteAddress(addr: string | undefined): boolean {
  if (!addr) {
    return false;
  }
  const normalized = addr.trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1"
  );
}

/**
 * Resolve OS-native internal-disk directory for mirroring the local desktop
 * bootstrap secret file (avoids macOS TCC prompts on removable volumes).
 */
export function resolveLocalDesktopAuthMirrorDir(options?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homedir?: string;
}): string | null {
  const env = options?.env ?? process.env;
  const explicit = env.STUDIO_LOCAL_AUTH_DIR?.trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  if (Boolean(env.VITEST) || env.NODE_ENV === "test") {
    return null;
  }
  const platform = options?.platform ?? process.platform;
  const home = options?.homedir ?? os.homedir();
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "GameStudio", "run");
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    return path.join(localAppData, "GameStudio", "run");
  }
  return path.join(home, ".gamestudio", "run");
}

function writeSecretFileAtomic(
  filePath: string,
  payloadJson: string,
  platform: NodeJS.Platform,
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform !== "win32") {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // ignore if directory permissions cannot be adjusted
    }
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, payloadJson, { encoding: "utf8", mode: 0o600 });
  if (platform !== "win32") {
    fs.chmodSync(tmpPath, 0o600);
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * Manages the per-process 256-bit local desktop auto-auth handshake secret.
 * The secret stays strictly in process memory and 0o600 local runtime files;
 * it is never stored in SQLite, never logged, and never reuses tokenSecret.
 */
export class LocalDesktopAuthManager {
  private readonly dataDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly homedir?: string;
  private readonly secret: string;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowMs: number;
  private readonly writtenPaths = new Set<string>();
  private readonly requestTimestamps: number[] = [];

  constructor(options: LocalDesktopAuthOptions) {
    this.dataDir = options.dataDir;
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.homedir = options.homedir;
    this.secret = crypto.randomBytes(32).toString("hex");
    this.rateLimitMax = options.rateLimitMax ?? 15;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 60_000;
  }

  isEnabled(): boolean {
    const raw = (this.env.STUDIO_LOCAL_AUTO_AUTH ?? "").trim().toLowerCase();
    return raw !== "0" && raw !== "false";
  }

  syncForPort(port: number, serverStartedAt: number): string[] {
    if (!this.isEnabled() || !Number.isInteger(port) || port <= 0) {
      return [];
    }
    const fileName = `local-desktop-auth-${port}.json`;
    const primaryDir = path.resolve(path.join(this.dataDir, "run"));
    const primaryPath = path.join(primaryDir, fileName);
    const mirrorDir = resolveLocalDesktopAuthMirrorDir({
      env: this.env,
      platform: this.platform,
      homedir: this.homedir,
    });

    const payload: LocalDesktopAuthFilePayload = {
      schemaVersion: 1,
      pid: process.pid,
      port,
      serverStartedAt,
      secret: this.secret,
    };
    const payloadJson = JSON.stringify(payload);
    const written: string[] = [];

    try {
      writeSecretFileAtomic(primaryPath, payloadJson, this.platform);
      this.writtenPaths.add(primaryPath);
      written.push(primaryPath);
    } catch (err) {
      console.warn(
        `[local-desktop-auth] Failed to write primary handshake file: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    if (mirrorDir && path.resolve(mirrorDir) !== primaryDir) {
      const mirrorPath = path.join(mirrorDir, fileName);
      try {
        writeSecretFileAtomic(mirrorPath, payloadJson, this.platform);
        this.writtenPaths.add(mirrorPath);
        written.push(mirrorPath);
      } catch (err) {
        console.warn(
          `[local-desktop-auth] Failed to write mirror handshake file: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return written;
  }

  cleanup(): void {
    for (const filePath of this.writtenPaths) {
      try {
        if (!fs.existsSync(filePath)) {
          continue;
        }
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<LocalDesktopAuthFilePayload>;
        if (parsed && parsed.pid === process.pid) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // never fail shutdown or clobber a newer process file
      }
    }
    this.writtenPaths.clear();
  }

  verifySecret(candidate: string): boolean {
    if (typeof candidate !== "string" || candidate.length === 0) {
      return false;
    }
    const candidateBuf = Buffer.from(candidate, "utf8");
    const secretBuf = Buffer.from(this.secret, "utf8");
    if (candidateBuf.length !== secretBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(candidateBuf, secretBuf);
  }

  consumeRateLimit(now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - this.rateLimitWindowMs;
    while (this.requestTimestamps.length > 0 && this.requestTimestamps[0]! <= cutoff) {
      this.requestTimestamps.shift();
    }
    if (this.requestTimestamps.length >= this.rateLimitMax) {
      const oldest = this.requestTimestamps[0]!;
      const retryAfterMs = Math.max(1000, oldest + this.rateLimitWindowMs - now);
      return {
        allowed: false,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }
    this.requestTimestamps.push(now);
    return { allowed: true, retryAfterSec: 0 };
  }
}
