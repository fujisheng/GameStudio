import { useCallback, useEffect, useState } from "react";
import type {
  CustomPluginPreviewStatusResponse,
  StudioPluginRecord,
} from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { Button } from "../../../components/ui/Button";
import { api, customPluginPreviewSandboxUrl } from "../../api";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";
import { PreviewStartScreen } from "./PreviewStartScreen";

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
  const [started, setStarted] = useState(false);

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
    setStarted(false);
    void loadStatus();
  }, [loadStatus, reloadNonce]);

  if (loadingStatus && !status) {
    return (
      <div className="flex h-full w-full items-center justify-center gap-2 text-xs gs-text-muted">
        <StudioIcon name="loader" size="sm" spin />
        <span>正在检测 {record.manifest.name}…</span>
      </div>
    );
  }

  if (status?.available) {
    return (
      <div
        style={bezelStyle}
        className={`gs-preview-bezel flex flex-col overflow-hidden ${
          isFullscreen ? "rounded-none border-0" : "rounded-xl"
        } ${bezelSizeClass}`}
      >
        <div className="relative flex-1 min-h-0 w-full">
          {!started ? (
            <PreviewStartScreen
              modeLabel={record.manifest.name}
              startButtonTestId="preview-start-btn"
              onStart={() => {
                setIframeLoaded(false);
                setStarted(true);
              }}
            />
          ) : (
            <>
              {!iframeLoaded && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-xs text-[var(--gs-terminal-muted)]">
                  <StudioIcon name="loader" size="sm" spin />
                  <span>正在加载预览…</span>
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
            </>
          )}
        </div>
      </div>
    );
  }

  const subdirs =
    status?.searchedSubdirs ?? record.manifest.previewSubdirs ?? [];

  return (
    <div
      data-testid="custom-plugin-preview-empty"
      className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-sm w-full rounded-2xl p-6 text-left space-y-3.5"
    >
      <div className="flex items-center gap-2.5">
        <span className="gs-empty-medallion h-9 w-9 shrink-0">
          <StudioIcon name="blocks" size="md" tone="muted" />
        </span>
        <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))] truncate">
          {record.manifest.name} · 未发现构建
        </h2>
      </div>
      {subdirs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {subdirs.map((sub) => (
            <span
              key={sub}
              className="rounded bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-0.5 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
            >
              {sub}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 pt-0.5">
        <Button variant="primary" size="md" leadingIcon="refresh" onClick={() => void loadStatus()}>
          重新扫描
        </Button>
        <Button variant="ghost" size="md" onClick={onBackToChat}>
          返回
        </Button>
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
