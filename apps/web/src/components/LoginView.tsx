import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { Button } from "./ui/Button";
import {
  encodeRelayPairingString,
  parseRelayPairingString,
} from "@gamestudio/protocol";
import { api, ApiError } from "../lib/api";
import {
  activateLanDirectChannel,
  discoverLanServers,
  getClientDeviceMetadata,
  saveLanProfile,
  saveRelayBackup,
  type DiscoveredLanServer,
  type LanDiscoveryDiagnostics,
} from "../lib/lan-discovery";
import {
  clearRelayConnectionConfig,
  formatDesktopDiagnosticsReport,
  getAppPlatformLabel,
  getDesktopDiagnostics,
  getRelayAccessToken,
  getRelayConnectionMeta,
  getServerBaseUrl,
  isCapacitorRuntime,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalDesktopServerUrl,
  isNativeAppRuntime,
  isWindowsElectronRuntime,
  openDesktopLogDirectory,
  setRelayConnectionConfig,
  setServerBaseUrl,
  type DesktopDiagnosticsInfo,
} from "../lib/runtime";
import { useStudio } from "../lib/store";
import {
  readThemeModePreference,
  writeThemeModePreference,
} from "../lib/v3/theme-mode";
import { SystemThemeSync } from "./v3/settings/SystemThemeSync";
import { PairingQrCodeCard } from "./v3/pairing/PairingQrCodeCard";
import { QrPairingScanner } from "./v3/pairing/QrPairingScanner";

type LoginConnectionMode = "direct" | "relay";
/** v3 登录页顶部三段：局域网直连 / 外网中转 / 配对（局域网发现 + 等待批准 / 配对串）。 */
type LoginTab = LoginConnectionMode | "pairing";

interface ActiveLanPairingState {
  server: DiscoveredLanServer;
  requestId: string;
  verificationCode: string;
  pollSecret: string;
  expiresAt: number;
  status: "pending" | "rejected" | "expired";
}

export interface LoginViewProps {
  initialServerErrorDiagnostics?: string | null;
}

