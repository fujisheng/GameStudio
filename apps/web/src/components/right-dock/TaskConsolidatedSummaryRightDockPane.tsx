import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildTaskArtifactViewModel,
  type TaskArtifactOpenTarget,
  type WorkItemDetail,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import type {
  RightDockPaneRenderContext,
  TaskSummaryPanePayload,
} from "../../lib/right-dock";
import { resolveMediaUrl } from "../../lib/runtime";
import { useOptionalStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { TaskConsolidatedSummaryCard } from "../v3/board/TaskConsolidatedSummaryCard";
import { EmptyState } from "../ui/EmptyState";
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
      resolveMediaUrl: (rawPath) => resolveMediaUrl(rawPath) ?? rawPath,
    });
  }, [detail, payload.projectId]);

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
      className="flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain gs-scroll-pane px-4 py-4 bg-[var(--page-canvas,var(--gs-surface))]"
    >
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
  );
}
