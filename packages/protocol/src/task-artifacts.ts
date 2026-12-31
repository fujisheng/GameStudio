import { z } from "zod";
import type { TaskReportDiffFilesResponse } from "./task-reports.js";
import type {
  TaskArchetype,
  TaskDecisionRecord,
  TaskLifecycleStage,
  TaskPublishedDocLink,
  TaskPublishedDocRole,
  TaskPublishedDocSource,
  WorkItem,
  WorkItemDetail,
  WorkItemEvent,
  WorkItemLinkedArtifactDoc,
  WorkItemLinkedTicketSummary,
} from "./work-items.js";

/**
 * 统一任务产出物动态模型（单一事实源）
 * ------------------------------------------------------------
 * 1. 任务说明（descriptionMd / doneMeans）仅归属主画布，绝不拼贴进技术方案或汇总卡片。
 * 2. 仅基于真实存在的关联文档、方案、报告、美术媒体与执行工单生成分组，严禁空分组。
 * 3. 汇总验收报告采用纯引用式结构，只放结论、真实门禁状态灯与钻取引用卡。
 */

export const TaskArtifactKindSchema = z.enum([
  "gdd",
  "tech_spec",
  "art_asset",
  "qa_report",
  "session_log",
  "summary_report",
]);
export type TaskArtifactKind = z.infer<typeof TaskArtifactKindSchema>;

export const TASK_ARTIFACT_GROUP_ORDER: ReadonlyArray<TaskArtifactKind> = [
  "gdd",
  "tech_spec",
  "art_asset",
  "qa_report",
  "session_log",
  "summary_report",
];

export const TASK_ARTIFACT_GROUP_LABELS: Readonly<Record<TaskArtifactKind, string>> = {
  gdd: "策划案",
  tech_spec: "技术方案",
  art_asset: "美术产出",
  qa_report: "验收与 QA 报告",
  session_log: "执行会话与报告",
  summary_report: "汇总验收报告",
};

export type TaskArtifactOpenTarget =
  | { kind: "knowledge_doc"; projectId: string; path: string; title?: string }
  | { kind: "creative_plan"; projectId: string; planId: string; title?: string }
  | {
      kind: "image_viewer";
      src: string;
      title?: string;
      sourcePath?: string;
      sourceLabel?: string;
      gallery?: TaskArtifactMediaItem[];
    }
  | { kind: "task_report"; projectId: string; taskId: string; title?: string }
  | { kind: "worker_session"; projectId: string; jobId: string; title?: string }
  | { kind: "work_item"; projectId: string; itemId: string; title?: string }
  | { kind: "task_summary"; projectId: string; itemId: string; title?: string }
  | { kind: "external_url"; url: string; title?: string };

export interface TaskArtifactMediaItem {
  id: string;
  src: string;
  alt: string;
  title: string;
  sourcePath?: string;
  sourceLabel?: string;
  specs?: string;
  assetType?: string;
}

export interface TaskArtifactFileStats {
  files: number;
  additions: number;
  deletions: number;
}

export interface TaskArtifactItem {
  id: string;
  kind: TaskArtifactKind;
  title: string;
  subtitle: string | null;
  status: string;
  updatedAt: number | null;
  sourceEntityType: "knowledge_doc" | "explore_plan" | "task_report" | "ticket" | "media" | "work_item";
  sourceEntityId: string;
  openTarget: TaskArtifactOpenTarget;
  thumbnailUrl?: string | null;
  mediaItems?: TaskArtifactMediaItem[];
  fileStats?: TaskArtifactFileStats | null;
  discipline?: string | null;
}

export interface TaskArtifactGroup {
  kind: TaskArtifactKind;
  label: string;
  items: TaskArtifactItem[];
  count: number;
}

export interface TaskSubtaskNode {
  id: string;
  kind: "work_item" | "ticket";
  code: string;
  title: string;
  discipline: string;
  status: string;
  ticketStatus?: string | null;
  progress: number;
  assigneeName: string | null;
  assigneeAvatarUrl?: string | null;
  outputCount: number;
  openTarget: TaskArtifactOpenTarget;
  children?: TaskSubtaskNode[];
}

export type AcceptanceGateStatus = "pass" | "warn" | "fail" | "pending";

export interface AcceptanceGateLamp {
  key: string;
  label: string;
  status: AcceptanceGateStatus;
  evidenceSummary: string;
  targetArtifactId?: string | null;
}

export interface ConsolidatedReferenceCard {
  artifactId: string;
  kind: TaskArtifactKind;
  title: string;
  statusLabel: string;
  oneLineMetrics: string;
  openTarget: TaskArtifactOpenTarget;
}

export interface ConsolidatedAcceptanceSummary {
  verdictStatus: AcceptanceGateStatus;
  verdictHeadline: string;
  gateLamps: AcceptanceGateLamp[];
  referenceCards: ConsolidatedReferenceCard[];
  totalChangedFiles: number;
  additions: number;
  deletions: number;
  canShowSummary: boolean;
}

export const TASK_ARCHETYPE_LABELS: Readonly<Record<TaskArchetype, string>> = {
  discovery: "探索决策型",
  epic: "综合大需求",
  implementation: "专项实施型",
  lightweight: "轻量单点型",
};

export interface TaskStageTrackNode {
  key: string;
  label: string;
  state: "done" | "current" | "upcoming";
}

export interface TaskStageTrack {
  archetype: TaskArchetype;
  label: string;
  currentIndex: number;
  nodes: TaskStageTrackNode[];
}

export type TaskProcessRecordKind =
  | "summary"
  | "explore_plan"
  | "task_report"
  | "ticket"
  | "external_url";

export interface TaskProcessRecord {
  id: string;
  kind: TaskProcessRecordKind;
  kindLabel: string;
  title: string;
  subtitle: string | null;
  status: string;
  updatedAt: number | null;
  staysInTask: true;
  openTarget: TaskArtifactOpenTarget;
  fileStats?: TaskArtifactFileStats | null;
  mediaItems?: TaskArtifactMediaItem[];
}

export interface TaskDetailViewModel {
  isLightweightTask: boolean;
  artifactGroups: TaskArtifactGroup[];
  allArtifacts: TaskArtifactItem[];
  subtasks: TaskSubtaskNode[];
  consolidatedSummary: ConsolidatedAcceptanceSummary | null;
  dedupedChangedFilesCount: number;
  totalAdditions: number;
  totalDeletions: number;
  dedupedEvents: WorkItemEvent[];
  taskArchetype: TaskArchetype;
  stageTrack: TaskStageTrack;
  effectiveProgress: number;
  decisions: TaskDecisionRecord[];
  publishedDocs: TaskPublishedDocLink[];
  processRecords: TaskProcessRecord[];
  reportMediaItems?: TaskArtifactMediaItem[];
}

