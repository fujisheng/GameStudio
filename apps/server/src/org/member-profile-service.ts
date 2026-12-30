import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  BotProfileAutonomySchema,
  BotProfileBehaviorSchema,
  BotProfileSchema,
  DEFAULT_MEMORY_POLICY,
  MemoryPolicySchema,
  ReadScopeConfigSchema,
  UpdateBotProfileInputSchema,
  enforceBotReadOnlySandbox,
  normalizeBotBudgetPolicy,
  type BotProfile,
  type BotProfileRevision,
  type Member,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { assertFound, parseJson, parseWithSchema, ServiceError, stringifyJson } from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import type { MemberTemplateService } from "./member-template-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

const LEGACY_BUDGET_LIMIT_KEYS = [
  "hourlyTurnsLimit",
  "dailyTurnsLimit",
  "dailyTokensLimit",
  "dailyUsdLimit",
] as const;

function sanitizeBudgetForStorage(raw: Record<string, unknown> | undefined | null): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const rest: Record<string, unknown> = { ...raw };
  for (const key of LEGACY_BUDGET_LIMIT_KEYS) {
    delete rest[key];
  }
  return {
    ...rest,
    ...normalizeBotBudgetPolicy(raw),
  };
}

interface BotProfileRow {
  member_id: string;
  behavior_profile: string;
  charter_md: string;
  never_rules_json: string;
  read_scope_json: string;
  memory_policy_json: string;
  turn_model_prefs_json: string;
  dispatch_prefs_json: string;
  recommended_skill_ids_json: string;
  sandbox_policy_json: string;
  autonomy: string;
  budget_json: string;
  profile_version: number;
  is_paused: number;
  paused_reason: string | null;
  created_by_member_id: string | null;
  created_at: number;
  updated_at: number;
}

interface BotProfileRevisionRow {
  id: string;
  member_id: string;
  version: number;
  charter_md: string;
  never_rules_json: string;
  policy_snapshot_json: string;
  changed_by_user_id: string | null;
  change_reason: string;
  created_at: number;
}

function mapBotProfileRow(row: BotProfileRow): BotProfile {
  const { policy: sandboxPolicy } = enforceBotReadOnlySandbox(
    parseJson<Record<string, unknown>>(row.sandbox_policy_json, {}),
  );
  const parsedPolicy = MemoryPolicySchema.safeParse(
    parseJson<Record<string, unknown>>(row.memory_policy_json, {}),
  );
  const parsedReadScope = ReadScopeConfigSchema.safeParse(
    parseJson<Record<string, unknown>>(row.read_scope_json, {}),
  );

  return BotProfileSchema.parse({
    memberId: row.member_id,
    behaviorProfile: BotProfileBehaviorSchema.catch("specialist").parse(row.behavior_profile),
    charterMd: row.charter_md ?? "",
    neverRules: parseJson<string[]>(row.never_rules_json, []),
    readScope: parsedReadScope.success ? parsedReadScope.data : { tier: "R0", allowedDocGlobs: [] },
    memoryPolicy: parsedPolicy.success ? parsedPolicy.data : DEFAULT_MEMORY_POLICY,
    turnModelPrefs: parseJson<Record<string, unknown>>(row.turn_model_prefs_json, {}),
    dispatchPrefs: parseJson<Record<string, unknown>>(row.dispatch_prefs_json, {}),
    recommendedSkillIds: parseJson<string[]>(row.recommended_skill_ids_json, []),
    sandboxPolicy,
    autonomy: BotProfileAutonomySchema.catch("key_decisions").parse(row.autonomy),
    budget: parseJson<Record<string, unknown>>(row.budget_json, {}),
    profileVersion: Math.max(1, row.profile_version ?? 1),
    isPaused: row.is_paused === 1,
    pausedReason: row.paused_reason ?? null,
    createdByMemberId: row.created_by_member_id ?? null,
    createdAt: row.created_at ?? 0,
    updatedAt: row.updated_at ?? 0,
  });
}

function mapRevisionRow(row: BotProfileRevisionRow): BotProfileRevision {
  return {
    id: row.id,
    memberId: row.member_id,
    version: row.version,
    charterMd: row.charter_md ?? "",
    neverRules: parseJson<string[]>(row.never_rules_json, []),
    policySnapshot: parseJson<Record<string, unknown>>(row.policy_snapshot_json, {}),
    changedByUserId: row.changed_by_user_id ?? null,
    changeReason: row.change_reason ?? "",
    createdAt: row.created_at ?? 0,
  };
}

export interface MemberProfileActor {
  userId?: string | null;
  memberId?: string | null;
  isBot?: boolean;
}

