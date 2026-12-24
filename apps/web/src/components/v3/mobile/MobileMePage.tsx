import { Suspense, lazy, useState } from "react";
import type {
  AvatarToneId,
  SubscriptionUsageSummary,
  UserAvatarPresetId,
  V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import type { SettingsSection } from "../../../lib/store";
import { useOptionalStudio } from "../../../lib/store";
import { getIndicatorSummaryText } from "../../../lib/subscription-usage-ui";
import { StudioIcon, type StudioIconName } from "../../icons";
import { UserAvatar } from "../../UserAvatar";
import { Badge } from "../../ui/Badge";

const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((m) => ({
    default: m.AvatarPickerModal,
  })),
);
import { Card } from "../../ui/Card";
import { StatusDot } from "../../ui/StatusDot";

export interface MobileMePageProps {
  displayName: string;
  username: string;
  roleLabel: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  mustChangePassword?: boolean;
  connectionLabel: string;
  serverVersion?: string | null;
  usage: SubscriptionUsageSummary | null;
  usageLoading?: boolean;
  usageError?: string | null;
  showMemberTemplates?: boolean;
  onOpenQuota: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenMemberTemplates?: () => void;
  onOpenAccountModal: () => void;
  onRefreshAll: () => void;
  onLogout: () => void;
}

const SETTINGS_SHORTCUTS: ReadonlyArray<{
  section: SettingsSection;
  label: string;
  desc: string;
  icon: StudioIconName;
}> = [
  { section: "general", label: "常规与外观", desc: "主题色板、字号与启动偏好", icon: "palette" },
  { section: "models", label: "执行器与模型", desc: "订阅 CLI、模型路由与默认配置", icon: "cpu" },
  { section: "quotas", label: "额度与订阅", desc: "每日预算上限与冷却池", icon: "sliders" },
  { section: "updates", label: "连接与更新", desc: "服务器连接、中转与版本信息", icon: "refresh" },
];

/**
 * UI v3 移动端「我的」Tab 全屏页：账户/头像、额度入口、设置分组与系统信息。
 */
