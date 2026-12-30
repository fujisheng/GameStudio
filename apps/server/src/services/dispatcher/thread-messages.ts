import fs from "node:fs";
import path from "node:path";
import {
  ProjectDecisionsResponseSchema,
  WorkItemNeedsYouOptionSchema,
  hasSendableChatQuoteContent,
  type ChatInteractionMode,
  type ChatQuote,
  type DispatchAttachment,
  type IntentLane,
  type ProjectDecisionsResponse,
  type ProjectExecutionTrace,
  type WorkItemNeedsYouOption,
} from "@gamestudio/protocol";
import type { OrgDecisionActor, OrgMessageAuthor } from "../../org/org-hooks.js";
import type { OrgGraphService } from "../../org/org-graph-service.js";
import type { WorkItemService } from "../../org/work-item-service.js";
import { reconcileStaleDecisionCards } from "../../scheduling/decision-card-lifecycle.js";
import { reconcileGlobalDecisionCards } from "../../scheduling/global-dispatch-helpers.js";
import { deriveLogicalJobMetrics } from "../../scheduling/worker-session-consolidation.js";
import type { BlockerService } from "../blocker-service.js";
import { formatDispatchAttachmentSummary } from "../dispatch-attachment-service.js";
import {
  buildProjectExecutionTrace,
  resolveCoordinatorRuntime,
} from "../execution-trace-service.js";
import type { GateService } from "../gate-service.js";
import { parseJson, ServiceError } from "../json-helpers.js";
import {
  resolveProjectWorkspaceRoot,
  scanProjectKnowledge,
  type KnowledgeItemRef,
} from "../project-knowledge-service.js";
import { getLatestCompaction } from "../project-ledger-service.js";
import { getProjectMetrics } from "../routing-and-skills-service.js";
import {
  enrichJobWithTicketFidelity,
  formatDispatchCursor,
  formatOutlinePreview,
  mapJobRow,
  mapMessageRow,
  mapThreadRow,
} from "./mappers.js";
import { enrichProjectThread, ensureThread } from "./project-workspace.js";
import { getSettings } from "./settings-catalog.js";
import type {
  DispatcherContext,
  DispatchMessage,
  DispatchMessagePagination,
  DispatchMessageRow,
  DispatchMessageRowWithRowId,
  DispatchMessagesPage,
  DispatchOutlineItem,
  OrcaWorkerJob,
  ProjectDispatchState,
  ProjectDispatchThread,
  StudioSettings,
  WorkerJobRow,
} from "./types.js";

function getUserMessageOutline(
  ctx: DispatcherContext,
  projectId: string,
): DispatchOutlineItem[] {
  const rows = ctx.db
    .prepare(
      `SELECT id, content_md, payload_json, created_at
       FROM dispatch_messages
       WHERE project_id = ? AND role = 'user'
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(projectId) as Array<{
    id: string;
    content_md: string;
    payload_json: string;
    created_at: number;
  }>;

  return rows.map((row, index) => {
    const cleanedContent = row.content_md.trim();
    let previewSource = cleanedContent;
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

function resolveDispatchMessageAnchor(
  ctx: DispatcherContext,
  projectId: string,
  cursor: string,
): { _rowid: number; created_at: number } {
  let anchor: { _rowid: number; created_at: number } | undefined;
  const cursorMatch = /^(-?\d+):(\d+)$/.exec(cursor);
  if (cursorMatch) {
    const parsedCreatedAt = Number(cursorMatch[1]);
    const parsedRowId = Number(cursorMatch[2]);
    if (Number.isSafeInteger(parsedCreatedAt) && Number.isSafeInteger(parsedRowId) && parsedRowId > 0) {
      anchor = ctx.db
        .prepare(
          `SELECT rowid AS _rowid, created_at
           FROM dispatch_messages
           WHERE project_id = ? AND created_at = ? AND rowid = ?
           LIMIT 1`,
        )
        .get(projectId, parsedCreatedAt, parsedRowId) as
        | { _rowid: number; created_at: number }
        | undefined;
    }
  } else {
    anchor = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, created_at
         FROM dispatch_messages
         WHERE id = ? AND project_id = ?
         LIMIT 1`,
      )
      .get(cursor, projectId) as { _rowid: number; created_at: number } | undefined;
  }

  if (!anchor) {
    throw new ServiceError(`Invalid pagination cursor '${cursor}'`, 400, "INVALID_CURSOR");
  }
  return anchor;
}

