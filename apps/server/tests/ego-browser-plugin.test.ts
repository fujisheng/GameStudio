import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  EGO_BROWSER_PLUGIN_ID,
  type EgoBrowserStatusResponse,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { detectEgoBrowserInstallation } from "../src/services/ego-browser/ego-browser-detector.js";
import { EgoBrowserService } from "../src/services/ego-browser/ego-browser-service.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-ego-browser-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

/** 启动本地确定性 Mock CDP Server，用于零外部依赖测试内核协议、Screencast 与交互闭环 */
async function startMockCdpServer() {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const addr = wss.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const wsUrl = `ws://127.0.0.1:${port}/devtools/browser/mock-ego`;

  const receivedCommands: Array<{
    method: string;
    params?: Record<string, unknown>;
    sessionId?: string;
  }> = [];
  const targets = new Map<
    string,
    { targetId: string; url: string; title: string; sessionId: string }
  >();
  let targetSeq = 1;
  const firstTargetId = "target-1";
  targets.set(firstTargetId, {
    targetId: firstTargetId,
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
      receivedCommands.push({
        method: msg.method,
        params: msg.params,
        sessionId: msg.sessionId,
      });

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
        case "Target.getTargets": {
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
        }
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
        case "Target.closeTarget": {
          const tid = String(msg.params?.targetId ?? "");
          targets.delete(tid);
          sendRes({ success: true });
          return;
        }
        case "Target.attachToTarget": {
          const tid = String(msg.params?.targetId ?? "");
          const t = targets.get(tid);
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
          // 推送一帧最小合法 Base64 JPEG/PNG 占位帧
          ws.send(
            JSON.stringify({
              method: "Page.screencastFrame",
              sessionId: t?.sessionId ?? "sess-1",
              params: {
                data: Buffer.from("mock-frame-bytes").toString("base64"),
                metadata: {
                  deviceWidth: 1280,
                  deviceHeight: 800,
                  timestamp: Date.now() / 1000,
                },
                sessionId: 42,
              },
            }),
          );
          return;
        }
        case "Page.captureScreenshot": {
          sendRes({
            data: Buffer.from("mock-screenshot-png").toString("base64"),
          });
          return;
        }
        case "Accessibility.getFullAXTree": {
          sendRes({
            nodes: [
              {
                nodeId: "1",
                role: { value: "RootWebArea" },
                name: { value: "Mock Game Page" },
              },
              {
                nodeId: "2",
                role: { value: "button" },
                name: { value: "Start Game" },
                backendDOMNodeId: 101,
              },
              {
                nodeId: "3",
                role: { value: "textbox" },
                name: { value: "Player Name" },
                value: { value: "" },
                backendDOMNodeId: 102,
              },
            ],
          });
          return;
        }
        case "DOM.getBoxModel": {
          sendRes({
            model: {
              content: [100, 200, 220, 200, 220, 240, 100, 240],
            },
          });
          return;
        }
        case "DOM.focus": {
          sendRes({});
          return;
        }
        case "Runtime.evaluate": {
          const expr = String(msg.params?.expression ?? "");
          if (expr.includes("document.title")) {
            const t = findTargetBySession(msg.sessionId);
            sendRes({ result: { type: "string", value: t?.title ?? "Mock" } });
            return;
          }
          sendRes({ result: { type: "string", value: `eval:${expr}` } });
          return;
        }
        default: {
          sendRes({});
        }
      }
    });
  });

  cleanups.push(async () => {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });

  return { wsUrl, receivedCommands };
}

async function startTestServer() {
  const dataDir = createTempDir("gamestudio-ego-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "ego-plugin-test-hmac-secret-0123456789abcdef",
    STUDIO_DISCOVERY_ENABLED: "false",
  });
  const server = await buildServer(config);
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

