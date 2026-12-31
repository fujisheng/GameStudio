import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  ApplyProjectStandardizationBodySchema,
  ProjectStructureManifestSchema,
  type ApplyProjectStandardizationBody,
  type ClassifiedDocRole,
  type ClassifiedProjectDoc,
  type KnowledgeCategory,
  type KnowledgeDocType,
  type KnowledgeFileKind,
  type LegacyDocDisposition,
  type ProjectEngineType,
  type ProjectStructureAudit,
  type ProjectStructureManifest,
  type ProtectedZone,
  type ProtectedZoneKind,
  type StandardizationApplyResult,
  type StandardizationBackupSummary,
  type StandardizationCheckItem,
  type StandardizationGrade,
  type StandardizationMode,
  type StandardizationRollbackResult,
} from "@gamestudio/protocol";
import { ServiceError } from "./json-helpers.js";
import {
  BACKUPS_DIR_REL,
  CANONICAL_LEDGER_DIR_REL,
  GAMESTUDIO_GIT_EXCLUDE_ENTRIES,
  GATE_REL_PATH,
  MANIFEST_REL_PATH,
  TASK_REPORTS_DIR_REL,
  ensureProjectGitExcludeEntries,
  isLedgerRelPath,
  resolveAgentsGuideLocation,
  resolveGitExcludePath,
  resolveLedgerDirRel,
} from "./gamestudio-paths.js";
import { detectEngineType, scanLocalProject } from "./local-skill-scanner.js";
import {
  classifyKnowledgeCategory,
  evaluateWikiAdmission,
} from "./project-knowledge-service.js";
import {
  ensureProjectLedgers,
  refreshProjectRepoMap,
} from "./project-ledger-service.js";

const DOMAIN_SUBDIRS = ["design", "tech", "art", "qa"] as const;

const PROTECTED_TOP_DIRS: Readonly<
  Record<string, { kind: ProtectedZoneKind; label: string }>
> = {
  assets: { kind: "engine_assets", label: "引擎资产目录（只读保护）" },
  projectsettings: { kind: "config", label: "Unity 工程配置（只读保护）" },
  packages: { kind: "source", label: "源码/依赖包目录（只读保护）" },
  content: { kind: "engine_assets", label: "Unreal 资产内容（只读保护）" },
  source: { kind: "source", label: "源码目录（只读保护）" },
  src: { kind: "source", label: "源码目录（只读保护）" },
  apps: { kind: "source", label: "应用源码目录（只读保护）" },
  lib: { kind: "source", label: "代码库目录（只读保护）" },
  scripts: { kind: "source", label: "脚本源码目录（只读保护）" },
  scenes: { kind: "engine_assets", label: "场景资产目录（只读保护）" },
  prefabs: { kind: "engine_assets", label: "预制体资产目录（只读保护）" },
  resources: { kind: "engine_assets", label: "资源目录（只读保护）" },
  addons: { kind: "engine_assets", label: "引擎插件目录（只读保护）" },
  shaders: { kind: "engine_assets", label: "着色器目录（只读保护）" },
  client: { kind: "source", label: "客户端工程目录（只读保护）" },
  server: { kind: "source", label: "服务端工程目录（只读保护）" },
  config: { kind: "config", label: "项目配置目录（只读保护）" },
  data: { kind: "config", label: "数据与配表目录（只读保护）" },
  public: { kind: "engine_assets", label: "静态资源目录（只读保护）" },
  ".git": { kind: "vcs", label: "Git 版本库（只读保护）" },
};

const SKIP_SCAN_DIRS = new Set([
  ".git",
  ".gamestudio",
  "node_modules",
  "Library",
  "Temp",
  "dist",
  "build",
  "artifacts",
  "Logs",
  "obj",
  "Binaries",
  "Intermediate",
  "Saved",
  ".godot",
  ".import",
  ".venv",
  "__pycache__",
]);

const LEGACY_DOC_DIR_NAMES = new Set([
  "docs",
  "doc",
  "documentation",
  "wiki",
  "spec",
  "specs",
  "design",
  "gdd",
  "notes",
  "reports",
  "meetings",
  "handoff",
  "changelogs",
  "screenshots",
  "logs",
  "文档",
  "策划",
  "方案",
  "设计文档",
]);

const ROOT_ANCHOR_FILES = new Set([
  "AGENTS.md",
  "README.md",
  "GAME_DESIGN.md",
  "GDD.md",
  "ARCHITECTURE.md",
]);

const ROOT_LICENSE_RE = /^(license|copying|security|contributing|code_of_conduct)(\.md|\.txt)?$/i;

const PROCESS_OR_NOISE_HINT_RE =
  /(^|[-_./\s])(todo|changelog|changes|history|notes|note|meeting|minutes|weekly|daily|scratch|wip|tmp|temp|log|logs|debug|bugfix|hotfix|fix|fixes|sprint|delivery|rework|report|reports|handoff|retro|postmortem|verification|verify|smoke|capture|screenshot)([-_./\s]|$)|例会|纪要|周报|日报|待办|修复|排查|调试|过程|阶段报告|交付报告|验收报告|临时|草稿|会议/i;

const CORE_DOC_HINT_RE =
  /(^|[-_./\s])(gdd|game[-_ ]?design|design|gameplay|balance|narrative|product[-_ ]?plan|arch|architecture|tech|spec|rfc|protocol|schema|api|system|ui[-_ ]?design|design[-_ ]?system|art|style|asset[-_ ]?manifest|qa|baseline|runbook|guide|handbook|manual|roadmap|adr|decision|constraints|repo[-_ ]?map|overview)([-_./\s]|$)|策划|玩法|数值|世界观|剧情|架构|技术|规范|设计|美术|界面|验收|基线|指南|决策|总案|方案|系统/i;

const HISTORICAL_HINT_RE =
  /(^|\/)(superpowers|archive|archived|old|legacy|deprecated|obsolete|bak|backup)(\/|$)/i;

const DOC_TEXT_EXTS = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".csv"]);
const DOC_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const DOC_VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogv"]);
const DOC_AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"]);
const MAX_SCAN_DEPTH = 4;
const MAX_CLASSIFIED_DOCS = 250;
const MAX_READ_BYTES = 256 * 1024;

interface BackupFileRecord {
  relPath: string;
  backupRelPath: string;
}

interface BackupMoveRecord {
  from: string;
  to: string;
  backupRelPath: string;
}

interface BackupManifestFile {
  runId: string;
  createdAt: number;
  mode: StandardizationMode;
  createdFiles: string[];
  createdDirs: string[];
  modifiedFiles: BackupFileRecord[];
  movedFiles: BackupMoveRecord[];
  previousManifestBackupRelPath: string | null;
  rolledBackAt: number | null;
}

function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isContained(rootReal: string, targetPath: string): boolean {
  const prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  return targetPath === rootReal || targetPath.startsWith(prefix);
}

function caseKey(relPath: string): string {
  const norm = normalizeRelPath(relPath);
  return process.platform === "darwin" || process.platform === "win32"
    ? norm.toLowerCase()
    : norm;
}

function classifyKind(fileName: string): KnowledgeFileKind | null {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".md") return "markdown";
  if (ext === ".json") return "json";
  if (DOC_TEXT_EXTS.has(ext)) return "text";
  if (DOC_IMAGE_EXTS.has(ext)) return "image";
  if (DOC_VIDEO_EXTS.has(ext)) return "video";
  if (DOC_AUDIO_EXTS.has(ext)) return "audio";
  return null;
}

function isBinaryMediaKind(kind: KnowledgeFileKind): boolean {
  return kind === "image" || kind === "video" || kind === "audio";
}

function isSameInode(pathA: string, pathB: string): boolean {
  try {
    if (!fs.existsSync(pathA) || !fs.existsSync(pathB)) {
      return false;
    }
    const stA = fs.statSync(pathA);
    const stB = fs.statSync(pathB);
    return stA.ino > 0 && stA.dev === stB.dev && stA.ino === stB.ino;
  } catch {
    return false;
  }
}

