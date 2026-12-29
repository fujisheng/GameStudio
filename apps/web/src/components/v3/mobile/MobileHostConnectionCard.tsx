import { useCallback, useEffect, useState } from "react";
import { parseRelayPairingString } from "@gamestudio/protocol";
import {
  activateLanDirectChannel,
  discoverLanServers,
  getActiveConnectionChannel,
  getSavedLanProfile,
  getSavedRelayBackup,
  saveRelayBackup,
  type ConnectionChannel,
  type DiscoveredLanServer,
  type LanDiscoveryDiagnostics,
} from "../../../lib/lan-discovery";
import {
  getRelayConnectionMeta,
  getServerBaseUrl,
  setRelayConnectionConfig,
} from "../../../lib/runtime";
import { useOptionalStudioConnection } from "../../../lib/stores/contexts";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { StatusDot } from "../../ui/StatusDot";
import { QrPairingScanner } from "../pairing/QrPairingScanner";

export interface MobileHostConnectionCardProps {
  connectionLabel: string;
  serverVersion?: string | null;
  wsStatus?: WsConnectionStatus;
  connectionChannel?: ConnectionChannel;
  onOpenNetworkSettings: () => void;
  onRefreshAll?: () => void;
}

function resolveDisplayHostName(
  channel: ConnectionChannel,
  wsStatus: WsConnectionStatus,
): {
  hostName: string;
  endpoint: string;
} {
  const relayMeta = getRelayConnectionMeta();
  const savedLan = getSavedLanProfile();
  const baseUrl = getServerBaseUrl();

  if (channel === "relay" && relayMeta) {
    return {
      hostName: relayMeta.nodeName || relayMeta.nodeId || "中转主机",
      endpoint: relayMeta.relayUrl,
    };
  }
  if (savedLan?.serverName) {
    return {
      hostName: savedLan.serverName,
      endpoint: savedLan.url || baseUrl,
    };
  }
  try {
    const parsed = new URL(baseUrl);
    return {
      hostName: parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost"
        ? "本机工作台"
        : parsed.hostname,
      endpoint: baseUrl,
    };
  } catch {
    if (wsStatus !== "disconnected" && typeof window !== "undefined" && window.location?.host) {
      return {
        hostName: "GameStudio 主机",
        endpoint: window.location.host,
      };
    }
    return {
      hostName: "GameStudio 主机",
      endpoint: baseUrl || "未连接",
    };
  }
}

/**
 * Top-level Host Connection Health card for Tab 4 `我`.
 * Exposes live channel/status/version plus 1-tap `扫码配对`, `局域网发现`,
 * and `切换中转` without requiring the user to sign out.
 */
