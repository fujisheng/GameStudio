import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DEFAULT_USER_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  USER_PERMISSION_PRESETS,
  UserPermissionSchema,
  UserRoleSchema,
  isValidAvatarToneId,
  isValidUserAvatarPresetId,
  resolveEffectiveAvatarId,
  type AvatarToneId,
  type User,
  type UserAvatarMimeType,
  type UserAvatarPresetId,
  type UserPermission,
  type UserProjectAccess,
  type UserRole,
} from "@gamestudio/protocol";
import { ServiceError, parseJson, stringifyJson } from "../services/json-helpers.js";
import type { ServerConfig } from "../config.js";
import { getDefaultLocalDiagnosticLogger } from "../diagnostics/index.js";
import { hashPassword, verifyPassword } from "./password.js";
import { AuthError, generateOpaqueToken, hashToken } from "./tokens.js";

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{2,64}$/;

export const LOCAL_DESKTOP_AUTO_USER_AGENT = "GameStudioDesktop/local-auto-auth";
export const LOCAL_DESKTOP_PROBE_USER_AGENT = "GameStudioDesktop/local-auto-auth-probe";
export const DEFAULT_LOCAL_DESKTOP_MAX_RETAINED = 20;
export type LocalDesktopClientKind = "desktop_interactive" | "probe_or_cli";
export type AuthSessionKind = "local_desktop_auto" | "standard";

const AVATAR_MIME_TO_EXT: Readonly<Record<UserAvatarMimeType, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

/** 仅允许 PNG / JPEG / WEBP 魔数头，拒绝伪造后缀、SVG 或脚本内容 */
export function sniffAvatarMimeType(buf: Buffer): UserAvatarMimeType | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/** 已鉴权用户视图（完整包含权限范围与项目访问列表） */
export interface AuthUser extends User {
  mustChangePassword: boolean;
  allProjects: boolean;
  permissions: UserPermission[];
  projectAccess: UserProjectAccess[];
  avatarId: UserAvatarPresetId;
  avatarTone: AvatarToneId | null;
  avatarUrl: string | null;
  roleTitle: string | null;
  updatedAt: number;
}

export interface ProjectAccessInput {
  projectId: string;
  permissionsOverride?: UserPermission[] | null;
}

export interface CreateUserInput {
  username: string;
  displayName: string;
  password: string;
  role?: UserRole;
  allProjects?: boolean;
  permissions?: UserPermission[];
  projectAccess?: ProjectAccessInput[];
  mustChangePassword?: boolean;
  isActive?: boolean;
}

export interface UpdateUserInput {
  username?: string;
  displayName?: string;
  role?: UserRole;
  allProjects?: boolean;
  permissions?: UserPermission[];
  projectAccess?: ProjectAccessInput[];
  isActive?: boolean;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  password_hash: string;
  is_active: number;
  must_change_password?: number;
  all_projects?: number;
  permissions_json?: string;
  avatar_id?: string | null;
  avatar_tone?: string | null;
  avatar_file?: string | null;
  avatar_mime?: string | null;
  avatar_updated_at?: number | null;
  role_title?: string | null;
  updated_at?: number | null;
  created_at: number;
}

interface UserProjectAccessRow {
  id: string;
  user_id: string;
  project_id: string;
  permissions_override_json: string | null;
  created_at: number;
}

function defaultPermissionsForRole(role: UserRole): UserPermission[] {
  if (role === "admin") {
    return [...USER_PERMISSION_PRESETS.super_admin.permissions];
  }
  if (role === "producer") {
    return [...USER_PERMISSION_PRESETS.producer.permissions];
  }
  return [...USER_PERMISSION_PRESETS.collaborator.permissions];
}

function normalizePermissions(raw: UserPermission[] | undefined, fallbackRole: UserRole): UserPermission[] {
  const source = raw ?? defaultPermissionsForRole(fallbackRole);
  const seen = new Set<UserPermission>();
  const normalized: UserPermission[] = [];
  for (const item of source) {
    const parsed = UserPermissionSchema.safeParse(item);
    if (parsed.success && !seen.has(parsed.data)) {
      seen.add(parsed.data);
      normalized.push(parsed.data);
    }
  }
  // 拥有任何写或审批能力时自动包含 view，避免出现能操作但看不见的死锁权限配置
  if (normalized.length > 0 && !seen.has("view")) {
    normalized.unshift("view");
  }
  return normalized;
}

function normalizeUsername(raw: string): string {
  const trimmed = raw.trim();
  if (!USERNAME_PATTERN.test(trimmed)) {
    throw new ServiceError(
      "Username must be 2-64 chars containing letters, numbers, '.', '_' or '-'",
      400,
      "INVALID_USERNAME",
    );
  }
  return trimmed;
}

function normalizePassword(raw: string): string {
  if (typeof raw !== "string" || raw.length < 6) {
    throw new ServiceError(
      "Password must be at least 6 characters",
      400,
      "INVALID_PASSWORD",
    );
  }
  return raw;
}

