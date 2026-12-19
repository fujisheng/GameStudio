import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import { StudioIcon } from "./icons";
import type { Project } from "@gamestudio/protocol";
import {
  api,
  type BlockerInboxItem,
  type DispatchMessage,
  type DispatchOverview,
  type GateInboxItem,
  type ProjectDispatchThread,
  type StudioGlobalBoardResponse,
  type StudioGlobalBoardTaskItem,
} from "../lib/api";
import {
  extractDecisionContextSnippet,
  formatCompactRelativeTime,
  formatTaskLiveSignalLine,
  getTaskRowStatusMeta,
  sortAndFilterHomeTasks,
  type MobileHomeTaskFilter,
} from "../lib/mobile-home-presenter";
import { triggerHapticFeedback } from "../lib/runtime";
import { useScrollFeather } from "../lib/use-scroll-feather";
import type {
  ProjectViewMode,
  SettingsSection,
  StudioTab,
} from "../lib/store";

export interface MobileGlobalHomeViewProps {
  projects: Project[];
  dispatchOverview: DispatchOverview;
  inbox: { blockers: BlockerInboxItem[]; gates: GateInboxItem[] };
  studioSkillsCount: number;
  globalBoardVersion: number;
  globalThreadBusy?: boolean;
  onOpenDrawer: () => void;
  onSetActiveTab: (tab: StudioTab) => void;
  onOpenSettings: (section: SettingsSection, anchorId?: string | null) => void;
  onOpenProjectView: (projectId: string, mode: ProjectViewMode) => void;
  onInspectTask?: (task: StudioGlobalBoardTaskItem) => void;
  onBumpGlobalDispatchVersion: () => void;
  onMarkDecisionResolved: (
    projectId: string,
    messageId: string,
    resolvedMessage?: DispatchMessage | null,
    thread?: ProjectDispatchThread | null,
  ) => void;
  onRefreshRuntimeAndDispatch: () => Promise<void>;
}

const HOME_FILTER_OPTIONS: ReadonlyArray<{
  key: MobileHomeTaskFilter;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "active", label: "进行中" },
  { key: "done", label: "已完成" },
];

