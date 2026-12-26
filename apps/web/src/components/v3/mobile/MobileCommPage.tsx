import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  isBotMemberKind,
  type AvatarToneId,
  type ProjectOrgMember,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  createMemberSession,
  formatCommTime,
  notifyCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { CommMemberPrefs, CommSelection } from "../../../lib/v3/workspace-state";
import { MemberAvatar } from "../../MemberAvatar";
import { AddMemberModal } from "../../team/AddMemberModal";
import { StudioIcon } from "../../icons";
import { CountBadge } from "../../ui/Badge";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { MemberSessionList } from "../comm/MemberSessionList";

const LazySupervisorReportView = lazy(() =>
  import("../comm/SupervisorReportView").then((m) => ({ default: m.SupervisorReportView })),
);
const LazyGroupEmptyState = lazy(() =>
  import("../comm/GroupEmptyState").then((m) => ({ default: m.GroupEmptyState })),
);
const LazyGroupChatView = lazy(() =>
  import("../comm/GroupChatView").then((m) => ({ default: m.GroupChatView })),
);
const LazyMemberChatView = lazy(() =>
  import("../comm/MemberChatView").then((m) => ({ default: m.MemberChatView })),
);
const LazyAvatarPickerModal = lazy(() =>
  import("../avatar/AvatarPickerModal").then((m) => ({ default: m.AvatarPickerModal })),
);

export type MobileCommSubTab = "supervisor" | "groups" | "members";

export interface MobileCommPageProps {
  projectId: string;
  members: ReadonlyArray<ProjectOrgMember>;
  directorMember: ProjectOrgMember | null;
  threads: ReadonlyArray<OrgThreadV3>;
  onThreadsChange: (updater: (prev: OrgThreadV3[]) => OrgThreadV3[]) => void;
  onReload?: () => void;
  onOpenCreateGroup: () => void;
  supervisorChatSlot?: ReactNode;
  onDetailChange?: (inDetail: boolean) => void;
}

function readQaCommTab(): MobileCommSubTab | null {
  if (typeof window === "undefined") return null;
  try {
    const val = new URLSearchParams(window.location.search).get("qaMobileCommTab");
    if (val === "supervisor" || val === "groups" || val === "members") return val;
    return null;
  } catch {
    return null;
  }
}

/**
 * UI v3 移动端沟通主页：主管汇报 / 群聊（默认空态+新建+活跃）/ 成员多会话（长按 ActionSheet / 资料 / 头像）。
 */