/** 用户会话、多账号 RBAC 权限矩阵与 Runner 长期配对令牌管理服务 */
export class AuthService {
  private upgradedRbacColumnsCached = false;
  private avatarColumnsCached = false;
  private avatarToneColumnCached = false;
  private roleTitleColumnCached = false;
  private stmtGetUserById: Database.Statement | null = null;
  private stmtGetProjectAccessByUserId: Database.Statement | null = null;

  constructor(
    private readonly db: Database.Database,
    private readonly config: ServerConfig,
  ) {}

  private hasAvatarColumns(): boolean {
    if (this.avatarColumnsCached) {
      return true;
    }
    const rows = this.db
      .prepare("PRAGMA table_info(users)")
      .all() as Array<{ name: string }>;
    const hasCols = rows.some((r) => r.name === "avatar_id");
    if (hasCols) {
      this.avatarColumnsCached = true;
    }
    return hasCols;
  }

  private hasAvatarToneColumn(): boolean {
    if (this.avatarToneColumnCached) {
      return true;
    }
    const rows = this.db
      .prepare("PRAGMA table_info(users)")
      .all() as Array<{ name: string }>;
    const hasCol = rows.some((r) => r.name === "avatar_tone");
    if (hasCol) {
      this.avatarToneColumnCached = true;
    }
    return hasCol;
  }

  private hasRoleTitleColumn(): boolean {
    if (this.roleTitleColumnCached) {
      return true;
    }
    const rows = this.db
      .prepare("PRAGMA table_info(users)")
      .all() as Array<{ name: string }>;
    const hasCol = rows.some((r) => r.name === "role_title");
    if (hasCol) {
      this.roleTitleColumnCached = true;
    }
    return hasCol;
  }

  private getAvatarsDir(): string {
    return path.resolve(path.join(this.config.dataDir, "avatars"));
  }

  private resolveAvatarAbsPath(fileName: string): string {
    if (!fileName || path.basename(fileName) !== fileName) {
      throw new ServiceError("Invalid avatar file path", 400, "INVALID_AVATAR_PATH");
    }
    const avatarsDir = this.getAvatarsDir();
    const resolved = path.resolve(path.join(avatarsDir, fileName));
    if (!resolved.startsWith(avatarsDir + path.sep)) {
      throw new ServiceError("Invalid avatar file path", 400, "INVALID_AVATAR_PATH");
    }
    return resolved;
  }

  private removeCustomAvatarFile(fileName: string | null | undefined): void {
    if (!fileName || path.basename(fileName) !== fileName) {
      return;
    }
    try {
      const absPath = this.resolveAvatarAbsPath(fileName);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // 忽略清理失败，避免影响主流程
    }
  }

  private hasUpgradedRbacColumns(): boolean {
    if (this.upgradedRbacColumnsCached) {
      return true;
    }
    const rows = this.db
      .prepare("PRAGMA table_info(users)")
      .all() as Array<{ name: string }>;
    const upgraded = rows.some((r) => r.name === "permissions_json");
    if (upgraded) {
      this.upgradedRbacColumnsCached = true;
    }
    return upgraded;
  }

