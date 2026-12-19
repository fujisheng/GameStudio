import {
  CHAT_MESSAGE_MAX_QUOTES,
  extractChatQuotesFromPayload,
  type ChatQuote,
  type ChatQuoteIntent,
  type ChatQuoteSourceSession,
  type ChatQuoteTargetKind,
  type ExplorePlan,
} from "@gamestudio/protocol";
import type {
  DispatchMessage,
  StudioGlobalDispatchMessage,
  WorkerStreamEntry,
} from "./api";

export const CHAT_QUOTE_KIND_LABEL: Readonly<Record<ChatQuoteTargetKind, string>> =
  {
    user_message: "制作人消息",
    assistant_message: "总控回复",
    decision_card: "决策确认卡",
    outcome_card: "成果验收卡",
    progress_capsule: "跨项目进度卡",
    error_card: "异常提示卡",
    status_card: "执行状态卡",
    worker_card: "Worker 任务卡",
    explore_plan: "探索方案草案",
    worker_assistant: "Worker 回复",
    worker_user: "制作人纠偏",
    worker_progress: "阶段汇报",
    worker_origin: "任务目标",
    worker_tool: "工具执行输出",
    task_report: "任务报告",
    wiki_doc: "Wiki 文档",
    process_artifact: "过程产物",
  };

export const CHAT_QUOTE_INTENT_META: Readonly<
  Record<ChatQuoteIntent, { label: string; shortLabel: string; hint: string }>
> = {
  default: {
    label: "引用上下文",
    shortLabel: "引用",
    hint: "附带此原文上下文随本条消息发出",
  },
  task: {
    label: "转为任务",
    shortLabel: "转任务",
    hint: "要求总控或 Worker 按此引用直接生成或修改任务",
  },
  note: {
    label: "仅作注释",
    shortLabel: "注释",
    hint: "仅做批注或讨论背景参考，不直接触发代码改动",
  },
};

export function cycleChatQuoteIntent(current: ChatQuoteIntent): ChatQuoteIntent {
  if (current === "default") return "task";
  if (current === "task") return "note";
  return "default";
}

