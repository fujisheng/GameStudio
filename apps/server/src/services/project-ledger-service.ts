import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { parseJson, stringifyJson } from "./json-helpers.js";
import {
  CANONICAL_LEDGER_DIR_REL,
  resolveLedgerDirRel,
} from "./gamestudio-paths.js";
import { detectEngineType } from "./local-skill-scanner.js";
import { scanProjectKnowledge } from "./project-knowledge-service.js";

export interface DispatchCompactionRecord {
  id: string;
  projectId: string;
  seqNo: number;
  coveredMessageCount: number;
  coveredFromAt: number | null;
  coveredToAt: number | null;
  summaryMd: string;
  constraintsAdded: string[];
  openItems: string[];
  sourceRefs: string[];
  estimatedTokensSaved: number;
  createdAt: number;
}

export interface ProjectLedgersPayload {
  workspaceRoot: string | null;
  constraintsPath: string;
  repoMapPath: string;
  stateDigestPath: string;
  constraintsMd: string;
  repoMapMd: string;
  stateDigestMd: string;
  updatedAt: number;
}

interface CompactionRow {
  id: string;
  project_id: string;
  seq_no: number;
  covered_message_count: number;
  covered_from_at: number | null;
  covered_to_at: number | null;
  summary_md: string;
  constraints_added_json: string;
  open_items_json: string;
  source_refs_json: string;
  estimated_tokens_saved: number;
  created_at: number;
}

const CONSTRAINTS_FILE = "CONSTRAINTS.md";
const REPO_MAP_FILE = "REPO_MAP.md";
const STATE_DIGEST_FILE = "STATE_DIGEST.md";

const SKIP_REPO_DIRS = new Set([
  ".git",
  "node_modules",
  "Library",
  "Temp",
  "dist",
  "build",
  "artifacts",
  "Logs",
  "obj",
  ".gamestudio",
]);

function isContained(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function ensureSafeLedgerDir(workspaceRoot: string): {
  rootReal: string;
  ledgerReal: string;
  ledgerDirRel: string;
} | null {
  try {
    if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
      return null;
    }
    const rootReal = fs.realpathSync(workspaceRoot);
    const ledgerDirRel = resolveLedgerDirRel(rootReal);
    const targetDir = path.join(rootReal, ledgerDirRel);
    fs.mkdirSync(targetDir, { recursive: true });
    const ledgerReal = fs.realpathSync(targetDir);
    if (!isContained(rootReal, ledgerReal)) {
      return null;
    }
    return { rootReal, ledgerReal, ledgerDirRel };
  } catch {
    return null;
  }
}

function safeReadLedgerFile(absFile: string): string {
  try {
    if (!fs.existsSync(absFile) || fs.lstatSync(absFile).isSymbolicLink()) {
      return "";
    }
    return fs.readFileSync(absFile, "utf8");
  } catch {
    return "";
  }
}

function safeWriteLedgerFile(rootReal: string, absFile: string, content: string): boolean {
  try {
    if (!isContained(rootReal, path.resolve(absFile))) {
      return false;
    }
    if (fs.existsSync(absFile) && fs.lstatSync(absFile).isSymbolicLink()) {
      return false;
    }
    fs.writeFileSync(absFile, content, "utf8");
    return true;
  } catch {
    return false;
  }
}

