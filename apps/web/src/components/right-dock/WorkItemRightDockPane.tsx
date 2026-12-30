import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type {
  OrgMemberSummary,
  ProjectOrgMember,
  WorkItemDetail,
  WorkItemStatus,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../lib/member-display";
import type {
  RightDockPaneRenderContext,
  WorkItemPanePayload,
} from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StudioSelect } from "../ui/StudioSelect";
import { MemberMicroBadge } from "../board/WorkItemCard";
import { getWorkerStatusLabel } from "../../lib/inspector-ordering";
import { formatWorkItemKey } from "../../lib/v3/key-tasks";
import {
  buildEntityChainNodes,
  type EntityChainKind,
} from "../../lib/v3/studio-col2-store";
import { MarkdownContent } from "../MarkdownContent";
import { StatusDot } from "../ui/StatusDot";
import { dispatchRightDockOpenMain, useRegisterRightDockShell } from "./RightDockShellBridge";

export interface WorkItemDetailBodyProps {
  projectId: string;
  itemId: string;
  tabId?: string;
  layout?: "dock" | "page";
  onOpenTicket?: (jobId: string) => void;
  onOpenDagTask?: (taskId: string) => void;
  onOpenWorkItem?: (itemId: string) => void;
  onOpenMember?: (memberId: string) => void;
  onOpenKnowledgeDoc?: (path: string) => void;
  onTitleChange?: (title: string) => void;
  onClosed?: () => void;
}