export function MobileMePage({
  displayName,
  username,
  roleLabel,
  avatarId,
  avatarUrl,
  mustChangePassword = false,
  connectionLabel,
  serverVersion = null,
  usage,
  usageLoading = false,
  usageError = null,
  showMemberTemplates = true,
  onOpenQuota,
  onOpenSettings,
  onOpenMemberTemplates,
  onOpenAccountModal,
  onRefreshAll,
  onLogout,
}: MobileMePageProps) {
  const studio = useOptionalStudio();
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const quotaSummary = getIndicatorSummaryText(usage, usageLoading, usageError);
  const remainingPct =
    usage?.overall.ratio !== null &&
    usage?.overall.ratio !== undefined &&
    Number.isFinite(usage.overall.ratio)
      ? Math.round(Math.max(0, Math.min(1, 1 - usage.overall.ratio)) * 100)
      : null;

  const handleApplyAvatar = async (next: {
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  }) => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      if (typeof api.updateMe === "function") {
        await api.updateMe({
          avatarId: next.presetId.startsWith("h")
            ? (next.presetId as UserAvatarPresetId)
            : undefined,
          avatarTone: next.tone,
        });
      }
      await studio?.refreshAll?.();
      setAvatarPickerOpen(false);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "保存头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      if (typeof api.uploadMyAvatar === "function") {
        await api.uploadMyAvatar(file);
      }
      await studio?.refreshAll?.();
      setAvatarPickerOpen(false);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "上传头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      if (typeof api.resetMyAvatar === "function") {
        await api.resetMyAvatar();
      }
      await studio?.refreshAll?.();
      setAvatarPickerOpen(false);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div
      data-testid="mobile-me-page"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto bg-[var(--gs-bg)] px-4 py-3"
    >
      {/* Profile Card */}
      <Card padding="md" className="flex items-center gap-3">
        <button
          type="button"
          data-testid="mobile-me-avatar-btn"
          aria-label="更换头像"
          onClick={() => {
            setAvatarError(null);
            setAvatarPickerOpen(true);
          }}
          className="relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--gs-ring)]"
        >
          <UserAvatar
            avatarId={avatarId}
            avatarUrl={avatarUrl}
            displayName={displayName}
            size="lg"
          />
          <span className="absolute -right-0.5 -bottom-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] text-[var(--gs-text-secondary)]">
            <StudioIcon name="edit" size="xs" />
          </span>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold text-[var(--gs-text-strong)]">
              {displayName}
            </span>
            <Badge tone="neutral" size="sm">
              {roleLabel}
            </Badge>
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--gs-text-muted)]">
            @{username}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
            <StatusDot
              tone={
                connectionLabel.includes("断开")
                  ? "danger"
                  : connectionLabel.includes("重连")
                    ? "warning"
                    : "success"
              }
              size={6}
            />
            <span>{connectionLabel}</span>
            {serverVersion ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">v{serverVersion.replace(/^v/, "")}</span>
              </>
            ) : null}
          </div>
        </div>
      </Card>

      {mustChangePassword ? (
        <button
          type="button"
          onClick={onOpenAccountModal}
          className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] px-3.5 py-2.5 text-left text-xs text-[var(--gs-text-strong)]"
        >
          <span className="flex items-center gap-2">
            <StudioIcon name="shield-alert" size="sm" />
            <span>建议立即修改初始密码</span>
          </span>
          <StudioIcon name="chevron-right" size="xs" tone="muted" />
        </button>
      ) : null}

      {/* Quota Card */}
      <button
        type="button"
        data-testid="mobile-me-quota-card"
        onClick={onOpenQuota}
        className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
      >
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
            订阅额度与用量
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--gs-text-muted)] tabular-nums">
            {quotaSummary}
            {remainingPct !== null ? ` · 剩余约 ${remainingPct}%` : ""}
          </div>
        </div>
        <StudioIcon name="chevron-right" size="sm" tone="muted" />
      </button>

      {/* Settings Shortcuts */}
      <Card padding="none" className="overflow-hidden divide-y divide-[var(--gs-border)]">
        {SETTINGS_SHORTCUTS.map((item) => (
          <button
            key={item.section}
            type="button"
            data-testid={`mobile-me-settings-${item.section}`}
            onClick={() => onOpenSettings(item.section)}
            className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                <StudioIcon name={item.icon} size="sm" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[var(--gs-text-strong)]">
                  {item.label}
                </div>
                <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
                  {item.desc}
                </div>
              </div>
            </div>
            <StudioIcon name="chevron-right" size="sm" tone="muted" />
          </button>
        ))}
      </Card>

      {/* System Actions */}
      <Card padding="none" className="overflow-hidden divide-y divide-[var(--gs-border)]">
        {showMemberTemplates && onOpenMemberTemplates ? (
          <button
            type="button"
            data-testid="mobile-me-member-templates"
            onClick={onOpenMemberTemplates}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
          >
            <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--gs-text-strong)]">
              <StudioIcon name="users" size="sm" tone="muted" />
              <span>成员模板与能力</span>
            </span>
            <StudioIcon name="chevron-right" size="sm" tone="muted" />
          </button>
        ) : null}

        <button
          type="button"
          data-testid="mobile-me-account-security"
          onClick={onOpenAccountModal}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
        >
          <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--gs-text-strong)]">
            <StudioIcon name="user-cog" size="sm" tone="muted" />
            <span>账户与安全</span>
          </span>
          <StudioIcon name="chevron-right" size="sm" tone="muted" />
        </button>

        <button
          type="button"
          data-testid="mobile-me-refresh-all"
          onClick={onRefreshAll}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
        >
          <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--gs-text-strong)]">
            <StudioIcon name="refresh" size="sm" tone="muted" />
            <span>刷新全部数据</span>
          </span>
          <StudioIcon name="chevron-right" size="sm" tone="muted" />
        </button>
      </Card>

      <button
        type="button"
        data-testid="mobile-me-logout-btn"
        onClick={onLogout}
        className="mt-1 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-surface)] text-[13px] font-medium text-[var(--gs-danger)] transition-colors hover:bg-[var(--gs-danger-soft)]"
      >
        <StudioIcon name="logout" size="sm" />
        <span>退出登录</span>
      </button>

      <div className="py-2 text-center text-[10.5px] text-[var(--gs-text-subtle)] tabular-nums">
        GameStudio{serverVersion ? ` v${serverVersion.replace(/^v/, "")}` : ""} · {connectionLabel}
      </div>

      {avatarPickerOpen ? (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={avatarPickerOpen}
            subjectKind="human"
            subjectName={displayName}
            value={{
              presetId: avatarId,
              imageUrl: avatarUrl,
            }}
            busy={avatarBusy}
            error={avatarError}
            onChange={(next) => void handleApplyAvatar(next)}
            onUpload={(file) => void handleUploadAvatar(file)}
            onReset={() => void handleResetAvatar()}
            onClose={() => setAvatarPickerOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