function detectUnityEditorVersion(rootReal: string): string | null {
  const candidates = [
    path.join(rootReal, "ProjectSettings", "ProjectVersion.txt"),
    path.join(rootReal, "Client", "ProjectSettings", "ProjectVersion.txt"),
  ];
  try {
    for (const entry of fs.readdirSync(rootReal, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        candidates.push(
          path.join(rootReal, entry.name, "ProjectSettings", "ProjectVersion.txt"),
        );
      }
    }
  } catch {
    // ignore
  }
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        const raw = fs.readFileSync(cand, "utf8");
        const m = /^m_EditorVersion:\s*(.+)$/m.exec(raw);
        if (m?.[1]?.trim()) return m[1].trim();
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function summarizeTopModules(rootReal: string): string[] {
  const mods: string[] = [];
  try {
    for (const entry of fs.readdirSync(rootReal, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_REPO_DIRS.has(entry.name)) continue;
      if (entry.isDirectory()) {
        mods.push(`${entry.name}/`);
      } else if (entry.isFile() && /^(package\.json|AGENTS\.md|README\.md|index\.html)$/i.test(entry.name)) {
        mods.push(entry.name);
      }
      if (mods.length >= 10) break;
    }
  } catch {
    // ignore
  }
  return mods;
}

/** 初始化项目三账本骨架（幂等，绝不覆盖已有约束与手工备注） */
export function ensureProjectLedgers(
  workspaceRoot: string | null,
  projectName = "Project",
  engineType = "web",
): void {
  if (!workspaceRoot) return;
  const dirs = ensureSafeLedgerDir(workspaceRoot);
  if (!dirs) return;

  const detectedEngine = detectEngineType(dirs.rootReal);
  const effectiveEngine =
    !engineType || engineType === "custom" ? detectedEngine : engineType;

  const constraintsFile = path.join(dirs.ledgerReal, CONSTRAINTS_FILE);
  if (!fs.existsSync(constraintsFile) || !safeReadLedgerFile(constraintsFile).trim()) {
    const engineBaselineBullets: string[] = [];
    if (effectiveEngine === "unity") {
      engineBaselineBullets.push(
        "- **Unity 读写分层保护**：修改 `.unity` / `.prefab` / `.asset` / `ProjectSettings` 等场景元数据需串行独占；纯 C# 逻辑（`Core`）、调研文档与概念设计图可并行执行。",
      );
    } else if (effectiveEngine === "web") {
      engineBaselineBullets.push(
        "- **Web 工程构建与验证基线**：修改前端或服务端代码后须通过类型检查、单测与真实运行态校验。",
      );
    }
    const initial = [
      `# ${projectName} · 不可压缩硬约束与关键决策账本`,
      "",
      "> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。",
      "",
      "## 已锁定的规则与约束",
      ...engineBaselineBullets,
      "- _（当创作者拍板关键决策或通过进化提案确认规范时，会自动追加至此；也可手动补充）_",
      "",
    ].join("\n");
    safeWriteLedgerFile(dirs.rootReal, constraintsFile, initial);
  }

  const repoMapFile = path.join(dirs.ledgerReal, REPO_MAP_FILE);
  if (!fs.existsSync(repoMapFile) || !safeReadLedgerFile(repoMapFile).trim()) {
    refreshProjectRepoMap(workspaceRoot, projectName, effectiveEngine);
  }

  const stateFile = path.join(dirs.ledgerReal, STATE_DIGEST_FILE);
  if (!fs.existsSync(stateFile) || !safeReadLedgerFile(stateFile).trim()) {
    const unityVersion =
      effectiveEngine === "unity" ? detectUnityEditorVersion(dirs.rootReal) : null;
    const topMods = summarizeTopModules(dirs.rootReal);
    const initialState = [
      `# ${projectName} · 现行系统状态摘要`,
      "",
      `- **引擎类型**: ${effectiveEngine}${unityVersion ? ` (Unity ${unityVersion})` : ""}`,
      `- **顶层模块概览**: ${topMods.length > 0 ? topMods.map((m) => `\`${m}\``).join("、") : "待初始化"}`,
      "- **状态**: 冷启动基线已初始化，尚未生成任务执行摘要",
      "",
    ].join("\n");
    safeWriteLedgerFile(dirs.rootReal, stateFile, initialState);
  }
}

/** 幂等追加一条硬约束到 CONSTRAINTS.md（按核心文本归一化去重） */
export function appendProjectConstraint(
  workspaceRoot: string | null,
  entry: {
    text: string;
    source?: string;
    projectName?: string;
    engineType?: string;
  },
): boolean {
  if (!workspaceRoot) return false;
  const cleaned = entry.text.replace(/\s+/g, " ").trim();
  if (!cleaned) return false;

  ensureProjectLedgers(
    workspaceRoot,
    entry.projectName ?? "Project",
    entry.engineType ?? "web",
  );
  const dirs = ensureSafeLedgerDir(workspaceRoot);
  if (!dirs) return false;

  const constraintsFile = path.join(dirs.ledgerReal, CONSTRAINTS_FILE);
  const existing = safeReadLedgerFile(constraintsFile);
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const needle = norm(cleaned);
  if (needle.length >= 6) {
    for (const line of existing.split(/\r?\n/)) {
      if (line.trim().startsWith("-") && norm(line).includes(needle)) {
        return false;
      }
    }
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const suffix = entry.source ? ` _(${entry.source}, ${stamp})_` : ` _(${stamp})_`;
  const bullet = `- ${cleaned}${suffix}`;

  const placeholder = "- _（当创作者拍板关键决策或通过进化提案确认规范时，会自动追加至此；也可手动补充）_";
  const updated = existing.includes(placeholder)
    ? existing.replace(placeholder, bullet)
    : `${existing.trimEnd()}\n${bullet}\n`;

  return safeWriteLedgerFile(dirs.rootReal, constraintsFile, updated);
}

/** 0-Token 确定性扫描项目目录与核心文件，刷新 REPO_MAP.md（保留人工备注区） */
export function refreshProjectRepoMap(
  workspaceRoot: string | null,
  projectName = "Project",
  engineType = "web",
): string {
  if (!workspaceRoot) return "";
  const dirs = ensureSafeLedgerDir(workspaceRoot);
  if (!dirs) return "";

  const repoMapFile = path.join(dirs.ledgerReal, REPO_MAP_FILE);
  const existing = safeReadLedgerFile(repoMapFile);
  const manualStart = "<!-- manual-notes:start -->";
  const manualEnd = "<!-- manual-notes:end -->";
  let manualSection = `${manualStart}\n_（可在此手工补充非显而易见的架构入口或命令说明，自动刷新会保留本区块）_\n${manualEnd}`;
  const mStartIdx = existing.indexOf(manualStart);
  const mEndIdx = existing.indexOf(manualEnd);
  if (mStartIdx !== -1 && mEndIdx > mStartIdx) {
    manualSection = existing.slice(mStartIdx, mEndIdx + manualEnd.length);
  }

  const topEntries: string[] = [];
  const keyFiles: string[] = [];
  let scriptsSection = "";

  try {
    const entries = fs.readdirSync(dirs.rootReal, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".agents") continue;
      if (SKIP_REPO_DIRS.has(e.name)) continue;
      if (e.isDirectory()) {
        let childCount = 0;
        try {
          childCount = fs.readdirSync(path.join(dirs.rootReal, e.name)).length;
        } catch {
          childCount = 0;
        }
        topEntries.push(`- \`${e.name}/\` (${childCount} 项)`);
      } else if (e.isFile()) {
        topEntries.push(`- \`${e.name}\``);
        if (/^(index\.html|package\.json|GAME_DESIGN\.md|AGENTS\.md|README\.md)$/i.test(e.name)) {
          keyFiles.push(`\`${e.name}\``);
        }
      }
    }

    const pkgPath = path.join(dirs.rootReal, "package.json");
    if (fs.existsSync(pkgPath) && !fs.lstatSync(pkgPath).isSymbolicLink()) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          scripts?: Record<string, string>;
        };
        if (pkg.scripts && Object.keys(pkg.scripts).length > 0) {
          scriptsSection = Object.entries(pkg.scripts)
            .slice(0, 8)
            .map(([k, v]) => `- \`npm run ${k}\` -> \`${String(v).slice(0, 80)}\``)
            .join("\n");
        }
      } catch {
        // 忽略格式异常的 package.json
      }
    }
  } catch {
    // 忽略扫描异常
  }

  const listing = scanProjectKnowledge("", dirs.rootReal);
  const canonicalDocs = listing.items
    .filter(
      (i) =>
        !i.isLedger &&
        i.kind !== "image" &&
        i.kind !== "video" &&
        i.kind !== "audio" &&
        i.docStatus !== "superseded" &&
        i.docStatus !== "archived",
    )
    .slice(0, 12);

  const lines = [
    `# ${projectName} · 项目活地图 (REPO_MAP)`,
    "",
    `- **引擎类型**: ${engineType}`,
    `- **核心入口文件**: ${keyFiles.length > 0 ? keyFiles.join("、") : "以子目录模块为准"}`,
    "",
    "## 顶层目录与文件结构",
    ...(topEntries.length > 0 ? topEntries.slice(0, 30) : ["- （空目录）"]),
    ...(scriptsSection ? ["", "## 可用命令脚本", scriptsSection] : []),
    ...(canonicalDocs.length > 0
      ? [
          "",
          "## 现行核心文档指针",
          ...canonicalDocs.map((d) => `- \`${d.path}\` — ${d.title} (${d.category})`),
        ]
      : []),
    "",
    "## 人工补充备注",
    manualSection,
    "",
  ];

  const content = lines.join("\n");
  safeWriteLedgerFile(dirs.rootReal, repoMapFile, content);
  return content;
}