function parseFrontmatterFlags(raw: string): {
  hasFrontmatter: boolean;
  status?: "canonical" | "draft" | "superseded" | "archived";
  wiki?: boolean;
  admission?: "admitted" | "excluded";
  docType?: KnowledgeDocType;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match?.[1]) {
    return { hasFrontmatter: false };
  }
  const out: {
    hasFrontmatter: boolean;
    status?: "canonical" | "draft" | "superseded" | "archived";
    wiki?: boolean;
    admission?: "admitted" | "excluded";
    docType?: KnowledgeDocType;
  } = { hasFrontmatter: true };

  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/);
    if (!kv?.[1] || !kv[2]) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].replace(/^['"]|['"]$/g, "").trim();
    const lower = val.toLowerCase();
    if (
      key === "status" &&
      (val === "canonical" || val === "draft" || val === "superseded" || val === "archived")
    ) {
      out.status = val;
    } else if (key === "wiki") {
      if (lower === "true" || lower === "yes" || lower === "1") out.wiki = true;
      if (lower === "false" || lower === "no" || lower === "0") out.wiki = false;
    } else if (key === "admission") {
      if (lower === "admitted" || lower === "excluded") out.admission = lower;
    } else if (key === "doc_type" || key === "doctype") {
      if (
        lower === "gdd" ||
        lower === "decision" ||
        lower === "architecture" ||
        lower === "design_system" ||
        lower === "baseline" ||
        lower === "reference" ||
        lower === "task_report" ||
        lower === "process_artifact"
      ) {
        out.docType = lower;
      }
    }
  }
  return out;
}

function extractTitle(fileName: string, kind: KnowledgeFileKind, raw: string): string {
  if (kind === "markdown") {
    const h1 = raw.match(/^#\s+(.+)$/m);
    if (h1?.[1]?.trim()) {
      return h1[1].trim().slice(0, 120);
    }
  }
  return fileName;
}

function inferCategoryForLegacyDoc(relPath: string, title: string): KnowledgeCategory {
  const byPath = classifyKnowledgeCategory(relPath);
  if (byPath !== "general") {
    return byPath;
  }
  const combined = `${relPath}\n${title}`;
  if (/策划|玩法|数值|关卡|剧情|世界观|经济|gdd|gameplay|balance|narrative|product[-_ ]?plan/i.test(combined)) {
    return "design";
  }
  if (/架构|服务端|客户端|技术|接口|协议|数据库|引擎|同步|arch|server|client|protocol|schema|api|tech|engineering/i.test(combined)) {
    return "tech";
  }
  if (/美术|视觉|画风|UI|动效|配色|资产|icon|art|visual|style|ui-design|design-system/i.test(combined)) {
    return "art";
  }
  if (/测试|验收|质量|基线|回归|qa|test|verify|verification|baseline/i.test(combined)) {
    return "qa";
  }
  return "general";
}

function inferDocTypeForCategory(
  relPath: string,
  category: KnowledgeCategory,
  role: ClassifiedDocRole,
): KnowledgeDocType {
  if (role === "task_report") return "task_report";
  if (role === "process_artifact" || role === "unclassified_legacy") {
    return "process_artifact";
  }
  const lower = relPath.toLowerCase();
  if (/constraints|decision|adr|boundary/.test(lower)) return "decision";
  if (category === "design") return "gdd";
  if (category === "tech") return "architecture";
  if (category === "art") return "design_system";
  if (
    category === "qa" ||
    /^(?:\.gamestudio\/)?agents\.md$/i.test(relPath) ||
    /^readme\.md$/i.test(relPath)
  ) {
    return "baseline";
  }
  return "reference";
}

function isProtectedPath(relPath: string): boolean {
  const norm = normalizeRelPath(relPath);
  const firstSeg = norm.split("/")[0]?.toLowerCase() ?? "";
  if (firstSeg === "client" && /^client\/docs(\/|$)/i.test(norm)) {
    return false;
  }
  return firstSeg in PROTECTED_TOP_DIRS;
}

function isStandardDocsLocation(relPath: string): boolean {
  const norm = normalizeRelPath(relPath);
  if (
    ROOT_ANCHOR_FILES.has(norm) ||
    ROOT_ANCHOR_FILES.has(norm.toUpperCase()) ||
    /^\.gamestudio\/agents\.md$/i.test(norm)
  ) {
    return true;
  }
  return /^(?:\.gamestudio\/)?docs\/(_ledger|design|tech|art|qa|archive|superpowers)\//i.test(
    norm,
  ) || /^\.gamestudio\/ledger\//i.test(norm);
}

function countFilesBounded(dirAbs: string, limit = 500, depth = 0): number {
  if (depth > 3 || limit <= 0) return 0;
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (total >= limit) break;
    if (SKIP_SCAN_DIRS.has(entry.name)) continue;
    if (entry.isFile()) {
      total += 1;
    } else if (entry.isDirectory()) {
      total += countFilesBounded(
        path.join(dirAbs, entry.name),
        limit - total,
        depth + 1,
      );
    }
  }
  return total;
}

