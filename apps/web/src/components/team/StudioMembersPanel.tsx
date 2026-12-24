import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  isBotMemberKind,
  type StudioDirectoryMember,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { V3_BOT_AVATAR_PRESETS } from "../../lib/v3/avatar-presets";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";

export function StudioMembersPanel() {
  const [members, setMembers] = useState<StudioDirectoryMember[]>([]);
  const [sharedOnly, setSharedOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "human" | "bot">("all");
  const [newKind, setNewKind] = useState<"bot" | "human">("bot");
  const [newAvatarId, setNewAvatarId] = useState<V3AvatarPresetId>(DEFAULT_V3_BOT_AVATAR_PRESET_ID);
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
        avatar:
          newKind === "bot"
            ? { presetId: newAvatarId, avatarId: newAvatarId, icon: "bot" }
            : { icon: "user" },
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

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      const isBot = isBotMemberKind(m.kind);
      if (kindFilter === "bot" && !isBot) return false;
      if (kindFilter === "human" && isBot) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        (m.studioMemberNote ?? "").toLowerCase().includes(q) ||
        m.bindings.some(
          (b) =>
            (b.projectName || b.projectSlug || "").toLowerCase().includes(q) ||
            (b.orgRole || "").toLowerCase().includes(q),
        )
      );
    });
  }, [kindFilter, members, search]);

  return (
    <div className="space-y-4" data-testid="studio-members-panel">
      <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
              创建跨项目共享成员
            </h3>
            <p className="text-[11px] text-[var(--gs-text-muted)]">
              仅共享头像与人设（章程与人类维护偏好），各项目的权限、预算、消息与任务严格隔离。
            </p>
          </div>
          <label className="inline-flex min-h-[32px] items-center gap-1.5 text-xs text-[var(--gs-text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={sharedOnly}
              onChange={(e) => setSharedOnly(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            <span>仅看跨项目共享</span>
          </label>
        </div>

        {newKind === "bot" && (
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
            {V3_BOT_AVATAR_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`studio-member-avatar-${preset.id}`}
                onClick={() => setNewAvatarId(preset.id)}
                title={preset.name}
                className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 transition ${
                  newAvatarId === preset.id
                    ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                    : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:bg-[var(--gs-surface-hover)]"
                }`}
              >
                <MemberAvatar kind="bot" avatarId={preset.id} displayName={preset.name} size="md" />
                <span className="text-[9.5px] text-[var(--gs-text-secondary)] truncate max-w-full">
                  {preset.name}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="w-full sm:w-[96px] shrink-0">
            <StudioSelect
              ariaLabel="共享成员类型"
              testId="studio-member-kind-select"
              size="sm"
              value={newKind}
              onChange={(v) => setNewKind(v as "bot" | "human")}
              options={[
                { value: "bot", label: "机器人" },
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
            className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:min-w-[160px] sm:flex-1 sm:py-1.5 sm:text-xs"
          />
          <input
            type="text"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="工作室备注（可选）"
            className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:min-w-[150px] sm:flex-1 sm:py-1.5 sm:text-xs"
          />
          <button
            type="button"
            data-testid="studio-member-create-btn"
            disabled={!newName.trim()}
            onClick={() => void handleCreate()}
            className="gs-btn-primary inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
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
            placeholder="人设章程（跨项目共享，请勿写入具体项目路径或机密）"
            className="gs-input w-full rounded-lg px-2.5 py-2 text-base sm:py-1.5 sm:text-xs"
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

      {members.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="text"
            data-testid="studio-members-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索成员名称、备注或所属项目…"
            className="gs-input w-full rounded-lg px-3 py-2 text-base sm:flex-1 sm:py-1.5 sm:text-xs"
          />
          <div className="flex items-center gap-1">
            {(
              [
                ["all", "全部"],
                ["human", "人类"],
                ["bot", "机器人"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`studio-members-filter-${id}`}
                data-selected={kindFilter === id ? "true" : "false"}
                onClick={() => setKindFilter(id)}
                className={`min-h-[34px] shrink-0 rounded-full px-3 text-[11px] font-medium transition sm:min-h-[28px] ${
                  kindFilter === id
                    ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                    : "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {members.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--gs-border)] py-8 text-center text-xs text-[var(--gs-text-muted)]">
          暂无工作室成员
        </div>
      ) : filteredMembers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--gs-border)] py-8 text-center text-xs text-[var(--gs-text-muted)]">
          无匹配的工作室成员
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredMembers.map((m) => {
            const isBot = isBotMemberKind(m.kind);
            return (
              <div
                key={m.memberId}
                data-testid={`studio-member-card-${m.memberId}`}
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MemberAvatar
                      kind={m.kind}
                      avatar={m.avatar}
                      displayName={m.displayName}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-semibold text-[var(--gs-text-strong)]">
                          {m.displayName}
                        </span>
                        {m.studioShared && (
                          <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0 text-[10px] font-medium text-[var(--gs-accent)]">
                            跨项目共享
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--gs-text-muted)]">
                        {isBot ? "机器人" : "人类"}
                        {m.personaSummary ? ` · 共享偏好 ${m.personaSummary.sharedPreferencesCount} 条` : ""}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`studio-member-toggle-shared-${m.memberId}`}
                    onClick={() => void handleToggleShared(m)}
                    className="gs-btn-ghost shrink-0 min-h-[30px] rounded-md border border-[var(--gs-border)] px-2 text-[10.5px]"
                  >
                    {m.studioShared ? "取消共享" : "设为共享"}
                  </button>
                </div>

                {m.studioMemberNote && (
                  <p className="text-[11.5px] text-[var(--gs-text-secondary)]">
                    {m.studioMemberNote}
                  </p>
                )}

                <div className="border-t border-[var(--gs-hairline)] pt-2">
                  <div className="text-[10.5px] text-[var(--gs-text-muted)]">
                    已加入 {m.bindings.length} 个项目
                    {m.bindings.length > 0 && (
                      <span>
                        {" · "}
                        {m.bindings
                          .map((b) => `${b.projectName || b.projectSlug} · ${b.orgRole}`)
                          .join("，")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
