import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AuthService } from "./auth/auth-service.js";
import { buildServer, type BuiltServer } from "./app.js";
import { loadServerConfig, type ServerConfig } from "./config.js";
import { TranscriptCoalescer } from "./realtime/transcript-buffer.js";
import { WsHub } from "./realtime/ws-hub.js";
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

async function startMain(): Promise<void> {
  const config = loadServerConfig();
  const server = await buildServer(config);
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
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[gamestudio-server] 收到 ${signal}，正在刷盘并优雅关闭...`);
    try {
      await server.close();
      removePidFile();
      process.exit(0);
    } catch (err) {
      console.error("[gamestudio-server] 关闭过程发生异常:", err);
      removePidFile();
      process.exit(1);
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("exit", removePidFile);

  const listenUrl = await server.app.listen({
    port: config.port,
    host: config.host,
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
        entryPath: fileURLToPath(import.meta.url),
      }),
      "utf8",
    );
  } catch {}
  await server.startLanDiscovery();
  server.relayService.startIfConfigured();
  console.log(
    `[gamestudio-server] 已启动监听 ${listenUrl}（数据目录: ${config.dataDir}）`,
  );
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  void startMain().catch((err) => {
    console.error("[gamestudio-server] 启动失败:", err);
    process.exit(1);
  });
}
