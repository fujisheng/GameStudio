import { useCallback, useEffect, useState } from "react";
import type {
  MemberMemoryFact,
  MemoryCompactionProposal,
  MemoryFreshnessSummary,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { formatMemoryFreshnessLabel } from "../../lib/org-labels";
import { Button } from "../ui/Button";
import { QuietTabs } from "../ui/QuietTabs";
import { StatusDot, type StatusDotTone } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import "../../styles/v3/preview-team-v2.css";

interface MemberMemoryPanelProps {
  projectId: string;
  memberId: string;
  canReview?: boolean;
  canAdmin?: boolean;
  onChanged?: () => void;
}

const STATE_FILTER_OPTIONS = [
  ["active", "活跃全部"],
  ["needs_review", "待复核"],
  ["stale", "可能过期"],
  ["pinned", "已置顶"],
  ["superseded", "已替代"],
  ["forgotten", "已遗忘"],
] as const;

const SOURCE_LABELS: Record<string, string> = {
  owner_direct: "Owner直述",
  human_member: "成员确认",
  decision_card: "决策卡",
  item_outcome: "Item结案",
  bot_observation: "Bot观察",
  manual_ui: "人工录入",
  import: "导入",
  template: "模板种子",
};

const STATE_DOT_TONE: Record<string, StatusDotTone> = {
  fresh: "success",
  aging: "warning",
  stale: "danger",
  needs_review: "warning",
  superseded: "neutral",
  forgotten: "neutral",
};

export function MemberMemoryPanel({
  projectId,
  memberId,
  canReview = true,
  canAdmin = true,
  onChanged,
}: MemberMemoryPanelProps) {
  const [facts, setFacts] = useState<MemberMemoryFact[]>([]);
  const [summary, setSummary] = useState<MemoryFreshnessSummary | null>(null);
  const [proposals, setProposals] = useState<MemoryCompactionProposal[]>([]);
  const [stateFilter, setStateFilter] = useState<string>("active");
  const [scopeFilter, setScopeFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [newText, setNewText] = useState("");
  const [newTopicKey, setNewTopicKey] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState("");

  const load = useCallback(async () => {
    try {
      const [fRes, pRes] = await Promise.all([
        api.listMemberMemoryFacts(projectId, memberId, {
          state: stateFilter,
          scope: scopeFilter,
          q: query.trim() || undefined,
        }),
        api.listMemberMemoryProposals(projectId, memberId, "pending"),
      ]);
      setFacts(fRes.facts ?? []);
      setSummary(fRes.summary ?? null);
      setProposals(pRes.proposals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载交互偏好失败");
    }
  }, [projectId, memberId, stateFilter, scopeFilter, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (fn: () => Promise<void>, okMessage?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (okMessage) setNotice(okMessage);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };

  const totalBar =
    (summary?.fresh ?? 0) +
    (summary?.aging ?? 0) +
    (summary?.stale ?? 0) +
    (summary?.needsReview ?? 0);

  return (
    <div className="space-y-3 text-xs" data-testid="member-memory-panel">
      <div className="flex items-start gap-2 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
        <StudioIcon name="info" size="xs" className="mt-0.5 shrink-0" />
        <span>
          仅保存人类维护的个人风格与沟通偏好；Wiki 文档、任务报告、Work Items、线程消息与产物均由 Bot 按需实时读取，严禁写入记忆。
        </span>
      </div>

      {/* Freshness health micro-bar */}
      {summary && (
        <div
          className="space-y-1.5 border-y border-[var(--border,var(--gs-border))] py-2.5"
          data-testid="memory-freshness-bar"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[var(--foreground,var(--gs-text))]">
              活跃交互偏好 {summary.totalActive} 条（置顶 {summary.pinned}）
            </span>
            <span className="text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
              新鲜 {summary.fresh} · 老化 {summary.aging} · 过期 {summary.stale} · 待复核 {summary.needsReview}
            </span>
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--muted-fill,var(--gs-surface-hover))]">
            {totalBar > 0 && (
              <>
                <div
                  className="bg-[var(--success,var(--gs-success))] transition-all"
                  style={{ width: `${(summary.fresh / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--brand,var(--gs-accent))] transition-all"
                  style={{ width: `${(summary.aging / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--warning,var(--gs-warning))] transition-all"
                  style={{ width: `${(summary.needsReview / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--destructive,var(--gs-danger))] transition-all"
                  style={{ width: `${(summary.stale / totalBar) * 100}%` }}
                />
              </>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          data-testid="memory-error-banner"
          className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[11px] text-[var(--destructive,var(--gs-danger))]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
          {notice}
        </div>
      )}

      {/* Pending OD-7 compaction proposals */}
      {proposals.length > 0 && (
        <div
          className="space-y-2 rounded-lg bg-[var(--warning-soft,var(--gs-warning-soft))] p-3"
          data-testid="memory-compaction-proposals"
        >
          <div className="text-[11px] font-semibold text-[var(--warning,var(--gs-warning))]">
            记忆整理提案（需人工确认 · {proposals.length}）
          </div>
          <div className="divide-y divide-[var(--border,var(--gs-border))]">
            {proposals.map((p) => (
              <div
                key={p.id}
                className="space-y-1.5 py-2 first:pt-0 last:pb-0"
              >
                <div className="font-medium text-[var(--foreground,var(--gs-text))]">{p.title}</div>
                {p.rationale && <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">{p.rationale}</div>}
                {canReview && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="primary"
                      size="sm"
                      testId={`memory-proposal-approve-${p.id}`}
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          async () => {
                            await api.decideMemberMemoryProposal(projectId, memberId, p.id, "approved");
                          },
                          "已批准整理提案",
                        )
                      }
                    >
                      批准
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      testId={`memory-proposal-reject-${p.id}`}
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          async () => {
                            await api.decideMemberMemoryProposal(projectId, memberId, p.id, "rejected");
                          },
                          "已忽略整理提案",
                        )
                      }
                    >
                      忽略
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters & global actions */}
      <QuietTabs
        variant="underline"
        height="compact"
        ariaLabel="记忆状态筛选"
        value={stateFilter}
        onChange={setStateFilter}
        items={STATE_FILTER_OPTIONS.map(([id, label]) => ({
          value: id,
          label,
          testId: `memory-filter-${id}`,
        }))}
        className="overflow-x-auto border-b border-[var(--border,var(--gs-border))]"
      />

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="w-[108px] shrink-0">
          <StudioSelect
            ariaLabel="记忆作用域"
            size="sm"
            value={scopeFilter}
            onChange={setScopeFilter}
            options={[
              { value: "all", label: "全部范围" },
              { value: "project", label: "本项目" },
              { value: "studio_shared", label: "跨项目共享" },
            ]}
          />
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索交互偏好 / 槽位 / 来源…"
          className="gs-v2-input h-[28px] min-w-[140px] flex-1"
        />
        {canReview && (
          <Button
            variant="ghost"
            size="sm"
            testId="memory-compact-btn"
            disabled={busy}
            onClick={() =>
              void runAction(
                async () => {
                  const res = await api.compactMemberMemory(projectId, memberId);
                  setNotice(
                    `整理完成：去重 ${res.dedupedCount} · 标旧 ${res.archivedStaleCount} · 提案 ${res.proposalsCreated.length}`,
                  );
                },
              )
            }
          >
            立即整理
          </Button>
        )}
        {canAdmin && (
          <>
            <Button
              variant="ghost"
              size="sm"
              testId="memory-export-btn"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  const bundle = await api.exportMemberMemory(projectId, memberId);
                  if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2)).catch(() => undefined);
                  }
                  setNotice(`已导出 ${bundle.facts.length} 条记忆 JSON`);
                })
              }
            >
              导出
            </Button>
            <Button
              variant="ghost"
              size="sm"
              testId="memory-import-toggle"
              onClick={() => setImportOpen((v) => !v)}
            >
              导入
            </Button>
          </>
        )}
      </div>

      {importOpen && canAdmin && (
        <div className="space-y-2 rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3">
          <textarea
            rows={4}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder='粘贴 gamestudio.member-memory.v1 JSON（导入条目将进入待复核）'
            className="w-full rounded-lg border-0 bg-[var(--surface,var(--gs-surface))] p-2 font-mono text-[11px] text-[var(--foreground,var(--gs-text))] outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
          />
          <div className="flex justify-end gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setImportOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || !importJson.trim()}
              onClick={() =>
                void runAction(async () => {
                  const parsed = JSON.parse(importJson);
                  const res = await api.importMemberMemory(projectId, memberId, parsed);
                  setImportOpen(false);
                  setImportJson("");
                  setNotice(`导入 ${res.importedFacts.length} 条（拦截 ${res.rejected.length} 条）`);
                })
              }
            >
              确认导入
            </Button>
          </div>
        </div>
      )}

      {/* Add new preference form */}
      {canReview && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newText.trim()) return;
            void runAction(
              async () => {
                await api.createMemberMemoryFact(projectId, memberId, {
                  scope: scopeFilter === "studio_shared" ? "studio_shared" : "project",
                  kind: "preference",
                  topicKey: newTopicKey.trim() || undefined,
                  text: newText.trim(),
                });
                setNewText("");
                setNewTopicKey("");
              },
              "交互偏好已保存",
            );
          }}
          className="space-y-2 border-y border-[var(--border,var(--gs-border))] py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              仅限交互偏好
            </span>
            <input
              type="text"
              value={newTopicKey}
              onChange={(e) => setNewTopicKey(e.target.value)}
              placeholder="偏好槽位（可选，如 style.reply）"
              className="gs-v2-input h-[28px] min-w-[120px] flex-1"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-testid="memory-add-input"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="一行一条个人交互偏好（≤280 字，禁止写入 Wiki/报告/任务/代码内容或密钥）"
              className="gs-v2-input h-[28px] min-w-0 flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              testId="memory-add-submit"
              disabled={busy || !newText.trim()}
            >
              添加
            </Button>
          </div>
        </form>
      )}

      {/* Fact rows */}
      <div>
        {facts.length === 0 ? (
          <div className="py-6 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            当前筛选下暂无交互偏好条目
          </div>
        ) : (
          <div className="divide-y divide-[var(--border,var(--gs-border))]">
            {facts.map((fact) => {
              const effState = fact.computedFreshnessState ?? fact.freshnessState;
              const ageDays = Math.floor(fact.ageDays ?? 0);
              const isEditing = editingId === fact.id;
              return (
                <div
                  key={fact.id}
                  data-testid={`memory-fact-${fact.id}`}
                  className="space-y-1.5 py-2.5"
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-1.5 shrink-0">
                      <StatusDot
                        tone={STATE_DOT_TONE[effState] ?? "neutral"}
                        size={6}
                        label={formatMemoryFreshnessLabel(effState)}
                      />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            className="gs-v2-input h-[28px] min-w-0 flex-1"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await api.updateMemberMemoryFact(projectId, memberId, fact.id, {
                                  expectedVersion: fact.version,
                                  text: editText.trim(),
                                });
                                setEditingId(null);
                              }, "已更新记忆")
                            }
                          >
                            保存
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditingId(null)}
                          >
                            取消
                          </Button>
                        </div>
                      ) : (
                        <div className="break-words text-[12px] leading-snug text-[var(--foreground,var(--gs-text))]">
                          {fact.pinned && (
                            <span className="mr-1.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent))]">
                              <StudioIcon name="pin" size="xs" />
                              <span>置顶</span>
                            </span>
                          )}
                          {fact.text}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <span>{SOURCE_LABELS[fact.sourceKind] ?? fact.sourceKind}</span>
                        {fact.sourceRef && <span className="font-mono">{fact.sourceRef}</span>}
                        {fact.topicKey && <span className="font-mono">{fact.topicKey}</span>}
                        <span>{ageDays === 0 ? "今日已验证" : `验证于 ${ageDays} 天前`}</span>
                        <span>状态：{formatMemoryFreshnessLabel(effState)}</span>
                      </div>
                    </div>
                  </div>

                  {(canReview || canAdmin) && (
                    <div className="flex flex-wrap items-center gap-1 pl-3.5 pt-0.5">
                      {effState === "forgotten" ? (
                        canAdmin && (
                          <Button
                            variant="ghost"
                            size="sm"
                            testId={`memory-restore-${fact.id}`}
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                async () => {
                                  await api.restoreMemberMemoryFact(projectId, memberId, fact.id);
                                },
                                "已从墓碑恢复",
                              )
                            }
                          >
                            恢复
                          </Button>
                        )
                      ) : (
                        canReview && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              testId={`memory-verify-${fact.id}`}
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  async () => {
                                    await api.verifyMemberMemoryFact(projectId, memberId, fact.id);
                                  },
                                  "已刷新验证时间",
                                )
                              }
                            >
                              确认有效
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                setEditingId(fact.id);
                                setEditText(fact.text);
                              }}
                            >
                              编辑
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              testId={`memory-pin-${fact.id}`}
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await api.pinMemberMemoryFact(projectId, memberId, fact.id, !fact.pinned);
                                })
                              }
                            >
                              {fact.pinned ? "取消置顶" : "置顶"}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              testId={`memory-forget-${fact.id}`}
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  async () => {
                                    await api.forgetMemberMemoryFact(projectId, memberId, fact.id);
                                  },
                                  "已遗忘并写入防复活墓碑",
                                )
                              }
                              className="text-[var(--destructive,var(--gs-danger))] hover:enabled:bg-[var(--destructive-soft,var(--gs-danger-soft))] hover:enabled:text-[var(--destructive,var(--gs-danger))]"
                            >
                              遗忘
                            </Button>
                          </>
                        )
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