  private listProjectAccessByUserIds(userIds: string[]): Map<string, UserProjectAccess[]> {
    const result = new Map<string, UserProjectAccess[]>();
    if (userIds.length === 0 || !this.hasUpgradedRbacColumns()) {
      return result;
    }

    let rows: UserProjectAccessRow[];
    if (userIds.length === 1) {
      if (!this.stmtGetProjectAccessByUserId) {
        this.stmtGetProjectAccessByUserId = this.db.prepare(
          `SELECT id, user_id, project_id, permissions_override_json, created_at
           FROM user_project_access
           WHERE user_id = ?
           ORDER BY created_at ASC`,
        );
      }
      rows = this.stmtGetProjectAccessByUserId.all(
        userIds[0]!,
      ) as UserProjectAccessRow[];
    } else {
      const placeholders = userIds.map(() => "?").join(", ");
      rows = this.db
        .prepare(
          `SELECT id, user_id, project_id, permissions_override_json, created_at
           FROM user_project_access
           WHERE user_id IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(...userIds) as UserProjectAccessRow[];
    }

    for (const row of rows) {
      const list = result.get(row.user_id) ?? [];
      let permissionsOverride: UserPermission[] | null = null;
      if (row.permissions_override_json !== null) {
        const parsed = parseJson<unknown[]>(row.permissions_override_json, []);
        permissionsOverride = parsed
          .map((item) => UserPermissionSchema.safeParse(item))
          .filter((res) => res.success)
          .map((res) => res.data);
      }
      list.push({
        id: row.id,
        userId: row.user_id,
        projectId: row.project_id,
        permissionsOverride,
        createdAt: row.created_at,
      });
      result.set(row.user_id, list);
    }
    return result;
  }

  private mapUserRow(
    row: UserRow,
    accessList: UserProjectAccess[] = [],
  ): AuthUser {
    const role = UserRoleSchema.parse(row.role);
    const allProjects =
      role === "admin"
        ? true
        : row.all_projects !== undefined
          ? row.all_projects === 1
          : role === "producer";
    const parsedPerms =
      row.permissions_json !== undefined
        ? parseJson<unknown[]>(row.permissions_json, defaultPermissionsForRole(role))
            .map((p) => UserPermissionSchema.safeParse(p))
            .filter((r) => r.success)
            .map((r) => r.data)
        : defaultPermissionsForRole(role);
    const permissions =
      role === "admin"
        ? [...USER_PERMISSION_PRESETS.super_admin.permissions]
        : parsedPerms;

    const avatarFile = row.avatar_file ?? null;
    const avatarVersion =
      row.avatar_updated_at ?? row.updated_at ?? row.created_at;

    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role,
      isActive: row.is_active === 1,
      mustChangePassword: row.must_change_password === 1,
      allProjects,
      permissions,
      projectAccess: accessList,
      avatarId: resolveEffectiveAvatarId(row.avatar_id),
      avatarTone: isValidAvatarToneId(row.avatar_tone) ? row.avatar_tone : null,
      avatarUrl: avatarFile
        ? `/api/users/${encodeURIComponent(row.id)}/avatar?v=${avatarVersion}`
        : null,
      roleTitle:
        typeof row.role_title === "string" && row.role_title.trim()
          ? row.role_title.trim()
          : null,
      updatedAt: row.updated_at ?? row.created_at,
      createdAt: row.created_at,
    };
  }

  /** 幂等初始化默认管理员账号（仅当系统不存在任何活跃管理员时创建，避免改名后重启重建） */
  ensureDefaultAdmin(): string {
    const existingActiveAdmin = this.db
      .prepare(
        "SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY created_at ASC LIMIT 1",
      )
      .get() as { id: string } | undefined;

    if (existingActiveAdmin) {
      return existingActiveAdmin.id;
    }

    const existingByName = this.db
      .prepare("SELECT id FROM users WHERE username = ? LIMIT 1")
      .get(this.config.adminUsername) as { id: string } | undefined;

    if (existingByName) {
      return existingByName.id;
    }

    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(this.config.adminPassword);
    const createdAt = Date.now();
    const adminPermissions = stringifyJson(USER_PERMISSION_PRESETS.super_admin.permissions);

    if (this.hasUpgradedRbacColumns()) {
      this.db
        .prepare(
          `INSERT INTO users (
             id, username, display_name, role, password_hash, is_active,
             must_change_password, all_projects, permissions_json, updated_at, created_at
           )
           VALUES (?, ?, ?, 'admin', ?, 1, 1, 1, ?, ?, ?)`,
        )
        .run(
          userId,
          this.config.adminUsername,
          "制作人",
          passwordHash,
          adminPermissions,
          createdAt,
          createdAt,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at)
           VALUES (?, ?, ?, 'admin', ?, 1, ?)`,
        )
        .run(userId, this.config.adminUsername, "制作人", passwordHash, createdAt);
    }

    return userId;
  }

  /** 使用用户名与口令登录并签发仅存哈希的 Session Token */
  loginWithPassword(
    username: string,
    password: string,
    userAgent?: string,
  ): { sessionToken: string; user: AuthUser } {
    const row = this.db
      .prepare("SELECT * FROM users WHERE username = ? LIMIT 1")
      .get(username) as UserRow | undefined;

    if (!row || row.is_active !== 1 || !verifyPassword(password, row.password_hash)) {
      throw new AuthError("Invalid username or password", 401, "INVALID_CREDENTIALS");
    }

    const now = Date.now();
    if (
      this.hasUpgradedRbacColumns() &&
      row.role === "admin" &&
      row.username === this.config.adminUsername &&
      password === this.config.adminPassword &&
      row.must_change_password !== 1
    ) {
      this.db
        .prepare("UPDATE users SET must_change_password = 1, updated_at = ? WHERE id = ?")
        .run(now, row.id);
      row.must_change_password = 1;
      row.updated_at = now;
    }

    const sessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(sessionToken);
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

    const accessMap = this.listProjectAccessByUserIds([row.id]);
    return {
      sessionToken,
      user: this.mapUserRow(row, accessMap.get(row.id) ?? []),
    };
  }

  /** 校验原始 Session Token 并在剩余有效期不足一半时自动滑动续期 */
  verifySessionTokenWithMeta(
    rawToken: string,
  ): { user: AuthUser; renewed: boolean; sessionKind: AuthSessionKind } | null {
    if (!rawToken) {
      return null;
    }

    const now = Date.now();
    const tokenHash = hashToken(rawToken);
    const row = this.db
      .prepare(
        `SELECT u.*, s.expires_at, s.user_agent
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?
         LIMIT 1`,
      )
      .get(tokenHash) as (UserRow & { expires_at: number; user_agent?: string | null }) | undefined;

    if (!row) {
      return null;
    }

    if (row.expires_at <= now) {
      this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }

    if (row.is_active !== 1) {
      return null;
    }

    let renewed = false;
    const ttlMs = this.config.sessionTtlSec * 1000;
    if (ttlMs > 0 && row.expires_at - now < Math.floor(ttlMs / 2)) {
      const nextExpiresAt = now + ttlMs;
      this.db
        .prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
        .run(nextExpiresAt, tokenHash);
      renewed = true;
    }

    const accessMap = this.listProjectAccessByUserIds([row.id]);
    const sessionKind: AuthSessionKind =
      row.user_agent === LOCAL_DESKTOP_AUTO_USER_AGENT ||
      row.user_agent === LOCAL_DESKTOP_PROBE_USER_AGENT
        ? "local_desktop_auto"
        : "standard";
    return {
      user: this.mapUserRow(row, accessMap.get(row.id) ?? []),
      renewed,
      sessionKind,
    };
  }

