import { Suspense, lazy, useState } from "react";
import type {
  AvatarToneId,
  SubscriptionUsageSummary,
  UserAvatarPresetId,
  V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
} from "../../../lib/settings-catalog";
import type { SettingsSection } from "../../../lib/store";
import { useOptionalStudio } from "../../../lib/store";
import { getIndicatorSummaryText } from "../../../lib/subscription-usage-ui";
import { StudioIcon } from "../../icons";
import { UserAvatar } from "../../UserAvatar";
import { Badge } from "../../ui/Badge";
import { Card } from "../../ui/Card";
import { StatusDot } from "../../ui/StatusDot";

const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((m) => ({
    default: m.AvatarPickerModal,
  })),
);

export interface MobileSettingsHomeProps {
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
  unreadNotificationsCount?: number;
  initialAvatarPickerOpen?: boolean;
  onOpenQuota: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenMemberTemplates?: () => void;
  onOpenStudioPages?: () => void;
  onOpenNotifications?: () => void;
  onOpenSearch?: () => void;
  onOpenAccountModal: () => void;
  onRefreshAll: () => void;
  onLogout: () => void;
}

/**
 * UI v3 移动端「我的 / 设置首页」（4 组 12 分类），同时兼容 P4 `mobile-me-*` 全部 testid。
 */
export function MobileSettingsHome({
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
  unreadNotificationsCount = 0,
  initialAvatarPickerOpen = false,
  onOpenQuota,
  onOpenSettings,
  onOpenMemberTemplates,
  onOpenStudioPages,
  onOpenNotifications,
  onOpenSearch,
  onOpenAccountModal,
  onRefreshAll,
  onLogout,
}: MobileSettingsHomeProps) {
  const studio = useOptionalStudio();
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(initialAvatarPickerOpen);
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
      data-mobile-settings-home="true"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden bg-[var(--page-canvas,var(--gs-bg))] px-4 py-3"
    >
      <div data-testid="mobile-settings-home" className="flex flex-col gap-3 min-w-0">
        {/* Profile Card */}
        <Card padding="md" className="flex items-center gap-3 min-w-0">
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
            <div className="flex items-center gap-2 min-w-0">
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
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)] min-w-0">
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
              <span className="truncate">{connectionLabel}</span>
              {serverVersion ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono shrink-0">
                    v{serverVersion.replace(/^v/, "")}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </Card>

        {mustChangePassword ? (
          <button
            type="button"
            onClick={onOpenAccountModal}
            className="flex min-h-[44px] items-center justify-between gap-2 rounded-[10px] border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] px-3.5 py-2.5 text-left text-xs text-[var(--gs-text-strong)]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <StudioIcon name="shield-alert" size="sm" />
              <span className="truncate">建议立即修改初始密码</span>
            </span>
            <StudioIcon name="chevron-right" size="xs" tone="muted" />
          </button>
        ) : null}

        {/* Quick Search / Quota / Notifications / Studio Pages */}
        {onOpenSearch ? (
          <button
            type="button"
            data-testid="mobile-me-search-btn"
            onClick={onOpenSearch}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[10px] border border-[var(--surface-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-3.5 py-2 text-left text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <StudioIcon name="search" size="sm" tone="muted" />
              <span className="truncate">搜索项目、工作项、文档与设置…</span>
            </span>
          </button>
        ) : null}

        <button
          type="button"
          data-testid="mobile-me-quota-card"
          onClick={onOpenQuota}
          className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-[10px] border border-[var(--surface-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-3.5 py-3 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              订阅额度与用量
            </div>
            <div className="mt-0.5 truncate text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
              {quotaSummary}
              {remainingPct !== null ? ` · 剩余约 ${remainingPct}%` : ""}
            </div>
          </div>
          <StudioIcon name="chevron-right" size="sm" tone="muted" />
        </button>

        {onOpenStudioPages || onOpenNotifications ? (
          <Card padding="none" className="overflow-hidden divide-y divide-[var(--gs-border)]">
            {onOpenNotifications ? (
              <button
                type="button"
                data-testid="mobile-me-notifications"
                onClick={onOpenNotifications}
                className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
              >
                <span className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium text-[var(--gs-text-strong)]">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                    <StudioIcon name="bell" size="sm" />
                  </span>
                  <span className="truncate">通知中心</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {unreadNotificationsCount > 0 ? (
                    <Badge tone="warning" size="sm">
                      {unreadNotificationsCount}
                    </Badge>
                  ) : null}
                  <StudioIcon name="chevron-right" size="sm" tone="muted" />
                </span>
              </button>
            ) : null}

            {onOpenStudioPages ? (
              <button
                type="button"
                data-testid="mobile-me-studio-pages"
                onClick={onOpenStudioPages}
                className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--gs-surface-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                    <StudioIcon name="grid-overview" size="sm" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[var(--gs-text-strong)]">
                      工作室页面
                    </div>
                    <div className="truncate text-[11px] text-[var(--gs-text-muted)]">
                      全局调度 · 收件箱 · 讨论 · 工作流 · 创作 · 节点
                    </div>
                  </div>
                </div>
                <StudioIcon name="chevron-right" size="sm" tone="muted" />
              </button>
            ) : null}
          </Card>
        ) : null}

        {/* 4 Groups × 12 Settings Categories */}
        {SETTINGS_GROUPS.map((group) => (
          <section
            key={group.id}
            data-testid={`mobile-settings-group-${group.id}`}
            aria-label={group.label}
            className="space-y-1.5 min-w-0"
          >
            <div className="px-1 text-[11px] font-semibold tracking-wide text-[var(--gs-text-muted)]">
              {group.label}
            </div>
            <Card padding="none" className="overflow-hidden divide-y divide-[var(--gs-border)]">
              {group.sectionIds.map((sectionId) => {
                const item = SETTINGS_SECTION_BY_ID[sectionId];
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`mobile-me-settings-${item.id}`}
                    data-settings-section={item.id}
                    onClick={() => onOpenSettings(item.id)}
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
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <StudioIcon name="chevron-right" size="sm" tone="muted" />
                  </button>
                );
              })}
            </Card>
          </section>
        ))}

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
          className="mt-1 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--surface-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] text-[13px] font-medium text-[var(--destructive,var(--gs-danger))] transition-colors hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
        >
          <StudioIcon name="logout" size="sm" />
          <span>退出登录</span>
        </button>

        <div className="py-2 text-center text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] tabular-nums">
          GameStudio{serverVersion ? ` v${serverVersion.replace(/^v/, "")}` : ""} ·{" "}
          {connectionLabel}
        </div>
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
