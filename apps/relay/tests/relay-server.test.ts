import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  RELAY_PROTOCOL_VERSION,
  RELAY_TOKEN_HEADER,
  type RelayTunnelMessage,
} from "@gamestudio/protocol";
import { RelayServer, type RelayServerConfig } from "../src/relay-server.js";

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

function nextJsonMessage(ws: WebSocket, timeoutMs = 3000): Promise<RelayTunnelMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WS message")), timeoutMs);
    ws.once("message", (raw) => {
      clearTimeout(timer);
      resolve(JSON.parse(raw.toString("utf8")) as RelayTunnelMessage);
    });
    ws.once("close", (code, reason) => {
      clearTimeout(timer);
      reject(new Error(`WS closed (${code}): ${reason.toString("utf8")}`));
    });
  });
}

async function connectFakeDesktopNode(params: {
  relayWsUrl: string;
  authSecret: string;
  nodeId: string;
  nodeName?: string;
  clientAccessToken: string;
  onHttpRequest?: (
    req: Extract<RelayTunnelMessage, { type: "http.request.start" }>,
    body: Buffer,
    send: (msg: RelayTunnelMessage) => void,
  ) => void;
  onWsOpen?: (
    open: Extract<RelayTunnelMessage, { type: "ws.open" }>,
    send: (msg: RelayTunnelMessage) => void,
  ) => void;
  onWsMessage?: (
    msg: Extract<RelayTunnelMessage, { type: "ws.message" }>,
    send: (msg: RelayTunnelMessage) => void,
  ) => void;
}): Promise<{ ws: WebSocket; send: (msg: RelayTunnelMessage) => void }> {
  const ws = new WebSocket(params.relayWsUrl);
  await waitForOpen(ws);

  const send = (msg: RelayTunnelMessage) => {
    ws.send(JSON.stringify(msg));
  };

  send({
    type: "tunnel.register",
    protocolVersion: RELAY_PROTOCOL_VERSION,
    nodeId: params.nodeId,
    nodeName: params.nodeName ?? params.nodeId,
    authSecret: params.authSecret,
    clientAccessToken: params.clientAccessToken,
  });

  const regAck = await nextJsonMessage(ws);
  if (regAck.type !== "tunnel.registered") {
    throw new Error(`Expected tunnel.registered, got ${JSON.stringify(regAck)}`);
  }

  const pendingBodies = new Map<
    string,
    {
      start: Extract<RelayTunnelMessage, { type: "http.request.start" }>;
      chunks: Buffer[];
    }
  >();

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString("utf8")) as RelayTunnelMessage;
    switch (msg.type) {
      case "tunnel.ping":
        send({ type: "tunnel.pong", ts: msg.ts });
        break;
      case "http.request.start":
        pendingBodies.set(msg.reqId, { start: msg, chunks: [] });
        break;
      case "http.request.chunk": {
        const entry = pendingBodies.get(msg.reqId);
        if (entry) {
          entry.chunks.push(Buffer.from(msg.dataBase64, "base64"));
        }
        break;
      }
      case "http.request.end": {
        const entry = pendingBodies.get(msg.reqId);
        pendingBodies.delete(msg.reqId);
        if (entry && params.onHttpRequest) {
          params.onHttpRequest(entry.start, Buffer.concat(entry.chunks), send);
        }
        break;
      }
      case "ws.open":
        params.onWsOpen?.(msg, send);
        break;
      case "ws.message":
        params.onWsMessage?.(msg, send);
        break;
    }
  });

  return { ws, send };
}

