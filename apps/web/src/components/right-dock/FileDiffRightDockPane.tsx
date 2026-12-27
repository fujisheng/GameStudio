import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type TaskReportDiffFilesResponse, type TaskReportRecord } from "../../lib/api";
import { reconcileReportChangedFiles, splitDiffFilePath } from "../../lib/report-diff-utils";
import type {
  FileDiffPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { useStudio } from "../../lib/store";
import { TaskReportFileDiffPanel } from "../TaskReportFileDiffPanel";
import { useProjectTaskData, useResolvedDockProject } from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

export function FileDiffRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<FileDiffPanePayload>) {
  const { openTaskReport } = useStudio();
  const { projectId } = useResolvedDockProject(payload.projectId);
  const { version } = useProjectTaskData(projectId);
  const { taskId, filePath } = payload;

  const [diffManifest, setDiffManifest] =
    useState<TaskReportDiffFilesResponse | null>(null);
  const [structuredReport, setStructuredReport] =
    useState<TaskReportRecord | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [wrapLines, setWrapLines] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.innerWidth < 768;
  });
  const reqSeqRef = useRef(0);

  const loadManifest = useCallback(async () => {
    if (!projectId || !taskId) return;
    const seq = ++reqSeqRef.current;
    try {
      const [manifest, reportRes] = await Promise.all([
        typeof api.getTaskReportDiffFiles === "function"
          ? api.getTaskReportDiffFiles(projectId, taskId).catch(() => null)
          : Promise.resolve(null),
        typeof api.getProjectTaskReport === "function"
          ? api.getProjectTaskReport(projectId, taskId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (reqSeqRef.current !== seq) return;
      if (manifest) {
        setDiffManifest((prev) => preserveIfUnchanged(prev, manifest));
      }
      if (reportRes?.report) {
        setStructuredReport((prev) =>
          preserveIfUnchanged(prev, reportRes.report),
        );
      }
    } catch {
      // ignore
    }
  }, [projectId, taskId]);

  useEffect(() => {
    void loadManifest();
  }, [loadManifest, version]);

  useEffect(() => {
    const fileName = splitDiffFilePath(filePath).name || filePath;
    if (fileName) {
      updateTab({ title: fileName });
    }
  }, [filePath, updateTab]);

  const files = useMemo(
    () =>
      reconcileReportChangedFiles(
        structuredReport?.taskId === taskId
          ? (structuredReport.implementation?.changedFiles ?? [])
          : [],
        diffManifest?.taskId === taskId ? diffManifest : null,
      ),
    [diffManifest, structuredReport, taskId],
  );

  const handleBackToReport = useCallback(() => {
    openPane({
      kind: "task_report",
      fromRightDock: true,
      payload: { projectId, taskId },
    });
    closeTab();
  }, [closeTab, openPane, projectId, taskId]);

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "在主区打开任务报告",
      onClick: () => {
        openTaskReport(taskId, projectId ?? undefined, {
          navigationMode: "drill",
          target: "center",
          workItemId: structuredReport?.workItemId ?? undefined,
        });
        closeTab();
      },
    },
    onRefresh: () => {
      void loadManifest();
      setRefreshNonce((n) => n + 1);
    },
    overflowItems: [
      {
        id: "toggle-wrap",
        label: wrapLines ? "关闭自动换行" : "开启自动换行",
        icon: "file-text",
        onSelect: () => setWrapLines((v) => !v),
      },
      {
        id: "copy-path",
        label: "复制文件路径",
        icon: "copy",
        onSelect: () => {
          void navigator.clipboard?.writeText(filePath);
        },
      },
      {
        id: "back-to-report",
        label: "返回任务报告",
        icon: "arrow-left",
        testId: "drawer-diff-back-to-report",
        onSelect: handleBackToReport,
      },
    ],
  });

  if (!projectId) {
    return (
      <div className="p-6 text-center text-xs gs-text-muted">
        缺少项目上下文，无法加载文件变更 Diff。
      </div>
    );
  }

  return (
    <div
      data-testid="right-dock-file-diff-pane"
      className="flex flex-1 min-h-0 min-w-0 w-full max-w-full flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <TaskReportFileDiffPanel
        projectId={projectId}
        taskId={taskId}
        filePath={filePath}
        files={files}
        refreshNonce={refreshNonce}
        compactDock
        wrapLinesOverride={wrapLines}
        onWrapLinesChange={setWrapLines}
        onSelectFile={(file) =>
          updateTab({
            title: splitDiffFilePath(file.path).name || file.path,
            payloadPatch: { filePath: file.path },
          })
        }
        onBackToReport={handleBackToReport}
      />
    </div>
  );
}
