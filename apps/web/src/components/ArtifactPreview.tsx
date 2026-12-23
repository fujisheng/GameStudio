import { useCallback, useMemo, useState } from "react";
import { StudioIcon } from "./icons";
import {
  api,
  artifactRawUrl,
  artifactSandboxUrl,
  artifactThumbnailUrl,
  type ArtifactRecord,
} from "../lib/api";
import { formatBytes } from "../lib/format";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import {
  EmbeddedIframeScrollRegion,
  EmbeddedScrollRegion,
} from "./ui/EmbeddedScrollRegion";

interface ArtifactPreviewProps {
  artifact: ArtifactRecord;
  galleryArtifacts?: readonly ArtifactRecord[];
  gateId?: string;
  onOpenFullscreenHtml?: (artifact: ArtifactRecord) => void;
  onRegisterIframe?: (
    gateId: string,
    artifactId: string,
    variant: "inline" | "modal",
    el: HTMLIFrameElement | null,
  ) => void;
}

export function ArtifactPreview({
  artifact,
  galleryArtifacts,
  gateId,
  onOpenFullscreenHtml,
  onRegisterIframe,
}: ArtifactPreviewProps) {
  const [imageLightboxIdx, setImageLightboxIdx] = useState<number | null>(null);
  const [htmlModalOpen, setHtmlModalOpen] = useState(false);
  const [rawTextOpen, setRawTextOpen] = useState(false);
  const [rawTextContent, setRawTextContent] = useState<string | null>(null);
  const [loadingRaw, setLoadingRaw] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);

  const metaPreview =
    typeof artifact.metadata?.contentMd === "string"
      ? artifact.metadata.contentMd
      : typeof artifact.metadata?.summary === "string"
        ? artifact.metadata.summary
        : null;

  const externalBuildUrl =
    typeof artifact.metadata?.url === "string" &&
    /^https?:\/\//i.test(artifact.metadata.url)
      ? artifact.metadata.url
      : null;

  const inlineImageItem = useMemo<MediaLightboxItem>(
    () => ({
      id: `artifact:${artifact.id}`,
      src: artifactRawUrl(artifact.id),
      thumbnailSrc:
        artifact.thumbnailReady !== false
          ? artifactThumbnailUrl(artifact.id)
          : artifactRawUrl(artifact.id),
      alt: artifact.name,
      title: artifact.name,
      sourcePath: artifact.storageRelPath || artifact.name,
      sourceLabel: "任务产出物",
      mimeType: artifact.mimeType,
      sizeBytes: artifact.sizeBytes,
    }),
    [artifact],
  );

  const galleryItems = useMemo<MediaLightboxItem[]>(() => {
    const sourceImages = (galleryArtifacts ?? [artifact]).filter(
      (a) => a.kind === "image",
    );
    if (!sourceImages.some((a) => a.id === artifact.id)) {
      return [inlineImageItem];
    }
    return sourceImages.map((a) => ({
      id: `artifact:${a.id}`,
      src: artifactRawUrl(a.id),
      thumbnailSrc:
        a.thumbnailReady !== false ? artifactThumbnailUrl(a.id) : artifactRawUrl(a.id),
      alt: a.name,
      title: a.name,
      sourcePath: a.storageRelPath || a.name,
      sourceLabel: "任务产出物",
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    }));
  }, [galleryArtifacts, artifact, inlineImageItem]);

  const ownLightboxIndex = Math.max(
    0,
    galleryItems.findIndex((item) => item.id === inlineImageItem.id),
  );

  const inlineIframeRef = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (gateId && onRegisterIframe) {
        onRegisterIframe(gateId, artifact.id, "inline", el);
      }
    },
    [gateId, artifact.id, onRegisterIframe],
  );

  const modalIframeRef = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (gateId && onRegisterIframe) {
        onRegisterIframe(gateId, artifact.id, "modal", el);
      }
    },
    [gateId, artifact.id, onRegisterIframe],
  );

  const toggleRawText = async () => {
    if (rawTextOpen) {
      setRawTextOpen(false);
      return;
    }
    setRawTextOpen(true);
    if (rawTextContent !== null) {
      return;
    }
    setLoadingRaw(true);
    setRawError(null);
    try {
      const text = await api.getArtifactRawText(artifact.id);
      setRawTextContent(text);
    } catch {
      setRawError("加载报告原件失败");
    } finally {
      setLoadingRaw(false);
    }
  };

  return (
    <div className="gs-card rounded-xl border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px] font-medium shrink-0">
            {artifact.kind}
          </span>
          <span className="truncate font-medium text-[var(--gs-text)]">
            {artifact.name}
          </span>
          <span className="gs-text-muted shrink-0 tabular-nums">
            {formatBytes(artifact.sizeBytes)}
          </span>
        </div>
        <a
          href={artifactRawUrl(artifact.id)}
          download={artifact.name}
          className="inline-flex items-center gap-1 gs-text-muted hover:text-[var(--gs-text)] shrink-0 transition"
        >
          <StudioIcon name="download" size="sm" />
          <span>下载</span>
        </a>
      </div>

      {artifact.kind === "image" && (
        <div className="space-y-2">
          <InlineMediaThumbnail
            item={inlineImageItem}
            variant="compact"
            className="max-w-none"
            showFooter={false}
            onOpen={() => setImageLightboxIdx(ownLightboxIndex)}
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setImageLightboxIdx(ownLightboxIndex)}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
            >
              <StudioIcon name="maximize" size="sm" />
              <span>放大细看</span>
            </button>
          </div>
        </div>
      )}

      {(artifact.kind === "markdown" || artifact.kind === "json") && (
        <div className="space-y-2">
          {metaPreview && (
            <EmbeddedScrollRegion
              axes="vertical"
              maxHeightClassName="max-h-36"
              ariaLabel="产物摘要预览"
              className="gs-surface-subtle rounded-lg border"
              viewportClassName="p-2.5 text-xs text-[var(--gs-text-secondary)] whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
            >
              {metaPreview}
            </EmbeddedScrollRegion>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void toggleRawText()}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
            >
              <StudioIcon name="file-text" size="sm" />
              <span>{rawTextOpen ? "收起报告" : "打开报告"}</span>
            </button>
          </div>
          {rawTextOpen && (
            <EmbeddedScrollRegion
              axes="both"
              maxHeightClassName="max-h-72"
              ariaLabel="产物源码预览"
              className="gs-keep-dark gs-terminal rounded-lg border"
              viewportClassName="p-3 text-xs"
            >
              {loadingRaw && <p className="text-[var(--gs-terminal-muted)]">正在加载原文...</p>}
              {rawError && <p className="gs-status-text-danger">{rawError}</p>}
              {!loadingRaw && !rawError && (
                <pre className="whitespace-pre gs-code-block-pre font-mono text-[var(--gs-terminal-text)]">
                  {rawTextContent ?? metaPreview ?? "（空内容）"}
                </pre>
              )}
            </EmbeddedScrollRegion>
          )}
        </div>
      )}

      {artifact.kind === "html_bundle" && (
        <div className="space-y-2">
          {/* CRITICAL: never grant allow-same-origin to sandboxed HTML bundles */}
          <EmbeddedIframeScrollRegion
            iframeRef={inlineIframeRef}
            title={`沙箱预览: ${artifact.name}`}
            src={artifactSandboxUrl(artifact.id)}
            sandbox="allow-scripts allow-forms"
            heightClassName="h-60"
            ariaLabel={`沙箱预览: ${artifact.name}`}
          />
          <div className="flex items-center justify-between text-[11px] gs-text-muted">
            <span>安全沙箱隔离运行（无同源权限）</span>
            <button
              type="button"
              onClick={() => {
                setHtmlModalOpen(true);
                onOpenFullscreenHtml?.(artifact);
              }}
              className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
            >
              <StudioIcon name="maximize" size="sm" />
              <span>全屏预览</span>
            </button>
          </div>
        </div>
      )}

      {artifact.kind === "video" && (
        <video
          controls
          src={artifactRawUrl(artifact.id)}
          className="max-h-60 w-full rounded-lg border border-[var(--gs-border)] bg-black"
        />
      )}

      {artifact.kind === "build_link" && externalBuildUrl && (
        <a
          href={externalBuildUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--gs-accent)] hover:underline"
        >
          <StudioIcon name="external-link" size="sm" />
          <span>打开构建链接</span>
        </a>
      )}

      <MediaLightbox
        open={imageLightboxIdx !== null}
        items={galleryItems}
        index={imageLightboxIdx ?? 0}
        onIndexChange={(next) => setImageLightboxIdx(next)}
        onClose={() => setImageLightboxIdx(null)}
        dialogAriaLabel={`原图查看: ${
          galleryItems[imageLightboxIdx ?? ownLightboxIndex]?.alt ?? artifact.name
        }`}
        closeAriaLabel="关闭原图弹窗"
      />

      {htmlModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`全屏沙箱: ${artifact.name}`}
          className="gs-page fixed inset-0 z-50 flex flex-col p-3 sm:p-5"
        >
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-[var(--gs-border)]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[var(--gs-text)]">
                {artifact.name}
              </span>
              <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px] font-mono">
                sandbox=&quot;allow-scripts allow-forms&quot;
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭全屏沙箱"
              onClick={() => setHtmlModalOpen(false)}
              className="gs-btn-ghost rounded-lg border px-3 py-1 text-xs font-medium"
            >
              关闭
            </button>
          </div>
          <div className="mt-3 flex-1 min-h-0">
            <iframe
              ref={modalIframeRef}
              title={`全屏沙箱: ${artifact.name}`}
              src={artifactSandboxUrl(artifact.id)}
              sandbox="allow-scripts allow-forms"
              className="h-full w-full rounded-xl border border-[var(--gs-border)] bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
