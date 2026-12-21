import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  type BuiltinBrowserStatusResponse,
  type BuiltinBrowserStorageState,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { api } from "../../api";
import {
  getElectronVaultStatus,
  isCapacitorRuntime,
  isElectronRuntime,
  lockElectronVault,
  unlockElectronVault,
  type ElectronVaultStatusResult,
} from "../../runtime";
import type { PluginSettingsPanelProps } from "../types";
import { builtinBrowserApi } from "./api";
import { BrowserImportDialog } from "./BrowserImportDialog";
import { BrowserVaultDialog } from "./BrowserVaultDialog";

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function triggerJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsText(file);
  });
}

/** 内置浏览器插件扩展设置面板（AI 会话共享、本地浏览器导入、加密密码库、登录窗口与 storageState 导入导出） */
export function BrowserSettingsPanel({
  record,
  canManage,
  onRefreshPlugins,
}: PluginSettingsPanelProps) {
  const pluginActive = record.installed && record.enabled;
  const [status, setStatus] = useState<BuiltinBrowserStatusResponse | null>(null);
  const [vaultStatus, setVaultStatus] = useState<ElectronVaultStatusResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmExport, setConfirmExport] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const shareSessionDefault = record.config?.shareUserSessionByDefault !== false;
  const electronReady = isElectronRuntime();
  const isMobileCapacitor = isCapacitorRuntime();

  const loadVaultStatus = useCallback(async () => {
    if (!electronReady) return;
    try {
      const next = await getElectronVaultStatus();
      setVaultStatus(next);
    } catch {
      // ignore
    }
  }, [electronReady]);

  const loadStatus = useCallback(async () => {
    if (!pluginActive) return;
    setLoading(true);
    setError(null);
    try {
      const next = await builtinBrowserApi.getStatus();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取内置浏览器状态失败");
    } finally {
      setLoading(false);
    }
  }, [pluginActive]);

  useEffect(() => {
    void loadStatus();
    void loadVaultStatus();
  }, [loadStatus, loadVaultStatus]);

  if (!pluginActive) {
    return (
      <div
        data-testid="browser-settings-disabled-hint"
        className="text-[11px] gs-text-muted py-1"
      >
        安装并启用插件后，可在此管理独立浏览器内核、独立登录窗口与
        storageState.json 会话导入导出。
      </div>
    );
  }

  const handleOpenLoginWindow = async () => {
    setBusyAction("login_open");
    setError(null);
    setNotice(null);
    try {
      const next = await builtinBrowserApi.openLoginWindow();
      setStatus(next);
      setNotice("已打开可见登录窗口，完成登录或 2FA 后点击「返回后台运行」即可保留登录态。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "打开登录窗口失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleReturnHeadless = async () => {
    setBusyAction("login_close");
    setError(null);
    setNotice(null);
    try {
      const next = await builtinBrowserApi.closeLoginWindow();
      setStatus(next);
      setNotice("已切回后台无头运行，独立 Profile 登录态已持久化。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "返回后台运行失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleShareSession = async () => {
    const nextValue = !shareSessionDefault;
    setBusyAction("share_session");
    setError(null);
    setNotice(null);
    try {
      await api.updateStudioPlugin(BUILTIN_BROWSER_PLUGIN_ID, {
        config: {
          ...(record.config ?? {}),
          shareUserSessionByDefault: nextValue,
        },
      });
      await onRefreshPlugins?.();
      await loadStatus();
      setNotice(
        nextValue
          ? "已开启：AI 后台空间默认共享你的登录态（仍禁止导出 Cookie 与访问密码库）。"
          : "已关闭：AI 后台空间默认使用空白隔离会话，需手动登录。",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新 AI 会话共享设置失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleVaultLock = async () => {
    if (!electronReady) return;
    setBusyAction("vault_lock");
    setError(null);
    try {
      const next = vaultStatus?.locked
        ? await unlockElectronVault()
        : await lockElectronVault();
      if (next) setVaultStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换密码库锁定状态失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportStorage = async () => {
    setConfirmExport(false);
    setBusyAction("export");
    setError(null);
    setNotice(null);
    try {
      const res = await builtinBrowserApi.exportStorageState();
      triggerJsonDownload("gs-browser-storageState.json", res.storageState);
      setNotice(
        `已导出 ${res.cookieCount} 条 Cookie、${res.originCount} 个站点 localStorage。${res.warning}`,
      );
      void loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出 storageState.json 失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setBusyAction("import");
    setError(null);
    setNotice(null);
    try {
      const text = await readFileAsText(file);
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object") {
        throw new Error("无效的 JSON 文件");
      }
      const candidate =
        "storageState" in parsed &&
        parsed.storageState &&
        typeof parsed.storageState === "object"
          ? (parsed.storageState as BuiltinBrowserStorageState)
          : (parsed as BuiltinBrowserStorageState);
      if (!Array.isArray(candidate.cookies)) {
        throw new Error("storageState.json 缺少 cookies 数组");
      }
      const res = await builtinBrowserApi.importStorageState({
        cookies: candidate.cookies,
        origins: Array.isArray(candidate.origins) ? candidate.origins : [],
      });
      const warnSuffix =
        res.warnings.length > 0 ? `（提示：${res.warnings.join("；")}）` : "";
      setNotice(
        `已导入 ${res.importedCookies} 条 Cookie、${res.importedOrigins} 个站点 localStorage（跳过 ${res.skippedCookies} 条）${warnSuffix}`,
      );
      void loadStatus();
    } catch (err) {
      setError(
        err instanceof Error ? `导入失败：${err.message}` : "导入 storageState.json 失败",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetProfile = async () => {
    setBusyAction("reset");
    setError(null);
    setNotice(null);
    setConfirmReset(false);
    try {
      const res = await builtinBrowserApi.resetProfile();
      setStatus(res.status);
      setNotice("已清空插件独立 Profile 与缓存，未影响本机任何浏览器。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "清空独立 Profile 失败");
    } finally {
      setBusyAction(null);
    }
  };

  const runtime = status?.runtime;
  const runStateLabel = !status
    ? loading
      ? "检测中…"
      : "未获取"
    : status.running
      ? status.mode === "headed"
        ? "可见登录窗口"
        : "后台运行中"
      : runtime?.status === "downloading" || runtime?.status === "extracting"
        ? `准备内核中 ${Math.round(runtime.progressPercent)}%`
        : status.status === "starting"
          ? "启动中…"
          : "已停止";

  return (
    <div data-testid="browser-settings-panel" className="space-y-3 text-[11px]">
      {isMobileCapacitor && (
        <div
          data-testid="browser-settings-desktop-only-note"
          className="gs-callout gs-callout-warning rounded-lg px-2.5 py-2 text-[11px] leading-snug"
        >
          内置浏览器仅桌面端可用：手机端仅保留服务端内核状态、AI 登录态共享开关与独立 Profile 清空；独立登录窗口、密码库、浏览器导入与文件导出请在桌面端操作。
        </div>
      )}

      {(error || notice) && (
        <div
          data-testid={error ? "browser-settings-error" : "browser-settings-notice"}
          className={`gs-callout ${error ? "gs-callout-danger" : ""} flex items-start justify-between gap-2 rounded-lg px-2.5 py-1.5`}
        >
          <span className="leading-snug break-all">{error ?? notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => {
              setError(null);
              setNotice(null);
            }}
            className="shrink-0 gs-text-muted hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      )}

      {/* 1. 内核与 Profile 状态 */}
      <div
        data-testid="browser-settings-runtime-status"
        className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[var(--gs-text)]">
            独立内核与 Profile 状态
          </span>
          <button
            type="button"
            data-testid="browser-settings-refresh-btn"
            disabled={loading}
            onClick={() => void loadStatus()}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] disabled:opacity-50"
          >
            <StudioIcon name="refresh" size="xs" spin={loading} />
            <span>刷新</span>
          </button>
        </div>
        <div className="grid gap-1 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2">
            <span className="gs-text-muted">内核引擎</span>
            <span className="font-mono text-[var(--gs-text)]">
              {runtime?.engine === "electron" || status?.renderMode === "direct"
                ? `Electron 原生 Chromium ${runtime?.version ?? ""}`.trim()
                : runtime?.ready
                  ? `Chrome for Testing ${runtime.version ?? ""}`
                  : "首次打开自动下载"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="gs-text-muted">运行状态</span>
            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
              {runStateLabel}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            <span className="gs-text-muted shrink-0">独立 Profile</span>
            <span
              className="font-mono text-[var(--gs-text)] truncate"
              title={status?.profileDir}
            >
              {status?.profileDir ?? "-"}
              {typeof status?.profileSizeBytes === "number"
                ? ` (${formatBytes(status.profileSizeBytes)})`
                : ""}
            </span>
          </div>
        </div>
      </div>

      {/* 1.5 AI 会话共享开关（自动保存） */}
      <div
        data-testid="browser-settings-ai-session-section"
        className="flex items-center justify-between gap-3 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-semibold text-[var(--gs-text)]">
            AI 后台空间共享我的登录态
          </div>
          <div className="text-[10.5px] gs-text-muted">
            默认开启，AI 可直接访问已登录站点但严禁导出 Cookie 或读取密码库；关闭后 AI 空间默认使用空白隔离会话。
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={shareSessionDefault}
          data-testid="browser-settings-share-session-toggle"
          disabled={!canManage || busyAction !== null}
          onClick={() => void handleToggleShareSession()}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
            shareSessionDefault ? "bg-[var(--gs-accent)]" : "bg-[var(--gs-border-strong)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-[var(--gs-surface)] transition-transform ${
              shareSessionDefault ? "translate-x-5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {/* 1.6 本地浏览器数据导入与加密密码库 */}
      {!isMobileCapacitor && (
      <div
        data-testid="browser-settings-vault-import-section"
        className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="font-semibold text-[var(--gs-text)]">
              数据导入与加密密码库
            </div>
            <div className="text-[10.5px] gs-text-muted">
              支持从 Chrome / Edge / Arc（或 CSV / HTML）导入书签、历史、Cookies 与密码；密码仅存于本机桌面端 Keychain / AES-256-GCM 保险库。
            </div>
          </div>
          {vaultStatus && (
            <span
              data-testid="browser-settings-vault-badge"
              className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]"
            >
              {!vaultStatus.available
                ? "安全存储不可用"
                : vaultStatus.locked
                  ? `已锁定 · ${vaultStatus.credentialCount} 条`
                  : `已解锁 · ${vaultStatus.credentialCount} 条`}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="browser-settings-open-import-wizard"
            disabled={!canManage}
            onClick={() => setImportOpen(true)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
          >
            <StudioIcon name="download" size="xs" />
            <span>导入其他浏览器数据…</span>
          </button>
          <button
            type="button"
            data-testid="browser-settings-open-vault"
            disabled={!canManage}
            onClick={() => setVaultOpen(true)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
          >
            <StudioIcon name="key" size="xs" />
            <span>已保存密码管理…</span>
          </button>
          {electronReady && vaultStatus?.available && (
            <button
              type="button"
              data-testid="browser-settings-vault-lock-btn"
              disabled={!canManage || busyAction === "vault_lock"}
              onClick={() => void handleToggleVaultLock()}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
            >
              <StudioIcon name={vaultStatus.locked ? "unlock" : "lock"} size="xs" />
              <span>{vaultStatus.locked ? "解锁密码库" : "锁定密码库"}</span>
            </button>
          )}
        </div>
      </div>
      )}

      {/* 2. 可见登录窗口 */}
      {!isMobileCapacitor && (
      <div
        data-testid="browser-settings-login-window-section"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-semibold text-[var(--gs-text)]">独立登录窗口</div>
          <div className="text-[10.5px] gs-text-muted">
            在独立可见窗口完成 2FA / Passkey 登录，关闭或切回后保留同一 Profile 登录态。
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="browser-settings-open-login-window"
            disabled={!canManage || busyAction !== null}
            onClick={() => void handleOpenLoginWindow()}
            className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
          >
            <StudioIcon name="external-link" size="xs" />
            <span>打开登录窗口</span>
          </button>
          <button
            type="button"
            data-testid="browser-settings-return-headless"
            disabled={!canManage || busyAction !== null}
            onClick={() => void handleReturnHeadless()}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
          >
            <span>返回后台运行</span>
          </button>
        </div>
      </div>
      )}

      {/* 3. storageState.json 导入 / 导出 与 清空 Profile */}
      <div
        data-testid="browser-settings-storage-section"
        className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-2"
      >
        <div className="space-y-0.5">
          <div className="font-semibold text-[var(--gs-text)]">
            {isMobileCapacitor
              ? "独立 Profile 维护"
              : "会话数据导入 / 导出（storageState.json）"}
          </div>
          <div className="text-[10.5px] gs-text-muted">
            {isMobileCapacitor
              ? "清空服务端内置浏览器的独立 Profile 与缓存；storageState.json 导入导出请在桌面端操作。"
              : "仅限本机用户操作，不对 AI Worker 开放。导出文件含敏感登录态凭证，请妥善保管。"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isMobileCapacitor && (
            <>
              {!confirmExport ? (
                <button
                  type="button"
                  data-testid="browser-settings-export-storage"
                  disabled={!canManage || busyAction !== null}
                  onClick={() => setConfirmExport(true)}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                >
                  <StudioIcon name="download" size="xs" />
                  <span>导出 storageState.json</span>
                </button>
              ) : (
                <div
                  data-testid="browser-settings-export-confirm-bar"
                  className="inline-flex flex-wrap items-center gap-1.5 rounded-md bg-[var(--gs-surface-subtle)] px-2 py-1"
                >
                  <span className="text-[10.5px] text-[var(--gs-warning)]">
                    导出不含密码库，但含明文登录态 Cookie，确认导出？
                  </span>
                  <button
                    type="button"
                    data-testid="browser-settings-export-confirm"
                    disabled={!canManage || busyAction !== null}
                    onClick={() => void handleExportStorage()}
                    className="gs-btn-primary rounded-md px-2 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
                  >
                    确认导出
                  </button>
                  <button
                    type="button"
                    data-testid="browser-settings-export-cancel"
                    onClick={() => setConfirmExport(false)}
                    className="gs-btn-ghost rounded-md border px-2 py-0.5 text-[10.5px]"
                  >
                    取消
                  </button>
                </div>
              )}
              <button
                type="button"
                data-testid="browser-settings-import-storage"
                disabled={!canManage || busyAction !== null}
                onClick={() => fileInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="file-up" size="xs" />
                <span>导入 storageState.json</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                data-testid="browser-settings-import-file-input"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
            </>
          )}

          {!confirmReset ? (
            <button
              type="button"
              data-testid="browser-settings-reset-profile"
              disabled={!canManage || busyAction !== null}
              onClick={() => setConfirmReset(true)}
              className="gs-btn-danger inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="trash" size="xs" />
              <span>清空独立 Profile</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[10.5px] text-[var(--gs-danger)]">确认清空？</span>
              <button
                type="button"
                data-testid="browser-settings-reset-profile-confirm"
                disabled={!canManage || busyAction !== null}
                onClick={() => void handleResetProfile()}
                className="gs-btn-danger rounded-md border px-2 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
              >
                确认
              </button>
              <button
                type="button"
                data-testid="browser-settings-reset-profile-cancel"
                onClick={() => setConfirmReset(false)}
                className="gs-btn-ghost rounded-md border px-2 py-0.5 text-[10.5px]"
              >
                取消
              </button>
            </div>
          )}
        </div>
      </div>

      {!isMobileCapacitor && (
        <>
          <BrowserImportDialog
            open={importOpen}
            onClose={() => setImportOpen(false)}
            onImported={() => {
              void loadStatus();
              void loadVaultStatus();
            }}
          />
          <BrowserVaultDialog
            open={vaultOpen}
            onClose={() => setVaultOpen(false)}
            onChanged={() => {
              void loadVaultStatus();
            }}
          />
        </>
      )}
    </div>
  );
}
