import { useEffect, useState, type FormEvent } from "react";
import type { User } from "@gamestudio/protocol";
import { ApiError, api } from "../../lib/api";
import { Button } from "../ui/Button";

export interface AccountProfileFormProps {
  user: User;
  onUserUpdated: (user: User) => void;
  showUsername?: boolean;
  compact?: boolean;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
  formTestId?: string;
  usernameInputTestId?: string;
  displayNameInputTestId?: string;
  roleTitleInputTestId?: string;
  saveButtonTestId?: string;
  saveButtonLabel?: string;
  saveButtonVariant?: "primary" | "secondary";
  helperText?: string;
  className?: string;
}

/**
 * 账户基础资料编辑表单（登录用户名 / 显示名称 / 职位或头衔）。
 * 由设置中心「账户与安全」与 AccountSecurityModal 共同复用，保持文案与提交逻辑一致。
 */
export function AccountProfileForm({
  user,
  onUserUpdated,
  showUsername = false,
  compact = false,
  onNotice,
  onError,
  formTestId,
  usernameInputTestId,
  displayNameInputTestId,
  roleTitleInputTestId,
  saveButtonTestId,
  saveButtonLabel = "保存资料",
  saveButtonVariant = "primary",
  helperText,
  className = "",
}: AccountProfileFormProps) {
  const [username, setUsername] = useState(() => user.username);
  const [displayName, setDisplayName] = useState(() => user.displayName);
  const [roleTitle, setRoleTitle] = useState(() => user.roleTitle ?? "");
  const [saving, setSaving] = useState(false);
  const [inlineMsg, setInlineMsg] = useState<string | null>(null);
  const [inlineErr, setInlineErr] = useState<string | null>(null);

  useEffect(() => {
    setUsername(user.username);
    setDisplayName(user.displayName);
    setRoleTitle(user.roleTitle ?? "");
    setInlineMsg(null);
    setInlineErr(null);
  }, [user.id, user.username, user.displayName, user.roleTitle]);

  const inputCls = compact
    ? "h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
    : "gs-input h-8 w-full rounded-[7px] px-2.5 text-[12px]";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const nextName = displayName.trim();
    if (!nextName) {
      const msg = "显示名称不能为空";
      setInlineMsg(null);
      setInlineErr(msg);
      onError?.(msg);
      return;
    }
    const nextUsername = username.trim();
    if (showUsername && !nextUsername) {
      const msg = "登录用户名不能为空";
      setInlineMsg(null);
      setInlineErr(msg);
      onError?.(msg);
      return;
    }

    setSaving(true);
    setInlineErr(null);
    setInlineMsg(null);
    try {
      const res = await api.updateMe({
        ...(showUsername ? { username: nextUsername } : {}),
        displayName: nextName,
        roleTitle: roleTitle.trim() || null,
      });
      onUserUpdated(res.user);
      const okMsg = "个人资料已更新";
      setInlineMsg(okMsg);
      onNotice?.(okMsg);
    } catch (err) {
      const errMsg = err instanceof ApiError ? err.message : "保存个人资料失败";
      setInlineErr(errMsg);
      onError?.(errMsg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      data-testid={formTestId}
      onSubmit={(e) => void handleSubmit(e)}
      className={className}
    >
      <div
        className={
          showUsername
            ? "grid grid-cols-1 gap-3 sm:grid-cols-3"
            : "grid grid-cols-1 gap-3 sm:grid-cols-2"
        }
      >
        {showUsername && (
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
              登录用户名
            </span>
            <input
              type="text"
              required
              data-testid={usernameInputTestId}
              value={username}
              disabled={saving}
              onChange={(e) => setUsername(e.target.value)}
              className={inputCls}
            />
          </label>
        )}
        <label className="space-y-1">
          <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
            显示名称
          </span>
          <input
            type="text"
            required
            maxLength={80}
            data-testid={displayNameInputTestId}
            value={displayName}
            disabled={saving}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="例如：叶导演"
            className={inputCls}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
            职位 / 头衔
          </span>
          <input
            type="text"
            maxLength={80}
            data-testid={roleTitleInputTestId}
            value={roleTitle}
            disabled={saving}
            onChange={(e) => setRoleTitle(e.target.value)}
            placeholder="默认：制作人（可自由修改）"
            className={inputCls}
          />
        </label>
      </div>

      {!onError && inlineErr && (
        <div className="text-[11px] gs-status-text-danger font-medium">
          {inlineErr}
        </div>
      )}
      {!onNotice && inlineMsg && (
        <div className="text-[11px] gs-status-text-success font-medium">
          {inlineMsg}
        </div>
      )}

      <div
        className={
          helperText
            ? "flex flex-wrap items-center justify-between gap-2"
            : "flex justify-end"
        }
      >
        {helperText ? (
          <span className="text-[11px] gs-text-muted">{helperText}</span>
        ) : null}
        <Button
          type="submit"
          variant={saveButtonVariant}
          size="md"
          loading={saving}
          disabled={saving}
          testId={saveButtonTestId}
        >
          {saving ? "保存中…" : saveButtonLabel}
        </Button>
      </div>
    </form>
  );
}
