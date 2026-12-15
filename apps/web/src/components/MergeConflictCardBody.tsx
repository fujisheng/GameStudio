import { useState } from "react";
import {
  deriveLegacyMergeConflictBrief,
  isMergeConflictBrief,
  stripRawFileListFromConflictText,
  type MergeConflictBrief,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";

export function isMergeConflictPayload(
  payload: Record<string, unknown> | undefined | null,
): boolean {
  if (!payload || typeof payload !== "object") return false;
  return (
    payload.mergeQueueDecision === true ||
    isMergeConflictBrief(payload.mergeConflictBrief)
  );
}

function resolveMergeConflictBrief(
  payload: Record<string, unknown> | undefined | null,
  title: string | undefined,
  question: string,
): MergeConflictBrief | null {
  if (payload && isMergeConflictBrief(payload.mergeConflictBrief)) {
    return payload.mergeConflictBrief;
  }
  if (payload && payload.mergeQueueDecision === true) {
    return deriveLegacyMergeConflictBrief(payload, { title, question });
  }
  return null;
}

export interface MergeConflictCardBodyProps {
  cardId: string;
  title?: string;
  question: string;
  payload?: Record<string, unknown> | null;
  projectId?: string | null;
  compact?: boolean;
}

export function MergeConflictCardBody({
  cardId,
  title,
  question,
  payload,
}: MergeConflictCardBodyProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>(
    {},
  );

  const brief = resolveMergeConflictBrief(payload, title, question);

  if (!brief) {
    return (
      <p className="text-[13px] leading-relaxed text-[var(--gs-text)] break-words">
        {stripRawFileListFromConflictText(question) || question}
      </p>
    );
  }

  const codeCount = brief.codeDetails.length;
  const featureCount = brief.featurePoints.length;

  return (
    <div
      data-testid={`merge-conflict-brief-${cardId}`}
      className="space-y-3 min-w-0"
    >
      {/* 1. 一句话总结冲突本质（不含原始代码文件路径墙） */}
      <p className="text-[13px] leading-relaxed text-[var(--gs-text)] break-words">
        {brief.headline}
      </p>

      {/* 2. 按功能点归类的冲突清单（首屏清晰可见） */}
      <div className="space-y-1.5 min-w-0">
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium gs-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <StudioIcon name="layers" size="xs" tone="muted" />
            <span>冲突的功能点</span>
          </span>
          <span className="tabular-nums">{featureCount} 项</span>
        </div>

        <div
          data-testid="merge-conflict-feature-points"
          className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface)] divide-y divide-[var(--gs-hairline)] overflow-hidden"
        >
          {brief.featurePoints.map((fp) => {
            const dupTicket = fp.relatedTickets?.find((t) => t.isLikelyDuplicate);
            const relatedList = fp.relatedTickets ?? [];
            return (
              <div
                key={fp.id}
                data-testid={`merge-conflict-fp-${fp.id}`}
                className="px-3.5 py-2.5 space-y-1.5 text-xs min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--gs-text)] min-w-0 break-words">
                    {fp.featureArea}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {dupTicket && (
                      <span className="rounded-md border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-1.5 py-0.5 text-[10px] font-medium gs-status-text-warning">
                        主干已合入 · 疑似重复 ({dupTicket.ticketId})
                      </span>
                    )}
                    {!dupTicket && relatedList.length > 0 && (
                      <span className="rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium gs-text-secondary">
                        主干关联 {relatedList.map((r) => r.ticketId).join(", ")}
                      </span>
                    )}
                    {fp.files.length > 0 && (
                      <span className="rounded-md border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] gs-text-muted tabular-nums">
                        {fp.files.length} 处变更
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid gap-1 text-[11.5px] leading-snug text-[var(--gs-text-secondary)]">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="shrink-0 w-[54px] text-center rounded bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1 py-0 text-[10px] font-medium gs-text-muted mt-0.5">
                      待合入
                    </span>
                    <span className="min-w-0 break-words">{fp.incomingChange}</span>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="shrink-0 w-[54px] text-center rounded bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1 py-0 text-[10px] font-medium gs-text-muted mt-0.5">
                      主干现有
                    </span>
                    <span className="min-w-0 break-words">{fp.mainlineChange}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. 主干重叠提示 / 合并建议（紧随上方冲突功能点之后） */}
      {brief.recommendation && (
        <div
          data-testid="merge-conflict-recommendation"
          className="flex items-start gap-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[12px] leading-relaxed text-[var(--gs-text-secondary)] min-w-0"
        >
          <StudioIcon
            name="sparkles"
            size="sm"
            tone="accent"
            className="mt-0.5 shrink-0"
          />
          <span className="min-w-0 break-words">{brief.recommendation}</span>
        </div>
      )}

      {/* 4. 默认折叠的代码 / 文件与 Diff 详情 */}
      {(codeCount > 0 || brief.worktreePath || brief.branchName) && (
        <div className="pt-0.5 min-w-0">
          <button
            type="button"
            data-testid={`merge-conflict-details-toggle-${cardId}`}
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition"
          >
            <StudioIcon
              name={detailsOpen ? "chevron-down" : "chevron-right"}
              size="xs"
              tone="muted"
            />
            <StudioIcon name="file-code" size="xs" tone="muted" />
            <span>
              {detailsOpen
                ? "收起冲突代码详情"
                : `查看冲突代码详情${codeCount > 0 ? `（${codeCount} 个文件）` : ""}`}
            </span>
          </button>

          {detailsOpen && (
            <div
              data-testid={`merge-conflict-details-panel-${cardId}`}
              className="mt-2 rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-3 space-y-2.5 text-[11.5px] min-w-0"
            >
              {(brief.branchName || brief.worktreePath) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--gs-hairline)] pb-2 text-[11px] gs-text-muted">
                  {brief.branchName && (
                    <span className="inline-flex items-center gap-1 font-mono min-w-0 break-all">
                      <StudioIcon name="git-branch" size="xs" tone="muted" />
                      <span>{brief.branchName}</span>
                    </span>
                  )}
                  {brief.worktreePath && (
                    <span className="inline-flex items-center gap-1 font-mono min-w-0 break-all">
                      <StudioIcon name="folder-git" size="xs" tone="muted" />
                      <span>{brief.worktreePath}</span>
                    </span>
                  )}
                </div>
              )}

              {brief.codeDetails.length > 0 && (
                <div className="space-y-1.5">
                  {brief.codeDetails.map((detail) => {
                    const hasDiff = Boolean(detail.diffPreview);
                    const diffOpen = Boolean(expandedDiffs[detail.path]);
                    return (
                      <div
                        key={detail.path}
                        className="rounded-lg border border-[var(--gs-hairline)] bg-[var(--gs-surface)] px-2.5 py-2 space-y-1.5 min-w-0"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <span className="font-mono text-[11px] text-[var(--gs-text)] min-w-0 break-all">
                            {detail.path}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] gs-text-muted">
                              {detail.featureArea}
                            </span>
                            {detail.stat && (
                              <span className="rounded border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-1.5 py-0 text-[10px] font-mono gs-text-secondary tabular-nums">
                                {detail.stat}
                              </span>
                            )}
                            {hasDiff && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDiffs((prev) => ({
                                    ...prev,
                                    [detail.path]: !prev[detail.path],
                                  }))
                                }
                                className="text-[10.5px] font-medium text-[var(--gs-accent)] hover:underline"
                              >
                                {diffOpen ? "隐藏片段" : "查看 Diff"}
                              </button>
                            )}
                          </div>
                        </div>

                        {hasDiff && diffOpen && (
                          <pre className="max-h-60 overflow-x-auto overflow-y-auto rounded-md border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] p-2 font-mono text-[10.5px] leading-relaxed text-[var(--gs-text-secondary)]">
                            <code>{detail.diffPreview}</code>
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
