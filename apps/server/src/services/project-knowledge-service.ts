import fs from "node:fs";
import path from "node:path";
import {
  ProjectStructureManifestSchema,
  type DocLinkedWorkItemSummary,
  type KnowledgeAdmissionScope,
  type KnowledgeAdmissionStatus,
  type KnowledgeCategory,
  type KnowledgeDocStatus,
  type KnowledgeDocType,
  type KnowledgeExclusionReason,
  type KnowledgeFileKind,
  type KnowledgeSortBy,
  type KnowledgeSourceGroup,
  type Project,
  type ProjectStructureManifest,
} from "@gamestudio/protocol";
import {
  ServiceError,
  type ServiceErrorStatusCode,
} from "./json-helpers.js";
import {
  isGamestudioManagedWikiPath,
  isGamestudioRuntimeRelPath,
  isLedgerRelPath,
  resolvePreferredWikiDocsRootRel,
} from "./gamestudio-paths.js";

function kbError(
  statusCode: ServiceErrorStatusCode,
  code: string,
  message: string,
): ServiceError {
  return new ServiceError(message, statusCode, code);
}

export type {
  KnowledgeAdmissionScope,
  KnowledgeAdmissionStatus,
  KnowledgeCategory,
  KnowledgeDocType,
  KnowledgeExclusionReason,
  KnowledgeFileKind,
  KnowledgeDocStatus,
  KnowledgeSourceGroup,
  KnowledgeSortBy,
};

export interface KnowledgeItemRef {
  path: string;
  name: string;
  title: string;
  category: KnowledgeCategory;
  kind: KnowledgeFileKind;
  rawUrl?: string;
  docStatus?: KnowledgeDocStatus;
  sourceGroup?: KnowledgeSourceGroup;
  docType?: KnowledgeDocType;
  admissionStatus?: KnowledgeAdmissionStatus;
}

export interface ProjectKnowledgeItem extends KnowledgeItemRef {
  sizeBytes: number;
  updatedAt: number;
  excerpt: string;
  docStatus: KnowledgeDocStatus;
  sourceGroup: KnowledgeSourceGroup;
  docType: KnowledgeDocType;
  admissionStatus: KnowledgeAdmissionStatus;
  exclusionReason?: KnowledgeExclusionReason;
  exclusionDetail?: string;
  docVersion?: string;
  supersedes?: string;
  supersededBy?: string;
  isLedger?: boolean;
  producedByJobId?: string | null;
  producedByRole?: string | null;
  producedByTitle?: string | null;
  linkedWorkItems?: DocLinkedWorkItemSummary[];
}

export interface ExcludedKnowledgeCandidate {
  path: string;
  name: string;
  title: string;
  category: KnowledgeCategory;
  kind: KnowledgeFileKind;
  docType: KnowledgeDocType;
  exclusionReason: KnowledgeExclusionReason;
  exclusionDetail: string;
  rawUrl?: string;
  sizeBytes: number;
  updatedAt: number;
  excerpt: string;
  producedByJobId?: string | null;
  producedByRole?: string | null;
  producedByTitle?: string | null;
}

export interface KnowledgeGovernanceSummary {
  totalScanned: number;
  admittedCount: number;
  excludedCount: number;
  excludedByReason: Record<KnowledgeExclusionReason, number>;
  excludedItems: ExcludedKnowledgeCandidate[];
}

export interface ProjectKnowledgeListing {
  workspaceRoot: string | null;
  counts: Record<KnowledgeCategory | "all", number>;
  lifecycleCounts?: Record<KnowledgeDocStatus, number>;
  sourceCounts?: Record<KnowledgeSourceGroup, number>;
  kindCounts?: Record<KnowledgeFileKind, number>;
  governance?: KnowledgeGovernanceSummary;
  items: ProjectKnowledgeItem[];
}

export interface ScanKnowledgeOptions {
  includeArchived?: boolean;
  category?: KnowledgeCategory | "all";
  status?: KnowledgeDocStatus | "all" | "active" | "historical";
  kind?: KnowledgeFileKind | "all";
  source?: KnowledgeSourceGroup | "all";
  admission?: KnowledgeAdmissionScope;
  docType?: KnowledgeDocType | "all";
  sort?: KnowledgeSortBy;
  q?: string;
  /** 可选输出映射：复用单次内部 linkJobsToKnowledge 的关联结果，避免调用方二次关联 */
  outLinked?: Map<
    string,
    {
      deliverables: KnowledgeItemRef[];
      referencedDocs: KnowledgeItemRef[];
    }
  >;
}

export interface KnowledgeJobInput {
  id: string;
  roleLabel: string;
  taskTitle: string;
  specMd: string;
  resultSummary: string | null;
  status: string;
  startedAt: number | null;
  createdAt: number;
  finishedAt: number | null;
}

const ROOT_DOC_FILES = new Set([
  "AGENTS.md",
  "README.md",
  "GAME_DESIGN.md",
  "GDD.md",
  "ARCHITECTURE.md",
  "DESIGN.md",
]);

/** 根目录常见过程日志/变更流水文件：扫描纳入治理统计但默认不准入核心 Wiki */
const ROOT_EXCLUDED_DOC_FILES = new Set([
  "CHANGELOG.md",
  "CHANGES.md",
  "HISTORY.md",
  "TODO.md",
  "NOTES.md",
]);

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "Library",
  "Temp",
  "dist",
  "build",
  "artifacts",
  "Logs",
  "obj",
]);

const DOC_ROOT_SUBDIRS = [
  "docs",
  "Docs",
  path.join("Client", "Docs"),
  path.join(".gamestudio", "ledger"),
  path.join(".gamestudio", "docs"),
  path.join(".gamestudio", "Docs"),
];

const MAX_SCAN_ITEMS = 200;
const MAX_SCAN_RAW_ITEMS = 600;
const MAX_GOVERNANCE_EXCLUDED_SAMPLES = 120;
const MAX_SCAN_DEPTH = 4;
const MAX_TEXT_READ_BYTES = 512 * 1024;
const MAX_TEXT_WRITE_BYTES = 512 * 1024;

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
};

const VIDEO_MIME_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".ogv": "video/ogg",
};

const AUDIO_MIME_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".opus": "audio/opus",
};

const ATTACHMENT_MIME_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".yaml": "application/yaml; charset=utf-8",
  ".yml": "application/yaml; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".unitypackage": "application/octet-stream",
  ".apk": "application/vnd.android.package-archive",
  ".dmg": "application/x-apple-diskimage",
};

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".json",
  ".txt",
  ".yaml",
  ".yml",
  ".csv",
]);

function isBinaryMediaKind(kind: KnowledgeFileKind): boolean {
  return kind === "image" || kind === "video" || kind === "audio";
}

function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function classifyFileKind(fileName: string): KnowledgeFileKind | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".md") return "markdown";
  if (ext === ".json") return "json";
  if (TEXT_EXTENSIONS.has(ext)) return "text";
  if (ext in IMAGE_MIME_TYPES) return "image";
  if (ext in VIDEO_MIME_TYPES) return "video";
  if (ext in AUDIO_MIME_TYPES) return "audio";
  return null;
}

export function resolveProjectWorkspaceRoot(
  project: Project | null | undefined,
  thread: { orcaRepoPath: string | null } | null | undefined,
): string | null {
  const candidates: string[] = [];
  if (thread?.orcaRepoPath && thread.orcaRepoPath.trim()) {
    candidates.push(thread.orcaRepoPath.trim());
  }
  const starterDir =
    typeof project?.settings?.starterWebDir === "string"
      ? project.settings.starterWebDir.trim()
      : "";
  if (starterDir) {
    candidates.push(starterDir);
  }

  for (const candidate of candidates) {
    try {
      const resolved = path.resolve(candidate);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        return resolved;
      }
    } catch {
      // 忽略无效目录继续候选
    }
  }
  return candidates[0] ? path.resolve(candidates[0]) : null;
}

export function classifyKnowledgeCategory(relPath: string): KnowledgeCategory {
  const normalized = normalizeRelPath(relPath);
  const baseName = path.posix.basename(normalized);

  if (/^(?:\.gamestudio\/_?ledger|docs\/_ledger)\/REPO_MAP\.md$/i.test(normalized)) {
    return "tech";
  }
  if (/^(?:\.gamestudio\/_?ledger|docs\/_ledger)\//i.test(normalized)) {
    return "general";
  }
  if (
    baseName.toUpperCase() === "GAME_DESIGN.MD" ||
    baseName.toUpperCase() === "GDD.MD"
  ) {
    return "design";
  }
  if (
    /(^|\/)(art|visual|ui-design|design-system|assets|style|prompt|storyboard)(\/|$)/i.test(
      normalized,
    ) ||
    /(^|\/)design\.md$/i.test(normalized)
  ) {
    return "art";
  }
  if (/(^|\/)(design|plan|gdd|gameplay|config|balance|narrative)/i.test(normalized)) {
    return "design";
  }
  if (/(^|\/)(tech|impl|arch|architecture|engineering|spec|rfc)/i.test(normalized)) {
    return "tech";
  }
  if (/(^|\/)(art|visual|ui-design|concept|assets|style|prompt|storyboard)/i.test(normalized)) {
    return "art";
  }
  if (/(^|\/)(qa|test|verify|verification|screenshot|smoke|bug)/i.test(normalized)) {
    return "qa";
  }
  return "general";
}

