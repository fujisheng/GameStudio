import { useCallback, useEffect, useState } from "react";
import type { StudioDirectoryMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

export function StudioMembersPanel() {
  const [members, setMembers] = useState<StudioDirectoryMember[]>([]);
  const [sharedOnly, setSharedOnly] = useState(false);
  const [newKind, setNewKind] = useState<"bot" | "human">("bot");
  const [newName, setNewName] = useState("");
  const [newNote, setNewNote] = useState("");
  const [newCharter, setNewCharter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listStudioMembers({ sharedOnly });
      setMembers(Array.isArray(res?.members) ? res.members : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载工作室成员目录失败");
    }
  }, [sharedOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await api.createStudioMember({
        kind: newKind,
        displayName: newName.trim(),
        studioShared: true,
        studioMemberNote: newNote.trim(),
        charterMd: newKind === "bot" ? newCharter.trim() : undefined,
      });
      setNewName("");
      setNewNote("");
      setNewCharter("");
      setNotice("已创建工作室跨项目共享成员（人设跨项目共享，项目权限/预算/消息严格隔离）");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建共享成员失败");
    }
  };

  const handleToggleShared = async (member: StudioDirectoryMember) => {
    try {
      await api.updateStudioMember(member.memberId, {
        studioShared: !member.studioShared,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新共享状态失败");
    }
  };

  return (
    <div className="space-y-4" data-testid="studio-members-panel">
      <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--gs-text)]">创建跨项目共享成员</h3>
            <p className="text-[11px] text-[var(--gs-text-muted)]">
              仅共享人设（章程与人类维护偏好），各项目的权限、预算、消息、任务与上下文严格隔离。
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--gs-text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={sharedOnly}
              onChange={(e) => setSharedOnly(e.target.checked)}
            />
            仅看跨项目共享
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-[88px] shrink-0">
            <StudioSelect
              ariaLabel="共享成员类型"
              testId="studio-member-kind-select"
              size="sm"
              value={newKind}
              onChange={(v) => setNewKind(v as "bot" | "human")}
              options={[
                { value: "bot", label: "Bot" },
                { value: "human", label: "人类" },
              ]}
            />
          </div>
          <input
            type="text"
            data-testid="studio-member-name-input"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="成员名称，例如 QA 盲审官"
            className="min-w-[160px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
          />
          <input
            type="text"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="工作室备注（可选）"
            className="min-w-[150px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
          />
          <button
            type="button"
            data-testid="studio-member-create-btn"
            disabled={!newName.trim()}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--gs-accent)] px-3 py-1.5 text-xs font-medium text-[var(--gs-accent-fg)] disabled:opacity-50"
          >
            <StudioIcon name="plus" size="xs" />
            <span>创建</span>
          </button>
        </div>

        {newKind === "bot" && (
          <textarea
            rows={2}
            value={newCharter}
            onChange={(e) => setNewCharter(e.target.value)}
            placeholder="人设章程（跨项目共享，严禁写入具体项目路径、任务或机密）"
            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--gs-text)]"
          />
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text-secondary)]">
          {notice}
        </div>
      )}

      {members.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--gs-border)] py-8 text-center text-xs text-[var(--gs-text-muted)]">
          暂无工作室成员
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {members.map((m) => (
            <div
              key={m.memberId}
              data-testid={`studio-member-card-${m.memberId}`}
              className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-xs font-medium ${
                      m.kind === "human" ? "rounded-full" : "rounded-lg"
                    }`}
                  >
                    <StudioIcon name={m.kind === "human" ? "user" : "bot"} size="sm" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-[var(--gs-text)]">
                        {m.displayName}
                      </span>
                      {m.studioShared && (
                        <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                          跨项目共享
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--gs-text-muted)]">
                      {m.kind === "human" ? "人类" : "Bot"}
                      {m.slug ? ` · @${m.slug}` : ""}
                      {m.personaSummary ? ` · 仅人设记忆 (${m.personaSummary.sharedPreferencesCount})` : ""}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`studio-member-toggle-shared-${m.memberId}`}
                  onClick={() => void handleToggleShared(m)}
                  className="shrink-0 rounded border border-[var(--gs-border)] px-2 py-1 text-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
                >
                  {m.studioShared ? "取消共享" : "设为共享"}
                </button>
              </div>

              {m.studioMemberNote && (
                <p className="text-[11px] text-[var(--gs-text-secondary)]">{m.studioMemberNote}</p>
              )}

              <div className="border-t border-[var(--gs-border)] pt-2">
                <div className="mb-1 text-[10px] font-medium text-[var(--gs-text-muted)]">
                  已绑定项目（{m.bindings.length}）
                </div>
                {m.bindings.length === 0 ? (
                  <div className="text-[11px] text-[var(--gs-text-muted)]">尚未加入任何项目</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {m.bindings.map((b) => (
                      <span
                        key={b.projectId}
                        className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--gs-text-secondary)]"
                      >
                        {b.projectName || b.projectId} · {b.orgRole}
                        {!b.enabled ? " (停用)" : ""}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
