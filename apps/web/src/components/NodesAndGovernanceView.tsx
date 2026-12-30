import { useCallback, useEffect, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { EmptyState } from "./ui/EmptyState";
import { IconActionButton } from "./ui/IconActionButton";
import { QuietTabs } from "./ui/QuietTabs";
import { StatusDot } from "./ui/StatusDot";
import { InlineMenu, PageHeader } from "./v3/pages/PageHeader";
import "../styles/v3/settings-global-v2.css";
import type {
  MemberKind,
  Project,
  ProjectEngineType,
  ProjectWorkspaceMode,
  RepoKind,
  RoleDepartment,
  RoleProfile,
  RoleTier,
  RunnerProjectBinding,
  Skill,
  SkillScope,
} from "@gamestudio/protocol";
import { api, type ProjectMemberWithProfile } from "../lib/api";
import {
  ENGINE_TYPE_LABELS,
  PROJECT_STATUS_LABELS,
  RUNNER_STATUS_LABELS,
  formatTimeShort,
} from "../lib/format";
import { useStudio, type GovernanceSection } from "../lib/store";
import { StudioSelect } from "./ui/StudioSelect";

export function NodesAndGovernanceView() {
  const {
    governanceSection,
    setGovernanceSection,
    runners,
    locks,
    runnerTokens,
    projects,
    skills,
    roles,
    members,
    refreshNodesAndLocks,
    refreshAll,
    refreshCatalog,
    setActiveTab,
  } = useStudio();

  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // --- Runners & Tokens & Locks ---
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [tokenName, setTokenName] = useState("");
  const [createdToken, setCreatedToken] = useState<{
    name: string;
    plainToken: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  // --- Projects ---
  const [projSlug, setProjSlug] = useState("");
  const [projName, setProjName] = useState("");
  const [projEngine, setProjEngine] = useState<ProjectEngineType>("unity");
  const [projPriority, setProjPriority] = useState(80);
  const [projWsMode, setProjWsMode] =
    useState<ProjectWorkspaceMode>("shared_locked");
  const [projDesc, setProjDesc] = useState("");

  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(
    null,
  );
  const [bindingsByProject, setBindingsByProject] = useState<
    Record<string, RunnerProjectBinding[]>
  >({});
  const [membersByProject, setMembersByProject] = useState<
    Record<string, ProjectMemberWithProfile[]>
  >({});
  const [bindRunnerId, setBindRunnerId] = useState("");
  const [bindLocalPath, setBindLocalPath] = useState("");
  const [bindRepoKind, setBindRepoKind] = useState<RepoKind>("git");
  const [bindLocksRaw, setBindLocksRaw] = useState("unity-editor, git-sync");
  const [assignMemberId, setAssignMemberId] = useState("");
  const [pendingDeleteProjectId, setPendingDeleteProjectId] = useState<string | null>(
    null,
  );
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(
    null,
  );

  // --- Skills ---
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillSlug, setSkillSlug] = useState("");
  const [skillName, setSkillName] = useState("");
  const [skillScope, setSkillScope] = useState<SkillScope>("studio");
  const [skillProjectId, setSkillProjectId] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillContentMd, setSkillContentMd] = useState("");
  const [skillToolsRaw, setSkillToolsRaw] = useState("");
  const [skillLocksRaw, setSkillLocksRaw] = useState("");

  // --- Roles & Members ---
  const [memberKind, setMemberKind] = useState<MemberKind>("agent");
  const [memberDisplayName, setMemberDisplayName] = useState("");
  const [memberRoleId, setMemberRoleId] = useState("");
  const [memberRunnerId, setMemberRunnerId] = useState("");
  const [memberAgentOverride, setMemberAgentOverride] = useState("");

  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleSlug, setRoleSlug] = useState("");
  const [roleName, setRoleName] = useState("");
  const [roleDept, setRoleDept] = useState<RoleDepartment>("engineering");
  const [roleTier, setRoleTier] = useState<RoleTier>("specialist");
  const [roleAgentId, setRoleAgentId] = useState("codex");
  const [rolePrompt, setRolePrompt] = useState("");

  useEffect(() => {
    if (!memberRoleId && roles[0]) {
      setMemberRoleId(roles[0].id);
    }
  }, [memberRoleId, roles]);

  useEffect(() => {
    if (!bindRunnerId && runners[0]) {
      setBindRunnerId(runners[0].id);
    }
  }, [bindRunnerId, runners]);

  useEffect(() => {
    if (!assignMemberId && members[0]) {
      setAssignMemberId(members[0].id);
    }
  }, [assignMemberId, members]);

  const loadProjectDetails = useCallback(async (projectId: string) => {
    const [bRes, mRes] = await Promise.all([
      api.listBindings(projectId),
      api.listProjectMembers(projectId),
    ]);
    setBindingsByProject((prev) => ({ ...prev, [projectId]: bRes.bindings }));
    setMembersByProject((prev) => ({ ...prev, [projectId]: mRes.members }));
  }, []);

  const toggleExpandProject = async (projectId: string) => {
    if (expandedProjectId === projectId) {
      setExpandedProjectId(null);
      return;
    }
    setExpandedProjectId(projectId);
    await loadProjectDetails(projectId).catch(() => undefined);
  };

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!tokenName.trim()) {
      return;
    }
    setErrorMsg(null);
    setBanner(null);
    try {
      const created = await api.createRunnerToken(tokenName.trim());
      setCreatedToken({ name: created.name, plainToken: created.plainToken });
      setTokenName("");
      setCopiedCmd(false);
      setTokenModalOpen(false);
      await refreshNodesAndLocks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "生成令牌失败");
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setErrorMsg(null);
    try {
      await api.revokeRunnerToken(tokenId);
      setBanner("已吊销 Runner 配对令牌并断开关联连接");
      await refreshNodesAndLocks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "吊销令牌失败");
    }
  };

  const handleForceReleaseLock = async (lockKey: string) => {
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.forceReleaseLock({
        lockKey,
        reason: "控制台人工强释锁",
      });
      setBanner(`已强制释放锁 ${lockKey}`);
      await refreshNodesAndLocks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "强制释放锁失败");
    }
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!projSlug.trim() || !projName.trim()) {
      return;
    }
    setErrorMsg(null);
    try {
      await api.createProject({
        slug: projSlug.trim(),
        name: projName.trim(),
        description: projDesc.trim(),
        engineType: projEngine,
        priority: Number(projPriority) || 50,
        defaultWorkspaceMode: projWsMode,
      });
      setProjSlug("");
      setProjName("");
      setProjDesc("");
      setProjectModalOpen(false);
      setBanner("项目创建成功");
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "创建项目失败");
    }
  };

  const handleToggleProjectStatus = async (
    projectId: string,
    currentStatus: string,
  ) => {
    const nextStatus = currentStatus === "paused" ? "active" : "paused";
    setErrorMsg(null);
    try {
      await api.setProjectStatus(projectId, nextStatus);
      setBanner(
        nextStatus === "paused" ? "项目调度已暂停" : "项目已恢复活跃调度",
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "更新项目状态失败");
    }
  };

  const handleDeleteProject = async (project: Project) => {
    setErrorMsg(null);
    setBanner(null);
    setDeletingProjectId(project.id);
    try {
      const res = await api.deleteProject(project.id);
      setPendingDeleteProjectId(null);
      if (expandedProjectId === project.id) {
        setExpandedProjectId(null);
      }
      setBanner(
        `已从工作台移除项目「${project.name}」（本地源码未删除，已生成可恢复备份：${res.backupPath}）`,
      );
      await refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "移除项目失败");
    } finally {
      setDeletingProjectId(null);
    }
  };

  const handleUpsertBinding = async (e: FormEvent, projectId: string) => {
    e.preventDefault();
    if (!bindRunnerId || !bindLocalPath.trim()) {
      return;
    }
    setErrorMsg(null);
    try {
      await api.upsertBinding(projectId, {
        runnerId: bindRunnerId,
        localPath: bindLocalPath.trim(),
        repoKind: bindRepoKind,
        projectLocks: bindLocksRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        isPrimary: true,
        enabled: true,
      });
      setBindLocalPath("");
      await loadProjectDetails(projectId);
      setBanner("Runner 本地目录绑定已保存");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存目录绑定失败");
    }
  };

  const handleAssignProjectMember = async (
    e: FormEvent,
    projectId: string,
  ) => {
    e.preventDefault();
    if (!assignMemberId) {
      return;
    }
    setErrorMsg(null);
    try {
      await api.assignProjectMember(projectId, {
        memberId: assignMemberId,
        enabled: true,
      });
      await loadProjectDetails(projectId);
      setBanner("已将成员加入项目编制");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "分配项目成员失败");
    }
  };

  const resetSkillForm = () => {
    setEditingSkillId(null);
    setSkillSlug("");
    setSkillName("");
    setSkillScope("studio");
    setSkillProjectId("");
    setSkillDesc("");
    setSkillContentMd("");
    setSkillToolsRaw("");
    setSkillLocksRaw("");
  };

  const startEditSkill = (skill: Skill) => {
    setEditingSkillId(skill.id);
    setSkillSlug(skill.slug);
    setSkillName(skill.name);
    setSkillScope(skill.scope);
    setSkillProjectId(skill.projectId ?? "");
    setSkillDesc(skill.description);
    setSkillContentMd(skill.contentMd);
    setSkillToolsRaw(skill.requiredTools.join(", "));
    setSkillLocksRaw(skill.requiredLocks.join(", "));
  };

  const handleSaveSkill = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const requiredTools = skillToolsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const requiredLocks = skillLocksRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (editingSkillId) {
        await api.updateSkill(editingSkillId, {
          slug: skillSlug.trim(),
          name: skillName.trim(),
          description: skillDesc.trim(),
          contentMd: skillContentMd,
          requiredTools,
          requiredLocks,
        });
        setBanner("Skill 已更新并触发在线 Runner 同步");
      } else {
        await api.createSkill({
          slug: skillSlug.trim(),
          name: skillName.trim(),
          scope: skillScope,
          projectId: skillScope === "project" ? skillProjectId || null : null,
          description: skillDesc.trim(),
          contentMd: skillContentMd,
          requiredTools,
          requiredLocks,
        });
        setBanner("Skill 已创建并下发至 Runner");
      }
      resetSkillForm();
      await refreshCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存 Skill 失败");
    }
  };

  const handlePromoteSkill = async (skillId: string) => {
    setErrorMsg(null);
    try {
      await api.promoteSkill(skillId);
      setBanner("已提升为 Studio 全局共享 Skill");
      await refreshCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提升 Skill 失败");
    }
  };

  const handleCreateMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberDisplayName.trim() || !memberRoleId) {
      return;
    }
    setErrorMsg(null);
    try {
      await api.createMember({
        kind: memberKind,
        displayName: memberDisplayName.trim(),
        roleProfileId: memberRoleId,
        preferredRunnerId: memberRunnerId || null,
        agentOverride: memberAgentOverride.trim()
          ? { agentId: memberAgentOverride.trim() }
          : {},
      });
      setMemberDisplayName("");
      setMemberAgentOverride("");
      setBanner("新成员席位已创建");
      await refreshCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "创建成员失败");
    }
  };

  const startEditRole = (role: RoleProfile) => {
    setEditingRoleId(role.id);
    setRoleSlug(role.slug);
    setRoleName(role.name);
    setRoleDept(role.department);
    setRoleTier(role.tier);
    setRoleAgentId(role.defaultAgentId);
    setRolePrompt(role.systemPrompt);
  };

  const resetRoleForm = () => {
    setEditingRoleId(null);
    setRoleSlug("");
    setRoleName("");
    setRoleDept("engineering");
    setRoleTier("specialist");
    setRoleAgentId("codex");
    setRolePrompt("");
  };

  const handleSaveRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!roleSlug.trim() || !roleName.trim() || !roleAgentId.trim()) {
      return;
    }
    setErrorMsg(null);
    try {
      if (editingRoleId) {
        await api.updateRole(editingRoleId, {
          slug: roleSlug.trim(),
          name: roleName.trim(),
          department: roleDept,
          tier: roleTier,
          defaultAgentId: roleAgentId.trim(),
          systemPrompt: rolePrompt,
        });
        setBanner("角色模板已更新");
      } else {
        await api.createRole({
          slug: roleSlug.trim(),
          name: roleName.trim(),
          department: roleDept,
          tier: roleTier,
          defaultAgentId: roleAgentId.trim(),
          systemPrompt: rolePrompt,
        });
        setBanner("新角色模板已创建");
      }
      resetRoleForm();
      await refreshCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存角色模板失败");
    }
  };

  const wsOrigin =
    typeof window !== "undefined"
      ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${
          window.location.host
        }`
      : "ws://127.0.0.1:3900";

  const connectCmd = createdToken
    ? `npx @gamestudio/runner connect --server ${wsOrigin} --token ${createdToken.plainToken} --name ${createdToken.name}`
    : "";

  const copyCommand = async () => {
    if (!connectCmd) return;
    try {
      await navigator.clipboard.writeText(connectCmd);
      setCopiedCmd(true);
    } catch {
      setCopiedCmd(false);
    }
  };

  const activeGovTab: Exclude<GovernanceSection, "skills" | "roles"> =
    governanceSection === "projects" ? "projects" : "runners";

  return (
    <div data-testid="nodes-governance-view" className="gs-v3-page-shell">
      <PageHeader
        title="节点与治理"
        tabs={
          <QuietTabs<"runners" | "projects">
            variant="underline"
            height="header"
            ariaLabel="治理分区"
            value={activeGovTab}
            onChange={(next) => setGovernanceSection(next)}
            items={[
              { value: "runners", label: "执行节点", count: runners.length || undefined },
              { value: "projects", label: "项目与配额", count: projects.length || undefined },
            ]}
          />
        }
        actions={
          <div className="flex items-center gap-1">
            <InlineMenu
              align="end"
              trigger={(tp) => (
                <IconActionButton
                  {...tp}
                  icon="more-horizontal"
                  label="更多治理入口"
                  testId="nodes-more-menu-trigger"
                />
              )}
              items={[
                {
                  id: "open-capabilities",
                  label: "通用能力库",
                  icon: "blocks",
                  onSelect: () => setActiveTab("capabilities", { navigationMode: "drill" }),
                },
                {
                  id: "open-templates",
                  label: "角色模板库",
                  icon: "users",
                  onSelect: () => setActiveTab("member_templates", { navigationMode: "drill" }),
                },
              ]}
            />
            {activeGovTab === "runners" ? (
              <Button
                variant="primary"
                size="md"
                leadingIcon="plus"
                testId="nodes-open-token-modal-btn"
                onClick={() => setTokenModalOpen(true)}
              >
                配对令牌
              </Button>
            ) : (
              <Button
                variant="primary"
                size="md"
                leadingIcon="plus"
                testId="nodes-open-project-modal-btn"
                onClick={() => setProjectModalOpen(true)}
              >
                新建项目
              </Button>
            )}
          </div>
        }
      />
      <div className="gs-v3-page-scroll gs-p5-container p-4 sm:p-6">
        <div className="mx-auto w-full max-w-[1120px] space-y-5">

      {banner && (
        <div className="gs-callout gs-callout-success rounded-xl px-3 py-2 text-xs gs-status-text-success">
          {banner}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs gs-status-text-danger"
        >
          {errorMsg}
        </div>
      )}

      {activeGovTab === "runners" && (
        <div className="space-y-4">
          {/* Pairing Token Creator Modal */}
          <Dialog
            open={tokenModalOpen}
            onClose={() => setTokenModalOpen(false)}
            title="生成 Runner 配对令牌"
            size="sm"
            footer={
              <>
                <Button variant="ghost" size="lg" onClick={() => setTokenModalOpen(false)}>
                  取消
                </Button>
                <Button type="submit" form="nodes-create-token-form" variant="primary" size="lg" leadingIcon="plus">
                  生成令牌
                </Button>
              </>
            }
          >
            <form
              id="nodes-create-token-form"
              onSubmit={handleCreateToken}
              className="space-y-3 text-xs"
            >
              <input
                type="text"
                aria-label="Runner 令牌名称"
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="例如：MacBook-M3 或 Win-BuildNode"
                className="gs-input w-full rounded-[7px] px-3 py-2 text-xs text-[var(--foreground,var(--gs-text))]"
              />
            </form>
          </Dialog>

          {/* Pairing Tokens List */}
          <section className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StudioIcon name="key" size="sm" className="text-[var(--muted-foreground,var(--gs-accent))]" />
                <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
                  Runner 配对令牌
                </h3>
                <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {runnerTokens.length}
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setTokenModalOpen(true)}>
                生成令牌
              </Button>
            </div>

            {createdToken && (
              <div
                data-testid="created-runner-token"
                className="rounded-[10px] bg-[var(--muted-fill,var(--gs-accent-soft))] p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground,var(--gs-accent))]">
                    令牌已签发（仅此一次完整展示）：{createdToken.name}
                  </span>
                  <code className="max-w-full break-all rounded-[4px] bg-[var(--surface,var(--gs-surface-subtle))] px-2 py-0.5 font-mono text-[var(--foreground,var(--gs-accent))]">
                    {createdToken.plainToken}
                  </code>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] p-2">
                  <code className="flex-1 font-mono text-[11px] text-[var(--foreground,var(--gs-text))] break-all">
                    {connectCmd}
                  </code>
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={copiedCmd ? "check" : "copy"}
                    onClick={() => void copyCommand()}
                  >
                    {copiedCmd ? "已复制" : "复制接入命令"}
                  </Button>
                </div>
              </div>
            )}

            {runnerTokens.length === 0 && !createdToken ? (
              <p className="py-2 text-[12px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                暂无已签发的配对令牌，点击「生成令牌」即可创建一次性接入命令。
              </p>
            ) : runnerTokens.length > 0 && (
              <div className="divide-y divide-[var(--border,var(--gs-hairline))] pt-1">
                {runnerTokens.map((tok) => (
                  <div
                    key={tok.id}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                        {tok.name}
                      </span>
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {tok.runnerId
                          ? `已绑定 Runner ${tok.runnerId.slice(0, 8)}`
                          : "未配对"}
                      </span>
                      {tok.revokedAt && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--destructive,var(--gs-danger))]">
                          <StatusDot tone="danger" size={5} />
                          <span>已吊销</span>
                        </span>
                      )}
                    </div>
                    {!tok.revokedAt && (
                      <InlineMenu
                        align="end"
                        trigger={
                          (tp) => (
                            <IconActionButton
                              {...tp}
                              icon="more-horizontal"
                              label={`管理令牌 ${tok.name}`}
                            />
                          )
                        }
                        items={[
                          {
                            id: "revoke",
                            label: "吊销令牌",
                            icon: "trash",
                            tone: "danger",
                            onSelect: () => void handleRevokeToken(tok.id),
                          },
                        ]}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Runners */}
          <section className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <StudioIcon name="server" size="sm" className="text-[var(--muted-foreground,var(--gs-text-muted))]" />
              <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
                在线与历史 Runner 节点 ({runners.length})
              </h3>
            </div>
            {runners.length === 0 ? (
              <EmptyState
                size="sm"
                icon="server"
                title="暂无 Runner 接入"
                description="签发配对令牌并在算力节点执行接入命令即可上线。"
                primaryAction={{
                  label: "生成令牌",
                  variant: "ghost",
                  icon: "plus",
                  onClick: () => setTokenModalOpen(true),
                }}
                className="py-4"
              />
            ) : (
              <div className="gs-p5-card-grid-2">
                {runners.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-[10px] gs-ring-hairline bg-[var(--page-canvas,var(--gs-surface))] p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                        {r.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                          r.status === "degraded"
                            ? "text-[var(--warning,var(--gs-warning))]"
                            : r.status === "online"
                              ? "text-[var(--foreground,var(--gs-text-secondary))]"
                              : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                        }`}
                      >
                        <StatusDot
                          tone={
                            r.status === "degraded"
                              ? "warning"
                              : r.status === "online"
                                ? "success"
                                : "neutral"
                          }
                          size={5}
                        />
                        <span>{RUNNER_STATUS_LABELS[r.status]}</span>
                      </span>
                    </div>
                    <div className="text-[11px] gs-text-muted">
                      {r.os} · {r.arch} · 并发上限 {r.maxConcurrentRuns} ·
                      最近心跳 {formatTimeShort(r.lastHeartbeatAt)}
                    </div>
                    {(() => {
                      const tags = [...r.installedAgents, ...r.capabilities].filter(Boolean);
                      if (tags.length === 0) return null;
                      return (
                        <div
                          data-testid={`runner-tags-${r.id}`}
                          className="text-[11px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-secondary))] break-words"
                        >
                          {tags.join(" · ")}
                        </div>
                      );
                    })()}
                    {Object.keys(r.resourcePools).length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] gs-text-muted">
                          机器资源槽位占用
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(r.resourcePools).map(
                            ([poolName, cap]) => {
                              const used = (locks?.locks ?? []).filter(
                                (lk) =>
                                  lk.runnerId === r.id &&
                                  lk.resourceName === poolName,
                              ).length;
                              const busy = used >= cap && cap > 0;
                              return (
                                <span
                                  key={poolName}
                                  className={`inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[11px] tabular-nums ${
                                    busy
                                      ? "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--warning,var(--gs-warning))]"
                                      : "bg-[var(--surface,var(--gs-surface))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                                  }`}
                                >
                                  <span>{poolName}</span>
                                  <span className={`font-mono font-semibold ${busy ? "text-[var(--warning,var(--gs-warning))]" : "text-[var(--foreground,var(--gs-text))]"}`}>
                                    {used}/{cap}
                                  </span>
                                </span>
                              );
                            },
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Active Locks & Wait Queue */}
          <section className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <StudioIcon name="lock" size="sm" className="text-[var(--muted-foreground,var(--gs-text-muted))]" />
              <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
                两级资源锁与等待队列 (持有 {(locks?.locks ?? []).length} · 排队{" "}
                {(locks?.waitQueue ?? []).length})
              </h3>
            </div>
            {(locks?.locks ?? []).length === 0 ? (
              <div className="flex items-center gap-2 py-2 text-[12px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                <StatusDot tone="success" size={6} />
                <span>当前无活跃独占锁，所有资源槽位空闲。</span>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border,var(--gs-border-subtle))]">
                {(locks?.locks ?? []).map((lock) => (
                  <div
                    key={lock.id}
                    data-testid={`lock-row-${lock.lockKey}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <StudioIcon name="lock" size="sm" tone="warning" />
                        <span className="font-mono font-semibold text-[var(--foreground,var(--gs-text))] truncate">
                          {lock.lockKey}
                        </span>
                        <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          · {lock.scope}
                        </span>
                      </div>
                      <div className="text-[11px] gs-text-muted">
                        持有 Run: {lock.holderRunId.slice(0, 8)} · Task:{" "}
                        {lock.holderTaskId.slice(0, 8)} · 租约到期{" "}
                        {formatTimeShort(lock.leaseExpiresAt)}
                      </div>
                    </div>
                    <InlineMenu
                      align="end"
                      trigger={(tp) => (
                        <IconActionButton
                          {...tp}
                          icon="more-horizontal"
                          label={`管理锁 ${lock.lockKey}`}
                        />
                      )}
                      items={[
                        {
                          id: "release",
                          label: "强制释放锁",
                          icon: "unlock",
                          tone: "danger",
                          onSelect: () => void handleForceReleaseLock(lock.lockKey),
                        },
                      ]}
                    />
                  </div>
                ))}
              </div>
            )}

            {(locks?.waitQueue ?? []).length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[var(--gs-border)]">
                <h4 className="text-xs font-medium text-[var(--gs-text-secondary)]">
                  锁等待队列
                </h4>
                {(locks?.waitQueue ?? []).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--gs-text-secondary)]"
                  >
                    <span className="font-mono">{item.lockKey}</span>
                    <span>
                      Task {item.taskId.slice(0, 8)} · P{item.projectPriority}{" "}
                      · {item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {governanceSection === "projects" && (
        <div className="space-y-4">
          <Dialog
            open={projectModalOpen}
            onClose={() => setProjectModalOpen(false)}
            title="新建项目"
            size="md"
          >
            <form
              onSubmit={handleCreateProject}
              className="space-y-3 text-xs"
            >
              <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={projSlug}
                onChange={(e) => setProjSlug(e.target.value)}
                placeholder="Slug（如 frost-td）"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <input
                type="text"
                required
                value={projName}
                onChange={(e) => setProjName(e.target.value)}
                placeholder="项目名称（如 FrostTD）"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <StudioSelect
                ariaLabel="项目引擎"
                size="sm"
                value={projEngine}
                onChange={(next) => setProjEngine(next as ProjectEngineType)}
                className="w-full"
                options={(
                  Object.keys(ENGINE_TYPE_LABELS) as ProjectEngineType[]
                ).map((eng) => ({
                  value: eng,
                  label: ENGINE_TYPE_LABELS[eng],
                }))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="number"
                min={1}
                max={100}
                value={projPriority}
                onChange={(e) => setProjPriority(Number(e.target.value))}
                placeholder="优先级 1-100"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <StudioSelect
                ariaLabel="工作区模式"
                size="sm"
                value={projWsMode}
                onChange={(next) =>
                  setProjWsMode(next as ProjectWorkspaceMode)
                }
                className="w-full"
                options={[
                  { value: "shared_locked", label: "共享加锁" },
                  { value: "git_worktree", label: "Git Worktree" },
                ]}
              />
              <input
                type="text"
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                placeholder="项目简介"
                className="gs-input rounded-[7px] px-3 py-1.5 text-[var(--foreground,var(--gs-text))]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="lg" onClick={() => setProjectModalOpen(false)}>
                取消
              </Button>
              <Button type="submit" variant="primary" size="lg">
                创建项目
              </Button>
            </div>
          </form>
          </Dialog>

          <div className="space-y-3">
            {projects.map((p) => {
              const expanded = expandedProjectId === p.id;
              const bindings = bindingsByProject[p.id] ?? [];
              const projMembers = membersByProject[p.id] ?? [];

              return (
                <div
                  key={p.id}
                  className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <StatusDot
                          tone={p.status === "paused" ? "warning" : "success"}
                          size={6}
                        />
                        <span className="text-sm font-semibold text-[var(--foreground,var(--gs-text))]">
                          {p.name}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          P{p.priority}
                        </span>
                        <span aria-hidden="true" className="opacity-45 text-[11px]">·</span>
                        <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                          {ENGINE_TYPE_LABELS[p.engineType]} ·{" "}
                          {PROJECT_STATUS_LABELS[p.status]}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {p.slug} · {p.defaultWorkspaceMode === "shared_locked" ? "共享加锁" : p.defaultWorkspaceMode === "git_worktree" ? "Git Worktree" : p.defaultWorkspaceMode} · 分支{" "}
                        {p.baseBranch}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => void toggleExpandProject(p.id)}
                      >
                        {expanded ? "收起绑定与编制" : "配置目录与成员"}
                      </Button>
                      <InlineMenu
                        align="end"
                        ariaLabel={`管理项目 ${p.name}`}
                        testId={`project-menu-${p.slug}`}
                        trigger={(tp) => (
                          <IconActionButton
                            {...tp}
                            icon="more-horizontal"
                            label={`更多项目操作 ${p.name}`}
                            testId={`project-more-${p.slug}`}
                          />
                        )}
                        items={[
                          {
                            id: "toggle-status",
                            label: p.status === "paused" ? "恢复活跃" : "暂停调度",
                            icon: p.status === "paused" ? "play" : "pause",
                            testId: `project-toggle-status-${p.slug}`,
                            onSelect: () => void handleToggleProjectStatus(p.id, p.status),
                          },
                          {
                            id: "delete",
                            label: "移除项目",
                            icon: "trash",
                            tone: "danger",
                            dividerBefore: true,
                            testId: `project-delete-trigger-${p.slug}`,
                            onSelect: () => setPendingDeleteProjectId(p.id),
                          },
                        ]}
                      />
                    </div>
                  </div>

                  {pendingDeleteProjectId === p.id && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2">
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        仅移除工作台登记并自动备份，不删本地文件
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="danger"
                          size="sm"
                          testId={`project-delete-confirm-${p.slug}`}
                          loading={deletingProjectId === p.id}
                          onClick={() => void handleDeleteProject(p)}
                        >
                          {deletingProjectId === p.id ? "移除中..." : "确认移除"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={deletingProjectId === p.id}
                          onClick={() => setPendingDeleteProjectId(null)}
                        >
                          取消
                        </Button>
                      </div>
                    </div>
                  )}

                  {expanded && (
                    <div className="grid gap-4 pt-3 border-t border-[var(--gs-border)] md:grid-cols-2">
                      <div className="space-y-2">
                        <h4 className="font-semibold text-[var(--gs-text)]">
                          Runner 本地目录绑定 ({bindings.length})
                        </h4>
                        {bindings.map((b) => (
                          <div
                            key={b.id}
                            className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2 text-[11px]"
                          >
                            <div className="min-w-0 font-mono text-[var(--gs-text)] break-all">
                              {b.localPath}
                            </div>
                            <div className="gs-text-muted">
                              Runner {b.runnerId.slice(0, 8)} · {b.repoKind} ·
                              锁 {b.projectLocks.join(", ") || "无"}
                            </div>
                          </div>
                        ))}
                        <form
                          onSubmit={(e) => void handleUpsertBinding(e, p.id)}
                          className="space-y-2 pt-1"
                        >
                          <StudioSelect
                            ariaLabel="选择 Runner"
                            size="sm"
                            value={bindRunnerId}
                            onChange={(next) => setBindRunnerId(next)}
                            className="w-full"
                            options={[
                              { value: "", label: "选择 Runner" },
                              ...runners.map((r) => ({
                                value: r.id,
                                label: `${r.name} (${r.os})`,
                              })),
                            ]}
                          />
                          <input
                            type="text"
                            value={bindLocalPath}
                            onChange={(e) => setBindLocalPath(e.target.value)}
                            placeholder="本机路径，如 D:\\Games\\FrostTD 或 /Volumes/FData/FrostTD"
                            className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[var(--gs-text)]"
                          />
                          <div className="flex gap-2">
                            <StudioSelect
                              ariaLabel="仓库类型"
                              size="sm"
                              value={bindRepoKind}
                              onChange={(next) =>
                                setBindRepoKind(next as RepoKind)
                              }
                              options={[
                                { value: "git", label: "Git 仓库" },
                                { value: "folder", label: "本地目录" },
                              ]}
                            />
                            <input
                              type="text"
                              value={bindLocksRaw}
                              onChange={(e) => setBindLocksRaw(e.target.value)}
                              placeholder="项目锁（逗号分隔）"
                              className="flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[var(--gs-text)]"
                            />
                          </div>
                          <Button type="submit" variant="secondary" size="sm">
                            保存路径绑定
                          </Button>
                        </form>
                      </div>

                      <div className="space-y-2">
                        <h4 className="font-semibold text-[var(--gs-text)]">
                          项目成员编制 ({projMembers.length})
                        </h4>
                        {projMembers.map((pm) => (
                          <div
                            key={pm.id}
                            className="flex items-center justify-between rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="text-[var(--gs-text)]">
                              {pm.member.displayName} ({pm.member.kind})
                            </span>
                            <span
                              className={
                                pm.enabled
                                  ? "gs-text-muted"
                                  : "gs-status-text-warning"
                              }
                            >
                              {pm.enabled ? "已启用" : "已禁用"}
                            </span>
                          </div>
                        ))}
                        <form
                          onSubmit={(e) =>
                            void handleAssignProjectMember(e, p.id)
                          }
                          className="flex gap-2 pt-1"
                        >
                          <StudioSelect
                            ariaLabel="选择项目成员"
                            size="sm"
                            value={assignMemberId}
                            onChange={(next) => setAssignMemberId(next)}
                            className="flex-1 min-w-0"
                            options={members.map((m) => ({
                              value: m.id,
                              label: `${m.displayName} (${m.kind})`,
                            }))}
                          />
                          <Button type="submit" variant="secondary" size="sm">
                            加入项目
                          </Button>
                        </form>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {governanceSection === "skills" && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveSkill}
            className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                {editingSkillId ? "编辑 Skill" : "新增 Skill"}
              </h3>
              {editingSkillId && (
                <button
                  type="button"
                  onClick={resetSkillForm}
                  className="gs-text-muted hover:text-[var(--gs-text)]"
                >
                  取消编辑
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={skillSlug}
                onChange={(e) => setSkillSlug(e.target.value)}
                placeholder="Slug（如 unity-compile-guard）"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <input
                type="text"
                required
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="名称"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              {!editingSkillId && (
                <StudioSelect
                  ariaLabel="能力包归属范围"
                  size="sm"
                  value={skillScope}
                  onChange={(next) => setSkillScope(next as SkillScope)}
                  options={[
                    { value: "studio", label: "Studio 全局共享" },
                    { value: "project", label: "项目专属" },
                  ]}
                />
              )}
            </div>
            {!editingSkillId && skillScope === "project" && (
              <StudioSelect
                ariaLabel="选择所属项目"
                size="sm"
                value={skillProjectId}
                onChange={(next) => setSkillProjectId(next)}
                className="w-full"
                options={[
                  { value: "", label: "选择所属项目" },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder="Skill 说明"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <input
                type="text"
                aria-label="所需工具（逗号分隔）"
                value={skillToolsRaw}
                onChange={(e) => setSkillToolsRaw(e.target.value)}
                placeholder="所需工具（逗号分隔）"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <input
                type="text"
                value={skillLocksRaw}
                onChange={(e) => setSkillLocksRaw(e.target.value)}
                placeholder="关联资源锁（逗号分隔）"
                className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
            </div>
            <textarea
              rows={3}
              required
              value={skillContentMd}
              onChange={(e) => setSkillContentMd(e.target.value)}
              placeholder="Markdown Skill 规范正文..."
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] font-mono text-[11px]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold "
              >
                {editingSkillId ? "保存更新" : "创建并同步 Skill"}
              </button>
            </div>
          </form>

          <div className="grid gap-3 md:grid-cols-2">
            {skills.map((s) => (
              <div
                key={s.id}
                className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                      {s.name}
                    </span>
                    <span className="ml-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {s.scope === "studio" ? "Studio 共享" : "项目专属"} · v
                      {s.version}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => startEditSkill(s)}>
                      编辑
                    </Button>
                    {s.scope === "project" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        leadingIcon="arrow-up-right"
                        onClick={() => void handlePromoteSkill(s.id)}
                      >
                        升为 Studio
                      </Button>
                    )}
                  </div>
                </div>
                {s.description && (
                  <p className="text-[11px] gs-text-muted">{s.description}</p>
                )}
                <pre className="max-h-24 overflow-auto gs-scroll-chain-both rounded-lg bg-[var(--gs-surface-subtle)] p-2 text-[11px] text-[var(--gs-text-secondary)] whitespace-pre-wrap">
                  {s.contentMd}
                </pre>
              </div>
            ))}
          </div>
        </div>
      )}

      {governanceSection === "roles" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <form
              onSubmit={handleCreateMember}
              className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                新增成员席位（人类 / Agent）
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <StudioSelect
                  ariaLabel="成员类型"
                  size="sm"
                  value={memberKind}
                  onChange={(next) => setMemberKind(next as MemberKind)}
                  className="w-full"
                  options={[
                    { value: "agent", label: "Agent 成员" },
                    { value: "human", label: "人类成员" },
                    { value: "pipeline", label: "自动化管线" },
                  ]}
                />
                <input
                  type="text"
                  required
                  value={memberDisplayName}
                  onChange={(e) => setMemberDisplayName(e.target.value)}
                  placeholder="显示名称（如 UI美术-Codex）"
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <StudioSelect
                  ariaLabel="成员角色"
                  size="sm"
                  value={memberRoleId}
                  onChange={(next) => setMemberRoleId(next)}
                  className="w-full"
                  options={roles.map((r) => ({ value: r.id, label: r.name }))}
                />
                <input
                  type="text"
                  value={memberAgentOverride}
                  onChange={(e) => setMemberAgentOverride(e.target.value)}
                  placeholder="CLI 覆盖（如 claude / codex）"
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
                />
              </div>
              <StudioSelect
                ariaLabel="偏好 Runner"
                size="sm"
                value={memberRunnerId}
                onChange={(next) => setMemberRunnerId(next)}
                className="w-full"
                options={[
                  { value: "", label: "不限定偏好 Runner" },
                  ...runners.map((r) => ({ value: r.id, label: r.name })),
                ]}
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold "
                >
                  添加成员
                </button>
              </div>
            </form>

            <form
              onSubmit={handleSaveRole}
              className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                  {editingRoleId ? "编辑角色模板" : "新建角色模板"}
                </h3>
                {editingRoleId && (
                  <button
                    type="button"
                    onClick={resetRoleForm}
                    className="gs-text-muted hover:text-[var(--gs-text)]"
                  >
                    取消编辑
                  </button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={roleSlug}
                  onChange={(e) => setRoleSlug(e.target.value)}
                  placeholder="Slug（如 shader-ta）"
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
                />
                <input
                  type="text"
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="角色名称（如 技术美术 TA）"
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <StudioSelect
                  ariaLabel="角色部门"
                  size="sm"
                  value={roleDept}
                  onChange={(next) => setRoleDept(next as RoleDepartment)}
                  className="w-full"
                  options={[
                    { value: "production", label: "production" },
                    { value: "design", label: "design" },
                    { value: "art", label: "art" },
                    { value: "engineering", label: "engineering" },
                    { value: "qa", label: "qa" },
                    { value: "liveops", label: "liveops" },
                  ]}
                />
                <StudioSelect
                  ariaLabel="角色层级"
                  size="sm"
                  value={roleTier}
                  onChange={(next) => setRoleTier(next as RoleTier)}
                  className="w-full"
                  options={[
                    { value: "lead", label: "lead" },
                    { value: "specialist", label: "specialist" },
                  ]}
                />
                <input
                  type="text"
                  required
                  value={roleAgentId}
                  onChange={(e) => setRoleAgentId(e.target.value)}
                  placeholder="默认 CLI (codex/claude/...)"
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[var(--gs-text)]"
                />
              </div>
              <textarea
                rows={2}
                value={rolePrompt}
                onChange={(e) => setRolePrompt(e.target.value)}
                placeholder="角色系统提示词..."
                className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
              />
              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="md">
                  {editingRoleId ? "保存角色" : "创建角色"}
                </Button>
              </div>
            </form>
          </div>

          <section className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold text-[var(--foreground,var(--gs-text))]">
              当前成员编制 ({members.length})
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {members.map((m) => {
                const role = roles.find((r) => r.id === m.roleProfileId);
                return (
                  <div
                    key={m.id}
                    className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                        {m.displayName}
                      </span>
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {m.kind}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {role?.name ?? m.roleProfileId} · CLI:{" "}
                      {m.agentOverride.agentId ?? role?.defaultAgentId ?? "—"}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold text-[var(--foreground,var(--gs-text))]">
              角色能力包 ({roles.length})
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {roles.map((r) => (
                <div
                  key={r.id}
                  className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--foreground,var(--gs-text))]">
                      {r.name}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => startEditRole(r)}>
                      编辑
                    </Button>
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {r.department} · {r.tier} · 默认 CLI: {r.defaultAgentId}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
