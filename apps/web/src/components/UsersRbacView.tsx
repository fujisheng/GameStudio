import { useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { UserAvatar } from "./UserAvatar";
import {
  USER_PERMISSION_PRESETS,
  type User,
  type UserPermission,
  type UserPermissionPresetKey,
  type UserRole,
} from "@gamestudio/protocol";
import { ApiError, api } from "../lib/api";
import { PERMISSION_LABELS } from "../lib/format";
import { useStudio } from "../lib/store";

const ALL_PERMISSIONS = Object.keys(PERMISSION_LABELS) as UserPermission[];

export function UsersRbacView() {
  const { user: currentUser, users, projects, refreshUsers } = useStudio();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("member");
  const [allProjects, setAllProjects] = useState(false);
  const [permissions, setPermissions] = useState<UserPermission[]>([
    "view",
    "discuss",
    "task_manage",
  ]);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [projectOverrides, setProjectOverrides] = useState<
    Record<string, UserPermission[] | null>
  >({});
  const [expandedOverridePid, setExpandedOverridePid] = useState<string | null>(
    null,
  );

  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");

  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername("");
    setDisplayName("");
    setPassword("");
    applyPreset("collaborator");
    setSelectedProjectIds(projects[0] ? [projects[0].id] : []);
    setProjectOverrides({});
    setExpandedOverridePid(null);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (target: User) => {
    setEditingUser(target);
    setUsername(target.username);
    setDisplayName(target.displayName);
    setPassword("");
    setRole(target.role);
    setAllProjects(Boolean(target.allProjects));
    setPermissions([...(target.permissions ?? [])]);
    const access = target.projectAccess ?? [];
    setSelectedProjectIds(access.map((a) => a.projectId));
    const overrides: Record<string, UserPermission[] | null> = {};
    for (const a of access) {
      overrides[a.projectId] = a.permissionsOverride ?? null;
    }
    setProjectOverrides(overrides);
    setExpandedOverridePid(null);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const applyPreset = (presetKey: UserPermissionPresetKey) => {
    const preset = USER_PERMISSION_PRESETS[presetKey];
    setRole(preset.role);
    setAllProjects(preset.allProjects);
    setPermissions([...preset.permissions]);
  };

  const togglePermission = (perm: UserPermission) => {
    setPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  };

  const toggleProjectAccess = (projectId: string) => {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId)
        ? prev.filter((id) => id !== projectId)
        : [...prev, projectId],
    );
  };

  const toggleProjectOverridePerm = (
    projectId: string,
    perm: UserPermission,
  ) => {
    setProjectOverrides((prev) => {
      const current = prev[projectId] ?? [...permissions];
      const next = current.includes(perm)
        ? current.filter((p) => p !== perm)
        : [...current, perm];
      return { ...prev, [projectId]: next };
    });
  };

  const handleSaveUser = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBanner(null);
    setSaving(true);

    const projectAccessPayload = selectedProjectIds.map((pid) => ({
      projectId: pid,
      permissionsOverride: projectOverrides[pid] ?? null,
    }));

    try {
      if (editingUser) {
        await api.updateUser(editingUser.id, {
          username: username.trim(),
          displayName: displayName.trim(),
          role,
          allProjects,
          permissions,
          projectAccess: projectAccessPayload,
        });
        setBanner(`已更新账号 @${username.trim()} 的权限配置`);
      } else {
        await api.createUser({
          username: username.trim(),
          displayName: displayName.trim(),
          password,
          role,
          allProjects,
          permissions,
          projectAccess: projectAccessPayload,
          mustChangePassword: true,
        });
        setBanner(`已新建账号 @${username.trim()}`);
      }
      await refreshUsers();
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "保存账号失败");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (target: User) => {
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.updateUser(target.id, { isActive: !target.isActive });
      await refreshUsers();
      setBanner(
        target.isActive
          ? `已停用账号 @${target.username}`
          : `已重新启用账号 @${target.username}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "操作失败");
    }
  };

  const handleDeleteUser = async (target: User) => {
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.deleteUser(target.id);
      await refreshUsers();
      setBanner(`已删除账号 @${target.username}`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "删除账号失败");
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setErrorMsg(null);
    setBanner(null);
    try {
      await api.resetUserPassword(resetTarget.id, resetPasswordVal, true);
      await refreshUsers();
      setBanner(`已重置 @${resetTarget.username} 的登录密码`);
      setResetTarget(null);
      setResetPasswordVal("");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "重置密码失败");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-[var(--gs-text)] flex items-center gap-2">
            <StudioIcon name="users" size="lg" className="text-[var(--gs-accent)]" />
            <span>账号与权限中心</span>
          </h1>
          <p className="text-xs gs-text-muted">
            自由新增团队/伙伴账号，精细限制其可见项目与功能权限范围（前后端全链路隔离）
          </p>
        </div>

        <button
          type="button"
          data-testid="new-user-button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl gs-btn-primary px-3.5 py-2 text-xs font-semibold "
        >
          <StudioIcon name="plus" size="md" />
          <span>新建账号</span>
        </button>
      </div>

      {banner && (
        <div className="gs-callout gs-callout-success rounded-xl px-3 py-2 text-xs gs-status-text-success">
          {banner}
        </div>
      )}
      {errorMsg && !modalOpen && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs gs-status-text-danger">
          {errorMsg}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {users.map((u) => {
          const isSelf = currentUser?.id === u.id;
          const visibleLabel =
            u.role === "admin" || u.allProjects
              ? "全部项目"
              : (u.projectAccess ?? [])
                  .map(
                    (a) =>
                      projects.find((p) => p.id === a.projectId)?.name ??
                      a.projectId,
                  )
                  .join("、") || "无授权项目";

          return (
            <div
              key={u.id}
              data-testid={`user-card-${u.username}`}
              className="rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <UserAvatar user={u} size="md" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span title={u.displayName} className="min-w-0 truncate text-sm font-semibold text-[var(--gs-text)]">
                      {u.displayName}
                    </span>
                    <span title={`@${u.username}`} className="min-w-0 truncate font-mono text-xs gs-text-muted">
                      @{u.username}
                    </span>
                    {isSelf && (
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                        当前登录
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="gs-badge gs-badge-neutral px-2 py-0.5 font-medium">
                      {u.role === "admin"
                        ? "超级管理员"
                        : u.role === "producer"
                          ? "制作人"
                          : "协作成员"}
                    </span>
                    <span
                      className={`px-2 py-0.5 ${
                        u.isActive
                          ? "gs-badge gs-badge-neutral"
                          : "gs-badge gs-badge-danger"
                      }`}
                    >
                      {u.isActive ? "已启用" : "已停用"}
                    </span>
                    <span className="min-w-0 break-words gs-text-muted">可见：{visibleLabel}</span>
                  </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1">
                {(u.permissions ?? []).map((p) => (
                  <span
                    key={p}
                    className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-secondary)]"
                  >
                    {PERMISSION_LABELS[p]?.label ?? p}
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--gs-border)] pt-2.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => openEditModal(u)}
                  className="rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[var(--gs-text)] hover:border-[var(--gs-accent)] hover:text-[var(--gs-accent)]"
                >
                  配置权限
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResetTarget(u);
                    setResetPasswordVal("");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
                >
                  <StudioIcon name="key" size="xs" />
                  <span>重置密码</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleActive(u)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2.5 py-1 text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-subtle)]"
                >
                  {u.isActive ? (
                    <>
                      <StudioIcon name="user-x" size="xs" tone="warning" />
                      <span>停用</span>
                    </>
                  ) : (
                    <>
                      <StudioIcon name="user-check" size="xs" tone="success" />
                      <span>启用</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteUser(u)}
                  className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-2 py-1"
                >
                  <StudioIcon name="trash" size="xs" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 新建/编辑账号权限弹窗 */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingUser ? "编辑账号与权限" : "新建账号"}
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="gs-surface-elevated gs-modal-panel w-full max-w-2xl max-h-[92vh] overflow-y-auto gs-scroll-pane rounded-2xl border">
            <div className="flex items-center justify-between border-b border-[var(--gs-border)] px-5 py-4">
              <div className="flex items-center gap-2">
                <StudioIcon name="shield" size="md" className="text-[var(--gs-accent)]" />
                <h2 className="text-sm font-bold text-[var(--gs-text)]">
                  {editingUser
                    ? `编辑账号权限 · @${editingUser.username}`
                    : "新建团队 / 访客账号"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 gs-text-muted hover:bg-[var(--gs-surface-subtle)]"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="p-5 space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">用户名 *</span>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="designer_lin"
                    className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">显示名 *</span>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="策划林工"
                    className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text)]"
                  />
                </label>
                {!editingUser && (
                  <label className="space-y-1">
                    <span className="text-[11px] gs-text-muted">
                      初始密码（≥6位）*
                    </span>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-xs text-[var(--gs-text)]"
                    />
                  </label>
                )}
              </div>

              {/* 4套一键权限预设模板 */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--gs-text-secondary)]">
                  快速应用角色模板（应用后仍可下方自由微调）
                </div>
                <div className="grid gap-2 sm:grid-cols-4">
                  {(
                    Object.keys(
                      USER_PERMISSION_PRESETS,
                    ) as UserPermissionPresetKey[]
                  ).map((key) => {
                    const preset = USER_PERMISSION_PRESETS[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => applyPreset(key)}
                        className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2 text-left hover:border-[var(--gs-accent)]"
                      >
                        <div className="font-semibold text-[11px] text-[var(--gs-text)]">
                          {preset.label}
                        </div>
                        <div className="mt-0.5 text-[10px] gs-text-muted line-clamp-2">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 8 项功能权限勾选 */}
              <div className="space-y-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--gs-text)]">
                  功能权限开关（后端路由强制校验）
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {ALL_PERMISSIONS.map((perm) => {
                    const checked =
                      role === "admin" || permissions.includes(perm);
                    return (
                      <label
                        key={perm}
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 cursor-pointer transition ${
                          checked
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                            : "border-[var(--gs-border)] bg-[var(--gs-surface)]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={role === "admin"}
                          checked={checked}
                          onChange={() => togglePermission(perm)}
                          className="gs-checkbox mt-0.5"
                        />
                        <div>
                          <div className="font-medium text-[var(--gs-text)]">
                            {PERMISSION_LABELS[perm].label}
                          </div>
                          <div className="text-[10px] gs-text-muted">
                            {PERMISSION_LABELS[perm].desc}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* 可见项目范围 + 单项目覆写 */}
              <div className="space-y-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[var(--gs-text)]">
                    项目可见范围设置
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={role === "admin" || allProjects}
                        disabled={role === "admin"}
                        onChange={() => setAllProjects(true)}
                      />
                      <span>全部项目</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={role !== "admin" && !allProjects}
                        disabled={role === "admin"}
                        onChange={() => setAllProjects(false)}
                      />
                      <span>仅勾选的指定项目</span>
                    </label>
                  </div>
                </div>

                {role !== "admin" && !allProjects && (
                  <div className="space-y-2 pt-1">
                    {projects.map((p) => {
                      const hasAccess = selectedProjectIds.includes(p.id);
                      const customPerms = projectOverrides[p.id];
                      const expanded = expandedOverridePid === p.id;
                      return (
                        <div
                          key={p.id}
                          className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[var(--gs-text)]">
                              <input
                                type="checkbox"
                                checked={hasAccess}
                                onChange={() => toggleProjectAccess(p.id)}
                                className="gs-checkbox"
                              />
                              <span>{p.name}</span>
                              <span className="font-mono text-[10px] gs-text-muted">
                                {p.slug}
                              </span>
                            </label>
                            {hasAccess && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedOverridePid(expanded ? null : p.id)
                                }
                                className="text-[10px] text-[var(--gs-accent)] hover:underline"
                              >
                                {customPerms
                                  ? `已自定义 (${customPerms.length}项)`
                                  : "单独配置该项目权限 ▾"}
                              </button>
                            )}
                          </div>

                          {hasAccess && expanded && (
                            <div className="mt-2 pt-2 border-t border-[var(--gs-border)] space-y-2">
                              <div className="flex flex-wrap gap-1.5">
                                {ALL_PERMISSIONS.filter(
                                  (perm) => perm !== "user_manage",
                                ).map((perm) => {
                                  const active = (
                                    customPerms ?? permissions
                                  ).includes(perm);
                                  return (
                                    <button
                                      key={perm}
                                      type="button"
                                      onClick={() =>
                                        toggleProjectOverridePerm(p.id, perm)
                                      }
                                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] border ${
                                        active
                                          ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                                          : "border-[var(--gs-border)] gs-text-muted"
                                      }`}
                                    >
                                      {active && <StudioIcon name="check" size="xs" />}
                                      {PERMISSION_LABELS[perm].label}
                                    </button>
                                  );
                                })}
                              </div>
                              {customPerms && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setProjectOverrides((prev) => ({
                                      ...prev,
                                      [p.id]: null,
                                    }))
                                  }
                                  className="text-[10px] gs-text-muted hover:text-[var(--gs-text)]"
                                >
                                  清除覆盖，恢复使用账号默认权限
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="gs-callout gs-callout-danger rounded-lg px-3 py-2 gs-status-text-danger">
                  {errorMsg}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--gs-border)]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-[var(--gs-border)] px-4 py-2 text-[var(--gs-text-secondary)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg gs-btn-primary px-5 py-2 font-semibold disabled:opacity-50"
                >
                  {saving ? "保存中..." : "保存账号权限"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 重置密码小弹窗 */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-sm rounded-2xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-5 space-y-3 text-xs"
          >
            <div className="font-bold text-[var(--gs-text)]">
              重置密码 · @{resetTarget.username}
            </div>
            <input
              type="password"
              required
              minLength={6}
              value={resetPasswordVal}
              onChange={(e) => setResetPasswordVal(e.target.value)}
              placeholder="输入新密码（至少 6 位）"
              className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded-lg border border-[var(--gs-border)] px-3 py-1.5 text-[var(--gs-text-secondary)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold "
              >
                确认重置
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
