import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type ConvertReportAnnotationsInput,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type ReportAnnotationConversion,
  type ReportAnnotationKind,
  type ReportAnnotationTargetKind,
  type UpdateReportAnnotationInput,
} from "./api";
import { preserveIfUnchanged } from "./stable-refresh";

export interface ReportAnnotationTargetDescriptor {
  targetKind: ReportAnnotationTargetKind;
  targetKey: string;
  targetTitle: string;
  sourceTaskId: string | null;
}

export interface UseTargetReportAnnotationsOptions {
  projectId: string;
  target: ReportAnnotationTargetDescriptor | null;
  refreshTrigger?: number;
  onCountsChanged?: () => void;
}

export interface CreateTargetAnnotationParams {
  kind?: ReportAnnotationKind;
  anchor?: ReportAnnotationAnchor;
  commentMd: string;
}

export interface TargetReportAnnotationsController {
  annotations: ReportAnnotation[];
  conversions: ReportAnnotationConversion[];
  loading: boolean;
  error: string | null;
  clearError: () => void;
  reload: () => Promise<void>;
  createAnnotation: (
    params: CreateTargetAnnotationParams,
  ) => Promise<ReportAnnotation | null>;
  updateAnnotation: (
    annotationId: string,
    patch: UpdateReportAnnotationInput,
  ) => Promise<ReportAnnotation | null>;
  deleteAnnotation: (annotationId: string) => Promise<boolean>;
  convertAnnotations: (
    input: Omit<
      ConvertReportAnnotationsInput,
      "targetKind" | "targetKey" | "targetTitle" | "sourceTaskId"
    >,
  ) => Promise<ReportAnnotationConversion | null>;
}

function sortAnnotationsChronologically(
  list: ReadonlyArray<ReportAnnotation>,
): ReportAnnotation[] {
  return [...list].sort((a, b) =>
    a.createdAt !== b.createdAt
      ? a.createdAt - b.createdAt
      : a.id.localeCompare(b.id),
  );
}

/**
 * 为单篇任务报告或过程/Wiki 文档提供批注与转任务数据的共享响应式控制器。
 * 统一服务正文内联标记层与按需划出的左侧批注栏，确保序号、状态与增删改实时同步。
 */
