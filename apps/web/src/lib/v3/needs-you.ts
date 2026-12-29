export type NeedsYouSource =
  | "dispatch_decision"
  | "org_message"
  | "org_proposal"
  | "evolution"
  | "work_item"
  | "gate"
  | "blocker";

export type NeedsYouOptionTone = "primary" | "neutral" | "danger";

export interface NeedsYouOption {
  label: string;
  value: string;
  tone: NeedsYouOptionTone;
  description?: string;
  recommended?: boolean;
}

export interface NeedsYouProposalMeta {
  proposalKind?: string;
  triggerKind?: string;
  verificationStatus?: string;
  verificationLog?: string;
  targetRef?: string | null;
  slug?: string;
}

export interface NeedsYouItem {
  id: string;
  source: NeedsYouSource;
  rawEntityId?: string;
  threadId?: string | null;
  dispatchMessageId?: string | null;
  workItemId?: string | null;
  taskId?: string | null;
  priority?: string | null;
  projectId: string | null;
  projectName: string;
  itemKey?: string | null;
  title: string;
  summary: string;
  rationale?: string | null;
  avatarPresetId?: string | null;
  authorName?: string | null;
  question?: string | null;
  bodyMd?: string | null;
  blockedReason?: string | null;
  stageLabel?: string | null;
  artifactIds?: string[];
  suggestedOptions?: string[];
  mergeConflictBrief?: Record<string, unknown> | null;
  conflictingFiles?: string[];
  proposalMeta?: NeedsYouProposalMeta | null;
  options: NeedsYouOption[];
  createdAt: number;
  respond: (choice: string, freeText?: string) => Promise<void> | void;
}

export interface DispatchInboxEntryLike {
  messageId: string;
  projectId: string;
  projectName?: string | null;
  scope?: "global" | "project" | string;
  title?: string | null;
  prompt?: string | null;
  options?: ReadonlyArray<{ id?: string; label: string; description?: string; recommended?: boolean }>;
  createdAt?: number;
  workItemId?: string | null;
  workerJobId?: string | null;
  mergeConflictBrief?: Record<string, unknown> | null;
  conflictingFiles?: string[];
}

