import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_WS_PATH,
  StudioPluginManifestSchema,
  type EgoBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { ManagedChromiumRuntimeManager } from "../src/plugins/ego-browser/runtime-manager.js";
import { loadEgoBrowserManifest } from "../src/plugins/ego-browser/manifest.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-ego-v2-test-"): string {
  const baseTmp = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

/** 在内存中构造合法无压缩 ZIP（Store 方式，包含完整 Local File Header / Central Directory / EOCD） */
function buildStoredZipBuffer(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, "utf8");

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

/** 启动本地确定性 Mock CDP Server */
async function startMockCdpServer() {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const addr = wss.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const wsUrl = `ws://127.0.0.1:${port}/devtools/browser/mock-isolated`;

  const targets = new Map<
    string,
    { targetId: string; url: string; title: string; sessionId: string }
  >();
  let targetSeq = 1;
  targets.set("target-1", {
    targetId: "target-1",
    url: "about:blank",
    title: "New Tab",
    sessionId: "sess-1",
  });

  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        id: number;
        method: string;
        params?: Record<string, unknown>;
        sessionId?: string;
      };
      const sendRes = (result: Record<string, unknown> = {}) => {
        ws.send(JSON.stringify({ id: msg.id, result }));
      };
      const findTargetBySession = (sid?: string) => {
        for (const t of targets.values()) {
          if (t.sessionId === sid) return t;
        }
        return Array.from(targets.values())[0];
      };

      switch (msg.method) {
        case "Target.getTargets":
          sendRes({
            targetInfos: Array.from(targets.values()).map((t) => ({
              targetId: t.targetId,
              type: "page",
              title: t.title,
              url: t.url,
              attached: true,
            })),
          });
          return;
        case "Target.createTarget": {
          targetSeq += 1;
          const tid = `target-${targetSeq}`;
          const sid = `sess-${targetSeq}`;
          const url = String(msg.params?.url ?? "about:blank");
          targets.set(tid, {
            targetId: tid,
            url,
            title: url === "about:blank" ? "New Tab" : `Page ${url}`,
            sessionId: sid,
          });
          sendRes({ targetId: tid });
          return;
        }
        case "Target.closeTarget":
          targets.delete(String(msg.params?.targetId ?? ""));
          sendRes({ success: true });
          return;
        case "Target.attachToTarget": {
          const t = targets.get(String(msg.params?.targetId ?? ""));
          sendRes({ sessionId: t?.sessionId ?? "sess-1" });
          return;
        }
        case "Page.navigate": {
          const t = findTargetBySession(msg.sessionId);
          const nextUrl = String(msg.params?.url ?? "about:blank");
          if (t) {
            t.url = nextUrl;
            t.title = `Mock Title: ${nextUrl}`;
          }
          sendRes({ frameId: "frame-1" });
          if (t) {
            ws.send(
              JSON.stringify({
                method: "Runtime.consoleAPICalled",
                sessionId: t.sessionId,
                params: {
                  type: "log",
                  args: [{ type: "string", value: `Navigated to ${nextUrl}` }],
                  timestamp: Date.now(),
                },
              }),
            );
          }
          return;
        }
        case "Page.getNavigationHistory": {
          const t = findTargetBySession(msg.sessionId);
          sendRes({
            currentIndex: 1,
            entries: [
              { id: 1, url: "about:blank", title: "New Tab" },
              {
                id: 2,
                url: t?.url ?? "about:blank",
                title: t?.title ?? "New Tab",
              },
            ],
          });
          return;
        }
        case "Page.startScreencast": {
          sendRes({});
          const t = findTargetBySession(msg.sessionId);
          setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  method: "Page.screencastFrame",
                  sessionId: t?.sessionId ?? "sess-1",
                  params: {
                    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
                    metadata: {
                      deviceWidth: 1280,
                      deviceHeight: 800,
                      timestamp: Date.now(),
                    },
                    sessionId: 1,
                  },
                }),
              );
            }
          }, 15);
          return;
        }
        case "Page.captureScreenshot":
          sendRes({
            data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          });
          return;
        case "Accessibility.getFullAXTree":
          sendRes({
            nodes: [
              {
                nodeId: "1",
                role: { value: "RootWebArea" },
                name: { value: "Isolated Ego Test Page" },
                backendDOMNodeId: 10,
              },
              {
                nodeId: "2",
                role: { value: "button" },
                name: { value: "开始游戏" },
                backendDOMNodeId: 20,
              },
            ],
          });
          return;
        case "DOM.getBoxModel":
          sendRes({
            model: {
              content: [100, 200, 220, 200, 220, 240, 100, 240],
            },
          });
          return;
        case "Runtime.evaluate":
          sendRes({
            result: {
              type: "string",
              value: `eval:${String(msg.params?.expression ?? "")}`,
            },
          });
          return;
        default:
          sendRes({});
      }
    });
  });

  cleanups.push(async () => {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  return { wsUrl };
}

async function startTestServer(options?: {
  dataDir?: string;
  pluginOptions?: Record<string, unknown>;
}) {
  const dataDir = options?.dataDir ?? createTempDir("gamestudio-ego-v2-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "ego-v2-test-hmac-secret-0123456789abcdef",
    STUDIO_DISCOVERY_ENABLED: "false",
  });
  const server = await buildServer(config, {
    pluginOptions: options?.pluginOptions,
  });
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    server.app.server.closeAllConnections?.();
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "test-password-123",
    }),
  });
  expect(loginRes.status).toBe(200);
  await loginRes.text();
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { server, dataDir, httpBase, cookie };
}