/** 0-Token 确定性刷新 STATE_DIGEST.md（当前进度 + 近期产物 + 最新压缩快照） */
export function refreshProjectStateDigest(
  db: Database.Database,
  projectId: string,
  workspaceRoot: string | null,
  projectName = "Project",
  engineType = "web",
): string {
  if (!workspaceRoot) return "";
  const dirs = ensureSafeLedgerDir(workspaceRoot);
  if (!dirs) return "";

  const threadRow = db
    .prepare(
      "SELECT active_goal, latest_digest, status, compaction_count FROM project_dispatch_threads WHERE project_id = ?",
    )
    .get(projectId) as
    | {
        active_goal: string;
        latest_digest: string;
        status: string;
        compaction_count: number;
      }
    | undefined;

  const jobRows = db
    .prepare(
      `SELECT id, task_title, role_label, status, model_tier, gate_status, blocked_reason, finished_at
       FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 12`,
    )
    .all(projectId) as Array<{
    id: string;
    task_title: string;
    role_label: string;
    status: string;
    model_tier: string | null;
    gate_status: string | null;
    blocked_reason: string | null;
    finished_at: number | null;
  }>;

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_cnt
       FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL`,
    )
    .get(projectId) as { total: number; done_cnt: number | null };

  const latestCompaction = getLatestCompaction(db, projectId);
  const doneCnt = totalRow.done_cnt ?? 0;

  const lines = [
    `# ${projectName} · 现行系统状态摘要 (STATE_DIGEST)`,
    "",
    `- **引擎类型**: ${engineType} | **会话状态**: ${threadRow?.status ?? "idle"} | **任务进度**: ${doneCnt}/${totalRow.total} | **已压缩轮数**: ${threadRow?.compaction_count ?? 0}`,
    `- **当前主线目标**: ${threadRow?.active_goal || "暂无"}`,
    `- **最新进展**: ${threadRow?.latest_digest || "待命"}`,
    "",
    "## 近期任务记录",
    ...(jobRows.length > 0
      ? jobRows.map((j) => {
          const extras = [
            j.status,
            j.model_tier ? j.model_tier.toUpperCase() : null,
            j.gate_status ? `gate=${j.gate_status}` : null,
            j.blocked_reason ? `受阻: ${j.blocked_reason}` : null,
          ]
            .filter(Boolean)
            .join(", ");
          return `- [${j.role_label}] ${j.task_title} (${extras})`;
        })
      : ["- 暂无执行记录"]),
    ...(latestCompaction
      ? [
          "",
          `## 最近记忆压缩快照 (#${latestCompaction.seqNo})`,
          latestCompaction.summaryMd.slice(0, 700),
        ]
      : []),
    "",
  ];

  const content = lines.join("\n");
  const stateFile = path.join(dirs.ledgerReal, STATE_DIGEST_FILE);
  safeWriteLedgerFile(dirs.rootReal, stateFile, content);
  return content;
}

