import { useEffect, useId, useMemo, useRef, useState } from "react";
import { StudioIcon } from "../../../components/icons";
import {
  InlineMediaThumbnail,
  MediaLightbox,
  useMediaGallery,
} from "../../../components/media";
import { useOptionalRightDockActions } from "../../right-dock/context";
import { extractDisplaySourcePath, type MediaLightboxItem } from "../../media-viewer";
import {
  classifyMediaUrl,
  extractHtmlAttr,
  extractResourceExtension,
  extractResourceFileName,
  isSafeUrl,
  pickSafeCodeFence,
  resolveMarkdownResourceUrl,
  stripHtmlTags,
  transformMarkdownOutsideFences,
} from "../resource-resolver";
import type { MarkdownRenderContext, MarkdownRendererPlugin } from "../types";

export function VideoMediaCard({
  src,
  title,
  poster,
}: {
  src: string;
  title?: string;
  poster?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadedMeta, setLoadedMeta] = useState<{
    width?: number;
    height?: number;
    duration?: number;
  } | null>(null);

  const fileName = extractResourceFileName(src);
  const extLabel = (extractResourceExtension(src).replace(".", "") || "video").toUpperCase();
  const displayTitle = title?.trim() || fileName;

  useEffect(() => {
    setFailed(false);
    setLoadedMeta(null);
  }, [src]);

  return (
    <figure
      data-testid="markdown-video-card"
      className="gs-md-media my-3 overflow-hidden rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/70 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <StudioIcon name="video" size="xs" tone="muted" />
          <span className="truncate font-medium text-[var(--gs-text)]">
            {displayTitle}
          </span>
          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] font-mono shrink-0">
            {extLabel}
          </span>
          {loadedMeta?.width && loadedMeta?.height ? (
            <span className="gs-text-muted text-[10px] font-mono tabular-nums shrink-0">
              {loadedMeta.width}×{loadedMeta.height}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <a
            href={src}
            download={fileName}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px]"
          >
            <StudioIcon name="download" size="xs" />
            <span>下载</span>
          </a>
        </div>
      </div>

      {failed ? (
        <div
          data-testid="markdown-video-fallback"
          className="flex flex-col gap-2 bg-[var(--gs-warning-soft)] p-4 text-xs"
        >
          <div className="flex items-center gap-2 font-medium text-[var(--gs-text)]">
            <StudioIcon name="alert-triangle" size="sm" tone="warning" />
            <span>视频无法在线解码或加载失败：{fileName}</span>
          </div>
          <p className="font-mono text-[11px] gs-text-muted break-all">
            {src.length > 180 ? `${src.slice(0, 120)}…` : src}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setReloadKey((k) => k + 1);
              }}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
            >
              <StudioIcon name="retry" size="xs" />
              <span>重试加载</span>
            </button>
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>新窗口打开 / 下载</span>
            </a>
          </div>
        </div>
      ) : (
        <div className="gs-keep-dark bg-[var(--gs-terminal-bg)] flex items-center justify-center">
          <video
            key={reloadKey}
            controls
            playsInline
            preload="metadata"
            src={src}
            poster={poster}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              setLoadedMeta({
                width: el.videoWidth || undefined,
                height: el.videoHeight || undefined,
                duration: Number.isFinite(el.duration) ? el.duration : undefined,
              });
            }}
            onError={() => setFailed(true)}
            className="max-h-[420px] w-full bg-[var(--gs-terminal-bg)] object-contain"
          />
        </div>
      )}
    </figure>
  );
}

export function AudioMediaCard({
  src,
  title,
}: {
  src: string;
  title?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const fileName = extractResourceFileName(src);
  const extLabel = (extractResourceExtension(src).replace(".", "") || "audio").toUpperCase();
  const displayTitle = title?.trim() || fileName;

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <figure
      data-testid="markdown-audio-card"
      className="gs-md-media my-3 overflow-hidden rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/70 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <StudioIcon name="audio" size="xs" tone="muted" />
          <span className="truncate font-medium text-[var(--gs-text)]">
            {displayTitle}
          </span>
          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] font-mono shrink-0">
            {extLabel}
          </span>
        </div>
        <a
          href={src}
          download={fileName}
          className="gs-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] shrink-0"
        >
          <StudioIcon name="download" size="xs" />
          <span>下载</span>
        </a>
      </div>

      {failed ? (
        <div
          data-testid="markdown-audio-fallback"
          className="flex flex-wrap items-center justify-between gap-2 bg-[var(--gs-warning-soft)] px-3.5 py-3 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
            <StudioIcon name="alert-triangle" size="sm" tone="warning" />
            <span>音频加载或解码失败：{fileName}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setReloadKey((k) => k + 1);
              }}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
            >
              <StudioIcon name="retry" size="xs" />
              <span>重试加载</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="px-3 py-2.5 bg-[var(--gs-bg)]/45">
          <audio
            key={reloadKey}
            controls
            preload="metadata"
            src={src}
            onError={() => setFailed(true)}
            className="w-full h-9"
          />
        </div>
      )}
    </figure>
  );
}

