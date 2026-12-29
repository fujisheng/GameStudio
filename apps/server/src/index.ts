import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AuthService } from "./auth/auth-service.js";
import { buildServer, type BuiltServer } from "./app.js";
import { loadServerConfig, type ServerConfig } from "./config.js";
import { TranscriptCoalescer } from "./realtime/transcript-buffer.js";
import { WsHub } from "./realtime/ws-hub.js";
import {
  isDirectEntryPoint,
  stripWindowsExtendedPathPrefix,
} from "./scheduling/process-spawn.js";
import {
  acquireServerDataDirLock,
  probeTcpPortAvailable,
} from "./server-instance-lock.js";
import { ProjectService } from "./services/project-service.js";

export {
  AuthService,
  ProjectService,
  TranscriptCoalescer,
  WsHub,
  buildServer,
  loadServerConfig,
  type BuiltServer,
  type ServerConfig,
};

export function detectSupervisedRestartMode(
  env: NodeJS.ProcessEnv = process.env,
  ppid: number = process.ppid,
): boolean {
  if (env.STUDIO_SUPERVISED === "0") {
    return false;
  }
  if (env.STUDIO_SUPERVISED === "1") {
    return true;
  }
  const isDirectLaunchdChild = ppid === 1;
  return Boolean(
    isDirectLaunchdChild &&
      (env.LAUNCHED_BY_LAUNCHD ||
        env.XPC_SERVICE_NAME?.includes("com.gamestudio.server")),
  );
}

