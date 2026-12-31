import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  SchedulingTaskTypeSchema,
  SessionPurposeSchema,
  TASK_REPORT_TYPES,
  TaskReportPayloadSchema,
  classifySchedulingTaskType,
  computeTaskReportCompleteness,
  getTaskReportTypeSpec,
  normalizeTaskReportType,
  parseFidelityMandate,
  parseTaskReportPayloadLenient,
  resolveTaskReportType,
  type ListTaskReportsQuery,
  type SchedulingTaskType,
  type SessionPurpose,
  type TaskReportArchitecture,
  type TaskReportCompleteness,
  type TaskReportDecisionItem,
  type TaskReportImplementation,
  type TaskReportOutcome,
  type TaskReportPayload,
  type TaskReportSource,
  type TaskReportTechnicalChoice,
  type TaskReportType,
  type TaskReportTypedData,
} from "@gamestudio/protocol";
import { parseJson, ServiceError, stringifyJson } from "./json-helpers.js";
import { ensureProjectGitExcludeEntries } from "./gamestudio-paths.js";
import {
  scanProjectKnowledge,
  type ExcludedKnowledgeCandidate,
  type KnowledgeItemRef,
  type KnowledgeJobInput,
  type ProjectKnowledgeItem,
} from "./project-knowledge-service.js";
import type { GateReport } from "./durable-execution-service.js";

const TASK_REPORTS_SNAPSHOT_DIR = path.join(".gamestudio", "task-reports");
const MAX_REPORT_MEDIA_BYTES = 20 * 1024 * 1024;
const ALLOWED_REPORT_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};
const PERSISTED_TASK_REPORT_MEDIA_URL_RE =
  /^\/api\/projects\/[^/]+\/task-reports\/[^/]+\/media\/[^/?#]+$/;

function sanitizeMediaSegment(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
  }
  return cleaned;
}

function sanitizeMediaFilename(rawName: string, ext: string): string {
  const base = path.posix.basename(rawName.replace(/\\/g, "/")).replace(/\0/g, "");
  const rawStem = ext && base.toLowerCase().endsWith(ext)
    ? base.slice(0, base.length - ext.length)
    : base;
  const stem = rawStem
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 96);
  return `${stem || "image"}${ext}`;
}

function resolveTaskReportMediaDir(
  dataDir: string,
  projectId: string,
  taskId: string,
): string {
  return path.resolve(
    dataDir,
    "artifacts",
    "task-reports",
    sanitizeMediaSegment(projectId),
    sanitizeMediaSegment(taskId),
  );
}

function buildTaskReportMediaUrl(
  projectId: string,
  taskId: string,
  filename: string,
): string {
  return `/api/projects/${encodeURIComponent(projectId)}/task-reports/${encodeURIComponent(taskId)}/media/${encodeURIComponent(filename)}`;
}

function isPersistedTaskReportMediaUrl(rawPath: string): boolean {
  return PERSISTED_TASK_REPORT_MEDIA_URL_RE.test(rawPath.trim());
}

function decodeMediaUrlFilename(rawUrl: string): string {
  const idx = rawUrl.lastIndexOf("/");
  const segment = idx >= 0 ? rawUrl.slice(idx + 1) : rawUrl;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function isContainedRealPath(candidateReal: string, rootReal: string): boolean {
  return (
    candidateReal === rootReal ||
    candidateReal.startsWith(rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`)
  );
}

function extractMediaExtension(rawPath: string): string {
  const stripped = rawPath.trim().split(/[?#]/)[0] ?? "";
  return path.extname(stripped).toLowerCase();
}

interface TaskReportRow {
  task_id: string;
  project_id: string;
  title: string;
  role_label: string;
  source: TaskReportSource;
  report_type: string | null;
  executive_summary: string;
  decisions_json: string;
  technical_choices_json: string;
  architecture_json: string;
  implementation_json: string;
  outcome_json: string;
  typed_data_json: string | null;
  process_artifacts_json: string;
  wiki_docs_updated_json: string;
  report_md_path: string | null;
  source_session_id?: string | null;
  initiator_member_id?: string | null;
  work_item_id?: string | null;
  created_at: number;
  updated_at: number;
}

interface WorkerJobRecordRow {
  id: string;
  project_id: string;
  task_title: string;
  role_label: string;
  task_type: string | null;
  agent_id: string;
  model_id: string | null;
  model_tier: string | null;
  status: string;
  spec_md: string;
  result_summary: string | null;
  last_error: string | null;
  gate_status: string | null;
  gate_report_json: string | null;
  attempt_no: number;
  owner_member_id?: string | null;
  initiator_member_id?: string | null;
  session_purpose?: string | null;
  item_id?: string | null;
  created_at: number;
  started_at: number | null;
  updated_at: number;
  finished_at: number | null;
  archived_at: number | null;
}

interface TicketMetaRow {
  id: string;
  item_id: string | null;
  owner_member_id?: string | null;
  initiator_member_id?: string | null;
  session_purpose?: string | null;
  explore_plan_id: string | null;
  branch_name: string | null;
  merge_commit_sha: string | null;
  latest_report_json: string | null;
  status: string;
}

interface HumanInputRow {
  ticket_id: string;
  kind: string;
  text: string;
  created_at: number;
}

export interface TaskReportProcessArtifact {
  path: string;
  name: string;
  title: string;
  category: string;
  kind: string;
  docType?: string;
  rawUrl?: string;
}

export interface TaskReportRecord {
  taskId: string;
  projectId: string;
  title: string;
  roleLabel: string;
  taskType: SchedulingTaskType;
  reportType: TaskReportType;
  reportTypeInferred: boolean;
  status: string;
  source: TaskReportSource;
  agentId: string | null;
  modelId: string | null;
  modelTier: string | null;
  attemptNo: number;
  branchName: string | null;
  mergeCommitSha: string | null;
  durationMs: number | null;
  executiveSummary: string;
  decisions: TaskReportDecisionItem[];
  technicalChoices: TaskReportTechnicalChoice[];
  architecture: TaskReportArchitecture;
  implementation: TaskReportImplementation;
  outcome: TaskReportOutcome;
  typedData: TaskReportTypedData;
  gateReport: GateReport | null;
  processArtifacts: TaskReportProcessArtifact[];
  wikiDocsUpdated: KnowledgeItemRef[];
  completeness: TaskReportCompleteness;
  reportMdPath: string | null;
  markdownContent: string;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  workItemId?: string | null;
  workItemIds?: string[];
  workItemNumber?: number | null;
  workItemTitle?: string | null;
  explorePlanId?: string | null;
  sourceSessionId?: string | null;
  initiatorMemberId?: string | null;
  initiatorDisplayName?: string | null;
  sessionPurpose?: SessionPurpose | null;
  isPersonalSessionReport?: boolean;
}

export interface ProjectRollupDecisionItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  title: string;
  decision: string;
  rationale: string;
  owner: string;
  updatedAt: number;
}

export interface ProjectRollupTechChoiceItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  topic: string;
  chosen: string;
  rationale: string;
  alternatives: string[];
  updatedAt: number;
}

export interface ProjectRollupArchitectureHighlight {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  overview: string;
  modulesCount: number;
  dataFlow: string;
  updatedAt: number;
}

export interface ProjectRollupVisualDeliverableItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  summary: string;
  previewImageUrl?: string;
  assetCount: number;
  updatedAt: number;
}

export interface ProjectRollupDesignResearchItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  headline: string;
  detail: string;
  updatedAt: number;
}

export interface ProjectRollupQaBugfixItem {
  taskId: string;
  taskTitle: string;
  roleLabel: string;
  reportType: TaskReportType;
  badgeLabel: string;
  headline: string;
  detail: string;
  updatedAt: number;
}

export interface ProjectTaskReportsSummary {
  totalTasks: number;
  completedTasks: number;
  runningTasks: number;
  attentionTasks: number;
  structuredReportsCount: number;
  synthesizedReportsCount: number;
  coveragePercent: number;
  totalDecisionsCount: number;
  totalTechChoicesCount: number;
  totalProcessArtifactsCount: number;
  reportTypeCounts: Record<TaskReportType, number>;
  recentDecisions: ProjectRollupDecisionItem[];
  recentTechChoices: ProjectRollupTechChoiceItem[];
  architectureHighlights: ProjectRollupArchitectureHighlight[];
  recentVisualDeliverables: ProjectRollupVisualDeliverableItem[];
  recentDesignAndResearchHighlights: ProjectRollupDesignResearchItem[];
  recentQaAndBugfixHighlights: ProjectRollupQaBugfixItem[];
}

export interface ProjectTaskReportsResponse {
  summary: ProjectTaskReportsSummary;
  reports: TaskReportRecord[];
  unlinkedProcessArtifacts: ExcludedKnowledgeCandidate[];
}

function sanitizeTaskFileSlug(taskId: string): string {
  const cleaned = taskId.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.slice(0, 120) || "task";
}

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function writeReportMarkdownSnapshot(
  workspaceRoot: string | null,
  taskId: string,
  markdown: string,
  reportsDirOverride?: string | null,
): string | null {
  const fileName = `${sanitizeTaskFileSlug(taskId)}.md`;
  if (reportsDirOverride?.trim()) {
    try {
      const overrideAbs = path.resolve(reportsDirOverride.trim());
      fs.mkdirSync(overrideAbs, { recursive: true });
      const dirReal = fs.realpathSync(overrideAbs);
      const fileAbs = path.join(dirReal, fileName);
      if (fs.existsSync(fileAbs) && fs.lstatSync(fileAbs).isSymbolicLink()) {
        return null;
      }
      // Write strictly to isolated WorkerRuntimeEnv.reportsDir with ZERO projectRoot or .git/info/exclude mutation
      fs.writeFileSync(fileAbs, markdown, "utf8");
      return fileAbs;
    } catch {
      return null;
    }
  }
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return null;
  }
  try {
    const rootReal = fs.realpathSync(workspaceRoot);
    const snapshotDir = path.resolve(rootReal, TASK_REPORTS_SNAPSHOT_DIR);
    fs.mkdirSync(snapshotDir, { recursive: true });
    const dirReal = fs.realpathSync(snapshotDir);
    if (!isContained(rootReal, dirReal)) {
      return null;
    }
    const fileAbs = path.join(dirReal, fileName);
    if (fs.existsSync(fileAbs) && fs.lstatSync(fileAbs).isSymbolicLink()) {
      return null;
    }
    fs.writeFileSync(fileAbs, markdown, "utf8");
    ensureProjectGitExcludeEntries(rootReal);
    return `${TASK_REPORTS_SNAPSHOT_DIR.replace(/\\/g, "/")}/${fileName}`;
  } catch {
    return null;
  }
}

function splitMarkdownSections(md: string): Array<{ heading: string; body: string }> {
  const lines = md.split(/\r?\n/);
  const sections: Array<{ heading: string; body: string }> = [];
  let currentHeading = "";
  let currentLines: string[] = [];

  for (const line of lines) {
    const m = line.match(/^#{1,4}\s+(.+)$/);
    if (m?.[1]) {
      if (currentHeading || currentLines.some((l) => l.trim().length > 0)) {
        sections.push({
          heading: currentHeading,
          body: currentLines.join("\n").trim(),
        });
      }
      currentHeading = m[1].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  if (currentHeading || currentLines.some((l) => l.trim().length > 0)) {
    sections.push({
      heading: currentHeading,
      body: currentLines.join("\n").trim(),
    });
  }
  return sections;
}

function extractBulletPoints(text: string, limit = 10, maxLen = 380): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const bullet = line.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bullet?.[1]) {
      const cleaned = bullet[1].replace(/\*\*/g, "").trim();
      if (cleaned) {
        out.push(
          cleaned.length > maxLen
            ? `${cleaned.slice(0, maxLen - 1)}…`
            : cleaned,
        );
      }
    }
    if (out.length >= limit) break;
  }
  return out;
}

function classifyProcessArtifactKind(
  filePath: string,
): "image" | "video" | "audio" | "json" | "markdown" | "text" {
  const ext = path.posix.extname(filePath.trim()).toLowerCase();
  if (
    ext === ".png" ||
    ext === ".jpg" ||
    ext === ".jpeg" ||
    ext === ".webp" ||
    ext === ".gif" ||
    ext === ".svg" ||
    ext === ".avif" ||
    ext === ".bmp"
  ) {
    return "image";
  }
  if (
    ext === ".mp4" ||
    ext === ".webm" ||
    ext === ".mov" ||
    ext === ".m4v" ||
    ext === ".ogv"
  ) {
    return "video";
  }
  if (
    ext === ".mp3" ||
    ext === ".wav" ||
    ext === ".ogg" ||
    ext === ".m4a" ||
    ext === ".aac" ||
    ext === ".flac" ||
    ext === ".opus"
  ) {
    return "audio";
  }
  if (ext === ".json") {
    return "json";
  }
  if (ext === ".md" || ext === ".markdown") {
    return "markdown";
  }
  return "text";
}

function normalizeArtifactRelPath(
  rawPath: string,
  workspaceRoot: string | null,
): string {
  let clean = rawPath.trim().replace(/\\/g, "/");
  if (!clean) return "";
  if (workspaceRoot) {
    const candidates = [workspaceRoot];
    try {
      const real = fs.realpathSync(workspaceRoot);
      if (real !== workspaceRoot) {
        candidates.push(real);
      }
    } catch {
      // ignore invalid workspaceRoot during path normalization
    }
    for (const root of candidates) {
      const normRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
      if (normRoot && clean.startsWith(`${normRoot}/`)) {
        clean = clean.slice(normRoot.length + 1);
        break;
      }
    }
  }
  return clean.replace(/^\/+/, "");
}

function extractFilePaths(text: string, limit = 40): string[] {
  const matches = text.match(
    /(?:apps|packages|docs|scripts|artifacts|src|client|server)\/[a-zA-Z0-9._/-]+\.[a-zA-Z0-9]+/g,
  );
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const norm = m.replace(/\\/g, "/");
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
    if (out.length >= limit) break;
  }
  return out;
}

function appendCommonDecisionsMarkdown(
  lines: string[],
  report: Omit<TaskReportRecord, "markdownContent">,
  heading = "## 关键决策",
) {
  lines.push("", heading);
  if (report.decisions.length === 0) {
    lines.push("_暂无记录的关键决策_");
    return;
  }
  for (const d of report.decisions) {
    lines.push(`- **${d.title}**（${d.owner}）：${d.decision}`);
    if (d.rationale) lines.push(`  - 依据：${d.rationale}`);
    if (d.alternatives.length > 0) {
      lines.push(`  - 未采纳备选：${d.alternatives.join("；")}`);
    }
  }
}

function appendCommonImplementationMarkdown(
  lines: string[],
  report: Omit<TaskReportRecord, "markdownContent">,
  heading = "## 实施方案与产出",
) {
  lines.push("", heading);
  if (report.implementation.approach) {
    lines.push(report.implementation.approach);
  }
  if (report.implementation.steps.length > 0) {
    lines.push("", "### 实施步骤");
    report.implementation.steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
  }
  if (report.implementation.changedFiles.length > 0) {
    lines.push("", "### 关键改动文件");
    for (const f of report.implementation.changedFiles) {
      lines.push(`- \`${f}\``);
    }
  }
  if (report.processArtifacts.length > 0) {
    lines.push("", "### 关联过程产物（已隔离出 Wiki）");
    for (const a of report.processArtifacts) {
      lines.push(`- \`${a.path}\` — ${a.title}`);
    }
  }
  if (report.wikiDocsUpdated.length > 0) {
    lines.push("", "### 同步固化的 Wiki 核心文档");
    for (const w of report.wikiDocsUpdated) {
      lines.push(`- \`${w.path}\` — ${w.title}`);
    }
  }
}

