import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_MCP_SERVER_NAME,
  UNITY_LIVE_WS_PATH,
  type UnityLiveServerWsEvent,
  type UnityLiveStatus,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  buildUnityBridgeJsonPacket,
  buildUnityBridgeVideoPacket,
} from "../src/plugins/unity-preview/live-stream-service.js";
import type { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-unity-live-int-"): string {
  const baseTmp = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

function createNestedUnityWorkspace(rootDir: string, withLockfile = true): string {
  const unityDir = path.join(rootDir, "UnityClient");
  fs.mkdirSync(path.join(unityDir, "Assets", "Scenes"), { recursive: true });
  fs.mkdirSync(path.join(unityDir, "ProjectSettings"), { recursive: true });
  fs.writeFileSync(
    path.join(unityDir, "ProjectSettings", "ProjectVersion.txt"),
    "m_EditorVersion: 6000.3.22f1\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(unityDir, "Assets", "Scenes", "Main.unity"),
    "%YAML 1.1\n",
    "utf8",
  );
  if (withLockfile) {
    fs.mkdirSync(path.join(unityDir, "Temp"), { recursive: true });
    fs.writeFileSync(path.join(unityDir, "Temp", "UnityLockfile"), "", "utf8");
  }
  return unityDir;
}

async function startTestServer() {
  const dataDir = createTempDir("gamestudio-unity-live-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_ADMIN_PASSWORD: "secret-unity-live-pass",
    STUDIO_PORT: "0",
    STUDIO_HOST: "127.0.0.1",
  });
  const server = await buildServer(config, {
    enableStartupWarmup: false,
  });
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const address = server.app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const httpBase = `http://127.0.0.1:${port}`;
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "secret-unity-live-pass" }),
  });
  expect(loginRes.status).toBe(200);
  const rawCookie = loginRes.headers.get("set-cookie") ?? "";
  const cookie = rawCookie.split(";")[0] ?? "";
  expect(cookie).toContain("studio_session=");

  return { server, dataDir, httpBase, cookie };
}

