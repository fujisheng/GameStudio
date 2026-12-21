import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type { CdpEventPayload } from "../src/plugins/browser/cdp-client.js";
import type { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const base = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

describe("Builtin Browser Agent RPC & Complete MCP Removal (Item 33 Phase B)", () => {
  it("removes all browser MCP endpoints, enforces role/space/CDP/path security, supports waitForControl/popup/dialog/download/shareUserSessionByDefault, and manages 0600 Unix socket + browser-cli.json", async () => {
    const dataDir = createTempDir("gs-browser-rpc-");
    const workspaceRoot = createTempDir("gs-browser-ws-");
    const outsideDir = createTempDir("gs-browser-out-");
    const fakeExec = path.join(dataDir, "fake-chrome");
    fs.writeFileSync(fakeExec, "#!/bin/sh\n", { mode: 0o755 });

    const { EventEmitter } = await import("node:events");
    const { WebSocketServer } = await import("ws");
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", r));
    cleanups.push(() => new Promise((r) => wss.close(() => r())));
    const wsPort = (wss.address() as { port: number }).port;
    const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const targetSeq = { n: 1 };
    let activeSocket: import("ws").WebSocket | null = null;
    const sessions = new Map<string, string>();
    const urls = new Map<string, string>();

    wss.on("connection", (ws) => {
      activeSocket = ws;
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString("utf8")) as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
          sessionId?: string;
        };
        cdpCalls.push({ method: msg.method, params: msg.params });
        let result: Record<string, unknown> = {};
        if (msg.method === "Target.getTargets") {
          result = {
            targetInfos: [{ targetId: "tgt-user-1", type: "page", title: "User", url: "about:blank" }],
          };
        } else if (msg.method === "Target.createTarget") {
          const tid = `tgt-a-${targetSeq.n++}`;
          urls.set(tid, String(msg.params?.url ?? "about:blank"));
          result = { targetId: tid };
        } else if (msg.method === "Target.attachToTarget") {
          const tid = String(msg.params?.targetId ?? "");
          const sid = `sid-${tid}`;
          sessions.set(tid, sid);
          result = { sessionId: sid };
        } else if (msg.method === "Target.createBrowserContext") {
          result = { browserContextId: `ctx-${targetSeq.n++}` };
        } else if (msg.method === "Page.captureScreenshot") {
          result = { data: Buffer.from("png-bytes").toString("base64") };
        } else if (msg.method === "Accessibility.getFullAXTree") {
          result = {
            nodes: [
              {
                role: { value: "button" },
                name: { value: "Start" },
                backendDOMNodeId: 101,
              },
            ],
          };
        } else if (msg.method === "Runtime.evaluate") {
          const expr = String(msg.params?.expression ?? "");
          if (expr.includes("readyState")) {
            result = { result: { type: "boolean", value: true } };
          } else if (expr.includes("getBoundingClientRect")) {
            result = { result: { type: "object", value: { matched: true, x: 50, y: 40 } } };
          } else if (expr.includes("HTMLSelectElement")) {
            result = { result: { type: "object", value: { ok: true, selected: ["pro"] } } };
          } else if (expr.includes("await fetch(")) {
            result = { result: { type: "object", value: { ok: true, status: 200, statusText: "OK", url: "https://example.test/api", headers: {}, body: "hello" } } };
          } else {
            result = { result: { type: "number", value: 99 } };
          }
        } else if (msg.method === "Page.getNavigationHistory") {
          result = {
            currentIndex: 0,
            entries: [{ id: 1, url: urls.get("tgt-a-1") ?? "https://example.test/ok", title: "OK Page" }],
          };
        }
        ws.send(JSON.stringify({ id: msg.id, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}), result }));
      });
    });

    const emitCdpEvent = (evt: CdpEventPayload) => {
      activeSocket?.send(JSON.stringify(evt));
    };

    const server = await buildServer(
      loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "pw",
        STUDIO_TOKEN_SECRET: "secret-1234567890",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        pluginOptions: {
          [BUILTIN_BROWSER_PLUGIN_ID]: {
            inspectRuntimeOverride: () => ({
              status: "ready",
              ready: true,
              engine: "chrome",
              managedDir: path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID, "runtime"),
              executablePath: fakeExec,
              version: "159.0.0.0",
              platform: "mac-arm64",
              channel: "Stable",
              source: "npmmirror",
              progressPercent: 100,
              downloadedBytes: 0,
              totalBytes: null,
              error: null,
              isolationNote: "isolated",
            }),
            launchRuntime: async () => {
              const ee = new EventEmitter();
              return Object.assign(ee, {
                instanceId: "rpc-inst-1",
                pid: 12345,
                port: wsPort,
                wsUrl: `ws://127.0.0.1:${wsPort}`,
                profileDir: path.join(dataDir, "plugins", BUILTIN_BROWSER_PLUGIN_ID, "profiles/default"),
                mode: "headless" as const,
                stop: async () => {},
              });
            },
          },
        },
      },
    );
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    const gateway = server.schedulingOrchestrator.mcpGateway as SchedulingMcpGateway;
    await gateway.start();
    cleanups.push(() => server.close());

    // 1. Login cookie & verify browser-cli.json + Unix socket 0600 permissions
    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "pw" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const cliCfgPath = path.join(dataDir, "run", "browser-cli.json");
    expect(fs.existsSync(cliCfgPath)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(cliCfgPath).mode & 0o777).toBe(0o600);
      const sock = gateway.getAgentSocketPath();
      if (sock) {
        expect(fs.existsSync(sock)).toBe(true);
        expect(fs.statSync(sock).mode & 0o777).toBe(0o600);
      }
    }

    // 2. Verify NO browser MCP routes or providers exist
    const legacyHttpMcp = await fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(legacyHttpMcp.status).toBe(404);

    const workerToken = gateway.issueToken({
      role: "worker",
      projectId: "proj-1",
      ticketId: "t-1",
      allowedWorkspaceRoot: workspaceRoot,
    });
    const integratorToken = gateway.issueToken({
      role: "integrator",
      projectId: "proj-1",
      ticketId: "t-2",
      allowedWorkspaceRoot: workspaceRoot,
    });
    const coordToken = gateway.issueToken({ role: "coordinator", projectId: "proj-1" });
    const globalCoordToken = gateway.issueToken({ role: "global_coordinator", projectId: "global" });
    const explorerToken = gateway.issueToken({ role: "explorer", projectId: "proj-1" });
    const peerToken = gateway.issueToken({ role: "peer", projectId: "proj-1" });

    for (const role of ["worker", "integrator", "explorer", "coordinator", "global_coordinator"] as const) {
      expect(
        gateway
          .listAvailablePluginMcpServersForRole(role)
          .some((s) => s.pluginId === BUILTIN_BROWSER_PLUGIN_ID),
      ).toBe(false);
    }
    const gwMcpRes = await fetch(gateway.getPluginMcpUrl(BUILTIN_BROWSER_PLUGIN_ID, workerToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(gwMcpRes.status).toBe(404);

    // 3. Auth & role enforcement on /agent/browser/rpc
    const endpoint = gateway.getAgentCliEndpoint("browser");
    const callRpc = async (token: string | null, op: string, params: Record<string, unknown> = {}) => {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ op, params }),
      });
      return { status: r.status, json: (await r.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { code: string } } };
    };

    expect((await callRpc(null, "status")).status).toBe(401);
    expect((await callRpc("revoked-token", "status")).status).toBe(401);
    for (const denied of [coordToken, globalCoordToken, explorerToken, peerToken]) {
      const res = await callRpc(denied, "status");
      expect(res.status).toBe(403);
      expect(res.json.error?.code).toBe("FORBIDDEN_ROLE");
    }

    // 4. Forbidden ops, CDP deny-list, user space protection, screenshot path boundary
    for (const op of ["storage.export", "storage.import", "profile.reset", "runtime.remove", "loginWindow.open", "vault.list", "import.detect", "import.execute"]) {
      const res = await callRpc(workerToken, op);
      expect(res.status).toBe(403);
      expect(res.json.error?.code).toBe("AGENT_OPERATION_FORBIDDEN");
    }
    for (const method of ["Network.getAllCookies", "Network.getCookies", "Storage.getCookies", "Browser.close", "Target.getTargets"]) {
      const res = await callRpc(workerToken, "page.cdp", { method });
      expect(res.status).toBe(403);
      expect(res.json.error?.code).toBe("AGENT_CDP_METHOD_BLOCKED");
    }
    const userSpaceDeny = await callRpc(workerToken, "page.goto", { spaceId: BUILTIN_BROWSER_USER_SPACE_ID, url: "https://evil.test" });
    expect(userSpaceDeny.status).toBe(403);
    expect(userSpaceDeny.json.error?.code).toBe("USER_SPACE_PROTECTED");

    // 5. Space open (default shared), screenshot inside workspaceRoot allowed, outside denied
    const opened = await callRpc(workerToken, "spaces.open", { name: "QA", url: "https://example.test" });
    expect(opened.status).toBe(200);
    const spaceId = String(opened.json.data?.spaceId);
    const tabId = String(opened.json.data?.tabId);
    expect((opened.json.data?.space as { isolated: boolean }).isolated).toBe(false);

    const shotInside = await callRpc(workerToken, "page.screenshot", {
      spaceId,
      savePath: path.join(workspaceRoot, "shots/ok.png"),
    });
    expect(shotInside.status).toBe(200);
    expect(fs.existsSync(path.join(workspaceRoot, "shots/ok.png"))).toBe(true);

    const shotOutside = await callRpc(workerToken, "page.screenshot", {
      spaceId,
      savePath: path.join(outsideDir, "escape.png"),
    });
    expect(shotOutside.status).toBe(403);
    expect(shotOutside.json.error?.code).toBe("SCREENSHOT_PATH_FORBIDDEN");

    // 6. Integrator role works, shareUserSessionByDefault=false creates isolated space
    await fetch(`${httpBase}/api/plugins/${BUILTIN_BROWSER_PLUGIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ config: { shareUserSessionByDefault: false } }),
    });
    const isoOpened = await callRpc(integratorToken, "spaces.open", { name: "IsoInt", createNew: true });
    expect(isoOpened.status).toBe(200);
    expect((isoOpened.json.data?.space as { isolated: boolean }).isolated).toBe(true);

    // 7. Page ops: snapshot, waitForSelector, waitForURL, waitForFunction, selectOption, hover, mouse, keyboard, fetch, reload, dialog, popup, download
    expect((await callRpc(workerToken, "page.snapshot", { spaceId, scope: "interactive" })).status).toBe(200);
    expect((await callRpc(workerToken, "page.waitForSelector", { spaceId, target: "#btn", timeoutMs: 500 })).status).toBe(200);
    expect((await callRpc(workerToken, "page.waitForURL", { spaceId, pattern: "example.test", timeoutMs: 500 })).status).toBe(200);
    expect((await callRpc(workerToken, "page.waitForFunction", { spaceId, expression: "true", timeoutMs: 500 })).status).toBe(200);
    expect((await callRpc(workerToken, "page.selectOption", { spaceId, target: "#tier", value: "pro" })).status).toBe(200);
    expect((await callRpc(workerToken, "page.hover", { spaceId, target: "#btn" })).status).toBe(200);
    expect((await callRpc(workerToken, "page.mouse", { spaceId, action: "click", x: 10, y: 20 })).status).toBe(200);
    expect((await callRpc(workerToken, "page.keyboard", { spaceId, action: "type", text: "hi" })).status).toBe(200);
    expect((await callRpc(workerToken, "page.fetch", { spaceId, url: "https://example.test/api" })).status).toBe(200);
    expect((await callRpc(workerToken, "page.reload", { spaceId })).status).toBe(200);

    const dialogPromise = callRpc(workerToken, "page.waitForEvent", { spaceId, event: "dialog", timeoutMs: 1500 });
    setTimeout(() => {
      emitCdpEvent({ sessionId: sessions.get(tabId), method: "Page.javascriptDialogOpening", params: { type: "confirm", message: "Proceed?" } });
    }, 50);
    const dialogEvt = await dialogPromise;
    expect(dialogEvt.status).toBe(200);
    expect((await callRpc(workerToken, "page.dialog", { spaceId, accept: true })).status).toBe(200);

    const popupPromise = callRpc(workerToken, "page.waitForEvent", { spaceId, event: "popup", timeoutMs: 1500 });
    setTimeout(() => {
      emitCdpEvent({ method: "Target.targetCreated", params: { targetInfo: { targetId: "tgt-popup-1", type: "page", openerId: tabId, url: "https://example.test/pop", title: "Popup" } } });
    }, 50);
    const popupEvt = await popupPromise;
    expect(popupEvt.status).toBe(200);
    expect(popupEvt.json.data?.label).toBe("p2");

    const dlPromise = callRpc(workerToken, "page.waitForEvent", { spaceId, event: "download", timeoutMs: 1500 });
    setTimeout(() => {
      emitCdpEvent({ sessionId: sessions.get(tabId), method: "Browser.downloadWillBegin", params: { guid: "g1", url: "https://example.test/f.zip", suggestedFilename: "f.zip" } });
    }, 50);
    const dlEvt = await dlPromise;
    expect(dlEvt.status).toBe(200);

    // 8. Handoff -> waitForControl timeout (409 SPACE_DELEGATED_TO_USER) -> handback resolves waitForControl
    expect((await callRpc(workerToken, "spaces.handoff", { spaceId, reason: "2FA" })).status).toBe(200);
    const timedOut = await callRpc(workerToken, "spaces.waitForControl", { spaceId, timeoutMs: 150 });
    expect(timedOut.status).toBe(409);
    expect(timedOut.json.error?.code).toBe("SPACE_DELEGATED_TO_USER");

    const waitingPromise = callRpc(workerToken, "spaces.waitForControl", { spaceId, timeoutMs: 2000 });
    setTimeout(() => {
      void fetch(`${httpBase}${BUILTIN_BROWSER_API_PREFIX}/spaces/${spaceId}/handback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      });
    }, 80);
    const resumed = await waitingPromise;
    expect(resumed.status).toBe(200);
    expect(resumed.json.data?.ownership).toBe("agent");

    // 9. finish({ keep: ["p1"] }) keeps p1 and closes p2, then full finish
    const partialFinish = await callRpc(workerToken, "spaces.finish", { spaceId, keep: ["p1"] });
    expect(partialFinish.status).toBe(200);
    expect(partialFinish.json.data?.finished).toBe(false);
    expect(partialFinish.json.data?.keptTabs).toEqual(["p1"]);
    const fullFinish = await callRpc(workerToken, "spaces.finish", { spaceId });
    expect(fullFinish.status).toBe(200);
    expect(fullFinish.json.data?.finished).toBe(true);

    // 10. Closing gateway removes browser-cli.json and Unix socket
    await gateway.stop();
    expect(fs.existsSync(cliCfgPath)).toBe(false);
    expect(cdpCalls.some((c) => c.method === "Network.getAllCookies")).toBe(false);
  });
});
