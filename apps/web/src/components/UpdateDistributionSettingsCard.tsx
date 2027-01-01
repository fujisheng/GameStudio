import { useCallback, useEffect, useRef, useState } from "react";
import {
  compareSemver,
  type UpdateChannel,
  type UpdateDistributionStatus,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveStatus,
} from "../lib/settings-autosave";
import {
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "./settings/SettingsControls";
import { Button } from "./ui/Button";
import { IconActionButton } from "./ui/IconActionButton";
import { useMenuTrigger, type MenuItem } from "./ui/Menu";
import { QuietTabs } from "./ui/QuietTabs";
import { StatusDot } from "./ui/StatusDot";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { api, type HealthzStatus } from "../lib/api";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import {
  bootstrapDesktopRuntime,
  getAppPlatformLabel,
  getRelayAccessToken,
  isCapacitorRuntime,
  isDesktopRuntime,
  isElectronRuntime,
  isLocalLoopbackServerUrl,
  isMacDesktopPlatform,
  relaunchDesktopClientOnly,
  reloadClientUiOnly,
  restartDesktopLocalServer,
  subscribeDesktopUpdateProgress,
  type DesktopUpdateProgressPayload,
} from "../lib/runtime";
import {
  evaluateFrontendFreshness,
  getClientAppVersion,
  getClientWebBuildId,
} from "../lib/web-build";
import { waitForServerRestartRecovery } from "../lib/server-restart";
import {
  applyAndroidApkUpdate,
  applyDesktopUpdate,
  applyMobileWebOtaUpdate,
  buildGithubReleasesUrl,
  buildUpdateSources,
  checkForUpdates,
  clearBlacklistedUpdateVersions,
  dismissDesktopUpdateHandoffState,
  formatUpdateError,
  getBlacklistedUpdateVersions,
  getDesktopUpdateHandoffState,
  getInstalledMobileAppInfo,
  loadUpdatePreferences,
  openAndroidUnknownSourcesSettings,
  openDesktopUpdateErrorLogDir,
  rollbackMobileWebBundle,
  saveUpdatePreferences,
  subscribeMobileUpdateProgress,
  type DesktopUpdateHandoffState,
  type FormattedUpdateError,
  type InstalledMobileAppInfo,
  type UpdateCheckOutcome,
  type UpdatePreferences,
} from "../lib/update-manager";

interface UpdateDistributionSettingsCardProps {
  canManage: boolean;
  highlighted?: boolean;
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
  onRestartServer?: (
    reason?: string,
    options?: { mode?: "immediate" | "drain" },
  ) => Promise<{
    ok: boolean;
    message: string;
    activeTasksCount: number;
  }>;
  onSelfRebuildAndRestart?: (options?: {
    reason?: string;
    mode?: "immediate" | "drain";
  }) => Promise<{
    ok: boolean;
    message: string;
    phase: "restarting" | "build_failed" | "restart_unsupported";
    buildOutput?: string;
  }>;
  onReloadClientUi?: () => Promise<void>;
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
  onRestartServer,
  onSelfRebuildAndRestart,
  onReloadClientUi,
}: UpdateDistributionSettingsCardProps) {
  const platform = getAppPlatformLabel();
  const isDesktop = isDesktopRuntime();
  const isMacDesktop = isMacDesktopPlatform();
  const isMobile = isCapacitorRuntime();
  const clientBuildId = getClientWebBuildId();
  const clientAppVersion = getClientAppVersion();
  const [desktopAppVersion, setDesktopAppVersion] = useState<string | null>(null);
  const [mobileAppInfo, setMobileAppInfo] = useState<InstalledMobileAppInfo | null>(null);
  const [healthz, setHealthz] = useState<HealthzStatus | null>(null);

  const [prefs, setPrefs] = useState<UpdatePreferences>(() =>
    loadUpdatePreferences(),
  );
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const prefsSaveTimerRef = useRef<number | null>(null);
  const prefsSavedClearRef = useRef<number | null>(null);
  const prefsPendingRef = useRef(false);
  const [prefsAutoSaveStatus, setPrefsAutoSaveStatus] = useState<AutoSaveStatus>("idle");
  const [prefsValidationError, setPrefsValidationError] = useState<string | null>(null);
  const [serverStatus, setServerStatus] =
    useState<UpdateDistributionStatus | null>(null);
  const [checkOutcome, setCheckOutcome] = useState<UpdateCheckOutcome | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);
  const [rebuildingServer, setRebuildingServer] = useState(false);
  const [reloadingClientUi, setReloadingClientUi] = useState(false);
  const [relaunchingClient, setRelaunchingClient] = useState(false);
  const [updateProgressText, setUpdateProgressText] = useState<string | null>(
    null,
  );
  const [applyErrorInfo, setApplyErrorInfo] = useState<FormattedUpdateError | null>(null);
  const [handoffState, setHandoffState] = useState<DesktopUpdateHandoffState | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [syncingGithub, setSyncingGithub] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState("");
  const [blacklisted, setBlacklisted] = useState<string[]>(() =>
    getBlacklistedUpdateVersions(),
  );
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const showSourcesAndRollback = sourcesExpanded || Boolean(prefsValidationError);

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
    if (!applying || (!isDesktop && !isMobile)) {
      setUpdateProgressText(null);
      return;
    }
    const unsubDesktop = isDesktop
      ? subscribeDesktopUpdateProgress((payload: DesktopUpdateProgressPayload) => {
          if (payload.phase === "downloading" && payload.totalBytes && payload.totalBytes > 0) {
            const pct = Math.min(
              100,
              Math.round((payload.downloadedBytes / payload.totalBytes) * 100),
            );
            setUpdateProgressText(`正在下载桌面端 v${payload.version ?? ""}（${pct}%）`);
          } else if (payload.message) {
            setUpdateProgressText(payload.message);
          }
        })
      : () => undefined;
    const unsubMobile = isMobile
      ? subscribeMobileUpdateProgress((ev) => {
          if (ev.message) {
            setUpdateProgressText(ev.message);
          }
        })
      : () => undefined;
    return () => {
      unsubDesktop();
      unsubMobile();
    };
  }, [applying, isDesktop, isMobile]);

  useEffect(() => {
    void loadServerUpdateStatus(prefs.channel);
  }, [loadServerUpdateStatus, prefs.channel]);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    void getDesktopUpdateHandoffState().then((st) => {
      if (!cancelled) setHandoffState(st);
    });
    return () => {
      cancelled = true;
    };
  }, [isDesktop]);

  const handleRetryStagedHandoff = async () => {
    if (!handoffState) return;
    setApplying(true);
    setApplyErrorInfo(null);
    try {
      await applyDesktopUpdate({
        channel: prefs.channel,
        mirrorBaseUrl: prefs.mirrorBaseUrl,
        githubRepo: prefs.githubRepo,
        preferredEndpoint: handoffState.stagedEndpoint ?? null,
        expectedVersion: handoffState.targetVersion || null,
        relaunch: true,
        reuseStagedArtifact: true,
      });
    } catch (err) {
      const formatted = formatUpdateError(err);
      setApplyErrorInfo(formatted);
      onError?.(formatted.summary);
      const latest = await getDesktopUpdateHandoffState();
      if (latest) setHandoffState(latest);
    } finally {
      setApplying(false);
    }
  };

  const handleDismissHandoffFailure = async () => {
    const ok = await dismissDesktopUpdateHandoffState();
    if (ok) {
      setHandoffState((prev) => (prev ? { ...prev, acknowledged: true } : null));
    }
  };

  const handleOpenErrorLogDir = async () => {
    const res = await openDesktopUpdateErrorLogDir();
    if (!res.ok) {
      onError?.(res.error || "无法打开错误日志目录");
    }
  };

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

  useEffect(() => {
    if (!isMobile) return;
    let active = true;
    void getInstalledMobileAppInfo()
      .then((info) => {
        if (active && info?.versionName) {
          setMobileAppInfo(info);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isMobile]);

  const activeSources = buildUpdateSources({
    channel: prefs.channel,
    mirrorBaseUrl: prefs.mirrorBaseUrl,
    githubRepo: prefs.githubRepo,
  });

  const validateUpdatePrefs = useCallback((candidate: UpdatePreferences): string | null => {
    const mirror = candidate.mirrorBaseUrl.trim();
    if (mirror && !/^https?:\/\/\S+$/i.test(mirror)) {
      return "镜像地址需以 https:// 或 http:// 开头";
    }
    const repo = candidate.githubRepo
      .trim()
      .replace(/^https?:\/\/github\.com\//i, "")
      .replace(/\/+$/, "");
    if (repo && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      return "GitHub 仓库格式应为 owner/repo";
    }
    return null;
  }, []);

  const commitUpdatePrefsNow = useCallback(
    (candidate: UpdatePreferences) => {
      if (prefsSaveTimerRef.current !== null) {
        window.clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = null;
      }
      prefsPendingRef.current = false;
      const err = validateUpdatePrefs(candidate);
      if (err) {
        setPrefsValidationError(err);
        setPrefsAutoSaveStatus("error");
        return false;
      }
      setPrefsValidationError(null);
      const saved = saveUpdatePreferences(candidate);
      prefsRef.current = saved;
      setPrefs(saved);
      setPrefsAutoSaveStatus("saved");
      if (prefsSavedClearRef.current !== null) {
        window.clearTimeout(prefsSavedClearRef.current);
      }
      prefsSavedClearRef.current = window.setTimeout(() => {
        setPrefsAutoSaveStatus("idle");
      }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
      return true;
    },
    [validateUpdatePrefs],
  );

  const scheduleUpdatePrefsSave = useCallback(
    (next: UpdatePreferences) => {
      prefsRef.current = next;
      setPrefs(next);
      if (prefsSaveTimerRef.current !== null) {
        window.clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = null;
      }
      const err = validateUpdatePrefs(next);
      if (err) {
        prefsPendingRef.current = false;
        setPrefsValidationError(err);
        setPrefsAutoSaveStatus("error");
        return;
      }
      setPrefsValidationError(null);
      prefsPendingRef.current = true;
      setPrefsAutoSaveStatus("saving");
      prefsSaveTimerRef.current = window.setTimeout(() => {
        prefsSaveTimerRef.current = null;
        if (prefsPendingRef.current) {
          commitUpdatePrefsNow(prefsRef.current);
        }
      }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
    },
    [commitUpdatePrefsNow, validateUpdatePrefs],
  );

  const flushUpdatePrefsSave = useCallback(() => {
    if (prefsSaveTimerRef.current !== null) {
      window.clearTimeout(prefsSaveTimerRef.current);
      prefsSaveTimerRef.current = null;
    }
    if (prefsPendingRef.current) {
      commitUpdatePrefsNow(prefsRef.current);
    }
  }, [commitUpdatePrefsNow]);

  useEffect(() => {
    return () => {
      if (prefsSaveTimerRef.current !== null) {
        window.clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = null;
      }
      if (prefsPendingRef.current) {
        const candidate = prefsRef.current;
        if (!validateUpdatePrefs(candidate)) {
          saveUpdatePreferences(candidate);
        }
      }
      if (prefsSavedClearRef.current !== null) {
        window.clearTimeout(prefsSavedClearRef.current);
      }
    };
  }, [validateUpdatePrefs]);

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
    setApplyErrorInfo(null);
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
      const formatted = formatUpdateError(err);
      setApplyErrorInfo(formatted);
      if (formatted.isPermissionRequired) {
        await openAndroidUnknownSourcesSettings();
      }
      onError?.(formatted.summary);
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
  const frontendFreshness = evaluateFrontendFreshness({
    clientBuildId,
    healthz,
  });
  const serverNeedsRestart = Boolean(
    desktopAheadOfServer ||
      healthz?.serverCodeStale ||
      (healthz?.pendingMigrationsCount ?? 0) > 0,
  );
  const repoNeedsRebuild = Boolean(
    frontendFreshness.needsRebuild && !desktopAheadOfServer,
  );
  const canSelfRebuild = Boolean(
    repoNeedsRebuild && healthz?.serverRuntimeMode === "repo_dev" && canManage,
  );
  const clientNeedsRefresh = Boolean(
    !isDesktop &&
      !isMobile &&
      (frontendFreshness.clientBundleStale || frontendFreshness.serverWebBuildMismatch),
  );
  const canRestartServer = Boolean(isLocalDesktopServer || canManage);
  const activeContinuityTasks = healthz?.continuity?.activeTasksCount ?? 0;

  const handleSelfRebuildAndRestart = async () => {
    setRebuildingServer(true);
    try {
      const res = onSelfRebuildAndRestart
        ? await onSelfRebuildAndRestart({ reason: "update_settings_self_rebuild" })
        : await api.selfRebuildAndRestart({ reason: "update_settings_self_rebuild" });
      if (!res.ok) {
        throw new Error(
          res.buildOutput
            ? `${res.message}\n${res.buildOutput.slice(-300)}`
            : res.message || "本地构建失败",
        );
      }
      onNotice?.(res.message || "本地构建通过，服务端正在平滑重启");
      if (!onSelfRebuildAndRestart) {
        const prevBoot = healthz?.serverStartedAt ?? null;
        void waitForServerRestartRecovery({
          previousServerStartedAt: prevBoot,
          fetchHealthz: () => api.getHealthz(),
          pollIntervalMs: 800,
          timeoutMs: 30_000,
        }).then((recovered) => {
          if (recovered.recovered) {
            void loadServerUpdateStatus(prefs.channel);
          }
        });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "一键构建并重启失败");
    } finally {
      setRebuildingServer(false);
    }
  };

  const handleRestartServer = async (mode: "immediate" | "drain" = "immediate") => {
    setRestartingServer(true);
    try {
      if (onRestartServer) {
        const res = await onRestartServer("update_settings_restart", { mode });
        if (!res.ok) {
          throw new Error(res.message || "重启服务端失败");
        }
        onNotice?.(res.message);
        await loadServerUpdateStatus(prefs.channel);
        return;
      }
      if (isLocalDesktopServer) {
        const res = await restartDesktopLocalServer();
        if (!res.ok) {
          throw new Error(res.error || "重启本地服务端失败");
        }
        onNotice?.(
          activeContinuityTasks > 0
            ? `本地服务端已重启，${activeContinuityTasks} 项进行中任务已自动续跑`
            : "本地服务端已重启并切换至最新运行版本",
        );
        await loadServerUpdateStatus(prefs.channel);
      } else {
        const prevBoot = healthz?.serverStartedAt ?? null;
        const res = await api.restartServer("update_settings_restart", { mode });
        if (!res.ok) {
          throw new Error(res.message || "当前部署环境不支持远程自动重启");
        }
        const taskCount = res.continuity?.activeTasksCount ?? activeContinuityTasks;
        onNotice?.(
          mode === "drain"
            ? res.message || "已完成当前任务排空，服务端正在平滑重启"
            : taskCount > 0
              ? `服务端正在平滑重启，${taskCount} 项进行中任务将在重启后自动续跑，客户端保持打开并自动重连`
              : res.message || "服务端正在平滑重启，请稍候数秒自动重连",
        );
        void waitForServerRestartRecovery({
          previousServerStartedAt: res.serverStartedAt ?? prevBoot,
          fetchHealthz: () => api.getHealthz(),
          pollIntervalMs: 800,
          timeoutMs: 25_000,
        }).then((recovered) => {
          if (recovered.recovered) {
            void loadServerUpdateStatus(prefs.channel);
          }
        });
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "重启服务端失败");
    } finally {
      setRestartingServer(false);
    }
  };

  const handleReloadClientUi = async () => {
    setReloadingClientUi(true);
    try {
      if (onReloadClientUi) {
        await onReloadClientUi();
      } else {
        await reloadClientUiOnly();
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "刷新客户端界面失败");
    } finally {
      setReloadingClientUi(false);
    }
  };

  const handleRelaunchDesktopClient = async () => {
    setRelaunchingClient(true);
    try {
      const res = await relaunchDesktopClientOnly();
      if (!res.ok) {
        throw new Error(res.error || "仅重启桌面客户端失败");
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "仅重启桌面客户端失败");
      setRelaunchingClient(false);
    }
  };

  const platformLabel =
    platform === "desktop"
      ? isElectronRuntime()
        ? "桌面端（Electron）"
        : "桌面端（Tauri）"
      : platform === "mobile"
        ? "手机端（Capacitor）"
        : "浏览器 / PWA";

  const primaryRestartKind: "self_rebuild" | "restart_server" | "reload_ui" =
    canSelfRebuild
      ? "self_rebuild"
      : canRestartServer && serverNeedsRestart
        ? "restart_server"
        : clientNeedsRefresh
          ? "reload_ui"
          : canRestartServer
            ? "restart_server"
            : "reload_ui";

  const restartOverflowItems: MenuItem[] = [];
  if (canSelfRebuild && primaryRestartKind !== "self_rebuild") {
    restartOverflowItems.push({
      id: "self_rebuild",
      label: "一键构建并重启",
      icon: "refresh",
      disabled: rebuildingServer,
      testId: "self-rebuild-restart-button",
      onSelect: () => void handleSelfRebuildAndRestart(),
    });
  }
  if (canRestartServer && primaryRestartKind !== "restart_server") {
    restartOverflowItems.push({
      id: "restart_server",
      label: isLocalDesktopServer ? "重启本地服务端" : "重启服务端",
      icon: "server",
      disabled: restartingServer,
      testId: "update-restart-server-button",
      onSelect: () => void handleRestartServer("immediate"),
    });
  }
  if (canRestartServer && activeContinuityTasks > 0 && !isLocalDesktopServer) {
    restartOverflowItems.push({
      id: "drain_restart_server",
      label: "等当前任务完成后重启",
      icon: "clock",
      disabled: restartingServer,
      testId: "update-drain-restart-server-button",
      onSelect: () => void handleRestartServer("drain"),
    });
  }
  if (primaryRestartKind !== "reload_ui") {
    restartOverflowItems.push({
      id: "reload_ui",
      label: "重启客户端界面",
      icon: "refresh",
      disabled: reloadingClientUi,
      testId: "update-reload-client-ui-button",
      onSelect: () => void handleReloadClientUi(),
    });
  }
  if (isDesktop) {
    restartOverflowItems.push({
      id: "relaunch_desktop",
      label: "仅重启桌面窗口",
      icon: "rotate-cw",
      disabled: relaunchingClient,
      testId: "update-relaunch-client-button",
      onSelect: () => void handleRelaunchDesktopClient(),
    });
  }

  const restartMenu = useMenuTrigger({
    items: restartOverflowItems,
    ariaLabel: "更多重启方式",
    testId: "update-restart-more-menu",
  });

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
              className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted"
            >
              <StatusDot tone="neutral" size={5} />
              <span>{platformLabel}</span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="refresh"
              loading={checking}
              testId="update-check-button"
              onClick={() => void handleCheckUpdates()}
            >
              {checking ? "检查中..." : "检查更新"}
            </Button>
            {checkOutcome?.status === "update_available" &&
              (isDesktop || isMobile) && (
                <Button
                  variant="primary"
                  size="sm"
                  leadingIcon="sparkles"
                  loading={applying}
                  testId="update-apply-now-button"
                  onClick={() => void handleApplyUpdate()}
                >
                  {applying ? "应用中..." : "立即更新"}
                </Button>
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
            {isMobile && mobileAppInfo?.versionName
              ? `原生壳 v${mobileAppInfo.versionName} (b${mobileAppInfo.versionCode}) · `
              : ""}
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
        {handoffState?.phase === "failed" && !handoffState.acknowledged && (
          <div
            data-testid="update-handoff-failure-banner"
            className="gs-callout-warning space-y-1 px-4 py-2 text-[11px]"
          >
            <div className="font-medium text-[var(--gs-danger)]">
              上次更新至 v{handoffState.targetVersion} 未完成
              {handoffState.errorMessage ? `：${handoffState.errorMessage}` : ""}
            </div>
            {handoffState.errorLogPath && (
              <div className="truncate font-mono text-[11px] gs-text-muted">
                错误日志：{handoffState.errorLogPath}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 gs-text-muted">
              <button
                type="button"
                data-testid="update-handoff-retry-btn"
                disabled={applying}
                className="underline hover:text-[var(--gs-text)] disabled:opacity-60"
                onClick={() => void handleRetryStagedHandoff()}
              >
                重试安装
              </button>
              <button
                type="button"
                data-testid="update-handoff-open-log-btn"
                className="underline hover:text-[var(--gs-text)]"
                onClick={() => void handleOpenErrorLogDir()}
              >
                打开错误日志目录
              </button>
              <a
                href={buildGithubReleasesUrl(prefs.githubRepo)}
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[var(--gs-text)]"
              >
                手动下载
              </a>
              <button
                type="button"
                data-testid="update-handoff-dismiss-btn"
                className="underline hover:text-[var(--gs-text)]"
                onClick={() => void handleDismissHandoffFailure()}
              >
                忽略
              </button>
            </div>
          </div>
        )}
        {applyErrorInfo && (
          <div
            data-testid="update-apply-error-banner"
            className="gs-callout-warning space-y-1 px-4 py-2 text-[11px]"
          >
            <div className="text-[var(--gs-danger)]">{applyErrorInfo.summary}</div>
            <div className="flex flex-wrap items-center gap-3 gs-text-muted">
              <button
                type="button"
                className="underline hover:text-[var(--gs-text)]"
                onClick={() => void handleApplyUpdate()}
              >
                重试更新
              </button>
              <a
                href={buildGithubReleasesUrl(prefs.githubRepo)}
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-[var(--gs-text)]"
              >
                前往 GitHub 手动下载
              </a>
            </div>
            <details className="gs-text-muted">
              <summary className="cursor-pointer select-none">技术详情</summary>
              <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px]">
                {applyErrorInfo.detail}
              </pre>
            </details>
          </div>
        )}
        {serverNeedsRestart && (
          <div
            data-testid="update-server-stale-banner"
            className="gs-callout-warning px-4 py-2 text-[11px] text-[var(--gs-text-secondary)]"
          >
            {desktopAheadOfServer
              ? `检测到本地服务端（v${effectiveServerVersion}）落后于当前桌面端（v${desktopAppVersion}），请点击「重启本地服务端」使更新立即生效（客户端保持打开，进行中任务将自动续跑）。`
              : repoNeedsRebuild
                ? `检测到仓库源码有未构建改动${
                    healthz?.pendingMigrationsCount
                      ? `（含待执行迁移 ${healthz.pendingMigrationsCount} 项）`
                      : ""
                  }，仅重启无法生效，请先执行构建（或在开发模式下点击「一键构建并重启」）。`
                : `检测到服务端代码或数据库迁移尚未加载最新构建${
                    healthz?.pendingMigrationsCount
                      ? `（待执行迁移 ${healthz.pendingMigrationsCount} 项）`
                      : ""
                  }，重启服务端即可生效，客户端保持在线且进行中任务会自动续跑。`}
          </div>
        )}
        {clientNeedsRefresh && !serverNeedsRestart && (
          <div
            data-testid="update-client-refresh-banner"
            className="gs-callout-success px-4 py-2 text-[11px] text-[var(--gs-text-secondary)]"
          >
            检测到新版客户端界面构建（Build {healthz?.webBuildId ?? "latest"}），服务端无需重启，点击下方「重启客户端界面」即可刷新加载。
          </div>
        )}

        <SettingsRow
          label="服务端与客户端独立重启"
          hint={
            <span
              data-testid="update-restart-continuity-hint"
              className="text-[11px] gs-text-muted"
            >
              {activeContinuityTasks > 0
                ? `当前有 ${activeContinuityTasks} 项进行中/排队任务：重启服务端后客户端保持打开并自动重连，任务自动续跑；仅刷新客户端界面不影响服务端。`
                : "服务端更新可单独热重启（客户端保持打开并自动重连，进行中任务自动续跑）；仅客户端更新可单独刷新 UI，不触碰服务端。"}
            </span>
          }
          className="flex flex-col sm:flex-row sm:!items-center"
        >
          <div className="flex items-center gap-1 shrink-0">
            {primaryRestartKind === "self_rebuild" && (
              <Button
                variant="primary"
                size="sm"
                leadingIcon="refresh"
                loading={rebuildingServer}
                testId="self-rebuild-restart-button"
                title="一键构建并重启"
                onClick={() => void handleSelfRebuildAndRestart()}
              >
                {rebuildingServer ? "构建中..." : "构建重启"}
              </Button>
            )}
            {primaryRestartKind === "restart_server" && (
              <Button
                variant={serverNeedsRestart ? "primary" : "ghost"}
                size="sm"
                leadingIcon="refresh"
                loading={restartingServer}
                testId="update-restart-server-button"
                title={isLocalDesktopServer ? "重启本地服务端" : "重启服务端"}
                onClick={() => void handleRestartServer("immediate")}
              >
                {restartingServer ? "重启中..." : "重启服务"}
              </Button>
            )}
            {primaryRestartKind === "reload_ui" && (
              <Button
                variant={clientNeedsRefresh ? "primary" : "ghost"}
                size="sm"
                leadingIcon="refresh"
                loading={reloadingClientUi}
                testId="update-reload-client-ui-button"
                title="重启客户端界面"
                onClick={() => void handleReloadClientUi()}
              >
                {reloadingClientUi ? "刷新中..." : "刷新界面"}
              </Button>
            )}
            {restartOverflowItems.length > 0 && (
              <IconActionButton
                {...restartMenu.moreButtonProps}
                icon="more-horizontal"
                size="sm"
                label="更多重启方式"
                testId="update-restart-more-button"
              />
            )}
            {restartMenu.menu}
          </div>
        </SettingsRow>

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
            {checkOutcome.mobilePlan?.action === "native_apk_required" && (
              <div
                data-testid="update-native-apk-required-banner"
                className="mt-1.5 rounded-[8px] gs-ring-hairline bg-[var(--warning-soft,var(--gs-warning-soft))] px-2.5 py-1.5 text-[11px] text-[var(--foreground,var(--gs-text))]"
              >
                当前原生壳版本低于最低热更新要求（v
                {checkOutcome.mobilePlan.webBundle?.minNativeVersion ?? "0.5.0"}
                ），界面热更新（L1 OTA）已暂停。请点击上方「立即更新」安装最新 APK，升级后将恢复自动热更新。
              </div>
            )}
            {checkOutcome.desktopUpdate &&
              !checkOutcome.desktopUpdate.installDirWritable && (
                <div className="mt-1 space-y-1 text-[var(--gs-warning)]">
                  <div>
                    {isMacDesktop
                      ? "应用目录不可写（或处于临时隔离路径），请将 GameStudio.app 移至 /Applications 后重试更新。"
                      : "应用安装目录不可写，请以管理员身份运行或从 GitHub Releases 下载最新安装包覆盖安装。"}
                  </div>
                  <a
                    href={buildGithubReleasesUrl(prefs.githubRepo)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block underline hover:text-[var(--gs-text)]"
                  >
                    前往 GitHub 手动下载
                  </a>
                </div>
              )}
          </div>
        )}

        <SettingsRow
          label="更新通道"
          help={UI_HELP_COPY.updateChannel}
        >
          <div className="gs-v3-settings-segmented">
            <QuietTabs
              variant="subtle"
              ariaLabel="更新通道"
              value={prefs.channel}
              onChange={(ch) => {
                const next = saveUpdatePreferences({ ...prefs, channel: ch });
                setPrefs(next);
              }}
              items={[
                {
                  value: "stable",
                  label: "稳定版 (stable)",
                  testId: "update-channel-stable",
                },
                {
                  value: "lan-dev",
                  label: "局域网开发 (lan-dev)",
                  testId: "update-channel-lan-dev",
                },
              ]}
            />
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

        {isMobile && (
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
        )}
      </SettingsSection>

      <SettingsSection
        testId="settings-updates-sources-card"
        title="更新源与版本回滚"
        right={
          <div className="flex items-center gap-2">
            <span
              data-testid="update-prefs-autosave-status"
              aria-live="polite"
              className="text-[11px] gs-text-muted inline-flex items-center gap-1"
            >
              {prefsAutoSaveStatus === "saving" && (
                <>
                  <StudioIcon name="loader" size="xs" spin />
                  <span>保存中…</span>
                </>
              )}
              {prefsAutoSaveStatus === "saved" && (
                <>
                  <StudioIcon name="check" size="xs" />
                  <span>已自动保存</span>
                </>
              )}
              {prefsAutoSaveStatus === "error" && prefsValidationError && (
                <span className="text-[var(--gs-danger)]">输入有误</span>
              )}
            </span>
            <button
              type="button"
              data-testid="update-sources-rollback-toggle"
              aria-expanded={showSourcesAndRollback}
              onClick={() => setSourcesExpanded((prev) => !prev)}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon
                name={showSourcesAndRollback ? "chevron-down" : "chevron-right"}
                size="xs"
              />
              <span>{showSourcesAndRollback ? "收起高级维护" : "展开镜像与回滚"}</span>
            </button>
          </div>
        }
      >
        {!showSourcesAndRollback ? (
          <div className="px-4 py-2.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            自有 HTTPS 镜像、GitHub Releases 仓库同步与历史槽位回滚已收起，点击右上「展开镜像与回滚」按需配置。
          </div>
        ) : (
        <>
        <SettingsRow
          label="自有 HTTPS 镜像地址"
        >
          <input
            type="url"
            aria-label="自有 HTTPS 镜像地址"
            data-testid="update-mirror-url-input"
            value={prefs.mirrorBaseUrl}
            onChange={(e) =>
              scheduleUpdatePrefsSave({
                ...prefsRef.current,
                mirrorBaseUrl: e.target.value,
              })
            }
            onBlur={flushUpdatePrefsSave}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                flushUpdatePrefsSave();
              }
            }}
            placeholder="https://updates.your-domain.com"
            className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono"
          />
        </SettingsRow>

        <SettingsRow
          label="GitHub Releases 仓库"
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
              scheduleUpdatePrefsSave({
                ...prefsRef.current,
                githubRepo: e.target.value,
              })
            }
            onBlur={flushUpdatePrefsSave}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                flushUpdatePrefsSave();
              }
            }}
            placeholder="fujisheng/GameStudio"
            className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono"
          />
        </SettingsRow>

        {prefsValidationError && (
          <div
            data-testid="update-prefs-validation-error"
            className="gs-callout-warning px-4 py-2 text-[11px] text-[var(--gs-warning)]"
          >
            {prefsValidationError}
          </div>
        )}

        {(canManage || isMobile || blacklisted.length > 0) && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 text-xs">
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon="refresh"
                loading={syncingGithub}
                testId="update-sync-github-button"
                onClick={() => void handleSyncFromGithub()}
              >
                {syncingGithub ? "同步中..." : "从 GitHub 同步"}
              </Button>
            )}
            {isMobile && (
              <div className="inline-flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="retry"
                  disabled={rollingBack}
                  testId="update-mobile-rollback-button"
                  onClick={() => void handleMobileRollback()}
                >
                  回滚内置界面包
                </Button>
                <StudioHelpTip
                  title={UI_HELP_COPY.rollbackBuiltinWeb.title}
                  content={UI_HELP_COPY.rollbackBuiltinWeb.body}
                />
              </div>
            )}
            {blacklisted.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  clearBlacklistedUpdateVersions();
                  setBlacklisted([]);
                  onNotice?.("已清空本地异常版本黑名单");
                }}
              >
                清空黑名单 ({blacklisted.length})
              </Button>
            )}
          </div>
        )}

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
                className="min-w-[200px] max-w-full font-mono text-[11px]"
              />
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="retry"
                disabled={rollingBack || !selectedHistoryId}
                testId="update-server-rollback-button"
                onClick={() => void handleServerSlotRollback()}
              >
                回滚槽位
              </Button>
            </SettingsRow>
          )}
        </>
        )}
      </SettingsSection>
    </div>
  );
}
