import { useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { AvatarPicker } from "./AvatarPicker";
import { UserAvatar } from "./UserAvatar";
import { ApiError, api } from "../lib/api";
import { PERMISSION_LABELS } from "../lib/format";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { getDesktopPlatform, isCapacitorRuntime, isDesktopRuntime } from "../lib/runtime";
import { useStudio } from "../lib/store";
import { SystemThemeSync } from "./v3/settings/SystemThemeSync";

function describeCurrentDevice(): string {
  const runtime = isCapacitorRuntime()
    ? "移动端"
    : isDesktopRuntime()
      ? "桌面端"
      : "Web";
  const platform = isDesktopRuntime() ? getDesktopPlatform() : "";
  const platformLabel =
    platform === "darwin"
      ? "macOS"
      : platform === "win32"
        ? "Windows"
        : platform === "linux"
          ? "Linux"
          : "";
  return platformLabel ? `${platformLabel} · ${runtime}` : `本机 · ${runtime}`;
}

/**
 * 账户安全弹窗宿主（常驻挂载于 AppShell）。同时挂载「跟随系统」主题同步器 {@link SystemThemeSync}，
 * 保证系统配色变化时在任意页面实时切换。
 */
export function AccountSecurityModal() {
  return (
    <>
      <SystemThemeSync />
      <AccountSecurityModalDialog />
    </>
  );
}

function AccountSecurityModalDialog() {
  const {
    user,
    setUser,
    accountModalOpen,
    setAccountModalOpen,
    projects,
    logout,
  } = useStudio();

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);
  const [pwdErr, setPwdErr] = useState<string | null>(null);
  const presence = useAnimatedPresence(
    Boolean(accountModalOpen && user),
    MOTION_DURATIONS.fast,
  );

  useEffect(() => {
    if (accountModalOpen && user) {
      setUsername(user.username);
      setDisplayName(user.displayName);
      setProfileMsg(null);
      setProfileErr(null);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdMsg(null);
      setPwdErr(null);
    }
  }, [accountModalOpen, user]);

  useEffect(() => {
    if (!accountModalOpen || !user) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [accountModalOpen, setAccountModalOpen, user]);

  if (!presence.mounted || !user) {
    return null;
  }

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

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileErr(null);
    setProfileMsg(null);
    setProfileSaving(true);
    try {
      const res = await api.updateMe({
        username: username.trim(),
        displayName: displayName.trim(),
      });
      setUser(res.user);
      setProfileMsg("账号基础信息已更新");
    } catch (err) {
      setProfileErr(err instanceof ApiError ? err.message : "保存资料失败");
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwdErr(null);
    setPwdMsg(null);
    if (newPassword.length < 6) {
      setPwdErr("新密码长度至少 6 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdErr("两次输入的新密码不一致");
      return;
    }

    setPwdSaving(true);
    try {
      const res = await api.changeOwnPassword(currentPassword, newPassword);
      setUser(res.user);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdMsg("密码修改成功，其他设备的旧会话已安全注销");
    } catch (err) {
      setPwdErr(err instanceof ApiError ? err.message : "修改密码失败");
    } finally {
      setPwdSaving(false);
    }
  };

  const visibleProjectNames =
    user.role === "admin" || user.allProjects
      ? "全部项目"
      : (user.projectAccess ?? [])
          .map((a) => projects.find((p) => p.id === a.projectId)?.name ?? a.projectId)
          .join("、") || "暂未授权项目";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="个人账号与安全设置"
      data-testid="account-security-modal"
      data-motion-state={presence.phase}
      className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        data-motion-state={presence.phase}
        className="gs-modal-panel gs-surface-elevated w-full max-w-2xl max-h-[90vh] overflow-y-auto overscroll-contain gs-scroll-pane rounded-xl border"
      >
        <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-4">
          <div className="flex items-center gap-3">
            <UserAvatar
              user={user}
              size="lg"
              testId="account-modal-avatar"
            />
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight text-[var(--gs-text)]">
                账户安全
              </h2>
              <p className="text-[11px] gs-text-muted mt-0.5">
                修改默认登录用户名/昵称/密码，并查看当前账号的授权范围
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭账号设置"
            onClick={() => setAccountModalOpen(false)}
            className="gs-icon-btn gs-nav-item rounded-lg p-1.5 gs-text-muted"
          >
            <StudioIcon name="close" size="md" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {user.mustChangePassword && (
            <div className="gs-callout gs-callout-warning flex items-start gap-2.5 rounded-xl px-3.5 py-3">
              <StudioIcon name="shield-alert" size="md" tone="warning" className="mt-0.5" />
              <div>
                <div className="font-semibold gs-status-text-warning">
                  正在使用系统初始默认口令
                </div>
                <p className="mt-0.5 text-[var(--gs-text-secondary)] leading-relaxed">
                  强烈建议立即修改管理员用户名与密码；修改完成后重启服务也不会重新生成默认账号。
                </p>
              </div>
            </div>
          )}

          {/* 个人头像 */}
          <div className="gs-card rounded-xl border p-4 space-y-3">
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              个人头像
            </div>
            <AvatarPicker user={user} onUserUpdated={setUser} compact />
          </div>

          {/* 基本资料 */}
          <form
            onSubmit={handleSaveProfile}
            className="gs-card rounded-xl border p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[var(--gs-text)]">
              登录身份与显示名
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  登录用户名
                </span>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  页面显示昵称
                </span>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
            </div>
            {profileErr && (
              <div className="text-[11px] gs-status-text-danger font-medium">
                {profileErr}
              </div>
            )}
            {profileMsg && (
              <div className="text-[11px] gs-status-text-success font-medium">
                {profileMsg}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={profileSaving}
                className="gs-btn-ghost rounded-xl border px-3.5 py-1.5 font-medium disabled:opacity-50"
              >
                {profileSaving ? "保存中..." : "保存基本资料"}
              </button>
            </div>
          </form>

          {/* 修改密码 */}
          <form
            onSubmit={handleChangePassword}
            className="gs-card rounded-xl border p-4 space-y-3"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text)]">
              <StudioIcon name="key" size="sm" tone="muted" />
              <span>修改登录密码</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  当前密码
                </span>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="默认 gamestudio"
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  新密码（≥6位）
                </span>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium gs-text-muted">
                  确认新密码
                </span>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="gs-input w-full rounded-xl border px-3 py-2 text-xs"
                />
              </label>
            </div>
            {passwordStrength && (
              <div
                data-testid="account-security-password-strength"
                data-strength={passwordStrength.level}
                className="flex items-center gap-2 text-[11px] gs-text-muted"
              >
                <span>密码强度</span>
                <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)]">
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
              <div className="text-[11px] gs-status-text-danger font-medium">
                {pwdErr}
              </div>
            )}
            {pwdMsg && (
              <div className="text-[11px] gs-status-text-success font-medium">
                {pwdMsg}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={pwdSaving}
                className="gs-btn-primary rounded-xl px-4 py-1.5 font-semibold disabled:opacity-50"
              >
                {pwdSaving ? "更新中..." : "更新密码"}
              </button>
            </div>
          </form>

          {/* 活跃会话（当前设备） */}
          <div
            data-testid="account-security-sessions"
            className="gs-card rounded-xl border p-4 space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text)]">
              <StudioIcon name="smartphone" size="sm" tone="muted" />
              <span>活跃会话</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface-subtle)] px-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--gs-text)]">
                  {describeCurrentDevice()}
                </div>
                <div className="text-[11px] gs-text-muted">本机 · 当前会话</div>
              </div>
              <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">当前</span>
            </div>
            <div className="text-[11px] gs-text-muted leading-relaxed">
              修改密码后，其他设备（手机 / 中转 / Web）的旧会话会被安全注销，需要重新登录或配对。
            </div>
          </div>

          {/* 权限只读概览 */}
          <div className="gs-surface-subtle rounded-xl border p-4 space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text)]">
              <StudioIcon name="shield-check" size="sm" tone="success" />
              <span>当前账号权限范围</span>
            </div>
            <div className="text-[11px] gs-text-muted">
              可见项目：
              <span className="text-[var(--gs-text)] font-medium">
                {visibleProjectNames}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {(user.permissions ?? Object.keys(PERMISSION_LABELS)).map((p) => {
                const info = PERMISSION_LABELS[p as keyof typeof PERMISSION_LABELS];
                return (
                  <span
                    key={p}
                    className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]"
                  >
                    {info?.label ?? p}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--gs-border)] px-5 py-3">
          <button
            type="button"
            data-testid="account-security-logout"
            onClick={() => void logout?.()}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium hover:text-[var(--gs-danger)]"
          >
            <StudioIcon name="logout" size="xs" />
            <span>退出登录</span>
          </button>
          <button
            type="button"
            data-testid="account-security-done"
            onClick={() => setAccountModalOpen(false)}
            className="gs-btn-primary rounded-lg px-4 py-1.5 text-xs font-semibold"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
