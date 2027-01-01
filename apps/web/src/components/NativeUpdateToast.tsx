import { useEffect, useState } from "react";
import { StudioIcon } from "./icons";
import { ToastStackPortal, useToastStackSlot } from "./ui/Toast";
import {
  isDesktopRuntime,
  isNativeAppRuntime,
  subscribeDesktopUpdateProgress,
  type DesktopUpdateProgressPayload,
} from "../lib/runtime";
import { isQaUpdateToastSuppressed } from "../lib/web-build";
import {
  applyAndroidApkUpdate,
  applyDesktopUpdate,
  applyMobileWebOtaUpdate,
  buildGithubReleasesUrl,
  checkForUpdates,
  dismissDesktopUpdateHandoffState,
  formatUpdateError,
  getDesktopUpdateHandoffState,
  loadUpdatePreferences,
  openAndroidUnknownSourcesSettings,
  openDesktopUpdateErrorLogDir,
  subscribeMobileUpdateProgress,
  type DesktopUpdateHandoffState,
  type FormattedUpdateError,
  type UpdateCheckOutcome,
} from "../lib/update-manager";

interface NativeUpdateToastProps {
  serverVersion: string | null;
  /** Optional dev-only QA gallery preview payload; never set in production. */
  previewOutcome?: UpdateCheckOutcome | null;
}

/**
 * 原生端（桌面 Tauri / 手机 Capacitor）非阻塞更新提示条：
 * - 替代原 `frontend-update-toast` 在原生壳内的失效浏览器重载，真正执行签名校验 + 一键应用/重启/安装；
 * - 严格复用 `--gs-*` 令牌与右下角浮层槽位，绝不遮挡主会话输入区。
 */
