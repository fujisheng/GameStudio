import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const DATA_SUBDIRS = ["artifacts", "skills", "backups"] as const;
let backupSequence = 0;

function hasSqlFiles(dir: string): boolean {
  return (
    fs.existsSync(dir) &&
    fs.readdirSync(dir).some((file) => file.endsWith(".sql"))
  );
}

function resolveMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const localMigrations = path.join(currentDir, "migrations");
  if (hasSqlFiles(localMigrations)) {
    return localMigrations;
  }

  // 编译到 dist/db/database.js 后回退到源码目录中的 .sql 迁移文件
  const fallbackMigrations = path.resolve(currentDir, "../../src/db/migrations");
  if (hasSqlFiles(fallbackMigrations)) {
    return fallbackMigrations;
  }

  throw new Error(
    `Migrations directory not found at ${localMigrations} or ${fallbackMigrations}`,
  );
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
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

/** 幂等执行全部 SQL 迁移脚本 */
export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL
    );
  `);

  const migrationsDir = resolveMigrationsDir();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const appliedRows = db
    .prepare("SELECT name FROM schema_migrations")
    .all() as Array<{ name: string }>;
  const applied = new Set(appliedRows.map((row) => row.name));

  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
  );

  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const applyOne = db.transaction(() => {
      db.exec(sql);
      insertMigration.run(file, Date.now());
    });
    applyOne();
  }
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
