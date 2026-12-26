import {
  TASK_REPORT_TYPES,
  TASK_REPORT_TYPE_SPECS,
  getTaskReportTypeSpec,
  resolveTaskReportType,
  type TaskReportFindingConfidence,
  type TaskReportOptionVerdict,
  type TaskReportQaCaseResult,
  type TaskReportQaDefectSeverity,
  type TaskReportQaDefectStatus,
  type TaskReportQaVerdict,
  type TaskReportRequirementStateValue,
  type TaskReportType,
  type TaskReportTypeSpec,
  type TaskReportTypedData,
} from "@gamestudio/protocol";
import type { TaskReportRecord } from "./api";
import type { StudioIconName } from "../components/icons";
import { stripMarkdownFrontmatter } from "./wiki-filters";

export {
  TASK_REPORT_TYPES,
  TASK_REPORT_TYPE_SPECS,
  getTaskReportTypeSpec,
};
export type { TaskReportType, TaskReportTypeSpec };

export const REPORT_OWNER_LABEL_MAP: Readonly<Record<string, string>> = {
  producer: "制作人拍板",
  worker: "Worker 自主",
  constraint: "硬约束锁定",
  team: "团队共识",
};

export const ART_ASSET_KIND_LABEL_MAP: Readonly<Record<string, string>> = {
  "2d": "2D 原画/贴图",
  "3d": "3D 模型",
  vfx: "VFX 特效",
  ui: "UI 美术",
  audio: "音效/BGM",
  shader: "着色器",
  other: "其他资产",
};

export function resolveClientReportType(
  report: Pick<
    TaskReportRecord,
    | "reportType"
    | "reportTypeInferred"
    | "typedData"
    | "taskType"
    | "roleLabel"
    | "title"
    | "processArtifacts"
  >,
): { reportType: TaskReportType; inferred: boolean } {
  if (report.reportType) {
    return {
      reportType: report.reportType,
      inferred: Boolean(report.reportTypeInferred),
    };
  }
  return resolveTaskReportType({
    typedData: report.typedData,
    taskType: report.taskType,
    roleLabel: report.roleLabel,
    title: report.title,
    processArtifactKinds: (report.processArtifacts ?? []).map((a) => a.kind),
  });
}

export function getClientTypedData(
  report: Pick<TaskReportRecord, "typedData">,
): TaskReportTypedData {
  return report.typedData ?? {};
}

export function getReportTypeIcon(reportType: TaskReportType): StudioIconName {
  return getTaskReportTypeSpec(reportType).icon as StudioIconName;
}

export function getReportDimensionLabel(
  reportType: TaskReportType,
  dimKey: string,
): string {
  const spec = getTaskReportTypeSpec(reportType);
  return spec.dimensions.find((d) => d.key === dimKey)?.label ?? dimKey;
}

export function getQaVerdictMeta(verdict: TaskReportQaVerdict | undefined): {
  label: string;
  badgeClass: string;
  calloutClass: string;
  icon: StudioIconName;
} {
  switch (verdict) {
    case "fail":
      return {
        label: "拦截退回",
        badgeClass: "gs-badge gs-badge-danger",
        calloutClass: "gs-callout gs-callout-danger",
        icon: "alert-triangle",
      };
    case "conditional_pass":
      return {
        label: "有条件放行",
        badgeClass: "gs-badge gs-badge-warning",
        calloutClass: "gs-callout gs-callout-warning",
        icon: "alert-circle",
      };
    case "pass":
    default:
      return {
        label: "验收通过",
        badgeClass: "gs-badge gs-badge-success",
        calloutClass: "gs-doc-surface",
        icon: "check-circle",
      };
  }
}

export function getQaDefectSeverityMeta(
  severity: TaskReportQaDefectSeverity | undefined,
): { label: string; badgeClass: string } {
  switch (severity) {
    case "hard_fail":
      return { label: "Hard Fail", badgeClass: "gs-badge gs-badge-danger" };
    case "p1":
      return { label: "P1", badgeClass: "gs-badge gs-badge-warning" };
    case "p2":
    default:
      return { label: "P2", badgeClass: "gs-badge gs-badge-neutral" };
  }
}

export function getQaDefectStatusLabel(
  status: TaskReportQaDefectStatus | undefined,
): string {
  switch (status) {
    case "fixed":
      return "已修复";
    case "waived":
      return "已豁免";
    case "open":
    default:
      return "待处理";
  }
}

export function getQaCaseResultMeta(
  result: TaskReportQaCaseResult | undefined,
): { label: string; badgeClass: string } {
  switch (result) {
    case "fail":
      return { label: "失败", badgeClass: "gs-badge gs-badge-danger" };
    case "skipped":
      return { label: "跳过", badgeClass: "gs-badge gs-badge-neutral" };
    case "pass":
    default:
      return { label: "通过", badgeClass: "gs-badge gs-badge-success" };
  }
}

