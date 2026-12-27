import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectDecisionsResponse } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import {
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  snoozeInboxItem,
} from "../../../lib/v3/inbox-sections";
import {
  buildNeedsYouQueue,
  filterProjectNeedsYouItems,
  type NeedsYouItem,
} from "../../../lib/v3/needs-you";
import { clearProjectOverviewCache } from "../../../lib/v3/use-project-overview-data";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { StatusDot } from "../../ui/StatusDot";
import "../../../styles/work-detail-v5.css";

export interface ProjectNeedsYouStripProps {
  projectId: string;
  projectName?: string;
  focusedItemId?: string | null;
  onClearFocusedItem?: () => void;
  onOpenWorkItem: (itemId: string) => void;
  onViewAllInbox?: () => void;
  onDecisionResolved?: () => Promise<void> | void;
  refreshTrigger?: number;
}

function getSourceLabel(item: NeedsYouItem): string {
  if (item.source === "work_item") {
    return item.itemKey ? `工作项 ${item.itemKey}` : "工作项";
  }
  if (item.source === "dispatch_decision") {
    const title = item.title || "";
    if (title.includes("合并") || title.includes("合入")) return "合并审批";
    if (title.includes("依赖")) return "依赖异常";
    return "Worker 提问";
  }
  if (item.source === "org_proposal") return "成员提议";
  if (item.source === "gate") return "门禁审批";
  if (item.source === "blocker") return "任务阻塞";
  return "待拍板";
}

/**
 * D2: Project-scoped conditional decision strip mounted directly under the 48px board header.
 * - Renders null (0px height) when the current project has 0 visible pending decisions.
 * - Collapsed: 36px quiet amber bar, zero left accent bars, zero boxed secondary buttons.
 * - Expanded: max-height 240px internal scroll with inline options, free-text reply, snooze, and detail jump.
 */
