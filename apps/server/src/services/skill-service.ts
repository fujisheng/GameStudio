import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  CapabilityCategorySchema,
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilitySourceKindSchema,
  CapabilityUiSpecSchema,
  ProjectEngineTypeSchema,
  SchedulingTaskTypeSchema,
  SkillExternalToolSpecSchema,
  SkillSchema,
  SkillScopeSchema,
  SkillStatusSchema,
  SkillToolScriptSchema,
  type CapabilityCategory,
  type CapabilityCliSpec,
  type CapabilityCuiSpec,
  type CapabilityEngineRole,
  type CapabilityOwnerRole,
  type CapabilityPromptLayers,
  type CapabilitySourceKind,
  type CapabilityUiSpec,
  type DiscoveredLocalSkill,
  type ProjectEngineType,
  type SchedulingTaskType,
  type Skill,
  type SkillDetailResponse,
  type SkillExternalToolReadiness,
  type SkillExternalToolSpec,
  type SkillReadinessReport,
  type SkillReadinessStatus,
  type SkillReferenceDoc,
  type SkillScope,
  type SkillStatus,
  type SkillSyncItem,
  type SkillToolScript,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  buildUpdateSet,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  runSqliteWrite,
  stringifyJson,
} from "./json-helpers.js";

const CreateSkillInputSchema = SkillSchema.omit({
  id: true,
  version: true,
  contentHash: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  category: CapabilityCategorySchema.default("general"),
  preferredAgentId: zDefaultNullableString(),
  checklist: zDefaultStringArray(),
  expectedOutputs: zDefaultStringArray(),
  sourceKind: CapabilitySourceKindSchema.default("manual"),
  sourcePath: zDefaultNullableString(),
  tags: zDefaultStringArray(),
  engines: z.array(ProjectEngineTypeSchema).default([]),
  taskTypes: z.array(SchedulingTaskTypeSchema).default([]),
  genres: zDefaultStringArray(),
  license: zDefaultNullableString(),
  upstream: zDefaultNullableString(),
  externalTools: z.array(SkillExternalToolSpecSchema).default([]),
  status: SkillStatusSchema.default("active"),
  toolScripts: z.array(SkillToolScriptSchema).default([]),
  engineRole: CapabilityEngineRoleSchema.nullable().default(null),
  ownerRole: CapabilityOwnerRoleSchema.nullable().default(null),
  cliSpec: CapabilityCliSpecSchema.nullable().default(null),
  cuiSpec: CapabilityCuiSpecSchema.nullable().default(null),
  uiSpec: CapabilityUiSpecSchema.nullable().default(null),
  promptLayers: CapabilityPromptLayersSchema.nullable().default(null),
});

function zDefaultNullableString() {
  return z.string().nullable().default(null);
}
function zDefaultStringArray() {
  return z.array(z.string()).default([]);
}

const UpdateSkillPatchSchema = CreateSkillInputSchema.omit({
  scope: true,
  projectId: true,
}).partial();

export interface CreateSkillInput {
  slug: string;
  scope: SkillScope;
  projectId?: string | null;
  name: string;
  description?: string;
  contentMd: string;
  bundlePath?: string | null;
  requiredTools?: string[];
  requiredLocks?: string[];
  category?: CapabilityCategory;
  preferredAgentId?: string | null;
  checklist?: string[];
  expectedOutputs?: string[];
  sourceKind?: CapabilitySourceKind;
  sourcePath?: string | null;
  tags?: string[];
  engines?: ProjectEngineType[];
  taskTypes?: SchedulingTaskType[];
  genres?: string[];
  license?: string | null;
  upstream?: string | null;
  externalTools?: SkillExternalToolSpec[];
  status?: SkillStatus;
  toolScripts?: SkillToolScript[];
  engineRole?: CapabilityEngineRole | null;
  ownerRole?: CapabilityOwnerRole | null;
  cliSpec?: CapabilityCliSpec | null;
  cuiSpec?: CapabilityCuiSpec | null;
  uiSpec?: CapabilityUiSpec | null;
  promptLayers?: CapabilityPromptLayers | null;
}

export type UpdateSkillInput = Partial<
  Omit<CreateSkillInput, "scope" | "projectId">
>;