/** 按路径将 Wiki 文档归类到来源目录分组（ledger / superpowers / root / docs） */
export function classifyKnowledgeSourceGroup(
  relPath: string,
): KnowledgeSourceGroup {
  const normalized = normalizeRelPath(relPath);
  if (isLedgerRelPath(normalized)) {
    return "ledger";
  }
  if (/^(?:\.gamestudio\/)?docs\/superpowers\//i.test(normalized)) {
    return "superpowers";
  }
  if (!normalized.includes("/") || /^\.gamestudio\/agents\.md$/i.test(normalized)) {
    return "root";
  }
  return "docs";
}

interface ParsedKnowledgeFrontmatter {
  status?: KnowledgeDocStatus;
  version?: string;
  supersedes?: string;
  supersededBy?: string;
  wiki?: boolean;
  admission?: KnowledgeAdmissionStatus;
  docType?: KnowledgeDocType;
}

const VALID_DOC_TYPES = new Set<KnowledgeDocType>([
  "gdd",
  "decision",
  "architecture",
  "design_system",
  "baseline",
  "reference",
  "task_report",
  "process_artifact",
]);

const CORE_DOC_TYPES = new Set<KnowledgeDocType>([
  "gdd",
  "decision",
  "architecture",
  "design_system",
  "baseline",
  "reference",
]);

function parseKnowledgeFrontmatter(raw: string): ParsedKnowledgeFrontmatter {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match?.[1]) {
    return {};
  }
  const out: ParsedKnowledgeFrontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/);
    if (!kv?.[1] || !kv[2]) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].replace(/^['"]|['"]$/g, "").trim();
    if (!val) continue;
    const lowerVal = val.toLowerCase();
    if (
      key === "status" &&
      (val === "canonical" || val === "draft" || val === "superseded" || val === "archived")
    ) {
      out.status = val;
    } else if (key === "version") {
      out.version = val;
    } else if (key === "supersedes") {
      out.supersedes = val;
    } else if (key === "superseded_by" || key === "supersededby") {
      out.supersededBy = val;
    } else if (key === "wiki") {
      if (lowerVal === "true" || lowerVal === "yes" || lowerVal === "1") {
        out.wiki = true;
      } else if (lowerVal === "false" || lowerVal === "no" || lowerVal === "0") {
        out.wiki = false;
      }
    } else if (key === "admission") {
      if (lowerVal === "admitted" || lowerVal === "excluded") {
        out.admission = lowerVal;
      }
    } else if (key === "doc_type" || key === "doctype") {
      if (VALID_DOC_TYPES.has(lowerVal as KnowledgeDocType)) {
        out.docType = lowerVal as KnowledgeDocType;
      }
    }
  }
  return out;
}

const EXCLUDED_WIKI_DIR_RE =
  /(^|\/)(_reports|reports|task-reports|tasks|screenshots|logs|tmp|temp|scratch|notes|meetings|handoff|changelogs|runs|artifacts)(\/|$)/i;

const PROTECTED_CORE_FILENAME_RE =
  /(^|[-_.])(baseline|architecture|arch|design-system|product-plan|boundary|runbook|guide|handbook|manual|manifest|gdd|game_design|constraints|repo_map|state_digest|adr|decision|decisions|standard|protocol|schema|roadmap|overview)([-_.]|$)/i;

const TASK_REPORT_FILENAME_RE =
  /(^|[-_.])(report|reports|rework|delivery|bugfix|hotfix|fix|fixes|release|polish|redesign|upgrade|remediation|postmortem|retro|retrospective|summary|audit|feasibility|research)([-_.]|$)/i;

const PROCESS_ARTIFACT_FILENAME_RE =
  /(^|[-_.])(process|qa|verification|verify|smoke|changelog|changes|progress|daily|weekly|handoff|meeting|minutes|notes|scratch|wip|todo|log|logs|screenshot|capture|before|after)([-_.]|$)/i;

const TASK_REPORT_TITLE_RE =
  /(实现|交付|验收|留证|技术|测试|修复|发版|巡检|自检|阶段|过程|周报|日报|任务|复盘|调研|返工|打包)报告\s*(（[^）]*）|\([^)]*\))?$|二次返工|修复记录|Bug\s*修复|验收记录|过程文档|盘点与.*建议/i;

const PROCESS_IMAGE_FILENAME_RE =
  /(screenshot|capture|verify|verification|before|after|debug|smoke|snap|tmp)/i;

export interface WikiAdmissionEvaluation {
  admitted: boolean;
  docType: KnowledgeDocType;
  exclusionReason?: KnowledgeExclusionReason;
  exclusionDetail?: string;
}

function inferCoreDocType(
  relPath: string,
  category: KnowledgeCategory,
): KnowledgeDocType {
  const normalized = normalizeRelPath(relPath);
  const lower = normalized.toLowerCase();
  if (
    /^(?:\.gamestudio\/_?ledger|docs\/_ledger)\/constraints\.md$/i.test(
      normalized,
    ) ||
    /(^|\/)(decisions|adr|boundary)/i.test(lower)
  ) {
    return "decision";
  }
  if (
    /^(?:\.gamestudio\/_?ledger|docs\/_ledger)\/repo_map\.md$/i.test(
      normalized,
    ) ||
    /(^|[-_./])(arch|architecture|rfc|protocol|schema)([-_./]|$)/i.test(lower)
  ) {
    return "architecture";
  }
  if (
    category === "art" ||
    /(^|\/)design\.md$/i.test(lower) ||
    /(^|[-_./])(ui-design|design-system|style|asset_manifest|ui-reference)([-_./]|$)/i.test(
      lower,
    )
  ) {
    return "design_system";
  }
  if (
    category === "design" ||
    /(^|[-_./])(gdd|game_design|product-plan|gameplay|narrative|balance)([-_./]|$)/i.test(
      lower,
    )
  ) {
    return "gdd";
  }
  if (
    category === "qa" ||
    isLedgerRelPath(normalized) ||
    /^\.gamestudio\/agents\.md$/i.test(normalized) ||
    !normalized.includes("/") ||
    /(^|[-_./])(baseline|runbook|guide|handbook|manual)([-_./]|$)/i.test(lower)
  ) {
    return "baseline";
  }
  if (category === "tech") {
    return "architecture";
  }
  return "reference";
}

