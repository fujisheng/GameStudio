import { ServerToWebEventSchema, type ServerToWebEvent } from "@gamestudio/protocol";

export type WsConnectionStatus = "connecting" | "connected" | "disconnected";

const RECONNECT_BACKOFF_MS = [1000, 2000, 5000, 15000];

export type WsEventListener = (event: ServerToWebEvent) => void;
export type WsStatusListener = (status: WsConnectionStatus) => void;

/**
 * `/ws/client` 响应式 WebSocket 客户端：
 * - 自动在断线后按 `1s -> 2s -> 5s -> 15s` 退避重连
 * - 基于 `ServerToWebEventSchema` 校验下发事件并广播给 Store
 */
export class StudioWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private closedExplicitly = false;
  private status: WsConnectionStatus = "disconnected";
  private subscribedProjectId: string | null = null;

  private readonly eventListeners = new Set<WsEventListener>();
  private readonly statusListeners = new Set<WsStatusListener>();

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
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}/ws/client`;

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
      const parsed = ServerToWebEventSchema.safeParse(raw);
      if (!parsed.success) {
        return;
      }
      for (const listener of this.eventListeners) {
        listener(parsed.data);
      }
    };

    socket.onerror = () => {
      // Close event handles reconnect cleanly
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null;
      }
      if (this.closedExplicitly) {
        this.updateStatus("disconnected");
        return;
      }
      this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.closedExplicitly = true;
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
