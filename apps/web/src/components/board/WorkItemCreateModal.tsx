import { useState } from "react";
import type {
  ProjectOrgMember,
  WorkItemPriority,
  WorkItemType,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { buildMemberSelectOptions } from "../../lib/member-display";
import { useOptionalStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

interface WorkItemCreateModalProps {
  projectId: string;
  members: ProjectOrgMember[];
  currentMemberId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}

const ITEM_TYPE_OPTIONS = [
  { value: "task", label: "任务 (Task)" },
  { value: "feature", label: "功能 (Feature)" },
  { value: "bug", label: "缺陷 (Bug)" },
  { value: "design", label: "策划 (Design)" },
  { value: "art", label: "美术 (Art)" },
  { value: "qa", label: "测试 (QA)" },
  { value: "milestone", label: "里程碑 (Milestone)" },
  { value: "ops", label: "运维 (Ops)" },
];

const PRIORITY_OPTIONS = [
  { value: "p0", label: "P0 · 紧急" },
  { value: "p1", label: "P1 · 高" },
  { value: "p2", label: "P2 · 中" },
  { value: "p3", label: "P3 · 低" },
];

function parseDateInput(val: string): number | null {
  if (!val) return null;
  const ms = Date.parse(`${val}T00:00:00`);
  return Number.isFinite(ms) ? ms : null;
}

export function WorkItemCreateModal({
  projectId,
  members,
  currentMemberId,
  onClose,
  onCreated,
}: WorkItemCreateModalProps) {
  const studio = useOptionalStudio();
  const [title, setTitle] = useState("");
  const [descriptionMd, setDescriptionMd] = useState("");
  const [doneMeans, setDoneMeans] = useState("");
  const [itemType, setItemType] = useState<WorkItemType>("task");
  const [priority, setPriority] = useState<WorkItemPriority>("p2");
  const [phaseName, setPhaseName] = useState("");
  const [ownerMemberId, setOwnerMemberId] = useState(
    currentMemberId || members[0]?.memberId || "",
  );
  const [assigneeMemberId, setAssigneeMemberId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [estimateHours, setEstimateHours] = useState("");
  const [isMilestone, setIsMilestone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveCurrentMemberId = currentMemberId ?? studio?.currentMemberId ?? null;
  const memberOptions = buildMemberSelectOptions({
    members,
    studioMembers: studio?.members ?? [],
    selectedMemberId: ownerMemberId || assigneeMemberId || effectiveCurrentMemberId,
    includeKindSuffix: true,
    currentMemberId: effectiveCurrentMemberId,
    currentUserId: studio?.user?.id ?? null,
    currentUser: studio?.user ?? null,
  });
  const assigneeOptions = buildMemberSelectOptions({
    members,
    studioMembers: studio?.members ?? [],
    selectedMemberId: assigneeMemberId,
    emptyOption: { value: "", label: "未指派（待认领）" },
    includeKindSuffix: true,
    currentMemberId: effectiveCurrentMemberId,
    currentUserId: studio?.user?.id ?? null,
    currentUser: studio?.user ?? null,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("请输入任务标题");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.createWorkItem(projectId, {
        title: title.trim(),
        descriptionMd: descriptionMd.trim(),
        doneMeans: doneMeans.trim(),
        itemType,
        priority,
        phaseName: phaseName.trim(),
        ownerMemberId: ownerMemberId || undefined,
        assigneeMemberId: assigneeMemberId || null,
        startAt: parseDateInput(startDate),
        dueAt: parseDateInput(dueDate),
        estimateHours: estimateHours ? Number(estimateHours) : null,
        isMilestone: isMilestone || itemType === "milestone",
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建任务失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      data-testid="work-item-create-modal"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[var(--gs-text)]">新建任务</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="close" className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--gs-text-secondary)]">
              标题
            </label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：完成 Boss 三阶段血条 UI 稿"
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-sm text-[var(--gs-text)] outline-none focus:border-[var(--gs-accent)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">类型</label>
              <StudioSelect
                value={itemType}
                onChange={(v) => setItemType(v as WorkItemType)}
                options={ITEM_TYPE_OPTIONS}
                size="sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">优先级</label>
              <StudioSelect
                value={priority}
                onChange={(v) => setPriority(v as WorkItemPriority)}
                options={PRIORITY_OPTIONS}
                size="sm"
              />
            </div>
          </div>

          {memberOptions.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">负责人</label>
                <StudioSelect
                  value={ownerMemberId}
                  preserveUnknownValue={false}
                  onChange={setOwnerMemberId}
                  options={memberOptions}
                  size="sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">执行人</label>
                <StudioSelect
                  value={assigneeMemberId}
                  preserveUnknownValue={false}
                  onChange={setAssigneeMemberId}
                  options={assigneeOptions}
                  size="sm"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">开始日期</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">截止日期</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">预估工时</label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={estimateHours}
                onChange={(e) => setEstimateHours(e.target.value)}
                placeholder="8"
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-center">
            <input
              type="text"
              value={phaseName}
              onChange={(e) => setPhaseName(e.target.value)}
              placeholder="阶段/分组（可选，如 M1 原型）"
              className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
            />
            <label className="flex items-center gap-2 text-xs text-[var(--gs-text-secondary)]">
              <input
                type="checkbox"
                checked={isMilestone || itemType === "milestone"}
                onChange={(e) => setIsMilestone(e.target.checked)}
              />
              标记为里程碑节点
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">说明</label>
            <textarea
              rows={3}
              value={descriptionMd}
              onChange={(e) => setDescriptionMd(e.target.value)}
              placeholder="补充背景、范围或验收细节…"
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text)] outline-none focus:border-[var(--gs-accent)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--gs-text-secondary)]">完成标准</label>
            <input
              type="text"
              value={doneMeans}
              onChange={(e) => setDoneMeans(e.target.value)}
              placeholder="例如：真机 60fps 截图验收通过"
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-xs text-[var(--gs-text)] outline-none focus:border-[var(--gs-accent)]"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--gs-border)] px-3.5 py-1.5 text-xs text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[var(--gs-accent)] px-4 py-1.5 text-xs font-medium text-[var(--gs-accent-fg)] hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? "创建中…" : "创建任务"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
