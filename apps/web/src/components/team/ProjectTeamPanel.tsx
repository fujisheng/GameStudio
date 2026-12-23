import { useCallback, useEffect, useState } from "react";
import type {
  MemberTemplate,
  ProjectOrgMember,
  ProjectOrgSettings,
  TemplateFieldDiff,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import { DirectorDigestCard } from "./DirectorDigestCard";
import { OrgThreadsPanel } from "./OrgThreadsPanel";

interface ProjectTeamPanelProps {
  projectId: string;
}

export function ProjectTeamPanel({ projectId }: ProjectTeamPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [templates, setTemplates] = useState<MemberTemplate[]>([]);
  const [orgSettings, setOrgSettings] = useState<ProjectOrgSettings>({
    orgMode: "solo",
    autoCreateItemForL1Tickets: false,
  });
  const [showDigest, setShowDigest] = useState(true);
  const [showThreads, setShowThreads] = useState(true);
  const [selectedTpl, setSelectedTpl] = useState("");
  const [customName, setCustomName] = useState("");
  const [diffModal, setDiffModal] = useState<{
    memberId: string;
    diffs: TemplateFieldDiff[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [mRes, tRes] = await Promise.all([
        api.listProjectOrgMembers(projectId),
        api.listMemberTemplates({ projectId }),
      ]);
      setMembers(mRes.members);
      setOrgSettings(mRes.orgSettings);
      setTemplates(tRes.templates);
      if (!selectedTpl && tRes.templates[0]) {
        setSelectedTpl(tRes.templates[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载团队信息失败");
    }
  }, [projectId, selectedTpl]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInstantiate = async () => {
    if (!selectedTpl) return;
    setError(null);
    try {
      await api.instantiateProjectMember(projectId, {
        templateIdOrSlug: selectedTpl,
        displayName: customName.trim() || undefined,
      });
      setCustomName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加成员失败");
    }
  };

  const handleOpenDiff = async (memberId: string) => {
    const res = await api.getMemberTemplateDiff(projectId, memberId);
    setDiffModal({ memberId, diffs: res.diffs });
  };

  return (
    <div className="mx-auto max-w-4xl p-6 space-y-5" data-testid="project-team-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--gs-text)]">项目团队</h2>
          <p className="text-xs text-[var(--gs-text-muted)]">
            当前模式：{orgSettings.orgMode === "team" ? "多成员团队" : "Solo 单人"} · {members.length} 位成员
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            void api
              .updateProjectOrgSettings(projectId, {
                orgMode: orgSettings.orgMode === "team" ? "solo" : "team",
              })
              .then(() => load())
          }
          className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-1.5 text-xs text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
        >
          {orgSettings.orgMode === "team" ? "切回 Solo" : "开启团队模式"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
          {error}
        </div>
      )}

      {/* Instantiate member from template on demand */}
      <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4">
        <div className="mb-2 text-xs font-medium text-[var(--gs-text)]">从模板按需添加成员</div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[200px] flex-1">
            <StudioSelect
              value={selectedTpl}
              onChange={setSelectedTpl}
              options={templates.map((t) => ({
                value: t.id,
                label: `${t.name} (v${t.templateVersion})`,
              }))}
              size="sm"
            />
          </div>
          <input
            type="text"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="自定义名称（可选）"
            className="w-48 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            onClick={() => void handleInstantiate()}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--gs-accent)] px-3 py-1.5 text-xs font-medium text-[var(--gs-accent-fg)]"
          >
            <StudioIcon name="plus" className="h-3.5 w-3.5" />
            添加成员
          </button>
        </div>
      </div>

      {/* Member cards */}
      <div className="grid gap-3 md:grid-cols-2">
        {members.map((m) => (
          <div
            key={m.memberId}
            className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-xs font-medium ${
                    m.kind === "human" ? "rounded-full" : "rounded-lg"
                  }`}
                >
                  {m.kind === "human" ? (
                    m.displayName.slice(0, 1).toUpperCase()
                  ) : (
                    <StudioIcon name="bot" className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-sm font-medium text-[var(--gs-text)]">
                      {m.displayName}
                    </span>
                    {m.orgRole === "director" && (
                      <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-accent)]">
                        总管
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--gs-text-muted)]">
                    {m.title || m.orgRole} · {m.kind === "human" ? "人类" : "Bot"}
                    {m.sourceTemplateVersion ? ` · 模板 v${m.sourceTemplateVersion}` : ""}
                  </div>
                </div>
              </div>
              {m.hasTemplateUpdate && (
                <button
                  type="button"
                  onClick={() => void handleOpenDiff(m.memberId)}
                  className="shrink-0 rounded bg-[var(--gs-warning-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-warning)]"
                >
                  可同步 v{m.latestTemplateVersion}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--gs-text-muted)]">
              <span>
                进行中任务 {m.activeWorkItemsCount ?? 0} · 关联工单 {m.activeTicketsCount ?? 0}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid={`member-open-profile-${m.memberId}`}
                  onClick={() =>
                    rightDockActions?.openRightDockPane({
                      kind: "member_profile",
                      payload: {
                        projectId,
                        memberId: m.memberId,
                        initialTab: "memory",
                      },
                    })
                  }
                  className="text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] font-medium"
                >
                  档案与记忆
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api.saveMemberAsTemplate(projectId, m.memberId, { scope: "studio" })
                  }
                  className="hover:text-[var(--gs-text)]"
                >
                  另存为模板
                </button>
                {m.orgRole !== "owner" && (
                  <button
                    type="button"
                    onClick={() =>
                      void api.removeProjectOrgMember(projectId, m.memberId).then(() => load())
                    }
                    className="text-[var(--gs-danger)]"
                  >
                    移除
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Director Daily Digest (Work Item backed) */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowDigest((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
        >
          <StudioIcon name={showDigest ? "chevron-down" : "chevron-right"} size="xs" />
          <span>总管日报</span>
        </button>
        {showDigest && <DirectorDigestCard projectId={projectId} />}
      </div>

      {/* Org Threads & @ collaboration */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowThreads((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
        >
          <StudioIcon name={showThreads ? "chevron-down" : "chevron-right"} size="xs" />
          <span>组织讨论与 @ 协作</span>
        </button>
        {showThreads && <OrgThreadsPanel projectId={projectId} members={members} />}
      </div>

      {diffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-[var(--gs-text)]">模板更新差异（OD-5 选择性同步）</h3>
            {diffModal.diffs.length === 0 ? (
              <div className="text-[var(--gs-text-muted)]">当前无字段差异。</div>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1.5">
                {diffModal.diffs.map((d) => (
                  <div
                    key={d.field}
                    className="flex items-center justify-between rounded border border-[var(--gs-border)] px-2.5 py-1.5"
                  >
                    <span className="font-mono text-[var(--gs-text)]">{d.field}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .syncMemberFromTemplate(projectId, diffModal.memberId, [d.field])
                          .then(() => {
                            setDiffModal(null);
                            return load();
                          })
                      }
                      className="rounded border border-[var(--gs-border-strong)] px-2 py-0.5 text-[11px]"
                    >
                      同步此项
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiffModal(null)}
                className="rounded-lg border border-[var(--gs-border)] px-3 py-1"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
