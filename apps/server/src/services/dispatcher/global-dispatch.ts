import {
  STUDIO_GLOBAL_SCOPE_ID,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  isMergeConflictBrief,
  type ChatQuote,
  type DispatchAttachment,
  type StudioGlobalBoardQuery,
  type StudioGlobalBoardResponse,
  type StudioGlobalThreadStatus,
} from "@gamestudio/protocol";
import { reconcileStaleDecisionCards } from "../../scheduling/decision-card-lifecycle.js";
import {
  ensureGlobalThreadRow,
  reconcileGlobalDecisionCards,
} from "../../scheduling/global-dispatch-helpers.js";
import { formatDispatchAttachmentSummary } from "../dispatch-attachment-service.js";
import { resolveCoordinatorRuntime } from "../execution-trace-service.js";
import { parseJson, ServiceError } from "../json-helpers.js";
import { formatDispatchCursor, formatOutlinePreview } from "./mappers.js";
import { ensureThread } from "./project-workspace.js";
import { getSettings } from "./settings-catalog.js";
import type {
  DispatcherContext,
  DispatchMessageKind,
  DispatchMessageRole,
  DispatchMessageRow,
  DispatchMessageStatus,
  DispatchOutlineItem,
  DispatchOverview,
  DispatchProjectOverviewItem,
  DispatchThreadStatus,
  PendingDecisionItem,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchMessagesPage,
  StudioGlobalDispatchState,
  StudioGlobalDispatchThread,
  StudioSettings,
} from "./types.js";

type GlobalMsgRow = {
  _rowid?: number;
  id: string;
  role: DispatchMessageRole;
  kind: DispatchMessageKind;
  content_md: string;
  payload_json: string;
  target_project_ids_json: string;
  linked_project_id: string | null;
  linked_project_message_id: string | null;
  status: DispatchMessageStatus;
  decision_choice: string | null;
  created_at: number;
  resolved_at: number | null;
};

type GlobalMsgRowWithRowId = GlobalMsgRow & { _rowid: number };

