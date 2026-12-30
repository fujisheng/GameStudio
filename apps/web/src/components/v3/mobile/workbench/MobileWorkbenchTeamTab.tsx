import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_RUNTIME_POLICY_MODES,
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  isBotMemberKind,
  normalizeWorkspacePolicyConfig,
  resolveMemberRuntimePolicy,
  type OrgProjectCostSummary,
  type Project,
  type ProjectOrgMember,
  type ProjectOrgSettings,
  type TokenEconomyMode,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import { api, type ProjectStructureAudit } from "../../../../lib/api";
import {
  formatWorkspaceLfsModeLabel,
  formatWorkspaceModeLabel,
} from "../../../../lib/org-labels";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { formatOrgRoleLabel } from "../../../../lib/org-labels";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import { bumpDocsDataVersion } from "../../../../lib/v3/docs-col2-store";
import { useProjectOverviewData } from "../../../../lib/v3/use-project-overview-data";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import { MemberAvatar } from "../../../MemberAvatar";
import { ProjectStructureStandardizationPanel } from "../../../ProjectStructureStandardizationPanel";
import { StudioIcon, type StudioIconName } from "../../../icons";
import { ProjectRuntimePolicySection } from "../../../settings/sections/ProjectRuntimePolicySection";
import { AddMemberModal } from "../../../team/AddMemberModal";
import { OrgAutomationsPanel } from "../../../team/OrgAutomationsPanel";
import { OrgCostAndGuardrailsPanel } from "../../../team/OrgCostAndGuardrailsPanel";
import { OrgExternalChannelsPanel } from "../../../team/OrgExternalChannelsPanel";
import { OrgGraphPanel } from "../../../team/OrgGraphPanel";
import { OrgMemberProposalsCard } from "../../../team/OrgMemberProposalsCard";
import { Button } from "../../../ui/Button";
import { StatusDot } from "../../../ui/StatusDot";
import { ProjectTurnsCostTrendPanel } from "../../pages";
import { DeleteProjectConfirmDialog } from "../../projects/DeleteProjectConfirmDialog";

type TeamGovernancePage =
  | "org_graph"
  | "proposals"
  | "costs"
  | "automations"
  | "channels"
  | "project_settings";

const GOVERNANCE_ENTRIES: ReadonlyArray<{
  id: TeamGovernancePage;
  label: string;
  icon: StudioIconName;
}> = [
  { id: "org_graph", label: "组织架构", icon: "git-branch" },
  { id: "proposals", label: "待审提议", icon: "inbox" },
  { id: "costs", label: "成本与护栏", icon: "activity" },
  { id: "automations", label: "工作流与自动化", icon: "layers" },
  { id: "channels", label: "外部渠道", icon: "link" },
  { id: "project_settings", label: "项目设置", icon: "settings" },
];

const RUNTIME_TIER_OPTIONS: ReadonlyArray<{
  id: TokenEconomyMode;
  label: string;
}> = [
  { id: "ultra_lean", label: "极速省流" },
  { id: "balanced", label: "平衡省流" },
  { id: "quality_first", label: "质量优先" },
];

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

export interface MobileWorkbenchTeamTabProps {
  project: Project;
  onOpenSupervisorChat: (projectId: string) => void;
}

/**
 * Mobile v9.0 单项目移动工作台 — 「团队」页签。
 * 置顶 v0.9.0 运行与省流策略卡（3 档切换 + 常驻热会话复用开关 + 协调/执行预算条，并直挂 ProjectRuntimePolicySection）；
 * 中区展示成员名录（40px 正圆头像 + 角色 + 运行中 AI 助手数 + 快捷对话 + 添加成员）；
 * 底部收口 6 项项目治理子页（压栈进入，单顶栏 `← 团队` 返回）。
 */