export interface BuildTaskArtifactViewModelInput {
  projectId: string;
  detail: WorkItemDetail;
  /** 可选兜底：老测试/调用方尚未提供 detail.childWorkItems 时可从列表推导 */
  fallbackChildWorkItems?: ReadonlyArray<WorkItem>;
  /** 可选兜底：前端已拉取的额外 Diff 摘要 */
  extraDiffSummaries?: ReadonlyArray<TaskReportDiffFilesResponse>;
  /** 媒体路径转可访问 URL 函数（缺省原样返回） */
  resolveMediaUrl?: (rawPath: string) => string;
  /** 成员显示名解析函数 */
  resolveMemberName?: (memberId: string | null | undefined, fallback?: string | null) => string | null;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const MODEL_3D_EXT_RE = /\.(glb|gltf|fbx|obj|blend|prefab)$/i;
const VIDEO_AUDIO_EXT_RE = /\.(mp4|webm|mov|wav|mp3|ogg)$/i;

const RAW_PROMPT_LINE_RE =
  /^\s*(?:MANDATE_RAW::|system_dispatch(?:_v\d+)?\s*:|ROLE=|TASK=|CONSTRAINTS=|OUTPUT_FORMAT=)/i;

const PROMPT_HEADER_TAG_RE =
  /(?:【(?:制作人原话|制作人补充原话|总控调度理解|总控调度备注|系统指令)】|\[探索方案\s+[^\]]*展开工单[^\]]*\])\s*/g;

const ROOT_CANONICAL_DOC_FILES = new Set([
  "readme.md",
  "agents.md",
  "design.md",
  "project_overview.md",
]);

function normalizePathKey(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}

export function normalizeDocPathKey(rawPath: string): string {
  return normalizePathKey(rawPath);
}

/**
 * 判定路径是否属于项目文档域的正式沉淀文档（排除过程报告、附件、外链与越界路径）。
 */
export function isFormalPublishedDocPath(rawPath: string): boolean {
  const cleaned = rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!cleaned) return false;
  if (/^https?:\/\//i.test(cleaned)) return false;
  if (cleaned.startsWith("/api/") || cleaned.startsWith("api/")) return false;
  if (cleaned.includes("..")) return false;
  const pathNoQuery = cleaned.split("?")[0] ?? cleaned;
  if (IMAGE_EXT_RE.test(pathNoQuery) || VIDEO_AUDIO_EXT_RE.test(pathNoQuery)) {
    return false;
  }
  const lower = pathNoQuery.toLowerCase();
  if (ROOT_CANONICAL_DOC_FILES.has(lower)) return true;
  if (!lower.startsWith("docs/")) return false;
  if (
    lower.startsWith("docs/reports/") ||
    lower.startsWith("docs/task-reports/") ||
    lower.startsWith("docs/process/") ||
    lower.startsWith("docs/qa/screenshots/") ||
    lower.startsWith("docs/screenshots/")
  ) {
    return false;
  }
  return true;
}

export function classifyPublishedDocCategory(
  docPath: string,
  fallback?: string | null,
): "design" | "tech" | "art" | "qa" | "general" {
  const fb = (fallback ?? "").trim().toLowerCase();
  if (fb === "design" || fb === "tech" || fb === "art" || fb === "qa" || fb === "general") {
    return fb;
  }
  if (fb === "architecture" || fb === "standards") return "tech";
  const lower = normalizePathKey(docPath);
  if (lower.startsWith("docs/design/") || lower.includes("/design/") || /(?:^|\/)gdd|design\.md$/i.test(lower)) {
    return "design";
  }
  if (lower.startsWith("docs/art/") || lower.includes("/art/")) {
    return "art";
  }
  if (lower.startsWith("docs/qa/") || lower.includes("/qa/")) {
    return "qa";
  }
  if (lower.startsWith("docs/tech/") || lower.includes("/tech/")) {
    return "tech";
  }
  return "general";
}

export function inferPublishedDocRole(
  docPath: string,
  category?: string | null,
  explicitRole?: string | null,
): TaskPublishedDocRole {
  const exp = (explicitRole ?? "").trim().toLowerCase();
  if (
    exp === "gdd" ||
    exp === "tech_spec" ||
    exp === "art_spec" ||
    exp === "qa_report" ||
    exp === "conclusion" ||
    exp === "reference"
  ) {
    return exp;
  }
  const lower = normalizePathKey(docPath);
  if (lower.includes("decision-") || lower.includes("conclusion") || lower.includes("direction")) {
    return "conclusion";
  }
  const cat = classifyPublishedDocCategory(docPath, category);
  if (cat === "design") return "gdd";
  if (cat === "tech") return "tech_spec";
  if (cat === "art") return "art_spec";
  if (cat === "qa") return "qa_report";
  return "reference";
}

export interface InferTaskArchetypeInput {
  explicitArchetype?: TaskArchetype | null;
  itemType?: string | null;
  subtaskCount?: number;
  ticketCount?: number;
  decisionCount?: number;
  publishedDocCount?: number;
  explorePlanCount?: number;
  distinctDisciplineCount?: number;
}

export function inferTaskArchetype(input: InferTaskArchetypeInput): TaskArchetype {
  if (input.explicitArchetype) return input.explicitArchetype;
  const itemType = (input.itemType ?? "").trim().toLowerCase();
  const subtasks = Math.max(0, input.subtaskCount ?? 0);
  const tickets = Math.max(0, input.ticketCount ?? 0);
  const decisions = Math.max(0, input.decisionCount ?? 0);
  const docs = Math.max(0, input.publishedDocCount ?? 0);
  const plans = Math.max(0, input.explorePlanCount ?? 0);
  const disciplines = Math.max(0, input.distinctDisciplineCount ?? 0);

  if (
    itemType === "decision" ||
    (decisions > 0 && subtasks === 0 && tickets === 0 && itemType !== "epic") ||
    (plans > 0 && subtasks === 0 && tickets === 0 && itemType !== "epic")
  ) {
    return "discovery";
  }
  if (
    itemType === "epic" ||
    itemType === "milestone" ||
    (subtasks >= 2 && (docs >= 2 || disciplines >= 2)) ||
    docs >= 3
  ) {
    return "epic";
  }
  if (
    subtasks > 0 ||
    tickets >= 2 ||
    decisions > 0 ||
    docs >= 1 ||
    plans > 0 ||
    itemType === "feature"
  ) {
    return "implementation";
  }
  return "lightweight";
}

