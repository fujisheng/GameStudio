import { useCallback, useEffect, useState } from "react";
import type {
  UpdateChannel,
  UpdateDistributionStatus,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { StudioSelect } from "./ui/StudioSelect";
import { api } from "../lib/api";
import { getAppPlatformLabel, isCapacitorRuntime, isTauriRuntime } from "../lib/runtime";
import { getClientWebBuildId } from "../lib/web-build";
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
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}

/**
 * 设置中心「多端与远程」→「版本与自动更新」卡片：
 * - 收口跨端版本信息、多源优先级（局域网 → 自有 HTTPS 镜像 → GitHub Releases）、通道切换、手动检查与一键回滚；
 * - 严格复用 `--gs-*` 令牌与既有设置项样式，不破坏极简三栏骨架与页脚边界。
 */
export function UpdateDistributionSettingsCard({
  canManage,
  onNotice,
  onError,
}: UpdateDistributionSettingsCardProps) {
  const platform = getAppPlatformLabel();
  const isDesktop = isTauriRuntime();
  const isMobile = isCapacitorRuntime();
  const clientBuildId = getClientWebBuildId();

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
  const [rollingBack, setRollingBack] = useState(false);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState("");
  const [blacklisted, setBlacklisted] = useState<string[]>(() =>
    getBlacklistedUpdateVersions(),
  );

  const loadServerUpdateStatus = useCallback(
    async (channel: UpdateChannel) => {
      try {
        const res = await api.getUpdateStatus(channel);
        if (!res || typeof res !== "object") return;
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
    void loadServerUpdateStatus(prefs.channel);
  }, [loadServerUpdateStatus, prefs.channel]);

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
          relaunch: true,
        });
      } else if (isMobile && checkOutcome.mobilePlan?.action === "web_ota" && checkOutcome.mobilePlan.webBundle) {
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
      const msg = err instanceof Error ? err.message : "更新失败，当前版本未受影响";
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

  const platformLabel =
    platform === "desktop"
      ? "桌面端（Tauri）"
      : platform === "mobile"
        ? "手机端（Capacitor）"
        : "浏览器 / PWA";

  return (
    <section
      data-testid="update-settings-card"
      className="gs-surface-panel overflow-hidden rounded-xl border border-[var(--gs-border)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-border)] px-4 py-3">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold text-[var(--gs-text)]">
            版本与自动更新
          </h3>
          <span
            data-testid="update-platform-badge"
            className="gs-badge-neutral rounded-full px-2 py-0.5 text-[11px]"
          >
            {platformLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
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
          {checkOutcome?.status === "update_available" && (isDesktop || isMobile) && (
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
        </div>
      </div>

      <div className="divide-y divide-[var(--gs-border)] text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="gs-text-muted">当前版本指纹</span>
          <span
            data-testid="update-version-summary"
            className="font-mono text-[11px] text-[var(--gs-text)]"
          >
            服务端 v{serverStatus?.serverVersion ?? "—"} · Build{" "}
            {clientBuildId ?? "dev"}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="gs-text-muted">更新源优先级</span>
          <span
            data-testid="update-sources-summary"
            className="text-[11px] text-[var(--gs-text)]"
          >
            {activeSources.length > 0
              ? activeSources.map((s) => s.label).join(" → ")
              : "未配置（请连接局域网或填写自有镜像 / GitHub）"}
          </span>
        </div>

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
              {checkOutcome.sourceLabel ? `（来源：${checkOutcome.sourceLabel}）` : ""}
            </div>
            {checkOutcome.desktopUpdate &&
              !checkOutcome.desktopUpdate.installDirWritable && (
                <div className="mt-1 text-[var(--gs-warning)]">
                  提示：当前 GameStudio.app 所在目录不可写，请将其移至 ~/Applications/ 后再执行原地更新。
                </div>
              )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="text-[var(--gs-text)]">更新通道</span>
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
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="text-[var(--gs-text)]">启动时后台自动检查更新</span>
          <input
            type="checkbox"
            aria-label="启动时后台自动检查更新"
            data-testid="update-autocheck-toggle"
            checked={prefs.autoCheck}
            onChange={(e) => {
              const next = saveUpdatePreferences({
                ...prefs,
                autoCheck: e.target.checked,
              });
              setPrefs(next);
            }}
            className="h-4 w-4 accent-[var(--gs-accent)]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="text-[var(--gs-text)]">移动网络大包下载前提醒</span>
          <input
            type="checkbox"
            aria-label="移动网络大包下载前提醒"
            data-testid="update-metered-toggle"
            checked={prefs.promptOnMeteredLargePackage}
            onChange={(e) => {
              const next = saveUpdatePreferences({
                ...prefs,
                promptOnMeteredLargePackage: e.target.checked,
              });
              setPrefs(next);
            }}
            className="h-4 w-4 accent-[var(--gs-accent)]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <span className="text-[var(--gs-text)]">自有 HTTPS 镜像地址</span>
          <input
            type="url"
            aria-label="自有 HTTPS 镜像地址"
            data-testid="update-mirror-url-input"
            value={prefs.mirrorBaseUrl}
            onChange={(e) =>
              setPrefs((prev) => ({ ...prev, mirrorBaseUrl: e.target.value }))
            }
            placeholder="https://updates.your-domain.com"
            className="gs-input h-8 w-64 max-w-full rounded-lg border px-2.5 text-xs font-mono"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[var(--gs-text)]">GitHub Releases 仓库</span>
            {serverStatus?.githubSync && (
              <span
                data-testid="update-github-sync-badge"
                className="font-mono text-[11px] gs-text-muted"
              >
                已同步 {serverStatus.githubSync.tag}（{serverStatus.githubSync.repo}）
              </span>
            )}
          </div>
          <input
            type="text"
            aria-label="GitHub Releases 仓库"
            data-testid="update-github-repo-input"
            value={prefs.githubRepo}
            onChange={(e) =>
              setPrefs((prev) => ({ ...prev, githubRepo: e.target.value }))
            }
            placeholder="fujisheng/GameStudio"
            className="gs-input h-8 w-56 max-w-full rounded-lg border px-2.5 text-xs font-mono"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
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

        {canManage && serverStatus && (serverStatus.history?.length ?? 0) > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <span className="text-[var(--gs-text)]">局域网发布槽位回滚</span>
            <div className="flex flex-wrap items-center gap-1.5">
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
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