/** 确定性判定文档是否准入项目 Wiki（核心固化资产入 Wiki，中间/过程/任务报告归入任务报告体系） */
export function evaluateWikiAdmission(input: {
  relPath: string;
  title: string;
  kind: KnowledgeFileKind;
  frontmatter?: ParsedKnowledgeFrontmatter;
}): WikiAdmissionEvaluation {
  const normalized = normalizeRelPath(input.relPath);
  const baseName = path.posix.basename(normalized);
  const stem = baseName.replace(/\.[^.]+$/, "");
  const category = classifyKnowledgeCategory(normalized);
  const fm = input.frontmatter ?? {};

  // 1. 显式 Frontmatter 声明拥有最高优先级（允许制作人一键提权或移出）
  if (fm.wiki === false || fm.admission === "excluded") {
    const docType: KnowledgeDocType =
      fm.docType === "task_report" || fm.docType === "process_artifact"
        ? fm.docType
        : "process_artifact";
    return {
      admitted: false,
      docType,
      exclusionReason: "explicit_frontmatter",
      exclusionDetail: "Frontmatter 显式标记为不进入 Wiki（归入过程/任务报告）",
    };
  }
  if (
    fm.docType === "task_report" ||
    fm.docType === "process_artifact"
  ) {
    return {
      admitted: false,
      docType: fm.docType,
      exclusionReason: "explicit_frontmatter",
      exclusionDetail:
        fm.docType === "task_report"
          ? "Frontmatter 声明为任务报告，收口至任务报告体系"
          : "Frontmatter 声明为过程产物，不进入核心 Wiki",
    };
  }
  if (
    fm.wiki === true ||
    fm.admission === "admitted" ||
    (fm.docType && CORE_DOC_TYPES.has(fm.docType))
  ) {
    return {
      admitted: true,
      docType: fm.docType ?? inferCoreDocType(normalized, category),
    };
  }

  // 2. 内部隐藏目录（如 .gamestudio/task-reports/、.gamestudio/project.json）永不入 Wiki；
  // 仅统一托管知识路径 `.gamestudio/{ledger/*,docs/*,AGENTS.md}` 可按标准规则进入 Wiki
  if (normalized.split("/").some((seg) => seg.startsWith("."))) {
    if (!isGamestudioManagedWikiPath(normalized)) {
      return {
        admitted: false,
        docType: "task_report",
        exclusionReason: "excluded_directory",
        exclusionDetail: "隐藏目录内部产物不进入项目 Wiki",
      };
    }
    if (/^\.gamestudio\/_?ledger\//i.test(normalized)) {
      return {
        admitted: true,
        docType: inferCoreDocType(normalized, category),
      };
    }
    if (/^\.gamestudio\/agents\.md$/i.test(normalized)) {
      return {
        admitted: true,
        docType: "baseline",
      };
    }
  }

  const effectiveNormalized = normalized.replace(/^\.gamestudio\//i, "");

  // 3. 固定保护区：三账本、历史规划隔离区（docs/superpowers/* 与 docs/archive/* 按既定规则标为历史参考）与核心根指南
  if (/^docs\/_ledger\//i.test(effectiveNormalized)) {
    return {
      admitted: true,
      docType: inferCoreDocType(normalized, category),
    };
  }
  if (/^docs\/(superpowers|archive)\//i.test(effectiveNormalized)) {
    return {
      admitted: true,
      docType: inferCoreDocType(normalized, category),
    };
  }
  if (!effectiveNormalized.includes("/")) {
    if (ROOT_EXCLUDED_DOC_FILES.has(baseName.toUpperCase()) || ROOT_EXCLUDED_DOC_FILES.has(baseName)) {
      return {
        admitted: false,
        docType: "process_artifact",
        exclusionReason: "process_artifact_pattern",
        exclusionDetail: "根目录变更流水/备忘记录属于过程产物，不进入核心 Wiki",
      };
    }
    return {
      admitted: true,
      docType: inferCoreDocType(normalized, category),
    };
  }

  // 4. 明确排除的过程目录（老旧项目常见 reports / notes / screenshots / logs / handoff 等）
  if (EXCLUDED_WIKI_DIR_RE.test(effectiveNormalized)) {
    const isTaskDir = /(^|\/)(_reports|reports|task-reports|tasks)(\/|$)/i.test(
      effectiveNormalized,
    );
    return {
      admitted: false,
      docType: isTaskDir ? "task_report" : "process_artifact",
      exclusionReason: "excluded_directory",
      exclusionDetail: isTaskDir
        ? "位于任务/阶段报告目录，统一归口至任务报告体系"
        : "位于过程产物/截图/临时笔记目录，不进入核心 Wiki",
    };
  }

  // 5. 二进制媒体资产准入：图片 / 视频 / 音频按文件特征与目录判定准入，调试过程资产隔离
  if (isBinaryMediaKind(input.kind)) {
    if (PROCESS_IMAGE_FILENAME_RE.test(stem)) {
      return {
        admitted: false,
        docType: "process_artifact",
        exclusionReason: "non_core_asset",
        exclusionDetail:
          input.kind === "image"
            ? "验证/调试截图属于过程产物，不进入核心 Wiki"
            : "调试录制媒体资产属于过程产物，不进入核心 Wiki",
      };
    }
    return {
      admitted: true,
      docType: input.kind === "image" ? "design_system" : "reference",
    };
  }

  // 6. 检查标题与文件名中的过程/任务报告特征（保护明确标明 baseline/architecture/design-system/guide/runbook 等核心锚点）
  const isProtectedCoreName = PROTECTED_CORE_FILENAME_RE.test(stem);

  if (TASK_REPORT_TITLE_RE.test(input.title.trim()) && !isProtectedCoreName) {
    return {
      admitted: false,
      docType: "task_report",
      exclusionReason: "task_report_pattern",
      exclusionDetail: "标题识别为单次任务交付/实现/验收报告，应归入任务报告体系",
    };
  }

  if (!isProtectedCoreName && TASK_REPORT_FILENAME_RE.test(stem)) {
    return {
      admitted: false,
      docType: "task_report",
      exclusionReason: "task_report_pattern",
      exclusionDetail: "文件名匹配单次任务/修复/发版/返工报告特征，已隔离出核心 Wiki",
    };
  }

  if (!isProtectedCoreName && PROCESS_ARTIFACT_FILENAME_RE.test(stem)) {
    return {
      admitted: false,
      docType: "process_artifact",
      exclusionReason: "process_artifact_pattern",
      exclusionDetail: "文件名匹配制作过程/验收日志/临时记录特征，已隔离出核心 Wiki",
    };
  }

  // 7. 兜底：若标题自身以「技术实现报告/验收报告/留证报告/交付报告」结尾，即便文件名含 core 词仍归任务报告（除非显式 wiki: true）
  if (
    /(技术实现|交付|验收|留证|发版|复盘)报告\s*(（[^）]*）|\([^)]*\))?$/.test(
      input.title.trim(),
    )
  ) {
    return {
      admitted: false,
      docType: "task_report",
      exclusionReason: "task_report_pattern",
      exclusionDetail: "标题明确为阶段交付/实现/验收报告，应归入任务报告体系",
    };
  }

  return {
    admitted: true,
    docType: inferCoreDocType(normalized, category),
  };
}