  /** 校验 Cookie 中的原始 Session Token 并返回活跃用户（含最新权限与项目访问配置） */
  verifySessionToken(rawToken: string): AuthUser | null {
    return this.verifySessionTokenWithMeta(rawToken)?.user ?? null;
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

  /** 为已验证授权的设备签发长期会话令牌并返回原始令牌与哈希（复用标准 sessions 鉴权机制） */
  createSessionForUser(
    userId: string,
    userAgent?: string,
  ): { sessionToken: string; tokenHash: string; expiresAt: number } {
    const now = Date.now();
    const sessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(sessionToken);
    const expiresAt = now + this.config.sessionTtlSec * 1000;

    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        userId,
        tokenHash,
        expiresAt,
        userAgent ?? null,
        now,
      );

    return { sessionToken, tokenHash, expiresAt };
  }

  /** 解析本机主管理员账号（不依赖固定用户名 admin，兼容改名后的所有者账号） */
  resolvePrimaryLocalOwner(): AuthUser | null {
    let row = this.db
      .prepare(
        "SELECT * FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY created_at ASC, id ASC LIMIT 1",
      )
      .get() as UserRow | undefined;
    if (!row) {
      row = this.db
        .prepare(
          "SELECT * FROM users WHERE is_active = 1 ORDER BY created_at ASC, id ASC LIMIT 1",
        )
        .get() as UserRow | undefined;
    }
    if (!row) {
      return null;
    }
    const accessMap = this.listProjectAccessByUserIds([row.id]);
    return this.mapUserRow(row, accessMap.get(row.id) ?? []);
  }

  /**
   * 为本机受信任桌面客户端或本机 CLI/探针签发所有者标准会话。
   * 区分交互桌面会话与临时探针/CLI 会话，先清理已过期记录，再按各自上限修剪，
   * 绝不因多窗口、探针或 CLI 握手把活跃运行中的桌面端会话踢下线，
   * 也绝不影响手机、普通浏览器、配对设备或任何其他 user_agent 会话。
   */
  createLocalDesktopSession(options?: {
    maxRetained?: number;
    clientKind?: LocalDesktopClientKind;
  }): { sessionToken: string; tokenHash: string; expiresAt: number; user: AuthUser } {
    const owner = this.resolvePrimaryLocalOwner();
    if (!owner) {
      throw new ServiceError(
        "No active local owner account found",
        404,
        "LOCAL_OWNER_NOT_FOUND",
      );
    }
    const clientKind: LocalDesktopClientKind =
      options?.clientKind === "probe_or_cli" ? "probe_or_cli" : "desktop_interactive";
    const targetUa =
      clientKind === "probe_or_cli"
        ? LOCAL_DESKTOP_PROBE_USER_AGENT
        : LOCAL_DESKTOP_AUTO_USER_AGENT;
    const defaultCap =
      clientKind === "probe_or_cli" ? 10 : DEFAULT_LOCAL_DESKTOP_MAX_RETAINED;
    const maxRetained = Math.max(1, Math.floor(options?.maxRetained ?? defaultCap));
    const now = Date.now();
    const created = this.db.transaction(() => {
      this.db
        .prepare(
          `DELETE FROM sessions
           WHERE user_id = ?
             AND user_agent = ?
             AND expires_at <= ?`,
        )
        .run(owner.id, targetUa, now);
      const issued = this.createSessionForUser(owner.id, targetUa);
      this.db
        .prepare(
          `DELETE FROM sessions
           WHERE user_id = ?
             AND user_agent = ?
             AND expires_at > ?
             AND id NOT IN (
               SELECT id FROM sessions
               WHERE user_id = ? AND user_agent = ? AND expires_at > ?
               ORDER BY created_at DESC, rowid DESC
               LIMIT ?
             )`,
        )
        .run(owner.id, targetUa, now, owner.id, targetUa, now, maxRetained);
      return issued;
    })();
    getDefaultLocalDiagnosticLogger().logInfo({
      domain: "system",
      event: "auth.local_desktop_issued",
      message: "Issued local desktop session",
      payload: {
        userId: owner.id,
        clientKind,
        maxRetained,
        expiresAt: created.expiresAt,
      },
    });
    return {
      ...created,
      user: owner,
    };
  }

  /** 按会话哈希立即吊销目标会话（用于撤销已记住移动设备授权） */
  revokeSessionByHash(tokenHash: string): void {
    if (!tokenHash) {
      return;
    }
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  }

