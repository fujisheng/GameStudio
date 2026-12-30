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
import { createPortal } from "react-dom";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  type BuiltinBrowserClientWsMessage,
  type BuiltinBrowserConsoleEntry,
  type BuiltinBrowserServerWsEvent,
  type BuiltinBrowserSnapshot,
  type BuiltinBrowserSpace,
  type BuiltinBrowserStatusResponse,
  type BuiltinBrowserViewportPreset,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { useIsCompactViewport } from "../../../components/ui/Sheet";
import {
  autofillElectronVaultCredential,
  getElectronVaultOriginMatches,
  isCapacitorRuntime,
  isConnectedToLocalDesktopServer,
  isElectronRuntime,
  listenElectronBrowserEvents,
  queryElectronOmniboxSuggestions,
  respondElectronVaultSaveOffer,
  sendElectronBrowserDirectAction,
  submitElectronHttpAuth,
  type ElectronHttpAuthRequestPayload,
  type ElectronOmniboxSuggestionItem,
  type ElectronVaultOriginHint,
  type ElectronVaultSaveOfferPayload,
} from "../../runtime";
import { setPluginUtilityBadge } from "../registry";
import {
  builtinBrowserApi,
  resolveBuiltinBrowserWsUrl,
} from "./api";
import { BrowserHttpAuthDialog } from "./BrowserHttpAuthDialog";
import { BrowserImportDialog } from "./BrowserImportDialog";
import { BrowserOverflowMenu } from "./BrowserOverflowMenu";
import { BrowserSavePasswordPrompt } from "./BrowserSavePasswordPrompt";
import { BrowserVaultDialog } from "./BrowserVaultDialog";
import { syncElectronBrowserBridge } from "./electron-bridge";
import { useElectronBrowserSlot } from "./useElectronBrowserSlot";

type DevToolsTab = "console" | "snapshot" | "cdp" | "instance";

const VIEWPORT_PRESET_SIZES: Record<
  BuiltinBrowserViewportPreset,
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

function isIgnorableNavigationError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "string") return /\bERR_ABORTED\b|\(-3\)/i.test(err);
  if (typeof err === "object") {
    const e = err as { code?: unknown; message?: unknown; errno?: unknown };
    if (e.errno === -3) return true;
    if (typeof e.code === "string" && /\bERR_ABORTED\b/i.test(e.code)) return true;
    if (typeof e.message === "string" && /\bERR_ABORTED\b|\(-3\)/i.test(e.message)) return true;
  }
  return false;
}

function formatCompactDisplayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === "about:blank") return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const cleanPath =
        parsed.pathname === "/" && !parsed.search && !parsed.hash ? "" : parsed.pathname;
      return `${parsed.host}${cleanPath}${parsed.search}${parsed.hash}`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export interface BrowserWorkspaceProps {
  variant: "docked" | "full";
  active?: boolean;
  initialUrl?: string | null;
  navigationNonce?: number;
  openInNewTab?: boolean;
  onClose?: () => void;
  onToggleExpand?: () => void;
  onOpenPluginStore?: () => void;
}

function safeExternalHttpUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function isBlankTabUrl(raw?: string | null): boolean {
  const normalized = raw?.trim().toLowerCase() ?? "";
  return (
    !normalized ||
    normalized === "about:blank" ||
    normalized === "chrome://newtab" ||
    normalized === "chrome://newtab/"
  );
}

