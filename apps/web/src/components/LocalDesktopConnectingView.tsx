import { useCallback, useState } from "react";
import {
  formatDesktopDiagnosticsReport,
  getDesktopDiagnostics,
  getServerBaseUrl,
  isWindowsElectronRuntime,
  openDesktopLogDirectory,
  restartDesktopLocalServer,
} from "../lib/runtime";
import { useStudio } from "../lib/store";
import { StudioIcon } from "./icons";
import { Button } from "./ui/Button";
import { SystemThemeSync } from "./v3/settings/SystemThemeSync";

/**
 * Quiet Style v4本机桌面服务启动/连接诊断过渡态。
 * 在本机服务尚未就绪或暂不可达时替代登录页展示，绝不提前弹出账号密码表单。
 */
export function LocalDesktopConnectingView() {
  const {
    localDesktopBootState,
    desktopServerError,
    desktopServerLogPath,
    desktopLaunchLogPath,
    desktopStaleServer,
    retryLocalDesktopBootstrap,
    stopStaleDesktopServerAndRetry,
    enterRemoteServerSwitchMode,
  } = useStudio();

  const isWindowsElectron = isWindowsElectronRuntime();
  const [retrying, setRetrying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const isConnecting = localDesktopBootState.status === "connecting";
  const detailMessage =
    localDesktopBootState.message ||
    desktopServerError ||
    (isConnecting
      ? "正在等待本机控制面服务完成启动，就绪后将自动进入工作台。"
      : "当前暂时无法连接到本机控制面服务，请重试连接或重启本机服务。");

  const handleRetry = useCallback(async () => {
    setActionError(null);
    setRetrying(true);
    try {
      await retryLocalDesktopBootstrap();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRetrying(false);
    }
  }, [retryLocalDesktopBootstrap]);

  const handleRestart = useCallback(async () => {
    setActionError(null);
    setRestarting(true);
    try {
      if (desktopStaleServer) {
        const ok = await stopStaleDesktopServerAndRetry();
        if (!ok) {
          setActionError("未能自动结束旧版服务，请查看诊断信息或日志目录。");
        }
      } else {
        const res = await restartDesktopLocalServer();
        if (!res.ok) {
          setActionError(res.error || "重启本机服务失败，请查看日志目录。");
        }
      }
      await retryLocalDesktopBootstrap();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRestarting(false);
    }
  }, [
    desktopStaleServer,
    retryLocalDesktopBootstrap,
    stopStaleDesktopServerAndRetry,
  ]);

  const handleCopyDiagnostics = useCallback(async () => {
    const diag = await getDesktopDiagnostics().catch(() => null);
    const text = diag
      ? formatDesktopDiagnosticsReport(diag, {
          clientError: actionError ?? localDesktopBootState.message ?? desktopServerError,
          targetServerUrl: getServerBaseUrl() || diag.serverUrl,
        })
      : [
          "GameStudio Desktop Diagnostics (IPC unavailable)",
          `Target URL: ${getServerBaseUrl()}`,
          `Code: ${localDesktopBootState.code ?? "none"}`,
          `Message: ${localDesktopBootState.message ?? desktopServerError ?? "unknown"}`,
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
    window.setTimeout(() => setCopyFeedback(null), 2500);
  }, [
    actionError,
    desktopLaunchLogPath,
    desktopServerError,
    desktopServerLogPath,
    localDesktopBootState.code,
    localDesktopBootState.message,
  ]);

  const handleOpenLogs = useCallback(async () => {
    setActionError(null);
    const res = await openDesktopLogDirectory().catch((err) => ({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    if (!res.ok) {
      setActionError(res.error || "无法打开日志目录");
    }
  }, []);

  return (
    <div
      data-testid="local-desktop-connecting-view"
      className="gs-page gs-login-stage relative h-dvh w-full overflow-y-auto overscroll-contain gs-scroll-pane pt-safe pb-safe flex items-center justify-center px-4 py-10"
    >
      <SystemThemeSync />
      <div
        data-tauri-drag-region
        className={`fixed top-0 inset-x-0 ${
          isWindowsElectron ? "h-[var(--gs-win-caption-h,36px)]" : "h-11"
        } z-10`}
      />

      <div className="gs-card gs-view-enter w-full max-w-[460px] rounded-[14px] border p-6 sm:p-8 my-auto space-y-5">
        <div className="flex items-center gap-3">
          <div className="gs-brand-mark h-10 w-10 shrink-0">
            <StudioIcon name="brand-mark" size="2xl" weight="bold" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--foreground,var(--gs-text))]">
              {isConnecting ? "正在连接本机工作台…" : "本机控制面暂不可达"}
            </h1>
            <div className="text-[12px] gs-text-muted">
              {isConnecting ? "本机桌面服务启动中，就绪后自动直进" : "免登录本机工作台诊断"}
            </div>
          </div>
        </div>

        <div className="gs-callout gs-callout-neutral rounded-[10px] px-3.5 py-3 text-[12px] space-y-2">
          <div className="flex items-start gap-2 leading-relaxed text-[var(--foreground,var(--gs-text-secondary))]">
            <StudioIcon
              name={isConnecting ? "loader" : "shield-alert"}
              size="sm"
              tone={isConnecting ? "muted" : "warning"}
              spin={isConnecting}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 break-words">{detailMessage}</span>
          </div>
          {localDesktopBootState.code && (
            <div className="font-mono text-[11px] gs-text-muted">
              状态码: {localDesktopBootState.code}
            </div>
          )}
          {desktopServerLogPath && !detailMessage.includes(desktopServerLogPath) && (
            <div className="font-mono text-[11px] gs-text-muted break-all">
              日志: {desktopServerLogPath}
            </div>
          )}
          {actionError && (
            <div role="alert" className="text-[11px] gs-status-text-danger font-medium break-words">
              {actionError}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="md"
            leadingIcon="refresh"
            loading={retrying}
            disabled={restarting}
            testId="local-desktop-retry-button"
            onClick={() => void handleRetry()}
          >
            {retrying ? "重试中..." : "重试连接"}
          </Button>
          <Button
            variant="secondary"
            size="md"
            leadingIcon="server"
            loading={restarting}
            disabled={retrying}
            testId="local-desktop-restart-button"
            onClick={() => void handleRestart()}
          >
            {restarting ? "重启中..." : "重启本机服务"}
          </Button>
          <Button
            variant="ghost"
            size="md"
            leadingIcon={copyFeedback === "已复制诊断信息" ? "check" : "copy"}
            testId="local-desktop-copy-diagnostics-button"
            onClick={() => void handleCopyDiagnostics()}
          >
            {copyFeedback ?? "复制诊断信息"}
          </Button>
          <Button
            variant="ghost"
            size="md"
            leadingIcon="folder-open"
            testId="local-desktop-open-logs-button"
            onClick={() => void handleOpenLogs()}
          >
            打开日志目录
          </Button>
        </div>

        <div className="gs-hairline-t pt-3">
          <Button
            variant="ghost"
            size="md"
            fullWidth
            leadingIcon="globe"
            testId="local-desktop-switch-remote-button"
            onClick={() => enterRemoteServerSwitchMode()}
          >
            连接其他远程服务端…
          </Button>
        </div>
      </div>
    </div>
  );
}
