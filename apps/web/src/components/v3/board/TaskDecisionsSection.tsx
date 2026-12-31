import { useMemo, useRef, useState } from "react";
import type {
  TaskArtifactOpenTarget,
  TaskDecisionOption,
  TaskDecisionRecord,
  TaskDecisionStatus,
  TaskProcessRecord,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StudioSelect } from "../../ui/StudioSelect";
import { useToast } from "../../ui/Toast";

export interface TaskDecisionsSectionProps {
  projectId: string;
  itemId: string;
  decisions: ReadonlyArray<TaskDecisionRecord>;
  processRecords: ReadonlyArray<TaskProcessRecord>;
  hasOriginThread: boolean;
  composerOpen: boolean;
  onSetComposerOpen: (open: boolean) => void;
  busy: boolean;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onOpenOriginThread: () => void;
  onChanged: (opts?: { refreshDocs?: boolean }) => Promise<void> | void;
}

const STATUS_META: Readonly<Record<TaskDecisionStatus, { label: string; className: string }>> = {
  decided: {
    label: "已拍板",
    className: "bg-[var(--success-soft,var(--gs-success-soft))] text-[var(--success,var(--gs-success))]",
  },
  open: {
    label: "待拍板",
    className: "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--warning,var(--gs-warning))]",
  },
  superseded: {
    label: "已推翻",
    className: "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]",
  },
};

const STATUS_OPTIONS: ReadonlyArray<{ value: TaskDecisionStatus; label: string }> = [
  { value: "decided", label: "已拍板" },
  { value: "open", label: "待拍板" },
  { value: "superseded", label: "已推翻" },
];