export function MobileWorkbenchTeamTab({
  project,
  onOpenSupervisorChat,
}: MobileWorkbenchTeamTabProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();
  const mobileNavStack = useMobileNavStack();
  const overview = useProjectOverviewData(project.id, { includeSecondary: false });

  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [canManageOrg, setCanManageOrg] = useState(false);
  const [orgSettings, setOrgSettings] = useState<ProjectOrgSettings>({
    orgMode: "solo",
    autoCreateItemForL1Tickets: false,
  });
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);
  const [tokenEconomyMode, setTokenEconomyMode] = useState<TokenEconomyMode>(
    DEFAULT_RUNTIME_POLICY_MODES.tokenEconomyMode,
  );
  const [workspacePolicy, setWorkspacePolicy] = useState<WorkspacePolicyConfig>(() =>
    normalizeWorkspacePolicyConfig(DEFAULT_WORKSPACE_POLICY_CONFIG),
  );
  const [policySyncKey, setPolicySyncKey] = useState(0);
  const [advancedPolicyOpen, setAdvancedPolicyOpen] = useState(false);
  const [savingTier, setSavingTier] = useState(false);
  const [warmSessionPreferred, setWarmSessionPreferred] = useState(true);
  const [costSummary, setCostSummary] = useState<OrgProjectCostSummary | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [activeSubPage, setActiveSubPage] = useState<TeamGovernancePage | null>(null);
  const [structureAudit, setStructureAudit] = useState<ProjectStructureAudit | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const detailPushedRef = useRef(false);
  const observedDetailTrueRef = useRef(false);

  const loadTeam = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        typeof api.listProjectOrgMembers === "function"
          ? api.listProjectOrgMembers(project.id)
          : Promise.resolve({ members: [] as ProjectOrgMember[], orgSettings: undefined, effectivePermissions: undefined }),
        typeof api.listOrgMemberProposals === "function"
          ? api.listOrgMemberProposals(project.id, "pending").catch(() => ({ proposals: [] }))
          : Promise.resolve({ proposals: [] }),
      ]);
      setMembers(Array.isArray(mRes?.members) ? mRes.members : []);
      if (mRes?.orgSettings) setOrgSettings(mRes.orgSettings);
      setCanManageOrg(Boolean(mRes?.effectivePermissions?.manage_org));
      setPendingProposalsCount(Array.isArray(pRes?.proposals) ? pRes.proposals.length : 0);
    } catch {
      // keep existing state quietly
    }
  }, [project.id]);

  const loadRuntimeAndCosts = useCallback(async () => {
    const [cfgRes, costRes] = await Promise.all([
      typeof api.getProjectRuntimeConfig === "function"
        ? api.getProjectRuntimeConfig(project.id).catch(() => null)
        : Promise.resolve(null),
      typeof api.getProjectOrgCosts === "function"
        ? api.getProjectOrgCosts(project.id, 1).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (cfgRes?.runtimeConfig?.tokenEconomyMode) {
      setTokenEconomyMode(cfgRes.runtimeConfig.tokenEconomyMode);
      setWarmSessionPreferred(cfgRes.runtimeConfig.tokenEconomyMode !== "ultra_lean");
    }
    if (cfgRes?.runtimeConfig) {
      setWorkspacePolicy(
        normalizeWorkspacePolicyConfig(
          cfgRes.runtimeConfig.workspacePolicy ?? cfgRes.runtimeConfig.overrides?.workspacePolicy,
        ),
      );
    }
    if (costRes) {
      setCostSummary(costRes as OrgProjectCostSummary);
    }
  }, [project.id]);

  useEffect(() => {
    void loadTeam();
    void loadRuntimeAndCosts();
  }, [loadRuntimeAndCosts, loadTeam]);

  useEffect(() => {
    if (activeSubPage !== "project_settings") return;
    if (typeof api.getProjectStandardization !== "function") return;
    let cancelled = false;
    setLoadingStructure(true);
    void api
      .getProjectStandardization(project.id)
      .then((res) => {
        if (!cancelled) setStructureAudit(res.audit);
      })
      .catch(() => {
        if (!cancelled) setStructureAudit(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingStructure(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSubPage, project.id]);

  // Bidirectional push stack sync
  useEffect(() => {
    if (mobileNavStack.projectDetailOpen) {
      observedDetailTrueRef.current = true;
      return;
    }
    if (
      detailPushedRef.current &&
      observedDetailTrueRef.current &&
      activeSubPage != null
    ) {
      detailPushedRef.current = false;
      observedDetailTrueRef.current = false;
      setActiveSubPage(null);
    }
  }, [activeSubPage, mobileNavStack.projectDetailOpen]);

  useEffect(() => {
    return () => {
      if (detailPushedRef.current) {
        detailPushedRef.current = false;
        observedDetailTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  const openGovernancePage = (page: TeamGovernancePage) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setActiveSubPage(page);
    mobileNavStackActions.setProjectDetailOpen(true);
  };

  const closeGovernancePage = () => {
    detailPushedRef.current = false;
    observedDetailTrueRef.current = false;
    setActiveSubPage(null);
    mobileNavStackActions.setProjectDetailOpen(false);
  };

  const handleSelectTier = async (tier: TokenEconomyMode) => {
    if (savingTier || tier === tokenEconomyMode) return;
    const prevTier = tokenEconomyMode;
    setTokenEconomyMode(tier);
    setWarmSessionPreferred(tier !== "ultra_lean");
    setSavingTier(true);
    try {
      if (typeof api.updateProjectRuntimeConfig === "function") {
        const res = await api.updateProjectRuntimeConfig(project.id, {
          tokenEconomyMode: tier,
        });
        if (res?.runtimeConfig?.tokenEconomyMode) {
          setTokenEconomyMode(res.runtimeConfig.tokenEconomyMode);
          setWarmSessionPreferred(res.runtimeConfig.tokenEconomyMode !== "ultra_lean");
        }
      }
      setPolicySyncKey((k) => k + 1);
    } catch {
      setTokenEconomyMode(prevTier);
      setWarmSessionPreferred(prevTier !== "ultra_lean");
    } finally {
      setSavingTier(false);
    }
  };

  const handleToggleWarmSession = () => {
    const next = !warmSessionPreferred;
    setWarmSessionPreferred(next);
    const targetTier: TokenEconomyMode = next
      ? tokenEconomyMode === "ultra_lean"
        ? "balanced"
        : tokenEconomyMode
      : "ultra_lean";
    void handleSelectTier(targetTier);
  };

  const activePolicy = resolveMemberRuntimePolicy(tokenEconomyMode);
  const coordTokens = costSummary?.coordinationTokens ?? 0;
  const execTokens = costSummary?.executionTokens ?? 0;
  const totalTokens = coordTokens + execTokens;
  const coordPct = totalTokens > 0 ? Math.round((coordTokens / totalTokens) * 100) : 0;
  const execPct = totalTokens > 0 ? Math.max(0, 100 - coordPct) : 0;
  const spendUsd = costSummary?.totalCostUsd ?? 0;

  const runningJobsByMemberName = useMemo(() => {
    const counts = new Map<string, number>();
    for (const job of overview.dispatchState?.jobs ?? []) {
      if (job.status !== "running" && job.status !== "starting") continue;
      if (job.roleLabel) {
        counts.set(job.roleLabel, (counts.get(job.roleLabel) ?? 0) + 1);
      }
    }
    return counts;
  }, [overview.dispatchState?.jobs]);

  const handleOpenMemberChat = (member: ProjectOrgMember) => {
    if (member.orgRole === "director" && isBotMemberKind(member.kind)) {
      onOpenSupervisorChat(project.id);
      return;
    }
    mobileNavStackActions.selectRootTab("comm");
    v3?.enterProjectComm(project.id, {
      navigationMode: "peer",
      selection: { kind: "member", memberId: member.memberId },
    });
    mobileNavStackActions.setCommDetailOpen(true);
  };

  const handleOpenMemberProfile = (member: ProjectOrgMember) => {
    if (rightDock?.openRightDockPane) {
      rightDock.openRightDockPane({
        kind: "member_profile",
        title: member.displayName,
        payload: { projectId: project.id, memberId: member.memberId },
      });
      return;
    }
    handleOpenMemberChat(member);
  };

  if (activeSubPage) {
    const entry = GOVERNANCE_ENTRIES.find((e) => e.id === activeSubPage);
    return (
      <div
        data-testid="mobile-team-governance-detail"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
      >
        <header
          data-testid="mobile-team-governance-header"
          data-mobile-pushed-header="true"
          className="gs-mob-pushed-head"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              data-testid="mobile-team-governance-back"
              aria-label="返回团队"
              onClick={closeGovernancePage}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 border-0 bg-transparent px-1 text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="arrow-left" size="sm" strokeWidth={1.8} />
              <span>团队</span>
            </button>
            <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground)]">
              ·
            </span>
            <h1 className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              {entry?.label ?? "项目治理"}
            </h1>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]">
          {activeSubPage === "org_graph" ? (
            <OrgGraphPanel
              projectId={project.id}
              canManageOrg={canManageOrg}
              onChanged={() => {
                studio?.bumpOrgMembersVersion?.(project.id);
                void loadTeam();
              }}
            />
          ) : activeSubPage === "proposals" ? (
            <OrgMemberProposalsCard
              projectId={project.id}
              members={members}
              canManageOrg={canManageOrg}
              onDecided={() => {
                studio?.bumpOrgMembersVersion?.(project.id);
                void loadTeam();
              }}
            />
          ) : activeSubPage === "costs" ? (
            <div className="flex flex-col gap-4">
              <ProjectTurnsCostTrendPanel projectId={project.id} />
              <OrgCostAndGuardrailsPanel projectId={project.id} members={members} />
            </div>
          ) : activeSubPage === "automations" ? (
            <OrgAutomationsPanel projectId={project.id} members={members} />
          ) : activeSubPage === "channels" ? (
            <OrgExternalChannelsPanel projectId={project.id} />
          ) : (
            <div className="flex flex-col gap-4">
              <section className="gs-mob-elevated-card p-4 space-y-3">
                <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  协作模式
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "solo" as const, label: "单人起步" },
                      { id: "team" as const, label: "团队协作" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        if (orgSettings.orgMode === mode.id) return;
                        void api
                          .updateProjectOrgSettings(project.id, { orgMode: mode.id })
                          .then(() => loadTeam());
                      }}
                      className={`min-h-[44px] rounded-[10px] border-0 px-3 text-[13px] font-medium ${
                        orgSettings.orgMode === mode.id
                          ? "bg-[var(--primary,var(--gs-accent))] text-[var(--primary-foreground,var(--gs-accent-fg))]"
                          : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-strong))]"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="overflow-hidden gs-mob-elevated-card">
                <ProjectStructureStandardizationPanel
                  projectId={project.id}
                  projectName={project.name}
                  audit={structureAudit}
                  loading={loadingStructure}
                  onRefresh={async () => {
                    if (typeof api.getProjectStandardization !== "function") return;
                    setLoadingStructure(true);
                    try {
                      const res = await api.getProjectStandardization(project.id);
                      setStructureAudit(res.audit);
                    } finally {
                      setLoadingStructure(false);
                    }
                  }}
                  onApplied={async (nextAudit) => {
                    setStructureAudit(nextAudit);
                    bumpDocsDataVersion(project.id);
                  }}
                  embedded
                  closeLabel={null}
                />
              </section>

              {canManageOrg ||
              studio?.can?.("project_manage") ||
              studio?.can?.("governance_manage") ? (
                <section className="flex items-center justify-between gap-3 gs-mob-elevated-card p-4">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[var(--destructive,var(--gs-danger))]">
                      删除项目
                    </div>
                    <div className="text-[12px] text-[var(--muted-foreground)]">
                      永久移除项目记录与任务看板
                    </div>
                  </div>
                  <Button
                    variant="danger"
                    dangerSolid
                    size="sm"
                    className="min-h-[44px]"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    删除
                  </Button>
                </section>
              ) : null}

              <DeleteProjectConfirmDialog
                open={deleteDialogOpen}
                project={project}
                navigateToGlobalOnDelete={true}
                onCancel={() => setDeleteDialogOpen(false)}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="mobile-workbench-team-tab"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain bg-[var(--page-canvas,var(--gs-bg))] px-3 py-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]"
    >
      <div
        data-testid="project-team-panel"
        className="flex min-w-0 flex-col gap-4"
      >
      {/* Top-mounted v0.9.0 runtime policy summary card + ProjectRuntimePolicySection */}
      <section
        data-testid="mobile-team-runtime-policy"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-3 gs-mob-elevated-card p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              运行与省流策略
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              今日 ${spendUsd.toFixed(2)}
            </span>
          </div>

          {/* 3-tier policy switch */}
          <div
            data-testid="mobile-runtime-tier-switch"
            className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-[3px]"
          >
            {RUNTIME_TIER_OPTIONS.map((opt) => {
              const active = tokenEconomyMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`mobile-runtime-tier-${opt.id}`}
                  data-active={active ? "true" : "false"}
                  aria-pressed={active}
                  disabled={savingTier}
                  onClick={() => void handleSelectTier(opt.id)}
                  className={`min-h-[42px] rounded-[8px] border-0 px-2 text-[12px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--surface-raised,var(--gs-surface-elevated))] text-[var(--foreground,var(--gs-text-strong))] font-semibold shadow-[var(--surface-shadow)]"
                      : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Resident warm session toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={warmSessionPreferred}
            data-testid="mobile-runtime-warm-session-toggle"
            disabled={savingTier}
            onClick={handleToggleWarmSession}
            className="flex min-h-[44px] w-full items-center justify-between gap-3 border-0 border-t border-[var(--border,var(--gs-border))] bg-transparent px-0 pt-2.5 text-left"
          >
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                常驻热会话复用
              </div>
              <div className="text-[11px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                热会话池 {activePolicy.warmSessionPoolMaxEntries} 槽 ·{" "}
                {Math.round(activePolicy.warmSessionMaxIdleMs / 60_000)}m 宽限
              </div>
            </div>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full transition-colors ${
                warmSessionPreferred
                  ? "bg-[var(--success,var(--gs-success))]"
                  : "bg-[var(--muted-fill,var(--gs-surface-subtle))] gs-ring-hairline"
              }`}
            >
              <span
                className={`inline-block h-[20px] w-[20px] rounded-full bg-[var(--surface,var(--gs-surface))] gs-ring-hairline transition-transform ${
                  warmSessionPreferred ? "translate-x-[23px]" : "translate-x-[3px]"
                }`}
              />
            </span>
          </button>

          {/* Coordination / Execution budget split bar */}
          <div
            data-testid="mobile-runtime-budget-split"
            className="flex flex-col gap-1.5 border-t border-[var(--border,var(--gs-border))] pt-2.5"
          >
            <div className="flex items-center justify-between text-[11px] leading-4 tabular-nums">
              <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">
                协调 {formatCompactTokens(coordTokens)} ({coordPct}%)
              </span>
              <span className="text-[var(--foreground,var(--gs-text-strong))]">
                执行 {formatCompactTokens(execTokens)} ({execPct}%)
              </span>
            </div>
            <div className="gs-mob-budget-bar" aria-label="协调与执行 Token 占比">
              <div
                className="gs-mob-budget-seg-coord"
                style={{ width: `${coordPct}%` }}
              />
              <div
                className="gs-mob-budget-seg-exec"
                style={{ width: `${execPct}%` }}
              />
            </div>
          </div>
          <div
            data-testid="mobile-team-workspace-policy-summary"
            className="flex items-center justify-between gap-2 border-t border-[var(--border,var(--gs-border))] pt-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <span className="truncate">
              工作区：{formatWorkspaceModeLabel(workspacePolicy.defaultMode, true)} ·{" "}
              {formatWorkspaceLfsModeLabel(workspacePolicy.gitLfs.mode, true)}
            </span>
          </div>
          <button
            type="button"
            data-testid="mobile-team-advanced-policy-toggle"
            aria-expanded={advancedPolicyOpen}
            onClick={() => setAdvancedPolicyOpen((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 border-0 border-t border-[var(--border,var(--gs-border))] bg-transparent px-0 pt-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <span>高级调度策略</span>
            <StudioIcon
              name="chevron-down"
              size="xs"
              className={advancedPolicyOpen ? "rotate-180 transition-transform" : "transition-transform"}
            />
          </button>
        </div>

        {/* Full v0.9.0 ProjectRuntimePolicySection mounted inside collapsible disclosure */}
        {advancedPolicyOpen ? (
          <div className="gs-mob-team-policy-wrap">
            <ProjectRuntimePolicySection
              key={policySyncKey}
              projectId={project.id}
              hideTokenEconomyRow={true}
              onNotice={() => void loadRuntimeAndCosts()}
            />
          </div>
        ) : null}
      </section>

      {/* Team members roster */}
      <section
        data-testid="mobile-team-members-section"
        className="flex flex-col gap-2"
      >
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))] tabular-nums">
            成员名录 ({members.length})
          </h3>
          <button
            type="button"
            data-testid="mobile-team-add-member-btn"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[8px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="plus" size="xs" />
            <span>添加成员</span>
          </button>
        </div>

        <div className="divide-y divide-[var(--border,var(--gs-border))] overflow-hidden gs-mob-elevated-card">
          {members.length === 0 ? (
            <div className="px-4 py-6 text-center text-[13px] text-[var(--muted-foreground)]">
              暂无成员记录
            </div>
          ) : (
            members.map((member) => {
              const runningAgents = runningJobsByMemberName.get(member.displayName) ?? 0;
              return (
                <div
                  key={member.memberId}
                  data-testid={`mobile-team-member-${member.memberId}`}
                  className="flex min-h-[60px] items-center gap-2 px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenMemberProfile(member)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left"
                  >
                    <MemberAvatar
                      size="lg"
                      kind={member.kind}
                      avatar={member.avatar}
                      displayName={member.displayName}
                      status={runningAgents > 0 ? "running" : null}
                      className="rounded-full shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                          {member.displayName}
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {formatOrgRoleLabel(member.orgRole)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                        {member.title ? (
                          <span className="truncate">{member.title}</span>
                        ) : null}
                        {runningAgents > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[var(--success,var(--gs-success))]">
                            <StatusDot tone="success" size={6} />
                            <span>{runningAgents} AI 助手运行中</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    data-testid={`mobile-team-chat-${member.memberId}`}
                    aria-label={`与 ${member.displayName} 对话`}
                    onClick={() => handleOpenMemberChat(member)}
                    className="gs-mob-inbox-check-btn"
                  >
                    <StudioIcon name="message" size="sm" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Project governance sub-pages */}
      <section
        data-testid="mobile-team-governance-list"
        className="flex flex-col gap-2"
      >
        <h3 className="px-1 text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
          项目治理
        </h3>
        <div className="divide-y divide-[var(--border,var(--gs-border))] overflow-hidden gs-mob-elevated-card">
          {GOVERNANCE_ENTRIES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-testid={`mobile-team-gov-${entry.id}`}
              onClick={() => openGovernancePage(entry.id)}
              className="flex min-h-[52px] w-full items-center justify-between gap-3 border-0 bg-transparent px-3.5 py-2 text-left text-[14px] font-medium text-[var(--foreground,var(--gs-text-strong))] active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <StudioIcon name={entry.icon} size="sm" tone="muted" className="shrink-0" />
                <span className="truncate">{entry.label}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {entry.id === "proposals" && pendingProposalsCount > 0 ? (
                  <span className="gs-mob-proj-needs-pill tabular-nums">
                    {pendingProposalsCount}
                  </span>
                ) : null}
                <StudioIcon name="chevron-right" size="sm" tone="muted" />
              </span>
            </button>
          ))}
        </div>
      </section>

      <AddMemberModal
        open={addModalOpen}
        projectId={project.id}
        projectName={project.name}
        existingMembers={members}
        onClose={() => setAddModalOpen(false)}
        onAdded={() => {
          studio?.bumpOrgMembersVersion?.(project.id);
          void loadTeam();
        }}
      />
      </div>
    </div>
  );
}