export function getProjectLedgersPayload(
  db: Database.Database,
  projectId: string,
  workspaceRoot: string | null,
  projectName = "Project",
  engineType = "web",
): ProjectLedgersPayload {
  const defaultBase = CANONICAL_LEDGER_DIR_REL;
  const constraintsPath = `${defaultBase}/${CONSTRAINTS_FILE}`;
  const repoMapPath = `${defaultBase}/${REPO_MAP_FILE}`;
  const stateDigestPath = `${defaultBase}/${STATE_DIGEST_FILE}`;

  if (!workspaceRoot) {
    return {
      workspaceRoot: null,
      constraintsPath,
      repoMapPath,
      stateDigestPath,
      constraintsMd: "",
      repoMapMd: "",
      stateDigestMd: "",
      updatedAt: Date.now(),
    };
  }

  ensureProjectLedgers(workspaceRoot, projectName, engineType);
  const dirs = ensureSafeLedgerDir(workspaceRoot);
  if (!dirs) {
    return {
      workspaceRoot,
      constraintsPath,
      repoMapPath,
      stateDigestPath,
      constraintsMd: "",
      repoMapMd: "",
      stateDigestMd: "",
      updatedAt: Date.now(),
    };
  }

  const cFile = path.join(dirs.ledgerReal, CONSTRAINTS_FILE);
  const rFile = path.join(dirs.ledgerReal, REPO_MAP_FILE);
  const sFile = path.join(dirs.ledgerReal, STATE_DIGEST_FILE);
  let stateDigestMd = safeReadLedgerFile(sFile);
  if (!stateDigestMd.trim()) {
    stateDigestMd = refreshProjectStateDigest(db, projectId, workspaceRoot, projectName, engineType);
  }

  return {
    workspaceRoot: dirs.rootReal,
    constraintsPath: `${dirs.ledgerDirRel}/${CONSTRAINTS_FILE}`,
    repoMapPath: `${dirs.ledgerDirRel}/${REPO_MAP_FILE}`,
    stateDigestPath: `${dirs.ledgerDirRel}/${STATE_DIGEST_FILE}`,
    constraintsMd: safeReadLedgerFile(cFile),
    repoMapMd: safeReadLedgerFile(rFile),
    stateDigestMd,
    updatedAt: Date.now(),
  };
}