  /** 按用户 ID 读取完整账号实体 */
  getUserById(userId: string): AuthUser | null {
    if (!this.stmtGetUserById) {
      this.stmtGetUserById = this.db.prepare(
        "SELECT * FROM users WHERE id = ? LIMIT 1",
      );
    }
    const row = this.stmtGetUserById.get(userId) as UserRow | undefined;
    if (!row) {
      return null;
    }
    const accessMap = this.listProjectAccessByUserIds([row.id]);
    return this.mapUserRow(row, accessMap.get(row.id) ?? []);
  }

  /** 列出全部账号及各自可见项目权限 */
  listUsers(): AuthUser[] {
    const rows = this.db
      .prepare("SELECT * FROM users ORDER BY created_at ASC, username ASC")
      .all() as UserRow[];
    const accessMap = this.listProjectAccessByUserIds(rows.map((r) => r.id));
    return rows.map((row) => this.mapUserRow(row, accessMap.get(row.id) ?? []));
  }

  /** 当前登录用户修改自己的用户名、显示名称、职位头衔、预设头像或底色基调 */
  updateOwnProfile(
    userId: string,
    patch: {
      username?: string;
      displayName?: string;
      roleTitle?: string | null;
      avatarId?: string | null;
      avatarTone?: string | null;
    },
  ): AuthUser {
    const current = this.getUserById(userId);
    if (!current) {
      throw new ServiceError("User not found", 404, "USER_NOT_FOUND");
    }

    const nextUsername =
      patch.username !== undefined
        ? normalizeUsername(patch.username)
        : current.username;
    const nextDisplayName =
      patch.displayName !== undefined
        ? patch.displayName.trim()
        : current.displayName;
    if (!nextDisplayName) {
      throw new ServiceError("displayName cannot be empty", 400, "INVALID_DISPLAY_NAME");
    }

    if (nextUsername !== current.username) {
      const conflict = this.db
        .prepare("SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1")
        .get(nextUsername, userId) as { id: string } | undefined;
      if (conflict) {
        throw new ServiceError(
          `Username '${nextUsername}' is already taken`,
          409,
          "USERNAME_TAKEN",
        );
      }
    }

    let resolvedAvatarId: UserAvatarPresetId | undefined;
    if (patch.avatarId !== undefined) {
      if (patch.avatarId === null || patch.avatarId === "") {
        resolvedAvatarId = DEFAULT_USER_AVATAR_PRESET_ID;
      } else {
        if (!isValidUserAvatarPresetId(patch.avatarId)) {
          throw new ServiceError(
            "Invalid avatar preset",
            400,
            "INVALID_AVATAR_PRESET",
          );
        }
        resolvedAvatarId = patch.avatarId;
      }
    }

    let resolvedAvatarTone: AvatarToneId | null | undefined;
    if (patch.avatarTone !== undefined) {
      if (patch.avatarTone === null || patch.avatarTone === "") {
        resolvedAvatarTone = null;
      } else {
        if (!isValidAvatarToneId(patch.avatarTone)) {
          throw new ServiceError(
            "Invalid avatar tone",
            400,
            "INVALID_AVATAR_TONE",
          );
        }
        resolvedAvatarTone = patch.avatarTone;
      }
    }

    const now = Date.now();
    const sets: string[] = ["username = ?", "display_name = ?", "updated_at = ?"];
    const params: unknown[] = [nextUsername, nextDisplayName, now];
    let existingAvatarFile: string | null = null;
    let shouldUpdateAvatarTimestamp = false;

    if (resolvedAvatarId !== undefined && this.hasAvatarColumns()) {
      const existingRow = this.db
        .prepare("SELECT avatar_file FROM users WHERE id = ? LIMIT 1")
        .get(userId) as { avatar_file: string | null } | undefined;
      existingAvatarFile = existingRow?.avatar_file ?? null;
      sets.push("avatar_id = ?", "avatar_file = NULL", "avatar_mime = NULL");
      params.push(resolvedAvatarId);
      shouldUpdateAvatarTimestamp = true;
    }

    if (resolvedAvatarTone !== undefined && this.hasAvatarToneColumn()) {
      sets.push("avatar_tone = ?");
      params.push(resolvedAvatarTone);
      shouldUpdateAvatarTimestamp = true;
    }

    if (shouldUpdateAvatarTimestamp && this.hasAvatarColumns()) {
      sets.push("avatar_updated_at = ?");
      params.push(now);
    }

    if (patch.roleTitle !== undefined && this.hasRoleTitleColumn()) {
      const normalizedRoleTitle =
        typeof patch.roleTitle === "string" ? patch.roleTitle.trim().slice(0, 80) : "";
      sets.push("role_title = ?");
      params.push(normalizedRoleTitle || null);
    }

    params.push(userId);
    this.db
      .prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`)
      .run(...params);

    if (existingAvatarFile) {
      this.removeCustomAvatarFile(existingAvatarFile);
    }

    return this.getUserById(userId)!;
  }

  /** 校验并保存当前用户的自定义头像图片（PNG/JPEG/WEBP，≤2MB） */
  saveOwnCustomAvatar(userId: string, params: { buffer: Buffer }): AuthUser {
    const existingRow = this.db
      .prepare("SELECT id, avatar_file FROM users WHERE id = ? LIMIT 1")
      .get(userId) as { id: string; avatar_file?: string | null } | undefined;
    if (!existingRow) {
      throw new ServiceError("User not found", 404, "USER_NOT_FOUND");
    }
    if (!this.hasAvatarColumns()) {
      throw new ServiceError(
        "Avatar storage migration is not applied",
        503,
        "AVATAR_MIGRATION_REQUIRED",
      );
    }
    if (!params.buffer || params.buffer.length === 0) {
      throw new ServiceError("头像图片内容不能为空", 400, "EMPTY_AVATAR_FILE");
    }
    if (params.buffer.length > USER_AVATAR_MAX_BYTES) {
      throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
    }
    const mimeType = sniffAvatarMimeType(params.buffer);
    if (!mimeType) {
      throw new ServiceError(
        "仅支持 PNG、JPEG 或 WEBP 格式的真实图片文件",
        400,
        "INVALID_AVATAR_FORMAT",
      );
    }

    const avatarsDir = this.getAvatarsDir();
    fs.mkdirSync(avatarsDir, { recursive: true });
    const ext = AVATAR_MIME_TO_EXT[mimeType];
    const safeUserKey = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const targetFileName = `${safeUserKey}${ext}`;
    const targetAbsPath = this.resolveAvatarAbsPath(targetFileName);
    const tmpAbsPath = this.resolveAvatarAbsPath(
      `${safeUserKey}.${crypto.randomBytes(6).toString("hex")}.tmp`,
    );

    try {
      fs.writeFileSync(tmpAbsPath, params.buffer);
      fs.renameSync(tmpAbsPath, targetAbsPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpAbsPath)) {
          fs.unlinkSync(tmpAbsPath);
        }
      } catch {
        // ignore cleanup error
      }
      throw err;
    }

    if (existingRow.avatar_file && existingRow.avatar_file !== targetFileName) {
      this.removeCustomAvatarFile(existingRow.avatar_file);
    }

    const now = Date.now();
    this.db
      .prepare(
        `UPDATE users
         SET avatar_file = ?, avatar_mime = ?, avatar_updated_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(targetFileName, mimeType, now, now, userId);

    return this.getUserById(userId)!;
  }

