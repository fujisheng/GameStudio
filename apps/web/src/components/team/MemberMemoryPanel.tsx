import { useCallback, useEffect, useState } from "react";
import type {
  MemberMemoryFact,
  MemoryCompactionProposal,
  MemoryFreshnessSummary,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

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

const STATE_DOT_CLASS: Record<string, string> = {
  fresh: "bg-[var(--gs-success)]",
  aging: "bg-[var(--gs-warning)]",
  stale: "bg-[var(--gs-danger)]",
  needs_review: "bg-[var(--gs-warning)]",
  superseded: "bg-[var(--gs-text-muted)]",
  forgotten: "bg-[var(--gs-text-muted)]",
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
  const [newKind, setNewKind] = useState<"fact" | "preference" | "decision" | "convention" | "entity_ref">("fact");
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
      setError(err instanceof Error ? err.message : "加载记忆失败");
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
      {/* Freshness health micro-bar */}
      {summary && (
        <div
          className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1.5"
          data-testid="memory-freshness-bar"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[var(--gs-text)]">
              活跃记忆 {summary.totalActive} 条（置顶 {summary.pinned}）
            </span>
            <span className="text-[var(--gs-text-muted)]">
              新鲜 {summary.fresh} · 老化 {summary.aging} · 过期 {summary.stale} · 待复核 {summary.needsReview}
            </span>
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-hover)]">
            {totalBar > 0 && (
              <>
                <div
                  className="bg-[var(--gs-success)] transition-all"
                  style={{ width: `${(summary.fresh / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--gs-accent)] transition-all"
                  style={{ width: `${(summary.aging / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--gs-warning)] transition-all"
                  style={{ width: `${(summary.needsReview / totalBar) * 100}%` }}
                />
                <div
                  className="bg-[var(--gs-danger)] transition-all"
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
          className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--gs-text-secondary)]">
          {notice}
        </div>
      )}

      {/* Pending OD-7 compaction proposals */}
      {proposals.length > 0 && (
        <div
          className="rounded-xl border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] p-2.5 space-y-2"
          data-testid="memory-compaction-proposals"
        >
          <div className="text-[11px] font-semibold text-[var(--gs-warning)]">
            记忆整理提案（需人工确认 · {proposals.length}）
          </div>
          {proposals.map((p) => (
            <div
              key={p.id}
              className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2 space-y-1.5"
            >
              <div className="font-medium text-[var(--gs-text)]">{p.title}</div>
              {p.rationale && <div className="text-[11px] text-[var(--gs-text-muted)]">{p.rationale}</div>}
              {canReview && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid={`memory-proposal-approve-${p.id}`}
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        async () => {
                          await api.decideMemberMemoryProposal(projectId, memberId, p.id, "approved");
                        },
                        "已批准整理提案",
                      )
                    }
                    className="rounded-md bg-[var(--gs-accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--gs-accent-fg)]"
                  >
                    批准
                  </button>
                  <button
                    type="button"
                    data-testid={`memory-proposal-reject-${p.id}`}
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        async () => {
                          await api.decideMemberMemoryProposal(projectId, memberId, p.id, "rejected");
                        },
                        "已忽略整理提案",
                      )
                    }
                    className="rounded-md border border-[var(--gs-border)] px-2 py-0.5 text-[11px] text-[var(--gs-text-secondary)]"
                  >
                    忽略
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Filters & global actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        {STATE_FILTER_OPTIONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`memory-filter-${id}`}
            onClick={() => setStateFilter(id)}
            className={`rounded-md border px-2 py-1 text-[11px] transition ${
              stateFilter === id
                ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] text-[var(--gs-text)] font-medium"
                : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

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
          placeholder="搜索记忆文本 / 主题 / 来源…"
          className="min-w-[140px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1 text-[11px]"
        />
        {canReview && (
          <button
            type="button"
            data-testid="memory-compact-btn"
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
            className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-1 text-[11px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
          >
            立即整理
          </button>
        )}
        {canAdmin && (
          <>
            <button
              type="button"
              data-testid="memory-export-btn"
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
              className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-1 text-[11px] text-[var(--gs-text-secondary)]"
            >
              导出
            </button>
            <button
              type="button"
              data-testid="memory-import-toggle"
              onClick={() => setImportOpen((v) => !v)}
              className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-2 py-1 text-[11px] text-[var(--gs-text-secondary)]"
            >
              导入
            </button>
          </>
        )}
      </div>

      {importOpen && canAdmin && (
        <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-2">
          <textarea
            rows={4}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder='粘贴 gamestudio.member-memory.v1 JSON（导入条目将进入待复核）'
            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2 font-mono text-[11px]"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-md border border-[var(--gs-border)] px-2 py-1 text-[11px]"
            >
              取消
            </button>
            <button
              type="button"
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
              className="rounded-md bg-[var(--gs-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--gs-accent-fg)]"
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {/* Add new fact form */}
      {canReview && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newText.trim()) return;
            void runAction(
              async () => {
                await api.createMemberMemoryFact(projectId, memberId, {
                  scope: scopeFilter === "studio_shared" ? "studio_shared" : "project",
                  kind: newKind,
                  topicKey: newTopicKey.trim() || undefined,
                  text: newText.trim(),
                });
                setNewText("");
                setNewTopicKey("");
              },
              "记忆已保存",
            );
          }}
          className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="w-[100px] shrink-0">
              <StudioSelect
                ariaLabel="记忆类型"
                size="sm"
                value={newKind}
                onChange={(v) => setNewKind(v as typeof newKind)}
                options={[
                  { value: "fact", label: "事实" },
                  { value: "preference", label: "偏好" },
                  { value: "decision", label: "决策" },
                  { value: "convention", label: "规范" },
                  { value: "entity_ref", label: "引用" },
                ]}
              />
            </div>
            <input
              type="text"
              value={newTopicKey}
              onChange={(e) => setNewTopicKey(e.target.value)}
              placeholder="主题槽位（可选，如 art.icon）"
              className="min-w-[120px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px]"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-testid="memory-add-input"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="一行一事实（≤280 字，禁止密钥与瞬态进度）"
              className="min-w-0 flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
            />
            <button
              type="submit"
              data-testid="memory-add-submit"
              disabled={busy || !newText.trim()}
              className="shrink-0 rounded-lg bg-[var(--gs-accent)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--gs-accent-fg)] disabled:opacity-50"
            >
              添加
            </button>
          </div>
        </form>
      )}

      {/* Fact rows */}
      <div className="space-y-1.5">
        {facts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11px] text-[var(--gs-text-muted)]">
            当前筛选下暂无记忆条目
          </div>
        ) : (
          facts.map((fact) => {
            const effState = fact.computedFreshnessState ?? fact.freshnessState;
            const ageDays = Math.floor(fact.ageDays ?? 0);
            const isEditing = editingId === fact.id;
            return (
              <div
                key={fact.id}
                data-testid={`memory-fact-${fact.id}`}
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-1.5"
              >
                <div className="flex items-start gap-2">
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATE_DOT_CLASS[effState] ?? "bg-[var(--gs-text-muted)]"}`}
                    title={effState}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          className="min-w-0 flex-1 rounded border border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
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
                          className="rounded bg-[var(--gs-accent)] px-2 py-1 text-[10px] text-[var(--gs-accent-fg)]"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-[var(--gs-border)] px-2 py-1 text-[10px]"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <div className="text-[12px] leading-snug text-[var(--gs-text)] break-words">
                        {fact.pinned && (
                          <span className="mr-1.5 inline-flex items-center gap-0.5 rounded bg-[var(--gs-accent-soft)] px-1 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                            <StudioIcon name="bookmark-plus" size="xs" />
                            <span>置顶</span>
                          </span>
                        )}
                        {fact.text}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--gs-text-muted)]">
                      <span>{SOURCE_LABELS[fact.sourceKind] ?? fact.sourceKind}</span>
                      {fact.sourceRef && <span className="font-mono">{fact.sourceRef}</span>}
                      {fact.topicKey && <span className="rounded bg-[var(--gs-surface-subtle)] px-1">{fact.topicKey}</span>}
                      <span>{ageDays === 0 ? "今日已验证" : `验证于 ${ageDays} 天前`}</span>
                      <span>状态：{effState}</span>
                    </div>
                  </div>
                </div>

                {(canReview || canAdmin) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {effState === "forgotten" ? (
                      canAdmin && (
                        <button
                          type="button"
                          data-testid={`memory-restore-${fact.id}`}
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              async () => {
                                await api.restoreMemberMemoryFact(projectId, memberId, fact.id);
                              },
                              "已从墓碑恢复",
                            )
                          }
                          className="rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px] font-medium"
                        >
                          恢复
                        </button>
                      )
                    ) : (
                      canReview && (
                        <>
                          <button
                            type="button"
                            data-testid={`memory-verify-${fact.id}`}
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                async () => {
                                  await api.verifyMemberMemoryFact(projectId, memberId, fact.id);
                                },
                                "已刷新验证时间",
                              )
                            }
                            className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px] hover:bg-[var(--gs-surface-subtle)]"
                          >
                            确认有效
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(fact.id);
                              setEditText(fact.text);
                            }}
                            className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px] hover:bg-[var(--gs-surface-subtle)]"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            data-testid={`memory-pin-${fact.id}`}
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await api.pinMemberMemoryFact(projectId, memberId, fact.id, !fact.pinned);
                              })
                            }
                            className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px] hover:bg-[var(--gs-surface-subtle)]"
                          >
                            {fact.pinned ? "取消置顶" : "置顶"}
                          </button>
                          <button
                            type="button"
                            data-testid={`memory-forget-${fact.id}`}
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                async () => {
                                  await api.forgetMemberMemoryFact(projectId, memberId, fact.id);
                                },
                                "已遗忘并写入防复活墓碑",
                              )
                            }
                            className="rounded border border-[var(--gs-border)] px-2 py-0.5 text-[10px] text-[var(--gs-danger)] hover:bg-[var(--gs-danger-soft)]"
                          >
                            遗忘
                          </button>
                        </>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
