import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const DATA_SUBDIRS = ["artifacts", "skills", "backups"] as const;
let backupSequence = 0;

export type MigrationDirMode = "runtime" | "drift_check";

export interface MigrationOptions {
  /** 可选自定义迁移目录列表（默认 runtime 仅取当前产物目录，drift_check 同时检查源码目录） */
  migrationDirs?: string[];
}

function hasSqlFiles(dir: string): boolean {
  return (
    fs.existsSync(dir) &&
    fs.readdirSync(dir).some((file) => file.endsWith(".sql"))
  );
}

/**
 * 按模式解析迁移目录：
 * - `runtime`：仅取首个存在 SQL 的目录（编译态为 dist/db/migrations，源码态为 src/db/migrations），
 *   严禁未编译的 src/db/migrations 在旧 dist 代码下提前执行导致 schema/代码撕裂。
 * - `drift_check`：返回所有去重后的存在目录，用于 /healthz 及时提示“源码已有待编译的新迁移”。
 */
export function resolveMigrationDirsForMode(
  mode: MigrationDirMode,
  explicitCandidates?: ReadonlyArray<string>,
): string[] {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = explicitCandidates
    ? [...explicitCandidates]
    : [
        path.join(currentDir, "migrations"),
        // 编译到 dist/db/database.js 后在 drift_check 模式同时检查源码目录，避免新合入的迁移尚未 copy-assets 时漏报滞后
        path.resolve(currentDir, "../../src/db/migrations"),
      ];
  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const dir of candidates) {
    if (!hasSqlFiles(dir)) {
      continue;
    }
    let key = dir;
    try {
      key = fs.realpathSync(dir);
    } catch {
      // keep logical path
    }
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(dir);
      if (mode === "runtime") {
        break;
      }
    }
  }
  if (resolved.length === 0) {
    throw new Error(
      `Migrations directory not found in candidates: ${candidates.join(", ")}`,
    );
  }
  return resolved;
}

function collectMigrationEntries(
  mode: MigrationDirMode,
  options?: MigrationOptions,
): Array<{ name: string; fullPath: string }> {
  const dirs = options?.migrationDirs ?? resolveMigrationDirsForMode(mode);
  const byName = new Map<string, string>();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      continue;
    }
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith(".sql")) {
        byName.set(file, path.join(dir, file));
      }
    }
  }
  return Array.from(byName.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, fullPath]) => ({ name, fullPath }));
}

/** 打开并初始化 SQLite WAL 数据库与数据子目录 */
export function openDatabase(dataDir: string): Database.Database {
  fs.mkdirSync(dataDir, { recursive: true });
  for (const sub of DATA_SUBDIRS) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }

  const dbPath = path.join(dataDir, "gamestudio.db");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("temp_store = MEMORY");
  try {
    db.pragma("mmap_size = 134217728");
  } catch {
    // Ignore on filesystems/builds without mmap support
  }
  return db;
}

/** 幂等执行全部 SQL 迁移脚本 */
export function runMigrations(
  db: Database.Database,
  options?: MigrationOptions,
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL
    );
  `);

  const entries = collectMigrationEntries("runtime", options);

  const appliedRows = db
    .prepare("SELECT name FROM schema_migrations")
    .all() as Array<{ name: string }>;
  const applied = new Set(appliedRows.map((row) => row.name));

  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
  );

  for (const entry of entries) {
    if (applied.has(entry.name)) {
      continue;
    }
    const sql = fs.readFileSync(entry.fullPath, "utf8");
    const disableForeignKeys = /^--\s*gamestudio:foreign_keys=off\b/im.test(sql);
    const applyOne = db.transaction(() => {
      db.exec(sql);
      insertMigration.run(entry.name, Date.now());
    });
    if (disableForeignKeys) {
      db.pragma("foreign_keys = OFF");
      try {
        applyOne();
        const violations = db.pragma("foreign_key_check") as unknown[];
        if (violations.length > 0) {
          throw new Error(
            `Foreign key check failed after migration '${entry.name}': ${JSON.stringify(violations.slice(0, 5))}`,
          );
        }
      } finally {
        db.pragma("foreign_keys = ON");
      }
    } else {
      applyOne();
    }
  }
}

/** 统计磁盘上尚未应用到 schema_migrations 的迁移脚本数量 */
export function countPendingMigrations(
  db: Database.Database,
  options?: MigrationOptions,
): number {
  const entries = collectMigrationEntries("drift_check", options);

  const hasTable = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get();
  if (!hasTable) {
    return entries.length;
  }

  const appliedRows = db
    .prepare("SELECT name FROM schema_migrations")
    .all() as Array<{ name: string }>;
  const applied = new Set(appliedRows.map((row) => row.name));
  return entries.filter((entry) => !applied.has(entry.name)).length;
}

/** 使用 SQLite 在线热备生成快照，并按时间滚动保留最新 keepCount 份 */
export async function backupDatabase(
  db: Database.Database,
  backupsDir: string,
  keepCount = 7,
): Promise<string> {
  fs.mkdirSync(backupsDir, { recursive: true });

  backupSequence = (backupSequence + 1) % 10000;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const seq = String(backupSequence).padStart(4, "0");
  const targetPath = path.join(backupsDir, `gamestudio-${stamp}-${seq}.db`);

  await db.backup(targetPath);

  const entries = fs
    .readdirSync(backupsDir)
    .filter((file) => file.endsWith(".db"))
    .map((file) => {
      const fullPath = path.join(backupsDir, file);
      const stat = fs.statSync(fullPath);
      return { file, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) {
        return b.mtimeMs - a.mtimeMs;
      }
      return b.file.localeCompare(a.file);
    });

  const maxToKeep = Math.max(1, keepCount);
  for (const stale of entries.slice(maxToKeep)) {
    fs.rmSync(stale.fullPath, { force: true });
  }

  return targetPath;
}