export function getRequirementStateMeta(
  state: TaskReportRequirementStateValue | undefined,
): { label: string; badgeClass: string } {
  switch (state) {
    case "locked":
      return { label: "已锁定", badgeClass: "gs-badge gs-badge-neutral" };
    case "assumption":
      return { label: "待确认假设", badgeClass: "gs-badge gs-badge-warning" };
    case "target":
    default:
      return { label: "目标指标", badgeClass: "gs-badge gs-badge-neutral" };
  }
}

export function getResearchConfidenceMeta(
  confidence: TaskReportFindingConfidence | undefined,
): { label: string; badgeClass: string } {
  switch (confidence) {
    case "verified":
      return { label: "已实证", badgeClass: "gs-badge gs-badge-success" };
    case "pending":
      return { label: "待验证", badgeClass: "gs-badge gs-badge-warning" };
    case "inferred":
    default:
      return { label: "合理推断", badgeClass: "gs-badge gs-badge-neutral" };
  }
}

export function getOptionVerdictMeta(
  verdict: TaskReportOptionVerdict | undefined,
): { label: string; badgeClass: string } {
  switch (verdict) {
    case "recommended":
      return { label: "推荐采用", badgeClass: "gs-badge gs-badge-success" };
    case "rejected":
      return { label: "淘汰", badgeClass: "gs-badge gs-badge-neutral" };
    case "viable":
    default:
      return { label: "可行备选", badgeClass: "gs-badge gs-badge-neutral" };
  }
}

/* =====================================================================
 * Editorial Presentation & Sanitization Helpers (Unified UI v3)
 * ===================================================================== */

function normalizeHeadingForCompare(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

const GENERIC_REPORT_H1_SET = new Set([
  "任务报告",
  "执行摘要",
  "报告详情",
  "taskreport",
  "executivesummary",
  "summary",
]);

const REPORT_PREAMBLE_LINE_RE =
  /^(?:status|version|date|author|report_type|reporttype|task_id|taskid|branch|commit|source|role)\s*:\s*[^\r\n]+$/i;

/**
 * 清理报告 Markdown 正文：
 * 1) 剥离顶部 YAML frontmatter；
 * 2) 剥离顶部冗余元数据 preamble 行；
 * 3) 移除与报告标题重复（或通用）的首个 H1 标题；
 * 4) 将代码块外剩余的 ATX `# ` 标题降级为 `## `，保障整篇详情严格仅 1 个 H1。
 */
export function sanitizeReportMarkdown(
  raw: string | null | undefined,
  title?: string,
  options?: { demoteRemainingH1?: boolean },
): string {
  if (!raw) return "";
  let body = stripMarkdownFrontmatter(raw).replace(/^\s+/, "");

  // Strip leading YAML-like key: value preamble lines (if any escaped frontmatter delimiters)
  const linesBefore = body.split(/\r?\n/);
  let startIdx = 0;
  while (startIdx < linesBefore.length) {
    const line = (linesBefore[startIdx] ?? "").trim();
    if (!line) {
      if (startIdx === 0) {
        startIdx += 1;
        continue;
      }
      // Blank line after preamble ends preamble scanning
      startIdx += 1;
      break;
    }
    if (REPORT_PREAMBLE_LINE_RE.test(line)) {
      startIdx += 1;
      continue;
    }
    break;
  }
  if (startIdx > 0 && linesBefore.slice(0, startIdx).some((l) => REPORT_PREAMBLE_LINE_RE.test(l.trim()))) {
    body = linesBefore.slice(startIdx).join("\n").replace(/^\s+/, "");
  }

  // Strip leading H1 if it duplicates the report title or is a generic boilerplate heading
  const h1Match = body.match(/^#\s+([^\r\n]+)\r?\n*/);
  if (h1Match) {
    const h1Norm = normalizeHeadingForCompare(h1Match[1] ?? "");
    const titleNorm = title ? normalizeHeadingForCompare(title) : "";
    const isGeneric = GENERIC_REPORT_H1_SET.has(h1Norm);
    const isDuplicateTitle =
      Boolean(h1Norm) &&
      Boolean(titleNorm) &&
      (h1Norm === titleNorm ||
        (h1Norm.length >= 4 &&
          titleNorm.length >= 4 &&
          (h1Norm.includes(titleNorm) || titleNorm.includes(h1Norm))));
    if (isGeneric || isDuplicateTitle) {
      body = body.slice(h1Match[0].length).replace(/^\s+/, "");
    }
  }

  if (options?.demoteRemainingH1 !== false) {
    const lines = body.split(/\r?\n/);
    let inFence = false;
    let fenceMarker = "";
    const out = lines.map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1]![0]!;
        if (!inFence) {
          inFence = true;
          fenceMarker = marker;
        } else if (marker === fenceMarker) {
          inFence = false;
          fenceMarker = "";
        }
        return line;
      }
      if (!inFence && /^#\s+/.test(line)) {
        return `#${line}`;
      }
      return line;
    });
    body = out.join("\n");
  }

  return body.trim();
}

/**
 * 将报告摘要 Markdown 转换为干净的单行/多行纯文本预览，避免汇总页泄露 `#` / `**` / `|---|`。
 */
