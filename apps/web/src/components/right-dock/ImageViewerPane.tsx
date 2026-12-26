import { useEffect, useMemo, useRef, useState } from "react";
import { extractResourceFileName } from "../../lib/markdown-plugins/resource-resolver";
import {
  computeFitScale,
  computeZoomBounds,
  extractDisplaySourcePath,
  inferMediaFormatLabel,
  stepMediaZoom,
} from "../../lib/media-viewer";
import type {
  ImageViewerPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { formatBytes } from "../../lib/format";
import { resolveMediaUrl } from "../../lib/runtime";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

type ViewerBackdrop = "checker" | "dark" | "light";

function resolveImageSrc(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    /^(https?:|data:|blob:)/i.test(trimmed) ||
    trimmed.startsWith("//")
  ) {
    return trimmed;
  }
  return resolveMediaUrl(trimmed);
}

export function ImageViewerPane({
  tab,
  payload,
  updateTab,
}: RightDockPaneRenderContext<ImageViewerPanePayload>) {
  const gallery = useMemo(
    () => (Array.isArray(payload.gallery) ? payload.gallery : []),
    [payload.gallery],
  );
  const resolvedSrc = resolveImageSrc(payload.src);
  const activeGalleryIdx = useMemo(
    () =>
      gallery.findIndex(
        (item) => resolveImageSrc(item.src) === resolvedSrc || item.src === payload.src,
      ),
    [gallery, payload.src, resolvedSrc],
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<number>(0);
  const [stageSize, setStageSize] = useState({ width: 380, height: 420 });
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(
    payload.width && payload.height && payload.width > 0 && payload.height > 0
      ? { width: payload.width, height: payload.height }
      : null,
  );
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [backdrop, setBackdrop] = useState<ViewerBackdrop>("checker");
  const [zoomMode, setZoomMode] = useState<"fit" | "actual" | "custom">("fit");
  const [scale, setScale] = useState(1);

  const displayName =
    payload.title?.trim() ||
    payload.alt?.trim() ||
    extractResourceFileName(payload.sourcePath || resolvedSrc);
  const displaySourcePath = extractDisplaySourcePath(
    resolvedSrc,
    payload.sourcePath ?? payload.rawSrc,
  );
  const formatLabel = inferMediaFormatLabel(
    resolvedSrc,
    payload.mimeType,
    displaySourcePath || displayName,
  );

  useEffect(() => {
    setStatus("loading");
    setZoomMode("fit");
    setNaturalSize(
      payload.width && payload.height && payload.width > 0 && payload.height > 0
        ? { width: payload.width, height: payload.height }
        : null,
    );
  }, [resolvedSrc, reloadNonce, payload.width, payload.height]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitScale = useMemo(() => {
    if (!naturalSize) return 1;
    return computeFitScale(naturalSize, stageSize, 24);
  }, [naturalSize, stageSize]);
  const zoomBounds = useMemo(() => computeZoomBounds(fitScale), [fitScale]);
  const effectiveScale =
    zoomMode === "fit" ? fitScale : zoomMode === "actual" ? 1 : scale;
  const zoomPct = Math.round(effectiveScale * 100);

  const handleStepZoom = (direction: "in" | "out") => {
    const natural = naturalSize ?? stageSize;
    const next = stepMediaZoom(
      {
        scale: effectiveScale,
        offsetX: 0,
        offsetY: 0,
        mode: zoomMode,
      },
      direction,
      natural,
      stageSize,
      fitScale,
    );
    setZoomMode(next.mode);
    setScale(Math.max(zoomBounds.minScale, Math.min(zoomBounds.maxScale, next.scale)));
  };

  const handleSelectGalleryItem = (nextIdx: number) => {
    const target = gallery[nextIdx];
    if (!target) return;
    updateTab({
      title: target.title || target.alt || extractResourceFileName(target.src),
      payloadPatch: {
        src: target.src,
        alt: target.alt,
        title: target.title,
        sourcePath: target.sourcePath,
        sourceLabel: target.sourceLabel,
        mimeType: target.mimeType,
        sizeBytes: target.sizeBytes,
        width: target.width,
        height: target.height,
        wikiPath: target.wikiPath,
      },
    });
  };

  const cycleBackdrop = () => {
    setBackdrop((prev) =>
      prev === "checker" ? "dark" : prev === "dark" ? "light" : "checker",
    );
  };

  useRegisterRightDockShell(tab.id, {
    openInMain: resolvedSrc
      ? {
          label: "新窗口打开原图",
          onClick: () => window.open(resolvedSrc, "_blank", "noopener,noreferrer"),
        }
      : null,
    onRefresh: () => {
      setStatus("loading");
      setReloadNonce((n) => n + 1);
    },
    refreshing: status === "loading",
    overflowItems: [
      ...(payload.onSendToChat
        ? [
            {
              id: "send-to-chat",
              label: "发送到当前对话",
              icon: "send" as const,
              onSelect: () =>
                payload.onSendToChat?.({
                  src: resolvedSrc,
                  title: displayName,
                  sourcePath: displaySourcePath || payload.sourcePath,
                }),
            },
          ]
        : []),
      {
        id: "download",
        label: "下载原图",
        icon: "download",
        onSelect: () => {
          const a = document.createElement("a");
          a.href = resolvedSrc;
          a.download = extractResourceFileName(payload.sourcePath || resolvedSrc);
          a.click();
        },
      },
      {
        id: "copy-link",
        label: "复制图片链接",
        icon: "copy",
        onSelect: () => {
          void navigator.clipboard?.writeText(resolvedSrc);
        },
      },
      {
        id: "bg-checker",
        label: "棋盘底色",
        icon: "layout-grid",
        dividerBefore: true,
        onSelect: () => setBackdrop("checker"),
      },
      {
        id: "bg-dark",
        label: "深色底色",
        icon: "moon",
        onSelect: () => setBackdrop("dark"),
      },
      {
        id: "bg-light",
        label: "浅色底色",
        icon: "sun",
        onSelect: () => setBackdrop("light"),
      },
    ],
  });

  const bgClass =
    backdrop === "dark"
      ? "gs-keep-dark bg-[var(--gs-terminal-bg)]"
      : backdrop === "light"
        ? "bg-[var(--surface,var(--gs-surface))]"
        : "gs-wiki-checkerboard";

  return (
    <div
      data-testid="right-dock-image-viewer"
      className="relative flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Full-height image canvas stage (zero 2-row top toolbar!) */}
      <div
        ref={stageRef}
        data-testid="image-viewer-stage"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) {
            touchStartRef.current = { x: t.clientX, y: t.clientY };
          }
        }}
        onTouchEnd={(e) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          const t = e.changedTouches[0];
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = Math.abs(t.clientY - start.y);
          if (gallery.length > 1 && activeGalleryIdx >= 0 && Math.abs(dx) > 56 && dy < 44) {
            if (dx < 0) {
              handleSelectGalleryItem((activeGalleryIdx + 1) % gallery.length);
            } else {
              handleSelectGalleryItem((activeGalleryIdx - 1 + gallery.length) % gallery.length);
            }
            return;
          }
          if (Math.abs(dx) < 12 && dy < 12) {
            const now = Date.now();
            if (now - lastTapRef.current < 280) {
              lastTapRef.current = 0;
              if (zoomMode === "fit") {
                setZoomMode("custom");
                setScale(Math.min(zoomBounds.maxScale, Math.max(fitScale * 2, 1.5)));
              } else {
                setZoomMode("fit");
              }
            } else {
              lastTapRef.current = now;
            }
          }
        }}
        onWheel={(e) => {
          if (status !== "loaded") return;
          e.preventDefault();
          handleStepZoom(e.deltaY < 0 ? "in" : "out");
        }}
        className={`relative flex flex-1 min-h-0 items-center justify-center overflow-auto p-3 ${bgClass}`}
      >
        {status === "loading" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-[6px] border-0 bg-[var(--surface,var(--gs-surface))] px-2.5 py-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StudioIcon name="loader" size="xs" spin />
              <span>加载中…</span>
            </span>
          </div>
        )}

        {status === "error" ? (
          <div
            data-testid="image-viewer-error"
            className="gs-callout gs-callout-warning max-w-xs rounded-xl p-4 text-center space-y-2.5 text-xs"
          >
            <div className="font-medium text-[var(--gs-text)]">
              图片加载失败：{displayName}
            </div>
            {displaySourcePath && (
              <div className="font-mono text-[11px] gs-text-muted break-all">
                {displaySourcePath}
              </div>
            )}
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStatus("loading");
                  setReloadNonce((n) => n + 1);
                }}
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 px-2.5 text-[11px] font-medium"
              >
                <StudioIcon name="retry" size="xs" />
                <span>重试</span>
              </button>
              <a
                href={resolvedSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 px-2.5 text-[11px] font-medium"
              >
                <StudioIcon name="external-link" size="xs" />
                <span>新窗口打开</span>
              </a>
            </div>
          </div>
        ) : (
          <img
            key={`${resolvedSrc}:${reloadNonce}`}
            src={resolvedSrc}
            alt={payload.alt?.trim() || displayName}
            onClick={() =>
              setZoomMode((prev) => (prev === "fit" ? "actual" : "fit"))
            }
            onLoad={(e) => {
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              setStatus("loaded");
              if (nw > 0 && nh > 0) {
                setNaturalSize({ width: nw, height: nh });
              }
            }}
            onError={() => setStatus("error")}
            style={
              zoomMode === "fit"
                ? { maxWidth: "100%", maxHeight: "100%" }
                : {
                    width: naturalSize
                      ? `${Math.max(16, Math.round(naturalSize.width * effectiveScale))}px`
                      : undefined,
                    maxWidth: "none",
                  }
            }
            className={`rounded-lg object-contain ${
              zoomMode === "fit" ? "cursor-zoom-in" : "cursor-zoom-out"
            }`}
          />
        )}
        {/* Floating centered bottom zoom bar (solid opaque surface) */}
        <div
          data-testid="image-viewer-floating-bar"
          onClick={(e) => e.stopPropagation()}
          className="gs-ring-hairline absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-[10px] bg-[var(--surface,var(--gs-surface))] px-1.5 py-1 text-[11px] text-[var(--foreground,var(--gs-text))]"
          style={{ boxShadow: "var(--gs-shadow-floating)" }}
        >
          <IconActionButton
            icon="zoom-out"
            label="缩小"
            size="sm"
            testId="image-viewer-zoom-out"
            onClick={() => handleStepZoom("out")}
          />
          <span
            data-testid="image-viewer-zoom-level"
            className="min-w-[40px] text-center font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            {zoomPct}%
          </span>
          <IconActionButton
            icon="zoom-in"
            label="放大"
            size="sm"
            testId="image-viewer-zoom-in"
            onClick={() => handleStepZoom("in")}
          />
          <button
            type="button"
            data-testid="image-viewer-fit"
            onClick={() => setZoomMode("fit")}
            className={`h-6 rounded-[6px] px-1.5 text-[11px] font-medium transition ${
              zoomMode === "fit"
                ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            适配
          </button>
          <button
            type="button"
            data-testid="image-viewer-actual"
            onClick={() => {
              setZoomMode("actual");
              setScale(1);
            }}
            className={`h-6 rounded-[6px] px-1.5 font-mono text-[11px] font-medium transition ${
              zoomMode === "actual"
                ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            }`}
          >
            1:1
          </button>
          <IconActionButton
            icon={backdrop === "dark" ? "moon" : backdrop === "light" ? "sun" : "layout-grid"}
            label={`底色：${backdrop === "checker" ? "棋盘" : backdrop === "dark" ? "深底" : "浅底"}（点击切换）`}
            size="sm"
            onClick={cycleBackdrop}
          />
          {payload.onSendToChat && (
            <IconActionButton
              icon="send"
              label="发送到当前对话"
              size="sm"
              testId="image-viewer-send-to-chat"
              onClick={() =>
                payload.onSendToChat?.({
                  src: resolvedSrc,
                  title: displayName,
                  sourcePath: displaySourcePath || payload.sourcePath,
                })
              }
            />
          )}
        </div>
      </div>

      {/* Mobile bottom action bar */}
      <div
        data-testid="image-viewer-mobile-actions"
        className="flex sm:hidden shrink-0 items-center justify-between gap-2 border-t border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3 py-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)]"
      >
        <button
          type="button"
          onClick={() => {
            if (zoomMode === "fit") {
              setZoomMode("actual");
              setScale(1);
            } else {
              setZoomMode("fit");
            }
          }}
          className="gs-btn-ghost flex-1 inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-2 text-[12px] font-medium"
        >
          <StudioIcon name="zoom-in" size="xs" />
          <span>{zoomMode === "fit" ? "缩放 1:1" : "适配屏幕"}</span>
        </button>
        {payload.onSendToChat ? (
          <button
            type="button"
            onClick={() =>
              payload.onSendToChat?.({
                src: resolvedSrc,
                title: displayName,
                sourcePath: displaySourcePath || payload.sourcePath,
              })
            }
            className="gs-btn-primary flex-1 inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-2 text-[12px] font-medium"
          >
            <StudioIcon name="send" size="xs" />
            <span>发到会话</span>
          </button>
        ) : null}
        <a
          href={resolvedSrc}
          download={extractResourceFileName(payload.sourcePath || resolvedSrc)}
          className="gs-btn-ghost inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg px-3 text-[12px] font-medium"
        >
          <StudioIcon name="download" size="xs" />
          <span>下载</span>
        </a>
      </div>

      {/* Thumbnail strip & footer path */}
      {gallery.length > 1 && (
        <div
          data-testid="image-viewer-thumbs"
          className="shrink-0 flex items-center gap-1.5 overflow-x-auto gs-scroll-pane border-t border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface-subtle))] px-3 py-2"
        >
          {gallery.map((item, idx) => {
            const isSelected = idx === activeGalleryIdx;
            return (
              <button
                key={`${item.src}-${idx}`}
                type="button"
                data-testid={`image-viewer-thumb-${idx}`}
                aria-current={isSelected ? "true" : undefined}
                title={item.title || item.alt || `图片 ${idx + 1}`}
                onClick={() => handleSelectGalleryItem(idx)}
                className={`h-10 w-10 shrink-0 overflow-hidden rounded-md border-0 transition ${
                  isSelected
                    ? "outline outline-2 -outline-offset-2 outline-[var(--brand,var(--gs-accent))]"
                    : "opacity-75 hover:opacity-100"
                }`}
              >
                <img
                  src={resolveImageSrc(item.thumbnailSrc ?? item.src)}
                  alt={item.alt || item.title || `缩略图 ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      {(displaySourcePath || gallery.length > 1 || naturalSize || payload.sizeBytes) && (
        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface-subtle))] px-3 py-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span
            title={displaySourcePath || displayName}
            className="min-w-0 flex-1 truncate font-mono"
          >
            {displaySourcePath || displayName}
            {formatLabel ? ` · ${formatLabel}` : ""}
            {naturalSize ? ` · ${naturalSize.width}×${naturalSize.height}` : ""}
            {typeof payload.sizeBytes === "number" && payload.sizeBytes > 0
              ? ` · ${formatBytes(payload.sizeBytes)}`
              : ""}
          </span>
          {gallery.length > 1 && activeGalleryIdx >= 0 && (
            <div className="inline-flex shrink-0 items-center gap-0.5">
              <IconActionButton
                icon="chevron-left"
                label="上一张"
                size="sm"
                testId="image-viewer-prev"
                onClick={() =>
                  handleSelectGalleryItem(
                    (activeGalleryIdx - 1 + gallery.length) % gallery.length,
                  )
                }
              />
              <span className="px-1 font-mono tabular-nums text-[11px]">
                {activeGalleryIdx + 1}/{gallery.length}
              </span>
              <IconActionButton
                icon="chevron-right"
                label="下一张"
                size="sm"
                testId="image-viewer-next"
                onClick={() =>
                  handleSelectGalleryItem((activeGalleryIdx + 1) % gallery.length)
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