export interface WorkItemNeedsYouEntryLike {
  id: string;
  projectId: string;
  projectName?: string | null;
  number?: number;
  key?: string | null;
  title: string;
  question?: string | null;
  summary?: string | null;
  descriptionMd?: string | null;
  priority?: string | null;
  status?: string | null;
  lifecycleStage?: string | null;
  blockedReason?: string | null;
  options?: ReadonlyArray<{ id?: string; label: string; description?: string; recommended?: boolean }>;
  needsYouPayload?: {
    question?: string | null;
    comment?: string | null;
    dispatchMessageId?: string | null;
    options?: ReadonlyArray<{ id?: string; label: string; description?: string; recommended?: boolean }>;
  } | null;
  assignee?: { displayName?: string | null; avatar?: Record<string, unknown> | null } | null;
  owner?: { displayName?: string | null; avatar?: Record<string, unknown> | null } | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface OrgInboxDeliveryLike {
  delivery: {
    id: string;
    messageId: string;
    projectId: string;
    threadId?: string | null;
    version?: number;
  };
  projectName?: string | null;
  threadTitle?: string | null;
  message: {
    id?: string;
    threadId?: string | null;
    subject?: string | null;
    bodyMd?: string | null;
    authorDisplayName?: string | null;
    workItemId?: string | null;
    createdAt?: number;
  };
}

export interface OrgInboxProposalLike {
  id: string;
  projectId: string;
  projectName?: string | null;
  displayName: string;
  purposeMd?: string | null;
  createdAt?: number;
}

export interface OrgInboxLike {
  needsYouItems?: ReadonlyArray<WorkItemNeedsYouEntryLike>;
  deliveries?: ReadonlyArray<OrgInboxDeliveryLike>;
  pendingMemberProposals?: ReadonlyArray<OrgInboxProposalLike>;
}

export interface EvolutionProposalEntryLike {
  id: string;
  projectId?: string | null;
  projectName?: string | null;
  sourceJobId?: string | null;
  title?: string | null;
  summary?: string | null;
  rationale?: string | null;
  proposalKind?: string;
  triggerKind?: string;
  verificationStatus?: string;
  verificationLog?: string;
  targetRef?: string | null;
  slug?: string;
  createdAt?: number;
}

export interface GateEntryLike {
  id: string;
  projectId?: string | null;
  projectName?: string | null;
  taskId?: string | null;
  taskTitle?: string | null;
  summary?: string | null;
  gateType?: string | null;
  onApprove?: string | null;
  artifactIds?: string[];
  createdAt?: number;
}

export interface BlockerEntryLike {
  id: string;
  projectId?: string | null;
  projectName?: string | null;
  taskId?: string | null;
  taskTitle?: string | null;
  reason?: string | null;
  category?: string | null;
  suggestedOptions?: string[];
  createdAt?: number;
}

export interface NeedsYouHandlers {
  resolveDispatch?: (
    projectId: string,
    messageId: string,
    payload: { choice?: string; freeText?: string },
  ) => Promise<void> | void;
  answerWorkItem?: (
    projectId: string,
    itemId: string,
    payload: { choice?: string; freeText?: string },
  ) => Promise<void> | void;
  decideEvolution?: (
    proposalId: string,
    action: "approve" | "reject",
  ) => Promise<void> | void;
  actOrgDelivery?: (
    messageId: string,
    action: "read" | "act" | "dismiss",
    expectedVersion?: number,
  ) => Promise<void> | void;
  decideMemberProposal?: (
    projectId: string,
    proposalId: string,
    decision: "approved" | "rejected",
  ) => Promise<void> | void;
  decideGate?: (
    gateId: string,
    decision: "approved" | "changes_requested" | "rejected",
  ) => Promise<void> | void;
  openBlocker?: (projectId: string | null, blockerId: string, taskId?: string | null) => void;
}

export interface BuildNeedsYouQueueInput {
  dispatchInbox?: ReadonlyArray<DispatchInboxEntryLike>;
  orgInbox?: OrgInboxLike | null;
  evolution?: ReadonlyArray<EvolutionProposalEntryLike>;
  workItems?: ReadonlyArray<WorkItemNeedsYouEntryLike>;
  gates?: ReadonlyArray<GateEntryLike>;
  blockers?: ReadonlyArray<BlockerEntryLike>;
  handlers?: NeedsYouHandlers;
}

function mapRawOptions(
  raw?: ReadonlyArray<{ id?: string; label: string; description?: string; recommended?: boolean }>,
): NeedsYouOption[] {
  if (!raw || raw.length === 0) return [];
  return raw.map((opt, idx) => ({
    label: opt.label,
    value: opt.label,
    tone: idx === 0 ? "primary" : "neutral",
    ...(opt.description ? { description: opt.description } : {}),
    ...(opt.recommended ? { recommended: true } : {}),
  }));
}

const LIFECYCLE_STAGE_LABELS: Record<string, string> = {
  backlog: "规划池",
  planning: "方案规划",
  executing: "执行中",
  reviewing: "待验收",
  completed: "已完成",
  needs_you: "待拍板",
  blocked: "受阻",
  waiting: "等待前置",
  planned: "待开始",
  in_progress: "进行中",
  review: "审阅中",
  done: "已完成",
};

function readPresetFromAvatar(avatar?: Record<string, unknown> | null): string | null {
  if (!avatar) return null;
  const candidate = avatar.presetId ?? avatar.avatarId;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}

function noop(): void {
  // no-op fallback when handler is omitted
}

export function stripRepeatedIdPrefix(prefix: string, rawId: string): string {
  const token = `${prefix}:`;
  let core = rawId.trim();
  while (core.startsWith(token)) {
    core = core.slice(token.length);
  }
  return core;
}

export function ensurePrefixedId(prefix: string, rawId: string): string {
  const core = stripRepeatedIdPrefix(prefix, rawId);
  return `${prefix}:${core}`;
}

/**
 * 统一跨项目「待我拍板」队列归并、去重与排序纯函数（plan §3.3 P1-A / api-gaps G-02）。
 *
 * - 去重：同一工作项同时出现在 workItems 与 orgInbox.needsYouItems 时仅保留一次；
 *   被工作项 needsYouPayload.dispatchMessageId 关联的 dispatch 决策卡不再重复展示。
 * - 排序：createdAt 降序（最新在前），相同时间戳按 id 字典序稳定排序。
 */
export type ProjectRailSignal = "waiting_for_user" | "running" | "idle";

export interface ProjectAttentionSummary {
  projectId: string;
  needsYouCount: number;
  hasNeedsYou: boolean;
  isRunning: boolean;
  runningCount: number;
  signal: ProjectRailSignal;
}

export interface BuildProjectAttentionMapInput {
  projects: ReadonlyArray<{ id: string }>;
  needsYouItems?: ReadonlyArray<Pick<NeedsYouItem, "projectId" | "source"> & { id?: string }>;
  suppressedIds?: ReadonlySet<string> | ReadonlyArray<string>;
  overviewProjects?: ReadonlyArray<{
    pulse: { id?: string; projectId?: string; runningCount?: number; status?: string };
    runningMembers?: ReadonlyArray<unknown>;
    needsYouCount?: number;
  }>;
  dispatchProjects?: ReadonlyArray<{
    projectId: string;
    pendingDecisionCount?: number;
    runningCount?: number;
    activeWorkersCount?: number;
    status?: string;
  }>;
}

/**
 * 统一跨项目 ProjectRail / GlobalSidebar / GlobalOverview / MobileNavDrawer 的状态点与待拍板口径。
 * 优先级：waiting_for_user（含 work_item needs_you、dispatch 决策、org 提案/消息等）> running > idle。
 */
export function buildProjectAttentionMap(
  input: BuildProjectAttentionMapInput,
): Record<string, ProjectAttentionSummary> {
  const suppressedSet =
    input.suppressedIds instanceof Set
      ? input.suppressedIds
      : input.suppressedIds
        ? new Set(input.suppressedIds)
        : null;
  const queueCountByProject = new Map<string, number>();
  const suppressedCountByProject = new Map<string, number>();
  for (const item of input.needsYouItems ?? []) {
    if (!item.projectId) continue;
    queueCountByProject.set(
      item.projectId,
      (queueCountByProject.get(item.projectId) ?? 0) + 1,
    );
    if (suppressedSet && item.id && suppressedSet.has(item.id)) {
      suppressedCountByProject.set(
        item.projectId,
        (suppressedCountByProject.get(item.projectId) ?? 0) + 1,
      );
    }
  }

  const overviewByProject = new Map<
    string,
    NonNullable<BuildProjectAttentionMapInput["overviewProjects"]>[number]
  >();
  for (const card of input.overviewProjects ?? []) {
    const pid = card.pulse.projectId || card.pulse.id;
    if (pid) overviewByProject.set(pid, card);
  }

  const dispatchByProject = new Map<
    string,
    NonNullable<BuildProjectAttentionMapInput["dispatchProjects"]>[number]
  >();
  for (const dp of input.dispatchProjects ?? []) {
    if (dp.projectId) dispatchByProject.set(dp.projectId, dp);
  }

  const allIds = new Set<string>();
  for (const p of input.projects) allIds.add(p.id);
  for (const pid of queueCountByProject.keys()) allIds.add(pid);
  for (const pid of overviewByProject.keys()) allIds.add(pid);
  for (const pid of dispatchByProject.keys()) allIds.add(pid);

  const result: Record<string, ProjectAttentionSummary> = {};
  for (const pid of allIds) {
    const card = overviewByProject.get(pid);
    const dp = dispatchByProject.get(pid);
    const rawNeedsYouCount = Math.max(
      queueCountByProject.get(pid) ?? 0,
      card?.needsYouCount ?? 0,
      dp?.pendingDecisionCount ?? 0,
    );
    const needsYouCount = Math.max(
      0,
      rawNeedsYouCount - (suppressedCountByProject.get(pid) ?? 0),
    );
    const hasNeedsYou = needsYouCount > 0;
    const cardBotRunningCount = card?.runningMembers?.length ?? 0;
    const dpRunningCount = dp
      ? typeof dp.runningCount === "number"
        ? dp.runningCount
        : (dp.activeWorkersCount ?? 0)
      : 0;
    const runningCount = dp
      ? Math.max(dpRunningCount, cardBotRunningCount)
      : Math.max(card?.pulse.runningCount ?? 0, cardBotRunningCount);
    const isRunning = dp
      ? dpRunningCount > 0 ||
        cardBotRunningCount > 0 ||
        dp.status === "working" ||
        dp.status === "planning"
      : runningCount > 0 ||
        card?.pulse.status === "working" ||
        card?.pulse.status === "planning";
    const signal: ProjectRailSignal = hasNeedsYou
      ? "waiting_for_user"
      : isRunning
        ? "running"
        : "idle";
    result[pid] = {
      projectId: pid,
      needsYouCount,
      hasNeedsYou,
      isRunning,
      runningCount,
      signal,
    };
  }
  return result;
}

export function buildNeedsYouQueue(
  input: BuildNeedsYouQueueInput = {},
): NeedsYouItem[] {
  const handlers = input.handlers ?? {};
  const byId = new Map<string, NeedsYouItem>();
  const linkedDispatchIds = new Set<string>();
  const seenDeliveryIds = new Set<string>();

  const registerWorkItem = (item: WorkItemNeedsYouEntryLike) => {
    const rawId = stripRepeatedIdPrefix("work_item", item.id);
    const id = ensurePrefixedId("work_item", item.id);
    const linked = item.needsYouPayload?.dispatchMessageId?.trim();
    if (linked) {
      linkedDispatchIds.add(stripRepeatedIdPrefix("dispatch", linked));
    }
    if (byId.has(id)) return;
    const rawOptions =
      item.options && item.options.length > 0
        ? item.options
        : item.needsYouPayload?.options ?? [];
    const key =
      item.key?.trim() || (typeof item.number === "number" ? `WI-${item.number}` : null);
    const summary =
      item.summary?.trim() ||
      item.needsYouPayload?.comment?.trim() ||
      item.question?.trim() ||
      item.needsYouPayload?.question?.trim() ||
      item.descriptionMd?.trim().slice(0, 140) ||
      "";
    byId.set(id, {
      id,
      source: "work_item",
      rawEntityId: rawId,
      workItemId: rawId,
      dispatchMessageId: linked || null,
      priority: item.priority ?? null,
      projectId: item.projectId,
      projectName: item.projectName?.trim() || item.projectId,
      itemKey: key,
      title: item.title,
      summary,
      rationale: item.needsYouPayload?.question?.trim() || null,
      avatarPresetId: readPresetFromAvatar(item.assignee?.avatar) ?? readPresetFromAvatar(item.owner?.avatar) ?? "b01",
      authorName: item.assignee?.displayName?.trim() || item.owner?.displayName?.trim() || "项目总管",
      question: item.question?.trim() || item.needsYouPayload?.question?.trim() || null,
      bodyMd: item.descriptionMd?.trim() || null,
      blockedReason: item.blockedReason?.trim() || null,
      stageLabel:
        (item.lifecycleStage ? LIFECYCLE_STAGE_LABELS[item.lifecycleStage] ?? item.lifecycleStage : null) ||
        (item.status ? LIFECYCLE_STAGE_LABELS[item.status] ?? item.status : null) ||
        "待拍板",
      options: mapRawOptions(rawOptions),
      createdAt: item.createdAt ?? item.updatedAt ?? 0,
      respond: (choice, freeText) =>
        handlers.answerWorkItem
          ? handlers.answerWorkItem(item.projectId, rawId, {
              choice: choice || undefined,
              freeText: freeText?.trim() || undefined,
            })
          : noop(),
    });
  };

  for (const wi of input.workItems ?? []) {
    registerWorkItem(wi);
  }
  for (const wi of input.orgInbox?.needsYouItems ?? []) {
    registerWorkItem(wi);
  }

  for (const dm of input.dispatchInbox ?? []) {
    const rawMsgId = stripRepeatedIdPrefix("dispatch", dm.messageId);
    if (linkedDispatchIds.has(rawMsgId)) continue;
    const id = ensurePrefixedId("dispatch", dm.messageId);
    if (byId.has(id)) continue;
    const isGlobal = dm.scope === "global" || dm.projectId === "__studio_global__";
    byId.set(id, {
      id,
      source: "dispatch_decision",
      rawEntityId: rawMsgId,
      dispatchMessageId: rawMsgId,
      workItemId: dm.workItemId ?? null,
      taskId: dm.workerJobId ?? null,
      projectId: isGlobal ? null : dm.projectId,
      projectName: isGlobal ? "工作室通用" : dm.projectName?.trim() || dm.projectId,
      itemKey: null,
      title: dm.title?.trim() || "待拍板决策",
      summary: dm.prompt?.trim() || "",
      avatarPresetId: "b01",
      authorName: "项目总管",
      question: dm.prompt?.trim() || null,
      stageLabel: isGlobal ? "全局调度决策" : "项目调度决策",
      mergeConflictBrief: dm.mergeConflictBrief ?? null,
      conflictingFiles: dm.conflictingFiles,
      options: mapRawOptions(dm.options),
      createdAt: dm.createdAt ?? 0,
      respond: (choice, freeText) =>
        handlers.resolveDispatch
          ? handlers.resolveDispatch(dm.projectId, rawMsgId, {
              choice: choice || undefined,
              freeText: freeText?.trim() || undefined,
            })
          : noop(),
    });
  }

  for (const evo of input.evolution ?? []) {
    const rawId = stripRepeatedIdPrefix("evolution", evo.id);
    const id = ensurePrefixedId("evolution", evo.id);
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      source: "evolution",
      rawEntityId: rawId,
      taskId: evo.sourceJobId ?? null,
      projectId: evo.projectId ?? null,
      projectName: evo.projectName?.trim() || (evo.projectId ?? "工作室通用"),
      itemKey: "EVO",
      title: evo.title?.trim() || "自进化提案",
      summary: evo.summary?.trim() || "",
      rationale: evo.rationale?.trim() || null,
      bodyMd: evo.rationale?.trim() || evo.summary?.trim() || null,
      authorName: "自进化引擎",
      stageLabel: evo.proposalKind ? `提案 · ${evo.proposalKind}` : "待审批提案",
      proposalMeta: {
        proposalKind: evo.proposalKind,
        triggerKind: evo.triggerKind,
        verificationStatus: evo.verificationStatus,
        verificationLog: evo.verificationLog,
        targetRef: evo.targetRef ?? null,
        slug: evo.slug,
      },
      avatarPresetId: "b04",
      options: [
        { label: "采纳", value: "approve", tone: "primary" },
        { label: "忽略", value: "reject", tone: "neutral" },
      ],
      createdAt: evo.createdAt ?? 0,
      respond: (choice) =>
        handlers.decideEvolution
          ? handlers.decideEvolution(rawId, choice === "reject" ? "reject" : "approve")
          : noop(),
    });
  }

  for (const prop of input.orgInbox?.pendingMemberProposals ?? []) {
    const rawId = stripRepeatedIdPrefix("org_proposal", prop.id);
    const id = ensurePrefixedId("org_proposal", prop.id);
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      source: "org_proposal",
      rawEntityId: rawId,
      projectId: prop.projectId,
      projectName: prop.projectName?.trim() || prop.projectId,
      itemKey: "成员提议",
      title: `新增成员：${prop.displayName}`,
      summary: prop.purposeMd?.trim() || "审批后将创建该项目成员。",
      bodyMd: prop.purposeMd?.trim() || null,
      authorName: "组织治理",
      stageLabel: "待审批成员",
      avatarPresetId: "b02",
      options: [
        { label: "批准创建", value: "approved", tone: "primary" },
        { label: "拒绝", value: "rejected", tone: "neutral" },
      ],
      createdAt: prop.createdAt ?? 0,
      respond: (choice) =>
        handlers.decideMemberProposal
          ? handlers.decideMemberProposal(
              prop.projectId,
              rawId,
              choice === "rejected" ? "rejected" : "approved",
            )
          : noop(),
    });
  }

  for (const del of input.orgInbox?.deliveries ?? []) {
    const rawMsgId = stripRepeatedIdPrefix(
      "org_message",
      del.delivery.messageId || del.message.id || del.delivery.id,
    );
    const rawDeliveryId = stripRepeatedIdPrefix("org_message", del.delivery.id);
    const id = ensurePrefixedId("org_message", rawMsgId);
    if (
      byId.has(id) ||
      (rawDeliveryId && seenDeliveryIds.has(rawDeliveryId))
    ) {
      continue;
    }
    if (rawDeliveryId) seenDeliveryIds.add(rawDeliveryId);
    seenDeliveryIds.add(rawMsgId);
    byId.set(id, {
      id,
      source: "org_message",
      rawEntityId: rawMsgId,
      threadId: del.delivery.threadId ?? del.message.threadId ?? null,
      workItemId: del.message.workItemId ?? null,
      projectId: del.delivery.projectId,
      projectName: del.projectName?.trim() || del.delivery.projectId,
      itemKey: del.threadTitle?.trim() || "消息",
      title: del.message.subject?.trim() || "协作提醒",
      summary: (del.message.bodyMd ?? "").trim().slice(0, 140),
      bodyMd: (del.message.bodyMd ?? "").trim() || null,
      authorName: del.message.authorDisplayName?.trim() || "团队成员",
      stageLabel: del.threadTitle?.trim() ? `频道 · ${del.threadTitle.trim()}` : "协作消息",
      avatarPresetId: "b05",
      options: [
        { label: "已处理", value: "act", tone: "primary" },
        { label: "已读", value: "read", tone: "neutral" },
        { label: "忽略", value: "dismiss", tone: "neutral" },
      ],
      createdAt: del.message.createdAt ?? 0,
      respond: (choice) => {
        const action =
          choice === "act" || choice === "dismiss" ? choice : "read";
        return handlers.actOrgDelivery
          ? handlers.actOrgDelivery(rawMsgId, action, del.delivery.version)
          : noop();
      },
    });
  }

  for (const gate of input.gates ?? []) {
    const rawId = stripRepeatedIdPrefix("gate", gate.id);
    const id = ensurePrefixedId("gate", gate.id);
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      source: "gate",
      rawEntityId: rawId,
      taskId: gate.taskId ?? null,
      projectId: gate.projectId ?? null,
      projectName: gate.projectName?.trim() || gate.projectId || "工作室",
      itemKey: "门禁",
      title: gate.taskTitle?.trim() || "门禁审批",
      summary: gate.summary?.trim() || "等待人工确认是否放行。",
      bodyMd: gate.summary?.trim() || null,
      authorName: "验收门禁",
      stageLabel: gate.onApprove === "complete_task" ? "满意即完成" : "待验收放行",
      artifactIds: gate.artifactIds,
      avatarPresetId: "b04",
      options: [
        { label: "通过", value: "approved", tone: "primary" },
        { label: "要求修改", value: "changes_requested", tone: "neutral" },
        { label: "拒绝", value: "rejected", tone: "danger" },
      ],
      createdAt: gate.createdAt ?? 0,
      respond: (choice) => {
        const decision =
          choice === "changes_requested" || choice === "rejected"
            ? choice
            : "approved";
        return handlers.decideGate ? handlers.decideGate(rawId, decision) : noop();
      },
    });
  }

  for (const blk of input.blockers ?? []) {
    const rawId = stripRepeatedIdPrefix("blocker", blk.id);
    const id = ensurePrefixedId("blocker", blk.id);
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      source: "blocker",
      rawEntityId: rawId,
      taskId: blk.taskId ?? null,
      projectId: blk.projectId ?? null,
      projectName: blk.projectName?.trim() || blk.projectId || "工作室",
      itemKey: "阻塞",
      title: blk.taskTitle?.trim() || "任务阻塞",
      summary: blk.reason?.trim() || "需要人工介入解除阻塞。",
      blockedReason: blk.reason?.trim() || null,
      suggestedOptions: blk.suggestedOptions,
      authorName: "执行异常",
      stageLabel: blk.category ? `阻塞 · ${blk.category}` : "阻塞排障",
      avatarPresetId: "b03",
      options: [{ label: "前往处理", value: "open", tone: "primary" }],
      createdAt: blk.createdAt ?? 0,
      respond: () =>
        handlers.openBlocker
          ? blk.taskId !== undefined
            ? handlers.openBlocker(blk.projectId ?? null, rawId, blk.taskId)
            : handlers.openBlocker(blk.projectId ?? null, rawId)
          : noop(),
    });
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (b.createdAt !== a.createdAt) {
      return b.createdAt - a.createdAt;
    }
    return a.id.localeCompare(b.id);
  });
}

