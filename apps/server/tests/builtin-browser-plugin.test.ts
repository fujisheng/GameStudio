import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  BUILTIN_BROWSER_WS_PATH,
  StudioPluginManifestSchema,
  type BuiltinBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  ManagedChromiumRuntimeManager,
  buildChromeLaunchArgs,
  findChromeExecutable,
} from "../src/plugins/browser/runtime-manager.js";
import { loadBuiltinBrowserManifest } from "../src/plugins/browser/manifest.js";
import {
  assertAgentCdpMethodAllowed,
  normalizeCdpCookiesToStorageState,
  normalizeStorageStateCookiesForCdp,
  parseBrowserLocator,
} from "../src/plugins/browser/sdk-helpers.js";
import {
  SchedulingMcpGateway,
  appendPluginAgentPromptHints,
} from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-browser-v3-test-"): string {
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
  let cookies: Array<Record<string, unknown>> = [];
  const localStorageByOrigin = new Map<string, Array<{ name: string; value: string }>>();
  const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];

  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        id: number;
        method: string;
        params?: Record<string, unknown>;
        sessionId?: string;
      };
      cdpCalls.push({ method: msg.method, params: msg.params });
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
        case "Target.createBrowserContext": {
          targetSeq += 1;
          sendRes({ browserContextId: `ctx-${targetSeq}` });
          return;
        }
        case "Target.disposeBrowserContext":
          sendRes({});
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
                name: { value: "Isolated Browser Test Page" },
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
        case "Network.getAllCookies":
          sendRes({ cookies });
          return;
        case "Network.setCookies": {
          const incoming = Array.isArray(msg.params?.cookies)
            ? (msg.params.cookies as Array<Record<string, unknown>>)
            : [];
          cookies = [...cookies, ...incoming];
          sendRes({});
          return;
        }
        case "Network.clearBrowserCookies":
          cookies = [];
          sendRes({});
          return;
        case "Storage.clearDataForOrigin":
          sendRes({});
          return;
        case "Storage.clearCookies":
          if (msg.params?.browserContextId) {
            cookies = [];
          }
          sendRes({});
          return;
        case "Runtime.evaluate": {
          const expr = String(msg.params?.expression ?? "");
          const t = findTargetBySession(msg.sessionId);
          if (expr.includes("document.readyState")) {
            sendRes({ result: { type: "boolean", value: true } });
            return;
          }
          if (expr.includes("window.localStorage.length")) {
            let origin = "";
            try {
              origin = new URL(t?.url ?? "").origin;
            } catch {
              origin = "";
            }
            sendRes({
              result: {
                type: "object",
                value: localStorageByOrigin.get(origin) ?? [],
              },
            });
            return;
          }
          if (expr.includes("window.localStorage.setItem")) {
            const match = /const pairs = (\[[\s\S]*?\]);/.exec(expr);
            if (match && t?.url) {
              try {
                const origin = new URL(t.url).origin;
                const pairs = JSON.parse(match[1]!) as Array<{ name: string; value: string }>;
                localStorageByOrigin.set(origin, pairs);
              } catch {
                // ignore
              }
            }
            sendRes({ result: { type: "number", value: 1 } });
            return;
          }
          if (expr.includes("throw new Error")) {
            sendRes({
              result: { type: "undefined" },
              exceptionDetails: { text: "Boom eval error" },
            });
            return;
          }
          if (expr.includes("document.querySelector") || expr.includes("implicitRole") || expr.includes("getBoundingClientRect")) {
            if (expr.includes("#missing-el")) {
              sendRes({ result: { type: "object", value: null } });
            } else {
              sendRes({ result: { type: "object", value: { matched: true, x: 120, y: 210 } } });
            }
            return;
          }
          sendRes({
            result: {
              type: "string",
              value: `eval:${expr}`,
            },
          });
          return;
        }
        default:
          sendRes({});
      }
    });
  });

  cleanups.push(async () => {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  return { wsUrl, cdpCalls, setMockCookies: (next: Array<Record<string, unknown>>) => { cookies = next; }, getMockCookies: () => cookies };
}

async function startTestServer(options?: {
  dataDir?: string;
  pluginOptions?: Record<string, unknown>;
}) {
  const dataDir = options?.dataDir ?? createTempDir("gamestudio-browser-v3-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "browser-v3-test-hmac-secret-0123456789abcdef",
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

describe("内置浏览器 独立浏览器插件重构（不依赖本机安装 · 严格走插件系统）", () => {
  it("removes legacy host browser detector & cli bridge and loads local gs-plugin.json manifest", () => {
    const repoRoot = path.resolve(process.cwd());
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/builtin-browser/builtin-browser-detector.ts"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/builtin-browser/ego-cli-bridge.ts"),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(repoRoot, "apps/server/src/services/builtin-browser/builtin-browser-service.ts"),
      ),
    ).toBe(false);

    const manifestFile = path.join(repoRoot, "plugins/gs.browser/gs-plugin.json");
    expect(fs.existsSync(manifestFile)).toBe(true);
    const parsed = StudioPluginManifestSchema.parse(
      JSON.parse(fs.readFileSync(manifestFile, "utf8")),
    );
    const loaded = loadBuiltinBrowserManifest();
    expect(parsed).toEqual(loaded);
    expect(loaded.id).toBe(BUILTIN_BROWSER_PLUGIN_ID);
    expect(loaded.source).toBe("local");
    expect(loaded.defaultInstalled).toBe(true);
    expect(loaded.defaultEnabled).toBe(true);
    expect(loaded.removable).toBe(true);
    expect(loaded.contributes?.sidebarNav).toBe(false);
    expect(loaded.contributes?.rightDockPanel).toBe(true);
    expect(loaded.contributes?.rightDockUtility?.id).toBe("browser");
    expect(loaded.contributes?.rightDockUtility?.paneKind).toBe("browser");
    expect(loaded.contributes?.linkHandler?.schemes).toEqual(["http", "https"]);
    expect(loaded.contributes?.previewToolbarAction).toBe(true);
    expect(loaded.contributes?.managedRuntime).toBe(true);
    const keys = loaded.settingsSchema.map((f) => f.key);
    expect(keys).not.toContain("mode");
    expect(keys).not.toContain("executablePath");
    expect(keys).not.toContain("cliPath");
  });

  it("never probes host browsers, provisions full Chrome for Testing with Zip-Slip & fallback protection, and rejects legacy headless-shell manifests", async () => {
    const pluginDataDir = createTempDir("gs-isolated-runtime-");
    const manager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      platform: "darwin",
      arch: "arm64",
    });

    const initial = manager.inspect();
    expect(initial.ready).toBe(false);
    expect(initial.status).toBe("not_installed");
    expect(initial.engine).toBe("chrome");
    expect(initial.executablePath).toBeNull();
    expect(initial.managedDir.startsWith(pluginDataDir)).toBe(true);

    // 旧版 chrome-headless-shell 清单必须被视作未就绪，触发自动升级到完整版 Chrome
    fs.mkdirSync(manager.runtimeDir, { recursive: true });
    const legacyExe = path.join(manager.runtimeDir, "mac-arm64-159.0.0.1", "chrome-headless-shell");
    fs.mkdirSync(path.dirname(legacyExe), { recursive: true });
    fs.writeFileSync(legacyExe, "legacy", "utf8");
    fs.writeFileSync(
      manager.manifestPath,
      JSON.stringify({
        version: "159.0.0.1",
        platform: "mac-arm64",
        channel: "Stable",
        source: "official",
        executableRelPath: path.relative(manager.runtimeDir, legacyExe),
        installedAt: Date.now(),
      }),
      "utf8",
    );
    expect(manager.inspect().ready).toBe(false);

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
                  version: "159.0.8154.112",
                  downloads: {
                    chrome: [
                      {
                        platform: "mac-arm64",
                        url: "https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/mac-arm64/chrome-mac-arm64.zip",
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

    // npmmirror metadata 404 时应回退官方 metadata JSON，并仍优先从 npmmirror CDN 下载完整 Chrome zip
    const goodZip = buildStoredZipBuffer([
      {
        name: "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        content: "#!/bin/sh\necho mock-chrome\n",
      },
    ]);
    const requestedUrls: string[] = [];
    const goodManager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      platform: "darwin",
      arch: "arm64",
      fetchFn: async (url) => {
        const u = String(url);
        requestedUrls.push(u);
        if (u.includes("registry.npmmirror.com") && u.endsWith(".json")) {
          return new Response("not found", { status: 404 });
        }
        if (u.includes("googlechromelabs.github.io") && u.endsWith(".json")) {
          return new Response(
            JSON.stringify({
              channels: {
                Stable: {
                  version: "159.0.8154.112",
                  downloads: {
                    chrome: [
                      {
                        platform: "mac-arm64",
                        url: "https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/mac-arm64/chrome-mac-arm64.zip",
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
        const binDir = path.join(
          destDir,
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
        );
        fs.mkdirSync(binDir, { recursive: true });
        fs.writeFileSync(
          path.join(binDir, "Google Chrome for Testing"),
          "#!/bin/sh\necho isolated-full-chrome\n",
          { mode: 0o755 },
        );
      },
    });

    const provisioned = await goodManager.provision({ mirror: "npmmirror" });
    expect(provisioned.ready).toBe(true);
    expect(provisioned.status).toBe("ready");
    expect(provisioned.engine).toBe("chrome");
    expect(provisioned.version).toBe("159.0.8154.112");
    expect(provisioned.executablePath).toBeTruthy();
    expect(provisioned.executablePath!.includes("Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")).toBe(true);
    expect(provisioned.executablePath!.startsWith(provisioned.managedDir)).toBe(true);
    expect(provisioned.executablePath!.includes("/Applications/")).toBe(false);
    expect(requestedUrls.some((u) => u.startsWith("https://cdn.npmmirror.com/binaries/chrome-for-testing/"))).toBe(true);
    expect(findChromeExecutable(goodManager.runtimeDir, "darwin")).toBe(provisioned.executablePath);

    // 验证 headless 与 headed 启动参数与隔离 profile
    const headlessArgs = buildChromeLaunchArgs({
      mode: "headless",
      profileDir: "/data/profiles/default",
      cacheDir: "/data/cache",
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1, preset: "desktop" },
      initialUrl: "about:blank",
    });
    expect(headlessArgs).toContain("--headless=new");
    expect(headlessArgs).toContain("--remote-debugging-port=0");
    expect(headlessArgs).toContain("--remote-debugging-address=127.0.0.1");
    expect(headlessArgs).toContain("--user-data-dir=/data/profiles/default");
    expect(headlessArgs).toContain("--use-mock-keychain");
    expect(headlessArgs).toContain("--password-store=basic");
    expect(headlessArgs).not.toContain("--disable-extensions");
    expect(headlessArgs[headlessArgs.length - 1]).toBe("about:blank");

    const headedArgs = buildChromeLaunchArgs({
      mode: "headed",
      profileDir: "/data/profiles/default",
      cacheDir: "/data/cache",
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1, preset: "desktop" },
      initialUrl: "https://example.com",
    });
    expect(headedArgs).not.toContain("--headless=new");
    expect(headedArgs).toContain("--user-data-dir=/data/profiles/default");
    expect(headedArgs[headedArgs.length - 1]).toBe("https://example.com");

    // 验证 MIT SDK 定位符与 cookie 归一化辅助函数
    expect(parseBrowserLocator("@e3")).toEqual({ kind: "ref", ref: "@e3" });
    expect(parseBrowserLocator("role=button[name='登录']")).toEqual({
      kind: "role",
      role: "button",
      name: "登录",
    });
    expect(parseBrowserLocator("loc=text=开始游戏")).toEqual({
      kind: "text",
      text: "开始游戏",
    });
    expect(parseBrowserLocator("href=/login")).toEqual({ kind: "href", href: "/login" });
    expect(parseBrowserLocator("css=#submit")).toEqual({ kind: "css", selector: "#submit" });

    const normalizedCookies = normalizeCdpCookiesToStorageState([
      { name: "sid", value: "abc", domain: "example.com", path: "/", expires: -1, httpOnly: true, sameSite: "Lax" },
    ]);
    expect(normalizedCookies[0]?.expires).toBeUndefined();
    expect(normalizeStorageStateCookiesForCdp(normalizedCookies)[0]?.name).toBe("sid");
    expect(() => assertAgentCdpMethodAllowed("Network.clearBrowserCookies")).toThrow(/禁止/);
    expect(() => assertAgentCdpMethodAllowed("Target.getTargets")).toThrow(/禁止/);
    expect(() => assertAgentCdpMethodAllowed("Target.createTarget", { url: "https://example.com" })).toThrow(/禁止/);
    expect(() => assertAgentCdpMethodAllowed("Target.setDiscoverTargets", { discover: true })).toThrow(/禁止/);
    expect(() => assertAgentCdpMethodAllowed("Target.createBrowserContext")).toThrow(/禁止/);
    expect(() => assertAgentCdpMethodAllowed("Storage.clearCookies", {})).toThrow(/browserContextId/);
    expect(() => assertAgentCdpMethodAllowed("Storage.clearCookies", { browserContextId: "ctx-1" })).not.toThrow();
    expect(() => assertAgentCdpMethodAllowed("Storage.clearDataForOrigin", { origin: "https://example.com" })).not.toThrow();
  });

  it("cleans up legacy chrome-headless-shell and superseded Chrome directories after successful upgrade", async () => {
    const pluginDataDir = createTempDir("gs-runtime-cleanup-");
    const goodZip = buildStoredZipBuffer([
      {
        name: "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        content: "#!/bin/sh\necho mock-chrome\n",
      },
    ]);
    const manager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      platform: "darwin",
      arch: "arm64",
      fetchFn: async (url) => {
        if (String(url).endsWith(".json")) {
          return new Response(
            JSON.stringify({
              channels: {
                Stable: {
                  version: "159.0.8154.112",
                  downloads: {
                    chrome: [
                      {
                        platform: "mac-arm64",
                        url: "https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/mac-arm64/chrome-mac-arm64.zip",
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
        const binDir = path.join(
          destDir,
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
        );
        fs.mkdirSync(binDir, { recursive: true });
        fs.writeFileSync(
          path.join(binDir, "Google Chrome for Testing"),
          "#!/bin/sh\necho isolated-full-chrome\n",
          { mode: 0o755 },
        );
      },
    });

    const legacyDir = path.join(manager.runtimeDir, "mac-arm64-159.0.8154.112");
    const staleChromeDir = path.join(manager.runtimeDir, "chrome-mac-arm64-158.0.0.1");
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.mkdirSync(staleChromeDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "chrome-headless-shell"), "legacy", "utf8");
    fs.writeFileSync(path.join(staleChromeDir, "placeholder"), "stale", "utf8");
    fs.writeFileSync(
      manager.manifestPath,
      JSON.stringify({
        version: "159.0.8154.112",
        platform: "mac-arm64",
        channel: "Stable",
        source: "official",
        executableRelPath: "mac-arm64-159.0.8154.112/chrome-headless-shell",
        installedAt: 1797745178220,
      }),
      "utf8",
    );

    const before = manager.inspect();
    expect(before.ready).toBe(false);
    expect(before.status).toBe("not_installed");

    const provisioned = await manager.provision({ mirror: "npmmirror" });
    expect(provisioned.ready).toBe(true);
    expect(provisioned.engine).toBe("chrome");
    expect(fs.existsSync(path.join(manager.runtimeDir, "chrome-mac-arm64-159.0.8154.112"))).toBe(true);
    expect(fs.existsSync(manager.manifestPath)).toBe(true);
    expect(fs.existsSync(legacyDir)).toBe(false);
    expect(fs.existsSync(staleChromeDir)).toBe(false);
  });

  it("defaults to installed+enabled local plugin, auto-launches, switches login window mode, supports storageState roundtrip, blocks destructive Agent CDP & removes browser MCP", async () => {
    const mockCdp = await startMockCdpServer();
    let launchCalls = 0;
    let stopCalls = 0;
    const launchedModes: string[] = [];
    const exitCallbacks: Array<() => void> = [];

    const { server, dataDir, httpBase, cookie } = await startTestServer({
      pluginOptions: {
        [BUILTIN_BROWSER_PLUGIN_ID]: {
          launchRuntime: async (opts: {
            mode?: "headless" | "headed";
            onExit?: () => void;
          }) => {
            launchCalls += 1;
            const mode = opts.mode ?? "headless";
            launchedModes.push(mode);
            if (opts.onExit) exitCallbacks.push(opts.onExit);
            return {
              wsUrl: mockCdp.wsUrl,
              instanceId: `iso-${launchCalls}`,
              mode,
              stop: async () => {
                stopCalls += 1;
              },
            };
          },
          inspectRuntimeOverride: () => ({
            status: "ready",
            ready: true,
            engine: "chrome",
            managedDir: path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID, "runtime"),
            executablePath: path.join(
              dataDir,
              "plugins",
              BUILTIN_BROWSER_PLUGIN_ID,
              "runtime",
              "chrome-mac-arm64-159.0.8154.112",
              "Google Chrome for Testing.app",
              "Contents",
              "MacOS",
              "Google Chrome for Testing",
            ),
            version: "159.0.8154.112",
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

    // 1. 全新数据库默认已安装且已启用（开箱即用，且仍为 source: "local", removable: true）
    const listRes = await fetch(`${httpBase}/api/plugins`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    const rec = listJson.plugins.find((p) => p.manifest.id === BUILTIN_BROWSER_PLUGIN_ID);
    expect(rec).toBeDefined();
    expect(rec?.manifest.source).toBe("local");
    expect(rec?.manifest.removable).toBe(true);
    expect(rec?.installed).toBe(true);
    expect(rec?.enabled).toBe(true);
    expect(rec?.status).toBe("active");

    const mcpGateway = server.ctx.schedulingOrchestrator.mcpGateway as SchedulingMcpGateway;
    for (const role of ["worker", "integrator", "explorer", "coordinator", "global_coordinator"] as const) {
      expect(
        mcpGateway
          .listAvailablePluginMcpServersForRole(role)
          .some((s) => s.pluginId === BUILTIN_BROWSER_PLUGIN_ID),
      ).toBe(false);
    }
    expect(
      mcpGateway
        .listAvailableAgentCliForRole("worker")
        .some((s) => s.pluginId === BUILTIN_BROWSER_PLUGIN_ID),
    ).toBe(true);
    expect(
      mcpGateway
        .listAvailableAgentCliForRole("integrator")
        .some((s) => s.pluginId === BUILTIN_BROWSER_PLUGIN_ID),
    ).toBe(true);
    expect(mcpGateway.listAvailableAgentCliForRole("explorer")).toHaveLength(0);
    expect(mcpGateway.listAvailableAgentCliForRole("coordinator")).toHaveLength(0);
    expect(mcpGateway.listAvailableAgentCliForRole("global_coordinator")).toHaveLength(0);

    // 2. 无需先调用 /launch，直接 /navigate 自动拉起独立完整版 Chrome
    const autoNavRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/navigate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ url: "https://example.com" }),
    });
    expect(autoNavRes.status).toBe(200);
    const launched = (await autoNavRes.json()) as BuiltinBrowserStatusResponse;
    expect(launched.running).toBe(true);
    expect(launched.mode).toBe("headless");
    expect(launched.instanceId).toBe("iso-1");
    expect(launched.profileDir.startsWith(path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID))).toBe(true);

    // 3. 连接 WS 接收 Screencast frame（确认 everyNthFrame: 2 节流）
    const wsUrl = `${httpBase.replace("http://", "ws://")}${BUILTIN_BROWSER_WS_PATH}`;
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
    const screencastCall = mockCdp.cdpCalls.find((c) => c.method === "Page.startScreencast");
    expect(screencastCall?.params?.everyNthFrame).toBe(2);

    // 4. 切换可见登录窗口 -> 手动关闭后自动切回后台 headless -> 显式切回后台
    const openLoginRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/login-window/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ url: "https://login.example.com" }),
    });
    expect(openLoginRes.status).toBe(200);
    const headedStatus = (await openLoginRes.json()) as BuiltinBrowserStatusResponse;
    expect(headedStatus.mode).toBe("headed");
    expect(launchedModes).toContain("headed");

    // 模拟用户关闭可见登录窗口触发 onExit -> 自动恢复后台 headless
    const countBeforeExit = launchCalls;
    exitCallbacks[exitCallbacks.length - 1]?.();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(launchCalls).toBeGreaterThan(countBeforeExit);
    expect(launchedModes[launchedModes.length - 1]).toBe("headless");

    const closeLoginRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/login-window/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(closeLoginRes.status).toBe(200);
    expect(((await closeLoginRes.json()) as BuiltinBrowserStatusResponse).mode).toBe("headless");

    // 5. storageState.json 导入/导出往返（含无效载荷 400）
    const badImportRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/storage/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ storageState: { cookies: "not-an-array" } }),
    });
    expect(badImportRes.status).toBe(400);
    await badImportRes.text();

    const importRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/storage/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        storageState: {
          cookies: [{ name: "gs_tok", value: "xyz123", domain: "example.com", path: "/" }],
          origins: [
            {
              origin: "https://example.com",
              localStorage: [{ name: "theme", value: "dark" }],
            },
          ],
        },
      }),
    });
    expect(importRes.status).toBe(200);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      importedCookies: number;
      importedOrigins: number;
    };
    expect(importJson.ok).toBe(true);
    expect(importJson.importedCookies).toBe(1);
    expect(importJson.importedOrigins).toBe(1);

    const exportRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/storage/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as {
      ok: boolean;
      cookieCount: number;
      warning: string;
      storageState: { cookies: Array<{ name: string; value: string }> };
    };
    expect(exportJson.ok).toBe(true);
    expect(exportJson.cookieCount).toBe(1);
    expect(exportJson.storageState.cookies[0]?.name).toBe("gs_tok");
    expect(exportJson.warning.length).toBeGreaterThan(5);

    // 6. 语义快照与截图
    const snapRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as { nodes: Array<{ ref: string; name: string }> };
    expect(snap.nodes.some((n) => n.name === "开始游戏")).toBe(true);

    const shotRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/screenshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(shotRes.status).toBe(200);
    const shot = (await shotRes.json()) as { savedPath: string | null };
    expect(shot.savedPath).toBeTruthy();
    expect(shot.savedPath!.startsWith(path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID))).toBe(true);

    // 7. Agent RPC 安全守卫验证 & 确认浏览器 MCP 已彻底移除（404）
    if (mcpGateway.getPort() === null) {
      await mcpGateway.start();
    }
    const workerToken = mcpGateway.issueToken({ role: "worker", projectId: "p1" });
    const coordToken = mcpGateway.issueToken({ role: "coordinator", projectId: "p1" });
    const explorerToken = mcpGateway.issueToken({ role: "explorer", projectId: "p1" });

    const removedHttpMcp = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(removedHttpMcp.status).toBe(404);
    const removedGwMcp = await fetch(mcpGateway.getPluginMcpUrl(BUILTIN_BROWSER_PLUGIN_ID, workerToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(removedGwMcp.status).toBe(404);

    const agentEndpoint = mcpGateway.getAgentCliEndpoint("browser");
    for (const deniedTok of [coordToken, explorerToken]) {
      const deniedAttempt = await fetch(agentEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${deniedTok}` },
        body: JSON.stringify({ op: "status" }),
      });
      expect(deniedAttempt.status).toBe(403);
      await deniedAttempt.text();
    }

    const workerStatusRes = await fetch(agentEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${workerToken}` },
      body: JSON.stringify({ op: "status" }),
    });
    expect(workerStatusRes.status).toBe(200);
    const workerStatusJson = (await workerStatusRes.json()) as { ok: boolean; data: Record<string, unknown> };
    expect(workerStatusJson.ok).toBe(true);
    expect("mcp" in workerStatusJson.data).toBe(false);

    for (const blockedMethod of [
      "Network.clearBrowserCookies",
      "Network.clearBrowserCache",
      "Network.getAllCookies",
      "Storage.clearCookies",
      "Browser.close",
    ]) {
      const blockedRes = await fetch(agentEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${workerToken}` },
        body: JSON.stringify({ op: "page.cdp", params: { method: blockedMethod } }),
      });
      expect(blockedRes.status).toBe(403);
      const blockedJson = (await blockedRes.json()) as { ok: boolean; error?: { code: string } };
      expect(blockedJson.ok).toBe(false);
      expect(blockedJson.error?.code).toBe("AGENT_CDP_METHOD_BLOCKED");
    }

    // 8. 禁用插件：仅停止插件自有实例、关闭活跃 WS、HTTP/WS/MCP 一律 403；重新启用后立即恢复
    const prevStops = stopCalls;
    const disableRes = await fetch(`${httpBase}/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableRes.status).toBe(200);
    await disableRes.text();
    expect(stopCalls).toBe(prevStops + 1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(ws.readyState).toBe(WebSocket.CLOSED);

    const afterDisable = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/navigate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ url: "https://example.com" }),
    });
    expect(afterDisable.status).toBe(403);
    await afterDisable.text();

    const wsBlockedCode = await new Promise<number>((resolve) => {
      const probeWs = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
      probeWs.on("error", () => {});
      probeWs.once("unexpected-response", (_req, res) => {
        resolve(res.statusCode ?? 0);
        probeWs.terminate();
      });
      probeWs.once("open", () => {
        probeWs.close();
        resolve(200);
      });
    });
    expect(wsBlockedCode).toBe(403);

    const reEnableRes = await fetch(`${httpBase}/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ enabled: true }),
    });
    expect(reEnableRes.status).toBe(200);
    await reEnableRes.text();

    const afterReEnable = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/status`, {
      headers: { Cookie: cookie },
    });
    expect(((await afterReEnable.json()) as BuiltinBrowserStatusResponse).pluginEnabled).toBe(true);

    // 9. 重置独立 Profile：清空标记文件
    const markerFile = path.join(launched.profileDir, "cookie-marker.txt");
    fs.mkdirSync(launched.profileDir, { recursive: true });
    fs.writeFileSync(markerFile, "session-data", "utf8");
    const resetRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/profile/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(resetRes.status).toBe(200);
    expect(fs.existsSync(markerFile)).toBe(false);
  });

  it("upgrades untouched v2.0 defaultInstalled:false rows to installed+enabled while preserving user-disabled choices", async () => {
    const sharedDataDir = createTempDir("gamestudio-browser-v31-upgrade-");
    const first = await startTestServer({ dataDir: sharedDataDir });
    const ts = Date.now() - 5000;
    const v20Manifest = JSON.stringify({
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "v2.0",
      version: "2.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["embedded_browser"],
      tags: [],
      priority: 220,
      defaultInstalled: false,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      settingsSchema: [],
    });
    // 场景 A：从未被用户修改过的 v2.0 默认记录 -> 升级为已安装且启用
    first.server.db
      .prepare(
        `UPDATE studio_plugins
         SET manifest_json = ?, source = 'local', installed = 0, enabled = 0, installed_at = NULL, created_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(v20Manifest, ts, ts, BUILTIN_BROWSER_PLUGIN_ID);
    await first.server.close();
    cleanups.pop();

    const second = await startTestServer({ dataDir: sharedDataDir });
    const upgradedList = (await (
      await fetch(`${second.httpBase}/api/plugins`, {
        headers: { Cookie: second.cookie },
      })
    ).json()) as { plugins: StudioPluginRecord[] };
    const upgraded = upgradedList.plugins.find((p) => p.manifest.id === BUILTIN_BROWSER_PLUGIN_ID);
    expect(upgraded?.installed).toBe(true);
    expect(upgraded?.enabled).toBe(true);

    // 场景 B：用户明确禁用过 -> 重启后必须尊重用户选择保持禁用
    await fetch(`${second.httpBase}/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: second.cookie },
      body: JSON.stringify({ enabled: false }),
    });
    await second.server.close();
    cleanups.pop();

    const third = await startTestServer({ dataDir: sharedDataDir });
    const preservedList = (await (
      await fetch(`${third.httpBase}/api/plugins`, {
        headers: { Cookie: third.cookie },
      })
    ).json()) as { plugins: StudioPluginRecord[] };
    const preserved = preservedList.plugins.find((p) => p.manifest.id === BUILTIN_BROWSER_PLUGIN_ID);
    expect(preserved?.installed).toBe(true);
    expect(preserved?.enabled).toBe(false);
  });

  it("migrates legacy builtin builtin-browser record to local source and sanitizes deprecated host browser config keys", async () => {
    const sharedDataDir = createTempDir("gamestudio-browser-v3-migrate-");
    const first = await startTestServer({ dataDir: sharedDataDir });
    const now = Date.now();
    const legacyManifest = JSON.stringify({
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "legacy builtin",
      version: "1.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "builtin",
      engineTypes: [],
      capabilities: ["embedded_browser"],
      tags: ["内置浏览器"],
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
      cliPath: "~/.local/bin/builtin-browser",
      defaultUrl: "http://127.0.0.1:3900",
    });
    first.server.db
      .prepare(
        `UPDATE studio_plugins
         SET manifest_json = ?, source = 'builtin', installed = 1, enabled = 1, config_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(legacyManifest, legacyConfig, now, BUILTIN_BROWSER_PLUGIN_ID);
    await first.server.close();
    cleanups.pop();

    const second = await startTestServer({ dataDir: sharedDataDir });
    const listRes = await fetch(`${second.httpBase}/api/plugins`, {
      headers: { Cookie: second.cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    const migrated = listJson.plugins.find(
      (p) => p.manifest.id === BUILTIN_BROWSER_PLUGIN_ID,
    );
    expect(migrated).toBeDefined();
    expect(migrated?.manifest.source).toBe("local");
    expect(migrated?.config).not.toHaveProperty("mode");
    expect(migrated?.config).not.toHaveProperty("executablePath");
    expect(migrated?.config).not.toHaveProperty("cliPath");
    expect(migrated?.config.defaultUrl).toBe("http://127.0.0.1:3900");
  });

  it("isolates User Space from AI background Spaces, supports handoff/takeover/handback, eventsOnly WS, run_steps, deny-list, and role prompt hints", async () => {
    const mockCdp = await startMockCdpServer();
    const { httpBase, cookie, server } = await startTestServer({
      pluginOptions: {
        [BUILTIN_BROWSER_PLUGIN_ID]: {
          inspectRuntimeOverride: () => ({
            status: "ready",
            ready: true,
            engine: "chrome",
            managedDir: "/mock/runtime",
            executablePath: "/mock/runtime/chrome",
            version: "159.0.8154.112",
            platform: "mac-arm64",
            channel: "Stable",
            source: "mock",
            progressPercent: 100,
            downloadedBytes: 1024,
            totalBytes: 1024,
            error: null,
            isolationNote: "mock isolated",
          }),
          launchRuntime: async () => ({
            instanceId: "iso-space-test",
            pid: 99999,
            wsUrl: mockCdp.wsUrl,
            profileDir: "/mock/profile",
            stop: async () => {},
          }),
        },
      },
    });
    const mcpGateway = server.schedulingOrchestrator.mcpGateway as SchedulingMcpGateway;
    if (mcpGateway.getPort() === null) {
      await mcpGateway.start();
    }

    // 1. Prompt hint discoverability: ONLY worker/integrator get CLI hint idempotently; explorer/coordinators never do
    for (const role of ["worker", "integrator"] as const) {
      const cliProviders = mcpGateway.listAvailableAgentCliForRole(role);
      const browserEntry = cliProviders.find((s) => s.pluginId === BUILTIN_BROWSER_PLUGIN_ID);
      expect(browserEntry).toBeDefined();
      const hint = browserEntry?.getPromptHint?.(role) ?? "";
      expect(hint).toContain("gs-browser run");
      expect(hint).toContain("handOff");
      const once = appendPluginAgentPromptHints("BASE", role, [hint]);
      const twice = appendPluginAgentPromptHints(once, role, [hint]);
      expect(once).toContain("gs-browser");
      expect(twice).toBe(once);
    }
    for (const blockedRole of ["explorer", "coordinator", "global_coordinator"] as const) {
      expect(mcpGateway.listAvailableAgentCliForRole(blockedRole)).toEqual([]);
      const untouched = appendPluginAgentPromptHints("BLOCKED_BASE", blockedRole, [
        "should never leak",
      ]);
      expect(untouched).toBe("BLOCKED_BASE");
    }

    // 2. 用户打开我的空间页面 A
    const userNav = (await (
      await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/navigate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ url: "https://user-page-a.example.com" }),
      })
    ).json()) as BuiltinBrowserStatusResponse;
    expect(userNav.watchedSpaceId).toBe(BUILTIN_BROWSER_USER_SPACE_ID);
    const userTabA = userNav.activeTabId!;
    expect(userTabA).toBeTruthy();

    // 3. 连接 eventsOnly=1 WS，验证不会启动 CDP Page.startScreencast
    const eventsWsUrl = `${httpBase.replace("http://", "ws://")}${BUILTIN_BROWSER_WS_PATH}?eventsOnly=1`;
    const eventsReceived: Array<Record<string, unknown>> = [];
    const eventsWs = new WebSocket(eventsWsUrl, { headers: { Cookie: cookie } });
    await new Promise<void>((resolve, reject) => {
      eventsWs.once("open", () => resolve());
      eventsWs.once("error", reject);
    });
    eventsWs.on("message", (raw) => {
      eventsReceived.push(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(mockCdp.cdpCalls.some((c) => c.method === "Page.startScreencast")).toBe(false);

    // 4. 连接真实画面 viewer WS，验证 screencast 绑定到用户标签页 A
    const viewerWsUrl = `${httpBase.replace("http://", "ws://")}${BUILTIN_BROWSER_WS_PATH}`;
    const viewerErrors: Array<{ code?: string; message?: string }> = [];
    const viewerWs = new WebSocket(viewerWsUrl, { headers: { Cookie: cookie } });
    await new Promise<void>((resolve, reject) => {
      viewerWs.once("open", () => resolve());
      viewerWs.once("error", reject);
    });
    viewerWs.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8")) as {
        type: string;
        code?: string;
        message?: string;
      };
      if (msg.type === "error") viewerErrors.push(msg);
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(mockCdp.cdpCalls.some((c) => c.method === "Page.startScreencast")).toBe(true);

    // 5. Worker 1 / Worker 2 Agent RPC 自动创建与隔离各自后台空间，绝不修改用户空间
    const worker1Token = mcpGateway.issueToken({
      role: "worker",
      projectId: "proj-1",
      ticketId: "ticket-1",
      assignmentId: "asg-1",
    });
    const worker2Token = mcpGateway.issueToken({
      role: "worker",
      projectId: "proj-1",
      ticketId: "ticket-2",
      assignmentId: "asg-2",
    });
    const agentEndpoint = mcpGateway.getAgentCliEndpoint("browser");
    const callRpc = async (token: string, op: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(agentEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ op, params }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: Record<string, unknown>;
        error?: { code: string; message: string };
      };
      return {
        isError: !json.ok || res.status >= 400,
        text: json.error?.message ?? "",
        data: json.ok ? (json.data ?? null) : null,
      };
    };

    const nav1 = await callRpc(worker1Token, "page.goto", {
      url: "https://agent-1.example.com",
    });
    expect(nav1.isError).toBe(false);
    const space1Id = String(nav1.data?.spaceId);
    expect(space1Id).not.toBe(BUILTIN_BROWSER_USER_SPACE_ID);

    // 同一 worker 再次调用复用同一空间
    const nav1Again = await callRpc(worker1Token, "page.goto", {
      url: "https://agent-1-b.example.com",
    });
    expect(nav1Again.data?.spaceId).toBe(space1Id);

    // Worker 2 自动分配独立空间
    const nav2 = await callRpc(worker2Token, "page.goto", {
      url: "https://agent-2.example.com",
    });
    const space2Id = String(nav2.data?.spaceId);
    expect(space2Id).not.toBe(space1Id);
    expect(space2Id).not.toBe(BUILTIN_BROWSER_USER_SPACE_ID);

    // 验证 User Space 完全不受影响
    const statusAfterAgent = (await (
      await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/status`, {
        headers: { Cookie: cookie },
      })
    ).json()) as BuiltinBrowserStatusResponse;
    expect(statusAfterAgent.watchedSpaceId).toBe(BUILTIN_BROWSER_USER_SPACE_ID);
    expect(statusAfterAgent.activeTabId).toBe(userTabA);
    expect(statusAfterAgent.tabs.map((t) => t.id)).toEqual([userTabA]);
    expect(statusAfterAgent.spaces?.some((s) => s.id === space1Id)).toBe(true);
    expect(statusAfterAgent.spaces?.some((s) => s.id === space2Id)).toBe(true);

    // 6. 保护用户空间 + 强化 Agent CDP deny-list + 隔离 BrowserContext
    const forbidNavUser = await callRpc(worker1Token, "page.goto", {
      url: "https://evil.example.com",
      spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
    });
    expect(forbidNavUser.isError).toBe(true);

    const forbidCloseUserTab = await callRpc(worker1Token, "pages.close", {
      tabId: userTabA,
    });
    expect(forbidCloseUserTab.isError).toBe(true);

    const forbidFinishUser = await callRpc(worker1Token, "spaces.finish", {
      spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
    });
    expect(forbidFinishUser.isError).toBe(true);

    for (const blocked of [
      "Target.closeTarget",
      "Target.activateTarget",
      "Target.disposeBrowserContext",
      "Target.attachToTarget",
      "Page.startScreencast",
      "Page.stopScreencast",
      "Network.getCookies",
      "Storage.getCookies",
    ]) {
      const blockedRes = await callRpc(worker1Token, "page.cdp", {
        method: blocked,
      });
      expect(blockedRes.isError).toBe(true);
    }

    const isoSpace = await callRpc(worker1Token, "spaces.open", {
      name: "IsolatedTemp",
      url: "https://isolated.example.com",
      isolated: true,
      createNew: true,
    });
    expect(isoSpace.isError).toBe(false);
    const isoSpaceId = String(isoSpace.data?.spaceId);
    expect(mockCdp.cdpCalls.some((c) => c.method === "Target.createBrowserContext")).toBe(true);

    // 7. 用户 HTTP run-steps 批处理接口保持可用
    const batchOkRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/run-steps`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
        steps: [
          { action: "goto", url: "https://batch.example.com" },
          { action: "waitForSelector", selector: "#start-btn", timeoutMs: 1000 },
          { action: "fill", target: "#name-input", value: "Alice" },
          { action: "click", target: "#start-btn" },
          { action: "evaluate", expression: "document.title" },
          { action: "snapshot", scope: "interactive_only" },
          { action: "screenshot" },
        ],
      }),
    });
    const batchOk = (await batchOkRes.json()) as { ok: boolean; completedSteps: number };
    expect(batchOk.ok).toBe(true);
    expect(batchOk.completedSteps).toBe(7);

    const batchPartialRes = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/run-steps`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
        stopOnError: true,
        steps: [
          { action: "evaluate", expression: "throw new Error('boom')" },
          { action: "click", target: "#start-btn" },
        ],
      }),
    });
    const batchPartial = (await batchPartialRes.json()) as {
      ok: boolean;
      stoppedEarly: boolean;
      completedSteps: number;
    };
    expect(batchPartial.ok).toBe(false);
    expect(batchPartial.stoppedEarly).toBe(true);
    expect(batchPartial.completedSteps).toBe(1);

    // 8. Handoff -> 只读观摩输入拦截 -> Takeover 解锁输入 -> Handback 恢复 AI
    const handoffRes = await callRpc(worker1Token, "spaces.handoff", {
      spaceId: space1Id,
      reason: "需要人工完成验证码验证",
    });
    expect(handoffRes.isError).toBe(false);
    expect(handoffRes.data?.ownership).toBe("agentDelegatedToUser");
    expect(handoffRes.data?.status).toBe("handoff_pending");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(eventsReceived.some((e) => e.type === "space_handoff")).toBe(true);
    expect(eventsReceived.some((e) => e.type === "frame")).toBe(false);

    // AI 在已移交状态下写入被拦截，但列表仍可用
    const blockedWriteWhileDelegated = await callRpc(worker1Token, "page.goto", {
      spaceId: space1Id,
      url: "https://blocked.example.com",
    });
    expect(blockedWriteWhileDelegated.isError).toBe(true);
    expect(blockedWriteWhileDelegated.text).toContain("交回 AI");
    const listWhileDelegated = await callRpc(worker1Token, "spaces.list");
    expect(listWhileDelegated.isError).toBe(false);

    // 用户观摩 space1（未点击接管前输入被拦截）
    await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/spaces/${space1Id}/watch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const prevMouseCalls = mockCdp.cdpCalls.filter(
      (c) => c.method === "Input.dispatchMouseEvent",
    ).length;
    viewerWs.send(
      JSON.stringify({
        type: "mouse",
        eventType: "mousePressed",
        x: 100,
        y: 120,
        button: "left",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(viewerErrors.some((e) => e.code === "SPACE_READ_ONLY")).toBe(true);
    expect(
      mockCdp.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent").length,
    ).toBe(prevMouseCalls);

    // 用户接管 -> 输入放行
    const takeOverJson = (await (
      await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/spaces/${space1Id}/takeover`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      })
    ).json()) as BuiltinBrowserStatusResponse;
    expect(takeOverJson.pendingHandoffCount).toBe(0);
    viewerWs.send(
      JSON.stringify({
        type: "mouse",
        eventType: "mousePressed",
        x: 100,
        y: 120,
        button: "left",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(
      mockCdp.cdpCalls.filter((c) => c.method === "Input.dispatchMouseEvent").length,
    ).toBeGreaterThan(prevMouseCalls);

    // 用户交回 AI -> AI 恢复写入
    await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/spaces/${space1Id}/handback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const resumeNav = await callRpc(worker1Token, "page.goto", {
      spaceId: space1Id,
      url: "https://resumed.example.com",
    });
    expect(resumeNav.isError).toBe(false);

    // 9. Finish 关闭 AI 空间与隔离 BrowserContext，用户标签页 A 完好无损
    const finishIso = await callRpc(worker1Token, "spaces.finish", {
      spaceId: isoSpaceId,
    });
    expect(finishIso.isError).toBe(false);
    expect(mockCdp.cdpCalls.some((c) => c.method === "Target.disposeBrowserContext")).toBe(true);

    const finish1 = await callRpc(worker1Token, "spaces.finish", {
      spaceId: space1Id,
    });
    expect(finish1.isError).toBe(false);
    const statusFinal = (await (
      await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/status`, {
        headers: { Cookie: cookie },
      })
    ).json()) as BuiltinBrowserStatusResponse;
    expect(statusFinal.watchedSpaceId).toBe(BUILTIN_BROWSER_USER_SPACE_ID);
    expect(statusFinal.activeTabId).toBe(userTabA);
    expect(statusFinal.tabs.some((t) => t.id === userTabA)).toBe(true);

    eventsWs.close();
    viewerWs.close();
  });
});
