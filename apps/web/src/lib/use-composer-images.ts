import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import {
  DISPATCH_IMAGE_ALLOWED_MIME_TYPES,
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  validateDispatchImageMeta,
  type DispatchAttachment,
} from "@gamestudio/protocol";
import { api, ApiError } from "./api";

export const DISPATCH_IMAGE_ACCEPT = DISPATCH_IMAGE_ALLOWED_MIME_TYPES.join(",");

export interface PendingImageAttachment {
  localId: string;
  file: File | null;
  previewUrl: string;
  name: string;
  sizeBytes: number;
  status: "uploading" | "uploaded" | "error";
  attachment?: DispatchAttachment;
  errorMessage?: string;
}

export function formatAttachmentBytes(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 项目总控与子 Worker 会话共享的图片附件队列 Hook：
 * 封装格式/体积/数量校验、上传、粘贴、拖拽、失败重试、单张移除以及作用域切换与卸载自动回收 blob URL。
 */
export function useComposerImages(
  projectId: string | null | undefined,
  options?: {
    scopeKey?: string | null;
    maxImages?: number;
  },
) {
  const maxImages = options?.maxImages ?? DISPATCH_MESSAGE_MAX_ATTACHMENTS;
  const resetScopeKey = options?.scopeKey ?? projectId ?? "";

  const [pendingAttachments, setPendingAttachments] = useState<
    PendingImageAttachment[]
  >([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDraggingImages, setIsDraggingImages] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachmentsRef = useRef<PendingImageAttachment[]>([]);
  pendingAttachmentsRef.current = pendingAttachments;
  const activeProjectIdRef = useRef<string | null>(projectId ?? null);
  activeProjectIdRef.current = projectId ?? null;

  const clearPendingAttachments = useCallback(() => {
    setPendingAttachments((prev) => {
      for (const item of prev) {
        if (item.previewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      return [];
    });
    setAttachmentError(null);
    setIsDraggingImages(false);
  }, []);

  useEffect(() => {
    clearPendingAttachments();
  }, [resetScopeKey, clearPendingAttachments]);

  useEffect(() => {
    return () => {
      for (const item of pendingAttachmentsRef.current) {
        if (item.previewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  const uploadSinglePendingAttachment = useCallback(
    async (targetProjectId: string, localId: string, file: File) => {
      try {
        const attachment = await api.uploadDispatchAttachment(
          targetProjectId,
          file,
        );
        if (activeProjectIdRef.current !== targetProjectId) {
          return;
        }
        setPendingAttachments((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  status: "uploaded",
                  attachment,
                  errorMessage: undefined,
                }
              : item,
          ),
        );
      } catch (err) {
        if (activeProjectIdRef.current !== targetProjectId) {
          return;
        }
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "上传图片失败，请重试";
        setPendingAttachments((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, status: "error", errorMessage: message }
              : item,
          ),
        );
      }
    },
    [],
  );

  const enqueueImageFiles = useCallback(
    (rawFiles: File[]) => {
      if (!projectId || rawFiles.length === 0) {
        return;
      }
      const errors: string[] = [];
      const existingCount = pendingAttachmentsRef.current.length;
      const availableSlots = Math.max(0, maxImages - existingCount);

      let candidates = rawFiles;
      if (availableSlots === 0) {
        setAttachmentError(
          `单条消息最多附带 ${maxImages} 张图片，请先移除已有图片再添加`,
        );
        return;
      }
      if (rawFiles.length > availableSlots) {
        errors.push(
          `单条消息最多附带 ${maxImages} 张图片，已仅保留前 ${availableSlots} 张`,
        );
        candidates = rawFiles.slice(0, availableSlots);
      }

      const accepted: PendingImageAttachment[] = [];
      for (const file of candidates) {
        const check = validateDispatchImageMeta(file.type, file.size, file.name);
        if (!check.ok) {
          errors.push(
            `${file.name || "图片"}：${check.message ?? "图片不符合上传要求"}`,
          );
          continue;
        }
        const localId = `pimg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const previewUrl =
          typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : "";
        accepted.push({
          localId,
          file,
          previewUrl,
          name: file.name || "pasted-image.png",
          sizeBytes: file.size,
          status: "uploading",
        });
      }

      setAttachmentError(errors.length > 0 ? errors.join("；") : null);

      if (accepted.length === 0) {
        return;
      }

      setPendingAttachments((prev) => [...prev, ...accepted]);
      for (const item of accepted) {
        if (item.file) {
          void uploadSinglePendingAttachment(projectId, item.localId, item.file);
        }
      }
    },
    [projectId, maxImages, uploadSinglePendingAttachment],
  );

  const handleRemovePendingAttachment = useCallback((localId: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target && target.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.localId !== localId);
    });
  }, []);

  const handleRetryPendingAttachment = useCallback(
    (localId: string) => {
      if (!projectId) {
        return;
      }
      const target = pendingAttachmentsRef.current.find(
        (item) => item.localId === localId,
      );
      if (!target?.file) {
        return;
      }
      setAttachmentError(null);
      setPendingAttachments((prev) =>
        prev.map((item) =>
          item.localId === localId
            ? { ...item, status: "uploading", errorMessage: undefined }
            : item,
        ),
      );
      void uploadSinglePendingAttachment(projectId, localId, target.file);
    },
    [projectId, uploadSinglePendingAttachment],
  );

  const handleComposerPaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const files: File[] = [];
      const items = Array.from(e.clipboardData?.items ?? []);
      for (const item of items) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) {
            files.push(file);
          }
        }
      }
      if (files.length === 0 && e.clipboardData?.files?.length) {
        files.push(...Array.from(e.clipboardData.files));
      }
      if (files.length > 0) {
        e.preventDefault();
        enqueueImageFiles(files);
      }
    },
    [enqueueImageFiles],
  );

  const handleComposerDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (
      e.dataTransfer?.types &&
      Array.from(e.dataTransfer.types).includes("Files")
    ) {
      e.preventDefault();
      setIsDraggingImages(true);
    }
  }, []);

  const handleComposerDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingImages(false);
    }
  }, []);

  const handleComposerDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingImages(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        enqueueImageFiles(files);
      }
    },
    [enqueueImageFiles],
  );

  const hasUploadingAttachments = pendingAttachments.some(
    (item) => item.status === "uploading",
  );
  const hasFailedAttachments = pendingAttachments.some(
    (item) => item.status === "error",
  );
  const readyAttachments = useMemo(
    () =>
      pendingAttachments
        .filter(
          (
            item,
          ): item is PendingImageAttachment & { attachment: DispatchAttachment } =>
            item.status === "uploaded" && Boolean(item.attachment),
        )
        .map((item) => item.attachment),
    [pendingAttachments],
  );

  return {
    imageInputRef,
    pendingAttachments,
    setPendingAttachments,
    attachmentError,
    setAttachmentError,
    isDraggingImages,
    hasUploadingAttachments,
    hasFailedAttachments,
    readyAttachments,
    clearPendingAttachments,
    enqueueImageFiles,
    handleRemovePendingAttachment,
    handleRetryPendingAttachment,
    handleComposerPaste,
    handleComposerDragOver,
    handleComposerDragLeave,
    handleComposerDrop,
    maxImages,
  };
}