function appendCommonOutcomeMarkdown(
  lines: string[],
  report: Omit<TaskReportRecord, "markdownContent">,
  heading = "## 达成效果与验收证据",
) {
  lines.push("", heading);
  if (report.outcome.achieved) {
    lines.push(report.outcome.achieved);
  }
  if (report.outcome.metrics.length > 0) {
    lines.push("", "### 关键成效");
    for (const metric of report.outcome.metrics) {
      lines.push(`- ${metric}`);
    }
  }
  if (report.outcome.verification) {
    lines.push("", "### 验证与门禁证据", report.outcome.verification);
  }
  if (report.outcome.risksOrFollowups.length > 0) {
    lines.push("", "### 风险与后续事项");
    for (const risk of report.outcome.risksOrFollowups) {
      lines.push(`- ${risk}`);
    }
  }
}

/** 将结构化任务报告按其 reportType 渲染为行业原生的自包含 Markdown 文本 */
export function renderTaskReportMarkdown(
  report: Omit<TaskReportRecord, "markdownContent">,
): string {
  const typeSpec = getTaskReportTypeSpec(report.reportType);
  const lines: string[] = [
    `# 任务报告：${report.title}`,
    "",
    `- **任务 ID**: \`${report.taskId}\``,
    `- **报告类型**: ${typeSpec.label} (\`${report.reportType}\`)`,
    `- **任务类型**: ${report.roleLabel}`,
    `- **状态**: ${report.status}`,
    `- **报告来源**: ${
      report.source === "structured"
        ? "Worker 结构化提交"
        : report.source === "manual"
          ? "人工修订"
          : "系统自动合成"
    }`,
    `- **核心完整度**: ${report.completeness.score}/${report.completeness.total}`,
    ...(report.agentId
      ? [`- **执行器 / 模型**: \`${report.agentId}\` · \`${report.modelId ?? "默认模型"}\``]
      : []),
    ...(report.branchName ? [`- **分支**: \`${report.branchName}\``] : []),
    ...(report.mergeCommitSha
      ? [`- **合入提交**: \`${report.mergeCommitSha.slice(0, 12)}\``]
      : []),
    "",
    "## 执行摘要",
    report.executiveSummary || "_暂无摘要_",
  ];

  const td = report.typedData ?? {};

  if (report.reportType === "bugfix_investigation") {
    const bug = td.bugfix;
    lines.push("", "## 1. 问题现象与复现路径");
    if (bug?.symptom) lines.push(bug.symptom);
    if (bug?.reproductionSteps.length) {
      lines.push("", "### 复现步骤");
      bug.reproductionSteps.forEach((step, idx) => lines.push(`${idx + 1}. ${step}`));
    }
    lines.push("", "## 2. 根因定位");
    lines.push(bug?.rootCause || "_待补充根因定位_");
    lines.push("", "## 3. 修复策略与实施");
    if (bug?.fixStrategy) lines.push(bug.fixStrategy);
    if (bug?.blastRadius) lines.push("", `**影响面评估**：${bug.blastRadius}`);
    appendCommonImplementationMarkdown(lines, report, "### 具体改动与过程产物");
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "## 4. 修复决策与取舍");
    }
    lines.push("", "## 5. 回归验证与验收结论");
    if (bug?.regressionChecks.length) {
      lines.push("### 回归校验项");
      bug.regressionChecks.forEach((chk) => lines.push(`- [x] ${chk}`));
    }
    appendCommonOutcomeMarkdown(lines, report, "### 最终效果与门禁");
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "art_asset") {
    const art = td.artAudio;
    lines.push("", "## 1. 风格方向与创作依据");
    if (art?.creativeDirection) lines.push(`**美术方向**：${art.creativeDirection}`);
    if (art?.styleRationale) lines.push("", `**创作依据**：${art.styleRationale}`);
    lines.push("", "## 2. 视听资产规格清单");
    if (art?.assetSpecs.length) {
      lines.push("| 资产名称 | 类别 | 路径 | 规格与预算 | 备注 |");
      lines.push("| :--- | :--- | :--- | :--- | :--- |");
      for (const a of art.assetSpecs) {
        lines.push(
          `| ${a.name} | \`${a.assetType}\` | ${a.path ? `\`${a.path}\`` : "-"} | ${a.specs || "-"} | ${a.notes || "-"} |`,
        );
      }
    } else if (report.processArtifacts.length === 0) {
      lines.push("_暂无记录的资产规格清单_");
    }
    if (report.processArtifacts.length > 0) {
      lines.push("", "### 关联视听成品与参考文件");
      for (const a of report.processArtifacts) {
        lines.push(`- \`${a.path}\` — ${a.title}`);
      }
    }
    lines.push("", "## 3. 制作管线与引擎集成");
    if (art?.productionPipeline) lines.push(art.productionPipeline);
    if (art?.engineIntegrationNotes) {
      lines.push("", `**引擎集成说明**：${art.engineIntegrationNotes}`);
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "### 关键创作决策");
    }
    lines.push("", "## 4. 视听质检与验收结论");
    if (art?.reviewChecklist.length) {
      art.reviewChecklist.forEach((chk) => lines.push(`- [x] ${chk}`));
    }
    appendCommonOutcomeMarkdown(lines, report, "### 验收效果");
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "ui_ux_craft") {
    const ui = td.uiUx;
    lines.push("", "## 1. 视觉风格与交互变更对比");
    if (ui?.visualDirection) lines.push(`**视觉方向**：${ui.visualDirection}`);
    if (ui?.interactionChanges.length) {
      lines.push("");
      for (const ch of ui.interactionChanges) {
        lines.push(`- **${ch.area}**：${ch.before ? `由「${ch.before}」改为` : "调整为"}「${ch.after}」`);
        if (ch.rationale) lines.push(`  - 依据：${ch.rationale}`);
      }
    }
    if (ui?.designTokensOrStyles.length) {
      lines.push("", "### 设计令牌与样式规范");
      ui.designTokensOrStyles.forEach((t) => lines.push(`- ${t}`));
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "## 2. 交互与布局决策");
    }
    appendCommonImplementationMarkdown(lines, report, "## 3. 组件落地与视觉截图");
    lines.push("", "## 4. 双主题与多端实机验收");
    if (ui?.responsiveAndThemeChecks.length) {
      ui.responsiveAndThemeChecks.forEach((chk) => lines.push(`- [x] ${chk}`));
    }
    appendCommonOutcomeMarkdown(lines, report, "### 达成效果与验证");
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "game_design") {
    const des = td.design;
    lines.push("", "## 1. 设计目标与核心体验");
    if (des?.designGoals.length) {
      des.designGoals.forEach((g) => lines.push(`- ${g}`));
    }
    if (des?.coreMechanics) {
      lines.push("", "## 2. 核心机制与规则");
      lines.push(des.coreMechanics);
    }
    if (des?.balanceAndFormulas) {
      lines.push("", "### 数值平衡与核心公式");
      lines.push(des.balanceAndFormulas);
    }
    if (des?.playerFlowOrScenarios.length) {
      lines.push("", "### 核心玩家动线与场景");
      des.playerFlowOrScenarios.forEach((s, idx) => lines.push(`${idx + 1}. ${s}`));
    }
    if (des?.requirementStates.length) {
      lines.push("", "## 3. 三态需求锁定清单");
      lines.push("| 需求项 | 状态 | 说明 |");
      lines.push("| :--- | :--- | :--- |");
      for (const req of des.requirementStates) {
        lines.push(`| ${req.item} | \`[${req.state}]\` | ${req.note || "-"} |`);
      }
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "## 4. 关键策划决策");
    }
    appendCommonImplementationMarkdown(lines, report, "## 5. 策划案与关联产物");
    if (des?.openQuestions.length) {
      lines.push("", "### 待拍板与开放问题");
      des.openQuestions.forEach((q) => lines.push(`- [ ] ${q}`));
    }
    appendCommonOutcomeMarkdown(lines, report, "## 6. 推演校验与效果");
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "research_evaluation") {
    const res = td.research;
    if (res?.recommendation) {
      lines.push("", "## 1. 最终推荐结论", res.recommendation);
    }
    if (res?.nextActions.length) {
      lines.push("", "### 建议下一步行动");
      res.nextActions.forEach((a, idx) => lines.push(`${idx + 1}. ${a}`));
    }
    if (res?.optionsComparison.length) {
      lines.push("", "## 2. 候选方案横向对比");
      for (const opt of res.optionsComparison) {
        const verdictText =
          opt.verdict === "recommended"
            ? "推荐采用"
            : opt.verdict === "rejected"
              ? "淘汰"
              : "可行备选";
        lines.push(`- **${opt.option}**（${verdictText}）`);
        if (opt.pros.length) lines.push(`  - 优势：${opt.pros.join("；")}`);
        if (opt.cons.length) lines.push(`  - 局限：${opt.cons.join("；")}`);
      }
    }
    if (res?.findings.length) {
      lines.push("", "## 3. 关键发现与证据账本");
      for (const f of res.findings) {
        const confText =
          f.confidence === "verified"
            ? "[已实证]"
            : f.confidence === "pending"
              ? "[待验证]"
              : "[推断]";
        lines.push(`- ${confText} **${f.claim}**${f.evidence ? ` — 依据：${f.evidence}` : ""}`);
      }
    }
    if (res?.researchQuestions.length || res?.methodology) {
      lines.push("", "## 4. 调研范围与方法");
      if (res.methodology) lines.push(res.methodology);
      if (res.researchQuestions.length) {
        lines.push("", "### 核心调研问题");
        res.researchQuestions.forEach((q) => lines.push(`- ${q}`));
      }
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "### 评估裁决记录");
    }
    appendCommonImplementationMarkdown(lines, report, "## 5. 调研产出文档");
    appendCommonOutcomeMarkdown(lines, report, "## 6. 达成效果与待验项");
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "qa_verification") {
    const qa = td.qa;
    const verdictLabel =
      qa?.verdict === "fail"
        ? "拦截退回 (fail)"
        : qa?.verdict === "conditional_pass"
          ? "有条件放行 (conditional_pass)"
          : "验收通过 (pass)";
    lines.push("", "## 1. 放行判定与验收范围");
    lines.push(`- **最终结论**：${verdictLabel}`);
    if (qa?.testScope) lines.push(`- **验收范围**：${qa.testScope}`);
    if (qa?.coverageSummary) lines.push(`- **覆盖率摘要**：${qa.coverageSummary}`);
    if (qa?.defects.length) {
      lines.push("", "## 2. 缺陷清单");
      for (const d of qa.defects) {
        lines.push(`- \`[${d.severity}]\` (${d.status}) **${d.title}**${d.detail ? `：${d.detail}` : ""}`);
      }
    }
    if (qa?.testMatrix.length) {
      lines.push("", "## 3. 测试覆盖矩阵");
      lines.push("| 测试域 | 测试手段 | 结果 | 留证 |");
      lines.push("| :--- | :--- | :--- | :--- |");
      for (const m of qa.testMatrix) {
        lines.push(`| ${m.area} | ${m.method || "-"} | \`${m.result}\` | ${m.evidence || "-"} |`);
      }
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "## 4. 质量裁决说明");
    }
    appendCommonOutcomeMarkdown(lines, report, "## 5. 确定性门禁与验收证据");
    if (report.processArtifacts.length > 0 || report.implementation.changedFiles.length > 0) {
      appendCommonImplementationMarkdown(lines, report, "## 6. 留证产物与相关改动");
    }
    lines.push("");
    return lines.join("\n");
  }

  if (report.reportType === "release_ops") {
    const rel = td.releaseOps;
    lines.push("", "## 1. 发布/整理范围与变更清单");
    if (rel?.releaseScope) lines.push(rel.releaseScope);
    if (rel?.changeLog.length) {
      lines.push("", "### 变更摘要");
      rel.changeLog.forEach((c) => lines.push(`- ${c}`));
    }
    if (rel?.artifacts.length) {
      lines.push("", "## 2. 交付目标与分发状态");
      lines.push("| 产物/目标 | 渠道/位置 | 状态 | 说明 |");
      lines.push("| :--- | :--- | :--- | :--- |");
      for (const a of rel.artifacts) {
        lines.push(`| ${a.name} | ${a.target || "-"} | ${a.status || "-"} | ${a.notes || "-"} |`);
      }
    }
    if (report.decisions.length > 0) {
      appendCommonDecisionsMarkdown(lines, report, "## 3. 策略决策");
    }
    lines.push("", "## 4. 执行步骤与产物");
    if (rel?.operationsSteps.length) {
      rel.operationsSteps.forEach((s, idx) => lines.push(`${idx + 1}. ${s}`));
    }
    appendCommonImplementationMarkdown(lines, report, "### 关联文件与 Wiki 文档");
    lines.push("", "## 5. 校验结果与回滚预案");
    if (rel?.rollbackPlan) {
      lines.push(`**回滚预案**：${rel.rollbackPlan}`, "");
    }
    appendCommonOutcomeMarkdown(lines, report, "### 验收与门禁结果");
    lines.push("");
    return lines.join("\n");
  }

  // 默认：engineering_feature 经典五维工程报告
  appendCommonDecisionsMarkdown(lines, report, "## 1. 采用的关键决策");

  lines.push("", "## 2. 技术方案与选型理由");
  if (report.technicalChoices.length === 0) {
    lines.push("_暂无记录的技术选型_");
  } else {
    for (const tc of report.technicalChoices) {
      lines.push(`- **${tc.topic}**：选用「${tc.chosen}」`);
      lines.push(`  - 选型理由：${tc.rationale}`);
      if (tc.alternatives.length > 0) {
        lines.push(`  - 对比方案：${tc.alternatives.join("；")}`);
      }
      if (tc.tradeoffs) {
        lines.push(`  - 权衡说明：${tc.tradeoffs}`);
      }
    }
  }

  lines.push("", "## 3. 整体架构设计");
  if (
    !report.architecture.overview &&
    report.architecture.modules.length === 0 &&
    !report.architecture.dataFlow &&
    report.architecture.boundaries.length === 0
  ) {
    lines.push("_暂无记录的整体架构设计_");
  } else {
    if (report.architecture.overview) {
      lines.push(report.architecture.overview);
    }
    if (report.architecture.modules.length > 0) {
      lines.push("", "### 核心模块职责");
      for (const m of report.architecture.modules) {
        const pathSuffix =
          m.paths.length > 0 ? `（\`${m.paths.join("`, `")}\`）` : "";
        lines.push(`- **${m.name}**：${m.responsibility}${pathSuffix}`);
      }
    }
    if (report.architecture.dataFlow) {
      lines.push("", "### 数据与状态流转", report.architecture.dataFlow);
    }
    if (report.architecture.boundaries.length > 0) {
      lines.push("", "### 边界与约束");
      for (const b of report.architecture.boundaries) {
        lines.push(`- ${b}`);
      }
    }
    if (report.architecture.diagramMermaid) {
      lines.push("", "```mermaid", report.architecture.diagramMermaid, "```");
    }
  }

  appendCommonImplementationMarkdown(lines, report, "## 4. 最终实施方案");
  appendCommonOutcomeMarkdown(lines, report, "## 5. 最终达成效果与验收证据");
  lines.push("");
  return lines.join("\n");
}