export interface MemberProfileServiceOptions {
  onMemberUpdated?: (projectId: string, memberId: string) => void;
}

export interface MemberProfileView {
  member: Member;
  projectMember: ProjectOrgMember | null;
  profile: BotProfile | null;
  isDirector: boolean;
  latestRevision: BotProfileRevision | null;
}

/**
 * Manages bot long-term profiles (L1 Charter / SOUL, Never rules, readScope,
 * memory policy, autonomy & versioned rollback). Strictly enforces read-only
 * sandbox policy and forbids bots from editing their own charter.
 */
export class MemberProfileService {
  constructor(
    private readonly db: Database.Database,
    private readonly memberIdentityService: MemberIdentityService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly options: MemberProfileServiceOptions = {},
  ) {}

  ensureBotProfileForMember(
    memberId: string,
    opts?: {
      behaviorProfile?: string;
      charterMd?: string;
      neverRules?: string[];
      readScope?: Record<string, unknown>;
      memoryPolicy?: Record<string, unknown>;
      turnModelPrefs?: Record<string, unknown>;
      dispatchPrefs?: Record<string, unknown>;
      recommendedSkillIds?: string[];
      autonomy?: string;
      budget?: Record<string, unknown>;
      createdByMemberId?: string | null;
    },
  ): BotProfile {
    const existing = this.db
      .prepare("SELECT * FROM bot_profiles WHERE member_id = ? LIMIT 1")
      .get(memberId) as BotProfileRow | undefined;
    if (existing) {
      return mapBotProfileRow(existing);
    }

    const member = assertFound(
      this.memberIdentityService.getMemberById(memberId) ?? undefined,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );

    const tpl = member.sourceTemplateId
      ? this.memberTemplateService.getTemplate(member.sourceTemplateId)
      : null;

    const behaviorProfile = BotProfileBehaviorSchema.catch("specialist").parse(
      opts?.behaviorProfile ?? tpl?.behaviorProfile ?? "specialist",
    );
    const charterMd = opts?.charterMd ?? tpl?.charterMd ?? "";
    const neverRules = opts?.neverRules ?? tpl?.neverRules ?? [];
    const readScope = ReadScopeConfigSchema.catch({ tier: "R0", allowedDocGlobs: [] }).parse(
      opts?.readScope ?? tpl?.readScope ?? { tier: "R0", allowedDocGlobs: [] },
    );
    const memoryPolicy = MemoryPolicySchema.catch(DEFAULT_MEMORY_POLICY).parse(
      opts?.memoryPolicy ?? tpl?.memoryPolicy ?? {},
    );
    const turnModelPrefs = opts?.turnModelPrefs ?? tpl?.turnModelPrefs ?? {};
    const dispatchPrefs = opts?.dispatchPrefs ?? tpl?.dispatchPrefs ?? {};
    const recommendedSkillIds = opts?.recommendedSkillIds ?? tpl?.recommendedSkillIds ?? [];
    const autonomy = BotProfileAutonomySchema.catch("key_decisions").parse(
      opts?.autonomy ?? tpl?.autonomy ?? "key_decisions",
    );
    const budget = sanitizeBudgetForStorage(opts?.budget ?? tpl?.budget ?? {});
    const { policy: sandboxPolicy } = enforceBotReadOnlySandbox({});
    const now = Date.now();

    const snapshot = {
      behaviorProfile,
      readScope,
      memoryPolicy,
      turnModelPrefs,
      dispatchPrefs,
      recommendedSkillIds,
      autonomy,
      budget,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO bot_profiles (
             member_id, behavior_profile, charter_md, never_rules_json,
             read_scope_json, memory_policy_json, turn_model_prefs_json, dispatch_prefs_json,
             recommended_skill_ids_json, sandbox_policy_json, autonomy, budget_json,
             profile_version, is_paused, paused_reason, created_by_member_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, ?, ?, ?)`,
        )
        .run(
          memberId,
          behaviorProfile,
          charterMd,
          stringifyJson(neverRules),
          stringifyJson(readScope),
          stringifyJson(memoryPolicy),
          stringifyJson(turnModelPrefs),
          stringifyJson(dispatchPrefs),
          stringifyJson(recommendedSkillIds),
          stringifyJson(sandboxPolicy),
          autonomy,
          stringifyJson(budget),
          opts?.createdByMemberId ?? null,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT OR IGNORE INTO bot_profile_revisions (
             id, member_id, version, charter_md, never_rules_json,
             policy_snapshot_json, changed_by_user_id, change_reason, created_at
           ) VALUES (?, ?, 1, ?, ?, ?, NULL, ?, ?)`,
        )
        .run(
          `brev-init-${memberId}`,
          memberId,
          charterMd,
          stringifyJson(neverRules),
          stringifyJson(snapshot),
          "Initial profile snapshot",
          now,
        );
    })();

    const row = this.db
      .prepare("SELECT * FROM bot_profiles WHERE member_id = ? LIMIT 1")
      .get(memberId) as BotProfileRow;
    return mapBotProfileRow(row);
  }

  getBotProfile(memberId: string): BotProfile | null {
    const row = this.db
      .prepare("SELECT * FROM bot_profiles WHERE member_id = ? LIMIT 1")
      .get(memberId) as BotProfileRow | undefined;
    if (row) {
      return mapBotProfileRow(row);
    }
    const member = this.memberIdentityService.getMemberById(memberId);
    if (member && (member.kind === "bot" || member.kind === "agent")) {
      return this.ensureBotProfileForMember(memberId);
    }
    return null;
  }

  getProfile(projectId: string, memberId: string): MemberProfileView {
    const member = assertFound(
      this.memberIdentityService.getMemberById(memberId) ?? undefined,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    const projectMembers = this.memberTemplateService.listProjectOrgMembers(projectId);
    const projectMember = projectMembers.find((pm) => pm.memberId === memberId) ?? null;
    const isBot = member.kind === "bot" || member.kind === "agent";
    const profile = isBot ? this.ensureBotProfileForMember(memberId) : null;
    const latestRevision = isBot ? this.listRevisions(memberId)[0] ?? null : null;

    return {
      member,
      projectMember,
      profile,
      isDirector: projectMember?.orgRole === "director",
      latestRevision,
    };
  }

  updateProfile(
    projectId: string,
    memberId: string,
    input: unknown,
    actor: MemberProfileActor = {},
  ): { profile: BotProfile; revision: BotProfileRevision } {
    if (actor.isBot) {
      throw new ServiceError(
        "机器人严禁自行修改章程或档案策略",
        403,
        "BOT_CANNOT_EDIT_CHARTER",
      );
    }
    const data = parseWithSchema(UpdateBotProfileInputSchema, input, "INVALID_PROFILE_INPUT");
    const current = this.ensureBotProfileForMember(memberId);

    if (current.profileVersion !== data.expectedVersion) {
      throw new ServiceError(
        "档案版本冲突，请刷新后重试",
        409,
        "PROFILE_VERSION_CONFLICT",
      );
    }

    const nextBehavior = data.behaviorProfile ?? current.behaviorProfile;
    const nextCharter = data.charterMd ?? current.charterMd;
    const nextNeverRules = data.neverRules ?? current.neverRules;
    const nextReadScope = data.readScope ?? current.readScope;
    const nextMemoryPolicy = MemoryPolicySchema.parse({
      ...current.memoryPolicy,
      ...(data.memoryPolicy ?? {}),
      ttlDaysByKind: {
        ...current.memoryPolicy.ttlDaysByKind,
        ...(data.memoryPolicy?.ttlDaysByKind ?? {}),
      },
    });
    const nextTurnModelPrefs = data.turnModelPrefs ?? current.turnModelPrefs;
    const nextDispatchPrefs = data.dispatchPrefs ?? current.dispatchPrefs;
    const nextSkills = data.recommendedSkillIds ?? current.recommendedSkillIds;
    const nextAutonomy = data.autonomy ?? current.autonomy;
    const nextBudget =
      data.budget !== undefined
        ? sanitizeBudgetForStorage(data.budget as Record<string, unknown>)
        : sanitizeBudgetForStorage(current.budget as Record<string, unknown>);
    const nextPaused = data.isPaused ?? current.isPaused;
    const nextPausedReason =
      data.pausedReason !== undefined ? data.pausedReason : current.pausedReason;
    const { policy: sandboxPolicy } = enforceBotReadOnlySandbox({});

    const now = Date.now();
    const nextVersion = current.profileVersion + 1;
    const revisionId = newId("brev");
    const snapshot = {
      behaviorProfile: nextBehavior,
      readScope: nextReadScope,
      memoryPolicy: nextMemoryPolicy,
      turnModelPrefs: nextTurnModelPrefs,
      dispatchPrefs: nextDispatchPrefs,
      recommendedSkillIds: nextSkills,
      autonomy: nextAutonomy,
      budget: nextBudget,
      isPaused: nextPaused,
      pausedReason: nextPausedReason,
    };

    this.db.transaction(() => {
      const res = this.db
        .prepare(
          `UPDATE bot_profiles SET
             behavior_profile = ?, charter_md = ?, never_rules_json = ?,
             read_scope_json = ?, memory_policy_json = ?, turn_model_prefs_json = ?,
             dispatch_prefs_json = ?, recommended_skill_ids_json = ?,
             sandbox_policy_json = ?, autonomy = ?, budget_json = ?,
             profile_version = ?, is_paused = ?, paused_reason = ?, updated_at = ?
           WHERE member_id = ? AND profile_version = ?`,
        )
        .run(
          nextBehavior,
          nextCharter,
          stringifyJson(nextNeverRules),
          stringifyJson(nextReadScope),
          stringifyJson(nextMemoryPolicy),
          stringifyJson(nextTurnModelPrefs),
          stringifyJson(nextDispatchPrefs),
          stringifyJson(nextSkills),
          stringifyJson(sandboxPolicy),
          nextAutonomy,
          stringifyJson(nextBudget),
          nextVersion,
          nextPaused ? 1 : 0,
          nextPausedReason,
          now,
          memberId,
          data.expectedVersion,
        );
      if (res.changes === 0) {
        throw new ServiceError("档案版本冲突，请刷新后重试", 409, "PROFILE_VERSION_CONFLICT");
      }

      this.db
        .prepare(
          `INSERT INTO bot_profile_revisions (
             id, member_id, version, charter_md, never_rules_json,
             policy_snapshot_json, changed_by_user_id, change_reason, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          revisionId,
          memberId,
          nextVersion,
          nextCharter,
          stringifyJson(nextNeverRules),
          stringifyJson(snapshot),
          actor.userId ?? null,
          data.changeReason?.trim() || "Profile updated",
          now,
        );
    })();

    this.options.onMemberUpdated?.(projectId, memberId);
    const profile = this.getBotProfile(memberId)!;
    const revRow = this.db
      .prepare("SELECT * FROM bot_profile_revisions WHERE id = ? LIMIT 1")
      .get(revisionId) as BotProfileRevisionRow;
    return { profile, revision: mapRevisionRow(revRow) };
  }

  listRevisions(memberId: string): BotProfileRevision[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM bot_profile_revisions
         WHERE member_id = ?
         ORDER BY version DESC`,
      )
      .all(memberId) as BotProfileRevisionRow[];
    return rows.map(mapRevisionRow);
  }

  rollbackProfile(
    projectId: string,
    memberId: string,
    targetVersion: number,
    actorUserId: string | null,
    reason?: string,
  ): { profile: BotProfile; revision: BotProfileRevision } {
    const targetRow = assertFound(
      this.db
        .prepare(
          `SELECT * FROM bot_profile_revisions
           WHERE member_id = ? AND version = ?
           LIMIT 1`,
        )
        .get(memberId, targetVersion) as BotProfileRevisionRow | undefined,
      `Profile revision v${targetVersion} not found`,
      "PROFILE_REVISION_NOT_FOUND",
    );
    const current = this.ensureBotProfileForMember(memberId);
    const snap = parseJson<Record<string, unknown>>(targetRow.policy_snapshot_json, {});

    return this.updateProfile(
      projectId,
      memberId,
      {
        expectedVersion: current.profileVersion,
        charterMd: targetRow.charter_md,
        neverRules: parseJson<string[]>(targetRow.never_rules_json, []),
        ...(typeof snap.behaviorProfile === "string"
          ? { behaviorProfile: BotProfileBehaviorSchema.catch("specialist").parse(snap.behaviorProfile) }
          : {}),
        ...(snap.readScope && typeof snap.readScope === "object"
          ? { readScope: ReadScopeConfigSchema.catch(current.readScope).parse(snap.readScope) }
          : {}),
        ...(snap.memoryPolicy && typeof snap.memoryPolicy === "object"
          ? { memoryPolicy: snap.memoryPolicy as Record<string, unknown> }
          : {}),
        ...(typeof snap.autonomy === "string"
          ? { autonomy: BotProfileAutonomySchema.catch("key_decisions").parse(snap.autonomy) }
          : {}),
        ...(snap.budget && typeof snap.budget === "object"
          ? { budget: snap.budget as Record<string, unknown> }
          : {}),
        changeReason: reason?.trim() || `Rollback to v${targetVersion}`,
      },
      { userId: actorUserId, isBot: false },
    );
  }

  /** Returns the active explicit director member for a project, if any (never hardcoded). */
  getProjectDirectorMember(projectId: string): ProjectOrgMember | null {
    const members = this.memberTemplateService.listProjectOrgMembers(projectId);
    return (
      members.find((m) => m.enabled && m.isActive && m.orgRole === "director") ??
      null
    );
  }
}