function connectMockUnityBridge(attachPath: string): Promise<{
  socket: net.Socket;
  received: Array<Record<string, unknown>>;
  sendJson: (payload: Record<string, unknown>) => void;
  sendFrame: (jpegBytes: Buffer, width?: number, height?: number) => void;
  close: () => void;
}> {
  const attach = JSON.parse(fs.readFileSync(attachPath, "utf8")) as {
    host: string;
    port: number;
    token: string;
  };
  return new Promise((resolve, reject) => {
    const received: Array<Record<string, unknown>> = [];
    let buf = Buffer.alloc(0);
    const socket = net.createConnection({ host: attach.host, port: attach.port }, () => {
      socket.write(
        buildUnityBridgeJsonPacket({
          type: "hello",
          token: attach.token,
          sceneName: "Main",
          width: 640,
          height: 360,
          isPlaying: true,
          isPaused: false,
        }),
      );
      resolve({
        socket,
        received,
        sendJson: (payload) => socket.write(buildUnityBridgeJsonPacket(payload)),
        sendFrame: (jpegBytes, width = 640, height = 360) =>
          socket.write(
            buildUnityBridgeVideoPacket({
              codecId: UNITY_LIVE_CODEC_ID_JPEG,
              width,
              height,
              keyframe: true,
              payload: jpegBytes,
            }),
          ),
        close: () => socket.destroy(),
      });
    });
    socket.on("data", (chunk: Buffer) => {
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      while (buf.length >= 5) {
        const len = buf.readUInt32BE(1);
        if (buf.length < 5 + len) break;
        const body = buf.subarray(5, 5 + len);
        buf = buf.subarray(5 + len);
        try {
          received.push(JSON.parse(body.toString("utf8")) as Record<string, unknown>);
        } catch {
          // ignore
        }
      }
    });
    socket.once("error", reject);
  });
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Unity Live Preview Server Plugin Integration (HTTP + WS + Worker MCP)", () => {
  it("streams live frames, forwards WS/HTTP input & control, captures screenshots, gates disabled plugin, and isolates coordinator MCP", async () => {
    const { server, dataDir, httpBase, cookie } = await startTestServer();
    const workspace = createTempDir("gamestudio-unity-live-proj-");
    createNestedUnityWorkspace(workspace, true);

    const project = server.ctx.projectService.createProject({
      name: "LiveBubbleUnity",
      slug: "live-bubble-unity",
      engineType: "unity",
      settings: { unityProjectPath: workspace },
    });

    // 1. Initial live status reflects nested UnityClient + running Editor lockfile
    const statusRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/status`,
      { headers: { Cookie: cookie } },
    );
    expect(statusRes.status).toBe(200);
    const initialStatus = (await statusRes.json()) as UnityLiveStatus;
    expect(initialStatus.state).toBe("idle");
    expect(initialStatus.editorRunning).toBe(true);
    expect(initialStatus.supportedCodecs).toEqual(["jpeg", "h264"]);

    // 2. Start editor_attach session via HTTP
    const startRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ carrier: "editor_attach", fps: 20, quality: 75 }),
      },
    );
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as UnityLiveStatus;
    expect(started.state).toBe("starting");
    expect(started.carrier).toBe("editor_attach");
    expect(started.bridgeInstalled).toBe(true);

    // 3. Unauthenticated WS upgrade is rejected with 401
    const wsUrl = `${httpBase.replace("http://", "ws://")}${UNITY_LIVE_WS_PATH}?projectId=${encodeURIComponent(project.id)}`;
    const unauthCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl);
      ws.on("error", () => {});
      ws.once("unexpected-response", (_req, res) => {
        resolve(res.statusCode ?? 0);
        ws.terminate();
      });
      ws.once("open", () => {
        ws.close();
        resolve(200);
      });
    });
    expect(unauthCode).toBe(401);

    // 4. Authenticated WS connects, receives state/frame/console, and forwards input/control
    const wsEvents: UnityLiveServerWsEvent[] = [];
    const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (raw) => {
      wsEvents.push(JSON.parse(raw.toString("utf8")) as UnityLiveServerWsEvent);
    });

    const attachPath = path.join(
      workspace,
      ".gamestudio",
      "unity-previews",
      "live-attach.json",
    );
    expect(fs.existsSync(attachPath)).toBe(true);

    const bridge = await connectMockUnityBridge(attachPath);
    cleanups.push(async () => bridge.close());

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0xff, 0xd9]);
    // Wait briefly for bridge hello auth, then send frame + console
    await new Promise((r) => setTimeout(r, 80));
    bridge.sendFrame(fakeJpeg, 640, 360);
    bridge.sendJson({
      type: "console",
      level: "warning",
      message: "Physics timestep clamped",
    });

    // Send input & control over WS
    ws.send(
      JSON.stringify({
        type: "input",
        event: { type: "pointer_down", x: 0.5, y: 0.4, button: 0 },
      }),
    );
    ws.send(
      JSON.stringify({
        type: "control",
        command: { action: "pause" },
      }),
    );
    ws.send(JSON.stringify({ type: "ping" }));

    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new Error(`Missing WS events: ${JSON.stringify(wsEvents.map((e) => e.type))}`)),
        4000,
      );
      const check = setInterval(() => {
        const hasFrame = wsEvents.some((e) => e.type === "frame");
        const hasConsole = wsEvents.some((e) => e.type === "console");
        const hasPong = wsEvents.some((e) => e.type === "pong");
        const gotInput = bridge.received.some(
          (m) => m.type === "input" && m.inputType === "pointer_down",
        );
        const gotControl = bridge.received.some(
          (m) => m.type === "control" && m.action === "pause",
        );
        if (hasFrame && hasConsole && hasPong && gotInput && gotControl) {
          clearInterval(check);
          clearTimeout(deadline);
          resolve();
        }
      }, 25);
    });

    const frameEv = wsEvents.find((e) => e.type === "frame");
    expect(frameEv && frameEv.type === "frame" ? frameEv.width : 0).toBe(640);
    expect(frameEv && frameEv.type === "frame" ? frameEv.dataBase64 : "").toBe(
      fakeJpeg.toString("base64"),
    );

    // 5. HTTP screenshot + console + control + input endpoints
    const shotRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/screenshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ fileName: "qa-check" }),
      },
    );
    expect(shotRes.status).toBe(200);
    const shot = (await shotRes.json()) as {
      filePath: string;
      width: number;
      height: number;
      dataBase64: string;
    };
    expect(shot.width).toBe(640);
    expect(shot.height).toBe(360);
    expect(fs.existsSync(shot.filePath)).toBe(true);

    const consoleRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/console?limit=20`,
      { headers: { Cookie: cookie } },
    );
    expect(consoleRes.status).toBe(200);
    const consoleBody = (await consoleRes.json()) as {
      entries: Array<{ level: string; message: string }>;
    };
    expect(consoleBody.entries.some((e) => e.message === "Physics timestep clamped")).toBe(
      true,
    );

    // 6. Worker MCP gateway exposes gs-unity-preview ONLY to worker/explorer/integrator (NEVER coordinator!)
    const mcpGateway = server.ctx.schedulingOrchestrator.mcpGateway as SchedulingMcpGateway;
    const workerServers = mcpGateway.listAvailablePluginMcpServersForRole("worker");
    expect(workerServers.some((s) => s.serverName === UNITY_LIVE_MCP_SERVER_NAME)).toBe(
      true,
    );
    expect(mcpGateway.listAvailablePluginMcpServersForRole("coordinator")).toHaveLength(0);
    expect(
      mcpGateway.listAvailablePluginMcpServersForRole("global_coordinator"),
    ).toHaveLength(0);

    if (mcpGateway.getPort() === null) {
      await mcpGateway.start();
    }
    const workerToken = mcpGateway.issueToken({ role: "worker", projectId: project.id });
    const coordToken = mcpGateway.issueToken({ role: "coordinator", projectId: project.id });

    const coordAttempt = await fetch(
      mcpGateway.getPluginMcpUrl(UNITY_GAME_PREVIEW_PLUGIN_ID, coordToken),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
    );
    expect(coordAttempt.status).toBe(403);
    await coordAttempt.text();

    const workerToolsRes = await fetch(
      mcpGateway.getPluginMcpUrl(UNITY_GAME_PREVIEW_PLUGIN_ID, workerToken),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
    );
    expect(workerToolsRes.status).toBe(200);
    const workerTools = (await workerToolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = workerTools.result.tools.map((t) => t.name);
    expect(names).toContain("unity_preview_status");
    expect(names).toContain("unity_preview_start_live");
    expect(names).toContain("unity_preview_screenshot");

    // 7. Disabling plugin closes WS, stops live session, removes MCP server, and gates HTTP/WS with 403
    const wsClosed = new Promise<void>((resolve) => {
      ws.once("close", () => resolve());
    });
    const disableRes = await fetch(
      `${httpBase}/api/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ enabled: false }),
      },
    );
    expect(disableRes.status).toBe(200);
    await disableRes.text();
    await wsClosed;

    expect(
      mcpGateway
        .listAvailablePluginMcpServersForRole("worker")
        .some((s) => s.serverName === UNITY_LIVE_MCP_SERVER_NAME),
    ).toBe(false);

    const startWhileDisabled = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ carrier: "editor_attach" }),
      },
    );
    expect(startWhileDisabled.status).toBe(403);
    await startWhileDisabled.text();

    const wsDisabledCode = await new Promise<number>((resolve) => {
      const sock = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
      sock.on("error", () => {});
      sock.once("unexpected-response", (_req, res) => {
        resolve(res.statusCode ?? 0);
        sock.terminate();
      });
      sock.once("open", () => {
        sock.close();
        resolve(200);
      });
    });
    expect(wsDisabledCode).toBe(403);
  });
});
