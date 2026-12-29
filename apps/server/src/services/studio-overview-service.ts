import {
  MemberKindSchema,
  StudioOverviewResponseSchema,
  WorkItemNeedsYouOptionSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
  resolveProjectMilestoneSummary,
  type MemberKind,
  type Project,
  type StudioGlobalBoardProjectPulse,
  type StudioOverviewDirectorSnippet,
  type StudioOverviewFilter,
  type StudioOverviewHealth,
  type StudioOverviewKeyItem,
  type StudioOverviewMilestone,
  type StudioOverviewNeedsYouBreakdown,
  type StudioOverviewNeedsYouWorkItem,
  type StudioOverviewPendingDispatchDecision,
  type StudioOverviewProjectCard,
  type StudioOverviewQuery,
  type StudioOverviewResponse,
  type StudioOverviewRunningMember,
  type StudioOverviewTotals,
  type WorkItemNeedsYouOption,
  type WorkItemPriority,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import type { AppContext } from "../http/middleware.js";
import { parseJson } from "./json-helpers.js";

const DEFAULT_CACHE_TTL_MS = 5_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_SNIPPET_LENGTH = 240;

const PRIORITY_RANK: Record<WorkItemPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

const HEALTH_RANK: Record<StudioOverviewHealth, number> = {
  attention: 0,
  risk: 1,
  normal: 2,
  idle: 3,
};

interface OverviewWorkItemRow {
  id: string;
  project_id: string;
  number: number;
  parent_item_id: string | null;
  milestone_id: string | null;
  title: string;
  description_md: string;
  item_type: string;
  status: string;
  priority: string;
  labels_json: string;
  phase_name: string | null;
  owner_member_id: string;
  assignee_member_id: string | null;
  needs_you_member_id: string | null;
  needs_you_payload_json: string | null;
  due_at: number | null;
  completed_at: number | null;
  is_milestone: number;
  progress_pct: number;
  progress_mode: string;
  checkback_at: number | null;
  blocked_reason: string | null;
  created_at: number;
  updated_at: number;
}

interface ParsedWorkItem {
  row: OverviewWorkItemRow;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  labels: string[];
  isMilestone: boolean;
}

interface DigestMessageRow {
  project_id: string;
  msg_type: string;
  subject: string;
  body_md: string;
  payload_json: string;
  created_at: number;
}

interface ActiveJobRow {
  id: string;
  project_id: string;
  status: string;
  last_error: string | null;
  ticket_status: string | null;
  execution_phase: string | null;
  error_category: string | null;
  retained_reason: string | null;
  member_id: string | null;
}

interface MemberRow {
  id: string;
  display_name: string;
  kind: string;
  avatar_json: string;
}

interface CostAggRow {
  project_id: string;
  total_usd: number;
  positive_cnt: number;
}

interface CachedOverviewSnapshot {
  generatedAt: number;
  totals: StudioOverviewTotals;
  allProjects: StudioOverviewProjectCard[];
  needsYouWorkItems: StudioOverviewNeedsYouWorkItem[];
  needsYouBreakdown: StudioOverviewNeedsYouBreakdown;
  pendingDispatchDecisions: StudioOverviewPendingDispatchDecision[];
  runningProjectIds: Set<string>;
}

export interface StudioOverviewServiceOptions {
  cacheTtlMs?: number;
  now?: () => number;
}

function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function formatLocalDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function roundUsd(value: number): number {
  return Number(value.toFixed(4));
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateText(text: string, maxLen = MAX_SNIPPET_LENGTH): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function extractDigestSnippetText(row: DigestMessageRow): string | null {
  const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
  const isReport = row.msg_type === "report";
  const isDigest = payload.isDigest === true;
  if (!isReport && !isDigest) {
    return null;
  }

  if (isDigest && payload.digest && typeof payload.digest === "object") {
    const digest = payload.digest as Record<string, unknown>;
    const parts: string[] = [];
    if (Array.isArray(digest.needsYou) && digest.needsYou.length > 0) {
      parts.push(`待拍板 ${digest.needsYou.length}`);
    }
    if (Array.isArray(digest.risksAndBlocked) && digest.risksAndBlocked.length > 0) {
      parts.push(`风险/阻塞 ${digest.risksAndBlocked.length}`);
    }
    if (typeof digest.inProgressCount === "number" && digest.inProgressCount > 0) {
      parts.push(`进行中 ${digest.inProgressCount}`);
    }
    if (Array.isArray(digest.completed) && digest.completed.length > 0) {
      parts.push(`完成 ${digest.completed.length}`);
    }
    if (parts.length > 0) {
      return truncateText(parts.join(" · "));
    }
  }

  const lines = row.body_md
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const firstBodyLine = lines.find((line) => !line.startsWith("#")) ?? lines[0];
  if (firstBodyLine) {
    const stripped = firstBodyLine
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/^[-*]\s+/, "")
      .replace(/`/g, "")
      .trim();
    if (stripped.length > 0) {
      return truncateText(stripped);
    }
  }

  const subject = nonEmptyString(row.subject);
  return subject ? truncateText(subject) : null;
}

function parseNeedsYouPayload(raw: string | null): {
  question: string | null;
  comment: string | null;
  options: WorkItemNeedsYouOption[];
  multiSelect?: boolean;
  dispatchMessageId: string | null;
} {
  if (!raw) {
    return { question: null, comment: null, options: [], dispatchMessageId: null };
  }
  const obj = parseJson<Record<string, unknown>>(raw, {});
  const options: WorkItemNeedsYouOption[] = [];
  if (Array.isArray(obj.options)) {
    for (const candidate of obj.options) {
      const parsed = WorkItemNeedsYouOptionSchema.safeParse(candidate);
      if (parsed.success) {
        options.push(parsed.data);
      }
    }
  }
  return {
    question: nonEmptyString(obj.question),
    comment: nonEmptyString(obj.comment),
    options,
    ...(typeof obj.multiSelect === "boolean"
      ? { multiSelect: obj.multiSelect }
      : {}),
    dispatchMessageId: nonEmptyString(obj.dispatchMessageId),
  };
}

function resolveProjectBudgetUsd(project: Project, defaultProjectBudget: number): number {
  const direct = project.settings.dailyBudgetUsd;
  if (typeof direct === "number" && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const org = project.settings.org;
  if (org && typeof org === "object") {
    const nested = (org as Record<string, unknown>).dailyBudgetUsd;
    if (typeof nested === "number" && Number.isFinite(nested) && nested > 0) {
      return nested;
    }
  }
  return defaultProjectBudget > 0 ? defaultProjectBudget : 0;
}

function makeEmptyPulse(project: Project): StudioGlobalBoardProjectPulse {
  return {
    projectId: project.id,
    projectName: project.name,
    slug: project.slug,
    engineType: project.engineType,
    status: project.status === "paused" ? "paused" : "idle",
    activeGoal: "",
    latestDigest: "",
    repoPath: null,
    runningCount: 0,
    queuedCount: 0,
    attentionCount: 0,
    doneTodayCount: 0,
    doneCount: 0,
    totalCount: 0,
    reportCount: 0,
    updatedAt: project.updatedAt,
  };
}

/**
 * 全局总览只读聚合服务（GET /api/studio/overview）。
 *
 * 复用现有表与服务（ProjectService、GlobalBoardService、work_items、org_threads/org_messages、
 * bot_turns、orca_worker_jobs、dispatch_messages、studio_settings），严格按用户 RBAC 可见项目隔离。
 *
 * 健康度（health）派生规则（按优先级从高到低）：
 * - "attention": 存在待拍板项（needsYouCount > 0）或调度线程/工单处于 needs_you / needs_input
 * - "risk": 调度状态为 error、attentionCount > 0，或存在受阻（blocked）/逾期（due_at 或 checkback_at 已过）工作项
 * - "normal": 存在运行中成员/工单/回合、排队任务、进行中工作项，或调度状态为 working / planning / new_outcome
 * - "idle": 无活跃任务与风险
 *
 * 运行中筛选（filter=running & totals.runningProjects）独立判定：
 * - 即使项目同时处于 "attention"，只要存在活跃运行成员/工单/回合或 status 为 working/planning，仍视为运行中。
 *
 * 缓存策略：
 * - 5 秒内存缓存（key 包含用户 ID、可访问项目集合、本地日期与单查询数据表水位指纹），写操作会立即改变水位并失效。
 */
export class StudioOverviewService {
  private readonly cache = new Map<
    string,
    { expiresAt: number; snapshot: CachedOverviewSnapshot }
  >();
  private readonly cacheTtlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly ctx: AppContext,
    options: StudioOverviewServiceOptions = {},
  ) {
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  clearCache(): void {
    this.cache.clear();
  }

  getOverview(
    user: AuthUser,
    query: Partial<StudioOverviewQuery> = {},
  ): StudioOverviewResponse {
    const filter: StudioOverviewFilter = query.filter ?? "all";
    const nowMs = this.now();
    const allowed = this.ctx.authService.getAccessibleProjectIds(user);
    const allowedKey =
      allowed === null ? "*" : Array.from(allowed).sort().join(",");
    const dayKey = formatLocalDayKey(nowMs);
    const watermark = this.readDataWatermark();
    const cacheKey = `${user.id}::${allowedKey}::${dayKey}::${watermark}`;

    let snapshot: CachedOverviewSnapshot | undefined;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      snapshot = cached.snapshot;
    } else {
      snapshot = this.buildSnapshot(user, allowed, nowMs);
      // Re-read watermark after buildSnapshot so lazy read-time initialization
      // (e.g. default studio_settings row or stale decision-card reconciliation)
      // stores the snapshot under the settled post-read watermark.
      const postWatermark = this.readDataWatermark();
      const storeKey = `${user.id}::${allowedKey}::${dayKey}::${postWatermark}`;
      this.pruneAndStoreCache(storeKey, snapshot, nowMs);
    }

    const projects = this.filterProjects(
      snapshot.allProjects,
      snapshot.runningProjectIds,
      filter,
    );

    return StudioOverviewResponseSchema.parse({
      generatedAt: snapshot.generatedAt,
      filter,
      totals: snapshot.totals,
      projects,
      needsYouWorkItems: snapshot.needsYouWorkItems,
      needsYouBreakdown: snapshot.needsYouBreakdown,
      pendingDispatchDecisions: snapshot.pendingDispatchDecisions,
    });
  }

  private pruneAndStoreCache(
    key: string,
    snapshot: CachedOverviewSnapshot,
    nowMs: number,
  ): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      for (const [k, entry] of this.cache) {
        if (entry.expiresAt <= nowMs) {
          this.cache.delete(k);
        }
      }
    }
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      expiresAt: nowMs + this.cacheTtlMs,
      snapshot,
    });
  }

  private readDataWatermark(): string {
    const row = this.ctx.db
      .prepare(
        `SELECT
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) || ':' || COALESCE(SUM(length(settings_json)), 0) FROM projects), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) || ':' || COALESCE(SUM(version), 0) FROM work_items), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) || ':' || COALESCE(SUM(cost_usd), 0) || ':' || COALESCE(SUM(CASE WHEN status IN ('starting','running','needs_input') THEN 1 ELSE 0 END), 0) FROM orca_worker_jobs), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) || ':' || COALESCE(SUM(estimated_cost_usd), 0) || ':' || COALESCE(SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) FROM bot_turns), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(created_at), 0) || ':' || COALESCE(MAX(resolved_at), 0) FROM dispatch_messages WHERE kind = 'decision_card'), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(created_at), 0) FROM org_messages), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), 0) FROM project_dispatch_threads), '') || '|' ||
           COALESCE((SELECT COUNT(*) || ':' || COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) FROM org_member_proposals), '') || '|' ||
           COALESCE((SELECT COALESCE(daily_budget_usd, 0) || ':' || COALESCE(updated_at, 0) FROM studio_settings WHERE id = 'default'), '')
         AS watermark`,
      )
      .get() as { watermark: string } | undefined;
    return row?.watermark ?? "";
  }

  private filterProjects(
    cards: StudioOverviewProjectCard[],
    runningProjectIds: Set<string>,
    filter: StudioOverviewFilter,
  ): StudioOverviewProjectCard[] {
    switch (filter) {
      case "all":
        return cards;
      case "attention":
        return cards.filter(
          (card) => card.health === "attention" || card.health === "risk",
        );
      case "running":
        return cards.filter((card) => runningProjectIds.has(card.pulse.id));
      case "needs_you":
        return cards.filter((card) => card.needsYouCount > 0);
    }
  }

  private buildSnapshot(
    user: AuthUser,
    allowed: Set<string> | null,
    nowMs: number,
  ): CachedOverviewSnapshot {
    const visibleProjects = this.ctx.projectService
      .listProjects()
      .filter((p) => !allowed || allowed.has(p.id));

    if (visibleProjects.length === 0) {
      return {
        generatedAt: nowMs,
        totals: {
          totalProjects: 0,
          activeProjects: 0,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: null,
          budgetRemainingPct: null,
        },
        allProjects: [],
        needsYouWorkItems: [],
        needsYouBreakdown: {
          workItems: 0,
          dispatchDecisions: 0,
          memberProposals: 0,
          total: 0,
        },
        pendingDispatchDecisions: [],
        runningProjectIds: new Set(),
      };
    }

    const projectById = new Map(visibleProjects.map((p) => [p.id, p]));
    const visibleProjectIds = visibleProjects.map((p) => p.id);
    const placeholders = visibleProjectIds.map(() => "?").join(", ");
    const actorMemberId = this.ctx.memberIdentityService.resolveMemberIdForUser(
      user,
      this.ctx.producerMemberId,
    );

    const globalBoard = this.ctx.dispatcherService.getGlobalBoard(
      allowed,
      { status: "all", includeRecentDone: false, limit: 1 },
      actorMemberId,
    );
    const pulseByProject = new Map(
      globalBoard.projects.map((pulse) => [pulse.projectId, pulse]),
    );

    // 1. Work items (batched)
    const workItemRows = this.ctx.db
      .prepare(
        `SELECT id, project_id, number, parent_item_id, milestone_id, title, description_md,
                item_type, status, priority, labels_json, phase_name, owner_member_id, assignee_member_id,
                needs_you_member_id, needs_you_payload_json, due_at, completed_at, is_milestone,
                progress_pct, progress_mode, checkback_at, blocked_reason, created_at, updated_at
         FROM work_items
         WHERE archived_at IS NULL AND project_id IN (${placeholders})`,
      )
      .all(...visibleProjectIds) as OverviewWorkItemRow[];

    const workItemsByProject = new Map<string, ParsedWorkItem[]>();
    const linkedDecisionIdsByProject = new Map<string, Set<string>>();
    const memberIdsToHydrate = new Set<string>();

    for (const row of workItemRows) {
      const parsedStatus = WorkItemStatusSchema.safeParse(row.status);
      const parsedPriority = WorkItemPrioritySchema.safeParse(row.priority);
      const labelsRaw = parseJson<unknown[]>(row.labels_json, []);
      const labels = Array.isArray(labelsRaw)
        ? labelsRaw.filter((l): l is string => typeof l === "string")
        : [];
      const item: ParsedWorkItem = {
        row,
        status: parsedStatus.success ? parsedStatus.data : "planned",
        priority: parsedPriority.success ? parsedPriority.data : "p2",
        labels,
        isMilestone: row.is_milestone === 1 || row.item_type === "milestone",
      };
      const list = workItemsByProject.get(row.project_id) ?? [];
      list.push(item);
      workItemsByProject.set(row.project_id, list);

      if (item.status === "needs_you") {
        if (row.assignee_member_id) memberIdsToHydrate.add(row.assignee_member_id);
        const payload = parseNeedsYouPayload(row.needs_you_payload_json);
        if (payload.dispatchMessageId) {
          const idSet =
            linkedDecisionIdsByProject.get(row.project_id) ?? new Set<string>();
          idSet.add(payload.dispatchMessageId);
          linkedDecisionIdsByProject.set(row.project_id, idSet);
        }
      }
    }

    // 2. Pending decision cards (batched, deduped by dispatchMessageId AND fallback ticket.item_id)
    const needsYouItemIdsByProject = new Map<string, Set<string>>();
    for (const row of workItemRows) {
      if (row.status === "needs_you") {
        const s = needsYouItemIdsByProject.get(row.project_id) ?? new Set<string>();
        s.add(row.id);
        needsYouItemIdsByProject.set(row.project_id, s);
      }
    }

    const pendingDecisionRows = this.ctx.db
      .prepare(
        `SELECT id, project_id, content_md, payload_json, created_at
         FROM dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'
           AND project_id IN (${placeholders})
         ORDER BY created_at DESC`,
      )
      .all(...visibleProjectIds) as Array<{
      id: string;
      project_id: string;
      content_md: string;
      payload_json: string;
      created_at: number;
    }>;

    // Resolve ticket -> item_id mapping for decision cards that carry workerJobId / ticketId
    const decisionTicketIds = new Set<string>();
    const parsedDecisionMeta = pendingDecisionRows.map((row) => {
      const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
      const workerJobId =
        nonEmptyString(payload.workerJobId) ?? nonEmptyString(payload.ticketId);
      if (workerJobId) decisionTicketIds.add(workerJobId);
      return { row, payload, workerJobId };
    });

    const itemIdByTicketId = new Map<string, string>();
    if (decisionTicketIds.size > 0) {
      const tIds = Array.from(decisionTicketIds);
      const tPh = tIds.map(() => "?").join(", ");
      const tRows = this.ctx.db
        .prepare(
          `SELECT id, item_id FROM scheduling_tickets
           WHERE project_id IN (${placeholders}) AND id IN (${tPh}) AND item_id IS NOT NULL`,
        )
        .all(...visibleProjectIds, ...tIds) as Array<{ id: string; item_id: string }>;
      for (const tr of tRows) itemIdByTicketId.set(tr.id, tr.item_id);

      const lRows = this.ctx.db
        .prepare(
          `SELECT l.item_id, l.ref FROM work_item_links l
           JOIN work_items w ON w.id = l.item_id
           WHERE w.project_id IN (${placeholders}) AND l.kind = 'ticket' AND l.ref IN (${tPh})`,
        )
        .all(...visibleProjectIds, ...tIds) as Array<{ item_id: string; ref: string }>;
      for (const lr of lRows) {
        if (!itemIdByTicketId.has(lr.ref)) itemIdByTicketId.set(lr.ref, lr.item_id);
      }
    }

    const unlinkedDecisionCountByProject = new Map<string, number>();
    const pendingDispatchDecisions: StudioOverviewPendingDispatchDecision[] = [];
    for (const { row, payload, workerJobId } of parsedDecisionMeta) {
      const linked = linkedDecisionIdsByProject.get(row.project_id);
      const resolvedWorkItemId = workerJobId ? itemIdByTicketId.get(workerJobId) ?? null : null;
      const needsYouSet = needsYouItemIdsByProject.get(row.project_id);
      if (linked?.has(row.id)) continue;
      if (resolvedWorkItemId && needsYouSet?.has(resolvedWorkItemId)) continue;
      unlinkedDecisionCountByProject.set(
        row.project_id,
        (unlinkedDecisionCountByProject.get(row.project_id) ?? 0) + 1,
      );
      const project = projectById.get(row.project_id);
      if (project) {
        const options: WorkItemNeedsYouOption[] = [];
        if (Array.isArray(payload.options)) {
          for (const candidate of payload.options) {
            const parsed = WorkItemNeedsYouOptionSchema.safeParse(candidate);
            if (parsed.success) options.push(parsed.data);
          }
        }
        pendingDispatchDecisions.push({
          messageId: row.id,
          projectId: row.project_id,
          projectName: project.name,
          projectSlug: project.slug,
          title: nonEmptyString(payload.title) ?? "待拍板决策",
          question:
            nonEmptyString(payload.question) ??
            nonEmptyString(row.content_md) ??
            "",
          options,
          workerJobId: workerJobId ?? null,
          workItemId: resolvedWorkItemId,
          ...(payload.mergeQueueDecision === true ? { mergeQueueDecision: true } : {}),
          ...(payload.dependencyDecision === true ? { dependencyDecision: true } : {}),
          createdAt: row.created_at,
        });
      }
    }

    // 2.5 Pending org member proposals for projects the user can manage (aligned with /api/org/inbox)
    const manageableProjectIds = visibleProjectIds.filter((pid) =>
      this.ctx.memberOrgAclService.hasOrgPermission(user, "manage_org", pid),
    );
    const pendingProposalCountByProject = new Map<string, number>();
    if (manageableProjectIds.length > 0) {
      const pendingProposals =
        this.ctx.orgGraphService.listPendingProposalsForProjects(manageableProjectIds);
      for (const prop of pendingProposals) {
        pendingProposalCountByProject.set(
          prop.projectId,
          (pendingProposalCountByProject.get(prop.projectId) ?? 0) + 1,
        );
      }
    }

    // 3. Latest home-thread director digest/report message per project (batched)
    const digestRows = this.ctx.db
      .prepare(
        `SELECT m.project_id, m.msg_type, m.subject, m.body_md, m.payload_json, m.created_at
         FROM org_messages m
         INNER JOIN org_threads t ON t.id = m.thread_id
         WHERE t.kind = 'home'
           AND m.project_id IN (${placeholders})
           AND (m.msg_type = 'report' OR m.payload_json LIKE '%isDigest%')
         ORDER BY m.created_at DESC, m.rowid DESC`,
      )
      .all(...visibleProjectIds) as DigestMessageRow[];

    const digestSnippetByProject = new Map<string, StudioOverviewDirectorSnippet>();
    for (const row of digestRows) {
      if (digestSnippetByProject.has(row.project_id)) continue;
      const text = extractDigestSnippetText(row);
      if (text) {
        digestSnippetByProject.set(row.project_id, {
          text,
          at: row.created_at,
        });
      }
    }

    // 3.5 Latest structured task report per project as fallback when no home digest message exists
    const latestReportSnippetByProject = new Map<string, StudioOverviewDirectorSnippet>();
    try {
      const reportRows = this.ctx.db
        .prepare(
          `SELECT project_id, title, executive_summary, updated_at
           FROM task_reports
           WHERE project_id IN (${placeholders})
           ORDER BY updated_at DESC, rowid DESC`,
        )
        .all(...visibleProjectIds) as Array<{
          project_id: string;
          title: string | null;
          executive_summary: string | null;
          updated_at: number;
        }>;
      for (const r of reportRows) {
        if (latestReportSnippetByProject.has(r.project_id)) continue;
        const title = nonEmptyString(r.title);
        const summary = nonEmptyString(r.executive_summary);
        const text = title
          ? summary && !summary.startsWith(title)
            ? `${title} · ${summary}`
            : title
          : summary;
        if (text) {
          latestReportSnippetByProject.set(r.project_id, {
            text: truncateText(text),
            at: r.updated_at,
          });
        }
      }
    } catch {
      // stripped schemas without task_reports
    }

    // 4. Running bot turns (batched)
    const runningTurnRows = this.ctx.db
      .prepare(
        `SELECT project_id, member_id
         FROM bot_turns
         WHERE status = 'running' AND project_id IN (${placeholders})`,
      )
      .all(...visibleProjectIds) as Array<{ project_id: string; member_id: string }>;

    const runningTurnsCountByProject = new Map<string, number>();
    const runningMemberIdsByProject = new Map<string, Set<string>>();
    for (const row of runningTurnRows) {
      runningTurnsCountByProject.set(
        row.project_id,
        (runningTurnsCountByProject.get(row.project_id) ?? 0) + 1,
      );
      if (row.member_id) {
        const set = runningMemberIdsByProject.get(row.project_id) ?? new Set<string>();
        set.add(row.member_id);
        runningMemberIdsByProject.set(row.project_id, set);
        memberIdsToHydrate.add(row.member_id);
      }
    }

    // 5. Active worker jobs (batched, aligned with unified 18-phase active counting)
    const activeJobRows = this.ctx.db
      .prepare(
        `SELECT j.id, j.project_id, j.status, j.last_error,
                t.status AS ticket_status, t.execution_phase, t.error_category, t.retained_reason,
                COALESCE(t.owner_member_id, j.owner_member_id, w.assignee_member_id) AS member_id
         FROM orca_worker_jobs j
         LEFT JOIN scheduling_tickets t ON t.id = j.id
         LEFT JOIN work_items w ON w.id = COALESCE(t.item_id, j.item_id)
         WHERE j.archived_at IS NULL
           AND j.status IN ('queued', 'starting', 'running', 'needs_input', 'failed')
           AND j.project_id IN (${placeholders})`,
      )
      .all(...visibleProjectIds) as ActiveJobRow[];

    const runningJobsCountByProject = new Map<string, number>();
    const hasNeedsInputJobByProject = new Map<string, boolean>();
    for (const row of activeJobRows) {
      const recovery = this.ctx.schedulingOrchestrator?.state?.recoveryTracker?.get(row.id) ?? null;
      const telemetry = this.ctx.schedulingOrchestrator?.telemetryTracker?.getTelemetry(row.id) ?? null;
      const liveActivity = this.ctx.schedulingOrchestrator?.getWorkerLiveActivity?.(row.id) ?? null;
      const phase = deriveExecutionPhaseFromLegacy({
        telemetry,
        telemetryPhase: row.execution_phase,
        ticketStatus: row.ticket_status,
        jobStatus: row.status,
        recoveryState: recovery?.state ?? null,
        retainedReason: row.retained_reason,
        lastError: row.last_error,
        liveActivity,
        errorCategory: row.error_category,
      });
      if (phase === "waiting_user_approval" || phase === "waiting_auth_recovery") {
        hasNeedsInputJobByProject.set(row.project_id, true);
        continue;
      }
      if (!isActivelyExecutingPhase(phase)) {
        continue;
      }
      runningJobsCountByProject.set(
        row.project_id,
        (runningJobsCountByProject.get(row.project_id) ?? 0) + 1,
      );
      if (row.member_id) {
        const set = runningMemberIdsByProject.get(row.project_id) ?? new Set<string>();
        set.add(row.member_id);
        runningMemberIdsByProject.set(row.project_id, set);
        memberIdsToHydrate.add(row.member_id);
      }
    }

    // 6. Hydrate members (batched)
    const memberById = new Map<string, StudioOverviewRunningMember>();
    if (memberIdsToHydrate.size > 0) {
      const mIds = Array.from(memberIdsToHydrate);
      const mPh = mIds.map(() => "?").join(", ");
      const memberRows = this.ctx.db
        .prepare(
          `SELECT id, display_name, kind, avatar_json
           FROM members
           WHERE id IN (${mPh})`,
        )
        .all(...mIds) as MemberRow[];
      for (const mr of memberRows) {
        const parsedKind = MemberKindSchema.safeParse(mr.kind);
        const kind: MemberKind = parsedKind.success ? parsedKind.data : "bot";
        const avatar = parseJson<Record<string, unknown>>(mr.avatar_json, {});
        memberById.set(mr.id, {
          memberId: mr.id,
          displayName: mr.display_name,
          kind,
          avatar:
            avatar && typeof avatar === "object" && !Array.isArray(avatar)
              ? avatar
              : {},
        });
      }
    }

    // 7. Today's positive spend & budget (batched; zero-cost subscription CLIs remain null)
    const dayStart = startOfLocalDay(nowMs);
    const botCostRows = this.ctx.db
      .prepare(
        `SELECT project_id,
                SUM(estimated_cost_usd) AS total_usd,
                COUNT(*) AS positive_cnt
         FROM bot_turns
         WHERE project_id IN (${placeholders})
           AND created_at >= ?
           AND status NOT IN ('held', 'canceled')
           AND estimated_cost_usd > 0
         GROUP BY project_id`,
      )
      .all(...visibleProjectIds, dayStart) as CostAggRow[];
    const jobCostRows = this.ctx.db
      .prepare(
        `SELECT project_id,
                SUM(cost_usd) AS total_usd,
                COUNT(*) AS positive_cnt
         FROM orca_worker_jobs
         WHERE project_id IN (${placeholders})
           AND updated_at >= ?
           AND cost_usd > 0
         GROUP BY project_id`,
      )
      .all(...visibleProjectIds, dayStart) as CostAggRow[];

    const spendByProject = new Map<string, { totalUsd: number; count: number }>();
    for (const r of botCostRows) {
      const cur = spendByProject.get(r.project_id) ?? { totalUsd: 0, count: 0 };
      cur.totalUsd += r.total_usd ?? 0;
      cur.count += r.positive_cnt ?? 0;
      spendByProject.set(r.project_id, cur);
    }
    for (const r of jobCostRows) {
      const cur = spendByProject.get(r.project_id) ?? { totalUsd: 0, count: 0 };
      cur.totalUsd += r.total_usd ?? 0;
      cur.count += r.positive_cnt ?? 0;
      spendByProject.set(r.project_id, cur);
    }

    const studioSettingsRow = this.ctx.db
      .prepare(
        `SELECT daily_budget_usd FROM studio_settings WHERE id = 'default' LIMIT 1`,
      )
      .get() as { daily_budget_usd?: number | null } | undefined;
    const studioBudgetUsd =
      typeof studioSettingsRow?.daily_budget_usd === "number" &&
      studioSettingsRow.daily_budget_usd > 0
        ? studioSettingsRow.daily_budget_usd
        : 0;
    const orgDefaultBudget =
      this.ctx.orgSettingsService.getOrgSettings().guardrails.projectDailyBudgetUsd;

    // 8. Assemble cards and cross-project needsYouWorkItems
    const cards: StudioOverviewProjectCard[] = [];
    const needsYouWorkItems: StudioOverviewNeedsYouWorkItem[] = [];
    const runningProjectIds = new Set<string>();
    const runningCountByProject = new Map<string, number>();

    let totalRunningAgents = 0;
    let totalNeedsYou = 0;
    let totalUnlinkedDecisions = 0;
    let totalPendingProposals = 0;
    let totalSpendSum = 0;
    let hasAnySpend = false;
    let summedProjectBudgets = 0;

    for (const project of visibleProjects) {
      const basePulse = pulseByProject.get(project.id) ?? makeEmptyPulse(project);
      const items = workItemsByProject.get(project.id) ?? [];
      const milestone = this.selectMilestone(items);
      const keyItem = this.selectKeyItem(items);

      let hasBlockedOrOverdueItem = false;
      let hasInProgressWorkItem = false;
      let projectNeedsYouItemsCount = 0;

      for (const item of items) {
        if (item.status === "needs_you") {
          projectNeedsYouItemsCount += 1;
          const payload = parseNeedsYouPayload(item.row.needs_you_payload_json);
          const assignee = item.row.assignee_member_id
            ? (memberById.get(item.row.assignee_member_id) ?? null)
            : null;
          needsYouWorkItems.push({
            id: item.row.id,
            projectId: project.id,
            projectName: project.name,
            projectSlug: project.slug,
            number: item.row.number,
            key: `WI-${item.row.number}`,
            title: item.row.title,
            priority: item.priority,
            status: "needs_you",
            source: "work_item",
            question: payload.question ?? item.row.title,
            summary:
              payload.comment ??
              item.row.description_md.trim().slice(0, 200) ??
              "",
            options: payload.options,
            ...(payload.multiSelect !== undefined
              ? { multiSelect: payload.multiSelect }
              : {}),
            needsYouMemberId: item.row.needs_you_member_id ?? null,
            dispatchMessageId: payload.dispatchMessageId,
            assignee,
            dueAt: item.row.due_at,
            createdAt: item.row.created_at,
            updatedAt: item.row.updated_at,
          });
        } else if (item.status === "blocked") {
          hasBlockedOrOverdueItem = true;
        } else if (
          item.status === "waiting" &&
          item.row.checkback_at !== null &&
          item.row.checkback_at < nowMs
        ) {
          hasBlockedOrOverdueItem = true;
        } else if (item.status === "in_progress") {
          hasInProgressWorkItem = true;
        }

        if (
          item.status !== "done" &&
          item.status !== "canceled" &&
          item.row.due_at !== null &&
          item.row.due_at < nowMs
        ) {
          hasBlockedOrOverdueItem = true;
        }
      }

      const unlinkedDecisions = unlinkedDecisionCountByProject.get(project.id) ?? 0;
      const pendingProposals = pendingProposalCountByProject.get(project.id) ?? 0;
      const needsYouCount =
        projectNeedsYouItemsCount + unlinkedDecisions + pendingProposals;

      const runningMembers: StudioOverviewRunningMember[] = [];
      const memberIdSet = runningMemberIdsByProject.get(project.id);
      if (memberIdSet) {
        for (const memberId of memberIdSet) {
          const member = memberById.get(memberId);
          if (member) {
            runningMembers.push(member);
          }
        }
      }

      const runningTurnsCount = runningTurnsCountByProject.get(project.id) ?? 0;
      const runningJobsCount = runningJobsCountByProject.get(project.id) ?? 0;
      const hasNeedsInputJob = hasNeedsInputJobByProject.get(project.id) === true;

      const homeSnippet = digestSnippetByProject.get(project.id) ?? null;
      const fallbackDigest = nonEmptyString(basePulse.latestDigest);
      const latestReportSnippet = latestReportSnippetByProject.get(project.id) ?? null;
      const directorSnippet: StudioOverviewDirectorSnippet | null =
        homeSnippet ??
        (fallbackDigest
          ? { text: truncateText(fallbackDigest), at: basePulse.updatedAt }
          : latestReportSnippet);

      const spendEntry = spendByProject.get(project.id);
      const todaySpendUsd =
        spendEntry && spendEntry.count > 0 ? roundUsd(spendEntry.totalUsd) : null;
      if (todaySpendUsd !== null) {
        hasAnySpend = true;
        totalSpendSum += spendEntry!.totalUsd;
      }

      summedProjectBudgets += resolveProjectBudgetUsd(project, orgDefaultBudget);

      let health: StudioOverviewHealth;
      if (
        needsYouCount > 0 ||
        basePulse.status === "needs_you" ||
        hasNeedsInputJob
      ) {
        health = "attention";
      } else if (
        basePulse.status === "error" ||
        basePulse.attentionCount > 0 ||
        hasBlockedOrOverdueItem
      ) {
        health = "risk";
      } else if (
        runningMembers.length > 0 ||
        basePulse.runningCount > 0 ||
        runningTurnsCount > 0 ||
        basePulse.queuedCount > 0 ||
        basePulse.status === "working" ||
        basePulse.status === "planning" ||
        basePulse.status === "new_outcome" ||
        hasInProgressWorkItem
      ) {
        health = "normal";
      } else {
        health = "idle";
      }

      const isProjectRunning =
        runningMembers.length > 0 ||
        basePulse.runningCount > 0 ||
        runningTurnsCount > 0 ||
        basePulse.status === "working" ||
        basePulse.status === "planning";
      if (isProjectRunning) {
        runningProjectIds.add(project.id);
      }

      const combinedRunningCount = basePulse.runningCount + runningTurnsCount;
      runningCountByProject.set(project.id, combinedRunningCount);
      totalRunningAgents += runningJobsCount + runningTurnsCount;
      totalNeedsYou += needsYouCount;
      totalUnlinkedDecisions += unlinkedDecisions;
      totalPendingProposals += pendingProposals;

      cards.push({
        pulse: {
          ...basePulse,
          id: project.id,
          name: project.name,
          description: project.description ?? "",
          projectStatus: project.status,
          icon: nonEmptyString(project.settings.icon),
          color: nonEmptyString(project.settings.color),
          active: project.status === "active",
        },
        milestone,
        keyItem,
        directorSnippet,
        runningMembers,
        needsYouCount,
        todaySpendUsd,
        health,
      });
    }

    cards.sort((a, b) => {
      const healthDiff = HEALTH_RANK[a.health] - HEALTH_RANK[b.health];
      if (healthDiff !== 0) return healthDiff;
      if (a.needsYouCount !== b.needsYouCount) {
        return b.needsYouCount - a.needsYouCount;
      }
      const runDiff =
        (runningCountByProject.get(b.pulse.id) ?? 0) -
        (runningCountByProject.get(a.pulse.id) ?? 0);
      if (runDiff !== 0) return runDiff;
      if (a.pulse.updatedAt !== b.pulse.updatedAt) {
        return b.pulse.updatedAt - a.pulse.updatedAt;
      }
      return a.pulse.name.localeCompare(b.pulse.name);
    });

    needsYouWorkItems.sort((a, b) => {
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
      return b.createdAt - a.createdAt;
    });

    const totalsTodaySpendUsd = hasAnySpend ? roundUsd(totalSpendSum) : null;
    const effectiveBudgetUsd =
      studioBudgetUsd > 0 ? studioBudgetUsd : summedProjectBudgets;
    const budgetRemainingPct =
      effectiveBudgetUsd > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round(
                ((effectiveBudgetUsd - (totalsTodaySpendUsd ?? 0)) /
                  effectiveBudgetUsd) *
                  100,
              ),
            ),
          )
        : null;

    // Ensure projectById is referenced cleanly (all cards came from visibleProjects)
    void projectById;

    return {
      generatedAt: nowMs,
      totals: {
        totalProjects: cards.length,
        activeProjects: cards.filter((c) => c.pulse.active).length,
        attentionProjects: cards.filter(
          (c) => c.health === "attention" || c.health === "risk",
        ).length,
        runningProjects: runningProjectIds.size,
        runningAgents: totalRunningAgents,
        needsYou: totalNeedsYou,
        todaySpendUsd: totalsTodaySpendUsd,
        budgetRemainingPct,
      },
      allProjects: cards,
      needsYouWorkItems,
      needsYouBreakdown: {
        workItems: needsYouWorkItems.length,
        dispatchDecisions: totalUnlinkedDecisions,
        memberProposals: totalPendingProposals,
        total: totalNeedsYou,
      },
      pendingDispatchDecisions,
      runningProjectIds,
    };
  }

  private selectMilestone(
    items: ParsedWorkItem[],
  ): StudioOverviewMilestone | null {
    const resolved = resolveProjectMilestoneSummary(
      items.map((i) => ({
        id: i.row.id,
        number: i.row.number,
        title: i.row.title,
        status: i.status,
        itemType: i.row.item_type,
        isMilestone: i.isMilestone,
        milestoneId: i.row.milestone_id,
        parentItemId: i.row.parent_item_id,
        phaseName: i.row.phase_name,
        progressPct: i.row.progress_pct,
        progressMode: i.row.progress_mode,
        dueAt: i.row.due_at,
        completedAt: i.row.completed_at,
        updatedAt: i.row.updated_at,
      })),
    );
    if (!resolved) return null;

    return {
      id: resolved.item.id,
      title: resolved.item.title,
      progressPct: resolved.progressPct,
      dueAt: resolved.item.dueAt ?? null,
    };
  }

  private selectKeyItem(items: ParsedWorkItem[]): StudioOverviewKeyItem | null {
    const candidates = items.filter(
      (i) => !i.isMilestone && i.status !== "done" && i.status !== "canceled",
    );
    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      const aNeeds = a.status === "needs_you" ? 0 : 1;
      const bNeeds = b.status === "needs_you" ? 0 : 1;
      if (aNeeds !== bNeeds) return aNeeds - bNeeds;

      const aKeyLabel = a.labels.includes("重点") ? 0 : 1;
      const bKeyLabel = b.labels.includes("重点") ? 0 : 1;
      if (aKeyLabel !== bKeyLabel) return aKeyLabel - bKeyLabel;

      const aBlocked = a.status === "blocked" ? 0 : 1;
      const bBlocked = b.status === "blocked" ? 0 : 1;
      if (aBlocked !== bBlocked) return aBlocked - bBlocked;

      const priDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (priDiff !== 0) return priDiff;

      const dueA = a.row.due_at ?? Number.MAX_SAFE_INTEGER;
      const dueB = b.row.due_at ?? Number.MAX_SAFE_INTEGER;
      if (dueA !== dueB) return dueA - dueB;

      return b.row.updated_at - a.row.updated_at;
    });

    const top = candidates[0]!;
    return {
      id: top.row.id,
      key: `WI-${top.row.number}`,
      title: top.row.title,
      priority: top.priority,
      status: top.status,
    };
  }
}