interface SkillRow {
  id: string;
  slug: string;
  scope: string;
  project_id: string | null;
  name: string;
  description: string;
  version: number;
  content_md: string;
  bundle_path: string | null;
  content_hash: string;
  required_tools_json: string;
  required_locks_json: string;
  category?: string;
  preferred_agent_id?: string | null;
  checklist_json?: string;
  expected_outputs_json?: string;
  source_kind?: string;
  source_path?: string | null;
  tags_json?: string;
  engines_json?: string;
  task_types_json?: string;
  genres_json?: string;
  license?: string | null;
  upstream?: string | null;
  external_tools_json?: string;
  usage_count?: number;
  success_count?: number;
  failure_count?: number;
  last_used_at?: number | null;
  status?: string;
  tool_scripts_json?: string;
  engine_role?: string | null;
  owner_role?: string | null;
  cli_spec_json?: string | null;
  cui_spec_json?: string | null;
  ui_spec_json?: string | null;
  prompt_layers_json?: string | null;
  created_at: number;
  updated_at: number;
}

function mapSkillRow(row: SkillRow): Skill {
  const categoryParsed = CapabilityCategorySchema.safeParse(
    row.category ?? "general",
  );
  const sourceKindParsed = CapabilitySourceKindSchema.safeParse(
    row.source_kind ?? "manual",
  );
  const statusParsed = SkillStatusSchema.safeParse(row.status ?? "active");
  const engines = parseJson<string[]>(row.engines_json ?? "[]", [])
    .map((e) => ProjectEngineTypeSchema.safeParse(e))
    .filter((r): r is { success: true; data: ProjectEngineType } => r.success)
    .map((r) => r.data);
  const taskTypes = parseJson<string[]>(row.task_types_json ?? "[]", [])
    .map((t) => SchedulingTaskTypeSchema.safeParse(t))
    .filter((r): r is { success: true; data: SchedulingTaskType } => r.success)
    .map((r) => r.data);
  const externalTools = parseJson<unknown[]>(row.external_tools_json ?? "[]", [])
    .map((item) => SkillExternalToolSpecSchema.safeParse(item))
    .filter(
      (r): r is { success: true; data: SkillExternalToolSpec } => r.success,
    )
    .map((r) => r.data);

  const engineRoleParsed = row.engine_role
    ? CapabilityEngineRoleSchema.safeParse(row.engine_role)
    : null;
  const ownerRoleParsed = row.owner_role
    ? CapabilityOwnerRoleSchema.safeParse(row.owner_role)
    : null;
  const cliSpecRaw = row.cli_spec_json ? parseJson<unknown>(row.cli_spec_json, null) : null;
  const cliSpecParsed = cliSpecRaw ? CapabilityCliSpecSchema.safeParse(cliSpecRaw) : null;
  const cuiSpecRaw = row.cui_spec_json ? parseJson<unknown>(row.cui_spec_json, null) : null;
  const cuiSpecParsed = cuiSpecRaw ? CapabilityCuiSpecSchema.safeParse(cuiSpecRaw) : null;
  const uiSpecRaw = row.ui_spec_json ? parseJson<unknown>(row.ui_spec_json, null) : null;
  const uiSpecParsed = uiSpecRaw ? CapabilityUiSpecSchema.safeParse(uiSpecRaw) : null;
  const promptLayersRaw = row.prompt_layers_json
    ? parseJson<unknown>(row.prompt_layers_json, null)
    : null;
  const promptLayersParsed = promptLayersRaw
    ? CapabilityPromptLayersSchema.safeParse(promptLayersRaw)
    : null;

  return {
    id: row.id,
    slug: row.slug,
    scope: SkillScopeSchema.parse(row.scope),
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    version: row.version,
    contentMd: row.content_md,
    bundlePath: row.bundle_path,
    contentHash: row.content_hash,
    requiredTools: parseJson<string[]>(row.required_tools_json, []),
    requiredLocks: parseJson<string[]>(row.required_locks_json, []),
    category: categoryParsed.success ? categoryParsed.data : "general",
    preferredAgentId: row.preferred_agent_id ?? null,
    checklist: parseJson<string[]>(row.checklist_json ?? "[]", []),
    expectedOutputs: parseJson<string[]>(row.expected_outputs_json ?? "[]", []),
    sourceKind: sourceKindParsed.success ? sourceKindParsed.data : "manual",
    sourcePath: row.source_path ?? null,
    tags: parseJson<string[]>(row.tags_json ?? "[]", []),
    engines,
    taskTypes,
    genres: parseJson<string[]>(row.genres_json ?? "[]", []),
    license: row.license ?? null,
    upstream: row.upstream ?? null,
    externalTools,
    usageCount: row.usage_count ?? 0,
    successCount: row.success_count ?? 0,
    failureCount: row.failure_count ?? 0,
    lastUsedAt: row.last_used_at ?? null,
    status: statusParsed.success ? statusParsed.data : "active",
    toolScripts: parseJson<SkillToolScript[]>(row.tool_scripts_json ?? "[]", []),
    engineRole: engineRoleParsed?.success ? engineRoleParsed.data : null,
    ownerRole: ownerRoleParsed?.success ? ownerRoleParsed.data : null,
    cliSpec: cliSpecParsed?.success ? cliSpecParsed.data : null,
    cuiSpec: cuiSpecParsed?.success ? cuiSpecParsed.data : null,
    uiSpec: uiSpecParsed?.success ? uiSpecParsed.data : null,
    promptLayers: promptLayersParsed?.success ? promptLayersParsed.data : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function findExecutableOnPath(binary: string): string | null {
  const trimmed = binary.trim();
  if (!trimmed || trimmed.includes(path.sep)) return null;
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir, trimmed);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // continue searching PATH
    }
  }
  return null;
}

