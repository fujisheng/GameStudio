import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  RELAY_BINARY_KIND_WS_FORWARD,
  RELAY_PROTOCOL_VERSION,
  RELAY_TOKEN_HEADER,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  decodeRelayBinaryFrame,
  encodeRelayBinaryFrame,
  type RelayTunnelMessage,
} from "@gamestudio/protocol";
import { RelayServer, type RelayServerConfig } from "../src/relay-server.js";
import { RelayTunnelClient } from "../../server/src/relay/relay-tunnel-client.js";

interface WireFrame {
  direction: "node->relay" | "relay->node";
  isBinary: boolean;
  data: Buffer;
}

function rawDataToBuffer(raw: RawData): Buffer {
  if (Buffer.isBuffer(raw)) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw);
  }
  return Buffer.from(raw);
}

function buildGsufPacket(options: {
  keyframe: boolean;
  payload: Buffer;
  width?: number;
  height?: number;
  spsPps?: boolean;
}): Buffer {
  const buf = Buffer.alloc(UNITY_LIVE_FRAME_HEADER_BYTES + options.payload.length);
  buf.writeUInt32BE(UNITY_LIVE_FRAME_MAGIC, 0);
  buf.writeUInt8(1, 4);
  buf.writeUInt8(UNITY_LIVE_CODEC_ID_H264, 5);
  buf.writeUInt16BE(options.width ?? 1280, 6);
  buf.writeUInt16BE(options.height ?? 720, 8);
  let flags = 0;
  if (options.keyframe) {
    flags |= UNITY_LIVE_FRAME_FLAG_KEYFRAME;
  }
  if (options.spsPps) {
    flags |= UNITY_LIVE_FRAME_FLAG_SPS_PPS;
  }
  buf.writeUInt16BE(flags, 10);
  buf.writeUInt32BE(options.payload.length, 12);
  options.payload.copy(buf, UNITY_LIVE_FRAME_HEADER_BYTES);
  return buf;
}

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

async function waitUntil(
  check: () => Promise<boolean> | boolean,
  timeoutMs = 5000,
  intervalMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

function nextWsMessage(
  ws: WebSocket,
  timeoutMs = 3000,
): Promise<{ data: Buffer; isBinary: boolean }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for WS message")),
      timeoutMs,
    );
    ws.once("message", (raw, isBinary) => {
      clearTimeout(timer);
      resolve({ data: rawDataToBuffer(raw), isBinary });
    });
    ws.once("close", (code, reason) => {
      clearTimeout(timer);
      reject(new Error(`WS closed (${code}): ${reason.toString("utf8")}`));
    });
  });
}