function extractTitleAndExcerpt(
  fileName: string,
  kind: KnowledgeFileKind,
  raw: string,
  relPath: string,
): { title: string; excerpt: string } {
  if (isBinaryMediaKind(kind)) {
    return { title: fileName, excerpt: relPath };
  }
  if (kind === "json") {
    const collapsed = raw.replace(/\s+/g, " ").trim();
    return {
      title: fileName,
      excerpt: collapsed.slice(0, 180),
    };
  }
  if (kind === "markdown") {
    let title = fileName;
    const h1Match = raw.match(/^#\s+(.+)$/m);
    if (h1Match?.[1]) {
      title = h1Match[1].trim().slice(0, 120);
    }
    const plain = raw
      .replace(/^---[\s\S]*?---\s*/m, "")
      .replace(/^#+\s+.*$/gm, " ")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[`>*_[\]#|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return {
      title,
      excerpt: plain.slice(0, 180) || relPath,
    };
  }
  const plain = raw.replace(/\s+/g, " ").trim();
  return {
    title: fileName,
    excerpt: plain.slice(0, 180) || relPath,
  };
}

function loadManifestForKnowledge(
  rootRealPath: string,
): ProjectStructureManifest | null {
  try {
    const candidate = path.join(rootRealPath, ".gamestudio", "project.json");
    if (!fs.existsSync(candidate) || fs.lstatSync(candidate).isSymbolicLink()) {
      return null;
    }
    const realFile = fs.realpathSync(candidate);
    if (!isContainedPath(rootRealPath, realFile)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(realFile, "utf8"));
    const res = ProjectStructureManifestSchema.safeParse(parsed);
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

interface ParsedTextFileCacheEntry {
  mtimeMs: number;
  size: number;
  title: string;
  excerpt: string;
  fm: ParsedKnowledgeFrontmatter;
}

const MAX_PARSED_TEXT_FILE_CACHE = 2000;
const parsedTextFileCache = new Map<string, ParsedTextFileCacheEntry>();

export function invalidateKnowledgeFileCache(filePath?: string | null): void {
  if (!filePath) {
    parsedTextFileCache.clear();
    return;
  }
  parsedTextFileCache.delete(filePath);
  try {
    parsedTextFileCache.delete(fs.realpathSync(filePath));
  } catch {
    // Ignore when file was removed
  }
}

function readCachedTextFileMeta(
  realFile: string,
  name: string,
  kind: KnowledgeFileKind,
  relPath: string,
  stat: fs.Stats,
): { title: string; excerpt: string; fm: ParsedKnowledgeFrontmatter } {
  const cached = parsedTextFileCache.get(realFile);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    parsedTextFileCache.delete(realFile);
    parsedTextFileCache.set(realFile, cached);
    return {
      title: cached.title,
      excerpt: cached.excerpt,
      fm: { ...cached.fm },
    };
  }
  const content = fs.readFileSync(realFile, "utf8");
  const meta = extractTitleAndExcerpt(name, kind, content, relPath);
  const fm = kind === "markdown" ? parseKnowledgeFrontmatter(content) : {};
  const entry: ParsedTextFileCacheEntry = {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    title: meta.title,
    excerpt: meta.excerpt,
    fm,
  };
  parsedTextFileCache.set(realFile, entry);
  if (parsedTextFileCache.size > MAX_PARSED_TEXT_FILE_CACHE) {
    const oldestKey = parsedTextFileCache.keys().next().value;
    if (oldestKey !== undefined) {
      parsedTextFileCache.delete(oldestKey);
    }
  }
  return { title: entry.title, excerpt: entry.excerpt, fm: { ...entry.fm } };
}

function buildKnowledgeItem(
  projectId: string,
  rootRealPath: string,
  absFilePath: string,
  manifest?: ProjectStructureManifest | null,
): ProjectKnowledgeItem | null {
  try {
    const realFile = fs.realpathSync(absFilePath);
    if (realFile !== rootRealPath && !realFile.startsWith(rootRealPath + path.sep)) {
      return null;
    }
    const stat = fs.statSync(realFile);
    if (!stat.isFile()) {
      return null;
    }
    const relPath = normalizeRelPath(path.relative(rootRealPath, realFile));
    const name = path.posix.basename(relPath);
    const kind = classifyFileKind(name);
    if (!kind) {
      return null;
    }
    let category = classifyKnowledgeCategory(relPath);

    let title = name;
    let excerpt = relPath;
    let fm: ParsedKnowledgeFrontmatter = {};
    if (!isBinaryMediaKind(kind) && stat.size <= MAX_TEXT_READ_BYTES) {
      const meta = readCachedTextFileMeta(realFile, name, kind, relPath, stat);
      title = meta.title;
      excerpt = meta.excerpt;
      fm = meta.fm;
    }

    const isLedger = isLedgerRelPath(relPath);
    const sourceGroup = classifyKnowledgeSourceGroup(relPath);
    const isSuperpowersHistory = sourceGroup === "superpowers";
    const docStatus: KnowledgeDocStatus = /^(?:\.gamestudio\/)?docs\/archive\//i.test(
      relPath,
    )
      ? "archived"
      : isLedger
        ? "canonical"
        : isSuperpowersHistory
          ? fm.status === "archived"
            ? "archived"
            : fm.status === "superseded"
              ? "superseded"
              : "superseded"
          : fm.status ?? "canonical";

    const rawUrl =
      isBinaryMediaKind(kind) && projectId
        ? `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(relPath)}`
        : undefined;

    let admission = evaluateWikiAdmission({
      relPath,
      title,
      kind,
      frontmatter: fm,
    });

    // 若存在 `.gamestudio/project.json` 标准结构清单，在无显式 Frontmatter 覆盖时应用清单准入与分类规则
    if (manifest) {
      const matchKey = (p: string) =>
        process.platform === "darwin" || process.platform === "win32"
          ? normalizeRelPath(p).toLowerCase()
          : normalizeRelPath(p);
      const relKey = matchKey(relPath);

      const hasExplicitFmAdmission =
        fm.wiki !== undefined ||
        fm.admission !== undefined ||
        fm.docType !== undefined;

      for (const [k, v] of Object.entries(manifest.wikiRules.categoryOverrides)) {
        if (matchKey(k) === relKey) {
          category = v;
          break;
        }
      }

      if (!hasExplicitFmAdmission) {
        const isManifestQuarantined = manifest.wikiRules.quarantinedPaths.some(
          (p) => matchKey(p) === relKey,
        );
        const isManifestAdmitted = manifest.wikiRules.admittedPaths.some(
          (p) => matchKey(p) === relKey,
        );
        if (isManifestQuarantined) {
          admission = {
            admitted: false,
            docType:
              admission.docType === "task_report"
                ? "task_report"
                : "process_artifact",
            exclusionReason:
              admission.exclusionReason ?? "legacy_unstandardized",
            exclusionDetail:
              admission.exclusionDetail ??
              "老旧项目未规范/过程文档，已由标准结构清单隔离出核心 Wiki",
          };
        } else if (isManifestAdmitted) {
          let overrideDocType = admission.docType;
          for (const [k, v] of Object.entries(manifest.wikiRules.docTypeOverrides)) {
            if (matchKey(k) === relKey) {
              overrideDocType = v;
              break;
            }
          }
          admission = {
            admitted: true,
            docType: overrideDocType,
          };
        }
      }
    }

    return {
      path: relPath,
      name,
      title,
      category,
      kind,
      ...(rawUrl ? { rawUrl } : {}),
      docStatus,
      sourceGroup,
      docType: admission.docType,
      admissionStatus: admission.admitted ? "admitted" : "excluded",
      ...(admission.exclusionReason
        ? { exclusionReason: admission.exclusionReason }
        : {}),
      ...(admission.exclusionDetail
        ? { exclusionDetail: admission.exclusionDetail }
        : {}),
      ...(fm.version ? { docVersion: fm.version } : {}),
      ...(fm.supersedes ? { supersedes: fm.supersedes } : {}),
      ...(fm.supersededBy ? { supersededBy: fm.supersededBy } : {}),
      ...(isLedger ? { isLedger: true } : {}),
      sizeBytes: stat.size,
      updatedAt: Math.round(stat.mtimeMs),
      excerpt,
    };
  } catch {
    return null;
  }
}

function isContainedPath(rootRealPath: string, targetPath: string): boolean {
  return (
    targetPath === rootRealPath ||
    targetPath.startsWith(rootRealPath + path.sep)
  );
}

function validateRelativeInputPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0") || path.isAbsolute(trimmed)) {
    throw kbError(400, "INVALID_KNOWLEDGE_PATH", "文档路径不合法");
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (
    segments.some(
      (seg) => !seg || seg === "." || seg === ".." || seg.includes(":"),
    )
  ) {
    throw kbError(400, "INVALID_KNOWLEDGE_PATH", "文档路径不允许越级访问");
  }
  return normalized;
}

function resolveExistingKnowledgeFile(
  workspaceRoot: string | null,
  relPath: string,
): { rootRealPath: string; fileRealPath: string; relPath: string } {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    throw kbError(404, "WORKSPACE_NOT_FOUND", "项目工作目录不存在");
  }
  const normalized = validateRelativeInputPath(relPath);
  const rootRealPath = fs.realpathSync(workspaceRoot);
  const candidate = path.resolve(rootRealPath, normalized);
  if (!fs.existsSync(candidate)) {
    throw kbError(404, "KNOWLEDGE_FILE_NOT_FOUND", `未找到文档: ${normalized}`);
  }
  const fileRealPath = fs.realpathSync(candidate);
  if (!isContainedPath(rootRealPath, fileRealPath)) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "无权访问工作区外部路径");
  }
  if (!fs.statSync(fileRealPath).isFile()) {
    throw kbError(400, "NOT_A_FILE", "目标不是有效文件");
  }
  return {
    rootRealPath,
    fileRealPath,
    relPath: normalizeRelPath(path.relative(rootRealPath, fileRealPath)),
  };
}

function inferRoleCategory(roleLabel: string): KnowledgeCategory | null {
  if (/策划|design/i.test(roleLabel)) return "design";
  if (/技术|程序|dev|eng|client|server/i.test(roleLabel)) return "tech";
  if (/美术|ui|art|visual/i.test(roleLabel)) return "art";
  if (/qa|测试|验收|test/i.test(roleLabel)) return "qa";
  return null;
}

function toKnowledgeItemRef(item: ProjectKnowledgeItem): KnowledgeItemRef {
  return {
    path: item.path,
    name: item.name,
    title: item.title,
    category: item.category,
    kind: item.kind,
    ...(item.rawUrl ? { rawUrl: item.rawUrl } : {}),
    docStatus: item.docStatus,
    sourceGroup: item.sourceGroup,
    docType: item.docType,
    admissionStatus: item.admissionStatus,
  };
}

function toExcludedCandidate(
  item: ProjectKnowledgeItem,
): ExcludedKnowledgeCandidate {
  return {
    path: item.path,
    name: item.name,
    title: item.title,
    category: item.category,
    kind: item.kind,
    docType: item.docType,
    exclusionReason: item.exclusionReason ?? "process_artifact_pattern",
    exclusionDetail:
      item.exclusionDetail ?? "过程产物或中间报告，未纳入核心 Wiki",
    ...(item.rawUrl ? { rawUrl: item.rawUrl } : {}),
    sizeBytes: item.sizeBytes,
    updatedAt: item.updatedAt,
    excerpt: item.excerpt,
    producedByJobId: item.producedByJobId ?? null,
    producedByRole: item.producedByRole ?? null,
    producedByTitle: item.producedByTitle ?? null,
  };
}

