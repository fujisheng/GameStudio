import { useCallback, useEffect, useState } from "react";
import type {
  CustomPluginPreviewStatusResponse,
  StudioPluginRecord,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { api, customPluginPreviewSandboxUrl } from "../../api";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";

function CustomGamePreviewStage({
  record,
  project,
  bezelSizeClass,
  bezelStyle,
  reloadNonce,
  onBackToChat,
  onCanPreviewChange,
  isFullscreen = false,
}: GamePreviewStageProps & { record: StudioPluginRecord }) {
  const [status, setStatus] = useState<CustomPluginPreviewStatusResponse | null>(
    null,
  );
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  const pluginId = record.manifest.id;
  const sandboxUrl = customPluginPreviewSandboxUrl(
    project.id,
    pluginId,
    reloadNonce > 0 ? reloadNonce : undefined,
  );

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await api.getCustomPluginPreviewStatus(project.id, pluginId);
      if (res && typeof res === "object" && "available" in res) {
        setStatus(res);
        const ready = Boolean(res.pluginEnabled && res.available);
        onCanPreviewChange?.(
          ready,
          ready ? customPluginPreviewSandboxUrl(project.id, pluginId) : null,
        );
      }
    } catch {
      onCanPreviewChange?.(false, null);
    } finally {
      setLoadingStatus(false);
    }
  }, [project.id, pluginId, onCanPreviewChange]);

  useEffect(() => {
    setIframeLoaded(false);
    void loadStatus();
  }, [loadStatus, reloadNonce]);

  if (loadingStatus && !status) {
    return (
      <div className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3">
        <StudioIcon name="loader" size="lg" spin tone="muted" />
        <p className="text-xs gs-text-muted">
          正在检测插件「{record.manifest.name}」导出构建…
        </p>
      </div>
    );
  }

  if (status?.available) {
    return (
      <div
        style={bezelStyle}
        className={`gs-preview-bezel flex flex-col overflow-hidden ${
          isFullscreen ? "rounded-none border-0 shadow-none" : "rounded-2xl"
        } ${bezelSizeClass}`}
      >
        {!isFullscreen && (
        <div className="gs-terminal-header flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 text-[10.5px]">
          <div className="flex items-center gap-2 min-w-0">
            <StudioIcon
              name="blocks"
              size="xs"
              className="text-[var(--gs-terminal-muted)]"
            />
            <span className="font-mono text-[var(--gs-terminal-text)] truncate">
              {record.manifest.name} · {status.entryFile ?? "index.html"}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[var(--gs-terminal-muted)]">
            <StudioIcon name="shield-check" size="xs" />
            <span>Plugin Sandbox</span>
          </span>
        </div>
        )}
        <div className="relative flex-1 min-h-0 w-full">
          {!iframeLoaded && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-[var(--gs-terminal-muted)]">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在加载插件预览画布…</span>
            </div>
          )}
          <iframe
            key={`${project.id}:${pluginId}:${reloadNonce}`}
            title={`${record.manifest.name}: ${project.name}`}
            data-testid="custom-plugin-preview-iframe"
            src={sandboxUrl}
            sandbox="allow-scripts allow-pointer-lock"
            allow="fullscreen; pointer-lock"
            onLoad={() => setIframeLoaded(true)}
            className="block h-full w-full border-0 bg-transparent"
          />
        </div>
      </div>
    );
  }

  const subdirs =
    status?.searchedSubdirs ?? record.manifest.previewSubdirs ?? [];

  return (
    <div
      data-testid="custom-plugin-preview-empty"
      className="gs-wiki-paper max-w-md w-full rounded-2xl p-6 text-left space-y-4"
    >
      <div className="flex items-start gap-3">
        <span className="gs-empty-medallion h-11 w-11 shrink-0">
          <StudioIcon name="blocks" size="lg" />
        </span>
        <div className="space-y-1 min-w-0">
          <h2 className="text-[14.5px] font-semibold text-[var(--gs-text)]">
            {record.manifest.name} · 暂未发现可预览构建
          </h2>
          <p className="text-xs gs-text-muted leading-relaxed">
            请将 {project.engineType.toUpperCase()} 导出的 Web / HTML5 构建产物放置到以下任一子目录中：
          </p>
        </div>
      </div>
      {subdirs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {subdirs.map((sub) => (
            <span
              key={sub}
              className="gs-badge gs-badge-neutral font-mono text-[11px] px-2 py-0.5"
            >
              {sub}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
        >
          <StudioIcon name="refresh" size="xs" />
          <span>重新扫描</span>
        </button>
        <button
          type="button"
          onClick={onBackToChat}
          className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
        >
          <StudioIcon name="message" size="xs" />
          <span>返回对话</span>
        </button>
      </div>
    </div>
  );
}

/** 根据插件 Store 注册的元数据动态生成对应游戏引擎预览适配器 */
export function createCustomGamePreviewPlugin(
  record: StudioPluginRecord,
): GamePreviewPlugin {
  return {
    id: record.manifest.id,
    name: record.manifest.name,
    description: record.manifest.description,
    engineTypes: record.manifest.engineTypes,
    priority: record.manifest.priority,
    match: (project) =>
      record.manifest.engineTypes.includes(project.engineType),
    renderStage: (props) => (
      <CustomGamePreviewStage {...props} record={record} />
    ),
  };
}
