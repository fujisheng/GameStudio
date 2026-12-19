import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  classifyConflictFeatureArea,
  stripRawFileListFromConflictText,
  type MergeConflictBrief,
  type MergeConflictCodeDetail,
  type MergeConflictFeaturePoint,
  type MergeConflictRelatedTicket,
  type MergeEscalationDecision,
  type MergeResolutionAttemptRecord,
} from "@gamestudio/protocol";
import type { MergeQueueItem, SchedulingTicket } from "./types.js";

const MAX_CODE_DETAIL_FILES = 16;
const MAX_DIFF_PREVIEW_LINES = 45;
const MAX_DIFF_PREVIEW_CHARS = 2400;

interface MergedTicketCandidateRow {
  id: string;
  title: string;
  latest_report_json: string | null;
  conflicting_files_json: string | null;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeTicketTitleForSimilarity(title: string): string {
  const primary = title.split(/[：:]/)[0] ?? title;
  return primary
    .replace(/[（(]\s*(?:重发|retry|重试|duplicate)\s*[)）]/gi, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .toLowerCase();
}

function computeDiceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  let totalB = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    totalB += 1;
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }
  const totalA = Math.max(1, a.length - 1);
  return (2 * intersection) / (totalA + Math.max(1, totalB));
}

function summarizeReportSummary(
  summary: string | null | undefined,
  fallbackTitle: string,
): string {
  const cleaned = String(summary || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallbackTitle;
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
}

function extractChangedFilesFromRow(
  latestReportJson: string | null,
  conflictingFilesJson: string | null,
): string[] {
  const files = new Set<string>();
  const report = parseJsonSafe<Record<string, unknown> | null>(latestReportJson, null);
  if (report && typeof report === "object") {
    const taskReport = report.taskReport as Record<string, unknown> | undefined;
    const scope = taskReport?.scope as Record<string, unknown> | undefined;
    if (Array.isArray(scope?.changedFiles)) {
      for (const f of scope.changedFiles) {
        if (typeof f === "string" && f.trim()) files.add(f.trim());
      }
    }
    if (Array.isArray(report.deliverables)) {
      for (const f of report.deliverables) {
        if (typeof f === "string" && f.includes("/")) files.add(f.trim());
      }
    }
  }
  const mqFiles = parseJsonSafe<string[]>(conflictingFilesJson, []);
  for (const f of mqFiles) {
    if (typeof f === "string" && f.trim()) files.add(f.trim());
  }
  return Array.from(files);
}

function findOverlappingMergedTickets(params: {
  db: Database.Database;
  projectId: string;
  currentTicketId: string;
  currentTitle: string;
  conflictingFiles: string[];
}): {
  related: MergeConflictRelatedTicket[];
  filesByTicketId: Map<string, Set<string>>;
} {
  const rows = params.db
    .prepare(
      `SELECT st.id, st.title, st.latest_report_json, mq.conflicting_files_json
       FROM scheduling_tickets st
       LEFT JOIN scheduling_merge_queue mq ON mq.ticket_id = st.id
       WHERE st.project_id = ? AND st.id != ? AND st.status = 'merged'
       ORDER BY st.updated_at DESC
       LIMIT 30`,
    )
    .all(params.projectId, params.currentTicketId) as MergedTicketCandidateRow[];

  const currentNormTitle = normalizeTicketTitleForSimilarity(params.currentTitle);
  const conflictSet = new Set(params.conflictingFiles);
  const related: MergeConflictRelatedTicket[] = [];
  const filesByTicketId = new Map<string, Set<string>>();

  for (const row of rows) {
    const touchedFiles = extractChangedFilesFromRow(
      row.latest_report_json,
      row.conflicting_files_json,
    );
    const touchedSet = new Set(touchedFiles);
    filesByTicketId.set(row.id, touchedSet);

    let overlapCount = 0;
    for (const f of conflictSet) {
      if (touchedSet.has(f)) overlapCount += 1;
    }

    const rowNormTitle = normalizeTicketTitleForSimilarity(row.title);
    const titleSim = computeDiceSimilarity(currentNormTitle, rowNormTitle);
    const exactMatch = Boolean(currentNormTitle && currentNormTitle === rowNormTitle);
    const isLikelyDuplicate =
      exactMatch ||
      titleSim >= 0.8 ||
      (overlapCount >= 2 && titleSim >= 0.5);

    if (overlapCount === 0 && !isLikelyDuplicate) continue;

    const report = parseJsonSafe<Record<string, unknown> | null>(
      row.latest_report_json,
      null,
    );
    const summaryText =
      typeof report?.summary === "string"
        ? report.summary
        : typeof (report?.taskReport as Record<string, unknown> | undefined)?.outcome ===
              "object" &&
            typeof (
              (report?.taskReport as Record<string, unknown>).outcome as Record<
                string,
                unknown
              >
            )?.achieved === "string"
          ? String(
              (
                (report?.taskReport as Record<string, unknown>).outcome as Record<
                  string,
                  unknown
                >
              ).achieved,
            )
          : row.title;

    related.push({
      ticketId: row.id,
      title: row.title,
      summary: summarizeReportSummary(summaryText, row.title),
      overlapCount,
      isLikelyDuplicate,
    });
  }

  related.sort((a, b) => {
    if (a.isLikelyDuplicate !== b.isLikelyDuplicate) {
      return a.isLikelyDuplicate ? -1 : 1;
    }
    return b.overlapCount - a.overlapCount;
  });

  return { related, filesByTicketId };
}

function buildFeatureIncomingDescription(
  featureArea: string,
  ticketSummary: string,
  fileCount: number,
): string {
  const shortSummary = summarizeReportSummary(ticketSummary, "");
  if (
    featureArea.includes("Markdown") &&
    /markdown|图表|插件|音视频|公式/i.test(shortSummary)
  ) {
    return `${shortSummary}（涉及 ${fileCount} 处变更）`;
  }
  return `当前待合入工单对「${featureArea}」进行了适配调整（涉及 ${fileCount} 处改动）：${shortSummary || featureArea}`;
}

function buildFeatureMainlineDescription(
  featureArea: string,
  areaTickets: MergeConflictRelatedTicket[],
  allRelatedTickets: MergeConflictRelatedTicket[],
): string {
  const matched =
    areaTickets.length > 0 ? areaTickets : allRelatedTickets.filter((t) => t.isLikelyDuplicate);
  if (matched.length === 0) {
    return `主干已存在同区域「${featureArea}」更新，需与当前分支取舍合并`;
  }
  const primary = matched[0]!;
  if (primary.isLikelyDuplicate) {
    return `主干已合入同主题工单「${primary.ticketId}」：${primary.summary}`;
  }
  return `主干近期已合入「${primary.ticketId}」(${primary.title.split(/[：:]/)[0]})：${primary.summary}`;
}

function safeGit(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

function capDiffPreview(rawDiff: string | null): string | null {
  if (!rawDiff || !rawDiff.trim()) return null;
  const lines = rawDiff.split(/\r?\n/);
  const sliced = lines.slice(0, MAX_DIFF_PREVIEW_LINES);
  let joined = sliced.join("\n");
  if (lines.length > MAX_DIFF_PREVIEW_LINES) {
    joined += `\n... (已折叠后续 ${lines.length - MAX_DIFF_PREVIEW_LINES} 行)`;
  }
  if (joined.length > MAX_DIFF_PREVIEW_CHARS) {
    joined = `${joined.slice(0, MAX_DIFF_PREVIEW_CHARS)}\n... (已截断)`;
  }
  return joined;
}

function collectCodeDetails(params: {
  conflictingFiles: string[];
  worktreePath: string | null;
  baseGitRef: string | null;
}): MergeConflictCodeDetail[] {
  const canInspectGit = Boolean(
    params.worktreePath &&
      params.baseGitRef &&
      fs.existsSync(params.worktreePath),
  );
  const diffRange =
    canInspectGit && params.baseGitRef ? `${params.baseGitRef}..HEAD` : null;

  const numstatByPath = new Map<string, string>();
  if (canInspectGit && params.worktreePath && diffRange) {
    const rawNumstat = safeGit(params.worktreePath, [
      "diff",
      "--numstat",
      diffRange,
    ]);
    if (rawNumstat) {
      for (const line of rawNumstat.split(/\r?\n/)) {
        const parts = line.split("\t");
        if (parts.length >= 3) {
          const added = parts[0] ?? "0";
          const deleted = parts[1] ?? "0";
          const filePath = parts.slice(2).join("\t").trim();
          numstatByPath.set(filePath, `+${added} / -${deleted}`);
        }
      }
    }
  }

  return params.conflictingFiles.slice(0, MAX_CODE_DETAIL_FILES).map((filePath) => {
    let diffPreview: string | null = null;
    if (canInspectGit && params.worktreePath && diffRange) {
      const rawDiff = safeGit(params.worktreePath, [
        "diff",
        "-U3",
        diffRange,
        "--",
        filePath,
      ]);
      diffPreview = capDiffPreview(rawDiff);
    }
    return {
      path: filePath,
      featureArea: classifyConflictFeatureArea(filePath),
      stat: numstatByPath.get(filePath) ?? null,
      diffPreview,
    };
  });
}

/** 根据冲突文件、工单上下文与主干已合入历史，构建“先看功能点、展开再看代码”的结构化冲突简报 */
export function buildMergeConflictBrief(params: {
  db: Database.Database;
  projectId: string;
  ticket: SchedulingTicket;
  mergeItem: MergeQueueItem;
  projectRoot: string | null;
}): MergeConflictBrief {
  const conflictingFiles = params.mergeItem.conflictingFiles ?? [];
  const incomingSummary = summarizeReportSummary(
    params.ticket.latestReport?.summary ||
      params.ticket.mandate.split(/\r?\n/)[0],
    params.ticket.title,
  );

  const { related, filesByTicketId } = findOverlappingMergedTickets({
    db: params.db,
    projectId: params.projectId,
    currentTicketId: params.ticket.id,
    currentTitle: params.ticket.title,
    conflictingFiles,
  });

  const areaBuckets = new Map<string, string[]>();
  for (const file of conflictingFiles) {
    const area = classifyConflictFeatureArea(file);
    const list = areaBuckets.get(area) ?? [];
    list.push(file);
    areaBuckets.set(area, list);
  }
  if (areaBuckets.size === 0) {
    areaBuckets.set(classifyConflictFeatureArea(params.ticket.title), []);
  }

  const relatedById = new Map(related.map((item) => [item.ticketId, item]));
  const featurePoints: MergeConflictFeaturePoint[] = Array.from(
    areaBuckets.entries(),
  ).map(([featureArea, files], idx) => {
    const areaTickets: MergeConflictRelatedTicket[] = [];
    const seenTicket = new Set<string>();
    for (const [ticketId, touchedSet] of filesByTicketId.entries()) {
      const meta = relatedById.get(ticketId);
      if (!meta || seenTicket.has(ticketId)) continue;
      if (files.some((f) => touchedSet.has(f))) {
        seenTicket.add(ticketId);
        areaTickets.push(meta);
      }
    }
    areaTickets.sort((a, b) =>
      a.isLikelyDuplicate === b.isLikelyDuplicate
        ? b.overlapCount - a.overlapCount
        : a.isLikelyDuplicate
          ? -1
          : 1,
    );

    return {
      id: `fp-${idx + 1}`,
      featureArea,
      incomingChange: buildFeatureIncomingDescription(
        featureArea,
        incomingSummary,
        files.length || 1,
      ),
      mainlineChange: buildFeatureMainlineDescription(
        featureArea,
        areaTickets,
        related,
      ),
      files,
      ...(areaTickets.length > 0 ? { relatedTickets: areaTickets } : {}),
    };
  });

  const dupTicket = related.find((r) => r.isLikelyDuplicate);
  const rawReasonSummary = stripRawFileListFromConflictText(
    params.mergeItem.lastError || "",
  );
  const auditHistory: MergeResolutionAttemptRecord[] = Array.isArray(
    params.mergeItem.resolutionAudit,
  )
    ? params.mergeItem.resolutionAudit
    : [];
  const latestFunctionalRecord = [...auditHistory]
    .reverse()
    .find((rec) => rec.outcome === "functional_conflict");
  const functionalPoints = latestFunctionalRecord?.functionalConflictPoints;
  const functionalAnalysis = latestFunctionalRecord?.summary ?? null;
  const latestUnresolved = [...auditHistory]
    .reverse()
    .find(
      (rec) =>
        rec.outcome === "unresolved" ||
        rec.outcome === "gate_failed" ||
        rec.outcome === "needs_escalation",
    );
  const hadEscalatedAttempt = auditHistory.some((rec) => rec.escalated);
  const escalationReason: MergeEscalationDecision | undefined =
    params.mergeItem.escalationReason ??
    (latestFunctionalRecord
      ? "functional_conflict"
      : hadEscalatedAttempt
        ? "unresolved_after_escalation"
        : undefined);
  const conflictCategory =
    params.mergeItem.conflictClassification ??
    (escalationReason === "functional_conflict" ||
    escalationReason === "locked_constraint_conflict"
      ? "functional_conflict"
      : escalationReason === "producer_approval_required" ||
          escalationReason === "environment_blocked"
        ? "environment_or_policy"
        : auditHistory.length > 0
          ? "non_functional"
          : undefined);
  const totalFilesCount = conflictingFiles.length;

  let headline: string;
  if (escalationReason === "functional_conflict") {
    headline = `检测到功能冲突（涉及 ${featurePoints.length} 个功能点），需你拍板取舍：${functionalAnalysis || rawReasonSummary}`;
  } else if (escalationReason === "locked_constraint_conflict") {
    headline = `冲突涉及锁定约束账本文件（${featurePoints.length} 个功能点），需你人工裁决：`;
  } else if (escalationReason === "producer_approval_required") {
    headline = `该分支已通过自动合并与门禁校验（涉及 ${featurePoints.length} 个功能点），等待你确认合入主干：`;
  } else if (escalationReason === "unresolved_after_escalation") {
    headline = hadEscalatedAttempt
      ? `该分支属非功能性冲突或门禁异常，已自动尝试标准档与能力升档后仍未能自动解决（涉及 ${featurePoints.length} 个功能点）：`
      : `该分支在 ${featurePoints.length} 个功能点与主干发生合并阻断（${rawReasonSummary}），请按功能点决定合入或废弃：`;
  } else {
    headline = dupTicket
      ? `该分支与主干已合入的同主题工单「${dupTicket.ticketId}」等在 ${featurePoints.length} 个功能点存在重叠（涉及 ${totalFilesCount} 处文件），请按功能点决定去留：`
      : `该分支在 ${featurePoints.length} 个功能点与主干发生合并阻断（${rawReasonSummary}），请按功能点决定合入或废弃：`;
  }

  let recommendation: string;
  if (escalationReason === "functional_conflict") {
    recommendation =
      latestFunctionalRecord?.recommendedAction ||
      (dupTicket
        ? `检测到主干已合入同主题重发工单 ${dupTicket.ticketId}（${dupTicket.title}），请确认保留主干版本还是以当前分支功能为准；如需补充合并说明，可直接在下方填写指引或进入任务会话继续指示。`
        : "两侧修改在功能行为上存在互斥/覆盖，系统已停止无意义升档重试。请在下方输入你的取舍指引（自动唤醒继续整合），或直接选择废弃分支。");
  } else if (escalationReason === "unresolved_after_escalation" && hadEscalatedAttempt) {
    recommendation =
      latestUnresolved?.recommendedAction ||
      "已按非功能冲突完成标准档与能力升档自动整合但仍未彻底消解；你可以直接在下方输入补充指引（或进入该任务会话发送消息）唤醒 Worker 继续解决并自动重新合入，也可选择废弃分支。";
  } else if (dupTicket) {
    recommendation = `检测到主干已合入同主题重发工单 ${dupTicket.ticketId}（${dupTicket.title}），若主干已具备所需完整能力，建议选择「废弃该工单分支并删除 Worktree」保留主干；若需补充该分支独有改动，请确认后合入。`;
  } else if (related.length > 0) {
    recommendation = `与主干已合入工单 ${related.map((r) => r.ticketId).join("、")} 存在功能区重叠；确认以当前分支覆盖或手动整并请选合入，若主干版本更完整请选废弃分支。`;
  } else {
    recommendation =
      "当前分支改动无法自动无冲突合入，请根据上方冲突功能点决定强制合入、输入指引唤醒继续解决或废弃分支；需要核对行级改动时可展开底部代码详情。";
  }

  const codeDetails = collectCodeDetails({
    conflictingFiles,
    worktreePath: params.ticket.worktreePath,
    baseGitRef: params.ticket.baseGitRef,
  });

  return {
    headline,
    recommendation,
    incomingFeature: {
      ticketId: params.ticket.id,
      title: params.ticket.title,
      summary: incomingSummary,
    },
    overlappingMergedTickets: related,
    featurePoints,
    codeDetails,
    worktreePath: params.ticket.worktreePath,
    branchName: params.ticket.branchName,
    ...(escalationReason ? { escalationReason } : {}),
    ...(conflictCategory ? { conflictCategory } : {}),
    ...(auditHistory.length > 0 ? { escalationHistory: auditHistory } : {}),
    ...(functionalAnalysis ? { functionalConflictAnalysis: functionalAnalysis } : {}),
    ...(functionalPoints && functionalPoints.length > 0
      ? { functionalConflictPoints: functionalPoints }
      : {}),
    ...(latestUnresolved?.summary && hadEscalatedAttempt
      ? { escalationFailureDetail: latestUnresolved.summary }
      : {}),
    canResumeInSession: true,
  };
}
