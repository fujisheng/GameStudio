import { dispatchAttachmentUrl } from "../../lib/api";
import type { MediaLightboxItem } from "../../lib/media-viewer";
import {
  formatAttachmentBytes,
  type PendingImageAttachment,
} from "../../lib/use-composer-images";
import { StudioIcon } from "../icons";

export interface ComposerFileAttachmentItem {
  id: string;
  name: string;
  previewUrl?: string;
  isImage?: boolean;
  status?: "uploading" | "ready" | "error";
  sizeBytes?: number;
  errorMessage?: string;
  canRetry?: boolean;
}

export interface ComposerAttachmentBarProps {
  projectId?: string | null;
  images?: ReadonlyArray<PendingImageAttachment>;
  files?: ReadonlyArray<ComposerFileAttachmentItem>;
  error?: string | null;
  onDismissError?: () => void;
  onRemoveImage?: (localId: string) => void;
  onRetryImage?: (localId: string) => void;
  onRemoveFile?: (id: string) => void;
  onRetryFile?: (id: string) => void;
  onPreview?: (galleryItems: MediaLightboxItem[], index: number) => void;
  testIdPrefix?: string;
}

/**
 * Unified attachment preview strip merging pending image thumbnails and generic file capsules.
 * Zero hardcoded hex, integer 11px/12px type scale, hairline ring surface.
 */
