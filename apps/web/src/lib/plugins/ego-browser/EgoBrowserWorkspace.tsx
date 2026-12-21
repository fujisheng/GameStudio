import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CompositionEvent as ReactCompositionEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_USER_SPACE_ID,
  type EgoBrowserClientWsMessage,
  type EgoBrowserConsoleEntry,
  type EgoBrowserServerWsEvent,
  type EgoBrowserSnapshot,
  type EgoBrowserSpace,
  type EgoBrowserStatusResponse,
  type EgoBrowserViewportPreset,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import {
  isConnectedToLocalDesktopServer,
  isElectronRuntime,
  listenElectronBrowserEvents,
  sendElectronBrowserDirectAction,
} from "../../runtime";
import { setPluginUtilityBadge } from "../registry";
import {
  egoBrowserApi,
  resolveEgoBrowserMcpEndpoint,
  resolveEgoBrowserWsUrl,
} from "./api";
import { syncElectronBrowserBridge } from "./electron-bridge";
import { useElectronBrowserSlot } from "./useElectronBrowserSlot";

type DevToolsTab = "console" | "snapshot" | "cdp" | "instance";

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

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface EgoBrowserWorkspaceProps {
  variant: "docked" | "full";
  active?: boolean;
  initialUrl?: string | null;
  navigationNonce?: number;
  onClose?: () => void;
  onToggleExpand?: () => void;
  onOpenPluginStore?: () => void;
}

