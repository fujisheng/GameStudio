import { StudioIcon } from "../icons";
import { dispatchAttachmentUrl } from "../../lib/api";
import type { MediaLightboxItem } from "../../lib/media-viewer";
import {
  formatAttachmentBytes,
  type PendingImageAttachment,
} from "../../lib/use-composer-images";

export interface ComposerPendingImagesBarProps {
  projectId: string | null | undefined;
  items: ReadonlyArray<PendingImageAttachment>;
  error: string | null;
  onDismissError: () => void;
  onRemove: (localId: string) => void;
  onRetry: (localId: string) => void;
  onPreview?: (galleryItems: MediaLightboxItem[], index: number) => void;
  /** 区分总控（dispatch）与子 Worker（worker）的测试选择器前缀，默认保持总控历史命名 */
  testIdPrefix?: string;
}

/**
 * 项目总控与子 Worker 会话共享的待发图片预览条与上传错误提示条。
 */
export function ComposerPendingImagesBar({
  projectId,
  items,
  error,
  onDismissError,
  onRemove,
  onRetry,
  onPreview,
  testIdPrefix = "dispatch",
}: ComposerPendingImagesBarProps) {
  return (
    <>
      {error && (
        <div
          data-testid={`${testIdPrefix}-attachment-error`}
          className="gs-callout gs-callout-danger mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-[11.5px]"
        >
          <span className="min-w-0 break-words">{error}</span>
          <button
            type="button"
            aria-label="关闭图片错误提示"
            onClick={onDismissError}
            className="shrink-0 rounded-md p-0.5 opacity-75 hover:opacity-100 transition"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      )}

      {items.length > 0 && (
        <div
          data-testid={`${testIdPrefix}-pending-attachments`}
          className="mb-2 flex flex-wrap items-center gap-2"
        >
          {items.map((item) => {
            const thumbSrc =
              item.previewUrl ||
              (item.attachment && projectId
                ? dispatchAttachmentUrl(projectId, item.attachment.id)
                : "");
            return (
              <div
                key={item.localId}
                data-testid={`pending-attachment-${item.localId}`}
                data-status={item.status}
                className={`group relative flex items-center gap-2 rounded-xl border p-1.5 pr-7 text-[11px] bg-[var(--gs-surface-subtle)] ${
                  item.status === "error"
                    ? "border-[var(--gs-danger-border)]"
                    : "border-[var(--gs-border)]"
                }`}
              >
                <button
                  type="button"
                  disabled={!thumbSrc || !onPreview}
                  onClick={() => {
                    if (!thumbSrc || !onPreview) return;
                    const readyItems: MediaLightboxItem[] = items
                      .map((pa) => {
                        const src =
                          pa.previewUrl ||
                          (pa.attachment && projectId
                            ? dispatchAttachmentUrl(projectId, pa.attachment.id)
                            : "");
                        if (!src) return null;
                        return {
                          id: `pending:${pa.localId}`,
                          src,
                          alt: pa.name,
                          title: pa.name,
                          sourcePath: pa.name,
                          sourceLabel: "待发送附件",
                          sizeBytes: pa.sizeBytes,
                        };
                      })
                      .filter((x): x is NonNullable<typeof x> => x !== null);
                    const idx = readyItems.findIndex(
                      (x) => x.id === `pending:${item.localId}`,
                    );
                    if (readyItems.length > 0) {
                      onPreview(readyItems, idx >= 0 ? idx : 0);
                    }
                  }}
                  title={thumbSrc ? `点击放大预览：${item.name}` : item.name}
                  className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] disabled:cursor-default"
                >
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center gs-text-muted">
                      <StudioIcon name="image" size="sm" />
                    </div>
                  )}
                  {item.status === "uploading" && (
                    <div className="gs-modal-scrim absolute inset-0 flex items-center justify-center text-[var(--gs-terminal-text)]">
                      <StudioIcon name="loader" size="xs" spin />
                    </div>
                  )}
                </button>
                <div className="min-w-0 max-w-[140px]">
                  <div className="truncate font-medium text-[var(--gs-text)]">
                    {item.name}
                  </div>
                  {item.status === "uploading" ? (
                    <div className="gs-text-muted">上传中…</div>
                  ) : item.status === "error" ? (
                    <div className="flex items-center gap-1.5">
                      <span className="truncate gs-status-text-danger">
                        {item.errorMessage || "上传失败"}
                      </span>
                      {item.file && (
                        <button
                          type="button"
                          data-testid="retry-pending-attachment"
                          onClick={() => onRetry(item.localId)}
                          className="shrink-0 font-semibold text-[var(--gs-text-strong)] hover:underline"
                        >
                          重试
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="gs-text-muted">
                      {formatAttachmentBytes(item.sizeBytes) || "已就绪"}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="remove-pending-attachment"
                  aria-label={`移除图片 ${item.name}`}
                  onClick={() => onRemove(item.localId)}
                  className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--gs-surface)] border border-[var(--gs-border)] text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
