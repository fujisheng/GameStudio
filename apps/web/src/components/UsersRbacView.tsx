import { useState, type FormEvent } from "react";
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
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Dialog } from "./ui/Dialog";
import { EmptyState } from "./ui/EmptyState";
import { IconActionButton } from "./ui/IconActionButton";
import { StatusDot } from "./ui/StatusDot";
import { InlineMenu, PageHeader } from "./v3/pages/PageHeader";
import "../styles/v3/settings-global-v2.css";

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
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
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
    <div data-testid="users-rbac-view" className="gs-v3-page-shell">
      <PageHeader
        title="用户与权限"
        subtitle="管理协作账号、可见项目范围与功能权限"
        actions={
          <Button
            variant="primary"
            size="md"
            leadingIcon="plus"
            testId="new-user-button"
            onClick={openCreateModal}
          >
            新建账号
          </Button>
        }
      />
      <div className="gs-v3-page-scroll gs-p5-container p-4 sm:p-6">
        <div className="mx-auto w-full max-w-[1120px] space-y-4">

      {banner && (
        <div className="gs-callout gs-callout-success rounded-[8px] px-3 py-2 text-xs gs-status-text-success">
          {banner}
        </div>
      )}
      {errorMsg && !modalOpen && (
        <div role="alert" className="gs-callout gs-callout-danger rounded-[8px] px-3 py-2 text-xs gs-status-text-danger">
          {errorMsg}
        </div>
      )}

      {users.length === 0 ? (
        <EmptyState
          icon="users"
          title="暂无协作账号"
          description="创建团队成员或访客账号，配置可见项目与功能权限。"
          primaryAction={{
            label: "新建账号",
            icon: "plus",
            onClick: openCreateModal,
          }}
        />
      ) : (
      <div className={users.length === 1 ? "flex flex-col gap-3" : "gs-p5-card-grid-2"}>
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
          const permList = u.permissions ?? [];
          const permSummary =
            permList.length >= ALL_PERMISSIONS.length
              ? `全部权限 (${permList.length}/${ALL_PERMISSIONS.length})`
              : permList.length > 0
                ? permList.map((p) => PERMISSION_LABELS[p]?.label ?? p).join(" · ")
                : "仅只读查看";

          return (
            <div
              key={u.id}
              data-testid={`user-card-${u.username}`}
              className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <UserAvatar user={u} size="md" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    <span title={u.displayName} className="min-w-0 truncate text-sm font-semibold text-[var(--foreground,var(--gs-text))]">
                      {u.displayName}
                    </span>
                    <span title={`@${u.username}`} className="min-w-0 truncate font-mono text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
                      @{u.username}
                    </span>
                    {isSelf && (
                      <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        当前登录
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <span className="font-medium text-[var(--foreground,var(--gs-text-secondary))]">
                      {u.role === "admin"
                        ? "超级管理员"
                        : u.role === "producer"
                          ? "制作人"
                          : "协作成员"}
                    </span>
                    <span aria-hidden="true" className="opacity-45">·</span>
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        u.isActive
                          ? "text-[var(--muted-foreground,var(--gs-text-muted))]"
                          : "text-[var(--destructive,var(--gs-danger))]"
                      }`}
                    >
                      <StatusDot tone={u.isActive ? "success" : "danger"} size={5} />
                      <span>{u.isActive ? "已启用" : "已停用"}</span>
                    </span>
                    <span aria-hidden="true" className="opacity-45">·</span>
                    <span className="min-w-0 break-words">可见：{visibleLabel}</span>
                  </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <InlineMenu
                    align="end"
                    trigger={(tp) => (
                      <IconActionButton
                        {...tp}
                        icon="more-horizontal"
                        label={`管理账号 ${u.username}`}
                        testId={`user-more-${u.username}`}
                      />
                    )}
                    items={[
                      {
                        id: "edit-perms",
                        label: "配置权限",
                        icon: "shield",
                        onSelect: () => openEditModal(u),
                      },
                      {
                        id: "reset-pwd",
                        label: "重置密码",
                        icon: "key",
                        onSelect: () => {
                          setResetTarget(u);
                          setResetPasswordVal("");
                        },
                      },
                      ...(!isSelf
                        ? [
                            {
                              id: "toggle-active",
                              label: u.isActive ? "停用账号" : "启用账号",
                              icon: u.isActive ? ("user-x" as const) : ("user-check" as const),
                              onSelect: () => void handleToggleActive(u),
                            },
                            {
                              id: "delete-user",
                              label: "删除账号",
                              icon: "trash" as const,
                              tone: "danger" as const,
                              dividerBefore: true,
                              onSelect: () => setDeleteTarget(u),
                            },
                          ]
                        : []),
                    ]}
                  />
                </div>
              </div>

              <div className="gs-hairline-t pt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <span className="min-w-0 truncate">{permSummary}</span>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* 新建/编辑账号权限弹窗 */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingUser
            ? `编辑账号权限 · @${editingUser.username}`
            : "新建团队 / 访客账号"
        }
        ariaLabel={editingUser ? "编辑账号与权限" : "新建账号"}
        size="lg"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setModalOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="user-rbac-form"
              variant="primary"
              size="lg"
              loading={saving}
            >
              {saving ? "保存中..." : "保存账号权限"}
            </Button>
          </>
        }
      >
        <form id="user-rbac-form" onSubmit={handleSaveUser} className="space-y-4 text-xs">
              <div className={`grid gap-3 ${editingUser ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
                <label className="space-y-1">
                  <span className="text-[11px] gs-text-muted">用户名 *</span>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="designer_lin"
                    className="gs-input w-full rounded-[7px] px-3 py-2 text-xs text-[var(--foreground,var(--gs-text))]"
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
                    className="gs-input w-full rounded-[7px] px-3 py-2 text-xs text-[var(--foreground,var(--gs-text))]"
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
                      className="gs-input w-full rounded-[7px] px-3 py-2 text-xs text-[var(--foreground,var(--gs-text))]"
                    />
                  </label>
                )}
              </div>

              {/* 4套一键权限预设模板 */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                  快速应用角色模板（应用后仍可下方自由微调）
                </div>
                <div className="grid gap-1.5 sm:grid-cols-4">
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
                        className="rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <div className="font-semibold text-[11px] text-[var(--foreground,var(--gs-text))]">
                          {preset.label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] line-clamp-2">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 8 项功能权限勾选 */}
              <div className="space-y-2 gs-hairline-t pt-3">
                <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
                  功能权限开关（后端路由强制校验）
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {ALL_PERMISSIONS.map((perm) => {
                    const checked =
                      role === "admin" || permissions.includes(perm);
                    return (
                      <label
                        key={perm}
                        className={`flex items-start gap-2 rounded-[8px] px-2.5 py-2 cursor-pointer transition-colors ${
                          checked
                            ? "bg-[var(--surface-selected,var(--gs-accent-soft))]"
                            : "bg-[var(--muted-fill,var(--gs-surface-subtle))]"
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
                          <div className="font-medium text-[var(--foreground,var(--gs-text))]">
                            {PERMISSION_LABELS[perm].label}
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {PERMISSION_LABELS[perm].desc}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* 可见项目范围 + 单项目覆写 */}
              <div className="space-y-2 gs-hairline-t pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text))]">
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
                  <div className="divide-y divide-[var(--border,var(--gs-hairline))] pt-1">
                    {projects.map((p) => {
                      const hasAccess = selectedProjectIds.includes(p.id);
                      const customPerms = projectOverrides[p.id];
                      const expanded = expandedOverridePid === p.id;
                      return (
                        <div key={p.id} className="py-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[var(--foreground,var(--gs-text))]">
                              <input
                                type="checkbox"
                                checked={hasAccess}
                                onChange={() => toggleProjectAccess(p.id)}
                                className="gs-checkbox"
                              />
                              <span>{p.name}</span>
                              <span className="font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {p.slug}
                              </span>
                            </label>
                            {hasAccess && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setExpandedOverridePid(expanded ? null : p.id)
                                }
                              >
                                {customPerms
                                  ? `已自定义 (${customPerms.length}项)`
                                  : "单独配置该项目权限"}
                              </Button>
                            )}
                          </div>

                          {hasAccess && expanded && (
                            <div className="mt-2 space-y-2 pl-6">
                              <div
                                data-testid={`project-override-perms-${p.id}`}
                                className="grid gap-1.5 sm:grid-cols-2"
                              >
                                {ALL_PERMISSIONS.filter(
                                  (perm) => perm !== "user_manage",
                                ).map((perm) => {
                                  const active = (
                                    customPerms ?? permissions
                                  ).includes(perm);
                                  return (
                                    <label
                                      key={perm}
                                      className={`flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[11px] cursor-pointer transition-colors ${
                                        active
                                          ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text))]"
                                          : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={active}
                                        onChange={() =>
                                          toggleProjectOverridePerm(p.id, perm)
                                        }
                                        className="gs-checkbox shrink-0"
                                      />
                                      <span className="min-w-0 truncate font-medium">
                                        {PERMISSION_LABELS[perm].label}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                              {customPerms && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setProjectOverrides((prev) => ({
                                      ...prev,
                                      [p.id]: null,
                                    }))
                                  }
                                >
                                  清除覆盖，恢复使用账号默认权限
                                </Button>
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
                <div className="gs-callout gs-callout-danger rounded-[8px] px-3 py-2 gs-status-text-danger">
                  {errorMsg}
                </div>
              )}
        </form>
      </Dialog>

      {/* 重置密码小弹窗 */}
      <Dialog
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `重置密码 · @${resetTarget.username}` : "重置密码"}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setResetTarget(null)}>
              取消
            </Button>
            <Button
              type="submit"
              form="user-reset-password-form"
              variant="primary"
              size="lg"
            >
              确认重置
            </Button>
          </>
        }
      >
        <form
          id="user-reset-password-form"
          onSubmit={handleResetPassword}
          className="space-y-3 text-xs"
        >
          <input
            type="password"
            required
            minLength={6}
            value={resetPasswordVal}
            onChange={(e) => setResetPasswordVal(e.target.value)}
            placeholder="输入新密码（至少 6 位）"
            className="gs-input w-full rounded-[7px] px-3 py-2 text-[var(--foreground,var(--gs-text))]"
          />
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `删除账号「${deleteTarget.displayName}」` : "删除账号"}
        description="删除后该账号将无法继续登录工作台，操作不可撤销。"
        confirmLabel="确认删除"
        tone="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          const target = deleteTarget;
          setDeleteTarget(null);
          await handleDeleteUser(target);
        }}
      />
        </div>
      </div>
    </div>
  );
}
