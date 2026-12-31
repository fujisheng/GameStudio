import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isBotMemberKind,
  type ProjectOrgMember,
  type ProjectOrgSettings,
  type TemplateFieldDiff,
} from "@gamestudio/protocol";
import { api, type ProjectStructureAudit } from "../../lib/api";
import {
  formatOrgRoleLabel,
  formatReadScopeLabel,
} from "../../lib/org-labels";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useOptionalStudio } from "../../lib/store";
import { bumpDocsDataVersion } from "../../lib/v3/docs-col2-store";
import {
  setTeamCol2PendingProposals,
  useTeamCol2State,
} from "../../lib/v3/team-col2-store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { MemberAvatar } from "../MemberAvatar";
import { ProjectStructureStandardizationPanel } from "../ProjectStructureStandardizationPanel";
import { StudioIcon } from "../icons";
import { Button } from "../ui/Button";
import { IconActionButton } from "../ui/IconActionButton";
import { QuietTabs } from "../ui/QuietTabs";
import { StatusDot } from "../ui/StatusDot";
import { StudioSelect } from "../ui/StudioSelect";
import { RightDockUtilityCluster } from "../right-dock";
import { ProjectTurnsCostTrendPanel } from "../v3/pages";
import { InlineMenu } from "../v3/pages/PageHeader";
import { DeleteProjectConfirmDialog } from "../v3/projects/DeleteProjectConfirmDialog";
import { AddMemberModal } from "./AddMemberModal";
import { OrgAutomationsPanel } from "./OrgAutomationsPanel";
import { OrgCostAndGuardrailsPanel } from "./OrgCostAndGuardrailsPanel";
import { OrgExternalChannelsPanel } from "./OrgExternalChannelsPanel";
import { OrgGraphPanel } from "./OrgGraphPanel";
import { OrgMemberProposalsCard } from "./OrgMemberProposalsCard";
import "../../styles/v3/preview-team-v2.css";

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

type TeamPanelSection = TeamSectionTab | "project_settings";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具/其他",
};

const WORKSPACE_MODE_LABELS: Record<string, string> = {
  git_worktree: "Git Worktree",
  shared_locked: "共享锁定目录",
  copy_per_ticket: "按工单副本",
  direct: "直接工作区",
};

const TEAM_SECTION_LABELS: Record<TeamPanelSection, string> = {
  members: "成员名录",
  org_graph: "组织架构图",
  proposals: "待审提议",
  costs: "成本与预算护栏",
  automations: "项目自动化",
  channels: "外部渠道",
  project_settings: "项目设置与目录体检",
};

function isTeamSectionTab(val: string | undefined): val is TeamSectionTab {
  return (
    val === "members" ||
    val === "org_graph" ||
    val === "proposals" ||
    val === "costs" ||
    val === "automations" ||
    val === "channels"
  );
}