function BrowserUnavailableFallback({
  initialUrl,
  message,
  onClose,
  onOpenPluginStore,
}: Pick<BrowserWorkspaceProps, "initialUrl" | "onClose" | "onOpenPluginStore"> & {
  message?: string | null;
}) {
  const safeUrl = safeExternalHttpUrl(initialUrl);
  return (
    <div
      data-testid="browser-unavailable-fallback"
      className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center bg-[var(--gs-surface)] text-[var(--gs-text)]"
    >
      <div className="gs-wiki-paper max-w-sm w-full rounded-2xl p-6 space-y-3.5">
        <span className="gs-empty-medallion mx-auto h-11 w-11">
          <StudioIcon name="globe" size="lg" tone="warning" />
        </span>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-[var(--gs-text-strong)]">
            内置浏览器暂时不可用
          </h3>
          <p className="text-xs gs-text-muted leading-relaxed">
            {message || "未能连接到内置浏览器服务，可直接通过系统浏览器打开目标链接。"}
          </p>
        </div>
        {safeUrl && (
          <div className="rounded-xl bg-[var(--gs-surface-subtle)] px-3 py-2 text-left text-[11px] font-mono text-[var(--gs-text-secondary)] break-all">
            {safeUrl}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {safeUrl && (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="browser-fallback-open-external"
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>在外部浏览器打开</span>
            </a>
          )}
          {onOpenPluginStore && (
            <button
              type="button"
              onClick={onOpenPluginStore}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium"
            >
              <StudioIcon name="blocks" size="xs" />
              <span>查看插件设置</span>
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="gs-btn-ghost rounded-xl border px-3 py-2 text-xs font-medium"
            >
              关闭
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** 内置独立浏览器工作区（Electron 原生直渲 / 服务端 CDP 串流双模，移动与窄屏自动切换紧凑工具栏） */
export function BrowserWorkspace(props: BrowserWorkspaceProps) {
  return <BrowserWorkspaceDesktop {...props} />;
}

function BrowserWorkspaceDesktop({
  variant,
  active = true,
  initialUrl,
  navigationNonce,
  openInNewTab = false,
  onClose,
  onOpenPluginStore,
}: BrowserWorkspaceProps) {
  const isCompactViewport = useIsCompactViewport();
  const isCompactToolbar = isCompactViewport || isCapacitorRuntime();
  const [status, setStatus] = useState<BuiltinBrowserStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [urlFocused, setUrlFocused] = useState(false);
  const [lastFrameInfo, setLastFrameInfo] = useState<{
    width: number;
    height: number;
    ts: number;
  } | null>(null);

  const [devtoolsOpen, setDevtoolsOpen] = useState(false);
  const [nativeDevToolsOpen, setNativeDevToolsOpen] = useState(false);
  const [devtoolsTab, setDevtoolsTab] = useState<DevToolsTab>("console");
  const [consoleEntries, setConsoleEntries] = useState<BuiltinBrowserConsoleEntry[]>([]);
  const [snapshot, setSnapshot] = useState<BuiltinBrowserSnapshot | null>(null);
  const [cdpMethod, setCdpMethod] = useState("Runtime.evaluate");
  const [cdpParamsText, setCdpParamsText] = useState(
    '{\n  "expression": "document.title",\n  "returnByValue": true\n}',
  );
  const [cdpOutput, setCdpOutput] = useState<string | null>(null);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);

  const [httpAuthRequest, setHttpAuthRequest] =
    useState<ElectronHttpAuthRequestPayload | null>(null);
  const [saveOffer, setSaveOffer] = useState<ElectronVaultSaveOfferPayload | null>(null);
  const [originMatches, setOriginMatches] = useState<ElectronVaultOriginHint[]>([]);
  const [autofillOpen, setAutofillOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [omniboxSuggestions, setOmniboxSuggestions] = useState<ElectronOmniboxSuggestionItem[]>([]);
  const [suggestCoords, setSuggestCoords] = useState<{ top: number; left: number; width: number }>({
    top: 40,
    left: 8,
    width: 260,
  });
  const [autofillCoords, setAutofillCoords] = useState<{ top: number; left: number }>({
    top: 44,
    left: 12,
  });

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setContainerWidth((prev) => (Math.abs(prev - w) < 2 ? prev : w));
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);
  const isNarrowDock =
    isCompactToolbar ||
    (variant === "docked" && (containerWidth === 0 || containerWidth < 460));
  const hasTabBar = Boolean(status && status.tabs.length >= 2);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const directSlotRef = useRef<HTMLDivElement | null>(null);
  const nativeDevToolsSlotRef = useRef<HTMLDivElement | null>(null);
  const omniboxWrapRef = useRef<HTMLDivElement | null>(null);
  const keyBtnRef = useRef<HTMLButtonElement | null>(null);
  const urlInputFocusedRef = useRef(false);
  const bridgeRetryAttemptedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const lastMoveSentAtRef = useRef(0);
  const lastInitialUrlAppliedRef = useRef<string | null>(null);
  const lastSyncedUrlKeyRef = useRef<string | null>(null);
  const lastActiveTabMetaRef = useRef<{ id: string | null; url: string; loading: boolean }>({
    id: null,
    url: "",
    loading: false,
  });
  const lastNavErrorRef = useRef<{ tabId: string | null; url: string } | null>(null);
  const autoLaunchAttemptedRef = useRef(false);
  const stoppedByUserRef = useRef(false);

  const spaces = useMemo<BuiltinBrowserSpace[]>(() => {
    if (status?.spaces && status.spaces.length > 0) {
      return status.spaces;
    }
    return [
      {
        id: BUILTIN_BROWSER_USER_SPACE_ID,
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

  const watchedSpaceId = status?.watchedSpaceId ?? BUILTIN_BROWSER_USER_SPACE_ID;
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
    borderRadius: 0,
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
        return;
      }
      if (ev.kind === "navigation_error_cleared") {
        const eventTabId = typeof ev.payload?.tabId === "string" ? ev.payload.tabId : null;
        if (!eventTabId || !activeTab?.id || eventTabId === activeTab.id) {
          lastNavErrorRef.current = null;
          setErrorMsg(null);
        }
        return;
      }
      if (ev.kind === "navigation_error" && ev.payload) {
        const eventTabId = typeof ev.payload.tabId === "string" ? ev.payload.tabId : null;
        const eventUrl = typeof ev.payload.url === "string" ? ev.payload.url : "";
        const msg = typeof ev.payload.message === "string" ? ev.payload.message : "";
        if (
          msg &&
          !isIgnorableNavigationError(msg) &&
          (!eventTabId || !activeTab?.id || eventTabId === activeTab.id)
        ) {
          lastNavErrorRef.current = {
            tabId: eventTabId ?? activeTab?.id ?? null,
            url: eventUrl,
          };
          setErrorMsg(msg);
        }
        return;
      }
      if (ev.kind === "http_auth_required" && ev.payload) {
        setHttpAuthRequest(ev.payload as unknown as ElectronHttpAuthRequestPayload);
        return;
      }
      if (ev.kind === "http_auth_resolved" && ev.payload?.requestId) {
        setHttpAuthRequest((prev) =>
          prev?.requestId === ev.payload?.requestId ? null : prev,
        );
        return;
      }
      if (ev.kind === "vault_save_offer" && ev.payload) {
        const offer = ev.payload as unknown as ElectronVaultSaveOfferPayload;
        if (offer.expired) {
          setSaveOffer((prev) => (prev?.offerId === offer.offerId ? null : prev));
        } else {
          setSaveOffer(offer);
        }
        return;
      }
      if (ev.kind === "vault_origin_matches" && ev.payload) {
        const matches = Array.isArray(ev.payload.matches)
          ? (ev.payload.matches as ElectronVaultOriginHint[])
          : [];
        setOriginMatches(matches);
        return;
      }
      if (ev.kind === "vault_state_changed") {
        void getElectronVaultOriginMatches(activeTab?.id)
          .then((res) => setOriginMatches(Array.isArray(res?.matches) ? res.matches : []))
          .catch(() => undefined);
      }
    });
  }, [isElectronLocal, activeTab?.id]);

  useEffect(() => {
    if (!isElectronLocal || isAgentSpace) {
      setOriginMatches([]);
      setAutofillOpen(false);
      return;
    }
    void getElectronVaultOriginMatches(activeTab?.id)
      .then((res) => setOriginMatches(Array.isArray(res?.matches) ? res.matches : []))
      .catch(() => setOriginMatches([]));
  }, [isElectronLocal, isAgentSpace, activeTab?.id, activeTab?.url, watchedSpaceId]);

  useEffect(() => {
    if (!urlFocused || !isElectronLocal || isAgentSpace) {
      setOmniboxSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void queryElectronOmniboxSuggestions(urlInput, 8)
        .then((items) => setOmniboxSuggestions(items))
        .catch(() => setOmniboxSuggestions([]));
    }, 80);
    return () => window.clearTimeout(timer);
  }, [urlFocused, urlInput, isElectronLocal, isAgentSpace]);

  useEffect(() => {
    if (!urlFocused || omniboxSuggestions.length === 0 || !omniboxWrapRef.current) return;
    const rect = omniboxWrapRef.current.getBoundingClientRect();
    setSuggestCoords({
      top: rect.bottom + 4,
      left: Math.max(8, rect.left),
      width: Math.max(200, Math.min(rect.width, (window.innerWidth || 1024) - 16)),
    });
  }, [urlFocused, omniboxSuggestions.length]);

  useEffect(() => {
    if (!autofillOpen || !keyBtnRef.current) return;
    const rect = keyBtnRef.current.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const popW = Math.min(248, vw - 16);
    setAutofillCoords({
      top: Math.max(8, rect.bottom + 6),
      left: Math.max(8, Math.min(rect.right - popW, vw - popW - 8)),
    });
  }, [autofillOpen]);

  useEffect(() => {
    if (activeTab?.url && !urlInputFocusedRef.current) {
      setUrlInput(activeTab.url);
    }
    if (activeTab) {
      lastActiveTabMetaRef.current = {
        id: activeTab.id,
        url: activeTab.url,
        loading: Boolean(activeTab.loading),
      };
    }
  }, [activeTab?.id, activeTab?.url, activeTab?.loading]);

  useEffect(() => {
    setPluginUtilityBadge(
      BUILTIN_BROWSER_PLUGIN_ID,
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
      let next = await builtinBrowserApi.getStatus();
      if (isElectronLocal && next.engineMode !== "electron-native") {
        const synced = await syncElectronBrowserBridge();
        if (synced) {
          next = await builtinBrowserApi.getStatus();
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
        err instanceof Error ? err.message : "读取内置浏览器状态失败",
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
            if ((status.watchedSpaceId ?? BUILTIN_BROWSER_USER_SPACE_ID) !== BUILTIN_BROWSER_USER_SPACE_ID) {
              await builtinBrowserApi.watchSpace(BUILTIN_BROWSER_USER_SPACE_ID);
            }
            const curTab =
              status.tabs.find((t) => t.id === status.activeTabId) ?? status.tabs[0];
            if (openInNewTab && !isBlankTabUrl(curTab?.url)) {
              return builtinBrowserApi.createTab({
                url: cleanUrl,
                spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
              });
            }
            return builtinBrowserApi.navigate({
              url: cleanUrl,
              spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
            });
          })()
        : builtinBrowserApi.launch({ url: cleanUrl, autoProvision: true })
      )
        .then((next) => setStatus(next))
        .catch((err) => {
          if (isIgnorableNavigationError(err)) {
            void refreshStatus();
            return;
          }
          setErrorMsg(err instanceof Error ? err.message : "启动或导航失败");
        })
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
      void builtinBrowserApi
        .launch({ autoProvision: true })
        .then((next) => {
          setStatus(next);
          const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
          if (cur?.url) setUrlInput((prev) => prev || cur.url);
        })
        .catch((err) =>
          setErrorMsg(err instanceof Error ? err.message : "自动启动内置浏览器失败"),
        )
        .finally(() => setBusyAction(null));
    }
  }, [initialUrl, navigationNonce, openInNewTab, status]);

  useEffect(() => {
    if (!status?.pluginEnabled) {
      return;
    }
    if (typeof WebSocket === "undefined") {
      return;
    }

    let closed = false;
    const ws = new WebSocket(
      resolveBuiltinBrowserWsUrl({ eventsOnly: isDirectRenderMode }),
    );
    wsRef.current = ws;

    ws.onmessage = (event) => {
      if (closed) return;
      let parsed: BuiltinBrowserServerWsEvent;
      try {
        parsed = JSON.parse(String(event.data)) as BuiltinBrowserServerWsEvent;
      } catch {
        return;
      }
      if (parsed.type === "state") {
        setStatus(parsed.status);
        const curTab =
          parsed.status.tabs.find((t) => t.id === parsed.status.activeTabId) ??
          parsed.status.tabs[0];
        if (curTab) {
          const prevMeta = lastActiveTabMetaRef.current;
          const urlChanged = prevMeta.id === curTab.id && prevMeta.url !== curTab.url && Boolean(curTab.url);
          const finishedLoading = prevMeta.id === curTab.id && prevMeta.loading && !curTab.loading;
          lastActiveTabMetaRef.current = {
            id: curTab.id,
            url: curTab.url,
            loading: Boolean(curTab.loading),
          };
          const navErr = lastNavErrorRef.current;
          const sameErroredPage =
            Boolean(navErr) &&
            (!navErr!.tabId || navErr!.tabId === curTab.id) &&
            Boolean(navErr!.url) &&
            curTab.url === navErr!.url;
          if (!parsed.status.error && !sameErroredPage && (urlChanged || finishedLoading)) {
            lastNavErrorRef.current = null;
            setErrorMsg(null);
          }
          if (curTab.url && !urlInputFocusedRef.current) {
            setUrlInput((prev) => (prev ? prev : curTab.url));
          }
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
    void builtinBrowserApi
      .getConsole(100)
      .then((res) => {
        if (Array.isArray(res?.entries)) {
          setConsoleEntries(res.entries);
        }
      })
      .catch(() => undefined);
  }, [devtoolsOpen, devtoolsTab, status?.pluginEnabled]);

  const sendWs = useCallback((msg: BuiltinBrowserClientWsMessage) => {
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
      const vpW = status?.viewport?.width ?? 1280;
      const vpH = status?.viewport?.height ?? 800;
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
    [status?.viewport?.width, status?.viewport?.height],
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
      const next = await builtinBrowserApi.watchSpace(spaceId);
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
      const next = await builtinBrowserApi.takeOverSpace(spaceId);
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
      const next = await builtinBrowserApi.handBackSpace(spaceId);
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
      const next = await builtinBrowserApi.launch({
        url: targetUrl?.trim() || urlInput.trim() || undefined,
        autoProvision: true,
      });
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "启动内置浏览器失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleStop = async () => {
    stoppedByUserRef.current = true;
    setBusyAction("stop");
    setErrorMsg(null);
    try {
      const next = await builtinBrowserApi.stop();
      setStatus(next);
      setLastFrameInfo(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "停止浏览器实例失败");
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
        ? await builtinBrowserApi.closeLoginWindow()
        : await builtinBrowserApi.openLoginWindow(
            activeTab?.url && activeTab.url !== "about:blank" ? activeTab.url : undefined,
          );
      setStatus(next);
      setNoticeMsg(
        isHeaded
          ? "已返回后台无头运行。"
          : "已在独立窗口打开当前页，完成后可返回后台运行。",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "切换独立窗口失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetProfile = async () => {
    setBusyAction("reset_profile");
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await builtinBrowserApi.resetProfile();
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
      const next = await builtinBrowserApi.removeRuntime();
      setStatus(next);
      setLastFrameInfo(null);
      setNoticeMsg("已清理插件专属目录中的独立内核文件。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "清理独立内核失败");
    } finally {
      setBusyAction(null);
    }
  };

  const navigateToUrl = async (rawUrl: string) => {
    if (isReadOnlyWatch) return;
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    stoppedByUserRef.current = false;
    setOmniboxSuggestions([]);
    setAutofillOpen(false);
    setBusyAction("navigate");
    setErrorMsg(null);
    try {
      const next = status?.running
        ? await builtinBrowserApi.navigate({ url: trimmed, spaceId: watchedSpaceId })
        : await builtinBrowserApi.launch({ url: trimmed, autoProvision: true });
      setStatus(next);
      const cur = next.tabs.find((t) => t.id === next.activeTabId) ?? next.tabs[0];
      if (cur?.url) setUrlInput(cur.url);
    } catch (err) {
      if (isIgnorableNavigationError(err)) {
        void refreshStatus();
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : "导航失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleNavigateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await navigateToUrl(urlInput);
  };

  const handleViewportPreset = async (preset: BuiltinBrowserViewportPreset) => {
    setBusyAction("viewport");
    setErrorMsg(null);
    try {
      const spec = VIEWPORT_PRESET_SIZES[preset];
      const next = await builtinBrowserApi.setViewport({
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
      const snap = await builtinBrowserApi.captureSnapshot(undefined, watchedSpaceId);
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
      await builtinBrowserApi.interact({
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
      const res = await builtinBrowserApi.sendCdp({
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

  const handleCopyCliHint = async () => {
    try {
      await navigator.clipboard?.writeText("gs-browser skill");
      setCopiedEndpoint(true);
      window.setTimeout(() => setCopiedEndpoint(false), 1800);
    } catch {
      // ignore
    }
  };

  if (loading && !status) {
    return (
      <div
        data-testid="browser-loading"
        className="flex flex-1 min-h-0 items-center justify-center gap-2 text-xs gs-text-muted p-6"
      >
        <StudioIcon name="loader" size="sm" spin />
        <span>正在初始化内置浏览器…</span>
      </div>
    );
  }

  if (!loading && !status && errorMsg) {
    return (
      <BrowserUnavailableFallback
        initialUrl={initialUrl}
        message={errorMsg}
        onClose={onClose}
        onOpenPluginStore={onOpenPluginStore}
      />
    );
  }

  if (status && !status.pluginEnabled) {
    const safeUrl = safeExternalHttpUrl(initialUrl);
    return (
      <div
        data-testid="browser-plugin-disabled"
        className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
      >
        <div className="gs-wiki-paper max-w-sm w-full rounded-2xl p-6 space-y-3.5">
          <span className="gs-empty-medallion mx-auto h-11 w-11">
            <StudioIcon name="globe" size="lg" tone="warning" />
          </span>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--gs-text)]">
              「内置浏览器」插件未安装或已禁用
            </h3>
            <p className="text-xs gs-text-muted leading-relaxed">
              请在设置中心的「插件与扩展」安装并启用 {BUILTIN_BROWSER_PLUGIN_ID}，即可使用内置独立隔离浏览器与 AI 空间能力。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {safeUrl && (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="browser-fallback-open-external"
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
              >
                <StudioIcon name="external-link" size="xs" />
                <span>在外部浏览器打开</span>
              </a>
            )}
            {onOpenPluginStore && (
              <button
                type="button"
                data-testid="browser-open-plugin-store"
                onClick={onOpenPluginStore}
                className={`${safeUrl ? "gs-btn-ghost border" : "gs-btn-primary"} inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold`}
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

  // 安静就绪原则：稳态运行/在线时零状态徽标；仅加载/下载/异常/独立窗口态提示
  const transientStatusLabel = isProvisioning
    ? `${runtime?.status === "extracting" ? "解压中" : "下载内核"} ${Math.round(runtime?.progressPercent ?? 0)}%`
    : isStarting
      ? "启动中…"
      : hasBootError
        ? "启动异常"
        : isHeaded
          ? "独立窗口"
          : null;

  const isHttps = /^https:\/\//i.test((activeTab?.url || urlInput).trim());
  const isPageLoading = isRunning && (Boolean(activeTab?.loading) || busyAction === "navigate");
  const omniboxValue = urlFocused ? urlInput : formatCompactDisplayUrl(urlInput);
  const safeActiveExternalUrl = safeExternalHttpUrl(activeTab?.url || urlInput || initialUrl);

  return (
    <div
      ref={workspaceRef}
      data-testid="browser-workspace"
      data-variant={variant}
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)] text-[var(--gs-text)]"
    >
      {/* 1. 唯一常驻紧凑工具栏 (桌面 h-9 / 移动 h-11，窄栏零溢出) */}
      <form
        data-testid="browser-toolbar"
        onSubmit={(e) => void handleNavigateSubmit(e)}
        className={`shrink-0 flex items-center gap-1 border-b border-[var(--gs-hairline)] px-1.5 ${
          isCompactToolbar ? "h-11" : "h-9"
        }`}
      >
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            data-testid="browser-back-btn"
            aria-label="后退"
            title="后退"
            disabled={!isRunning || isReadOnlyWatch || !activeTab?.canGoBack}
            onClick={() =>
              void builtinBrowserApi
                .goBack(undefined, watchedSpaceId)
                .then((next) => setStatus(next))
            }
            className="gs-icon-btn inline-flex h-[26px] w-[26px] items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
          >
            <StudioIcon name="arrow-left" size="xs" />
          </button>
          {!isNarrowDock && (
            <button
              type="button"
              data-testid="browser-forward-btn"
              aria-label="前进"
              title="前进"
              disabled={!isRunning || isReadOnlyWatch || !activeTab?.canGoForward}
              onClick={() =>
                void builtinBrowserApi
                  .goForward(undefined, watchedSpaceId)
                  .then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-[26px] w-[26px] items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="arrow-right" size="xs" />
            </button>
          )}
          <button
            type="button"
            data-testid="browser-reload-btn"
            aria-label={isDirectRenderMode && activeTab?.loading ? "停止加载" : "刷新"}
            title={isDirectRenderMode && activeTab?.loading ? "停止加载" : "刷新"}
            disabled={!isRunning || isReadOnlyWatch}
            onClick={() => {
              if (isDirectRenderMode && activeTab?.loading) {
                void sendElectronBrowserDirectAction({ action: "stop" });
                return;
              }
              void builtinBrowserApi
                .reload(undefined, watchedSpaceId)
                .then((next) => setStatus(next));
            }}
            className="gs-icon-btn inline-flex h-[26px] w-[26px] items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
          >
            <StudioIcon
              name={isDirectRenderMode && activeTab?.loading ? "close" : "refresh"}
              size="xs"
              spin={busyAction === "navigate"}
            />
          </button>
        </div>

        <div ref={omniboxWrapRef} className="relative flex flex-1 min-w-[120px] items-center">
          <span
            className="pointer-events-none absolute left-2 flex items-center gs-text-muted"
            aria-hidden="true"
          >
            {isStarting ? (
              <StudioIcon name="loader" size="xs" spin />
            ) : hasBootError ? (
              <StudioIcon name="alert-triangle" size="xs" tone="warning" />
            ) : (
              <StudioIcon name={isHttps ? "lock" : "globe"} size="xs" />
            )}
          </span>
          <input
            type="text"
            data-testid="browser-url-input"
            aria-label="浏览器地址栏"
            disabled={isReadOnlyWatch}
            placeholder="输入网址并回车…"
            value={omniboxValue}
            onFocus={(e) => {
              urlInputFocusedRef.current = true;
              setUrlFocused(true);
              const target = e.currentTarget;
              window.requestAnimationFrame(() => {
                target.select();
              });
            }}
            onBlur={() => {
              urlInputFocusedRef.current = false;
              setUrlFocused(false);
            }}
            onChange={(e) => setUrlInput(e.target.value)}
            className={`gs-input h-[26px] w-full min-w-0 rounded-full border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] pl-7 text-[16px] sm:text-[12px] font-mono disabled:opacity-60 ${
              !isAgentSpace && (originMatches.length > 0 || (saveOffer && !saveOffer.expired))
                ? "pr-7"
                : "pr-2.5"
            }`}
          />
          {!isAgentSpace && (originMatches.length > 0 || (saveOffer && !saveOffer.expired)) && (
            <button
              ref={keyBtnRef}
              type="button"
              data-testid="browser-omnibox-key-btn"
              aria-label="已保存账号与自动填充"
              title="点击选择已保存账号填充"
              onClick={() => setAutofillOpen((v) => !v)}
              className="absolute right-1 inline-flex h-[20px] w-[20px] items-center justify-center rounded-full text-[var(--gs-accent)] hover:bg-[var(--gs-surface)]"
            >
              <StudioIcon name="key" size="xs" />
            </button>
          )}
        </div>

        {transientStatusLabel && (
          <span
            data-testid="browser-status-indicator"
            className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[11px]"
          >
            {transientStatusLabel}
          </span>
        )}

        <div className="flex items-center gap-0.5 shrink-0">
          {isCompactToolbar && safeActiveExternalUrl && (
            <a
              href={safeActiveExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="browser-open-external-btn"
              aria-label="在系统浏览器打开"
              title="在系统浏览器打开"
              className="gs-icon-btn inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md gs-text-muted"
            >
              <StudioIcon name="external-link" size="xs" />
            </a>
          )}
          {!isCompactToolbar && !hasTabBar && (
            <button
              type="button"
              data-testid="browser-new-tab-btn"
              aria-label="新建标签页"
              title="新建标签页"
              disabled={isReadOnlyWatch}
              onClick={() =>
                void builtinBrowserApi
                  .createTab({ spaceId: watchedSpaceId })
                  .then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="plus" size="xs" />
            </button>
          )}

          <BrowserOverflowMenu
            isRunning={isRunning}
            isHeaded={isHeaded}
            isDirectRenderMode={isDirectRenderMode}
            viewportPreset={status?.viewport.preset ?? "desktop"}
            nativeDevToolsOpen={nativeDevToolsOpen}
            devtoolsOpen={devtoolsOpen}
            spaces={spaces}
            watchedSpaceId={watchedSpaceId}
            pendingHandoffCount={pendingHandoffCount}
            busyAction={busyAction}
            onSelectViewport={(preset) => void handleViewportPreset(preset)}
            onToggleLoginWindow={() => void handleToggleLoginWindow()}
            onWatchSpace={(spaceId) => void handleWatchSpace(spaceId)}
            onToggleNativeDevTools={() => setNativeDevToolsOpen((v) => !v)}
            onToggleDebugDrawer={() => setDevtoolsOpen((v) => !v)}
            onOpenImport={() => setImportOpen(true)}
            onOpenPasswords={() => setVaultOpen(true)}
            onOpenSettings={onOpenPluginStore}
            onStop={isRunning ? () => void handleStop() : undefined}
          />
        </div>
      </form>

      {/* 极细加载进度条（仅 loading 时出现） */}
      {isPageLoading && (
        <div
          data-testid="browser-loading-bar"
          className="h-[1.5px] w-full shrink-0 overflow-hidden bg-[var(--gs-hairline)]"
        >
          <div className="h-full w-2/3 bg-[var(--gs-accent)] transition-all duration-300" />
        </div>
      )}

      {/* 2. AI 浏览空间切换条（仅 spaces.length > 1 时按需出现） */}
      {status && spaces.length > 1 && (
        <div
          data-testid="browser-space-bar"
          className="shrink-0 flex h-7 items-center gap-1 overflow-x-auto bg-[var(--gs-surface)] px-1.5 border-b border-[var(--gs-hairline)]"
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
                data-testid={`browser-space-pill-${space.id}`}
                data-active={isWatched ? "true" : "false"}
                data-space-status={space.status}
                data-ownership={space.ownership}
                title={space.handoffReason ?? space.name}
                onClick={() => void handleWatchSpace(space.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition disabled:opacity-55 ${
                  isWatched
                    ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                    : "gs-text-muted hover:bg-[var(--gs-surface-subtle)]/70 hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name={space.kind === "user" ? "user" : "bot"}
                  size="xs"
                />
                <span className="truncate max-w-[120px]">{space.name}</span>
                {badgeText && (
                  <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                    <span>{badgeText}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 3. 跨空间待接管提醒条（即时出现） */}
      {firstOtherPendingHandoff && (
        <div
          data-testid="browser-pending-handoff-notice"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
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
            data-testid="browser-pending-handoff-takeover-btn"
            disabled={busyAction === `takeover:${firstOtherPendingHandoff.id}`}
            onClick={() => void handleTakeOverSpace(firstOtherPendingHandoff.id)}
            className="gs-btn-primary shrink-0 rounded-md px-2.5 py-0.5 text-[11px] font-semibold disabled:opacity-50"
          >
            接管
          </button>
        </div>
      )}

      {/* 4. 多标签页条（仅 tabs.length >= 2 时按需出现，无外框扁平标签） */}
      {status && status.tabs.length >= 2 && (
        <div
          data-testid="browser-tabs-bar"
          className="shrink-0 flex h-7 items-center gap-1 overflow-x-auto bg-[var(--gs-surface)] px-1.5 border-b border-[var(--gs-hairline)]"
        >
          {status.tabs.map((tab) => (
            <div
              key={tab.id}
              data-testid={`browser-tab-${tab.id}`}
              data-active={tab.active ? "true" : "false"}
              className={`group inline-flex h-[22px] max-w-[168px] shrink-0 items-center gap-1 rounded-md px-2 text-[11px] transition ${
                tab.active
                  ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)] font-medium"
                  : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-subtle)]/60"
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  void builtinBrowserApi.activateTab(tab.id, watchedSpaceId).then((next) => {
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
                  void builtinBrowserApi.closeTab(tab.id).then((next) => setStatus(next))
                }
                className="opacity-60 hover:opacity-100 shrink-0 disabled:opacity-25"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          ))}
          {!isCompactToolbar && (
            <button
              type="button"
              data-testid="browser-new-tab-btn"
              aria-label="新建标签页"
              title="新建标签页"
              disabled={isReadOnlyWatch}
              onClick={() =>
                void builtinBrowserApi
                  .createTab({ spaceId: watchedSpaceId })
                  .then((next) => setStatus(next))
              }
              className="gs-icon-btn inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md gs-text-muted disabled:opacity-35"
            >
              <StudioIcon name="plus" size="xs" />
            </button>
          )}
        </div>
      )}

      {(errorMsg || noticeMsg) && (
        <div className="shrink-0 border-b border-[var(--gs-hairline)] px-2.5 py-1.5 text-[11px]">
          {errorMsg ? (
            <div className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-lg px-2.5 py-1">
              <span className="truncate">{errorMsg}</span>
              <button
                type="button"
                aria-label="关闭错误提示"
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
                aria-label="关闭提示"
                onClick={() => setNoticeMsg(null)}
                className="shrink-0 gs-text-muted hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          )}
        </div>
      )}

      {isHandoffOrTakeover && watchedSpace && (
        <div
          data-testid="browser-handoff-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px]"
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
                <div className="text-[11px] gs-text-muted break-words">
                  {watchedSpace.handoffReason}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isTakeoverInteractive && (
              <button
                type="button"
                data-testid="browser-space-takeover-btn"
                disabled={busyAction === `takeover:${watchedSpace.id}`}
                onClick={() => void handleTakeOverSpace(watchedSpace.id)}
                className="gs-btn-primary rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
              >
                接管
              </button>
            )}
            <button
              type="button"
              data-testid="browser-handoff-open-window-btn"
              disabled={busyAction === "login_open"}
              onClick={() =>
                void builtinBrowserApi
                  .openLoginWindow(
                    activeTab?.url && activeTab.url !== "about:blank"
                      ? activeTab.url
                      : undefined,
                  )
                  .then((next) => {
                    setStatus(next);
                    setNoticeMsg("已在独立窗口打开当前页，完成后可返回后台或交回 AI。");
                  })
                  .catch((err) =>
                    setErrorMsg(
                      err instanceof Error ? err.message : "打开独立窗口失败",
                    ),
                  )
              }
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>独立窗口</span>
            </button>
            <button
              type="button"
              data-testid="browser-space-handback-btn"
              disabled={busyAction === `handback:${watchedSpace.id}`}
              onClick={() => void handleHandBackSpace(watchedSpace.id)}
              className="gs-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
            >
              <StudioIcon name="check" size="xs" />
              <span>完成并交回 AI</span>
            </button>
          </div>
        </div>
      )}

      {!isHandoffOrTakeover && isReadOnlyWatch && watchedSpace && (
        <div
          data-testid="browser-readonly-bar"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
        >
          <div className="flex items-center gap-1.5 min-w-0 gs-text-muted">
            <StudioIcon name="eye" size="xs" className="shrink-0" />
            <span className="truncate">
              AI 后台运行中 · 只读观摩（输入已锁定）
            </span>
          </div>
          <button
            type="button"
            data-testid="browser-space-takeover-btn"
            disabled={busyAction === `takeover:${watchedSpace.id}`}
            onClick={() => void handleTakeOverSpace(watchedSpace.id)}
            className="gs-btn-ghost shrink-0 rounded-md border px-2.5 py-0.5 text-[11px] font-medium disabled:opacity-50"
          >
            接管
          </button>
        </div>
      )}

      {isHeaded && (
        <div
          data-testid="browser-headed-banner"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]"
        >
          <span className="truncate text-[var(--gs-text)]">
            当前正在独立窗口中运行，完成登录或 2FA 后可返回后台继续预览。
          </span>
          <button
            type="button"
            data-testid="browser-return-headless-btn"
            disabled={busyAction === "login_close"}
            onClick={() => void handleToggleLoginWindow()}
            className="gs-btn-primary shrink-0 rounded-md px-2.5 py-0.5 text-[11px] font-semibold disabled:opacity-50"
          >
            返回后台运行
          </button>
        </div>
      )}

      {/* 5. 主舞台区（贴边无厚外框） */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--gs-bg)]">
        {!isRunning && hasBootError ? (
          <div
            data-testid="browser-error-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-5 text-center"
          >
            <div className="max-w-sm w-full rounded-xl bg-[var(--gs-surface)] p-4 space-y-3 text-left">
              <div className="flex items-start gap-2.5">
                <StudioIcon name="alert-triangle" size="md" tone="warning" className="mt-0.5 shrink-0" />
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-semibold text-[var(--gs-text)]">
                    内置浏览器启动失败
                  </div>
                  <p className="text-[11px] gs-text-muted break-all leading-relaxed">
                    {errorMsg ?? status?.error ?? runtime?.error ?? "未能准备或启动独立 Chrome for Testing 内核。"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="browser-retry-btn"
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
            data-testid="browser-stopped-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-5 text-center"
          >
            <div className="max-w-sm w-full rounded-xl bg-[var(--gs-surface)] p-4 space-y-3">
              <div className="text-xs font-medium text-[var(--gs-text)]">
                内置浏览器实例已停止
              </div>
              <button
                type="button"
                data-testid="browser-launch-btn"
                disabled={busyAction === "launch"}
                onClick={() => void handleLaunch()}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-50"
              >
                <StudioIcon name="globe" size="xs" />
                <span>重新启动</span>
              </button>
            </div>
          </div>
        ) : !isRunning ? (
          <div
            data-testid="browser-starting-state"
            className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
          >
            <div className="max-w-xs w-full space-y-3">
              <div className="inline-flex items-center justify-center gap-2 text-[12px] font-medium text-[var(--gs-text)]">
                <StudioIcon name="loader" size="sm" spin />
                <span>
                  {isProvisioning
                    ? runtime?.status === "extracting"
                      ? "正在解压独立 Chrome for Testing 内核…"
                      : "正在自动准备独立 Chrome for Testing 内核…"
                    : "正在自动启动内置浏览器…"}
                </span>
              </div>
              {isProvisioning && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
                    <div
                      className="h-full bg-[var(--gs-accent)] transition-all duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, runtime?.progressPercent ?? 0))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono gs-text-muted tabular-nums">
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
              <p className="text-[11px] gs-text-muted leading-relaxed">
                完全独立于本机已安装浏览器，运行数据保存在插件专属目录。
              </p>
            </div>
          </div>
        ) : isDirectRenderMode ? (
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--gs-bg)]">
            <div
              ref={directSlotRef}
              data-testid="browser-direct-slot"
              data-render-mode="direct"
              data-readonly={isReadOnlyWatch ? "true" : "false"}
              data-overlay-blocked={overlayBlocked ? "true" : "false"}
              className="relative flex-1 min-h-0 overflow-hidden bg-[var(--gs-surface)]"
            >
              {frozenDataUrl && (
                <img
                  src={frozenDataUrl}
                  alt="浏览器暂停快照"
                  data-testid="browser-freeze-placeholder"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
                />
              )}
            </div>
            {nativeDevToolsOpen && (
              <div
                ref={nativeDevToolsSlotRef}
                data-testid="browser-native-devtools-slot"
                className="shrink-0 h-[260px] border-t border-[var(--gs-hairline)] bg-[var(--gs-surface)]"
              />
            )}
          </div>
        ) : (
          <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-auto bg-[var(--gs-bg)]">
            <canvas
              ref={canvasRef}
              tabIndex={0}
              data-testid="browser-canvas"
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
              className={`max-h-full max-w-full bg-[var(--gs-surface)] outline-none focus:ring-2 focus:ring-[var(--gs-border-strong)] ${
                isReadOnlyWatch ? "cursor-not-allowed" : "cursor-default"
              }`}
              style={{
                aspectRatio: `${status?.viewport.width ?? 1280} / ${status?.viewport.height ?? 800}`,
              }}
            />
            {!lastFrameInfo && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs gs-text-muted">
                <StudioIcon name="loader" size="sm" spin />
                <span>等待内置浏览器首帧画面…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 6. 可折叠调试与独立实例管理抽屉 */}
      {devtoolsOpen && (
        <div
          data-testid="browser-devtools-panel"
          className="shrink-0 h-[230px] flex flex-col border-t border-[var(--gs-hairline)] bg-[var(--gs-surface)]"
        >
          <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-2.5 py-1.5 text-[11px]">
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
              {(
                [
                  { id: "console", label: `Console (${consoleEntries.length})` },
                  { id: "snapshot", label: "语义快照" },
                  { id: "cdp", label: "CLI & CDP" },
                  { id: "instance", label: "独立实例" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`browser-devtools-tab-${t.id}`}
                  onClick={() => setDevtoolsTab(t.id)}
                  className={`shrink-0 rounded-md px-2 py-0.5 font-medium transition ${
                    devtoolsTab === t.id
                      ? "bg-[var(--gs-surface-subtle)] text-[var(--gs-text)]"
                      : "gs-text-muted hover:text-[var(--gs-text)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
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
                      <span className="gs-badge gs-badge-neutral shrink-0 px-1 py-0 text-[11px] uppercase">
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
                    data-testid="browser-snapshot-refresh-btn"
                    disabled={!isRunning || busyAction === "snapshot"}
                    onClick={() => void handleCaptureSnapshot()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]"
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
                        className="flex items-center justify-between gap-2 rounded-md bg-[var(--gs-surface-subtle)] px-2 py-1"
                      >
                        <div className="min-w-0 truncate font-mono text-[11px]">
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
                            className="gs-btn-ghost shrink-0 rounded border px-1.5 py-0.5 text-[11px]"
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
              <div className="grid gap-2.5 grid-cols-1">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="browser-cdp-method-input"
                      value={cdpMethod}
                      onChange={(e) => setCdpMethod(e.target.value)}
                      placeholder="CDP 方法名，如 Runtime.evaluate"
                      className="gs-input h-7 flex-1 min-w-0 rounded-md border px-2 text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      data-testid="browser-cdp-run-btn"
                      disabled={!isRunning || busyAction === "cdp" || !cdpMethod.trim()}
                      onClick={() => void handleRunCdp()}
                      className="gs-btn-primary shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    >
                      执行 CDP
                    </button>
                  </div>
                  <textarea
                    data-testid="browser-cdp-params-input"
                    rows={3}
                    value={cdpParamsText}
                    onChange={(e) => setCdpParamsText(e.target.value)}
                    className="gs-input w-full rounded-md border p-1.5 text-[11px] font-mono"
                  />
                  {cdpOutput && (
                    <pre
                      data-testid="browser-cdp-output"
                      className="max-h-24 overflow-auto gs-scroll-chain-both rounded-md bg-[var(--gs-surface-subtle)] p-2 text-[11px] font-mono"
                    >
                      {cdpOutput}
                    </pre>
                  )}
                </div>

                <div
                  data-testid="browser-cli-card"
                  className="gs-surface-subtle rounded-lg p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--gs-text)]">
                      {status?.cli?.commandName ?? "gs-browser"} CLI
                    </span>
                    <button
                      type="button"
                      data-testid="browser-cli-copy-btn"
                      onClick={() => void handleCopyCliHint()}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                    >
                      <StudioIcon name={copiedEndpoint ? "check" : "copy"} size="xs" />
                      <span>{copiedEndpoint ? "已复制命令" : "复制手册命令"}</span>
                    </button>
                  </div>
                  <div className="text-[11px] gs-text-muted">
                    {status?.cli?.autoInjectWorkerCli === false
                      ? "已关闭自动注入；Worker/Integrator 会话不会自动挂载 gs-browser。"
                      : "仅向 Worker/Integrator 注入短期 gs-browser 令牌（总控与无 Shell 探索角色硬隔离，不提供浏览器访问）。"}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] gs-text-muted">
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0 font-mono">
                      gs-browser run
                    </span>
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0 font-mono">
                      gs-browser skill
                    </span>
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0">
                      {status?.cli?.shareUserSessionByDefault === false
                        ? "AI 默认空白隔离"
                        : "AI 默认共享登录态"}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {devtoolsTab === "instance" && (
              <div className="space-y-2.5">
                <div className="gs-surface-subtle rounded-lg p-2.5 space-y-1 text-[11px]">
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
                    data-testid="browser-profile-reset-btn"
                    disabled={busyAction === "reset_profile"}
                    onClick={() => void handleResetProfile()}
                    className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  >
                    <StudioIcon name="refresh" size="xs" />
                    <span>重置独立 Profile</span>
                  </button>
                  <button
                    type="button"
                    data-testid="browser-runtime-remove-btn"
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

      {urlFocused &&
        omniboxSuggestions.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="listbox"
            aria-label="书签与历史建议"
            data-gs-overlay="true"
            data-testid="browser-omnibox-suggestions"
            style={{
              top: `${suggestCoords.top}px`,
              left: `${suggestCoords.left}px`,
              width: `${suggestCoords.width}px`,
            }}
            className="gs-select-popover fixed z-[85] max-h-60 overflow-y-auto overscroll-contain border border-[var(--gs-border-strong)] p-1 text-xs"
          >
            {omniboxSuggestions.map((item) => (
              <button
                key={`${item.kind}:${item.url}`}
                type="button"
                role="option"
                aria-selected="false"
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  setUrlInput(item.url);
                  void navigateToUrl(item.url);
                }}
                className="gs-select-option flex w-full items-center gap-2 text-left text-[11px]"
              >
                <StudioIcon
                  name={item.kind === "bookmark" ? "bookmark-plus" : "history"}
                  size="xs"
                  tone="muted"
                  className="shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--gs-text)]">{item.title}</span>
                  <span className="block truncate font-mono text-[11px] gs-text-muted">
                    {item.url}
                  </span>
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )}

      {autofillOpen &&
        !isAgentSpace &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-label="选择已保存账号填充"
            data-gs-overlay="true"
            data-testid="browser-autofill-popover"
            style={{ top: `${autofillCoords.top}px`, left: `${autofillCoords.left}px` }}
            className="gs-select-popover fixed z-[89] w-[248px] max-w-[calc(100vw-16px)] border border-[var(--gs-border-strong)] p-1.5 text-xs space-y-1"
          >
            <div className="flex items-center justify-between px-2 py-0.5 text-[11px] gs-text-muted">
              <span>选择账号自动填充</span>
              <button
                type="button"
                aria-label="关闭填充菜单"
                onClick={() => setAutofillOpen(false)}
                className="hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
            {originMatches.length === 0 ? (
              <div className="px-2 py-2 text-[11px] gs-text-muted">当前站点暂无已保存账号</div>
            ) : (
              originMatches.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`browser-autofill-item-${item.id}`}
                  onClick={() => {
                    setAutofillOpen(false);
                    void autofillElectronVaultCredential({
                      credentialId: item.id,
                      tabId: activeTab?.id,
                    }).catch((err) =>
                      setErrorMsg(
                        err instanceof Error ? err.message : "自动填充失败",
                      ),
                    );
                  }}
                  className="gs-select-option text-[12px]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <StudioIcon name="key" size="xs" tone="primary" className="shrink-0" />
                    <span className="truncate">{item.usernameHint}</span>
                  </span>
                </button>
              ))
            )}
            <div className="border-t border-[var(--gs-hairline)] pt-1">
              <button
                type="button"
                onClick={() => {
                  setAutofillOpen(false);
                  setVaultOpen(true);
                }}
                className="gs-select-option text-[11px] gs-text-muted"
              >
                管理已保存密码…
              </button>
            </div>
          </div>,
          document.body,
        )}

      <BrowserHttpAuthDialog
        request={httpAuthRequest}
        onSubmit={(payload) => {
          void submitElectronHttpAuth({ ...payload, action: "submit" }).finally(() =>
            setHttpAuthRequest(null),
          );
        }}
        onCancel={(requestId) => {
          void submitElectronHttpAuth({ requestId, action: "cancel" }).finally(() =>
            setHttpAuthRequest(null),
          );
        }}
      />

      <BrowserSavePasswordPrompt
        offer={saveOffer}
        anchorRef={keyBtnRef}
        onDecision={(offerId, decision) => {
          setSaveOffer(null);
          void respondElectronVaultSaveOffer({ offerId, decision }).catch(() => undefined);
        }}
      />

      <BrowserImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setErrorMsg(null);
          void refreshStatus();
          if (isElectronLocal && !isAgentSpace) {
            void getElectronVaultOriginMatches(activeTab?.id)
              .then((res) => setOriginMatches(Array.isArray(res?.matches) ? res.matches : []))
              .catch(() => undefined);
          }
        }}
      />

      <BrowserVaultDialog
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        onChanged={() => {
          if (isElectronLocal && !isAgentSpace) {
            void getElectronVaultOriginMatches(activeTab?.id)
              .then((res) => setOriginMatches(Array.isArray(res?.matches) ? res.matches : []))
              .catch(() => undefined);
          }
        }}
      />
    </div>
  );
}
