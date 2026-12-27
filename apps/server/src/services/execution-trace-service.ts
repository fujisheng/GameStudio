import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  DispatchActivityIdSchema,
  DispatchDecisionRecordSchema,
  ExecutionModelSourceSchema,
  ExecutionTraceStepKindSchema,
  ProjectExecutionTraceSchema,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type ExecutionModelSource,
  type ExecutionTraceBatchSummary,
  type ExecutionTraceCoordinatorMeta,
  type ExecutionTraceEdge,
  type ExecutionTraceEdgeKind,
  type ExecutionTraceNode,
  type ExecutionTraceStep,
  type ExecutionTraceStepKind,
  type ProjectExecutionTrace,
} from "@gamestudio/protocol";
import { stringifyJson } from "./json-helpers.js";

export interface TraceInboxMessage {
  id?: string;
  type?: string;
  subject?: string;
  body: string;
  dispatchId?: string | null;
  outcome?: string | null;
  createdAt?: string | null;
}

export interface ExecutionThreadLike {
  projectId: string;
  dispatcherAgent: string | null;
  dispatcherModel: string | null;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export interface ExecutionSettingsLike {
  dispatcherAgent: string;
  dispatcherModel: string;
}

export interface ExecutionMessageLike {
  id: string;
  projectId: string;
  role: string;
  kind: string;
  contentMd: string;
  payload: Record<string, unknown>;
  status: string;
  decisionChoice: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface ExecutionJobLike {
  id: string;
  dispatchMessageId: string | null;
  orcaRunId: string | null;
  orcaDispatchId: string | null;
  taskTitle: string;
  roleLabel: string;
  agentId: string;
  modelId: string | null;
  runtimeDetectedModel?: string | null;
  modelSource?: string | null;
  modelTier?: string | null;
  worktreeMode: string;
  status: string;
  attemptNo: number;
  dependsOnJobIds: string[];
  lastError: string | null;
  resultSummary: string | null;
  startedAt: number | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  deliverables?: Array<unknown>;
  costUsd?: number;
}

export interface ExecutionEventInput {
  projectId: string;
  capsuleMessageId?: string | null;
  jobId?: string | null;
  kind: ExecutionTraceStepKind;
  fromNodeId: string;
  toNodeId?: string | null;
  actorRole: string;
  agentId?: string | null;
  modelId?: string | null;
  effectiveModelLabel?: string | null;
  modelTier?: string | null;
  title: string;
  detailMd?: string;
  status?: string;
  payload?: Record<string, unknown>;
  createdAt?: number;
}

interface ExecutionEventRow {
  id: string;
  project_id: string;
  capsule_message_id: string | null;
  job_id: string | null;
  kind: string;
  from_node_id: string;
  to_node_id: string | null;
  actor_role: string;
  agent_id: string | null;
  model_id: string | null;
  effective_model_label: string | null;
  model_tier: string | null;
  title: string;
  detail_md: string;
  status: string;
  payload_json: string;
  created_at: number;
}

export interface ResolvedCoordinatorRuntime {
  agentId: string;
  modelId: string | null;
  effectiveModelLabel: string;
  modelSource: ExecutionModelSource;
}

export interface ResolvedWorkerRuntime {
  agentId: string;
  modelId: string | null;
  effectiveModelLabel: string;
  modelSource: ExecutionModelSource;
}

const STEP_KIND_RANK: Readonly<Record<ExecutionTraceStepKind, number>> = {
  user_request: 1,
  coordinator_plan_start: 2,
  coordinator_plan_done: 3,
  coordinator_handoff: 3,
  worker_queued: 4,
  worker_started: 5,
  worker_question: 6,
  decision_resolved: 7,
  worker_steer: 8,
  worker_handoff: 9,
  worker_consult: 9,
  worker_review: 9,
  worker_delegate: 9,
  watchdog_probe: 9,
  worker_auto_heal: 10,
  worker_retry: 11,
  gate_checked: 12,
  worker_completed: 13,
  worker_failed: 13,
  worker_stopped: 13,
  inbox_message: 14,
  outcome_synthesized: 15,
};

/** 解析主代理（总控）真实执行器、模型与来源 */
export function resolveCoordinatorRuntime(
  thread: Pick<ExecutionThreadLike, "dispatcherAgent" | "dispatcherModel">,
  settings: Pick<ExecutionSettingsLike, "dispatcherAgent" | "dispatcherModel">,
): ResolvedCoordinatorRuntime {
  const agentId =
    thread.dispatcherAgent?.trim() ||
    settings.dispatcherAgent?.trim() ||
    "opencode2";
  const threadModel = thread.dispatcherModel?.trim() || "";
  const studioModel = settings.dispatcherModel?.trim() || "";

  let modelId: string | null = null;
  let modelSource: ExecutionModelSource = "executor_default";

  if (threadModel) {
    modelId = threadModel;
    modelSource =
      studioModel && threadModel === studioModel
        ? "studio_setting"
        : "thread_override";
  } else if (studioModel) {
    modelId = studioModel;
    modelSource = "studio_setting";
  }

  return {
    agentId,
    modelId,
    effectiveModelLabel: modelId || "默认模型",
    modelSource,
  };
}

/** 解析单个后台子代理真实执行器、模型与来源 */
export function resolveWorkerRuntime(
  job: Pick<
    ExecutionJobLike,
    "agentId" | "modelId" | "runtimeDetectedModel" | "modelSource"
  >,
): ResolvedWorkerRuntime {
  const agentId = job.agentId?.trim() || "antigravity";
  const runtimeDetected = job.runtimeDetectedModel?.trim() || "";
  const configured = job.modelId?.trim() || "";
  const storedParsed = job.modelSource
    ? ExecutionModelSourceSchema.safeParse(job.modelSource)
    : null;
  const storedSource = storedParsed?.success ? storedParsed.data : null;

  if (runtimeDetected) {
    if (!configured || runtimeDetected !== configured) {
      return {
        agentId,
        modelId: runtimeDetected,
        effectiveModelLabel: runtimeDetected,
        modelSource: "runtime_detected",
      };
    }
    return {
      agentId,
      modelId: configured,
      effectiveModelLabel: configured,
      modelSource: storedSource ?? "explicit",
    };
  }

  if (configured) {
    return {
      agentId,
      modelId: configured,
      effectiveModelLabel: configured,
      modelSource: storedSource ?? "explicit",
    };
  }

  return {
    agentId,
    modelId: null,
    effectiveModelLabel: "默认模型",
    modelSource: storedSource ?? "executor_default",
  };
}

/** 记录一条执行过程轨迹事件 */
export function recordExecutionEvent(
  db: Database.Database,
  input: ExecutionEventInput,
): string {
  const id = crypto.randomUUID();
  const createdAt = input.createdAt ?? Date.now();
  db.prepare(
    `INSERT INTO dispatch_execution_events (
      id, project_id, capsule_message_id, job_id, kind, from_node_id, to_node_id,
      actor_role, agent_id, model_id, effective_model_label, model_tier,
      title, detail_md, status, payload_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.capsuleMessageId ?? null,
    input.jobId ?? null,
    input.kind,
    input.fromNodeId,
    input.toNodeId ?? null,
    input.actorRole,
    input.agentId ?? null,
    input.modelId ?? null,
    input.effectiveModelLabel ?? null,
    input.modelTier ?? null,
    input.title,
    input.detailMd ?? "",
    input.status ?? "done",
    stringifyJson(input.payload ?? {}),
    createdAt,
  );
  return id;
}

/** 将同一轮总控规划期间尚未绑定批次的事件回填关联到刚生成的 progress_capsule */
export function linkRecentTurnEventsToCapsule(
  db: Database.Database,
  projectId: string,
  capsuleMessageId: string,
  sinceTimestamp: number,
): void {
  db.prepare(
    `UPDATE dispatch_execution_events
     SET capsule_message_id = ?
     WHERE project_id = ?
       AND capsule_message_id IS NULL
       AND kind IN ('user_request', 'coordinator_plan_start', 'coordinator_plan_done')
       AND created_at >= ?`,
  ).run(capsuleMessageId, projectId, sinceTimestamp);
}

function deriveBatchTitle(
  capsule: ExecutionMessageLike,
  batchJobs: ExecutionJobLike[],
): string {
  if (batchJobs.length === 1) {
    return batchJobs[0]!.taskTitle;
  }
  if (batchJobs.length > 1) {
    const newest = [...batchJobs].sort(
      (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    )[0]!;
    return `${newest.taskTitle} 等 ${batchJobs.length} 项`;
  }
  return capsule.contentMd.slice(0, 60) || "协同执行批次";
}

function mapStepKindToEdgeMeta(
  kind: ExecutionTraceStepKind,
  fromNodeId: string,
  toNodeId: string | null,
): { edgeKind: ExecutionTraceEdgeKind; label: string; from: string; to: string } | null {
  if (!toNodeId || fromNodeId === toNodeId) {
    return null;
  }
  switch (kind) {
    case "user_request":
      return { edgeKind: "request", label: "下达目标", from: fromNodeId, to: toNodeId };
    case "worker_queued":
    case "worker_started":
    case "worker_auto_heal":
    case "watchdog_probe":
      return { edgeKind: "dispatch", label: "派发任务", from: fromNodeId, to: toNodeId };
    case "worker_question":
      return { edgeKind: "question", label: "请示确认", from: fromNodeId, to: toNodeId };
    case "worker_steer":
    case "decision_resolved":
    case "worker_retry":
      return { edgeKind: "steer", label: "纠偏与确认", from: fromNodeId, to: toNodeId };
    case "worker_handoff":
      return { edgeKind: "handoff", label: "跨 CLI 交接", from: fromNodeId, to: toNodeId };
    case "coordinator_handoff":
      return { edgeKind: "handoff", label: "总控切换/交接", from: fromNodeId, to: toNodeId };
    case "worker_consult":
      return { edgeKind: "consult", label: "专家会诊", from: fromNodeId, to: toNodeId };
    case "worker_review":
      return { edgeKind: "review", label: "异构盲审", from: fromNodeId, to: toNodeId };
    case "worker_delegate":
      return { edgeKind: "delegate", label: "专业交棒", from: fromNodeId, to: toNodeId };
    case "worker_completed":
    case "worker_failed":
    case "worker_stopped":
    case "inbox_message":
      if (fromNodeId.startsWith("worker:")) {
        return { edgeKind: "report", label: "汇报成果", from: fromNodeId, to: toNodeId };
      }
      return null;
    case "outcome_synthesized":
      return { edgeKind: "outcome", label: "汇总交付", from: fromNodeId, to: toNodeId };
    case "coordinator_plan_start":
    case "coordinator_plan_done":
    case "gate_checked":
    default:
      return null;
  }
}

function selectMessagesForBatch(
  messages: ExecutionMessageLike[],
  capsules: ExecutionMessageLike[],
  selectedBatchId: string | null,
  scopedJobIds: Set<string>,
): ExecutionMessageLike[] {
  if (!selectedBatchId) {
    return messages;
  }
  const orderedCaps = [...capsules].sort((a, b) => a.createdAt - b.createdAt);
  const capIndex = orderedCaps.findIndex((c) => c.id === selectedBatchId);
  if (capIndex === -1) {
    return messages;
  }
  const currentCap = orderedCaps[capIndex]!;
  const prevCap = capIndex > 0 ? orderedCaps[capIndex - 1]! : null;
  const nextCap = capIndex + 1 < orderedCaps.length ? orderedCaps[capIndex + 1]! : null;

  return messages.filter((m) => {
    if (m.id === selectedBatchId) {
      return true;
    }
    if (m.kind === "outcome_card") {
      return m.payload.capsuleMessageId === selectedBatchId;
    }
    if (m.kind === "decision_card") {
      const workerJobId =
        typeof m.payload.workerJobId === "string" ? m.payload.workerJobId : null;
      if (workerJobId) {
        return scopedJobIds.has(workerJobId);
      }
    }
    if (m.kind === "progress_capsule") {
      return false;
    }
    const afterPrev = !prevCap || m.createdAt > prevCap.createdAt;
    const beforeNext = !nextCap || m.createdAt < nextCap.createdAt;
    return afterPrev && beforeNext && m.createdAt <= (nextCap ? nextCap.createdAt : Number.MAX_SAFE_INTEGER) && (m.role === "user" ? m.createdAt <= currentCap.createdAt + 1000 : true);
  });
}

/** 聚合项目级执行轨迹、执行器/模型及总控-子代理协作关系网络 */
export function buildProjectExecutionTrace(params: {
  db: Database.Database;
  projectId: string;
  thread: ExecutionThreadLike;
  settings: ExecutionSettingsLike;
  messages: ExecutionMessageLike[];
  jobs: ExecutionJobLike[];
  inboxMessages?: TraceInboxMessage[];
  capsuleMessageId?: string;
  scope?: "latest" | "all";
  ticketId?: string;
  workItemId?: string;
}): ProjectExecutionTrace {
  const {
    db,
    projectId,
    thread,
    settings,
    messages,
    jobs,
    inboxMessages = [],
    capsuleMessageId,
    scope,
    ticketId,
    workItemId,
  } = params;

  const coordResolved = resolveCoordinatorRuntime(thread, settings);
  const coordinator: ExecutionTraceCoordinatorMeta = {
    agentId: coordResolved.agentId,
    modelId: coordResolved.modelId,
    effectiveModelLabel: coordResolved.effectiveModelLabel,
    modelSource: coordResolved.modelSource,
    status: thread.status,
  };

  const capsules = messages
    .filter((m) => m.kind === "progress_capsule")
    .sort((a, b) => b.createdAt - a.createdAt);

  const batches: ExecutionTraceBatchSummary[] = capsules.map((cap) => {
    const batchJobs = jobs.filter((j) => j.dispatchMessageId === cap.id);
    const doneJobs = batchJobs.filter((j) => j.status === "done").length;
    const failedJobs = batchJobs.filter(
      (j) => j.status === "failed" || j.status === "stopped",
    ).length;
    const activeJobs = batchJobs.filter((j) =>
      ["queued", "starting", "running", "needs_input"].includes(j.status),
    ).length;

    const payloadAgent =
      typeof cap.payload.dispatcherAgent === "string" &&
      cap.payload.dispatcherAgent.trim()
        ? cap.payload.dispatcherAgent.trim()
        : coordinator.agentId;
    const payloadModelLabel =
      typeof cap.payload.dispatcherModelLabel === "string" &&
      cap.payload.dispatcherModelLabel.trim()
        ? cap.payload.dispatcherModelLabel.trim()
        : coordinator.effectiveModelLabel;

    return {
      id: cap.id,
      title: deriveBatchTitle(cap, batchJobs),
      createdAt: cap.createdAt,
      totalJobs:
        batchJobs.length > 0
          ? batchJobs.length
          : typeof cap.payload.totalJobs === "number"
            ? cap.payload.totalJobs
            : 0,
      doneJobs,
      failedJobs,
      activeJobs,
      dispatcherAgent: payloadAgent,
      dispatcherModelLabel: payloadModelLabel,
    };
  });

  let entityFilterJobIds: Set<string> | null = null;
  if (ticketId?.trim() || workItemId?.trim()) {
    entityFilterJobIds = new Set<string>();
    if (ticketId?.trim()) {
      entityFilterJobIds.add(ticketId.trim());
    }
    if (workItemId?.trim()) {
      const targetItemId = workItemId.trim();
      try {
        const tRows = db
          .prepare(
            "SELECT id FROM scheduling_tickets WHERE project_id = ? AND item_id = ?",
          )
          .all(projectId, targetItemId) as Array<{ id: string }>;
        for (const r of tRows) entityFilterJobIds.add(r.id);
      } catch {
        // ignore stripped schemas
      }
      try {
        const jRows = db
          .prepare(
            "SELECT id FROM orca_worker_jobs WHERE project_id = ? AND item_id = ?",
          )
          .all(projectId, targetItemId) as Array<{ id: string }>;
        for (const r of jRows) entityFilterJobIds.add(r.id);
      } catch {
        // ignore stripped schemas
      }
      try {
        const lRows = db
          .prepare(
            `SELECT l.ref FROM work_item_links l
             JOIN work_items w ON w.id = l.item_id
             WHERE w.project_id = ? AND l.item_id = ? AND l.kind = 'ticket'`,
          )
          .all(projectId, targetItemId) as Array<{ ref: string }>;
        for (const r of lRows) entityFilterJobIds.add(r.ref);
      } catch {
        // ignore stripped schemas
      }
    }
  }

  const selectedBatchId = entityFilterJobIds
    ? null
    : capsuleMessageId
      ? capsuleMessageId
      : scope === "all"
        ? null
        : (batches[0]?.id ?? null);

  const scopedJobs = entityFilterJobIds
    ? jobs.filter((j) => entityFilterJobIds!.has(j.id))
    : selectedBatchId
      ? jobs.filter((j) => j.dispatchMessageId === selectedBatchId)
      : jobs;
  const scopedJobIds = new Set(scopedJobs.map((j) => j.id));

  const nodes: ExecutionTraceNode[] = [
    {
      id: "user",
      kind: "user",
      label: "创作者",
      roleLabel: "创作者",
      jobId: null,
      taskTitle: null,
      agentId: "human",
      modelId: null,
      effectiveModelLabel: "人类指令",
      modelTier: null,
      modelSource: "executor_default",
      worktreeMode: null,
      status: "active",
      attemptNo: null,
      dependsOnJobIds: [],
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      deliverablesCount: 0,
      costUsd: 0,
    },
    {
      id: "coordinator",
      kind: "coordinator",
      label: "主代理 · 总控",
      roleLabel: "总控",
      jobId: null,
      taskTitle: null,
      agentId: coordinator.agentId,
      modelId: coordinator.modelId,
      effectiveModelLabel: coordinator.effectiveModelLabel,
      modelTier: null,
      modelSource: coordinator.modelSource,
      worktreeMode: null,
      status: thread.status,
      attemptNo: null,
      dependsOnJobIds: [],
      startedAt: thread.createdAt,
      finishedAt: null,
      durationMs: null,
      deliverablesCount: 0,
      costUsd: 0,
    },
  ];

  const ticketMetaById = new Map<
    string,
    {
      modelEffort: string | null;
      activityId: DispatchActivityId | null;
      dispatchDecision: DispatchDecisionRecord | null;
    }
  >();
  try {
    const ticketRows = db
      .prepare(
        `SELECT id, activity_id, model_effort, dispatch_decision_json
         FROM scheduling_tickets
         WHERE project_id = ?`,
      )
      .all(projectId) as Array<{
      id: string;
      activity_id?: string | null;
      model_effort?: string | null;
      dispatch_decision_json?: string | null;
    }>;
    for (const row of ticketRows) {
      const actParsed = row.activity_id?.trim()
        ? DispatchActivityIdSchema.safeParse(row.activity_id.trim())
        : null;
      let decision: DispatchDecisionRecord | null = null;
      if (row.dispatch_decision_json) {
        try {
          const raw = JSON.parse(row.dispatch_decision_json) as unknown;
          const decParsed = DispatchDecisionRecordSchema.safeParse(raw);
          if (decParsed.success) {
            decision = decParsed.data;
          }
        } catch {
          // ignore malformed decision JSON
        }
      }
      ticketMetaById.set(row.id, {
        modelEffort: row.model_effort?.trim() || null,
        activityId: actParsed?.success ? actParsed.data : null,
        dispatchDecision: decision,
      });
    }
  } catch {
    // stripped unit-test schemas may not include scheduling_tickets v2 columns
  }

  const workerRuntimeByJobId = new Map<string, ResolvedWorkerRuntime>();
  for (const job of scopedJobs) {
    const resolved = resolveWorkerRuntime(job);
    workerRuntimeByJobId.set(job.id, resolved);
    const ticketMeta = ticketMetaById.get(job.id);
    const durationMs =
      job.startedAt && job.finishedAt && job.finishedAt >= job.startedAt
        ? job.finishedAt - job.startedAt
        : null;
    nodes.push({
      id: `worker:${job.id}`,
      kind: "worker",
      label: `${job.roleLabel} · ${job.taskTitle}`,
      roleLabel: job.roleLabel,
      jobId: job.id,
      taskTitle: job.taskTitle,
      agentId: resolved.agentId,
      modelId: resolved.modelId,
      effectiveModelLabel: resolved.effectiveModelLabel,
      modelTier: job.modelTier ?? "t2",
      ...(ticketMeta?.modelEffort ? { modelEffort: ticketMeta.modelEffort } : {}),
      ...(ticketMeta?.activityId ? { activityId: ticketMeta.activityId } : {}),
      ...(ticketMeta?.dispatchDecision
        ? { dispatchDecision: ticketMeta.dispatchDecision }
        : {}),
      modelSource: resolved.modelSource,
      worktreeMode: job.worktreeMode,
      status:
        (job as { ticketStatus?: string | null }).ticketStatus === "waiting_deps"
          ? "waiting_deps"
          : job.status,
      attemptNo: job.attemptNo,
      dependsOnJobIds: job.dependsOnJobIds.filter((depId) =>
        scopedJobIds.has(depId),
      ),
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      durationMs,
      deliverablesCount: job.deliverables?.length ?? 0,
      costUsd: job.costUsd ?? 0,
    });
  }

  // 查询持久化执行轨迹事件
  let persistedRows: ExecutionEventRow[] = [];
  if (entityFilterJobIds) {
    if (entityFilterJobIds.size > 0) {
      const ids = Array.from(entityFilterJobIds);
      const jobPlaceholders = ids.map(() => "?").join(",");
      persistedRows = db
        .prepare(
          `SELECT * FROM dispatch_execution_events
           WHERE project_id = ? AND job_id IN (${jobPlaceholders})
           ORDER BY created_at ASC`,
        )
        .all(projectId, ...ids) as ExecutionEventRow[];
    }
  } else if (selectedBatchId) {
    if (scopedJobs.length > 0) {
      const jobPlaceholders = scopedJobs.map(() => "?").join(",");
      persistedRows = db
        .prepare(
          `SELECT * FROM dispatch_execution_events
           WHERE project_id = ?
             AND (capsule_message_id = ? OR job_id IN (${jobPlaceholders}))
           ORDER BY created_at ASC`,
        )
        .all(
          projectId,
          selectedBatchId,
          ...scopedJobs.map((j) => j.id),
        ) as ExecutionEventRow[];
    } else {
      persistedRows = db
        .prepare(
          `SELECT * FROM dispatch_execution_events
           WHERE project_id = ? AND capsule_message_id = ?
           ORDER BY created_at ASC`,
        )
        .all(projectId, selectedBatchId) as ExecutionEventRow[];
    }
  } else {
    persistedRows = db
      .prepare(
        `SELECT * FROM dispatch_execution_events
         WHERE project_id = ?
         ORDER BY created_at ASC`,
      )
      .all(projectId) as ExecutionEventRow[];
  }

  const rawSteps: Array<Omit<ExecutionTraceStep, "seq"> & { origIdx: number }> = [];
  let origSeq = 0;

  if (persistedRows.length > 0) {
    for (const row of persistedRows) {
      const kindParsed = ExecutionTraceStepKindSchema.safeParse(row.kind);
      if (!kindParsed.success) {
        continue;
      }
      const runtimeForJob = row.job_id
        ? workerRuntimeByJobId.get(row.job_id)
        : undefined;
      rawSteps.push({
        id: row.id,
        timestamp: row.created_at,
        kind: kindParsed.data,
        source: "persisted",
        capsuleMessageId: row.capsule_message_id,
        jobId: row.job_id,
        fromNodeId: row.from_node_id,
        toNodeId: row.to_node_id,
        actorRole: row.actor_role,
        agentId: row.agent_id ?? runtimeForJob?.agentId ?? null,
        modelId: row.model_id ?? runtimeForJob?.modelId ?? null,
        effectiveModelLabel:
          row.effective_model_label ??
          runtimeForJob?.effectiveModelLabel ??
          null,
        modelTier: row.model_tier,
        title: row.title,
        detailMd: row.detail_md,
        status: row.status,
        origIdx: origSeq++,
      });
    }
  } else if (!entityFilterJobIds) {
    // 历史兼容合成（老数据无 dispatch_execution_events 行时）
    const scopedMessages = selectMessagesForBatch(
      messages,
      capsules,
      selectedBatchId,
      scopedJobIds,
    );

    for (const msg of scopedMessages) {
      if (msg.role === "user" && msg.kind === "text") {
        rawSteps.push({
          id: `syn-user-${msg.id}`,
          timestamp: msg.createdAt,
          kind: "user_request",
          source: "synthesized",
          capsuleMessageId: selectedBatchId,
          jobId: null,
          fromNodeId: "user",
          toNodeId: "coordinator",
          actorRole: "创作者",
          agentId: "human",
          modelId: null,
          effectiveModelLabel: "人类指令",
          modelTier: null,
          title: "发起研发目标",
          detailMd: msg.contentMd.slice(0, 240),
          status: "done",
          origIdx: origSeq++,
        });
      } else if (msg.kind === "progress_capsule") {
        rawSteps.push({
          id: `syn-cap-${msg.id}`,
          timestamp: msg.createdAt,
          kind: "coordinator_plan_done",
          source: "synthesized",
          capsuleMessageId: msg.id,
          jobId: null,
          fromNodeId: "coordinator",
          toNodeId: "user",
          actorRole: "总控",
          agentId: coordinator.agentId,
          modelId: coordinator.modelId,
          effectiveModelLabel: coordinator.effectiveModelLabel,
          modelTier: null,
          title: `总控规划 ${scopedJobs.length} 个子代理任务`,
          detailMd: msg.contentMd,
          status: "done",
          origIdx: origSeq++,
        });
      } else if (msg.kind === "decision_card") {
        const workerJobId =
          typeof msg.payload.workerJobId === "string"
            ? msg.payload.workerJobId
            : null;
        const jobRef = workerJobId
          ? scopedJobs.find((j) => j.id === workerJobId)
          : undefined;
        const workerRuntime = workerJobId
          ? workerRuntimeByJobId.get(workerJobId)
          : undefined;
        rawSteps.push({
          id: `syn-dec-ask-${msg.id}`,
          timestamp: msg.createdAt,
          kind: "worker_question",
          source: "synthesized",
          capsuleMessageId: jobRef?.dispatchMessageId ?? selectedBatchId,
          jobId: workerJobId,
          fromNodeId: workerJobId ? `worker:${workerJobId}` : "coordinator",
          toNodeId: workerJobId ? "coordinator" : "user",
          actorRole: jobRef?.roleLabel ?? "总控",
          agentId: workerRuntime?.agentId ?? coordinator.agentId,
          modelId: workerRuntime?.modelId ?? coordinator.modelId,
          effectiveModelLabel:
            workerRuntime?.effectiveModelLabel ??
            coordinator.effectiveModelLabel,
          modelTier: jobRef?.modelTier ?? null,
          title:
            typeof msg.payload.title === "string"
              ? msg.payload.title
              : "请求创作者确认",
          detailMd:
            typeof msg.payload.question === "string"
              ? msg.payload.question
              : msg.contentMd,
          status: msg.status,
          origIdx: origSeq++,
        });
        if (msg.status === "resolved" && msg.resolvedAt) {
          rawSteps.push({
            id: `syn-dec-res-${msg.id}`,
            timestamp: msg.resolvedAt,
            kind: "decision_resolved",
            source: "synthesized",
            capsuleMessageId: jobRef?.dispatchMessageId ?? selectedBatchId,
            jobId: workerJobId,
            fromNodeId: "user",
            toNodeId: workerJobId ? `worker:${workerJobId}` : "coordinator",
            actorRole: "创作者",
            agentId: "human",
            modelId: null,
            effectiveModelLabel: "人类决策",
            modelTier: null,
            title: "创作者拍板确认",
            detailMd: msg.decisionChoice ?? "已确认",
            status: "done",
            origIdx: origSeq++,
          });
        }
      } else if (msg.kind === "outcome_card") {
        rawSteps.push({
          id: `syn-out-${msg.id}`,
          timestamp: msg.createdAt,
          kind: "outcome_synthesized",
          source: "synthesized",
          capsuleMessageId:
            typeof msg.payload.capsuleMessageId === "string"
              ? msg.payload.capsuleMessageId
              : selectedBatchId,
          jobId: null,
          fromNodeId: "coordinator",
          toNodeId: "user",
          actorRole: "总控",
          agentId: coordinator.agentId,
          modelId: coordinator.modelId,
          effectiveModelLabel: coordinator.effectiveModelLabel,
          modelTier: null,
          title: msg.payload.anyFailed
            ? "汇总本轮阶段结果（部分受阻）"
            : "汇总本轮全部执行成果",
          detailMd: msg.contentMd.slice(0, 280),
          status: msg.payload.anyFailed ? "needs_you" : "done",
          origIdx: origSeq++,
        });
      }
    }

    for (const job of scopedJobs) {
      const runtime = workerRuntimeByJobId.get(job.id)!;
      rawSteps.push({
        id: `syn-job-q-${job.id}`,
        timestamp: job.createdAt,
        kind: "worker_queued",
        source: "synthesized",
        capsuleMessageId: job.dispatchMessageId,
        jobId: job.id,
        fromNodeId: "coordinator",
        toNodeId: `worker:${job.id}`,
        actorRole: "总控",
        agentId: runtime.agentId,
        modelId: runtime.modelId,
        effectiveModelLabel: runtime.effectiveModelLabel,
        modelTier: job.modelTier ?? "t2",
        title: `派发 ${job.roleLabel} 子代理：${job.taskTitle}`,
        detailMd: `执行器 ${runtime.agentId} · 模型 ${runtime.effectiveModelLabel}`,
        status: "queued",
        origIdx: origSeq++,
      });

      if (job.startedAt) {
        rawSteps.push({
          id: `syn-job-s-${job.id}`,
          timestamp: job.startedAt,
          kind: "worker_started",
          source: "synthesized",
          capsuleMessageId: job.dispatchMessageId,
          jobId: job.id,
          fromNodeId: "coordinator",
          toNodeId: `worker:${job.id}`,
          actorRole: job.roleLabel,
          agentId: runtime.agentId,
          modelId: runtime.modelId,
          effectiveModelLabel: runtime.effectiveModelLabel,
          modelTier: job.modelTier ?? "t2",
          title: `启动 ${job.roleLabel} 子代理`,
          detailMd: `${job.taskTitle} (${runtime.agentId} · ${runtime.effectiveModelLabel})`,
          status: "running",
          origIdx: origSeq++,
        });
      }

      if (job.status === "done" || job.status === "failed" || job.status === "stopped") {
        const terminalTs = job.finishedAt ?? job.updatedAt;
        const kind: ExecutionTraceStepKind =
          job.status === "done"
            ? "worker_completed"
            : job.status === "failed"
              ? "worker_failed"
              : "worker_stopped";
        const title =
          job.status === "done"
            ? `${job.roleLabel} 子代理交付完成`
            : job.status === "failed"
              ? `${job.roleLabel} 子代理执行失败`
              : `${job.roleLabel} 子代理已停止`;
        rawSteps.push({
          id: `syn-job-end-${job.id}`,
          timestamp: terminalTs,
          kind,
          source: "synthesized",
          capsuleMessageId: job.dispatchMessageId,
          jobId: job.id,
          fromNodeId: `worker:${job.id}`,
          toNodeId: "coordinator",
          actorRole: job.roleLabel,
          agentId: runtime.agentId,
          modelId: runtime.modelId,
          effectiveModelLabel: runtime.effectiveModelLabel,
          modelTier: job.modelTier ?? "t2",
          title,
          detailMd:
            (job.status === "done" ? job.resultSummary : job.lastError) ??
            job.taskTitle,
          status:
        (job as { ticketStatus?: string | null }).ticketStatus === "waiting_deps"
          ? "waiting_deps"
          : job.status,
          origIdx: origSeq++,
        });
      }
    }
  }

  // 合并 Orca Run Inbox 实时协作邮件
  const allJobsByDispatchId = new Map<string, ExecutionJobLike>();
  for (const job of jobs) {
    if (job.orcaDispatchId) {
      allJobsByDispatchId.set(job.orcaDispatchId, job);
    }
  }

  for (let idx = 0; idx < inboxMessages.length; idx += 1) {
    const inbox = inboxMessages[idx]!;
    const matchedAnyJob = inbox.dispatchId
      ? allJobsByDispatchId.get(inbox.dispatchId)
      : undefined;
    if (entityFilterJobIds && (!matchedAnyJob || !entityFilterJobIds.has(matchedAnyJob.id))) {
      continue;
    }
    if (matchedAnyJob && !scopedJobIds.has(matchedAnyJob.id)) {
      continue;
    }
    if (!matchedAnyJob && selectedBatchId && scopedJobs.length > 0 && inbox.dispatchId) {
      continue;
    }
    const runtime = matchedAnyJob
      ? workerRuntimeByJobId.get(matchedAnyJob.id)
      : undefined;
    const parsedTs = inbox.createdAt ? Date.parse(inbox.createdAt) : Number.NaN;
    const fallbackTs =
      matchedAnyJob?.finishedAt ??
      matchedAnyJob?.updatedAt ??
      thread.updatedAt ??
      Date.now();
    const ts = Number.isFinite(parsedTs) ? parsedTs : fallbackTs;
    const fromNodeId = matchedAnyJob
      ? `worker:${matchedAnyJob.id}`
      : "coordinator";
    const toNodeId = matchedAnyJob ? "coordinator" : "user";
    const titlePrefix = inbox.type ? `[${inbox.type}] ` : "";
    rawSteps.push({
      id: inbox.id ? `inbox-${inbox.id}` : `inbox-idx-${idx}-${ts}`,
      timestamp: ts,
      kind: "inbox_message",
      source: "orca_inbox",
      capsuleMessageId: matchedAnyJob?.dispatchMessageId ?? selectedBatchId,
      jobId: matchedAnyJob?.id ?? null,
      fromNodeId,
      toNodeId,
      actorRole: matchedAnyJob?.roleLabel ?? "总控",
      agentId: runtime?.agentId ?? coordinator.agentId,
      modelId: runtime?.modelId ?? coordinator.modelId,
      effectiveModelLabel:
        runtime?.effectiveModelLabel ?? coordinator.effectiveModelLabel,
      modelTier: matchedAnyJob?.modelTier ?? null,
      title: `${titlePrefix}${inbox.subject || "Orca 协作消息"}`,
      detailMd: inbox.body.slice(0, 280),
      status: inbox.outcome || "sent",
      origIdx: origSeq++,
    });
  }

  // 从 scheduling_interactions 合成跨 CLI 协同 Peer 节点与有向边（兼容会诊/盲审/接棒/交接）
  if (scopedJobs.length > 0) {
    const existingNodeIds = new Set(nodes.map((n) => n.id));
    const existingStepKeys = new Set(
      rawSteps.map((s) => `${s.kind}::${s.jobId ?? ""}::${s.toNodeId ?? ""}`),
    );
    const interPlaceholders = scopedJobs.map(() => "?").join(",");
    const interactionRows = db
      .prepare(
        `SELECT * FROM scheduling_interactions
         WHERE project_id = ? AND ticket_id IN (${interPlaceholders})
         ORDER BY created_at ASC`,
      )
      .all(projectId, ...scopedJobs.map((j) => j.id)) as Array<{
        id: string;
        ticket_id: string;
        kind: "handoff" | "consult" | "review" | "delegate";
        from_provider_id: string;
        from_model_id: string | null;
        to_provider_id: string;
        to_model_id: string | null;
        reason: string;
        summary_json: string;
        created_at: number;
      }>;

    for (const inter of interactionRows) {
      const peerNodeId = `peer:${inter.ticket_id}:${inter.to_provider_id}`;
      if (!existingNodeIds.has(peerNodeId)) {
        existingNodeIds.add(peerNodeId);
        nodes.push({
          id: peerNodeId,
          kind: "worker",
          label: `跨 CLI 协同 · ${inter.to_provider_id}`,
          roleLabel: "跨 CLI 协同",
          jobId: peerNodeId,
          taskTitle: `协同 (${inter.kind})`,
          agentId: inter.to_provider_id,
          modelId: inter.to_model_id,
          effectiveModelLabel: inter.to_model_id || "默认模型",
          modelTier: null,
          modelSource: "explicit",
          worktreeMode: "isolated_worktree",
          status: "done",
          attemptNo: 1,
          dependsOnJobIds: [inter.ticket_id],
          startedAt: inter.created_at,
          finishedAt: inter.created_at,
          durationMs: 0,
          deliverablesCount: 0,
          costUsd: 0,
        });
      }

      const stepKind: ExecutionTraceStepKind =
        inter.kind === "consult"
          ? "worker_consult"
          : inter.kind === "review"
            ? "worker_review"
            : inter.kind === "delegate"
              ? "worker_delegate"
              : "worker_handoff";
      const stepKey = `${stepKind}::${inter.ticket_id}::${peerNodeId}`;
      if (!existingStepKeys.has(stepKey)) {
        existingStepKeys.add(stepKey);
        rawSteps.push({
          id: `inter-${inter.id}`,
          timestamp: inter.created_at,
          kind: stepKind,
          source: "persisted",
          capsuleMessageId: scopedJobs.find((j) => j.id === inter.ticket_id)?.dispatchMessageId ?? selectedBatchId,
          jobId: inter.ticket_id,
          fromNodeId: `worker:${inter.ticket_id}`,
          toNodeId: peerNodeId,
          actorRole: "跨 CLI 协同",
          agentId: inter.to_provider_id,
          modelId: inter.to_model_id,
          effectiveModelLabel: inter.to_model_id || "默认模型",
          modelTier: null,
          title: `跨 CLI ${inter.kind} (${inter.to_provider_id})`,
          detailMd: inter.reason,
          status: "done",
          origIdx: origSeq++,
        });
      }
    }
  }

  rawSteps.sort((a, b) => {
    if (a.timestamp !== b.timestamp) {
      return a.timestamp - b.timestamp;
    }
    const rankDiff =
      (STEP_KIND_RANK[a.kind] ?? 99) - (STEP_KIND_RANK[b.kind] ?? 99);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.origIdx - b.origIdx;
  });

  const steps: ExecutionTraceStep[] = rawSteps.map(({ origIdx: _orig, ...rest }, idx) => ({
    ...rest,
    seq: idx + 1,
  }));

  // 聚合协作网络有向边
  const edgeMap = new Map<string, ExecutionTraceEdge>();
  const upsertEdge = (input: {
    fromNodeId: string;
    toNodeId: string;
    kind: ExecutionTraceEdgeKind;
    label: string;
    status: string;
    summary: string;
    timestamp: number | null;
  }) => {
    const key = `${input.fromNodeId}::${input.toNodeId}::${input.kind}`;
    const existing = edgeMap.get(key);
    if (!existing) {
      edgeMap.set(key, {
        id: `edge-${edgeMap.size + 1}-${input.kind}`,
        fromNodeId: input.fromNodeId,
        toNodeId: input.toNodeId,
        kind: input.kind,
        label: input.label,
        count: 1,
        status: input.status,
        latestSummary: input.summary,
        latestTimestamp: input.timestamp,
      });
      return;
    }
    existing.count += 1;
    existing.status = input.status;
    if (input.summary) {
      existing.latestSummary = input.summary;
    }
    if (
      input.timestamp !== null &&
      (existing.latestTimestamp === null ||
        input.timestamp >= existing.latestTimestamp)
    ) {
      existing.latestTimestamp = input.timestamp;
    }
  };

  for (const step of steps) {
    const mapped = mapStepKindToEdgeMeta(step.kind, step.fromNodeId, step.toNodeId);
    if (!mapped) {
      continue;
    }
    upsertEdge({
      fromNodeId: mapped.from,
      toNodeId: mapped.to,
      kind: mapped.edgeKind,
      label: mapped.label,
      status: step.status,
      summary: step.detailMd || step.title,
      timestamp: step.timestamp,
    });
  }

  // 确保每个子代理至少有一条来自总控的派发边以及与前置任务的依赖边
  const scopedJobById = new Map(scopedJobs.map((j) => [j.id, j]));
  for (const job of scopedJobs) {
    const dispatchKey = `coordinator::worker:${job.id}::dispatch`;
    if (!edgeMap.has(dispatchKey)) {
      const runtime = workerRuntimeByJobId.get(job.id)!;
      upsertEdge({
        fromNodeId: "coordinator",
        toNodeId: `worker:${job.id}`,
        kind: "dispatch",
        label: "派发任务",
        status: job.status === "done" ? "done" : "active",
        summary: `${job.roleLabel} · ${job.taskTitle} (${runtime.agentId} / ${runtime.effectiveModelLabel})`,
        timestamp: job.startedAt ?? job.createdAt,
      });
    }

    for (const depId of job.dependsOnJobIds) {
      const depJob = scopedJobById.get(depId);
      if (!depJob) {
        continue;
      }
      const depStatus =
        depJob.status === "done"
          ? "done"
          : depJob.status === "failed" || depJob.status === "stopped"
            ? "blocked"
            : "active";
      upsertEdge({
        fromNodeId: `worker:${depJob.id}`,
        toNodeId: `worker:${job.id}`,
        kind: "dependency",
        label: "上游交付依赖",
        status: depStatus,
        summary: `${job.roleLabel} 依赖 ${depJob.roleLabel}（${depJob.taskTitle}）完成`,
        timestamp: depJob.finishedAt ?? job.createdAt,
      });
    }
  }

  return ProjectExecutionTraceSchema.parse({
    projectId,
    selectedBatchId,
    coordinator,
    batches,
    nodes,
    edges: Array.from(edgeMap.values()),
    steps,
  });
}