  /** 将当前用户头像重置为默认预设并删除磁盘自定义文件 */
  resetOwnAvatar(userId: string): AuthUser {
    const existingRow = this.db
      .prepare("SELECT id, avatar_file FROM users WHERE id = ? LIMIT 1")
      .get(userId) as { id: string; avatar_file?: string | null } | undefined;
    if (!existingRow) {
      throw new ServiceError("User not found", 404, "USER_NOT_FOUND");
    }
    if (this.hasAvatarColumns()) {
      const now = Date.now();
      const toneClause = this.hasAvatarToneColumn() ? ", avatar_tone = NULL" : "";
      this.db
        .prepare(
          `UPDATE users
           SET avatar_id = ?, avatar_file = NULL, avatar_mime = NULL${toneClause}, avatar_updated_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(DEFAULT_USER_AVATAR_PRESET_ID, now, now, userId);
      this.removeCustomAvatarFile(existingRow.avatar_file);
    }
    return this.getUserById(userId)!;
  }

  /** 读取用户已上传的自定义头像文件元信息（含路径防穿越校验） */
  getUserAvatarFile(
    userId: string,
  ): { absPath: string; mimeType: string; updatedAt: number } | null {
    if (!this.hasAvatarColumns()) {
      return null;
    }
    const row = this.db
      .prepare(
        `SELECT avatar_file, avatar_mime, avatar_updated_at, updated_at, created_at
         FROM users
         WHERE id = ?
         LIMIT 1`,
      )
      .get(userId) as
      | {
          avatar_file: string | null;
          avatar_mime: string | null;
          avatar_updated_at: number | null;
          updated_at: number | null;
          created_at: number;
        }
      | undefined;
    if (!row || !row.avatar_file || !row.avatar_mime) {
      return null;
    }
    try {
      const absPath = this.resolveAvatarAbsPath(row.avatar_file);
      if (!fs.existsSync(absPath)) {
        return null;
      }
      return {
        absPath,
        mimeType: row.avatar_mime,
        updatedAt: row.avatar_updated_at ?? row.updated_at ?? row.created_at,
      };
    } catch {
      return null;
    }
  }

  /** 当前登录用户校验旧口令并修改密码，同时吊销其他设备旧会话 */
  changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    keepRawSessionToken?: string,
    options?: {
      allowDefaultPasswordBypassForLocalDesktop?: boolean;
      currentSessionKind?: AuthSessionKind;
    },
  ): AuthUser {
    const row = this.db
      .prepare("SELECT * FROM users WHERE id = ? LIMIT 1")
      .get(userId) as UserRow | undefined;
    if (!row) {
      throw new ServiceError("User not found", 404, "USER_NOT_FOUND");
    }
    const canBypassCurrentPassword =
      Boolean(options?.allowDefaultPasswordBypassForLocalDesktop) &&
      options?.currentSessionKind === "local_desktop_auto" &&
      (!currentPassword || currentPassword.length === 0) &&
      row.must_change_password === 1 &&
      verifyPassword(this.config.adminPassword, row.password_hash);
    if (!canBypassCurrentPassword) {
      if (!currentPassword || !verifyPassword(currentPassword, row.password_hash)) {
        throw new AuthError("当前密码不正确", 401, "INVALID_CURRENT_PASSWORD");
      }
    }

    const validatedNew = normalizePassword(newPassword);
    const nextHash = hashPassword(validatedNew);
    const now = Date.now();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE users
           SET password_hash = ?, must_change_password = 0, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextHash, now, userId);

      if (keepRawSessionToken) {
        this.db
          .prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?")
          .run(userId, hashToken(keepRawSessionToken));
      } else {
        this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
      }
    })();

    return this.getUserById(userId)!;
  }

  private assertNotLastActiveAdmin(targetUserId: string, nextRole: UserRole, nextActive: boolean): void {
    if (nextRole === "admin" && nextActive) {
      return;
    }
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?",
      )
      .get(targetUserId) as { count: number };
    if (row.count === 0) {
      throw new ServiceError(
        "系统必须保留至少一个启用状态的超级管理员账号",
        409,
        "LAST_ADMIN_PROTECTED",
      );
    }
  }

  private writeProjectAccess(
    userId: string,
    entries: ProjectAccessInput[],
    now: number,
  ): void {
    this.db.prepare("DELETE FROM user_project_access WHERE user_id = ?").run(userId);
    const insertStmt = this.db.prepare(
      `INSERT INTO user_project_access (id, user_id, project_id, permissions_override_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!entry.projectId || seen.has(entry.projectId)) {
        continue;
      }
      const projectExists = this.db
        .prepare("SELECT id FROM projects WHERE id = ? LIMIT 1")
        .get(entry.projectId) as { id: string } | undefined;
      if (!projectExists) {
        throw new ServiceError(
          `Project '${entry.projectId}' not found`,
          404,
          "PROJECT_NOT_FOUND",
        );
      }
      seen.add(entry.projectId);
      const overrideJson =
        entry.permissionsOverride && entry.permissionsOverride.length > 0
          ? stringifyJson(normalizePermissions(entry.permissionsOverride, "member"))
          : null;
      insertStmt.run(crypto.randomUUID(), userId, entry.projectId, overrideJson, now);
    }
  }

  /** 管理员创建新账号并配置可见项目与权限 */
  createUser(input: CreateUserInput): AuthUser {
    const username = normalizeUsername(input.username);
    const displayName = input.displayName.trim();
    if (!displayName) {
      throw new ServiceError("displayName cannot be empty", 400, "INVALID_DISPLAY_NAME");
    }
    const password = normalizePassword(input.password);
    const role = UserRoleSchema.parse(input.role ?? "member");

    const conflict = this.db
      .prepare("SELECT id FROM users WHERE username = ? LIMIT 1")
      .get(username) as { id: string } | undefined;
    if (conflict) {
      throw new ServiceError(
        `Username '${username}' already exists`,
        409,
        "USERNAME_TAKEN",
      );
    }

    const allProjects = role === "admin" ? true : (input.allProjects ?? role === "producer");
    const permissions = normalizePermissions(input.permissions, role);
    const passwordHash = hashPassword(password);
    const now = Date.now();
    const id = crypto.randomUUID();
    const isActive = input.isActive !== false ? 1 : 0;
    const mustChange = input.mustChangePassword ? 1 : 0;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (
             id, username, display_name, role, password_hash, is_active,
             must_change_password, all_projects, permissions_json, updated_at, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          username,
          displayName,
          role,
          passwordHash,
          isActive,
          mustChange,
          allProjects ? 1 : 0,
          stringifyJson(permissions),
          now,
          now,
        );

      if (input.projectAccess && input.projectAccess.length > 0) {
        this.writeProjectAccess(id, input.projectAccess, now);
      }
    })();

