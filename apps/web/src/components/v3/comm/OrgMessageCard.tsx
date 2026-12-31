import { useState } from "react";
import {
  EXECUTION_PHASE_META,
  deriveExecutionPhaseFromLegacy,
  projectProgressCapsuleSummary,
  type ExecutionTelemetry,
  type ModelDegradationNotice,
  type OrgMessage,
  type SchedulingErrorCategory,
  type StructuredMention,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import { api, dispatchAttachmentUrl } from "../../../lib/api";
import { extractMentionsFromOrgMessage } from "../../../lib/mentions/parser";
import type { MentionMemberLike } from "../../../lib/mentions/types";
import type { MediaLightboxItem } from "../../../lib/media-viewer";
import { splitDiffFilePath } from "../../../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { InlineMediaThumbnail, MediaLightbox } from "../../media";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { StudioTooltip } from "../../ui/StudioTooltip";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { StudioSelect } from "../../ui/StudioSelect";
import { useIsCompactViewport } from "../../ui/Sheet";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface OrgMessageCardProps {
  projectId: string;
  message: OrgMessage;
  members?: ReadonlyArray<MentionMemberLike>;
  onMentionClick?: (mention: StructuredMention) => void;
  onOpenWorkItem?: (itemId: string) => void;
  onOpenDiff?: (taskId: string, filePath: string) => void;
  onOpenReport?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenExplorePlan?: (planId: string) => void;
  onResolveDecision?: (input: {
    messageId: string;
    decisionId?: string | null;
    choice: string;
    label?: string;
    note?: string;
  }) => void | Promise<void>;
  onActionDone?: () => void;
}

/** Formats token counts compactly for restrained inline telemetry badges. */
export function formatCompactTokens(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  if (safe >= 1_000_000) {
    const m = safe / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (safe >= 1_000) {
    const k = safe / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(safe);
}

interface ParsedReportLink {
  taskId: string;
  label: string;
}

interface ParsedProgressItem {
  jobId: string;
  title: string;
  roleLabel: string | null;
  status: string;
  ticketStatus: string | null;
  recoveryState: string | null;
  lastError: string | null;
  errorCategory: SchedulingErrorCategory | null;
  workspaceMode: WorkspaceModeV2 | null;
  telemetry: ExecutionTelemetry | null;
  degradedFrom: ModelDegradationNotice | null;
  checkoutPercent: number | null;
}

interface ParsedDecisionOption {
  value: string;
  label: string;
  description: string | null;
  tone: "primary" | "danger" | "neutral";
}

function readFirstNumber(obj: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return null;
}

function parseUsageSummary(payload: Record<string, unknown>): {
  coordTokens: number;
  workerTokens: number;
  cachedTokens: number;
  costUsd: number;
} | null {
  const nestedUsage =
    payload.usage && typeof payload.usage === "object"
      ? (payload.usage as Record<string, unknown>)
      : null;
  const nestedTokens =
    payload.tokens && typeof payload.tokens === "object"
      ? (payload.tokens as Record<string, unknown>)
      : null;
  const sources = [payload, nestedUsage, nestedTokens].filter(
    (s): s is Record<string, unknown> => s !== null,
  );
  const pick = (keys: readonly string[]) => {
    for (const src of sources) {
      const val = readFirstNumber(src, keys);
      if (val !== null) return Math.max(0, val);
    }
    return 0;
  };
  const coordTokens = pick(["totalCoordTokens", "coordTokens", "coordinationTokens", "coord"]);
  const workerTokens = pick(["totalWorkerTokens", "workerTokens", "executionTokens", "worker"]);
  const cachedTokens = pick(["totalCachedTokens", "cachedTokens", "cachedInputTokens", "cached"]);
  const costUsd = pick(["totalCostUsd", "costUsd", "estimatedCostUsd", "cost"]);
  if (coordTokens <= 0 && workerTokens <= 0 && costUsd <= 0) {
    return null;
  }
  return { coordTokens, workerTokens, cachedTokens, costUsd };
}

function parseReportLinks(payload: Record<string, unknown>): ParsedReportLink[] {
  const out: ParsedReportLink[] = [];
  if (Array.isArray(payload.reports)) {
    for (const entry of payload.reports.slice(0, 6)) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const taskId = readString(rec, ["taskId", "reportTaskId", "ticketId", "jobId", "id"]);
      if (!taskId) continue;
      const label = readString(rec, ["title", "label", "name"]) || "查看报告";
      out.push({ taskId, label });
    }
  }
  if (out.length === 0) {
    const singleTaskId = readString(payload, ["reportTaskId", "taskId", "ticketId"]);
    if (singleTaskId) {
      out.push({
        taskId: singleTaskId,
        label: readString(payload, ["reportTitle", "reportLabel"]) || "查看任务报告",
      });
    }
  }
  return out;
}

function parseProgressItems(payload: Record<string, unknown>): ParsedProgressItem[] {
  const rawList =
    Array.isArray(payload.evolvedSteps)
      ? payload.evolvedSteps
      : Array.isArray(payload.steps)
        ? payload.steps
        : Array.isArray(payload.items)
          ? payload.items
          : Array.isArray(payload.agents)
            ? payload.agents
            : Array.isArray(payload.tickets)
              ? payload.tickets
              : Array.isArray(payload.jobs)
                ? payload.jobs
                : [];
  const out: ParsedProgressItem[] = [];
  for (const entry of rawList.slice(0, 8)) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const jobId = readString(rec, ["jobId", "ticketId", "id"]);
    if (!jobId) continue;
    const telemetry =
      rec.telemetry && typeof rec.telemetry === "object"
        ? (rec.telemetry as ExecutionTelemetry)
        : null;
    const rawDegraded =
      rec.degradedFrom && typeof rec.degradedFrom === "object"
        ? (rec.degradedFrom as ModelDegradationNotice)
        : (telemetry?.degradedFrom ?? null);
    const rawCheckout =
      rec.checkoutProgress && typeof rec.checkoutProgress === "object"
        ? (rec.checkoutProgress as { percent?: unknown })
        : (telemetry?.checkoutProgress ?? null);
    const checkoutPercent =
      rawCheckout && typeof rawCheckout.percent === "number" && Number.isFinite(rawCheckout.percent)
        ? Math.max(0, Math.min(100, Math.round(rawCheckout.percent)))
        : null;
    const recoveryRec =
      rec.recovery && typeof rec.recovery === "object"
        ? (rec.recovery as Record<string, unknown>)
        : null;
    out.push({
      jobId,
      title: readString(rec, ["title", "taskTitle", "label", "name"]) || jobId,
      roleLabel: readString(rec, ["roleLabel", "role"]),
      status: readString(rec, ["status", "ticketStatus"]) || "in_progress",
      ticketStatus: readString(rec, ["ticketStatus"]),
      recoveryState: readString(rec, ["recoveryState"]) || (recoveryRec ? readString(recoveryRec, ["state"]) : null),
      lastError: readString(rec, ["lastError", "errorSummary"]) || (recoveryRec ? readString(recoveryRec, ["reason"]) : null),
      errorCategory: (readString(rec, ["errorCategory"]) as SchedulingErrorCategory | null) ?? telemetry?.errorCategory ?? null,
      workspaceMode: (readString(rec, ["workspaceMode"]) as WorkspaceModeV2 | null) ?? telemetry?.workspaceMode ?? null,
      telemetry,
      degradedFrom: rawDegraded,
      checkoutPercent,
    });
  }
  return out;
}

function parseDecisionOptions(raw: unknown): ParsedDecisionOption[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedDecisionOption[] = [];
  raw.forEach((entry, idx) => {
    if (typeof entry === "string") {
      const clean = entry.trim();
      if (clean) {
        out.push({
          value: `opt-${idx + 1}`,
          label: clean,
          description: null,
          tone: idx === 0 ? "primary" : "neutral",
        });
      }
      return;
    }
    if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      const label = readString(rec, ["label", "title", "name"]);
      if (!label) return;
      const value = readString(rec, ["value", "id"]) || `opt-${idx + 1}`;
      const description = readString(rec, ["description", "hint"]);
      const rawTone = readString(rec, ["tone"]);
      const tone: "primary" | "danger" | "neutral" =
        rawTone === "primary"
          ? "primary"
          : rawTone === "danger"
            ? "danger"
            : "neutral";
      out.push({ value, label, description, tone });
    }
  });
  return out;
}

function parseKeyPoints(payload: Record<string, unknown>): string[] {
  const raw =
    Array.isArray(payload.keyPoints)
      ? payload.keyPoints
      : Array.isArray(payload.points)
        ? payload.points
        : Array.isArray(payload.highlights)
          ? payload.highlights
          : Array.isArray(payload.findings)
            ? payload.findings
            : Array.isArray(payload.steps)
              ? payload.steps
              : [];
  const out: string[] = [];
  for (const entry of raw.slice(0, 6)) {
    if (typeof entry === "string" && entry.trim()) {
      out.push(entry.trim());
    } else if (entry && typeof entry === "object") {
      const text = readString(entry as Record<string, unknown>, ["text", "title", "summary", "label"]);
      if (text) out.push(text);
    }
  }
  return out;
}

interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
}

function readString(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function readNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function parseDiffLines(raw: unknown): DiffLine[] {
  if (!Array.isArray(raw)) return [];
  const out: DiffLine[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (typeof entry === "string") {
      if (entry.startsWith("+")) out.push({ kind: "add", text: entry });
      else if (entry.startsWith("-")) out.push({ kind: "del", text: entry });
      else out.push({ kind: "ctx", text: entry });
    } else if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      const text = typeof rec.text === "string" ? rec.text : "";
      const k = rec.kind === "add" || rec.kind === "del" ? rec.kind : "ctx";
      if (text) out.push({ kind: k, text });
    }
  }
  return out;
}