describe("Ego Light Embedded Browser Plugin (TDD)", () => {
  it("detects installed Ego Lite binary and CLI overrides deterministically", () => {
    const tmp = createTempDir("ego-detect-");
    const fakeBin = path.join(tmp, "ego lite");
    const fakeCli = path.join(tmp, "ego-browser");
    fs.writeFileSync(fakeBin, "#!/bin/sh\n");
    fs.writeFileSync(fakeCli, "#!/bin/sh\n");

    const detected = detectEgoBrowserInstallation({
      executablePathOverride: fakeBin,
      cliPathOverride: fakeCli,
      runCommand: () => "ego-browser 0.6.5.30\n  chromium 158.0.8127.89\n",
      isDesktopRunning: () => true,
    });

    expect(detected.installed).toBe(true);
    expect(detected.kernelKind).toBe("ego_lite");
    expect(detected.executablePath).toBe(fakeBin);
    expect(detected.cliPath).toBe(fakeCli);
    expect(detected.version).toBe("0.6.5.30");
    expect(detected.chromiumVersion).toBe("158.0.8127.89");
    expect(detected.localDesktopRunning).toBe(true);
  });

  it("recovers cleanly without deadlock when headless kernel initially reports 0 targets", async () => {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
    const port = (wss.address() as { port: number }).port;
    const wsUrl = `ws://127.0.0.1:${port}/devtools/browser/empty-start`;
    let createdCount = 0;

    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as { id: number; method: string };
        if (msg.method === "Target.getTargets") {
          ws.send(JSON.stringify({ id: msg.id, result: { targetInfos: [] } }));
        } else if (msg.method === "Target.createTarget") {
          createdCount += 1;
          ws.send(JSON.stringify({ id: msg.id, result: { targetId: `created-${createdCount}` } }));
        } else if (msg.method === "Target.attachToTarget") {
          ws.send(JSON.stringify({ id: msg.id, result: { sessionId: `sid-${createdCount}` } }));
        } else {
          ws.send(JSON.stringify({ id: msg.id, result: {} }));
        }
      });
    });
    cleanups.push(async () => {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    });

    const dataDir = createTempDir("ego-empty-targets-");
    const service = new EgoBrowserService(
      { dataDir },
      {
        isPluginActive: () => true,
        getPlugin: () => ({
          manifest: { id: EGO_BROWSER_PLUGIN_ID } as never,
          installed: true,
          enabled: true,
          status: "active",
          config: {},
          installedAt: 1,
          updatedAt: 1,
        }),
      } as never,
      {
        launchEmbeddedKernel: async () => ({
          wsUrl,
          serverName: "gamestudio-empty-start",
          stop: async () => {},
        }),
      },
    );
    cleanups.push(async () => {
      await service.close();
    });

    const st = await service.launch({ url: "https://example.com" });
    expect(st.running).toBe(true);
    expect(createdCount).toBe(1);
    expect(st.tabs.length).toBe(1);
    expect(st.tabs[0]?.url).toBe("https://example.com");
  });

  it("seeds gs.ego-browser built-in plugin and enforces 403 PLUGIN_DISABLED when disabled", async () => {
    const { httpBase, cookie } = await startTestServer();

    const listRes = await fetch(`${httpBase}/api/plugins`, {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { plugins: StudioPluginRecord[] };
    const egoPlugin = listJson.plugins.find(
      (p) => p.manifest.id === EGO_BROWSER_PLUGIN_ID,
    );
    expect(egoPlugin).toBeDefined();
    expect(egoPlugin?.manifest.kind).toBe("tool");
    expect(egoPlugin?.manifest.source).toBe("builtin");
    expect(egoPlugin?.installed).toBe(true);
    expect(egoPlugin?.enabled).toBe(true);

    // Query status while active
    const statusRes = await fetch(`${httpBase}/api/plugins/ego-browser/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as EgoBrowserStatusResponse;
    expect(statusJson.pluginId).toBe(EGO_BROWSER_PLUGIN_ID);
    expect(statusJson.pluginEnabled).toBe(true);
    expect(statusJson.mcp.serverName).toBe("gs-ego-browser");
    expect(statusJson.mcp.toolCount).toBeGreaterThanOrEqual(8);

    // Disable plugin -> action endpoints & MCP endpoint must return 403 PLUGIN_DISABLED
    const disableRes = await fetch(
      `${httpBase}/api/plugins/${EGO_BROWSER_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableRes.status).toBe(200);

    const blockedLaunch = await fetch(
      `${httpBase}/api/plugins/ego-browser/launch`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(blockedLaunch.status).toBe(403);
    const blockedBody = (await blockedLaunch.json()) as { error: string };
    expect(blockedBody.error).toBe("PLUGIN_DISABLED");

    const blockedMcp = await fetch(`${httpBase}/api/plugins/ego-browser/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(blockedMcp.status).toBe(403);
  });

  it("drives CDP kernel lifecycle, screencast streaming, semantic snapshot @ref click, eval, console & MCP RPC", async () => {
    const mockCdp = await startMockCdpServer();
    const dataDir = createTempDir("ego-service-unit-");

    const pluginActive = { value: true };
    const service = new EgoBrowserService(
      { dataDir },
      {
        isPluginActive: () => pluginActive.value,
        getPlugin: () => ({
          manifest: { id: EGO_BROWSER_PLUGIN_ID } as never,
          installed: true,
          enabled: pluginActive.value,
          status: pluginActive.value ? "active" : "disabled",
          config: {
            mode: "embedded_kernel",
            autoMountWorkerMcp: true,
            defaultViewport: "desktop",
          },
          installedAt: 1,
          updatedAt: 1,
        }),
      } as never,
      {
        launchEmbeddedKernel: async () => ({
          wsUrl: mockCdp.wsUrl,
          serverName: "gamestudio-mock",
          stop: async () => {},
        }),
      },
    );
    cleanups.push(async () => {
      await service.close();
    });

    // 1. Launch embedded kernel
    const status = await service.launch({ url: "https://example.com" });
    expect(status.running).toBe(true);
    expect(status.mode).toBe("embedded_kernel");
    expect(status.tabs.length).toBeGreaterThanOrEqual(1);
    expect(status.tabs[0]?.url).toBe("https://example.com");

    // 2. Capture semantic snapshot with @ref nodes
    const snap = await service.captureSnapshot();
    expect(snap.nodes.some((n) => n.role === "button" && n.name === "Start Game")).toBe(true);
    const btnRef = snap.nodes.find((n) => n.name === "Start Game")!.ref;

    // 3. Click element by @ref -> translates to DOM.getBoxModel + Input.dispatchMouseEvent
    await service.interact({ action: "click", target: btnRef });
    expect(
      mockCdp.receivedCommands.some((c) => c.method === "Input.dispatchMouseEvent"),
    ).toBe(true);

    // 4. Fill input by @ref -> DOM.focus + Input.insertText
    const inputRef = snap.nodes.find((n) => n.name === "Player Name")!.ref;
    await service.interact({ action: "fill", target: inputRef, value: "Hero" });
    expect(
      mockCdp.receivedCommands.some((c) => c.method === "Input.insertText"),
    ).toBe(true);

    // 5. Evaluate JS & custom CDP passthrough & console capture
    const evalRes = await service.evaluate({ expression: "1 + 1" });
    expect(evalRes.value).toBe("eval:1 + 1");

    const consoleEntries = service.getConsoleEntries();
    expect(
      consoleEntries.some((entry) =>
        entry.text.includes("Navigated to https://example.com"),
      ),
    ).toBe(true);

    // 6. Screencast subscriber receives frames and acks them
    const receivedFrames: string[] = [];
    const unsubscribe = service.subscribeClient((evt) => {
      if (evt.type === "frame") {
        receivedFrames.push(evt.dataBase64);
      }
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(receivedFrames.length).toBeGreaterThanOrEqual(1);
    expect(
      mockCdp.receivedCommands.some(
        (c) => c.method === "Page.screencastFrameAck",
      ),
    ).toBe(true);
    unsubscribe();

    // 7. MCP JSON-RPC 2.0 protocol (initialize / tools/list / tools/call)
    const initRpc = await service.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect(initRpc?.result).toBeDefined();

    const listRpc = await service.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (listRpc?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.some((t) => t.name === "ego_browser_navigate")).toBe(true);
    expect(tools.some((t) => t.name === "ego_browser_snapshot")).toBe(true);
    expect(tools.some((t) => t.name === "ego_browser_cdp")).toBe(true);

    const navRpc = await service.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "ego_browser_navigate",
        arguments: { url: "https://gamestudio.local/demo" },
      },
    });
    expect((navRpc?.result as { isError?: boolean }).isError).not.toBe(true);
    expect(service.getStatus().tabs[0]?.url).toBe("https://gamestudio.local/demo");
  });

  it("isolates MCP gateway mounting: allows worker/explorer role and rejects coordinator roles (CONSTRAINTS §5)", async () => {
    const mockMcpHandler = async (body: Record<string, unknown>) => ({
      jsonrpc: "2.0",
      id: body.id ?? null,
      result: { tools: [{ name: "ego_browser_status", description: "status", inputSchema: { type: "object" } }] },
    });

    const gateway = new SchedulingMcpGateway({
      engine: {} as never,
      mergeQueue: {} as never,
      egoBrowserMcpHandler: mockMcpHandler,
    });
    await gateway.start();
    cleanups.push(async () => {
      await gateway.stop();
    });

    const workerToken = gateway.issueToken({
      role: "worker",
      projectId: "proj-1",
      ticketId: "tkt-1",
    });
    const coordToken = gateway.issueToken({
      role: "coordinator",
      projectId: "proj-1",
    });

    const workerUrl = gateway.getEgoBrowserMcpUrl(workerToken);
    const coordUrl = gateway.getEgoBrowserMcpUrl(coordToken);

    const workerRes = await fetch(workerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(workerRes.status).toBe(200);
    const workerJson = (await workerRes.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(workerJson.result?.tools?.[0]?.name).toBe("ego_browser_status");

    // Coordinator token MUST be forbidden from calling browser MCP tools
    const coordRes = await fetch(coordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(coordRes.status).toBe(403);
  });

  it("authenticates /ws/plugin/ego-browser websocket and rejects unauthorized upgrades", async () => {
    const { httpBase, cookie } = await startTestServer();
    const wsBase = httpBase.replace(/^http/, "ws");

    // Unauthenticated upgrade must be rejected
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/ws/plugin/ego-browser`);
        ws.on("open", () => {
          ws.close();
          resolve();
        });
        ws.on("error", (err) => reject(err));
      }),
    ).rejects.toBeTruthy();

    // Authenticated upgrade succeeds and immediately delivers initial browser state
    const firstMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`${wsBase}/ws/plugin/ego-browser`, {
        headers: { Cookie: cookie },
      });
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Timed out waiting for initial state"));
      }, 4000);
      ws.on("message", (data) => {
        clearTimeout(timer);
        const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
        ws.close();
        resolve(parsed);
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    expect(firstMsg.type).toBe("state");
    expect((firstMsg.status as EgoBrowserStatusResponse).pluginId).toBe(
      EGO_BROWSER_PLUGIN_ID,
    );
  });
});
