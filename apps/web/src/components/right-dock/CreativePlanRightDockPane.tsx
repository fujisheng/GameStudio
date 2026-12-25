import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isExplorePlanConverted, type ExplorePlan } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { selectCurrentTaskJobs } from "../../lib/inspector-focus";
import type {
  CreativePlanPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { useStudio } from "../../lib/store";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import {
  ExplorePlanPanel,
  type ExplorePlanExpandedTicketSummary,
} from "../ExplorePlanPanel";
import {
  useDrawerQuoteToChat,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

export function CreativePlanRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<CreativePlanPanePayload>) {
  const {
    openCreativeReport,
    dispatchVersionByProject,
    bumpProjectDispatchVersion,
  } = useStudio();
  const { projectId } = useResolvedDockProject(payload.projectId);
  const { sortedJobs, ticketById, mergeByTicketId } = useProjectTaskData(projectId);
  const planId = payload.planId;
  const version = projectId ? (dispatchVersionByProject[projectId] ?? 0) : 0;
  const handleQuoteToChat = useDrawerQuoteToChat(projectId);
  const { scrollRef } = useScrollFeather<HTMLDivElement>();

  const [plan, setPlan] = useState<ExplorePlan | null>(null);
  const [expandedTickets, setExpandedTickets] = useState<
    ExplorePlanExpandedTicketSummary[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  const loadPlan = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      let resolvedPlan: ExplorePlan | null = null;
      let resolvedTickets: ExplorePlanExpandedTicketSummary[] = [];
      if (planId && typeof api.getExplorePlan === "function") {
        try {
          const res = await api.getExplorePlan(projectId, planId);
          resolvedPlan = res?.plan ?? null;
          resolvedTickets = res?.expandedTickets ?? [];
        } catch {
          resolvedPlan = null;
        }
      }
      if (!resolvedPlan && typeof api.getProjectHarnessState === "function") {
        const harness = await api.getProjectHarnessState(projectId);
        const found =
          (planId
            ? (harness?.plans ?? []).find((p) => p.id === planId)
            : null) ??
          harness?.activePlan ??
          (harness?.plans ?? [])[0] ??
          null;
        resolvedPlan = found;
        resolvedTickets =
          found && harness?.expandedTicketsByPlanId
            ? (harness.expandedTicketsByPlanId[found.id] ?? [])
            : [];
      }
      if (reqSeqRef.current !== seq) return;
      if (resolvedPlan) {
        setPlan((prev) => preserveIfUnchanged(prev, resolvedPlan));
        setExpandedTickets((prev) => preserveIfUnchanged(prev, resolvedTickets));
      } else {
        setPlan((prev) => (prev && (!planId || prev.id === planId) ? prev : null));
      }
    } catch (err) {
      if (reqSeqRef.current === seq) {
        setError(err instanceof Error ? err.message : "加载创意方案失败");
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [planId, projectId]);

  const currentTaskJobs = useMemo(
    () =>
      selectCurrentTaskJobs(sortedJobs, {
        selectedCapsuleId: null,
        ticketById,
        mergeByTicketId,
      }),
    [mergeByTicketId, sortedJobs, ticketById],
  );
  const latestTaskId = currentTaskJobs[0]?.id ?? sortedJobs[0]?.id ?? null;

  useEffect(() => {
    void loadPlan();
  }, [loadPlan, version]);

  useEffect(() => {
    if (plan?.title) {
      updateTab({ title: plan.title });
    }
  }, [plan?.title, updateTab]);

  useRegisterRightDockShell(tab.id, {
    openInMain:
      projectId && plan
        ? {
            label: "全屏查看创意方案",
            onClick: () =>
              openCreativeReport?.(plan.id, projectId, {
                mode: "fullpage",
                navigationMode: "drill",
              }),
          }
        : null,
    onRefresh: () => void loadPlan(),
    refreshing: loading,
  });

  return (
    <div
      ref={scrollRef}
      data-testid="right-dock-creative-plan-pane"
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {error && (
        <div className="gs-callout gs-callout-danger mb-3 rounded-xl px-3 py-2 text-xs">
          {error}
        </div>
      )}
      {loading && !plan ? (
        <div className="py-10 text-center text-xs gs-text-muted">
          正在加载创意方案…
        </div>
      ) : !plan ? (
        <div className="py-10 text-center text-xs gs-text-muted">
          未找到该创意报告（{planId}）。
        </div>
      ) : (
        <ExplorePlanPanel
          plan={plan}
          projectId={projectId ?? undefined}
          layout="drawer"
          busy={busy}
          refreshTrigger={version}
          expandedTickets={expandedTickets}
          onOpenFullPage={
            projectId
              ? () =>
                  openCreativeReport?.(plan.id, projectId, {
                    mode: "fullpage",
                    navigationMode: "drill",
                  })
              : undefined
          }
          onOpenTicket={(tid) =>
            openPane({
              kind: "task_report",
              fromRightDock: true,
              payload: { projectId, taskId: tid },
            })
          }
          hasTaskReports={sortedJobs.length > 0}
          onViewTaskReports={() => {
            if (latestTaskId) {
              openPane({
                kind: "task_report",
                fromRightDock: true,
                payload: { projectId, taskId: latestTaskId },
              });
              return;
            }
            openPane({
              kind: "project_overview",
              fromRightDock: true,
              payload: { projectId },
            });
          }}
          onAnnotationsChanged={() => {
            if (projectId) bumpProjectDispatchVersion(projectId);
          }}
          onQuoteToChat={handleQuoteToChat}
          onToggleTask={async (taskKey, nextSelected) => {
            if (!projectId || typeof api.updateExplorePlan !== "function") return;
            setBusy(true);
            try {
              const nextTasks = plan.tasks.map((t) =>
                t.key === taskKey ? { ...t, selected: nextSelected } : t,
              );
              const res = await api.updateExplorePlan(projectId, plan.id, {
                tasks: nextTasks,
              });
              setPlan(res.plan);
            } finally {
              setBusy(false);
            }
          }}
          onUpdateQuestions={async (nextQuestions) => {
            if (!projectId || typeof api.updateExplorePlan !== "function") return;
            const res = await api.updateExplorePlan(projectId, plan.id, {
              openQuestions: nextQuestions,
            });
            setPlan(res.plan);
          }}
          onRevise={async (input) => {
            if (!projectId || typeof api.reviseExplorePlan !== "function") return;
            setBusy(true);
            try {
              const res = await api.reviseExplorePlan(projectId, plan.id, input);
              setPlan(res.plan);
              bumpProjectDispatchVersion(projectId);
            } finally {
              setBusy(false);
            }
          }}
          onExpand={async () => {
            if (!projectId || typeof api.expandExplorePlan !== "function") return;
            setBusy(true);
            try {
              const res = await api.expandExplorePlan(projectId, plan.id);
              setPlan(res.plan);
              bumpProjectDispatchVersion(projectId);
              if (isExplorePlanConverted(res.plan)) {
                openPane({
                  kind: "project_overview",
                  fromRightDock: true,
                  payload: { projectId },
                });
              }
            } finally {
              setBusy(false);
            }
          }}
          onSave={async () => {
            if (!projectId || typeof api.saveExplorePlan !== "function") return;
            setBusy(true);
            try {
              const res = await api.saveExplorePlan(projectId, plan.id);
              setPlan(res.plan);
              bumpProjectDispatchVersion(projectId);
            } finally {
              setBusy(false);
            }
          }}
          onSkip={async () => {
            if (
              !projectId ||
              typeof api.skipExplorePlanToDispatch !== "function"
            ) {
              return;
            }
            setBusy(true);
            try {
              await api.skipExplorePlanToDispatch(projectId, plan.id);
              bumpProjectDispatchVersion(projectId);
              closeTab();
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}
