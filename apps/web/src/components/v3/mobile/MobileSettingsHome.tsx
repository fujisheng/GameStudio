import { Suspense, lazy, useMemo, useRef, useState } from "react";
import type {
  AvatarToneId,
  SubscriptionUsageSummary,
  V3AvatarPresetId,
} from "@gamestudio/protocol";
import { useMobileTabScrollRestore } from "../../../lib/mobile-navigation";
import {
  useMobileShellHeaderMounted,
  useRegisterMobileRootHeaderSlot,
} from "../../../lib/mobile-root-header-bridge";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTION_BY_ID,
} from "../../../lib/settings-catalog";
import type { SettingsSection } from "../../../lib/store";
import { useOptionalStudio } from "../../../lib/store";
import { getIndicatorSummaryText } from "../../../lib/subscription-usage-ui";
import { useCurrentUserIdentity } from "../../../lib/user-identity";
import { useCurrentUserAvatarActions } from "../../../lib/v3/use-current-user-avatar-actions";
import { StudioIcon } from "../../icons";
import { UserAvatar } from "../../UserAvatar";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { MobileHostConnectionCard } from "./MobileHostConnectionCard";

const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((m) => ({
    default: m.AvatarPickerModal,
  })),
);

export interface MobileSettingsHomeProps {
  displayName?: string;
  username?: string;
  roleLabel?: string;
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
  onOpenGovernance?: () => void;
  onOpenCreatorStudio?: () => void;
  onOpenNotifications?: () => void;
  onOpenSearch?: () => void;
  onOpenAccountModal: () => void;
  onRefreshAll: () => void;
  onLogout: () => void;
}

/**
 * GameStudio Mobile v9.0 Tab 4 — `我`:
 * 1. Top circular personal identity card (non-clickable avatar + explicit `头像与资料` button)
 * 2. Top-level Host Connection Health card (`扫码配对` / `局域网发现` / `切换中转`)
 * 3. Quick Access (`订阅额度与用量` / `创意工作室` / `工作室治理`)
 * 4. R7 unified 3-group × 12-section settings list (direct single-column push)
 * 5. System actions (`刷新全部数据` + `退出登录` with `ConfirmDialog`)
 */
