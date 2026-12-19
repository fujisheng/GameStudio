import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  EGO_BROWSER_PLUGIN_ID,
  type EgoBrowserClientWsMessage,
  type EgoBrowserConsoleEntry,
  type EgoBrowserMode,
  type EgoBrowserServerWsEvent,
  type EgoBrowserSnapshot,
  type EgoBrowserStatusResponse,
  type EgoBrowserViewportPreset,
  type EgoLocalTaskSpace,
} from "@gamestudio/protocol";
import { api } from "../lib/api";
import { resolveApiUrl, resolveCustomWsUrl } from "../lib/runtime";
import {
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../lib/store";
import { StudioIcon } from "./icons";
import { PanelResizeHandle } from "./ui/PanelResizeHandle";

type DevToolsTab = "console" | "snapshot" | "cdp";

const VIEWPORT_PRESET_SIZES: Record<
  EgoBrowserViewportPreset,
  { width: number; height: number; deviceScaleFactor: number; label: string }
> = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1, label: "桌面" },
  tablet: { width: 768, height: 1024, deviceScaleFactor: 1, label: "平板" },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, label: "手机" },
};

function resolveMouseButton(button: number): "left" | "middle" | "right" | "none" {
  if (button === 0) return "left";
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return "none";
}

function resolveModifiers(e: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): number {
  let mask = 0;
  if (e.altKey) mask |= 1;
  if (e.ctrlKey) mask |= 2;
  if (e.metaKey) mask |= 4;
  if (e.shiftKey) mask |= 8;
  return mask;
}

export interface EgoBrowserWorkspaceProps {
  /** 停靠在右侧栏 vs 主工作区宽幅 */
  variant: "docked" | "full";
  initialUrl?: string | null;
  onClose?: () => void;
  onToggleExpand?: () => void;
  onOpenPluginStore?: () => void;
}

