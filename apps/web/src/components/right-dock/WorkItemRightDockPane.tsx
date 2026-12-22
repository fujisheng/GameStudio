import { useCallback, useEffect, useState } from "react";
import type {
  ProjectOrgMember,
  WorkItemDetail,
  WorkItemStatus,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import type { RightDockPaneRenderContext, WorkItemPanePayload } from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import { MemberMicroBadge } from "../board/WorkItemCard";

const STATUS_OPTIONS = [
  { value: "planned", label: "待办" },
  { value: "in_progress", label: "进行中" },
  { value: "waiting", label: "等待外部" },
  { value: "needs_you", label: "待拍板" },
  { value: "blocked", label: "受阻" },
  { value: "done", label: "已完成" },
  { value: "canceled", label: "已取消" },
];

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
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<WorkItemPanePayload>) {
  const studio = useOptionalStudio();
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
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
      const [dRes, mRes] = await Promise.all([
        api.getWorkItemDetail(payload.projectId, payload.itemId),
        api.listProjectOrgMembers(payload.projectId).catch(() => ({ members: [] as ProjectOrgMember[] })),
      ]);
      setDetail(dRes);
      setMembers(mRes.members);
      updateTab({ title: `#${dRes.item.number} ${dRes.item.title}` });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载任务详情失败");
    } finally {
      setLoading(false);
    }
  }, [payload.projectId, payload.itemId, updateTab]);

  useEffect(() => {
    void load();
  }, [load, studio?.workItemsVersionByProject[payload.projectId]]);

  const notifyChanged = () => {
    studio?.bumpWorkItemsVersion(payload.projectId);
  };

  if (loading && !detail) {
    return <div className="p-4 text-xs text-[var(--gs-text-muted)]">加载任务中…</div>;
  }
  if (!detail) {
    return (
      <div className="p-4 text-xs text-[var(--gs-danger)]">
        {error || "任务不存在或已被移除。"}
      </div>
    );
  }

  const item = detail.item;
  const memberOptions = [
    { value: "", label: "未指派（待认领）" },
    ...members.map((m) => ({ value: m.memberId, label: m.displayName })),
  ];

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

  return (
    <div
      className="flex h-full flex-col overflow-y-auto p-4 space-y-4 text-xs"
      data-testid="work-item-right-dock-pane"
    >
      {/* Header */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] text-[var(--gs-text-muted)]">
            #{item.number} · {item.itemType} · {item.priority.toUpperCase()} · v{item.version}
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
        <div className="rounded-xl border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] p-3 space-y-2">
          <div className="flex items-center gap-1.5 font-medium text-[var(--gs-warning)]">
            <StudioIcon name="alert-triangle" className="h-3.5 w-3.5" />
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
                  className="rounded-lg border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-1.5">
            <input
              type="text"
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              placeholder="补充说明或直接答复…"
              className="flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2.5 py-1 text-[11px]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAnswer()}
              className="rounded-lg bg-[var(--gs-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--gs-accent-fg)]"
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
          <label className="mb-1 block text-[11px] text-[var(--gs-text-muted)]">执行人</label>
          <StudioSelect
            value={item.assigneeMemberId ?? ""}
            onChange={(v) =>
              void api
                .assignWorkItem(payload.projectId, item.id, item.version, v || null)
                .then(() => {
                  notifyChanged();
                  return load();
                })
            }
            options={memberOptions}
            size="sm"
            disabled={busy}
          />
        </div>
      </div>

      {pendingStatus && (
        <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2">
          <div className="text-[11px] text-[var(--gs-text-secondary)]">
            切换到「{pendingStatus}」需填写原因：
          </div>
          <input
            type="text"
            value={reasonDraft}
            onChange={(e) => setReasonDraft(e.target.value)}
            className="w-full rounded border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-1 text-xs"
            placeholder="请填写说明…"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPendingStatus(null)}
              className="rounded border border-[var(--gs-border)] px-2 py-1 text-[11px]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!reasonDraft.trim()}
              onClick={() => void handleTransition(pendingStatus, reasonDraft)}
              className="rounded bg-[var(--gs-accent)] px-2 py-1 text-[11px] text-[var(--gs-accent-fg)] disabled:opacity-50"
            >
              确认
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[var(--gs-text-muted)]">负责:</span>
          <MemberMicroBadge member={item.owner} />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleClaimToggle()}
          className="rounded-md border border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
        >
          {item.assigneeMemberId && item.assigneeMemberId === studio?.currentMemberId
            ? "取消认领"
            : item.assigneeMemberId
              ? "转给我"
              : "认领任务"}
        </button>
      </div>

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
            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-[var(--gs-text-muted)]">截止日期</label>
          <input
            type="date"
            defaultValue={toDateInput(item.dueAt)}
            onBlur={(e) => {
              const next = fromDateInput(e.target.value);
              if (next !== item.dueAt) void handlePatch({ dueAt: next });
            }}
            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-xs"
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-[11px] text-[var(--gs-text-muted)] shrink-0">进度</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={item.progressPct}
          onChange={(e) => void handlePatch({ progressPct: Number(e.target.value) })}
          className="flex-1"
        />
        <span className="w-8 text-right tabular-nums text-[11px] text-[var(--gs-text-secondary)]">
          {item.progressPct}%
        </span>
      </div>

      {/* Description & doneMeans */}
      {item.descriptionMd && (
        <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 whitespace-pre-wrap text-[var(--gs-text-secondary)]">
          {item.descriptionMd}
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
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDispatchTicket()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)]"
          >
            <StudioIcon name="play" className="h-3 w-3" />
            派发 CLI 执行
          </button>
        </div>
        {detail.linkedTickets.length === 0 ? (
          <div className="text-[11px] text-[var(--gs-text-muted)]">
            纯人工任务可直接标记完成；如需代理执行可点击上方派发。
          </div>
        ) : (
          <div className="space-y-1">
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
                className="flex w-full items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--gs-surface-subtle)]"
              >
                <span className="truncate text-[var(--gs-text)]">{t.title}</span>
                <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">{t.status}</span>
              </button>
            ))}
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
              >
                <StudioIcon name="close" className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={checklistInput}
            onChange={(e) => setChecklistInput(e.target.value)}
            placeholder="添加检查项…"
            className="flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1 text-xs"
          />
          <button
            type="button"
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
            className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px] disabled:opacity-50"
          >
            添加
          </button>
        </div>
      </section>

      {/* Comments & audit trail */}
      <section className="space-y-2 border-t border-[var(--gs-border)] pt-3">
        <h4 className="font-medium text-[var(--gs-text)]">动态与评论</h4>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={commentInput}
            onChange={(e) => setCommentInput(e.target.value)}
            placeholder="添加评论…"
            className="flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1 text-xs"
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
            className="rounded-lg bg-[var(--gs-accent)] px-2.5 py-1 text-[11px] text-[var(--gs-accent-fg)] disabled:opacity-50"
          >
            发送
          </button>
        </div>
        <div className="space-y-1.5 max-h-48 overflow-y-auto">
          {detail.events.slice(-20).reverse().map((ev) => (
            <div
              key={ev.id}
              className="rounded-lg bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between text-[10px] text-[var(--gs-text-muted)]">
                <span>
                  {ev.actorDisplayName || "系统"} · {ev.kind}
                </span>
                <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
              </div>
              {ev.bodyMd && <div className="mt-0.5 text-[var(--gs-text)]">{ev.bodyMd}</div>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