export function LoginView({
  initialServerErrorDiagnostics = null,
}: LoginViewProps = {}) {
  const {
    login,
    loginWithSessionToken,
    returnToLocalWorkbench,
    authNotice,
    clearAuthNotice,
    desktopServerStatusNotice,
    desktopServerError,
    desktopServerLogPath,
    desktopLaunchLogPath,
    desktopStaleServer,
    desktopServerCorsBlocked,
    localServerRecoveredSeq,
    retryDesktopLocalServer,
    stopStaleDesktopServerAndRetry,
    theme,
    toggleTheme,
  } = useStudio();
  const initialRelayMeta = getRelayConnectionMeta();
  const initialRelayToken = getRelayAccessToken();
  const isMobileNative = isCapacitorRuntime();
  const isWindowsElectron = isWindowsElectronRuntime();
  const showReturnToLocalWorkbench =
    isElectronRuntime() &&
    (isLocalAutoAuthPausedForSwitch() || !isLocalDesktopServerUrl());

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [connectionMode, setConnectionMode] = useState<LoginConnectionMode>(
    () => (initialRelayMeta && initialRelayToken ? "relay" : "direct"),
  );
  const [serverUrl, setServerUrl] = useState(() =>
    initialRelayMeta ? "" : getServerBaseUrl(),
  );
  const [relayUrl, setRelayUrl] = useState(() => initialRelayMeta?.relayUrl ?? "");
  const [relayNodeId, setRelayNodeId] = useState(
    () => initialRelayMeta?.nodeId ?? "",
  );
  const [relayToken, setRelayToken] = useState(() => initialRelayToken);
  const [relayNodeName, setRelayNodeName] = useState(
    () => initialRelayMeta?.nodeName ?? "",
  );
  const [relayAllowLan, setRelayAllowLan] = useState(
    () => initialRelayMeta?.allowInsecureLan ?? false,
  );
  const [pairingCode, setPairingCode] = useState("");
  const [pairingString, setPairingString] = useState("");
  const [redeemingPair, setRedeemingPair] = useState(false);
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [pairingInputError, setPairingInputError] = useState<string | null>(null);

  const [showServerUrl, setShowServerUrl] = useState(
    () =>
      (!isMobileNative && isNativeAppRuntime()) ||
      Boolean(getServerBaseUrl()) ||
      Boolean(initialRelayMeta && initialRelayToken),
  );
  const [submitting, setSubmitting] = useState(false);
  const [retryingServer, setRetryingServer] = useState(false);
  const [stoppingStaleServer, setStoppingStaleServer] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [desktopDiag, setDesktopDiag] = useState<DesktopDiagnosticsInfo | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [openLogsError, setOpenLogsError] = useState<string | null>(null);
  const platformLabel = getAppPlatformLabel();
  const activeStaleServer = desktopStaleServer ?? desktopDiag?.staleServer ?? null;
  const showStopStaleAction =
    Boolean(
      activeStaleServer ||
        desktopServerCorsBlocked ||
        desktopDiag?.probe?.corsAllowsElectron === false ||
        (desktopServerError && /旧版|不兼容|跨域|node\.exe/i.test(desktopServerError)),
    ) && activeStaleServer?.matchedSignature !== false;

  // 局域网自发现与桌面配对授权状态
  const [lanScanning, setLanScanning] = useState(false);
  const [discoveredServers, setDiscoveredServers] = useState<
    DiscoveredLanServer[]
  >([]);
  const [lanDiagnostics, setLanDiagnostics] =
    useState<LanDiscoveryDiagnostics | null>(null);
  const [activeLanPairing, setActiveLanPairing] =
    useState<ActiveLanPairingState | null>(null);
  const [lanPairingError, setLanPairingError] = useState<string | null>(null);
  const autoScanStartedRef = useRef(false);
  const serverUrlEditedRef = useRef(false);
  const [pairingTabActive, setPairingTabActive] = useState(false);
  const activeLoginTab: LoginTab = pairingTabActive ? "pairing" : connectionMode;

  const startLanPairingForServer = useCallback(
    async (
      server: DiscoveredLanServer,
      options?: { preserveAuthNotice?: boolean },
    ) => {
      setLanPairingError(null);
      setErrorMsg(null);
      if (!options?.preserveAuthNotice) {
        clearAuthNotice();
      }
      try {
        const deviceMeta = await getClientDeviceMetadata();
        const created = await api.createLanPairingRequest(
          server.reachableUrl,
          deviceMeta,
        );
        setActiveLanPairing({
          server,
          requestId: created.request.id,
          verificationCode: created.request.verificationCode,
          pollSecret: created.pollSecret,
          expiresAt: created.request.expiresAt,
          status: "pending",
        });
      } catch (err) {
        setLanPairingError(
          err instanceof Error ? err.message : "发起局域网配对请求失败，请重试",
        );
      }
    },
    [clearAuthNotice],
  );

  const runLanAutoDiscovery = useCallback(
    async (autoPairSingle = true) => {
      setLanScanning(true);
      setLanPairingError(null);
      try {
        const result = await discoverLanServers({ timeoutMs: 1800 });
        setDiscoveredServers(result.servers);
        setLanDiagnostics(result.diagnostics);
        if (result.servers.length === 1 && autoPairSingle) {
          await startLanPairingForServer(result.servers[0]!, {
            preserveAuthNotice: true,
          });
        }
      } catch (err) {
        setLanPairingError(
          err instanceof Error ? err.message : "局域网扫描失败，请重试或手动输入地址",
        );
      } finally {
        setLanScanning(false);
      }
    },
    [startLanPairingForServer],
  );

  useEffect(() => {
    if (!isMobileNative || autoScanStartedRef.current) {
      return;
    }
    autoScanStartedRef.current = true;
    void runLanAutoDiscovery(true);
  }, [isMobileNative, runLanAutoDiscovery]);

  useEffect(() => {
    if (!activeLanPairing || activeLanPairing.status !== "pending") {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pollOnce = async () => {
      try {
        const res = await api.pollLanPairingStatus(
          activeLanPairing.server.reachableUrl,
          activeLanPairing.requestId,
          activeLanPairing.pollSecret,
        );
        if (cancelled) return;
        if (res.status === "approved" && res.sessionToken && res.user) {
          activateLanDirectChannel(activeLanPairing.server.reachableUrl, {
            instanceId: activeLanPairing.server.instanceId,
            serverName: activeLanPairing.server.serverName,
            url: activeLanPairing.server.reachableUrl,
            lanUrls: activeLanPairing.server.lanUrls,
            deviceRecordId: res.deviceRecordId,
          });
          saveLanProfile({
            instanceId: activeLanPairing.server.instanceId,
            serverName: activeLanPairing.server.serverName,
            url: activeLanPairing.server.reachableUrl,
            lanUrls: activeLanPairing.server.lanUrls,
            deviceRecordId: res.deviceRecordId,
          });
          setActiveLanPairing(null);
          await loginWithSessionToken({
            sessionToken: res.sessionToken,
            user: res.user,
            producerMemberId: res.producerMemberId ?? "",
          });
          return;
        }
        if (res.status === "rejected") {
          setActiveLanPairing((prev) =>
            prev ? { ...prev, status: "rejected" } : null,
          );
          setLanPairingError("桌面端已拒绝本次连接请求，未授予访问权限。");
          return;
        }
        if (res.status === "expired") {
          setActiveLanPairing((prev) =>
            prev ? { ...prev, status: "expired" } : null,
          );
          setLanPairingError("本次授权请求已过期，请点击下方重新发起。");
          return;
        }
      } catch (err) {
        if (!cancelled) {
          setLanPairingError(
            err instanceof Error ? err.message : "等待桌面端确认时通信中断，正在重试...",
          );
        }
      }
      if (!cancelled) {
        timer = setTimeout(() => void pollOnce(), 900);
      }
    };

    timer = setTimeout(() => void pollOnce(), 400);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeLanPairing, loginWithSessionToken]);

  useEffect(() => {
    if (localServerRecoveredSeq > 0) {
      setErrorMsg(null);
      setDesktopDiag(null);
      if (connectionMode === "direct" && !serverUrlEditedRef.current) {
        setServerUrl(getServerBaseUrl());
      }
    }
  }, [connectionMode, localServerRecoveredSeq]);

  const handleCopyDiagnostics = useCallback(async () => {
    const diag = await getDesktopDiagnostics().catch(() => null);
    if (diag) {
      setDesktopDiag(diag);
    }
    const text = diag
      ? formatDesktopDiagnosticsReport(diag, {
          clientError: errorMsg ?? desktopServerError,
          targetServerUrl: serverUrl.trim() || diag.serverUrl,
        })
      : [
          "GameStudio Desktop Diagnostics (IPC unavailable)",
          `Target URL: ${serverUrl.trim() || getServerBaseUrl()}`,
          `Error: ${desktopServerError ?? errorMsg ?? "unknown"}`,
          `ServerLog: ${desktopServerLogPath ?? "unknown"}`,
          `LaunchLog: ${desktopLaunchLogPath ?? "unknown"}`,
        ].join("\n");
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied && typeof document !== "undefined") {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    setCopyFeedback(copied ? "已复制诊断信息" : "复制失败，请打开日志目录");
    setTimeout(() => setCopyFeedback(null), 2500);
  }, [desktopLaunchLogPath, desktopServerError, desktopServerLogPath, errorMsg, serverUrl]);

  const handleOpenLogs = useCallback(async () => {
    setOpenLogsError(null);
    const res = await openDesktopLogDirectory().catch((err) => ({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    if (!res.ok) {
      setOpenLogsError(res.error || "无法打开日志目录");
    }
  }, []);

  const handleApplyPairingString = (raw: string) => {
    setPairingString(raw);
    if (!raw.trim()) {
      setPairingInputError(null);
      return;
    }
    const parsed = parseRelayPairingString(raw);
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      setPairingInputError(parsed.message);
      setPairNotice(null);
      return;
    }
    setErrorMsg(null);
    setPairingInputError(null);
    setRelayUrl(parsed.bundle.relayUrl);
    setRelayNodeId(parsed.bundle.nodeId);
    setRelayToken(parsed.bundle.relayToken);
    setRelayNodeName(parsed.bundle.nodeName ?? "");
    setRelayAllowLan(Boolean(parsed.bundle.allowInsecureLan));
    if (pairingTabActive) {
      setPairingTabActive(false);
      setConnectionMode("relay");
      setShowServerUrl(true);
    }
    setPairNotice(
      `已解析配对配置：${parsed.bundle.nodeName || parsed.bundle.nodeId}，输入登录口令即可进入。`,
    );
  };

  const currentPairingBundleString = (() => {
    if (!relayUrl.trim() || !relayNodeId.trim() || !relayToken.trim()) {
      return null;
    }
    const candidate = encodeRelayPairingString({
      relayUrl,
      nodeId: relayNodeId,
      relayToken,
      nodeName: relayNodeName.trim() || undefined,
      allowInsecureLan: relayAllowLan,
    });
    return parseRelayPairingString(candidate).ok ? candidate : null;
  })();

  const handleRedeemPairingCode = async () => {
    if (!relayUrl.trim()) {
      setErrorMsg("请先填写自建中转服务器地址（https://...）");
      return;
    }
    if (!pairingCode.trim()) {
      setErrorMsg("请输入桌面端生成的一次性配对码");
      return;
    }
    setRedeemingPair(true);
    setErrorMsg(null);
    setPairNotice(null);
    try {
      const res = await api.redeemRelayPairingCode(
        relayUrl,
        pairingCode,
        relayAllowLan,
      );
      setRelayUrl(res.normalizedRelayUrl);
      setRelayNodeId(res.nodeId);
      setRelayToken(res.relayToken);
      setRelayNodeName(res.nodeName);
      setPairingCode("");
      setPairNotice(
        `配对成功：已绑定「${res.nodeName || res.nodeId}」，现在输入登录口令即可连接。`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "兑换配对码失败，请检查地址与配对码",
      );
    } finally {
      setRedeemingPair(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setErrorMsg("请输入登录口令（初次使用默认 gamestudio）");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (connectionMode === "relay") {
        setRelayConnectionConfig({
          relayUrl,
          nodeId: relayNodeId,
          relayToken,
          nodeName: relayNodeName || undefined,
          allowInsecureLan: relayAllowLan,
        });
        saveRelayBackup({
          relayUrl: relayUrl.trim().replace(/\/+$/, ""),
          nodeId: relayNodeId.trim(),
          relayToken: relayToken.trim(),
          nodeName: relayNodeName.trim() || undefined,
          allowInsecureLan: relayAllowLan,
        });
      } else {
        clearRelayConnectionConfig();
        const effectiveUrl =
          !serverUrlEditedRef.current && isDesktopRuntime()
            ? getServerBaseUrl() || serverUrl
            : serverUrl;
        setServerBaseUrl(effectiveUrl);
        if (effectiveUrl !== serverUrl) {
          setServerUrl(effectiveUrl);
        }
      }
      await login(password, username.trim() || undefined);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(
          err.status === 401
            ? connectionMode === "relay"
              ? "账号/口令或中转访问密钥不正确，请检查后重试"
              : "账号或口令不正确，请重试"
            : err.message,
        );
      } else if (err instanceof Error && connectionMode === "relay" && err.message) {
        setErrorMsg(err.message);
      } else if (
        isDesktopRuntime() &&
        connectionMode === "direct"
      ) {
        const freshErr =
          (err as Error & { desktopServerError?: string | null })?.desktopServerError ??
          desktopServerError;
        const freshLogPath =
          (err as Error & { desktopServerLogPath?: string | null })?.desktopServerLogPath ??
          desktopServerLogPath;
        if (freshErr) {
          const logSuffix =
            freshLogPath && !freshErr.includes(freshLogPath)
              ? `（日志: ${freshLogPath}）`
              : "";
          setErrorMsg(`${freshErr}${logSuffix}`);
        } else {
          const diag = await getDesktopDiagnostics().catch(() => null);
          if (diag) {
            setDesktopDiag(diag);
          }
          if (diag?.lastServerError) {
            const logSuffix =
              diag.serverLogPath && !diag.lastServerError.includes(diag.serverLogPath)
                ? `（日志: ${diag.serverLogPath}）`
                : "";
            setErrorMsg(`${diag.lastServerError}${logSuffix}`);
          } else if (
            diag?.proxyForLocalServer &&
            !diag.proxyForLocalServer.toUpperCase().startsWith("DIRECT") &&
            diag.proxyForLocalServer.toLowerCase() !== "unknown"
          ) {
            setErrorMsg(
              `检测到系统代理拦截了本机回环地址（${diag.proxyForLocalServer}），导致无法连接 ${diag.serverUrl}。请在代理软件中将 127.0.0.1 和 localhost 加入绕过列表后重试。`,
            );
          } else if (diag?.probe?.corsAllowsElectron === false) {
            setErrorMsg(
              `端口 ${diag.activePort} 上运行着旧版不兼容服务端（v${diag.probe.serverVersion ?? "unknown"}${diag.probe.serverPid ? `, PID=${diag.probe.serverPid}` : ""}），未允许桌面端跨域访问。请点击「重试拉起本地服务」或结束旧 node.exe 进程后重试。`,
            );
          } else if (diag?.localServerRunning) {
            setErrorMsg(
              `本地服务端（${diag.serverUrl}）已启动，但桌面界面请求失败（${err instanceof Error ? err.message : "网络错误"}）。请点击「复制诊断信息」或检查防火墙/代理设置。`,
            );
          } else {
            setErrorMsg(
              serverUrl.trim()
                ? `暂时无法连接工作台服务端（${serverUrl.trim()}），请检查地址和端口或点击「复制诊断信息」`
                : "暂时无法连接本机工作台服务，请确认服务已启动",
            );
          }
        }
      } else {
        setErrorMsg(
          connectionMode === "relay"
            ? `暂时无法经中转连接桌面控制面（${relayUrl.trim() || "未填地址"}），请确认中转服务与桌面端隧道在线`
            : serverUrl.trim()
              ? `暂时无法连接工作台服务端（${serverUrl.trim()}），请检查地址和端口`
              : "暂时无法连接本机工作台服务，请确认服务已启动",
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="login-view"
      className="gs-page gs-login-stage gs-v3-login relative h-dvh w-full overflow-y-auto overscroll-contain gs-scroll-pane pt-safe pb-safe flex items-center justify-center px-4 py-10"
    >
      <SystemThemeSync />
      <div
        data-testid="login-drag-region"
        data-tauri-drag-region
        className={`fixed top-0 inset-x-0 ${
          isWindowsElectron ? "h-[var(--gs-win-caption-h,48px)]" : "h-11"
        } z-10`}
      />
      <button
        type="button"
        data-testid="login-theme-toggle"
        data-tauri-drag-region="false"
        onClick={() => {
          if (readThemeModePreference() === "system") {
            writeThemeModePreference(theme === "light" ? "dark" : "light");
          }
          toggleTheme();
        }}
        aria-label="切换浅色或深色主题"
        className={`gs-surface fixed ${
          isWindowsElectron
            ? "top-2.5 right-[calc(var(--gs-win-caption-w,138px)+12px)]"
            : "top-[max(1rem,env(safe-area-inset-top))] right-4"
        } z-20 inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium hover:border-[var(--gs-border-strong)] transition`}
      >
        {theme === "light" ? (
          <>
            <StudioIcon name="moon" size="sm" />
            <span>深色外观</span>
          </>
        ) : (
          <>
            <StudioIcon name="sun" size="sm" tone="primary" />
            <span>浅色外观</span>
          </>
        )}
      </button>

      <div
        data-testid="login-card"
        className="gs-card gs-v3-login-card gs-view-enter w-full max-w-[440px] rounded-[14px] border p-5 sm:p-8 my-auto"
      >
        {showReturnToLocalWorkbench && (
          <div
            data-testid="return-local-workbench-bar"
            className="mb-4 flex items-center justify-between gap-2 gs-hairline-b pb-3"
          >
            <span className="text-[12px] gs-text-muted">正在连接其他服务端</span>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="arrow-left"
              testId="return-local-workbench-button"
              onClick={() => void returnToLocalWorkbench?.()}
            >
              返回本机工作台
            </Button>
          </div>
        )}
        <div className="flex items-center gap-3 mb-5">
          <div className="gs-brand-mark h-10 w-10 shrink-0">
            <StudioIcon name="brand-mark" size="2xl" weight="bold" />
          </div>
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.025em] text-[var(--gs-text)]">
              GameStudio
            </h1>
            <div className="text-[12px] gs-text-muted">AI 游戏协同创作台</div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="服务端接入方式"
          data-testid="login-connection-tabs"
          className="gs-v3-login-tabs mb-5"
        >
          {(
            [
              { id: "direct", label: "局域网直连", icon: "globe" },
              { id: "relay", label: "外网中转", icon: "radio" },
              { id: "pairing", label: "配对", icon: "key" },
            ] as const
          ).map((tab) => {
            const selected = activeLoginTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`login-mode-${tab.id}`}
                data-selected={selected ? "true" : "false"}
                onClick={() => {
                  setErrorMsg(null);
                  setPairingInputError(null);
                  if (tab.id === "pairing") {
                    setPairingTabActive(true);
                    if (!lanScanning && !activeLanPairing && discoveredServers.length === 0) {
                      void runLanAutoDiscovery(true);
                    }
                    return;
                  }
                  setPairingTabActive(false);
                  setConnectionMode(tab.id);
                  setShowServerUrl(true);
                }}
                className="gs-v3-login-tab"
              >
                <StudioIcon name={tab.icon} size="xs" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {authNotice && (
          <div
            data-testid="login-auth-notice"
            role="status"
            className="gs-callout gs-callout-warning mb-4 rounded-xl px-3.5 py-2.5 text-xs"
          >
            {authNotice}
          </div>
        )}

        {isDesktopRuntime() &&
          connectionMode === "direct" &&
          desktopServerStatusNotice &&
          !desktopServerError && (
            <div
              data-testid="desktop-local-server-status"
              role="status"
              className="gs-callout gs-callout-neutral mb-4 rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2"
            >
              <StudioIcon name="loader" size="xs" spin />
              <span>{desktopServerStatusNotice}</span>
            </div>
          )}

        {isDesktopRuntime() && connectionMode === "direct" && desktopServerError && (
          <div
            data-testid="desktop-local-server-error"
            role="status"
            className="gs-v3-login-diagnostics mb-4 rounded-xl px-3.5 py-3 text-xs space-y-2"
          >
            <div
              data-testid="login-server-error-title"
              className="flex items-center gap-2 text-[13px] font-semibold text-[var(--gs-text-strong)]"
            >
              <span aria-hidden="true" className="gs-v3-login-diagnostics-dot" />
              <span>无法连接到 GameStudio 服务端</span>
            </div>
            <div className="leading-relaxed gs-text-secondary">{desktopServerError}</div>
            {activeStaleServer &&
              (activeStaleServer.pid ||
                activeStaleServer.serverVersion ||
                activeStaleServer.executablePath ||
                activeStaleServer.commandLine) && (
                <div
                  data-testid="desktop-stale-server-meta"
                  className="font-mono text-[11px] gs-text-muted space-y-0.5 break-all"
                >
                  <div>
                    旧版进程: v{activeStaleServer.serverVersion || "unknown"}
                    {activeStaleServer.pid ? ` · PID ${activeStaleServer.pid}` : ""}
                    {activeStaleServer.accessDenied ? " · 需要管理员权限" : ""}
                  </div>
                  {(activeStaleServer.executablePath || activeStaleServer.commandLine) && (
                    <div>
                      {(activeStaleServer.executablePath || activeStaleServer.commandLine || "").slice(0, 220)}
                    </div>
                  )}
                </div>
              )}
            {desktopServerLogPath &&
              !desktopServerError.includes(desktopServerLogPath) && (
                <div className="font-mono text-[11px] gs-text-muted break-all">
                  日志: {desktopServerLogPath}
                </div>
              )}
            <div className="flex flex-wrap items-center gap-2">
              {showStopStaleAction && (
                <button
                  type="button"
                  data-testid="desktop-stop-stale-server-retry"
                  disabled={stoppingStaleServer || retryingServer}
                  onClick={async () => {
                    setStoppingStaleServer(true);
                    try {
                      await stopStaleDesktopServerAndRetry();
                    } finally {
                      setStoppingStaleServer(false);
                    }
                  }}
                  className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                >
                  <StudioIcon name="refresh" size="xs" spin={stoppingStaleServer} />
                  <span>{stoppingStaleServer ? "正在结束旧服务..." : "结束旧服务并重试"}</span>
                </button>
              )}
              <button
                type="button"
                data-testid="desktop-local-server-retry"
                disabled={retryingServer || stoppingStaleServer}
                onClick={async () => {
                  setRetryingServer(true);
                  try {
                    await retryDesktopLocalServer();
                  } finally {
                    setRetryingServer(false);
                  }
                }}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" spin={retryingServer} />
                <span>{retryingServer ? "正在启动..." : "重试拉起本地服务"}</span>
              </button>
              <button
                type="button"
                data-testid="desktop-copy-diagnostics"
                onClick={() => void handleCopyDiagnostics()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
              >
                <StudioIcon name={copyFeedback === "已复制诊断信息" ? "check" : "copy"} size="xs" />
                <span>{copyFeedback ?? "复制诊断信息"}</span>
              </button>
              <button
                type="button"
                data-testid="desktop-open-logs"
                onClick={() => void handleOpenLogs()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
              >
                <StudioIcon name="folder-open" size="xs" />
                <span>打开日志目录</span>
              </button>
            </div>
            {openLogsError && (
              <div className="text-[11px] gs-text-muted">{openLogsError}</div>
            )}
          </div>
        )}

        {!isDesktopRuntime() &&
          connectionMode === "direct" &&
          (initialServerErrorDiagnostics ||
            (errorMsg &&
              /无法连接|连接失败|网络错误|fetch|timeout|ECONNREFUSED|unreachable/i.test(
                errorMsg,
              ))) && (
            <div
              data-testid="login-server-error-diagnostics"
              role="status"
              className="gs-v3-login-diagnostics mb-4 rounded-xl px-3.5 py-3 text-xs space-y-2.5"
            >
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--gs-text-strong)]">
                <span aria-hidden="true" className="gs-v3-login-diagnostics-dot" />
                <span>无法连接到 GameStudio 服务端</span>
              </div>
              <div className="leading-relaxed gs-text-secondary break-words">
                {initialServerErrorDiagnostics || errorMsg}
              </div>
              <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-2 text-[11px] font-mono gs-text-muted break-all">
                目标地址：{serverUrl.trim() || (typeof window !== "undefined" ? window.location.origin : "当前源")}
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] gs-text-muted leading-relaxed">
                <li>确认桌面端或控制面服务已启动并监听端口</li>
                <li>确认手机与服务端处于同一局域网，未被防火墙拦截</li>
                <li>不在同一局域网时，可切换至「外网中转」接入</li>
              </ul>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  data-testid="login-server-error-retry"
                  onClick={() => {
                    setErrorMsg(null);
                    void runLanAutoDiscovery(true);
                  }}
                  className="gs-btn-primary inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium"
                >
                  <StudioIcon name="refresh" size="xs" />
                  <span>重新检测连接</span>
                </button>
                <button
                  type="button"
                  data-testid="login-server-error-switch-relay"
                  onClick={() => {
                    setErrorMsg(null);
                    setPairingTabActive(false);
                    setConnectionMode("relay");
                    setShowServerUrl(true);
                  }}
                  className="gs-btn-ghost inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[12px] font-medium"
                >
                  <StudioIcon name="radio" size="xs" />
                  <span>切换外网中转</span>
                </button>
              </div>
            </div>
          )}

        {/* 局域网自发现直连卡片（手机 App 启动自动触发；无需手动输入地址端口，手动配置折叠为兜底） */}
        {(isMobileNative ||
          pairingTabActive ||
          lanScanning ||
          activeLanPairing ||
          discoveredServers.length > 0 ||
          lanDiagnostics !== null) && (
          <div
            data-testid="lan-auto-discovery-card"
            className="gs-v3-login-discovery mb-5 rounded-xl p-4 text-xs space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <StudioIcon name="radio" size="sm" tone="muted" />
                <span className="font-semibold text-[var(--gs-text-strong)] truncate">
                  局域网自发现直连
                </span>
              </div>
              <button
                type="button"
                data-testid="lan-rescan-button"
                disabled={lanScanning}
                onClick={() => {
                  setActiveLanPairing(null);
                  void runLanAutoDiscovery(true);
                }}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" spin={lanScanning} />
                <span>{lanScanning ? "扫描中" : "重新扫描"}</span>
              </button>
            </div>

            {lanScanning && !activeLanPairing && (
              <div className="flex items-center gap-2 gs-text-muted py-1">
                <StudioIcon name="loader" size="sm" spin />
                <span>正在同一局域网自动发现本机 GameStudio 服务端...</span>
              </div>
            )}

            {activeLanPairing && (
              <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--gs-text)] truncate">
                      {activeLanPairing.server.serverName}
                    </div>
                    <div className="font-mono text-[11px] gs-text-muted truncate">
                      {activeLanPairing.server.reachableUrl}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] px-2 py-0.5 text-[11px] gs-text-muted">
                    {activeLanPairing.status === "pending"
                      ? "等待桌面确认"
                      : activeLanPairing.status === "rejected"
                        ? "已被拒绝"
                        : "已过期"}
                  </span>
                </div>

                <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2.5 text-center space-y-1">
                  <div className="text-[11px] gs-text-muted">
                    请在桌面端核对以下 6 位配对码并点击「允许并记住设备」
                  </div>
                  <div
                    data-testid="lan-pairing-code-display"
                    className="font-mono text-2xl font-bold tracking-[0.2em] text-[var(--gs-text)]"
                  >
                    {activeLanPairing.verificationCode}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  {activeLanPairing.status === "pending" ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted">
                      <StudioIcon name="loader" size="xs" spin />
                      <span>批准后自动记住本机并进入工作台</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="lan-pairing-retry-button"
                      onClick={() =>
                        void startLanPairingForServer(activeLanPairing.server)
                      }
                      className="gs-btn-primary rounded-lg px-3 py-1.5 text-[11px] font-medium"
                    >
                      重新请求授权
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveLanPairing(null)}
                    className="gs-text-muted hover:text-[var(--gs-text)] text-[11px]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {!activeLanPairing && !lanScanning && discoveredServers.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] gs-text-muted">
                  已发现 {discoveredServers.length} 个局域网 GameStudio 服务，点击直接配对：
                </div>
                {discoveredServers.map((srv) => (
                  <button
                    key={srv.instanceId}
                    type="button"
                    data-testid={`lan-discovered-server-${srv.instanceId}`}
                    onClick={() => void startLanPairingForServer(srv)}
                    className="gs-surface flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--gs-border)] px-3 py-2.5 text-left hover:border-[var(--gs-border-strong)] transition"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--gs-text)] truncate">
                        {srv.serverName}
                      </div>
                      <div className="font-mono text-[11px] gs-text-muted truncate">
                        {srv.reachableUrl} · {srv.latencyMs}ms
                      </div>
                    </div>
                    <span className="shrink-0 gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-medium">
                      请求连接
                    </span>
                  </button>
                ))}
              </div>
            )}

            {lanPairingError && (
              <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-[11px]">
                {lanPairingError}
              </div>
            )}

            {pairingTabActive && (
              <QrPairingScanner
                onDecodedPairingString={(raw) => handleApplyPairingString(raw)}
              />
            )}

            {pairingTabActive && pairingInputError && (
              <div
                data-testid="login-pairing-input-error"
                role="alert"
                className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-[11px] leading-relaxed"
              >
                {pairingInputError}
              </div>
            )}

            {pairingTabActive && !activeLanPairing && currentPairingBundleString && (
              <PairingQrCodeCard
                pairingString={currentPairingBundleString}
                title="当前中转配置二维码"
                subtitle="供另一台设备扫码或选图导入当前中转配置"
                size={156}
                collapsible
                defaultExpanded={false}
                toggleLabel="显示当前配置二维码"
                testIdPrefix="login-pairing-qr"
              />
            )}

            {pairingTabActive &&
              !isMobileNative &&
              !activeLanPairing &&
              !currentPairingBundleString && (
                <div
                  data-testid="login-pairing-desktop-qr-hint"
                  className="text-[11px] gs-text-muted leading-relaxed"
                >
                  如需生成本机配对二维码，请在登录后前往「设置 → 网络与中转」。
                </div>
              )}

            {pairingTabActive &&
              !lanScanning &&
              !activeLanPairing &&
              discoveredServers.length === 0 &&
              !lanDiagnostics?.hint && (
                <div
                  data-testid="login-pairing-empty"
                  className="py-1 text-[11px] gs-text-muted leading-relaxed"
                >
                  未在当前局域网发现 GameStudio 服务端。可重新扫描，或粘贴桌面端设置中心复制的配对配置串。
                </div>
              )}

            {pairingTabActive && !activeLanPairing && (
              <div className="space-y-1 border-t border-[var(--gs-border)] pt-3">
                <label
                  htmlFor="login-pairing-manual-str"
                  className="block text-[11px] font-medium gs-text-secondary"
                >
                  手动配对 · 或粘贴配对配置串（gsrelay://pair?...）
                </label>
                <input
                  id="login-pairing-manual-str"
                  type="text"
                  data-testid="login-pairing-manual-string-input"
                  value={pairingString}
                  onChange={(e) => {
                    handleApplyPairingString(e.target.value);
                  }}
                  placeholder="gsrelay://pair?..."
                  className="gs-input w-full rounded-lg border px-3 py-2 text-base sm:text-xs font-mono"
                />
              </div>
            )}

            {!lanScanning &&
              !activeLanPairing &&
              discoveredServers.length === 0 &&
              lanDiagnostics?.hint && (
                <div className="space-y-2">
                  <div className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-[11px] leading-relaxed">
                    {lanDiagnostics.hint}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConnectionMode("relay");
                        setShowServerUrl(true);
                      }}
                      className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      改用外网中转
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConnectionMode("direct");
                        setShowServerUrl(true);
                      }}
                      className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      手动输入局域网地址
                    </button>
                  </div>
                </div>
              )}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          data-testid="login-credentials-form"
          hidden={pairingTabActive}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-medium mb-1.5"
            >
              用户名
            </label>
            <div className="relative">
              <StudioIcon name="user" size="md" tone="muted" className="pointer-events-none absolute left-3.5 top-2.5" />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="默认 admin"
                className="gs-input w-full rounded-xl border pl-10 pr-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-medium mb-1.5"
            >
              登录密码
            </label>
            <div className="relative">
              <StudioIcon name="lock" size="md" tone="muted" className="pointer-events-none absolute left-3.5 top-2.5" />
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="初次默认 gamestudio"
                aria-describedby="login-password-hint"
                className="gs-input w-full rounded-xl border pl-10 pr-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
          </div>

          {pairNotice && (
            <div className="gs-callout gs-callout-neutral flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs">
              <StudioIcon name="check-circle" size="sm" tone="primary" className="mt-0.5" />
              <span className="text-[var(--gs-text-strong)]">{pairNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="space-y-2">
              <div
                role="alert"
                className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              >
                {errorMsg}
              </div>
              {isDesktopRuntime() &&
                connectionMode === "direct" &&
                !desktopServerError &&
                desktopDiag && (
                  <div className="space-y-2">
                    {activeStaleServer &&
                      (activeStaleServer.pid ||
                        activeStaleServer.serverVersion ||
                        activeStaleServer.executablePath ||
                        activeStaleServer.commandLine) && (
                        <div
                          data-testid="desktop-stale-server-meta"
                          className="font-mono text-[11px] gs-text-muted space-y-0.5 break-all"
                        >
                          <div>
                            旧版进程: v{activeStaleServer.serverVersion || "unknown"}
                            {activeStaleServer.pid ? ` · PID ${activeStaleServer.pid}` : ""}
                            {activeStaleServer.accessDenied ? " · 需要管理员权限" : ""}
                          </div>
                          {(activeStaleServer.executablePath || activeStaleServer.commandLine) && (
                            <div>
                              {(activeStaleServer.executablePath || activeStaleServer.commandLine || "").slice(0, 220)}
                            </div>
                          )}
                        </div>
                      )}
                    <div className="flex flex-wrap items-center gap-2">
                      {showStopStaleAction && (
                        <button
                          type="button"
                          data-testid="desktop-stop-stale-server-retry"
                          disabled={stoppingStaleServer || retryingServer}
                          onClick={async () => {
                            setStoppingStaleServer(true);
                            try {
                              await stopStaleDesktopServerAndRetry();
                            } finally {
                              setStoppingStaleServer(false);
                            }
                          }}
                          className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <StudioIcon name="refresh" size="xs" spin={stoppingStaleServer} />
                          <span>{stoppingStaleServer ? "正在结束旧服务..." : "结束旧服务并重试"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="desktop-local-server-retry"
                        disabled={retryingServer || stoppingStaleServer}
                        onClick={async () => {
                          setRetryingServer(true);
                          try {
                            await retryDesktopLocalServer();
                          } finally {
                            setRetryingServer(false);
                          }
                        }}
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                      >
                        <StudioIcon name="refresh" size="xs" spin={retryingServer} />
                        <span>{retryingServer ? "正在启动..." : "重试拉起本地服务"}</span>
                      </button>
                      <button
                        type="button"
                        data-testid="desktop-copy-diagnostics"
                        onClick={() => void handleCopyDiagnostics()}
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                      >
                        <StudioIcon name={copyFeedback === "已复制诊断信息" ? "check" : "copy"} size="xs" />
                        <span>{copyFeedback ?? "复制诊断信息"}</span>
                      </button>
                      <button
                        type="button"
                        data-testid="desktop-open-logs"
                        onClick={() => void handleOpenLogs()}
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                      >
                        <StudioIcon name="folder-open" size="xs" />
                        <span>打开日志目录</span>
                      </button>
                      {openLogsError && (
                        <div className="w-full text-[11px] gs-text-muted">{openLogsError}</div>
                      )}
                    </div>
                  </div>
                )}
            </div>
          )}

          <div>
            <button
              type="button"
              data-testid="toggle-server-url-button"
              onClick={() => setShowServerUrl((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted hover:text-[var(--gs-text)] transition"
            >
              <StudioIcon name="globe" size="sm" />
              <span>
                {showServerUrl
                  ? "收起服务端接入配置"
                  : platformLabel === "mobile"
                    ? "设置局域网直连或外网中转"
                    : "连接指定或外网中转服务端"}
              </span>
            </button>

            <div
              className="gs-collapse"
              data-open={showServerUrl ? "true" : "false"}
            >
              <div className="gs-collapse-inner">
                <div className="mt-2.5 rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-3">
                  <div className="text-[11px] font-medium gs-text-secondary">
                    {connectionMode === "direct" ? "服务端地址" : "中转端点与访问令牌"}
                  </div>
                  {connectionMode === "direct" ? (
                    <div className="space-y-1.5">
                      <input
                        type="url"
                        data-testid="server-url-input"
                        tabIndex={showServerUrl ? 0 : -1}
                        value={serverUrl}
                        onChange={(e) => {
                          serverUrlEditedRef.current = true;
                          setServerUrl(e.target.value);
                        }}
                        placeholder={
                          platformLabel === "mobile"
                            ? "例如 http://192.168.1.8:3900"
                            : "留空用本机（桌面版默认 http://127.0.0.1:3900）"
                        }
                        className="gs-input w-full rounded-xl border px-3 py-2 text-base sm:text-xs font-mono"
                      />
                      <p className="text-[11px] gs-text-muted">
                        手机与电脑在同一 Wi-Fi 时填写局域网地址；外网访问请切换至「外网中转」。
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="login-relay-url"
                          className="block text-[11px] font-medium gs-text-secondary"
                        >
                          自建中转服务器地址（外网强制 HTTPS）
                        </label>
                        <input
                          id="login-relay-url"
                          type="url"
                          data-testid="login-relay-url-input"
                          tabIndex={showServerUrl ? 0 : -1}
                          value={relayUrl}
                          onChange={(e) => setRelayUrl(e.target.value)}
                          placeholder="https://relay.your-domain.com"
                          className="gs-input w-full rounded-xl border px-3 py-2 text-base sm:text-xs font-mono"
                        />
                      </div>

                      {/* 一次性配对码兑换 */}
                      <div className="space-y-1">
                        <label
                          htmlFor="login-relay-pairing-code"
                          className="block text-[11px] font-medium gs-text-secondary"
                        >
                          快捷配对：输入桌面端一次性配对码
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="login-relay-pairing-code"
                            type="text"
                            data-testid="login-relay-pairing-code-input"
                            tabIndex={showServerUrl ? 0 : -1}
                            value={pairingCode}
                            onChange={(e) => setPairingCode(e.target.value)}
                            placeholder="例如 ABCD-1234"
                            className="gs-input min-w-0 flex-1 rounded-xl border px-3 py-2 text-base sm:text-xs font-mono uppercase"
                          />
                          <button
                            type="button"
                            data-testid="login-relay-redeem-button"
                            disabled={redeemingPair}
                            tabIndex={showServerUrl ? 0 : -1}
                            onClick={() => void handleRedeemPairingCode()}
                            className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-50"
                          >
                            {redeemingPair ? (
                              <StudioIcon name="loader" size="sm" spin />
                            ) : (
                              <StudioIcon name="key" size="sm" />
                            )}
                            <span>配对</span>
                          </button>
                        </div>
                      </div>

                      {/* 一键粘贴 gsrelay:// 配对串 */}
                      <div className="space-y-1">
                        <label
                          htmlFor="login-relay-pairing-str"
                          className="inline-flex items-center gap-1 text-[11px] font-medium gs-text-secondary"
                        >
                          <StudioIcon name="link" size="xs" />
                          <span>或粘贴配对配置串（gsrelay://pair?...）</span>
                        </label>
                        <input
                          id="login-relay-pairing-str"
                          type="text"
                          data-testid="login-relay-pairing-string-input"
                          tabIndex={showServerUrl ? 0 : -1}
                          value={pairingString}
                          onChange={(e) => handleApplyPairingString(e.target.value)}
                          placeholder="粘贴桌面设置中心复制的配对串自动填充"
                          className="gs-input w-full rounded-xl border px-3 py-2 text-base sm:text-xs font-mono"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label
                            htmlFor="login-relay-node"
                            className="block text-[11px] font-medium gs-text-secondary"
                          >
                            桌面节点 ID
                          </label>
                          <input
                            id="login-relay-node"
                            type="text"
                            data-testid="login-relay-node-input"
                            tabIndex={showServerUrl ? 0 : -1}
                            value={relayNodeId}
                            onChange={(e) => setRelayNodeId(e.target.value)}
                            placeholder="例如 mac-mini-home"
                            className="gs-input w-full rounded-xl border px-3 py-2 text-base sm:text-xs font-mono"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="login-relay-token"
                            className="block text-[11px] font-medium gs-text-secondary"
                          >
                            中转访问密钥
                          </label>
                          <input
                            id="login-relay-token"
                            type="password"
                            data-testid="login-relay-token-input"
                            tabIndex={showServerUrl ? 0 : -1}
                            value={relayToken}
                            onChange={(e) => setRelayToken(e.target.value)}
                            placeholder="gsrt_..."
                            className="gs-input w-full rounded-xl border px-3 py-2 text-base sm:text-xs font-mono"
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-[11px] gs-text-muted select-none cursor-pointer">
                        <input
                          type="checkbox"
                          tabIndex={showServerUrl ? 0 : -1}
                          checked={relayAllowLan}
                          onChange={(e) => setRelayAllowLan(e.target.checked)}
                          className="gs-checkbox"
                        />
                        <span>允许局域网测试中转使用 HTTP（外网域名始终强制 HTTPS）</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="gs-btn-primary w-full rounded-xl px-4 py-3 text-sm font-semibold transition disabled:opacity-50"
          >
            {submitting ? "正在进入..." : "登录并进入工作台"}
          </button>
          <p id="login-password-hint" className="sr-only">
            初次登录默认口令为 gamestudio，登录后请在「设置 → 账户与安全」修改
          </p>
        </form>

        <div
          data-testid="login-footer"
          className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gs-border)] pt-3.5 text-[11px] gs-text-muted"
        >
          <span>
            {connectionMode === "relay" && !pairingTabActive
              ? "端到端加密 · 中转不保存会话内容"
              : isDesktopRuntime()
                ? "本机服务端由桌面端在后台自动启动"
                : pairingTabActive
                  ? "批准后自动记住本机并进入工作台"
                  : "同一局域网内可直接连接桌面端服务"}
          </span>
          {isDesktopRuntime() && (
            <button
              type="button"
              data-testid="login-footer-open-logs"
              onClick={() => void handleOpenLogs()}
              className="inline-flex items-center gap-1 hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="folder-open" size="xs" />
              <span>打开日志目录</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
