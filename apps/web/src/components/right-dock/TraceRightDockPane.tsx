import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ProjectExecutionTrace } from "../../lib/api";
import type {
  RightDockPaneRenderContext,
  TracePanePayload,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { ExecutionTraceNetworkView } from "../ExecutionTraceNetworkView";
import {
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";

export function TraceRightDockPane({
  payload,
  openPane,
}: RightDockPaneRenderContext<TracePanePayload>) {
  const { projectId } = useResolvedDockProject(payload.projectId);
  const { sortedJobs, version } = useProjectTaskData(projectId);
  const [traceData, setTraceData] = useState<ProjectExecutionTrace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<"latest" | "all">("latest");
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(
    payload.capsuleMessageId ?? null,
  );
  const reqSeqRef = useRef(0);

  useEffect(() => {
    setSelectedBatchId(payload.capsuleMessageId ?? null);
  }, [payload.capsuleMessageId]);

  const loadTrace = useCallback(async () => {
    if (!projectId || typeof api.getProjectExecutionTrace !== "function") {
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await api.getProjectExecutionTrace(projectId, {
        scope,
        ...(selectedBatchId ? { capsuleMessageId: selectedBatchId } : {}),
      });
      if (reqSeqRef.current !== seq) return;
      setTraceData((prev) => preserveIfUnchanged(prev, next));
    } catch (err) {
      if (reqSeqRef.current === seq) {
        setError(err instanceof Error ? err.message : "加载协作轨迹失败");
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [projectId, scope, selectedBatchId]);

  useEffect(() => {
    void loadTrace();
  }, [loadTrace, version]);

  return (
    <div
      data-testid="right-dock-trace-pane"
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 bg-[var(--gs-surface)]"
    >
      <ExecutionTraceNetworkView
        trace={traceData}
        loading={loading}
        error={error}
        scope={scope}
        selectedBatchId={selectedBatchId}
        focusedJobId={payload.jobId ?? null}
        onSelectBatch={(batchId, nextScope) => {
          setSelectedBatchId(batchId);
          setScope(nextScope);
        }}
        onRefresh={() => void loadTrace()}
        onOpenJobReport={(jobId) => {
          const matched = sortedJobs.find((j) => j.id === jobId);
          openPane({
            kind: "task_report",
            singletonKey: `report:${jobId}`,
            payload: {
              projectId,
              taskId: jobId,
              capsuleMessageId: matched?.dispatchMessageId ?? null,
            },
          });
        }}
        onOpenJobLogs={(jobId) => {
          openPane({
            kind: "worker_session",
            singletonKey: `worker:${jobId}`,
            payload: { projectId, jobId },
          });
        }}
      />
    </div>
  );
}
