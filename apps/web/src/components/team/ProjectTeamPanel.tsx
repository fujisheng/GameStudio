import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type ProjectOrgMember,
  type ProjectOrgSettings,
  type TemplateFieldDiff,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  formatOrgRoleLabel,
  formatReadScopeLabel,
} from "../../lib/org-labels";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { MemberAvatar } from "../MemberAvatar";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { StudioSelect } from "../ui/StudioSelect";
import { PageHeader, ProjectTurnsCostTrendPanel } from "../v3/pages";
import { AddMemberModal } from "./AddMemberModal";
import { DirectorDigestCard } from "./DirectorDigestCard";
import { OrgAutomationsPanel } from "./OrgAutomationsPanel";
import { OrgCostAndGuardrailsPanel } from "./OrgCostAndGuardrailsPanel";
import { OrgExternalChannelsPanel } from "./OrgExternalChannelsPanel";
import { OrgGraphPanel } from "./OrgGraphPanel";
import { OrgMemberProposalsCard } from "./OrgMemberProposalsCard";

interface ProjectTeamPanelProps {
  projectId: string;
}

type TeamSectionTab =
  | "members"
  | "org_graph"
  | "proposals"
  | "costs"
  | "automations"
  | "channels";

export function ProjectTeamPanel({ projectId }: ProjectTeamPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const projects = studio?.projects ?? [];
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;
  const orgMembersVersionByProject = studio?.orgMembersVersionByProject;
  const projectName = projects.find((p) => p.id === projectId)?.name;

  const requestedSection = v3?.getProjectTeamSection?.(projectId) ?? "members";
  const [section, setSectionState] = useState<TeamSectionTab>(requestedSection);

  useEffect(() => {
    setSectionState(requestedSection);
  }, [requestedSection, projectId]);

  const setSection = useCallback(
    (next: TeamSectionTab) => {
      setSectionState(next);
      v3?.setProjectTeamSection?.(projectId, next);
    },
    [projectId, v3],
  );
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);
  const [canManageOrg, setCanManageOrg] = useState(false);
  const [orgSettings, setOrgSettings] = useState<ProjectOrgSettings>({
    orgMode: "solo",
    autoCreateItemForL1Tickets: false,
  });
  const [showDigest, setShowDigest] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [diffModal, setDiffModal] = useState<{
    memberId: string;
    diffs: TemplateFieldDiff[];
  } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);
  const [replacementDirectorId, setReplacementDirectorId] = useState("");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        api.listProjectOrgMembers(projectId),
        api.listOrgMemberProposals(projectId, "pending").catch(() => ({ proposals: [] })),
      ]);
      setMembers(mRes.members ?? []);
      setOrgSettings(mRes.orgSettings);
      setCanManageOrg(Boolean(mRes.effectivePermissions?.manage_org));
      setPendingProposalsCount((pRes.proposals ?? []).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载团队信息失败");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, orgMembersVersionByProject?.[projectId]]);

  const activeDirectors = useMemo(
    () =>
      members.filter(
        (m) => m.enabled && m.orgRole === "director" && isBotMemberKind(m.kind),
      ),
    [members],
  );

  const replacementCandidates = useMemo(() => {
    if (!removeTarget) return [];
    return members.filter(
      (m) =>
        m.memberId !== removeTarget.memberId &&
        m.enabled &&
        isBotMemberKind(m.kind),
    );
  }, [members, removeTarget]);

  const removingLastDirector = Boolean(
    removeTarget &&
      removeTarget.enabled &&
      removeTarget.orgRole === "director" &&
      activeDirectors.length <= 1,
  );

  const handleOpenDiff = async (memberId: string) => {
    try {
      const res = await api.getMemberTemplateDiff(projectId, memberId);
      setDiffModal({ memberId, diffs: res.diffs });
    } catch (err) {
      setError(err instanceof Error ? err.message : "获取模板差异失败");
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    if (removingLastDirector && !replacementDirectorId) {
      setError("请先选择一位继任总控机器人");
      return;
    }
    setRemoving(true);
    setError(null);
    setNotice(null);
    try {
      await api.removeProjectOrgMember(projectId, removeTarget.memberId, {
        replacementDirectorMemberId: removingLastDirector ? replacementDirectorId : null,
      });
      setNotice(`已移除「${removeTarget.displayName}」`);
      setRemoveTarget(null);
      setReplacementDirectorId("");
      bumpOrgMembersVersion?.(projectId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "移除成员失败");
    } finally {
      setRemoving(false);
    }
  };

  const handleSaveAsTemplate = async (m: ProjectOrgMember) => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.saveMemberAsTemplate(projectId, m.memberId, { scope: "studio" });
      setNotice(`已将「${m.displayName}」另存为模板「${res.template.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "另存为模板失败");
    }
  };

  const botCount = members.filter((m) => isBotMemberKind(m.kind) && m.enabled).length;
  const humanCount = members.filter((m) => m.kind === "human" && m.enabled).length;

  const handleGotoComm = () => {
    if (v3) {
      v3.enterProjectComm(projectId);
    } else {
      studio?.openProjectView?.(projectId, "comm", { navigationMode: "peer" });
    }
  };

  return (
    <div
      className="gs-v3-page-shell"
      data-testid="project-team-panel"
    >
      <PageHeader
        title="成员与权限"
        subtitle={`共 ${members.length} 位成员（${botCount} 位机器人 · ${humanCount} 位人类）· ${orgSettings.orgMode === "team" ? "多成员协作" : "单人起步（随时可扩充）"}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="message"
              data-testid="team-goto-comm-btn"
              onClick={handleGotoComm}
            >
              前往沟通模式
            </Button>
            <Button
              variant="primary"
              size="sm"
              leadingIcon="plus"
              data-testid="team-open-add-member-btn"
              onClick={() => setAddModalOpen(true)}
            >
              添加成员
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="team-toggle-org-mode-btn"
              onClick={() =>
                void api
                  .updateProjectOrgSettings(projectId, {
                    orgMode: orgSettings.orgMode === "team" ? "solo" : "team",
                  })
                  .then(() => {
                    bumpOrgMembersVersion?.(projectId);
                    return load();
                  })
              }
            >
              {orgSettings.orgMode === "team" ? "切回单人模式" : "标记为团队模式"}
            </Button>
          </div>
        }
        tabs={
          <div className="gs-v3-page-tabs" role="tablist" aria-label="成员与权限分区">
            {(
              [
                ["members", "成员列表"],
                ["org_graph", "组织架构"],
                ["proposals", `提议审批${pendingProposalsCount > 0 ? ` (${pendingProposalsCount})` : ""}`],
                ["costs", "回合与成本"],
                ["automations", "自动化"],
                ["channels", "渠道与桥接"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                data-testid={`team-tab-${id.replace("_", "-")}`}
                data-active={section === id ? "true" : undefined}
                onClick={() => setSection(id)}
                className="gs-v3-page-tab"
              >
                {label}
              </button>
            ))}
          </div>
        }
      />

      <div className="gs-v3-page-scroll">
        <div className="mx-auto w-full max-w-5xl p-4 sm:p-6 space-y-4 sm:space-y-5">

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
        <div className="space-y-4 sm:space-y-5">
          {/* Member persona cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {members.map((m) => {
              const isBot = isBotMemberKind(m.kind);
              const readTier =
                typeof (m.readScopeOverride as { tier?: unknown } | undefined)?.tier === "string"
                  ? String((m.readScopeOverride as { tier?: unknown }).tier)
                  : typeof (m.templateSnapshot?.readScope as { tier?: unknown } | undefined)?.tier === "string"
                    ? String((m.templateSnapshot.readScope as { tier?: unknown }).tier)
                    : null;
              return (
                <div
                  key={m.memberId}
                  data-testid={`team-member-card-${m.memberId}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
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
                      className="flex min-w-0 flex-1 items-start gap-3 text-left group"
                    >
                      <MemberAvatar
                        kind={m.kind}
                        avatar={m.avatar}
                        displayName={m.displayName}
                        size="lg"
                        status={isBot ? (m.enabled ? "idle" : "paused") : null}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)] group-hover:underline">
                            {m.displayName}
                          </span>
                          {m.orgRole === "director" && (
                            <span className="shrink-0 rounded bg-[var(--gs-accent-soft)] px-1.5 py-0 text-[10px] font-medium text-[var(--gs-accent)]">
                              总控
                            </span>
                          )}
                          {m.orgRole === "owner" && (
                            <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                              拥有者
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[var(--gs-text-muted)]">
                          {m.title || formatOrgRoleLabel(m.orgRole)} · {isBot ? "机器人" : "人类"}
                          {readTier && isBot ? ` · ${formatReadScopeLabel(readTier, true)}` : ""}
                        </div>
                      </div>
                    </button>
                    {m.hasTemplateUpdate && (
                      <button
                        type="button"
                        onClick={() => void handleOpenDiff(m.memberId)}
                        className="gs-btn-ghost shrink-0 rounded-md border border-[var(--gs-warning)] bg-[var(--gs-warning-soft)] px-2 py-1 text-[10px] font-medium text-[var(--gs-warning)]"
                      >
                        可同步 v{m.latestTemplateVersion}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gs-hairline)] pt-2.5 text-[11px] text-[var(--gs-text-muted)]">
                    <span className="tabular-nums">
                      进行中任务 {m.activeWorkItemsCount ?? 0} · 关联工单 {m.activeTicketsCount ?? 0}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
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
                        className="gs-btn-ghost min-h-[30px] rounded-md border border-[var(--gs-border)] px-2.5 text-[11px] font-medium text-[var(--gs-text)]"
                      >
                        档案与设置
                      </button>
                      {isBot && (
                        <button
                          type="button"
                          onClick={() => void handleSaveAsTemplate(m)}
                          className="min-h-[30px] rounded-md px-2 text-[11px] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                        >
                          另存模板
                        </button>
                      )}
                      {m.orgRole !== "owner" && canManageOrg && (
                        <button
                          type="button"
                          data-testid={`member-remove-btn-${m.memberId}`}
                          onClick={() => {
                            setRemoveTarget(m);
                            setReplacementDirectorId(
                              members.find(
                                (other) =>
                                  other.memberId !== m.memberId &&
                                  other.enabled &&
                                  isBotMemberKind(other.kind),
                              )?.memberId ?? "",
                            );
                          }}
                          className="min-h-[30px] rounded-md px-2 text-[11px] text-[var(--gs-danger)] hover:bg-[var(--gs-danger-soft)]"
                        >
                          移除
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Add more shortcut card */}
            <button
              type="button"
              data-testid="team-card-add-member"
              onClick={() => setAddModalOpen(true)}
              className="flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--gs-border-strong)] bg-[var(--gs-surface-subtle)] p-4 text-center text-xs text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
            >
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)]">
                <StudioIcon name="plus" size="md" />
              </span>
              <span className="font-medium">添加一位新的机器人或人类协作者</span>
              <span className="text-[11px] text-[var(--gs-text-muted)]">
                从模板快速加入，或自由定制头像与人设
              </span>
            </button>
          </div>

          {/* Reporting tree & limits */}
          <OrgGraphPanel
            projectId={projectId}
            canManageOrg={canManageOrg}
            onChanged={() => {
              bumpOrgMembersVersion?.(projectId);
              void load();
            }}
          />

          {/* Director Daily Digest */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowDigest((v) => !v)}
              className="inline-flex min-h-[34px] items-center gap-1.5 text-xs font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon name={showDigest ? "chevron-down" : "chevron-right"} size="xs" />
              <span>总控日报</span>
            </button>
            {showDigest && <DirectorDigestCard projectId={projectId} />}
          </div>
        </div>
      )}

      {section === "org_graph" && (
        <OrgGraphPanel
          projectId={projectId}
          canManageOrg={canManageOrg}
          onChanged={() => {
            bumpOrgMembersVersion?.(projectId);
            void load();
          }}
        />
      )}

      {section === "proposals" && (
        <OrgMemberProposalsCard
          projectId={projectId}
          members={members}
          canManageOrg={canManageOrg}
          onDecided={() => {
            bumpOrgMembersVersion?.(projectId);
            void load();
          }}
        />
      )}

      {section === "costs" && (
        <div className="space-y-5">
          <ProjectTurnsCostTrendPanel projectId={projectId} />
          <OrgCostAndGuardrailsPanel projectId={projectId} members={members} />
        </div>
      )}

      {section === "automations" && (
        <OrgAutomationsPanel projectId={projectId} members={members} />
      )}

      {section === "channels" && <OrgExternalChannelsPanel projectId={projectId} />}

      <AddMemberModal
        open={addModalOpen}
        projectId={projectId}
        projectName={projectName}
        existingMembers={members}
        onClose={() => setAddModalOpen(false)}
        onAdded={() => {
          setNotice("已加入项目团队");
          void load();
        }}
      />

      {removeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          data-testid="remove-member-confirm-modal"
        >
          <div
            className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
            onClick={() => {
              if (!removing) setRemoveTarget(null);
            }}
          />
          <div className="gs-surface-elevated relative z-10 w-full rounded-t-2xl border border-[var(--gs-border-strong)] p-5 space-y-3 text-xs sm:max-w-md sm:rounded-2xl">
            <h3 className="text-[14px] font-semibold text-[var(--gs-text-strong)]">
              确认移除「{removeTarget.displayName}」？
            </h3>
            {removingLastDirector ? (
              replacementCandidates.length === 0 ? (
                <p className="text-[12px] leading-relaxed text-[var(--gs-text-secondary)]">
                  这是当前项目最后一位总控机器人，且没有其他机器人可以继任。请先添加另一位机器人后再更换总控。
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-[12px] leading-relaxed text-[var(--gs-text-secondary)]">
                    「{removeTarget.displayName}」是最后一位总控机器人。请先指定一位继任总控，原下属汇报线将自动迁移给继任者。
                  </p>
                  <StudioSelect
                    value={replacementDirectorId}
                    onChange={setReplacementDirectorId}
                    options={replacementCandidates.map((c) => ({
                      value: c.memberId,
                      label: `${c.displayName}${c.title ? `（${c.title}）` : ""}`,
                    }))}
                    testId="remove-member-replacement-select"
                  />
                </div>
              )
            ) : (
              <p className="text-[12px] leading-relaxed text-[var(--gs-text-secondary)]">
                移除后该成员将不再参与本项目协作与派单，其历史记录仍会保留。
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={removing}
                onClick={() => setRemoveTarget(null)}
                className="gs-btn-ghost min-h-[38px] rounded-lg border border-[var(--gs-border)] px-3.5 text-xs font-medium sm:min-h-[32px]"
              >
                取消
              </button>
              {(!removingLastDirector || replacementCandidates.length > 0) && (
                <button
                  type="button"
                  data-testid="remove-member-confirm-btn"
                  disabled={removing || (removingLastDirector && !replacementDirectorId)}
                  onClick={() => void handleConfirmRemove()}
                  className="gs-btn-danger min-h-[38px] rounded-lg px-3.5 text-xs font-semibold disabled:opacity-50 sm:min-h-[32px]"
                >
                  {removing ? "移除中…" : "确认移除"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {diffModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <div
            className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
            onClick={() => setDiffModal(null)}
          />
          <div className="gs-surface-elevated relative z-10 w-full rounded-t-2xl border border-[var(--gs-border-strong)] p-5 space-y-3 text-xs sm:max-w-md sm:rounded-2xl">
            <h3 className="text-sm font-semibold text-[var(--gs-text-strong)]">模板更新差异（选择性同步）</h3>
            {diffModal.diffs.length === 0 ? (
              <div className="text-[var(--gs-text-muted)]">当前无字段差异。</div>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1.5">
                {diffModal.diffs.map((d) => (
                  <div
                    key={d.field}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--gs-border)] px-2.5 py-2"
                  >
                    <span className="truncate font-mono text-[var(--gs-text)]">{d.field}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .syncMemberFromTemplate(projectId, diffModal.memberId, [d.field])
                          .then(() => {
                            setDiffModal(null);
                            bumpOrgMembersVersion?.(projectId);
                            return load();
                          })
                      }
                      className="gs-btn-ghost shrink-0 rounded border border-[var(--gs-border-strong)] px-2 py-1 text-[11px]"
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
                className="gs-btn-ghost min-h-[34px] rounded-lg border border-[var(--gs-border)] px-3 py-1"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
