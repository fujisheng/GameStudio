import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import type { BuiltinBrowserStorageState } from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { useBackOverlay } from "../../back-overlay-registry";
import {
  cancelElectronBrowserImport,
  detectElectronChromiumBrowsers,
  executeElectronBrowserFileImport,
  executeElectronBrowserImport,
  isElectronRuntime,
  listenElectronBrowserEvents,
  type ElectronDetectedChromiumBrowser,
  type ElectronDetectedChromiumProfile,
  type ElectronImportBrowserId,
  type ElectronImportExecuteResult,
  type ElectronImportFilesResult,
  type ElectronImportPhase,
  type ElectronImportProgressPayload,
  type ElectronImportTargetProfile,
} from "../../runtime";
import { builtinBrowserApi } from "./api";

export interface BrowserImportDialogProps {
  open: boolean;
  onClose: () => void;
  onImported?: () => void;
}

type FileResultSummary = ElectronImportFilesResult & {
  cookiesImported?: number;
  cookiesSkipped?: number;
  originsImported?: number;
};

const PHASE_LABELS: Record<ElectronImportPhase, string> = {
  detecting: "扫描浏览器",
  preparing: "准备导入",
  keychain: "等待钥匙串授权",
  reading: "读取数据",
  bookmarks: "导入书签",
  history: "导入历史记录",
  cookies: "导入登录态 Cookies",
  passwords: "加密导入密码",
  reloading: "刷新网页登录态",
  done: "导入完成",
  cancelled: "已取消",
  error: "导入异常",
};

function makeProfileKey(browserId: ElectronImportBrowserId, profileDirName: string): string {
  return `${browserId}::${profileDirName}`;
}

function makeJobId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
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

function shortBrowserLabel(bid: ElectronImportBrowserId): string {
  if (bid === "chrome") return "Chrome";
  if (bid === "edge") return "Edge";
  return "Arc";
}

/**
 * 本地浏览器数据导入向导（仅 Chrome / Edge / Arc 同内核 + CSV 密码 / HTML 书签 / storageState.json 兜底）。
 * 弹窗立即打开，后台 worker_thread 异步扫描与导入，全程可取消、不冻结主线程/UI，并支持多浏览器多配置同时导入。
 */