    return this.getUserById(id)!;
  }

  /** 管理员更新账号状态、角色、功能权限或可见项目列表 */
  updateUser(userId: string, patch: UpdateUserInput): AuthUser {
    const current = this.getUserById(userId);
    if (!current) {
      throw new ServiceError(`User '${userId}' not found`, 404, "USER_NOT_FOUND");
    }

    const nextUsername =
      patch.username !== undefined
        ? normalizeUsername(patch.username)
        : current.username;
    const nextDisplayName =
      patch.displayName !== undefined
        ? patch.displayName.trim()
        : current.displayName;
    if (!nextDisplayName) {
      throw new ServiceError("displayName cannot be empty", 400, "INVALID_DISPLAY_NAME");
    }

    const nextRole =
      patch.role !== undefined ? UserRoleSchema.parse(patch.role) : current.role;
    const nextActive = patch.isActive ?? current.isActive;
    if (current.role === "admin" && current.isActive) {
      this.assertNotLastActiveAdmin(userId, nextRole, nextActive);
    }

    if (nextUsername !== current.username) {
      const conflict = this.db
        .prepare("SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1")
        .get(nextUsername, userId) as { id: string } | undefined;
      if (conflict) {
        throw new ServiceError(
          `Username '${nextUsername}' already exists`,
          409,
          "USERNAME_TAKEN",
        );
      }
    }

    const nextAllProjects =
      nextRole === "admin"
        ? true
        : (patch.allProjects ?? current.allProjects);
    const nextPermissions =
      nextRole === "admin"
        ? [...USER_PERMISSION_PRESETS.super_admin.permissions]
        : normalizePermissions(patch.permissions ?? current.permissions, nextRole);
    const now = Date.now();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE users
           SET username = ?, display_name = ?, role = ?, is_active = ?,
               all_projects = ?, permissions_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextUsername,
          nextDisplayName,
          nextRole,
          nextActive ? 1 : 0,
          nextAllProjects ? 1 : 0,
          stringifyJson(nextPermissions),
          now,
          userId,
        );

      if (patch.projectAccess !== undefined) {
        this.writeProjectAccess(userId, patch.projectAccess, now);
      }

      if (!nextActive) {
        this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
      }
    })();

    return this.getUserById(userId)!;
  }

  /** 管理员重置指定账号密码并强制其已有会话下线 */
  resetUserPassword(
    userId: string,
    newPassword: string,
    mustChangePassword = true,
  ): AuthUser {
    const current = this.getUserById(userId);
    if (!current) {
      throw new ServiceError(`User '${userId}' not found`, 404, "USER_NOT_FOUND");
    }

    const validated = normalizePassword(newPassword);
    const nextHash = hashPassword(validated);
    const now = Date.now();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE users
           SET password_hash = ?, must_change_password = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextHash, mustChangePassword ? 1 : 0, now, userId);
      this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    })();

    return this.getUserById(userId)!;
  }

  /** 管理员删除账号（保护最后一个活跃管理员及不可误删唯一管理员） */
  deleteUser(userId: string): void {
    const current = this.getUserById(userId);
    if (!current) {
      throw new ServiceError(`User '${userId}' not found`, 404, "USER_NOT_FOUND");
    }
    if (current.role === "admin" && current.isActive) {
      this.assertNotLastActiveAdmin(userId, "member", false);
    }
    const avatarRow = this.hasAvatarColumns()
      ? (this.db
          .prepare("SELECT avatar_file FROM users WHERE id = ? LIMIT 1")
          .get(userId) as { avatar_file: string | null } | undefined)
      : undefined;
    this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    this.removeCustomAvatarFile(avatarRow?.avatar_file);
  }

  /** 若受限范围账号创建了新项目，自动为其授予该项目访问权限 */
  grantProjectAccessIfScoped(userId: string, projectId: string): void {
    const user = this.getUserById(userId);
    if (!user || user.allProjects || !this.hasUpgradedRbacColumns()) {
      return;
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_project_access (id, user_id, project_id, permissions_override_json, created_at)
         VALUES (?, ?, ?, NULL, ?)`,
      )
      .run(crypto.randomUUID(), userId, projectId, Date.now());
  }

  /** 获取用户可见项目 ID 集合；返回 null 表示拥有全部项目可见性 */
  getAccessibleProjectIds(user: AuthUser): Set<string> | null {
    if (user.role === "admin" || user.allProjects) {
      return null;
    }
    return new Set(user.projectAccess.map((entry) => entry.projectId));
  }

  /** 判定用户（或用户 ID）是否可访问目标项目 */
  canUserAccessProject(userOrId: AuthUser | string, projectId: string): boolean {
    const user =
      typeof userOrId === "string" ? this.getUserById(userOrId) : userOrId;
    if (!user || !user.isActive) {
      return false;
    }
    if (user.role === "admin" || user.allProjects) {
      return true;
    }
    return user.projectAccess.some((entry) => entry.projectId === projectId);
  }

  /** 判定用户是否具备目标权限（传 projectId 时同时校验项目访问范围及单项目权限覆盖） */
  hasPermission(
    user: AuthUser,
    permission: UserPermission,
    projectId?: string,
  ): boolean {
    if (!user.isActive) {
      return false;
    }
    if (user.role === "admin") {
      return true;
    }
    if (projectId !== undefined) {
      if (!user.allProjects) {
        const entry = user.projectAccess.find((a) => a.projectId === projectId);
        if (!entry) {
          return false;
        }
        if (entry.permissionsOverride && entry.permissionsOverride.length > 0) {
          return entry.permissionsOverride.includes(permission);
        }
      } else {
        const entry = user.projectAccess.find((a) => a.projectId === projectId);
        if (entry?.permissionsOverride && entry.permissionsOverride.length > 0) {
          return entry.permissionsOverride.includes(permission);
        }
      }
    }
    return user.permissions.includes(permission);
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