function synthesizePayloadFromJob(input: {
  job: WorkerJobRecordRow;
  ticketMeta: TicketMetaRow | null;
  humanInputs: HumanInputRow[];
  gateReport: GateReport | null;
  processArtifacts: TaskReportProcessArtifact[];
  wikiDocsUpdated: KnowledgeItemRef[];
}): TaskReportPayload {
  const summaryText = input.job.result_summary?.trim() ?? "";
  const sections = summaryText ? splitMarkdownSections(summaryText) : [];
  const latestTicketReport = parseJson<{
    verificationEvidence?: string;
    deliverables?: string[];
  } | null>(input.ticketMeta?.latest_report_json, null);

  const decisions: TaskReportDecisionItem[] = [];
  for (const h of input.humanInputs) {
    if (h.kind === "human_reply" && h.text.trim()) {
      decisions.push({
        title: "制作人过程拍板",
        decision: h.text.trim().slice(0, 600),
        rationale: "任务执行期间由制作人确认锁定",
        alternatives: [],
        owner: "producer",
      });
    }
  }

  const technicalChoices: TaskReportTechnicalChoice[] = [];
  let archOverview = "";
  let implApproach = "";
  const implSteps: string[] = [];
  let achieved = "";
  const metrics: string[] = [];
  let verification = latestTicketReport?.verificationEvidence?.trim() ?? "";
  const risks: string[] = [];

  for (const sec of sections) {
    const h = sec.heading.toLowerCase();
    const body = sec.body.trim();
    if (!body) continue;

    if (/决策|拍板|decision|约定/.test(h)) {
      const bullets = extractBulletPoints(body, 6);
      if (bullets.length > 0) {
        for (const b of bullets) {
          decisions.push({
            title: sec.heading.slice(0, 80),
            decision: b,
            rationale: "",
            alternatives: [],
            owner: "worker",
          });
        }
      } else {
        decisions.push({
          title: sec.heading.slice(0, 80),
          decision: body.slice(0, 800),
          rationale: "",
          alternatives: [],
          owner: "worker",
        });
      }
    } else if (/技术选型|方案选型|技术方案|tech|选型/.test(h)) {
      const bullets = extractBulletPoints(body, 6);
      if (bullets.length > 0) {
        for (const b of bullets) {
          technicalChoices.push({
            topic: sec.heading.slice(0, 80),
            chosen: b.slice(0, 300),
            alternatives: [],
            rationale: b,
          });
        }
      } else {
        technicalChoices.push({
          topic: sec.heading.slice(0, 80),
          chosen: body.slice(0, 260),
          alternatives: [],
          rationale: body.slice(0, 800),
        });
      }
    } else if (/架构|模块|分层|architecture|设计思路/.test(h)) {
      archOverview = [archOverview, body].filter(Boolean).join("\n\n").slice(0, 2000);
    } else if (/实施|实现|改动|步骤|implementation|改造/.test(h)) {
      implApproach = [implApproach, body].filter(Boolean).join("\n\n").slice(0, 2000);
      implSteps.push(...extractBulletPoints(body, 8));
    } else if (/验证|测试|门禁|验收|verification/.test(h)) {
      verification = [verification, body].filter(Boolean).join("\n\n").slice(0, 2000);
    } else if (/效果|成果|结论|达成|outcome|summary/.test(h)) {
      achieved = [achieved, body].filter(Boolean).join("\n\n").slice(0, 2000);
      metrics.push(...extractBulletPoints(body, 6));
    } else if (/风险|后续|遗留|risk|followup/.test(h)) {
      risks.push(...extractBulletPoints(body, 6));
    }
  }

  if (!implApproach && summaryText) {
    implApproach = summaryText.slice(0, 1200);
  }
  if (!achieved && input.job.status === "done" && summaryText) {
    achieved = summaryText.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith("#"))?.trim().slice(0, 600) ?? summaryText.slice(0, 600);
  }
  if (!verification && input.gateReport && input.gateReport.checks.length > 0) {
    const passed = input.gateReport.checks.filter((c) => c.ok).length;
    verification = `确定性门禁 ${passed}/${input.gateReport.checks.length} 通过（${input.gateReport.checks.map((c) => `${c.name}: ${c.ok ? "通过" : "失败"}`).join("，")}）`;
  }
  if (input.job.last_error?.trim()) {
    risks.push(`最近错误：${input.job.last_error.trim().slice(0, 320)}`);
  }

  const changedFiles = Array.from(
    new Set([
      ...extractFilePaths(summaryText),
      ...(latestTicketReport?.deliverables ?? []).filter((d) => d.includes("/")),
      ...input.processArtifacts.map((a) => a.path),
      ...input.wikiDocsUpdated.map((w) => w.path),
    ]),
  ).slice(0, 60);

  const parsedSpec = parseFidelityMandate(input.job.spec_md);
  const specFallbackText = (
    parsedSpec.producerVerbatim ||
    parsedSpec.coordinatorSummary ||
    input.job.spec_md
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
  const executiveSummary =
    summaryText
      .replace(/^#+\s+.*$/gm, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 420) ||
    (input.job.status === "running" || input.job.status === "starting"
      ? "任务正在执行中，完成后将自动生成完整结构化报告。"
      : specFallbackText);

  const resolvedTypeInfo = resolveTaskReportType({
    taskType: input.job.task_type,
    roleLabel: input.job.role_label,
    title: input.job.task_title,
    mandate: input.job.spec_md,
    processArtifactKinds: input.processArtifacts.map((a) => a.kind),
  });
  const inferredReportType = resolvedTypeInfo.reportType;
  const typedData: TaskReportTypedData = {};

  if (inferredReportType === "bugfix_investigation") {
    let symptom = "";
    const reproductionSteps: string[] = [];
    let rootCause = "";
    let fixStrategy = "";
    const regressionChecks: string[] = [];
    let blastRadius = "";
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/现象|症状|复现|symptom|repro/.test(h)) {
        symptom = [symptom, body].filter(Boolean).join("\n\n").slice(0, 1800);
        reproductionSteps.push(...extractBulletPoints(body, 10));
      } else if (/根因|定位|原因|root.?cause|cause/.test(h)) {
        rootCause = [rootCause, body].filter(Boolean).join("\n\n").slice(0, 2600);
      } else if (/修复|解决|改动|方案|fix/.test(h)) {
        fixStrategy = [fixStrategy, body].filter(Boolean).join("\n\n").slice(0, 2600);
      } else if (/回归|验证|测试|regression|verification/.test(h)) {
        regressionChecks.push(...extractBulletPoints(body, 10));
      } else if (/影响|波及|范围|blast|impact/.test(h)) {
        blastRadius = [blastRadius, body].filter(Boolean).join("\n\n").slice(0, 1200);
      }
    }
    if (!fixStrategy && implApproach) fixStrategy = implApproach;
    if (regressionChecks.length === 0 && verification) {
      regressionChecks.push(verification.slice(0, 380));
    }
    typedData.bugfix = {
      symptom: symptom || specFallbackText,
      reproductionSteps,
      rootCause,
      fixStrategy,
      regressionChecks,
      blastRadius,
    };
  } else if (inferredReportType === "art_asset") {
    let creativeDirection = "";
    let styleRationale = "";
    let productionPipeline = "";
    let engineIntegrationNotes = "";
    const reviewChecklist: string[] = [];
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/风格|方向|美术|视觉|creative|direction|style/.test(h)) {
        creativeDirection = [creativeDirection, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/依据|理由|rationale|参考/.test(h)) {
        styleRationale = [styleRationale, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/管线|制作|流程|shader|pipeline/.test(h)) {
        productionPipeline = [productionPipeline, body].filter(Boolean).join("\n\n").slice(0, 2200);
      } else if (/集成|引擎|挂点|导出|integration/.test(h)) {
        engineIntegrationNotes = [engineIntegrationNotes, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/质检|验收|规范|checklist|check/.test(h)) {
        reviewChecklist.push(...extractBulletPoints(body, 10));
      }
    }
    const assetSpecs = input.processArtifacts
      .filter((a) => a.kind === "image" || a.kind === "audio" || a.kind === "video")
      .slice(0, 20)
      .map((a) => ({
        name: a.title || a.name,
        assetType: (a.kind === "audio" ? "audio" : "2d") as "audio" | "2d",
        path: a.path,
        specs: "",
        notes: "",
      }));
    typedData.artAudio = {
      creativeDirection,
      styleRationale,
      assetSpecs,
      productionPipeline: productionPipeline || implApproach,
      engineIntegrationNotes,
      reviewChecklist,
    };
  } else if (inferredReportType === "ui_ux_craft") {
    let visualDirection = "";
    const designTokensOrStyles: string[] = [];
    const responsiveAndThemeChecks: string[] = [];
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/视觉|风格|布局|交互|visual|ui|ux/.test(h)) {
        visualDirection = [visualDirection, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/令牌|样式|规范|token|css/.test(h)) {
        designTokensOrStyles.push(...extractBulletPoints(body, 10));
      } else if (/主题|多端|响应式|验收|playwright|theme/.test(h)) {
        responsiveAndThemeChecks.push(...extractBulletPoints(body, 10));
      }
    }
    const visualShowcasePaths = input.processArtifacts
      .filter((a) => a.kind === "image")
      .map((a) => a.path)
      .slice(0, 20);
    typedData.uiUx = {
      visualDirection,
      interactionChanges: [],
      designTokensOrStyles,
      responsiveAndThemeChecks,
      visualShowcasePaths,
    };
  } else if (inferredReportType === "game_design") {
    const designGoals: string[] = [];
    let coreMechanics = "";
    let balanceAndFormulas = "";
    const playerFlowOrScenarios: string[] = [];
    const openQuestions: string[] = [];
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/目标|定位|goal/.test(h)) {
        designGoals.push(...extractBulletPoints(body, 8));
      } else if (/机制|玩法|循环|系统|mechanic|loop/.test(h)) {
        coreMechanics = [coreMechanics, body].filter(Boolean).join("\n\n").slice(0, 3000);
      } else if (/数值|公式|平衡|balance|formula/.test(h)) {
        balanceAndFormulas = [balanceAndFormulas, body].filter(Boolean).join("\n\n").slice(0, 2600);
      } else if (/流程|场景|动线|flow|scenario/.test(h)) {
        playerFlowOrScenarios.push(...extractBulletPoints(body, 8));
      } else if (/待拍板|问题|疑问|question/.test(h)) {
        openQuestions.push(...extractBulletPoints(body, 8));
      }
    }
    const requirementStates: Array<{
      item: string;
      state: "locked" | "target" | "assumption";
      note: string;
    }> = [];
    for (const line of summaryText.split(/\r?\n/)) {
      const m = line.match(/\[(locked|target|assumption)\]\s*(.+)/i);
      if (m?.[1] && m?.[2] && requirementStates.length < 20) {
        requirementStates.push({
          item: m[2].replace(/\*\*/g, "").trim().slice(0, 320),
          state: m[1].toLowerCase() as "locked" | "target" | "assumption",
          note: "",
        });
      }
    }
    typedData.design = {
      designGoals,
      coreMechanics: coreMechanics || implApproach,
      balanceAndFormulas,
      requirementStates,
      playerFlowOrScenarios,
      openQuestions,
    };
  } else if (inferredReportType === "research_evaluation") {
    const researchQuestions: string[] = [];
    let methodology = "";
    let recommendation = "";
    const nextActions: string[] = [];
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/问题|范围|question|scope/.test(h)) {
        researchQuestions.push(...extractBulletPoints(body, 8));
      } else if (/方法|调研|对比|method/.test(h)) {
        methodology = [methodology, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/推荐|结论|recommendation|conclusion/.test(h)) {
        recommendation = [recommendation, body].filter(Boolean).join("\n\n").slice(0, 2200);
      } else if (/下一步|行动|next/.test(h)) {
        nextActions.push(...extractBulletPoints(body, 8));
      }
    }
    const findings: Array<{
      claim: string;
      evidence: string;
      confidence: "verified" | "inferred" | "pending";
    }> = [];
    for (const line of summaryText.split(/\r?\n/)) {
      const m = line.match(/\[(已实证|推断|待验证)\]\s*(.+)/);
      if (m?.[1] && m?.[2] && findings.length < 20) {
        const conf =
          m[1] === "已实证" ? "verified" : m[1] === "待验证" ? "pending" : "inferred";
        findings.push({
          claim: m[2].replace(/\*\*/g, "").trim().slice(0, 600),
          evidence: "",
          confidence: conf,
        });
      }
    }
    typedData.research = {
      researchQuestions,
      methodology: methodology || implApproach,
      findings,
      optionsComparison: [],
      recommendation: recommendation || achieved,
      nextActions,
    };
  } else if (inferredReportType === "qa_verification") {
    let testScope = "";
    let coverageSummary = "";
    const hasFailedGate = Boolean(
      input.gateReport?.checks.some((c) => !c.ok) || input.job.status === "failed",
    );
    const verdict = hasFailedGate ? "fail" : "pass";
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/范围|scope/.test(h)) {
        testScope = [testScope, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/覆盖|coverage/.test(h)) {
        coverageSummary = [coverageSummary, body].filter(Boolean).join("\n\n").slice(0, 1200);
      }
    }
    const testMatrix = (input.gateReport?.checks ?? []).map((chk) => ({
      area: chk.name,
      method: "确定性门禁",
      result: (chk.ok ? "pass" : "fail") as "pass" | "fail",
      evidence: chk.detail,
    }));
    typedData.qa = {
      verdict,
      testScope: testScope || specFallbackText,
      testMatrix,
      defects: [],
      coverageSummary,
    };
  } else if (inferredReportType === "release_ops") {
    let releaseScope = "";
    const changeLog: string[] = [];
    const operationsSteps: string[] = [];
    let rollbackPlan = "";
    for (const sec of sections) {
      const h = sec.heading.toLowerCase();
      const body = sec.body.trim();
      if (!body) continue;
      if (/范围|目标|scope/.test(h)) {
        releaseScope = [releaseScope, body].filter(Boolean).join("\n\n").slice(0, 1800);
      } else if (/变更|清单|changelog|change/.test(h)) {
        changeLog.push(...extractBulletPoints(body, 12));
      } else if (/步骤|操作|发布|step/.test(h)) {
        operationsSteps.push(...extractBulletPoints(body, 12));
      } else if (/回滚|rollback/.test(h)) {
        rollbackPlan = [rollbackPlan, body].filter(Boolean).join("\n\n").slice(0, 1800);
      }
    }
    typedData.releaseOps = {
      releaseScope: releaseScope || specFallbackText,
      changeLog,
      artifacts: [],
      operationsSteps: operationsSteps.length > 0 ? operationsSteps : implSteps,
      rollbackPlan,
    };
  }

  return parseTaskReportPayloadLenient({
    executiveSummary,
    decisions,
    technicalChoices,
    architecture: {
      overview: archOverview,
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: implApproach,
      steps: Array.from(new Set(implSteps)).slice(0, 12),
      changedFiles,
    },
    outcome: {
      achieved,
      metrics: Array.from(new Set(metrics)).slice(0, 8),
      verification,
      risksOrFollowups: Array.from(new Set(risks)).slice(0, 8),
    },
    typedData,
    processArtifactPaths: input.processArtifacts.map((a) => a.path),
    wikiDocsUpdated: input.wikiDocsUpdated.map((w) => w.path),
  });
}

