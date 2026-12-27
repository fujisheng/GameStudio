import type Database from "better-sqlite3";
import {
  SchedulingTaskTypeSchema,
  TaskReportSourceSchema,
  computeTaskReportCompleteness,
  evaluateWorkerJobStaleness,
  parseTaskReportPayloadLenient,
  resolveTaskReportType,
  type StudioGlobalBoardProjectPulse,
  type StudioGlobalBoardQuery,
  type StudioGlobalBoardResponse,
  type StudioGlobalBoardTaskItem,
  type StudioGlobalBoardTaskStatus,
  type StudioGlobalTaskReportBrief,
  type StudioGlobalTicketStatus,
  type TicketDependencyBlockedState,
} from "@gamestudio/protocol";
import { reconcileStaleDecisionCards } from "../scheduling/decision-card-lifecycle.js";
import type { SchedulingOrchestrator } from "../scheduling/scheduling-orchestrator.js";
import { resolveWorkerRuntime } from "./execution-trace-service.js";
import { parseJson } from "./json-helpers.js";
import type { ProjectService } from "./project-service.js";

interface ThreadSummaryRow {
  project_id: string;
  status: StudioGlobalBoardProjectPulse["status"];
  active_goal: string;
  latest_digest: string;
  orca_repo_path: string | null;
  updated_at: number;
}

interface GlobalJobRow {
  id: string;
  project_id: string;
  task_title: string;
  role_label: string;
  task_type: string | null;
  agent_id: string;
  model_id: string | null;
  model_tier: string | null;
  model_source: string | null;
  runtime_detected_model: string | null;
  status: StudioGlobalBoardTaskStatus;
  last_error: string | null;
  result_summary: string | null;
  blocked_reason: string | null;
  depends_on_job_ids_json: string;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
  ticket_status: StudioGlobalTicketStatus | null;
  origin_scope: string | null;
  origin_global_message_id: string | null;
  dependency_blocked_json: string | null;
  report_summary: string | null;
  report_updated_at: number | null;
}

interface GlobalTaskReportRow {
  task_id: string;
  project_id: string;
  title: string;
  role_label: string;
  source: string;
  report_type: string | null;
  executive_summary: string;
  decisions_json: string;
  technical_choices_json: string;
  architecture_json: string;
  implementation_json: string;
  outcome_json: string;
  typed_data_json: string | null;
  created_at: number;
  updated_at: number;
  job_status: string | null;
  job_task_type: string | null;
  job_spec_md: string | null;
  job_finished_at: number | null;
  job_archived_at: number | null;
}

const ACTIVE_OR_QUEUED_JOB_STATUSES = new Set<StudioGlobalBoardTaskStatus>([
  "queued",
  "starting",
  "running",
]);
const RUNNING_JOB_STATUSES = new Set<StudioGlobalBoardTaskStatus>([
  "starting",
  "running",
]);
const ATTENTION_JOB_STATUSES = new Set<StudioGlobalBoardTaskStatus>([
  "needs_input",
  "failed",
]);