export function ImageMediaCard({
  src,
  rawSrc,
  alt,
  title,
  surface,
}: {
  src: string;
  rawSrc?: string;
  alt: string;
  title?: string;
  surface?: MarkdownRenderContext["surface"];
}) {
  const gallery = useMediaGallery();
  const rightDockActions = useOptionalRightDockActions();
  const regId = useId();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [localLightboxOpen, setLocalLightboxOpen] = useState(false);

  const fileName = extractResourceFileName(src);
  const caption = alt?.trim() || title?.trim() || fileName;
  const sourcePath = extractDisplaySourcePath(src, rawSrc);

  const item = useMemo<MediaLightboxItem>(
    () => ({
      id: `md-img:${regId}`,
      src,
      alt: caption,
      title: title || caption,
      sourcePath,
    }),
    [regId, src, caption, title, sourcePath],
  );

  useEffect(() => {
    if (!gallery) return;
    return gallery.registerItem(regId, item, hostRef.current);
  }, [gallery, regId, item]);

  return (
    <div ref={hostRef} className="max-w-full">
      <InlineMediaThumbnail
        item={item}
        variant="prose"
        errorTestId="markdown-image-fallback"
        onDimensionsLoaded={(w, h) => gallery?.updateItemDimensions(regId, w, h)}
        onOpen={() => {
          if (surface === "chat" && rightDockActions) {
            rightDockActions.openRightDockPane({
              kind: "image_viewer",
              singletonKey: `img:${src}`,
              title: caption,
              payload: {
                src,
                rawSrc,
                alt: caption,
                title: title || caption,
                sourcePath,
              },
            });
            return;
          }
          if (gallery) {
            gallery.openItemById(regId);
          } else {
            setLocalLightboxOpen(true);
          }
        }}
      />
      {!gallery && (
        <MediaLightbox
          open={localLightboxOpen}
          items={[item]}
          index={0}
          onIndexChange={() => {}}
          onClose={() => setLocalLightboxOpen(false)}
        />
      )}
    </div>
  );
}

