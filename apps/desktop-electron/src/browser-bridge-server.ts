import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ElectronBrowserBridgeInfo } from "./contracts.js";
import type {
  BrowserBridgeEventPayload,
  ElectronBrowserManager,
} from "./browser-manager.js";

const MAX_RPC_BODY_BYTES = 32 * 1024 * 1024;
const SSE_HEARTBEAT_MS = 15_000;

function timingSafeBearerMatch(header: string | undefined, expectedToken: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const candidate = header.slice(7).trim();
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_RPC_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error("RPC payload too large"), { statusCode: 413, code: "PAYLOAD_TOO_LARGE" }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(Object.assign(new Error("RPC body must be a JSON object"), { statusCode: 400, code: "INVALID_JSON" }));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400, code: "INVALID_JSON" }));
      }
    });
    req.on("error", reject);
  });
}

export class ElectronBrowserBridgeServer {
  readonly bridgeId: string;
  readonly token: string;
  private server: http.Server | null = null;
  private port: number | null = null;
  private sseClients = new Set<ServerResponse>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeManager: (() => void) | null = null;

  constructor(
    private readonly manager: ElectronBrowserManager,
    opts: { token?: string; bridgeId?: string } = {},
  ) {
    this.bridgeId = opts.bridgeId ?? `bridge-${crypto.randomUUID().slice(0, 12)}`;
    this.token = opts.token ?? crypto.randomBytes(32).toString("hex");
  }

  getBridgeInfo(): ElectronBrowserBridgeInfo | null {
    if (!this.port) return null;
    return {
      url: `http://127.0.0.1:${this.port}`,
      token: this.token,
      bridgeId: this.bridgeId,
      profileDir: this.manager.profileDir,
      electronVersion: process.versions.electron || "",
      chromiumVersion: process.versions.chrome || "",
    };
  }

  async start(): Promise<ElectronBrowserBridgeInfo> {
    if (this.server && this.port) {
      return this.getBridgeInfo()!;
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.server = server;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    const addr = server.address() as AddressInfo;
    this.port = addr.port;

    this.unsubscribeManager = this.manager.onEvent((event) => {
      this.broadcastEvent(event);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of Array.from(this.sseClients)) {
        try {
          client.write(": ping\n\n");
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, SSE_HEARTBEAT_MS);
    this.heartbeatTimer.unref?.();

    return this.getBridgeInfo()!;
  }

  private broadcastEvent(event: BrowserBridgeEventPayload): void {
    const frame = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of Array.from(this.sseClients)) {
      try {
        client.write(frame);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!timingSafeBearerMatch(req.headers.authorization, this.token)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized", code: "UNAUTHORIZED" });
      return;
    }

    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
    if (req.method === "GET" && urlPath === "/bridge/health") {
      sendJson(res, 200, {
        ok: true,
        bridgeId: this.bridgeId,
        profileDir: this.manager.profileDir,
        running: this.manager.isRunning(),
        devToolsOpen: this.manager.isDevToolsOpen(),
        electronVersion: process.versions.electron || "",
        chromiumVersion: process.versions.chrome || "",
      });
      return;
    }

    if (req.method === "GET" && urlPath === "/bridge/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      this.sseClients.add(res);
      req.on("close", () => {
        this.sseClients.delete(res);
      });
      return;
    }

    if (req.method === "POST" && urlPath === "/bridge/rpc") {
      try {
        const body = await readJsonBody(req);
        const action = typeof body.action === "string" ? body.action.trim() : "";
        if (!action) {
          sendJson(res, 400, {
            ok: false,
            error: "Missing RPC action",
            code: "MISSING_ACTION",
            statusCode: 400,
          });
          return;
        }
        const payload =
          body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
            ? (body.payload as Record<string, unknown>)
            : {};
        const data = await this.manager.handleRpc(action, payload);
        sendJson(res, 200, { ok: true, data });
      } catch (err) {
        const e = err as Error & { code?: string; statusCode?: number };
        const statusCode =
          typeof e.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 600
            ? e.statusCode
            : 500;
        sendJson(res, statusCode, {
          ok: false,
          error: e.message || String(err),
          code: e.code ?? "BRIDGE_RPC_FAILED",
          statusCode,
        });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found", code: "NOT_FOUND" });
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.unsubscribeManager?.();
    this.unsubscribeManager = null;

    for (const client of Array.from(this.sseClients)) {
      this.sseClients.delete(client);
      try {
        client.end();
      } catch {
        // ignore
      }
    }

    const server = this.server;
    this.server = null;
    this.port = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
}