export function linkJobsToKnowledge(
  jobs: KnowledgeJobInput[],
  items: ProjectKnowledgeItem[],
): Map<
  string,
  { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
> {
  const result = new Map<
    string,
    { deliverables: KnowledgeItemRef[]; referencedDocs: KnowledgeItemRef[] }
  >();

  for (const job of jobs) {
    const deliverableMap = new Map<string, ProjectKnowledgeItem>();
    const summaryText = job.resultSummary ?? "";
    const normalizedSummary = summaryText.replace(/\\/g, "/");
    const roleCat = inferRoleCategory(job.roleLabel);
    const startAnchor = job.startedAt ?? job.createdAt;
    const endAnchor = job.finishedAt ?? Date.now();

    for (const item of items) {
      if (item.isLedger) {
        continue;
      }
      const inManagedDocs =
        item.path.startsWith("docs/") ||
        item.path.startsWith(".gamestudio/docs/");
      const explicitlyMentioned =
        normalizedSummary.includes(item.path) ||
        (!isBinaryMediaKind(item.kind) &&
          inManagedDocs &&
          normalizedSummary.includes(item.name));

      const inTimeWindow =
        item.updatedAt >= startAnchor - 5_000 &&
        item.updatedAt <= endAnchor + 15_000;
      const roleDirMatch =
        roleCat !== null &&
        inTimeWindow &&
        inManagedDocs &&
        (item.category === roleCat ||
          (roleCat === "qa" &&
            /^(?:\.gamestudio\/)?docs\/screenshots\//i.test(item.path)) ||
          (roleCat === "art" &&
            /^(?:\.gamestudio\/)?docs\/art\//i.test(item.path)));

      const shouldClaimDeliverable =
        !item.producedByJobId ||
        inTimeWindow ||
        (roleCat !== null && item.category === roleCat);

      if ((explicitlyMentioned && shouldClaimDeliverable) || roleDirMatch) {
        deliverableMap.set(item.path, item);
        if (!item.producedByJobId || inTimeWindow) {
          item.producedByJobId = job.id;
          item.producedByRole = job.roleLabel;
          item.producedByTitle = job.taskTitle;
        }
      }
    }

    const referencedMap = new Map<string, ProjectKnowledgeItem>();
    const normalizedSpec = job.specMd.replace(/\\/g, "/");
    for (const item of items) {
      if (deliverableMap.has(item.path)) {
        continue;
      }
      if (normalizedSpec.includes(item.path)) {
        referencedMap.set(item.path, item);
      }
    }

    const sortRefs = (list: ProjectKnowledgeItem[]): KnowledgeItemRef[] =>
      list
        .slice()
        .sort((a, b) => {
          const aIsMedia = isBinaryMediaKind(a.kind) ? 1 : 0;
          const bIsMedia = isBinaryMediaKind(b.kind) ? 1 : 0;
          if (aIsMedia !== bIsMedia) return aIsMedia - bIsMedia;
          return a.path.localeCompare(b.path);
        })
        .map(toKnowledgeItemRef);

    result.set(job.id, {
      deliverables: sortRefs(Array.from(deliverableMap.values())),
      referencedDocs: sortRefs(Array.from(referencedMap.values())),
    });
  }

  return result;
}

export function scanProjectKnowledge(
  projectId: string,
  workspaceRoot: string | null,
  jobs: KnowledgeJobInput[] = [],
  options?: ScanKnowledgeOptions,
): ProjectKnowledgeListing {
  const counts: Record<KnowledgeCategory | "all", number> = {
    all: 0,
    design: 0,
    tech: 0,
    art: 0,
    qa: 0,
    general: 0,
  };
  const lifecycleCounts: Record<KnowledgeDocStatus, number> = {
    canonical: 0,
    draft: 0,
    superseded: 0,
    archived: 0,
  };
  const sourceCounts: Record<KnowledgeSourceGroup, number> = {
    ledger: 0,
    docs: 0,
    superpowers: 0,
    root: 0,
  };
  const kindCounts: Record<KnowledgeFileKind, number> = {
    markdown: 0,
    json: 0,
    text: 0,
    image: 0,
    video: 0,
    audio: 0,
  };

  const emptyGovernance = (): KnowledgeGovernanceSummary => ({
    totalScanned: 0,
    admittedCount: 0,
    excludedCount: 0,
    excludedByReason: {
      excluded_directory: 0,
      task_report_pattern: 0,
      process_artifact_pattern: 0,
      explicit_frontmatter: 0,
      non_core_asset: 0,
      legacy_unstandardized: 0,
    },
    excludedItems: [],
  });

  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return {
      workspaceRoot,
      counts,
      lifecycleCounts,
      sourceCounts,
      kindCounts,
      governance: emptyGovernance(),
      items: [],
    };
  }

  const rootRealPath = fs.realpathSync(workspaceRoot);
  const manifest = loadManifestForKnowledge(rootRealPath);
  const visitedDirInodes = new Set<string>();
  const seenFiles = new Set<string>();
  const allScannedItems: ProjectKnowledgeItem[] = [];
  const fileKey = (relPath: string) =>
    process.platform === "darwin" || process.platform === "win32"
      ? relPath.toLowerCase()
      : relPath;

  for (const rootFile of [...ROOT_DOC_FILES, ...ROOT_EXCLUDED_DOC_FILES]) {
    const abs = path.join(rootRealPath, rootFile);
    if (fs.existsSync(abs)) {
      const item = buildKnowledgeItem(projectId, rootRealPath, abs, manifest);
      if (item && !seenFiles.has(fileKey(item.path))) {
        seenFiles.add(fileKey(item.path));
        allScannedItems.push(item);
      }
    }
  }

  const managedAgentsAbs = path.join(rootRealPath, ".gamestudio", "AGENTS.md");
  if (fs.existsSync(managedAgentsAbs)) {
    const item = buildKnowledgeItem(
      projectId,
      rootRealPath,
      managedAgentsAbs,
      manifest,
    );
    if (item && !seenFiles.has(fileKey(item.path))) {
      seenFiles.add(fileKey(item.path));
      allScannedItems.push(item);
    }
  }

  // 纳入标准结构清单登记的根目录散落老文档（含显式准入与显式隔离项）
  if (manifest) {
    for (const listedRel of [
      ...manifest.wikiRules.admittedPaths,
      ...manifest.wikiRules.quarantinedPaths,
    ]) {
      const norm = normalizeRelPath(listedRel);
      if (!norm || norm.includes("/")) continue;
      const abs = path.resolve(rootRealPath, norm);
      if (isContainedPath(rootRealPath, abs) && fs.existsSync(abs)) {
        const item = buildKnowledgeItem(projectId, rootRealPath, abs, manifest);
        if (item && !seenFiles.has(fileKey(item.path))) {
          seenFiles.add(fileKey(item.path));
          allScannedItems.push(item);
        }
      }
    }
  }

  const walkDir = (dirAbs: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || allScannedItems.length >= MAX_SCAN_RAW_ITEMS) {
      return;
    }
    let dirReal: string;
    let dirKey: string;
    try {
      dirReal = fs.realpathSync(dirAbs);
      const st = fs.statSync(dirReal);
      if (!st.isDirectory()) return;
      dirKey =
        st.ino > 0
          ? `${st.dev}:${st.ino}`
          : process.platform === "darwin" || process.platform === "win32"
            ? dirReal.toLowerCase()
            : dirReal;
    } catch {
      return;
    }
    if (
      !isContainedPath(rootRealPath, dirReal) ||
      visitedDirInodes.has(dirKey)
    ) {
      return;
    }
    visitedDirInodes.add(dirKey);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirReal, { withFileTypes: true });
    } catch {
      return;
    }

    // 优先扫描核心知识子目录，防止老旧项目海量过程目录挤占扫描配额
    entries.sort((a, b) => {
      const aExcluded = EXCLUDED_WIKI_DIR_RE.test(`${a.name}/`) ? 1 : 0;
      const bExcluded = EXCLUDED_WIKI_DIR_RE.test(`${b.name}/`) ? 1 : 0;
      if (aExcluded !== bExcluded) return aExcluded - bExcluded;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (allScannedItems.length >= MAX_SCAN_RAW_ITEMS) break;
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const entryAbs = path.join(dirReal, entry.name);
      if (entry.isDirectory()) {
        walkDir(entryAbs, depth + 1);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        const item = buildKnowledgeItem(projectId, rootRealPath, entryAbs, manifest);
        if (item && !seenFiles.has(fileKey(item.path))) {
          seenFiles.add(fileKey(item.path));
          allScannedItems.push(item);
        }
      }
    }
  };

  const scanSubDirs = Array.from(
    new Set([
      ...DOC_ROOT_SUBDIRS,
      ...(manifest?.extraDocDirs ?? []),
    ]),
  );

  for (const subDir of scanSubDirs) {
    const target = path.resolve(rootRealPath, subDir);
    if (
      isContainedPath(rootRealPath, target) &&
      fs.existsSync(target) &&
      fs.statSync(target).isDirectory()
    ) {
      walkDir(target, 0);
    }
  }

  if (jobs.length > 0 && allScannedItems.length > 0) {
    const linkedMap = linkJobsToKnowledge(jobs, allScannedItems);
    if (options?.outLinked) {
      for (const [jobId, refs] of linkedMap.entries()) {
        options.outLinked.set(jobId, refs);
      }
    }
  }

  const admittedItems = allScannedItems
    .filter((i) => i.admissionStatus === "admitted")
    .slice(0, MAX_SCAN_ITEMS);
  const excludedRawItems = allScannedItems
    .filter((i) => i.admissionStatus === "excluded")
    .sort((a, b) => b.updatedAt - a.updatedAt || a.path.localeCompare(b.path));

  const governance = emptyGovernance();
  governance.totalScanned = allScannedItems.length;
  governance.admittedCount = admittedItems.length;
  governance.excludedCount = excludedRawItems.length;
  for (const ex of excludedRawItems) {
    const reason = ex.exclusionReason ?? "process_artifact_pattern";
    governance.excludedByReason[reason] += 1;
  }
  governance.excludedItems = excludedRawItems
    .slice(0, MAX_GOVERNANCE_EXCLUDED_SAMPLES)
    .map(toExcludedCandidate);

  const admissionScope = options?.admission ?? "admitted";
  const items =
    admissionScope === "all"
      ? [...admittedItems, ...excludedRawItems]
      : admissionScope === "excluded"
        ? excludedRawItems
        : admittedItems;

  const lifecycleRank: Record<KnowledgeDocStatus, number> = {
    canonical: 0,
    draft: 1,
    superseded: 2,
    archived: 3,
  };
  const catRank: Record<KnowledgeCategory, number> = {
    design: 0,
    tech: 1,
    art: 2,
    qa: 3,
    general: 4,
  };
  items.sort((a, b) => {
    const mediaDiff =
      (isBinaryMediaKind(a.kind) ? 1 : 0) - (isBinaryMediaKind(b.kind) ? 1 : 0);
    if (mediaDiff !== 0) return mediaDiff;
    if (lifecycleRank[a.docStatus] !== lifecycleRank[b.docStatus]) {
      return lifecycleRank[a.docStatus] - lifecycleRank[b.docStatus];
    }
    if (catRank[a.category] !== catRank[b.category]) {
      return catRank[a.category] - catRank[b.category];
    }
    return b.updatedAt - a.updatedAt || a.path.localeCompare(b.path);
  });

  for (const item of items) {
    lifecycleCounts[item.docStatus] += 1;
    sourceCounts[item.sourceGroup] += 1;
    kindCounts[item.kind] += 1;
  }

  const baseVisible =
    options?.includeArchived === false
      ? items.filter(
          (i) => i.docStatus !== "superseded" && i.docStatus !== "archived",
        )
      : items;

  counts.all = baseVisible.length;
  for (const item of baseVisible) {
    counts[item.category] += 1;
  }

  const searchQuery = options?.q?.trim().toLowerCase() ?? "";
  let filtered = baseVisible.filter((item) => {
    if (
      options?.category &&
      options.category !== "all" &&
      item.category !== options.category
    ) {
      return false;
    }
    if (options?.status && options.status !== "all") {
      if (options.status === "active") {
        if (item.docStatus === "superseded" || item.docStatus === "archived") {
          return false;
        }
      } else if (options.status === "historical") {
        if (item.docStatus !== "superseded" && item.docStatus !== "archived") {
          return false;
        }
      } else if (item.docStatus !== options.status) {
        return false;
      }
    }
    if (options?.kind && options.kind !== "all" && item.kind !== options.kind) {
      return false;
    }
    if (
      options?.source &&
      options.source !== "all" &&
      item.sourceGroup !== options.source
    ) {
      return false;
    }
    if (
      options?.docType &&
      options.docType !== "all" &&
      item.docType !== options.docType
    ) {
      return false;
    }
    if (searchQuery) {
      const hay = `${item.title}\n${item.path}\n${item.excerpt}\n${item.producedByRole ?? ""}`.toLowerCase();
      if (!hay.includes(searchQuery)) {
        return false;
      }
    }
    return true;
  });

  if (options?.sort && options.sort !== "recommended") {
    filtered = filtered.slice().sort((a, b) => {
      switch (options.sort) {
        case "updated_desc":
          return b.updatedAt - a.updatedAt || a.path.localeCompare(b.path);
        case "updated_asc":
          return a.updatedAt - b.updatedAt || a.path.localeCompare(b.path);
        case "title_asc":
          return a.title.localeCompare(b.title, "zh-CN") || a.path.localeCompare(b.path);
        case "path_asc":
          return a.path.localeCompare(b.path);
        default:
          return 0;
      }
    });
  }

  return {
    workspaceRoot: rootRealPath,
    counts,
    lifecycleCounts,
    sourceCounts,
    kindCounts,
    governance,
    items: filtered,
  };
}

export function readKnowledgeTextFile(
  projectId: string,
  workspaceRoot: string | null,
  relPath: string,
): { item: ProjectKnowledgeItem; content: string } {
  let resolved: { rootRealPath: string; fileRealPath: string; relPath: string };
  try {
    resolved = resolveExistingKnowledgeFile(workspaceRoot, relPath);
  } catch (err) {
    const norm = validateRelativeInputPath(relPath);
    const ledgerMatch =
      /^(?:docs\/_ledger|\.gamestudio\/_?ledger)\/(CONSTRAINTS\.md|REPO_MAP\.md|STATE_DIGEST\.md)$/i.exec(
        norm,
      );
    if (
      err instanceof ServiceError &&
      err.code === "KNOWLEDGE_FILE_NOT_FOUND" &&
      ledgerMatch?.[1]
    ) {
      const canonicalFileName =
        ledgerMatch[1].toUpperCase() === "CONSTRAINTS.MD"
          ? "CONSTRAINTS.md"
          : ledgerMatch[1].toUpperCase() === "REPO_MAP.MD"
            ? "REPO_MAP.md"
            : "STATE_DIGEST.md";
      const altRel = norm.toLowerCase().startsWith("docs/_ledger/")
        ? `.gamestudio/ledger/${canonicalFileName}`
        : `docs/_ledger/${canonicalFileName}`;
      resolved = resolveExistingKnowledgeFile(workspaceRoot, altRel);
    } else {
      throw err;
    }
  }
  const { rootRealPath, fileRealPath } = resolved;
  const manifest = loadManifestForKnowledge(rootRealPath);
  const item = buildKnowledgeItem(
    projectId,
    rootRealPath,
    fileRealPath,
    manifest,
  );
  if (!item) {
    throw kbError(400, "UNSUPPORTED_KNOWLEDGE_FILE", "不支持查看该文件格式");
  }
  if (isBinaryMediaKind(item.kind)) {
    throw kbError(400, "BINARY_KNOWLEDGE_FILE", "图片与音视频媒体资源请使用 raw 接口加载");
  }
  const stat = fs.statSync(fileRealPath);
  if (stat.size > MAX_TEXT_READ_BYTES) {
    throw kbError(413, "KNOWLEDGE_FILE_TOO_LARGE", "文档体积超过 512KB 阅读上限");
  }
  const content = fs.readFileSync(fileRealPath, "utf8");
  return { item, content };
}

export function resolveKnowledgeRawFile(
  workspaceRoot: string | null,
  relPath: string,
): {
  absPath: string;
  mimeType: string;
  sizeBytes: number;
  fileName: string;
  isDownloadAttachment: boolean;
} {
  const { fileRealPath } = resolveExistingKnowledgeFile(workspaceRoot, relPath);
  const ext = path.extname(fileRealPath).toLowerCase();
  const mediaMime =
    IMAGE_MIME_TYPES[ext] ?? VIDEO_MIME_TYPES[ext] ?? AUDIO_MIME_TYPES[ext];
  const attachmentMime = ATTACHMENT_MIME_TYPES[ext];
  const mimeType = mediaMime ?? attachmentMime;
  if (!mimeType) {
    throw kbError(
      400,
      "UNSUPPORTED_MEDIA_TYPE",
      "仅允许预览受支持的图片、音视频与安全附件资源",
    );
  }
  const stat = fs.statSync(fileRealPath);
  return {
    absPath: fileRealPath,
    mimeType,
    sizeBytes: stat.size,
    fileName: path.basename(fileRealPath),
    isDownloadAttachment: !mediaMime,
  };
}

export function writeKnowledgeTextFile(
  projectId: string,
  workspaceRoot: string | null,
  input: {
    category: KnowledgeCategory;
    fileName: string;
    content: string;
    docType?: KnowledgeDocType;
  },
): { item: ProjectKnowledgeItem; content: string } {
  if (!workspaceRoot) {
    throw kbError(400, "WORKSPACE_NOT_FOUND", "当前项目未配置本地 Wiki 目录");
  }
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const rootRealPath = fs.realpathSync(workspaceRoot);

  const trimmedName = input.fileName.trim();
  if (
    !trimmedName ||
    trimmedName.includes("/") ||
    trimmedName.includes("\\") ||
    trimmedName.includes("..") ||
    !/^[a-zA-Z0-9\u4e00-\u9fa5._-]+$/.test(trimmedName)
  ) {
    throw kbError(
      400,
      "INVALID_FILE_NAME",
      "文件名仅允许中文、字母、数字、点、下划线与连字符",
    );
  }
  const ext = path.extname(trimmedName).toLowerCase();
  const safeName =
    ext === ".md" || ext === ".json" || ext === ".txt"
      ? trimmedName
      : ext === ""
        ? `${trimmedName}.md`
        : "";
  if (!safeName) {
    throw kbError(
      400,
      "INVALID_FILE_EXTENSION",
      "新建 Wiki 文档仅支持 .md / .json / .txt 格式",
    );
  }

  let finalContent = input.content;
  if (
    safeName.toLowerCase().endsWith(".md") &&
    input.docType &&
    !/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(finalContent)
  ) {
    const isCore = CORE_DOC_TYPES.has(input.docType);
    finalContent = [
      "---",
      "status: canonical",
      `doc_type: ${input.docType}`,
      `wiki: ${isCore ? "true" : "false"}`,
      "---",
      "",
      finalContent,
    ].join("\n");
  }

  if (Buffer.byteLength(finalContent, "utf8") > MAX_TEXT_WRITE_BYTES) {
    throw kbError(413, "KNOWLEDGE_FILE_TOO_LARGE", "文档内容超过 512KB 上限");
  }

  const docsRootRel = resolvePreferredWikiDocsRootRel(rootRealPath);
  const subDirRel =
    input.category === "general"
      ? docsRootRel
      : path.join(docsRootRel, input.category);
  const targetDir = path.resolve(rootRealPath, subDirRel);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetDirReal = fs.realpathSync(targetDir);
  if (!isContainedPath(rootRealPath, targetDirReal)) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "目标目录越界");
  }

  const targetFile = path.join(targetDirReal, safeName);
  if (fs.existsSync(targetFile) && fs.lstatSync(targetFile).isSymbolicLink()) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "禁止覆盖符号链接文件");
  }
  fs.writeFileSync(targetFile, finalContent, "utf8");
  invalidateKnowledgeFileCache(targetFile);

  const item = buildKnowledgeItem(projectId, rootRealPath, targetFile);
  if (!item) {
    throw kbError(500, "KNOWLEDGE_WRITE_FAILED", "保存 Wiki 文档失败");
  }
  return { item, content: finalContent };
}

