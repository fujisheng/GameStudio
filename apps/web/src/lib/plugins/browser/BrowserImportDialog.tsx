import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../../../components/icons";
import { StudioSelect } from "../../../components/ui/StudioSelect";
import { useBackOverlay } from "../../back-overlay-registry";
import {
  detectElectronChromiumBrowsers,
  executeElectronBrowserFileImport,
  executeElectronBrowserImport,
  isElectronRuntime,
  type ElectronDetectedChromiumBrowser,
  type ElectronImportBrowserId,
  type ElectronImportExecuteResult,
  type ElectronImportFilesResult,
} from "../../runtime";

export interface BrowserImportDialogProps {
  open: boolean;
  onClose: () => void;
  onImported?: () => void;
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsText(file);
  });
}

/**
 * 本地浏览器数据导入向导（仅 Chrome / Edge / Arc 同内核 + CSV 密码 / HTML 书签兜底）。
 * 严格用户打开时才执行只读探测，绝不在启动时扫描或读取敏感文件。
 */
export function BrowserImportDialog({
  open,
  onClose,
  onImported,
}: BrowserImportDialogProps) {
  const [tab, setTab] = useState<"browser" | "files">("browser");
  const [loadingDetect, setLoadingDetect] = useState(false);
  const [browsers, setBrowsers] = useState<ElectronDetectedChromiumBrowser[]>([]);
  const [selectedBrowserId, setSelectedBrowserId] = useState<ElectronImportBrowserId>("chrome");
  const [selectedProfile, setSelectedProfile] = useState<string>("");
  const [includeBookmarks, setIncludeBookmarks] = useState(true);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [includeCookies, setIncludeCookies] = useState(true);
  const [includePasswords, setIncludePasswords] = useState(false);
  const [domainFilterText, setDomainFilterText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browserResult, setBrowserResult] = useState<ElectronImportExecuteResult | null>(null);
  const [fileResult, setFileResult] = useState<ElectronImportFilesResult | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const htmlInputRef = useRef<HTMLInputElement | null>(null);

  useBackOverlay(open, onClose, "browser-import-dialog");

  const runDetect = useCallback(async () => {
    if (!isElectronRuntime()) return;
    setLoadingDetect(true);
    setError(null);
    try {
      const detected = await detectElectronChromiumBrowsers();
      setBrowsers(detected);
      const firstInstalled = detected.find((b) => b.installed && b.profiles.length > 0);
      if (firstInstalled) {
        setSelectedBrowserId(firstInstalled.browserId);
        setSelectedProfile(firstInstalled.profiles[0]!.profileDirName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "探测本地浏览器失败");
    } finally {
      setLoadingDetect(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBrowserResult(null);
    setFileResult(null);
    setError(null);
    void runDetect();
  }, [open, runDetect]);

  if (!open) return null;

  const currentBrowser = browsers.find((b) => b.browserId === selectedBrowserId) ?? null;
  const currentProfile =
    currentBrowser?.profiles.find((p) => p.profileDirName === selectedProfile) ??
    currentBrowser?.profiles[0] ??
    null;

  const needsKeychainNotice = includeCookies || includePasswords;

  const handleRunBrowserImport = async () => {
    if (!currentProfile) {
      setError("请先选择一个可用的浏览器配置文件。");
      return;
    }
    if (!includeBookmarks && !includeHistory && !includeCookies && !includePasswords) {
      setError("请至少勾选一项要导入的数据类型。");
      return;
    }
    setBusy(true);
    setError(null);
    setBrowserResult(null);
    try {
      const domainFilter = domainFilterText
        .split(/[,\s]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      const res = await executeElectronBrowserImport({
        browserId: currentProfile.browserId,
        profileDirName: currentProfile.profileDirName,
        includeBookmarks,
        includeHistory,
        includeCookies,
        includePasswords,
        ...(domainFilter.length > 0 ? { domainFilter } : {}),
      });
      setBrowserResult(res);
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入失败");
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    setFileResult(null);
    try {
      const text = await readFileText(file);
      const res = await executeElectronBrowserFileImport({ passwordsCsv: text });
      setFileResult(res);
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入 CSV 密码失败");
    } finally {
      setBusy(false);
    }
  };

  const handleImportHtml = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    setFileResult(null);
    try {
      const text = await readFileText(file);
      const res = await executeElectronBrowserFileImport({ bookmarksHtml: text });
      setFileResult(res);
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入 HTML 书签失败");
    } finally {
      setBusy(false);
    }
  };

  const node = (
    <div
      className="fixed inset-0 z-[94] flex items-center justify-center bg-black/45 p-3"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="导入其他浏览器数据"
        data-gs-overlay="true"
        data-testid="browser-import-dialog"
        className="gs-popover w-full max-w-[460px] max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-4 text-xs space-y-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-[13.5px] font-semibold text-[var(--gs-text)]">
              导入其他浏览器数据
            </h3>
            <p className="text-[11px] gs-text-muted">
              支持 Google Chrome、Microsoft Edge 与 Arc（同 Chromium 内核），绝不修改原浏览器数据。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭导入向导"
            data-testid="browser-import-close"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 gs-text-muted hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[var(--gs-surface-subtle)] p-0.5">
          <button
            type="button"
            data-testid="browser-import-tab-browser"
            onClick={() => setTab("browser")}
            className={`flex-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
              tab === "browser"
                ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                : "gs-text-muted hover:text-[var(--gs-text)]"
            }`}
          >
            从本机浏览器导入
          </button>
          <button
            type="button"
            data-testid="browser-import-tab-files"
            onClick={() => setTab("files")}
            className={`flex-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
              tab === "files"
                ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                : "gs-text-muted hover:text-[var(--gs-text)]"
            }`}
          >
            文件导入（CSV / HTML）
          </button>
        </div>

        {error && (
          <div className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
            {error}
          </div>
        )}

        {!isElectronRuntime() ? (
          <div className="gs-surface-subtle rounded-lg p-3 text-[11px] gs-text-muted">
            本机浏览器数据直读与加密密码库导入仅在 GameStudio 桌面端可用。
          </div>
        ) : tab === "browser" ? (
          <div className="space-y-3">
            {loadingDetect ? (
              <div className="flex items-center gap-2 py-4 text-[11px] gs-text-muted">
                <StudioIcon name="loader" size="xs" spin />
                <span>正在只读探测 Chrome / Edge / Arc 配置文件…</span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["chrome", "edge", "arc"] as const).map((bid) => {
                    const entry = browsers.find((b) => b.browserId === bid);
                    const installed = Boolean(entry?.installed && entry.profiles.length > 0);
                    const label =
                      bid === "chrome" ? "Chrome" : bid === "edge" ? "Edge" : "Arc";
                    const selected = selectedBrowserId === bid;
                    return (
                      <button
                        key={bid}
                        type="button"
                        data-testid={`browser-import-source-${bid}`}
                        disabled={!installed}
                        onClick={() => {
                          setSelectedBrowserId(bid);
                          setSelectedProfile(entry?.profiles[0]?.profileDirName ?? "");
                        }}
                        className={`rounded-lg border px-2 py-2 text-center text-[11px] transition disabled:opacity-40 ${
                          selected && installed
                            ? "border-[var(--gs-accent)] bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text)]"
                            : "border-[var(--gs-border)] gs-text-muted hover:text-[var(--gs-text)]"
                        }`}
                      >
                        <div>{label}</div>
                        <div className="text-[10px] opacity-75">
                          {installed ? `${entry!.profiles.length} 个配置` : "未检测到"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {currentBrowser && currentBrowser.profiles.length > 0 && (
                  <div className="block space-y-1">
                    <span className="text-[11px] gs-text-muted">选择配置文件（Profile）</span>
                    <StudioSelect
                      testId="browser-import-profile-select"
                      ariaLabel="选择配置文件"
                      size="sm"
                      value={currentProfile?.profileDirName ?? ""}
                      onChange={(nextVal) => setSelectedProfile(nextVal)}
                      options={currentBrowser.profiles.map((p) => ({
                        value: p.profileDirName,
                        label: `${p.displayName} (${p.profileDirName})`,
                      }))}
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[11px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="browser-import-opt-bookmarks"
                      checked={includeBookmarks}
                      onChange={(e) => setIncludeBookmarks(e.target.checked)}
                      className="accent-[var(--gs-accent)]"
                    />
                    <span>书签</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="browser-import-opt-history"
                      checked={includeHistory}
                      onChange={(e) => setIncludeHistory(e.target.checked)}
                      className="accent-[var(--gs-accent)]"
                    />
                    <span>历史记录</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="browser-import-opt-cookies"
                      checked={includeCookies}
                      onChange={(e) => setIncludeCookies(e.target.checked)}
                      className="accent-[var(--gs-accent)]"
                    />
                    <span>登录态 (Cookies)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="browser-import-opt-passwords"
                      checked={includePasswords}
                      onChange={(e) => setIncludePasswords(e.target.checked)}
                      className="accent-[var(--gs-accent)]"
                    />
                    <span>已保存密码</span>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] gs-text-muted">域名筛选（可选，留空导入全部）</span>
                  <input
                    type="text"
                    data-testid="browser-import-domain-filter"
                    value={domainFilterText}
                    onChange={(e) => setDomainFilterText(e.target.value)}
                    placeholder="如 github.com, example.com"
                    className="gs-input h-8 w-full rounded-lg border px-2.5 text-[11px] font-mono"
                  />
                </label>

                {needsKeychainNotice && (
                  <div
                    data-testid="browser-import-keychain-notice"
                    className="flex items-start gap-2 rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[10.5px] gs-text-muted"
                  >
                    <StudioIcon name="shield" size="xs" tone="warning" className="mt-0.5 shrink-0" />
                    <span>
                      即将请求系统钥匙串授权以一次性读取并重新加密迁入 GameStudio 独立保险库；临时 SQLite 拷贝会在完成后立即清除，绝不修改原浏览器。
                    </span>
                  </div>
                )}

                {browserResult && (
                  <div
                    data-testid="browser-import-result"
                    className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5 text-[11px]"
                  >
                    <div className="font-semibold text-[var(--gs-text)]">导入完成</div>
                    <div className="grid grid-cols-2 gap-1 gs-text-muted">
                      <span>书签：{browserResult.bookmarksImported} 条</span>
                      <span>历史：{browserResult.historyImported} 条</span>
                      <span>
                        Cookie：{browserResult.cookiesImported} 条（跳过 {browserResult.cookiesSkipped}）
                      </span>
                      <span>
                        密码：{browserResult.passwordsImported} 新增 / {browserResult.passwordsUpdated} 更新
                      </span>
                    </div>
                    {browserResult.warnings.map((w, idx) => (
                      <div key={idx} className="text-[10.5px] text-[var(--gs-warning)]">
                        {w}
                      </div>
                    ))}
                    {browserResult.needsFallback && (
                      <button
                        type="button"
                        onClick={() => setTab("files")}
                        className="gs-btn-ghost rounded-md border px-2 py-1 text-[10.5px]"
                      >
                        前往 CSV / HTML 兜底导入
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="gs-btn-ghost rounded-lg border px-3 py-1.5 text-[11.5px]"
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    data-testid="browser-import-submit"
                    disabled={busy || !currentProfile}
                    onClick={() => void handleRunBrowserImport()}
                    className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold disabled:opacity-50"
                  >
                    {busy && <StudioIcon name="loader" size="xs" spin />}
                    <span>开始导入</span>
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] gs-text-muted leading-relaxed">
              当 Windows v20 App-Bound 加密或钥匙串授权受阻时，可从 Chrome / Edge 导出标准密码 CSV 或 Netscape HTML 书签文件导入，全程无需钥匙串授权。
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="browser-import-csv-btn"
                disabled={busy}
                onClick={() => csvInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="key" size="xs" />
                <span>选择密码 CSV 文件</span>
              </button>
              <button
                type="button"
                data-testid="browser-import-html-btn"
                disabled={busy}
                onClick={() => htmlInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="bookmark-plus" size="xs" />
                <span>选择书签 HTML 文件</span>
              </button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleImportCsv(e)}
              />
              <input
                ref={htmlInputRef}
                type="file"
                accept=".html,.htm,text/html"
                className="hidden"
                onChange={(e) => void handleImportHtml(e)}
              />
            </div>

            {fileResult && (
              <div
                data-testid="browser-import-file-result"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1 text-[11px]"
              >
                <div className="font-semibold text-[var(--gs-text)]">文件导入完成</div>
                <div className="gs-text-muted">
                  书签：{fileResult.bookmarksImported} 条 · 密码：{fileResult.passwordsImported} 新增 /{" "}
                  {fileResult.passwordsUpdated} 更新（跳过 {fileResult.passwordsSkipped}）
                </div>
                {fileResult.warnings.map((w, idx) => (
                  <div key={idx} className="text-[10.5px] text-[var(--gs-warning)]">
                    {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
