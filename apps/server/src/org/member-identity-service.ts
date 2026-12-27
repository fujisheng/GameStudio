import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AgentOverrideSchema,
  MemberKindSchema,
  isValidAvatarToneId,
  isValidUserAvatarPresetId,
  type Member,
  type MemberKind,
} from "@gamestudio/protocol";
import { ServiceError, parseJson, stringifyJson } from "../services/json-helpers.js";
import {
  sanitizeMemberAvatarForClient,
  sanitizeMemberAvatarPatch,
} from "./member-avatar-storage.js";

export interface UserIdentityInput {
  id: string;
  username: string;
  displayName: string;
  forceSyncDisplayName?: boolean;
  role?: string;
  isActive?: boolean;
  avatarId?: string | null;
  avatarTone?: string | null;
}

export interface MemberSummary {
  id: string;
  kind: MemberKind;
  displayName: string;
  slug: string | null;
  userId: string | null;
  avatar: Record<string, unknown>;
}

interface MemberIdentityRow {
  id: string;
  kind: string;
  slug: string | null;
  display_name: string;
  role_profile_id: string | null;
  user_id: string | null;
  preferred_runner_id: string | null;
  agent_override_json: string;
  avatar_json: string | null;
  source_template_id: string | null;
  source_template_version: number | null;
  is_active: number;
}

const FALLBACK_ROLE_PROFILE_ID = "role-producer-orchestrator";

function sanitizeSlugBase(username: string, userId: string): string {
  const cleaned = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  const tail = userId.replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 6);
  return cleaned ? `u-${cleaned}` : `u-${tail || "member"}`;
}

function mapRow(row: MemberIdentityRow): Member {
  return {
    id: row.id,
    kind: MemberKindSchema.parse(row.kind),
    slug: row.slug ?? null,
    displayName: row.display_name,
    roleProfileId: row.role_profile_id ?? FALLBACK_ROLE_PROFILE_ID,
    userId: row.user_id,
    preferredRunnerId: row.preferred_runner_id,
    agentOverride: AgentOverrideSchema.parse(
      parseJson<Record<string, unknown>>(row.agent_override_json, {}),
    ),
    avatar: sanitizeMemberAvatarForClient(
          parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {}),
        ),
    sourceTemplateId: row.source_template_id ?? null,
    sourceTemplateVersion: row.source_template_version ?? null,
    isActive: row.is_active === 1,
  };
}

/**
 * 统一用户账号 ↔ 人类成员席位自动映射服务。
 * 确保多个登录用户在同一个项目中拥有彼此独立的 human memberId 与展示名，
 * 避免全部人类被折叠为全局单例 `producerMemberId`。
 */
export class MemberIdentityService {
  constructor(private readonly db: Database.Database) {}

  private allocateUniqueSlug(base: string, excludeMemberId?: string): string {
    const checkStmt = this.db.prepare(
      excludeMemberId
        ? "SELECT 1 FROM members WHERE slug = ? AND id <> ? LIMIT 1"
        : "SELECT 1 FROM members WHERE slug = ? LIMIT 1",
    );
    const exists = (candidate: string): boolean =>
      Boolean(excludeMemberId ? checkStmt.get(candidate, excludeMemberId) : checkStmt.get(candidate));

    if (!exists(base)) {
      return base;
    }
    for (let i = 0; i < 6; i += 1) {
      const candidate = `${base}-${crypto.randomBytes(2).toString("hex")}`;
      if (!exists(candidate)) {
        return candidate;
      }
    }
    return `${base}-${Date.now().toString(36).slice(-5)}`;
  }

  private resolveDefaultHumanRoleProfileId(): string | null {
    const row = this.db
      .prepare(
        "SELECT id FROM role_profiles WHERE slug IN ('producer-orchestrator', 'client-dev') ORDER BY CASE slug WHEN 'producer-orchestrator' THEN 0 ELSE 1 END LIMIT 1",
      )
      .get() as { id: string } | undefined;
    return row?.id ?? null;
  }

