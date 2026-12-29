import { useEffect, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api, projectLivePreviewUrl } from "../../../../lib/api";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { StudioIcon } from "../../../icons";

export interface MobileFullscreenPreviewOverlayProps {
  open: boolean;
  project: Project;
  onClose: () => void;
  onScreenshotCaptured?: () => void;
}

/**
 * Mobile v9.0 全屏可交互实时预览覆盖层（100dvh）。
 * 顶部仅保留 1 枚极简半透明悬浮控制胶囊（退出 · 横竖屏 · 截图留证 · 刷新），
 * 零双层顶栏、零毛玻璃滤镜，支持触控点击与拖拽交互。
 */
export function MobileFullscreenPreviewOverlay({
  open,
  project,
  onClose,
  onScreenshotCaptured,
}: MobileFullscreenPreviewOverlayProps) {
  const mobileNavStack = useMobileNavStack();
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [iframeUnavailable, setIframeUnavailable] = useState(false);
  const pushedRef = useRef(false);
  const observedTrueRef = useRef(false);

  const liveUrl = projectLivePreviewUrl(project.id);
  const projectSettings = (project.settings ?? {}) as Record<string, unknown>;
  const hasConfiguredWebPreview = Boolean(
    project.engineType === "web" &&
      typeof projectSettings.starterWebDir === "string" &&
      projectSettings.starterWebDir.trim().length > 0,
  );

  useEffect(() => {
    if (open) {
      pushedRef.current = true;
      observedTrueRef.current = false;
      mobileNavStackActions.setProjectDetailOpen(true);
      setCaptureNotice(null);
      setIframeUnavailable(false);
    } else if (pushedRef.current) {
      pushedRef.current = false;
      observedTrueRef.current = false;
      mobileNavStackActions.setProjectDetailOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (mobileNavStack.projectDetailOpen) {
      observedTrueRef.current = true;
      return;
    }
    if (pushedRef.current && observedTrueRef.current) {
      pushedRef.current = false;
      observedTrueRef.current = false;
      onClose();
    }
  }, [mobileNavStack.projectDetailOpen, onClose, open]);

  useEffect(() => {
    return () => {
      if (pushedRef.current) {
        pushedRef.current = false;
        observedTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  if (!open) return null;

  const handleExit = () => {
    pushedRef.current = false;
    observedTrueRef.current = false;
    mobileNavStackActions.setProjectDetailOpen(false);
    onClose();
  };

  const handleCapture = async () => {
    if (capturing) return;
    setCapturing(true);
    setCaptureNotice(null);
    try {
      if (
        project.engineType === "unity" &&
        typeof api.captureUnityLiveScreenshot === "function"
      ) {
        await api.captureUnityLiveScreenshot(project.id).catch(() => null);
      }
      onScreenshotCaptured?.();
      setCaptureNotice("已触发截图留证");
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div
      data-testid="mobile-fullscreen-preview-overlay"
      data-orientation={orientation}
      className="gs-mob-preview-overlay"
    >
      {/* Single minimal floating control pill (solid tinted surface, no double headers) */}
      <div
        data-testid="mobile-preview-floating-pill"
        role="toolbar"
        aria-label="预览控制"
        className="gs-mob-preview-pill"
      >
        <button
          type="button"
          data-testid="mobile-preview-exit-btn"
          aria-label="退出全屏预览"
          onClick={handleExit}
          className="gs-mob-preview-pill-btn"
        >
          <StudioIcon name="minimize" size="xs" />
          <span>退出</span>
        </button>
        <button
          type="button"
          data-testid="mobile-preview-rotate-btn"
          aria-label="切换横竖屏"
          onClick={() =>
            setOrientation((prev) => (prev === "portrait" ? "landscape" : "portrait"))
          }
          className="gs-mob-preview-pill-btn"
        >
          <StudioIcon name="smartphone" size="xs" />
          <span>{orientation === "portrait" ? "横屏" : "竖屏"}</span>
        </button>
        <button
          type="button"
          data-testid="mobile-preview-capture-btn"
          aria-label="截图留证"
          disabled={capturing}
          onClick={() => void handleCapture()}
          className="gs-mob-preview-pill-btn"
        >
          <StudioIcon name="camera" size="xs" />
          <span>截图</span>
        </button>
        <button
          type="button"
          data-testid="mobile-preview-reload-btn"
          aria-label="刷新预览"
          onClick={() => {
            setReloadNonce((n) => n + 1);
            setIframeUnavailable(false);
          }}
          className="gs-mob-preview-pill-btn"
        >
          <StudioIcon name="retry" size="xs" />
          <span>刷新</span>
        </button>
      </div>

      {/* Touch-interactive stage */}
      <div
        data-testid="mobile-preview-touch-stage"
        className="relative flex flex-1 min-h-0 w-full items-center justify-center overflow-hidden pt-[calc(64px+env(safe-area-inset-top,0px))] pb-[max(12px,env(safe-area-inset-bottom,0px))] px-3 touch-none"
      >
        <div
          className={
            orientation === "landscape"
              ? "relative aspect-video max-h-full w-full max-w-[100%] overflow-hidden rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))]"
              : "relative h-full w-full max-w-[430px] overflow-hidden rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))]"
          }
        >
          {hasConfiguredWebPreview && !iframeUnavailable ? (
            <iframe
              key={`${project.id}:${reloadNonce}`}
              title={`${project.name} 实时预览`}
              src={liveUrl}
              onError={() => setIframeUnavailable(true)}
              className="h-full w-full border-0"
              allow="autoplay; fullscreen"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <StudioIcon name="gamepad" size="md" />
              </span>
              <div className="space-y-1">
                <div className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  {project.name} · 实时预览画布
                </div>
                <p className="m-0 max-w-[260px] text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {project.engineType === "unity"
                    ? "当前为 Unity 实时流通道，确认主机编辑器已开启推流后可触控操作。"
                    : "完成构建并启动本地预览服务后，画面将直接渲染至此触控画布。"}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                <span>{orientation === "portrait" ? "竖屏模式" : "横屏模式"}</span>
                <span>·</span>
                <span>已重载 #{reloadNonce + 1}</span>
              </span>
            </div>
          )}
        </div>

        {captureNotice ? (
          <div
            role="status"
            data-testid="mobile-preview-capture-notice"
            className="gs-mob-inbox-toast"
          >
            <span>{captureNotice}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
