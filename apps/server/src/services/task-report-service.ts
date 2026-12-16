import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  TaskReportPayloadSchema,
  computeTaskReportCompleteness,
  parseFidelityMandate,
  parseTaskReportPayloadLenient,
  type ListTaskReportsQuery,
  type TaskReportArchitecture,
  type TaskReportCompleteness,
  type TaskReportDecisionItem,
  type TaskReportImplementation,
  type TaskReportOutcome,
  type TaskReportPayload,
  type TaskReportSource,
  type TaskReportTechnicalChoice,
} from "@gamestudio/protocol";
import { parseJson, ServiceError, stringifyJson } from "./json-helpers.js";
import { ensureProjectGitExcludeEntries } from "./gamestudio-paths.js";
import {
  linkJobsToKnowledge,
  scanProjectKnowledge,
  type ExcludedKnowledgeCandidate,
  type KnowledgeItemRef,
  type KnowledgeJobInput,
  type ProjectKnowledgeItem,
} from "./project-knowledge-service.js";
import type { GateReport } from "./durable-execution-service.js";

const TASK_REPORTS_SNAPSHOT_DIR = path.join(".gamestudio", "task-reports");

interface TaskReportRow {
  task_id: string;
  project_id: string;
  title: string;
  role_label: string;
  source: TaskReportSource;
  executive_summary: string;
  decisions_json: string;
  technical_choices_json: string;
  architecture_json: string;
  implementation_json: string;
  outcome_json: string;
  process_artifacts_json: string;
  wiki_docs_updated_json: string;
  report_md_path: string | null;
  created_at: number;
  updated_at: number;
}

interface WorkerJobRecordRow {
  id: string;
  project_id: string;
  task_title: string;
  role_label: string;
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
  created_at: number;
  started_at: number | null;
  updated_at: number;
  finished_at: number | null;
  archived_at: number | null;
}

interface TicketMetaRow {
  id: string;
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
  gateReport: GateReport | null;
  processArtifacts: TaskReportProcessArtifact[];
  wikiDocsUpdated: KnowledgeItemRef[];
  completeness: TaskReportCompleteness;
  reportMdPath: string | null;
  markdownContent: string;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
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
  recentDecisions: ProjectRollupDecisionItem[];
  recentTechChoices: ProjectRollupTechChoiceItem[];
  architectureHighlights: ProjectRollupArchitectureHighlight[];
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
): string | null {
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
    const fileName = `${sanitizeTaskFileSlug(taskId)}.md`;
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

/** 将结构化任务报告渲染为自包含 Markdown 文本（用于导出与 .gamestudio/task-reports 快照） */
export function renderTaskReportMarkdown(
  report: Omit<TaskReportRecord, "markdownContent">,
): string {
  const lines: string[] = [
    `# 任务报告：${report.title}`,
    "",
    `- **任务 ID**: \`${report.taskId}\``,
    `- **岗位**: ${report.roleLabel}`,
    `- **状态**: ${report.status}`,
    `- **报告来源**: ${
      report.source === "structured"
        ? "Worker 结构化提交"
        : report.source === "manual"
          ? "人工修订"
          : "系统自动合成"
    }`,
    `- **五维完整度**: ${report.completeness.score}/${report.completeness.total}`,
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
    "",
    "## 1. 采用的关键决策",
  ];

  if (report.decisions.length === 0) {
    lines.push("_暂无记录的关键决策_");
  } else {
    for (const d of report.decisions) {
      lines.push(`- **${d.title}**（${d.owner}）：${d.decision}`);
      if (d.rationale) lines.push(`  - 理由：${d.rationale}`);
      if (d.alternatives.length > 0) {
        lines.push(`  - 备选方案：${d.alternatives.join("；")}`);
      }
    }
  }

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

  lines.push("", "## 4. 最终实施方案");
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

  lines.push("", "## 5. 最终达成效果与验收证据");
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
    processArtifactPaths: input.processArtifacts.map((a) => a.path),
    wikiDocsUpdated: input.wikiDocsUpdated.map((w) => w.path),
  });
}

export class TaskReportService {
  constructor(private readonly db: Database.Database) {}