export function buildTaskStageTrack(input: {
  archetype: TaskArchetype;
  status?: string | null;
  lifecycleStage?: TaskLifecycleStage | string | null;
  decisionCount?: number;
  decidedCount?: number;
  publishedDocCount?: number;
  subtaskCount?: number;
}): TaskStageTrack {
  const { archetype } = input;
  const label = TASK_ARCHETYPE_LABELS[archetype];
  if (archetype === "lightweight") {
    return { archetype, label, currentIndex: 0, nodes: [] };
  }

  const stageLabels: ReadonlyArray<string> =
    archetype === "discovery"
      ? ["问题定义", "方案讨论与对比", "拍板定案", "沉淀结论文档"]
      : archetype === "epic"
        ? ["讨论立项", "方案设计", "拆解实施", "验收交付"]
        : ["方案确认", "编码实施", "门禁回归"];

  const status = (input.status ?? "").trim().toLowerCase();
  const stage = (input.lifecycleStage ?? "").trim().toLowerCase();
  const isDone = status === "done" || status === "completed" || stage === "completed";
  let currentIndex = 0;

  if (isDone) {
    currentIndex = stageLabels.length - 1;
  } else if (archetype === "discovery") {
    if ((input.publishedDocCount ?? 0) > 0) currentIndex = 3;
    else if ((input.decidedCount ?? 0) > 0) currentIndex = 2;
    else if ((input.decisionCount ?? 0) > 0 || status === "in_progress" || status === "discussing" || stage === "planning") currentIndex = 1;
    else currentIndex = 0;
  } else if (archetype === "epic") {
    if (stage === "reviewing" || status === "in_review") currentIndex = 3;
    else if (stage === "executing" || status === "in_progress" || (input.subtaskCount ?? 0) > 0) currentIndex = 2;
    else if (stage === "planning" || (input.publishedDocCount ?? 0) > 0) currentIndex = 1;
    else currentIndex = 0;
  } else {
    if (stage === "reviewing" || status === "in_review") currentIndex = 2;
    else if (stage === "executing" || status === "in_progress" || (input.subtaskCount ?? 0) > 0) currentIndex = 1;
    else currentIndex = 0;
  }

  return {
    archetype,
    label,
    currentIndex,
    nodes: stageLabels.map((nodeLabel, idx) => ({
      key: `${archetype}-${idx}`,
      label: nodeLabel,
      state: isDone || idx < currentIndex ? "done" : idx === currentIndex ? "current" : "upcoming",
    })),
  };
}

export interface ComputeEffectiveTaskProgressInput {
  status?: string | null;
  lifecycleStage?: TaskLifecycleStage | string | null;
  progressPct?: number | null;
  totalSubtasks?: number;
  doneSubtasks?: number;
  totalTickets?: number;
  doneTickets?: number;
  checklistTotal?: number;
  checklistDone?: number;
  totalDecisions?: number;
  decidedCount?: number;
}