function makeQuoteId(): string {
  return `qt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeExcerpt(raw: string, maxLen = 800): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

/**
 * 格式化引用头部标题：仅当存在与 sourceLabel 不同的语义标题时才拼接展示，避免重复文案。
 */
export function formatChatQuoteHeader(
  quote: Pick<ChatQuote, "sourceLabel" | "title">,
): string {
  const source = quote.sourceLabel.trim();
  const title = quote.title?.trim() ?? "";
  if (!title || title === source) {
    return source;
  }
  return `${source} · ${title}`;
}

function getElementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

const VALID_TARGET_KINDS = new Set<ChatQuoteTargetKind>([
  "user_message",
  "assistant_message",
  "decision_card",
  "outcome_card",
  "progress_capsule",
  "error_card",
  "status_card",
  "worker_card",
  "explore_plan",
  "worker_assistant",
  "worker_user",
  "worker_progress",
  "worker_origin",
  "worker_tool",
  "task_report",
  "wiki_doc",
  "process_artifact",
]);

function parseTargetKindAttr(raw: string | null): ChatQuoteTargetKind {
  if (raw && VALID_TARGET_KINDS.has(raw as ChatQuoteTargetKind)) {
    return raw as ChatQuoteTargetKind;
  }
  return "assistant_message";
}

/**
 * 从当前浏览器划词 Selection 提取所属消息/卡片的锚点、摘录及前后语境指纹。
 * 忽略跨多个消息气泡、选区过短（< 2 字符）或位于引用UI控制区内的选区。
 */
export function extractChatSelectionQuote(
  container: HTMLElement | null,
  selection: Selection | null,
  sourceSession: ChatQuoteSourceSession,
): ChatQuote | null {
  if (
    !container ||
    !selection ||
    selection.rangeCount === 0 ||
    selection.isCollapsed
  ) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }

  const startEl = getElementFromNode(range.startContainer);
  const endEl = getElementFromNode(range.endContainer);
  if (
    startEl?.closest("[data-quote-ignore-selection='true']") ||
    endEl?.closest("[data-quote-ignore-selection='true']")
  ) {
    return null;
  }

  const targetRoot = startEl?.closest(
    "[data-quote-target-id]",
  ) as HTMLElement | null;
  const endRoot = endEl?.closest(
    "[data-quote-target-id]",
  ) as HTMLElement | null;
  if (!targetRoot || (endRoot && endRoot !== targetRoot)) {
    return null;
  }

  const targetId = targetRoot.getAttribute("data-quote-target-id")?.trim();
  if (!targetId) {
    return null;
  }
  const targetKind = parseTargetKindAttr(
    targetRoot.getAttribute("data-quote-target-kind"),
  );
  const subTargetId =
    targetRoot.getAttribute("data-quote-sub-target-id")?.trim() || undefined;
  const sourceLabel =
    targetRoot.getAttribute("data-quote-source-label")?.trim() ||
    CHAT_QUOTE_KIND_LABEL[targetKind];
  const title =
    targetRoot.getAttribute("data-quote-title")?.trim() || undefined;

  const rawQuote = selection.toString().replace(/\s+/g, " ").trim();
  if (!rawQuote || rawQuote.length < 2) {
    return null;
  }
  const quoteText = normalizeExcerpt(rawQuote, 800);

  let prefixText: string | undefined;
  let suffixText: string | undefined;
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(targetRoot);
    preRange.setEnd(range.startContainer, range.startOffset);
    const preRaw = preRange.toString().replace(/\s+/g, " ").trim();
    if (preRaw) {
      prefixText = preRaw.slice(-36);
    }

    const postRange = document.createRange();
    postRange.selectNodeContents(targetRoot);
    postRange.setStart(range.endContainer, range.endOffset);
    const postRaw = postRange.toString().replace(/\s+/g, " ").trim();
    if (postRaw) {
      suffixText = postRaw.slice(0, 36);
    }
  } catch {
    // 跨复杂富文本节点失败时安全降级为纯文本引用
  }

  return {
    id: makeQuoteId(),
    sourceSession,
    scope: "selection",
    targetKind,
    targetId,
    ...(subTargetId ? { subTargetId } : {}),
    sourceLabel,
    ...(title ? { title } : {}),
    quoteText,
    ...(prefixText ? { prefixText } : {}),
    ...(suffixText ? { suffixText } : {}),
    intent: "default",
  };
}

interface CapsuleJobLike {
  id?: string;
  projectName?: string;
  projectId?: string;
  taskTitle?: string;
  roleLabel?: string;
  status?: string;
}

/**
 * 将项目总控或全局总控消息/卡片（整片/整卡）转换为结构化引用。
 */
export function buildDispatchMessageQuote(
  msg: Pick<
    DispatchMessage | StudioGlobalDispatchMessage,
    "id" | "role" | "kind" | "contentMd" | "payload"
  >,
  sourceSession: "project_dispatch" | "global_dispatch",
): ChatQuote {
  const payload = msg.payload ?? {};
  let targetKind: ChatQuoteTargetKind;
  let scope: ChatQuote["scope"];
  let sourceLabel: string;
  let title: string | undefined;
  let bodySource = msg.contentMd ?? "";

  if (msg.kind === "decision_card") {
    targetKind = "decision_card";
    scope = "card";
    sourceLabel = "决策确认卡";
    title =
      typeof payload.title === "string" && payload.title.trim()
        ? payload.title.trim()
        : "需要你的决策";
    const question =
      typeof payload.question === "string" && payload.question.trim()
        ? payload.question.trim()
        : msg.contentMd;
    bodySource = question || title;
  } else if (msg.kind === "outcome_card") {
    targetKind = "outcome_card";
    scope = "card";
    const anyFailed = Boolean(payload.anyFailed);
    sourceLabel =
      sourceSession === "global_dispatch"
        ? "跨项目成果汇总"
        : anyFailed
          ? "阶段汇报（部分受阻）"
          : "成果验收卡";
    title = undefined;
  } else if (msg.kind === "progress_capsule") {
    targetKind = "progress_capsule";
    scope = "card";
    sourceLabel = "跨项目调度进度";
    title = undefined;
    const jobs = Array.isArray(payload.jobs)
      ? (payload.jobs as CapsuleJobLike[])
      : [];
    const jobLines = jobs
      .slice(0, 4)
      .map((j) =>
        [j.projectName || j.projectId, j.roleLabel, j.taskTitle, j.status]
          .filter(Boolean)
          .join(" · "),
      )
      .filter(Boolean);
    bodySource = [bodySource.trim(), ...jobLines].filter(Boolean).join("；");
  } else if (msg.kind === "error") {
    targetKind = "error_card";
    scope = "card";
    sourceLabel = "异常提示卡";
  } else if (msg.role === "user") {
    targetKind = "user_message";
    scope = "message";
    sourceLabel = "制作人消息";
  } else {
    targetKind = "assistant_message";
    scope = "message";
    sourceLabel = sourceSession === "global_dispatch" ? "通用总控回复" : "总控回复";
  }

  const quoteText =
    normalizeExcerpt(bodySource, 800) || title || sourceLabel;

  return {
    id: makeQuoteId(),
    sourceSession,
    scope,
    targetKind,
    targetId: msg.id,
    sourceLabel,
    ...(title ? { title } : {}),
    quoteText,
    intent: "default",
  };
}

/**
 * 构建执行状态卡片（TurnExecutionStatusCard）的整卡引用。
 */
export function buildStatusCardQuote(params: {
  id?: string;
  sourceSession: "project_dispatch" | "global_dispatch";
  stageLabel: string;
  headline: string;
  detail?: string;
  activeWorkers?: ReadonlyArray<{ roleLabel: string; taskTitle: string }>;
}): ChatQuote {
  const workersDesc =
    params.activeWorkers && params.activeWorkers.length > 0
      ? `关联 Worker：${params.activeWorkers
          .slice(0, 4)
          .map((w) => `${w.roleLabel}(${w.taskTitle})`)
          .join("、")}`
      : "";
  const combined = [params.headline, params.detail, workersDesc]
    .filter((s) => Boolean(s && s.trim()))
    .join("；");

  return {
    id: makeQuoteId(),
    sourceSession: params.sourceSession,
    scope: "card",
    targetKind: "status_card",
    targetId: params.id ?? "turn-status-card",
    sourceLabel: "执行状态卡",
    title: `${params.stageLabel} · ${params.headline}`.slice(0, 120),
    quoteText: normalizeExcerpt(combined, 800) || params.stageLabel,
    intent: "default",
  };
}

/**
 * 构建跨项目胶囊或状态卡内单个 Worker 任务条目的整卡引用。
 */
export function buildWorkerChipCardQuote(params: {
  sourceSession: "project_dispatch" | "global_dispatch";
  parentCardId: string;
  workerId: string;
  projectName?: string;
  roleLabel: string;
  taskTitle: string;
  status?: string;
  livePhaseText?: string | null;
}): ChatQuote {
  const summary = [
    params.projectName,
    params.roleLabel,
    params.taskTitle,
    params.livePhaseText || params.status,
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    id: makeQuoteId(),
    sourceSession: params.sourceSession,
    scope: "card",
    targetKind: "worker_card",
    targetId: params.parentCardId,
    subTargetId: params.workerId,
    sourceLabel: "Worker 任务卡",
    title: `${params.roleLabel} · ${params.taskTitle}`.slice(0, 120),
    quoteText: normalizeExcerpt(summary, 600) || params.taskTitle,
    intent: "default",
  };
}

/**
 * 构建只读探索方案草案卡片（ExplorePlan）的整卡引用。
 */
export function buildExplorePlanQuote(
  plan: Pick<ExplorePlan, "id" | "title" | "summary" | "goals">,
): ChatQuote {
  const goalsSummary =
    plan.goals.length > 0 ? `目标：${plan.goals.slice(0, 3).join("；")}` : "";
  const body = [plan.summary, goalsSummary].filter(Boolean).join(" | ");
  return {
    id: makeQuoteId(),
    sourceSession: "project_dispatch",
    scope: "card",
    targetKind: "explore_plan",
    targetId: `explore-plan:${plan.id}`,
    sourceLabel: "探索方案草案",
    title: plan.title,
    quoteText: normalizeExcerpt(body || plan.title, 800),
    intent: "default",
  };
}

/**
 * 将子 Worker 会话流单条消息/进度/目标转换为整片引用。
 */
export function buildWorkerEntryQuote(
  entry: Pick<WorkerStreamEntry, "id" | "kind" | "subject" | "body" | "toolTitle">,
  options?: { roleLabel?: string; taskTitle?: string },
): ChatQuote {
  let targetKind: ChatQuoteTargetKind;
  let sourceLabel: string;
  if (entry.kind === "user_prompt" && entry.subject === "origin") {
    targetKind = "worker_origin";
    sourceLabel = "任务目标";
  } else if (entry.kind === "user_prompt") {
    targetKind = "worker_user";
    sourceLabel = "制作人纠偏";
  } else if (entry.kind === "progress_report") {
    targetKind = "worker_progress";
    sourceLabel =
      entry.subject === "plan"
        ? "执行计划"
        : entry.subject === "ready" || entry.subject === "report"
          ? "阶段总结"
          : entry.subject === "failed" || entry.subject === "blocked"
            ? "执行受阻"
            : "进度汇报";
  } else if (entry.kind === "tool_call") {
    targetKind = "worker_tool";
    sourceLabel = "工具执行输出";
  } else {
    targetKind = "worker_assistant";
    sourceLabel = options?.roleLabel ? `${options.roleLabel} 回复` : "Worker 回复";
  }

  const rawBody = entry.body?.trim() || entry.toolTitle?.trim() || sourceLabel;
  return {
    id: makeQuoteId(),
    sourceSession: "worker_session",
    scope: "message",
    targetKind,
    targetId: entry.id,
    sourceLabel,
    ...(entry.toolTitle ? { title: entry.toolTitle } : {}),
    quoteText: normalizeExcerpt(rawBody, 800) || sourceLabel,
    intent: "default",
  };
}

/**
 * 构建整份任务报告卡片的结构化引用（用于报告列表卡右键 / 汇总页报告卡右键 / 检查栏报告右键）。
 */
export function buildTaskReportCardQuote(params: {
  taskId: string;
  title: string;
  roleLabel?: string;
  summary?: string | null;
  projectId?: string | null;
}): ChatQuote {
  const meta: Record<string, string> = {
    taskId: params.taskId,
  };
  if (params.projectId?.trim()) meta.projectId = params.projectId.trim();
  if (params.roleLabel?.trim()) meta.roleLabel = params.roleLabel.trim();

  const excerpt =
    normalizeExcerpt(params.summary ?? "", 800) ||
    params.title.trim() ||
    params.taskId;

  return {
    id: makeQuoteId(),
    sourceSession: "task_report",
    scope: "card",
    targetKind: "task_report",
    targetId: params.taskId,
    sourceLabel: "任务报告",
    title: params.title.trim() || params.taskId,
    quoteText: excerpt,
    meta,
    intent: "default",
  };
}

/**
 * 构建任务报告正文划词选区的结构化引用。
 */
export function buildTaskReportSelectionQuote(params: {
  taskId: string;
  reportTitle: string;
  quoteText: string;
  sectionKey?: string | null;
  sectionLabel?: string | null;
  prefixText?: string | null;
  suffixText?: string | null;
  projectId?: string | null;
}): ChatQuote {
  const meta: Record<string, string> = {
    taskId: params.taskId,
  };
  if (params.projectId?.trim()) meta.projectId = params.projectId.trim();
  if (params.sectionKey?.trim()) meta.sectionKey = params.sectionKey.trim();
  if (params.sectionLabel?.trim()) meta.sectionLabel = params.sectionLabel.trim();

  const cleanTitle = params.reportTitle.trim() || params.taskId;
  const fullTitle = params.sectionLabel?.trim()
    ? `${cleanTitle} · ${params.sectionLabel.trim()}`
    : cleanTitle;

  return {
    id: makeQuoteId(),
    sourceSession: "task_report",
    scope: "selection",
    targetKind: "task_report",
    targetId: params.taskId,
    ...(params.sectionKey?.trim() ? { subTargetId: params.sectionKey.trim() } : {}),
    sourceLabel: "任务报告",
    title: fullTitle.slice(0, 200),
    quoteText: normalizeExcerpt(params.quoteText, 800) || cleanTitle,
    ...(params.prefixText?.trim() ? { prefixText: params.prefixText.trim().slice(-120) } : {}),
    ...(params.suffixText?.trim() ? { suffixText: params.suffixText.trim().slice(0, 120) } : {}),
    meta,
    intent: "default",
  };
}

/**
 * 构建 Wiki 文档或过程产物卡片的结构化引用（用于左侧列表卡右键 / 正文右键）。
 */
export function buildWikiDocCardQuote(params: {
  path: string;
  title: string;
  excerpt?: string | null;
  projectId?: string | null;
  isProcessArtifact?: boolean;
  sourceTaskId?: string | null;
}): ChatQuote {
  const isProc = Boolean(params.isProcessArtifact);
  const meta: Record<string, string> = {
    docPath: params.path,
  };
  if (params.projectId?.trim()) meta.projectId = params.projectId.trim();
  if (params.sourceTaskId?.trim()) meta.sourceTaskId = params.sourceTaskId.trim();

  const excerpt =
    normalizeExcerpt(params.excerpt ?? "", 800) ||
    params.title.trim() ||
    params.path;

  return {
    id: makeQuoteId(),
    sourceSession: isProc ? "task_report" : "wiki_doc",
    scope: "card",
    targetKind: isProc ? "process_artifact" : "wiki_doc",
    targetId: params.path,
    sourceLabel: isProc ? "过程产物" : "Wiki 文档",
    title: params.title.trim() || params.path,
    quoteText: excerpt,
    meta,
    intent: "default",
  };
}

/**
 * 构建 Wiki 文档或过程产物正文划词选区的结构化引用。
 */
export function buildWikiDocSelectionQuote(params: {
  path: string;
  title: string;
  quoteText: string;
  sectionKey?: string | null;
  sectionLabel?: string | null;
  prefixText?: string | null;
  suffixText?: string | null;
  projectId?: string | null;
  isProcessArtifact?: boolean;
  sourceTaskId?: string | null;
}): ChatQuote {
  const isProc = Boolean(params.isProcessArtifact);
  const meta: Record<string, string> = {
    docPath: params.path,
  };
  if (params.projectId?.trim()) meta.projectId = params.projectId.trim();
  if (params.sourceTaskId?.trim()) meta.sourceTaskId = params.sourceTaskId.trim();
  if (params.sectionKey?.trim()) meta.sectionKey = params.sectionKey.trim();
  if (params.sectionLabel?.trim()) meta.sectionLabel = params.sectionLabel.trim();

  const cleanTitle = params.title.trim() || params.path;
  const fullTitle = params.sectionLabel?.trim()
    ? `${cleanTitle} · ${params.sectionLabel.trim()}`
    : cleanTitle;

  return {
    id: makeQuoteId(),
    sourceSession: isProc ? "task_report" : "wiki_doc",
    scope: "selection",
    targetKind: isProc ? "process_artifact" : "wiki_doc",
    targetId: params.path,
    ...(params.sectionKey?.trim() ? { subTargetId: params.sectionKey.trim() } : {}),
    sourceLabel: isProc ? "过程产物" : "Wiki 文档",
    title: fullTitle.slice(0, 200),
    quoteText: normalizeExcerpt(params.quoteText, 800) || cleanTitle,
    ...(params.prefixText?.trim() ? { prefixText: params.prefixText.trim().slice(-120) } : {}),
    ...(params.suffixText?.trim() ? { suffixText: params.suffixText.trim().slice(0, 120) } : {}),
    meta,
    intent: "default",
  };
}

/** 判断事件目标是否落在交互控件或可编辑元素内，避免拦截原生右键/点击选中 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof Node === "undefined") return false;
  const node = target as Node;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!el) return false;
  return Boolean(
    el.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ),
  );
}

/** 判断卡片左键点击是否应被忽略（落在按钮/链接/输入框或刚完成拖选文本） */
export function shouldIgnoreCardSelectClick(event: {
  target: EventTarget | null;
}): boolean {
  if (!event.target || typeof Node === "undefined") return false;
  const node = event.target as Node;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!el) return false;
  if (
    el.closest(
      'button, a, input, textarea, select, label, [role="button"], [role="menuitem"], [data-quote-ignore-selection="true"], [data-annotation-ui="true"]',
    )
  ) {
    return true;
  }
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
    return true;
  }
  return false;
}

/**
 * 将新引用并入待发送队列（同 targetId + subTargetId + quoteText 去重更新，并限制上限）。
 */
export function appendPendingChatQuote(
  current: ReadonlyArray<ChatQuote>,
  next: ChatQuote,
  maxQuotes = CHAT_MESSAGE_MAX_QUOTES,
): ChatQuote[] {
  const existingIdx = current.findIndex(
    (item) =>
      item.targetId === next.targetId &&
      (item.subTargetId ?? "") === (next.subTargetId ?? "") &&
      item.scope === next.scope &&
      item.quoteText === next.quoteText,
  );
  if (existingIdx >= 0) {
    const cloned = [...current];
    cloned[existingIdx] = {
      ...cloned[existingIdx]!,
      ...next,
      id: cloned[existingIdx]!.id,
    };
    return cloned;
  }
  if (current.length >= maxQuotes) {
    return [...current.slice(1), next];
  }
  return [...current, next];
}

export interface QuotedTargetSummary {
  state: "none" | "draft" | "referenced";
  draftCount: number;
  referencedCount: number;
  draftQuotes: ChatQuote[];
  referencedQuotes: ChatQuote[];
  referencingMessageIds: string[];
}

export type QuotedTargetIndex = Map<string, QuotedTargetSummary>;

const EMPTY_QUOTED_TARGET_SUMMARY: QuotedTargetSummary = {
  state: "none",
  draftCount: 0,
  referencedCount: 0,
  draftQuotes: [],
  referencedQuotes: [],
  referencingMessageIds: [],
};

/**
 * 统计历史已发送引用与当前输入框草稿引用，生成 O(1) 原文引用态索引。
 */
export function buildQuotedTargetIndex(
  messages: ReadonlyArray<{
    id: string;
    payload?: Record<string, unknown>;
    quotes?: ReadonlyArray<ChatQuote>;
  }>,
  pendingQuotes: ReadonlyArray<ChatQuote> = [],
): QuotedTargetIndex {
  const index: QuotedTargetIndex = new Map();

  const ensureEntry = (targetId: string): QuotedTargetSummary => {
    let entry = index.get(targetId);
    if (!entry) {
      entry = {
        state: "none",
        draftCount: 0,
        referencedCount: 0,
        draftQuotes: [],
        referencedQuotes: [],
        referencingMessageIds: [],
      };
      index.set(targetId, entry);
    }
    return entry;
  };

  for (const msg of messages) {
    const quotes =
      msg.quotes && msg.quotes.length > 0
        ? msg.quotes
        : extractChatQuotesFromPayload(msg.payload);
    for (const q of quotes) {
      const entry = ensureEntry(q.targetId);
      entry.referencedCount += 1;
      entry.referencedQuotes.push(q);
      if (!entry.referencingMessageIds.includes(msg.id)) {
        entry.referencingMessageIds.push(msg.id);
      }
    }
  }

  for (const q of pendingQuotes) {
    const entry = ensureEntry(q.targetId);
    entry.draftCount += 1;
    entry.draftQuotes.push(q);
  }

  for (const entry of index.values()) {
    entry.state =
      entry.draftCount > 0
        ? "draft"
        : entry.referencedCount > 0
          ? "referenced"
          : "none";
  }

  return index;
}

export function getQuotedTargetSummary(
  index: QuotedTargetIndex,
  targetId: string,
): QuotedTargetSummary {
  return index.get(targetId) ?? EMPTY_QUOTED_TARGET_SUMMARY;
}

/**
 * 在指定 DOM 容器内使用 TreeWalker 查找 quoteText 匹配的 Range（零 DOM 修改，供 CSS Custom Highlight API 使用）。
 */
export function findQuoteRangesInElement(
  el: HTMLElement | null,
  quoteText: string,
  prefixText?: string,
  suffixText?: string,
): Range[] {
  if (!el) return [];
  const cleanQuote = quoteText
    .replace(/…$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleanQuote.length < 2) return [];

  const textNodes: Array<{ node: Text; start: number; end: number }> = [];
  let normalizedText = "";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode() as Text | null;
  let lastWasSpace = false;

  // 逐字符映射归一化索引回真实 Text 节点位置，避免多空格/换行导致的错位
  const charMap: Array<{ node: Text; offset: number }> = [];
  while (cur) {
    const parentEl = cur.parentElement;
    if (!parentEl?.closest("[data-quote-ignore-selection='true']")) {
      const raw = cur.nodeValue ?? "";
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i]!;
        if (/\s/.test(ch)) {
          if (normalizedText.length > 0 && !lastWasSpace) {
            normalizedText += " ";
            charMap.push({ node: cur, offset: i });
            lastWasSpace = true;
          }
        } else {
          normalizedText += ch;
          charMap.push({ node: cur, offset: i });
          lastWasSpace = false;
        }
      }
      textNodes.push({
        node: cur,
        start: 0,
        end: raw.length,
      });
    }
    cur = walker.nextNode() as Text | null;
  }

  if (!normalizedText || charMap.length === 0) return [];

  const matches: number[] = [];
  let fromIndex = 0;
  while (fromIndex < normalizedText.length) {
    const foundAt = normalizedText.indexOf(cleanQuote, fromIndex);
    if (foundAt < 0) break;
    matches.push(foundAt);
    fromIndex = foundAt + Math.max(1, cleanQuote.length);
  }
  if (matches.length === 0) return [];

  let bestIndex = matches[0]!;
  if (matches.length > 1 && (prefixText || suffixText)) {
    const cleanPre = prefixText?.replace(/\s+/g, " ").trim().slice(-18) ?? "";
    const cleanSuf = suffixText?.replace(/\s+/g, " ").trim().slice(0, 18) ?? "";
    let bestScore = -1;
    for (const m of matches) {
      let score = 0;
      if (cleanPre) {
        const aroundPre = normalizedText.slice(Math.max(0, m - 40), m);
        if (aroundPre.includes(cleanPre)) score += 2;
      }
      if (cleanSuf) {
        const afterEnd = m + cleanQuote.length;
        const aroundSuf = normalizedText.slice(afterEnd, afterEnd + 40);
        if (aroundSuf.includes(cleanSuf)) score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIndex = m;
      }
    }
  }

  const startEntry = charMap[bestIndex];
  const endEntry = charMap[bestIndex + cleanQuote.length - 1];
  if (!startEntry || !endEntry) return [];

  try {
    const range = document.createRange();
    range.setStart(startEntry.node, startEntry.offset);
    range.setEnd(endEntry.node, endEntry.offset + 1);
    return [range];
  } catch {
    return [];
  }
}