export function MobileHostConnectionCard({
  connectionLabel,
  serverVersion = null,
  wsStatus: wsStatusProp,
  connectionChannel: channelProp,
  onOpenNetworkSettings,
  onRefreshAll,
}: MobileHostConnectionCardProps) {
  const connection = useOptionalStudioConnection();
  const wsStatus = wsStatusProp ?? connection?.wsStatus ?? (
    connectionLabel.includes("断开")
      ? "disconnected"
      : connectionLabel.includes("重连")
        ? "connecting"
        : "connected"
  );
  const channel: ConnectionChannel =
    channelProp ??
    connection?.connectionChannel ??
    getActiveConnectionChannel();

  const [qrOpen, setQrOpen] = useState(false);
  const [pairingInput, setPairingInput] = useState("");
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [lanOpen, setLanOpen] = useState(false);
  const [lanScanning, setLanScanning] = useState(false);
  const [lanServers, setLanServers] = useState<DiscoveredLanServer[]>([]);
  const [lanDiagnostics, setLanDiagnostics] = useState<LanDiscoveryDiagnostics | null>(null);
  const [lanError, setLanError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const { hostName, endpoint } = resolveDisplayHostName(channel, wsStatus);
  const versionText = serverVersion
    ? `v${serverVersion.replace(/^v/, "")}`
    : connection?.healthz?.serverVersion
      ? `v${connection.healthz.serverVersion.replace(/^v/, "")}`
      : null;

  const isRelay = channel === "relay";
  const channelText = isRelay ? "中转连接" : "内网直连";
  const isUnreachable =
    wsStatus === "disconnected" ||
    endpoint === "未连接" ||
    connectionLabel.includes("未连接");
  const dotTone = isUnreachable
    ? "danger"
    : wsStatus === "connecting" || isRelay
      ? "warning"
      : "success";

  const runLanScan = useCallback(async () => {
    setLanScanning(true);
    setLanError(null);
    try {
      const result = await discoverLanServers({ timeoutMs: 1800 });
      setLanServers(result.servers);
      setLanDiagnostics(result.diagnostics);
      if (result.servers.length > 0 && typeof result.servers[0]?.latencyMs === "number") {
        setLatencyMs(result.servers[0].latencyMs);
      }
    } catch (err) {
      setLanError(err instanceof Error ? err.message : "局域网扫描失败，请重试");
    } finally {
      setLanScanning(false);
    }
  }, []);

  useEffect(() => {
    if (!lanOpen) return;
    void runLanScan();
  }, [lanOpen, runLanScan]);

  const handleApplyPairing = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setPairingError("请输入或扫描有效的配对串");
      return;
    }
    const parsed = parseRelayPairingString(trimmed);
    if (!parsed.ok) {
      setPairingError(parsed.message);
      return;
    }
    setRelayConnectionConfig({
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
    setPairingError(null);
    setPairingInput("");
    setQrOpen(false);
    setStatusNote(`已配对 ${parsed.bundle.nodeName || parsed.bundle.nodeId}`);
    if (connection?.switchConnectionChannel) {
      void connection.switchConnectionChannel("relay");
    } else {
      onRefreshAll?.();
    }
  };

  const handleSelectLanServer = (srv: DiscoveredLanServer) => {
    activateLanDirectChannel(srv.reachableUrl, {
      instanceId: srv.instanceId,
      serverName: srv.serverName,
      url: srv.reachableUrl,
      lanUrls: srv.lanUrls,
    });
    setLatencyMs(srv.latencyMs);
    setLanOpen(false);
    setStatusNote(`已切换至 ${srv.serverName}（${srv.latencyMs}ms）`);
    if (connection?.switchConnectionChannel) {
      void connection.switchConnectionChannel("lan");
    } else {
      onRefreshAll?.();
    }
  };

  const handleToggleRelay = () => {
    setStatusNote(null);
    if (isRelay) {
      if (connection?.switchConnectionChannel) {
        void connection.switchConnectionChannel("lan").then((res) => {
          setStatusNote(
            res.channel === "lan_direct"
              ? "已切换回内网直连"
              : "内网暂不可达，已保持中转连接",
          );
        });
      } else {
        onOpenNetworkSettings();
      }
      return;
    }
    if (getSavedRelayBackup() && connection?.switchConnectionChannel) {
      void connection.switchConnectionChannel("relay").then((res) => {
        setStatusNote(res.channel === "relay" ? "已切换至中转连接" : "未找到可用中转配置");
      });
      return;
    }
    onOpenNetworkSettings();
  };

  return (
    <section
      data-testid="mobile-host-health-card"
      aria-label="主机连接状态"
      className="overflow-hidden gs-mob-elevated-card"
    >
      <div className="flex min-w-0 items-center justify-between gap-3 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <StatusDot
            tone={dotTone}
            size={8}
            testId="mobile-host-health-dot"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                {hostName}
              </span>
              {versionText ? (
                <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                  {versionText}
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
              <span>{channelText}</span>
              {latencyMs !== null ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{latencyMs}ms</span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span className="truncate font-mono text-[11px]">{endpoint}</span>
            </div>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-[15px] ${
            isUnreachable
              ? "bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--destructive,var(--gs-danger))]"
              : isRelay || wsStatus === "connecting"
                ? "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--warning,var(--gs-warning))]"
                : "bg-[var(--success-soft,var(--gs-success-soft))] text-[var(--success,var(--gs-success))]"
          }`}
        >
          {isUnreachable ? "离线" : wsStatus === "connecting" ? "重连" : isRelay ? "中转" : "在线"}
        </span>
      </div>

      {statusNote ? (
        <div
          data-testid="mobile-host-status-note"
          role="status"
          className="border-t border-[var(--border,var(--gs-border))] px-3.5 py-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          {statusNote}
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-1.5 px-3 pb-3 pt-1">
        <button
          type="button"
          data-testid="mobile-host-qr-pair-btn"
          onClick={() => {
            setPairingError(null);
            setQrOpen(true);
          }}
          className="flex min-h-[42px] items-center justify-center gap-1 rounded-[10px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <StudioIcon name="qr-code" size="xs" tone="muted" />
          <span className="truncate">扫码配对</span>
        </button>

        <button
          type="button"
          data-testid="mobile-host-lan-discover-btn"
          onClick={() => setLanOpen(true)}
          className="flex min-h-[42px] items-center justify-center gap-1 rounded-[10px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <StudioIcon name="radio" size="xs" tone="muted" />
          <span className="truncate">局域网发现</span>
        </button>

        <button
          type="button"
          data-testid="mobile-host-relay-toggle-btn"
          onClick={handleToggleRelay}
          className="flex min-h-[42px] items-center justify-center gap-1 rounded-[10px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
        >
          <StudioIcon name="globe" size="xs" tone="muted" />
          <span className="truncate">切换中转</span>
        </button>
      </div>

      {/* QR Pairing Modal (reuses LoginView's QrPairingScanner without logging out) */}
      <Dialog
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title="扫码配对主机"
        description="扫描或导入桌面端生成的配对二维码，无需退出当前登录。"
        size="sm"
        testId="mobile-qr-pairing-dialog"
      >
        <div className="space-y-3">
          <QrPairingScanner
            onDecodedPairingString={(raw) => handleApplyPairing(raw)}
          />
          <div className="space-y-1.5 pt-1">
            <label
              htmlFor="mobile-host-pairing-input"
              className="block text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              或粘贴配对配置串
            </label>
            <div className="flex items-center gap-2">
              <input
                id="mobile-host-pairing-input"
                type="text"
                data-testid="mobile-host-pairing-input"
                value={pairingInput}
                onChange={(ev) => {
                  setPairingInput(ev.target.value);
                  setPairingError(null);
                }}
                placeholder="gsrelay://pair?..."
                className="gs-input min-h-[44px] min-w-0 flex-1 rounded-lg px-3 font-mono text-[16px]"
              />
              <Button
                variant="primary"
                size="lg"
                className="min-h-[44px] shrink-0"
                testId="mobile-host-pairing-apply-btn"
                onClick={() => handleApplyPairing(pairingInput)}
              >
                应用
              </Button>
            </div>
          </div>
          {pairingError ? (
            <div
              role="alert"
              className="gs-callout gs-callout-danger rounded-lg px-3 py-2 text-[12px]"
            >
              {pairingError}
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* LAN Discovery Sheet */}
      <Dialog
        open={lanOpen}
        onClose={() => setLanOpen(false)}
        title="局域网发现主机"
        description="自动发现同一 Wi-Fi 下的 GameStudio 桌面服务并一键切换。"
        size="sm"
        testId="mobile-lan-discovery-dialog"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="lg"
              className="min-h-[44px]"
              leadingIcon="refresh"
              loading={lanScanning}
              testId="mobile-lan-rescan-btn"
              onClick={() => void runLanScan()}
            >
              重新扫描
            </Button>
            <Button
              variant="ghost"
              size="lg"
              className="min-h-[44px]"
              onClick={() => {
                setLanOpen(false);
                onOpenNetworkSettings();
              }}
            >
              网络设置
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {lanScanning ? (
            <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在扫描局域网主机…</span>
            </div>
          ) : null}

          {lanError ? (
            <div
              role="alert"
              className="gs-callout gs-callout-danger rounded-lg px-3 py-2 text-[12px]"
            >
              {lanError}
            </div>
          ) : null}

          {!lanScanning && lanServers.length > 0 ? (
            <div className="overflow-hidden rounded-[10px] gs-ring-hairline divide-y divide-[var(--border,var(--gs-border))]">
              {lanServers.map((srv) => (
                <button
                  key={srv.instanceId}
                  type="button"
                  data-testid={`mobile-lan-server-${srv.instanceId}`}
                  onClick={() => handleSelectLanServer(srv)}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                      {srv.serverName}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                      {srv.reachableUrl} · {srv.latencyMs}ms
                    </div>
                  </div>
                  <span className="shrink-0 text-[12px] font-medium text-[var(--brand,var(--gs-accent))]">
                    切换
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {!lanScanning && !lanError && lanServers.length === 0 ? (
            <div className="rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3.5 py-3 text-[12px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-muted))]">
              {lanDiagnostics?.hint ||
                "未发现可用的局域网主机。请确认电脑端与手机处于同一 Wi-Fi 后点击「重新扫描」。"}
            </div>
          ) : null}
        </div>
      </Dialog>
    </section>
  );
}