async function startMain(): Promise<void> {
  const config = loadServerConfig();
  let restartRequested = false;
  let triggerGracefulShutdown: ((signal: string) => Promise<void>) | null = null;

  const scheduleSelfRestart = (reason?: string) => {
    if (restartRequested) {
      return {
        mode: "self_respawn" as const,
        message: "服务端重启已在执行中，请稍候自动重连",
      };
    }
    restartRequested = true;
    const isSupervisedByLaunchdOrDocker = detectSupervisedRestartMode();

    const entryPath = stripWindowsExtendedPathPrefix(fileURLToPath(import.meta.url));
    const delayMs = 250;
    const timer = setTimeout(() => {
      console.log(
        `[gamestudio-server] 收到在线更新重启请求 (reason=${reason ?? "update"})，准备优雅重启...`,
      );
      if (!isSupervisedByLaunchdOrDocker) {
        // Spawn a detached silent helper that waits for this PID to exit, then launches the updated entrypoint
        const helperCode = `
          const { spawn } = require("node:child_process");
          const oldPid = Number(process.argv[1]);
          const nodeBin = process.argv[2];
          const entry = process.argv[3];
          const deadline = Date.now() + 20000;
          const waitAndStart = () => {
            let alive = false;
            try { process.kill(oldPid, 0); alive = true; } catch { alive = false; }
            if (alive && Date.now() < deadline) {
              setTimeout(waitAndStart, 120);
              return;
            }
            // Keep detached: true (with windowsHide: true) so libuv's kill-on-job-close
            // job object does not terminate the self-respawn helper when the old server exits on Windows.
            const child = spawn(nodeBin, [entry], {
              detached: true,
              stdio: "ignore",
              windowsHide: true,
              env: process.env,
            });
            child.unref();
            process.exit(0);
          };
          setTimeout(waitAndStart, 180);
        `;
        try {
          const helper = spawn(
            process.execPath,
            ["-e", helperCode, String(process.pid), process.execPath, entryPath],
            {
              detached: true,
              stdio: "ignore",
              windowsHide: true,
              env: process.env,
            },
          );
          helper.unref();
        } catch (err) {
          console.error("[gamestudio-server] 拉起自重启助手失败:", err);
        }
      }
      void triggerGracefulShutdown?.("UPDATE_RESTART");
    }, delayMs);
    timer.unref?.();

    return {
      mode: isSupervisedByLaunchdOrDocker
        ? ("daemon_restart" as const)
        : ("self_respawn" as const),
      message: "服务端正在平滑重启以加载最新版本，请稍候数秒自动重连",
    };
  };

  const entryPath = stripWindowsExtendedPathPrefix(fileURLToPath(import.meta.url));
  const dataDirLock = acquireServerDataDirLock(config.dataDir, {
    port: config.port,
    host: config.host,
    entryPath,
  });
  if (!dataDirLock.acquired) {
    const ownerDesc = dataDirLock.owner
      ? `PID=${dataDirLock.owner.pid}, port=${dataDirLock.owner.port}`
      : "unknown owner";
    throw new Error(
      `数据目录 ${config.dataDir} 已被另一 GameStudio 服务端实例持有（${ownerDesc}），已跳过数据库初始化并安全退出`,
    );
  }

  const portProbe = await probeTcpPortAvailable(config.host, config.port);
  if (!portProbe.available) {
    dataDirLock.release();
    throw new Error(
      `监听地址 ${config.host}:${config.port} 不可用（${portProbe.code ?? "EADDRINUSE"}: ${portProbe.message ?? "address already in use"}），已跳过数据库初始化与调度恢复`,
    );
  }

  let server: BuiltServer;
  try {
    server = await buildServer(config, {
      deferBackgroundStart: true,
      onRequestServerRestart: ({ reason }) => scheduleSelfRestart(reason),
    });
  } catch (err) {
    dataDirLock.release();
    throw err;
  }
  const pidFilePath = path.join(config.dataDir, "gamestudio-server.pid");

  const removePidFile = () => {
    try {
      if (!fs.existsSync(pidFilePath)) return;
      const raw = fs.readFileSync(pidFilePath, "utf8").trim();
      let recordedPid: number | null = null;
      if (raw.startsWith("{")) {
        try {
          const parsed = JSON.parse(raw) as { pid?: unknown };
          if (typeof parsed.pid === "number") recordedPid = parsed.pid;
        } catch {}
      } else {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isInteger(parsed)) recordedPid = parsed;
      }
      if (recordedPid === null || recordedPid === process.pid) {
        fs.rmSync(pidFilePath, { force: true });
      }
    } catch {}
  };

  let shuttingDown = false;
  const rawShutdownTimeoutMs = Number(process.env.STUDIO_SHUTDOWN_TIMEOUT_MS);
  const shutdownHardTimeoutMs = Number.isFinite(rawShutdownTimeoutMs)
    ? Math.max(1_000, Math.round(rawShutdownTimeoutMs))
    : 10_000;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[gamestudio-server] 收到 ${signal}，正在刷盘并优雅关闭...`);
    const hardTimer = setTimeout(() => {
      console.error(
        `[gamestudio-server] 优雅关闭超时 (${shutdownHardTimeoutMs}ms)，强制退出以释放端口`,
      );
      removePidFile();
      server.localDesktopAuth.cleanup();
      dataDirLock.release();
      process.exit(1);
    }, shutdownHardTimeoutMs);
    hardTimer.unref?.();
    try {
      await server.close();
      clearTimeout(hardTimer);
      removePidFile();
      server.localDesktopAuth.cleanup();
      dataDirLock.release();
      process.exit(0);
    } catch (err) {
      clearTimeout(hardTimer);
      console.error("[gamestudio-server] 关闭过程发生异常:", err);
      removePidFile();
      server.localDesktopAuth.cleanup();
      dataDirLock.release();
      process.exit(1);
    }
  };

  triggerGracefulShutdown = shutdown;
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("exit", () => {
    removePidFile();
    server.localDesktopAuth.cleanup();
    dataDirLock.release();
  });

  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(
      pidFilePath,
      JSON.stringify({
        pid: process.pid,
        port: config.port,
        host: config.host,
        startedAt: Date.now(),
        entryPath,
      }),
      "utf8",
    );
  } catch {}
  let listenUrl: string;
  try {
    listenUrl = await server.app.listen({
      port: config.port,
      host: config.host,
    });
  } catch (err) {
    await server.close().catch(() => undefined);
    removePidFile();
    dataDirLock.release();
    throw err;
  }
  await server.startBackgroundServices();
  await server.startLanDiscovery();
  server.relayService.startIfConfigured();
  console.log(
    `[gamestudio-server] 已启动监听 ${listenUrl}（数据目录: ${config.dataDir}）`,
  );
}

if (isDirectEntryPoint(import.meta.url, process.argv[1])) {
  void startMain().catch((err) => {
    console.error("[gamestudio-server] 启动失败:", err);
    process.exit(1);
  });
}