export function hydrateMessages(
  ctx: DispatcherContext,
  projectId: string,
  messages: DispatchMessage[],
  preloaded?: {
    jobs?: OrcaWorkerJob[];
    thread?: ProjectDispatchThread;
    settings?: StudioSettings;
  },
): DispatchMessage[] {
  // Batch-hydrate author & decision resolver display names without N+1 queries
  const memberIds = new Set<string>();
  const userIds = new Set<string>();
  for (const msg of messages) {
    if (msg.authorMemberId) memberIds.add(msg.authorMemberId);
    if (msg.resolvedByMemberId) memberIds.add(msg.resolvedByMemberId);
    if (msg.authorUserId) userIds.add(msg.authorUserId);
    if (msg.resolvedByUserId) userIds.add(msg.resolvedByUserId);
  }
  const memberSummaryMap = new Map<string, { displayName: string; kind: string }>();
  if (memberIds.size > 0) {
    const ids = Array.from(memberIds);
    const placeholders = ids.map(() => "?").join(", ");
    const rows = ctx.db
      .prepare(`SELECT id, display_name, kind FROM members WHERE id IN (${placeholders})`)
      .all(...ids) as Array<{ id: string; display_name: string; kind: string }>;
    for (const r of rows) {
      memberSummaryMap.set(r.id, { displayName: r.display_name, kind: r.kind });
    }
  }
  const userDisplayMap = new Map<string, string>();
  if (userIds.size > 0) {
    const ids = Array.from(userIds);
    const placeholders = ids.map(() => "?").join(", ");
    const rows = ctx.db
      .prepare(`SELECT id, display_name, username FROM users WHERE id IN (${placeholders})`)
      .all(...ids) as Array<{ id: string; display_name: string; username: string }>;
    for (const r of rows) {
      userDisplayMap.set(r.id, r.display_name?.trim() || r.username);
    }
  }
  const withAuthors = messages.map((msg) => {
    const authorMember = msg.authorMemberId ? memberSummaryMap.get(msg.authorMemberId) : undefined;
    const resolverMember = msg.resolvedByMemberId
      ? memberSummaryMap.get(msg.resolvedByMemberId)
      : undefined;
    const authorDisplayName =
      authorMember?.displayName ??
      (msg.authorUserId ? userDisplayMap.get(msg.authorUserId) : undefined) ??
      null;
    const resolvedByDisplayName =
      resolverMember?.displayName ??
      (msg.resolvedByUserId ? userDisplayMap.get(msg.resolvedByUserId) : undefined) ??
      null;
    if (!authorDisplayName && !resolvedByDisplayName && !authorMember) {
      return msg;
    }
    return {
      ...msg,
      authorDisplayName,
      authorKind: authorMember?.kind ?? (msg.authorUserId ? "human" : null),
      resolvedByDisplayName,
    };
  });

  if (!withAuthors.some((m) => m.kind === "progress_capsule")) {
    return withAuthors;
  }
  const thread = preloaded?.thread ?? ensureThread(ctx, projectId);
  const settings = preloaded?.settings ?? getSettings(ctx);
  const coordRuntime = resolveCoordinatorRuntime(thread, settings);
  const jobs =
    preloaded?.jobs ??
    (
      ctx.db
        .prepare("SELECT * FROM orca_worker_jobs WHERE project_id = ? ORDER BY created_at ASC")
        .all(projectId) as WorkerJobRow[]
    ).map(mapJobRow);
  const jobById = new Map(jobs.map((j) => [j.id, j]));

  return withAuthors.map((msg) => {
    if (msg.kind !== "progress_capsule") return msg;
    const payload = { ...msg.payload };
    payload.dispatcherAgent =
      typeof payload.dispatcherAgent === "string" && payload.dispatcherAgent.trim()
        ? payload.dispatcherAgent.trim()
        : coordRuntime.agentId;
    payload.dispatcherModel =
      typeof payload.dispatcherModel === "string" && payload.dispatcherModel.trim()
        ? payload.dispatcherModel.trim()
        : coordRuntime.modelId ?? null;
    payload.dispatcherModelLabel =
      typeof payload.dispatcherModelLabel === "string" && payload.dispatcherModelLabel.trim()
        ? payload.dispatcherModelLabel.trim()
        : (typeof payload.dispatcherModel === "string" ? payload.dispatcherModel : "") ||
          coordRuntime.effectiveModelLabel;

    const batchJobs = jobs.filter((j) => j.dispatchMessageId === msg.id);
    const rawPayloadJobs = Array.isArray(payload.jobs)
      ? (payload.jobs as Array<Record<string, unknown>>)
      : [];
    if (rawPayloadJobs.length > 0) {
      payload.jobs = rawPayloadJobs.map((pj) => {
        const jobId = typeof pj.id === "string" ? pj.id : "";
        const live = jobId ? jobById.get(jobId) : undefined;
        if (!live) {
          return {
            ...pj,
            agentId:
              typeof pj.agentId === "string" && pj.agentId
                ? pj.agentId
                : settings.workerAgent || "antigravity",
            effectiveModelLabel:
              typeof pj.effectiveModelLabel === "string" && pj.effectiveModelLabel
                ? pj.effectiveModelLabel
                : typeof pj.modelId === "string" && pj.modelId
                  ? pj.modelId
                  : "默认模型",
          };
        }
        return {
          ...pj,
          status: live.status,
          attemptNo: live.attemptNo,
          agentId: live.agentId,
          modelId: live.modelId,
          effectiveModelLabel: live.effectiveModelLabel ?? "默认模型",
          modelTier: live.modelTier ?? "t2",
          modelSource: live.modelSource ?? "executor_default",
          worktreeMode: live.worktreeMode,
          dependsOnJobIds: live.dependsOnJobIds,
        };
      });
    } else if (batchJobs.length > 0) {
      payload.jobs = batchJobs.map((live) => ({
        id: live.id,
        taskTitle: live.taskTitle,
        roleLabel: live.roleLabel,
        status: live.status,
        attemptNo: live.attemptNo,
        agentId: live.agentId,
        modelId: live.modelId,
        effectiveModelLabel: live.effectiveModelLabel ?? "默认模型",
        modelTier: live.modelTier ?? "t2",
        modelSource: live.modelSource ?? "executor_default",
        worktreeMode: live.worktreeMode,
        dependsOnJobIds: live.dependsOnJobIds,
      }));
    }
    return { ...msg, payload };
  });
}