function isSameLocalDay(ts: number | null | undefined, nowMs: number): boolean {
  if (!ts || !Number.isFinite(ts)) return false;
  const a = new Date(ts);
  const b = new Date(nowMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * 工作室全局项目总览与通用任务看板单次聚合服务（防 N+1，严格遵守用户 RBAC 项目隔离）。
 */
export class GlobalBoardService {
  constructor(
    private readonly db: Database.Database,
    private readonly projectService: ProjectService,
    private readonly schedulingOrchestrator: SchedulingOrchestrator,
    private readonly getMaxConcurrentWorkers: () => number,
  ) {}

  getGlobalBoard(
    allowedProjectIds: Set<string> | null,
    query: Partial<StudioGlobalBoardQuery> = {},
    actorMemberId?: string | null,
  ): StudioGlobalBoardResponse {
    reconcileStaleDecisionCards(this.db);
    const now = Date.now();

    const allProjects = this.projectService
      .listProjects()
      .filter((p) => !allowedProjectIds || allowedProjectIds.has(p.id));
    const projectById = new Map(allProjects.map((p) => [p.id, p]));

    const threadRows = this.db
      .prepare(
        `SELECT project_id, status, active_goal, latest_digest, orca_repo_path, updated_at
         FROM project_dispatch_threads`,
      )
      .all() as ThreadSummaryRow[];
    const threadByProject = new Map(threadRows.map((r) => [r.project_id, r]));

    const pendingCountsRows = this.db
      .prepare(
        `SELECT project_id, COUNT(*) AS cnt
         FROM dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'
         GROUP BY project_id`,
      )
      .all() as Array<{ project_id: string; cnt: number }>;
    const pendingDecisionByProject = new Map(
      pendingCountsRows.map((r) => [r.project_id, r.cnt]),
    );

    const allJobRows = this.db
      .prepare(
        `SELECT
           j.id, j.project_id, j.task_title, j.role_label, j.task_type,
           j.agent_id, j.model_id, j.model_tier, j.model_source, j.runtime_detected_model,
           j.status, j.last_error, j.result_summary, j.blocked_reason,
           j.depends_on_job_ids_json, j.created_at, j.updated_at, j.finished_at,
           COALESCE(t.owner_member_id, j.owner_member_id) AS owner_member_id,
           COALESCE(t.item_id, j.item_id) AS item_id,
           t.status AS ticket_status, t.origin_scope, t.origin_global_message_id,
           t.dependency_blocked_json,
           tr.executive_summary AS report_summary, tr.updated_at AS report_updated_at
         FROM orca_worker_jobs j
         LEFT JOIN scheduling_tickets t ON t.id = j.id
         LEFT JOIN task_reports tr ON tr.task_id = j.id
         WHERE j.archived_at IS NULL
         ORDER BY j.updated_at DESC, j.created_at DESC`,
      )
      .all() as Array<GlobalJobRow & { owner_member_id?: string | null; item_id?: string | null }>;

    const activeWorkItemRows = this.db
      .prepare(
        `SELECT w.id, w.project_id, w.number, w.title, w.item_type, w.status, w.priority,
                w.owner_member_id, w.assignee_member_id, w.due_at, w.blocked_reason,
                w.created_at, w.updated_at, w.completed_at,
                (SELECT COUNT(*) FROM work_item_links l WHERE l.item_id = w.id AND l.kind = 'ticket') AS link_cnt
         FROM work_items w
         WHERE w.archived_at IS NULL
         ORDER BY w.updated_at DESC, w.created_at DESC`,
      )
      .all() as Array<{
      id: string;
      project_id: string;
      number: number;
      title: string;
      item_type: string;
      status: string;
      priority: "p0" | "p1" | "p2" | "p3";
      owner_member_id: string;
      assignee_member_id: string | null;
      due_at: number | null;
      blocked_reason: string | null;
      created_at: number;
      updated_at: number;
      completed_at: number | null;
      link_cnt: number;
    }>;

    const visibleWorkItemRows = activeWorkItemRows.filter((w) =>
      projectById.has(w.project_id),
    );
    const activeWorkItemIds = new Set(visibleWorkItemRows.map((w) => w.id));

    const linkedTicketIds = new Set<string>();
    const ticketIdsByItem = new Map<string, Set<string>>();
    const reportIdsByItem = new Map<string, Set<string>>();
    const addTicketLink = (itemId: string, ticketId: string) => {
      linkedTicketIds.add(ticketId);
      const tSet = ticketIdsByItem.get(itemId) ?? new Set<string>();
      tSet.add(ticketId);
      ticketIdsByItem.set(itemId, tSet);
      const rSet = reportIdsByItem.get(itemId) ?? new Set<string>();
      rSet.add(ticketId);
      reportIdsByItem.set(itemId, rSet);
    };
    const linkPairs = this.db
      .prepare(
        `SELECT l.item_id, l.kind, l.ref FROM work_item_links l
         JOIN work_items w ON w.id = l.item_id
         WHERE w.archived_at IS NULL AND l.kind IN ('ticket', 'task_report')`,
      )
      .all() as Array<{ item_id: string; kind: string; ref: string }>;
    for (const lp of linkPairs) {
      if (!activeWorkItemIds.has(lp.item_id)) continue;
      if (lp.kind === "ticket") {
        addTicketLink(lp.item_id, lp.ref);
      } else if (lp.kind === "task_report") {
        const rSet = reportIdsByItem.get(lp.item_id) ?? new Set<string>();
        rSet.add(lp.ref);
        reportIdsByItem.set(lp.item_id, rSet);
      }
    }
    for (const j of allJobRows) {
      if (j.item_id && activeWorkItemIds.has(j.item_id)) {
        addTicketLink(j.item_id, j.id);
      }
    }

    const memberIdsToHydrate = new Set<string>();
    for (const j of allJobRows) {
      if (j.owner_member_id) memberIdsToHydrate.add(j.owner_member_id);
    }
    for (const w of visibleWorkItemRows) {
      memberIdsToHydrate.add(w.owner_member_id);
      if (w.assignee_member_id) memberIdsToHydrate.add(w.assignee_member_id);
    }
    const memberInfoById = new Map<
      string,
      { displayName: string; kind: "human" | "bot" | "agent" | "pipeline" }
    >();
    if (memberIdsToHydrate.size > 0) {
      const mIds = Array.from(memberIdsToHydrate);
      const mRows = this.db
        .prepare(
          `SELECT id, display_name, kind FROM members WHERE id IN (${mIds.map(() => "?").join(", ")})`,
        )
        .all(...mIds) as Array<{
        id: string;
        display_name: string;
        kind: "human" | "bot" | "agent" | "pipeline";
      }>;
      for (const mr of mRows) {
        memberInfoById.set(mr.id, { displayName: mr.display_name, kind: mr.kind });
      }
    }

    // Global capacity reflects studio-wide worker slot pressure
    const capacityUsed = allJobRows.filter((j) =>
      RUNNING_JOB_STATUSES.has(j.status),
    ).length;
    const capacityQueued = allJobRows.filter((j) => j.status === "queued").length;

    const visibleJobRows = allJobRows.filter((j) => projectById.has(j.project_id));
    const jobsByProject = new Map<string, GlobalJobRow[]>();
    const jobStatusMapsByProject = new Map<
      string,
      Map<string, StudioGlobalBoardTaskStatus>
    >();

    for (const row of visibleJobRows) {
      const list = jobsByProject.get(row.project_id) ?? [];
      list.push(row);
      jobsByProject.set(row.project_id, list);

      const statusMap =
        jobStatusMapsByProject.get(row.project_id) ??
        new Map<string, StudioGlobalBoardTaskStatus>();
      statusMap.set(row.id, row.status);
      jobStatusMapsByProject.set(row.project_id, statusMap);
    }

    const reportRows = this.db
      .prepare(
        `SELECT
           tr.task_id, tr.project_id, tr.title, tr.role_label, tr.source, tr.report_type,
           tr.executive_summary, tr.decisions_json, tr.technical_choices_json,
           tr.architecture_json, tr.implementation_json, tr.outcome_json, tr.typed_data_json,
           tr.created_at, tr.updated_at,
           j.status AS job_status, j.task_type AS job_task_type, j.spec_md AS job_spec_md,
           j.finished_at AS job_finished_at, j.archived_at AS job_archived_at
         FROM task_reports tr
         LEFT JOIN orca_worker_jobs j ON j.id = tr.task_id
         ORDER BY tr.updated_at DESC`,
      )
      .all() as GlobalTaskReportRow[];

    const visibleReports = reportRows.filter(
      (r) => projectById.has(r.project_id) && r.job_archived_at == null,
    );
    const reportByTaskId = new Map<string, GlobalTaskReportRow>(
      visibleReports.map((r) => [r.task_id, r]),
    );
    const reportCountByProject = new Map<string, number>();
    for (const r of visibleReports) {
      reportCountByProject.set(
        r.project_id,
        (reportCountByProject.get(r.project_id) ?? 0) + 1,
      );
    }

    const projectPulses: StudioGlobalBoardProjectPulse[] = allProjects.map(
      (project) => {
        const thread = threadByProject.get(project.id);
        const jobs = jobsByProject.get(project.id) ?? [];
        const runningCount = jobs.filter((j) =>
          RUNNING_JOB_STATUSES.has(j.status),
        ).length;
        const queuedCount = jobs.filter((j) => j.status === "queued").length;
        const jobAttentionCount = jobs.filter((j) =>
          ATTENTION_JOB_STATUSES.has(j.status),
        ).length;
        const pendingDecisions = pendingDecisionByProject.get(project.id) ?? 0;
        const attentionCount = Math.max(pendingDecisions, jobAttentionCount);
        const doneCount = jobs.filter((j) => j.status === "done").length;
        const doneTodayCount = jobs.filter(
          (j) =>
            j.status === "done" &&
            isSameLocalDay(j.finished_at ?? j.updated_at, now),
        ).length;

        let computedStatus: StudioGlobalBoardProjectPulse["status"] =
          thread?.status ?? "idle";
        if (pendingDecisions > 0 || jobs.some((j) => j.status === "needs_input")) {
          computedStatus = "needs_you";
        } else if (jobs.some((j) => j.status === "failed")) {
          computedStatus = "error";
        } else if (runningCount > 0 || queuedCount > 0) {
          computedStatus =
            computedStatus === "planning" ? "planning" : "working";
        }

        return {
          projectId: project.id,
          projectName: project.name,
          slug: project.slug,
          engineType: project.engineType,
          status: computedStatus,
          activeGoal: thread?.active_goal ?? "",
          latestDigest: thread?.latest_digest ?? "",
          repoPath: thread?.orca_repo_path ?? null,
          runningCount,
          queuedCount,
          attentionCount,
          doneTodayCount,
          doneCount,
          totalCount: jobs.length,
          reportCount: reportCountByProject.get(project.id) ?? 0,
          updatedAt: thread?.updated_at ?? project.updatedAt,
        };
      },
    );

    const statusUrgencyRank = (
      s: StudioGlobalBoardProjectPulse["status"],
    ): number => {
      if (s === "needs_you" || s === "error") return 0;
      if (s === "working" || s === "planning") return 1;
      if (s === "new_outcome") return 2;
      return 3;
    };
    projectPulses.sort((a, b) => {
      const diff = statusUrgencyRank(a.status) - statusUrgencyRank(b.status);
      return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
    });

    const filterProjectId = query.projectId?.trim() || null;
    const filterStatus = query.status ?? "all";
    const filterMember = query.memberFilter ?? "all";
    const filterMemberId = query.memberId?.trim() || null;
    const searchLower = query.q?.trim().toLowerCase() ?? "";
    const includeRecentDone = query.includeRecentDone ?? true;
    const recentDoneLimit = query.recentDoneLimit ?? 3;
    const limit = query.limit ?? 100;

    const mapWorkItemStatusToGlobal = (
      s: string,
    ): StudioGlobalBoardTaskStatus => {
      switch (s) {
        case "planned":
          return "queued";
        case "in_progress":
          return "running";
        case "needs_you":
        case "waiting":
        case "blocked":
          return "needs_input";
        case "done":
          return "done";
        case "canceled":
          return "stopped";
        default:
          return "queued";
      }
    };

    const mappedWorkItems: StudioGlobalBoardTaskItem[] = visibleWorkItemRows.map((w) => {
      const project = projectById.get(w.project_id)!;
      const owner = memberInfoById.get(w.owner_member_id);
      const assignee = w.assignee_member_id
        ? memberInfoById.get(w.assignee_member_id)
        : undefined;
      const linkedReports = Array.from(reportIdsByItem.get(w.id) ?? [])
        .map((rid) => reportByTaskId.get(rid))
        .filter((r): r is GlobalTaskReportRow => Boolean(r))
        .sort((a, b) => b.updated_at - a.updated_at);
      const latestReport = linkedReports[0] ?? null;
      return {
        id: w.id,
        projectId: w.project_id,
        projectName: project.name,
        projectSlug: project.slug,
        title: `WI-${w.number} ${w.title}`,
        roleLabel: w.item_type,
        status: mapWorkItemStatusToGlobal(w.status),
        ticketStatus: null,
        dependencyProgress: null,
        dependencyBlocked: null,
        originScope: "project",
        originGlobalMessageId: null,
        agentId: assignee?.kind === "human" ? "human" : "org",
        modelId: null,
        blockedReason: w.blocked_reason,
        lastError: null,
        resultSummary: null,
        hasReport: linkedReports.length > 0,
        reportSummary: latestReport?.executive_summary?.trim() || null,
        isStale: false,
        staleReason: null,
        entryKind: "work_item",
        workItemId: w.id,
        workItemNumber: w.number,
        ownerMemberId: w.owner_member_id,
        ownerDisplayName: owner?.displayName ?? null,
        ownerKind: owner?.kind ?? null,
        assigneeMemberId: w.assignee_member_id,
        assigneeDisplayName: assignee?.displayName ?? null,
        assigneeKind: assignee?.kind ?? null,
        dueAt: w.due_at,
        priority: w.priority,
        linkedTicketsCount: ticketIdsByItem.get(w.id)?.size ?? 0,
        createdAt: w.created_at,
        updatedAt: w.updated_at,
        finishedAt: w.completed_at,
      };
    });

    const mappedStandaloneJobs: StudioGlobalBoardTaskItem[] = visibleJobRows
      .filter((row) => !linkedTicketIds.has(row.id))
      .map(
      (row) => {
        const project = projectById.get(row.project_id)!;
        const owner = row.owner_member_id
          ? memberInfoById.get(row.owner_member_id)
          : undefined;
        const runtime = resolveWorkerRuntime({
          agentId: row.agent_id,
          modelId: row.model_id,
          runtimeDetectedModel: row.runtime_detected_model,
          modelSource: row.model_source,
        });
        const liveActivity = this.schedulingOrchestrator.getWorkerLiveActivity(
          row.id,
        );
        const parsedTaskType = row.task_type
          ? SchedulingTaskTypeSchema.safeParse(row.task_type)
          : null;
        const staleness = evaluateWorkerJobStaleness(
          {
            id: row.id,
            status: row.status,
            blockedReason: row.blocked_reason,
            lastError: row.last_error,
            dependsOnJobIds: parseJson<string[]>(
              row.depends_on_job_ids_json,
              [],
            ),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            finishedAt: row.finished_at,
          },
          {
            nowMs: now,
            jobStatusById: jobStatusMapsByProject.get(row.project_id),
          },
        );
        const hasReport = row.report_updated_at != null;
        const modelTier =
          row.model_tier === "t1" ||
          row.model_tier === "t2" ||
          row.model_tier === "t3"
            ? row.model_tier
            : "t2";

        const dependencyBlocked = parseJson<TicketDependencyBlockedState | null>(
          row.dependency_blocked_json,
          null,
        );
        return {
          id: row.id,
          projectId: row.project_id,
          projectName: project.name,
          projectSlug: project.slug,
          title: row.task_title,
          roleLabel: row.role_label,
          taskType: parsedTaskType?.success ? parsedTaskType.data : "coding",
          status: row.status,
          ticketStatus: row.ticket_status ?? null,
          dependencyProgress: null,
          dependencyBlocked,
          originScope:
            row.origin_scope === "studio_global" ? "studio_global" : "project",
          originGlobalMessageId: row.origin_global_message_id ?? null,
          agentId: runtime.agentId,
          modelId: row.model_id,
          effectiveModelLabel: runtime.effectiveModelLabel,
          modelTier,
          livePhase: liveActivity?.phase ?? null,
          liveToolTitle: liveActivity?.currentToolTitle ?? null,
          blockedReason: row.blocked_reason,
          lastError: row.last_error,
          resultSummary: row.result_summary,
          hasReport,
          reportSummary: row.report_summary?.trim() || null,
          isStale: staleness.isStale,
          staleReason: staleness.reason,
          entryKind: "standalone_ticket",
          ownerMemberId: row.owner_member_id ?? null,
          ownerDisplayName: owner?.displayName ?? null,
          ownerKind: owner?.kind ?? null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          finishedAt: row.finished_at,
        };
      },
    );

    const allMappedTasks: StudioGlobalBoardTaskItem[] = [
      ...mappedWorkItems,
      ...mappedStandaloneJobs,
    ].sort((a, b) => b.updatedAt - a.updatedAt);

    const matchesTaskFilter = (t: StudioGlobalBoardTaskItem): boolean => {
      if (filterProjectId && t.projectId !== filterProjectId) return false;
      if (filterStatus === "active") {
        if (!ACTIVE_OR_QUEUED_JOB_STATUSES.has(t.status)) return false;
      } else if (filterStatus === "attention") {
        if (!ATTENTION_JOB_STATUSES.has(t.status)) return false;
      } else if (filterStatus === "done") {
        if (t.status !== "done") return false;
      }
      if (filterMemberId) {
        if (
          t.assigneeMemberId !== filterMemberId &&
          t.ownerMemberId !== filterMemberId
        ) {
          return false;
        }
      } else if (filterMember === "mine" && actorMemberId) {
        if (
          t.assigneeMemberId !== actorMemberId &&
          t.ownerMemberId !== actorMemberId
        ) {
          return false;
        }
      } else if (filterMember === "unclaimed") {
        if (t.entryKind !== "work_item" || Boolean(t.assigneeMemberId)) {
          return false;
        }
      } else if (filterMember === "human") {
        const kind = t.assigneeKind ?? t.ownerKind;
        if (kind !== "human") return false;
      } else if (filterMember === "bot") {
        const kind = t.assigneeKind ?? t.ownerKind;
        if (kind !== "bot" && kind !== "agent") return false;
      }
      if (searchLower) {
        const numberAlias =
          t.workItemNumber != null ? `WI-${t.workItemNumber} #${t.workItemNumber}` : "";
        const hay = `${t.projectName} ${numberAlias} ${t.title} ${t.roleLabel} ${t.ownerDisplayName ?? ""} ${t.assigneeDisplayName ?? ""} ${t.resultSummary ?? ""} ${t.reportSummary ?? ""}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    };

    const filteredTasksRaw = allMappedTasks.filter(matchesTaskFilter);
    let finalTasks: StudioGlobalBoardTaskItem[];
    if (filterStatus === "all") {
      const doneCountPerProject = new Map<string, number>();
      finalTasks = [];
      for (const task of filteredTasksRaw) {
        if (task.status === "done" || task.status === "stopped") {
          if (!includeRecentDone) continue;
          const cnt = doneCountPerProject.get(task.projectId) ?? 0;
          if (cnt >= recentDoneLimit) continue;
          doneCountPerProject.set(task.projectId, cnt + 1);
        }
        finalTasks.push(task);
        if (finalTasks.length >= limit) break;
      }
    } else {
      finalTasks = filteredTasksRaw.slice(0, limit);
    }

    // Only query dependency progress for the final filtered/paginated tasks
    for (const task of finalTasks) {
      if (task.ticketStatus !== null) {
        task.dependencyProgress =
          this.schedulingOrchestrator.engine.getTicketDependencyProgress(task.id);
      }
    }

    const mappedReports: StudioGlobalTaskReportBrief[] = visibleReports
      .filter((r) => {
        if (filterProjectId && r.project_id !== filterProjectId) return false;
        if (searchLower) {
          const project = projectById.get(r.project_id)!;
          const hay = `${project.name} ${r.title} ${r.role_label} ${r.executive_summary}`.toLowerCase();
          if (!hay.includes(searchLower)) return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((r) => {
        const project = projectById.get(r.project_id)!;
        const parsed = parseTaskReportPayloadLenient({
          reportType: r.report_type || undefined,
          executiveSummary: r.executive_summary,
          decisions: parseJson(r.decisions_json, []),
          technicalChoices: parseJson(r.technical_choices_json, []),
          architecture: parseJson(r.architecture_json, {}),
          implementation: parseJson(r.implementation_json, {}),
          outcome: parseJson(r.outcome_json, {}),
          typedData: parseJson(r.typed_data_json, {}),
        });
        const resolved = resolveTaskReportType({
          explicitReportType: r.report_type || parsed.reportType,
          typedData: parsed.typedData,
          taskType: r.job_task_type,
          roleLabel: r.role_label,
          title: r.title,
          mandate: r.job_spec_md,
        });
        const completeness = computeTaskReportCompleteness(
          parsed,
          resolved.reportType,
        );
        const parsedSource = TaskReportSourceSchema.safeParse(r.source);
        return {
          taskId: r.task_id,
          projectId: r.project_id,
          projectName: project.name,
          projectSlug: project.slug,
          title: r.title,
          roleLabel: r.role_label,
          status: r.job_status ?? "done",
          reportType: resolved.reportType,
          source: parsedSource.success ? parsedSource.data : "structured",
          executiveSummary: parsed.executiveSummary,
          decisionsCount: parsed.decisions.length,
          technicalChoicesCount: parsed.technicalChoices.length,
          completenessScore: completeness.score,
          completenessTotal: completeness.total,
          updatedAt: r.updated_at,
          finishedAt: r.job_finished_at ?? r.updated_at,
        };
      });

    const totals = {
      projectCount: projectPulses.length,
      activeProjectCount: projectPulses.filter(
        (p) =>
          p.status === "working" ||
          p.status === "planning" ||
          p.status === "needs_you",
      ).length,
      runningCount: projectPulses.reduce((acc, p) => acc + p.runningCount, 0),
      queuedCount: projectPulses.reduce((acc, p) => acc + p.queuedCount, 0),
      attentionCount: projectPulses.reduce(
        (acc, p) => acc + p.attentionCount,
        0,
      ),
      doneTodayCount: projectPulses.reduce(
        (acc, p) => acc + p.doneTodayCount,
        0,
      ),
      reportCount: visibleReports.length,
    };

    return {
      generatedAt: now,
      capacity: {
        used: capacityUsed,
        max: Math.max(1, this.getMaxConcurrentWorkers()),
        queued: capacityQueued,
      },
      projects: projectPulses,
      tasks: finalTasks,
      recentReports: mappedReports,
      totals,
    };
  }
}