export function MobileSettingsHome({
  displayName: displayNameProp,
  username: usernameProp,
  roleLabel: roleLabelProp,
  avatarId: avatarIdProp,
  avatarUrl: avatarUrlProp,
  mustChangePassword = false,
  connectionLabel,
  serverVersion = null,
  usage,
  usageLoading = false,
  usageError = null,
  initialAvatarPickerOpen = false,
  onOpenQuota,
  onOpenSettings,
  onOpenStudioPages,
  onOpenGovernance,
  onOpenCreatorStudio,
  onOpenSearch,
  onOpenAccountModal,
  onRefreshAll,
  onLogout,
}: MobileSettingsHomeProps) {
  const studio = useOptionalStudio();
  const identity = useCurrentUserIdentity();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(initialAvatarPickerOpen);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  useMobileTabScrollRestore("me", scrollRef);
  const shellHeaderMounted = useMobileShellHeaderMounted();
  const refreshAllRef = useRef(onRefreshAll);
  refreshAllRef.current = onRefreshAll;
  const meHeaderSlot = useMemo(() => {
    if (!shellHeaderMounted) return null;
    return {
      tab: "me" as const,
      onMeRefresh: () => refreshAllRef.current?.(),
      meRefreshing: usageLoading,
    };
  }, [shellHeaderMounted, usageLoading]);
  useRegisterMobileRootHeaderSlot(meHeaderSlot);

  const displayName = displayNameProp ?? identity.displayName;
  const username = usernameProp ?? identity.username;
  const roleLabel = roleLabelProp ?? identity.roleTitle;
  const avatarId = avatarIdProp !== undefined ? avatarIdProp : identity.avatarId;
  const avatarUrl = avatarUrlProp !== undefined ? avatarUrlProp : identity.avatarUrl;

  const {
    savingAvatar: avatarBusy,
    error: avatarError,
    clearFeedback,
    applyAvatarPreset,
    uploadAvatar,
    resetAvatar,
  } = useCurrentUserAvatarActions({ onRefreshAll: studio?.refreshAll });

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
    const ok = await applyAvatarPreset(next);
    if (ok) {
      setAvatarPickerOpen(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    const ok = await uploadAvatar(file);
    if (ok) {
      setAvatarPickerOpen(false);
    }
  };

  const handleResetAvatar = async () => {
    const ok = await resetAvatar();
    if (ok) {
      setAvatarPickerOpen(false);
    }
  };

  const handleGovernanceClick = onOpenGovernance ?? onOpenStudioPages;

  return (
    <div
      ref={scrollRef}
      data-testid="mobile-me-page"
      data-mobile-settings-home="true"
      data-mobile-scroll-root="true"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain bg-[var(--page-canvas,var(--gs-bg))] px-4 py-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]"
    >
      <div data-testid="mobile-settings-home" className="flex min-w-0 flex-col gap-3">
        {/* 1. Top Personal Identity Card (non-clickable circular avatar + explicit button) */}
        <div className="flex min-w-0 items-center gap-3 gs-mob-elevated-card px-3.5 py-3">
          <div
            data-testid="mobile-me-header-avatar"
            data-avatar-shape="circle"
            className="relative h-[48px] w-[48px] shrink-0 overflow-hidden rounded-full"
          >
            <UserAvatar
              avatarId={avatarId}
              avatarUrl={avatarUrl}
              displayName={displayName}
              size="lg"
              className="!h-[48px] !w-[48px]"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[15px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                {displayName}
              </span>
              <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                {roleLabel}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              @{username}
            </div>
          </div>

          <button
            type="button"
            data-testid="mobile-me-avatar-btn"
            data-avatar-settings-entry="explicit"
            aria-label="头像与资料"
            onClick={() => {
              clearFeedback();
              setAvatarPickerOpen(true);
            }}
            className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
          >
            <StudioIcon name="edit" size="xs" tone="muted" />
            <span>头像与资料</span>
          </button>
        </div>

        {/* 2. Top-Level Host Connection Health Card (no logout required) */}
        <MobileHostConnectionCard
          connectionLabel={connectionLabel}
          serverVersion={serverVersion}
          onOpenNetworkSettings={() => onOpenSettings("network")}
          onRefreshAll={onRefreshAll}
        />

        {/* 3. Quick Access Group (Quota · Creator Studio · Studio Governance) */}
        <div className="overflow-hidden gs-mob-elevated-card divide-y divide-[var(--border,var(--gs-border))]">
          {mustChangePassword ? (
            <button
              type="button"
              onClick={onOpenAccountModal}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 bg-[var(--warning-soft,var(--gs-warning-soft))] px-3.5 py-2 text-left text-[13px] text-[var(--warning,var(--gs-warning))] transition-colors hover:opacity-90"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--warning,var(--gs-warning))]/15 text-[var(--warning,var(--gs-warning))]">
                  <StudioIcon name="shield-alert" size="sm" />
                </span>
                <span className="truncate font-medium">建议立即修改初始密码</span>
              </span>
              <StudioIcon name="chevron-right" size="sm" />
            </button>
          ) : null}

          {onOpenSearch ? (
            <button
              type="button"
              data-testid="mobile-me-search-btn"
              onClick={onOpenSearch}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name="search" size="sm" />
                </span>
                <span className="truncate">搜索项目、任务、文档与设置…</span>
              </span>
              <StudioIcon name="chevron-right" size="sm" tone="muted" />
            </button>
          ) : null}

          <button
            type="button"
            data-testid="mobile-me-quota-card"
            onClick={onOpenQuota}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                <StudioIcon name="activity" size="sm" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  订阅额度与用量
                </div>
                <div
                  className={`mt-0.5 truncate text-[12px] tabular-nums ${
                    remainingPct === 0
                      ? "text-[var(--warning,var(--gs-warning))]"
                      : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  {quotaSummary}
                  {remainingPct !== null ? ` · 剩余约 ${remainingPct}%` : ""}
                </div>
              </div>
            </div>
            <StudioIcon name="chevron-right" size="sm" tone="muted" />
          </button>

          {onOpenCreatorStudio ? (
            <button
              type="button"
              data-testid="mobile-me-creator-studio"
              onClick={onOpenCreatorStudio}
              className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name="wand" size="sm" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                    创意工作室
                  </div>
                  <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    从灵感到玩法蓝图与试玩制作流程
                  </div>
                </div>
              </div>
              <StudioIcon name="chevron-right" size="sm" tone="muted" />
            </button>
          ) : null}

          {handleGovernanceClick ? (
            <button
              type="button"
              data-testid="mobile-me-governance"
              onClick={handleGovernanceClick}
              className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  <StudioIcon name="shield" size="sm" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                    工作室治理
                  </div>
                  <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    角色模板 · 通用能力库 · 工作流 · 节点 · 权限
                  </div>
                </div>
              </div>
              <StudioIcon name="chevron-right" size="sm" tone="muted" />
            </button>
          ) : null}
        </div>

        {/* 4. R7 Unified 3 Groups × 12 Settings Categories */}
        {SETTINGS_GROUPS.map((group) => (
          <section
            key={group.id}
            data-testid={`mobile-settings-group-${group.id}`}
            aria-label={group.label}
            className="min-w-0 space-y-1.5"
          >
            <div className="px-1 text-[11px] font-semibold tracking-wide text-[var(--muted-foreground,var(--gs-text-muted))]">
              {group.label}
            </div>
            <div className="overflow-hidden gs-mob-elevated-card divide-y divide-[var(--border,var(--gs-border))]">
              {group.sectionIds.map((sectionId) => {
                const item = SETTINGS_SECTION_BY_ID[sectionId];
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`mobile-me-settings-${item.id}`}
                    data-settings-section={item.id}
                    onClick={() => onOpenSettings(item.id)}
                    className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        <StudioIcon name={item.icon} size="sm" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                          {item.label}
                        </div>
                        <div className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <StudioIcon name="chevron-right" size="sm" tone="muted" />
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        {/* 5. Bottom System Actions */}
        <div className="overflow-hidden gs-mob-elevated-card divide-y divide-[var(--border,var(--gs-border))]">
          <button
            type="button"
            data-testid="mobile-me-refresh-all"
            onClick={onRefreshAll}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span className="flex items-center gap-2.5 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="refresh" size="sm" tone="muted" />
              <span>刷新全部数据</span>
            </span>
            <StudioIcon name="chevron-right" size="sm" tone="muted" />
          </button>

          <button
            type="button"
            data-testid="mobile-me-logout-btn"
            onClick={() => setLogoutConfirmOpen(true)}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 px-3.5 py-2 text-center text-[13px] font-medium text-[var(--destructive,var(--gs-danger))] transition-colors hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
          >
            <span className="flex items-center gap-2.5">
              <StudioIcon name="logout" size="sm" />
              <span>退出登录</span>
            </span>
          </button>
        </div>

        <div className="py-2 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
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

      <ConfirmDialog
        open={logoutConfirmOpen}
        testId="mobile-me-logout-confirm"
        tone="danger"
        title="退出登录"
        description="确定要退出当前账号吗？"
        confirmLabel="退出登录"
        cancelLabel="取消"
        onConfirm={() => {
          setLogoutConfirmOpen(false);
          onLogout();
        }}
        onCancel={() => setLogoutConfirmOpen(false)}
      />
    </div>
  );
}