export function stripMarkdownForPreview(
  raw: string | null | undefined,
  title?: string,
): string {
  const cleaned = sanitizeReportMarkdown(raw, title, { demoteRemainingH1: false });
  if (!cleaned) return "";
  const withoutTablesAndCode = cleaned
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (/^\|.*\|$/.test(t)) return false;
      if (/^:?-+:?(?:\s*\|\s*:?-+:?)+$/.test(t)) return false;
      return true;
    })
    .join(" ");
  return withoutTablesAndCode
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[`*_~>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 相对时间格式化（用于报告目录与单行元信息点线） */
export function formatRelativeReportTime(
  ts?: number | null,
  now = Date.now(),
): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMs = now - ts;
  if (diffMs < 60_000) return "刚刚";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  try {
    const d = new Date(ts);
    const currentYear = new Date(now).getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() === currentYear ? `${mm}-${dd}` : `${d.getFullYear()}-${mm}-${dd}`;
  } catch {
    return "";
  }
}

/** 紧凑可读的报告短编号（隐藏冗长前缀与完整 UUID） */
export function formatReportShortRef(taskId: string): string {
  const clean = taskId.trim();
  if (!clean) return "";
  const stripped = clean.replace(/^(?:uiv3-rep-|task-report-|report-|ticket-|job-)/i, "");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(stripped)) {
    return `#${stripped.slice(0, 8)}`;
  }
  if (stripped.length <= 18) {
    return `#${stripped}`;
  }
  const parts = stripped.split("-").filter(Boolean);
  if (parts.length >= 2) {
    const tail2 = parts.slice(-2).join("-");
    if (tail2.length <= 20) {
      return `#${tail2}`;
    }
    const last = parts[parts.length - 1]!;
    return `#${last.length > 16 ? last.slice(0, 16) : last}`;
  }
  return `#${stripped.slice(0, 14)}`;
}

/** 解析指标字符串（如 "P95 帧耗：11.2 ms (-3.8 ms)"）供无框 tabular-nums 条带展示 */
export function parseReportMetricParts(
  raw: string,
): { label: string; value: string; delta?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sepMatch = trimmed.match(/^([^：:]{1,20})[：:]\s*(.+)$/);
  if (!sepMatch) return null;
  const label = sepMatch[1]!.trim();
  const rest = sepMatch[2]!.trim();
  const deltaMatch = rest.match(/^(.*?)\s*[（(]([^()（）]+)[)）]\s*$/);
  if (deltaMatch) {
    return {
      label,
      value: deltaMatch[1]!.trim(),
      delta: deltaMatch[2]!.trim(),
    };
  }
  return { label, value: rest };
}

/** 智能缩短过深目录路径（保留首段与末两段），适配单行改动文件列表 */
export function formatSmartTruncatedDir(dir: string): string {
  const clean = dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) return "";
  const parts = clean.split("/");
  if (parts.length <= 3 && clean.length <= 30) {
    return clean;
  }
  if (parts.length <= 2) {
    return clean;
  }
  return `${parts[0]}/…/${parts.slice(-2).join("/")}`;
}

/** 无框语义文字色调（取代大面积带边框药丸标签） */
export function getQaVerdictTextClass(verdict: TaskReportQaVerdict | undefined): string {
  if (verdict === "fail") return "text-[var(--destructive,var(--gs-danger))]";
  if (verdict === "conditional_pass") return "text-[var(--warning,var(--gs-warning))]";
  return "text-[var(--success,var(--gs-success))]";
}

export function getQaDefectSeverityTextClass(
  severity: TaskReportQaDefectSeverity | undefined,
): string {
  if (severity === "hard_fail") return "text-[var(--destructive,var(--gs-danger))]";
  if (severity === "p1") return "text-[var(--warning,var(--gs-warning))]";
  return "text-[var(--muted-foreground,var(--gs-text-muted))]";
}

export function getQaCaseResultTextClass(
  result: TaskReportQaCaseResult | undefined,
): string {
  if (result === "fail") return "text-[var(--destructive,var(--gs-danger))]";
  if (result === "skipped") return "text-[var(--muted-foreground,var(--gs-text-muted))]";
  return "text-[var(--success,var(--gs-success))]";
}

export function getRequirementStateTextClass(
  state: TaskReportRequirementStateValue | undefined,
): string {
  if (state === "assumption") return "text-[var(--warning,var(--gs-warning))]";
  if (state === "locked") return "text-[var(--foreground,var(--gs-text-strong))]";
  return "text-[var(--muted-foreground,var(--gs-text-muted))]";
}

export function getResearchConfidenceTextClass(
  confidence: TaskReportFindingConfidence | undefined,
): string {
  if (confidence === "verified") return "text-[var(--success,var(--gs-success))]";
  if (confidence === "pending") return "text-[var(--warning,var(--gs-warning))]";
  return "text-[var(--muted-foreground,var(--gs-text-muted))]";
}

export function getOptionVerdictTextClass(
  verdict: TaskReportOptionVerdict | undefined,
): string {
  if (verdict === "recommended") return "text-[var(--success,var(--gs-success))]";
  if (verdict === "rejected") return "text-[var(--muted-foreground,var(--gs-text-muted))]";
  return "text-[var(--foreground,var(--gs-text-secondary))]";
}
