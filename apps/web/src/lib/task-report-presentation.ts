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