describe("RelayServer core routing, auth, WS tunneling, pairing & rate-limiting", () => {
  const servers: RelayServer[] = [];
  const sockets: WebSocket[] = [];

  async function startRelay(overrides?: Partial<RelayServerConfig>): Promise<{
    server: RelayServer;
    baseUrl: string;
    tunnelWsUrl: string;
  }> {
    const server = new RelayServer({
      host: "127.0.0.1",
      port: 0,
      sharedSecret: "test-relay-master-secret-01",
      requireTls: false,
      heartbeatIntervalMs: 5_000,
      heartbeatTimeoutMs: 12_000,
      requestTimeoutMs: 5_000,
      rateLimitWindowMs: 60_000,
      rateLimitMaxRequests: 200,
      authFailMaxAttempts: 5,
      pairingRateLimitMaxRequests: 20,
      ...overrides,
    });
    await server.start();
    servers.push(server);
    const addr = server.getAddress();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    return {
      server,
      baseUrl,
      tunnelWsUrl: `ws://127.0.0.1:${addr.port}/relay/tunnel`,
    };
  }

  afterEach(async () => {
    for (const s of sockets.splice(0)) {
      try {
        s.terminate();
      } catch {
        // ignore
      }
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  it("rejects tunnel registration with wrong shared secret and accepts valid multi-node routing", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();

    // Bad secret rejected
    const badWs = new WebSocket(tunnelWsUrl);
    sockets.push(badWs);
    await waitForOpen(badWs);
    const badClosed = new Promise<number>((resolve) => {
      badWs.once("close", (code) => resolve(code));
    });
    badWs.send(
      JSON.stringify({
        type: "tunnel.register",
        protocolVersion: RELAY_PROTOCOL_VERSION,
        nodeId: "node-bad",
        nodeName: "Bad",
        authSecret: "wrong-secret",
        clientAccessToken: "tok_badnode123456",
      }),
    );
    const errFrame = await nextJsonMessage(badWs);
    expect(errFrame.type).toBe("tunnel.error");
    expect(await badClosed).toBe(4001);

    // Register two nodes independently
    const nodeA = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-home",
      clientAccessToken: "tok_home_1234567890",
      onHttpRequest: (req, body, send) => {
        send({
          type: "http.response.start",
          reqId: req.reqId,
          statusCode: 200,
          headers: { "content-type": "application/json" },
        });
        send({
          type: "http.response.chunk",
          reqId: req.reqId,
          dataBase64: Buffer.from(
            JSON.stringify({
              node: "mac-home",
              path: req.path,
              hasRelayHeader: RELAY_TOKEN_HEADER in req.headers,
              bodyText: body.toString("utf8"),
            }),
          ).toString("base64"),
        });
        send({ type: "http.response.end", reqId: req.reqId });
      },
    });
    sockets.push(nodeA.ws);

    const nodeB = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-office",
      clientAccessToken: "tok_office_1234567890",
      onHttpRequest: (req, _body, send) => {
        send({
          type: "http.response.start",
          reqId: req.reqId,
          statusCode: 200,
          headers: { "content-type": "application/json" },
        });
        send({
          type: "http.response.chunk",
          reqId: req.reqId,
          dataBase64: Buffer.from(
            JSON.stringify({ node: "mac-office", path: req.path }),
          ).toString("base64"),
        });
        send({ type: "http.response.end", reqId: req.reqId });
      },
    });
    sockets.push(nodeB.ws);

    // Health endpoint reports 2 connected nodes without secrets
    const healthRes = await fetch(`${baseUrl}/healthz`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { connectedNodes: number };
    expect(health.connectedNodes).toBe(2);

    // Missing relay token -> 401
    const unauthRes = await fetch(`${baseUrl}/r/mac-home/api/test`);
    expect(unauthRes.status).toBe(401);

    // Cross-node token -> 401
    const crossRes = await fetch(`${baseUrl}/r/mac-home/api/test`, {
      headers: { [RELAY_TOKEN_HEADER]: "tok_office_1234567890" },
    });
    expect(crossRes.status).toBe(401);

    // Valid token -> routes to mac-home, strips X-Relay-Token, forwards POST body
    const resA = await fetch(`${baseUrl}/r/mac-home/api/echo?foo=1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [RELAY_TOKEN_HEADER]: "tok_home_1234567890",
      },
      body: JSON.stringify({ hello: "world" }),
    });
    expect(resA.status).toBe(200);
    const jsonA = (await resA.json()) as {
      node: string;
      path: string;
      hasRelayHeader: boolean;
      bodyText: string;
    };
    expect(jsonA.node).toBe("mac-home");
    expect(jsonA.path).toBe("/api/echo?foo=1");
    expect(jsonA.hasRelayHeader).toBe(false);
    expect(JSON.parse(jsonA.bodyText)).toEqual({ hello: "world" });

    // Valid token for node B
    const resB = await fetch(`${baseUrl}/r/mac-office/api/ping`, {
      headers: { [RELAY_TOKEN_HEADER]: "tok_office_1234567890" },
    });
    expect(resB.status).toBe(200);
    expect(((await resB.json()) as { node: string }).node).toBe("mac-office");

    // Offline node -> 503
    const offlineRes = await fetch(`${baseUrl}/r/non-existent/api/ping`, {
      headers: { [RELAY_TOKEN_HEADER]: "tok_home_1234567890" },
    });
    expect(offlineRes.status).toBe(503);
  });

  it("supports query relayToken while preserving ?sessionToken= and /knowledge/raw security headers", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    let forwardedPath = "";

    const node = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-img",
      clientAccessToken: "tok_img_1234567890ab",
      onHttpRequest: (req, _body, send) => {
        forwardedPath = req.path;
        send({
          type: "http.response.start",
          reqId: req.reqId,
          statusCode: 200,
          headers: {
            "content-type": "image/png",
            "x-content-type-options": "nosniff",
            "content-security-policy": "sandbox; default-src 'none'",
            "cache-control": "private, max-age=300",
          },
        });
        send({
          type: "http.response.chunk",
          reqId: req.reqId,
          dataBase64: pngBytes.toString("base64"),
        });
        send({ type: "http.response.end", reqId: req.reqId });
      },
    });
    sockets.push(node.ws);

    const imgRes = await fetch(
      `${baseUrl}/r/mac-img/api/projects/p1/knowledge/raw?path=docs%2Fhero.png&sessionToken=sess-xyz&relayToken=tok_img_1234567890ab`,
    );
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    expect(imgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(imgRes.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'",
    );
    const bodyBuf = Buffer.from(await imgRes.arrayBuffer());
    expect(bodyBuf.equals(pngBytes)).toBe(true);
    // relayToken stripped; sessionToken & path preserved!
    expect(forwardedPath).toContain("sessionToken=sess-xyz");
    expect(forwardedPath).toContain("path=docs%2Fhero.png");
    expect(forwardedPath).not.toContain("relayToken=");
  });

  it("handles CORS OPTIONS preflight without requiring X-Relay-Token", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();
    const node = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-cors",
      clientAccessToken: "tok_cors_1234567890",
    });
    sockets.push(node.ws);

    const optRes = await fetch(`${baseUrl}/r/mac-cors/api/auth/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, x-relay-token",
      },
    });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-origin")).toBe(
      "http://localhost",
    );
    expect(optRes.headers.get("access-control-allow-headers")).toContain(
      "X-Relay-Token",
    );
  });

  it("tunnels WebSocket /ws/client bidirectionally with token auth and early message buffering", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();
    let forwardedWsPath = "";

    const node = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-ws",
      clientAccessToken: "tok_ws_1234567890ab",
      onWsOpen: (open, send) => {
        forwardedWsPath = open.path;
        // Simulate slight delay before desktop opens local WS
        setTimeout(() => {
          send({ type: "ws.opened", connId: open.connId });
        }, 25);
      },
      onWsMessage: (msg, send) => {
        send({
          type: "ws.message",
          connId: msg.connId,
          isBinary: false,
          data: JSON.stringify({ echoed: JSON.parse(msg.data) }),
        });
      },
    });
    sockets.push(node.ws);

    // Invalid relayToken rejected on WS upgrade
    const badClientWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/mac-ws/ws/client?token=sess-1&relayToken=wrong`,
    );
    sockets.push(badClientWs);
    const badErr = await new Promise<Error>((resolve) => {
      badClientWs.once("error", resolve);
    });
    expect(badErr.message).toContain("401");

    // Valid relayToken connects and exchanges messages
    const clientWs = new WebSocket(
      `${baseUrl.replace("http", "ws")}/r/mac-ws/ws/client?token=sess-1&relayToken=tok_ws_1234567890ab`,
    );
    sockets.push(clientWs);
    await waitForOpen(clientWs);
    // Send immediately before ws.opened arrives to test buffering!
    clientWs.send(JSON.stringify({ type: "subscribe", projectId: "proj-1" }));

    const echoed = await new Promise<string>((resolve, reject) => {
      clientWs.once("message", (raw) => resolve(raw.toString("utf8")));
      clientWs.once("error", reject);
    });
    expect(JSON.parse(echoed)).toEqual({
      echoed: { type: "subscribe", projectId: "proj-1" },
    });
    expect(forwardedWsPath).toBe("/ws/client?token=sess-1");
  });

  it("supports one-time pairing code registration and redemption", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay();
    const node = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-pair",
      nodeName: "工作室主机",
      clientAccessToken: "tok_pair_1234567890",
    });
    sockets.push(node.ws);

    node.send({
      type: "pairing.register",
      code: "PAIR-9876",
      expiresAt: Date.now() + 60_000,
    });
    // Wait briefly for relay to process frame
    await new Promise((r) => setTimeout(r, 30));

    const firstRes = await fetch(`${baseUrl}/relay/pair/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "pair-9876" }),
    });
    expect(firstRes.status).toBe(200);
    const redeemed = (await firstRes.json()) as {
      nodeId: string;
      nodeName: string;
      relayToken: string;
      endpointUrl: string;
    };
    expect(redeemed.nodeId).toBe("mac-pair");
    expect(redeemed.nodeName).toBe("工作室主机");
    expect(redeemed.relayToken).toBe("tok_pair_1234567890");
    expect(redeemed.endpointUrl).toContain("/r/mac-pair");

    // Second use fails (single-use)
    const secondRes = await fetch(`${baseUrl}/relay/pair/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "PAIR-9876" }),
    });
    expect(secondRes.status).toBe(404);
  });

  it("enforces rate limiting and auth-failure lockout", async () => {
    const { baseUrl, tunnelWsUrl } = await startRelay({
      rateLimitMaxRequests: 4,
      authFailMaxAttempts: 2,
    });
    const node = await connectFakeDesktopNode({
      relayWsUrl: tunnelWsUrl,
      authSecret: "test-relay-master-secret-01",
      nodeId: "mac-rl",
      clientAccessToken: "tok_rl_1234567890ab",
      onHttpRequest: (req, _body, send) => {
        send({
          type: "http.response.start",
          reqId: req.reqId,
          statusCode: 200,
          headers: { "content-type": "text/plain" },
        });
        send({
          type: "http.response.chunk",
          reqId: req.reqId,
          dataBase64: Buffer.from("ok").toString("base64"),
        });
        send({ type: "http.response.end", reqId: req.reqId });
      },
    });
    sockets.push(node.ws);

    // 2 auth failures then 3rd gets 429
    const fail1 = await fetch(`${baseUrl}/r/mac-rl/api/a`, {
      headers: { [RELAY_TOKEN_HEADER]: "bad-1" },
    });
    const fail2 = await fetch(`${baseUrl}/r/mac-rl/api/a`, {
      headers: { [RELAY_TOKEN_HEADER]: "bad-2" },
    });
    const locked = await fetch(`${baseUrl}/r/mac-rl/api/a`, {
      headers: { [RELAY_TOKEN_HEADER]: "tok_rl_1234567890ab" },
    });
    expect(fail1.status).toBe(401);
    expect(fail2.status).toBe(401);
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBeTruthy();
  });

  it("enforces HTTPS/WSS when requireTls is enabled", async () => {
    const { baseUrl } = await startRelay({ requireTls: true });

    const insecure = await fetch(`${baseUrl}/r/any/api/ping`);
    expect(insecure.status).toBe(426);

    const proxiedTls = await fetch(`${baseUrl}/r/any/api/ping`, {
      headers: { "x-forwarded-proto": "https" },
    });
    // Passes TLS gate and hits node lookup (503 offline)
    expect(proxiedTls.status).toBe(503);
  });
});
