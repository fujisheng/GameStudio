import fs from "node:fs";
import path from "node:path";
import {
  SEARCH_DEFAULT_LIMIT_PER_KIND,
  SEARCH_HIT_KINDS,
  SEARCH_MAX_TOTAL_HITS,
  SearchResponseSchema,
  type Project,
  type SearchGroups,
  type SearchHit,
  type SearchHitKind,
  type SearchQuery,
  type SearchResponse,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import type { AppContext } from "../http/middleware.js";
import { parseJson } from "./json-helpers.js";
import { scanProjectKnowledge } from "./project-knowledge-service.js";

const MAX_REPORT_READ_BYTES = 256 * 1024;
const MAX_WIKI_READ_BYTES = 64 * 1024;
const MAX_SNIPPET_LEN = 140;
const MAX_CONTENT_CACHE_ENTRIES = 500;
const SQL_WORK_ITEM_LIMIT = 500;
const SQL_REPORT_LIMIT = 300;
const SQL_MEMBER_LIMIT = 300;
const SQL_THREAD_LIMIT = 500;
const SQL_MESSAGE_LIMIT = 400;

const REPORT_ALLOWED_EXTS = new Set([".md", ".txt", ".markdown"]);
const SECRET_PATH_RE =
  /(^|\/)(\.env(?:\..+)?|.*\.(?:pem|key|p12|pfx|jks|keystore)|.*(?:secret|credential|private[_-]?key).*)$/i;

const BINARY_MEDIA_KINDS = new Set(["image", "video", "audio"]);

interface CachedFileContent {
  mtimeMs: number;
  size: number;
  maxBytes: number;
  content: string;
}

interface RankedHit {
  hit: SearchHit;
  score: number;
  updatedAt: number;
  projectIndex: number;
}

interface WorkItemSearchRow {
  id: string;
  project_id: string;
  number: number;
  milestone_id: string | null;
  title: string;
  description_md: string;
  done_means: string;
  item_type: string;
  status: string;
  priority: string;
  labels_json: string;
  phase_name: string;
  is_milestone: number;
  updated_at: number;
}

interface ReportSearchRow {
  task_id: string;
  project_id: string;
  title: string;
  role_label: string;
  source: string;
  report_type: string;
  executive_summary: string;
  decisions_json: string;
  outcome_json: string;
  report_md_path: string | null;
  updated_at: number;
  job_status: string | null;
}

interface MemberSearchRow {
  project_id: string;
  member_id: string;
  kind: string;
  slug: string | null;
  display_name: string;
  org_role: string;
  title: string;
  role_profile_name: string | null;
  updated_at: number;
}

interface ThreadSearchRow {
  id: string;
  project_id: string;
  kind: "home" | "channel" | "dm" | "item";
  title: string;
  description: string;
  owner_member_id: string | null;
  work_item_id: string | null;
  is_private: number;
  participants_json: string;
  updated_at: number;
}

interface MessageSearchRow {
  thread_id: string;
  project_id: string;
  subject: string;
  body_md: string;
  created_at: number;
}

/** 转义 SQLite LIKE 特殊通配符 `%`、`_`、`\`（配合 `ESCAPE '\'` 使用）。 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

function isContainedPath(rootReal: string, target: string): boolean {
  return target === rootReal || target.startsWith(rootReal + path.sep);
}

function tryExistingDirRealpath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  try {
    const resolved = path.resolve(trimmed);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return null;
    }
    return fs.realpathSync(resolved);
  } catch {
    return null;
  }
}

function extractProjectSettingsWorkspaceCandidates(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  if (!settings || typeof settings !== "object") return [];
  const out: string[] = [];
  for (const key of ["starterWebDir", "workspaceRoot", "localPath", "repoPath"]) {
    const val = settings[key];
    if (typeof val === "string" && val.trim()) {
      out.push(val.trim());
    }
  }
  return out;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function extractSnippet(
  rawText: string,
  qLower: string,
  maxLen = MAX_SNIPPET_LEN,
): string | undefined {
  const clean = collapseWhitespace(rawText);
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx < 0) {
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, maxLen - 1)}…`;
  }
  if (clean.length <= maxLen) return clean;
  const contextBefore = Math.min(40, Math.floor((maxLen - qLower.length) / 2));
  const start = Math.max(0, idx - contextBefore);
  const end = Math.min(clean.length, start + maxLen);
  const adjustedStart = Math.max(0, end - maxLen);
  const prefix = adjustedStart > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(adjustedStart, end)}${suffix}`;
}

function scoreMatch(
  qLower: string,
  fields: {
    primary?: ReadonlyArray<string | null | undefined>;
    secondary?: ReadonlyArray<string | null | undefined>;
    body?: ReadonlyArray<string | null | undefined>;
  },
): number {
  let best = 0;
  for (const raw of fields.primary ?? []) {
    if (!raw) continue;
    const val = raw.trim().toLowerCase();
    if (!val) continue;
    if (val === qLower) return 100;
    if (val.startsWith(qLower)) best = Math.max(best, 80);
    else if (val.includes(qLower)) best = Math.max(best, 60);
  }
  if (best >= 60) return best;

  for (const raw of fields.secondary ?? []) {
    if (!raw) continue;
    const val = raw.trim().toLowerCase();
    if (!val) continue;
    if (val.startsWith(qLower)) best = Math.max(best, 45);
    else if (val.includes(qLower)) best = Math.max(best, 40);
  }
  if (best >= 40) return best;

  for (const raw of fields.body ?? []) {
    if (!raw) continue;
    const val = raw.toLowerCase();
    if (val.includes(qLower)) return 20;
  }
  return best;
}

function makeEmptyGroups(): SearchGroups {
  return {
    project: [],
    work_item: [],
    report: [],
    wiki_doc: [],
    member: [],
    thread: [],
  };
}

function parseStringArray(rawJson: string): string[] {
  const parsed = parseJson<unknown>(rawJson, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => typeof item === "string");
}

function extractReportTextExtras(decisionsJson: string, outcomeJson: string): string {
  const parts: string[] = [];
  const decisions = parseJson<unknown>(decisionsJson, []);
  if (Array.isArray(decisions)) {
    for (const d of decisions) {
      if (d && typeof d === "object") {
        const rec = d as Record<string, unknown>;
        if (typeof rec.title === "string") parts.push(rec.title);
        if (typeof rec.decision === "string") parts.push(rec.decision);
        if (typeof rec.rationale === "string") parts.push(rec.rationale);
      }
    }
  }
  const outcome = parseJson<Record<string, unknown>>(outcomeJson, {});
  if (outcome && typeof outcome === "object") {
    if (typeof outcome.achieved === "string") parts.push(outcome.achieved);
    if (typeof outcome.verification === "string") parts.push(outcome.verification);
    if (Array.isArray(outcome.metrics)) {
      for (const m of outcome.metrics) {
        if (typeof m === "string") parts.push(m);
      }
    }
  }
  return parts.join(" ");
}

function rankAndCompare(a: RankedHit, b: RankedHit): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
  if (a.projectIndex !== b.projectIndex) return a.projectIndex - b.projectIndex;
  const titleDiff = a.hit.title.localeCompare(b.hit.title, "zh-CN");
  if (titleDiff !== 0) return titleDiff;
  return a.hit.id.localeCompare(b.hit.id);
}

/**
 * 跨项目全局全文搜索服务（G-13 · GET /api/search）。
 *
 * - 只读查询现有 SQLite 表与项目工作区允许范围内的文本文件，无新迁移。
 * - 严格按 `authService.getAccessibleProjectIds(user)` 做项目级 RBAC 隔离，
 *   并对 `org_threads` 应用与 `OrgMessageBus.canViewThread` 一致的私聊/私有线程权限过滤。
 * - 对 LIKE 查询词做 `%`、`_`、`\` 转义（`ESCAPE '\'`），防止通配符注入。
 * - 文件读取校验 `realpath` 白名单、拒绝符号链接/穿越/敏感文件，并严格限制字节上限（报告 ≤256KB、Wiki ≤64KB）。
 * - 性能：除 Wiki 文档按项目调用 `scanProjectKnowledge`（受项目数控制）外，
 *   工作项、报告、成员、线程、消息及工作区路径均按可访问项目批量 `IN` 查询。
 */
export class GlobalSearchService {
  private readonly fileContentCache = new Map<string, CachedFileContent>();

  constructor(private readonly ctx: AppContext) {}

  clearCache(): void {
    this.fileContentCache.clear();
  }

  search(user: AuthUser, query: SearchQuery): SearchResponse {
    const nowMs = Date.now();
    const trimmed = query.q.trim();
    const groups = makeEmptyGroups();
    const groupTotals: Record<SearchHitKind, number> = {
      project: 0,
      work_item: 0,
      report: 0,
      wiki_doc: 0,
      member: 0,
      thread: 0,
    };

    if (!trimmed) {
      return SearchResponseSchema.parse({
        query: "",
        generatedAt: nowMs,
        groups,
        total: 0,
        hasMore: false,
        totalMatched: 0,
        groupTotals,
      });
    }

    const allowed = this.ctx.authService.getAccessibleProjectIds(user);
    const visibleProjects = this.ctx.projectService
      .listProjects()
      .filter((p) => (!allowed || allowed.has(p.id)) && (!query.projectId || p.id === query.projectId));

    if (visibleProjects.length === 0) {
      return SearchResponseSchema.parse({
        query: trimmed,
        generatedAt: nowMs,
        groups,
        total: 0,
        hasMore: false,
        totalMatched: 0,
        groupTotals,
      });
    }

    const qLower = trimmed.toLowerCase();
    const likePattern = `%${escapeLikePattern(qLower)}%`;
    const requestedKinds = new Set<SearchHitKind>(query.kinds ?? SEARCH_HIT_KINDS);
    const perKindLimit = query.limit ?? SEARCH_DEFAULT_LIMIT_PER_KIND;

    const projectById = new Map(visibleProjects.map((p) => [p.id, p]));
    const projectIndexById = new Map(visibleProjects.map((p, idx) => [p.id, idx]));
    const projectIds = visibleProjects.map((p) => p.id);
    const placeholders = projectIds.map(() => "?").join(", ");

    const needsWorkspaceRoots =
      requestedKinds.has("report") || requestedKinds.has("wiki_doc");
    const workspaceRoots = needsWorkspaceRoots
      ? this.resolveWorkspaceRootsByProject(visibleProjects)
      : new Map<string, string | null>();

    const rankedByKind: Record<SearchHitKind, RankedHit[]> = {
      project: [],
      work_item: [],
      report: [],
      wiki_doc: [],
      member: [],
      thread: [],
    };

    if (requestedKinds.has("project")) {
      rankedByKind.project = this.searchProjects(visibleProjects, qLower);
    }
    if (requestedKinds.has("work_item")) {
      rankedByKind.work_item = this.searchWorkItems(
        projectIds,
        placeholders,
        projectById,
        projectIndexById,
        qLower,
        likePattern,
      );
    }
    if (requestedKinds.has("report")) {
      rankedByKind.report = this.searchReports(
        projectIds,
        placeholders,
        projectById,
        projectIndexById,
        workspaceRoots,
        qLower,
      );
    }
    if (requestedKinds.has("wiki_doc")) {
      rankedByKind.wiki_doc = this.searchWikiDocs(
        visibleProjects,
        workspaceRoots,
        qLower,
      );
    }
    if (requestedKinds.has("member")) {
      rankedByKind.member = this.searchMembers(
        projectIds,
        placeholders,
        projectById,
        projectIndexById,
        qLower,
        likePattern,
      );
    }
    if (requestedKinds.has("thread")) {
      const actorMemberId = this.ctx.memberIdentityService.resolveMemberIdForUser(
        user,
        this.ctx.producerMemberId,
      );
      rankedByKind.thread = this.searchThreads(
        user,
        actorMemberId,
        projectIds,
        placeholders,
        projectById,
        projectIndexById,
        qLower,
        likePattern,
      );
    }

    let hasMore = false;
    let totalMatched = 0;

    for (const kind of SEARCH_HIT_KINDS) {
      const list = rankedByKind[kind];
      list.sort(rankAndCompare);
      groupTotals[kind] = list.length;
      totalMatched += list.length;
      if (list.length > perKindLimit) {
        hasMore = true;
      }
      groups[kind] = list.slice(0, perKindLimit).map((entry) => entry.hit);
    }

    // Enforce global cap (100) using round-robin allocation so no non-empty group is starved
    const rawTotal = SEARCH_HIT_KINDS.reduce((sum, k) => sum + groups[k].length, 0);
    if (rawTotal > SEARCH_MAX_TOTAL_HITS) {
      hasMore = true;
      const capped = makeEmptyGroups();
      let allocated = 0;
      let cursor = 0;
      while (allocated < SEARCH_MAX_TOTAL_HITS) {
        let progressed = false;
        for (const kind of SEARCH_HIT_KINDS) {
          if (allocated >= SEARCH_MAX_TOTAL_HITS) break;
          if (cursor < groups[kind].length) {
            capped[kind].push(groups[kind][cursor]!);
            allocated += 1;
            progressed = true;
          }
        }
        if (!progressed) break;
        cursor += 1;
      }
      for (const kind of SEARCH_HIT_KINDS) {
        groups[kind] = capped[kind];
      }
    }

    const total = SEARCH_HIT_KINDS.reduce((sum, k) => sum + groups[k].length, 0);

    return SearchResponseSchema.parse({
      query: trimmed,
      generatedAt: nowMs,
      groups,
      total,
      hasMore,
      totalMatched,
      groupTotals,
    });
  }

  private resolveWorkspaceRootsByProject(projects: Project[]): Map<string, string | null> {
    const roots = new Map<string, string | null>();
    if (projects.length === 0) return roots;
    const ids = projects.map((p) => p.id);
    const placeholders = ids.map(() => "?").join(", ");

    try {
      const rows = this.ctx.db
        .prepare(
          `SELECT project_id, orca_repo_path
           FROM project_dispatch_threads
           WHERE project_id IN (${placeholders}) AND orca_repo_path IS NOT NULL`,
        )
        .all(...ids) as Array<{ project_id: string; orca_repo_path: string | null }>;
      for (const row of rows) {
        if (roots.has(row.project_id)) continue;
        const real = tryExistingDirRealpath(row.orca_repo_path);
        if (real) roots.set(row.project_id, real);
      }
    } catch {
      // ignore missing table/column in partial DBs
    }

    for (const p of projects) {
      if (roots.has(p.id)) continue;
      for (const candidate of extractProjectSettingsWorkspaceCandidates(p.settings)) {
        const real = tryExistingDirRealpath(candidate);
        if (real) {
          roots.set(p.id, real);
          break;
        }
      }
    }

    const unresolvedIds = ids.filter((id) => !roots.has(id));
    if (unresolvedIds.length > 0) {
      const uPh = unresolvedIds.map(() => "?").join(", ");
      try {
        const bindings = this.ctx.db
          .prepare(
            `SELECT project_id, local_path
             FROM runner_project_bindings
             WHERE enabled = 1 AND project_id IN (${uPh})
             ORDER BY is_primary DESC, id ASC`,
          )
          .all(...unresolvedIds) as Array<{ project_id: string; local_path: string | null }>;
        for (const b of bindings) {
          if (roots.has(b.project_id)) continue;
          const real = tryExistingDirRealpath(b.local_path);
          if (real) roots.set(b.project_id, real);
        }
      } catch {
        // ignore
      }
    }

    for (const id of ids) {
      if (!roots.has(id)) roots.set(id, null);
    }
    return roots;
  }

  private safeReadBoundedTextFile(
    workspaceRoot: string,
    relPath: string,
    maxBytes: number,
    allowedExts?: ReadonlySet<string>,
  ): string | null {
    if (!relPath || relPath.includes("\0") || relPath.includes("\\")) {
      return null;
    }
    if (path.isAbsolute(relPath)) {
      return null;
    }
    const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized) return null;
    const segments = normalized.split("/");
    if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
      return null;
    }
    if (SECRET_PATH_RE.test(normalized)) {
      return null;
    }
    if (allowedExts) {
      const ext = path.posix.extname(normalized).toLowerCase();
      if (!allowedExts.has(ext)) return null;
    }

    let rootReal: string;
    let fileReal: string;
    let stat: fs.Stats;
    try {
      rootReal = fs.realpathSync(workspaceRoot);
      const candidate = path.resolve(rootReal, normalized);
      if (!isContainedPath(rootReal, candidate)) {
        return null;
      }
      if (!fs.existsSync(candidate)) {
        return null;
      }
      const lstat = fs.lstatSync(candidate);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        return null;
      }
      fileReal = fs.realpathSync(candidate);
      if (!isContainedPath(rootReal, fileReal)) {
        return null;
      }
      stat = fs.statSync(fileReal);
      if (!stat.isFile()) return null;
    } catch {
      return null;
    }

    const cached = this.fileContentCache.get(fileReal);
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size &&
      cached.maxBytes === maxBytes
    ) {
      this.fileContentCache.delete(fileReal);
      this.fileContentCache.set(fileReal, cached);
      return cached.content;
    }

    const bytesToRead = Math.min(stat.size, maxBytes);
    let content = "";
    if (bytesToRead > 0) {
      let fd: number | null = null;
      try {
        fd = fs.openSync(fileReal, "r");
        const buf = Buffer.allocUnsafe(bytesToRead);
        const bytesRead = fs.readSync(fd, buf, 0, bytesToRead, 0);
        content = buf.subarray(0, bytesRead).toString("utf8");
        if (bytesToRead < stat.size && content.endsWith("\uFFFD")) {
          content = content.slice(0, -1);
        }
      } catch {
        return null;
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore close error
          }
        }
      }
    }

    if (this.fileContentCache.size >= MAX_CONTENT_CACHE_ENTRIES) {
      const oldestKey = this.fileContentCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.fileContentCache.delete(oldestKey);
      }
    }
    this.fileContentCache.set(fileReal, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      maxBytes,
      content,
    });
    return content;
  }

  private searchProjects(projects: Project[], qLower: string): RankedHit[] {
    const out: RankedHit[] = [];
    projects.forEach((project, idx) => {
      const score = scoreMatch(qLower, {
        primary: [project.name, project.slug],
        secondary: [project.engineType, project.status],
        body: [project.description],
      });
      if (score <= 0) return;
      const snippet = project.description.trim()
        ? extractSnippet(project.description, qLower)
        : undefined;
      out.push({
        score,
        updatedAt: project.updatedAt,
        projectIndex: idx,
        hit: {
          id: project.id,
          kind: "project",
          title: project.name,
          subtitle: `${project.engineType} · ${project.slug}`,
          ...(snippet ? { snippet } : {}),
          projectId: project.id,
          projectName: project.name,
          score,
          meta: {
            slug: project.slug,
            engineType: project.engineType,
            status: project.status,
          },
        },
      });
    });
    return out;
  }

  private searchWorkItems(
    projectIds: string[],
    placeholders: string,
    projectById: Map<string, Project>,
    projectIndexById: Map<string, number>,
    qLower: string,
    likePattern: string,
  ): RankedHit[] {
    const rows = this.ctx.db
      .prepare(
        `SELECT id, project_id, number, milestone_id, title, description_md, done_means,
                item_type, status, priority, labels_json, phase_name, is_milestone, updated_at
         FROM work_items
         WHERE archived_at IS NULL
           AND project_id IN (${placeholders})
           AND (
             LOWER('WI-' || number) LIKE ? ESCAPE '\\'
             OR LOWER(title) LIKE ? ESCAPE '\\'
             OR LOWER(description_md) LIKE ? ESCAPE '\\'
             OR LOWER(done_means) LIKE ? ESCAPE '\\'
             OR LOWER(labels_json) LIKE ? ESCAPE '\\'
             OR LOWER(phase_name) LIKE ? ESCAPE '\\'
           )
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(
        ...projectIds,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        SQL_WORK_ITEM_LIMIT,
      ) as WorkItemSearchRow[];

    const out: RankedHit[] = [];
    for (const row of rows) {
      const project = projectById.get(row.project_id);
      if (!project) continue;
      const key = `WI-${row.number}`;
      const labels = parseStringArray(row.labels_json);
      const score = scoreMatch(qLower, {
        primary: [row.title, key],
        secondary: [row.phase_name, ...labels],
        body: [row.description_md, row.done_means],
      });
      if (score <= 0) continue;

      let snippet: string | undefined;
      if (row.description_md.toLowerCase().includes(qLower)) {
        snippet = extractSnippet(row.description_md, qLower);
      } else if (row.done_means.toLowerCase().includes(qLower)) {
        snippet = extractSnippet(row.done_means, qLower);
      } else if (row.phase_name.toLowerCase().includes(qLower)) {
        snippet = extractSnippet(`阶段：${row.phase_name}`, qLower);
      } else if (labels.some((l) => l.toLowerCase().includes(qLower))) {
        snippet = extractSnippet(`标签：${labels.join(" · ")}`, qLower);
      } else if (row.description_md.trim()) {
        snippet = extractSnippet(row.description_md, qLower);
      }

      const subtitleParts = [key, row.status, row.priority.toUpperCase()];
      if (row.phase_name.trim()) subtitleParts.push(row.phase_name.trim());

      out.push({
        score,
        updatedAt: row.updated_at,
        projectIndex: projectIndexById.get(row.project_id) ?? 0,
        hit: {
          id: row.id,
          kind: "work_item",
          title: row.title || key,
          subtitle: subtitleParts.join(" · "),
          ...(snippet ? { snippet } : {}),
          projectId: project.id,
          projectName: project.name,
          score,
          meta: {
            key,
            number: row.number,
            status: row.status,
            priority: row.priority,
            itemType: row.item_type,
            phaseName: row.phase_name,
            milestoneId: row.milestone_id,
            isMilestone: row.is_milestone === 1 || row.item_type === "milestone",
            labels,
          },
        },
      });
    }
    return out;
  }

  private searchReports(
    projectIds: string[],
    placeholders: string,
    projectById: Map<string, Project>,
    projectIndexById: Map<string, number>,
    workspaceRoots: Map<string, string | null>,
    qLower: string,
  ): RankedHit[] {
    const rows = this.ctx.db
      .prepare(
        `SELECT r.task_id, r.project_id, r.title, r.role_label, r.source, r.report_type,
                r.executive_summary, r.decisions_json, r.outcome_json, r.report_md_path,
                r.updated_at, j.status AS job_status
         FROM task_reports r
         LEFT JOIN orca_worker_jobs j ON j.id = r.task_id
         WHERE r.project_id IN (${placeholders})
           AND (j.archived_at IS NULL OR j.id IS NULL)
         ORDER BY r.updated_at DESC
         LIMIT ?`,
      )
      .all(...projectIds, SQL_REPORT_LIMIT) as ReportSearchRow[];

    const out: RankedHit[] = [];
    for (const row of rows) {
      const project = projectById.get(row.project_id);
      if (!project) continue;
      const extras = extractReportTextExtras(row.decisions_json, row.outcome_json);
      let score = scoreMatch(qLower, {
        primary: [row.title],
        secondary: [row.role_label, row.report_type, row.job_status],
        body: [row.executive_summary, extras],
      });

      let snippet: string | undefined;
      if (row.executive_summary.toLowerCase().includes(qLower)) {
        snippet = extractSnippet(row.executive_summary, qLower);
      } else if (extras.toLowerCase().includes(qLower)) {
        snippet = extractSnippet(extras, qLower);
      }

      if (score === 0 && row.report_md_path) {
        const wsRoot = workspaceRoots.get(row.project_id) ?? null;
        if (wsRoot) {
          const fileContent = this.safeReadBoundedTextFile(
            wsRoot,
            row.report_md_path,
            MAX_REPORT_READ_BYTES,
            REPORT_ALLOWED_EXTS,
          );
          if (fileContent && fileContent.toLowerCase().includes(qLower)) {
            score = 20;
            snippet = extractSnippet(fileContent, qLower);
          }
        }
      }

      if (score <= 0) continue;
      if (!snippet && row.executive_summary.trim()) {
        snippet = extractSnippet(row.executive_summary, qLower);
      }

      const subtitleParts = [row.role_label || "任务报告"];
      if (row.report_type) subtitleParts.push(row.report_type);
      if (row.job_status) subtitleParts.push(row.job_status);

      out.push({
        score,
        updatedAt: row.updated_at,
        projectIndex: projectIndexById.get(row.project_id) ?? 0,
        hit: {
          id: row.task_id,
          kind: "report",
          title: row.title || row.task_id,
          subtitle: subtitleParts.join(" · "),
          ...(snippet ? { snippet } : {}),
          projectId: project.id,
          projectName: project.name,
          score,
          meta: {
            taskId: row.task_id,
            reportType: row.report_type || "engineering_delivery",
            roleLabel: row.role_label,
            status: row.job_status ?? "completed",
            source: row.source,
          },
        },
      });
    }
    return out;
  }

  private searchWikiDocs(
    projects: Project[],
    workspaceRoots: Map<string, string | null>,
    qLower: string,
  ): RankedHit[] {
    const out: RankedHit[] = [];
    projects.forEach((project, projectIndex) => {
      const wsRoot = workspaceRoots.get(project.id) ?? null;
      if (!wsRoot) return;
      const listing = scanProjectKnowledge(project.id, wsRoot, [], {
        admission: "admitted",
      });
      for (const item of listing.items) {
        if (BINARY_MEDIA_KINDS.has(item.kind)) continue;
        if (SECRET_PATH_RE.test(item.path)) continue;

        let score = scoreMatch(qLower, {
          primary: [item.title, item.name],
          secondary: [item.path, item.category, item.docType],
          body: [item.excerpt],
        });

        let snippet: string | undefined;
        if (item.excerpt.toLowerCase().includes(qLower)) {
          snippet = extractSnippet(item.excerpt, qLower);
        }

        if (score === 0) {
          const content = this.safeReadBoundedTextFile(
            wsRoot,
            item.path,
            MAX_WIKI_READ_BYTES,
          );
          if (content && content.toLowerCase().includes(qLower)) {
            score = 20;
            snippet = extractSnippet(content, qLower);
          }
        }

        if (score <= 0) continue;
        if (!snippet && item.excerpt.trim()) {
          snippet = extractSnippet(item.excerpt, qLower);
        }

        out.push({
          score,
          updatedAt: item.updatedAt,
          projectIndex,
          hit: {
            id: `${project.id}:${item.path}`,
            kind: "wiki_doc",
            title: item.title || item.name || item.path,
            subtitle: `${item.category} · ${item.path}`,
            ...(snippet ? { snippet } : {}),
            projectId: project.id,
            projectName: project.name,
            score,
            meta: {
              path: item.path,
              category: item.category,
              docType: item.docType,
              docStatus: item.docStatus,
              kind: item.kind,
            },
          },
        });
      }
    });
    return out;
  }

  private searchMembers(
    projectIds: string[],
    placeholders: string,
    projectById: Map<string, Project>,
    projectIndexById: Map<string, number>,
    qLower: string,
    likePattern: string,
  ): RankedHit[] {
    const rows = this.ctx.db
      .prepare(
        `SELECT pm.project_id, pm.member_id, m.kind, m.slug, m.display_name,
                pm.org_role, pm.title, rp.name AS role_profile_name, m.updated_at
         FROM project_members pm
         INNER JOIN members m ON m.id = pm.member_id
         LEFT JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
         WHERE pm.enabled = 1
           AND m.is_active = 1
           AND pm.project_id IN (${placeholders})
           AND (
             LOWER(m.display_name) LIKE ? ESCAPE '\\'
             OR LOWER(COALESCE(m.slug, '')) LIKE ? ESCAPE '\\'
             OR LOWER(COALESCE(pm.org_role, '')) LIKE ? ESCAPE '\\'
             OR LOWER(COALESCE(pm.title, '')) LIKE ? ESCAPE '\\'
             OR LOWER(COALESCE(m.kind, '')) LIKE ? ESCAPE '\\'
             OR LOWER(COALESCE(rp.name, '')) LIKE ? ESCAPE '\\'
           )
         ORDER BY m.updated_at DESC
         LIMIT ?`,
      )
      .all(
        ...projectIds,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        likePattern,
        SQL_MEMBER_LIMIT,
      ) as MemberSearchRow[];

    const out: RankedHit[] = [];
    for (const row of rows) {
      const project = projectById.get(row.project_id);
      if (!project) continue;
      const roleLabel = row.title.trim() || row.role_profile_name?.trim() || row.org_role;
      const isBot = row.kind === "bot" || row.kind === "agent" || row.kind === "pipeline";
      const score = scoreMatch(qLower, {
        primary: [row.display_name, row.slug],
        secondary: [roleLabel, row.org_role, row.kind],
      });
      if (score <= 0) continue;

      const subtitleParts = [roleLabel, isBot ? "Bot" : "成员"];
      if (row.slug) subtitleParts.push(`@${row.slug}`);

      out.push({
        score,
        updatedAt: row.updated_at,
        projectIndex: projectIndexById.get(row.project_id) ?? 0,
        hit: {
          id: `${row.project_id}:${row.member_id}`,
          kind: "member",
          title: row.display_name,
          subtitle: subtitleParts.join(" · "),
          projectId: project.id,
          projectName: project.name,
          score,
          meta: {
            memberId: row.member_id,
            slug: row.slug ?? null,
            orgRole: row.org_role,
            roleLabel,
            kind: row.kind,
            isBot,
          },
        },
      });
    }
    return out;
  }

  private searchThreads(
    user: AuthUser,
    actorMemberId: string,
    projectIds: string[],
    placeholders: string,
    projectById: Map<string, Project>,
    projectIndexById: Map<string, number>,
    qLower: string,
    likePattern: string,
  ): RankedHit[] {
    const ownerProjectIds = new Set<string>();
    if (user.role !== "admin" && actorMemberId) {
      const ownerRows = this.ctx.db
        .prepare(
          `SELECT project_id FROM project_members
           WHERE member_id = ? AND enabled = 1 AND org_role = 'owner'
             AND project_id IN (${placeholders})`,
        )
        .all(actorMemberId, ...projectIds) as Array<{ project_id: string }>;
      for (const r of ownerRows) ownerProjectIds.add(r.project_id);
    }

    const threadRows = this.ctx.db
      .prepare(
        `SELECT id, project_id, kind, title, description, owner_member_id,
                work_item_id, is_private, participants_json, updated_at
         FROM org_threads
         WHERE archived_at IS NULL
           AND project_id IN (${placeholders})
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(...projectIds, SQL_THREAD_LIMIT) as ThreadSearchRow[];

    const visibleThreads: Array<ThreadSearchRow & { participants: string[] }> = [];
    for (const row of threadRows) {
      const participants = parseStringArray(row.participants_json);
      const isPrivate = row.is_private === 1 || row.kind === "dm";
      if (isPrivate) {
        const canView =
          user.role === "admin" ||
          ownerProjectIds.has(row.project_id) ||
          (Boolean(actorMemberId) && participants.includes(actorMemberId)) ||
          (Boolean(actorMemberId) && row.owner_member_id === actorMemberId);
        if (!canView) continue;
      }
      visibleThreads.push({ ...row, participants });
    }

    if (visibleThreads.length === 0) return [];

    const matchedMsgByThread = new Map<string, MessageSearchRow>();
    const msgRows = this.ctx.db
      .prepare(
        `SELECT thread_id, project_id, subject, body_md, created_at
         FROM org_messages
         WHERE project_id IN (${placeholders})
           AND (LOWER(subject) LIKE ? ESCAPE '\\' OR LOWER(body_md) LIKE ? ESCAPE '\\')
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...projectIds, likePattern, likePattern, SQL_MESSAGE_LIMIT) as MessageSearchRow[];
    for (const msg of msgRows) {
      if (!matchedMsgByThread.has(msg.thread_id)) {
        matchedMsgByThread.set(msg.thread_id, msg);
      }
    }

    const kindLabels: Record<ThreadSearchRow["kind"], string> = {
      channel: "群聊",
      dm: "私聊",
      item: "工作项讨论",
      home: "主管汇报",
    };

    const out: RankedHit[] = [];
    for (const thread of visibleThreads) {
      const project = projectById.get(thread.project_id);
      if (!project) continue;
      const msg = matchedMsgByThread.get(thread.id);
      const score = scoreMatch(qLower, {
        primary: [thread.title],
        secondary: [kindLabels[thread.kind], thread.kind],
        body: [thread.description, msg?.subject, msg?.body_md],
      });
      if (score <= 0) continue;

      let snippet: string | undefined;
      if (msg) {
        const combined = msg.subject.toLowerCase().includes(qLower)
          ? msg.subject
          : msg.body_md;
        snippet = extractSnippet(combined, qLower);
      } else if (thread.description.trim()) {
        snippet = extractSnippet(thread.description, qLower);
      }

      const peerMemberId =
        thread.kind === "dm" || thread.kind === "item"
          ? (thread.participants.find((id) => id !== actorMemberId) ??
            thread.owner_member_id ??
            thread.participants[0] ??
            null)
          : null;

      out.push({
        score,
        updatedAt: Math.max(thread.updated_at, msg?.created_at ?? 0),
        projectIndex: projectIndexById.get(thread.project_id) ?? 0,
        hit: {
          id: thread.id,
          kind: "thread",
          title: thread.title || kindLabels[thread.kind],
          subtitle: kindLabels[thread.kind],
          ...(snippet ? { snippet } : {}),
          projectId: project.id,
          projectName: project.name,
          score,
          meta: {
            threadId: thread.id,
            threadKind: thread.kind,
            ownerMemberId: thread.owner_member_id,
            workItemId: thread.work_item_id,
            peerMemberId,
          },
        },
      });
    }
    return out;
  }
}
