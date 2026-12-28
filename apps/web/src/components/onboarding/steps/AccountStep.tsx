import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../../lib/api";
import { useStudio } from "../../../lib/store";
import { StudioIcon } from "../../icons";
import { UserAvatar } from "../../UserAvatar";
import {
  ensureBuiltinOnboardingSlotsLoaded,
  useOnboardingSlot,
} from "../slot-helpers";
import type { OnboardingStepProps } from "../types";

export function AccountStep({
  onPatchSummary,
  onRegisterBeforeNext,
}: OnboardingStepProps) {
  const { user, setUser } = useStudio();
  const AvatarSlot = useOnboardingSlot("account.avatar");
  useEffect(() => {
    if (!AvatarSlot) {
      void ensureBuiltinOnboardingSlotsLoaded();
    }
  }, [AvatarSlot]);

  const [displayName, setDisplayName] = useState(() => user?.displayName ?? "");
  const prefilledDisplayNameRef = useRef(Boolean(user?.displayName));
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  const [showPasswordForm, setShowPasswordForm] = useState(() =>
    Boolean(user?.mustChangePassword),
  );
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdErr, setPwdErr] = useState<string | null>(null);
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!prefilledDisplayNameRef.current && user?.displayName) {
      prefilledDisplayNameRef.current = true;
      setDisplayName(user.displayName);
    }
  }, [user?.displayName]);

  useEffect(() => {
    if (user?.mustChangePassword) {
      setShowPasswordForm(true);
    }
  }, [user?.mustChangePassword]);

  const validateAndSubmitPassword = useCallback(async (): Promise<boolean> => {
    setPwdErr(null);
    setPwdMsg(null);
    if (!currentPassword.trim()) {
      setPwdErr("请输入当前登录密码");
      return false;
    }
    if (newPassword.length < 6) {
      setPwdErr("新密码长度至少 6 位");
      return false;
    }
    if (newPassword !== confirmPassword) {
      setPwdErr("两次输入的新密码不一致");
      return false;
    }

    setPwdSaving(true);
    try {
      const res = await api.changeOwnPassword(currentPassword, newPassword);
      if (res?.user) {
        setUser(res.user);
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdMsg("密码已更新，其他设备的旧会话已安全注销");
      onPatchSummary({ passwordUpdated: true });
      return true;
    } catch (err) {
      setPwdErr(err instanceof ApiError ? err.message : "修改密码失败，请重试");
      return false;
    } finally {
      setPwdSaving(false);
    }
  }, [confirmPassword, currentPassword, newPassword, onPatchSummary, setUser]);

  const saveProfileIfNeeded = useCallback(async (): Promise<boolean> => {
    setProfileErr(null);
    const trimmed = displayName.trim();
    if (!trimmed) {
      setProfileErr("显示昵称不能为空");
      return false;
    }
    if (user && trimmed === user.displayName) {
      return true;
    }
    if (typeof api.updateMe !== "function") {
      return true;
    }
    try {
      const res = await api.updateMe({ displayName: trimmed });
      if (res?.user) {
        setUser(res.user);
      }
      setProfileMsg("昵称已保存");
      return true;
    } catch (err) {
      setProfileErr(err instanceof ApiError ? err.message : "保存昵称失败");
      return false;
    }
  }, [displayName, setUser, user]);

  useEffect(() => {
    onRegisterBeforeNext(async () => {
      const profileOk = await saveProfileIfNeeded();
      if (!profileOk) {
        return false;
      }
      const hasAnyPasswordDraft = Boolean(
        currentPassword || newPassword || confirmPassword,
      );
      if (hasAnyPasswordDraft) {
        return validateAndSubmitPassword();
      }
      if (user?.mustChangePassword) {
        onPatchSummary({ passwordUpdated: false });
      }
      return true;
    });
    return () => onRegisterBeforeNext(null);
  }, [
    confirmPassword,
    currentPassword,
    newPassword,
    onPatchSummary,
    onRegisterBeforeNext,
    saveProfileIfNeeded,
    user?.mustChangePassword,
    validateAndSubmitPassword,
  ]);

  const passwordStrength = (() => {
    if (!newPassword) return null;
    const classes = [
      /[a-z]/.test(newPassword),
      /[A-Z]/.test(newPassword),
      /\d/.test(newPassword),
      /[^a-zA-Z0-9]/.test(newPassword),
    ].filter(Boolean).length;
    if (newPassword.length >= 10 && classes >= 3) {
      return { level: "strong", label: "强", pct: 100, tone: "var(--gs-success)" };
    }
    if (newPassword.length >= 6 && (classes >= 2 || newPassword.length >= 8)) {
      return { level: "medium", label: "中", pct: 66, tone: "var(--gs-warning)" };
    }
    return { level: "weak", label: "弱", pct: 33, tone: "var(--gs-danger)" };
  })();

  return (
    <div data-testid="onboarding-step-account" className="space-y-4 text-xs">
      {/* 身份与昵称（预留头像扩展插槽） */}
      <div className="rounded-xl bg-[var(--gs-surface-subtle)] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
          {AvatarSlot ? (
            <div data-testid="onboarding-avatar-slot">
              <AvatarSlot onPatchSummary={onPatchSummary} />
            </div>
          ) : (
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar
                user={user}
                displayName={displayName.trim() || user?.displayName}
                size="lg"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[var(--gs-text)] truncate">
                    {displayName.trim() || user?.displayName || "制作人"}
                  </span>
                  <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px] font-mono">
                    @{user?.username ?? "admin"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] gs-text-muted leading-snug">
                  使用 Quiet 几何头像预设，可稍后在「设置 → 账户与安全」更换预设或上传图片。
                </p>
              </div>
            </div>
          )}
        </div>

        <label className="block space-y-1.5">
          <span className="block text-[11px] font-medium text-[var(--gs-text-secondary)]">
            页面显示昵称
          </span>
          <input
            type="text"
            data-testid="onboarding-display-name-input"
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setProfileErr(null);
              setProfileMsg(null);
            }}
            placeholder="例如：制作人 / 你的名字"
            className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
          />
        </label>

        {profileErr && (
          <div
            data-testid="onboarding-profile-error"
            className="text-[11px] gs-status-text-danger font-medium"
          >
            {profileErr}
          </div>
        )}
        {profileMsg && (
          <div className="text-[11px] gs-status-text-success font-medium">
            {profileMsg}
          </div>
        )}
      </div>

      {/* 密码安全 */}
      <div className="rounded-xl bg-[var(--gs-surface-subtle)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StudioIcon name="key" size="sm" tone="muted" />
            <span className="font-semibold text-[var(--gs-text)]">登录密码</span>
            {user?.mustChangePassword ? (
              <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[11px]">
                初始默认密码
              </span>
            ) : (
              <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]">
                已设置自定义密码
              </span>
            )}
          </div>

          {!user?.mustChangePassword && (
            <button
              type="button"
              data-testid="onboarding-toggle-optional-password"
              onClick={() => setShowPasswordForm((v) => !v)}
              className="gs-btn-ghost rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[11px] font-medium"
            >
              {showPasswordForm ? "收起修改" : "修改登录密码（可选）"}
            </button>
          )}
        </div>

        {user?.mustChangePassword && (
          <div
            data-testid="onboarding-default-password-warning"
            className="gs-callout gs-callout-warning flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-[11px]"
          >
            <StudioIcon
              name="shield-alert"
              size="sm"
              tone="warning"
              className="mt-0.5 shrink-0"
            />
            <span className="text-[var(--gs-text-secondary)] leading-relaxed">
              检测到当前仍使用初始默认密码。强烈建议现在更新；你也可以选择先跳过，稍后在「设置 → 账户与安全」修改。
            </span>
          </div>
        )}

        {showPasswordForm && (
          <div className="space-y-3 pt-1">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  当前密码
                </span>
                <input
                  type="password"
                  data-testid="onboarding-current-password-input"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    setPwdErr(null);
                  }}
                  placeholder="默认 gamestudio"
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  新密码（至少 6 位）
                </span>
                <input
                  type="password"
                  data-testid="onboarding-new-password-input"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    setPwdErr(null);
                  }}
                  placeholder="请输入新密码"
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  确认新密码
                </span>
                <input
                  type="password"
                  data-testid="onboarding-confirm-password-input"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setPwdErr(null);
                  }}
                  placeholder="再次输入新密码"
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
            </div>

            {passwordStrength && (
              <div
                data-testid="onboarding-password-strength"
                data-strength={passwordStrength.level}
                className="flex items-center gap-2 text-[11px] gs-text-muted"
              >
                <span>密码强度</span>
                <div className="h-1.5 w-24 overflow-hidden rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface)]">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${passwordStrength.pct}%`,
                      backgroundColor: passwordStrength.tone,
                    }}
                  />
                </div>
                <span className="font-medium text-[var(--gs-text-secondary)]">
                  {passwordStrength.label}
                </span>
              </div>
            )}
            {pwdErr && (
              <div
                data-testid="onboarding-password-error"
                className="text-[11px] gs-status-text-danger font-medium"
              >
                {pwdErr}
              </div>
            )}
            {pwdMsg && (
              <div
                data-testid="onboarding-password-success"
                className="text-[11px] gs-status-text-success font-medium"
              >
                {pwdMsg}
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="button"
                data-testid="onboarding-save-password-button"
                disabled={pwdSaving}
                onClick={() => void validateAndSubmitPassword()}
                className="gs-btn-ghost rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[11px] font-medium disabled:opacity-50"
              >
                {pwdSaving ? "正在更新..." : "更新密码"}
              </button>
            </div>
          </div>
        )}

        {!showPasswordForm && pwdMsg && (
          <div
            data-testid="onboarding-password-success"
            className="text-[11px] gs-status-text-success font-medium"
          >
            {pwdMsg}
          </div>
        )}
      </div>
    </div>
  );
}