/** 读取固定预算内（< 3k tokens）的三账本文本供固定 Prompt 前缀注入，最大化 Prompt Cache 命中 */
export function readPinnedLedgersForPrompt(
  db: Database.Database,
  projectId: string,
  workspaceRoot: string | null,
  projectName = "Project",
  engineType = "web",
): { constraintsMd: string; repoMapMd: string; stateDigestMd: string } {
  const payload = getProjectLedgersPayload(
    db,
    projectId,
    workspaceRoot,
    projectName,
    engineType,
  );
  return {
    constraintsMd: payload.constraintsMd.slice(0, 4000),
    repoMapMd: payload.repoMapMd.slice(0, 2500),
    stateDigestMd: payload.stateDigestMd.slice(0, 1800),
  };
}

function mapCompactionRow(row: CompactionRow): DispatchCompactionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    seqNo: row.seq_no,
    coveredMessageCount: row.covered_message_count,
    coveredFromAt: row.covered_from_at,
    coveredToAt: row.covered_to_at,
    summaryMd: row.summary_md,
    constraintsAdded: parseJson<string[]>(row.constraints_added_json, []),
    openItems: parseJson<string[]>(row.open_items_json, []),
    sourceRefs: parseJson<string[]>(row.source_refs_json, []),
    estimatedTokensSaved: row.estimated_tokens_saved,
    createdAt: row.created_at,
  };
}