async function readProjectScreenshotsAsync(
  projectId: string,
  starterDir: string,
): Promise<Array<{ name: string; url: string }> | undefined> {
  if (!starterDir) return undefined;
  try {
    const shotsDir = path.join(starterDir, "docs", "screenshots");
    const stat = await fs.promises.stat(shotsDir);
    if (!stat.isDirectory()) return undefined;
    const entries = await fs.promises.readdir(shotsDir);
    const files = entries
      .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
      .sort()
      .slice(0, 20);
    if (files.length === 0) return undefined;
    return files.map((fileName) => ({
      name: fileName,
      url: `/sandbox/projects/${encodeURIComponent(projectId)}/preview/docs/screenshots/${encodeURIComponent(fileName)}`,
    }));
  } catch {
    return undefined;
  }
}

function buildThreadStateBase(
  ctx: DispatcherContext,
  projectId: string,
  options?: { messageLimit?: number },
): {
  state: ProjectDispatchState;
  starterDir: string;
} {
  reconcileStaleDecisionCards(ctx.db, projectId);
  ctx.schedulingOrchestrator.scheduleProjectExternalMergeReconcile(projectId);
  const thread = ensureThread(ctx, projectId);
  const totalCount = (
    ctx.db
      .prepare("SELECT COUNT(*) AS count FROM dispatch_messages WHERE project_id = ?")
      .get(projectId) as { count: number }
  ).count;

  let messageRows: DispatchMessageRowWithRowId[];
  let hasMoreOlder = false;
  if (options?.messageLimit !== undefined) {
    const limit = options.messageLimit;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new ServiceError("messageLimit must be an integer between 1 and 200", 400, "INVALID_LIMIT");
    }
    const descRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, *
         FROM dispatch_messages
         WHERE project_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(projectId, limit + 1) as DispatchMessageRowWithRowId[];
    hasMoreOlder = descRows.length > limit;
    messageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    messageRows.reverse();
  } else {
    messageRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, *
         FROM dispatch_messages
         WHERE project_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(projectId) as DispatchMessageRowWithRowId[];
  }

  const messages = messageRows.map(mapMessageRow);
  const messagePagination: DispatchMessagePagination = {
    totalCount,
    hasMoreOlder,
    hasMoreNewer: false,
    oldestCursor: messageRows.length > 0 ? formatDispatchCursor(messageRows[0]!) : null,
    newestCursor:
      messageRows.length > 0 ? formatDispatchCursor(messageRows[messageRows.length - 1]!) : null,
  };
  const userMessageOutline = getUserMessageOutline(ctx, projectId);

  const jobs = (
    ctx.db
      .prepare(
        "SELECT * FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL ORDER BY created_at ASC",
      )
      .all(projectId) as WorkerJobRow[]
  ).map(mapJobRow);

  const archivedJobsCount = (
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS count FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NOT NULL",
      )
      .get(projectId) as { count: number }
  ).count;

  const archivedDagTasksCount = (
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS count FROM tasks WHERE project_id = ? AND archived_at IS NOT NULL",
      )
      .get(projectId) as { count: number }
  ).count;

  const skills = ctx.skillService.listSkillsForProject(projectId);
  const project = ctx.projectService.getProjectById(projectId);
  const settings = getSettings(ctx);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  const linked = new Map<
    string,
    { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
  >();
  const listing = scanProjectKnowledge(projectId, workspaceRoot, jobs, {
    outLinked: linked,
  });
  const preloadedTickets = ctx.schedulingOrchestrator.engine.listTickets(projectId);
  const ticketById = new Map(preloadedTickets.map((t) => [t.id, t]));
  const enrichedJobs: OrcaWorkerJob[] = jobs.map((job) => {
    const refs = linked.get(job.id);
    const workerSessions = ctx.schedulingOrchestrator.getWorkerSessionSummaries(
      job.id,
    );
    const activeWorkersCount = workerSessions.filter((w) => w.isActive).length;
    const liveActivity = ctx.schedulingOrchestrator.getWorkerLiveActivity(
      job.id,
    );
    const logicalMetrics = deriveLogicalJobMetrics(job, workerSessions);
    return enrichJobWithTicketFidelity(
      ctx,
      {
        ...job,
        ...logicalMetrics,
        ...(refs
          ? { deliverables: refs.deliverables, referencedDocs: refs.referencedDocs }
          : {}),
        liveActivity,
        activeWorkersCount,
        workerSessions,
      },
      ticketById.get(job.id) ?? null,
    );
  });

  const latestCompaction = getLatestCompaction(ctx.db, projectId);
  const compactionsCount = Math.min(
    20,
    (
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS count FROM dispatch_compactions WHERE project_id = ?",
        )
        .get(projectId) as { count: number }
    ).count,
  );
  const pendingEvolutionsCount = (
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS count FROM evolution_proposals WHERE project_id = ? AND status = 'draft'",
      )
      .get(projectId) as { count: number }
  ).count;
  const metrics = getProjectMetrics(ctx.db, projectId, settings.dailyBudgetUsd);

  const starterDir =
    typeof project?.settings?.starterWebDir === "string"
      ? project.settings.starterWebDir.trim()
      : "";

  const enrichedThread = enrichProjectThread(ctx, thread, settings);
  const hydratedMessages = hydrateMessages(ctx, projectId, messages, {
    jobs: enrichedJobs,
    thread: enrichedThread,
    settings,
  });
  const pendingDecisionIds = (
    ctx.db
      .prepare(
        `SELECT id FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
         ORDER BY created_at DESC`,
      )
      .all(projectId) as Array<{ id: string }>
  ).map((r) => r.id);

  return {
    state: {
      thread: enrichedThread,
      messages: hydratedMessages,
      jobs: enrichedJobs,
      archivedJobsCount,
      archivedDagTasksCount,
      skills,
      knowledgeCount: listing.items.length,
      compactionsCount,
      latestCompaction,
      pendingEvolutionsCount,
      metrics,
      messagePagination,
      userMessageOutline,
      pendingDecisionIds,
    },
    starterDir,
  };
}