/** Project-level decision sources surfaced in ProjectNeedsYouStrip (excludes global studio items & notifications). */
export const PROJECT_WORK_DECISION_SOURCES: ReadonlySet<NeedsYouSource> = new Set([
  "work_item",
  "dispatch_decision",
  "org_proposal",
  "gate",
  "blocker",
]);

export interface FilterNeedsYouItemsOptions {
  snoozedIds?: ReadonlySet<string> | ReadonlyArray<string>;
  pendingHiddenIds?: ReadonlySet<string> | ReadonlyArray<string>;
  sources?: ReadonlySet<NeedsYouSource>;
  includeGlobal?: boolean;
}

function toStringSet(
  input?: ReadonlySet<string> | ReadonlyArray<string>,
): ReadonlySet<string> | null {
  if (!input) return null;
  if (Array.isArray(input)) {
    return input.length > 0 ? new Set(input) : null;
  }
  return input as ReadonlySet<string>;
}

/** Deduplicates NeedsYouItems by id and linked dispatchMessageId (preferring work_item over dispatch_decision). */
export function dedupeNeedsYouItems(
  items: ReadonlyArray<NeedsYouItem>,
): NeedsYouItem[] {
  const linkedDispatchIds = new Set<string>();
  for (const item of items) {
    if (item.source === "work_item" && item.dispatchMessageId) {
      linkedDispatchIds.add(stripRepeatedIdPrefix("dispatch", item.dispatchMessageId));
    }
  }
  const seen = new Set<string>();
  const out: NeedsYouItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    if (item.source === "dispatch_decision") {
      const dmId = stripRepeatedIdPrefix("dispatch", item.rawEntityId ?? item.id);
      if (linkedDispatchIds.has(dmId)) continue;
    }
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** Filters out snoozed and optimistically pending-hidden items, plus optional source scoping. */
export function filterVisibleNeedsYouItems(
  items: ReadonlyArray<NeedsYouItem>,
  options: FilterNeedsYouItemsOptions = {},
): NeedsYouItem[] {
  const snoozed = toStringSet(options.snoozedIds);
  const hidden = toStringSet(options.pendingHiddenIds);
  const deduped = dedupeNeedsYouItems(items);
  return deduped.filter((item) => {
    if (snoozed?.has(item.id)) return false;
    if (hidden?.has(item.id)) return false;
    if (options.sources && !options.sources.has(item.source)) return false;
    if (options.includeGlobal === false && !item.projectId) return false;
    return true;
  });
}

/** Shared project-scoped decision filter for ProjectNeedsYouStrip and NeedsYouQueuePane. */
export function filterProjectNeedsYouItems(
  items: ReadonlyArray<NeedsYouItem>,
  projectId: string | null | undefined,
  options: Omit<FilterNeedsYouItemsOptions, "includeGlobal"> = {},
): NeedsYouItem[] {
  if (!projectId || projectId === "all") return [];
  const scoped = filterVisibleNeedsYouItems(items, {
    ...options,
    sources: options.sources ?? PROJECT_WORK_DECISION_SOURCES,
    includeGlobal: false,
  });
  return scoped.filter((item) => item.projectId === projectId);
}
