import { useMemo } from "react";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import { resolveCurrentUserIdentity } from "../../../lib/user-identity";
import { AvatarPicker } from "../../AvatarPicker";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { UserAvatar } from "../../UserAvatar";
import { AccountProfileForm } from "../AccountProfileForm";
import { SettingsRow, SettingsSection } from "../SettingsControls";

export function AccountSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
}: SettingsSectionComponentProps) {
  const {
    user,
    setUser,
    loadingData,
    refreshAll,
    setAccountModalOpen,
    logout,
    isLocalDesktopAutoSession = false,
    enterRemoteServerSwitchMode,
  } = useStudio();
  const currentUserIdentity = useMemo(() => resolveCurrentUserIdentity(user), [user]);
  const roleLabel =
    user?.role === "admin"
      ? "管理员"
      : user?.role === "producer"
        ? "制作人"
        : "协作者";

  return (
    <>
      <SettingsSection
        id="settings-account-section"
        testId="settings-account-card"
        title="当前账户与资料"
        highlighted={highlightedAnchor === "settings-account-section"}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs">
          <div className="flex items-center gap-3 min-w-0">
            <UserAvatar
              user={user}
              size="lg"
              testId="settings-account-avatar"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="settings-account-display-name"
                  className="text-sm font-semibold truncate"
                >
                  {currentUserIdentity.displayName}
                </span>
                <span aria-hidden="true" className="text-[11px] gs-text-subtle">
                  ·
                </span>
                <span
                  data-testid="settings-account-role-title"
                  className="text-[11px] gs-text-muted shrink-0"
                >
                  {currentUserIdentity.roleTitle}
                </span>
              </div>
              <div className="text-[11px] gs-text-muted font-mono mt-0.5">
                @{user?.username ?? "admin"} · {roleLabel}
              </div>
            </div>
          </div>

          <Button
            variant="secondary"
            size="md"
            leadingIcon="key"
            testId="settings-open-account-modal-button"
            onClick={() => setAccountModalOpen(true)}
          >
            修改口令
          </Button>
        </div>

        {user && (
          <AccountProfileForm
            user={user}
            onUserUpdated={(updated) => setUser?.(updated)}
            showUsername
            usernameInputTestId="settings-profile-username-input"
            usernameHint="供手机及其他设备登录使用"
            onNotice={(msg) => {
              onError(null);
              onNotice(msg);
            }}
            onError={(msg) => {
              onNotice(null);
              onError(msg);
            }}
            formTestId="settings-user-profile-form"
            displayNameInputTestId="settings-profile-display-name-input"
            roleTitleInputTestId="settings-profile-role-title-input"
            saveButtonTestId="settings-profile-save-btn"
            helperText="修改后立即同步至会话发言、侧栏账户菜单与全站身份展示"
            className="gs-hairline-t space-y-3 px-4 py-3.5 text-xs"
          />
        )}

        <SettingsRow
          testId="settings-remote-password-row"
          label="远程登录密码"
          hint={
            user?.mustChangePassword
              ? "当前仍使用初始默认密码 gamestudio，建议尽快修改以保护其他设备接入"
              : "已设置自定义密码，供手机及其他设备登录使用"
          }
        >
          <Button
            variant="ghost"
            size="md"
            leadingIcon="key"
            onClick={() => setAccountModalOpen(true)}
          >
            {user?.mustChangePassword ? "设置密码" : "修改密码"}
          </Button>
        </SettingsRow>

        {user?.mustChangePassword && (
          <div className="gs-callout-warning flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-[var(--gs-text-secondary)]">
              <StudioIcon name="shield-alert" size="sm" tone="warning" />
              <span>当前使用默认口令，建议修改</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAccountModalOpen(true)}
            >
              立即修改
            </Button>
          </div>
        )}
      </SettingsSection>

      {user && (
        <SettingsSection
          id="settings-avatar-section"
          testId="settings-avatar-card"
          title="个人头像"
          highlighted={highlightedAnchor === "settings-avatar-section"}
        >
          <div className="px-4 py-3.5">
            <AvatarPicker
              user={user}
              onUserUpdated={(updated) => setUser?.(updated)}
              onNotice={(msg) => {
                onError(null);
                onNotice(msg);
              }}
              onError={(msg) => {
                onNotice(null);
                onError(msg);
              }}
            />
          </div>
        </SettingsSection>
      )}

      <SettingsSection
        id="settings-session-section"
        testId="settings-session-card"
        title="会话操作"
        highlighted={highlightedAnchor === "settings-session-section"}
      >
        <SettingsRow
          label="同步工作区数据"
          hint="重新拉取项目列表、任务状态与订阅额度数据"
        >
          <Button
            variant="ghost"
            size="md"
            leadingIcon="refresh"
            loading={loadingData}
            onClick={() => void refreshAll()}
          >
            刷新数据
          </Button>
        </SettingsRow>

        {isLocalDesktopAutoSession ? (
          <SettingsRow
            testId="settings-local-session-row"
            label="本机受信任免登录会话"
            hint="当前桌面端通过本机私有密钥握手自动直连控制面，无需退出登录"
          >
            <Button
              variant="ghost"
              size="md"
              leadingIcon="globe"
              testId="settings-switch-server-button"
              onClick={() => enterRemoteServerSwitchMode?.()}
            >
              连接其他服务端…
            </Button>
          </SettingsRow>
        ) : (
          <SettingsRow
            label="退出当前登录"
            hint="清除本地会话状态并返回登录界面"
          >
            <Button
              variant="ghost"
              size="md"
              leadingIcon="logout"
              onClick={() => void logout()}
              className="!text-[var(--destructive,var(--gs-danger))] hover:!bg-[var(--destructive-soft,var(--gs-danger-soft))]"
            >
              退出登录
            </Button>
          </SettingsRow>
        )}
      </SettingsSection>
    </>
  );
}