/** 安全读取 `.gamestudio/project.json` 标准结构清单 */
export function readProjectStructureManifest(
  workspaceRoot: string | null,
): ProjectStructureManifest | null {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
    return null;
  }
  try {
    const rootReal = fs.realpathSync(workspaceRoot);
    const candidate = path.join(rootReal, MANIFEST_REL_PATH);
    if (!fs.existsSync(candidate) || fs.lstatSync(candidate).isSymbolicLink()) {
      return null;
    }
    const realFile = fs.realpathSync(candidate);
    if (!isContained(rootReal, realFile)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(realFile, "utf8"));
    const result = ProjectStructureManifestSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function readBackupSummaries(rootReal: string): StandardizationBackupSummary[] {
  const backupsRoot = path.join(rootReal, BACKUPS_DIR_REL);
  if (!fs.existsSync(backupsRoot)) {
    return [];
  }
  const list: StandardizationBackupSummary[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(backupsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(backupsRoot, entry.name, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      if (fs.lstatSync(manifestPath).isSymbolicLink()) continue;
      const raw = JSON.parse(
        fs.readFileSync(manifestPath, "utf8"),
      ) as Partial<BackupManifestFile>;
      if (!raw.runId || typeof raw.createdAt !== "number" || !raw.mode) {
        continue;
      }
      list.push({
        runId: raw.runId,
        createdAt: raw.createdAt,
        mode: raw.mode,
        createdCount: Array.isArray(raw.createdFiles) ? raw.createdFiles.length : 0,
        modifiedCount: Array.isArray(raw.modifiedFiles)
          ? raw.modifiedFiles.length
          : 0,
        movedCount: Array.isArray(raw.movedFiles) ? raw.movedFiles.length : 0,
        rolledBackAt:
          typeof raw.rolledBackAt === "number" ? raw.rolledBackAt : null,
      });
    } catch {
      // 忽略损坏备份元数据
    }
  }
  return list.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
}

function hasGitExcludeConfigured(rootReal: string): boolean {
  const excludePath = resolveGitExcludePath(rootReal);
  if (!excludePath || !fs.existsSync(excludePath)) return false;
  try {
    const lines = fs
      .readFileSync(excludePath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    return GAMESTUDIO_GIT_EXCLUDE_ENTRIES.every((entry) =>
      lines.includes(entry),
    );
  } catch {
    return false;
  }
}

function classifySingleDoc(
  rootReal: string,
  absFilePath: string,
): ClassifiedProjectDoc | null {
  try {
    const lstat = fs.lstatSync(absFilePath);
    if (lstat.isSymbolicLink()) {
      return null;
    }
    const realFile = fs.realpathSync(absFilePath);
    if (!isContained(rootReal, realFile)) {
      return null;
    }
    const stat = fs.statSync(realFile);
    if (!stat.isFile()) {
      return null;
    }
    const relPath = normalizeRelPath(path.relative(rootReal, realFile));
    const baseName = path.posix.basename(relPath);
    if (ROOT_LICENSE_RE.test(baseName)) {
      return null;
    }
    const kind = classifyKind(baseName);
    if (!kind) {
      return null;
    }

    let raw = "";
    if (!isBinaryMediaKind(kind) && stat.size <= MAX_READ_BYTES) {
      raw = fs.readFileSync(realFile, "utf8");
    }
    const fm = kind === "markdown" ? parseFrontmatterFlags(raw) : { hasFrontmatter: false };
    const title = extractTitle(baseName, kind, raw);
    const category = inferCategoryForLegacyDoc(relPath, title);

    // 1. Historical isolation dirs (docs/superpowers/*, docs/archive/*, old/legacy/*)
    if (
      HISTORICAL_HINT_RE.test(relPath) ||
      fm.status === "superseded" ||
      fm.status === "archived"
    ) {
      const targetPath = /^(?:\.gamestudio\/)?docs\/(superpowers|archive)\//i.test(
        relPath,
      )
        ? undefined
        : `docs/archive/${baseName}`;
      return {
        path: relPath,
        title,
        kind,
        detectedRole: "historical",
        suggestedCategory: category,
        suggestedDocType: inferDocTypeForCategory(relPath, category, "historical"),
        disposition: "archive_historical",
        ...(targetPath ? { targetPath } : {}),
        reason: "识别为历史/已替代规划文档，保持历史隔离不覆盖现行规范",
        hasFrontmatter: fm.hasFrontmatter,
      };
    }

    // 2. Delegate to canonical Wiki admission evaluator first
    const admission = evaluateWikiAdmission({
      relPath,
      title,
      kind,
      frontmatter: {
        status: fm.status,
        wiki: fm.wiki,
        admission: fm.admission,
        docType: fm.docType,
      },
    });

    if (!admission.admitted) {
      const role: ClassifiedDocRole =
        admission.docType === "task_report" ? "task_report" : "process_artifact";
      return {
        path: relPath,
        title,
        kind,
        detectedRole: role,
        suggestedCategory: category,
        suggestedDocType: admission.docType,
        disposition: "quarantine_process",
        reason:
          admission.exclusionDetail ??
          "识别为过程产物或任务报告，自动隔离出核心 Wiki",
        hasFrontmatter: fm.hasFrontmatter,
      };
    }

    // 3. Explicit frontmatter admission or core anchor / ledger files
    if (
      fm.wiki === true ||
      fm.admission === "admitted" ||
      isLedgerRelPath(relPath) ||
      /^\.gamestudio\/agents\.md$/i.test(relPath) ||
      ROOT_ANCHOR_FILES.has(relPath) ||
      ROOT_ANCHOR_FILES.has(relPath.toUpperCase())
    ) {
      return {
        path: relPath,
        title,
        kind,
        detectedRole: "core_wiki",
        suggestedCategory: category,
        suggestedDocType: admission.docType,
        disposition: "admit_core",
        reason: isLedgerRelPath(relPath)
          ? "核心三账本文件，保持标准位置"
          : "核心项目文档，准入 Wiki",
        hasFrontmatter: fm.hasFrontmatter,
      };
    }

    // 4. Additional legacy stray-file noise guard (root or non-standard dirs)
    const inStandardDir = isStandardDocsLocation(relPath);
    const stem = baseName.replace(/\.[^.]+$/, "");
    const combinedText = `${relPath}\n${title}`;
    if (
      !inStandardDir &&
      PROCESS_OR_NOISE_HINT_RE.test(`${stem}\n${title}`) &&
      !CORE_DOC_HINT_RE.test(stem)
    ) {
      return {
        path: relPath,
        title,
        kind,
        detectedRole: /report|交付|验收|修复|sprint|delivery|rework/i.test(
          combinedText,
        )
          ? "task_report"
          : "process_artifact",
        suggestedCategory: category,
        suggestedDocType: /report|交付|验收|修复|sprint|delivery|rework/i.test(
          combinedText,
        )
          ? "task_report"
          : "process_artifact",
        disposition: "quarantine_process",
        reason: "非标准目录中的过程记录/修复报告，自动隔离出核心 Wiki（归入任务报告体系）",
        hasFrontmatter: fm.hasFrontmatter,
      };
    }

    // 5. Stray markdown in root or non-standard folder without core signals -> quarantine as unclassified legacy
    if (
      !inStandardDir &&
      !isBinaryMediaKind(kind) &&
      !CORE_DOC_HINT_RE.test(combinedText)
    ) {
      return {
        path: relPath,
        title,
        kind,
        detectedRole: "unclassified_legacy",
        suggestedCategory: category,
        suggestedDocType: "process_artifact",
        disposition: "quarantine_process",
        reason: "老旧项目未规范散落文档，默认隔离避免污染 Wiki（可在治理面板一键提权）",
        hasFrontmatter: fm.hasFrontmatter,
      };
    }

    // 6. Core knowledge doc
    const targetSubdir =
      category === "general" ? "docs" : `docs/${category}`;
    const targetPath = inStandardDir
      ? undefined
      : `${targetSubdir}/${baseName}`;

    return {
      path: relPath,
      title,
      kind,
      detectedRole: "core_wiki",
      suggestedCategory: category,
      suggestedDocType: inferDocTypeForCategory(relPath, category, "core_wiki"),
      disposition: "admit_core",
      ...(targetPath ? { targetPath } : {}),
      reason: inStandardDir
        ? "标准文档目录中的核心知识资产，准入 Wiki"
        : `识别为核心${category === "design" ? "策划" : category === "tech" ? "技术架构" : category === "art" ? "美术设计" : category === "qa" ? "质量验收" : "规范"}文档，归入 Wiki 标准视图`,
      hasFrontmatter: fm.hasFrontmatter,
    };
  } catch {
    return null;
  }
}

/** 0-Token 只读项目结构合规体检（绝不修改或创建任何文件） */
export function auditProjectStructure(
  workspaceRoot: string | null,
  options?: { engineType?: ProjectEngineType },
): ProjectStructureAudit {
  if (!workspaceRoot || !workspaceRoot.trim()) {
    return {
      workspaceRoot: null,
      exists: false,
      isDirectory: false,
      isGitRepo: false,
      detectedEngine: options?.engineType ?? "custom",
      hasManifest: false,
      complianceScore: 0,
      grade: "unstandardized",
      summary: "当前项目尚未绑定本地工作目录",
      checks: [],
      protectedZones: [],
      legacyDocDirs: [],
      discoveredSkillsCount: 0,
      docStats: {
        total: 0,
        coreWikiCount: 0,
        processQuarantineCount: 0,
        historicalCount: 0,
        unclassifiedCount: 0,
        missingFrontmatterCount: 0,
      },
      classifiedDocs: [],
      backups: [],
      manifest: null,
    };
  }

  const resolved = path.resolve(workspaceRoot.trim());
  if (!fs.existsSync(resolved)) {
    return {
      workspaceRoot: resolved,
      exists: false,
      isDirectory: false,
      isGitRepo: false,
      detectedEngine: options?.engineType ?? "custom",
      hasManifest: false,
      complianceScore: 0,
      grade: "unstandardized",
      summary: `目录不存在：${resolved}`,
      checks: [],
      protectedZones: [],
      legacyDocDirs: [],
      discoveredSkillsCount: 0,
      docStats: {
        total: 0,
        coreWikiCount: 0,
        processQuarantineCount: 0,
        historicalCount: 0,
        unclassifiedCount: 0,
        missingFrontmatterCount: 0,
      },
      classifiedDocs: [],
      backups: [],
      manifest: null,
    };
  }

  const rootReal = fs.realpathSync(resolved);
  const rootStat = fs.statSync(rootReal);
  if (!rootStat.isDirectory()) {
    return {
      workspaceRoot: rootReal,
      exists: true,
      isDirectory: false,
      isGitRepo: false,
      detectedEngine: options?.engineType ?? "custom",
      hasManifest: false,
      complianceScore: 0,
      grade: "unstandardized",
      summary: `目标路径不是目录：${rootReal}`,
      checks: [],
      protectedZones: [],
      legacyDocDirs: [],
      discoveredSkillsCount: 0,
      docStats: {
        total: 0,
        coreWikiCount: 0,
        processQuarantineCount: 0,
        historicalCount: 0,
        unclassifiedCount: 0,
        missingFrontmatterCount: 0,
      },
      classifiedDocs: [],
      backups: [],
      manifest: null,
    };
  }

  const detectedEngine = options?.engineType ?? detectEngineType(rootReal);
  const isGitRepo = fs.existsSync(path.join(rootReal, ".git"));
  const localInspection = scanLocalProject(rootReal, true);
  const manifest = readProjectStructureManifest(rootReal);
  const backups = readBackupSummaries(rootReal);

  const protectedZones: ProtectedZone[] = [];
  const legacyDocDirs: string[] = [];
  const docRootsToWalk: string[] = [];
  const visitedDirInodes = new Set<string>();
  const seenFiles = new Set<string>();
  const classifiedDocs: ClassifiedProjectDoc[] = [];

  const registerDirInode = (dirAbs: string): string | null => {
    try {
      const dirReal = fs.realpathSync(dirAbs);
      if (!isContained(rootReal, dirReal)) return null;
      const st = fs.statSync(dirReal);
      if (!st.isDirectory()) return null;
      const key =
        st.ino > 0
          ? `${st.dev}:${st.ino}`
          : process.platform === "darwin" || process.platform === "win32"
            ? dirReal.toLowerCase()
            : dirReal;
      if (visitedDirInodes.has(key)) return null;
      visitedDirInodes.add(key);
      return dirReal;
    } catch {
      return null;
    }
  };

  let topEntries: fs.Dirent[] = [];
  try {
    topEntries = fs
      .readdirSync(rootReal, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    topEntries = [];
  }

  const canonicalDocsDir = path.join(rootReal, "docs");

  for (const entry of topEntries) {
    const abs = path.join(rootReal, entry.name);
    const lowerName = entry.name.toLowerCase();

    if (entry.isDirectory()) {
      if (lowerName in PROTECTED_TOP_DIRS) {
        const meta = PROTECTED_TOP_DIRS[lowerName]!;
        protectedZones.push({
          path: entry.name,
          kind: meta.kind,
          label: meta.label,
          fileCount:
            meta.kind === "vcs" ? 0 : countFilesBounded(abs, 500),
        });
        // Check Client/Docs as a legacy doc dir while keeping Client/Assets protected
        if (lowerName === "client") {
          const clientDocs = path.join(abs, "Docs");
          if (fs.existsSync(clientDocs) && fs.statSync(clientDocs).isDirectory()) {
            legacyDocDirs.push("Client/Docs");
            docRootsToWalk.push(clientDocs);
          }
        }
        continue;
      }

      if (SKIP_SCAN_DIRS.has(entry.name) || entry.name.startsWith(".")) {
        continue;
      }

      if (LEGACY_DOC_DIR_NAMES.has(lowerName)) {
        docRootsToWalk.push(abs);
        if (entry.name !== "docs" && !isSameInode(abs, canonicalDocsDir)) {
          legacyDocDirs.push(entry.name);
        }
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === ".md") {
        const doc = classifySingleDoc(rootReal, abs);
        if (doc && !seenFiles.has(caseKey(doc.path))) {
          seenFiles.add(caseKey(doc.path));
          classifiedDocs.push(doc);
        }
      }
    }
  }

  const walkDocDir = (dirAbs: string, depth: number) => {
    if (depth > MAX_SCAN_DEPTH || classifiedDocs.length >= MAX_CLASSIFIED_DOCS) {
      return;
    }
    const dirReal = registerDirInode(dirAbs);
    if (!dirReal) return;

    let entries: fs.Dirent[];
    try {
      entries = fs
        .readdirSync(dirReal, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (classifiedDocs.length >= MAX_CLASSIFIED_DOCS) break;
      if (entry.name.startsWith(".") || SKIP_SCAN_DIRS.has(entry.name)) {
        continue;
      }
      const entryAbs = path.join(dirReal, entry.name);
      if (entry.isDirectory()) {
        walkDocDir(entryAbs, depth + 1);
      } else if (entry.isFile()) {
        const doc = classifySingleDoc(rootReal, entryAbs);
        if (doc && !seenFiles.has(caseKey(doc.path))) {
          seenFiles.add(caseKey(doc.path));
          classifiedDocs.push(doc);
        }
      }
    }
  };

  for (const dirAbs of docRootsToWalk) {
    walkDocDir(dirAbs, 0);
  }

  // Walk managed knowledge subdirs inside `.gamestudio/` (ledger, docs/Docs, AGENTS.md)
  // without ever traversing internal runtime dirs (standardization-backups, task-reports, worktrees, etc.)
  const dotGamestudioAbs = path.join(rootReal, ".gamestudio");
  if (fs.existsSync(dotGamestudioAbs) && !fs.lstatSync(dotGamestudioAbs).isSymbolicLink()) {
    try {
      const gsEntries = fs
        .readdirSync(dotGamestudioAbs, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const gsEntry of gsEntries) {
        const gsChildAbs = path.join(dotGamestudioAbs, gsEntry.name);
        const lower = gsEntry.name.toLowerCase();
        if (gsEntry.isDirectory() && (lower === "docs" || lower === "ledger")) {
          walkDocDir(gsChildAbs, 0);
        } else if (gsEntry.isFile() && lower === "agents.md") {
          const doc = classifySingleDoc(rootReal, gsChildAbs);
          if (doc && !seenFiles.has(caseKey(doc.path))) {
            seenFiles.add(caseKey(doc.path));
            classifiedDocs.push(doc);
          }
        }
      }
    } catch {
      // ignore unreadable .gamestudio
    }
  }

  // Also walk manifest.extraDocDirs if any aren't already walked
  if (manifest?.extraDocDirs) {
    for (const extraRel of manifest.extraDocDirs) {
      const extraAbs = path.resolve(rootReal, extraRel);
      if (isContained(rootReal, extraAbs) && fs.existsSync(extraAbs)) {
        walkDocDir(extraAbs, 0);
      }
    }
  }

  // Compute doc stats
  const docStats = {
    total: classifiedDocs.length,
    coreWikiCount: 0,
    processQuarantineCount: 0,
    historicalCount: 0,
    unclassifiedCount: 0,
    missingFrontmatterCount: 0,
  };
  for (const doc of classifiedDocs) {
    if (doc.disposition === "admit_core") {
      docStats.coreWikiCount += 1;
      if (
        doc.kind === "markdown" &&
        !doc.hasFrontmatter &&
        !isLedgerRelPath(doc.path) &&
        !/^readme\.md$/i.test(doc.path)
      ) {
        docStats.missingFrontmatterCount += 1;
      }
    } else if (doc.disposition === "archive_historical") {
      docStats.historicalCount += 1;
    } else {
      docStats.processQuarantineCount += 1;
      if (doc.detectedRole === "unclassified_legacy") {
        docStats.unclassifiedCount += 1;
      }
    }
  }

  // Compliance checks (weighted 100 pts)
  const hasAllLedgersIn = (relDir: string) =>
    ["CONSTRAINTS.md", "REPO_MAP.md", "STATE_DIGEST.md"].every((file) =>
      fs.existsSync(path.join(rootReal, relDir, file)),
    );
  const hasAnyLedgerIn = (relDir: string) =>
    ["CONSTRAINTS.md", "REPO_MAP.md"].some((file) =>
      fs.existsSync(path.join(rootReal, relDir, file)),
    );
  const ledgersOk =
    hasAllLedgersIn("docs/_ledger") ||
    hasAllLedgersIn(".gamestudio/ledger");
  const partialLedgers =
    hasAnyLedgerIn("docs/_ledger") || hasAnyLedgerIn(".gamestudio/ledger");

  const presentDomainDirs = DOMAIN_SUBDIRS.filter(
    (sub) =>
      fs.existsSync(path.join(rootReal, ".gamestudio", "docs", sub)) ||
      fs.existsSync(path.join(rootReal, "docs", sub)),
  );
  const domainDirsOk = presentDomainDirs.length === 4;

  const agentsLoc = resolveAgentsGuideLocation(rootReal);
  const hasAgentsMd = agentsLoc.exists;
  const hasManifest = manifest !== null;
  const hasGateConfig = fs.existsSync(path.join(rootReal, GATE_REL_PATH));
  const gitExcludeOk = isGitRepo && hasGitExcludeConfigured(rootReal);

  const manifestQuarantinedSet = new Set(
    (manifest?.wikiRules.quarantinedPaths ?? []).map(caseKey),
  );
  const unquarantinedStrayCount = classifiedDocs.filter(
    (d) =>
      d.disposition === "quarantine_process" &&
      !manifestQuarantinedSet.has(caseKey(d.path)) &&
      !/^(?:\.gamestudio\/)?docs\/(_reports|reports|notes|screenshots|logs|meetings|tasks|handoff)\//i.test(
        d.path,
      ),
  ).length;
  const wikiBoundaryOk = hasManifest || unquarantinedStrayCount === 0;

  const frontmatterOk =
    docStats.coreWikiCount === 0 ||
    docStats.missingFrontmatterCount === 0 ||
    hasManifest;

  const effectiveProtectedZoneCount = new Set([
    ...protectedZones.map((z) => z.path),
    ...(manifest?.protectedZones ?? []),
  ]).size;

  const checks: StandardizationCheckItem[] = [
    {
      id: "ledgers_complete",
      title: "核心三账本骨架（docs/_ledger）",
      status: ledgersOk ? "pass" : partialLedgers ? "warn" : "missing",
      detail: ledgersOk
        ? "CONSTRAINTS / REPO_MAP / STATE_DIGEST 三账本齐全"
        : "缺失项目长周期三账本，一键规范化可自动补齐（不覆盖已有内容）",
      autoFixable: true,
    },
    {
      id: "manifest_present",
      title: "标准结构清单（.gamestudio/project.json）",
      status: hasManifest ? "pass" : "missing",
      detail: hasManifest
        ? `已登记标准清单（模式：${manifest.standardizationMode}，保护区 ${effectiveProtectedZoneCount} 个）`
        : "尚未建立 GameStudio 标准结构清单与原项目映射规则",
      autoFixable: true,
    },
    {
      id: "standard_docs_dirs",
      title: "四域标准 Wiki 目录（docs/{design,tech,art,qa}）",
      status: domainDirsOk
        ? "pass"
        : presentDomainDirs.length > 0
          ? "warn"
          : "missing",
      detail: domainDirsOk
        ? "docs/{design,tech,art,qa} 标准四域目录完备"
        : `当前仅存在 ${presentDomainDirs.length}/4 个标准文档域目录`,
      autoFixable: true,
    },
    {
      id: "agents_guide",
      title: "研发与 Agent 协作指南（AGENTS.md）",
      status: hasAgentsMd ? "pass" : "missing",
      detail: hasAgentsMd
        ? `已存在协作指南 ${agentsLoc.relPath}（规范化时严格保留原文件）`
        : "缺失协作指南，可按引擎类型在项目根目录生成 AGENTS.md",
      autoFixable: true,
    },
    {
      id: "gate_config",
      title: "确定性门禁配置（.gamestudio/gate.json）",
      status: hasGateConfig ? "pass" : "missing",
      detail: hasGateConfig
        ? "已配置项目确定性验证门禁"
        : "缺失 .gamestudio/gate.json，可按引擎自动生成安全默认门禁",
      autoFixable: true,
    },
    {
      id: "wiki_boundary_clean",
      title: "Wiki 准入边界与过程文档隔离",
      status: wikiBoundaryOk ? "pass" : "warn",
      detail: wikiBoundaryOk
        ? docStats.processQuarantineCount > 0
          ? `已受控隔离 ${docStats.processQuarantineCount} 份过程/未规范文档，避免污染核心 Wiki`
          : "核心 Wiki 边界清晰，无杂乱过程文档混入"
        : `检测到 ${unquarantinedStrayCount} 份未规范散落/过程文档，建议规范化隔离至任务报告体系`,
      autoFixable: true,
    },
    {
      id: "frontmatter_coverage",
      title: "核心文档 Frontmatter 与标准归类",
      status:
        docStats.missingFrontmatterCount === 0
          ? "pass"
          : frontmatterOk
            ? "warn"
            : "warn",
      detail:
        docStats.missingFrontmatterCount === 0
          ? "核心文档均具备标准 Frontmatter 声明"
          : `${docStats.missingFrontmatterCount} 份核心文档暂无 Frontmatter（可通过清单映射无损治理，或勾选补写 Frontmatter）`,
      autoFixable: true,
    },
    {
      id: "git_hygiene",
      title: "Git 仓库与工作区隔离保护（.git / .git/info/exclude）",
      status: gitExcludeOk ? "pass" : "warn",
      detail: !isGitRepo
        ? "未初始化 Git 仓库（并行 Worktree 隔离受限，将降级为串行执行），建议初始化 Git 并写入 .git/info/exclude"
        : gitExcludeOk
          ? "已将 .gamestudio/ 中间与运行态目录写入本地 exclude，不污染仓库状态"
          : "尚未配置 .git/info/exclude，建议写入以避免工作树污染 git status",
      autoFixable: true,
    },
  ];

  // Score calculation (max 100)
  let score = 0;
  if (ledgersOk) score += 20;
  else if (partialLedgers) score += 8;

  if (hasManifest) score += 20;
  if (domainDirsOk) score += 15;
  else score += Math.round((presentDomainDirs.length / 4) * 10);

  if (hasAgentsMd) score += 15;
  if (hasGateConfig) score += 10;
  if (wikiBoundaryOk) score += 10;
  if (docStats.missingFrontmatterCount === 0) score += 5;
  else if (hasManifest) score += 3;
  if (gitExcludeOk) score += 5;

  const complianceScore = Math.max(0, Math.min(100, score));
  const grade: StandardizationGrade =
    complianceScore >= 80
      ? "standard"
      : complianceScore >= 55
        ? "needs_attention"
        : "unstandardized";

  const summary =
    grade === "standard"
      ? `项目已符合 GameStudio 标准结构（${complianceScore}/100），识别 ${protectedZones.length} 个只读源码/资产保护区、${docStats.coreWikiCount} 份核心 Wiki 文档与 ${docStats.processQuarantineCount} 份隔离过程文档。`
      : grade === "needs_attention"
        ? `项目部分符合 GameStudio 规范（${complianceScore}/100），建议一键无损规范化补齐标准骨架与 Wiki 隔离边界。`
        : `检测到老旧/非标准项目结构（${complianceScore}/100，发现 ${legacyDocDirs.length} 个非标准文档目录、${docStats.processQuarantineCount} 份待隔离过程文档），强烈建议导入时执行无损规范化。`;

  return {
    workspaceRoot: rootReal,
    exists: true,
    isDirectory: true,
    isGitRepo,
    detectedEngine,
    hasManifest,
    complianceScore,
    grade,
    summary,
    checks,
    protectedZones,
    legacyDocDirs,
    discoveredSkillsCount: localInspection.discoveredSkills.length,
    docStats,
    classifiedDocs,
    backups,
    manifest,
  };
}

function buildDefaultAgentsMd(
  projectName: string,
  engineType: ProjectEngineType,
  protectedZones: ProtectedZone[],
  ledgerDirRel = CANONICAL_LEDGER_DIR_REL,
): string {
  const zonesList =
    protectedZones.length > 0
      ? protectedZones
          .filter((z) => z.kind !== "vcs")
          .map((z) => `- \`${z.path}/\` — ${z.label}`)
          .join("\n")
      : "- _（以仓库实际源码与资产目录为准）_";

  return [
    "---",
    "status: canonical",
    "version: 1.0",
    "doc_type: baseline",
    "wiki: true",
    "---",
    "",
    `# ${projectName} · 项目研发与 Agent 协作指南（AGENTS）`,
    "",
    `本项目已接入 GameStudio 标准结构规范（引擎类型：\`${engineType}\`）：固化核心文档沉淀在 \`docs/\` 与根目录 \`AGENTS.md\`，项目级中间运行态产物与工具配置隔离存放于 \`.gamestudio/\`。`,
    "",
    "## 1. 动工前必读三账本",
    `- [CONSTRAINTS.md](${ledgerDirRel}/CONSTRAINTS.md) —— 不可压缩硬约束与已锁定决策（严禁违背）`,
    `- [REPO_MAP.md](${ledgerDirRel}/REPO_MAP.md) —— 项目目录活地图与核心文档指针`,
    `- [STATE_DIGEST.md](${ledgerDirRel}/STATE_DIGEST.md) —— 现行系统进展与任务摘要`,
    "",
    "## 2. 文档与 Wiki 准入边界",
    "- 核心策划案放 `docs/design/`（`doc_type: gdd`），架构规范放 `docs/tech/`（`doc_type: architecture`），美术/UI 规范放 `docs/art/`（`doc_type: design_system`），长期验收基线放 `docs/qa/`（`doc_type: baseline`）。",
    "- 单次任务过程报告、修复记录、调试截图与临时笔记统一归入任务报告体系（`.gamestudio/task-reports/`）；工作树、产物附件、预览与运行态缓存放在 `.gamestudio/` 并经 `.git/info/exclude` 自动隔离，禁止混入核心 Wiki 或污染 Git 状态。",
    "- 历史规划文档放在 `docs/archive/`（或已有 `docs/superpowers/`），必须标明 `status: superseded` 或 `status: archived`。",
    "",
    "## 3. 原项目源码与资产保护区",
    zonesList,
    "",
  ].join("\n");
}

function buildDefaultGateConfig(
  rootReal: string,
  engineType: ProjectEngineType,
): Record<string, unknown> {
  const commands: Array<{ name: string; command: string; timeoutSec: number }> =
    [];
  const pkgPath = path.join(rootReal, "package.json");
  if (fs.existsSync(pkgPath) && !fs.lstatSync(pkgPath).isSymbolicLink()) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        scripts?: Record<string, string>;
      };
      if (pkg.scripts?.typecheck) {
        commands.push({
          name: "typecheck",
          command: "npm run typecheck",
          timeoutSec: 30,
        });
      }
    } catch {
      // ignore invalid package.json
    }
  }
  if (commands.length === 0) {
    commands.push({
      name: "structure-manifest",
      command:
        'node -e "const fs=require(\'fs\'); JSON.parse(fs.readFileSync(\'.gamestudio/project.json\',\'utf8\'));"',
      timeoutSec: 10,
    });
  }
  return {
    schemaVersion: 1,
    engineType,
    generatedBy: "gamestudio-standardization",
    commands,
  };
}

