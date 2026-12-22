import fs from "node:fs";
import net from "node:net";
import { desktopInstanceLockPath } from "./paths.js";
import { parseNodeSemver, compareSemverTuples } from "./paths.js";

export type ExistingInstanceAction = "FocusExistingAndExit" | "ReplaceExisting";

export interface DesktopInstanceGuard {
  lockPath: string;
  port: number;
  release: () => Promise<void>;
}

export type SingleInstanceOutcome =
  | { outcome: "acquired"; guard: DesktopInstanceGuard }
  | { outcome: "handed_off" };

export function decideExistingInstanceAction(
  existingVersion: string,
  newVersion: string,
  forceReplace: boolean,
): ExistingInstanceAction {
  if (forceReplace) {
    return "ReplaceExisting";
  }
  const existing = parseNodeSemver(existingVersion);
  const incoming = parseNodeSemver(newVersion);
  if (existing && incoming && compareSemverTuples(incoming, existing) > 0) {
    return "ReplaceExisting";
  }
  return "FocusExistingAndExit";
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

interface LockPayload {
  pid: number;
  port: number;
  version: string;
  token: string;
}

function readLockPayload(lockPath: string): LockPayload | null {
  try {
    const raw = fs.readFileSync(lockPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LockPayload>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.port !== "number" ||
      typeof parsed.token !== "string"
    ) {
      return null;
    }
    return {
      pid: parsed.pid,
      port: parsed.port,
      version: typeof parsed.version === "string" ? parsed.version : "0.0.0",
      token: parsed.token,
    };
  } catch {
    return null;
  }
}

function sendLockCommand(
  port: number,
  commandLine: string,
  timeoutMs = 800,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = "";
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.on("error", () => finish(null));
    socket.on("connect", () => {
      socket.write(`${commandLine}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl >= 0) {
        finish(buffer.slice(0, nl).trim());
      }
    });
    socket.on("end", () => finish(buffer.trim() || null));
  });
}

export async function notifyExistingInstanceAt(
  dataDir: string,
  newVersion: string,
  forceReplace: boolean,
): Promise<ExistingInstanceAction | null> {
  const lockPath = desktopInstanceLockPath(dataDir);
  const payload = readLockPayload(lockPath);
  if (!payload) return null;
  if (payload.pid <= 0 || payload.port <= 0 || !payload.token.trim()) {
    return null;
  }
  if (payload.pid !== process.pid && !isPidAlive(payload.pid)) {
    return null;
  }

  const action = decideExistingInstanceAction(payload.version, newVersion, forceReplace);
  const cmdWord = action === "FocusExistingAndExit" ? "FOCUS" : "QUIT_FOR_UPDATE";
  const resp = await sendLockCommand(payload.port, `${cmdWord} ${payload.token}`);
  return resp === "OK" ? action : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function acquireOrHandoffSingleInstance(opts: {
  dataDir: string;
  appVersion: string;
  forceReplace: boolean;
  onFocus: () => void;
  onQuitForUpdate: () => void;
  waitForExitMs?: number;
}): Promise<SingleInstanceOutcome> {
  const lockPath = desktopInstanceLockPath(opts.dataDir);
  const existing = readLockPayload(lockPath);
  const action = await notifyExistingInstanceAt(
    opts.dataDir,
    opts.appVersion,
    opts.forceReplace,
  );
  if (action === "FocusExistingAndExit") {
    return { outcome: "handed_off" };
  }
  if (action === "ReplaceExisting" && existing && existing.pid > 0 && existing.pid !== process.pid) {
    const deadline = Date.now() + (opts.waitForExitMs ?? 4000);
    while (Date.now() < deadline && isPidAlive(existing.pid)) {
      await sleep(80);
    }
  }

  try {
    fs.mkdirSync(opts.dataDir, { recursive: true });
  } catch {
    // ignore read-only / EPERM dataDir during single-instance lock creation
  }
  const token = `gs-${process.pid}-${process.hrtime.bigint().toString()}`;
  let stopped = false;

  const server = net.createServer((socket) => {
    let buffer = "";
    socket.setTimeout(500);
    socket.on("timeout", () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk) => {
      if (stopped) {
        socket.end("ERR\n");
        return;
      }
      buffer += chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl < 0) return;
      const line = buffer.slice(0, nl).trim();
      const spaceIdx = line.indexOf(" ");
      const cmd = spaceIdx >= 0 ? line.slice(0, spaceIdx) : line;
      const tok = spaceIdx >= 0 ? line.slice(spaceIdx + 1).trim() : "";
      if (tok !== token) {
        socket.end("ERR\n");
        return;
      }
      if (cmd === "FOCUS") {
        socket.end("OK\n");
        opts.onFocus();
        return;
      }
      if (cmd === "QUIT_FOR_UPDATE") {
        stopped = true;
        socket.end("OK\n");
        opts.onQuitForUpdate();
        server.close();
        return;
      }
      socket.end("ERR\n");
    });
  });

  const port = await new Promise<number>((resolve) => {
    server.once("error", () => resolve(0));
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(addr && typeof addr === "object" ? addr.port : 0);
    });
  });

  if (port > 0) {
    const payload: LockPayload = {
      pid: process.pid,
      port,
      version: opts.appVersion,
      token,
    };
    const tmpPath = `${lockPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
      fs.renameSync(tmpPath, lockPath);
    } catch {
      try {
        fs.writeFileSync(lockPath, JSON.stringify(payload), "utf8");
      } catch {
        // ignore
      }
    }
  }

  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    stopped = true;
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
    const current = readLockPayload(lockPath);
    if (current && current.pid === process.pid) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  };

  return {
    outcome: "acquired",
    guard: { lockPath, port, release },
  };
}