function upsertMarkdownFrontmatterStatus(
  raw: string,
  status: KnowledgeDocStatus,
  supersededBy?: string,
): string {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
  const nowIso = new Date().toISOString();
  if (fmMatch) {
    const lines = fmMatch[1]!.split(/\r?\n/).filter((line) => {
      const k = line.split(":")[0]?.trim().toLowerCase();
      return k !== "status" && k !== "superseded_by" && k !== "updated_at";
    });
    lines.push(`status: ${status}`);
    if (supersededBy?.trim()) {
      lines.push(`superseded_by: ${supersededBy.trim()}`);
    }
    lines.push(`updated_at: ${nowIso}`);
    const body = raw.slice(fmMatch[0].length);
    return `---\n${lines.join("\n")}\n---\n${body}`;
  }
  const extra = [
    `status: ${status}`,
    ...(supersededBy?.trim() ? [`superseded_by: ${supersededBy.trim()}`] : []),
    `updated_at: ${nowIso}`,
  ];
  return `---\n${extra.join("\n")}\n---\n\n${raw}`;
}

/** 更新知识库文档生命周期状态（canonical / draft / superseded / archived） */
export function updateKnowledgeDocStatus(
  projectId: string,
  workspaceRoot: string | null,
  relPath: string,
  status: KnowledgeDocStatus,
  supersededBy?: string,
): { item: ProjectKnowledgeItem; content: string } {
  const { rootRealPath, fileRealPath } = resolveExistingKnowledgeFile(
    workspaceRoot,
    relPath,
  );
  if (fs.lstatSync(fileRealPath).isSymbolicLink()) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "禁止修改符号链接文件");
  }
  const existing = buildKnowledgeItem(projectId, rootRealPath, fileRealPath);
  if (!existing || existing.kind !== "markdown") {
    throw kbError(
      400,
      "UNSUPPORTED_LIFECYCLE_FILE",
      "仅 Markdown 文档支持 Frontmatter 生命周期状态切换",
    );
  }
  const raw = fs.readFileSync(fileRealPath, "utf8");
  const nextContent = upsertMarkdownFrontmatterStatus(raw, status, supersededBy);
  fs.writeFileSync(fileRealPath, nextContent, "utf8");
  invalidateKnowledgeFileCache(fileRealPath);
  const updated = buildKnowledgeItem(projectId, rootRealPath, fileRealPath);
  if (!updated) {
    throw kbError(500, "KNOWLEDGE_WRITE_FAILED", "更新文档状态失败");
  }
  return { item: updated, content: nextContent };
}

