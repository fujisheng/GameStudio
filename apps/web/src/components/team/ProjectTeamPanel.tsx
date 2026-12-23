import { useCallback, useEffect, useState } from "react";
import type {
  MemberTemplate,
  OrgTemplate,
  ProjectOrgMember,
  ProjectOrgSettings,
  StudioDirectoryMember,
  TemplateFieldDiff,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { StudioIcon } from "../icons";
import { StudioSelect } from "../ui/StudioSelect";
import { DirectorDigestCard } from "./DirectorDigestCard";
import { OrgAutomationsPanel } from "./OrgAutomationsPanel";
import { OrgCostAndGuardrailsPanel } from "./OrgCostAndGuardrailsPanel";
import { OrgExternalChannelsPanel } from "./OrgExternalChannelsPanel";
import { OrgGraphPanel } from "./OrgGraphPanel";
import { OrgMemberProposalsCard } from "./OrgMemberProposalsCard";
import { OrgThreadsPanel } from "./OrgThreadsPanel";

interface ProjectTeamPanelProps {
  projectId: string;
}

type TeamSectionTab =
  | "members"
  | "proposals"
  | "costs"
  | "threads"
  | "automations"
  | "channels";

export function ProjectTeamPanel({ projectId }: ProjectTeamPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const [section, setSection] = useState<TeamSectionTab>("members");
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [templates, setTemplates] = useState<MemberTemplate[]>([]);
  const [orgTemplates, setOrgTemplates] = useState<OrgTemplate[]>([]);
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);
  const [canManageOrg, setCanManageOrg] = useState(false);
  const [orgSettings, setOrgSettings] = useState<ProjectOrgSettings>({
    orgMode: "solo",
    autoCreateItemForL1Tickets: false,
  });
  const [showDigest, setShowDigest] = useState(true);
  const [selectedTpl, setSelectedTpl] = useState("");
  const [selectedOrgTpl, setSelectedOrgTpl] = useState("");
  const [studioMembers, setStudioMembers] = useState<StudioDirectoryMember[]>([]);
  const [attachMemberId, setAttachMemberId] = useState("");
  const [attachRole, setAttachRole] = useState("member");
  const [customName, setCustomName] = useState("");
  const [blankKind, setBlankKind] = useState<"bot" | "human">("bot");
  const [blankName, setBlankName] = useState("");
  const [blankTitle, setBlankTitle] = useState("");
  const [diffModal, setDiffModal] = useState<{
    memberId: string;
    diffs: TemplateFieldDiff[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [mRes, tRes, otRes, pRes, sRes] = await Promise.all([
        api.listProjectOrgMembers(projectId),
        api.listMemberTemplates({ projectId }),
        api.listOrgTemplates({ projectId }).catch(() => ({ templates: [] })),
        api.listOrgMemberProposals(projectId, "pending").catch(() => ({ proposals: [] })),
        api.listStudioMembers({ sharedOnly: false }).catch(() => ({ members: [] })),
      ]);
      setMembers(mRes.members);
      setOrgSettings(mRes.orgSettings);
      setCanManageOrg(Boolean(mRes.effectivePermissions?.manage_org));
      setTemplates(tRes.templates);
      setOrgTemplates(otRes.templates ?? []);
      setPendingProposalsCount((pRes.proposals ?? []).length);
      setStudioMembers(sRes.members ?? []);
      const existingIds = new Set(mRes.members.map((m) => m.memberId));
      const attachable = (sRes.members ?? []).filter((m) => !existingIds.has(m.memberId));
      if (!attachMemberId && attachable[0]) {
        setAttachMemberId(attachable[0].memberId);
      }
      if (!selectedTpl && tRes.templates[0]) {
        setSelectedTpl(tRes.templates[0].id);
      }
      if (!selectedOrgTpl && otRes.templates?.[0]) {
        setSelectedOrgTpl(otRes.templates[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载团队信息失败");
    }
  }, [projectId, selectedTpl, selectedOrgTpl]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInstantiate = async () => {
    if (!selectedTpl) return;
    setError(null);
    setNotice(null);
    try {
      await api.instantiateProjectMember(projectId, {
        templateIdOrSlug: selectedTpl,
        displayName: customName.trim() || undefined,
      });
      setCustomName("");
      setNotice("已添加模板成员");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加成员失败");
    }
  };

  const handleCreateBlank = async () => {
    if (!blankName.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await api.createBlankProjectMember(projectId, {
        kind: blankKind,
        displayName: blankName.trim(),
        title: blankTitle.trim() || undefined,
      });
      setBlankName("");
      setBlankTitle("");
      setNotice("已创建空白成员");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建成员失败");
    }
  };

  const handleApplyOrgTemplate = async () => {
    if (!selectedOrgTpl) return;
    setError(null);
    setNotice(null);
    try {
      await api.applyOrgTemplateToProject(projectId, selectedOrgTpl);
      setNotice("已应用组织模板");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "应用组织模板失败");
    }
  };

  const handleOpenDiff = async (memberId: string) => {
    const res = await api.getMemberTemplateDiff(projectId, memberId);
    setDiffModal({ memberId, diffs: res.diffs });
  };

  const handleAttachStudioMember = async () => {
    if (!attachMemberId) return;
    setError(null);
    setNotice(null);
    try {
      await api.attachStudioMemberToProject(projectId, {
        memberId: attachMemberId,
        orgRole: attachRole,
        title: "",
      });
      setAttachMemberId("");
      setNotice("已从工作室目录添加成员");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "附加工作室成员失败");
    }
  };

  const memberIdSet = new Set(members.map((m) => m.memberId));
  const attachableStudioMembers = studioMembers.filter((m) => !memberIdSet.has(m.memberId));

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6 space-y-5" data-testid="project-team-panel">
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

      {/* Internal Team panel sub-navigation */}
      <div className="inline-flex flex-wrap rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-0.5 text-xs">
        {(
          [
            ["members", "成员与组织图"],
            ["proposals", `提议审批${pendingProposalsCount > 0 ? ` (${pendingProposalsCount})` : ""}`],
            ["costs", "回合与成本"],
            ["threads", "协作讨论"],
            ["automations", "自动化"],
            ["channels", "渠道与桥接"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`team-tab-${id}`}
            onClick={() => setSection(id)}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              section === id
                ? "bg-[var(--gs-surface)] text-[var(--gs-text)]"
                : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-xs text-[var(--gs-text-secondary)]">
          {notice}
        </div>
      )}

      {section === "members" && (
        <div className="space-y-5">
          {/* Add member controls: template, blank, or apply org preset */}
          <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3">
            <div>
              <div className="mb-1.5 text-xs font-medium text-[var(--gs-text)]">从模板按需添加成员</div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[200px] flex-1">
                  <StudioSelect
                    ariaLabel="成员模板"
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
                  className="w-44 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs"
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

            <div className="grid gap-3 border-t border-[var(--gs-border)] pt-3 md:grid-cols-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-[88px] shrink-0">
                  <StudioSelect
                    ariaLabel="空白成员类型"
                    value={blankKind}
                    onChange={(v) => setBlankKind(v as "bot" | "human")}
                    options={[
                      { value: "bot", label: "Bot" },
                      { value: "human", label: "人类" },
                    ]}
                    size="sm"
                  />
                </div>
                <input
                  type="text"
                  value={blankName}
                  onChange={(e) => setBlankName(e.target.value)}
                  placeholder="空白成员名称"
                  className="min-w-[110px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={blankTitle}
                  onChange={(e) => setBlankTitle(e.target.value)}
                  placeholder="岗位头衔（可选）"
                  className="w-28 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!blankName.trim()}
                  onClick={() => void handleCreateBlank()}
                  className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--gs-text)] disabled:opacity-50"
                >
                  新建空白
                </button>
              </div>

              {orgTemplates.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[160px] flex-1">
                    <StudioSelect
                      ariaLabel="组织模板"
                      value={selectedOrgTpl}
                      onChange={setSelectedOrgTpl}
                      options={orgTemplates.map((ot) => ({
                        value: ot.id,
                        label: `${ot.name}`,
                      }))}
                      size="sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!selectedOrgTpl}
                    onClick={() => void handleApplyOrgTemplate()}
                    className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--gs-text)] disabled:opacity-50"
                  >
                    应用组织模板
                  </button>
                </div>
              )}
            </div>

            {attachableStudioMembers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--gs-border)] pt-3">
                <div className="min-w-[190px] flex-1">
                  <StudioSelect
                    ariaLabel="工作室已有成员"
                    testId="team-attach-studio-member-select"
                    value={attachMemberId}
                    onChange={setAttachMemberId}
                    options={attachableStudioMembers.map((sm) => ({
                      value: sm.memberId,
                      label: `${sm.displayName}${sm.studioShared ? " (共享)" : ""}`,
                    }))}
                    size="sm"
                  />
                </div>
                <div className="w-[100px] shrink-0">
                  <StudioSelect
                    ariaLabel="项目角色"
                    size="sm"
                    value={attachRole}
                    onChange={setAttachRole}
                    options={[
                      { value: "member", label: "成员" },
                      { value: "lead", label: "主管" },
                      { value: "observer", label: "观察者" },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  data-testid="team-attach-studio-member-btn"
                  disabled={!attachMemberId}
                  onClick={() => void handleAttachStudioMember()}
                  className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--gs-text)] disabled:opacity-50"
                >
                  从工作室添加
                </button>
              </div>
            )}
          </div>

          {/* Reporting tree & limits */}
          <OrgGraphPanel
            projectId={projectId}
            canManageOrg={canManageOrg}
            onChanged={() => void load()}
          />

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
                            initialTab: "profile",
                          },
                        })
                      }
                      className="text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] font-medium"
                    >
                      档案与人设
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
        </div>
      )}

      {section === "proposals" && (
        <OrgMemberProposalsCard
          projectId={projectId}
          members={members}
          canManageOrg={canManageOrg}
          onDecided={() => void load()}
        />
      )}

      {section === "costs" && (
        <OrgCostAndGuardrailsPanel projectId={projectId} members={members} />
      )}

      {section === "threads" && <OrgThreadsPanel projectId={projectId} members={members} />}

      {section === "automations" && (
        <OrgAutomationsPanel projectId={projectId} members={members} />
      )}

      {section === "channels" && <OrgExternalChannelsPanel projectId={projectId} />}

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