function prependCanonicalFrontmatter(
  raw: string,
  opts: {
    status: "canonical" | "archived";
    docType: KnowledgeDocType;
    wiki: boolean;
    legacySource?: string;
  },
): string {
  if (/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(raw)) {
    return raw;
  }
  const lines = [
    "---",
    `status: ${opts.status}`,
    `doc_type: ${opts.docType}`,
    `wiki: ${opts.wiki ? "true" : "false"}`,
  ];
  if (opts.legacySource) {
    lines.push(`legacy_source: ${opts.legacySource}`);
  }
  lines.push("---", "");
  return `${lines.join("\n")}${raw}`;
}

function pickUniqueTargetPath(rootReal: string, desiredRelPath: string): string {
  const parsed = path.posix.parse(normalizeRelPath(desiredRelPath));
  let candidate = desiredRelPath;
  for (let i = 1; i <= 50; i += 1) {
    const abs = path.join(rootReal, candidate);
    if (!fs.existsSync(abs)) {
      return candidate;
    }
    candidate = path.posix.join(parsed.dir, `${parsed.name}-${i}${parsed.ext}`);
  }
  return path.posix.join(
    parsed.dir,
    `${parsed.name}-${crypto.randomBytes(2).toString("hex")}${parsed.ext}`,
  );
}

