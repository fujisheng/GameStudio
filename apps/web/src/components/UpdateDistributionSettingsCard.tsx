import { useCallback, useEffect, useState } from "react";
import {
  compareSemver,
  type UpdateChannel,
  type UpdateDistributionStatus,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import {
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "./settings/SettingsControls";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { api, type HealthzStatus } from "../lib/api";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import {
  bootstrapDesktopRuntime,
  getAppPlatformLabel,
  getRelayAccessToken,
  isCapacitorRuntime,
  isLocalLoopbackServerUrl,
  isMacDesktopPlatform,
  isTauriRuntime,
  restartDesktopLocalServer,
  subscribeDesktopUpdateProgress,
  type DesktopUpdateProgressPayload,
} from "../lib/runtime";
import { getClientAppVersion, getClientWebBuildId } from "../lib/web-build";
import {
  applyAndroidApkUpdate,
  applyDesktopUpdate,
  applyMobileWebOtaUpdate,
  buildUpdateSources,
  checkForUpdates,
  clearBlacklistedUpdateVersions,
  getBlacklistedUpdateVersions,
  loadUpdatePreferences,
  openAndroidUnknownSourcesSettings,
  rollbackMobileWebBundle,
  saveUpdatePreferences,
  type UpdateCheckOutcome,
  type UpdatePreferences,
} from "../lib/update-manager";

interface UpdateDistributionSettingsCardProps {
  canManage: boolean;
  highlighted?: boolean;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}

/**
 * 设置中心「版本与更新」视图：
 * - 拆分为「当前版本与检查」与「更新源与版本回滚」两个职责清晰的 SettingsSection；
 * - 统一复用 SettingsSection / SettingsRow / SettingsSwitch / StudioSelect 与 `--gs-*` 令牌。
 */
export function UpdateDistributionSettingsCard({
  canManage,
  highlighted = false,
  onNotice,
  onError,
}: UpdateDistributionSettingsCardProps) {
  const platform = getAppPlatformLabel();
  const isDesktop = isTauriRuntime();
  const isMacDesktop = isMacDesktopPlatform();
  const isMobile = isCapacitorRuntime();
  const clientBuildId = getClientWebBuildId();
  const clientAppVersion = getClientAppVersion();
  const [desktopAppVersion, setDesktopAppVersion] = useState<string | null>(null);
  const [healthz, setHealthz] = useState<HealthzStatus | null>(null);

  const [prefs, setPrefs] = useState<UpdatePreferences>(() =>
    loadUpdatePreferences(),
  );
  const [serverStatus, setServerStatus] =
    useState<UpdateDistributionStatus | null>(null);
  const [checkOutcome, setCheckOutcome] = useState<UpdateCheckOutcome | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);
  const [updateProgressText, setUpdateProgressText] = useState<string | null>(
    null,
  );
  const [rollingBack, setRollingBack] = useState(false);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState("");
  const [blacklisted, setBlacklisted] = useState<string[]>(() =>
    getBlacklistedUpdateVersions(),
  );

  const loadServerUpdateStatus = useCallback(
    async (channel: UpdateChannel) => {
      try {
        const [statusRes, healthzRes] = await Promise.allSettled([
          api.getUpdateStatus(channel),
          api.getHealthz(),
        ]);
        if (healthzRes.status === "fulfilled" && healthzRes.value) {
          setHealthz(healthzRes.value);
        }
        if (
          statusRes.status !== "fulfilled" ||
          !statusRes.value ||
          typeof statusRes.value !== "object"
        ) {
          return;
        }
        const res = statusRes.value;
        const normalizedHistory = Array.isArray(res.history) ? res.history : [];
        setServerStatus({
          ...res,
          history: normalizedHistory,
        });
        if (normalizedHistory.length > 0) {
          setSelectedHistoryId((prev) =>
            prev && normalizedHistory.some((h) => h.releaseId === prev)
              ? prev
              : normalizedHistory[0]!.releaseId,
          );
        } else {
          setSelectedHistoryId("");
        }
      } catch {
        // 离线或无服务端发布槽位时保持静默
      }
    },
    [],
  );

  useEffect(() => {
    if (!applying || !isDesktop) {
      setUpdateProgressText(null);
      return;
    }
    return subscribeDesktopUpdateProgress((payload: DesktopUpdateProgressPayload) => {
      if (payload.phase === "downloading" && payload.totalBytes && payload.totalBytes > 0) {
        const pct = Math.min(
          100,
          Math.round((payload.downloadedBytes / payload.totalBytes) * 100),
        );
        setUpdateProgressText(`正在下载桌面端 v${payload.version ?? ""}（${pct}%）`);
      } else if (payload.message) {
        setUpdateProgressText(payload.message);
      }
    });
  }, [applying, isDesktop]);

  useEffect(() => {
    void loadServerUpdateStatus(prefs.channel);
  }, [loadServerUpdateStatus, prefs.channel]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void bootstrapDesktopRuntime()
      .then((info) => {
        if (active && info?.appVersion) {
          setDesktopAppVersion(info.appVersion);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isDesktop]);

  const activeSources = buildUpdateSources({
    channel: prefs.channel,
    mirrorBaseUrl: prefs.mirrorBaseUrl,
    githubRepo: prefs.githubRepo,
  });

  const handleSavePrefs = () => {
    const saved = saveUpdatePreferences(prefs);
    setPrefs(saved);
    onNotice?.("更新源与偏好设置已保存");
  };

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const saved = saveUpdatePreferences(prefs);
      setPrefs(saved);
      const outcome = await checkForUpdates({
        channel: saved.channel,
        mirrorBaseUrl: saved.mirrorBaseUrl,
        githubRepo: saved.githubRepo,
        serverVersion: serverStatus?.serverVersion ?? null,
      });
      setCheckOutcome(outcome);
      await loadServerUpdateStatus(saved.channel);
      if (outcome.status === "update_available") {
        onNotice?.(outcome.message);
      } else if (outcome.status === "offline_or_unreachable") {
        onError?.(outcome.errors[0] || outcome.message);
      } else {
        onNotice?.(outcome.message);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "检查更新失败");
    } finally {
      setChecking(false);
    }
  };

  const handleApplyUpdate = async () => {
    if (!checkOutcome || checkOutcome.status !== "update_available") return;
    setApplying(true);
    try {
      if (isDesktop && checkOutcome.desktopUpdate?.available) {
        await applyDesktopUpdate({
          channel: prefs.channel,
          mirrorBaseUrl: prefs.mirrorBaseUrl,
          githubRepo: prefs.githubRepo,
          preferredEndpoint: checkOutcome.desktopUpdate.sourceEndpoint ?? null,
          expectedVersion: checkOutcome.desktopUpdate.version ?? null,
          relaunch: true,
        });
      } else if (
        isMobile &&
        checkOutcome.mobilePlan?.action === "web_ota" &&
        checkOutcome.mobilePlan.webBundle
      ) {
        await applyMobileWebOtaUpdate(checkOutcome.mobilePlan.webBundle, {
          applyImmediately: true,
        });
        onNotice?.(`已应用新版界面 v${checkOutcome.mobilePlan.webBundle.version}`);
      } else if (
        isMobile &&
        (checkOutcome.mobilePlan?.action === "native_apk_required" ||
          checkOutcome.mobilePlan?.action === "native_apk_available") &&
        checkOutcome.mobilePlan.androidApk
      ) {
        await applyAndroidApkUpdate(checkOutcome.mobilePlan.androidApk);
        onNotice?.("已拉起 Android 系统安装器，点击安装即可无缝保留数据升级");
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "更新失败，当前版本未受影响";
      if (/INSTALL_PERMISSION_REQUIRED|安装未知应用/i.test(msg)) {
        await openAndroidUnknownSourcesSettings();
      }
      onError?.(msg);
    } finally {
      setApplying(false);
    }
  };

  const handleMobileRollback = async () => {
    setRollingBack(true);
    try {
      await rollbackMobileWebBundle(checkOutcome?.currentVersion);
      setBlacklisted(getBlacklistedUpdateVersions());
      onNotice?.("已回滚至内置/上一稳定界面包");
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "回滚失败");
    } finally {
      setRollingBack(false);
    }
  };

  const handleServerSlotRollback = async () => {
    if (!selectedHistoryId) return;
    setRollingBack(true);
    try {
      const updated = await api.rollbackUpdateSlot({
        channel: prefs.channel,
        releaseId: selectedHistoryId,
      });
      setServerStatus(updated);
      onNotice?.(`局域网 ${prefs.channel} 槽位已回滚至 ${selectedHistoryId}`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "槽位回滚失败");
    } finally {
      setRollingBack(false);
    }
  };

  const handleSyncFromGithub = async () => {
    setSyncingGithub(true);
    try {
      const saved = saveUpdatePreferences(prefs);
      setPrefs(saved);
      const res = await api.syncUpdatesFromGithub({
        repo: saved.githubRepo || undefined,
        channel: saved.channel,
      });
      setServerStatus(res.status);
      onNotice?.(
        `已从 GitHub (${res.sync.repo}) 同步 ${res.sync.tag}（v${res.sync.version}）至本机热更槽位`,
      );
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "从 GitHub 同步热更失败");
    } finally {
      setSyncingGithub(false);
    }
  };

  const isLocalDesktopServer =
    isDesktop && !getRelayAccessToken() && isLocalLoopbackServerUrl();
  const effectiveServerVersion =
    serverStatus?.serverVersion ?? healthz?.serverVersion ?? null;
  const desktopAheadOfServer = Boolean(
    isLocalDesktopServer &&
      desktopAppVersion &&
      effectiveServerVersion &&
      compareSemver(desktopAppVersion, effectiveServerVersion) > 0,
  );
  const serverNeedsRestart = Boolean(
    desktopAheadOfServer ||
      healthz?.serverCodeStale ||
      (healthz?.pendingMigrationsCount ?? 0) > 0 ||
      healthz?.buildMismatch,
  );
  const canRestartServer = Boolean(
    serverNeedsRestart && (isLocalDesktopServer || canManage),
  );

  const handleRestartServer = async () => {
    setRestartingServer(true);
    try {
      if (isLocalDesktopServer) {
        const res = await restartDesktopLocalServer();
        if (!res.ok) {
          throw new Error(res.error || "重启本地服务端失败");
        }
        onNotice?.("本地服务端已重启并切换至最新运行版本");
        await loadServerUpdateStatus(prefs.channel);
      } else {
        const res = await api.restartServer("update_settings_restart");
        if (!res.ok) {
          throw new Error(res.message || "当前部署环境不支持远程自动重启");
        }
        onNotice?.(res.message || "服务端正在平滑重启，请稍候数秒自动重连");
        window.setTimeout(() => {
          void loadServerUpdateStatus(prefs.channel);
        }, 2500);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "重启服务端失败");
    } finally {
      setRestartingServer(false);
    }
  };

  const platformLabel =
    platform === "desktop"
      ? "桌面端（Tauri）"
      : platform === "mobile"
        ? "手机端（Capacitor）"
        : "浏览器 / PWA";

  return (
    <div
      id="settings-updates-section"
      data-testid="update-settings-card"
      className="space-y-6"
    >
      <SettingsSection
        testId="settings-updates-current-card"
        title="当前版本与检查"
        highlighted={highlighted}
        right={
          <>
            <span
              data-testid="update-platform-badge"
              className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px]"
            >
              {platformLabel}
            </span>
            <button
              type="button"
              data-testid="update-check-button"
              disabled={checking}
              onClick={() => void handleCheckUpdates()}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="refresh" size="xs" spin={checking} />
              <span>{checking ? "检查中..." : "检查更新"}</span>
            </button>
            {canRestartServer && (
              <button
                type="button"
                data-testid="update-restart-server-button"
                disabled={restartingServer}
                onClick={() => void handleRestartServer()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" spin={restartingServer} />
                <span>
                  {restartingServer
                    ? "重启服务端中..."
                    : isLocalDesktopServer
                      ? "重启本地服务端"
                      : "重启服务端"}
                </span>
              </button>
            )}
            {checkOutcome?.status === "update_available" &&
              (isDesktop || isMobile) && (
                <button
                  type="button"
                  data-testid="update-apply-now-button"
                  disabled={applying}
                  onClick={() => void handleApplyUpdate()}
                  className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                >
                  <StudioIcon name="sparkles" size="xs" />
                  <span>{applying ? "应用中..." : "立即更新"}</span>
                </button>
              )}
          </>
        }
      >
        <SettingsRow label="当前版本指纹">
          <span
            data-testid="update-version-summary"
            className="font-mono text-[11px] text-[var(--gs-text)] tabular-nums"
          >
            {desktopAppVersion ? `桌面端 v${desktopAppVersion} · ` : ""}
            {isMobile && clientAppVersion ? `界面 v${clientAppVersion} · ` : ""}
            服务端 v{effectiveServerVersion ?? "—"} · Build{" "}
            {clientBuildId ?? "dev"}
          </span>
        </SettingsRow>
        {updateProgressText && (
          <div
            data-testid="update-progress-banner"
            className="gs-callout-success px-4 py-2 text-[11px] text-[var(--gs-text)]"
          >
            {updateProgressText}
          </div>
        )}
        {serverNeedsRestart && (
          <div
            data-testid="update-server-stale-banner"
            className="gs-callout-warning px-4 py-2 text-[11px] text-[var(--gs-text-secondary)]"
          >
            {desktopAheadOfServer
              ? `检测到本地服务端（v${effectiveServerVersion}）落后于当前桌面端（v${desktopAppVersion}），请点击「重启本地服务端」使更新立即生效。`
              : `检测到服务端代码或数据库迁移尚未加载最新构建${
                  healthz?.pendingMigrationsCount
                    ? `（待执行迁移 ${healthz.pendingMigrationsCount} 项）`
                    : ""
                }，重启服务端即可生效。`}
          </div>
        )}

        <SettingsRow
          label="更新源优先级"
          help={UI_HELP_COPY.updatePriority}
        >
          <span
            data-testid="update-sources-summary"
            className="text-[11px] text-[var(--gs-text)]"
          >
            {activeSources.length > 0
              ? activeSources.map((s) => s.label).join(" → ")
              : "未配置"}
          </span>
        </SettingsRow>

        {checkOutcome && (
          <div
            data-testid="update-check-result"
            className={`px-4 py-2.5 text-[11px] ${
              checkOutcome.status === "update_available"
                ? "gs-callout-success"
                : checkOutcome.status === "offline_or_unreachable"
                  ? "gs-callout-warning"
                  : "gs-text-muted"
            }`}
          >
            <div className="font-medium text-[var(--gs-text)]">
              {checkOutcome.message}
              {checkOutcome.sourceLabel
                ? `（来源：${checkOutcome.sourceLabel}）`
                : ""}
            </div>
            {checkOutcome.desktopUpdate &&
              !checkOutcome.desktopUpdate.installDirWritable && (
                <div className="mt-1 text-[var(--gs-warning)]">
                  {isMacDesktop
                    ? "应用目录不可写，请移至 ~/Applications/ 后重试更新。"
                    : "应用安装目录不可写，请以管理员身份运行或从 GitHub Releases 下载最新安装包覆盖安装。"}
                </div>
              )}
          </div>
        )}

        <SettingsRow
          label="更新通道"
          help={UI_HELP_COPY.updateChannel}
        >
          <div className="inline-flex items-center gap-1">
            {(["stable", "lan-dev"] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                data-testid={`update-channel-${ch}`}
                onClick={() => {
                  const next = saveUpdatePreferences({ ...prefs, channel: ch });
                  setPrefs(next);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  prefs.channel === ch
                    ? "gs-btn-primary border-transparent"
                    : "gs-btn-ghost border-[var(--gs-border)]"
                }`}
              >
                {ch === "stable" ? "稳定版 (stable)" : "局域网开发 (lan-dev)"}
              </button>
            ))}
          </div>
        </SettingsRow>

        <SettingsRow label="启动时后台自动检查更新">
          <SettingsSwitch
            testId="update-autocheck-toggle"
            ariaLabel="启动时后台自动检查更新"
            checked={prefs.autoCheck}
            onChange={(checked) => {
              const next = saveUpdatePreferences({
                ...prefs,
                autoCheck: checked,
              });
              setPrefs(next);
            }}
          />
        </SettingsRow>

        <SettingsRow label="移动网络大包下载前提醒">
          <SettingsSwitch
            testId="update-metered-toggle"
            ariaLabel="移动网络大包下载前提醒"
            checked={prefs.promptOnMeteredLargePackage}
            onChange={(checked) => {
              const next = saveUpdatePreferences({
                ...prefs,
                promptOnMeteredLargePackage: checked,
              });
              setPrefs(next);
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        testId="settings-updates-sources-card"
        title="更新源与版本回滚"
        highlighted={highlighted}
      >
        <SettingsRow
          label="自有 HTTPS 镜像地址"
          className="flex flex-col sm:flex-row !items-stretch sm:!items-center"
        >
          <input
            type="url"
            aria-label="自有 HTTPS 镜像地址"
            data-testid="update-mirror-url-input"
            value={prefs.mirrorBaseUrl}
            onChange={(e) =>
              setPrefs((prev) => ({ ...prev, mirrorBaseUrl: e.target.value }))
            }
            placeholder="https://updates.your-domain.com"
            className="gs-input h-8 w-full sm:w-64 max-w-full rounded-lg border px-2.5 text-xs font-mono"
          />
        </SettingsRow>

        <SettingsRow
          label="GitHub Releases 仓库"
          className="flex flex-col sm:flex-row !items-stretch sm:!items-center"
          hint={
            serverStatus?.githubSync ? (
              <span
                data-testid="update-github-sync-badge"
                className="font-mono text-[11px] gs-text-muted"
              >
                已同步 {serverStatus.githubSync.tag}（
                {serverStatus.githubSync.repo}）
              </span>
            ) : undefined
          }
        >
          <input
            type="text"
            aria-label="GitHub Releases 仓库"
            data-testid="update-github-repo-input"
            value={prefs.githubRepo}
            onChange={(e) =>
              setPrefs((prev) => ({ ...prev, githubRepo: e.target.value }))
            }
            placeholder="fujisheng/GameStudio"
            className="gs-input h-8 w-full sm:w-56 max-w-full rounded-lg border px-2.5 text-xs font-mono"
          />
        </SettingsRow>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="update-save-prefs-button"
              onClick={handleSavePrefs}
              className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
            >
              <StudioIcon name="save" size="xs" />
              <span>保存更新源</span>
            </button>
            {canManage && (
              <button
                type="button"
                data-testid="update-sync-github-button"
                disabled={syncingGithub}
                onClick={() => void handleSyncFromGithub()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" spin={syncingGithub} />
                <span>{syncingGithub ? "同步中..." : "从 GitHub 同步"}</span>
              </button>
            )}
            {isMobile && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  data-testid="update-mobile-rollback-button"
                  disabled={rollingBack}
                  onClick={() => void handleMobileRollback()}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-50"
                >
                  <StudioIcon name="retry" size="xs" />
                  <span>回滚内置界面包</span>
                </button>
                <StudioHelpTip
                  title={UI_HELP_COPY.rollbackBuiltinWeb.title}
                  content={UI_HELP_COPY.rollbackBuiltinWeb.body}
                />
              </div>
            )}
            {blacklisted.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearBlacklistedUpdateVersions();
                  setBlacklisted([]);
                  onNotice?.("已清空本地异常版本黑名单");
                }}
                className="gs-btn-ghost rounded-lg border px-2.5 py-1.5 text-[11px]"
              >
                清空黑名单 ({blacklisted.length})
              </button>
            )}
          </div>
        </div>

        {canManage &&
          serverStatus &&
          (serverStatus.history?.length ?? 0) > 0 && (
            <SettingsRow
              label="局域网发布槽位回滚"
              help={UI_HELP_COPY.rollbackLanSlot}
            >
              <StudioSelect
                ariaLabel="选择历史发布快照"
                testId="update-rollback-select"
                size="sm"
                value={selectedHistoryId}
                onChange={(val) => setSelectedHistoryId(val)}
                options={serverStatus.history.map((item) => ({
                  value: item.releaseId,
                  label: `${item.releaseId} (v${item.version} · ${item.kind})`,
                }))}
                className="min-w-[200px] font-mono text-[11px]"
              />
              <button
                type="button"
                data-testid="update-server-rollback-button"
                disabled={rollingBack || !selectedHistoryId}
                onClick={() => void handleServerSlotRollback()}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                <StudioIcon name="retry" size="xs" />
                <span>回滚槽位</span>
              </button>
            </SettingsRow>
          )}
      </SettingsSection>
    </div>
  );
}