function parseMediaFenceBlock(
  code: string,
  context: MarkdownRenderContext,
): { src: string; title?: string; poster?: string } | null {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let rawSrc = "";
  let title: string | undefined;
  let rawPoster: string | undefined;

  if (lines.length === 1 && !/^(src|url|title|poster|caption)\s*:/i.test(lines[0]!)) {
    rawSrc = lines[0]!;
  } else {
    for (const line of lines) {
      const m = /^([a-zA-Z_]+)\s*:\s*(.+)$/.exec(line);
      if (!m) {
        if (!rawSrc) rawSrc = line;
        continue;
      }
      const key = m[1]!.toLowerCase();
      const val = m[2]!.trim().replace(/^["']|["']$/g, "");
      if (key === "src" || key === "url") rawSrc = val;
      else if (key === "title" || key === "caption") title = val;
      else if (key === "poster") rawPoster = val;
    }
  }

  if (!rawSrc || !isSafeUrl(rawSrc)) return null;
  const src = resolveMarkdownResourceUrl(rawSrc, context);
  const poster =
    rawPoster && isSafeUrl(rawPoster)
      ? resolveMarkdownResourceUrl(rawPoster, context)
      : undefined;
  return { src, title, poster };
}

function convertHtmlMediaElement(
  kind: "video" | "audio",
  attrs: string,
  inner: string,
): string {
  const srcFromTag = extractHtmlAttr(attrs, "src");
  const sourceMatch = /<source\b([^>]*)>/i.exec(inner);
  const srcFromChild = sourceMatch?.[1]
    ? extractHtmlAttr(sourceMatch[1], "src")
    : undefined;
  const rawSrc = srcFromTag || srcFromChild || "invalid://missing-media";
  const poster = extractHtmlAttr(attrs, "poster");
  const titleAttr =
    extractHtmlAttr(attrs, "title") || extractHtmlAttr(attrs, "aria-label");
  const fallbackTitle = stripHtmlTags(inner).replace(/\s+/g, " ").trim();
  const title = titleAttr || (fallbackTitle || undefined);

  const lines = [`src: ${rawSrc}`];
  if (poster && kind === "video") lines.push(`poster: ${poster}`);
  if (title) lines.push(`title: ${title}`);
  const body = lines.join("\n");
  const fence = pickSafeCodeFence(body);
  return `\n${fence}${kind}\n${body}\n${fence}\n`;
}

export function preprocessHtmlMediaTags(markdown: string): string {
  if (!/<(?:video|audio)\b/i.test(markdown)) return markdown;
  return transformMarkdownOutsideFences(markdown, (chunk) =>
    chunk
      .replace(
        /<video\b([^>]*?)(?:\/>|>([\s\S]*?)<\/video>)/gi,
        (_full, attrs: string, inner = "") =>
          convertHtmlMediaElement("video", attrs, inner),
      )
      .replace(
        /<audio\b([^>]*?)(?:\/>|>([\s\S]*?)<\/audio>)/gi,
        (_full, attrs: string, inner = "") =>
          convertHtmlMediaElement("audio", attrs, inner),
      ),
  );
}

export const mediaPlayerPlugin: MarkdownRendererPlugin = {
  id: "gs.media-player",
  name: "多媒体内联播放（视频 / 音频 / 图片）",
  description: "自动识别文档与对话中的视频/音频/工作区相对图片并支持 Range 流式内联播放与失败降级",
  version: "1.0.0",
  category: "media",
  priority: 180,
  builtin: true,
  preprocessMarkdown: (md) => preprocessHtmlMediaTags(md),
  codeBlock: {
    match: (lang) => {
      const l = lang.trim().toLowerCase();
      return l === "video" || l === "audio";
    },
    render: ({ language, code, context }) => {
      const parsed = parseMediaFenceBlock(code, context);
      if (!parsed) {
        return (
          <div
            data-testid="markdown-video-fallback"
            className="gs-md-media my-3 rounded-xl border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] p-3 text-xs"
          >
            媒体块缺少有效的 src 地址或包含不安全协议
          </div>
        );
      }
      const l = language.trim().toLowerCase();
      if (l === "audio") {
        return <AudioMediaCard src={parsed.src} title={parsed.title} />;
      }
      return (
        <VideoMediaCard
          src={parsed.src}
          title={parsed.title}
          poster={parsed.poster}
        />
      );
    },
  },
  embed: {
    match: (resolvedSrc) => Boolean(resolvedSrc),
    render: ({ src, resolvedSrc, alt, title, context }) => {
      const kind = classifyMediaUrl(resolvedSrc);
      if (kind === "video") {
        return <VideoMediaCard src={resolvedSrc} title={alt || title} />;
      }
      if (kind === "audio") {
        return <AudioMediaCard src={resolvedSrc} title={alt || title} />;
      }
      return (
        <ImageMediaCard
          src={resolvedSrc}
          rawSrc={src}
          alt={alt}
          title={title}
          surface={context.surface}
        />
      );
    },
  },
  link: {
    isBlockLevel: true,
    match: (resolvedHref, rawHref) => {
      if (!resolvedHref || rawHref.startsWith("#")) return false;
      const kind = classifyMediaUrl(resolvedHref);
      return kind === "video" || kind === "audio" || kind === "image";
    },
    render: ({ href, resolvedHref, text, title, context }) => {
      const kind = classifyMediaUrl(resolvedHref);
      if (kind === "audio") {
        return <AudioMediaCard src={resolvedHref} title={text || title} />;
      }
      if (kind === "video") {
        return <VideoMediaCard src={resolvedHref} title={text || title} />;
      }
      return (
        <ImageMediaCard
          src={resolvedHref}
          rawSrc={href}
          alt={text || title || ""}
          title={title}
          surface={context.surface}
        />
      );
    },
  },
};
