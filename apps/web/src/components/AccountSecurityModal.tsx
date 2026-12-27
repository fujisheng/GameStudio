import { useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { AvatarPicker } from "./AvatarPicker";
import { UserAvatar } from "./UserAvatar";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { StatusDot } from "./ui/StatusDot";
import { ApiError, api } from "../lib/api";
import { PERMISSION_LABELS } from "../lib/format";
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
  const [roleTitle, setRoleTitle] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<string | null>(null);
  const [pwdErr, setPwdErr] = useState<string | null>(null);
  const open = Boolean(accountModalOpen && user);

  useEffect(() => {
    if (accountModalOpen && user) {
      setUsername(user.username);
      setDisplayName(user.displayName);
      setRoleTitle(user.roleTitle ?? "");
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
      if (event.key === "Escape" && !event.defaultPrevented) {
        setAccountModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [accountModalOpen, setAccountModalOpen, user]);

  if (!open || !user) {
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
        roleTitle: roleTitle.trim() || null,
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
    <Dialog
      open={open}
      onClose={() => setAccountModalOpen(false)}
      size="lg"
      testId="account-security-modal"
      title={
        <span className="inline-flex items-center gap-2.5">
          <UserAvatar user={user} size="sm" testId="account-modal-avatar" />
          <span>账户安全</span>
        </span>
      }
      description="修改默认登录用户名/昵称/密码，并查看当前账号的授权范围"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="md"
            leadingIcon="logout"
            testId="account-security-logout"
            onClick={() => void logout?.()}
            className="hover:text-[var(--destructive,var(--gs-danger))]"
          >
            退出登录
          </Button>
          <Button
            variant="ghost"
            size="md"
            testId="account-security-done"
            onClick={() => setAccountModalOpen(false)}
          >
            完成
          </Button>
        </div>
      }
    >
        <div className="divide-y divide-[var(--border,var(--gs-hairline))] text-xs">
          {user.mustChangePassword && (
            <div className="pb-4">
              <div className="gs-callout gs-callout-warning flex items-start gap-2.5 rounded-[10px] px-3.5 py-3">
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
            </div>
          )}

          {/* 个人头像 */}
          <div className="py-3 first:pt-1 space-y-2.5">
            <div className="text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              个人头像
            </div>
            <AvatarPicker user={user} onUserUpdated={setUser} compact />
          </div>

          {/* 基本资料 */}
          <form
            onSubmit={handleSaveProfile}
            className="py-3 space-y-2.5"
          >
            <div className="text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              登录身份与显示名
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  登录用户名
                </span>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  页面显示昵称
                </span>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  职位 / 头衔
                </span>
                <input
                  type="text"
                  maxLength={80}
                  data-testid="account-modal-role-title-input"
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  placeholder="默认：制作人"
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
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
              <Button
                type="submit"
                variant="secondary"
                size="md"
                loading={profileSaving}
              >
                {profileSaving ? "保存中..." : "保存基本资料"}
              </Button>
            </div>
          </form>

          {/* 修改密码 */}
          <form
            onSubmit={handleChangePassword}
            className="py-3 space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="key" size="sm" tone="muted" />
              <span>修改登录密码</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  当前密码
                </span>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="输入当前登录密码"
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  新密码（≥6位）
                </span>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  确认新密码
                </span>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus:bg-[var(--surface,var(--gs-surface))] focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]/25"
                />
              </label>
            </div>
            {passwordStrength && (
              <div
                data-testid="account-security-password-strength"
                data-strength={passwordStrength.level}
                className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]"
              >
                <span>密码强度</span>
                <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))]">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${passwordStrength.pct}%`,
                      backgroundColor: passwordStrength.tone,
                    }}
                  />
                </div>
                <span className="font-medium text-[var(--foreground,var(--gs-text-secondary))]">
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
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={pwdSaving}
              >
                {pwdSaving ? "更新中..." : "更新密码"}
              </Button>
            </div>
          </form>

          {/* 活跃会话（当前设备） */}
          <div
            data-testid="account-security-sessions"
            className="py-3 space-y-2"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="smartphone" size="sm" tone="muted" />
              <span>活跃会话</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2.5">
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-[var(--foreground,var(--gs-text))]">
                  {describeCurrentDevice()}
                </div>
                <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">本机 · 当前会话</div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text-secondary))]">
                <StatusDot tone="success" size={6} />
                <span>当前</span>
              </span>
            </div>
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] leading-relaxed">
              修改密码后，其他设备（手机 / 中转 / Web）的旧会话会被安全注销，需要重新登录或配对。
            </div>
          </div>

          {/* 权限只读概览 */}
          <div className="pt-4 pb-1 space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="shield-check" size="sm" tone="success" />
              <span>当前账号权限范围</span>
            </div>
            <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              可见项目：
              <span className="text-[var(--foreground,var(--gs-text))] font-medium">
                {visibleProjectNames}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
              {(user.permissions ?? Object.keys(PERMISSION_LABELS)).map((p, idx) => {
                const info = PERMISSION_LABELS[p as keyof typeof PERMISSION_LABELS];
                return (
                  <span key={p} className="inline-flex items-center gap-1.5">
                    {idx > 0 && (
                      <span aria-hidden="true" className="opacity-50">
                        ·
                      </span>
                    )}
                    <span>{info?.label ?? p}</span>
                  </span>
                );
              })}
            </div>
          </div>
        </div>
    </Dialog>
  );
}
