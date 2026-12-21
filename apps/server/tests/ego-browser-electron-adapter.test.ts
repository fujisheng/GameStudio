import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_USER_SPACE_ID,
  type EgoBrowserStatusResponse,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { assertLoopbackBridgeUrl } from "../src/plugins/ego-browser/electron-adapter.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-ego-electron-"): string {
  const baseTmp = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!().catch(() => undefined);
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function startMockElectronBridge(opts: { profileDir: string }) {
  const token = crypto.randomBytes(24).toString("hex");
  const bridgeId = `mock-bridge-${crypto.randomUUID().slice(0, 8)}`;
  const sseClients = new Set<http.ServerResponse>();
  const tabs = new Map<
    string,
    {
      id: string;
      spaceId: string;
      browserContextId: string | null;
      title: string;
      url: string;
      loading: boolean;
      canGoBack: boolean;
      canGoForward: boolean;
      readOnly: boolean;
    }
  >();
  const cookies: Array<Record<string, unknown>> = [];
  const rpcCalls: Array<{ action: string; payload: Record<string, unknown> }> = [];
  let running = false;
  let instanceId: string | null = null;
  let attachedTabId: string | null = null;
  let watchedSpaceId = EGO_BROWSER_USER_SPACE_ID;
  let tabSeq = 0;

  const emitSse = (event: Record<string, unknown>) => {
    const chunk = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      res.write(chunk);
    }
  };

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
      return;
    }
    if (req.method === "GET" && req.url === "/bridge/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          bridgeId,
          profileDir: opts.profileDir,
          running,
          devToolsOpen: false,
          electronVersion: "45.8.2",
          chromiumVersion: "156.0.8078.159",
        }),
      );
      return;
    }
    if (req.method === "GET" && req.url === "/bridge/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (req.method === "POST" && req.url === "/bridge/rpc") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          action: string;
          payload: Record<string, unknown>;
        };
        rpcCalls.push(body);
        const p = body.payload ?? {};
        let data: unknown = { ok: true };

        switch (body.action) {
          case "launch":
            running = true;
            instanceId = "electron-mock-1";
            data = {
              instanceId,
              profileDir: opts.profileDir,
              viewport: p.viewport ?? { width: 1280, height: 800, deviceScaleFactor: 1, preset: "desktop" },
            };
            break;
          case "getSyncState":
            data = {
              running,
              instanceId,
              devToolsOpen: false,
              watchedSpaceId,
              attachedTabId,
              viewport: { width: 1280, height: 800, deviceScaleFactor: 1, preset: "desktop" },
              tabs: Array.from(tabs.values()),
            };
            break;
          case "createIsolatedContext":
            data = { browserContextId: `gs-ego-isolated-${String(p.spaceId)}-tmp` };
            break;
          case "disposeIsolatedContext":
            data = { ok: true };
            break;
          case "createTab": {
            const id = `tab-m-${++tabSeq}`;
            const tab = {
              id,
              spaceId: String(p.spaceId),
              browserContextId: typeof p.browserContextId === "string" ? p.browserContextId : null,
              title: String(p.url || "新标签页"),
              url: String(p.url || "about:blank"),
              loading: false,
              canGoBack: false,
              canGoForward: false,
              readOnly: Boolean(p.readOnly),
            };
            tabs.set(id, tab);
            data = tab;
            break;
          }
          case "closeTab":
            tabs.delete(String(p.tabId));
            data = { ok: true };
            break;
          case "setWatchedTarget":
            watchedSpaceId = String(p.spaceId);
            attachedTabId = typeof p.tabId === "string" ? p.tabId : null;
            if (attachedTabId && tabs.has(attachedTabId)) {
              tabs.get(attachedTabId)!.readOnly = Boolean(p.readOnly);
            }
            data = { ok: true, attachedTabId };
            break;
          case "setTabReadOnly": {
            const tab = tabs.get(String(p.tabId));
            if (tab) tab.readOnly = Boolean(p.readOnly);
            data = { ok: true };
            break;
          }
          case "navigate": {
            const tab = tabs.get(String(p.tabId));
            if (tab) {
              tab.url = String(p.url);
              tab.title = `Page ${tab.url}`;
              tab.canGoBack = true;
              data = tab;
            }
            break;
          }
          case "evaluate":
            data = { type: "number", value: 42, exception: null };
            break;
          case "sendCdp": {
            const method = String(p.method);
            if (method === "Accessibility.getFullAXTree") {
              data = {
                nodes: [
                  {
                    role: { value: "button" },
                    name: { value: "Submit" },
                    backendDOMNodeId: 77,
                  },
                ],
              };
            } else if (method === "DOM.getBoxModel") {
              data = { model: { content: [10, 10, 90, 10, 90, 50, 10, 50] } };
            } else if (method === "Page.captureScreenshot") {
              data = { data: Buffer.from("PNG_FAKE").toString("base64") };
            } else {
              data = { ok: true, method };
            }
            break;
          }
          case "getAllCookies":
            data = { cookies };
            break;
          case "clearAllCookies":
            cookies.length = 0;
            data = { ok: true };
            break;
          case "setCookies": {
            const incoming = Array.isArray(p.cookies) ? (p.cookies as Array<Record<string, unknown>>) : [];
            cookies.push(...incoming);
            data = { imported: incoming.length, skipped: 0, warnings: [] };
            break;
          }
          case "importOriginLocalStorage":
            data = { ok: true };
            break;
          case "openLoginWindow":
          case "closeLoginWindow":
            data = { ok: true };
            break;
          case "stopAll":
            running = false;
            instanceId = null;
            tabs.clear();
            attachedTabId = null;
            data = { ok: true };
            break;
          default:
            data = { ok: true };
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, data }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return new Promise<{
    url: string;
    token: string;
    bridgeId: string;
    rpcCalls: typeof rpcCalls;
    emitSse: typeof emitSse;
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        token,
        bridgeId,
        rpcCalls,
        emitSse,
        close: async () => {
          for (const s of sseClients) s.end();
          sseClients.clear();
          await new Promise<void>((r) => server.close(() => r()));
        },
      });
    });
  });
}