export class TaskReportService {
  private readonly dataDir: string | null;

  constructor(
    private readonly db: Database.Database,
    options?: { dataDir?: string | null },
  ) {
    this.dataDir = options?.dataDir?.trim() || process.env.STUDIO_DATA_DIR?.trim() || null;
  }

  private persistSingleMediaRef(params: {
    rawPath: string;
    projectId: string;
    taskId: string;
    searchRoots: string[];
    copiedByHash: Map<string, string>;
  }): { value: string | null; persisted: boolean } {
    const trimmed = params.rawPath.trim();
    if (!trimmed) return { value: null, persisted: false };
    if (/^https?:\/\//i.test(trimmed) || isPersistedTaskReportMediaUrl(trimmed)) {
      return { value: trimmed, persisted: false };
    }
    const ext = extractMediaExtension(trimmed);
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_REPORT_MEDIA_MIME_BY_EXT, ext)) {
      return { value: trimmed, persisted: false };
    }
    if (!this.dataDir) {
      return { value: trimmed, persisted: false };
    }

    const normalizedRaw = trimmed.replace(/\0/g, "");
    const candidateRoots: Array<{ dir: string; real: string }> = [];
    const seenRoots = new Set<string>();
    for (const root of params.searchRoots) {
      const clean = root.trim();
      if (!clean) continue;
      try {
        const real = fs.realpathSync(clean);
        if (!seenRoots.has(real) && fs.statSync(real).isDirectory()) {
          seenRoots.add(real);
          candidateRoots.push({ dir: clean, real });
        }
      } catch {
        // 忽略不存在或不可访问的搜索目录
      }
    }

    let resolvedSourceReal: string | null = null;
    if (path.isAbsolute(normalizedRaw)) {
      try {
        const real = fs.realpathSync(normalizedRaw);
        if (candidateRoots.some((r) => isContainedRealPath(real, r.real))) {
          resolvedSourceReal = real;
        }
      } catch {
        resolvedSourceReal = null;
      }
    } else {
      for (const root of candidateRoots) {
        const absCandidate = path.resolve(root.dir, normalizedRaw);
        try {
          const real = fs.realpathSync(absCandidate);
          if (isContainedRealPath(real, root.real)) {
            resolvedSourceReal = real;
            break;
          }
        } catch {
          // 继续尝试下一个候选根目录
        }
      }
    }

    if (!resolvedSourceReal) {
      return { value: null, persisted: false };
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolvedSourceReal);
    } catch {
      return { value: null, persisted: false };
    }
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_REPORT_MEDIA_BYTES) {
      return { value: null, persisted: false };
    }

    try {
      const bytes = fs.readFileSync(resolvedSourceReal);
      const hash = crypto.createHash("sha256").update(bytes).digest("hex");
      const existingUrl = params.copiedByHash.get(hash);
      if (existingUrl) {
        return { value: existingUrl, persisted: true };
      }

      const mediaDir = resolveTaskReportMediaDir(this.dataDir, params.projectId, params.taskId);
      fs.mkdirSync(mediaDir, { recursive: true });
      const baseFilename = sanitizeMediaFilename(path.basename(resolvedSourceReal), ext);
      let targetFilename = baseFilename;
      let targetAbs = path.join(mediaDir, targetFilename);
      if (fs.existsSync(targetAbs)) {
        const existingHash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(targetAbs))
          .digest("hex");
        if (existingHash !== hash) {
          const stem = baseFilename.slice(0, baseFilename.length - ext.length);
          targetFilename = `${stem}-${hash.slice(0, 8)}${ext}`;
          targetAbs = path.join(mediaDir, targetFilename);
        }
      }
      if (!fs.existsSync(targetAbs)) {
        fs.writeFileSync(targetAbs, bytes);
      }
      const mediaUrl = buildTaskReportMediaUrl(params.projectId, params.taskId, targetFilename);
      params.copiedByHash.set(hash, mediaUrl);
      return { value: mediaUrl, persisted: true };
    } catch {
      return { value: null, persisted: false };
    }
  }

  private persistPayloadMediaAssets(params: {
    projectId: string;
    taskId: string;
    payload: TaskReportPayload;
    searchRoots: Array<string | null | undefined>;
  }): { payload: TaskReportPayload; changed: boolean; persistedCount: number } {
    const roots = params.searchRoots
      .concat([this.dataDir, process.env.TMPDIR ?? null])
      .filter((r): r is string => typeof r === "string" && r.trim().length > 0);
    const copiedByHash = new Map<string, string>();
    let changed = false;
    let persistedCount = 0;

    const nextProcessPaths: string[] = [];
    const seenProcess = new Set<string>();
    for (const raw of params.payload.processArtifactPaths) {
      const res = this.persistSingleMediaRef({
        rawPath: raw,
        projectId: params.projectId,
        taskId: params.taskId,
        searchRoots: roots,
        copiedByHash,
      });
      if (res.persisted) persistedCount += 1;
      if (res.value !== raw) changed = true;
      if (res.value && !seenProcess.has(res.value)) {
        seenProcess.add(res.value);
        nextProcessPaths.push(res.value);
      }
    }

    let nextTypedData = params.payload.typedData;
    const rawShowcase = nextTypedData?.uiUx?.visualShowcasePaths;
    if (Array.isArray(rawShowcase) && rawShowcase.length > 0) {
      const nextShowcase: string[] = [];
      const seenShowcase = new Set<string>();
      for (const raw of rawShowcase) {
        const res = this.persistSingleMediaRef({
          rawPath: raw,
          projectId: params.projectId,
          taskId: params.taskId,
          searchRoots: roots,
          copiedByHash,
        });
        if (res.persisted) persistedCount += 1;
        if (res.value !== raw) changed = true;
        if (res.value && !seenShowcase.has(res.value)) {
          seenShowcase.add(res.value);
          nextShowcase.push(res.value);
        }
      }
      nextTypedData = {
        ...nextTypedData,
        uiUx: {
          ...nextTypedData.uiUx!,
          visualShowcasePaths: nextShowcase,
        },
      };
    }

    const rawAssetSpecs = nextTypedData?.artAudio?.assetSpecs;
    if (Array.isArray(rawAssetSpecs) && rawAssetSpecs.length > 0) {
      const nextAssetSpecs = rawAssetSpecs.map((spec) => {
        if (!spec.path || !spec.path.trim()) return spec;
        const res = this.persistSingleMediaRef({
          rawPath: spec.path,
          projectId: params.projectId,
          taskId: params.taskId,
          searchRoots: roots,
          copiedByHash,
        });
        if (res.persisted) persistedCount += 1;
        const nextPath = res.value ?? "";
        if (nextPath !== spec.path) changed = true;
        return nextPath === spec.path ? spec : { ...spec, path: nextPath };
      });
      nextTypedData = {
        ...nextTypedData,
        artAudio: {
          ...nextTypedData.artAudio!,
          assetSpecs: nextAssetSpecs,
        },
      };
    }

    if (!changed) {
      return { payload: params.payload, changed: false, persistedCount };
    }
    return {
      payload: {
        ...params.payload,
        processArtifactPaths: nextProcessPaths,
        typedData: nextTypedData,
      },
      changed: true,
      persistedCount,
    };
  }

  persistExistingReportMediaFromWorktree(params: {
    projectId: string;
    taskId: string;
    worktreePath: string;
    workspaceRoot?: string | null;
  }): { updated: boolean; persistedCount: number } {
    const row = this.db
      .prepare("SELECT process_artifacts_json, typed_data_json FROM task_reports WHERE task_id = ? AND project_id = ? LIMIT 1")
      .get(params.taskId, params.projectId) as
      | { process_artifacts_json: string; typed_data_json: string | null }
      | undefined;
    if (!row) return { updated: false, persistedCount: 0 };
    const payload = parseTaskReportPayloadLenient({
      processArtifactPaths: parseJson(row.process_artifacts_json, []),
      typedData: parseJson(row.typed_data_json, {}),
    });
    const result = this.persistPayloadMediaAssets({
      projectId: params.projectId,
      taskId: params.taskId,
      payload,
      searchRoots: [params.worktreePath, params.workspaceRoot ?? null],
    });
    if (result.changed) {
      this.db
        .prepare(
          `UPDATE task_reports
           SET process_artifacts_json = ?, typed_data_json = ?, updated_at = ?
           WHERE task_id = ? AND project_id = ?`,
        )
        .run(
          stringifyJson(result.payload.processArtifactPaths),
          stringifyJson(result.payload.typedData ?? {}),
          Date.now(),
          params.taskId,
          params.projectId,
        );
    }
    return { updated: result.changed, persistedCount: result.persistedCount };
  }

  getTaskReportMediaFile(
    projectId: string,
    taskId: string,
    filename: string,
  ): {
    absPath: string;
    mimeType: string;
    sizeBytes: number;
    fileName: string;
  } {
    const cleanName = filename.trim();
    if (
      !cleanName ||
      cleanName === "." ||
      cleanName === ".." ||
      cleanName.includes("/") ||
      cleanName.includes("\\") ||
      cleanName.includes("\0") ||
      cleanName.includes("..")
    ) {
      throw new ServiceError("非法媒体文件名", 400, "INVALID_TASK_REPORT_MEDIA_FILENAME");
    }
    const ext = path.extname(cleanName).toLowerCase();
    const mimeType = Object.prototype.hasOwnProperty.call(ALLOWED_REPORT_MEDIA_MIME_BY_EXT, ext)
      ? ALLOWED_REPORT_MEDIA_MIME_BY_EXT[ext]!
      : null;
    if (!mimeType) {
      throw new ServiceError("不支持的媒体文件类型", 400, "INVALID_TASK_REPORT_MEDIA_TYPE");
    }
    if (!this.dataDir) {
      throw new ServiceError("未找到任务报告媒体文件", 404, "TASK_REPORT_MEDIA_NOT_FOUND");
    }
    const mediaDir = resolveTaskReportMediaDir(this.dataDir, projectId, taskId);
    let mediaDirReal: string;
    try {
      mediaDirReal = fs.realpathSync(mediaDir);
    } catch {
      throw new ServiceError("未找到任务报告媒体文件", 404, "TASK_REPORT_MEDIA_NOT_FOUND");
    }
    const candidate = path.resolve(mediaDirReal, cleanName);
    let realPath: string;
    let stat: fs.Stats;
    try {
      realPath = fs.realpathSync(candidate);
      if (!isContainedRealPath(realPath, mediaDirReal)) {
        throw new ServiceError("非法媒体文件路径", 400, "INVALID_TASK_REPORT_MEDIA_FILENAME");
      }
      stat = fs.statSync(realPath);
    } catch (err) {
      if (err instanceof ServiceError) throw err;
      throw new ServiceError("未找到任务报告媒体文件", 404, "TASK_REPORT_MEDIA_NOT_FOUND");
    }
    if (!stat.isFile()) {
      throw new ServiceError("未找到任务报告媒体文件", 404, "TASK_REPORT_MEDIA_NOT_FOUND");
    }
    return {
      absPath: realPath,
      mimeType,
      sizeBytes: stat.size,
      fileName: cleanName,
    };
  }

  upsertTaskReport(input: {
    projectId: string;
    taskId: string;
    payload: TaskReportPayload;
    source: TaskReportSource;
    title?: string;
    roleLabel?: string;
    taskType?: SchedulingTaskType;
    sourceSessionId?: string | null;
    initiatorMemberId?: string | null;
    workItemId?: string | null;
    workspaceRoot?: string | null;
    worktreePath?: string | null;
    reportsDirOverride?: string | null;
  }): TaskReportRecord {
    const parsedInitial = TaskReportPayloadSchema.parse(input.payload);
    const { payload: parsed } = this.persistPayloadMediaAssets({
      projectId: input.projectId,
      taskId: input.taskId,
      payload: parsedInitial,
      searchRoots: [input.worktreePath ?? null, input.workspaceRoot ?? null],
    });
    const jobRow = this.db
      .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
      .get(input.taskId, input.projectId) as WorkerJobRecordRow | undefined;

    const existingRow = this.db
      .prepare("SELECT * FROM task_reports WHERE task_id = ? AND project_id = ?")
      .get(input.taskId, input.projectId) as TaskReportRow | undefined;

    if (!jobRow && !existingRow && !input.title) {
      throw new ServiceError(
        `未找到任务 ${input.taskId}`,
        404,
        "TASK_REPORT_TARGET_NOT_FOUND",
      );
    }

    const now = Date.now();
    const title =
      input.title?.trim() ||
      jobRow?.task_title ||
      existingRow?.title ||
      input.taskId;
    const roleLabel =
      input.roleLabel?.trim() ||
      jobRow?.role_label ||
      existingRow?.role_label ||
      "开发";
    const resolvedReportType = parsed.reportType
      ? parsed.reportType
      : existingRow?.report_type
        ? (normalizeTaskReportType(existingRow.report_type) ?? "")
        : "";

    const ticketItemRow = (() => {
      try {
        return this.db
          .prepare(
            `SELECT item_id, owner_member_id, initiator_member_id, session_purpose
             FROM scheduling_tickets WHERE id = ? AND project_id = ? LIMIT 1`,
          )
          .get(input.taskId, input.projectId) as
          | {
              item_id?: string | null;
              owner_member_id?: string | null;
              initiator_member_id?: string | null;
              session_purpose?: string | null;
            }
          | undefined;
      } catch {
        return undefined;
      }
    })();

    const candidateSourceSessionId =
      input.sourceSessionId?.trim() ||
      existingRow?.source_session_id ||
      input.taskId;
    const rawInitiatorId =
      input.initiatorMemberId?.trim() ||
      existingRow?.initiator_member_id ||
      ticketItemRow?.initiator_member_id ||
      jobRow?.initiator_member_id ||
      ticketItemRow?.owner_member_id ||
      jobRow?.owner_member_id ||
      null;
    const validInitiatorId = rawInitiatorId
      ? ((
          this.db
            .prepare("SELECT id FROM members WHERE id = ? LIMIT 1")
            .get(rawInitiatorId) as { id?: string } | undefined
        )?.id ?? null)
      : null;

    const candidateItemIds = new Set<string>();
    if (input.workItemId?.trim()) candidateItemIds.add(input.workItemId.trim());
    if (existingRow?.work_item_id) candidateItemIds.add(existingRow.work_item_id);
    if (ticketItemRow?.item_id) candidateItemIds.add(ticketItemRow.item_id);
    if (jobRow?.item_id) candidateItemIds.add(jobRow.item_id);
    try {
      const linkRows = this.db
        .prepare(
          `SELECT l.item_id FROM work_item_links l
           JOIN work_items w ON w.id = l.item_id
           WHERE w.project_id = ? AND l.kind = 'ticket' AND l.ref = ?`,
        )
        .all(input.projectId, input.taskId) as Array<{ item_id: string }>;
      for (const lr of linkRows) candidateItemIds.add(lr.item_id);
    } catch {
      // ignore stripped schemas
    }

    let validWorkItemId: string | null = null;
    const validItemIds: string[] = [];
    if (candidateItemIds.size > 0) {
      try {
        const idsArr = Array.from(candidateItemIds);
        const validRows = this.db
          .prepare(
            `SELECT id FROM work_items WHERE project_id = ? AND id IN (${idsArr.map(() => "?").join(", ")})`,
          )
          .all(input.projectId, ...idsArr) as Array<{ id: string }>;
        const validSet = new Set(validRows.map((r) => r.id));
        for (const id of idsArr) {
          if (validSet.has(id)) validItemIds.push(id);
        }
        validWorkItemId = validItemIds[0] ?? null;
      } catch {
        // ignore stripped schemas
      }
    }

    this.db
      .prepare(
        `INSERT INTO task_reports (
           task_id, project_id, title, role_label, source, report_type,
           executive_summary, decisions_json, technical_choices_json,
           architecture_json, implementation_json, outcome_json, typed_data_json,
           process_artifacts_json, wiki_docs_updated_json, report_md_path,
           source_session_id, initiator_member_id, work_item_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           title = excluded.title,
           role_label = excluded.role_label,
           source = excluded.source,
           report_type = excluded.report_type,
           executive_summary = excluded.executive_summary,
           decisions_json = excluded.decisions_json,
           technical_choices_json = excluded.technical_choices_json,
           architecture_json = excluded.architecture_json,
           implementation_json = excluded.implementation_json,
           outcome_json = excluded.outcome_json,
           typed_data_json = excluded.typed_data_json,
           process_artifacts_json = excluded.process_artifacts_json,
           wiki_docs_updated_json = excluded.wiki_docs_updated_json,
           source_session_id = COALESCE(excluded.source_session_id, task_reports.source_session_id),
           initiator_member_id = COALESCE(excluded.initiator_member_id, task_reports.initiator_member_id),
           work_item_id = COALESCE(excluded.work_item_id, task_reports.work_item_id),
           updated_at = excluded.updated_at`,
      )
      .run(
        input.taskId,
        input.projectId,
        title,
        roleLabel,
        input.source,
        resolvedReportType,
        parsed.executiveSummary,
        stringifyJson(parsed.decisions),
        stringifyJson(parsed.technicalChoices),
        stringifyJson(parsed.architecture),
        stringifyJson(parsed.implementation),
        stringifyJson(parsed.outcome),
        stringifyJson(parsed.typedData ?? {}),
        stringifyJson(parsed.processArtifactPaths),
        stringifyJson(parsed.wikiDocsUpdated),
        existingRow?.report_md_path ?? null,
        candidateSourceSessionId,
        validInitiatorId,
        validWorkItemId,
        existingRow?.created_at ?? now,
        now,
      );

    const hydrated = this.getTaskReport(
      input.projectId,
      input.taskId,
      input.workspaceRoot ?? null,
    );
    const snapshotRelPath = writeReportMarkdownSnapshot(
      input.workspaceRoot ?? null,
      input.taskId,
      hydrated.markdownContent,
      input.reportsDirOverride,
    );
    if (snapshotRelPath) {
      this.db
        .prepare("UPDATE task_reports SET report_md_path = ? WHERE task_id = ?")
        .run(snapshotRelPath, input.taskId);
      hydrated.reportMdPath = snapshotRelPath;
    }

    // Automatically and idempotently link task_report to owning work_item(s)
    if (validItemIds.length > 0) {
      try {
        const insertLink = this.db.prepare(
          `INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
           VALUES (?, ?, 'task_report', ?, ?, ?)`,
        );
        for (const wid of validItemIds) {
          insertLink.run(
            `wil-${crypto.randomUUID().slice(0, 12)}`,
            wid,
            input.taskId,
            stringifyJson({ source: "upsert_task_report", reportType: hydrated.reportType }),
            now,
          );
        }
      } catch {
        // ignore stripped schemas missing work_items/work_item_links
      }
    }

    return this.getTaskReport(
      input.projectId,
      input.taskId,
      input.workspaceRoot ?? null,
    );
  }

  private hydrateWorkItemAssociations(
    projectId: string,
    taskIds: readonly string[],
    ticketById: ReadonlyMap<string, TicketMetaRow>,
    jobById: ReadonlyMap<string, WorkerJobRecordRow>,
    reportByTaskId?: ReadonlyMap<string, TaskReportRow>,
  ): Map<
    string,
    {
      workItemId: string | null;
      workItemIds: string[];
      workItemNumber: number | null;
      workItemTitle: string | null;
      explorePlanId: string | null;
      sourceSessionId: string | null;
      initiatorMemberId: string | null;
      initiatorDisplayName: string | null;
      sessionPurpose: SessionPurpose | null;
      isPersonalSessionReport: boolean;
    }
  > {
    const out = new Map<
      string,
      {
        workItemId: string | null;
        workItemIds: string[];
        workItemNumber: number | null;
        workItemTitle: string | null;
        explorePlanId: string | null;
        sourceSessionId: string | null;
        initiatorMemberId: string | null;
        initiatorDisplayName: string | null;
        sessionPurpose: SessionPurpose | null;
        isPersonalSessionReport: boolean;
      }
    >();
    if (taskIds.length === 0) return out;

    const itemIdsByTask = new Map<string, Set<string>>();
    const allItemIds = new Set<string>();
    const addAssoc = (taskId: string, itemId: string | null | undefined) => {
      if (!itemId) return;
      const set = itemIdsByTask.get(taskId) ?? new Set<string>();
      set.add(itemId);
      itemIdsByTask.set(taskId, set);
      allItemIds.add(itemId);
    };

    for (const tid of taskIds) {
      addAssoc(tid, reportByTaskId?.get(tid)?.work_item_id);
      addAssoc(tid, ticketById.get(tid)?.item_id);
      addAssoc(tid, jobById.get(tid)?.item_id);
    }

    try {
      const ph = taskIds.map(() => "?").join(", ");
      const linkRows = this.db
        .prepare(
          `SELECT l.item_id, l.ref
           FROM work_item_links l
           JOIN work_items w ON w.id = l.item_id
           WHERE w.project_id = ? AND l.kind IN ('ticket', 'task_report') AND l.ref IN (${ph})`,
        )
        .all(projectId, ...taskIds) as Array<{ item_id: string; ref: string }>;
      for (const lr of linkRows) {
        addAssoc(lr.ref, lr.item_id);
      }
    } catch {
      // ignore stripped schemas missing work_items/work_item_links
    }

    const workItemMeta = new Map<string, { id: string; number: number; title: string }>();
    if (allItemIds.size > 0) {
      try {
        const idsArr = Array.from(allItemIds);
        const wPh = idsArr.map(() => "?").join(", ");
        const wRows = this.db
          .prepare(
            `SELECT id, number, title FROM work_items
             WHERE project_id = ? AND id IN (${wPh})`,
          )
          .all(projectId, ...idsArr) as Array<{ id: string; number: number; title: string }>;
        for (const wr of wRows) {
          workItemMeta.set(wr.id, wr);
        }
      } catch {
        // ignore stripped schemas missing work_items
      }
    }

    const initiatorIdByTask = new Map<string, string | null>();
    const allInitiatorIds = new Set<string>();
    for (const tid of taskIds) {
      const rep = reportByTaskId?.get(tid);
      const tkt = ticketById.get(tid);
      const job = jobById.get(tid);
      const initId =
        rep?.initiator_member_id ??
        tkt?.initiator_member_id ??
        job?.initiator_member_id ??
        tkt?.owner_member_id ??
        job?.owner_member_id ??
        null;
      initiatorIdByTask.set(tid, initId);
      if (initId) allInitiatorIds.add(initId);
    }

    const memberMeta = new Map<string, { displayName: string; kind: string }>();
    if (allInitiatorIds.size > 0) {
      try {
        const mIds = Array.from(allInitiatorIds);
        const mPh = mIds.map(() => "?").join(", ");
        const mRows = this.db
          .prepare(`SELECT id, display_name, kind FROM members WHERE id IN (${mPh})`)
          .all(...mIds) as Array<{ id: string; display_name: string; kind: string }>;
        for (const mr of mRows) {
          memberMeta.set(mr.id, { displayName: mr.display_name, kind: mr.kind });
        }
      } catch {
        // ignore stripped schemas
      }
    }

    for (const tid of taskIds) {
      const validIds = Array.from(itemIdsByTask.get(tid) ?? []).filter((id) =>
        workItemMeta.has(id),
      );
      const primary = validIds.length > 0 ? workItemMeta.get(validIds[0]!) ?? null : null;
      const rep = reportByTaskId?.get(tid);
      const tkt = ticketById.get(tid);
      const job = jobById.get(tid);
      const initiatorMemberId = initiatorIdByTask.get(tid) ?? null;
      const initInfo = initiatorMemberId ? memberMeta.get(initiatorMemberId) ?? null : null;
      const rawPurpose = tkt?.session_purpose ?? job?.session_purpose ?? null;
      const parsedPurpose = rawPurpose ? SessionPurposeSchema.safeParse(rawPurpose) : null;
      const sessionPurpose = parsedPurpose?.success ? parsedPurpose.data : null;
      const isPersonalSessionReport =
        !primary && (sessionPurpose === "ad_hoc" || initInfo?.kind === "human");
      out.set(tid, {
        workItemId: primary?.id ?? null,
        workItemIds: validIds,
        workItemNumber: primary?.number ?? null,
        workItemTitle: primary?.title ?? null,
        explorePlanId: tkt?.explore_plan_id ?? null,
        sourceSessionId: rep?.source_session_id ?? tid,
        initiatorMemberId,
        initiatorDisplayName: initInfo?.displayName ?? null,
        sessionPurpose,
        isPersonalSessionReport,
      });
    }
    return out;
  }

  private buildSingleTaskReportRecord(params: {
    projectId: string;
    taskId: string;
    workspaceRoot: string | null;
    job: WorkerJobRecordRow | null;
    persisted: TaskReportRow | null;
    ticketMeta: TicketMetaRow | null;
    humanInputs: HumanInputRow[];
    refs: { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] } | undefined;
    itemByPath: Map<string, ProjectKnowledgeItem>;
    claimedExcludedPaths?: Set<string>;
  }): TaskReportRecord | null {
    const {
      projectId,
      taskId,
      workspaceRoot,
      job,
      persisted,
      ticketMeta,
      humanInputs,
      refs,
      itemByPath,
      claimedExcludedPaths,
    } = params;
    const gateReport = parseJson<GateReport | null>(job?.gate_report_json, null);

    const autoProcessArtifacts: TaskReportProcessArtifact[] = [];
    const autoWikiDocs: KnowledgeItemRef[] = [];
    for (const d of refs?.deliverables ?? []) {
      const fullItem = itemByPath.get(d.path);
      if (fullItem?.admissionStatus === "excluded") {
        claimedExcludedPaths?.add(fullItem.path);
        autoProcessArtifacts.push({
          path: fullItem.path,
          name: fullItem.name,
          title: fullItem.title,
          category: fullItem.category,
          kind: fullItem.kind,
          docType: fullItem.docType,
          ...(fullItem.rawUrl ? { rawUrl: fullItem.rawUrl } : {}),
        });
      } else {
        autoWikiDocs.push(d);
      }
    }

    let source: TaskReportSource;
    let payload: TaskReportPayload;

    if (persisted) {
      source = persisted.source;
      payload = parseTaskReportPayloadLenient({
        reportType: persisted.report_type || undefined,
        executiveSummary: persisted.executive_summary,
        decisions: parseJson(persisted.decisions_json, []),
        technicalChoices: parseJson(persisted.technical_choices_json, []),
        architecture: parseJson(persisted.architecture_json, {}),
        implementation: parseJson(persisted.implementation_json, {}),
        outcome: parseJson(persisted.outcome_json, {}),
        typedData: parseJson(persisted.typed_data_json, {}),
        processArtifactPaths: parseJson(persisted.process_artifacts_json, []),
        wikiDocsUpdated: parseJson(persisted.wiki_docs_updated_json, []),
      });
    } else if (job) {
      source = "synthesized";
      payload = synthesizePayloadFromJob({
        job,
        ticketMeta,
        humanInputs,
        gateReport,
        processArtifacts: autoProcessArtifacts,
        wikiDocsUpdated: autoWikiDocs,
      });
    } else {
      return null;
    }

    const processArtifactMap = new Map<string, TaskReportProcessArtifact>();
    for (const a of autoProcessArtifacts) {
      processArtifactMap.set(a.path, a);
    }
    for (const p of payload.processArtifactPaths) {
      if (isPersistedTaskReportMediaUrl(p)) {
        const cleanUrl = p.trim();
        const fileName = decodeMediaUrlFilename(cleanUrl);
        processArtifactMap.set(cleanUrl, {
          path: cleanUrl,
          name: fileName,
          title: fileName,
          category: "general",
          kind: classifyProcessArtifactKind(fileName),
          rawUrl: cleanUrl,
        });
        continue;
      }
      const norm = normalizeArtifactRelPath(p, workspaceRoot);
      if (!norm) continue;
      const matched = itemByPath.get(norm);
      if (matched) {
        if (matched.admissionStatus === "excluded") {
          claimedExcludedPaths?.add(matched.path);
        }
        processArtifactMap.set(matched.path, {
          path: matched.path,
          name: matched.name,
          title: matched.title,
          category: matched.category,
          kind: matched.kind,
          docType: matched.docType,
          ...(matched.rawUrl ? { rawUrl: matched.rawUrl } : {}),
        });
      } else {
        const kind = classifyProcessArtifactKind(norm);
        const rawUrl =
          kind === "image" || kind === "video" || kind === "audio"
            ? `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(norm)}`
            : undefined;
        processArtifactMap.set(norm, {
          path: norm,
          name: path.posix.basename(norm),
          title: path.posix.basename(norm),
          category: "general",
          kind,
          ...(rawUrl ? { rawUrl } : {}),
        });
      }
    }

    const wikiDocMap = new Map<string, KnowledgeItemRef>();
    for (const w of autoWikiDocs) {
      wikiDocMap.set(w.path, w);
    }
    for (const p of payload.wikiDocsUpdated) {
      const norm = p.replace(/\\/g, "/").replace(/^\/+/, "");
      const matched = itemByPath.get(norm);
      if (matched && matched.admissionStatus === "admitted") {
        wikiDocMap.set(matched.path, {
          path: matched.path,
          name: matched.name,
          title: matched.title,
          category: matched.category,
          kind: matched.kind,
          docStatus: matched.docStatus,
          sourceGroup: matched.sourceGroup,
          docType: matched.docType,
          admissionStatus: matched.admissionStatus,
        });
      }
    }

    const processArtifactsList = Array.from(processArtifactMap.values());
    const resolvedTaskTypeParsed = SchedulingTaskTypeSchema.safeParse(job?.task_type);
    const resolvedTitle = persisted?.title || job?.task_title || taskId;
    const resolvedRoleLabel = persisted?.role_label || job?.role_label || "开发";
    const resolvedTaskType: SchedulingTaskType = resolvedTaskTypeParsed.success
      ? resolvedTaskTypeParsed.data
      : classifySchedulingTaskType({
          roleLabel: resolvedRoleLabel,
          title: resolvedTitle,
          mandate: job?.spec_md ?? "",
        });

    const typeResolution = resolveTaskReportType({
      explicitReportType: persisted?.report_type || payload.reportType,
      typedData: payload.typedData,
      taskType: resolvedTaskType,
      roleLabel: resolvedRoleLabel,
      title: resolvedTitle,
      mandate: job?.spec_md ?? "",
      processArtifactKinds: processArtifactsList.map((a) => a.kind),
    });

    const completeness = computeTaskReportCompleteness(
      payload,
      typeResolution.reportType,
    );
    const startedAnchor = job?.started_at ?? job?.created_at ?? null;
    const durationMs =
      startedAnchor && job?.finished_at
        ? Math.max(0, job.finished_at - startedAnchor)
        : null;

    const baseRecord: Omit<TaskReportRecord, "markdownContent"> = {
      taskId,
      projectId,
      title: resolvedTitle,
      roleLabel: resolvedRoleLabel,
      taskType: resolvedTaskType,
      reportType: typeResolution.reportType,
      reportTypeInferred: typeResolution.inferred,
      status: job?.status ?? "done",
      source,
      agentId: job?.agent_id ?? null,
      modelId: job?.model_id ?? null,
      modelTier: job?.model_tier ?? null,
      attemptNo: job?.attempt_no ?? 1,
      branchName: ticketMeta?.branch_name ?? null,
      mergeCommitSha: ticketMeta?.merge_commit_sha ?? null,
      durationMs,
      executiveSummary: payload.executiveSummary,
      decisions: payload.decisions,
      technicalChoices: payload.technicalChoices,
      architecture: payload.architecture,
      implementation: payload.implementation,
      outcome: payload.outcome,
      typedData: payload.typedData ?? {},
      gateReport,
      processArtifacts: processArtifactsList,
      wikiDocsUpdated: Array.from(wikiDocMap.values()),
      completeness,
      reportMdPath: persisted?.report_md_path ?? null,
      createdAt: persisted?.created_at ?? job?.created_at ?? Date.now(),
      updatedAt:
        persisted?.updated_at ??
        job?.finished_at ??
        job?.updated_at ??
        Date.now(),
      finishedAt: job?.finished_at ?? null,
    };

    return {
      ...baseRecord,
      markdownContent: renderTaskReportMarkdown(baseRecord),
    };
  }

  getTaskReport(
    projectId: string,
    taskId: string,
    workspaceRoot: string | null,
  ): TaskReportRecord {
    const job =
      (this.db
        .prepare(
          `SELECT * FROM orca_worker_jobs
           WHERE id = ? AND project_id = ? AND archived_at IS NULL
           LIMIT 1`,
        )
        .get(taskId, projectId) as WorkerJobRecordRow | undefined) ?? null;

    const persisted =
      (this.db
        .prepare(
          `SELECT * FROM task_reports
           WHERE task_id = ? AND project_id = ?
           LIMIT 1`,
        )
        .get(taskId, projectId) as TaskReportRow | undefined) ?? null;

    if (!job && !persisted) {
      throw new ServiceError(`未找到任务报告: ${taskId}`, 404, "TASK_REPORT_NOT_FOUND");
    }

    const ticketMeta =
      (this.db
        .prepare(
          `SELECT id, item_id, owner_member_id, initiator_member_id, session_purpose,
                  explore_plan_id, branch_name, merge_commit_sha, latest_report_json, status
           FROM scheduling_tickets WHERE id = ? AND project_id = ? LIMIT 1`,
        )
        .get(taskId, projectId) as TicketMetaRow | undefined) ?? null;

    const humanInputs = this.db
      .prepare(
        `SELECT ticket_id, kind, text, created_at
         FROM scheduling_inputs
         WHERE ticket_id = ? AND from_human = 1
         ORDER BY created_at ASC`,
      )
      .all(taskId) as HumanInputRow[];

    const knowledgeJobs: KnowledgeJobInput[] = job
      ? [
          {
            id: job.id,
            roleLabel: job.role_label,
            taskTitle: job.task_title,
            specMd: job.spec_md,
            resultSummary: job.result_summary,
            status: job.status,
            startedAt: job.started_at,
            createdAt: job.created_at,
            finishedAt: job.finished_at,
          },
        ]
      : [];

    const linked = new Map<
      string,
      { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
    >();
    const fullKnowledge = scanProjectKnowledge(
      projectId,
      workspaceRoot,
      knowledgeJobs,
      { admission: "all", outLinked: linked },
    );
    const itemByPath = new Map<string, ProjectKnowledgeItem>(
      fullKnowledge.items.map((item) => [item.path, item]),
    );

    const record = this.buildSingleTaskReportRecord({
      projectId,
      taskId,
      workspaceRoot,
      job,
      persisted,
      ticketMeta,
      humanInputs,
      refs: linked.get(taskId),
      itemByPath,
    });
    if (!record) {
      throw new ServiceError(`未找到任务报告: ${taskId}`, 404, "TASK_REPORT_NOT_FOUND");
    }
    const ticketById = new Map<string, TicketMetaRow>();
    if (ticketMeta) ticketById.set(ticketMeta.id, ticketMeta);
    const jobById = new Map<string, WorkerJobRecordRow>();
    if (job) jobById.set(job.id, job);
    const reportByTaskId = new Map<string, TaskReportRow>();
    if (persisted) reportByTaskId.set(persisted.task_id, persisted);
    const assoc = this.hydrateWorkItemAssociations(
      projectId,
      [taskId],
      ticketById,
      jobById,
      reportByTaskId,
    ).get(taskId);
    return {
      ...record,
      workItemId: assoc?.workItemId ?? null,
      workItemIds: assoc?.workItemIds ?? [],
      workItemNumber: assoc?.workItemNumber ?? null,
      workItemTitle: assoc?.workItemTitle ?? null,
      explorePlanId: assoc?.explorePlanId ?? null,
      sourceSessionId: assoc?.sourceSessionId ?? taskId,
      initiatorMemberId: assoc?.initiatorMemberId ?? null,
      initiatorDisplayName: assoc?.initiatorDisplayName ?? null,
      sessionPurpose: assoc?.sessionPurpose ?? null,
      isPersonalSessionReport: assoc?.isPersonalSessionReport ?? false,
    };
  }

  listProjectTaskReports(
    projectId: string,
    workspaceRoot: string | null,
    query?: ListTaskReportsQuery,
  ): ProjectTaskReportsResponse {
    const jobRows = this.db
      .prepare(
        `SELECT * FROM orca_worker_jobs
         WHERE project_id = ? AND archived_at IS NULL
         ORDER BY COALESCE(finished_at, updated_at, created_at) DESC, created_at DESC`,
      )
      .all(projectId) as WorkerJobRecordRow[];

    const reportRows = this.db
      .prepare("SELECT * FROM task_reports WHERE project_id = ? ORDER BY updated_at DESC")
      .all(projectId) as TaskReportRow[];
    const reportByTaskId = new Map<string, TaskReportRow>(
      reportRows.map((r) => [r.task_id, r]),
    );

    const ticketRows = this.db
      .prepare(
        `SELECT id, item_id, owner_member_id, initiator_member_id, session_purpose,
                explore_plan_id, branch_name, merge_commit_sha, latest_report_json, status
         FROM scheduling_tickets WHERE project_id = ?`,
      )
      .all(projectId) as TicketMetaRow[];
    const ticketById = new Map<string, TicketMetaRow>(
      ticketRows.map((t) => [t.id, t]),
    );

    const humanInputsRows = this.db
      .prepare(
        `SELECT si.ticket_id, si.kind, si.text, si.created_at
         FROM scheduling_inputs si
         JOIN scheduling_tickets st ON st.id = si.ticket_id
         WHERE st.project_id = ? AND si.from_human = 1
         ORDER BY si.created_at ASC`,
      )
      .all(projectId) as HumanInputRow[];
    const humanInputsByTicket = new Map<string, HumanInputRow[]>();
    for (const inp of humanInputsRows) {
      const list = humanInputsByTicket.get(inp.ticket_id) ?? [];
      list.push(inp);
      humanInputsByTicket.set(inp.ticket_id, list);
    }

    const knowledgeJobs: KnowledgeJobInput[] = jobRows.map((j) => ({
      id: j.id,
      roleLabel: j.role_label,
      taskTitle: j.task_title,
      specMd: j.spec_md,
      resultSummary: j.result_summary,
      status: j.status,
      startedAt: j.started_at,
      createdAt: j.created_at,
      finishedAt: j.finished_at,
    }));

    const linked = new Map<
      string,
      { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
    >();
    const fullKnowledge = scanProjectKnowledge(
      projectId,
      workspaceRoot,
      knowledgeJobs,
      { admission: "all", outLinked: linked },
    );
    const itemByPath = new Map<string, ProjectKnowledgeItem>(
      fullKnowledge.items.map((item) => [item.path, item]),
    );
    const claimedExcludedPaths = new Set<string>();

    const allTaskIds: string[] = [];
    const seenTaskIds = new Set<string>();
    for (const j of jobRows) {
      seenTaskIds.add(j.id);
      allTaskIds.push(j.id);
    }
    for (const r of reportRows) {
      if (!seenTaskIds.has(r.task_id)) {
        seenTaskIds.add(r.task_id);
        allTaskIds.push(r.task_id);
      }
    }
    const jobById = new Map<string, WorkerJobRecordRow>(
      jobRows.map((j) => [j.id, j]),
    );

    const assocByTaskId = this.hydrateWorkItemAssociations(
      projectId,
      allTaskIds,
      ticketById,
      jobById,
      reportByTaskId,
    );

    const allReports: TaskReportRecord[] = [];

    for (const taskId of allTaskIds) {
      const record = this.buildSingleTaskReportRecord({
        projectId,
        taskId,
        workspaceRoot,
        job: jobById.get(taskId) ?? null,
        persisted: reportByTaskId.get(taskId) ?? null,
        ticketMeta: ticketById.get(taskId) ?? null,
        humanInputs: humanInputsByTicket.get(taskId) ?? [],
        refs: linked.get(taskId),
        itemByPath,
        claimedExcludedPaths,
      });
      if (record) {
        const assoc = assocByTaskId.get(taskId);
        allReports.push({
          ...record,
          workItemId: assoc?.workItemId ?? null,
          workItemIds: assoc?.workItemIds ?? [],
          workItemNumber: assoc?.workItemNumber ?? null,
          workItemTitle: assoc?.workItemTitle ?? null,
          explorePlanId: assoc?.explorePlanId ?? null,
          sourceSessionId: assoc?.sourceSessionId ?? taskId,
          initiatorMemberId: assoc?.initiatorMemberId ?? null,
          initiatorDisplayName: assoc?.initiatorDisplayName ?? null,
          sessionPurpose: assoc?.sessionPurpose ?? null,
          isPersonalSessionReport: assoc?.isPersonalSessionReport ?? false,
        });
      }
    }

    allReports.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);

    const unlinkedProcessArtifacts = (
      fullKnowledge.governance?.excludedItems ?? []
    ).filter((ex) => !claimedExcludedPaths.has(ex.path));

    // 计算项目级汇总（始终基于全量任务，不受筛选条件截断）
    const totalTasks = allReports.length;
    const completedTasks = allReports.filter((r) => r.status === "done").length;
    const runningTasks = allReports.filter(
      (r) => r.status === "running" || r.status === "starting" || r.status === "queued",
    ).length;
    const attentionTasks = allReports.filter(
      (r) =>
        r.status === "failed" ||
        r.status === "stopped" ||
        r.status === "needs_input",
    ).length;
    const structuredReportsCount = allReports.filter(
      (r) => r.source === "structured" || r.source === "manual",
    ).length;
    const synthesizedReportsCount = allReports.filter(
      (r) => r.source === "synthesized",
    ).length;
    const coveragePercent =
      totalTasks > 0 ? Math.round((structuredReportsCount / totalTasks) * 100) : 0;

    const recentDecisions: ProjectRollupDecisionItem[] = [];
    const recentTechChoices: ProjectRollupTechChoiceItem[] = [];
    const architectureHighlights: ProjectRollupArchitectureHighlight[] = [];
    const recentVisualDeliverables: ProjectRollupVisualDeliverableItem[] = [];
    const recentDesignAndResearchHighlights: ProjectRollupDesignResearchItem[] = [];
    const recentQaAndBugfixHighlights: ProjectRollupQaBugfixItem[] = [];
    const reportTypeCounts = {} as Record<TaskReportType, number>;
    for (const rt of TASK_REPORT_TYPES) {
      reportTypeCounts[rt] = 0;
    }
    let totalDecisionsCount = 0;
    let totalTechChoicesCount = 0;

    for (const rep of allReports) {
      reportTypeCounts[rep.reportType] = (reportTypeCounts[rep.reportType] ?? 0) + 1;
      totalDecisionsCount += rep.decisions.length;
      totalTechChoicesCount += rep.technicalChoices.length;

      for (const d of rep.decisions) {
        if (recentDecisions.length < 18) {
          recentDecisions.push({
            taskId: rep.taskId,
            taskTitle: rep.title,
            roleLabel: rep.roleLabel,
            title: d.title,
            decision: d.decision,
            rationale: d.rationale,
            owner: d.owner,
            updatedAt: rep.updatedAt,
          });
        }
      }
      for (const tc of rep.technicalChoices) {
        if (recentTechChoices.length < 18) {
          recentTechChoices.push({
            taskId: rep.taskId,
            taskTitle: rep.title,
            roleLabel: rep.roleLabel,
            topic: tc.topic,
            chosen: tc.chosen,
            rationale: tc.rationale,
            alternatives: tc.alternatives,
            updatedAt: rep.updatedAt,
          });
        }
      }
      if (
        (rep.architecture.overview.trim() || rep.architecture.modules.length > 0) &&
        architectureHighlights.length < 12
      ) {
        architectureHighlights.push({
          taskId: rep.taskId,
          taskTitle: rep.title,
          roleLabel: rep.roleLabel,
          overview:
            rep.architecture.overview.trim() ||
            `包含 ${rep.architecture.modules.length} 个架构模块设计`,
          modulesCount: rep.architecture.modules.length,
          dataFlow: rep.architecture.dataFlow,
          updatedAt: rep.updatedAt,
        });
      }

      if (
        (rep.reportType === "art_asset" || rep.reportType === "ui_ux_craft") &&
        recentVisualDeliverables.length < 8
      ) {
        const previewArt = rep.processArtifacts.find(
          (a) => a.kind === "image" && a.rawUrl,
        );
        const artSpecsCount = rep.typedData.artAudio?.assetSpecs.length ?? 0;
        const uiChangesCount = rep.typedData.uiUx?.interactionChanges.length ?? 0;
        recentVisualDeliverables.push({
          taskId: rep.taskId,
          taskTitle: rep.title,
          roleLabel: rep.roleLabel,
          reportType: rep.reportType,
          summary:
            rep.typedData.artAudio?.creativeDirection ||
            rep.typedData.uiUx?.visualDirection ||
            rep.executiveSummary,
          ...(previewArt?.rawUrl ? { previewImageUrl: previewArt.rawUrl } : {}),
          assetCount: Math.max(
            rep.processArtifacts.length,
            artSpecsCount,
            uiChangesCount,
          ),
          updatedAt: rep.updatedAt,
        });
      }

      if (
        (rep.reportType === "game_design" || rep.reportType === "research_evaluation") &&
        recentDesignAndResearchHighlights.length < 8
      ) {
        const headline =
          rep.reportType === "research_evaluation"
            ? rep.typedData.research?.recommendation || rep.executiveSummary
            : rep.typedData.design?.designGoals[0] || rep.executiveSummary;
        const detail =
          rep.reportType === "research_evaluation"
            ? rep.typedData.research?.methodology ||
              `${rep.typedData.research?.optionsComparison.length ?? 0} 项方案对比`
            : rep.typedData.design?.coreMechanics ||
              `${rep.typedData.design?.requirementStates.length ?? 0} 项需求状态锁定`;
        recentDesignAndResearchHighlights.push({
          taskId: rep.taskId,
          taskTitle: rep.title,
          roleLabel: rep.roleLabel,
          reportType: rep.reportType,
          headline,
          detail,
          updatedAt: rep.updatedAt,
        });
      }

      if (
        (rep.reportType === "qa_verification" || rep.reportType === "bugfix_investigation") &&
        recentQaAndBugfixHighlights.length < 8
      ) {
        if (rep.reportType === "qa_verification") {
          const v = rep.typedData.qa?.verdict ?? "pass";
          const badgeLabel =
            v === "fail" ? "拦截" : v === "conditional_pass" ? "有条件放行" : "验收通过";
          recentQaAndBugfixHighlights.push({
            taskId: rep.taskId,
            taskTitle: rep.title,
            roleLabel: rep.roleLabel,
            reportType: rep.reportType,
            badgeLabel,
            headline: rep.executiveSummary || rep.typedData.qa?.testScope || "QA 质量审计",
            detail:
              rep.typedData.qa?.coverageSummary ||
              `缺陷 ${rep.typedData.qa?.defects.length ?? 0} 项`,
            updatedAt: rep.updatedAt,
          });
        } else {
          recentQaAndBugfixHighlights.push({
            taskId: rep.taskId,
            taskTitle: rep.title,
            roleLabel: rep.roleLabel,
            reportType: rep.reportType,
            badgeLabel: "缺陷根因",
            headline: rep.typedData.bugfix?.rootCause || rep.executiveSummary,
            detail: rep.typedData.bugfix?.fixStrategy || rep.implementation.approach,
            updatedAt: rep.updatedAt,
          });
        }
      }
    }

    const totalProcessArtifactsCount =
      fullKnowledge.governance?.excludedCount ?? unlinkedProcessArtifacts.length;

    const summary: ProjectTaskReportsSummary = {
      totalTasks,
      completedTasks,
      runningTasks,
      attentionTasks,
      structuredReportsCount,
      synthesizedReportsCount,
      coveragePercent,
      totalDecisionsCount,
      totalTechChoicesCount,
      totalProcessArtifactsCount,
      reportTypeCounts,
      recentDecisions,
      recentTechChoices,
      architectureHighlights,
      recentVisualDeliverables,
      recentDesignAndResearchHighlights,
      recentQaAndBugfixHighlights,
    };

    const q = query?.q?.trim().toLowerCase() ?? "";
    const filteredReports = allReports.filter((rep) => {
      if (query?.status && query.status !== "all") {
        if (query.status === "done" && rep.status !== "done") return false;
        if (
          query.status === "active" &&
          rep.status !== "running" &&
          rep.status !== "starting" &&
          rep.status !== "queued"
        ) {
          return false;
        }
        if (
          query.status === "attention" &&
          rep.status !== "failed" &&
          rep.status !== "stopped" &&
          rep.status !== "needs_input"
        ) {
          return false;
        }
      }
      if (query?.source && query.source !== "all" && rep.source !== query.source) {
        return false;
      }
      if (
        query?.reportType &&
        query.reportType !== "all" &&
        rep.reportType !== query.reportType
      ) {
        return false;
      }
      if (
        query?.role &&
        query.role.trim() &&
        !rep.roleLabel.toLowerCase().includes(query.role.trim().toLowerCase())
      ) {
        return false;
      }
      if (query?.workItemId) {
        const ids = rep.workItemIds ?? (rep.workItemId ? [rep.workItemId] : []);
        if (!ids.includes(query.workItemId)) return false;
      }
      if (query?.unlinkedOnly === true) {
        const ids = rep.workItemIds ?? (rep.workItemId ? [rep.workItemId] : []);
        if (ids.length > 0) return false;
      }
      if (query?.personalOnly === true && rep.isPersonalSessionReport !== true) {
        return false;
      }
      if (query?.initiatorMemberId && rep.initiatorMemberId !== query.initiatorMemberId) {
        return false;
      }
      if (
        query?.sessionPurpose &&
        query.sessionPurpose !== "all" &&
        rep.sessionPurpose !== query.sessionPurpose
      ) {
        return false;
      }
      if (q) {
        const hay = [
          rep.title,
          rep.taskId,
          rep.roleLabel,
          rep.reportType,
          rep.workItemNumber != null ? `WI-${rep.workItemNumber} #${rep.workItemNumber}` : "",
          rep.workItemTitle ?? "",
          getTaskReportTypeSpec(rep.reportType).label,
          rep.executiveSummary,
          ...rep.decisions.map((d) => `${d.title} ${d.decision} ${d.rationale}`),
          ...rep.technicalChoices.map(
            (tc) => `${tc.topic} ${tc.chosen} ${tc.rationale}`,
          ),
          rep.architecture.overview,
          rep.implementation.approach,
          rep.outcome.achieved,
          JSON.stringify(rep.typedData),
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      summary,
      reports: filteredReports,
      unlinkedProcessArtifacts,
    };
  }
}
