import { useEffect, useRef, useState } from "react";
import { StudioIcon } from "../icons";
import { formatBytes } from "../../lib/format";
import {
  extractDisplaySourcePath,
  inferMediaFormatLabel,
  type MediaLightboxItem,
} from "../../lib/media-viewer";

export type InlineMediaVariant = "prose" | "grid" | "compact" | "stage" | "strip";
export type InlineMediaStageBg = "checker" | "dark" | "light";

export interface InlineMediaThumbnailProps {
  item: MediaLightboxItem;
  variant?: InlineMediaVariant;
  onOpen: () => void;
  testId?: string;
  buttonTestId?: string;
  errorTestId?: string;
  className?: string;
  stageBg?: InlineMediaStageBg;
  showFooter?: boolean;
  onDimensionsLoaded?: (width: number, height: number) => void;
}

export function InlineMediaThumbnail({
  item,
  variant = "prose",
  onOpen,
  testId,
  buttonTestId,
  errorTestId = "media-thumbnail-error",
  className = "",
  stageBg = "checker",
  showFooter = true,
  onDimensionsLoaded,
}: InlineMediaThumbnailProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(() =>
    item.width && item.height && item.width > 0 && item.height > 0
      ? { width: item.width, height: item.height }
      : null,
  );

  const imgSrc = item.thumbnailSrc ?? item.src;
  const caption = item.alt?.trim() || item.title?.trim() || "图片预览";
  const displaySourcePath = extractDisplaySourcePath(item.src, item.sourcePath);
  const formatLabel = inferMediaFormatLabel(
    item.src,
    item.mimeType,
    displaySourcePath || caption,
  );

  useEffect(() => {
    setStatus("loading");
    setNaturalSize(
      item.width && item.height && item.width > 0 && item.height > 0
        ? { width: item.width, height: item.height }
        : null,
    );
    queueMicrotask(() => {
      const el = imgRef.current;
      if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
        setStatus("loaded");
        setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
        onDimensionsLoaded?.(el.naturalWidth, el.naturalHeight);
      }
    });
  }, [imgSrc, reloadNonce]);

  const variantFigureClass =
    variant === "prose"
      ? "gs-media-thumb-prose my-2.5 w-full max-w-[380px]"
      : variant === "grid"
        ? "w-full"
        : variant === "compact"
          ? "w-full max-w-[260px]"
          : variant === "strip"
            ? "w-40 shrink-0"
            : "w-full";

  const frameClass =
    variant === "prose"
      ? "min-h-[112px] max-h-[240px] p-2"
      : variant === "grid"
        ? "aspect-video w-full p-1"
        : variant === "compact"
          ? "min-h-[88px] max-h-[168px] p-1.5"
          : variant === "strip"
            ? "aspect-video w-full"
            : "min-h-[180px] max-h-[460px] p-4 sm:p-6";

  const imgClass =
    variant === "prose"
      ? "mx-auto block max-h-[220px] w-auto max-w-full rounded-md object-contain"
      : variant === "grid"
        ? "h-full w-full rounded-md object-contain"
        : variant === "compact"
          ? "mx-auto block max-h-[152px] w-auto max-w-full rounded-md object-contain"
          : variant === "strip"
            ? "h-full w-full object-cover"
            : "mx-auto block max-h-[410px] w-auto max-w-full rounded-lg object-contain";

  const bgClass =
    stageBg === "dark"
      ? "gs-keep-dark bg-[var(--gs-terminal-bg)]"
      : stageBg === "light"
        ? "bg-[var(--gs-surface)]"
        : "gs-wiki-checkerboard";

  if (status === "error") {
    return (
      <figure
        data-testid={testId}
        className={`gs-media-thumb rounded-xl border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] p-3 text-xs ${variantFigureClass} ${className}`}
      >
        <div
          data-testid={errorTestId}
          className="flex flex-col gap-2 min-w-0"
        >
          <div className="flex items-start justify-between gap-2 min-w-0">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--gs-text)]">
              <StudioIcon name="image" size="sm" tone="warning" className="shrink-0" />
              <span className="truncate">图片加载失败：{caption}</span>
            </span>
            <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[9.5px] font-mono">
              {formatLabel}
            </span>
          </div>

          {displaySourcePath && (
            <p className="font-mono text-[10.5px] gs-text-secondary break-all">
              {displaySourcePath}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                setReloadNonce((n) => n + 1);
              }}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium"
            >
              <StudioIcon name="retry" size="xs" />
              <span>重试加载</span>
            </button>
            <a
              href={item.src}
              target="_blank"
              rel="noopener noreferrer"
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>新窗口打开</span>
            </a>
          </div>
        </div>
      </figure>
    );
  }

  return (
    <figure
      data-testid={testId}
      className={`gs-media-thumb group overflow-hidden rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] transition-colors hover:border-[var(--gs-border-strong)] ${variantFigureClass} ${className}`}
    >
      <button
        type="button"
        data-testid={buttonTestId}
        onClick={onOpen}
        title={`点击查看大图与滚轮缩放：${caption}`}
        aria-label={`查看大图：${caption}`}
        className={`relative flex w-full items-center justify-center overflow-hidden cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gs-accent)] ${bgClass} ${frameClass}`}
      >
        {status === "loading" && (
          <div
            data-testid="media-thumbnail-loading"
            className="gs-media-thumb-skeleton pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-0.5 text-[10.5px] gs-text-muted">
              <StudioIcon name="loader" size="xs" spin />
              <span>加载中…</span>
            </span>
          </div>
        )}

        <img
          ref={imgRef}
          key={`${imgSrc}:${reloadNonce}`}
          src={imgSrc}
          alt={caption}
          loading="lazy"
          onLoad={(e) => {
            const nw = e.currentTarget.naturalWidth;
            const nh = e.currentTarget.naturalHeight;
            setStatus("loaded");
            if (nw > 0 && nh > 0) {
              setNaturalSize({ width: nw, height: nh });
              onDimensionsLoaded?.(nw, nh);
            }
          }}
          onError={() => setStatus("error")}
          className={`gs-media-thumb-img ${imgClass}`}
        />

        <span
          aria-hidden="true"
          className="gs-media-thumb-hint pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text)]"
        >
          <StudioIcon name="zoom-in" size="xs" />
          <span>放大</span>
        </span>
      </button>

      {showFooter && (
        <figcaption className="flex items-center justify-between gap-2 min-w-0 border-t border-[var(--gs-hairline)] bg-[var(--gs-surface)] px-2.5 py-1.5 text-[10.5px] gs-text-muted">
          <span
            title={displaySourcePath ? `${caption} (${displaySourcePath})` : caption}
            className="min-w-0 flex-1 truncate font-medium text-[var(--gs-text-secondary)]"
          >
            {caption}
          </span>
          <span className="inline-flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[10px]">
            {naturalSize && naturalSize.width > 0 && naturalSize.height > 0 && (
              <span>
                {naturalSize.width}×{naturalSize.height}
              </span>
            )}
            {typeof item.sizeBytes === "number" &&
              item.sizeBytes > 0 &&
              !naturalSize && <span>{formatBytes(item.sizeBytes)}</span>}
            <span className="gs-badge gs-badge-neutral px-1 py-0 text-[9.5px]">
              {formatLabel}
            </span>
          </span>
        </figcaption>
      )}
    </figure>
  );
}