export function useTargetReportAnnotations({
  projectId,
  target,
  refreshTrigger = 0,
  onCountsChanged,
}: UseTargetReportAnnotationsOptions): TargetReportAnnotationsController {
  const [annotations, setAnnotations] = useState<ReportAnnotation[]>([]);
  const [conversions, setConversions] = useState<ReportAnnotationConversion[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeTargetSignatureRef = useRef<string>("");
  const loadedSignatureRef = useRef<string | null>(null);
  const reqSeqRef = useRef(0);
  const currentSignature = target
    ? `${projectId}::${target.targetKind}::${target.targetKey}`
    : "";
  activeTargetSignatureRef.current = currentSignature;

  const targetKind = target?.targetKind ?? null;
  const targetKey = target?.targetKey ?? null;
  const targetTitle = target?.targetTitle ?? "";
  const sourceTaskId = target?.sourceTaskId ?? null;

  const reload = useCallback(async () => {
    if (
      !projectId ||
      !targetKind ||
      !targetKey ||
      typeof api.listReportAnnotations !== "function"
    ) {
      loadedSignatureRef.current = null;
      reqSeqRef.current += 1;
      setAnnotations([]);
      setConversions([]);
      setError(null);
      setLoading(false);
      return;
    }

    const requestSig = `${projectId}::${targetKind}::${targetKey}`;
    const isSameTargetLoaded = loadedSignatureRef.current === requestSig;
    const reqSeq = ++reqSeqRef.current;
    if (!isSameTargetLoaded) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await api.listReportAnnotations(projectId, {
        targetKind,
        targetKey,
      });
      if (
        activeTargetSignatureRef.current !== requestSig ||
        reqSeqRef.current !== reqSeq
      ) {
        return;
      }
      loadedSignatureRef.current = requestSig;
      const list = Array.isArray(res?.annotations) ? res.annotations : [];
      const convList = Array.isArray(res?.conversions) ? res.conversions : [];
      const sorted = sortAnnotationsChronologically(list);
      setAnnotations((prev) => preserveIfUnchanged(prev, sorted));
      setConversions((prev) => preserveIfUnchanged(prev, convList));
      setError(null);
    } catch (err) {
      if (
        activeTargetSignatureRef.current === requestSig &&
        reqSeqRef.current === reqSeq &&
        !isSameTargetLoaded
      ) {
        setError(err instanceof Error ? err.message : "加载报告批注失败");
      }
    } finally {
      if (
        activeTargetSignatureRef.current === requestSig &&
        reqSeqRef.current === reqSeq
      ) {
        setLoading(false);
      }
    }
  }, [projectId, targetKind, targetKey]);

  useEffect(() => {
    if (loadedSignatureRef.current !== currentSignature) {
      reqSeqRef.current += 1;
      setAnnotations([]);
      setConversions([]);
      setError(null);
    }
    void reload();
  }, [currentSignature, reload, refreshTrigger]);

  const createAnnotation = useCallback(
    async (
      params: CreateTargetAnnotationParams,
    ): Promise<ReportAnnotation | null> => {
      if (
        !projectId ||
        !targetKind ||
        !targetKey ||
        typeof api.createReportAnnotation !== "function"
      ) {
        return null;
      }
      const clean = params.commentMd.trim();
      if (!clean) return null;
      setError(null);
      try {
        const res = await api.createReportAnnotation(projectId, {
          targetKind,
          targetKey,
          targetTitle,
          sourceTaskId,
          kind: params.kind ?? "issue",
          anchor: params.anchor ?? {},
          commentMd: clean,
        });
        setAnnotations((prev) =>
          sortAnnotationsChronologically([...prev, res.annotation]),
        );
        onCountsChanged?.();
        return res.annotation;
      } catch (err) {
        setError(err instanceof Error ? err.message : "提交批注失败");
        return null;
      }
    },
    [
      projectId,
      targetKind,
      targetKey,
      targetTitle,
      sourceTaskId,
      onCountsChanged,
    ],
  );

  const updateAnnotation = useCallback(
    async (
      annotationId: string,
      patch: UpdateReportAnnotationInput,
    ): Promise<ReportAnnotation | null> => {
      if (!projectId || typeof api.updateReportAnnotation !== "function") {
        return null;
      }
      setError(null);
      try {
        const res = await api.updateReportAnnotation(
          projectId,
          annotationId,
          patch,
        );
        setAnnotations((prev) =>
          sortAnnotationsChronologically(
            prev.map((a) => (a.id === annotationId ? res.annotation : a)),
          ),
        );
        onCountsChanged?.();
        return res.annotation;
      } catch (err) {
        setError(err instanceof Error ? err.message : "更新批注失败");
        return null;
      }
    },
    [projectId, onCountsChanged],
  );

  const deleteAnnotation = useCallback(
    async (annotationId: string): Promise<boolean> => {
      if (!projectId || typeof api.deleteReportAnnotation !== "function") {
        return false;
      }
      setError(null);
      try {
        await api.deleteReportAnnotation(projectId, annotationId);
        setAnnotations((prev) => prev.filter((a) => a.id !== annotationId));
        onCountsChanged?.();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "删除批注失败");
        return false;
      }
    },
    [projectId, onCountsChanged],
  );

  const convertAnnotations = useCallback(
    async (
      input: Omit<
        ConvertReportAnnotationsInput,
        "targetKind" | "targetKey" | "targetTitle" | "sourceTaskId"
      >,
    ): Promise<ReportAnnotationConversion | null> => {
      if (
        !projectId ||
        !targetKind ||
        !targetKey ||
        typeof api.convertReportAnnotations !== "function"
      ) {
        return null;
      }
      setError(null);
      try {
        const res = await api.convertReportAnnotations(projectId, {
          targetKind,
          targetKey,
          targetTitle,
          sourceTaskId,
          ...input,
        });
        const updatedMap = new Map(
          res.updatedAnnotations.map((a) => [a.id, a]),
        );
        setAnnotations((prev) =>
          sortAnnotationsChronologically(
            prev.map((a) => updatedMap.get(a.id) ?? a),
          ),
        );
        setConversions((prev) => [res.conversion, ...prev]);
        onCountsChanged?.();
        return res.conversion;
      } catch (err) {
        setError(err instanceof Error ? err.message : "批注转任务失败");
        return null;
      }
    },
    [
      projectId,
      targetKind,
      targetKey,
      targetTitle,
      sourceTaskId,
      onCountsChanged,
    ],
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    annotations,
    conversions,
    loading,
    error,
    clearError,
    reload,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
    convertAnnotations,
  };
}