async function createTestServer() {
  const dataDir = createTempDir("gs-server-electron-");
  const config = loadServerConfig({
    NODE_ENV: "test",
    STUDIO_DATA_DIR: dataDir,
    STUDIO_ADMIN_PASSWORD: "TestPassword123!",
  });
  const built = await buildServer(config);
  cleanups.push(async () => {
    await built.app.close();
  });

  const loginRes = await built.app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { "x-gamestudio-client": "app" },
    payload: { username: "admin", password: "TestPassword123!" },
  });
  const loginBody = loginRes.json() as { sessionToken: string };
  const authHeaders = { authorization: `Bearer ${loginBody.sessionToken}` };
  return { ...built, authHeaders, dataDir };
}

describe("ElectronNativeBrowserAdapter & Server Integration", () => {
  it("enforces strict 127.0.0.1 loopback SSRF guard on bridge URLs", () => {
    expect(assertLoopbackBridgeUrl("http://127.0.0.1:41234").hostname).toBe("127.0.0.1");
    expect(() => assertLoopbackBridgeUrl("https://127.0.0.1:41234")).toThrow();
    expect(() => assertLoopbackBridgeUrl("http://example.com:41234")).toThrow();
    expect(() => assertLoopbackBridgeUrl("http://192.168.1.5:41234")).toThrow();
    expect(() => assertLoopbackBridgeUrl("http://user:pass@127.0.0.1:41234")).toThrow();
    expect(() => assertLoopbackBridgeUrl("http://127.0.0.1:41234/subpath")).toThrow();
  });

  it("registers Electron bridge, runs all 16 MCP tools, enforces coordinator 403 / CDP deny-list / User Space protection, supports storageState & login window, falls back on disconnect, and cleans up on plugin disable", async () => {
    const srv = await createTestServer();
    const profileDir = path.join(srv.dataDir, "electron-profile");
    const bridge = await startMockElectronBridge({ profileDir });
    cleanups.push(bridge.close);

    // Reject unauthenticated registration
    const unauth = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      payload: { url: bridge.url, token: bridge.token, bridgeId: bridge.bridgeId, profileDir },
    });
    expect(unauth.statusCode).toBe(401);

    // Reject non-loopback URL (SSRF guard)
    const badUrl = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      headers: srv.authHeaders,
      payload: { url: "http://evil.example.com:9999", token: bridge.token, bridgeId: bridge.bridgeId, profileDir },
    });
    expect(badUrl.statusCode).toBe(400);

    // Register valid Electron bridge
    const reg = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      headers: srv.authHeaders,
      payload: {
        url: bridge.url,
        token: bridge.token,
        bridgeId: bridge.bridgeId,
        profileDir,
        electronVersion: "45.8.2",
        chromiumVersion: "156.0.8078.159",
      },
    });
    expect(reg.statusCode).toBe(200);
    const regStatus = reg.json() as EgoBrowserStatusResponse;
    expect(regStatus.engineMode).toBe("electron-native");
    expect(regStatus.renderMode).toBe("direct");
    expect(regStatus.bridgeConnected).toBe(true);
    expect(regStatus.runtime.engine).toBe("electron");

    // Coordinator role MUST get 403 FORBIDDEN_ROLE on MCP gateway
    const gateway = srv.schedulingOrchestrator.mcpGateway;
    if (gateway.getPort() === null) {
      await gateway.start();
    }
    const workerToken = gateway.issueToken({
      role: "worker",
      projectId: "proj-1",
      ticketId: "t-1",
    });
    const coordToken = gateway.issueToken({
      role: "coordinator",
      projectId: "proj-1",
    });
    const workerMcpUrl = gateway.getPluginMcpUrl(EGO_BROWSER_PLUGIN_ID, workerToken);
    const coordMcpUrl = gateway.getPluginMcpUrl(EGO_BROWSER_PLUGIN_ID, coordToken);

    const coordRes = await fetch(coordMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(coordRes.status).toBe(403);
    await coordRes.text();

    // Verify all 16 MCP tools over worker gateway token
    const callMcp = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await fetch(workerMcpUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 10000),
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      expect(r.status).toBe(200);
      return (await r.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
    };

    const toolsList = await fetch(workerMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listedTools = (
      (await toolsList.json()) as { result: { tools: Array<{ name: string }> } }
    ).result.tools;
    expect(listedTools).toHaveLength(16);

    expect((await callMcp("ego_browser_status")).result.isError).toBeFalsy();
    const opened = JSON.parse((await callMcp("ego_browser_space_open", { name: "QA Space", url: "https://example.com" })).result.content[0]!.text) as { spaceId: string; tabId: string };
    expect(opened.spaceId).toMatch(/^space-agent-/);

    // Verify AI Space creation did NOT steal watchedSpaceId from space-user
    const spaceList = JSON.parse((await callMcp("ego_browser_space_list")).result.content[0]!.text) as { watchedSpaceId: string };
    expect(spaceList.watchedSpaceId).toBe(EGO_BROWSER_USER_SPACE_ID);

    // Navigate, tabs, snapshot, click, fill, press_key, screenshot, evaluate, cdp, console, run_steps
    expect((await callMcp("ego_browser_navigate", { spaceId: opened.spaceId, url: "https://example.com/a" })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_tabs", { spaceId: opened.spaceId, action: "list" })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_snapshot", { spaceId: opened.spaceId })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_click", { spaceId: opened.spaceId, target: "@e1" })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_fill", { spaceId: opened.spaceId, target: "@e1", value: "hello" })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_press_key", { spaceId: opened.spaceId, key: "Enter" })).result.isError).toBeFalsy();
    expect((await callMcp("ego_browser_screenshot", { spaceId: opened.spaceId })).result.isError).toBeFalsy();
    const evalOut = JSON.parse((await callMcp("ego_browser_evaluate", { spaceId: opened.spaceId, expression: "21*2" })).result.content[0]!.text) as { value: number };
    expect(evalOut.value).toBe(42);
    expect((await callMcp("ego_browser_cdp", { spaceId: opened.spaceId, method: "Runtime.evaluate", params: { expression: "1" } })).result.isError).toBeFalsy();

    // Emit console event over SSE and read via ego_browser_console
    bridge.emitSse({
      type: "console",
      entry: { id: "c1", tabId: opened.tabId, level: "info", text: "SSE console hi", source: "console", timestamp: Date.now() },
    });
    await new Promise((r) => setTimeout(r, 80));
    const consoleOut = JSON.parse((await callMcp("ego_browser_console", { spaceId: opened.spaceId })).result.content[0]!.text) as { entries: Array<{ text: string }> };
    expect(consoleOut.entries.some((e) => e.text === "SSE console hi")).toBe(true);

    // run_steps single round-trip
    const batch = await callMcp("ego_browser_run_steps", {
      spaceId: opened.spaceId,
      steps: [
        { action: "goto", url: "https://example.com/step" },
        { action: "evaluate", expression: "21*2" },
        { action: "snapshot" },
      ],
    });
    expect(batch.result.isError).toBeFalsy();
    expect(JSON.parse(batch.result.content[0]!.text).ok).toBe(true);

    // Re-registering the SAME bridgeId must preserve AI Space metadata and close the old SSE stream
    const beforeReReg = JSON.parse(
      (await callMcp("ego_browser_space_list")).result.content[0]!.text,
    ) as { spaces: Array<{ id: string; name: string; createdAt: number }> };
    const origSpace = beforeReReg.spaces.find((s) => s.id === opened.spaceId)!;
    expect(origSpace.name).toBe("QA Space");

    const rereg = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      headers: srv.authHeaders,
      payload: {
        url: bridge.url,
        token: bridge.token,
        bridgeId: bridge.bridgeId,
        profileDir,
        electronVersion: "45.8.2",
        chromiumVersion: "156.0.8078.159",
      },
    });
    expect(rereg.statusCode).toBe(200);

    const afterReReg = JSON.parse(
      (await callMcp("ego_browser_space_list")).result.content[0]!.text,
    ) as { spaces: Array<{ id: string; name: string; createdAt: number }> };
    const preservedSpace = afterReReg.spaces.find((s) => s.id === opened.spaceId)!;
    expect(preservedSpace.name).toBe("QA Space");
    expect(preservedSpace.createdAt).toBe(origSpace.createdAt);

    // Console events after same-bridgeId re-register must NOT be duplicated
    bridge.emitSse({
      type: "console",
      entry: {
        id: "dup-check-1",
        tabId: opened.tabId,
        level: "log",
        text: "No duplicate SSE",
        source: "console",
        timestamp: Date.now(),
      },
    });
    await new Promise((r) => setTimeout(r, 80));
    const afterReRegConsole = JSON.parse(
      (await callMcp("ego_browser_console", { spaceId: opened.spaceId })).result.content[0]!.text,
    ) as { entries: Array<{ id: string; text: string }> };
    expect(afterReRegConsole.entries.filter((e) => e.id === "dup-check-1")).toHaveLength(1);

    // Verify fill clears existing value before inserting text, and press_key("Enter") sends keyCode & CR
    const evalCallsBeforeFill = bridge.rpcCalls.filter(
      (c) => c.action === "evaluate",
    ).length;
    await callMcp("ego_browser_fill", {
      spaceId: opened.spaceId,
      target: "#msg-input",
      value: "replaced",
    });
    const evalCallsAfterFill = bridge.rpcCalls
      .slice(evalCallsBeforeFill)
      .filter((c) => c.action === "evaluate");
    expect(
      evalCallsAfterFill.some((c) =>
        String(c.payload.expression ?? "").includes("value = \"\"") ||
        String(c.payload.expression ?? "").includes("select"),
      ),
    ).toBe(true);

    const keyCallsBeforeEnter = bridge.rpcCalls.filter(
      (c) => c.action === "sendCdp" && c.payload.method === "Input.dispatchKeyEvent",
    ).length;
    await callMcp("ego_browser_press_key", {
      spaceId: opened.spaceId,
      key: "Enter",
    });
    const enterDown = bridge.rpcCalls
      .slice(keyCallsBeforeEnter)
      .find(
        (c) =>
          c.action === "sendCdp" &&
          c.payload.method === "Input.dispatchKeyEvent" &&
          (c.payload.params as Record<string, unknown> | undefined)?.type === "keyDown",
      );
    const enterParams = enterDown?.payload.params as Record<string, unknown> | undefined;
    expect(enterParams?.code).toBe("Enter");
    expect(enterParams?.windowsVirtualKeyCode).toBe(13);
    expect(enterParams?.text).toBe("\r");

    // CDP deny-list & User Space protection
    const blockedCdp = await callMcp("ego_browser_cdp", { spaceId: opened.spaceId, method: "Network.getAllCookies" });
    expect(blockedCdp.result.isError).toBe(true);
    const blockedTargets = await callMcp("ego_browser_cdp", { spaceId: opened.spaceId, method: "Target.getTargets" });
    expect(blockedTargets.result.isError).toBe(true);
    const blockedUser = await callMcp("ego_browser_navigate", { spaceId: EGO_BROWSER_USER_SPACE_ID, url: "https://evil.com" });
    expect(blockedUser.result.isError).toBe(true);

    // Handoff + takeover + handback + finish
    expect((await callMcp("ego_browser_space_handoff", { spaceId: opened.spaceId, reason: "CAPTCHA" })).result.isError).toBeFalsy();
    const takeoverRes = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/spaces/${opened.spaceId}/takeover`,
      headers: srv.authHeaders,
    });
    expect(takeoverRes.statusCode).toBe(200);
    const handbackRes = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/spaces/${opened.spaceId}/handback`,
      headers: srv.authHeaders,
    });
    expect(handbackRes.statusCode).toBe(200);
    expect((await callMcp("ego_browser_space_finish", { spaceId: opened.spaceId })).result.isError).toBeFalsy();

    // storageState import & export (user-only HTTP endpoints)
    const imp = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/storage/import`,
      headers: srv.authHeaders,
      payload: {
        storageState: {
          cookies: [{ name: "sid", value: "abc", domain: "example.com", path: "/" }],
          origins: [{ origin: "https://example.com", localStorage: [{ name: "k", value: "v" }] }],
        },
      },
    });
    expect(imp.statusCode).toBe(200);
    expect((imp.json() as { importedCookies: number }).importedCookies).toBe(1);

    const exp = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/storage/export`,
      headers: srv.authHeaders,
      payload: {},
    });
    expect(exp.statusCode).toBe(200);
    expect((exp.json() as { cookieCount: number }).cookieCount).toBe(1);

    // Login window open/close without restarting (stopAll NOT called)
    const stopsBeforeLogin = bridge.rpcCalls.filter((c) => c.action === "stopAll").length;
    const lwOpen = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/login-window/open`,
      headers: srv.authHeaders,
      payload: { url: "https://example.com/login" },
    });
    expect(lwOpen.statusCode).toBe(200);
    expect((lwOpen.json() as EgoBrowserStatusResponse).mode).toBe("headed");
    const lwClose = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/login-window/close`,
      headers: srv.authHeaders,
    });
    expect(lwClose.statusCode).toBe(200);
    expect((lwClose.json() as EgoBrowserStatusResponse).mode).toBe("headless");
    expect(bridge.rpcCalls.filter((c) => c.action === "stopAll").length).toBe(stopsBeforeLogin);

    // Plugin disable stops Electron views without destroying bridge
    const disableRes = await srv.app.inject({
      method: "PATCH",
      url: `/api/plugins/${EGO_BROWSER_PLUGIN_ID}`,
      headers: srv.authHeaders,
      payload: { enabled: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(bridge.rpcCalls.some((c) => c.action === "stopAll")).toBe(true);

    // Unregister falls back cleanly to standalone-chromium stream mode
    const unreg = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/unregister`,
      headers: srv.authHeaders,
      payload: { bridgeId: bridge.bridgeId },
    });
    expect(unreg.statusCode).toBe(200);
    const unregStatus = unreg.json() as EgoBrowserStatusResponse;
    expect(unregStatus.engineMode).toBe("standalone-chromium");
    expect(unregStatus.renderMode).toBe("stream");
    expect(unregStatus.bridgeConnected).toBe(false);
  });

  it("syncs watched target on registerElectronBridge when running and on watched-space navigate without attaching background agent spaces", async () => {
    const srv = await createTestServer();
    const profileDir = path.join(srv.dataDir, "electron-profile");
    const bridge = await startMockElectronBridge({ profileDir });
    cleanups.push(bridge.close);

    const reg1 = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      headers: srv.authHeaders,
      payload: {
        url: bridge.url,
        token: bridge.token,
        bridgeId: bridge.bridgeId,
        profileDir,
      },
    });
    expect(reg1.statusCode).toBe(200);

    const launchRes = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/launch`,
      headers: srv.authHeaders,
      payload: { url: "https://example.com" },
    });
    expect(launchRes.statusCode).toBe(200);

    // Re-register while bridge is already running -> must call setWatchedTarget!
    const watchedCallsBeforeReg2 = bridge.rpcCalls.filter((c) => c.action === "setWatchedTarget").length;
    const reg2 = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/electron-bridge/register`,
      headers: srv.authHeaders,
      payload: {
        url: bridge.url,
        token: bridge.token,
        bridgeId: bridge.bridgeId,
        profileDir,
      },
    });
    expect(reg2.statusCode).toBe(200);
    expect(bridge.rpcCalls.filter((c) => c.action === "setWatchedTarget").length).toBeGreaterThan(
      watchedCallsBeforeReg2,
    );

    // Navigating in watched user space must re-sync watched target
    const watchedCallsBeforeNav = bridge.rpcCalls.filter((c) => c.action === "setWatchedTarget").length;
    const navRes = await srv.app.inject({
      method: "POST",
      url: `${EGO_BROWSER_API_PREFIX}/navigate`,
      headers: srv.authHeaders,
      payload: { spaceId: EGO_BROWSER_USER_SPACE_ID, url: "https://www.google.com/" },
    });
    expect(navRes.statusCode).toBe(200);
    expect(bridge.rpcCalls.filter((c) => c.action === "setWatchedTarget").length).toBeGreaterThan(
      watchedCallsBeforeNav,
    );
  });
});