export function probeSkillReadiness(skill: Skill): SkillReadinessReport {
  const specs = skill.externalTools ?? [];
  if (specs.length === 0) {
    return {
      skillId: skill.id,
      slug: skill.slug,
      overallStatus: "ready",
      summary: "零外部依赖，开箱立即可用",
      tools: [],
    };
  }

  const tools: SkillExternalToolReadiness[] = specs.map((spec) => {
    let available = false;
    let detectedVia: string | null = null;

    if (spec.binary) {
      const binPath = findExecutableOnPath(spec.binary);
      if (binPath) {
        available = true;
        detectedVia = `PATH:${binPath}`;
      }
    }
    if (!available && spec.envVars && spec.envVars.length > 0) {
      const matchedEnv = spec.envVars.find((v) => Boolean(process.env[v]?.trim()));
      if (matchedEnv) {
        available = true;
        detectedVia = `ENV:${matchedEnv}`;
      }
    }

    return {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      optional: spec.optional,
      available,
      detectedVia,
      setupHint: spec.setupHint,
      fallbackHint: spec.fallbackHint,
    };
  });

  const missingRequired = tools.filter((t) => !t.optional && !t.available);
  const missingOptional = tools.filter((t) => t.optional && !t.available);
  const readyCount = tools.filter((t) => t.available).length;

  let overallStatus: SkillReadinessStatus = "ready";
  let summary = `全部 ${tools.length} 项外部工具已就绪`;
  if (missingRequired.length > 0) {
    overallStatus = "missing_required";
    summary = `缺少 ${missingRequired.length} 项必需外部工具（${missingRequired.map((t) => t.name).join("、")}），请按配置指引启用`;
  } else if (missingOptional.length > 0) {
    overallStatus = "fallback";
    summary = `${readyCount}/${tools.length} 项可选外部工具已就绪，其余自动走 Tier 0/内置方案平滑降级（开箱可用）`;
  }

  return {
    skillId: skill.id,
    slug: skill.slug,
    overallStatus,
    summary,
    tools,
  };
}

const MAX_SKILL_REFERENCE_BYTES = 128 * 1024;
const SAFE_SKILL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,96}$/i;

function resolveRepoSkillsRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.."),
    path.resolve(here, "../../../../.."),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, ".agents", "skills"))) {
      return path.join(dir, ".agents", "skills");
    }
  }
  return path.join(candidates[0], ".agents", "skills");
}

function extractMarkdownTitle(contentMd: string, fallbackPath: string): string {
  const match = /^\s*#\s+(.+)$/m.exec(contentMd);
  if (match && match[1]?.trim()) {
    return match[1].trim();
  }
  return path.basename(fallbackPath, path.extname(fallbackPath));
}

function stripOptionalFrontmatter(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (normalized.startsWith("---\n")) {
    const endIdx = normalized.indexOf("\n---\n", 4);
    if (endIdx > 0) {
      return normalized.slice(endIdx + 5).trimStart();
    }
  }
  return normalized;
}