function clampProgressPct(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * 统一动态任务真实进度计算纯函数（0..100）。
 * 优先使用真实子任务/关联工单比例，其次检查清单/关键决策比例，再回退显式 progressPct。
 */
export function computeEffectiveTaskProgress(
  input: ComputeEffectiveTaskProgressInput,
): number {
  const status = (input.status ?? "").trim().toLowerCase();
  const stage = (input.lifecycleStage ?? "").trim().toLowerCase();

  if (status === "done" || status === "completed" || status === "merged") {
    return 100;
  }
  if (status === "canceled" || status === "cancelled" || status === "stopped") {
    return 0;
  }

  const explicit = clampProgressPct(input.progressPct);
  const subTotal = Math.max(0, input.totalSubtasks ?? 0) + Math.max(0, input.totalTickets ?? 0);
  const subDone = Math.max(0, input.doneSubtasks ?? 0) + Math.max(0, input.doneTickets ?? 0);
  const clTotal = Math.max(0, input.checklistTotal ?? 0);
  const clDone = Math.max(0, input.checklistDone ?? 0);
  const decTotal = Math.max(0, input.totalDecisions ?? 0);
  const decDone = Math.max(0, input.decidedCount ?? 0);

  if (status === "reviewing" || status === "in_review" || stage === "reviewing") {
    if (subTotal > 0) return clampProgressPct((subDone / subTotal) * 100);
    if (clTotal > 0) return clampProgressPct((clDone / clTotal) * 100);
    return explicit > 0 ? explicit : 90;
  }

  if (
    status === "in_progress" ||
    status === "discussing" ||
    status === "running" ||
    status === "starting" ||
    status === "executing" ||
    status === "needs_you" ||
    status === "blocked" ||
    status === "waiting"
  ) {
    if (subTotal > 0) {
      const ratio = clampProgressPct((subDone / subTotal) * 100);
      return ratio === 0 && explicit > 0 ? explicit : ratio;
    }
    if (clTotal > 0) {
      const ratio = clampProgressPct((clDone / clTotal) * 100);
      return ratio === 0 && explicit > 0 ? explicit : ratio;
    }
    if (decTotal > 0) {
      const ratio = clampProgressPct((decDone / decTotal) * 100);
      return ratio === 0 && explicit > 0 ? explicit : ratio;
    }
    return explicit;
  }

  // planned / backlog / todo
  if (subTotal > 0 && subDone > 0) {
    return clampProgressPct((subDone / subTotal) * 100);
  }
  if (clTotal > 0 && clDone > 0) {
    return clampProgressPct((clDone / clTotal) * 100);
  }
  return explicit;
}

function basenameOfPath(raw: string): string {
  const clean = raw.trim().replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function isVisualOrArtPath(rawPath: string, kindHint?: string | null): boolean {
  const k = (kindHint ?? "").toLowerCase();
  if (k === "image" || k === "video" || k === "audio" || k === "art" || k === "3d") {
    return true;
  }
  const clean = rawPath.trim().split("?")[0] ?? "";
  return (
    IMAGE_EXT_RE.test(clean) ||
    MODEL_3D_EXT_RE.test(clean) ||
    VIDEO_AUDIO_EXT_RE.test(clean) ||
    /(^|\/)(?:assets\/art|art|sprites|vfx|textures|models|renders)\//i.test(clean)
  );
}

function isImagePath(rawPath: string, kindHint?: string | null): boolean {
  if ((kindHint ?? "").toLowerCase() === "image") return true;
  const clean = rawPath.trim().split("?")[0] ?? "";
  return IMAGE_EXT_RE.test(clean);
}

function classifyDocKind(doc: WorkItemLinkedArtifactDoc): TaskArtifactKind | null {
  const p = doc.path.trim().replace(/\\/g, "/").toLowerCase();
  const cat = (doc.category ?? "").toLowerCase();
  if (isVisualOrArtPath(p, doc.kind) || cat === "art") return "art_asset";
  if (
    cat === "design" ||
    p.includes("/design/") ||
    p.startsWith("docs/design/") ||
    /(?:gdd|design\.md|策划案|设计案)/i.test(`${doc.title ?? ""} ${p}`)
  ) {
    return "gdd";
  }
  if (
    cat === "qa" ||
    p.includes("/qa/") ||
    p.startsWith("docs/qa/") ||
    /(?:blind-review|盲审|验收报告)/i.test(`${doc.title ?? ""} ${p}`)
  ) {
    return "qa_report";
  }
  if (
    cat === "architecture" ||
    cat === "tech" ||
    cat === "standards" ||
    p.includes("/tech/") ||
    p.startsWith("docs/tech/") ||
    /(?:architecture|tech-spec|技术方案|架构)/i.test(`${doc.title ?? ""} ${p}`)
  ) {
    return "tech_spec";
  }
  return null;
}

/**
 * 清理产出摘要中的内部调度提示词前缀与原话标签，防止原始 specMd 泄漏到界面。
 */
export function sanitizeTaskArtifactSummary(raw: string | null | undefined): string {
  if (!raw) return "";
  const keptLines = raw
    .split(/\r?\n/)
    .filter((line) => !RAW_PROMPT_LINE_RE.test(line))
    .map((line) => line.replace(PROMPT_HEADER_TAG_RE, "").trim())
    .filter(Boolean);
  return keptLines.join(" ").replace(/\s+/g, " ").trim().slice(0, 220);
}

function resolveDisciplineLabel(input: {
  itemType?: string | null;
  roleLabel?: string | null;
  title?: string | null;
}): string {
  const role = (input.roleLabel ?? "").trim();
  if (role) return role;
  switch ((input.itemType ?? "").toLowerCase()) {
    case "design":
      return "策划";
    case "art":
      return "美术";
    case "qa":
      return "QA";
    case "bug":
      return "缺陷";
    case "ops":
      return "运维";
    case "epic":
      return "史诗";
    case "feature":
      return "特性";
    case "subtask":
      return "子任务";
    default:
      return "研发";
  }
}

export function formatStatusLabelShort(status: string): string {
  const s = status.trim().toLowerCase();
  if (s === "ready") return "已就绪";
  if (s === "expanded") return "已展开";
  if (s === "planned" || s === "backlog" || s === "todo") return "计划中";
  if (s === "done" || s === "merged" || s === "passed" || s === "pass" || s === "saved") {
    return "已完成";
  }
  if (s === "conditional_pass") return "有条件通过";
  if (s === "fail" || s === "failed" || s === "blocked") return "未通过";
  if (s === "in_progress" || s === "running" || s === "starting") return "进行中";
  if (s === "in_review" || s === "reviewing" || s === "ready_to_merge" || s === "merging") {
    return "待审阅";
  }
  if (s === "needs_you") return "待确认";
  if (s === "waiting_deps" || s === "waiting_dependencies") return "等待前置";
  if (s === "waiting_schedule" || s === "queued") return "排队中";
  if (s === "waiting_executor") return "等待执行";
  if (s === "waiting" || s === "waiting_auth_recovery") return "等待中";
  if (s === "canceled" || s === "cancelled" || s === "stopped") return "已取消";
  return status || "待办";
}

function isTerminalDoneStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toLowerCase();
  return s === "done" || s === "merged" || s === "passed" || s === "pass" || s === "canceled";
}

function dedupeEventsList(events: ReadonlyArray<WorkItemEvent>): WorkItemEvent[] {
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const out: WorkItemEvent[] = [];
  for (const ev of events) {
    if (seenIds.has(ev.id)) continue;
    const sig = `${ev.kind}|${ev.actorMemberId ?? ev.actorUserId ?? ""}|${ev.createdAt}|${(ev.bodyMd ?? "").trim()}`;
    if (seenSignatures.has(sig)) continue;
    seenIds.add(ev.id);
    seenSignatures.add(sig);
    out.push(ev);
  }
  return out;
}

function computeDedupedDiffStats(
  detail: WorkItemDetail,
  extraDiffSummaries: ReadonlyArray<TaskReportDiffFilesResponse> = [],
): {
  fileCount: number;
  additions: number;
  deletions: number;
  byTaskId: Map<string, TaskArtifactFileStats>;
} {
  const fileMap = new Map<string, { additions: number; deletions: number }>();
  const byTaskId = new Map<string, TaskArtifactFileStats>();

  const allManifests = [
    ...(detail.diffSummaries ?? []),
    ...extraDiffSummaries,
  ];
  const seenManifestTask = new Set<string>();

  for (const manifest of allManifests) {
    if (!manifest || seenManifestTask.has(manifest.taskId)) continue;
    seenManifestTask.add(manifest.taskId);
    let taskAdd = 0;
    let taskDel = 0;
    const taskFiles = new Set<string>();
    for (const f of manifest.files ?? []) {
      const key = normalizePathKey(f.path);
      if (!key) continue;
      taskFiles.add(key);
      taskAdd += f.additions ?? 0;
      taskDel += f.deletions ?? 0;
      const prev = fileMap.get(key);
      if (!prev || (f.additions ?? 0) + (f.deletions ?? 0) > prev.additions + prev.deletions) {
        fileMap.set(key, {
          additions: f.additions ?? 0,
          deletions: f.deletions ?? 0,
        });
      }
    }
    byTaskId.set(manifest.taskId, {
      files: taskFiles.size,
      additions: manifest.totals?.additions ?? taskAdd,
      deletions: manifest.totals?.deletions ?? taskDel,
    });
  }

  for (const rep of detail.linkedReports ?? []) {
    const repFiles = rep.changedFiles ?? [];
    for (const fp of repFiles) {
      const key = normalizePathKey(fp);
      if (!key || fileMap.has(key)) continue;
      fileMap.set(key, { additions: 0, deletions: 0 });
    }
    if (!byTaskId.has(rep.taskId) && repFiles.length > 0) {
      byTaskId.set(rep.taskId, {
        files: new Set(repFiles.map(normalizePathKey).filter(Boolean)).size,
        additions: 0,
        deletions: 0,
      });
    }
  }

  let additions = 0;
  let deletions = 0;
  for (const stats of fileMap.values()) {
    additions += stats.additions;
    deletions += stats.deletions;
  }

  return {
    fileCount: fileMap.size,
    additions,
    deletions,
    byTaskId,
  };
}

function extractAvatarUrl(avatar: Record<string, unknown> | null | undefined): string | null {
  if (!avatar) return null;
  const raw = avatar.customUrl ?? avatar.avatarUrl;
  return typeof raw === "string" && raw.trim().length > 0 ? raw : null;
}

function buildSubtasks(
  projectId: string,
  detail: WorkItemDetail,
  fallbackChildWorkItems: ReadonlyArray<WorkItem>,
  resolveMemberName?: BuildTaskArtifactViewModelInput["resolveMemberName"],
): TaskSubtaskNode[] {
  const nodes: TaskSubtaskNode[] = [];
  const childItemsRaw =
    detail.childWorkItems && detail.childWorkItems.length > 0
      ? detail.childWorkItems
      : fallbackChildWorkItems.filter(
          (w) => w.parentItemId === detail.item.id && w.id !== detail.item.id && w.archivedAt == null,
        );

  const seenChildIds = new Set<string>();
  for (const child of childItemsRaw) {
    if (!child || child.id === detail.item.id || seenChildIds.has(child.id)) continue;
    seenChildIds.add(child.id);
    nodes.push({
      id: child.id,
      kind: "work_item",
      code: child.number ? `WI-${child.number}` : child.id.slice(0, 8),
      title: child.title,
      discipline: resolveDisciplineLabel({ itemType: child.itemType }),
      status: child.status,
      progress: child.progressPct ?? (isTerminalDoneStatus(child.status) ? 100 : 0),
      assigneeName:
        resolveMemberName?.(child.assigneeMemberId, child.assignee?.displayName) ??
        child.assignee?.displayName ??
        null,
      assigneeAvatarUrl: extractAvatarUrl(child.assignee?.avatar),
      outputCount: (child.reportCount ?? 0) + (child.childCount ?? 0),
      openTarget: {
        kind: "work_item",
        projectId,
        itemId: child.id,
        title: child.title,
      },
    });
  }

  const seenTicketIds = new Set<string>();
  const tickets: WorkItemLinkedTicketSummary[] = detail.linkedTickets ?? [];
  for (const t of tickets) {
    if (!t || seenTicketIds.has(t.id)) continue;
    seenTicketIds.add(t.id);
    const done = isTerminalDoneStatus(t.ticketStatus ?? t.status);
    nodes.push({
      id: t.id,
      kind: "ticket",
      code: t.id.length > 10 ? t.id.slice(0, 10) : t.id,
      title: t.title,
      discipline: resolveDisciplineLabel({ roleLabel: t.roleLabel }),
      status: t.status,
      ticketStatus: t.ticketStatus ?? null,
      progress: done ? 100 : t.status === "running" || t.status === "starting" ? 50 : 0,
      assigneeName: t.initiator?.displayName ?? null,
      assigneeAvatarUrl: extractAvatarUrl(t.initiator?.avatar),
      outputCount: t.hasReport ? 1 : 0,
      openTarget: {
        kind: "worker_session",
        projectId,
        jobId: t.id,
        title: t.title,
      },
    });
  }

  return nodes;
}

/**
 * 从 WorkItemDetail 构建统一、无重复、按任务真实产出动态挂载的视图模型。
 */
export function buildTaskArtifactViewModel(
  input: BuildTaskArtifactViewModelInput,
): TaskDetailViewModel {
  const { projectId, detail, resolveMediaUrl, resolveMemberName } = input;
  const toMediaSrc = (raw: string) => (resolveMediaUrl ? resolveMediaUrl(raw) : raw);
  const diffStats = computeDedupedDiffStats(detail, input.extraDiffSummaries);
  const dedupedEvents = dedupeEventsList(detail.events ?? []);
  const subtasks = buildSubtasks(
    projectId,
    detail,
    input.fallbackChildWorkItems ?? [],
    resolveMemberName,
  );

  const buckets: Record<TaskArtifactKind, TaskArtifactItem[]> = {
    gdd: [],
    tech_spec: [],
    art_asset: [],
    qa_report: [],
    session_log: [],
    summary_report: [],
  };

  const seenDocPaths = new Set<string>();
  const seenMediaPaths = new Set<string>();
  const seenPlanIds = new Set<string>();
  const seenReportIds = new Set<string>();
  const artGalleryItems: TaskArtifactMediaItem[] = [];
  const reportMediaItems: TaskArtifactMediaItem[] = [];
  const seenReportMediaKeys = new Set<string>();
  const reportMediaByTaskId = new Map<string, TaskArtifactMediaItem[]>();

  const registerReportMedia = (taskId: string, item: TaskArtifactMediaItem) => {
    const key = normalizePathKey(item.sourcePath || item.src);
    if (!key) return;
    const perReport = reportMediaByTaskId.get(taskId) ?? [];
    if (!perReport.some((m) => normalizePathKey(m.sourcePath || m.src) === key)) {
      perReport.push(item);
      reportMediaByTaskId.set(taskId, perReport);
    }
    if (!seenReportMediaKeys.has(key)) {
      seenReportMediaKeys.add(key);
      reportMediaItems.push(item);
    }
  };

  const registerMediaDoc = (doc: WorkItemLinkedArtifactDoc) => {
    const key = normalizePathKey(doc.path);
    if (!key || seenMediaPaths.has(key)) return;
    seenMediaPaths.add(key);
    const src = doc.rawUrl ? doc.rawUrl : toMediaSrc(doc.path);
    if (isImagePath(doc.path, doc.kind)) {
      artGalleryItems.push({
        id: `media:${key}`,
        src,
        alt: doc.title || basenameOfPath(doc.path),
        title: doc.title || basenameOfPath(doc.path),
        sourcePath: doc.path,
        sourceLabel: doc.sourceLabel ?? "美术产出",
      });
    }
    buckets.art_asset.push({
      id: `art:${key}`,
      kind: "art_asset",
      title: doc.title || basenameOfPath(doc.path),
      subtitle: doc.sourceLabel || basenameOfPath(doc.path),
      status: "done",
      updatedAt: doc.updatedAt ?? null,
      sourceEntityType: "media",
      sourceEntityId: doc.path,
      thumbnailUrl: isImagePath(doc.path, doc.kind) ? src : null,
      openTarget: isImagePath(doc.path, doc.kind)
        ? {
            kind: "image_viewer",
            src,
            title: doc.title || basenameOfPath(doc.path),
            sourcePath: doc.path,
            sourceLabel: doc.sourceLabel ?? "美术产出",
            gallery: artGalleryItems,
          }
        : {
            kind: "knowledge_doc",
            projectId,
            path: doc.path,
            title: doc.title || basenameOfPath(doc.path),
          },
      discipline: "美术",
    });
  };

  const registerDoc = (doc: WorkItemLinkedArtifactDoc) => {
    const kind = classifyDocKind(doc);
    if (!kind) return;
    if (kind === "art_asset") {
      registerMediaDoc(doc);
      return;
    }
    const key = normalizePathKey(doc.path);
    if (!key || seenDocPaths.has(key)) return;
    seenDocPaths.add(key);
    buckets[kind].push({
      id: `${kind}:${key}`,
      kind,
      title: doc.title || basenameOfPath(doc.path),
      subtitle: doc.path,
      status: "ready",
      updatedAt: doc.updatedAt ?? null,
      sourceEntityType: "knowledge_doc",
      sourceEntityId: doc.path,
      openTarget: {
        kind: "knowledge_doc",
        projectId,
        path: doc.path,
        title: doc.title || basenameOfPath(doc.path),
      },
      discipline: kind === "gdd" ? "策划" : kind === "qa_report" ? "QA" : "技术",
    });
  };

  // 1. Real ExplorePlans -> tech_spec (never synthesize from descriptionMd!)
  for (const plan of detail.linkedExplorePlans ?? []) {
    if (!plan || seenPlanIds.has(plan.id)) continue;
    seenPlanIds.add(plan.id);
    const cleanedSummary = sanitizeTaskArtifactSummary(plan.summary);
    buckets.tech_spec.push({
      id: `plan:${plan.id}`,
      kind: "tech_spec",
      title: plan.title,
      subtitle: cleanedSummary || null,
      status: plan.status,
      updatedAt: plan.updatedAt ?? plan.createdAt ?? null,
      sourceEntityType: "explore_plan",
      sourceEntityId: plan.id,
      openTarget: {
        kind: "creative_plan",
        projectId,
        planId: plan.id,
        title: plan.title,
      },
      discipline: "技术",
    });
  }

  // 2. Explicit linkedDocs & artifact links (never synthesize)
  for (const doc of detail.linkedDocs ?? []) {
    if (doc?.path) registerDoc(doc);
  }
  for (const link of detail.links ?? []) {
    if (link.kind === "artifact" && link.ref.trim()) {
      const meta = (link.meta ?? {}) as Record<string, unknown>;
      registerDoc({
        path: link.ref,
        title: typeof meta.title === "string" ? meta.title : undefined,
        category: typeof meta.category === "string" ? meta.category : null,
        kind: typeof meta.kind === "string" ? meta.kind : null,
        updatedAt: link.createdAt,
      });
    } else if (link.kind === "url" && /^https?:\/\//i.test(link.ref.trim())) {
      const meta = (link.meta ?? {}) as Record<string, unknown>;
      const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : link.ref;
      buckets.session_log.push({
        id: `url:${link.id}`,
        kind: "session_log",
        title,
        subtitle: link.ref,
        status: "done",
        updatedAt: link.createdAt,
        sourceEntityType: "work_item",
        sourceEntityId: link.id,
        openTarget: { kind: "external_url", url: link.ref, title },
      });
    }
  }

  // 3. Linked reports -> promote wiki docs, art media & asset specs even on non-art reports
  for (const rep of detail.linkedReports ?? []) {
    if (!rep || seenReportIds.has(rep.taskId)) continue;
    seenReportIds.add(rep.taskId);

    for (const wd of rep.wikiDocsUpdated ?? []) {
      registerDoc({
        path: wd.path,
        title: wd.title,
        sourceTaskId: rep.taskId,
        sourceLabel: rep.title,
        updatedAt: rep.updatedAt,
      });
    }
    for (const pa of rep.processArtifacts ?? []) {
      if (isVisualOrArtPath(pa.path, pa.kind)) {
        const mediaSrc = pa.rawUrl ? pa.rawUrl : toMediaSrc(pa.path);
        if (isImagePath(pa.path, pa.kind) || /^\/api\/projects\/.+\/task-reports\/.+\/media\//i.test(mediaSrc)) {
          registerReportMedia(rep.taskId, {
            id: `report-media:${rep.taskId}:${normalizePathKey(pa.path)}`,
            src: mediaSrc,
            alt: pa.title || basenameOfPath(pa.path),
            title: pa.title || basenameOfPath(pa.path),
            sourcePath: pa.path,
            sourceLabel: pa.sourceLabel ?? rep.title,
          });
        }
        registerMediaDoc({
          ...pa,
          sourceTaskId: pa.sourceTaskId ?? rep.taskId,
          sourceLabel: pa.sourceLabel ?? rep.title,
          updatedAt: pa.updatedAt ?? rep.updatedAt,
        });
      }
    }
    for (const showcasePath of rep.visualShowcasePaths ?? []) {
      const trimmedShowcase = typeof showcasePath === "string" ? showcasePath.trim() : "";
      if (!trimmedShowcase) continue;
      const isMediaApi = /^\/api\/projects\/.+\/task-reports\/.+\/media\//i.test(trimmedShowcase);
      const mediaSrc = isMediaApi ? trimmedShowcase : toMediaSrc(trimmedShowcase);
      const decodedName = (() => {
        try {
          return decodeURIComponent(basenameOfPath(trimmedShowcase.split("?")[0] ?? trimmedShowcase));
        } catch {
          return basenameOfPath(trimmedShowcase);
        }
      })();
      if (isImagePath(trimmedShowcase) || isMediaApi) {
        registerReportMedia(rep.taskId, {
          id: `report-showcase:${rep.taskId}:${normalizePathKey(trimmedShowcase)}`,
          src: mediaSrc,
          alt: decodedName,
          title: decodedName,
          sourcePath: trimmedShowcase,
          sourceLabel: rep.title,
        });
        registerMediaDoc({
          path: trimmedShowcase,
          title: decodedName,
          kind: "image",
          ...(isMediaApi ? { rawUrl: trimmedShowcase } : {}),
          sourceTaskId: rep.taskId,
          sourceLabel: rep.title,
          updatedAt: rep.updatedAt,
        });
      }
    }
    for (const spec of rep.artAssetSpecs ?? []) {
      if (spec.path && isVisualOrArtPath(spec.path, spec.assetType)) {
        registerMediaDoc({
          path: spec.path,
          title: spec.name,
          kind: spec.assetType ?? "art",
          sourceTaskId: rep.taskId,
          sourceLabel: spec.specs ?? rep.title,
          updatedAt: rep.updatedAt,
        });
      }
    }

    const rType = (rep.reportType ?? "").toLowerCase();
    const isQa = rType === "qa_verification" || Boolean(rep.qaVerdict);
    const isArt = rType === "art_asset" && (rep.artAssetSpecs?.length ?? 0) === 0 && (rep.processArtifacts?.length ?? 0) === 0;
    const isGdd = rType === "game_design";
    const targetKind: TaskArtifactKind = isQa
      ? "qa_report"
      : isArt
        ? "art_asset"
        : isGdd
          ? "gdd"
          : "session_log";

    const cleanSummary = sanitizeTaskArtifactSummary(rep.executiveSummary);
    const stats = diffStats.byTaskId.get(rep.taskId) ?? null;
    buckets[targetKind].push({
      id: `report:${rep.taskId}`,
      kind: targetKind,
      title: rep.title,
      subtitle: cleanSummary || null,
      status: rep.qaVerdict || rep.gateStatus || rep.status || "done",
      updatedAt: rep.updatedAt ?? rep.createdAt ?? null,
      sourceEntityType: "task_report",
      sourceEntityId: rep.taskId,
      openTarget: {
        kind: "task_report",
        projectId,
        taskId: rep.taskId,
        title: rep.title,
      },
      fileStats: stats,
      discipline: resolveDisciplineLabel({ roleLabel: rep.roleLabel }),
    });
  }

  // 4. Tickets without a linked report still surface concisely as session entries
  for (const t of detail.linkedTickets ?? []) {
    if (!t || seenReportIds.has(t.id)) continue;
    buckets.session_log.push({
      id: `ticket:${t.id}`,
      kind: "session_log",
      title: t.title,
      subtitle: t.roleLabel ? `${t.roleLabel} · ${formatStatusLabelShort(t.ticketStatus ?? t.status)}` : formatStatusLabelShort(t.ticketStatus ?? t.status),
      status: t.ticketStatus ?? t.status,
      updatedAt: t.updatedAt ?? null,
      sourceEntityType: "ticket",
      sourceEntityId: t.id,
      openTarget: {
        kind: "worker_session",
        projectId,
        jobId: t.id,
        title: t.title,
      },
      fileStats: diffStats.byTaskId.get(t.id) ?? null,
      discipline: resolveDisciplineLabel({ roleLabel: t.roleLabel }),
    });
  }

  // Attach complete gallery snapshot to every image_viewer item
  if (artGalleryItems.length > 0) {
    for (const item of buckets.art_asset) {
      if (item.openTarget.kind === "image_viewer") {
        item.mediaItems = artGalleryItems;
        item.openTarget = { ...item.openTarget, gallery: artGalleryItems };
      }
    }
  }

  const hasRichStructure =
    buckets.gdd.length > 0 ||
    buckets.tech_spec.length > 0 ||
    buckets.art_asset.length > 0 ||
    buckets.qa_report.length > 0 ||
    subtasks.filter((s) => s.kind === "work_item").length > 0 ||
    (detail.linkedReports?.length ?? 0) >= 2 ||
    (detail.linkedTickets?.length ?? 0) >= 2;

  const isLightweightTask = !hasRichStructure;

  const artifactGroups: TaskArtifactGroup[] = [];
  for (const kind of TASK_ARTIFACT_GROUP_ORDER) {
    if (kind === "summary_report") continue;
    const items = buckets[kind];
    if (items.length === 0) continue;
    artifactGroups.push({
      kind,
      label: TASK_ARTIFACT_GROUP_LABELS[kind],
      items,
      count: items.length,
    });
  }

  const allArtifacts = artifactGroups.flatMap((g) => g.items);

  // Build pure reference-based consolidated acceptance summary ONLY for complex / multi-output tasks
  let consolidatedSummary: ConsolidatedAcceptanceSummary | null = null;
  if (!isLightweightTask && allArtifacts.length > 0) {
    const gateLamps: AcceptanceGateLamp[] = [];

    if (buckets.gdd.length > 0) {
      gateLamps.push({
        key: "gdd",
        label: "策划目标",
        status: "pass",
        evidenceSummary: `${buckets.gdd.length} 份策划文档已关联`,
        targetArtifactId: buckets.gdd[0]!.id,
      });
    }

    if (subtasks.length > 0) {
      const doneCnt = subtasks.filter((s) => isTerminalDoneStatus(s.ticketStatus ?? s.status)).length;
      const hasFailed = subtasks.some((s) =>
        ["failed", "blocked"].includes((s.ticketStatus ?? s.status).toLowerCase()),
      );
      gateLamps.push({
        key: "subtasks",
        label: "拆解交付",
        status: hasFailed ? "fail" : doneCnt === subtasks.length ? "pass" : doneCnt > 0 ? "warn" : "pending",
        evidenceSummary: `${doneCnt} / ${subtasks.length} 项已完成`,
        targetArtifactId: buckets.tech_spec[0]?.id ?? buckets.session_log[0]?.id ?? null,
      });
    }

    if (buckets.art_asset.length > 0) {
      gateLamps.push({
        key: "art",
        label: "美术产出",
        status: "pass",
        evidenceSummary: `${buckets.art_asset.length} 件视觉/媒体资产`,
        targetArtifactId: buckets.art_asset[0]!.id,
      });
    }

    const qaRep = buckets.qa_report[0];
    if (qaRep) {
      const v = qaRep.status.toLowerCase();
      gateLamps.push({
        key: "qa",
        label: "验收结论",
        status:
          v === "pass" || v === "passed"
            ? "pass"
            : v === "conditional_pass"
              ? "warn"
              : v === "fail" || v === "failed"
                ? "fail"
                : "pending",
        evidenceSummary: formatStatusLabelShort(qaRep.status),
        targetArtifactId: qaRep.id,
      });
    }

    // Gate lamp from real report gateStatus (only when present, never fake)
    const explicitGateReports = (detail.linkedReports ?? []).filter((r) =>
      Boolean(r.gateStatus && r.gateStatus !== "skipped"),
    );
    if (!qaRep && explicitGateReports.length > 0) {
      const anyFail = explicitGateReports.some((r) => r.gateStatus === "failed");
      gateLamps.push({
        key: "gate",
        label: "确定性门禁",
        status: anyFail ? "fail" : "pass",
        evidenceSummary: anyFail ? "存在未通过门禁" : `${explicitGateReports.length} 份报告门禁通过`,
      });
    }

    const referenceCards: ConsolidatedReferenceCard[] = allArtifacts.map((a) => {
      const metricParts: string[] = [];
      const pushUniqueMetric = (part: string | null | undefined) => {
        const clean = (part ?? "").trim();
        if (!clean) return;
        if (!metricParts.includes(clean)) {
          metricParts.push(clean);
        }
      };
      const disc = (a.discipline ?? "").trim();
      if (disc) pushUniqueMetric(disc);
      if (a.fileStats && a.fileStats.files > 0) {
        const diffPart =
          a.fileStats.additions > 0 || a.fileStats.deletions > 0
            ? ` +${a.fileStats.additions} -${a.fileStats.deletions}`
            : "";
        pushUniqueMetric(`${a.fileStats.files} 文件${diffPart}`);
      } else if (a.sourceEntityType === "knowledge_doc") {
        pushUniqueMetric(basenameOfPath(a.sourceEntityId));
      } else if (a.sourceEntityType === "media") {
        pushUniqueMetric(a.subtitle || "视觉资产");
      } else if (a.subtitle) {
        const rawSub = a.subtitle.trim().slice(0, 48);
        if (disc && rawSub === disc) {
          // skip duplicate role label
        } else if (disc && rawSub.startsWith(`${disc} · `)) {
          pushUniqueMetric(rawSub.slice(disc.length + 3));
        } else {
          for (const seg of rawSub.split(/\s*·\s*/)) {
            pushUniqueMetric(seg);
          }
        }
      }
      return {
        artifactId: a.id,
        kind: a.kind,
        title: a.title,
        statusLabel: formatStatusLabelShort(a.status),
        oneLineMetrics: metricParts.join(" · ") || TASK_ARTIFACT_GROUP_LABELS[a.kind],
        openTarget: a.openTarget,
      };
    });

    const anyLampFail = gateLamps.some((g) => g.status === "fail");
    const anyLampWarn = gateLamps.some((g) => g.status === "warn");
    const allPass = gateLamps.length > 0 && gateLamps.every((g) => g.status === "pass");
    const verdictStatus: AcceptanceGateStatus = anyLampFail
      ? "fail"
      : anyLampWarn
        ? "warn"
        : allPass
          ? "pass"
          : "pending";
    const verdictHeadline =
      verdictStatus === "pass"
        ? "各项验收证据齐全，可放行"
        : verdictStatus === "fail"
          ? "存在阻塞或未通过项，需返修"
          : verdictStatus === "warn"
            ? "部分产出仍在推进或有条件通过"
            : "已汇总关联引用，待补充验收证据";

    consolidatedSummary = {
      verdictStatus,
      verdictHeadline,
      gateLamps,
      referenceCards,
      totalChangedFiles: diffStats.fileCount,
      additions: diffStats.additions,
      deletions: diffStats.deletions,
      canShowSummary: gateLamps.length > 0 || referenceCards.length >= 2,
    };
  }

  // Build strictly separated publishedDocs (formal docs/ only) and processRecords (staysInTask: true)
  const publishedDocsByKey = new Map<string, TaskPublishedDocLink>();
  const registerPublishedDoc = (entry: {
    docPath: string;
    title?: string | null;
    category?: string | null;
    role?: string | null;
    updatedAt?: number | null;
    source: TaskPublishedDocSource;
  }) => {
    const cleanPath = entry.docPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!isFormalPublishedDocPath(cleanPath)) return;
    const key = normalizePathKey(cleanPath);
    if (!key || publishedDocsByKey.has(key)) return;
    const category = classifyPublishedDocCategory(cleanPath, entry.category);
    const role = inferPublishedDocRole(cleanPath, category, entry.role);
    publishedDocsByKey.set(key, {
      docPath: cleanPath,
      title: (entry.title && entry.title.trim()) || basenameOfPath(cleanPath),
      category,
      role,
      updatedAt: entry.updatedAt ?? null,
      source: entry.source,
    });
  };

  for (const pd of detail.publishedDocs ?? []) {
    registerPublishedDoc(pd);
  }
  for (const ld of detail.linkedDocs ?? []) {
    registerPublishedDoc({
      docPath: ld.path,
      title: ld.title,
      category: ld.category,
      updatedAt: ld.updatedAt ?? null,
      source: "explicit",
    });
  }
  for (const link of detail.links ?? []) {
    if (link.kind === "artifact" && link.ref.trim()) {
      const meta = (link.meta ?? {}) as Record<string, unknown>;
      registerPublishedDoc({
        docPath: link.ref,
        title: typeof meta.title === "string" ? meta.title : undefined,
        category: typeof meta.category === "string" ? meta.category : null,
        role: typeof meta.role === "string" ? meta.role : null,
        updatedAt: link.createdAt,
        source: "artifact_link",
      });
    }
  }
  for (const rep of detail.linkedReports ?? []) {
    for (const wd of rep.wikiDocsUpdated ?? []) {
      registerPublishedDoc({
        docPath: wd.path,
        title: wd.title,
        updatedAt: rep.updatedAt,
        source: "report",
      });
    }
  }
  const publishedDocs = Array.from(publishedDocsByKey.values());

  const processRecords: TaskProcessRecord[] = [];
  if (consolidatedSummary?.canShowSummary) {
    processRecords.push({
      id: `summary:${detail.item.id}`,
      kind: "summary",
      kindLabel: "汇总验收",
      title: `${detail.item.title} 汇总验收`,
      subtitle: consolidatedSummary.verdictHeadline,
      status: consolidatedSummary.verdictStatus,
      updatedAt: detail.item.updatedAt,
      staysInTask: true,
      openTarget: {
        kind: "task_summary",
        projectId,
        itemId: detail.item.id,
        title: detail.item.title,
      },
    });
  }
  for (const plan of detail.linkedExplorePlans ?? []) {
    processRecords.push({
      id: `plan:${plan.id}`,
      kind: "explore_plan",
      kindLabel: "讨论方案",
      title: plan.title,
      subtitle: sanitizeTaskArtifactSummary(plan.summary) || null,
      status: plan.status,
      updatedAt: plan.updatedAt ?? plan.createdAt ?? null,
      staysInTask: true,
      openTarget: {
        kind: "creative_plan",
        projectId,
        planId: plan.id,
        title: plan.title,
      },
    });
  }
  for (const rep of detail.linkedReports ?? []) {
    const repMedia = reportMediaByTaskId.get(rep.taskId);
    processRecords.push({
      id: `report:${rep.taskId}`,
      kind: "task_report",
      kindLabel: "交付报告",
      title: rep.title,
      subtitle: sanitizeTaskArtifactSummary(rep.executiveSummary) || null,
      status: rep.qaVerdict || rep.gateStatus || rep.status || "done",
      updatedAt: rep.updatedAt ?? rep.createdAt ?? null,
      staysInTask: true,
      openTarget: {
        kind: "task_report",
        projectId,
        taskId: rep.taskId,
        title: rep.title,
      },
      fileStats: diffStats.byTaskId.get(rep.taskId) ?? null,
      ...(repMedia && repMedia.length > 0 ? { mediaItems: repMedia } : {}),
    });
  }
  for (const t of detail.linkedTickets ?? []) {
    if (seenReportIds.has(t.id)) continue;
    processRecords.push({
      id: `ticket:${t.id}`,
      kind: "ticket",
      kindLabel: "执行记录",
      title: t.title,
      subtitle: t.roleLabel ? `${t.roleLabel} · ${formatStatusLabelShort(t.ticketStatus ?? t.status)}` : formatStatusLabelShort(t.ticketStatus ?? t.status),
      status: t.ticketStatus ?? t.status,
      updatedAt: t.updatedAt ?? null,
      staysInTask: true,
      openTarget: {
        kind: "worker_session",
        projectId,
        jobId: t.id,
        title: t.title,
      },
      fileStats: diffStats.byTaskId.get(t.id) ?? null,
    });
  }
  for (const link of detail.links ?? []) {
    if (link.kind === "url" && /^https?:\/\//i.test(link.ref.trim())) {
      const meta = (link.meta ?? {}) as Record<string, unknown>;
      const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : link.ref;
      processRecords.push({
        id: `url:${link.id}`,
        kind: "external_url",
        kindLabel: "外部链接",
        title,
        subtitle: link.ref,
        status: "done",
        updatedAt: link.createdAt,
        staysInTask: true,
        openTarget: { kind: "external_url", url: link.ref, title },
      });
    }
  }

  const decisions = detail.decisions ?? [];
  const childWorkItemNodes = subtasks.filter((s) => s.kind === "work_item");
  const ticketNodes = subtasks.filter((s) => s.kind === "ticket");
  const distinctDisciplineCount = new Set(
    subtasks.map((s) => s.discipline).filter(Boolean),
  ).size;
  const taskArchetype = inferTaskArchetype({
    explicitArchetype: detail.taskArchetype ?? detail.item.taskArchetype ?? null,
    itemType: detail.item.itemType,
    subtaskCount: childWorkItemNodes.length,
    ticketCount: ticketNodes.length,
    decisionCount: decisions.length,
    publishedDocCount: publishedDocs.length,
    explorePlanCount: (detail.linkedExplorePlans ?? []).length,
    distinctDisciplineCount,
  });
  const decidedCount = decisions.filter((d) => d.status === "decided").length;
  const stageTrack = buildTaskStageTrack({
    archetype: taskArchetype,
    status: detail.item.status,
    lifecycleStage: detail.item.lifecycleStage,
    decisionCount: decisions.length,
    decidedCount,
    publishedDocCount: publishedDocs.length,
    subtaskCount: subtasks.length,
  });
  const doneChildItems = childWorkItemNodes.filter((s) =>
    isTerminalDoneStatus(s.status),
  ).length;
  const doneTicketItems = ticketNodes.filter((s) =>
    isTerminalDoneStatus(s.ticketStatus ?? s.status),
  ).length;
  const checklists = detail.checklists ?? [];
  const checklistDoneCount = checklists.filter((c) => c.isDone).length;
  const effectiveProgress = computeEffectiveTaskProgress({
    status: detail.item.status,
    lifecycleStage: detail.item.lifecycleStage,
    progressPct: detail.item.progressPct,
    totalSubtasks: childWorkItemNodes.length,
    doneSubtasks: doneChildItems,
    totalTickets: ticketNodes.length,
    doneTickets: doneTicketItems,
    checklistTotal: checklists.length,
    checklistDone: checklistDoneCount,
    totalDecisions: decisions.length,
    decidedCount,
  });

  return {
    isLightweightTask,
    artifactGroups,
    allArtifacts,
    subtasks,
    consolidatedSummary,
    dedupedChangedFilesCount: diffStats.fileCount,
    totalAdditions: diffStats.additions,
    totalDeletions: diffStats.deletions,
    dedupedEvents,
    taskArchetype,
    stageTrack,
    effectiveProgress,
    decisions,
    publishedDocs,
    processRecords,
    reportMediaItems,
  };
}
