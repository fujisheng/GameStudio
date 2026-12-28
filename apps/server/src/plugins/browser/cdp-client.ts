import { EventEmitter } from "node:events";
import { WebSocket } from "ws";

export interface CdpEventPayload {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

interface PendingCdpRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** 轻量零额外依赖 CDP WebSocket 客户端（支持 Browser 级与多 Page Session 复用） */
export class CdpClient extends EventEmitter {
  private ws: WebSocket | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, PendingCdpRequest>();
  private closed = false;

  constructor(private readonly wsUrl: string) {
    super();
  }

  async connect(timeoutMs = 8_000): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }
    this.closed = false;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, {
        maxPayload: 32 * 1024 * 1024,
      });
      this.ws = ws;

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.terminate();
          reject(new Error(`CDP WebSocket connect timeout (${timeoutMs}ms)`));
        }
      }, timeoutMs);

      ws.once("open", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      });

      ws.on("error", (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(error);
          return;
        }
        this.rejectAllPending(error);
        if (this.listenerCount("error") > 0) {
          this.emit("error", error);
        }
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      });

      ws.on("message", (raw) => {
        this.handleMessage(raw.toString("utf8"));
      });

      ws.on("close", () => {
        this.rejectAllPending(new Error("CDP WebSocket connection closed"));
        this.emit("close");
      });
    });
  }

  isOpen(): boolean {
    return Boolean(!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  async send(
    method: string,
    params?: Record<string, unknown>,
    options: { sessionId?: string; timeoutMs?: number } = {},
  ): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("CDP client is not connected");
    }

    const id = ++this.nextId;
    const timeoutMs = options.timeoutMs ?? 15_000;
    const payload: Record<string, unknown> = {
      id,
      method,
    };
    if (params && Object.keys(params).length > 0) {
      payload.params = params;
    }
    if (options.sessionId) {
      payload.sessionId = options.sessionId;
    }

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify(payload), (err) => {
          if (err) {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(err);
          }
        });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.rejectAllPending(new Error("CDP client closed"));
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    await new Promise<void>((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        resolve();
      }, 1_000);
      ws.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        ws.close();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }

  private handleMessage(raw: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof parsed.id === "number") {
      const pending = this.pending.get(parsed.id);
      if (!pending) return;
      this.pending.delete(parsed.id);
      clearTimeout(pending.timer);

      if (parsed.error && typeof parsed.error === "object") {
        const errObj = parsed.error as { message?: string; code?: number };
        pending.reject(
          new Error(
            `CDP error${errObj.code !== undefined ? ` (${errObj.code})` : ""}: ${errObj.message ?? "Unknown error"}`,
          ),
        );
      } else {
        pending.resolve((parsed.result as Record<string, unknown>) ?? {});
      }
      return;
    }

    if (typeof parsed.method === "string") {
      const evt: CdpEventPayload = {
        method: parsed.method,
        params: (parsed.params as Record<string, unknown>) ?? {},
        sessionId:
          typeof parsed.sessionId === "string" ? parsed.sessionId : undefined,
      };
      this.emit("event", evt);
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }
}