/** 安全加载能力包附属 L2 深度参考手册（带严格路径防穿越约束） */
export function loadSkillReferenceDocs(
  skill: Skill,
  projectLocalPath?: string | null,
): SkillReferenceDoc[] {
  const candidateSkillDirs: string[] = [];

  if (
    skill.scope === "project" &&
    projectLocalPath &&
    skill.sourcePath &&
    !path.isAbsolute(skill.sourcePath)
  ) {
    const projectRoot = path.resolve(projectLocalPath);
    const resolvedSource = path.resolve(projectRoot, skill.sourcePath);
    if (resolvedSource.startsWith(projectRoot + path.sep)) {
      candidateSkillDirs.push(path.dirname(resolvedSource));
    }
  }

  if (SAFE_SKILL_SLUG_RE.test(skill.slug)) {
    const repoSkillsRoot = path.resolve(resolveRepoSkillsRoot());
    const builtinSkillDir = path.resolve(repoSkillsRoot, skill.slug);
    if (builtinSkillDir.startsWith(repoSkillsRoot + path.sep)) {
      candidateSkillDirs.push(builtinSkillDir);
    }
  }

  const seenPaths = new Set<string>();
  const docs: SkillReferenceDoc[] = [];

  for (const baseDir of candidateSkillDirs) {
    if (!fs.existsSync(baseDir)) continue;
    const resolvedBase = path.resolve(baseDir);

    const relCandidates: string[] = [];
    for (const declaredRef of skill.promptLayers?.l2References ?? []) {
      const cleaned = declaredRef.trim().replace(/\\/g, "/").replace(/^\/+/, "");
      if (cleaned) relCandidates.push(cleaned);
    }

    const refsDir = path.join(resolvedBase, "references");
    if (fs.existsSync(refsDir)) {
      try {
        const entries = fs
          .readdirSync(refsDir, { withFileTypes: true })
          .filter((e) => e.isFile() && /\.(md|markdown|txt)$/i.test(e.name))
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entries) {
          relCandidates.push(`references/${e.name}`);
        }
      } catch {
        // ignore unreadable directory
      }
    }

    for (const relPath of relCandidates) {
      const normalizedRel = relPath.replace(/\\/g, "/");
      if (seenPaths.has(normalizedRel)) continue;
      const targetAbs = path.resolve(resolvedBase, normalizedRel);
      if (
        !targetAbs.startsWith(resolvedBase + path.sep) ||
        !fs.existsSync(targetAbs)
      ) {
        continue;
      }
      try {
        const stat = fs.statSync(targetAbs);
        if (!stat.isFile() || stat.size > MAX_SKILL_REFERENCE_BYTES) continue;
        const raw = fs.readFileSync(targetAbs, "utf8");
        const contentMd = stripOptionalFrontmatter(raw).trim();
        if (!contentMd) continue;
        seenPaths.add(normalizedRel);
        docs.push({
          path: normalizedRel,
          title: extractMarkdownTitle(contentMd, normalizedRel),
          contentMd,
          charCount: contentMd.length,
        });
      } catch {
        // ignore single file read error
      }
    }
  }

  return docs;
}

/** 统一计算能力包正文与附属包路径的 SHA-256 摘要 */
export function computeSkillContentHash(
  contentMd: string,
  bundlePath: string | null,
): string {
  return crypto
    .createHash("sha256")
    .update(contentMd, "utf8")
    .update("\0", "utf8")
    .update(bundlePath ?? "", "utf8")
    .digest("hex");
}

/** Studio 共享与项目专属能力包（Skill）仓库服务 */
export class SkillService {
  constructor(private readonly db: Database.Database) {}

