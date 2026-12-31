import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildTaskArtifactViewModel,
  type OrgMemberSummary,
  type TaskArtifactOpenTarget,
  type WorkItemDetail,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { stripTaskMetadataPrefixes } from "../../lib/mandate-sanitizer";
import { formatTaskStatusLabelZh } from "../../lib/task-display-formatters";
import { resolveTaskArtifactMediaUrl } from "../../lib/task-artifact-media";
import type {
  RightDockPaneRenderContext,
  WorkItemPanePayload,
} from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import {
  buildEntityChainNodes,
  type EntityChainKind,
} from "../../lib/v3/studio-col2-store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import { MemberMicroBadge } from "../board/WorkItemCard";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StatusDot } from "../ui/StatusDot";
import { TaskStatusRingIcon } from "../v3/shared/TaskStatusRingIcon";
import { StudioSelect } from "../ui/StudioSelect";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

const STATUS_OPTIONS: Array<{ value: WorkItemStatus; label: string }> = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待我拍板" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const ITEM_TYPE_LABELS: Readonly<Record<string, string>> = {
  milestone: "里程碑",
  task: "任务",
  bug: "缺陷",
  subtask: "子任务",
  epic: "史诗",
  feature: "特性",
  design: "策划",
  art: "美术",
  qa: "验收",
  decision: "决策",
  ops: "运维",
  auto: "自动化",
};

function formatStatusLabel(status: WorkItemStatus): string {
  return (
    STATUS_OPTIONS.find((o) => o.value === status)?.label ??
    formatTaskStatusLabelZh(status)
  );
}

export interface WorkItemDetailBodyProps {
  projectId: string;
  itemId: string;
  layout?: "dock" | "page";
  onOpenTicket?: (ticketId: string) => void;
  onOpenDagTask?: (taskId: string) => void;
  onOpenWorkItem?: (itemId: string) => void;
  onOpenMember?: (memberId: string) => void;
  onOpenKnowledgeDoc?: (path: string) => void;
  onOpenTarget?: (target: TaskArtifactOpenTarget) => void;
  onOpenInMain?: () => void;
  onArchived?: () => void;
  onLoadedTitle?: (title: string) => void;
  onRegisterRefresh?: (fn: () => void) => void;
}

/**
 * 辅助面板中的任务速览与属性卡（精简版）：
 * 不再 1:1 镜像复刻主画布全部长文/检查清单/动态流；
 * 聚焦核心状态、成员、依赖与动态关联产出快捷入口。
 */
export function WorkItemRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<WorkItemPanePayload>) {
  const v3 = useOptionalWorkspaceV3();
  const refreshFnRef = useRef<(() => void) | null>(null);

  const openInMain = useCallback(() => {
    v3?.enterProjectTasks?.(payload.projectId, {
      navigationMode: "drill",
      itemId: payload.itemId,
    });
    closeTab();
  }, [closeTab, payload.itemId, payload.projectId, v3]);

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "在任务工作台打开",
      onClick: openInMain,
    },
    onRefresh: () => refreshFnRef.current?.(),
    overflowItems: [],
  });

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
        case "task_summary":
          openPane({
            kind: "task_summary",
            title: target.title ?? "汇总验收报告",
            payload: { projectId: target.projectId, itemId: target.itemId },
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
        default:
          break;
      }
    },
    [openPane],
  );

  return (
    <WorkItemDetailBody
      projectId={payload.projectId}
      itemId={payload.itemId}
      layout="dock"
      onOpenTicket={(jobId) =>
        openPane({
          kind: "worker_session",
          payload: { projectId: payload.projectId, jobId },
          fromRightDock: true,
        })
      }
      onOpenDagTask={(taskId) =>
        openPane({
          kind: "dag_task",
          payload: { projectId: payload.projectId, taskId },
          fromRightDock: true,
        })
      }
      onOpenWorkItem={(nextId) =>
        openPane({
          kind: "work_item",
          payload: { projectId: payload.projectId, itemId: nextId },
          fromRightDock: true,
        })
      }
      onOpenMember={(memberId) =>
        openPane({
          kind: "member_profile",
          payload: { projectId: payload.projectId, memberId },
          fromRightDock: true,
        })
      }
      onOpenKnowledgeDoc={(docPath) =>
        openPane({
          kind: "knowledge_doc",
          payload: { projectId: payload.projectId, path: docPath },
          fromRightDock: true,
        })
      }
      onOpenTarget={handleOpenTarget}
      onOpenInMain={openInMain}
      onArchived={closeTab}
      onLoadedTitle={(title) => updateTab({ title })}
      onRegisterRefresh={(fn) => {
        refreshFnRef.current = fn;
      }}
    />
  );
}