  ensureHumanMemberForUser(user: UserIdentityInput): Member {
    const existing = this.db
      .prepare(
        `SELECT * FROM members
         WHERE user_id = ? AND kind = 'human'
         LIMIT 1`,
      )
      .get(user.id) as MemberIdentityRow | undefined;

    const now = Date.now();
    const isActiveNum = user.isActive === false ? 0 : 1;

    if (existing) {
      const needsSlug = !existing.slug?.trim();
      const needsDisplayName =
        Boolean(user.displayName?.trim()) &&
        existing.display_name !== user.displayName.trim() &&
        (Boolean(user.forceSyncDisplayName) || existing.display_name !== "制作人(我)");
      const needsActive = existing.is_active !== isActiveNum;
      const shouldSyncAvatar =
        user.avatarId !== undefined || user.avatarTone !== undefined;
      let nextAvatarJson: string | null = null;
      if (shouldSyncAvatar) {
        const currentAvatar = parseJson<Record<string, unknown>>(
          existing.avatar_json ?? "{}",
          {},
        );
        const mergedAvatar: Record<string, unknown> = { ...currentAvatar };
        let avatarChanged = false;
        if (user.avatarId !== undefined && isValidUserAvatarPresetId(user.avatarId)) {
          if (mergedAvatar.presetId !== user.avatarId || mergedAvatar.avatarId !== user.avatarId) {
            mergedAvatar.presetId = user.avatarId;
            mergedAvatar.avatarId = user.avatarId;
            avatarChanged = true;
          }
        }
        if (user.avatarTone !== undefined) {
          if (user.avatarTone === null || user.avatarTone === "") {
            if ("tone" in mergedAvatar) {
              delete mergedAvatar.tone;
              avatarChanged = true;
            }
          } else if (isValidAvatarToneId(user.avatarTone) && mergedAvatar.tone !== user.avatarTone) {
            mergedAvatar.tone = user.avatarTone;
            avatarChanged = true;
          }
        }
        if (avatarChanged) {
          nextAvatarJson = stringifyJson(mergedAvatar);
        }
      }

      if (needsSlug || needsDisplayName || needsActive || nextAvatarJson !== null) {
        const nextSlug = needsSlug
          ? this.allocateUniqueSlug(sanitizeSlugBase(user.username, user.id), existing.id)
          : existing.slug;
        const nextDisplayName = needsDisplayName
          ? user.displayName.trim()
          : existing.display_name;
        if (nextAvatarJson !== null) {
          this.db
            .prepare(
              `UPDATE members
               SET slug = ?, display_name = ?, is_active = ?, avatar_json = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextSlug, nextDisplayName, isActiveNum, nextAvatarJson, now, existing.id);
        } else {
          this.db
            .prepare(
              `UPDATE members
               SET slug = ?, display_name = ?, is_active = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextSlug, nextDisplayName, isActiveNum, now, existing.id);
        }
        return this.getMemberById(existing.id)!;
      }
      return mapRow(existing);
    }

    const memberId = `member-user-${user.id}`;
    const slug = this.allocateUniqueSlug(sanitizeSlugBase(user.username, user.id));
    const displayName = user.displayName?.trim() || user.username.trim() || "成员";
    const roleProfileId = this.resolveDefaultHumanRoleProfileId();

    this.db
      .prepare(
        `INSERT INTO members (
           id, kind, slug, display_name, role_profile_id, user_id,
           preferred_runner_id, agent_override_json, avatar_json,
           is_active, created_at, updated_at
         ) VALUES (?, 'human', ?, ?, ?, ?, NULL, '{}', '{}', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           user_id = excluded.user_id,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at`,
      )
      .run(
        memberId,
        slug,
        displayName,
        roleProfileId,
        user.id,
        isActiveNum,
        now,
        now,
      );

    return this.getMemberById(memberId)!;
  }

  resolveMemberIdForUser(
    user: UserIdentityInput | null | undefined,
    fallbackProducerMemberId: string,
  ): string {
    if (!user?.id) {
      return fallbackProducerMemberId;
    }
    try {
      return this.ensureHumanMemberForUser(user).id;
    } catch {
      return fallbackProducerMemberId;
    }
  }

  getMemberById(memberId: string): Member | null {
    const row = this.db
      .prepare("SELECT * FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as MemberIdentityRow | undefined;
    return row ? mapRow(row) : null;
  }

  getMemberByUserId(userId: string): Member | null {
    const row = this.db
      .prepare(
        "SELECT * FROM members WHERE user_id = ? AND kind = 'human' LIMIT 1",
      )
      .get(userId) as MemberIdentityRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** 校验并更新成员头像预设/底色字段，拒绝非法 presetId 或 tone */
  updateMemberAvatar(
    memberId: string,
    avatarPatch: Record<string, unknown>,
  ): Member {
    const row = this.db
      .prepare("SELECT * FROM members WHERE id = ? LIMIT 1")
      .get(memberId) as MemberIdentityRow | undefined;
    if (!row) {
      throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
    }
    const sanitizedPatch = sanitizeMemberAvatarPatch(avatarPatch);
    const currentAvatar = parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {});
    const merged: Record<string, unknown> = { ...currentAvatar, ...sanitizedPatch };
    for (const key of ["presetId", "avatarId", "tone"] as const) {
      if (sanitizedPatch[key] === null) {
        delete merged[key];
      }
    }
    this.db
      .prepare("UPDATE members SET avatar_json = ?, updated_at = ? WHERE id = ?")
      .run(stringifyJson(merged), Date.now(), memberId);
    return this.getMemberById(memberId)!;
  }

  getMemberSummariesByIds(memberIds: readonly string[]): Map<string, MemberSummary> {
    const unique = Array.from(new Set(memberIds.map((id) => id.trim()).filter(Boolean)));
    const result = new Map<string, MemberSummary>();
    if (unique.length === 0) {
      return result;
    }
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT id, kind, slug, display_name, user_id, avatar_json
         FROM members
         WHERE id IN (${placeholders})`,
      )
      .all(...unique) as Array<{
      id: string;
      kind: string;
      slug: string | null;
      display_name: string;
      user_id: string | null;
      avatar_json: string | null;
    }>;
    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        kind: MemberKindSchema.parse(row.kind),
        displayName: row.display_name,
        slug: row.slug ?? null,
        userId: row.user_id ?? null,
        avatar: sanitizeMemberAvatarForClient(
          parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {}),
        ),
      });
    }
    return result;
  }

  getUserDisplayNamesByIds(userIds: readonly string[]): Map<string, string> {
    const unique = Array.from(new Set(userIds.map((id) => id.trim()).filter(Boolean)));
    const result = new Map<string, string>();
    if (unique.length === 0) {
      return result;
    }
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT id, display_name, username
         FROM users
         WHERE id IN (${placeholders})`,
      )
      .all(...unique) as Array<{
      id: string;
      display_name: string;
      username: string;
    }>;
    for (const row of rows) {
      result.set(row.id, row.display_name?.trim() || row.username);
    }
    return result;
  }
}
