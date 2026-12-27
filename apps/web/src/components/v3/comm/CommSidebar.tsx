import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  isBotMemberKind,
  type AvatarToneId,
  type ProjectOrgMember,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  GROUPS_EMPTY_THREAD_ID,
  createMemberSession,
  formatCommTime,
  listThreads,
  notifyCommThreadsChanged,
  subscribeCommOpenCreateGroup,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { CommMemberPrefs, CommSelection } from "../../../lib/v3/workspace-state";
import { MemberAvatar } from "../../MemberAvatar";
import { AddMemberModal } from "../../team/AddMemberModal";
import { CountBadge } from "../../ui/Badge";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { StatusDot } from "../../ui/StatusDot";
import { MemberSessionList } from "./MemberSessionList";

const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((mod) => ({
    default: mod.AvatarPickerModal,
  })),
);
const LazyCreateGroupModal = lazy(() =>
  import("./CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);

export interface CommSidebarProps {
  projectId: string;
  initialMembers?: ProjectOrgMember[];
  initialThreads?: OrgThreadV3[];
  onOpenAddMember?: () => void;
}

/**
 * UI v3 沟通模式左侧栏（嵌入 ProjectSidebar 的 workspaceMode === "comm" 分支）。
 * 对齐 core-comm-*.svg：置顶汇报 / 群聊（默认空）/ 成员（N）可展开多会话。
 */
export function CommSidebar({
  projectId,
  initialMembers,
  initialThreads,
  onOpenAddMember,
}: CommSidebarProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();

  const [members, setMembers] = useState<ProjectOrgMember[]>(initialMembers ?? []);
  const [threads, setThreads] = useState<OrgThreadV3[]>(initialThreads ?? []);
  const [localSelection, setLocalSelection] = useState<CommSelection>({ kind: "supervisor" });
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<ProjectOrgMember | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const commSelection = v3?.commSelection ?? localSelection;
  const setCommSelection = useCallback(
    (next: CommSelection) => {
      if (v3) {
        v3.setCommSelection(next);
      } else {
        setLocalSelection(next);
      }
      if (studio && studio.projectViewMode !== "comm") {
        studio.openProjectView?.(projectId, "comm", { navigationMode: "peer" });
      }
    },
    [projectId, studio, v3],
  );

  const commMemberPrefs = v3?.commMemberPrefs ?? localPrefs;
  const updateCommMemberPref = useCallback(
    (memberId: string, patch: Partial<CommMemberPrefs>) => {
      if (v3) {
        v3.updateCommMemberPref(memberId, patch);
      } else {
        setLocalPrefs((prev) => ({
          ...prev,
          [memberId]: { ...(prev[memberId] ?? {}), ...patch },
        }));
      }
    },
    [v3],
  );

  const membersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;

  const loadData = useCallback(async () => {
    try {
      const [memRes, threadList] = await Promise.all([
        api.listProjectOrgMembers(projectId).catch(() => ({ members: [] as ProjectOrgMember[] })),
        listThreads(projectId).catch(() => [] as OrgThreadV3[]),
      ]);
      setMembers(memRes.members ?? []);
      setThreads(threadList);
    } catch {
      // Keep previous list on transient network errors
    }
  }, [projectId]);

  useEffect(() => {
    if (initialMembers) setMembers(initialMembers);
  }, [initialMembers]);

  useEffect(() => {
    if (initialThreads) setThreads(initialThreads);
  }, [initialThreads]);

  useEffect(() => {
    if (initialMembers !== undefined && initialThreads !== undefined) return;
    void loadData();
  }, [initialMembers, initialThreads, loadData, membersVersion, messagesVersion]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) {
        void loadData();
      }
    });
  }, [loadData, projectId]);

  useEffect(() => {
    return subscribeCommOpenCreateGroup((targetId) => {
      if (targetId === projectId) {
        setCreateGroupOpen(true);
      }
    });
  }, [projectId]);

  const enabledMembers = useMemo(
    () => members.filter((m) => m.enabled),
    [members],
  );

  const directorMember = useMemo(
    () =>
      enabledMembers.find((m) => m.orgRole === "director" && isBotMemberKind(m.kind)) ??
      enabledMembers.find((m) => isBotMemberKind(m.kind)) ??
      null,
    [enabledMembers],
  );

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const sidebarMembers = useMemo(() => {
    const isSelf = (m: ProjectOrgMember) =>
      (currentMemberId && m.memberId === currentMemberId) ||
      (currentUserId && m.userId === currentUserId);
    const filtered = enabledMembers.filter(
      (m) => !isSelf(m) && (!directorMember || m.memberId !== directorMember.memberId),
    );
    const base =
      filtered.length > 0
        ? filtered
        : enabledMembers.filter((m) => !isSelf(m));

    return [...base].sort((a, b) => {
      const pa = commMemberPrefs[a.memberId]?.pinned ? 0 : 1;
      const pb = commMemberPrefs[b.memberId]?.pinned ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.displayName.localeCompare(b.displayName, "zh-CN");
    });
  }, [commMemberPrefs, currentMemberId, currentUserId, directorMember, enabledMembers]);

  const groupThreads = useMemo(
    () => threads.filter((t) => t.kind === "channel" && t.archivedAt == null),
    [threads],
  );

  const threadsByMemberId = useMemo(() => {
    const map: Record<string, OrgThreadV3[]> = {};
    for (const member of sidebarMembers) {
      map[member.memberId] = threads
        .filter(
          (t) =>
            (t.kind === "dm" || t.kind === "item") &&
            t.archivedAt == null &&
            ((t.participants ?? []).includes(member.memberId) ||
              t.ownerMemberId === member.memberId),
        )
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    }
    return map;
  }, [sidebarMembers, threads]);

  const projectNeedsYouCount = useMemo(() => {
    const items = v3?.needsYouItems ?? [];
    return items.filter((item) => item.projectId === projectId).length;
  }, [projectId, v3?.needsYouItems]);

  const directorName = directorMember?.displayName || "主管";
  const isSupervisorActive = commSelection.kind === "supervisor";
  const supervisorThread = useMemo(
    () => threads.find((t) => t.kind === "home") ?? null,
    [threads],
  );

  const handleCreateMemberSession = async (member: ProjectOrgMember) => {
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        currentMemberId,
      );
      setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      updateCommMemberPref(member.memberId, { expanded: true });
      setCommSelection({
        kind: "member",
        memberId: member.memberId,
        threadId: created.id,
      });
      notifyCommThreadsChanged(projectId);
    } catch {
      // Fall back to selecting the member chat view without pre-creating thread
      setCommSelection({ kind: "member", memberId: member.memberId });
    }
  };

  const handleOpenMemberProfile = (
    member: ProjectOrgMember,
    initialTab: "profile" | "memory" | "config",
  ) => {
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${member.displayName} · 档案与设置`,
      payload: { projectId, memberId: member.memberId, initialTab },
    });
  };

  const handleApplyAvatar = async (next: {
    presetId: V3AvatarPresetId;
    tone: AvatarToneId;
  }) => {
    if (!avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    const isBot = isBotMemberKind(avatarTarget.kind);
    try {
      await api.updateProjectOrgMember(projectId, avatarTarget.memberId, {
        avatar: {
          ...(avatarTarget.avatar ?? {}),
          presetId: next.presetId,
          avatarId: next.presetId,
          tone: next.tone,
          icon: isBot ? "bot" : "user",
        },
      });
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "更新头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    if (!avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.uploadMemberAvatar(projectId, avatarTarget.memberId, file);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "上传头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    if (!avatarTarget) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await api.resetMemberAvatar(projectId, avatarTarget.memberId);
      studio?.bumpOrgMembersVersion?.(projectId);
      setAvatarTarget(null);
      void loadData();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <nav
      aria-label="项目沟通导航"
      data-testid="comm-sidebar"
      className="gs-comm-sidebar flex min-h-0 flex-1 flex-col gap-2.5 pt-1"
    >
      {/* 置顶汇报 */}
      <section className="space-y-1.5">
        <div className="px-1 text-[11px] font-semibold text-[var(--gs-text-subtle)]">
          置顶汇报
        </div>
        <button
          type="button"
          data-testid="comm-sidebar-supervisor"
          data-active={isSupervisorActive ? "true" : undefined}
          onClick={() => setCommSelection({ kind: "supervisor" })}
          className={`flex h-[54px] w-full items-center gap-2.5 rounded-[8px] border px-2.5 text-left transition-colors ${
            isSupervisorActive
              ? "border-[var(--gs-accent)] bg-[var(--gs-sidebar-active,var(--gs-surface-active))]"
              : "border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] hover:bg-[var(--gs-surface-hover)]"
          }`}
        >
          <MemberAvatar
            kind={directorMember?.kind ?? "bot"}
            avatar={directorMember?.avatar}
            avatarId={directorMember ? undefined : "b01"}
            displayName={directorName}
            size="md"
            status="running"
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[12px] font-semibold text-[var(--gs-text-strong)]">
                {directorName} · 主管汇报
              </span>
              {supervisorThread?.updatedAt ? (
                <span className="shrink-0 text-[11px] text-[var(--gs-text-subtle)] tabular-nums">
                  {formatCommTime(supervisorThread.updatedAt)}
                </span>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
                {projectNeedsYouCount > 0
                  ? `今日简报 · ${projectNeedsYouCount} 项待你拍板`
                  : "今日简报 · 暂无待拍板"}
              </span>
              {projectNeedsYouCount > 0 ? (
                <CountBadge
                  count={projectNeedsYouCount}
                  tone="warning"
                  size="sm"
                  label="待拍板"
                  testId="comm-sidebar-supervisor-badge"
                />
              ) : null}
            </div>
          </div>
        </button>
      </section>

      <div className="h-px w-full bg-[var(--gs-border)]" aria-hidden="true" />

      {/* 群聊（默认空） */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold text-[var(--gs-text-subtle)]">
            群聊
          </span>
          <button
            type="button"
            data-testid="comm-sidebar-create-group-btn"
            onClick={() => setCreateGroupOpen(true)}
            className="text-[11px] font-medium text-[var(--gs-accent-text,var(--gs-accent))] hover:underline"
          >
            + 新建
          </button>
        </div>

        {groupThreads.length === 0 ? (
          <div
            data-testid="comm-sidebar-groups-empty"
            role="button"
            tabIndex={0}
            onClick={() =>
              setCommSelection({ kind: "group", threadId: GROUPS_EMPTY_THREAD_ID })
            }
            onKeyDown={(ev) => {
              if (ev.key === "Enter" || ev.key === " ") {
                ev.preventDefault();
                setCommSelection({ kind: "group", threadId: GROUPS_EMPTY_THREAD_ID });
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-[8px] border border-dashed px-2 py-2.5 text-center transition-colors ${
              commSelection.kind === "group" &&
              commSelection.threadId === GROUPS_EMPTY_THREAD_ID
                ? "border-[var(--gs-accent)] bg-[var(--gs-sidebar-active,var(--gs-surface-active))]"
                : "border-[var(--gs-border)] hover:bg-[var(--gs-surface-hover)]"
            }`}
          >
            <span className="text-[11px] text-[var(--gs-text-subtle)]">
              默认无群聊 · 按需创建协作群
            </span>
            <button
              type="button"
              data-testid="comm-sidebar-groups-empty-create-btn"
              onClick={(ev) => {
                ev.stopPropagation();
                setCreateGroupOpen(true);
              }}
              className="mt-1 text-[11px] font-medium text-[var(--gs-accent-text,var(--gs-accent))] hover:underline"
            >
              + 新建群聊
            </button>
          </div>
        ) : (
          <div className="space-y-0.5">
            {groupThreads.map((group) => {
              const isSelected =
                commSelection.kind === "group" &&
                commSelection.threadId === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`comm-group-row-${group.id}`}
                  data-active={isSelected ? "true" : undefined}
                  onClick={() =>
                    setCommSelection({ kind: "group", threadId: group.id })
                  }
                  className={`flex h-[46px] w-full items-center gap-2 rounded-[8px] border px-2 text-left transition-colors ${
                    isSelected
                      ? "border-[var(--gs-border)] bg-[var(--gs-sidebar-active,var(--gs-surface-active))]"
                      : "border-transparent hover:bg-[var(--gs-surface-hover)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    data-avatar-shape="circle"
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] text-[13px] font-semibold ${
                      isSelected
                        ? "text-[var(--gs-accent-text,var(--gs-accent))]"
                        : "text-[var(--gs-text-secondary)]"
                    }`}
                  >
                    #
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] font-medium text-[var(--gs-text-strong)]">
                        {group.title || "未命名群聊"}
                      </span>
                      <span className="shrink-0 text-[11px] text-[var(--gs-text-subtle)] tabular-nums">
                        {formatCommTime(group.updatedAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] text-[var(--gs-text-muted)]">
                        {group.lastMessagePreview?.trim() ||
                          group.description?.trim() ||
                          "暂无消息"}
                      </span>
                      {(group.unreadCount ?? 0) > 0 ? (
                        <CountBadge
                          count={group.unreadCount ?? 0}
                          tone="accent"
                          size="sm"
                          testId={`comm-group-unread-${group.id}`}
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <div className="h-px w-full bg-[var(--gs-border)]" aria-hidden="true" />

      {/* 成员（N） */}
      <section className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold text-[var(--gs-text-subtle)] tabular-nums">
            成员（{sidebarMembers.length}）
          </span>
          <button
            type="button"
            data-testid="comm-sidebar-add-member-btn"
            onClick={() => {
              if (onOpenAddMember) {
                onOpenAddMember();
              } else {
                setAddMemberOpen(true);
              }
            }}
            className="text-[11px] font-medium text-[var(--gs-accent-text,var(--gs-accent))] hover:underline"
          >
            + 添加
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          <MemberSessionList
            members={sidebarMembers}
            threadsByMemberId={threadsByMemberId}
            selectedMemberId={
              commSelection.kind === "member" ? commSelection.memberId : null
            }
            selectedThreadId={
              commSelection.kind === "member" ? commSelection.threadId : undefined
            }
            memberPrefs={commMemberPrefs}
            onSelectMember={(memberId, threadId) =>
              setCommSelection({ kind: "member", memberId, threadId })
            }
            onNewSession={(member) => void handleCreateMemberSession(member)}
            onToggleExpand={(memberId, nextExpanded) =>
              updateCommMemberPref(memberId, { expanded: nextExpanded })
            }
            onOpenProfile={handleOpenMemberProfile}
            onOpenAvatarPicker={(member) => {
              setAvatarError(null);
              setAvatarTarget(member);
            }}
            onTogglePin={(memberId, nextPinned) =>
              updateCommMemberPref(memberId, { pinned: nextPinned })
            }
            onToggleMute={(memberId, nextMuted) =>
              updateCommMemberPref(memberId, { muted: nextMuted })
            }
            onRemoveMember={(member) => setRemoveTarget(member)}
          />
        </div>
      </section>

      {/* Bottom tip */}
      <div className="mt-auto space-y-0.5 border-t border-[var(--gs-border)] px-1 pt-2 text-[11px] leading-4 text-[var(--gs-text-subtle)]">
        <div className="flex items-center gap-1.5">
          <StatusDot tone="neutral" size={5} />
          <span className="truncate">右键成员或点 ⋯ 可调整人设、记忆与预算</span>
        </div>
        <div className="truncate pl-2.5">所有项目默认不建群，可随时 + 新建群聊</div>
      </div>

      {/* Modals */}
      {createGroupOpen ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={createGroupOpen}
            projectId={projectId}
            members={enabledMembers}
            onClose={() => setCreateGroupOpen(false)}
            onCreated={(thread) => {
              setThreads((prev) => [thread, ...prev.filter((t) => t.id !== thread.id)]);
              setCommSelection({ kind: "group", threadId: thread.id });
            }}
          />
        </Suspense>
      ) : null}

      {addMemberOpen ? (
        <AddMemberModal
          open={addMemberOpen}
          projectId={projectId}
          projectName={studio?.projects.find((p) => p.id === projectId)?.name}
          existingMembers={enabledMembers}
          onClose={() => setAddMemberOpen(false)}
          onAdded={() => {
            void loadData();
          }}
        />
      ) : null}

      {avatarTarget ? (
        <Suspense fallback={null}>
          <LazyAvatarPickerModal
            open={Boolean(avatarTarget)}
            subjectKind={isBotMemberKind(avatarTarget.kind) ? "bot" : "human"}
            subjectName={avatarTarget.displayName}
            value={{
              presetId:
                (typeof avatarTarget.avatar?.presetId === "string"
                  ? avatarTarget.avatar.presetId
                  : typeof avatarTarget.avatar?.avatarId === "string"
                    ? avatarTarget.avatar.avatarId
                    : null),
              tone:
                typeof avatarTarget.avatar?.tone === "string"
                  ? (avatarTarget.avatar.tone as AvatarToneId)
                  : null,
              imageUrl:
                typeof avatarTarget.avatar?.customUrl === "string"
                  ? avatarTarget.avatar.customUrl
                  : null,
            }}
            busy={avatarBusy}
            error={avatarError}
            onChange={(next) => void handleApplyAvatar(next)}
            onUpload={(file) => void handleUploadAvatar(file)}
            onReset={() => void handleResetAvatar()}
            onClose={() => setAvatarTarget(null)}
          />
        </Suspense>
      ) : null}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={`确认移除「${removeTarget?.displayName ?? ""}」？`}
        description="移除后将停止其在本项目中的协作，历史记录会保留。"
        confirmLabel="确认移除"
        tone="danger"
        testId="comm-remove-member-confirm"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return;
          await api.removeProjectOrgMember(projectId, removeTarget.memberId);
          studio?.bumpOrgMembersVersion?.(projectId);
          if (
            commSelection.kind === "member" &&
            commSelection.memberId === removeTarget.memberId
          ) {
            setCommSelection({ kind: "supervisor" });
          }
          setRemoveTarget(null);
          await loadData();
        }}
      />
    </nav>
  );
}