function upsertMarkdownFrontmatterAdmission(
  raw: string,
  admitted: boolean,
  docType: KnowledgeDocType,
): string {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
  const nowIso = new Date().toISOString();
  if (fmMatch) {
    const lines = fmMatch[1]!.split(/\r?\n/).filter((line) => {
      const k = line.split(":")[0]?.trim().toLowerCase();
      return (
        k !== "wiki" &&
        k !== "admission" &&
        k !== "doc_type" &&
        k !== "doctype" &&
        k !== "updated_at"
      );
    });
    lines.push(`wiki: ${admitted ? "true" : "false"}`);
    lines.push(`doc_type: ${docType}`);
    lines.push(`updated_at: ${nowIso}`);
    const body = raw.slice(fmMatch[0].length);
    return `---\n${lines.join("\n")}\n---\n${body}`;
  }
  const extra = [
    ...(admitted ? ["status: canonical"] : []),
    `wiki: ${admitted ? "true" : "false"}`,
    `doc_type: ${docType}`,
    `updated_at: ${nowIso}`,
  ];
  return `---\n${extra.join("\n")}\n---\n\n${raw}`;
}

/** 显式变更 Markdown 文档的 Wiki 准入状态（提权纳入 Wiki 或移出归为过程/任务报告） */
export function updateKnowledgeDocAdmission(
  projectId: string,
  workspaceRoot: string | null,
  relPath: string,
  admitted: boolean,
  docType?: KnowledgeDocType,
): { item: ProjectKnowledgeItem; content: string } {
  const { rootRealPath, fileRealPath } = resolveExistingKnowledgeFile(
    workspaceRoot,
    relPath,
  );
  if (fs.lstatSync(fileRealPath).isSymbolicLink()) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "禁止修改符号链接文件");
  }
  const existing = buildKnowledgeItem(projectId, rootRealPath, fileRealPath);
  if (!existing || existing.kind !== "markdown") {
    throw kbError(
      400,
      "UNSUPPORTED_ADMISSION_FILE",
      "仅 Markdown 文档支持 Frontmatter 准入边界切换",
    );
  }
  if (existing.isLedger) {
    throw kbError(
      400,
      "PROTECTED_LEDGER_FILE",
      "核心三账本属于项目基础记忆，不可移出 Wiki",
    );
  }
  const resolvedDocType: KnowledgeDocType =
    docType ??
    (admitted
      ? inferCoreDocType(existing.path, existing.category)
      : existing.docType === "task_report"
        ? "task_report"
        : "process_artifact");
  const raw = fs.readFileSync(fileRealPath, "utf8");
  const nextContent = upsertMarkdownFrontmatterAdmission(
    raw,
    admitted,
    resolvedDocType,
  );
  fs.writeFileSync(fileRealPath, nextContent, "utf8");
  invalidateKnowledgeFileCache(fileRealPath);
  const updated = buildKnowledgeItem(projectId, rootRealPath, fileRealPath);
  if (!updated) {
    throw kbError(500, "KNOWLEDGE_WRITE_FAILED", "更新文档准入状态失败");
  }
  return { item: updated, content: nextContent };
}

const MAX_KNOWLEDGE_PUT_BYTES = 512 * 1024;

const KNOWLEDGE_EDITABLE_EXTS = new Set([
  ".md",
  ".json",
  ".txt",
  ".yaml",
  ".yml",
  ".csv",
]);

const KNOWLEDGE_DELETABLE_EXTS = new Set([
  ...KNOWLEDGE_EDITABLE_EXTS,
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
  ".bmp",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".ogv",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".flac",
  ".opus",
]);

async function resolveExistingKnowledgeTargetAsync(
  workspaceRoot: string | null,
  rawRelPath: string,
): Promise<{
  workspaceRoot: string;
  rootReal: string;
  fileReal: string;
  canonicalRel: string;
}> {
  if (!workspaceRoot) {
    throw kbError(400, "WORKSPACE_NOT_FOUND", "当前项目未配置有效的本地 Wiki 目录");
  }
  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.stat(workspaceRoot);
  } catch {
    throw kbError(400, "WORKSPACE_NOT_FOUND", "当前项目未配置有效的本地 Wiki 目录");
  }
  if (!rootStat.isDirectory()) {
    throw kbError(400, "WORKSPACE_NOT_FOUND", "当前项目未配置有效的本地 Wiki 目录");
  }

  const normalized = rawRelPath.replace(/\\/g, "/").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw kbError(400, "INVALID_KNOWLEDGE_PATH", "非法的文档相对路径");
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw kbError(400, "INVALID_KNOWLEDGE_PATH", "非法的文档相对路径");
  }

  const rootReal = await fs.promises.realpath(workspaceRoot);
  const candidateAbs = path.resolve(rootReal, normalized);
  if (!isContainedPath(rootReal, candidateAbs)) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "目标文档路径越界");
  }

  let lstat: fs.Stats;
  try {
    lstat = await fs.promises.lstat(candidateAbs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw kbError(404, "KNOWLEDGE_FILE_NOT_FOUND", "目标 Wiki 文档不存在");
    }
    throw err;
  }
  if (lstat.isSymbolicLink()) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "禁止修改或删除符号链接文件");
  }
  if (!lstat.isFile()) {
    throw kbError(400, "INVALID_KNOWLEDGE_PATH", "目标路径不是普通文件");
  }

  const fileReal = await fs.promises.realpath(candidateAbs);
  if (!isContainedPath(rootReal, fileReal)) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "目标文档路径越界");
  }

  const canonicalRel = path.relative(rootReal, fileReal).replace(/\\/g, "/");
  const lower = canonicalRel.toLowerCase();
  if (
    lower === ".git" ||
    lower.startsWith(".git/") ||
    lower === "node_modules" ||
    lower.startsWith("node_modules/") ||
    isGamestudioRuntimeRelPath(canonicalRel)
  ) {
    throw kbError(403, "FORBIDDEN_KNOWLEDGE_PATH", "禁止修改或删除系统/运行态目录文件");
  }

  return { workspaceRoot, rootReal, fileReal, canonicalRel };
}