const STATUS_OPTIONS = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待拍板" },
  { value: "blocked", label: "受阻" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

const ITEM_TYPE_LABELS: Record<string, string> = {
  task: "任务",
  milestone: "里程碑",
  epic: "史诗",
  bug: "缺陷",
  decision: "决策",
};

const WORK_ITEM_EVENT_LABELS: Record<string, string> = {
  created: "创建",
  updated: "更新",
  comment: "评论",
  ask: "发起拍板",
  decision: "答复",
  answered: "已答复",
  status_changed: "状态变更",
  status_change: "状态变更",
  assigned: "指派",
  unassigned: "取消指派",
  claimed: "认领",
  unclaimed: "取消认领",
  archived: "归档",
  blocked: "标记受阻",
  waiting: "等待外部",
  dispatched: "派发工单",
  dependency: "依赖",
  dependency_added: "添加依赖",
  dependency_removed: "移除依赖",
  dependency_blocked: "依赖受阻",
  dependency_resolved: "解除依赖",
  checklist: "检查项",
  checklist_added: "添加检查项",
  checklist_updated: "更新检查项",
  review: "审阅",
  review_approved: "审阅通过",
  review_rejected: "审阅退回",
  reopened: "重新打开",
};

function formatStatusLabel(raw: string): string {
  return STATUS_OPTIONS.find((o) => o.value === raw)?.label ?? raw;
}

function toDateInput(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fromDateInput(val: string): number | null {
  if (!val) return null;
  const ms = Date.parse(`${val}T00:00:00`);
  return Number.isFinite(ms) ? ms : null;
}

export function WorkItemRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<WorkItemPanePayload>) {
  return (
    <WorkItemDetailBody
      projectId={payload.projectId}
      itemId={payload.itemId}
      tabId={tab.id}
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
      onOpenWorkItem={(nextItemId) =>
        openPane({
          kind: "work_item",
          payload: { projectId: payload.projectId, itemId: nextItemId },
          fromRightDock: true,
        })
      }
      onOpenMember={(memberId) =>
        openPane({
          kind: "member_profile",
          payload: { projectId: payload.projectId, memberId, initialTab: "profile" },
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
      onTitleChange={(title) => updateTab({ title })}
      onClosed={closeTab}
    />
  );
}

export function WorkItemDetailBody({
  projectId,
  itemId,
  tabId,
  layout = "dock",
  onOpenTicket,
  onOpenDagTask,
  onOpenWorkItem,
  onOpenMember,
  onOpenKnowledgeDoc,
  onTitleChange,
  onClosed,
}: WorkItemDetailBodyProps) {
  const payload = { projectId, itemId };
  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;
  const lastEmittedTitleRef = useRef<string | null>(null);
  const openPane = (pane: { kind: string; payload: { projectId: string; jobId: string } }) => {
    if (pane.kind === "worker_session") onOpenTicket?.(pane.payload.jobId);
  };
  const closeTab = () => onClosed?.();
  const studio = useOptionalStudio();
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [itemIndexById, setItemIndexById] = useState<Record<string, { number?: number; title: string }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checklistInput, setChecklistInput] = useState("");
  const [commentInput, setCommentInput] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [pendingStatus, setPendingStatus] = useState<WorkItemStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!payload.projectId || !payload.itemId) return;
    setLoading(true);
    setError(null);
    try {
      const getDetailFn = api.getWorkItemDetail.bind(api);
      const [dRes, mRes, listRes] = await Promise.all([
        getDetailFn ? getDetailFn(payload.projectId, payload.itemId) : Promise.reject(new Error("缺少工单接口")),
        api.listProjectOrgMembers(payload.projectId).catch(() => ({ members: [] as ProjectOrgMember[] })),
        typeof api.listWorkItems === "function"
          ? api.listWorkItems(payload.projectId).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ]);
      setDetail(dRes);
      setMembers(mRes.members);
      const idxMap: Record<string, { number?: number; title: string }> = {};
      for (const wi of listRes.items ?? []) {
        if (wi && typeof wi.id === "string" && typeof wi.title === "string") {
          idxMap[wi.id] = { number: wi.number, title: wi.title };
        }
      }
      setItemIndexById(idxMap);
      const nextTitle = `${formatWorkItemKey(dRes.item)} ${dRes.item.title}`;
      if (lastEmittedTitleRef.current !== nextTitle) {
        lastEmittedTitleRef.current = nextTitle;
        onTitleChangeRef.current?.(nextTitle);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载任务详情失败");
    } finally {
      setLoading(false);
    }
  }, [payload.projectId, payload.itemId]);

  useEffect(() => {
    void load();
  }, [load, studio?.workItemsVersionByProject[payload.projectId]]);

  const notifyChanged = () => {
    studio?.bumpWorkItemsVersion(payload.projectId);
  };

  useRegisterRightDockShell(layout === "dock" ? tabId : undefined, {
    openInMain: {
      label: "在主区打开工作项",
      onClick: () => {
        dispatchRightDockOpenMain({
          target: "board",
          projectId: payload.projectId,
          boardView: "kanban",
          itemId: payload.itemId,
          tabId,
        });
        onClosed?.();
      },
    },
    onRefresh: () => void load(),
    refreshing: loading,
    overflowItems: detail
      ? [
          {
            id: "claim",
            label:
              detail.item.assigneeMemberId &&
              detail.item.assigneeMemberId === studio?.currentMemberId
                ? "取消认领"
                : detail.item.assigneeMemberId
                  ? "转给我"
                  : "认领任务",
            icon: "user",
            disabled: busy,
            onSelect: () => {
              const cid = studio?.currentMemberId;
              if (!cid) return;
              void api
                .assignWorkItem(
                  payload.projectId,
                  detail.item.id,
                  detail.item.version,
                  detail.item.assigneeMemberId === cid ? null : cid,
                )
                .then(() => {
                  studio?.bumpWorkItemsVersion(payload.projectId);
                  return load();
                });
            },
          },
          {
            id: "copy-key",
            label: "复制任务编号",
            icon: "copy",
            onSelect: () => {
              void navigator.clipboard?.writeText(formatWorkItemKey(detail.item));
            },
          },
        ]
      : [],
  });

  if (loading && !detail) {
    return <div className="p-4 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">加载任务中…</div>;
  }
  if (!detail) {
    return (
      <div className="p-4 text-xs text-[var(--gs-danger)]">
        {error || "任务不存在或已被移除。"}
      </div>
    );
  }

  const item = detail.item;
  const watchers = (detail as WorkItemDetail & { watchers?: OrgMemberSummary[] }).watchers ?? [];
  const memberCandidates = [
    ...members,
    ...(studio?.members ?? []),
    item.owner,
    item.assignee,
    item.requester,
    item.reviewer,
    ...watchers,
  ];
  const currentCtx = {
    currentMemberId: studio?.currentMemberId ?? null,
    currentUserId: studio?.user?.id ?? null,
    currentUser: studio?.user ?? null,
  };
  const memberMap = buildMemberDisplayMap(memberCandidates, currentCtx);
  const memberOptions = buildMemberSelectOptions({
    members,
    extraMembers: [item.owner, item.assignee, item.requester, item.reviewer, ...watchers],
    studioMembers: studio?.members ?? [],
    selectedMemberId: item.assigneeMemberId,
    emptyOption: { value: "", label: "未指派（待认领）" },
    ...currentCtx,
  });
  const ownerSummary = item.owner
    ? item.owner
    : item.ownerMemberId && memberMap.has(item.ownerMemberId)
      ? (() => {
          const resolved = resolveMemberDisplay(item.ownerMemberId, memberMap);
          return resolved.isUnknown
            ? null
            : {
                id: resolved.id,
                kind: resolved.kind as OrgMemberSummary["kind"],
                displayName: resolved.displayName,
                slug: null,
                userId: null,
                avatar: {
                  ...(resolved.avatarId ? { avatarId: resolved.avatarId } : {}),
                  ...(resolved.avatarUrl ? { avatarUrl: resolved.avatarUrl } : {}),
                },
              };
        })()
      : null;
  const watcherBadges = (detail.watcherMemberIds ?? []).map((wid) => {
    const hydrated = watchers.find((w) => w.id === wid) ?? null;
    const resolved = resolveMemberDisplay(wid, memberMap, {
      preferredName: hydrated?.displayName,
      kind: hydrated?.kind,
      currentMemberId: studio?.currentMemberId ?? null,
    });
    return { id: wid, hydrated, resolved };
  });

  const handleTransition = async (toStatus: WorkItemStatus, reason?: string) => {
    if ((toStatus === "waiting" || toStatus === "blocked" || toStatus === "canceled") && !reason?.trim()) {
      setPendingStatus(toStatus);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.transitionWorkItem(payload.projectId, item.id, {
        expectedVersion: item.version,
        toStatus,
        waitingNote: toStatus === "waiting" ? reason : undefined,
        blockedReason: toStatus === "blocked" ? reason : undefined,
        reason,
      });
      setPendingStatus(null);
      setReasonDraft("");
      notifyChanged();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "状态更新失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePatch = async (patch: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await api.updateWorkItem(payload.projectId, item.id, {
        expectedVersion: item.version,
        ...patch,
      });
      notifyChanged();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const handleClaimToggle = async () => {
    setBusy(true);
    setError(null);
    try {
      if (item.assigneeMemberId && item.assigneeMemberId === studio?.currentMemberId) {
        await api.unclaimWorkItem(payload.projectId, item.id, item.version);
      } else {
        await api.claimWorkItem(payload.projectId, item.id, item.version);
      }
      notifyChanged();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchTicket = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.dispatchTicketFromWorkItem(payload.projectId, item.id, {
        title: item.title,
        mandate: item.descriptionMd || item.title,
      });
      notifyChanged();
      await load();
      openPane({
        kind: "worker_session",
        payload: { projectId: payload.projectId, jobId: res.ticketId },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "派发 CLI 工单失败");
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (choice?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.answerWorkItemDecision(payload.projectId, item.id, {
        choice,
        freeText: answerText.trim() || undefined,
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

  return (
    <div
      className={`flex h-full flex-col overflow-y-auto p-4 space-y-4 text-xs ${
        layout === "page" ? "mx-auto w-full max-w-[820px]" : ""
      }`}
      data-testid="work-item-right-dock-pane"
      data-layout={layout}
    >
      {layout === "dock" && entityChainNodes.length > 1 && (
        <nav
          aria-label="关联实体链"
          data-testid="right-dock-entity-chain"
          data-chain-current="work_item"
          className="-mx-4 -mt-4 flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 py-1.5 text-[11px]"
        >
          {entityChainNodes.map((node, idx) => (
            <Fragment key={node.kind}>
              {idx > 0 ? (
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  className="shrink-0 text-[var(--faint-foreground)]"
                />
              ) : null}
              {node.active ? (
                <span
                  aria-current="step"
                  data-testid={`entity-chain-node-${node.kind}`}
                  data-active="true"
                  title={`${node.shortTag}：${node.label}`}
                  className="inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-[6px] bg-[var(--surface-selected,var(--gs-surface-hover))] px-1.5 py-0.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                  <span className="truncate">{node.label}</span>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid={`entity-chain-link-${node.kind}`}
                  title={`在辅助面板打开${node.shortTag}：${node.label}`}
                  onClick={() => {
                    if (node.kind === "dag_task") {
                      onOpenDagTask?.(node.id);
                    } else if (node.kind === "worker_session") {
                      onOpenTicket?.(node.id);
                    }
                  }}
                  className="inline-flex max-w-[150px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                >
                  <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                  <span className="truncate">{node.label}</span>
                </button>
              )}
            </Fragment>
          ))}
        </nav>
      )}

      {/* Header */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            {formatWorkItemKey(item)} · {ITEM_TYPE_LABELS[item.itemType] ?? item.itemType} · {item.priority.toUpperCase()} · v{item.version}
          </span>
          <button
            type="button"
            onClick={async () => {
              await api.archiveOrDeleteWorkItem(payload.projectId, item.id, "archive");
              notifyChanged();
              closeTab();
            }}
            className="rounded p-1 text-[var(--gs-text-muted)] hover:bg-[var(--gs-danger-soft)] hover:text-[var(--gs-danger)]"
            title="归档任务"
            aria-label="归档任务"
          >
            <StudioIcon name="archive" className="h-3.5 w-3.5" />
          </button>
        </div>
        <h3 className="text-sm font-semibold text-[var(--gs-text)] leading-snug">
          {item.title}
        </h3>
      </div>

      {error && (
        <div className="rounded-lg bg-[var(--gs-danger-soft)] px-3 py-2 text-[var(--gs-danger)]">
          {error}
        </div>
      )}

      {/* Needs You decision card */}
      {item.status === "needs_you" && item.needsYouPayload && (
        <div
          data-testid="work-item-needs-you-card"
          className="rounded-[10px] border-0 bg-[var(--warning-soft,var(--gs-warning-soft))] p-3 space-y-2"
        >
          <div className="flex items-center gap-1.5 font-medium text-[var(--gs-text-strong)]">
            <StatusDot tone="warning" size={7} />
            需要你拍板
          </div>
          <p className="text-[var(--gs-text)]">{item.needsYouPayload.question}</p>
          {item.needsYouPayload.options.length > 0 && (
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
          )}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="补充说明或直接答复…"
              className="h-8 flex-1 rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] placeholder:text-[var(--muted-foreground,var(--gs-text-muted))] outline-none"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAnswer()}
              className="h-8 shrink-0 rounded-[7px] border-0 bg-[var(--primary,var(--gs-accent))] px-3 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] hover:opacity-90 disabled:opacity-50"
            >
              答复
            </button>
          </div>
        </div>
      )}

      {/* Status + claim + owner/assignee */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="mb-1 block text-[11px] text-[var(--gs-text-muted)]">状态</label>
          <StudioSelect
            value={item.status}
            onChange={(v) => void handleTransition(v as WorkItemStatus)}
            options={STATUS_OPTIONS}
            size="sm"
            disabled={busy}
          />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label className="block text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">执行人</label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClaimToggle()}
              className="rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--brand-soft,var(--gs-accent-soft))]"
            >
              {item.assigneeMemberId && item.assigneeMemberId === studio?.currentMemberId
                ? "取消认领"
                : item.assigneeMemberId
                  ? "转给我"
                  : "认领"}
            </button>
          </div>
          <StudioSelect
            testId="work-item-assignee-select"
            ariaLabel="执行人"
            value={item.assigneeMemberId ?? ""}
            preserveUnknownValue={false}
            onChange={(v) => {
              setBusy(true);
              setError(null);
              void api
                .assignWorkItem(payload.projectId, item.id, item.version, v || null)
                .then(() => {
                  notifyChanged();
                  return load();
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "指派执行人失败");
                })
                .finally(() => {
                  setBusy(false);
                });
            }}
            options={memberOptions}
            size="sm"
            disabled={busy}
          />
        </div>
      </div>

      {pendingStatus && (
        <div className="rounded-[8px] gs-ring-hairline bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 space-y-2">
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
            切换到「{formatStatusLabel(pendingStatus)}」需填写原因：
          </div>
          <input
            type="text"
            value={reasonDraft}
            onChange={(e) => setReasonDraft(e.target.value)}
            className="h-8 w-full rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] outline-none"
            placeholder="请填写说明…"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPendingStatus(null)}
              className="rounded-[6px] border-0 bg-transparent px-2.5 py-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!reasonDraft.trim()}
              onClick={() => void handleTransition(pendingStatus, reasonDraft)}
              className="rounded-[6px] border-0 bg-[var(--primary,var(--gs-accent))] px-2.5 py-1 text-[11px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] disabled:opacity-50"
            >
              确认
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">负责:</span>
          {item.ownerMemberId && onOpenMember ? (
            <button
              type="button"
              data-testid="work-item-member-owner"
              onClick={() => onOpenMember(item.ownerMemberId!)}
              className="rounded-md px-1 py-0.5 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <MemberMicroBadge
                member={ownerSummary}
                memberId={item.ownerMemberId}
                isCurrentUser={Boolean(
                  studio?.currentMemberId && item.ownerMemberId === studio.currentMemberId,
                )}
              />
            </button>
          ) : (
            <MemberMicroBadge
              member={ownerSummary}
              memberId={item.ownerMemberId}
              isCurrentUser={Boolean(
                studio?.currentMemberId && item.ownerMemberId === studio.currentMemberId,
              )}
            />
          )}
        </div>
      </div>

      {(item.requester || item.requesterMemberId || item.reviewer || item.reviewerMemberId || watcherBadges.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px]">
          {(item.requester || item.requesterMemberId) && (
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">提出:</span>
              {item.requesterMemberId && onOpenMember ? (
                <button
                  type="button"
                  data-testid="work-item-member-requester"
                  onClick={() => onOpenMember(item.requesterMemberId!)}
                  className="rounded-md px-1 py-0.5 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <MemberMicroBadge
                    member={item.requester}
                    memberId={item.requesterMemberId}
                    isCurrentUser={Boolean(
                      studio?.currentMemberId && item.requesterMemberId === studio.currentMemberId,
                    )}
                  />
                </button>
              ) : (
                <MemberMicroBadge
                  member={item.requester}
                  memberId={item.requesterMemberId}
                  isCurrentUser={Boolean(
                    studio?.currentMemberId && item.requesterMemberId === studio.currentMemberId,
                  )}
                />
              )}
            </div>
          )}
          {(item.reviewer || item.reviewerMemberId) && (
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">评审:</span>
              {item.reviewerMemberId && onOpenMember ? (
                <button
                  type="button"
                  data-testid="work-item-member-reviewer"
                  onClick={() => onOpenMember(item.reviewerMemberId!)}
                  className="rounded-md px-1 py-0.5 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <MemberMicroBadge
                    member={item.reviewer}
                    memberId={item.reviewerMemberId}
                    isCurrentUser={Boolean(
                      studio?.currentMemberId && item.reviewerMemberId === studio.currentMemberId,
                    )}
                  />
                </button>
              ) : (
                <MemberMicroBadge
                  member={item.reviewer}
                  memberId={item.reviewerMemberId}
                  isCurrentUser={Boolean(
                    studio?.currentMemberId && item.reviewerMemberId === studio.currentMemberId,
                  )}
                />
              )}
            </div>
          )}
          {watcherBadges.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">关注:</span>
              {watcherBadges.map(({ id, hydrated, resolved }) => {
                const badge = (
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
                            avatar: {
                              ...(resolved.avatarId ? { avatarId: resolved.avatarId } : {}),
                              ...(resolved.avatarUrl ? { avatarUrl: resolved.avatarUrl } : {}),
                            },
                          })
                    }
                    memberId={id}
                    isCurrentUser={resolved.isCurrentUser}
                  />
                );
                return onOpenMember ? (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onOpenMember(id)}
                    className="rounded-md px-1 py-0.5 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    {badge}
                  </button>
                ) : (
                  <span key={id}>{badge}</span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Schedule & progress */}
      <div className="grid grid-cols-2 gap-2.5 border-t border-[var(--gs-border)] pt-3">
        <div>
          <label className="mb-1 block text-[11px] text-[var(--gs-text-muted)]">开始日期</label>
          <input
            type="date"
            defaultValue={toDateInput(item.startAt)}
            onBlur={(e) => {
              const next = fromDateInput(e.target.value);
              if (next !== item.startAt) void handlePatch({ startAt: next });
            }}
            className="h-8 w-full rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">截止日期</label>
          <input
            type="date"
            defaultValue={toDateInput(item.dueAt)}
            onBlur={(e) => {
              const next = fromDateInput(e.target.value);
              if (next !== item.dueAt) void handlePatch({ dueAt: next });
            }}
            className="h-8 w-full rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] outline-none"
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] shrink-0">进度</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={item.progressPct}
          onChange={(e) => void handlePatch({ progressPct: Number(e.target.value) })}
          className="flex-1 cursor-pointer accent-[var(--foreground,var(--gs-text-strong))]"
        />
        <span className="w-8 text-right tabular-nums text-[11px] text-[var(--gs-text-secondary)]">
          {item.progressPct}%
        </span>
      </div>

      {/* Description & doneMeans */}
      {item.descriptionMd && (
        <div className="rounded-[10px] bg-[var(--surface,var(--gs-surface-subtle))] gs-ring-hairline p-2.5 text-[12px] text-[var(--foreground,var(--gs-text-secondary))]">
          <MarkdownContent
            content={item.descriptionMd}
            context={{
              surface: "generic",
              projectId: payload.projectId,
              onOpenKnowledgeDoc,
            }}
          />
        </div>
      )}
      {item.doneMeans && (
        <div className="text-[11px] text-[var(--gs-text-muted)]">
          完成标准：{item.doneMeans}
        </div>
      )}

      {/* Linked CLI tickets */}
      <section className="space-y-2 border-t border-[var(--gs-border)] pt-3">
        <div className="flex items-center justify-between">
          <h4 className="font-medium text-[var(--gs-text)]">
            关联 CLI 工单 ({detail.linkedTickets.length})
          </h4>
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="play"
            disabled={busy}
            title="派发 CLI 执行"
            aria-label="派发 CLI 执行"
            onClick={() => void handleDispatchTicket()}
          >
            派发
          </Button>
        </div>
        {detail.linkedTickets.length === 0 ? (
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            纯人工任务可直接标记完成；如需代理执行可点击右侧「派发」。
          </div>
        ) : (
          <div className="divide-y divide-[var(--border,var(--gs-hairline))]">
            {detail.linkedTickets.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() =>
                  openPane({
                    kind: "worker_session",
                    payload: { projectId: payload.projectId, jobId: t.id },
                  })
                }
                className="flex w-full items-center justify-between rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <span className="truncate text-[var(--foreground,var(--gs-text))]">{t.title}</span>
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {getWorkerStatusLabel(t.status)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Dependencies (resolved WI-# + titles, never bare UUIDs) */}
      <section
        data-testid="work-item-dependencies-section"
        className="space-y-2 border-t border-[var(--border,var(--gs-border))] pt-3"
      >
        <h4 className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
          前后置依赖 ({detail.dependencies.length + detail.dependents.length})
        </h4>
        {detail.dependencies.length === 0 && detail.dependents.length === 0 ? (
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">暂无前后置依赖关系。</div>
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
                  <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {dep.depType === "finish_to_start"
                      ? "完成后开始"
                      : dep.depType === "start_to_start"
                        ? "同时开始"
                        : dep.depType === "finish_to_finish"
                          ? "同时完成"
                          : dep.depType === "start_to_finish"
                            ? "开始后完成"
                            : dep.depType}
                  </span>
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
                  <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {dep.depType === "finish_to_start"
                      ? "完成后开始"
                      : dep.depType === "start_to_start"
                        ? "同时开始"
                        : dep.depType === "finish_to_finish"
                          ? "同时完成"
                          : dep.depType === "start_to_finish"
                            ? "开始后完成"
                            : dep.depType}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Checklists */}
      <section className="space-y-2 border-t border-[var(--gs-border)] pt-3">
        <h4 className="font-medium text-[var(--gs-text)]">
          检查清单 ({detail.checklists.filter((c) => c.isDone).length}/{detail.checklists.length})
        </h4>
        <div className="space-y-1">
          {detail.checklists.map((cl) => (
            <div key={cl.id} className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cl.isDone}
                  onChange={(e) =>
                    void api
                      .updateWorkItemChecklist(payload.projectId, item.id, cl.id, {
                        isDone: e.target.checked,
                      })
                      .then(() => {
                        notifyChanged();
                        return load();
                      })
                  }
                />
                <span className={cl.isDone ? "line-through text-[var(--gs-text-muted)]" : ""}>
                  {cl.title}
                </span>
              </label>
              <button
                type="button"
                onClick={() =>
                  void api
                    .deleteWorkItemChecklist(payload.projectId, item.id, cl.id)
                    .then(() => {
                      notifyChanged();
                      return load();
                    })
                }
                className="text-[var(--gs-text-muted)] hover:text-[var(--gs-danger)]"
                title="删除检查项"
                aria-label="删除检查项"
              >
                <StudioIcon name="close" className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={checklistInput}
            onChange={(e) => setChecklistInput(e.target.value)}
            placeholder="添加检查项…"
            className="h-8 flex-1 rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] outline-none"
          />
          <Button
            variant="secondary"
            size="md"
            disabled={!checklistInput.trim()}
            onClick={() =>
              void api
                .addWorkItemChecklist(payload.projectId, item.id, checklistInput.trim())
                .then(() => {
                  setChecklistInput("");
                  notifyChanged();
                  return load();
                })
            }
          >
            添加
          </Button>
        </div>
      </section>

      {/* Comments & audit trail */}
      <section className="space-y-2 border-t border-[var(--gs-border)] pt-3">
        <h4 className="font-medium text-[var(--gs-text)]">动态与评论</h4>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={commentInput}
            onChange={(e) => setCommentInput(e.target.value)}
            placeholder="添加评论…"
            className="h-8 flex-1 rounded-[7px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 text-[12px] outline-none"
          />
          <button
            type="button"
            disabled={!commentInput.trim()}
            onClick={() =>
              void api
                .addWorkItemComment(payload.projectId, item.id, commentInput.trim())
                .then(() => {
                  setCommentInput("");
                  return load();
                })
            }
            className={`h-8 shrink-0 rounded-[7px] border-0 px-3 text-[12px] font-medium transition ${
              commentInput.trim()
                ? "bg-[var(--primary,var(--gs-accent))] text-[var(--primary-foreground,var(--gs-accent-fg))] hover:opacity-90"
                : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))] cursor-not-allowed"
            }`}
          >
            发送
          </button>
        </div>
        <div className="space-y-1.5 max-h-48 overflow-y-auto gs-scroll-chain-y">
          {detail.events.slice(-20).reverse().map((ev) => (
            <div
              key={ev.id}
              className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <span>
                  {resolveMemberDisplay(ev.actorMemberId, memberMap, {
                    preferredName: ev.actorDisplayName,
                    fallbackLabel: "系统",
                    currentMemberId: studio?.currentMemberId ?? null,
                  }).displayName}{" "}
                  · {WORK_ITEM_EVENT_LABELS[ev.kind] ?? ev.kind}
                </span>
                <span className="tabular-nums">
                  {new Date(ev.createdAt).toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })}
                </span>
              </div>
              {ev.bodyMd && <div className="mt-0.5 text-[var(--foreground,var(--gs-text))]">{ev.bodyMd}</div>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