export function MobileCommPage({
  projectId,
  members,
  directorMember,
  threads,
  onThreadsChange,
  onReload,
  onOpenCreateGroup,
  supervisorChatSlot,
  onDetailChange,
}: MobileCommPageProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDock = useOptionalRightDockActions();

  const [localSelection, setLocalSelection] = useState<CommSelection>({ kind: "supervisor" });
  const [localPrefs, setLocalPrefs] = useState<Record<string, CommMemberPrefs>>({});
  const [subTab, setSubTab] = useState<MobileCommSubTab>(() => readQaCommTab() ?? "supervisor");
  const [inDetail, setInDetail] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<ProjectOrgMember | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ProjectOrgMember | null>(null);

  const commSelection = v3?.commSelection ?? localSelection;
  const setCommSelection = (next: CommSelection) => {
    if (v3) v3.setCommSelection(next);
    else setLocalSelection(next);
  };

  const commMemberPrefs = v3?.commMemberPrefs ?? localPrefs;
  const updateCommMemberPref = (memberId: string, patch: Partial<CommMemberPrefs>) => {
    if (v3) {
      v3.updateCommMemberPref(memberId, patch);
    } else {
      setLocalPrefs((prev) => ({
        ...prev,
        [memberId]: { ...(prev[memberId] ?? {}), ...patch },
      }));
    }
  };

  useEffect(() => {
    onDetailChange?.(inDetail);
  }, [inDetail, onDetailChange]);

  const commSelectionKey =
    commSelection.kind === "group"
      ? `group:${commSelection.threadId ?? ""}`
      : commSelection.kind === "member"
        ? `member:${commSelection.memberId ?? ""}:${commSelection.threadId ?? ""}`
        : "supervisor";
  const lastExternalSelectionKeyRef = useRef<string>(commSelectionKey);

  useEffect(() => {
    const qaTab = readQaCommTab();
    if (qaTab) {
      setSubTab(qaTab);
      return;
    }
    const selectionChanged =
      lastExternalSelectionKeyRef.current !== commSelectionKey;
    lastExternalSelectionKeyRef.current = commSelectionKey;

    if (
      commSelection.kind === "group" &&
      commSelection.threadId &&
      commSelection.threadId !== "__empty__"
    ) {
      const exists = threads.some(
        (t) =>
          t.id === commSelection.threadId &&
          t.kind === "channel" &&
          t.archivedAt == null,
      );
      if (exists) {
        if (subTab !== "groups") {
          setSubTab("groups");
        }
        if (selectionChanged) {
          setInDetail(true);
        }
      }
    } else if (commSelection.kind === "member" && commSelection.memberId) {
      const exists = members.some(
        (m) => m.memberId === commSelection.memberId && m.enabled,
      );
      if (exists) {
        if (subTab !== "members") {
          setSubTab("members");
        }
        if (selectionChanged) {
          setInDetail(true);
        }
      }
    }
  }, [commSelection, commSelectionKey, members, subTab, threads]);

  useBackOverlay(inDetail, () => setInDetail(false), "mobile-comm-detail");

  const enabledMembers = useMemo(() => members.filter((m) => m.enabled), [members]);
  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const listMembers = useMemo(() => {
    const isSelf = (m: ProjectOrgMember) =>
      (currentMemberId && m.memberId === currentMemberId) ||
      (currentUserId && m.userId === currentUserId);
    const filtered = enabledMembers.filter(
      (m) => !isSelf(m) && (!directorMember || m.memberId !== directorMember.memberId),
    );
    const base =
      filtered.length > 0 ? filtered : enabledMembers.filter((m) => !isSelf(m));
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
    for (const member of listMembers) {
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
  }, [listMembers, threads]);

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

  const handleCreateMemberSession = async (member: ProjectOrgMember) => {
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        currentMemberId,
      );
      onThreadsChange((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      updateCommMemberPref(member.memberId, { expanded: true });
      setCommSelection({ kind: "member", memberId: member.memberId, threadId: created.id });
      setSubTab("members");
      setInDetail(true);
      notifyCommThreadsChanged(projectId);
    } catch {
      setCommSelection({ kind: "member", memberId: member.memberId });
      setSubTab("members");
      setInDetail(true);
    }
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
      onReload?.();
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
      onReload?.();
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
      onReload?.();
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "重置头像失败");
    } finally {
      setAvatarBusy(false);
    }
  };

  const activeGroup =
    commSelection.kind === "group"
      ? groupThreads.find((t) => t.id === commSelection.threadId) ?? null
      : null;

  const activeMember =
    commSelection.kind === "member"
      ? enabledMembers.find((m) => m.memberId === commSelection.memberId) ?? null
      : null;

  // Detail screen for active Group or 1v1 Member conversation
  if (inDetail && activeGroup) {
    return (
      <div
        data-testid="mobile-comm-page"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div
          data-testid="mobile-comm-detail-header"
          className="gs-mob-sheet-head"
        >
          <button
            type="button"
            data-testid="mobile-comm-detail-back"
            onClick={() => setInDetail(false)}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="arrow-left" size="sm" />
            <span>返回群聊</span>
          </button>
          <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            # {activeGroup.title || "未命名群聊"}
          </span>
          <span className="w-12 shrink-0" aria-hidden="true" />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyGroupChatView
              projectId={projectId}
              thread={activeGroup}
              members={enabledMembers}
              onThreadUpdated={(updated) =>
                onThreadsChange((prev) =>
                  prev.map((t) => (t.id === updated.id ? updated : t)),
                )
              }
              onThreadArchived={(archivedId) => {
                onThreadsChange((prev) => prev.filter((t) => t.id !== archivedId));
                setCommSelection({ kind: "supervisor" });
                setInDetail(false);
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (inDetail && activeMember) {
    const memberSessions = threadsByMemberId[activeMember.memberId] ?? [];
    return (
      <div
        data-testid="mobile-comm-page"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div
          data-testid="mobile-comm-detail-header"
          className="gs-mob-sheet-head"
        >
          <button
            type="button"
            data-testid="mobile-comm-detail-back"
            onClick={() => setInDetail(false)}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="arrow-left" size="sm" />
            <span>返回成员</span>
          </button>
          <div className="flex min-w-0 items-center gap-1.5">
            <MemberAvatar
              kind={activeMember.kind}
              avatar={activeMember.avatar}
              displayName={activeMember.displayName}
              size="sm"
            />
            <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {activeMember.displayName}
            </span>
          </div>
          <button
            type="button"
            data-testid="mobile-comm-detail-profile-btn"
            aria-label="查看成员资料"
            title="查看成员资料"
            onClick={() => handleOpenMemberProfile(activeMember, "profile")}
            className="gs-mob-icon-btn"
          >
            <StudioIcon name="user" size="sm" strokeWidth={1.6} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazyMemberChatView
              projectId={projectId}
              member={activeMember}
              sessions={memberSessions}
              activeThreadId={
                commSelection.kind === "member" ? commSelection.threadId : undefined
              }
              onSelectSession={(threadId) =>
                setCommSelection({
                  kind: "member",
                  memberId: activeMember.memberId,
                  threadId,
                })
              }
              onSessionCreated={(created) =>
                onThreadsChange((prev) => [
                  created,
                  ...prev.filter((t) => t.id !== created.id),
                ])
              }
            />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="mobile-comm-page"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {/* Single 40px control band: 主管 / 群聊 / 成员 + contextual [+] */}
      <div
        data-testid="mobile-comm-control-bar"
        className="gs-mob-control-bar shrink-0"
      >
        <div className="min-w-0 flex-1">
          <SegmentedControl<MobileCommSubTab>
            options={[
              { value: "supervisor", label: "主管", testId: "mobile-comm-tab-supervisor" },
              {
                value: "groups",
                label: groupThreads.length > 0 ? `群聊 ${groupThreads.length}` : "群聊",
                testId: "mobile-comm-tab-groups",
              },
              {
                value: "members",
                label: listMembers.length > 0 ? `成员 ${listMembers.length}` : "成员",
                testId: "mobile-comm-tab-members",
              },
            ]}
            value={subTab}
            onChange={(next) => {
              setSubTab(next);
              if (next === "supervisor") {
                setCommSelection({ kind: "supervisor" });
              }
            }}
            ariaLabel="沟通分类"
            size="sm"
            testId="mobile-comm-subtabs"
          />
        </div>
        {subTab === "supervisor" ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              data-testid="supervisor-open-overview-dock"
              aria-label="简报详情"
              title="简报详情"
              onClick={() =>
                rightDock?.openRightDockPane({
                  kind: "project_overview",
                  title: "简报详情",
                  payload: { projectId },
                })
              }
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="cpu" size="sm" strokeWidth={1.6} />
            </button>
            {directorMember ? (
              <button
                type="button"
                data-testid="supervisor-open-director-profile"
                aria-label="成员资料"
                title="成员资料"
                onClick={() =>
                  rightDock?.openRightDockPane({
                    kind: "member_profile",
                    title: `${directorMember.displayName} · 档案与设置`,
                    payload: {
                      projectId,
                      memberId: directorMember.memberId,
                      initialTab: "profile",
                    },
                  })
                }
                className="gs-mob-icon-btn"
              >
                <StudioIcon name="user" size="sm" strokeWidth={1.6} />
              </button>
            ) : null}
          </div>
        ) : subTab === "groups" && groupThreads.length > 0 ? (
          <button
            type="button"
            data-testid="mobile-comm-create-group-btn"
            aria-label="新建群聊"
            title="新建群聊"
            onClick={onOpenCreateGroup}
            className="gs-mob-icon-btn"
          >
            <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
          </button>
        ) : subTab === "members" ? (
          <button
            type="button"
            data-testid="mobile-comm-add-member-btn"
            aria-label="添加成员"
            title="添加成员"
            onClick={() => setAddMemberOpen(true)}
            className="gs-mob-icon-btn"
          >
            <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
          </button>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {subTab === "supervisor" ? (
          <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
            <LazySupervisorReportView
              projectId={projectId}
              directorMember={directorMember}
              chatSlot={supervisorChatSlot}
              compactMobile
            />
          </Suspense>
        ) : subTab === "groups" ? (
          groupThreads.length === 0 ? (
            <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
              <LazyGroupEmptyState onCreateGroup={onOpenCreateGroup} />
            </Suspense>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5">
              <div className="overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-surface))] divide-y divide-[var(--border,var(--gs-border))]">
                {groupThreads.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    data-testid={`comm-group-row-${group.id}`}
                    onClick={() => {
                      setCommSelection({ kind: "group", threadId: group.id });
                      setInDetail(true);
                    }}
                    className="flex min-h-[58px] w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-elevated))] text-[14px] font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))]"
                    >
                      #
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                          {group.title || "未命名群聊"}
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] tabular-nums">
                          {formatCommTime(group.updatedAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {group.lastMessagePreview?.trim() ||
                            group.description?.trim() ||
                            "暂无消息"}
                        </span>
                        {(group.unreadCount ?? 0) > 0 ? (
                          <CountBadge
                            count={group.unreadCount ?? 0}
                            tone="accent"
                            size="sm"
                          />
                        ) : null}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5">
            <div className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              长按成员或点击 ⋯ 可查看资料、更换头像、新建会话或调整权限
            </div>
            <MemberSessionList
              members={listMembers}
              threadsByMemberId={threadsByMemberId}
              selectedMemberId={
                commSelection.kind === "member" ? commSelection.memberId : null
              }
              selectedThreadId={
                commSelection.kind === "member" ? commSelection.threadId : undefined
              }
              memberPrefs={commMemberPrefs}
              onSelectMember={(memberId, threadId) => {
                setCommSelection({ kind: "member", memberId, threadId });
                setInDetail(true);
              }}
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
        )}
      </div>

      {addMemberOpen ? (
        <AddMemberModal
          open={addMemberOpen}
          projectId={projectId}
          projectName={studio?.projects.find((p) => p.id === projectId)?.name}
          existingMembers={enabledMembers}
          onClose={() => setAddMemberOpen(false)}
          onAdded={() => onReload?.()}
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
                typeof avatarTarget.avatar?.presetId === "string"
                  ? avatarTarget.avatar.presetId
                  : typeof avatarTarget.avatar?.avatarId === "string"
                    ? avatarTarget.avatar.avatarId
                    : null,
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
            setInDetail(false);
          }
          setRemoveTarget(null);
          onReload?.();
        }}
      />
    </div>
  );
}