export function NativeUpdateToast({
  serverVersion,
  previewOutcome = null,
}: NativeUpdateToastProps) {
  const isNative = isNativeAppRuntime() || Boolean(previewOutcome);
  const suppressedByQa = !previewOutcome && isQaUpdateToastSuppressed();
  const stackSlot = useToastStackSlot();
  const [outcome, setOutcome] = useState<UpdateCheckOutcome | null>(previewOutcome);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<FormattedUpdateError | null>(null);
  const [handoffState, setHandoffState] = useState<DesktopUpdateHandoffState | null>(null);
  const [needsUnknownSourcesPerm, setNeedsUnknownSourcesPerm] = useState(false);

  useEffect(() => {
    if (!applying) {
      setProgressText(null);
      return;
    }
    const unsubDesktop = subscribeDesktopUpdateProgress((payload: DesktopUpdateProgressPayload) => {
      if (payload.phase === "downloading" && payload.totalBytes && payload.totalBytes > 0) {
        const pct = Math.min(
          100,
          Math.round((payload.downloadedBytes / payload.totalBytes) * 100),
        );
        setProgressText(`正在下载 v${payload.version ?? ""}（${pct}%）`);
      } else if (payload.message) {
        setProgressText(payload.message);
      }
    });
    const unsubMobile = subscribeMobileUpdateProgress((ev) => {
      if (ev.message) {
        setProgressText(ev.message);
      }
    });
    return () => {
      unsubDesktop();
      unsubMobile();
    };
  }, [applying]);

  useEffect(() => {
    if (!needsUnknownSourcesPerm || typeof document === "undefined") return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        setNeedsUnknownSourcesPerm(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [needsUnknownSourcesPerm]);

  useEffect(() => {
    if (previewOutcome || suppressedByQa || !isDesktopRuntime()) return;
    let cancelled = false;
    void getDesktopUpdateHandoffState().then((st) => {
      if (!cancelled) setHandoffState(st);
    });
    return () => {
      cancelled = true;
    };
  }, [previewOutcome, suppressedByQa]);

  useEffect(() => {
    if (previewOutcome) {
      setOutcome(previewOutcome);
      return;
    }
    if (suppressedByQa || !isNative) return;
    const prefs = loadUpdatePreferences();
    if (!prefs.autoCheck) return;

    let cancelled = false;
    const runCheck = () => {
      void checkForUpdates({ serverVersion })
        .then((res) => {
          if (!cancelled) {
            setOutcome(res);
          }
        })
        .catch(() => undefined);
    };

    const initialTimer = window.setTimeout(runCheck, 2500);
    const interval = window.setInterval(runCheck, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [isNative, previewOutcome, serverVersion, suppressedByQa]);

  const showHandoffFailure =
    !suppressedByQa &&
    !previewOutcome &&
    isDesktopRuntime() &&
    handoffState?.phase === "failed" &&
    !handoffState.acknowledged;

  if (suppressedByQa || !isNative) {
    return null;
  }

  if (!outcome || outcome.status !== "update_available") {
    if (!showHandoffFailure || !handoffState) {
      return null;
    }
    const handleRetryFailedHandoff = async () => {
      setApplying(true);
      setErrorInfo(null);
      try {
        await applyDesktopUpdate({
          preferredEndpoint: handoffState.stagedEndpoint ?? null,
          expectedVersion: handoffState.targetVersion || null,
          relaunch: true,
          reuseStagedArtifact: true,
        });
      } catch (err) {
        setErrorInfo(formatUpdateError(err));
        const latest = await getDesktopUpdateHandoffState();
        if (latest) setHandoffState(latest);
      } finally {
        setApplying(false);
      }
    };
    const handleDismissFailedHandoff = async () => {
      const ok = await dismissDesktopUpdateHandoffState();
      if (ok) {
        setHandoffState((prev) => (prev ? { ...prev, acknowledged: true } : null));
      }
    };
    const failureCard = (
      <div
        data-testid="native-update-handoff-failure-toast"
        role="status"
        aria-live="polite"
        className={
          stackSlot
            ? "gs-v3-toast-card gs-floating w-[min(24rem,calc(100vw-24px))] flex flex-col gap-1.5 rounded-xl px-3 py-2.5 text-xs"
            : "gs-v3-toast-card gs-floating gs-mobile-toast-clearance fixed bottom-[calc(env(safe-area-inset-bottom,0px)+36px)] left-3 right-3 sm:left-auto sm:right-4 sm:w-[24rem] z-40 flex flex-col gap-1.5 rounded-xl px-3 py-2.5 text-xs"
        }
      >
        <div className="flex items-center gap-2">
          <StudioIcon name="alert-circle" size="sm" tone="danger" />
          <span className="min-w-0 flex-1 text-[var(--gs-text)]">
            上次更新至 v{handoffState.targetVersion} 未完成
          </span>
          <button
            type="button"
            data-testid="native-update-handoff-retry-btn"
            disabled={applying}
            onClick={() => void handleRetryFailedHandoff()}
            className="gs-btn-primary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-60"
          >
            {applying ? "处理中..." : "重试安装"}
          </button>
          <button
            type="button"
            data-testid="native-update-handoff-dismiss-btn"
            aria-label="忽略失败提示"
            onClick={() => void handleDismissFailedHandoff()}
            className="gs-icon-btn rounded-md p-1 text-[var(--gs-text-muted)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
        {handoffState.errorMessage && (
          <div className="text-[11px] text-[var(--gs-danger)]">
            {handoffState.errorMessage}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-[11px] gs-text-muted">
          <button
            type="button"
            data-testid="native-update-handoff-open-log-btn"
            className="underline hover:text-[var(--gs-text)]"
            onClick={() => void openDesktopUpdateErrorLogDir()}
          >
            查看日志
          </button>
          <a
            href={buildGithubReleasesUrl()}
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-[var(--gs-text)]"
          >
            手动下载
          </a>
        </div>
      </div>
    );
    return stackSlot ? <ToastStackPortal>{failureCard}</ToastStackPortal> : failureCard;
  }

  const updateKey =
    outcome.desktopUpdate?.version ??
    outcome.mobilePlan?.webBundle?.buildId ??
    outcome.mobilePlan?.androidApk?.version ??
    null;

  if (!updateKey || dismissedKey === updateKey) {
    return null;
  }

  const isDesktopUpdate = outcome.platform === "desktop" && Boolean(outcome.desktopUpdate?.available);
  const isMobileWebOta =
    outcome.platform === "mobile" && outcome.mobilePlan?.action === "web_ota";
  const isMobileApk =
    outcome.platform === "mobile" &&
    (outcome.mobilePlan?.action === "native_apk_required" ||
      outcome.mobilePlan?.action === "native_apk_available");

  if (!isDesktopUpdate && !isMobileWebOta && !isMobileApk) {
    return null;
  }

  const titleText = isDesktopUpdate
    ? `发现桌面端 v${outcome.desktopUpdate?.version}（原位更新并同步重启本地服务）`
    : isMobileWebOta
      ? `发现新版界面 v${outcome.mobilePlan?.webBundle?.version}（无需重装）`
      : `发现新版 Android 壳 v${outcome.mobilePlan?.androidApk?.version}`;

  const actionLabel = isDesktopUpdate
    ? "更新并重启"
    : isMobileWebOta
      ? "立即应用"
      : "一键安装";

  const handleApply = async () => {
    setApplying(true);
    setErrorInfo(null);
    setNeedsUnknownSourcesPerm(false);
    try {
      if (isDesktopUpdate) {
        await applyDesktopUpdate({
          preferredEndpoint: outcome.desktopUpdate?.sourceEndpoint ?? null,
          expectedVersion: outcome.desktopUpdate?.version ?? null,
          relaunch: true,
        });
      } else if (isMobileWebOta && outcome.mobilePlan?.webBundle) {
        await applyMobileWebOtaUpdate(outcome.mobilePlan.webBundle, {
          applyImmediately: true,
        });
      } else if (isMobileApk && outcome.mobilePlan?.androidApk) {
        await applyAndroidApkUpdate(outcome.mobilePlan.androidApk);
      }
    } catch (err) {
      const formatted = formatUpdateError(err);
      if (formatted.isPermissionRequired) {
        setNeedsUnknownSourcesPerm(true);
      }
      setErrorInfo(formatted);
    } finally {
      setApplying(false);
    }
  };

  const manualReleasesUrl = buildGithubReleasesUrl();

  const isMobileApkRequired =
    outcome.platform === "mobile" &&
    outcome.mobilePlan?.action === "native_apk_required";

  const card = (
    <>
    <div
      data-testid="native-update-toast"
      role="status"
      aria-live="polite"
      className={
        stackSlot
          ? "gs-v3-toast-card gs-floating w-[min(24rem,calc(100vw-24px))] flex flex-col gap-1.5 rounded-xl px-3 py-2.5 text-xs"
          : "gs-v3-toast-card gs-floating gs-mobile-toast-clearance fixed bottom-[calc(env(safe-area-inset-bottom,0px)+36px)] left-3 right-3 sm:left-auto sm:right-4 sm:w-[24rem] z-40 flex flex-col gap-1.5 rounded-xl px-3 py-2.5 text-xs"
      }
    >
      <div className="flex items-center gap-2">
        <StudioIcon name="sparkles" size="sm" tone="accent" />
        <span className="min-w-0 flex-1 text-[var(--gs-text)]">{titleText}</span>
        {needsUnknownSourcesPerm ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="native-update-perm-btn"
              onClick={() => void openAndroidUnknownSourcesSettings()}
              className="gs-btn-primary shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium"
            >
              去授权
            </button>
            <button
              type="button"
              data-testid="native-update-retry-btn"
              disabled={applying}
              onClick={() => void handleApply()}
              className="gs-btn-secondary shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-60"
            >
              重试安装
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-testid="native-update-apply-btn"
            disabled={applying}
            onClick={() => void handleApply()}
            className="gs-btn-primary inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-60"
          >
            <StudioIcon name="refresh" size="xs" spin={applying} />
            <span>{applying ? "处理中..." : actionLabel}</span>
          </button>
        )}
        <button
          type="button"
          aria-label="稍后提醒"
          onClick={() => setDismissedKey(updateKey)}
          className="gs-icon-btn rounded-md p-1 text-[var(--gs-text-muted)]"
        >
          <StudioIcon name="close" size="xs" />
        </button>
      </div>
      {progressText && (
        <div
          data-testid="native-update-progress"
          className="text-[11px] gs-text-muted"
        >
          {progressText}
        </div>
      )}
      {outcome.requiresMeteredConfirm && (
        <div className="text-[11px] gs-text-muted">
          当前为移动网络，点击上方按钮即确认使用流量下载
        </div>
      )}
      {errorInfo && (
        <div className="space-y-1 text-[11px]">
          <div className="text-[var(--gs-danger)]">{errorInfo.summary}</div>
          <div className="flex flex-wrap items-center gap-2 gs-text-muted">
            <a
              data-testid="native-update-manual-link"
              href={manualReleasesUrl}
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-[var(--gs-text)]"
            >
              手动下载安装包
            </a>
          </div>
          <details
            data-testid="native-update-error-details"
            className="gs-text-muted"
          >
            <summary className="cursor-pointer select-none">技术详情</summary>
            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px]">
              {errorInfo.detail}
            </pre>
          </details>
        </div>
      )}
    </div>
    {isMobileApkRequired ? (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="需要升级客户端"
        data-testid="native-force-update-dialog"
        className="gs-modal-scrim fixed inset-0 z-[90] flex items-center justify-center p-4"
      >
        <div className="gs-surface-elevated w-full max-w-sm rounded-2xl border border-[var(--gs-border)] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
            <StudioIcon name="download" size="sm" tone="accent" />
            <span>发现必需更新</span>
          </div>
          <p className="text-xs leading-relaxed gs-text-secondary">
            当前客户端版本过低，需要安装新版 Android 壳 v
            {outcome.mobilePlan?.androidApk?.version ?? ""} 后继续连接工作台。
          </p>
          {progressText ? (
            <div className="text-[11px] gs-text-muted">{progressText}</div>
          ) : null}
          {errorInfo ? (
            <div className="space-y-1 text-[11px]">
              <div className="text-[var(--gs-danger)]">{errorInfo.summary}</div>
              <a
                href={manualReleasesUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-block underline gs-text-muted hover:text-[var(--gs-text)]"
              >
                手动下载安装包
              </a>
            </div>
          ) : null}
          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApply()}
            className="gs-btn-primary min-h-[44px] w-full rounded-xl text-xs font-semibold disabled:opacity-60"
          >
            {applying ? "正在下载安装包…" : "立即下载并安装"}
          </button>
        </div>
      </div>
    ) : null}
    </>
  );

  return stackSlot ? <ToastStackPortal>{card}</ToastStackPortal> : card;
}
