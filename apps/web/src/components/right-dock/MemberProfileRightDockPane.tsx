import { useCallback, useEffect, useState } from "react";
import type {
  BotProfile,
  BotProfileRevision,
  BotTurn,
  Member,
  MemberMemoryAuditEntry,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import type { MemberProfilePanePayload, RightDockPaneRenderContext } from "../../lib/right-dock";
import { StudioIcon } from "../icons";
import { MemberMemoryPanel } from "../team/MemberMemoryPanel";

type ProfileTab = "profile" | "memory" | "turns" | "revisions";

export function MemberProfileRightDockPane({
  payload,
  openPane,
  updateTab,
}: RightDockPaneRenderContext<MemberProfilePanePayload>) {
  const { projectId, memberId } = payload;
  const [tab, setTab] = useState<ProfileTab>(payload.initialTab ?? "profile");
  const [member, setMember] = useState<Member | null>(null);
  const [projectMember, setProjectMember] = useState<ProjectOrgMember | null>(null);
  const [profile, setProfile] = useState<BotProfile | null>(null);
  const [isDirector, setIsDirector] = useState(false);
  const [revisions, setRevisions] = useState<BotProfileRevision[]>([]);
  const [turns, setTurns] = useState<BotTurn[]>([]);
  const [audit, setAudit] = useState<MemberMemoryAuditEntry[]>([]);
  const [charterDraft, setCharterDraft] = useState("");
  const [neverRulesDraft, setNeverRulesDraft] = useState("");
  const [changeReason, setChangeReason] = useState("");
  const [canEditCharter, setCanEditCharter] = useState(false);
  const [canMemoryReview, setCanMemoryReview] = useState(false);
  const [canMemoryAdmin, setCanMemoryAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [profRes, memListRes, revRes, turnsRes, audRes] = await Promise.all([
        api.getMemberProfile(projectId, memberId),
        api.listProjectOrgMembers(projectId),
        api.listMemberProfileRevisions(projectId, memberId).catch(() => ({ revisions: [] })),
        api.listMemberBotTurns(projectId, memberId, 30).catch(() => ({ turns: [] })),
        api.listMemberMemoryAudit(projectId, memberId).catch(() => ({ entries: [] })),
      ]);
      setMember(profRes.member);
      setProjectMember(profRes.projectMember);
      setProfile(profRes.profile);
      setIsDirector(profRes.isDirector);
      setRevisions(revRes.revisions ?? []);
      setTurns(turnsRes.turns ?? []);
      setAudit(audRes.entries ?? []);
      if (profRes.profile) {
        setCharterDraft(profRes.profile.charterMd);
        setNeverRulesDraft(profRes.profile.neverRules.join("\n"));
      }
      const eff = memListRes.effectivePermissions;
      setCanEditCharter(Boolean(eff?.edit_charter));
      setCanMemoryReview(Boolean(eff?.memory_review));
      setCanMemoryAdmin(Boolean(eff?.memory_admin));
      if (profRes.member?.displayName) {
        updateTab({ title: `${profRes.member.displayName} · 档案与人设` });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载成员档案失败");
    }
  }, [projectId, memberId, updateTab]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveCharter = async () => {
    if (!profile || !canEditCharter) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const neverRules = neverRulesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.updateMemberProfile(projectId, memberId, {
        expectedVersion: profile.profileVersion,
        charterMd: charterDraft,
        neverRules,
        changeReason: changeReason.trim() || "编辑章程",
      });
      setProfile(res.profile);
      setChangeReason("");
      setNotice(`已保存章程 v${res.profile.profileVersion}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存章程失败");
    } finally {
      setSaving(false);
    }
  };

  const handleRollback = async (version: number) => {
    if (!canEditCharter) return;
    setSaving(true);
    setError(null);
    try {
      await api.rollbackMemberProfile(projectId, memberId, version, `回滚至 v${version}`);
      setNotice(`已回滚至 v${version}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "回滚失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[var(--gs-surface)] text-xs"
      data-testid="member-profile-right-dock-pane"
    >
      {/* Header */}
      <div className="border-b border-[var(--gs-border)] px-3.5 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] ${
                member?.kind === "human" ? "rounded-full" : "rounded-lg"
              }`}
            >
              <StudioIcon name={member?.kind === "human" ? "user" : "bot"} size="sm" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate font-semibold text-[var(--gs-text)]">
                  {member?.displayName ?? "加载中…"}
                </span>
                {isDirector && (
                  <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                    总管
                  </span>
                )}
                {profile?.isPaused && (
                  <span className="shrink-0 rounded bg-[var(--gs-warning-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-warning)]">
                    已暂停
                  </span>
                )}
              </div>
              <div className="truncate text-[10px] text-[var(--gs-text-muted)]">
                {projectMember?.title || projectMember?.orgRole || member?.kind}
                {profile
                  ? ` · ${profile.readScope.tier} · 只读协调 · v${profile.profileVersion}`
                  : ""}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              ["profile", "人设与章程"],
              ["memory", "交互偏好"],
              ["turns", "回合与成本"],
              ["revisions", "版本与审计"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`profile-tab-${id}`}
              onClick={() => setTab(id)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] transition ${
                tab === id
                  ? "bg-[var(--gs-surface-hover)] font-medium text-[var(--gs-text)]"
                  : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane p-3.5 space-y-3">
        {error && (
          <div className="rounded-lg bg-[var(--gs-danger-soft)] px-2.5 py-2 text-[11px] text-[var(--gs-danger)]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] px-2.5 py-1.5 text-[11px] text-[var(--gs-text-secondary)]">
            {notice}
          </div>
        )}

        {tab === "profile" && (
          <div className="space-y-3">
            {profile ? (
              <>
                <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] text-[var(--gs-text-secondary)] space-y-1">
                  <div>
                    行为档位：<strong className="text-[var(--gs-text)]">{profile.behaviorProfile}</strong> · 自治级别：
                    <strong className="text-[var(--gs-text)]">{profile.autonomy}</strong> · 读取权限：
                    <strong className="font-mono text-[var(--gs-text)]">{profile.readScope.tier}</strong>
                  </div>
                  <div>
                    沙箱约束：禁写文件 / 禁 Shell / 禁直接生图（仅只读上下文 + 调度 CLI 工单）
                  </div>
                  <div>
                    记忆边界：持久记忆仅保留人设章程与人类维护的交互偏好；Wiki、任务报告、Work Items 与产物均按需实时读取。
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                    成员章程（SOUL）
                  </label>
                  <textarea
                    rows={6}
                    data-testid="charter-editor-textarea"
                    disabled={!canEditCharter || saving}
                    value={charterDraft}
                    onChange={(e) => setCharterDraft(e.target.value)}
                    className="w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] leading-relaxed disabled:opacity-60"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-[var(--gs-text)]">
                    Never 红线清单（每行一条）
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canEditCharter || saving}
                    value={neverRulesDraft}
                    onChange={(e) => setNeverRulesDraft(e.target.value)}
                    className="w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-[11px] disabled:opacity-60"
                  />
                </div>
                {canEditCharter ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={changeReason}
                      onChange={(e) => setChangeReason(e.target.value)}
                      placeholder="变更说明（可选）"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
                    />
                    <button
                      type="button"
                      data-testid="charter-save-btn"
                      disabled={saving}
                      onClick={() => void handleSaveCharter()}
                      className="shrink-0 rounded-lg bg-[var(--gs-accent)] px-3 py-1.5 text-[11px] font-medium text-[var(--gs-accent-fg)]"
                    >
                      保存章程
                    </button>
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--gs-text-muted)]">
                    当前账号无 `edit_charter` 权限，仅只读浏览章程。
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-[var(--gs-border)] p-4 text-[11px] text-[var(--gs-text-muted)]">
                人类成员无需 Bot 人设章程；可在「交互偏好」标签中查看关联记录。
              </div>
            )}
          </div>
        )}

        {tab === "memory" && (
          <MemberMemoryPanel
            projectId={projectId}
            memberId={memberId}
            canReview={canMemoryReview}
            canAdmin={canMemoryAdmin}
            onChanged={() => void loadAll()}
          />
        )}

        {tab === "turns" && (
          <div className="space-y-1.5" data-testid="member-turns-list">
            {turns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11px] text-[var(--gs-text-muted)]">
                暂无 Bot 回合记录（仅在被 @、任务、回流或手动触发时按需执行）
              </div>
            ) : (
              turns.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`member-turn-row-${t.id}`}
                  onClick={() =>
                    openPane({
                      kind: "bot_turn_replay",
                      payload: { projectId, turnId: t.id, memberId },
                    })
                  }
                  className="w-full rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 text-left text-[11px] space-y-1 hover:bg-[var(--gs-surface-hover)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-[var(--gs-text)]">
                      {t.triggerKind} · {t.status} · {t.outcome}
                      {t.heldReason ? ` (${t.heldReason})` : ""}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--gs-text-muted)] tabular-nums">
                      {t.totalTokens} tok · ${t.estimatedCostUsd.toFixed(4)} · {t.durationMs}ms
                    </span>
                  </div>
                  {t.outputText && (
                    <div className="truncate text-[var(--gs-text-secondary)]">
                      {t.outputText}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        )}

        {tab === "revisions" && (
          <div className="space-y-4">
            {profile && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-[var(--gs-text)]">章程版本历史</div>
                {revisions.length === 0 ? (
                  <div className="text-[11px] text-[var(--gs-text-muted)]">暂无修订记录</div>
                ) : (
                  revisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--gs-text)]">
                          v{rev.version} · {rev.changeReason || "修订"}
                        </span>
                        {canEditCharter && rev.version !== profile.profileVersion && (
                          <button
                            type="button"
                            data-testid={`charter-rollback-v${rev.version}`}
                            disabled={saving}
                            onClick={() => void handleRollback(rev.version)}
                            className="rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px]"
                          >
                            回滚此版
                          </button>
                        )}
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-sans text-[11px] text-[var(--gs-text-secondary)]">
                        {rev.charterMd || "（空）"}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[var(--gs-text)]">不可变偏好审计</div>
              {audit.length === 0 ? (
                <div className="text-[11px] text-[var(--gs-text-muted)]">暂无审计日志</div>
              ) : (
                audit.slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--gs-border)] px-2.5 py-1.5 text-[10px]"
                  >
                    <span className="font-mono font-medium text-[var(--gs-text)]">{entry.action}</span>
                    <span className="text-[var(--gs-text-muted)]">
                      {entry.actorKind} · {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
