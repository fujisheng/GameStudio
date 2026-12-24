import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../../../components/icons";
import { useBackOverlay } from "../../back-overlay-registry";
import type { ElectronHttpAuthRequestPayload } from "../../runtime";

export interface BrowserHttpAuthDialogProps {
  request: ElectronHttpAuthRequestPayload | null;
  onSubmit: (payload: {
    requestId: string;
    username: string;
    password: string;
    saveToVault: boolean;
  }) => void;
  onCancel: (requestId: string) => void;
}

/** HTTP Basic / Digest / Proxy 认证弹窗（Portal + data-gs-overlay 触发原生视图自动冻结）。 */
export function BrowserHttpAuthDialog({
  request,
  onSubmit,
  onCancel,
}: BrowserHttpAuthDialogProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [saveToVault, setSaveToVault] = useState(true);

  useEffect(() => {
    if (!request) return;
    setUsername(request.savedUsernames[0] ?? "");
    setPassword("");
    setSaveToVault(true);
  }, [request]);

  useBackOverlay(
    Boolean(request),
    () => {
      if (request) onCancel(request.requestId);
    },
    "browser-http-auth-dialog",
  );

  if (!request) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit({
      requestId: request.requestId,
      username,
      password,
      saveToVault,
    });
  };

  const node = (
    <div
      className="gs-modal-scrim fixed inset-0 z-[95] flex items-center justify-center p-3"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) onCancel(request.requestId);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="需要身份验证"
        data-gs-overlay="true"
        data-motion-state="entered"
        data-testid="browser-http-auth-dialog"
        className="gs-popover w-full max-w-[360px] rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-4 text-xs space-y-3"
      >
        <div className="flex items-start gap-2">
          <StudioIcon name="lock" size="sm" tone="warning" className="mt-0.5 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-[13px] font-semibold text-[var(--gs-text)]">
              {request.isProxy ? "代理服务器身份验证" : "站点身份验证"}
            </h3>
            <p className="break-all text-[11px] gs-text-muted">
              {request.host || request.origin}
              {request.realm ? ` · ${request.realm}` : ""}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5">
          {request.savedUsernames.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10.5px] gs-text-muted">已保存账号：</span>
              {request.savedUsernames.slice(0, 4).map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setUsername(name)}
                  className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] hover:text-[var(--gs-text)]"
                >
                  {name}
                </button>
              ))}
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] gs-text-muted">用户名</span>
            <input
              type="text"
              data-testid="browser-http-auth-username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="gs-input h-8 w-full rounded-lg border px-2.5 text-xs"
              placeholder="输入用户名"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] gs-text-muted">密码</span>
            <input
              type="password"
              data-testid="browser-http-auth-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="gs-input h-8 w-full rounded-lg border px-2.5 text-xs"
              placeholder="输入密码"
            />
          </label>

          <label className="flex items-center gap-2 text-[11px] gs-text-muted cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="browser-http-auth-save-vault"
              checked={saveToVault}
              onChange={(e) => setSaveToVault(e.target.checked)}
              className="accent-[var(--gs-accent)]"
            />
            <span>保存到本地加密密码库</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              data-testid="browser-http-auth-cancel"
              onClick={() => onCancel(request.requestId)}
              className="gs-btn-ghost rounded-lg border px-3 py-1.5 text-[11.5px] font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="browser-http-auth-submit"
              className="gs-btn-primary rounded-lg px-3 py-1.5 text-[11.5px] font-semibold"
            >
              登录
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
