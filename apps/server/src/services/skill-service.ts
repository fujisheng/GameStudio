import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  SkillSchema,
  SkillScopeSchema,
  type Skill,
  type SkillScope,
  type SkillSyncItem,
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
});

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
  created_at: number;
  updated_at: number;
}

function mapSkillRow(row: SkillRow): Skill {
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 统一计算 Skill 正文与附属包路径的 SHA-256 摘要 */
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

/** Studio 共享与项目专属 Skill 仓库服务 */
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
               required_tools_json, required_locks_json, created_at, updated_at
             )
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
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

  /** 将项目专属 Skill 一键升格为跨项目共享的 studio 作用域 */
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

  /** 列出项目可见的全部 Skill（传入 projectId 含 studio + 本项目，否则仅返回 studio） */
  listSkillsForProject(projectId?: string): Skill[] {
    if (projectId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM skills
           WHERE scope = 'studio' OR (scope = 'project' AND project_id = ?)
           ORDER BY scope ASC, slug ASC`,
        )
        .all(projectId) as SkillRow[];
      return rows.map(mapSkillRow);
    }

    const rows = this.db
      .prepare("SELECT * FROM skills WHERE scope = 'studio' ORDER BY slug ASC")
      .all() as SkillRow[];
    return rows.map(mapSkillRow);
  }

  /** 按给定 skillIds 构建下发给 Runner 的同步载荷 */
  getSkillBundlePayload(skillIds: string[]): SkillSyncItem[] {
    if (skillIds.length === 0) {
      return [];
    }

    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of skillIds) {
      if (!seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }

    const placeholders = uniqueIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT * FROM skills WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as SkillRow[];

    const byId = new Map(rows.map((row) => [row.id, row]));
    const payload: SkillSyncItem[] = [];

    for (const id of uniqueIds) {
      const row = byId.get(id);
      if (!row) {
        continue;
      }
      payload.push({
        skillId: row.id,
        slug: row.slug,
        version: row.version,
        contentHash: row.content_hash,
        contentMd: row.content_md,
        bundleUrl: row.bundle_path ?? null,
      });
    }

    return payload;
  }

  getSkillById(id: string): Skill | null {
    const row = this.db
      .prepare("SELECT * FROM skills WHERE id = ? LIMIT 1")
      .get(id) as SkillRow | undefined;
    return row ? mapSkillRow(row) : null;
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
