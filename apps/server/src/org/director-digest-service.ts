import type Database from "better-sqlite3";
import {
  classifyWorkItemOperationalState,
  formatDirectorDailyDigestMarkdown,
  resolveProjectMilestoneSummary,
  WorkItemStatusSchema,
  type DirectorDailyDigest,
  type DirectorDailyDigestItem,
  type OrgMessage,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { parseJson } from "../services/json-helpers.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";

const HOUR_MS = 3_600_000;

function formatDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

interface DigestWorkItemRow {
  id: string;
  number: number;
  title: string;
  status: string;
  item_type?: string | null;
  is_milestone?: number | null;
  milestone_id?: string | null;
  parent_item_id?: string | null;
  phase_name?: string | null;
  progress_pct?: number | null;
  progress_mode?: string | null;
  due_at: number | null;
  checkback_at: number | null;
  blocked_reason: string | null;
  waiting_note: string | null;
  needs_you_payload_json: string | null;
  actual_start_at: number | null;
  completed_at: number | null;
  created_at: number;
  updated_at: number;
}

/**
 * Generates and delivers Director daily digests strictly from Work Items,
 * Work Item events, linked ticket counts, and project budget settings (no raw chat scraping).
 */
export class DirectorDigestService {
  constructor(
    private readonly db: Database.Database,
    private readonly memberProfileService: MemberProfileService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly orgSettingsService: OrgSettingsService,
  ) {}

  generateProjectDigest(
    projectId: string,
    opts?: { windowHours?: number; nowMs?: number },
  ): DirectorDailyDigest {
    const nowMs = opts?.nowMs ?? Date.now();
    const windowHours = Math.max(1, Math.min(168, opts?.windowHours ?? 24));
    const windowStart = nowMs - windowHours * HOUR_MS;
    const director = this.memberProfileService.getProjectDirectorMember(projectId);

    const items = this.db
      .prepare(
        `SELECT id, number, title, status, item_type, is_milestone, milestone_id,
                parent_item_id, phase_name, progress_pct, progress_mode,
                due_at, checkback_at, blocked_reason,
                waiting_note, needs_you_payload_json, actual_start_at, completed_at,
                created_at, updated_at
         FROM work_items
         WHERE project_id = ? AND archived_at IS NULL`,
      )
      .all(projectId) as DigestWorkItemRow[];

    const ticketCountMap = new Map<string, number>();
    const linkedTicketsByItem = new Map<string, Array<{ id: string; status: string }>>();
    const ticketStatusById = new Map<string, string>();
    try {
      const ticketRows = this.db
        .prepare(
          `SELECT id, item_id, status
           FROM scheduling_tickets
           WHERE project_id = ? AND archived_at IS NULL`,
        )
        .all(projectId) as Array<{ id: string; item_id: string | null; status: string }>;
      for (const tr of ticketRows) {
        ticketStatusById.set(tr.id, tr.status);
        if (tr.item_id) {
          const list = linkedTicketsByItem.get(tr.item_id) ?? [];
          if (!list.some((x) => x.id === tr.id)) {
            list.push({ id: tr.id, status: tr.status });
            linkedTicketsByItem.set(tr.item_id, list);
          }
        }
      }
    } catch {
      // ignore stripped schemas without scheduling_tickets
    }

    const linkRows = this.db
      .prepare(
        `SELECT l.item_id, l.ref
         FROM work_item_links l
         INNER JOIN work_items w ON w.id = l.item_id
         WHERE w.project_id = ? AND l.kind = 'ticket'`,
      )
      .all(projectId) as Array<{ item_id: string; ref: string }>;
    for (const r of linkRows) {
      ticketCountMap.set(r.item_id, (ticketCountMap.get(r.item_id) ?? 0) + 1);
      const tStatus = ticketStatusById.get(r.ref);
      if (tStatus) {
        const list = linkedTicketsByItem.get(r.item_id) ?? [];
        if (!list.some((x) => x.id === r.ref)) {
          list.push({ id: r.ref, status: tStatus });
          linkedTicketsByItem.set(r.item_id, list);
        }
      }
    }

    const needsYou: DirectorDailyDigestItem[] = [];
    const completed: DirectorDailyDigestItem[] = [];
    const risksAndBlocked: DirectorDailyDigestItem[] = [];
    const inProgressRows: Array<{ row: DigestWorkItemRow; ageHours: number }> = [];

    for (const row of items) {
      if (row.status === "needs_you") {
        const nyPayload = parseJson<{ question?: string }>(row.needs_you_payload_json, {});
        needsYou.push({
          itemId: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          note: nyPayload.question?.slice(0, 120) || "待你拍板确认",
        });
      } else if (row.status === "done" && (row.completed_at ?? row.updated_at) >= windowStart) {
        completed.push({
          itemId: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          ticketCount: ticketCountMap.get(row.id) ?? 0,
        });
      } else if (row.status === "blocked") {
        risksAndBlocked.push({
          itemId: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          note: row.blocked_reason || "阻塞中",
        });
      } else if (row.status === "waiting" && row.checkback_at && row.checkback_at < nowMs) {
        risksAndBlocked.push({
          itemId: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          note: row.waiting_note ? `超期等待：${row.waiting_note}` : "等待已超回查时间",
        });
      } else if (row.status !== "done" && row.status !== "canceled") {
        if (row.due_at && row.due_at < nowMs) {
          risksAndBlocked.push({
            itemId: row.id,
            number: row.number,
            title: row.title,
            status: row.status,
            note: "已逾期",
          });
        }
        if (row.status === "in_progress") {
          const linkedTickets = linkedTicketsByItem.get(row.id) ?? [];
          const opState = classifyWorkItemOperationalState({
            workItemStatus: row.status,
            linkedTickets,
          });
          if (opState === "risk_blocked") {
            const hasFailed = linkedTickets.some((t) => t.status === "failed");
            risksAndBlocked.push({
              itemId: row.id,
              number: row.number,
              title: row.title,
              status: row.status,
              note: hasFailed
                ? "关联工单全部失败，待调整模型或重试"
                : "关联工单阻塞中",
            });
          } else {
            const ageHours = Math.max(
              0,
              (nowMs - (row.actual_start_at ?? row.created_at)) / HOUR_MS,
            );
            inProgressRows.push({ row, ageHours });
          }
        }
      }
    }

    inProgressRows.sort((a, b) => b.ageHours - a.ageHours);
    const slowest = inProgressRows[0]
      ? {
          itemId: inProgressRows[0].row.id,
          number: inProgressRows[0].row.number,
          title: inProgressRows[0].row.title,
          status: "in_progress",
          ageHours: Math.round(inProgressRows[0].ageHours * 10) / 10,
        }
      : null;

    const projRow = this.db
      .prepare("SELECT settings_json FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { settings_json?: string | null } | undefined;
    const projSettings = parseJson<{
      dailyBudgetUsd?: number | null;
      org?: { dailyBudgetUsd?: number | null } | null;
    }>(projRow?.settings_json, {});
    const resolvedDailyBudgetUsd =
      typeof projSettings.org?.dailyBudgetUsd === "number" &&
      Number.isFinite(projSettings.org.dailyBudgetUsd)
        ? projSettings.org.dailyBudgetUsd
        : typeof projSettings.dailyBudgetUsd === "number" &&
            Number.isFinite(projSettings.dailyBudgetUsd)
          ? projSettings.dailyBudgetUsd
          : null;
    const dispatchedCountRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM scheduling_tickets
         WHERE project_id = ? AND created_at >= ?`,
      )
      .get(projectId, windowStart) as { cnt: number };

    const milestoneSummary = resolveProjectMilestoneSummary(
      items.map((r) => {
        const parsedStatus = WorkItemStatusSchema.safeParse(r.status);
        const status: WorkItemStatus = parsedStatus.success ? parsedStatus.data : "planned";
        return {
          id: r.id,
          number: r.number,
          title: r.title,
          status,
          itemType: r.item_type ?? null,
          isMilestone: r.is_milestone === 1 || r.item_type === "milestone",
          milestoneId: r.milestone_id ?? null,
          parentItemId: r.parent_item_id ?? null,
          phaseName: r.phase_name ?? null,
          progressPct: r.progress_pct ?? 0,
          progressMode: r.progress_mode ?? "auto",
          dueAt: r.due_at,
          completedAt: r.completed_at,
          updatedAt: r.updated_at,
        };
      }),
    );
    const nonCanceledTasks = items.filter(
      (r) => r.status !== "canceled" && !(r.is_milestone === 1 || r.item_type === "milestone"),
    );
    const doneWorkItemsCount = nonCanceledTasks.filter((r) => r.status === "done").length;
    const totalWorkItemsCount = nonCanceledTasks.length;
    const projectProgressPct = milestoneSummary
      ? milestoneSummary.progressPct
      : totalWorkItemsCount > 0
        ? Math.round((doneWorkItemsCount / totalWorkItemsCount) * 100)
        : null;

    const digest: DirectorDailyDigest = {
      projectId,
      dateKey: formatDateKey(nowMs),
      generatedAt: nowMs,
      windowHours,
      directorMemberId: director?.memberId ?? null,
      directorName: director?.displayName ?? "项目总管",
      needsYou,
      completed,
      risksAndBlocked,
      inProgressCount: inProgressRows.length,
      slowestInProgress: slowest,
      budgetSummary: {
        dailyBudgetUsd: resolvedDailyBudgetUsd,
        ticketsDispatchedInWindow: dispatchedCountRow?.cnt ?? 0,
      },
      markdownSummary: "",
      projectProgressPct,
      totalWorkItemsCount,
      doneWorkItemsCount,
    };

    digest.markdownSummary = formatDirectorDailyDigestMarkdown(digest);
    return digest;
  }

  deliverDailyDigest(
    projectId: string,
    opts?: { force?: boolean; windowHours?: number; nowMs?: number; actorUserId?: string | null },
  ): { digest: DirectorDailyDigest; delivered: boolean; message: OrgMessage | null } {
    const nowMs = opts?.nowMs ?? Date.now();
    const director = this.memberProfileService.getProjectDirectorMember(projectId);
    const digest = this.generateProjectDigest(projectId, {
      windowHours: opts?.windowHours,
      nowMs,
    });

    if (!director) {
      return { digest, delivered: false, message: null };
    }

    const hasActivity =
      digest.needsYou.length > 0 ||
      digest.completed.length > 0 ||
      digest.risksAndBlocked.length > 0 ||
      digest.inProgressCount > 0;
    if (!opts?.force && !hasActivity) {
      return { digest, delivered: false, message: null };
    }

    const owner = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.enabled && m.isActive && m.orgRole === "owner" && m.kind === "human");
    if (!owner) {
      return { digest, delivered: false, message: null };
    }

    const thread = this.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      `${director.displayName}对话`,
    );
    const idempotencyKey = opts?.force
      ? `digest:${projectId}:${digest.dateKey}:${nowMs}`
      : `digest:${projectId}:${digest.dateKey}`;

    const sent = this.orgMessageBus.postMessage(
      projectId,
      thread.id,
      {
        msgType: "report",
        subject: `${digest.directorName}日报 · ${digest.dateKey}`,
        bodyMd: digest.markdownSummary,
        recipientMemberIds: [owner.memberId],
        payload: {
          isDigest: true,
          digest,
          hasNeedsYou: digest.needsYou.length > 0,
        },
        hasNeedsYou: digest.needsYou.length > 0,
        idempotencyKey,
      },
      {
        memberId: director.memberId,
        isBot: true,
        isSystem: true,
      },
    );

    return {
      digest,
      delivered: !sent.deduplicated,
      message: sent.message,
    };
  }

  runScheduledDigests(nowMs = Date.now()): { deliveredCount: number; projectIds: string[] } {
    const settings = this.orgSettingsService.getOrgSettings();
    if (!settings.directorDailyDigestEnabled) {
      return { deliveredCount: 0, projectIds: [] };
    }
    const projects = this.db.prepare("SELECT id FROM projects").all() as Array<{ id: string }>;
    const deliveredIds: string[] = [];
    for (const p of projects) {
      const res = this.deliverDailyDigest(p.id, { nowMs, force: false });
      if (res.delivered) deliveredIds.push(p.id);
    }
    return { deliveredCount: deliveredIds.length, projectIds: deliveredIds };
  }
}