export interface ApplyStandardizationOptions
  extends Partial<ApplyProjectStandardizationBody> {
  projectName?: string;
  engineType?: ProjectEngineType;
  /** Optional explicit opt-in to initialize a missing Git repository. Defaults to false for non-invasive audits. */
  initGitIfMissing?: boolean;
}

/** 执行老旧项目安全规范化（支持 non_destructive 无损模式与 organize_docs 目录整理模式，全程原子备份支持回滚） */
export function applyProjectStandardization(
  workspaceRoot: string | null,
  rawOptions?: ApplyStandardizationOptions,
): StandardizationApplyResult {
  if (!workspaceRoot || !workspaceRoot.trim()) {
    throw new ServiceError(
      "项目尚未绑定本地工作目录，无法执行结构规范化",
      400,
      "WORKSPACE_NOT_FOUND",
    );
  }
  const resolved = path.resolve(workspaceRoot.trim());
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new ServiceError(
      `项目工作目录不存在或不是文件夹：${resolved}`,
      400,
      "WORKSPACE_NOT_FOUND",
    );
  }
  const rootReal = fs.realpathSync(resolved);

  const parsedOpts = ApplyProjectStandardizationBodySchema.parse(
    rawOptions ?? {},
  );
  const projectName =
    rawOptions?.projectName?.trim() || path.basename(rootReal) || "Project";
  const preAudit = auditProjectStructure(rootReal, {
    engineType: rawOptions?.engineType,
  });
  const engineType = rawOptions?.engineType ?? preAudit.detectedEngine;

  if (parsedOpts.mode === "audit_only") {
    const manifest: ProjectStructureManifest = preAudit.manifest ?? {
      schemaVersion: 1,
      standardVersion: "2.1",
      artifactRoot: ".gamestudio",
      projectName,
      engineType,
      standardizationMode: "audit_only",
      standardizedAt: Date.now(),
      protectedZones: preAudit.protectedZones.map((z) => z.path),
      extraDocDirs: preAudit.legacyDocDirs,
      wikiRules: {
        admittedPaths: [],
        quarantinedPaths: [],
        categoryOverrides: {},
        docTypeOverrides: {},
      },
      lastRunId: null,
    };
    return {
      runId: `audit-${Date.now()}`,
      mode: "audit_only",
      workspaceRoot: rootReal,
      createdFiles: [],
      createdDirs: [],
      modifiedFiles: [],
      movedFiles: [],
      quarantinedDocs: [],
      admittedDocs: [],
      skippedSafetyItems: [],
      warnings: [],
      manifest,
      audit: preAudit,
    };
  }

  const runId = `std-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const backupDirAbs = path.join(rootReal, BACKUPS_DIR_REL, runId);
  const backupFilesDirAbs = path.join(backupDirAbs, "files");
  fs.mkdirSync(backupFilesDirAbs, { recursive: true });

  const createdFiles: string[] = [];
  const createdDirs: string[] = [];
  const modifiedFiles: string[] = [];
  const movedFiles: Array<{ from: string; to: string }> = [];
  const skippedSafetyItems: string[] = [];
  const warnings: string[] = [];

  const backupModifiedRecords: BackupFileRecord[] = [];
  const backupMoveRecords: BackupMoveRecord[] = [];
  let backupSeq = 0;

  const backupOriginalFile = (absFile: string): string => {
    backupSeq += 1;
    const backupFileName = `${String(backupSeq).padStart(4, "0")}-${path.basename(absFile)}.bak`;
    const backupAbs = path.join(backupFilesDirAbs, backupFileName);
    fs.copyFileSync(absFile, backupAbs);
    return path.posix.join("files", backupFileName);
  };

  // Backup existing manifest if present
  let previousManifestBackupRelPath: string | null = null;
  const manifestAbs = path.join(rootReal, MANIFEST_REL_PATH);
  if (fs.existsSync(manifestAbs) && !fs.lstatSync(manifestAbs).isSymbolicLink()) {
    previousManifestBackupRelPath = backupOriginalFile(manifestAbs);
  }

  const ledgerDirRel = resolveLedgerDirRel(rootReal);

  // 1. Standard directories: solidified ledgers & domain Wiki dirs in `docs/` (preserving legacy `.gamestudio/{ledger,docs}` if already present),
  // while keeping intermediate/runtime dirs inside `.gamestudio/`
  if (parsedOpts.ensureStandardDirs) {
    const standardDirsToEnsure: string[] = [
      ledgerDirRel,
      ...DOMAIN_SUBDIRS.filter(
        (sub) =>
          !fs.existsSync(path.join(rootReal, "docs", sub)) &&
          !fs.existsSync(path.join(rootReal, ".gamestudio", "docs", sub)),
      ).map((sub) => `docs/${sub}`),
      TASK_REPORTS_DIR_REL,
    ];
    for (const dirRel of standardDirsToEnsure) {
      const dirAbs = path.join(rootReal, dirRel);
      if (!fs.existsSync(dirAbs)) {
        fs.mkdirSync(dirAbs, { recursive: true });
        createdDirs.push(dirRel);
      }
    }
  }

  // 2. Core three ledgers (idempotent, never overwrites existing CONSTRAINTS.md)
  if (parsedOpts.ensureLedgers) {
    const ledgerFiles = [
      `${ledgerDirRel}/CONSTRAINTS.md`,
      `${ledgerDirRel}/REPO_MAP.md`,
      `${ledgerDirRel}/STATE_DIGEST.md`,
    ];
    const existedBefore = new Set(
      ledgerFiles.filter((rel) => fs.existsSync(path.join(rootReal, rel))),
    );
    ensureProjectLedgers(rootReal, projectName, engineType);
    for (const rel of ledgerFiles) {
      if (!existedBefore.has(rel) && fs.existsSync(path.join(rootReal, rel))) {
        createdFiles.push(rel);
      }
    }
  }

  // 3. AGENTS.md at project root (only when neither root AGENTS.md nor legacy `.gamestudio/AGENTS.md` exists)
  if (parsedOpts.ensureAgentsMd) {
    const agentsLoc = resolveAgentsGuideLocation(rootReal);
    if (!agentsLoc.exists) {
      fs.mkdirSync(path.dirname(agentsLoc.absPath), { recursive: true });
      fs.writeFileSync(
        agentsLoc.absPath,
        buildDefaultAgentsMd(
          projectName,
          engineType,
          preAudit.protectedZones,
          ledgerDirRel,
        ),
        "utf8",
      );
      createdFiles.push(agentsLoc.relPath);
    }
  }

  // 4. .gamestudio/gate.json (only when missing)
  if (parsedOpts.ensureGateConfig) {
    const gateAbs = path.join(rootReal, GATE_REL_PATH);
    if (!fs.existsSync(gateAbs)) {
      fs.mkdirSync(path.dirname(gateAbs), { recursive: true });
      fs.writeFileSync(
        gateAbs,
        `${JSON.stringify(buildDefaultGateConfig(rootReal, engineType), null, 2)}\n`,
        "utf8",
      );
      createdFiles.push(GATE_REL_PATH);
    }
  }

  // 5. Git repository (opt-in) & info/exclude hygiene
  if (rawOptions?.initGitIfMissing && !preAudit.isGitRepo) {
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], {
        cwd: rootReal,
        windowsHide: true,
      });
    } catch {
      execFileSync("git", ["init", "-q"], {
        cwd: rootReal,
        windowsHide: true,
      });
      execFileSync("git", ["checkout", "-B", "main"], {
        cwd: rootReal,
        windowsHide: true,
      });
    }
    execFileSync("git", ["config", "user.email", "studio@gamestudio.local"], {
      cwd: rootReal,
      windowsHide: true,
    });
    execFileSync("git", ["config", "user.name", "GameStudio"], {
      cwd: rootReal,
      windowsHide: true,
    });
    ensureProjectGitExcludeEntries(rootReal);
  } else if (parsedOpts.configureGitExclude && preAudit.isGitRepo) {
    ensureProjectGitExcludeEntries(rootReal);
  }

  // 6. Document classification & safe organization/quarantine
  const admittedPaths = new Set<string>(
    preAudit.manifest?.wikiRules.admittedPaths ?? [],
  );
  const quarantinedPaths = new Set<string>(
    preAudit.manifest?.wikiRules.quarantinedPaths ?? [],
  );
  const categoryOverrides: Record<string, KnowledgeCategory> = {
    ...(preAudit.manifest?.wikiRules.categoryOverrides ?? {}),
  };
  const docTypeOverrides: Record<string, KnowledgeDocType> = {
    ...(preAudit.manifest?.wikiRules.docTypeOverrides ?? {}),
  };

  for (const doc of preAudit.classifiedDocs) {
    if (isProtectedPath(doc.path)) {
      skippedSafetyItems.push(`${doc.path}（位于源码/资产保护区，已跳过）`);
      continue;
    }

    const srcAbs = path.join(rootReal, doc.path);
    if (!fs.existsSync(srcAbs) || fs.lstatSync(srcAbs).isSymbolicLink()) {
      skippedSafetyItems.push(`${doc.path}（符号链接或文件已变更，已跳过）`);
      continue;
    }

    if (doc.disposition === "quarantine_process") {
      if (parsedOpts.quarantineLegacyProcessDocs) {
        quarantinedPaths.add(doc.path);
        admittedPaths.delete(doc.path);
      }
      if (
        parsedOpts.annotateFrontmatter &&
        doc.kind === "markdown" &&
        !doc.hasFrontmatter
      ) {
        const original = fs.readFileSync(srcAbs, "utf8");
        const updated = prependCanonicalFrontmatter(original, {
          status: "archived",
          docType: doc.suggestedDocType,
          wiki: false,
        });
        if (updated !== original) {
          const backupRel = backupOriginalFile(srcAbs);
          backupModifiedRecords.push({
            relPath: doc.path,
            backupRelPath: backupRel,
          });
          fs.writeFileSync(srcAbs, updated, "utf8");
          modifiedFiles.push(doc.path);
        }
      }
      continue;
    }

    if (doc.disposition === "archive_historical") {
      // Preserve docs/superpowers/* and docs/archive/* in place!
      if (
        parsedOpts.mode === "organize_docs" &&
        doc.targetPath &&
        doc.kind === "markdown"
      ) {
        const desiredAbs = path.join(rootReal, doc.targetPath);
        if (isSameInode(srcAbs, desiredAbs)) {
          skippedSafetyItems.push(
            `${doc.path}（与 ${doc.targetPath} 在大小写不敏感文件系统上为同一文件，已安全跳过）`,
          );
          continue;
        }
        const finalTargetRel = pickUniqueTargetPath(rootReal, doc.targetPath);
        const finalTargetAbs = path.join(rootReal, finalTargetRel);
        if (!isContained(rootReal, finalTargetAbs)) {
          skippedSafetyItems.push(`${doc.path}（目标路径越界，已拒绝）`);
          continue;
        }
        const backupRel = backupOriginalFile(srcAbs);
        const raw = fs.readFileSync(srcAbs, "utf8");
        const nextContent = parsedOpts.annotateFrontmatter
          ? prependCanonicalFrontmatter(raw, {
              status: "archived",
              docType: doc.suggestedDocType,
              wiki: true,
              legacySource: doc.path,
            })
          : raw;
        fs.mkdirSync(path.dirname(finalTargetAbs), { recursive: true });
        fs.writeFileSync(finalTargetAbs, nextContent, "utf8");
        fs.unlinkSync(srcAbs);
        movedFiles.push({ from: doc.path, to: finalTargetRel });
        backupMoveRecords.push({
          from: doc.path,
          to: finalTargetRel,
          backupRelPath: backupRel,
        });
      }
      continue;
    }

    // disposition === "admit_core"
    let effectivePath = doc.path;
    if (
      parsedOpts.mode === "organize_docs" &&
      doc.targetPath &&
      doc.kind === "markdown"
    ) {
      const desiredAbs = path.join(rootReal, doc.targetPath);
      if (isSameInode(srcAbs, desiredAbs)) {
        skippedSafetyItems.push(
          `${doc.path}（与 ${doc.targetPath} 为同 inode 文件，已跳过移动以防 macOS 大小写误删）`,
        );
        if (parsedOpts.annotateFrontmatter && !doc.hasFrontmatter) {
          const original = fs.readFileSync(srcAbs, "utf8");
          const updated = prependCanonicalFrontmatter(original, {
            status: "canonical",
            docType: doc.suggestedDocType,
            wiki: true,
          });
          if (updated !== original) {
            const backupRel = backupOriginalFile(srcAbs);
            backupModifiedRecords.push({
              relPath: doc.path,
              backupRelPath: backupRel,
            });
            fs.writeFileSync(srcAbs, updated, "utf8");
            modifiedFiles.push(doc.path);
          }
        }
      } else {
        const finalTargetRel = pickUniqueTargetPath(rootReal, doc.targetPath);
        const finalTargetAbs = path.join(rootReal, finalTargetRel);
        if (!isContained(rootReal, finalTargetAbs)) {
          skippedSafetyItems.push(`${doc.path}（目标路径越界，已拒绝）`);
        } else {
          const backupRel = backupOriginalFile(srcAbs);
          const original = fs.readFileSync(srcAbs, "utf8");
          const nextContent = parsedOpts.annotateFrontmatter
            ? prependCanonicalFrontmatter(original, {
                status: "canonical",
                docType: doc.suggestedDocType,
                wiki: true,
                legacySource: doc.path,
              })
            : original;
          fs.mkdirSync(path.dirname(finalTargetAbs), { recursive: true });
          fs.writeFileSync(finalTargetAbs, nextContent, "utf8");
          fs.unlinkSync(srcAbs);
          movedFiles.push({ from: doc.path, to: finalTargetRel });
          backupMoveRecords.push({
            from: doc.path,
            to: finalTargetRel,
            backupRelPath: backupRel,
          });
          effectivePath = finalTargetRel;
        }
      }
    } else if (
      parsedOpts.annotateFrontmatter &&
      doc.kind === "markdown" &&
      !doc.hasFrontmatter &&
      !isLedgerRelPath(doc.path) &&
      !/^readme\.md$/i.test(doc.path)
    ) {
      const original = fs.readFileSync(srcAbs, "utf8");
      const updated = prependCanonicalFrontmatter(original, {
        status: "canonical",
        docType: doc.suggestedDocType,
        wiki: true,
      });
      if (updated !== original) {
        const backupRel = backupOriginalFile(srcAbs);
        backupModifiedRecords.push({
          relPath: doc.path,
          backupRelPath: backupRel,
        });
        fs.writeFileSync(srcAbs, updated, "utf8");
        modifiedFiles.push(doc.path);
      }
    }

    admittedPaths.add(effectivePath);
    quarantinedPaths.delete(effectivePath);
    categoryOverrides[effectivePath] = doc.suggestedCategory;
    docTypeOverrides[effectivePath] = doc.suggestedDocType;
  }

  // 7. Write `.gamestudio/project.json` standard structure manifest
  const extraDocDirs = Array.from(
    new Set([
      ...(preAudit.manifest?.extraDocDirs ?? []),
      ...preAudit.legacyDocDirs,
    ]),
  ).filter((rel) => {
    const abs = path.resolve(rootReal, rel);
    return isContained(rootReal, abs) && fs.existsSync(abs);
  });

  const manifest: ProjectStructureManifest = ProjectStructureManifestSchema.parse({
    schemaVersion: 1,
    standardVersion: "2.1",
    artifactRoot: ".gamestudio",
    projectName,
    engineType,
    standardizationMode: parsedOpts.mode,
    standardizedAt: Date.now(),
    protectedZones: preAudit.protectedZones
      .filter((z) => z.kind !== "vcs")
      .map((z) => z.path),
    extraDocDirs,
    wikiRules: {
      admittedPaths: Array.from(admittedPaths).sort(),
      quarantinedPaths: Array.from(quarantinedPaths).sort(),
      categoryOverrides,
      docTypeOverrides,
    },
    lastRunId: runId,
  });

  fs.mkdirSync(path.dirname(manifestAbs), { recursive: true });
  const manifestExisted = previousManifestBackupRelPath !== null;
  fs.writeFileSync(manifestAbs, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  if (!manifestExisted) {
    createdFiles.push(MANIFEST_REL_PATH);
  }

  // 8. Persist backup manifest for atomic rollback
  const backupManifest: BackupManifestFile = {
    runId,
    createdAt: Date.now(),
    mode: parsedOpts.mode,
    createdFiles,
    createdDirs,
    modifiedFiles: backupModifiedRecords,
    movedFiles: backupMoveRecords,
    previousManifestBackupRelPath,
    rolledBackAt: null,
  };
  fs.writeFileSync(
    path.join(backupDirAbs, "manifest.json"),
    `${JSON.stringify(backupManifest, null, 2)}\n`,
    "utf8",
  );

  // 9. Refresh REPO_MAP.md so ledgers reflect standardized structure immediately
  if (parsedOpts.ensureLedgers) {
    refreshProjectRepoMap(rootReal, projectName, engineType);
  }

  const postAudit = auditProjectStructure(rootReal, { engineType });
  return {
    runId,
    mode: parsedOpts.mode,
    workspaceRoot: rootReal,
    createdFiles,
    createdDirs,
    modifiedFiles,
    movedFiles,
    quarantinedDocs: Array.from(quarantinedPaths).sort(),
    admittedDocs: Array.from(admittedPaths).sort(),
    skippedSafetyItems,
    warnings,
    manifest,
    audit: postAudit,
  };
}

/** 按 runId 一键安全回滚某次结构规范化操作 */
export function rollbackProjectStandardization(
  workspaceRoot: string | null,
  runId: string,
): StandardizationRollbackResult {
  if (!workspaceRoot || !workspaceRoot.trim()) {
    throw new ServiceError(
      "项目尚未绑定本地工作目录",
      400,
      "WORKSPACE_NOT_FOUND",
    );
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(runId)) {
    throw new ServiceError("非法的备份批次标识", 400, "INVALID_RUN_ID");
  }
  const resolved = path.resolve(workspaceRoot.trim());
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new ServiceError(
      `项目工作目录不存在：${resolved}`,
      400,
      "WORKSPACE_NOT_FOUND",
    );
  }
  const rootReal = fs.realpathSync(resolved);
  const backupDirAbs = path.resolve(rootReal, BACKUPS_DIR_REL, runId);
  if (!isContained(rootReal, backupDirAbs) || !fs.existsSync(backupDirAbs)) {
    throw new ServiceError(
      `未找到规范化备份记录：${runId}`,
      404,
      "BACKUP_NOT_FOUND",
    );
  }

  const backupManifestPath = path.join(backupDirAbs, "manifest.json");
  if (
    !fs.existsSync(backupManifestPath) ||
    fs.lstatSync(backupManifestPath).isSymbolicLink()
  ) {
    throw new ServiceError(
      `备份清单缺失或已损坏：${runId}`,
      404,
      "BACKUP_NOT_FOUND",
    );
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(fs.readFileSync(backupManifestPath, "utf8"));
  } catch (err) {
    throw new ServiceError(
      `备份清单 JSON 已损坏 (${runId}): ${err instanceof Error ? err.message : String(err)}`,
      400,
      "BACKUP_MANIFEST_CORRUPT",
    );
  }
  if (
    !parsedManifest ||
    typeof parsedManifest !== "object" ||
    Array.isArray(parsedManifest) ||
    !Array.isArray((parsedManifest as Record<string, unknown>).movedFiles) ||
    !Array.isArray((parsedManifest as Record<string, unknown>).modifiedFiles) ||
    !Array.isArray((parsedManifest as Record<string, unknown>).createdFiles) ||
    !Array.isArray((parsedManifest as Record<string, unknown>).createdDirs)
  ) {
    throw new ServiceError(
      `备份清单结构无效 (${runId})`,
      400,
      "BACKUP_MANIFEST_CORRUPT",
    );
  }
  const backupManifest = parsedManifest as BackupManifestFile;

  const restoredFiles: string[] = [];
  const movedBackFiles: Array<{ from: string; to: string }> = [];
  const removedCreatedFiles: string[] = [];
  const warnings: string[] = [];

  // 1. Move moved files back to original paths with original backup content
  for (const moved of [...backupManifest.movedFiles].reverse()) {
    const currentAbs = path.resolve(rootReal, moved.to);
    const origAbs = path.resolve(rootReal, moved.from);
    const backupFileAbs = path.resolve(backupDirAbs, moved.backupRelPath);
    if (
      !isContained(rootReal, currentAbs) ||
      !isContained(rootReal, origAbs) ||
      !isContained(backupDirAbs, backupFileAbs)
    ) {
      warnings.push(`跳过越界路径回滚：${moved.from}`);
      continue;
    }
    if (!fs.existsSync(backupFileAbs)) {
      warnings.push(`备份文件缺失，无法回滚：${moved.from}`);
      continue;
    }
    fs.mkdirSync(path.dirname(origAbs), { recursive: true });
    fs.copyFileSync(backupFileAbs, origAbs);
    if (
      fs.existsSync(currentAbs) &&
      !isSameInode(currentAbs, origAbs) &&
      !fs.lstatSync(currentAbs).isSymbolicLink()
    ) {
      fs.unlinkSync(currentAbs);
    }
    movedBackFiles.push({ from: moved.to, to: moved.from });
  }

  // 2. Restore modified files
  for (const mod of [...backupManifest.modifiedFiles].reverse()) {
    const targetAbs = path.resolve(rootReal, mod.relPath);
    const backupFileAbs = path.resolve(backupDirAbs, mod.backupRelPath);
    if (
      !isContained(rootReal, targetAbs) ||
      !isContained(backupDirAbs, backupFileAbs)
    ) {
      warnings.push(`跳过越界路径恢复：${mod.relPath}`);
      continue;
    }
    if (!fs.existsSync(backupFileAbs)) {
      warnings.push(`备份文件缺失，无法恢复：${mod.relPath}`);
      continue;
    }
    fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
    fs.copyFileSync(backupFileAbs, targetAbs);
    restoredFiles.push(mod.relPath);
  }

  // 3. Restore previous manifest if existed, otherwise remove created files
  const manifestAbs = path.join(rootReal, MANIFEST_REL_PATH);
  if (backupManifest.previousManifestBackupRelPath) {
    const prevBackupAbs = path.resolve(
      backupDirAbs,
      backupManifest.previousManifestBackupRelPath,
    );
    if (isContained(backupDirAbs, prevBackupAbs) && fs.existsSync(prevBackupAbs)) {
      fs.copyFileSync(prevBackupAbs, manifestAbs);
      restoredFiles.push(MANIFEST_REL_PATH);
    }
  }

  for (const createdRel of [...backupManifest.createdFiles].reverse()) {
    const targetAbs = path.resolve(rootReal, createdRel);
    if (!isContained(rootReal, targetAbs) || !fs.existsSync(targetAbs)) {
      continue;
    }
    if (fs.lstatSync(targetAbs).isSymbolicLink()) {
      continue;
    }
    try {
      fs.unlinkSync(targetAbs);
      removedCreatedFiles.push(createdRel);
    } catch {
      warnings.push(`清理新建模板文件失败：${createdRel}`);
    }
  }

  // Remove empty newly created dirs (never force-remove non-empty dirs!)
  for (const createdDirRel of [...backupManifest.createdDirs].reverse()) {
    const dirAbs = path.resolve(rootReal, createdDirRel);
    if (!isContained(rootReal, dirAbs) || !fs.existsSync(dirAbs)) {
      continue;
    }
    try {
      if (fs.readdirSync(dirAbs).length === 0) {
        fs.rmdirSync(dirAbs);
      }
    } catch {
      // 保留非空目录
    }
  }

  backupManifest.rolledBackAt = Date.now();
  fs.writeFileSync(
    backupManifestPath,
    `${JSON.stringify(backupManifest, null, 2)}\n`,
    "utf8",
  );

  const audit = auditProjectStructure(rootReal);
  return {
    runId,
    restoredFiles,
    movedBackFiles,
    removedCreatedFiles,
    warnings,
    audit,
  };
}