describe("Ego Light 独立浏览器插件重构（不依赖本机安装 · 严格走插件系统）", () => {
  it("removes legacy host browser detector & cli bridge and loads local gs-plugin.json manifest", () => {
    const repoRoot = path.resolve(process.cwd());
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/ego-browser/ego-browser-detector.ts"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/ego-browser/ego-cli-bridge.ts"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/ego-browser/ego-browser-service.ts"),
      ),
    ).toBe(false);

    const manifestFile = path.join(repoRoot, "plugins/gs.ego-browser/gs-plugin.json");
    expect(fs.existsSync(manifestFile)).toBe(true);
    const parsed = StudioPluginManifestSchema.parse(
      JSON.parse(fs.readFileSync(manifestFile, "utf8")),
    );
    const loaded = loadEgoBrowserManifest();
    expect(parsed).toEqual(loaded);
    expect(loaded.id).toBe(EGO_BROWSER_PLUGIN_ID);
    expect(loaded.source).toBe("local");
    expect(loaded.defaultInstalled).toBe(false);
    expect(loaded.contributes?.sidebarNav).toBe(true);
    expect(loaded.contributes?.rightDockPanel).toBe(true);
    expect(loaded.contributes?.previewToolbarAction).toBe(true);
    expect(loaded.contributes?.managedRuntime).toBe(true);
    const keys = loaded.settingsSchema.map((f) => f.key);
    expect(keys).not.toContain("mode");
    expect(keys).not.toContain("executablePath");
    expect(keys).not.toContain("cliPath");
  });

  it("never probes host browsers and manages an isolated runtime with Zip-Slip protection", async () => {
    const pluginDataDir = createTempDir("gs-isolated-runtime-");
    const manager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      platform: "darwin",
      arch: "arm64",
    });

    const initial = manager.inspect();
    expect(initial.ready).toBe(false);
    expect(initial.status).toBe("not_installed");
    expect(initial.executablePath).toBeNull();
    expect(initial.managedDir.startsWith(pluginDataDir)).toBe(true);

    // 恶意 Zip-Slip 包必须被拒绝
    const maliciousZip = buildStoredZipBuffer([
      { name: "../escape.txt", content: "evil" },
    ]);
    const maliciousManager = new ManagedChromiumRuntimeManager({
      pluginDataDir: createTempDir("gs-zipslip-"),
      platform: "darwin",
      arch: "arm64",
      fetchFn: async (url) => {
        if (String(url).endsWith(".json")) {
          return new Response(
            JSON.stringify({
              channels: {
                Stable: {
                  version: "130.0.0.1",
                  downloads: {
                    "chrome-headless-shell": [
                      {
                        platform: "mac-arm64",
                        url: "https://mock.local/shell.zip",
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(new Uint8Array(maliciousZip), {
          status: 200,
          headers: { "Content-Length": String(maliciousZip.length) },
        });
      },
    });
    await expect(
      maliciousManager.provision({ mirror: "official" }),
    ).rejects.toThrow(/traversal|unsafe|zip/i);

    // 正常独立运行时下载解压与校验（完全不碰本机浏览器）
    const goodZip = buildStoredZipBuffer([
      {
        name: "chrome-headless-shell-mac-arm64/chrome-headless-shell",
        content: "#!/bin/sh\necho mock-shell\n",
      },
    ]);
    const goodManager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      platform: "darwin",
      arch: "arm64",
      fetchFn: async (url) => {
        if (String(url).endsWith(".json")) {
          return new Response(
            JSON.stringify({
              channels: {
                Stable: {
                  version: "130.0.0.2",
                  downloads: {
                    "chrome-headless-shell": [
                      {
                        platform: "mac-arm64",
                        url: "https://storage.googleapis.com/chrome-for-testing-public/130.0.0.2/mac-arm64/chrome-headless-shell-mac-arm64.zip",
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(new Uint8Array(goodZip), {
          status: 200,
          headers: { "Content-Length": String(goodZip.length) },
        });
      },
      extractZipFn: async (_zipPath, destDir) => {
        const binDir = path.join(destDir, "chrome-headless-shell-mac-arm64");
        fs.mkdirSync(binDir, { recursive: true });
        fs.writeFileSync(
          path.join(binDir, "chrome-headless-shell"),
          "#!/bin/sh\necho isolated\n",
          { mode: 0o755 },
        );
      },
    });

    const provisioned = await goodManager.provision({ mirror: "npmmirror" });
    expect(provisioned.ready).toBe(true);
    expect(provisioned.status).toBe("ready");
    expect(provisioned.version).toBe("130.0.0.2");
    expect(provisioned.executablePath).toBeTruthy();
    expect(provisioned.executablePath!.startsWith(provisioned.managedDir)).toBe(true);
    expect(provisioned.executablePath!.includes("/Applications/")).toBe(false);
  });

  it("defaults to uninstalled local plugin, gates HTTP/WS/MCP, supports full isolated lifecycle & coordinator isolation", async () => {
    const mockCdp = await startMockCdpServer();
    let launchCalls = 0;
    let stopCalls = 0;

    const { server, dataDir, httpBase, cookie } = await startTestServer({
      pluginOptions: {
        [EGO_BROWSER_PLUGIN_ID]: {
          launchRuntime: async () => {
            launchCalls += 1;
            return {
              wsUrl: mockCdp.wsUrl,
              instanceId: `iso-${launchCalls}`,
              stop: async () => {
                stopCalls += 1;
              },
            };
          },
          inspectRuntimeOverride: () => ({
            status: "ready",
            ready: true,
            managedDir: path.join(dataDir, "plugins", EGO_BROWSER_PLUGIN_ID, "runtime"),
            executablePath: path.join(
              dataDir,
              "plugins",
              EGO_BROWSER_PLUGIN_ID,
              "runtime",
              "mac-arm64-130.0.0.2",
              "chrome-headless-shell",
            ),
            version: "130.0.0.2",
            platform: "mac-arm64",
            channel: "Stable",
            source: "npmmirror",
            progressPercent: 100,
            downloadedBytes: 1024,
            totalBytes: 1024,
            error: null,
            isolationNote: "完全隔离于本机已安装浏览器。",
          }),
        },
      },
    });

    // 1. 默认未安装（绝不作为内置自动激活）
    const listRes = await fetch(`${httpBase}/api/plugins`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    const rec = listJson.plugins.find((p) => p.manifest.id === EGO_BROWSER_PLUGIN_ID);
    expect(rec).toBeDefined();
    expect(rec?.manifest.source).toBe("local");
    expect(rec?.installed).toBe(false);
    expect(rec?.enabled).toBe(false);
    expect(rec?.status).toBe("not_installed");

    // 2. 未安装状态下状态接口标明未安装，动作/WS/MCP 一律 403 PLUGIN_DISABLED
    const statusBefore = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusBefore.status).toBe(200);
    const statusBeforeJson = (await statusBefore.json()) as EgoBrowserStatusResponse;
    expect(statusBeforeJson.pluginInstalled).toBe(false);
    expect(statusBeforeJson.pluginEnabled).toBe(false);

    const launchBlocked = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(launchBlocked.status).toBe(403);
    await launchBlocked.text();

    const wsUrl = `${httpBase.replace("http://", "ws://")}${EGO_BROWSER_WS_PATH}`;
    const wsBlockedCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
      ws.on("error", () => {
        // 403 unexpected-response 时 terminate 会异步触发 error 事件
      });
      ws.once("unexpected-response", (_req, res) => {
        resolve(res.statusCode ?? 0);
        ws.terminate();
      });
      ws.once("open", () => {
        ws.close();
        resolve(200);
      });
    });
    expect(wsBlockedCode).toBe(403);

    const mcpGateway = server.ctx.schedulingOrchestrator.mcpGateway as SchedulingMcpGateway;
    expect(
      mcpGateway
        .listAvailablePluginMcpServersForRole("worker")
        .some((s) => s.pluginId === EGO_BROWSER_PLUGIN_ID),
    ).toBe(false);

    // 3. 在插件商店中安装并启用
    const installRes = await fetch(`${httpBase}/api/plugins/${EGO_BROWSER_PLUGIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ installed: true, enabled: true }),
    });
    expect(installRes.status).toBe(200);
    await installRes.text();

    expect(
      mcpGateway
        .listAvailablePluginMcpServersForRole("worker")
        .some((s) => s.pluginId === EGO_BROWSER_PLUGIN_ID),
    ).toBe(true);
    expect(mcpGateway.listAvailablePluginMcpServersForRole("coordinator")).toHaveLength(0);
    expect(
      mcpGateway.listAvailablePluginMcpServersForRole("global_coordinator"),
    ).toHaveLength(0);

    // 4. 启动独立浏览器并验证核心交互 + Screencast WS + MCP
    const launchRes = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ url: "https://example.com" }),
    });
    expect(launchRes.status).toBe(200);
    const launched = (await launchRes.json()) as EgoBrowserStatusResponse;
    expect(launched.running).toBe(true);
    expect(launched.instanceId).toBe("iso-1");
    expect(launched.profileDir.startsWith(path.join(dataDir, "plugins", EGO_BROWSER_PLUGIN_ID))).toBe(true);

    // 连接 WS 接收 frame
    const receivedTypes = new Set<string>();
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for WS frame")), 5_000);
      ws.on("message", (raw) => {
        const evt = JSON.parse(raw.toString()) as { type: string };
        receivedTypes.add(evt.type);
        if (receivedTypes.has("state") && receivedTypes.has("frame")) {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.once("error", reject);
    });
    ws.close();

    // 语义快照与截图
    const snapRes = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as { nodes: Array<{ ref: string; name: string }> };
    expect(snap.nodes.some((n) => n.name === "开始游戏")).toBe(true);

    const shotRes = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/screenshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(shotRes.status).toBe(200);
    const shot = (await shotRes.json()) as { savedPath: string | null };
    expect(shot.savedPath).toBeTruthy();
    expect(shot.savedPath!.startsWith(path.join(dataDir, "plugins", EGO_BROWSER_PLUGIN_ID))).toBe(true);

    // MCP 工具验证（无 local_spaces 工具；总控 403 拦截）
    if (mcpGateway.getPort() === null) {
      await mcpGateway.start();
    }
    const workerToken = mcpGateway.issueToken({
      role: "worker",
      projectId: "p1",
    });
    const coordToken = mcpGateway.issueToken({
      role: "coordinator",
      projectId: "p1",
    });
    const workerMcpUrl = mcpGateway.getPluginMcpUrl(EGO_BROWSER_PLUGIN_ID, workerToken);
    const coordMcpUrl = mcpGateway.getPluginMcpUrl(EGO_BROWSER_PLUGIN_ID, coordToken);

    const coordAttempt = await fetch(coordMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(coordAttempt.status).toBe(403);
    await coordAttempt.text();

    const workerToolsRes = await fetch(workerMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(workerToolsRes.status).toBe(200);
    const workerTools = (await workerToolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const toolNames = workerTools.result.tools.map((t) => t.name);
    expect(toolNames).toContain("ego_browser_navigate");
    expect(toolNames).toContain("ego_browser_snapshot");
    expect(toolNames).not.toContain("ego_browser_local_spaces");

    // 5. 重置独立 Profile：先停机并清空标记文件
    const markerFile = path.join(launched.profileDir, "cookie-marker.txt");
    fs.mkdirSync(launched.profileDir, { recursive: true });
    fs.writeFileSync(markerFile, "session-data", "utf8");
    const resetRes = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/profile/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(resetRes.status).toBe(200);
    expect(fs.existsSync(markerFile)).toBe(false);
    expect(stopCalls).toBeGreaterThanOrEqual(1);

    // 6. 再次启动后卸载插件：自动停机且接口恢复 403
    const relaunch = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(relaunch.status).toBe(200);
    await relaunch.text();
    const prevStops = stopCalls;

    const uninstallRes = await fetch(
      `${httpBase}/api/plugins/${EGO_BROWSER_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ installed: false }),
      },
    );
    expect(uninstallRes.status).toBe(200);
    await uninstallRes.text();
    expect(stopCalls).toBe(prevStops + 1);

    const afterUninstall = await fetch(`${httpBase}${EGO_BROWSER_API_PREFIX}/launch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(afterUninstall.status).toBe(403);
    await afterUninstall.text();
  });

  it("migrates legacy builtin ego-browser record to local source and sanitizes deprecated host browser config keys", async () => {
    const sharedDataDir = createTempDir("gamestudio-ego-v2-migrate-");
    const first = await startTestServer({ dataDir: sharedDataDir });
    const now = Date.now();
    const legacyManifest = JSON.stringify({
      id: EGO_BROWSER_PLUGIN_ID,
      name: "Ego Light 内嵌浏览器",
      description: "legacy builtin",
      version: "1.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "builtin",
      engineTypes: [],
      capabilities: ["embedded_browser"],
      tags: ["Ego Light"],
      priority: 220,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      settingsSchema: [],
    });
    const legacyConfig = JSON.stringify({
      mode: "attach_local",
      executablePath: "/Applications/ego lite.app/Contents/MacOS/ego lite",
      cliPath: "~/.local/bin/ego-browser",
      defaultUrl: "http://127.0.0.1:3900",
    });
    first.server.db
      .prepare(
        `UPDATE studio_plugins
         SET manifest_json = ?, source = 'builtin', installed = 1, enabled = 1, config_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(legacyManifest, legacyConfig, now, EGO_BROWSER_PLUGIN_ID);
    await first.server.close();
    cleanups.pop();

    const second = await startTestServer({ dataDir: sharedDataDir });
    const listRes = await fetch(`${second.httpBase}/api/plugins`, {
      headers: { Cookie: second.cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    const migrated = listJson.plugins.find(
      (p) => p.manifest.id === EGO_BROWSER_PLUGIN_ID,
    );
    expect(migrated).toBeDefined();
    expect(migrated?.manifest.source).toBe("local");
    expect(migrated?.config).not.toHaveProperty("mode");
    expect(migrated?.config).not.toHaveProperty("executablePath");
    expect(migrated?.config).not.toHaveProperty("cliPath");
    expect(migrated?.config.defaultUrl).toBe("http://127.0.0.1:3900");
  });
});