export function getThreadState(
  ctx: DispatcherContext,
  projectId: string,
  options?: { messageLimit?: number },
): ProjectDispatchState {
  return buildThreadStateBase(ctx, projectId, options).state;
}

export async function getThreadStateAsync(
  ctx: DispatcherContext,
  projectId: string,
  options?: { messageLimit?: number },
): Promise<ProjectDispatchState> {
  const { state, starterDir } = buildThreadStateBase(ctx, projectId, options);
  const screenshots = await readProjectScreenshotsAsync(projectId, starterDir);
  return screenshots ? { ...state, screenshots } : state;
}

export function listDispatchMessages(
  ctx: DispatcherContext,
  projectId: string,
  options: {
    limit?: number;
    beforeCursor?: string;
    afterCursor?: string;
    aroundMessageId?: string;
  } = {},
): DispatchMessagesPage {
  reconcileStaleDecisionCards(ctx.db, projectId);
  ensureThread(ctx, projectId);
  const limit = options.limit ?? 30;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ServiceError("limit must be an integer between 1 and 100", 400, "INVALID_LIMIT");
  }

  const activeModes = [options.beforeCursor, options.afterCursor, options.aroundMessageId].filter(
    (v) => v !== undefined,
  );
  if (activeModes.length > 1) {
    throw new ServiceError(
      "beforeCursor, afterCursor, and aroundMessageId are mutually exclusive",
      400,
      "INVALID_QUERY",
    );
  }

  const totalCount = (
    ctx.db
      .prepare("SELECT COUNT(*) AS count FROM dispatch_messages WHERE project_id = ?")
      .get(projectId) as { count: number }
  ).count;

  if (options.aroundMessageId !== undefined) {
    const targetRow = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM dispatch_messages WHERE id = ? AND project_id = ? LIMIT 1`,
      )
      .get(options.aroundMessageId, projectId) as DispatchMessageRowWithRowId | undefined;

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
    let beforeDesc =
      beforeLimit > 0
        ? (ctx.db
            .prepare(
              `SELECT rowid AS _rowid, * FROM dispatch_messages
               WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
               ORDER BY created_at DESC, rowid DESC LIMIT ?`,
            )
            .all(
              projectId,
              targetRow.created_at,
              targetRow.created_at,
              targetRow._rowid,
              beforeLimit + 1,
            ) as DispatchMessageRowWithRowId[])
        : [];
    let hasMoreOlder = beforeDesc.length > beforeLimit;
    let beforeSlice = hasMoreOlder ? beforeDesc.slice(0, beforeLimit) : beforeDesc;

    const afterLimit = Math.max(0, limit - 1 - beforeSlice.length);
    const afterAsc =
      afterLimit > 0
        ? (ctx.db
            .prepare(
              `SELECT rowid AS _rowid, * FROM dispatch_messages
               WHERE project_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
               ORDER BY created_at ASC, rowid ASC LIMIT ?`,
            )
            .all(
              projectId,
              targetRow.created_at,
              targetRow.created_at,
              targetRow._rowid,
              afterLimit + 1,
            ) as DispatchMessageRowWithRowId[])
        : [];
    const hasMoreNewer = afterAsc.length > afterLimit;
    const afterSlice = hasMoreNewer ? afterAsc.slice(0, afterLimit) : afterAsc;

    if (!hasMoreNewer && hasMoreOlder && beforeSlice.length + 1 + afterSlice.length < limit) {
      const toppedBeforeLimit = Math.max(0, limit - 1 - afterSlice.length);
      beforeDesc = ctx.db
        .prepare(
          `SELECT rowid AS _rowid, * FROM dispatch_messages
           WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(
          projectId,
          targetRow.created_at,
          targetRow.created_at,
          targetRow._rowid,
          toppedBeforeLimit + 1,
        ) as DispatchMessageRowWithRowId[];
      hasMoreOlder = beforeDesc.length > toppedBeforeLimit;
      beforeSlice = hasMoreOlder ? beforeDesc.slice(0, toppedBeforeLimit) : beforeDesc;
    }

    beforeSlice.reverse();
    const windowRows = [...beforeSlice, targetRow, ...afterSlice];
    return {
      messages: hydrateMessages(ctx, projectId, windowRows.map(mapMessageRow)),
      targetFound: true,
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer,
        oldestCursor: windowRows.length > 0 ? formatDispatchCursor(windowRows[0]!) : null,
        newestCursor:
          windowRows.length > 0 ? formatDispatchCursor(windowRows[windowRows.length - 1]!) : null,
      },
    };
  }

  if (options.beforeCursor !== undefined) {
    const anchor = resolveDispatchMessageAnchor(ctx, projectId, options.beforeCursor);
    const descRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM dispatch_messages
         WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND rowid < ?))
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(projectId, anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as DispatchMessageRowWithRowId[];
    const hasMoreOlder = descRows.length > limit;
    const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
    pageRows.reverse();
    return {
      messages: hydrateMessages(ctx, projectId, pageRows.map(mapMessageRow)),
      pagination: {
        totalCount,
        hasMoreOlder,
        hasMoreNewer: true,
        oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
      },
    };
  }

  if (options.afterCursor !== undefined) {
    const anchor = resolveDispatchMessageAnchor(ctx, projectId, options.afterCursor);
    const ascRows = ctx.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM dispatch_messages
         WHERE project_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
         ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      )
      .all(projectId, anchor.created_at, anchor.created_at, anchor._rowid, limit + 1) as DispatchMessageRowWithRowId[];
    const hasMoreNewer = ascRows.length > limit;
    const pageRows = hasMoreNewer ? ascRows.slice(0, limit) : ascRows;
    return {
      messages: hydrateMessages(ctx, projectId, pageRows.map(mapMessageRow)),
      pagination: {
        totalCount,
        hasMoreOlder: true,
        hasMoreNewer,
        oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
        newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
      },
    };
  }

  const descRows = ctx.db
    .prepare(
      `SELECT rowid AS _rowid, * FROM dispatch_messages WHERE project_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(projectId, limit + 1) as DispatchMessageRowWithRowId[];
  const hasMoreOlder = descRows.length > limit;
  const pageRows = hasMoreOlder ? descRows.slice(0, limit) : descRows;
  pageRows.reverse();
  return {
    messages: hydrateMessages(ctx, projectId, pageRows.map(mapMessageRow)),
    pagination: {
      totalCount,
      hasMoreOlder,
      hasMoreNewer: false,
      oldestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[0]!) : null,
      newestCursor: pageRows.length > 0 ? formatDispatchCursor(pageRows[pageRows.length - 1]!) : null,
    },
  };
}

export async function getProjectExecutionTrace(
  ctx: DispatcherContext,
  projectId: string,
  options: {
    capsuleMessageId?: string;
    scope?: "latest" | "all";
    ticketId?: string;
    workItemId?: string;
  } = {},
): Promise<ProjectExecutionTrace> {
  const state = await getThreadStateAsync(ctx, projectId);
  const settings = getSettings(ctx);
  return buildProjectExecutionTrace({
    db: ctx.db,
    projectId,
    thread: state.thread,
    settings,
    messages: state.messages,
    jobs: state.jobs,
    inboxMessages: [],
    capsuleMessageId: options.capsuleMessageId,
    scope: options.scope,
    ticketId: options.ticketId,
    workItemId: options.workItemId,
  });
}

/** 纯只读项目待拍板决策聚合（不包含任何数据库写副作用） */
export function getProjectDecisions(
  ctx: DispatcherContext,
  projectId: string,
  deps: {
    includeLegacyInbox: boolean;
    canManageOrg: boolean;
    workItemService: WorkItemService;
    orgGraphService: OrgGraphService;
    gateService: GateService;
    blockerService: BlockerService;
  },
): ProjectDecisionsResponse {
  const project = ctx.projectService.requireProjectById(projectId);
  const nowMs = Date.now();

  // 1. Work item needs_you decisions
  const wiItems = deps.workItemService.listWorkItems(projectId, {
    status: "needs_you",
    includeArchived: false,
  });
  const linkedDispatchIds = new Set<string>();
  const needsYouItemIds = new Set<string>();
  const workItemDecisions = wiItems.map((wi) => {
    needsYouItemIds.add(wi.id);
    const dmId = wi.needsYouPayload?.dispatchMessageId?.trim();
    if (dmId) linkedDispatchIds.add(dmId);
    return {
      id: wi.id,
      projectId: project.id,
      projectName: project.name,
      projectSlug: project.slug,
      number: wi.number,
      key: `WI-${wi.number}`,
      title: wi.title,
      priority: wi.priority,
      status: "needs_you" as const,
      source: "work_item" as const,
      question: wi.needsYouPayload?.question?.trim() || wi.title,
      summary:
        wi.needsYouPayload?.comment?.trim() ||
        wi.descriptionMd.trim().slice(0, 200) ||
        "",
      options: wi.needsYouPayload?.options ?? [],
      ...(wi.needsYouPayload?.multiSelect !== undefined
        ? { multiSelect: wi.needsYouPayload.multiSelect }
        : {}),
      needsYouMemberId: wi.needsYouMemberId ?? null,
      dispatchMessageId: wi.needsYouPayload?.dispatchMessageId ?? null,
      assignee: wi.assignee
        ? {
            memberId: wi.assignee.id,
            displayName: wi.assignee.displayName,
            kind: wi.assignee.kind,
            avatar: wi.assignee.avatar ?? {},
          }
        : null,
      dueAt: wi.dueAt,
      createdAt: wi.createdAt,
      updatedAt: wi.updatedAt,
    };
  });

  // 2. Dispatch decision cards (deduped by dispatchMessageId AND fallback ticket.item_id)
  const pendingRows = ctx.db
    .prepare(
      `SELECT id, content_md, payload_json, created_at
       FROM dispatch_messages
       WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
       ORDER BY created_at DESC`,
    )
    .all(projectId) as Array<{
    id: string;
    content_md: string;
    payload_json: string;
    created_at: number;
  }>;

  const parsedRows = pendingRows.map((row) => {
    const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
    const workerJobId =
      typeof payload.workerJobId === "string" && payload.workerJobId.trim()
        ? payload.workerJobId.trim()
        : typeof payload.ticketId === "string" && payload.ticketId.trim()
          ? payload.ticketId.trim()
          : null;
    return { row, payload, workerJobId };
  });

  const itemIdByTicket = new Map<string, string>();
  const ticketIds = parsedRows
    .map((r) => r.workerJobId)
    .filter((id): id is string => Boolean(id));
  if (ticketIds.length > 0) {
    const tPh = ticketIds.map(() => "?").join(", ");
    const tRows = ctx.db
      .prepare(
        `SELECT id, item_id FROM scheduling_tickets
         WHERE project_id = ? AND id IN (${tPh}) AND item_id IS NOT NULL`,
      )
      .all(projectId, ...ticketIds) as Array<{ id: string; item_id: string }>;
    for (const tr of tRows) itemIdByTicket.set(tr.id, tr.item_id);
    const lRows = ctx.db
      .prepare(
        `SELECT l.item_id, l.ref FROM work_item_links l
         JOIN work_items w ON w.id = l.item_id
         WHERE w.project_id = ? AND l.kind = 'ticket' AND l.ref IN (${tPh})`,
      )
      .all(projectId, ...ticketIds) as Array<{ item_id: string; ref: string }>;
    for (const lr of lRows) {
      if (!itemIdByTicket.has(lr.ref)) itemIdByTicket.set(lr.ref, lr.item_id);
    }
  }

  const dispatchDecisions = parsedRows
    .filter(({ row, workerJobId }) => {
      if (linkedDispatchIds.has(row.id)) return false;
      const resolvedItemId = workerJobId ? itemIdByTicket.get(workerJobId) ?? null : null;
      if (resolvedItemId && needsYouItemIds.has(resolvedItemId)) return false;
      return true;
    })
    .map(({ row, payload, workerJobId }) => {
      const options: WorkItemNeedsYouOption[] = [];
      if (Array.isArray(payload.options)) {
        for (const cand of payload.options) {
          const parsed = WorkItemNeedsYouOptionSchema.safeParse(cand);
          if (parsed.success) options.push(parsed.data);
        }
      }
      const title =
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : "待拍板决策";
      const question =
        typeof payload.question === "string" && payload.question.trim()
          ? payload.question.trim()
          : row.content_md?.trim() || "";
      return {
        messageId: row.id,
        projectId: project.id,
        projectName: project.name,
        projectSlug: project.slug,
        title,
        question,
        options,
        workerJobId,
        workItemId: workerJobId ? itemIdByTicket.get(workerJobId) ?? null : null,
        ...(payload.mergeQueueDecision === true ? { mergeQueueDecision: true } : {}),
        ...(payload.dependencyDecision === true ? { dependencyDecision: true } : {}),
        createdAt: row.created_at,
      };
    });

  // 3. Pending org member proposals (scoped by manage_org)
  const memberProposals = deps.canManageOrg
    ? deps.orgGraphService
        .listPendingProposalsForProjects([projectId])
        .map((p) => ({
          id: p.id,
          projectId: p.projectId,
          displayName: p.displayName,
          purposeMd: p.purposeMd ?? "",
          createdAt: p.createdAt,
        }))
    : [];

  // 4. Optional legacy inbox gates & blockers
  const legacyGates = deps.includeLegacyInbox
    ? deps.gateService.listGlobalPendingGates(projectId).map((g) => ({
        id: g.id,
        projectId: g.projectId,
        taskId: g.taskId,
        taskTitle: g.taskTitle ?? null,
        title: g.title,
        summaryMd: g.summaryMd ?? "",
        createdAt: g.createdAt,
      }))
    : [];
  const legacyBlockers = deps.includeLegacyInbox
    ? deps.blockerService.listGlobalOpenBlockers(projectId).map((b) => ({
        id: b.id,
        projectId: b.projectId,
        taskId: b.taskId,
        taskTitle: b.taskTitle ?? null,
        title: b.title,
        detailMd: b.detailMd ?? "",
        createdAt: b.createdAt,
      }))
    : [];

  const counts = {
    workItems: workItemDecisions.length,
    dispatchDecisions: dispatchDecisions.length,
    memberProposals: memberProposals.length,
    legacyGates: legacyGates.length,
    legacyBlockers: legacyBlockers.length,
    total:
      workItemDecisions.length +
      dispatchDecisions.length +
      memberProposals.length +
      legacyGates.length +
      legacyBlockers.length,
  };

  return ProjectDecisionsResponseSchema.parse({
    projectId,
    generatedAt: nowMs,
    workItemDecisions,
    dispatchDecisions,
    memberProposals,
    ...(deps.includeLegacyInbox
      ? { legacyInbox: { gates: legacyGates, blockers: legacyBlockers } }
      : {}),
    counts,
  });
}

/** 显式陈旧决策卡对账写入口（替代 GET /decisions 隐藏写库副作用） */
export function reconcileStaleDecisions(
  ctx: DispatcherContext,
  projectId?: string,
): { ok: true; reconciledCount: number } {
  if (projectId) {
    ctx.projectService.requireProjectById(projectId);
  }
  const { reconciledCount } = reconcileStaleDecisionCards(ctx.db, projectId);
  if (!projectId) {
    reconcileGlobalDecisionCards(ctx.db);
  }
  if (projectId && reconciledCount > 0) {
    ctx.broadcastUpdate(projectId);
  }
  return { ok: true, reconciledCount };
}

export async function saveDispatchImageAttachment(
  ctx: DispatcherContext,
  params: {
    projectId: string;
    uploadedByUserId: string | null;
    fileName: string;
    mimeType: string;
    fileStream: NodeJS.ReadableStream & { truncated?: boolean };
  },
): Promise<DispatchAttachment> {
  ctx.projectService.requireProjectById(params.projectId);
  return ctx.schedulingOrchestrator.attachments.saveImageStream(params);
}

export function getDispatchAttachmentFile(
  ctx: DispatcherContext,
  projectId: string,
  attachmentId: string,
): { attachment: DispatchAttachment; absPath: string } {
  ctx.projectService.requireProjectById(projectId);
  return ctx.schedulingOrchestrator.attachments.getAttachmentFile(
    projectId,
    attachmentId,
  );
}

export function sendUserMessage(
  ctx: DispatcherContext,
  projectId: string,
  text: string,
  attachmentIds: string[] = [],
  options?: {
    mode?: ChatInteractionMode;
    quotes?: ChatQuote[];
    author?: OrgMessageAuthor;
  },
): {
  userMessage: DispatchMessage;
  thread: ProjectDispatchThread;
  receipt: {
    messageId: string;
    routeTarget: "fast_command" | "explore" | "coordinator";
    lane: IntentLane;
    reason: string;
  };
} {
  const cleanText = text.trim();
  if (
    !hasSendableChatQuoteContent(cleanText, options?.quotes) &&
    attachmentIds.length === 0
  ) {
    throw new ServiceError(
      "请输入消息内容或至少附带一张图片",
      400,
      "VALIDATION_ERROR",
    );
  }
  const res = ctx.schedulingOrchestrator.sendUserMessage(
    projectId,
    cleanText,
    attachmentIds,
    options,
  );
  return {
    userMessage: res.userMessage as unknown as DispatchMessage,
    thread: ensureThread(ctx, projectId),
    receipt: res.receipt,
  };
}

export async function resolveDecision(
  ctx: DispatcherContext,
  projectId: string,
  messageId: string,
  choiceOrInput:
    | string
    | {
        choice?: string;
        freeText?: string;
        customNote?: string;
      },
  customNote?: string,
  actor?: OrgDecisionActor,
): Promise<{ message: DispatchMessage; thread: ProjectDispatchThread }> {
  const exists = ctx.db
    .prepare("SELECT id FROM dispatch_messages WHERE id = ? AND project_id = ?")
    .get(messageId, projectId);
  if (!exists) {
    throw new ServiceError(`Decision message '${messageId}' not found`, 404, "DECISION_NOT_FOUND");
  }
  await ctx.schedulingOrchestrator.resolveDecision(
    projectId,
    messageId,
    choiceOrInput,
    customNote,
    actor,
  );
  const updatedMsg = ctx.db
    .prepare("SELECT * FROM dispatch_messages WHERE id = ?")
    .get(messageId) as DispatchMessageRow;
  const [hydrated] = hydrateMessages(ctx, projectId, [mapMessageRow(updatedMsg)]);
  return {
    message: hydrated ?? mapMessageRow(updatedMsg),
    thread: ensureThread(ctx, projectId),
  };
}