function mapGlobalMessageRow(row: GlobalMsgRow): StudioGlobalDispatchMessage {
  return {
    id: row.id,
    role: row.role,
    kind: row.kind,
    contentMd: row.content_md,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    targetProjectIds: parseJson<string[]>(row.target_project_ids_json, []),
    linkedProjectId: row.linked_project_id,
    linkedProjectMessageId: row.linked_project_message_id,
    status: row.status,
    decisionChoice: row.decision_choice,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function ensureGlobalThread(
  ctx: DispatcherContext,
  settings?: StudioSettings,
): StudioGlobalDispatchThread {
  ensureGlobalThreadRow(ctx.db);
  const resolvedSettings = settings ?? getSettings(ctx);
  const row = ctx.db
    .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
    .get() as {
    id: "global";
    dispatcher_agent: string | null;
    dispatcher_model: string | null;
    status: StudioGlobalThreadStatus;
    active_goal: string;
    latest_digest: string;
    last_error: string | null;
    created_at: number;
    updated_at: number;
  };
  const coordRuntime = resolveCoordinatorRuntime(
    {
      dispatcherAgent: row.dispatcher_agent,
      dispatcherModel: row.dispatcher_model,
    },
    resolvedSettings,
  );
  const runtimeStatus =
    ctx.schedulingOrchestrator.getCoordinatorRuntimeStatus("__studio_global__");
  const activeRun = runtimeStatus.activeRun;
  const runningModel = activeRun
    ? activeRun.modelId ?? activeRun.resolvedModelId
    : null;
  return {
    id: "global",
    dispatcherAgent: row.dispatcher_agent,
    dispatcherModel: row.dispatcher_model,
    effectiveDispatcherAgent: activeRun
      ? activeRun.providerId
      : coordRuntime.agentId,
    effectiveDispatcherModel: activeRun
      ? runningModel
      : coordRuntime.modelId,
    effectiveDispatcherModelLabel: activeRun
      ? runningModel || "默认模型"
      : coordRuntime.effectiveModelLabel,
    dispatcherModelSource: coordRuntime.modelSource,
    pendingCoordinatorSwitch: runtimeStatus.pendingSwitch,
    status: row.status,
    activeGoal: row.active_goal,
    latestDigest: row.latest_digest,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function filterGlobalMessagesByAccess(
  messages: StudioGlobalDispatchMessage[],
  allowedProjectIds: Set<string> | null,
): StudioGlobalDispatchMessage[] {
  if (!allowedProjectIds) return messages;
  return messages.map((msg) => {
    if (msg.kind === "progress_capsule" && Array.isArray(msg.payload.jobs)) {
      const jobs = (msg.payload.jobs as Array<Record<string, unknown>>).filter(
        (j) => typeof j.projectId !== "string" || allowedProjectIds.has(j.projectId),
      );
      return { ...msg, payload: { ...msg.payload, jobs } };
    }
    return msg;
  });
}

function getGlobalUserMessageOutline(
  ctx: DispatcherContext,
): DispatchOutlineItem[] {
  const rows = ctx.db
    .prepare(
      `SELECT id, content_md, payload_json, created_at
       FROM studio_dispatch_messages
       WHERE role = 'user'
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all() as Array<{
    id: string;
    content_md: string;
    payload_json: string;
    created_at: number;
  }>;

  return rows.map((row, index) => {
    const cleaned = row.content_md.trim();
    let previewSource = cleaned;
    if (!previewSource) {
      const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
      const attachments = Array.isArray(payload.attachments)
        ? (payload.attachments as Array<{ name?: string }>)
            .filter((a) => typeof a?.name === "string" && a.name.trim())
            .map((a) => ({ name: a.name!.trim() }))
        : [];
      previewSource =
        attachments.length > 0
          ? formatDispatchAttachmentSummary(attachments)
          : "(空消息)";
    }
    return {
      id: row.id,
      turnIndex: index + 1,
      preview: formatOutlinePreview(previewSource),
      createdAt: row.created_at,
    };
  });
}

function resolveGlobalMessageAnchor(
  ctx: DispatcherContext,
  cursor: string,
): { _rowid: number; created_at: number } {
  let anchor: { _rowid: number; created_at: number } | undefined;
  const cursorMatch = /^(-?\d+):(\d+)$/.exec(cursor);
  if (cursorMatch) {
    const parsedCreatedAt = Number(cursorMatch[1]);
    const parsedRowId = Number(cursorMatch[2]);
    if (
      Number.isSafeInteger(parsedCreatedAt) &&
      Number.isSafeInteger(parsedRowId) &&
      parsedRowId > 0
    ) {
      anchor = ctx.db
        .prepare(
          `SELECT rowid AS _rowid, created_at
           FROM studio_dispatch_messages
           WHERE created_at = ? AND rowid = ? LIMIT 1`,
        )
        .get(parsedCreatedAt, parsedRowId) as
        | { _rowid: number; created_at: number }
        | undefined;
    }
  } else {
    anchor = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, created_at FROM studio_dispatch_messages WHERE id = ? LIMIT 1`,
      )
      .get(cursor) as { _rowid: number; created_at: number } | undefined;
  }
  if (!anchor) {
    throw new ServiceError(`Invalid pagination cursor '${cursor}'`, 400, "INVALID_CURSOR");
  }
  return anchor;
}

export function getOverview(
  ctx: DispatcherContext,
  allowedProjectIds: Set<string> | null = null,
): DispatchOverview {
  reconcileStaleDecisionCards(ctx.db);
  reconcileGlobalDecisionCards(ctx.db);
  ensureGlobalThreadRow(ctx.db);
  const settings = getSettings(ctx);
  const allProjects = ctx.projectService.listProjects().filter((project) => {
    if (!allowedProjectIds) return true;
    return allowedProjectIds.has(project.id);
  });

  const items: DispatchProjectOverviewItem[] = [];
  const pendingDecisions: PendingDecisionItem[] = [];

  for (const project of allProjects) {
    const thread = ensureThread(ctx, project.id);
    const jobRows = ctx.db
      .prepare(
        `SELECT j.id, j.status AS job_status, j.last_error,
                t.status AS ticket_status, t.execution_phase, t.error_category, t.retained_reason
         FROM orca_worker_jobs j
         LEFT JOIN scheduling_tickets t ON t.id = j.id
         WHERE j.project_id = ? AND j.archived_at IS NULL`,
      )
      .all(project.id) as Array<{
      id: string;
      job_status: string;
      last_error: string | null;
      ticket_status: string | null;
      execution_phase: string | null;
      error_category: string | null;
      retained_reason: string | null;
    }>;
    const jobPhases = jobRows.map((jr) => {
      const recovery = ctx.schedulingOrchestrator.state.recoveryTracker.get(jr.id);
      const telemetry = ctx.schedulingOrchestrator.telemetryTracker.getTelemetry(jr.id);
      const liveActivity = ctx.schedulingOrchestrator.getWorkerLiveActivity(jr.id);
      return deriveExecutionPhaseFromLegacy({
        telemetry,
        telemetryPhase: jr.execution_phase,
        ticketStatus: jr.ticket_status,
        jobStatus: jr.job_status,
        recoveryState: recovery?.state ?? null,
        retainedReason: jr.retained_reason,
        lastError: jr.last_error,
        liveActivity,
        errorCategory: jr.error_category,
      });
    });
    const buckets = countExecutionBuckets(jobPhases);
    const metaCounts = ctx.db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM dispatch_messages WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision') AS pending_decisions,
          (SELECT COUNT(*) FROM task_reports WHERE project_id = ?) AS report_count`,
      )
      .get(project.id, project.id) as {
      pending_decisions: number;
      report_count: number;
    };

    let computedStatus: DispatchThreadStatus = thread.status;
    if (metaCounts.pending_decisions > 0 || buckets.waitingApproval > 0 || buckets.waitingAuth > 0) {
      computedStatus = "needs_you";
    } else if (buckets.running > 0 && computedStatus === "idle") {
      computedStatus = "working";
    } else if (buckets.running === 0 && computedStatus === "working" && buckets.queued + buckets.retrying > 0) {
      computedStatus = "idle";
    }

    items.push({
      projectId: project.id,
      projectName: project.name,
      slug: project.slug,
      engineType: project.engineType,
      status: computedStatus,
      activeWorkersCount: buckets.running,
      totalJobsCount: buckets.total,
      doneJobsCount: buckets.completed,
      pendingDecisionCount: metaCounts.pending_decisions,
      runningCount: buckets.running,
      queuedCount: buckets.queued + buckets.retrying,
      attentionCount: Math.max(metaCounts.pending_decisions, buckets.attention),
      reportCount: metaCounts.report_count,
      activeGoal: thread.activeGoal,
      latestDigest: thread.latestDigest,
      repoPath: thread.orcaRepoPath,
      dispatcherAgent: thread.dispatcherAgent || settings.dispatcherAgent,
      dispatcherModel: thread.dispatcherModel ?? settings.dispatcherModel,
      updatedAt: thread.updatedAt,
    });

    const decisionRows = ctx.db
      .prepare(
        `SELECT * FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
         ORDER BY created_at DESC`,
      )
      .all(project.id) as DispatchMessageRow[];

    for (const row of decisionRows) {
      const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
      const rawOpts = Array.isArray(payload.options) ? payload.options : [];
      const isMerge = payload.mergeQueueDecision === true;
      pendingDecisions.push({
        messageId: row.id,
        projectId: project.id,
        projectName: project.name,
        scope: "project",
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : "需要你的确认",
        question:
          typeof payload.question === "string" && payload.question.trim()
            ? payload.question.trim()
            : row.content_md,
        options: rawOpts
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
          .map((o, idx) => ({
            id: typeof o.id === "string" ? o.id : `opt_${idx + 1}`,
            label: typeof o.label === "string" ? o.label : `选项 ${idx + 1}`,
            description:
              typeof o.description === "string" ? o.description : undefined,
          })),
        ...(isMerge
          ? {
              mergeQueueDecision: true,
              conflictingFiles: Array.isArray(payload.conflictingFiles)
                ? payload.conflictingFiles.filter(
                    (f): f is string => typeof f === "string",
                  )
                : undefined,
              worktreePath:
                typeof payload.worktreePath === "string"
                  ? payload.worktreePath
                  : null,
              mergeConflictBrief: isMergeConflictBrief(payload.mergeConflictBrief)
                ? payload.mergeConflictBrief
                : undefined,
            }
          : {}),
        createdAt: row.created_at,
      });
    }
  }

  // Standalone global coordinator decision cards (e.g. project disambiguation)
  const standaloneGlobalDecisions = ctx.db
    .prepare(
      `SELECT id, content_md, payload_json, created_at
       FROM studio_dispatch_messages
       WHERE kind = 'decision_card' AND status = 'pending_decision'
         AND linked_project_message_id IS NULL
       ORDER BY created_at DESC`,
    )
    .all() as Array<{
    id: string;
    content_md: string;
    payload_json: string;
    created_at: number;
  }>;

  for (const row of standaloneGlobalDecisions) {
    const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
    const rawOpts = Array.isArray(payload.options) ? payload.options : [];
    const isMerge = payload.mergeQueueDecision === true;
    pendingDecisions.push({
      messageId: row.id,
      projectId: STUDIO_GLOBAL_SCOPE_ID,
      projectName: "工作室通用",
      scope: "global",
      title:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : "通用调度需要你的确认",
      question:
        typeof payload.question === "string" && payload.question.trim()
          ? payload.question.trim()
          : row.content_md,
      options: rawOpts
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
        .map((o, idx) => ({
          id: typeof o.id === "string" ? o.id : `opt_${idx + 1}`,
          label: typeof o.label === "string" ? o.label : `选项 ${idx + 1}`,
          description:
            typeof o.description === "string" ? o.description : undefined,
        })),
      ...(isMerge
        ? {
            mergeQueueDecision: true,
            conflictingFiles: Array.isArray(payload.conflictingFiles)
              ? payload.conflictingFiles.filter(
                  (f): f is string => typeof f === "string",
                )
              : undefined,
            worktreePath:
              typeof payload.worktreePath === "string"
                ? payload.worktreePath
                : null,
            mergeConflictBrief: isMergeConflictBrief(payload.mergeConflictBrief)
              ? payload.mergeConflictBrief
              : undefined,
          }
        : {}),
      createdAt: row.created_at,
    });
  }

  items.sort((a, b) => {
    const rank = (s: DispatchThreadStatus): number =>
      s === "needs_you" ? 0 : s === "working" || s === "planning" ? 1 : s === "new_outcome" ? 2 : 3;
    const diff = rank(a.status) - rank(b.status);
    return diff !== 0 ? diff : b.updatedAt - a.updatedAt;
  });

  pendingDecisions.sort((a, b) => b.createdAt - a.createdAt);

  const pendingEvolutions = ctx.evolutionService
    .listProposals({ status: "draft" })
    .filter((p) => !allowedProjectIds || !p.projectId || allowedProjectIds.has(p.projectId));

  const globalRow = ctx.db
    .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
    .get() as {
    status: StudioGlobalThreadStatus;
    active_goal: string;
    latest_digest: string;
    updated_at: number;
  };
  const globalPendingCount = (
    ctx.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM studio_dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .get() as { cnt: number }
  ).cnt;

  return {
    projects: items,
    pendingDecisions,
    pendingEvolutionCount: pendingEvolutions.length,
    pendingEvolutions,
    globalThread: {
      status: globalRow.status,
      activeGoal: globalRow.active_goal,
      latestDigest: globalRow.latest_digest,
      pendingDecisionCount: globalPendingCount,
      updatedAt: globalRow.updated_at,
    },
  };
}

export function getGlobalBoard(
  ctx: DispatcherContext,
  allowedProjectIds: Set<string> | null,
  query?: Partial<StudioGlobalBoardQuery>,
  actorMemberId?: string | null,
): StudioGlobalBoardResponse {
  return ctx.globalBoardService.getGlobalBoard(allowedProjectIds, query, actorMemberId);
}

export function getGlobalThreadState(
  ctx: DispatcherContext,
  allowedProjectIds: Set<string> | null,
  options?: { messageLimit?: number },
): StudioGlobalDispatchState {
  reconcileStaleDecisionCards(ctx.db);
  reconcileGlobalDecisionCards(ctx.db);
  ctx.schedulingOrchestrator.syncGlobalThreadState();
  const thread = ensureGlobalThread(ctx);
  const totalCount = (
    ctx.db
      .prepare("SELECT COUNT(*) AS count FROM studio_dispatch_messages")
      .get() as { count: number }
  ).count;

  let messageRows: GlobalMsgRowWithRowId[];
  let hasMoreOlder = false;
  if (options?.messageLimit !== undefined) {
    const limit = options.messageLimit;
    const descRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(limit + 1) as GlobalMsgRowWithRowId[];
    hasMoreOlder = descRows.length > limit;
    messageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    messageRows.reverse();
  } else {
    messageRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all() as GlobalMsgRowWithRowId[];
  }

  const messages = filterGlobalMessagesByAccess(
    messageRows.map((r) => mapGlobalMessageRow(r)),
    allowedProjectIds,
  );
  const pendingDecisionIds = (
    ctx.db
      .prepare(
        `SELECT id FROM studio_dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'
         ORDER BY created_at DESC`,
      )
      .all() as Array<{ id: string }>
  ).map((r) => r.id);

  return {
    thread,
    messages,
    messagePagination: {
      totalCount,
      hasMoreOlder,
      hasMoreNewer: false,
      oldestCursor:
        messageRows.length > 0 ? formatDispatchCursor(messageRows[0]!) : null,
      newestCursor:
        messageRows.length > 0
          ? formatDispatchCursor(messageRows[messageRows.length - 1]!)
          : null,
    },
    userMessageOutline: getGlobalUserMessageOutline(ctx),
    pendingDecisionIds,
  };
}

export function listGlobalDispatchMessages(
  ctx: DispatcherContext,
  allowedProjectIds: Set<string> | null,
  options: {
    limit?: number;
    beforeCursor?: string;
    afterCursor?: string;
    aroundMessageId?: string;
  } = {},
): StudioGlobalDispatchMessagesPage {
  reconcileStaleDecisionCards(ctx.db);
  reconcileGlobalDecisionCards(ctx.db);
  ensureGlobalThreadRow(ctx.db);
  const limit = options.limit ?? 30;
  const totalCount = (
    ctx.db
      .prepare("SELECT COUNT(*) AS count FROM studio_dispatch_messages")
      .get() as { count: number }
  ).count;

  if (options.aroundMessageId !== undefined) {
    const targetRow = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages WHERE id = ? LIMIT 1`,
      )
      .get(options.aroundMessageId) as GlobalMsgRowWithRowId | undefined;
    if (!targetRow) {
      return {
        messages: [],
        targetFound: false,
        pagination: {
          totalCount,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
      };
    }
    const beforeLimit = Math.floor((limit - 1) / 2);
    const beforeDesc =
      beforeLimit > 0
        ? (ctx.db
            .prepare(
              `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
               WHERE created_at < ? OR (created_at = ? AND rowid < ?)
               ORDER BY created_at DESC, rowid DESC LIMIT ?`,
            )
            .all(
              targetRow.created_at,
              targetRow.created_at,
              targetRow._rowid,
              beforeLimit + 1,
            ) as GlobalMsgRowWithRowId[])
        : [];
    const hasMoreOlder = beforeDesc.length > beforeLimit;
    const beforeSlice = hasMoreOlder
      ? beforeDesc.slice(0, beforeLimit)
      : beforeDesc;
    const afterLimit = Math.max(0, limit - 1 - beforeSlice.length);
    const afterAsc =
      afterLimit > 0
        ? (ctx.db
            .prepare(
              `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
               WHERE created_at > ? OR (created_at = ? AND rowid > ?)
               ORDER BY created_at ASC, rowid ASC LIMIT ?`,
            )
            .all(
              targetRow.created_at,
              targetRow.created_at,
              targetRow._rowid,
              afterLimit + 1,
            ) as GlobalMsgRowWithRowId[])
        : [];
    const hasMoreNewer = afterAsc.length > afterLimit;
    const afterSlice = hasMoreNewer
      ? afterAsc.slice(0, afterLimit)
      : afterAsc;
    beforeSlice.reverse();
    const windowRows = [...beforeSlice, targetRow, ...afterSlice];
    return {
      messages: filterGlobalMessagesByAccess(
        windowRows.map((r) => mapGlobalMessageRow(r)),
        allowedProjectIds,
      ),
      targetFound: true,
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer,
        oldestCursor:
          windowRows.length > 0 ? formatDispatchCursor(windowRows[0]!) : null,
        newestCursor:
          windowRows.length > 0
            ? formatDispatchCursor(windowRows[windowRows.length - 1]!)
            : null,
      },
    };
  }

  if (options.beforeCursor !== undefined) {
    const anchor = resolveGlobalMessageAnchor(ctx, options.beforeCursor);
    const descRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
         WHERE created_at < ? OR (created_at = ? AND rowid < ?)
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as GlobalMsgRowWithRowId[];
    const hasMoreOlder = descRows.length > limit;
    const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    pageRows.reverse();
    return {
      messages: filterGlobalMessagesByAccess(
        pageRows.map((r) => mapGlobalMessageRow(r)),
        allowedProjectIds,
      ),
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer: true,
        oldestCursor:
          pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor:
          pageRows.length > 0
            ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
            : null,
      },
    };
  }

  if (options.afterCursor !== undefined) {
    const anchor = resolveGlobalMessageAnchor(ctx, options.afterCursor);
    const ascRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
         WHERE created_at > ? OR (created_at = ? AND rowid > ?)
         ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      )
      .all(anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as GlobalMsgRowWithRowId[];
    const hasMoreNewer = ascRows.length > limit;
    const pageRows = hasMoreNewer ? ascRows.slice(0, limit) : ascRows;
    return {
      messages: filterGlobalMessagesByAccess(
        pageRows.map((r) => mapGlobalMessageRow(r)),
        allowedProjectIds,
      ),
      pagination: {
        totalCount,
        hasMoreOlder: true,
        hasMoreNewer,
        oldestCursor:
          pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor:
          pageRows.length > 0
            ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
            : null,
      },
    };
  }

  const descRows = ctx.db
    .prepare(
      `SELECT rowid AS _rowid, * FROM studio_dispatch_messages
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(limit + 1) as GlobalMsgRowWithRowId[];
  const hasMoreOlder = descRows.length > limit;
  const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
  pageRows.reverse();
  return {
    messages: filterGlobalMessagesByAccess(
      pageRows.map((r) => mapGlobalMessageRow(r)),
      allowedProjectIds,
    ),
    pagination: {
      totalCount,
      hasMoreOlder,
      hasMoreNewer: false,
      oldestCursor:
        pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
      newestCursor:
        pageRows.length > 0
          ? formatDispatchCursor(pageRows[pageRows.length - 1]!)
          : null,
    },
  };
}

export async function saveGlobalDispatchImageAttachment(
  ctx: DispatcherContext,
  params: {
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  },
): Promise<DispatchAttachment> {
  return ctx.schedulingOrchestrator.attachments.saveGlobalImageStream(params);
}

export function getGlobalDispatchAttachmentFile(
  ctx: DispatcherContext,
  attachmentId: string,
): {
  attachment: DispatchAttachment;
  absPath: string;
} {
  return ctx.schedulingOrchestrator.attachments.getGlobalAttachmentFile(
    attachmentId,
  );
}

export function sendGlobalUserMessage(
  ctx: DispatcherContext,
  params: {
    text: string;
    targetProjectIds?: string[];
    attachmentIds?: string[];
    quotes?: ChatQuote[];
    authorUserId?: string | null;
    canManageProjects?: boolean;
    allowedProjectIds: Set<string> | null;
  },
): {
  userMessage: StudioGlobalDispatchMessage;
  thread: StudioGlobalDispatchThread;
} {
  const res = ctx.schedulingOrchestrator.sendGlobalUserMessage(params);
  return {
    userMessage: res.userMessage as unknown as StudioGlobalDispatchMessage,
    thread: ensureGlobalThread(ctx),
  };
}

export async function resolveGlobalDecision(
  ctx: DispatcherContext,
  messageId: string,
  choiceOrInput:
    | string
    | {
        choice?: string;
        freeText?: string;
        customNote?: string;
      },
  customNote?: string,
  allowedProjectIds: Set<string> | null = null,
  context?: {
    authorUserId?: string | null;
    canManageProjects?: boolean;
  },
): Promise<{
  message: StudioGlobalDispatchMessage;
  thread: StudioGlobalDispatchThread;
}> {
  await ctx.schedulingOrchestrator.resolveGlobalDecision(
    messageId,
    choiceOrInput,
    customNote,
    allowedProjectIds,
    context,
  );
  const updated = ctx.db
    .prepare("SELECT * FROM studio_dispatch_messages WHERE id = ?")
    .get(messageId) as GlobalMsgRow;
  return {
    message: mapGlobalMessageRow(updated),
    thread: ensureGlobalThread(ctx),
  };
}
