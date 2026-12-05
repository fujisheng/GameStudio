import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { UserRole } from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import { hashPassword, verifyPassword } from "./password.js";
import { AuthError, generateOpaqueToken, hashToken } from "./tokens.js";

/** 已鉴权用户视图 */
export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: number;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  password_hash: string;
  is_active: number;
  created_at: number;
}

function mapUserRow(row: UserRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  };
}

/** 用户会话与 Runner 长期配对令牌管理服务 */
export class AuthService {
  constructor(
    private readonly db: Database.Database,
    private readonly config: ServerConfig,
  ) {}

  /** 幂等初始化默认管理员账号并返回其 userId */
  ensureDefaultAdmin(): string {
    const existing = this.db
      .prepare("SELECT id FROM users WHERE username = ? LIMIT 1")
      .get(this.config.adminUsername) as { id: string } | undefined;

    if (existing) {
      return existing.id;
    }

    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(this.config.adminPassword);
    const createdAt = Date.now();

    this.db
      .prepare(
        `INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at)
         VALUES (?, ?, ?, 'admin', ?, 1, ?)`,
      )
      .run(userId, this.config.adminUsername, "制作人", passwordHash, createdAt);

    return userId;
  }

  /** 使用用户名与口令登录并签发仅存哈希的 Session Token */
  loginWithPassword(
    username: string,
    password: string,
    userAgent?: string,
  ): { sessionToken: string; user: AuthUser } {
    const row = this.db
      .prepare(
        `SELECT id, username, display_name, role, password_hash, is_active, created_at
         FROM users WHERE username = ? LIMIT 1`,
      )
      .get(username) as UserRow | undefined;

    if (!row || row.is_active !== 1 || !verifyPassword(password, row.password_hash)) {
      throw new AuthError("Invalid username or password", 401, "INVALID_CREDENTIALS");
    }

    const sessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(sessionToken);
    const now = Date.now();
    const expiresAt = now + this.config.sessionTtlSec * 1000;

    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        row.id,
        tokenHash,
        expiresAt,
        userAgent ?? null,
        now,
      );

    return {
      sessionToken,
      user: mapUserRow(row),
    };
  }

  /** 校验 Cookie 中的原始 Session Token 并返回活跃用户 */
  verifySessionToken(rawToken: string): AuthUser | null {
    if (!rawToken) {
      return null;
    }

    const tokenHash = hashToken(rawToken);
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.role, u.password_hash, u.is_active, u.created_at,
                s.expires_at
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?
         LIMIT 1`,
      )
      .get(tokenHash) as (UserRow & { expires_at: number }) | undefined;

    if (!row) {
      return null;
    }

    if (row.expires_at <= Date.now()) {
      this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }

    if (row.is_active !== 1) {
      return null;
    }

    return mapUserRow(row);
  }

  /** 退出登录并清除会话记录 */
  logout(rawToken: string): void {
    if (!rawToken) {
      return;
    }
    this.db
      .prepare("DELETE FROM sessions WHERE token_hash = ?")
      .run(hashToken(rawToken));
  }

  /** 生成 Runner 配对令牌，数据库仅持久化 SHA-256 摘要 */
  createRunnerToken(name: string): { id: string; plainToken: string } {
    const id = crypto.randomUUID();
    const plainToken = `gst_runner_${generateOpaqueToken(24)}`;
    const tokenHash = hashToken(plainToken);

    this.db
      .prepare(
        `INSERT INTO runner_tokens (id, name, token_hash, runner_id, revoked_at, created_at)
         VALUES (?, ?, ?, NULL, NULL, ?)`,
      )
      .run(id, name, tokenHash, Date.now());

    return { id, plainToken };
  }

  /** 校验 Runner Bearer Token 有效性 */
  verifyRunnerToken(plainToken: string): { id: string; runnerId: string | null } | null {
    if (!plainToken) {
      return null;
    }

    const row = this.db
      .prepare(
        `SELECT id, runner_id, revoked_at
         FROM runner_tokens
         WHERE token_hash = ?
         LIMIT 1`,
      )
      .get(hashToken(plainToken)) as
      | { id: string; runner_id: string | null; revoked_at: number | null }
      | undefined;

    if (!row || row.revoked_at !== null) {
      return null;
    }

    return {
      id: row.id,
      runnerId: row.runner_id,
    };
  }

  /** 吊销 Runner 配对令牌 */
  revokeRunnerToken(id: string): void {
    this.db
      .prepare("UPDATE runner_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(Date.now(), id);
  }
}
