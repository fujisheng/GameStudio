import { useEffect, useRef, useState } from "react";
import { WEB_GAME_PREVIEW_PLUGIN_ID } from "@gamestudio/protocol";
import { StudioIcon } from "../../../components/icons";
import { PreviewDeviceOverlay } from "../../../components/PreviewDeviceOverlay";
import { Button } from "../../../components/ui/Button";
import { projectLivePreviewUrl } from "../../api";
import type { GamePreviewPlugin, GamePreviewStageProps } from "../types";
import { PreviewStartScreen } from "./PreviewStartScreen";

function WebGamePreviewStage({
  project,
  viewport,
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
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const liveUrl = projectLivePreviewUrl(project.id);

  useEffect(() => {
    if (!started) {
      setStageSize(null);
      return;
    }
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) return;
      const rw = Math.floor(rect.width);
      const rh = Math.floor(rect.height);
      setStageSize((prev) =>
        prev && Math.abs(prev.width - rw) < 2 && Math.abs(prev.height - rh) < 2
          ? prev
          : { width: rw, height: rh },
      );
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [started, viewport, isFullscreen]);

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
        className="gs-v2-preview-card gs-ring-hairline gs-squircle max-w-sm w-full rounded-2xl p-6 text-center flex flex-col items-center gap-3.5"
      >
        <span className="gs-empty-medallion h-10 w-10">
          <StudioIcon name="gamepad" size="md" tone="muted" />
        </span>
        <div className="space-y-1">
          <div className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            暂无可试玩的 Web 构建
          </div>
          <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            完成一次 Web 构建后即可在此沙箱试玩。
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
          <Button variant="primary" size="md" leadingIcon="message" onClick={onBackToChat}>
            返回对话
          </Button>
          <Button variant="ghost" size="md" leadingIcon="refresh" loading={loading} onClick={onRefresh}>
            重新检测
          </Button>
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
      <div ref={stageRef} className="relative flex-1 min-h-0 w-full">
        {!started ? (
          <PreviewStartScreen
            modeLabel="Web 预览"
            metaLabel="HTML5 隔离沙箱"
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
            {stageSize && stageSize.width > 0 && stageSize.height > 0 && (
              <PreviewDeviceOverlay
                viewport={viewport}
                width={stageSize.width}
                height={stageSize.height}
              />
            )}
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