  createSkill(input: CreateSkillInput): Skill {
    const data = parseWithSchema(
      CreateSkillInputSchema,
      input,
      "INVALID_SKILL_INPUT",
    );

    if (data.scope === "project") {
      if (!data.projectId) {
        throw new ServiceError(
          "Project-scoped skill requires projectId",
          400,
          "MISSING_PROJECT_ID",
        );
      }
      ensureRowExists(
        this.db,
        "projects",
        data.projectId,
        `Project '${data.projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );
    } else if (data.projectId !== null) {
      throw new ServiceError(
        "Studio-scoped skill must not specify projectId",
        400,
        "INVALID_STUDIO_SKILL_PROJECT",
      );
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const contentHash = computeSkillContentHash(data.contentMd, data.bundlePath);

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO skills (
               id, slug, scope, project_id, name, description, version,
               content_md, bundle_path, content_hash,
               required_tools_json, required_locks_json,
               category, preferred_agent_id, checklist_json, expected_outputs_json,
               source_kind, source_path, tags_json,
               engines_json, task_types_json, genres_json, license, upstream,
               external_tools_json, tool_scripts_json, status,
               engine_role, owner_role, cli_spec_json, cui_spec_json, ui_spec_json, prompt_layers_json,
               created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            data.scope,
            data.projectId,
            data.name,
            data.description,
            data.contentMd,
            data.bundlePath,
            contentHash,
            stringifyJson(data.requiredTools),
            stringifyJson(data.requiredLocks),
            data.category,
            data.preferredAgentId,
            stringifyJson(data.checklist),
            stringifyJson(data.expectedOutputs),
            data.sourceKind,
            data.sourcePath,
            stringifyJson(data.tags),
            stringifyJson(data.engines),
            stringifyJson(data.taskTypes),
            stringifyJson(data.genres),
            data.license,
            data.upstream,
            stringifyJson(data.externalTools),
            stringifyJson(data.toolScripts),
            data.status,
            data.engineRole,
            data.ownerRole,
            data.cliSpec ? stringifyJson(data.cliSpec) : null,
            data.cuiSpec ? stringifyJson(data.cuiSpec) : null,
            data.uiSpec ? stringifyJson(data.uiSpec) : null,
            data.promptLayers ? stringifyJson(data.promptLayers) : null,
            now,
            now,
          );
      },
      {
        uniqueMessage: `Skill slug '${data.slug}' already exists in ${data.scope} scope`,
        uniqueCode: "SKILL_SLUG_CONFLICT",
      },
    );

    return this.requireSkillById(id);
  }

  updateSkill(id: string, patch: UpdateSkillInput): Skill {
    const existing = this.requireSkillById(id);
    const data = parseWithSchema(
      UpdateSkillPatchSchema,
      patch,
      "INVALID_SKILL_PATCH",
    );

    const nextContentMd = data.contentMd ?? existing.contentMd;
    const nextBundlePath =
      data.bundlePath !== undefined ? data.bundlePath : existing.bundlePath;
    const contentChanged =
      nextContentMd !== existing.contentMd ||
      nextBundlePath !== existing.bundlePath;

    const nextVersion = contentChanged ? existing.version + 1 : existing.version;
    const nextHash = contentChanged
      ? computeSkillContentHash(nextContentMd, nextBundlePath)
      : existing.contentHash;

    const { clauses, values } = buildUpdateSet([
      ["slug", data.slug],
      ["name", data.name],
      ["description", data.description],
      ["content_md", data.contentMd],
      ["bundle_path", data.bundlePath],
      [
        "required_tools_json",
        data.requiredTools !== undefined
          ? stringifyJson(data.requiredTools)
          : undefined,
      ],
      [
        "required_locks_json",
        data.requiredLocks !== undefined
          ? stringifyJson(data.requiredLocks)
          : undefined,
      ],
      ["category", data.category],
      ["preferred_agent_id", data.preferredAgentId],
      [
        "checklist_json",
        data.checklist !== undefined ? stringifyJson(data.checklist) : undefined,
      ],
      [
        "expected_outputs_json",
        data.expectedOutputs !== undefined
          ? stringifyJson(data.expectedOutputs)
          : undefined,
      ],
      ["source_kind", data.sourceKind],
      ["source_path", data.sourcePath],
      [
        "tags_json",
        data.tags !== undefined ? stringifyJson(data.tags) : undefined,
      ],
      [
        "engines_json",
        data.engines !== undefined ? stringifyJson(data.engines) : undefined,
      ],
      [
        "task_types_json",
        data.taskTypes !== undefined ? stringifyJson(data.taskTypes) : undefined,
      ],
      [
        "genres_json",
        data.genres !== undefined ? stringifyJson(data.genres) : undefined,
      ],
      ["license", data.license],
      ["upstream", data.upstream],
      [
        "external_tools_json",
        data.externalTools !== undefined
          ? stringifyJson(data.externalTools)
          : undefined,
      ],
      ["status", data.status],
      [
        "tool_scripts_json",
        data.toolScripts !== undefined
          ? stringifyJson(data.toolScripts)
          : undefined,
      ],
      ["engine_role", data.engineRole],
      ["owner_role", data.ownerRole],
      [
        "cli_spec_json",
        data.cliSpec !== undefined
          ? (data.cliSpec ? stringifyJson(data.cliSpec) : null)
          : undefined,
      ],
      [
        "cui_spec_json",
        data.cuiSpec !== undefined
          ? (data.cuiSpec ? stringifyJson(data.cuiSpec) : null)
          : undefined,
      ],
      [
        "ui_spec_json",
        data.uiSpec !== undefined
          ? (data.uiSpec ? stringifyJson(data.uiSpec) : null)
          : undefined,
      ],
      [
        "prompt_layers_json",
        data.promptLayers !== undefined
          ? (data.promptLayers ? stringifyJson(data.promptLayers) : null)
          : undefined,
      ],
      ["version", contentChanged ? nextVersion : undefined],
      ["content_hash", contentChanged ? nextHash : undefined],
    ]);

    if (clauses.length === 0) {
      return existing;
    }

    clauses.push("updated_at = ?");
    values.push(Date.now(), id);

    runSqliteWrite(
      () => {
        this.db
          .prepare(`UPDATE skills SET ${clauses.join(", ")} WHERE id = ?`)
          .run(...values);
      },
      {
        uniqueMessage: `Skill slug '${data.slug ?? existing.slug}' already exists in ${existing.scope} scope`,
        uniqueCode: "SKILL_SLUG_CONFLICT",
      },
    );

    return this.requireSkillById(id);
  }

  /** 原子累计技能调用结果（使用次数 + 成功/失败次数），用于路由排序与衰变治理 */
  recordSkillUsageOutcome(
    skillIds: ReadonlyArray<string>,
    succeeded: boolean,
  ): void {
    const unique = Array.from(new Set(skillIds.filter(Boolean)));
    if (unique.length === 0) return;
    const now = Date.now();
    this.db.transaction(() => {
      const stmt = this.db.prepare(
        `UPDATE skills
         SET usage_count = usage_count + 1,
             success_count = success_count + ?,
             failure_count = failure_count + ?,
             last_used_at = ?,
             updated_at = ?
         WHERE id = ?`,
      );
      for (const id of unique) {
        stmt.run(succeeded ? 1 : 0, succeeded ? 0 : 1, now, now, id);
      }
    })();
  }

  /** 返回技能健康度列表（healthy / stale / low_success） */
  listSkillHealth(projectId?: string): Array<{
    skill: Skill;
    health: "healthy" | "stale" | "low_success";
    successRate: number | null;
  }> {
    const staleCutoff = Date.now() - 30 * 24 * 3600 * 1000;
    return this.listSkillsForProject(projectId).map((skill) => {
      const usage = skill.usageCount ?? 0;
      const success = skill.successCount ?? 0;
      const failure = skill.failureCount ?? 0;
      const successRate = usage > 0 ? Math.round((success / usage) * 100) : null;
      let health: "healthy" | "stale" | "low_success" = "healthy";
      if (usage >= 3 && failure > success) {
        health = "low_success";
      } else if (usage > 0 && skill.lastUsedAt && skill.lastUsedAt < staleCutoff) {
        health = "stale";
      }
      return { skill, health, successRate };
    });
  }

  /** 返回能力包外部工具就绪状态与平滑降级提示列表 */
  listSkillsReadiness(projectId?: string): SkillReadinessReport[] {
    const list = projectId
      ? this.listSkillsForProject(projectId)
      : this.listAllSkills();
    return list.map((skill) => probeSkillReadiness(skill));
  }

  /** 变更能力包生命周期状态（active / deprecated / archived） */
  setSkillStatus(skillId: string, status: SkillStatus): Skill {
    return this.updateSkill(skillId, { status });
  }

  /** 为能力包绑定一条可执行脚本工具元数据 */
  attachToolScript(skillId: string, script: SkillToolScript): Skill {
    const existing = this.requireSkillById(skillId);
    const list = existing.toolScripts ?? [];
    const filtered = list.filter((s) => s.name !== script.name);
    filtered.push(script);
    return this.updateSkill(skillId, { toolScripts: filtered });
  }

  deleteSkill(id: string): void {
    this.requireSkillById(id);
    this.db.prepare("DELETE FROM skills WHERE id = ?").run(id);
  }

  /** 将项目专属能力包一键升格为跨项目共享的 studio 作用域 */
  promoteToStudio(skillId: string): Skill {
    const existing = this.requireSkillById(skillId);
    if (existing.scope === "studio") {
      return existing;
    }

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            "UPDATE skills SET scope = 'studio', project_id = NULL, updated_at = ? WHERE id = ?",
          )
          .run(Date.now(), skillId);
      },
      {
        uniqueMessage: `Studio skill with slug '${existing.slug}' already exists`,
        uniqueCode: "SKILL_SLUG_CONFLICT",
      },
    );

    return this.requireSkillById(skillId);
  }

  /** 从 Runner 本地扫描到的 .agents/skills 幂等同步到项目能力包库 */
  upsertLocalSyncedSkills(
    projectId: string,
    discovered: ReadonlyArray<DiscoveredLocalSkill>,
  ): { createdCount: number; updatedCount: number; skills: Skill[] } {
    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );

    let createdCount = 0;
    let updatedCount = 0;
    const synced: Skill[] = [];

    this.db.transaction(() => {
      for (const item of discovered) {
        const existingRow = this.db
          .prepare(
            "SELECT * FROM skills WHERE scope = 'project' AND project_id = ? AND slug = ? LIMIT 1",
          )
          .get(projectId, item.slug) as SkillRow | undefined;

        if (!existingRow) {
          const created = this.createSkill({
            slug: item.slug,
            scope: "project",
            projectId,
            name: item.name,
            description: item.description,
            contentMd: item.contentMd,
            requiredTools: item.requiredTools,
            requiredLocks: item.requiredLocks,
            category: item.category,
            sourceKind: "local_sync",
            sourcePath: item.sourcePath,
            tags: item.tags,
            ...(item.engines ? { engines: item.engines } : {}),
            ...(item.taskTypes ? { taskTypes: item.taskTypes } : {}),
            ...(item.genres ? { genres: item.genres } : {}),
            ...(item.license !== undefined ? { license: item.license } : {}),
            ...(item.upstream !== undefined ? { upstream: item.upstream } : {}),
            ...(item.checklist ? { checklist: item.checklist } : {}),
            ...(item.expectedOutputs ? { expectedOutputs: item.expectedOutputs } : {}),
            ...(item.externalTools ? { externalTools: item.externalTools } : {}),
            ...(item.toolScripts ? { toolScripts: item.toolScripts } : {}),
            ...(item.engineRole !== undefined ? { engineRole: item.engineRole } : {}),
            ...(item.ownerRole !== undefined ? { ownerRole: item.ownerRole } : {}),
            ...(item.cliSpec !== undefined ? { cliSpec: item.cliSpec } : {}),
            ...(item.cuiSpec !== undefined ? { cuiSpec: item.cuiSpec } : {}),
            ...(item.uiSpec !== undefined ? { uiSpec: item.uiSpec } : {}),
            ...(item.promptLayers !== undefined ? { promptLayers: item.promptLayers } : {}),
          });
          createdCount += 1;
          synced.push(created);
        } else {
          const updated = this.updateSkill(existingRow.id, {
            name: item.name,
            description: item.description,
            contentMd: item.contentMd,
            requiredLocks: item.requiredLocks,
            requiredTools: item.requiredTools,
            category: item.category,
            sourceKind: "local_sync",
            sourcePath: item.sourcePath,
            tags: item.tags,
            ...(item.engines ? { engines: item.engines } : {}),
            ...(item.taskTypes ? { taskTypes: item.taskTypes } : {}),
            ...(item.genres ? { genres: item.genres } : {}),
            ...(item.license !== undefined ? { license: item.license } : {}),
            ...(item.upstream !== undefined ? { upstream: item.upstream } : {}),
            ...(item.checklist ? { checklist: item.checklist } : {}),
            ...(item.expectedOutputs ? { expectedOutputs: item.expectedOutputs } : {}),
            ...(item.externalTools ? { externalTools: item.externalTools } : {}),
            ...(item.toolScripts ? { toolScripts: item.toolScripts } : {}),
            ...(item.engineRole !== undefined ? { engineRole: item.engineRole } : {}),
            ...(item.ownerRole !== undefined ? { ownerRole: item.ownerRole } : {}),
            ...(item.cliSpec !== undefined ? { cliSpec: item.cliSpec } : {}),
            ...(item.cuiSpec !== undefined ? { cuiSpec: item.cuiSpec } : {}),
            ...(item.uiSpec !== undefined ? { uiSpec: item.uiSpec } : {}),
            ...(item.promptLayers !== undefined ? { promptLayers: item.promptLayers } : {}),
          });
          updatedCount += 1;
          synced.push(updated);
        }
      }
    })();

    return { createdCount, updatedCount, skills: synced };
  }

  /** 列出项目可见的全部能力包（传入 projectId 含 studio + 本项目，否则仅返回 studio） */
  listSkillsForProject(projectId?: string): Skill[] {
    if (projectId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM skills
           WHERE scope = 'studio' OR (scope = 'project' AND project_id = ?)
           ORDER BY scope ASC, category ASC, slug ASC`,
        )
        .all(projectId) as SkillRow[];
      return rows.map(mapSkillRow);
    }

    const rows = this.db
      .prepare("SELECT * FROM skills WHERE scope = 'studio' ORDER BY category ASC, slug ASC")
      .all() as SkillRow[];
    return rows.map(mapSkillRow);
  }

