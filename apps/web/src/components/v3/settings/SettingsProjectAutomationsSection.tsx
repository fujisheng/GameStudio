import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import type { Project, ProjectOrgMember, User, UserPermission } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { SettingsSection as SettingsSectionId } from "../../../lib/settings-catalog";
import {
  readAutomationProjectId,
  writeAutomationProjectId,
} from "../../../lib/v3/workspace-state";
import { SettingsRow, SettingsSection } from "../../settings/SettingsControls";
import { DeleteProjectConfirmDialog } from "../projects/DeleteProjectConfirmDialog";
import { StudioIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { StudioSelect } from "../../ui/StudioSelect";

export const PROJECT_SETTINGS_SECTION = "dispatch" as const;
export const PROJECT_SETTINGS_ANCHOR_ID = "settings-org-automations-section" as const;

/**
 * 统一跳转到指定项目的项目级设置（持久化作用项目并定位至「调度与自动化」项目配置锚点）。
 */
export function openProjectScopedSettings(
  projectId: string,
  openSettings: (section?: SettingsSectionId, anchorId?: string | null) => void,
): void {
  writeAutomationProjectId(projectId);
  openSettings(PROJECT_SETTINGS_SECTION, PROJECT_SETTINGS_ANCHOR_ID);
}

const OrgAutomationsPanel = lazy(() =>
  import("../../team/OrgAutomationsPanel").then((m) => ({
    default: m.OrgAutomationsPanel,
  })),
);

const OrgCostAndGuardrailsPanel = lazy(() =>
  import("../../team/OrgCostAndGuardrailsPanel").then((m) => ({
    default: m.OrgCostAndGuardrailsPanel,
  })),
);

/**
 * Filter non-archived projects visible to the current user for G-23 project-scoped
 * automation & cost guardrail management inside StudioSettingsView.
 */
export function filterAccessibleAutomationProjects(
  projects: ReadonlyArray<Project>,
  user: User | null | undefined,
  can?: (permission: UserPermission, projectId?: string) => boolean,
): Project[] {
  const activeProjects = projects.filter((p) => p.status !== "archived");
  if (!user) {
    return can ? activeProjects.filter((p) => can("view", p.id)) : activeProjects;
  }
  if (user.isActive === false) {
    return [];
  }
  const hasAllProjects =
    user.role === "admin" || (user.allProjects ?? user.role === "producer");

  return activeProjects.filter((p) => {
    if (!hasAllProjects) {
      const entry = (user.projectAccess ?? []).find((a) => a.projectId === p.id);
      if (!entry) return false;
      if (
        entry.permissionsOverride &&
        entry.permissionsOverride.length > 0 &&
        !entry.permissionsOverride.includes("view")
      ) {
        return false;
      }
    }
    if (can && !can("view", p.id)) {
      return false;
    }
    return true;
  });
}

export interface SettingsProjectAutomationsSectionProps {
  active: boolean;
  highlighted?: boolean;
}

export function SettingsProjectAutomationsSection({
  active,
  highlighted = false,
}: SettingsProjectAutomationsSectionProps) {
  const { projects, selectedProjectId, user, can, openProjectView } = useStudio();
  const v3 = useOptionalWorkspaceV3();

  const nonArchivedProjects = useMemo(
    () => (projects ?? []).filter((p) => p.status !== "archived"),
    [projects],
  );
  const accessibleProjects = useMemo(
    () => filterAccessibleAutomationProjects(projects ?? [], user, can),
    [can, projects, user],
  );

  const [selectedAutomationProjectId, setSelectedAutomationProjectId] = useState<string>(() => {
    const persisted = readAutomationProjectId();
    if (persisted) return persisted;
    return selectedProjectId && selectedProjectId !== "all" ? selectedProjectId : "";
  });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    if (!active && !highlighted) return;
    const persisted = readAutomationProjectId();
    if (persisted && persisted !== selectedAutomationProjectId) {
      setSelectedAutomationProjectId(persisted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, highlighted]);

  const effectiveProject = useMemo(() => {
    if (accessibleProjects.length === 0) return null;
    return (
      accessibleProjects.find((p) => p.id === selectedAutomationProjectId) ??
      accessibleProjects.find((p) => p.id === selectedProjectId) ??
      accessibleProjects[0] ??
      null
    );
  }, [accessibleProjects, selectedAutomationProjectId, selectedProjectId]);
  const effectiveProjectId = effectiveProject?.id ?? "";

  const handleProjectChange = useCallback((nextId: string) => {
    setSelectedAutomationProjectId(nextId);
    writeAutomationProjectId(nextId);
  }, []);

  const handleOpenInProjectConfig = useCallback(() => {
    if (!effectiveProject) return;
    if (v3?.setTeamSubView && v3?.setActiveDomain) {
      v3.setTeamSubView("project_settings");
      v3.setActiveDomain("team", { projectId: effectiveProject.id });
    }
    openProjectView(effectiveProject.id, "team", { navigationMode: "peer" });
  }, [effectiveProject, openProjectView, v3]);

  const [membersState, setMembersState] = useState<{
    projectId: string;
    members: ProjectOrgMember[];
    loading: boolean;
    error: string | null;
  }>({
    projectId: "",
    members: [],
    loading: false,
    error: null,
  });
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    if (!active || !effectiveProjectId) {
      return;
    }
    if (typeof api.listProjectOrgMembers !== "function") {
      setMembersState({
        projectId: effectiveProjectId,
        members: [],
        loading: false,
        error: null,
      });
      return;
    }
    let cancelled = false;
    setMembersState({
      projectId: effectiveProjectId,
      members: [],
      loading: true,
      error: null,
    });
    void api
      .listProjectOrgMembers(effectiveProjectId)
      .then((res) => {
        if (!cancelled) {
          setMembersState({
            projectId: effectiveProjectId,
            members: Array.isArray(res?.members) ? res.members : [],
            loading: false,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMembersState({
            projectId: effectiveProjectId,
            members: [],
            loading: false,
            error: err instanceof Error ? err.message : "加载项目成员失败",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, effectiveProjectId, reloadSeq]);

  const activeMembers =
    membersState.projectId === effectiveProjectId ? membersState.members : [];
  const membersError =
    membersState.projectId === effectiveProjectId ? membersState.error : null;

  return (
    <SettingsSection
      id="settings-org-automations-section"
      testId="settings-org-automations-card"
      title="项目级自动化与成本护栏 · 选择项目"
      bare
      highlighted={highlighted}
      right={
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="settings-org-automations-collapse-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
          >
            <StudioIcon
              name={expanded ? "chevron-down" : "chevron-right"}
              size="xs"
            />
            <span>{expanded ? "收起" : "展开"}</span>
          </button>
          {effectiveProject ? (
            <Button
              variant="ghost"
              size="sm"
              trailingIcon="arrow-up-right"
              testId="settings-jump-project-config"
              onClick={handleOpenInProjectConfig}
              className="max-w-full"
            >
              前往「{effectiveProject.name}」团队 → 项目配置
            </Button>
          ) : null}
        </div>
      }
    >
      {!expanded ? (
        <div className="gs-settings-list gs-squircle px-4 py-2.5 text-[12px] gs-text-muted">
          项目级自动化、成本护栏与危险区已折叠（按单个项目生效，点击右上「展开」管理）。
        </div>
      ) : (
      <>
      <p
        data-testid="settings-org-automations-scope-note"
        className="px-0.5 text-[11px] leading-snug gs-text-muted"
      >
        设置中心管理跨项目全局默认调度策略；以下项目级自动化与成本护栏按所选单个项目生效，建议优先在项目的「团队 → 项目配置」内就地管理，避免跨处重复配置。
      </p>

      {nonArchivedProjects.length === 0 ? (
        <div
          data-testid="settings-org-automations-empty"
          className="gs-settings-list gs-squircle px-4 py-6 text-center text-xs gs-text-muted"
        >
          暂无可用项目。项目级自动化与成本护栏按单个项目生效，创建项目后可在此选择管理。
        </div>
      ) : accessibleProjects.length === 0 ? (
        <div
          data-testid="settings-org-automations-no-permission"
          className="gs-settings-list gs-squircle px-4 py-6 text-center text-xs gs-text-muted"
        >
          当前账户没有可访问项目的查看权限，无法管理项目级自动化与成本护栏。请联系管理员分配项目访问权限。
        </div>
      ) : (
        <div className="space-y-3">
          <div className="gs-settings-list gs-squircle">
            <SettingsRow
              testId="settings-row-automation-project"
              label="作用项目"
              hint="仅列出当前账号可访问的非归档项目；切换后自动记住上次选择"
            >
              <StudioSelect
                ariaLabel="自动化作用项目"
                testId="settings-automation-project-select"
                value={effectiveProjectId}
                onChange={handleProjectChange}
                options={accessibleProjects.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
                className="w-full sm:w-[220px] max-w-full min-w-0"
              />
            </SettingsRow>
          </div>

          {membersError ? (
            <div
              data-testid="settings-org-automations-error"
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] gs-ring-hairline bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-xs text-[var(--destructive,var(--gs-danger))]"
            >
              <span className="min-w-0 flex-1 break-words">
                加载项目成员失败：{membersError}
              </span>
              <Button
                variant="ghost"
                size="sm"
                testId="settings-org-automations-retry"
                onClick={() => setReloadSeq((n) => n + 1)}
              >
                重试
              </Button>
            </div>
          ) : null}

          {effectiveProjectId ? (
            <div
              key={effectiveProjectId}
              data-testid="settings-org-automations-panels"
              className="gs-v3-settings-embed space-y-3"
            >
              <Suspense
                fallback={
                  <div className="gs-settings-list gs-squircle p-4">
                    <Skeleton variant="rect" height={72} />
                  </div>
                }
              >
                <OrgAutomationsPanel
                  projectId={effectiveProjectId}
                  projectName={effectiveProject?.name}
                  members={activeMembers}
                />
                <OrgCostAndGuardrailsPanel
                  projectId={effectiveProjectId}
                  projectName={effectiveProject?.name}
                  members={activeMembers}
                />
              </Suspense>
            </div>
          ) : null}

          {effectiveProject && (can("project_manage") || can("governance_manage")) ? (
            <div
              data-testid="settings-project-danger-zone"
              className="gs-settings-list gs-squircle"
            >
              <SettingsRow
                testId="settings-row-delete-project"
                label="删除所选项目"
                hint={`永久移除「${effectiveProject.name}」的项目记录、任务看板与关联会话，操作不可撤销`}
              >
                <Button
                  variant="danger"
                  size="md"
                  leadingIcon="trash"
                  testId="settings-project-delete-btn"
                  onClick={() => setDeleteDialogOpen(true)}
                >
                  删除项目…
                </Button>
              </SettingsRow>
            </div>
          ) : null}

          <DeleteProjectConfirmDialog
            open={deleteDialogOpen}
            project={effectiveProject}
            navigateToGlobalOnDelete={false}
            onCancel={() => setDeleteDialogOpen(false)}
            onDeleted={() => {
              writeAutomationProjectId("");
              setSelectedAutomationProjectId("");
            }}
          />
        </div>
      )}
      </>
      )}
    </SettingsSection>
  );
}