const STATUS_LABELS_ZH: Record<string, string> = {
  backlog: "待整理",
  planned: "已规划",
  ready: "就绪",
  queued: "排队中",
  starting: "启动中",
  active: "进行中",
  in_progress: "进行中",
  running: "运行中",
  needs_you: "待拍板",
  waiting_human: "待拍板",
  pending_decision: "待拍板",
  in_review: "待验收",
  waiting: "等待中",
  waiting_deps: "等待依赖",
  blocked: "阻塞中",
  ready_to_merge: "待合入",
  merging: "合入中",
  merge_blocked: "合入阻塞",
  changes_requested: "待修改",
  done: "已完成",
  completed: "已完成",
  succeeded: "已成功",
  merged: "已合入",
  resolved: "已决策",
  superseded: "已作废",
  drafting: "整理中",
  exploring: "探索中",
  converted: "已转工单",
  stopped: "已停止",
  interrupted: "已中断",
  failed: "失败",
  canceled: "已取消",
  cancelled: "已取消",
};

function formatStatusZh(status: string | null): string {
  if (!status) return "";
  return STATUS_LABELS_ZH[status.toLowerCase()] ?? status;
}

function statusToTone(status: string | null): StatusDotTone {
  switch ((status ?? "").toLowerCase()) {
    case "done":
    case "completed":
    case "succeeded":
    case "merged":
    case "resolved":
    case "converted":
      return "success";
    case "needs_you":
    case "waiting_human":
    case "pending_decision":
    case "in_review":
    case "waiting":
    case "waiting_deps":
    case "ready_to_merge":
      return "warning";
    case "blocked":
    case "merge_blocked":
    case "failed":
      return "danger";
    case "starting":
    case "active":
    case "in_progress":
    case "running":
    case "merging":
    case "drafting":
    case "exploring":
      return "accent";
    case "stopped":
    case "interrupted":
    case "superseded":
    case "canceled":
    case "cancelled":
    default:
      return "neutral";
  }
}

/** Formats token counts in human-readable Chinese units for guardrail alerts. */
function formatGuardrailTokensZh(val: number): string {
  const safe = Number.isFinite(val) ? Math.max(0, val) : 0;
  if (safe >= 10_000) {
    const wan = safe / 10_000;
    return `${Number.isInteger(wan) ? wan.toFixed(0) : wan.toFixed(1).replace(/\.0$/, "")} 万`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(safe));
}