/** Ego Light 插件自有独立浏览器表现层（Electron 原生直渲 WebContentsView / Web 端 CDP 串流双模） */
export function EgoBrowserWorkspace({
  variant,
  active = true,
  initialUrl,
  navigationNonce,
  onClose,
  onToggleExpand,
  onOpenPluginStore,
}: EgoBrowserWorkspaceProps) {
  const [status, setStatus] = useState<EgoBrowserStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [lastFrameInfo, setLastFrameInfo] = useState<{
    width: number;
    height: number;
    ts: number;
  } | null>(null);

  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const [nativeDevToolsOpen, setNativeDevToolsOpen] = useState(false);
  const [devtoolsTab, setDevtoolsTab] = useState<DevToolsTab>("console");
  const [consoleEntries, setConsoleEntries] = useState<EgoBrowserConsoleEntry[]>([]);
  const [snapshot, setSnapshot] = useState<EgoBrowserSnapshot | null>(null);
  const [cdpMethod, setCdpMethod] = useState("Runtime.evaluate");
  const [cdpParamsText, setCdpParamsText] = useState(
    '{\n  "expression": "document.title",\n  "returnByValue": true\n}',
  );
  const [cdpOutput, setCdpOutput] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const directSlotRef = useRef<HTMLDivElement | null>(null);
  const nativeDevToolsSlotRef = useRef<HTMLDivElement | null>(null);
  const urlInputFocusedRef = useRef(false);
  const bridgeRetryAttemptedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const lastMoveSentAtRef = useRef(0);
  const lastInitialUrlAppliedRef = useRef<string | null>(null);
  const lastSyncedUrlKeyRef = useRef<string | null>(null);
  const autoLaunchAttemptedRef = useRef(false);
  const stoppedByUserRef = useRef(false);

  const spaces = useMemo<EgoBrowserSpace[]>(() => {
    if (status?.spaces && status.spaces.length > 0) {
      return status.spaces;
    }
    return [
      {
        id: EGO_BROWSER_USER_SPACE_ID,
        name: "我的空间",
        kind: "user",
        ownership: "user",
        status: "active",
        isolated: false,
        browserContextId: null,
        activeTabId: status?.activeTabId ?? null,
        tabs: status?.tabs ?? [],
        handoffReason: null,
        userTakeoverActive: false,
        createdAt: 0,
        updatedAt: 0,
      },
    ];
  }, [status]);

  const watchedSpaceId = status?.watchedSpaceId ?? EGO_BROWSER_USER_SPACE_ID;
  const watchedSpace = useMemo(
    () => spaces.find((s) => s.id === watchedSpaceId) ?? spaces[0] ?? null,
    [spaces, watchedSpaceId],
  );
  const isAgentSpace = watchedSpace?.kind === "agent";
  const isHandoffOrTakeover =
    isAgentSpace && watchedSpace?.ownership === "agentDelegatedToUser";
  const isTakeoverInteractive =
    isHandoffOrTakeover && Boolean(watchedSpace?.userTakeoverActive);
  const isReadOnlyWatch = isAgentSpace && !isTakeoverInteractive;
  const pendingHandoffSpaces = useMemo(
    () =>
      spaces.filter(
        (s) =>
          s.kind === "agent" &&
          s.status === "handoff_pending" &&
          s.ownership === "agentDelegatedToUser",
      ),
    [spaces],
  );
  const pendingHandoffCount =
    status?.pendingHandoffCount ?? pendingHandoffSpaces.length;
  const firstOtherPendingHandoff = useMemo(
    () => pendingHandoffSpaces.find((s) => s.id !== watchedSpaceId) ?? null,
    [pendingHandoffSpaces, watchedSpaceId],
  );

  const activeTab = useMemo(
    () =>
      status?.tabs.find((t) => t.id === status.activeTabId) ??
      status?.tabs[0] ??
      null,
    [status],
  );
  const isElectronLocal =
    isElectronRuntime() && isConnectedToLocalDesktopServer();
  const isDirectRenderMode = isElectronLocal && status?.renderMode === "direct";
  const isRunning = Boolean(status?.running);
  const { overlayBlocked, frozenDataUrl } = useElectronBrowserSlot({
    enabled: Boolean(isDirectRenderMode && status?.pluginEnabled && isRunning),
    active,
    slotRef: directSlotRef,
    devToolsSlotRef: nativeDevToolsSlotRef,
    devToolsOpen: nativeDevToolsOpen,
    borderRadius: 10,
  });

  useEffect(() => {
    if (!status?.pluginEnabled || !isRunning) {
      setNativeDevToolsOpen(false);
    }
  }, [status?.pluginEnabled, isRunning]);

  useEffect(() => {
    if (!isElectronLocal) return;
    return listenElectronBrowserEvents((ev) => {
      if (ev.kind === "devtools_changed" && typeof ev.payload?.open === "boolean") {
        setNativeDevToolsOpen(ev.payload.open);
      }
    });
  }, [isElectronLocal]);

  useEffect(() => {
    if (activeTab?.url && !urlInputFocusedRef.current) {
      setUrlInput(activeTab.url);
    }
  }, [activeTab?.id, activeTab?.url]);

  useEffect(() => {
    setPluginUtilityBadge(
      EGO_BROWSER_PLUGIN_ID,
      status?.pluginEnabled && pendingHandoffCount > 0
        ? {
            count: pendingHandoffCount,
            tone: "warning",
            label: `${pendingHandoffCount} 个 AI 浏览空间待接管`,
          }
        : null,
    );
  }, [pendingHandoffCount, status?.pluginEnabled]);

  const refreshStatus = useCallback(async () => {
    setErrorMsg(null);
    try {
      if (isElectronLocal && !bridgeRetryAttemptedRef.current) {
        bridgeRetryAttemptedRef.current = true;
        await syncElectronBrowserBridge();
      }
      let next = await egoBrowserApi.getStatus();
      if (isElectronLocal && next.engineMode !== "electron-native") {
        const synced = await syncElectronBrowserBridge();
        if (synced) {
          next = await egoBrowserApi.getStatus();
        }
      }
      setStatus(next);
      const curTab =
        next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (curTab?.url) {
        setUrlInput(curTab.url);
      }
      return next;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "读取独立浏览器插件状态失败",
      );
      return null;
    } finally {
      setLoading(false);
    }
  }, [isElectronLocal]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!status || !status.pluginEnabled) return;
    const cleanUrl = initialUrl?.trim();

    if (cleanUrl) {
      const navKey = `${cleanUrl}::${navigationNonce ?? 0}`;
      if (lastSyncedUrlKeyRef.current !== navKey) {
        lastSyncedUrlKeyRef.current = navKey;
        setUrlInput(cleanUrl);
      }
      if (lastInitialUrlAppliedRef.current === navKey) return;
      lastInitialUrlAppliedRef.current = navKey;
      autoLaunchAttemptedRef.current = true;
      stoppedByUserRef.current = false;
      setUrlInput(cleanUrl);
      setErrorMsg(null);
      setBusyAction(status.running ? "navigate" : "launch");
      void (status.running
        ? (async () => {
            if ((status.watchedSpaceId ?? EGO_BROWSER_USER_SPACE_ID) !== EGO_BROWSER_USER_SPACE_ID) {
              await egoBrowserApi.watchSpace(EGO_BROWSER_USER_SPACE_ID);
            }
            return egoBrowserApi.navigate({
              url: cleanUrl,
              spaceId: EGO_BROWSER_USER_SPACE_ID,
            });
          })()
        : egoBrowserApi.launch({ url: cleanUrl, autoProvision: true })
      )
        .then((next) => setStatus(next))
        .catch((err) =>
          setErrorMsg(err instanceof Error ? err.message : "启动或导航失败"),
        )
        .finally(() => setBusyAction(null));
      return;
    }

    if (
      !status.running &&
      status.status !== "starting" &&
      !autoLaunchAttemptedRef.current &&
      !stoppedByUserRef.current
    ) {
      autoLaunchAttemptedRef.current = true;
      setErrorMsg(null);
      setBusyAction("launch");
      void egoBrowserApi
        .launch({ autoProvision: true })
        .then((next) => {
          setStatus(next);
          const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
          if (cur?.url) setUrlInput((prev) => prev || cur.url);
        })
        .catch((err) =>
          setErrorMsg(err instanceof Error ? err.message : "自动启动独立浏览器失败"),
        )
        .finally(() => setBusyAction(null));
    }
  }, [initialUrl, navigationNonce, status]);

  useEffect(() => {
    if (!status?.pluginEnabled) {
      setWsConnected(false);
      return;
    }
    if (typeof WebSocket === "undefined") {
      return;
    }

    let closed = false;
    const ws = new WebSocket(
      resolveEgoBrowserWsUrl({ eventsOnly: isDirectRenderMode }),
    );
    wsRef.current = ws;

    ws.onopen = () => {
      if (!closed) setWsConnected(true);
    };
    ws.onclose = () => {
      if (!closed) setWsConnected(false);
    };
    ws.onerror = () => {
      if (!closed) setWsConnected(false);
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
      if (parsed.type === "space_handoff") {
        setStatus((prev) => {
          if (!prev) return prev;
          const prevSpaces = prev.spaces ?? [];
          const exists = prevSpaces.some((s) => s.id === parsed.space.id);
          const nextSpaces = exists
            ? prevSpaces.map((s) => (s.id === parsed.space.id ? parsed.space : s))
            : [...prevSpaces, parsed.space];
          const nextPending = nextSpaces.filter(
            (s) =>
              s.kind === "agent" &&
              s.status === "handoff_pending" &&
              s.ownership === "agentDelegatedToUser",
          ).length;
          return {
            ...prev,
            spaces: nextSpaces,
            pendingHandoffCount: nextPending,
          };
        });
        setNoticeMsg(`AI 空间「${parsed.space.name}」请求接管：${parsed.reason}`);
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
          if (
            canvas.width !== img.naturalWidth ||
            canvas.height !== img.naturalHeight
          ) {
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
  }, [status?.pluginEnabled, isDirectRenderMode]);

  useEffect(() => {
    if (!devtoolsOpen || devtoolsTab !== "console" || !status?.pluginEnabled) {
      return;
    }
    void egoBrowserApi
      .getConsole(100)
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
    if (isReadOnlyWatch) return;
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
    if (isReadOnlyWatch) return;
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
    if (isReadOnlyWatch) return;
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
    if (isReadOnlyWatch) return;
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
    if (isReadOnlyWatch) return;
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
    if (isReadOnlyWatch) return;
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

  const handleCanvasCompositionEnd = (
    e: ReactCompositionEvent<HTMLCanvasElement>,
  ) => {
    if (isReadOnlyWatch) return;
    if (e.data) {
      sendWs({ type: "insert_text", text: e.data });
    }
  };

  const handleWatchSpace = async (spaceId: string) => {
    setBusyAction(`watch:${spaceId}`);
    setErrorMsg(null);
    setLastFrameInfo(null);
    try {
      const next = await egoBrowserApi.watchSpace(spaceId);
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "切换浏览空间失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleTakeOverSpace = async (spaceId: string) => {
    setBusyAction(`takeover:${spaceId}`);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await egoBrowserApi.takeOverSpace(spaceId);
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
      setNoticeMsg("已接管该 AI 空间，可直接操作页面；完成后请点击「完成并交回 AI」。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "接管 AI 空间失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleHandBackSpace = async (spaceId: string) => {
    setBusyAction(`handback:${spaceId}`);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await egoBrowserApi.handBackSpace(spaceId);
      setStatus(next);
      setNoticeMsg("已交回 AI，后台任务可继续执行。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "交回 AI 失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunch = async (targetUrl?: string) => {
    stoppedByUserRef.current = false;
    autoLaunchAttemptedRef.current = true;
    setBusyAction("launch");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await egoBrowserApi.launch({
        url: targetUrl?.trim() || urlInput.trim() || undefined,
        autoProvision: true,
      });
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动独立浏览器失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleStop = async () => {
    stoppedByUserRef.current = true;
    setBusyAction("stop");
    setErrorMsg(null);
    try {
      const next = await egoBrowserApi.stop();
      setStatus(next);
      setLastFrameInfo(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "停止独立实例失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleLoginWindow = async () => {
    const isHeaded = status?.mode === "headed" && status?.running;
    setBusyAction(isHeaded ? "login_close" : "login_open");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = isHeaded
        ? await egoBrowserApi.closeLoginWindow()
        : await egoBrowserApi.openLoginWindow(activeTab?.url && activeTab.url !== "about:blank" ? activeTab.url : undefined);
      setStatus(next);
      setNoticeMsg(
        isHeaded
          ? "已返回后台无头运行。"
          : "已打开可见登录窗口，完成登录后点击「返回后台运行」。",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "切换登录窗口失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetProfile = async () => {
    setBusyAction("reset_profile");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await egoBrowserApi.resetProfile();
      setStatus(res.status);
      setLastFrameInfo(null);
      setConsoleEntries([]);
      setNoticeMsg("已重置独立 Profile 与缓存，未影响本机任何浏览器数据。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "重置独立 Profile 失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveRuntime = async () => {
    setBusyAction("remove_runtime");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const next = await egoBrowserApi.removeRuntime();
      setStatus(next);
      setLastFrameInfo(null);
      setNoticeMsg("已清理插件专属目录中的独立内核文件。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "清理独立内核失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleNavigateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnlyWatch) return;
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    stoppedByUserRef.current = false;
    setBusyAction("navigate");
    setErrorMsg(null);
    try {
      const next = status?.running
        ? await egoBrowserApi.navigate({ url: trimmed, spaceId: watchedSpaceId })
        : await egoBrowserApi.launch({ url: trimmed, autoProvision: true });
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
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
      const next = await egoBrowserApi.setViewport({
        width: spec.width,
        height: spec.height,
        deviceScaleFactor: spec.deviceScaleFactor,
        preset,
        spaceId: watchedSpaceId,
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
      const snap = await egoBrowserApi.captureSnapshot(undefined, watchedSpaceId);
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
    if (isReadOnlyWatch) return;
    setBusyAction("interact");
    setErrorMsg(null);
    try {
      await egoBrowserApi.interact({
        action: "click",
        target: ref,
        spaceId: watchedSpaceId,
      });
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
      const parsedParams = cdpParamsText.trim()
        ? (JSON.parse(cdpParamsText) as Record<string, unknown>)
        : undefined;
      const res = await egoBrowserApi.sendCdp({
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

  const handleCopyMcpEndpoint = async () => {
    const endpoint = resolveEgoBrowserMcpEndpoint(status?.mcp.httpEndpointPath);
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
        <span>正在检查插件独立浏览器运行时…</span>
      </div>
    );
  }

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
              「Ego Light 内嵌浏览器」插件未安装或已禁用
            </h3>
            <p className="text-xs gs-text-muted leading-relaxed">
              请在设置中心的「插件与扩展」安装并启用 {EGO_BROWSER_PLUGIN_ID}，即可使用插件自有独立隔离浏览器实例与 Worker MCP 能力。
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
                <span>前往插件商店</span>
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

  const runtime = status?.runtime;
  const isRuntimeReady = Boolean(runtime?.ready);
  const isProvisioning =
    runtime?.status === "downloading" || runtime?.status === "extracting";
  const isHeaded = isRunning && status?.mode === "headed";
  const isStarting =
    isProvisioning || status?.status === "starting" || busyAction === "launch";
  const hasBootError =
    !isRunning &&
    !isStarting &&
    Boolean(
      status?.status === "error" ||
        runtime?.status === "error" ||
        errorMsg ||
        status?.error ||
        runtime?.error,
    );

  const statusPillLabel = isRunning
    ? isHeaded
      ? "登录窗口"
      : isDirectRenderMode
        ? "原生直渲 · 在线"
        : wsConnected
          ? "独立内核 · 在线"
          : "独立内核 · 运行中"
    : isProvisioning
      ? `${runtime?.status === "extracting" ? "解压中" : "下载内核"} ${Math.round(runtime?.progressPercent ?? 0)}%`
      : isStarting
        ? "正在启动…"
        : hasBootError
          ? "启动异常"
          : isRuntimeReady
            ? "独立内核 · 已就绪"
            : "准备中";

  return (
    <div
      data-testid="ego-browser-workspace"
      data-variant={variant}
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)] text-[var(--gs-text)]"
    >
      {/* 1. 极简顶栏 */}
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
            {statusPillLabel}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="ego-browser-login-window-btn"
            disabled={busyAction === "login_open" || busyAction === "login_close"}
            title={isHeaded ? "返回后台运行" : "打开可见登录窗口"}
            onClick={() => void handleToggleLoginWindow()}
            className={`gs-icon-btn inline-flex h-7 items-center gap-1 rounded-lg border px-1.5 text-[10.5px] font-medium transition disabled:opacity-50 ${
              isHeaded
                ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]"
                : "border-transparent gs-text-muted"
            }`}
          >
            <StudioIcon name="external-link" size="xs" />
            <span className="hidden xl:inline">{isHeaded ? "返回后台" : "登录窗口"}</span>
          </button>
          {isDirectRenderMode && isRunning && (
            <button
              type="button"
              data-testid="ego-native-devtools-toggle"
              title="切换内置 Chrome DevTools"
              aria-pressed={nativeDevToolsOpen}
              onClick={() => setNativeDevToolsOpen((v) => !v)}
              className={`gs-icon-btn inline-flex h-7 items-center gap-1 rounded-lg border px-1.5 text-[10.5px] font-medium transition ${
                nativeDevToolsOpen
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]"
                  : "border-transparent gs-text-muted"
              }`}
            >
              <StudioIcon name="terminal" size="xs" />
              <span className="hidden xl:inline">DevTools</span>
            </button>
          )}
          <button
            type="button"
            data-testid="ego-devtools-toggle"
            title="Console / 语义快照 / CDP & MCP / 独立实例"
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
              aria-label="关闭独立内嵌浏览器"
              onClick={onClose}
              className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted transition"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          )}
        </div>
      </div>

      {/* 1.5 浏览空间切换栏（我的空间 / AI 后台空间） */}
      {status && (
        <div
          data-testid="ego-browser-space-bar"
          className="shrink-0 flex items-center gap-1 overflow-x-auto border-b border-[var(--gs-hairline)] bg-[var(--gs-surface)] px-2 py-1"
        >
          {spaces.map((space) => {
            const isWatched = space.id === watchedSpaceId;
            const isFinished = space.status === "finished";
            const isPendingHandoff =
              space.kind === "agent" &&
              space.ownership === "agentDelegatedToUser" &&
              !space.userTakeoverActive;
            const isTakenOver =
              space.kind === "agent" &&
              space.ownership === "agentDelegatedToUser" &&
              space.userTakeoverActive;
            const badgeText =
              space.kind === "user"
                ? null
                : isFinished
                  ? "已完成"
                  : isPendingHandoff
                    ? "待接管"
                    : isTakenOver
                      ? "已接管"
                      : "AI 运行中";
            const dotClass = isFinished
              ? "bg-[var(--gs-text-subtle)]"
              : isPendingHandoff
                ? "bg-[var(--gs-warning)]"
                : "bg-[var(--gs-accent)]";

            return (
              <button
                key={space.id}
                type="button"
                disabled={isFinished}
                data-testid={`ego-space-pill-${space.id}`}
                data-active={isWatched ? "true" : "false"}
                data-space-status={space.status}
                data-ownership={space.ownership}
                title={space.handoffReason ?? space.name}
                onClick={() => void handleWatchSpace(space.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition disabled:opacity-55 ${
                  isWatched
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                    : "border-transparent gs-text-muted hover:bg-[var(--gs-surface-subtle)]/70 hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name={space.kind === "user" ? "user" : "bot"}
                  size="xs"
                />
                <span className="truncate max-w-[120px]">{space.name}</span>
                {badgeText && (
                  <span className="inline-flex items-center gap-1 text-[10px] gs-text-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    <span>{badgeText}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 1.6 跨空间待接管提醒条 */}
      {firstOtherPendingHandoff && (
        <div
          data-testid="ego-browser-pending-handoff-notice"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <StudioIcon name="alert-triangle" size="xs" tone="warning" className="shrink-0" />
            <span className="truncate text-[var(--gs-text)]">
              AI 空间「{firstOtherPendingHandoff.name}」待接管：
              {firstOtherPendingHandoff.handoffReason ?? "需要人工协助"}
            </span>
          </div>
          <button
            type="button"
            data-testid="ego-pending-handoff-takeover-btn"
            disabled={busyAction === `takeover:${firstOtherPendingHandoff.id}`}
            onClick={() => void handleTakeOverSpace(firstOtherPendingHandoff.id)}
            className="gs-btn-primary shrink-0 rounded-md px-2.5 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
          >
            接管
          </button>
        </div>
      )}

      {/* 2. 标签页条 */}
      {status && status.tabs.length > 0 && (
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
                  void egoBrowserApi.activateTab(tab.id, watchedSpaceId).then((next) => {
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
                disabled={isReadOnlyWatch}
                onClick={() =>
                  void egoBrowserApi.closeTab(tab.id).then((next) => setStatus(next))
                }
                className="opacity-60 hover:opacity-100 shrink-0 disabled:opacity-25"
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
            disabled={isReadOnlyWatch}
            onClick={() =>
              void egoBrowserApi
                .createTab({ spaceId: watchedSpaceId })
                .then((next) => setStatus(next))
            }
            className="gs-icon-btn inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
          >
            <StudioIcon name="plus" size="xs" />
          </button>
        </div>
      )}

      {/* 3. 地址栏与导航控制条 */}
      <form
        onSubmit={(e) => void handleNavigateSubmit(e)}
        className="shrink-0 flex items-center gap-1.5 border-b border-[var(--gs-border)] px-2.5 py-1.5"
      >
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-label="后退"
            disabled={!isRunning || isReadOnlyWatch || !activeTab?.canGoBack}
            onClick={() =>
              void egoBrowserApi
                .goBack(undefined, watchedSpaceId)
                .then((next) => setStatus(next))
            }
            className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
          >
            <StudioIcon name="arrow-left" size="xs" />
          </button>
          <button
            type="button"
            aria-label="前进"
            disabled={!isRunning || isReadOnlyWatch || !activeTab?.canGoForward}
            onClick={() =>
              void egoBrowserApi
                .goForward(undefined, watchedSpaceId)
                .then((next) => setStatus(next))
            }
            className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
          >
            <StudioIcon name="arrow-right" size="xs" />
          </button>
          <button
            type="button"
            aria-label={isDirectRenderMode && activeTab?.loading ? "停止加载" : "刷新"}
            disabled={!isRunning || isReadOnlyWatch}
            onClick={() => {
              if (isDirectRenderMode && activeTab?.loading) {
                void sendElectronBrowserDirectAction({ action: "stop" });
                return;
              }
              void egoBrowserApi
                .reload(undefined, watchedSpaceId)
                .then((next) => setStatus(next));
            }}
            className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted disabled:opacity-35"
          >
            <StudioIcon
              name={isDirectRenderMode && activeTab?.loading ? "close" : "refresh"}
              size="xs"
              spin={busyAction === "navigate"}
            />
          </button>
        </div>

        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            data-testid="ego-browser-url-input"
            aria-label="浏览器地址栏"
            disabled={isReadOnlyWatch}
            placeholder="输入 URL（如 http://127.0.0.1:3900 或 https://…）"
            value={urlInput}
            onFocus={() => {
              urlInputFocusedRef.current = true;
            }}
            onBlur={() => {
              urlInputFocusedRef.current = false;
            }}
            onChange={(e) => setUrlInput(e.target.value)}
            className="gs-input h-7.5 w-full rounded-full border px-3 pr-14 text-xs font-mono disabled:opacity-60"
          />
          <button
            type="submit"
            data-testid="ego-browser-go-btn"
            disabled={isReadOnlyWatch || busyAction === "navigate" || !urlInput.trim()}
            className="gs-btn-ghost absolute right-1 top-1/2 -translate-y-1/2 rounded-full px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-40"
          >
            前往
          </button>
        </div>

        {isRunning && (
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

        {isRunning && (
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

      {(errorMsg || noticeMsg) && (
        <div className="shrink-0 border-b border-[var(--gs-border)] px-3 py-1.5 text-[11px]">
          {errorMsg ? (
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
          ) : (
            <div className="gs-callout flex items-center justify-between gap-2 rounded-lg px-2.5 py-1">
              <span className="truncate">{noticeMsg}</span>
              <button
                type="button"
                onClick={() => setNoticeMsg(null)}
                className="shrink-0 gs-text-muted hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4. 主舞台区（零点击自动准备并启动，无手动拦截卡） */}
      {isHandoffOrTakeover && watchedSpace && (
        <div
          data-testid="ego-browser-handoff-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px]"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <StudioIcon
              name={isTakeoverInteractive ? "user-check" : "alert-triangle"}
              size="xs"
              tone={isTakeoverInteractive ? "primary" : "warning"}
              className="mt-0.5 shrink-0"
            />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-[var(--gs-text)]">
                {isTakeoverInteractive ? "已接管 · 可直接交互" : "AI 请求接管（待接管）"}
              </div>
              {watchedSpace.handoffReason && (
                <div className="text-[10.5px] gs-text-muted break-words">
                  {watchedSpace.handoffReason}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isTakeoverInteractive && (
              <button
                type="button"
                data-testid="ego-space-takeover-btn"
                disabled={busyAction === `takeover:${watchedSpace.id}`}
                onClick={() => void handleTakeOverSpace(watchedSpace.id)}
                className="gs-btn-primary rounded-md px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
              >
                接管
              </button>
            )}
            <button
              type="button"
              data-testid="ego-handoff-open-window-btn"
              disabled={busyAction === "login_open"}
              onClick={() =>
                void egoBrowserApi
                  .openLoginWindow(
                    activeTab?.url && activeTab.url !== "about:blank"
                      ? activeTab.url
                      : undefined,
                  )
                  .then((next) => {
                    setStatus(next);
                    setNoticeMsg("已打开独立可见浏览器窗口，完成操作后可返回后台或交回 AI。");
                  })
                  .catch((err) =>
                    setErrorMsg(
                      err instanceof Error ? err.message : "打开浏览器窗口失败",
                    ),
                  )
              }
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>打开浏览器窗口</span>
            </button>
            <button
              type="button"
              data-testid="ego-space-handback-btn"
              disabled={busyAction === `handback:${watchedSpace.id}`}
              onClick={() => void handleHandBackSpace(watchedSpace.id)}
              className="gs-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
            >
              <StudioIcon name="check" size="xs" />
              <span>完成并交回 AI</span>
            </button>
          </div>
        </div>
      )}

      {!isHandoffOrTakeover && isReadOnlyWatch && watchedSpace && (
        <div
          data-testid="ego-browser-readonly-bar"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
        >
          <div className="flex items-center gap-1.5 min-w-0 gs-text-muted">
            <StudioIcon name="eye" size="xs" className="shrink-0" />
            <span className="truncate">
              AI 后台运行中 · 只读观摩（输入已锁定）
            </span>
          </div>
          <button
            type="button"
            data-testid="ego-space-takeover-btn"
            disabled={busyAction === `takeover:${watchedSpace.id}`}
            onClick={() => void handleTakeOverSpace(watchedSpace.id)}
            className="gs-btn-ghost shrink-0 rounded-md border px-2.5 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
          >
            接管
          </button>
        </div>
      )}

      {isHeaded && (
        <div
          data-testid="ego-browser-headed-banner"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
        >
          <span className="truncate text-[var(--gs-text)]">
            当前正在独立可见登录窗口中运行，完成登录或 2FA 后可返回后台继续预览。
          </span>
          <button
            type="button"
            data-testid="ego-browser-return-headless-btn"
            disabled={busyAction === "login_close"}
            onClick={() => void handleToggleLoginWindow()}
            className="gs-btn-primary shrink-0 rounded-md px-2.5 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
          >
            返回后台运行
          </button>
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--gs-bg)]">
        {!isRunning && hasBootError ? (
          <div
            data-testid="ego-browser-error-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-5 text-center"
          >
            <div className="max-w-sm w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3 text-left">
              <div className="flex items-start gap-2.5">
                <StudioIcon name="alert-triangle" size="md" tone="warning" className="mt-0.5 shrink-0" />
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-semibold text-[var(--gs-text)]">
                    独立浏览器启动失败
                  </div>
                  <p className="text-[11px] gs-text-muted break-all leading-relaxed">
                    {errorMsg ?? status?.error ?? runtime?.error ?? "未能准备或启动独立 Chrome for Testing 内核。"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="ego-browser-retry-btn"
                  disabled={busyAction === "launch"}
                  onClick={() => void handleLaunch()}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-50"
                >
                  <StudioIcon name="refresh" size="xs" />
                  <span>重试启动</span>
                </button>
                {onOpenPluginStore && (
                  <button
                    type="button"
                    onClick={onOpenPluginStore}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
                  >
                    <span>插件设置</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : !isRunning && stoppedByUserRef.current && !isStarting ? (
          <div
            data-testid="ego-browser-stopped-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-5 text-center"
          >
            <div className="max-w-sm w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3">
              <div className="text-xs font-medium text-[var(--gs-text)]">
                独立浏览器实例已停止
              </div>
              <button
                type="button"
                data-testid="ego-browser-launch-btn"
                disabled={busyAction === "launch"}
                onClick={() => void handleLaunch()}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                <StudioIcon name="globe" size="xs" />
                <span>重新启动</span>
              </button>
            </div>
          </div>
        ) : !isRunning ? (
          <div
            data-testid="ego-browser-starting-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
          >
            <div className="max-w-xs w-full space-y-3">
              <div className="inline-flex items-center justify-center gap-2 text-xs font-medium text-[var(--gs-text)]">
                <StudioIcon name="loader" size="sm" spin />
                <span>
                  {isProvisioning
                    ? runtime?.status === "extracting"
                      ? "正在解压独立 Chrome for Testing 内核…"
                      : "正在自动准备独立 Chrome for Testing 内核…"
                    : "正在自动启动独立隔离浏览器…"}
                </span>
              </div>
              {isProvisioning && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)]">
                    <div
                      className="h-full bg-[var(--gs-accent)] transition-all duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, runtime?.progressPercent ?? 0))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono gs-text-muted tabular-nums">
                    <span>{runtime?.source ?? "auto"}</span>
                    <span>
                      {Math.round(runtime?.progressPercent ?? 0)}%
                      {(runtime?.downloadedBytes ?? 0) > 0
                        ? ` · ${formatBytes(runtime?.downloadedBytes)}${runtime?.totalBytes ? ` / ${formatBytes(runtime.totalBytes)}` : ""}`
                        : ""}
                    </span>
                  </div>
                </div>
              )}
              <p className="text-[10.5px] gs-text-muted leading-relaxed">
                完全独立于本机已安装浏览器，运行数据保存在插件专属目录。
              </p>
            </div>
          </div>
        ) : isDirectRenderMode ? (
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--gs-bg)]">
            <div
              ref={directSlotRef}
              data-testid="ego-browser-direct-slot"
              data-render-mode="direct"
              data-readonly={isReadOnlyWatch ? "true" : "false"}
              data-overlay-blocked={overlayBlocked ? "true" : "false"}
              className="relative flex-1 min-h-0 overflow-hidden m-1.5 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-surface)]"
            >
              {frozenDataUrl && (
                <img
                  src={frozenDataUrl}
                  alt="浏览器暂停快照"
                  data-testid="ego-browser-freeze-placeholder"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
                />
              )}
            </div>
            {nativeDevToolsOpen && (
              <div
                ref={nativeDevToolsSlotRef}
                data-testid="ego-browser-native-devtools-slot"
                className="shrink-0 h-[260px] border-t border-[var(--gs-border)] bg-[var(--gs-surface)]"
              />
            )}
          </div>
        ) : (
          <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-auto p-2">
            <canvas
              ref={canvasRef}
              tabIndex={0}
              data-testid="ego-browser-canvas"
              data-readonly={isReadOnlyWatch ? "true" : "false"}
              width={status?.viewport.width ?? 1280}
              height={status?.viewport.height ?? 800}
              onMouseDown={handleCanvasMouseDown}
              onMouseUp={handleCanvasMouseUp}
              onMouseMove={handleCanvasMouseMove}
              onWheel={handleCanvasWheel}
              onKeyDown={handleCanvasKeyDown}
              onKeyUp={handleCanvasKeyUp}
              onCompositionEnd={handleCanvasCompositionEnd}
              onContextMenu={(e) => e.preventDefault()}
              className={`max-h-full max-w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] outline-none focus:ring-2 focus:ring-[var(--gs-border-strong)] ${
                isReadOnlyWatch ? "cursor-not-allowed" : "cursor-default"
              }`}
              style={{
                aspectRatio: `${status?.viewport.width ?? 1280} / ${status?.viewport.height ?? 800}`,
              }}
            />
            {!lastFrameInfo && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs gs-text-muted">
                <StudioIcon name="loader" size="sm" spin />
                <span>等待独立浏览器首帧画面…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 5. 可折叠调试与独立实例管理抽屉 */}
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
                  { id: "snapshot", label: "语义快照" },
                  { id: "cdp", label: "CDP & MCP" },
                  { id: "instance", label: "独立实例" },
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
                  停止实例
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
                      ? `已提取 ${snapshot.nodes.length} 个语义节点`
                      : "点击「刷新快照」提取可交互 @ref 节点"}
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
                    已为 Worker/QA 提供 {status?.mcp.toolCount ?? 0} 个独立浏览器工具（总控角色隔离不注入）。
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

            {devtoolsTab === "instance" && (
              <div className="space-y-2.5">
                <div className="gs-surface-subtle rounded-lg border border-[var(--gs-border)] p-2.5 space-y-1 text-[10.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">实例 ID</span>
                    <span className="font-mono text-[var(--gs-text)]">
                      {status?.instanceId ?? "未启动"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">内核目录</span>
                    <span className="font-mono text-[var(--gs-text)] truncate max-w-[260px]">
                      {runtime?.managedDir ?? "-"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">独立 Profile</span>
                    <span className="font-mono text-[var(--gs-text)] truncate max-w-[260px]">
                      {status?.profileDir ?? "-"}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="ego-profile-reset-btn"
                    disabled={busyAction === "reset_profile"}
                    onClick={() => void handleResetProfile()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  >
                    <StudioIcon name="refresh" size="xs" />
                    <span>重置独立 Profile</span>
                  </button>
                  <button
                    type="button"
                    data-testid="ego-runtime-remove-btn"
                    disabled={busyAction === "remove_runtime" || !isRuntimeReady}
                    onClick={() => void handleRemoveRuntime()}
                    className="gs-btn-danger inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  >
                    <StudioIcon name="trash" size="xs" />
                    <span>清理独立内核</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
