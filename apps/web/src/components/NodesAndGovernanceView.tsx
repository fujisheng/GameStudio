import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  FolderGit2,
  KeyRound,
  Lock,
  Plus,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";
import type {
  MemberKind,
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
  } = useStudio();

  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // --- Runners & Tokens & Locks ---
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

  const subTabs: ReadonlyArray<{
    id: GovernanceSection;
    label: string;
    icon: typeof Cpu;
  }> = [
    { id: "runners", label: "Runner 与锁监控", icon: Cpu },
    { id: "projects", label: "项目管理", icon: FolderGit2 },
    { id: "skills", label: "Skill 共享仓库", icon: BookOpen },
    { id: "roles", label: "角色与成员编制", icon: Users },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/80 p-1.5">
        {subTabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setGovernanceSection(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              governanceSection === id
                ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/30"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {banner && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          {banner}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {governanceSection === "runners" && (
        <div className="space-y-4">
          {/* Pairing Token Creator */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Runner 配对令牌
              </h3>
            </div>
            <form
              onSubmit={handleCreateToken}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                aria-label="Runner 令牌名称"
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="例如：MacBook-M3 或 Win-BuildNode"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>生成配对令牌</span>
              </button>
            </form>

            {createdToken && (
              <div
                data-testid="created-runner-token"
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-3 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cyan-200">
                    令牌已签发（仅此一次完整展示）：{createdToken.name}
                  </span>
                  <code className="rounded bg-slate-950 px-2 py-0.5 font-mono text-cyan-300">
                    {createdToken.plainToken}
                  </code>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2">
                  <code className="flex-1 font-mono text-[11px] text-slate-200 break-all">
                    {connectCmd}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyCommand()}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800 shrink-0"
                  >
                    {copiedCmd ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedCmd ? "已复制" : "复制接入命令"}</span>
                  </button>
                </div>
              </div>
            )}

            {runnerTokens.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {runnerTokens.map((tok) => (
                  <div
                    key={tok.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-slate-200">
                        {tok.name}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-400">
                        {tok.runnerId
                          ? `已绑定 Runner ${tok.runnerId.slice(0, 8)}`
                          : "未配对"}
                      </span>
                      {tok.revokedAt && (
                        <span className="ml-2 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                          已吊销
                        </span>
                      )}
                    </div>
                    {!tok.revokedAt && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeToken(tok.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>吊销令牌</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Runners */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              在线与历史 Runner 节点 ({runners.length})
            </h3>
            {runners.length === 0 ? (
              <p className="text-xs text-slate-500">
                暂无 Runner 接入。请生成配对令牌并在本机执行接入命令。
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {runners.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-100">
                        {r.name}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          r.status === "online"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : r.status === "degraded"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-slate-700/40 text-slate-400"
                        }`}
                      >
                        {RUNNER_STATUS_LABELS[r.status]}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {r.os} · {r.arch} · 并发上限 {r.maxConcurrentRuns} ·
                      最近心跳 {formatTimeShort(r.lastHeartbeatAt)}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {r.installedAgents.map((ag) => (
                        <span
                          key={ag}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300"
                        >
                          {ag}
                        </span>
                      ))}
                      {r.capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                    {Object.keys(r.resourcePools).length > 0 && (
                      <div className="text-[11px] text-slate-400">
                        资源池：{JSON.stringify(r.resourcePools)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Active Locks & Wait Queue */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              两级资源锁与等待队列 (持有 {locks.locks.length} · 排队{" "}
              {locks.waitQueue.length})
            </h3>
            {locks.locks.length === 0 ? (
              <p className="text-xs text-slate-500">当前无活跃独占锁</p>
            ) : (
              <div className="space-y-2">
                {locks.locks.map((lock) => (
                  <div
                    key={lock.id}
                    data-testid={`lock-row-${lock.lockKey}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-slate-950/80 p-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span className="font-mono font-semibold text-slate-100 truncate">
                          {lock.lockKey}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          {lock.scope}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        持有 Run: {lock.holderRunId.slice(0, 8)} · Task:{" "}
                        {lock.holderTaskId.slice(0, 8)} · 租约到期{" "}
                        {formatTimeShort(lock.leaseExpiresAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleForceReleaseLock(lock.lockKey)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      <span>强制释放锁</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {locks.waitQueue.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <h4 className="text-xs font-medium text-slate-300">
                  锁等待队列
                </h4>
                {locks.waitQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-300"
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
          <form
            onSubmit={handleCreateProject}
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-slate-100">新建项目</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={projSlug}
                onChange={(e) => setProjSlug(e.target.value)}
                placeholder="Slug（如 frost-td）"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <input
                type="text"
                required
                value={projName}
                onChange={(e) => setProjName(e.target.value)}
                placeholder="项目名称（如 FrostTD）"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <select
                value={projEngine}
                onChange={(e) =>
                  setProjEngine(e.target.value as ProjectEngineType)
                }
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                {(Object.keys(ENGINE_TYPE_LABELS) as ProjectEngineType[]).map(
                  (eng) => (
                    <option key={eng} value={eng}>
                      {ENGINE_TYPE_LABELS[eng]}
                    </option>
                  ),
                )}
              </select>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="number"
                min={1}
                max={100}
                value={projPriority}
                onChange={(e) => setProjPriority(Number(e.target.value))}
                placeholder="优先级 1-100"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <select
                value={projWsMode}
                onChange={(e) =>
                  setProjWsMode(e.target.value as ProjectWorkspaceMode)
                }
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                <option value="shared_locked">shared_locked</option>
                <option value="git_worktree">git_worktree</option>
              </select>
              <input
                type="text"
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                placeholder="项目简介"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-lg bg-cyan-500 px-4 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
              >
                创建项目
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {projects.map((p) => {
              const expanded = expandedProjectId === p.id;
              const bindings = bindingsByProject[p.id] ?? [];
              const projMembers = membersByProject[p.id] ?? [];

              return (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-100">
                          {p.name}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-cyan-300">
                          P{p.priority}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                          {ENGINE_TYPE_LABELS[p.engineType]} ·{" "}
                          {PROJECT_STATUS_LABELS[p.status]}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {p.slug} · {p.defaultWorkspaceMode} · 分支{" "}
                        {p.baseBranch}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleProjectStatus(p.id, p.status)
                        }
                        className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-slate-200 hover:bg-slate-700"
                      >
                        {p.status === "paused" ? "恢复活跃" : "暂停调度"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleExpandProject(p.id)}
                        className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-cyan-200 hover:bg-cyan-500/20"
                      >
                        {expanded ? "收起绑定与编制" : "配置目录与成员"}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="grid gap-4 pt-3 border-t border-slate-800 md:grid-cols-2">
                      <div className="space-y-2">
                        <h4 className="font-semibold text-slate-200">
                          Runner 本地目录绑定 ({bindings.length})
                        </h4>
                        {bindings.map((b) => (
                          <div
                            key={b.id}
                            className="rounded-lg border border-slate-800 bg-slate-950 p-2 text-[11px]"
                          >
                            <div className="font-mono text-slate-200">
                              {b.localPath}
                            </div>
                            <div className="text-slate-400">
                              Runner {b.runnerId.slice(0, 8)} · {b.repoKind} ·
                              锁 {b.projectLocks.join(", ") || "无"}
                            </div>
                          </div>
                        ))}
                        <form
                          onSubmit={(e) => void handleUpsertBinding(e, p.id)}
                          className="space-y-2 pt-1"
                        >
                          <select
                            value={bindRunnerId}
                            onChange={(e) => setBindRunnerId(e.target.value)}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                          >
                            <option value="">选择 Runner</option>
                            {runners.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name} ({r.os})
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={bindLocalPath}
                            onChange={(e) => setBindLocalPath(e.target.value)}
                            placeholder="本机路径，如 /Volumes/FData/FrostTD"
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                          />
                          <div className="flex gap-2">
                            <select
                              value={bindRepoKind}
                              onChange={(e) =>
                                setBindRepoKind(e.target.value as RepoKind)
                              }
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
                            >
                              <option value="git">git</option>
                              <option value="folder">folder</option>
                            </select>
                            <input
                              type="text"
                              value={bindLocksRaw}
                              onChange={(e) => setBindLocksRaw(e.target.value)}
                              placeholder="项目锁（逗号分隔）"
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                            />
                          </div>
                          <button
                            type="submit"
                            className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1 text-slate-100 hover:bg-slate-700"
                          >
                            保存路径绑定
                          </button>
                        </form>
                      </div>

                      <div className="space-y-2">
                        <h4 className="font-semibold text-slate-200">
                          项目成员编制 ({projMembers.length})
                        </h4>
                        {projMembers.map((pm) => (
                          <div
                            key={pm.id}
                            className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="text-slate-200">
                              {pm.member.displayName} ({pm.member.kind})
                            </span>
                            <span className="text-emerald-300">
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
                          <select
                            value={assignMemberId}
                            onChange={(e) => setAssignMemberId(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                          >
                            {members.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.displayName} ({m.kind})
                              </option>
                            ))}
                          </select>
                          <button
                            type="submit"
                            className="rounded-lg bg-slate-800 border border-slate-700 px-3 py-1 text-slate-100 hover:bg-slate-700"
                          >
                            加入项目
                          </button>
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
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                {editingSkillId ? "编辑 Skill" : "新增 Skill"}
              </h3>
              {editingSkillId && (
                <button
                  type="button"
                  onClick={resetSkillForm}
                  className="text-slate-400 hover:text-slate-200"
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
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <input
                type="text"
                required
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="名称"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              {!editingSkillId && (
                <select
                  value={skillScope}
                  onChange={(e) =>
                    setSkillScope(e.target.value as SkillScope)
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="studio">Studio 全局共享</option>
                  <option value="project">项目专属</option>
                </select>
              )}
            </div>
            {!editingSkillId && skillScope === "project" && (
              <select
                value={skillProjectId}
                onChange={(e) => setSkillProjectId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                <option value="">选择所属项目</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder="Skill 说明"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <input
                type="text"
                aria-label="所需工具（逗号分隔）"
                value={skillToolsRaw}
                onChange={(e) => setSkillToolsRaw(e.target.value)}
                placeholder="所需工具（逗号分隔）"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <input
                type="text"
                value={skillLocksRaw}
                onChange={(e) => setSkillLocksRaw(e.target.value)}
                placeholder="关联资源锁（逗号分隔）"
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
            </div>
            <textarea
              rows={3}
              required
              value={skillContentMd}
              onChange={(e) => setSkillContentMd(e.target.value)}
              placeholder="Markdown Skill 规范正文..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 font-mono text-[11px]"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="rounded-lg bg-cyan-500 px-4 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
              >
                {editingSkillId ? "保存更新" : "创建并同步 Skill"}
              </button>
            </div>
          </form>

          <div className="grid gap-3 md:grid-cols-2">
            {skills.map((s) => (
              <div
                key={s.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-100">
                      {s.name}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300">
                      {s.scope === "studio" ? "Studio 共享" : "项目专属"} · v
                      {s.version}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEditSkill(s)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                    >
                      编辑
                    </button>
                    {s.scope === "project" && (
                      <button
                        type="button"
                        onClick={() => void handlePromoteSkill(s.id)}
                        className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200"
                      >
                        <ArrowUpRight className="h-3 w-3" />
                        <span>升为 Studio</span>
                      </button>
                    )}
                  </div>
                </div>
                {s.description && (
                  <p className="text-[11px] text-slate-400">{s.description}</p>
                )}
                <pre className="max-h-24 overflow-auto rounded-lg bg-slate-950 p-2 text-[11px] text-slate-300 whitespace-pre-wrap">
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
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-semibold text-slate-100">
                新增成员席位（人类 / Agent）
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={memberKind}
                  onChange={(e) => setMemberKind(e.target.value as MemberKind)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="agent">Agent 成员</option>
                  <option value="human">人类成员</option>
                  <option value="pipeline">自动化管线</option>
                </select>
                <input
                  type="text"
                  required
                  value={memberDisplayName}
                  onChange={(e) => setMemberDisplayName(e.target.value)}
                  placeholder="显示名称（如 UI美术-Codex）"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  value={memberRoleId}
                  onChange={(e) => setMemberRoleId(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={memberAgentOverride}
                  onChange={(e) => setMemberAgentOverride(e.target.value)}
                  placeholder="CLI 覆盖（如 claude / codex）"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                />
              </div>
              <select
                value={memberRunnerId}
                onChange={(e) => setMemberRunnerId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                <option value="">不限定偏好 Runner</option>
                {runners.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-500 px-4 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  添加成员
                </button>
              </div>
            </form>

            <form
              onSubmit={handleSaveRole}
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">
                  {editingRoleId ? "编辑角色模板" : "新建角色模板"}
                </h3>
                {editingRoleId && (
                  <button
                    type="button"
                    onClick={resetRoleForm}
                    className="text-slate-400 hover:text-slate-200"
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
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                />
                <input
                  type="text"
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="角色名称（如 技术美术 TA）"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  value={roleDept}
                  onChange={(e) =>
                    setRoleDept(e.target.value as RoleDepartment)
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
                >
                  <option value="production">production</option>
                  <option value="design">design</option>
                  <option value="art">art</option>
                  <option value="engineering">engineering</option>
                  <option value="qa">qa</option>
                  <option value="liveops">liveops</option>
                </select>
                <select
                  value={roleTier}
                  onChange={(e) => setRoleTier(e.target.value as RoleTier)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
                >
                  <option value="lead">lead</option>
                  <option value="specialist">specialist</option>
                </select>
                <input
                  type="text"
                  required
                  value={roleAgentId}
                  onChange={(e) => setRoleAgentId(e.target.value)}
                  placeholder="默认 CLI (codex/claude/...)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                />
              </div>
              <textarea
                rows={2}
                value={rolePrompt}
                onChange={(e) => setRolePrompt(e.target.value)}
                placeholder="角色系统提示词..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="rounded-lg bg-slate-800 border border-slate-700 px-4 py-1.5 font-semibold text-slate-100 hover:bg-slate-700"
                >
                  {editingRoleId ? "保存角色" : "创建角色"}
                </button>
              </div>
            </form>
          </div>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold text-slate-100">
              当前成员编制 ({members.length})
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {members.map((m) => {
                const role = roles.find((r) => r.id === m.roleProfileId);
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-100">
                        {m.displayName}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-300">
                        {m.kind}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {role?.name ?? m.roleProfileId} · CLI:{" "}
                      {m.agentOverride.agentId ?? role?.defaultAgentId ?? "—"}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold text-slate-100">
              角色能力包 ({roles.length})
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {roles.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {r.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => startEditRole(r)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-200"
                    >
                      编辑
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {r.department} · {r.tier} · 默认 CLI: {r.defaultAgentId}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