  /** 列出全部能力包（含 studio 全局共享与全部 project 项目专属；调用方负责按用户项目权限过滤） */
  listAllSkills(): Skill[] {
    const rows = this.db
      .prepare("SELECT * FROM skills ORDER BY scope ASC, category ASC, slug ASC")
      .all() as SkillRow[];
    return rows.map(mapSkillRow);
  }

  /** 按给定 skillIds 查询完整 Skill 实体列表（保持输入顺序与去重） */
  getSkillsByIds(skillIds: ReadonlyArray<string>): Skill[] {
    if (skillIds.length === 0) {
      return [];
    }
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of skillIds) {
      if (id && !seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }
    if (uniqueIds.length === 0) {
      return [];
    }
    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT * FROM skills WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as SkillRow[];
    const byId = new Map(rows.map((row) => [row.id, mapSkillRow(row)]));
    return uniqueIds
      .map((id) => byId.get(id))
      .filter((item): item is Skill => item !== undefined);
  }

  /** 按给定 slugs 解析项目可见的能力包（优先项目级覆盖，其次全局共享） */
  getSkillsBySlugs(slugs: ReadonlyArray<string>, projectId?: string): Skill[] {
    if (slugs.length === 0) {
      return [];
    }
    const available = this.listSkillsForProject(projectId);
    const bySlug = new Map<string, Skill>();
    // studio 在前，project 在后，后者覆盖前者实现项目优先
    for (const sk of available) {
      if (sk.scope === "studio") {
        bySlug.set(sk.slug, sk);
      }
    }
    for (const sk of available) {
      if (sk.scope === "project") {
        bySlug.set(sk.slug, sk);
      }
    }
    return slugs
      .map((s) => bySlug.get(s))
      .filter((item): item is Skill => item !== undefined);
  }

