import { useCallback, useState } from "react";
import {
  Download,
  ExternalLink,
  FileText,
  Maximize2,
  X,
} from "lucide-react";
import {
  api,
  artifactRawUrl,
  artifactSandboxUrl,
  artifactThumbnailUrl,
  type ArtifactRecord,
} from "../lib/api";
import { formatBytes } from "../lib/format";

interface ArtifactPreviewProps {
  artifact: ArtifactRecord;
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
  gateId,
  onOpenFullscreenHtml,
  onRegisterIframe,
}: ArtifactPreviewProps) {
  const [imageModalOpen, setImageModalOpen] = useState(false);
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
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-cyan-300 shrink-0">
            {artifact.kind}
          </span>
          <span className="truncate font-medium text-slate-200">
            {artifact.name}
          </span>
          <span className="text-slate-500 shrink-0 tabular-nums">
            {formatBytes(artifact.sizeBytes)}
          </span>
        </div>
        <a
          href={artifactRawUrl(artifact.id)}
          download={artifact.name}
          className="inline-flex items-center gap-1 text-slate-400 hover:text-cyan-300 shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          <span>下载</span>
        </a>
      </div>

      {artifact.kind === "image" && (
        <div className="space-y-2">
          <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
            <img
              src={
                artifact.thumbnailReady !== false
                  ? artifactThumbnailUrl(artifact.id)
                  : artifactRawUrl(artifact.id)
              }
              alt={artifact.name}
              loading="lazy"
              className="max-h-56 w-full object-contain bg-slate-950"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setImageModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>放大细看</span>
            </button>
          </div>
        </div>
      )}

      {(artifact.kind === "markdown" || artifact.kind === "json") && (
        <div className="space-y-2">
          {metaPreview && (
            <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5 text-xs text-slate-300 whitespace-pre-wrap max-h-36 overflow-y-auto">
              {metaPreview}
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void toggleRawText()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{rawTextOpen ? "收起报告" : "打开报告"}</span>
            </button>
          </div>
          {rawTextOpen && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-200 max-h-72 overflow-auto">
              {loadingRaw && <p className="text-slate-400">正在加载原文...</p>}
              {rawError && <p className="text-rose-400">{rawError}</p>}
              {!loadingRaw && !rawError && (
                <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                  {rawTextContent ?? metaPreview ?? "（空内容）"}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {artifact.kind === "html_bundle" && (
        <div className="space-y-2">
          {/* CRITICAL: never grant allow-same-origin to sandboxed HTML bundles */}
          <iframe
            ref={inlineIframeRef}
            title={`沙箱预览: ${artifact.name}`}
            src={artifactSandboxUrl(artifact.id)}
            sandbox="allow-scripts allow-forms"
            className="h-60 w-full rounded-lg border border-slate-700 bg-white"
          />
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>安全沙箱隔离运行（无同源权限）</span>
            <button
              type="button"
              onClick={() => {
                setHtmlModalOpen(true);
                onOpenFullscreenHtml?.(artifact);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>全屏预览</span>
            </button>
          </div>
        </div>
      )}

      {artifact.kind === "video" && (
        <video
          controls
          src={artifactRawUrl(artifact.id)}
          className="max-h-60 w-full rounded-lg border border-slate-800 bg-black"
        />
      )}

      {artifact.kind === "build_link" && externalBuildUrl && (
        <a
          href={externalBuildUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>打开构建链接</span>
        </a>
      )}

      {imageModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`原图查看: ${artifact.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div className="relative flex max-h-[90vh] max-w-5xl flex-col rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-4 pb-2 border-b border-slate-800">
              <span className="text-sm font-semibold text-slate-100 truncate">
                {artifact.name}（原图）
              </span>
              <button
                type="button"
                aria-label="关闭原图弹窗"
                onClick={() => setImageModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 overflow-auto flex items-center justify-center">
              <img
                src={artifactRawUrl(artifact.id)}
                alt={artifact.name}
                className="max-h-[78vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}

      {htmlModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`全屏沙箱: ${artifact.name}`}
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 p-3 sm:p-5"
        >
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-100">
                {artifact.name}
              </span>
              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                sandbox=&quot;allow-scripts allow-forms&quot;
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭全屏沙箱"
              onClick={() => setHtmlModalOpen(false)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-200 hover:bg-slate-800"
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
              className="h-full w-full rounded-xl border border-slate-700 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