export function ComposerAttachmentBar({
  projectId,
  images = [],
  files = [],
  error = null,
  onDismissError,
  onRemoveImage,
  onRetryImage,
  onRemoveFile,
  onRetryFile,
  onPreview,
  testIdPrefix = "dispatch",
}: ComposerAttachmentBarProps) {
  if (!error && images.length === 0 && files.length === 0) {
    return null;
  }

  const normalizedEntries: Array<{
    id: string;
    name: string;
    thumbSrc: string;
    isImage: boolean;
    status: "uploading" | "uploaded" | "ready" | "error";
    sizeBytes?: number;
    errorMessage?: string;
    canRetry: boolean;
    onRemove?: () => void;
    onRetry?: () => void;
  }> = [
    ...images.map((item) => ({
      id: item.localId,
      name: item.name,
      thumbSrc:
        item.previewUrl ||
        (item.attachment && projectId
          ? dispatchAttachmentUrl(projectId, item.attachment.id)
          : ""),
      isImage: true,
      status: item.status,
      sizeBytes: item.sizeBytes,
      errorMessage: item.errorMessage,
      canRetry: Boolean(item.file && onRetryImage),
      onRemove: onRemoveImage ? () => onRemoveImage(item.localId) : undefined,
      onRetry: onRetryImage ? () => onRetryImage(item.localId) : undefined,
    })),
    ...files.map((item) => ({
      id: item.id,
      name: item.name,
      thumbSrc: item.previewUrl ?? "",
      isImage: Boolean(item.isImage && item.previewUrl),
      status: item.status ?? "ready",
      sizeBytes: item.sizeBytes,
      errorMessage: item.errorMessage,
      canRetry: Boolean(item.canRetry && onRetryFile),
      onRemove: onRemoveFile ? () => onRemoveFile(item.id) : undefined,
      onRetry: onRetryFile ? () => onRetryFile(item.id) : undefined,
    })),
  ];

  const readyGalleryItems: MediaLightboxItem[] = normalizedEntries
    .filter((entry) => entry.isImage && entry.thumbSrc)
    .map((entry) => ({
      id: `pending:${entry.id}`,
      src: entry.thumbSrc,
      alt: entry.name,
      title: entry.name,
      sourcePath: entry.name,
      sourceLabel: "待发送附件",
      sizeBytes: entry.sizeBytes,
    }));

  return (
    <>
      {error ? (
        <div
          data-testid={`${testIdPrefix}-attachment-error`}
          className="gs-callout gs-callout-danger mb-2 flex items-center justify-between gap-2 rounded-[8px] px-3 py-1.5 text-[12px] leading-[16px]"
        >
          <span className="min-w-0 break-words">{error}</span>
          {onDismissError ? (
            <button
              type="button"
              aria-label="关闭附件错误提示"
              onClick={onDismissError}
              className="shrink-0 rounded p-0.5 opacity-75 transition hover:opacity-100"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>
      ) : null}

      {normalizedEntries.length > 0 ? (
        <div
          data-testid={`${testIdPrefix}-pending-attachments`}
          className="mb-2 flex flex-wrap items-center gap-1.5"
        >
          {normalizedEntries.map((entry) => {
            if (!entry.isImage) {
              return (
                <div
                  key={entry.id}
                  data-testid={`pending-attachment-${entry.id}`}
                  data-status={entry.status}
                  className="gs-ring-hairline inline-flex max-w-[240px] items-center gap-1.5 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] py-1 pl-2 pr-1 text-[11px] leading-[15px] text-[var(--foreground,var(--gs-text))]"
                >
                  {entry.status === "uploading" ? (
                    <StudioIcon name="loader" size="xs" spin className="shrink-0 text-[var(--muted-foreground)]" />
                  ) : (
                    <StudioIcon name="paperclip" size="xs" className="shrink-0 text-[var(--muted-foreground)]" />
                  )}
                  <span className="min-w-0 truncate font-medium">{entry.name}</span>
                  {entry.sizeBytes ? (
                    <span className="shrink-0 text-[var(--muted-foreground)] tabular-nums">
                      {formatAttachmentBytes(entry.sizeBytes)}
                    </span>
                  ) : null}
                  {entry.status === "error" && entry.canRetry && entry.onRetry ? (
                    <button
                      type="button"
                      data-testid="retry-pending-attachment"
                      onClick={entry.onRetry}
                      className="shrink-0 font-semibold text-[var(--foreground)] hover:underline"
                    >
                      重试
                    </button>
                  ) : null}
                  {entry.onRemove ? (
                    <button
                      type="button"
                      data-testid="remove-pending-attachment"
                      aria-label={`移除附件 ${entry.name}`}
                      onClick={entry.onRemove}
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                    >
                      <StudioIcon name="close" size="xs" />
                    </button>
                  ) : null}
                </div>
              );
            }

            return (
              <div
                key={entry.id}
                data-testid={`pending-attachment-${entry.id}`}
                data-status={entry.status}
                className={`group relative flex items-center gap-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-1.5 pr-6 text-[11px] leading-[15px] ${
                  entry.status === "error"
                    ? "ring-1 ring-[var(--destructive,var(--gs-danger))]"
                    : "gs-ring-hairline"
                }`}
              >
                <button
                  type="button"
                  disabled={!entry.thumbSrc || !onPreview}
                  onClick={() => {
                    if (!entry.thumbSrc || !onPreview || readyGalleryItems.length === 0) return;
                    const idx = readyGalleryItems.findIndex(
                      (x) => x.id === `pending:${entry.id}`,
                    );
                    onPreview(readyGalleryItems, idx >= 0 ? idx : 0);
                  }}
                  title={entry.thumbSrc ? `点击放大预览：${entry.name}` : entry.name}
                  className="gs-ring-hairline relative h-10 w-10 shrink-0 overflow-hidden rounded-[6px] bg-[var(--surface,var(--gs-surface))] disabled:cursor-default"
                >
                  {entry.thumbSrc ? (
                    <img
                      src={entry.thumbSrc}
                      alt={entry.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[var(--muted-foreground)]">
                      <StudioIcon name="image" size="sm" />
                    </div>
                  )}
                  {entry.status === "uploading" ? (
                    <div className="gs-modal-scrim absolute inset-0 flex items-center justify-center text-[var(--gs-terminal-text)]">
                      <StudioIcon name="loader" size="xs" spin />
                    </div>
                  ) : null}
                </button>
                <div className="min-w-0 max-w-[136px]">
                  <div className="truncate font-medium text-[var(--foreground,var(--gs-text))]">
                    {entry.name}
                  </div>
                  {entry.status === "uploading" ? (
                    <div className="text-[var(--muted-foreground)]">上传中…</div>
                  ) : entry.status === "error" ? (
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[var(--destructive,var(--gs-danger))]">
                        {entry.errorMessage || "上传失败"}
                      </span>
                      {entry.canRetry && entry.onRetry ? (
                        <button
                          type="button"
                          data-testid="retry-pending-attachment"
                          onClick={entry.onRetry}
                          className="shrink-0 font-semibold text-[var(--foreground)] hover:underline"
                        >
                          重试
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="text-[var(--muted-foreground)] tabular-nums">
                      {formatAttachmentBytes(entry.sizeBytes ?? 0) || "已就绪"}
                    </div>
                  )}
                </div>
                {entry.onRemove ? (
                  <button
                    type="button"
                    data-testid="remove-pending-attachment"
                    aria-label={`移除附件 ${entry.name}`}
                    onClick={entry.onRemove}
                    className="gs-ring-hairline absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--surface,var(--gs-surface))] text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