export function MobileGlobalHomeView({
  projects,
  dispatchOverview,
  inbox,
  studioSkillsCount,
  globalBoardVersion,
  globalThreadBusy = false,
  onOpenDrawer,
  onSetActiveTab,
  onOpenSettings,
  onOpenProjectView,
  onInspectTask,
  onBumpGlobalDispatchVersion,
  onMarkDecisionResolved,
  onRefreshRuntimeAndDispatch,
}: MobileGlobalHomeViewProps) {
  const [board, setBoard] = useState<StudioGlobalBoardResponse | null>(null);
  const [taskFilter, setTaskFilter] = useState<MobileHomeTaskFilter>("all");
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [resolvingDecisionId, setResolvingDecisionId] = useState<string | null>(
    null,
  );
  const [triageError, setTriageError] = useState<string | null>(null);
  const { scrollRef: hubScrollRef } = useScrollFeather<HTMLDivElement>();

  useEffect(() => {
    let cancelled = false;
    api
      .getGlobalDispatchBoard({ status: "all", recentDoneLimit: 4, limit: 20 })
      .then((res) => {
        if (
          !cancelled &&
          res &&
          Array.isArray(res.tasks) &&
          res.totals &&
          typeof res.totals.runningCount === "number"
        ) {
          setBoard(res);
        }
      })
      .catch(() => {
        // Fallback smoothly to dispatchOverview summary when board is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [globalBoardVersion, dispatchOverview]);

  const pendingDecisions = dispatchOverview.pendingDecisions ?? [];
  const pendingEvolutions = dispatchOverview.pendingEvolutions ?? [];
  const legacyCount = inbox.blockers.length + inbox.gates.length;
  const triageCount =
    pendingDecisions.length +
    (dispatchOverview.pendingEvolutionCount ?? pendingEvolutions.length) +
    legacyCount;

  const runningCount = useMemo(() => {
    if (typeof board?.totals?.runningCount === "number") {
      return board.totals.runningCount;
    }
    if (typeof dispatchOverview?.runningCount === "number") {
      return dispatchOverview.runningCount;
    }
    const projectsList = Array.isArray(dispatchOverview?.projects)
      ? dispatchOverview.projects
      : [];
    return projectsList.reduce(
      (acc, p) => acc + (p.runningCount ?? p.activeWorkersCount ?? 0),
      0,
    );
  }, [board, dispatchOverview]);

  const allBoardTasks = useMemo(
    () => (Array.isArray(board?.tasks) ? board.tasks : []),
    [board],
  );

  const hasBothTaskGroups = useMemo(() => {
    const hasActive = allBoardTasks.some(
      (t) =>
        t.status === "running" ||
        t.status === "starting" ||
        t.status === "needs_input" ||
        t.status === "failed" ||
        t.status === "queued",
    );
    const hasDone = allBoardTasks.some(
      (t) => t.status === "done" || t.status === "stopped",
    );
    return hasActive && hasDone;
  }, [allBoardTasks]);

  useEffect(() => {
    if (!hasBothTaskGroups && taskFilter !== "all") {
      setTaskFilter("all");
    }
  }, [hasBothTaskGroups, taskFilter]);

  const liveTasks = useMemo(
    () => sortAndFilterHomeTasks(allBoardTasks, taskFilter).slice(0, 6),
    [allBoardTasks, taskFilter],
  );

  const topDecision = pendingDecisions[0] ?? null;
  const topDecisionSnippet = topDecision
    ? extractDecisionContextSnippet(topDecision.title, topDecision.question)
    : null;
  const topDecisionAge = topDecision
    ? formatCompactRelativeTime(topDecision.createdAt)
    : "";

  const handleQuickResolve = async (choiceLabel: string) => {
    if (!topDecision || resolvingDecisionId) {
      return;
    }
    setResolvingDecisionId(topDecision.messageId);
    setTriageError(null);
    void triggerHapticFeedback("selection");
    try {
      const isGlobal =
        topDecision.scope === "global" ||
        topDecision.projectId === "__studio_global__";
      if (isGlobal) {
        await api.resolveGlobalDispatchDecision(topDecision.messageId, {
          choice: choiceLabel,
        });
        onMarkDecisionResolved(
          "__studio_global__",
          topDecision.messageId,
          null,
          null,
        );
      } else {
        const res = await api.resolveDispatchDecision(
          topDecision.projectId,
          topDecision.messageId,
          { choice: choiceLabel },
        );
        onMarkDecisionResolved(
          topDecision.projectId,
          topDecision.messageId,
          res.message,
          res.thread as ProjectDispatchThread,
        );
      }
      await onRefreshRuntimeAndDispatch();
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : "提交决策失败");
    } finally {
      setResolvingDecisionId(null);
    }
  };

  const handleSendGlobal = async () => {
    const trimmed = composerText.trim();
    if (!trimmed || sending) {
      return;
    }
    setSending(true);
    setSendError(null);
    void triggerHapticFeedback("light");
    try {
      await api.sendGlobalDispatchMessage({
        text: trimmed,
        targetProjectIds: [],
        attachmentIds: [],
      });
      setComposerText("");
      onBumpGlobalDispatchVersion();
      onSetActiveTab("global_chat");
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : "发送全局指令失败，请重试",
      );
      void triggerHapticFeedback("warning");
    } finally {
      setSending(false);
    }
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSendGlobal();
    }
  };

  return (
    <div
      data-testid="mobile-global-home"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-bg)]"
    >
      {/* Scrollable Global Hub Content */}
      <div
        ref={hubScrollRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather"
      >
        <div className="mx-auto w-full max-w-2xl px-3.5 pt-3 pb-3 space-y-3">
          {/* Unified 3-Segment Pulse Strip */}
          <div
            data-testid="mobile-pulse-strip"
            className="gs-mobile-pulse-strip grid grid-cols-3 rounded-[14px] border divide-x divide-[var(--gs-hairline)] overflow-hidden"
          >
            <button
              type="button"
              data-testid="global-pulse-running"
              onClick={() => {
                void triggerHapticFeedback("selection");
                onSetActiveTab("global_board");
              }}
              className="flex flex-col items-stretch overflow-hidden gap-0.5 px-3 py-2 text-left transition hover:bg-[var(--gs-accent-soft)] active:bg-[var(--gs-accent-soft)]"
            >
              <span className="flex items-center gap-1.5 text-[11px] gs-text-muted">
                {runningCount > 0 ? (
                  <span className="gs-dot gs-dot-success gs-dot-breathe h-1.5 w-1.5" />
                ) : (
                  <StudioIcon name="activity" size="xs" tone="muted" />
                )}
                <span className="truncate">进行中</span>
              </span>
              <span
                className={`text-[18px] font-semibold tracking-[-0.02em] tabular-nums ${
                  runningCount > 0 ? "text-[var(--gs-text)]" : "gs-text-muted"
                }`}
              >
                {runningCount}
              </span>
            </button>

            <button
              type="button"
              data-testid="global-pulse-triage"
              onClick={() => {
                void triggerHapticFeedback("selection");
                onSetActiveTab("triage");
              }}
              className="flex flex-col items-stretch overflow-hidden gap-0.5 px-3 py-2 text-left transition hover:bg-[var(--gs-accent-soft)] active:bg-[var(--gs-accent-soft)]"
            >
              <span className="flex items-center gap-1.5 text-[11px] gs-text-muted">
                {triageCount > 0 ? (
                  <span className="gs-dot gs-dot-warning h-1.5 w-1.5" />
                ) : (
                  <StudioIcon name="zap" size="xs" tone="muted" />
                )}
                <span className="truncate">待拍板</span>
              </span>
              <span
                className={`text-[18px] font-semibold tracking-[-0.02em] tabular-nums ${
                  triageCount > 0
                    ? "gs-status-text-warning"
                    : "gs-text-muted"
                }`}
              >
                {triageCount}
              </span>
            </button>

            <button
              type="button"
              data-testid="global-pulse-projects"
              onClick={() => {
                void triggerHapticFeedback("selection");
                onOpenDrawer();
              }}
              className="flex flex-col items-stretch overflow-hidden gap-0.5 px-3 py-2 text-left transition hover:bg-[var(--gs-accent-soft)] active:bg-[var(--gs-accent-soft)]"
            >
              <span className="flex items-center gap-1.5 text-[11px] gs-text-muted">
                <StudioIcon name="layers" size="xs" tone="muted" />
                <span className="truncate">项目</span>
              </span>
              <span className="text-[18px] font-semibold tracking-[-0.02em] tabular-nums text-[var(--gs-text)]">
                {projects.length}
              </span>
            </button>
          </div>

          {/* Pending Decision Section */}
          <div>
            {triageCount > 0 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="text-[11.5px] font-semibold tracking-[0.02em] gs-text-muted">
                    待拍板 ({triageCount})
                  </span>
                  <button
                    type="button"
                    data-testid="global-home-all-triage"
                    onClick={() => onSetActiveTab("triage")}
                    className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                  >
                    <span>全部 {triageCount} 项</span>
                    <StudioIcon name="chevron-right" size="xs" />
                  </button>
                </div>

                {topDecision ? (
                  <div
                    data-testid="global-home-triage-card"
                    className="gs-editorial-card gs-editorial-card-warning rounded-[14px] p-3 pl-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px] truncate max-w-[160px]">
                          {topDecision.scope === "global" ||
                          topDecision.projectId === "__studio_global__"
                            ? "工作室通用"
                            : topDecision.projectName}
                        </span>
                        {topDecisionAge && (
                          <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
                            {topDecisionAge}
                          </span>
                        )}
                      </div>
                      <span className="gs-badge gs-badge-warning px-2 py-0.5 text-[11px] shrink-0">
                        待拍板
                      </span>
                    </div>
                    <div className="text-[13.5px] font-semibold leading-snug text-[var(--gs-text)] line-clamp-2">
                      {topDecision.title}
                    </div>
                    {topDecisionSnippet && (
                      <p
                        data-testid="global-home-triage-context"
                        className="text-[12px] leading-snug text-[var(--gs-text-secondary)] line-clamp-1"
                      >
                        {topDecisionSnippet}
                      </p>
                    )}
                    {triageError && (
                      <div className="text-[11px] gs-status-text-danger">
                        {triageError}
                      </div>
                    )}
                    {!topDecision.mergeQueueDecision &&
                    topDecision.options.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {topDecision.options.slice(0, 3).map((opt, idx) => (
                          <button
                            key={opt.id || opt.label}
                            type="button"
                            disabled={
                              resolvingDecisionId === topDecision.messageId
                            }
                            onClick={() => void handleQuickResolve(opt.label)}
                            className={`${
                              idx === 0 ? "gs-btn-primary" : "gs-btn-ghost"
                            } rounded-[10px] border px-2.5 py-1.5 text-[11.5px] transition disabled:opacity-50`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => onSetActiveTab("triage")}
                          className="gs-btn-primary rounded-[10px] px-3 py-1.5 text-[11.5px] font-semibold"
                        >
                          前往处理
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="global-home-triage-card"
                    onClick={() => onSetActiveTab("triage")}
                    className="gs-editorial-card gs-editorial-card-warning flex w-full items-center justify-between gap-2 rounded-[14px] p-3 pl-4 text-left"
                  >
                    <span className="text-[13px] font-medium text-[var(--gs-text)]">
                      {triageCount} 项审批待处理
                    </span>
                    <span className="gs-badge gs-badge-warning px-2 py-0.5 text-[11px] shrink-0">
                      待拍板
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="global-home-triage-empty"
                className="flex items-center justify-between gap-2 px-1 py-0.5 text-[11.5px] gs-text-muted"
              >
                <span className="inline-flex items-center gap-1.5">
                  <StudioIcon name="check-circle" size="xs" tone="muted" />
                  <span>暂无待拍板</span>
                </span>
                {(board?.totals?.doneTodayCount ?? 0) > 0 && (
                  <span className="tabular-nums">
                    今日完成 {board!.totals.doneTodayCount}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Global Task Dynamic Feed */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[11.5px] font-semibold tracking-[0.02em] gs-text-muted shrink-0">
                  任务动态
                </span>
                {hasBothTaskGroups && (
                  <div
                    data-testid="global-home-task-filter"
                    className="flex items-center gap-1"
                  >
                    {HOME_FILTER_OPTIONS.map((opt) => {
                      const active = taskFilter === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          data-active={active ? "true" : "false"}
                          onClick={() => setTaskFilter(opt.key)}
                          className="gs-mobile-filter-pill inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] transition"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <button
                type="button"
                data-testid="global-home-all-board"
                onClick={() => onSetActiveTab("global_board")}
                className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
              >
                <span>总览</span>
                <StudioIcon name="chevron-right" size="xs" />
              </button>
            </div>

            <div
              data-testid="global-live-tasks-list"
              className="gs-mobile-grouped-list rounded-[14px] border border-[var(--gs-border)] overflow-hidden divide-y divide-[var(--gs-hairline)]"
            >
              {liveTasks.length > 0 ? (
                liveTasks.map((task) => {
                  const meta = getTaskRowStatusMeta(task.status);
                  const signalLine = formatTaskLiveSignalLine(task);
                  const relTime = formatCompactRelativeTime(
                    task.finishedAt ?? task.updatedAt,
                  );

                  return (
                    <button
                      key={task.id}
                      type="button"
                      data-testid={`global-live-task-${task.id}`}
                      onClick={() => {
                        void triggerHapticFeedback("selection");
                        if (onInspectTask) {
                          onInspectTask(task);
                        } else {
                          onOpenProjectView(task.projectId, "board");
                        }
                      }}
                      className="gs-mobile-task-row flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--gs-accent-soft)]"
                    >
                      {/* Fixed 16px Left Semantic Rail */}
                      <span className="flex w-4 shrink-0 items-center justify-center">
                        {meta.showBadge ? (
                          <span className={meta.dotClass} />
                        ) : (
                          <StudioIcon
                            name={
                              meta.quietIcon === "none"
                                ? "check"
                                : meta.quietIcon
                            }
                            size="xs"
                            tone="muted"
                          />
                        )}
                      </span>

                      {/* Center 2-Line Title + Signal */}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                          {task.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[11px] gs-text-muted">
                          <span className="text-[var(--gs-text-secondary)] font-medium truncate max-w-[96px] shrink-0">
                            {task.projectName}
                          </span>
                          <span aria-hidden="true" className="shrink-0">
                            ·
                          </span>
                          <span className="min-w-0 truncate">{signalLine}</span>
                        </div>
                      </div>

                      {/* Right Semantic Badge (Active/Attention/Error) OR Quiet Metadata */}
                      {meta.showBadge ? (
                        <span className={`${meta.badgeClass} shrink-0`}>
                          {meta.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted tabular-nums shrink-0">
                          {task.hasReport && (
                            <StudioIcon
                              name="file-text"
                              size="xs"
                              tone="muted"
                            />
                          )}
                          <span>{relTime || meta.label}</span>
                        </span>
                      )}
                    </button>
                  );
                })
              ) : dispatchOverview.projects.length > 0 ? (
                dispatchOverview.projects.slice(0, 4).map((item) => {
                  const isActive = item.activeWorkersCount > 0;
                  return (
                    <button
                      key={item.projectId}
                      type="button"
                      onClick={() => {
                        void triggerHapticFeedback("selection");
                        onOpenProjectView(item.projectId, "board");
                      }}
                      className="gs-mobile-task-row flex w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[var(--gs-accent-soft)]"
                    >
                      <span className="flex w-4 shrink-0 items-center justify-center">
                        {isActive ? (
                          <span className="gs-dot gs-dot-success gs-dot-breathe h-1.5 w-1.5" />
                        ) : (
                          <StudioIcon name="layers" size="xs" tone="muted" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                          {item.projectName}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] gs-text-muted">
                          {item.latestDigest || item.activeGoal || "就绪"}
                        </div>
                      </div>
                      {isActive ? (
                        <span className="gs-badge gs-badge-success px-2 py-0.5 text-[11px] shrink-0">
                          {item.activeWorkersCount} 进行中
                        </span>
                      ) : (
                        <span className="text-[11px] gs-text-muted shrink-0">
                          空闲
                        </span>
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="px-3.5 py-4 text-center text-xs gs-text-muted">
                  暂无任务动态，可直接下发全局指令。
                </div>
              )}
            </div>
          </div>

          {/* Compact 1-Line Global Utility Row */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="global-home-capabilities"
              onClick={() => {
                void triggerHapticFeedback("selection");
                onSetActiveTab("capabilities");
              }}
              className="gs-card flex h-10 items-center justify-between gap-2 rounded-[12px] border px-3 text-left transition hover:border-[var(--gs-border-strong)] active:scale-[0.98]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name="blocks" size="sm" tone="muted" />
                <span className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                  能力库
                </span>
              </span>
              {studioSkillsCount > 0 ? (
                <span className="text-[11.5px] gs-text-muted tabular-nums shrink-0">
                  {studioSkillsCount}
                </span>
              ) : (
                <StudioIcon name="chevron-right" size="xs" tone="muted" />
              )}
            </button>

            <button
              type="button"
              data-testid="global-home-settings"
              onClick={() => {
                void triggerHapticFeedback("selection");
                onOpenSettings("general");
              }}
              className="gs-card flex h-10 items-center justify-between gap-2 rounded-[12px] border px-3 text-left transition hover:border-[var(--gs-border-strong)] active:scale-[0.98]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <StudioIcon name="settings" size="sm" tone="muted" />
                <span className="truncate text-[13px] font-medium text-[var(--gs-text)]">
                  设置
                </span>
              </span>
              <StudioIcon name="chevron-right" size="xs" tone="muted" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Floating Global Dispatch Composer (No Bottom Tab Bar) */}
      <div
        data-testid="mobile-global-composer"
        className="shrink-0 bg-[var(--gs-bg)] px-3 pt-1.5 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]"
      >
        <div className="gs-composer gs-mobile-composer-shell mx-auto w-full max-w-2xl rounded-[20px] border px-3.5 pt-2.5 pb-2.5 space-y-1.5 transition">
          {sendError && (
            <div className="px-0.5 text-[11px] gs-status-text-danger">
              {sendError}
            </div>
          )}
          <textarea
            data-testid="mobile-global-composer-input"
            rows={1}
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="给全局总控发指令…"
            className="gs-chat-input w-full resize-none bg-transparent text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="global-home-open-chat"
              onClick={() => onSetActiveTab("global_chat")}
              className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
            >
              {globalThreadBusy && (
                <span className="gs-dot gs-dot-success gs-dot-breathe h-1.5 w-1.5" />
              )}
              <span>对话流</span>
              <StudioIcon name="chevron-right" size="xs" />
            </button>
            <button
              type="button"
              data-testid="mobile-global-send-btn"
              aria-label="发送全局指令"
              disabled={sending || !composerText.trim()}
              onClick={() => void handleSendGlobal()}
              className="gs-btn-primary inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
            >
              <StudioIcon
                name={sending ? "loader" : "arrow-up"}
                size="sm"
                spin={sending}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
