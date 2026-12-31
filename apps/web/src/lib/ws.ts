import { ServerToWebEventSchema, type ServerToWebEvent } from "@gamestudio/protocol";
import { resolveWsUrl } from "./runtime";

export type WsConnectionStatus = "connecting" | "connected" | "disconnected";

const RECONNECT_BACKOFF_MS = [1000, 2000, 5000, 15000];

export interface OrgMessageUpdatedWsEvent {
  type: "org.message.updated";
  projectId: string;
  threadId?: string;
  messageId?: string;
  ts?: number;
}

export type StudioWsEvent = ServerToWebEvent | OrgMessageUpdatedWsEvent;

export type WsEventListener = (event: StudioWsEvent) => void;
export type WsStatusListener = (status: WsConnectionStatus) => void;
export type WsRevokedListener = (reason: string) => void;

/**
 * `/ws/client` 响应式 WebSocket 客户端：
 * - 自动在断线后按 `1s -> 2s -> 5s -> 15s` 退避重连
 * - 基于 `ServerToWebEventSchema` 校验下发事件并广播给 Store
 * - 当收到设备授权撤销关闭码 `4401` 时停止无意义重连并通知上层立即退出登录
 */
export class StudioWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private connectStartedAt = 0;
  private attempt = 0;
  private closedExplicitly = false;
  private status: WsConnectionStatus = "disconnected";
  private subscribedProjectId: string | null = null;

  private readonly eventListeners = new Set<WsEventListener>();
  private readonly statusListeners = new Set<WsStatusListener>();
  private readonly revokedListeners = new Set<WsRevokedListener>();

  onRevoked(listener: WsRevokedListener): () => void {
    this.revokedListeners.add(listener);
    return () => {
      this.revokedListeners.delete(listener);
    };
  }

  onEvent(listener: WsEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  onStatusChange(listener: WsStatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  getStatus(): WsConnectionStatus {
    return this.status;
  }

  setProjectSubscription(projectId: string | null): void {
    this.subscribedProjectId = projectId;
    if (this.ws && this.ws.readyState === 1) {
      this.sendSubscribe();
    }
  }

  connect(): void {
    this.closedExplicitly = false;
    if (typeof WebSocket === "undefined" || typeof window === "undefined") {
      return;
    }
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.updateStatus("connecting");
    this.connectStartedAt = Date.now();
    const url = resolveWsUrl();

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) {
        return;
      }
      this.attempt = 0;
      this.clearPongTimer();
      this.updateStatus("connected");
      this.sendSubscribe();
    };

    socket.onmessage = (msgEvent) => {
      if (typeof msgEvent.data !== "string") {
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(msgEvent.data);
      } catch {
        return;
      }
      if (
        raw &&
        typeof raw === "object" &&
        (raw as { type?: unknown }).type === "pong"
      ) {
        this.clearPongTimer();
        return;
      }
      const parsed = ServerToWebEventSchema.safeParse(raw);
      if (!parsed.success) {
        if (
          raw &&
          typeof raw === "object" &&
          (raw as { type?: unknown }).type === "org.message.updated" &&
          typeof (raw as { projectId?: unknown }).projectId === "string" &&
          (raw as { projectId: string }).projectId.trim()
        ) {
          const rec = raw as {
            projectId: string;
            threadId?: unknown;
            messageId?: unknown;
            ts?: unknown;
          };
          const updatedEvent: OrgMessageUpdatedWsEvent = {
            type: "org.message.updated",
            projectId: rec.projectId.trim(),
            ...(typeof rec.threadId === "string" ? { threadId: rec.threadId } : {}),
            ...(typeof rec.messageId === "string" ? { messageId: rec.messageId } : {}),
            ...(typeof rec.ts === "number" ? { ts: rec.ts } : {}),
          };
          for (const listener of this.eventListeners) {
            listener(updatedEvent);
          }
        }
        return;
      }
      for (const listener of this.eventListeners) {
        listener(parsed.data);
      }
    };

    socket.onerror = () => {
      // Close event handles reconnect cleanly
    };

    socket.onclose = (closeEvent) => {
      if (this.ws === socket) {
        this.ws = null;
        this.clearPongTimer();
      }
      if (closeEvent?.code === 4401) {
        this.closedExplicitly = true;
        this.updateStatus("disconnected");
        const reason = closeEvent.reason || "DEVICE_REVOKED";
        for (const listener of this.revokedListeners) {
          listener(reason);
        }
        return;
      }
      if (this.closedExplicitly) {
        this.updateStatus("disconnected");
        return;
      }
      this.scheduleReconnect();
    };
  }

  /**
   * 切回前台或网络恢复时立即恢复连接：
   * - 取消退避倒计时并重置 attempt，立刻重连；
   * - 若处于长时间卡死的 CONNECTING 状态则强制替换；
   * - 若表面仍为 OPEN 且 verifyOpenSocket=true，发送应用层 ping 探测半开僵尸连接，超时即重建。
   */
  reconnectNow(options?: {
    verifyOpenSocket?: boolean;
    pongTimeoutMs?: number;
  }): void {
    if (this.closedExplicitly) {
      return;
    }
    this.attempt = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (!this.ws || this.ws.readyState === 2 || this.ws.readyState === 3) {
      this.ws = null;
      this.clearPongTimer();
      this.connect();
      return;
    }

    if (this.ws.readyState === 0) {
      if (Date.now() - this.connectStartedAt > 4000) {
        const stale = this.ws;
        this.ws = null;
        this.clearPongTimer();
        try {
          stale.close();
        } catch {
          // ignore
        }
        this.connect();
      }
      return;
    }

    if (this.ws.readyState === 1 && options?.verifyOpenSocket) {
      const targetSocket = this.ws;
      this.clearPongTimer();
      try {
        targetSocket.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      } catch {
        this.ws = null;
        try {
          targetSocket.close();
        } catch {
          // ignore
        }
        this.connect();
        return;
      }
      const timeoutMs = options.pongTimeoutMs ?? 3000;
      this.pongTimer = setTimeout(() => {
        this.pongTimer = null;
        if (this.closedExplicitly || this.ws !== targetSocket) {
          return;
        }
        this.ws = null;
        try {
          targetSocket.close();
        } catch {
          // ignore
        }
        this.updateStatus("disconnected");
        this.connect();
      }, timeoutMs);
    }
  }

  disconnect(): void {
    this.closedExplicitly = true;
    this.clearPongTimer();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.updateStatus("disconnected");
  }

  private clearPongTimer(): void {
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private sendSubscribe(): void {
    if (!this.ws || this.ws.readyState !== 1) {
      return;
    }
    try {
      this.ws.send(
        JSON.stringify({
          type: "subscribe",
          projectId: this.subscribedProjectId,
        }),
      );
    } catch {
      // ignore send failures
    }
  }

  private updateStatus(next: WsConnectionStatus): void {
    if (this.status === next) {
      return;
    }
    this.status = next;
    for (const listener of this.statusListeners) {
      listener(next);
    }
  }

  private scheduleReconnect(): void {
    this.updateStatus("disconnected");
    if (this.closedExplicitly || this.reconnectTimer) {
      return;
    }
    const idx = Math.min(this.attempt, RECONNECT_BACKOFF_MS.length - 1);
    const delayMs = RECONNECT_BACKOFF_MS[idx] ?? 15000;
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedExplicitly) {
        this.connect();
      }
    }, delayMs);
  }
}
