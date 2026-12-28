import { useEffect, useState } from "react";
import type { SchedulingTaskType } from "@gamestudio/protocol";
import {
  spawnMemberAgents,
  type MemberAgentSpawnItemInput,
  type SpawnMemberAgentsResponse,
} from "../../../lib/api-v3/member-agents";
import { StudioIcon } from "../../icons";
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";

export type SpawnAgentExecutionMode = "coding" | "explore";

interface AgentTaskDraft {
  id: string;
  title: string;
  mandate: string;
  mode: SpawnAgentExecutionMode;
  taskType: SchedulingTaskType | "";
}

const EXPLORE_MANDATE_PREFIX = "[只读探索模式：仅调研与分析代码/文档，不修改工作区文件]";
const MAX_BATCH_DRAFTS = 20;

const TASK_TYPE_OPTIONS: ReadonlyArray<{ value: SchedulingTaskType | ""; label: string }> = [
  { value: "", label: "自动匹配" },
  { value: "coding", label: "程序开发" },
  { value: "frontend_ui", label: "前端 / UI" },
  { value: "design", label: "策划设计" },
  { value: "qa_verify", label: "测试验收" },
  { value: "art_audio", label: "美术 / 音频" },
  { value: "docs_ops", label: "文档 / 运维" },
  { value: "integration", label: "集成收口" },
];

let draftCounter = 0;

function createEmptyDraft(): AgentTaskDraft {
  draftCounter += 1;
  return {
    id: `agent-draft-${draftCounter}`,
    title: "",
    mandate: "",
    mode: "coding",
    taskType: "",
  };
}

function buildSpawnItem(draft: AgentTaskDraft): MemberAgentSpawnItemInput {
  const title = draft.title.trim();
  const rawMandate = draft.mandate.trim();
  const isExplore = draft.mode === "explore";
  const mandate =
    isExplore && !rawMandate.includes("[只读探索模式")
      ? `${EXPLORE_MANDATE_PREFIX}\n${rawMandate}`
      : rawMandate;
  const resolvedTaskType: SchedulingTaskType | undefined =
    draft.taskType || (isExplore ? "docs_ops" : undefined);

  return {
    title,
    mandate,
    ...(resolvedTaskType ? { taskType: resolvedTaskType } : {}),
    ...(isExplore ? { roleLabel: "只读探索" } : {}),
  };
}

export interface SpawnMemberAgentModalProps {
  open: boolean;
  projectId: string;
  projectName?: string;
  memberId: string;
  memberDisplayName: string;
  memberRoleTitle?: string;
  onClose: () => void;
  onSpawned?: (
    result: SpawnMemberAgentsResponse,
    opts: { openFirstAgent: boolean },
  ) => Promise<void> | void;
}

/**
 * Fixed-height internal-scroll modal for launching one or multiple personal AI Agents.
 * Mirrors R6 `.gs-modal-fixed-height` conventions so tab switching produces 0px height jump.
 */