export function getLatestCompaction(
  db: Database.Database,
  projectId: string,
): DispatchCompactionRecord | null {
  const row = db
    .prepare(
      "SELECT * FROM dispatch_compactions WHERE project_id = ? ORDER BY seq_no DESC LIMIT 1",
    )
    .get(projectId) as CompactionRow | undefined;
  return row ? mapCompactionRow(row) : null;
}

export function listCompactions(
  db: Database.Database,
  projectId: string,
): DispatchCompactionRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM dispatch_compactions WHERE project_id = ? ORDER BY seq_no DESC LIMIT 20",
    )
    .all(projectId) as CompactionRow[];
  return rows.map(mapCompactionRow);
}

/**
 * 保真滚动压缩历史消息：
 * - 保留最近 keepRecentCount（默认 6）条消息原文在上下文窗口中
 * - 将此前尚未压缩的历史消息压缩成带决策、硬约束、未决项与路径指针的结构化快照
 * - 同步将新拍板约束固化写入 CONSTRAINTS.md
 */
export function compactDispatchHistory(
  db: Database.Database,
  projectId: string,
  workspaceRoot: string | null,
  options?: {
    projectName?: string;
    engineType?: string;
    keepRecentCount?: number;
    minMessagesToCompact?: number;
  },
): DispatchCompactionRecord | null {
  const keepRecentCount = options?.keepRecentCount ?? 6;
  const minMessagesToCompact = options?.minMessagesToCompact ?? 2;

  const threadRow = db
    .prepare(
      "SELECT compacted_up_to_at, compaction_count FROM project_dispatch_threads WHERE project_id = ?",
    )
    .get(projectId) as
    | { compacted_up_to_at: number | null; compaction_count: number }
    | undefined;
  const prevCompactedAt = threadRow?.compacted_up_to_at ?? 0;

  const allMsgs = db
    .prepare(
      `SELECT id, role, kind, content_md, payload_json, status, decision_choice, created_at
       FROM dispatch_messages
       WHERE project_id = ?
       ORDER BY created_at ASC`,
    )
    .all(projectId) as Array<{
    id: string;
    role: string;
    kind: string;
    content_md: string;
    payload_json: string;
    status: string;
    decision_choice: string | null;
    created_at: number;
  }>;

  if (allMsgs.length <= keepRecentCount) {
    return null;
  }

  const tailCutoffIdx = allMsgs.length - keepRecentCount;
  const candidates = allMsgs
    .slice(0, tailCutoffIdx)
    .filter((m) => m.created_at > prevCompactedAt);

  if (candidates.length < minMessagesToCompact) {
    return null;
  }

  const prevSnapshot = getLatestCompaction(db, projectId);
  const nextSeqNo = (prevSnapshot?.seqNo ?? 0) + 1;

  const constraintsAdded: string[] = [];
  const openItems: string[] = [];
  const sourceRefs = new Set<string>(prevSnapshot?.sourceRefs ?? []);
  const bulletLines: string[] = [];
  let rawChars = 0;

  for (const m of candidates) {
    rawChars += m.content_md.length;
    const payload = parseJson<Record<string, unknown>>(m.payload_json, {});

    const matches = m.content_md.match(
      /(?:\.gamestudio\/docs|\.gamestudio\/ledger|docs|Client|apps|src)\/[A-Za-z0-9_.\-/]+/g,
    );
    if (matches) {
      for (const p of matches.slice(0, 6)) {
        sourceRefs.add(p);
      }
    }

    if (m.kind === "decision_card") {
      const title = typeof payload.title === "string" ? payload.title : "关键确认";
      if (m.status === "resolved" && m.decision_choice) {
        const line = `已拍板「${title}」：选择「${m.decision_choice}」`;
        constraintsAdded.push(line);
        bulletLines.push(`- [决策] ${line} (msg:${m.id.slice(0, 8)})`);
        appendProjectConstraint(workspaceRoot, {
          text: line,
          source: `msg:${m.id.slice(0, 8)}`,
          projectName: options?.projectName,
          engineType: options?.engineType,
        });
      } else if (m.status === "pending_decision") {
        const q = typeof payload.question === "string" ? payload.question : m.content_md;
        openItems.push(`待拍板「${title}」: ${q.slice(0, 120)}`);
      }
      continue;
    }

    if (m.kind === "outcome_card") {
      bulletLines.push(
        `- [成果] ${m.content_md.replace(/\s+/g, " ").trim().slice(0, 220)}`,
      );
      continue;
    }

    if (m.role === "user") {
      bulletLines.push(
        `- [制作人需求] ${m.content_md.replace(/\s+/g, " ").trim().slice(0, 200)}`,
      );
    } else if (m.role === "dispatcher" && m.kind === "text") {
      bulletLines.push(
        `- [调度路由] ${m.content_md.replace(/\s+/g, " ").trim().slice(0, 140)}`,
      );
    }
  }

  const cleanedPrevSummary = prevSnapshot
    ? prevSnapshot.summaryMd
        .replace(/^(?:###\s*前序累积脉络\s*\r?\n)+/gm, "")
        .trim()
    : "";
  const prevExcerpt = cleanedPrevSummary
    ? cleanedPrevSummary.split(/\r?\n/).slice(0, 10).join("\n")
    : "";

  const summaryParts = [
    ...(prevExcerpt ? ["### 前序累积脉络", prevExcerpt, ""] : []),
    `### 第 #${nextSeqNo} 轮归档摘要（共压缩 ${candidates.length} 条历史对话）`,
    ...bulletLines.slice(-18),
    ...(openItems.length > 0
      ? ["", "### 未闭环事项", ...openItems.map((o) => `- ${o}`)]
      : []),
  ];

  const summaryMd = summaryParts.join("\n").slice(0, 3200);
  const coveredFromAt = candidates[0]!.created_at;
  const coveredToAt = candidates[candidates.length - 1]!.created_at;
  const estimatedTokensSaved = Math.max(
    50,
    Math.round((rawChars - summaryMd.length) / 3),
  );
  const id = crypto.randomUUID();
  const now = Date.now();
  const refList = Array.from(sourceRefs).slice(0, 24);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO dispatch_compactions (
        id, project_id, seq_no, covered_message_count, covered_from_at, covered_to_at,
        summary_md, constraints_added_json, open_items_json, source_refs_json,
        estimated_tokens_saved, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      projectId,
      nextSeqNo,
      candidates.length,
      coveredFromAt,
      coveredToAt,
      summaryMd,
      stringifyJson(constraintsAdded),
      stringifyJson(openItems),
      stringifyJson(refList),
      estimatedTokensSaved,
      now,
    );

    db.prepare(
      `UPDATE project_dispatch_threads
       SET compacted_up_to_at = ?, compaction_count = ?, updated_at = ?
       WHERE project_id = ?`,
    ).run(coveredToAt, (threadRow?.compaction_count ?? 0) + 1, now, projectId);
  })();

  refreshProjectStateDigest(
    db,
    projectId,
    workspaceRoot,
    options?.projectName,
    options?.engineType,
  );

  const row = db
    .prepare("SELECT * FROM dispatch_compactions WHERE id = ?")
    .get(id) as CompactionRow;
  return mapCompactionRow(row);
}