  /** 按给定 skillIds 构建下发给 Runner 的同步载荷 */
  getSkillBundlePayload(skillIds: string[]): SkillSyncItem[] {
    return this.getSkillsByIds(skillIds).map((sk) => ({
      skillId: sk.id,
      slug: sk.slug,
      version: sk.version,
      contentHash: sk.contentHash,
      contentMd: sk.contentMd,
      bundleUrl: sk.bundlePath ?? null,
    }));
  }

  getSkillById(id: string): Skill | null {
    const row = this.db
      .prepare("SELECT * FROM skills WHERE id = ? LIMIT 1")
      .get(id) as SkillRow | undefined;
    return row ? mapSkillRow(row) : null;
  }

  /** 返回能力包完整详情：含完整正文、附属 L2 深度参考手册全文与实时外部工具就绪状态 */
  getSkillDetail(id: string): SkillDetailResponse | null {
    const skill = this.getSkillById(id);
    if (!skill) {
      return null;
    }
    let projectLocalPath: string | null = null;
    if (skill.projectId) {
      const binding = this.db
        .prepare(
          `SELECT local_path FROM runner_project_bindings
           WHERE project_id = ? AND enabled = 1
           ORDER BY is_primary DESC, id ASC LIMIT 1`,
        )
        .get(skill.projectId) as { local_path?: string } | undefined;
      if (binding?.local_path) {
        projectLocalPath = binding.local_path;
      }
    }
    const references = loadSkillReferenceDocs(skill, projectLocalPath);
    const readiness = probeSkillReadiness(skill);
    return {
      skill,
      references,
      readiness,
    };
  }

  private requireSkillById(id: string): Skill {
    const row = this.db
      .prepare("SELECT * FROM skills WHERE id = ? LIMIT 1")
      .get(id) as SkillRow | undefined;
    return mapSkillRow(
      assertFound(row, `Skill '${id}' not found`, "SKILL_NOT_FOUND"),
    );
  }
}