export function SpawnMemberAgentModal({
  open,
  projectId,
  projectName,
  memberId,
  memberDisplayName,
  memberRoleTitle,
  onClose,
  onSpawned,
}: SpawnMemberAgentModalProps) {
  const [activeTab, setActiveTab] = useState<"single" | "batch">("single");
  const [drafts, setDrafts] = useState<AgentTaskDraft[]>(() => [createEmptyDraft()]);
  const [openAfterSpawn, setOpenAfterSpawn] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab("single");
    setDrafts([createEmptyDraft()]);
    setOpenAfterSpawn(true);
    setSubmitting(false);
    setError(null);
  }, [open, projectId, memberId]);

  const primaryDraft = drafts[0] ?? createEmptyDraft();
  const activeDrafts = activeTab === "single" ? [primaryDraft] : drafts;
  const canSubmit =
    !submitting &&
    activeDrafts.length > 0 &&
    activeDrafts.every(
      (d) =>
        d.title.trim().length > 0 &&
        d.title.trim().length <= 200 &&
        d.mandate.trim().length > 0,
    );

  const updateDraft = (index: number, patch: Partial<AgentTaskDraft>) => {
    setError(null);
    setDrafts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const addDraft = () => {
    setError(null);
    setDrafts((prev) => (prev.length >= MAX_BATCH_DRAFTS ? prev : [...prev, createEmptyDraft()]));
  };

  const removeDraft = (index: number) => {
    setError(null);
    setDrafts((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  };

  const handleSubmit = async () => {
    if (!canSubmit) {
      setError("请填写每条任务的标题与指令");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload =
        activeTab === "single"
          ? buildSpawnItem(primaryDraft)
          : { items: drafts.map(buildSpawnItem) };
      const result = await spawnMemberAgents(projectId, memberId, payload);
      await onSpawned?.(result, { openFirstAgent: openAfterSpawn });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动个人 AI Agent 失败");
    } finally {
      setSubmitting(false);
    }
  };

  const subtitleParts = [
    memberRoleTitle?.trim() ? `${memberDisplayName} · ${memberRoleTitle.trim()}` : memberDisplayName,
    projectName?.trim() || null,
  ].filter(Boolean);

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      ariaLabel="启动个人 AI Agent"
      size="md"
      testId="spawn-member-agent-modal"
      hideCloseButton
      dismissOnScrim={!submitting}
      dismissOnEscape={!submitting}
      className="gs-modal-fixed-height gs-modal-fixed-height-md"
      bodyClassName="flex min-h-0 flex-1 flex-col !overflow-hidden !p-0"
    >
      {/* Pinned Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 gs-hairline-b px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
            启动个人 AI Agent
          </h2>
          <p className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            {subtitleParts.join(" · ")}
          </p>
        </div>
        <IconButton
          icon="close"
          label="关闭"
          testId="spawn-agent-modal-close"
          data-overlay-close="true"
          disabled={submitting}
          onClick={onClose}
        />
      </div>

      {/* Pinned Mode Tabs */}
      <div
        role="tablist"
        aria-label="发起模式"
        className="flex shrink-0 items-center gap-4 gs-hairline-b px-4 sm:px-5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "single"}
          data-r6-modal-tab-probe="true"
          data-testid="spawn-agent-tab-single"
          onClick={() => {
            setActiveTab("single");
            setError(null);
          }}
          className={`relative inline-flex h-[36px] items-center border-0 bg-transparent px-0.5 text-[12px] transition-colors ${
            activeTab === "single"
              ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
          }`}
        >
          <span>单任务</span>
          {activeTab === "single" ? (
            <span
              aria-hidden="true"
              className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--foreground,var(--gs-text-strong))]"
            />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "batch"}
          data-r6-modal-tab-probe="true"
          data-testid="spawn-agent-tab-batch"
          onClick={() => {
            setActiveTab("batch");
            setError(null);
          }}
          className={`relative inline-flex h-[36px] items-center border-0 bg-transparent px-0.5 text-[12px] transition-colors ${
            activeTab === "batch"
              ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
          }`}
        >
          <span>批量多任务 ({drafts.length})</span>
          {activeTab === "batch" ? (
            <span
              aria-hidden="true"
              className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--foreground,var(--gs-text-strong))]"
            />
          ) : null}
        </button>
      </div>

      {/* Pinned Error Banner */}
      {error ? (
        <div
          role="alert"
          data-testid="spawn-agent-error"
          className="mx-4 mt-3 shrink-0 rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))] sm:mx-5"
        >
          {error}
        </div>
      ) : null}

      {/* Scrollable Middle Body */}
      <form
        id="spawn-member-agent-form"
        data-testid="spawn-agent-scroll-body"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5"
        onSubmit={(ev) => {
          ev.preventDefault();
          void handleSubmit();
        }}
      >
        {activeTab === "single" ? (
          <div className="space-y-3.5 text-[12px]">
            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                任务标题 <span className="text-[var(--destructive,var(--gs-danger))]">*</span>
              </span>
              <input
                type="text"
                maxLength={200}
                data-testid="spawn-agent-title-input"
                value={primaryDraft.title}
                onChange={(ev) => updateDraft(0, { title: ev.target.value })}
                placeholder="例如：分析关卡波次节奏与掉落密度"
                className="gs-input h-9 w-full rounded-[7px] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] outline-none"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  执行模式
                </span>
                <div className="flex h-9 items-center gap-1 rounded-[7px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-1">
                  <button
                    type="button"
                    data-testid="spawn-agent-mode-coding"
                    aria-pressed={primaryDraft.mode === "coding"}
                    onClick={() => updateDraft(0, { mode: "coding" })}
                    className={`inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[5px] border-0 px-2 text-[12px] transition-colors ${
                      primaryDraft.mode === "coding"
                        ? "bg-[var(--surface,var(--gs-surface-elevated))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    <StudioIcon name="code" size="xs" />
                    <span>编码模式</span>
                  </button>
                  <button
                    type="button"
                    data-testid="spawn-agent-mode-explore"
                    aria-pressed={primaryDraft.mode === "explore"}
                    onClick={() => updateDraft(0, { mode: "explore" })}
                    className={`inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[5px] border-0 px-2 text-[12px] transition-colors ${
                      primaryDraft.mode === "explore"
                        ? "bg-[var(--surface,var(--gs-surface-elevated))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                    }`}
                  >
                    <StudioIcon name="search" size="xs" />
                    <span>只读探索</span>
                  </button>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  任务类型
                </span>
                <select
                  data-testid="spawn-agent-tasktype-select"
                  value={primaryDraft.taskType}
                  onChange={(ev) =>
                    updateDraft(0, { taskType: ev.target.value as SchedulingTaskType | "" })
                  }
                  className="gs-input h-9 w-full rounded-[7px] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none"
                >
                  {TASK_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value || "auto"} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                任务指令（mandate） <span className="text-[var(--destructive,var(--gs-danger))]">*</span>
              </span>
              <textarea
                rows={7}
                data-testid="spawn-agent-mandate-input"
                value={primaryDraft.mandate}
                onChange={(ev) => updateDraft(0, { mandate: ev.target.value })}
                placeholder="描述目标、约束与验收标准，Agent 将以你本人名义独立执行并实时回传进度…"
                className="gs-input w-full resize-none rounded-[7px] px-3 py-2.5 text-[12px] leading-5 text-[var(--foreground,var(--gs-text))] outline-none"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3 text-[12px]">
            {drafts.map((draft, idx) => (
              <div
                key={draft.id}
                data-testid={`spawn-agent-batch-card-${idx}`}
                className="space-y-2.5 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    任务 {idx + 1}
                  </span>
                  {drafts.length > 1 ? (
                    <button
                      type="button"
                      data-testid={`spawn-agent-batch-remove-${idx}`}
                      aria-label={`删除任务 ${idx + 1}`}
                      onClick={() => removeDraft(idx)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--destructive,var(--gs-danger))]"
                    >
                      <StudioIcon name="trash" size="xs" />
                    </button>
                  ) : null}
                </div>

                <input
                  type="text"
                  maxLength={200}
                  data-testid={`spawn-agent-batch-title-${idx}`}
                  value={draft.title}
                  onChange={(ev) => updateDraft(idx, { title: ev.target.value })}
                  placeholder="任务标题"
                  className="gs-input h-8 w-full rounded-[6px] px-2.5 text-[12px] text-[var(--foreground,var(--gs-text))] outline-none"
                />

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex h-8 items-center gap-1 rounded-[6px] bg-[var(--surface,var(--gs-surface-elevated))] p-0.5">
                    <button
                      type="button"
                      data-testid={`spawn-agent-batch-mode-${idx}-coding`}
                      aria-pressed={draft.mode === "coding"}
                      onClick={() => updateDraft(idx, { mode: "coding" })}
                      className={`inline-flex h-7 flex-1 items-center justify-center rounded-[5px] border-0 px-2 text-[11px] transition-colors ${
                        draft.mode === "coding"
                          ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
                      }`}
                    >
                      编码模式
                    </button>
                    <button
                      type="button"
                      data-testid={`spawn-agent-batch-mode-${idx}-explore`}
                      aria-pressed={draft.mode === "explore"}
                      onClick={() => updateDraft(idx, { mode: "explore" })}
                      className={`inline-flex h-7 flex-1 items-center justify-center rounded-[5px] border-0 px-2 text-[11px] transition-colors ${
                        draft.mode === "explore"
                          ? "bg-[var(--surface-selected,var(--gs-sidebar-active))] font-medium text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
                      }`}
                    >
                      只读探索
                    </button>
                  </div>

                  <select
                    data-testid={`spawn-agent-batch-tasktype-${idx}`}
                    value={draft.taskType}
                    onChange={(ev) =>
                      updateDraft(idx, { taskType: ev.target.value as SchedulingTaskType | "" })
                    }
                    className="gs-input h-8 w-full rounded-[6px] px-2 text-[11px] text-[var(--foreground,var(--gs-text))] outline-none"
                  >
                    {TASK_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value || "auto"} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <textarea
                  rows={3}
                  data-testid={`spawn-agent-batch-mandate-${idx}`}
                  value={draft.mandate}
                  onChange={(ev) => updateDraft(idx, { mandate: ev.target.value })}
                  placeholder="任务指令…"
                  className="gs-input w-full resize-none rounded-[6px] px-2.5 py-2 text-[12px] leading-5 text-[var(--foreground,var(--gs-text))] outline-none"
                />
              </div>
            ))}

            <button
              type="button"
              data-testid="spawn-agent-add-draft-btn"
              disabled={drafts.length >= MAX_BATCH_DRAFTS}
              onClick={addDraft}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[7px] border-0 bg-transparent text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] disabled:opacity-50"
            >
              <StudioIcon name="plus" size="xs" />
              <span>添加一条任务</span>
            </button>
          </div>
        )}
      </form>

      {/* Pinned Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 gs-hairline-t px-4 py-3 sm:px-5">
        <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          <input
            type="checkbox"
            data-testid="spawn-agent-open-after-checkbox"
            checked={openAfterSpawn}
            onChange={(ev) => setOpenAfterSpawn(ev.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--brand,var(--gs-accent))]"
          />
          <span>启动后立即打开会话</span>
        </label>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="lg"
            disabled={submitting}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            testId="spawn-agent-submit-btn"
            disabled={!canSubmit}
            loading={submitting}
            onClick={() => void handleSubmit()}
          >
            {activeTab === "single" ? "启动" : "批量启动"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
