import { useCallback, useState } from "react";
import { OUTPUT_LANGUAGE_META, normalizeOutputLanguage } from "@gamestudio/protocol";
import { formatSendShortcutLabel } from "../../../lib/platform-shortcuts";
import { isCapacitorRuntime } from "../../../lib/runtime";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio, type SendShortcutMode } from "../../../lib/store";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import { requestNativeNotificationPermission } from "../../../lib/v3/native-notifications";
import {
  STARTUP_PREFERENCE_OPTIONS,
  isStartupPreference,
} from "../../../lib/v3/settings-startup";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  readStartupPreference,
  writeStartupPreference,
  type StartupPreference,
} from "../../../lib/v3/workspace-state";
import { Button } from "../../ui/Button";
import { StudioSelect } from "../../ui/StudioSelect";
import { SettingsRow, SettingsSection } from "../SettingsControls";
import { useStudioServerSettings } from "./useStudioServerSettings";

export function GeneralSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
  onAutoSaveChange,
}: SettingsSectionComponentProps) {
  const {
    col1DefaultMode,
    setCol1DefaultMode,
    notificationsEnabled,
    setNotificationsEnabled,
    sendShortcut,
    setSendShortcut,
    reopenOnboarding,
  } = useStudio();
  const workspaceV3 = useOptionalWorkspaceV3();
  const {
    canManage,
    outputLanguage,
    savingOutputLanguage,
    handleQuickSaveOutputLanguage,
  } = useStudioServerSettings({ onAutoSaveChange, onNotice, onError });

  const [localStartupPref, setLocalStartupPref] = useState<StartupPreference>(() =>
    readStartupPreference(),
  );
  const startupPref = workspaceV3?.startupPref ?? localStartupPref;
  const setStartupPref = useCallback(
    (pref: StartupPreference) => {
      if (workspaceV3?.setStartupPref) {
        workspaceV3.setStartupPref(pref);
      } else {
        writeStartupPreference(pref);
      }
      setLocalStartupPref(pref);
    },
    [workspaceV3],
  );

  return (
    <>
      <SettingsSection
        id="settings-output-language-section"
        testId="settings-language-card"
        title="回复语言"
        highlighted={highlightedAnchor === "settings-output-language-section"}
      >
        <SettingsRow
          testId="settings-row-output-language"
          label="Agent 输出语言"
          hint="选择后立即生效，统一约束总控、后台 Worker 与盲审回复语言"
          help={UI_HELP_COPY.outputLanguage}
          helpTestId="settings-help-output-language"
        >
          <StudioSelect
            ariaLabel="输出语言"
            testId="settings-output-language"
            value={outputLanguage}
            disabled={!canManage || savingOutputLanguage}
            onChange={(next) =>
              void handleQuickSaveOutputLanguage(normalizeOutputLanguage(next))
            }
            options={OUTPUT_LANGUAGE_META.map((item) => ({
              value: item.id,
              label: item.label,
              hint: item.hint,
            }))}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-workspace-section"
        testId="settings-workspace-card"
        title="交互与视图"
        highlighted={highlightedAnchor === "settings-workspace-section"}
      >
        <SettingsRow
          testId="settings-row-rail-default-mode"
          label="左侧导航栏默认状态"
          hint="启动时按此默认状态显示；日常拖拽右侧分隔线仅影响当前窗口"
          help={UI_HELP_COPY.railDefaultMode}
          helpTestId="settings-help-rail-default-mode"
          className="hidden lg:flex"
        >
          <StudioSelect
            ariaLabel="左侧导航栏默认状态"
            testId="settings-rail-default-mode"
            value={col1DefaultMode ?? "rail"}
            onChange={(next) => {
              if (next === "rail" || next === "expanded") {
                setCol1DefaultMode?.(next);
              }
            }}
            options={[
              {
                value: "rail",
                label: "收起（仅图标）",
                hint: "52px 图标轨，拖拽右缘可随时展开",
              },
              {
                value: "expanded",
                label: "展开（显示名称）",
                hint: "180px 紧凑文字轨，拖拽右缘可随时收起",
              },
            ]}
            className="w-full sm:w-auto sm:min-w-[164px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label="发送消息快捷键"
          help={UI_HELP_COPY.sendShortcut}
          className="hidden lg:flex"
        >
          <StudioSelect
            ariaLabel="发送消息快捷键"
            testId="settings-send-shortcut"
            value={sendShortcut}
            onChange={(next) => setSendShortcut(next as SendShortcutMode)}
            options={[
              { value: "enter", label: "Enter 发送" },
              {
                value: "mod_enter",
                label: `${formatSendShortcutLabel()} 发送`,
              },
            ]}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>

        <SettingsRow
          label={isCapacitorRuntime() ? "待我拍板通知提醒" : "待我拍板桌面提醒"}
        >
          <button
            type="button"
            role="switch"
            aria-checked={notificationsEnabled}
            aria-label={isCapacitorRuntime() ? "待我拍板通知提醒" : "待我拍板桌面提醒"}
            data-testid="settings-notifications-toggle"
            onClick={() => {
              if (!notificationsEnabled && isCapacitorRuntime()) {
                void requestNativeNotificationPermission().then((perm) => {
                  if (perm === "granted") {
                    setNotificationsEnabled(true);
                    onNotice("已开启系统本地通知提醒");
                  } else {
                    setNotificationsEnabled(false);
                    onNotice("未授予系统通知权限，已保留应用内提醒");
                  }
                });
                return;
              }
              setNotificationsEnabled(!notificationsEnabled);
            }}
            className="inline-flex shrink-0 items-center rounded-full py-0.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
          >
            <span
              className="gs-switch-track"
              data-checked={notificationsEnabled ? "true" : "false"}
              aria-hidden="true"
            >
              <span className="gs-switch-thumb" />
            </span>
          </button>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-startup-section"
        testId="settings-startup-card"
        title="启动偏好"
        highlighted={highlightedAnchor === "settings-startup-section"}
      >
        <SettingsRow
          testId="settings-row-startup"
          label="启动时打开"
          hint={
            STARTUP_PREFERENCE_OPTIONS.find((o) => o.value === startupPref)?.hint ??
            "默认回到上次打开项目的概览视图"
          }
        >
          <StudioSelect
            ariaLabel="启动时打开"
            testId="settings-startup-select"
            value={startupPref}
            onChange={(next) => {
              if (isStartupPreference(next)) setStartupPref(next);
            }}
            options={STARTUP_PREFERENCE_OPTIONS.map((o) => ({
              value: o.value,
              label: o.label,
              hint: o.hint,
            }))}
            className="w-full sm:w-auto sm:min-w-[148px] sm:max-w-[240px] max-w-full min-w-0"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="settings-onboarding-section"
        testId="settings-onboarding-card"
        title="启动引导"
        highlighted={highlightedAnchor === "settings-onboarding-section"}
      >
        <SettingsRow
          testId="settings-row-rerun-onboarding"
          label="重新运行首次引导"
          hint="不会清除现有项目与成员，仅重新走首次引导配置"
        >
          <Button
            variant="ghost"
            size="md"
            leadingIcon="sparkles"
            testId="settings-rerun-onboarding-button"
            onClick={() => void reopenOnboarding?.()}
          >
            重新运行启动引导
          </Button>
        </SettingsRow>
      </SettingsSection>
    </>
  );
}