function resolveGuardrailDisplayName(
  payload: Record<string, unknown>,
  bodyMd: string,
  members?: ReadonlyArray<MentionMemberLike>,
): string {
  const explicitName = readString(payload, ["botDisplayName", "displayName"]);
  if (explicitName) return explicitName;
  const memberId =
    readString(payload, ["botMemberId", "memberId"]) ??
    bodyMd.match(/成员\s+([^\s`]+)/)?.[1] ??
    null;
  if (memberId && members && members.length > 0) {
    const matched = members.find(
      (m) =>
        m.memberId === memberId ||
        (m as { id?: string }).id === memberId,
    );
    if (matched?.displayName?.trim()) return matched.displayName.trim();
  }
  if (memberId && !/^bot-[a-z-]+-[0-9a-f-]{12,}$/i.test(memberId) && !/[0-9a-f]{8}-[0-9a-f]{4}/i.test(memberId)) {
    return memberId;
  }
  return "机器人";
}

function parseGuardrailDetail(
  payload: Record<string, unknown>,
  bodyMd: string,
): Record<string, unknown> {
  if (payload.detail && typeof payload.detail === "object" && !Array.isArray(payload.detail)) {
    return payload.detail as Record<string, unknown>;
  }
  const match = bodyMd.match(/详情[:：]\s*(\{[\s\S]*\})/);
  if (match?.[1]) {
    try {
      const parsed = JSON.parse(match[1]) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed legacy detail JSON
    }
  }
  return {};
}

function parseCardMediaItems(
  projectId: string,
  payload: Record<string, unknown>,
): MediaLightboxItem[] {
  const out: MediaLightboxItem[] = [];
  const seen = new Set<string>();
  const pushEntry = (entry: unknown, idx: number) => {
    if (!entry || typeof entry !== "object") return;
    const rec = entry as Record<string, unknown>;
    const rawSrc = readString(rec, ["src", "url", "previewUrl", "thumbnailUrl", "thumbnailSrc"]);
    const attId = readString(rec, ["attachmentId", "id"]);
    const isImageFlag =
      rec.isImage === true ||
      Boolean(readString(rec, ["mimeType"])?.toLowerCase().startsWith("image/"));
    const src = rawSrc || (isImageFlag && attId ? dispatchAttachmentUrl(projectId, attId) : null);
    if (!src || seen.has(src)) return;
    seen.add(src);
    const title = readString(rec, ["alt", "title", "label", "name"]) || `预览图 ${idx + 1}`;
    out.push({
      id: attId || `card-media-${idx}`,
      src,
      thumbnailSrc: readString(rec, ["thumbnailSrc", "thumbnailUrl"]) ?? src,
      alt: title,
      title,
      mimeType: readString(rec, ["mimeType"]) ?? undefined,
    });
  };
  for (const key of ["evolvedMedia", "media", "screenshots", "previewImages", "images"]) {
    const arr = payload[key];
    if (Array.isArray(arr)) {
      arr.forEach((entry, idx) => pushEntry(entry, idx));
    }
  }
  if (Array.isArray(payload.attachments)) {
    payload.attachments.forEach((entry, idx) => {
      if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const mime = readString(rec, ["mimeType"]) ?? "";
        if (rec.isImage === true || mime.toLowerCase().startsWith("image/")) {
          pushEntry(entry, idx);
        }
      }
    });
  }
  return out;
}

function normalizeComparableText(raw: string): string {
  return raw.replace(/\s+/g, "").replace(/[「」“”"'`*_#.,，。：:·]/g, "").toLowerCase();
}

const AUTO_PROGRESS_BODY_RE = /^(?:执行进度[：:]|已派发\s*\d+\s*项|来自工作室通用调度[：:])/;
const AUTO_MERGE_BODY_RE = /^工单「.+?」已[\s\S]*?合入主干/;
const NON_PREVIEWABLE_TASK_TYPES = new Set([
  "docs",
  "doc",
  "copy",
  "copywriting",
  "frontend",
  "backend",
  "infra",
  "refactor",
  "chore",
  "qa",
  "ops",
  "research",
]);
const NON_PREVIEWABLE_TITLE_RE = /(?:文案|文档|重构|前端|后端|工程|修复|治理|测试|单测|配置|脚本|规范|调研)/;
const COMMIT_SHA_IN_TEXT_RE = /commit\s*`?([0-9a-f]{7,40})`?/i;

function normalizeOutcomeTitleForDedup(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:已合入主干|工单完成|任务完成|已完成|交付完成)[：:]\s*/, "")
    .replace(/[「」『』"'`]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function extractCommitShaFromBody(body: string | null | undefined): string | null {
  if (!body) return null;
  const match = COMMIT_SHA_IN_TEXT_RE.exec(body);
  return match?.[1] ?? null;
}

function isGuardrailAlertMessage(message: OrgMessage): boolean {
  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const cardKind = readString(payload, ["card", "cardKind", "kind"]);
  const normalizedCardKind = cardKind?.toLowerCase() ?? null;
  if (normalizedCardKind === "guardrail_alert") return true;
  if (readString(payload, ["guardrailReason"])) return true;
  return false;
}

/**
 * Returns true when a structured card fully replaces raw `message.bodyMd`
 * (guardrail alerts, redundant `progress_capsule` headers, or duplicated `outcome_card` summaries).
 */
export function shouldSuppressMessageBodyForCard(message: OrgMessage): boolean {
  if (isGuardrailAlertMessage(message)) return true;
  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const cardKind = readString(payload, ["card", "cardKind", "kind"]);
  const normalizedCardKind = cardKind?.toLowerCase() ?? null;

  const trimmedBody = (message.bodyMd ?? "").trim();
  if (!trimmedBody) return false;

  if (normalizedCardKind === "progress_capsule") {
    if (AUTO_PROGRESS_BODY_RE.test(trimmedBody)) return true;
    const normBody = normalizeComparableText(trimmedBody);
    const normSubject = normalizeComparableText(message.subject ?? "");
    const normTitle = normalizeComparableText(readString(payload, ["title", "label"]) ?? "");
    if (normBody && (normBody === normSubject || normBody === normTitle)) {
      return true;
    }
  }

  if (normalizedCardKind === "outcome_card" || normalizedCardKind === "mission_summary") {
    const cardSummary = readString(payload, ["summary", "summaryMd", "executiveSummary", "detailMd"]);
    const hasMergeSha = Boolean(
      readString(payload, ["mergeCommitSha", "commitSha", "branchCommitSha"]),
    );
    if (
      normalizedCardKind === "outcome_card" &&
      AUTO_MERGE_BODY_RE.test(trimmedBody) &&
      (cardSummary || hasMergeSha)
    ) {
      return true;
    }
    if (cardSummary) {
      const normBody = normalizeComparableText(trimmedBody);
      const normSummary = normalizeComparableText(cardSummary);
      if (normBody && normSummary) {
        const probe = normSummary.slice(0, Math.min(32, normSummary.length));
        if (normBody === normSummary || (probe.length >= 8 && normBody.includes(probe))) {
          return true;
        }
        const bodyProbe = normBody.slice(0, Math.min(32, normBody.length));
        if (bodyProbe.length >= 8 && normSummary.includes(bodyProbe)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function hasRenderableOrgMessageCard(message: OrgMessage): boolean {
  if (shouldSuppressMessageBodyForCard(message)) return true;
  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const cardKind = readString(payload, ["card", "cardKind", "kind"]);
  const normalizedCardKind = cardKind?.toLowerCase() ?? null;
  const filePath = readString(payload, ["filePath"]);
  const diffLines = parseDiffLines(payload.diffLines);
  const inferredMissionSummary =
    !normalizedCardKind &&
    message.msgType === "report" &&
    Boolean(readString(payload, ["missionId"])) &&
    (typeof payload.skippedLlm === "boolean" ||
      typeof payload.hasAnomalies === "boolean" ||
      Boolean(readString(payload, ["botTurnId"])));
  const hasMissionOutcomeCard =
    normalizedCardKind === "mission_summary" ||
    normalizedCardKind === "outcome_card" ||
    inferredMissionSummary;
  const hasProgressCapsuleCard = normalizedCardKind === "progress_capsule";
  const hasDecisionCard = normalizedCardKind === "decision_card";
  const hasExplorePlanCard =
    normalizedCardKind === "explore_plan_card" || normalizedCardKind === "explore_plan";
  const hasDiffCard =
    normalizedCardKind === "ticket_merge" || Boolean(filePath) || diffLines.length > 0;
  const workItemId = message.workItemId || readString(payload, ["workItemId"]);
  const hasWorkItemCard = normalizedCardKind === "work_item" || Boolean(workItemId);
  const hasReportCard =
    !hasMissionOutcomeCard &&
    (normalizedCardKind === "report" ||
      (!hasDiffCard && Boolean(readString(payload, ["reportTaskId"]))));
  const artifactObj =
    payload.artifact && typeof payload.artifact === "object"
      ? (payload.artifact as Record<string, unknown>)
      : null;
  return Boolean(
    hasMissionOutcomeCard ||
      hasProgressCapsuleCard ||
      hasDecisionCard ||
      hasExplorePlanCard ||
      hasDiffCard ||
      hasWorkItemCard ||
      hasReportCard ||
      artifactObj,
  );
}

/**
 * 群聊 / 1v1 消息内嵌结构化卡片（api-gaps G-09）：
 * - `ticket_merge` / Diff 预览：含 `ticketId` 时支持批准合入/退回修改，否则降级为只读报告/Diff 链接卡
 * - `work_item`（或 `message.workItemId`）：点击打开右侧工作项详情
 * - `report`：点击打开任务报告右栏
 * - `artifact`：关联产物条带
 */
export function OrgMessageCard({
  projectId,
  message,
  members,
  onMentionClick,
  onOpenWorkItem,
  onOpenDiff,
  onOpenReport,
  onOpenPreview,
  onOpenAgentSession,
  onOpenExplorePlan,
  onResolveDecision,
  onActionDone,
}: OrgMessageCardProps) {
  const rightDock = useOptionalRightDockActions();
  const studio = useOptionalStudio();
  const isCompact = useIsCompactViewport();
  const msgMentions = extractMentionsFromOrgMessage(message);
  const [busyAction, setBusyAction] = useState<"approve" | "discard" | null>(null);
  const [busyRecoveryJobId, setBusyRecoveryJobId] = useState<string | null>(null);
  const [handoffTargetJobId, setHandoffTargetJobId] = useState<string | null>(null);
  const [handoffSelectedKey, setHandoffSelectedKey] = useState("");
  const [handoffPoolEntries, setHandoffPoolEntries] = useState<
    Array<{ providerId: string; modelId: string }>
  >([]);
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [busyGuardrailUnlimited, setBusyGuardrailUnlimited] = useState(false);
  const [guardrailUnlimitedDone, setGuardrailUnlimitedDone] = useState(false);
  const [resolvedState, setResolvedState] = useState<"approved" | "discarded" | null>(null);
  const [busyDecisionChoice, setBusyDecisionChoice] = useState<string | null>(null);
  const [localDecisionChoice, setLocalDecisionChoice] = useState<string | null>(null);
  const [explorePointsExpanded, setExplorePointsExpanded] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const cardKind = readString(payload, ["card", "cardKind", "kind"]);
  const normalizedCardKind = cardKind?.toLowerCase() ?? null;
  const ticketId = readString(payload, ["ticketId"]);
  const taskId = readString(payload, ["taskId", "reportTaskId"]);
  const filePath = readString(payload, ["filePath"]);
  const diffLines = parseDiffLines(payload.diffLines);
  const additions = readNumber(payload, "additions");
  const deletions = readNumber(payload, "deletions");

  const inferredMissionSummary =
    !normalizedCardKind &&
    message.msgType === "report" &&
    Boolean(readString(payload, ["missionId"])) &&
    (typeof payload.skippedLlm === "boolean" ||
      typeof payload.hasAnomalies === "boolean" ||
      Boolean(readString(payload, ["botTurnId"])));
  const hasMissionOutcomeCard =
    normalizedCardKind === "mission_summary" ||
    normalizedCardKind === "outcome_card" ||
    inferredMissionSummary;
  const hasProgressCapsuleCard = normalizedCardKind === "progress_capsule";
  const hasDecisionCard = normalizedCardKind === "decision_card";
  const hasExplorePlanCard =
    normalizedCardKind === "explore_plan_card" || normalizedCardKind === "explore_plan";
  const hasGuardrailAlertCard = isGuardrailAlertMessage(message);

  const hasDiffCard =
    normalizedCardKind === "ticket_merge" || Boolean(filePath) || diffLines.length > 0;
  const hasPrimaryStructuredCard =
    hasGuardrailAlertCard ||
    hasMissionOutcomeCard ||
    hasProgressCapsuleCard ||
    hasDecisionCard ||
    hasExplorePlanCard ||
    hasDiffCard;
  const workItemId = message.workItemId || readString(payload, ["workItemId"]);
  const hasWorkItemCard =
    !hasPrimaryStructuredCard && (normalizedCardKind === "work_item" || Boolean(workItemId));
  const workItemNumber = readFirstNumber(payload, ["workItemNumber", "itemNumber"]);
  const workItemKeyLabel =
    readString(payload, ["itemKey"]) ||
    (workItemNumber !== null ? `WI-${workItemNumber}` : null) ||
    "关联任务";
  const cardMediaItems =
    hasMissionOutcomeCard || hasProgressCapsuleCard
      ? parseCardMediaItems(projectId, payload)
      : [];
  const outcomeEvolvedSteps = hasMissionOutcomeCard ? parseProgressItems(payload) : [];
  const hasReportCard =
    !hasMissionOutcomeCard &&
    (normalizedCardKind === "report" ||
      (!hasDiffCard && Boolean(readString(payload, ["reportTaskId"]))));
  const artifactObj =
    payload.artifact && typeof payload.artifact === "object"
      ? (payload.artifact as Record<string, unknown>)
      : null;

  if (
    !hasGuardrailAlertCard &&
    !hasMissionOutcomeCard &&
    !hasProgressCapsuleCard &&
    !hasDecisionCard &&
    !hasExplorePlanCard &&
    !hasDiffCard &&
    !hasWorkItemCard &&
    !hasReportCard &&
    !artifactObj
  ) {
    return null;
  }

  const openWorkItem = (id: string) => {
    if (onOpenWorkItem) {
      onOpenWorkItem(id);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "work_item",
      payload: { projectId, itemId: id },
    });
  };

  const openDiff = (targetTaskId: string, targetPath: string) => {
    if (onOpenDiff) {
      onOpenDiff(targetTaskId, targetPath);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "file_diff",
      payload: { projectId, taskId: targetTaskId, filePath: targetPath },
    });
  };

  const openReport = (targetTaskId: string) => {
    if (onOpenReport) {
      onOpenReport(targetTaskId);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "task_report",
      payload: { projectId, taskId: targetTaskId },
    });
  };

  const openAgentSession = (targetJobId: string) => {
    if (onOpenAgentSession) {
      onOpenAgentSession(targetJobId);
      return;
    }
    rightDock?.openRightDockPane({
      kind: "worker_session",
      payload: { projectId, jobId: targetJobId },
    });
  };

  const openPreview = () => {
    if (onOpenPreview) {
      onOpenPreview();
      return;
    }
    rightDock?.openRightDockPane({
      kind: "game_preview",
      singletonKey: "game_preview",
      payload: { projectId, mode: null },
    });
  };

  const openExplorePlan = (
    planId: string | null,
    docPath: string | null,
    fallbackTaskId: string | null,
  ) => {
    if (planId && onOpenExplorePlan) {
      onOpenExplorePlan(planId);
      return;
    }
    if (planId) {
      rightDock?.openRightDockPane({
        kind: "creative_plan",
        payload: { projectId, planId },
      });
      return;
    }
    if (docPath) {
      rightDock?.openRightDockPane({
        kind: "knowledge_doc",
        payload: {
          projectId,
          path: docPath,
          title: docPath.split("/").pop() || docPath,
        },
      });
      return;
    }
    if (fallbackTaskId) {
      openReport(fallbackTaskId);
    }
  };

  const handleDecisionSelect = async (opt: ParsedDecisionOption) => {
    if (busyDecisionChoice) return;
    setBusyDecisionChoice(opt.value);
    setActionError(null);
    const decisionId = readString(payload, [
      "decisionId",
      "sourceDispatchMessageId",
      "dispatchMessageId",
      "targetId",
    ]);
    try {
      if (onResolveDecision) {
        await onResolveDecision({
          messageId: message.id,
          decisionId,
          choice: opt.value,
          label: opt.label,
        });
      } else {
        await api.resolveDispatchDecision(
          projectId,
          decisionId || message.id,
          opt.value,
        );
      }
      setLocalDecisionChoice(opt.label);
      onActionDone?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "提交决策失败");
    } finally {
      setBusyDecisionChoice(null);
    }
  };

  const usageSummary = hasMissionOutcomeCard ? parseUsageSummary(payload) : null;
  const missionReportLinks = hasMissionOutcomeCard ? parseReportLinks(payload) : [];
  const missionFileCount = hasMissionOutcomeCard
    ? (readFirstNumber(payload, ["changedFilesCount", "fileCount", "filesCount"]) ??
      (Array.isArray(payload.files) ? payload.files.length : null))
    : null;
  const outcomeCardTitle =
    readString(payload, ["title", "missionTitle"]) ||
    message.subject ||
    (normalizedCardKind === "outcome_card" ? "成果验收卡" : "任务交付汇总");
  const mergeCommitSha = hasMissionOutcomeCard
    ? (readString(payload, ["mergeCommitSha", "commitSha"]) ??
      extractCommitShaFromBody(message.bodyMd))
    : null;
  const branchCommitSha = hasMissionOutcomeCard
    ? readString(payload, ["branchCommitSha"])
    : null;
  const mergeShortSha = mergeCommitSha ? mergeCommitSha.slice(0, 7) : null;
  const branchShortSha = branchCommitSha ? branchCommitSha.slice(0, 7) : null;
  const commitBadgeLabel = mergeShortSha
    ? `主干合入 ${mergeShortSha}`
    : branchShortSha
      ? `分支提交 ${branchShortSha}`
      : null;
  const currentProjectForPreview = studio?.projects?.find((p) => p.id === projectId) ?? null;
  const outcomeTaskType = (readString(payload, ["taskType", "category"]) ?? "").toLowerCase();
  const explicitPreviewUrl = readString(payload, ["previewUrl"]);
  const showOutcomePreviewAction = (() => {
    if (!hasMissionOutcomeCard) return false;
    if (
      payload.canPreview === false ||
      payload.isGamePreviewProject === false ||
      payload.hasPreview === false
    ) {
      return false;
    }
    if (
      payload.canPreview === true ||
      payload.hasPreview === true ||
      Boolean(explicitPreviewUrl)
    ) {
      return true;
    }
    if (currentProjectForPreview?.engineType === "custom") return false;
    if (outcomeTaskType && NON_PREVIEWABLE_TASK_TYPES.has(outcomeTaskType)) return false;
    if (
      !currentProjectForPreview &&
      NON_PREVIEWABLE_TITLE_RE.test(`${outcomeCardTitle} ${message.subject ?? ""}`)
    ) {
      return false;
    }
    return Boolean(onOpenPreview);
  })();
  const visibleOutcomeSteps = (() => {
    if (outcomeEvolvedSteps.length !== 1) return outcomeEvolvedSteps;
    const onlyStep = outcomeEvolvedSteps[0]!;
    const normTitle = normalizeOutcomeTitleForDedup(outcomeCardTitle);
    const normStep = normalizeOutcomeTitleForDedup(onlyStep.title);
    const matchesTitle = Boolean(normTitle && normStep && normTitle === normStep);
    const matchesTicket = Boolean(ticketId && onlyStep.jobId === ticketId);
    if (matchesTitle || matchesTicket) {
      return [];
    }
    return outcomeEvolvedSteps;
  })();
  const hiddenSingleStepJobId =
    outcomeEvolvedSteps.length === 1 && visibleOutcomeSteps.length === 0
      ? outcomeEvolvedSteps[0]!.jobId
      : null;
  const usageTotalTokens = usageSummary
    ? usageSummary.coordTokens + usageSummary.workerTokens
    : 0;
  const usageCoordPct =
    usageTotalTokens > 0 && usageSummary
      ? Math.round((usageSummary.coordTokens / usageTotalTokens) * 100)
      : 0;
  const usageWorkerPct =
    usageTotalTokens > 0 ? Math.max(0, 100 - usageCoordPct) : 0;
  const missionStatus = hasMissionOutcomeCard
    ? readString(payload, ["cardStatus", "status"])
    : null;
  const missionId = hasMissionOutcomeCard ? readString(payload, ["missionId"]) : null;
  const missionCapsuleMessageId = hasMissionOutcomeCard
    ? readString(payload, ["capsuleMessageId"])
    : null;
  const missionSkippedLlm = hasMissionOutcomeCard && payload.skippedLlm === true;
  const missionHasAnomalies = hasMissionOutcomeCard && payload.hasAnomalies === true;
  const missionRawSummary = hasMissionOutcomeCard
    ? readString(payload, ["summary", "summaryMd", "executiveSummary", "detailMd"])
    : null;
  const cleanedMissionSummary = (() => {
    if (!missionRawSummary) return null;
    if (!mergeShortSha) return missionRawSummary;
    const sameShaRe = new RegExp(`（\\s*commit\\s*\`?${mergeShortSha}[0-9a-f]*\`?\\s*）`, "gi");
    return missionRawSummary.replace(sameShaRe, "").trim() || missionRawSummary;
  })();
  const missionSummaryText =
    cleanedMissionSummary && cleanedMissionSummary.length > 320
      ? `${cleanedMissionSummary.slice(0, 320).trimEnd()}…`
      : cleanedMissionSummary;
  const missionMetaParts = hasMissionOutcomeCard
    ? [
        missionStatus ? formatStatusZh(missionStatus) : null,
        missionHasAnomalies ? "含异常" : null,
        missionSkippedLlm ? "零 LLM 快收口" : null,
      ].filter((part): part is string => Boolean(part))
    : [];
  const progressItems = hasProgressCapsuleCard ? parseProgressItems(payload) : [];
  const progressSummary =
    hasProgressCapsuleCard && progressItems.length > 0
      ? projectProgressCapsuleSummary(
          progressItems.map((it) => ({ status: it.ticketStatus || it.status })),
        )
      : null;
  const progressCardStatus = hasProgressCapsuleCard
    ? progressSummary?.cardStatus ?? readString(payload, ["cardStatus", "status"])
    : null;
  const progressStatusLabel = hasProgressCapsuleCard
    ? progressSummary?.statusLabelZh ||
      readString(payload, ["statusLabelZh"]) ||
      (progressCardStatus?.toLowerCase() === "blocked"
        ? "阻塞中"
        : progressCardStatus?.toLowerCase() === "failed"
          ? "已失败"
          : "")
    : "";
  const progressBatchCount = hasProgressCapsuleCard
    ? readFirstNumber(payload, ["batchCount", "batches"])
    : null;
  const progressCompletedCount = hasProgressCapsuleCard
    ? readFirstNumber(payload, ["completedCount", "doneCount", "completed"])
    : null;
  const progressTotalCount = hasProgressCapsuleCard
    ? readFirstNumber(payload, ["totalCount", "total"])
    : null;
  const progressDirectJobId = hasProgressCapsuleCard
    ? readString(payload, ["jobId", "ticketId"])
    : null;
  const derivedDoneCount =
    progressCompletedCount ??
    progressSummary?.doneCount ??
    (progressItems.length > 0
      ? progressItems.filter((it) =>
          ["done", "completed", "succeeded", "merged"].includes(it.status.toLowerCase()),
        ).length
      : null);
  const derivedTotalCount =
    progressTotalCount ??
    progressSummary?.totalCount ??
    (progressItems.length > 0 ? progressItems.length : null);
  const decisionOptions = hasDecisionCard ? parseDecisionOptions(payload.options) : [];
  const decisionStatusRaw = hasDecisionCard
    ? (readString(payload, ["cardStatus", "status"]) ?? "").toLowerCase()
    : "";
  const decisionResolvedAt = hasDecisionCard ? readFirstNumber(payload, ["resolvedAt"]) : null;
  const preResolvedChoice = hasDecisionCard
    ? readString(payload, ["selectedChoice", "resolvedChoice", "decisionChoice"])
    : null;
  const matchedResolvedOption =
    preResolvedChoice && decisionOptions.length > 0
      ? decisionOptions.find((opt) => opt.value === preResolvedChoice)
      : undefined;
  const isDecisionSuperseded =
    hasDecisionCard &&
    ["superseded", "canceled", "cancelled", "expired", "dismissed"].includes(
      decisionStatusRaw,
    );
  const isDecisionResolved =
    hasDecisionCard &&
    !isDecisionSuperseded &&
    (decisionStatusRaw === "resolved" ||
      decisionResolvedAt !== null ||
      Boolean(preResolvedChoice) ||
      Boolean(localDecisionChoice));
  const decisionResolvedText =
    localDecisionChoice || matchedResolvedOption?.label || preResolvedChoice || "已确认";
  const decisionSupersededReason = hasDecisionCard
    ? readString(payload, ["supersededReason", "reason"])
    : null;
  const creativeReportCard =
    hasExplorePlanCard &&
    payload.creativeReportCard &&
    typeof payload.creativeReportCard === "object"
      ? (payload.creativeReportCard as Record<string, unknown>)
      : null;
  const exploreKeyPoints = hasExplorePlanCard ? parseKeyPoints(payload) : [];
  const explorePlanId = hasExplorePlanCard
    ? readString(payload, ["planId", "explorePlanId", "id"]) ||
      (creativeReportCard ? readString(creativeReportCard, ["planId", "id"]) : null)
    : null;
  const exploreTitle = hasExplorePlanCard
    ? readString(payload, ["title", "planTitle", "goal"]) ||
      (creativeReportCard ? readString(creativeReportCard, ["title"]) : null) ||
      message.subject ||
      "探索方案结论"
    : null;
  const exploreSummary = hasExplorePlanCard
    ? readString(payload, ["summary", "summaryExcerpt"]) ||
      (creativeReportCard
        ? readString(creativeReportCard, ["summaryExcerpt", "summary"])
        : null)
    : null;
  const exploreLatestChange = hasExplorePlanCard
    ? readString(payload, ["latestChangeSummary"]) ||
      (creativeReportCard ? readString(creativeReportCard, ["latestChangeSummary"]) : null)
    : null;
  const exploreRevision = hasExplorePlanCard
    ? ((creativeReportCard ? readNumber(creativeReportCard, "revision") : null) ??
      readNumber(payload, "revision"))
    : null;
  const exploreRevising =
    hasExplorePlanCard && (creativeReportCard?.revising === true || payload.revising === true);
  const exploreStatus = hasExplorePlanCard
    ? readString(payload, ["cardStatus", "status"]) ||
      (creativeReportCard ? readString(creativeReportCard, ["status"]) : null)
    : null;
  const exploreTaskCount = hasExplorePlanCard
    ? ((creativeReportCard ? readNumber(creativeReportCard, "taskCount") : null) ??
      readNumber(payload, "taskCount"))
    : null;
  const exploreOpenQuestionCount = hasExplorePlanCard
    ? ((creativeReportCard ? readNumber(creativeReportCard, "openQuestionCount") : null) ??
      readNumber(payload, "openQuestionCount"))
    : null;
  const exploreExpandedCount =
    hasExplorePlanCard &&
    creativeReportCard &&
    Array.isArray(creativeReportCard.expandedTicketIds)
      ? creativeReportCard.expandedTicketIds.length
      : 0;
  const exploreMetaParts = hasExplorePlanCard
    ? [
        exploreRevision !== null && exploreRevision > 0 ? `v${exploreRevision}` : null,
        exploreRevising
          ? "整理中"
          : exploreStatus
            ? formatStatusZh(exploreStatus)
            : null,
        exploreTaskCount !== null && exploreTaskCount > 0 ? `${exploreTaskCount} 项任务` : null,
        exploreOpenQuestionCount !== null && exploreOpenQuestionCount > 0
          ? `${exploreOpenQuestionCount} 个待确认`
          : null,
        exploreExpandedCount > 0 ? `已转 ${exploreExpandedCount} 个工单` : null,
      ].filter((part): part is string => Boolean(part))
    : [];
  const exploreDocPath = hasExplorePlanCard
    ? readString(payload, ["docPath", "path"])
    : null;
  const exploreTaskId = hasExplorePlanCard
    ? readString(payload, ["taskId", "reportTaskId"])
    : null;

  const handleMergeAction = async (action: "approve" | "discard") => {
    if (!ticketId || busyAction) return;
    setBusyAction(action);
    setActionError(null);
    try {
      if (action === "approve") {
        await api.approveTicketMerge(projectId, ticketId);
        setResolvedState("approved");
      } else {
        await api.discardTicketMerge(projectId, ticketId);
        setResolvedState("discarded");
      }
      onActionDone?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyAction(null);
    }
  };

  const guardrailDetail = hasGuardrailAlertCard
    ? parseGuardrailDetail(payload, message.bodyMd ?? "")
    : {};
  const guardrailReason = hasGuardrailAlertCard
    ? readString(payload, ["guardrailReason"]) ?? "budget_exceeded"
    : null;
  const guardrailKind = hasGuardrailAlertCard
    ? readString(guardrailDetail, ["kind"])
    : null;
  const guardrailBotName = hasGuardrailAlertCard
    ? resolveGuardrailDisplayName(payload, message.bodyMd ?? "", members)
    : "";
  const guardrailMode = hasGuardrailAlertCard
    ? (readString(payload, ["mode"]) === "soft_warning" ? "soft_warning" : "blocked")
    : "blocked";
  const guardrailUsed = readNumber(guardrailDetail, "used");
  const guardrailLimit = readNumber(guardrailDetail, "limit");
  const canSetGuardrailUnlimited =
    hasGuardrailAlertCard &&
    (guardrailKind === "bot_daily_tokens" || guardrailKind === "bot_daily_usd");

  const handleSetGuardrailUnlimited = async () => {
    if (busyGuardrailUnlimited || !canSetGuardrailUnlimited) return;
    setBusyGuardrailUnlimited(true);
    setActionError(null);
    try {
      const guardrailPatch =
        guardrailKind === "bot_daily_usd"
          ? { defaultBotDailyUsd: 0 }
          : { defaultBotDailyTokens: 0 };
      const res = await api.updateStudioSettings({
        orgSettings: { guardrails: guardrailPatch },
      });
      if (res?.settings && typeof studio?.setStudioSettingsSnapshot === "function") {
        studio.setStudioSettingsSnapshot(res.settings);
      }
      setGuardrailUnlimitedDone(true);
      onActionDone?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "设置失败");
    } finally {
      setBusyGuardrailUnlimited(false);
    }
  };

  return (
    <div className="mt-2 space-y-2" data-testid={`org-msg-card-${message.id}`}>
      {hasGuardrailAlertCard ? (
        <div
          data-testid={`org-msg-guardrail-alert-${message.id}`}
          data-guardrail-mode={guardrailMode}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot
                tone={guardrailMode === "soft_warning" ? "warning" : "warning"}
                size={6}
              />
              <span className="truncate">
                {guardrailMode === "soft_warning" ? "预算提醒" : "预算与协作护栏"}
                {guardrailBotName ? ` · ${guardrailBotName}` : ""}
              </span>
            </div>
            {guardrailKind === "bot_daily_tokens" &&
            guardrailUsed !== null &&
            guardrailLimit !== null ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {`${formatGuardrailTokensZh(guardrailUsed)} / ${formatGuardrailTokensZh(guardrailLimit)} Token`}
              </span>
            ) : (guardrailKind === "bot_daily_usd" || guardrailKind === "project_daily_usd") &&
              guardrailUsed !== null &&
              guardrailLimit !== null ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {`$${guardrailUsed.toFixed(2)} / $${guardrailLimit.toFixed(2)}`}
              </span>
            ) : null}
          </div>
          <div className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {guardrailReason === "budget_exceeded" &&
            guardrailKind === "bot_daily_tokens" &&
            guardrailUsed !== null &&
            guardrailLimit !== null
              ? guardrailMode === "soft_warning"
                ? `${guardrailBotName}今日有效用量已达 ${formatGuardrailTokensZh(guardrailUsed)} / ${formatGuardrailTokensZh(guardrailLimit)} Token。本次人类对话已正常放行，后台自动回合将受限。`
                : `${guardrailBotName}今日有效用量已达 ${formatGuardrailTokensZh(guardrailUsed)} / ${formatGuardrailTokensZh(guardrailLimit)} Token，已暂停后台自动回合（不影响你主动发消息）。`
              : guardrailReason === "budget_exceeded" &&
                  (guardrailKind === "bot_daily_usd" || guardrailKind === "project_daily_usd") &&
                  guardrailUsed !== null &&
                  guardrailLimit !== null
                ? guardrailMode === "soft_warning"
                  ? `${guardrailKind === "project_daily_usd" ? "项目" : guardrailBotName}今日开销已达 $${guardrailUsed.toFixed(2)} / $${guardrailLimit.toFixed(2)}。本次人类对话已正常放行，后台自动回合将受限。`
                  : `${guardrailKind === "project_daily_usd" ? "项目" : guardrailBotName}今日开销已达 $${guardrailUsed.toFixed(2)} / $${guardrailLimit.toFixed(2)}，已暂停后台自动回合（不影响你主动发消息）。`
                : guardrailReason === "consecutive_empty_turns"
                  ? `${guardrailBotName}连续出现空回合，已自动暂停等待检查。`
                  : guardrailReason === "hop_limit" || guardrailReason === "thread_bot_roundtrip_limit"
                    ? `${guardrailBotName}触发协作防循环护栏，已暂停后台自动回合（不影响你主动发消息）。`
                    : guardrailMode === "soft_warning"
                      ? `${guardrailBotName}今日用量已超过设定上限，本次人类对话已正常放行。`
                      : `${guardrailBotName}触发安全护栏，已暂停后台自动回合等待处理。`}
          </div>
          <div className="gs-hairline-t flex flex-wrap items-center justify-end gap-1.5 pt-2">
            {actionError ? (
              <span className="mr-auto text-[11px] text-[var(--destructive,var(--gs-danger))]">
                {actionError}
              </span>
            ) : guardrailUnlimitedDone ? (
              <span className="mr-auto text-[11px] text-[var(--success,var(--gs-success))]">
                已设为不限制
              </span>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              testId={`org-msg-guardrail-settings-${message.id}`}
              className="min-h-[44px] sm:min-h-[28px]"
              onClick={() =>
                studio?.openSettings("templates", "settings-members-guardrails-section")
              }
            >
              调整每日上限
            </Button>
            {canSetGuardrailUnlimited && !guardrailUnlimitedDone ? (
              <Button
                variant="primary"
                size="sm"
                loading={busyGuardrailUnlimited}
                disabled={busyGuardrailUnlimited}
                testId={`org-msg-guardrail-unlimited-${message.id}`}
                className="min-h-[44px] sm:min-h-[28px]"
                onClick={() => void handleSetGuardrailUnlimited()}
              >
                设为不限
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {hasMissionOutcomeCard ? (
        <div
          data-testid={`org-msg-mission-summary-${message.id}`}
          data-mission-id={missionId ?? undefined}
          data-capsule-message-id={missionCapsuleMessageId ?? undefined}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot
                tone={
                  payload.anyFailed || missionHasAnomalies
                    ? "warning"
                    : missionStatus
                      ? statusToTone(missionStatus)
                      : "success"
                }
                size={6}
              />
              <span className="truncate">
                {outcomeCardTitle}
              </span>
            </div>
            {missionMetaParts.length > 0 || workItemId || commitBadgeLabel ? (
              <div className="flex shrink-0 items-center gap-2">
                {commitBadgeLabel ? (
                  <span
                    data-testid={`org-msg-commit-${message.id}`}
                    className="shrink-0 rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
                  >
                    {commitBadgeLabel}
                  </span>
                ) : null}
                {workItemId ? (
                  <button
                    type="button"
                    data-testid={`org-msg-card-work-item-link-${message.id}`}
                    onClick={() => openWorkItem(workItemId)}
                    className="gs-comm-link shrink-0 border-0 bg-transparent p-0 font-mono text-[11px] font-medium hover:underline"
                  >
                    {workItemKeyLabel} ›
                  </button>
                ) : null}
                {missionMetaParts.length > 0 ? (
                  <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {missionMetaParts.join(" · ")}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {missionSummaryText ? (
            <div className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
              <ChatAutolinkText
                text={missionSummaryText}
                mentions={msgMentions}
                members={members}
                onMentionClick={onMentionClick}
              />
            </div>
          ) : null}

          {cardMediaItems.length > 0 ? (
            <div
              data-testid={`org-msg-media-strip-${message.id}`}
              className="flex flex-wrap gap-2 pt-0.5"
            >
              {cardMediaItems.map((img, idx) => (
                <InlineMediaThumbnail
                  key={img.id}
                  item={img}
                  variant="strip"
                  showFooter={false}
                  onOpen={() => setLightboxIdx(idx)}
                />
              ))}
            </div>
          ) : null}

          {visibleOutcomeSteps.length > 0 ? (
            visibleOutcomeSteps.length >= 3 ? (
              <div className="space-y-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid={`org-msg-steps-toggle-${message.id}`}
                  aria-expanded={stepsExpanded}
                  onClick={() => setStepsExpanded((v) => !v)}
                  className="inline-flex min-h-[28px] items-center gap-1.5 rounded-[7px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StatusDot tone="success" size={6} />
                  <span>{`已执行 ${visibleOutcomeSteps.length} 步`}</span>
                  <span aria-hidden="true">{stepsExpanded ? "▴" : "▾"}</span>
                </button>
                {stepsExpanded ? (
                  <div className="gs-comm-step-timeline space-y-0.5 py-0.5">
                    {visibleOutcomeSteps.map((st) => (
                      <button
                        key={st.jobId}
                        type="button"
                        data-testid={`org-msg-progress-item-${message.id}-${st.jobId}`}
                        onClick={() => openAgentSession(st.jobId)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1 text-left text-[12px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-[26px]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 text-[var(--foreground,var(--gs-text))]">
                          <StatusDot
                            tone={statusToTone(st.ticketStatus || st.status)}
                            size={6}
                          />
                          <span className="truncate">{st.title}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {formatStatusZh(st.ticketStatus || st.status)} ›
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-0.5 pt-0.5">
                {visibleOutcomeSteps.map((st) => (
                  <button
                    key={st.jobId}
                    type="button"
                    data-testid={`org-msg-progress-item-${message.id}-${st.jobId}`}
                    onClick={() => openAgentSession(st.jobId)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1 text-left text-[12px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-[26px]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 text-[var(--foreground,var(--gs-text))]">
                      <StatusDot
                        tone={statusToTone(st.ticketStatus || st.status)}
                        size={6}
                      />
                      <span className="truncate">{st.title}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {formatStatusZh(st.ticketStatus || st.status)} ›
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : null}

          {missionReportLinks.length > 0 || showOutcomePreviewAction || (hiddenSingleStepJobId && onOpenAgentSession) || usageSummary || missionFileCount !== null ? (
            <div className="gs-hairline-t flex flex-col gap-2 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {hiddenSingleStepJobId && onOpenAgentSession ? (
                  <button
                    type="button"
                    data-testid={`org-msg-outcome-session-${message.id}`}
                    onClick={() => openAgentSession(hiddenSingleStepJobId)}
                    className="gs-comm-link inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-0 sm:text-[11px]"
                  >
                    <span>查看会话</span>
                    <span aria-hidden="true">›</span>
                  </button>
                ) : null}
                {missionReportLinks.map((rep, idx) => (
                  <button
                    key={`${rep.taskId}-${idx}`}
                    type="button"
                    data-testid={`org-msg-mission-report-link-${message.id}-${idx}`}
                    onClick={() => openReport(rep.taskId)}
                    className="gs-comm-link inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-0 sm:text-[11px]"
                  >
                    <span>{rep.label}</span>
                    <span aria-hidden="true">›</span>
                  </button>
                ))}
                {showOutcomePreviewAction ? (
                  <button
                    type="button"
                    data-testid={`org-msg-outcome-preview-${message.id}`}
                    onClick={openPreview}
                    className="gs-comm-link inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-0 sm:text-[11px]"
                  >
                    <span>进入游戏预览</span>
                    <span aria-hidden="true">›</span>
                  </button>
                ) : null}
                {missionFileCount !== null ? (
                  <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {missionFileCount} 个变更文件
                  </span>
                ) : null}
              </div>
              {usageSummary ? (
                <span
                  data-testid={`org-msg-mission-usage-${message.id}`}
                  className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] whitespace-normal sm:shrink-0 sm:whitespace-nowrap"
                >
                  {usageTotalTokens > 0
                    ? `协调 ${formatCompactTokens(usageSummary.coordTokens)} (${usageCoordPct}%) · 执行 ${formatCompactTokens(usageSummary.workerTokens)} (${usageWorkerPct}%)`
                    : `协调 ${formatCompactTokens(usageSummary.coordTokens)} / 执行 ${formatCompactTokens(usageSummary.workerTokens)}`}
                  {usageSummary.costUsd > 0 ? ` · $${usageSummary.costUsd.toFixed(2)}` : ""}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasProgressCapsuleCard ? (
        <div
          data-testid={`org-msg-progress-capsule-${message.id}`}
          data-card-status={progressCardStatus ?? undefined}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <div className="flex min-w-0 items-center gap-2 font-medium text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot
                tone={
                  progressCardStatus?.toLowerCase() === "blocked" ||
                  progressCardStatus?.toLowerCase() === "failed"
                    ? "danger"
                    : progressCardStatus?.toLowerCase() === "completed" ||
                        (derivedDoneCount !== null &&
                          derivedTotalCount !== null &&
                          derivedTotalCount > 0 &&
                          derivedDoneCount >= derivedTotalCount)
                      ? "success"
                      : "accent"
                }
                size={6}
              />
              <span className="truncate">
                {readString(payload, ["title", "label"]) || message.subject || "执行进度"}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              {workItemId ? (
                <button
                  type="button"
                  data-testid={`org-msg-card-work-item-link-${message.id}`}
                  onClick={() => openWorkItem(workItemId)}
                  className="gs-comm-link shrink-0 border-0 bg-transparent p-0 font-mono text-[11px] font-medium hover:underline"
                >
                  {workItemKeyLabel} ›
                </button>
              ) : null}
              {progressStatusLabel &&
              (progressCardStatus?.toLowerCase() === "blocked" ||
                progressCardStatus?.toLowerCase() === "failed") ? (
                <span className="font-sans text-[11px] text-[var(--destructive,var(--gs-danger))]">
                  {progressStatusLabel}
                </span>
              ) : null}
              {progressBatchCount !== null ? <span>{progressBatchCount} 批次</span> : null}
              {derivedDoneCount !== null &&
              derivedTotalCount !== null &&
              !(readString(payload, ["title", "label"]) || message.subject || "").includes(
                `${derivedDoneCount}/${derivedTotalCount}`,
              ) ? (
                <span>
                  {derivedDoneCount}/{derivedTotalCount}
                </span>
              ) : null}
              {progressItems.length === 0 && progressDirectJobId ? (
                <button
                  type="button"
                  data-testid={`org-msg-progress-item-${message.id}-${progressDirectJobId}`}
                  onClick={() => openAgentSession(progressDirectJobId)}
                  className="gs-comm-link inline-flex min-h-[44px] items-center px-1.5 font-sans text-[12px] font-medium hover:underline sm:min-h-0 sm:px-0 sm:text-[11px]"
                >
                  查看会话 ›
                </button>
              ) : null}
            </div>
          </div>

          {cardMediaItems.length > 0 ? (
            <div
              data-testid={`org-msg-media-strip-${message.id}`}
              className="flex flex-wrap gap-2 pt-0.5"
            >
              {cardMediaItems.map((img, idx) => (
                <InlineMediaThumbnail
                  key={img.id}
                  item={img}
                  variant="strip"
                  showFooter={false}
                  onOpen={() => setLightboxIdx(idx)}
                />
              ))}
            </div>
          ) : null}

          {progressItems.length > 0 ? (() => {
            const liveTelemetryMap = studio?.executionTelemetryByTicketId ?? {};
            const enrichedItems = progressItems.map((item) => {
              const live = liveTelemetryMap[item.jobId] ?? null;
              const effectiveTelemetry =
                live && item.telemetry
                  ? live.updatedAt >= item.telemetry.updatedAt
                    ? live
                    : item.telemetry
                  : (live ?? item.telemetry);
              const phase = deriveExecutionPhaseFromLegacy({
                telemetry: effectiveTelemetry,
                ticketStatus: item.ticketStatus,
                jobStatus: item.status,
                recoveryState: item.recoveryState,
                lastError: item.lastError,
                errorCategory: effectiveTelemetry?.errorCategory ?? item.errorCategory,
              });
              const meta = EXECUTION_PHASE_META[phase];
              const pct =
                effectiveTelemetry?.checkoutProgress?.percent != null
                  ? Math.max(0, Math.min(100, Math.round(effectiveTelemetry.checkoutProgress.percent)))
                  : item.checkoutPercent;
              const degraded = effectiveTelemetry?.degradedFrom ?? item.degradedFrom;
              const errorCat = effectiveTelemetry?.errorCategory ?? item.errorCategory;
              return { item, phase, meta, pct, degraded, errorCat };
            });
            const recoveryAuthItem = enrichedItems.find((e) => e.phase === "waiting_auth_recovery");
            const recoveryModelItem = enrichedItems.find((e) => e.errorCat === "model_capability_mismatch");
            const handleResumeAuth = async (targetJobId: string) => {
              if (busyRecoveryJobId) return;
              setBusyRecoveryJobId(targetJobId);
              setActionError(null);
              try {
                await api.resumeTicketRecovery(projectId, targetJobId, { mode: "auth_recovered" });
                onActionDone?.();
              } catch (err) {
                setActionError(err instanceof Error ? err.message : "恢复执行失败");
              } finally {
                setBusyRecoveryJobId(null);
              }
            };

            const shouldCollapseSteps = enrichedItems.length >= 3;
            const showStepsList = !shouldCollapseSteps || stepsExpanded;
            const completedStepCount = enrichedItems.filter(
              (e) =>
                e.phase === "completed" ||
                ["done", "completed", "succeeded", "merged"].includes(
                  (e.item.ticketStatus || e.item.status).toLowerCase(),
                ),
            ).length;

            return (
              <div className="space-y-1.5 pt-0.5">
                {shouldCollapseSteps ? (
                  <button
                    type="button"
                    data-testid={`org-msg-steps-toggle-${message.id}`}
                    aria-expanded={stepsExpanded}
                    onClick={() => setStepsExpanded((v) => !v)}
                    className="inline-flex min-h-[28px] items-center gap-1.5 rounded-[7px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <StatusDot
                      tone={completedStepCount >= enrichedItems.length ? "success" : "accent"}
                      pulse={completedStepCount < enrichedItems.length}
                      size={6}
                    />
                    <span>
                      {completedStepCount >= enrichedItems.length
                        ? `已执行 ${enrichedItems.length} 步`
                        : `执行中 · 已完成 ${completedStepCount}/${enrichedItems.length} 步`}
                    </span>
                    <span aria-hidden="true">{stepsExpanded ? "▴" : "▾"}</span>
                  </button>
                ) : null}
                {showStepsList ? (
                  <div className={`space-y-0.5 ${shouldCollapseSteps ? "gs-comm-step-timeline" : ""}`}>
                    {enrichedItems.map(({ item, phase, meta, pct, degraded }) => (
                      <button
                        key={item.jobId}
                        type="button"
                        data-testid={`org-msg-progress-item-${message.id}-${item.jobId}`}
                        data-execution-phase={phase}
                        onClick={() => openAgentSession(item.jobId)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] px-2 py-2 text-left text-[12px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] sm:min-h-[28px] sm:py-1"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-[var(--foreground,var(--gs-text))]">
                          <StatusDot tone={meta.tone} pulse={meta.pulse} size={6} />
                          <span className="truncate">{item.title}</span>
                          {item.roleLabel ? (
                            <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                              · {item.roleLabel}
                            </span>
                          ) : null}
                          {degraded &&
                          degraded.reasonCode !== "matrix_soft_capability_fallback" &&
                          degraded.reasonCode !== "explicit_override_soft_capability_bypass" ? (
                            <StudioTooltip content={degraded.reasonSummary}>
                              <span
                                data-testid={`org-msg-degraded-${item.jobId}`}
                                className="shrink-0 text-[11px] text-[var(--warning,var(--gs-warning))]"
                              >
                                {`已切换自 ${degraded.requestedModelId || degraded.requestedProviderId}`}
                              </span>
                            </StudioTooltip>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {meta.shortLabelZh}
                          {(phase === "checking_out_files" || phase === "downloading_lfs") && pct !== null
                            ? ` ${pct}%`
                            : ""}{" "}
                          ›
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {recoveryAuthItem || recoveryModelItem ? (
                  <div
                    data-testid={`org-msg-progress-recovery-${message.id}`}
                    className="gs-hairline-t flex flex-wrap items-center justify-end gap-1.5 pt-2"
                  >
                    {actionError ? (
                      <span className="mr-auto text-[11px] text-[var(--destructive,var(--gs-danger))]">
                        {actionError}
                      </span>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      testId={`org-msg-recovery-settings-${message.id}`}
                      className="min-h-[44px] sm:min-h-[28px]"
                      onClick={() => studio?.openSettings("models")}
                    >
                      {recoveryAuthItem ? "去修复认证" : "模型设置"}
                    </Button>
                    {recoveryAuthItem ? (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyRecoveryJobId === recoveryAuthItem.item.jobId}
                        disabled={Boolean(busyRecoveryJobId)}
                        testId={`org-msg-recovery-resume-${message.id}`}
                        className="min-h-[44px] sm:min-h-[28px]"
                        onClick={() => void handleResumeAuth(recoveryAuthItem.item.jobId)}
                      >
                        认证已恢复，继续执行
                      </Button>
                    ) : recoveryModelItem ? (
                      <Button
                        variant="primary"
                        size="sm"
                        testId={`org-msg-recovery-switch-${message.id}`}
                        className="min-h-[44px] sm:min-h-[28px]"
                        onClick={() => {
                          setHandoffError(null);
                          setHandoffTargetJobId(recoveryModelItem.item.jobId);
                          const storeEntries =
                            studio?.studioSettings?.modelPool?.entries?.map((e) => ({
                              providerId: e.providerId,
                              modelId: e.modelId,
                            })) ?? [];
                          if (storeEntries.length > 0) {
                            setHandoffPoolEntries(storeEntries);
                            setHandoffSelectedKey(
                              `${storeEntries[0]!.providerId}::${storeEntries[0]!.modelId}`,
                            );
                          } else {
                            setHandoffLoading(true);
                            void api
                              .getStudioSettings()
                              .then((res) => {
                                const fetched =
                                  res.settings?.modelPool?.entries?.map((e) => ({
                                    providerId: e.providerId,
                                    modelId: e.modelId,
                                  })) ?? [];
                                setHandoffPoolEntries(fetched);
                                if (fetched.length > 0) {
                                  setHandoffSelectedKey(
                                    `${fetched[0]!.providerId}::${fetched[0]!.modelId}`,
                                  );
                                }
                              })
                              .catch((err) => {
                                setHandoffError(
                                  err instanceof Error ? err.message : "读取模型池失败",
                                );
                              })
                              .finally(() => setHandoffLoading(false));
                          }
                        }}
                      >
                        切换可用模型
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {handoffTargetJobId ? (
                  <Dialog
                    open
                    size="sm"
                    testId="org-msg-handoff-modal"
                    title="切换可用模型"
                    description="从当前已选模型池中选择一个可用模型并立即恢复该工单执行。"
                    onClose={() => {
                      if (!handoffBusy) setHandoffTargetJobId(null);
                    }}
                    footer={
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={handoffBusy}
                          onClick={() => setHandoffTargetJobId(null)}
                        >
                          取消
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={handoffBusy}
                          disabled={handoffBusy || handoffLoading || !handoffSelectedKey}
                          testId="org-msg-handoff-confirm"
                          onClick={() => {
                            const [providerId, ...rest] = handoffSelectedKey.split("::");
                            const modelId = rest.join("::");
                            if (!providerId || !handoffTargetJobId) return;
                            setHandoffBusy(true);
                            setHandoffError(null);
                            void api
                              .manualHandoffTicket(projectId, handoffTargetJobId, {
                                mode: "manual",
                                providerId,
                                modelId,
                              })
                              .then(() => {
                                setHandoffTargetJobId(null);
                                onActionDone?.();
                              })
                              .catch((err) => {
                                setHandoffError(
                                  err instanceof Error ? err.message : "切换模型失败",
                                );
                              })
                              .finally(() => setHandoffBusy(false));
                          }}
                        >
                          确认切换并恢复
                        </Button>
                      </div>
                    }
                  >
                    <div className="space-y-3">
                      {handoffLoading ? (
                        <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          正在读取已选模型池…
                        </p>
                      ) : handoffPoolEntries.length > 0 ? (
                        <StudioSelect
                          value={handoffSelectedKey}
                          onChange={setHandoffSelectedKey}
                          options={handoffPoolEntries.map((e) => ({
                            value: `${e.providerId}::${e.modelId}`,
                            label: `${e.providerId} / ${e.modelId}`,
                          }))}
                          placeholder="选择已选模型"
                          ariaLabel="目标可用模型"
                          testId="org-msg-handoff-select"
                          size="sm"
                        />
                      ) : (
                        <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          当前已选模型池为空，请先点击「模型设置」添加模型。
                        </p>
                      )}
                      {handoffError ? (
                        <p className="text-[11px] text-[var(--destructive,var(--gs-danger))]">
                          {handoffError}
                        </p>
                      ) : null}
                    </div>
                  </Dialog>
                ) : null}
              </div>
            );
          })() : null}
        </div>
      ) : null}

      {hasDecisionCard ? (
        <div
          data-testid={`org-msg-decision-card-${message.id}`}
          data-decision-status={
            isDecisionSuperseded ? "superseded" : isDecisionResolved ? "resolved" : "pending_decision"
          }
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot
                tone={
                  isDecisionSuperseded
                    ? "neutral"
                    : isDecisionResolved
                      ? "success"
                      : "warning"
                }
                size={6}
              />
              <span className="truncate">
                {readString(payload, ["title"]) || message.subject || "待决策事项"}
              </span>
            </div>
            <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              {isDecisionSuperseded ? "已作废" : isDecisionResolved ? "已决策" : "待拍板"}
            </span>
          </div>

          {readString(payload, ["rationale", "question", "summary", "reason"]) ? (
            <div className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
              <ChatAutolinkText
                text={readString(payload, ["rationale", "question", "summary", "reason"])!}
                mentions={msgMentions}
                members={members}
                onMentionClick={onMentionClick}
              />
            </div>
          ) : null}

          {actionError ? (
            <div
              role="alert"
              className="text-[11px] text-[var(--destructive,var(--gs-danger))]"
            >
              {actionError}
            </div>
          ) : null}

          {isDecisionSuperseded ? (
            <div className="gs-hairline-t pt-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              已作废{decisionSupersededReason ? ` · ${decisionSupersededReason}` : ""}
            </div>
          ) : isDecisionResolved ? (
            <div className="gs-hairline-t flex items-center gap-1.5 pt-2 text-[11px] font-medium text-[var(--success,var(--gs-success))]">
              <StatusDot tone="success" size={6} />
              <span>已决策：{decisionResolvedText}</span>
            </div>
          ) : decisionOptions.length > 0 ? (
            <div className="gs-hairline-t flex flex-col items-stretch gap-2 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5">
              {decisionOptions.map((opt, idx) => (
                <Button
                  key={opt.value}
                  variant={
                    opt.tone === "danger"
                      ? "danger"
                      : opt.tone === "primary" && idx === 0
                        ? "primary"
                        : "ghost"
                  }
                  size="sm"
                  disabled={busyDecisionChoice !== null}
                  loading={busyDecisionChoice === opt.value}
                  testId={`org-msg-decision-opt-${message.id}-${opt.value}`}
                  className={`max-sm:!h-[44px] max-sm:w-full max-sm:justify-center max-sm:text-[13px] max-sm:rounded-[10px] ${
                    opt.tone === "danger" || (opt.tone === "primary" && idx === 0)
                      ? ""
                      : "gs-mob-decision-opt-soft"
                  }`}
                  onClick={() => void handleDecisionSelect(opt)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasExplorePlanCard ? (
        <div
          data-testid={`org-msg-explore-plan-${message.id}`}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot
                tone={
                  exploreRevising
                    ? "accent"
                    : exploreStatus?.toLowerCase() === "converted"
                      ? "success"
                      : "info"
                }
                size={6}
              />
              <span className="truncate">{exploreTitle}</span>
            </div>
            {(explorePlanId || exploreDocPath || exploreTaskId) ? (
              <button
                type="button"
                data-testid={`org-msg-explore-open-${message.id}`}
                onClick={() => openExplorePlan(explorePlanId, exploreDocPath, exploreTaskId)}
                className="gs-comm-link inline-flex min-h-[44px] shrink-0 items-center text-[12px] font-medium hover:underline sm:min-h-0 sm:text-[11px]"
              >
                查看详情 ›
              </button>
            ) : null}
          </div>

          {exploreMetaParts.length > 0 ? (
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {exploreMetaParts.join(" · ")}
            </div>
          ) : null}

          {exploreSummary ? (
            <div className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
              <ChatAutolinkText
                text={exploreSummary}
                mentions={msgMentions}
                members={members}
                onMentionClick={onMentionClick}
              />
            </div>
          ) : null}

          {exploreLatestChange && exploreLatestChange !== exploreSummary ? (
            <div className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              最近更新：{exploreLatestChange}
            </div>
          ) : null}

          {exploreKeyPoints.length > 0 ? (
            <div className="space-y-1">
              <ul className="m-0 list-disc space-y-1 pl-4 text-[12px] leading-[18px] text-[var(--foreground,var(--gs-text-secondary))]">
                {(isCompact && !explorePointsExpanded && exploreKeyPoints.length > 2
                  ? exploreKeyPoints.slice(0, 2)
                  : exploreKeyPoints
                ).map((pt, idx) => (
                  <li key={idx}>{pt}</li>
                ))}
              </ul>
              {isCompact && exploreKeyPoints.length > 2 ? (
                <button
                  type="button"
                  data-testid={`org-msg-explore-points-toggle-${message.id}`}
                  onClick={() => setExplorePointsExpanded((v) => !v)}
                  className="gs-comm-link inline-flex min-h-[44px] items-center border-0 bg-transparent px-1 text-[12px] font-medium"
                >
                  {explorePointsExpanded
                    ? "收起要点"
                    : `展开全部 ${exploreKeyPoints.length} 条要点`}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasDiffCard ? (
        <div
          data-testid={`org-msg-diff-card-${message.id}`}
          className="gs-ring-hairline overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))]"
        >
          <div className="gs-hairline-b flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
            <span className="min-w-0 truncate font-mono font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              DIFF · {filePath ? splitDiffFilePath(filePath).name || filePath : "变更审阅"}
            </span>
            {(additions !== null || deletions !== null) ? (
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums">
                {additions !== null ? (
                  <span className="text-[var(--success,var(--gs-success))]">+{additions}</span>
                ) : null}
                {additions !== null && deletions !== null ? " " : null}
                {deletions !== null ? (
                  <span className="text-[var(--destructive,var(--gs-danger))]">-{deletions}</span>
                ) : null}
              </span>
            ) : null}
          </div>

          {diffLines.length > 0 ? (
            <div className="space-y-0.5 overflow-x-auto gs-scroll-chain-x px-2.5 py-2 font-mono text-[11px] leading-5">
              {diffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`truncate rounded-[4px] px-2.5 ${
                    line.kind === "add"
                      ? "gs-comm-diff-add"
                      : line.kind === "del"
                        ? "gs-comm-diff-del"
                        : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  {line.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <ChatAutolinkText
                text={readString(payload, ["summary"]) || "可打开辅助面板查看完整变更或任务报告。"}
                mentions={msgMentions}
                members={members}
                onMentionClick={onMentionClick}
              />
            </div>
          )}

          {actionError ? (
            <div
              role="alert"
              className="gs-hairline-t px-3 py-1.5 text-[11px] text-[var(--destructive,var(--gs-danger))]"
            >
              {actionError}
            </div>
          ) : null}

          <div className="gs-hairline-t flex flex-wrap items-center gap-1.5 px-3 py-2">
            {ticketId && !resolvedState ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  testId={`org-msg-merge-approve-${message.id}`}
                  disabled={busyAction !== null}
                  loading={busyAction === "approve"}
                  className="max-sm:!h-[44px]"
                  onClick={() => void handleMergeAction("approve")}
                >
                  批准合入
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  testId={`org-msg-merge-discard-${message.id}`}
                  disabled={busyAction !== null}
                  loading={busyAction === "discard"}
                  className="max-sm:!h-[44px]"
                  onClick={() => void handleMergeAction("discard")}
                >
                  退回修改
                </Button>
              </>
            ) : resolvedState ? (
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                  resolvedState === "approved"
                    ? "text-[var(--success,var(--gs-success))]"
                    : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                }`}
              >
                <StatusDot tone={resolvedState === "approved" ? "success" : "neutral"} size={6} />
                <span>{resolvedState === "approved" ? "已批准合入" : "已退回修改"}</span>
              </span>
            ) : null}

            {taskId && filePath ? (
              <Button
                variant="ghost"
                size="sm"
                testId={`org-msg-open-diff-${message.id}`}
                onClick={() => openDiff(taskId, filePath)}
                className="gs-comm-link"
              >
                在辅助面板看完整 Diff ›
              </Button>
            ) : taskId ? (
              <Button
                variant="ghost"
                size="sm"
                testId={`org-msg-open-report-${message.id}`}
                onClick={() => openReport(taskId)}
                className="gs-comm-link"
              >
                打开任务报告 ›
              </Button>
            ) : !ticketId ? (
              <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无可审批工单，请前往任务报告核查
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {hasWorkItemCard && workItemId ? (
        <button
          type="button"
          data-testid={`org-msg-work-item-${message.id}`}
          onClick={() => openWorkItem(workItemId)}
          className="gs-ring-hairline flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StatusDot tone={statusToTone(readString(payload, ["itemStatus"]))} size={6} />
              <span className="truncate">
                {readString(payload, ["itemKey"]) ? `${readString(payload, ["itemKey"])} · ` : ""}
                {readString(payload, ["itemTitle"]) || message.subject || "关联工作项"}
              </span>
            </div>
            {(readString(payload, ["summary"]) || readString(payload, ["itemStatus"])) ? (
              <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {readString(payload, ["summary"]) ? (
                  <ChatAutolinkText
                    text={readString(payload, ["summary"])!}
                    mentions={msgMentions}
                    members={members}
                    onMentionClick={onMentionClick}
                  />
                ) : (
                  `状态：${formatStatusZh(readString(payload, ["itemStatus"]))}`
                )}
              </div>
            ) : null}
          </div>
          <span className="gs-comm-link shrink-0 text-[11px] font-medium">
            打开详情 ›
          </span>
        </button>
      ) : null}

      {hasReportCard && taskId ? (
        <button
          type="button"
          data-testid={`org-msg-report-card-${message.id}`}
          onClick={() => openReport(taskId)}
          className="gs-ring-hairline flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
              {readString(payload, ["title"]) || message.subject || "任务报告"}
            </div>
            {readString(payload, ["summary"]) ? (
              <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <ChatAutolinkText
                  text={readString(payload, ["summary"])!}
                  mentions={msgMentions}
                  members={members}
                  onMentionClick={onMentionClick}
                />
              </div>
            ) : null}
          </div>
          <span className="gs-comm-link shrink-0 text-[11px] font-medium">
            打开任务报告 ›
          </span>
        </button>
      ) : null}

      {artifactObj ? (
        <div
          data-testid={`org-msg-artifact-${message.id}`}
          className="gs-ring-hairline flex w-full items-center justify-between gap-2 rounded-[8px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-2 text-[11px]"
        >
          <span className="flex min-w-0 items-center gap-2 text-[var(--foreground,var(--gs-text-secondary))]">
            <StatusDot tone="success" size={6} />
            <span className="truncate">
              关联产物：{readString(artifactObj, ["label", "name", "filePath"]) || "已生成产物"}
            </span>
          </span>
          {(readString(artifactObj, ["taskId"]) && readString(artifactObj, ["filePath"])) ? (
            <button
              type="button"
              onClick={() =>
                openDiff(
                  readString(artifactObj, ["taskId"])!,
                  readString(artifactObj, ["filePath"])!,
                )
              }
              className="gs-comm-link shrink-0 font-medium hover:underline"
            >
              查看 ›
            </button>
          ) : null}
        </div>
      ) : null}
      {cardMediaItems.length > 0 ? (
        <MediaLightbox
          open={lightboxIdx !== null}
          items={cardMediaItems}
          index={lightboxIdx ?? 0}
          onIndexChange={(next) => setLightboxIdx(next)}
          onClose={() => setLightboxIdx(null)}
        />
      ) : null}
    </div>
  );
}