export function ProjectTeamPanel({ projectId }: ProjectTeamPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const teamCol2 = useTeamCol2State();
  const projects = studio?.projects ?? [];
  const bumpOrgMembersVersion = studio?.bumpOrgMembersVersion;
  const orgMembersVersionByProject = studio?.orgMembersVersionByProject;
  const activeProject = projects.find((p) => p.id === projectId) ?? null;
  const projectName = activeProject?.name;

  const resolveRequestedSection = useCallback((): TeamPanelSection => {
    if (v3?.teamSubView === "project_settings") return "project_settings";
    if (isTeamSectionTab(v3?.teamSubView)) return v3.teamSubView;
    const legacy = v3?.getProjectTeamSection?.(projectId);
    return isTeamSectionTab(legacy) ? legacy : "members";
  }, [projectId, v3?.getProjectTeamSection, v3?.teamSubView]);

  const requestedSection = resolveRequestedSection();
  const [section, setSectionState] = useState<TeamPanelSection>(requestedSection);

  useEffect(() => {
    setSectionState(requestedSection);
  }, [requestedSection]);

  const setSection = useCallback(
    (next: TeamPanelSection) => {
      setSectionState(next);
      if (next === "project_settings") {
        v3?.setTeamSubView?.("project_settings");
      } else {
        v3?.setProjectTeamSection?.(projectId, next);
        v3?.setTeamSubView?.(next);
      }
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
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [structureAudit, setStructureAudit] =
    useState<ProjectStructureAudit | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [savingOrgMode, setSavingOrgMode] = useState(false);
  const lastAddMemberSeqRef = useRef(teamCol2.addMemberRequestSeq);
  const [diffModal, setDiffModal] = useState<{
    memberId: string;
    diffs: TemplateFieldDiff[];
  } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);
  const [replacementDirectorId, setReplacementDirectorId] = useState("");
  const [removing, setRemoving] = useState(false);
  const [openMemberMenuId, setOpenMemberMenuId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (teamCol2.addMemberRequestSeq === lastAddMemberSeqRef.current) return;
    lastAddMemberSeqRef.current = teamCol2.addMemberRequestSeq;
    if (teamCol2.addMemberProjectId === projectId) {
      setAddModalOpen(true);
    }
  }, [projectId, teamCol2.addMemberProjectId, teamCol2.addMemberRequestSeq]);

  useEffect(() => {
    if (!openMemberMenuId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-member-menu-root]")) return;
      setOpenMemberMenuId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMemberMenuId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMemberMenuId]);

  const load = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        api.listProjectOrgMembers(projectId),
        api.listOrgMemberProposals(projectId, "pending").catch(() => ({ proposals: [] })),
      ]);
      setMembers(mRes.members ?? []);
      if (mRes.orgSettings) {
        setOrgSettings(mRes.orgSettings);
      }
      setCanManageOrg(Boolean(mRes.effectivePermissions?.manage_org));
      const nextPending = (pRes.proposals ?? []).length;
      setPendingProposalsCount(nextPending);
      setTeamCol2PendingProposals(projectId, nextPending);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载团队信息失败");
    }
  }, [projectId]);

  const loadStructureAudit = useCallback(async () => {
    if (typeof api.getProjectStandardization !== "function") return;
    setLoadingStructure(true);
    try {
      const res = await api.getProjectStandardization(projectId);
      setStructureAudit(res.audit);
    } catch {
      setStructureAudit(null);
    } finally {
      setLoadingStructure(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (section !== "project_settings") return;
    void loadStructureAudit();
  }, [loadStructureAudit, section]);

  const handleSetOrgMode = useCallback(
    async (nextMode: "solo" | "team") => {
      if (savingOrgMode || orgSettings.orgMode === nextMode) return;
      setSavingOrgMode(true);
      setError(null);
      setNotice(null);
      try {
        await api.updateProjectOrgSettings(projectId, { orgMode: nextMode });
        bumpOrgMembersVersion?.(projectId);
        await load();
        setNotice(
          nextMode === "team" ? "已切换为团队协作模式" : "已切换为单人起步模式",
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "切换协作模式失败");
      } finally {
        setSavingOrgMode(false);
      }
    },
    [bumpOrgMembersVersion, load, orgSettings?.orgMode, projectId, savingOrgMode],
  );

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
      className="gs-v3-page-shell gs-v2-team-shell"
      data-testid="project-team-panel"
    >
      <header
        data-testid="team-page-header"
        data-v3-title-row="true"
        className="gs-v2-team-header min-h-[48px] lg:h-[48px] shrink-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 px-3 sm:px-4 py-1.5 lg:py-0"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto">
          
          <div className="flex shrink-0 items-center gap-1.5 min-w-0">
            {projectName ? (
              <>
                <span className="hidden xl:inline truncate max-w-[140px] text-[13px] font-normal leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {projectName}
                </span>
                <span
                  aria-hidden="true"
                  className="hidden xl:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
                >
                  /
                </span>
              </>
            ) : null}
            {section === "project_settings" ? (
              <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                {TEAM_SECTION_LABELS.project_settings}
              </h1>
            ) : studio?.col2Open !== false ? (
              <>
                <span className="hidden lg:inline shrink-0 text-[13px] font-normal leading-[18px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  团队与治理
                </span>
                <span
                  aria-hidden="true"
                  className="hidden lg:inline shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
                >
                  /
                </span>
                <h1 className="hidden lg:block truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                  {TEAM_SECTION_LABELS[section]}
                </h1>
                <h1 className="lg:hidden truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                  团队
                </h1>
              </>
            ) : (
              <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                团队
              </h1>
            )}
          </div>

          <div
            className={
              section === "project_settings" || studio?.col2Open !== false
                ? "lg:hidden"
                : ""
            }
          >
            <QuietTabs<TeamSectionTab>
              variant="underline"
              height="header"
              ariaLabel="团队分区"
              testId="team-subtabs-bar"
              value={section === "project_settings" ? ("" as TeamSectionTab) : section}
              onChange={setSection}
              items={[
                { value: "members", label: "成员", count: members.length || undefined, testId: "team-tab-members" },
                { value: "org_graph", label: "架构", testId: "team-tab-org-graph" },
                { value: "proposals", label: "提议", count: pendingProposalsCount > 0 ? pendingProposalsCount : undefined, badgeDot: pendingProposalsCount > 0, testId: "team-tab-proposals" },
                { value: "costs", label: "成本", testId: "team-tab-costs" },
                { value: "automations", label: "自动化", testId: "team-tab-automations" },
                { value: "channels", label: "渠道", testId: "team-tab-channels" },
              ]}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {section !== "project_settings" ? (
            <IconActionButton
              icon="message"
              label="进入沟通模式"
              testId="team-goto-comm-btn"
              onClick={handleGotoComm}
            />
          ) : null}
          <InlineMenu
            align="end"
            trigger={(tp) => (
              <IconActionButton
                {...tp}
                icon="more-horizontal"
                label="更多团队操作"
                testId="team-overflow-menu-trigger"
              />
            )}
            items={[
              {
                id: "toggle-org-mode",
                label: orgSettings.orgMode === "team" ? "切回单人模式" : "标记为团队模式",
                icon: "users",
                testId: "team-toggle-org-mode-btn",
                onSelect: () =>
                  void handleSetOrgMode(
                    orgSettings.orgMode === "team" ? "solo" : "team",
                  ),
              },
              {
                id: "project-settings",
                label: "项目设置与目录体检",
                icon: "settings",
                testId: "team-open-project-settings-btn",
                onSelect: () => setSection("project_settings"),
              },
              {
                id: "open-project-skills",
                label: "项目能力库",
                icon: "sparkles",
                onSelect: () => {
                  if (v3?.setTeamSubView) {
                    v3.setTeamSubView("skills");
                  } else {
                    studio?.openProjectView?.(projectId, "skills", { navigationMode: "peer" });
                  }
                },
              },
              {
                id: "member-templates",
                label: "角色模板库",
                icon: "blocks",
                onSelect: () => studio?.setActiveTab("member_templates", { navigationMode: "drill" }),
              },
            ]}
          />
          {section !== "project_settings" ? (
            <button
              type="button"
              data-testid="team-open-add-member-btn"
              onClick={() => setAddModalOpen(true)}
              className={
                section === "members"
                  ? "gs-v2-btn-pri h-[28px] px-2.5 text-[12px]"
                  : "gs-v2-btn-ghost h-[28px] px-2 text-[12px]"
              }
            >
              <StudioIcon name="plus" size="xs" />
              <span>邀请成员</span>
            </button>
          ) : null}
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      <div className="gs-v3-page-scroll">
        <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-5 space-y-4 sm:space-y-5">
          {section === "members" ? (
            <div className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
              共 {members.length} 位成员 · {botCount} 位机器人 · {humanCount} 位人类 · {orgSettings.orgMode === "team" ? "多成员协作" : "单人起步"}
            </div>
          ) : null}

      {error && (
        <div className="rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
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
              const isBotBusy =
                isBot &&
                m.enabled &&
                ((m.activeWorkItemsCount ?? 0) > 0 || (m.activeTicketsCount ?? 0) > 0);
              return (
                <div
                  key={m.memberId}
                  data-testid={`team-member-card-${m.memberId}`}
                  data-member-card="true"
                  className="gs-v2-surface-card gs-ring-hairline gs-squircle flex flex-col justify-between gap-3 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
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
                      className="flex min-w-0 flex-1 items-start gap-3 text-left group"
                    >
                      <MemberAvatar
                        kind={m.kind}
                        avatar={m.avatar}
                        displayName={m.displayName}
                        size="lg"
                        status={
                          isBot ? (!m.enabled ? "paused" : isBotBusy ? "running" : "idle") : null
                        }
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))] group-hover:underline">
                            {m.displayName}
                          </span>
                          {m.orgRole === "director" && (
                            <>
                              <span aria-hidden="true" className="opacity-45 shrink-0 text-[11px]">·</span>
                              <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                                总控
                              </span>
                            </>
                          )}
                          {m.orgRole === "owner" && (
                            <>
                              <span aria-hidden="true" className="opacity-45 shrink-0 text-[11px]">·</span>
                              <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                                拥有者
                              </span>
                            </>
                          )}
                          {isBot && (
                            <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                              <StatusDot
                                tone={!m.enabled ? "warning" : isBotBusy ? "accent" : "success"}
                                size={6}
                                pulse={isBotBusy}
                              />
                              <span>
                                {!m.enabled ? "已暂停" : isBotBusy ? "执行中" : "待命"}
                              </span>
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {m.orgRole === "owner" && (m.title === "Owner" || !m.title)
                            ? "项目拥有者 · 人类"
                            : `${m.title || formatOrgRoleLabel(m.orgRole)} · ${isBot ? "机器人" : "人类"}`}
                          {readTier && isBot ? ` · ${formatReadScopeLabel(readTier, true)}` : ""}
                        </div>
                      </div>
                    </button>
                    {m.hasTemplateUpdate && (
                      <button
                        type="button"
                        onClick={() => void handleOpenDiff(m.memberId)}
                        className="inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--warning,var(--gs-warning))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <StatusDot tone="warning" size={6} />
                        <span>可同步 v{m.latestTemplateVersion}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 gs-hairline-t pt-2.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span className="tabular-nums">
                      进行中任务 {m.activeWorkItemsCount ?? 0} · 关联工单 {m.activeTicketsCount ?? 0}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(isBot || (m.orgRole !== "owner" && canManageOrg)) && (
                        <div className="relative" data-member-menu-root>
                          <button
                            type="button"
                            data-testid={`member-card-more-${m.memberId}`}
                            aria-label={`${m.displayName} 更多操作`}
                            aria-haspopup="menu"
                            aria-expanded={openMemberMenuId === m.memberId}
                            onClick={() =>
                              setOpenMemberMenuId((prev) =>
                                prev === m.memberId ? null : m.memberId,
                              )
                            }
                            className="gs-v2-preview-icon-btn inline-flex h-[28px] w-[28px] items-center justify-center"
                          >
                            <StudioIcon name="more-horizontal" size="xs" />
                          </button>
                          {openMemberMenuId === m.memberId && (
                            <div
                              role="menu"
                              data-testid={`member-card-menu-${m.memberId}`}
                              className="gs-v2-board-menu gs-squircle absolute bottom-8 right-0 z-30 min-w-[132px] space-y-0.5"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                data-testid={`member-card-settings-${m.memberId}`}
                                onClick={() => {
                                  setOpenMemberMenuId(null);
                                  rightDockActions?.openRightDockPane({
                                    kind: "member_profile",
                                    payload: {
                                      projectId,
                                      memberId: m.memberId,
                                      initialTab: "profile",
                                    },
                                  });
                                }}
                                className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--foreground,var(--gs-text))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                              >
                                <StudioIcon name="settings" size="xs" />
                                <span>设置</span>
                              </button>
                              {isBot && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMemberMenuId(null);
                                    void handleSaveAsTemplate(m);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--foreground,var(--gs-text))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                                >
                                  另存模板
                                </button>
                              )}
                              {m.orgRole !== "owner" && canManageOrg && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  data-testid={`member-remove-btn-${m.memberId}`}
                                  onClick={() => {
                                    setOpenMemberMenuId(null);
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
                                  className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--destructive,var(--gs-danger))] transition hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                                >
                                  <StudioIcon name="user-x" size="xs" />
                                  <span>移除成员</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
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
              className="gs-v2-dashed-card flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-1.5 p-4 text-center text-[12px]"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--surface,var(--gs-card))] text-[var(--foreground,var(--gs-text))]">
                <StudioIcon name="plus" size="sm" />
              </span>
              <span className="font-medium text-[var(--foreground,var(--gs-text))]">添加协作者</span>
              <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                从模板快速加入，或自定义头像与人设
              </span>
            </button>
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

      {section === "project_settings" && (
        <div
          data-testid="team-project-settings-view"
          className="space-y-4 sm:space-y-5"
        >
          <section
            data-testid="project-settings-org-mode-card"
            className="gs-v2-surface-card gs-ring-hairline gs-squircle p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h2 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                  协作模式与项目概况
                </h2>
                <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                  所有项目级设置均就地生效，无需跳出当前项目上下文。
                </p>
              </div>
              {activeProject ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StatusDot
                    tone={activeProject.status === "paused" ? "warning" : "success"}
                    size={6}
                  />
                  <span>
                    {activeProject.status === "paused" ? "已暂停" : "活跃"} ·{" "}
                    {ENGINE_LABELS[activeProject.engineType] ??
                      activeProject.engineType}
                  </span>
                </span>
              ) : null}
            </div>

            {activeProject ? (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 gs-hairline-t pt-3 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <span>
                  项目名：
                  <strong className="font-medium text-[var(--foreground,var(--gs-text))]">
                    {activeProject.name}
                  </strong>
                </span>
                <span>
                  标识：
                  <code className="font-mono text-[11px] text-[var(--foreground,var(--gs-text))]">
                    {activeProject.slug}
                  </code>
                </span>
                <span className="tabular-nums">
                  默认工作区：
                  <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                    {WORKSPACE_MODE_LABELS[activeProject.defaultWorkspaceMode] ??
                      activeProject.defaultWorkspaceMode}
                  </span>
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 gs-hairline-t pt-3">
              <button
                type="button"
                data-testid="project-settings-org-mode-solo"
                data-active={orgSettings.orgMode === "solo" ? "true" : "false"}
                aria-pressed={orgSettings.orgMode === "solo"}
                disabled={savingOrgMode}
                onClick={() => void handleSetOrgMode("solo")}
                className="gs-v2-org-mode-option flex w-full flex-col items-stretch overflow-hidden gap-1.5 px-3.5 py-3 text-left"
              >
                <span className="flex w-full items-center justify-between gap-2 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  <span className="inline-flex items-center gap-1.5">
                    <StudioIcon name="user" size="sm" />
                    <span>单人起步模式</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      orgSettings.orgMode === "solo"
                        ? "bg-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent shadow-[0_0_0_1px_var(--input-border,var(--gs-border-strong))]"
                    }`}
                  />
                </span>
                <span className="text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  精简汇报链路，适合制作人携单个主管 Bot 快速推进。
                </span>
              </button>
              <button
                type="button"
                data-testid="project-settings-org-mode-team"
                data-active={orgSettings.orgMode === "team" ? "true" : "false"}
                aria-pressed={orgSettings.orgMode === "team"}
                disabled={savingOrgMode}
                onClick={() => void handleSetOrgMode("team")}
                className="gs-v2-org-mode-option flex w-full flex-col items-stretch overflow-hidden gap-1.5 px-3.5 py-3 text-left"
              >
                <span className="flex w-full items-center justify-between gap-2 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  <span className="inline-flex items-center gap-1.5">
                    <StudioIcon name="users" size="sm" />
                    <span>团队协作模式</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      orgSettings.orgMode === "team"
                        ? "bg-[var(--foreground,var(--gs-text-strong))]"
                        : "bg-transparent shadow-[0_0_0_1px_var(--input-border,var(--gs-border-strong))]"
                    }`}
                  />
                </span>
                <span className="text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  启用多 Bot 层级汇报、提议审批与角色分工协作。
                </span>
              </button>
            </div>
          </section>

          <section
            data-testid="project-settings-structure-section"
            className="gs-v2-surface-card gs-ring-hairline gs-squircle overflow-hidden"
          >
            <ProjectStructureStandardizationPanel
              projectId={projectId}
              projectName={projectName ?? activeProject?.name ?? projectId}
              audit={structureAudit}
              loading={loadingStructure}
              onRefresh={loadStructureAudit}
              onApplied={async (nextAudit) => {
                setStructureAudit(nextAudit);
                bumpDocsDataVersion(projectId);
              }}
              embedded
              closeLabel={null}
            />
          </section>

          {activeProject &&
          (studio?.can?.("project_manage") ||
            studio?.can?.("governance_manage") ||
            canManageOrg) ? (
            <section
              data-testid="project-settings-danger-zone"
              className="gs-v2-danger-card flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--destructive,var(--gs-danger))]">
                  <StudioIcon name="alert-triangle" size="sm" />
                </span>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-[14px] font-semibold leading-5 text-[var(--destructive,var(--gs-danger))]">
                    危险操作区
                  </h2>
                  <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    永久移除「{activeProject.name}」的项目记录、任务看板与关联会话，此操作不可撤销。
                  </p>
                </div>
              </div>
              <Button
                variant="danger"
                dangerSolid
                size="md"
                leadingIcon="trash"
                testId="project-settings-delete-btn"
                onClick={() => setDeleteDialogOpen(true)}
              >
                删除项目
              </Button>
            </section>
          ) : null}

          <DeleteProjectConfirmDialog
            open={deleteDialogOpen}
            project={activeProject}
            navigateToGlobalOnDelete={true}
            onCancel={() => setDeleteDialogOpen(false)}
          />
        </div>
      )}

        </div>
      </div>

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
          <div className="gs-v2-modal-card gs-ring-hairline-menu gs-squircle relative z-10 w-full rounded-t-2xl p-5 space-y-3 text-[12px] sm:max-w-md sm:rounded-2xl">
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              确认移除「{removeTarget.displayName}」？
            </h3>
            {removingLastDirector ? (
              replacementCandidates.length === 0 ? (
                <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  这是当前项目最后一位总控机器人，且没有其他机器人可以继任。请先添加另一位机器人后再更换总控。
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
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
              <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                移除后该成员将不再参与本项目协作与派单，其历史记录仍会保留。
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button
                variant="ghost"
                size="lg"
                disabled={removing}
                onClick={() => setRemoveTarget(null)}
              >
                取消
              </Button>
              {(!removingLastDirector || replacementCandidates.length > 0) && (
                <Button
                  variant="danger"
                  dangerSolid
                  size="lg"
                  testId="remove-member-confirm-btn"
                  disabled={removing || (removingLastDirector && !replacementDirectorId)}
                  onClick={() => void handleConfirmRemove()}
                >
                  {removing ? "移除中…" : "确认移除"}
                </Button>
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
          <div className="gs-v2-modal-card gs-ring-hairline-menu gs-squircle relative z-10 w-full rounded-t-2xl p-5 space-y-3 text-[12px] sm:max-w-md sm:rounded-2xl">
            <h3 className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">模板更新差异（选择性同步）</h3>
            {diffModal.diffs.length === 0 ? (
              <div className="text-[var(--muted-foreground,var(--gs-text-muted))]">当前无字段差异。</div>
            ) : (
              <div className="max-h-60 divide-y divide-[var(--border,var(--gs-border))] overflow-y-auto gs-scroll-chain-y">
                {diffModal.diffs.map((d) => (
                  <div
                    key={d.field}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <span className="truncate font-mono text-[var(--foreground,var(--gs-text))]">{d.field}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void api
                          .syncMemberFromTemplate(projectId, diffModal.memberId, [d.field])
                          .then(() => {
                            setDiffModal(null);
                            bumpOrgMembersVersion?.(projectId);
                            return load();
                          })
                      }
                    >
                      同步此项
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="lg" onClick={() => setDiffModal(null)}>
                关闭
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