export function WorkItemDetailBody({
  projectId,
  itemId,
  layout = "dock",
  onOpenTicket,
  onOpenDagTask,
  onOpenWorkItem,
  onOpenMember,
  onOpenKnowledgeDoc,
  onOpenTarget,
  onOpenInMain,
  onArchived,
  onLoadedTitle,
  onRegisterRefresh,
}: WorkItemDetailBodyProps) {
  const studio = useOptionalStudio();
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [members, setMembers] = useState<OrgMemberSummary[]>([]);
  const [itemIndexById, setItemIndexById] = useState<
    Record<string, { number?: number | null; title: string }>
  >({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState("");
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;

  const notifyChanged = useCallback(() => {
    studio?.bumpWorkItemsVersion?.(projectId);
  }, [projectId, studio]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [detailRes, memberRes, listRes] = await Promise.all([
        api.getWorkItemDetail(projectId, itemId),
        api.listProjectOrgMembers(projectId).catch(() => null),
        api.listWorkItems(projectId, { includeArchived: true }).catch(() => null),
      ]);
      setDetail(detailRes);
      if (detailRes?.item) {
        onLoadedTitle?.(`${formatWorkItemKey(detailRes.item)} ${detailRes.item.title}`);
      }
      if (memberRes?.members) {
        setMembers(
          memberRes.members.map((m) => ({
            id: m.id,
            kind: m.kind,
            displayName: m.displayName,
            slug: m.slug ?? null,
            userId: m.userId ?? null,
            avatar: m.avatar,
          })),
        );
      }
      if (listRes?.items) {
        const idx: Record<string, { number?: number | null; title: string }> = {};
        for (const row of listRes.items) {
          idx[row.id] = { number: row.number, title: row.title };
        }
        setItemIndexById(idx);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载任务速览失败");
    } finally {
      setLoading(false);
    }
  }, [itemId, onLoadedTitle, projectId]);

  useEffect(() => {
    void load();
  }, [load, workItemsVersion]);

  useEffect(() => {
    onRegisterRefresh?.(() => {
      void load();
    });
  }, [load, onRegisterRefresh]);

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...members,
          ...(studio?.members ?? []),
          ...(detail?.item
            ? [detail.item.owner, detail.item.assignee, detail.item.requester, detail.item.reviewer]
            : []),
          ...(detail?.watchers ?? []),
        ],
        {
          currentMemberId: studio?.currentMemberId ?? null,
          currentUserId: studio?.user?.id ?? null,
          currentUser: studio?.user ?? null,
        },
      ),
    [detail?.item, detail?.watchers, members, studio?.currentMemberId, studio?.members, studio?.user],
  );

  const memberOptions = useMemo(
    () =>
      buildMemberSelectOptions({
        members,
        extraMembers: detail?.item
          ? [
              detail.item.owner,
              detail.item.assignee,
              detail.item.requester,
              detail.item.reviewer,
              ...(detail.watchers ?? []),
            ]
          : [],
        studioMembers: studio?.members ?? [],
        selectedMemberId: detail?.item?.assigneeMemberId,
        emptyOption: { value: "", label: "未指派（待认领）" },
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    [
      detail?.item,
      detail?.watchers,
      members,
      studio?.currentMemberId,
      studio?.members,
      studio?.user,
    ],
  );

  const viewModel = useMemo(() => {
    if (!detail) return null;
    return buildTaskArtifactViewModel({
      projectId,
      detail,
      resolveMediaUrl: (rawPath) => resolveTaskArtifactMediaUrl(projectId, rawPath),
    });
  }, [detail, projectId]);

  const handleTransition = async (toStatus: WorkItemStatus) => {
    if (!detail?.item) return;
    setBusy(true);
    setError(null);
    try {
      await api.transitionWorkItem(projectId, detail.item.id, {
        expectedVersion: detail.item.version,
        toStatus,
      });
      notifyChanged();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "状态流转失败");
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (choice?: string) => {
    if (!detail?.item) return;
    const freeText = answerText.trim();
    if (!choice && !freeText) return;
    setBusy(true);
    setError(null);
    try {
      await api.answerWorkItemDecision(projectId, detail.item.id, {
        choice,
        freeText: freeText || undefined,
      });
      setAnswerText("");
      notifyChanged();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交答复失败");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="p-4 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        正在加载任务速览…
      </div>
    );
  }

  if (!detail?.item) {
    return (
      <div className="p-4 text-[12px] text-[var(--destructive,var(--gs-danger))]">
        {error || "未找到该任务"}
      </div>
    );
  }

  const item = detail.item;
  const entityChainIcon = (kind: EntityChainKind) =>
    kind === "work_item"
      ? "kanban"
      : kind === "dag_task"
        ? "git-branch"
        : "terminal";
  const linkedDagLink = detail.links.find(
    (l) => String(l.kind) === "dag_task" || String(l.kind) === "task",
  );
  const linkedDagTaskId = item.legacyTaskId ?? linkedDagLink?.ref ?? null;
  const primaryLinkedTicket =
    detail.linkedTickets.find(
      (t) => t.status === "running" || t.status === "queued",
    ) ??
    detail.linkedTickets[0] ??
    null;
  const entityChainNodes = buildEntityChainNodes({
    currentKind: "work_item",
    workItem: {
      id: item.id,
      label: `${formatWorkItemKey(item)} ${item.title}`,
      status: item.status,
    },
    dagTask: linkedDagTaskId
      ? { id: linkedDagTaskId, label: `DAG ${linkedDagTaskId.slice(0, 8)}` }
      : null,
    workerSession: primaryLinkedTicket
      ? {
          id: primaryLinkedTicket.id,
          label: primaryLinkedTicket.title,
          status: primaryLinkedTicket.status,
        }
      : null,
  });

  const watcherBadges = (detail.watcherMemberIds ?? []).map((wid) => {
    const hydrated = (detail.watchers ?? []).find((w) => w.id === wid) ?? null;
    const resolved = resolveMemberDisplay(wid, memberMap, {
      preferredName: hydrated?.displayName,
      currentMemberId: studio?.currentMemberId ?? null,
    });
    return { id: wid, hydrated, resolved };
  });

  const renderMemberChip = (
    member: OrgMemberSummary | null | undefined,
    memberId: string | null | undefined,
    label: string,
    testId: string,
  ) => {
    if (!memberId && !member) return null;
    const badge = (
      <MemberMicroBadge
        member={member}
        memberId={memberId}
        isCurrentUser={Boolean(studio?.currentMemberId && memberId === studio.currentMemberId)}
      />
    );
    return (
      <div className="flex items-center gap-1.5 text-[11px]">
        <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">{label}:</span>
        {memberId && onOpenMember ? (
          <button
            type="button"
            data-testid={testId}
            onClick={() => onOpenMember(memberId)}
            className="rounded-md px-1 py-0.5 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            {badge}
          </button>
        ) : (
          <span data-testid={testId}>{badge}</span>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="work-item-right-dock-pane"
      data-layout={layout}
      className={`flex h-full flex-col overflow-y-auto overscroll-contain gs-scroll-pane p-4 space-y-4 text-xs ${
        layout === "page" ? "mx-auto w-full max-w-[740px]" : ""
      }`}
    >
      {layout === "dock" && entityChainNodes.length > 1 ? (
        <nav
          aria-label="关联实体链"
          data-testid="right-dock-entity-chain"
          data-chain-current="work_item"
          className="-mx-4 -mt-4 flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 py-1.5 text-[11px]"
        >
          {entityChainNodes.map((node, idx) => (
            <Fragment key={node.kind}>
              {idx > 0 ? (
                <StudioIcon name="chevron-right" size="xs" className="shrink-0 text-[var(--faint-foreground)]" />
              ) : null}
              {node.active ? (
                <span
                  aria-current="step"
                  data-testid={`entity-chain-node-${node.kind}`}
                  data-active="true"
                  className="inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-[6px] bg-[var(--surface-selected,var(--gs-surface-hover))] px-1.5 py-0.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                  <span className="truncate">{node.label}</span>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid={`entity-chain-link-${node.kind}`}
                  onClick={() => {
                    if (node.kind === "dag_task") onOpenDagTask?.(node.id);
                    else if (node.kind === "worker_session") onOpenTicket?.(node.id);
                  }}
                  className="inline-flex max-w-[150px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                  <span className="truncate">{node.label}</span>
                </button>
              )}
            </Fragment>
          ))}
        </nav>
      ) : null}

      {/* Header */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <TaskStatusRingIcon
              status={item.status}
              lifecycleStage={item.lifecycleStage}
              progress={viewModel?.effectiveProgress ?? item.effectiveProgress ?? item.progressPct}
              size={14}
            />
            <span>
              {formatWorkItemKey(item)} · {ITEM_TYPE_LABELS[item.itemType] ?? item.itemType} · {item.priority.toUpperCase()}
            </span>
          </span>
          <div className="flex items-center gap-1">
            {layout === "dock" && onOpenInMain ? (
              <Button variant="ghost" size="sm" onClick={onOpenInMain}>
                在任务工作台打开
              </Button>
            ) : null}
            <button
              type="button"
              onClick={async () => {
                await api.archiveOrDeleteWorkItem(projectId, item.id, "archive");
                notifyChanged();
                onArchived?.();
              }}
              className="rounded p-1 text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--destructive-soft,var(--gs-danger-soft))] hover:text-[var(--destructive,var(--gs-danger))]"
              title="归档任务"
              aria-label="归档任务"
            >
              <StudioIcon name="archive" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <h3 className="text-sm font-semibold text-[var(--foreground,var(--gs-text-strong))] leading-snug">
          {item.title}
        </h3>
      </div>

      {error ? (
        <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[var(--destructive,var(--gs-danger))]">
          {error}
        </div>
      ) : null}

      {/* Needs You decision card */}
      {item.status === "needs_you" && item.needsYouPayload ? (
        <div
          data-testid="work-item-needs-you-card"
          className="rounded-[10px] bg-[var(--warning-soft,var(--gs-warning-soft))] p-3 space-y-2"
        >
          <div className="flex items-center gap-1.5 font-medium text-[var(--foreground,var(--gs-text-strong))]">
            <StatusDot tone="warning" size={7} />
            <span>需要你拍板</span>
          </div>
          <p className="text-[var(--foreground,var(--gs-text))]">{item.needsYouPayload.question}</p>
          {item.needsYouPayload.options.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {item.needsYouPayload.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAnswer(opt.label)}
                  className="gs-ring-hairline rounded-[7px] border-0 bg-[var(--surface,var(--gs-surface))] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="补充说明或直接答复…"
              className="h-8 flex-1 rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] outline-none"
            />
            <Button
              variant="primary"
              size="md"
              disabled={busy}
              onClick={() => void handleAnswer()}
            >
              答复
            </Button>
          </div>
        </div>
      ) : null}

      {/* Core Properties */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="mb-1 block text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">状态</label>
          <StudioSelect
            value={item.status}
            onChange={(v) => void handleTransition(v as WorkItemStatus)}
            options={STATUS_OPTIONS}
            size="sm"
            disabled={busy}
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">执行人</label>
          <StudioSelect
            testId="work-item-assignee-select"
            ariaLabel="执行人"
            value={item.assigneeMemberId ?? ""}
            preserveUnknownValue={false}
            onChange={(v) => {
              setBusy(true);
              setError(null);
              void api
                .assignWorkItem(projectId, item.id, item.version, v || null)
                .then(() => {
                  notifyChanged();
                  return load();
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "指派执行人失败");
                })
                .finally(() => setBusy(false));
            }}
            options={memberOptions}
            size="sm"
            disabled={busy}
          />
        </div>
      </div>

      {/* Member roles */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {renderMemberChip(item.owner, item.ownerMemberId, "负责", "work-item-member-owner")}
        {renderMemberChip(item.requester, item.requesterMemberId, "提出", "work-item-member-requester")}
        {renderMemberChip(item.reviewer, item.reviewerMemberId, "评审", "work-item-member-reviewer")}
        {watcherBadges.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">关注:</span>
            {watcherBadges.map(({ id, hydrated, resolved }) => (
              <span key={id} data-testid={`work-item-watcher-${id}`}>
                <MemberMicroBadge
                  member={
                    hydrated ??
                    (resolved.isUnknown
                      ? null
                      : {
                          id: resolved.id,
                          kind: resolved.kind as OrgMemberSummary["kind"],
                          displayName: resolved.displayName,
                          slug: null,
                          userId: null,
                          avatar: {},
                        })
                  }
                  memberId={id}
                  isCurrentUser={Boolean(studio?.currentMemberId && id === studio.currentMemberId)}
                />
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Concise summary excerpt (full narrative stays SSOT in main canvas) */}
      {(() => {
        const cleanDesc = stripTaskMetadataPrefixes(item.descriptionMd);
        return cleanDesc ? (
          <p className="line-clamp-3 text-[12px] leading-5 text-[var(--muted-foreground,var(--gs-text-secondary))]">
            {cleanDesc}
          </p>
        ) : null;
      })()}

      {/* Dynamic Artifact Quick Links */}
      {viewModel && (viewModel.allArtifacts.length > 0 || viewModel.consolidatedSummary?.canShowSummary) ? (
        <section className="gs-hairline-t space-y-1.5 pt-3">
          <div className="flex items-center justify-between">
            <h4 className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
              关联产出 ({viewModel.allArtifacts.length})
            </h4>
            <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
              {item.progressPct}%
            </span>
          </div>
          <div className="space-y-0.5">
            {viewModel.consolidatedSummary?.canShowSummary ? (
              <button
                type="button"
                onClick={() =>
                  onOpenTarget?.({
                    kind: "task_summary",
                    projectId,
                    itemId: item.id,
                    title: `汇总 · ${formatWorkItemKey(item)}`,
                  })
                }
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-[var(--surface,var(--gs-surface-subtle))] px-2 py-1.5 text-left text-[12px] font-medium hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <span className="truncate">汇总验收报告</span>
                <StudioIcon name="arrow-up-right" size="xs" className="shrink-0 opacity-60" aria-hidden />
              </button>
            ) : null}
            {viewModel.allArtifacts.slice(0, 6).map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => {
                  if (onOpenTarget) {
                    onOpenTarget(art.openTarget);
                  } else if (art.openTarget.kind === "knowledge_doc") {
                    onOpenKnowledgeDoc?.(art.openTarget.path);
                  } else if (art.openTarget.kind === "worker_session") {
                    onOpenTicket?.(art.openTarget.jobId);
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[12px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <span className="truncate text-[var(--foreground,var(--gs-text))]">{art.title}</span>
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {formatStatusLabel(item.status)}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Dependencies (resolved WI-# + titles, never bare UUIDs) */}
      <section
        data-testid="work-item-dependencies-section"
        className="gs-hairline-t space-y-2 pt-3"
      >
        <h4 className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
          前后置依赖 ({detail.dependencies.length + detail.dependents.length})
        </h4>
        {detail.dependencies.length === 0 && detail.dependents.length === 0 ? (
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            暂无前后置依赖关系。
          </div>
        ) : (
          <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
            {detail.dependencies.map((dep) => {
              const info = itemIndexById[dep.dependsOnItemId];
              const label = info
                ? `${info.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}${info.title}`
                : "关联前置工单";
              return (
                <button
                  key={`up-${dep.dependsOnItemId}`}
                  type="button"
                  onClick={() => onOpenWorkItem?.(dep.dependsOnItemId)}
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="truncate text-[var(--foreground,var(--gs-text))]">前置 · {label}</span>
                  <StudioIcon name="arrow-up-right" size="xs" className="shrink-0 opacity-60" aria-hidden />
                </button>
              );
            })}
            {detail.dependents.map((dep) => {
              const info = itemIndexById[dep.itemId];
              const label = info
                ? `${info.number ? `${formatWorkItemKey({ number: info.number })} ` : ""}${info.title}`
                : "关联后续工单";
              return (
                <button
                  key={`down-${dep.itemId}`}
                  type="button"
                  onClick={() => onOpenWorkItem?.(dep.itemId)}
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <span className="truncate text-[var(--foreground,var(--gs-text))]">阻塞 · {label}</span>
                  <StudioIcon name="arrow-up-right" size="xs" className="shrink-0 opacity-60" aria-hidden />
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