export function ProjectNeedsYouStrip({
  projectId,
  projectName,
  focusedItemId = null,
  onClearFocusedItem,
  onOpenWorkItem,
  onViewAllInbox,
  onDecisionResolved,
  refreshTrigger = 0,
}: ProjectNeedsYouStripProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIds = usePendingHiddenInboxIds();

  const [expanded, setExpanded] = useState(false);
  const [decisionsResp, setDecisionsResp] = useState<ProjectDecisionsResponse | null>(null);
  const [localHiddenIds, setLocalHiddenIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [freeTextById, setFreeTextById] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const orgInboxVersion = studio?.orgInboxVersion ?? 0;

  const loadDecisions = useCallback(async () => {
    if (!projectId || typeof api.listProjectDecisions !== "function") {
      setDecisionsResp(null);
      return;
    }
    const seq = ++reqSeqRef.current;
    try {
      const res = await api.listProjectDecisions(projectId, { includeLegacyInbox: true });
      if (reqSeqRef.current !== seq) return;
      setDecisionsResp(res ?? null);
      setLocalHiddenIds([]);
    } catch {
      if (reqSeqRef.current !== seq) return;
      setDecisionsResp(null);
    }
  }, [projectId]);

  useEffect(() => {
    void loadDecisions();
  }, [loadDecisions, workItemsVersion, dispatchVersion, orgInboxVersion, refreshTrigger]);

  const apiItems = useMemo<NeedsYouItem[]>(() => {
    if (!decisionsResp) return [];
    const safeProjectName = projectName?.trim() || projectId;
    return buildNeedsYouQueue({
      workItems: (decisionsResp.workItemDecisions ?? []).map((wi) => ({
        id: wi.id,
        projectId: wi.projectId || projectId,
        projectName: wi.projectName || safeProjectName,
        number: wi.number,
        title: wi.title,
        question: wi.question,
        options: wi.options,
        priority: wi.priority,
        needsYouPayload: wi.dispatchMessageId
          ? { dispatchMessageId: wi.dispatchMessageId }
          : undefined,
        assignee: wi.assignee,
        createdAt: wi.createdAt,
        updatedAt: wi.updatedAt,
      })),
      dispatchInbox: (decisionsResp.dispatchDecisions ?? []).map((dm) => ({
        messageId: dm.messageId,
        projectId: dm.projectId || projectId,
        projectName: dm.projectName || safeProjectName,
        title: dm.title,
        prompt: dm.question,
        options: dm.options,
        createdAt: dm.createdAt,
      })),
      orgInbox: {
        pendingMemberProposals: (decisionsResp.memberProposals ?? []).map((prop) => ({
          id: prop.id,
          projectId: prop.projectId || projectId,
          projectName: safeProjectName,
          displayName: prop.displayName,
          purposeMd: prop.purposeMd,
          createdAt: prop.createdAt,
        })),
      },
      gates: (decisionsResp.legacyInbox?.gates ?? []).map((g) => ({
        id: g.id,
        projectId: g.projectId || projectId,
        projectName: safeProjectName,
        taskTitle: g.taskTitle ?? g.title,
        summary: g.summaryMd || g.title,
        createdAt: g.createdAt,
      })),
      blockers: (decisionsResp.legacyInbox?.blockers ?? []).map((b) => ({
        id: b.id,
        projectId: b.projectId || projectId,
        projectName: safeProjectName,
        taskId: b.taskId,
        taskTitle: b.taskTitle ?? b.title,
        reason: b.detailMd || b.title,
        createdAt: b.createdAt,
      })),
      handlers: {
        answerWorkItem: async (pid, itemId, payload) => {
          await api.answerWorkItemDecision(pid, itemId, payload);
        },
        resolveDispatch: async (pid, messageId, payload) => {
          await api.resolveDispatchDecision(pid, messageId, payload);
          studio?.markDecisionResolved?.(pid, messageId);
        },
        decideMemberProposal: async (pid, proposalId, decision) => {
          await api.decideOrgMemberProposal(pid, proposalId, { decision });
        },
        decideGate: async (gateId, decision) => {
          await api.decideGate(gateId, { decision });
        },
        openBlocker: (pid, _blockerId, taskId) => {
          if (taskId) {
            studio?.openRightDockPane?.({
              kind: "dag_task",
              payload: { projectId: pid ?? projectId, taskId },
              fromRightDock: studio?.rightDockOpen,
            });
          }
        },
      },
    });
  }, [decisionsResp, projectId, projectName, studio]);

  const items = useMemo(() => {
    const merged = [...apiItems, ...(v3?.projectNeedsYouItems ?? [])];
    const hiddenMerged =
      localHiddenIds.length > 0
        ? [...pendingHiddenIds, ...localHiddenIds]
        : pendingHiddenIds;
    return filterProjectNeedsYouItems(merged, projectId, {
      snoozedIds,
      pendingHiddenIds: hiddenMerged,
    });
  }, [apiItems, localHiddenIds, pendingHiddenIds, projectId, snoozedIds, v3?.projectNeedsYouItems]);

  useEffect(() => {
    if (!focusedItemId) return;
    const matched = items.some((it) => it.workItemId === focusedItemId || it.rawEntityId === focusedItemId);
    if (matched) {
      setExpanded(true);
    }
  }, [focusedItemId, items]);

  if (items.length === 0) {
    return null;
  }

  const headItem = items[0]!;
  const headText = `${headItem.itemKey ? `${headItem.itemKey} ` : ""}${headItem.title}`;

  const handleRespond = async (item: NeedsYouItem, choice: string, freeText?: string) => {
    setBusyId(item.id);
    setErrorMsg(null);
    setLocalHiddenIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    try {
      await item.respond(choice, freeText);
      setFreeTextById((prev) => {
        if (!(item.id in prev)) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      clearProjectOverviewCache(projectId);
      studio?.bumpWorkItemsVersion?.(projectId);
      studio?.bumpProjectDispatchVersion?.(projectId);
      await Promise.allSettled([
        loadDecisions(),
        v3?.refreshOverview?.(),
        v3?.refreshOrgInbox?.(),
        onDecisionResolved?.(),
      ]);
    } catch (err) {
      setLocalHiddenIds((prev) => prev.filter((id) => id !== item.id));
      setErrorMsg(err instanceof Error ? err.message : "提交拍板失败，请重试");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="project-needs-you-strip"
      data-expanded={expanded ? "true" : "false"}
      aria-label="当前项目待我拍板"
      className="gs-project-needs-you-strip"
    >
      <div className="gs-project-needs-you-bar">
        <button
          type="button"
          data-testid="project-needs-you-strip-summary-btn"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-[12px] leading-4 text-[var(--foreground,var(--gs-text-strong))]"
        >
          <StatusDot tone="warning" size={6} />
          <span className="shrink-0 font-semibold tabular-nums">
            待我拍板 · {items.length} 项
          </span>
          <span className="min-w-0 truncate text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {headText}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="project-needs-you-strip-toggle"
            aria-expanded={expanded}
            onClick={() => {
              if (expanded && onClearFocusedItem) onClearFocusedItem();
              setExpanded((v) => !v);
            }}
            className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span>{expanded ? "收起" : items.length === 1 ? "去处理" : "展开处理"}</span>
            <StudioIcon
              name="chevron-down"
              size="xs"
              className={expanded ? "rotate-180 transition-transform" : "transition-transform"}
              aria-hidden
            />
          </button>
          <button
            type="button"
            data-testid="project-needs-you-strip-view-all"
            onClick={onViewAllInbox}
            className="inline-flex h-[24px] shrink-0 items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <span>查看全部</span>
            <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
          </button>
        </div>
      </div>

      {expanded ? (
        <div
          data-testid="project-needs-you-strip-list"
          className="gs-project-needs-you-list divide-y divide-[var(--border,var(--gs-border))]"
        >
          {errorMsg ? (
            <div className="px-4 py-1.5 text-[11px] text-[var(--destructive,var(--gs-danger))]">
              {errorMsg}
            </div>
          ) : null}
          {items.map((item) => {
            const isBusy = busyId === item.id;
            const isFocused =
              Boolean(focusedItemId) &&
              (item.workItemId === focusedItemId || item.rawEntityId === focusedItemId);
            const draft = freeTextById[item.id] ?? "";
            return (
              <div
                key={item.id}
                data-testid={`project-needs-you-item-${item.id}`}
                data-focused={isFocused ? "true" : "false"}
                className={`flex flex-col gap-2 px-4 py-2.5 ${
                  isFocused ? "bg-[var(--surface-selected,var(--gs-surface-hover))]" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span className="font-medium text-[var(--warning,var(--gs-warning))]">
                        {getSourceLabel(item)}
                      </span>
                      <span>·</span>
                      <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
                        {item.title}
                      </span>
                    </div>
                    {item.rationale || item.summary ? (
                      <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        {item.rationale || item.summary}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.workItemId ? (
                      <button
                        type="button"
                        data-testid={`project-needs-you-detail-${item.id}`}
                        onClick={() => onOpenWorkItem(item.workItemId!)}
                        className="inline-flex h-[24px] items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <span>查看任务详情</span>
                        <StudioIcon name="arrow-right" size="xs" aria-hidden />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      data-testid={`project-needs-you-snooze-${item.id}`}
                      onClick={() => snoozeInboxItem(item.id)}
                      className="inline-flex h-[24px] items-center rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                    >
                      稍后
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {item.options.map((opt, idx) => (
                    <Button
                      key={`${item.id}-${opt.value}`}
                      variant={idx === 0 || opt.tone === "primary" ? "primary" : "ghost"}
                      size="sm"
                      disabled={isBusy}
                      testId={`project-needs-you-opt-${item.id}-${idx}`}
                      onClick={() => void handleRespond(item, opt.value, draft || undefined)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                  {item.source === "work_item" || item.source === "dispatch_decision" ? (
                    <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
                      <input
                        type="text"
                        value={draft}
                        onChange={(e) =>
                          setFreeTextById((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && draft.trim() && !isBusy) {
                            e.preventDefault();
                            void handleRespond(item, "", draft.trim());
                          }
                        }}
                        placeholder="补充说明或直接答复…"
                        className="h-[28px] min-w-0 flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
                      />
                      <Button
                        variant={item.options.length === 0 ? "primary" : "ghost"}
                        size="sm"
                        disabled={isBusy || !draft.trim()}
                        testId={`project-needs-you-submit-${item.id}`}
                        onClick={() => void handleRespond(item, "", draft.trim())}
                      >
                        提交
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
