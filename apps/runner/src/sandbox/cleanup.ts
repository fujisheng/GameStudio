import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface RemoveSandboxOptions {
  allowedRoot?: string;
}

export interface RemoveSandboxResult {
  freedBytes: number;
  removed: boolean;
}

export interface CleanupStaleSandboxesResult {
  freedBytes: number;
  cleanedPaths: string[];
}

const DEFAULT_STALE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/** 向上回溯至最近已存在的父目录并返回可用磁盘字节数（bavail * bsize） */
export function checkFreeDiskBytes(targetPath: string): number {
  let current = path.resolve(targetPath);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  const stats = fs.statfsSync(current);
  return Number(stats.bavail) * Number(stats.bsize);
}

/** 递归统计目录内所有常规文件占用的字节数（不跟踪符号链接） */
function computeDirectorySizeBytes(dirPath: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const entry of entries) {
    const entryPath = path.join(dirPath, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(entryPath);
    } catch {
      continue;
    }

    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      total += computeDirectorySizeBytes(entryPath);
    } else if (stat.isFile()) {
      total += stat.size;
    }
  }
  return total;
}

function isStrictlyInside(parentDir: string, childPath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(childPath));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** 安全递归删除单个 Run 沙箱目录并统计释放空间 */
export function removeRunSandbox(
  sandboxDir: string,
  options: RemoveSandboxOptions = {},
): RemoveSandboxResult {
  if (!sandboxDir || sandboxDir.trim().length === 0) {
    throw new Error("sandboxDir must be a non-empty path");
  }

  const resolved = path.resolve(sandboxDir);
  const fsRoot = path.parse(resolved).root;
  if (resolved === fsRoot || resolved === path.resolve(os.homedir())) {
    throw new Error(`Refusing to remove unsafe directory '${resolved}'`);
  }

  if (options.allowedRoot && !isStrictlyInside(options.allowedRoot, resolved)) {
    throw new Error(
      `Refusing to remove '${resolved}' outside allowed root '${path.resolve(options.allowedRoot)}'`,
    );
  }

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolved);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { freedBytes: 0, removed: false };
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to remove symbolic link '${resolved}'`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Expected sandbox directory at '${resolved}'`);
  }

  const freedBytes = computeDirectorySizeBytes(resolved);
  fs.rmSync(resolved, { recursive: true, force: true });
  return { freedBytes, removed: true };
}

/** 清理超过 maxAgeMs 的 runs/ 与 worktrees/ 过期沙箱目录 */
export function cleanupStaleSandboxes(
  artifactsRoot: string,
  maxAgeMs: number = DEFAULT_STALE_MAX_AGE_MS,
  nowMs: number = Date.now(),
): CleanupStaleSandboxesResult {
  const resolvedRoot = path.resolve(artifactsRoot);
  const buckets = [
    path.join(resolvedRoot, "runs"),
    path.join(resolvedRoot, "worktrees"),
  ];

  let freedBytes = 0;
  const cleanedPaths: string[] = [];

  for (const bucketDir of buckets) {
    let bucketStat: fs.Stats;
    try {
      bucketStat = fs.lstatSync(bucketDir);
    } catch {
      continue;
    }
    if (bucketStat.isSymbolicLink() || !bucketStat.isDirectory()) {
      continue;
    }

    const entries = fs.readdirSync(bucketDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) {
        continue;
      }

      const candidateDir = path.join(bucketDir, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(candidateDir);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        continue;
      }

      if (nowMs - stat.mtimeMs > maxAgeMs) {
        const res = removeRunSandbox(candidateDir, { allowedRoot: bucketDir });
        if (res.removed) {
          freedBytes += res.freedBytes;
          cleanedPaths.push(candidateDir);
        }
      }
    }
  }

  return { freedBytes, cleanedPaths };
}
