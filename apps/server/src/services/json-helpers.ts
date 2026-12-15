import type Database from "better-sqlite3";

/** 服务层结构化 HTTP 友好错误（支持 400 / 401 / 403 / 404 / 409 / 413 / 500 / 503 / 504） */
export type ServiceErrorStatusCode =
  | 400
  | 401
  | 403
  | 404
  | 409
  | 413
  | 429
  | 500
  | 502
  | 503
  | 504;

export class ServiceError extends Error {
  readonly statusCode: ServiceErrorStatusCode;
  readonly code: string;

  constructor(
    message: string,
    statusCode: ServiceErrorStatusCode,
    code: string,
  ) {
    super(message);
    this.name = "ServiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface SafeParseSuccess<T> {
  success: true;
  data: T;
}

export interface SafeParseFailure {
  success: false;
  error: { message: string };
}

export type SchemaLike<T> = {
  safeParse(input: unknown): SafeParseSuccess<T> | SafeParseFailure;
};

/** 安全反序列化 SQLite TEXT JSON 列，空值或损坏时回退默认值 */
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 统一序列化 JSON 值写入 SQLite TEXT 列 */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value);
}

/** 校验记录存在性，缺失时抛出 404 ServiceError */
export function assertFound<T>(
  row: T | undefined,
  message: string,
  code = "NOT_FOUND",
): T {
  if (row === undefined) {
    throw new ServiceError(message, 404, code);
  }
  return row;
}

/** 使用 Zod-like Schema 校验输入，失败时抛出 400 ServiceError */
export function parseWithSchema<T>(
  schema: SchemaLike<T>,
  input: unknown,
  code = "VALIDATION_ERROR",
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ServiceError(result.error.message, 400, code);
  }
  return result.data;
}

/** 过滤 undefined 更新字段并生成 SQL SET 子句 */
export function buildUpdateSet(
  entries: ReadonlyArray<readonly [column: string, value: unknown]>,
): { clauses: string[]; values: unknown[] } {
  const clauses: string[] = [];
  const values: unknown[] = [];

  for (const [column, value] of entries) {
    if (value !== undefined) {
      clauses.push(`${column} = ?`);
      values.push(value);
    }
  }

  return { clauses, values };
}

function getSqliteErrorCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err
    ? String((err as { code?: unknown }).code ?? "")
    : "";
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface SqliteConstraintMessages {
  uniqueMessage?: string;
  uniqueCode?: string;
  fkMessage?: string;
  fkCode?: string;
}

/** 执行 SQLite 写入并将唯一约束 / 外键约束错误转换为 409 / 400 ServiceError */
export function runSqliteWrite<T>(
  fn: () => T,
  constraints: SqliteConstraintMessages = {},
): T {
  try {
    return fn();
  } catch (err) {
    const sqliteCode = getSqliteErrorCode(err);
    const msg = getErrorMessage(err);

    if (
      sqliteCode === "SQLITE_CONSTRAINT_UNIQUE" ||
      sqliteCode === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
      msg.includes("UNIQUE constraint failed")
    ) {
      throw new ServiceError(
        constraints.uniqueMessage ?? "Resource already exists",
        409,
        constraints.uniqueCode ?? "CONFLICT",
      );
    }

    if (
      sqliteCode === "SQLITE_CONSTRAINT_FOREIGNKEY" ||
      msg.includes("FOREIGN KEY constraint failed")
    ) {
      throw new ServiceError(
        constraints.fkMessage ?? "Referenced resource does not exist",
        400,
        constraints.fkCode ?? "INVALID_REFERENCE",
      );
    }

    throw err;
  }
}

export type KnownTable =
  | "users"
  | "projects"
  | "runners"
  | "skills"
  | "role_profiles"
  | "members";

/** 校验外键目标记录是否存在，缺失时返回结构化 404 */
export function ensureRowExists(
  db: Database.Database,
  table: KnownTable,
  id: string,
  message: string,
  code: string,
): void {
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? LIMIT 1`).get(id) as
    | { id: string }
    | undefined;
  assertFound(row, message, code);
}