/** Ego Light 内嵌浏览器极简表现层（纯内核复用 + 自定义极简壳 + CDP/MCP 协同） */
export function EgoBrowserWorkspace({
  variant,
  initialUrl,
  onClose,
  onToggleExpand,
  onOpenPluginStore,
}: EgoBrowserWorkspaceProps) {
  const [status, setStatus] = useState<EgoBrowserStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [lastFrameInfo, setLastFrameInfo] = useState<{
    width: number;
    height: number;
    ts: number;
  } | null>(null);

  // 开发者与 Agent 协同抽屉
  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const [devtoolsTab, setDevtoolsTab] = useState<DevToolsTab>("console");
  const [consoleEntries, setConsoleEntries] = useState<EgoBrowserConsoleEntry[]>([]);
  const [snapshot, setSnapshot] = useState<EgoBrowserSnapshot | null>(null);
  const [cdpMethod, setCdpMethod] = useState("Runtime.evaluate");
  const [cdpParamsText, setCdpParamsText] = useState(
    '{\n  "expression": "document.title",\n  "returnByValue": true\n}',
  );
  const [cdpOutput, setCdpOutput] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);

  // 本机 Ego 协同模式状态
  const [localSpaces, setLocalSpaces] = useState<EgoLocalTaskSpace[]>([]);
  const [localSnapshotText, setLocalSnapshotText] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lastMoveSentAtRef = useRef(0);
  const lastInitialUrlAppliedRef = useRef<string | null>(null);

  const activeTab = useMemo(
    () =>
      status?.tabs.find((t) => t.id === status.activeTabId) ??
      status?.tabs[0] ??
      null,
    [status],
  );

  const refreshStatus = useCallback(async (forceRefresh = false) => {
    setErrorMsg(null);
    try {
      const next = await api.getEgoBrowserStatus(forceRefresh);
      setStatus(next);
      const curTab =
        next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (curTab?.url) {
        setUrlInput(curTab.url);
      }
      return next;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "读取 Ego 内嵌浏览器状态失败",
      );
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus(false);
  }, [refreshStatus]);

  // 外部（例如项目预览页）携带目标 URL 呼出时，自动填入并触发导航
  useEffect(() => {
    const cleanUrl = initialUrl?.trim();
    if (!cleanUrl || lastInitialUrlAppliedRef.current === cleanUrl) return;
    if (!status || !status.pluginEnabled) return;
    lastInitialUrlAppliedRef.current = cleanUrl;
    setUrlInput(cleanUrl);
    if (status.mode === "embedded_kernel") {
      setBusyAction("navigate");
      void (status.running
        ? api.navigateEgoBrowser({ url: cleanUrl })
        : api.launchEgoBrowser({ url: cleanUrl })
      )
        .then((next) => setStatus(next))
        .catch((err) =>
          setErrorMsg(err instanceof Error ? err.message : "导航失败"),
        )
        .finally(() => setBusyAction(null));
    }
  }, [initialUrl, status]);

  // 连接实时画面流与交互 WebSocket
  useEffect(() => {
    if (!status?.pluginEnabled || status.mode !== "embedded_kernel") {
      setWsConnected(false);
      return;
    }
    if (typeof WebSocket === "undefined") {
      return;
    }

    let closed = false;
    const ws = new WebSocket(resolveCustomWsUrl("/ws/plugin/ego-browser"));
    wsRef.current = ws;

    ws.onopen = () => {
      if (!closed) {
        setWsConnected(true);
      }
    };
    ws.onclose = () => {
      if (!closed) {
        setWsConnected(false);
      }
    };
    ws.onerror = () => {
      if (!closed) {
        setWsConnected(false);
      }
    };
    ws.onmessage = (event) => {
      if (closed) return;
      let parsed: EgoBrowserServerWsEvent;
      try {
        parsed = JSON.parse(String(event.data)) as EgoBrowserServerWsEvent;
      } catch {
        return;
      }
      if (parsed.type === "state") {
        setStatus(parsed.status);
        const curTab =
          parsed.status.tabs.find((t) => t.id === parsed.status.activeTabId) ??
          parsed.status.tabs[0];
        if (curTab?.url) {
          setUrlInput((prev) => (prev ? prev : curTab.url));
        }
        return;
      }
      if (parsed.type === "console") {
        setConsoleEntries((prev) => [...prev.slice(-199), parsed.entry]);
        return;
      }
      if (parsed.type === "error") {
        setErrorMsg(parsed.message);
        return;
      }
      if (parsed.type === "frame") {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const img = new Image();
        img.onload = () => {
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
            canvas.width = img.naturalWidth || parsed.width;
            canvas.height = img.naturalHeight || parsed.height;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setLastFrameInfo({
            width: canvas.width,
            height: canvas.height,
            ts: parsed.timestamp,
          });
        };
        img.src = `data:image/${parsed.format};base64,${parsed.dataBase64}`;
      }
    };

    return () => {
      closed = true;
      wsRef.current = null;
      setWsConnected(false);
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }, [status?.pluginEnabled, status?.mode]);

  // 切换到控制台标签时同步历史日志
  useEffect(() => {
    if (!devtoolsOpen || devtoolsTab !== "console" || !status?.pluginEnabled) {
      return;
    }
    void api
      .getEgoBrowserConsole(100)
      .then((res) => setConsoleEntries(res.entries))
      .catch(() => undefined);
  }, [devtoolsOpen, devtoolsTab, status?.pluginEnabled]);

  const sendWs = useCallback((msg: EgoBrowserClientWsMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const mapPointerCoords = useCallback(
    (e: ReactMouseEvent<HTMLCanvasElement> | ReactWheelEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const vpW = status?.viewport.width ?? 1280;
      const vpH = status?.viewport.height ?? 800;
      const x = Math.max(
        0,
        Math.min(vpW, ((e.clientX - rect.left) / Math.max(1, rect.width)) * vpW),
      );
      const y = Math.max(
        0,
        Math.min(vpH, ((e.clientY - rect.top) / Math.max(1, rect.height)) * vpH),
      );
      return { x: Math.round(x), y: Math.round(y) };
    },
    [status?.viewport.width, status?.viewport.height],
  );

  const handleCanvasMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    canvasRef.current?.focus();
    const { x, y } = mapPointerCoords(e);
    sendWs({
      type: "mouse",
      eventType: "mousePressed",
      x,
      y,
      button: resolveMouseButton(e.button),
      buttons: e.buttons,
      clickCount: Math.max(1, e.detail),
      modifiers: resolveModifiers(e),
    });
  };

  const handleCanvasMouseUp = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const { x, y } = mapPointerCoords(e);
    sendWs({
      type: "mouse",
      eventType: "mouseReleased",
      x,
      y,
      button: resolveMouseButton(e.button),
      buttons: e.buttons,
      clickCount: Math.max(1, e.detail),
      modifiers: resolveModifiers(e),
    });
  };

  const handleCanvasMouseMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const now = performance.now();
    if (now - lastMoveSentAtRef.current < 28) return;
    lastMoveSentAtRef.current = now;
    const { x, y } = mapPointerCoords(e);
    sendWs({
      type: "mouse",
      eventType: "mouseMoved",
      x,
      y,
      button: "none",
      buttons: e.buttons,
      modifiers: resolveModifiers(e),
    });
  };

  const handleCanvasWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y } = mapPointerCoords(e);
    sendWs({
      type: "mouse",
      eventType: "mouseWheel",
      x,
      y,
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      modifiers: resolveModifiers(e),
    });
  };

  const handleCanvasKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    const text = e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined;
    sendWs({
      type: "key",
      eventType: "keyDown",
      key: e.key,
      code: e.code,
      text,
      windowsVirtualKeyCode: e.keyCode || undefined,
      modifiers: resolveModifiers(e),
    });
  };

  const handleCanvasKeyUp = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    sendWs({
      type: "key",
      eventType: "keyUp",
      key: e.key,
      code: e.code,
      windowsVirtualKeyCode: e.keyCode || undefined,
      modifiers: resolveModifiers(e),
    });
  };

  const handleLaunch = async (targetUrl?: string) => {
    setBusyAction("launch");
    setErrorMsg(null);
    try {
      const next = await api.launchEgoBrowser({
        url: targetUrl?.trim() || urlInput.trim() || undefined,
      });
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动 Ego 内核失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleStop = async () => {
    setBusyAction("stop");
    setErrorMsg(null);
    try {
      const next = await api.stopEgoBrowser();
      setStatus(next);
      setLastFrameInfo(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "停止内核失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchMode = async (mode: EgoBrowserMode) => {
    setBusyAction("mode");
    setErrorMsg(null);
    try {
      const next = await api.setEgoBrowserMode(mode);
      setStatus(next);
      if (mode === "attach_local") {
        void handleRefreshLocalSpaces();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "切换内核模式失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleNavigateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setBusyAction("navigate");
    setErrorMsg(null);
    try {
      if (status?.mode === "attach_local") {
        const res = await api.openEgoBrowserLocalUrl(trimmed);
        setUrlInput(res.url);
        setLocalSnapshotText(res.snapshot);
      } else {
        const next = await api.navigateEgoBrowser({ url: trimmed });
        setStatus(next);
        const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
        if (cur?.url) setUrlInput(cur.url);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "导航失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleViewportPreset = async (preset: EgoBrowserViewportPreset) => {
    setBusyAction("viewport");
    setErrorMsg(null);
    try {
      const spec = VIEWPORT_PRESET_SIZES[preset];
      const next = await api.setEgoBrowserViewport({
        width: spec.width,
        height: spec.height,
        deviceScaleFactor: spec.deviceScaleFactor,
        preset,
      });
      setStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "切换视口失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCaptureSnapshot = async () => {
    setBusyAction("snapshot");
    setErrorMsg(null);
    try {
      const snap = await api.captureEgoBrowserSnapshot();
      setSnapshot(snap);
      setDevtoolsOpen(true);
      setDevtoolsTab("snapshot");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "抓取语义快照失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleClickSnapshotRef = async (ref: string) => {
    setBusyAction("interact");
    setErrorMsg(null);
    try {
      await api.interactEgoBrowser({ action: "click", target: ref });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `点击 ${ref} 失败`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunCdp = async () => {
    setBusyAction("cdp");
    setErrorMsg(null);
    try {
      let parsedParams: Record<string, unknown> | undefined;
      if (cdpParamsText.trim()) {
        parsedParams = JSON.parse(cdpParamsText) as Record<string, unknown>;
      }
      const res = await api.sendEgoBrowserCdp({
        method: cdpMethod.trim(),
        params: parsedParams,
      });
      setCdpOutput(JSON.stringify(res.result, null, 2));
    } catch (err) {
      setCdpOutput(null);
      setErrorMsg(err instanceof Error ? err.message : "执行 CDP 指令失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshLocalSpaces = async () => {
    setBusyAction("local_spaces");
    setErrorMsg(null);
    try {
      const res = await api.listEgoBrowserLocalSpaces();
      setLocalSpaces(res.spaces);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取本机 Ego 空间失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyMcpEndpoint = async () => {
    const endpoint = resolveApiUrl(
      status?.mcp.httpEndpointPath ?? "/api/plugins/ego-browser/mcp",
    );
    try {
      await navigator.clipboard?.writeText(endpoint);
      setCopiedMcp(true);
      window.setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // ignore
    }
  };

  if (loading && !status) {
    return (
      <div
        data-testid="ego-browser-loading"
        className="flex flex-1 min-h-0 items-center justify-center gap-2 text-xs gs-text-muted p-6"
      >
        <StudioIcon name="loader" size="sm" spin />
        <span>正在探测本机 Ego Light 内核…</span>
      </div>
    );
  }

  // 插件未启用门禁视图
  if (status && !status.pluginEnabled) {
    return (
      <div
        data-testid="ego-browser-plugin-disabled"
        className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
      >
        <div className="gs-wiki-paper max-w-sm w-full rounded-2xl p-6 space-y-3.5">
          <span className="gs-empty-medallion mx-auto h-11 w-11">
            <StudioIcon name="globe" size="lg" tone="warning" />
          </span>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--gs-text)]">
              「Ego Light 内嵌浏览器」插件未启用
            </h3>
            <p className="text-xs gs-text-muted leading-relaxed">
              请在设置中心的「插件 Store 与管理」中启用 {EGO_BROWSER_PLUGIN_ID} 后使用内嵌内核、CDP 调试与 Worker MCP 能力。
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {onOpenPluginStore && (
              <button
                type="button"
                data-testid="ego-browser-open-plugin-store"
                onClick={onOpenPluginStore}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
              >
                <StudioIcon name="blocks" size="xs" />
                <span>前往插件 Store</span>
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="gs-btn-ghost rounded-xl border px-3 py-1.5 text-xs font-medium"
              >
                关闭
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const currentMode = status?.mode ?? "embedded_kernel";
  const isRunning = Boolean(status?.running);

  return (
    <div
      data-testid="ego-browser-workspace"
      data-variant={variant}
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)] text-[var(--gs-text)]"
    >
      {/* 1. 极简浏览器标题与模式顶栏 */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-border)] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)]">
            <StudioIcon name="globe" size="xs" weight="duotone" />
          </span>
          <span className="text-xs font-semibold tracking-[-0.01em] truncate">
            Ego 浏览器
          </span>
          <span
            data-testid="ego-browser-status-pill"
            className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] shrink-0"
          >
            {currentMode === "attach_local"
              ? "本机 Ego 协同"
              : isRunning
                ? wsConnected
                  ? "内嵌内核 · 在线"
                  : "内嵌内核 · 已启动"
                : "待启动"}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* 双模快速切换药丸 */}
          <div
            role="group"
            aria-label="浏览器内核模式"
            className="gs-wiki-category-tray inline-flex items-center gap-0.5 rounded-lg text-[10.5px]"
          >
            <button
              type="button"
              data-testid="ego-mode-embedded"
              data-active={currentMode === "embedded_kernel" ? "true" : "false"}
              disabled={busyAction === "mode"}
              onClick={() => void handleSwitchMode("embedded_kernel")}
              className="gs-wiki-category-tab rounded-md px-2 py-0.5 font-medium"
              title="仅复用本机 Ego Lite 内核进程，纯无头零弹窗内嵌渲染"
            >
              内嵌内核
            </button>
            <button
              type="button"
              data-testid="ego-mode-attach-local"
              data-active={currentMode === "attach_local" ? "true" : "false"}
              disabled={busyAction === "mode"}
              onClick={() => void handleSwitchMode("attach_local")}
              className="gs-wiki-category-tab rounded-md px-2 py-0.5 font-medium"
              title="连接桌面正在运行的 Ego Lite，复用已登录网站与 TaskSpace"
            >
              本机 Ego
            </button>
          </div>

          <button
            type="button"
            data-testid="ego-devtools-toggle"
            title="CDP / 控制台 / 语义快照与 MCP"
            onClick={() => setDevtoolsOpen((v) => !v)}
            className={`gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg border transition ${
              devtoolsOpen
                ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]"
                : "border-transparent gs-text-muted"
            }`}
          >
            <StudioIcon name="code" size="xs" />
          </button>

          {onToggleExpand && (
            <button
              type="button"
              data-testid="ego-browser-expand-toggle"
              title={variant === "docked" ? "展开为宽幅画布" : "收回到右侧并排停靠"}
              onClick={onToggleExpand}
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted transition"
            >
              <StudioIcon name="fit-screen" size="xs" />
            </button>
          )}

          {onClose && (
            <button
              type="button"
              data-testid="ego-browser-close-btn"
              aria-label="关闭内嵌浏览器"
              onClick={onClose}
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted transition"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          )}
        </div>
      </div>

      {/* 2. 标签页条（仅内嵌内核模式运行中显示） */}
      {currentMode === "embedded_kernel" && status && status.tabs.length > 0 && (
        <div
          data-testid="ego-browser-tabs-bar"
          className="shrink-0 flex items-center gap-1 overflow-x-auto border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-2 py-1"
        >
          {status.tabs.map((tab) => (
            <div
              key={tab.id}
              data-testid={`ego-browser-tab-${tab.id}`}
              data-active={tab.active ? "true" : "false"}
              className={`group inline-flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition ${
                tab.active
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface)] text-[var(--gs-text)] font-medium"
                  : "border-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface)]/70"
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  void api.activateEgoBrowserTab(tab.id).then((next) => {
                    setStatus(next);
                    setUrlInput(tab.url);
                  })
                }
                className="truncate text-left flex-1 min-w-0"
                title={tab.url}
              >
                {tab.title || tab.url || "新标签页"}
              </button>
              <button
                type="button"
                aria-label="关闭标签页"
                onClick={() =>
                  void api.closeEgoBrowserTab(tab.id).then((next) => setStatus(next))
                }
                className="opacity-60 hover:opacity-100 shrink-0"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          ))}
          <button
            type="button"
            data-testid="ego-browser-new-tab-btn"
            aria-label="新建标签页"
            title="新建标签页"
            onClick={() =>
              void api.createEgoBrowserTab({}).then((next) => setStatus(next))
            }
            className="gs-icon-btn inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md gs-text-muted"
          >
            <StudioIcon name="plus" size="xs" />
          </button>
        </div>
      )}

      {/* 3. 胶囊地址栏与导航控制条 */}
      <form
        onSubmit={(e) => void handleNavigateSubmit(e)}
        className="shrink-0 flex items-center gap-1.5 border-b border-[var(--gs-border)] px-2.5 py-1.5"
      >
        {currentMode === "embedded_kernel" && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              aria-label="后退"
              disabled={!isRunning || !activeTab?.canGoBack}
              onClick={() =>
                void api.goBackEgoBrowser().then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="arrow-left" size="xs" />
            </button>
            <button
              type="button"
              aria-label="前进"
              disabled={!isRunning || !activeTab?.canGoForward}
              onClick={() =>
                void api.goForwardEgoBrowser().then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="arrow-right" size="xs" />
            </button>
            <button
              type="button"
              aria-label="刷新"
              disabled={!isRunning}
              onClick={() =>
                void api.reloadEgoBrowser().then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="refresh" size="xs" spin={busyAction === "navigate"} />
            </button>
          </div>
        )}

        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            data-testid="ego-browser-url-input"
            aria-label="浏览器地址栏"
            placeholder={
              currentMode === "attach_local"
                ? "输入 URL 并通过本机已登录 Ego Lite 打开…"
                : "输入 URL（如 http://127.0.0.1:3900 或 https://…）"
            }
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            className="gs-input h-7.5 w-full rounded-full border px-3 pr-14 text-xs font-mono"
          />
          <button
            type="submit"
            data-testid="ego-browser-go-btn"
            disabled={busyAction === "navigate" || !urlInput.trim()}
            className="gs-btn-ghost absolute right-1 top-1/2 -translate-y-1/2 rounded-full px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-40"
          >
            前往
          </button>
        </div>

        {currentMode === "embedded_kernel" && isRunning && (
          <div className="hidden sm:inline-flex items-center gap-0.5 shrink-0">
            {(["desktop", "tablet", "mobile"] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                data-testid={`ego-viewport-${preset}`}
                data-active={status?.viewport.preset === preset ? "true" : "false"}
                onClick={() => void handleViewportPreset(preset)}
                className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                  status?.viewport.preset === preset
                    ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] border border-[var(--gs-border-strong)]"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                {VIEWPORT_PRESET_SIZES[preset].label}
              </button>
            ))}
          </div>
        )}

        {currentMode === "embedded_kernel" && isRunning && (
          <button
            type="button"
            data-testid="ego-browser-snapshot-btn"
            title="抓取语义快照（@ref）"
            disabled={busyAction === "snapshot"}
            onClick={() => void handleCaptureSnapshot()}
            className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium shrink-0"
          >
            <StudioIcon name="eye" size="xs" />
            <span className="hidden md:inline">快照</span>
          </button>
        )}
      </form>

      {errorMsg && (
        <div className="shrink-0 border-b border-[var(--gs-border)] px-3 py-1.5 text-[11px]">
          <div className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-lg px-2.5 py-1">
            <span className="truncate">{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="shrink-0 gs-text-muted hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        </div>
      )}

      {/* 4. 主舞台区：内嵌实时画布 OR 本机 Ego 协同面板 */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--gs-bg)]">
        {currentMode === "attach_local" ? (
          <div
            data-testid="ego-local-attach-panel"
            className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-4 space-y-3.5 text-xs"
          >
            <div className="gs-surface rounded-xl border border-[var(--gs-border)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[var(--gs-text)]">
                  本机已安装 Ego Lite 桌面协同
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="ego-local-refresh-spaces"
                    disabled={busyAction === "local_spaces"}
                    onClick={() => void handleRefreshLocalSpaces()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px]"
                  >
                    <StudioIcon name="refresh" size="xs" spin={busyAction === "local_spaces"} />
                    <span>同步空间</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void api.handOffEgoBrowserLocal()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px]"
                  >
                    <span>交还桌面窗口</span>
                  </button>
                </div>
              </div>
              <p className="text-[11px] gs-text-muted leading-relaxed">
                此模式直接通过本机 <code className="font-mono">ego-browser</code> CLI 复用你桌面端已登录的网站会话与 TaskSpace，适合需要个人 Cookie、登录态或人工验证码协同的场景。
              </p>
              <div className="flex flex-wrap gap-1.5 text-[10.5px] gs-text-muted">
                <span className="gs-badge gs-badge-neutral px-2 py-0.5">
                  Ego CLI: {status?.detection.cliPath ? "已就绪" : "未探测到"}
                </span>
                {status?.detection.version && (
                  <span className="gs-badge gs-badge-neutral px-2 py-0.5 font-mono">
                    v{status.detection.version}
                  </span>
                )}
                <span className="gs-badge gs-badge-neutral px-2 py-0.5">
                  桌面进程: {status?.detection.localDesktopRunning ? "运行中" : "未运行"}
                </span>
              </div>
            </div>

            {localSpaces.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium gs-text-muted">
                  当前桌面 TaskSpace ({localSpaces.length})
                </div>
                {localSpaces.map((sp) => (
                  <div
                    key={String(sp.id)}
                    className="gs-surface rounded-xl border border-[var(--gs-border)] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--gs-text)]">
                        {sp.name || `用户空间 #${sp.id}`}
                      </span>
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                        {sp.ownership}
                      </span>
                    </div>
                    {sp.recentTabTitles.length > 0 && (
                      <div className="text-[11px] gs-text-muted truncate">
                        {sp.recentTabTitles.join(" · ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {localSnapshotText && (
              <div className="gs-surface rounded-xl border border-[var(--gs-border)] p-3 space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--gs-text)]">
                  本机页面语义快照
                </div>
                <pre className="max-h-60 overflow-auto rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[10.5px] font-mono leading-relaxed whitespace-pre-wrap">
                  {localSnapshotText}
                </pre>
              </div>
            )}
          </div>
        ) : !isRunning ? (
          <div
            data-testid="ego-browser-launch-card"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-5 text-center"
          >
            <div className="gs-wiki-paper max-w-sm w-full rounded-2xl p-5 space-y-3.5 text-left">
              <div className="flex items-start gap-3">
                <span className="gs-empty-medallion h-10 w-10 shrink-0">
                  <StudioIcon name="globe" size="md" weight="duotone" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[13.5px] font-semibold text-[var(--gs-text)]">
                    启动 Ego Light 内嵌内核
                  </div>
                  <p className="text-[11px] gs-text-muted leading-relaxed">
                    {status?.detection.note ??
                      "复用本机已安装的 Ego Lite 内核以纯无头方式嵌入 GameStudio，零弹窗、支持实时画面交互与 Worker MCP 协同。"}
                  </p>
                </div>
              </div>

              <div className="gs-surface-subtle rounded-xl border border-[var(--gs-border)] p-2.5 space-y-1 text-[10.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="gs-text-muted">探测内核</span>
                  <span className="font-mono text-[var(--gs-text)]">
                    {status?.detection.kernelKind === "ego_lite"
                      ? `Ego Lite ${status.detection.version ?? ""}`.trim()
                      : status?.detection.kernelKind === "chromium_fallback"
                        ? "Chromium (降级)"
                        : "未发现"}
                  </span>
                </div>
                {status?.detection.chromiumVersion && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">Chromium 版本</span>
                    <span className="font-mono text-[var(--gs-text)]">
                      {status.detection.chromiumVersion}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="gs-text-muted">Worker MCP 挂载</span>
                  <span className="text-[var(--gs-text)]">
                    {status?.mcp.autoMountWorkerMcp
                      ? `已开启 (${status.mcp.toolCount} 工具)`
                      : "未开启"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  data-testid="ego-browser-launch-btn"
                  disabled={busyAction === "launch" || !status?.detection.installed}
                  onClick={() => void handleLaunch()}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  {busyAction === "launch" ? (
                    <StudioIcon name="loader" size="xs" spin />
                  ) : (
                    <StudioIcon name="globe" size="xs" />
                  )}
                  <span>启动内嵌浏览器</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshStatus(true)}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium"
                >
                  <StudioIcon name="refresh" size="xs" />
                  <span>重新探测</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-auto p-2">
            <canvas
              ref={canvasRef}
              tabIndex={0}
              data-testid="ego-browser-canvas"
              width={status?.viewport.width ?? 1280}
              height={status?.viewport.height ?? 800}
              onMouseDown={handleCanvasMouseDown}
              onMouseUp={handleCanvasMouseUp}
              onMouseMove={handleCanvasMouseMove}
              onWheel={handleCanvasWheel}
              onKeyDown={handleCanvasKeyDown}
              onKeyUp={handleCanvasKeyUp}
              onContextMenu={(e) => e.preventDefault()}
              className="max-h-full max-w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] outline-none focus:ring-2 focus:ring-[var(--gs-border-strong)] cursor-default"
              style={{
                aspectRatio: `${status?.viewport.width ?? 1280} / ${status?.viewport.height ?? 800}`,
              }}
            />
            {!lastFrameInfo && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs gs-text-muted">
                <StudioIcon name="loader" size="sm" spin />
                <span>等待 Ego 内核首帧渲染…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 5. 可折叠开发者与 Agent 协同抽屉（Console / 语义快照 / CDP & MCP） */}
      {devtoolsOpen && (
        <div
          data-testid="ego-browser-devtools-panel"
          className="shrink-0 h-[230px] flex flex-col border-t border-[var(--gs-border)] bg-[var(--gs-surface)]"
        >
          <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-3 py-1.5 text-[11px]">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "console", label: `Console (${consoleEntries.length})` },
                  { id: "snapshot", label: "语义快照 (@ref)" },
                  { id: "cdp", label: "CDP & MCP" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`ego-devtools-tab-${t.id}`}
                  onClick={() => setDevtoolsTab(t.id)}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    devtoolsTab === t.id
                      ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] border border-[var(--gs-border-strong)]"
                      : "gs-text-muted hover:text-[var(--gs-text)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {isRunning && (
                <button
                  type="button"
                  data-testid="ego-browser-stop-btn"
                  disabled={busyAction === "stop"}
                  onClick={() => void handleStop()}
                  className="gs-btn-ghost rounded-md border px-2 py-0.5 text-[10.5px] gs-text-muted hover:text-[var(--gs-text)]"
                >
                  停止内核
                </button>
              )}
              <button
                type="button"
                aria-label="收起调试面板"
                onClick={() => setDevtoolsOpen(false)}
                className="gs-icon-btn inline-flex h-5 w-5 items-center justify-center rounded gs-text-muted"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-2.5 text-[11px]">
            {devtoolsTab === "console" && (
              <div className="space-y-1 font-mono">
                {consoleEntries.length === 0 ? (
                  <div className="gs-text-muted py-4 text-center">
                    暂无页面控制台日志
                  </div>
                ) : (
                  consoleEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-start gap-2 rounded-md px-2 py-1 hover:bg-[var(--gs-surface-subtle)]"
                    >
                      <span className="gs-badge gs-badge-neutral shrink-0 px-1 py-0 text-[9.5px] uppercase">
                        {entry.level}
                      </span>
                      <span className="break-all text-[var(--gs-text)]">
                        {entry.text}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {devtoolsTab === "snapshot" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="gs-text-muted">
                    {snapshot
                      ? `已提取 ${snapshot.nodes.length} 个语义节点 · 点击 @ref 可直接操控元素`
                      : "点击「刷新快照」从当前页面无障碍树提取 @ref 节点"}
                  </span>
                  <button
                    type="button"
                    data-testid="ego-snapshot-refresh-btn"
                    disabled={!isRunning || busyAction === "snapshot"}
                    onClick={() => void handleCaptureSnapshot()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px]"
                  >
                    <StudioIcon name="refresh" size="xs" />
                    <span>刷新快照</span>
                  </button>
                </div>
                {snapshot && (
                  <div className="space-y-1">
                    {snapshot.nodes.slice(0, 60).map((node) => (
                      <div
                        key={node.ref}
                        className="flex items-center justify-between gap-2 rounded-md border border-[var(--gs-hairline)] px-2 py-1"
                      >
                        <div className="min-w-0 truncate font-mono text-[10.5px]">
                          <span className="font-semibold text-[var(--gs-text)] mr-1.5">
                            {node.ref}
                          </span>
                          <span className="gs-text-muted mr-1.5">{node.role}</span>
                          <span>{node.name || "(无文本)"}</span>
                        </div>
                        {node.interactive && (
                          <button
                            type="button"
                            onClick={() => void handleClickSnapshotRef(node.ref)}
                            className="gs-btn-ghost shrink-0 rounded border px-1.5 py-0.5 text-[10px]"
                          >
                            点击
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {devtoolsTab === "cdp" && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="ego-cdp-method-input"
                      value={cdpMethod}
                      onChange={(e) => setCdpMethod(e.target.value)}
                      placeholder="CDP 方法名，如 Runtime.evaluate"
                      className="gs-input h-7 flex-1 rounded-md border px-2 text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      data-testid="ego-cdp-run-btn"
                      disabled={!isRunning || busyAction === "cdp" || !cdpMethod.trim()}
                      onClick={() => void handleRunCdp()}
                      className="gs-btn-primary rounded-md px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
                    >
                      执行 CDP
                    </button>
                  </div>
                  <textarea
                    data-testid="ego-cdp-params-input"
                    rows={3}
                    value={cdpParamsText}
                    onChange={(e) => setCdpParamsText(e.target.value)}
                    className="gs-input w-full rounded-md border p-1.5 text-[10.5px] font-mono"
                  />
                  {cdpOutput && (
                    <pre
                      data-testid="ego-cdp-output"
                      className="max-h-24 overflow-auto rounded-md bg-[var(--gs-surface-subtle)] p-2 text-[10px] font-mono"
                    >
                      {cdpOutput}
                    </pre>
                  )}
                </div>

                <div className="gs-surface-subtle rounded-lg border border-[var(--gs-border)] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--gs-text)]">
                      MCP 服务 ({status?.mcp.serverName ?? "gs-ego-browser"})
                    </span>
                    <button
                      type="button"
                      data-testid="ego-mcp-copy-btn"
                      onClick={() => void handleCopyMcpEndpoint()}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px]"
                    >
                      <StudioIcon name={copiedMcp ? "check" : "copy"} size="xs" />
                      <span>{copiedMcp ? "已复制端点" : "复制 MCP 端点"}</span>
                    </button>
                  </div>
                  <div className="text-[10.5px] gs-text-muted">
                    已向 Worker/QA 自动挂载 {status?.mcp.toolCount ?? 0} 个浏览器工具（总控隔离不注入）。
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {(status?.mcp.tools ?? []).slice(0, 8).map((tool) => (
                      <span
                        key={tool.name}
                        className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] font-mono"
                      >
                        {tool.name.replace(/^ego_browser_/, "")}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 桌面端并排停靠 / 移动端抽屉承载壳（严守 CONSTRAINTS §1 非遮挡三栏停靠几何） */
export function EgoBrowserDockDrawer() {
  const {
    egoBrowserDockOpen,
    egoBrowserExpanded,
    egoBrowserTargetUrl,
    closeEgoBrowser,
    toggleEgoBrowserExpanded,
    openSettings,
    effectiveRightPanelWidth,
    rightPanelMaxAllowed,
    setRightPanelWidth,
    resetRightPanelWidth,
  } = useStudio();

  const [isResizing, setIsResizing] = useState(false);

  if (!egoBrowserDockOpen) {
    return null;
  }

  const panelWidth = Math.max(
    MIN_RIGHT_PANEL_WIDTH,
    Math.min(
      rightPanelMaxAllowed,
      egoBrowserExpanded ? rightPanelMaxAllowed : effectiveRightPanelWidth,
    ),
  );

  return (
    <aside
      data-testid="ego-browser-dock-drawer"
      aria-label="Ego Light 内嵌浏览器"
      style={
        {
          "--gs-right-panel-w": `${panelWidth}px`,
        } as CSSProperties
      }
      className="gs-right-dock-panel fixed inset-0 z-40 flex flex-col bg-[var(--gs-surface)] lg:static lg:inset-auto lg:z-auto lg:h-full lg:w-[var(--gs-right-panel-w)] lg:shrink-0 lg:border-l lg:border-[var(--gs-border)]"
    >
      <div className="hidden lg:block">
        <PanelResizeHandle
          side="right"
          testId="ego-browser-resize-handle"
          ariaLabel="调整内嵌浏览器宽度"
          width={panelWidth}
          minWidth={MIN_RIGHT_PANEL_WIDTH}
          maxWidth={rightPanelMaxAllowed}
          defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
          onWidthChange={setRightPanelWidth}
          onReset={resetRightPanelWidth}
          onResizeStart={() => setIsResizing(true)}
          onResizeEnd={() => setIsResizing(false)}
        />
      </div>
      <div
        className={`flex flex-1 min-h-0 flex-col overflow-hidden ${
          isResizing ? "pointer-events-none select-none" : ""
        }`}
      >
        <EgoBrowserWorkspace
          variant={egoBrowserExpanded ? "full" : "docked"}
          initialUrl={egoBrowserTargetUrl}
          onClose={closeEgoBrowser}
          onToggleExpand={toggleEgoBrowserExpanded}
          onOpenPluginStore={() => {
            closeEgoBrowser();
            openSettings("plugins", "plugin-store");
          }}
        />
      </div>
    </aside>
  );
}