async function startWireTapProxy(targetTunnelWsUrl: string): Promise<{
  proxyBaseUrl: string;
  frames: WireFrame[];
  close: () => Promise<void>;
}> {
  const frames: WireFrame[] = [];
  const server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  const activeSockets = new Set<WebSocket>();

  server.on("upgrade", (req, socket, head) => {
    if ((req.url ?? "/").split("?")[0] !== "/relay/tunnel") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (nodeWs) => {
      activeSockets.add(nodeWs);
      const relayWs = new WebSocket(targetTunnelWsUrl);
      activeSockets.add(relayWs);

      const pendingFromNode: Array<{ data: Buffer; isBinary: boolean }> = [];
      let relayOpen = false;

      relayWs.on("open", () => {
        relayOpen = true;
        for (const item of pendingFromNode.splice(0)) {
          relayWs.send(item.data, { binary: item.isBinary });
        }
      });

      nodeWs.on("message", (raw, isBinary) => {
        const data = Buffer.from(rawDataToBuffer(raw));
        frames.push({ direction: "node->relay", isBinary, data });
        if (relayOpen && relayWs.readyState === WebSocket.OPEN) {
          relayWs.send(data, { binary: isBinary });
        } else {
          pendingFromNode.push({ data, isBinary });
        }
      });

      relayWs.on("message", (raw, isBinary) => {
        const data = Buffer.from(rawDataToBuffer(raw));
        frames.push({ direction: "relay->node", isBinary, data });
        if (nodeWs.readyState === WebSocket.OPEN) {
          nodeWs.send(data, { binary: isBinary });
        }
      });

      nodeWs.on("close", (code, reason) => {
        activeSockets.delete(nodeWs);
        if (
          relayWs.readyState === WebSocket.OPEN ||
          relayWs.readyState === WebSocket.CONNECTING
        ) {
          relayWs.close(code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006 ? code : 1000, reason);
        }
      });

      relayWs.on("close", (code, reason) => {
        activeSockets.delete(relayWs);
        if (
          nodeWs.readyState === WebSocket.OPEN ||
          nodeWs.readyState === WebSocket.CONNECTING
        ) {
          nodeWs.close(code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006 ? code : 1000, reason);
        }
      });

      nodeWs.on("error", () => relayWs.terminate());
      relayWs.on("error", () => nodeWs.terminate());
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;

  return {
    proxyBaseUrl: `http://127.0.0.1:${addr.port}`,
    frames,
    close: async () => {
      for (const s of activeSockets) {
        try {
          s.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

async function startLocalUpstream(): Promise<{
  port: number;
  getLastSocket: () => WebSocket | null;
  receivedBinary: Buffer[];
  receivedText: string[];
  waitForSocket: (timeoutMs?: number) => Promise<WebSocket>;
  close: () => Promise<void>;
}> {
  const receivedBinary: Buffer[] = [];
  const receivedText: string[] = [];
  let lastSocket: WebSocket | null = null;
  const socketWaiters: Array<(ws: WebSocket) => void> = [];

  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (pathname === "/healthz") {
      const body = JSON.stringify({ ok: true, source: "local-upstream" });
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
      });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if ((req.url ?? "/").startsWith("/ws/")) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        lastSocket = ws;
        ws.on("message", (raw, isBinary) => {
          if (isBinary) {
            receivedBinary.push(Buffer.from(rawDataToBuffer(raw)));
          } else {
            receivedText.push(raw.toString("utf8"));
          }
        });
        for (const resolve of socketWaiters.splice(0)) {
          resolve(ws);
        }
      });
      return;
    }
    socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;

  return {
    port: addr.port,
    getLastSocket: () => lastSocket,
    receivedBinary,
    receivedText,
    waitForSocket: (timeoutMs = 3000) => {
      if (lastSocket && lastSocket.readyState === WebSocket.OPEN) {
        return Promise.resolve(lastSocket);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for local upstream WS")),
          timeoutMs,
        );
        socketWaiters.push((ws) => {
          clearTimeout(timer);
          resolve(ws);
        });
      });
    },
    close: async () => {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

describe("Relay Binary Tunnel v2 (GSRB) & GOP-Aware Backpressure", () => {
  const cleanups: Array<() => Promise<void>> = [];

  async function startRelay(overrides?: Partial<RelayServerConfig>): Promise<{
    server: RelayServer;
    baseUrl: string;
    tunnelWsUrl: string;
  }> {
    const server = new RelayServer({
      host: "127.0.0.1",
      port: 0,
      sharedSecret: "relay-v2-test-secret-0123",
      requireTls: false,
      heartbeatIntervalMs: 5_000,
      heartbeatTimeoutMs: 12_000,
      requestTimeoutMs: 5_000,
      ...overrides,
    });
    await server.start();
    cleanups.push(async () => {
      await server.close();
    });
    const port = server.getAddress().port;
    return {
      server,
      baseUrl: `http://127.0.0.1:${port}`,
      tunnelWsUrl: `ws://127.0.0.1:${port}/relay/tunnel`,
    };
  }

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it("negotiates binaryWsFrames and round-trips binary GSUF frames via GSRB without Base64 JSON", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();
    const tap = await startWireTapProxy(tunnelWsUrl);
    cleanups.push(tap.close);

    const upstream = await startLocalUpstream();
    cleanups.push(upstream.close);

    const client = new RelayTunnelClient({
      resolveLocalPort: () => upstream.port,
      heartbeatIntervalMs: 5_000,
      heartbeatTimeoutMs: 12_000,
    });
    cleanups.push(async () => client.stop());

    client.start({
      relayUrl: tap.proxyBaseUrl,
      nodeId: "v2-node",
      nodeName: "V2 Studio Node",
      authSecret: "relay-v2-test-secret-0123",
      clientAccessToken: "tok_v2_node_1234567890",
    });

    await waitUntil(() => client.getStatus().state === "connected");

    // Verify negotiation handshake on wire
    const registerFrame = tap.frames.find(
      (f) => f.direction === "node->relay" && !f.isBinary,
    );
    expect(registerFrame).toBeDefined();
    const registerMsg = JSON.parse(registerFrame!.data.toString("utf8")) as Extract<
      RelayTunnelMessage,
      { type: "tunnel.register" }
    >;
    expect(registerMsg.capabilities?.binaryWsFrames).toBe(true);

    const registeredFrame = tap.frames.find(
      (f) => f.direction === "relay->node" && !f.isBinary,
    );
    expect(registeredFrame).toBeDefined();
    const registeredMsg = JSON.parse(
      registeredFrame!.data.toString("utf8"),
    ) as Extract<RelayTunnelMessage, { type: "tunnel.registered" }>;
    expect(registeredMsg.negotiatedCapabilities?.binaryWsFrames).toBe(true);

    const remoteWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/v2-node/ws/plugins/gs.unity-game-preview/live?relayToken=tok_v2_node_1234567890`,
    );
    cleanups.push(async () => remoteWs.terminate());
    await waitForOpen(remoteWs);

    // Send early binary message before ws.opened completes (exercises binary queue copy)
    const earlyBinary = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
    remoteWs.send(earlyBinary, { binary: true });

    const localWs = await upstream.waitForSocket();
    await waitUntil(() => upstream.receivedBinary.length === 1);
    expect(upstream.receivedBinary[0]!.equals(earlyBinary)).toBe(true);

    // Upstream sends a binary GSUF H.264 IDR keyframe
    const idrFrame = buildGsufPacket({
      keyframe: true,
      spsPps: true,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1f, 0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84]),
    });
    const receivedFromUpstream = nextWsMessage(remoteWs);
    localWs.send(idrFrame, { binary: true });
    const downstreamMsg = await receivedFromUpstream;
    expect(downstreamMsg.isBinary).toBe(true);
    expect(downstreamMsg.data.equals(idrFrame)).toBe(true);

    // Remote client sends a binary frame back after ws.opened
    const clientBin = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x42]);
    remoteWs.send(clientBin, { binary: true });
    await waitUntil(() => upstream.receivedBinary.length === 2);
    expect(upstream.receivedBinary[1]!.equals(clientBin)).toBe(true);

    // Text frame still flows via JSON ws.message
    remoteWs.send(JSON.stringify({ type: "ping" }));
    await waitUntil(() => upstream.receivedText.length === 1);
    expect(JSON.parse(upstream.receivedText[0]!)).toEqual({ type: "ping" });

    // Verify wire frames: GSRB binary frames used in BOTH directions, ZERO Base64 JSON ws.message
    const binaryNodeToRelay = tap.frames.filter(
      (f) => f.direction === "node->relay" && f.isBinary,
    );
    expect(binaryNodeToRelay.length).toBeGreaterThanOrEqual(1);
    const decodedUpstream = decodeRelayBinaryFrame(binaryNodeToRelay[0]!.data);
    expect(decodedUpstream).not.toBeNull();
    expect(decodedUpstream!.kind).toBe(RELAY_BINARY_KIND_WS_FORWARD);
    expect(Buffer.from(decodedUpstream!.payload).equals(idrFrame)).toBe(true);

    const binaryRelayToNode = tap.frames.filter(
      (f) => f.direction === "relay->node" && f.isBinary,
    );
    expect(binaryRelayToNode.length).toBe(2);
    expect(
      Buffer.from(decodeRelayBinaryFrame(binaryRelayToNode[0]!.data)!.payload).equals(earlyBinary),
    ).toBe(true);
    expect(
      Buffer.from(decodeRelayBinaryFrame(binaryRelayToNode[1]!.data)!.payload).equals(clientBin),
    ).toBe(true);

    const base64JsonWsFrames = tap.frames.filter((f) => {
      if (f.isBinary) {
        return false;
      }
      const parsed = JSON.parse(f.data.toString("utf8")) as RelayTunnelMessage;
      return parsed.type === "ws.message" && parsed.isBinary === true;
    });
    expect(base64JsonWsFrames).toHaveLength(0);
  });

  it("falls back cleanly to v1 Base64 JSON when node omits capabilities", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();

    const nodeWs = new WebSocket(tunnelWsUrl);
    cleanups.push(async () => nodeWs.terminate());
    await waitForOpen(nodeWs);

    nodeWs.send(
      JSON.stringify({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: "v1-node",
        nodeName: "Legacy Node",
        authSecret: "relay-v2-test-secret-0123",
        clientAccessToken: "tok_v1_node_1234567890",
      }),
    );

    const regAckRaw = await nextWsMessage(nodeWs);
    expect(regAckRaw.isBinary).toBe(false);
    const regAck = JSON.parse(regAckRaw.data.toString("utf8")) as Extract<
      RelayTunnelMessage,
      { type: "tunnel.registered" }
    >;
    expect(regAck.type).toBe("tunnel.registered");
    expect(regAck.negotiatedCapabilities?.binaryWsFrames).not.toBe(true);

    const receivedAtNode: Array<{ isBinary: boolean; msg: RelayTunnelMessage }> = [];
    nodeWs.on("message", (raw, isBinary) => {
      if (isBinary) {
        receivedAtNode.push({ isBinary: true, msg: { type: "tunnel.ping", ts: 0 } });
        return;
      }
      const msg = JSON.parse(raw.toString("utf8")) as RelayTunnelMessage;
      receivedAtNode.push({ isBinary: false, msg });
      if (msg.type === "ws.open") {
        nodeWs.send(JSON.stringify({ type: "ws.opened", connId: msg.connId }));
      }
    });

    const remoteWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/v1-node/ws/client?relayToken=tok_v1_node_1234567890`,
    );
    cleanups.push(async () => remoteWs.terminate());
    await waitForOpen(remoteWs);

    await waitUntil(() =>
      receivedAtNode.some((e) => !e.isBinary && e.msg.type === "ws.open"),
    );
    const openEntry = receivedAtNode.find(
      (e) => !e.isBinary && e.msg.type === "ws.open",
    )!;
    const connId = (openEntry.msg as Extract<RelayTunnelMessage, { type: "ws.open" }>).connId;

    const payload = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    remoteWs.send(payload, { binary: true });

    await waitUntil(() =>
      receivedAtNode.some(
        (e) => !e.isBinary && e.msg.type === "ws.message" && e.msg.isBinary === true,
      ),
    );
    // Must NOT have sent any binary GSRB frame to the v1 node
    expect(receivedAtNode.some((e) => e.isBinary)).toBe(false);
    const nodeWsMsg = receivedAtNode.find(
      (e) => !e.isBinary && e.msg.type === "ws.message" && e.msg.isBinary === true,
    )!.msg as Extract<RelayTunnelMessage, { type: "ws.message" }>;
    expect(Buffer.from(nodeWsMsg.data, "base64").equals(payload)).toBe(true);

    // v1 node replies via Base64 JSON ws.message
    const replyPayload = Buffer.from([9, 8, 7, 6]);
    const nextClientFrame = nextWsMessage(remoteWs);
    nodeWs.send(
      JSON.stringify({
        type: "ws.message",
        connId,
        isBinary: true,
        data: replyPayload.toString("base64"),
      }),
    );
    const clientMsg = await nextClientFrame;
    expect(clientMsg.isBinary).toBe(true);
    expect(clientMsg.data.equals(replyPayload)).toBe(true);
  });

  it("falls back cleanly to v1 Base64 JSON when mock v1 Relay omits negotiatedCapabilities", async () => {
    const upstream = await startLocalUpstream();
    cleanups.push(upstream.close);

    const mockFramesFromClient: Array<{ isBinary: boolean; data: Buffer }> = [];
    const mockHttp = http.createServer();
    const mockWss = new WebSocketServer({ noServer: true });
    let activeTunnelWs: WebSocket | null = null;

    mockHttp.on("upgrade", (req, socket, head) => {
      mockWss.handleUpgrade(req, socket, head, (ws) => {
        activeTunnelWs = ws;
        ws.on("message", (raw, isBinary) => {
          const data = Buffer.from(rawDataToBuffer(raw));
          mockFramesFromClient.push({ isBinary, data });
          if (isBinary) {
            return;
          }
          const msg = JSON.parse(data.toString("utf8")) as RelayTunnelMessage;
          if (msg.type === "tunnel.register") {
            // Legacy v1 relay omits negotiatedCapabilities completely
            ws.send(
              JSON.stringify({
                type: "tunnel.registered",
                nodeId: msg.nodeId,
                sessionId: "legacy-sess-1",
                heartbeatIntervalMs: 5_000,
                serverTime: Date.now(),
              }),
            );
          }
        });
      });
    });

    await new Promise<void>((resolve) => mockHttp.listen(0, "127.0.0.1", resolve));
    const mockPort = (mockHttp.address() as AddressInfo).port;
    cleanups.push(async () => {
      activeTunnelWs?.terminate();
      await new Promise<void>((resolve) => mockWss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        mockHttp.close(() => resolve());
        mockHttp.closeAllConnections?.();
      });
    });

    const client = new RelayTunnelClient({
      resolveLocalPort: () => upstream.port,
    });
    cleanups.push(async () => client.stop());

    client.start({
      relayUrl: `http://127.0.0.1:${mockPort}`,
      nodeId: "v2-client-on-v1",
      nodeName: "Test",
      authSecret: "secret-123456",
      clientAccessToken: "tok_fallback_1234567890",
    });

    await waitUntil(() => client.getStatus().state === "connected");

    // Open a local WS stream via v1 JSON ws.open
    activeTunnelWs!.send(
      JSON.stringify({
        type: "ws.open",
        connId: "conn-v1",
        path: "/ws/live",
        headers: {},
      }),
    );

    const localWs = await upstream.waitForSocket();
    await waitUntil(() =>
      mockFramesFromClient.some(
        (f) => !f.isBinary && JSON.parse(f.data.toString("utf8")).type === "ws.opened",
      ),
    );

    const sampleBin = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd]);
    localWs.send(sampleBin, { binary: true });

    await waitUntil(() =>
      mockFramesFromClient.some(
        (f) =>
          !f.isBinary &&
          JSON.parse(f.data.toString("utf8")).type === "ws.message",
      ),
    );

    // Must fall back to v1 Base64 JSON (zero binary frames sent to legacy relay)
    expect(mockFramesFromClient.some((f) => f.isBinary)).toBe(false);
    const jsonFrame = mockFramesFromClient.find(
      (f) =>
        !f.isBinary && JSON.parse(f.data.toString("utf8")).type === "ws.message",
    )!;
    const wsMsg = JSON.parse(jsonFrame.data.toString("utf8")) as Extract<
      RelayTunnelMessage,
      { type: "ws.message" }
    >;
    expect(wsMsg.isBinary).toBe(true);
    expect(Buffer.from(wsMsg.data, "base64").equals(sampleBin)).toBe(true);
  });

  it("applies GOP-aware backpressure on RelayServer and RelayTunnelClient without dropping IDR keyframes or stalling HTTP/heartbeat", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay({
      maxVideoBufferedBytes: 128,
    });
    const upstream = await startLocalUpstream();
    cleanups.push(upstream.close);

    const client = new RelayTunnelClient({
      resolveLocalPort: () => upstream.port,
      maxVideoBufferedBytes: 128,
      heartbeatIntervalMs: 5_000,
      heartbeatTimeoutMs: 12_000,
    });
    cleanups.push(async () => client.stop());

    client.start({
      relayUrl: `http://127.0.0.1:${new URL(baseUrl).port}`,
      nodeId: "bp-node",
      nodeName: "Backpressure Node",
      authSecret: "relay-v2-test-secret-0123",
      clientAccessToken: "tok_bp_node_1234567890",
    });

    await waitUntil(() => client.getStatus().state === "connected");

    // Part A: Flood through full RelayTunnelClient -> RelayServer -> remote client WS
    const remoteWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/bp-node/ws/live?relayToken=tok_bp_node_1234567890`,
    );
    cleanups.push(async () => remoteWs.terminate());
    await waitForOpen(remoteWs);
    const localWs = await upstream.waitForSocket();

    const receivedDeltaCount = { value: 0 };
    let receivedIdr: Buffer | null = null;
    const idrMarker = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0xaa, 0xbb, 0xcc, 0xdd]);
    const idrPacket = buildGsufPacket({
      keyframe: true,
      spsPps: true,
      payload: idrMarker,
    });

    remoteWs.on("message", (raw, isBinary) => {
      if (!isBinary) {
        return;
      }
      const buf = rawDataToBuffer(raw);
      if (buf.byteLength >= UNITY_LIVE_FRAME_HEADER_BYTES && buf.readUInt32BE(0) === UNITY_LIVE_FRAME_MAGIC) {
        const flags = buf.readUInt16BE(10);
        if ((flags & UNITY_LIVE_FRAME_FLAG_KEYFRAME) !== 0) {
          receivedIdr = Buffer.from(buf);
        } else {
          receivedDeltaCount.value += 1;
        }
      }
    });

    const totalDeltas = 160;
    const deltaPayload = Buffer.alloc(128 * 1024, 0x33);
    const deltaPacket = buildGsufPacket({ keyframe: false, payload: deltaPayload });

    // Pause downstream reader so loopback TCP deterministically fills past maxVideoBufferedBytes
    remoteWs.pause();

    // Kick off concurrent relay /healthz AND proxied /r/bp-node/healthz requests during the flood
    const directHealthPromise = fetch(`${baseUrl}/healthz`);
    const proxiedHealthPromise = fetch(`${baseUrl}/r/bp-node/healthz`, {
      headers: { [RELAY_TOKEN_HEADER]: "tok_bp_node_1234567890" },
    });

    for (let i = 0; i < totalDeltas; i += 1) {
      localWs.send(deltaPacket, { binary: true });
    }

    const [directHealth, proxiedHealth] = await Promise.all([
      directHealthPromise,
      proxiedHealthPromise,
    ]);
    expect(directHealth.status).toBe(200);
    expect(proxiedHealth.status).toBe(200);
    expect(await proxiedHealth.json()).toEqual({
      ok: true,
      source: "local-upstream",
    });

    await waitUntil(() => localWs.bufferedAmount === 0, 5000);
    await new Promise((r) => setTimeout(r, 80));
    localWs.send(idrPacket, { binary: true });
    remoteWs.resume();

    await waitUntil(() => receivedIdr !== null, 5000);
    expect(receivedIdr!.equals(idrPacket)).toBe(true);
    // Allow a brief settle so any in-flight deltas arrive
    await new Promise((r) => setTimeout(r, 80));
    expect(receivedDeltaCount.value).toBeLessThan(totalDeltas);
    expect(client.getStatus().state).toBe("connected");

    // Part B: Direct RelayServer downstream backpressure test (node -> RelayServer -> clientWs)
    const directNodeWs = new WebSocket(tunnelWsUrl);
    cleanups.push(async () => directNodeWs.terminate());
    await waitForOpen(directNodeWs);
    directNodeWs.send(
      JSON.stringify({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: "bp-relay-only",
        nodeName: "Relay BP",
        authSecret: "relay-v2-test-secret-0123",
        clientAccessToken: "tok_bp_relay_1234567890",
        capabilities: { binaryWsFrames: true },
      }),
    );
    const regAck = JSON.parse((await nextWsMessage(directNodeWs)).data.toString("utf8")) as Extract<
      RelayTunnelMessage,
      { type: "tunnel.registered" }
    >;
    expect(regAck.negotiatedCapabilities?.binaryWsFrames).toBe(true);

    let openedConnId = "";
    let pongReceived = false;
    directNodeWs.on("message", (raw, isBinary) => {
      if (isBinary) {
        return;
      }
      const msg = JSON.parse(raw.toString("utf8")) as RelayTunnelMessage;
      if (msg.type === "ws.open") {
        openedConnId = msg.connId;
        directNodeWs.send(JSON.stringify({ type: "ws.opened", connId: msg.connId }));
      } else if (msg.type === "tunnel.pong") {
        pongReceived = true;
      }
    });

    const slowClient = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/bp-relay-only/ws/live?relayToken=tok_bp_relay_1234567890`,
    );
    cleanups.push(async () => slowClient.terminate());
    await waitForOpen(slowClient);
    await waitUntil(() => openedConnId !== "");

    let relayDeltasDelivered = 0;
    let relayIdrDelivered: Buffer | null = null;
    slowClient.on("message", (raw, isBinary) => {
      if (!isBinary) {
        return;
      }
      const buf = rawDataToBuffer(raw);
      if (buf.byteLength >= UNITY_LIVE_FRAME_HEADER_BYTES && buf.readUInt32BE(0) === UNITY_LIVE_FRAME_MAGIC) {
        if ((buf.readUInt16BE(10) & UNITY_LIVE_FRAME_FLAG_KEYFRAME) !== 0) {
          relayIdrDelivered = Buffer.from(buf);
        } else {
          relayDeltasDelivered += 1;
        }
      }
    });

    const encodedDelta = encodeRelayBinaryFrame(openedConnId, deltaPacket);
    const encodedIdr = encodeRelayBinaryFrame(openedConnId, idrPacket);
    const directBurst = 160;
    slowClient.pause();
    const healthDuringBurst = fetch(`${baseUrl}/healthz`);
    for (let i = 0; i < directBurst; i += 1) {
      directNodeWs.send(encodedDelta, { binary: true });
    }
    directNodeWs.send(JSON.stringify({ type: "tunnel.ping", ts: Date.now() }));

    expect((await healthDuringBurst).status).toBe(200);
    await waitUntil(() => pongReceived, 5000);
    directNodeWs.send(encodedIdr, { binary: true });
    slowClient.resume();
    await waitUntil(() => relayIdrDelivered !== null, 5000);
    expect(relayIdrDelivered!.equals(idrPacket)).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(relayDeltasDelivered).toBeLessThan(directBurst);
  });

  it("suppresses orphaned P-frames on RelayServer after a congestion drop until the next IDR arrives", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay({
      maxVideoBufferedBytes: 128,
    });

    const nodeWs = new WebSocket(tunnelWsUrl);
    cleanups.push(async () => nodeWs.terminate());
    await waitForOpen(nodeWs);
    nodeWs.send(
      JSON.stringify({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: "gop-gate-node",
        nodeName: "GOP Gate",
        authSecret: "relay-v2-test-secret-0123",
        clientAccessToken: "tok_gop_gate_1234567890",
        capabilities: { binaryWsFrames: true },
      }),
    );
    await nextWsMessage(nodeWs);

    let openedConnId = "";
    let pongReceived = false;
    nodeWs.on("message", (raw, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(raw.toString("utf8")) as RelayTunnelMessage;
      if (msg.type === "ws.open") {
        openedConnId = msg.connId;
        nodeWs.send(JSON.stringify({ type: "ws.opened", connId: msg.connId }));
      } else if (msg.type === "tunnel.pong") {
        pongReceived = true;
      }
    });

    const clientWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/gop-gate-node/ws/live?relayToken=tok_gop_gate_1234567890`,
    );
    cleanups.push(async () => clientWs.terminate());
    await waitForOpen(clientWs);
    await waitUntil(() => openedConnId !== "");

    const receivedMarkers: number[] = [];
    clientWs.on("message", (raw, isBinary) => {
      if (!isBinary) return;
      const buf = rawDataToBuffer(raw);
      if (buf.byteLength >= UNITY_LIVE_FRAME_HEADER_BYTES + 1) {
        receivedMarkers.push(buf.readUInt8(UNITY_LIVE_FRAME_HEADER_BYTES));
      }
    });

    const makeMarkedDelta = (marker: number, size: number) => {
      const payload = Buffer.alloc(size, 0x22);
      payload[0] = marker;
      return encodeRelayBinaryFrame(
        openedConnId,
        buildGsufPacket({ keyframe: false, payload }),
      );
    };
    const makeMarkedIdr = (marker: number) => {
      const payload = Buffer.from([marker, 0x00, 0x00, 0x01, 0x65, 0x88]);
      return encodeRelayBinaryFrame(
        openedConnId,
        buildGsufPacket({ keyframe: true, spsPps: true, payload }),
      );
    };

    // Pause clientWs and burst large P-frames to guarantee downstream bufferedAmount > 128 and awaitingKeyframe = true
    clientWs.pause();
    const burstFrame = makeMarkedDelta(0x10, 128 * 1024);
    for (let i = 0; i < 160; i += 1) {
      nodeWs.send(burstFrame, { binary: true });
    }
    nodeWs.send(makeMarkedDelta(0x20, 64), { binary: true });
    nodeWs.send(JSON.stringify({ type: "tunnel.ping", ts: Date.now() }));

    // Guarantee TCP FIFO processing of all 0x10 + 0x20 while clientWs is paused
    await waitUntil(() => pongReceived, 5000);

    // Resume clientWs and let queued frames drain so bufferedAmount drops back to 0
    clientWs.resume();
    await waitUntil(() => receivedMarkers.length > 0, 5000);
    await new Promise((r) => setTimeout(r, 200));

    // Orphaned P-frame after drain MUST still be suppressed while awaitingKeyframe === true
    nodeWs.send(makeMarkedDelta(0x30, 64), { binary: true });
    // IDR keyframe clears awaitingKeyframe and MUST be delivered
    nodeWs.send(makeMarkedIdr(0x40), { binary: true });
    // Subsequent P-frame after IDR MUST now pass through
    nodeWs.send(makeMarkedDelta(0x50, 64), { binary: true });

    await waitUntil(
      () => receivedMarkers.includes(0x40) && receivedMarkers.includes(0x50),
      5000,
    );
    expect(receivedMarkers).not.toContain(0x20);
    expect(receivedMarkers).not.toContain(0x30);
    expect(receivedMarkers.indexOf(0x40)).toBeLessThan(receivedMarkers.indexOf(0x50));
  });

  it("rejects unregistered binary frames and safely ignores malformed binary frames on registered tunnels", async () => {
    const { tunnelWsUrl } = await startRelay();

    // Unregistered binary frame -> NOT_REGISTERED + close 4001
    const unregWs = new WebSocket(tunnelWsUrl);
    cleanups.push(async () => unregWs.terminate());
    await waitForOpen(unregWs);
    const unregClosed = new Promise<number>((resolve) => {
      unregWs.once("close", (code) => resolve(code));
    });
    unregWs.send(encodeRelayBinaryFrame("conn-x", Buffer.from([1, 2, 3])), {
      binary: true,
    });
    const errRaw = await nextWsMessage(unregWs);
    const errMsg = JSON.parse(errRaw.data.toString("utf8")) as Extract<
      RelayTunnelMessage,
      { type: "tunnel.error" }
    >;
    expect(errMsg.type).toBe("tunnel.error");
    expect(errMsg.code).toBe("NOT_REGISTERED");
    expect(await unregClosed).toBe(4001);

    // Registered tunnel ignores invalid binary frames without emitting INVALID_JSON or closing
    const regWs = new WebSocket(tunnelWsUrl);
    cleanups.push(async () => regWs.terminate());
    await waitForOpen(regWs);
    regWs.send(
      JSON.stringify({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: "safe-bin-node",
        nodeName: "Safe Bin",
        authSecret: "relay-v2-test-secret-0123",
        clientAccessToken: "tok_safe_bin_1234567890",
        capabilities: { binaryWsFrames: true },
      }),
    );
    const ack = JSON.parse((await nextWsMessage(regWs)).data.toString("utf8")) as RelayTunnelMessage;
    expect(ack.type).toBe("tunnel.registered");

    regWs.send(Buffer.from([0x01, 0x02, 0x03, 0x04]), { binary: true });
    regWs.send(
      encodeRelayBinaryFrame("conn-x", Buffer.from([1, 2]), 99),
      { binary: true },
    );
    regWs.send(JSON.stringify({ type: "tunnel.ping", ts: 12345 }));

    const next = JSON.parse((await nextWsMessage(regWs)).data.toString("utf8")) as RelayTunnelMessage;
    expect(next).toEqual({ type: "tunnel.pong", ts: 12345 });
  });
});