function formatDecisionDate(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

function DecisionCard({
  projectId,
  itemId,
  decision,
  processRecords,
  hasOriginThread,
  parentBusy,
  onEdit,
  onOpenTarget,
  onOpenOriginThread,
  onChanged,
}: {
  projectId: string;
  itemId: string;
  decision: TaskDecisionRecord;
  processRecords: ReadonlyArray<TaskProcessRecord>;
  hasOriginThread: boolean;
  parentBusy: boolean;
  onEdit: (d: TaskDecisionRecord) => void;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onOpenOriginThread: () => void;
  onChanged: (opts?: { refreshDocs?: boolean }) => Promise<void> | void;
}) {
  const toast = useToast();
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const statusBtnRef = useRef<HTMLButtonElement | null>(null);

  const meta = STATUS_META[decision.status] ?? STATUS_META.open;
  const busy = parentBusy || localBusy;

  const matchedTrace = useMemo(() => {
    const ref = decision.traceRef?.trim();
    if (!ref) return null;
    const direct = processRecords.find((r) => r.id === ref);
    if (direct) return direct;
    const lower = ref.toLowerCase();
    return (
      processRecords.find(
        (r) => r.id.toLowerCase().includes(lower) || r.title.toLowerCase().includes(lower),
      ) ?? null
    );
  }, [decision.traceRef, processRecords]);

  const statusMenuItems: MenuItem[] = useMemo(
    () =>
      STATUS_OPTIONS.map((opt) => ({
        id: opt.value,
        label: opt.label,
        checked: opt.value === decision.status,
        onSelect: () => {
          setLocalBusy(true);
          void api
            .updateWorkItemDecision(projectId, itemId, decision.id, { status: opt.value })
            .then(() => onChanged())
            .catch((err) => {
              toast.error(err instanceof Error ? err.message : "更新决策状态失败");
            })
            .finally(() => setLocalBusy(false));
        },
      })),
    [decision.id, decision.status, itemId, onChanged, projectId, toast],
  );

  const handleDelete = async () => {
    setLocalBusy(true);
    try {
      await api.deleteWorkItemDecision(projectId, itemId, decision.id);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除决策失败");
    } finally {
      setLocalBusy(false);
    }
  };

  const handlePromote = async () => {
    setLocalBusy(true);
    try {
      await api.promoteWorkItemDecision(projectId, itemId, decision.id, {
        category: "general",
        role: "conclusion",
      });
      toast.success("已沉淀为文档");
      await onChanged({ refreshDocs: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "沉淀文档失败");
    } finally {
      setLocalBusy(false);
    }
  };

  const dateText = formatDecisionDate(decision.decidedAt ?? decision.updatedAt);
  const metaText = [decision.decidedByName || "", dateText].filter(Boolean).join(" · ");
  const hasFooterActions = Boolean(
    matchedTrace ||
      (decision.traceRef && hasOriginThread) ||
      decision.promotedDocPath ||
      decision.status === "decided",
  );

  return (
    <article
      data-testid={`work-detail-decision-${decision.id}`}
      className="gs-ring-hairline space-y-2 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] px-3.5 py-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 text-[13px] font-medium leading-[19px] text-[var(--foreground,var(--gs-text-strong))]">
          {decision.title}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            ref={statusBtnRef}
            type="button"
            data-testid={`work-detail-decision-status-${decision.id}`}
            aria-haspopup="menu"
            aria-expanded={statusMenuOpen}
            disabled={busy}
            onClick={() => setStatusMenuOpen((v) => !v)}
            className={`inline-flex h-[22px] shrink-0 items-center rounded-[4px] border-0 px-1.5 text-[11px] font-medium transition-opacity hover:opacity-85 ${meta.className}`}
          >
            {meta.label}
          </button>
          <IconActionButton
            icon="edit"
            size="sm"
            label="编辑决策"
            tooltip="编辑决策"
            disabled={busy}
            onClick={() => onEdit(decision)}
          />
          <IconActionButton
            icon="trash"
            size="sm"
            label="删除决策"
            tooltip="删除决策"
            disabled={busy}
            onClick={() => void handleDelete()}
          />
        </div>
      </div>

      {decision.rationale?.trim() ? (
        <p className="m-0 text-[12px] leading-[19px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
          <span className="font-medium text-[var(--foreground,var(--gs-text))]">拍板依据：</span>
          {decision.rationale}
        </p>
      ) : null}

      {decision.options && decision.options.length > 0 ? (
        <div className="overflow-x-auto rounded-[6px] border border-[var(--border,var(--gs-hairline))]">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-[var(--border,var(--gs-hairline))] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-left text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                <th className="px-2.5 py-1.5 font-medium">备选方案</th>
                <th className="px-2.5 py-1.5 font-medium">优势</th>
                <th className="px-2.5 py-1.5 font-medium">放弃/注意点</th>
              </tr>
            </thead>
            <tbody>
              {decision.options.map((opt, idx) => (
                <tr
                  key={`${opt.label}-${idx}`}
                  className={
                    opt.chosen
                      ? "bg-[var(--success-soft,var(--gs-success-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "border-t border-[var(--border,var(--gs-hairline))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                  }
                >
                  <td className="px-2.5 py-1.5 font-medium">
                    {opt.label}
                    {opt.chosen ? <span className="ml-1 text-[var(--success,var(--gs-success))]">✓</span> : null}
                  </td>
                  <td className="px-2.5 py-1.5">{opt.pros || "—"}</td>
                  <td className="px-2.5 py-1.5">{opt.cons || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {metaText || hasFooterActions ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
          {metaText ? <span>{metaText}</span> : null}
          <div className="ml-auto flex flex-wrap items-center gap-1">
          {matchedTrace ? (
            <button
              type="button"
              onClick={() => onOpenTarget(matchedTrace.openTarget)}
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <span>查看过程依据 →</span>
            </button>
          ) : decision.traceRef && hasOriginThread ? (
            <button
              type="button"
              onClick={onOpenOriginThread}
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <span>查看讨论依据 →</span>
            </button>
          ) : null}

          {decision.promotedDocPath ? (
            <button
              type="button"
              data-testid={`work-detail-decision-promoted-${decision.id}`}
              onClick={() =>
                onOpenTarget({
                  kind: "knowledge_doc",
                  projectId,
                  path: decision.promotedDocPath!,
                  title: decision.title,
                })
              }
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span>查看沉淀文档</span>
              <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
            </button>
          ) : decision.status === "decided" ? (
            <button
              type="button"
              data-testid={`work-detail-decision-promote-${decision.id}`}
              disabled={busy}
              onClick={() => void handlePromote()}
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
            >
              <span>沉淀为文档</span>
            </button>
          ) : null}
          </div>
        </div>
      ) : null}

      <Menu
        open={statusMenuOpen}
        items={statusMenuItems}
        onClose={() => setStatusMenuOpen(false)}
        anchorRef={statusBtnRef}
        ignoreOutsideRefs={[statusBtnRef]}
        ariaLabel="切换决策状态"
        minWidth={128}
      />
    </article>
  );
}

/**
 * 任务内关键决策区：
 * - 严格留在任务容器内（默认不污染文档域）
 * - 支持内联新增/编辑/删除/状态切换、备选方案对比表及按需手动「沉淀为文档」
 * - 0 决策且未打开新增表单时彻底隐藏
 */
export function TaskDecisionsSection({
  projectId,
  itemId,
  decisions,
  processRecords,
  hasOriginThread,
  composerOpen,
  onSetComposerOpen,
  busy,
  onOpenTarget,
  onOpenOriginThread,
  onChanged,
}: TaskDecisionsSectionProps) {
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [statusDraft, setStatusDraft] = useState<TaskDecisionStatus>("decided");
  const [rationaleDraft, setRationaleDraft] = useState("");
  const [optionsDraft, setOptionsDraft] = useState<TaskDecisionOption[]>([]);
  const [saving, setSaving] = useState(false);

  const formVisible = composerOpen || editingId !== null;
  if (decisions.length === 0 && !formVisible) {
    return null;
  }

  const resetForm = () => {
    setEditingId(null);
    setTitleDraft("");
    setStatusDraft("decided");
    setRationaleDraft("");
    setOptionsDraft([]);
    onSetComposerOpen(false);
  };

  const openCreateForm = () => {
    setEditingId(null);
    setTitleDraft("");
    setStatusDraft("decided");
    setRationaleDraft("");
    setOptionsDraft([]);
    onSetComposerOpen(true);
  };

  const openEditForm = (d: TaskDecisionRecord) => {
    setEditingId(d.id);
    setTitleDraft(d.title);
    setStatusDraft(d.status);
    setRationaleDraft(d.rationale);
    setOptionsDraft(d.options ? d.options.map((o) => ({ ...o })) : []);
    onSetComposerOpen(false);
  };

  const handleSave = async () => {
    const cleanTitle = titleDraft.trim();
    if (!cleanTitle) return;
    const cleanOptions = optionsDraft
      .map((o) => ({
        label: o.label.trim(),
        pros: o.pros?.trim() || undefined,
        cons: o.cons?.trim() || undefined,
        chosen: Boolean(o.chosen),
      }))
      .filter((o) => o.label.length > 0);
    setSaving(true);
    try {
      if (editingId) {
        await api.updateWorkItemDecision(projectId, itemId, editingId, {
          title: cleanTitle,
          status: statusDraft,
          rationale: rationaleDraft.trim(),
          options: cleanOptions,
        });
      } else {
        await api.createWorkItemDecision(projectId, itemId, {
          title: cleanTitle,
          status: statusDraft,
          rationale: rationaleDraft.trim(),
          options: cleanOptions,
        });
      }
      resetForm();
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存决策失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      data-testid="work-detail-decisions-section"
      className="gs-hairline-t space-y-3 pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
            关键决策
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {decisions.length}
          </span>
        </div>
        {!formVisible ? (
          <button
            type="button"
            data-testid="work-detail-add-decision-btn"
            onClick={openCreateForm}
            className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="plus" size="xs" aria-hidden />
            <span>记录决策</span>
          </button>
        ) : null}
      </div>

      {formVisible ? (
        <div
          data-testid="work-detail-decision-form"
          className="gs-ring-hairline space-y-2.5 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="决策标题"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              placeholder="简明写清拍板结论…"
              className="h-[28px] min-w-[200px] flex-1 rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none"
            />
            <StudioSelect
              ariaLabel="决策状态"
              value={statusDraft}
              onChange={(v) => setStatusDraft(v as TaskDecisionStatus)}
              options={STATUS_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              size="sm"
            />
          </div>
          <textarea
            rows={2}
            aria-label="拍板依据"
            value={rationaleDraft}
            onChange={(e) => setRationaleDraft(e.target.value)}
            placeholder="记录拍板依据、排除其他方案的原因…"
            className="w-full rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2.5 py-1.5 text-[12px] leading-5 text-[var(--foreground,var(--gs-text))] outline-none"
          />
          {optionsDraft.length > 0 ? (
            <div className="space-y-1.5">
              {optionsDraft.map((opt, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto] sm:items-center">
                  <input
                    type="text"
                    value={opt.label}
                    placeholder="方案名称"
                    onChange={(e) =>
                      setOptionsDraft((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, label: e.target.value } : row)),
                      )
                    }
                    className="h-[26px] rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2 text-[12px] outline-none"
                  />
                  <input
                    type="text"
                    value={opt.pros ?? ""}
                    placeholder="优势"
                    onChange={(e) =>
                      setOptionsDraft((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, pros: e.target.value } : row)),
                      )
                    }
                    className="h-[26px] rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2 text-[12px] outline-none"
                  />
                  <input
                    type="text"
                    value={opt.cons ?? ""}
                    placeholder="放弃/注意点"
                    onChange={(e) =>
                      setOptionsDraft((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, cons: e.target.value } : row)),
                      )
                    }
                    className="h-[26px] rounded-[6px] border border-[var(--input-border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-2 text-[12px] outline-none"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                    <input
                      type="checkbox"
                      checked={Boolean(opt.chosen)}
                      onChange={(e) =>
                        setOptionsDraft((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, chosen: e.target.checked } : row)),
                        )
                      }
                    />
                    <span>选用</span>
                  </label>
                  <IconActionButton
                    icon="close"
                    size="sm"
                    label="移除方案"
                    onClick={() =>
                      setOptionsDraft((prev) => prev.filter((_, i) => i !== idx))
                    }
                  />
                </div>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setOptionsDraft((prev) => [...prev, { label: "", pros: "", cons: "", chosen: false }])
              }
              className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="plus" size="xs" aria-hidden />
              <span>新增备选方案</span>
            </button>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={resetForm}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                testId="work-detail-decision-save-btn"
                disabled={saving || !titleDraft.trim()}
                onClick={() => void handleSave()}
              >
                {editingId ? "保存修改" : "保存决策"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {decisions.length > 0 ? (
        <div className="flex flex-col gap-2">
          {decisions.map((dec) => (
            <DecisionCard
              key={dec.id}
              projectId={projectId}
              itemId={itemId}
              decision={dec}
              processRecords={processRecords}
              hasOriginThread={hasOriginThread}
              parentBusy={busy}
              onEdit={openEditForm}
              onOpenTarget={onOpenTarget}
              onOpenOriginThread={onOpenOriginThread}
              onChanged={onChanged}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
