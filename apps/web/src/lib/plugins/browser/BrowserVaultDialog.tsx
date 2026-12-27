import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../../../components/icons";
import { StudioSelect } from "../../../components/ui/StudioSelect";
import { useBackOverlay } from "../../back-overlay-registry";
import {
  deleteElectronVaultCredential,
  isElectronRuntime,
  listElectronVault,
  lockElectronVault,
  removeElectronVaultNeverSave,
  revealElectronVaultCredential,
  setElectronVaultLockTimeout,
  unlockElectronVault,
  upsertElectronVaultCredential,
  type ElectronVaultCredentialSummary,
  type ElectronVaultStatusResult,
} from "../../runtime";

export interface BrowserVaultDialogProps {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

/** 加密密码库管理弹窗（Portal + data-gs-overlay 冻结原生视图；查看/复制需 Touch ID / 确认）。 */
export function BrowserVaultDialog({
  open,
  onClose,
  onChanged,
}: BrowserVaultDialogProps) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ElectronVaultStatusResult | null>(null);
  const [credentials, setCredentials] = useState<ElectronVaultCredentialSummary[]>([]);
  const [neverSave, setNeverSave] = useState<Array<{ origin: string; createdAt: number }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [fallbackConfirmId, setFallbackConfirmId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    id?: string;
    origin: string;
    username: string;
    password: string;
    note: string;
  } | null>(null);
  const hideTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useBackOverlay(open, onClose, "browser-vault-dialog");

  const clearRevealedTimers = useCallback(() => {
    for (const timer of hideTimersRef.current.values()) clearTimeout(timer);
    hideTimersRef.current.clear();
    setRevealed({});
  }, []);