export function BrowserImportDialog({
  open,
  onClose,
  onImported,
}: BrowserImportDialogProps) {
  const [tab, setTab] = useState<"browser" | "files">("browser");
  const [loadingDetect, setLoadingDetect] = useState(false);
  const [browsers, setBrowsers] = useState<ElectronDetectedChromiumBrowser[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [includeBookmarks, setIncludeBookmarks] = useState(true);
  const [includeHistory, setIncludeHistory] = useState(true);
  const [includeCookies, setIncludeCookies] = useState(true);
  const [includePasswords, setIncludePasswords] = useState(false);
  const [domainFilterText, setDomainFilterText] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<ElectronImportProgressPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [browserResult, setBrowserResult] = useState<ElectronImportExecuteResult | null>(null);
  const [fileResult, setFileResult] = useState<FileResultSummary | null>(null);

  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const htmlInputRef = useRef<HTMLInputElement | null>(null);
  const storageJsonInputRef = useRef<HTMLInputElement | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const runGenRef = useRef(0);
  const busyOrDetectRef = useRef(false);
  busyOrDetectRef.current = busy || loadingDetect;

  const handleClose = useCallback(() => {
    const activeId = activeJobIdRef.current;
    if (activeId) {
      activeJobIdRef.current = null;
      void cancelElectronBrowserImport(activeId);
    }
    runGenRef.current += 1;
    setLoadingDetect(false);
    setBusy(false);
    setCancelling(false);
    onClose();
  }, [onClose]);

  useBackOverlay(open, handleClose, "browser-import-dialog");

  const runDetect = useCallback(async () => {
    if (!isElectronRuntime()) return;
    const gen = ++runGenRef.current;
    const prevJob = activeJobIdRef.current;
    if (prevJob) {
      void cancelElectronBrowserImport(prevJob);
    }
    const jobId = makeJobId("detect");
    activeJobIdRef.current = jobId;
    setLoadingDetect(true);
    setError(null);
    setProgress({
      jobId,
      phase: "detecting",
      targetIndex: 0,
      targetCount: 3,
      processed: 0,
      total: 3,
      percent: 5,
      message: "正在异步扫描本机 Chrome / Edge / Arc 配置文件…",
    });
    try {
      const detected = await detectElectronChromiumBrowsers(jobId);
      if (runGenRef.current !== gen) return;
      setBrowsers(detected);
      const firstProfile = detected
        .flatMap((b) => (b.installed ? b.profiles : []))
        .find(Boolean);
      setSelectedKeys(
        firstProfile
          ? new Set([makeProfileKey(firstProfile.browserId, firstProfile.profileDirName)])
          : new Set(),
      );
    } catch (err) {
      if (runGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "探测本地浏览器失败");
    } finally {
      if (runGenRef.current === gen) {
        if (activeJobIdRef.current === jobId) activeJobIdRef.current = null;
        setLoadingDetect(false);
        setProgress(null);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBrowserResult(null);
    setFileResult(null);
    setError(null);
    setProgress(null);
    setCancelling(false);
    void runDetect();
    return () => {
      const activeId = activeJobIdRef.current;
      if (activeId) {
        activeJobIdRef.current = null;
        void cancelElectronBrowserImport(activeId);
      }
      runGenRef.current += 1;
    };
  }, [open, runDetect]);

  useEffect(() => {
    if (!open || !isElectronRuntime()) return;
    return listenElectronBrowserEvents((ev) => {
      if (ev.kind !== "import_progress" || !ev.payload) return;
      const payload = ev.payload as unknown as ElectronImportProgressPayload;
      if (!payload.jobId || payload.jobId !== activeJobIdRef.current) return;
      setProgress(payload);
    });
  }, [open]);

  const allProfiles = useMemo<ElectronDetectedChromiumProfile[]>(
    () => browsers.flatMap((b) => (b.installed ? b.profiles : [])),
    [browsers],
  );

  const selectedTargets = useMemo<ElectronImportTargetProfile[]>(
    () =>
      allProfiles
        .filter((p) => selectedKeys.has(makeProfileKey(p.browserId, p.profileDirName)))
        .map((p) => ({ browserId: p.browserId, profileDirName: p.profileDirName })),
    [allProfiles, selectedKeys],
  );

  if (!open) return null;

  const needsKeychainNotice = includeCookies || includePasswords;

  const toggleProfile = (browserId: ElectronImportBrowserId, profileDirName: string) => {
    const key = makeProfileKey(browserId, profileDirName);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleBrowserGroup = (bid: ElectronImportBrowserId) => {
    const entry = browsers.find((b) => b.browserId === bid);
    if (!entry || !entry.installed || entry.profiles.length === 0) return;
    const keys = entry.profiles.map((p) => makeProfileKey(bid, p.profileDirName));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const allSelected = keys.every((k) => next.has(k));
      if (allSelected) {
        for (const k of keys) next.delete(k);
      } else {
        for (const k of keys) next.add(k);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allProfiles.length === 0) return;
    const allSelected = allProfiles.every((p) =>
      selectedKeys.has(makeProfileKey(p.browserId, p.profileDirName)),
    );
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(
        new Set(allProfiles.map((p) => makeProfileKey(p.browserId, p.profileDirName))),
      );
    }
  };

  const handleCancelActiveJob = () => {
    const activeId = activeJobIdRef.current;
    if (!activeId) return;
    setCancelling(true);
    void cancelElectronBrowserImport(activeId);
  };

  const handleRunBrowserImport = async () => {
    if (selectedTargets.length === 0) {
      setError("请至少勾选一个浏览器配置文件。");
      return;
    }
    if (!includeBookmarks && !includeHistory && !includeCookies && !includePasswords) {
      setError("请至少勾选一项要导入的数据类型。");
      return;
    }
    const gen = ++runGenRef.current;
    const jobId = makeJobId("import");
    activeJobIdRef.current = jobId;
    setBusy(true);
    setCancelling(false);
    setError(null);
    setBrowserResult(null);
    setProgress({
      jobId,
      phase: "preparing",
      targetIndex: 0,
      targetCount: selectedTargets.length,
      processed: 0,
      total: selectedTargets.length,
      percent: 3,
      message: `正在准备导入 ${selectedTargets.length} 个配置文件…`,
    });
    try {
      const domainFilter = domainFilterText
        .split(/[,\s]+/)
        .map((d) => d.trim())
        .filter(Boolean);
      const first = selectedTargets[0]!;
      const res = await executeElectronBrowserImport({
        jobId,
        browserId: first.browserId,
        profileDirName: first.profileDirName,
        targets: selectedTargets,
        includeBookmarks,
        includeHistory,
        includeCookies,
        includePasswords,
        reloadActiveTabAfterCookieImport: true,
        ...(domainFilter.length > 0 ? { domainFilter } : {}),
      });
      if (runGenRef.current !== gen) return;
      setBrowserResult(res);
      if (res.ok || res.cookiesImported > 0 || res.bookmarksImported > 0 || res.historyImported > 0 || res.passwordsImported > 0) {
        onImported?.();
      }
    } catch (err) {
      if (runGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : "导入失败");
    } finally {
      if (runGenRef.current === gen) {
        if (activeJobIdRef.current === jobId) activeJobIdRef.current = null;
        setBusy(false);
        setCancelling(false);
      }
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

  const handleImportStorageJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    setFileResult(null);
    try {
      const text = await readFileText(file);
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object") {
        throw new Error("无效的 storageState.json 文件");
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
      setFileResult({
        ok: res.ok,
        bookmarksImported: 0,
        bookmarksSkipped: 0,
        passwordsImported: 0,
        passwordsUpdated: 0,
        passwordsSkipped: 0,
        cookiesImported: res.importedCookies,
        cookiesSkipped: res.skippedCookies,
        originsImported: res.importedOrigins,
        warnings: res.warnings,
      });
      onImported?.();
    } catch (err) {
      setError(err instanceof Error ? `导入 storageState.json 失败：${err.message}` : "导入 storageState.json 失败");
    } finally {
      setBusy(false);
    }
  };

  const hasPartialFailure = Boolean(
    browserResult?.cancelled ||
      !browserResult?.ok ||
      browserResult?.profileResults?.some((p) => !p.ok),
  );
  const progressPercent = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)));

  const node = (
    <div
      className="gs-modal-scrim fixed inset-0 z-[94] flex items-center justify-center p-3"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="导入其他浏览器数据"
        data-gs-overlay="true"
        data-motion-state="entered"
        data-testid="browser-import-dialog"
        className="gs-popover gs-modal-fixed-height gs-modal-fixed-height-md w-full max-w-[490px] rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-4 text-xs"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 pb-3">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
              导入其他浏览器数据
            </h3>
            <p className="text-[11px] gs-text-muted">
              支持 Google Chrome、Microsoft Edge 与 Arc 多配置同时导入；全程后台异步执行，绝不修改原浏览器数据。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭导入向导"
            data-testid="browser-import-close"
            onClick={handleClose}
            className="shrink-0 rounded-md p-1 gs-text-muted hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>

        <div className="mb-3 flex shrink-0 items-center gap-1 rounded-lg bg-[var(--gs-surface-subtle)] p-0.5">
          <button
            type="button"
            data-testid="browser-import-tab-browser"
            disabled={busy}
            onClick={() => setTab("browser")}
            className={`flex-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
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
            disabled={busy}
            onClick={() => setTab("files")}
            className={`flex-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
              tab === "files"
                ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                : "gs-text-muted hover:text-[var(--gs-text)]"
            }`}
          >
            文件导入（CSV / HTML / JSON）
          </button>
        </div>

        {error && (
          <div className="mb-3 shrink-0 gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
            {error}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5">
        {!isElectronRuntime() ? (
          <div className="gs-surface-subtle rounded-lg p-3 text-[11px] gs-text-muted">
            本机浏览器数据直读与加密密码库导入仅在 GameStudio 桌面端可用。
          </div>
        ) : tab === "browser" ? (
          <div className="space-y-3">
            {loadingDetect ? (
              <div
                data-testid="browser-import-detect-loading"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--gs-text)]">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <StudioIcon name="loader" size="xs" spin className="shrink-0" />
                    <span className="truncate">
                      {progress?.message || "正在异步扫描 Chrome / Edge / Arc 配置文件…"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="gs-btn-ghost shrink-0 rounded-md border px-2 py-0.5 text-[11px]"
                  >
                    取消
                  </button>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-border)]">
                  <div
                    className="h-full bg-[var(--gs-accent)] transition-all duration-200"
                    style={{ width: `${Math.max(8, progressPercent)}%` }}
                  />
                </div>
                <div className="text-[11px] gs-text-muted">
                  只读枚举目录，不会触发系统钥匙串弹窗或冻结界面。
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["chrome", "edge", "arc"] as const).map((bid) => {
                    const entry = browsers.find((b) => b.browserId === bid);
                    const installed = Boolean(entry?.installed && entry.profiles.length > 0);
                    const selectedCount = installed
                      ? entry!.profiles.filter((p) =>
                          selectedKeys.has(makeProfileKey(bid, p.profileDirName)),
                        ).length
                      : 0;
                    return (
                      <button
                        key={bid}
                        type="button"
                        data-testid={`browser-import-source-${bid}`}
                        disabled={!installed || busy}
                        onClick={() => toggleBrowserGroup(bid)}
                        className={`rounded-lg border px-2 py-2 text-center text-[11px] transition disabled:opacity-40 ${
                          selectedCount > 0
                            ? "border-[var(--gs-accent)] bg-[var(--gs-surface-subtle)] font-semibold text-[var(--gs-text)]"
                            : "border-[var(--gs-border)] gs-text-muted hover:text-[var(--gs-text)]"
                        }`}
                      >
                        <div>{shortBrowserLabel(bid)}</div>
                        <div className="text-[11px] opacity-80">
                          {installed
                            ? selectedCount > 0
                              ? `已选 ${selectedCount}/${entry!.profiles.length}`
                              : `${entry!.profiles.length} 个配置`
                            : "未检测到"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {allProfiles.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="gs-text-muted">
                        选择要导入的配置文件（可多选，已选 {selectedTargets.length}/{allProfiles.length}）
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={toggleSelectAll}
                          className="text-[11px] text-[var(--gs-accent)] hover:underline disabled:opacity-40"
                        >
                          {allProfiles.every((p) =>
                            selectedKeys.has(makeProfileKey(p.browserId, p.profileDirName)),
                          )
                            ? "清空"
                            : "全选"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runDetect()}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-40"
                        >
                          重新扫描
                        </button>
                      </div>
                    </div>
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] divide-y divide-[var(--gs-hairline)]">
                      {allProfiles.map((p) => {
                        const key = makeProfileKey(p.browserId, p.profileDirName);
                        const checked = selectedKeys.has(key);
                        const tags = [
                          p.available.bookmarks ? "书签" : null,
                          p.available.history ? "历史" : null,
                          p.available.cookies ? "Cookie" : null,
                          p.available.passwords ? "密码" : null,
                        ].filter(Boolean) as string[];
                        return (
                          <label
                            key={key}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] cursor-pointer hover:bg-[var(--gs-surface)]/70"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                data-testid={`browser-import-profile-${p.browserId}-${p.profileDirName}`}
                                checked={checked}
                                disabled={busy}
                                onChange={() => toggleProfile(p.browserId, p.profileDirName)}
                                className="shrink-0 accent-[var(--gs-accent)]"
                              />
                              <span className="truncate font-medium text-[var(--gs-text)]">
                                {shortBrowserLabel(p.browserId)} · {p.displayName}
                              </span>
                              <span className="shrink-0 text-[11px] font-mono gs-text-muted">
                                ({p.profileDirName})
                              </span>
                            </span>
                            <span className="shrink-0 text-[11px] gs-text-muted">
                              {tags.join("/") || "空"}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 flex items-center justify-between gap-2 text-[11px] gs-text-muted">
                    <span>未检测到可用的 Chrome / Edge / Arc 配置文件。</span>
                    <button
                      type="button"
                      onClick={() => void runDetect()}
                      className="gs-btn-ghost shrink-0 rounded-md border px-2 py-0.5 text-[11px]"
                    >
                      重新扫描
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[11px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="browser-import-opt-bookmarks"
                      checked={includeBookmarks}
                      disabled={busy}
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
                      disabled={busy}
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
                      disabled={busy}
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
                      disabled={busy}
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
                    disabled={busy}
                    onChange={(e) => setDomainFilterText(e.target.value)}
                    placeholder="如 github.com, google.com"
                    className="gs-input h-8 w-full rounded-lg border px-2.5 text-[11px] font-mono"
                  />
                </label>

                {needsKeychainNotice && !busy && (
                  <div
                    data-testid="browser-import-keychain-notice"
                    className="flex items-start gap-2 rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] gs-text-muted leading-relaxed"
                  >
                    <StudioIcon name="shield" size="xs" tone="warning" className="mt-0.5 shrink-0" />
                    <span>
                      点击「开始导入」后才会按浏览器请求系统钥匙串授权，读取并重新加密迁入 GameStudio 保险库；临时拷贝完成后立即删除。部分绑定设备或启用 2FA / v20 App-Bound 保护的站点可能需要重新登录或改用文件导入。
                    </span>
                  </div>
                )}

                {busy && progress && (
                  <div
                    data-testid="browser-import-progress"
                    className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
                        <StudioIcon name="loader" size="xs" spin />
                        <span>{PHASE_LABELS[progress.phase] ?? "导入中"}</span>
                        {progress.targetCount > 1 && (
                          <span className="gs-text-muted font-normal tabular-nums">
                            ({Math.min(progress.targetCount, progress.targetIndex + 1)}/{progress.targetCount})
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[11px] gs-text-muted tabular-nums">
                        {progressPercent}%
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progressPercent}
                      data-testid="browser-import-progress-bar"
                      className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-border)]"
                    >
                      <div
                        className="h-full bg-[var(--gs-accent)] transition-all duration-200"
                        style={{ width: `${Math.max(4, progressPercent)}%` }}
                      />
                    </div>
                    <div
                      data-testid="browser-import-progress-message"
                      className="text-[11px] gs-text-muted truncate"
                    >
                      {cancelling ? "正在取消并清理临时文件…" : progress.message}
                    </div>
                  </div>
                )}

                {browserResult && (
                  <div
                    data-testid="browser-import-result"
                    className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--gs-text)]">
                        {browserResult.cancelled ? "已取消导入" : hasPartialFailure ? "导入完成（部分需注意）" : "导入完成"}
                      </span>
                      {(browserResult.reloadedTabs ?? 0) > 0 && (
                        <span className="text-[11px] text-[var(--gs-accent)]">
                          已自动刷新当前标签页以应用新导入的登录态
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1 gs-text-muted">
                      <span>书签：{browserResult.bookmarksImported} 条</span>
                      <span>历史：{browserResult.historyImported} 条</span>
                      <span>
                        Cookie：{browserResult.cookiesImported} 条（跳过 {browserResult.cookiesSkipped}
                        {(browserResult.cookiesExpiredSkipped ?? 0) > 0
                          ? `，含过期 ${browserResult.cookiesExpiredSkipped}`
                          : ""}
                        ）
                      </span>
                      <span>
                        密码：{browserResult.passwordsImported} 新增 / {browserResult.passwordsUpdated} 更新
                      </span>
                    </div>
                    {browserResult.profileResults && browserResult.profileResults.length > 0 && (
                      <div className="space-y-1 border-t border-[var(--gs-hairline)] pt-1.5 text-[11px]">
                        {browserResult.profileResults.map((pr) => (
                          <div
                            key={makeProfileKey(pr.browserId, pr.profileDirName)}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="truncate text-[var(--gs-text)]">
                              {pr.browserName} ({pr.profileDirName})
                            </span>
                            <span
                              className={
                                pr.ok ? "shrink-0 gs-text-muted" : "shrink-0 text-[var(--gs-danger)]"
                              }
                            >
                              {pr.ok
                                ? `Cookie ${pr.cookiesImported} / 书签 ${pr.bookmarksImported}`
                                : pr.error || "失败"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {browserResult.warnings.map((w, idx) => (
                      <div key={idx} className="text-[11px] text-[var(--gs-warning)] leading-snug">
                        {w}
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {hasPartialFailure && (
                        <button
                          type="button"
                          data-testid="browser-import-retry"
                          disabled={busy}
                          onClick={() => void handleRunBrowserImport()}
                          className="gs-btn-ghost rounded-md border px-2 py-1 text-[11px]"
                        >
                          重试
                        </button>
                      )}
                      {browserResult.needsFallback && (
                        <button
                          type="button"
                          onClick={() => setTab("files")}
                          className="gs-btn-ghost rounded-md border px-2 py-1 text-[11px]"
                        >
                          前往文件导入兜底
                        </button>
                      )}
                    </div>
                  </div>
                )}

              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] gs-text-muted leading-relaxed">
              当 Windows v20 App-Bound 加密或钥匙串授权受阻时，可导入标准密码 CSV、Netscape HTML 书签或 Playwright 兼容的 storageState.json（含 Cookies 与 localStorage），全程无需钥匙串授权。
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="browser-import-csv-btn"
                disabled={busy}
                onClick={() => csvInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="key" size="xs" />
                <span>选择密码 CSV 文件</span>
              </button>
              <button
                type="button"
                data-testid="browser-import-html-btn"
                disabled={busy}
                onClick={() => htmlInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="bookmark-plus" size="xs" />
                <span>选择书签 HTML 文件</span>
              </button>
              <button
                type="button"
                data-testid="browser-import-storage-json-btn"
                disabled={busy}
                onClick={() => storageJsonInputRef.current?.click()}
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="file-up" size="xs" />
                <span>导入 storageState.json</span>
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
              <input
                ref={storageJsonInputRef}
                type="file"
                accept=".json,application/json"
                data-testid="browser-import-storage-json-input"
                className="hidden"
                onChange={(e) => void handleImportStorageJson(e)}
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
                  {(fileResult.cookiesImported !== undefined || fileResult.originsImported !== undefined) &&
                    ` · Cookie：${fileResult.cookiesImported ?? 0} 条 · localStorage：${fileResult.originsImported ?? 0} 个站点`}
                </div>
                {fileResult.warnings.map((w, idx) => (
                  <div key={idx} className="text-[11px] text-[var(--gs-warning)]">
                    {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gs-hairline)] pt-3">
          {isElectronRuntime() && tab === "browser" && !loadingDetect ? (
            <>
              {busy ? (
                <button
                  type="button"
                  data-testid="browser-import-cancel"
                  disabled={cancelling}
                  onClick={handleCancelActiveJob}
                  className="gs-btn-ghost rounded-lg border px-3 py-1.5 text-[12px] disabled:opacity-50"
                >
                  {cancelling ? "正在取消…" : "取消导入"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleClose}
                  className="gs-btn-ghost rounded-lg border px-3 py-1.5 text-[12px]"
                >
                  关闭
                </button>
              )}
              <button
                type="button"
                data-testid="browser-import-submit"
                disabled={busy || selectedTargets.length === 0}
                onClick={() => void handleRunBrowserImport()}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
              >
                {busy && <StudioIcon name="loader" size="xs" spin />}
                <span>
                  {selectedTargets.length > 1
                    ? `开始导入 (${selectedTargets.length} 个配置)`
                    : "开始导入"}
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="gs-btn-ghost rounded-lg border px-3 py-1.5 text-[12px]"
            >
              关闭
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