/** 异步就地更新现有知识库文本文档（严格防路径穿越与符号链接越界） */
export async function updateKnowledgeTextFileAsync(
  projectId: string,
  workspaceRoot: string | null,
  relPath: string,
  content: string,
): Promise<{ item: ProjectKnowledgeItem; content: string }> {
  const target = await resolveExistingKnowledgeTargetAsync(workspaceRoot, relPath);
  const ext = path.extname(target.canonicalRel).toLowerCase();
  if (!KNOWLEDGE_EDITABLE_EXTS.has(ext)) {
    throw kbError(
      400,
      "UNSUPPORTED_KNOWLEDGE_FILE",
      "仅支持就地编辑 Markdown、JSON、TXT、YAML 或 CSV 文本类文档",
    );
  }
  if (Buffer.byteLength(content, "utf8") > MAX_KNOWLEDGE_PUT_BYTES) {
    throw kbError(413, "KNOWLEDGE_FILE_TOO_LARGE", "文档内容超过 512KB 上限");
  }
  await fs.promises.writeFile(target.fileReal, content, "utf8");
  invalidateKnowledgeFileCache(target.fileReal);
  return readKnowledgeTextFile(projectId, target.workspaceRoot, target.canonicalRel);
}

/** 异步删除知识库受支持文档或媒体资源（硬性保护核心三账本并防路径穿越） */
export async function deleteKnowledgeFileAsync(
  workspaceRoot: string | null,
  relPath: string,
): Promise<{ ok: true; deletedPath: string }> {
  const preNormalized = relPath.replace(/\\/g, "/").trim();
  if (
    isLedgerRelPath(preNormalized) ||
    /^(?:docs\/_ledger|\.gamestudio\/_?ledger)\/(?:CONSTRAINTS|REPO_MAP|STATE_DIGEST)\.md$/i.test(
      preNormalized,
    )
  ) {
    throw kbError(
      403,
      "PROTECTED_LEDGER_FILE",
      "核心三账本（硬约束 / 活地图 / 状态摘要）受系统保护，禁止删除",
    );
  }
  const target = await resolveExistingKnowledgeTargetAsync(workspaceRoot, relPath);
  if (
    isLedgerRelPath(target.canonicalRel) ||
    /^(?:docs\/_ledger|\.gamestudio\/_?ledger)\/(?:CONSTRAINTS|REPO_MAP|STATE_DIGEST)\.md$/i.test(
      target.canonicalRel,
    )
  ) {
    throw kbError(
      403,
      "PROTECTED_LEDGER_FILE",
      "核心三账本（硬约束 / 活地图 / 状态摘要）受系统保护，禁止删除",
    );
  }
  const ext = path.extname(target.canonicalRel).toLowerCase();
  if (!KNOWLEDGE_DELETABLE_EXTS.has(ext)) {
    throw kbError(
      400,
      "UNSUPPORTED_KNOWLEDGE_FILE",
      "仅允许通过 Wiki 接口删除受支持的文档或媒体资产文件",
    );
  }
  await fs.promises.unlink(target.fileReal);
  invalidateKnowledgeFileCache(target.fileReal);
  return { ok: true, deletedPath: target.canonicalRel };
}

export function buildKnowledgeIndexMarkdown(
  workspaceRoot: string | null,
): string {
  const listing = scanProjectKnowledge("", workspaceRoot);
  const archivedCount = listing.items.filter(
    (i) => i.docStatus === "superseded" || i.docStatus === "archived",
  ).length;
  const excludedProcessCount = listing.governance?.excludedCount ?? 0;
  const activeTextDocs = listing.items
    .filter(
      (i) =>
        !isBinaryMediaKind(i.kind) &&
        !i.isLedger &&
        i.docStatus !== "superseded" &&
        i.docStatus !== "archived",
    )
    .slice(0, 25);
  const imageCount = listing.items.filter(
    (i) => i.kind === "image" && i.docStatus !== "archived",
  ).length;

  if (activeTextDocs.length === 0 && imageCount === 0) {
    return "_当前项目 Wiki 尚未沉淀现行核心知识文档（仅策划案、核心决策、架构设计思路、UI/美术规范与长期基线进入 Wiki；单次任务过程报告请写入结构化任务报告体系）。_";
  }

  const labels: Array<{ key: KnowledgeCategory; title: string }> = [
    { key: "design", title: "策划案与数值设计（GDD）" },
    { key: "tech", title: "架构设计与核心技术规范" },
    { key: "art", title: "美术与 UI 设计规范" },
    { key: "qa", title: "质量验证基线" },
    { key: "general", title: "核心决策与项目指南" },
  ];

  const lines: string[] = [];
  for (const { key, title } of labels) {
    const group = activeTextDocs.filter((d) => d.category === key);
    if (group.length === 0) continue;
    lines.push(`- **${title}**:`);
    for (const doc of group) {
      const statusTag = doc.docStatus === "draft" ? " `[草案]`" : "";
      lines.push(`  - \`${doc.path}\` — ${doc.title}${statusTag}`);
    }
  }
  if (imageCount > 0) {
    lines.push(
      `- **正式视觉参考图**: 共 ${imageCount} 张（位于 \`docs/art/\`）`,
    );
  }
  if (archivedCount > 0 || excludedProcessCount > 0) {
    const notes: string[] = [];
    if (excludedProcessCount > 0) {
      notes.push(`已按准入边界隔离 ${excludedProcessCount} 份任务/过程报告`);
    }
    if (archivedCount > 0) {
      notes.push(`已自动过滤 ${archivedCount} 份历史已替代/归档文档`);
    }
    lines.push(`- _（${notes.join("，")}）_`);
  }
  return lines.join("\n");
}

export function buildRoleKnowledgeContract(roleLabel: string): string {
  const roleCat = inferRoleCategory(roleLabel);
  const sharedBoundary =
    "- **Wiki 准入边界**：仅最终固化的核心知识资产（策划案、核心决策、长期架构设计、UI/美术规范、验证基线）可写入 `docs/` 并标注 Frontmatter（`status: canonical` + `doc_type`）；单次任务的决策记录、实施方案、技术选型理由、验收流水与过程总结**严禁**作为散落过程报告写入 Wiki，须通过 `worker_report` / `worker_request_merge` 的 `taskReport` 结构化提交，自动收口至项目任务报告体系。";
  switch (roleCat) {
    case "design":
      return [
        "- 在动工前先阅读「项目 Wiki 依据」中的已有文档，保持概念与数值连贯；",
        "- 最终固化的策划案与核心数值规范沉淀至 `docs/design/`（标注 `doc_type: gdd`）；",
        sharedBoundary,
      ].join("\n");
    case "tech":
      return [
        "- 动工前必须先通读 Wiki 里的策划案与架构规范，严格按现行约定实现；",
        "- 仅当引入或演进长期系统架构规范时更新 `docs/tech/` 架构文档（标注 `doc_type: architecture`）；本次任务的实施细节、技术选型理由与验证结果全部通过结构化 `taskReport` 提交；",
        sharedBoundary,
      ].join("\n");
    case "art":
      return [
        "- 动工前必须先读取策划案与 UI 设计规范中关于主题、色彩、尺寸与功能约定；",
        "- 正式 UI/美术设计规范与参考图写入 `docs/art/`（标注 `doc_type: design_system`），单次制作过程与中间验证截图归入任务报告 `taskReport`；",
        sharedBoundary,
      ].join("\n");
    case "qa":
      return [
        "- 验收前必须先读取 Wiki 里的策划案、架构规范与验证基线；",
        "- 长期通用验证基线沉淀在 `docs/qa/`（标注 `doc_type: baseline`），单次任务的测试矩阵、通过/失败证据与截图归入结构化任务报告 `taskReport`；",
        sharedBoundary,
      ].join("\n");
    default:
      return [
        "- 动工前先通读项目 Wiki 既有核心文档；",
        sharedBoundary,
      ].join("\n");
  }
}