  upsertTaskReport(input: {
    projectId: string;
    taskId: string;
    payload: TaskReportPayload;
    source: TaskReportSource;
    title?: string;
    roleLabel?: string;
    workspaceRoot?: string | null;
  }): TaskReportRecord {
    const parsed = TaskReportPayloadSchema.parse(input.payload);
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

    this.db
      .prepare(
        `INSERT INTO task_reports (
           task_id, project_id, title, role_label, source,
           executive_summary, decisions_json, technical_choices_json,
           architecture_json, implementation_json, outcome_json,
           process_artifacts_json, wiki_docs_updated_json, report_md_path,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           title = excluded.title,
           role_label = excluded.role_label,
           source = excluded.source,
           executive_summary = excluded.executive_summary,
           decisions_json = excluded.decisions_json,
           technical_choices_json = excluded.technical_choices_json,
           architecture_json = excluded.architecture_json,
           implementation_json = excluded.implementation_json,
           outcome_json = excluded.outcome_json,
           process_artifacts_json = excluded.process_artifacts_json,
           wiki_docs_updated_json = excluded.wiki_docs_updated_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.taskId,
        input.projectId,
        title,
        roleLabel,
        input.source,
        parsed.executiveSummary,
        stringifyJson(parsed.decisions),
        stringifyJson(parsed.technicalChoices),
        stringifyJson(parsed.architecture),
        stringifyJson(parsed.implementation),
        stringifyJson(parsed.outcome),
        stringifyJson(parsed.processArtifactPaths),
        stringifyJson(parsed.wikiDocsUpdated),
        existingRow?.report_md_path ?? null,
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
    );
    if (snapshotRelPath) {
      this.db
        .prepare("UPDATE task_reports SET report_md_path = ? WHERE task_id = ?")
        .run(snapshotRelPath, input.taskId);
      hydrated.reportMdPath = snapshotRelPath;
    }
    return hydrated;
  }

  getTaskReport(
    projectId: string,
    taskId: string,
    workspaceRoot: string | null,
  ): TaskReportRecord {
    const all = this.listProjectTaskReports(projectId, workspaceRoot);
    const found = all.reports.find((r) => r.taskId === taskId);
    if (!found) {
      throw new ServiceError(`未找到任务报告: ${taskId}`, 404, "TASK_REPORT_NOT_FOUND");
    }
    return found;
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
        `SELECT id, branch_name, merge_commit_sha, latest_report_json, status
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

    const fullKnowledge = scanProjectKnowledge(
      projectId,
      workspaceRoot,
      knowledgeJobs,
      { admission: "all" },
    );
    const linked = linkJobsToKnowledge(knowledgeJobs, fullKnowledge.items);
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

    const allReports: TaskReportRecord[] = [];

    for (const taskId of allTaskIds) {
      const job = jobById.get(taskId) ?? null;
      const persisted = reportByTaskId.get(taskId) ?? null;
      const ticketMeta = ticketById.get(taskId) ?? null;
      const refs = linked.get(taskId);
      const gateReport = parseJson<GateReport | null>(job?.gate_report_json, null);

      const autoProcessArtifacts: TaskReportProcessArtifact[] = [];
      const autoWikiDocs: KnowledgeItemRef[] = [];
      for (const d of refs?.deliverables ?? []) {
        const fullItem = itemByPath.get(d.path);
        if (fullItem?.admissionStatus === "excluded") {
          claimedExcludedPaths.add(fullItem.path);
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
          executiveSummary: persisted.executive_summary,
          decisions: parseJson(persisted.decisions_json, []),
          technicalChoices: parseJson(persisted.technical_choices_json, []),
          architecture: parseJson(persisted.architecture_json, {}),
          implementation: parseJson(persisted.implementation_json, {}),
          outcome: parseJson(persisted.outcome_json, {}),
          processArtifactPaths: parseJson(persisted.process_artifacts_json, []),
          wikiDocsUpdated: parseJson(persisted.wiki_docs_updated_json, []),
        });
      } else if (job) {
        source = "synthesized";
        payload = synthesizePayloadFromJob({
          job,
          ticketMeta,
          humanInputs: humanInputsByTicket.get(taskId) ?? [],
          gateReport,
          processArtifacts: autoProcessArtifacts,
          wikiDocsUpdated: autoWikiDocs,
        });
      } else {
        continue;
      }

      // 合并显式记录的过程产物与自动关联的过程产物
      const processArtifactMap = new Map<string, TaskReportProcessArtifact>();
      for (const a of autoProcessArtifacts) {
        processArtifactMap.set(a.path, a);
      }
      for (const p of payload.processArtifactPaths) {
        const norm = normalizeArtifactRelPath(p, workspaceRoot);
        if (!norm) continue;
        const matched = itemByPath.get(norm);
        if (matched) {
          if (matched.admissionStatus === "excluded") {
            claimedExcludedPaths.add(matched.path);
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

      const completeness = computeTaskReportCompleteness(payload);
      const startedAnchor = job?.started_at ?? job?.created_at ?? null;
      const durationMs =
        startedAnchor && job?.finished_at
          ? Math.max(0, job.finished_at - startedAnchor)
          : null;

      const baseRecord: Omit<TaskReportRecord, "markdownContent"> = {
        taskId,
        projectId,
        title: persisted?.title || job?.task_title || taskId,
        roleLabel: persisted?.role_label || job?.role_label || "开发",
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
        gateReport,
        processArtifacts: Array.from(processArtifactMap.values()),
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

      allReports.push({
        ...baseRecord,
        markdownContent: renderTaskReportMarkdown(baseRecord),
      });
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
      totalTasks > 0 ? Math.round((allReports.length / totalTasks) * 100) : 0;

    const recentDecisions: ProjectRollupDecisionItem[] = [];
    const recentTechChoices: ProjectRollupTechChoiceItem[] = [];
    const architectureHighlights: ProjectRollupArchitectureHighlight[] = [];
    let totalDecisionsCount = 0;
    let totalTechChoicesCount = 0;

    for (const rep of allReports) {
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
      recentDecisions,
      recentTechChoices,
      architectureHighlights,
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
        query?.role &&
        query.role.trim() &&
        !rep.roleLabel.toLowerCase().includes(query.role.trim().toLowerCase())
      ) {
        return false;
      }
      if (q) {
        const hay = [
          rep.title,
          rep.taskId,
          rep.roleLabel,
          rep.executiveSummary,
          ...rep.decisions.map((d) => `${d.title} ${d.decision} ${d.rationale}`),
          ...rep.technicalChoices.map(
            (tc) => `${tc.topic} ${tc.chosen} ${tc.rationale}`,
          ),
          rep.architecture.overview,
          rep.implementation.approach,
          rep.outcome.achieved,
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
