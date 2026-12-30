import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  BOT_HARD_FORBIDDEN_PERMISSIONS,
  OrgGraphResponseSchema,
  OrgMemberProposalSchema,
  isBotMemberKind,
  makeOrgPermissionsMap,
  normalizeBotBudgetPolicy,
  type BotAutonomyLevel,
  type CreateOrgMemberProposalInput,
  type OrgGraphEdge,
  type OrgGraphNode,
  type OrgGraphResponse,
  type OrgMemberProposal,
  type OrgMemberProposalStatus,
  type OrgProjectPermissionsMap,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import { ServiceError, assertFound, parseJson, stringifyJson } from "../services/json-helpers.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import { getOrgScopedTables } from "./org-scope.js";
import type { OrgSettingsService } from "./org-settings-service.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

interface ProposalRow {
  id: string;
  project_id: string;
  proposed_by_member_id: string | null;
  proposed_by_turn_id: string | null;
  kind: "human" | "bot";
  template_id_or_slug: string | null;
  archetype_id: string | null;
  display_name: string;
  title: string;
  org_role: string;
  purpose_md: string;
  reports_to_member_id: string | null;
  read_scope_json: string;
  permissions_json: string;
  budget_json: string;
  status: OrgMemberProposalStatus;
  decision_note: string | null;
  decided_by_user_id: string | null;
  decided_by_member_id: string | null;
  decided_at: number | null;
  created_member_id: string | null;
  version: number;
  created_at: number;
  updated_at: number;
  project_name?: string | null;
  proposer_name?: string | null;
}

