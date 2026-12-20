import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export interface ServerLockOwner {
  pid: number;
  port: number;
  host: string;
  startedAt: number;
  entryPath?: string;
}

export interface ServerDataDirLockResult {
  acquired: boolean;
  lockPath: string;
  owner?: ServerLockOwner | null;
  release: () => void;
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists but belongs to another user.
    return code === "EPERM";
  }
}

function readLockOwner(lockPath: string): ServerLockOwner | null {
  try {
    const raw = fs.readFileSync(lockPath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ServerLockOwner>;
    if (typeof parsed.pid === "number" && Number.isInteger(parsed.pid)) {
      return {
        pid: parsed.pid,
        port: typeof parsed.port === "number" ? parsed.port : 3900,
        host: typeof parsed.host === "string" ? parsed.host : "0.0.0.0",
        startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : 0,
        entryPath: typeof parsed.entryPath === "string" ? parsed.entryPath : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 原子排他获取 `$STUDIO_DATA_DIR/server.lock`，防止多个服务端实例并发启动时在
 * `app.listen()` 前打开 SQLite 并误触发 `reconcileInterrupted()` 破坏在途工单。
 */
export function acquireServerDataDirLock(
  dataDir: string,
  options: {
    port: number;
    host: string;
    entryPath?: string;
    pid?: number;
  },
): ServerDataDirLockResult {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, "server.lock");
  const selfPid = options.pid ?? process.pid;
  const payload: ServerLockOwner = {
    pid: selfPid,
    port: options.port,
    host: options.host,
    startedAt: Date.now(),
    ...(options.entryPath ? { entryPath: options.entryPath } : {}),
  };

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      const current = readLockOwner(lockPath);
      if (!current || current.pid === selfPid) {
        fs.rmSync(lockPath, { force: true });
      }
    } catch {}
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(payload)}\n`, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return {
        acquired: true,
        lockPath,
        owner: payload,
        release,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") {
        throw err;
      }
      const existing = readLockOwner(lockPath);
      if (existing && existing.pid === selfPid) {
        return {
          acquired: true,
          lockPath,
          owner: existing,
          release,
        };
      }
      if (existing && isProcessAlive(existing.pid)) {
        return {
          acquired: false,
          lockPath,
          owner: existing,
          release: () => undefined,
        };
      }
      // Lock file is stale (dead PID or half-written file older than 1.5s) -> remove and retry
      try {
        const st = fs.statSync(lockPath);
        if (!existing && Date.now() - st.mtimeMs < 1500) {
          return {
            acquired: false,
            lockPath,
            owner: null,
            release: () => undefined,
          };
        }
        fs.rmSync(lockPath, { force: true });
      } catch {
        // Race with another remover -> next attempt will succeed or see new owner
      }
    }
  }

  const finalOwner = readLockOwner(lockPath);
  return {
    acquired: false,
    lockPath,
    owner: finalOwner,
    release: () => undefined,
  };
}

/**
 * 轻量预探测目标 TCP 端口是否可用（在打开 SQLite 或运行任何调度恢复前快速失败）。
 */
export function probeTcpPortAvailable(
  host: string,
  port: number,
): Promise<{ available: boolean; code?: string; message?: string }> {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (result: { available: boolean; code?: string; message?: string }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    server.once("error", (err: NodeJS.ErrnoException) => {
      finish({
        available: false,
        code: err.code,
        message: err.message,
      });
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close(() => {
        finish({ available: true });
      });
    });
  });
}
