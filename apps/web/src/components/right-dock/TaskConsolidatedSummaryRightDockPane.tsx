import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildTaskArtifactViewModel,
  deriveTaskLifecycleStage,
  type TaskArtifactOpenTarget,
  type TaskLifecycleStage,
  type WorkItemDetail,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import type {
  RightDockPaneRenderContext,
  TaskSummaryPanePayload,
} from "../../lib/right-dock";
import { resolveTaskArtifactMediaUrl } from "../../lib/task-artifact-media";
import { useOptionalStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { TaskConsolidatedSummaryCard } from "../v3/board/TaskConsolidatedSummaryCard";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

/**
 * 辅助面板中的纯引用式汇总验收报告视图：
 * 仅展示总体结论、真实门禁灯与可链式钻取的引用卡片（C5）。
 */
export function TaskConsolidatedSummaryRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<TaskSummaryPanePayload>) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviewComment, setReviewComment] = useState("");
  const seqRef = useRef(0);
  const workItemsVersion = studio?.workItemsVersionByProject?.[payload.projectId] ?? 0;

  const load = useCallback(async () => {
    if (!payload.projectId || !payload.itemId) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getWorkItemDetail(payload.projectId, payload.itemId, {
        includeDiff: true,
      });
      if (seqRef.current !== seq) return;
      setDetail(res);
    } catch (err) {
      if (seqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "加载汇总验收报告失败");
    } finally {
      if (seqRef.current === seq) setLoading(false);
    }
  }, [payload.itemId, payload.projectId]);

  useEffect(() => {
    void load();
  }, [load, workItemsVersion]);

  useEffect(() => {
    if (detail?.item) {
      updateTab({ title: `汇总 · ${formatWorkItemKey(detail.item)}` });
    }
  }, [detail?.item, updateTab]);

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "在任务中打开",
      onClick: () => {
        v3?.enterProjectTasks?.(payload.projectId, {
          navigationMode: "drill",
          itemId: payload.itemId,
        });
        closeTab();
      },
    },
    onRefresh: () => void load(),
    refreshing: loading,
    overflowItems: [],
  });

  const viewModel = useMemo(() => {
    if (!detail) return null;
    return buildTaskArtifactViewModel({
      projectId: payload.projectId,
      detail,
      resolveMediaUrl: (rawPath) => resolveTaskArtifactMediaUrl(payload.projectId, rawPath),
    });
  }, [detail, payload.projectId]);

  const isReviewing = useMemo(() => {
    if (!detail?.item) return false;
    const lifecycle = deriveTaskLifecycleStage({
      status: detail.item.status,
      lifecycleStage: detail.item.lifecycleStage,
      actualStartAt: detail.item.actualStartAt,
      archivedAt: detail.item.archivedAt,
      needsYouPayload: detail.item.needsYouPayload,
      linkedTickets: detail.linkedTickets.map((t) => ({
        status: t.status,
        ticketStatus: t.ticketStatus,
        hasReport: t.hasReport,
        telemetry: t.telemetry,
        errorCategory: t.errorCategory,
      })),
      explorePlans: detail.linkedExplorePlans,
      hasPlan: detail.item.hasPlan || (detail.linkedExplorePlans?.length ?? 0) > 0,
      explorePlanIds: detail.item.explorePlanIds,
      reportCount: detail.linkedReports?.length ?? detail.item.reportCount ?? 0,
    });
    return Boolean(detail.item.isPendingReview || lifecycle.stage === "reviewing");
  }, [detail]);

  const handleReviewDecision = useCallback(
    async (
      toStatus: WorkItemStatus,
      fallbackReason: string,
      lifecycleStage: TaskLifecycleStage,
    ) => {
      if (!detail?.item) return;
      const note = reviewComment.trim();
      const combined = note ? `${fallbackReason}：${note}` : fallbackReason;
      setBusy(true);
      setError(null);
      try {
        if (note && typeof api.addWorkItemComment === "function") {
          await api.addWorkItemComment(payload.projectId, detail.item.id, combined);
        }
        await api.transitionWorkItem(payload.projectId, detail.item.id, {
          expectedVersion: detail.item.version,
          toStatus,
          reason: combined,
          lifecycleStage,
        });
        setReviewComment("");
        setReviseOpen(false);
        studio?.bumpWorkItemsVersion?.(payload.projectId);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "提交验收结果失败");
      } finally {
        setBusy(false);
      }
    },
    [detail?.item, load, payload.projectId, reviewComment, studio],
  );

  const handleOpenTarget = useCallback(
    (target: TaskArtifactOpenTarget) => {
      switch (target.kind) {
        case "knowledge_doc":
          openPane({
            kind: "knowledge_doc",
            title: target.title,
            payload: { projectId: target.projectId, path: target.path, title: target.title },
            fromRightDock: true,
          });
          break;
        case "creative_plan":
          openPane({
            kind: "creative_plan",
            title: target.title,
            payload: { projectId: target.projectId, planId: target.planId },
            fromRightDock: true,
          });
          break;
        case "image_viewer":
          openPane({
            kind: "image_viewer",
            singletonKey: `image:${target.sourcePath ?? target.src}`,
            title: target.title ?? "图片预览",
            payload: {
              src: target.src,
              rawSrc: target.src,
              alt: target.title ?? "美术产出",
              title: target.title,
              sourcePath: target.sourcePath,
              sourceLabel: target.sourceLabel,
              gallery: target.gallery?.map((g) => ({
                id: g.id,
                src: g.src,
                alt: g.alt,
                title: g.title,
                sourcePath: g.sourcePath,
                sourceLabel: g.sourceLabel,
              })),
            },
            fromRightDock: true,
          });
          break;
        case "task_report":
          openPane({
            kind: "task_report",
            title: target.title,
            payload: { projectId: target.projectId, taskId: target.taskId },
            fromRightDock: true,
          });
          break;
        case "worker_session":
          openPane({
            kind: "worker_session",
            title: target.title,
            payload: { projectId: target.projectId, jobId: target.jobId },
            fromRightDock: true,
          });
          break;
        case "work_item":
          openPane({
            kind: "work_item",
            title: target.title,
            payload: { projectId: target.projectId, itemId: target.itemId },
            fromRightDock: true,
          });
          break;
        case "external_url":
          openPane({
            kind: "browser",
            title: target.title,
            payload: { url: target.url, title: target.title },
            fromRightDock: true,
          });
          break;
        default:
          break;
      }
    },
    [openPane],
  );

  return (
    <div
      data-testid="task-summary-right-dock-pane"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <div className="flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain gs-scroll-pane px-4 py-4">
        {loading && !detail ? (
          <div className="py-10 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            正在汇聚任务验收引用…
          </div>
        ) : error ? (
          <div className="rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
            {error}
          </div>
        ) : viewModel?.consolidatedSummary ? (
          <TaskConsolidatedSummaryCard
            summary={viewModel.consolidatedSummary}
            variant="panel"
            onOpenTarget={handleOpenTarget}
          />
        ) : (
          <EmptyState
            icon="clipboard-check"
            title="暂无可汇总的验收引用"
            description="当任务关联策划案、技术方案、美术产出、多子任务或 QA 报告后，此处会自动聚合纯引用验收总览。"
          />
        )}
      </div>

      {isReviewing && detail?.item ? (
        <footer
          data-testid="task-summary-review-actions"
          className="gs-hairline-t shrink-0 space-y-2 bg-[var(--sidebar,var(--gs-sidebar))] px-4 py-3"
        >
          {reviseOpen ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                data-testid="task-summary-review-comment"
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="填写退回修改意见…"
                className="h-[28px] min-w-0 flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setReviseOpen(false)}
              >
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                testId="task-summary-review-revise"
                onClick={() =>
                  void handleReviewDecision("in_progress", "退回修改", "executing")
                }
              >
                提交退回
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                当前任务待审阅验收
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  testId="task-summary-request-changes-btn"
                  onClick={() => setReviseOpen(true)}
                >
                  退回修改
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  testId="task-summary-approve-btn"
                  onClick={() =>
                    void handleReviewDecision("done", "Owner 确认验收完成", "completed")
                  }
                >
                  确认完成
                </Button>
              </div>
            </div>
          )}
        </footer>
      ) : null}
    </div>
  );
}
