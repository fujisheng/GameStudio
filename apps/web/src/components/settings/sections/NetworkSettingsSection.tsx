import { useCallback, useEffect, useRef, useState } from "react";
import {
  encodeRelayPairingString,
  parseRelayPairingString,
  validateRelayUrl,
} from "@gamestudio/protocol";
import {
  api,
  type ClientConnectInfo,
  type RelayPairingCodeResponse,
  type RelayPublicConfig,
} from "../../../lib/api";
import { getSavedRelayBackup, saveRelayBackup } from "../../../lib/lan-discovery";
import {
  clearRelayConnectionConfig,
  getRelayAccessToken,
  getRelayConnectionMeta,
  getServerBaseUrl,
  isCapacitorRuntime,
  setRelayConnectionConfig,
  setServerBaseUrl,
} from "../../../lib/runtime";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveState,
} from "../../../lib/settings-autosave";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { resolveConnectionRuntimeSignal } from "../../../lib/status-signals";
import { useStudio } from "../../../lib/store";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { StatusSignalIndicator } from "../../ui/StatusSignalIndicator";
import { PairingQrCodeCard } from "../../v3/pairing/PairingQrCodeCard";
import { SettingsRow, SettingsSection, SettingsSwitch } from "../SettingsControls";

export function NetworkSettingsSection({
  highlightedAnchor,
  onNotice,
  onError,
}: SettingsSectionComponentProps) {
  const {
    user,
    can,
    setAccountModalOpen,
    setActiveTab,
    connectionChannel,
    connectionSwitching,
    switchConnectionChannel,
    lanDiscoveryStatus,
    refreshLanDiscoveryStatus,
    approveLanPairing,
    rejectLanPairing,
    revokePairedDevice,
  } = useStudio();

  const canManage = can("governance_manage");
  const canManageRef = useRef(canManage);
  canManageRef.current = canManage;
  const mountedRef = useRef(true);

  const [connectAdvancedOpen, setConnectAdvancedOpen] = useState(
    () => isCapacitorRuntime() || Boolean(getRelayAccessToken()),
  );
  const [connectInfo, setConnectInfo] = useState<ClientConnectInfo | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [appServerUrl, setAppServerUrl] = useState(() => getServerBaseUrl());
  const [clientRelayPairingInput, setClientRelayPairingInput] = useState("");
  const [clientRelayMeta, setClientRelayMeta] = useState(() => getRelayConnectionMeta());
  const [clientHasRelayToken, setClientHasRelayToken] = useState(() =>
    Boolean(getRelayAccessToken()),
  );
  const [lanActionBusyId, setLanActionBusyId] = useState<string | null>(null);

  const [relayConfig, setRelayConfig] = useState<RelayPublicConfig | null>(null);
  const [relayEnabled, setRelayEnabled] = useState(false);
  const [relayUrlInput, setRelayUrlInput] = useState("");
  const [relayNodeIdInput, setRelayNodeIdInput] = useState("");
  const [relayNodeNameInput, setRelayNodeNameInput] = useState("");
  const [relaySecretInput, setRelaySecretInput] = useState("");
  const [relayAllowLanInput, setRelayAllowLanInput] = useState(false);
  const [relayAutoSave, setRelayAutoSave] = useState<AutoSaveState>({
    status: "idle",
    error: null,
  });
  const [relayValidationHint, setRelayValidationHint] = useState<string | null>(null);
  const [rotatingRelayToken, setRotatingRelayToken] = useState(false);
  const [reconnectingRelay, setReconnectingRelay] = useState(false);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [pairingResult, setPairingResult] = useState<RelayPairingCodeResponse | null>(null);

  const relayDraftRef = useRef({
    enabled: false,
    relayUrl: "",
    nodeId: "",
    nodeName: "",
    relaySecret: "",
    allowInsecureLan: false,
  });
  const relayConfigRef = useRef<RelayPublicConfig | null>(null);
  const relaySaveTimerRef = useRef<number | null>(null);
  const relaySavedClearTimerRef = useRef<number | null>(null);
  const relaySeqRef = useRef(0);
  const relayPendingRef = useRef(false);
  const relayFailedPayloadRef = useRef<{
    enabled: boolean;
    relayUrl: string;
    nodeId?: string;
    nodeName: string;
    relaySecret?: string;
    allowInsecureLan: boolean;
  } | null>(null);

  const applyRelayConfigToForm = useCallback(
    (cfg: RelayPublicConfig, options?: { preserveSecretInput?: boolean }) => {
      relayConfigRef.current = cfg;
      setRelayConfig(cfg);
      relayDraftRef.current = {
        enabled: cfg.enabled,
        relayUrl: cfg.relayUrl,
        nodeId: cfg.nodeId,
        nodeName: cfg.nodeName,
        relaySecret: options?.preserveSecretInput
          ? relayDraftRef.current.relaySecret
          : "",
        allowInsecureLan: cfg.allowInsecureLan,
      };
      setRelayEnabled(cfg.enabled);
      setRelayUrlInput(cfg.relayUrl);
      setRelayNodeIdInput(cfg.nodeId);
      setRelayNodeNameInput(cfg.nodeName);
      if (!options?.preserveSecretInput) {
        setRelaySecretInput("");
      }
      setRelayAllowLanInput(cfg.allowInsecureLan);
    },
    [],
  );

  const loadRelayConfig = useCallback(async () => {
    try {
      const res = await api.getRelayConfig();
      if (mountedRef.current) {
        applyRelayConfigToForm(res.config);
      }
    } catch {
      // 忽略未支持或无权限时的拉取异常
    }
  }, [applyRelayConfigToForm]);

  useEffect(() => {
    void api
      .getClientConnectInfo()
      .then((res) => {
        if (mountedRef.current) setConnectInfo(res);
      })
      .catch(() => undefined);
    void loadRelayConfig();
    void refreshLanDiscoveryStatus();
  }, [loadRelayConfig, refreshLanDiscoveryStatus]);

  const buildValidRelayPayload = useCallback(
    (draft: typeof relayDraftRef.current) => {
      const trimmedUrl = draft.relayUrl.trim();
      const trimmedSecret = draft.relaySecret.trim();
      const hasExistingSecret = Boolean(relayConfigRef.current?.hasRelaySecret);

      if (trimmedUrl) {
        const urlCheck = validateRelayUrl(trimmedUrl, {
          allowInsecureLan: draft.allowInsecureLan,
        });
        if (!urlCheck.ok) {
          return { ok: false as const, message: urlCheck.message };
        }
      }

      if (draft.enabled) {
        if (!trimmedUrl) {
          return {
            ok: false as const,
            message: "请填写有效的中转地址，填写完整后将自动保存并连接。",
          };
        }
        if (!hasExistingSecret && trimmedSecret.length < 8) {
          return {
            ok: false as const,
            message: "请填写至少 8 位共享密钥，填写完整后将自动保存并连接。",
          };
        }
      }

      if (trimmedSecret.length > 0 && trimmedSecret.length < 8) {
        return {
          ok: false as const,
          message: "共享密钥至少需要 8 位字符。",
        };
      }

      return {
        ok: true as const,
        payload: {
          enabled: draft.enabled,
          relayUrl: trimmedUrl,
          nodeId: draft.nodeId.trim() || undefined,
          nodeName: draft.nodeName.trim(),
          ...(trimmedSecret ? { relaySecret: trimmedSecret } : {}),
          allowInsecureLan: draft.allowInsecureLan,
        },
        committedSecret: draft.relaySecret,
      };
    },
    [],
  );

  const commitRelayPayload = useCallback(
    async (
      payload: {
        enabled: boolean;
        relayUrl: string;
        nodeId?: string;
        nodeName: string;
        relaySecret?: string;
        allowInsecureLan: boolean;
      },
      committedSecret?: string,
    ) => {
      if (!canManageRef.current) return;
      const seq = ++relaySeqRef.current;
      relayPendingRef.current = false;
      if (relaySavedClearTimerRef.current !== null) {
        window.clearTimeout(relaySavedClearTimerRef.current);
        relaySavedClearTimerRef.current = null;
      }
      if (mountedRef.current) {
        setRelayValidationHint(null);
        setRelayAutoSave({ status: "saving", error: null });
      }
      try {
        const res = await api.updateRelayConfig(payload);
        if (seq === relaySeqRef.current) {
          relayFailedPayloadRef.current = null;
          const keepTypingSecret =
            committedSecret !== undefined &&
            relayDraftRef.current.relaySecret !== committedSecret;
          relayConfigRef.current = res.config;
          if (mountedRef.current) {
            setRelayConfig(res.config);
            if (!keepTypingSecret) {
              relayDraftRef.current.relaySecret = "";
              setRelaySecretInput("");
            }
            setPairingResult(null);
            setRelayAutoSave({ status: "saved", error: null });
            relaySavedClearTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === relaySeqRef.current) {
                setRelayAutoSave({ status: "idle", error: null });
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
          const info = await api.getClientConnectInfo().catch(() => null);
          if (info && mountedRef.current) {
            setConnectInfo(info);
          }
        }
      } catch (err) {
        if (seq === relaySeqRef.current) {
          relayFailedPayloadRef.current = payload;
          const msg = err instanceof Error ? err.message : "保存中转配置失败";
          if (mountedRef.current) {
            setRelayAutoSave({ status: "error", error: msg });
          }
        }
      }
    },
    [],
  );

  const updateRelayDraft = useCallback(
    (patch: Partial<typeof relayDraftRef.current>, mode: "immediate" | "debounced") => {
      if (!canManageRef.current) return;
      const next = { ...relayDraftRef.current, ...patch };
      relayDraftRef.current = next;

      if (relaySaveTimerRef.current !== null) {
        window.clearTimeout(relaySaveTimerRef.current);
        relaySaveTimerRef.current = null;
      }

      const check = buildValidRelayPayload(next);
      if (!check.ok) {
        relayPendingRef.current = false;
        setRelayValidationHint(check.message);
        setRelayAutoSave({ status: "idle", error: null });
        return;
      }
      setRelayValidationHint(null);

      if (mode === "immediate") {
        void commitRelayPayload(check.payload, check.committedSecret);
      } else {
        relayPendingRef.current = true;
        relaySaveTimerRef.current = window.setTimeout(() => {
          relaySaveTimerRef.current = null;
          if (relayPendingRef.current) {
            const latestCheck = buildValidRelayPayload(relayDraftRef.current);
            if (latestCheck.ok) {
              void commitRelayPayload(
                latestCheck.payload,
                latestCheck.committedSecret,
              );
            } else {
              relayPendingRef.current = false;
              setRelayValidationHint(latestCheck.message);
            }
          }
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [buildValidRelayPayload, commitRelayPayload],
  );

  const flushRelaySave = useCallback(() => {
    if (relaySaveTimerRef.current !== null) {
      window.clearTimeout(relaySaveTimerRef.current);
      relaySaveTimerRef.current = null;
    }
    if (!relayPendingRef.current) return;
    const check = buildValidRelayPayload(relayDraftRef.current);
    if (check.ok) {
      void commitRelayPayload(check.payload, check.committedSecret);
    } else {
      relayPendingRef.current = false;
      setRelayValidationHint(check.message);
    }
  }, [buildValidRelayPayload, commitRelayPayload]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      if (relaySaveTimerRef.current !== null) {
        window.clearTimeout(relaySaveTimerRef.current);
        relaySaveTimerRef.current = null;
      }
      if (relayPendingRef.current && canManageRef.current) {
        const check = buildValidRelayPayload(relayDraftRef.current);
        if (check.ok) {
          void api.updateRelayConfig(check.payload).catch(() => undefined);
        }
      }
      if (relaySavedClearTimerRef.current !== null) {
        window.clearTimeout(relaySavedClearTimerRef.current);
      }
      mountedRef.current = false;
    };
  }, [buildValidRelayPayload]);

  const handleReconnectRelay = async () => {
    setReconnectingRelay(true);
    onError(null);
    onNotice(null);
    try {
      await api.reconnectRelay();
      await loadRelayConfig();
      onNotice("已触发中转隧道立即重连。");
    } catch (err) {
      onError(err instanceof Error ? err.message : "重连中转隧道失败");
    } finally {
      setReconnectingRelay(false);
    }
  };

  const handleRotateRelayToken = async () => {
    setRotatingRelayToken(true);
    onError(null);
    onNotice(null);
    try {
      const res = await api.rotateRelayClientToken();
      applyRelayConfigToForm(res.config);
      setPairingResult(null);
      onNotice("已轮换中转访问密钥，旧手机端需使用新配对码或密钥重新接入。");
    } catch (err) {
      onError(err instanceof Error ? err.message : "轮换中转访问密钥失败");
    } finally {
      setRotatingRelayToken(false);
    }
  };

  const handleGeneratePairingCode = async () => {
    setGeneratingPairing(true);
    onError(null);
    onNotice(null);
    try {
      const res = await api.createRelayPairingCode();
      setPairingResult(res);
      onNotice("已生成一次性手机配对码（5 分钟内有效，单次使用）。");
    } catch (err) {
      onError(err instanceof Error ? err.message : "生成配对码失败");
    } finally {
      setGeneratingPairing(false);
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedUrl(text);
    setTimeout(() => setCopiedUrl(null), 1500);
  };

  const relayStatusSignal = (() => {
    const st = relayConfig?.status.state ?? "disabled";
    switch (st) {
      case "connected":
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "connected", label: "已连接" });
      case "connecting":
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "connecting", label: "连接中" });
      case "reconnecting":
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "reconnecting", label: "重连中" });
      case "error":
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "error", label: "连接异常" });
      case "disconnected":
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "disconnected", label: "已断开" });
      default:
        return resolveConnectionRuntimeSignal({ kind: "relay", state: "disabled", label: "未启用" });
    }
  })();

  return (
    <>
      {user ? (
        <div
          data-testid="remote-access-credentials-banner"
          className={
            user.mustChangePassword
              ? "gs-callout gs-callout-warning flex flex-wrap items-center justify-between gap-3 rounded-[10px] px-4 py-3 text-xs"
              : "gs-surface-subtle flex flex-wrap items-center justify-between gap-3 rounded-[10px] px-4 py-2.5 text-xs gs-ring-hairline"
          }
        >
          {user.mustChangePassword ? (
            <>
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <StudioIcon
                  name="shield-alert"
                  size="md"
                  tone="warning"
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold gs-status-text-warning">
                    其他设备登录凭据尚未更新
                  </div>
                  <p className="leading-relaxed text-[var(--foreground,var(--gs-text-secondary))]">
                    当前仍在使用初始默认密码{" "}
                    <code className="font-mono font-semibold">gamestudio</code>
                    ，其他设备在局域网或外网中转连接时均可直接使用该密码登录，建议先设置专属用户名与自定义密码。
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                size="md"
                leadingIcon="key"
                testId="remote-access-setup-credentials-button"
                onClick={() => setAccountModalOpen(true)}
              >
                立即设置账号与密码
              </Button>
            </>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2 text-[var(--foreground,var(--gs-text-secondary))]">
                <StudioIcon
                  name="shield-check"
                  size="sm"
                  tone="success"
                  className="shrink-0"
                />
                <span className="truncate">
                  其他设备登录账号：
                  <span className="font-mono font-medium text-[var(--foreground,var(--gs-text))]">
                    @{user.username}
                  </span>{" "}
                  · 已设置自定义密码
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  testId="remote-access-edit-credentials-button"
                  onClick={() => setAccountModalOpen(true)}
                >
                  修改账密
                </Button>
                {can("user_manage") && (
                  <Button
                    variant="ghost"
                    size="sm"
                    testId="remote-access-manage-users-button"
                    onClick={() => setActiveTab("users")}
                  >
                    管理多账号
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}

      <SettingsSection
        id="settings-lan-section"
        testId="lan-discovery-settings-card"
        title="局域网与设备"
        help={UI_HELP_COPY.lanDevices}
        highlighted={highlightedAnchor === "settings-lan-section"}
        right={
          <>
            <span
              data-testid="lan-discovery-badge"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium gs-text-muted"
            >
              <StatusDot
                tone={lanDiscoveryStatus?.udpPort ? "success" : "neutral"}
                size={6}
              />
              <span>
                {lanDiscoveryStatus?.udpPort
                  ? `UDP ${lanDiscoveryStatus.udpPort}${lanDiscoveryStatus.mdnsActive ? " · mDNS" : ""}`
                  : "已就绪"}
              </span>
            </span>
            <IconActionButton
              icon="refresh"
              label="刷新局域网设备状态"
              size="sm"
              onClick={() => void refreshLanDiscoveryStatus()}
            />
          </>
        }
      >
        <SettingsRow
          label="连接通道"
          hint={
            <span
              data-testid="settings-active-connection-channel"
              className="font-medium text-[var(--foreground,var(--gs-text-secondary))]"
            >
              {connectionChannel === "lan_direct"
                ? "局域网直连"
                : connectionChannel === "relay"
                  ? "外网中转"
                  : "本机 / 默认"}
            </span>
          }
        >
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="radio"
            testId="settings-prefer-lan-button"
            disabled={connectionSwitching}
            onClick={() => {
              void switchConnectionChannel("lan").then((res) => {
                setAppServerUrl(getServerBaseUrl());
                setClientRelayMeta(getRelayConnectionMeta());
                setClientHasRelayToken(Boolean(getRelayAccessToken()));
                onNotice(
                  res.channel === "lan_direct"
                    ? `已切换为局域网直连（${res.serverUrl}）`
                    : "当前局域网不可达，保持原通道",
                );
              });
            }}
          >
            优先内网
          </Button>
          {getSavedRelayBackup() && (
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="globe"
              testId="settings-switch-relay-button"
              disabled={connectionSwitching}
              onClick={() => {
                void switchConnectionChannel("relay").then((res) => {
                  setAppServerUrl(getServerBaseUrl());
                  setClientRelayMeta(getRelayConnectionMeta());
                  setClientHasRelayToken(Boolean(getRelayAccessToken()));
                  onNotice(
                    res.channel === "relay"
                      ? "已切换至外网中转"
                      : "未找到外网中转配置",
                  );
                });
              }}
            >
              切换中转
            </Button>
          )}
        </SettingsRow>

        {canManage &&
          lanDiscoveryStatus &&
          (lanDiscoveryStatus.pendingRequests?.length ?? 0) > 0 &&
          lanDiscoveryStatus.pendingRequests.map((req) => (
            <div
              key={req.id}
              data-testid={`settings-pending-pairing-${req.id}`}
              className="gs-callout-warning flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="min-w-0">
                <div className="font-semibold text-[var(--gs-text)] truncate">
                  {req.deviceName}{" "}
                  <span className="font-mono ml-1">[{req.verificationCode}]</span>
                </div>
                <div className="text-[11px] gs-text-muted">
                  {req.devicePlatform.toUpperCase()}
                  {req.deviceModel ? ` · ${req.deviceModel}` : ""}
                  {req.clientIp ? ` · ${req.clientIp}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={lanActionBusyId === req.id}
                  onClick={async () => {
                    setLanActionBusyId(req.id);
                    try {
                      await approveLanPairing(req.id);
                      onNotice(`已授权「${req.deviceName}」`);
                    } catch (err) {
                      onError(err instanceof Error ? err.message : "授权失败");
                    } finally {
                      setLanActionBusyId(null);
                    }
                  }}
                >
                  允许
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={lanActionBusyId === req.id}
                  onClick={async () => {
                    setLanActionBusyId(req.id);
                    try {
                      await rejectLanPairing(req.id);
                      onNotice(`已拒绝「${req.deviceName}」`);
                    } catch (err) {
                      onError(err instanceof Error ? err.message : "拒绝失败");
                    } finally {
                      setLanActionBusyId(null);
                    }
                  }}
                >
                  拒绝
                </Button>
              </div>
            </div>
          ))}

        {canManage &&
          (!lanDiscoveryStatus ||
          (lanDiscoveryStatus.pairedDevices?.length ?? 0) === 0 ? (
            <div className="px-4 py-5 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              暂无已授权移动设备
            </div>
          ) : (
            lanDiscoveryStatus.pairedDevices.map((dev) => (
              <div
                key={dev.id}
                data-testid={`paired-device-row-${dev.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--gs-text)] truncate">
                    {dev.deviceName}
                  </div>
                  <div className="text-[11px] gs-text-muted truncate">
                    {dev.devicePlatform.toUpperCase()}
                    {dev.deviceModel ? ` · ${dev.deviceModel}` : ""}
                    {dev.lastIp ? ` · ${dev.lastIp}` : ""}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon="trash"
                  testId={`revoke-paired-device-${dev.id}`}
                  disabled={lanActionBusyId === dev.id}
                  onClick={async () => {
                    setLanActionBusyId(dev.id);
                    try {
                      await revokePairedDevice(dev.id);
                      onNotice(`已撤销「${dev.deviceName}」授权`);
                    } catch (err) {
                      onError(err instanceof Error ? err.message : "撤销失败");
                    } finally {
                      setLanActionBusyId(null);
                    }
                  }}
                  className="!text-[var(--destructive,var(--gs-danger))] hover:!bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                >
                  撤销
                </Button>
              </div>
            ))
          ))}
      </SettingsSection>

      <div>
        <SettingsSection
          id="settings-relay-section"
          testId="relay-settings-card"
          title="外网中转"
          help={UI_HELP_COPY.externalRelay}
          highlighted={highlightedAnchor === "settings-relay-section"}
          right={
            <>
              {relayAutoSave.status !== "idle" && (
                <span
                  data-testid="relay-autosave-status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 text-[11px] shrink-0"
                >
                  {relayAutoSave.status === "saving" && (
                    <span className="inline-flex items-center gap-1 gs-text-muted">
                      <StudioIcon name="loader" size="xs" spin />
                      <span>保存中…</span>
                    </span>
                  )}
                  {relayAutoSave.status === "saved" && (
                    <span className="inline-flex items-center gap-1 gs-text-muted">
                      <StudioIcon name="check" size="xs" />
                      <span>已自动保存</span>
                    </span>
                  )}
                  {relayAutoSave.status === "error" && (
                    <span className="inline-flex items-center gap-1.5 text-[var(--gs-danger)]">
                      <span>保存失败</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        testId="relay-autosave-retry-button"
                        onClick={() => {
                          if (relayFailedPayloadRef.current) {
                            void commitRelayPayload(relayFailedPayloadRef.current);
                          }
                        }}
                      >
                        重试
                      </Button>
                    </span>
                  )}
                </span>
              )}
              <span
                data-testid="relay-status-badge"
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${relayStatusSignal.textClass}`}
              >
                <StatusSignalIndicator signal={relayStatusSignal} showQuietIcon />
                <span>{relayStatusSignal.label}</span>
                {relayConfig?.status.latencyMs !== null &&
                  relayConfig?.status.latencyMs !== undefined && (
                    <span className="tabular-nums opacity-75">
                      · {relayConfig.status.latencyMs}ms
                    </span>
                  )}
              </span>
              <IconActionButton
                icon="refresh"
                label="刷新中转状态"
                size="sm"
                onClick={() => void loadRelayConfig()}
              />
            </>
          }
        >
          {relayConfig?.status.lastError && (
            <div className="gs-callout-warning px-4 py-2 text-[11px]">
              {relayConfig.status.lastError}
            </div>
          )}

          {relayAutoSave.status === "error" && relayAutoSave.error && (
            <div
              data-testid="relay-autosave-error"
              className="gs-callout-danger px-4 py-2 text-[11px]"
            >
              {relayAutoSave.error}
            </div>
          )}

          {relayValidationHint && (
            <div
              data-testid="relay-inline-validation"
              className="gs-callout-warning px-4 py-2 text-[11px]"
            >
              {relayValidationHint}
            </div>
          )}

          <SettingsRow
            label="启用外网中转"
            hint={
              relayEnabled
                ? undefined
                : "开启后展开自建中转节点、共享密钥与手机配对码配置"
            }
          >
            <SettingsSwitch
              testId="relay-enabled-toggle"
              ariaLabel="启用外网中转"
              checked={relayEnabled}
              disabled={!canManage}
              onChange={(checked) => {
                setRelayEnabled(checked);
                updateRelayDraft({ enabled: checked }, "immediate");
              }}
            />
          </SettingsRow>

          {relayEnabled && (
            <div
              data-testid="relay-config-details"
              className="gs-settings-subgroup"
            >
              <SettingsRow label="中转地址">
                <input
                  id="relay-url-field"
                  type="url"
                  aria-label="中转服务器地址"
                  data-testid="relay-url-input"
                  disabled={!canManage}
                  value={relayUrlInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRelayUrlInput(val);
                    updateRelayDraft({ relayUrl: val }, "debounced");
                  }}
                  onBlur={flushRelaySave}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      flushRelaySave();
                    }
                  }}
                  placeholder="https://relay.your-domain.com"
                  className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono disabled:opacity-60"
                />
              </SettingsRow>

              <SettingsRow label="节点 ID">
                <input
                  id="relay-node-id-field"
                  type="text"
                  aria-label="节点 ID"
                  data-testid="relay-node-id-input"
                  disabled={!canManage}
                  value={relayNodeIdInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRelayNodeIdInput(val);
                    updateRelayDraft({ nodeId: val }, "debounced");
                  }}
                  onBlur={flushRelaySave}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      flushRelaySave();
                    }
                  }}
                  placeholder="mac-mini-home"
                  className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono disabled:opacity-60"
                />
              </SettingsRow>

              <SettingsRow label="节点名称">
                <input
                  id="relay-node-name-field"
                  type="text"
                  aria-label="节点名称"
                  data-testid="relay-node-name-input"
                  disabled={!canManage}
                  value={relayNodeNameInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRelayNodeNameInput(val);
                    updateRelayDraft({ nodeName: val }, "debounced");
                  }}
                  onBlur={flushRelaySave}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      flushRelaySave();
                    }
                  }}
                  placeholder="工作室 Mac mini"
                  className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs disabled:opacity-60"
                />
              </SettingsRow>

              <SettingsRow label="共享密钥" help={UI_HELP_COPY.relayToken}>
                <input
                  id="relay-secret-field"
                  type="password"
                  aria-label="共享密钥"
                  data-testid="relay-secret-input"
                  disabled={!canManage}
                  value={relaySecretInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRelaySecretInput(val);
                    updateRelayDraft({ relaySecret: val }, "debounced");
                  }}
                  onBlur={flushRelaySave}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      flushRelaySave();
                    }
                  }}
                  placeholder={
                    relayConfig?.hasRelaySecret ? "已保存（留空不变）" : "至少 8 位"
                  }
                  className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono disabled:opacity-60"
                />
              </SettingsRow>

              <SettingsRow
                label="局域网允许 HTTP"
                help={UI_HELP_COPY.lanHttp}
              >
                <SettingsSwitch
                  ariaLabel="允许局域网测试中转使用 HTTP"
                  checked={relayAllowLanInput}
                  disabled={!canManage}
                  onChange={(checked) => {
                    setRelayAllowLanInput(checked);
                    updateRelayDraft({ allowInsecureLan: checked }, "immediate");
                  }}
                />
              </SettingsRow>

              {canManage && (
                <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 text-xs">
                  <Button
                    variant="ghost"
                    size="md"
                    leadingIcon="refresh"
                    loading={reconnectingRelay}
                    disabled={reconnectingRelay || !relayConfig?.enabled}
                    testId="relay-reconnect-button"
                    onClick={() => void handleReconnectRelay()}
                  >
                    重连
                  </Button>
                  <Button
                    variant="ghost"
                    size="md"
                    leadingIcon="key"
                    loading={generatingPairing}
                    disabled={
                      generatingPairing ||
                      relayConfig?.status.state !== "connected"
                    }
                    testId="relay-generate-pairing-button"
                    onClick={() => void handleGeneratePairingCode()}
                  >
                    生成配对码
                  </Button>
                </div>
              )}

              {relayConfig?.endpointUrl && (
                <>
                  <SettingsRow label="接入地址">
                    <span
                      title={relayConfig.endpointUrl}
                      className="font-mono text-[11px] gs-text-muted truncate max-w-full sm:max-w-[260px] min-w-0"
                    >
                      {relayConfig.endpointUrl}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      leadingIcon={
                        copiedUrl === relayConfig.endpointUrl ? "check" : "copy"
                      }
                      onClick={() => copyText(relayConfig.endpointUrl!)}
                    >
                      {copiedUrl === relayConfig.endpointUrl ? "已复制" : "复制"}
                    </Button>
                  </SettingsRow>

                  {relayConfig.clientAccessToken && (
                    <SettingsRow label="访问密钥">
                      <span
                        title={relayConfig.clientAccessToken}
                        className="font-mono text-[11px] gs-text-muted truncate max-w-full sm:max-w-[200px] min-w-0"
                      >
                        {relayConfig.clientAccessToken}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon={
                          copiedUrl === relayConfig.clientAccessToken
                            ? "check"
                            : "copy"
                        }
                        onClick={() => copyText(relayConfig.clientAccessToken!)}
                      >
                        {copiedUrl === relayConfig.clientAccessToken
                          ? "已复制"
                          : "复制"}
                      </Button>
                      {canManage && (
                        <Button
                          variant="ghost"
                          size="sm"
                          leadingIcon="retry"
                          disabled={rotatingRelayToken}
                          onClick={() => void handleRotateRelayToken()}
                        >
                          轮换
                        </Button>
                      )}
                    </SettingsRow>
                  )}

                  {pairingResult && (
                    <div
                      data-testid="relay-pairing-result"
                      className="gs-callout-success flex flex-col gap-3 px-4 py-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] gs-text-muted">
                            配对码（5 分钟有效）
                          </div>
                          <div
                            data-testid="relay-pairing-code-value"
                            className="text-base font-bold tracking-widest font-mono"
                          >
                            {pairingResult.code}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            leadingIcon="copy"
                            onClick={() => copyText(pairingResult.code)}
                          >
                            复制码
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            leadingIcon="link"
                            onClick={() => copyText(pairingResult.pairingString)}
                          >
                            复制串
                          </Button>
                        </div>
                      </div>
                      <div className="w-full gs-hairline-t pt-2.5">
                        <PairingQrCodeCard
                          pairingString={pairingResult.pairingString}
                          title="手机扫码配对"
                          subtitle="移动端在登录页「配对」拍照、选图或扫码即可自动填入配置"
                          size={156}
                          onCopy={copyText}
                          testIdPrefix="relay-pairing-qr"
                        />
                      </div>
                    </div>
                  )}

                  {!pairingResult &&
                    relayConfig?.relayUrl &&
                    relayConfig?.nodeId &&
                    relayConfig?.clientAccessToken && (
                      <SettingsRow
                        label="扫码配对"
                        hint="生成本机外网中转配对二维码供手机端扫描"
                      >
                        <PairingQrCodeCard
                          pairingString={encodeRelayPairingString({
                            relayUrl: relayConfig.relayUrl,
                            nodeId: relayConfig.nodeId,
                            relayToken: relayConfig.clientAccessToken,
                            nodeName: relayConfig.nodeName || undefined,
                            allowInsecureLan: relayConfig.allowInsecureLan,
                          })}
                          collapsible
                          defaultExpanded={false}
                          toggleLabel="显示配对二维码"
                          title="当前节点配对二维码"
                          subtitle="使用移动端「配对」扫码或选图识别后，输入登录口令即可接入"
                          size={156}
                          onCopy={copyText}
                          testIdPrefix="relay-config-qr"
                        />
                      </SettingsRow>
                    )}
                </>
              )}
            </div>
          )}
        </SettingsSection>
      </div>

      <SettingsSection
        id="settings-connect-info-section"
        testId="app-connect-info-card"
        title="连接地址"
        highlighted={highlightedAnchor === "settings-connect-info-section"}
        right={
          <button
            type="button"
            data-testid="settings-connect-advanced-toggle"
            aria-expanded={connectAdvancedOpen}
            onClick={() => setConnectAdvancedOpen((prev) => !prev)}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
          >
            <StudioIcon
              name={connectAdvancedOpen ? "chevron-down" : "chevron-right"}
              size="xs"
            />
            <span>{connectAdvancedOpen ? "收起高级接入" : "高级接入"}</span>
          </button>
        }
      >
        {connectInfo &&
          [
            connectInfo.relay?.enabled && connectInfo.relay.endpointUrl
              ? connectInfo.relay.endpointUrl
              : null,
            connectInfo.recommendedMobileUrl,
            ...(connectInfo.lanUrls ?? []).filter(
              (u) => u !== connectInfo.recommendedMobileUrl,
            ),
            connectInfo.localUrl,
          ]
            .filter((u): u is string => Boolean(u))
            .map((url) => (
              <div
                key={url}
                className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <span className="font-mono truncate text-[var(--gs-text-secondary)]">
                  {url}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  leadingIcon={copiedUrl === url ? "check" : "copy"}
                  onClick={() => copyText(url)}
                >
                  {copiedUrl === url ? "已复制" : "复制"}
                </Button>
              </div>
            ))}

        {connectAdvancedOpen && (
          <div className="gs-settings-subgroup">
            <SettingsRow
              label="直连地址"
              hint={
                clientRelayMeta && clientHasRelayToken
                  ? `当前：中转 (${clientRelayMeta.nodeName || clientRelayMeta.nodeId})`
                  : undefined
              }
            >
              <input
                type="url"
                aria-label="自定义局域网直连地址"
                data-testid="settings-app-server-url"
                value={appServerUrl}
                onChange={(e) => setAppServerUrl(e.target.value)}
                placeholder="http://192.168.1.8:3900"
                className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono"
              />
              <Button
                variant="ghost"
                size="lg"
                onClick={() => {
                  clearRelayConnectionConfig();
                  setClientRelayMeta(null);
                  setClientHasRelayToken(false);
                  const saved = setServerBaseUrl(appServerUrl);
                  setAppServerUrl(saved);
                  onNotice(
                    saved
                      ? `已切换直连地址为 ${saved}`
                      : "已恢复默认服务端地址",
                  );
                }}
              >
                应用
              </Button>
            </SettingsRow>

            <SettingsRow
              label="外网配对串"
              help={UI_HELP_COPY.relayPairingString}
            >
              <input
                type="text"
                aria-label="粘贴外网中转配对串"
                data-testid="settings-client-relay-pairing-input"
                value={clientRelayPairingInput}
                onChange={(e) => setClientRelayPairingInput(e.target.value)}
                placeholder="gsrelay://pair?..."
                className="gs-input h-8 w-full sm:w-[220px] max-w-full rounded-[7px] px-2.5 text-base sm:text-xs font-mono"
              />
              <Button
                variant="ghost"
                size="lg"
                onClick={() => {
                  const parsed = parseRelayPairingString(clientRelayPairingInput);
                  if (!parsed.ok) {
                    onError(parsed.message);
                    return;
                  }
                  const applied = setRelayConnectionConfig({
                    relayUrl: parsed.bundle.relayUrl,
                    nodeId: parsed.bundle.nodeId,
                    relayToken: parsed.bundle.relayToken,
                    nodeName: parsed.bundle.nodeName,
                    allowInsecureLan: parsed.bundle.allowInsecureLan,
                  });
                  saveRelayBackup({
                    relayUrl: parsed.bundle.relayUrl,
                    nodeId: parsed.bundle.nodeId,
                    relayToken: parsed.bundle.relayToken,
                    nodeName: parsed.bundle.nodeName,
                    allowInsecureLan: Boolean(parsed.bundle.allowInsecureLan),
                  });
                  setAppServerUrl(applied.endpointUrl);
                  setClientRelayMeta(getRelayConnectionMeta());
                  setClientHasRelayToken(true);
                  setClientRelayPairingInput("");
                  onError(null);
                  onNotice(
                    `已切换至中转节点 ${parsed.bundle.nodeName || parsed.bundle.nodeId}`,
                  );
                }}
              >
                应用
              </Button>
            </SettingsRow>
          </div>
        )}
      </SettingsSection>
    </>
  );
}
