#!/usr/bin/env node
/**
 * 跨平台（macOS / Linux / Windows）桌面端内置服务端独立启动冒烟验证脚本。
 *
 * 验证目标：
 * 1. 脱离源码仓库工作目录，直接以打包物化后的 `server-runtime/bin/node(.exe)` 启动
 *    `server-runtime/apps/server/dist/index.js`；
 * 2. 确认无启动秒退（如 Windows Node 22 `EISDIR lstat 'C:\'` 或原生模块加载异常）；
 * 3. 确认 `/healthz` 返回 `status=ok` 且 `pendingMigrationsCount=0`；
 * 4. 确认 Web 静态首页 `/`、登录接口 `/api/auth/login` 与受保护接口 `/api/projects` 真实可用；
 * 5. 完成后优雅停止子进程并清理临时数据目录，绝不污染 `server-runtime` 目录自身。
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stageDesktopServerRuntime } from "./stage-desktop-server.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

function normalizeEntryComparePath(rawPath) {
  const trimmed = String(rawPath || "").trim();
  const stripped = /^\\\\\?\\[A-Za-z]:[\\/]/.test(trimmed)
    ? trimmed.slice(4)
    : trimmed;
  const resolved = path.resolve(stripped);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function getTempBase() {
  return process.env.TMPDIR?.trim() || process.env.RUNNER_TEMP?.trim() || os.tmpdir();
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("无法分配空闲本地端口")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exitPromise = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });

  const pid = child.pid;
  if (process.platform === "win32" && pid) {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      try {
        child.kill();
      } catch {}
    }
    await exitPromise;
    return;
  }

  try {
    child.kill("SIGTERM");
  } catch {}
  await Promise.race([
    exitPromise,
    new Promise((resolve) => setTimeout(resolve, 4_000)),
  ]);
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {}
    await exitPromise;
  }
}

export async function runDesktopServerSmoke(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const timeoutMs = Number(options.timeoutMs || 20_000);
  const ownedWorkDir = !options.workDir;
  const baseTmp = getTempBase();
  fs.mkdirSync(baseTmp, { recursive: true });
  const workDir = options.workDir
    ? path.resolve(options.workDir)
    : fs.mkdtempSync(path.join(baseTmp, "gs-desktop-smoke-"));

  const runtimeDir = options.runtimeDir
    ? path.resolve(options.runtimeDir)
    : path.join(workDir, "server-runtime");

  if (!options.runtimeDir) {
    stageDesktopServerRuntime({
      repoRoot,
      outputDir: runtimeDir,
    });
  }

  const nodeBinName = process.platform === "win32" ? "node.exe" : "node";
  const bundledNode = path.join(runtimeDir, "bin", nodeBinName);
  const entryJs = path.join(runtimeDir, "apps", "server", "dist", "index.js");
  const webDistDir = path.join(runtimeDir, "apps", "web", "dist");

  if (!fs.existsSync(bundledNode)) {
    throw new Error(`未找到打包内置 Node 运行时: ${bundledNode}`);
  }
  if (!fs.existsSync(entryJs)) {
    throw new Error(`未找到打包服务端入口文件: ${entryJs}`);
  }
  if (!fs.existsSync(path.join(webDistDir, "index.html"))) {
    throw new Error(`未找到打包前端静态资源: ${webDistDir}`);
  }

  const dataDir = path.join(workDir, "studio-data");
  const localAuthMirrorDir = path.join(workDir, "local-auth-mirror");
  const runtimeTmpDir = path.join(workDir, "runtime-tmp");
  const isolatedCwd = path.join(workDir, "isolated-cwd");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(localAuthMirrorDir, { recursive: true });
  fs.mkdirSync(runtimeTmpDir, { recursive: true });
  fs.mkdirSync(isolatedCwd, { recursive: true });

  const port = await getFreePort();
  const adminPassword = "smoke-verify-password";
  const logs = [];

  const child = spawn(bundledNode, [entryJs], {
    cwd: isolatedCwd,
    windowsHide: true,
    env: {
      ...process.env,
      TMPDIR: runtimeTmpDir,
      TEMP: runtimeTmpDir,
      TMP: runtimeTmpDir,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_LOCAL_AUTH_DIR: localAuthMirrorDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: String(port),
      STUDIO_WEB_DIST_DIR: webDistDir,
      STUDIO_DISCOVERY_ENABLED: "false",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: adminPassword,
      GAMESTUDIO_LOG_LEVEL: "trace",
      GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
      GAMESTUDIO_BUILD_MODE: "dev",
      GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let earlyExit = null;
  child.stdout?.on("data", (chunk) => logs.push(String(chunk)));
  child.stderr?.on("data", (chunk) => logs.push(String(chunk)));
  child.once("exit", (code, signal) => {
    earlyExit = { code, signal };
  });

  try {
    const deadline = Date.now() + timeoutMs;
    let healthz = null;
    while (Date.now() < deadline) {
      if (earlyExit) {
        throw new Error(
          `打包服务端启动后立即退出 (code=${earlyExit.code}, signal=${earlyExit.signal}):\n${logs.join("")}`,
        );
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
          cache: "no-store",
        });
        if (res.ok) {
          const body = await res.json();
          if (body && body.status === "ok") {
            healthz = body;
            break;
          }
        }
      } catch {
        // retry until ready
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    if (!healthz) {
      throw new Error(
        `等待打包服务端 http://127.0.0.1:${port}/healthz 就绪超时（${timeoutMs}ms）：\n${logs.join("")}`,
      );
    }
    if (healthz.pendingMigrationsCount !== 0) {
      throw new Error(
        `服务端数据库迁移未就绪: pendingMigrationsCount=${healthz.pendingMigrationsCount}`,
      );
    }
    if (healthz.serverRuntimeMode !== "bundled_desktop") {
      throw new Error(
        `打包服务端运行模式异常（应为 bundled_desktop）: serverRuntimeMode=${String(healthz.serverRuntimeMode)}`,
      );
    }

    const indexRes = await fetch(`http://127.0.0.1:${port}/`, {
      cache: "no-store",
    });
    const indexHtml = await indexRes.text();
    const webHtmlOk =
      indexRes.status === 200 &&
      (indexHtml.includes("<html") || indexHtml.includes("<!doctype html"));
    if (!webHtmlOk) {
      throw new Error(`前端首页响应异常: status=${indexRes.status}`);
    }

    const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: adminPassword,
        clientMode: "app",
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`管理员登录校验失败: status=${loginRes.status}`);
    }
    const loginBody = await loginRes.json();
    const token = typeof loginBody?.sessionToken === "string" ? loginBody.sessionToken : "";
    const loginOk = token.length > 10;
    if (!loginOk) {
      throw new Error("管理员登录未返回有效 sessionToken");
    }

    const projectsRes = await fetch(`http://127.0.0.1:${port}/api/projects`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const projectsOk = projectsRes.status === 200;
    if (!projectsOk) {
      throw new Error(`受保护项目列表接口校验失败: status=${projectsRes.status}`);
    }

    if (fs.existsSync(path.join(dataDir, "logs", "diagnostics"))) {
      throw new Error("正式打包服务端未锁死纯错误日志：检测到 logs/diagnostics 目录被创建");
    }

    const secretFileName = `local-desktop-auth-${port}.json`;
    const primarySecretPath = path.join(dataDir, "run", secretFileName);
    const mirrorSecretPath = path.join(localAuthMirrorDir, secretFileName);
    if (!fs.existsSync(primarySecretPath) || !fs.existsSync(mirrorSecretPath)) {
      throw new Error("未生成本机桌面免登录主/镜像握手密钥文件");
    }
    const primarySecretPayload = JSON.parse(fs.readFileSync(primarySecretPath, "utf8"));
    const mirrorSecretPayload = JSON.parse(fs.readFileSync(mirrorSecretPath, "utf8"));
    if (
      primarySecretPayload?.pid !== child.pid ||
      primarySecretPayload?.port !== port ||
      typeof primarySecretPayload?.secret !== "string" ||
      primarySecretPayload.secret.length < 32 ||
      mirrorSecretPayload?.secret !== primarySecretPayload.secret
    ) {
      throw new Error("本机桌面免登录握手密钥文件内容不一致");
    }

    const bootstrapOkRes = await fetch(
      `http://127.0.0.1:${port}/api/auth/local-desktop-bootstrap`,
      {
        method: "POST",
        headers: {
          "X-GameStudio-Local-Bootstrap-Secret": primarySecretPayload.secret,
        },
      },
    );
    if (bootstrapOkRes.status !== 200) {
      throw new Error(`本机桌面免登录正向校验失败: status=${bootstrapOkRes.status}`);
    }
    const bootstrapBody = await bootstrapOkRes.json();
    const bootstrapToken =
      typeof bootstrapBody?.sessionToken === "string" ? bootstrapBody.sessionToken : "";
    if (
      bootstrapBody?.authMode !== "local_desktop_auto" ||
      bootstrapBody?.sessionKind !== "local_desktop_auto" ||
      bootstrapToken.length <= 10
    ) {
      throw new Error("本机桌面免登录返回契约字段不完整");
    }

    const meRes = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
      headers: { Authorization: `Bearer ${bootstrapToken}` },
    });
    const meBody = meRes.ok ? await meRes.json() : null;
    if (!meRes.ok || meBody?.sessionKind !== "local_desktop_auto") {
      throw new Error(`本机桌面免登录会话 /api/auth/me sessionKind 校验失败: status=${meRes.status}`);
    }

    const bootstrapOriginBlockedRes = await fetch(
      `http://127.0.0.1:${port}/api/auth/local-desktop-bootstrap`,
      {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "X-GameStudio-Local-Bootstrap-Secret": primarySecretPayload.secret,
        },
      },
    );
    if (bootstrapOriginBlockedRes.status !== 403) {
      throw new Error(
        `本机桌面免登录带 Origin 负向拦截失败: status=${bootstrapOriginBlockedRes.status}`,
      );
    }

    return {
      ok: true,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      runtimeDir,
      port,
      healthzStatus: String(healthz.status),
      serverVersion: healthz.serverVersion ?? null,
      webHtmlOk,
      loginOk,
      projectsOk,
      localDesktopBootstrapOk: true,
      releaseLogLockOk: true,
    };
  } finally {
    await stopChildProcess(child);
    if (ownedWorkDir) {
      try {
        fs.rmSync(workDir, {
          recursive: true,
          force: true,
          maxRetries: 8,
          retryDelay: 150,
        });
      } catch {
        // 清理临时目录失败不应掩盖主冒烟验证结果
      }
    }
  }
}

function parseCliArgs(argv) {
  const opts = {
    runtimeDir: null,
    workDir: null,
    timeoutMs: 20_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--runtime-dir" && argv[i + 1]) {
      opts.runtimeDir = argv[++i];
    } else if (arg === "--work-dir" && argv[i + 1]) {
      opts.workDir = argv[++i];
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      opts.timeoutMs = Number(argv[++i]) || 20_000;
    }
  }
  return opts;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  normalizeEntryComparePath(process.argv[1]) ===
    normalizeEntryComparePath(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  runDesktopServerSmoke(opts)
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error("[verify-desktop-server-smoke] 失败:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