function mapProposalRow(row: ProposalRow): OrgMemberProposal {
  return OrgMemberProposalSchema.parse({
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name ?? undefined,
    proposedByMemberId: row.proposed_by_member_id ?? null,
    proposedByDisplayName: row.proposer_name ?? undefined,
    proposedByTurnId: row.proposed_by_turn_id ?? null,
    kind: row.kind,
    templateIdOrSlug: row.template_id_or_slug ?? null,
    archetypeId: row.archetype_id ?? null,
    displayName: row.display_name,
    title: row.title ?? "",
    orgRole: row.org_role ?? "member",
    purposeMd: row.purpose_md ?? "",
    reportsToMemberId: row.reports_to_member_id ?? null,
    readScope: parseJson<Record<string, unknown>>(row.read_scope_json ?? "{}", {}),
    permissions: parseJson<Record<string, boolean>>(row.permissions_json ?? "{}", {}),
    budget: parseJson<Record<string, unknown>>(row.budget_json ?? "{}", {}),
    status: row.status,
    decisionNote: row.decision_note ?? null,
    decidedByUserId: row.decided_by_user_id ?? null,
    decidedByMemberId: row.decided_by_member_id ?? null,
    decidedAt: row.decided_at ?? null,
    createdMemberId: row.created_member_id ?? null,
    version: row.version ?? 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export interface OrgGraphServiceOptions {
  onMemberUpdated?: (projectId: string, memberId: string) => void;
  onInboxUpdatedForProjectManagers?: (projectId: string) => void;
  onProposalUpdated?: (projectId: string, proposal: OrgMemberProposal) => void;
}

export interface EffectiveProjectOrgLimits {
  maxOrgDepth: number;
  maxBots: number;
  dailyBudgetUsd: number | null;
  allowR2CodeSummary: boolean;
}

/**
 * Manages project org reporting trees/forests (DFS cycle detection, depth & bot limits,
 * cross-project isolation, escalation chains) and human-approved member proposals.
 */
export class OrgGraphService {
  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly memberProfileService: MemberProfileService,
    private readonly options: OrgGraphServiceOptions = {},
  ) {}

  getEffectiveProjectLimits(projectId: string): EffectiveProjectOrgLimits {
    const studio = this.orgSettingsService.getOrgSettings();
    const proj = this.orgSettingsService.getProjectOrgConfig(projectId);
    const maxOrgDepth = Math.min(4, Math.max(1, proj.maxOrgDepth ?? studio.maxOrgDepth ?? 2));
    const maxBots = Math.min(32, Math.max(1, proj.maxBots ?? studio.maxBots ?? 6));
    const dailyBudgetUsd =
      typeof proj.dailyBudgetUsd === "number" && proj.dailyBudgetUsd > 0
        ? proj.dailyBudgetUsd
        : studio.guardrails.projectDailyBudgetUsd > 0
          ? studio.guardrails.projectDailyBudgetUsd
          : null;
    const allowR2CodeSummary =
      typeof proj.allowR2CodeSummary === "boolean"
        ? proj.allowR2CodeSummary
        : studio.guardrails.defaultAllowR2CodeSummary;
    return { maxOrgDepth, maxBots, dailyBudgetUsd, allowR2CodeSummary };
  }

  validateBotAddition(projectId: string, additionalBots = 1): void {
    const limits = this.getEffectiveProjectLimits(projectId);
    const existingEnabledBots = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled && isBotMemberKind(m.kind)).length;

    if (
      !this.orgSettingsService.isFeatureEnabled("org_multi_bot_v1") &&
      existingEnabledBots + additionalBots > 1
    ) {
      throw new ServiceError(
        "多机器人协作特性开关 (org_multi_bot_v1) 当前已关闭，无法继续新增 Bot 成员",
        403,
        "MULTI_BOT_DISABLED",
      );
    }

    if (existingEnabledBots + additionalBots > limits.maxBots) {
      throw new ServiceError(
        `项目机器人成员数量已达上限 (${limits.maxBots})`,
        409,
        "ORG_BOT_LIMIT",
      );
    }
  }

  /**
   * Validates reporting line change for `memberId -> reportsToMemberId`.
   * Depth model: owner = 0; non-owner reporting to owner or NULL = 1; child = parent.depth + 1.
   * Enforces: no self-reference, cross-project isolation, no cycles, and full subtree <= maxOrgDepth.
   */
  validateReportingChange(
    projectId: string,
    memberId: string,
    reportsToMemberId: string | null,
  ): void {
    if (!reportsToMemberId) return;
    if (reportsToMemberId === memberId) {
      throw new ServiceError("汇报线不能指向自己", 409, "ORG_CYCLE");
    }

    const t = getOrgScopedTables(projectId);
    const limits = this.getEffectiveProjectLimits(projectId);
    const rows = this.db
      .prepare(
        `SELECT member_id, org_role, reports_to_member_id
         FROM ${t.projectMembers}
         WHERE project_id = ? AND enabled = 1`,
      )
      .all(projectId) as Array<{
      member_id: string;
      org_role: string;
      reports_to_member_id: string | null;
    }>;

    const byId = new Map(rows.map((r) => [r.member_id, r]));
    if (!byId.has(reportsToMemberId)) {
      throw new ServiceError(
        `目标上级 '${reportsToMemberId}' 不属于当前项目或未启用`,
        400,
        "ORG_CROSS_PROJECT_PARENT",
      );
    }

    const parentOf = new Map<string, string | null>(
      rows.map((r) => [r.member_id, r.reports_to_member_id]),
    );
    const roleOf = new Map<string, string>(rows.map((r) => [r.member_id, r.org_role]));
    parentOf.set(memberId, reportsToMemberId);

    // 1. Walk upward from reportsToMemberId checking cycle and computing ancestor depth
    const visited = new Set<string>([memberId]);
    const chain: string[] = [];
    let cur: string | null = reportsToMemberId;
    while (cur) {
      if (visited.has(cur)) {
        throw new ServiceError("汇报线存在循环引用", 409, "ORG_CYCLE");
      }
      visited.add(cur);
      chain.push(cur);
      cur = parentOf.get(cur) ?? null;
    }

    // chain[chain.length - 1] is the top-most ancestor
    const topAncestor = chain[chain.length - 1]!;
    const topIsOwner = roleOf.get(topAncestor) === "owner";
    // If top is owner (depth 0), length of chain gives new member's depth directly.
    // Otherwise top is a root non-owner (depth 1), so new member's depth is chain.length + 1.
    const newDepth = topIsOwner ? chain.length : chain.length + 1;

    // 2. Compute max subtree height under memberId (so reparenting a manager also enforces depth)
    const childrenOf = new Map<string, string[]>();
    for (const [child, parent] of parentOf.entries()) {
      if (!parent || child === memberId) continue;
      const list = childrenOf.get(parent) ?? [];
      list.push(child);
      childrenOf.set(parent, list);
    }
    const maxSubtreeHeight = (nodeId: string, seen: Set<string>): number => {
      const kids = childrenOf.get(nodeId) ?? [];
      let best = 0;
      for (const kid of kids) {
        if (seen.has(kid)) {
          throw new ServiceError("汇报线存在循环引用", 409, "ORG_CYCLE");
        }
        seen.add(kid);
        const h = 1 + maxSubtreeHeight(kid, seen);
        seen.delete(kid);
        if (h > best) best = h;
      }
      return best;
    };

    const subtreeHeight = maxSubtreeHeight(memberId, new Set([memberId]));
    const deepest = newDepth + subtreeHeight;
    if (deepest > limits.maxOrgDepth) {
      throw new ServiceError(
        `组织层级超过上限（当前 ${deepest} > maxOrgDepth=${limits.maxOrgDepth}）`,
        409,
        "ORG_DEPTH_EXCEEDED",
      );
    }
  }

  updateMemberReportingLine(
    projectId: string,
    memberId: string,
    reportsToMemberId: string | null,
  ): ProjectOrgMember {
    this.validateReportingChange(projectId, memberId, reportsToMemberId);
    return this.memberTemplateService.updateProjectOrgMember(projectId, memberId, {
      reportsToMemberId,
    });
  }

  isSubordinate(projectId: string, actorMemberId: string, targetMemberId: string): boolean {
    if (actorMemberId === targetMemberId) return false;
    const members = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled);
    const byId = new Map(members.map((m) => [m.memberId, m]));
    const actor = byId.get(actorMemberId);
    if (!actor) return false;
    if (actor.orgRole === "owner") return byId.has(targetMemberId);

    const seen = new Set<string>([targetMemberId]);
    let cur = byId.get(targetMemberId)?.reportsToMemberId ?? null;
    while (cur) {
      if (cur === actorMemberId) return true;
      if (seen.has(cur)) return false;
      seen.add(cur);
      cur = byId.get(cur)?.reportsToMemberId ?? null;
    }
    return false;
  }

  getEscalationChain(projectId: string, fromMemberId: string): ProjectOrgMember[] {
    const members = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled);
    const byId = new Map(members.map((m) => [m.memberId, m]));
    const owner = members.find((m) => m.orgRole === "owner") ?? null;
    const chain: ProjectOrgMember[] = [];
    const seen = new Set<string>([fromMemberId]);

    let cur = byId.get(fromMemberId)?.reportsToMemberId ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const node = byId.get(cur);
      if (!node) break;
      chain.push(node);
      if (node.kind === "human") {
        // Stop escalation at the first human in reporting line (per proposal-v2 §6.5)
        return chain;
      }
      cur = node.reportsToMemberId;
    }

    if (owner && owner.memberId !== fromMemberId && !seen.has(owner.memberId)) {
      chain.push(owner);
    }
    return chain;
  }

  findNearestHumanEscalationTarget(
    projectId: string,
    fromMemberId: string,
  ): ProjectOrgMember | null {
    const chain = this.getEscalationChain(projectId, fromMemberId);
    const human = chain.find((m) => m.kind === "human");
    if (human) return human;
    return (
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.enabled && m.kind === "human" && m.orgRole === "owner") ??
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.enabled && m.kind === "human") ??
      null
    );
  }

  getProjectOrgGraph(projectId: string): OrgGraphResponse {
    const members = this.memberTemplateService.listProjectOrgMembers(projectId);
    const enabledMembers = members.filter((m) => m.enabled);
    const limits = this.getEffectiveProjectLimits(projectId);
    const projConfig = this.orgSettingsService.getProjectOrgConfig(projectId);
    const multiBotEnabled = this.orgSettingsService.isFeatureEnabled("org_multi_bot_v1");

    const t = getOrgScopedTables(projectId);
    const dayStart = startOfLocalDay(Date.now());
    const turnStatsRows = this.db
      .prepare(
        `SELECT member_id,
                COUNT(*) AS cnt,
                COALESCE(SUM(total_tokens), 0) AS tokens,
                COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
                SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running_cnt
         FROM ${t.botTurns}
         WHERE project_id = ? AND created_at >= ?
         GROUP BY member_id`,
      )
      .all(projectId, dayStart) as Array<{
      member_id: string;
      cnt: number;
      tokens: number;
      cost_usd: number;
      running_cnt: number;
    }>;
    const statsByMember = new Map(turnStatsRows.map((r) => [r.member_id, r]));
    const runtimeStateRows = this.db
      .prepare(
        `SELECT member_id, is_paused, paused_reason
         FROM ${t.memberRuntimeState}
         WHERE project_id = ?`,
      )
      .all(projectId) as Array<{
      member_id: string;
      is_paused: number;
      paused_reason: string | null;
    }>;
    const runtimeStateByMember = new Map(runtimeStateRows.map((r) => [r.member_id, r]));
    const budgetOverrideRows = this.db
      .prepare(
        `SELECT member_id, budget_override_json
         FROM ${t.projectMembers}
         WHERE project_id = ?`,
      )
      .all(projectId) as Array<{ member_id: string; budget_override_json?: string | null }>;
    const budgetOverrideByMember = new Map(
      budgetOverrideRows.map((r) => [
        r.member_id,
        parseJson<Record<string, unknown>>(r.budget_override_json ?? "{}", {}),
      ]),
    );

    const byId = new Map(members.map((m) => [m.memberId, m]));
    const childrenMap = new Map<string, string[]>();
    const roots: string[] = [];
    const edges: OrgGraphEdge[] = [];

    for (const m of members) {
      const parentId = m.reportsToMemberId && byId.has(m.reportsToMemberId) ? m.reportsToMemberId : null;
      if (parentId) {
        edges.push({
          fromMemberId: m.memberId,
          toMemberId: parentId,
          kind: "reports_to",
        });
        const kids = childrenMap.get(parentId) ?? [];
        kids.push(m.memberId);
        childrenMap.set(parentId, kids);
      } else {
        roots.push(m.memberId);
      }
    }

    const depthCache = new Map<string, number>();
    const computeDepth = (memberId: string, seen: Set<string>): number => {
      if (depthCache.has(memberId)) return depthCache.get(memberId)!;
      const m = byId.get(memberId);
      if (!m) return 0;
      if (m.orgRole === "owner") {
        depthCache.set(memberId, 0);
        return 0;
      }
      const parentId = m.reportsToMemberId && byId.has(m.reportsToMemberId) ? m.reportsToMemberId : null;
      if (!parentId || seen.has(parentId)) {
        depthCache.set(memberId, 1);
        return 1;
      }
      seen.add(parentId);
      const d = computeDepth(parentId, seen) + 1;
      seen.delete(parentId);
      depthCache.set(memberId, d);
      return d;
    };

    let currentDepth = 0;
    const nodes: OrgGraphNode[] = [];
    const escalationPaths: Record<string, string[]> = {};
    const studioGuardrails = this.orgSettingsService.getOrgSettings().guardrails;

    for (const m of members) {
      const depth = computeDepth(m.memberId, new Set([m.memberId]));
      if (m.enabled && depth > currentDepth) currentDepth = depth;
      const st = statsByMember.get(m.memberId);
      const isBot = isBotMemberKind(m.kind);
      const profile = isBot ? this.memberProfileService.getBotProfile(m.memberId) : null;
      const scopedState = isBot ? runtimeStateByMember.get(m.memberId) : undefined;
      const effectiveIsPaused = isBot
        ? scopedState
          ? scopedState.is_paused === 1
          : Boolean(profile?.isPaused)
        : false;
      const effectivePausedReason = isBot
        ? scopedState
          ? scopedState.is_paused === 1
            ? (scopedState.paused_reason ?? null)
            : null
          : profile?.isPaused
            ? (profile.pausedReason ?? null)
            : null
        : null;
      const botStatus: OrgGraphNode["botStatus"] = !isBot
        ? "human"
        : effectiveIsPaused
          ? "paused"
          : (st?.running_cnt ?? 0) > 0
            ? "running"
            : "idle";

      const mergedBudget = isBot
        ? {
            ...normalizeBotBudgetPolicy(profile?.budget),
            ...normalizeBotBudgetPolicy(budgetOverrideByMember.get(m.memberId)),
          }
        : {};
      const dailyTurnsLimit = isBot
        ? readBudgetNumber(mergedBudget, "dailyTurns", studioGuardrails.maxTurnsPerBotPerDay)
        : null;
      const dailyTokensLimit = isBot
        ? readBudgetNumber(mergedBudget, "dailyTokens", studioGuardrails.defaultBotDailyTokens)
        : null;
      const dailyUsdLimit = isBot
        ? readBudgetNumber(mergedBudget, "dailyUsd", studioGuardrails.defaultBotDailyUsd)
        : null;

      nodes.push({
        memberId: m.memberId,
        slug: m.slug,
        displayName: m.displayName,
        kind: m.kind,
        orgRole: m.orgRole,
        title: m.title,
        reportsToMemberId: m.reportsToMemberId && byId.has(m.reportsToMemberId) ? m.reportsToMemberId : null,
        depth,
        childrenIds: childrenMap.get(m.memberId) ?? [],
        botStatus,
        pausedReason: effectivePausedReason,
        readScopeTier: profile?.readScope?.tier ?? null,
        autonomy: (profile?.autonomy as BotAutonomyLevel | undefined) ?? null,
        activeWorkItemsCount: m.activeWorkItemsCount ?? 0,
        activeTicketsCount: m.activeTicketsCount ?? 0,
        todayTurns: st?.cnt ?? 0,
        todayTokens: st?.tokens ?? 0,
        todayCostUsd: Number((st?.cost_usd ?? 0).toFixed(4)),
        dailyTurnsLimit,
        dailyTokensLimit,
        dailyUsdLimit,
        enabled: m.enabled,
        avatar: m.avatar,
      });

      if (m.enabled) {
        escalationPaths[m.memberId] = this.getEscalationChain(projectId, m.memberId).map(
          (n) => n.memberId,
        );
      }
    }

    const currentBots = enabledMembers.filter((m) => isBotMemberKind(m.kind)).length;
    return OrgGraphResponseSchema.parse({
      projectId,
      orgMode: projConfig.orgMode,
      multiBotEnabled,
      nodes,
      edges,
      roots,
      escalationPaths,
      limits: {
        maxOrgDepth: limits.maxOrgDepth,
        maxBots: limits.maxBots,
        currentDepth,
        currentBots,
        dailyBudgetUsd: limits.dailyBudgetUsd,
        allowR2CodeSummary: limits.allowR2CodeSummary,
      },
    });
  }

  // ==================== Member Proposals (Human Approval Flow) ====================

  createMemberProposal(
    projectId: string,
    input: CreateOrgMemberProposalInput,
    actor: { memberId?: string | null; turnId?: string | null },
  ): OrgMemberProposal {
    if (input.reportsToMemberId) {
      const exists = this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .some((m) => m.enabled && m.memberId === input.reportsToMemberId);
      if (!exists) {
        throw new ServiceError(
          `提议的上级成员 '${input.reportsToMemberId}' 不属于当前项目`,
          400,
          "ORG_CROSS_PROJECT_PARENT",
        );
      }
    }

    const sanitizedPermissions: Record<string, boolean> = { ...(input.permissions ?? {}) };
    if (input.kind === "bot") {
      for (const perm of BOT_HARD_FORBIDDEN_PERMISSIONS) {
        delete sanitizedPermissions[perm];
      }
    }

    const now = Date.now();
    const id = newId("mprop");
    this.db
      .prepare(
        `INSERT INTO org_member_proposals (
           id, project_id, proposed_by_member_id, proposed_by_turn_id,
           kind, template_id_or_slug, archetype_id, display_name, title, org_role,
           purpose_md, reports_to_member_id, read_scope_json, permissions_json, budget_json,
           status, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?)`,
      )
      .run(
        id,
        projectId,
        actor.memberId ?? null,
        actor.turnId ?? null,
        input.kind,
        input.templateIdOrSlug ?? null,
        input.archetypeId ?? null,
        input.displayName.trim(),
        input.title ?? "",
        input.orgRole ?? "member",
        input.purposeMd ?? "",
        input.reportsToMemberId ?? null,
        stringifyJson(input.readScope ?? {}),
        stringifyJson(sanitizedPermissions),
        stringifyJson(input.budget ?? {}),
        now,
        now,
      );

    const proposal = this.getMemberProposal(projectId, id)!;
    this.options.onProposalUpdated?.(projectId, proposal);
    this.options.onInboxUpdatedForProjectManagers?.(projectId);
    return proposal;
  }

  getMemberProposal(projectId: string, proposalId: string): OrgMemberProposal | null {
    const row = this.db
      .prepare(
        `SELECT p.*, proj.name AS project_name, m.display_name AS proposer_name
         FROM org_member_proposals p
         LEFT JOIN projects proj ON proj.id = p.project_id
         LEFT JOIN members m ON m.id = p.proposed_by_member_id
         WHERE p.project_id = ? AND p.id = ?
         LIMIT 1`,
      )
      .get(projectId, proposalId) as ProposalRow | undefined;
    return row ? mapProposalRow(row) : null;
  }

  listMemberProposals(
    projectId: string,
    status?: OrgMemberProposalStatus,
  ): OrgMemberProposal[] {
    const rows = status
      ? (this.db
          .prepare(
            `SELECT p.*, proj.name AS project_name, m.display_name AS proposer_name
             FROM org_member_proposals p
             LEFT JOIN projects proj ON proj.id = p.project_id
             LEFT JOIN members m ON m.id = p.proposed_by_member_id
             WHERE p.project_id = ? AND p.status = ?
             ORDER BY p.created_at DESC`,
          )
          .all(projectId, status) as ProposalRow[])
      : (this.db
          .prepare(
            `SELECT p.*, proj.name AS project_name, m.display_name AS proposer_name
             FROM org_member_proposals p
             LEFT JOIN projects proj ON proj.id = p.project_id
             LEFT JOIN members m ON m.id = p.proposed_by_member_id
             WHERE p.project_id = ?
             ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.created_at DESC`,
          )
          .all(projectId) as ProposalRow[]);
    return rows.map(mapProposalRow);
  }

  listPendingProposalsForProjects(projectIds: readonly string[]): OrgMemberProposal[] {
    if (projectIds.length === 0) return [];
    const placeholders = projectIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT p.*, proj.name AS project_name, m.display_name AS proposer_name
         FROM org_member_proposals p
         LEFT JOIN projects proj ON proj.id = p.project_id
         LEFT JOIN members m ON m.id = p.proposed_by_member_id
         WHERE p.project_id IN (${placeholders}) AND p.status = 'pending'
         ORDER BY p.created_at DESC`,
      )
      .all(...projectIds) as ProposalRow[];
    return rows.map(mapProposalRow);
  }

  decideMemberProposal(
    projectId: string,
    proposalId: string,
    input: { decision: "approved" | "rejected"; note?: string },
    actor: { user: AuthUser; memberId: string },
  ): { proposal: OrgMemberProposal; createdMember: ProjectOrgMember | null } {
    const now = Date.now();
    const outcome = this.db.transaction(() => {
      const existing = assertFound(
        this.getMemberProposal(projectId, proposalId) ?? undefined,
        `Member proposal '${proposalId}' not found`,
        "PROPOSAL_NOT_FOUND",
      );
      if (existing.status !== "pending") {
        throw new ServiceError(
          `提议已处于 '${existing.status}' 状态，无法重复审批`,
          409,
          "PROPOSAL_ALREADY_DECIDED",
        );
      }

      if (input.decision === "rejected") {
        const res = this.db
          .prepare(
            `UPDATE org_member_proposals
             SET status = 'rejected', decision_note = ?, decided_by_user_id = ?,
                 decided_by_member_id = ?, decided_at = ?, version = version + 1, updated_at = ?
             WHERE id = ? AND project_id = ? AND status = 'pending' AND version = ?`,
          )
          .run(
            input.note ?? null,
            actor.user.id,
            actor.memberId,
            now,
            now,
            proposalId,
            projectId,
            existing.version,
          );
        if (res.changes === 0) {
          throw new ServiceError(
            "提议已被处理，无法重复审批",
            409,
            "PROPOSAL_ALREADY_DECIDED",
          );
        }
        const updated = this.getMemberProposal(projectId, proposalId)!;
        return { proposal: updated, createdMember: null as ProjectOrgMember | null };
      }

      // Approved: enforce bot limits, multi-bot flag, and reporting tree validation
      if (existing.kind === "bot") {
        this.validateBotAddition(projectId, 1);
      }
      if (existing.reportsToMemberId) {
        this.validateReportingChange(projectId, `__new_member__${proposalId}`, existing.reportsToMemberId);
      }

      const sanitizedPerms =
        Object.keys(existing.permissions).length > 0
          ? (makeOrgPermissionsMap(existing.permissions as Partial<OrgProjectPermissionsMap>) as Partial<OrgProjectPermissionsMap>)
          : undefined;
      if (existing.kind === "bot" && sanitizedPerms) {
        for (const perm of BOT_HARD_FORBIDDEN_PERMISSIONS) {
          sanitizedPerms[perm] = false;
        }
      }

      let createdMember: ProjectOrgMember;
      if (existing.templateIdOrSlug) {
        createdMember = this.memberTemplateService.instantiateMemberFromTemplate(projectId, {
          templateIdOrSlug: existing.templateIdOrSlug,
          displayName: existing.displayName,
          title: existing.title || undefined,
          kind: existing.kind,
          orgRole: existing.orgRole || "member",
          reportsToMemberId: existing.reportsToMemberId ?? undefined,
          permissionsOverride: sanitizedPerms,
        });
      } else {
        createdMember = this.memberTemplateService.createBlankProjectMember(projectId, {
          kind: existing.kind,
          displayName: existing.displayName,
          title: existing.title || undefined,
          orgRole: existing.orgRole || "member",
          reportsToMemberId: existing.reportsToMemberId ?? undefined,
          permissions: sanitizedPerms,
          userIdActor: actor.user.id,
        }).member;
      }

      if (existing.kind === "bot") {
        const profile = this.memberProfileService.ensureBotProfileForMember(createdMember.memberId);
        const patch: Record<string, unknown> = {};
        if (existing.purposeMd.trim()) {
          patch.charterMd = existing.purposeMd.trim();
        }
        if (existing.readScope && Object.keys(existing.readScope).length > 0) {
          const tier = existing.readScope.tier;
          if (tier === "R0" || tier === "R1" || tier === "R2") {
            patch.readScope = {
              ...profile.readScope,
              tier,
              ...(Array.isArray(existing.readScope.allowedDocGlobs)
                ? { allowedDocGlobs: existing.readScope.allowedDocGlobs as string[] }
                : {}),
            };
          }
        }
        if (existing.budget && Object.keys(existing.budget).length > 0) {
          patch.budget = {
            ...profile.budget,
            ...existing.budget,
          };
        }
        if (Object.keys(patch).length > 0) {
          this.memberProfileService.updateProfile(
            projectId,
            createdMember.memberId,
            { ...patch, expectedVersion: profile.profileVersion, changeReason: `Approved proposal ${proposalId}` },
            { userId: actor.user.id, memberId: actor.memberId },
          );
        }
      }

      const res = this.db
        .prepare(
          `UPDATE org_member_proposals
           SET status = 'approved', decision_note = ?, decided_by_user_id = ?,
               decided_by_member_id = ?, decided_at = ?, created_member_id = ?,
               version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND status = 'pending' AND version = ?`,
        )
        .run(
          input.note ?? null,
          actor.user.id,
          actor.memberId,
          now,
          createdMember.memberId,
          now,
          proposalId,
          projectId,
          existing.version,
        );
      if (res.changes === 0) {
        throw new ServiceError(
          "提议已被处理，无法重复审批",
          409,
          "PROPOSAL_ALREADY_DECIDED",
        );
      }

      const updated = this.getMemberProposal(projectId, proposalId)!;
      return { proposal: updated, createdMember };
    })();

    if (outcome.createdMember) {
      this.options.onMemberUpdated?.(projectId, outcome.createdMember.memberId);
    }
    this.options.onProposalUpdated?.(projectId, outcome.proposal);
    this.options.onInboxUpdatedForProjectManagers?.(projectId);
    return outcome;
  }
}

function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function readBudgetNumber(
  budget: Record<string, unknown> | undefined | null,
  key: string,
  fallback: number,
): number | null {
  if (budget && typeof budget[key] === "number" && Number.isFinite(budget[key])) {
    const value = budget[key] as number;
    return value > 0 ? value : null;
  }
  return fallback > 0 ? fallback : null;
}
