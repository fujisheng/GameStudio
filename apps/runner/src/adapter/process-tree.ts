import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 检测指定 PID 进程是否仍存活 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isProcessGroupAlive(pgid: number): boolean {
  if (!Number.isInteger(pgid) || pgid <= 0) {
    return false;
  }
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function signalPosixTree(
  pid: number,
  signal: NodeJS.Signals,
): { sent: boolean; usedGroup: boolean } {
  try {
    process.kill(-pid, signal);
    return { sent: true, usedGroup: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ESRCH" && code !== "EPERM") {
      throw err;
    }
  }

  try {
    process.kill(pid, signal);
    return { sent: true, usedGroup: false };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") {
      return { sent: false, usedGroup: false };
    }
    if (code === "EPERM") {
      return { sent: true, usedGroup: false };
    }
    throw err;
  }
}

async function waitUntilDead(
  checkAlive: () => boolean,
  maxWaitMs: number,
  pollIntervalMs = 20,
): Promise<boolean> {
  if (!checkAlive()) {
    return true;
  }
  const deadline = Date.now() + Math.max(0, maxWaitMs);
  while (Date.now() < deadline) {
    await sleep(pollIntervalMs);
    if (!checkAlive()) {
      return true;
    }
  }
  return !checkAlive();
}

/**
 * 跨平台强杀整个子进程树：
 * - POSIX: 先向进程组 `-pid` 发送 SIGTERM（失败退回 `pid`），等待 graceMs 后仍存活则补发 SIGKILL；
 * - Windows: 调用 `taskkill /PID <pid> /T /F`（严格 `shell: false`）。
 */
export async function killProcessTree(
  pid: number,
  graceMs = 3000,
): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  if (process.platform === "win32") {
    if (!isProcessAlive(pid)) {
      return false;
    }
    try {
      await execFileAsync(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { shell: false, windowsHide: true },
      );
      return true;
    } catch (err) {
      const code = (err as { code?: number | string }).code;
      if (!isProcessAlive(pid) || code === 128) {
        return false;
      }
      throw err;
    }
  }

  const termRes = signalPosixTree(pid, "SIGTERM");
  if (!termRes.sent) {
    return false;
  }

  const checkAlive = (): boolean =>
    termRes.usedGroup
      ? isProcessAlive(pid) || isProcessGroupAlive(pid)
      : isProcessAlive(pid);

  const exitedGracefully = await waitUntilDead(checkAlive, graceMs, 25);
  if (exitedGracefully) {
    return true;
  }

  signalPosixTree(pid, "SIGKILL");
  // 若进程已不在进程组或存在孤立主进程，再补一次直指 pid 的 SIGKILL
  if (isProcessAlive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // 忽略已退出进程的 ESRCH
    }
  }

  await waitUntilDead(checkAlive, 500, 15);
  return true;
}
