import { useEffect, useState } from "react";
import { WEB_GAME_PREVIEW_PLUGIN_ID } from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { projectLivePreviewUrl } from "../../api";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";
import { PreviewStartScreen } from "./PreviewStartScreen";

function WebGamePreviewStage({
  project,
  bezelSizeClass,
  bezelStyle,
  reloadNonce,
  loading,
  onRefresh,
  onBackToChat,
  onCanPreviewChange,
  isFullscreen = false,
}: GamePreviewStageProps) {
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [previewUnavailable, setPreviewUnavailable] = useState(false);
  const [started, setStarted] = useState(false);
  const liveUrl = projectLivePreviewUrl(project.id);

  useEffect(() => {
    setIframeLoaded(false);
    setPreviewUnavailable(false);
    setStarted(false);
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    void fetch(liveUrl, { credentials: "include" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) {
          const bodyText = await res.text().catch(() => "");
          if (!cancelled && bodyText.includes("PREVIEW_NOT_AVAILABLE")) {
            setPreviewUnavailable(true);
            onCanPreviewChange?.(false, null);
            return;
          }
        }
        setPreviewUnavailable(false);
        onCanPreviewChange?.(true, liveUrl);
      })
      .catch(() => {
        if (!cancelled) {
          onCanPreviewChange?.(true, liveUrl);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [liveUrl, reloadNonce, onCanPreviewChange]);

  if (previewUnavailable) {
    return (
      <div
        data-testid="preview-soft-empty-state"
        className="gs-wiki-paper max-w-sm w-full rounded-2xl p-5 text-center flex flex-col items-center gap-3"
      >
        <span className="gs-empty-medallion h-10 w-10">
          <StudioIcon name="gamepad" size="md" tone="muted" />
        </span>
        <div className="text-[13px] font-semibold text-[var(--gs-text)]">
          暂无可试玩的 Web 构建
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onBackToChat}
            className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
          >
            <StudioIcon name="message" size="xs" />
            <span>返回对话</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium"
          >
            <StudioIcon name="refresh" size="xs" spin={loading} />
            <span>重新检测</span>
          </button>
        </div>
      </div>
    );
  }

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
            modeLabel="Web 预览"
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
              key={`${project.id}:${reloadNonce}`}
              title={`实时游戏预览: ${project.name}`}
              data-testid="project-preview-iframe"
              src={
                reloadNonce > 0
                  ? `${liveUrl}${liveUrl.includes("?") ? "&" : "?"}v=${reloadNonce}`
                  : liveUrl
              }
              sandbox="allow-scripts"
              allow="fullscreen"
              onLoad={() => setIframeLoaded(true)}
              className="block h-full w-full border-0 bg-transparent"
            />
          </>
        )}
      </div>
    </div>
  );
}

export const webGamePreviewPlugin: GamePreviewPlugin = {
  id: WEB_GAME_PREVIEW_PLUGIN_ID,
  name: "Web 游戏预览",
  description: "在严格 CSP 隔离沙箱内试玩 Web / HTML5 游戏。",
  engineTypes: ["web"],
  priority: 200,
  match: (project) => project.engineType === "web",
  renderStage: (props) => <WebGamePreviewStage {...props} />,
};