  const loadVault = useCallback(async (search?: string) => {
    if (!isElectronRuntime()) return;
    setError(null);
    try {
      const res = await listElectronVault(search);
      if (res) {
        setCredentials(res.credentials);
        setNeverSave(res.neverSaveOrigins);
        setStatus(res.status);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取密码库失败");
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearRevealedTimers();
      setEditing(null);
      setFallbackConfirmId(null);
      return;
    }
    void loadVault(query);
  }, [open, query, loadVault, clearRevealedTimers]);

  useEffect(() => () => clearRevealedTimers(), [clearRevealedTimers]);

  if (!open) return null;

  const handleReveal = async (id: string, fallbackConfirmed = false, copyToClipboard = false) => {
    setError(null);
    setNotice(null);
    try {
      const secret = await revealElectronVaultCredential({ id, fallbackConfirmed });
      setFallbackConfirmId(null);
      setRevealed((prev) => ({ ...prev, [id]: secret.password }));
      const prevTimer = hideTimersRef.current.get(id);
      if (prevTimer) clearTimeout(prevTimer);
      hideTimersRef.current.set(
        id,
        setTimeout(() => {
          setRevealed((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          hideTimersRef.current.delete(id);
        }, 15_000),
      );
      if (copyToClipboard && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(secret.password);
        setNotice("已复制密码到剪贴板（15 秒后隐藏）。");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!fallbackConfirmed && msg.includes("Touch ID")) {
        setFallbackConfirmId(id);
      } else {
        setError(msg);
      }
    }
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    try {
      await upsertElectronVaultCredential(editing);
      setEditing(null);
      await loadVault(query);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存凭据失败");
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await deleteElectronVaultCredential(id);
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadVault(query);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除凭据失败");
    }
  };

  const handleToggleLock = async () => {
    setError(null);
    try {
      if (status?.locked) {
        const next = await unlockElectronVault();
        if (next) setStatus(next);
      } else {
        clearRevealedTimers();
        const next = await lockElectronVault();
        if (next) setStatus(next);
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换锁定状态失败");
    }
  };

  const handleTimeoutChange = async (minutes: number) => {
    try {
      const next = await setElectronVaultLockTimeout(minutes);
      if (next) setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新自动锁定时间失败");
    }
  };

  const node = (
    <div
      className="gs-modal-scrim fixed inset-0 z-[94] flex items-center justify-center p-3"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="已保存密码管理"
        data-gs-overlay="true"
        data-motion-state="entered"
        data-testid="browser-vault-dialog"
        className="gs-popover gs-modal-fixed-height gs-modal-fixed-height-md w-full max-w-[500px] rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-4 text-xs"
      >
        <div className="flex shrink-0 items-start justify-between gap-2 pb-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <h3 className="text-[14px] font-semibold text-[var(--gs-text)]">
                已保存密码管理
              </h3>
              {status && (
                <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[11px]">
                  {!status.available
                    ? "安全存储不可用"
                    : status.locked
                      ? "已锁定"
                      : "已解锁"}
                </span>
              )}
            </div>
            <p className="text-[11px] gs-text-muted">
              仅保存在本机桌面端加密保险库（AES-256-GCM），不对网页脚本或 AI Agent 开放。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭密码管理"
            data-testid="browser-vault-close"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 gs-text-muted hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>

        {error && (
          <div className="mb-2.5 shrink-0 gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px]">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-2.5 shrink-0 gs-callout rounded-lg px-2.5 py-1.5 text-[11px]">
            {notice}
          </div>
        )}

        {!isElectronRuntime() ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="gs-surface-subtle rounded-lg p-3 text-[11px] gs-text-muted">
              加密密码库仅在 GameStudio 桌面端可用。
            </div>
          </div>
        ) : status && !status.available ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="gs-callout gs-callout-danger rounded-lg p-3 text-[11px]">
              {status.unavailableReason}
            </div>
          </div>
        ) : (
          <>
            <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
              <input
                type="text"
                data-testid="browser-vault-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索站点或用户名…"
                className="gs-input h-8 flex-1 min-w-[140px] rounded-lg border px-2.5 text-[11px]"
              />
              <StudioSelect
                testId="browser-vault-timeout-select"
                ariaLabel="自动锁定时间"
                size="sm"
                className="w-[118px] shrink-0"
                value={String(status?.lockTimeoutMin ?? 30)}
                onChange={(nextVal) => void handleTimeoutChange(Number(nextVal))}
                options={[
                  { value: "5", label: "5 分钟锁定" },
                  { value: "15", label: "15 分钟锁定" },
                  { value: "30", label: "30 分钟锁定" },
                  { value: "60", label: "60 分钟锁定" },
                ]}
              />
              <button
                type="button"
                data-testid="browser-vault-lock-btn"
                onClick={() => void handleToggleLock()}
                className="gs-btn-ghost inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px]"
              >
                <StudioIcon name={status?.locked ? "unlock" : "lock"} size="xs" />
                <span>{status?.locked ? "解锁" : "立即锁定"}</span>
              </button>
              <button
                type="button"
                data-testid="browser-vault-add-btn"
                onClick={() =>
                  setEditing({ origin: "https://", username: "", password: "", note: "" })
                }
                className="gs-btn-primary inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新增</span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-2.5 pr-0.5">
            {editing && (
              <form
                onSubmit={(e) => void handleSaveEdit(e)}
                data-testid="browser-vault-edit-form"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2"
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    value={editing.origin}
                    onChange={(e) => setEditing({ ...editing, origin: e.target.value })}
                    placeholder="https://example.com"
                    className="gs-input h-7 rounded-md border bg-[var(--gs-surface)] px-2 text-[11px] font-mono"
                  />
                  <input
                    type="text"
                    value={editing.username}
                    onChange={(e) => setEditing({ ...editing, username: e.target.value })}
                    placeholder="用户名 / 邮箱"
                    className="gs-input h-7 rounded-md border bg-[var(--gs-surface)] px-2 text-[11px]"
                  />
                </div>
                <input
                  type="password"
                  required
                  value={editing.password}
                  onChange={(e) => setEditing({ ...editing, password: e.target.value })}
                  placeholder="密码"
                  className="gs-input h-7 w-full rounded-md border bg-[var(--gs-surface)] px-2 text-[11px]"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="gs-btn-ghost rounded-md border px-2 py-1 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-testid="browser-vault-edit-save"
                    className="gs-btn-primary rounded-md px-2.5 py-1 text-[11px] font-semibold"
                  >
                    保存
                  </button>
                </div>
              </form>
            )}

            {fallbackConfirmId && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-2 text-[11px]">
                <span className="gs-text-muted">当前环境无 Touch ID，确认显示明文密码？</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFallbackConfirmId(null)}
                    className="gs-btn-ghost rounded border px-2 py-0.5 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="browser-vault-fallback-confirm"
                    onClick={() => void handleReveal(fallbackConfirmId, true)}
                    className="gs-btn-primary rounded px-2 py-0.5 text-[11px] font-semibold"
                  >
                    确认查看
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {credentials.length === 0 ? (
                <div className="rounded-lg bg-[var(--gs-surface-subtle)] py-6 text-center text-[11px] gs-text-muted">
                  暂无已保存密码
                </div>
              ) : (
                credentials.map((cred) => {
                  const plain = revealed[cred.id];
                  return (
                    <div
                      key={cred.id}
                      data-testid={`browser-vault-row-${cred.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="truncate font-medium text-[var(--gs-text)]">
                          {cred.host}
                        </div>
                        <div className="truncate text-[11px] gs-text-muted">
                          {cred.usernameHint} · <span className="font-mono">{cred.origin}</span>
                        </div>
                        {plain !== undefined && (
                          <div
                            data-testid={`browser-vault-plain-${cred.id}`}
                            className="font-mono text-[11px] text-[var(--gs-text)] break-all"
                          >
                            {plain}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="查看明文密码"
                          data-testid={`browser-vault-reveal-${cred.id}`}
                          onClick={() => void handleReveal(cred.id, false, false)}
                          className="gs-btn-ghost rounded border px-1.5 py-1 text-[11px]"
                        >
                          <StudioIcon name="eye" size="xs" />
                        </button>
                        <button
                          type="button"
                          title="复制密码"
                          onClick={() => void handleReveal(cred.id, false, true)}
                          className="gs-btn-ghost rounded border px-1.5 py-1 text-[11px]"
                        >
                          <StudioIcon name="copy" size="xs" />
                        </button>
                        <button
                          type="button"
                          title="编辑"
                          onClick={() =>
                            setEditing({
                              id: cred.id,
                              origin: cred.origin,
                              username: cred.usernameHint,
                              password: plain ?? "",
                              note: "",
                            })
                          }
                          className="gs-btn-ghost rounded border px-1.5 py-1 text-[11px]"
                        >
                          <StudioIcon name="edit" size="xs" />
                        </button>
                        <button
                          type="button"
                          title="删除"
                          data-testid={`browser-vault-delete-${cred.id}`}
                          onClick={() => void handleDelete(cred.id)}
                          className="gs-btn-danger rounded border px-1.5 py-1 text-[11px]"
                        >
                          <StudioIcon name="trash" size="xs" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {neverSave.length > 0 && (
              <div className="space-y-1.5 border-t border-[var(--gs-hairline)] pt-2.5">
                <div className="text-[11px] font-medium gs-text-muted">永不保存的站点</div>
                <div className="space-y-1">
                  {neverSave.map((item) => (
                    <div
                      key={item.origin}
                      className="flex items-center justify-between gap-2 rounded-md bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px]"
                    >
                      <span className="truncate font-mono text-[var(--gs-text)]">
                        {item.origin}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void removeElectronVaultNeverSave(item.origin).then(() => {
                            void loadVault(query);
                            onChanged?.();
                          })
                        }
                        className="gs-btn-ghost shrink-0 rounded border px-1.5 py-0.5 text-[11px]"
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
