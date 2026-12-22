import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
} from "../../lib/api";
import { reconcileReportChangedFiles } from "../../lib/report-diff-utils";
import type {
  RightDockPaneRenderContext,
  TaskReportPanePayload,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { useStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { InspectorTaskReportBody } from "../InspectorTaskReportBody";
import {
  FocusedTaskHeaderBanner,
  useDrawerQuoteToChat,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";

export function TaskReportRightDockPane({
  payload,
  openPane,
  updateTab,
  closeDock,
  isMobileViewport,
}: RightDockPaneRenderContext<TaskReportPanePayload>) {
  const {
    activeTab,
    openTaskReport,
    openKnowledgeDoc,
    openProjectView,
    closeRightDock,
  } = useStudio();
  const { projectId, project } = useResolvedDockProject(payload.projectId);
  const isInGlobalView =
    activeTab === "global_board" ||
    activeTab === "global_chat" ||
    activeTab === "global_home";
  const taskId = payload.taskId;
  const {
    sortedJobs,
    ticketById,
    mergeByTicketId,
    schedulingTickets,
    version,
    loadState,
  } = useProjectTaskData(projectId);
  const handleQuoteToChat = useDrawerQuoteToChat(projectId);
  const { scrollRef } = useScrollFeather<HTMLDivElement>();

  const [structuredReport, setStructuredReport] =
    useState<TaskReportRecord | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [diffManifest, setDiffManifest] =
    useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiffFiles, setLoadingDiffFiles] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const reportSeqRef = useRef(0);
  const diffSeqRef = useRef(0);

  const job = useMemo(
    () => sortedJobs.find((j) => j.id === taskId) ?? null,
    [sortedJobs, taskId],
  );
  const ticket = ticketById.get(taskId) ?? null;
  const mergeItem = mergeByTicketId.get(taskId) ?? null;

  const loadStructuredReport = useCallback(async () => {
    if (!projectId || !taskId || typeof api.getProjectTaskReport !== "function") {
      setStructuredReport(null);
      return;
    }
    const seq = ++reportSeqRef.current;
    setLoadingReport(true);
    try {
      const res = await api.getProjectTaskReport(projectId, taskId);
      if (reportSeqRef.current !== seq) return;
      setStructuredReport((prev) => preserveIfUnchanged(prev, res?.report ?? null));
    } catch {
      // Preserve previously loaded report across transient HTTP errors/flickers
      if (reportSeqRef.current === seq) {
        setStructuredReport((prev) => (prev?.taskId === taskId ? prev : null));
      }
    } finally {
      if (reportSeqRef.current === seq) {
        setLoadingReport(false);
      }
    }
  }, [projectId, taskId]);

  const loadDiffFiles = useCallback(async () => {
    if (!projectId || !taskId || typeof api.getTaskReportDiffFiles !== "function") {
      setDiffManifest(null);
      return;
    }
    const seq = ++diffSeqRef.current;
    setLoadingDiffFiles(true);
    try {
      const res = await api.getTaskReportDiffFiles(projectId, taskId);
      if (diffSeqRef.current !== seq) return;
      setDiffManifest((prev) => preserveIfUnchanged(prev, res ?? null));
    } catch {
      if (diffSeqRef.current === seq) {
        setDiffManifest((prev) => (prev?.taskId === taskId ? prev : null));
      }
    } finally {
      if (diffSeqRef.current === seq) {
        setLoadingDiffFiles(false);
      }
    }
  }, [projectId, taskId]);

  useEffect(() => {
    void loadStructuredReport();
    void loadDiffFiles();
  }, [loadStructuredReport, loadDiffFiles, version]);

  useEffect(() => {
    const resolvedTitle = job?.taskTitle ?? ticket?.title ?? structuredReport?.title;
    if (resolvedTitle) {
      updateTab({ title: resolvedTitle });
    }
  }, [job?.taskTitle, structuredReport?.title, ticket?.title, updateTab]);

  const reconciledDiffFiles = useMemo(
    () =>
      reconcileReportChangedFiles(
        structuredReport?.taskId === taskId
          ? (structuredReport.implementation?.changedFiles ?? [])
          : [],
        diffManifest?.taskId === taskId ? diffManifest : null,
      ),
    [diffManifest, structuredReport, taskId],
  );

  const liveActivity = ticket?.liveActivity ?? job?.liveActivity ?? null;

  return (
    <div
      data-testid="right-dock-task-report-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
      <FocusedTaskHeaderBanner
        projectId={projectId}
        projectName={project?.name ?? null}
        showGlobalProjectActions={isInGlobalView}
        taskId={taskId}
        job={job}
        ticket={ticket}
        mergeItem={mergeItem}
        schedulingTickets={schedulingTickets}
        liveActivity={liveActivity}
        report={structuredReport}
        onRefresh={() => {
          void loadState();
          void loadStructuredReport();
          void loadDiffFiles();
        }}
        onEnterProject={
          projectId
            ? () => {
                openProjectView(projectId, "chat", { navigationMode: "drill" });
                closeRightDock();
              }
            : undefined
        }
        onOpenWorkerTab={(tid) =>
          openPane({
            kind: "worker_session",
            singletonKey: `worker:${tid}`,
            payload: { projectId, jobId: tid },
          })
        }
        onOpenTraceTab={(tid) =>
          openPane({
            kind: "trace",
            payload: {
              projectId,
              jobId: tid,
              capsuleMessageId: payload.capsuleMessageId ?? job?.dispatchMessageId ?? null,
            },
          })
        }
        onOpenPreview={
          projectId
            ? () => {
                openPane({
                  kind: "game_preview",
                  singletonKey: `preview:${projectId}`,
                  payload: { projectId },
                });
              }
            : undefined
        }
        onActionError={setActionError}
      />

      {actionError && (
        <div className="gs-callout gs-callout-danger mx-4 mt-2.5 rounded-xl px-3 py-2 text-xs">
          {actionError}
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4"
      >
        <InspectorTaskReportBody
          projectId={projectId}
          taskId={taskId}
          job={job}
          structuredReport={structuredReport}
          loadingStructuredReport={loadingReport}
          liveActivity={liveActivity}
          diffFiles={reconciledDiffFiles}
          diffTotals={diffManifest?.taskId === taskId ? diffManifest.totals : null}
          diffUnavailableReason={
            diffManifest?.taskId === taskId ? diffManifest.unavailableReason : null
          }
          loadingDiffFiles={loadingDiffFiles}
          onOpenFileDiff={(file) =>
            openPane({
              kind: "file_diff",
              singletonKey: `diff:${taskId}`,
              payload: { projectId, taskId, filePath: file.path },
            })
          }
          onOpenLiveSession={() =>
            openPane({
              kind: "worker_session",
              singletonKey: `worker:${taskId}`,
              payload: { projectId, jobId: taskId },
            })
          }
          onOpenFullTaskReport={openTaskReport}
          onOpenRelatedTaskReport={(tid) =>
            openPane({
              kind: "task_report",
              singletonKey: `report:${tid}`,
              payload: { projectId, taskId: tid },
            })
          }
          onOpenKnowledgeDoc={(docPath) =>
            openKnowledgeDoc(docPath, projectId ?? undefined)
          }
          onOpenCoordinatorChat={() => {
            if (!projectId) return;
            openProjectView(projectId, "chat", { navigationMode: "drill" });
            if (isMobileViewport) closeDock();
          }}
          onOpenWorkerSession={(tid) =>
            openPane({
              kind: "worker_session",
              singletonKey: `worker:${tid}`,
              payload: { projectId, jobId: tid },
            })
          }
          onQuoteToChat={handleQuoteToChat}
          onOpenPreview={
            projectId
              ? () => {
                  openPane({
                    kind: "game_preview",
                    singletonKey: `preview:${projectId}`,
                    payload: { projectId },
                  });
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
