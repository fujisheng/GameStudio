import { useCallback, useEffect, useState } from "react";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type RelayPublicConfig,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { StatusDot } from "../ui/StatusDot";

export function ConnectorsRightDockPane() {
  const {
    studioPlugins,
    refreshStudioPlugins,
    runtimeStatus,
    wsStatus,
    connectionChannel,
    lanDiscoveryStatus,
    refreshLanDiscoveryStatus,
    projects,
    selectedProjectId,
    openSettings,
  } = useStudio();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [relayConfig, setRelayConfig] = useState<RelayPublicConfig | null>(null);
  const [unityStatus, setUnityStatus] = useState<UnityPreviewStatusResponse | null>(
    null,
  );

  const activeProject =
    selectedProjectId !== "all"
      ? (projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null)
      : (projects[0] ?? null);
  const isUnityProject = activeProject?.engineType === "unity";

  const loadStatuses = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const tasks: Array<Promise<unknown>> = [];
        if (typeof refreshStudioPlugins === "function") {
          tasks.push(refreshStudioPlugins());
        }
        if (typeof refreshLanDiscoveryStatus === "function") {
          tasks.push(refreshLanDiscoveryStatus());
        }
        if (typeof api.getRelayConfig === "function") {
          tasks.push(
            api.getRelayConfig().then((res) => {
              setRelayConfig(res?.config ?? null);
            }),
          );
        }
        if (
          isUnityProject &&
          activeProject?.id &&
          typeof api.getUnityPreviewStatus === "function"
        ) {
          tasks.push(
            api.getUnityPreviewStatus(activeProject.id).then((res) => {
              setUnityStatus(res ?? null);
            }),
          );
        } else {
          setUnityStatus(null);
        }
        const results = await Promise.allSettled(tasks);
        const rejected = results.find((r) => r.status === "rejected") as
          | PromiseRejectedResult
          | undefined;
        if (rejected) {
          setError(
            rejected.reason instanceof Error
              ? rejected.reason.message
              : "读取连接器状态失败",
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "读取连接器状态失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      activeProject?.id,
      isUnityProject,
      refreshLanDiscoveryStatus,
      refreshStudioPlugins,
    ],
  );

  useEffect(() => {
    void loadStatuses(false);
  }, [loadStatuses]);

  const providers = runtimeStatus?.providers ?? [];
  const agents = runtimeStatus?.agents ?? [];
  const unityPlugin = studioPlugins.find(
    (p) => p.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID,
  );
  const channelLabel =
    connectionChannel === "lan_direct"
      ? "局域网直连"
      : connectionChannel === "relay"
        ? "远程中继"
        : "本地连接";

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesQuery = (...fields: Array<string | null | undefined>) =>
    !normalizedQuery ||
    fields.some((f) => typeof f === "string" && f.toLowerCase().includes(normalizedQuery));

  const filteredPlugins = studioPlugins.filter((plugin) =>
    matchesQuery(
      plugin.manifest.name,
      plugin.manifest.id,
      plugin.manifest.contributes?.mcpServerName,
    ),
  );
  const filteredProviders = providers.filter((p) =>
    matchesQuery(p.displayName, p.id, p.version),
  );
  const filteredAgents = agents.filter((a) => matchesQuery(a.name, a.id));
  const showUnitySection = matchesQuery("unity", "webgl", "编辑器", "桥接", activeProject?.name);
  const showNetworkSection = matchesQuery("局域网", "中继", "lan", "relay", "websocket", channelLabel);

  const wsBadge =
    wsStatus === "connected"
      ? { label: "在线", tone: "success" as const, cls: "gs-badge gs-badge-neutral" }
      : wsStatus === "connecting"
        ? { label: "重连中", tone: "warning" as const, cls: "gs-badge gs-badge-warning" }
        : { label: "离线", tone: "danger" as const, cls: "gs-badge gs-badge-danger" };

  return (
    <div
      data-testid="right-dock-connectors-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <StudioIcon name="link" size="sm" tone="muted" />
          <span className="text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] truncate">
            连接器
          </span>
          <span className={`${wsBadge.cls} px-1.5 py-0 text-[10px]`}>
            {wsBadge.label}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="connectors-refresh-btn"
            disabled={refreshing}
            aria-label="刷新连接器状态"
            title="刷新连接器状态"
            onClick={() => void loadStatuses(true)}
            className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-50"
          >
            <StudioIcon name="refresh" size="xs" spin={refreshing} />
          </button>
          <button
            type="button"
            data-testid="connectors-open-settings-btn"
            onClick={() => openSettings("plugins", "plugin-store")}
            className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium"
          >
            <StudioIcon name="settings" size="xs" />
            <span>管理</span>
          </button>
        </div>
      </div>

      <div className="shrink-0 px-3.5 pb-2">
        <div className="flex h-8 items-center gap-2 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5">
          <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
          <input
            type="text"
            data-testid="connectors-search-input"
            value={searchQuery}
            onChange={(ev) => setSearchQuery(ev.target.value)}
            placeholder="搜索连接器、MCP 服务或 CLI…"
            aria-label="搜索连接器"
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--gs-text-strong)] placeholder:text-[var(--gs-text-muted)] outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => setSearchQuery("")}
              className="gs-icon-btn rounded p-0.5 text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden gs-scroll-pane gs-scroll-feather p-3.5 pt-1 space-y-3.5 text-xs">
        {error && (
          <div
            data-testid="connectors-error"
            role="alert"
            className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px]"
          >
            <span className="min-w-0 break-words">{error}</span>
            <button
              type="button"
              onClick={() => void loadStatuses(true)}
              className="gs-btn-ghost shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
            >
              重试
            </button>
          </div>
        )}

        {loading && !refreshing && studioPlugins.length === 0 && !runtimeStatus ? (
          <div
            data-testid="connectors-loading"
            className="flex items-center justify-center gap-2 py-12 text-xs gs-text-muted"
          >
            <StudioIcon name="loader" size="sm" spin />
            <span>正在检查连接器状态…</span>
          </div>
        ) : (
          <>
            {/* 1. Plugins & MCP servers */}
            <section
              data-testid="connectors-section-plugins"
              className="rounded-xl bg-[var(--gs-surface-subtle)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="gs-section-label">插件与 MCP 服务</h4>
                <button
                  type="button"
                  onClick={() => openSettings("plugins", "plugin-store")}
                  className="text-[10.5px] gs-text-muted hover:text-[var(--gs-text)]"
                >
                  插件商店
                </button>
              </div>
              {filteredPlugins.length === 0 ? (
                <p
                  data-testid="connectors-empty-plugins"
                  className="text-[11px] gs-text-muted"
                >
                  {normalizedQuery ? "未匹配到相关插件或 MCP 服务。" : "暂无已发现的插件或 MCP 服务。"}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {filteredPlugins.map((plugin) => {
                    const active = plugin.installed && plugin.enabled;
                    const mcpName = plugin.manifest.contributes?.mcpServerName;
                    return (
                      <div
                        key={plugin.manifest.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface)] px-2.5 py-1.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <StatusDot
                            tone={active ? "success" : plugin.installed ? "neutral" : "warning"}
                            size={6}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-[var(--gs-text)]">
                              {plugin.manifest.name}
                            </div>
                            {mcpName && (
                              <div className="truncate font-mono text-[10px] gs-text-muted">
                                MCP: {mcpName}
                              </div>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 px-1.5 py-0 text-[10px] ${
                            active
                              ? "gs-badge gs-badge-neutral"
                              : plugin.installed
                                ? "gs-badge gs-badge-neutral"
                                : "gs-badge gs-badge-warning"
                          }`}
                        >
                          {active
                            ? "已启用"
                            : plugin.installed
                              ? "已禁用"
                              : "未安装"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 2. ACP CLI Providers & Agents */}
            <section
              data-testid="connectors-section-acp"
              className="rounded-xl bg-[var(--gs-surface-subtle)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="gs-section-label">ACP CLI 提供商与代理</h4>
                <button
                  type="button"
                  onClick={() => openSettings("models")}
                  className="text-[10.5px] gs-text-muted hover:text-[var(--gs-text)]"
                >
                  模型设置
                </button>
              </div>
              {filteredProviders.length === 0 && filteredAgents.length === 0 ? (
                <p
                  data-testid="connectors-empty-acp"
                  className="text-[11px] gs-text-muted"
                >
                  {normalizedQuery ? "未匹配到相关 ACP CLI 或代理。" : "尚未探测到可用的 ACP CLI 或代理。"}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {filteredProviders.map((provider) => (
                    <div
                      key={provider.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface)] px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <StatusDot tone={provider.available ? "success" : "neutral"} size={6} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-[var(--gs-text)]">
                            {provider.displayName}
                          </div>
                          <div className="truncate font-mono text-[10px] gs-text-muted">
                            {provider.id}
                            {provider.version ? ` · v${provider.version}` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                        {provider.available ? "可用" : "不可用"}
                      </span>
                    </div>
                  ))}
                  {filteredProviders.length === 0 &&
                    filteredAgents.map((agent) => (
                      <div
                        key={agent.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface)] px-2.5 py-1.5"
                      >
                        <div className="min-w-0 flex-1 truncate font-medium text-[var(--gs-text)]">
                          {agent.name}
                        </div>
                        <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                          {agent.default ? "默认" : "已注册"}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* 3. Unity Bridge */}
            {showUnitySection && (
            <section
              data-testid="connectors-section-unity"
              className="rounded-xl bg-[var(--gs-surface-subtle)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="gs-section-label">Unity 桥接</h4>
                {unityPlugin && (
                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                    {unityPlugin.installed && unityPlugin.enabled
                      ? "插件已启用"
                      : "未启用"}
                  </span>
                )}
              </div>
              {unityStatus?.inspection ? (
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">当前项目</span>
                    <span className="truncate font-medium text-[var(--gs-text)]">
                      {activeProject?.name ?? unityStatus.projectId}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">WebGL 构建</span>
                    <span
                      className={
                        unityStatus.inspection.webglBuildReady
                          ? "gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]"
                          : "gs-badge gs-badge-warning px-1.5 py-0 text-[10px]"
                      }
                    >
                      {unityStatus.inspection.webglBuildReady
                        ? "已就绪"
                        : "待构建"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">Unity Editor</span>
                    <span className="font-mono text-[10.5px] text-[var(--gs-text)]">
                      {unityStatus.inspection.discoveredEditors?.length ?? 0} 个
                    </span>
                  </div>
                </div>
              ) : (
                <p
                  data-testid="connectors-empty-unity"
                  className="text-[11px] gs-text-muted"
                >
                  {isUnityProject
                    ? "暂无 Unity 桥接状态数据。"
                    : "当前选中的项目不是 Unity 工程，切换至 Unity 项目后显示编辑器与构建桥接状态。"}
                </p>
              )}
            </section>
            )}

            {/* 4. LAN & Relay */}
            {showNetworkSection && (
            <section
              data-testid="connectors-section-network"
              className="rounded-xl bg-[var(--gs-surface-subtle)] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="gs-section-label">局域网与远程中继</h4>
                <button
                  type="button"
                  onClick={() => openSettings("network")}
                  className="text-[10.5px] gs-text-muted hover:text-[var(--gs-text)]"
                >
                  网络设置
                </button>
              </div>
              {!lanDiscoveryStatus && !relayConfig && wsStatus === "disconnected" ? (
                <p
                  data-testid="connectors-empty-network"
                  className="text-[11px] gs-text-muted"
                >
                  暂无局域网或中继连接信息。
                </p>
              ) : (
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">当前通道</span>
                    <span className="font-medium text-[var(--gs-text)]">
                      {channelLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="gs-text-muted">WebSocket</span>
                    <span className={`${wsBadge.cls} px-1.5 py-0 text-[10px]`}>
                      {wsBadge.label}
                    </span>
                  </div>
                  {lanDiscoveryStatus && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="gs-text-muted">LAN 发现</span>
                      <span className="font-mono text-[10.5px] text-[var(--gs-text)]">
                        {lanDiscoveryStatus.udpPort
                          ? `UDP ${lanDiscoveryStatus.udpPort}${lanDiscoveryStatus.mdnsActive ? " · mDNS" : ""}`
                          : lanDiscoveryStatus.mdnsActive
                            ? "mDNS"
                            : "已关闭"}
                      </span>
                    </div>
                  )}
                  {relayConfig && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="gs-text-muted">远程中继</span>
                      <span
                        className={`px-1.5 py-0 text-[10px] ${
                          relayConfig.status.state === "connected"
                            ? "gs-badge gs-badge-neutral"
                            : relayConfig.enabled
                              ? "gs-badge gs-badge-warning"
                              : "gs-badge gs-badge-neutral"
                        }`}
                      >
                        {relayConfig.status.state === "connected"
                          ? "已连接"
                          : relayConfig.enabled
                            ? relayConfig.status.state
                            : "未启用"}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
